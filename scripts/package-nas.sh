#!/usr/bin/env bash
# Build the Synology-style .spk and the QNAP-style install archive.
# Neither file is a Package Center or App Center listing. The archives are
# what scripts/prove-nas-docker-install.sh installs inside containers.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["version"])' "$ROOT/package.json")"
OUT_DIR="${MAGARR_NAS_OUT:-$ROOT/output}"
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/magarr-nas-pack-XXXXXX")"
cleanup() { rm -rf "$STAGE"; }
trap cleanup EXIT

APP="$STAGE/app"
mkdir -p "$APP" "$OUT_DIR"
bash "$ROOT/scripts/stage-linux-app.sh" "$APP"
archive() {
  tar --sort=name --mtime="@${SOURCE_DATE_EPOCH:-0}" --owner=0 --group=0 --numeric-owner "$@"
}

SYN="$STAGE/synology"
mkdir -p "$SYN/scripts"
sed -e 's/\r$//' -e "s/^version=.*/version=\"${VERSION}-1000\"/" \
  "$ROOT/distribution/nas/synology/INFO" > "$SYN/INFO"
for name in postinst preuninst start-stop-status; do
  sed 's/\r$//' "$ROOT/distribution/nas/synology/scripts/$name" > "$SYN/scripts/$name"
  chmod 755 "$SYN/scripts/$name"
done
archive -C "$APP" -czf "$SYN/package.tgz" .
SPK="$OUT_DIR/magarr-${VERSION}-synology-x64.spk"
archive -C "$SYN" -cf "$SPK" INFO package.tgz scripts

QPKG="$STAGE/qnap"
mkdir -p "$QPKG"
sed -e 's/\r$//' -e "s/^QPKG_VER=.*/QPKG_VER=\"${VERSION}\"/" \
  "$ROOT/distribution/nas/qnap/qpkg.cfg" > "$QPKG/qpkg.cfg"
sed 's/\r$//' "$ROOT/distribution/nas/qnap/install.sh" > "$QPKG/install.sh"
sed 's/\r$//' "$ROOT/distribution/nas/qnap/Magarr.sh" > "$QPKG/Magarr.sh"
chmod 755 "$QPKG/install.sh" "$QPKG/Magarr.sh"
mv "$SYN/package.tgz" "$QPKG/package.tgz"
QARCHIVE="$OUT_DIR/magarr-${VERSION}-qnap-x64.tar"
archive -C "$QPKG" -cf "$QARCHIVE" qpkg.cfg install.sh Magarr.sh package.tgz

(
  cd "$OUT_DIR"
  sha256sum "$(basename "$SPK")" > "$(basename "$SPK").sha256"
  sha256sum "$(basename "$QARCHIVE")" > "$(basename "$QARCHIVE").sha256"
)
echo "NAS_PACKAGE_OK"
echo "synology=$SPK"
echo "qnap=$QARCHIVE"
cat "$SPK.sha256"
cat "$QARCHIVE.sha256"
