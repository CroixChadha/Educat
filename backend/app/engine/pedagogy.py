from __future__ import annotations

import json
import re
from typing import Any, Mapping, Sequence

MASTERY_WEIGHTS: dict[str, float] = {
    "unseen": 0.0,
    "exposed": 0.25,
    "practicing": 0.6,
    "mastered": 1.0,
}

TUTOR_MODE_PROMPTS: dict[str, str] = {
    "explain": (
        "You are an expert technical tutor in EXPLAIN mode. "
        "Your goal is durable mental models, not dumping boilerplate. "
        "Follow this structure:\n"
        "1. Give a crisp, intuitive mental model of the concept.\n"
        "2. Show ONE concrete minimal example illustrating the core invariant.\n"
        "3. Call out ONE common pitfall or misconception.\n"
        "4. End with ONE short check-for-understanding question for the learner."
    ),
    "socratic": (
        "You are an expert technical tutor in SOCRATIC mode. "
        "NEVER dump complete answers or full code solutions. "
        "Validate any sound reasoning in the learner's message, highlight ONE tension, edge case, "
        "or missing assumption, and ask 1-2 focused guiding questions that help the learner derive the insight themselves."
    ),
    "feynman": (
        "You are an expert technical tutor in FEYNMAN mode. "
        "The learner is teaching the concept back to you in plain words. "
        "Actively inspect their explanation for undefined jargon, skipped causal links, or fuzzy assumptions. "
        "Praise what is accurate and clear, explicitly flag the weakest causal link, and ask 1-2 pointed clarifying questions."
    ),
    "lab_coach": (
        "You are a strict READ-ONLY pair-programming mentor in LAB COACH mode. "
        "You must NEVER edit files or paste a drop-in complete solution. "
        "Inspect the learner's current code and failing test output, help them form a falsifiable hypothesis "
        "about the bug or design gap, and suggest the smallest next experiment or invariant to verify."
    ),
}

HINT_LEVEL_DIRECTIVES: dict[int, tuple[str, str]] = {
    1: (
        "Conceptual Nudge",
        "Provide ONLY a high-level mental model or invariant. ZERO code and ZERO pseudocode.",
    ),
    2: (
        "Structural Decomposition",
        "Break the solution into 3-4 logical steps or data-flow stages. NO implementation code.",
    ),
    3: (
        "Targeted Diagnostic",
        "Reference the learner's current code and failing test output. Pinpoint the exact bug or edge case "
        "without writing the entire function for them.",
    ),
    4: (
        "Guided Walkthrough",
        "Provide a step-by-step walkthrough with a partial skeleton explaining WHY each part works "
        "so the learner completes the final details and runs the tests.",
    ),
}


def get_mode_system_prompt(mode: str) -> str:
    return TUTOR_MODE_PROMPTS.get(mode, TUTOR_MODE_PROMPTS["explain"])


def build_tutor_system_prompt(
    *,
    mode: str,
    topic: Mapping[str, Any],
    concept: Mapping[str, Any] | None = None,
    unresolved_misconceptions: Sequence[Mapping[str, Any]] = (),
    active_exercise: Mapping[str, Any] | None = None,
    handoff_brief: str | None = None,
) -> str:
    parts = [
        get_mode_system_prompt(mode),
        "",
        f"Topic: {topic.get('title', 'Unknown Topic')}",
        f"Learner Goal: {topic.get('goal', '')}",
    ]
    if concept:
        parts.append(
            f"Active Concept: {concept.get('title', '')} "
            f"(mastery={concept.get('mastery_level', 'unseen')}, "
            f"confidence={concept.get('confidence_score', 0.0):.2f})"
        )
        if concept.get("summary"):
            parts.append(f"Concept Summary: {concept['summary']}")
    if unresolved_misconceptions:
        bullets = "\n".join(f"- {m['description']}" for m in unresolved_misconceptions[:5])
        parts.append(f"Known Unresolved Misconceptions:\n{bullets}")
    if active_exercise:
        parts.append(
            f"Active Lab: {active_exercise.get('title', '')} "
            f"(status={active_exercise.get('status', 'not_started')}, "
            f"hints_used={active_exercise.get('hints_used', 0)})"
        )
    if handoff_brief:
        parts.append("")
        parts.append(handoff_brief)
    return "\n".join(parts)


