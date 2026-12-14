#!/usr/bin/env bash
# Install the pinned .NET Runtime (linux-x64) into PREFIX/runtime/dotnet.
# Does not touch the live Windows runtime/dotnet on this machine.
set -euo pipefail

PREFIX=""
CACHE=""
ARCHIVE=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --prefix) PREFIX="$2"; shift 2 ;;
    --cache) CACHE="$2"; shift 2 ;;
    --archive) ARCHIVE="$2"; shift 2 ;;
    -h|--help)
      echo "Usage: install-linux-dotnet.sh --prefix DIR [--cache DIR] [--archive FILE]"
      exit 0
      ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done

[[ -n "$PREFIX" ]] || { echo "--prefix is required" >&2; exit 2; }

# dotnet --list-runtimes starts without ICU. ArrBridge does not: globalization FailFast
# aborts the process (exit 134) on a minimal Ubuntu rootfs that has not installed libicu.
require_libicu() {
  if ldconfig -p 2>/dev/null | grep -q 'libicuuc\.so'; then
    return 0
  fi
  local found=""
  found="$(find /usr/lib /lib -name 'libicuuc.so*' -print -quit 2>/dev/null || true)"
  if [[ -n "$found" ]]; then
    return 0
  fi
  echo "Missing libicu. The pinned .NET runtime aborts ArrBridge without it." >&2
  echo "Ubuntu 24.04: sudo apt-get install -y libicu74" >&2
  exit 1
}
require_libicu

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PIN="$ROOT/config/dotnet-runtime-linux.json"
[[ -f "$PIN" ]] || { echo "Missing $PIN" >&2; exit 1; }

URL="$(python3 - <<PY
import json
print(json.load(open("$PIN"))["url"])
PY
)"
SHA="$(python3 - <<PY
import json
print(json.load(open("$PIN"))["sha512"])
PY
)"
VERSION="$(python3 - <<PY
import json
print(json.load(open("$PIN"))["version"])
PY
)"
NAME="$(python3 - <<PY
import json
print(json.load(open("$PIN"))["name"])
PY
)"

CACHE="${CACHE:-${MAGARR_LINUX_CACHE:-${XDG_CACHE_HOME:-${HOME:-$PREFIX}/.cache}/magarr}}"
mkdir -p "$CACHE" "$PREFIX/runtime"
ARCHIVE="${ARCHIVE:-$CACHE/dotnet-runtime-${VERSION}-linux-x64.tar.gz}"

if [[ ! -f "$ARCHIVE" ]]; then
  echo "Downloading $NAME ..."
  curl -fL --retry 3 --retry-delay 2 -o "$ARCHIVE.partial" "$URL"
  mv "$ARCHIVE.partial" "$ARCHIVE"
fi

ACTUAL="$(sha512sum "$ARCHIVE" | awk '{print $1}')"
if [[ "$ACTUAL" != "$SHA" ]]; then
  echo "SHA-512 mismatch for $ARCHIVE" >&2
  echo "expected $SHA" >&2
  echo "actual   $ACTUAL" >&2
  exit 1
fi

STAGE="$(mktemp -d "${TMPDIR:-/tmp}/magarr-dotnet-XXXXXX")"
cleanup() { rm -rf "$STAGE"; }
trap cleanup EXIT
tar -xzf "$ARCHIVE" -C "$STAGE"
[[ -x "$STAGE/dotnet" ]] || { echo "Archive missing dotnet binary" >&2; exit 1; }

TARGET="$PREFIX/runtime/dotnet"
rm -rf "$TARGET"
mkdir -p "$TARGET"
rsync -a "$STAGE/" "$TARGET/"
chmod +x "$TARGET/dotnet"

"$TARGET/dotnet" --list-runtimes | grep -F "Microsoft.NETCore.App ${VERSION}" >/dev/null
echo "LINUX_DOTNET_OK prefix=$PREFIX version=$VERSION"
