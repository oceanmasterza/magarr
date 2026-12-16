#!/usr/bin/env bash
# Install the QNAP-style archive into the .qpkg directory layout.
# QTS App Center was not used. QPKG_DIR can be overridden by the harness.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
QPKG_DIR="${QPKG_DIR:-/share/CACHEDEV1_DATA/.qpkg/Magarr}"
mkdir -p "$QPKG_DIR" "$QPKG_DIR/var"
tar -xzf "$ROOT/package.tgz" -C "$QPKG_DIR"
if ! getent group magarr >/dev/null 2>&1; then
  groupadd --system magarr
fi
if ! id magarr >/dev/null 2>&1; then
  useradd --system --gid magarr --home "$QPKG_DIR/var" --shell /usr/sbin/nologin magarr
fi
bash "$QPKG_DIR/scripts/install-linux.sh" \
  --from "$QPKG_DIR" \
  --prefix "$QPKG_DIR" \
  --data "$QPKG_DIR/var" \
  --port "${MAGARR_PORT:-8786}" \
  --bind 0.0.0.0 \
  --with-dotnet
install -m 755 "$ROOT/Magarr.sh" "$QPKG_DIR/Magarr.sh"
cp "$ROOT/qpkg.cfg" "$QPKG_DIR/qpkg.cfg"
chmod -R a+rX "$QPKG_DIR/node_modules" "$QPKG_DIR/src" "$QPKG_DIR/web" "$QPKG_DIR/scripts" "$QPKG_DIR/distribution" "$QPKG_DIR/test"
chown -R magarr:magarr "$QPKG_DIR/runtime"
VAR="$QPKG_DIR/var"
chown magarr:magarr "$VAR" "$VAR/library" "$VAR/downloads" "$VAR/downloads/magazines" "$VAR/telegram-downloads"
echo "QPKG_INSTALL_OK dir=$QPKG_DIR"
