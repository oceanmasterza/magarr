# Linux installation tests — 14 December 2026

These are local tests, not a release announcement. The public [experimental assets](https://github.com/oceanmasterza/magarr/releases/tag/v0.1.0-linux-experimental) and the packages built during the test are different.

## Environment

Two disposable x86-64 Ubuntu cloud guests booted in QEMU 8.2.2 with KVM acceleration inside Ubuntu 24.04 WSL2 on Windows. `systemd-detect-virt` returned `kvm` in both. Ubuntu 24.04.5 ran kernel `6.8.0-147-generic`, Ubuntu 22.04 ran `5.15.0-208-generic` with glibc 2.35. Both used Node 24.22.3. The images were checked against Ubuntu's published SHA-256 lists. Separate temporary copy-on-write disks, synthetic data, a read-only test input share and user-mode NAT with **no host forwards** kept the guests separate from the Windows installation.

The first guest also ran Docker 29.1.3 and Compose 2.40.3. Container results below are not additional VM installs. All probes addressed guest or container loopback. The checks required the login and library UI, first-run setup API, disabled `magarr-mainstream` import list and `/api/v1/health`. A healthy result was `status=healthy issues=none`. The parser tests ran with a real ArrBridge binary and pinned .NET 10.0.15. Newznab used a fixture, not a live indexer.

## What broke and what passed

- **Published tarball:** all four downloaded distributions passed their release checksum checks. The tarball still failed immediately on CRLF shell scripts. Converting the extracted scripts to LF fixed installation and the UI started. See the [workaround](linux-installer.md). The local archive builder normalizes line endings, uses a public file list and fetches the pinned release bridge when the build tree lacks it. The clean-room test now runs the archived scripts, not a patched copy from the checkout.
- **Local tarball:** built on both guests, with the same checksum. Ubuntu 24.04 passed a non-root install, reinstall from the archive, parser tests (2 passed, 0 skipped), fixture search, health and persistence. An unrelated active service kept its PID through the user install. Installing over the matching active service was refused. The upgraded manual install passed `systemd-analyze verify`, service start, restart, journal and health checks. Ubuntu 22.04 also returned `LINUX_CLEAN_ROOM_OK` after install and reinstall.
- **Debian upgrade on Ubuntu 24.04:** the published package started via `dpkg -i` and systemd but lacked first-run settings and the import list. An initial local upgrade returned HTTP 200 while health reported `root:root-library`: the original, unassigned default pointed to missing `/opt/magarr/library`. The revised local test build `0.1.0-2` repaired this default, returned healthy twice, kept the enabled service active, preserved its generated token and library probe and retained state after `dpkg -r`. Fresh installs require an explicit start. See [Debian instructions](linux-installer.md).
- **Clean Debian install on Ubuntu 22.04:** built with the `libicu70` dependency alternative. `dpkg -i`, systemd enable/start, reinstall while running, `dpkg -r` and reinstall after removal all passed. Removal left nonempty data directories as intended. Checksums of the synthetic library probe, settings, token and import list matched throughout. The last install stayed stopped until explicitly started, then reported healthy.
- **Synology and QNAP layouts:** extracted the published `.spk` and QNAP-style `.tar`, ran their own hooks and checked the listening log, HTTP, status and stop. With no `HOME`, the first Synology attempt failed in the runtime-cache helper; providing `HOME` unblocked the published package. With the fix, both local overlays ran with `HOME` unset. Repeated starts/stops, checksums of settings, token and import list, a library probe, health, parser and fixture checks passed in both layouts. Independent Ubuntu containers also passed both package installs, restarts and repeat health checks (`NAS_DOCKER_PROOF_OK`).
- **Docker:** local Ubuntu Compose install and forced recreation kept both named state/data volumes and the Telegram file. No ports were published by the proof. The separate Ubuntu install-smoke image reported `LINUX_CLEAN_ROOM_OK`. The Debian root Dockerfile and the shared Fly/Render smoke image each passed two network-disabled container creations with shared test volumes, application health, Docker health, parser tests, fixture and listening logs. Fly/Render needed no privileged mount.

## Local build fingerprints

These identify the source snapshot tested, not assets to download. Two Ubuntu 24.04 builds produced the same hashes:

- Linux tarball: `ae1a5470dee350933314412c95a1217d0a8bb010e96a3f51e088919b1ab0d8b9`
- Synology-style SPK: `5b7c4dff805def7825b4f1d2c26b8253ca1a1863d5805de54b04a01668dde2f6`
- QNAP-style tar: `cbf40906b4c679fc5eb4b46b9973ef87e385287774487b6ad247cb9e8cc01ed4`

The Debian builds were not tested for byte reproducibility. The Ubuntu 24.04 upgrade build (`0.1.0-2`) was `000be63a2f5abbc40782bb9fae6bf8e34699b6816c760822ec6e4de646d9a184`. The Ubuntu 22.04 build (`0.1.0`) was `4d903954fbf934d869bc49ce0f415187f9db17aac2eb2d4b76ef63edccca202d`.

## Repeat in a disposable guest

Start from a clean Linux checkout, with the prerequisites in [linux-installer.md](linux-installer.md) and [docker-installer.md](docker-installer.md). Use only test data. Do not run the service or package-manager steps on a production host.

```bash
node --test test/linux-packaging.test.mjs
bash scripts/package-linux-tarball.sh
(cd output && sha256sum -c magarr-*-linux-x64.tar.gz.sha256)
MAGARR_REBUILD_TARBALL=0 bash scripts/linux-clean-room-smoke.sh
bash scripts/package-linux-deb.sh
bash scripts/prove-nas-docker-install.sh
```

For a first-run service health check, run `node /path/to/checkout/scripts/check-linux-health.mjs` **from the installed application directory**. It is specific to disposable, unconfigured test installations. For Docker run it inside the container, from the corresponding application directory. Check `journalctl -u magarr`, `docker logs` or the NAS layout's `var/magarr.log` at each start. A listening log by itself is not proof of healthy storage.

## Limits

No vendor NAS or licensed DSM/QTS guest was available. The Synology proof does not exercise Package Center, vendor permissions or a vendor replacing the whole package target. The QNAP file is not a `qbuild` `.qpkg`. No registry push, cloud deployment, public proxy test, live indexer search or real media operation took place. The local x64 glibc tests do not establish ARM or musl support.
