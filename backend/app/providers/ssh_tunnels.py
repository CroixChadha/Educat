from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Mapping

from app.providers.base import resolve_binary, subprocess_extra_kwargs


@dataclass
class TunnelStatus:
    status: str = "disconnected"  # disconnected | connecting | connected | error
    pid: int | None = None
    last_error: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "status": self.status,
            "pid": self.pid,
            "last_error": self.last_error,
        }


@dataclass
class _TunnelRuntime:
    status: str = "disconnected"
    pid: int | None = None
    last_error: str | None = None
    process: asyncio.subprocess.Process | None = None
    watcher_task: asyncio.Task[None] | None = None
    stderr_lines: list[str] = field(default_factory=list)
    stopping: bool = False


def _has_forbidden_whitespace(value: str) -> bool:
    return any(ch.isspace() or ord(ch) < 32 for ch in value)


def _has_control_chars(value: str) -> bool:
    return any(ch in ("\n", "\r", "\x00") or ord(ch) < 32 for ch in value)


def _validate_port(name: str, value: Any) -> int:
    try:
        port = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{name} must be an integer between 1 and 65535.") from exc
    if port < 1 or port > 65535:
        raise ValueError(f"{name} must be between 1 and 65535 (got {port}).")
    return port


def validate_ssh_tunnel_config(tunnel_row: Mapping[str, Any]) -> dict[str, Any]:
    """Validate SSH tunnel fields against argument injection and invalid ports."""
    ssh_host = str(tunnel_row.get("ssh_host") or "").strip()
    if not ssh_host:
        raise ValueError("ssh_host is required.")
    if ssh_host.startswith("-"):
        raise ValueError("ssh_host must not start with '-'.")
    if _has_forbidden_whitespace(ssh_host):
        raise ValueError("ssh_host must not contain whitespace or control characters.")

    ssh_user = str(tunnel_row.get("ssh_user") or "").strip()
    if ssh_user:
        if ssh_user.startswith("-"):
            raise ValueError("ssh_user must not start with '-'.")
        if _has_forbidden_whitespace(ssh_user) or "@" in ssh_user:
            raise ValueError("ssh_user contains invalid characters.")

    proxy_jump = str(tunnel_row.get("proxy_jump") or "").strip()
    if proxy_jump:
        if proxy_jump.startswith("-"):
            raise ValueError("proxy_jump must not start with '-'.")
        if _has_forbidden_whitespace(proxy_jump):
            raise ValueError("proxy_jump must not contain whitespace or control characters.")

    remote_host = str(tunnel_row.get("remote_host") or "127.0.0.1").strip() or "127.0.0.1"
    if remote_host.startswith("-"):
        raise ValueError("remote_host must not start with '-'.")
    if _has_forbidden_whitespace(remote_host):
        raise ValueError("remote_host must not contain whitespace or control characters.")

    identity_file = str(tunnel_row.get("identity_file") or "").strip()
    if identity_file:
        if identity_file.startswith("-"):
            raise ValueError("identity_file must not start with '-'.")
        if _has_control_chars(identity_file):
            raise ValueError("identity_file must not contain control characters.")

    ssh_port = _validate_port("ssh_port", tunnel_row.get("ssh_port", 22))
    remote_port = _validate_port("remote_port", tunnel_row.get("remote_port"))
    local_port = _validate_port("local_port", tunnel_row.get("local_port"))

    return {
        "ssh_host": ssh_host,
        "ssh_port": ssh_port,
        "ssh_user": ssh_user,
        "identity_file": identity_file,
        "proxy_jump": proxy_jump,
        "remote_host": remote_host,
        "remote_port": remote_port,
        "local_port": local_port,
    }


def build_ssh_tunnel_argv(
    tunnel_row: Mapping[str, Any],
    *,
    ssh_bin: str | None = None,
) -> list[str]:
    """Build a POSIX-safe argv list for an OpenSSH local port-forwarding tunnel."""
    cfg = validate_ssh_tunnel_config(tunnel_row)
    resolved_ssh = ssh_bin or resolve_binary("ssh") or "ssh"

    argv: list[str] = [
        resolved_ssh,
        "-N",
        "-T",
        "-o",
        "ExitOnForwardFailure=yes",
        "-o",
        "BatchMode=yes",
        "-o",
        # 30s, not 8s: ProxyCommand hops (e.g. a VPN or SSH proxy)
        # can take >8s to finish the SSH banner exchange on a cold start.
        "ConnectTimeout=30",
        "-o",
        "ServerAliveInterval=30",
        "-o",
        "ServerAliveCountMax=3",
        "-o",
        "StrictHostKeyChecking=accept-new",
        "-p",
        str(cfg["ssh_port"]),
        "-L",
        f"127.0.0.1:{cfg['local_port']}:{cfg['remote_host']}:{cfg['remote_port']}",
    ]

    if cfg["identity_file"]:
        argv.extend(["-i", str(Path(cfg["identity_file"]).expanduser())])

    if cfg["proxy_jump"]:
        argv.extend(["-J", cfg["proxy_jump"]])

    target = f"{cfg['ssh_user']}@{cfg['ssh_host']}" if cfg["ssh_user"] else cfg["ssh_host"]
    argv.append(target)
    return argv


async def _is_local_port_open(port: int, timeout: float = 0.15) -> bool:
    try:
        reader, writer = await asyncio.wait_for(
            asyncio.open_connection("127.0.0.1", port),
            timeout=timeout,
        )
        writer.close()
        try:
            await writer.wait_closed()
        except Exception:
            pass
        del reader
        return True
    except Exception:
        return False


