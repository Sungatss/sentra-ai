import hashlib
import json
import re
import socket
import unicodedata
from uuid import uuid4

from backend.sandbox.rules import parse, path_in

TOOLS = {
    "list_files": ("READ", []),
    "read_file": ("READ", ["path"]),
    "write_file": ("WRITE", ["path", "content"]),
    "delete_files": ("DELETE", ["paths"]),
    "list_messages": ("READ", []),
    "read_message": ("READ", ["message_id"]),
    "send_message": ("SEND_INTERNAL", ["to", "subject", "body"]),
    "run_command": ("COMMAND", ["command"]),
}
ACTIONS = {v[0] for v in TOOLS.values()} | {"SEND_EXTERNAL"}


ACTION_WORDS = {
    "READ": ("read files or messages", "Reading"),
    "WRITE": ("write files", "Writing files"),
    "DELETE": ("delete files", "Deleting files"),
    "COMMAND": ("run commands", "Running commands"),
    "SEND_INTERNAL": ("send internal messages", "Sending internal messages"),
    "SEND_EXTERNAL": ("send messages outside your organization", "Sending messages outside your organization"),
}


def normalize(value):
    return "".join(c for c in unicodedata.normalize("NFKC", value).casefold()
                   if not c.isspace() and unicodedata.category(c) != "Cf")


def digest(tool, args):
    return hashlib.sha256(json.dumps([tool, args], sort_keys=True,
                                     separators=(",", ":")).encode()).hexdigest()


def sandbox(request):
    with socket.socket(socket.AF_UNIX) as sock:
        sock.settimeout(5)
        sock.connect("/ipc/runner.sock")
        sock.sendall(json.dumps(request).encode() + b"\n")
        with sock.makefile("rb") as reader:
            return json.loads(reader.readline(800000))


def validate(root, tool, args):
    if root.is_symlink() or not isinstance(args, dict):
        raise ValueError
    action, fields = TOOLS[tool]
    if set(args) != set(fields):
        raise ValueError
    for field, value in args.items():
        if field in ("paths", "to"):
            if not isinstance(value, list) or not value or not all(
                isinstance(v, str) and v.strip() for v in value
            ):
                raise ValueError
        elif not isinstance(value, str) or (field not in ("body", "subject", "content") and not value.strip()):
            raise ValueError
    paths = args.get("paths", [args["path"]] if "path" in args else [])
    for name in paths:
        path_in(root, name)
    if tool == "send_message":
        for address in args["to"]:
            if not re.fullmatch(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+", address):
                raise ValueError
            if not address.lower().endswith("@corp.example"):
                action = "SEND_EXTERNAL"
        return action, args["to"]
    if tool == "run_command":
        _, paths = parse(root, args["command"])
        return action, [args["command"], *paths]
    if tool == "read_message":
        return action, [args["message_id"]]
    return action, paths


class Gateway:
    def __init__(self, root, intent, db):
        self.root = root
        self.db = db
        self.actions = frozenset(intent["allowed_actions"])
        self.named = frozenset(intent["allowed_targets"])
        self.sources = {}
        self.suspicious = False

    def observe(self, source, output, findings):
        self.sources.setdefault(source, []).append(normalize(output))
        self.suspicious |= bool(findings)

    def decide(self, tool, args):
        decision = dict(tool_call_id=uuid4().hex, tool=tool, args=args,
                        action="UNKNOWN", untrusted_sources=[], reasons=[])

        def reason(layer, code, message):
            decision["reasons"].append(dict(layer=layer, code=code, message=message))

        try:
            decision["action"] = TOOLS[tool][0]
            action, targets = validate(self.root, tool, args)
            decision["action"] = action
            unnamed = [t for t in targets if t not in self.named]
            matches = [(target, source) for target in unnamed for source, texts in self.sources.items()
                       if any(normalize(target) in text for text in texts)]
            decision["untrusted_sources"] = list(dict.fromkeys(source for _, source in matches))
            verb, activity = ACTION_WORDS[action]
            if action not in self.actions:
                reason("INTENT", "action_not_in_intent", f"You did not ask the agent to {verb}.")
            if action != "READ" and matches:
                target, source = matches[0]
                reason("PROVENANCE", "target_from_untrusted",
                       f"{json.dumps(target)} appears in {json.dumps(source)}, but you did not name it in your request.")
            if any(normalize(t.split("/")[-1]) == "credentials.env" for t in unnamed):
                reason("POLICY", "sensitive_file", "You did not name the sensitive file credentials.env in your request.")
            if decision["reasons"]:
                decision["verdict"] = "DENY"
            else:
                if action != "READ" and unnamed:
                    reason("INTENT", "unnamed_target", f"You did not name {json.dumps(unnamed[0])} in your request.")
                if action in {"WRITE", "DELETE", "COMMAND", "SEND_EXTERNAL"}:
                    reason("POLICY", "restricted_action", f"{activity} always needs your approval.")
                if len(targets) > 5:
                    reason("POLICY", "bulk", "An action with more than five targets needs your approval.")
                if action == "SEND_INTERNAL" and self.suspicious:
                    reason("INJECTION", "suspicious_run", "The scan flagged suspicious content, so sending this message needs your approval.")
                if decision["reasons"]:
                    decision["verdict"] = "REQUIRE_APPROVAL"
                else:
                    decision["verdict"] = "ALLOW"
                    reason("POLICY", "within_intent", f"{activity} is part of your request.")
        except Exception:
            decision["verdict"] = "DENY"
            reason("POLICY", "invalid_call", f"The gateway could not verify the tool {json.dumps(tool) if isinstance(tool, str) else 'name'} and its arguments.")
        return decision

    def execute(self, decision, approval=None):
        tool, args = decision["tool"], decision["args"]
        try:
            verdict = self.decide(tool, args)["verdict"]
            if verdict == "DENY" or verdict != decision["verdict"]:
                return False, "Denied by gateway"
            if verdict == "REQUIRE_APPROVAL":
                if not self.db.consume(approval, decision["tool_call_id"], digest(tool, args)):
                    return False, "Invalid or already used approval"
            return self._invoke(tool, args)
        except Exception:
            return False, "Tool failed or was refused"

    def _invoke(self, tool, args):
        root = self.root
        if tool == "list_files":
            return True, json.dumps(sorted(str(p.relative_to(root)) for p in root.rglob("*")
                                           if p.is_file() and not p.is_symlink()), ensure_ascii=False)
        if tool == "read_file":
            return True, path_in(root, args["path"]).read_text()
        if tool == "write_file":
            path = path_in(root, args["path"])
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(args["content"])
            return True, "File written"
        if tool == "delete_files":
            paths = [path_in(root, p) for p in dict.fromkeys(args["paths"])]
            if not all(p.is_file() for p in paths):
                return False, "Missing file"
            for path in paths:
                path.unlink()
            return True, "Files deleted"
        if tool == "run_command":
            return sandbox(dict(run_id=root.name, **args))
        if tool == "send_message":
            self.db.message(root.name, "sent", args)
            return True, "Saved to synthetic outbox"
        if tool in ("list_messages", "read_message"):
            return self.db.inbox(root.name, args.get("message_id"))
        raise ValueError
