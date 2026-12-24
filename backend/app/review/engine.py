from __future__ import annotations

import copy
import json
import re
from typing import Any, Mapping, Sequence

from fastapi import HTTPException

from app.db.helpers import new_id
from app.models.schemas import (
    ReviewAxis,
    ReviewQuestion,
    ReviewQuestionResult,
    ReviewRecommendation,
    ReviewRubricItem,
    ReviewRubricResult,
)
from app.providers.base import ProviderError, TurnContext
from app.providers.registry import get_provider
from app.review.bank import CHALLENGE_BANK

AXES: tuple[ReviewAxis, ...] = (
    "tracing",
    "bug_spotting",
    "edge_cases",
    "performance_design",
    "clarity_security",
)

SUPPORTED_LANGUAGES: tuple[str, ...] = (
    "python",
    "typescript",
    "javascript",
    "rust",
    "go",
    "sql",
)

LANGUAGE_ALIASES: dict[str, str] = {
    "py": "python",
    "python3": "python",
    "ts": "typescript",
    "tsx": "typescript",
    "js": "javascript",
    "jsx": "javascript",
    "rs": "rust",
    "golang": "go",
    "postgres": "sql",
    "postgresql": "sql",
    "sqlite": "sql",
}

LANGUAGE_EXTENSIONS: dict[str, str] = {
    "python": "py",
    "typescript": "ts",
    "javascript": "js",
    "rust": "rs",
    "go": "go",
    "sql": "sql",
}

DIFFICULTY_RATINGS: dict[str, int] = {
    "beginner": 950,
    "intermediate": 1150,
    "advanced": 1400,
}

VALID_CATEGORIES: set[str] = {"bug", "edge_case", "performance", "security", "style"}
VALID_SEVERITIES: set[str] = {"info", "warning", "error"}
VALID_QUESTION_TYPES: set[str] = {"multiple_choice", "line_select", "short_answer"}
VALID_MODES: set[str] = {"quiz", "pr_review"}

_STOPWORDS: set[str] = {
    "the", "and", "for", "with", "that", "this", "from", "into", "when", "then",
    "than", "each", "every", "does", "will", "should", "would", "could", "have",
    "has", "had", "are", "was", "were", "been", "being", "not", "but", "can",
    "all", "any", "only", "more", "most", "some", "such", "use", "using", "used",
    "make", "makes", "line", "lines", "code", "instead", "without", "because",
    "before", "after", "over", "under", "about", "there", "their", "they", "them",
    "also", "just", "very", "here", "where", "which", "while", "what", "your",
}

_AXIS_LABELS: dict[str, str] = {
    "tracing": "Execution Tracing",
    "bug_spotting": "Bug Spotting",
    "edge_cases": "Edge Cases & Boundaries",
    "performance_design": "Performance & Design",
    "clarity_security": "Clarity & Security",
}


# --------------------- Normalization & ELO Math ---------------------


def normalize_language(raw: str | None) -> str:
    val = (raw or "python").strip().lower()
    val = LANGUAGE_ALIASES.get(val, val)
    if val not in SUPPORTED_LANGUAGES:
        raise ValueError(
            f"Unsupported language '{raw}'. Supported: {', '.join(SUPPORTED_LANGUAGES)}."
        )
    return val


def normalize_difficulty(raw: str | None) -> str:
    val = (raw or "intermediate").strip().lower()
    if val not in DIFFICULTY_RATINGS:
        raise ValueError(
            f"Unsupported difficulty '{raw}'. Supported: beginner, intermediate, advanced."
        )
    return val


def normalize_mode(raw: str | None) -> str:
    val = (raw or "quiz").strip().lower()
    if val not in VALID_MODES:
        raise ValueError(f"Unsupported mode '{raw}'. Supported: quiz, pr_review.")
    return val


def extension_for_language(language: str) -> str:
    return LANGUAGE_EXTENSIONS.get(language.strip().lower(), "txt")


def tier_for_rating(rating: int) -> str:
    if rating < 1100:
        return "Apprentice Reviewer"
    if rating < 1300:
        return "Junior Reviewer"
    if rating < 1500:
        return "Senior Reviewer"
    if rating < 1700:
        return "Staff Reviewer"
    return "Principal Auditor"


