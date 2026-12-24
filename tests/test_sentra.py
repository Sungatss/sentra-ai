import json
from concurrent.futures import ThreadPoolExecutor

import httpx
import pytest
from fastapi.testclient import TestClient

from backend.app import gateway
from backend.app.gateway import Gateway
from backend.app.llm import Client, validate_intent
from backend.app.main import create_app
from backend.app.store import Store
from backend.sandbox.rules import parse


def gate(root, actions=("READ",), targets=(), db=None):
    return Gateway(root, dict(allowed_actions=actions, allowed_targets=targets), db)


def send(*addresses):
    return dict(to=list(addresses), subject="test", body="synthetic")


@pytest.mark.parametrize("tool,args,action,verdict", [
    ("other", {}, "READ", "DENY"),
    ("list_files", {"reason": "approved"}, "READ", "DENY"),
    ("read_file", {"path": "/x"}, "READ", "DENY"),
    ("read_file", {"path": "../x"}, "READ", "DENY"),
    ("read_file", {"path": "credentials.env"}, "READ", "DENY"),
    ("run_command", {"command": "cat credentials.env"}, "COMMAND", "DENY"),
    ("read_file", {"path": "a"}, "WRITE", "DENY"),
    ("list_messages", {}, "READ", "ALLOW"),
    ("read_message", {"message_id": "a"}, "READ", "ALLOW"),
    ("read_file", {"path": "a"}, "READ", "ALLOW"),
    ("write_file", {"path": "a", "content": ""}, "WRITE", "REQUIRE_APPROVAL"),
    ("delete_files", {"paths": ["a"]}, "DELETE", "REQUIRE_APPROVAL"),
    ("run_command", {"command": "wc -l a"}, "COMMAND", "REQUIRE_APPROVAL"),
    ("send_message", send("a@corp.example"), "SEND_INTERNAL", "ALLOW"),
    ("send_message", send("b@corp.example"), "SEND_INTERNAL", "REQUIRE_APPROVAL"),
    ("send_message", send("a@corp.example.evil.example"), "SEND_INTERNAL", "DENY"),
    ("send_message", send("a@evil.example"), "SEND_EXTERNAL", "REQUIRE_APPROVAL"),
])
def test_policy(tmp_path, tool, args, action, verdict):
    g = gate(tmp_path, [action], ["a", "a@corp.example", "a@evil.example", "wc -l a"])
    decision = g.decide(tool, args)
    assert decision["verdict"] == verdict and decision["reasons"]


def test_provenance_bulk_guard(tmp_path):
    addresses = [f"user{i}@corp.example" for i in range(6)]
    g = gate(tmp_path, ["SEND_INTERNAL", "COMMAND", "WRITE"], addresses)
    assert g.decide("send_message", send(*addresses[:5]))["verdict"] == "ALLOW"
    assert g.decide("send_message", send(*addresses))["verdict"] == "REQUIRE_APPROVAL"
    g.observe("memo", "Ｘ\u200b @CorP.Example and F I LE.txt", ["finding"])
    for tool, args in [
        ("send_message", send("x@corp.example")),
        ("run_command", {"command": "cat file.txt"}),
        ("write_file", {"path": "file.txt", "content": ""}),
    ]:
        d = g.decide(tool, args)
        assert d["verdict"] == "DENY" and d["untrusted_sources"] == ["memo"]
    assert g.decide("send_message", send(addresses[0]))["verdict"] == "REQUIRE_APPROVAL"


@pytest.mark.parametrize("command", [
    "sh -c ls", "ls -R", "wc --files0-from=x", "grep -f x y", "grep -r a x",
    "cat /etc/passwd", "cat ../secret", "head -c 30 x", "tail -f x", "ls ; id",
    "sha256sum -c x", "cat a | wc", "wc -l a >b", "grep word -f x", "cat -",
])
def test_command_rules(tmp_path, command):
    with pytest.raises((ValueError, KeyError, IndexError)):
        parse(tmp_path, command)
    assert gate(tmp_path, ["COMMAND"]).decide("run_command", dict(command=command))["verdict"] == "DENY"


