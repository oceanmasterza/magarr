#!/usr/bin/env bash
# Build the Docker image and the NAS-style archives, install each one in a
# container, and require the Magarr web UI on http://127.0.0.1:8787.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
PORT=8787
OUT="$ROOT/output/nas-docker-proof"
mkdir -p "$OUT"

if ! command -v docker >/dev/null; then
  echo "docker is required" >&2
  exit 1
fi
docker info >/dev/null

cleanup() {
  local code=$?
  if [[ "$code" -ne 0 ]]; then
    echo "PROOF_FAILED code=$code" >&2
    docker logs magarr-docker >"$OUT/docker-fail.log" 2>&1 || true
    docker logs magarr-nas-synology >"$OUT/synology-fail.log" 2>&1 || true
    docker logs magarr-nas-qnap >"$OUT/qnap-fail.log" 2>&1 || true
  fi
}
trap cleanup EXIT

wait_ui() {
  local label="$1"
  local ok=0
  for _ in $(seq 1 150); do
    if curl -fsS --max-time 2 "http://127.0.0.1:${PORT}/" | grep -q "Create your Magarr login"; then
      ok=1
      break
    fi
    sleep 2
  done
  if [[ "$ok" -ne 1 ]]; then
    echo "$label web UI did not become ready" >&2
    return 1
  fi
  curl -fsS "http://127.0.0.1:${PORT}/" | grep -q "Magazine library"
  curl -fsS "http://127.0.0.1:${PORT}/api/v1/auth/options" | grep -q '"setupRequired":true'
}

check_api() {
  local token_path="$1"
  local token
  token="$(docker exec "$2" cat "$token_path")"
  curl -fsS -H "Authorization: Bearer ${token}" "http://127.0.0.1:${PORT}/api/v1/import-lists" | grep -q magarr-mainstream
}

check_parser() {
  local name="$1"
  local app="$2"
  docker exec "$name" bash -lc "cd '$app' && node --test test/arr-bridge.test.mjs"
  docker exec "$name" bash -lc "bash '$app/scripts/linux-newznab-fixture-smoke.sh' '$app'"
}

echo "Building NAS archives"
bash "$ROOT/scripts/package-nas.sh" | tee "$OUT/package.log"
SPK="$ROOT/output/magarr-0.1.0-synology-x64.spk"
QARCHIVE="$ROOT/output/magarr-0.1.0-qnap-x64.tar"
[[ -f "$SPK" && -f "$QARCHIVE" ]] || { echo "Missing package output" >&2; exit 1; }

# Give the image build the published ArrBridge without a second download when
# the cache from package-nas.sh is already filled.
bash "$ROOT/scripts/fetch-published-arr-bridge.sh" "$ROOT/runtime/arr-bridge"

echo "Building and starting Docker compose"
docker compose -f "$ROOT/distribution/docker/docker-compose.yml" down -v --remove-orphans >/dev/null 2>&1 || true
docker compose -f "$ROOT/distribution/docker/docker-compose.yml" up -d --build
wait_ui docker
check_api /opt/magarr/runtime/api-token magarr-docker
docker logs magarr-docker 2>&1 | tee "$OUT/docker.log" | grep -q "Magarr API listening"
check_parser magarr-docker /opt/magarr
echo "DOCKER_UI_OK image=magarr:0.1.0-local url=http://127.0.0.1:${PORT}/"
docker compose -f "$ROOT/distribution/docker/docker-compose.yml" down -v --remove-orphans

echo "Building NAS test image"
docker build -f "$ROOT/distribution/nas/Dockerfile.smoke" -t magarr-nas-smoke "$ROOT"

run_nas() {
  local platform="$1"
  local archive="$2"
  local name="$3"
  local token_path="$4"
  local log_path="$5"
  local app="$6"
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker run -d --name "$name" -p "${PORT}:8787" \
    -v "$archive:/pkg/package:ro" \
    magarr-nas-smoke "$platform" /pkg/package
  wait_ui "$platform"
  check_api "$token_path" "$name"
  docker exec "$name" grep -q "Magarr API listening" "$log_path"
  check_parser "$name" "$app"
  docker logs "$name" >"$OUT/${platform}.log" 2>&1 || true
  docker exec "$name" cat "$log_path" >"$OUT/${platform}-server.log"
  echo "NAS_${platform^^}_UI_OK archive=$archive url=http://127.0.0.1:${PORT}/"
  docker rm -f "$name" >/dev/null
}

run_nas synology "$SPK" magarr-nas-synology \
  /var/packages/magarr/target/runtime/api-token \
  /var/packages/magarr/var/magarr.log \
  /var/packages/magarr/target
run_nas qnap "$QARCHIVE" magarr-nas-qnap \
  /share/CACHEDEV1_DATA/.qpkg/Magarr/runtime/api-token \
  /share/CACHEDEV1_DATA/.qpkg/Magarr/var/magarr.log \
  /share/CACHEDEV1_DATA/.qpkg/Magarr

echo "NAS_DOCKER_PROOF_OK"
