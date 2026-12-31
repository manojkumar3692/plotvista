"""Local grid extraction for scanned sheets and standalone images."""

import base64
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
    original = contours_for(mask, 50, .95)
    # Faint lines may disappear under a global threshold. Close tiny gaps
    # in the dark ink before looking for closed white interiors again.
    adaptive = cv2.adaptiveThreshold(
        gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 31, 18
    )
    adaptive = cv2.morphologyEx(adaptive, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    alternate = contours_for(adaptive, max(24, max(gray.shape)*.014), .93)
    valid = [cells for cells in (original, alternate) if 2 <= len(cells) <= 500]
    if not original:
        otsu = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)[1]
        cells = contours_for(otsu, max(24, max(gray.shape)*.014), .93)
        if 2 <= len(cells) <= 500:
            valid.append(cells)
    require(valid, "Cannot identify a grid of closed, legible rectangles.")
    return max(valid, key=len)


def contours_for(mask, minimum, compactness):
    contours, _ = cv2.findContours(mask, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    cells = []
    for contour in contours:
        x, y, w, h = cv2.boundingRect(contour)
        if (
            min(w, h) < minimum
            or w * h > 0.7 * mask.size
            or cv2.contourArea(contour) < compactness * w * h
        ):
            continue
        if (
            len(cv2.approxPolyDP(contour, 0.018 * cv2.arcLength(contour, True), True))
            == 4
        ):
            cells.append(geo.box(x, y, x + w, y + h))
    # Keep the inner contour. The enclosing grid and sheet border are not plots.
    if not 1 < len(cells) <= 1500:
        return []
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


# Unitless dimensions on brochures often include the area. Confirm both the
# printed product and a matching size with units elsewhere on the drawing.
AREA_PAIR = re.compile(r"(\d{1,4})\s*[x×]\s*(\d{1,4})\s*[·•.]\s*([\d,]+)", re.I)
ROAD = re.compile(r"(?:\d+(?:\.\d+)?\s*(?:ft|m|')\s*)?(?:wide\s*)?road", re.I)
PARK = re.compile(r"park|open\s*space|osr", re.I)


def upright(img):
    # Use the dominant orientation of long lines only for a small, consistent skew.
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    span = max(gray.shape)
    lines = cv2.HoughLinesP(cv2.Canny(gray, 60, 160), 1, np.pi/720, 60,
                            minLineLength=span/10, maxLineGap=5)
    angles = [((np.degrees(np.arctan2(b-y, a-x)) + 45) % 90) - 45
              for x, y, a, b in lines.reshape(-1, 4)] if lines is not None else []
    if len(angles) < 5:
        # Upscaled scans can have stair-stepped edges with few straight runs.
        mask = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)[1]
        contours, _ = cv2.findContours(mask, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
        angles = []
        for contour in contours:
            if cv2.contourArea(contour) < (span*.02)**2:
                continue
            _, (w, h), angle = cv2.minAreaRect(contour)
            if cv2.contourArea(contour) > .93*w*h:
                angles.append((angle+45) % 90 - 45)
        if len(angles) < 4:
            return img
    angle = median(angles)
    if not 0.2 <= abs(angle) <= 8 or median(abs(v-angle) for v in angles) > 0.5:
        return img
    h, w = gray.shape
    m = cv2.getRotationMatrix2D((w/2, h/2), angle, 1)
    return cv2.warpAffine(img, m, (w, h), borderValue=(255, 255, 255))


def read_number(gray, cell, engine):
    # Single digits can be too small for full-page text detection. Isolate
    # the first line directly and require two agreeing recognition passes.
    x, y, X, Y = map(int, cell.bounds)
    crop = gray[y+4:Y-4, x+4:X-4]
    ink = crop < 145
    indices = np.flatnonzero(ink.any(axis=1))
    lines = np.split(indices, np.flatnonzero(np.diff(indices) > 1) + 1)
    if len(lines) not in (1, 2) or len(lines[0]) < 8:
        return None
    band = lines[0]
    cols = np.flatnonzero(ink[band].any(axis=0))
    if len(cols) == 0 or cols[-1] - cols[0] > 4 * len(band):
        return None
    glyph = crop[band[0]:band[-1]+1, cols[0]:cols[-1]+1]
    pad = max(2, len(band)//5)
    batch = []
    for source in (glyph, cv2.threshold(glyph, 145, 255, cv2.THRESH_BINARY)[1]):
        bordered = cv2.copyMakeBorder(source, pad//2, pad//2, pad, pad,
                                      cv2.BORDER_CONSTANT, value=255)
        batch.append(cv2.cvtColor(bordered, cv2.COLOR_GRAY2BGR))
    results, _ = engine.text_rec(batch)
    ids = [int(m[1]) for s, conf in results if conf >= .95 and (m := ID.fullmatch(s.strip()))]
    return ids[0] if len(ids) == 2 and ids[0] == ids[1] else None


def dimension(records, keys):
    pairs = []
    for text, conf in records:
        m = SIZE.fullmatch(text)
        if m and conf >= .90:
            pairs.append(parse_size(m))
        m = AREA_PAIR.fullmatch(text)
        if m and conf >= .85:
            a, b = sorted((int(m[1]), int(m[2])))
            units = keys.get((a, b), set())
            if len(units) == 1 and a*b == int(m[3].replace(',', '') or 0):
                pairs.append(([a, b], next(iter(units))))
    return pairs[0] if len(pairs) == 1 else None


def snap(cells):
    # Neighbouring white interiors are separated by the thickness of the ink.
    # Put both boundaries at the centre of that stroke.
    tolerance = min(8, median(min(X-x, Y-y) for x,y,X,Y in (c.bounds for c in cells))*.055)
    axes = []
    for axis in (0, 1):
        groups = []
        for pos in sorted({v for c in cells for v in c.bounds[axis::2]}):
            if not groups or pos - groups[-1][0] > tolerance:
                groups.append([])
            groups[-1].append(pos)
        axes.append({v: median(group) for group in groups for v in group})
    return [geo.box(*(axes[i%2][v] for i,v in enumerate(c.bounds))) for c in cells]


def raster(data, reference=False):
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
    return identify(image_plan(img, reference), data)


def image_plan(img, reference=False):
    from plain_pdf import printed_total

    img = upright(img)
    cells = rectangles(img)
    require(2 <= len(cells) <= 500, "Cannot confirm at least two separate plots.")
    engine = reader()
    words, _ = engine(img, use_cls=False)
    found = []
    keys = {}
    street_labels = []
    for corners, text, confidence in words or []:
        text = text.strip()
        box = geo.Polygon(corners)
        found.append((box, text, confidence))
        if confidence < .90:
            continue
        if ROAD.fullmatch(text):
            street_labels.append(box.centroid)
        m = SIZE.fullmatch(text)
        if m and (pair := parse_size(m)):
            keys.setdefault(tuple(pair[0]), set()).add(pair[1])

    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    candidates, parks = [], []
    tree = geo.STRtree([box for box, _, _ in found])
    for cell in cells:
        # OCR boxes include some whitespace. Require the centre and at least
        # 90% of the text box inside a single cell, even when it touches a line.
        records = []
        for i in tree.query(cell):
            box, text, confidence = found[i]
            if cell.covers(box) or (box.is_valid and cell.contains(box.centroid)
                                    and cell.intersection(box).area >= .9 * box.area):
                records.append((text, confidence))
        if any(PARK.fullmatch(t) and conf >= .9 for t, conf in records):
            parks.append(cell)
            continue
        if any(ROAD.fullmatch(t) and conf >= .9 for t, conf in records):
            continue
        nums = [int(m[1]) for t, conf in records if conf >= .90 and (m := ID.fullmatch(t))]
        number = nums[0] if len(nums) == 1 else None
        parsed = dimension(records, keys)
        if not nums and hasattr(engine, "text_rec") and (parsed or not records):
            number = read_number(gray, cell, engine)
        if not number and not parsed and any(
            c >= .90 and (len(t) >= 12 or re.search(r"www\.|https?://", t, re.I))
            and not AREA_PAIR.fullmatch(t) and not SIZE.fullmatch(t) for t, c in records
        ):
            continue
        if parsed and len(records) > 1 + int(bool(number)):
            parsed = None
        candidates.append((cell, number, parsed))
    require(len(candidates) >= 2, "Cannot confirm at least two residential plots.")
    aligned = snap([c for c, _, _ in candidates] + parks)
    parks = aligned[len(candidates):]
    candidates = [(aligned[i], n, size) for i, (_, n, size) in enumerate(candidates)]
    counts = Counter(n for _, n, _ in candidates)
    measured = {}
    for cell, _, parsed in candidates:
        if not parsed:
            continue
        size, unit = parsed
        factor = .3048 if unit == "ft" else 1
        x, y, X, Y = cell.bounds
        a, b = sorted((X-x, Y-y))
        s1, s2 = size[0]*factor/a, size[1]*factor/b
        if max(s1, s2)/min(s1, s2) <= 1.05 and 2 <= size[0]*factor and size[1]*factor <= 150:
            measured[cell] = (size, unit)

    outline = geo.union_all(aligned)
    require(abs(sum(c.area for c in aligned) - outline.area) < .001,
            "Detected boundaries overlap.")
    x, y, X, Y = outline.bounds
    span = max(X-x, Y-y)
    scale = min(48/median(max(c.bounds[2]-c.bounds[0], c.bounds[3]-c.bounds[1])
                          for c in aligned), 480/span)
    cx, cy = (x+X)/2, (y+Y)/2

    def shape(poly):
        return rings(geo.transform(poly, lambda xy: (xy - [cx, cy]) * scale))

    plots = []
    for cell, num, _ in candidates:
        row = {"shape": shape(cell)}
        if num and counts[num] == 1:
            row["number"] = num
        elif num:
            row["numberIssue"] = f"Duplicate number {num} in image"
        if cell in measured:
            row["size"], row["unit"] = measured[cell]
            row["method"] = "ocr"
        plots.append(row)

    # Only classify a connected gap as a street when a printed road label
    # falls in it. Never treat an arbitrary page margin as developable land.
    roads = [p for p in geo.get_parts(outline.envelope.difference(outline))
             if p.geom_type == 'Polygon' and p.area < .5 * outline.envelope.area
             and any(p.contains(t) for t in street_labels)]
    site = geo.union_all([outline, *roads])
    plan = {
        "raster": True, "total": None, "scale": None,
        "printedTotal": printed_total(re.sub(r"(\d)plots\b", r"\1 plots", t, flags=re.I)
                                      for _, t, c in found if c >= .9),
        "site": [shape(p) for p in geo.get_parts(site) if p.geom_type == "Polygon"],
        "parks": [shape(p) for p in parks], "roads": [shape(p) for p in roads],
        "other": [], "plots": plots,
    }
    if reference:
        ok, encoded = cv2.imencode('.jpg', img, [cv2.IMWRITE_JPEG_QUALITY, 90])
        if ok:
            plan["reference"] = dict(x=-cx*scale, y=-cy*scale, width=img.shape[1]*scale,
                                     height=img.shape[0]*scale,
                                     url="data:image/jpeg;base64," + base64.b64encode(encoded).decode())
    return plan
