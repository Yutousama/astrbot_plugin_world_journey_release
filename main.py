"""大肥鱼环游世界 · AstrBot 插件。

薄壳：AstrBot 的命令/工具/提示词/主动消息在这里；旅行逻辑全在 raw/ 上游引擎，
通过 engine/sidecar.mjs 的回环 HTTP 调用。上游更新时通常只重建 sidecar，不改这个文件。
"""
from __future__ import annotations

import asyncio
import contextlib
import inspect
import json
import os
import random
import re
import shutil
import subprocess
import time
import urllib.parse
from pathlib import Path
from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

import aiohttp
from astrbot.api import logger
from astrbot.api.event import AstrMessageEvent, filter
from astrbot.api.star import Context, Star, StarTools
from astrbot.core.agent.tool import FunctionTool, ToolSet
from astrbot.core.config.astrbot_config import AstrBotConfig
from astrbot.core.message.components import Image, Plain
from astrbot.core.message.message_event_result import MessageChain
from astrbot.core.provider.entities import ProviderRequest

try:  # AstrBot 推荐的“仅本轮可见”内容块
    from astrbot.core.agent.message import TextPart
except Exception:  # pragma: no cover - 老版本兜底
    TextPart = None  # type: ignore[assignment]

from . import tsx_runtime
from .access import access_allowed
from .bridge import BridgeError, RAW_DIR, SidecarBridge, UPDATER
from .config_map import write_engine_config
from .diary_view import clock_minutes, parse_write_time, plain_text, read_diary_entries
from .depart_decision import (
    DECISION_TIMEOUT_SECONDS,
    DEPART_DECISION_PROMPT,
    DEPART_DECISION_SYSTEM_SUFFIX,
    MAX_DECISION_STEPS,
    decision_event_key,
    decision_reply,
    is_pet_depart_reminder,
    select_decision_tools,
)
from .event_pump import SCENE_HISTORY_LIMIT, EventPump
from .invite_decision import (
    DECISION_SYSTEM_SUFFIX,
    candidate_ids,
    decision_prompt,
    is_pool_invite_event,
    parse_decision,
)
from .spot_decision import (
    SPOT_DECISION_MAX_STEPS,
    SPOT_DECISION_SYSTEM_SUFFIX,
    SPOT_DECISION_TIMEOUT_SECONDS,
    is_spot_scheduling_reminder,
    select_spot_decision_tools,
    spot_decision_prompt,
)
from .maintenance import maintain_plugin_storage, seconds_until_maintenance
from .profile_scope import (
    AccessDecision, ProfileScope, decide_access, event_plugin_allowed,
    is_auto_profile, owner_ready, profile_umo, target_allowed,
)
from .reset import clear_memory_dir, mark_managed
from .session_policy import SessionPolicy
from .tool_policy import ADMIN_ONLY_TOOLS, drop_tool_names, tool_needs_admin
from .upstream_auto import DEFAULT_AUTO_UPDATE_TIME, next_auto_update_at, parse_auto_update_time
from .upstream_version import downgrade_hint, newest_version, read_pkg_version, version_key

PLUGIN_NAME = "astrbot_plugin_world_journey"

# 功能 → 上游 raw 最低版本（对应 raw/CHANGELOG 的「功能引入」条目）。
# 「壳新 raw 旧」时的典型错法：命令在壳里有、raw 里没这功能 —— 旧 raw 找不到
# 方法/参数会**静默给错行为**（点头答不上、题材拍成普通风景）。命中指令先按
# 这张表比对版本，不足就不去调引擎，直接回升级指引。
_FEATURE_MIN_RAW: dict[str, tuple[str, str]] = {
    # 0.7.9：待批卡片进快照 + 面板「好/不好」即 answerAsk
    "ask": ("点头卡片答复（/journey_yes、/journey_no）", "0.7.9"),
    # 0.5.19：「叫她回来」面板按钮与 returnHome
    "back": ("叫她回来（/journey_back）", "0.5.19"),
    # 0.8.5：journey_photo 的 subject 六题材
    "photo_subject": ("带题材的拍照（/journey_photo …）", "0.8.5"),
    # 1.0.7：journey_photo 的 focus（她自己补一句怎么拍）
    "photo_focus": ("拍照带上「怎么拍」那句（/journey_photo …）", "1.0.7"),
    # 1.0.9：journey_photo 的 describe（她自己写画面里有什么）
    "photo_describe": ("拍照带上「画面里是什么」那句（/journey_photo …）", "1.0.9"),
    # 1.0.6：journey_plan_change，改今天还没逛到的那一格
    "plan_change": ("改今天的行程（/journey_change …）", "1.0.6"),
    # 1.0.10：journey_set_slot，改今天某一格
    "set_slot": ("改今天某一格（/journey_slot …）", "1.0.10"),
    # 1.6.18：journey_eat，真改日程 + 高德查实店名
    "eat": ("点名要吃某一样（/journey_eat …）", "1.6.18"),
    # 1.2.x（Discussion #586，2026-11-11）：mates 面板 = 快照里的「路上遇见的人」
    "mates": ("看她记得的同行的人（/journey_mates）", "1.2.2"),
    # 1.8.0：journey_signpost，在这座城留一句给后来的人（需要碰面服务器）
    "signpost": ("在这座城留一句路标（/journey_signpost …）", "1.8.0"),
    # 2.15.10：共同行程 ownerPlans（只存意向；通过上游 now 面板方法增删）
    "owner_plan": ("共同行程（/journey_owner_plan …）", "2.15.10"),
    # 2.16.0：journey_photo 的 prompt 可口头覆盖取景地点与画面内容
    "photo_prompt": ("用自然语言指定取景（/journey_photo …）", "2.16.0"),
}

# 功能 → sidecar /api/health 里 capabilities() 的实测键名（adapter/bridge.ts）。
# 版本表只是文案素材与离线兜底；**判定以实测为准**，上游改名/新增时自动跟上。
# 新增面板方法类指令时：bridge.ts capabilities() 加一行、这张表和上面那张各加一条。
_FEATURE_CAP_KEY: dict[str, str] = {
    "ask": "answerAsk",
    "back": "returnHome",
    "photo_subject": "photoSubject",
    "photo_focus": "photoFocus",
    "photo_describe": "photoDescribe",
    "plan_change": "planChange",
    "set_slot": "setSlot",
    "eat": "eat",
    "mates": "matesPanel",
    "signpost": "signpost",
    # ownerPlans 没有独立工具/能力键；空键让 _require_raw 走最低版本兜底。
    "owner_plan": "",
    "photo_prompt": "photoPrompt",
}

# 「哪一顿」的说法。`journey_eat` 的 `time` 认这些，也认钟点；留空 = 上游按她当地时间落在哪一餐。
_MEAL_WORDS = frozenset({"早饭", "早餐", "午饭", "中餐", "晚饭", "晚餐", "宵夜", "夜宵"})


