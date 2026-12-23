# Openbooks patch used by Magarr

Base: evan-buss/openbooks v4.5.0, commit
`045410c2787860e3ce79ae66954e6c1723d185c1` (upstream MIT license).
Apply `magarr-openbooks.patch` to that checkout.

Changes:

- Bind the HTTP/WebSocket service to 127.0.0.1.
- Use normal TLS verification by default. Optional `OPENBOOKS_IRC_CA_FILE`,
  `OPENBOOKS_IRC_SERVER_NAME` and `OPENBOOKS_IRC_CERT_SHA256` provide endpoint-scoped
  certificate trust. The pinned mode verifies the chain, validity dates, exact
  leaf fingerprint and hostname. For a certificate with no SAN, an exact Common
  Name is accepted only in that explicitly pinned mode. No trust-all mode is used.
- Preserve supported authorless search entries. Legacy and current parser entry
  points share the same implementation; missing authors remain unknown.
- Include real TLS tests for trusted/untrusted certificates, pin changes and
  wrong hostnames, plus authorless-result regression coverage.

Build the upstream frontend with its locked dependencies (`npm ci`, `npm run
build` in `server/app`), then run `go test ./...` and
`go build -o openbooks.exe ./cmd/openbooks`. The local validation build preserved
the original v4.5.0 binary's compiled frontend assets unchanged instead of
rebuilding the frontend. Its SDK archive was verified against go.dev's SHA-256.

The PEM/key files inside the patch are public, disposable **test fixtures**, not
deployment credentials. Real network trust belongs in local runtime settings.
Do not package the owner's certificate choices or account settings as defaults.

For IRCHighway, first-use trust is a local decision: the network uses self-signed
certificates. A saved certificate is not evidence of public-CA authentication.
Verify a replacement before changing the pin; failures must not auto-enrol a new
certificate. A stable connection address can avoid rotating to a differently
certified server while retaining the configured TLS hostname.
