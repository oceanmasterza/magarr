# Linux installer

The Linux x64 tarball install is deployable. Windows remains the primary supported desktop path. macOS remains out of scope. See the [Windows public beta](windows-public-release.md).

## Layout

| Path | Purpose |
| --- | --- |
| `/opt/magarr` (or `$HOME/magarr`) | Application tree |
| `/var/lib/magarr` (or `$PREFIX/var`) | Library, downloads, telegram downloads |
| `distribution/linux/magarr.service` | systemd unit template |
| `scripts/install-linux.sh` | Copy install + `npm ci` + first-run settings |
| `scripts/install-linux-dotnet.sh` | Pinned .NET Runtime 10.0.15 linux-x64 into `runtime/dotnet` |
| `scripts/package-linux-tarball.sh` | Source tarball + ArrBridge; no Windows `runtime/dotnet` |
| `config/dotnet-runtime-linux.json` | SHA-512 pin for the linux-x64 runtime archive |

## Install (user smoke)

```bash
export PATH="$HOME/.local/node/bin:$PATH"
# optional Poppler without sudo:
# export PATH="$HOME/.local/poppler/usr/bin:$PATH"
# export LD_LIBRARY_PATH="$HOME/.local/poppler/usr/lib/x86_64-linux-gnu:$LD_LIBRARY_PATH"
cd /path/to/magarr
bash scripts/install-linux.sh --prefix "$HOME/magarr" --port 8787 --with-dotnet
cd "$HOME/magarr"
node scripts/start-server.mjs
```

Fresh installs get a disabled Magarr mainstream Import List pointing at https://magarr.media/catalogue/mainstream-v1.json.
`--with-dotnet` installs the pinned Microsoft .NET Runtime into `$PREFIX/runtime/dotnet` so ArrBridge can parse indexer feeds. ArrBridge is copied from the source tree when present.

Ubuntu 24.04 needs `libicu74` on the system (the .NET runtime FailFast-aborts ArrBridge without libicu). `poppler-utils` supplies `pdfinfo`. A clean container does not inherit packages from the WSL userland.

## Root / systemd

```bash
sudo bash scripts/install-linux.sh --prefix /opt/magarr --data /var/lib/magarr --with-dotnet
sudo useradd --system --home /var/lib/magarr --shell /usr/sbin/nologin magarr || true
sudo chown -R magarr:magarr /opt/magarr /var/lib/magarr
sudo install -m 644 /var/lib/magarr/magarr.service /etc/systemd/system/magarr.service
sudo systemctl daemon-reload
sudo systemctl enable --now magarr
```

## Evidence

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

The release tag stays `v0.1.0-linux-experimental`. The tarball install is deployable. It does not replace the Windows desktop installer.

Preservation rules are unchanged: no torrent deletion, no source moves, imports are verified copies only.
