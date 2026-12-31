"""Read shared measurements and suggest repeated plot numbers and lengths.

All distances are in metres. Only original evidence may seed an inference.
"""

import itertools
import math
import re
from collections import Counter, defaultdict

import shapely as geo

LENGTH_TOL = 0.115
# Transfer is stricter than checking a printed value. Small frontage changes matter.
TRANSFER_TOL = 0.08
ANGLE_COS = math.cos(math.radians(2))


def edges(face):
    points = face.simplify(0.07).exterior.coords
    return [geo.LineString(pair) for pair in itertools.pairwise(points)]


def vector(line):
    (x, y), (u, v) = line.coords
    return ((u - x) / line.length, (v - y) / line.length)


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1]


def rectangle(sides):
    if len(sides) != 4:
        return False
    axes = [vector(e) for e in sides]
    return all(abs(dot(axes[i], axes[i - 1])) <= 0.024 for i in range(4))


def label_edge(sides, label):
    s, pt, direction = label
    if not re.fullmatch(r"\d{1,3}\.\d{1,2}", s):
        return None
    k = min(range(len(sides)), key=lambda i: sides[i].distance(pt))
    edge = sides[k]
    if (
        edge.distance(pt) > 2
        or abs(dot(vector(edge), direction)) < 0.997
        or abs(edge.length - float(s)) > LENGTH_TOL
    ):
        return None
    return k


def fits(sides, axis, measurement, tolerance=LENGTH_TOL):
    return all(
        abs(sides[k].length - measurement) <= tolerance for k in (axis, axis + 2)
    )


def readings(sides, labels):
    """Get usable original lengths by axis. A conflict blocks row inheritance."""
    values = {}
    for label in labels:
        k = label_edge(sides, label)
        if k is None:
            return None
        axis = k % 2
        value = float(label[0])
        if not fits(sides, axis, value) or values.get(axis, value) != value:
            return None
        values[axis] = value
    return values


def dimensions(face, labels):
    sides = edges(face)
    if face.interiors or not rectangle(sides):
        return None
    values = readings(sides, labels)
    return sorted(values.values()) if values and len(values) == 2 else None


def frontages(faces, sides, roads):
    """Trace unbranched chains along one continuous straight street edge."""
    road_boundary = geo.union_all(roads).boundary
    near = road_boundary.buffer(0.08)
    geo.prepare(near)
    ends = defaultdict(list)
    for i, polygon_edges in sides.items():
        for k, edge in enumerate(polygon_edges):
            if edge.length > 3 and near.covers(edge):
                for pt in edge.coords:
                    ends[pt].append((i, k))
    links = defaultdict(list)
    for at, joint in ends.items():
        if len(joint) != 2:
            continue
        a, b = joint
        i, k = a
        j, l = b
        if i == j:
            continue
        e, f = sides[i][k], sides[j][l]
        # Both frontages must extend away from their common endpoint.
        direction = dot(vector(e), vector(f))
        if (e.coords[0] == at) == (f.coords[0] == at):
            direction = -direction
        if direction < ANGLE_COS:
            continue
        shared = faces[i].boundary.intersection(faces[j].boundary)
        if shared.length < 3 or shared.distance(geo.Point(at)) > 0.08:
            continue
        links[a].append(b)
        links[b].append(a)
    seen = set()
    for start in sorted(links):
        if start in seen or len(links[start]) != 1:
            continue
        path = []
        cur = start
        while cur is not None and cur not in seen:
            seen.add(cur)
            path.append(cur)
            cur = next((x for x in links[cur] if x not in seen), None)
        if len(path) > 1:
            yield path


def infer_ids(paths, models, sides, printed):
    proposals = []
    for path in paths:
        anchors = [
            (k, models[i]["number"])
            for k, (i, _) in enumerate(path)
            if "number" in models[i]
        ]
        for (a, lo), (b, hi) in itertools.pairwise(anchors):
            if b - a <= 1 or abs(hi - lo) != b - a:
                continue
            step = 1 if hi > lo else -1
            numbers = list(range(lo + step, hi, step))
            if any(n in printed for n in numbers):
                continue
            # A row cannot turn gradually across a gap in its printed numbering.
            first = vector(sides[path[a][0]][path[a][1]])
            if any(
                abs(dot(first, vector(sides[i][k]))) < ANGLE_COS
                for i, k in path[a + 1 : b + 1]
            ):
                continue
            slots = [i for i, _ in path[a + 1 : b]]
            proposals.append((slots, numbers, [lo, hi]))
    by_id = Counter(n for _, nums, _ in proposals for n in nums)
    by_slot = Counter(i for slots, _, _ in proposals for i in slots)
    for slots, nums, bounds in proposals:
        if all(by_id[n] == 1 and by_slot[i] == 1 for i, n in zip(slots, nums)):
            for i, n in zip(slots, nums):
                models[i].update(number=n, idBetween=bounds)


