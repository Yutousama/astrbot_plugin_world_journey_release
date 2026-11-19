"""AstrBot 配置文件（profile）归属判断。

一个 AstrBot 进程里可以有多份「配置文件」（`data/config/abconf_*.json`，外加默认的
`cmd_config.json`），每份配置有自己的 `plugin_set`（本插件是否启用）和 UMO 路由。
本插件的插件配置只有全局一份，所以插件实例只服务**一份**配置文件（owner）：

1. 配置了 `bound_profile` → 按名字 / ID / 文件名精确匹配它（匹配不到就 fail closed）；
2. 否则配了 `event_target` → 取该会话路由到的那份配置；
3. 否则用 `plugin_state.json` 里记住的 owner；
4. 都没有（首次运行）→ 由第一个通过 access_scope、且该配置 plugin_set 允许本插件的
   会话认领，并写回 plugin_state。

这个模块只做纯判断，不 import AstrBot，也不碰文件/网络，方便用 unittest 直接测。
`main.py` 负责把结果写回 state、打日志、真正拒绝/放行。
"""
from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Any, Callable

#: `bound_profile` 里可以直接写这些别名表示默认配置。
_DEFAULT_ALIASES = frozenset({"default", "默认", "默认配置", "default profile"})
#: `bound_profile` 填这些值表示「清除记住的归属，重新自动判定」。
_AUTO_ALIASES = frozenset({"auto", "自动", "自动识别", "自动判定", "自动配置"})


def is_auto_profile(value: Any) -> bool:
    """bound_profile 是否表示「自动/清除归属」。"""
    return str(value or "").strip().casefold() in _AUTO_ALIASES


def _basename(path: Any) -> str:
    """取配置文件名（Windows/ POSIX 路径都认），空值返回空串。"""
    text = str(path or "").strip()
    if not text:
        return ""
    return os.path.basename(text.replace("\\", "/"))


def _key_of_config(conf: Any) -> str:
    """AstrBotConfig → 配置文件名 basename；拿不到就返回空串。"""
    if conf is None:
        return ""
    return _basename(getattr(conf, "config_path", ""))


def profile_umo(event: Any) -> str:
    """用于解析 AstrBot 配置文件的事件 UMO。

    `unique_session` 会在事件进入 pipeline 前改写 `event.session_id`，但 AstrBot 选配置文件
    用的是改写前的原始 UMO；原始值仍在 `event.message_obj.session_id` 里。这里把它还原，
    避免用隔离后的 UMO 去路由配置文件（会落到别的配置）。
    """
    current = str(getattr(event, "unified_msg_origin", "") or "").strip()
    try:
        isolated = bool(event.get_extra("_session_isolated", False))
    except Exception:
        isolated = False
    if not isolated:
        return current
    message = getattr(event, "message_obj", None)
    original = str(getattr(message, "session_id", "") or "").strip()
    if not original:
        return current
    session = getattr(event, "session", None)
    platform_id = str(getattr(session, "platform_id", "") or "")
    message_type = getattr(session, "message_type", None)
    mtype = str(getattr(message_type, "value", message_type) or "")
    if platform_id and mtype:
        return f"{platform_id}:{mtype}:{original}"
    return current


def event_plugin_allowed(event: Any, plugin_name: str) -> bool:
    """AstrBot 给事件算出的插件白名单（`event.plugins_name`）。

    None = 不限制；显式列表必须包含本插件或 `"*"`；空列表 = 一个插件都不启用。
    """
    names = getattr(event, "plugins_name", None)
    if not isinstance(names, (list, tuple)):
        return True
    if not names:
        return False
    return "*" in names or plugin_name in names


