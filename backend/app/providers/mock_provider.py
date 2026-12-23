from __future__ import annotations

import asyncio
import json
import re
from typing import AsyncIterator

from app.engine.pedagogy import build_fallback_roadmap
from app.providers.base import AgentProvider, StreamEvent, TurnContext


class MockProvider(AgentProvider):
    id = "mock"
    name = "Mock Deterministic Tutor (Offline)"
    binary = None
    notes = "Built-in offline deterministic simulator for testing and zero-dependency study."
    supports_vision = True  # deterministic offline image acknowledgement (Phase 3, 1.1)

    def resolved_path(self) -> str | None:
        return "builtin://mock"

    def is_available(self) -> bool:
        return True

    def _extract_field(self, text: str, prefix: str, default: str = "") -> str:
        match = re.search(rf"^{re.escape(prefix)}\s*(.+)$", text, flags=re.MULTILINE)
        return match.group(1).strip() if match else default

    def _build_roadmap_response(self, ctx: TurnContext) -> str:
        topic_title = str(
            ctx.metadata.get("topic_title")
            or self._extract_field(ctx.prompt, "Topic Title:", "Technical Topic")
        )
        topic_goal = str(
            ctx.metadata.get("topic_goal")
            or self._extract_field(ctx.prompt, "Learner Goal:", f"Master {topic_title}")
        )
        roadmap = build_fallback_roadmap(topic_title, topic_goal)
        return json.dumps(roadmap, indent=2)

    def _build_hint_response(self, ctx: TurnContext) -> str:
        level = int(ctx.hint_level or ctx.metadata.get("hint_level") or 1)
        concept_title = str(
            ctx.metadata.get("concept_title")
            or self._extract_field(ctx.prompt, "Concept:", "this concept")
        )
        exercise_title = str(
            ctx.metadata.get("exercise_title")
            or self._extract_field(ctx.prompt, "Exercise:", "the lab")
        )
        language = str(
            ctx.metadata.get("language")
            or self._extract_field(ctx.prompt, "Language:", "python")
        )

        if level == 1:
            return (
                f"**Level 1 — Conceptual Nudge ({concept_title})**\n\n"
                f"Focus on the core invariant of **{exercise_title}**: separate input normalization "
                "from deduplication or aggregation so each transformation preserves predictable ordering "
                "and handles empty or degenerate inputs cleanly. Before touching syntax, state in one "
                "sentence what must remain true after every single item is processed."
            )
        if level == 2:
            return (
                f"**Level 2 — Structural Decomposition ({concept_title})**\n\n"
                "Break your solution into 4 clear stages (no code needed yet):\n"
                "1. **Guard & Normalize:** Handle empty input and clean whitespace/casing consistently.\n"
                "2. **Track Seen State:** Maintain a fast lookup structure so duplicates are skipped without breaking order.\n"
                "3. **Transform & Collect:** Build the output structure deterministically from valid entries.\n"
                "4. **Verify Boundaries:** Double-check blank strings, single-element inputs, and repeated entries."
            )
        if level == 3:
            has_not_impl = "NotImplementedError" in ctx.prompt
            diag = (
                "Your starter function currently raises `NotImplementedError` (or returns an incomplete placeholder), "
                "which causes the unit tests to fail before asserting output invariants."
                if has_not_impl
                else "Compare your current return value against the failing assertion in the test output—pay special "
                "attention to whitespace trimming, lowercase normalization, and preserving first-seen order."
            )
            return (
                f"**Level 3 — Targeted Diagnostic ({exercise_title})**\n\n"
                f"{diag}\n\n"
                "Check two edge cases specifically:\n"
                "- Inputs containing only whitespace should be ignored rather than added to the result.\n"
                "- Duplicate items differing only in case or surrounding spaces should collapse to a single normalized entry."
            )
        # Level 4
        if language in ("javascript", "typescript"):
            skeleton = (
                "```js\n"
                "export function solveConceptTask(items) {\n"
                "  const seen = new Set();\n"
                "  const result = [];\n"
                "  for (const raw of items) {\n"
                "    const cleaned = String(raw).trim().toLowerCase();\n"
                "    // TODO: skip empty strings and already-seen values, then push to result\n"
                "  }\n"
                "  return result;\n"
                "}\n"
                "```"
            )
        else:
            skeleton = (
                "```python\n"
                "def solve_concept_task(items: list[str]) -> list[str]:\n"
                "    seen: set[str] = set()\n"
                "    result: list[str] = []\n"
                "    for raw in items:\n"
                "        cleaned = raw.strip().lower()\n"
                "        # TODO: skip empty strings and items already in `seen`,\n"
                "        # then record `cleaned` in both `seen` and `result`.\n"
                "    return result\n"
                "```"
            )
        return (
            f"**Level 4 — Guided Walkthrough ({exercise_title})**\n\n"
            "Walking through why this structure works:\n"
            "- Normalizing each entry first guarantees `" "`, `' Alpha '`, and `'alpha'` map to the same canonical key.\n"
            "- Pairing a `set` (O(1) membership) with a `list` (insertion order) avoids the O(n^2) cost of scanning the result list.\n\n"
            f"Partial skeleton to finish and test:\n{skeleton}\n\n"
            "Fill in the two guard lines and run the test suite to verify every assertion passes."
        )

    def _build_inline_comment_response(self, ctx: TurnContext) -> str:
        file_path = str(
            ctx.metadata.get("file_path")
            or self._extract_field(ctx.prompt, "File:", "solution.py")
        )
        start_line = max(1, int(ctx.metadata.get("start_line") or 1))
        end_line = max(start_line, int(ctx.metadata.get("end_line") or start_line))
        code_snippet = str(ctx.metadata.get("code_snippet") or "").strip()
        question = self._extract_field(
            ctx.prompt, "Learner Question:", ctx.prompt.strip()[:160]
        )
        line_spec = f"{start_line}" if start_line == end_line else f"{start_line}-{end_line}"
        snippet_note = (
            f" Looking closely at your highlighted snippet (`{code_snippet.splitlines()[0][:80]}`), "
            if code_snippet
            else " "
        )
        return (
            f"**Inline Review Feedback (`{file_path}` L{line_spec})**\n\n"
            f"Good question (`\"{question[:140]}\"`).{snippet_note}"
            "verify the data invariant entering and leaving this block:\n"
            "- Check how empty, `None`, or duplicate boundary inputs flow through these lines.\n"
            "- Ensure mutations or side effects are scoped tightly so callers observe deterministic state.\n\n"
            f"[[HIGHLIGHT:{line_spec}:warning:Check boundary conditions and invariants on L{line_spec}]]\n"
            f"[[REVEAL:{start_line}]]"
        )

    def _resolve_live_editor_target(self, ctx: TurnContext) -> tuple[str, int, int] | None:
        has_live_ctx = (
            "=== LIVE EDITOR CONTEXT ===" in ctx.system_prompt
            or bool(ctx.metadata.get("editor_context_id"))
        )
        if not has_live_ctx:
            return None

        file_path = str(ctx.metadata.get("editor_file_path") or "").strip()
        if not file_path:
            file_match = re.search(
                r"^Active File:\s*([^\s(]+)", ctx.system_prompt, flags=re.MULTILINE
            )
            file_path = file_match.group(1).strip() if file_match else "solution.py"

        start_line: int | None = None
        end_line: int | None = None
        sel = ctx.metadata.get("editor_selection")
        if isinstance(sel, dict) and sel.get("start_line") is not None:
            start_line = max(1, int(sel["start_line"]))
            end_line = max(start_line, int(sel.get("end_line") or start_line))

        if start_line is None:
            sel_match = re.search(
                r"^Selection:\s*lines\s+(\d+)-(\d+)", ctx.system_prompt, flags=re.MULTILINE
            )
            if sel_match:
                start_line = max(1, int(sel_match.group(1)))
                end_line = max(start_line, int(sel_match.group(2)))

        if start_line is None:
            raw_cursor = ctx.metadata.get("editor_cursor_line")
            if raw_cursor is not None:
                start_line = max(1, int(raw_cursor))
                end_line = start_line
            else:
                cur_match = re.search(
                    r"^Cursor Line:\s*(\d+)", ctx.system_prompt, flags=re.MULTILINE
                )
                start_line = max(1, int(cur_match.group(1))) if cur_match else 1
                end_line = start_line

        assert end_line is not None
        return file_path, start_line, end_line

    def _build_live_editor_suffix(self, ctx: TurnContext) -> str:
        target = self._resolve_live_editor_target(ctx)
        if target is None:
            return ""
        file_path, start_line, end_line = target
        line_spec = f"{start_line}" if start_line == end_line else f"{start_line}-{end_line}"
        return (
            f"\n\n**Live Editor Focus (`{file_path}` L{line_spec}):** "
            "I highlighted your active lines so you can trace the state transition right where your cursor is.\n"
            f"[[HIGHLIGHT:{line_spec}:info:Active focus region in {file_path}]]\n"
            f"[[REVEAL:{start_line}]]\n"
            f"[[COMMENT:{start_line}:feedback:Verify the invariant and edge-case handling on line {start_line}.]]"
        )

    def _build_voice_tutor_response(self, ctx: TurnContext) -> str:
        mode = (ctx.mode or "explain").lower()
        topic = self._extract_field(ctx.system_prompt, "Topic:", "this topic")
        concept = self._extract_field(ctx.system_prompt, "Active Concept:", topic)
        handoff_detected = "SESSION HANDOFF BRIEF" in ctx.system_prompt
        handoff_prefix = (
            "I picked up your session context seamlessly. " if handoff_detected else ""
        )

        target = self._resolve_live_editor_target(ctx)
        editor_clause = ""
        if target is not None:
            file_path, start_line, end_line = target
            line_spec = f"{start_line}" if start_line == end_line else f"{start_line}-{end_line}"
            line_spoken = f"line {start_line}" if start_line == end_line else f"lines {start_line} to {end_line}"
            editor_clause = (
                f" [[HIGHLIGHT:{line_spec}:info:Active focus region in {file_path}]]"
                f"[[REVEAL:{start_line}]]"
                f" Look at {line_spoken} in {file_path}, which I just highlighted for you."
            )

        if mode == "socratic":
            return (
                f"{handoff_prefix}Great question on {concept}. "
                "Before changing anything, what invariant must hold right before and after this step runs?"
                f"{editor_clause} "
                "Try tracing a tiny two-element edge case out loud."
            )

        if mode == "feynman":
            return (
                f"{handoff_prefix}Your high-level intuition for {concept} is on the right track. "
                "Tighten the causal link by explaining why that step prevents subtle boundary bugs."
                f"{editor_clause} "
                "What breaks first if you skip that guard?"
            )

        if mode == "lab_coach":
            return (
                f"{handoff_prefix}Let's debug {concept} together step by step. "
                "Isolate the exact transition where your actual state diverges from the failing assertion."
                f"{editor_clause} "
                "Run the first failing test and tell me what input produced the mismatch."
            )

        return (
            f"{handoff_prefix}Think of {concept} in {topic} as a clean contract between input normalization and state tracking. "
            "Keeping those two steps separate lets you verify edge cases like empty or duplicate inputs in linear time."
            f"{editor_clause} "
            "How would your logic behave if the input arrived empty or reversed?"
        )

    def _build_tutor_response(self, ctx: TurnContext) -> str:
        mode = (ctx.mode or "explain").lower()
        topic = self._extract_field(ctx.system_prompt, "Topic:", "this topic")
        concept = self._extract_field(ctx.system_prompt, "Active Concept:", topic)
        handoff_detected = "SESSION HANDOFF BRIEF" in ctx.system_prompt
        handoff_note = ""
        if handoff_detected:
            switch_line = self._extract_field(
                ctx.system_prompt, "Provider Switch:", "previous provider -> mock"
            )
            handoff_note = (
                f"*[Handoff received ({switch_line}) — continuing seamlessly from your prior progress.]*\n\n"
            )

        learner_excerpt = " ".join(ctx.prompt.strip().split())
        if len(learner_excerpt) > 140:
            learner_excerpt = learner_excerpt[:140] + "..."

        editor_suffix = self._build_live_editor_suffix(ctx)

        if mode == "socratic":
            return (
                f"{handoff_note}"
                f"You're asking the right kind of question about **{concept}** (`\"{learner_excerpt}\"`). "
                "Your intuition touches an important boundary, but there is a subtle tension when inputs "
                "scale or hit edge cases.\n\n"
                "Before we jump to a conclusion, think through two guiding questions:\n"
                "1. What invariant MUST remain true both before and after this operation runs?\n"
                "2. What is the smallest counterexample or edge case that would break a naive approach?"
                f"{editor_suffix}"
            )

        if mode == "feynman":
            return (
                f"{handoff_note}"
                f"Thanks for teaching back **{concept}**! Your high-level framing is headed in the right direction, "
                "and you captured the main intuition clearly.\n\n"
                f"**Causal Gap to Tighten:** In your explanation (`\"{learner_excerpt}\"`), you skipped *why* the mechanism "
                "guarantees correctness rather than just *what* it produces. Imagine explaining that step to a "
                "junior engineer without using any buzzwords:\n"
                "- What concrete failure happens if you omit that step?\n"
                "- How would you verify the mechanism with a 3-line mental trace?"
                f"{editor_suffix}"
            )

        if mode == "lab_coach":
            return (
                f"{handoff_note}"
                f"**Lab Coach (Read-Only Pair Session — {concept})**\n\n"
                "I won't edit your files or paste a drop-in solution, so let's debug like engineers:\n"
                f"- **Observed question:** \"{learner_excerpt}\"\n"
                "- **Hypothesis to test:** Isolate the exact line where your expected state diverges from the "
                "test assertion (check empty inputs, normalization, and ordering).\n"
                "- **Next micro-experiment:** Run the test suite, pick the *first* failing test only, and tell me "
                "what input it passed and what your function returned."
                f"{editor_suffix}"
            )

        # Default: explain mode
        return (
            f"{handoff_note}"
            f"### Mental Model — {concept}\n"
            f"Think of **{concept}** within **{topic}** as a contract between inputs, invariants, and observable state: "
            "each layer should have one clear responsibility so changes stay local and testable.\n\n"
            "**Minimal Concrete Example:**\n"
            "Suppose you process a small sequence of inputs `[A, B, A]`. Separating *normalization* from *state tracking* "
            "lets you reason about correctness in O(n) time without hidden side effects.\n\n"
            "**Common Pitfall:** Conflating the happy-path example with boundary inputs (empty collections, duplicates, or "
            "unexpected ordering), which silently breaks downstream callers.\n\n"
            "**Check for Understanding:** In your own words, what invariant in this concept would break first if input "
            "ordering were reversed?"
            f"{editor_suffix}"
        )

    def _build_image_preamble(self, ctx: TurnContext) -> str:
        count = len(ctx.images)
        lines = [f"**I received {count} image{'s' if count != 1 else ''}** (mock tutor, offline):"]
        for idx, image in enumerate(ctx.images, start=1):
            size_kb = max(1, round(len(str(image.get("data_base64") or "")) * 3 / 4 / 1024))
            name = image.get("file_name") or f"image-{idx}"
            lines.append(f"- {name} ({image.get('mime', 'image')}, ~{size_kb} KB)")
        lines.append(
            "The mock tutor cannot see pixels. Switch to a vision model (for example "
            "Nemotron 3.5 Super VL) for a real reading of the image.\n\n"
        )
        return "\n".join(lines) + "\n"

    async def stream_turn(self, ctx: TurnContext) -> AsyncIterator[StreamEvent]:
        yield StreamEvent(type="status", detail="Mock tutor preparing response...")

        task = ctx.metadata.get("task")
        if task == "roadmap" or "Respond with strict JSON only." in ctx.prompt:
            full_text = self._build_roadmap_response(ctx)
        elif task == "inline_comment":
            full_text = self._build_inline_comment_response(ctx)
        elif task == "hint" or ctx.hint_level is not None:
            full_text = self._build_hint_response(ctx)
        elif ctx.metadata.get("voice_mode") or "=== SPOKEN COACHING MODE ===" in ctx.system_prompt:
            full_text = self._build_voice_tutor_response(ctx)
        else:
            full_text = self._build_tutor_response(ctx)

        if ctx.images:
            full_text = self._build_image_preamble(ctx) + full_text

        # Stream cleanly in deterministic chunks
        chunk_size = 48
        for i in range(0, len(full_text), chunk_size):
            yield StreamEvent(type="delta", content=full_text[i : i + chunk_size])
            await asyncio.sleep(0)

        yield StreamEvent(type="complete")
