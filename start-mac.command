#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

echo "============================================================"
echo "  Cross-Stitch Studio — Starting Up..."
echo "============================================================"
echo ""

if ! command -v python3 >/dev/null 2>&1; then
  echo "[!] Python 3 was not found on this computer."
  echo "Please install Python 3 from https://www.python.org/downloads/ and run this again."
  read -r -p "Press Enter to close..."
  exit 1
fi

if [ -x ".venv/bin/python3" ]; then
  PY_CMD=".venv/bin/python3"
elif python3 -c "import PIL, numpy" >/dev/null 2>&1; then
  PY_CMD="python3"
else
  echo "First-time setup: creating local environment and installing"
  echo "Pillow and NumPy (requires internet once, takes ~20 seconds)..."
  echo ""
  python3 -m venv .venv
  PY_CMD=".venv/bin/python3"
  "$PY_CMD" -m pip install --upgrade pip >/dev/null 2>&1 || true
  "$PY_CMD" -m pip install -r requirements.txt
fi

"$PY_CMD" server.py "$@"
echo ""
read -r -p "Server stopped. Press Enter to close..."
