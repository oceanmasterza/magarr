# Start here (new chat)

Open a **new Agent chat** in this workspace (`C:\Dev\Magarr`) and paste:

```text
Read AGENTS.md and docs/windows-public-release.md. Execute with standing approval. Windows remains the primary supported desktop path (unsigned beta + magarr.media catalogue are live). Linux x64 tarball is deployable; keep hardening honestly. Live Newznab credentials, signing, and clean-VM are owner gates. No macOS. Keep going until done or a hard gate.
```

Or click this Cursor prompt link (review before send):

[Open Magarr Windows release prompt](cursor://anysphere.cursor-deeplink/prompt?text=Read%20AGENTS.md%20and%20docs%2Fwindows-public-release.md.%20Execute%20the%20Windows%20public-release%20plan%20with%20standing%20approval.%20Finish%20Windows%20first%3A%20public%20installer%20download%20%2B%20install%20%2B%20run%2C%20plus%20mainstream%20magazine%20catalogue%20on%20magarr.media.%20No%20macOS.%20Linux%20installer%20only%20after%20Windows%20is%20complete.%20Keep%20going%20until%20done%20or%20a%20hard%20gate.)

## Why a new chat

This prior chat’s context is long (site hosting, DNS/SSL, Linux smoke). The next chat should load only the handoff docs and execute the Windows finish plan without that baggage.

## Authority docs (read in order)

1. [AGENTS.md](AGENTS.md) — mission, rules, map
2. [docs/windows-public-release.md](docs/windows-public-release.md) — ordered plan and success criteria
3. [.cursor/rules/standing-approval.mdc](.cursor/rules/standing-approval.mdc) — continuous execute/publish/push
4. [docs/website.md](docs/website.md) — magarr.media FTPS
5. [assessment/beta-release-gates.json](assessment/beta-release-gates.json) — gate inventory
6. [distribution/README.md](distribution/README.md) / [distribution/Magarr.iss](distribution/Magarr.iss) — installer

## Platform sequence

1. **Windows** public installer + catalogue on magarr.media — primary supported desktop path (signing / clean-VM still owner gates)
2. **Linux** x64 tarball — deployable; live Newznab / supported `.deb` / Docker still open
3. **macOS** — permanently out of scope
