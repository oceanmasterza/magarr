#!/usr/bin/env bash
# Container harness for the NAS-style archives.
# Runs the package's own install and start scripts, then stays up while
# the server is running. This is not synopkg and not QTS App Center.
set -euo pipefail

PLATFORM="${1:-}"
ARCHIVE="${2:-/pkg/package}"
[[ -f "$ARCHIVE" ]] || { echo "Missing archive $ARCHIVE" >&2; exit 1; }

SERVICE=""
case "$PLATFORM" in
  synology)
    STAGE="$(mktemp -d)"
    tar -xf "$ARCHIVE" -C "$STAGE"
    mkdir -p /var/packages/magarr/scripts /var/packages/magarr/target /var/packages/magarr/var
    cp "$STAGE"/scripts/* /var/packages/magarr/scripts/
    chmod 755 /var/packages/magarr/scripts/*
    tar -xzf "$STAGE/package.tgz" -C /var/packages/magarr/target
    export SYNOPKG_PKGNAME=magarr
    export SYNOPKG_PKGDEST=/var/packages/magarr/target
    export SYNOPKG_PKGVAR=/var/packages/magarr/var
    bash /var/packages/magarr/scripts/postinst
    SERVICE=/var/packages/magarr/scripts/start-stop-status
    ;;
  qnap)
    STAGE="$(mktemp -d)"
    tar -xf "$ARCHIVE" -C "$STAGE"
    chmod 755 "$STAGE/install.sh" "$STAGE/Magarr.sh"
    export QPKG_DIR=/share/CACHEDEV1_DATA/.qpkg/Magarr
    mkdir -p /share/CACHEDEV1_DATA/.qpkg
    bash "$STAGE/install.sh"
    SERVICE="$QPKG_DIR/Magarr.sh"
    ;;
  *)
    echo "Usage: nas-smoke-launch.sh synology|qnap [archive]" >&2
    exit 2
    ;;
esac

stop_service() {
  bash "$SERVICE" stop || true
}
trap stop_service TERM INT
bash "$SERVICE" start
ready=0
for _ in $(seq 1 30); do
  if bash "$SERVICE" status >/dev/null; then
    ready=1
    break
  fi
  sleep 0.2
done
if [[ "$ready" -ne 1 ]]; then
  echo "Magarr service did not stay up" >&2
  exit 1
fi
while bash "$SERVICE" status >/dev/null; do
  sleep 1
done
echo "Magarr service exited" >&2
exit 1
