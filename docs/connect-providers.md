# Connect providers

Connect supports generic Magarr event JSON, Discord webhooks, Gotify, and ntfy. Endpoints and access tokens are write-only in settings; blank fields retain saved values. Magazine tags restrict delivery to matching magazines. A new or changed subscription starts with future events, and its own retries (see below).

Provider payloads follow the official [Discord webhook API](https://github.com/discord/discord-api-docs/blob/main/developers/resources/webhook.mdx), [Gotify push API](https://gotify.net/docs/pushmsg), and [ntfy publishing API](https://docs.ntfy.sh/publish/). Discord mentions are disabled. Gotify uses its application-token header and the server-base `/message` route. ntfy receives JSON at its server base, including an explicit topic and optional bearer token.

The transport defaults to HTTPS public addresses, pins DNS, rejects redirects, caps outbound payloads and times out requests. An explicit per-notification private-network checkbox permits RFC1918 IPv4 and ULA IPv6 endpoints for self-hosted servers. Loopback, link-local and other reserved addresses remain blocked. Existing private HTTPS hooks require this explicit opt-in; no hook is silently broadened. TLS certificate verification remains enabled. Tokens never appear in status responses or delivery history. Tests use fixtures only; no live notifications have been sent during implementation.

## Notification triggers

| Trigger | Sent when | Saved name |
| --- | --- | --- |
| On Grab | a release is sent to a download client | `downloading` |
| On Import | an issue is copied into the library | `imported` |
| On Upgrade | an import replaces a copy Magarr already had | `upgraded` |
| On Download Failure | a download fails | `failed` |
| On Manual Interaction Required | a download needs a decision | `attention` |
| On Import Review Required | an import waits for review | `awaiting-review` |
| On Health Issue | System → Status shows a new warning or error | `health-issue` |
| On Health Restored | a warning or error is gone | `health-restored` |
| On Application Update | Magarr starts in a newer version | `application-update` |

Health is read every five minutes. The first reading after installation is recorded and not sent. Tags of a connection apply to magazine notifications only; health and update notifications are always sent. A connection saved before On Upgrade existed and subscribed to On Import also receives upgrades.

## Delivery and retries

Notifications are sent by a timer every 10 seconds, never by the download or import that caused them. Each connection has its own queue and is served at the same time as the others, up to 25 notifications a round, so a server that hangs or is down delays no other connection and no import. A request is given up after 15 seconds.

A notification that is not delivered is tried again after 1, 2, 4, 8, 16, 32 and 60 minutes. After the eighth attempt it is shown as failed and is not sent again. A connection with a failed notification in the last 24 hours is listed on System → Status. Settings → Connect lists the last 100 deliveries with the connection, the trigger, the status, the number of attempts and the reason for a failure. Finished deliveries are removed after 30 days.

Saving the connections leaves waiting notifications of unchanged connections in place. A connection whose address, token, triggers or tags changed starts again with future notifications.

## Test

Test sends one notification with what is entered in the window, without saving it. An empty address or token means the saved one. A failure is reported as one of: address not public, host name not found, connection refused, no answer in time, certificate not accepted, redirect, connection closed, server unreachable, or the HTTP status the server answered. The answer never contains the address, the token or the text the server sent back. Two seconds must pass between tests.
