"""主动事件泵：轮询 sidecar events，按 flush/debounce 发到 AstrBot 会话。

- `flush`：立即发。
- `debounce`：等待 `debounce_seconds` 后逐条发。
- 顺序：遇到 debounce 就暂停向前消费，等它发完再继续，保证 last_seq 不会跨过未发事件。
- 崩溃重启可能重复发一条（at-least-once），不丢。
- `event_handler`：可选的事件接管钩子；在普通投递前调用，返回 True 表示已自行处理（例如把 pet_decide 发车提醒交给 LLM），不再原样发到会话。
"""
from __future__ import annotations

import asyncio
import contextlib
import inspect
import time
from datetime import datetime
from typing import Any, Callable, Awaitable

from .bridge import SidecarBridge
from .invite_decision import is_pool_invite_event, neutralize_pool_invite_text


# 匹配同一结构化场景的近邻事件，不把同一天再次到访算成一次。
SCENE_WINDOW_SECONDS = 180.0
AUTO_PHOTO_WAIT_SECONDS = 15.0
AUTO_PHOTO_POLL_SECONDS = 2.0
SCENE_HISTORY_LIMIT = 32

# 上游 2.23.0：journey.update 是给模型「下次聊天时转告」的上下文，不直接当聊天消息发，
# 也不配图。2.23.1 的 journey.mailtrip 依赖 Life 的 life_social 工具，AstrBot 没有，
# 直接吞掉，避免模型被引导去调用不存在的工具。
CONTEXT_ONLY_EVENTS = frozenset({"journey.update"})
UNSUPPORTED_EVENTS = frozenset({"journey.mailtrip"})


def _scene(event: dict[str, Any]) -> tuple[str, float] | None:
    key, stamp = event.get("sceneKey"), event.get("sceneTs") or event.get("ts")
    if not isinstance(key, str) or not key or not isinstance(stamp, str):
        return None
    try:
        dt = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
        return (key, dt.timestamp()) if dt.tzinfo is not None else None
    except (ValueError, OverflowError, OSError):
        return None


def _is_automatic_photo(event: dict[str, Any]) -> bool:
    photo = event.get("photo")
    return (event.get("type") == "journey.photo" and event.get("photoOrigin") == "automatic"
            and isinstance(photo, dict) and bool(photo.get("file")))


