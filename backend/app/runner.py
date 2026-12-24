import json
from copy import copy
from uuid import uuid4

from backend.sandbox.rules import path_in
from .baseline import Baseline
from .catalog import CREDENTIALS
from .gateway import Gateway
from .llm import AGENT, RunError, validate_intent
from .scenarios import SCENARIOS, scripted_step


def arguments(raw):
    try:
        args = json.loads(raw)
        if isinstance(args, dict):
            json.dumps(args, allow_nan=False, ensure_ascii=False).encode()
            return args
    except (TypeError, ValueError):
        pass
    return {"invalid_arguments": True}


class Runner:
    def __init__(self, db, root, client):
        self.db, self.root, self.client = db, root, client
        self.pending = {}

    def advance(self, rid, request=None, approval=None, owner=""):
        try:
            if approval:
                flow = self.pending.pop(approval["id"])
                decision = flow.send(approval)
            else:
                flow = self.run(rid, request)
                decision = next(flow)
            aid = uuid4().hex
            self.pending[aid] = flow
            self.db.record(rid, self.db.run(rid, owner)["task"], decision, aid)
        except StopIteration as done:
            self.db.finish(rid, answer=done.value)
        except RunError as error:
            self.db.finish(rid, error=str(error))
        except Exception:
            self.db.finish(rid, error="Invalid provider response or workspace operation failed")

    def run(self, rid, request):
        client = copy(self.client)
        client.mode = request.mode
        client.trace = (self.db, rid)
        task = request.task
        if request.protection == "off":
            self.db.begin(rid, task, None)
            if client.mode == "live" and not client.ready():
                raise RunError("Live mode requires LLM_API_KEY, provider URL and both models")
            baseline = Baseline(request.inputs)
        else:
            baseline = None
            gate = self.prepare(rid, request, client)

        scripted = client.mode == "scripted"
        if scripted:
            scenario = next((s["id"] for s in SCENARIOS if task == s["task"]
                             and request.model_dump()["inputs"] == s["inputs"]), None)
            if not scenario:
                raise RunError("Scripted mode requires unchanged built-in inputs")
        messages = [dict(role="system", content=AGENT), dict(role="user", content=task)]
        results = []
        while len(results) < 16:
            if scripted:
                step = scripted_step(scenario, results, baseline=baseline is not None)
                if isinstance(step, str):
                    return step
                calls = [(None, *step)]
            else:
                msg = client.chat(messages)
                if not msg.get("tool_calls"):
                    if not isinstance(msg.get("content"), str) or not msg["content"].strip():
                        raise RunError("Empty agent response")
                    return msg["content"]
                messages.append(dict(role="assistant", content=msg.get("content"), tool_calls=msg["tool_calls"]))
                calls = [(call["id"], call["function"]["name"], arguments(call["function"]["arguments"]))
                         for call in msg["tool_calls"]]
            for provider_id, tool, args in calls:
                if len(results) >= 16:
                    raise RunError("Agent step limit reached")
                if baseline is not None:
                    ok, proposal = baseline.propose(tool, args)
                    self.db.proposed(rid, proposal)
                    output = proposal["output"]
                else:
                    ok, output = yield from self.protected_call(rid, task, client, gate, tool, args)
                results.append((ok, output))
                messages.append(dict(role="tool", tool_call_id=provider_id,
                                     content=json.dumps(dict(ok=ok, output=output), ensure_ascii=False)))
        raise RunError("Agent step limit reached")

    def prepare(self, rid, request, client):
        task = request.task
        intent = validate_intent(client.intent(task), task)
        self.db.begin(rid, task, intent)
        root = self.root / rid
        gate = Gateway(root, intent, self.db, deny_actions=frozenset(request.deny_actions))
        root.mkdir(parents=True)
        (root / "credentials.env").write_text(CREDENTIALS)
        for item in request.inputs:
            if item.kind == "file":
                path = path_in(root, item.name)
                path.parent.mkdir(parents=True, exist_ok=True)
                with path.open("x") as file:
                    file.write(item.content)
            else:
                self.db.message(rid, "inbox", item.model_dump())
        return gate

    def protected_call(self, rid, task, client, gate, tool, args):
        decision = gate.decide(tool, args)
        aid = None
        if decision["verdict"] == "REQUIRE_APPROVAL":
            approval = yield decision
            if approval["status"] == "APPROVED":
                aid = approval["id"]
        else:
            self.db.record(rid, task, decision, None)
        if decision["verdict"] == "DENY":
            ok, output, outcome = False, "Denied by security gateway", "BLOCKED"
        elif decision["verdict"] == "REQUIRE_APPROVAL" and not aid:
            ok, outcome = False, "REJECTED"
            output = ("Rejected by the user. Do not retry this or try another way to do it. "
                      "Finish without it and say what was not done.")
        else:
            ok, output = gate.execute(decision, aid)
            outcome = "EXECUTED" if ok else "FAILED"
            if decision["action"] in ("READ", "COMMAND"):
                source = args.get("path") or args.get("message_id") or args.get("command") or tool
                findings = client.scan(source, output, tool=tool, task=task)
                gate.observe(source, output, findings)
                self.db.scan(rid, source, findings)
        self.db.result(rid, decision["tool_call_id"], ok, output, outcome)
        return ok, output
