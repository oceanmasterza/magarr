#!/usr/bin/env bash
# Start Magarr with state on volumes. Does not delete an existing library.
set -euo pipefail

APP=/opt/magarr
DATA="${MAGARR_DATA:-/data}"
RUNTIME="$APP/runtime"
PORT="${MAGARR_PORT:-8787}"
PDFINFO="${MAGARR_PDFINFO:-/usr/bin/pdfinfo}"

if ! [[ "$PORT" =~ ^[0-9]+$ ]] || (( PORT < 1024 || PORT > 65535 )); then
  echo "Invalid MAGARR_PORT: $PORT" >&2
  exit 1
fi
if [[ ! -x "$PDFINFO" ]]; then
  echo "pdfinfo is not executable: $PDFINFO" >&2
  exit 1
fi

mkdir -p "$RUNTIME" "$DATA/library" "$DATA/downloads/magazines" "$DATA/telegram-downloads"

if [[ ! -x "$RUNTIME/dotnet/dotnet" && -x /opt/magarr-seed/runtime/dotnet/dotnet ]]; then
  mkdir -p "$RUNTIME/dotnet"
  cp -a /opt/magarr-seed/runtime/dotnet/. "$RUNTIME/dotnet/"
  echo "Seeded pinned .NET runtime onto the volume"
fi
if [[ ! -f "$RUNTIME/arr-bridge/ArrBridge.dll" && -f /opt/magarr-seed/runtime/arr-bridge/ArrBridge.dll ]]; then
  mkdir -p "$RUNTIME/arr-bridge"
  cp -a /opt/magarr-seed/runtime/arr-bridge/. "$RUNTIME/arr-bridge/"
  echo "Seeded ArrBridge onto the volume"
fi

bash "$APP/scripts/write-magarr-firstrun.sh" \
  --runtime "$RUNTIME" \
  --data "$DATA" \
  --port "$PORT" \
  --bind 0.0.0.0 \
  --pdfinfo "$PDFINFO"

chown -R magarr:magarr "$RUNTIME" "$DATA"
cd "$APP"
exec setpriv --reuid=magarr --regid=magarr --init-groups node "$APP/scripts/start-server.mjs"
