#!/usr/bin/env bash
# Experimental Fly smoke helper. Not a supported Magarr installer.
# Exits 2 when Fly credentials are absent. See scripts/fly-magarr-smoke.md.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

APP="${FLY_APP:-magarr-linux-smoke}"
REGION="${FLY_REGION:-fra}"
VOLUME="${FLY_VOLUME:-magarr_data}"
CONFIG="distribution/linux/fly.toml"
DOCKERFILE="distribution/linux/Dockerfile.fly"

fly_bin() {
  if command -v flyctl >/dev/null 2>&1; then
    command -v flyctl
    return
  fi
  if command -v fly >/dev/null 2>&1; then
    command -v fly
    return
  fi
  if [[ -n "${LOCALAPPDATA:-}" && -x "${LOCALAPPDATA}/fly/flyctl.exe" ]]; then
    printf '%s\n' "${LOCALAPPDATA}/fly/flyctl.exe"
    return
  fi
  if [[ -n "${HOME:-}" && -x "${HOME}/AppData/Local/fly/flyctl.exe" ]]; then
    printf '%s\n' "${HOME}/AppData/Local/fly/flyctl.exe"
    return
  fi
  if [[ -n "${HOME:-}" && -x "${HOME}/.fly/bin/flyctl" ]]; then
    printf '%s\n' "${HOME}/.fly/bin/flyctl"
    return
  fi
  return 1
}

if ! FLY="$(fly_bin)"; then
  echo "flyctl is not installed. See scripts/fly-magarr-smoke.md." >&2
  exit 2
fi

logged_in=0
if [[ -n "${FLY_API_TOKEN:-}" ]]; then
  logged_in=1
elif "$FLY" auth whoami >/dev/null 2>&1; then
  logged_in=1
fi

if (( logged_in == 0 )); then
  cat >&2 <<EOF
HARD GATE: Fly login is missing. FLY_API_TOKEN is unset and fly auth whoami failed.
Deploy was not attempted.

Owner action:
  1. & "\$env:LOCALAPPDATA\\fly\\flyctl.exe" auth login
     Complete the browser sign-in for the Fly account.
     Or set FLY_API_TOKEN to a deploy token from the Fly dashboard.
  2. Do not commit the token or paste it into chat.
  3. Re-run: bash scripts/fly-magarr-smoke.sh

Details: scripts/fly-magarr-smoke.md
EOF
  exit 2
fi

echo "flyctl=$("$FLY" version)"
org_args=()
if [[ -n "${FLY_ORG:-}" ]]; then
  org_args=(--org "$FLY_ORG")
fi
if ! "$FLY" status -a "$APP" >/dev/null 2>&1; then
  "$FLY" apps create "$APP" "${org_args[@]}"
fi

if ! "$FLY" volumes list -a "$APP" --json | grep -F -q "\"$VOLUME\""; then
  "$FLY" volumes create "$VOLUME" --app "$APP" --region "$REGION" --size 1 --yes
fi

# --ha defaults to true and would ask for a second Machine. One volume can
# attach to only one Machine, so this smoke stays a single Machine.
"$FLY" deploy "$ROOT" \
  --config "$CONFIG" \
  --dockerfile "$DOCKERFILE" \
  --remote-only \
  --ha=false \
  --yes \
  --app "$APP"

echo "TCP health checks:"
"$FLY" checks list -a "$APP" || true
echo "In-machine HTTP check (expect 200):"
echo "  $FLY ssh console -a $APP -C \"curl -fsS -o /dev/null -w '%{http_code}' http://127.0.0.1:8787/\""
echo "Public https://${APP}.fly.dev/ still needs publicUrl and trustedProxies. See scripts/fly-magarr-smoke.md."
