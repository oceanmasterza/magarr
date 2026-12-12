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

## Experimental Fly smoke

`distribution/linux/Dockerfile.fly`, `distribution/linux/fly.toml`, and `scripts/fly-magarr-smoke.md` are a Fly.io smoke only. The process binds `0.0.0.0:8787` inside the Machine, Fly Proxy is the public ingress, and `/data` is a volume. `distribution/linux/render.yaml` is an unwired Render stub. Neither has been deployed. This is not a published Docker image.

## Clean Ubuntu container (not WSL userland)

On 12 December 2026, Docker Engine 29.1.3 (already installed in WSL; `sudo` from the user account needs a password, so the daemon was used via `wsl -u root`) ran `ubuntu:24.04` with this repo mounted read-only. The container root is its own glibc 2.39 userspace, not the WSL userland package set. Magarr inside the container listened on port 8799. The Windows service on port 8787 was not stopped.

First attempt, without `libicu74`: apt, Node v24.22.3, and the pinned .NET Runtime 10.0.15 download all succeeded. ArrBridge then aborted (`Couldn't find a valid ICU package`, exit 134). The Node wrapper reported `Invalid Arr parser response`.

Second attempt, with `libicu74`: `scripts/linux-clean-room-smoke.sh` printed `LINUX_CLEAN_ROOM_OK` (ArrBridge tests, fixture Newznab, HTTP UI, mainstream import list).

`distribution/linux/Dockerfile.install-smoke` installs `libicu74` for that smoke. Building that image and running it also printed `LINUX_CLEAN_ROOM_OK`. It is not a supported Magarr runtime image.

## Still open

- End-to-end search/import against a live Newznab on Linux (owner-supplied indexer credentials)
- Published Docker image
- A supported `.deb` package
- Fly or Render beyond this smoke (owner Fly login, then proxy trust in `settings.json`)

The Linux x64 tarball install is deployable. Windows remains the primary supported desktop path. Artifacts: GitHub release `v0.1.0-linux-experimental`.
