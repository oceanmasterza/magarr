#!/usr/bin/env bash
# Start Magarr with state on volumes. Does not delete an existing library.
set -euo pipefail

APP="${MAGARR_APP:-/opt/magarr}"
DATA="${MAGARR_DATA:-/data}"
RUNTIME="$APP/runtime"
PORT="${MAGARR_PORT:-8787}"
PDFINFO="${MAGARR_PDFINFO:-/usr/bin/pdfinfo}"

if ! [[ "$PORT" =~ ^[1-9][0-9]{3,4}$ ]] || (( PORT < 1024 || PORT > 65535 )); then
  echo "Invalid MAGARR_PORT: $PORT" >&2
  exit 1
fi
if [[ ! -x "$PDFINFO" ]]; then
  echo "pdfinfo is not executable: $PDFINFO" >&2
  exit 1
fi

mkdir -p "$RUNTIME" "$APP/telegram-downloads"
# Replace stale binaries on image upgrades, not settings or databases.
rsync -rcp /opt/magarr-seed/runtime/{arr-bridge,dotnet} "$RUNTIME/"

bash "$APP/scripts/write-magarr-firstrun.sh" \
  --runtime "$RUNTIME" \
  --data "$DATA" \
  --port "$PORT" \
  --bind 0.0.0.0 \
  --pdfinfo "$PDFINFO"

chown -R magarr:magarr "$RUNTIME"
chown magarr:magarr "$APP/telegram-downloads" "$DATA/library" "$DATA/downloads" "$DATA/downloads/magazines"
cd "$APP"
exec setpriv --reuid=magarr --regid=magarr --init-groups node "$APP/scripts/start-server.mjs"
