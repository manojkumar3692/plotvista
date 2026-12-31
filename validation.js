import { ShapeUtils, Vector2 } from 'three';
import { plotLookup } from './records.cjs';

// Use the same triangulation as the 3D mesh, including holes. Two triangles
// overlap only if their projections overlap on every edge normal. A shared
// boundary or a rounding difference alone does not count.
function intersects(a, b) {
  for (const tri of [a, b]) {
    for (let i = 0; i < 3; i++) {
      const p = tri[i], q = tri[(i + 1) % 3];
      const x = q.y - p.y, y = p.x - q.x;
      const project = v => v.x * x + v.y * y;
      const u = a.map(project), v = b.map(project);
      if (Math.min(Math.max(...u), Math.max(...v)) -
          Math.max(Math.min(...u), Math.min(...v)) <= 1e-6 * Math.hypot(x, y)) return false;
    }
  }
  return true;
}

function mesh(row) {
  const rings = row.shape.map(ring => ring.map(([x, y]) => new Vector2(x, y)));
  const faces = ShapeUtils.triangulateShape(rings[0], rings.slice(1));
  const vertices = rings.flat();
  const xs = vertices.map(p => p.x), ys = vertices.map(p => p.y);
  return {
    row, left: Math.min(...xs), right: Math.max(...xs),
    top: Math.min(...ys), bottom: Math.max(...ys),
    triangles: faces.map(face => face.map(i => vertices[i])),
  };
}

// Geometry is immutable. Run once per admin plan, never on customer polls.
export function overlapMap(plots) {
  const hits = new Map();
  const sorted = plots.map(mesh).sort((a, b) => a.left - b.left);
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    for (let j = i + 1; j < sorted.length && sorted[j].left < a.right; j++) {
      const b = sorted[j];
      if (a.top >= b.bottom || b.top >= a.bottom) continue;
      if (!a.triangles.some(t => b.triangles.some(u => intersects(t, u)))) continue;
      for (const [p, q] of [[a, b], [b, a]]) {
        if (!hits.has(p.row.uid)) hits.set(p.row.uid, []);
        hits.get(p.row.uid).push(q.row.uid);
      }
    }
  }
  return hits;
}

export function validate(plan, records, overlaps) {
  const general = [];
  if (plan.aiRecovered)
    general.push('AI classified the PDF outlines. Check plots, roads and parks before sharing.');
  const count = plan.printedTotal ?? plan.total;
  if (count && count !== records.length)
    general.push('The PDF lists ' + count + ' plots. The model has ' + records.length + ' outlines.');
  if (plan.declaredArea && plan.outlineArea &&
      Math.abs(plan.declaredArea - plan.outlineArea) > Math.max(1, plan.declaredArea * 0.001))
    general.push('The PDF lists ' + plan.declaredArea.toLocaleString('en') +
      ' m². The site outline measures ' + plan.outlineArea.toLocaleString('en') + ' m².');

  const refs = new Map(records.map(r => [r.row.uid, r.ref]));
  const numbers = new Map();
  for (const r of records) {
    const key = plotLookup(r.shownNumber);
    if (!key) continue;
    if (!numbers.has(key)) numbers.set(key, []);
    numbers.get(key).push(r.ref);
  }
  const issues = new Map();
  const duplicates = new Set();
  for (const r of records) {
    const { row, ref } = r;
    const notes = [];
    const ai = r.aiSuggestion;
    if (ai?.land) notes.push('AI suggests this may be a ' + ai.land);
    const others = overlaps.get(row.uid);
    if (others) notes.push('Overlaps ' + others.map(uid => refs.get(uid)).join(', '));
    if (row.pdfMismatch) notes.push('Outline may not align with PDF');
    const repeated = numbers.get(plotLookup(r.shownNumber));
    if (repeated?.length > 1) {
      duplicates.add(ref);
      notes.push('Duplicate number with ' + repeated.filter(x => x !== ref).join(', '));
    }
    if (!r.number) {
      if (row.numberIssue) notes.push(row.numberIssue);
      else if (/duplicate number|conflicting plot numbers/i.test(row.review || ''))
        notes.push(row.review);
      else notes.push(r.guessed ? 'Confirm suggested number' : 'Missing number');
    }
    if (!r.size) notes.push(r.estimated ? 'Confirm suggested size' : 'Missing size');
    if (!r.number && ai?.number) notes.push('AI suggests plot ' + ai.number);
    if (!r.size && ai?.size) notes.push('AI suggests ' + ai.size);
    if (notes.length) issues.set(row.uid, notes);
  }
  return { general, issues, duplicates, overlaps };
}
