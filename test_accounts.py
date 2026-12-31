"""Account boundaries for the dashboard, editor and read-only viewer."""

import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from accounts import LIFETIME, Accounts
from projects import Problem, Projects, encode


class AccountChecks(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "test.sqlite3"
        self.sample = {"title": "Layout", "docId": "a", "plots": []}
        self.second = {**self.sample, "docId": "b", "title": "Another plan"}

    def open_store(self):
        return Projects(self.path, self.sample, [self.second])

    def test_migrate_two_existing_projects_with_live_links(self):
        db = sqlite3.connect(self.path)
        with db:
            db.execute("""CREATE TABLE projects (
              id TEXT PRIMARY KEY, title TEXT NOT NULL, count INTEGER NOT NULL,
              updated INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 1,
              token TEXT UNIQUE, edits TEXT NOT NULL DEFAULT '{}', plan TEXT NOT NULL)""")
            for index, plan in enumerate([self.sample, self.second]):
                db.execute(
                    "INSERT INTO projects VALUES (?,?,?,?,?,?,?,?)",
                    (
                        str(index),
                        plan["title"],
                        0,
                        index,
                        7,
                        str(index),
                        encode({"sample": index}),
                        encode(plan),
                    ),
                )
        db.close()
        self.open_store()
        projects = self.open_store()
        self.assertEqual(len(projects.listing(owner="demo")), 2)
        self.assertEqual(projects.listing(owner="new-user"), [])
        self.assertEqual(projects.admin("0", owner="demo")[1:], ({"sample": 0}, 7, "0"))
        self.assertEqual(projects.public("1")["plan"]["title"], self.second["title"])

    def test_users_cannot_open_or_change_each_others_project(self):
        store = self.open_store()
        self.assertEqual(len(store.listing(owner="demo")), 2)
        pid = store.create("Private project", self.sample, owner="first")
        for other in ("demo", "second"):
            self.assertNotIn(pid, [r["id"] for r in store.listing(owner=other)])
            with self.assertRaises(Problem) as e:
                store.admin(pid, owner=other)
            self.assertEqual(e.exception.status, 404)
            for action in ("publish", "unpublish", "0123456789abcdef"):
                with self.assertRaises(Problem) as e:
                    store.change(
                        pid, action, {"version": 1, "value": None}, owner=other
                    )
                self.assertEqual(e.exception.status, 404)
        _, token = store.change(pid, "publish", {"version": 1}, owner="first")
        self.assertEqual(store.public(token)["plan"]["title"], "Private project")

    def test_signup_logout_and_login_after_restart(self):
        projects = self.open_store()
        accounts = Accounts(projects)
        new = {"username": "New-User", "password": "private passphrase"}
        cookie = accounts.authenticate(new, True, "")
        self.assertIn("HttpOnly", cookie)
        self.assertEqual(accounts.current(cookie), "new-user")
        self.assertEqual(projects.listing(owner="new-user"), [])
        with self.assertRaises(Problem) as e:
            accounts.authenticate(dict(new, username="NEW-USER"), True, "")
        self.assertEqual(e.exception.status, 409)
        accounts.logout(cookie)
        self.assertIsNone(accounts.current(cookie))
        reopened = Accounts(self.open_store())
        with self.assertRaises(Problem) as e:
            reopened.authenticate(dict(new, password="wrong-pass"), False, "")
        self.assertEqual(e.exception.status, 401)
        cookie = reopened.authenticate(new, False, "")
        self.assertEqual(reopened.current(cookie), "new-user")
        self.assertIsNone(Accounts(projects).current(cookie))

    def test_shared_demo_and_session_rotation(self):
        accounts = Accounts(self.open_store())
        demo = {"username": "demo", "password": "123456789"}
        with patch("accounts.time.monotonic", return_value=10):
            cookie = accounts.authenticate(demo, False, "")
            self.assertEqual(accounts.current(cookie), "demo")
            newer = accounts.authenticate(demo, False, cookie)
            self.assertIsNone(accounts.current(cookie))
            self.assertEqual(accounts.current(newer), "demo")
        with patch("accounts.time.monotonic", return_value=10 + LIFETIME):
            self.assertIsNone(accounts.current(newer))

    def test_invalid_accounts_and_throttling(self):
        accounts = Accounts(self.open_store())
        for payload in (
            [],
            {},
            {"username": "x", "password": "abcdefgh"},
            {"username": "lea", "password": "1234"},
            {"username": "lea", "password": " " * 8},
        ):
            with self.assertRaises(Problem) as e:
                accounts.authenticate(payload, True, "")
            self.assertEqual(e.exception.status, 400)
        with patch("accounts.derive", return_value=b"bad"):
            for expected in [401] * 8 + [429]:
                with self.assertRaises(Problem) as e:
                    accounts.authenticate(
                        {"username": "demo", "password": "abc"}, False, ""
                    )
                self.assertEqual(e.exception.status, expected)
