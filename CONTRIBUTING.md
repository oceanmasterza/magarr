# How to Contribute

Magarr follows the same contribution shape as Sonarr, Radarr, and Prowlarr. The shared .NET library in `src/NzbDrone.Core` is their code. Magazine identity, Telegram, IRC, and the copy-only import rules are Magarr's.

## Documentation

Setup notes are in `docs/`. The public wiki is [https://magarr.media/wiki/](https://magarr.media/wiki/).

## Support

Community help belongs on the [wiki](https://magarr.media/wiki/), [Forums](https://github.com/oceanmasterza/magarr/discussions), [Discord](https://magarr.media/wiki/asking-for-help.html#discord), and [IRC](https://web.libera.chat/?channels=#magarr) (`#magarr` on Libera). GitHub Issues are for bugs and feature requests only. Do not add donate links or claim Docker Hub, Package Center, App Center, or a supported `.deb` when Magarr does not ship them.

## Development

### Tools required

- .NET SDK 10.0.404, installed with `scripts/Install-DotnetSdk.ps1`
- Node.js 24 or newer
- Git
- An editor for the C# library and for `web/`

### Getting started

1. Fork Magarr.
2. Clone the repository.
3. Install Node dependencies with `npm ci --ignore-scripts`.
4. Build the parser bridge, which references Sonarr's core library: `scripts/Build-ArrBridge.ps1 -Publish`.
5. Start the app with `Start-Magarr.ps1` and open http://127.0.0.1:8786.

The running application is still the Node host. `src/NzbDrone.Core` and `frontend/` are the Sonarr tree used for shared code. Do not replace a working Sonarr type with a new Node copy of the same job.

### Issues

Issues must use the templates. Templates that are skipped may be closed.

- A person opens the issue and chooses the template.
- Automated issues may be closed.
- Bug reports that have a log must include that log, with API keys, passwords, and tracker URLs removed.

### How to Contribute

- Prefer a small pull request that does one thing.
- Discuss a large feature before building it.
- A small fix can go straight to a pull request.
- Follow the existing structure. StyleCop and `.editorconfig` apply to the C# tree.
- Add a test when the change has one.
- You are responsible for the code you submit, including code an AI helped draft.

## AI tools

AI tools can be useful. Unreviewed AI output is not.

You are responsible for every line. If you cannot explain why a line is there, it should not be in the pull request.

- Understand every line you submit.
- Do not paste raw AI output into issues, pull requests, or comments.
- Remove generated footers and co-author signatures.
- A bot that opens an issue or a pull request without a person reviewing it will be treated as spam.
