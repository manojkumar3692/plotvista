"""Conservative reader for the layered, metric AutoCAD PDF profile in the example."""

import argparse
import hashlib
import io
import itertools
import json
import logging
import math
import re
import time
from collections import Counter, defaultdict
from pathlib import Path

import shapely as geo
from pypdf import PdfReader
from pypdf.errors import PdfReadError

from row_rules import apply_rules, dimensions

__all__ = ["Skip", "dimensions", "prepare", "read_pdf"]

LIMIT = 8 * 1024 * 1024
log = logging.getLogger("plotvista.pdf")
GUIDE = "Use one unlocked sheet with closed plots, outlined subdivision blocks or a clear scan of a rectangular grid. Numbers and dimensions are optional."
PLOT, DIM, SITE = "plot", "pu - dim plot", "fmb"
LINES = {
    SITE,
    "sub divboun",
    "plot_bou",
    "road_bou",
    "road boundary",
    "channel",
    "exfg.road",
    "sd-road",
    "area pline for buffer",
    "area p line for pp no 1&2",
    "boundary",
    "area p line for commercial",
    "layout_bou",
    "road line",
    "area p line for roads",
    "pl line",
    "plot",
    "dim-plot",
    "nodes",
    "crn-ar-titletxt",
}
TAGS = {PLOT, DIM, "template", "legend", "crn-ar-titletxt"}


class Skip(ValueError):
    """No defensible conversion for this input."""


def require(condition, message):
    if not condition:
        raise Skip(message)


def profile(page, operations):
    """Count drawing instructions, not inferred plots. Never log document text."""
    counts = Counter(op for _, op in operations)
    clips = counts[b"W"] + counts[b"W*"]
    images = counts[b"INLINE IMAGE"]
    if counts[b"Do"]:
        # A Do instruction can also draw a vector form. Inspect metadata only.
        try:
            objects = page["/Resources"]["/XObject"]
            names = {args[0] for args, op in operations if op == b"Do" and args}
            images += sum(objects[name].get("/Subtype") == "/Image" for name in names)
        except (PdfReadError, KeyError, AttributeError, TypeError, ValueError):
            images = "unknown"
    log.info(
        "operations=%d clips=%d rectangles=%d closed_paths=%d lines=%d "
        "curves=%d text_runs=%d images=%d xobject_calls=%d",
        len(operations), clips, counts[b"re"], counts[b"h"], counts[b"l"],
        sum(counts[k] for k in (b"c", b"v", b"y")),
        sum(counts[k] for k in (b"Tj", b"TJ", b"'", b'"')),
        images, counts[b"Do"],
    )
    return clips