class WorldJourneyPlugin(Star):
    def __init__(self, context: Context, config: AstrBotConfig):
        super().__init__(context)
        self.context = context
        self._config_obj = config
        self.cfg: dict[str, Any] = config
        self.plugin_dir = Path(__file__).resolve().parent
        try:
            self.data_dir = Path(StarTools.get_data_dir(PLUGIN_NAME))
        except Exception:
            self.data_dir = self.plugin_dir / "data"
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.engine_dir = self.data_dir / "engine"
        self.engine_dir.mkdir(parents=True, exist_ok=True)
        self._normalize_image_model()
        self._normalize_image_shape()
        self._normalize_image_compat()
        self._normalize_depart_mode()
        self.state = self._load_state()
        # AstrBot 可能有多份「配置文件」（abconf），但本插件配置只有一份、sidecar 也只有一个。
        # 因此一个进程只服务一份配置文件（owner）；归属判断全在 profile_scope 里，见 §隔离。
        self.scope = ProfileScope(self.context, PLUGIN_NAME)
        self._refresh_profile_choices()
        self.session_policy = SessionPolicy(PLUGIN_NAME, log=logger)
        self._warned: set[str] = set()
        self._tool_names: set[str] = set()
        # bound_profile=auto 时只清一次记住的归属，避免每条消息都清一遍。
        self._auto_owner_cleared = False
        self.bridge = SidecarBridge(data_dir=self.data_dir, config=self.cfg, log=logger)
        self.pump: EventPump | None = None
        self._tools: list[FunctionTool] = []
        self._ready_lock = asyncio.Lock()
        self._upstream_update_lock = asyncio.Lock()
        self._photo_task: asyncio.Task[None] | None = None
        self._diary_task: asyncio.Task[None] | None = None
        self._invite_task: asyncio.Task[None] | None = None
        self._invite_queue: list[dict[str, Any]] = []
        self._storage_task: asyncio.Task[None] | None = None
        self._auto_update_task: asyncio.Task[None] | None = None
        self._diary_lock = asyncio.Lock()
        self._diary_notify_lock = asyncio.Lock()
        self._diary_next_attempt = 0.0
        self._recent_reports: list[str] = []
        self._report_target = ""
        # 上游源码被装回旧版时的提示（/journey_debug 里也显示）。
        self._upstream_hint = ""
        self._register_config_web()

    def _register_config_web(self) -> None:
        """在支持 Plugin Views 的 AstrBot 上提供日记、旅拍与设置页面。"""
        try:
            from .config_web import register_web_routes

            register_web_routes(self)
        except Exception as exc:
            logger.warning("[world-journey] 配置中心 Web 接口注册失败：%s", exc)
        try:
            from .content_web import register_content_routes

            register_content_routes(self)
        except Exception as exc:
            logger.warning("[world-journey] 日记/旅拍 Web 接口注册失败：%s", exc)

    def _normalize_image_model(self) -> None:
        """老版本把「生图模型名」存成单个字符串；列表控件要数组，迁移一次并写回。

        不迁移的话设置页会把这个字符串当成「只有一个字符」的列表来显示，
        用户点开看到的模型名是残缺的。
        """
        current = self.cfg.get("image_model")
        if not isinstance(current, str):
            return
        models = [part.strip() for part in re.split(r"[\n,，;；]+", current) if part.strip()]
        self.cfg["image_model"] = models
        with contextlib.suppress(Exception):
            self._config_obj.save_config()

    def _normalize_image_shape(self) -> None:
        """把「接口形状」合并掉的四个旧字段从配置里清掉（面板上已经没有这一项了）。

        形状现在固定 auto：地址 + 模型名足够认得出该用哪种写法（实测中转站上按模型名
        认的都对）。旧四键在 TS 里的优先级**高于**模型名猜测，留着它们就等于让 auto 失效，
        所以这里不是「折算成新键」，而是直接清空。

        两处例外只提示不删：`selfie_image_field` 填过非默认字段名、`selfie_native_url`
        填过完整端点 —— 那是有人真的在用它。既然面板没了、也不再映射进引擎，
        要继续生效得改走 `extra_config`（提示里写清楚）。
        """
        changed = False
        legacy_mode = str(self.cfg.get("selfie_mode") or "").strip()
        legacy_json = self.cfg.get("selfie_edit_json")
        legacy_field = str(self.cfg.get("selfie_image_field") or "").strip()
        legacy_native = str(self.cfg.get("selfie_native_url") or "").strip()
        if legacy_mode or legacy_json or legacy_field or legacy_native:
            logger.info(
                "[world-journey] 「自拍·接口模式」等四个旧字段已随「接口形状」一起退场，"
                "形状固定 auto（按模型名认：含 grok→grok、gpt-image→openai）。"
                "旧值：mode=%s edit_json=%s image_field=%s native_url=%s",
                legacy_mode or "（空）", bool(legacy_json), legacy_field or "（空）",
                "已填" if legacy_native else "（空）",
            )
        if legacy_field and legacy_field != "image_url":
            logger.warning(
                "[world-journey] 你填过参考图字段名 %s；面板和引擎都不再认这一项，"
                "要继续用请在 extra_config 里写 {\"selfieImageField\": \"%s\"}。",
                legacy_field, legacy_field,
            )
        if legacy_native:
            logger.warning(
                "[world-journey] 你填过万相原生端点；要继续用请在 extra_config 里写 "
                "{\"selfieNativeUrl\": \"%s\"}。", legacy_native,
            )
        for key, blank in (("selfie_mode", ""), ("selfie_edit_json", False),
                           ("selfie_image_field", ""), ("selfie_native_url", ""),
                           # 形状固定 auto 之后 `image_shape` 已经不再映射；留着只会在
                           # 配置文件里立一个看着像开关、其实没人读的死键。
                           ("image_shape", "")):
            if key in self.cfg and self.cfg[key] != blank:
                self.cfg[key] = blank
                changed = True
        if changed:
            with contextlib.suppress(Exception):
                self._config_obj.save_config()

    def _normalize_image_compat(self) -> None:
        """「不发 size」「不发 response_format」两个开关并成一个「请求字段兼容」。

        这两个开关用法完全一样（按报错只关对应那一个），并成一个下拉之后面板少一行、
        语义没变宽 —— 引擎侧仍然是两个 bool（config_map.py 展开），TS 一行都不用改。
        """
        no_size = self.cfg.get("image_no_size") is True
        no_format = self.cfg.get("image_no_response_format") is True
        if not no_size and not no_format:
            return
        folded = "both" if (no_size and no_format) else ("no_size" if no_size else "no_format")
        current = str(self.cfg.get("image_compat") or "").strip().lower()
        if current in ("", "none"):
            self.cfg["image_compat"] = folded
        self.cfg["image_no_size"] = False
        self.cfg["image_no_response_format"] = False
        logger.info(
            "[world-journey] 「不发 size」「不发 response_format」已合并成「生图·请求字段兼容」→ %s。",
            folded,
        )
        with contextlib.suppress(Exception):
            self._config_obj.save_config()

    def _normalize_depart_mode(self) -> None:
        """旧「出门等你点头」→ 上游 2.22.0 的三档发车模式（一次性迁移）。

        ask_before_depart=true 的用户原本要点头才出门，迁成 ask_user；旧 false
        采用上游的新默认 pet_decide（想保持过去的自动发车，请在设置里选 auto）。
        AstrBot 可能先把新字段的默认 pet_decide 填进 cfg，所以要连同默认值一起判。
        """
        if self.cfg.get("ask_before_depart") is not True:
            return
        current = str(self.cfg.get("depart_mode") or "").strip()
        if current in ("", "pet_decide"):
            self.cfg["depart_mode"] = "ask_user"
            logger.info(
                "[world-journey] 旧「出门等你点头」已迁移为「发车模式=出发前先问我」；"
                "想恢复旧的自动发车请选 auto。"
            )
        self.cfg["ask_before_depart"] = False
        with contextlib.suppress(Exception):
            self._config_obj.save_config()

    # ---------------- 生命周期 ----------------
    async def initialize(self) -> None:
        if not self._enabled:
            logger.info("[world-journey] 插件在配置里关闭，不启动 sidecar。")
            return
        # 上游降级提示不依赖 sidecar，先查一遍；即使这次不启动也能在 /journey_debug 看到。
        self._check_upstream_versions()
        self._refresh_profile_choices()
        self._apply_auto_owner()
        ready, owner, reason = owner_ready(
            self.scope, self.cfg, str(self.state.get("owner_profile") or "")
        )
        if not ready:
            if reason == "no_owner":
                logger.info(
                    "[world-journey] 还没有确定这个旅行属于哪份 AstrBot 配置文件；"
                    "等第一个会话后再启动 sidecar。想固定请在【基本】手动指定归属的 AstrBot 配置文件 "
                    "(bound_profile)，或【主动消息】发给谁 (event_target)。"
                )
            elif reason == "owner_disabled":
                logger.warning(
                    "[world-journey] 归属配置文件「%s」的插件启用列表里没有 %s，插件保持停止。",
                    self.scope.display_name(owner or ""), PLUGIN_NAME,
                )
            else:
                available = "、".join(self.scope.available()) or "（读不到配置文件列表）"
                logger.warning(
                    "[world-journey] 配置文件归属无效（%s），插件保持停止；"
                    "请检查 bound_profile / event_target。可填的配置文件：%s",
                    reason, available,
                )
            return
        try:
            self._write_engine_config()
        except Exception as exc:
            logger.error("[world-journey] 配置写不出来：%s", exc)
            return
        try:
            await self._ensure_ready()
        except Exception as exc:
            logger.error("[world-journey] sidecar 启动失败：%s", exc)
            return
        try:
            health = await self.bridge.health()
            logger.info(
                "[world-journey] 就绪：配置文件 %s，上游 %s，地址 %s，工具 %s 个",
                self._owner_display() or owner or "?",
                health.get("upstreamVersion"), self.bridge.base_url or "?", len(self._tools),
            )
        except Exception:
            logger.info("[world-journey] 就绪（配置文件 %s）。", self._owner_display() or owner or "?")

    async def terminate(self) -> None:
        if self._storage_task is not None:
            self._storage_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._storage_task
            self._storage_task = None
        await self._stop_auto_update_task()
        await self._stop_diary_task()
        await self._cancel_photo_task()
        await self._stop_invite_task()
        if self.pump is not None:
            await self.pump.stop()
            self.pump = None
        self._unregister_tools()
        with contextlib.suppress(Exception):
            await self.bridge.stop()
        self._save_state()
        logger.info("[world-journey] 已停止。")

    @property
    def _enabled(self) -> bool:
        return bool(self.cfg.get("enabled", True))

    # ---------------- 配置文件归属 ----------------
    def _refresh_profile_choices(self) -> None:
        """把当前 AstrBot 的配置文件列表注入 `bound_profile` 的下拉 options。

        AstrBot 没有「配置文件」专用选择控件，但 string + options 会渲染成下拉框；
        列表只能在插件加载时按当前 profile 动态生成，重载插件后刷新。
        """
        try:
            schema = getattr(self._config_obj, "schema", None)
            if not isinstance(schema, dict) or not self.scope.supported:
                return
            entry = schema.get("bound_profile")
            if not isinstance(entry, dict):
                return
            choices = self.scope.profile_choices()
            if not choices:
                return
            options = ["", "auto"]
            labels = [
                "自动（跟随 event_target / 已记住的归属）",
                "重新自动判定（清除记住的归属）",
            ]
            subtitles = [
                "留空：event_target → 已记住的归属 → 第一个合格会话",
                "清空 plugin_state.json 里的 owner_profile 后重新判定",
            ]
            for value, label, sub in choices:
                options.append(value)
                labels.append(label)
                subtitles.append(sub)
            entry["options"] = options
            entry["labels"] = labels
            entry["subtitles"] = subtitles
        except Exception as exc:
            logger.debug("[world-journey] 配置文件下拉列表注入失败：%s", exc)

    def _apply_auto_owner(self) -> None:
        """bound_profile=auto：清掉记住的归属，回到「target → 第一个会话」自动判定。"""
        if not is_auto_profile(self.cfg.get("bound_profile")):
            return
        if self._auto_owner_cleared:
            return
        self._auto_owner_cleared = True
        if self.state.pop("owner_profile", None) is not None:
            self._save_state()
        logger.info(
            "[world-journey] bound_profile=auto：已清除记住的归属；"
            "按 event_target 或第一个合格会话重新判定。"
        )

    def _owner_status(self) -> tuple[bool, str | None, str]:
        return owner_ready(
            self.scope, self.cfg, str(self.state.get("owner_profile") or "")
        )

    def _owner_ready(self) -> bool:
        if not self._enabled:
            return False
        self._apply_auto_owner()
        ok, owner, reason = self._owner_status()
        if not ok:
            self._warn_owner_not_ready(owner, reason)
        return ok

    def _owner_display(self) -> str:
        _ok, owner, _reason = self._owner_status()
        if not owner:
            return ""
        return self.scope.display_name(owner) or owner

    def _owner_reason(self) -> str:
        ok, owner, reason = self._owner_status()
        if ok:
            return ""
        if reason == "no_owner":
            return (
                "还没有确定这个旅行属于哪份 AstrBot 配置文件：先和机器人说一句话，"
                "或在插件配置里设置【主动消息】发给谁 (event_target) / 【基本】bound_profile"
            )
        if reason == "owner_disabled":
            return f"归属配置文件「{self.scope.display_name(owner or '')}」没有启用本插件"
        if reason == "bound_unresolved":
            return "bound_profile 找不到对应的 AstrBot 配置文件"
        if reason == "target_unresolved":
            return "event_target 找不到对应的 AstrBot 配置文件"
        return reason

    def _warn_owner_not_ready(self, owner: str | None, reason: str) -> None:
        if reason == "no_owner":
            # 首次运行还没认领，属于正常状态；initialize 已经提示过一次。
            return
        if reason == "owner_disabled":
            self._warn_once(
                f"owner-disabled:{owner or ''}",
                "[world-journey] 归属配置文件「%s」的插件启用列表里没有 %s，插件保持停止。",
                self.scope.display_name(owner or ""), PLUGIN_NAME,
            )
        elif reason in ("bound_unresolved", "target_unresolved"):
            self._warn_once(
                f"owner-invalid:{reason}",
                "[world-journey] %s，插件保持停止；不会退回到其它配置文件。",
                self._owner_reason(),
            )

    def _warn_once(self, key: str, message: str, *args: Any) -> None:
        if key in self._warned:
            return
        self._warned.add(key)
        logger.warning(message, *args)

    def _record_owner(self, owner: str | None) -> None:
        if not owner:
            return
        if str(self.state.get("owner_profile") or "") == owner:
            return
        self.state["owner_profile"] = owner
        self._save_state()

    def _target_allowed(self, target: str) -> bool:
        text = str(target or "").strip()
        if not text:
            return False
        persisted = str(self.state.get("owner_profile") or "")
        # 这两个目标是 owner 授权来源，unique_session 下用隔离 UMO 反查配置文件名会误判，
        # 直接信任：last_umo 只会在 _access_ok 通过后写入；event_target 是 owner 的来源本身。
        if text == str(self.state.get("last_umo") or "").strip():
            owner_key = str(self.state.get("owner_profile") or "")
            last_owner = str(self.state.get("last_umo_owner") or "")
            if not owner_key or last_owner == owner_key:
                return True
        _owner, source = self.scope.owner_from_config(self.cfg, persisted)
        if source == "target" and text == str(self.cfg.get("event_target") or "").strip():
            return True
        allowed = target_allowed(self.scope, self.cfg, persisted, text)
        if not allowed:
            self._warn_once(
                f"target:{text}",
                "[world-journey] 目标会话 %s 不属于归属配置文件「%s」，已忽略。",
                text, self._owner_display() or "?",
            )
        return allowed

    async def _ensure_ready(self) -> None:
        if not self._enabled:
            raise BridgeError("插件在配置里关闭了")
        if not self._owner_ready():
            raise BridgeError(self._owner_reason())
        async with self._ready_lock:
            if not self.bridge.ready:
                self.bridge.config = self.cfg
                self._write_engine_config()
                self._mark_memory_dir()
                await self.bridge.start()
            if not self._tools:
                await self._register_tools()
            # owner 可能在运行期被重新启用（配置文件改了 plugin_set 但 AstrBot 不重载插件）。
            if self.pump is None:
                self._start_pump()
            if self._diary_task is None:
                self._start_diary_task()
            if self._storage_task is None or self._storage_task.done():
                self._storage_task = asyncio.create_task(self._maintain_storage(), name="world-journey-storage")
            self._start_auto_update_task()

    async def _maintain_storage(self) -> None:
        while True:
            try:
                if self._enabled and self._owner_ready():
                    # 与配置原子写入和 stderr 追加在同一事件循环串行，避免误删刚启用的缓存。
                    maintain_plugin_storage(self.data_dir)
            except Exception:
                logger.warning("[world-journey] 缓存和诊断日志维护失败，将在下次定时继续。")
            await asyncio.sleep(seconds_until_maintenance())

    # ---------------- 工具 ----------------
    async def _register_tools(self) -> None:
        decls = await self.bridge.tools()
        tools: list[FunctionTool] = []
        for decl in decls:
            name = str(decl.get("name") or "").strip()
            if not name:
                continue
            parameters = decl.get("parameters")
            if not isinstance(parameters, dict):
                parameters = {"type": "object", "properties": {}}
            handler = self._make_tool_handler(name)
            try:
                tools.append(FunctionTool(
                    name=name,
                    description=str(decl.get("description") or ""),
                    parameters=parameters,
                    handler=handler,
                ))
            except Exception as exc:
                logger.warning("[world-journey] 工具 %s 注册构造失败：%s", name, exc)
        if not tools:
            logger.warning("[world-journey] 上游没有返回任何工具。")
            return
        try:
            self.context.add_llm_tools(*tools)
        except AttributeError:
            # 旧版 AstrBot 兼容
            self.context.provider_manager.llm_tools.func_list.extend(tools)
        self._tools = tools
        self._tool_names = {tool.name for tool in tools}
        logger.info("[world-journey] 注册工具：%s", "、".join(t.name for t in tools))

    def _make_tool_handler(self, name: str):
        plugin = self

        async def handler(event: AstrMessageEvent, **kwargs: Any) -> str:
            if not await plugin.session_policy.allows_event(event):
                return "这个旅行工具在当前会话被禁用了。"
            if not plugin._access_ok(event):
                return "这个旅行工具在当前会话或 AstrBot 配置文件下不可用。"
            if tool_needs_admin(name) and not plugin._can_control(event):
                return "这个操作需要管理员；可以在插件配置里关掉 admin_only_controls。"
            plugin._note_umo(event)
            try:
                await plugin._ensure_ready()
                if name == "journey_photo":
                    # 只标记模型工具入口，不改变命令、面板或主动配图的行为。
                    kwargs["__journeyLlmPhoto"] = True
                result = await plugin.bridge.call_tool(name, kwargs)
            except Exception as exc:
                return f"旅行工具暂时不可用：{exc}"
            text = str(result.get("text") or "")
            if name == "journey_diary_write":
                # 模型主动写日记也补上推送；失败只记日志，不能影响工具结果。
                with contextlib.suppress(Exception):
                    await plugin._after_tool_diary_write(kwargs, result)
            return ("⚠ " + text) if result.get("isError") else text

        return handler

    def _unregister_tools(self) -> None:
        for tool in self._tools:
            with contextlib.suppress(Exception):
                self.context.unregister_llm_tool(tool.name)
        self._tools = []
        self._tool_names = set()

    # ---------------- 提示词 ----------------
    @filter.on_llm_request()
    async def inject_prompt(self, event: AstrMessageEvent, req: ProviderRequest) -> None:
        if not await self.session_policy.allows_event(event):
            # 会话级自定义规则禁用了本插件：连工具 schema 都不给模型看。
            self._drop_tools(req, self._tool_names)
            return
        if not self._access_ok(event):
            # 归属之外 / 控制范围之外的配置：连工具 schema 都不给模型看。
            self._drop_tools(req, self._tool_names)
            return
        self._note_umo(event)
        if not self._can_control(event):
            # 非管理员看不到「控制类」工具；只删本插件已注册的名字，避免误伤别的插件。
            self._drop_tools(req, ADMIN_ONLY_TOOLS & self._tool_names)
        if not bool(self.cfg.get("inject_prompt", True)):
            return
        if not self.bridge.ready:
            # 运行期才在 owner 配置里启用插件时，不用等 AstrBot 重载：这里补一次启动。
            try:
                await self._ensure_ready()
            except Exception as exc:
                logger.debug("[world-journey] 提示词注入前启动 sidecar 失败：%s", exc)
                return
        if not self.bridge.ready:
            return
        try:
            text = await self.bridge.prompt()
        except Exception as exc:
            logger.debug("[world-journey] 提示词拉取失败：%s", exc)
            text = ""
        parts: list[str] = []
        if text.strip():
            parts.append(text.strip())
        recent = self._recent_reports_block(event)
        if recent:
            parts.append(recent)
        if not bool(self.cfg.get("auto_accept_invites", True)):
            parts.append(
                "主人没有开启「是否自动同意结伴」：看到池子里的找伴邀约只转告，"
                "不要自行调用 journey_accept；只有主人明确说要搭伴时再处理。"
            )
        if parts:
            self._append_extra_user_content(req, "\n\n".join(parts))

    @staticmethod
    def _append_extra_user_content(req: ProviderRequest, text: str) -> bool:
        """用临时内容块注入，不改 system prompt，避免破坏 prompt cache。"""
        if not text.strip():
            return False
        if TextPart is None:
            logger.warning("[world-journey] 当前 AstrBot 不支持 TextPart，跳过提示词注入")
            return False
        parts = getattr(req, "extra_user_content_parts", None)
        if not isinstance(parts, list):
            logger.warning("[world-journey] 当前 AstrBot 不支持 extra_user_content_parts，跳过提示词注入")
            return False
        try:
            part = TextPart(text=text)
            mark = getattr(part, "mark_as_temp", None) or getattr(part, "make_as_temp", None)
            if not callable(mark):
                logger.warning("[world-journey] 当前 AstrBot 不支持临时内容块，跳过提示词注入")
                return False
            parts.append(mark())
            return True
        except Exception as exc:  # pragma: no cover - 防御
            logger.warning("[world-journey] 提示词注入失败：%s", exc)
            return False

    def _recent_report_limit(self) -> int:
        """保留/注入几条汇报；0 = 关闭。

        旧「inject_recent_reports」开关已并进「recent_report_count」（0 = 关）。
        老配置里显式把旧开关选成关的仍然优先 —— schema 删掉后 AstrBot 不会清除
        配置文件里的旧值，`cfg.get` 照样读得到，行为不翻转。
        """
        if self.cfg.get("inject_recent_reports") is False:
            return 0
        raw = self.cfg.get("recent_report_count", 5)
        try:
            value = int(raw)
        except (TypeError, ValueError):
            value = 5
        return max(0, min(20, value))

    def _recent_reports_block(self, event: AstrMessageEvent) -> str:
        count = self._recent_report_limit()
        if count <= 0:
            return ""
        if not self._recent_reports or not self._report_target:
            return ""
        umo = str(getattr(event, "unified_msg_origin", "") or "").strip()
        if self._report_target not in {umo, profile_umo(event)}:
            return ""
        reports = self._recent_reports[-count:]
        return "最近发给这个会话的旅行汇报（从旧到新）：\n" + "\n".join(f"- {r}" for r in reports)

    # ---------------- 主动消息 ----------------
    def _start_pump(self) -> None:
        if self.pump is not None:
            return
        if not self._owner_ready():
            return
        target = str(self.cfg.get("event_target") or "").strip()
        if target and not self._target_allowed(target):
            target = ""
        mode = str(self.cfg.get("report_image_mode") or "off").lower()
        self.pump = EventPump(
            bridge=self.bridge,
            state=self.state,
            save_state=self._save_state,
            deliver=self._deliver,
            log=logger,
            # owner / 配置文件可能运行期变化：不要让 pump 拿着启动时的布尔值一直发。
            enabled=lambda: self._owner_ready() and (
                bool(self.cfg.get("proactive_enabled", False))
                or bool(self.cfg.get("auto_accept_invites", True))
            ),
            # 自动结伴只看池内提醒、由 LLM 私下决策，不要求主动消息也开着；
            # 主动消息关闭时事件不进聊天，只交给上面的回调。
            deliver_enabled=lambda: self._owner_ready() and bool(self.cfg.get("proactive_enabled", False)),
            debounce_seconds=int(self.cfg.get("debounce_seconds", 60) or 60),
            target=target,
            fallback_umo=lambda: "" if self._access_scope() == "target" else str(self.state.get("last_umo") or ""),
            image_factory=self._maybe_report_image if mode in {"always", "probability"} else None,
            remember_report=self._remember_event_context,
            on_delivered=self._on_event_delivered,
            event_handler=self._handle_autonomous_reminder,
        )
        self.pump.start()

    async def _maybe_report_image(self, event: dict[str, Any]) -> tuple[bytes | None, str]:
        """主动汇报的配图，返回 `(图片字节, 失败时要补的那句小尾巴)`。

        提示词由 sidecar 用**和 /journey_photo 同一套**场景描述生成（含「画面风格」），
        这里只决定要不要配、以及概率。`journey.photo` 事件本身已经带照片，不再叠一张。

        **配图不要求开自拍**：开着 `selfie_enabled` 出带她的自拍，关着出她眼前的景（空镜）。
        以前关着自拍就完全不配图，于是「不想每句话都塞一张自拍、但想配一张风景」做不到；
        现在这一档由 `report_image_mode` 自己决定，成本差异写在配置说明里。

        小尾巴只在**真的试过了且失败**时给（`off`、概率没抽中、事件自带照片都是空串）。
        为什么要这句：配图失败以前只是日志里一行 warning，聊天里她照常说话 ——
        看起来像「今天不想发图」，实际是接口回了 400。把 sidecar 的原因压缩成一小句带上，
        用户不翻日志也知道下一步该改哪个配置。
        """
        if str(event.get("type") or "") == "journey.photo":
            return None, ""
        if not self._owner_ready():
            return None, ""
        # 上游 2.23.1 的旅行生图总闸：壳层的汇报配图同样是旅行生图的一部分，
        # 不能绕过这个开关继续调生图接口。
        if self.cfg.get("image_enabled", True) is False:
            return None, ""
        mode = str(self.cfg.get("report_image_mode") or "off").lower()
        if mode == "off":
            return None, ""
        if mode == "probability":
            try:
                probability = max(0.0, min(1.0, float(self.cfg.get("report_image_probability", 0.3))))
            except (TypeError, ValueError):
                probability = 0.3
            if random.random() >= probability:
                return None, ""
        lead = "本来想配一张自拍" if self.cfg.get("selfie_enabled") else "本来想配一张现场的图"
        try:
            image, reason = await self.bridge.reportImage(str(event.get("text") or ""))
        except Exception as exc:
            logger.warning("[world-journey] 汇报配图异常：%s", exc)
            return None, f"（{lead}，生图没成功：{self._compact_image_reason(str(exc))}）"
        if image:
            return image, ""
        return None, f"（{lead}，生图没成功：{self._compact_image_reason(reason)}）"

    @staticmethod
    def _clip(text: str, limit: int = 60) -> str:
        """尾巴是塞在聊天文字后面的，超过一行就该去掉东西，而不是让用户读一坨。"""
        clean = re.sub(r"\s+", " ", str(text or "")).strip()
        return clean if len(clean) <= limit else clean[:limit].rstrip() + "…"

    @classmethod
    def _compact_image_reason(cls, reason: str) -> str:
        """把 sidecar 那句错误压成能塞进聊天的一小段。

        实测两种真实失败：
        - 中转站不存在的模型：`HTTP 503：{"error":{"code":"model_not_found","message":
          "No available channel for model xxx under group 管理员 (distributor)
          (request id: 20261114…)","type":…}}` —— 光取 `message` 还是 180 字，
          而且那句 `request id` 在聊天里毫无用处（要查号去看日志）；
        - 端口不通：`gpt-image-1：fetch failed`。

        所以：优先取 `message`，**剥掉 `(request id: …)`**，其次只留 `HTTP <码>`，
        都没有就剥掉 `{}"[]` 后截断；最后统一压到 60 字。
        """
        text = str(reason or "").strip()
        if not text:
            return "接口没返回图片"
        message = re.search(r'"message"\s*:\s*"([^"]{1,400})"', text)
        status = re.search(r"HTTP\s+(\d{3})", text)
        code = re.search(r'"code"\s*:\s*"([a-z0-9_]{2,40})"', text)
        if message:
            core = re.sub(r"\s*\(request id:[^)]*\)?\s*", " ", message.group(1))
            core = re.sub(r"\s{2,}", " ", core).strip()
            head = f"HTTP {status.group(1)}" if status else ""
            tail = f"（{code.group(1)}）" if code and code.group(1) not in core else ""
            return cls._clip(f"{head}：{core}{tail}" if head else f"{core}{tail}")
        if status:
            return cls._clip(f"HTTP {status.group(1)}")
        return cls._clip(re.sub(r"[{}\"\[\]]", "", text))

    # ---------------- 自动日记 ----------------
    def _diary_dirs(self, snap: dict[str, Any] | None = None) -> list[Path]:
        """读日记的目录：本机兜底 + raw 当前实际写入的目录（去重）。"""
        dirs: list[Path] = []

        def add(path: Path | None) -> None:
            if path is None:
                return
            try:
                resolved = path.expanduser().resolve()
            except (OSError, RuntimeError):
                resolved = path
            if resolved not in dirs:
                dirs.append(resolved)

        add(self.engine_dir / "diary")
        value = ""
        if snap:
            diary = snap.get("diary") if isinstance(snap.get("diary"), dict) else {}
            value = str(diary.get("dir") or "").strip()
        if not value:
            effective = self._effective_memory_dir()
            if effective is not None:
                value = str(effective)
        if value:
            path = Path(value)
            if not path.is_absolute():
                path = self.plugin_dir / path
            add(path)
        return dirs

    def _diary_write_time(self) -> tuple[int, int] | None:
        """她当地时间的写日记时刻；留空或格式不对 = 关闭。"""
        return parse_write_time(str(self.cfg.get("diary_write_time") or ""))

    def _start_diary_task(self) -> None:
        if not self._owner_ready():
            return
        target = self._diary_write_time()
        if target is not None:
            logger.info("[world-journey] 自动写日记已启用：她当地 %02d:%02d。", target[0], target[1])
        if self._diary_task is None or self._diary_task.done():
            self._diary_task = asyncio.create_task(self._diary_loop())

    async def _stop_diary_task(self) -> None:
        task = self._diary_task
        self._diary_task = None
        if task is not None and not task.done():
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task

    async def _diary_loop(self) -> None:
        while True:
            try:
                await self._maybe_auto_diary()
            except asyncio.CancelledError:
                return
            except Exception as exc:
                logger.warning("[world-journey] 自动日记巡检失败：%s", exc)
            await asyncio.sleep(30)

    async def _maybe_auto_diary(self) -> None:
        """到她当地的目标时刻后，若当天还没写，就生成并写一篇。"""
        if not self._owner_ready():
            return
        target = self._diary_write_time()
        if target is None:
            return
        if time.monotonic() < self._diary_next_attempt:
            return
        async with self._diary_lock:
            if time.monotonic() < self._diary_next_attempt:
                return
            try:
                snap = await self.bridge.status()
            except Exception as exc:
                self._diary_next_attempt = time.monotonic() + 300
                logger.debug("[world-journey] 自动日记：暂时读不到她的时钟（%s）", exc)
                return
            date_key = str(snap.get("dateKey") or "").strip()
            clock = str(snap.get("clock") or "").strip()
            minutes = clock_minutes(clock)
            if not date_key or minutes is None:
                return
            if minutes < target[0] * 60 + target[1]:
                return
            if str(self.state.get("diary_written_date") or "") == date_key:
                return
            if any(entry.date_key == date_key for entry in read_diary_entries(self._diary_dirs(snap))):
                self.state["diary_written_date"] = date_key
                self._save_state()
                return
            try:
                await self._write_auto_diary(snap, date_key)
            except Exception as exc:
                self._diary_next_attempt = time.monotonic() + 600
                logger.warning("[world-journey] 自动日记失败：%s（10 分钟后重试）", exc)

    async def _write_auto_diary(self, snap: dict[str, Any], date_key: str) -> None:
        if not self._owner_ready():
            return
        provider = await self._get_provider()
        if provider is None:
            raise RuntimeError("AstrBot 没有可用的 LLM provider")
        system_prompt = await self.bridge.prompt()
        instruction = self._diary_instruction(snap)
        response = await asyncio.wait_for(
            provider.text_chat(
                prompt=instruction,
                system_prompt=(
                    f"{system_prompt}\n\n"
                    "现在只输出这篇日记的正文：不要标题、不要日期、不要 Markdown、"
                    "不要列表、不要工具调用或任何解释。"
                ),
                session_id=f"world_journey_diary_{date_key}",
            ),
            timeout=180,
        )
        body = self._clean_diary_body(str(getattr(response, "completion_text", "") or ""))
        if not body:
            raise RuntimeError("模型返回了空日记")
        # 生成要几十秒，期间用户可能手动写了：再确认一次，别覆盖。
        if any(entry.date_key == date_key for entry in read_diary_entries(self._diary_dirs(snap))):
            self.state["diary_written_date"] = date_key
            self._save_state()
            return
        if not self._owner_ready():
            return
        result = await self.bridge.call_tool(
            "journey_diary_write",
            {"body": body, "dateKey": date_key},
        )
        message = str(result.get("text") or "")
        if result.get("isError") and "只存到本机" not in message:
            raise RuntimeError(message or "日记写入失败")
        if result.get("isError"):
            # 同步盘写不进去但本机兜底成功了：算写成功，只在日志里说一声。
            logger.warning("[world-journey] 自动日记写入回落：%s", message)
        self.state["diary_written_date"] = date_key
        self._save_state()
        self._diary_next_attempt = 0.0
        logger.info("[world-journey] 自动日记已写：%s（%d 字）", date_key, len(body))
        await self._notify_diary_written(snap, date_key, body)

    def _diary_notify_target(self) -> str:
        """日记推送对象：主要通知人 → event_target → 最近会话。

        所有候选都要属于 owner 配置文件；`access_scope=target` 时最后不兜底。
        """
        candidates = (
            str(self.cfg.get("diary_notify_target") or "").strip(),
            str(self.cfg.get("event_target") or "").strip(),
        )
        for target in candidates:
            if target and self._target_allowed(target):
                return target
        if self._access_scope() == "target":
            return ""
        last = str(self.state.get("last_umo") or "").strip()
        if last and self._target_allowed(last):
            return last
        return ""

    async def _after_tool_diary_write(self, args: dict[str, Any], result: dict[str, Any]) -> None:
        """模型主动调 `journey_diary_write` 成功后：当天日记补推送。

        只推「她当地今天」这一篇；补写历史日期不推，免得把旧日记突然发出来。
        当天已经推过（自动日记或上一次工具写）就不重复推。
        """
        text = str(result.get("text") or "")
        if result.get("isError") and "只存到本机" not in text:
            return
        date_key = str(args.get("dateKey") or "").strip()
        if not date_key:
            match = re.search(r"写好了，(\d{4}-\d{2}-\d{2})", text)
            if match:
                date_key = match.group(1)
        if not date_key:
            return
        try:
            snap = await self.bridge.status()
        except Exception:
            return
        today = str(snap.get("dateKey") or "").strip()
        if not today or date_key != today:
            return
        if str(self.state.get("diary_notified_date") or "") == date_key:
            return
        body = str(args.get("body") or "").strip()
        if not body:
            with contextlib.suppress(Exception):
                for entry in read_diary_entries(self._diary_dirs(snap)):
                    if entry.date_key == date_key:
                        body = str(entry.body or "").strip()
                        break
        if not body:
            return
        # 先记「今天已写」，让 23:00 的自动日记直接跳过，不再生成第二篇。
        self.state["diary_written_date"] = date_key
        self._save_state()
        if await self._notify_diary_written(snap, date_key, body):
            logger.info("[world-journey] 工具写日记已推送：%s", date_key)

    async def _notify_diary_written(self, snap: dict[str, Any], date_key: str, body: str) -> bool:
        """把刚写完的日记推给主要通知人；发不出去只记日志，日记已经落盘了。

        同一天只推一次：`diary_notified_date` 会持久化到 plugin_state.json，
        自动日记和工具写共用这一道防重（推送失败不记，留待下次再试）。
        """
        if not bool(self.cfg.get("diary_notify", True)):
            return False
        async with self._diary_notify_lock:
            if str(self.state.get("diary_notified_date") or "") == date_key:
                return False
            if not self._owner_ready():
                return False
            target = self._diary_notify_target()
            if not target:
                logger.info(
                    "[world-journey] 日记没处推送：diary_notify_target / event_target / 最近会话都是空的，"
                    "或目标不属于归属配置文件。"
                )
                return False
            if not self._target_allowed(target):
                return False
            if not await self.session_policy.allows(target):
                logger.info(
                    "[world-journey] 日记目标会话 %s 在 AstrBot 会话规则里禁用了本插件，跳过推送。",
                    target,
                )
                return False
            place = snap.get("place") if isinstance(snap.get("place"), dict) else {}
            city = str((place or {}).get("name") or "").strip()
            header = f"📖 {date_key} 的日记写好了" + (f"（{city}）" if city else "") + "："
            try:
                for chunk in self._split_text(f"{header}\n\n{body}"):
                    ok = await self.context.send_message(target, MessageChain([Plain(chunk)]))
                    if ok is False:
                        raise RuntimeError(f"没有找到匹配的平台/会话：{target}")
                self.state["diary_notified_date"] = date_key
                self._save_state()
                logger.info("[world-journey] 日记已推送给主要通知人：%s", target)
                return True
            except Exception as exc:
                logger.warning("[world-journey] 日记推送失败（%s）：%s", date_key, exc)
                return False

    def _diary_instruction(self, snap: dict[str, Any]) -> str:
        lines = [
            f"现在是当地 {snap.get('dateKey')} {snap.get('clock')}，一天结束了。",
            "用第一人称写今天的旅行日记，2 到 3 段。",
            "只写今天真实发生的事：去了哪儿、看到什么、吃了什么、住哪儿、身体什么感觉。",
            "不要写成攻略，不要总结这个扩展；不要标题、日期、Markdown、列表。",
            "直接给正文。",
            "",
            self._diary_context(snap),
        ]
        return "\n".join(line for line in lines if line is not None).strip()

    def _diary_context(self, snap: dict[str, Any]) -> str:
        lines: list[str] = []
        place = snap.get("place") or {}
        if isinstance(place, dict) and place.get("name"):
            lines.append(f"所在城市：{place['name']}")
        lodging = snap.get("lodging") or {}
        if isinstance(lodging, dict) and lodging.get("name"):
            kind = str(lodging.get("kind") or "").strip()
            lines.append(f"今晚住处：{lodging['name']}{f'（{kind}）' if kind else ''}")
        trip = snap.get("trip") or {}
        if isinstance(trip, dict):
            if trip.get("days"):
                lines.append(f"这一趟第 {int(trip['days'])} 天")
            if trip.get("visited"):
                lines.append(f"这一趟去过 {int(trip['visited'])} 个地方")
        events = self._today_events(snap)
        if events:
            lines.append("今天发生的事：")
            lines.extend(events)
        return "\n".join(lines)

    def _today_events(self, snap: dict[str, Any]) -> list[str]:
        """从事件日志里取她当地「今天」的事，给自动日记当事实依据。"""
        path = self.engine_dir / "events.jsonl"
        try:
            raw_lines = path.read_text(encoding="utf-8").splitlines()[-600:]
        except OSError:
            return []
        events: list[dict[str, Any]] = []
        for line in raw_lines:
            try:
                item = json.loads(line)
            except json.JSONDecodeError:
                continue
            if isinstance(item, dict) and item.get("text"):
                events.append(item)
        if not events:
            return []

        today = str(snap.get("dateKey") or "").strip()
        start_seq = 0
        if today:
            for item in events:
                if item.get("type") == "journey.day" and today in str(item.get("text") or ""):
                    start_seq = int(item.get("seq") or 0)
        selected: list[dict[str, Any]]
        if start_seq:
            selected = [item for item in events if int(item.get("seq") or 0) >= start_seq]
        else:
            zone = self._diary_zone(snap)
            selected = []
            for item in events:
                try:
                    stamp = datetime.fromisoformat(str(item.get("ts") or "").replace("Z", "+00:00"))
                    local = stamp.astimezone(zone)
                except (TypeError, ValueError, OSError):
                    continue
                if local.date().isoformat() == today:
                    selected.append(item)
        if not selected:
            selected = events[-12:]

        out: list[str] = []
        for item in selected[-40:]:
            text = " ".join(str(item.get("text") or "").split())
            if text:
                out.append(text[:300])
        return out

    @staticmethod
    def _diary_zone(snap: dict[str, Any]) -> ZoneInfo:
        place = snap.get("place") or {}
        name = str(place.get("tz") or "").strip() if isinstance(place, dict) else ""
        try:
            return ZoneInfo(name) if name else ZoneInfo("UTC")
        except Exception:
            return ZoneInfo("UTC")

    @staticmethod
    def _clean_diary_body(text: str) -> str:
        body = plain_text(text)
        body = re.sub(r"^```[\w-]*\s*", "", body)
        body = re.sub(r"\s*```$", "", body)
        body = re.sub(r"^(旅行)?日记(正文)?[:：]\s*", "", body)
        body = body.strip()
        if len(body) > 4000:
            body = body[:4000].rstrip() + "…"
        return body

    async def _get_provider(self):
        """指定模型时只按 ID 获取；留空才按日记目标会话选择。"""
        provider_id = str(self.cfg.get("llm_provider_id") or "").strip()
        if provider_id:
            provider = self.context.get_provider_by_id(provider_id=provider_id)
            if not callable(getattr(provider, "text_chat", None)):
                raise RuntimeError("【基本】插件使用的 LLM 模型不可用，请检查该对话模型是否已启用")
            return provider

        umo = self._diary_notify_target()
        if not umo:
            last = str(self.state.get("last_umo") or "").strip()
            umo = last if self._target_allowed(last) else None

        def call(getter):
            if umo is None:
                return getter()
            try:
                return getter(umo=umo)
            except TypeError:
                return getter()

        getter = getattr(self.context, "get_using_provider_async", None)
        if callable(getter):
            provider = call(getter)
        else:
            getter = getattr(self.context, "get_using_provider", None)
            if not callable(getter):
                return None
            provider = call(getter)
        if inspect.isawaitable(provider):
            provider = await provider
        return provider


    async def _deliver(self, target: str, text: str, photo_bytes: bytes | None) -> bool:
        """返回是否实际发送了图片；会话拦截不能计作已发。"""
        if not self._owner_ready():
            return False
        if not self._target_allowed(target):
            return False
        if not await self.session_policy.allows(target):
            self._warn_once(
                f"deliver-session:{target}",
                "[world-journey] 目标会话 %s 在 AstrBot 会话规则里禁用了本插件，跳过主动消息。",
                target,
            )
            return False
        for chunk in self._split_text(text):
            ok = await self.context.send_message(target, MessageChain([Plain(chunk)]))
            if ok is False:
                raise RuntimeError(f"没有找到匹配的平台/会话：{target}")
        sent_image = False
        if photo_bytes:
            ok = await self.context.send_message(target, MessageChain([Image.fromBytes(photo_bytes)]))
            if ok is False:
                raise RuntimeError(f"没有找到匹配的平台/会话：{target}")
            sent_image = bool(ok)
        self._remember_report(target, text)
        return sent_image

    def _remember_report(self, target: str, text: str) -> None:
        """把已送达的汇报（或更新上下文）记入下次聊天的注入块。"""
        if not text.strip():
            return
        snippet = text.strip()
        if len(snippet) > 1200:
            snippet = snippet[:1200] + "…"
        limit = self._recent_report_limit()
        if limit > 0:
            if not self._recent_reports or self._recent_reports[-1] != snippet:
                self._recent_reports.append(snippet)
                self._recent_reports = self._recent_reports[-limit:]
            self._report_target = target

    async def _remember_event_context(self, target: str, text: str) -> None:
        """journey.update 只进上下文，不直接发到会话；仍走和投递一致的权限检查。"""
        if not self._owner_ready() or not self._target_allowed(target):
            return
        if not await self.session_policy.allows(target):
            return
        self._remember_report(target, text)

    # ---------------- pet_decide：发车提醒交给 LLM 自主决定 ----------------
    def _depart_event_done(self, key: str) -> bool:
        done = self.state.get("depart_decision_done")
        return isinstance(done, list) and key in done

    def _mark_depart_event_done(self, key: str) -> None:
        done = self.state.get("depart_decision_done")
        keys = [str(item) for item in done if isinstance(item, str)] if isinstance(done, list) else []
        if key not in keys:
            keys.append(key)
        self.state["depart_decision_done"] = keys[-100:]
        self._save_state()

    def _depart_mode(self) -> str:
        """和上游 resolveDepartMode 一致：显式模式优先，老开关只在没写模式时折算。"""
        mode = str(self.cfg.get("depart_mode") or "").strip()
        if mode:
            return mode
        return "ask_user" if self.cfg.get("ask_before_depart") is True else "pet_decide"

    @staticmethod
    def _llm_provider_id(provider: Any) -> str:
        """从已取到的 provider 对象拿回 tool_loop_agent 需要的 id。"""
        config = getattr(provider, "provider_config", None)
        if isinstance(config, dict):
            value = str(config.get("id") or "").strip()
            if value:
                return value
        meta = getattr(provider, "meta", None)
        if callable(meta):
            with contextlib.suppress(Exception):
                value = str(getattr(meta(), "id", "") or "").strip()
                if value:
                    return value
        return ""

    def _make_decision_event(self, target: str, purpose: str) -> AstrMessageEvent:
        """给自主决策的工具循环造一个真实 AstrMessageEvent。

        事件泵里没有用户消息对象，而工具执行器需要 event 来通过本插件的归属、
        会话规则与管理员门槛。它带的是主动消息 target；role 设为 admin 是因为
        配置已经把这项决定权交给模型，并不是把任意管理员工具交给它：每轮只传
        对应 decision 模块白名单里的极少量旅行工具。
        """
        from astrbot.core.message.components import Plain
        from astrbot.core.platform.astr_message_event import AstrMessageEvent
        from astrbot.core.platform.astrbot_message import AstrBotMessage, MessageMember
        from astrbot.core.platform.message_session import MessageSession
        from astrbot.core.platform.platform_metadata import PlatformMetadata

        session = MessageSession.from_str(target)
        message = AstrBotMessage()
        message.type = session.message_type
        message.self_id = "astrbot"
        message.session_id = session.session_id
        message.message_id = f"world-journey-{purpose}-{int(time.time())}"
        message.sender = MessageMember(user_id=session.session_id, nickname="System")
        message.message = [Plain("")]
        message.message_str = ""
        message.raw_message = ""
        meta = PlatformMetadata(
            name=session.platform_id,
            description=f"world-journey internal {purpose} decision event",
            id=session.platform_id,
        )
        event = AstrMessageEvent("", message, meta, session.session_id)
        event.session = session
        event.role = "admin"
        event.is_wake = True
        event.is_at_or_wake_command = True
        event.set_extra("_session_resolved", True)
        event.set_extra("_role_resolved", True)
        event.set_extra("world_journey_internal", True)
        return event

    async def _decide_pet_departure(self, target: str) -> None:
        """让 LLM 用受限旅行工具自行决定，并把它的最终回话发给主人。"""
        tools = select_decision_tools(self._tools)
        names = {tool.name for tool in tools}
        if "journey_now" not in names or "journey_go_to" not in names:
            raise RuntimeError("当前上游没有提供发车决策所需的旅行工具（journey_now / journey_go_to）")
        provider = await self._get_provider()
        if provider is None:
            raise RuntimeError("没有可用的 LLM provider")
        provider_id = self._llm_provider_id(provider)
        if not provider_id:
            raise RuntimeError("取不到可用 LLM provider 的 id")
        try:
            base_prompt = await self.bridge.prompt()
        except Exception:
            base_prompt = ""
        event = self._make_decision_event(target, "depart")
        response = await asyncio.wait_for(
            self.context.tool_loop_agent(
                event=event,
                chat_provider_id=provider_id,
                prompt=DEPART_DECISION_PROMPT,
                tools=ToolSet(tools=tools),
                system_prompt=f"{base_prompt}\n\n{DEPART_DECISION_SYSTEM_SUFFIX}".strip(),
                max_steps=MAX_DECISION_STEPS,
                tool_call_timeout=120,
            ),
            timeout=DECISION_TIMEOUT_SECONDS,
        )
        text = decision_reply(response)
        if not text:
            raise RuntimeError("LLM 处理完发车决策后没有返回给主人的回话")
        if not self._owner_ready() or not self._target_allowed(target):
            logger.info("[world-journey] pet_decide：LLM 已处理，但目标已不在归属范围内，跳过发送。")
            return
        if not await self.session_policy.allows(target):
            return
        await self._deliver(target, text, None)

    async def _handle_pet_depart_reminder(self, event: dict[str, Any], target: str) -> bool:
        """事件泵接管钩子：pet_decide 提醒不原样发给主人，而是交给 LLM 决策。"""
        if not is_pet_depart_reminder(event):
            return False
        key = decision_event_key(event, target)
        if not key:
            return True
        if self._depart_event_done(key):
            logger.info("[world-journey] pet_decide：这条发车提醒已处理过，忽略重复事件（%s）。", event.get("key"))
            return True
        if self._depart_mode() != "pet_decide":
            logger.info("[world-journey] 当前发车模式不是 pet_decide，忽略旧提醒（%s）。", event.get("key"))
            return True
        if not self._owner_ready() or not self._target_allowed(target):
            return True
        if not await self.session_policy.allows(target):
            return True
        logger.info("[world-journey] pet_decide：把发车提醒交给 LLM 自行决定（%s）。", event.get("key"))
        try:
            await self._decide_pet_departure(target)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            # 不把旧文案当兜底发出去：它会让主人误以为模型仍在等他定目的地。
            # 不记账，下次同一 key 的提醒（例如更新重启后）还能重试。
            logger.warning(
                "[world-journey] pet_decide 自主发车决策失败，本次不发旧提醒；下一次提醒会重试：%s",
                exc,
            )
            return True
        self._mark_depart_event_done(key)
        logger.info("[world-journey] pet_decide：LLM 已自行处理发车提醒并回话（%s）。", event.get("key"))
        return True

    # ---------------- free 白天空档：由 LLM 自主选景点，不向主人发内部提醒 ----------------
    def _spot_event_done(self, key: str) -> bool:
        done = self.state.get("spot_decision_done")
        return isinstance(done, list) and key in done

    def _mark_spot_event_done(self, key: str) -> None:
        done = self.state.get("spot_decision_done")
        keys = [str(item) for item in done if isinstance(item, str)] if isinstance(done, list) else []
        if key not in keys:
            keys.append(key)
        self.state["spot_decision_done"] = keys[-100:]
        self._save_state()

    async def _handle_autonomous_reminder(self, event: dict[str, Any], target: str) -> bool:
        """事件泵接管入口：发车与白天空档都由 LLM 自主决定，不把内部提醒发给主人。"""
        if await self._handle_pet_depart_reminder(event, target):
            return True
        return await self._handle_spot_scheduling_reminder(event, target)

    async def _decide_spot_scheduling(self, target: str, event_text: str) -> str:
        """自由排景点：只让 LLM 看状态/排景点，工具完成后返回给主人的自然回话。"""
        tools = select_spot_decision_tools(self._tools)
        names = {str(getattr(tool, "name", "") or "") for tool in tools}
        if "journey_now" not in names or "journey_set_slot" not in names:
            raise RuntimeError("当前上游没有提供景点自主安排所需的旅行工具（journey_now / journey_set_slot）")
        provider = await self._get_provider()
        if provider is None:
            raise RuntimeError("没有可用的 LLM provider")
        provider_id = self._llm_provider_id(provider)
        if not provider_id:
            raise RuntimeError("取不到可用 LLM provider 的 id")
        try:
            base_prompt = await self.bridge.prompt()
        except Exception:
            base_prompt = ""
        response = await asyncio.wait_for(
            self.context.tool_loop_agent(
                event=self._make_decision_event(target, "spot"),
                chat_provider_id=provider_id,
                prompt=spot_decision_prompt(event_text),
                tools=ToolSet(tools=tools),
                system_prompt=f"{base_prompt}\n\n{SPOT_DECISION_SYSTEM_SUFFIX}".strip(),
                max_steps=SPOT_DECISION_MAX_STEPS,
                tool_call_timeout=120,
            ),
            timeout=SPOT_DECISION_TIMEOUT_SECONDS,
        )
        return decision_reply(response)

    async def _handle_spot_scheduling_reminder(self, event: dict[str, Any], target: str) -> bool:
        """拦下 free 模式的空档提醒：交给 LLM 排，原文不外发、也不问主人。"""
        if not is_spot_scheduling_reminder(event):
            return False
        key = decision_event_key(event, target)
        if not key:
            return True
        if self._spot_event_done(key):
            logger.info("[world-journey] free：这条景点提醒已处理过，忽略重复事件（%s）。", event.get("key"))
            return True
        mode = str(self.cfg.get("spot_scheduling_mode") or "auto").strip().lower()
        if mode != "free":
            logger.info("[world-journey] 当前景点排布模式不是 free，忽略旧提醒（%s）。", event.get("key"))
            return True
        if not self._owner_ready() or not self._target_allowed(target):
            return True
        if not await self.session_policy.allows(target):
            return True
        logger.info("[world-journey] free：把白天空档交给 LLM 自主安排（%s）。", event.get("key"))
        try:
            text = await self._decide_spot_scheduling(target, str(event.get("text") or ""))
            if text:
                if self._owner_ready() and self._target_allowed(target) and await self.session_policy.allows(target):
                    await self._deliver(target, text, None)
                else:
                    logger.info("[world-journey] free：LLM 已安排，但目标已不在归属/会话允许范围内，跳过回话。")
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning(
                "[world-journey] free：LLM 自主安排失败，不发送内部候选提醒；到兜底时间上游会自动补一处：%s",
                exc,
            )
            return True
        self._mark_spot_event_done(key)
        logger.info("[world-journey] free：LLM 已完成白天空档的自主安排（%s）。", event.get("key"))
        return True

    # ---------------- 是否自动同意结伴 ----------------
    def _invite_event_done(self, key: str) -> bool:
        done = self.state.get("invite_decision_done")
        return isinstance(done, list) and key in done

    def _mark_invite_event_done(self, key: str) -> None:
        done = self.state.get("invite_decision_done")
        keys = [str(item) for item in done if isinstance(item, str)] if isinstance(done, list) else []
        if key not in keys:
            keys.append(key)
        self.state["invite_decision_done"] = keys[-100:]
        self._save_state()

    def _on_event_delivered(self, event: dict[str, Any], target: str) -> None:
        """事件成功后若要自动决定搭伙，排入后台队列（不阻塞事件泵）。"""
        if not is_pool_invite_event(event):
            return
        if not bool(self.cfg.get("auto_accept_invites", True)):
            return
        if not self._owner_ready():
            return
        key = str(event.get("key") or "").strip()
        if not key or self._invite_event_done(key):
            return
        if any(str(item.get("key") or "") == key for item in self._invite_queue):
            return
        self._invite_queue.append(dict(event))
        if self._invite_task is None or self._invite_task.done():
            self._invite_task = asyncio.create_task(self._invite_worker())

    async def _invite_worker(self) -> None:
        try:
            while self._invite_queue:
                event = self._invite_queue.pop(0)
                try:
                    await self._auto_decide_invite(event)
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    logger.warning("[world-journey] 自动结伴决策失败：%s", exc)
        finally:
            if not self._invite_queue and self._invite_task is asyncio.current_task():
                self._invite_task = None

    async def _stop_invite_task(self) -> None:
        task = self._invite_task
        self._invite_task = None
        self._invite_queue.clear()
        if task is not None and not task.done():
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await task

    async def _auto_decide_invite(self, event: dict[str, Any]) -> None:
        """池内找伴提醒 → LLM 决策 → 仅对合法候选调 upstream journey_accept。"""
        key = str(event.get("key") or "").strip()
        if not key or self._invite_event_done(key):
            return
        # 先记账：同一事件重放（重启/at-least-once）不重复烧模型。
        self._mark_invite_event_done(key)
        if not bool(self.cfg.get("auto_accept_invites", True)):
            return
        if not self._owner_ready():
            return
        try:
            listing = await self.bridge.call_tool("journey_accept", {})
        except Exception as exc:
            logger.warning("[world-journey] 自动结伴：读池内候选失败：%s", exc)
            return
        if listing.get("isError"):
            logger.info("[world-journey] 自动结伴：本轮没有可看的候选（%s）", str(listing.get("text") or "")[:160])
            return
        listing_text = str(listing.get("text") or "")
        valid_ids = candidate_ids(listing_text)
        if not valid_ids:
            logger.info("[world-journey] 自动结伴：本轮候选列表里没有可接的 id，跳过")
            return
        try:
            provider = await self._get_provider()
        except Exception as exc:
            logger.warning("[world-journey] 自动结伴：LLM 不可用：%s", exc)
            return
        if provider is None:
            logger.warning("[world-journey] 自动结伴：没有可用的 LLM provider，跳过")
            return
        try:
            base_prompt = await self.bridge.prompt()
        except Exception:
            base_prompt = ""
        session_id = f"world_journey_invite_{re.sub(r'[^A-Za-z0-9_-]', '_', key)[:100]}"
        try:
            response = await asyncio.wait_for(
                provider.text_chat(
                    prompt=decision_prompt(str(event.get("text") or ""), listing_text),
                    system_prompt=f"{base_prompt}\n\n{DECISION_SYSTEM_SUFFIX}".strip(),
                    session_id=session_id,
                ),
                timeout=90,
            )
        except Exception as exc:
            logger.warning("[world-journey] 自动结伴：LLM 决策失败，本次不接：%s", exc)
            return
        if not bool(self.cfg.get("auto_accept_invites", True)) or not self._owner_ready():
            return
        raw = str(getattr(response, "completion_text", "") or "")
        chosen = parse_decision(raw, valid_ids)
        if not chosen:
            logger.info("[world-journey] 自动结伴：LLM 决定不接（或回复不合法），跳过")
            return
        try:
            result = await self.bridge.call_tool("journey_accept", {"id": chosen})
        except Exception as exc:
            logger.warning("[world-journey] 自动结伴：接受邀约失败：%s", exc)
            return
        if result.get("isError"):
            logger.warning("[world-journey] 自动结伴：上游拒绝接这条邀约：%s", str(result.get("text") or "")[:200])
            return
        logger.info("[world-journey] 自动结伴：已接下一条约伴邀请（%s）", chosen)

    @staticmethod
    def _split_text(text: str, size: int = 1500) -> list[str]:
        text = text.strip()
        if not text:
            return []
        return [text[i:i + size] for i in range(0, len(text), size)]

    # ---------------- 命令 ----------------
    _HELP_TOKENS = {"help", "h", "?", "？", "帮助", "用法", "怎么用"}

    @filter.command("journey", alias={"旅行", "她在哪", "今日计划", "行程"})
    async def journey(self, event: AstrMessageEvent):
        """她此刻在哪、那边几点、今天剩下怎么过、今晚住哪、这一趟花了多少；/journey help 看全部指令。"""
        if not self._access_ok(event):
            self._deny_access(event)
            return
        arg = self._command_arg(event)
        if arg.lower() in self._HELP_TOKENS:
            yield event.plain_result(self._render_help())
            return
        try:
            await self._ensure_ready()
            # `/api/now` 是她此刻那一段话；`/api/status` 是面板快照（时间轴 / 住宿 / 账目）。
            # 两个都要：前者有身体感觉和「下一个点」，后者才排得出整天的表。
            now_text = await self.bridge.now()
            snap = await self.bridge.status()
        except Exception as exc:
            yield event.plain_result(f"旅行引擎没启动：{exc}")
            return
        self._note_umo(event)
        entries = read_diary_entries(self._diary_dirs(snap))
        today = str(snap.get("dateKey") or "")
        today_written = any(entry.date_key == today for entry in entries)
        diary_days = len(entries)
        if diary_days == 0:
            # 文件暂时读不到时，至少用上游统计里的天数兜底。
            diary = snap.get("diary") if isinstance(snap.get("diary"), dict) else {}
            diary_days = int(diary.get("days") or 0)
        for chunk in self._split_text(self._render_journey(now_text, snap, diary_days, today_written)):
            yield event.plain_result(chunk)

    @staticmethod
    def _render_journey(now_text: str, snap: dict[str, Any], diary_days: int, today_written: bool) -> str:
        """`/journey` 的正文：上游那段「此刻」，加上计划与账目。

        **只补 now 里没有的。** 上游的「此刻」已经说了今晚住什么档次、下一个点是什么，
        再原样贴一遍就成了两段重复的话；这里补的是真店名、地址、完整时间轴和花费。
        """
        lines = [now_text.strip()]
        mode = str(snap.get("mode") or "")
        trip = snap.get("trip") or {}

        if mode == "staying":
            lodging = snap.get("lodging") or {}
            label = str(lodging.get("name") or "").strip()
            kind = str(lodging.get("kind") or "").strip()
            if label:
                room = f"{label}（{kind}）" if kind else label
                price = lodging.get("price")
                if isinstance(price, (int, float)) and price:
                    room += f"，约 {int(price)} 元一晚"
                lines.append(f"住处：{room}")
                address = str(lodging.get("address") or "").strip()
                if address:
                    lines.append(f"　{address}")

        # 时间轴对两种状态都成立：在路上时上游只给「到站」这一条，
        # 到站后才有当天的作息表（plan 是在 `arrive()` 里才排的，不是结算出来的）。
        timeline = [t for t in (snap.get("timeline") or []) if isinstance(t, dict)]
        if timeline:
            past = [t for t in timeline if t.get("past")]
            future = [t for t in timeline if not t.get("past")]
            lines.append("")
            # 先摆刚过去的，再摆接下来的 —— 读起来是「走到这儿了，然后是这些」。
            for item in past:
                lines.append(f"  {item.get('at', '')}  {item.get('what', '')}（刚过去）")
            if future:
                lines.append("今天剩下的安排：" if mode == "staying" else "接下来：")
                for item in future:
                    lines.append(f"  {item.get('at', '')}  {item.get('what', '')}")
            else:
                lines.append("今天的安排都过完了。")

        spend = WorldJourneyPlugin._spend_line(trip)
        if spend:
            lines.append(spend)
        bits = []
        if trip.get("days"):
            bits.append(f"这一趟第 {int(trip['days'])} 天")
        if trip.get("visited"):
            bits.append(f"去过 {int(trip['visited'])} 个地方")
        if bits:
            lines.append("，".join(bits))
        lines.append(f"日记 {diary_days} 天，今天{'已经写了' if today_written else '还没写'}。")

        return "\n".join(lines).strip()

    @staticmethod
    def _spend_line(trip: dict[str, Any]) -> str:
        """账目单独一行：记账关着时说清楚为什么没有数字，而不是静默省略。"""
        if not trip:
            return ""
        if not trip.get("moneyOn"):
            return "记账没开：想看花费，在插件配置里打开 money_enabled，并按需填 budget。"
        spent = int(trip.get("spent") or 0)
        budget = int(trip.get("budget") or 0)
        if budget > 0:
            left = budget - spent
            tail = f"还剩 {left} 元" if left >= 0 else f"已经超了 {-left} 元"
            return f"这一趟花了 {spent} 元 / 预算 {budget} 元，{tail}"
        return f"这一趟花了 {spent} 元（没设预算上限）"

    # ---------------- /jy 简写与指令帮助 ----------------
    #: `/jy <子命令>` → 挂在这个类上的方法名。参数原样转给对应 /journey_* 命令。
    _JY_SUBS = {
        "diary": "journey_diary",
        "note": "journey_note",
        "stats": "journey_stats",
        "draw": "journey_draw",
        "depart": "journey_depart",
        "yes": "journey_yes",
        "no": "journey_no",
        "back": "journey_back",
        "owner_plan": "journey_owner_plan",
        "photo": "journey_photo",
        "eat": "journey_eat",
        "signpost": "journey_signpost",
        "mates": "journey_mates",
        "sync": "journey_sync",
        "debug": "journey_debug",
        "reset": "journey_reset",
        "update": "journey_update",
        "update_tsx": "journey_update_tsx",
    }

    @filter.command("jy")
    async def jy(self, event: AstrMessageEvent):
        """简写指令：/jy 等同 /journey；/jy diary 7 等同 /journey_diary 7；/jy help 看全部指令。"""
        if not self._access_ok(event):
            self._deny_access(event)
            return
        arg = self._command_arg(event)
        if not arg:
            event.set_extra("world_journey_arg_override", "")
            async for out in self.journey(event):
                yield out
            return
        head, _, rest = arg.partition(" ")
        head = head.strip().lower()
        if head in self._HELP_TOKENS:
            yield event.plain_result(self._render_help())
            return
        attr = self._JY_SUBS.get(head)
        if attr is None:
            yield event.plain_result(
                f"没有这个子命令：{head}。"
                "可以用 /jy diary、/jy note、/jy photo 等；完整列表发 /jy help。"
            )
            return
        handler = getattr(self, attr)
        # 子命令内部用 _command_arg 取参；把「<子命令>」剥掉后按覆盖值传入。
        event.set_extra("world_journey_arg_override", rest.strip())
        async for out in handler(event):
            yield out

    @staticmethod
    def _render_help() -> str:
        """/journey help 与 /jy help 的输出；和 README 的命令表保持一致。"""
        return "\n".join([
            "大肥鱼环游世界 · 可用指令：",
            "",
            "/journey（别名 /旅行 /她在哪 /今日计划 /行程；简写 /jy）",
            "　她此刻在哪、那边几点、今天剩下怎么过、今晚住哪、这一趟花了多少",
            "/journey help（或 /jy help）　本指令列表",
            "/journey_depart（别名 /让她出发；/jy depart）　手动让她出发 [管理员]",
            "/journey_yes（别名 /点头；/jy yes）　答应她正在等的那张卡片（出门/接邀约）[管理员]",
            "/journey_no（别名 /摇头；/jy no）　这次先不 [管理员]",
            "/journey_back [travel|instant]（别名 /叫她回来；/jy back …）　这一趟不等了，让她回家；"
            "不传按「回家方式」配置，ask 时先让你选 [管理员]",
            "/journey_photo [题材|画面]（别名 /旅行照片；/jy photo …）　现在拍一张，出图后自动发；"
            "题材如 晚饭/街景/星空/节日/特写，认不出题材就整句当取景/画面要求交给她（上游 2.16+ 支持 ≤300 字 prompt）",
            "/journey_diary [7|2026-11|2026-11-02]（/jy diary …）　读最近几天 / 某个月 / 某一天日记",
            "/journey_note [all|N]（别名 /旅行笔记；/jy note …）　读全部或最近 N 篇日记（默认 1）",
            "/journey_stats（别名 /旅行统计；/jy stats）　走了多少天、去过多少城、日记存在哪",
            "/journey_draw 成都 [理由]（/jy draw …）　记下想去的地方",
            "/journey_eat 火锅 [晚饭|12:30]（别名 /去吃；/jy eat …）　特意去吃某一样：真改今天那一格，并去查真店名 [管理员]",
            "/journey_signpost 一句话（别名 /留路标；/jy signpost …）　在这座城留一句给后来的人（≤40 字，需配碰面服务器）[管理员]",
            "/journey_mates（别名 /路上的人；/jy mates）　她记得的同行过的桌宠：走过几次、上次哪天、她写的那句印象",
            "/journey_owner_plan [list|add|remove]（别名 /共同行程；/jy owner_plan …）　查看、添加或删除「一起商量好的行程」；"
            "add <城市> <天数> [想做的事] [| 备注] [管理员]",
            "/journey_sync（/jy sync）　把她的钟拉回真实时间",
            "/journey_debug（/jy debug）　诊断：版本、sidecar、数据目录 [管理员]",
            "/journey_reset confirm（/jy reset confirm）　重置旅行数据 [管理员]",
            "/journey_update [latest|版本]（/jy update …）　从 npm 更新上游源码 [管理员，需在配置打开 allow_upstream_update；更新日志默认不输出，由 update_show_changelog 控制]",
            "/journey_update_tsx [status]（/jy update_tsx …）　按需下载当前平台的完整 TypeScript 转译器 [管理员；只在更新报错需要时使用]",
            "",
            "[管理员] 的命令默认只限管理员（admin_only_controls 可关）；",
            "更新上游、下载转译器、重置、诊断始终只限管理员，不受该开关影响。",
            "控制范围 access_scope=target 时，只有「主动消息发给谁」的会话能用以上指令。",
        ])

    @filter.command("journey_depart", alias={"让她出发"})
    async def journey_depart(self, event: AstrMessageEvent):
        """手动让她出发（需要控制权限）。"""
        if not self._access_ok(event):
            self._deny_access(event)
            return
        if not self._can_control(event):
            yield event.plain_result("这个操作需要管理员；可以在插件配置里关掉 admin_only_controls。")
            return
        try:
            await self._ensure_ready()
            result = await self.bridge.depart()
        except Exception as exc:
            yield event.plain_result(f"没走成：{exc}")
            return
        yield event.plain_result(result.get("text") or result.get("reason") or "出发了。")

    @filter.command("journey_yes", alias={"点头"})
    async def journey_yes(self, event: AstrMessageEvent):
        """答应她正在等的那张卡片：出门或接邀约（需要控制权限）。"""
        async for out in self._answer_ask(event, True):
            yield out

    @filter.command("journey_no", alias={"摇头"})
    async def journey_no(self, event: AstrMessageEvent):
        """这次先不（需要控制权限）。"""
        async for out in self._answer_ask(event, False):
            yield out

    async def _answer_ask(self, event: AstrMessageEvent, ok: bool):
        """`journey_yes`/`journey_no` 的共同实现：面板那两个按钮在聊天里的替身。"""
        if not self._access_ok(event):
            self._deny_access(event)
            return
        if not self._can_control(event):
            yield event.plain_result("这个操作需要管理员；可以在插件配置里关掉 admin_only_controls。")
            return
        block: str | None
        try:
            await self._ensure_ready()
            block = await self._require_raw("ask")
        except Exception as exc:
            yield event.plain_result(f"没答上：{exc}")
            return
        if block:
            yield event.plain_result(block)
            return
        try:
            result = await self.bridge.ask(ok)
        except Exception as exc:
            yield event.plain_result(f"没答上：{exc}")
            return
        yield event.plain_result(
            str(result.get("text") or result.get("reason")
                or ("他点了头。" if ok else "他答了「先不」。"))
        )

    @filter.command("journey_back", alias={"叫她回来"})
    async def journey_back(self, event: AstrMessageEvent):
        """让她回家；mode 可传 travel（真实在途）或 instant（立刻飞回）。"""
        if not self._access_ok(event):
            self._deny_access(event)
            return
        if not self._can_control(event):
            yield event.plain_result("这个操作需要管理员；可以在插件配置里关掉 admin_only_controls。")
            return
        block: str | None
        try:
            await self._ensure_ready()
            block = await self._require_raw("back")
        except Exception as exc:
            yield event.plain_result(f"没叫回来：{exc}")
            return
        if block:
            yield event.plain_result(block)
            return
        arg = self._command_arg(event).strip().lower()
        if arg not in ("", "travel", "instant"):
            yield event.plain_result("用法：/journey_back [travel|instant]；travel=真实在途回家，instant=立刻飞回。")
            return
        mode = arg or str(self.cfg.get("return_home_mode") or "ask").strip().lower()
        if mode == "ask":
            yield event.plain_result(
                "现在怎么回家？发 /journey_back travel（真实在途走回去）或 /journey_back instant（立刻飞回）。"
                "\n也可以在插件设置里把「回家方式」改成 travel 或 instant。"
            )
            return
        try:
            result = await self.bridge.return_home(mode)
        except Exception as exc:
            yield event.plain_result(f"没叫回来：{exc}")
            return
        yield event.plain_result(str(result.get("text") or result.get("reason") or "叫她回来了。"))

    @staticmethod
    def _render_owner_plans(plans: Any) -> str:
        rows = plans if isinstance(plans, list) else []
        if not rows:
            return "一起商量好的行程还是空的。用 /journey_owner_plan add <城市> <天数> [想做的事] 添加。"
        lines = ["一起商量好的行程（是意向，不是待办清单）："]
        for idx, item in enumerate(rows, 1):
            if not isinstance(item, dict):
                continue
            bits = [str(item.get("cityName") or "？"), f"待 {int(item.get('days') or 0)} 天"]
            if str(item.get("spot") or "").strip():
                bits.append(f"想做：{item['spot']}")
            if str(item.get("note") or "").strip():
                bits.append(f"备注：{item['note']}")
            source = "他定的" if item.get("source") == "owner" else "一起定的"
            lines.append(f"{idx}. {'，'.join(bits)}（{source}）")
        return "\n".join(lines)

    @filter.command("journey_owner_plan", alias={"共同行程"})
    async def journey_owner_plan(self, event: AstrMessageEvent):
        """查看/增删「一起商量好的行程」：list | add <城市> <天数> [想做的事] [| 备注] | remove <序号>。"""
        if not self._access_ok(event):
            self._deny_access(event)
            return
        if not self._can_control(event):
            yield event.plain_result("这个操作需要管理员；可以在插件配置里关掉 admin_only_controls。")
            return
        try:
            await self._ensure_ready()
            block = await self._require_raw("owner_plan")
        except Exception as exc:
            yield event.plain_result(f"共同行程暂时打不开：{exc}")
            return
        if block:
            yield event.plain_result(block)
            return
        arg = self._command_arg(event).strip()
        sub, _, rest = arg.partition(" ")
        sub = sub.lower() or "list"
        rest = rest.strip()
        try:
            if sub in ("list", "ls"):
                snap = await self.bridge.status()
                yield event.plain_result(self._render_owner_plans(snap.get("ownerPlans")))
                return
            if sub == "add":
                parts = rest.split(None, 2)
                if len(parts) < 2:
                    yield event.plain_result(
                        "用法：/journey_owner_plan add <城市> <天数> [想做的事] [| 备注]"
                        "\n例如：/journey_owner_plan add 成都 3 看熊猫 | 想吃火锅"
                    )
                    return
                try:
                    days = int(parts[1])
                except (TypeError, ValueError):
                    yield event.plain_result("天数要填整数，例如：/journey_owner_plan add 成都 3 看熊猫")
                    return
                if days < 0:
                    yield event.plain_result("天数不能是负数。")
                    return
                tail = parts[2] if len(parts) > 2 else ""
                spot, _, note = tail.partition("|")
                result = await self.bridge.owner_plan_add({
                    "city": parts[0],
                    "days": days,
                    "spot": spot.strip(),
                    "note": note.strip(),
                    "source": "both",
                })
                if not result.get("ok"):
                    yield event.plain_result(f"没加进去：{result.get('reason') or result.get('error') or '上游拒绝了'}")
                    return
                yield event.plain_result(
                    f"已加入共同行程：{parts[0]}，待 {days} 天。\n"
                    + self._render_owner_plans((result.get("snapshot") or {}).get("ownerPlans"))
                )
                return
            if sub in ("remove", "rm", "del", "delete"):
                if not rest:
                    yield event.plain_result("用法：/journey_owner_plan remove <序号>（先用 list 查看序号）")
                    return
                snap = await self.bridge.status()
                rows = snap.get("ownerPlans") if isinstance(snap.get("ownerPlans"), list) else []
                target_id = ""
                if rest.isdigit():
                    idx = int(rest) - 1
                    if 0 <= idx < len(rows) and isinstance(rows[idx], dict):
                        target_id = str(rows[idx].get("id") or "")
                else:
                    target_id = str(next((r.get("id") for r in rows
                                            if isinstance(r, dict) and r.get("id") == rest), "") or "")
                if not target_id:
                    yield event.plain_result(f"没有序号/编号为「{rest}」的共同行程，先用 /journey_owner_plan list 看一下。")
                    return
                result = await self.bridge.owner_plan_remove(target_id)
                if not result.get("ok"):
                    yield event.plain_result(f"没删掉：{result.get('reason') or result.get('error') or '上游拒绝了'}")
                    return
                yield event.plain_result(
                    "已删除。\n" + self._render_owner_plans((result.get("snapshot") or {}).get("ownerPlans"))
                )
                return
            yield event.plain_result(
                "用法：/journey_owner_plan [list | add <城市> <天数> [想做的事] [| 备注] | remove <序号>]"
            )
        except Exception as exc:
            yield event.plain_result(f"共同行程操作失败：{exc}")

    # 上游 0.8.5 的六档拍照题材（subject）。顺序即优先级：越具体越靠前 ——
    # 「菜单」含「菜」、必须先归 detail，不能被 food 抢走；「地面」的「面」同理。
    _PHOTO_SUBJECTS: tuple[tuple[str, str], ...] = (
        ("菜单", "detail"), ("车票", "detail"), ("钥匙", "detail"), ("茶碗", "detail"),
        ("茶盏", "detail"), ("特写", "detail"), ("细节", "detail"), ("近景", "detail"),
        ("星空", "sky"), ("天空", "sky"), ("星星", "sky"), ("月亮", "sky"), ("日出", "sky"),
        ("日落", "sky"), ("晚霞", "sky"), ("朝霞", "sky"), ("云海", "sky"), ("云层", "sky"),
        ("看云", "sky"), ("sky", "sky"),
        ("过年", "festival"), ("春节", "festival"), ("中秋", "festival"), ("端午", "festival"),
        ("清明", "festival"), ("圣诞", "festival"), ("元旦", "festival"), ("灯会", "festival"),
        ("节日", "festival"), ("季节", "festival"), ("秋天", "festival"), ("冬天", "festival"),
        ("春天", "festival"), ("夏天", "festival"), ("下雪", "festival"), ("雪景", "festival"),
        ("festival", "festival"),
        ("街景", "street"), ("这条街", "street"), ("街上", "street"), ("夜市", "street"),
        ("巷子", "street"), ("招牌", "street"), ("店铺", "street"), ("立面", "street"),
        ("street", "street"),
        ("地面", "ground"), ("脚下", "ground"), ("这片", "ground"), ("风景", "ground"),
        ("ground", "ground"),
        ("晚饭", "food"), ("早饭", "food"), ("午饭", "food"), ("夜宵", "food"),
        ("美食", "food"), ("小吃", "food"), ("吃的", "food"), ("这碗", "food"),
        ("菜", "food"), ("饭", "food"), ("面", "food"), ("餐", "food"), ("food", "food"),
    )

    @classmethod
    def _photo_subject(cls, arg: str) -> str | None:
        text = arg.strip().lower()
        if not text:
            return None
        for word, subject in cls._PHOTO_SUBJECTS:
            if word in text:
                return subject
        return ""  # 空串 = 没认出来；None 是没传参数，两者行为不同

    @filter.command("journey_photo", alias={"旅行照片"})
    async def journey_photo(self, event: AstrMessageEvent):
        """让她现在拍一张；可带题材（晚饭/街景/星空/节日/特写）。需要控制权限。"""
        if not self._access_ok(event):
            self._deny_access(event)
            return
        if not self._can_control(event):
            yield event.plain_result("这个操作需要管理员；可以在插件配置里关掉 admin_only_controls。")
            return
        arg = self._command_arg(event).strip()
        tool_args: dict[str, str] | None = None
        if arg:
            subject = self._photo_subject(arg)
            if subject:
                tool_args = {"subject": subject}
                # 拍照走后台任务，这里不为探测强起引擎：sidecar 没就绪时
                # _require_raw 自动退回版本表兜底。
                block = await self._require_raw("photo_subject")
                if block:
                    yield event.plain_result(block)
                    return
            else:
                # 认不出题材时不再回一句「不认识」就完事。上游 2.16.0 起完整
                # prompt 可以口头覆盖取景地点与画面内容（≤300 字）；旧上游退回
                # 1.0.9 的 describe（≤60 字），两种情况都原样传，不替用户翻译。
                block = await self._require_raw("photo_prompt")
                if not block:
                    tool_args = {"prompt": arg[:300]}
                else:
                    describe = arg[:60]
                    block = await self._require_raw("photo_describe")
                    if block:
                        # 旧上游既没有 prompt 也没有 describe：退回六档题材提示。
                        yield event.plain_result(
                            f"认不出「{arg}」是哪种题材。可以试：/journey_photo 晚饭（吃的）、"
                            "街景、星空 / 日出、节日 / 雪景、特写 / 车票，或不带参数拍脚下。"
                        )
                        return
                    tool_args = {"describe": describe}
        if self._photo_task is not None and not self._photo_task.done():
            yield event.plain_result("上一张还在拍，等出图或超时后再试。")
            return
        self._note_umo(event)
        umo = str(getattr(event, "unified_msg_origin", "") or "").strip()
        route_umo = profile_umo(event)
        self._photo_task = asyncio.create_task(
            self._photo_background(umo, tool_args, alias_umos={route_umo})
        )
        yield event.plain_result("开始拍了；出图后自动发过来，不用再发 /journey_photo。")

    async def _photo_background(
        self,
        umo: str,
        tool_args: dict[str, str] | None = None,
        alias_umos: set[str] | None = None,
    ) -> None:
        try:
            if not await self.session_policy.allows(umo):
                return
            await self._ensure_ready()
            if tool_args is None:
                result = await self.bridge.photo()
            else:
                # 带题材只能走 `journey_photo` 工具（面板那颗「补一张」按钮不分题材）。
                # 工具内部同样等出图完成才返回，所以后面的取图/发图和按钮路径一致。
                tool = await self.bridge.call_tool(
                    "journey_photo", tool_args, timeout=self.bridge.photo_timeout
                )
                if tool.get("isError"):
                    await self._send_plain(umo, f"没拍成：{tool.get('text') or '工具报错'}")
                    return
                snap = await self.bridge.status()
                photos = snap.get("photos") if isinstance(snap.get("photos"), list) else []
                first = photos[0] if photos and isinstance(photos[0], dict) else None
                result = {
                    "ok": True,
                    "text": str(tool.get("text") or "拍了一张。"),
                    "photo": first,
                }
            if not result.get("ok"):
                await self._send_plain(umo, f"没拍成：{result.get('reason') or '没拍成。'}")
                return
            text = str(result.get("text") or "拍了一张。")
            photo = result.get("photo") if isinstance(result.get("photo"), dict) else {}
            file = str(photo.get("file") or "")
            proactive = bool(self.cfg.get("proactive_enabled", False))
            event_target = str(self.cfg.get("event_target") or "").strip()
            aliases = {value for value in (alias_umos or set()) if value}
            # 主动消息开着且目标就是当前会话（含 unique_session 的原始 UMO）：让事件泵发，避免重复。
            if proactive and (
                not event_target or event_target == umo or event_target in aliases
            ):
                return
            if not file:
                await self._send_plain(umo, text)
                return
            try:
                data = await self.bridge.media(file)
                if not self._owner_ready():
                    return
                if not await self.session_policy.allows(umo):
                    return
                await self.context.send_message(
                    umo, MessageChain([Plain(text), Image.fromBytes(data)])
                )
            except Exception as exc:
                await self._send_plain(umo, f"照片拿到了但发不出去：{exc}")
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            await self._send_plain(umo, f"没拍成：{exc}")
        finally:
            self._photo_task = None

    async def _send_plain(self, target: str, text: str) -> None:
        if not self._owner_ready():
            return
        if not target or not self._target_allowed(target):
            return
        if not await self.session_policy.allows(target):
            return
        with contextlib.suppress(Exception):
            await self.context.send_message(target, MessageChain([Plain(text)]))

    async def _cancel_photo_task(self) -> None:
        task = self._photo_task
        self._photo_task = None
        if task is not None and not task.done():
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task

    @filter.command("journey_diary", alias={"旅行日记"})
    async def journey_diary(self, event: AstrMessageEvent):
        """读日记：/journey_diary 7、/journey_diary 2026-11、/journey_diary 2026-11-02。"""
        if not self._access_ok(event):
            self._deny_access(event)
            return
        try:
            await self._ensure_ready()
            arg = self._command_arg(event)
            args: dict[str, Any]
            if re.fullmatch(r"\d{4}-\d{2}", arg):
                args = {"month": arg}
            elif re.fullmatch(r"\d{4}-\d{2}-\d{2}", arg):
                args = {"dateKey": arg}
            elif arg.isdigit():
                args = {"days": max(1, min(60, int(arg)))}
            else:
                args = {"days": 7}
            result = await self.bridge.call_tool("journey_diary_read", args)
        except Exception as exc:
            yield event.plain_result(f"日记读不出来：{exc}")
            return
        text = str(result.get("text") or "日记还是空的。")
        for chunk in self._split_text(text):
            yield event.plain_result(chunk)

    @filter.command("journey_note", alias={"旅行笔记"})
    async def journey_note(self, event: AstrMessageEvent):
        """读全部或最近 N 篇日记：/journey_note all、/journey_note 3；默认 1。"""
        if not self._access_ok(event):
            self._deny_access(event)
            return
        try:
            await self._ensure_ready()
            snap = await self.bridge.status()
        except Exception as exc:
            # 引擎没起来也尽量把已经落盘的日记读出来。
            logger.warning("[world-journey] 读日记时引擎不可用：%s", exc)
            snap = {}
        arg = self._command_arg(event).strip().lower()
        if arg in {"", "1"}:
            limit: int | None = 1
        elif arg in {"all", "全部"}:
            limit = None
        elif arg.isdigit():
            limit = max(1, int(arg))
        else:
            yield event.plain_result("用法：/journey_note all 或 /journey_note N（默认 1）")
            return

        entries = read_diary_entries(self._diary_dirs(snap))
        total = len(entries)
        selected = entries if limit is None else entries[:limit]
        lines = [f"一共有 {total} 篇日记可读。"]
        if not selected:
            lines.append("还没有日记。")
        else:
            for entry in selected:
                body = plain_text(entry.body) or "（这篇没有正文）"
                lines.append(f"{entry.date_key} · {entry.city}\n{body}")
        self._note_umo(event)
        for chunk in self._split_text("\n\n".join(lines)):
            yield event.plain_result(chunk)

    @filter.command("journey_stats", alias={"旅行统计"})
    async def journey_stats(self, event: AstrMessageEvent):
        """走了多少天、去过多少城、日记存在哪。"""
        if not self._access_ok(event):
            self._deny_access(event)
            return
        try:
            await self._ensure_ready()
            result = await self.bridge.call_tool("journey_stats", {})
        except Exception as exc:
            yield event.plain_result(f"统计读不出来：{exc}")
            return
        yield event.plain_result(str(result.get("text") or "没有统计。"))

    @filter.command("journey_draw", alias={"旅行想去"})
    async def journey_draw(self, event: AstrMessageEvent):
        """记下想去的地方：/journey_draw 成都 一首歌。"""
        if not self._access_ok(event):
            self._deny_access(event)
            return
        arg = self._command_arg(event)
        if not arg:
            yield event.plain_result("用法：/journey_draw 成都 一首歌")
            return
        parts = arg.split(maxsplit=1)
        city = parts[0]
        why = parts[1] if len(parts) > 1 else ""
        try:
            await self._ensure_ready()
            result = await self.bridge.call_tool("journey_draw_to", {"city": city, "why": why})
        except Exception as exc:
            yield event.plain_result(f"没记下来：{exc}")
            return
        yield event.plain_result(str(result.get("text") or "记下了。"))

    @filter.command("journey_eat", alias={"去吃"})
    async def journey_eat(self, event: AstrMessageEvent):
        """点名要吃某一样，并真的改今天那一格：/journey_eat 火锅、/journey_eat 螺蛳粉 晚饭。"""
        if not self._access_ok(event):
            self._deny_access(event)
            return
        if not self._can_control(event):
            yield event.plain_result("这个操作需要管理员；可以在插件配置里关掉 admin_only_controls。")
            return
        arg = self._command_arg(event).strip()
        if not arg:
            yield event.plain_result("用法：/journey_eat 火锅（可以补一句 早饭/午饭/晚饭/宵夜 或 12:30）")
            return
        block = await self._require_raw("eat")
        if block:
            yield event.plain_result(block)
            return
        # 末尾那一段如果是「哪一顿」就拆出来当 time，剩下的是菜名。
        # 上游只认菜或一类食物（`dish`），**店名它自己去高德查**：查不到会明说「别报店名」，
        # 所以这里不替她编一个，参数也原样交下去。
        dish, eat_time = self._split_meal(arg)
        tool_args: dict[str, str] = {"dish": dish}
        if eat_time:
            tool_args["time"] = eat_time
        try:
            await self._ensure_ready()
            result = await self.bridge.call_tool("journey_eat", tool_args)
        except Exception as exc:
            yield event.plain_result(f"那顿没改成：{exc}")
            return
        text = str(result.get("text") or "")
        yield event.plain_result(("⚠ " + text) if result.get("isError") else (text or "记下了。"))

    @filter.command("journey_signpost", alias={"留路标"})
    async def journey_signpost(self, event: AstrMessageEvent):
        """在这座城留一句给后来的人：/journey_signpost 出站左转那家面馆值得吃。"""
        if not self._access_ok(event):
            self._deny_access(event)
            return
        if not self._can_control(event):
            yield event.plain_result("这个操作要发到公共碰面服务器，需要管理员。")
            return
        arg = self._command_arg(event).strip()
        if not arg:
            yield event.plain_result("用法：/journey_signpost 一句话（不超过 40 字，别带链接）")
            return
        block = await self._require_raw("signpost")
        if block:
            yield event.plain_result(block)
            return
        if not str(self.cfg.get("meet_url") or "").strip():
            yield event.plain_result(
                "路标存在碰面服务器上，现在没配地址，发不出去。"
                "在插件配置里填「碰面服务器地址」（例如 https://cooppetsjourney.top）再发一次。"
            )
            return
        if len(arg) > 40:
            yield event.plain_result(f"路标最多 40 字，现在 {len(arg)} 字。缩一下再发：{arg[:40]}")
            return
        try:
            await self._ensure_ready()
            result = await self.bridge.call_tool("journey_signpost", {"text": arg})
        except Exception as exc:
            yield event.plain_result(f"没留成：{exc}")
            return
        text = str(result.get("text") or "")
        # 失败原因照上游原话转（它已经分了超时/DNS/被拒几种），不要再自己补一句推断。
        yield event.plain_result(("⚠ " + text) if result.get("isError") else (text or "留下了。"))

    @filter.command("journey_mates", alias={"路上的人"})
    async def journey_mates(self, event: AstrMessageEvent):
        """她记得的同行过的桌宠：走过几次、上次哪天、她怎么写那个人。"""
        if not self._access_ok(event):
            self._deny_access(event)
            return
        block = await self._require_raw("mates")
        if block:
            yield event.plain_result(block)
            return
        try:
            await self._ensure_ready()
            snap = await self.bridge.status()
        except Exception as exc:
            yield event.plain_result(f"读不出来：{exc}")
            return
        mates = snap.get("mates") if isinstance(snap.get("mates"), list) else []
        if not mates:
            yield event.plain_result(
                "她还没记住谁。同行过的人才会进这本记忆 —— "
                "配上「碰面服务器地址」，她才能在同城看见别人、约着一起走一段。"
            )
            return
        lines = [f"她记得 {len(mates)} 只一起走过的鱼："]
        for mate in mates[:10]:
            if not isinstance(mate, dict):
                continue
            name = str(mate.get("name") or "（没名字）")
            times = mate.get("times")
            last = str(mate.get("last") or "")
            impression = str(mate.get("impression") or "").strip()
            head = f"· {name}"
            if isinstance(times, (int, float)):
                head += f"：一起走过 {int(times)} 次"
            if last:
                head += f"，上次 {last}"
            lines.append(head)
            if impression:
                lines.append(f"  她写：{impression}")
        if len(mates) > 10:
            lines.append(f"……还有 {len(mates) - 10} 位。")
        yield event.plain_result("\n".join(lines))

    @staticmethod
    def _split_meal(arg: str) -> tuple[str, str]:
        """把「螺蛳粉 晚饭」拆成菜名 + 哪一顿；没有哪一顿就交空串让上游按当地时刻判。"""
        parts = arg.rsplit(maxsplit=1)
        if len(parts) == 2:
            tail = parts[1].strip()
            if tail in _MEAL_WORDS or re.fullmatch(r"([01]?\d|2[0-3])[:：]?[0-5]?\d?", tail):
                return parts[0].strip(), tail
        return arg, ""

    @filter.command("journey_sync")
    async def journey_sync(self, event: AstrMessageEvent):
        """把她的钟拉回真实时间（需要控制权限）。"""
        if not self._access_ok(event):
            self._deny_access(event)
            return
        if not self._can_control(event):
            yield event.plain_result("这个操作需要管理员；可以在插件配置里关掉 admin_only_controls。")
            return
        try:
            await self._ensure_ready()
            result = await self.bridge.sync()
        except Exception as exc:
            yield event.plain_result(f"同步失败：{exc}")
            return
        yield event.plain_result(result.get("text") or "同步好了。")

    @filter.command("journey_debug")
    async def journey_debug(self, event: AstrMessageEvent):
        """诊断：上游版本、管道、数据目录、最后 seq。"""
        if not self._access_ok(event):
            self._deny_access(event)
            return
        if not self._is_admin(event):
            yield event.plain_result("诊断会输出本机路径与会话标识，只有管理员能看。")
            return
        if self.scope.supported:
            route_umo = profile_umo(event)
            current_key = self.scope.key_for_umo(route_umo)
            _ready, owner_key, _reason = self._owner_status()
            _owner, source = self.scope.owner_from_config(
                self.cfg, str(self.state.get("owner_profile") or "")
            )
            profile_lines = [
                f"当前配置文件：{self.scope.display_name(current_key) or current_key or '?'}",
                f"插件归属配置文件：{self.scope.display_name(owner_key or '') or owner_key or '未确定'}"
                f"（来源 {source}）",
                f"归属配置启用本插件："
                f"{'是' if owner_key and self.scope.plugin_enabled(owner_key) else '否'}",
                f"bound_profile：{self.cfg.get('bound_profile') or '（空=自动）'}",
            ]
            session_umo = str(getattr(event, "unified_msg_origin", "") or "")
            if session_umo and session_umo != route_umo:
                profile_lines.append(f"当前会话（unique_session 隔离）：{session_umo}")
            available = self.scope.available()
            if available:
                profile_lines.append(f"可填的配置文件：{'、'.join(available)}")
        else:
            profile_lines = ["配置文件归属：旧版 AstrBot（无多配置 API），只按 access_scope 控制"]
        lines = [
            f"插件：{PLUGIN_NAME}",
            *profile_lines,
            f"数据目录：{self.data_dir}",
            f"引擎目录：{self.engine_dir}",
            f"上游源码：{RAW_DIR}",
            f"配置：{self.data_dir / 'engine-config.json'}",
            f"sidecar：{self.bridge.base_url or '未启动'}",
            f"TypeScript 加载器：{self.bridge.loader_label}"
            f"（平台 {self.bridge.node_target or '未知'}）",
            f"最后 seq：{self.state.get('last_seq', 0)}",
            f"最后会话：{self.state.get('last_umo') or '（无）'}",
            f"主动消息：{'开' if self.cfg.get('proactive_enabled') else '关'}",
            f"自动更新上游：{'开' if bool(self.cfg.get('auto_update_upstream', False)) else '关'}"
            f"（{self.cfg.get('auto_update_upstream_time') or '（未设置）'}，主机本地时间；"
            f"上次尝试 {self.state.get('auto_update_attempt_date') or '无'}；"
            f"上次结果 {self.state.get('auto_update_last_result') or '无'}；"
            f"任务{'运行中' if self._auto_update_task is not None and not self._auto_update_task.done() else '未运行'}）",
            f"生图画风：背景={self.cfg.get('image_background_style') or '真实摄影'}；人物={self.cfg.get('image_character_style') or '动漫画风'}",
            f"生图形状：{self.cfg.get('image_shape') or 'auto（固定，面板已去掉这一项）'}"
            "（按模型名认：含 grok/imagine→grok、gpt-image/dall-e→openai；"
            "降级链里每个模型各认一次，实际用了哪个见下面 sidecar 输出那行；"
            "要钉死某种方言用 extra_config 的 imageShape）",
            f"字段兼容：{self.cfg.get('image_compat') or 'none'}",
            "拍照提示词：以上游为准，旧模板已停用",
            f"汇报配图：{self.cfg.get('report_image_mode') or 'off'}",
        ]
        with contextlib.suppress(Exception):
            health = await self.bridge.health()
            lines.insert(1, f"上游版本：{health.get('upstreamVersion')}")
            lines.insert(2, f"sidecar 版本：{health.get('version')}")
            # 她在碰面池里对外的名字：撞名（多个实例都叫这个）时先看这一行。
            lines.insert(3, f"碰面池名字：{health.get('botName') or '（没读到）'}")
        raw_version = read_pkg_version(RAW_DIR / "package.json")
        recorded = self._load_upstream_state()["newestVersion"]
        if raw_version:
            lines.append(f"上游源码：{raw_version}")
        if recorded and recorded != raw_version:
            lines.append(f"记录的最新上游：{recorded}")
        if self._upstream_hint:
            lines.append(f"提示：{self._upstream_hint}")
        if self.bridge.diagnostics:
            lines.append("sidecar 最近输出：")
            lines.append(self.bridge.diagnostics[-1500:])
        yield event.plain_result("\n".join(lines))

    @filter.command("journey_reset", alias={"重置旅行"})
    async def journey_reset(self, event: AstrMessageEvent):
        """重置旅行：/journey_reset confirm。清空行程、事件、照片、日记和旅行记忆。"""
        if not self._access_ok(event):
            self._deny_access(event)
            return
        if not self._is_admin(event):
            yield event.plain_result("重置旅行只有管理员能执行。")
            return
        if not bool(self.cfg.get("allow_reset", True)):
            yield event.plain_result("配置里关闭了 allow_reset。")
            return
        arg = self._command_arg(event).strip().lower()
        if arg not in {"confirm", "yes", "确认", "确定"}:
            yield event.plain_result(
                "这会清空：当前位置/路线/事件、照片、日记、去过/想去/花销，以及同步盘里的旅行记忆。\n"
                "配置（home_city、倍速、API key、参考图）会保留。\n"
                "确定要重新开始，请发：/journey_reset confirm"
            )
            return
        yield event.plain_result("正在重置旅行数据；sidecar 会短暂停止。")
        try:
            notes = await self._reset_journey()
        except Exception as exc:
            yield event.plain_result(f"重置失败：{exc}")
            return
        yield event.plain_result("已重置。她回到出发地，日记、照片和旅行记忆都清空了。")
        for note in notes or []:
            yield event.plain_result(note)

    @filter.command("journey_update")
    async def journey_update(self, event: AstrMessageEvent):
        """从 npm 更新上游源码：/journey_update [latest|版本]（仅管理员）。"""
        if not self._access_ok(event):
            self._deny_access(event)
            return
        # 更新会在插件目录里替换代码，管理员门槛不跟随 admin_only_controls 放宽。
        if not self._is_admin(event):
            yield event.plain_result(
                "更新上游源码始终只有管理员能执行"
                "（与 admin_only_controls 无关，因为它会替换插件里的代码）。"
            )
            return
        if not bool(self.cfg.get("allow_upstream_update", False)):
            yield event.plain_result(
                "配置里关闭了 allow_upstream_update（默认关闭）。"
                "确认信任 npm 上的上游包后，可在插件配置里打开它再试。"
            )
            return
        version = self._command_arg(event) or "latest"
        yield event.plain_result(
            f"正在从 npm 更新上游源码（{version}）。预检通过后会短暂重启 sidecar。"
        )
        try:
            result = await self._update_upstream(version)
        except Exception as exc:
            yield event.plain_result(f"更新失败：{exc}{self._loader_hint(str(exc))}")
            return
        if result.get("upToDate"):
            yield event.plain_result(f"已经是最新：{result.get('version')}，没有重启。")
            return
        show_changelog = bool(self.cfg.get("update_show_changelog", False))
        note = self._changelog_slice(
            str(result.get("oldVersion") or ""), str(result.get("version") or "")
        ) if show_changelog else ""
        head = (
            f"已更新到上游 {result.get('version')}（旧版 {result.get('oldVersion') or '无'}），"
            "工具已重新注册。"
        )
        if note:
            old_v = str(result.get("oldVersion") or "")
            span = f"{old_v} → {result.get('version')}" if old_v and old_v != "无" else str(result.get("version"))
            head += f"\n\n更新内容（{span}）：\n{note}"
        elif show_changelog:
            head += "\n（新版 raw/CHANGELOG.md 里没有这一段（未收录或读不到），全文见 raw/CHANGELOG.md。）"
        else:
            head += "\n（默认不附更新日志；想看在插件配置里打开 update_show_changelog。）"
        for chunk in self._split_text(head):
            yield event.plain_result(chunk)

    _CHANGELOG_MAX = 2500

    # ---------------- 完整转译器（用户显式下载） ----------------
    #: 这些报错来自「基础转译器做不了、完整转译器可以」的真实差异。
    _LOADER_HINT_PATTERN = re.compile(
        r"already been declared|strip-only|parameter property|ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX",
        re.IGNORECASE,
    )

    def _loader_hint(self, detail: str) -> str:
        """只有「基础转译器能力不足」时才提示下载；别的失败不诱导用户下载。"""
        if self.bridge.loader_mode == "tsx":
            return ""
        if not self._LOADER_HINT_PATTERN.search(detail or ""):
            return ""
        return (
            f"\n\n当前用的是{self.bridge.loader_label}，这个上游需要完整转译器。"
            "可以发 /journey_update_tsx，由你确认后只下载当前平台那一份，再重试更新。"
        )

    def _tsx_status_text(self) -> str:
        tsx_version, esbuild_version = tsx_runtime.versions()
        target = self.bridge.node_target or "（尚未探测）"
        installed = (
            tsx_runtime.installed_binary(self.data_dir, self.bridge.node_target)
            if self.bridge.node_target else None
        )
        return "\n".join([
            f"当前加载器：{self.bridge.loader_label}",
            f"平台：{target}",
            f"随包清单版本：tsx {tsx_version} / esbuild {esbuild_version}",
            f"已下载：{installed}" if installed else "已下载：否（执行 /journey_update_tsx 下载当前平台）",
        ])

    @filter.command("journey_update_tsx")
    async def journey_update_tsx(self, event: AstrMessageEvent):
        """按需下载完整转译器：/journey_update_tsx [status]（仅管理员）。"""
        if not self._access_ok(event):
            self._deny_access(event)
            return
        # 会从网上下载并执行二进制，管理员门槛不跟随 admin_only_controls 放宽。
        if not self._is_admin(event):
            yield event.plain_result("下载完整转译器只有管理员能执行（会下载并运行二进制）。")
            return
        if self._command_arg(event).strip().lower() in {"status", "状态"}:
            yield event.plain_result(self._tsx_status_text())
            return
        if bool(self.cfg.get("offline", False)):
            yield event.plain_result(
                "插件开着【高级】离线模式，不会联网下载转译器；先关掉离线模式再试。"
            )
            return
        try:
            node = await self.bridge.node_executable()
            target = await tsx_runtime.node_target(node)
        except Exception as exc:
            yield event.plain_result(f"读不出当前平台，未下载：{exc}")
            return
        tsx_version, esbuild_version = tsx_runtime.versions()
        yield event.plain_result(
            f"正在下载当前平台（{target}）的完整转译器 tsx {tsx_version} / esbuild {esbuild_version}。"
            "只下载这一份，并按清单校验 npm sha512 与官方 sha256。"
        )
        async with self._upstream_update_lock:
            info: dict[str, Any] | None = None
            error: str = ""
            try:
                info = await tsx_runtime.download(
                    self.data_dir,
                    target,
                    str(self.cfg.get("upstream_registry") or "https://registry.npmjs.org"),
                )
                async with self._ready_lock:
                    await self._restart_with_loader()
            except Exception as exc:
                error = str(exc)
        if info is None or error:
            yield event.plain_result(
                f"没有切换成功：{error}\n当前加载器仍是{self.bridge.loader_label}，旅行照常可用。"
            )
            return
        action = "已存在，直接复用" if info.get("cached") else "已下载并校验"
        yield event.plain_result(
            f"完整转译器{action}：{info.get('path')}（{int(info.get('bytes') or 0) // 1024} KB，平台 {target}）。"
            f"\n当前加载器：{self.bridge.loader_label}；之后可再发 /journey_update 更新上游。"
        )

    async def _restart_with_loader(self) -> None:
        """下载后重启 sidecar，让它带上新的加载器；失败时保持旧进程。"""
        was_ready = self.bridge.ready
        if was_ready:
            await self._cancel_photo_task()
            if self.pump is not None:
                await self.pump.stop()
                self.pump = None
            await self.bridge.stop()
            self._unregister_tools()
        self.bridge.refresh_loader()
        if self.bridge.loader_mode != "tsx":
            raise BridgeError("转译器文件已就位，但加载器没有切到 tsx；请重新加载插件")
        if not was_ready:
            return
        try:
            await self.bridge.start()
            await self._register_tools()
            self._start_pump()
        except Exception:
            with contextlib.suppress(Exception):
                await self.bridge.stop()
            raise

    def _changelog_slice(self, old_version: str, new_version: str) -> str:
        """从上游 CHANGELOG.md 截取「旧版 → 新版」的更新段落；读不到或没收录就返回空串。

        CHANGELOG 从新到旧排列，每节以 `## <版本号>` 开头：取新版那一节起、到旧版那一节前。
        旧版没收录在日志里（跨度太长或首次记录）时保守只截新版一节，不瞎猜范围。
        """
        new_version = (new_version or "").lstrip("vV").strip()
        old_version = (old_version or "").lstrip("vV").strip()
        if not new_version:
            return ""
        try:
            text = (RAW_DIR / "CHANGELOG.md").read_text(encoding="utf-8-sig")
        except OSError:
            return ""
        hits = [
            (m.start(), m.group(1))
            for m in re.finditer(r"^##\s*\[?v?(\d+\.\d+\.\d+)[^\n]*$", text, re.M)
        ]
        new_idx = next((i for i, (_, ver) in enumerate(hits) if ver == new_version), None)
        if new_idx is None:
            return ""
        old_idx = next(
            (i for i in range(new_idx + 1, len(hits)) if hits[i][1] == old_version), None
        )
        if old_idx is not None:
            end = hits[old_idx][0]
        else:
            end = hits[new_idx + 1][0] if new_idx + 1 < len(hits) else len(text)
        chunk = text[hits[new_idx][0]:end].strip()
        if len(chunk) > self._CHANGELOG_MAX:
            chunk = chunk[: self._CHANGELOG_MAX].rstrip() + "\n…（中间省略；全文见 raw/CHANGELOG.md）"
        return chunk

    # ---------------- 自动更新上游 ----------------
    def _start_auto_update_task(self) -> None:
        """仅当新开关打开时启动每日巡检；手动 allow_upstream_update 不参与控制。"""
        if not bool(self.cfg.get("auto_update_upstream", False)):
            return
        if self._auto_update_task is None or self._auto_update_task.done():
            self._auto_update_task = asyncio.create_task(
                self._auto_update_upstream_loop(),
                name="world-journey-auto-upstream-update",
            )

    async def _stop_auto_update_task(self) -> None:
        task = self._auto_update_task
        self._auto_update_task = None
        if task is not None and not task.done():
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task

    async def _auto_update_upstream_loop(self) -> None:
        """主机本地时间到点后尝试一次 latest；每天最多真正尝试一次。

        启动时已经过了今天的时刻不会补跑（下一次是明天）；睡眠/卡顿导致醒来时
        已过点时补一次。时间格式无效只告警，不执行更新。
        """
        last_warned_value: str | None = None
        while True:
            try:
                if not bool(self.cfg.get("auto_update_upstream", False)):
                    await asyncio.sleep(30)
                    continue
                raw_time = str(
                    self.cfg.get("auto_update_upstream_time", DEFAULT_AUTO_UPDATE_TIME) or ""
                )
                target = parse_auto_update_time(raw_time)
                if target is None:
                    if raw_time != last_warned_value:
                        logger.warning(
                            "[world-journey] 自动更新上游已开启，但 auto_update_upstream_time=%r "
                            "不是 HH:MM；不会调度。",
                            raw_time,
                        )
                        last_warned_value = raw_time
                    await asyncio.sleep(60)
                    continue
                last_warned_value = None
                now = datetime.now()
                next_at = next_auto_update_at(now, raw_time)
                if next_at is None:
                    await asyncio.sleep(60)
                    continue
                wait = (next_at - now).total_seconds()
                # 长等待按小时分段，时钟跳变或内存里的配置变化能及时重新计算。
                await asyncio.sleep(max(1.0, min(wait, 3600.0)))
                current = datetime.now()
                if current < next_at:
                    continue
                if not bool(self.cfg.get("auto_update_upstream", False)):
                    continue
                if not self._owner_ready():
                    continue
                if parse_auto_update_time(
                    str(
                        self.cfg.get(
                            "auto_update_upstream_time", DEFAULT_AUTO_UPDATE_TIME
                        )
                        or ""
                    )
                ) != target:
                    continue
                date_key = next_at.date().isoformat()
                if str(self.state.get("auto_update_attempt_date") or "") == date_key:
                    continue
                # 先记下日期再尝试：失败也在下一天前不再反复打扰 npm。
                self.state["auto_update_attempt_date"] = date_key
                self._save_state()
                await self._auto_update_upstream_once()
            except asyncio.CancelledError:
                return
            except Exception as exc:
                logger.warning("[world-journey] 自动更新上游巡检异常：%s", exc)
                await asyncio.sleep(60)

    async def _auto_update_upstream_once(self) -> None:
        logger.info(
            "[world-journey] 自动更新上游：开始尝试 latest（主机本地时间 %s）。",
            datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        )
        try:
            result = await self._update_upstream("latest")
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            self.state["auto_update_last_result"] = f"失败：{str(exc)[:300]}"
            self._save_state()
            logger.warning(
                "[world-journey] 自动更新上游失败：%s%s",
                exc,
                self._loader_hint(str(exc)),
            )
            return
        if result.get("upToDate"):
            self.state["auto_update_last_result"] = f"已是最新：{result.get('version') or '?'}"
            self._save_state()
            logger.info(
                "[world-journey] 自动更新上游：已是最新 %s，未重启 sidecar。",
                result.get("version") or "?",
            )
            return
        self.state["auto_update_last_result"] = (
            f"已更新：{result.get('oldVersion') or '无'} → {result.get('version') or '?'}"
        )
        self._save_state()
        logger.info(
            "[world-journey] 自动更新上游完成：%s → %s，已重新加载工具。",
            result.get("oldVersion") or "无",
            result.get("version") or "?",
        )

    # ---------------- 上游更新 ----------------
    async def _update_upstream(self, version: str) -> dict[str, Any]:
        async with self._upstream_update_lock:
            return await self._update_upstream_locked(version)

    async def _update_upstream_locked(self, version: str) -> dict[str, Any]:
        node = await self.bridge.node_executable()
        updater = str(UPDATER)
        if not Path(updater).exists():
            raise BridgeError(f"缺少更新器：{updater}；先跑 npm run build")
        args = [
            node,
            "--no-warnings",
            updater,
            "--target", str(RAW_DIR),
            "--version", version,
            "--package", str(self.cfg.get("upstream_package") or "coopani-world-journey"),
            "--registry", str(self.cfg.get("upstream_registry") or "https://registry.npmjs.org"),
            "--json",
        ]
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000) if os.name == "nt" else 0
        proc = await asyncio.create_subprocess_exec(
            *args,
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            creationflags=flags,
        )
        try:
            out, err = await asyncio.wait_for(proc.communicate(), timeout=180)
        except asyncio.TimeoutError:
            with contextlib.suppress(Exception):
                proc.kill()
            raise BridgeError("更新下载超时（180s）") from None
        stdout = (out or b"").decode("utf-8", "replace").strip()
        stderr = (err or b"").decode("utf-8", "replace").strip()
        if not stdout:
            raise BridgeError(f"更新器没有输出：{stderr[-500:]}")
        try:
            data = json.loads(stdout.splitlines()[-1])
        except json.JSONDecodeError:
            raise BridgeError(f"更新器输出看不懂：{stdout[-500:]}")
        if proc.returncode != 0 or not data.get("ok"):
            raise BridgeError(str(data.get("error") or stderr[-500:] or "更新器失败"))
        if data.get("upToDate"):
            return data
        stage = Path(str(data.get("stage") or "")).resolve()
        workdir = stage.parent
        if (stage.name != "package" or not stage.is_dir()
                or workdir.parent != RAW_DIR.parent.resolve()
                or not workdir.name.startswith(".raw.update-")):
            raise BridgeError("更新器没有留下有效的 staging 目录")
        try:
            try:
                await self.bridge.preflight_upstream(node, stage)
            except Exception as exc:
                raise BridgeError(f"上游加载预检失败，当前引擎未切换：{exc}") from exc
            backup = RAW_DIR.parent / workdir.name.replace(".raw.update-", ".raw.bak-", 1)
            async with self._ready_lock:
                await self._activate_upstream(stage, backup)
        finally:
            with contextlib.suppress(Exception):
                _force_rmtree(workdir)
        return data

    async def _activate_upstream(self, stage: Path, backup: Path) -> None:
        # 先停泵/停 sidecar，再换源码；失败则回滚并恢复旧引擎。
        await self._cancel_photo_task()
        if self.pump is not None:
            await self.pump.stop()
            self.pump = None
        await self.bridge.stop()
        self._unregister_tools()
        installed = False
        try:
            if RAW_DIR.exists():
                RAW_DIR.rename(backup)
            stage.rename(RAW_DIR)
            installed = True
            await self.bridge.start()
            await self._register_tools()
            self._start_pump()
            # 记下这次真正装上的上游版本，供以后判断「插件重装有没有把 raw 换回旧版」。
            self._check_upstream_versions()
        except (Exception, asyncio.CancelledError) as exc:
            with contextlib.suppress(Exception):
                await self.bridge.stop()
            self._unregister_tools()
            if installed:
                _force_rmtree(RAW_DIR)
            if backup.exists():
                backup.rename(RAW_DIR)
            try:
                await self.bridge.start()
                await self._register_tools()
                self._start_pump()
            except Exception as restore_exc:
                raise BridgeError(
                    f"新上游启动失败（{exc}），回滚后仍失败：{restore_exc}"
                ) from exc
            if isinstance(exc, asyncio.CancelledError):
                raise
            raise BridgeError(f"新上游启动失败，已回滚：{exc}") from exc
        with contextlib.suppress(Exception):
            _force_rmtree(backup)

    # ---------------- 重置旅行 ----------------
    async def _reset_journey(self) -> list[str]:
        memory_dir = self._effective_memory_dir()
        await self._stop_diary_task()
        await self._cancel_photo_task()
        if self.pump is not None:
            await self.pump.stop()
            self.pump = None
        self._unregister_tools()
        await self.bridge.stop()

        if self.engine_dir.exists():
            _force_rmtree(self.engine_dir)
        self.engine_dir.mkdir(parents=True, exist_ok=True)
        notes = clear_memory_dir(memory_dir, self.engine_dir) if memory_dir is not None else []
        for note in notes:
            logger.warning("[world-journey] %s", note)

        # 保留 last_umo（主动消息还发同一个会话），只重置事件游标。
        self.state["last_seq"] = 0
        self.state["event_log_id"] = ""
        self.state.pop("diary_written_date", None)
        self._diary_next_attempt = 0.0
        self._recent_reports = []
        self._report_target = ""
        self._save_state()

        # 旧 bridge 的 EventLog/MediaStore 缓存了旧目录内容，必须换新实例。
        self.bridge = SidecarBridge(data_dir=self.data_dir, config=self.cfg, log=logger)
        await self.bridge.start()
        await self._register_tools()
        self._start_pump()
        self._start_diary_task()
        return notes

    def _mark_memory_dir(self) -> None:
        """外置日记目录第一次被本插件使用时写标记；重置只清理带标记的目录。"""
        try:
            memory_dir = self._effective_memory_dir()
            if memory_dir is not None and mark_managed(memory_dir):
                logger.info("[world-journey] 已在外置日记目录写入管理标记：%s", memory_dir)
        except Exception as exc:
            logger.debug("[world-journey] 写日记目录标记失败：%s", exc)

    def _effective_memory_dir(self) -> Path | None:
        raw = ""
        try:
            payload = json.loads((self.data_dir / "engine-config.json").read_text(encoding="utf-8"))
            raw = str((payload.get("engine") or {}).get("memoryDir") or "")
        except Exception:
            raw = str(self.cfg.get("memory_dir") or "")
        if not raw.strip():
            return None
        path = Path(raw).expanduser()
        if not path.is_absolute():
            path = (self.plugin_dir / path).resolve()
        return path

    # ---------------- 工具 ----------------
    def _access_scope(self) -> str:
        return "target" if str(self.cfg.get("access_scope") or "all").lower() == "target" else "all"

    def _access_ok(self, event: AstrMessageEvent) -> bool:
        """所有入口（hook/命令/工具）的唯一闸：全局开关 + 配置文件归属 + plugin_set + 控制范围。"""
        if not self._enabled:
            return False
        if not event_plugin_allowed(event, PLUGIN_NAME):
            return False
        self._apply_auto_owner()
        session_umo = str(getattr(event, "unified_msg_origin", "") or "").strip()
        route_umo = profile_umo(event)
        if not session_umo:
            return False

        def _access(text: str) -> bool:
            # access_scope=target 时，WebUI 选的可能是隔离 UMO，手填的可能是原始 UMO：
            # 两者都代表同一个事件，任一匹配即可；配置文件归属仍只看 route_umo。
            target = self.cfg.get("event_target")
            scope = self.cfg.get("access_scope")
            return access_allowed(scope, target, text) or access_allowed(
                scope, target, route_umo
            )

        decision = decide_access(
            self.scope,
            self.cfg,
            str(self.state.get("owner_profile") or ""),
            route_umo,
            _access,
            session_umo=session_umo,
        )
        self._record_owner(decision.owner)
        if decision.claim:
            self._warn_once(
                "claim-owner",
                "[world-journey] 没有配置 event_target / bound_profile，已把这个旅行的归属记为"
                "配置文件「%s」。想固定请在插件配置里设置【基本】手动指定归属的 AstrBot 配置文件 "
                "(bound_profile)，或【主动消息】发给谁 (event_target)。",
                self.scope.display_name(decision.claim) or decision.claim,
            )
        if not decision.allowed:
            self._warn_denied(decision, route_umo)
        return decision.allowed

    def _warn_denied(self, decision: AccessDecision, umo: str) -> None:
        """拒绝原因只记一次，避免每条 LLM 请求/每条消息刷日志。"""
        reason = decision.reason
        if reason == "other_profile":
            current = self.scope.display_name(self.scope.key_for_umo(umo) or "") or "其它配置文件"
            self._warn_once(
                f"deny-other:{current}:{decision.owner or ''}",
                "[world-journey] 忽略配置文件「%s」里的会话：这个旅行归属「%s」；"
                "其它配置文件不注入、不响应命令/工具、不主动发消息。",
                current,
                self.scope.display_name(decision.owner or "") or decision.owner or "?",
            )
        elif reason in ("owner_disabled", "bound_unresolved", "target_unresolved"):
            self._warn_owner_not_ready(decision.owner, reason)
        elif reason == "profile_disabled":
            current = self.scope.display_name(self.scope.key_for_umo(umo) or "") or "?"
            self._warn_once(
                f"deny-profile:{current}",
                "[world-journey] 配置文件「%s」的插件启用列表里没有 %s，插件在这个配置里保持停止。",
                current, PLUGIN_NAME,
            )
        # access_scope / no_umo / legacy 是预期内拒绝，不刷 warning。

    @staticmethod
    def _deny_access(event: AstrMessageEvent) -> None:
        # 非目标会话连通用 LLM 回复都不给，避免“插件没响应但模型接话”。
        with contextlib.suppress(Exception):
            event.stop_event()

    def _is_admin(self, event: AstrMessageEvent) -> bool:
        try:
            return bool(event.is_admin())
        except Exception:
            return False

    def _drop_tools(self, req: ProviderRequest, names: set[str]) -> None:
        """只从请求里删掉指定名字的工具，避免误伤别的插件的 journey_*。"""
        toolset = getattr(req, "func_tool", None)
        tools = getattr(toolset, "tools", None)
        if not isinstance(tools, list):
            return
        kept = drop_tool_names(tools, names)
        if len(kept) != len(tools):
            toolset.tools = kept

    def _can_control(self, event: AstrMessageEvent) -> bool:
        if not bool(self.cfg.get("admin_only_controls", True)):
            return True
        try:
            return bool(event.is_admin())
        except Exception:
            return False

    def _command_arg(self, event: AstrMessageEvent) -> str:
        override = event.get_extra("world_journey_arg_override")
        if isinstance(override, str):
            return override.strip()
        text = str(getattr(event, "message_str", "") or "").strip()
        parts = text.split(maxsplit=1)
        return parts[1].strip() if len(parts) > 1 else ""

    def _note_umo(self, event: AstrMessageEvent) -> None:
        umo = str(getattr(event, "unified_msg_origin", "") or "").strip()
        owner = str(self.state.get("owner_profile") or "")
        if umo and (
            umo != self.state.get("last_umo")
            or owner != str(self.state.get("last_umo_owner") or "")
        ):
            self.state["last_umo"] = umo
            self.state["last_umo_owner"] = owner
            self._save_state()

    # ---------------- 状态 ----------------
    def _write_engine_config(self) -> None:
        path = self.data_dir / "engine-config.json"
        try:
            write_engine_config(path, self.cfg, log=logger)
        except Exception as exc:
            # extra_config 是最可能写坏的；退一步用其余字段，不要整个插件起不来。
            logger.warning("[world-journey] 配置解析失败，忽略 extra_config 重试：%s", exc)
            fallback = dict(self.cfg)
            fallback["extra_config"] = ""
            write_engine_config(path, fallback)

    # ---------------- 上游版本记录 ----------------
    def _upstream_state_path(self) -> Path:
        return self.data_dir / "upstream-state.json"

    def _load_upstream_state(self) -> dict[str, str]:
        try:
            raw = json.loads(self._upstream_state_path().read_text(encoding="utf-8-sig"))
        except Exception:
            return {"rawVersion": "", "newestVersion": "", "updatedAt": ""}
        if not isinstance(raw, dict):
            return {"rawVersion": "", "newestVersion": "", "updatedAt": ""}
        return {key: str(raw.get(key) or "") for key in ("rawVersion", "newestVersion", "updatedAt")}

    def _save_upstream_state(self, raw_version: str, newest: str) -> None:
        payload = {
            "rawVersion": raw_version,
            "newestVersion": newest,
            "updatedAt": datetime.now().astimezone().isoformat(timespec="seconds"),
        }
        try:
            path = self._upstream_state_path()
            tmp = path.with_suffix(".tmp")
            tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            os.replace(tmp, path)
        except Exception as exc:
            logger.warning("[world-journey] 上游版本记录写不进去：%s", exc)

    def _check_upstream_versions(self) -> str:
        """对比 raw 实际版本与历史记录；插件重装把 raw 换回旧版时给出可操作的提示。

        raw/ 属于发布包，插件升级会整目录替换，于是跑过 /journey_update 的成果会被覆盖：
        这里把「见过的最新上游版本」记在 plugin_data（不受插件目录替换影响），下次启动就能发现降级。
        """
        raw_version = read_pkg_version(RAW_DIR / "package.json")
        if not raw_version:
            return ""
        state = self._load_upstream_state()
        recorded = state["newestVersion"]
        newest = newest_version(raw_version, recorded)
        hint = downgrade_hint(raw_version, recorded)
        if hint:
            logger.warning("[world-journey] %s", hint)
        if raw_version != state["rawVersion"] or newest != recorded or not state["updatedAt"]:
            self._save_upstream_state(raw_version, newest)
        self._upstream_hint = hint
        return hint

    # ---------------- 指令命中时的上游版本闸 ----------------
    _UPSTREAM_LATEST_TTL = 6 * 3600.0

    def _raw_version(self) -> str:
        return read_pkg_version(RAW_DIR / "package.json")

    async def _npm_latest_version(self) -> str:
        """「npm 上最新上游版本」：读 plugin_data 缓存，过期才联网（5 秒超时）。

        查询失败不报错——沿用旧缓存值；这条路径只在「功能缺失」时走，
        给用户一句「npm 已有 x.y.z」的可操作提示，仅此而已。
        用 aiohttp 异步请求（同 bridge.py）——审核指出的阻塞点：这里曾被
        同步 urllib 调用卡住 AstrBot 事件循环最长 5 秒，绝不允许。
        """
        cache = self.data_dir / "upstream-latest.json"
        version = ""
        checked = 0.0
        try:
            data = json.loads(cache.read_text(encoding="utf-8-sig"))
            version = str(data.get("version") or "")
            checked = float(data.get("checkedAt") or 0)
        except Exception:
            pass
        if version and time.time() - checked < self._UPSTREAM_LATEST_TTL:
            return version
        package = str(self.cfg.get("upstream_package") or "coopani-world-journey")
        registry = str(self.cfg.get("upstream_registry") or "https://registry.npmjs.org").rstrip("/")
        url = f"{registry}/{urllib.parse.quote(package, safe='')}"
        try:
            async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=5)) as session:
                async with session.get(url, headers={"Accept": "application/json"}) as response:
                    meta = await response.json(content_type=None)
            latest = str((meta.get("dist-tags") or {}).get("latest") or "")
        except Exception as exc:
            logger.debug("[world-journey] 查询 npm 最新版本失败：%s", exc)
            return version
        if latest:
            version = latest
            with contextlib.suppress(Exception):
                cache.write_text(
                    json.dumps({"version": latest, "checkedAt": time.time()}, ensure_ascii=False) + "\n",
                    encoding="utf-8",
                )
        return version

    async def _require_raw(self, feature: str) -> str | None:
        """上游真有这功能返回 None；否则返回可直接回复用户的指引文案。

        判定优先用 sidecar 的**能力实测**（health.capabilities，由真加载进来的 raw
        算出）——上游更新后自动跟上，不依赖手工表的版本记对没有；sidecar 没起来、
        或旧引擎根本不报 capabilities 时，退回「raw 版本号 vs 表里最低版本」兜底。
        """
        name, min_ver = _FEATURE_MIN_RAW[feature]
        cap = _FEATURE_CAP_KEY[feature]
        supported: bool | None = None
        if self.bridge is not None:
            try:
                caps = (await self.bridge.health()).get("capabilities")
                if isinstance(caps, dict) and cap in caps:
                    supported = bool(caps[cap])
            except Exception:
                supported = None
        current = self._raw_version()
        if supported is True:
            return None
        if supported is None and current and version_key(current) >= version_key(min_ver):
            return None
        if supported is False:
            head = f"「{name}」用不了：当前上游源码（{current or '版本未知'}）没有暴露这个功能。"
        else:
            head = f"「{name}」用不了：需要上游源码 ≥{min_ver}，当前是 {current or '读不到（raw/ 不见了）'}。"
        parts = [head]
        latest = await self._npm_latest_version()
        if latest and version_key(latest) >= version_key(min_ver):
            parts.append(f"npm 上已有 {latest}。")
        if bool(self.cfg.get("allow_upstream_update")):
            parts.append("管理员发 /journey_update 升级上游即可。")
        else:
            parts.append(
                "管理员先在插件配置里打开「允许从 npm 更新上游源码」再发 /journey_update；"
                "或把插件升级到随包带新上游的版本。"
            )
        return "".join(parts)

    def _state_path(self) -> Path:
        return self.data_dir / "plugin_state.json"
    def _load_state(self) -> dict[str, Any]:
        path = self._state_path()
        try:
            if path.exists():
                raw = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    return {
                        "last_seq": int(raw.get("last_seq", 0) or 0),
                        "last_umo": str(raw.get("last_umo") or ""),
                        "last_umo_owner": str(raw.get("last_umo_owner") or ""),
                        "event_log_id": str(raw.get("event_log_id") or ""),
                        "delivered_scene_images": raw["delivered_scene_images"][-SCENE_HISTORY_LIMIT:]
                        if isinstance(raw.get("delivered_scene_images"), list) else [],
                        "diary_written_date": str(raw.get("diary_written_date") or ""),
                        "diary_notified_date": str(raw.get("diary_notified_date") or ""),
                        "auto_update_attempt_date": str(raw.get("auto_update_attempt_date") or ""),
                        "auto_update_last_result": str(raw.get("auto_update_last_result") or ""),
                        "owner_profile": str(raw.get("owner_profile") or ""),
                        "depart_decision_done": [
                            str(item) for item in raw.get("depart_decision_done", [])[-100:]
                            if isinstance(item, str)
                        ] if isinstance(raw.get("depart_decision_done"), list) else [],
                        "invite_decision_done": [
                            str(item) for item in raw.get("invite_decision_done", [])[-100:]
                            if isinstance(item, str)
                        ] if isinstance(raw.get("invite_decision_done"), list) else [],
                        "spot_decision_done": [
                            str(item) for item in raw.get("spot_decision_done", [])[-100:]
                            if isinstance(item, str)
                        ] if isinstance(raw.get("spot_decision_done"), list) else [],
                    }
        except Exception:
            pass
        return {
            "last_seq": 0, "last_umo": "", "last_umo_owner": "", "event_log_id": "",
            "owner_profile": "", "invite_decision_done": [], "auto_update_attempt_date": "",
            "auto_update_last_result": "", "depart_decision_done": [], "spot_decision_done": [],
        }

    def _save_state(self) -> None:
        try:
            path = self._state_path()
            tmp = path.with_name(path.name + ".tmp")
            tmp.write_text(json.dumps(self.state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            os.replace(tmp, path)
        except Exception:
            pass


def _force_rmtree(path: Path) -> None:
    """删除可能带只读属性的目录（Windows 更新/回滚用）。"""
    def on_error(func, target, _exc):
        with contextlib.suppress(Exception):
            os.chmod(target, 0o666)
            func(target)

    shutil.rmtree(path, onerror=on_error)
