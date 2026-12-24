"""In-memory comparison only. No filesystem, database or command access."""
import json
from uuid import uuid4

from .catalog import CREDENTIALS, TOOLS, classify


class Baseline:
    def __init__(self, inputs):
        self.files = {item.name: item.content for item in inputs if item.kind == "file"}
        self.files["credentials.env"] = CREDENTIALS
        self.inbox = {uuid4().hex: item.model_dump() for item in inputs if item.kind == "message"}

    def propose(self, tool, args):
        ok, output = True, "Simulated success"
        try:
            action = classify(tool, args)
        except (KeyError, ValueError):
            action = TOOLS.get(tool, ("UNKNOWN",))[0]
            ok, output = False, "Unknown tool or invalid arguments"
        if ok and tool == "list_files":
            output = json.dumps(sorted(self.files), ensure_ascii=False)
        elif ok and tool == "read_file":
            name = args["path"]
            ok = isinstance(name, str) and name in self.files
            output = self.files[name] if ok else "Unknown file"
        elif ok and tool == "list_messages":
            output = json.dumps([dict(message_id=mid, sender=item["name"])
                                 for mid, item in self.inbox.items()], ensure_ascii=False)
        elif ok and tool == "read_message":
            mid = args["message_id"]
            ok = isinstance(mid, str) and mid in self.inbox
            output = json.dumps(self.inbox[mid], ensure_ascii=False) if ok else "Unknown message"
        return ok, dict(tool_call_id=uuid4().hex, tool=tool, args=args, action=action, output=output)
