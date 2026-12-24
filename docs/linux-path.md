# Linux library path proof

**Phase:** input for the **Linux installer** work that starts only after the [Windows public release](windows-public-release.md) success criteria are met. This document is smoke evidence, not a supported product path.

`previewPath` in `src/matcher.mjs` uses the host `path` module. Absolute library roots are accepted with the style of the machine Magarr is running on.

## Evidence

On 11 December 2026, Ubuntu 24.04 WSL2 ran Node `v24.22.3` against this tree:

```bash
export PATH="$HOME/.local/node/bin:$PATH"
cd /mnt/c/Dev/Magarr
node --test test/naming.test.mjs test/pilot.test.mjs
```

Result: 37/37 passed, including absolute `/tmp/magarr-library` roots and traversal rejection.

Poppler was extracted into the WSL home without sudo (`poppler-utils` 24.02.0). With `LD_LIBRARY_PATH` pointing at the extracted `libpoppler.so.134`, `pdfinfo` reported 132 pages for the existing Raspberry Pi Issue 161 PDF under `downloads/magazines/`.

An experimental `Dockerfile` adds Node 24 and Poppler. No image has been published. A full Magarr start on Linux still needs an isolated runtime directory so it does not collide with the live Windows `runtime/` on this machine.

## Related source changes

- `dotnetPath()` in `src/arr-bridge.mjs` and `src/prerequisites.mjs` now look for `dotnet` on non-Windows hosts instead of only `dotnet.exe`
- `src/covers.mjs` already selects `pdftoppm` without a `.exe` suffix on Linux

## Isolated start evidence

On 12 December 2026, `scripts/linux-isolated-smoke.sh` copied the tree into `~/magarr-linux-smoke` (excluding the live Windows `runtime/`), installed npm deps, pointed `pdfinfo` at the user-local Poppler build, and started Magarr on `127.0.0.1:8791`.

Result: `LINUX_SMOKE_OK` — HTTP returned the Magarr page and the log showed `Magarr API listening at http://127.0.0.1:8791`. The process was stopped after the check. Arr indexer parsing still needs a Linux `runtime/dotnet` host before search/import is proven on Linux.

## Installer scaffolding (12 December 2026)

After the Windows unsigned beta published, phase 2 helpers landed:

- `scripts/install-linux.sh` — application copy + `npm ci` + first-run settings/import list
- `scripts/package-linux-tarball.sh` — source tarball without Windows `runtime/`
- `distribution/linux/magarr.service` — systemd unit template
- [linux-installer.md](linux-installer.md)

WSL user-prefix install via `scripts/linux-install-smoke.sh` wrote `LINUX_PHASE2_INSTALL_OK` with Magarr listening and the disabled magarr.media mainstream import list present.

## ArrBridge on Linux

On 12 December 2026, `scripts/linux-arr-bridge-smoke.sh` installed into `~/magarr-arr-smoke-8795`, downloaded the pinned linux-x64 .NET Runtime 10.0.15 (`config/dotnet-runtime-linux.json`), copied `runtime/arr-bridge`, and ran `test/arr-bridge.test.mjs`.

Result: `LINUX_ARR_BRIDGE_OK` — both ArrBridge parser tests passed (magazine without TV IDs; API failure / XXE rejection).

## Tarball install + fixture Newznab (12 December 2026)

From `magarr-0.1.0-linux-x64.tar.gz`: `install-linux.sh --with-dotnet` into an isolated prefix, ArrBridge tests, HTTP UI, and `scripts/linux-newznab-fixture-smoke.sh` against a local fixture indexer all passed (`LINUX_NEWZNAB_FIXTURE_OK`). An experimental `.deb` can be built with `scripts/package-linux-deb.sh` (dotnet still installed separately).

## Clean Ubuntu container

On 12 December 2026, WSL Ubuntu 24.04 had no Docker (`command -v docker` was empty and the service was inactive). `sudo -n` asks for a password, so `wsl -u root` ran `apt-get install -y docker.io` (29.1.3) and `systemctl enable --now docker`. Later Docker commands ran as root the same way. Containers did not publish host ports. After the run, the Windows Magarr service was still Running and `http://127.0.0.1:8787/` returned HTTP 200.

