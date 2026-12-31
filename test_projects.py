"""Project isolation, publication lifecycle, and validation without a network listener."""

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from projects import Problem, Projects
from server import PlotViewers, public_config


class ProjectTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "test.sqlite3"
        self.plan = json.loads(Path(__file__).with_name("scene.json").read_text())
        self.store = Projects(self.path, self.plan)
        self.first = self.store.listing()[0]["id"]
        self.guessed = next(
            p
            for p in self.plan["plots"]
            if p.get("suggestNumber") and p.get("suggestSize")
        )["uid"]
        self.edited = {
            "status": "Sold",
            "details": "Corner plot",
            "price": "",
            "size": "",
            "facing": "",
            "number": "",
            "dismissed": True,
        }

    def test_same_drawing_is_independent_and_persistent(self):
        second = self.store.create("North", self.plan)
        self.assertFalse(any(p["published"] for p in self.store.listing()))
        self.store.change(
            self.first, self.guessed, {"version": 1, "value": self.edited}
        )
        _, token = self.store.change(self.first, "publish", {"version": 2})
        store = Projects(self.path, self.plan)
        self.assertEqual(len(store.listing()), 2)
        self.assertEqual(store.admin(second)[1:], ({}, 1, None))
        self.assertEqual(store.public(token)["edits"][self.guessed]["status"], "Sold")
        _, other = store.change(second, "publish", {"version": 1})
        self.assertNotEqual(other, token)
        self.assertEqual(store.public(other)["plan"]["title"], "North")
        self.assertTrue(
            all(
                row["status"] == "Available"
                for row in store.public(other)["edits"].values()
            )
        )

    def test_live_public_projection_and_restore(self):
        version, token = self.store.change(self.first, "publish", {"version": 1})
        state = self.store.public(token)
        self.assertFalse(state["editable"])
        self.assertEqual(len(state["edits"]), 655)
        self.assertEqual(
            sum(bool(row["number"]) for row in state["edits"].values()), 329
        )
        self.assertEqual(sum("numberHint" in p for p in state["edits"].values()), 318)
        self.assertIn("numberHint", state["edits"][self.guessed])
        self.assertEqual(state["edits"][self.guessed]["number"], "")
        self.assertEqual(state["edits"][self.guessed]["size"], "")
        for key in (
            "reference",
            "docId",
            "suggestSize",
            "suggestNumber",
            "review",
            "evidence",
            "dismissed",
            "token",
            "idBetween",
        ):
            self.assertNotIn('"' + key + '"', json.dumps(state))
        self.assertIsNone(self.store.public(token, version))
        updated, link = self.store.change(
            self.first, self.guessed, {"version": version, "value": self.edited}
        )
        self.assertEqual(token, link)
        delta = self.store.public(token, version)
        self.assertEqual(set(delta), {"version", "edits"})
        self.assertEqual(delta["version"], updated)
        self.assertEqual(delta["edits"][self.guessed]["status"], "Sold")
        self.assertEqual(delta["edits"][self.guessed]["number"], "")
        self.assertNotIn("dismissed", delta["edits"][self.guessed])
        self.assertNotIn("numberHint", delta["edits"][self.guessed])
        self.store.change(self.first, self.guessed, {"version": updated, "value": None})
        self.assertEqual(self.store.public(token, updated)["edits"], state["edits"])

    def test_only_visible_number_hints_follow_live_edits(self):
        version, token = self.store.change(self.first, "publish", {"version": 1})
        hint = self.store.public(token)["edits"][self.guessed]["numberHint"]
        status_only = self.edited | {"dismissed": False}
        version, _ = self.store.change(
            self.first, self.guessed, {"version": version, "value": status_only}
        )
        update = self.store.public(token, version - 1)["edits"][self.guessed]
        self.assertEqual(update["numberHint"], hint)
        self.assertFalse(update["number"])
        self.assertFalse(update["size"])
        other = next(
            p["uid"]
            for p in self.plan["plots"]
            if not p.get("number") and not p.get("suggestNumber")
        )
        version, _ = self.store.change(
            self.first,
            other,
            {"version": version, "value": status_only | {"number": "0" + hint}},
        )
        update = self.store.public(token, version - 1)["edits"]
        self.assertNotIn("numberHint", update[self.guessed])
        self.assertEqual(update[other]["number"], "0" + hint)
        version, _ = self.store.change(
            self.first, other, {"version": version, "value": None}
        )
        self.assertEqual(
            self.store.public(token, version - 1)["edits"][self.guessed]["numberHint"],
            hint,
        )
        version, _ = self.store.change(
            self.first,
            self.guessed,
            {"version": version, "value": status_only | {"number": hint}},
        )
        confirmed = self.store.public(token, version - 1)["edits"][self.guessed]
        self.assertEqual(confirmed["number"], hint)
        self.assertNotIn("numberHint", confirmed)

    def test_revocation_and_republication(self):
        version, token = self.store.change(self.first, "publish", {"version": 1})
        version, _ = self.store.change(self.first, "unpublish", {"version": version})
        self.assertIsNone(self.store.admin(self.first)[3])
        _, replacement = self.store.change(self.first, "publish", {"version": version})
        self.assertNotEqual(replacement, token)
        for since in (None, 2):
            with self.assertRaises(Problem) as e:
                self.store.public(token, since)
            self.assertEqual(e.exception.status, 404)
        self.assertTrue(self.store.public(replacement))

    def test_stale_edits_and_publishing_are_blocked(self):
        self.store.change(
            self.first, self.guessed, {"version": 1, "value": self.edited}
        )
        for action in (self.guessed, "publish"):
            with self.assertRaises(Problem) as e:
                self.store.change(self.first, action, {"version": 1, "value": None})
            self.assertEqual(e.exception.status, 409)
        self.assertEqual(
            self.store.admin(self.first)[1:], ({self.guessed: self.edited}, 2, None)
        )

    def test_invalid_edits_are_atomic(self):
        for bad in (
            {"number": "017"},
            {"status": "Unknown"},
            {"number": "~34"},
            {"details": "x" * 401},
            {"price": 3},
        ):
            with self.subTest(bad=bad), self.assertRaises(Problem):
                self.store.change(
                    self.first, self.guessed, {"version": 1, "value": self.edited | bad}
                )
        with self.assertRaises(Problem):
            self.store.change(
                self.first, "missing", {"version": 1, "value": self.edited}
            )
        with self.assertRaises(Problem):
            self.store.create("  ", self.plan)
        self.assertEqual(self.store.admin(self.first)[1:], ({}, 1, None))

    def test_public_listener_defaults_to_local_and_validates_configuration(self):
        with patch.dict("os.environ", {}, clear=True):
            self.assertEqual(public_config(), ("127.0.0.1", "http://127.0.0.1:8732"))
        with patch.dict("os.environ", {"PLOT_LAN_IP": "192.168.1.7"}, clear=True):
            self.assertEqual(
                public_config(), ("192.168.1.7", "http://192.168.1.7:8732")
            )
        with patch.dict(
            "os.environ",
            {"PLOT_PUBLIC_ORIGIN": "https://plots.example.com/"},
            clear=True,
        ):
            self.assertEqual(
                public_config(), ("127.0.0.1", "https://plots.example.com")
            )
        for env in (
            {"PLOT_LAN_IP": "0.0.0.0"},
            {"PLOT_PUBLIC_ORIGIN": "http://example.com"},
            {"PLOT_PUBLIC_ORIGIN": "https://example.com/p"},
        ):
            with (
                patch.dict("os.environ", env, clear=True),
                self.assertRaises(ValueError),
            ):
                public_config()


