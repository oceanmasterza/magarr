# Linux installer (phase 2)

Starts after the [Windows public beta](windows-public-release.md). macOS remains out of scope.

## Layout

| Path | Purpose |
| --- | --- |
| `/opt/magarr` (or `$HOME/magarr`) | Application tree |
| `/var/lib/magarr` (or `$PREFIX/var`) | Library, downloads, telegram downloads |
| `distribution/linux/magarr.service` | systemd unit template |
| `scripts/install-linux.sh` | Copy install + `npm ci` + first-run settings |
| `scripts/package-linux-tarball.sh` | Source tarball without Windows `runtime/` |

## Install (user smoke)

```bash
export PATH="$HOME/.local/node/bin:$PATH"
# optional Poppler without sudo:
# export PATH="$HOME/.local/poppler/usr/bin:$PATH"
# export LD_LIBRARY_PATH="$HOME/.local/poppler/usr/lib/x86_64-linux-gnu:$LD_LIBRARY_PATH"
cd /path/to/magarr
bash scripts/install-linux.sh --prefix "$HOME/magarr" --port 8787
cd "$HOME/magarr"
node scripts/start-server.mjs
```

Fresh installs get a disabled Magarr mainstream Import List pointing at https://magarr.media/catalogue/mainstream-v1.json.

## Root / systemd

```bash
sudo bash scripts/install-linux.sh --prefix /opt/magarr --data /var/lib/magarr
sudo useradd --system --home /var/lib/magarr --shell /usr/sbin/nologin magarr || true
sudo chown -R magarr:magarr /opt/magarr /var/lib/magarr
sudo install -m 644 /var/lib/magarr/magarr.service /etc/systemd/system/magarr.service
sudo systemctl daemon-reload
sudo systemctl enable --now magarr
```

## Still open

- Linux `runtime/dotnet` for ArrBridge indexer parsing
- Published `.deb` / tarball GitHub Release asset after ArrBridge proof
- Docker image only after search/import is proven on Linux

Preservation rules are unchanged: no torrent deletion, no source moves, imports are verified copies only.
