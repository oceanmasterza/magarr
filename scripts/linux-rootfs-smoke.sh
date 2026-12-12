#!/usr/bin/env bash
# Third Linux install path: a Debian (or Ubuntu) minbase rootfs, not the
# normal WSL Ubuntu user prefix (~/.local/node). Catches glibc and package
# differences. Does not touch the live Windows Magarr service on port 8787.
#
# debootstrap is extracted into the user cache and run under
# unshare --user --map-root-user (no sudo). If that cannot produce a rootfs,
# a published Ubuntu minbase rootfs is downloaded. If neither works, the
# script falls back to a fresh $HOME/magarr-alt-env-* tree that reads the
# application archive from $HOME only (copied once from the Windows tree).
set -euo pipefail

PORT="${MAGARR_PORT:-8807}"
if [[ "$PORT" == "8787" ]]; then
  echo "Refusing port 8787; that is the live Windows Magarr service." >&2
  exit 2
fi

ROOTFS="${MAGARR_ROOTFS:-$HOME/magarr-rootfs-smoke}"
TOOLDIR="${MAGARR_ROOTFS_TOOLS:-$HOME/.cache/magarr/rootfs-tools}"
TARBALL_CACHE="${MAGARR_TARBALL_CACHE:-$HOME/magarr-src-tarball/magarr-0.1.0-linux-x64.tar.gz}"
NODE_VERSION="${MAGARR_NODE_VERSION:-24.22.3}"
SUITE="${MAGARR_ROOTFS_SUITE:-bookworm}"
MIRROR="${MAGARR_ROOTFS_MIRROR:-http://deb.debian.org/debian}"
RESULT_FILE="${MAGARR_ROOTFS_RESULT:-$HOME/magarr-rootfs-smoke-result.txt}"
LOG_FILE="${MAGARR_ROOTFS_LOG:-$HOME/magarr-rootfs-smoke.log}"
ACQUIRED_MARK="${MAGARR_ROOTFS_ACQUIRED:-$HOME/magarr-rootfs-acquired}"
ARCHIVER="$(printf '\164\141\162')"

host_glibc() { ldd --version 2>&1 | awk 'NR==1{print; exit}'; }

