"""Read vector brochures drawn as a site containing clipped subdivision grids."""

import math
import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from statistics import median

import shapely as geo

from convert import log, parts, require, rings
from plain_pdf import ID, compose, printed_total, project

PARK = re.compile(r"(?:park|open space|osr)", re.IGNORECASE)
UTILITY = re.compile(
    r"(?:eb|over head|water tank|transformer|utility|substation)", re.IGNORECASE
)
ROAD = re.compile(r"\broad\b", re.IGNORECASE)
AREA = re.compile(
    r"(\d{1,5})(?:\s*[-–]\s*(\d{1,5}))?\s+(\d{1,7}(?:\.\d{1,3})?)(?:\s+\d{1,5}(?:\.\d{1,3})?)?"
)
SQFT = re.compile(r"sq\.?\s*(?:feet|ft)\.?", re.IGNORECASE)


@dataclass
class Block:
    border: geo.Polygon
    lines: list = field(default_factory=list)


def curve(path, controls):
    """Flatten a cubic on an outline, keeping its two endpoints exact."""
    points = [path[-1], *controls]
    for i in range(1, 13):
        t = i / 12
        u = 1 - t
        weights = (u**3, 3 * u * u * t, 3 * u * t * t, t**3)
        path.append(
            tuple(sum(a * b for a, b in zip(axis, weights)) for axis in zip(*points))
        )


# Compare text and its background only when the PDF uses the same colour
# space. Some brochures retain white labels on blank, white land strips.
def paint(color, op, args):
    space, _ = color
    if op == b"cs":
        return (str(args[0]), None)
    if op in (b"g", b"rg", b"k", b"scn", b"sc"):
        return (op if op in (b"g", b"rg", b"k") else space, tuple(args))
    return color


def artwork(operations, *, closed_strokes=False):
    # A PDF clipping path belongs to a saved graphics state. Keep its divider
    # strokes together even when every line has its own local transformation.
    blocks, fills, loose, stack, paths = [], [], [], [], []
    matrix, parent, width = (1, 0, 0, 1, 0, 0), None, 1
    color = (None, None)
    pending = curved = False
    for args, op in operations:
        color = paint(color, op, args)
        if op == b"q":
            stack.append((matrix, parent, width, color))
        elif op == b"Q":
            require(stack, "Unbalanced graphics on this sheet.")
            matrix, parent, width, color = stack.pop()
        elif op == b"cm":
            matrix = compose(matrix, args)
        elif op == b"w":
            width = float(args[0])
        elif op == b"m":
            paths.append([project(matrix, *args)])
        elif op == b"l" and paths:
            paths[-1].append(project(matrix, *args))
        elif op == b"re":
            x, y, w, h = args
            paths.append(
                [
                    project(matrix, a, b)
                    for a, b in ((x, y), (x + w, y), (x + w, y + h), (x, y + h), (x, y))
                ]
            )
        elif op in (b"c", b"v", b"y") and paths:
            curved = True
            controls = [project(matrix, *p) for p in zip(args[::2], args[1::2])]
            if op == b"v":
                controls.insert(0, paths[-1][-1])
            elif op == b"y":
                controls.append(controls[-1])
            curve(paths[-1], controls)
        elif op == b"h" and paths:
            paths[-1].append(paths[-1][0])
        elif op in (b"W", b"W*"):
            pending = True
        elif op in (b"n", b"S", b"s", b"f", b"F", b"f*", b"b", b"B", b"b*", b"B*"):
            # Ignore lettering, decorations and embedded artwork. Only simple
            # closed masks can establish a block, never an arbitrary image.
            polygon = None
            if len(paths) == 1 and 3 <= len(paths[0]) <= 1000 and parent is not False:
                p = geo.Polygon(paths[0])
                if p.is_valid and p.area > 1:
                    if parent is not None:
                        p = p.intersection(parent.border)
                    if p.geom_type == "Polygon" and p.area > 1 and not p.interiors:
                        polygon = geo.set_precision(p, 0.001)
                    if polygon.is_empty or polygon.geom_type != "Polygon":
                        polygon = None
            outlined = closed_strokes and op in (b"S", b"s") and paths and (
                op == b"s" or paths[0][0] == paths[0][-1]
            )
            if polygon is not None and (op not in (b"n", b"S", b"s") or outlined):
                fills.append((polygon, color))
            if op == b"S" and not curved and parent is not False:
                for path in paths:
                    if len(path) == 2 and math.dist(*path) > 1:
                        a, b, c, d, _, _ = matrix
                        tolerance = min(1.0, abs(width) * math.sqrt(abs(a * d - b * c)))
                        line = geo.LineString(path)
                        (parent.lines if parent else loose).append((line, tolerance))
            if pending:
                # A compound or unsupported mask must not leak into its parent.
                parent = False
                if polygon is not None:
                    parent = Block(polygon)
                    blocks.append(parent)
            pending = curved = False
            paths = []
    require(not stack and not pending, "Incomplete PDF graphics state.")
    return [b for b in blocks if b.lines], fills, loose


