# Magarr metadata server

One PC runs this server. Installed copies of Magarr use it for two things:

- **Title search.** The title database is only on this server; no installer contains it. The server holds the whole database and its recent answers in memory. Add New shows the server's titles first and then adds the other sources. Bulk import asks for all the names in a folder in one request. If the server cannot be reached, the app says so and shows what its other sources find.
- **Cover reading.** Library Import, and the check after each import, send it an image of a PDF's front page. The server passes the image to GPU Hub and returns the title, issue and date it read.

The GPU Hub key is only on the server. An installed app never has it.

## Set it up

Prepare the certificate, the settings and the address file for the installer. List every address apps may use, separated by commas; an app uses the first one that answers.

```powershell
.\scripts\Setup-MetadataServer.ps1 -Address 'LAN-ADDRESS,PUBLIC-IP' -Port 8790 -GpuHubUrl 'https://YOUR-GPU-HUB:PORT'
```

Save the GPU Hub key for project **Magarr Covers**. It asks with a hidden prompt.

```powershell
.\scripts\Set-GpuHubKey.ps1
```

From an elevated PowerShell window, open the port in Windows Firewall and start the server with Windows. Only the local network is allowed unless you add `-RemoteAddress Any`.

```powershell
.\scripts\Install-MetadataServer.ps1
```

For access from outside, the router must also forward the port to this PC.

To undo the firewall rule and the start-up task, run `Install-MetadataServer.ps1 -Remove`.

## Change the address later

Run `Setup-MetadataServer.ps1` with the new address and build a new installer. Apps already installed keep the old address until they are upgraded. Do not use `-NewCertificate` unless the key was exposed: apps trust this exact certificate, so a new one cuts off every installed app until it is upgraded.

## Limits and privacy

Each app registers itself and gets its own random token. The defaults are 240 requests a minute from one address, 300 new covers a day for one app and 3,000 a day in total. Change them under `limits` in `runtime/metadata-server/settings.json` and restart the server; the names are in `defaultLimits` in `src/metadata-server.mjs`.

Search words, addresses and images are not logged or stored. The results of cover checks are kept in the server's private GPU Hub job list so the same cover is not read twice. A cover's result is only given to an app that sent that same image.

## Private files

`runtime/metadata-server/` holds the settings, the certificate key and the list of apps. `config/metadata-server.json` holds the addresses and the public certificate. Git ignores both.
