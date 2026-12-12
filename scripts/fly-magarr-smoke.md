# Magarr Fly.io smoke (experimental)

This is a hosting experiment for the Linux tree. It is not a supported Docker image, not a Fly.io product, and not a download on https://magarr.media/. Windows remains the supported install. The container listens on `0.0.0.0:8787` inside the Fly Machine so Fly Proxy can connect. Public traffic enters only through Fly's proxy on ports 80 and 443. Nothing in this path starts or rebinds the Windows Magarr service on port 8787.

`.dockerignore` allows `runtime/arr-bridge` and excludes the rest of `runtime/` (no Windows database, API token, or Windows `dotnet`). The image installs the pinned Linux .NET runtime and the entrypoint copies both onto the volume on first boot. The volume is bind-mounted onto `/opt/magarr/runtime` because Magarr rejects a symlinked runtime path. Local Docker needs `CAP_SYS_ADMIN` for that mount; a Fly Machine runs the entrypoint as root. That is still not a live Newznab proof. The smoke proves that the API process starts, stores state on a volume, and accepts a local HTTP request.

## What is already on this PC

- `flyctl` 0.5.32 is installed at `%LOCALAPPDATA%\fly\flyctl.exe` (GitHub release zip, no login). It is not on `PATH`.
- Windows `docker.exe` is not installed. Docker 29.1.3 exists inside WSL and can build the image locally. `fly deploy --remote-only` does not need it.
- `FLY_API_TOKEN` is not set for this user, and a deploy must not be attempted without a real Fly login.

## Owner login (required before any deploy)

Pick one. Do not commit the token, and do not paste it into chat.

**Browser login**

```powershell
& "$env:LOCALAPPDATA\fly\flyctl.exe" auth login
```

Complete the Fly account prompt in the browser. Then re-run the helper from Git Bash or WSL:

```bash
bash scripts/fly-magarr-smoke.sh
```

**Deploy token**

Create a deploy token in the Fly dashboard and set it only in the shell that runs the helper:

```powershell
$env:FLY_API_TOKEN = "<token from the Fly dashboard>"
bash scripts/fly-magarr-smoke.sh
```

`scripts/fly-magarr-smoke.sh` exits 2 until `fly auth whoami` succeeds or `FLY_API_TOKEN` is set. That exit is the hard gate.

## What the helper does after login

From the repository root, with app name `magarr-linux-smoke`, region `fra`, volume `magarr_data` (1 GB):

1. `fly apps create magarr-linux-smoke` when the app is missing.
2. `fly volumes create magarr_data --region fra --size 1 --yes` when that volume name is missing. One volume per Machine. `--ha=false` keeps a single Machine so a second Machine is not left without a disk.
3. `fly deploy --config distribution/linux/fly.toml --dockerfile distribution/linux/Dockerfile.fly --remote-only --ha=false`
4. `fly checks list` for the TCP check on port 8787.

Override the placeholders with `FLY_APP`, `FLY_REGION`, and `FLY_VOLUME`. If the Fly account has more than one organization, set `FLY_ORG` as well (`fly orgs list` after login). If the app name is taken, pick another name and set `FLY_APP`. The volume region must match `primary_region`. Frankfurt (`fra`) is the default because Fly's 10 December 2026 region consolidation moves Johannesburg (`jnb`) workloads to Frankfurt starting 1 February 2027.

`fly deploy --ha` defaults to true. The helper passes `--ha=false` so Fly does not create a second Machine. A volume attaches to one Machine only.

Idle Machines stop (`auto_stop_machines = "stop"`, `min_machines_running = 0`). A 1 GB volume is still billed while it exists. This is a paid smoke, not a free tier promise.

## Health

TCP check in `distribution/linux/fly.toml`: something is accepting connections on `0.0.0.0:8787`.

Inside the Machine, this should print `200`:

```bash
fly ssh console -a magarr-linux-smoke -C "curl -fsS -o /dev/null -w '%{http_code}' http://127.0.0.1:8787/"
```

The API token is created on first start at `/data/runtime/api-token`. Read it over SSH and keep it local. The log line only says that a token file exists; it does not print the token.

## Public URL (separate from process health)

Magarr allows plain HTTP from loopback and private IPv4. Fly terminates TLS at the proxy and connects from its private network, which is not that allow-list. Until `runtime/settings.json` on the volume names the proxy, `https://<app>.fly.dev/` can return `426` (`https_required`) or `403` (`invalid_host`) while the TCP check is still green.

On the volume file `/data/runtime/settings.json` (first boot creates it; later deploys do not overwrite it):

- `bindAddress` stays `0.0.0.0`
- `publicUrl` is `https://<app>.fly.dev/` (https origin, path `/`, trailing slash)
- `trustedProxies` is a list of at most 10 exact proxy IPs

Seed those on the first boot only with `MAGARR_PUBLIC_URL` and `MAGARR_TRUSTED_PROXIES` (comma-separated). After the file exists, edit it and restart the Machine. To see the peer address, request the public URL once and inspect the connection from `fly ssh console` (`ss -tn sport = :8787` from the `iproute2` package in the image). If that address changes, the public URL stops matching until the list is updated. That is why this stays experimental.

`minimumFreeSpaceMiB` is `0` on first boot so the 1 GB volume is not immediately treated as too small to import. Imports are still separate verified copies. This smoke does not delete torrents or original media.

## Render

`distribution/linux/render.yaml` is a blueprint stub for the same image and `/data` disk. It is not in the repository root, so Render will not apply it on its own. Render health checks expect HTTP 200, so the same proxy-trust gap can mark the service unhealthy. No Render API key is configured here, and this stub was not deployed.
