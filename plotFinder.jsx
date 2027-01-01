import React, { useState } from 'react';
import { roadSides, directions } from './frontage.js';
import { contains } from './site.cjs';

const units = { 'sq ft': 1, 'sq m': 1 / 0.3048 ** 2, cents: 435.6, grounds: 2400, 'sq yd': 9 };
const number = value => value.toLocaleString('en-IN', {maximumFractionDigits: 2});
export const areaText = (area, unit) => number(area / units[unit]) + ' ' + unit;

function areaInSquareFeet(size, shape) {
  const text = size.trim().toLowerCase()
    .replace(/^(\d{1,3}(?:,\d{2})*,\d{3}|\d{1,3}(?:,\d{3})+)(?=[.\s]|sq|ft|m)/, v => v.replaceAll(',', ''))
    .replace(/square\s*|sq\.\s*/g, 'sq ').replace(/feet|foot/g, 'ft')
    .replace(/met(?:er|re)s?/g, 'm').replace(/yards?/g, 'yd').replace(/\.$/, '');
  const area = text.match(/^([\d]+(?:\.\d+)?)\s*(sq\s*(?:ft|m|yd)|(?:ft|m|yd)[²2]|cents?|grounds?)$/);
  if (area) {
    const unit = area[2].replace(/^(ft|m|yd)[²2]$/, 'sq $1').replace(/^sq\s*/, 'sq ')
      .replace(/^(cent|ground)$/, '$1s');
    return Number(area[1]) * units[unit] || null;
  }
  const pair = text.match(/^(\d+(?:\.\d+)?)\s*(ft|m|'|′)?\s*[×x*]\s*(\d+(?:\.\d+)?)\s*(ft|m|'|′)?$/);
  if (!pair || !(pair[2] || pair[4]) || shape?.length !== 1) return null;
  const ring = shape[0];
  const corners = ring.filter(([x,y], i) => {
    const [a,b] = ring[(i + ring.length - 1) % ring.length];
    return x !== a || y !== b;
  });
  if (corners.length !== 4) return null;
  const rectangular = corners.every(([x,y], i) => {
    const [a,b] = corners[(i+3)%4], [c,d] = corners[(i+1)%4];
    return Math.abs((a-x)*(c-x)+(b-y)*(d-y)) <= 0.01*Math.hypot(a-x,b-y)*Math.hypot(c-x,d-y);
  });
  if (!rectangular) return null;
  const feet = (length, unit) => Number(length) / (unit === 'm' ? 0.3048 : 1);
  return feet(pair[1], pair[2] || pair[4]) * feet(pair[3], pair[4] || pair[2]);
}

function outlineArea(shape) {
  const area = ring => Math.abs(ring.reduce((sum, [x,y], i) => {
    const [a,b] = ring[(i+1) % ring.length];
    return sum + x*b - y*a;
  }, 0)) / 2;
  return (area(shape[0]) - shape.slice(1).reduce((sum, hole) => sum + area(hole), 0)) * units['sq m'];
}

function listedPrice(value) {
  const match = value.trim().match(/^(?:₹|rs\.?|inr)?\s*(\d+(?:,\d{2,3})*(?:\.\d+)?)\s*(l|lakhs?|lac|cr|crores?)?$/i);
  if (!match) return null;
  const multiplier = !match[2] ? 1 : /^c/i.test(match[2]) ? 1e7 : 1e5;
  return Number(match[1].replaceAll(',', '')) * multiplier;
}

// Trace from the middle of a frontage through a continuous road to a park.
function acrossFromPark(row, sides, plan) {
  if (!plan.parks?.length || !sides.length) return null;
  const ring = row.shape[0];
  return sides.some(side => side.edges.some(edge => {
    const [x,y] = ring[edge], [a,b] = ring[(edge+1)%ring.length];
    const length = Math.hypot(a-x,b-y);
    const step = Math.min(length * .025, .35);
    const dx = (b-y)*step/length, dy = (x-a)*step/length;
    const mid = [(x+a)/2,(y+b)/2];
    const sign = contains([mid[0]+dx,mid[1]+dy],row.shape) ? -1 : 1;
    for (let i=1; i<=160; i++) {
      const point = [mid[0]+sign*i*dx, mid[1]+sign*i*dy];
      if (!plan.roads.some(road => contains(point,road)))
        return i > 1 && plan.parks.some(park => contains(point,park));
    }
    return false;
  }));
}

// Plot geometry stays fixed as live availability and prices change.
const frontageCache = new WeakMap();
function frontage(row, plan, north) {
  const cached = frontageCache.get(row);
  if (cached?.plan === plan && cached.north === north) return cached;
  const sides = roadSides(row.shape, plan.roads, north);
  const result = { plan, north, sides, park: acrossFromPark(row, sides, plan) };
  frontageCache.set(row, result);
  return result;
}