class PlotViewersTests(unittest.TestCase):
    def setUp(self):
        self.views = PlotViewers()
        self.first = "a" * 32
        self.second = "b" * 32
        self.plot = "1" * 16

    def view(self, tab, seq, plot=None, link="shared", visitor=None):
        uid = self.plot if plot is None else plot
        return self.views.update(link, visitor, f"{tab}:{seq}:{uid}")

    def test_distinct_browsers_per_plot_and_link(self):
        self.assertEqual(self.view(self.first, 1, visitor="A"), 1)
        self.assertEqual(self.view(self.second, 1, visitor="A"), 1)
        self.assertEqual(self.view("c" * 32, 1, visitor="B"), 2)
        self.assertEqual(self.view(self.first, 2, visitor="A"), 2)
        self.assertEqual(self.view(self.first, 1, link="other", visitor="C"), 1)
        self.assertEqual(self.view("c" * 32, 2, "2" * 16, visitor="B"), 1)
        self.assertEqual(self.view(self.first, 3, visitor="A"), 1)

    def test_close_and_stale_heartbeats(self):
        self.assertEqual(self.view(self.first, 1), 1)
        self.assertEqual(self.view(self.second, 1), 2)
        self.assertIsNone(self.view(self.first, 3, "-"))
        self.assertIsNone(self.view(self.first, 2))
        self.assertEqual(self.view(self.second, 2), 1)
        self.assertIsNone(self.views.update("shared", None, "invalid"))

    def test_silent_viewers_expire(self):
        with patch("server.time.monotonic", side_effect=[0, 1, 9, 10]):
            self.assertEqual(self.view(self.first, 1), 1)
            self.assertEqual(self.view(self.second, 1), 2)
            self.assertEqual(self.view(self.second, 2), 2)
            self.assertEqual(self.view(self.second, 3), 1)
