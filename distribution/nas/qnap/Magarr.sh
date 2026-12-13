#!/usr/bin/env bash
# QPKG_SERVICE_PROGRAM entry. QTS would call this with start, stop, or restart.
set -euo pipefail

QPKG_DIR="${QPKG_DIR:-$(cd "$(dirname "$0")" && pwd)}"
if [[ ! -f "$QPKG_DIR/scripts/magarr-service.sh" ]]; then
  if [[ "${1:-}" == "status" ]]; then
    echo "stopped"
    exit 3
  fi
  echo "Magarr is not installed in $QPKG_DIR" >&2
  exit 1
fi
case "${1:-}" in
  restart)
    bash "$QPKG_DIR/scripts/magarr-service.sh" stop --app "$QPKG_DIR" --data "$QPKG_DIR/var"
    exec bash "$QPKG_DIR/scripts/magarr-service.sh" start --app "$QPKG_DIR" --data "$QPKG_DIR/var"
    ;;
  start|stop|status)
    exec bash "$QPKG_DIR/scripts/magarr-service.sh" "$1" --app "$QPKG_DIR" --data "$QPKG_DIR/var"
    ;;
  *)
    echo "Usage: Magarr.sh start|stop|status|restart" >&2
    exit 2
    ;;
esac
