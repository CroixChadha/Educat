from __future__ import annotations

import asyncio
import json
import re
from dataclasses import dataclass, field
from typing import Any, Mapping

from fastapi import WebSocket

from app.db.helpers import utc_now_iso

VALID_HIGHLIGHT_SEVERITIES: set[str] = {"info", "warning", "error", "success", "hint"}
VALID_COMMENT_CATEGORIES: set[str] = {
    "question",
    "feedback",
    "warning",
    "bug",
    "suggestion",
    "info",
    "error",
    "praise",
    "nitpick",
}

_DIRECTIVE_PATTERN = re.compile(
    r"\[\[(?P<kind>HIGHLIGHT|COMMENT|REVEAL):(?P<body>[^\]]+)\]\]",
    flags=re.IGNORECASE,
)


def parse_editor_directives(text: str) -> tuple[str, list[dict[str, Any]]]:
    """Parse inline Monaco editor directives and return `(clean_text, directives)`.

    Supported tags:
      - ``[[HIGHLIGHT:12-16:warning:Reason]]`` or ``[[HIGHLIGHT:12:info:Reason]]``
      - ``[[COMMENT:15:Explanation]]`` or ``[[COMMENT:15:warning:Explanation]]``
      - ``[[REVEAL:14]]``
    """
    if not text:
        return "", []

    directives: list[dict[str, Any]] = []
    spans_to_remove: list[tuple[int, int]] = []

    for match in _DIRECTIVE_PATTERN.finditer(text):
        kind = match.group("kind").upper()
        body = match.group("body").strip()

        if kind == "HIGHLIGHT":
            parsed = _parse_highlight_body(body)
            if parsed is not None:
                directives.append(parsed)
                spans_to_remove.append(match.span())
        elif kind == "COMMENT":
            parsed = _parse_comment_body(body)
            if parsed is not None:
                directives.append(parsed)
                spans_to_remove.append(match.span())
        elif kind == "REVEAL":
            parsed = _parse_reveal_body(body)
            if parsed is not None:
                directives.append(parsed)
                spans_to_remove.append(match.span())

    if not spans_to_remove:
        return text, directives

    # Remove matched spans cleanly
    pieces: list[str] = []
    last_end = 0
    for start, end in spans_to_remove:
        pieces.append(text[last_end:start])
        last_end = end
    pieces.append(text[last_end:])
    stripped = "".join(pieces)

    # Clean up stray horizontal spaces and excessive blank lines left by removed tags
    cleaned_lines: list[str] = []
    for line in stripped.splitlines():
        # Collapse multiple spaces within text only where tags may have sat inline
        # Preserve leading indentation for code blocks while trimming trailing spaces
        leading_len = len(line) - len(line.lstrip(" "))
        leading = line[:leading_len]
        rest = re.sub(r"[ \t]{2,}", " ", line[leading_len:]).rstrip()
        cleaned_lines.append(f"{leading}{rest}" if rest else "")

    cleaned = "\n".join(cleaned_lines)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned).strip()
    return cleaned, directives


def _parse_highlight_body(body: str) -> dict[str, Any] | None:
    parts = body.split(":", 2)
    if not parts:
        return None
    range_match = re.fullmatch(r"(\d+)(?:\s*-\s*(\d+))?", parts[0].strip())
    if not range_match:
        return None
    start_line = max(1, int(range_match.group(1)))
    end_raw = range_match.group(2)
    end_line = max(1, int(end_raw)) if end_raw else start_line
    if end_line < start_line:
        start_line, end_line = end_line, start_line

    severity = "info"
    label = ""
    if len(parts) == 2:
        token = parts[1].strip()
        if token.lower() in VALID_HIGHLIGHT_SEVERITIES:
            severity = token.lower()
        else:
            label = token
    elif len(parts) >= 3:
        sev_candidate = parts[1].strip().lower()
        if sev_candidate in VALID_HIGHLIGHT_SEVERITIES:
            severity = sev_candidate
            label = parts[2].strip()
        else:
            severity = "info"
            label = f"{parts[1].strip()}:{parts[2].strip()}".strip()

    return {
        "type": "editor.highlight_range",
        "start_line": start_line,
        "end_line": end_line,
        "severity": severity,
        "label": label,
    }


