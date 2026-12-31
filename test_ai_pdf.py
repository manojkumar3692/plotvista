"""No external requests or account credentials are used by these tests."""

import json
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

import ai_pdf
from convert import Skip, prepare
from projects import Projects, encode
from test_layout import grid, vector_sheet


def failed_sheet():
    # Unlabelled fills with a road and park. No regular grid or numbered lots.
    return vector_sheet(
        b"10 10 50 60 re f 60 10 50 60 re f 10 70 100 20 re f "
        b"10 90 100 30 re f", 0
    )


def item(index, number="", size="", kind="plot"):
    return dict(id=index, kind=kind, number=number, size=size)


class AIFallback(unittest.TestCase):
    def setUp(self):
        self.lock = threading.Lock()
        self.key = self.enterContext(patch("ai_pdf.api_key", return_value="test-only"))
        self.http = self.enterContext(patch("ai_pdf.http.client.HTTPSConnection"))
        self.enterContext(patch("reference.page_crop"))

    def upload(self, pdf):
        return ai_pdf.prepare_upload(pdf, self.lock)

    def respond(self, regions, status="completed"):
        reply = self.http.return_value.getresponse.return_value
        reply.status = 200
        reply.read.return_value = json.dumps({
            "status": status, "output": [{"type": "message", "content": [
                {"type": "output_text", "text": json.dumps({"regions": regions})}
            ]}]
        }).encode()

    def test_uncertain_image_uses_normalized_frame_only_when_enabled(self):
        data = Path("clear.png").read_bytes()
        self.respond([item(0, "A1")])
        with patch("raster.reader", return_value=lambda *a, **kw: ([], 0)):
            local = ai_pdf.prepare_upload(data, self.lock, image=True, local_only=True)
            self.http.assert_not_called()
            plan = ai_pdf.prepare_upload(data, self.lock, image=True)
        self.http.assert_called_once()
        payload = json.loads(self.http.return_value.request.call_args.args[2])
        source, prompt = payload["input"][0]["content"]
        self.assertEqual(source["type"], "input_image")
        self.assertEqual(source["image_url"], plan["reference"]["url"])
        context = json.loads(prompt["text"])
        self.assertTrue(all(0 < v < 1 for v in context["regions"][0]["box"]))
        self.assertEqual(plan["plots"][0].pop("aiSuggestion")["number"], "A1")
        self.assertEqual(local["plots"], plan["plots"])

    def test_clean_pdf_makes_no_paid_request(self):
        labels = b""
        for i, (x, y) in enumerate([(45, 145), (145, 145), (45, 55), (145, 55)], 1):
            labels += f"BT /F1 8 Tf {x} {y} Td (Plot {i}) Tj ET ".encode()
            labels += f"BT /F1 8 Tf {x} {y-15} Td (30 x 40 ft) Tj ET ".encode()
        plan = self.upload(grid(extra=labels))
        self.assertTrue(all(p.get("number") and p.get("size") for p in plan["plots"]))
        self.http.assert_not_called()

    def test_no_key_preserves_local_success_and_original_failure(self):
        self.key.return_value = ""
        self.assertEqual(len(self.upload(grid())["plots"]), 4)
        with self.assertRaises(Skip) as before:
            prepare(failed_sheet())
        with self.assertRaises(Skip) as after:
            self.upload(failed_sheet())
        self.assertEqual(str(before.exception), str(after.exception))
        self.http.assert_not_called()

    def test_unusable_inputs_are_never_sent(self):
        for pdf in [b"invalid", vector_sheet(b"20 20 m 90 60 l S", 0)]:
            with self.assertRaises(Skip):
                self.upload(pdf)
        self.http.assert_not_called()

    def test_local_only_skips_configured_key_for_both_paths(self):
        ai_pdf.prepare_upload(grid(), self.lock, local_only=True)
        with self.assertRaises(Skip):
            ai_pdf.prepare_upload(failed_sheet(), self.lock, local_only=True)
        self.http.assert_not_called()
        self.key.assert_not_called()

    def test_uncertainty_keeps_local_geometry_and_confirmed_fields(self):
        pdf = grid(extra=b"BT /F1 10 Tf 45 150 Td (Plot 7) Tj ET")
        baseline = prepare(pdf)["plots"]
        index = next(i for i, r in enumerate(baseline) if r.get("number"))
        self.respond([item(index, "999", "30 x 40 ft")])
        plan = self.upload(pdf)
        row = plan["plots"][index]
        self.assertEqual(row["number"], 7)
        self.assertEqual(row["aiSuggestion"], {"size": "30 x 40 ft"})
        self.assertNotIn("size", row)
        self.assertEqual([p["uid"] for p in baseline], [p["uid"] for p in plan["plots"]])
        self.assertNotIn("test-only", encode(plan))
        self.http.assert_called_once_with("api.openai.com", timeout=30)
        method, path, body, headers = self.http.return_value.request.call_args.args
        self.assertEqual((method, path), ("POST", "/v1/responses"))
        self.assertFalse(json.loads(body)["store"])
        self.assertNotIn("test-only", body)
        self.assertEqual(headers["Authorization"], "Bearer test-only")

    def test_failed_import_recovers_only_existing_shapes_with_private_hints(self):
        self.respond([item(0, "A1", "30 x 40 ft"), item(1, "A2"),
                      item(2, kind="road"), item(3, kind="park")])
        plan = self.upload(failed_sheet())
        self.assertTrue(plan["aiRecovered"])
        self.assertEqual([len(plan[k]) for k in ("plots", "roads", "parks")], [2, 1, 1])
        self.assertEqual(plan["plots"][0]["aiSuggestion"]["number"], "A1")
        self.assertTrue(all("inset" in p and "number" not in p for p in plan["plots"]))
        with tempfile.TemporaryDirectory() as d:
            store = Projects(Path(d)/"check.db", {**plan, "title": "Example"})
            pid = store.create("AI draft", plan)
            _, token = store.change(pid, "publish", {"version": 1})
            public = store.public(token)
            self.assertTrue(all(not r["number"] and not r["size"] for r in public["edits"].values()))
            self.assertNotIn("aiSuggestion", encode(public))
            self.assertNotIn("aiRecovered", encode(public))

    def test_invalid_results_do_not_replace_or_partially_change_drafts(self):
        for regions in [[item(0, "3"), item(999, "4")], [item(0,"1"), item(0,"2")],
                        [item(0,"01"), item(1,"1")], [item(0,"<bad>", "call me")]]:
            self.respond(regions)
            self.assertFalse(any("aiSuggestion" in p for p in self.upload(grid())["plots"]))
        self.respond([item(0, "3")], status="incomplete")
        self.assertFalse(any("aiSuggestion" in p for p in self.upload(grid())["plots"]))

    def test_timeout_and_rate_limit_do_not_break_existing_behavior(self):
        self.http.return_value.getresponse.return_value.status = 429
        self.assertEqual(len(self.upload(grid())["plots"]), 4)
        self.http.return_value.request.side_effect = TimeoutError
        self.assertEqual(len(self.upload(grid())["plots"]), 4)
        with self.assertRaises(Skip):
            self.upload(failed_sheet())
        self.assertEqual(self.http.call_count, 3)

    def test_out_of_bounds_or_disconnected_recovery_is_rejected(self):
        for result in [[item(0), item(99)], [item(0), item(3)]]:
            self.respond(result)
            with self.assertRaises(Skip):
                self.upload(failed_sheet())
