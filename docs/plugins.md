# Relay XDCC and Telegram plugins

Relay (IRC and XDCC) and Telegram downloads are built into Magarr. If **Settings → Plugins** is missing, your build predates them. Check [Magarr releases](https://github.com/oceanmasterza/magarr/releases) for a newer one.

Both plugins start off, including on the first upgrade to a build with these controls. Enable either or both in **Settings → Plugins**. Each selection is saved immediately. **Enabled** allows Magarr to run the plugin. Use **Configure** to finish connecting it.

## Relay XDCC

Enable **Relay XDCC** under **Settings → Plugins**, then choose **Configure Relay XDCC**. Return through **Activity → IRC Downloads**. Finish or cancel active jobs before switching modes. Each mode keeps its own queue and network settings.

### Integrated with Magarr

New installations use Magarr's built-in Relay engine. No separate app, web port or API key is required.

1. Under **Integrated IRC connection**, choose **Add a network**. Enter a name, server, TLS port, nickname and comma-separated channels. Supply credentials if required.
2. Choose **Save network**, then **Connect to IRC** to verify registration and channel joins. **Test Relay connection** checks the engine and lists networks even when IRC is offline.
3. Test with one small document you have permission to download. Select the network and confirm the bot, pack number, exact filename and matching catalogue issue ID. Magarr verifies the transfer and imports a copy, preserving the original.
4. Disabling the plugin stops its engine. Re-enabling it opens its saved queue.

### Connect to standalone Relay

Choose this mode to use the independent [Relay app and web interface](https://github.com/oceanmasterza/relay). Existing Magarr connections with a saved Relay key retain this mode when enabled.

1. Run [Relay XDCC](https://github.com/oceanmasterza/relay/releases) on the Magarr computer and configure a network in its web interface. Leave the tray app running.
2. In Magarr, select **Connect to standalone Relay**. Enter the local URL (normally http://127.0.0.1:8788) and the key from Relay's LAN access screen. LAN access can stay off.
3. Choose **Save Relay settings**, then **Test Relay connection**. Check the version and network list. If the test fails, verify the port and key.
4. Disabling the plugin leaves standalone Relay and its queue running. Check Relay before resubmitting a transfer.

## Telegram channel downloads

1. Select **Install Telegram runtime** in Windows Setup. This installs the optional Python support. If the adapter is missing, see [Telegram setup](telegram.md).
2. Enable **Telegram** and choose **Configure Telegram** to open **Activity → Telegram**.
3. Create your own application at [my.telegram.org/apps](https://my.telegram.org/apps). Save its API ID and hash in Magarr. Enter your phone number with country code, the sign-in code and your two-step password if prompted.
4. Select one channel you can access. Index a small amount of history, find a document and queue one permitted download. Check the Telegram download folder before enabling automatic downloads. Indexing alone does not download old files.
5. Disable the plugin to stop polling and pause active Telegram downloads. Re-enable it and resume paused jobs as needed. Saved access and channel settings remain on disk.

Telegram media has its own queue and folder. **Settings → Connect → Telegram** manages library notifications separately. Keep keys, sign-in codes and session files out of screenshots and support requests.