export function inventoryFor(plan, records, rate, orientation, withFrontage) {
  return records.map(record => {
    const { row, size, status } = record;
    const measured = areaInSquareFeet(size, row.shape);
    const approximate = !measured && plan.scale > 0 && !plan.raster;
    const area = measured || (approximate ? outlineArea(row.shape) : null);
    const total = measured && rate ? Math.round(area * Number(rate) * 100) / 100 : null;
    const { sides, park } = withFrontage ? frontage(row, plan, orientation.northDegrees ?? 0) : { sides: [] };
    const main = sides.find(s => s.edges.includes(orientation.mainFrontages[row.uid]));
    const facing = orientation.northDegrees == null ? record.facing :
      (sides.length === 1 ? sides[0].direction : main?.direction || record.facing);
    const corner = sides.length ? sides.some((s,i) => sides.slice(i+1).some(other => {
      const gap = Math.abs(directions.indexOf(s.direction)-directions.indexOf(other.direction));
      return gap === 2 || gap === 6 || gap === 3 || gap === 5;
    })) : null;
    return { row, status, area, approximate, total, budget: total ?? listedPrice(record.price),
      facing: facing || null, corner, park,
      mainRoad: row.mainRoad ?? null, width: row.roadWidthFt ?? null };
  });
}

export function filterPlots(inventory, filters) {
  const matches = [], unknown = [];
  for (const plot of inventory) {
    if (filters.available && plot.status !== 'Available') continue;
    let missing = false, excluded = false;
    for (const key of ['area', 'budget', 'width']) {
      const low = filters[key+'Min'], high = filters[key+'Max'];
      if (low == null && high == null) continue;
      const value = plot[key];
      if (value == null) missing = true;
      else if ((low != null && value < low) || (high != null && value > high)) excluded = true;
    }
    for (const key of ['corner','park','mainRoad']) {
      if (!filters[key]) continue;
      if (plot[key] == null) missing = true;
      else if (!plot[key]) excluded = true;
    }
    if (filters.facing?.length) {
      if (!plot.facing) missing = true;
      else if (!filters.facing.includes(plot.facing)) excluded = true;
    }
    if (!excluded) (missing ? unknown : matches).push(plot.row);
  }
  return { matches, unknown };
}

export function PlotFinder({ inventory, initial, unit, onApply }) {
  const [draft, setDraft] = useState(initial || { available: true });
  const [areaUnit, setAreaUnit] = useState(unit);
  const update = (key, value) => setDraft(prev => ({ ...prev, [key]: value }));
  const { matches, unknown } = filterPlots(inventory, draft);
  const ranges = [['budget','Budget (₹ lakh)',100000], ['area','Plot area',units[areaUnit]], ['width','Road width (ft)',1]];
  const negative = ranges.some(([key]) => draft[key+'Min'] < 0 || draft[key+'Max'] < 0);
  const invalid = negative || ranges.some(([key]) => draft[key+'Min'] != null && draft[key+'Max'] != null &&
    draft[key+'Min'] > draft[key+'Max']);
  const faces = directions.filter(dir => inventory.some(p => p.facing === dir));
  const chosen = draft.facing || [];
  return <div className="finder">
    {ranges.map(([key,label,factor]) => {
      const values = inventory.map(p => p[key]).filter(v => v != null);
      if (!values.length) return null;
      return <section key={key}>
        <div className="between"><strong>{label}</strong>
          {key === 'area' && <select aria-label="Area unit" value={areaUnit} onChange={e => setAreaUnit(e.target.value)}>
            {Object.keys(units).map(u => <option key={u}>{u}</option>)}
          </select>}
        </div>
        <small>Project range {number(Math.min(...values)/factor)} – {number(Math.max(...values)/factor)}</small>
        <div className="finderRange">
          {['Min','Max'].map(end => {
            const value = draft[key+end];
            return <label key={end}>{end}
              <input key={factor} type="number" min="0" step="any" inputMode="decimal" placeholder="Any"
                defaultValue={value == null ? '' : Number((value/factor).toFixed(6))}
                onChange={e => update(key+end, e.target.value === '' ? null : Number(e.target.value)*factor)} />
            </label>;
          })}
        </div>
      </section>;
    })}
    {faces.length > 0 && <section><strong>Facing</strong>
      <div className="finderChoices">{faces.map(dir =>
        <button key={dir} aria-pressed={chosen.includes(dir)} onClick={() => update('facing',
          chosen.includes(dir) ? chosen.filter(d => d !== dir) : [...chosen,dir])}>{dir}</button>)}</div>
    </section>}
    <section className="finderChecks">
      {Object.entries({available:'Available only',corner:'Corner plots',park:'Park-facing',mainRoad:'Main road'}).map(([key,label]) =>
        (key === 'available' || inventory.some(p => p[key])) && <label key={key}>
          <input type="checkbox" checked={!!draft[key]} onChange={e => update(key,e.target.checked)} />{label}
        </label>)}
    </section>
    {inventory.some(p => p.approximate) && <small>Approximate areas use the scaled outline and are excluded from price calculations.</small>}
    {invalid && <p role="alert">{negative ? 'Enter a positive value or zero.' : 'Minimum must be less than or equal to maximum.'}</p>}
    {!!unknown.length && <p>{unknown.length} plots have missing details. Browse them separately in results.</p>}
    <div className="finderActions">
      <button className="check" onClick={() => onApply(null,areaUnit)}>Reset</button>
      <button className="primary" disabled={invalid} onClick={() => onApply(Object.entries(draft).some(([key,value]) =>
        key === 'facing' ? value.length : value != null && value !== false) ? draft : null,areaUnit)}>
        Show {matches.length} {matches.length === 1 ? 'plot' : 'plots'}
      </button>
    </div>
  </div>;
}