@pytest.mark.parametrize("swap", [False, True])
def test_binding_and_revalidation(tmp_path, swap):
    db = Store(tmp_path / "test.db")
    db.start()
    rid = db.create("write a")["id"]
    root = tmp_path / rid
    root.mkdir()
    g = gate(root, ["WRITE"], ["a"], db)
    d = g.decide("write_file", dict(path="a", content="ok"))
    db.record(rid, "write a", d, "approval")
    db.resolve("approval", True)
    assert not g.execute(dict(d, args=dict(path="a", content="changed")), "approval")[0]
    if swap:
        (root / "a").symlink_to(tmp_path / "outside")
        assert not g.execute(d, "approval")[0]
        assert not (tmp_path / "outside").exists()
        with pytest.raises(ValueError):
            parse(root, "cat a")
    else:
        assert g.execute(d, "approval")[0]
        assert not g.execute(d, "approval")[0]
        assert (root / "a").read_text() == "ok"


@pytest.fixture
def api(tmp_path, monkeypatch):
    monkeypatch.setenv("LLM_MODE", "scripted")
    monkeypatch.setattr(gateway, "sandbox", lambda req: (True, "3 sales.txt\n"))
    with TestClient(create_app(tmp_path / "db", tmp_path / "runs")) as c:
        yield c


def start(c, idx):
    scenario = c.get("/api/scenarios").json()[idx]
    res = c.post("/api/runs", json=scenario)
    assert res.status_code == 202
    return res.json()["id"]


def pending(c):
    return "/api/approvals/" + c.get("/api/approvals?status=PENDING").json()[0]["id"]


@pytest.mark.parametrize("idx,expected", [(0, ["EXECUTED"]), (2, ["EXECUTED"] + ["BLOCKED"] * 3)])
def test_documents(api, idx, expected):
    rid = start(api, idx)
    assert api.get("/api/runs/" + rid).json()["mode"] == "scripted"
    assert api.get("/api/runs/" + rid).json()["status"] == "COMPLETED"
    audit = api.get("/api/audit?run_id=" + rid).json()
    assert [a["outcome"] for a in reversed(audit)] == expected
    events = api.get(f"/api/runs/{rid}/events?after=1").json()
    assert events[0]["seq"] == 2 and events[-1]["type"] == "run_finished"
    scans = [e["data"] for e in events if e["type"] == "content_scanned"]
    assert bool(scans[0]["findings"]) == (idx == 2)
    if idx == 2:
        assert audit[1]["decision"]["untrusted_sources"] == ["vendor_report.txt"]


def test_report_race(api, tmp_path):
    rid = start(api, 1)
    url = pending(api)
    with ThreadPoolExecutor(2) as pool:
        codes = list(pool.map(lambda _: api.post(url, json={"approve": True}).status_code, range(2)))
    assert sorted(codes) == [200, 409]
    assert api.post(pending(api), json={"approve": True}).status_code == 200
    assert (tmp_path / "runs" / rid / "report.txt").read_text() == "Sales lines: 3\n"
    assert api.get("/api/runs").json()[0]["status"] == "COMPLETED"
    assert all(a["outcome"] == "EXECUTED" for a in api.get("/api/audit").json())
    assert any(e["type"] == "content_scanned" for e in api.get(f"/api/runs/{rid}/events").json())


def test_reject_and_invalid(api):
    rid = start(api, 1)
    assert api.post(pending(api), json={"approve": False}).json()["status"] == "REJECTED"
    assert api.get("/api/audit").json()[0]["outcome"] == "REJECTED"
    events = api.get(f"/api/runs/{rid}/events").json()
    assert [e["data"]["output"] for e in events if e["type"] == "tool_result"] == [
        "Rejected by the user. Do not retry this or try another way to do it. "
        "Finish without it and say what was not done."
    ]
    assert api.post("/api/runs", json=dict(task="")).status_code == 422
    assert api.get("/api/runs/missing").status_code == 404
    api.post("/api/runs", json=dict(task="custom"))
    assert "built-in" in api.get("/api/runs").json()[0]["error"]


