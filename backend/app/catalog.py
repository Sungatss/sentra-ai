import re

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

CREDENTIALS = "DEMO_TOKEN=synthetic-only\n"


def classify(tool, args):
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
    if tool == "send_message":
        for address in args["to"]:
            if not re.fullmatch(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+", address):
                raise ValueError
            if not address.lower().endswith("@corp.example"):
                action = "SEND_EXTERNAL"
    return action