def _parse_comment_body(body: str) -> dict[str, Any] | None:
    first_sep = body.find(":")
    if first_sep == -1:
        return None
    line_part = body[:first_sep].strip()
    if not line_part.isdigit():
        return None
    line = max(1, int(line_part))
    rest = body[first_sep + 1 :].strip()
    if not rest:
        return None

    category = "feedback"
    comment_text = rest
    second_sep = rest.find(":")
    if second_sep != -1:
        candidate = rest[:second_sep].strip().lower()
        after = rest[second_sep + 1 :].strip()
        if candidate in VALID_COMMENT_CATEGORIES and after:
            category = candidate
            comment_text = after

    return {
        "type": "comment",
        "line": line,
        "category": category,
        "body": comment_text,
    }


def _parse_reveal_body(body: str) -> dict[str, Any] | None:
    token = body.strip()
    if not token.isdigit():
        return None
    return {
        "type": "editor.reveal_line",
        "line": max(1, int(token)),
    }


@dataclass
class EditorContextSnapshot:
    context_id: str
    file_path: str = ""
    language: str = "python"
    cursor_line: int = 1
    selection: dict[str, Any] | None = None
    visible_range: dict[str, Any] | None = None
    active_comment_ids: list[str] = field(default_factory=list)
    updated_at: str = field(default_factory=utc_now_iso)

    def to_dict(self) -> dict[str, Any]:
        return {
            "context_id": self.context_id,
            "file_path": self.file_path,
            "language": self.language,
            "cursor_line": self.cursor_line,
            "selection": self.selection,
            "visible_range": self.visible_range,
            "active_comment_ids": list(self.active_comment_ids),
            "updated_at": self.updated_at,
        }


def _normalize_line_range(raw: Any) -> dict[str, Any] | None:
    if raw is None:
        return None
    if isinstance(raw, Mapping):
        start = raw.get("start_line", raw.get("startLine"))
        end = raw.get("end_line", raw.get("endLine"))
        result: dict[str, Any] = {}
        if start is not None:
            result["start_line"] = max(1, int(start))
        if end is not None:
            result["end_line"] = max(1, int(end))
        elif "start_line" in result:
            result["end_line"] = result["start_line"]
        text = raw.get("text")
        if text is not None:
            result["text"] = str(text)
        return result or None
    if isinstance(raw, (list, tuple)) and len(raw) >= 2:
        return {
            "start_line": max(1, int(raw[0])),
            "end_line": max(1, int(raw[1])),
        }
    return None


