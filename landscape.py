"""Illustrative scenery. This is separate from all plot measurement checks."""

import math
import random

import shapely as geo

from convert import parts, rings


def decorate(plan):
    rng = random.Random(72)

    def union(key):
        return geo.union_all([geo.Polygon(r[0], r[1:]) for r in plan[key]])

    def surfaces(g):
        return [rings(p.simplify(0.075)) for p in parts(g, 0.18)]

    park, street, site = (union(k) for k in ("parks", "roads", "site"))
    paved = street.buffer(-0.95, quad_segs=3).buffer(0.13, quad_segs=3)
    plan["asphalt"] = surfaces(paved)
    # A decorative inset keeps the row view legible. The source shape remains
    # the authority for hit tests, the PDF overlay and plot identity.
    for row in plan["plots"] + plan["other"]:
        shape = geo.Polygon(row["shape"][0], row["shape"][1:])
        inset = shape.buffer(-0.285, join_style="mitre")
        row["inset"] = (
            [rings(inset)]
            if inset.geom_type == "Polygon"
            and not inset.is_empty
            and inset.area > 0.5 * shape.area
            else [row["shape"]]
        )
    if not plan["parks"] or not plan["roads"]:
        plan.update(walks=[], trees=[], dashes=[])
        return plan
    # Walks and trees are aesthetic suggestions, never used for property information.
    lawn = park.buffer(-0.9)
    path = (
        lawn.buffer(-5.3, quad_segs=4)
        .buffer(2.4, quad_segs=4)
        .boundary.buffer(1.05, quad_segs=3)
    )
    path = path.union(lawn.buffer(-11).buffer(2.5).boundary.buffer(0.69))
    plan["walks"] = surfaces(path)
    trees = []

    def add_tree(point, r):
        trees.append([round(point.x, 2), round(point.y, 2), round(r, 2)])

    for part in parts(park.buffer(-1.9)):
        edge = part.exterior
        for i in range(math.floor(edge.length / 7.8)):
            add_tree(
                edge.interpolate(i * 7.8 + rng.uniform(0.2, 2)), rng.uniform(1.4, 2.4)
            )
    grove = lawn.buffer(-5.4).difference(path.buffer(1.65))
    x0, z0, x1, z1 = grove.bounds
    geo.prepare(grove)
    for i in range(1200):
        pt = geo.Point(rng.uniform(x0, x1), rng.uniform(z0, z1))
        if not grove.contains(pt) or any(
            math.hypot(pt.x - x, pt.y - z) < r + 1.9 for x, z, r in trees
        ):
            continue
        add_tree(pt, rng.uniform(1.45, 3.8))
    # Regular street planting. Keep trunks on the pedestrian strip.
    inner = street.buffer(-0.43, quad_segs=2)
    for p in parts(inner, 5):
        for ring in [p.exterior, *p.interiors]:
            for i in range(math.floor(ring.length / 18.5)):
                pt = ring.interpolate(i * 18.5 + 5)
                if site.boundary.distance(pt) > 1 and park.distance(pt) > 1.5:
                    add_tree(pt, rng.uniform(1.05, 1.66))
    plan["trees"] = trees
    # A sampled road centre line for decorative lane markings.
    perimeter = street.simplify(0.15).boundary
    net = geo.voronoi_polygons(geo.segmentize(perimeter, 1.3), only_edges=True)
    mid = street.buffer(-3.28)
    geo.prepare(mid)
    edges = []
    for edge in geo.get_parts(net):
        if not mid.contains(edge) or edge.length < 0.008:
            continue
        a, b = edge.boundary.geoms
        if abs(a.distance(perimeter) - b.distance(perimeter)) < edge.length * 0.11:
            edges.append(edge)
    dashes = []
    for line in geo.get_parts(geo.line_merge(geo.MultiLineString(edges))):
        for i in range(math.floor(line.length / 5.6)):
            t = (i + 0.5) * 5.6
            a = line.interpolate(t - 1.15)
            b = line.interpolate(t + 1.15)
            if a.distance(b) > 2.24:
                dashes.append(
                    [round(a.x, 2), round(a.y, 2), round(b.x, 2), round(b.y, 2)]
                )
    plan["dashes"] = dashes
    return plan
