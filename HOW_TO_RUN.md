# How to Run Learning Agent Harness (All-in-One Guide)

> How to install, run, test and troubleshoot **Learning Agent Harness**.
>
> **Last verified:** 2026-12-06 (macOS Apple Silicon `arm64`, Node `v26.9.0`, npm `11.19.1`, Python `3.13.15`, Electron `v34.5.8`)

---

## 1. Prerequisites

### macOS (Primary Platform)
- **Node.js 20+** and **npm** (`brew install node`)
- **Python 3.12+** (installed via Homebrew `brew install python@3.13` or Python.org)
- **Optional (Recommended):** **`uv`** for ultra-fast Python dependency sync (`brew install uv`). If `uv` is not installed, `./scripts/setup.sh` automatically falls back to `python3` + `backend/.venv`.
- **Optional AI Subscription CLIs** (you can skip these — the built-in offline `mock` provider always works):
  - Claude Code CLI (`claude`) — uses your Claude Pro/Max subscription
  - OpenAI Codex CLI (`codex`) — uses your ChatGPT Plus/Pro subscription
  - Gemini CLI (`gemini`) — uses your Google account

### Windows (Secondary Platform)
- Node.js 20+, Python 3.12+ (or `uv`), PowerShell 5.1+ / PowerShell 7+. Use the `.ps1` scripts in `scripts/`.

---

## 2. One-Time Setup

From the project root:

### macOS / Linux
```bash
./scripts/setup.sh
```

### Windows (PowerShell)
```powershell
.\scripts\setup.ps1
```

**What setup does automatically:**
1. Creates `backend/.venv` (via `uv sync` or `python3 -m venv` + `pip install -e "backend[dev]"`).
2. Installs frontend dependencies (`frontend/node_modules`).
3. Installs Electron desktop dependencies (`desktop/node_modules`) and verifies that Electron's macOS `Electron.app` bundle is extracted (handling npm 11 `allowScripts` / Node 26 quirks automatically).
4. Checks which local AI CLIs (`claude`, `gemini`, `codex`) are available on your machine.

---

## 3. Ways to Run the App

### Option A: Native macOS Desktop App (Everyday Use — Recommended)
```bash
./scripts/start.sh
```
- Builds `frontend/dist` automatically if it hasn't been built yet.
- Launches the native Electron app with the macOS Menu Bar tray icon and Notification Center study reminders.
- Automatically starts the local FastAPI backend on `http://127.0.0.1:8420` and cleanly shuts it down when you quit.
- **Force a fresh frontend rebuild** after editing UI files:
  ```bash
  ./scripts/start.sh --rebuild
  ```
- *Windows:* `.\scripts\start.ps1` (or `.\scripts\start.ps1 -Rebuild`).

### Option B: Full Hot-Reload Dev Mode (Backend + Frontend + Electron)
```bash
./scripts/dev.sh
```
- Runs FastAPI with `--reload` on `http://127.0.0.1:8420`.
- Runs Vite HMR dev server on `http://127.0.0.1:5173`.
- Opens Electron connected to Vite for instant live UI updates.
- Press `Ctrl+C` in the terminal to stop all three processes cleanly.
- *Windows:* `.\scripts\dev.ps1`.

### Option C: Web-Only Dev Mode (Browser Only, No Electron)
```bash
./scripts/dev.sh --web-only
```
- Starts FastAPI (`http://127.0.0.1:8420`) and Vite (`http://127.0.0.1:5173`).
- Open **http://127.0.0.1:5173** in Chrome, Arc, or Safari.
- *Windows:* `.\scripts\dev.ps1 -WebOnly`.

### Option D: Manual Launch (Step-by-Step)
If you ever want to run each piece in its own terminal tab:

```bash
# Terminal 1 — Backend API (from repo root)
cd backend && ./.venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8420 --reload
# (or with uv: uv run --project backend python -m uvicorn app.main:app --host 127.0.0.1 --port 8420 --reload)

# Terminal 2 — Frontend Vite dev server
npm --prefix frontend run dev -- --host 127.0.0.1 --port 5173

# Terminal 3 — Electron shell pointed at Vite
ELECTRON_DEV=1 ELECTRON_SKIP_BACKEND=1 npm --prefix desktop start
```

---

## 4. Running Tests & Build Checks

Run these anytime you make changes to verify everything stays healthy:

```bash
# 1. Full backend test suite
backend/.venv/bin/python -m pytest backend/tests -v
# (or with uv: uv run --project backend python -m pytest backend/tests -v)

# 2. Frontend TypeScript check + production bundle build
npm --prefix frontend run build

# 3. Desktop shell & shell script syntax checks
node --check desktop/main.js
node --check desktop/preload.js
bash -n scripts/setup.sh scripts/dev.sh scripts/start.sh
```

---

## 5. Optional Feature Setup

### Connecting Local & Remote GPU Models (DGX Spark, Docker, vLLM, Ollama & SSH Tunnels)
Learning Harness natively supports any OpenAI-compatible local or remote model endpoint alongside cloud CLIs: (step-by-step checklist and troubleshooting: **[CONNECTING_MODELS.md](CONNECTING_MODELS.md)**)
1. Open **Settings → Models & Connections** (bottom-left sidebar).
2. **Direct LAN / Docker / Tailscale / HTTPS Endpoint:** Click **+ Add Model Endpoint**, pick a quick template (*DGX Spark vLLM `:8000/v1`*, *Local Ollama `:11434/v1`*, *Docker OpenAI-Compat*, or *Remote Tailscale / HTTPS*), enter your Base URL, and click **Fetch Models & Test Connection** to auto-discover models and verify latency.
3. **Remote SSH Tunnel (DGX Spark or Off-Network GPU Box):**
   - Under **Remote SSH Tunnels**, click **+ Add SSH Tunnel**, enter your SSH Host (IP, hostname, Tailscale MagicDNS, or `~/.ssh/config` alias), key path (e.g. `~/.ssh/id_ed25519`), optional `ProxyJump` bastion, remote model port (e.g. `8000`), and local forward port (e.g. `18001`).
   - Click **Connect**, then click **Create Model Endpoint** on the tunnel card to link `http://127.0.0.1:18001/v1` directly into your Top Bar provider picker.
   - All active SSH tunnels are automatically terminated when Learning Harness quits.
