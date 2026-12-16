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
  --port    8786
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
PORT=8786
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
if ! [[ "$PORT" =~ ^[1-9][0-9]{3,4}$ ]] || (( PORT < 1024 || PORT > 65535 )); then
  echo "Invalid --port: $PORT" >&2
  exit 2
fi

need() { command -v "$1" >/dev/null || { echo "Missing required command: $1" >&2; exit 1; }; }
need rsync
need tar
need curl
need python3
need node
need npm

if [[ -z "$FROM" ]]; then
  FROM="$(cd "$(dirname "$0")/.." && pwd)"
fi
if [[ -f "$FROM" && "$FROM" == *.tar.gz ]]; then
  STAGE="$(mktemp -d "${TMPDIR:-/tmp}/magarr-linux-XXXXXX")"
  trap 'rm -rf "$STAGE"' EXIT
  tar -xzf "$FROM" -C "$STAGE"
  manifest="$(find "$STAGE" -maxdepth 2 -type f -name package.json -print -quit)"
  [[ -n "$manifest" ]] || { echo "Tarball did not contain package.json" >&2; exit 1; }
  FROM="$(dirname "$manifest")"
fi
[[ -f "$FROM/package.json" ]] || { echo "Missing package.json in $FROM" >&2; exit 1; }
[[ -f "$FROM/package-lock.json" ]] || { echo "Missing package-lock.json in $FROM (npm ci requires it)" >&2; exit 1; }

if [[ -z "$PREFIX" ]]; then
  if [[ "$(id -u)" -eq 0 ]]; then PREFIX=/opt/magarr; else PREFIX="$HOME/magarr"; fi
fi
if [[ -z "$DATA" ]]; then
  if [[ "$PREFIX" == /opt/magarr ]]; then DATA=/var/lib/magarr; else DATA="$PREFIX/var"; fi
fi

node -e 'const [m,n]=process.versions.node.split(".").map(Number);process.exitCode=+(m<24||m===24&&n<14)' \
  || { echo "Node.js 24.14+ required" >&2; exit 1; }

PDFINFO="$(command -v pdfinfo || true)"
[[ -x "$PDFINFO" ]] || { echo "Install poppler-utils (pdfinfo) before installing Magarr" >&2; exit 1; }

mkdir -p "$PREFIX" "$DATA/library" "$DATA/downloads/magazines" "$DATA/telegram-downloads" "$PREFIX/runtime"
FROM_DIR="$(cd "$FROM" && pwd -P)"
PREFIX_DIR="$(cd "$PREFIX" && pwd -P)"
DATA="$(cd "$DATA" && pwd -P)"
# Never stop a different installation or silently disable an enabled unit.
if [[ -d /run/systemd/system ]] && systemctl is-active --quiet magarr.service &&
   [[ "$(systemctl show -p WorkingDirectory --value magarr.service)" == "$PREFIX_DIR" ]]; then
  echo "Stop magarr.service before upgrading this prefix; start it again after install." >&2
  exit 1
fi
# Magarr refuses to start when runtime is a symlink. Keep a real directory
# and bind the durable data copy over it.
if [[ -L "$PREFIX_DIR/runtime" ]]; then
  rm -f "$PREFIX_DIR/runtime"
fi
mkdir -p "$PREFIX_DIR/runtime"
if [[ "$FROM_DIR" != "$PREFIX_DIR" ]]; then
  # Stage with the incoming tree's script so an upgrade does not run the copy
  # already installed in the prefix (that copy can be the destination file).
  stager="$FROM_DIR/scripts/stage-linux-app.sh"
  if [[ ! -f "$stager" ]]; then
    stager="$(dirname "$0")/stage-linux-app.sh"
  fi
  bash "$stager" "$PREFIX_DIR" "$FROM_DIR"
fi

