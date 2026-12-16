#!/usr/bin/env bash
# Write first-run settings, the local API token, and the disabled mainstream
# import list. Existing files are left unchanged.
set -euo pipefail

RUNTIME=""
DATA=""
PORT=8786
BIND="127.0.0.1"
PDFINFO=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --runtime) RUNTIME="$2"; shift 2 ;;
    --data) DATA="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --bind) BIND="$2"; shift 2 ;;
    --pdfinfo) PDFINFO="$2"; shift 2 ;;
    -h|--help)
      echo "Usage: write-magarr-firstrun.sh --runtime DIR --data DIR [--port N] [--bind ADDR] [--pdfinfo PATH]"
      exit 0
      ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done

[[ -n "$RUNTIME" && -n "$DATA" ]] || { echo "--runtime and --data are required" >&2; exit 2; }
[[ "$BIND" == "127.0.0.1" || "$BIND" == "0.0.0.0" ]] || { echo "Invalid bind address" >&2; exit 2; }
[[ "$PORT" =~ ^[0-9]+$ ]] || { echo "Invalid port" >&2; exit 2; }
if [[ -z "$PDFINFO" ]]; then
  PDFINFO="$(command -v pdfinfo || true)"
fi
[[ -n "$PDFINFO" ]] || PDFINFO="/usr/bin/pdfinfo"
case "$PDFINFO$DATA$RUNTIME" in
  *\"*|*'\'*) echo "Refusing a path that cannot be written as JSON" >&2; exit 2 ;;
esac

mkdir -p "$DATA/library" "$DATA/downloads/magazines" "$DATA/telegram-downloads" "$RUNTIME/connection-secrets"

if [[ ! -f "$RUNTIME/settings.json" ]]; then
  cat > "$RUNTIME/settings.json" <<EOF
{
  "port": $PORT,
  "bindAddress": "$BIND",
  "pdfinfo": "$PDFINFO",
  "downloadRoot": "$DATA/downloads/magazines",
  "libraryRoot": "$DATA/library"
}
EOF
  chmod 600 "$RUNTIME/settings.json"
fi

if [[ ! -f "$RUNTIME/api-token" ]]; then
  python3 - <<'PY' > "$RUNTIME/api-token"
import secrets
print(secrets.token_hex(32), end='')
PY
  chmod 600 "$RUNTIME/api-token"
fi

if [[ ! -f "$RUNTIME/connection-secrets/import-lists.json" ]]; then
  cat > "$RUNTIME/connection-secrets/import-lists.json" <<'EOF'
{
  "revision": 0,
  "items": [
    {
      "id": "magarr-mainstream",
      "name": "Magarr mainstream catalogue",
      "url": "https://magarr.media/catalogue/mainstream-v1.json",
      "enabled": false,
      "autoImport": false,
      "intervalMinutes": 1440,
      "exclusions": []
    }
  ]
}
EOF
  chmod 600 "$RUNTIME/connection-secrets/import-lists.json"
fi

echo "MAGARR_FIRSTRUN_OK runtime=$RUNTIME data=$DATA port=$PORT bind=$BIND"
