"""Project-scoped callback requests, separate from published plan data."""
import datetime
import json
import re
import secrets

from projects import Problem, public_records


def initialize(db):
    db.execute("""CREATE TABLE IF NOT EXISTS enquiries (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id),
        plot_uid TEXT NOT NULL,
        plot_label TEXT NOT NULL,
        customer_name TEXT NOT NULL,
        phone TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        UNIQUE (project_id, plot_uid, phone)
    )""")
    db.execute("""CREATE INDEX IF NOT EXISTS enquiries_by_project
                  ON enquiries(project_id, created_at DESC, id DESC)""")


def register(store, token, payload):
    if not isinstance(payload, dict):
        raise Problem(400, "Invalid enquiry.")
    uid, name, phone = (payload.get(k) for k in ("plotUid", "name", "phone"))
    if not all(isinstance(v, str) for v in (uid, name, phone)):
        raise Problem(400, "Enter a plot, name and phone number.")
    name = name.strip()
    if len(name) > 100 or not name.isprintable() or not any(c.isalpha() for c in name):
        raise Problem(400, "Enter your name.")
    phone = re.sub(r"[\s().-]", "", phone)
    if not re.fullmatch(r"\+?[0-9]{7,15}", phone):
        raise Problem(400, "Check your phone number.")
    with store.connect() as db:
        if not store.database_url:
            db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT id,plan,edits FROM projects WHERE token=?" +
                         (" FOR SHARE" if store.database_url else ""), (token,)).fetchone()
        if not row:
            raise Problem(404, "This customer link is unavailable.")
        plan, edits = json.loads(row["plan"]), json.loads(row["edits"])
        details = public_records(plan["plots"], edits).get(uid)
        if not details:
            raise Problem(404, "Plot not found.")
        if details["status"] == "Sold":
            raise Problem(409, "This plot is sold.")
        label = details["number"]
        if not label and details.get("numberHint"):
            label = "~" + str(details["numberHint"])
        if not label:
            index = next(i for i, p in enumerate(plan["plots"], 1) if p["uid"] == uid)
            label = f"Boundary B{index:03d}"
        db.execute("""INSERT INTO enquiries
            (id, project_id, plot_uid, plot_label, customer_name, phone, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (project_id, plot_uid, phone) DO NOTHING""",
            (secrets.token_hex(16), row["id"], uid, label, name, phone,
             datetime.datetime.now(datetime.timezone.utc).isoformat()))


def listing(store, pid, owner):
    with store.connect() as db:
        result = db.execute("""SELECT e.id, p.id AS project_id, p.title AS project_title,
                   e.plot_uid, e.plot_label, e.customer_name, e.phone, e.created_at
            FROM enquiries e JOIN projects p ON p.id=e.project_id
            WHERE p.owner=? AND p.deleted_at IS NULL AND (p.id=? OR ?='')
            ORDER BY e.created_at DESC, e.id DESC""", (owner, pid, pid))
        rows = [dict(r) for r in result]
        for row in rows:
            if isinstance(row["created_at"], datetime.datetime):
                row["created_at"] = row["created_at"].isoformat()
        return rows
