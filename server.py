"""Local account workspaces and separate read-only published viewer."""

import ipaddress
import json
import logging
import os
import re
import secrets
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import enquiries
import superadmin
import originals
from surroundings import explore, geoapify_key
from map_location import resolve_location
from projects import checked_location
from accounts import Accounts
from ai_config import api_key
from projects import Problem, Projects, checked_rate, checked_title, encode

ROOT = Path(__file__).resolve().parent
ADDRESS = "127.0.0.1"
ADMIN_PORT = 8731
VIEW_PORT = 8732
FILES = {"application/pdf", "image/png", "image/jpeg"}
IMPORT_LOCK = threading.Lock()


def maps_browser_key():
    # The JS SDK requires a browser-visible key. Never distribute the local
    # demo key through a hosted deployment or a LAN share.
    key = os.getenv("GOOGLE_MAPS_BROWSER_KEY", "").strip()
    if key or os.getenv("RENDER") or os.getenv("PLOT_PUBLIC_ORIGIN") or os.getenv("PLOT_LAN_IP"):
        return key
    try:
        return (ROOT / "data" / "google_maps_demo_key").read_text().strip()
    except (OSError, UnicodeError):
        return ""


def public_config():
    host = os.environ.get("PLOT_LAN_IP", ADDRESS)
    origin = os.environ.get("PLOT_PUBLIC_ORIGIN", "").rstrip("/")
    if origin:
        if host != ADDRESS or not re.fullmatch(
            r"https://[A-Za-z0-9.-]+(?::[0-9]{1,5})?", origin
        ):
            raise ValueError(
                "Set PLOT_PUBLIC_ORIGIN to an HTTPS origin only, without PLOT_LAN_IP."
            )
        return ADDRESS, origin
    ip = ipaddress.IPv4Address(host)
    if host != ADDRESS and not any(
        ip in ipaddress.ip_network(net)
        for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")
    ):
        raise ValueError("PLOT_LAN_IP must be this machine's private IPv4 address.")
    return host, f"http://{host}:{VIEW_PORT}"


