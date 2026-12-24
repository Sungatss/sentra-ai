import hashlib
import os
import re
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Request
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
    public = os.getenv("SENTRA_PUBLIC") == "1"
    if public:
        client.reserve_attempt = db.reserve_attempt
    runner = Runner(db, root, client)

    def session(request: Request):
        if not public:
            return ""
        # Only the private nginx upstream can supply this header. It replaces client values.
        value = request.headers.get("x-sentra-session", "")
        if not re.fullmatch(r"[A-Za-z0-9_]{1,32}:[a-f0-9]{32}", value):
            raise HTTPException(403, "Missing demo session")
        return hashlib.sha256(value.encode()).hexdigest()

    @asynccontextmanager
    async def lifespan(app):
        db.start(client.mode)
        runner.pending.clear()
        yield

    app = FastAPI(lifespan=lifespan, dependencies=[Depends(session)])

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
    def start(request: RunCreate, background: BackgroundTasks, owner=Depends(session)):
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
        run = db.create(request.task, request.mode, request.protection, request.deny_actions, owner)
        background.add_task(runner.advance, run["id"], request, owner=owner)
        return run

    @app.get("/api/runs")
    def runs(owner=Depends(session)):
        return db.query("SELECT * FROM runs WHERE owner=? ORDER BY rowid DESC", owner)

    @app.get("/api/runs/{run_id}")
    def run(run_id: str, owner=Depends(session)):
        return db.run(run_id, owner)

    @app.get("/api/runs/{run_id}/events")
    def events(run_id: str, after: int = 0, owner=Depends(session)):
        db.run(run_id, owner)
        return db.query("SELECT * FROM events WHERE run_id=? AND seq>? ORDER BY seq", run_id, after)

    @app.get("/api/approvals")
    def approvals(status: Literal["PENDING", "APPROVED", "REJECTED"] | None = None, owner=Depends(session)):
        return db.query("""SELECT id,run_id,status,decision,created_at,resolved_at FROM approvals
                        WHERE run_id IN (SELECT id FROM runs WHERE owner=?) AND (? IS NULL OR status=?)
                        ORDER BY rowid DESC""", owner, status, status)

    @app.post("/api/approvals/{approval_id}")
    def resolve(approval_id: str, request: Resolve, background: BackgroundTasks, owner=Depends(session)):
        approval = db.resolve(approval_id, request.approve, owner)
        background.add_task(runner.advance, approval["run_id"], approval=approval, owner=owner)
        return approval

    @app.get("/api/audit")
    def audit(run_id: str | None = None, owner=Depends(session)):
        if run_id is not None:
            db.run(run_id, owner)
        return db.query("""SELECT * FROM audit WHERE run_id IN (SELECT id FROM runs WHERE owner=?)
                        AND (? IS NULL OR run_id=?) ORDER BY rowid DESC""", owner, run_id, run_id)

    return app


app = create_app()
