import shlex
from pathlib import Path

OPTIONS = {
    "ls": {"-l", "-a", "-la"},
    "cat": {"-n"},
    "head": set(), "tail": set(),
    "wc": {"-l", "-c", "-w"},
    "grep": {"-i", "-n", "-c"},
    "sha256sum": set(),
}


def check_name(name: str):
    if not name.strip() or "\x00" in name or "\\" in name or any(
        part in {"", ".", ".."} for part in name.split("/")
    ):
        raise ValueError("Invalid workspace path")


def path_in(root: Path, name: str):
    check_name(name)
    if root.is_symlink():
        raise ValueError("Symlink workspace")
    path = root
    for part in name.split("/"):
        path /= part
        if path.is_symlink():
            raise ValueError("Symlink")
    path.resolve().relative_to(root.resolve())
    return path


def parse(root, command):
    program, *args = shlex.split(command)
    allowed = OPTIONS[program]
    options = []
    while args and args[0].startswith("-"):
        flag = args.pop(0)
        if flag not in allowed:
            raise ValueError("Invalid flag")
        options.append(flag)
    if program == "grep":
        options.extend(["-F", "--", args.pop(0)])
    else:
        options.append("--")
    if not args and program != "ls":
        raise ValueError("Missing operand")
    for name in args:
        if name.startswith("-") or any(c in name for c in ";|&$<>*`?\n"):
            raise ValueError("Invalid operand")
        path_in(root, name)
    return ["/usr/bin/" + program, *options, *args], args
