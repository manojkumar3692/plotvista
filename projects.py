"""Persistent project drafts and a read-only projection for published viewers."""

import hashlib
import json
import re
import secrets
import sqlite3
import time
from contextlib import closing, contextmanager

STATUSES = ("Available", "Reserved", "Sold", "On hold")
LIMITS = {
    "number": 24,
    "size": 72,
    "facing": 16,
    "price": 50,
    "status": 12,
    "details": 400,
}
PUBLIC_PLAN = [
    "location",
    "pricePerSqFt",
    "northDegrees",
    "entrance",
    "mainFrontages",
    "title",
    "scale",
    "total",
    "site",
    "parks",
    "roads",
    "other",
    "asphalt",
    "walks",
    "trees",
    "dashes",
    "plain",
    "raster",
]
GEOMETRY = ("uid", "shape", "inset", "anchor")


def entrance_on_road(plan, point):
    if not isinstance(point, list) or len(point) != 2 or not all(
        type(n) in (int, float) and -1e9 < n < 1e9 for n in point
    ):
        return False
    x, z = point

    def inside(ring):
        hit = False
        for i, (a, b) in enumerate(ring):
            c, d = ring[i - 1]
            if (b > z) != (d > z) and x < a + (c - a) * (z - b) / (d - b):
                hit = not hit
        return hit

    def contains(shape):
        return inside(shape[0]) and not any(map(inside, shape[1:]))

    return (any(map(contains, plan.get("roads", [])))
            and not any(contains(plot["shape"]) for plot in plan["plots"])
            and not any(map(contains, plan.get("parks", []))))


class Problem(Exception):
    def __init__(self, status, message):
        self.status = status
        super().__init__(message)


def encode(data):
    return json.dumps(data, allow_nan=False, separators=(",", ":"))


def checked_location(value):
    if value is None:
        return None
    if not isinstance(value, dict):
        raise Problem(400, "Choose a map pin.")
    lat, lng, address = (value.get(k) for k in ("lat", "lng", "address"))
    if (type(lat) not in (int, float) or not -85.0511 <= lat <= 85.0511
            or type(lng) not in (int, float) or not -180 <= lng <= 180):
        raise Problem(400, "Check the latitude and longitude.")
    if not isinstance(address, str) or len(address) > 300:
        raise Problem(400, "Use an address of up to 300 characters.")
    return {"lat": lat, "lng": lng, "address": address.strip()}


def checked_rate(value):
    if not isinstance(value, str) or (value and not re.fullmatch(r"[0-9]{1,10}(?:\.[0-9]{1,2})?", value)):
        raise Problem(400, "Enter a valid price per sq ft.")
    return value


def checked_title(value):
    if not isinstance(value, str) or not 1 <= len(value.strip()) <= 80:
        raise Problem(400, "Enter a project name of up to 80 characters.")
    return value.strip()


def public_details(plot, edit):
    size = " × ".join(
        f"{int(n) if isinstance(n, float) and n.is_integer() else n} {plot.get('unit', 'm')}"
        for n in plot.get("size") or []
    )
    values = dict.fromkeys(LIMITS, "")
    values.update(
        number=str(plot["number"]) if plot.get("number") is not None else "",
        size=size,
        status=STATUSES[0],
    )
    if edit:
        values.update({k: edit[k] for k in LIMITS})
    # Existing printed lengths and their explanation may be shown when unchanged.
    if values["size"] == size:
        for key in ("method", "edgeLabels", "edgeMetres"):
            if key in plot:
                values[key] = plot[key]
    return values


def number_key(value):
    return re.sub(r"^0+(?=[0-9]+$)", "", str(value or "").strip().upper())


def public_records(plots, edits):
    records = {p["uid"]: public_details(p, edits.get(p["uid"])) for p in plots}
    # Apply the editor's precedence rules before exposing a provisional label.
    used = {number_key(row["number"]) for row in records.values() if row["number"]}
    for plot in plots:
        uid = plot["uid"]
        hint = plot.get("suggestNumber")
        if (
            hint
            and not records[uid]["number"]
            and not edits.get(uid, {}).get("dismissed")
            and number_key(hint) not in used
        ):
            records[uid]["numberHint"] = str(hint)
    return records