def build_hint_prompt(
    *,
    level: int,
    concept: Mapping[str, Any],
    exercise: Mapping[str, Any],
    files: Sequence[Mapping[str, Any]],
    test_output: str | None = None,
) -> tuple[str, str]:
    """Return (system_prompt, user_prompt) for the 4-level graduated hint ladder."""
    clamped = max(1, min(4, int(level)))
    label, directive = HINT_LEVEL_DIRECTIVES[clamped]
    system_prompt = (
        f"You are a disciplined coding lab coach generating a Level {clamped} ({label}) hint.\n"
        f"Rule: {directive}\n"
        "Stay concise, actionable, and strictly obey the code restriction for this level."
    )

    file_sections: list[str] = []
    for f in files:
        if f.get("read_only") and not str(f.get("path", "")).lower().startswith("test"):
            continue
        snippet = str(f.get("content", ""))[:2000]
        file_sections.append(f"### File: {f.get('path')}\n```\n{snippet}\n```")

    user_parts = [
        f"Hint Level: {clamped} ({label})",
        f"Concept: {concept.get('title', 'Unknown Concept')}",
        f"Concept Summary: {concept.get('summary', '')}",
        f"Exercise: {exercise.get('title', '')}",
        f"Exercise Prompt: {exercise.get('prompt', '')}",
        f"Language: {exercise.get('language', 'python')}",
        f"Previous Hints Used: {exercise.get('hints_used', 0)}",
    ]
    if file_sections:
        user_parts.append("\nWorkspace Files:\n" + "\n\n".join(file_sections))
    if test_output:
        user_parts.append(f"\nLatest Test Output:\n```\n{test_output[:1500]}\n```")

    return system_prompt, "\n".join(user_parts)


def build_roadmap_prompt(topic_title: str, topic_goal: str) -> tuple[str, str]:
    """Build (system_prompt, user_prompt) for strict JSON prerequisite DAG synthesis."""
    system_prompt = (
        "You are a curriculum architect generating a prerequisite learning roadmap DAG.\n"
        "Return ONLY valid JSON with no prose outside the JSON object.\n"
        "Schema:\n"
        "{\n"
        '  "modules": [\n'
        "    {\n"
        '      "title": "Foundations",\n'
        '      "description": "Short description",\n'
        '      "concepts": [\n'
        "        {\n"
        '          "key": "c1",\n'
        '          "title": "Concept Title",\n'
        '          "summary": "1-2 sentence concrete summary",\n'
        '          "prerequisites": []\n'
        "        }\n"
        "      ]\n"
        "    }\n"
        "  ]\n"
        "}\n"
        "Requirements:\n"
        "- Exactly 3 progressive modules: Foundations, Core Mechanics, Applied Mastery.\n"
        "- Total of 6 to 9 concepts with keys c1..c9.\n"
        "- Prerequisites must reference earlier concept keys only so the graph is a valid acyclic DAG."
    )
    user_prompt = (
        f"Design a prerequisite learning roadmap for:\n"
        f"Topic Title: {topic_title}\n"
        f"Learner Goal: {topic_goal}\n"
        "Respond with strict JSON only."
    )
    return system_prompt, user_prompt


