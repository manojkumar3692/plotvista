"""Geometry, alignment and metadata regression tests for the supplied example."""

import base64
import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import cv2
import numpy as np
import shapely as geo
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

import convert
from convert import Skip, dimensions, prepare
from landscape import decorate
from projects import Projects
from raster import raster
from row_rules import apply_rules


class LayoutChecks(unittest.TestCase):
    def setUp(self):
        self.face = geo.box(0, 0, 9.1, 12.2)
        self.width = ("9.1", geo.Point(4.5, 0.7), (1, 0))
        self.length = ("12.2", geo.Point(0.7, 5), (0, 1))

    def test_both_dimensions_required(self):
        self.assertEqual(dimensions(self.face, [self.width, self.length]), [9.1, 12.2])
        for labels in [
            [],
            [self.width],
            [self.width, self.width],
            [self.width, ("11.0", *self.length[1:])],
        ]:
            self.assertIsNone(dimensions(self.face, labels))
        self.assertIsNone(
            dimensions(
                geo.Polygon([(0, 0), (9.1, 0), (8, 12.2), (0, 12.2)]),
                [self.width, self.length],
            )
        )

    def test_nonpdf(self):
        with self.assertRaises(Skip):
            prepare(b"invalid file")

    def test_raster_dimensions_and_ambiguity(self):
        def word(x, y, text, c=0.99):
            return ([[x, y], [x + 80, y], [x + 80, y + 18], [x, y + 18]], text, c)

        labels = []
        for i in range(5):
            labels.extend(
                [
                    word(80 + 228 * i, 130, "Plot " + str(i + 1)),
                    word(80 + 228 * i, 190, "30 x 40 ft"),
                ]
            )
        # Ambiguous, low-confidence and missing sizes are excluded.
        labels.append(word(80, 230, "32 x 40 ft"))
        labels[3] = word(308, 190, "30 x 40 ft", 0.7)
        labels.pop(5)
        with patch("raster.reader", return_value=lambda *a, **kw: (labels, None)):
            result = raster(Path(__file__).with_name("clear.png").read_bytes())
            self.assertEqual(len(result["plots"]), 10)
            self.assertEqual(
                {p["number"] for p in result["plots"] if p.get("unit") == "ft"}, {4, 5}
            )
            labels.clear()
            bare = raster(Path(__file__).with_name("clear.png").read_bytes())
            self.assertEqual(
                [p["uid"] for p in result["plots"]], [p["uid"] for p in bare["plots"]]
            )
            self.assertFalse(any("number" in p or "size" in p for p in bare["plots"]))

    def test_bundled_layout(self):
        plan = json.loads(Path(__file__).with_name("scene.json").read_text())
        self.check_plan(plan)

    def test_outlines_align_with_pdf_ink(self):
        plan = json.loads(Path(__file__).with_name("scene.json").read_text())
        ref = plan.get("reference")
        if not ref:
            self.skipTest("No Poppler reference available")
        raw = base64.b64decode(ref["url"].split(",")[1])
        gray = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_GRAYSCALE)
        # One sample per source pixel. This checks alignment only, not ownership.
        dist = cv2.distanceTransform((gray >= 200).astype("uint8"), cv2.DIST_L2, 5)
        for shape in plan["site"] + [p["shape"] for p in plan["plots"]]:
            for ring in shape:
                points = (np.array(ring) - [ref["x"], ref["y"]]) * [
                    gray.shape[1] / ref["width"],
                    gray.shape[0] / ref["height"],
                ]
                for a, b in zip(points, np.roll(points, -1, axis=0)):
                    x, y = (
                        np.linspace(
                            a, b, int(np.linalg.norm(a - b)) + 1, endpoint=False
                        )
                        .astype(int)
                        .T
                    )
                    self.assertLessEqual(dist[y, x].max(), 1.5)

    def check_plan(self, plan):
        plots = plan["plots"]
        self.assertEqual(
            (len(plots), len(plan["site"]), len(plan["other"])), (655, 2, 23)
        )
        self.assertEqual(len({p["uid"] for p in plots}), 655)
        index = {p["number"]: p for p in plots if "number" in p}
        self.assertEqual(len(index), 329)
        self.assertEqual(sum("size" in p for p in plots), 236)
        self.assertEqual(sum("suggestNumber" in p for p in plots), 318)
        self.assertEqual(sum("suggestSize" in p for p in plots), 83)
        self.assertTrue(
            all(not ("number" in p and "suggestNumber" in p) for p in plots)
        )
        self.assertTrue(all(not ("size" in p and "suggestSize" in p) for p in plots))
        self.assertEqual(index[17]["size"], [9.1, 14.5])
        self.assertEqual(index[17]["method"], "shared")
        self.assertEqual(index[33]["suggestSize"], [9.1, 12.2])
        self.assertNotIn("size", index[36])
        self.assertNotEqual(index[374]["uid"], index[377]["uid"])

        def shape(p):
            return geo.Polygon(p[0], p[1:])

        self.assertGreater(
            shape(index[374]["shape"]).intersection(shape(index[377]["shape"])).length,
            1,
        )
        regions = [shape(p["shape"]) for p in plots]
        for p, g in zip(plots, regions):
            self.assertTrue(g.is_valid and g.contains(geo.Point(p["anchor"])))
        all_plots = geo.union_all(regions)
        self.assertAlmostEqual(all_plots.area, sum(g.area for g in regions), places=6)
        exterior = geo.union_all([shape(p) for p in plan["site"]])
        self.assertLess(all_plots.difference(exterior).area, 1e-5)
        other = [shape(p["shape"]) for p in plan["other"]]
        for key in ["parks", "roads"]:
            other.extend(shape(p) for p in plan[key])
        self.assertLess(all_plots.intersection(geo.union_all(other)).area, 1e-5)
        self.assertAlmostEqual(plan["outlineArea"], exterior.area, places=2)
        self.assertEqual(plan["declaredArea"], 128446)

    @unittest.skipUnless(
        os.getenv("CAD_PLAN"), "Provide the original PDF to exercise its reader"
    )
    def test_no_numbers_sizes_or_legend_preserves_original_outlines(self):
        data = Path(os.environ["CAD_PLAN"]).read_bytes()
        plan = prepare(data)
        self.check_plan(plan)
        _scale, _total, segments, labels = convert.read_pdf(data)
        # Keep land-use tags like PARK and SHOP, remove every residential number and length.
        stripped = {
            **labels,
            convert.PLOT: [r for r in labels[convert.PLOT] if not r[0].isdigit()],
            convert.DIM: [],
        }
        blank = convert.layered_plan(None, None, segments, stripped)
        self.assertEqual(plan["site"], blank["site"])
        self.assertEqual(
            [p["shape"] for p in plan["plots"]], [p["shape"] for p in blank["plots"]]
        )
        self.assertTrue(all(set(p) == {"shape"} for p in blank["plots"]))
        for s, pt, _ in labels[convert.PLOT]:
            if s.isdigit():
                (p,) = [p for p in plan["plots"] if p.get("number") == int(s)]
                self.assertTrue(geo.Polygon(p["shape"][0], p["shape"][1:]).contains(pt))

    def test_plain_pdf_and_rotation(self):
        for rotation in (0, 90, 180, 270):
            with self.subTest(rotation=rotation):
                plan = prepare(grid(rotation=rotation))
                self.assertEqual(len(plan["plots"]), 4)
                self.assertEqual(len(plan["site"]), 1)
                self.assertTrue(
                    all("number" not in p and "size" not in p for p in plan["plots"])
                )
                self.assertTrue(any(len(p["shape"][0]) == 5 for p in plan["plots"]))
                self.assertEqual(decorate(plan)["trees"], [])

    def test_plain_pdf_read_independent_labels(self):
        plan = prepare(
            grid(
                extra=b"BT /F1 10 Tf 45 150 Td (Plot 7) Tj ET BT /F1 10 Tf 45 125 Td (30 x 40 ft) Tj ET BT /F1 10 Tf 45 55 Td (Plot 8) Tj ET"
            )
        )
        numbered = {p["number"]: p for p in plan["plots"] if p.get("number")}
        self.assertEqual(set(numbered), {7, 8})
        self.assertEqual(numbered[7]["size"], [30, 40])
        self.assertEqual(numbered[7]["unit"], "ft")
        self.assertNotIn("size", numbered[8])

    def test_open_lines_rejected(self):
        with self.assertRaises(Skip):
            prepare(grid(broken=True))

    def test_single_clip_preserves_grid_and_plot_ids(self):
        label = b"BT /F1 10 Tf 45 150 Td (Plot 7) Tj ET"
        for rotation in (0, 90, 180, 270):
            expected = prepare(grid(extra=label, rotation=rotation))
            for clip in (b"0 0 280 220 re W n ", b"0 0 280 220 re W* n "):
                with self.subTest(rotation=rotation, clip=clip):
                    with self.assertLogs("plotvista.pdf", "INFO") as logs:
                        plan = prepare(grid(extra=label, rotation=rotation, prefix=clip))
                    self.assertEqual(plan["plots"], expected["plots"])
                    self.assertEqual(plan["site"], expected["site"])
                    self.assertIn("fallback=plain-grid", str(logs.output))
                    self.assertNotIn("Plot 7", str(logs.output))

    def test_clipping_cannot_expose_hidden_or_broken_lines(self):
        for prefix in (
            b"0 0 225 220 re W n ",  # translated grid extends to x=230
            b"0 0 280 220 re 20 20 10 10 re W* n ",
            b"0 0 280 220 re W n 0 0 280 220 re W n ",
        ):
            with self.subTest(prefix=prefix), self.assertRaises(Skip):
                prepare(grid(prefix=prefix))
        with self.assertRaises(Skip):
            prepare(grid(prefix=b"0 0 280 220 re W n ", broken=True))

    def test_clipped_grid_can_publish_without_numbers_or_sizes(self):
        plan = decorate(prepare(grid(prefix=b"0 0 280 220 re W n ")))
        self.assertEqual(len(plan["plots"]), 4)
        self.assertTrue(all(p["inset"] and p["anchor"] for p in plan["plots"]))
        with tempfile.TemporaryDirectory() as folder:
            store = Projects(Path(folder) / "test.sqlite3", {**plan, "title": "Demo"})
            pid = store.create("Incomplete", plan)
            _, token = store.change(pid, "publish", {"version": 1})
            public = store.public(token)
            self.assertEqual(len(public["plan"]["plots"]), 4)
            for row in public["edits"].values():
                self.assertEqual((row["number"], row["size"], row["status"]), ("", "", "Available"))

    def test_brochure_stays_on_primary_reader(self):
        with patch("plain_pdf.grid_plan", side_effect=AssertionError):
            self.assertTrue(prepare(brochure())["plots"])
            with self.assertRaises(Skip):
                prepare(brochure(broken=True))


