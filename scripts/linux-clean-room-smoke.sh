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
BUILT="${MAGARR_LINUX_OUT:-$ROOT/output}/magarr-${MAGARR_VERSION:-0.1.0}-linux-x64.tar.gz"
TARBALL="${MAGARR_LINUX_TARBALL:-$BUILT}"

command -v node >/dev/null
command -v npm >/dev/null
command -v curl >/dev/null
command -v tar >/dev/null
command -v rsync >/dev/null

mkdir -p "$CACHE"
mkdir "$WORK"
if [[ "${MAGARR_REBUILD_TARBALL:-1}" == "1" ]]; then
  bash "$ROOT/scripts/package-linux-tarball.sh"
  TARBALL="$BUILT"
fi

export MAGARR_LINUX_CACHE="$CACHE"
# Exercise the actual archive scripts. Never patch them with a source checkout.
mkdir "$WORK/package"
tar -xzf "$TARBALL" --strip-components=1 -C "$WORK/package"
installer="$WORK/package/scripts/install-linux.sh"
bash "$installer" --prefix "$PREFIX" --port "$PORT" --with-dotnet
echo fixture > "$PREFIX/var/library/probe"
echo fixture > "$PREFIX/var/downloads/magazines/probe"
sha256sum "$PREFIX"/runtime/{settings.json,api-token,connection-secrets/import-lists.json} \
  "$PREFIX"/var/{library,downloads/magazines}/probe > "$WORK/checks"
bash "$installer" --from "$TARBALL" --prefix "$PREFIX" --port "$PORT" --with-dotnet
sha256sum -c "$WORK/checks"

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

MAGARR_PORT="$PORT" node "$ROOT/scripts/check-linux-health.mjs" || { cat "$WORK/start.log" >&2; exit 1; }
curl -fsS -o /dev/null -w "catalogue=%{http_code}\n" "https://magarr.media/catalogue/mainstream-v1.json" | grep -q 'catalogue=200'
grep -q 'Magarr API listening' "$WORK/start.log"

echo "LINUX_CLEAN_ROOM_OK prefix=$PREFIX port=$PORT tarball=$TARBALL"
