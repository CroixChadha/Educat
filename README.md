# Educat

A local, **macOS-first** (and Windows-compatible) desktop learning app that wraps your existing subscription-backed CLI coding agents (`claude`, `gemini`, `codex`)—plus a built-in deterministic offline `mock` provider—inside **pedagogical guardrails**, **structured SQLite mastery state**, **automated coding labs**, **interactive code review drills**, and **native OS study reminders**.

Unlike standard coding assistants that optimize for finishing tasks *for* you, **Educat** optimizes for **durable mental models**.

---

## Core Capabilities

### Phase 1 — Core Learning App
- **Prerequisite DAG Roadmaps:** Generates progressive 3-module concept graphs (`Foundations` → `Core Mechanics` → `Applied Mastery`) rendered interactively with React Flow and tracked in SQLite (`unseen` → `exposed` → `practicing` → `mastered`).
- **Four Enforced Pedagogical Tutor Modes:**
  - `explain` — Crisp mental models, minimal concrete example, common pitfall, and check-for-understanding question.
  - `socratic` — Guided inquiry that never dumps full solutions.
  - `feynman` — Teach-back validation that catches jargon and skipped causal links.
  - `lab_coach` — Strict read-only pair-programming mentor with app-enforced tool restrictions.
- **Multi-Provider Subscription Adapters & Seamless Mid-Topic Handoff:** Switch freely between `claude`, `gemini`, `codex`, and `mock`—even mid-session when hitting a rate limit. Educat injects a compact SQLite-backed **Session Handoff Brief** (mastery, unresolved misconceptions, lab state, and recent turns) automatically.
- **Hands-On Coding Labs + 4-Level Graduated Hint Ladder:** Scaffolds local workspaces with locked `README.md` and test suites (`unittest` / `node --test`), safe path-traversal guards, live Monaco editing, and graduated hints (`1` Conceptual Nudge → `4` Guided Walkthrough).
- **Knowledge Vault & Obsidian Export:** FTS5 full-text note search, a dedicated Misconception Ledger, curated Resource Tracker, and 1-click Obsidian-compatible Markdown + Mermaid DAG export.
- **Native macOS Menu Bar & Study Reminders:** Supports `once`, `daily`, `weekly`, and `inactivity` schedules with Notification Center alerts, click-to-deep-link back into a topic, and automatic wake-from-sleep checks (`powerMonitor.on("resume")`).

### Phase 2 — Interactive Deep Practice (Schema & Shell Ready)
- **Live Monaco Editor & Inline PR Comments:** Debounced live cursor/selection telemetry (`WS /ws/editor/{context_id}`), inline ViewZone comment threads, and real-time agent highlight directives (`[[HIGHLIGHT:...]]`).
- **Code Review Arena:** Guided 4–5 question execution-tracing & click-the-line bug hunts, Freeform PR Review mode, 5-axis skill profile + ELO tier, and 1-click learning path recommendations.
- **Local-First Speaking Mode:** Push-to-Talk & VAD voice coaching (`WS /ws/voice/{session_id}`) with local STT (`mlx-whisper` / `faster-whisper`) and sentence-streamed TTS (`Kokoro` / `Piper` / macOS `say`), backed by native macOS microphone permission handling in Electron.

---

## Quickstart (macOS)

