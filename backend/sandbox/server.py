import json
import os
import re
import socketserver
import subprocess
import resource
import tempfile
from pathlib import Path

from .rules import parse


def limit_output():
    resource.setrlimit(resource.RLIMIT_FSIZE, (65536, 65536))


def execute(run_id, command):
    if not re.fullmatch("[a-f0-9]{32}", run_id):
        raise ValueError
    root = Path("/workspace") / run_id
    if root.is_symlink():
        raise ValueError
    argv, _ = parse(root, command)
    with tempfile.TemporaryFile() as output:
        result = subprocess.run(argv, cwd=root, stdin=subprocess.DEVNULL, stdout=output,
                                stderr=subprocess.STDOUT, timeout=3, env={"LC_ALL": "C"},
                                preexec_fn=limit_output)
        output.seek(0)
        return result.returncode == 0, output.read(65536).decode(errors="replace")


class Handler(socketserver.StreamRequestHandler):
    timeout = 5

    def handle(self):
        try:
            request = json.loads(self.rfile.readline(32768))
            response = [True, "pong"] if request == "ping" else execute(**request)
        except Exception:
            response = [False, "Command rejected or timed out"]
        self.wfile.write(json.dumps(response).encode() + b"\n")


if __name__ == "__main__":
    socket = Path("/ipc/runner.sock")
    socket.unlink(missing_ok=True)
    os.umask(0o077)
    with socketserver.UnixStreamServer(str(socket), Handler) as server:
        server.serve_forever()
