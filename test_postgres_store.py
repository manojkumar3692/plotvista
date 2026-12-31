"""Integration test using a fresh disposable Postgres instance (optional pgserver)."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import tempfile
import unittest

from accounts import Accounts
from projects import Projects, Problem

try:
    import pgserver
except ImportError:
    pgserver = None


@unittest.skipUnless(pgserver, "Requires optional pgserver test package")
class PostgresChecks(unittest.TestCase):
    def test_migrate_and_serve(self):
        from migrate_persistence import migrate
        from postgres_store import connect
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            with pgserver.get_server(folder / "pg") as server:
                dsn = server.get_uri()
                path = folder / "old.db"
                sample = dict(title="Sample", docId="sample", plots=[])
                old = Projects(path, sample)
                accounts = Accounts(old)
                credentials = dict(username="alice", password="testpass123")
                accounts.authenticate(credentials, True, "")
                pid = old.create("Private", sample, owner="alice")
                revision, token = old.change(pid, "publish", {"version": 1}, owner="alice")
                self.assertEqual(migrate(path, dsn), {"accounts": 2, "projects": 2})
                self.assertEqual(migrate(path, dsn), {"accounts": 2, "projects": 2})
                new = Projects(path, sample, database_url=dsn)
                self.assertEqual(old.admin(pid, owner="alice"), new.admin(pid, owner="alice"))
                self.assertEqual(old.public(token), new.public(token))
                self.assertEqual(new.listing(), old.listing())
                with self.assertRaises(Problem):
                    new.admin(pid)
                auth = Accounts(new)
                cookie = auth.authenticate(credentials, False, "")
                self.assertEqual(auth.current(cookie), "alice")
                with self.assertRaises(Problem) as duplicate:
                    auth.authenticate(credentials, True, "")
                self.assertEqual(duplicate.exception.status, 409)

                def unpublish(_):
                    try:
                        new.change(pid, "unpublish", {"version": revision}, owner="alice")
                        return 200
                    except Problem as error:
                        return error.status

                with ThreadPoolExecutor(2) as pool:
                    self.assertEqual(sorted(pool.map(unpublish, range(2))), [200, 409])
                with self.assertRaises(Problem):
                    new.public(token)
                with self.assertRaises(ValueError):
                    migrate(path, dsn)
                with connect(dsn) as db:
                    self.assertIsNone(db.execute("SELECT to_regclass('public.projects') AS t").fetchone()["t"])
