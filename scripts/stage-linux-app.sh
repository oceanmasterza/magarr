#!/usr/bin/env bash
# Stage only public application inputs. Never traverse a working runtime or user library.
set -euo pipefail
dest="${1:?Usage: stage-linux-app.sh DEST}"
mkdir -p "$dest"
dest="$(cd "$dest" && pwd -P)"
stage="$(realpath "$0")"
cd "${2:-$(dirname "$stage")/..}"
rsync -rRp --chmod=D755,F644 \
  --exclude='/src/support-review.mjs' --exclude='*.local.json' --exclude='.env*' \
  --exclude='*.[pP][dD][fF]' --exclude='*.[cC][bB][zZ]' --exclude='*.[eE][pP][uU][bB]' \
  package.json package-lock.json LICENSE THIRD-PARTY-NOTICES.txt licenses \
  config/{dotnet-runtime-linux.json,pilot-policy.json,telegram-runtime.json,telegram-requirements.txt} \
  data/{mainstream-catalogue,pilot-catalogue,verified-issues}.json schemas \
  src/*.mjs web test/arr-bridge.test.mjs \
  scripts/{start-server,seed-metadata,linux-newznab-fixture-*}.mjs \
  scripts/{install-telegram-packages,telegram_bridge,telegram_public_search}.py \
  scripts/{install-linux,install-linux-dotnet,check-linux-install,linux-newznab-fixture-smoke,magarr-service,write-magarr-firstrun,fetch-published-arr-bridge}.sh \
  distribution/linux/magarr.service "$dest/"
install -m755 "$stage" "$dest/scripts/stage-linux-app.sh"
sed -i 's/\r$//' "$dest"/scripts/*.sh "$dest/distribution/linux/magarr.service"
chmod 755 "$dest"/scripts/*.sh
if [[ -f runtime/arr-bridge/ArrBridge.dll ]]; then
  mkdir -p "$dest/runtime/arr-bridge"
  rsync -r --chmod=D755,F644 runtime/arr-bridge/ "$dest/runtime/arr-bridge/"
fi
bash "$dest/scripts/fetch-published-arr-bridge.sh" "$dest/runtime/arr-bridge"
