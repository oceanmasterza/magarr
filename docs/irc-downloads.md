# IRC downloads

User-facing setup: https://magarr.media/wiki/irc-downloads.html

Magarr uses the Openbooks request model with its own bounded Node IRC/DCC transport. Openbooks is useful for optional discovery, but its shared WebSocket service has no per-transfer cancellation contract, and its HTTP library handler can remove a retrieved file when persistence is off. Magarr therefore does not use that endpoint or manage the external client's files.

The page is Activity → IRC Downloads. It has two tabs: **IRC Downloads** (the built-in source described here) and **Relay** (the Relay XDCC plugin, with resume, passive and secure DCC, saved networks and passwords). With the Relay plugin off, the Relay tab says so and links to Settings → Plugins. The page toolbar has Save Changes (saves IRC settings on the IRC Downloads tab and the Relay engine mode on the Relay tab), Search channel, Add transfer and IRC settings. A problem with a field is shown under that field.

On the IRC Downloads tab the order is: transfers table (status, progress, row actions Cancel, Retry and Import), Search, Add transfer, then IRC settings, with limits, connection address and trusted certificate under a closed Advanced section. Importing a finished file whose download has since been removed answers that the file is no longer in the download folder. Until IRC downloads are enabled the tab shows what to enter first, and Search and Queue transfer answer that IRC downloads are turned off. Settings and requests are checked before they are sent, and the message names the field that is wrong (host, port, channel, nickname, limits, request, filename).

On the Relay tab the order is: Relay downloads table (Pause, Resume, Cancel, Retry), Search the IRC channel (uses the channel of the IRC Downloads tab; "Download with Relay" fills Add download), IRC networks table (Connect, Edit, Add network), Add download (shown once a network is saved; the issue is chosen from a list, and when the page is opened from an issue search that issue is preselected), and a closed Advanced section with Passive and secure DCC and Relay engine (integrated or standalone).

Configure the TLS IRC server, port, channel, nickname, size/reserve and timeout under IRC settings. Downloads are disabled by default. No network connection is made just by saving settings or opening the page. Queueing a reviewed request connects to the configured network and sends that request. Search results with a supported full Openbooks request can prefill the queue form; confirmation remains unchecked. XDCC pack requests are also supported.

The transport verifies the IRC TLS certificate, pins a public DNS answer, validates every DCC offer against the requested bot, and accepts only an active DCC SEND from a public IPv4 or IPv6 address on a port above 1023. Declared size must fit policy before connecting. Remote filename must match the reviewed filename. The built-in transport does not support passive/reverse DCC or secure DCC (SSEND); those offers stop with `dcc_passive_unsupported` or `dcc_secure_unsupported`. Archive wrappers, private-network DCC offers and unexpected filenames are rejected. Only PDF, EPUB, CBZ and CBR are accepted. TLS is mandatory; SASL authentication and plaintext-only IRC networks are not supported.

Each job has dedicated IRC and DCC sockets. Cancellation closes only those sockets. Every transfer attempt has a unique staged path. Files are inspected and hashed before becoming ready for review. Import is an explicit catalogue-identity confirmation followed by the existing verified-copy importer; the source remains. Failed, interrupted and cancelled attempts retain staged bytes. A retry resumes the kept partial file when the bot offers the same size and confirms DCC RESUME; otherwise it starts from zero. Channel search is available alongside book requests and XDCC. A failed job shows a reason; see the table below.

## Failure reasons

| Message | What it means | What to do |
| --- | --- | --- |
| The bot offered a passive (reverse) DCC transfer, which IRC Downloads cannot receive. | Passive/reverse DCC is not supported by the built-in transport. | Use the Relay tab, which accepts passive DCC, or choose another bot. |
| The bot offered a secure (encrypted) DCC transfer, which IRC Downloads cannot receive. | Secure DCC (SSEND) is not supported by the built-in transport. | Use the Relay tab, which accepts secure DCC, or choose another bot. |
| The channel only admits registered nicknames. / The IRC server asks for a password. | The built-in source cannot sign in. | Use the Relay tab, where a network can have an account name and password. |
| The channel is full. / invite-only / needs a key / does not exist. | The channel could not be joined. | Check the channel in IRC settings, or use another channel. |
| The connection to the bot dropped during the transfer. / Magarr stopped while this transfer was running. / The transfer took longer than the transfer timeout. | The transfer was interrupted. | Retry to resume it. |
| The bot offered the file from a private or blocked address. | The DCC address is not a public address. | Choose another bot or source. |
| The bot could not resume the transfer where it stopped. | DCC RESUME was not confirmed or the size changed. | Retry to start the file again. |
| The DCC transfer stalled and timed out. / The download size did not match the DCC offer. | The transfer broke. | Retry, or choose another bot. |
| This search result names an offline bot. | The bot is not in the channel. | Choose another source or retry later. |
| The bot refused the request. | The bot's queue or slot rules. | Check its rules, then retry or choose another bot. |
| The bot reported that this pack number does not exist. | The XDCC pack list changed. | Search again for a current pack. |
| The bot offered a different filename than the one you confirmed. | The offer does not match your review. | Search again and confirm the new name. |
| This transfer exceeds your IRC size limit or the offered size is invalid. | The size limit stopped it. | Raise the limit in IRC settings. |
| This IRC network or channel has banned the connection. | A ban. | Use another network or wait for it to expire. |
| The IRC server is throttling connections. | Too many connections. | Wait a few minutes before retrying. |
| The IRC nickname is already in use. | Another user has the nickname. | Choose another nickname in IRC settings. |
| The channel refused the message. / The connection was removed from the IRC channel. | The channel does not let this nickname speak, or it was kicked. | Check the channel's rules; wait or use another channel. |
| The IRC certificate is not trusted. / changed / expired / does not match the configured hostname. | TLS verification failed. | Verify the network's certificate and update it in IRC settings. |
| IRC hostname lookup failed. / timed out. | A DNS problem. | Check the server name and your connection. |
| The IRC search got no reply in time. | The search bot did not answer. | Retry, or check that the search bot is online. |
| IRC searches are limited to protect the network. / Another IRC search or transfer is running. | One request at a time, with a pause between searches. | Wait, then retry. |
| Only PDF, EPUB, CBZ, and CBR documents are accepted. | Another file type was requested. | Choose a document. |

Settings are stored privately in `irc-downloads.json`; raw bot requests and connection snapshots are in `irc-sources.json`. Both belong only in encrypted backups. Restoring disables IRC downloads and marks queued/downloading IRC jobs failed for review. Never publish runtime files. No IRC session or document download was used in development acceptance; synthetic transport and local file fixtures test protocol handling and preservation. Live network/bot compatibility remains a separate check.

Primary references reviewed for the protocol:

- https://github.com/evan-buss/openbooks/blob/master/core/irchighway.go
- https://github.com/evan-buss/openbooks/blob/master/core/search_parser.go
- https://github.com/evan-buss/openbooks/blob/master/server/routes.go
- https://github.com/evan-buss/openbooks/blob/master/server/websocket_requests.go

The Magarr implementation is independent code. In particular, it does not adopt Openbooks' disabled TLS certificate verification or automatic archive extraction.
