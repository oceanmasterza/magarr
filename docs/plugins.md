# Relay XDCC and Telegram plugins

This guide covers the plugin preview. If **Settings → Plugins** is missing, your build predates these controls. Check [Magarr releases](https://github.com/oceanmasterza/magarr/releases) for availability.

Both plugins start off, including on the first upgrade to a build with these controls. Enable either or both in **Settings → Plugins**. Each selection is saved immediately. **Enabled** allows Magarr to run the plugin. Use **Configure** to finish connecting it.

## Relay XDCC

1. Install [Relay XDCC](https://github.com/oceanmasterza/relay/releases) on the computer running Magarr. Start Relay, add an IRC connection and connect to the network you intend to use. Leave the tray app running.
2. Enable **Relay XDCC** in Magarr and choose **Configure Relay XDCC**. This opens **Activity → IRC Downloads**.
3. Keep the local URL at `http://127.0.0.1:8788` unless you changed the port. Copy the key from Relay's LAN access screen or `%LOCALAPPDATA%\RelayXDCC\data\api-key.txt` on Windows. You do not need to enable LAN access.
4. Choose **Save Relay settings**, then **Test Relay connection**. Look for the Relay version and your network in the selector. If the network is missing, check the connection in Relay. If authentication fails, copy the key again.
5. For a transfer test, choose a small file you have permission to download. Confirm the network, bot, pack number, exact filename and matching catalogue issue ID before queuing it. Magarr checks the document and imports a copy. The original stays in Relay.

Relay also works on its own. Turning off the plugin stops Magarr's Relay polling and imports after current work finishes. It leaves the standalone app and its queue running. Check Relay before resubmitting a transfer.

## Telegram channel downloads

1. Select **Install Telegram runtime** in Windows Setup. This installs the optional Python support. If the adapter is missing, see [Telegram setup](telegram.md).
2. Enable **Telegram** and choose **Configure Telegram** to open **Activity → Telegram**.
3. Create your own application at [my.telegram.org/apps](https://my.telegram.org/apps). Save its API ID and hash in Magarr. Enter your phone number with country code, the sign-in code and your two-step password if prompted.
4. Select one channel you can access. Index a small amount of history, find a document and queue one permitted download. Check the Telegram download folder before enabling automatic downloads. Indexing alone does not download old files.
5. Disable the plugin to stop polling and pause active Telegram downloads. Re-enable it and resume paused jobs as needed. Saved access and channel settings remain on disk.

Telegram media has its own queue and folder. **Settings → Connect → Telegram** manages library notifications separately. Keep keys, sign-in codes and session files out of screenshots and support requests.
