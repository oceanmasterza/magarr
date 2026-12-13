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

rsync -a \
  --exclude '.git/' \
  --exclude 'runtime/' \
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
  --exclude 'frontend/' \
  --exclude 'Logo/' \
  --exclude '_output/' \
  --exclude '_temp/' \
  --exclude 'src/NzbDrone*' \
  --exclude 'src/Sonarr.*' \
  --exclude 'src/ServiceHelpers/' \
  --exclude 'src/Libraries/' \
  --exclude 'src/Targets/' \
  --exclude 'dotnet/ArrBridge/obj/' \
  --exclude 'dotnet/ArrBridge/bin/' \
  --exclude 'dotnet/ServiceHost/obj/' \
  --exclude 'dotnet/ServiceHost/bin/' \
  "$ROOT/" "$DEST/"

# Include ArrBridge release (managed IL + multi-RID natives). Never ship Windows runtime/dotnet.
if [[ -d "$ROOT/runtime/arr-bridge" ]]; then
  mkdir -p "$DEST/runtime/arr-bridge"
  rsync -a "$ROOT/runtime/arr-bridge/" "$DEST/runtime/arr-bridge/"
fi

# Keep Linux packaging helpers in the tarball.
chmod +x "$DEST/scripts/"*.sh || true
ARCHIVE="$OUT_DIR/${NAME}.tar.gz"
tar --owner=0 --group=0 --numeric-owner -C "$STAGE" -czf "$ARCHIVE" "$NAME"
rm -rf "$STAGE"
(
  cd "$OUT_DIR"
  sha256sum "$(basename "$ARCHIVE")" > "$(basename "$ARCHIVE").sha256"
)
echo "LINUX_TARBALL_OK $ARCHIVE"
cat "$ARCHIVE.sha256"