def grid(extra=b"", rotation=0, broken=False, prefix=b""):
    return vector_sheet(
        prefix + b"q 1 0 0 1 10 5 cm 20 20 m 220 20 l 220 175 l 195 200 l 20 200 l h S 120 20 m 120 200 l S 20 110 m "
        + (b"211" if broken else b"220")
        + b" 110 l S "
        + extra
        + b" Q",
        rotation,
    )


def brochure(labels=True, broken=False, duplicate=False, rotation=0):
    # A separate curve, a site, two masked blocks and a table outside the map.
    # One cut overhangs its mask and another is painted after restoring state.
    body = (
        b"q 192 178 m 220 178 210 190 192 190 c h f Q "
        b"0.3 g 10 10 160 160 re f 1 g "
        b"q 20 20 60 100 re W* n 50 12 m 50 130 l S "
        b"q 1 0 0 1 0 10 cm 20 60 m 80 60 l S Q Q "
        b"q 100 20 60 100 re W n 130 20 m 130 120 l S Q "
        b"100 70 m " + (b"143" if broken else b"160") + b" 70 l S "
        b"0 g BT /F1 7 Tf 72 140 Td (Road) Tj ET "
    )
    if labels:
        for n, (x, y) in enumerate(
            (
                (30, 40),
                (60, 90),
                (30, 90),
                (60, 40),
                (112, 40),
                (140, 40),
                (112, 90),
                (140, 90),
            ),
            1,
        ):
            if duplicate and n == 8:
                n = 7
            body += f"BT /F1 7 Tf {x} {y} Td ({n}) Tj ET ".encode()
        body += (
            b"BT /F1 8 Tf 195 158 Td (SQ.FEET) Tj ET "
            b"BT /F1 8 Tf 190 135 Td (1-7 1500.00 3.44) Tj ET "
            b"BT /F1 8 Tf 190 120 Td (7 1440.00 3.30) Tj ET "
            b"BT /F1 8 Tf 190 105 Td (8 2800.00 6.42) Tj ET "
        )
    return vector_sheet(body, rotation)


