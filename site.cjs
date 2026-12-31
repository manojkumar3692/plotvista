// Horizontal coordinates are always the original drawing's [x,z] points.
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function contains([x, z], [ring, ...holes]) {
  const inside = (path) => {
    let hit = false;
    for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
      const [x0, z0] = path[j],
        [x1, z1] = path[i];
      if (z0 > z !== z1 > z && x < ((x1 - x0) * (z - z0)) / (z1 - z0) + x0) hit = !hit;
    }
    return hit;
  };
  return inside(ring) && !holes.some(inside);
}

function nearest(point, points) {
  let best = null,
    d = Infinity;
  for (const p of points) {
    const dist = distance(point, p);
    if (dist < d) {
      best = p;
      d = dist;
    }
  }
  return best;
}

// An interior centre plus no segment entering the rectangle also handles
// re-entrant corners and interior rings that four corner checks would miss.
function fits(rings, w, d) {
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i],
        b = ring[(i + 1) % ring.length];
      let lo = 0,
        hi = 1;
      for (let axis = 0; axis < 2; axis++) {
        const r = axis === 0 ? w : d;
        if (Math.min(a[axis], b[axis]) >= r || Math.max(a[axis], b[axis]) <= -r) {
          hi = -1;
          break;
        }
        const delta = b[axis] - a[axis];
        if (delta === 0) continue;
        const t = (-r - a[axis]) / delta,
          u = (r - a[axis]) / delta;
        lo = Math.max(lo, Math.min(t, u));
        hi = Math.min(hi, Math.max(t, u));
      }
      if (lo < hi) return false;
    }
  }
  return true;
}
function buildingSite(row, roads) {
  const shape = row.inset[0],
    ring = shape[0];
  const road = nearest(row.anchor, roads);
  const toward = road ? Math.atan2(road[0] - row.anchor[0], road[1] - row.anchor[1]) : 0;
  const angles = [];
  const lengths = ring
    .map((a, i) => {
      const b = ring[(i + 1) % ring.length];
      return [distance(a, b), Math.atan2(a[1] - b[1], b[0] - a[0])];
    })
    .sort((a, b) => b[0] - a[0]);
  for (const [, angle] of lengths.slice(0, 10)) {
    const facing = Math.cos(angle - toward) < 0 ? angle + Math.PI : angle;
    if (!angles.some((a) => Math.cos(a - facing) > 0.999)) angles.push(facing);
  }
  let best = null;
  for (const angle of angles) {
    const cos = Math.cos(angle),
      sin = Math.sin(angle);
    const local = shape.map((r) => r.map(([x, z]) => [x * cos - z * sin, x * sin + z * cos]));
    const xs = local[0].map((p) => p[0]),
      zs = local[0].map((p) => p[1]);
    const x0 = Math.min(...xs),
      x1 = Math.max(...xs),
      z0 = Math.min(...zs),
      z1 = Math.max(...zs);
    const middle = [(x0 + x1) / 2, (z0 + z1) / 2];
    const [x, z] = row.anchor;
    const centres = [middle, [x * cos - z * sin, x * sin + z * cos]];
    if (ring.length !== 4 || shape.length > 1)
      for (const fx of [0.28, 0.5, 0.72])
        for (const fz of [0.28, 0.5, 0.72])
          centres.push([x0 + (x1 - x0) * fx, z0 + (z1 - z0) * fz]);
    for (const centre of centres) {
      if (!contains(centre, local)) continue;
      const [cx, cz] = centre;
      const offset = local.map((r) => r.map(([u, v]) => [u - cx, v - cz]));
      const width = Math.min(cx - x0, x1 - cx),
        depth = Math.min(cz - z0, z1 - cz);
      // Three possible aspect ratios keep long, shallow lots usable.
      for (const ratio of [0.72, 1, 1.31]) {
        let low = 0,
          high = Math.min(width / (4 * ratio), depth / 5, 1.4);
        for (let i = 0; i < 10; i++) {
          const mid = (low + high) / 2;
          if (fits(offset, 4 * mid * ratio, 5 * mid)) low = mid;
          else high = mid;
        }
        if (low <= 0) continue;
        const score =
          low *
          low *
          ratio *
          (1 - 0.2 * Math.abs(1 - ratio)) *
          (road ? 0.24 + 0.76 * Math.max(0, Math.cos(toward - angle)) ** 2 : 1);
        if (!best || score > best.score) {
          const sx = low * ratio * 0.963,
            sz = low * 0.963;
          best = {
            x: cx * cos + cz * sin,
            z: cz * cos - cx * sin,
            angle,
            sx,
            sz,
            sy: Math.min(1.18, Math.sqrt(sx * sz)),
            score,
            road,
          };
        }
      }
    }
  }
  return best;
}

function streets(plan) {
  const paths = [],
    centres = [];
  for (const [x, z, u, v] of plan.dashes) {
    const p = [(x + u) / 2, (z + v) / 2];
    centres.push(p);
    const last = paths.at(-1);
    const prev = last?.at(-1);
    const gap = prev ? distance(prev, p) : 0;
    if (
      prev &&
      Math.abs(gap - 5.6) < 0.34 &&
      (p[0] - prev[0]) * (u - x) + (p[1] - prev[1]) * (v - z) >
        gap * Math.hypot(u - x, v - z) * 0.95
    )
      last.push(p);
    else paths.push([p]);
  }
  const drives = paths.filter((line) => line.length >= 5).sort((a, b) => b.length - a.length);
  return { centres, drives };
}

// Follow a road spine in two lanes with a rounded turnaround at either end.
function laneLoop(line, offset = 1.27) {
  const points = [];
  for (const path of [line, [...line].reverse()]) {
    for (let i = 0; i < path.length; i++) {
      const a = path[Math.max(0, i - 1)],
        b = path[Math.min(i + 1, path.length - 1)];
      const h = Math.atan2(b[1] - a[1], b[0] - a[0]) - Math.PI / 2;
      const [x, z] = path[i];
      const steps = i === path.length - 1 ? 8 : 1;
      for (let k = 0; k < steps; k++) {
        const theta = h + (Math.PI * k) / steps;
        points.push([x + offset * Math.cos(theta), z + offset * Math.sin(theta)]);
      }
    }
  }
  return points;
}
function parkPoint(plan) {
  if (!plan.parks.length) return null;
  const paths = plan.walks.map((a) => a[0]);
  if (paths.length) return paths.sort((a, b) => b.length - a.length)[0][0];
  const ring = plan.parks[0][0];
  const mid = ring.reduce(([x, z], p) => [x + p[0] / ring.length, z + p[1] / ring.length], [0, 0]);
  return contains(mid, plan.parks[0]) ? mid : ring[0];
}
module.exports = { distance, contains, buildingSite, streets, laneLoop, parkPoint };