def read_pdf(data, sheet=None, *, reference=False):
    require(len(data) <= LIMIT, "This local demo accepts files up to 8 MB.")
    require(
        data.startswith(b"%PDF-"), "Expected PDF data."
    )
    doc = PdfReader(io.BytesIO(data))
    require(
        not doc.is_encrypted and len(doc.pages) == 1,
        "Use a single unlocked plan sheet.",
    )
    page = doc.pages[0]
    sheet = {} if sheet is None else sheet
    res = page.get("/Resources", {})
    layers = {
        k: str(v.get_object().get("/Name", "")).lower().strip()
        for k, v in res.get("/Properties", {}).items()
    }
    cad = {SITE, "plot_bou", "road_bou"}.issubset(layers.values())
    log.info("bytes=%d rotation=%d layers=%d cad=%s", len(data), page.rotation, len(layers), cad)
    if not cad:
        from plain_pdf import plain_plan

        try:
            return plain_plan(page, sheet)
        except Skip:
            # A logo alone is not evidence of a scanned layout. Check image
            # coverage in the renderer before using the image reader.
            if not sheet.get("hasImages"):
                raise
            from scan_pdf import scan_plan

            scanned = scan_plan(data, reference)
            if scanned is None:
                raise
            sheet.clear()
            return scanned
    log.info("reader=layered-cad")
    require(
        page.rotation == 270 and page.user_unit == 1,
        "Unsupported sheet orientation or PDF units.",
    )
    # This profile encodes text as two-byte CIDs with direct bfchar mappings.
    fonts = {}
    for key, ref in res.get("/Font", {}).items():
        font = ref.get_object()
        if "/ToUnicode" in font:
            cmap = font["/ToUnicode"].get_data()
            fonts[key] = {
                int(x, 16): chr(int(y, 16))
                for block in re.findall(rb"beginbfchar(.*?)endbfchar", cmap, re.DOTALL)
                for x, y in re.findall(
                    rb"<([0-9a-fA-F]{4})>\s*<([0-9a-fA-F]{4})>", block
                )
            }
    ops = page.get_contents().operations
    require(
        0 < len(ops) < 200000 and ops[0][1] == b"cm", "Unsupported CAD content stream."
    )
    profile(page, ops)
    (sx, b, c, sy, _, _), _ = ops[0]
    require(
        sx == sy and 0 < sx <= 1 and not (b or c), "Unexpected drawing transformation."
    )
    layer = ""
    paths, lines, boundary, text = [], [], [], defaultdict(list)
    stack = []
    transformed = False

    def mid(x, y):
        return [(u + v) / 2 for u, v in zip(x, y)]

    for args, op in ops[1:]:
        if op == b"BDC":
            layer = layers.get(args[1], "")
        elif op == b"EMC":
            layer = ""
        elif op == b"q":
            stack.append(transformed)
        elif op == b"Q":
            transformed = stack.pop()
        elif op == b"cm":
            transformed = True
        elif op == b"Tf":
            font, size = args
        elif op == b"Tm":
            matrix = args
        elif op == b"Tj" and layer in TAGS and not transformed:
            raw = args[0].original_bytes
            chars = [
                fonts.get(font, {}).get(int.from_bytes(raw[i : i + 2], "big"), "?")
                for i in range(0, len(raw), 2)
            ]
            s = "".join(chars).strip()
            a, b, c, d, x, y = matrix
            # Estimate the text centre only for containment. Lengths come from the linework.
            width = (
                len(s) * 0.5
                if layer == PLOT
                else sum(0.556 if i.isdigit() else 0.278 for i in s)
            )
            text[layer].append(
                (
                    s,
                    (
                        x + size * (a * width / 2 + c * 0.35),
                        y + size * (b * width / 2 + d * 0.35),
                    ),
                    (-b, -a),
                )
            )
        elif op == b"m":
            paths.append([args])
        elif op == b"l" and paths:
            paths[-1].append(args)
        elif op == b"h" and paths:
            paths[-1].append(paths[-1][0])
        elif op in {b"S", b"b", b"n", b"c"}:
            if not transformed:
                if op == b"S" and (layer in LINES or layer.startswith("ews ")):
                    for path in paths:
                        lines.extend((x, y, layer) for x, y in itertools.pairwise(path))
                elif op == b"b" and layer == SITE:
                    # Each thick site stroke is a strip of paired filled triangles.
                    for left, right in zip(paths[::2], paths[1::2]):
                        if len(left) == len(right) == 4 and left[1:3] == right[:2]:
                            boundary.append(
                                (mid(*left[:2]), mid(*right[1:3]), "outline")
                            )
            paths = []
    title = " ".join(s for s, *_ in text["template"])
    legend = " ".join(s for s, *_ in text["legend"])
    scales = re.findall(r"SCALE\s*:\s*1\s*:\s*(\d+)\b", title)
    scale = (
        int(scales[0])
        if len(scales) == 1 and re.search(r"MEASUREMENTS\s+ARE\s+IN\s+METRE\b", title)
        else None
    )
    count = re.search(r"TOTAL\s+NO\.\s*OF\.\s*PLOTS\s*:\s*(\d+)", legend)
    require(scale is None or 1 <= scale <= 10000, "Unsupported scale.")
    # Use the profile's nominal drawing coordinates for display if scale is absent.
    # In that case no lengths will be derived or carried across an edge.
    factor = float(sx) * 0.0254 * (scale or 800) / 72
    require(3 <= len(boundary) < 2000, "A closed site outline is required.")
    ox, oy = [sum(v) / len(v) for v in zip(*(p for p, _, _ in boundary))]

    if sheet is not None:
        # The profile is drawn on a clockwise 270 degree page.
        media = page.mediabox
        sheet["projection"] = (
            float(media.height),
            float(media.width),
            float(media.top) - float(ops[0][0][5]) - oy * float(sx),
            float(media.right) - float(ops[0][0][4]) - ox * float(sx),
            float(sx) / factor,
        )
        declared = re.search(
            r"TOTAL\s+EXTENT.*?:\s*(\d{1,15}(?:\.\d+)?)\s*SQ\.?M", legend
        )
        if declared and scale:
            sheet["declaredArea"] = float(declared[1])

    def world(p):
        return (round((oy - p[1]) * factor, 4), round((ox - p[0]) * factor, 4))

    segments = []
    for a, b, layer in boundary + lines:
        u, v = world(a), world(b)
        if math.dist(u, v) > (2.2 if layer in {SITE, "channel"} else 0.10):
            segments.append((u, v, layer))
    require(len(segments) < 12000, "Too many line segments for this local demo.")
    labels = {
        key: [(s, geo.Point(world(p)), direction) for s, p, direction in rows]
        for key, rows in text.items()
    }
    return scale, int(count[1]) if count else None, segments, labels