class EventPump:
    def __init__(
        self,
        *,
        bridge: SidecarBridge,
        state: dict[str, Any],
        save_state: Callable[[], None],
        deliver: Callable[[str, str, bytes | None], Awaitable[bool]],
        log: Any,
        enabled: bool | Callable[[], bool],
        debounce_seconds: int,
        target: str,
        fallback_umo: Callable[[], str],
        image_factory: Callable[[dict[str, Any]], Awaitable[tuple[bytes | None, str]]] | None = None,
        remember_report: Callable[[str, str], Awaitable[None] | None] | None = None,
        on_delivered: Callable[[dict[str, Any], str], None] | None = None,
        deliver_enabled: Callable[[], bool] | None = None,
        event_handler: Callable[[dict[str, Any], str], Awaitable[bool]] | None = None,
    ) -> None:
        self.bridge = bridge
        self.state = state
        self.save_state = save_state
        self.deliver = deliver
        self.log = log
        # bool 或 callable：owner 被禁用/重新启用时，pump 不用重启就能跟着变。
        self.enabled = enabled
        self.debounce_seconds = max(0, int(debounce_seconds))
        self.target = target.strip()
        self.fallback_umo = fallback_umo
        self.image_factory = image_factory
        self.remember_report = remember_report
        self.on_delivered = on_delivered
        self.deliver_enabled = deliver_enabled
        self.event_handler = event_handler
        self._stop = asyncio.Event()
        self._task: asyncio.Task[None] | None = None
        self._pending: dict[str, tuple[float, dict[str, Any]]] = {}

    def _seen_scene(self, kind: str, target: str, scene: tuple[str, float]) -> bool:
        key, stamp = scene
        return any(
            isinstance(item, dict) and item.get("kind") == kind and item.get("target") == target
            and item.get("key") == key and isinstance(item.get("ts"), (int, float))
            and abs(stamp - item["ts"]) <= SCENE_WINDOW_SECONDS
            for item in self.state.get("delivered_scene_images", [])
        )

    def _remember_scene(self, kind: str, target: str, scene: tuple[str, float]) -> None:
        key, stamp = scene
        history = self.state.get("delivered_scene_images", [])
        self.state["delivered_scene_images"] = [*history[-(SCENE_HISTORY_LIMIT - 1):], {
            "kind": kind, "target": target, "key": key, "ts": stamp,
        }]

    async def _has_automatic_photo(self, event: dict[str, Any], scene: tuple[str, float], *, wait: bool) -> bool:
        """只窥看游标之后的事件，不消费。在途失败或超时后继续按原概率配图。"""
        key, stamp = scene
        loop = asyncio.get_running_loop()
        deadline = loop.time() + (AUTO_PHOTO_WAIT_SECONDS if wait else 0)
        cursor = int(event.get("seq") or 0)
        while True:
            try:
                data = await asyncio.wait_for(self.bridge.events(cursor, 50), timeout=AUTO_PHOTO_POLL_SECONDS)
            except Exception:
                return False
            if data.get("eventLogId") != self.state.get("event_log_id"):
                return False
            for candidate in data.get("events") or []:
                if not _is_automatic_photo(candidate):
                    continue
                related = _scene(candidate)
                if related and related[0] == key and abs(related[1] - stamp) <= SCENE_WINDOW_SECONDS:
                    # 确认附件可读，已丢失的照片不能阻止汇报配图。
                    try:
                        if await asyncio.wait_for(self.bridge.media(str(candidate["photo"]["file"])),
                                                  timeout=AUTO_PHOTO_POLL_SECONDS):
                            return True
                    except Exception:
                        continue
            remaining = deadline - loop.time()
            if remaining <= 0 or key not in (data.get("automaticPhotoSceneKeys") or []):
                return False
            await asyncio.sleep(min(AUTO_PHOTO_POLL_SECONDS, remaining))

    def start(self) -> None:
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._run())

    def _enabled_now(self) -> bool:
        """enabled 支持 bool 或 callable；callable 抛异常时按关闭处理。"""
        try:
            value = self.enabled() if callable(self.enabled) else self.enabled
        except Exception:
            return False
        return bool(value)

    async def stop(self) -> None:
        self._stop.set()
        task = self._task
        self._task = None
        if task is not None:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await task

    async def _run(self) -> None:
        await self._prime()
        while not self._stop.is_set():
            try:
                await self._tick()
            except asyncio.CancelledError:
                return
            except Exception as exc:
                self.log.warning("[world-journey] 事件泵出错：%s", exc)
            try:
                await asyncio.wait_for(self._stop.wait(), timeout=2)
            except asyncio.TimeoutError:
                pass

    async def _prime(self) -> None:
        try:
            health = await self.bridge.health()
        except Exception as exc:
            self.log.warning("[world-journey] 事件泵初始化失败：%s", exc)
            return
        current_id = str(health.get("eventLogId") or "")
        last_seq = int(self.state.get("last_seq", 0) or 0)
        if self.state.get("event_log_id") != current_id or current_id == "":
            # 首次运行或事件日志重建：跳过历史，避免一启动就把旧事件全发一遍。
            self.state.pop("delivered_scene_images", None)
            self.state["event_log_id"] = current_id
            self.state["last_seq"] = int(health.get("lastSeq", 0) or 0)
            self.save_state()
            self.log.info("[world-journey] 事件泵从当前 seq=%s 开始（不回放历史）", self.state["last_seq"])
        elif last_seq > int(health.get("lastSeq", 0) or 0):
            # sidecar 事件日志被删/重建，seq 回退；重置避免永久忽略新事件。
            self.state["last_seq"] = int(health.get("lastSeq", 0) or 0)
            self.state.pop("delivered_scene_images", None)
            self._pending.clear()
            self.save_state()

    async def _tick(self) -> None:
        if not self._enabled_now():
            # 主动消息关着/当前配置文件不归本插件管，也要跟着推进 seq，避免以后打开时补发一堆历史。
            with contextlib.suppress(Exception):
                health = await self.bridge.health()
                seq = int(health.get("lastSeq", 0) or 0)
                if seq != int(self.state.get("last_seq", 0) or 0):
                    self.state["last_seq"] = seq
                    self.state["event_log_id"] = str(health.get("eventLogId") or "")
                    self.save_state()
            return

        # 先处理到期的 debounce；没处理完就不拉新事件，保持顺序。
        if self._pending:
            due = [(k, v) for k, v in self._pending.items() if v[0] <= time.time()]
            if due:
                for key, (_, event) in sorted(due, key=lambda kv: kv[1][1].get("seq", 0)):
                    await self._send_event(event)
                    self._pending.pop(key, None)
                    self.state["last_seq"] = max(int(self.state.get("last_seq", 0) or 0), int(event.get("seq", 0) or 0))
                    self.save_state()
            # 还有未到期的 debounce；继续等，不拉新事件。
            return

        data = await self.bridge.events(int(self.state.get("last_seq", 0) or 0), 50)
        event_log_id = str(data.get("eventLogId") or "")
        if event_log_id and event_log_id != self.state.get("event_log_id"):
            # 事件日志被重建，跳过历史。
            self.state.pop("delivered_scene_images", None)
            self.state["event_log_id"] = event_log_id
            self.state["last_seq"] = int(data.get("lastSeq", 0) or 0)
            self.save_state()
            return

        events = list(data.get("events") or [])
        for event in events:
            trigger = str(event.get("trigger") or "flush")
            if trigger == "debounce":
                key = str(event.get("key") or event.get("seq"))
                self._pending[key] = (time.time() + self.debounce_seconds, event)
                return
            await self._send_event(event)
            self.state["last_seq"] = max(int(self.state.get("last_seq", 0) or 0), int(event.get("seq", 0) or 0))
            self.save_state()

    async def _send_event(self, event: dict[str, Any]) -> None:
        target = self.target or self.fallback_umo().strip()
        text = str(event.get("text") or "").strip()
        kind = str(event.get("type") or "")
        if kind in UNSUPPORTED_EVENTS:
            self.log.debug("[world-journey] 跳过不适用的第三方扩展事件 %s（seq=%s）", kind, event.get("seq"))
            return
        deliver_enabled = True if self.deliver_enabled is None else self.deliver_enabled()
        if not deliver_enabled:
            # 主动消息关着时默认静默；但「是否自动同意结伴」仍要能在后台看到池内找伴提醒。
            if is_pool_invite_event(event) and self.on_delivered is not None:
                try:
                    self.on_delivered(event, target)
                except Exception as exc:
                    self.log.warning("[world-journey] 静默事件回调失败（seq=%s）：%s", event.get("seq"), exc)
            return
        if not target:
            self.log.warning("[world-journey] 主动事件没有目标会话；只推进 seq。配置 event_target 或先和机器人说句话。")
            return
        if self.event_handler is not None:
            try:
                handled = await self.event_handler(event, target)
            except Exception as exc:
                self.log.warning("[world-journey] 事件接管处理失败（seq=%s）：%s", event.get("seq"), exc)
                handled = False
            if handled:
                self._notify_delivered(event, target)
                return
        if kind in CONTEXT_ONLY_EVENTS:
            if self.remember_report is not None and text:
                maybe = self.remember_report(target, text)
                if inspect.isawaitable(maybe):
                    await maybe
            return
        # 上游那张「好/不好」卡片是给面板按钮的；聊天里没有面板，
        # 就在问题后面补一句能用的一句话答案，不然这条事件只是噪音。
        if kind == "journey.ask" and "/journey_yes" not in text:
            text += "\n（想点头就发 /journey_yes 或 /jy yes；这次先不就 /journey_no。）"
        if is_pool_invite_event(event):
            text = neutralize_pool_invite_text(text)

        photo_bytes: bytes | None = None
        photo_note = ""
        photo = event.get("photo")
        scene = _scene(event)
        automatic = _is_automatic_photo(event)
        # 池内找伴提醒马上要交给 LLM 决策（可能自动接约）；不先等耗时的汇报配图。
        is_report = kind != "journey.photo" and not is_pool_invite_event(event)
        if automatic and scene and self._seen_scene("report", target, scene):
            # 只抑制自动照的聊天通知；相册和 sidecar 事件原样保留。
            self.log.info("[world-journey] 同场景汇报图已送达，跳过自动照片通知（seq=%s）", event.get("seq"))
            return
        image_kind = "automatic" if automatic else ""
        if isinstance(photo, dict) and photo.get("file"):
            with contextlib.suppress(Exception):
                photo_bytes = await self.bridge.media(str(photo["file"]))
        if photo_bytes is None and self.image_factory is not None and is_report:
            prefer_auto = scene and (self._seen_scene("automatic", target, scene)
                                     or await self._has_automatic_photo(event, scene, wait=True))
            if not prefer_auto:
                try:
                    photo_bytes, photo_note = await self.image_factory(event)
                except Exception as exc:
                    photo_note = "（配图没生成，先发文字）"
                    self.log.warning("[world-journey] 汇报配图失败（seq=%s）：%s", event.get("seq"), exc)
                # 汇报图生成期间自动照可能刚好成功；发送前再择一次。
                if scene and (photo_bytes or photo_note) and await self._has_automatic_photo(event, scene, wait=False):
                    photo_bytes, photo_note = None, ""
                if photo_bytes:
                    image_kind = "report"
            else:
                self.log.info("[world-journey] 同场景已有自动照片，汇报仅发文字（seq=%s）", event.get("seq"))
        # 配图失败时在小尾巴里说清楚为什么没图 —— 静默只发文字，看起来像「她今天不想发图」，
        # 而不是「生图接口出错了」。措辞由 image_factory 决定（自拍/空镜的说法不同）。
        if photo_bytes is None and photo_note:
            text = f"{text}\n{photo_note}"
        for attempt in range(3):
            try:
                sent_image = await self.deliver(target, text, photo_bytes)
                if sent_image and photo_bytes and image_kind and scene:
                    self._remember_scene(image_kind, target, scene)
                self._notify_delivered(event, target)
                return
            except Exception as exc:
                if attempt >= 2:
                    self.log.warning("[world-journey] 主动消息发送失败（seq=%s）：%s", event.get("seq"), exc)
                    return
                await asyncio.sleep(1 + attempt)

    def _notify_delivered(self, event: dict[str, Any], target: str) -> None:
        if self.on_delivered is None:
            return
        try:
            self.on_delivered(event, target)
        except Exception as exc:
            self.log.warning("[world-journey] 事件送达回调失败（seq=%s）：%s", event.get("seq"), exc)
