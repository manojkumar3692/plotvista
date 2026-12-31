"""Filled-lot regressions and an optional independent check against the two-acre plan."""

import os
import unittest
from pathlib import Path

import shapely as geo

from convert import Skip, prepare
from landscape import decorate
from test_layout import vector_sheet


def example(rotation=0, duplicate=False, overlap=False, clip=True):
    # Two adjoining lots and a trapezoid. Road between the park and all lots.
    # The unrelated box at the far right must not become plot 90.
    return vector_sheet(
        (b"0 0 280 220 re W n " if clip else b"")
        + b"10 10 50 60 re f BT /F1 9 Tf 25 40 Td (11) Tj ET "
        + (b"55" if overlap else b"60")
        + b" 10 50 60 re f BT /F1 9 Tf 80 40 Td (12) Tj ET "
        + b"110 10 m 150 10 l 160 70 l 110 70 l h f "
        + b"BT /F1 9 Tf 130 40 Td (" + (b"12" if duplicate else b"13") + b") Tj ET "
        + b"10 70 150 30 re f BT /F1 9 Tf 60 80 Td (ROAD) Tj ET "
        + b"10 100 70 60 re f BT /F1 9 Tf 25 130 Td (PARK) Tj ET "
        + b"210 10 40 40 re f BT /F1 9 Tf 220 25 Td (90) Tj ET",
        rotation,
    )


class FilledChecks(unittest.TestCase):
    def test_independent_polygons_and_detached_table(self):
        for rotation in (0, 90, 180, 270):
            for clip in (True, False):
                with self.subTest(rotation=rotation, clip=clip):
                    plan = prepare(example(rotation, clip=clip))
                    self.assertEqual({r["number"] for r in plan["plots"]}, {11, 12, 13})
                    self.assertEqual(len(plan["parks"]), 1)
                    self.assertEqual(len(plan["roads"]), 1)
                    self.assertTrue(all("size" not in r for r in plan["plots"]))
                    third = next(r for r in plan["plots"] if r["number"] == 13)
                    shape = geo.Polygon(third["shape"][0])
                    self.assertLess(shape.area, shape.envelope.area)

    def test_duplicate_numbers_do_not_merge_outlines(self):
        rows = prepare(example(duplicate=True))["plots"]
        self.assertEqual(len(rows), 3)
        self.assertEqual([r["number"] for r in rows if "number" in r], [11])

    def test_overlapping_plots_are_not_imported(self):
        with self.assertRaises(Skip):
            prepare(example(overlap=True))

    @unittest.skipUnless(os.getenv("TWO_ACRE_PLAN"), "Provide the 2-acre PDF")
    def test_two_acre_sheet(self):
        plan = decorate(prepare(Path(os.environ["TWO_ACRE_PLAN"]).read_bytes()))
        rows = plan["plots"]
        self.assertEqual(len(rows), 40)
        self.assertEqual(len({r["uid"] for r in rows}), 40)
        by_id = {r["number"]: r for r in rows}
        self.assertEqual(set(by_id), set(range(1, 41)))
        # Source columns, in feet from the lower left. Each inner road
        # interrupts a column after its fifth lot.
        columns = [(0, 1, 8), (70, 9, 13), (110, 14, 18),
                   (180, 19, 25), (220, 26, 32), (290, 33, 40)]
        pieces = []
        for left, first, last in columns:
            bottom = 0
            for number in range(first, last + 1):
                if number in (24, 31):
                    bottom += 30
                height = 54 if number in (1, 24, 31, 33) else 30
                row = by_id[number]
                self.assertEqual((row["size"], row["unit"]), ([height, 40], "ft"))
                poly = geo.Polygon(row["shape"][0])
                self.assertTrue(poly.contains(geo.Point(row["anchor"])))
                self.assertTrue(row["inset"])
                expected = geo.box((left - 165) * .3048, (132 - bottom - height) * .3048,
                                   (left + 40 - 165) * .3048, (132 - bottom) * .3048)
                self.assertLess(poly.hausdorff_distance(expected), .001)
                pieces.append(poly)
                bottom += height
        for kind, sqft in (("parks", 6720), ("roads", 28560)):
            self.assertEqual(len(plan[kind]), 1)
            region = plan[kind][0]
            poly = geo.Polygon(region[0], region[1:])
            self.assertAlmostEqual(poly.area / .3048**2, sqft, delta=1)
            pieces.append(poly)
        union = geo.union_all(pieces)
        self.assertAlmostEqual(union.area, sum(p.area for p in pieces), places=5)
        self.assertAlmostEqual(union.area / .3048**2, 87120, delta=1)
        self.assertTrue(union.equals(geo.Polygon(plan["site"][0][0])))
        self.assertTrue(plan["trees"] and plan["dashes"])
