#!/usr/bin/env bash
# Prove ArrBridge indexer parsing on Linux with an isolated prefix.
# Does not modify the live Windows Magarr service or its runtime/.
set -euo pipefail
export PATH="${HOME}/.local/node/bin:${HOME}/.local/poppler/usr/bin:${PATH:-}"
export LD_LIBRARY_PATH="${HOME}/.local/poppler/usr/lib/x86_64-linux-gnu:${LD_LIBRARY_PATH:-}"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${MAGARR_PORT:-8795}"
PREFIX="${MAGARR_LINUX_PREFIX:-$HOME/magarr-arr-smoke-$PORT}"
CACHE="${MAGARR_LINUX_CACHE:-$HOME/.cache/magarr}"

cd "$ROOT"
sed -i 's/\r$//' scripts/install-linux.sh scripts/install-linux-dotnet.sh || true
chmod +x scripts/install-linux.sh scripts/install-linux-dotnet.sh

export MAGARR_LINUX_CACHE="$CACHE"
bash scripts/install-linux.sh --prefix "$PREFIX" --port "$PORT" --with-dotnet

[[ -f "$PREFIX/runtime/arr-bridge/ArrBridge.dll" ]] || {
  echo "ArrBridge missing after install; source tree needs runtime/arr-bridge" >&2
  exit 1
}
[[ -x "$PREFIX/runtime/dotnet/dotnet" ]] || {
  echo "Linux dotnet missing after --with-dotnet" >&2
  exit 1
}

cd "$PREFIX"
node --test test/arr-bridge.test.mjs
echo "LINUX_ARR_BRIDGE_OK prefix=$PREFIX"