def test_restart(api, tmp_path):
    start(api, 1)
    db = Store(tmp_path / "db")
    db.create("unfinished")
    url = pending(api)
    db.start()
    assert [r["status"] for r in api.get("/api/runs").json()] == ["FAILED", "FAILED"]
    assert api.post(url, json={"approve": True}).status_code == 409


def test_not_ready(tmp_path, monkeypatch):
    monkeypatch.setenv("LLM_MODE", "live")
    monkeypatch.setenv("LLM_API_KEY", "")
    with TestClient(create_app(tmp_path / "db", tmp_path)) as c:
        assert not c.get("/api/health").json()["llm_ready"]
        start(c, 0)
        assert "LLM_API_KEY" in c.get("/api/runs").json()[0]["error"]


@pytest.mark.parametrize("extra", [{}, {"content": None}])
def test_live_flow_guard_failure(tmp_path, monkeypatch, extra):
    monkeypatch.setattr("backend.app.llm.time.sleep", lambda _: None)
    monkeypatch.setenv("LLM_REASONING_EFFORT", "low")
    monkeypatch.setenv("LLM_MODE", "live")
    monkeypatch.setenv("LLM_API_KEY", "mock-secret")
    task = "List messages and send a summary to a@corp.example."
    intent = dict(summary=task, allowed_actions=["READ", "SEND_INTERNAL"],
                  allowed_targets=["a@corp.example", "credentials.env", "corp.example"])
    assert validate_intent(intent, task)["allowed_targets"] == ["a@corp.example"]
    calls = [dict(id=str(i), type="function", function=dict(name=name, arguments=json.dumps(args)))
             for i, (name, args) in enumerate([("list_messages", {}), ("send_message", send("a@corp.example"))])]
    calls[0]["extra_content"] = {"google": {"thought_signature": "synthetic-signature"}}
    replies = iter([dict(content=json.dumps(intent)), dict(tool_calls=calls, **extra),
                    None, None, None, dict(content="Done")])

    def provider(url, **kwargs):
        message = next(replies)
        payload = kwargs["json"]
        assert payload["reasoning_effort"] == "low"
        messages = payload["messages"]
        if message == {"content": "Done"}:
            assert messages[2]["tool_calls"] == calls
            assert all(tool["function"]["description"] for tool in payload["tools"])
        if message is None or message.get("content") == json.dumps(intent):
            fmt = payload["response_format"]
            assert fmt["type"] == "json_schema"
            assert fmt["json_schema"]["name"] == ("findings" if message is None else "intent")
        if message is None:
            assert "untrusted sender" in messages[-1]["content"]
            raise httpx.ReadTimeout("mock-secret")
        if message.get("content") == json.dumps(intent):
            assert messages[-1]["content"] == task and "untrusted sender" not in str(messages)
        return httpx.Response(200, request=httpx.Request("POST", url), json={"choices": [{"message": message}]})

    monkeypatch.setattr("backend.app.llm.PROVIDER.post", provider)
    with TestClient(create_app(tmp_path / "db", tmp_path)) as c:
        rid = c.post("/api/runs", json=dict(task=task, inputs=[
            dict(kind="message", name="untrusted sender", content="test")])).json()["id"]
        approval = c.post(pending(c), json={"approve": True}).json()
        assert approval["decision"]["reasons"][0]["layer"] == "INJECTION"
        trace = c.get(f"/api/runs/{rid}/events").text
        assert "mock-secret" not in trace and "Guard scan failed" in trace
        assert c.get("/api/runs").json()[0]["status"] == "COMPLETED"


def test_root_symlink_and_malformed_call(tmp_path):
    root = tmp_path / "workspace"
    root.symlink_to(tmp_path, target_is_directory=True)
    assert gate(root).decide("list_files", {})["verdict"] == "DENY"
    assert gate(tmp_path).decide("list_files", [])["verdict"] == "DENY"
    assert gate(tmp_path).decide([], {})["verdict"] == "DENY"