### 1. Prerequisites
Install **Node.js (20+)** and **[`uv`](https://docs.astral.sh/uv/)** (recommended for fast Python 3.12+ dependency sync):

```bash
brew install node uv
```

*(If `uv` is not installed, `./scripts/setup.sh` automatically falls back to `python3.12`/`python3` + `backend/.venv`.)*

### 2. Install Dependencies
```bash
./scripts/setup.sh
```

### 3. Run in Development Mode
Starts the FastAPI backend (with `--reload`), Vite dev server, and the Electron desktop shell:

```bash
./scripts/dev.sh
```

To develop in a regular web browser without Electron:
```bash
./scripts/dev.sh --web-only
```

### 4. Launch Desktop App (Production Bundle)
Builds `frontend/dist` if missing (pass `--rebuild` to force a fresh build) and launches Electron, which automatically starts and cleanly shuts down the local FastAPI backend:

```bash
./scripts/start.sh
# or force-rebuild the frontend first:
./scripts/start.sh --rebuild
```

### Profile safety

See [the recovery instructions](HOW_TO_RUN.md#protecting-and-restoring-a-profile) before an upgrade. Existing roadmaps are protected from replacement. Select another model explicitly if your chosen model is unavailable. Lab execution and generated lab verification require supported macOS isolation. Windows supports studying and editing saved exercises while local execution is disabled.

### Windows Quickstart (PowerShell)
```powershell
.\scripts\setup.ps1
.\scripts\dev.ps1        # or .\scripts\dev.ps1 -WebOnly
.\scripts\start.ps1      # or .\scripts\start.ps1 -Rebuild
```

More detail: [HOW_TO_RUN.md](HOW_TO_RUN.md) (setup, tests, settings, troubleshooting) and [CONNECTING_MODELS.md](CONNECTING_MODELS.md) (your own local or remote models).

---

## Subscription CLI Setup

Educat invokes official local CLIs so you can use existing subscriptions without sharing web cookies or paying for separate API billing:

| Provider | CLI Binary | Subscription | Read-Only Lab Guardrail |
| :--- | :--- | :--- | :--- |
| **`claude`** | `claude` | Claude Pro / Max (Claude Code CLI) | `--disallowedTools Edit,Write,Bash,NotebookEdit` |
| **`gemini`** | `gemini` | Google Account (Gemini CLI) | Strict read-only directive |
| **`codex`** | `codex` | ChatGPT Plus / Pro (OpenAI Codex CLI) | `--sandbox read-only` |
| **`mock`** | *(built-in)* | None (100% offline deterministic) | Native offline simulator |

Verify which CLIs are installed and on your `PATH`:
```bash
which claude gemini codex uv node npm
```

> **macOS GUI PATH Note:** When launched from Finder, Dock, or Spotlight, macOS GUI apps do not inherit `~/.zshrc`. `desktop/main.js` automatically prepends `/opt/homebrew/bin`, `/opt/homebrew/sbin`, `/usr/local/bin`, `~/.local/bin`, and `~/.cargo/bin` to `PATH` so Homebrew and CLI tools are always discovered.

---

## Architecture Overview

```text
Educat/
├── backend/          # FastAPI + SQLite (WAL + FTS5) + Pedagogical Engine + CLI Adapters + learning-mcp
├── frontend/         # React 18 + TypeScript + Vite + Tailwind + Zustand + React Flow + Monaco Editor
├── desktop/          # Electron 34 shell (macOS Menu Bar tray, Notification Center, mic perms)
│   ├── main.js       # Backend process-group lifecycle, tray, notifications, sleep/wake & WS /ws/events
│   ├── preload.js    # contextBridge API (window.learningDesktop)
│   └── assets/       # App icon (SVG/PNG) + menu bar / tray icons
└── scripts/          # Cross-platform setup, dev, and launch scripts (.sh and .ps1)
```

- **Default Backend URL:** `http://127.0.0.1:8420` (override with `HARNESS_PORT`)
- **Database:** Local SQLite in WAL mode with FTS5 full-text search
- **MCP Server:** `learning-mcp` (FastMCP stdio server) exposes structured learner context, roadmap, lab, misconception, note, and live-editor tools identically across CLI providers.

---

## macOS Desktop Integration Details

- **Menu Bar & Dock Persistence:** Closing the main window hides it to the macOS Menu Bar tray (`tray-mac.png` + `tray-mac@2x.png`) so background study reminders keep running. Click the Dock icon or Menu Bar → **Show Educat** to restore.
- **Sleep / Wake Reliability:** Listens to Electron's `powerMonitor.on("resume")` event to check `GET /api/reminders/due` immediately when waking a MacBook from sleep, alongside live `WS /ws/events` push notifications and a 60-second deduplicated fallback poll.
- **Clean Backend Teardown:** Spawns the backend in its own POSIX process group (`detached: true`) and sends `SIGTERM` (with a 3s `SIGKILL` fallback) to the entire process group on app quit so no orphan Python/Uvicorn workers linger.
- **Speaking Mode Permissions:** Grants trusted local media/audio permissions via Electron's `session.defaultSession` handler and invokes `systemPreferences.askForMediaAccess("microphone")` on macOS (`NSMicrophoneUsageDescription` is pre-configured in `desktop/package.json` for `electron-builder`).

---

## Development & Verification Commands

```bash
# Backend unit & API tests
uv run --project backend python -m pytest backend/tests -v

# Frontend TypeScript check & production build (uses base: "./" for Electron file://)
npm --prefix frontend run build

# Desktop shell syntax verification
node --check desktop/main.js && node --check desktop/preload.js

# Shell script syntax verification
bash -n scripts/*.sh
```
