"""Where API keys are kept.

On macOS the key itself goes in the login Keychain and the database holds only a reference
with a masked preview, so keys never end up in database backups or snapshots. Elsewhere, or
with HARNESS_KEYCHAIN=0, the key stays in the database.

Uses Apple's `security` tool. The key is handed over on standard input, never as an argument,
because arguments are visible to every program on the Mac.
"""

from __future__ import annotations

import logging
import os
import shutil
import subprocess
import sys

import aiosqlite

logger = logging.getLogger(__name__)

SERVICE = "Educat model key"
_REF = "keychain:"
_TIMEOUT_S = 15
_cache: dict[str, str] = {}


class KeychainError(Exception):
    """The Keychain could not save or return a key."""


def uses_keychain() -> bool:
    return (
        sys.platform == "darwin"
        and os.environ.get("HARNESS_KEYCHAIN", "1") != "0"
        and shutil.which("security") is not None
    )


def mask_key(key: str) -> str:
    if len(key) <= 8:
        return "•" * max(4, len(key))
    return f"{key[:3]}••••{key[-4:]}"


def is_reference(stored: str) -> bool:
    return stored.startswith(_REF)


def preview(stored: str) -> str:
    """The masked form of a stored value, without reading the Keychain."""
    return stored[len(_REF):] if is_reference(stored) else mask_key(stored)


def _run(args: list[str], stdin: str | None = None) -> subprocess.CompletedProcess[str]:
    try:
        return subprocess.run(
            ["security", *args], input=stdin, capture_output=True, text=True, timeout=_TIMEOUT_S
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise KeychainError("The Mac's Keychain didn't answer.") from exc


def _read(account: str) -> str:
    result = _run(["find-generic-password", "-a", account, "-s", SERVICE, "-w"])
    if result.returncode != 0:
        raise KeychainError(
            "This model's API key couldn't be read from the Keychain. Add the key again in Settings."
        )
    return result.stdout.rstrip("\n")


def store(account: str, key: str) -> str:
    """Save a key and return what belongs in the database for it."""
    key = key.strip()
    if not key:
        forget(account)
        return ""
    if not uses_keychain():
        return key
    if not key.isascii() or not key.isprintable():
        raise KeychainError("That API key has characters in it that keys don't use. Copy it again.")
    # "security -i" reads commands from standard input; -X takes the key as hex, so nothing in
    # it can be mistaken for part of the command. `account` is always an ID we generated.
    command = f'add-generic-password -U -a "{account}" -s "{SERVICE}" -X {key.encode().hex()}\n'
    _run(["-i"], stdin=command)
    _cache.pop(account, None)
    # -i doesn't report failures through its exit code, so check by reading the key back
    if _read(account) != key:
        raise KeychainError("The Mac's Keychain didn't save that API key.")
    _cache[account] = key
    return _REF + mask_key(key)


def reveal(account: str, stored: str) -> str:
    """The real key for a stored value."""
    if not is_reference(stored):
        return stored
    if account not in _cache:
        _cache[account] = _read(account)
    return _cache[account]


def forget(account: str) -> None:
    _cache.pop(account, None)
    if not uses_keychain():
        return
    try:
        _run(["delete-generic-password", "-a", account, "-s", SERVICE])
    except KeychainError:
        logger.warning("Could not remove a deleted model's key from the Keychain.")


async def move_keys_out_of_database(db: aiosqlite.Connection) -> int:
    """Move keys saved by older versions. A key leaves the database only once it has been
    read back from the Keychain."""
    if not uses_keychain():
        return 0
    cur = await db.execute("SELECT id, api_key FROM model_endpoints WHERE api_key != ''")
    old = [(str(r["id"]), str(r["api_key"])) for r in await cur.fetchall()]
    old = [(endpoint_id, key) for endpoint_id, key in old if not is_reference(key)]
    if not old:
        return 0
    # Overwrite the old text in the file instead of only marking the space as free
    await db.execute("PRAGMA secure_delete = ON")
    moved = 0
    for endpoint_id, key in old:
        try:
            reference = store(endpoint_id, key)
        except KeychainError as exc:
            logger.warning("An API key stays in the database for now: %s", exc)
            continue
        await db.execute(
            "UPDATE model_endpoints SET api_key = ? WHERE id = ? AND api_key = ?",
            (reference, endpoint_id, key),
        )
        moved += 1
    await db.commit()
    await db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    return moved
