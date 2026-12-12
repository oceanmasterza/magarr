#!/usr/bin/env bash
# Isolated Magarr start on Linux/WSL. Does not touch the live Windows runtime/.
set -euo pipefail
export PATH="${HOME}/.local/node/bin:${HOME}/.local/poppler/usr/bin:${PATH:-}"
export LD_LIBRARY_PATH="${HOME}/.local/poppler/usr/lib/x86_64-linux-gnu:${LD_LIBRARY_PATH:-}"

SRC="$(cd "$(dirname "$0")/.." && pwd)"
if [[ "$SRC" == /mnt/c/* ]]; then
  SRC=/mnt/c/Dev/Magarr
fi
DEST="${MAGARR_LINUX_SMOKE_ROOT:-$HOME/magarr-linux-smoke}"
PDFINFO="${MAGARR_PDFINFO:-$HOME/.local/poppler/usr/bin/pdfinfo}"
PORT="${MAGARR_PORT:-8791}"
LOG="$DEST/smoke.log"

command -v rsync >/dev/null
command -v node >/dev/null
command -v curl >/dev/null
test -x "$PDFINFO"

rm -rf "$DEST"
mkdir -p "$DEST" "$DEST/library" "$DEST/downloads/magazines" "$DEST/runtime"
rsync -a --delete \
  --exclude '.git/' \
  --exclude 'runtime/' \
  --exclude 'library/' \
  --exclude 'downloads/' \
  --exclude 'telegram-downloads/' \
  --exclude 'node_modules/' \
  --exclude 'tmp/' \
  --exclude 'output/' \
  --exclude 'assessment/private/' \
  --exclude 'assessment/upstream/' \
  --exclude '.magarr-installer/' \
  --exclude 'deploy.local.json' \
  "$SRC/" "$DEST/"

cd "$DEST"
npm ci --ignore-scripts
if [ -d "$SRC/runtime/arr-bridge" ]; then
  mkdir -p runtime/arr-bridge
  cp -a "$SRC/runtime/arr-bridge/." runtime/arr-bridge/
fi

cat > runtime/settings.json <<EOF
{
  "port": $PORT,
  "bindAddress": "127.0.0.1",
  "pdfinfo": "$PDFINFO",
  "downloadRoot": "$DEST/downloads/magazines",
  "libraryRoot": "$DEST/library"
}
EOF
python3 - <<'PY' > runtime/api-token
import secrets
print(secrets.token_hex(32), end='')
PY
chmod 600 runtime/api-token runtime/settings.json

node scripts/start-server.mjs >"$LOG" 2>&1 &
PID=$!
cleanup() {
  kill "$PID" 2>/dev/null || true
  wait "$PID" 2>/dev/null || true
}
trap cleanup EXIT

ok=0
for _ in $(seq 1 40); do
  if curl -fsS --max-time 2 "http://127.0.0.1:$PORT/" | head -c 200 | grep -qi magarr; then
    ok=1
    break
  fi
  if ! kill -0 "$PID" 2>/dev/null; then
    echo "server exited early"
    tail -n 80 "$LOG" || true
    exit 1
  fi
  sleep 0.5
done

if [ "$ok" -ne 1 ]; then
  echo "server did not become ready"
  tail -n 80 "$LOG" || true
  exit 1
fi

curl -fsS --max-time 5 -o /tmp/magarr-linux-home.html "http://127.0.0.1:$PORT/"
grep -qi '<title>Magarr' /tmp/magarr-linux-home.html
"$PDFINFO" -v 2>&1 | head -1
echo "LINUX_SMOKE_OK port=$PORT"
wc -c /tmp/magarr-linux-home.html
tail -n 5 "$LOG"
