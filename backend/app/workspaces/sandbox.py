"""Phase 3 Stage C (3.3, decision 8.1 B): run lab code locked down.

Lab code is written by the learner or by a model, so a test run is treated as untrusted.

On macOS every run goes through `sandbox-exec` with a deny-by-default profile:
  * no network, and no way to ask other apps to do things (no `open`, no AppleScript);
  * no starting other programs;
  * can read only the lab folder and the language runtime, not the rest of the home
    folder (test output can end up in a hint prompt, so reading secrets is a leak);
  * can write only to a scratch folder that is deleted after the run, so code can't
    rewrite its own tests.

On every platform a run also gets a clean environment (no API tokens), a scratch
HOME/TMPDIR, a time limit and an output limit (see WorkspaceManager.run_tests).
"""

from __future__ import annotations

import os
import shutil
import sys
import tempfile
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Iterator, Sequence

SANDBOX_EXEC = "/usr/bin/sandbox-exec"
# Largest single file a run may write (512-byte blocks for `ulimit -f`): 64 MB.
_MAX_FILE_BLOCKS = 64 * 1024 * 2
_MAX_CPU_SECONDS = 60

# Variables a runtime may need. Everything else (API keys, HARNESS_API_TOKEN...) is dropped.
_ENV_ALLOWLIST = (
    "PATH", "LANG", "LC_ALL", "LC_CTYPE",
    # Windows needs these to start a process at all.
    "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "PATHEXT",
)  # fmt: skip

_PROFILE = """(version 1)
(deny default)
(import "system.sb")
(deny network*)
(deny appleevent-send)
(allow sysctl-read)
(allow process-info* (target same-sandbox))
(allow signal (target same-sandbox))
(allow process-exec {exec_paths})
{fork_rule}
(allow file-read-metadata)
(allow file-read* {read_paths})
(allow file-read* (subpath (param "ROOT")) (subpath (param "SCRATCH")))
(allow file-write* (subpath (param "SCRATCH")))
(allow file-read* file-write-data (literal "/dev/null") (literal "/dev/zero")
  (literal "/dev/dtracehelper"))
(allow file-read* (literal "/dev/random") (literal "/dev/urandom"))
"""


class SandboxUnavailable(RuntimeError):
    """The lockdown can't be applied, so the code must not run."""


@dataclass(frozen=True)
class SandboxedRun:
    argv: list[str]
    env: dict[str, str]
    scratch: Path


def sandbox_required() -> bool:
    return sys.platform == "darwin"


def require_sandbox() -> None:
    if not sandbox_required():
        raise SandboxUnavailable("Isolated lab execution is currently available only on macOS.")
    if not os.access(SANDBOX_EXEC, os.X_OK):
        raise SandboxUnavailable("macOS sandbox-exec is missing, so lab code was not run.")


def _quote(path: str) -> str:
    return '"' + path.replace("\\", "\\\\").replace('"', '\\"') + '"'


def _real(path: str | Path) -> str:
    return os.path.realpath(str(path))


def _runtime_paths(binary: str) -> tuple[list[str], list[str]]:
    """(paths that may be executed, folders that may be read) for a runtime binary."""
    real = _real(binary)
    execs = [os.path.abspath(binary), real]
    reads: list[str] = []

    if _real(sys.executable) == real:
        base = _real(sys.base_prefix)
        # The macOS framework build re-launches itself from inside Python.app.
        execs.append(f"{base}/Resources/Python.app/Contents/MacOS/Python")
        reads += [base, sys.base_prefix, _real(sys.prefix), sys.prefix]
    elif ".app/Contents/" in real:
        reads.append(real.split(".app/Contents/")[0] + ".app")
    else:
        reads.append(str(Path(real).parent.parent))

    # Shared libraries of package-manager runtimes. Deliberately not all of
    # /opt/homebrew: etc/ and var/ hold service configs and databases.
    for prefix in ("/opt/homebrew", "/usr/local"):
        reads += [f"{prefix}/{d}" for d in ("Cellar", "opt", "lib", "Frameworks")]
    reads += ["/Library/Frameworks", "/System", "/usr/lib", "/usr/share", "/private/var/db/timezone"]
    return list(dict.fromkeys(execs)), list(dict.fromkeys(reads))


def clean_env(scratch: Path) -> dict[str, str]:
    env = {k: os.environ[k] for k in _ENV_ALLOWLIST if k in os.environ}
    home = str(scratch)
    env.update(HOME=home, TMPDIR=home, TMP=home, TEMP=home, USERPROFILE=home, APPDATA=home)
    # Node refuses to start if it can't read its OpenSSL config, which the sandbox hides.
    env.update(OPENSSL_CONF=os.devnull)
    env.update(XDG_DATA_HOME=home, XDG_CONFIG_HOME=home, XDG_CACHE_HOME=home)
    return env


@contextmanager
def sandboxed(
    argv: Sequence[str],
    root: Path,
    *,
    allow_fork: bool = False,
) -> Iterator[SandboxedRun]:
    """Yield the locked-down command for `argv`; its scratch folder is removed afterwards."""
    scratch = Path(_real(tempfile.mkdtemp(prefix="harness-lab-")))
    try:
        env = clean_env(scratch)
        require_sandbox()
        binary = shutil.which(argv[0]) or argv[0]
        execs, reads = _runtime_paths(binary)
        profile = _PROFILE.format(
            exec_paths=" ".join(f"(literal {_quote(p)})" for p in execs),
            fork_rule="(allow process-fork)" if allow_fork else "(deny process-fork)",
            read_paths=" ".join(f"(subpath {_quote(p)})" for p in reads),
        )
        # The shell only sets limits, then replaces itself; it is outside the sandbox
        # and the lab code can't start one.
        limits = f'ulimit -c 0 -f {_MAX_FILE_BLOCKS} -t {_MAX_CPU_SECONDS}; exec "$@"'
        yield SandboxedRun(
            [
                "/bin/sh", "-c", limits, "lab",
                SANDBOX_EXEC, "-D", f"ROOT={_real(root)}", "-D", f"SCRATCH={scratch}",
                "-p", profile, binary, *argv[1:],
            ],
            env,
            scratch,
        )  # fmt: skip
    finally:
        shutil.rmtree(scratch, ignore_errors=True)
