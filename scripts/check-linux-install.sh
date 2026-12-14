#!/usr/bin/env bash
# Verify a Magarr Linux prefix after install-linux.sh.
set -euo pipefail

PREFIX="${1:-}"
if [[ -z "$PREFIX" ]]; then
  echo "Usage: check-linux-install.sh PREFIX" >&2
  exit 2
fi
PREFIX="$(cd "$PREFIX" && pwd)"

fail() { echo "LINUX_INSTALL_CHECK_FAIL: $*" >&2; exit 1; }

[[ -f "$PREFIX/package.json" ]] || fail "missing package.json"
[[ -d "$PREFIX/node_modules" ]] || fail "missing node_modules (npm ci did not run)"
[[ -f "$PREFIX/scripts/start-server.mjs" ]] || fail "missing start-server.mjs"
[[ -f "$PREFIX/runtime/settings.json" ]] || fail "missing runtime/settings.json"
[[ -f "$PREFIX/runtime/api-token" ]] || fail "missing runtime/api-token"
[[ -f "$PREFIX/runtime/connection-secrets/import-lists.json" ]] || fail "missing import-lists.json"

command -v node >/dev/null || fail "node not on PATH"
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[[ "$NODE_MAJOR" -ge 24 ]] || fail "Node.js 24+ required (found major $NODE_MAJOR)"

node -e "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))" "$PREFIX/runtime/settings.json" \
  || fail "settings.json is not valid JSON"

IMPORT_LIST="$PREFIX/runtime/connection-secrets/import-lists.json"
# An existing installation may intentionally have removed the default list.
node -e "const j=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')); if(!Array.isArray(j.items)) process.exit(2)" \
  "$IMPORT_LIST" || fail "invalid import list store"

ARR=missing
DOTNET=missing
[[ -f "$PREFIX/runtime/arr-bridge/ArrBridge.dll" ]] && ARR=present
[[ -x "$PREFIX/runtime/dotnet/dotnet" ]] && DOTNET=present

if [[ "${MAGARR_REQUIRE_DOTNET:-0}" == "1" && "$DOTNET" != "present" ]]; then
  fail "dotnet required but missing (install with --with-dotnet)"
fi
if [[ "${MAGARR_REQUIRE_ARRBRIDGE:-0}" == "1" && "$ARR" != "present" ]]; then
  fail "ArrBridge required but missing"
fi

PORT="$(node -e "const j=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')); process.stdout.write(String(j.port||8787))" "$PREFIX/runtime/settings.json")"

echo "LINUX_INSTALL_CHECK_OK"
echo "prefix=$PREFIX"
echo "port=$PORT"
echo "arrBridge=$ARR"
echo "dotnet=$DOTNET"