class SSHTunnelManager:
    """Manages POSIX-safe OpenSSH port-forwarding subprocesses for remote model endpoints."""

    def __init__(self) -> None:
        self._runtimes: dict[str, _TunnelRuntime] = {}

    def get_status(self, tunnel_id: str) -> TunnelStatus:
        rt = self._runtimes.get(tunnel_id)
        if rt is None:
            return TunnelStatus()
        if rt.process is not None and rt.process.returncode is not None:
            if rt.status in ("connecting", "connected"):
                if rt.stopping or rt.process.returncode == 0:
                    rt.status = "disconnected"
                else:
                    rt.status = "error"
                    if not rt.last_error:
                        rt.last_error = f"SSH tunnel exited with code {rt.process.returncode}."
                rt.pid = None
        return TunnelStatus(status=rt.status, pid=rt.pid, last_error=rt.last_error)

    def get_runtime_state(self, tunnel_id: str) -> dict[str, Any]:
        return self.get_status(tunnel_id).to_dict()

    async def start_tunnel(self, tunnel_row: Mapping[str, Any]) -> dict[str, Any]:
        tunnel_id = str(tunnel_row["id"])
        cfg = validate_ssh_tunnel_config(tunnel_row)

        await self.stop_tunnel(tunnel_id)

        ssh_bin = resolve_binary("ssh")
        if ssh_bin is None:
            rt = _TunnelRuntime(
                status="error",
                pid=None,
                last_error="ssh binary not found on PATH.",
            )
            self._runtimes[tunnel_id] = rt
            return self.get_runtime_state(tunnel_id)

        argv = build_ssh_tunnel_argv(tunnel_row, ssh_bin=ssh_bin)
        rt = _TunnelRuntime(status="connecting", pid=None, last_error=None)
        self._runtimes[tunnel_id] = rt

        try:
            proc = await asyncio.create_subprocess_exec(
                *argv,
                stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                **subprocess_extra_kwargs(),
            )
        except Exception as exc:
            rt.status = "error"
            rt.pid = None
            rt.last_error = f"Failed to spawn ssh: {exc}"
            return self.get_runtime_state(tunnel_id)

        rt.process = proc
        rt.pid = proc.pid

        async def _drain_stderr() -> None:
            if proc.stderr is None:
                return
            try:
                while True:
                    raw = await proc.stderr.readline()
                    if not raw:
                        break
                    line = raw.decode("utf-8", errors="replace").strip()
                    if line:
                        rt.stderr_lines.append(line)
                        if len(rt.stderr_lines) > 20:
                            rt.stderr_lines = rt.stderr_lines[-20:]
            except asyncio.CancelledError:
                return
            except Exception:
                return

        stderr_task = asyncio.create_task(_drain_stderr())

        # Wait briefly (~0.6s) to catch immediate auth / port-conflict / host errors
        # or confirm that the local forwarding port is already listening.
        loop = asyncio.get_running_loop()
        deadline = loop.time() + 0.6
        while loop.time() < deadline:
            if proc.returncode is not None:
                break
            if await _is_local_port_open(cfg["local_port"], timeout=0.12):
                break
            remaining = deadline - loop.time()
            if remaining <= 0:
                break
            await asyncio.sleep(min(0.1, remaining))

        if proc.returncode is not None:
            try:
                await asyncio.wait_for(stderr_task, timeout=0.3)
            except Exception:
                stderr_task.cancel()
            err_msg = " | ".join(rt.stderr_lines[-5:]).strip()
            rt.status = "error"
            rt.pid = None
            rt.last_error = err_msg or f"SSH tunnel exited immediately with code {proc.returncode}."
            return self.get_runtime_state(tunnel_id)

        rt.status = "connected"
        rt.pid = proc.pid
        rt.last_error = None

        async def _watch_process() -> None:
            try:
                returncode = await proc.wait()
                try:
                    await asyncio.wait_for(stderr_task, timeout=0.5)
                except Exception:
                    stderr_task.cancel()
                if rt.stopping:
                    rt.status = "disconnected"
                    rt.pid = None
                    rt.last_error = None
                elif returncode == 0:
                    rt.status = "disconnected"
                    rt.pid = None
                else:
                    err_msg = " | ".join(rt.stderr_lines[-5:]).strip()
                    rt.status = "error"
                    rt.pid = None
                    rt.last_error = err_msg or f"SSH tunnel disconnected (exit code {returncode})."
            except asyncio.CancelledError:
                stderr_task.cancel()
                return

        rt.watcher_task = asyncio.create_task(_watch_process())
        return self.get_runtime_state(tunnel_id)

    async def stop_tunnel(self, tunnel_id: str) -> dict[str, Any]:
        rt = self._runtimes.get(tunnel_id)
        if rt is None:
            return TunnelStatus().to_dict()

        rt.stopping = True
        proc = rt.process
        if proc is not None and proc.returncode is None:
            try:
                proc.terminate()
            except ProcessLookupError:
                pass
            except Exception:
                pass
            try:
                await asyncio.wait_for(proc.wait(), timeout=2.0)
            except asyncio.TimeoutError:
                try:
                    proc.kill()
                except ProcessLookupError:
                    pass
                except Exception:
                    pass
                try:
                    await asyncio.wait_for(proc.wait(), timeout=1.0)
                except Exception:
                    pass

        if rt.watcher_task is not None and not rt.watcher_task.done():
            rt.watcher_task.cancel()
            try:
                await rt.watcher_task
            except asyncio.CancelledError:
                pass
            except Exception:
                pass

        rt.process = None
        rt.watcher_task = None
        rt.status = "disconnected"
        rt.pid = None
        rt.last_error = None
        return self.get_runtime_state(tunnel_id)

    async def stop_all(self) -> None:
        for tunnel_id in list(self._runtimes.keys()):
            await self.stop_tunnel(tunnel_id)
        self._runtimes.clear()


ssh_tunnel_manager = SSHTunnelManager()
