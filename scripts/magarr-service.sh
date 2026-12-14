#!/usr/bin/env bash
# Start, stop, or report the Magarr node process for a NAS-style package.
# Does not delete library files, downloads, or the data directory.
set -euo pipefail

ACTION="${1:-}"
APP=""
DATA=""
if [[ $# -gt 0 ]]; then
  shift
fi
while [[ $# -gt 0 ]]; do
  case "$1" in
    --app) APP="$2"; shift 2 ;;
    --data) DATA="$2"; shift 2 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done

[[ -n "$APP" && -n "$DATA" ]] || { echo "Usage: magarr-service.sh start|stop|status --app DIR --data DIR" >&2; exit 2; }
[[ -f "$APP/scripts/start-server.mjs" ]] || { echo "Missing start-server.mjs in $APP" >&2; exit 1; }

PIDFILE="$DATA/magarr.pid"
LOG="$DATA/magarr.log"
mkdir -p "$DATA"

running() {
  [[ -f "$PIDFILE" ]] || return 1
  local pid
  pid="$(tr -d '[:space:]' < "$PIDFILE")"
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  # A stale PID must never stop a different Magarr installation.
  grep -Fzxq -- "$APP/scripts/start-server.mjs" "/proc/$pid/cmdline" 2>/dev/null
}

start_server() {
  cd "$APP"
  if [[ "$(id -u)" -eq 0 ]] && id magarr >/dev/null 2>&1; then
    exec setpriv --reuid=magarr --regid=magarr --init-groups node "$APP/scripts/start-server.mjs"
  fi
  exec node "$APP/scripts/start-server.mjs"
}

case "$ACTION" in
  start)
    if running; then
      echo "already running pid=$(tr -d '[:space:]' < "$PIDFILE")"
      exit 0
    fi
    rm -f "$PIDFILE"
    start_server </dev/null >>"$LOG" 2>&1 &
    echo $! > "$PIDFILE"
    for _ in $(seq 1 50); do
      if running; then break; fi
      sleep 0.1
    done
    running || { echo "Magarr failed to start; check $LOG" >&2; exit 1; }
    echo "start pid=$(tr -d '[:space:]' < "$PIDFILE") log=$LOG"
    ;;
  stop)
    if running; then
      pid="$(tr -d '[:space:]' < "$PIDFILE")"
      kill "$pid"
      for _ in $(seq 1 40); do
        if ! running; then
          break
        fi
        sleep 0.5
      done
      if running; then
        echo "Magarr did not exit after SIGTERM" >&2
        exit 1
      fi
    fi
    rm -f "$PIDFILE"
    echo "stopped"
    ;;
  status)
    if running; then
      echo "running pid=$(tr -d '[:space:]' < "$PIDFILE")"
      exit 0
    fi
    echo "stopped"
    exit 3
    ;;
  *)
    echo "Usage: magarr-service.sh start|stop|status --app DIR --data DIR" >&2
    exit 2
    ;;
esac