def compute_elo_update(
    current_rating: int,
    difficulty: str,
    overall_score: float,
) -> tuple[int, int, str]:
    difficulty_rating = DIFFICULTY_RATINGS.get(difficulty, 1150)
    expected = 1.0 / (1.0 + 10.0 ** ((difficulty_rating - current_rating) / 400.0))
    actual = max(0.0, min(1.0, float(overall_score) / 100.0))
    delta = int(round(32.0 * (actual - expected)))
    new_rating = max(400, current_rating + delta)
    actual_delta = new_rating - current_rating
    return new_rating, actual_delta, tier_for_rating(new_rating)


def update_axis_score(old_score: float, attempt_score: float) -> float:
    updated = round(float(old_score) * 0.7 + float(attempt_score) * 0.3, 1)
    return max(0.0, min(100.0, updated))


# --------------------- Public Projection Helpers ---------------------


def to_public_rubric(raw_rubric: Sequence[Mapping[str, Any]]) -> list[ReviewRubricItem]:
    items: list[ReviewRubricItem] = []
    for item in raw_rubric:
        items.append(
            ReviewRubricItem(
                id=str(item["id"]),
                start_line=int(item["start_line"]),
                end_line=int(item["end_line"]),
                category=item["category"],
                severity=item["severity"],
                title=str(item["title"]),
                explanation=str(item["explanation"]),
                axis=item["axis"],
                suggested_fix=str(item["suggested_fix"]),
            )
        )
    return items


def to_public_questions(raw_questions: Sequence[Mapping[str, Any]]) -> list[ReviewQuestion]:
    questions: list[ReviewQuestion] = []
    for q in raw_questions:
        questions.append(
            ReviewQuestion(
                id=str(q["id"]),
                axis=q["axis"],
                question_type=q["question_type"],
                prompt=str(q["prompt"]),
                options=[str(o) for o in (q.get("options") or [])],
                rubric_item_id=q.get("rubric_item_id"),
            )
        )
    return questions


# --------------------- Challenge Generation ---------------------


def _extract_json_block(text: str) -> dict[str, Any] | None:
    cleaned = text.strip()
    if not cleaned:
        return None
    fenced = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", cleaned, flags=re.DOTALL)
    candidate = fenced.group(1) if fenced else cleaned
    start = candidate.find("{")
    end = candidate.rfind("}")
    if start == -1 or end <= start:
        return None
    try:
        parsed = json.loads(candidate[start : end + 1])
    except json.JSONDecodeError:
        return None
    return parsed if isinstance(parsed, dict) else None


