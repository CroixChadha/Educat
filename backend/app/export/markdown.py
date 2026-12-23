from __future__ import annotations

from pathlib import Path
from typing import Any

import aiosqlite

from app.config import get_exports_dir
from app.db.helpers import get_topic_detail, row_to_misconception, slugify, utc_now_iso
from app.workspaces.manager import workspace_manager


def _yaml_quote(value: str) -> str:
    escaped = value.replace("\\", "\\\\").replace('"', '\\"').replace("\n", " ")
    return f'"{escaped}"'


def _mermaid_node_id(index: int) -> str:
    return f"C{index + 1}"


def _mermaid_label(title: str) -> str:
    return title.replace('"', "'").replace("\n", " ")


async def export_topic_to_markdown(
    db: aiosqlite.Connection,
    topic_id: str,
) -> dict[str, Any]:
    """Export a topic into an Obsidian-compatible Markdown folder under `exports/<topic-slug>/`."""
    detail = await get_topic_detail(db, topic_id)
    if detail is None:
        raise ValueError(f"Topic not found: {topic_id}")

    exported_at = utc_now_iso()
    export_dir = get_exports_dir() / detail["slug"]
    concepts_dir = export_dir / "concepts"
    labs_dir = export_dir / "labs"
    concepts_dir.mkdir(parents=True, exist_ok=True)
    labs_dir.mkdir(parents=True, exist_ok=True)

    # Fetch notes, misconceptions, resources, exercises
    notes_cur = await db.execute("SELECT * FROM notes WHERE topic_id = ?", (topic_id,))
    notes_by_concept = {row["concept_id"]: dict(row) for row in await notes_cur.fetchall()}

    misc_cur = await db.execute(
        "SELECT * FROM misconceptions WHERE topic_id = ? ORDER BY resolved ASC, created_at DESC",
        (topic_id,),
    )
    misconceptions = [row_to_misconception(r) for r in await misc_cur.fetchall()]

    res_cur = await db.execute(
        "SELECT * FROM resources WHERE topic_id = ? ORDER BY created_at DESC",
        (topic_id,),
    )
    resources = [dict(r) for r in await res_cur.fetchall()]

    ex_cur = await db.execute(
        "SELECT * FROM exercises WHERE topic_id = ? ORDER BY created_at ASC",
        (topic_id,),
    )
    exercises = [dict(r) for r in await ex_cur.fetchall()]

    concepts = detail["concepts"]
    edges = detail["edges"]
    modules_by_id = {m["id"]: m for m in detail["modules"]}

    # Assign unique concept slugs & mermaid IDs
    concept_by_id = {c["id"]: c for c in concepts}
    concept_slugs: dict[str, str] = {}
    used_slugs: set[str] = set()
    mermaid_ids: dict[str, str] = {}
    for idx, c in enumerate(concepts):
        base = slugify(c["title"], max_length=56)
        candidate = base
        n = 2
        while candidate in used_slugs:
            candidate = f"{base}-{n}"
            n += 1
        used_slugs.add(candidate)
        concept_slugs[c["id"]] = candidate
        mermaid_ids[c["id"]] = _mermaid_node_id(idx)

    prereqs_map: dict[str, list[str]] = {c["id"]: [] for c in concepts}
    dependents_map: dict[str, list[str]] = {c["id"]: [] for c in concepts}
    for edge in edges:
        src = edge["from_concept_id"]
        dst = edge["to_concept_id"]
        if src in concept_by_id and dst in concept_by_id:
            prereqs_map[dst].append(src)
            dependents_map[src].append(dst)

    written_files: list[str] = []

    # 1. _index.md
    index_lines = [
        "---",
        f"topic: {_yaml_quote(detail['title'])}",
        f"slug: {_yaml_quote(detail['slug'])}",
        f"goal: {_yaml_quote(detail['goal'])}",
        f"mastery_percent: {detail['mastery_percent']}",
        f"exported_at: {_yaml_quote(exported_at)}",
        "---",
        "",
        f"# {detail['title']}",
        "",
        f"> **Goal:** {detail['goal']}",
        f"> **Mastery:** {detail['mastery_percent']}% ({detail['mastered_count']}/{detail['concept_count']} mastered)",
        "",
        "## Concept Mastery Table",
        "",
        "| Module | Concept | Mastery | Confidence |",
        "| :--- | :--- | :--- | ---: |",
    ]
    for c in concepts:
        mod_title = modules_by_id.get(c["module_id"], {}).get("title", "")
        c_slug = concept_slugs[c["id"]]
        index_lines.append(
            f"| {mod_title} | [[concepts/{c_slug}\\|{c['title']}]] | `{c['mastery_level']}` | {int(round(c['confidence_score'] * 100))}% |"
        )

    index_lines.extend(["", "## Prerequisite Roadmap", "", "```mermaid", "flowchart TD"])
    for c in concepts:
        nid = mermaid_ids[c["id"]]
        index_lines.append(f'    {nid}["{_mermaid_label(c["title"])} ({c["mastery_level"]})"]')
    for edge in edges:
        src = mermaid_ids.get(edge["from_concept_id"])
        dst = mermaid_ids.get(edge["to_concept_id"])
        if src and dst:
            index_lines.append(f"    {src} --> {dst}")
    index_lines.extend(
        [
            "```",
            "",
            "## Additional Vault Pages",
            "- [[misconceptions|Misconception Ledger]]",
            "- [[resources|Curated Resources]]",
            "",
        ]
    )
    (export_dir / "_index.md").write_text("\n".join(index_lines), encoding="utf-8")
    written_files.append("_index.md")

    # 2. concepts/<concept-slug>.md
    misc_by_concept: dict[str, list[dict[str, Any]]] = {}
    for m in misconceptions:
        misc_by_concept.setdefault(m["concept_id"], []).append(m)

    for c in concepts:
        c_slug = concept_slugs[c["id"]]
        prereq_links = [
            f"[[{concept_slugs[pid]}|{concept_by_id[pid]['title']}]]"
            for pid in prereqs_map.get(c["id"], [])
        ]
        dep_links = [
            f"[[{concept_slugs[did]}|{concept_by_id[did]['title']}]]"
            for did in dependents_map.get(c["id"], [])
        ]
        prereq_titles = [concept_by_id[pid]["title"] for pid in prereqs_map.get(c["id"], [])]
        note = notes_by_concept.get(c["id"])
        c_miscs = misc_by_concept.get(c["id"], [])

        lines = [
            "---",
            f"title: {_yaml_quote(c['title'])}",
            f"mastery_level: {_yaml_quote(c['mastery_level'])}",
            f"confidence_score: {c['confidence_score']}",
            "prerequisites:",
        ]
        if prereq_titles:
            for pt in prereq_titles:
                lines.append(f"  - {_yaml_quote(pt)}")
        else:
            lines.append("  []")
        lines.extend(
            [
                "---",
                "",
                f"# {c['title']}",
                "",
                f"Back to [[../_index|{detail['title']}]]",
                "",
                "## Summary",
                c["summary"] or "_No summary recorded._",
                "",
                "## Connections",
                f"- **Prerequisites:** {', '.join(prereq_links) if prereq_links else 'None'}",
                f"- **Unlocks:** {', '.join(dep_links) if dep_links else 'None'}",
                "",
                "## Personal Notes",
                (note["markdown_body"] if note and note.get("markdown_body") else "_No personal notes yet._"),
                "",
                "## Misconceptions",
            ]
        )
        if c_miscs:
            for m in c_miscs:
                box = "x" if m["resolved"] else " "
                res_note = f" — *Resolution:* {m['resolution_note']}" if m.get("resolution_note") else ""
                lines.append(f"- [{box}] {m['description']}{res_note}")
        else:
            lines.append("_No misconceptions logged for this concept._")
        lines.append("")

        rel_path = f"concepts/{c_slug}.md"
        (export_dir / rel_path).write_text("\n".join(lines), encoding="utf-8")
        written_files.append(rel_path)

    # 3. labs/<lab-slug>.md
    used_lab_slugs: set[str] = set()
    for ex in exercises:
        base = slugify(ex["title"], max_length=50)
        lab_slug = base
        idx = 2
        while lab_slug in used_lab_slugs:
            lab_slug = f"{base}-{idx}"
            idx += 1
        used_lab_slugs.add(lab_slug)

        solution_block = "_No editable solution file found._"
        files = workspace_manager.list_files(ex["workspace_path"])
        editable = [f for f in files if not f["read_only"]]
        if editable:
            lang_fence = ex.get("language") or "text"
            parts = []
            for ef in editable:
                parts.append(f"### `{ef['path']}`\n```{lang_fence}\n{ef['content']}\n```")
            solution_block = "\n\n".join(parts)

        lab_lines = [
            "---",
            f"title: {_yaml_quote(ex['title'])}",
            f"language: {_yaml_quote(ex['language'])}",
            f"status: {_yaml_quote(ex['status'])}",
            f"hints_used: {ex['hints_used']}",
            "---",
            "",
            f"# {ex['title']}",
            "",
            "## Prompt",
            ex["prompt"],
            "",
            "## Latest Test Output",
            "```text",
            ex.get("last_run_output") or "Tests have not been run yet.",
            "```",
            "",
            "## Solution Snapshot",
            solution_block,
            "",
        ]
        rel_path = f"labs/{lab_slug}.md"
        (export_dir / rel_path).write_text("\n".join(lab_lines), encoding="utf-8")
        written_files.append(rel_path)

    # 4. misconceptions.md
    misc_lines = [
        f"# Misconception Ledger — {detail['title']}",
        "",
    ]
    if misconceptions:
        for c in concepts:
            c_miscs = misc_by_concept.get(c["id"], [])
            if not c_miscs:
                continue
            misc_lines.append(f"## [[concepts/{concept_slugs[c['id']]}|{c['title']}]]")
            for m in c_miscs:
                box = "x" if m["resolved"] else " "
                res = f"\n  - *Resolution:* {m['resolution_note']}" if m.get("resolution_note") else ""
                misc_lines.append(f"- [{box}] {m['description']}{res}")
            misc_lines.append("")
    else:
        misc_lines.append("_No misconceptions logged yet._\n")
    (export_dir / "misconceptions.md").write_text("\n".join(misc_lines), encoding="utf-8")
    written_files.append("misconceptions.md")

    # 5. resources.md
    res_lines = [f"# Curated Resources — {detail['title']}", ""]
    for status_key, heading in (
        ("todo", "To Do"),
        ("in_progress", "In Progress"),
        ("done", "Completed"),
    ):
        group = [r for r in resources if r.get("status") == status_key]
        res_lines.append(f"## {heading}")
        if group:
            for r in group:
                res_lines.append(f"- [{r['title']}]({r['url']}) (`{r['resource_type']}`)")
        else:
            res_lines.append("_None_")
        res_lines.append("")
    (export_dir / "resources.md").write_text("\n".join(res_lines), encoding="utf-8")
    written_files.append("resources.md")

    return {
        "export_dir": str(export_dir.resolve()),
        "files": written_files,
    }
