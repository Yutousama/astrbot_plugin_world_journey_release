"""仅维护插件自己生成的缓存和 Python 侧诊断日志。"""
from __future__ import annotations

import json
import os
import re
import stat
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

RETENTION_SECONDS = 3 * 24 * 60 * 60
_STDERR_LIMIT = 5 * 1024 * 1024
_CACHE_NAME = re.compile(r".+-[0-9]+--?[0-9]+-[0-9]+x[0-9]+\.jpg", re.DOTALL)
_CACHE_DIRS = (("files", "selfie_reference", "_cache"), ("reference-cache", "partner_reference"))
_CONFIG_TEMPS = ("engine-config.json.tmp", "plugin_state.json.tmp", "upstream-state.tmp")
_STDERR_LINE = re.compile(r"^(\S+) \[STDERR\] ")


def seconds_until_maintenance(now: float | None = None) -> float:
    """下次主机本地 04:00，跨夏令时时按本地时钟计算。"""
    now = time.time() if now is None else now
    local = datetime.fromtimestamp(now)
    target = local.replace(hour=4, minute=0, second=0, microsecond=0)
    if target <= local:
        target += timedelta(days=1)
    return max(1.0, target.timestamp() - now)


def _plain_stat(path: Path, kind: int) -> os.stat_result | None:
    try:
        info = path.lstat()
    except OSError:
        return None
    if (stat.S_IFMT(info.st_mode) != kind
            or (kind == stat.S_IFREG and info.st_nlink != 1)
            or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT):
        return None
    return info


def _directory(root: Path, *parts: str) -> Path | None:
    # 受信任边界是 AstrBot 给插件的数据根；以下各级目录不跟随链接或 Windows junction。
    for part in parts:
        root = root / part
        if _plain_stat(root, stat.S_IFDIR) is None:
            return None
    return root


def _path_key(path: Path) -> str:
    return os.path.normcase(str(path.resolve()))


def _protected_config(root: Path) -> tuple[set[str], list[str]] | None:
    try:
        engine = json.loads((root / "engine-config.json").read_text(encoding="utf-8"))["engine"]
        refs: set[str] = set()
        for key in ("selfieReference", "selfieReferencePath", "partnerReference"):
            value = engine.get(key)
            for ref in value if isinstance(value, list) else [value]:
                if isinstance(ref, str) and ref and not ref.startswith(("http://", "https://", "data:")):
                    path = Path(ref.strip())
                    # 一般是配置映射后的绝对路径；额外保护 sidecar 解析相对路径时的候选位置。
                    for base in (root, root / "engine", Path(__file__).resolve().parent):
                        refs.add(_path_key(base / path))
        archives = [_path_key(Path(__file__).resolve().parent / path.strip()) for key in ("memoryDir", "photoDir")
                    if isinstance(path := engine.get(key), str) and path.strip()]
        return refs, archives
    except (OSError, ValueError, KeyError, TypeError, AttributeError, RuntimeError):
        # 配置不可读时停掉缓存回收，避免误删 sidecar 仍在使用的参考图。
        return None


def _outside_archives(path: str, archives: list[str]) -> bool:
    return all(path != directory and not path.startswith(directory.rstrip(os.sep) + os.sep)
               for directory in archives)


def _prune_cache(root: Path, cutoff: float) -> None:
    protected = _protected_config(root)
    if protected is None:
        return
    refs, archives = protected
    for parts in ((), *_CACHE_DIRS):
        directory = _directory(root, *parts)
        if directory is None:
            continue
        try:
            candidates = directory.iterdir() if parts else (root / name for name in _CONFIG_TEMPS)
            for path in candidates:
                if parts and not _CACHE_NAME.fullmatch(path.name):
                    continue
                info = _plain_stat(path, stat.S_IFREG)
                if info is None or info.st_mtime >= cutoff:
                    continue
                try:
                    key = _path_key(path)
                    if key not in refs and _outside_archives(key, archives):
                        path.unlink()
                except (OSError, RuntimeError):
                    continue
        except OSError:
            continue


def _stamp(timestamp: float) -> str:
    return datetime.fromtimestamp(timestamp, timezone.utc).isoformat(timespec="milliseconds")


def _prune_stderr(root: Path, cutoff: float) -> None:
    directory = _directory(root, "logs")
    if directory is None:
        return
    for name in ("sidecar.log", "sidecar.log.1"):
        path = directory / name
        tmp = path.with_name(path.name + ".retention.tmp")
        info = _plain_stat(path, stat.S_IFREG)
        try:
            pending = _plain_stat(tmp, stat.S_IFREG)
            if pending is not None and pending.st_mtime < cutoff:
                tmp.unlink()
            if info is None:
                continue
            text = path.read_text(encoding="utf-8", errors="replace")
            kept: list[str] = []
            legacy_stamp = _stamp(info.st_mtime)
            for line in text.splitlines(keepends=True):
                match = _STDERR_LINE.match(line)
                if match is not None:
                    try:
                        if datetime.fromisoformat(match[1]).timestamp() >= cutoff:
                            kept.append(line)
                        continue
                    except (ValueError, OverflowError, OSError):
                        pass
                if info.st_mtime >= cutoff:
                    kept.append(f"{legacy_stamp} [STDERR] {line.rstrip()}\n")
            result = "".join(kept)
            if not result:
                path.unlink()
            elif result != text:
                # 与同一事件循环里的 stderr 写入串行；临时文件不能覆盖现有链接。
                # 上次异常中断可留下自有临时文件；不覆盖非普通文件。
                if _plain_stat(tmp, stat.S_IFREG) is not None:
                    tmp.unlink()
                handle = tmp.open("x", encoding="utf-8", newline="\n")
                try:
                    with handle:
                        handle.write(result)
                    os.replace(tmp, path)
                finally:
                    tmp.unlink(missing_ok=True)
        except OSError:
            continue


def maintain_plugin_storage(root: Path, *, now: float | None = None) -> None:
    cutoff = (time.time() if now is None else now) - RETENTION_SECONDS
    _prune_cache(root, cutoff)
    _prune_stderr(root, cutoff)


def append_sidecar_stderr(root: Path, text: str) -> None:
    directory = _directory(root, "logs")
    if directory is None:
        return
    path = directory / "sidecar.log"
    try:
        info = _plain_stat(path, stat.S_IFREG)
        if info is None and os.path.lexists(path):
            return
        if info is not None and info.st_size > _STDERR_LIMIT:
            rotated = directory / "sidecar.log.1"
            if not os.path.lexists(rotated) or _plain_stat(rotated, stat.S_IFREG) is not None:
                path.replace(rotated)
        with path.open("a", encoding="utf-8") as handle:
            handle.write(f"{_stamp(time.time())} [STDERR] {text}\n")
    except OSError:
        pass
