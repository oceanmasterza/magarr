#!/usr/bin/env bash
# Place ArrBridge into DEST.
# Prefer runtime/arr-bridge in this tree. Otherwise extract it from the
# published Linux experimental tarball after checking that archive's SHA-256.
# The checksum is the one published with v0.1.0-linux-experimental.
set -euo pipefail

DEST="${1:-}"
[[ -n "$DEST" ]] || { echo "Usage: fetch-published-arr-bridge.sh DEST_DIR" >&2; exit 2; }
if [[ -f "$DEST/ArrBridge.dll" ]]; then
  echo "ARR_BRIDGE_PRESENT $DEST"
  exit 0
fi

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [[ -f "$ROOT/runtime/arr-bridge/ArrBridge.dll" ]]; then
  mkdir -p "$DEST"
  rsync -a "$ROOT/runtime/arr-bridge/" "$DEST/"
  echo "ARR_BRIDGE_LOCAL $DEST"
  exit 0
fi

URL="https://github.com/oceanmasterza/magarr/releases/download/v0.1.0-linux-experimental/magarr-0.1.0-linux-x64.tar.gz"
SHA="c1ad6c8ae95a0fcb2eb2fd8509c866f74e40931843e08c7f3cf6c238d9f45d46"
CACHE="${MAGARR_LINUX_CACHE:-/tmp/magarr-cache}"
mkdir -p "$CACHE"
ARCHIVE="$CACHE/magarr-0.1.0-linux-x64.tar.gz"
if [[ ! -f "$ARCHIVE" ]]; then
  echo "Downloading published Linux tarball for ArrBridge"
  curl -fL --retry 3 --retry-delay 2 -o "$ARCHIVE.partial" "$URL"
  mv "$ARCHIVE.partial" "$ARCHIVE"
fi
ACTUAL="$(sha256sum "$ARCHIVE" | awk '{print $1}')"
if [[ "$ACTUAL" != "$SHA" ]]; then
  echo "SHA-256 mismatch for $ARCHIVE" >&2
  echo "expected $SHA" >&2
  echo "actual   $ACTUAL" >&2
  exit 1
fi

STAGE="$(mktemp -d "${TMPDIR:-/tmp}/magarr-arr-bridge-XXXXXX")"
cleanup() { rm -rf "$STAGE"; }
trap cleanup EXIT
tar -xzf "$ARCHIVE" -C "$STAGE"
FOUND="$(find "$STAGE" -type f -path '*/runtime/arr-bridge/ArrBridge.dll' -print -quit)"
[[ -n "$FOUND" ]] || { echo "Published tarball has no ArrBridge.dll" >&2; exit 1; }
mkdir -p "$DEST"
rsync -a "$(dirname "$FOUND")/" "$DEST/"
echo "ARR_BRIDGE_FROM_LINUX_RELEASE $DEST"
