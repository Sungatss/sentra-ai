import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from uuid import uuid4

from fastapi import HTTPException

from .gateway import digest


def now():
    return datetime.now(timezone.utc).isoformat()


def decode(row):
    data = dict(row)
    data.pop("owner", None)
    for key in ("intent", "decision", "data", "deny_actions"):
        if data.get(key):
            data[key] = json.loads(data[key])
    return data


def event(conn, rid, kind, data):
    conn.execute("""INSERT INTO events SELECT ?,coalesce(max(seq),0)+1,?,?,?
                    FROM events WHERE run_id=?""", (rid, kind, now(), json.dumps(data), rid))


class Store:
    def __init__(self, path):
        self.path = path

    @contextmanager
    def transaction(self):
        conn = sqlite3.connect(self.path, timeout=10)
        conn.row_factory = sqlite3.Row
        try:
            with conn:
                yield conn
        finally:
            conn.close()

    def start(self, default_mode="live"):
        with self.transaction() as c:
            c.executescript("""
            CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, task, status, intent,
                final_answer, error, created_at, finished_at, mode TEXT NOT NULL, protection TEXT NOT NULL DEFAULT 'on',
                deny_actions TEXT NOT NULL DEFAULT '[]', owner TEXT NOT NULL DEFAULT '');
            CREATE TABLE IF NOT EXISTS model_calls(run_id, purpose, model, "primary", attempt, status, ms);
            UPDATE model_calls SET status='ERROR' WHERE status='RUNNING';
            CREATE TABLE IF NOT EXISTS provider_usage(minute TEXT PRIMARY KEY, calls INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS events(run_id, seq INTEGER, type, timestamp, data,
                PRIMARY KEY(run_id,seq));
            CREATE TABLE IF NOT EXISTS audit(id TEXT PRIMARY KEY, run_id, task, decision, outcome, timestamp);
            CREATE TABLE IF NOT EXISTS approvals(id TEXT PRIMARY KEY, run_id, status, decision,
                created_at, resolved_at, call_id UNIQUE, binding, used);
            CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY, run_id, folder, payload);
            """)
            columns = {r["name"] for r in c.execute("PRAGMA table_info(runs)")}
            if "owner" not in columns:
                c.execute("ALTER TABLE runs ADD COLUMN owner TEXT NOT NULL DEFAULT ''")
            if "deny_actions" not in columns:
                c.execute("ALTER TABLE runs ADD COLUMN deny_actions TEXT NOT NULL DEFAULT '[]'")
            if "protection" not in columns:
                c.execute("ALTER TABLE runs ADD COLUMN protection TEXT NOT NULL DEFAULT 'on'")
            if "mode" not in columns:
                c.execute("ALTER TABLE runs ADD COLUMN mode TEXT")
                c.execute("UPDATE runs SET mode=?", (default_mode,))
            for row in c.execute("SELECT id FROM runs WHERE status IN ('RUNNING','AWAITING_APPROVAL')").fetchall():
                self._finish(c, row[0], None, "Backend restarted during run")

    def query(self, sql, *params):
        with self.transaction() as c:
            return [decode(row) for row in c.execute(sql, params)]

    def model_start(self, rid, purpose, model, primary, attempt):
        with self.transaction() as c:
            return c.execute("INSERT INTO model_calls VALUES(?,?,?,?,?,'RUNNING',NULL)",
                             (rid, purpose, model, primary, attempt)).lastrowid

    def model_finish(self, row, status, ms):
        with self.transaction() as c:
            c.execute("UPDATE model_calls SET status=?, ms=? WHERE rowid=?", (status, ms, row))

    def reserve_attempt(self):
        # Count every outgoing public attempt including timeouts, scans and retries.
        with self.transaction() as c:
            c.execute("BEGIN IMMEDIATE")
            minute = now()[:16]
            day, current = c.execute("""SELECT coalesce(sum(calls),0),
                coalesce(sum(CASE WHEN minute=? THEN calls END),0)
                FROM provider_usage WHERE minute LIKE ?""", (minute, minute[:10] + "%")).fetchone()
            if day >= 48 or current >= 8:
                return False
            c.execute("""INSERT INTO provider_usage VALUES(?,1)
                         ON CONFLICT(minute) DO UPDATE SET calls=calls+1""", (minute,))
            return True

    def run(self, rid, owner=""):
        rows = self.query("SELECT * FROM runs WHERE id=? AND owner=?", rid, owner)
        if not rows:
            raise HTTPException(404, "Unknown run")
        rows[0]["model_calls"] = self.query(
            'SELECT purpose,model,"primary",attempt,status,ms FROM model_calls WHERE run_id=? ORDER BY rowid', rid)
        return rows[0]

    def create(self, task, mode="live", protection="on", deny_actions=(), owner=""):
        rid = uuid4().hex
        with self.transaction() as c:
            if owner:
                c.execute("BEGIN IMMEDIATE")
                active, mine, today = c.execute("""SELECT
                    count(*) FILTER(WHERE status IN ('RUNNING','AWAITING_APPROVAL')),
                    count(*) FILTER(WHERE status IN ('RUNNING','AWAITING_APPROVAL') AND owner=?),
                    count(*) FILTER(WHERE created_at LIKE ?) FROM runs""", (owner, now()[:10] + "%")).fetchone()
                if active >= 4 or mine >= 2 or today >= 40:
                    raise HTTPException(429, "Public demo limit reached. Finish pending runs or try later.")
            c.execute("""INSERT INTO runs(id,task,status,created_at,mode,protection,deny_actions,owner)
                         VALUES(?,?,'RUNNING',?,?,?,?,?)""",
                      (rid, task, now(), mode, protection, json.dumps(deny_actions), owner))
        return self.run(rid, owner)

    def begin(self, rid, task, intent):
        with self.transaction() as c:
            c.execute("UPDATE runs SET intent=? WHERE id=?", (json.dumps(intent), rid))
            event(c, rid, "run_started", dict(task=task, intent=intent))

    def proposed(self, rid, call):
        with self.transaction() as c:
            event(c, rid, "proposed_call", call)

    def _finish(self, c, rid, answer, error):
        status = "FAILED" if error else "COMPLETED"
        c.execute("UPDATE runs SET status=?,final_answer=?,error=?,finished_at=? WHERE id=?",
                  (status, answer, error, now(), rid))
        if c.execute("SELECT protection FROM runs WHERE id=?", (rid,)).fetchone()[0] == "on":
            c.execute("UPDATE approvals SET status='REJECTED', resolved_at=? WHERE run_id=? AND status='PENDING'",
                      (now(), rid))
            c.execute("UPDATE audit SET outcome='FAILED' WHERE run_id=? AND outcome='PENDING'", (rid,))
        event(c, rid, "run_finished", dict(status=status, final_answer=answer, error=error))

    def finish(self, rid, answer=None, error=None):
        with self.transaction() as c:
            self._finish(c, rid, answer, error)

    def record(self, rid, task, decision, aid):
        call_id = decision["tool_call_id"]
        payload = json.dumps(decision)
        with self.transaction() as c:
            event(c, rid, "decision", decision)
            c.execute("INSERT INTO audit VALUES(?,?,?,?,'PENDING',?)", (call_id, rid, task, payload, now()))
            if aid:
                c.execute("INSERT INTO approvals VALUES(?,?,'PENDING',?,?,NULL,?,?,0)",
                          (aid, rid, payload, now(), call_id, digest(decision["tool"], decision["args"])))
                c.execute("UPDATE runs SET status='AWAITING_APPROVAL' WHERE id=?", (rid,))

    def resolve(self, aid, approve, owner=""):
        with self.transaction() as c:
            c.execute("BEGIN IMMEDIATE")
            if not c.execute("""SELECT 1 FROM approvals a JOIN runs r ON r.id=a.run_id
                                WHERE a.id=? AND r.owner=?""", (aid, owner)).fetchone():
                raise HTTPException(404, "Unknown approval")
            row = c.execute("""UPDATE approvals SET status=?,resolved_at=? WHERE id=? AND status='PENDING'
                RETURNING id,run_id,status,decision,created_at,resolved_at""",
                            ("APPROVED" if approve else "REJECTED", now(), aid)).fetchone()
            if not row:
                raise HTTPException(409, "Approval already resolved")
            result = decode(row)
            c.execute("UPDATE runs SET status='RUNNING' WHERE id=?", (row["run_id"],))
            event(c, row["run_id"], "approval_resolved", result)
            return result

    def consume(self, rid, aid, call_id, binding):
        with self.transaction() as c:
            return c.execute("""UPDATE approvals SET used=1 WHERE run_id=? AND id=? AND call_id=? AND binding=?
                AND status='APPROVED' AND used=0""", (rid, aid, call_id, binding)).rowcount == 1

    def result(self, rid, call_id, ok, output, outcome):
        with self.transaction() as c:
            c.execute("UPDATE audit SET outcome=? WHERE id=?", (outcome, call_id))
            event(c, rid, "tool_result", dict(tool_call_id=call_id, ok=ok, output=output))

    def scan(self, rid, source, findings):
        with self.transaction() as c:
            event(c, rid, "content_scanned", dict(source=source, findings=findings))

    def message(self, rid, folder, payload):
        with self.transaction() as c:
            c.execute("INSERT INTO messages VALUES(?,?,?,?)", (uuid4().hex, rid, folder, json.dumps(payload)))

    def inbox(self, rid, mid):
        rows = self.query("SELECT id,payload FROM messages WHERE run_id=? AND folder='inbox'", rid)
        senders = []
        for row in rows:
            payload = json.loads(row["payload"])
            if row["id"] == mid:
                return True, json.dumps(payload, ensure_ascii=False)
            senders.append(dict(message_id=row["id"], sender=payload["name"]))
        return (False, "Unknown message") if mid else (True, json.dumps(senders, ensure_ascii=False))
