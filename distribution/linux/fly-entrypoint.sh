#!/usr/bin/env bash
# Experimental smoke entrypoint. Not a supported Magarr service manager.
# Listens on 0.0.0.0 so Fly Proxy (or another single reverse proxy) can connect.
# Do not publish container port 8787 on a LAN interface and skip the proxy.
set -euo pipefail

DATA="${MAGARR_DATA:-/data}"
LISTEN="${MAGARR_PORT:-8787}"
PDFINFO="${MAGARR_PDFINFO:-/usr/bin/pdfinfo}"

if ! [[ "$LISTEN" =~ ^[0-9]+$ ]] || (( LISTEN < 1024 || LISTEN > 65535 )); then
  echo "Invalid MAGARR_PORT: $LISTEN" >&2
  exit 1
fi
if [[ ! -x "$PDFINFO" ]]; then
  echo "pdfinfo is not executable: $PDFINFO" >&2
  exit 1
fi

# The platform supplies one disk. Keep the existing /data/runtime layout,
# without a privileged bind mount or a linked state directory.
mkdir -p "$DATA/runtime"
rsync -a --exclude=/runtime /opt/magarr/ "$DATA/"

# First boot only. Later edits on the volume are kept, including proxy trust.
if [[ ! -f "$DATA/runtime/settings.json" ]]; then
  proxy_json="[]"
  if [[ -n "${MAGARR_TRUSTED_PROXIES:-}" ]]; then
    proxy_json="["
    first=1
    IFS=',' read -ra parts <<< "$MAGARR_TRUSTED_PROXIES"
    for part in "${parts[@]}"; do
      part="${part//[[:space:]]/}"
      [[ -n "$part" ]] || continue
      [[ "$part" != *\"* && "$part" != *\\* ]] || { echo "Invalid trusted proxy token" >&2; exit 1; }
      if (( first )); then first=0; else proxy_json+=","; fi
      proxy_json+="\"$part\""
    done
    proxy_json+="]"
    [[ "$proxy_json" != "[]" ]] || { echo "MAGARR_TRUSTED_PROXIES was empty" >&2; exit 1; }
  fi

  public_line=""
  if [[ -n "${MAGARR_PUBLIC_URL:-}" ]]; then
    [[ "$MAGARR_PUBLIC_URL" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?/$ ]] || {
      echo "MAGARR_PUBLIC_URL must be an https origin with a trailing slash" >&2
      exit 1
    }
    public_line="  \"publicUrl\": \"${MAGARR_PUBLIC_URL}\","
  fi

  cat > "$DATA/runtime/settings.json" <<EOF
{
  "port": $LISTEN,
  "bindAddress": "0.0.0.0",
  "pdfinfo": "$PDFINFO",
  "downloadRoot": "$DATA/downloads/magazines",
  "libraryRoot": "$DATA/library",
  "minimumFreeSpaceMiB": 0,
${public_line}
  "trustedProxies": $proxy_json
}
EOF
  chmod 600 "$DATA/runtime/settings.json"
  SETTINGS_FILE="$DATA/runtime/settings.json" node --input-type=commonjs -e "const fs=require('node:fs'); const s=JSON.parse(fs.readFileSync(process.env.SETTINGS_FILE,'utf8')); if(s.bindAddress!=='0.0.0.0'||!Number.isInteger(s.port)||s.port<1024) process.exit(1);"
  echo "Wrote first-boot settings with bindAddress 0.0.0.0"
else
  echo "Keeping existing $DATA/runtime/settings.json"
fi

export MAGARR_APP="$DATA"
exec bash /opt/magarr/distribution/docker/docker-entrypoint.sh
