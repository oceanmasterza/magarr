#!/usr/bin/env bash
# Magarr Linux install helper (phase 2). Copy-only application install.
# Does not touch Windows runtime/, torrents, or original media.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: install-linux.sh [--prefix DIR] [--data DIR] [--port N] [--from DIR|TARBALL] [--with-dotnet]

Defaults:
  --prefix  $HOME/magarr   (use /opt/magarr when installing as root)
  --data    $PREFIX/var    (use /var/lib/magarr when prefix is /opt/magarr)
  --port    8787
  --from    repository root containing package.json

Installs application files, npm dependencies, empty runtime settings, and an
optional systemd unit template under distribution/linux/magarr.service.
With --with-dotnet, downloads the pinned linux-x64 .NET Runtime into
PREFIX/runtime/dotnet (required for ArrBridge indexer parsing).
EOF
}

PREFIX=""
DATA=""
PORT=8787
FROM=""
WITH_DOTNET=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --prefix) PREFIX="$2"; shift 2 ;;
    --data) DATA="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --from) FROM="$2"; shift 2 ;;
    --with-dotnet) WITH_DOTNET=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if [[ -z "$FROM" ]]; then
  FROM="$(cd "$(dirname "$0")/.." && pwd)"
fi
if [[ -f "$FROM" && "$FROM" == *.tar.gz ]]; then
  STAGE="$(mktemp -d "${TMPDIR:-/tmp}/magarr-linux-XXXXXX")"
  tar -xzf "$FROM" -C "$STAGE"
  FROM="$(find "$STAGE" -maxdepth 2 -type f -name package.json | head -n1 | xargs -r dirname)"
  [[ -n "$FROM" ]] || { echo "Tarball did not contain package.json" >&2; exit 1; }
fi
[[ -f "$FROM/package.json" ]] || { echo "Missing package.json in $FROM" >&2; exit 1; }

if [[ -z "$PREFIX" ]]; then
  if [[ "$(id -u)" -eq 0 ]]; then PREFIX=/opt/magarr; else PREFIX="$HOME/magarr"; fi
fi
if [[ -z "$DATA" ]]; then
  if [[ "$PREFIX" == /opt/magarr ]]; then DATA=/var/lib/magarr; else DATA="$PREFIX/var"; fi
fi

command -v node >/dev/null
command -v npm >/dev/null
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[[ "$NODE_MAJOR" -ge 24 ]] || { echo "Node.js 24+ required" >&2; exit 1; }

PDFINFO="$(command -v pdfinfo || true)"
[[ -n "$PDFINFO" ]] || echo "Warning: pdfinfo not on PATH; set MAGARR_PDFINFO or install poppler-utils" >&2

mkdir -p "$PREFIX" "$DATA/library" "$DATA/downloads/magazines" "$DATA/telegram-downloads" "$PREFIX/runtime"
# Keep data directories when they live under the prefix (default user layout uses $PREFIX/var).
rsync -a --delete \
  --exclude '.git/' \
  --exclude 'runtime/' \
  --exclude 'var/' \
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
  "$FROM/" "$PREFIX/"

# ArrBridge release is Windows-built managed IL; native SQLite RIDs include linux-x64.
if [[ -d "$FROM/runtime/arr-bridge" ]]; then
  mkdir -p "$PREFIX/runtime/arr-bridge"
  rsync -a --delete "$FROM/runtime/arr-bridge/" "$PREFIX/runtime/arr-bridge/"
fi

cd "$PREFIX"
npm ci --ignore-scripts

if [[ "$WITH_DOTNET" -eq 1 ]]; then
  bash "$PREFIX/scripts/install-linux-dotnet.sh" --prefix "$PREFIX"
fi

if [[ ! -f runtime/settings.json ]]; then
  cat > runtime/settings.json <<EOF
{
  "port": $PORT,
  "bindAddress": "127.0.0.1",
  "pdfinfo": "${PDFINFO:-/usr/bin/pdfinfo}",
  "downloadRoot": "$DATA/downloads/magazines",
  "libraryRoot": "$DATA/library"
}
EOF
  chmod 600 runtime/settings.json
fi
if [[ ! -f runtime/api-token ]]; then
  python3 - <<'PY' > runtime/api-token
import secrets
print(secrets.token_hex(32), end='')
PY
  chmod 600 runtime/api-token
fi
mkdir -p runtime/connection-secrets
if [[ ! -f runtime/connection-secrets/import-lists.json ]]; then
  cat > runtime/connection-secrets/import-lists.json <<'EOF'
{
  "revision": 0,
  "items": [
    {
      "id": "magarr-mainstream",
      "name": "Magarr mainstream catalogue",
      "url": "https://magarr.media/catalogue/mainstream-v1.json",
      "enabled": false,
      "autoImport": false,
      "intervalMinutes": 1440,
      "exclusions": []
    }
  ]
}
EOF
  chmod 600 runtime/connection-secrets/import-lists.json
fi

UNIT_SRC="$PREFIX/distribution/linux/magarr.service"
UNIT_OUT="$DATA/magarr.service"
if [[ -f "$UNIT_SRC" ]]; then
  sed -e "s|/opt/magarr|$PREFIX|g" -e "s|/var/lib/magarr|$DATA|g" "$UNIT_SRC" > "$UNIT_OUT"
  echo "Systemd unit template written to $UNIT_OUT"
  echo "Root install example: sudo install -m 644 $UNIT_OUT /etc/systemd/system/magarr.service && sudo systemctl daemon-reload"
fi

ARR_STATUS=missing
DOTNET_STATUS=missing
[[ -f "$PREFIX/runtime/arr-bridge/ArrBridge.dll" ]] && ARR_STATUS=present
[[ -x "$PREFIX/runtime/dotnet/dotnet" ]] && DOTNET_STATUS=present

cat <<EOF
LINUX_INSTALL_OK
prefix=$PREFIX
data=$DATA
port=$PORT
start=cd "$PREFIX" && node scripts/start-server.mjs
ui=http://127.0.0.1:$PORT/
catalogue=disabled Magarr mainstream import list preconfigured
arrBridge=$ARR_STATUS
dotnet=$DOTNET_STATUS
EOF
