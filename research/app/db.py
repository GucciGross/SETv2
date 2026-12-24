"""Private research checkpoints. Publication belongs to the API transaction."""
from __future__ import annotations

import os
from contextlib import contextmanager
from datetime import datetime, timezone

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

DATABASE_URL = os.environ.get("DATABASE_URL", "postgres://set:set@localhost:5432/set")
ACTIVE = ("planning", "researching", "synthesizing")


class ResearchCancelled(Exception):
    """The owner cancelled or another attempt superseded this worker."""


def fetch_run(run_id: str) -> dict | None:
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as c:
        return c.execute("SELECT * FROM research_runs WHERE id = %s", (run_id,)).fetchone()


@contextmanager
def claim(run_id: str, attempt: str):
    """Only a live connection owns this attempt. Process exit releases the lock."""
    with psycopg.connect(DATABASE_URL, autocommit=True, row_factory=dict_row) as session:
        locked = session.execute(
            "SELECT pg_try_advisory_lock(hashtextextended(%s,0)) AS ok", ("research:" + run_id,)
        ).fetchone()
        if not locked["ok"]:
            yield None
            return
        job = session.execute(
            """UPDATE research_runs r SET status='planning' FROM research_jobs j
               WHERE r.id=%s AND r.status='pending' AND j.run_id=r.id AND j.attempt=%s
               RETURNING r.question,r.style,r.outline,r.progress,j.seed_url,j.instructions,
                         j.page_limit,j.deadline,j.findings""", (run_id, attempt)
        ).fetchone()
        if job:
            job["sources"] = session.execute(
                """SELECT uri AS url,title,body AS markdown FROM research_captures
                   WHERE run_id=%s ORDER BY ordinal""", (run_id,)
            ).fetchall()
        yield job


def event(kind, message, **detail):
    item = {"t": datetime.now(timezone.utc).isoformat(), "type": kind, "message": message}
    if detail:
        item["detail"] = {k: v for k, v in detail.items() if v is not None}
    return Jsonb([item])


class Worker:
    def __init__(self, run_id: str, attempt: str):
        self.id = run_id
        self.attempt = attempt

    @contextmanager
    def write(self):
        # Serialize each short write against cancellation. Never hold this
        # row lock across a network request, model call or file operation.
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as c:
            row = c.execute(
                """SELECT r.status FROM research_runs r JOIN research_jobs j ON j.run_id=r.id
                   WHERE r.id=%s AND j.attempt=%s FOR UPDATE OF r""", (self.id, self.attempt)
            ).fetchone()
            if not row or row["status"] not in ACTIVE:
                raise ResearchCancelled()
            yield c

    def cancelled(self):
        with psycopg.connect(DATABASE_URL) as c:
            row = c.execute(
                """SELECT r.status FROM research_runs r JOIN research_jobs j ON j.run_id=r.id
                   WHERE r.id=%s AND j.attempt=%s""", (self.id, self.attempt)
            ).fetchone()
            return not row or row[0] not in ACTIVE

    def set_status(self, status):
        if status not in ACTIVE:
            raise ValueError("Use the terminal transition")
        with self.write() as c:
            c.execute("UPDATE research_runs SET status=%s WHERE id=%s", (status, self.id))

    def fail(self):
        with self.write() as c:
            c.execute(
                """UPDATE research_runs SET status='error',error=%s,finished_at=now(),log=log||%s
                   WHERE id=%s""",
                ("Research stopped. Check the worker and provider before resuming.",
                 event("error", "Research stopped before handoff."), self.id),
            )

    def log_event(self, kind, message, **detail):
        with self.write() as c:
            c.execute("UPDATE research_runs SET log=log||%s WHERE id=%s", (event(kind, message, **detail), self.id))

    def save_outline(self, outline, findings, rounds):
        with self.write() as c:
            c.execute(
                "UPDATE research_runs SET outline=%s,progress=progress||%s WHERE id=%s",
                (Jsonb(outline), Jsonb({"rounds": rounds}), self.id),
            )
            c.execute("UPDATE research_jobs SET findings=%s WHERE run_id=%s", (Jsonb(findings), self.id))

    def capture(self, url, title, markdown):
        with self.write() as c:
            row = c.execute(
                """INSERT INTO research_captures(run_id,ordinal,uri,title,body)
                   SELECT j.run_id,t.n+1,%s,%s,%s FROM research_jobs j
                   CROSS JOIN LATERAL (SELECT count(*) AS n FROM research_captures WHERE run_id=j.run_id) t
                   WHERE j.run_id=%s AND t.n<j.page_limit AND j.deadline>clock_timestamp()
                   ON CONFLICT DO NOTHING RETURNING ordinal""", (url, title, markdown, self.id)
            ).fetchone()
            if not row:
                return False
            c.execute(
                "UPDATE research_runs SET progress=progress||%s, log=log||%s WHERE id=%s",
                (Jsonb({"pages_visited": row["ordinal"]}),
                 event("fetch", "Captured " + title[:120], url=url, pages=row["ordinal"]), self.id),
            )
            return True

    def handoff(self, report, count):
        if not report.strip():
            raise ValueError("Empty research report")
        with self.write() as c:
            c.execute("UPDATE research_jobs SET draft=%s WHERE run_id=%s", (report, self.id))
            c.execute(
                "UPDATE research_runs SET status='synthesized', log=log||%s WHERE id=%s",
                (event("persist", f"Saved {count} sources for indexing."), self.id),
            )