class BrochureChecks(unittest.TestCase):
    def test_clip_and_area_review(self):
        plan = prepare(brochure())
        by_number = {row["number"]: row for row in plan["plots"]}
        self.assertEqual(set(by_number), set(range(1, 9)))
        self.assertEqual(len(plan["roads"]), 1)
        for n in range(1, 7):
            self.assertEqual(by_number[n]["size"], [1500])
            self.assertEqual(by_number[n]["unit"], "sq ft")
        self.assertIn("Conflicting", by_number[7]["review"])
        self.assertIn("2800", by_number[8]["review"])
        for n in [7, 8]:
            self.assertNotIn("size", by_number[n])

    def test_clipped_plots_without_numbers(self):
        for angle in (0, 90, 180, 270):
            plan = prepare(brochure(labels=False, rotation=angle))
            self.assertEqual(len(plan["plots"]), 8)
            self.assertTrue(all("number" not in p for p in plan["plots"]))

    def test_duplicate_numbers_left_for_review(self):
        plots = prepare(brochure(duplicate=True))["plots"]
        self.assertEqual(sum("number" not in p for p in plots), 2)

    def test_gap_in_divider_is_not_filled_from_numbers(self):
        with self.assertRaises(Skip):
            prepare(brochure(broken=True))

    @unittest.skipUnless(os.getenv("BROCHURE_PLAN"), "Provide the Siruvani Avenue PDF")
    def test_brochure_source(self):
        plan = decorate(prepare(Path(os.environ["BROCHURE_PLAN"]).read_bytes()))
        self.assertEqual(len(plan["parks"]), 2)
        self.assertTrue(plan["dashes"] and plan["trees"])
        self.assertEqual(len(plan["plots"]), 272)
        self.assertEqual(
            {row.get("number") for row in plan["plots"]}, set(range(1, 273))
        )
        self.assertEqual(sum("size" in p for p in plan["plots"]), 260)
        self.assertEqual(sum("review" in p for p in plan["plots"]), 12)
        land = (
            [p["shape"] for p in plan["plots"] + plan["other"]]
            + plan["roads"]
            + plan["parks"]
        )
        pieces = [geo.Polygon(p[0], p[1:]) for p in land]
        self.assertTrue(all(p.is_valid for p in pieces))
        self.assertAlmostEqual(
            geo.union_all(pieces).area, sum(p.area for p in pieces), places=5
        )


