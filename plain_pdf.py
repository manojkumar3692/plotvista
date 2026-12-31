"""Draft importer for simple, unlayered, straight-line subdivision sheets."""

import re
from collections import Counter, defaultdict

import shapely as geo
from pypdf import PdfWriter

from convert import Skip, log, profile, require, rings

ID = re.compile(r"(?:plot\s*#?\s*)?([1-9]\d{0,5})", re.IGNORECASE)
SIZE = re.compile(
    r"(\d{1,3}(?:\.\d{1,2})?)\s*[x×]\s*(\d{1,3}(?:\.\d{1,2})?)\s*(ft|m)", re.IGNORECASE
)


def printed_total(texts):
    """Only use an explicit plot count, never the highest number in a row."""
    values = {
        int(match[1] or match[2])
        for text in texts
        for match in re.finditer(
            r"(?<![\d.,])\b(\d{1,5})\s+(?:residential\s+)?plots\b"
            r"|\btotal\s+(?:no\.?\s+of\s+)?plots\s*[:=-]\s*(\d{1,5})\b",
            text, re.I,
        )
    }
    return values.pop() if len(values) == 1 else None


def project(matrix, x, y):
    a, b, c, d, tx, ty = matrix
    return (a * x + c * y + tx, b * x + d * y + ty)


def compose(m, n):
    a, b, c, d, tx, ty = n
    x, y = project(m, tx, ty)
    e, f, g, h, _, _ = m
    return (e * a + g * b, f * a + h * b, e * c + g * d, f * c + h * d, x, y)


def strokes(operations):
    stack = []
    paths = []
    lines = []
    matrix = (1, 0, 0, 1, 0, 0)
    mask = None
    for i, (args, op) in enumerate(operations):
        if op == b"q":
            stack.append(matrix)
        elif op == b"Q":
            matrix = stack.pop()
        elif op == b"cm":
            matrix = compose(matrix, args)
        elif op == b"m":
            paths.append([project(matrix, *args)])
        elif op == b"l" and paths:
            paths[-1].append(project(matrix, *args))
        elif op == b"re":
            x, y, w, h = args
            paths.append(
                [
                    project(matrix, *p)
                    for p in [(x, y), (x + w, y), (x + w, y + h), (x, y + h), (x, y)]
                ]
            )
        elif op == b"h" and paths:
            paths[-1].append(paths[-1][0])
        elif op in (b"W", b"W*"):
            # Only a single, unpainted rectangular mask can be redundant.
            # Compare transformed coordinates, including on rotated sheets.
            require(
                mask is None and len(paths) == 1 and operations[i - 1][1] == b"re"
                and i + 1 < len(operations) and operations[i + 1][1] == b"n",
                "Complex clipping mask.",
            )
            mask = geo.Polygon(paths[0])
            require(mask.is_valid and mask.area > 0, "Invalid clipping mask.")
        elif op in {b"c", b"v", b"y", b"Do", b"BI", b"INLINE IMAGE"}:
            require(
                False,
                "Could not separate the plot lines from the artwork on this sheet.",
            )
        elif op in {b"S", b"s", b"b", b"B", b"B*", b"b*", b"n", b"f", b"F", b"f*"}:
            if op in {b"s", b"b", b"b*"} and paths:
                paths[-1].append(paths[-1][0])
            if op in {b"S", b"s", b"b", b"B", b"B*", b"b*"}:
                lines.extend(geo.LineString(p) for p in paths if len(p) > 1)
            paths = []
    require(
        lines and sum(len(l.coords) for l in lines) < 10000,
        "No supported boundary lines found.",
    )
    if mask is not None:
        require(
            all(mask.covers(line) for line in lines),
            "Clipping mask cuts through linework.",
        )
    return lines


def plain_plan(page, sheet=None):
    require(page.rotation in (0, 90, 180, 270), "Unsupported rotation.")
    if page.rotation:
        page = PdfWriter().add_page(page)
        page.transfer_rotation_to_content()
    stream = page.get_contents()
    require(
        stream is not None and 0 < len(stream.operations) < 100000,
        "The sheet has no usable linework or is too complex.",
    )
    operations = stream.operations
    if sheet is not None:
        sheet["hasImages"] = any(op in (b"Do", b"INLINE IMAGE") for _, op in operations)
    clips = profile(page, operations)
    try:
        return existing_plan(page, operations, clips, sheet)
    except Skip as original:
        # Never reinterpret clipped subdivision blocks as individual lots.
        if clips > 1 or not any(op in (b"f", b"f*", b"F", b"B", b"B*", b"b", b"b*")
                                for _, op in operations):
            raise
        from filled_pdf import filled_plan

        log.info("fallback=filled-plots")
        try:
            return filled_plan(page, operations, sheet)
        except Skip as fallback:
            log.info("filled-plots rejected=%s", fallback)
            raise original from None


