"""Phase 3 (1.1): images pasted into the tutor chat.

Flow: the UI uploads an image (base64 JSON, no multipart dependency) and gets an id back,
then sends that id with the next tutor message. The turn loads the image, passes it to a
vision-capable provider, and links the attachment to the stored user message.
"""

from __future__ import annotations

import base64
import binascii
import shutil
from pathlib import Path
from typing import Any, Iterable, Mapping, Sequence

import aiosqlite
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import FileResponse

from app.config import get_data_dir
from app.db.database import get_db
from app.db.helpers import new_id, utc_now_iso
from app.models.schemas import (
    MAX_ATTACHMENTS_PER_MESSAGE,
    AttachmentCreate,
    AttachmentOut,
)

router = APIRouter(tags=["attachments"])

MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024

# mime -> (file extension, magic-byte check)
_ALLOWED_IMAGE_TYPES: dict[str, tuple[str, Any]] = {
    "image/png": ("png", lambda b: b.startswith(b"\x89PNG\r\n\x1a\n")),
    "image/jpeg": ("jpg", lambda b: b.startswith(b"\xff\xd8\xff")),
    "image/gif": ("gif", lambda b: b.startswith((b"GIF87a", b"GIF89a"))),
    "image/webp": ("webp", lambda b: len(b) >= 12 and b[:4] == b"RIFF" and b[8:12] == b"WEBP"),
}


def attachments_root() -> Path:
    path = get_data_dir() / "attachments"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _attachment_path(row: Mapping[str, Any]) -> Path:
    ext = _ALLOWED_IMAGE_TYPES.get(str(row["mime"]), ("bin", None))[0]
    return attachments_root() / str(row["session_id"]) / f"{row['id']}.{ext}"


def row_to_attachment(row: Mapping[str, Any]) -> AttachmentOut:
    return AttachmentOut(
        id=str(row["id"]),
        session_id=str(row["session_id"]),
        message_id=str(row["message_id"]) if row["message_id"] else None,
        mime=str(row["mime"]),
        file_name=str(row["file_name"]),
        size_bytes=int(row["size_bytes"]),
        url=f"/api/attachments/{row['id']}",
        created_at=str(row["created_at"]),
    )


async def attachments_by_message(
    db: aiosqlite.Connection, message_ids: Iterable[str]
) -> dict[str, list[dict[str, Any]]]:
    """Return {message_id: [attachment dict, ...]} for the given messages."""
    ids = [m for m in message_ids if m]
    if not ids:
        return {}
    placeholders = ",".join("?" for _ in ids)
    cur = await db.execute(
        f"SELECT * FROM message_attachments WHERE message_id IN ({placeholders}) "
        "ORDER BY created_at ASC",
        ids,
    )
    grouped: dict[str, list[dict[str, Any]]] = {}
    for row in await cur.fetchall():
        grouped.setdefault(str(row["message_id"]), []).append(
            row_to_attachment(row).model_dump()
        )
    return grouped