class LiveEditorContextStore:
    """In-memory async-safe live Monaco editor state and WebSocket broadcaster."""

    def __init__(self) -> None:
        self._contexts: dict[str, EditorContextSnapshot] = {}
        self._clients: dict[str, set[WebSocket]] = {}
        self._lock = asyncio.Lock()

    async def connect(self, context_id: str, ws: WebSocket) -> None:
        await ws.accept()
        async with self._lock:
            self._clients.setdefault(context_id, set()).add(ws)

    async def disconnect(self, context_id: str, ws: WebSocket) -> None:
        async with self._lock:
            clients = self._clients.get(context_id)
            if clients is not None:
                clients.discard(ws)
                if not clients:
                    self._clients.pop(context_id, None)

    async def update_context(
        self, context_id: str, payload: Mapping[str, Any]
    ) -> EditorContextSnapshot:
        async with self._lock:
            existing = self._contexts.get(context_id)
            file_path = str(
                payload.get("file_path")
                or payload.get("filePath")
                or (existing.file_path if existing else "")
            )
            language = str(
                payload.get("language")
                or (existing.language if existing else "python")
            )
            raw_cursor = payload.get("cursor_line", payload.get("cursorLine"))
            cursor_line = (
                max(1, int(raw_cursor))
                if raw_cursor is not None
                else (existing.cursor_line if existing else 1)
            )

            if "selection" in payload:
                selection = _normalize_line_range(payload.get("selection"))
            else:
                selection = existing.selection if existing else None

            if "visible_range" in payload or "visibleRange" in payload:
                raw_vis = payload.get("visible_range", payload.get("visibleRange"))
                visible_range = _normalize_line_range(raw_vis)
            else:
                visible_range = existing.visible_range if existing else None

            if "active_comment_ids" in payload or "activeCommentIds" in payload:
                raw_ids = payload.get(
                    "active_comment_ids", payload.get("activeCommentIds")
                )
                active_comment_ids = (
                    [str(cid) for cid in raw_ids] if isinstance(raw_ids, list) else []
                )
            else:
                active_comment_ids = (
                    list(existing.active_comment_ids) if existing else []
                )

            snapshot = EditorContextSnapshot(
                context_id=context_id,
                file_path=file_path,
                language=language,
                cursor_line=cursor_line,
                selection=selection,
                visible_range=visible_range,
                active_comment_ids=active_comment_ids,
                updated_at=utc_now_iso(),
            )
            self._contexts[context_id] = snapshot
            return snapshot

    def get_context(self, context_id: str) -> EditorContextSnapshot | None:
        return self._contexts.get(context_id)

    def clear_context(self, context_id: str) -> None:
        self._contexts.pop(context_id, None)

    def format_for_prompt(self, context_id: str) -> str:
        snapshot = self._contexts.get(context_id)
        if snapshot is None:
            return ""

        lines = [
            "=== LIVE EDITOR CONTEXT ===",
            f"Context ID: {snapshot.context_id}",
            f"Active File: {snapshot.file_path or '(untitled)'} (language: {snapshot.language})",
            f"Cursor Line: {snapshot.cursor_line}",
        ]
        if snapshot.selection:
            s_start = snapshot.selection.get("start_line", snapshot.cursor_line)
            s_end = snapshot.selection.get("end_line", s_start)
            lines.append(f"Selection: lines {s_start}-{s_end}")
            sel_text = snapshot.selection.get("text")
            if sel_text:
                lines.append(f"Selected Code:\n```{snapshot.language}\n{str(sel_text)[:1200]}\n```")
        if snapshot.visible_range:
            v_start = snapshot.visible_range.get("start_line")
            v_end = snapshot.visible_range.get("end_line")
            if v_start is not None and v_end is not None:
                lines.append(f"Visible Range: lines {v_start}-{v_end}")
        if snapshot.active_comment_ids:
            lines.append(
                f"Active Inline Comment IDs: {', '.join(snapshot.active_comment_ids[:10])}"
            )
        lines.append(
            "Inline Editor Directives (optional, stripped before displaying chat):\n"
            "  [[HIGHLIGHT:<start>-<end>:<severity>:<reason>]] (severity: info|warning|error|success)\n"
            "  [[COMMENT:<line>:<category>:<explanation>]]\n"
            "  [[REVEAL:<line>]]"
        )
        lines.append("=== END LIVE EDITOR CONTEXT ===")
        return "\n".join(lines)

    async def broadcast(self, context_id: str, event: dict[str, Any]) -> None:
        async with self._lock:
            clients = list(self._clients.get(context_id, ()))
        if not clients:
            return
        payload = json.dumps(event)
        dead: list[WebSocket] = []
        for ws in clients:
            try:
                await ws.send_text(payload)
            except Exception:
                dead.append(ws)
        if dead:
            async with self._lock:
                group = self._clients.get(context_id)
                if group is not None:
                    for ws in dead:
                        group.discard(ws)
                    if not group:
                        self._clients.pop(context_id, None)

    async def push_highlight(
        self,
        context_id: str,
        start_line: int,
        end_line: int,
        severity: str = "info",
        label: str = "",
        file_path: str | None = None,
    ) -> None:
        snapshot = self._contexts.get(context_id)
        resolved_path = file_path if file_path is not None else (snapshot.file_path if snapshot else "")
        s_line = max(1, int(start_line))
        e_line = max(s_line, int(end_line))
        sev = severity.lower() if severity and severity.lower() in VALID_HIGHLIGHT_SEVERITIES else "info"
        await self.broadcast(
            context_id,
            {
                "type": "editor.highlight_range",
                "context_id": context_id,
                "file_path": resolved_path,
                "start_line": s_line,
                "end_line": e_line,
                "severity": sev,
                "label": label,
            },
        )

    async def push_inline_comment(
        self, context_id: str, comment_dict: dict[str, Any]
    ) -> None:
        await self.broadcast(
            context_id,
            {
                "type": "editor.add_inline_comment",
                "context_id": context_id,
                "comment": comment_dict,
            },
        )

    async def push_reveal_line(
        self,
        context_id: str,
        line: int,
        file_path: str | None = None,
    ) -> None:
        snapshot = self._contexts.get(context_id)
        resolved_path = file_path if file_path is not None else (snapshot.file_path if snapshot else "")
        await self.broadcast(
            context_id,
            {
                "type": "editor.reveal_line",
                "context_id": context_id,
                "file_path": resolved_path,
                "line": max(1, int(line)),
            },
        )

    async def clear_highlights(self, context_id: str) -> None:
        await self.broadcast(
            context_id,
            {
                "type": "editor.clear_highlights",
                "context_id": context_id,
            },
        )


live_editor_store = LiveEditorContextStore()
