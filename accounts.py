"""Local accounts. Credentials survive restarts, session cookies do not."""

import hashlib
import hmac
import re
import secrets
import threading
import time

from projects import Problem

LIFETIME = 12 * 60 * 60
USERNAME = re.compile(r"[a-z0-9][a-z0-9._-]{2,31}", re.ASCII)
COOKIE = re.compile(r"(?:^|;\s*)plot_session=([A-Za-z0-9_-]{43})(?:;|$)")


def derive(password, salt):
    return hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=2**15,
        r=8,
        p=3,
        dklen=32,
        maxmem=64 * 1024 * 1024,
    )


class Accounts:
    def __init__(self, projects):
        self.projects = projects
        self.lock = threading.Lock()
        self.login_lock = threading.Lock()
        self.failures = {}
        self.sessions = {}
        with projects.connect() as db:
            if not projects.database_url:
                db.execute("""CREATE TABLE IF NOT EXISTS accounts (
                    username TEXT PRIMARY KEY, salt BLOB NOT NULL, verifier BLOB NOT NULL
                )""")
            from superadmin import initialize as initialize_reporting
            initialize_reporting(db)
            if not db.execute(
                "SELECT 1 FROM accounts WHERE username='demo'"
            ).fetchone():
                salt = secrets.token_bytes(16)
                db.execute(
                    "INSERT INTO accounts VALUES ('demo',?,?) ON CONFLICT(username) DO NOTHING",
                    (salt, derive("123456789", salt)),
                )

    @staticmethod
    def token(cookie):
        match = COOKIE.search(cookie)
        return match[1] if match else None

    def current(self, cookie):
        key = self.token(cookie)
        with self.lock:
            name, expiry = self.sessions.get(key, (None, 0))
            if expiry > time.monotonic():
                return name
            self.sessions.pop(key, None)
            return None

    def logout(self, cookie):
        with self.lock:
            self.sessions.pop(self.token(cookie), None)
        return "plot_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0"

    def authenticate(self, payload, signup, cookie):
        if not isinstance(payload, dict):
            raise Problem(400, "Enter your username and password.")
        name, password = payload.get("username"), payload.get("password")
        if not isinstance(name, str) or not USERNAME.fullmatch(name.strip().lower()):
            raise Problem(
                400,
                "Use 3–32 characters. Start with a letter or number and use only letters, numbers, dots, underscores or hyphens.",
            )
        name = name.strip().lower()
        if not isinstance(password, str) or not password.strip() or len(password) > 128:
            raise Problem(400, "Enter a password up to 128 characters.")
        if signup and len(password) < 8:
            raise Problem(400, "Use at least 8 characters for your password.")
        # Bound simultaneous scrypt memory use on this local server.
        with self.login_lock, self.projects.connect() as db:
            now = time.monotonic()
            self.failures = {k: v for k, v in self.failures.items() if v[0] > now}
            until, attempts = self.failures.get(name, (now + 60, 0))
            if attempts >= 8:
                raise Problem(429, "Too many attempts. Try again in a minute.")
            row = db.execute(
                "SELECT salt,verifier FROM accounts WHERE username=?", (name,)
            ).fetchone()
            salt = secrets.token_bytes(16) if signup or not row else row["salt"]
            try:
                verifier = derive(password, salt)
            except UnicodeError as exc:
                raise Problem(400, "Invalid password characters.") from exc
            if signup:
                inserted = db.execute(
                    "INSERT INTO accounts VALUES (?,?,?) ON CONFLICT(username) DO NOTHING",
                    (name, salt, verifier),
                )
                if inserted.rowcount == 0:
                    raise Problem(409, "That username is taken. Try another or log in.")
            elif not row or not hmac.compare_digest(verifier, row["verifier"]):
                self.failures[name] = (until, attempts + 1)
                raise Problem(401, "Incorrect username or password.")
            self.failures.pop(name, None)
        key = secrets.token_urlsafe(32)
        with self.lock:
            self.sessions = {k: v for k, v in self.sessions.items() if v[1] > now}
            self.sessions.pop(self.token(cookie), None)
            self.sessions[key] = (name, now + LIFETIME)
        return f"plot_session={key}; HttpOnly; Path=/; SameSite=Lax; Max-Age={LIFETIME}"