async def with_attachments(
    db: aiosqlite.Connection, messages: Sequence[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Return copies of message dicts with an `attachments` list filled in."""
    grouped = await attachments_by_message(db, (str(m["id"]) for m in messages))
    return [{**m, "attachments": grouped.get(str(m["id"]), [])} for m in messages]


async def load_turn_images(
    db: aiosqlite.Connection, session_id: str, attachment_ids: Sequence[str]
) -> list[dict[str, str]]:
    """Load unsent attachments for this session as base64 images for a TurnContext.

    Raises HTTPException(400/404) for unknown, foreign, already-sent or missing files.
    """
    ids = [str(a).strip() for a in attachment_ids if str(a).strip()]
    if not ids:
        return []
    if len(ids) > MAX_ATTACHMENTS_PER_MESSAGE:
        raise HTTPException(
            status_code=400,
            detail=f"At most {MAX_ATTACHMENTS_PER_MESSAGE} images per message.",
        )
    images: list[dict[str, str]] = []
    for attachment_id in dict.fromkeys(ids):  # dedupe, keep order
        cur = await db.execute(
            "SELECT * FROM message_attachments WHERE id = ? AND session_id = ?",
            (attachment_id, session_id),
        )
        row = await cur.fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Attachment not found in this session.")
        if row["message_id"]:
            raise HTTPException(status_code=400, detail="Attachment was already sent.")
        path = _attachment_path(row)
        if not path.is_file():
            raise HTTPException(status_code=404, detail="Attachment file is missing on disk.")
        images.append(
            {
                "id": str(row["id"]),
                "mime": str(row["mime"]),
                "file_name": str(row["file_name"]),
                "data_base64": base64.b64encode(path.read_bytes()).decode("ascii"),
            }
        )
    return images


async def claim_attachments(
    db: aiosqlite.Connection, attachment_ids: Sequence[str], message_id: str
) -> None:
    for attachment_id in dict.fromkeys(a for a in attachment_ids if a):
        await db.execute(
            "UPDATE message_attachments SET message_id = ? WHERE id = ? AND message_id IS NULL",
            (message_id, attachment_id),
        )


def remove_session_attachment_dirs(session_ids: Iterable[str]) -> None:
    """Delete attachment folders for deleted sessions (path-contained)."""
    root = attachments_root().resolve()
    for session_id in session_ids:
        target = (root / str(session_id)).resolve()
        if target.parent == root and target.is_dir():
            shutil.rmtree(target, ignore_errors=True)


@router.post(
    "/api/sessions/{session_id}/attachments",
    response_model=AttachmentOut,
    status_code=status.HTTP_201_CREATED,
)
async def upload_attachment(
    session_id: str,
    payload: AttachmentCreate,
    db: aiosqlite.Connection = Depends(get_db),
) -> AttachmentOut:
    s_cur = await db.execute("SELECT 1 FROM sessions WHERE id = ?", (session_id,))
    if await s_cur.fetchone() is None:
        raise HTTPException(status_code=404, detail="Session not found.")

    mime = payload.mime.strip().lower()
    if mime == "image/jpg":
        mime = "image/jpeg"
    if mime not in _ALLOWED_IMAGE_TYPES:
        raise HTTPException(
            status_code=415,
            detail="Only PNG, JPEG, GIF and WebP images are supported.",
        )

    raw_b64 = payload.data_base64.strip()
    if raw_b64.startswith("data:") and "," in raw_b64:
        raw_b64 = raw_b64.split(",", 1)[1]
    # Reject obviously oversized payloads before decoding.
    if len(raw_b64) > (MAX_ATTACHMENT_BYTES * 4) // 3 + 8:
        raise HTTPException(status_code=413, detail="Image is larger than 8 MB.")
    try:
        data = base64.b64decode(raw_b64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(status_code=400, detail="data_base64 is not valid base64.") from exc
    if not data:
        raise HTTPException(status_code=400, detail="Image is empty.")
    if len(data) > MAX_ATTACHMENT_BYTES:
        raise HTTPException(status_code=413, detail="Image is larger than 8 MB.")
    if not _ALLOWED_IMAGE_TYPES[mime][1](data):
        raise HTTPException(status_code=400, detail=f"File content is not a valid {mime} image.")

    attachment_id = new_id()
    now = utc_now_iso()
    file_name = (payload.file_name or "image").strip()[:200] or "image"
    row = {
        "id": attachment_id,
        "session_id": session_id,
        "message_id": None,
        "mime": mime,
        "file_name": file_name,
        "size_bytes": len(data),
        "created_at": now,
    }
    path = _attachment_path(row)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)

    await db.execute(
        """
        INSERT INTO message_attachments (id, session_id, message_id, mime, file_name, size_bytes, created_at)
        VALUES (?, ?, NULL, ?, ?, ?, ?)
        """,
        (attachment_id, session_id, mime, file_name, len(data), now),
    )
    await db.commit()
    return row_to_attachment(row)


@router.get("/api/attachments/{attachment_id}")
async def get_attachment_file(
    attachment_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> FileResponse:
    cur = await db.execute("SELECT * FROM message_attachments WHERE id = ?", (attachment_id,))
    row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Attachment not found.")
    path = _attachment_path(row)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Attachment file is missing on disk.")
    return FileResponse(
        path,
        media_type=str(row["mime"]),
        headers={"Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff"},
    )