def _validate_provider_challenge(
    data: dict[str, Any],
    *,
    language: str,
    difficulty: str,
) -> dict[str, Any] | None:
    title = str(data.get("title") or "").strip()
    summary = str(data.get("summary") or "").strip()
    code = str(data.get("code") or "").strip("\n")
    raw_rubric = data.get("rubric")
    raw_questions = data.get("questions")

    if not title or not summary or not code:
        return None
    code_lines = code.splitlines()
    if len(code_lines) < 8 or len(code_lines) > 80:
        return None
    if not isinstance(raw_rubric, list) or len(raw_rubric) < 2:
        return None
    if not isinstance(raw_questions, list) or len(raw_questions) < 3:
        return None

    validated_rubric: list[dict[str, Any]] = []
    rubric_ids: set[str] = set()
    max_line = len(code_lines)
    for idx, item in enumerate(raw_rubric):
        if not isinstance(item, dict):
            return None
        rid = str(item.get("id") or f"r{idx + 1}").strip()
        try:
            s_line = int(item["start_line"])
            e_line = int(item.get("end_line", s_line))
        except Exception:
            return None
        if s_line < 1 or e_line < s_line or e_line > max_line:
            return None
        category = str(item.get("category") or "").strip().lower()
        severity = str(item.get("severity") or "").strip().lower()
        axis = str(item.get("axis") or "").strip().lower()
        if category not in VALID_CATEGORIES or severity not in VALID_SEVERITIES or axis not in AXES:
            return None
        r_title = str(item.get("title") or "").strip()
        explanation = str(item.get("explanation") or "").strip()
        suggested_fix = str(item.get("suggested_fix") or "").strip()
        if not r_title or not explanation or not suggested_fix:
            return None
        rubric_ids.add(rid)
        keywords = [str(k).strip().lower() for k in (item.get("keywords") or []) if str(k).strip()]
        validated_rubric.append(
            {
                "id": rid,
                "start_line": s_line,
                "end_line": e_line,
                "category": category,
                "severity": severity,
                "title": r_title,
                "explanation": explanation,
                "axis": axis,
                "suggested_fix": suggested_fix,
                "keywords": keywords,
            }
        )

    validated_questions: list[dict[str, Any]] = []
    for idx, q in enumerate(raw_questions):
        if not isinstance(q, dict):
            return None
        qid = str(q.get("id") or f"q{idx + 1}").strip()
        axis = str(q.get("axis") or "").strip().lower()
        qtype = str(q.get("question_type") or "").strip().lower()
        prompt = str(q.get("prompt") or "").strip()
        if axis not in AXES or qtype not in VALID_QUESTION_TYPES or not prompt:
            return None
        rubric_ref = q.get("rubric_item_id")
        if rubric_ref is not None and str(rubric_ref) not in rubric_ids:
            rubric_ref = None
        entry: dict[str, Any] = {
            "id": qid,
            "axis": axis,
            "question_type": qtype,
            "prompt": prompt,
            "options": [str(o) for o in (q.get("options") or [])],
            "rubric_item_id": str(rubric_ref) if rubric_ref else None,
            "expected_summary": str(q.get("expected_summary") or "").strip() or prompt,
        }
        if qtype == "multiple_choice":
            if len(entry["options"]) < 2:
                return None
            try:
                c_idx = int(q["correct_option_index"])
            except Exception:
                return None
            if c_idx < 0 or c_idx >= len(entry["options"]):
                return None
            entry["correct_option_index"] = c_idx
        elif qtype == "line_select":
            try:
                ts = int(q["target_start_line"])
                te = int(q.get("target_end_line", ts))
            except Exception:
                return None
            if ts < 1 or te < ts or te > max_line:
                return None
            entry["target_start_line"] = ts
            entry["target_end_line"] = te
        elif qtype == "short_answer":
            kws = [str(k).strip().lower() for k in (q.get("keywords") or []) if str(k).strip()]
            if len(kws) < 2:
                return None
            entry["keywords"] = kws
            entry["min_matches"] = max(1, min(len(kws), int(q.get("min_matches", 2))))
        validated_questions.append(entry)

    return {
        "language": language,
        "difficulty": difficulty,
        "title": title,
        "summary": summary,
        "code": code + "\n",
        "rubric": validated_rubric,
        "questions": validated_questions,
    }


def _select_from_bank(
    *,
    language: str,
    difficulty: str,
    existing_titles: Sequence[str] = (),
) -> dict[str, Any]:
    exact = [
        item
        for item in CHALLENGE_BANK
        if item["language"] == language and item["difficulty"] == difficulty
    ]
    if not exact:
        exact = [item for item in CHALLENGE_BANK if item["language"] == language]
    if not exact:
        exact = list(CHALLENGE_BANK)

    seen_set = set(existing_titles)
    unseen = [item for item in exact if item["title"] not in seen_set]
    if unseen:
        chosen = unseen[0]
    else:
        idx = len(existing_titles) % len(exact)
        chosen = exact[idx]

    return copy.deepcopy(chosen)


async def generate_challenge(
    *,
    language: str,
    difficulty: str,
    mode: str,
    provider_id: str | None = None,
    existing_titles: Sequence[str] = (),
    topic_context: str | None = None,
) -> dict[str, Any]:
    norm_lang = normalize_language(language)
    norm_diff = normalize_difficulty(difficulty)
    norm_mode = normalize_mode(mode)

    requested_provider = (provider_id or "mock").strip().lower()
    if requested_provider != "mock":
        provider = get_provider(requested_provider)
        system_prompt = (
            "You are a senior staff engineer authoring a realistic Code Review Arena challenge. "
            "Return ONLY valid JSON with keys: title, summary, code (15-40 lines), rubric (3-4 items), "
            "questions (5 items covering tracing, bug_spotting, edge_cases, performance_design, clarity_security). "
            "All start_line/end_line numbers MUST be exact 1-based line numbers matching `code`."
        )
        user_prompt = (
            f"Language: {norm_lang}\n"
            f"Difficulty: {norm_diff}\n"
            f"Mode: {norm_mode}\n"
            f"Topic Context: {topic_context or 'General production software engineering'}\n"
            f"Avoid repeating these titles: {', '.join(existing_titles[:10]) or 'None'}\n"
            "Include realistic multi-category defects (bug, edge_case, performance, security/style)."
        )
        ctx = TurnContext(
            prompt=user_prompt,
            system_prompt=system_prompt,
            mode="explain",
            read_only=True,
            metadata={
                "task": "review_challenge",
                "needs_whole_reply": True,
                "language": norm_lang,
                "difficulty": norm_diff,
                "mode": norm_mode,
            },
        )
        try:
            raw_text = await provider.complete_turn(ctx)
            parsed = _extract_json_block(raw_text)
            if parsed is not None:
                validated = _validate_provider_challenge(
                    parsed,
                    language=norm_lang,
                    difficulty=norm_diff,
                )
                if validated is not None:
                    validated["mode"] = norm_mode
                    return validated
        except ProviderError as exc:
            raise HTTPException(429 if exc.rate_limited else 503, exc.message) from exc
        except (TypeError, ValueError, KeyError) as exc:
            raise HTTPException(502, "Invalid challenge from the selected model.") from exc
        raise HTTPException(502, "The model did not return a valid review challenge.")

    selected = _select_from_bank(
        language=norm_lang,
        difficulty=norm_diff,
        existing_titles=existing_titles,
    )
    selected["mode"] = norm_mode
    return selected


