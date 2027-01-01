import { contains } from './site.cjs';

export const directions = ['North', 'North-east', 'East', 'South-east', 'South', 'South-west', 'West', 'North-west'];

// Drawing coordinates increase right and down in the top view. Sample along the
// outside of each edge so contact at a single corner cannot count as frontage.
export function roadSides(shape, roads, north) {
  if (north == null || !roads?.length) return [];
  const ring = shape[0];
  const winding = Math.sign(ring.reduce((sum, [x,y], i) => {
    const [a,b] = ring[(i+1) % ring.length];
    return sum + x*b - a*y;
  }, 0));
  const sides = [];
  ring.forEach(([x,y], edge) => {
    const [a,b] = ring[(edge+1) % ring.length];
    const dx = a-x, dy = b-y, length = Math.hypot(dx,dy);
    if (!length) return;
    const nx = winding*dy/length, ny = -winding*dx/length;
    const offset = Math.min(length * 0.025, 0.35);
    const hits = [0.2, 0.4, 0.6, 0.8].filter(t =>
      roads.some(road => contains([x+t*dx+nx*offset, y+t*dy+ny*offset], road)));
    if (hits.length < 2) return;
    const bearing = Math.atan2(nx, -ny)*180/Math.PI;
    const direction = directions[Math.round((bearing - north + 720)/45) % 8];
    const side = sides.find(s => s.direction === direction);
    if (side) side.edges.push(edge);
    else sides.push({ direction, edges: [edge] });
  });
  return sides;
}

export function facingText(sides, edge, manual) {
  if (!sides.length) return manual;
  const main = sides.length === 1 ? sides[0].direction :
    sides.find(side => side.edges.includes(edge))?.direction ||
    sides.find(side => side.direction === manual)?.direction;
  if (!main) return 'Roads on ' + sides.map(s => s.direction).join(' and ');
  const others = sides.map(s => s.direction).filter(d => d !== main);
  return main + '-facing' + (others.length ? ' · Road on ' + others.join(' and ') + ' side' : '');
}
