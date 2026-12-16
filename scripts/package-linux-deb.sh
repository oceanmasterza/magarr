#!/usr/bin/env bash
# Build an experimental Magarr .deb from the Linux application tree.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="${MAGARR_VERSION:-0.1.0}"
OUT_DIR="${MAGARR_LINUX_OUT:-$ROOT/output}"
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/magarr-deb-XXXXXX")"
NAME="magarr"
ARCH="amd64"
PKG="${NAME}_${VERSION}_${ARCH}"
DEST="${STAGE}/${PKG}"

cleanup() { rm -rf "$STAGE"; }
trap cleanup EXIT

mkdir -p "${DEST}/DEBIAN" "${DEST}/opt/magarr" "${DEST}/var/lib/magarr" "${DEST}/etc/systemd/system" "$OUT_DIR"

APP="$DEST/opt/magarr"
bash "$ROOT/scripts/stage-linux-app.sh" "$APP"
# Never install dependencies over the network from a dpkg maintainer script.
(cd "$APP" && npm ci --ignore-scripts --no-audit --no-fund)
bash "$APP/scripts/install-linux-dotnet.sh" --prefix "$APP"
install -m 644 "$APP/distribution/linux/magarr.service" "$DEST/etc/systemd/system/magarr.service"

cat > "${DEST}/DEBIAN/control" <<'CONTROL'
Package: __PKGNAME__
Version: __VERSION__
Section: utils
Priority: optional
Architecture: amd64
Depends: nodejs (>= 24.14), poppler-utils, python3, passwd, util-linux, libicu74 | libicu70 | libicu72 | libicu76, libssl3t64 | libssl3, zlib1g
Maintainer: Magarr <noreply@__PKGNAME__.media>
Description: Magarr magazine manager (experimental Linux package)
 Magarr manages magazine libraries. This .deb is experimental.
 Includes the parser bridge and pinned Linux .NET runtime.
 Run systemctl enable --now magarr to start the service.
CONTROL
sed -i "s/__PKGNAME__/${NAME}/g; s/__VERSION__/$VERSION/" "${DEST}/DEBIAN/control"

cat > "${DEST}/DEBIAN/postinst" <<'POSTINST'
#!/bin/sh
set -e
cd /opt/magarr
if ! getent group magarr >/dev/null 2>&1; then
  groupadd --system magarr
fi
if ! id magarr >/dev/null 2>&1; then
  useradd --system --gid magarr --home /var/lib/magarr --shell /usr/sbin/nologin magarr
fi
bash scripts/write-magarr-firstrun.sh --runtime /opt/magarr/runtime --data /var/lib/magarr
chown magarr:magarr /var/lib/magarr /var/lib/magarr/library /var/lib/magarr/downloads \
  /var/lib/magarr/downloads/magazines /var/lib/magarr/telegram-downloads
chown -R magarr:magarr runtime
# The first experimental package started without settings. Repair only its
# untouched, nonexistent default. Never move an existing library or assignment.
if [ ! -e /opt/magarr/library ] && [ ! -L /opt/magarr/library ]; then
  runuser -u magarr -- node --input-type=module <<'JS'
import {readFile} from 'node:fs/promises';
import {privateJson} from './src/private-json.mjs';
import {seedLibraryRoot} from './src/root-folders.mjs';
import {isDeepStrictEqual} from 'node:util';
const roots = privateJson(process.cwd(), 'root-folders.json');
const {libraryRoot} = JSON.parse(await readFile('runtime/settings.json', 'utf8'));
if (libraryRoot === '/var/lib/magarr/library' &&
    isDeepStrictEqual(await roots.read(), seedLibraryRoot(null, '/opt/magarr/library'))) {
  await roots.write({...seedLibraryRoot(null, libraryRoot), revision: 2});
  console.log('Repaired the missing experimental Debian library default.');
}
JS
fi
if [ -d /run/systemd/system ]; then
  systemctl daemon-reload
  systemctl try-restart magarr.service
fi
echo "Magarr experimental .deb installed. Start with: systemctl enable --now magarr"
POSTINST
cat > "$DEST/DEBIAN/prerm" <<'PRERM'
#!/bin/sh
set -e
if [ "$1" = remove ] && [ -d /run/systemd/system ]; then
  systemctl disable --now magarr.service
fi
PRERM
chmod 755 "$DEST/DEBIAN/postinst" "$DEST/DEBIAN/prerm"

DEB="${OUT_DIR}/${PKG}.deb"
dpkg-deb --root-owner-group -Zxz -z3 --build "$DEST" "$DEB"

(
  cd "$OUT_DIR"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$(basename "$DEB")" > "$(basename "$DEB").sha256"
  fi
)
echo "LINUX_DEB_OK $DEB"
[[ -f "${DEB}.sha256" ]] && cat "${DEB}.sha256"