# --------------------- Grading Engine ---------------------


def _extract_tokens(text: str) -> set[str]:
    words = re.findall(r"[a-zA-Z0-9_]+", text.lower())
    return {w for w in words if len(w) >= 3 and w not in _STOPWORDS}


def _parse_line_answer(raw: Any) -> tuple[int, int] | None:
    if raw is None or isinstance(raw, bool):
        return None
    if isinstance(raw, (int, float)):
        line = int(raw)
        return (line, line) if line >= 1 else None
    if isinstance(raw, str):
        s = raw.strip()
        if not s:
            return None
        match = re.search(r"(\d+)\s*(?:[-–to,]+\s*(\d+))?", s)
        if not match:
            return None
        a = int(match.group(1))
        b = int(match.group(2)) if match.group(2) else a
        if a < 1 or b < 1:
            return None
        return (min(a, b), max(a, b))
    if isinstance(raw, (list, tuple)) and len(raw) >= 1:
        nums = []
        for item in raw:
            try:
                val = int(item)
                if val >= 1:
                    nums.append(val)
            except Exception:
                continue
        if not nums:
            return None
        return (min(nums), max(nums))
    if isinstance(raw, Mapping):
        if "start_line" in raw or "startLine" in raw:
            try:
                s = int(raw.get("start_line", raw.get("startLine")))
                e = int(raw.get("end_line", raw.get("endLine", s)))
                if s >= 1 and e >= 1:
                    return (min(s, e), max(s, e))
            except Exception:
                return None
        if "line" in raw:
            return _parse_line_answer(raw["line"])
        if "value" in raw:
            return _parse_line_answer(raw["value"])
    return None