def polygonize(segments):
    points = geo.MultiPoint(sorted({p for a, b, _ in segments for p in (a, b)}))
    paths = [geo.LineString((a, b)) for a, b, _ in segments]
    # Snap only small gaps caused by PDF coordinate rounding, then node intersections.
    net = geo.union_all(geo.snap(paths, points, 0.11), grid_size=0.003)
    return sorted(
        [p for p in geo.get_parts(geo.polygonize(geo.get_parts(net))) if p.area > 1],
        key=lambda p: -p.area,
    )


def rings(p):
    def coords(ring):
        return [[round(x, 8), round(y, 8)] for x, y in list(ring.coords)[:-1]]

    return [
        coords(p.exterior),
        *(coords(h) for h in p.interiors),
    ]


def parts(g, minimum=0.5):
    return [
        p for p in geo.get_parts(g) if p.geom_type == "Polygon" and p.area > minimum
    ]


def close_joins(segments):
    """Use a short subdivision stroke only between two existing network nodes."""
    network = [s for s in segments if s[2] != "sub divboun"]
    nodes = geo.STRtree([geo.Point(p) for a, b, _ in network for p in (a, b)])
    for a, b, layer in segments:
        if layer != "sub divboun" or math.dist(a, b) > 1.1:
            continue
        if all(
            nodes.query(geo.Point(p), predicate="dwithin", distance=0.05).size
            for p in (a, b)
        ):
            network.append((a, b, layer))
    return network


def identify(plan, data):
    """An outline is identified by its shape, independent of editable fields."""
    plan["docId"] = hashlib.sha256(data).hexdigest()
    for row in plan["plots"]:
        polygon = geo.Polygon(row["shape"][0], row["shape"][1:])
        require(polygon.is_valid and polygon.area > 0, "Invalid plot outline.")
        row["uid"] = hashlib.sha256(polygon.normalize().wkb).hexdigest()[:16]
        centre = polygon.centroid
        if not polygon.contains(centre):
            centre = polygon.representative_point()
        row["anchor"] = [round(centre.x, 5), round(centre.y, 5)]
    require(
        len({p["uid"] for p in plan["plots"]}) == len(plan["plots"]),
        "Duplicate outlines.",
    )
    return plan


def prepare(data, reference=False):
    start = time.monotonic()
    try:
        plan = _prepare(data, reference)
    except Skip as exc:
        log.info("rejected reason=%s", exc)
        raise
    except Exception as exc:
        log.info("failed error=%s", type(exc).__name__)
        raise
    finally:
        log.info("elapsed_ms=%.0f", (time.monotonic() - start) * 1000)
    plots = plan["plots"]
    log.info(
        "plots=%d without_number=%d without_size=%d roads=%d parks=%d",
        len(plots), sum(p.get("number") is None for p in plots),
        sum(not p.get("size") for p in plots), len(plan["roads"]), len(plan["parks"]),
    )
    return plan


def _prepare(data, reference):
    sheet = {}
    parsed = read_pdf(data, sheet, reference=reference)
    if isinstance(parsed, dict):
        plan = identify(parsed, data)
    else:
        plan = identify(layered_plan(*parsed), data)
    if "declaredArea" in sheet:
        plan["declaredArea"] = sheet["declaredArea"]
        plan["outlineArea"] = round(
            sum(geo.Polygon(p[0], p[1:]).area for p in plan["site"]), 2
        )
    if reference and "projection" in sheet:
        from reference import page_crop

        page_crop(data, plan, sheet["projection"])
    return plan


