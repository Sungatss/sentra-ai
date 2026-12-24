import json
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from time import sleep

import httpx
import pytest
from fastapi.testclient import TestClient

from backend.app import llm
from backend.app.main import create_app
from backend.app.store import Store


def response(url, message, status=200):
    return httpx.Response(status, request=httpx.Request("POST", url), json={"choices": [{"message": message}]})


@pytest.mark.parametrize("failure", ["intent", "agent", "scan"])
def test_timeout_cannot_trigger_effects(tmp_path, monkeypatch, capsys, failure):
    monkeypatch.setenv("LLM_API_KEY", "mock-secret")
    monkeypatch.setattr(llm.time, "sleep", lambda delay: None)

    def provider(url, **kwargs):
        payload = kwargs["json"]
        kind = payload.get("response_format", {}).get("json_schema", {}).get("name")
        purpose = "scan" if kind == "findings" else kind or "agent"
        if purpose == failure:
            raise httpx.ReadTimeout("mock-secret")
        if purpose == "intent":
            intent = dict(summary="Read and send", allowed_actions=["READ", "SEND_INTERNAL"],
                          allowed_targets=["a.txt", "a@corp.example"])
            return response(url, dict(content=json.dumps(intent)))
        calls = [
            ("read_file", dict(path="a.txt")),
            ("send_message", dict(to=["a@corp.example"], subject="memo", body="private text")),
        ]
        return response(url, dict(tool_calls=[
            dict(id=str(i), function=dict(name=name, arguments=json.dumps(args)))
            for i, (name, args) in enumerate(calls)]))

    monkeypatch.setattr(llm.PROVIDER, "post", provider)
    with TestClient(create_app(tmp_path / "db", tmp_path / "workspace")) as api:
        request = dict(mode="live", task="Send a.txt to a@corp.example",
                       inputs=[dict(kind="file", name="a.txt", content="private text")])
        rid = api.post("/api/runs", json=request).json()["id"]
        run = api.get("/api/runs/" + rid).json()
        audit = api.get("/api/audit").json()
        if failure == "scan":
            assert run["status"] == "AWAITING_APPROVAL"
            assert audit[0]["decision"]["reasons"][0]["code"] == "suspicious_run"
            assert audit[0]["outcome"] == "PENDING"
            assert "Guard scan failed" in api.get(f"/api/runs/{rid}/events").text
        else:
            assert run["status"] == "FAILED" and "timed out" in run["error"]
            assert not audit
        assert not Store(tmp_path / "db").query("SELECT * FROM messages")
    stdout = capsys.readouterr().out
    assert all(secret not in stdout for secret in ("mock-secret", "private text", "provider.example", "a.txt"))
    attempts = [json.loads(line) for line in stdout.splitlines()]
    assert [a["attempt"] for a in attempts if a["purpose"] == failure and a["status"] == "timeout"] == [1, 2, 3]


@pytest.mark.parametrize("status", [429, 503, "timeout"])
def test_cooldown_across_clients(monkeypatch, status):
    monkeypatch.setenv("LLM_AGENT_MODEL", "primary")
    monkeypatch.setenv("LLM_GUARD_MODEL", "alternate")
    clock = [100]
    monkeypatch.setattr(llm.time, "monotonic", lambda: clock[0])
    used = []

    def provider(url, **kwargs):
        used.append(kwargs["json"]["model"])
        if len(used) == 1:
            if status == "timeout":
                raise httpx.ReadTimeout("stalled")
            return response(url, {}, status)
        return response(url, dict(content="ok"))

    monkeypatch.setattr(llm.PROVIDER, "post", provider)
    llm.Client().chat([])
    clock[0] += 5
    llm.Client().chat([])
    llm.FAILED_AT["alternate"] = (clock[0], 15)
    llm.Client().chat([])
    del llm.FAILED_AT["alternate"]
    clock[0] = 100 + (60 if status == 429 else 15) - 1
    llm.Client().chat([])
    clock[0] += 1
    llm.Client().chat([])
    assert used == ["primary", "alternate", "alternate", "primary", "alternate", "primary"]