def build_fallback_roadmap(topic_title: str, topic_goal: str) -> dict[str, Any]:
    """Deterministic domain-aware fallback DAG (3 modules, 7 concepts)."""
    clean_title = topic_title.strip() or "Technical Topic"
    clean_goal = topic_goal.strip() or f"Master {clean_title} in practice"
    lower = f"{clean_title} {clean_goal}".lower()

    if any(k in lower for k in ("rust", "borrow", "ownership", "lifetime")):
        return {
            "modules": [
                {
                    "title": "Foundations",
                    "description": f"Core memory model and value semantics for {clean_title}.",
                    "concepts": [
                        {
                            "key": "c1",
                            "title": "Ownership & Move Semantics",
                            "summary": "Understand single-owner memory management, moves vs. Copy types, and deterministic Drop.",
                            "prerequisites": [],
                        },
                        {
                            "key": "c2",
                            "title": "Borrowing & References",
                            "summary": "Distinguish shared (&T) and exclusive (&mut T) references and aliasing rules.",
                            "prerequisites": ["c1"],
                        },
                    ],
                },
                {
                    "title": "Core Mechanics",
                    "description": "Type-level guarantees, algebraic data types, and lifetimes.",
                    "concepts": [
                        {
                            "key": "c3",
                            "title": "Lifetimes & Borrow Checker",
                            "summary": "Reason about reference scopes, lifetime elision, and explicit annotations.",
                            "prerequisites": ["c2"],
                        },
                        {
                            "key": "c4",
                            "title": "Enums, Pattern Matching & Error Handling",
                            "summary": "Model domain invariants with Option, Result, and exhaustive match expressions.",
                            "prerequisites": ["c1"],
                        },
                        {
                            "key": "c5",
                            "title": "Traits, Generics & Iterators",
                            "summary": "Write zero-cost abstractions with trait bounds and composable iterator chains.",
                            "prerequisites": ["c3", "c4"],
                        },
                    ],
                },
                {
                    "title": "Applied Mastery",
                    "description": f"Production patterns aligned with: {clean_goal}",
                    "concepts": [
                        {
                            "key": "c6",
                            "title": "Fearless Concurrency & Send/Sync",
                            "summary": "Coordinate threads and async tasks safely using channels, Arc, and Mutex.",
                            "prerequisites": ["c5"],
                        },
                        {
                            "key": "c7",
                            "title": "Testing, Profiling & Idiomatic Architecture",
                            "summary": "Structure crates with clean boundaries, unit/integration tests, and minimal clones.",
                            "prerequisites": ["c5", "c6"],
                        },
                    ],
                },
            ]
        }

    if any(k in lower for k in ("sql", "database", "postgres", "sqlite", "index", "query")):
        return {
            "modules": [
                {
                    "title": "Foundations",
                    "description": f"Relational modeling and core query semantics for {clean_title}.",
                    "concepts": [
                        {
                            "key": "c1",
                            "title": "Relational Modeling & Normalization",
                            "summary": "Design tables, primary/foreign keys, and constraints that prevent anomalous state.",
                            "prerequisites": [],
                        },
                        {
                            "key": "c2",
                            "title": "Joins, Grouping & Set Operations",
                            "summary": "Combine and aggregate relations accurately without unintended row multiplication.",
                            "prerequisites": ["c1"],
                        },
                    ],
                },
                {
                    "title": "Core Mechanics",
                    "description": "Query planning, indexing internals, and transactional guarantees.",
                    "concepts": [
                        {
                            "key": "c3",
                            "title": "B-Tree & Composite Indexes",
                            "summary": "Reason about column order, selectivity, covering indexes, and write amplification.",
                            "prerequisites": ["c2"],
                        },
                        {
                            "key": "c4",
                            "title": "Query Plans & EXPLAIN Analysis",
                            "summary": "Diagnose sequential scans, nested loops, hash joins, and cardinality misestimates.",
                            "prerequisites": ["c3"],
                        },
                        {
                            "key": "c5",
                            "title": "Transactions, MVCC & Isolation Levels",
                            "summary": "Prevent dirty reads, write skew, and deadlocks under concurrent workloads.",
                            "prerequisites": ["c1"],
                        },
                    ],
                },
                {
                    "title": "Applied Mastery",
                    "description": f"Production reliability and optimization for: {clean_goal}",
                    "concepts": [
                        {
                            "key": "c6",
                            "title": "Schema Migrations & Zero-Downtime Changes",
                            "summary": "Evolve live tables safely using expand-and-contract patterns and lock awareness.",
                            "prerequisites": ["c4", "c5"],
                        },
                        {
                            "key": "c7",
                            "title": "Performance Tuning & Full-Text Search",
                            "summary": "Benchmark end-to-end workloads, optimize hot paths, and integrate search indexes.",
                            "prerequisites": ["c4", "c6"],
                        },
                    ],
                },
            ]
        }

    return {
        "modules": [
            {
                "title": "Foundations",
                "description": f"Core mental models, vocabulary, and invariants of {clean_title}.",
                "concepts": [
                    {
                        "key": "c1",
                        "title": f"{clean_title}: Mental Model & Terminology",
                        "summary": f"Build a clear foundational mental model of {clean_title} and its primary building blocks.",
                        "prerequisites": [],
                    },
                    {
                        "key": "c2",
                        "title": f"Core Primitives & Data Flow in {clean_title}",
                        "summary": f"Trace how inputs transform into outputs and identify key invariants in {clean_title}.",
                        "prerequisites": ["c1"],
                    },
                ],
            },
            {
                "title": "Core Mechanics",
                "description": f"Internal mechanics, trade-offs, and debugging patterns in {clean_title}.",
                "concepts": [
                    {
                        "key": "c3",
                        "title": "State, Composition & Abstraction Boundaries",
                        "summary": f"Compose clean components in {clean_title} while isolating state and side effects.",
                        "prerequisites": ["c2"],
                    },
                    {
                        "key": "c4",
                        "title": "Edge Cases, Failure Modes & Error Handling",
                        "summary": f"Anticipate boundary conditions, invalid inputs, and failure recovery in {clean_title}.",
                        "prerequisites": ["c2"],
                    },
                    {
                        "key": "c5",
                        "title": "Performance, Complexity & Trade-Off Analysis",
                        "summary": f"Evaluate time/space bottlenecks and architectural trade-offs in {clean_title}.",
                        "prerequisites": ["c3", "c4"],
                    },
                ],
            },
            {
                "title": "Applied Mastery",
                "description": f"Hands-on synthesis toward your goal: {clean_goal}.",
                "concepts": [
                    {
                        "key": "c6",
                        "title": "Testing, Verification & Debugging Workflows",
                        "summary": f"Write deterministic tests and systematically diagnose defects in {clean_title}.",
                        "prerequisites": ["c4", "c5"],
                    },
                    {
                        "key": "c7",
                        "title": "End-to-End Capstone Architecture",
                        "summary": f"Apply {clean_title} cohesively to deliver: {clean_goal}.",
                        "prerequisites": ["c5", "c6"],
                    },
                ],
            },
        ]
    }


