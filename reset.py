"""重置旅行数据时用的文件清理。

只清旅行自己的文件，不碰同步盘里的其它东西：
- 月文件日记：`2026-11.md`、`2026-11-02.md`、`2026-11-电脑名.md`
- 旅行记忆：`travel-memory.json`、`travel-memory-笔记本.json`
- `_bak/legacy/` 下的旧日记

外置目录（同步盘）必须先由插件写入标记文件 `.world-journey-managed.json`；
没有标记就认为目录不归本插件所有，重置时只保留、不删除。这样即使用户把日记目
录填成一个共用目录，也不会误删别人的同名 Markdown。
"""
from __future__ import annotations

import contextlib
import json
import re
import time
from pathlib import Path

DIARY_FILE = re.compile(r"^\d{4}-\d{2}(?:-\d{2})?(?:[-_].*)?\.md$")
MEMORY_FILE = re.compile(r"^travel-memory.*\.json$")
MARKER_NAME = ".world-journey-managed.json"
MARKER_KIND = "astrbot_plugin_world_journey"


def marker_path(directory: Path) -> Path:
    return directory / MARKER_NAME


def is_managed(directory: Path) -> bool:
    try:
        data = json.loads(marker_path(directory).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return False
    return isinstance(data, dict) and data.get("managedBy") == MARKER_KIND


def mark_managed(directory: Path) -> bool:
    """给外置日记目录写标记；已有标记、目录不存在或写不进去时返回 False。"""
    if not directory.is_dir() or is_managed(directory):
        return False
    payload = {
        "managedBy": MARKER_KIND,
        "createdAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "note": "重置旅行只会删除本目录根层与 _bak 下符合日记/记忆命名的文件。",
    }
    path = marker_path(directory)
    tmp = path.with_suffix(".tmp")
    try:
        tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        tmp.replace(path)
    except OSError:
        with contextlib.suppress(OSError):
            tmp.unlink()
        return False
    return True


def _is_candidate(path: Path) -> bool:
    return path.is_file() and not path.is_symlink() and bool(
        DIARY_FILE.match(path.name) or MEMORY_FILE.match(path.name)
    )


def _candidates(directory: Path) -> list[Path]:
    """只扫根层与 `_bak` 子树；不递归整个目录，也不跟随符号链接。"""
    found: list[Path] = []
    for entry in sorted(directory.iterdir()):
        if entry.is_symlink():
            continue
        if entry.is_file() and _is_candidate(entry):
            found.append(entry)
        elif entry.is_dir() and "_bak" in entry.name:
            for child in sorted(entry.rglob("*")):
                if any(part.startswith(".") for part in child.relative_to(directory).parts):
                    continue
                if _is_candidate(child):
                    found.append(child)
    return found


def clear_memory_dir(directory: Path, engine_dir: Path) -> list[str]:
    """清旅行自己的文件；返回给用户的说明（空列表表示正常清完）。"""
    if not directory.exists():
        return []
    if is_within(directory, engine_dir):
        # 默认 diary 就在 engine 里，已经被整体删掉了。
        return []
    if not is_managed(directory):
        return [
            f"外置日记目录没有本插件的标记（{MARKER_NAME}），已保留未删除：{directory}。"
            "确认这个目录归本插件使用后，重新启动插件会自动补上标记，之后重置才会清理。"
        ]
    removed = 0
    for path in _candidates(directory):
        if is_within(path, engine_dir):
            continue
        with contextlib.suppress(OSError):
            path.unlink()
            removed += 1
    # 删掉因此空掉的 _bak 子目录；不碰非空目录，也不碰用户自己的空目录。
    for entry in sorted(directory.iterdir(), key=lambda p: len(p.parts), reverse=True):
        if entry.is_dir() and not entry.is_symlink() and "_bak" in entry.name:
            for path in sorted(entry.rglob("*"), key=lambda p: len(p.parts), reverse=True):
                if path.is_dir() and not path.is_symlink():
                    with contextlib.suppress(OSError):
                        path.rmdir()
            with contextlib.suppress(OSError):
                entry.rmdir()
    return [f"外置日记目录已清理 {removed} 个文件：{directory}"] if removed else []


def is_within(path: Path, parent: Path) -> bool:
    try:
        path.resolve().relative_to(parent.resolve())
        return True
    except (OSError, ValueError):
        return False