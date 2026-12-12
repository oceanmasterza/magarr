# Linux library path proof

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

## Still open

- Isolated Magarr start on Linux with its own runtime, library, downloads folders, and a Linux `runtime/dotnet`
- systemd unit and package layout
- Published Docker image after that start succeeds
