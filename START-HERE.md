# Start here (new chat)

Open a **new Agent chat** in this workspace (`C:\Dev\Magarr`) and paste:

```text
Read AGENTS.md and docs/windows-public-release.md. The parity rule in AGENTS.md and .cursor/rules/standing-approval.mdc is binding: Magarr matches Sonarr, Radarr, Lidarr, and Prowlarr in code, words, website, GitHub, and installers. Check their code, site, and GitHub before changing Magarr. Keep magazine, Telegram, IRC, and copy-only seeding differences. Execute with standing approval. Windows unsigned public beta + magarr.media mainstream catalogue are live—keep them honest and close remaining Windows gates (signing/clean-VM when owner provides). Continue Linux packaging from docs/linux-installer.md without claiming .deb/Docker as supported. No macOS. Keep going until done or a hard gate.
```

## Why a new chat

Earlier chats carried long site/DNS/SSL and path-smoke context. Start fresh from the handoff docs below so the agent does not drag that history.

## Authority docs (read in order)

1. [AGENTS.md](AGENTS.md) — mission, rules, map
2. [docs/windows-public-release.md](docs/windows-public-release.md) — Windows status + remaining gates
3. [docs/linux-installer.md](docs/linux-installer.md) — Linux packaging (after / alongside Windows beta)
4. [.cursor/rules/standing-approval.mdc](.cursor/rules/standing-approval.mdc) — continuous execute/publish/push
5. [docs/website.md](docs/website.md) — magarr.media FTPS
6. [assessment/beta-release-gates.json](assessment/beta-release-gates.json) — gate inventory
7. [distribution/README.md](distribution/README.md) / [distribution/Magarr.iss](distribution/Magarr.iss) — Windows installer

## Platform sequence

1. **Windows** — unsigned public beta installer + catalogue on magarr.media are live; signing and clean-VM still owner gates
2. **Linux** — x64 tarball deployable/experimental; live Newznab and supported `.deb`/Docker still open
3. **macOS** — permanently out of scope
