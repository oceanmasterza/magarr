#!/usr/bin/env bash
# Disposable Compose project and NAS containers. Never publish a host port.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
docker info >/dev/null
mkdir -p "$ROOT/output"
OUT="$(mktemp -d "$ROOT/output/nas-docker-XXXXXXXX")"
project="$(basename "$OUT" | tr '[:upper:]' '[:lower:]')"
cat > "$OUT/isolated.yaml" <<EOF
services:
  magarr:
    ports: !reset []
    image: $project:app
    restart: "no"
EOF
compose=(docker compose -p "$project" -f distribution/docker/docker-compose.yml -f "$OUT/isolated.yaml")
"${compose[@]}" config --format json | python3 -c 'import json,sys; assert not json.load(sys.stdin)["services"]["magarr"].get("ports")'
nas=""

cleanup() {
  local code=$?
  if [[ -n "$nas" ]]; then
    docker logs "$nas" >"$OUT/nas.log" 2>&1 || true
    docker rm -f "$nas" >/dev/null || true
  fi
  "${compose[@]}" logs >"$OUT/compose.log" 2>&1 || true
  "${compose[@]}" down -v || true
  docker image rm "$project:app" "$project:nas" >/dev/null 2>&1 || true
  echo "proof exit=$code logs=$OUT"
}
trap cleanup EXIT

check_install() {
  local id="$1" app="$2"
  [[ -z "$(docker port "$id")" ]]
  docker exec -i -w "$app" "$id" node --input-type=module < scripts/check-linux-health.mjs
  docker exec -w "$app" "$id" node --test test/arr-bridge.test.mjs
  docker exec -w "$app" "$id" bash scripts/linux-newznab-fixture-smoke.sh "$app"
}

MAGARR_NAS_OUT="$OUT" bash scripts/package-nas.sh | tee "$OUT/package.log"
(cd "$OUT" && sha256sum -c *.sha256)
docker build -f distribution/docker/Dockerfile -t "$project:app" .
"${compose[@]}" up -d --no-build --wait --wait-timeout 120
id="$("${compose[@]}" ps -q magarr)"
check_install "$id" /opt/magarr
docker exec "$id" sh -ec 'echo test > /data/library/probe; echo test > telegram-downloads/probe; sha256sum runtime/settings.json runtime/api-token /data/library/probe telegram-downloads/probe > runtime/checks'
"${compose[@]}" up -d --no-build --force-recreate --wait --wait-timeout 120
next="$("${compose[@]}" ps -q magarr)"
[[ "$next" != "$id" ]]
docker exec "$next" sha256sum -c runtime/checks
check_install "$next" /opt/magarr
docker logs "$next" >"$OUT/docker.log" 2>&1
grep 'Magarr API listening' "$OUT/docker.log"
echo DOCKER_UI_OK
# Free the guest before the package containers. Leaving Compose up
# alongside a second Magarr install exhausted an 8 GiB test VM.
"${compose[@]}" stop
docker build -f distribution/nas/Dockerfile.smoke -t "$project:nas" .

run_nas() {
  local platform="$1" archive="$2" app="$3" data="$4" pass
  nas="$(docker run -d --init --memory 3g --memory-swap 3g -v "$archive:/pkg/package:ro" "$project:nas" "$platform" /pkg/package)"
  for pass in 1 2; do
    docker exec "$nas" timeout 180 bash -c 'until curl -fs -o /dev/null http://127.0.0.1:8786/; do sleep 1; done'
    check_install "$nas" "$app"
    docker exec "$nas" grep 'Magarr API listening' "$data/magarr.log"
    if [[ "$pass" == 1 ]]; then
      docker exec -w "$app" "$nas" sh -ec 'sha256sum runtime/settings.json runtime/api-token > runtime/checks'
      docker restart "$nas"
    fi
  done
  docker exec -w "$app" "$nas" sha256sum -c runtime/checks
  docker logs "$nas" >"$OUT/$platform.log" 2>&1
  docker rm -f "$nas" >/dev/null
  nas=""
  echo "NAS_${platform^^}_UI_OK"
}

run_nas synology "$OUT"/*.spk /var/packages/magarr/target /var/packages/magarr/var
qnap=/share/CACHEDEV1_DATA/.qpkg/Magarr
run_nas qnap "$OUT"/*.tar "$qnap" "$qnap/var"

echo "NAS_DOCKER_PROOF_OK"
