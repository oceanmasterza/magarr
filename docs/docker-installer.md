# Docker installer

A local image and compose file. Windows remains the primary supported desktop path. This is not a Docker Hub image, and it is not a linuxserver.io or hotio image.

## Layout

| Path | Purpose |
| --- | --- |
| `distribution/docker/Dockerfile` | Ubuntu 24.04, Node v24.22.3, Poppler, `libicu74`, pinned .NET Runtime 10.0.15 |
| `distribution/docker/docker-compose.yml` | Builds `magarr:0.1.0-local` and publishes port 8787 |
| `distribution/docker/docker-entrypoint.sh` | Seeds runtime onto volumes and starts Magarr |
| `/opt/magarr/runtime` volume | Settings, token, ArrBridge, .NET runtime |
| `/data` volume | Library and downloads |

ArrBridge in the image is the copy inside the published Linux tarball `magarr-0.1.0-linux-x64.tar.gz` (SHA-256 `c1ad6c8ae95a0fcb2eb2fd8509c866f74e40931843e08c7f3cf6c238d9f45d46`) when this tree has no `runtime/arr-bridge`. The server listens on `0.0.0.0` inside the container. Magarr still refuses plain HTTP from a non-private address.

## Install

From the repository root:

```bash
docker compose -f distribution/docker/docker-compose.yml up --build
```

Open http://127.0.0.1:8787 and invent a username and password. There is no Magarr cloud account.

## Evidence

On 13 December 2026 (Africa/Johannesburg), `scripts/prove-nas-docker-install.sh` built `magarr:0.1.0-local` with `docker compose` and published port 8787. From the host, `http://127.0.0.1:8787/` returned the Magarr page, including “Create your Magarr login” and “Magazine library”. `/api/v1/auth/options` reported `setupRequired: true`. The import-list API included `magarr-mainstream`. The container log contained `Magarr API listening at http://127.0.0.1:8787`. ArrBridge tests were 2 passed / 0 failed. `LINUX_NEWZNAB_FIXTURE_OK` ran against the local fixture indexer. The script printed `DOCKER_UI_OK`.

The first HTTP attempt during startup saw a connection reset. The checks above ran after the server was listening.

## Still open

- No image has been pushed to Docker Hub or another registry.
- Live Newznab search still needs owner-supplied indexer credentials.
- `distribution/linux/Dockerfile.install-smoke` and `distribution/linux/Dockerfile.fly` remain separate smokes. They are not this compose install.
