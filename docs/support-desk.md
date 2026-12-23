# Support desk

Two local reviewers draft a Magarr support reply. A person sends it. The reviewers do not post to Discord, GitHub Discussions, GitHub issues, or IRC.

## Agreement

Each reviewer runs on its own two GPUs. They answer the same question from the wiki and the message in front of them. A proposal is kept only when both return the same decision and the same facts. The higher-confidence reviewer then writes the reply the person will send. If they disagree, or either reply is unusable, there is no proposal.

```powershell
$env:MAGARR_SUPPORT_MODEL = 'the-model-id'
$env:MAGARR_SUPPORT_A_URL = 'http://127.0.0.1:8000/v1'
$env:MAGARR_SUPPORT_B_URL = 'http://127.0.0.1:8001/v1'
node scripts/support-review.mjs "Where do I sign in?"
```

`posted` in the JSON is always false.

## GPUs on this host

A PCI scan on 14 December 2026 found Intel UHD Graphics 630 and no NVIDIA (vendor 10DE) or AMD (vendor 1002) device. `nvidia-smi` is not installed. Ubuntu 24.04 in WSL also has no `nvidia-smi`. vLLM is not started. When four NVIDIA GPUs are visible, seat A uses GPUs 0 and 1 on port 8000, and seat B uses GPUs 2 and 3 on port 8001. The model has to serve concurrent requests, tool calls, images, and audio. The choice waits on the VRAM `nvidia-smi` reports.

Do not reboot this machine to look for the cards. It is the seeding host.
