#!/usr/bin/env bash
# For the disposable Linux image build stages only.
set -euo pipefail
archive="$(mktemp)"
trap 'rm -f "$archive"' EXIT
curl -fsSL --retry 3 https://nodejs.org/dist/v24.22.3/node-v24.22.3-linux-x64.tar.xz -o "$archive"
echo "4f2b175a6d53a5c617a80dba2676238a0688cef28c6da4eba35c7d844e66fcfb  $archive" | sha256sum -c -
tar -xJf "$archive" -C /usr/local --strip-components=1
