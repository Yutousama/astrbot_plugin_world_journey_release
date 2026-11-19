"""LLM 工具策略：哪些工具受「仅管理员」门槛约束，以及只删本插件工具。"""
from __future__ import annotations

from typing import Any, Iterable

#: 与 `admin_only_controls` 对应的「控制类」工具：
#: 出发、回来、点头/接邀约、拍照、点名去吃、留路标。
#: 命令侧本来就在 `_can_control` 后面；工具侧原来漏了这一道。
ADMIN_ONLY_TOOLS = frozenset(
    {
        "journey_go_to",
        "journey_return_home",
        "journey_accept",
        "journey_photo",
        "journey_eat",
        "journey_signpost",
    }
)


def tool_needs_admin(name: Any) -> bool:
    return str(name or "") in ADMIN_ONLY_TOOLS


def drop_tool_names(tools: Iterable[Any] | None, names: Iterable[str] | None) -> list[Any]:
    """从工具列表里移除名字命中的项；只应传本插件自己的工具名，避免误伤别的插件。"""
    values = list(tools or [])
    wanted = {str(name) for name in (names or []) if name}
    if not wanted:
        return values
    return [tool for tool in values if str(getattr(tool, "name", "")) not in wanted]