def existing_plan(page, operations, clips, sheet):
    if clips:
        from brochure import brochure_plan

        log.info("reader=brochure")
        try:
            return brochure_plan(page, operations, sheet)
        except Skip as primary:
            if clips != 1:
                raise
            log.info("brochure rejected=%s fallback=plain-grid", primary)
            try:
                return grid_plan(page, operations, sheet)
            except Skip as fallback:
                log.info("plain-grid rejected=%s", fallback)
                raise primary from None
    log.info("reader=plain-grid")
    return grid_plan(page, operations, sheet)


def grid_plan(page, operations, sheet):
    lines = strokes(operations)
    net = geo.union_all(lines, grid_size=0.001)
    polys, cuts, dangles, invalid = geo.polygonize_full(geo.get_parts(net))
    require(
        cuts.is_empty and dangles.is_empty and invalid.is_empty,
        "Some lines are open. Check the boundary export.",
    )
    cells = list(geo.get_parts(polys))
    require(2 <= len(cells) <= 1501, "Use a site with at least two closed plots.")
    site = geo.union_all(cells)
    require(
        site.geom_type == "Polygon" and not site.interiors,
        "Use one continuous site enclosing the plot lines.",
    )
    cells = [p for p in cells if not p.interiors]
    require(
        len(cells) >= 2
        and sum(c.area for c in cells) > 0.20 * site.area
        and max(c.area for c in cells) <= 25 * min(c.area for c in cells),
        "Cannot separate the plots from borders or other linework.",
    )
    x, y, X, Y = site.bounds
    scale = 480 / max(X - x, Y - y)

    def shape(poly):
        return rings(
            geo.transform(
                poly, lambda xy: (xy - [(x + X) / 2, (y + Y) / 2]) * [scale, -scale]
            )
        )

    if sheet is not None and page.mediabox == page.cropbox:
        box = page.mediabox
        sheet["projection"] = (
            float(box.width), float(box.height),
            (x + X) / 2 - float(box.left), float(box.top) - (y + Y) / 2, 1 / scale,
        )
    tree = geo.STRtree(cells)
    numbers = defaultdict(list)
    sizes = defaultdict(list)

    def visit(text, cm, tm, font, size):
        value = text.strip()
        number, measure = ID.fullmatch(value), SIZE.fullmatch(value)
        if not (number or measure):
            return
        pos = geo.Point(project(compose(cm, tm), len(value) * size * 0.24, size * 0.33))
        hit = tree.query(pos, predicate="within")
        if len(hit) != 1:
            return
        i = int(hit[0])
        if number:
            numbers[i].append(int(number[1]))
        if measure and min(float(measure[1]), float(measure[2])) > 0:
            sizes[i].append(
                ([float(measure[1]), float(measure[2])], measure[3].lower())
            )

    text = ""
    try:
        text = page.extract_text(visitor_text=visit)
    except (ValueError, TypeError, KeyError, IndexError):
        numbers.clear()
        sizes.clear()
    counts = Counter(n for vals in numbers.values() for n in vals)
    plots = []
    for i, c in enumerate(cells):
        row = {"shape": shape(c)}
        if len(numbers[i]) == 1 and counts[numbers[i][0]] == 1:
            row["number"] = numbers[i][0]
        elif numbers[i]:
            row["numberIssue"] = (
                f"Duplicate number {numbers[i][0]} in PDF" if len(numbers[i]) == 1
                else "Multiple numbers in this outline"
            )
        if len(sizes[i]) == 1:
            row["size"], row["unit"] = sizes[i][0]
            row["method"] = "text"
        plots.append(row)
    return {
        "plain": True,
        "printedTotal": printed_total([text]),
        "site": [shape(site)],
        "plots": plots,
        "scale": None,
        "total": None,
        "other": [],
        "roads": [],
        "parks": [],
    }
