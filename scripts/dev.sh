#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
FRONTEND_DIR="$ROOT_DIR/frontend"
DESKTOP_DIR="$ROOT_DIR/desktop"

if [[ "$(uname -s)" == "Darwin" ]]; then
  export PATH="/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
fi

WEB_ONLY=0
for arg in "$@"; do
  case "$arg" in
    --web-only)
      WEB_ONLY=1
      ;;
    -h|--help)
      cat <<'EOF'
Usage: ./scripts/dev.sh [--web-only]

Starts the FastAPI backend (with hot reload), Vite frontend dev server,
and the Electron desktop shell.

Options:
  --web-only    Start only the FastAPI backend and Vite dev server (no Electron).
  -h, --help    Show this help message.
EOF
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      echo "Run './scripts/dev.sh --help' for usage." >&2
      exit 1
      ;;
  esac
done

HARNESS_PORT="${HARNESS_PORT:-8420}"
VITE_PORT="${VITE_PORT:-5173}"
BACKEND_URL="http://127.0.0.1:${HARNESS_PORT}"
FRONTEND_URL="http://127.0.0.1:${VITE_PORT}"
# The backend only accepts browser requests from known origins (default :5173).
export HARNESS_ALLOWED_ORIGINS="${HARNESS_ALLOWED_ORIGINS:-http://127.0.0.1:${VITE_PORT},http://localhost:${VITE_PORT}}"

BACKEND_PID=""
VITE_PID=""
ELECTRON_PID=""
CLEANED_UP=0

terminate_tree() {
  local pid="$1"
  if [[ -z "$pid" ]]; then
    return 0
  fi
  if kill -0 "$pid" 2>/dev/null; then
    if command -v pkill >/dev/null 2>&1; then
      pkill -TERM -P "$pid" 2>/dev/null || true
    fi
    kill -TERM "$pid" 2>/dev/null || true
  fi
}

cleanup() {
  if [[ "$CLEANED_UP" -eq 1 ]]; then
    return 0
  fi
  CLEANED_UP=1
  echo ""
  echo "==> Shutting down development servers..."
  terminate_tree "$ELECTRON_PID"
  terminate_tree "$VITE_PID"
  terminate_tree "$BACKEND_PID"

  # Brief grace period before forcing any lingering processes
  sleep 0.5
  for pid in "$ELECTRON_PID" "$VITE_PID" "$BACKEND_PID"; do
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      if command -v pkill >/dev/null 2>&1; then
        pkill -KILL -P "$pid" 2>/dev/null || true
      fi
      kill -KILL "$pid" 2>/dev/null || true
    fi
  done
  wait 2>/dev/null || true
}

trap cleanup INT TERM EXIT

wait_for_url() {
  local url="$1"
  local label="$2"
  local max_attempts="${3:-60}"
  local attempt=0

  while [[ "$attempt" -lt "$max_attempts" ]]; do
    if command -v curl >/dev/null 2>&1; then
      if curl -fsS --max-time 1 "$url" >/dev/null 2>&1; then
        return 0
      fi
    else
      if python3 -c "import urllib.request, sys; urllib.request.urlopen(sys.argv[1], timeout=1)" "$url" >/dev/null 2>&1; then
        return 0
      fi
    fi
    attempt=$((attempt + 1))
    sleep 0.5
  done

  echo "WARN: Timed out waiting for $label at $url" >&2
  return 1
}

# 1. Start FastAPI backend with reload
echo "==> Starting FastAPI backend on $BACKEND_URL..."
if command -v uv >/dev/null 2>&1 && [[ -f "$BACKEND_DIR/pyproject.toml" ]]; then
  (
    cd "$BACKEND_DIR"
    exec uv run --project "$BACKEND_DIR" python -m uvicorn app.main:app \
      --host 127.0.0.1 --port "$HARNESS_PORT" --reload
  ) &
  BACKEND_PID=$!
elif [[ -x "$BACKEND_DIR/.venv/bin/python" ]]; then
  (
    cd "$BACKEND_DIR"
    exec "$BACKEND_DIR/.venv/bin/python" -m uvicorn app.main:app \
      --host 127.0.0.1 --port "$HARNESS_PORT" --reload
  ) &
  BACKEND_PID=$!
else
  echo "ERROR: Neither uv nor backend/.venv/bin/python found. Run ./scripts/setup.sh first." >&2
  exit 1
fi

wait_for_url "${BACKEND_URL}/api/health" "FastAPI backend" 40 || true

# 2. Start Vite frontend dev server
echo "==> Starting Vite frontend on $FRONTEND_URL..."
npm --prefix "$FRONTEND_DIR" run dev -- --host 127.0.0.1 --port "$VITE_PORT" &
VITE_PID=$!

wait_for_url "$FRONTEND_URL" "Vite dev server" 40 || true

if [[ "$WEB_ONLY" -eq 1 ]]; then
  echo ""
  echo "==> Web-only dev mode running:"
  echo "    Frontend: $FRONTEND_URL"
  echo "    Backend:  $BACKEND_URL"
  echo "    Press Ctrl+C to stop."
  wait "$BACKEND_PID" "$VITE_PID"
  exit 0
fi

# 3. Start Electron desktop shell pointing at Vite (reusing our running backend)
echo "==> Launching Electron desktop shell..."
ELECTRON_DEV=1 \
ELECTRON_SKIP_BACKEND=1 \
HARNESS_PORT="$HARNESS_PORT" \
FRONTEND_DEV_URL="$FRONTEND_URL" \
npm --prefix "$DESKTOP_DIR" start &
ELECTRON_PID=$!

wait "$ELECTRON_PID"
