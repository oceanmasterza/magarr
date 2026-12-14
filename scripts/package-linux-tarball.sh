#!/usr/bin/env bash
# Build a Magarr Linux application tarball (no Windows runtime/, no secrets).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="${MAGARR_VERSION:-0.1.0}"
OUT_DIR="${MAGARR_LINUX_OUT:-$ROOT/output}"
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/magarr-linux-pack-XXXXXX")"
NAME="magarr-${VERSION}-linux-x64"
DEST="$STAGE/$NAME"
mkdir -p "$DEST" "$OUT_DIR"
trap 'rm -rf "$STAGE"' EXIT
bash "$ROOT/scripts/stage-linux-app.sh" "$DEST"
ARCHIVE="$OUT_DIR/${NAME}.tar.gz"
tar --sort=name --mtime="@${SOURCE_DATE_EPOCH:-0}" --owner=0 --group=0 --numeric-owner -C "$STAGE" -czf "$ARCHIVE" "$NAME"
(
  cd "$OUT_DIR"
  sha256sum "$(basename "$ARCHIVE")" > "$(basename "$ARCHIVE").sha256"
)
echo "LINUX_TARBALL_OK $ARCHIVE"
cat "$ARCHIVE.sha256"