# Application code lives in the prefix. Settings, tokens and databases live
# under the data directory so replacing /opt/magarr does not wipe them.
# ArrBridge and the pinned runtime are refreshed; existing settings stay.
state_runtime="$DATA/runtime"
mkdir -p "$state_runtime"
if [[ "$PREFIX_DIR/runtime" != "$state_runtime" ]] && ! mountpoint -q "$PREFIX_DIR/runtime"; then
  if [[ -d "$PREFIX_DIR/runtime/arr-bridge" ]]; then
    rm -rf "$state_runtime/arr-bridge"
    mv "$PREFIX_DIR/runtime/arr-bridge" "$state_runtime/arr-bridge"
  fi
  if [[ -d "$PREFIX_DIR/runtime/dotnet" ]]; then
    rm -rf "$state_runtime/dotnet"
    mv "$PREFIX_DIR/runtime/dotnet" "$state_runtime/dotnet"
  fi
  for kept in settings.json api-token connection-secrets; do
    if [[ -e "$PREFIX_DIR/runtime/$kept" && ! -e "$state_runtime/$kept" ]]; then
      mv "$PREFIX_DIR/runtime/$kept" "$state_runtime/$kept"
    fi
  done
  shopt -s nullglob
  for db in "$PREFIX_DIR/runtime"/*.sqlite "$PREFIX_DIR/runtime"/*.sqlite-journal; do
    base="$(basename "$db")"
    if [[ ! -e "$state_runtime/$base" ]]; then
      mv "$db" "$state_runtime/$base"
    fi
  done
  shopt -u nullglob
  mkdir -p "$PREFIX_DIR/runtime"
  # CAP_SYS_ADMIN is bit 21. Docker's default root does not have it, so a
  # bind mount fails with EPERM. A real root install still has the capability
  # and must not silently skip the durable runtime mount.
  can_bind=0
  if [[ "$(id -u)" -eq 0 ]]; then
    cap_hex="$(awk '/^CapEff:/ {print $2}' /proc/self/status 2>/dev/null || true)"
    cap_low="${cap_hex:-0}"
    cap_low="${cap_low: -8}"
    if (( (16#$cap_low & (1 << 21)) != 0 )); then
      can_bind=1
    fi
  fi
  if [[ "$can_bind" -eq 1 ]] && mount --bind "$state_runtime" "$PREFIX_DIR/runtime"; then
    :
  elif [[ "$can_bind" -eq 1 ]]; then
    echo "Could not mount $state_runtime on $PREFIX_DIR/runtime" >&2
    exit 1
  else
    # No CAP_SYS_ADMIN (container root or a normal account). Keep a real
    # runtime directory and move the durable state back into it.
    echo "Bind mount unavailable; keeping runtime inside $PREFIX_DIR/runtime"
    if [[ -d "$state_runtime/arr-bridge" ]]; then
      rm -rf "$PREFIX_DIR/runtime/arr-bridge"
      mv "$state_runtime/arr-bridge" "$PREFIX_DIR/runtime/arr-bridge"
    fi
    if [[ -d "$state_runtime/dotnet" ]]; then
      rm -rf "$PREFIX_DIR/runtime/dotnet"
      mv "$state_runtime/dotnet" "$PREFIX_DIR/runtime/dotnet"
    fi
    for kept in settings.json api-token connection-secrets; do
      if [[ -e "$state_runtime/$kept" && ! -e "$PREFIX_DIR/runtime/$kept" ]]; then
        mv "$state_runtime/$kept" "$PREFIX_DIR/runtime/$kept"
      fi
    done
    shopt -s nullglob
    for db in "$state_runtime"/*.sqlite "$state_runtime"/*.sqlite-journal; do
      base="$(basename "$db")"
      if [[ ! -e "$PREFIX_DIR/runtime/$base" ]]; then
        mv "$db" "$PREFIX_DIR/runtime/$base"
      fi
    done
    shopt -u nullglob
  fi
fi

cd "$PREFIX_DIR"
npm ci --ignore-scripts --no-audit --no-fund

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
  python3 - "$UNIT_SRC" "$PREFIX_DIR" "$DATA" "$(command -v node)" <<'PY' > "$UNIT_OUT"
import pathlib,sys
unit, app, data, node = sys.argv[1:]
text = pathlib.Path(unit).read_text().replace("/opt/magarr",app).replace("/var/lib/magarr",data).replace("/usr/bin/node",node)
bind = f"BindPaths={data}/runtime:{app}/runtime\n"
if "BindPaths=" not in text:
    text = text.replace("[Install]", bind + "\n[Install]")
print(text, end="")
PY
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
