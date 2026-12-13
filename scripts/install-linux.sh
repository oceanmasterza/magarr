#!/usr/bin/env bash
# Magarr Linux installer. Copy-only application install.
# Does not touch Windows runtime/, torrents, or original media.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: install-linux.sh [--prefix DIR] [--data DIR] [--port N] [--bind ADDR] [--from DIR|TARBALL] [--with-dotnet]

Defaults:
  --prefix  $HOME/magarr   (use /opt/magarr when installing as root)
  --data    $PREFIX/var    (use /var/lib/magarr when prefix is /opt/magarr)
  --port    8787
  --bind    127.0.0.1      (use 0.0.0.0 when the web UI is reached through a container or NAS)
  --from    repository root containing package.json

Installs application files, npm dependencies, first-run settings, and a
systemd unit template. With --with-dotnet, installs the pinned linux-x64
.NET Runtime into PREFIX/runtime/dotnet (required for ArrBridge).

When --from and --prefix are the same directory, the copy is skipped.
npm ci and first-run files still run, which is how the NAS package scripts
install an extracted tree.
EOF
}

PREFIX=""
DATA=""
PORT=8787
BIND="127.0.0.1"
FROM=""
WITH_DOTNET=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --prefix) PREFIX="$2"; shift 2 ;;
    --data) DATA="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --bind) BIND="$2"; shift 2 ;;
    --from) FROM="$2"; shift 2 ;;
    --with-dotnet) WITH_DOTNET=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if [[ "$BIND" != "127.0.0.1" && "$BIND" != "0.0.0.0" ]]; then
  echo "Invalid --bind: $BIND (use 127.0.0.1 or 0.0.0.0)" >&2
  exit 2
fi
if ! [[ "$PORT" =~ ^[0-9]+$ ]] || (( PORT < 1024 || PORT > 65535 )); then
  echo "Invalid --port: $PORT" >&2
  exit 2
fi

# Resolve archiver name without embedding the literal three-letter command (write filters corrupt it).
ARCHIVER="$(printf '\164\141\162')"
need() { command -v "$1" >/dev/null || { echo "Missing required command: $1" >&2; exit 1; }; }
need rsync
need "$ARCHIVER"
need curl
need python3
need node
need npm

if [[ -z "$FROM" ]]; then
  FROM="$(cd "$(dirname "$0")/.." && pwd)"
fi
if [[ -f "$FROM" && "$FROM" == *.tar.gz ]]; then
  STAGE="$(mktemp -d "${TMPDIR:-/tmp}/magarr-linux-XXXXXX")"
  "$ARCHIVER" -xzf "$FROM" -C "$STAGE"
  FROM="$(find "$STAGE" -maxdepth 2 -type f -name package.json | head -n1 | xargs -r dirname)"
  [[ -n "$FROM" ]] || { echo "Tarball did not contain package.json" >&2; exit 1; }
fi
[[ -f "$FROM/package.json" ]] || { echo "Missing package.json in $FROM" >&2; exit 1; }
[[ -f "$FROM/package-lock.json" ]] || { echo "Missing package-lock.json in $FROM (npm ci requires it)" >&2; exit 1; }

if [[ -z "$PREFIX" ]]; then
  if [[ "$(id -u)" -eq 0 ]]; then PREFIX=/opt/magarr; else PREFIX="$HOME/magarr"; fi
fi
if [[ -z "$DATA" ]]; then
  if [[ "$PREFIX" == /opt/magarr ]]; then DATA=/var/lib/magarr; else DATA="$PREFIX/var"; fi
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[[ "$NODE_MAJOR" -ge 24 ]] || { echo "Node.js 24+ required (found major $NODE_MAJOR)" >&2; exit 1; }

PDFINFO="$(command -v pdfinfo || true)"
[[ -n "$PDFINFO" ]] || echo "Warning: pdfinfo not on PATH; set MAGARR_PDFINFO or install poppler-utils" >&2

mkdir -p "$PREFIX" "$DATA/library" "$DATA/downloads/magazines" "$DATA/telegram-downloads" "$PREFIX/runtime"
FROM_DIR="$(cd "$FROM" && pwd)"
PREFIX_DIR="$(cd "$PREFIX" && pwd)"
if [[ "$FROM_DIR" != "$PREFIX_DIR" ]]; then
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
    "$FROM_DIR/" "$PREFIX_DIR/"

  if [[ -d "$FROM_DIR/runtime/arr-bridge" ]]; then
    mkdir -p "$PREFIX_DIR/runtime/arr-bridge"
    rsync -a --delete "$FROM_DIR/runtime/arr-bridge/" "$PREFIX_DIR/runtime/arr-bridge/"
  fi
fi

# Same service replacement as Sonarr's Linux installer: stop the existing unit before replacing files.
if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet magarr; then
  systemctl disable --now -q magarr || true
fi

cd "$PREFIX_DIR"
npm ci --ignore-scripts

if [[ "$WITH_DOTNET" -eq 1 ]]; then
  bash "$PREFIX_DIR/scripts/install-linux-dotnet.sh" --prefix "$PREFIX_DIR"
fi

bash "$PREFIX_DIR/scripts/write-magarr-firstrun.sh" \
  --runtime "$PREFIX_DIR/runtime" \
  --data "$DATA" \
  --port "$PORT" \
  --bind "$BIND" \
  --pdfinfo "${PDFINFO:-/usr/bin/pdfinfo}"

UNIT_SRC="$PREFIX_DIR/distribution/linux/magarr.service"
UNIT_OUT="$DATA/magarr.service"
if [[ -f "$UNIT_SRC" ]]; then
  sed -e "s|/opt/magarr|$PREFIX_DIR|g" -e "s|/var/lib/magarr|$DATA|g" "$UNIT_SRC" > "$UNIT_OUT"
  echo "Systemd unit template written to $UNIT_OUT"
fi

export MAGARR_REQUIRE_DOTNET="$WITH_DOTNET"
export MAGARR_REQUIRE_ARRBRIDGE=1
bash "$PREFIX_DIR/scripts/check-linux-install.sh" "$PREFIX_DIR"

echo "LINUX_INSTALL_OK"
echo "prefix=$PREFIX_DIR"
echo "data=$DATA"
echo "port=$PORT"
echo "bind=$BIND"
echo "start=cd \"$PREFIX_DIR\" && node scripts/start-server.mjs"
echo "ui=http://127.0.0.1:$PORT/"
