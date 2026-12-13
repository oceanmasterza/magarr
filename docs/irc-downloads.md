# IRC downloads

User-facing setup: https://magarr.media/wiki/irc-downloads.html

Magarr uses the Openbooks request model with its own bounded Node IRC/DCC transport. Openbooks is useful for optional discovery, but its shared WebSocket service has no per-transfer cancellation contract, and its HTTP library handler can remove a retrieved file when persistence is off. Magarr therefore does not use that endpoint or manage the external client's files.

Configure the TLS IRC server, port, channel, nickname, size/reserve and timeout in the IRC Downloads web page. Downloads are disabled by default. No network connection is made just by saving settings or opening the page. Queueing a reviewed request connects to the configured network and sends that request. Search results with a supported full Openbooks request can prefill the queue form; confirmation remains unchecked. XDCC pack requests are also supported.

The transport verifies the IRC TLS certificate, pins a public DNS answer, validates every DCC offer against the requested bot, and accepts only a public IPv4 active DCC endpoint on a port above 1023. Declared size must fit policy before connecting. Remote filename must match the reviewed filename. Passive/reverse DCC, archive wrappers, private-network DCC offers and unexpected filenames are rejected. Only PDF, EPUB, CBZ and CBR are accepted. TLS is mandatory; SASL authentication and plaintext-only IRC networks are not supported.

Each job has dedicated IRC and DCC sockets. Cancellation closes only those sockets. Every transfer attempt has a unique staged path. Files are inspected and hashed before becoming ready for review. Import is an explicit catalogue-identity confirmation followed by the existing verified-copy importer; the source remains. Failed, interrupted and cancelled attempts retain staged bytes, and retry starts from zero. DCC resumption is not implemented.

Settings are stored privately in `irc-downloads.json`; raw bot requests and connection snapshots are in `irc-sources.json`. Both belong only in encrypted backups. Restoring disables IRC downloads and marks queued/downloading IRC jobs failed for review. Never publish runtime files. No IRC session or document download was used in development acceptance; synthetic transport and local file fixtures test protocol handling and preservation. Live network/bot compatibility remains a separate check.

Primary references reviewed for the protocol:

- https://github.com/evan-buss/openbooks/blob/master/core/irchighway.go
- https://github.com/evan-buss/openbooks/blob/master/core/search_parser.go
- https://github.com/evan-buss/openbooks/blob/master/server/routes.go
- https://github.com/evan-buss/openbooks/blob/master/server/websocket_requests.go

The Magarr implementation is independent code. In particular, it does not adopt Openbooks' disabled TLS certificate verification or automatic archive extraction.
