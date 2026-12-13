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
  "$ROOT/" "$APP/"

bash "$ROOT/scripts/fetch-published-arr-bridge.sh" "$APP/runtime/arr-bridge"
find "$APP/scripts" "$APP/distribution/nas" "$APP/distribution/docker" -type f \
  \( -name '*.sh' -o -name postinst -o -name preuninst -o -name start-stop-status \) \
  -exec sed -i 's/\r$//' {} +
chmod +x "$APP/scripts/"*.sh "$APP/distribution/nas/qnap/"*.sh "$APP/distribution/docker/"*.sh \
  "$APP/distribution/nas/synology/scripts/postinst" \
  "$APP/distribution/nas/synology/scripts/preuninst" \
  "$APP/distribution/nas/synology/scripts/start-stop-status"

SYN="$STAGE/synology"
mkdir -p "$SYN/scripts"
sed -e "s/^version=.*/version=\"${VERSION}-1000\"/" \
  "$ROOT/distribution/nas/synology/INFO" > "$SYN/INFO"
for name in postinst preuninst start-stop-status; do
  sed 's/\r$//' "$ROOT/distribution/nas/synology/scripts/$name" > "$SYN/scripts/$name"
  chmod 755 "$SYN/scripts/$name"
done
tar --owner=0 --group=0 --numeric-owner -C "$APP" -czf "$SYN/package.tgz" .
SPK="$OUT_DIR/magarr-${VERSION}-synology-x64.spk"
tar --owner=0 --group=0 --numeric-owner -C "$SYN" -cf "$SPK" INFO package.tgz scripts

QPKG="$STAGE/qnap"
mkdir -p "$QPKG"
sed -e "s/^QPKG_VER=.*/QPKG_VER=\"${VERSION}\"/" \
  "$ROOT/distribution/nas/qnap/qpkg.cfg" > "$QPKG/qpkg.cfg"
sed 's/\r$//' "$ROOT/distribution/nas/qnap/install.sh" > "$QPKG/install.sh"
sed 's/\r$//' "$ROOT/distribution/nas/qnap/Magarr.sh" > "$QPKG/Magarr.sh"
chmod 755 "$QPKG/install.sh" "$QPKG/Magarr.sh"
tar --owner=0 --group=0 --numeric-owner -C "$APP" -czf "$QPKG/package.tgz" .
QARCHIVE="$OUT_DIR/magarr-${VERSION}-qnap-x64.tar"
tar --owner=0 --group=0 --numeric-owner -C "$QPKG" -cf "$QARCHIVE" qpkg.cfg install.sh Magarr.sh package.tgz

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
