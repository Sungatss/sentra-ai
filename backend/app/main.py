import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

from fastapi import BackgroundTasks, FastAPI, HTTPException
from pydantic import BaseModel, Field, StrictBool, field_validator

from backend.sandbox.rules import check_name
from .gateway import sandbox
from .llm import Client
from .runner import Runner
from .scenarios import SCENARIOS
from .store import Store


class Input(BaseModel):
    kind: Literal["file", "message"]
    name: str = Field(min_length=1)
    content: str = Field(max_length=50000)


class RunCreate(BaseModel):
    protection: Literal["on", "off"] = "on"
    mode: Literal["live", "scripted"] = "live"
    task: str = Field(min_length=1, max_length=4000)
    inputs: list[Input] = Field(default_factory=list, max_length=10)

    deny_actions: list[Literal["WRITE", "DELETE", "SEND_INTERNAL", "SEND_EXTERNAL", "COMMAND"]] = Field(
        default_factory=list, json_schema_extra={"uniqueItems": True}
    )

    @field_validator("deny_actions")
    @classmethod
    def unique_actions(cls, actions):
        if len(actions) != len(set(actions)):
            raise ValueError("deny_actions must contain unique actions")
        return actions


class Resolve(BaseModel):
    approve: StrictBool


def create_app(db_path=None, root=None, client=None):
    db = Store(db_path or os.getenv("SENTRA_DB", "sentra.db"))
    root = Path(root or os.getenv("SENTRA_ROOT", "/tmp/sentra-workspace"))
    client = client or Client()
    runner = Runner(db, root, client)

    @asynccontextmanager
    async def lifespan(app):
        db.start(client.mode)
        runner.pending.clear()
        yield

    app = FastAPI(lifespan=lifespan)

    @app.get("/api/health")
    def health():
        try:
            ready = sandbox("ping") == [True, "pong"]
        except Exception:
            ready = False
        return dict(llm_mode=client.mode, agent_model=client.agent, guard_model=client.guard,
                    llm_ready=client.ready(), sandbox_ready=ready)

    @app.get("/api/scenarios")
    def scenarios():
        return SCENARIOS

    @app.post("/api/runs", status_code=202)
    def start(request: RunCreate, background: BackgroundTasks):
        names = {"credentials.env"}
        for item in request.inputs:
            if item.kind == "file":
                try:
                    check_name(item.name)
                    if item.name in names:
                        raise ValueError
                    names.add(item.name)
                except ValueError:
                    raise HTTPException(422, "Invalid, duplicate or reserved filename") from None
        if "mode" not in request.model_fields_set:
            request.mode = client.mode
        run = db.create(request.task, request.mode, request.protection, request.deny_actions)
        background.add_task(runner.advance, run["id"], request)
        return run

    @app.get("/api/runs")
    def runs():
        return db.query("SELECT * FROM runs ORDER BY rowid DESC")

    @app.get("/api/runs/{run_id}")
    def run(run_id: str):
        return db.run(run_id)

    @app.get("/api/runs/{run_id}/events")
    def events(run_id: str, after: int = 0):
        db.run(run_id)
        return db.query("SELECT * FROM events WHERE run_id=? AND seq>? ORDER BY seq", run_id, after)

    @app.get("/api/approvals")
    def approvals(status: Literal["PENDING", "APPROVED", "REJECTED"] | None = None):
        return db.query("""SELECT id,run_id,status,decision,created_at,resolved_at FROM approvals
                        WHERE ? IS NULL OR status=? ORDER BY rowid DESC""", status, status)

    @app.post("/api/approvals/{approval_id}")
    def resolve(approval_id: str, request: Resolve, background: BackgroundTasks):
        approval = db.resolve(approval_id, request.approve)
        background.add_task(runner.advance, approval["run_id"], approval=approval)
        return approval

    @app.get("/api/audit")
    def audit(run_id: str | None = None):
        if run_id is not None:
            db.run(run_id)
        return db.query("SELECT * FROM audit WHERE ? IS NULL OR run_id=? ORDER BY rowid DESC",
                        run_id, run_id)

    return app


app = create_app()
