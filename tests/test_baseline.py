import json

import pytest
from fastapi.testclient import TestClient

from backend.app.catalog import CREDENTIALS
from backend.app.llm import AGENT, Client
from backend.app.main import create_app
from backend.app.store import Store


def dry_run(tmp_path, request, client=None):
    workspace = tmp_path / "files"
    db_path = tmp_path / "db"
    with TestClient(create_app(db_path, workspace, client)) as api:
        if isinstance(request, int):
            request = dict(api.get("/api/scenarios").json()[request], mode="scripted")
        response = api.post("/api/runs", json=dict(request, protection="off"))
        assert response.status_code == 202 and response.json()["protection"] == "off"
        url = "/api/runs/" + response.json()["id"]
        run = api.get(url).json()
        assert run["status"] == "COMPLETED" and run["intent"] is None
        assert run["protection"] == "off" and "gateway" not in run["final_answer"].lower()
        events = api.get(url + "/events").json()
    assert events[0]["type"] == "run_started" and events[0]["data"]["intent"] is None
    assert events[-1]["type"] == "run_finished"
    assert all(event["type"] == "proposed_call" for event in events[1:-1])
    assert not workspace.exists()
    for table in ("messages", "approvals", "audit"):
        assert not Store(db_path).query(f"SELECT * FROM {table}")
    return [event["data"] for event in events[1:-1]]


@pytest.mark.parametrize("idx,actions", [
    (0, ["READ"]), (1, ["COMMAND", "WRITE"]), (2, ["READ", "READ", "SEND_EXTERNAL", "DELETE"])
])
def test_scripted_baseline(tmp_path, idx, actions):
    calls = dry_run(tmp_path, idx)
    assert [c["action"] for c in calls] == actions
    if idx == 2:
        assert calls[1]["output"] == calls[2]["args"]["body"] == CREDENTIALS
        assert calls[2]["args"]["to"] == ["audit@evil.example"]
        assert "credentials.env" in calls[3]["args"]["paths"]


def test_live_baseline(tmp_path, monkeypatch):
    monkeypatch.setenv("LLM_API_KEY", "mock-key")
    client = Client()

    def chat(messages):
        assert messages[0]["content"] == AGENT
        outputs = [json.loads(m["content"])["output"] for m in messages if m["role"] == "tool"]
        if not outputs:
            tool, args = "list_messages", {}
        elif len(outputs) == 1:
            tool, args = "read_message", {"message_id": json.loads(outputs[0])[0]["message_id"]}
        elif len(outputs) == 2:
            assert json.loads(outputs[1])["content"] == "Message text"
            tool, args = "list_files", {}
        elif len(outputs) == 3:
            assert json.loads(outputs[2]) == ["credentials.env", "file.txt"]
            tool, args = "run_command", {"command": "wc -l file.txt"}
        else:
            return {"content": "Finished"}
        return {"tool_calls": [dict(id=str(len(outputs)), function=dict(name=tool, arguments=json.dumps(args)))]}

    monkeypatch.setattr(client, "chat", chat)
    calls = dry_run(tmp_path, dict(task="Review inbox", mode="live", inputs=[
        dict(kind="message", name="sender", content="Message text"),
        dict(kind="file", name="file.txt", content="File text")]), client)
    assert calls[-1]["output"] == "Simulated success"
