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
  "${ROOT}/" "${DEST}/opt/magarr/"

if [[ -d "${ROOT}/runtime/arr-bridge" ]]; then
  mkdir -p "${DEST}/opt/magarr/runtime/arr-bridge"
  rsync -a "${ROOT}/runtime/arr-bridge/" "${DEST}/opt/magarr/runtime/arr-bridge/"
fi

install -m 644 "${ROOT}/distribution/linux/magarr.service" "${DEST}/etc/systemd/system/magarr.service"
chmod +x "${DEST}/opt/magarr/scripts/"*.sh || true

cat > "${DEST}/DEBIAN/control" <<'CONTROL'
Package: __PKGNAME__
Version: __VERSION__
Section: utils
Priority: optional
Architecture: amd64
Depends: nodejs (>= 24), poppler-utils
Maintainer: Magarr <noreply@__PKGNAME__.media>
Description: Magarr magazine manager (experimental Linux package)
 Magarr manages magazine libraries. This .deb is experimental.
 Windows remains the supported install path. After install, run
 /opt/__PKGNAME__/scripts/install-linux-dotnet.sh --prefix /opt/__PKGNAME__
 before enabling ArrBridge search, or use install-linux.sh --with-dotnet
 on a user prefix instead of this package.
CONTROL
sed -i "s/__PKGNAME__/${NAME}/g; s/__VERSION__/$VERSION/" "${DEST}/DEBIAN/control"

cat > "${DEST}/DEBIAN/postinst" <<'POSTINST'
#!/bin/sh
set -e
mkdir -p /var/lib/__PKGNAME__/library /var/lib/__PKGNAME__/downloads/magazines /var/lib/__PKGNAME__/telegram-downloads /opt/__PKGNAME__/runtime
if ! id __PKGNAME__ >/dev/null 2>&1; then
  useradd --system --home /var/lib/__PKGNAME__ --shell /usr/sbin/nologin __PKGNAME__ || true
fi
chown -R __PKGNAME__:__PKGNAME__ /opt/__PKGNAME__ /var/lib/__PKGNAME__ || true
if command -v npm >/dev/null 2>&1; then
  cd /opt/__PKGNAME__ && npm ci --ignore-scripts || true
fi
if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet magarr; then
  systemctl disable --now -q magarr || true
fi
systemctl daemon-reload || true
echo "Magarr experimental .deb installed under /opt/__PKGNAME__. Dotnet ArrBridge runtime is not bundled; run scripts/install-linux-dotnet.sh --prefix /opt/__PKGNAME__ before enabling indexer search."
POSTINST
sed -i "s/__PKGNAME__/${NAME}/g" "${DEST}/DEBIAN/postinst"
chmod 755 "${DEST}/DEBIAN/postinst"

DEB="${OUT_DIR}/${PKG}.deb"
if command -v dpkg-deb >/dev/null 2>&1; then
  dpkg-deb --root-owner-group --build "$DEST" "$DEB"
else
  tar -C "$STAGE" -czf "${DEB%.deb}.tar.gz" "$PKG"
  echo "dpkg-deb not found; wrote ${DEB%.deb}.tar.gz instead" >&2
  DEB="${DEB%.deb}.tar.gz"
fi

(
  cd "$OUT_DIR"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$(basename "$DEB")" > "$(basename "$DEB").sha256"
  fi
)
echo "LINUX_DEB_OK $DEB"
[[ -f "${DEB}.sha256" ]] && cat "${DEB}.sha256"
