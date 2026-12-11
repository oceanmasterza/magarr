"""Record installed Telegram adapter dependencies and preserve bundled license files."""
import hashlib
import importlib.metadata
import json
from pathlib import Path

root = Path(__file__).resolve().parent.parent
destination = root / "licenses" / "telegram"
destination.mkdir(parents=True, exist_ok=True)
report = {"schemaVersion": 1, "redistributionApproved": False, "packages": []}
for name in ("Telethon", "pyaes", "pyasn1", "rsa"):
    dist = importlib.metadata.distribution(name)
    item = {"name": dist.metadata["Name"], "version": dist.version, "license": dist.metadata.get("License-Expression") or dist.metadata.get("License"), "projectUrls": dist.metadata.get_all("Project-URL") or [], "noticeFiles": []}
    for source in dist.files or []:
        if source.name.lower().startswith(("license", "copying", "notice")):
            content = Path(dist.locate_file(source)).read_bytes()
            digest = hashlib.sha256(content).hexdigest()
            filename = name + "-" + dist.version + "-" + digest[:12] + ".txt"
            (destination / filename).write_bytes(content)
            item["noticeFiles"].append({"packagePath": str(source), "file": "licenses/telegram/" + filename, "sha256": digest})
    report["packages"].append(item)
(destination / "dependencies.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf8")
print(json.dumps({"packages": len(report["packages"]), "withoutBundledNotice": [p["name"] for p in report["packages"] if not p["noticeFiles"]]}))