def vector_sheet(body, rotation):
    writer = PdfWriter()
    page = writer.add_blank_page(width=280, height=220)
    page.rotate(rotation)
    font = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        }
    )
    page[NameObject("/Resources")] = DictionaryObject(
        {
            NameObject("/Font"): DictionaryObject(
                {NameObject("/F1"): writer._add_object(font)}
            )
        }
    )
    stream = DecodedStreamObject()
    stream.set_data(body)
    page[NameObject("/Contents")] = writer._add_object(stream)
    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


class RowChecks(unittest.TestCase):
    def row(self, widths, ids, extra=None, road=None, printed=None, custom=None):
        faces = []
        x = 0
        for width in widths:
            faces.append(geo.box(x, 0, x + width, 12))
            x += width
        if custom:
            for i, face in custom.items():
                faces[i] = face
        models = {i: ({"number": n} if n else {}) for i, n in enumerate(ids)}
        dims = {
            0: [
                ("9.0", geo.Point(4.5, 0.9), (1, 0)),
                ("12.0", geo.Point(8.1, 6), (0, 1)),
            ]
        }
        dims.update(extra or {})
        roads = road or [geo.box(-10, -5, x + 20, 0)]
        apply_rules(faces, models, dims, roads, printed or set(ids))
        return models

    def test_one_printed_pair_can_support_a_repeated_row_in_both_directions(self):
        for ids in ([1, None, None, 4], [4, None, None, 1]):
            r = self.row([9, 9, 9, 9], ids)
            self.assertEqual(r[0]["method"], "printed")
            self.assertEqual(r[1]["number"], 2 if ids[0] == 1 else 3)
            self.assertEqual(r[1]["evidence"][1]["kind"], "shared")
            self.assertTrue(all(r[i]["size"] == [9, 12] for i in r))
            self.assertTrue(r[3]["suggested"])
            self.assertEqual(r[3]["evidence"][0]["source"], ids[0])

    def test_road_gap_stops_transfer(self):
        r = self.row(
            [9] * 4, [1, 2, 3, 4], road=[geo.box(-5, -4, 9, 0), geo.box(18, -4, 40, 0)]
        )
        self.assertNotIn("size", r[2])

    def test_conflicting_measurements_require_review(self):
        r = self.row(
            [9] * 3,
            [1, 2, 3],
            {
                2: [
                    ("9.1", geo.Point(22.5, 0.8), (1, 0)),
                    ("12.0", geo.Point(26, 6), (0, 1)),
                ]
            },
        )
        self.assertNotIn("size", r[1])
        self.assertEqual(r[2]["size"], [9.1, 12])

    def test_width_change_blocks_later_plots_and_small_changes_are_checked(self):
        for width in [7.6, 8.90]:
            r = self.row([9, width, 9], [1, 2, 3])
            self.assertNotIn("size", r[1])
            self.assertNotIn("size", r[2])

    def test_duplicate_or_inconsistent_number_sequence(self):
        for ids, printed in [([1, None, 4], {1, 4}), ([1, None, 3], {1, 2, 3})]:
            r = self.row([9] * 3, ids, printed=printed)
            self.assertNotIn("number", r[1])
            self.assertNotIn("size", r[1])

    def test_corner_and_taper_are_never_flattened(self):
        for shape in [
            geo.Polygon([(9, 0), (16.5, 0), (18, 1.5), (18, 12), (9, 12)]),
            geo.Polygon([(9, 0), (18, 0), (17, 12), (9, 12)]),
        ]:
            r = self.row([9] * 3, [1, 2, 3], custom={1: shape})
            self.assertIn("review", r[1])
            self.assertNotIn("size", r[1])
            self.assertNotIn("size", r[2])

    def test_numbering_stops_at_street_turn(self):
        corner = geo.Polygon([(9, 0), (18, 0), (18, 12), (9, 12)])
        final = geo.box(9, 12, 18, 24)
        r = self.row(
            [9, 9, 9],
            [1, None, 3],
            custom={1: corner, 2: final},
            road=[geo.box(0, -5, 18, 0), geo.box(18, 0, 23, 24)],
        )
        self.assertNotIn("number", r[1])
        self.assertNotIn("size", r[2])


if __name__ == "__main__":
    unittest.main()
