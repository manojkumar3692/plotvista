"""Experimental, conservative OCR for rectangular plan grids on light backgrounds."""

import io
import re
from collections import Counter
from functools import lru_cache
from statistics import median

import cv2
import numpy as np
import shapely as geo
from PIL import Image, ImageOps

from convert import LIMIT, identify, require, rings

ID = re.compile(r"(?:plot\s*(?:no\.?\s*)?#?\s*)?([1-9]\d{0,4})", re.IGNORECASE)
SIZE = re.compile(
    r"(\d{1,3}(?:\.\d{1,2})?)\s*(ft|m|'|′)?\s*[x×]\s*(\d{1,3}(?:\.\d{1,2})?)\s*(ft|m|'|′)",
    re.IGNORECASE,
)
GUIDE = "Upload a sharp, straight-on plan with closed rectangles on a light background. Numbers and dimensions are optional."


@lru_cache(maxsize=1)
def reader():
    import onnxruntime

    onnxruntime.disable_telemetry_events()
    from rapidocr_onnxruntime import RapidOCR

    return RapidOCR(intra_op_num_threads=2, inter_op_num_threads=1)


def rectangles(img):
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    _, mask = cv2.threshold(gray, 145, 255, cv2.THRESH_BINARY)
    contours, _ = cv2.findContours(mask, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    cells = []
    for contour in contours:
        x, y, w, h = cv2.boundingRect(contour)
        if (
            min(w, h) < 50
            or w * h > 0.7 * gray.size
            or cv2.contourArea(contour) < 0.95 * w * h
        ):
            continue
        if (
            len(cv2.approxPolyDP(contour, 0.018 * cv2.arcLength(contour, True), True))
            == 4
        ):
            cells.append(geo.box(x, y, x + w, y + h))
    # Keep the inner contour. The enclosing grid and sheet border are not plots.
    require(
        1 < len(cells) <= 1500, "Cannot identify a grid of closed, legible rectangles."
    )
    tree = geo.STRtree(cells)
    return [c for c in cells if len(tree.query(c, predicate="covers")) == 1]


def parse_size(match):
    a, u, b, v = match.groups()
    norm = lambda unit: "m" if unit.lower() == "m" else "ft"
    if u and norm(u) != norm(v):
        return None
    size = sorted(map(float, (a, b)))
    if not size[0]:
        return None
    return size, norm(v)


def raster(data):
    require(len(data) <= LIMIT, "Image exceeds 8 MB.")
    with Image.open(io.BytesIO(data), formats=["JPEG", "PNG"]) as source:
        require(
            source.width * source.height <= 12000000
            and not getattr(source, "is_animated", False),
            "Use one JPG or PNG up to 12 megapixels.",
        )
        img = cv2.cvtColor(
            np.asarray(ImageOps.exif_transpose(source).convert("RGB")),
            cv2.COLOR_RGB2BGR,
        )
    cells = rectangles(img)
    require(2 <= len(cells) <= 500, "Cannot confirm at least two separate plots.")
    words, _ = reader()(img, use_cls=False)
    found = []
    for corners, text, confidence in words or []:
        found.append((geo.Polygon(corners), text.strip(), confidence))
    candidates = []
    for cell in cells:
        records = [(s, conf) for box, s, conf in found if cell.covers(box)]
        nums = [ID.fullmatch(s) for s, c in records if c >= 0.90 and ID.fullmatch(s)]
        sizes = [
            SIZE.fullmatch(s) for s, c in records if c >= 0.90 and SIZE.fullmatch(s)
        ]
        num = int(nums[0][1]) if len(nums) == 1 else None
        parsed = (
            parse_size(sizes[0])
            if len(sizes) == 1 and len(records) == 1 + len(nums)
            else None
        )
        candidates.append((cell, num, parsed))
    counts = Counter(n for _, n, _ in candidates)
    measured = {}
    for cell, _, parsed in candidates:
        if not parsed:
            continue
        size, unit = parsed
        factor = 0.3048 if unit == "ft" else 1
        x, y, X, Y = cell.bounds
        a, b = sorted((X - x, Y - y))
        s1, s2 = size[0] * factor / a, size[1] * factor / b
        if (
            max(s1, s2) / min(s1, s2) <= 1.035
            and 2 <= size[0] * factor
            and size[1] * factor <= 150
        ):
            measured[cell] = (size, unit)
    # Keep every grid cell. Use a single display transform independent of OCR.
    outline = geo.union_all(cells)
    x, y, X, Y = outline.bounds
    scale = min(
        48
        / median(
            max(c.bounds[2] - c.bounds[0], c.bounds[3] - c.bounds[1]) for c in cells
        ),
        480 / max(X - x, Y - y),
    )
    cx, cy = (x + X) / 2, (y + Y) / 2
    plots = []
    for cell, num, _ in candidates:
        shape = geo.transform(cell, lambda xy: (xy - [cx, cy]) * scale)
        row = {"shape": rings(shape)}
        if num and counts[num] == 1:
            row["number"] = num
        elif num:
            row["numberIssue"] = f"Duplicate number {num} in image"
        if cell in measured:
            row["size"], row["unit"] = measured[cell]
            row["method"] = "ocr"
        plots.append(row)
    require(
        abs(sum(c.area for c in cells) - outline.area) < 0.001,
        "Detected boundaries overlap.",
    )
    return identify(
        {
            "raster": True,
            "total": None,
            "scale": None,
            "site": [p["shape"] for p in plots],
            "parks": [],
            "roads": [],
            "other": [],
            "plots": plots,
        },
        data,
    )