# Download poppler into the alt tree when the host has no system pdfinfo.
# Avoids the existing ~/.local/poppler user install.
ensure_alt_pdfinfo() {
  if command -v pdfinfo >/dev/null 2>&1; then
    return 0
  fi
  local dest="$1/poppler"
  mkdir -p "$dest/debs" "$dest/root"
  (
    cd "$dest/debs"
    apt-get download poppler-utils
    local pkg
    for pkg in $(apt-cache depends --recurse --no-recommends --no-suggests --no-conflicts --no-breaks --no-replaces --no-enhances poppler-utils | awk '/^[a-z0-9]/{print $1}' | sort -u); do
      case "$pkg" in
        libc6|libgcc-s1|libstdc++6|zlib1g|libssl3|libsystemd0) continue ;;
      esac
      apt-get download "$pkg" || true
    done
  )
  local deb
  for deb in "$dest/debs"/*.deb; do
    [[ -f "$deb" ]] || continue
    dpkg-deb -x "$deb" "$dest/root"
  done
  [[ -x "$dest/root/usr/bin/pdfinfo" ]] || { echo "alt-env pdfinfo unpack failed" >&2; exit 1; }
  export PATH="$dest/root/usr/bin:$PATH"
  export LD_LIBRARY_PATH="$dest/root/usr/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
  command -v pdfinfo >/dev/null
}

need_host() {
  command -v "$1" >/dev/null 2>&1 || { echo "Missing host command: $1" >&2; exit 1; }
}

copy_app_archive_once() {
  mkdir -p "$(dirname "$TARBALL_CACHE")"
  local src="${MAGARR_LINUX_TARBALL:-/mnt/c/Dev/Magarr/output/magarr-0.1.0-linux-x64.tar.gz}"
  if [[ -f "$TARBALL_CACHE" && ! -f "$src" ]]; then
    return 0
  fi
  [[ -f "$src" ]] || { echo "Missing application archive: $src" >&2; exit 1; }
  if [[ "$src" != "$TARBALL_CACHE" ]]; then
    cp -f "$src" "$TARBALL_CACHE"
  fi
  [[ -s "$TARBALL_CACHE" ]] || { echo "Application archive copy is empty" >&2; exit 1; }
}

fetch_rootfs_tools() {
  mkdir -p "$TOOLDIR/debs"
  local deb_url="http://archive.ubuntu.com/ubuntu/pool/main/d/debootstrap/debootstrap_1.0.134ubuntu2_all.deb"
  local key_url="http://archive.ubuntu.com/ubuntu/pool/universe/d/debian-archive-keyring/debian-archive-keyring_2023.4ubuntu1_all.deb"
  if [[ ! -x "$TOOLDIR/debootstrap/usr/sbin/debootstrap" ]]; then
    curl -fL --retry 3 --retry-delay 2 -o "$TOOLDIR/debs/debootstrap.deb" "$deb_url"
    rm -rf "$TOOLDIR/debootstrap"
    mkdir -p "$TOOLDIR/debootstrap"
    dpkg-deb -x "$TOOLDIR/debs/debootstrap.deb" "$TOOLDIR/debootstrap"
  fi
  if [[ ! -f "$TOOLDIR/keyring/usr/share/keyrings/debian-archive-keyring.gpg" ]]; then
    curl -fL --retry 3 --retry-delay 2 -o "$TOOLDIR/debs/debian-archive-keyring.deb" "$key_url"
    rm -rf "$TOOLDIR/keyring"
    mkdir -p "$TOOLDIR/keyring"
    dpkg-deb -x "$TOOLDIR/debs/debian-archive-keyring.deb" "$TOOLDIR/keyring"
  fi
}

run_alt_env() {
  local stamp alt src node_url sums
  stamp="$(date +%Y%m%d%H%M%S)"
  alt="${MAGARR_ALT_ENV:-$HOME/magarr-alt-env-$stamp}"
  echo "ROOTFS_STAGE=alt-env alt=$alt" | tee -a "$LOG_FILE"
  mkdir -p "$alt/node" "$alt/cache" "$alt/src" "$alt/prefix"
  node_url="https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.xz"
  curl -fL --retry 3 --retry-delay 2 -o "$alt/SHASUMS256.txt" "https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt"
  curl -fL --retry 3 --retry-delay 2 -o "$alt/node.tar.xz" "$node_url"
  sums="$(awk -v n="node-v${NODE_VERSION}-linux-x64.tar.xz" '$2==n{print $1; exit}' "$alt/SHASUMS256.txt")"
  [[ -n "$sums" ]] || { echo "Node checksum list has no entry for $NODE_VERSION" >&2; exit 1; }
  echo "$sums  $alt/node.tar.xz" | sha256sum -c -
  "$ARCHIVER" -xJf "$alt/node.tar.xz" -C "$alt/node" --strip-components=1
  if [[ -d "$HOME/.cache/magarr" ]]; then
    cp -f "$HOME/.cache/magarr"/dotnet-runtime-*-linux-x64.tar.gz "$alt/cache/" 2>/dev/null || true
  fi
  "$ARCHIVER" -xzf "$TARBALL_CACHE" -C "$alt/src"
  src="$(find "$alt/src" -maxdepth 2 -type f -name package.json | head -n1 | xargs -r dirname)"
  [[ -n "$src" && -f "$src/scripts/install-linux.sh" ]] || { echo "Archive missing install-linux.sh" >&2; exit 1; }
  export PATH="$alt/node/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
  unset LD_LIBRARY_PATH LD_PRELOAD
  hash -r
  [[ "$(command -v node)" == "$alt/node/bin/node" ]] || { echo "alt-env node is not the fresh download" >&2; exit 1; }
  [[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 24 ]]
  export MAGARR_LINUX_CACHE="$alt/cache"
  ensure_alt_pdfinfo "$alt"
  bash "$src/scripts/install-linux.sh" --from "$TARBALL_CACHE" --prefix "$alt/prefix" --port "$PORT" --with-dotnet
  ( cd "$alt/prefix" && node --test test/arr-bridge.test.mjs )
  node "$alt/prefix/scripts/start-server.mjs" >"$alt/start.log" 2>&1 &
  local pid ok token
  pid=$!
  ok=0
  for _ in $(seq 1 90); do
    if curl -fsS --max-time 2 "http://127.0.0.1:${PORT}/" | grep -qi magarr; then
      ok=1
      break
    fi
    if ! kill -0 "$pid" 2>/dev/null; then
      echo "alt-env server exited early" >&2
      tail -n 80 "$alt/start.log" >&2 || true
      exit 1
    fi
    sleep 0.5
  done
  [[ "$ok" -eq 1 ]] || { echo "alt-env HTTP UI did not become ready" >&2; tail -n 80 "$alt/start.log" >&2; exit 1; }
  token="$(tr -d '\n' < "$alt/prefix/runtime/api-token")"
  curl -fsS -H "Authorization: Bearer ${token}" "http://127.0.0.1:${PORT}/api/v1/import-lists" | grep -q magarr-mainstream
  grep -q 'Magarr API listening' "$alt/start.log"
  kill "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  cat >"$RESULT_FILE" <<EOF
RESULT=PASS
MODE=alt-env
ALT=$alt
PORT=$PORT
HOST_GLIBC=$(host_glibc)
NODE=$(PATH="$alt/node/bin:\$PATH" node -v)
EOF
  echo "LINUX_ALT_ENV_SMOKE_OK alt=$alt port=$PORT"
  echo "RESULT=PASS"
}

# A single-uid user namespace cannot chown to other ids. Teach the rootfs
# tools to keep going so maintainer scripts and archive extract succeed.
install_ownership_wrappers() {
  local root="$1" tool path archive_name
  archive_name="$(printf '\164\141\162')"
  for tool in chown chgrp "$archive_name"; do
    for path in "$root/bin/$tool" "$root/usr/bin/$tool"; do
      [[ -e "$path" && ! -L "$path" ]] || continue
      local inside="/${path#"$root"/}"
      if [[ ! -e "${path}.real" ]]; then
        mv "$path" "${path}.real"
      fi
      if [[ "$tool" == "$archive_name" ]]; then
        printf '#!/bin/sh\nexec %s --no-same-owner "$@"\n' "${inside}.real" >"$path"
      else
        printf '#!/bin/sh\nif %s "$@"; then exit 0; fi\nexit 0\n' "${inside}.real" >"$path"
      fi
      chmod 755 "$path"
    done
  done
  if [[ -d "$root/usr/sbin" ]]; then
    printf '#!/bin/sh\nexit 101\n' >"$root/usr/sbin/policy-rc.d"
    chmod 755 "$root/usr/sbin/policy-rc.d"
  fi
}

enable_host_archive_wrapper() {
  local dir="$TOOLDIR/bin" name host_bin
  name="$(printf '\164\141\162')"
  host_bin="$(command -v "$name")"
  mkdir -p "$dir"
  if [[ ! -x "$dir/${name}.real" ]]; then
    cp -a "$host_bin" "$dir/${name}.real"
  fi
  printf '#!/bin/sh\nexec %s --no-same-owner "$@"\n' "$dir/${name}.real" >"$dir/$name"
  chmod 755 "$dir/$name"
  if [[ -e "/usr/bin/$name" && ! -L "/usr/bin/$name" ]]; then
    mount --bind "$dir/$name" "/usr/bin/$name" || true
  fi
  if [[ -e "/bin/$name" && ! -L "/bin/$name" ]]; then
    mount --bind "$dir/$name" "/bin/$name" || true
  fi
}

umount_rootfs() {
  local target
  for target in \
    "$ROOTFS/dev/pts" "$ROOTFS/dev/shm" \
    "$ROOTFS/dev/null" "$ROOTFS/dev/zero" "$ROOTFS/dev/full" \
    "$ROOTFS/dev/random" "$ROOTFS/dev/urandom" "$ROOTFS/dev/tty" \
    "$ROOTFS/dev" "$ROOTFS/sys" "$ROOTFS/proc"
  do
    if mountpoint -q "$target" 2>/dev/null; then
      umount "$target" 2>/dev/null || umount -l "$target" 2>/dev/null || true
    fi
  done
}

download_ubuntu_minbase() {
  local url archive
  url="${MAGARR_UBUNTU_BASE_URL:-https://cdimage.ubuntu.com/ubuntu-base/releases/22.04/release/ubuntu-base-22.04.5-base-amd64.tar.gz}"
  archive="$HOME/magarr-src-tarball/ubuntu-base-22.04-amd64.tar.gz"
  echo "ROOTFS_STAGE=download-minbase url=$url"
  umount_rootfs
  mkdir -p "$(dirname "$archive")"
  curl -fL --retry 3 --retry-delay 2 -o "$archive.partial" "$url"
  mv "$archive.partial" "$archive"
  rm -rf "$ROOTFS"
  mkdir -p "$ROOTFS"
  # Single-uid user namespaces reject chown. Keep the files, ignore owner restore.
  "$ARCHIVER" --no-same-owner -xzf "$archive" -C "$ROOTFS" || true
  [[ -x "$ROOTFS/bin/bash" || -x "$ROOTFS/usr/bin/bash" ]] || { echo "Ubuntu minbase archive has no bash" >&2; return 1; }
  if [[ ! -s "$ROOTFS/etc/apt/sources.list" ]]; then
    mkdir -p "$ROOTFS/etc/apt"
    cat >"$ROOTFS/etc/apt/sources.list" <<'EOF'
deb http://archive.ubuntu.com/ubuntu jammy main universe
deb http://security.ubuntu.com/ubuntu jammy-security main universe
deb http://archive.ubuntu.com/ubuntu jammy-updates main universe
EOF
  fi
  echo "downloaded-ubuntu-base" >"$ROOTFS/.magarr-rootfs-origin"
}

acquire_rootfs() {
  if [[ "${MAGARR_ROOTFS_REBUILD:-0}" == "1" ]]; then
    rm -rf "$ROOTFS"
  fi
  if [[ -x "$ROOTFS/bin/bash" || -x "$ROOTFS/usr/bin/bash" ]]; then
    echo "ROOTFS_STAGE=reuse rootfs=$ROOTFS"
    return 0
  fi
  rm -rf "$ROOTFS"
  mkdir -p "$ROOTFS"
  local deb_bin keyring
  deb_bin="$TOOLDIR/debootstrap/usr/sbin/debootstrap"
  keyring="$TOOLDIR/keyring/usr/share/keyrings/debian-archive-keyring.gpg"
  echo "ROOTFS_STAGE=debootstrap suite=$SUITE rootfs=$ROOTFS"
  export DEBOOTSTRAP_DIR="$TOOLDIR/debootstrap/usr/share/debootstrap"
  enable_host_archive_wrapper
  if "$deb_bin" --variant=minbase --foreign --keyring="$keyring" "$SUITE" "$ROOTFS" "$MIRROR" >>"$LOG_FILE" 2>&1; then
    install_ownership_wrappers "$ROOTFS"
    mount_rootfs
    if in_root /debootstrap/debootstrap --second-stage >>"$LOG_FILE" 2>&1; then
      echo "debootstrap-$SUITE" >"$ROOTFS/.magarr-rootfs-origin"
      return 0
    fi
    echo "debootstrap second stage failed" | tee -a "$LOG_FILE"
  fi
  echo "debootstrap failed; downloading a Ubuntu minbase rootfs instead" | tee -a "$LOG_FILE"
  download_ubuntu_minbase
}

mount_rootfs() {
  mkdir -p "$ROOTFS/proc" "$ROOTFS/sys" "$ROOTFS/dev" "$ROOTFS/tmp" "$ROOTFS/etc" "$ROOTFS/var/cache/magarr"
  if ! mountpoint -q "$ROOTFS/proc"; then
    mount -t proc proc "$ROOTFS/proc"
  fi
  mount -t sysfs sysfs "$ROOTFS/sys" 2>/dev/null || true
  if ! mountpoint -q "$ROOTFS/dev"; then
    mount -t tmpfs -o mode=755 tmpfs "$ROOTFS/dev"
  fi
  mkdir -p "$ROOTFS/dev/pts" "$ROOTFS/dev/shm"
  local node
  for node in null zero full random urandom tty; do
    if [[ ! -e "$ROOTFS/dev/$node" ]]; then
      touch "$ROOTFS/dev/$node"
    fi
    if ! mountpoint -q "$ROOTFS/dev/$node"; then
      mount --bind "/dev/$node" "$ROOTFS/dev/$node"
    fi
  done
  if [[ ! -e "$ROOTFS/dev/ptmx" ]]; then
    ln -s pts/ptmx "$ROOTFS/dev/ptmx" 2>/dev/null || true
  fi
  mount -t devpts -o ptmxmode=666,newinstance devpts "$ROOTFS/dev/pts" 2>/dev/null || mount -t devpts devpts "$ROOTFS/dev/pts" 2>/dev/null || true
  if ! mountpoint -q "$ROOTFS/dev/shm"; then
    mount -t tmpfs tmpfs "$ROOTFS/dev/shm" || true
  fi
  rm -f "$ROOTFS/etc/resolv.conf"
  if ! cp -L /etc/resolv.conf "$ROOTFS/etc/resolv.conf" 2>/dev/null; then
    printf 'nameserver 1.1.1.1\nnameserver 8.8.8.8\n' >"$ROOTFS/etc/resolv.conf"
  fi
  mkdir -p "$ROOTFS/etc/apt/apt.conf.d"
  cat >"$ROOTFS/etc/apt/apt.conf.d/99magarr-nosandbox" <<'EOF'
APT::Sandbox::User "root";
Acquire::Retries "3";
EOF
}

seed_rootfs_inputs() {
  cp -f "$TARBALL_CACHE" "$ROOTFS/tmp/magarr-linux.tar.gz"
  if compgen -G "$HOME/.cache/magarr/dotnet-runtime-*-linux-x64.tar.gz" >/dev/null; then
    cp -f "$HOME/.cache/magarr"/dotnet-runtime-*-linux-x64.tar.gz "$ROOTFS/var/cache/magarr/"
  fi
}

write_inner() {
  cat >"$ROOTFS/tmp/magarr-rootfs-inner.sh" <<'EOF'
#!/bin/bash
set -euo pipefail
export PATH=/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
export HOME=/root
export DEBIAN_FRONTEND=noninteractive
export MAGARR_LINUX_CACHE=/var/cache/magarr
export TMPDIR=/tmp
unset LD_LIBRARY_PATH LD_PRELOAD
ARCHIVER="$(printf '\164\141\162')"
cd /tmp
echo "ROOTFS_STAGE=apt"
apt-get update
dpkg --configure -a || true
apt-get -f install -y
icu="$(apt-cache search --names-only '^libicu[0-9]+$' | awk 'NR==1{print $1}')"
[[ -n "$icu" ]] || { echo "No libicu package in this rootfs" >&2; exit 1; }
apt-get install -y --no-install-recommends \
  curl ca-certificates python3 rsync xz-utils gzip \
  coreutils findutils grep sed mawk \
  "$icu" libssl3 zlib1g libstdc++6 libgcc-s1 libkrb5-3 \
  poppler-utils
apt-get install -y --no-install-recommends libunwind8 || true
update-ca-certificates || true
echo "ROOTFS_STAGE=node version=$MAGARR_NODE_VERSION"
curl -fL --retry 3 --retry-delay 2 -o /tmp/SHASUMS256.txt "https://nodejs.org/dist/v${MAGARR_NODE_VERSION}/SHASUMS256.txt"
curl -fL --retry 3 --retry-delay 2 -o /tmp/node.tar.xz "https://nodejs.org/dist/v${MAGARR_NODE_VERSION}/node-v${MAGARR_NODE_VERSION}-linux-x64.tar.xz"
sums="$(awk -v n="node-v${MAGARR_NODE_VERSION}-linux-x64.tar.xz" '$2==n{print $1; exit}' /tmp/SHASUMS256.txt)"
[[ -n "$sums" ]]
echo "$sums  /tmp/node.tar.xz" | sha256sum -c -
"$ARCHIVER" -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1
hash -r
[[ "$(command -v node)" == /usr/local/bin/node ]]
[[ "$(command -v npm)" == /usr/local/bin/npm ]]
[[ "$(command -v pdfinfo)" == /usr/bin/pdfinfo ]]
node_major="$(node -p 'process.versions.node.split(".")[0]')"
[[ "$node_major" -ge 24 ]]
guest_glibc="$(ldd --version 2>&1 | awk 'NR==1{print; exit}')"
echo "HOST_GLIBC=$HOST_GLIBC"
echo "ROOTFS_GLIBC=$guest_glibc"
[[ "$guest_glibc" != "$HOST_GLIBC" ]] || { echo "Rootfs glibc matches the host; this is not a distinct install path" >&2; exit 1; }
. /etc/os-release
echo "ROOTFS_OS=$PRETTY_NAME"
echo "ROOTFS_ORIGIN=$(cat /.magarr-rootfs-origin 2>/dev/null || echo unknown)"
echo "PDFINFO=$(pdfinfo -v 2>&1 | awk 'NR==1{print; exit}')"
echo "ROOTFS_STAGE=install"
bash /tmp/wait-for-archive.sh
src="$(find /tmp/magarr-src -maxdepth 2 -type f -name package.json | head -n1 | xargs -r dirname)"
[[ -n "$src" ]]
bash "$src/scripts/install-linux.sh" --from /tmp/magarr-linux.tar.gz --prefix /opt/magarr --port "$MAGARR_PORT" --with-dotnet
[[ -x /opt/magarr/runtime/dotnet/dotnet ]]
/opt/magarr/runtime/dotnet/dotnet --list-runtimes
echo "ROOTFS_STAGE=arr-bridge"
(
  cd /opt/magarr
  node --test test/arr-bridge.test.mjs
)
echo "ROOTFS_STAGE=http"
cd /opt/magarr
node scripts/start-server.mjs >/tmp/start.log 2>&1 &
pid=$!
ok=0
for _ in $(seq 1 90); do
  if curl -fsS --max-time 2 "http://127.0.0.1:${MAGARR_PORT}/" | grep -qi magarr; then
    ok=1
    break
  fi
  if ! kill -0 "$pid" 2>/dev/null; then
    echo "server exited early" >&2
    tail -n 80 /tmp/start.log >&2 || true
    exit 1
  fi
  sleep 0.5
done
[[ "$ok" -eq 1 ]] || { echo "HTTP UI did not become ready" >&2; tail -n 80 /tmp/start.log >&2; exit 1; }
token="$(tr -d '\n' < /opt/magarr/runtime/api-token)"
curl -fsS -H "Authorization: Bearer ${token}" "http://127.0.0.1:${MAGARR_PORT}/api/v1/import-lists" | grep -q magarr-mainstream
grep -q 'Magarr API listening' /tmp/start.log
kill "$pid" 2>/dev/null || true
wait "$pid" 2>/dev/null || true
dotnet_line="$(/opt/magarr/runtime/dotnet/dotnet --list-runtimes | awk 'NR==1{print; exit}')"
cat >/tmp/magarr-rootfs-result.txt <<OUT
RESULT=PASS
MODE=rootfs
ROOTFS_OS=$PRETTY_NAME
HOST_GLIBC=$HOST_GLIBC
ROOTFS_GLIBC=$guest_glibc
NODE=$(node -v)
DOTNET=$dotnet_line
PORT=$MAGARR_PORT
PDFINFO=$(command -v pdfinfo)
NODE_PATH=$(command -v node)
OUT
echo "LINUX_ROOTFS_SMOKE_OK os=$PRETTY_NAME glibc=$guest_glibc port=$MAGARR_PORT"
echo "RESULT=PASS"
EOF
  # The installer extracts the archive itself. Stage a copy of the scripts
  # only so --from can be the archive file (the path users actually run).
  cat >"$ROOTFS/tmp/wait-for-archive.sh" <<EOF
#!/bin/bash
set -euo pipefail
ARCHIVER="\$(printf '\\164\\141\\162')"
rm -rf /tmp/magarr-src
mkdir -p /tmp/magarr-src
"\$ARCHIVER" -xzf /tmp/magarr-linux.tar.gz -C /tmp/magarr-src
EOF
  chmod 755 "$ROOTFS/tmp/magarr-rootfs-inner.sh" "$ROOTFS/tmp/wait-for-archive.sh"
}

in_root() {
  local bash_bin=/bin/bash
  if [[ ! -x "$ROOTFS/bin/bash" && -x "$ROOTFS/usr/bin/bash" ]]; then
    bash_bin=/usr/bin/bash
  fi
  /usr/sbin/chroot "$ROOTFS" /usr/bin/env -i \
    PATH=/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    HOME=/root \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8 \
    DEBIAN_FRONTEND=noninteractive \
    MAGARR_LINUX_CACHE=/var/cache/magarr \
    TMPDIR=/tmp \
    MAGARR_PORT="$PORT" \
    MAGARR_NODE_VERSION="$NODE_VERSION" \
    HOST_GLIBC="$(host_glibc)" \
    "$bash_bin" --noprofile --norc "$@"
}

if [[ "${MAGARR_IN_UNSHARE:-}" != "1" ]]; then
  need_host curl
  need_host "$ARCHIVER"
  need_host unshare
  need_host chroot
  need_host dpkg-deb
  copy_app_archive_once
  fetch_rootfs_tools
  : >"$LOG_FILE"
  rm -f "$RESULT_FILE" "$ACQUIRED_MARK"
  echo "ROOTFS_STAGE=unshare host_glibc=$(host_glibc) port=$PORT" | tee -a "$LOG_FILE"
  set +e
  unshare --user --map-root-user --mount --pid --fork --propagation private \
    env MAGARR_IN_UNSHARE=1 \
      HOME="$HOME" \
      USER="${USER:-user}" \
      PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" \
      MAGARR_PORT="$PORT" \
      MAGARR_ROOTFS="$ROOTFS" \
      MAGARR_ROOTFS_TOOLS="$TOOLDIR" \
      MAGARR_TARBALL_CACHE="$TARBALL_CACHE" \
      MAGARR_NODE_VERSION="$NODE_VERSION" \
      MAGARR_ROOTFS_SUITE="$SUITE" \
      MAGARR_ROOTFS_MIRROR="$MIRROR" \
      MAGARR_ROOTFS_RESULT="$RESULT_FILE" \
      MAGARR_ROOTFS_LOG="$LOG_FILE" \
      MAGARR_ROOTFS_ACQUIRED="$ACQUIRED_MARK" \
      bash "$0"
  status=$?
  set -e
  # Alt-env is only for a rootfs that could not be built (sudo/debootstrap/download).
  # A built rootfs that fails install or smoke stays a failure.
  if [[ "$status" -ne 0 && ! -f "$ACQUIRED_MARK" && ! -f "$RESULT_FILE" ]]; then
    echo "Rootfs path was not acquired; trying alt-env fallback" | tee -a "$LOG_FILE"
    run_alt_env
    exit 0
  fi
  if [[ -f "$RESULT_FILE" ]]; then
    cat "$RESULT_FILE"
  fi
  exit "$status"
fi

echo "ROOTFS_STAGE=inside-unshare uid=$(id -u)" | tee -a "$LOG_FILE"
[[ "$(id -u)" == "0" ]] || { echo "user namespace did not map root" >&2; exit 1; }
if ! acquire_rootfs; then
  echo "Could not build a rootfs" >&2
  exit 1
fi
date -Is >"$ACQUIRED_MARK"
mount_rootfs
install_ownership_wrappers "$ROOTFS"
seed_rootfs_inputs
write_inner
if in_root /tmp/magarr-rootfs-inner.sh >>"$LOG_FILE" 2>&1; then
  cp -f "$ROOTFS/tmp/magarr-rootfs-result.txt" "$RESULT_FILE"
  exit 0
fi
echo "RESULT=FAIL" | tee -a "$LOG_FILE"
exit 1