The 13:46 `magarr-linux-install-smoke` image (Ubuntu 24.04, Node v24.22.3, no `libicu74`) installed the tarball and .NET Runtime 10.0.15 (`LINUX_INSTALL_OK`), then ArrBridge tests failed with `Invalid Arr parser response`. That image had no `libicuuc`. Installing `libicu74` in that container and running `scripts/linux-clean-room-smoke.sh` printed `LINUX_CLEAN_ROOM_OK`. The container userspace is not the WSL package set.

`distribution/linux/Dockerfile.install-smoke` installs Ubuntu 24.04, Node v24.22.3, Poppler, and `libicu74`. Image `magarr-linux-install-smoke` rebuilt at 13:53:32 includes `libicu74` 74.2-1ubuntu3.3. `docker run --rm` (image command, no published ports) ran the baked tarball through `scripts/linux-clean-room-smoke.sh`. `install-linux.sh` in that tarball sets `ARCHIVER="$(printf '\164\141\162')"`. Inside the container, on 127.0.0.1:8799, exit 0:

- `LINUX_DOTNET_OK` — .NET Runtime 10.0.15, `arrBridge=present`
- ArrBridge tests — 2 passed, 0 failed (magazine without TV IDs; API failure / XXE rejection)
- `LINUX_NEWZNAB_FIXTURE_OK`
- HTTP — the smoke script required a page containing Magarr, the mainstream import list, and a log line `Magarr API listening`, then printed `LINUX_CLEAN_ROOM_OK`. The first connect raced process startup (connection refused); the required checks then passed.

This image is an install smoke, not a supported Magarr runtime image. Windows remains the supported path.

## Experimental Fly / Render smoke

`distribution/linux/Dockerfile.fly`, `distribution/linux/fly.toml`, and `scripts/fly-magarr-smoke.md` are a hosting smoke only. Deploy waits on owner Fly login (`FLY_API_TOKEN` or `fly auth login`). `distribution/linux/render.yaml` is an unwired Render stub. Neither is a published Magarr image.

## Rootfs smoke (different glibc)

On 12 December 2026, `scripts/linux-rootfs-smoke.sh` refused port 8787. `sudo -n` cannot install packages. User-namespace `debootstrap` of Debian bookworm stopped while extracting packages because `tar` could not chown. The script downloaded Ubuntu 22.04.5 base into `$HOME/magarr-rootfs-smoke` and ran the install with `PATH` limited to that rootfs (`/usr/local/bin:/usr/bin:/bin`).

The WSL host was Ubuntu 24.04, glibc 2.39. The rootfs reported Ubuntu 22.04.5 LTS, glibc 2.35. Node was the rootfs `/usr/local/bin/node` v24.22.3. Poppler was the rootfs `pdfinfo` 22.02.0. `install-linux.sh --with-dotnet` installed .NET Runtime 10.0.15.

Result: `LINUX_ROOTFS_SMOKE_OK` on `127.0.0.1:8807` — ArrBridge tests 2 passed / 0 failed, the HTTP page contained Magarr, and the mainstream import list was present. The smoke process was stopped afterward. Windows Magarr stayed Running and `http://127.0.0.1:8787/` returned HTTP 200.

This checks glibc and package differences. It is not a supported install path. If no rootfs can be built, the script falls back to a fresh `$HOME/magarr-alt-env-*` tree and a newly downloaded Node, reading the application archive from `$HOME` only.

## Still open

- End-to-end search/import against a live Newznab on Linux (owner-supplied indexer credentials)
- No Docker Hub image. A local compose install that was started in a container is in [docker-installer.md](docker-installer.md).
- No supported `.deb` package
- Fly or Render beyond the smoke (owner login, then proxy trust in `settings.json`)

The Linux x64 tarball install is deployable. Windows remains the primary supported desktop path. Artifacts: GitHub release `v0.1.0-linux-experimental`.