class ProfileScope:
    """把 UMO / 配置项映射到 AstrBot 配置文件，并判断插件是否启用。"""

    def __init__(self, context: Any, plugin_name: str) -> None:
        self.context = context
        self.plugin_name = plugin_name
        self._manager = getattr(context, "astrbot_config_mgr", None)

    @property
    def supported(self) -> bool:
        """当前 AstrBot 是否提供多配置文件 API；没有就退回旧行为。"""
        return (
            self._manager is not None
            and hasattr(self._manager, "confs")
            and callable(getattr(self._manager, "get_conf_info", None))
            and callable(getattr(self.context, "get_config", None))
        )

    def _config_for_umo(self, umo: str) -> Any:
        getter = getattr(self.context, "get_config", None)
        if not callable(getter):
            return None
        try:
            return getter(umo=umo)
        except TypeError:
            # 老版本 get_config 可能不收 umo 关键字。
            try:
                return getter(umo)
            except Exception:
                return None
        except Exception:
            return None

    def key_for_umo(self, umo: Any) -> str:
        """UMO 当前路由到的配置文件名 basename；解析不了返回空串。"""
        text = "" if umo is None else str(umo)
        conf = self._config_for_umo(text)
        key = _key_of_config(conf)
        if key:
            return key
        # 兜底：AstrBotConfig 没有 config_path 时，读配置管理器的元数据。
        if self.supported:
            try:
                info = self._manager.get_conf_info(text)
            except Exception:
                info = None
            if isinstance(info, dict):
                key = _basename(info.get("path"))
                if key:
                    return key
        return ""

    def _infos(self) -> list[dict[str, str]]:
        """配置元数据列表：id / name / path。"""
        if not self.supported:
            return []
        getter = getattr(self._manager, "get_conf_list", None)
        if callable(getter):
            try:
                raw = getter()
            except Exception:
                raw = []
            infos: list[dict[str, str]] = []
            for item in raw or []:
                if not isinstance(item, dict):
                    continue
                infos.append(
                    {
                        "id": str(item.get("id") or ""),
                        "name": str(item.get("name") or ""),
                        "path": str(item.get("path") or ""),
                    }
                )
            if infos:
                return infos
        # 老版本没有 get_conf_list：只能按 id + config_path 兜底（没有显示名）。
        infos = []
        try:
            for conf_id, conf in getattr(self._manager, "confs", {}).items():
                infos.append(
                    {"id": str(conf_id), "name": "", "path": _key_of_config(conf)}
                )
        except Exception:
            return []
        return infos

    def default_key(self) -> str:
        key = self.key_for_umo("")
        if key:
            return key
        if self.supported:
            return _key_of_config(getattr(self._manager, "default_conf", None))
        return ""

    def _conf_by_key(self, key: str) -> Any:
        if not key or not self.supported:
            return None
        try:
            for conf in getattr(self._manager, "confs", {}).values():
                if _key_of_config(conf) == key:
                    return conf
        except Exception:
            return None
        # 老版本 AstrBotConfig 可能没有 config_path：按 get_conf_list 的 path → id 回查。
        for info in self._infos():
            if _basename(info.get("path")) == key:
                try:
                    return getattr(self._manager, "confs", {}).get(info.get("id"))
                except Exception:
                    return None
        return None

    def find(self, value: Any) -> str | None:
        """把 bound_profile 的取值解析成配置文件名 basename；歧义/无匹配返回 None。"""
        text = str(value or "").strip()
        if not text:
            return None
        if text.casefold() in _DEFAULT_ALIASES:
            return self.default_key() or None
        base = _basename(text).casefold()
        matches: list[str] = []
        for info in self._infos():
            key = _basename(info.get("path"))
            if not key:
                continue
            name = str(info.get("name") or "").casefold()
            if (
                text == info.get("id")
                or (base and base == key.casefold())
                or (name and text.casefold() == name)
            ) and key not in matches:
                matches.append(key)
        if len(matches) == 1:
            return matches[0]
        return None

    def display_name(self, key: str) -> str:
        """日志/诊断用的显示名：优先配置名，其次 id/文件名。"""
        if not key:
            return ""
        for info in self._infos():
            if _basename(info.get("path")) == key:
                return str(info.get("name") or info.get("id") or key)
        return key

    def available(self) -> list[str]:
        """给 `/journey_debug` / 日志用的可填配置文件列表（名字 + 文件名）。"""
        labels: list[str] = []
        for info in self._infos():
            key = _basename(info.get("path"))
            if not key:
                continue
            name = str(info.get("name") or "").strip()
            label = f"{name}（{key}）" if name and name != key else key
            if label not in labels:
                labels.append(label)
        return labels

    def profile_choices(self) -> list[tuple[str, str, str]]:
        """配置页下拉用：`(value, label, subtitle)`。

        value 存配置文件 basename（改名/换显示名后仍稳定）；label 是给人看的名字；
        subtitle 是文件名，重名时用来区分。
        """
        choices: list[tuple[str, str, str]] = []
        seen: set[str] = set()
        for info in self._infos():
            key = _basename(info.get("path"))
            if not key or key in seen:
                continue
            seen.add(key)
            name = str(info.get("name") or "").strip()
            label = name or key
            if key == "cmd_config.json":
                label = f"默认配置文件（{name or 'default'}）"
            if not self.plugin_enabled(key):
                label += "（未启用本插件）"
            choices.append((key, label, key))
        return choices

    def plugin_enabled(self, key: str) -> bool:
        """该配置的 plugin_set 是否启用本插件；`["*"]` / 缺键都算启用。"""
        conf = self._conf_by_key(key)
        if conf is None:
            return False
        try:
            plugin_set = conf.get("plugin_set", ["*"])
        except Exception:
            return False
        if isinstance(plugin_set, str):
            plugin_set = [plugin_set]
        if not isinstance(plugin_set, (list, tuple)):
            return True
        return "*" in plugin_set or self.plugin_name in plugin_set

    def in_profile(self, key: str, umo: Any) -> bool:
        if not key:
            return False
        return self.key_for_umo(umo) == key

    def owner_from_config(
        self, cfg: Any, persisted: str
    ) -> tuple[str | None, str]:
        """按 bound → target → persisted → 自动认领 解析 owner。

        返回 `(owner_key, source)`；`source` ∈ `bound` / `target` / `persisted` /
        `auto` / `none`。
        - `bound`/`target` 解析失败时返回 `(None, source)`，调用方应 fail closed；
        - `bound_profile` 填 `auto` 表示忽略 persisted，按 target 或第一个会话重新判定，
          返回 `(None, "auto")`。
        """
        get = getattr(cfg, "get", None)
        if not callable(get):
            cfg = {}
        bound = str(cfg.get("bound_profile") or "").strip()
        if bound and not is_auto_profile(bound):
            key = self.find(bound)
            return (key, "bound") if key else (None, "bound")
        target = str(cfg.get("event_target") or "").strip()
        if target:
            key = self.key_for_umo(target)
            return (key, "target") if key else (None, "target")
        if bound:  # auto：不再沿用 persisted
            return None, "auto"
        if persisted and self._conf_by_key(persisted) is not None:
            return persisted, "persisted"
        return None, "none"


