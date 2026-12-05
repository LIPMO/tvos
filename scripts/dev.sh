#!/bin/bash
# Run the GlaceOS interface in development mode (simulated system), then open
# http://127.0.0.1:8787 in Chromium/Chrome at 1920x1080 (F11). The keyboard
# stands in for the controller: arrows, Enter = A, Escape = B, Home = Guide.
# The phone remote is on http://127.0.0.1:8788 (--remote-host 0.0.0.0 to try
# it from a real phone).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VENV="${GLACE_VENV:-$ROOT/.venv}"
if [ ! -x "$VENV/bin/python" ]; then
    python3 -m venv "$VENV"
    "$VENV/bin/pip" install -q aiohttp qrcode pytest
    "$VENV/bin/pip" install -q evdev 2>/dev/null || echo "(evdev not installed: controllers only work through the browser)"
fi
cd "$ROOT"
exec "$VENV/bin/python" -m glace --dev "$@"
