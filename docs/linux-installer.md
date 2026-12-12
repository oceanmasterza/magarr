# Linux installer (phase 2)

Starts after the [Windows public beta](windows-public-release.md). macOS remains out of scope.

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
- Experimental GitHub release: `v0.1.0-linux-experimental` (`magarr-0.1.0-linux-x64.tar.gz`)
- Experimental `.deb` builder: `scripts/package-linux-deb.sh` (not a supported package path)

## Still open

- Live Newznab search/import with real indexer credentials on Linux
- Docker image only after that proof
- Promoting `.deb`/tarball from experimental to supported

Preservation rules are unchanged: no torrent deletion, no source moves, imports are verified copies only.
