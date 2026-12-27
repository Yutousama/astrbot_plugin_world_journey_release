"""sidecar 进程管理 + 回环 HTTP 客户端。

这一层是 Python 侧唯一碰 AstrBot 之外进程的地方：
- 找 Node（>=22.7），spawn `engine/sidecar.mjs serve`
- 按可用性选 TypeScript 加载器：已下载的 tsx → Node 原生转换 → 随包 amaro；
  探测只读本地文件，完整转译器由用户执行 /journey_update_tsx 显式下载
- 读 stdout 的 `{"event":"listening","port":N}`，带 token 调 API
- 心跳、看门狗、退出清理
"""
from __future__ import annotations

import asyncio
import base64
import binascii
import contextlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

import aiohttp

from . import tsx_runtime
from .maintenance import append_sidecar_stderr

PLUGIN_DIR = Path(__file__).resolve().parent
SIDECAR = PLUGIN_DIR / "engine" / "sidecar.mjs"
UPDATER = PLUGIN_DIR / "engine" / "update.mjs"
RAW_DIR = PLUGIN_DIR / "raw"
PROMPT_FILE = RAW_DIR / "ENV_PROMPT.md"
TSX_HOOK = PLUGIN_DIR / "engine" / "register-tsx.mjs"
AMARO_HOOK = PLUGIN_DIR / "engine" / "amaro" / "register-transform.mjs"


class BridgeError(RuntimeError):
    """"sidecar 起不来/请求失败"的错误，给命令层一句人话。"""