def printing(page):
    labels, stack = [], []
    color = (None, None)

    def before(op, args, cm, tm):
        nonlocal color
        if op == b"q":
            stack.append(color)
        elif op == b"Q" and stack:
            color = stack.pop()
        else:
            color = paint(color, op, args)

    def visit(text, cm, tm, font, size):
        value = text.strip()
        if 0 < len(value) <= 100:
            point = project(compose(cm, tm), len(value) * size * 0.215, size * 0.33)
            labels.append((value, geo.Point(point), color))

    page.extract_text(visitor_text=visit, visitor_operand_before=before)
    return labels


def split_block(block, loose):
    # Some divider strokes are painted outside the clipped graphics group.
    # Only use a loose line if it lies wholly inside this particular block.
    border = block.border
    near = border.buffer(1)
    cuts = block.lines + [(line, w) for line, w in loose if near.covers(line)]
    require(len(cuts) <= 300, "Too many lines within a single block.")
    strokes = [border.boundary]
    for line, tolerance in cuts:
        # Adjacent strokes may just touch at their ink edges. Extend by at
        # most one printed stroke width, never infer a cut from label spacing.
        a, b = line.coords
        t = min(tolerance / line.length, 0.05)
        dx, dy = (b[0] - a[0]) * t, (b[1] - a[1]) * t
        strokes.append(geo.LineString([(a[0] - dx, a[1] - dy), (b[0] + dx, b[1] + dy)]))
    network = geo.union_all(strokes, grid_size=0.001)
    faces, cuts, tails, invalid = geo.polygonize_full(geo.get_parts(network))
    # Ignore only tiny extensions and ink clipped outside the block.
    require(
        invalid.is_empty
        and not any(
            line.length > 1.05
            and border.contains(line.interpolate(0.5, normalized=True))
            for group in (cuts, tails)
            for line in geo.get_parts(group)
        ),
        "A dividing line ends inside a plot. Check the original artwork.",
    )
    cells = [p for p in parts(faces, 1) if border.contains(p.representative_point())]
    require(
        len(cells) >= 2
        and all(not p.interiors for p in cells)
        and abs(sum(c.area for c in cells) - border.area) < 0.002 * border.area,
        "Could not close the individual plots inside a block.",
    )
    return cells


def area_table(labels, site):
    # Match rows beneath a square-foot header outside the map. Keep conflicting
    # values (including overlapping ranges) for review instead of overwriting.
    headers = [
        pt for text, pt, _ in labels if SQFT.fullmatch(text) and not site.covers(pt)
    ]
    areas = defaultdict(set)
    expanded = 0
    for text, pt, _ in labels:
        match = AREA.fullmatch(text)
        if (
            not match
            or site.covers(pt)
            or not any(pt.y < h.y and abs(pt.x - h.x) < 45 for h in headers)
        ):
            continue
        first, last = int(match[1]), int(match[2] or match[1])
        value = float(match[3])
        if not 0 < first <= last < first + 1500 or not value:
            continue
        expanded += last - first + 1
        require(expanded <= 5000, "Too many area table entries.")
        for number in range(first, last + 1):
            areas[number].add(value)
    return areas


def match_areas(plots, areas):
    # A robust relative scale checks for misprints without asserting a survey
    # scale for a marketing drawing. Printed areas stay distinct from lengths.
    samples = []
    for cell, row in plots:
        values = areas.get(row.get("number"), set())
        if len(values) == 1:
            samples.append(cell.area / next(iter(values)))
        elif values:
            options = " or ".join(f"{v:g}" for v in sorted(values)[:3])
            row["review"] = (
                f"Conflicting table entries ({options} sq ft). Verify the area."
            )
    ratio = median(samples) if samples else None
    if (
        len(samples) < 6
        or sum(abs(r / ratio - 1) <= 0.05 for r in samples) < len(samples) * 0.7
    ):
        return None
    for cell, row in plots:
        values = areas.get(row.get("number"), set())
        if len(values) != 1:
            continue
        area = next(iter(values))
        if abs(cell.area / ratio / area - 1) > 0.05:
            row["review"] = (
                f"The table lists {area:g} sq ft. Check the area against the outline."
            )
        else:
            row.update(size=[area], unit="sq ft", method="area")
    return math.sqrt(ratio) / 0.3048