def shared_labels(faces, sides, dims):
    """A length belongs to the physical edge, regardless of which side holds the text."""
    marked = defaultdict(list)
    owners = defaultdict(list)
    for i, polygon_edges in sides.items():
        for k, edge in enumerate(polygon_edges):
            owners[tuple(sorted(edge.coords))].append((i, k))
        for label in dims.get(i, []):
            k = label_edge(polygon_edges, label)
            if (
                k is not None
                and 0.1 < polygon_edges[k].project(label[1], normalized=True) < 0.9
            ):
                marked[i, k].append(float(label[0]))
    shared = defaultdict(list)
    for pair in owners.values():
        if len(pair) != 2:
            continue
        (i, k), (j, l) = pair
        if not (marked[i, k] or marked[j, l]):
            continue
        edge = sides[i][k]
        if (
            faces[i].boundary.intersection(faces[j].boundary).intersection(edge).length
            < 0.998 * edge.length
        ):
            continue
        for num in marked[i, k]:
            shared[j].append((l % 2, num, i))
        for num in marked[j, l]:
            shared[i].append((k % 2, num, j))
    return shared


def same_shape(sides, i, k, j, l):
    # Compare both sides of each dimension with the target, including the rear edge.
    if abs(dot(vector(sides[i][k]), vector(sides[j][l]))) < ANGLE_COS:
        return False
    for axis in (0, 1):
        a = (k + axis) % 2
        b = (l + axis) % 2
        lengths = [
            sides[i][a].length,
            sides[i][a + 2].length,
            sides[j][b].length,
            sides[j][b + 2].length,
        ]
        if (
            max(lengths) - min(lengths) > 0.15
            or abs(sum(lengths[:2]) - sum(lengths[2:])) / 2 > TRANSFER_TOL
        ):
            return False
    return True


def row_proposals(path, models, sides, values, proposals):
    for pos, (i, k) in enumerate(path):
        if i not in values or len(values[i]) == 2:
            continue
        for axis in (0, 1):
            if axis in values[i]:
                continue
            for step in (-1, 1):
                prev = i
                via = []
                known = {b: v[0] for b, v in values[i].items()}
                for h in range(pos + step, len(path) if step > 0 else -1, step):
                    j, l = path[h]
                    if (
                        j not in values
                        or "number" not in models[prev]
                        or "number" not in models[j]
                        or abs(models[prev]["number"] - models[j]["number"]) != 1
                    ):
                        break
                    if not same_shape(sides, i, k, j, l):
                        break
                    # Stop at any change in a known printed length, including the other axis.
                    mapped = {(b + l + k) % 2: v[0] for b, v in values[j].items()}
                    if any(b in known and known[b] != v for b, v in mapped.items()):
                        break
                    known.update(mapped)
                    if axis in mapped:
                        # The candidate must fit every intervening plot as well.
                        if all(
                            fits(sides[m], a, mapped[axis], TRANSFER_TOL)
                            for m, a in via
                        ):
                            proposals[i, axis].append(
                                (mapped[axis], "row", models[j]["number"])
                            )
                        break
                    via.append((j, (axis + k + l) % 2))
                    prev = j


def apply_rules(faces, models, dims, roads, printed):
    """Enrich eligible outlines in place. Keep ID and size evidence independent."""
    sides = {i: edges(faces[i]) for i in models if not faces[i].interiors}
    paths = list(frontages(faces, sides, roads))
    infer_ids(paths, models, sides, printed)
    shared = shared_labels(faces, sides, dims)
    values = {}
    for i, row in models.items():
        if i in sides:
            marks = [
                float(label[0])
                for label in dims.get(i, [])
                if label_edge(sides[i], label) is not None
            ]
            if marks:
                row["edgeLabels"] = marks
        if i not in sides or not rectangle(sides[i]):
            count = len(sides.get(i, []))
            row["review"] = (
                f"This outline has {count} sides. Check its individual lengths."
                if count and count != 4
                else "The sides taper or change direction. Check the original boundary."
            )
            continue
        direct = readings(sides[i], dims.get(i, []))
        if direct is None:
            row["review"] = (
                "An annotation disagrees with a drawn side. Check the original plan."
            )
            continue
        evidence = {a: (value, "printed", None) for a, value in direct.items()}
        for axis, value, j in shared[i]:
            if not fits(sides[i], axis, value) or (
                axis in evidence and evidence[axis][0] != value
            ):
                row["review"] = "The shared boundary and printed lengths disagree."
                break
            evidence.setdefault(axis, (value, "shared", models[j].get("number")))
        else:
            values[i] = evidence
    # Freeze all direct and shared evidence first. A prediction never seeds another.
    proposals = defaultdict(list)
    for path in paths:
        row_proposals(path, models, sides, values, proposals)
    for i, v in values.items():
        row = models[i]
        matched = resolve(sides[i], i, v, proposals)
        if len(matched) < 2:
            row["review"] = (
                "No consistent printed length on both axes in this straight row."
            )
            continue
        evidence = sorted(matched.values(), key=lambda entry: entry[0])
        row["size"] = [x[0] for x in evidence]
        row["evidence"] = [{"kind": x[1], "source": x[2]} for x in evidence]
        row["method"] = next(
            kind
            for kind in ("row", "shared", "printed")
            if any(x[1] == kind for x in evidence)
        )
        row["suggested"] = "idBetween" in row or row["method"] == "row"


def resolve(sides, i, printed, proposals):
    matched = printed.copy()
    for axis in (0, 1):
        choices = proposals.get((i, axis), [])
        if (
            axis not in matched
            and choices
            and len({c[0] for c in choices}) == 1
            and fits(sides, axis, choices[0][0], TRANSFER_TOL)
        ):
            matched[axis] = choices[0]
    return matched