@dataclass(frozen=True)
class AccessDecision:
    """一次访问判定的结果，给 main 写 state / 打日志用。"""

    allowed: bool
    owner: str | None
    claim: str | None
    reason: str


def decide_access(
    scope: ProfileScope,
    cfg: Any,
    persisted: str,
    umo: Any,
    access_ok: Callable[[str], bool],
    session_umo: Any = None,
) -> AccessDecision:
    """判定一个 UMO 是否可以使用插件。

    - `umo` 是**配置文件路由 UMO**（unique_session 下应为原始 UMO，见 `profile_umo`）；
    - `session_umo` 是**会话 UMO**（`event.unified_msg_origin`），用于 access_scope 和
      会话非空判断；不传时与 `umo` 相同；
    - `scope.supported` 为 False（旧版 AstrBot）时只做 access_ok，保持旧行为；
    - owner 未确定时，只有 access_ok 通过、会话非空、该配置 plugin_set 允许本插件，
      才允许「认领」（返回 claim=该配置），由调用方持久化；
    - owner 已确定时，事件必须属于 owner 配置，且 owner 配置启用了本插件。
    """
    profile_text = "" if umo is None else str(umo).strip()
    session_text = (
        profile_text if session_umo is None else str(session_umo).strip()
    )
    if not session_text:
        return AccessDecision(False, None, None, "no_umo")
    if not scope.supported:
        return AccessDecision(bool(access_ok(session_text)), None, None, "legacy")

    owner, source = scope.owner_from_config(cfg, persisted)
    if owner is None:
        if source in ("bound", "target"):
            return AccessDecision(False, None, None, f"{source}_unresolved")
        if not access_ok(session_text):
            return AccessDecision(False, None, None, "access_scope")
        key = scope.key_for_umo(profile_text)
        if not key or not scope.plugin_enabled(key):
            return AccessDecision(False, None, None, "profile_disabled")
        return AccessDecision(True, key, key, "claimed")

    if not scope.plugin_enabled(owner):
        return AccessDecision(False, owner, None, "owner_disabled")
    if not scope.in_profile(owner, profile_text):
        return AccessDecision(False, owner, None, "other_profile")
    if not access_ok(session_text):
        return AccessDecision(False, owner, None, "access_scope")
    return AccessDecision(True, owner, None, "owner")


def owner_ready(
    scope: ProfileScope, cfg: Any, persisted: str
) -> tuple[bool, str | None, str]:
    """启动 pump/diary/sidecar 前的判断；不依赖某个具体 UMO。"""
    if not scope.supported:
        return True, None, "legacy"
    owner, source = scope.owner_from_config(cfg, persisted)
    if owner is None:
        if source in ("bound", "target"):
            return False, None, f"{source}_unresolved"
        return False, None, "no_owner"
    if not scope.plugin_enabled(owner):
        return False, owner, "owner_disabled"
    return True, owner, "ready"


def target_allowed(
    scope: ProfileScope, cfg: Any, persisted: str, target: Any
) -> bool:
    """主动消息/日记的发送目标是否属于 owner 配置。"""
    text = str(target or "").strip()
    if not text:
        return False
    if not scope.supported:
        return True
    ok, owner, _ = owner_ready(scope, cfg, persisted)
    if not ok or not owner:
        return False
    return scope.in_profile(owner, text)