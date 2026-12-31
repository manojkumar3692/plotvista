import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as T from 'three';
import { architecture, homes, neighbourhood, soldHome } from './houses.js';
import { buildingSite, contains, laneLoop, parkPoint, streets } from './site.cjs';

const plan = JSON.parse(readFileSync(new URL('./scene.json', import.meta.url)));
const { centres, drives } = streets(plan);

function checkSite(row, roads) {
  const site = buildingSite(row, roads);
  assert.ok(site, row.uid);
  const { angle, x, z, sx, sz } = site;
  const s = Math.sin(angle),
    c = Math.cos(angle);
  for (let i = -5; i <= 5; i++)
    for (let j = -5; j <= 5; j++) {
      const u = (4 * sx * i) / 5,
        v = sz * j;
      assert.ok(contains([x + c * u + s * v, z - s * u + c * v], row.inset[0]), row.uid);
    }
}

test('the entire exterior of each design fits in the placement envelope', () => {
  const styles = new Set();
  for (const name of homes) {
    const [building, glass] = architecture(name);
    styles.add(building.attributes.position.count);
    for (const g of [building, glass]) {
      g.computeBoundingBox();
      const { min, max } = g.boundingBox;
      assert.ok(min.x >= -4 && max.x <= 4 && min.z >= -5 && max.z <= 5 && min.y >= 0, name);
      g.dispose();
    }
  }
  assert.equal(styles.size, 4);
});

test('homes fit inside the insets for all 655 sample plots', () => {
  assert.equal(plan.plots.length, 655);
  for (const row of plan.plots) checkSite(row, centres);
});

test('homes avoid cutouts and holes even without a road or a usable centre', () => {
  const box = [
    [0, 0],
    [20, 0],
    [20, 20],
    [0, 20],
  ];
  const notch = [
    [0, 0],
    [20, 0],
    [20, 20],
    [9, 20],
    [9, 7],
    [7, 7],
    [7, 20],
    [0, 20],
  ];
  const hole = [
    [7, 7],
    [7, 13],
    [13, 13],
    [13, 7],
  ];
  for (const shape of [[notch], [box, hole]]) checkSite({ inset: [shape], anchor: [10, 10] }, []);
  assert.deepEqual(streets({ dashes: [] }), { centres: [], drives: [] });
  assert.equal(parkPoint({ parks: [], walks: [] }), null);
});

test('customer sold homes follow status, previews are temporary and admin plots stay clear', () => {
  const [first, second] = plan.plots;
  const records = [
    { row: first, status: 'Sold' },
    { row: second, status: 'Available' },
  ];
  const view = neighbourhood(new T.Scene(), centres);
  const sync = (row = null, kind = null, admin = false) =>
    view.sync(records, admin, row, kind, 1, 1.5);
  sync();
  assert.ok(['Villa', 'Duplex'].includes(soldHome(first)));
  assert.deepEqual([...view.drawn.keys()], [first.uid]);
  sync(first);
  const height = view.drawn.get(first.uid);
  sync(first, '2 BHK');
  assert.ok(view.drawn.get(first.uid) < height);
  sync(first);
  assert.equal(view.drawn.get(first.uid), height);
  sync(second, '3 BHK');
  assert.equal(view.drawn.size, 2);
  assert.deepEqual(
    records.map((r) => r.status),
    ['Sold', 'Available']
  );
  sync(null, null, true);
  assert.equal(view.drawn.size, 0);
  records[1].status = 'Sold';
  sync();
  assert.equal(view.drawn.size, 2);
  records[0].status = 'Available';
  sync();
  assert.deepEqual([...view.drawn.keys()], [second.uid]);
});

test('vehicle corners stay on the road on both lanes and around turns in the example', () => {
  assert.ok(drives.length >= 23);
  for (const line of drives.slice(0, 23)) {
    const curve = new T.CatmullRomCurve3(
      laneLoop(line).map(([x, z]) => new T.Vector3(x, 0, z)),
      true
    );
    for (let i = 0; i < 200; i++) {
      const p = curve.getPointAt(i / 200),
        v = curve.getTangentAt(i / 200);
      for (const x of [-0.81, 0.81])
        for (const z of [-1.78, 1.78]) {
          const corner = [p.x + x * v.z + z * v.x, p.z - x * v.x + z * v.z];
          assert.ok(
            plan.asphalt.some((r) => contains(corner, r)),
            String(corner)
          );
        }
    }
  }
});
