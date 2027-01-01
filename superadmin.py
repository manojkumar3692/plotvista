"""Read-only platform reporting. The single operator is provisioned from a terminal."""
import datetime
import getpass
import hmac
import json
import os
import re
import secrets
import sqlite3
import threading
import time
from collections import deque
from contextlib import closing
from html import escape
from pathlib import Path

from accounts import derive
from projects import Problem


def initialize(db):
    db.execute("""CREATE TABLE IF NOT EXISTS platform_operator (
        slot INTEGER PRIMARY KEY CHECK(slot=1), salt BYTEA NOT NULL, verifier BYTEA NOT NULL
    )""")
    db.execute("""CREATE TABLE IF NOT EXISTS admin_activity (
        username TEXT PRIMARY KEY REFERENCES accounts(username), last_seen BIGINT NOT NULL
    )""")
    db.execute("""CREATE TABLE IF NOT EXISTS project_visits (
        project_id TEXT NOT NULL REFERENCES projects(id), visitor TEXT NOT NULL,
        opens BIGINT NOT NULL, last_seen BIGINT NOT NULL, PRIMARY KEY(project_id,visitor)
    )""")


def verifier(name, password, salt):
    # Protect both fields, including when the username itself is sensitive.
    return derive(json.dumps([name,password],separators=(",",":")),salt)


class Operator:
    def __init__(self, store):
        self.store = store
        self.sessions = {}
        self.failures = deque()
        self.lock = threading.Lock()

    @staticmethod
    def token(cookie):
        match = re.search(r"(?:^|;\s*)plot_operator=([A-Za-z0-9_-]{43})(?:;|$)",cookie)
        return match[1] if match else None

    def remaining(self, cookie):
        with self.lock:
            return max(0, self.sessions.get(self.token(cookie),0) - time.monotonic())

    def session(self, cookie, credentials, secure):
        attrs = "; HttpOnly; Path=/superadmin; SameSite=Strict" + ("; Secure" if secure else "")
        with self.lock:
            now = time.monotonic()
            self.sessions = {k:v for k,v in self.sessions.items() if v>now}
            self.sessions.pop(self.token(cookie),None)
            if credentials is None:
                return "plot_operator=; Max-Age=0" + attrs
            while self.failures and self.failures[0] <= now-60:
                self.failures.popleft()
            if len(self.failures)>=6:
                raise Problem(429,"Please wait a minute before trying again.")
            if not isinstance(credentials,dict):
                raise Problem(400,"Enter your credentials.")
            name,password = credentials.get("username"),credentials.get("password")
            if not all(isinstance(v,str) and 0<len(v)<=128 for v in (name,password)):
                raise Problem(400,"Enter your credentials.")
            with self.store.connect() as db:
                row = db.execute("SELECT salt,verifier FROM platform_operator WHERE slot=1").fetchone()
            if not row or not hmac.compare_digest(verifier(name,password,row["salt"]),row["verifier"]):
                self.failures.append(now)
                raise Problem(401,"Incorrect login.")
            self.failures.clear()
            key = secrets.token_urlsafe(32)
            self.sessions[key] = now+3600
            return f"plot_operator={key}; Max-Age=3600"+attrs


def record_admin(store,user):
    try:
        with store.connect() as db:
            db.execute("""INSERT INTO admin_activity(username,last_seen) VALUES(?,?)
                ON CONFLICT(username) DO UPDATE SET last_seen=excluded.last_seen""",(user,int(time.time())))
    except Exception:
        # Reporting must not interfere with a project opening.
        import logging
        logging.warning("Admin activity unavailable")


