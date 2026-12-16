# NAS installer

Two x64 archives can be built from this repository. Both sets of hooks ran in a [disposable Ubuntu VM](linux-vm-proof.md). This tests Linux process management and package layouts, **not** DSM, QTS, Package Center or App Center. Windows remains the primary supported desktop path.

## What the archives are

| Archive | Style | Install path in the test |
| --- | --- | --- |
| `magarr-0.1.0-synology-x64.spk` | Synology package tar: `INFO`, `package.tgz`, `scripts/postinst`, `scripts/start-stop-status` | `/var/packages/magarr/target` and `/var/packages/magarr/var` |
| `magarr-0.1.0-qnap-x64.tar` | QNAP-style archive: `qpkg.cfg`, `install.sh`, `Magarr.sh`, `package.tgz` | `/share/CACHEDEV1_DATA/.qpkg/Magarr` |

Build them with:

```bash
bash scripts/package-nas.sh
```

The files land in `output/`. Verify both `.sha256` files. Local builds sort entries and normalize archive timestamps. The [experimental release](https://github.com/oceanmasterza/magarr/releases/tag/v0.1.0-linux-experimental) contains earlier archives, not the local fixes. Package Center and App Center do not list them.

ArrBridge inside a newly built archive is taken from `runtime/arr-bridge` when that directory exists, otherwise from the published Linux tarball `magarr-0.1.0-linux-x64.tar.gz` (SHA-256 `a83c69b4b010b4a25fb16c1a81ae73e571c1ee8743070a388a6ad2e3f053e398`). The 13 December container test used earlier archives. The package install runs `scripts/install-linux.sh --bind 0.0.0.0 --with-dotnet`, which downloads the pinned .NET Runtime 10.0.15. The test container supplied Node v24.22.3, Poppler, and `libicu74`.

`preuninst` and `Magarr.sh stop` stop the process. They do not delete the library or download directories.

Stop the service before extracting an update. The tested upgrade overlays the existing app tree and preserves `runtime` and the data directory. A vendor workflow replacing the entire target directory was not tested. Do not assume DSM will retain state there. The earlier hooks may require an explicit `HOME` for the runtime cache; the new helper also works when package managers omit it.

## Earlier evidence

On 13 December 2026 (Africa/Johannesburg), `scripts/prove-nas-docker-install.sh` built both archives and started each in its own container. The host opened `http://127.0.0.1:8787/` for each one. That test predates the move to port 8786.

Synology-style container:

- Archive SHA-256 `a487def69308b25b09a2794590d2df076f12102dc4c503282b7887c6482e1532`
- `SYNO_INSTALL_OK` at `/var/packages/magarr/target`, data `/var/packages/magarr/var`, bind `0.0.0.0`
- Page contained “Create your Magarr login” and “Magazine library”
- `/api/v1/auth/options` reported `setupRequired: true`
- Import list `magarr-mainstream` was present
- Log line `Magarr API listening at http://127.0.0.1:8787`
- ArrBridge tests 2 passed / 0 failed, then `LINUX_NEWZNAB_FIXTURE_OK`
- Script line `NAS_SYNOLOGY_UI_OK`

QNAP-style container:

- Archive SHA-256 `d98a17b7a07e78e00ed5deac5d240b25c4d87032fc8522da2adda11090d7a06e`
- `QPKG_INSTALL_OK` at `/share/CACHEDEV1_DATA/.qpkg/Magarr`, bind `0.0.0.0`
- The same page, auth, import-list, listening log, ArrBridge, and fixture Newznab checks
- Script line `NAS_QNAP_UI_OK`

The first HTTP attempts during startup saw a connection reset. The checks above ran after the server was listening.

## Still open

- Package Center has not installed the `.spk`.
- App Center has not installed the QNAP archive. It is not a `qbuild` `.qpkg`.
- Live Newznab search still needs owner-supplied indexer credentials.
