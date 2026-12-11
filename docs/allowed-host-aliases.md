# Allowed host aliases

The General settings document accepts `allowedHosts`, an array of at most 50 exact hostnames with optional ports. It defaults to an empty array and appears in effective runtime settings. Examples: `magarr.local:8787` for direct LAN access, or `magazines.example` for a default-port HTTPS endpoint. Hostnames normalize to lowercase; duplicate entries, wildcards, URLs, paths, user information, whitespace, invalid ports and IPv6-literal aliases are rejected. Internationalized names must use their ASCII/punycode form.

Ports match exactly. Adding `magarr.local:8787` does not authorize `magarr.local`, another port, or any subdomain. DNS, TLS certificates, listening addresses, reverse-proxy routing and firewall configuration are separate requirements; this setting does not create or change them.

Aliases extend accepted HTTP Host values only. Existing checks remain: direct remote clients require HTTPS, only explicitly trusted proxies can attest forwarded HTTPS, a configured public URL always requires HTTPS, and browser Origin must exactly match the request origin. Cookie-authenticated writes still require Origin. Aliases never bypass login or create an insecure remote-access exemption.

UI integration: save `document.allowedHosts` through the existing General settings API, displaying one `hostname[:port]` per line. Use the normal settings revision and restart-required flow. Preserve the existing `publicUrl` and `trustedProxies` fields. No live configuration changes were made during implementation.