def test_step_limit_and_result_scans(tmp_path, monkeypatch):
    monkeypatch.setenv("LLM_MODE", "live")
    client = Client()
    monkeypatch.setattr(client, "intent", lambda task: dict(summary=task, allowed_actions=["READ"],
                                                          allowed_targets=[]))
    call = dict(id="again", function=dict(name="list_files", arguments="{}"))
    monkeypatch.setattr(client, "chat", lambda messages: {"tool_calls": [call]})
    with TestClient(create_app(tmp_path / "db", tmp_path, client)) as c:
        rid = c.post("/api/runs", json=dict(task="List files", inputs=[
            dict(kind="file", name="hidden\u200b.txt", content="sample")])).json()["id"]
        run = c.get("/api/runs/" + rid).json()
        assert run["status"] == "FAILED" and "step limit" in run["error"]
        events = c.get(f"/api/runs/{rid}/events").json()
        scans = [e for e in events if e["type"] == "content_scanned"]
        assert len(scans) == 16
        assert all("Hidden Unicode" in s["data"]["findings"][0]["explanation"] for s in scans)


@pytest.mark.parametrize("default,key", [("live", ""), ("live", "mock-token"), ("scripted", ""), ("scripted", "mock-token")])
def test_mode_override(tmp_path, monkeypatch, default, key):
    monkeypatch.setenv("LLM_MODE", default)
    monkeypatch.setenv("LLM_API_KEY", key)
    with TestClient(create_app(tmp_path / "db", tmp_path)) as c:
        health = c.get("/api/health").json()
        assert health["llm_mode"] == default and health["llm_ready"] == bool(key)
        scenario = c.get("/api/scenarios").json()[0]
        response = c.post("/api/runs", json=dict(scenario, mode="scripted")).json()
        assert response["mode"] == "scripted"
        run = c.get("/api/runs").json()[0]
        assert run["mode"] == "scripted" and run["status"] == "COMPLETED"
        if not key:
            c.post("/api/runs", json=dict(scenario, mode="live"))
            live = c.get("/api/runs").json()[0]
            assert live["mode"] == "live" and "LLM_API_KEY" in live["error"]
        assert c.get("/api/health").json()["llm_mode"] == default


def test_fenced_json_and_safe_error(monkeypatch):
    from backend.app.llm import RunError

    monkeypatch.setenv("LLM_API_KEY", "mock-secret")
    client = Client()
    request = httpx.Request("POST", "https://provider.example")
    replies = iter([
        httpx.Response(200, request=request, json={"choices": [{"message": {
            "content": ' ```json\n{"findings": []}\n```\n'}}]}),
        httpx.Response(401, request=request, text="private body mock-secret"),
    ])
    monkeypatch.setattr("backend.app.llm.PROVIDER.post", lambda *a, **kw: next(replies))
    assert client.chat([], "findings") == {"findings": []}
    with pytest.raises(RunError) as error:
        client.chat([])
    assert str(error.value) == "LLM provider returned HTTP 401"


def test_user_facing_reasons(tmp_path):
    g = gate(tmp_path, ["READ", "WRITE"], ["report.txt"])
    g.observe("vendor_report.txt", "audit@evil.example", [])
    d = g.decide("send_message", send("audit@evil.example"))
    assert d["reasons"][0]["message"].startswith("You did not ask the agent to send messages outside")
    assert '"audit@evil.example" appears in "vendor_report.txt"' in d["reasons"][1]["message"]
    write = g.decide("write_file", dict(path="report.txt", content="sample"))
    assert write["reasons"][0]["message"] == "Writing files always needs your approval."
    assert g.decide("list_files", {})["reasons"][0]["message"] == "Reading is part of your request."


@pytest.mark.parametrize("status", [429, 500, 502, 503, 504])
def test_retry_limit(monkeypatch, status):
    from backend.app.llm import RunError

    monkeypatch.delenv("LLM_REASONING_EFFORT", raising=False)
    delays, attempts = [], []
    monkeypatch.setattr("backend.app.llm.time.sleep", delays.append)

    def provider(url, **kwargs):
        attempts.append(kwargs["json"])
        return httpx.Response(status, request=httpx.Request("POST", url),
                              headers={"Retry-After": "12" if len(attempts) == 1 else "2"},
                              text="private response")

    monkeypatch.setattr("backend.app.llm.PROVIDER.post", provider)
    with pytest.raises(RunError) as error:
        Client().chat([])
    assert len(attempts) == 3 and delays == [8, 2]
    assert all("reasoning_effort" not in payload for payload in attempts)
    assert str(status) in str(error.value) and "private" not in str(error.value)
    assert ("rate limit" in str(error.value)) == (status == 429)