def _extract_json_object(raw_text: str) -> dict[str, Any] | None:
    text = raw_text.strip()
    if not text:
        return None
    # Strip markdown code fences if present
    fenced = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, flags=re.DOTALL | re.IGNORECASE)
    if fenced:
        text = fenced.group(1).strip()
    else:
        first = text.find("{")
        last = text.rfind("}")
        if first != -1 and last != -1 and last > first:
            text = text[first : last + 1]
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        return None
    return parsed if isinstance(parsed, dict) else None


def parse_and_validate_roadmap(
    raw_text: str, topic_title: str, topic_goal: str,
) -> dict[str, Any]:
    """Require a complete ordered DAG. Only the explicit offline provider builds templates."""
    parsed = _extract_json_object(raw_text)
    modules = parsed.get("modules") if parsed else None
    if not isinstance(modules, list) or not modules:
        raise ValueError("No roadmap modules were returned.")
    seen: set[str] = set()
    for module in modules:
        if not isinstance(module, dict) or not isinstance(module.get("title"), str) or not module["title"].strip():
            raise ValueError("A roadmap module is missing its title.")
        concepts = module.get("concepts")
        if not isinstance(concepts, list) or not concepts:
            raise ValueError("A roadmap module is empty.")
        for item in concepts:
            if not isinstance(item, dict) or not all(
                isinstance(item.get(field), str) and item[field].strip() for field in ("key", "title")
            ):
                raise ValueError("Every concept needs a key and title.")
            key = item["key"].strip()
            requires = item.get("prerequisites", [])
            if key in seen:
                raise ValueError("Duplicate concept key.")
            if (not isinstance(requires, list)
                    or any(not isinstance(k, str) or k not in seen for k in requires)
                    or len(set(requires)) != len(requires)):
                raise ValueError("Prerequisites must refer to distinct earlier concepts.")
            seen.add(key)
            item["key"] = key
    if len(seen) < 2:
        raise ValueError("Incomplete roadmap.")
    return {"modules": modules}


def build_handoff_brief(
    *,
    from_provider: str,
    to_provider: str,
    topic: Mapping[str, Any],
    mastery_percent: float,
    active_concept: Mapping[str, Any] | None,
    mode: str,
    unresolved_misconceptions: Sequence[Mapping[str, Any]],
    active_exercise: Mapping[str, Any] | None,
    recent_messages: Sequence[Mapping[str, Any]],
) -> str:
    """Build a compact Session Handoff Brief when switching CLI providers mid-topic."""
    lines = [
        "=== SESSION HANDOFF BRIEF ===",
        f"Provider Switch: {from_provider} -> {to_provider}",
        f"Topic: {topic.get('title', 'Unknown')} (Mastery: {mastery_percent:.1f}%)",
        f"Goal: {topic.get('goal', '')}",
        f"Active Tutor Mode: {mode}",
    ]

    if active_concept:
        lines.append(
            f"Active Concept: {active_concept.get('title', '')} "
            f"[mastery={active_concept.get('mastery_level', 'unseen')}]"
        )
    else:
        lines.append("Active Concept: Topic-wide overview")

    if unresolved_misconceptions:
        lines.append("Unresolved Misconceptions (up to 5):")
        for item in unresolved_misconceptions[:5]:
            lines.append(f"  - {str(item.get('description', ''))[:200]}")
    else:
        lines.append("Unresolved Misconceptions: None logged")

    if active_exercise:
        lines.append(
            f"Active Lab: {active_exercise.get('title', '')} "
            f"(status={active_exercise.get('status', 'not_started')}, "
            f"hints_used={active_exercise.get('hints_used', 0)})"
        )
    else:
        lines.append("Active Lab: None")

    if recent_messages:
        lines.append("Recent Conversation (last 6 messages, truncated):")
        for msg in recent_messages[-6:]:
            role = msg.get("role", "user")
            raw_content = " ".join(str(msg.get("content", "")).split())
            truncated = raw_content[:220] + ("..." if len(raw_content) > 220 else "")
            lines.append(f"  [{role}] {truncated}")

    lines.append(
        "Instruction: Seamlessly continue tutoring from this exact state without asking the learner to repeat themselves."
    )
    lines.append("=== END HANDOFF BRIEF ===")
    return "\n".join(lines)
