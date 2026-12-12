#!/usr/bin/env bash
# Prove Magarr Newznab search path on Linux against a local fixture indexer (no live credentials).
set -euo pipefail
export PATH="${HOME}/.local/node/bin:${PATH:-}"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PREFIX="${1:-${MAGARR_LINUX_PREFIX:-$HOME/magarr-tarball-e2e-8798}}"
export MAGARR_FIXTURE_PORT="${MAGARR_FIXTURE_PORT:-18888}"

[[ -d "$PREFIX" ]] || { echo "Missing Magarr prefix: $PREFIX" >&2; exit 1; }
[[ -x "$PREFIX/runtime/dotnet/dotnet" ]] || { echo "Missing linux dotnet in $PREFIX" >&2; exit 1; }
[[ -f "$PREFIX/runtime/arr-bridge/ArrBridge.dll" ]] || { echo "Missing ArrBridge in $PREFIX" >&2; exit 1; }

SERVER="$PREFIX/scripts/linux-newznab-fixture-server.mjs"
[[ -f "$SERVER" ]] || SERVER="$ROOT/scripts/linux-newznab-fixture-server.mjs"
CLIENT="$PREFIX/scripts/linux-newznab-fixture-client.mjs"
[[ -f "$CLIENT" ]] || CLIENT="$ROOT/scripts/linux-newznab-fixture-client.mjs"
[[ -f "$SERVER" && -f "$CLIENT" ]] || { echo "Missing fixture scripts" >&2; exit 1; }

mkdir -p "$PREFIX/scripts"
if [[ "$SERVER" != "$PREFIX/scripts/linux-newznab-fixture-server.mjs" ]]; then
  cp -f "$SERVER" "$PREFIX/scripts/linux-newznab-fixture-server.mjs"
fi
if [[ "$CLIENT" != "$PREFIX/scripts/linux-newznab-fixture-client.mjs" ]]; then
  cp -f "$CLIENT" "$PREFIX/scripts/linux-newznab-fixture-client.mjs"
fi

node "$PREFIX/scripts/linux-newznab-fixture-server.mjs" &
FIX_PID=$!
cleanup() { kill "$FIX_PID" 2>/dev/null || true; wait "$FIX_PID" 2>/dev/null || true; }
trap cleanup EXIT
sleep 0.4

cd "$PREFIX"
node scripts/linux-newznab-fixture-client.mjs