class SidecarBridge:
    def __init__(
        self,
        data_dir: Path,
        config: dict[str, Any],
        log: Any,
    ) -> None:
        self.data_dir = data_dir
        self.config = config
        self.log = log
        self.engine_dir = data_dir / "engine"
        self.config_path = data_dir / "engine-config.json"
        self.logs_dir = data_dir / "logs"
        self.process: asyncio.subprocess.Process | None = None
        self.session: aiohttp.ClientSession | None = None
        self.base_url = ""
        self.token = ""
        self.port = 0
        self._stdout_task: asyncio.Task[None] | None = None
        self._stderr_task: asyncio.Task[None] | None = None
        self._heartbeat_task: asyncio.Task[None] | None = None
        self._watchdog_task: asyncio.Task[None] | None = None
        self._listening = asyncio.Event()
        self._lock = asyncio.Lock()
        self._stopping = False
        self._restarts = 0
        self._stderr_tail: list[str] = []
        # 加载上游 TS 的方式：'tsx'（已下载完整转译器）/ 'native' / 'amaro'。
        # 探测过程只读本地文件，绝不联网下载：完整转译器要用户显式执行 /journey_update_tsx。
        self._ts_mode: str | None = None
        self._native_ok = False
        self.node_version = ""
        self.node_target = ""

    @property
    def loader_mode(self) -> str:
        return self._ts_mode or "unknown"

    @property
    def loader_label(self) -> str:
        return {
            "tsx": "tsx（已下载完整转译器）",
            "native": "native（Node 内置 TypeScript 转换）",
            "amaro": "amaro（随包 WASM 转译器）",
        }.get(self.loader_mode, "未探测")

    def refresh_loader(self) -> None:
        """下载/删除转译器后重新选档；只读本地文件，不联网。"""
        self._ts_mode = self._detect_ts_mode()

    @property
    def ready(self) -> bool:
        return (
            self.process is not None
            and self.process.returncode is None
            and self.session is not None
            and bool(self.base_url)
        )

    @property
    def diagnostics(self) -> str:
        return "\n".join(self._stderr_tail[-20:])

    async def ensure_ready(self) -> None:
        if not self.ready:
            await self.start()

    async def start(self) -> None:
        async with self._lock:
            if self.ready or self._stopping:
                return
            await self._check_node()
            if not SIDECAR.exists():
                raise BridgeError(f"缺少 sidecar 产物：{SIDECAR}；先在仓库跑 npm run build")
            self.engine_dir.mkdir(parents=True, exist_ok=True)
            self.logs_dir.mkdir(parents=True, exist_ok=True)
            self._listening.clear()
            self._stderr_tail.clear()
            self.token = os.urandom(24).hex()
            env = {key: value for key, value in os.environ.items() if key.upper() != "NODE_OPTIONS"}
            env["JOURNEY_SIDECAR_TOKEN"] = self.token
            env["JOURNEY_RAW_DIR"] = str(RAW_DIR)
            env["JOURNEY_COLLAGE_PYTHON"] = sys.executable
            env["JOURNEY_COLLAGE_SCRIPT"] = str(PLUGIN_DIR / "collage.py")
            env.update(self._loader_env())
            args = [
                await self._node_path(),
                "--no-warnings",
                *self._ts_flags(),
                str(SIDECAR),
                "serve",
                "--data", str(self.engine_dir),
                "--config", str(self.config_path),
                "--prompt", str(PROMPT_FILE),
                "--port", str(int(self.config.get("sidecar_port", 0) or 0)),
                # 她在碰面池里的名字（上游 botName）。留空由 sidecar 回退默认名；
                # 改名要重启 sidecar（上游只在构造时读一次），/journey_update 那类
                # 重启路径会带上新的名字。
                "--bot-name", str(self.config.get("pet_name") or ""),
                "--require-heartbeat",
            ]
            if bool(self.config.get("offline", False)):
                args.append("--offline")
            if str(self.config.get("log_level", "info")).lower() == "debug":
                args.append("--verbose")
            flags = 0
            if os.name == "nt":
                flags = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
            self.log.info("[world-journey] 启动 sidecar：%s", " ".join(args[:6]))
            self.process = await asyncio.create_subprocess_exec(
                *args,
                cwd=str(PLUGIN_DIR),
                env=env,
                stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                creationflags=flags,
            )
            self._stdout_task = asyncio.create_task(self._watch_stdout())
            self._stderr_task = asyncio.create_task(self._watch_stderr())
            proc = self.process
            listening = asyncio.create_task(self._listening.wait())
            exited = asyncio.create_task(proc.wait())
            try:
                await asyncio.wait((listening, exited), timeout=25, return_when=asyncio.FIRST_COMPLETED)
                if proc.returncode is not None:
                    if self._stderr_task is not None:
                        with contextlib.suppress(asyncio.TimeoutError):
                            await asyncio.wait_for(self._stderr_task, timeout=0.5)
                    fatal = next((line for line in reversed(self._stderr_tail) if line.startswith("[fatal]")), "")
                    detail = (fatal or "\n".join(self._stderr_tail[:8]) or "没有 stderr")[:1000]
                    raise BridgeError(f"sidecar 启动即退出（{proc.returncode}）：{detail}")
                if not self._listening.is_set():
                    raise BridgeError(f"sidecar 启动超时（25s），日志见 {self.logs_dir / 'sidecar.log'}")
            except (Exception, asyncio.CancelledError):
                await self.stop()
                raise
            finally:
                listening.cancel()
                exited.cancel()
                await asyncio.gather(listening, exited, return_exceptions=True)
            self.base_url = f"http://127.0.0.1:{self.port}"
            self.session = aiohttp.ClientSession(
                timeout=aiohttp.ClientTimeout(total=float(self.config.get("request_timeout", 10) or 10)),
            )
            try:
                await self._wait_health()
            except Exception:
                await self.stop()
                raise
            self._heartbeat_task = asyncio.create_task(self._heartbeat_loop())
            self._watchdog_task = asyncio.create_task(self._watchdog_loop())
            self.log.info("[world-journey] sidecar 就绪：%s", self.base_url)

    async def stop(self) -> None:
        self._stopping = True
        for task in (self._heartbeat_task, self._watchdog_task, self._stdout_task, self._stderr_task):
            if task is not None:
                task.cancel()
        self._heartbeat_task = self._watchdog_task = self._stdout_task = self._stderr_task = None
        if self.session is not None:
            with contextlib.suppress(Exception):
                await self.session.close()
            self.session = None
        proc = self.process
        self.process = None
        self.base_url = ""
        if proc is not None and proc.returncode is None:
            with contextlib.suppress(ProcessLookupError):
                proc.terminate()
            try:
                await asyncio.wait_for(proc.wait(), timeout=5)
            except asyncio.TimeoutError:
                if os.name == "nt":
                    # node.CMD 之类的中转进程会留下 node.exe 子进程；按树杀。
                    with contextlib.suppress(Exception):
                        subprocess.run(
                            ["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                            stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL,
                            check=False,
                        )
                with contextlib.suppress(ProcessLookupError):
                    proc.kill()
                with contextlib.suppress(Exception):
                    await proc.wait()
        self._stopping = False
        self._listening.clear()

    async def _check_node(self) -> None:
        path = await self._node_path()
        try:
            proc = await asyncio.create_subprocess_exec(
                path, "--version",
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000) if os.name == "nt" else 0,
            )
            out, err = await asyncio.wait_for(proc.communicate(), timeout=5)
        except Exception as exc:
            raise BridgeError(f"找不到可用的 Node：{exc}") from exc
        text = (out or b"").decode("utf-8", "replace").strip() or (err or b"").decode("utf-8", "replace").strip()
        match = re.search(r"v?(\d+)\.(\d+)", text)
        if not match:
            raise BridgeError(f"读不出 Node 版本：{text or path}")
        major, minor = int(match.group(1)), int(match.group(2))
        if major < 22 or (major == 22 and minor < 7):
            raise BridgeError(
                f"需要 Node 22.7+，当前：{text}；"
                "可在插件配置里指定 node_path"
            )
        self.node_version = text
        self.node_target = await self._probe_node_target(path)
        self._native_ok = await self._probe_native(path)
        self._ts_mode = self._detect_ts_mode()

    async def _probe_node_target(self, path: str) -> str:
        try:
            return await tsx_runtime.node_target(path)
        except Exception as exc:
            self.log.warning("[world-journey] 读不出 Node 平台，按本机推断：%s", exc)
            machine = platform.machine().lower()
            arch = "arm64" if machine in {"arm64", "aarch64"} else "x64"
            system = {"win32": "win32", "darwin": "darwin"}.get(sys.platform, "linux")
            return f"{system}-{arch}"

    def _detect_ts_mode(self) -> str:
        """三档降级：已下载的 tsx → Node 原生转换 → 随包 amaro。

        这里只做本地探测：缺 tsx 时不会触发任何下载。
        """
        if tsx_runtime.installed_binary(self.data_dir, self.node_target) is not None:
            return "tsx"
        if self._native_ok:
            return "native"
        if AMARO_HOOK.is_file():
            return "amaro"
        raise BridgeError(
            "这个 Node 既没有内置 TypeScript 转换，也没有完整的转译器。"
            "请装 Node 22.7–25.x，或在插件里执行 /journey_update_tsx 下载完整转译器。"
        )

    async def _probe_native(self, path: str) -> bool:
        """真跑一次探针：老 Node 会回 transform，26+ 直接 `bad option` 非 0 退出。"""
        try:
            proc = await asyncio.create_subprocess_exec(
                path,
                "--no-warnings",
                "--experimental-transform-types",
                "-p",
                "process.features.typescript",
                stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000) if os.name == "nt" else 0,
            )
            out, _err = await asyncio.wait_for(proc.communicate(), timeout=10)
        except Exception:
            return False
        return proc.returncode == 0 and (out or b"").decode("utf-8", "replace").strip() == "transform"

    def _ts_flags(self) -> list[str]:
        mode = self.loader_mode
        if mode == "tsx":
            if not TSX_HOOK.is_file():
                raise BridgeError(f"缺少随包加载入口：{TSX_HOOK}；请重新安装完整插件")
            return ["--enable-source-maps", "--import", TSX_HOOK.as_uri()]
        if mode == "amaro":
            return ["--enable-source-maps", "--import", AMARO_HOOK.as_uri()]
        if mode == "native":
            return ["--experimental-transform-types"]
        raise BridgeError("TypeScript 加载器尚未探测完成")

    def _loader_env(self) -> dict[str, str]:
        if self.loader_mode != "tsx":
            return {}
        binary = tsx_runtime.installed_binary(self.data_dir, self.node_target)
        return {"JOURNEY_TSX_BIN": str(binary)} if binary is not None else {}

    async def preflight_upstream(self, node: str, stage: Path) -> None:
        # 与 serve 使用同一入口和转换器。仅加载模块，不启动 World。
        env = {key: value for key, value in os.environ.items() if key.upper() in {
            "PATH", "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE",
            "LOCALAPPDATA", "APPDATA", "USERNAME", "USER",
        }}
        env["JOURNEY_RAW_DIR"] = str(stage)
        env.update(self._loader_env())
        proc = await asyncio.create_subprocess_exec(
            node, "--no-warnings", *self._ts_flags(), str(SIDECAR), "preflight",
            cwd=str(PLUGIN_DIR), env=env,
            stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000) if os.name == "nt" else 0,
        )
        try:
            out, err = await asyncio.wait_for(proc.communicate(), timeout=25)
        except (asyncio.TimeoutError, asyncio.CancelledError) as exc:
            with contextlib.suppress(ProcessLookupError):
                proc.kill()
            with contextlib.suppress(asyncio.TimeoutError):
                await asyncio.wait_for(proc.communicate(), timeout=3)
            if isinstance(exc, asyncio.CancelledError):
                raise
            raise BridgeError("上游加载预检超时（25s）") from None
        if proc.returncode or b'{"event":"upstream-preflight-ok"}' not in out.splitlines():
            text = err.decode("utf-8", "replace").strip()
            fatal = next((line for line in reversed(text.splitlines()) if line.startswith("[fatal]")), "")
            raise BridgeError(fatal or text[:800] or f"预检未确认加载成功（退出码 {proc.returncode}）")

    async def _node_path(self) -> str:
        raw = str(self.config.get("node_path") or "").strip()
        if raw:
            return self._resolve_node_path(Path(raw))
        # AstrBot 的 PATH 里 node 可能是 components/nodejs/shims/node.CMD；
        # 直接 spawn .CMD 会留下 node.exe 子进程，所以优先找真正的 node.exe。
        found = shutil.which("node.exe") or shutil.which("node")
        if not found:
            raise BridgeError("PATH 里找不到 node；请安装 Node 22.7+ 或在插件配置里填写 node_path")
        return self._resolve_node_path(Path(found))

    async def node_executable(self) -> str:
        return await self._node_path()

    @staticmethod
    def _resolve_node_path(path: Path) -> str:
        if path.is_dir():
            path = path / ("node.exe" if os.name == "nt" else "node")
        if path.suffix.lower() in {".cmd", ".bat"}:
            candidates = [
                path.with_name("node.exe"),
                path.parent / "node.exe",
                path.parent.parent / "node.exe",
            ]
            for candidate in candidates:
                if candidate.exists():
                    return str(candidate)
            raise BridgeError(
                f"node_path 指向的是批处理包装 {path}，找不到真正的 node.exe；"
                "请直接填 node.exe 或 Node 安装目录"
            )
        if not path.exists():
            raise BridgeError(f"node_path 指向的文件不存在：{path}")
        return str(path)

    async def _watch_stdout(self) -> None:
        proc = self.process
        if proc is None or proc.stdout is None:
            return
        while True:
            try:
                line = await proc.stdout.readline()
            except Exception:
                return
            if not line:
                return
            text = line.decode("utf-8", "replace").strip()
            if not text:
                continue
            if not self.base_url:
                with contextlib.suppress(Exception):
                    data = json.loads(text)
                    if data.get("event") == "listening" and data.get("port"):
                        self.port = int(data["port"])
                        self.base_url = f"http://127.0.0.1:{self.port}"
                        self._listening.set()
                        continue
            self.log.debug("[world-journey/sidecar] %s", text)

    async def _watch_stderr(self) -> None:
        proc = self.process
        if proc is None or proc.stderr is None:
            return
        while True:
            try:
                line = await proc.stderr.readline()
            except Exception:
                return
            if not line:
                return
            text = line.decode("utf-8", "replace").rstrip()
            if not text:
                continue
            self._stderr_tail.append(text)
            if len(self._stderr_tail) > 80:
                self._stderr_tail = self._stderr_tail[-80:]
            self._append_sidecar_log(text)
            self.log.debug("[world-journey/sidecar] %s", text)

    def _append_sidecar_log(self, text: str) -> None:
        append_sidecar_stderr(self.data_dir, text)

    async def _wait_health(self) -> None:
        for _ in range(30):
            try:
                data = await self._request("GET", "/api/health", timeout=2)
                if data.get("ok"):
                    return
            except Exception:
                pass
            await asyncio.sleep(0.25)
        raise BridgeError(f"sidecar 健康检查失败：{self.diagnostics or '没有 stderr'}")

    async def _heartbeat_loop(self) -> None:
        while True:
            await asyncio.sleep(15)
            try:
                await self._request("POST", "/api/heartbeat", body={}, timeout=3)
            except Exception as exc:
                self.log.debug("[world-journey] 心跳失败：%s", exc)

    async def _watchdog_loop(self) -> None:
        while True:
            await asyncio.sleep(10)
            proc = self.process
            if proc is None or proc.returncode is None:
                continue
            if self._stopping:
                return
            self.log.warning("[world-journey] sidecar 退出（code=%s），尝试重启", proc.returncode)
            await self._restart()
            return

    async def _restart(self) -> None:
        self._restarts += 1
        if self._restarts > 5:
            self.log.error("[world-journey] sidecar 连续重启超过 5 次，停止尝试：%s", self.diagnostics)
            return
        for task in (self._heartbeat_task, self._stdout_task, self._stderr_task):
            if task is not None:
                task.cancel()
        self._heartbeat_task = self._stdout_task = self._stderr_task = None
        if self.session is not None:
            with contextlib.suppress(Exception):
                await self.session.close()
            self.session = None
        self.process = None
        await asyncio.sleep(min(10, 2 ** (self._restarts - 1)))
        try:
            await self.start()
        except Exception as exc:
            self.log.error("[world-journey] sidecar 重启失败：%s", exc)

    # ---------------- HTTP ----------------
    async def _request(
        self,
        method: str,
        path: str,
        body: Any = None,
        timeout: float | None = None,
    ) -> Any:
        session = self.session
        if session is None:
            raise BridgeError("sidecar 未启动")
        timeout_obj = aiohttp.ClientTimeout(total=timeout) if timeout else None
        headers = {"Authorization": f"Bearer {self.token}"}
        async with session.request(
            method,
            self.base_url + path,
            json=body,
            headers=headers,
            timeout=timeout_obj,
        ) as resp:
            text = await resp.text()
            try:
                data = json.loads(text) if text else {}
            except json.JSONDecodeError:
                data = {"error": text[:300]}
            if resp.status >= 400:
                # 工具/动作的业务错误交给调用方展示，不抛成 bridge 故障。
                if (path.startswith("/api/tools/") and resp.status == 400) or (
                    path in (
                        "/api/depart", "/api/sync", "/api/photo", "/api/ask", "/api/return-home",
                        "/api/owner-plan/add", "/api/owner-plan/remove",
                    )
                    and resp.status in (400, 409)
                ):
                    return data
                reason = data.get("error") or data.get("reason") or text[:300]
                raise BridgeError(f"sidecar HTTP {resp.status}：{reason}")
            return data

    async def health(self) -> dict[str, Any]:
        return await self._request("GET", "/api/health")

    async def status(self) -> dict[str, Any]:
        return await self._request("GET", "/api/status")

    async def now(self) -> str:
        return await self._request_text("GET", "/api/now")

    async def prompt(self) -> str:
        return await self._request_text("GET", "/api/prompt")

    async def tools(self) -> list[dict[str, Any]]:
        data = await self._request("GET", "/api/tools")
        return list(data.get("tools") or [])

    async def call_tool(self, name: str, args: dict[str, Any], timeout: float | None = None) -> dict[str, Any]:
        return await self._request("POST", f"/api/tools/{name}", body=args, timeout=timeout)

    async def depart(self) -> dict[str, Any]:
        return await self._request("POST", "/api/depart", body={})

    async def sync(self) -> dict[str, Any]:
        return await self._request("POST", "/api/sync", body={})

    async def ask(self, ok: bool) -> dict[str, Any]:
        """回答「出门等点头 / 接邀约」卡片：好 / 不好（面板按钮的聊天替身）。"""
        return await self._request("POST", "/api/ask", body={"ok": bool(ok)})

    async def return_home(self, mode: str = "instant") -> dict[str, Any]:
        """叫她回来（上游面板「回来」按钮的替身）。

        必须显式给 mode：上游 returnHomeMode=ask 时，无 mode 的面板调用会写入
        pendingReturnChoice 却仍立即回家，留下清不掉的旧状态。
        """
        return await self._request(
            "POST", "/api/return-home", body={"mode": "travel" if mode == "travel" else "instant"}
        )

    async def owner_plan_add(self, payload: dict[str, Any]) -> dict[str, Any]:
        """共同行程：走上游 now 面板的 ownerPlanAdd（城市/上限校验都在上游）。"""
        return await self._request("POST", "/api/owner-plan/add", body=payload)

    async def owner_plan_remove(self, plan_id: str) -> dict[str, Any]:
        return await self._request("POST", "/api/owner-plan/remove", body={"id": str(plan_id)})

    async def photo(self) -> dict[str, Any]:
        try:
            # 上游生图默认超时 90/180s，`image_timeout_sec` 还能配更大；
            # HTTP 客户端必须比上游等图的时间更长，否则套壳先掐自己。
            return await self._request("POST", "/api/photo", body={}, timeout=self.photo_timeout)
        except aiohttp.ServerDisconnectedError as exc:
            raise BridgeError("sidecar 连接被关闭（通常是插件正在重载/重启）；等几秒再试") from exc
        except aiohttp.ClientConnectorError as exc:
            raise BridgeError("连不上 sidecar（可能正在重启）；等几秒再试") from exc
        except asyncio.TimeoutError as exc:
            raise BridgeError(f"等图超过 {int(self.photo_timeout)}s；接口可能还在生成，稍后看相册") from exc

    @property
    def photo_timeout(self) -> float:
        """出图类请求的客户端超时：至少 150s；用户配了更长 `image_timeout_sec` 就再加 60s 余量。"""
        try:
            configured = float(self.config.get("image_timeout_sec") or 0)
        except (TypeError, ValueError):
            configured = 0.0
        return max(150.0, configured + 60.0)

    async def reportImage(self, text: str) -> tuple[bytes | None, str]:
        """主动汇报配图：让 sidecar 生成一张图，返回 `(字节, 失败原因)`。

        不走上游的 `journey.photo` 事件，也不动相册；超时和 `/api/photo` 一样放宽。

        为什么把原因也带回来：配图失败时聊天里只发文字，用户看不见任何异常 ——
        而失败最常见的原因（形状不对、`size` 不被接受、密钥没权限、超时）全在
        sidecar 那句错误里。调用方决定要不要在汇报末尾提一句，至少能提得准。
        """
        try:
            data = await self._request(
                "POST",
                "/api/report-image",
                body={"text": text},
                timeout=150,
            )
        except aiohttp.ServerDisconnectedError as exc:
            raise BridgeError("sidecar 连接被关闭（通常是插件正在重载/重启）；等几秒再试") from exc
        except aiohttp.ClientConnectorError as exc:
            raise BridgeError("连不上 sidecar（可能正在重启）；等几秒再试") from exc
        except asyncio.TimeoutError as exc:
            raise BridgeError("等配图超过 150s；接口可能还在生成，稍后再试") from exc
        image = data.get("image") if isinstance(data, dict) else None
        if not isinstance(image, str) or not image:
            reason = data.get("reason") if isinstance(data, dict) else ""
            return None, str(reason or "生图接口没返回图片")
        try:
            return base64.b64decode(image), ""
        except (ValueError, binascii.Error) as exc:
            raise BridgeError("汇报配图返回的 base64 解不开") from exc

    async def events(self, after: int, limit: int = 50) -> dict[str, Any]:
        return await self._request("GET", f"/api/events?after={int(after)}&limit={int(limit)}")

    async def media(self, file: str) -> bytes:
        session = self.session
        if session is None:
            raise BridgeError("sidecar 未启动")
        headers = {"Authorization": f"Bearer {self.token}"}
        try:
            async with session.get(
                self.base_url + f"/media/{file}",
                headers=headers,
                timeout=aiohttp.ClientTimeout(total=60),
            ) as resp:
                if resp.status != 200:
                    raise BridgeError(f"取图失败：HTTP {resp.status}")
                return await resp.read()
        except aiohttp.ClientConnectorError as exc:
            raise BridgeError("取图时连不上 sidecar；等几秒再试") from exc

    async def _request_text(self, method: str, path: str) -> str:
        session = self.session
        if session is None:
            raise BridgeError("sidecar 未启动")
        headers = {"Authorization": f"Bearer {self.token}"}
        async with session.request(method, self.base_url + path, headers=headers) as resp:
            text = await resp.text()
            if resp.status >= 400:
                raise BridgeError(f"sidecar HTTP {resp.status}：{text[:300]}")
            return text