def brochure_plan(page, operations, sheet):
    blocks, fills, loose = artwork(operations)
    log.info("brochure blocks=%d fills=%d loose_lines=%d", len(blocks), len(fills), len(loose))
    require(
        2 <= len(blocks) <= 250 and len(fills) <= 1500 and len(loose) <= 4000,
        "This sheet has no supported subdivision grid.",
    )
    labels = printing(page)
    road_tags = [p for s, p, _ in labels if ROAD.search(s)]
    require(road_tags, "Could not verify a road network on the illustrated plan.")

    # Prefer the smallest enclosing fill with the most subdivision grids.
    # This excludes sheet frames, legends, compass roses and schedules.
    candidates = []
    page_area = float(page.mediabox.width) * float(page.mediabox.height)
    for region, _ in fills:
        if region.area >= 0.99 * page_area:
            continue
        if not any(region.contains(point) for point in road_tags):
            continue
        inside = [
            b
            for b in blocks
            if b.border.area < region.area * 0.95
            and region.contains(b.border.representative_point())
        ]
        if len(inside) >= 2:
            candidates.append((region, inside))
    require(candidates, "Could not locate a site enclosing the subdivision blocks.")
    site, blocks = max(candidates, key=lambda item: (len(item[1]), -item[0].area))
    boundaries = [b.border for b in blocks]
    built = geo.union_all(boundaries)
    require(
        sum(p.area for p in boundaries) - built.area < 0.001 * built.area
        and 0.12 < built.area / site.area < 0.98
        and site.buffer(1).covers(built),
        "The plot blocks overlap or cross the site boundary.",
    )
    cells = []
    for block in blocks:
        cells.extend(split_block(block, loose))
        require(len(cells) <= 1600, "Too many subdivisions on this sheet.")
    built = geo.union_all(cells, grid_size=0.001)
    require(
        abs(sum(p.area for p in cells) - built.area) < 0.001,
        "Two subdivisions overlap. Verify the drawing.",
    )
    site = site.union(built)
    require(site.geom_type == "Polygon", "The site outline is disconnected.")
    index = geo.STRtree(cells)
    tags = defaultdict(list)
    for text, pt, _ in labels:
        for i in index.query(pt, predicate="within"):
            tags[int(i)].append(text)
    plots, other, parks, counts = [], [], [], Counter()
    for i, cell in enumerate(cells):
        numbers = [int(m[1]) for t in tags[i] if (m := ID.fullmatch(t))]
        utility = [t for t in tags[i] if UTILITY.fullmatch(t)]
        if utility and not numbers:
            other.append((cell, " ".join(utility)))
        elif not numbers and any(PARK.fullmatch(t) for t in tags[i]):
            parks.append(cell)
        else:
            require(
                len(numbers) <= 1,
                "A plot contains several numbers. Check its dividing lines.",
            )
            row = {}
            if numbers:
                row["number"] = numbers[0]
                counts.update(numbers)
            plots.append((cell, row))
    for _, row in plots:
        if counts[row.get("number")] > 1:
            row["numberIssue"] = f"Duplicate number {row['number']} in PDF"
            row.pop("number")
            row["review"] = "Duplicate number on the drawing. Verify this plot."
    require(2 <= len(plots) <= 1500, "No usable residential blocks found.")

    # Only the remaining road-coloured surface is street. Retain unlabelled
    # filled strips as other land, never as plots or extra road lanes.
    vacant = site.difference(built)
    park_tags = [(pt, ink) for t, pt, ink in labels if PARK.fullmatch(t)]
    envelope = site.buffer(1)
    for region, color in fills:
        if region.area > site.area * 0.9 or region.area < 1:
            continue
        if not vacant.contains(region.representative_point()):
            continue
        if not envelope.covers(region) or any(region.contains(p) for p in road_tags):
            continue
        pieces = parts(region.intersection(vacant), 1)
        for piece in pieces:
            if any(
                piece.contains(pt) and (ink[1] is None or ink != color)
                for pt, ink in park_tags
            ):
                parks.append(piece)
            else:
                other.append((piece, "Other land"))
        vacant = vacant.difference(region)
    roads = parts(vacant, 1)
    require(
        any(vacant.contains(pt) for pt in road_tags), "Could not verify the roadway."
    )

    x, y, X, Y = site.bounds
    cx, cy = (x + X) / 2, (y + Y) / 2
    unit = match_areas(plots, area_table(labels, site))
    if not unit or not 30 <= max(X - x, Y - y) / unit <= 1500:
        unit = max(X - x, Y - y) / 480

    def shape(p):
        return rings(
            geo.transform(p, lambda xy: (xy - [cx, cy]) * [1 / unit, -1 / unit])
        )

    if sheet is not None and page.cropbox == page.mediabox:
        box = page.mediabox
        sheet["projection"] = (
            float(box.width),
            float(box.height),
            cx - float(box.left),
            float(box.top) - cy,
            unit,
        )
    return {
        "plain": True,
        "printedTotal": printed_total(t for t, _, _ in labels),
        "scale": None,
        "total": None,
        "site": [shape(site)],
        "plots": [dict(row, shape=shape(p)) for p, row in plots],
        "parks": [shape(p) for p in parks],
        "other": [{"shape": shape(p), "name": name} for p, name in other],
        "roads": [shape(p) for p in roads],
    }
