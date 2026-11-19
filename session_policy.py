"""AstrBot 会话级插件启停检查。

AstrBot 的「自定义规则」可以把某个插件按会话启用/禁用，但宿主只在
`SessionPluginManager.filter_handlers_by_session()` 里过滤 AdapterMessageEvent 的命令
handler；`on_llm_request` hook 和 LLM 工具不走这条过滤。本模块把同一份会话规则给
插件侧复用，避免会话级禁用后还能注入提示词/调用工具/收主动消息。

AstrBot 没提供该 API 的旧版本里 `manager=None`，这里放行（旧版没有会话级规则功能）。
"""
from __future__ import annotations

import inspect
from typing import Any

try:  # AstrBot >= 4.7 左右提供；旧版本没有就退回放行
    from astrbot.core.star.session_plugin_manager import SessionPluginManager
except Exception:  # pragma: no cover - 取决于宿主版本
    SessionPluginManager = None  # type: ignore[assignment]


class SessionPolicy:
    def __init__(
        self,
        plugin_name: str,
        manager: Any = None,
        log: Any = None,
    ) -> None:
        self.plugin_name = plugin_name
        # 默认用宿主实现；测试可显式传 fake manager。
        self.manager = SessionPluginManager if manager is None else manager
        self.log = log
        self._warned: set[str] = set()

    def _warn_once(self, key: str, message: str, *args: Any) -> None:
        if key in self._warned:
            return
        self._warned.add(key)
        if self.log is not None:
            try:
                self.log.warning(message, *args)
            except Exception:
                pass

    async def allows(self, umo: Any) -> bool:
        """该会话是否允许本插件工作；空 UMO 一律拒绝。"""
        text = str(umo or "").strip()
        if not text:
            return False
        manager = self.manager
        if manager is None:
            return True
        method = getattr(manager, "is_plugin_enabled_for_session", None)
        if not callable(method):
            return True
        try:
            result = method(text, self.plugin_name)
            if inspect.isawaitable(result):
                result = await result
            return bool(result)
        except TypeError:
            # 兼容关键字参数签名。
            try:
                result = method(session_id=text, plugin_name=self.plugin_name)
                if inspect.isawaitable(result):
                    result = await result
                return bool(result)
            except Exception as exc:
                self._warn_once(
                    f"session-policy-error:{type(exc).__name__}",
                    "[world-journey] 会话级插件规则读取失败（%s），按禁用处理。",
                    exc,
                )
                return False
        except Exception as exc:
            self._warn_once(
                f"session-policy-error:{type(exc).__name__}",
                "[world-journey] 会话级插件规则读取失败（%s），按禁用处理。",
                exc,
            )
            return False

    async def allows_event(self, event: Any) -> bool:
        return await self.allows(getattr(event, "unified_msg_origin", ""))