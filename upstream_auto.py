"""自动更新上游：解析时间与计算下一次（主机本地时间）触发时刻。"""
from __future__ import annotations

import re
from datetime import datetime, timedelta

DEFAULT_AUTO_UPDATE_TIME = "01:00"
_CLOCK_RE = re.compile(r"^(?:[01]\d|2[0-3]):[0-5]\d$")


def parse_auto_update_time(value: object) -> tuple[int, int] | None:
    """`HH:MM`（24 小时制）→ (hour, minute)；空串或格式不对返回 None。"""
    text = str(value or "").strip()
    if not _CLOCK_RE.fullmatch(text):
        return None
    hour, minute = text.split(":")
    return int(hour), int(minute)


def next_auto_update_at(now: datetime, value: object) -> datetime | None:
    """下一次到点的本地时间。

    按本机墙钟（naive local datetime）计算：今天还没到就今天，已经过了就明天；
    恰好等于目标时刻时返回 now 本身，调用方睡过这一秒后执行一次。
    """
    target = parse_auto_update_time(value)
    if target is None:
        return None
    candidate = now.replace(
        hour=target[0],
        minute=target[1],
        second=0,
        microsecond=0,
    )
    if candidate < now:
        candidate += timedelta(days=1)
    return candidate
