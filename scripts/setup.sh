#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
FRONTEND_DIR="$ROOT_DIR/frontend"
DESKTOP_DIR="$ROOT_DIR/desktop"

# Ensure common macOS user/Homebrew binary paths are discoverable
if [[ "$(uname -s)" == "Darwin" ]]; then
  export PATH="/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
fi

echo "==> Learning Agent Harness Setup"
echo "    Workspace: $ROOT_DIR"

# 1. Check Node.js & npm
if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "ERROR: node and npm are required (Node 20+ recommended)." >&2
  if [[ "$(uname -s)" == "Darwin" ]]; then
    echo "       Install via Homebrew: brew install node" >&2
  fi
  exit 1
fi
echo "==> Node $(node -v) / npm $(npm -v)"

# 2. Setup Python backend (prefer uv, gracefully fall back to python3 + .venv)
if [[ -f "$BACKEND_DIR/pyproject.toml" ]]; then
  if command -v uv >/dev/null 2>&1; then
    echo "==> Syncing backend Python dependencies with uv..."
    uv sync --project "$BACKEND_DIR"
  else
    echo "TIP: Install uv for faster Python dependency management: brew install uv"
    PYTHON_BIN=""
    for candidate in python3.13 python3.12 python3; do
      if command -v "$candidate" >/dev/null 2>&1; then
        PYTHON_BIN="$(command -v "$candidate")"
        break
      fi
    done

    if [[ -z "$PYTHON_BIN" ]]; then
      echo "ERROR: Neither uv nor python3 (3.12+) was found." >&2
      echo "       Install via Homebrew: brew install uv" >&2
      exit 1
    fi

    echo "==> Using $PYTHON_BIN ($("$PYTHON_BIN" --version 2>&1)) with backend/.venv..."
    if [[ ! -x "$BACKEND_DIR/.venv/bin/python" ]]; then
      "$PYTHON_BIN" -m venv "$BACKEND_DIR/.venv"
    fi

    VENV_PYTHON="$BACKEND_DIR/.venv/bin/python"
    "$VENV_PYTHON" -m pip install --upgrade pip
    if ! "$VENV_PYTHON" -m pip install -e "$BACKEND_DIR[dev]"; then
      "$VENV_PYTHON" -m pip install -e "$BACKEND_DIR"
    fi
  fi
else
  echo "WARN: $BACKEND_DIR/pyproject.toml not found; skipping Python backend setup."
fi

# 3. Install frontend npm dependencies
if [[ -f "$FRONTEND_DIR/package.json" ]]; then
  echo "==> Installing frontend dependencies..."
  npm --prefix "$FRONTEND_DIR" install
else
  echo "WARN: $FRONTEND_DIR/package.json not found; skipping frontend install."
fi

# 4. Install desktop Electron shell dependencies
if [[ -f "$DESKTOP_DIR/package.json" ]]; then
  echo "==> Installing desktop shell dependencies..."
  npm --prefix "$DESKTOP_DIR" install

  # Ensure Electron binary is extracted (npm 11 allowScripts / Node 26 extract-zip guard)
  ELECTRON_DIR="$DESKTOP_DIR/node_modules/electron"
  if [[ -d "$ELECTRON_DIR" && ! -f "$ELECTRON_DIR/path.txt" ]]; then
    echo "==> Ensuring Electron desktop binary is installed..."
    node "$ELECTRON_DIR/install.js" || true
    if [[ "$(uname -s)" == "Darwin" && ! -f "$ELECTRON_DIR/path.txt" ]]; then
      ELECTRON_VER="$(node -p "require('$ELECTRON_DIR/package.json').version" 2>/dev/null || true)"
      CACHED_ZIP="$(find "$HOME/Library/Caches/electron" -name "electron-v${ELECTRON_VER}-darwin-*.zip" 2>/dev/null | head -n 1 || true)"
      if [[ -n "$CACHED_ZIP" ]]; then
        echo "==> Extracting cached Electron bundle ($CACHED_ZIP)..."
        mkdir -p "$ELECTRON_DIR/dist"
        unzip -q -o "$CACHED_ZIP" -d "$ELECTRON_DIR/dist"
        printf 'Electron.app/Contents/MacOS/Electron' > "$ELECTRON_DIR/path.txt"
      fi
    fi
  fi
else
  echo "WARN: $DESKTOP_DIR/package.json not found; skipping desktop install."
fi

# 5. Report optional subscription CLI availability
echo ""
echo "==> Subscription CLI detection (built-in 'mock' provider always works offline):"
for cli in claude gemini codex; do
  if command -v "$cli" >/dev/null 2>&1; then
    echo "    [ok]      $cli -> $(command -v "$cli")"
  else
    echo "    [missing] $cli (optional)"
  fi
done

echo ""
echo "==> Setup complete!"
echo "    Dev mode:        ./scripts/dev.sh"
echo "    Web-only dev:    ./scripts/dev.sh --web-only"
echo "    Desktop launch:  ./scripts/start.sh"