def layered_plan(scale, total, segments, labels):
    outline = polygonize([s for s in segments if s[2] == "outline"])
    require(outline and outline[0].area > 1000, "Could not close the site boundary.")
    site = geo.union_all([g for g in outline if g.area > 100])
    geo.prepare(site)
    faces = [
        p
        for p in polygonize(close_joins(segments))
        if site.covers(p.representative_point())
    ]
    require(faces, "No closed boundaries found.")
    index = geo.STRtree(faces)

    def locate(pt):
        hit = index.query(pt, predicate="within")
        return int(hit[0]) if len(hit) == 1 else None

    tags = defaultdict(list)
    printed = []
    for s, pt, _ in labels.get(PLOT, []):
        if s.isdigit() and len(s) <= 8:
            n = int(s)
            printed.append(n)
            tags[locate(pt)].append(n)
    counts = Counter(printed)
    dims = defaultdict(list)
    for row in labels.get(DIM, []):
        dims[locate(row[1])].append(row)
    parks = {
        locate(p) for s, p, _ in labels.get(PLOT, []) if "PARK" in s.replace(" ", "")
    }
    parks.discard(None)
    places = defaultdict(list)
    for layer in (PLOT, "crn-ar-titletxt"):
        for s, pt, _ in labels.get(layer, []):
            if re.match(
                r"^(COMMERCIAL|SITE-|SHOP|C\.S\.|PP|P\.P|Convenient)", s, re.IGNORECASE
            ):
                places[locate(pt)].append(s)
    # Road networks in this profile border many closed faces. A compact park
    # without a label must never become an access road or a giant plot.
    road_ids = {
        i
        for i, f in enumerate(faces)
        if f.area > 700
        and i not in parks
        and i not in places
        and f.length**2 / f.area > 35
        and not tags[i]
    }
    require(
        0 in road_ids and faces[0].area > site.area * 0.1,
        "The road network needs review.",
    )
    roads = [faces[i] for i in sorted(road_ids)]
    street = geo.union_all(roads)
    models = {}
    other = []
    for i, face in enumerate(faces):
        if i in parks or i in road_ids or face.area < 30:
            continue
        # The profile has 1.5 and 3 m buffer strips, culverts and excluded land.
        # Reject narrow strips and isolated enclaves independent of number labels.
        if i not in places and (
            2 * face.area / face.length < 3
            or face.intersection(street).length < 3.5
            or face.area > 700
        ):
            continue
        clipped = parts(face.intersection(site))
        require(
            len(clipped) == 1,
            "A parcel crosses the site perimeter. Check the original sheet.",
        )
        row = {"shape": rings(clipped[0])}
        if i in places:
            other.append(dict(row, name=" ".join(places[i])))
            continue
        if len(tags[i]) == 1 and counts[tags[i][0]] == 1:
            row["number"] = tags[i][0]
        elif tags[i]:
            row["review"] = (
                "Conflicting plot numbers. Check this outline against the plan."
            )
        models[i] = row
    require(models, "Could not identify individual plots.")
    if scale:
        # Keep row hypotheses separate. They are never published automatically.
        evidence = {
            i: {"number": p["number"]} if "number" in p else {}
            for i, p in models.items()
            if "review" not in p
        }
        apply_rules(faces, evidence, dims, roads, counts)
        for i, parsed in evidence.items():
            row = models[i]
            if "edgeLabels" in parsed:
                row["edgeLabels"] = parsed["edgeLabels"]
                # Label indices must refer to the final clipped ring, not the
                # simplified polygon used when inferring neighbouring rows.
                from row_rules import label_edge
                ring = row["shape"][0]
                lines = [geo.LineString([a, ring[(j+1) % len(ring)]]) for j,a in enumerate(ring)]
                readings = {}
                for label in dims.get(i, []):
                    side = label_edge(lines, label)
                    if side is not None:
                        readings.setdefault(side, set()).add(float(label[0]))
                lengths = {str(j): next(iter(v)) for j,v in readings.items() if len(v)==1}
                if lengths:
                    row["edgeMetres"] = lengths
            if "idBetween" in parsed:
                row["suggestNumber"] = parsed["number"]
                row["idBetween"] = parsed["idBetween"]
            if "evidence" in parsed:
                row["evidence"] = parsed["evidence"]
            if "review" in parsed:
                row["review"] = parsed["review"]
            if parsed.get("method") == "row":
                row["suggestSize"] = parsed["size"]
            elif "size" in parsed:
                row.update(size=parsed["size"], method=parsed["method"])
    return {
        "scale": scale,
        "total": total,
        "site": [rings(p) for p in parts(site)],
        "parks": [
            rings(p)
            for p in parts(geo.union_all([faces[i] for i in parks]).intersection(site))
        ],
        "roads": [rings(p) for p in parts(street.intersection(site), 10)],
        "other": other,
        "plots": list(models.values()),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pdf", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    try:
        with args.pdf.open("rb") as f:
            result = prepare(f.read(LIMIT + 1))
    except Skip as exc:
        parser.exit(2, f"Skipped. {exc} {GUIDE}\n")
    args.output.write_text(json.dumps(result, separators=(",", ":")), encoding="utf-8")
    print(f"{len(result['plots'])} plot outlines. Review the geometry before sharing.")
