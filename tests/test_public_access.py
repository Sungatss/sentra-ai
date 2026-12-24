from fastapi.testclient import TestClient

from backend.app.main import create_app
from backend.app.store import Store


def test_public_browser_isolation(tmp_path, monkeypatch):
    monkeypatch.setenv("SENTRA_PUBLIC", "1")
    owner = {"x-sentra-session": "presenter:" + "a" * 32}
    other = {"x-sentra-session": "presenter:" + "b" * 32}
    with TestClient(create_app(tmp_path / "db", tmp_path / "runs")) as client:
        assert client.get("/api/runs").status_code == 403
        scenario = client.get("/api/scenarios", headers=owner).json()[1]
        body = dict(scenario, mode="scripted")
        run = client.post("/api/runs", headers=owner, json=body).json()
        assert "owner" not in run
        rid = run["id"]
        aid = client.get("/api/approvals", headers=owner).json()[0]["id"]
        for path in ("runs", "audit", "approvals"):
            assert client.get("/api/" + path, headers=other).json() == []
        for path in ("runs/" + rid, f"runs/{rid}/events", "audit?run_id=" + rid):
            assert client.get("/api/" + path, headers=other).status_code == 404
        url = "/api/approvals/" + aid
        assert client.post(url, headers=other, json={"approve": True}).status_code == 404
        assert client.post("/api/runs", headers=owner, json=body).status_code == 202
        assert client.post("/api/runs", headers=owner, json=body).status_code == 429
        assert client.post(url, headers=owner, json={"approve": False}).status_code == 200
        assert client.get("/api/runs/" + rid, headers=owner).json()["status"] == "COMPLETED"


def test_public_provider_budget_survives_restart(tmp_path, monkeypatch):
    path = tmp_path / "db"
    store = Store(path)
    store.start()
    for minute in range(6):
        monkeypatch.setattr("backend.app.store.now", lambda: f"2026-12-24T00:0{minute}:01+00:00")
        assert all(store.reserve_attempt() for _ in range(8))
        assert not Store(path).reserve_attempt()
    monkeypatch.setattr("backend.app.store.now", lambda: "2026-12-24T00:07:01+00:00")
    assert not Store(path).reserve_attempt()
    monkeypatch.setattr("backend.app.store.now", lambda: "2026-12-25T00:00:01+00:00")
    assert Store(path).reserve_attempt()