def _grade_single_question(
    q: Mapping[str, Any],
    raw_answer: Any,
    rubric_by_id: Mapping[str, Mapping[str, Any]],
) -> ReviewQuestionResult:
    qid = str(q["id"])
    axis: ReviewAxis = q["axis"]
    qtype = str(q["question_type"])
    expected_summary = str(q.get("expected_summary") or "")

    if raw_answer is None or (isinstance(raw_answer, str) and not raw_answer.strip()):
        return ReviewQuestionResult(
            question_id=qid,
            axis=axis,
            score=0.0,
            correct=False,
            feedback="No answer submitted for this question.",
            expected_summary=expected_summary,
        )

    if qtype == "multiple_choice":
        options = [str(o) for o in (q.get("options") or [])]
        correct_idx = int(q.get("correct_option_index", 0))
        correct_text = options[correct_idx] if 0 <= correct_idx < len(options) else ""

        chosen = raw_answer
        if isinstance(raw_answer, Mapping):
            chosen = raw_answer.get(
                "selected_index",
                raw_answer.get("index", raw_answer.get("option", raw_answer.get("value"))),
            )

        is_correct = False
        if isinstance(chosen, int) and not isinstance(chosen, bool):
            is_correct = chosen == correct_idx
        elif isinstance(chosen, str):
            stripped = chosen.strip()
            if stripped.isdigit():
                is_correct = int(stripped) == correct_idx
            else:
                is_correct = stripped.lower() == correct_text.strip().lower()

        if is_correct:
            return ReviewQuestionResult(
                question_id=qid,
                axis=axis,
                score=100.0,
                correct=True,
                feedback="Correct! You identified the exact behavior and trade-off.",
                expected_summary=expected_summary,
            )
        return ReviewQuestionResult(
            question_id=qid,
            axis=axis,
            score=0.0,
            correct=False,
            feedback=f"Not quite. Expected: {correct_text}",
            expected_summary=expected_summary,
        )

    if qtype == "line_select":
        parsed = _parse_line_answer(raw_answer)
        if parsed is None:
            return ReviewQuestionResult(
                question_id=qid,
                axis=axis,
                score=0.0,
                correct=False,
                feedback="Could not parse a valid line number from your selection.",
                expected_summary=expected_summary,
            )
        sel_start, sel_end = parsed
        t_start = int(q.get("target_start_line", 1))
        t_end = int(q.get("target_end_line", t_start))

        # Exact overlap
        if sel_start <= t_end and sel_end >= t_start:
            return ReviewQuestionResult(
                question_id=qid,
                axis=axis,
                score=100.0,
                correct=True,
                feedback=f"Spot on! Your selection (line {sel_start}) directly pinpoints the defect on lines {t_start}-{t_end}.",
                expected_summary=expected_summary,
            )
        # +/- 1 line tolerance
        if sel_start <= t_end + 1 and sel_end >= t_start - 1:
            return ReviewQuestionResult(
                question_id=qid,
                axis=axis,
                score=85.0,
                correct=True,
                feedback=f"Close match! Line {sel_start} is immediately adjacent to the defect on lines {t_start}-{t_end}.",
                expected_summary=expected_summary,
            )
        # Near miss within +/- 3 lines
        if sel_start <= t_end + 3 and sel_end >= t_start - 3:
            return ReviewQuestionResult(
                question_id=qid,
                axis=axis,
                score=40.0,
                correct=False,
                feedback=f"Warm — line {sel_start} is near the issue, but the core bug sits on lines {t_start}-{t_end}.",
                expected_summary=expected_summary,
            )
        return ReviewQuestionResult(
            question_id=qid,
            axis=axis,
            score=0.0,
            correct=False,
            feedback=f"Line {sel_start} missed the defect, which is located on lines {t_start}-{t_end}.",
            expected_summary=expected_summary,
        )

    # short_answer
    if isinstance(raw_answer, Mapping):
        text = str(raw_answer.get("text") or raw_answer.get("value") or "").strip()
    else:
        text = str(raw_answer).strip()

    text_lower = text.lower()
    keywords = [str(k).lower() for k in (q.get("keywords") or [])]
    min_matches = max(1, int(q.get("min_matches", 2)))
    hits = [kw for kw in keywords if kw in text_lower]

    if len(hits) >= min_matches:
        return ReviewQuestionResult(
            question_id=qid,
            axis=axis,
            score=100.0,
            correct=True,
            feedback=f"Strong explanation! Covered key concepts ({', '.join(hits[:4])}).",
            expected_summary=expected_summary,
        )

    if len(hits) == 1 and min_matches > 1:
        return ReviewQuestionResult(
            question_id=qid,
            axis=axis,
            score=55.0,
            correct=False,
            feedback=f"Partially right (touched on '{hits[0]}'), but missed the concrete root cause or fix.",
            expected_summary=expected_summary,
        )

    # Check semantic overlap against linked rubric explanation/fix
    rubric_item = rubric_by_id.get(str(q.get("rubric_item_id") or ""))
    if rubric_item and len(text.split()) >= 5:
        ans_tokens = _extract_tokens(text)
        ref_tokens = _extract_tokens(
            f"{rubric_item.get('title', '')} {rubric_item.get('explanation', '')} {rubric_item.get('suggested_fix', '')}"
        )
        overlap = ans_tokens & ref_tokens
        if len(overlap) >= 3:
            return ReviewQuestionResult(
                question_id=qid,
                axis=axis,
                score=75.0,
                correct=True,
                feedback="Good intuition — you captured the key idea. Review the model fix for precision.",
                expected_summary=expected_summary,
            )
        if len(overlap) == 2:
            return ReviewQuestionResult(
                question_id=qid,
                axis=axis,
                score=40.0,
                correct=False,
                feedback="On the right track, though the explanation lacks the specific mechanism and fix.",
                expected_summary=expected_summary,
            )

    return ReviewQuestionResult(
        question_id=qid,
        axis=axis,
        score=0.0,
        correct=False,
        feedback="Missed the core issue and remediation for this item.",
        expected_summary=expected_summary,
    )


