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

## Still open

- Full Magarr start on Linux with Poppler `pdfinfo` / `pdftoppm`
- systemd unit and package layout
- Docker image after a real Linux start succeeds