def report(store):
    with store.connect() as db:
        rows = db.execute("""WITH leads AS (
              SELECT project_id,COUNT(*) AS total FROM enquiries GROUP BY project_id
            ), traffic AS (
              SELECT project_id,COUNT(*) AS visitors,SUM(opens) AS opens
              FROM project_visits GROUP BY project_id
            )
            SELECT a.username,activity.last_seen,p.title,p.count AS plots,
              CASE WHEN p.token IS NULL THEN 0 ELSE 1 END AS published,
              COALESCE(t.visitors,0) AS visitors,COALESCE(t.opens,0) AS opens,
              COALESCE(l.total,0) AS leads
            FROM accounts a LEFT JOIN admin_activity activity ON a.username=activity.username
            LEFT JOIN projects p ON p.owner=a.username AND p.deleted_at IS NULL
            LEFT JOIN leads l ON l.project_id=p.id LEFT JOIN traffic t ON t.project_id=p.id
            ORDER BY a.username,p.updated DESC""").fetchall()
        visitors = db.execute("""SELECT COUNT(DISTINCT v.visitor) AS n FROM project_visits v
            JOIN projects p ON p.id=v.project_id WHERE p.deleted_at IS NULL""").fetchone()["n"]
        by_owner = {r["owner"]: r["n"] for r in db.execute("""
            SELECT p.owner, COUNT(DISTINCT v.visitor) AS n FROM project_visits v
            JOIN projects p ON p.id=v.project_id WHERE p.deleted_at IS NULL GROUP BY p.owner
        """)}
    groups = {}
    for row in rows:
        groups.setdefault(row["username"],[]).append(row)
    week = int(time.time())-7*86400
    totals = [
        ("Admins",len(groups)),("Active · 7 days",sum((r[0]["last_seen"] or 0)>=week for r in groups.values())),
        ("Projects",sum(r["title"] is not None for r in rows)),("Published",sum(r["published"] for r in rows)),
        ("Unique browsers",visitors),("Link opens",sum(r["opens"] for r in rows)),("Leads",sum(r["leads"] for r in rows))
    ]
    cards = ''.join(f'<div>{label}<b>{n}</b></div>' for label,n in totals)
    body = []
    for name,projects in groups.items():
        seen = projects[0]["last_seen"]
        stamp = datetime.datetime.fromtimestamp(seen,datetime.timezone(datetime.timedelta(hours=5,minutes=30))).strftime("%d %b %Y, %H:%M") if seen else 'No visit recorded'
        leads = sum(r["leads"] for r in projects)
        count = sum(r["title"] is not None for r in projects)
        body.append(f'<tbody><tr class="group"><th colspan="6">{escape(name)} · {count} projects · {by_owner.get(name,0)} browsers · {leads} leads <span>Last visit · {stamp}</span></th></tr>')
        for r in projects:
            if r["title"] is None:
                body.append('<tr><td colspan="6">No projects</td></tr>')
                continue
            status = "Published" if r["published"] else "Draft"
            body.append(f'<tr><td>{escape(r["title"])}</td><td>{status}</td><td>{r["plots"]}</td><td>{r["visitors"]}</td><td>{r["opens"]}</td><td>{r["leads"]}</td></tr>')
        body.append('</tbody>')
    return f"""<header><h1>Platform overview</h1><a href="/superadmin">Refresh</a><button id="logout">Sign out</button></header>
    <section>{cards}</section><input type="search" id="search" placeholder="Find admin or project" aria-label="Find admin or project">
    <div class="scroll"><table><thead><tr><th>Project</th><th>Status</th><th>Plots</th><th>Browsers</th><th>Opens</th><th>Leads</th></tr></thead>
    {''.join(body)}</table></div>
    <p>All existing accounts including demo. Deleted projects excluded. Leads count enquiries, including past ones.
    Activity and browser counts start when tracking is enabled. Browsers are estimated using cookies.
    Last visit means opening the workspace or a project. Times in IST.</p>"""


LOGIN = """<form id="login" method="post" autocomplete="off"><h1>Operator sign in</h1>
<label>Username<input type="password" name="username" autocomplete="off" required maxlength="128"></label>
<label>Password<input type="password" name="password" autocomplete="current-password" required maxlength="128"></label>
<button>Sign in</button><p role="alert"></p></form>"""