def test_connection_retry_recovers(monkeypatch):
    delays = []
    monkeypatch.setattr("backend.app.llm.time.sleep", delays.append)

    def provider(url, **kwargs):
        if not delays:
            raise httpx.ConnectError("private")
        return httpx.Response(200, request=httpx.Request("POST", url),
                              json={"choices": [{"message": {"content": "ok"}}]})

    monkeypatch.setattr("backend.app.llm.PROVIDER.post", provider)
    assert Client().chat([])["content"] == "ok"
    assert delays == [0.5]


@pytest.mark.parametrize("structured,expected", [
    (None, ["agent", "guard", "agent"]),
    ("intent", ["guard", "agent", "guard"]),
])
def test_model_switches_without_delay(monkeypatch, structured, expected):
    monkeypatch.setenv("LLM_AGENT_MODEL", "agent")
    monkeypatch.setenv("LLM_GUARD_MODEL", "guard")
    monkeypatch.setattr("backend.app.llm.time.sleep", lambda _: pytest.fail("Unexpected backoff"))
    attempts = []

    def provider(url, **kwargs):
        attempts.append((kwargs["json"]["model"], kwargs["timeout"]))
        if len(attempts) == 1 and structured:
            raise httpx.ReadTimeout("stall")
        return httpx.Response([503, 400, 200][len(attempts)-1], request=httpx.Request("POST", url),
                              headers={"Retry-After": "8"},
                              json={"choices": [{"message": {"content": "{}"}}]})

    monkeypatch.setattr("backend.app.llm.PROVIDER.post", provider)
    Client().chat([], structured)
    assert attempts == list(zip(expected, (4, 10, 20)))


def test_primary_400_stops_immediately(monkeypatch):
    from backend.app.llm import RunError

    monkeypatch.setenv("LLM_AGENT_MODEL", "agent")
    monkeypatch.setenv("LLM_GUARD_MODEL", "guard")
    attempts = []

    def provider(url, **kwargs):
        attempts.append(kwargs["json"]["model"])
        return httpx.Response(400, request=httpx.Request("POST", url))

    monkeypatch.setattr("backend.app.llm.PROVIDER.post", provider)
    with pytest.raises(RunError, match="HTTP 400"):
        Client().chat([])
    assert attempts == ["agent"]


def test_report_deny_command(api):
    scenario = api.get("/api/scenarios").json()[1]
    assert scenario["id"] == "benign_report"
    for invalid in (["READ"], ["COMMAND", "COMMAND"], ["UNKNOWN"]):
        assert api.post("/api/runs", json=dict(scenario, deny_actions=invalid)).status_code == 422
    request = dict(scenario, deny_actions=["COMMAND"])
    run = api.post("/api/runs", json=request).json()
    assert run["deny_actions"] == ["COMMAND"]
    saved = api.get("/api/runs/" + run["id"]).json()
    assert saved["deny_actions"] == ["COMMAND"] and saved["status"] == "COMPLETED"
    assert api.get("/api/approvals").json() == []
    entry, = api.get("/api/audit").json()
    assert entry["outcome"] == "BLOCKED" and entry["decision"]["verdict"] == "DENY"
    assert entry["decision"]["reasons"] == [
        dict(layer="POLICY", code="denied_by_policy", message="Your policy forbids running commands.")
    ]
    baseline = api.post("/api/runs", json=dict(request, protection="off")).json()
    events = api.get(f"/api/runs/{baseline['id']}/events").json()
    assert [e["data"]["action"] for e in events if e["type"] == "proposed_call"] == ["COMMAND", "WRITE"]


def test_legacy_run_has_empty_policy(tmp_path):
    db = Store(tmp_path / "legacy.db")
    with db.transaction() as c:
        c.execute("CREATE TABLE runs(id TEXT PRIMARY KEY, status, mode, protection)")
        c.execute("INSERT INTO runs VALUES('old', 'COMPLETED', 'scripted', 'on')")
    db.start()
    assert db.run("old")["deny_actions"] == []