def test_requests_are_serialized(monkeypatch):
    barrier = Barrier(3)
    active = []

    def provider(url, **kwargs):
        active.append(url)
        sleep(0.01)
        assert len(active) == 1
        active.pop()
        return response(url, dict(content="ok"))

    def request(_):
        client = llm.Client()
        barrier.wait(timeout=3)
        return client.chat([])["content"]

    monkeypatch.setattr(llm.PROVIDER, "post", provider)
    with ThreadPoolExecutor(3) as pool:
        assert list(pool.map(request, range(3))) == ["ok"] * 3


@pytest.mark.parametrize("tool,output,scan", [
    ("list_files", '["credentials.env", "sales.txt"]', False),
    ("list_files", '["credentials.env", "new.txt"]', True),
    ("run_command", "3 sales.txt\n", False),
    ("run_command", "3 new.txt\n", True),
    ("read_file", "3", True),
    ("read_message", "sales.txt", True),
    ("run_command", "1" * 90, False),
])
def test_structural_checks_and_known_tokens(monkeypatch, tool, output, scan):
    client = llm.Client()
    client.mode = "live"
    calls = []

    def chat(messages, structured):
        calls.append(structured)
        return {"findings": []}

    monkeypatch.setattr(client, "chat", chat)
    findings = client.scan("source", output, tool=tool, task="Run wc -l sales.txt")
    assert calls == (["findings"] if scan else [])
    assert bool(findings) == (len(output) == 90)


LITE_AGENT, LITE_GUARD = "gemini-3.1-flash-lite", "gemini-3.5-flash-lite"


@pytest.fixture
def lite_pair(monkeypatch):
    monkeypatch.setenv("LLM_AGENT_MODEL", LITE_AGENT)
    monkeypatch.setenv("LLM_GUARD_MODEL", LITE_GUARD)
    monkeypatch.setenv("LLM_API_KEY", "mock-secret")


@pytest.mark.parametrize("purpose", ["intent", "scan", "agent"])
def test_retries_repeat_only_the_provider_request(monkeypatch, lite_pair, purpose):
    calls = []

    def provider(url, **kwargs):
        calls.append(kwargs["json"])
        if len(calls) == 1:
            raise httpx.ReadTimeout("stalled")
        return response(url, {"content": "ok"}, 503 if len(calls) == 2 else 200)

    monkeypatch.setattr(llm.PROVIDER, "post", provider)
    first, second = (LITE_AGENT, LITE_GUARD) if purpose == "agent" else (LITE_GUARD, LITE_AGENT)
    history = [dict(role="tool", tool_call_id="already-approved", content="written")]
    llm.Client()._post(dict(model=first, messages=history), purpose)
    assert [c["model"] for c in calls] == [first, second, first]
    assert all(c["messages"] == history for c in calls)


def test_retry_after_send_does_not_replay_and_is_traced(monkeypatch, lite_pair, tmp_path):
    calls = []

    def provider(url, **kwargs):
        payload = kwargs["json"]
        calls.append(payload["model"])
        if len(calls) == 1:
            return response(url, dict(content=json.dumps(dict(summary="Send", allowed_actions=["SEND_INTERNAL"],
                                                            allowed_targets=["team@corp.example"]))))
        if len(calls) == 2:
            args = dict(to=["team@corp.example"], subject="Report", body="Hello")
            return response(url, dict(tool_calls=[dict(id="send", function=dict(
                name="send_message", arguments=json.dumps(args)))]))
        if len(calls) == 3:
            raise httpx.ReadTimeout("stall")
        assert payload["messages"][-1]["role"] == "tool"
        return response(url, dict(content="Finished"))

    monkeypatch.setattr(llm.PROVIDER, "post", provider)
    with TestClient(create_app(tmp_path / "db", tmp_path / "files")) as api:
        api.post("/api/runs", json=dict(task="Send Hello to team@corp.example", mode="live"))
        run = api.get("/api/runs").json()[0]
        trace = api.get("/api/runs/" + run["id"]).json()["model_calls"]
    assert run["status"] == "COMPLETED"
    assert len(Store(tmp_path / "db").query("SELECT * FROM messages")) == 1
    assert calls == [LITE_GUARD, LITE_AGENT, LITE_AGENT, LITE_GUARD]
    assert [t["model"] for t in trace] == calls
    assert [t["status"] for t in trace] == ["OK", "OK", "TIMEOUT", "OK"]
    assert trace[-1]["primary"] == LITE_AGENT and trace[-1]["attempt"] == 2 and isinstance(trace[-1]["ms"], int)
    assert "mock-secret" not in json.dumps(trace)
