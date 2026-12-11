"""LLM 工具策略：哪些工具受「仅管理员」门槛约束，以及只删本插件工具。"""
from __future__ import annotations

from typing import Any, Iterable

#: 与 `admin_only_controls` 对应的「控制类」工具：会改行程、花钱或对外发布。
#: 只读工具（journey_now / journey_stats / journey_diary_read / journey_mates 等）
#: 不在此列，非管理员仍可正常查看她的状态。
ADMIN_ONLY_TOOLS = frozenset(
    {
        # 出发 / 回程 / 接邀约 / 发邀约
        "journey_go_to",
        "journey_return_home",
        "journey_accept",
        "journey_invite",
        # 花钱
        "journey_photo",
        "journey_eat",
        "journey_rent_car",
        "journey_lodging",
        "journey_hotel_night",
        "journey_spot_ride",
        # 改行程
        "journey_plan_change",
        "journey_set_slot",
        "journey_rest",
        "journey_stay",
        "journey_give_up",
        # 对外发布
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