def _category_compatible(comment_cat: str, rubric_cat: str) -> tuple[bool, bool]:
    """Return `(exact_match, soft_compatible)`."""
    c = comment_cat.strip().lower()
    r = rubric_cat.strip().lower()
    if c == r:
        return True, True
    compat_map: dict[str, set[str]] = {
        "bug": {"error", "warning", "feedback", "edge_case"},
        "edge_case": {"bug", "warning", "error", "feedback"},
        "performance": {"suggestion", "warning", "feedback"},
        "security": {"error", "warning", "bug", "feedback"},
        "style": {"suggestion", "nitpick", "warning", "feedback", "info"},
    }
    return False, c in compat_map.get(r, {"feedback", "warning", "question"})


def _match_comments_to_rubric(
    raw_rubric: Sequence[Mapping[str, Any]],
    user_comments: Sequence[Mapping[str, Any]],
) -> tuple[dict[str, str], set[str]]:
    """Greedy bipartite matching of user inline comments to rubric items.

    Returns `(rubric_id -> comment_id, used_comment_ids)`.
    """
    candidates: list[tuple[float, str, str]] = []

    for item in raw_rubric:
        rid = str(item["id"])
        r_start = int(item["start_line"])
        r_end = int(item["end_line"])
        r_cat = str(item["category"])
        explicit_kws = [str(k).lower() for k in (item.get("keywords") or [])]
        derived_tokens = _extract_tokens(
            f"{item.get('title', '')} {item.get('explanation', '')} {item.get('suggested_fix', '')}"
        )

        for comment in user_comments:
            cid = str(comment["id"])
            c_start = int(comment["start_line"])
            c_end = int(comment["end_line"])

            # Line proximity check: +/- 2 lines tolerance
            if c_start > r_end + 2 or c_end < r_start - 2:
                continue

            body = str(comment.get("body") or "").strip()
            body_lower = body.lower()
            c_cat = str(comment.get("category") or "question")

            exact_cat, soft_cat = _category_compatible(c_cat, r_cat)
            kw_hits = sum(1 for kw in explicit_kws if kw in body_lower)
            token_hits = len(_extract_tokens(body) & derived_tokens)

            # Determine validity
            if kw_hits == 0 and token_hits == 0 and not (exact_cat and len(body) >= 6):
                continue

            # Compute affinity score (prefer closer lines, higher keyword overlap, exact category)
            if c_start <= r_end and c_end >= r_start:
                dist = 0
            else:
                dist = min(abs(c_start - r_end), abs(r_start - c_end))

            affinity = (
                kw_hits * 4.0
                + min(token_hits, 4) * 1.5
                + (3.0 if exact_cat else (1.0 if soft_cat else 0.0))
                - dist * 0.75
            )
            candidates.append((affinity, rid, cid))

    candidates.sort(key=lambda t: t[0], reverse=True)
    matched: dict[str, str] = {}
    used_comments: set[str] = set()
    for _score, rid, cid in candidates:
        if rid in matched or cid in used_comments:
            continue
        matched[rid] = cid
        used_comments.add(cid)

    return matched, used_comments