4. **Task Model Routing:** Assign a default provider or override providers per task (Roadmap, Tutor, Code Review, Speaking Mode) at the bottom of **Models & Connections**.

### Using Real AI Subscriptions Instead of `mock`
1. Install and log into any supported CLI in your terminal:
   - **Claude Code:** verify with `claude --version`
   - **OpenAI Codex:** verify with `codex --version`
   - **Gemini CLI:** verify with `gemini --version`
2. Restart the app (or click the **Provider** dropdown in the top bar) and switch from `mock` to `claude`, `codex`, or `gemini`. You can even switch mid-conversation — the harness automatically hands off your context!

### Upgrading Speaking Mode (Phase 2C Voice)
Speaking Mode works immediately on macOS using **Browser Web Speech (STT)** + **macOS built-in `say` (WAV TTS)**. For fully offline local Whisper STT or neural TTS, you can optionally install them into `backend/.venv`:

```bash
# Apple Silicon Mac fast local Whisper STT:
backend/.venv/bin/pip install mlx-whisper

# Cross-platform CPU Whisper STT:
backend/.venv/bin/pip install faster-whisper

# Optional neural local TTS (Kokoro or Piper):
# Follow Kokoro-82M or Piper installation docs; the app detects them automatically
# under Voice Mode -> Settings (gear icon).
```

### Connecting `learning-mcp` to External MCP Clients (Optional)
The stdio MCP server can be launched directly via:
```bash
backend/.venv/bin/python -m app.mcp_server.server
```

---

## 6. Environment Variables

All variables are optional and have safe defaults:

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `HARNESS_PORT` | `8420` | Local FastAPI backend port |
| `VITE_PORT` | `5173` | Frontend dev server port (`dev.sh`) |
| `HARNESS_DEFAULT_PROVIDER` | `mock` | Default AI provider (`mock`, `claude`, `codex`, `gemini`) |
| `HARNESS_DB_PATH` | `data/learning_harness.db` | Custom path to SQLite database |
| `HARNESS_WORKSPACES_DIR` | `workspaces/` | Where hands-on coding lab files are created |
| `HARNESS_EXPORTS_DIR` | `exports/` | Where Obsidian Markdown exports are written |
| `HARNESS_REMINDER_POLL_SECONDS` | `15` | How often the backend checks for due study reminders |
| `HARNESS_VOICE_FAST_TTS` | unset (`0`) | Set to `1` to skip audio synthesis and return text-only chunks (used in fast tests) |
| `HARNESS_GODOT_BIN` | auto-detected (`/Applications/Godot.app` or `godot`) | Custom path to Godot 4 binary for running GDScript coding lab tests |
| `ELECTRON_DEV` | unset (`0`) | Set to `1` to load Vite dev server instead of `frontend/dist` |
| `ELECTRON_SKIP_BACKEND` | unset (`0`) | Set to `1` if you are already running FastAPI manually |
| `HARNESS_API_TOKEN` | random per launch | Secret the desktop app attaches to every backend request (`X-Harness-Token`). Electron generates it and passes it to the backend it starts. Set it yourself, to the same value for both, only if you start the backend by hand and then run the packaged (`file://`) app against it |
| `HARNESS_ALLOWED_ORIGINS` | unset | Extra browser origins allowed to call the API, comma-separated, exact match (`http://127.0.0.1:5173` and `http://localhost:5173` are always allowed). `dev.sh`/`dev.ps1` set it from `VITE_PORT` |
| `HARNESS_ALLOWED_HOSTS` | unset | Extra `Host` names the API accepts besides `127.0.0.1`, `localhost`, `[::1]` (the test suite adds `testserver`) |

---

## 7. Quick Troubleshooting (macOS)

- **"Electron failed to install correctly" when launching `./scripts/start.sh`:**
  Re-run `./scripts/setup.sh`. On npm 11 / Node 26, Electron's postinstall script may not unpack `Electron.app` automatically — `setup.sh` detects this and extracts the cached macOS zip for you.
- **Port `8420` already in use:**
  Run with a different port (`HARNESS_PORT=8421 ./scripts/start.sh`) or check what's using it with `lsof -i :8420`.
- **Microphone not working in Speaking Mode:**
  Open **macOS System Settings → Privacy & Security → Microphone** and allow Electron (or Terminal/iTerm if launched from a terminal).
- **Notifications not showing on macOS:**
  Open **macOS System Settings → Notifications** and enable notifications for **Electron** (or **Learning Agent Harness** once packaged). Test immediately via **Reminders → Send Test Notification**.
- **API calls fail with `403 Origin not allowed` or `Desktop token missing or invalid`:**
  The backend only answers its own UI. In a browser, use the Vite URL on the port the backend knows (set `HARNESS_ALLOWED_ORIGINS` for a custom port). For the packaged app, quit any backend you started by hand so Electron can start its own, or give both the same `HARNESS_API_TOKEN`.
- **Closing the window didn't quit the app:**
  That's intentional! Closing the window hides it to the macOS Menu Bar tray so study reminders keep firing. Click the Menu Bar icon → **Quit** (or press `Cmd+Q`) to exit completely.