class PlotViewers:
    """Short-lived selections for this server only, isolated by publication."""

    def __init__(self):
        self.lock = threading.Lock()
        self.tabs = {}

    def update(self, token, visitor, header):
        match = re.fullmatch(r"([a-f0-9]{32}):([0-9]{1,12}):([a-f0-9]{16}|-)", header)
        if not match:
            return None
        tab, sequence, plot = match.groups()
        sequence = int(sequence)
        with self.lock:
            now = time.monotonic()
            # A lost connection or abrupt close stops counting after five missed polls.
            for key in [k for k, value in self.tabs.items() if value[0] <= now]:
                del self.tabs[key]
            key = (token, tab)
            prior = self.tabs.get(key)
            if prior and sequence <= prior[1]:
                return None
            if plot == "-" and not prior and sequence == 1:
                return None
            # Keep a short-lived record of leaving to ignore delayed earlier polls.
            self.tabs[key] = (now + 10, sequence, visitor or tab, plot)
            if plot == "-":
                return None
            return len(
                {
                    browser
                    for (link, _), (_, _, browser, uid) in self.tabs.items()
                    if link == token and uid == plot
                }
            )


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(20)

    def log_request(self, *args):
        # Request paths can include customer access links.
        pass

    def reply(
        self, status, data=b"", mime="application/json", location=None, headers=None, maps_nonce=None
    ):
        if isinstance(data, dict):
            data = encode(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime if mime.startswith("image/") else mime + "; charset=utf-8")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "strict-origin" if maps_nonce else "no-referrer")
        self.send_header("X-Robots-Tag", "noindex, nofollow")
        self.send_header(
            "Content-Security-Policy",
            (f"default-src 'none'; script-src 'nonce-{maps_nonce}' 'strict-dynamic'; "
             "style-src 'unsafe-inline' https://fonts.googleapis.com; font-src data: https://fonts.gstatic.com; "
             "connect-src 'self' https://*.googleapis.com https://*.google.com https://*.gstatic.com data: blob:; "
             "img-src 'self' data: blob: https://tile.openstreetmap.org https://server.arcgisonline.com "
             "https://*.googleapis.com https://*.gstatic.com https://*.google.com https://*.googleusercontent.com; "
             "worker-src blob:; frame-src https://*.google.com; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
            if maps_nonce else
            "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; connect-src 'self'; img-src 'self' data: https://tile.openstreetmap.org https://server.arcgisonline.com; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        )
        self.send_header("Cache-Control", "no-store")
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        if location:
            self.send_header("Location", location)
        if status != 204:
            self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def page(self, state, headers=None):
        local = self.server.origin == f"http://{ADDRESS}:{VIEW_PORT}"
        state = {**state, "mapServices": {"shared": bool(geoapify_key(local)), "local": local}}
        key = maps_browser_key()
        nonce = secrets.token_urlsafe(18) if key else None
        shell = self.server.shell
        if key:
            state = {**state, "mapsBrowserKey": key}
            shell = shell.replace(b'<script id="runtime"', f'<script nonce="{nonce}" id="runtime"'.encode(), 1)
        data = encode(state).replace("<", r"\u003c").encode()
        self.reply(
            200,
            shell.replace(b"__PROJECT_STATE__", data, 1),
            "text/html",
            headers=headers, maps_nonce=nonce,
        )

    def body(self, limit, message="Invalid request size."):
        length = self.headers.get("Content-Length", "")
        if not length.isdecimal() or len(length) > 8 or not 0 < int(length) <= limit:
            raise Problem(413, message)
        data = self.rfile.read(int(length))
        if len(data) != int(length):
            raise Problem(400, "Incomplete request.")
        return data

    def payload(self):
        if self.headers.get_content_type() != "application/json":
            raise Problem(415, "Expected a JSON request.")
        try:
            return json.loads(self.body(16384))
        except (ValueError, RecursionError) as err:
            raise Problem(400, "Invalid request.") from err

    def neighbourhood(self, **scope):
        result = explore(self.server.projects, self.payload(),
                         local=self.server.origin == f"http://{ADDRESS}:{VIEW_PORT}", **scope)
        self.reply(200, result)

    def submit_interest(self):
        nearby = re.fullmatch(r"/p/([A-Za-z0-9_-]{32})/surroundings", self.path)
        if nearby and self.headers.get("Origin") == self.server.origin:
            try:
                return self.neighbourhood(token=nearby[1])
            except Problem as err:
                return self.reply(err.status, {"error": str(err)})
        match = re.fullmatch(r"/p/([A-Za-z0-9_-]{32})/interests", self.path)
        if not match or self.headers.get("Origin") != self.server.origin:
            return self.reply(403, {})
        try:
            enquiries.register(self.server.projects, match[1], self.payload())
        except Problem as err:
            return self.reply(err.status, {"error": str(err)})
        self.reply(200, {"received": True})

    def do_GET(self):
        try:
            self.get()
        except Problem as err:
            self.reply(err.status, {"error": str(err)})

    def do_POST(self):
        self.submit_interest()


class Customer(Handler):
    def get(self):
        match = re.fullmatch(
            r"/p/([A-Za-z0-9_-]{32})(?:/changes\?since=([0-9]{1,18}))?", self.path
        )
        if not match:
            return self.reply(404, {})
        token, since = match.groups()
        audience = re.search(r"(?:^|;\s*)plot_audience=([a-f0-9]{32})(?:;|$)", self.headers.get("Cookie", ""))
        browser = audience[1] if audience else secrets.token_hex(16) if since is None else None
        try:
            data = self.server.projects.public(token, int(since) if since else None,
                                               browser=browser if since is None else None)
        except Problem as err:
            if since or err.status != 404:
                raise
            return self.reply(
                404,
                b'<!doctype html><meta name="viewport" content="width=device-width"><title>Link unavailable</title><main style="font:18px system-ui;margin:15vh auto;max-width:32em;color:#165f50;padding:24px"><h1>Link unavailable</h1>Ask the project owner for a current customer link.</main>',
                "text/html",
            )
        # Check publication above before registering a view, even on an unchanged plan.
        headers = {}
        if since is None:
            data["live"]["interestEnabled"] = True
            data["live"]["tabId"] = secrets.token_hex(16)
            if not audience:
                secure = "; Secure" if self.server.origin.startswith("https:") else ""
                headers["Set-Cookie"] = (
                    f"plot_audience={browser}; Path=/p/; HttpOnly; SameSite=Lax; Max-Age=7776000{secure}"
                )
            return self.page(data, headers)
        count = self.server.viewers.update(
            token, browser, self.headers.get("X-Plot-View", "")
        )
        if count is not None:
            headers["X-Plot-Viewers"] = str(count)
        if data is None:
            self.reply(204, headers=headers)
        else:
            self.reply(200, data, headers=headers)


class Admin(Handler):
    def valid_host(self):
        if hasattr(self.server, "backend_host"):
            return self.headers.get("Host") in (self.server.backend_host, urlsplit(self.server.origin).netloc)
        return self.headers.get("Host") == f"{ADDRESS}:{self.server.server_port}"

    def meta(self, pid, version, token):
        return {
            "id": pid,
            "version": version,
            "link": self.server.origin + "/p/" + token if token else None,
            "localOnly": self.server.origin == f"http://{ADDRESS}:{VIEW_PORT}",
        }

    def current(self):
        return self.server.accounts.current(self.headers.get("Cookie", ""))

    def get(self):
        if not self.valid_host():
            return self.reply(403, {})
        store = self.server.projects
        path = urlsplit(self.path).path
        if path == "/superadmin":
            page = superadmin.page(self.server.operator, self.headers.get("Cookie", ""))
            return self.reply(200, page, "text/html")
        if path in (
            "/neighborhood.png",
            "/map-preview.png",
            "/home-preview.png",
            "/street-preview.png",
        ):
            return self.reply(200, (ROOT / path[1:]).read_bytes(), "image/png")
        user = self.current()
        if path in ("/", "/login", "/signup", "/workspace"):
            if path == "/workspace" and not user:
                return self.reply(302, location="/login")
            if user and path in ("/login", "/signup"):
                return self.reply(302, location="/workspace")
            if user and path == "/workspace":
                superadmin.record_admin(store,user)
            info = encode({"user": user, "aiEnabled": bool(user and api_key())}).replace("<", r"\u003c").encode()
            return self.reply(
                200, self.server.home.replace(b"__HOME_STATE__", info, 1), "text/html"
            )
        match = re.fullmatch(r"/project/([a-f0-9]{32})", path)
        if not user:
            if match:
                return self.reply(302, location="/login?next=" + path)
            raise Problem(401, "Log in to access your projects.")
        if path == "/api/projects":
            return self.reply(200, {"projects": store.listing(owner=user), "limit": store.project_limit(user)})
        source = re.fullmatch(r"/api/projects/([a-f0-9]{32})/original", path)
        if source:
            page = parse_qs(urlsplit(self.path).query).get("page", ["1"])[0]
            if not re.fullmatch(r"[1-9][0-9]{0,5}", page):
                raise Problem(400, "Invalid page number.")
            image, count = originals.preview(originals.read(store, source[1], user), int(page), IMPORT_LOCK)
            return self.reply(200, image, "image/png", headers={"X-Page-Count": str(count)})
        preview = re.fullmatch(r"/api/projects/([a-f0-9]{32})/preview", path)
        if preview:
            plan, _, _, _ = store.admin(preview[1], owner=user)
            return self.reply(
                200,
                {
                    "site": plan["site"],
                    "parks": plan["parks"],
                    "roads": plan["roads"],
                    "plots": [p["shape"] for p in plan["plots"]],
                },
            )
        if not match:
            return self.reply(404, {})
        pid = match[1]
        plan, edits, version, token = store.admin(pid, owner=user)
        superadmin.record_admin(store,user)
        self.page(
            {
                "editable": True,
                "aiEnabled": bool(api_key()),
                "project": self.meta(pid, version, token),
                "sharedDemo": user == "demo",
                "plan": plan,
                "edits": edits,
            }
        )

    def convert(self, *, retain=False):
        mime = self.headers.get_content_type()
        if mime not in FILES:
            raise Problem(415, "Choose a PDF, PNG or JPEG file.")
        # The bundled example and saved projects only need the standard library.
        pdf = mime == "application/pdf"
        try:
            from convert import GUIDE, LIMIT, Skip
            from ai_pdf import prepare_upload
            if not pdf:
                import raster
        except ImportError as err:
            raise Problem(
                503,
                "To upload plans, install requirements.txt and restart the server with that Python environment. See README.md.",
            ) from err
        data = self.body(LIMIT, "Choose a plan file up to 8 MB.")
        hint = GUIDE if pdf else raster.GUIDE
        try:
            local_only = parse_qs(urlsplit(self.path).query).get("ai") == ["off"]
            plan = prepare_upload(data, IMPORT_LOCK, local_only=local_only, image=not pdf)
            return (plan, (mime, data)) if retain else plan
        except Skip as err:
            raise Problem(422, f"{err} {hint}") from err
        except Exception as exc:
            self.log_error("Plan reader failed with %s", type(exc).__name__)
            raise Problem(422, f"This file could not be processed. {hint}") from exc

    def do_POST(self):
        if (
            not self.valid_host()
            or self.headers.get("Origin") != getattr(self.server, "admin_origin", "http://" + self.headers.get("Host", ""))
            or self.headers.get("X-Plan-Check") != "1"
        ):
            return self.reply(403, {"error": "Use the local editor."})
        try:
            self.post()
        except Problem as err:
            self.reply(err.status, {"error": str(err)})

    def post(self):
        store = self.server.projects
        if self.path in ("/superadmin/login", "/superadmin/logout"):
            payload = self.payload()
            if not isinstance(payload, dict):
                raise Problem(400, "Invalid request.")
            header = self.server.operator.session(
                self.headers.get("Cookie", ""), payload if self.path.endswith("/login") else None,
                hasattr(self.server, "admin_origin"))
            return self.reply(200, {"ok": True}, headers={"Set-Cookie": header})
        if self.path in ("/api/auth/signup", "/api/auth/login", "/api/auth/logout"):
            accounts = self.server.accounts
            cookie = self.headers.get("Cookie", "")
            if self.path == "/api/auth/logout":
                header = accounts.logout(cookie)
            else:
                header = accounts.authenticate(
                    self.payload(), self.path.endswith("/signup"), cookie
                )
            if hasattr(self.server, "admin_origin"):
                header += "; Secure"
            return self.reply(200, {"ok": True}, headers={"Set-Cookie": header})
        user = self.current()
        if not user:
            raise Problem(401, "Log in to manage your projects.")
        source = re.fullmatch(r"/api/projects/([a-f0-9]{32})/original", self.path)
        if source:
            mime = self.headers.get_content_type()
            if mime not in FILES:
                raise Problem(415, "Choose a PDF, PNG or JPEG.")
            original = (mime, self.body(originals.LIMIT, "Choose a file up to 8 MB."))
            image, count = originals.preview(original, 1, IMPORT_LOCK)
            originals.attach(store, source[1], user, original)
            return self.reply(201, image, "image/png", headers={"X-Page-Count": str(count)})
        nearby = re.fullmatch(r"/api/projects/([a-f0-9]{32})/surroundings", self.path)
        if nearby:
            return self.neighbourhood(pid=nearby[1], owner=user)
        if self.path == "/api/projects/resolve-location":
            payload = self.payload()
            return self.reply(200, resolve_location(payload.get("link") if isinstance(payload, dict) else None))
        inbox = re.fullmatch(r"/api/projects/([a-f0-9]{32})/(enquiries|delete)", self.path)
        if inbox or self.path == "/api/projects/enquiries":
            payload = self.payload()
            if user == "demo":
                code = os.environ.get("PLOT_ENQUIRIES_CODE", "").strip()
                saved = ROOT / "data" / "enquiries_code"
                if not code and saved.is_file():
                    code = saved.read_text().strip()
                supplied = payload.get("code") if isinstance(payload, dict) else None
                if not code or not isinstance(supplied, str) or not secrets.compare_digest(
                    code.encode(), supplied.encode()
                ):
                    raise Problem(403, "Check the private enquiries code for this server.")
            if inbox and inbox[2] == "delete":
                store.change(inbox[1], "delete", payload, owner=user)
                return self.reply(200, {"deleted": True})
            return self.reply(200, {"enquiries": enquiries.listing(store, inbox[1] if inbox else "", user)})
        if self.path == "/convert" or urlsplit(self.path).path == "/api/projects":
            with store.connect() as db:
                store.require_space(db, user)
        if self.path == "/convert":
            return self.reply(200, self.convert())
        target = urlsplit(self.path)
        if target.path == "/api/projects":
            params = parse_qs(target.query)
            name = checked_title(params.get("name", [""])[0])
            rate = checked_rate(params.get("pricePerSqFt", [""])[0])
            try:
                location = checked_location(json.loads(params.get("location", ["null"])[0]))
            except (ValueError, RecursionError):
                raise Problem(400, "Check the project location.")
            if self.headers.get_content_type() == "application/json":
                if self.payload() != {"sample": True}:
                    raise Problem(400, "Choose a plan.")
                plan, original = self.server.example, None
            else:
                plan, original = self.convert(retain=True)
            if location:
                plan = {**plan, "location": location}
            if rate:
                plan = {**plan, "pricePerSqFt": rate}
            return self.reply(201, {"id": store.create(name, plan, owner=user, original=original)})
        match = re.fullmatch(
            r"/api/projects/([a-f0-9]{32})/(?:(publish|unpublish|rate|north|frontage|entrance|location)|plots/([a-f0-9]{16}))",
            self.path,
        )
        if not match:
            return self.reply(404, {})
        pid, action, uid = match.groups()
        version, token = store.change(pid, action or uid, self.payload(), owner=user)
        self.reply(200, self.meta(pid, version, token))


class HostedAdmin(Admin):
    def do_POST(self):
        if self.path.startswith("/p/") and self.valid_host():
            return self.submit_interest()
        return super().do_POST()

    def get(self):
        if self.path == "/healthz":
            return self.reply(200, {"ok": True})
        if self.path.startswith("/p/") and self.valid_host():
            return Customer.get(self)
        return super().get()


def main():
    from database_config import database_url
    logging.basicConfig()
    logging.getLogger("plotvista.pdf").setLevel(logging.INFO)
    host, origin = public_config()
    example = json.loads((ROOT / "scene.json").read_bytes())
    shell = (ROOT / "shell.html").read_bytes()
    home = (ROOT / "home.html").read_bytes()
    second = json.loads((ROOT / "siruvani.json").read_bytes())
    if shell.count(b"__PROJECT_STATE__") != 1 or home.count(b"__HOME_STATE__") != 1:
        raise RuntimeError("Rebuild the viewer using npm run build.")
    if os.getenv("RENDER") == "true":
        if not os.getenv("PLOT_DATABASE_URL") or not origin.startswith("https://"):
            raise RuntimeError("Set PLOT_DATABASE_URL and PLOT_PUBLIC_ORIGIN on Render.")
        with ThreadingHTTPServer(("0.0.0.0", int(os.environ["PORT"])), HostedAdmin) as service:
            service.admin_origin = service.origin = origin
            service.backend_host = os.environ["RENDER_EXTERNAL_HOSTNAME"]
            service.projects = Projects(None, example, [second], database_url=database_url())
            service.accounts = Accounts(service.projects)
            service.operator = superadmin.Operator(service.projects)
            service.viewers = PlotViewers()
            service.example, service.home, service.shell = example, home, shell
            service.serve_forever()
        return
    with (
        ThreadingHTTPServer((ADDRESS, ADMIN_PORT), Admin) as admin,
        ThreadingHTTPServer((host, VIEW_PORT), Customer) as viewer,
    ):
        admin.projects = viewer.projects = Projects(
            Path(os.environ.get("PLOT_DB", ROOT / "data" / "projects.sqlite3")),
            example,
            [second],
            database_url=database_url(),
        )
        admin.accounts = Accounts(admin.projects)
        admin.operator = superadmin.Operator(admin.projects)
        admin.home = home
        admin.shell = viewer.shell = shell
        admin.origin = viewer.origin = origin
        viewer.viewers = PlotViewers()
        admin.example = example
        threading.Thread(target=viewer.serve_forever, daemon=True).start()
        print(
            f"Admin http://{ADDRESS}:{ADMIN_PORT}/   Customer origin {origin}   Ctrl+C to stop.",
            flush=True,
        )
        try:
            admin.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            viewer.shutdown()


if __name__ == "__main__":
    main()