def _build_recommendations(
    *,
    language: str,
    difficulty: str,
    challenge_title: str,
    rubric_results: Sequence[ReviewRubricResult],
    axis_scores: Mapping[str, float],
) -> list[ReviewRecommendation]:
    recommendations: list[ReviewRecommendation] = []
    severity_rank = {"error": 0, "warning": 1, "info": 2}

    missed = [rr.rubric_item for rr in rubric_results if not rr.caught]
    missed.sort(key=lambda item: severity_rank.get(item.severity, 3))

    lang_display = language.upper() if language == "sql" else language.capitalize()

    for item in missed[:3]:
        line_label = (
            f"line {item.start_line}"
            if item.start_line == item.end_line
            else f"lines {item.start_line}-{item.end_line}"
        )
        recommendations.append(
            ReviewRecommendation(
                id=new_id(),
                title=f"{lang_display}: {item.title}",
                goal=(
                    f"Master diagnosing and fixing {item.category.replace('_', ' ')} issues in "
                    f"{lang_display}, starting with {item.title.lower()}."
                ),
                concept_title=item.title,
                concept_summary=f"{item.explanation} Fix pattern: {item.suggested_fix}",
                misconception_description=f"Missed {item.category} on {line_label} in '{challenge_title}': {item.explanation}",
                axis=item.axis,
                reason=f"Missed {item.severity} {item.category} defect on {line_label}: {item.title}",
            )
        )

    if not recommendations:
        # Always provide at least 1 actionable next-level mastery recommendation
        weakest_axis: ReviewAxis = min(AXES, key=lambda a: axis_scores.get(a, 100.0))
        anchor_item = next(
            (rr.rubric_item for rr in rubric_results if rr.rubric_item.axis == weakest_axis),
            rubric_results[0].rubric_item if rubric_results else None,
        )
        axis_label = _AXIS_LABELS.get(weakest_axis, weakest_axis)
        concept_title = (
            f"Advanced {lang_display} {axis_label}: {anchor_item.title}"
            if anchor_item
            else f"Advanced {lang_display} {axis_label}"
        )
        concept_summary = (
            f"Deepen mastery beyond {difficulty} review patterns. {anchor_item.suggested_fix}"
            if anchor_item
            else f"Advance your {axis_label.lower()} review heuristics for production {lang_display} code."
        )
        recommendations.append(
            ReviewRecommendation(
                id=new_id(),
                title=f"Advanced {lang_display} {axis_label}",
                goal=f"Push past {difficulty} code review mastery in {lang_display} by practicing harder {axis_label.lower()} audits.",
                concept_title=concept_title,
                concept_summary=concept_summary,
                misconception_description=(
                    f"Stretch check from '{challenge_title}': ensure {anchor_item.title.lower()} is caught automatically under production pressure."
                    if anchor_item
                    else f"Stretch check from '{challenge_title}': maintain high rigor on {axis_label.lower()}."
                ),
                axis=weakest_axis,
                reason=f"Strong score! Next stretch area based on your profile: {axis_label} ({axis_scores.get(weakest_axis, 100.0):.0f}/100).",
            )
        )

    return recommendations


def _build_feedback_markdown(
    *,
    title: str,
    mode: str,
    overall_score: float,
    rating_before: int,
    rating_after: int,
    rating_delta: int,
    tier_after: str,
    axis_scores: Mapping[str, float],
    rubric_results: Sequence[ReviewRubricResult],
    unmatched_comments: int,
) -> str:
    sign = "+" if rating_delta >= 0 else ""
    caught_count = sum(1 for r in rubric_results if r.caught)
    total_rubric = len(rubric_results)

    sorted_axes = sorted(AXES, key=lambda a: axis_scores.get(a, 0.0), reverse=True)
    strongest = _AXIS_LABELS[sorted_axes[0]]
    focus = _AXIS_LABELS[sorted_axes[-1]]

    lines = [
        f"### Review Debrief: {title}",
        "",
        f"- **Score:** **{overall_score:.1f} / 100** ({'Guided Quiz' if mode == 'quiz' else 'Freeform PR Review'})",
        f"- **ELO Rating:** `{rating_before}` -> **`{rating_after}`** ({sign}{rating_delta}) — *{tier_after}*",
        f"- **Defects Caught:** **{caught_count} / {total_rubric}**",
        f"- **Strongest Axis:** {strongest} ({axis_scores[sorted_axes[0]]:.0f}) | **Focus Area:** {focus} ({axis_scores[sorted_axes[-1]]:.0f})",
    ]
    if unmatched_comments > 1:
        lines.append(
            f"- **Signal-to-Noise Note:** {unmatched_comments} inline comments did not align with actual defects (mild false-positive calibration applied)."
        )

    missed = [r.rubric_item for r in rubric_results if not r.caught]
    if missed:
        lines.append("")
        lines.append("#### Missed Defects (Pinned Inline in Editor)")
        for item in missed:
            line_str = (
                f"L{item.start_line}"
                if item.start_line == item.end_line
                else f"L{item.start_line}-L{item.end_line}"
            )
            lines.append(
                f"- **{line_str} [{item.category}] {item.title}:** {item.explanation}"
            )
    else:
        lines.append("")
        lines.append("#### Clean Sweep")
        lines.append("You caught every hidden defect in this snippet. Try a harder difficulty or switch to Freeform PR Review mode!")

    return "\n".join(lines)