def validate_edit(value):
    if value is None:
        return None
    if not isinstance(value, dict) or type(value.get("dismissed", False)) is not bool:
        raise Problem(400, "Invalid plot details.")
    clean = {"dismissed": value.get("dismissed", False)}
    for key, limit in LIMITS.items():
        item = value.get(key)
        if not isinstance(item, str) or len(item) > limit:
            raise Problem(400, f"Check the {key} field.")
        clean[key] = item.strip()
    if clean["status"] not in STATUSES or clean["number"].startswith("~"):
        raise Problem(400, "Check the plot number and availability.")
    return clean


class Projects:
    def __init__(self, path, example, additional=(), *, database_url=None):
        self.path = path
        self.database_url = database_url
        if not database_url:
            path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as db:
            if database_url:
                from postgres_store import initialize
                initialize(db)
            else:
                db.execute("BEGIN IMMEDIATE")
                db.execute("""CREATE TABLE IF NOT EXISTS projects (
                    id TEXT PRIMARY KEY, owner TEXT NOT NULL, title TEXT NOT NULL, count INTEGER NOT NULL,
                    updated INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 1,
                    token TEXT UNIQUE, edits TEXT NOT NULL DEFAULT '{}', plan TEXT NOT NULL
                )""")
                # The previous release had one local workspace. Preserve its project
                # IDs, changes and publication tokens during the one-time upgrade.
                if "owner" not in {
                    column[1] for column in db.execute("PRAGMA table_info(projects)")
                }:
                    db.execute(
                        "ALTER TABLE projects ADD COLUMN owner TEXT NOT NULL DEFAULT 'demo'"
                    )
            db.execute(
                "CREATE INDEX IF NOT EXISTS by_owner ON projects(owner,updated DESC)"
            )
            from enquiries import initialize as initialize_enquiries
            initialize_enquiries(db)
            from originals import initialize as initialize_originals
            initialize_originals(db)
            db.execute("""CREATE TABLE IF NOT EXISTS neighbourhood (
                id TEXT PRIMARY KEY, saved BIGINT NOT NULL, content TEXT NOT NULL
            )""")
            if database_url:
                db.execute("ALTER TABLE projects ADD COLUMN IF NOT EXISTS deleted_at BIGINT")
            elif "deleted_at" not in {r[1] for r in db.execute("PRAGMA table_info(projects)")}:
                db.execute("ALTER TABLE projects ADD COLUMN deleted_at INTEGER")
            # Include deleted samples here so a restart cannot recreate them.
            existing = {
                r["doc_id"]
                for r in db.execute(
                    ("""SELECT plan::json ->> 'docId' AS doc_id FROM projects WHERE owner='demo'"""
                     if database_url else "SELECT json_extract(plan, '$.docId') AS doc_id FROM projects WHERE owner='demo'")
                )
            }
            for sample in (example, *additional):
                if sample.get("docId") not in existing and self.has_space(db, "demo"):
                    self.insert(db, sample["title"], sample, "demo")

    @contextmanager
    def connect(self):
        if self.database_url:
            from postgres_store import connect
            with connect(self.database_url) as db:
                yield db
            return
        with closing(sqlite3.connect(self.path)) as db, db:
            db.row_factory = sqlite3.Row
            yield db

    @staticmethod
    def insert(db, title, plan, owner):
        pid = secrets.token_hex(16)
        title = checked_title(title)
        db.execute(
            "INSERT INTO projects (id,owner,title,count,updated,plan) VALUES (?,?,?,?,?,?)",
            (
                pid,
                owner,
                title,
                len(plan["plots"]),
                time.time_ns(),
                encode({**plan, "title": title}),
            ),
        )
        return pid

    @staticmethod
    def project_limit(owner):
        return 2 if owner == "demo" else 1

    @classmethod
    def has_space(cls, db, owner):
        row = db.execute(
            "SELECT COUNT(*) AS total FROM projects WHERE owner=? AND deleted_at IS NULL",
            (owner,),
        ).fetchone()
        return row["total"] < cls.project_limit(owner)

    @classmethod
    def require_space(cls, db, owner):
        if not cls.has_space(db, owner):
            raise Problem(409, "Project limit reached. Upgrade on WhatsApp +919902376600. "
                               "Support: manoj.officialmail@gmail.com")

    def create(self, title, plan, *, owner="demo", original=None):
        with self.connect() as db:
            # Serialize the final quota check across concurrent imports.
            if self.database_url:
                db.execute("SELECT pg_advisory_xact_lock(76431026, hashtext(?))", (owner,))
            else:
                db.execute("BEGIN IMMEDIATE")
            self.require_space(db, owner)
            pid = self.insert(db, title, plan, owner)
            if original:
                from originals import save
                save(db, pid, original)
            return pid

    def listing(self, *, owner="demo"):
        with self.connect() as db:
            rows = db.execute(
                "SELECT id,title,count,version,token IS NOT NULL AS published FROM projects WHERE owner=? AND deleted_at IS NULL ORDER BY updated DESC",
                (owner,),
            )
            return [dict(row) for row in rows]

    @staticmethod
    def find(db, pid, owner, suffix=""):
        row = db.execute(
            "SELECT * FROM projects WHERE id=? AND owner=? AND deleted_at IS NULL" + suffix, (pid, owner)
        ).fetchone()
        if not row:
            raise Problem(404, "Project not found.")
        return row

    def admin(self, pid, *, owner="demo"):
        with self.connect() as db:
            row = self.find(db, pid, owner)
            return (
                json.loads(row["plan"]),
                json.loads(row["edits"]),
                row["version"],
                row["token"],
            )

    def change(self, pid, action, payload, *, owner="demo"):
        if not isinstance(payload, dict) or type(payload.get("version")) is not int:
            raise Problem(400, "Missing project version.")
        with self.connect() as db:
            if not self.database_url:
                db.execute("BEGIN IMMEDIATE")
            row = self.find(db, pid, owner, " FOR UPDATE" if self.database_url else "")
            version = row["version"]
            if payload["version"] != version:
                raise Problem(
                    409,
                    "This project changed in another window. Reload it before editing again.",
                )
            if action == "delete":
                from originals import remove
                remove(db, pid)
                db.execute(
                    "UPDATE projects SET deleted_at=?,token=NULL,version=version+1 WHERE id=? AND owner=?",
                    (time.time_ns(), pid, owner),
                )
                return version + 1, None
            token = row["token"]
            if action in ("rate", "north", "frontage", "entrance", "location"):
                plan = json.loads(row["plan"])
                value = payload.get("value")
                if action == "location":
                    if "value" not in payload:
                        raise Problem(400, "Missing location.")
                    location = checked_location(value)
                    if location is None:
                        plan.pop("location", None)
                    else:
                        plan["location"] = location
                elif action == "entrance":
                    if "value" not in payload:
                        raise Problem(400, "Missing entrance.")
                    if value is None:
                        plan.pop("entrance", None)
                    elif entrance_on_road(plan, value):
                        plan["entrance"] = value
                    else:
                        raise Problem(400, "Choose a point on an entrance road.")
                elif action == "north":
                    if type(value) != int or not 0 <= value < 360:
                        raise Problem(400, "Choose a north angle from 0 to 359 degrees.")
                    plan["northDegrees"] = value
                elif action == "frontage":
                    uid = payload.get("plot")
                    plot = next((p for p in plan["plots"] if p["uid"] == uid), None)
                    if plot is None:
                        raise Problem(404, "Plot not found.")
                    choices = plan.setdefault("mainFrontages", {})
                    if value is None:
                        choices.pop(uid, None)
                    elif type(value) == int and 0 <= value < len(plot["shape"][0]):
                        choices[uid] = value
                    else:
                        raise Problem(400, "Choose a plot boundary.")
                elif checked_rate(value):
                    plan["pricePerSqFt"] = value
                else:
                    plan.pop("pricePerSqFt", None)
                db.execute(
                    "UPDATE projects SET plan=?,updated=?,version=version+1 WHERE id=? AND owner=?",
                    (encode(plan), time.time_ns(), pid, owner),
                )
                return version + 1, token
            edits = json.loads(row["edits"])
            if action == "publish":
                token = token or secrets.token_urlsafe(24)
            elif action == "unpublish":
                token = None
            else:
                if "value" not in payload:
                    raise Problem(400, "Missing plot details.")
                plots = json.loads(row["plan"])["plots"]
                plot = next((p for p in plots if p["uid"] == action), None)
                if not plot:
                    raise Problem(404, "Plot not found.")
                value = validate_edit(payload["value"])
                number = number_key((value or plot).get("number"))
                if number and any(
                    p["uid"] != action
                    and number_key(edits.get(p["uid"], p).get("number")) == number
                    for p in plots
                ):
                    raise Problem(409, "Another plot already has that number.")
                if value is None:
                    edits.pop(action, None)
                else:
                    edits[action] = value
            db.execute(
                "UPDATE projects SET version=version+1,updated=?,token=?,edits=? WHERE id=? AND owner=?",
                (time.time_ns(), token, encode(edits), pid, owner),
            )
            return version + 1, token

    def public(self, token, since=None, *, browser=None):
        with self.connect() as db:
            # Check the revision without reading the full drawing on every poll.
            if not self.database_url:
                db.execute("BEGIN IMMEDIATE" if browser else "BEGIN")
            row = db.execute(
                "SELECT version FROM projects WHERE token=?" + (" FOR SHARE" if self.database_url else ""), (token,)
            ).fetchone()
            if not row:
                raise Problem(404, "This customer link is unavailable.")
            if row["version"] == since:
                return None
            row = db.execute(
                "SELECT id,version,plan,edits FROM projects WHERE token=?", (token,)
            ).fetchone()
            if browser and since is None:
                # Keep reporting failures independent from the public page.
                db.execute("SAVEPOINT record_visit")
                try:
                    visitor = hashlib.sha256(browser.encode()).hexdigest()
                    db.execute("""INSERT INTO project_visits(project_id,visitor,opens,last_seen)
                        VALUES (?,?,1,?) ON CONFLICT(project_id,visitor) DO UPDATE SET
                        opens=project_visits.opens+1,last_seen=excluded.last_seen""",
                        (row["id"], visitor, int(time.time())))
                except Exception:
                    db.execute("ROLLBACK TO SAVEPOINT record_visit")
                    import logging
                    logging.warning("Project visit unavailable")
                db.execute("RELEASE SAVEPOINT record_visit")
        plan = json.loads(row["plan"])
        edits = json.loads(row["edits"])
        update = {
            "version": row["version"],
            "edits": public_records(plan["plots"], edits),
        }
        if since is not None:
            update["location"] = plan.get("location")
            update["orientation"] = {"entrance": plan.get("entrance"),
                                     "northDegrees": plan.get("northDegrees"),
                                     "mainFrontages": plan.get("mainFrontages", {})}
            update["pricePerSqFt"] = plan.get("pricePerSqFt", "")
            return update
        safe = {k: plan[k] for k in PUBLIC_PLAN if k in plan}
        safe["plots"] = [{k: p[k] for k in GEOMETRY} for p in plan["plots"]]
        for plot, source in zip(safe["plots"], plan["plots"]):
            if isinstance(source.get("mainRoad"), bool):
                plot["mainRoad"] = source["mainRoad"]
            width = source.get("roadWidthFt")
            if type(width) in (int, float) and width > 0:
                plot["roadWidthFt"] = width
        return {
            "editable": False,
            "live": {"version": update["version"]},
            "plan": safe,
            "edits": update["edits"],
        }
