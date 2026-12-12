#!/usr/bin/env bash
# Clean-room Magarr Linux install from the release tarball (not the live Windows tree).
# Proves deployability on Ubuntu without touching the Windows Magarr service.
set -euo pipefail
export PATH="${HOME}/.local/node/bin:${HOME}/.local/poppler/usr/bin:${PATH:-}"
export LD_LIBRARY_PATH="${HOME}/.local/poppler/usr/lib/x86_64-linux-gnu:${LD_LIBRARY_PATH:-}"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${MAGARR_PORT:-8799}"
STAMP="${MAGARR_CLEAN_STAMP:-$(date +%Y%m%d%H%M%S)}"
WORK="${MAGARR_CLEAN_WORK:-$HOME/magarr-clean-room-$PORT-$STAMP}"
PREFIX="$WORK/prefix"
CACHE="${MAGARR_LINUX_CACHE:-$HOME/.cache/magarr}"
TARBALL="${MAGARR_LINUX_TARBALL:-$ROOT/output/magarr-0.1.0-linux-x64.tar.gz}"

command -v node >/dev/null
command -v npm >/dev/null
command -v curl >/dev/null
command -v tar >/dev/null
command -v rsync >/dev/null

mkdir -p "$PREFIX" "$CACHE"
if [[ ! -f "$TARBALL" ]]; then
  echo "Missing tarball $TARBALL" >&2
  echo "Build with: bash scripts/package-linux-tarball.sh" >&2
  exit 1
fi

# Normalize scripts from the current tree into a rebuilt tarball when requested.
if [[ "${MAGARR_REBUILD_TARBALL:-1}" == "1" ]]; then
  sed -i 's/\r$//' "$ROOT"/scripts/*.sh || true
  chmod +x "$ROOT"/scripts/*.sh || true
  bash "$ROOT/scripts/package-linux-tarball.sh"
  TARBALL="$ROOT/output/magarr-0.1.0-linux-x64.tar.gz"
fi

export MAGARR_LINUX_CACHE="$CACHE"
bash "$ROOT/scripts/install-linux.sh" --from "$TARBALL" --prefix "$PREFIX" --port "$PORT" --with-dotnet

# Copy fixture helpers if the tarball predates them.
for f in linux-newznab-fixture-server.mjs linux-newznab-fixture-client.mjs linux-newznab-fixture-smoke.sh check-linux-install.sh; do
  if [[ -f "$ROOT/scripts/$f" ]]; then
    cp -f "$ROOT/scripts/$f" "$PREFIX/scripts/$f"
  fi
done
chmod +x "$PREFIX/scripts/"*.sh || true

export MAGARR_REQUIRE_DOTNET=1
export MAGARR_REQUIRE_ARRBRIDGE=1
bash "$PREFIX/scripts/check-linux-install.sh" "$PREFIX"

cd "$PREFIX"
node --test test/arr-bridge.test.mjs
bash scripts/linux-newznab-fixture-smoke.sh "$PREFIX"

node scripts/start-server.mjs >"$WORK/start.log" 2>&1 &
PID=$!
cleanup() { kill "$PID" 2>/dev/null || true; wait "$PID" 2>/dev/null || true; }
trap cleanup EXIT

ok=0
for _ in $(seq 1 90); do
  if curl -fsS --max-time 2 "http://127.0.0.1:${PORT}/" | grep -qi magarr; then
    ok=1
    break
  fi
  if ! kill -0 "$PID" 2>/dev/null; then
    echo "server exited early" >&2
    tail -n 80 "$WORK/start.log" >&2 || true
    exit 1
  fi
  sleep 0.5
done
[[ "$ok" -eq 1 ]] || { echo "HTTP UI did not become ready" >&2; tail -n 80 "$WORK/start.log" >&2; exit 1; }

TOKEN="$(tr -d '\n' < "$PREFIX/runtime/api-token")"
curl -fsS -H "Authorization: Bearer ${TOKEN}" "http://127.0.0.1:${PORT}/api/v1/import-lists" | grep -q magarr-mainstream
curl -fsS -o /dev/null -w "catalogue=%{http_code}\n" "https://magarr.media/catalogue/mainstream-v1.json" | grep -q 'catalogue=200'
grep -q 'Magarr API listening' "$WORK/start.log"

echo "LINUX_CLEAN_ROOM_OK prefix=$PREFIX port=$PORT tarball=$TARBALL"
