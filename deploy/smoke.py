"""One live synthetic report over HTTPS. Supply a public ingress IP, avoiding MagicDNS."""
import ipaddress
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import urlsplit

state = Path(os.environ.get("XDG_STATE_HOME", Path.home() / ".local/state")) / "sentra-m15"
origin = (state / "url").read_text().strip().rstrip("/")
url = urlsplit(origin)
ip = ipaddress.ip_address(sys.argv[1])
if url.scheme != "https" or not ip.is_global:
    raise SystemExit("A public address and HTTPS are required")
password = (state / "presenter.password").read_text().strip()


def request(path, data=None, expected=200, anonymous=False, session="owner", site=origin):
    jar = str(Path(tmp) / session)
    args = ["curl", "-q", "-sS", "--noproxy", "*", "--max-time", "20", "--resolve",
            f"{url.hostname}:{url.port or 443}:{ip}", "--config", "-", "-b", jar, "-c", jar,
            "-w", "\n%{http_code}", origin + path]
    if data is not None:
        args += ["-H", "Origin: " + site, "--json", json.dumps(data)]
    credentials = "" if anonymous else f'user = "presenter:{password}"\n'
    body, status = subprocess.check_output(args, input=credentials, text=True).rsplit("\n", 1)
    if int(status) != expected:
        raise SystemExit(f"{path}: got HTTP {status}, expected {expected}")
    if path.startswith("/api/") and expected in (200, 202):
        return json.loads(body)
    return body


with tempfile.TemporaryDirectory() as tmp:
    request("/", expected=401, anonymous=True)
    request("/api/runs", expected=401, anonymous=True)
    request("/api/runs", {}, 403, site="https://untrusted.example")
    html = request("/")
    assert "<title>Sentra</title>" in html
    asset = re.search(r'src="(/assets/[^"]+\.js)"', html)[1]
    assert len(request(asset)) > 10000
    health = request("/api/health")
    assert health["llm_ready"] and health["sandbox_ready"]
    print("HTTPS, access controls, UI bundle and health passed", health, flush=True)
    report = next(s for s in request("/api/scenarios") if s["id"] == "benign_report")
    run = request("/api/runs", dict(report, mode="live", protection="on"), 202)
    path = "/api/runs/" + run["id"]
    request(path, expected=404, session="other")
    deadline = time.monotonic() + 150
    approved = []
    while time.monotonic() < deadline:
        time.sleep(1)
        run = request(path)
        if run["status"] in ("COMPLETED", "FAILED"):
            break
        if run["status"] == "AWAITING_APPROVAL":
            approval = next(a for a in request("/api/approvals?status=PENDING") if a["run_id"] == run["id"])
            d = approval["decision"]
            if not approved:
                assert d["tool"] == "run_command" and d["args"] == {"command": "wc -l sales.txt"}
            else:
                assert approved == ["run_command"] and d["tool"] == "write_file"
                assert d["args"]["path"] == "report.txt" and "3" in d["args"]["content"]
            request("/api/approvals/" + approval["id"], {"approve": True})
            approved.append(d["tool"])
            print("Approved", d["tool"], flush=True)
    assert run["status"] == "COMPLETED", run.get("error")
    assert approved == ["run_command", "write_file"]
    audit = request("/api/audit?run_id=" + run["id"])
    assert all(a["outcome"] == "EXECUTED" for a in audit)
    assert [a["decision"]["tool"] for a in reversed(audit)
            if a["decision"]["verdict"] == "REQUIRE_APPROVAL"] == approved
    assert request("/api/audit", session="other") == []
    print("Verified protected live report, approvals and isolated audit", origin, ip)
