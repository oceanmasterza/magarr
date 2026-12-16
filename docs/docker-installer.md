# Docker installer

A local image and compose file. Windows remains the primary supported desktop path. This is not a linuxserver.io or hotio image.

Sonarr and Radarr do not publish an official image. Their wikis list third-party images only: [Sonarr Docker](https://wiki.servarr.com/sonarr/installation/docker) names `lscr.io/linuxserver/sonarr` and `hotio/sonarr`; [Radarr Docker](https://wiki.servarr.com/radarr/installation/docker) names `lscr.io/linuxserver/radarr` and `hotio/radarr`. Magarr builds its own image from this repository. It is published to Docker Hub only after a local install, recreate, persistence, log, and health test, and only when this machine already has Docker Hub credentials. Until that push exists, there is no Docker Hub image to pull.

## Layout

| Path | Purpose |
| --- | --- |
| `distribution/docker/Dockerfile` | Ubuntu 24.04, Node v24.22.3, Poppler, `libicu74`, pinned .NET Runtime 10.0.15 |
| `distribution/docker/docker-compose.yml` | Builds `magarr:0.1.0-local` and publishes only `127.0.0.1:8786` |
| `distribution/docker/docker-entrypoint.sh` | Seeds runtime onto volumes and starts Magarr |
| `/opt/magarr/runtime` volume | Settings, token, ArrBridge, .NET runtime |
| `/data` volume | Library and downloads |
| `/opt/magarr/telegram-downloads` volume | Telegram downloads |

ArrBridge in the image is the copy inside the published Linux tarball `magarr-0.1.0-linux-x64.tar.gz` (SHA-256 `a83c69b4b010b4a25fb16c1a81ae73e571c1ee8743070a388a6ad2e3f053e398`) when this tree has no `runtime/arr-bridge`. The server listens on `0.0.0.0` inside the container. Magarr still refuses plain HTTP from a non-private address.

## Install

From the repository root on a machine where port 8786 is free. Do not start this alongside another Magarr installation on that port.

```bash
docker compose -f distribution/docker/docker-compose.yml up --build
```

Open http://127.0.0.1:8786 and invent a username and password. There is no Magarr cloud account.

To upgrade, repeat with `up -d --build`. Keep the same project and volumes. `down -v` deletes named volumes; never use it on real data. On startup the entrypoint refreshes packaged parser and runtime binaries without overwriting settings or recursively changing ownership of library files.

## Isolated verification

Use `bash scripts/prove-nas-docker-install.sh` in a disposable Linux guest with Docker, Compose v2.24.4 or newer, Python 3 and rsync. The proof uses a unique project name, removes the port mapping before startup, checks the UI and API **inside** each container and cleans up only its own project. It forces container replacement and checks persisted settings, the local token and synthetic library and Telegram files. See [VM results](linux-vm-proof.md). The root `Dockerfile` uses Debian; the local Compose file uses Ubuntu. Neither image is published.

## Earlier evidence

On 13 December 2026 (Africa/Johannesburg), `scripts/prove-nas-docker-install.sh` built `magarr:0.1.0-local` with `docker compose` and published port 8787. From the host, `http://127.0.0.1:8787/` returned the Magarr page, including “Create your Magarr login” and “Magazine library”. `/api/v1/auth/options` reported `setupRequired: true`. The import-list API included `magarr-mainstream`. The container log contained `Magarr API listening at http://127.0.0.1:8787`. ArrBridge tests were 2 passed / 0 failed. `LINUX_NEWZNAB_FIXTURE_OK` ran against the local fixture indexer. The script printed `DOCKER_UI_OK`. The current default port is 8786.

The first HTTP attempt during startup saw a connection reset. The checks above ran after the server was listening.

## Still open

- No image has been pushed to Docker Hub or another registry.
- Live Newznab search still needs owner-supplied indexer credentials.
- `distribution/linux/Dockerfile.install-smoke` and `distribution/linux/Dockerfile.fly` remain separate smokes. They are not this compose install.
