"""Image-only imports. All external model requests are intercepted."""
import io
import os
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

import pypdfium2 as pdf
import shapely as geo
from PIL import Image, ImageDraw

from ai_pdf import prepare_upload
from convert import Skip


class ScanTests(unittest.TestCase):
    def setUp(self):
        self.lock = threading.Lock()
        self.enterContext(patch("ai_pdf.api_key", return_value="test"))
        self.ask = self.enterContext(patch("ai_pdf.request_regions", return_value=[]))

    def test_skewed_grid_and_blank_page(self):
        im = Image.new("RGB", (900, 600), "white")
        with patch("raster.reader", return_value=lambda *a, **kw: ([], 0)):
            buf = io.BytesIO()
            im.save(buf, "PNG")
            with self.assertRaises(Skip):
                prepare_upload(buf.getvalue(), self.lock, image=True)
            draw = ImageDraw.Draw(im)
            for x in [150, 350, 550]:
                for y in [100, 300]:
                    draw.rectangle((x, y, x+200, y+200), outline="#999999", width=3)
            buf = io.BytesIO()
            im.rotate(3, fillcolor="white").save(buf, "PDF")
            plan = prepare_upload(buf.getvalue(), self.lock, local_only=True)
            self.assertTrue(plan["scanned"])
            self.assertEqual(len(plan["plots"]), 6)
            self.assertFalse(any(r.get("number") for r in plan["plots"]))
        self.ask.assert_not_called()

    def check_layout(self, path, width, height, columns, tall, gaps):
        with pdf.PdfDocument(Path(path).read_bytes()) as document:
            page = document[0]
            im = page.render(scale=3000/page.get_width()).to_pil().convert("RGB")
        for fmt in ("PNG", "JPEG", "PDF"):
            with self.subTest(format=fmt):
                buf = io.BytesIO()
                im.save(buf, fmt, quality=88, resolution=180)
                plan = prepare_upload(buf.getvalue(), self.lock, image=fmt != "PDF")
                self.ask.assert_not_called()
                self.assertEqual(bool(plan.get("scanned")), fmt == "PDF")
                self.assertTrue(plan["reference"]["url"].startswith("data:image/jpeg;"))
                count = columns[-1][-1]
                self.assertEqual(plan["printedTotal"], count)
                self.assertEqual(len(plan["plots"]), count)
                self.assertEqual(len({p["uid"] for p in plan["plots"]}), count)
                rows = {p["number"]: p for p in plan["plots"]}
                self.assertEqual(set(rows), set(range(1, count+1)))
                self.assertTrue(plan["roads"])
                self.assertEqual(len(plan["parks"]), 1)
                site, = plan["site"]
                x, y, X, Y = geo.Polygon(site[0]).bounds
                polygons = []
                # Dimensions in feet measured from the lower left of each source.
                for left, start, end in columns:
                    bottom = 0
                    for number in range(start, end+1):
                        row = rows[number]
                        bottom += gaps.get(number, 0)
                        h = tall.get(number, 30)
                        self.assertEqual(row["size"], sorted([40, h]))
                        poly = geo.Polygon(row["shape"][0])
                        polygons.append(poly)
                        a, b, c, d = poly.bounds
                        actual = ((a-x)*width/(X-x), (Y-d)*height/(Y-y),
                                  (c-x)*width/(X-x), (Y-b)*height/(Y-y))
                        for val, expected in zip(actual, (left, bottom, left+40, bottom+h)):
                            self.assertAlmostEqual(val, expected, delta=1.5, msg=f"plot {number}")
                        bottom += h
                self.assertAlmostEqual(geo.union_all(polygons).area,
                                       sum(p.area for p in polygons), places=5)

    @unittest.skipUnless(os.getenv("TWO_ACRE_PLAN"), "Set TWO_ACRE_PLAN")
    def test_two_acre(self):
        self.check_layout(os.environ["TWO_ACRE_PLAN"], 330, 264,
                          [(0,1,8),(70,9,13),(110,14,18),(180,19,25),(220,26,32),(290,33,40)],
                          dict.fromkeys([1,24,31,33], 54), {24:30, 31:30})

    @unittest.skipUnless(os.getenv("FIVE_ACRE_PLAN"), "Set FIVE_ACRE_PLAN")
    def test_five_acre(self):
        self.check_layout(os.environ["FIVE_ACRE_PLAN"], 440, 495,
                          [(0,1,16),(70,17,31),(110,32,46),(180,47,55),
                           (220,56,64),(290,65,79),(330,80,94),(400,95,110)],
                          dict.fromkeys([1,25,40,73,88,95], 45),
                          {25:30,40:30,73:30,88:30,55:225,64:225})
