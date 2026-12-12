#!/usr/bin/env bash
# Phase-2 smoke: install-linux.sh into an isolated prefix and prove HTTP + import list.
set -euo pipefail
export PATH="${HOME}/.local/node/bin:${HOME}/.local/poppler/usr/bin:${PATH:-}"
export LD_LIBRARY_PATH="${HOME}/.local/poppler/usr/lib/x86_64-linux-gnu:${LD_LIBRARY_PATH:-}"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${MAGARR_PORT:-8793}"
PREFIX="${MAGARR_LINUX_PREFIX:-$HOME/magarr-phase2-install-$PORT}"

cd "$ROOT"
sed -i 's/\r$//' scripts/install-linux.sh || true
chmod +x scripts/install-linux.sh
bash scripts/install-linux.sh --prefix "$PREFIX" --port "$PORT"
cd "$PREFIX"
node scripts/start-server.mjs >start.log 2>&1 &
PID=$!
cleanup() { kill "$PID" 2>/dev/null || true; wait "$PID" 2>/dev/null || true; }
trap cleanup EXIT

ok=0
for _ in $(seq 1 60); do
  if curl -fsS --max-time 2 "http://127.0.0.1:${PORT}/" | grep -qi magarr; then
    ok=1
    break
  fi
  if ! kill -0 "$PID" 2>/dev/null; then
    echo "server exited early"
    tail -n 80 start.log || true
    exit 1
  fi
  sleep 0.5
done
[[ "$ok" -eq 1 ]]

TOKEN="$(tr -d '\n' < runtime/api-token)"
curl -fsS --max-time 5 -H "Authorization: Bearer ${TOKEN}" "http://127.0.0.1:${PORT}/api/v1/import-lists"
echo
grep -q 'Magarr API listening' start.log
echo "LINUX_PHASE2_INSTALL_OK prefix=${PREFIX} port=${PORT}"