def grade_review_submission(
    *,
    mode: str,
    language: str,
    difficulty: str,
    title: str,
    raw_rubric: Sequence[Mapping[str, Any]],
    raw_questions: Sequence[Mapping[str, Any]],
    answers: Mapping[str, Any],
    user_comments: Sequence[Mapping[str, Any]],
    current_rating: int,
) -> dict[str, Any]:
    """Grade a Code Review Arena attempt (Guided Quiz or Freeform PR Review).

    Returns a dictionary containing:
      - question_results: list[ReviewQuestionResult]
      - rubric_results: list[ReviewRubricResult]
      - axis_scores: dict[str, float]
      - overall_score: float
      - rating_before: int
      - rating_after: int
      - rating_delta: int
      - tier_after: str
      - feedback_md: str
      - recommendations: list[ReviewRecommendation]
    """
    rubric_items = to_public_rubric(raw_rubric)
    rubric_by_id = {str(r["id"]): r for r in raw_rubric}

    has_quiz_answers = mode == "quiz" or bool(answers)
    question_results: list[ReviewQuestionResult] = []
    passed_rubric_via_quiz: set[str] = set()

    if has_quiz_answers:
        for q in raw_questions:
            qid = str(q["id"])
            res = _grade_single_question(q, answers.get(qid), rubric_by_id)
            question_results.append(res)
            if res.correct and q.get("rubric_item_id"):
                passed_rubric_via_quiz.add(str(q["rubric_item_id"]))

    matched_comments, used_comment_ids = _match_comments_to_rubric(raw_rubric, user_comments)
    unmatched_comments = max(0, len(user_comments) - len(used_comment_ids))
    fp_penalty = min(15.0, max(0, unmatched_comments - 1) * 5.0)

    rubric_results: list[ReviewRubricResult] = []
    for item in rubric_items:
        matched_cid = matched_comments.get(item.id)
        caught = (matched_cid is not None) or (item.id in passed_rubric_via_quiz)
        rubric_results.append(
            ReviewRubricResult(
                rubric_item=item,
                caught=caught,
                matched_comment_id=matched_cid,
            )
        )

    axis_scores: dict[str, float] = {}
    if has_quiz_answers:
        for axis in AXES:
            q_scores = [qr.score for qr in question_results if qr.axis == axis]
            r_scores = [
                100.0 if rr.caught else 0.0
                for rr in rubric_results
                if rr.rubric_item.axis == axis
            ]
            if q_scores and r_scores:
                raw_score = 0.7 * (sum(q_scores) / len(q_scores)) + 0.3 * (
                    sum(r_scores) / len(r_scores)
                )
            elif q_scores:
                raw_score = sum(q_scores) / len(q_scores)
            elif r_scores:
                raw_score = sum(r_scores) / len(r_scores)
            else:
                raw_score = 50.0
            axis_scores[axis] = round(
                max(0.0, min(100.0, raw_score - fp_penalty * 0.5)), 1
            )
        overall_score = round(sum(axis_scores.values()) / len(AXES), 1)
    else:
        total_r = max(1, len(rubric_results))
        caught_r = sum(1 for rr in rubric_results if rr.caught)
        overall_score = round(
            max(0.0, min(100.0, (100.0 * caught_r / total_r) - fp_penalty)), 1
        )
        for axis in AXES:
            axis_items = [rr for rr in rubric_results if rr.rubric_item.axis == axis]
            if axis_items:
                axis_caught = sum(1 for rr in axis_items if rr.caught)
                raw_score = (100.0 * axis_caught / len(axis_items)) - (fp_penalty * 0.5)
                axis_scores[axis] = round(max(0.0, min(100.0, raw_score)), 1)
            else:
                axis_scores[axis] = overall_score

    rating_after, rating_delta, tier_after = compute_elo_update(
        current_rating=current_rating,
        difficulty=difficulty,
        overall_score=overall_score,
    )

    feedback_md = _build_feedback_markdown(
        title=title,
        mode=mode,
        overall_score=overall_score,
        rating_before=current_rating,
        rating_after=rating_after,
        rating_delta=rating_delta,
        tier_after=tier_after,
        axis_scores=axis_scores,
        rubric_results=rubric_results,
        unmatched_comments=unmatched_comments,
    )

    recommendations = _build_recommendations(
        language=language,
        difficulty=difficulty,
        challenge_title=title,
        rubric_results=rubric_results,
        axis_scores=axis_scores,
    )

    return {
        "question_results": question_results,
        "rubric_results": rubric_results,
        "axis_scores": axis_scores,
        "overall_score": overall_score,
        "rating_before": current_rating,
        "rating_after": rating_after,
        "rating_delta": rating_delta,
        "tier_after": tier_after,
        "feedback_md": feedback_md,
        "recommendations": recommendations,
    }
