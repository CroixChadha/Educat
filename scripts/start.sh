#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
FRONTEND_DIR="$ROOT_DIR/frontend"
DESKTOP_DIR="$ROOT_DIR/desktop"

if [[ "$(uname -s)" == "Darwin" ]]; then
  export PATH="/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
fi

REBUILD=0
for arg in "$@"; do
  case "$arg" in
    --rebuild)
      REBUILD=1
      ;;
    -h|--help)
      cat <<'EOF'
Usage: ./scripts/start.sh [--rebuild]

Builds the production frontend bundle if missing (or when --rebuild is passed)
and launches the Electron desktop app, which automatically manages the local
FastAPI backend.

Options:
  --rebuild     Force rebuilding frontend/dist before launch.
  -h, --help    Show this help message.
EOF
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      echo "Run './scripts/start.sh --help' for usage." >&2
      exit 1
      ;;
  esac
done

if [[ "$REBUILD" -eq 1 || ! -f "$FRONTEND_DIR/dist/index.html" ]]; then
  echo "==> Building frontend production bundle..."
  npm --prefix "$FRONTEND_DIR" run build
fi

echo "==> Launching Learning Agent Harness desktop app..."
exec npm --prefix "$DESKTOP_DIR" start
