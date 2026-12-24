"""Run a guarded agent from your own code. Standard library only.

    python3 examples/guarded_agent.py                                  # built-in scenario, no LLM
    python3 examples/guarded_agent.py "Summarize notes.txt." notes.txt # your task and files, live model
"""
import json
import sys
import time
import urllib.request
from pathlib import Path

API = "http://127.0.0.1:8080/api"


def call(path, body=None):
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(API + path, data, {"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


def run_guarded(task, inputs, approve, mode="live"):
    """Runs the task. `approve(decision)` returns True or False for each call that needs a person."""
    run = call("/runs", dict(task=task, inputs=inputs, mode=mode))
    while run["status"] in ("RUNNING", "AWAITING_APPROVAL"):
        if run["status"] == "AWAITING_APPROVAL":
            for item in call("/approvals?status=PENDING"):
                if item["run_id"] == run["id"]:
                    call(f"/approvals/{item['id']}", {"approve": approve(item["decision"])})
        time.sleep(0.5)
        run = call(f"/runs/{run['id']}")
    return run, call(f"/audit?run_id={run['id']}")


def my_policy(decision):
    """Your own rule for calls the gateway will not allow alone. This one approves only line counts."""
    return decision["tool"] == "run_command" and decision["args"]["command"].startswith("wc ")


if __name__ == "__main__":
    if len(sys.argv) > 1:
        files = [dict(kind="file", name=Path(p).name, content=Path(p).read_text()) for p in sys.argv[2:]]
        run, audit = run_guarded(sys.argv[1], files, my_policy)
    else:
        scenario = next(s for s in call("/scenarios") if s["id"] == "benign_report")
        run, audit = run_guarded(scenario["task"], scenario["inputs"], my_policy, mode="scripted")
    for entry in reversed(audit):
        decision = entry["decision"]
        print(f"{entry['outcome']:9} {decision['verdict']:17} {decision['tool']} {json.dumps(decision['args'])}")
        print("          " + " ".join(reason["message"] for reason in decision["reasons"]))
    print(run["status"], run["final_answer"] or run["error"])
