"""完整 TypeScript 转译器的按需下载。

只有用户显式执行 `/journey_update_tsx` 时才调用这里的下载逻辑；插件启动、重载与
上游预检都不会联网取二进制。随包只带 `engine/tsx-runtime.json` 清单（各平台的
npm tarball 地址、SHA-512 与官方二进制 SHA-256），缺 tsx 时回退 Node 原生转换
或 `engine/amaro`，不影响基础功能。
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import io
import json
import os
import subprocess
import tarfile
import tempfile
from pathlib import Path
from typing import Any

MANIFEST = Path(__file__).resolve().parent / "engine" / "tsx-runtime.json"
# 单个平台 tarball 约 5 MB，留足余量后仍拒绝异常大包。
MAX_BYTES = 32 * 1024 * 1024


class TsxRuntimeError(RuntimeError):
    """下载/校验完整转译器失败。"""


def manifest() -> dict[str, Any]:
    try:
        data = json.loads(MANIFEST.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise TsxRuntimeError(f"读不到转译器清单 {MANIFEST}：{exc}") from exc
    if not isinstance(data, dict) or not isinstance(data.get("platforms"), dict):
        raise TsxRuntimeError(f"转译器清单格式不对：{MANIFEST}")
    return data


def platforms() -> list[str]:
    return sorted(manifest()["platforms"])


def entry_for(target: str) -> dict[str, Any]:
    item = manifest()["platforms"].get(target)
    if not isinstance(item, dict):
        raise TsxRuntimeError(
            f"完整转译器不支持当前平台 {target}；只覆盖 win32/linux/darwin 的 x64 与 arm64"
        )
    return item


def versions() -> tuple[str, str]:
    data = manifest()
    return str(data.get("tsx") or ""), str(data.get("esbuild") or "")


async def node_target(node: str) -> str:
    """让 Node 自己报当前平台，避免 Python 在 Rosetta/WOW64 下猜错架构。"""
    proc = await asyncio.create_subprocess_exec(
        node, "-p", "process.platform + '-' + process.arch",
        stdin=asyncio.subprocess.DEVNULL,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        if os.name == "nt" else 0,
    )
    out, err = await asyncio.wait_for(proc.communicate(), timeout=10)
    target = (out or b"").decode("utf-8", "replace").strip()
    if proc.returncode or not target:
        detail = (err or b"").decode("utf-8", "replace").strip()
        raise TsxRuntimeError(f"读不出 Node 平台：{detail or f'退出码 {proc.returncode}'}")
    return target


def binary_name(target: str) -> str:
    return "esbuild.exe" if target.startswith("win32-") else "esbuild"


def install_dir(data_dir: Path, target: str) -> Path:
    _, esbuild_version = versions()
    return data_dir / "runtime" / "tsx" / esbuild_version / target


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def installed_binary(data_dir: Path, target: str) -> Path | None:
    """已下载且哈希对得上才返回路径；任何异常都按「没有」处理。"""
    try:
        item = entry_for(target)
    except TsxRuntimeError:
        return None
    path = install_dir(data_dir, target) / binary_name(target)
    try:
        if not path.is_file() or path.is_symlink():
            return None
        if _sha256(path) != item.get("sha256"):
            return None
    except OSError:
        return None
    return path


def _verify_integrity(data: bytes, integrity: str, target: str) -> None:
    if not integrity.startswith("sha512-"):
        raise TsxRuntimeError(f"{target} 的清单缺少 sha512 校验值")
    actual = "sha512-" + base64.b64encode(hashlib.sha512(data).digest()).decode("ascii")
    if actual != integrity:
        raise TsxRuntimeError(f"{target} 的 npm 包 sha512 校验失败")


def _extract(data: bytes, item: dict[str, Any], target: str) -> bytes:
    member_name = str(item.get("member") or "")
    if not member_name.startswith("package/") or ".." in member_name:
        raise TsxRuntimeError(f"{target} 的清单成员路径不合法：{member_name}")
    try:
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
            member = archive.getmember(member_name)
            if not member.isfile() or member.size > MAX_BYTES:
                raise TsxRuntimeError(f"{target} 的包成员不是普通文件：{member_name}")
            handle = archive.extractfile(member)
            if handle is None:
                raise TsxRuntimeError(f"{target} 的包成员读不出来：{member_name}")
            payload = handle.read(MAX_BYTES + 1)
    except (tarfile.TarError, KeyError) as exc:
        raise TsxRuntimeError(f"{target} 的包解不开：{exc}") from exc
    if len(payload) > MAX_BYTES:
        raise TsxRuntimeError(f"{target} 的可执行文件超过 {MAX_BYTES} 字节")
    return payload


async def download(
    data_dir: Path,
    target: str,
    registry: str = "https://registry.npmjs.org",
    *,
    timeout: float = 120.0,
    force: bool = False,
    session: Any = None,
) -> dict[str, Any]:
    """下载并校验当前平台的完整转译器；已安装且校验通过时直接返回。"""
    item = entry_for(target)
    existing = installed_binary(data_dir, target)
    if existing is not None and not force:
        tsx_version, esbuild_version = versions()
        return {
            "platform": target,
            "path": str(existing),
            "bytes": existing.stat().st_size,
            "cached": True,
            "tsxVersion": tsx_version,
            "esbuildVersion": esbuild_version,
        }

    url = f"{registry.rstrip('/')}/{item['tarball']}"
    payload = await _fetch(url, timeout=timeout, session=session)
    _verify_integrity(payload, str(item.get("integrity") or ""), target)
    binary = _extract(payload, item, target)
    if hashlib.sha256(binary).hexdigest() != item.get("sha256"):
        raise TsxRuntimeError(f"{target} 的二进制与官方 SHA-256 不一致")

    folder = install_dir(data_dir, target)
    folder.mkdir(parents=True, exist_ok=True)
    dest = folder / binary_name(target)
    handle, temp = tempfile.mkstemp(dir=folder, prefix=".tsx-", suffix=".tmp")
    try:
        with os.fdopen(handle, "wb") as out:
            out.write(binary)
            out.flush()
            os.fsync(out.fileno())
        if os.name != "nt":
            os.chmod(temp, 0o700)
        os.replace(temp, dest)
    except BaseException:
        try:
            os.unlink(temp)
        except OSError:
            pass
        raise
    if _sha256(dest) != item.get("sha256"):
        try:
            dest.unlink()
        except OSError:
            pass
        raise TsxRuntimeError(f"{target} 落盘后校验失败，已删除")

    tsx_version, esbuild_version = versions()
    return {
        "platform": target,
        "path": str(dest),
        "bytes": dest.stat().st_size,
        "cached": False,
        "tsxVersion": tsx_version,
        "esbuildVersion": esbuild_version,
        "url": url,
    }


async def _fetch(url: str, *, timeout: float, session: Any = None) -> bytes:
    if session is not None:
        return await _read(session.get(url), timeout)
    import aiohttp  # 与 bridge.py 同一个依赖，避免在模块导入期就要求它

    try:
        async with aiohttp.ClientSession(
            timeout=aiohttp.ClientTimeout(total=timeout)
        ) as own:
            return await _read(own.get(url), timeout)
    except asyncio.TimeoutError as exc:
        raise TsxRuntimeError(f"下载超时（{timeout:.0f}s）：{url}") from exc
    except aiohttp.ClientError as exc:
        raise TsxRuntimeError(f"下载失败：{exc}") from exc


async def _read(request: Any, timeout: float) -> bytes:
    async with request as response:
        if response.status != 200:
            raise TsxRuntimeError(f"下载失败：HTTP {response.status}")
        chunks: list[bytes] = []
        size = 0
        async for chunk in response.content.iter_chunked(64 * 1024):
            size += len(chunk)
            if size > MAX_BYTES:
                raise TsxRuntimeError(f"下载内容超过 {MAX_BYTES} 字节")
            chunks.append(chunk)
    return b"".join(chunks)