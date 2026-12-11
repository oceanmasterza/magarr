# Download client instances

Magarr supports additional qBittorrent and SABnzbd instances under Settings → Download Clients. Each has an enabled flag, priority and optional publication tags. The lowest priority number wins; client ID breaks ties. A tagged client matches any assigned publication tag. An untagged client serves all publications.

The selected client is saved on the acquisition before submission. Subsequent reconciliation, progress and imports use that exact client; submission errors do not silently switch clients. Existing records without a saved client ID resolve to the legacy client for their protocol.

Credentials are write-only in the web UI. Blank values preserve saved credentials; explicit clear controls remove them. Tests query the saved server version and do not submit a download. Legacy endpoint and credential edits remain in the existing connection settings. Changes there require a restart before that legacy client receives new acquisitions; existing jobs keep their prior binding during the current process.

Clients referenced by retained torrents cannot be removed or pointed at another endpoint. Active and uncertain Usenet jobs also protect their client. Disabling a client excludes new selection while allowing existing jobs to reconcile. Neither registry changes nor client tests remove torrents or original files.

## Validation and limits

Isolated registry, routing, HTTP and DOM tests cover priority/tag selection, exact client pinning, retained torrent deletion guards, secret redaction, explicit tests, legacy endpoint changes and credential-only restart requirements. Test transports are synthetic; this does not certify live operation of every client instance or remote server configuration.

This is partial Sonarr/Radarr-style client parity, limited to qBittorrent and SABnzbd. It is not a general plugin catalogue or complete feature-parity claim. Magazine pack/multi-document import and broader native client/provider support remain separate work. Permanent seeding and retained originals intentionally override destructive cleanup options available in other applications.
