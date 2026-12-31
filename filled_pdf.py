"""Read individually filled vector lots after the existing readers decline a sheet."""

import math
import re
from collections import Counter, defaultdict
from statistics import median

import shapely as geo

from brochure import PARK, ROAD, artwork, printing
from convert import log, parts, require, rings
from plain_pdf import ID, printed_total

# Both "30 x 40 ft" and "30×40 · 1,200" occur on the same plan. For
# unitless pairs only inherit units from an exact, unambiguous printed key.
PAIR = re.compile(
    r"(\d{1,4}(?:\.\d+)?)\s*[x×]\s*(\d{1,4}(?:\.\d+)?)"
    r"\s*(ft|m)?(?:\s*[·•]\s*[\d,.]+)?", re.I
)


def filled_plan(page, operations, sheet):
    _, fills, _ = artwork(operations)
    require(2 <= len(fills) <= 1500, "No usable group of filled plots.")
    labels = printing(page)
    require(0 < len(labels) <= 15000, "No usable plot labels.")
    keys = defaultdict(set)
    for text, _, _ in labels:
        match = PAIR.fullmatch(text)
        if match and match[3]:
            keys[float(match[1]), float(match[2])].add(match[3].lower())

    tree = geo.STRtree([point for _, point, _ in labels])
    lots, roads, parks = [], [], []
    for polygon, _ in fills:
        hits = tree.query(polygon, predicate="contains")
        if not 1 <= len(hits) <= 8:
            continue
        text = [labels[i][0] for i in hits]
        if any(ROAD.search(t) for t in text):
            if not any(re.search(r"\b(existing|external)\b", t, re.I) for t in text):
                roads.append(polygon)
            continue
        if any(PARK.fullmatch(t) for t in text):
            parks.append(polygon)
            continue
        ids = [int(m[1]) for t in text if (m := ID.fullmatch(t))]
        sizes = [m for t in text if (m := PAIR.fullmatch(t))]
        if not ids and not sizes:
            continue
        row = {}
        if len(ids) == 1:
            row["number"] = ids[0]
        elif ids:
            row["numberIssue"] = "Multiple numbers in this outline"
        if len(sizes) == 1:
            m = sizes[0]
            pair = float(m[1]), float(m[2])
            units = {m[3].lower()} if m[3] else keys[pair]
            if min(pair) > 0 and len(units) == 1:
                row.update(size=list(pair), unit=next(iter(units)), method="text")
        lots.append((polygon, row))

    # A lot must share a boundary with another lot or mapped land.
    # This excludes isolated table entries and other marginal annotations.
    land = geo.union_all(roads + parks)
    neighbours = geo.STRtree([p for p, _ in lots])
    plots = []
    for p, row in lots:
        if p.intersection(land).length > 0 or any(
            p.intersection(lots[i][0]).length > 0
            for i in neighbours.query(p, predicate="intersects") if lots[i][0] is not p
        ):
            plots.append((p, row))
    numbers = Counter(r["number"] for _, r in plots if "number" in r)
    require(sum(numbers.values()) >= 2, "Insufficient numbered filled plots.")
    for _, row in plots:
        if numbers[row.get("number")] > 1:
            row["numberIssue"] = f"Duplicate number {row['number']} in PDF"
            del row["number"]

    built = geo.union_all([p for p, _ in plots])
    # A partial overlap can be inspected in 3D. A nested fill may instead
    # be a label background or a frame, so keep rejecting ambiguous nesting.
    for p, _ in plots:
        require(len(neighbours.query(p, predicate="covers")) == 1, "Nested filled outlines.")
    # Merge text backplates with the surfaces beneath them. Only retain
    # labelled land connected to the lots, never a detached public road.
    roads = [p for p in parts(geo.union_all(roads)) if p.intersects(built)]
    require(roads or sum("size" in r for _, r in plots) >= 2, "Missing layout evidence.")
    network = geo.union_all([built, *roads])
    parks = [p for p in parts(geo.union_all(parks)) if p.intersects(network)]
    site = geo.union_all([built, *roads, *parks])
    require(
        site.geom_type == "Polygon" and not site.interiors
        and abs(site.area - built.area - sum(p.area for p in roads + parks)) < 0.001,
        "Could not separate filled land uses.",
    )

    return project_regions(page, sheet, site, plots, roads, parks, labels)


def project_regions(page, sheet, site, plots, roads, parks, labels):
    x, y, X, Y = site.bounds
    cx, cy = (x + X) / 2, (y + Y) / 2
    span = max(X - x, Y - y)
    # Estimate display scale in PDF points per metre from repeated printed sizes.
    ratios = [
        math.sqrt(p.area / math.prod(r["size"])) / (0.3048 if r["unit"] == "ft" else 1)
        for p, r in plots if "size" in r
    ]
    unit = span / 480
    if len(ratios) >= 2:
        typical = median(ratios)
        if (30 <= span / typical <= 1500 and
                sum(abs(v / typical - 1) < 0.03 for v in ratios) >= 0.8 * len(ratios)):
            unit = typical

    def shape(p):
        return rings(geo.transform(p, lambda xy: (xy - [cx, cy]) * [1 / unit, -1 / unit]))

    if sheet is not None and page.cropbox == page.mediabox:
        box = page.mediabox
        sheet["projection"] = (
            float(box.width), float(box.height), cx - float(box.left),
            float(box.top) - cy, unit,
        )
    log.info("filled plots=%d roads=%d parks=%d", len(plots), len(roads), len(parks))
    return {
        "plain": True, "scale": None, "total": None, "site": [shape(site)],
        "printedTotal": printed_total(t for t, _, _ in labels),
        "plots": [dict(row, shape=shape(p)) for p, row in plots],
        "roads": [shape(p) for p in roads], "parks": [shape(p) for p in parks],
        "other": [],
    }