PAGE = """<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>PlotVista · Operator</title><style>
*{box-sizing:border-box}body{margin:4vh auto;padding:0 16px;max-width:1100px;background:#fafbf9;color:#18372e;font:14px/1.5 system-ui}
header,section{display:flex;align-items:center;gap:14px;flex-wrap:wrap}h1{font-size:22px;margin-right:auto}
a{color:#155f50}section{margin:20px 0;gap:8px}section div,form{background:white;border:1px solid #dbe2dd;border-radius:8px;padding:14px}
section div{flex:1;min-width:123px;color:#56675d}b{display:block;color:#153c31;font-size:24px}
form{max-width:350px;margin:14vh auto;padding:24px}button,input{padding:10px 12px;font:inherit;border:1px solid #ccd9d2;border-radius:6px}
button{background:#145e4d;color:white;cursor:pointer}input{display:block;margin:6px 0 16px;max-width:100%}form input{width:100%}
.scroll{overflow:auto}table{border-collapse:collapse;width:100%;background:white}th,td{padding:10px;border-bottom:1px solid #dce3dd;text-align:right}
th:first-child,td:first-child,td:nth-child(2),th:nth-child(2){text-align:left}.group{background:#e8f1ec}span{font-weight:400;float:right}p{font-size:13px;color:#58685e}
</style><body>__BODY__<script>
const login=document.querySelector('form'), logout=document.querySelector('#logout');
async function post(action,data) {
  const res=await fetch('/superadmin/'+action,{method:'POST',headers:{'Content-Type':'application/json','X-Plan-Check':'1'},body:JSON.stringify(data)});
  if(res.ok) return location.replace('/superadmin');
  throw Error((await res.json()).error);
}
if(login) login.onsubmit=async e=>{
  e.preventDefault();
  try { await post('login',Object.fromEntries(new FormData(login))); }
  catch(err){login.reset();login.querySelector('p').textContent=err.message;}
};
if(logout){
  logout.onclick=()=>post('logout',{}).catch(()=>location.reload());
  document.querySelector('#search').oninput=e=>{
    for(const group of document.querySelectorAll('tbody'))
      group.hidden=!group.textContent.toLowerCase().includes(e.target.value.trim().toLowerCase());
  };
  window.addEventListener('pagehide',()=>{document.body.hidden=true});
  window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
  setTimeout(()=>{document.body.hidden=true; location.reload()},__EXPIRES__);
}
</script></body></html>"""


def page(operator,cookie):
    content = report(operator.store) if operator.remaining(cookie) else LOGIN
    remaining = int(operator.remaining(cookie)*1000)
    return PAGE.replace("__EXPIRES__",str(remaining)).replace("__BODY__",content if remaining else LOGIN).encode()


def provision(db):
    initialize(db)
    if db.execute("SELECT 1 FROM platform_operator WHERE slot=1").fetchone():
        raise SystemExit("Operator already configured. No changes made.")
    name = getpass.getpass("Operator username (hidden): ")
    password = getpass.getpass("Operator password (hidden): ")
    if not (1<=len(name)<=128 and 8<=len(password)<=128):
        raise SystemExit("Invalid credential length.")
    salt = secrets.token_bytes(16)
    db.execute("INSERT INTO platform_operator(slot,salt,verifier) VALUES(1,?,?)",(salt,verifier(name,password,salt)))


if __name__ == "__main__":
    from database_config import database_url
    dsn = database_url()
    if dsn:
        from postgres_store import connect
        with connect(dsn) as db:
            provision(db)
    else:
        path = Path(os.environ.get("PLOT_DB", Path(__file__).parent / "data" / "projects.sqlite3"))
        with closing(sqlite3.connect(path)) as db, db:
            provision(db)
    print("Operator provisioned.")
