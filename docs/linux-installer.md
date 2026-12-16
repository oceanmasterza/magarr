# Linux installer

The x64 Linux builds are experimental. Windows remains the primary supported desktop path. See the [Windows public beta](windows-public-release.md).

**Published archive warning:** the [experimental release](https://github.com/oceanmasterza/magarr/releases/tag/v0.1.0-linux-experimental) tarball with SHA-256 `a83c69b4b010b4a25fb16c1a81ae73e571c1ee8743070a388a6ad2e3f053e398` contains CRLF shell scripts. A clean Ubuntu VM stopped at `set: pipefail` before installation. After verifying the archive checksum and extracting it, run `sed -i 's/\r$//' scripts/*.sh` **in that extracted directory only**. Run the installer there without passing the uncorrected tarball to `--from`. The local builder normalizes the files; this does not replace that release.

On 14 December 2026 the download, its `.sha256` file and the GitHub asset digest agreed. The `512ba32b…` value in the older release description did not match those bytes.

## How Sonarr and Radarr ship Linux

Checked 14 December 2026. Neither project ships an AppImage or a `.deb` as the Linux installer.

- Sonarr release `v4.0.20.3014` Linux asset: `Sonarr.main.4.0.20.3014.linux-x64.tar.gz` ([release](https://github.com/Sonarr/Sonarr/releases/tag/v4.0.20.3014)). The wiki says there is no apt repository or deb package. Easy install is a root script that downloads that archive, installs to `/opt/Sonarr`, stores configuration in `/var/lib/sonarr`, and enables one `sonarr` systemd service: [Linux installation](https://wiki.servarr.com/sonarr/installation/linux) and [`distribution/debian/install.sh`](https://github.com/Sonarr/Sonarr/blob/develop/distribution/debian/install.sh).
- Radarr release `v7.0.3.10918` Linux asset: `Radarr.master.7.0.3.10918.linux-core-x64.tar.gz` ([release](https://github.com/Radarr/Radarr/releases/tag/v7.0.3.10918)). The wiki says the same: no apt repository or deb. Hands-on install extracts the tarball to `/opt/Radarr`, uses `/var/lib/radarr`, and one `radarr` service: [Linux installation](https://wiki.servarr.com/radarr/installation/linux). The community script is [servarr-install-script.sh](https://wiki.servarr.com/install-script).
- macOS `.app` zips exist on those releases. Magarr does not build macOS.

Magarr follows that Linux shape: one x64 tarball plus `distribution/linux/install.sh`. The script is unattended when given `-u --user --group --from`. Sonarr can download its archive from `services.sonarr.tv`. Magarr has no equivalent service, so `--from` is required. An upgrade stops `magarr.service`, replaces `/opt/magarr`, and leaves `/var/lib/magarr` in place, including settings and the library. Application state is `/var/lib/magarr/runtime`, linked from `/opt/magarr/runtime`.

```bash
bash scripts/package-linux-tarball.sh
sudo bash distribution/linux/install.sh -u --user magarr --group media \
  --from output/magarr-0.1.0-linux-x64.tar.gz
systemctl status magarr
```

## Layout

| Path | Purpose |
| --- | --- |
| `/opt/magarr` (or `$HOME/magarr`) | Application tree |
| `/var/lib/magarr` (or `$PREFIX/var`) | Library, downloads, and `runtime` (settings, token, databases) |
| `distribution/linux/install.sh` | Root install, upgrade, and systemd start |
| `distribution/linux/magarr.service` | systemd unit template |
| `scripts/install-linux.sh` | Copy install + `npm ci` + first-run settings |
| `scripts/install-linux-dotnet.sh` | Pinned .NET Runtime 10.0.15 linux-x64 into `runtime/dotnet` |
| `scripts/package-linux-tarball.sh` | Source tarball + ArrBridge; no Windows `runtime/dotnet` |
| `config/dotnet-runtime-linux.json` | SHA-512 pin for the linux-x64 runtime archive |

## Install as a user

Use an x86-64 glibc system with Node.js 24.14 or later and npm. On Ubuntu 24.04 install `ca-certificates curl rsync python3 poppler-utils libicu74`. The installer needs network access for npm packages and the pinned runtime.

```bash
export PATH="$HOME/.local/node/bin:$PATH"
# optional Poppler without sudo:
# export PATH="$HOME/.local/poppler/usr/bin:$PATH"
# export LD_LIBRARY_PATH="$HOME/.local/poppler/usr/lib/x86_64-linux-gnu:$LD_LIBRARY_PATH"
cd /path/to/magarr
bash scripts/install-linux.sh --prefix "$HOME/magarr" --port 8786 --with-dotnet
cd "$HOME/magarr"
node scripts/start-server.mjs
```

Fresh installs get a disabled Magarr mainstream Import List pointing at https://magarr.media/catalogue/mainstream-v1.json.
`--with-dotnet` installs the pinned Microsoft .NET Runtime into `$PREFIX/runtime/dotnet` so ArrBridge can parse indexer feeds. ArrBridge is copied from the source tree when present.

Ubuntu 24.04 needs `libicu74` on the system (the .NET runtime FailFast-aborts ArrBridge without libicu). `poppler-utils` supplies `pdfinfo`. A clean container does not inherit packages from the WSL userland.

## Root / systemd

Use `distribution/linux/install.sh` as shown above. It creates the user and group, installs Node 24 when the system Node is older than 24.14, stops `magarr.service` if that unit is active, installs the tarball, and starts the same unit. `scripts/install-linux.sh` still refuses to run while that unit is active, so a hand upgrade has to stop it first. Do not mix this install with the experimental Debian package in one prefix.

## Experimental Debian package

Build on Linux with `bash scripts/package-linux-deb.sh` (also needs `dpkg-deb`). The local package now includes npm dependencies, ArrBridge and the pinned runtime. It does not download dependencies from a root post-install script. On a fresh Ubuntu 24.04 VM with a qualifying `nodejs` package, use `sudo apt install ./output/magarr_0.1.0_amd64.deb` and `sudo systemctl enable --now magarr`. Check the journal as above.

The previously published `.deb` lacked first-run settings and the disabled import list. Its default `/opt/magarr/library` could be absent even while the UI returned 200. The local post-install hook repairs that exact untouched, unassigned default only if the directory is absent and settings select `/var/lib/magarr/library`. It preserves existing library files and user choices. This is not a supported Debian repository.

## Build a tracked-only experimental tarball

Use a disposable Linux guest. Set `COMMIT` to a reviewed full commit SHA and `REVISION` to an unused packaging revision (for example `0.1.0-r2`). The revision changes the archive name and top directory, not the application version. Build outside the working copy, with a fresh cache and no installed runtime:

```bash
set -euo pipefail
work=$(mktemp -d)
git archive --format=tar "${COMMIT:?}^{commit}" | tar -xf - -C "$work"
cd "$work"
export MAGARR_VERSION="${REVISION:?}" MAGARR_LINUX_CACHE="$work/cache" SOURCE_DATE_EPOCH=0
unset MAGARR_LINUX_OUT MAGARR_LINUX_TARBALL
node --test test/linux-packaging.test.mjs
bash scripts/package-linux-tarball.sh
(cd output && sha256sum -c "magarr-$MAGARR_VERSION-linux-x64.tar.gz.sha256")
MAGARR_REBUILD_TARBALL=0 bash scripts/linux-clean-room-smoke.sh
```

The builder verifies the pinned legacy release archive before extracting its parser bridge. Keep that asset intact. Repeat in a second empty directory, compare both archives byte for byte and inspect the payload before release. Publish only the new archive and matching checksum on a new experimental prerelease targeting the same commit. Leave Windows as latest; never replace the bridge source asset in place.

## Evidence

See the [disposable Ubuntu VM test record](linux-vm-proof.md) for the December 14 release failures and local retests. Earlier smoke results below are historical, not proof that every repack works unchanged.

- `LINUX_PHASE2_INSTALL_OK` — user-prefix install + HTTP + mainstream import list
- `LINUX_ARR_BRIDGE_OK` — pinned .NET Runtime + ArrBridge fixture parse on Linux/WSL
- `LINUX_NEWZNAB_FIXTURE_OK` — Newznab client + ArrBridge against a local fixture indexer
- `LINUX_CLEAN_ROOM_OK` — release tarball install into a clean prefix, with ArrBridge tests, fixture Newznab, and the HTTP UI
- `LINUX_ROOTFS_SMOKE_OK` — Ubuntu 22.04.5 minbase (glibc 2.35) against the WSL Ubuntu 24.04 user environment (glibc 2.39): `install-linux.sh --with-dotnet`, ArrBridge tests, and HTTP. Not a supported path.
- GitHub release: `v0.1.0-linux-experimental` (`magarr-0.1.0-linux-x64.tar.gz` + `.sha256`, SHA-256 `a83c69b4b010b4a25fb16c1a81ae73e571c1ee8743070a388a6ad2e3f053e398`, rebuilt 2026-12-14 from `ae87a1f`)
- `.deb` builder: `scripts/package-linux-deb.sh` (not a supported package path)

## Still open

- Live Newznab search/import on Linux. That still needs owner-supplied indexer credentials.
- A Docker Hub image, and a supported `.deb` package. A local compose install is in [docker-installer.md](docker-installer.md). `distribution/linux/Dockerfile.install-smoke` is still an install smoke only.
- Fly.io / Render smoke under `distribution/linux/` and `scripts/fly-magarr-smoke.md` (owner Fly login required; not a published image).
- `scripts/linux-rootfs-smoke.sh` records the glibc difference above. debootstrap in a single-uid user namespace still cannot chown, so that run used the downloaded Ubuntu minbase.

The release tag stays `v0.1.0-linux-experimental`. The Linux builds do not replace the Windows desktop installer.

Preservation rules are unchanged: no torrent deletion, no source moves, imports are verified copies only.
