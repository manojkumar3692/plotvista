import * as T from 'three';
import { buildingSite } from './site.cjs';

export const homes = ['2 BHK', '3 BHK', 'Villa', 'Duplex'];
export const soldHome = (row) => (parseInt(row.uid.slice(-1), 16) % 2 ? 'Villa' : 'Duplex');

// Pack the small architectural details into shared, flat-shaded geometries.
// One instanced mesh per finish, rather than a draw call per window or post.
export function kit(bounds) {
  const positions = [],
    colors = [];
  const cube = new T.BoxGeometry().toNonIndexed(),
    ball = new T.IcosahedronGeometry(1, 0);
  const tube = new T.CylinderGeometry(1, 1, 1, 10).toNonIndexed();
  const obj = new T.Object3D(),
    point = new T.Vector3();
  const paint = new T.Color();
  function piece(g, x, y, z, w, h, d, color, rotation = 0) {
    obj.position.set(x, y, z);
    obj.scale.set(w, h, d);
    if (typeof rotation === 'number') obj.rotation.set(0, rotation, 0);
    else obj.quaternion.copy(rotation);
    obj.updateMatrix();
    paint.set(color);
    const box = bounds && new T.Box3();
    for (let i = 0; i < g.attributes.position.count; i++) {
      point.fromBufferAttribute(g.attributes.position, i).applyMatrix4(obj.matrix);
      if (box) box.expandByPoint(point);
      positions.push(point.x, point.y, point.z);
      colors.push(paint.r, paint.g, paint.b);
    }
    if (box) bounds.push(box);
  }
  function tri(a, b, c, color) {
    if (bounds) bounds.push(new T.Box3().setFromArray([...a,...b,...c]));
    positions.push(...a, ...b, ...c);
    paint.set(color);
    for (let i = 0; i < 3; i++) colors.push(paint.r, paint.g, paint.b);
  }
  function bar(a, b, r, color) {
    const u = new T.Vector3(...a),
      v = new T.Vector3(...b);
    const axis = v.clone().sub(u);
    const mid = u.clone().lerp(v, 0.5);
    const q = new T.Quaternion().setFromUnitVectors(
      new T.Vector3(0, 1, 0),
      axis.clone().normalize()
    );
    piece(cube, mid.x, mid.y, mid.z, r, axis.length(), r, color, q);
  }
  return {
    box: (...args) => piece(cube, ...args),
    ball: (...args) => piece(ball, ...args),
    tube: (...args) => piece(tube, ...args),
    tri,
    bar,
    finish() {
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
      g.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
      g.computeVertexNormals();
      cube.dispose();
      ball.dispose();
      tube.dispose();
      return g;
    },
  };
}

const ivory = '#fff5df',
  stone = '#d0bc9e',
  timber = '#9e5935',
  walnut = '#623823',
  metal = '#23394a',
  slate = '#495a63';
export function architecture(kind, bounds) {
  const body = kit(bounds),
    glass = kit(bounds);
  const { box, ball, bar, tri } = body;
  // The whole garden, eaves and steps are confined to an 8 by 10 local rectangle.
  box(0, 0.04, 0, 7.96, 0.08, 9.96, '#7cab63');
  for (const x of [-3.91, 3.91]) {
    box(x, 0.38, -0.65, 0.12, 0.62, 8.55, stone);
    box(x, 0.72, -0.65, 0.16, 0.08, 8.56, ivory);
  }
  box(0, 0.4, -4.9, 7.85, 0.68, 0.14, stone);
  function shrub(x, z, r = 0.32) {
    ball(x, 0.21 + r * 0.5, z, r, 0.95 * r, r, '#447349');
    ball(x + r * 0.22, 0.3 + r * 0.86, z, r * 0.8, r * 0.76, r * 0.82, '#82a951');
  }
  function tree(x, z, h) {
    body.tube(x, 0.08 + h * 0.46, z, 0.075, h * 0.92, 0.075, walnut);
    ball(x, h, z, 0.47, 0.83, 0.47, '#2d714d');
    ball(x + 0.1, h + 0.32, z, 0.39, 0.57, 0.39, '#68934d');
    ball(x - 0.08, h - 0.12, z + 0.22, 0.38, 0.48, 0.36, '#43834d');
  }
  for (let side of [-1, 1]) {
    tree(3.29 * side, -3.85, 2.5);
    for (let j = 0; j < 6; j++) shrub(3.52 * side, 3.75 - j * 0.66, 0.28);
    tree(3.34 * side, 2.98, 1.77);
  }
  function walk(x, start, w) {
    const n = Math.ceil((4.94 - start) / 0.53);
    const d = (4.94 - start) / n;
    for (let j = 0; j < n; j++) box(x, 0.111, start + (j + 0.5) * d, w, 0.06, d - 0.064, '#ded7c7');
    for (let i = 0; i < 3; i++)
      box(x, 0.16 + 0.064 * i, start + 0.5 - i * 0.25, w + 0.23, 0.11 + 0.125 * i, 0.31, stone);
  }
  function hip(x, y, z, w, d, h, color) {
    const a = [x - w / 2, y, z + d / 2],
      b = [x + w / 2, y, z + d / 2],
      c = [x + w / 2, y, z - d / 2],
      e = [x - w / 2, y, z - d / 2];
    const f = [x - w * 0.24, y + h, z],
      g = [x + w * 0.24, y + h, z];
    box(x, y - 0.095, z, w, 0.18, d, metal);
    tri(a, b, f, color);
    tri(b, g, f, color);
    tri(b, c, g, color);
    tri(c, e, g, color);
    tri(e, f, g, color);
    tri(e, a, f, color);
    bar(f, g, 0.12, color);
    for (const [v, t] of [
      [a, f],
      [b, g],
      [c, g],
      [e, f],
    ])
      bar(v, t, 0.086, color);
    for (let i = 1; i <= 6; i++) {
      const t = i / 7;
      for (const side of [1, -1])
        box(
          x,
          y + h * t + 0.008,
          z + side * d * 0.5 * (1 - t),
          w * (1 - 0.52 * t),
          0.035,
          0.048,
          color
        );
    }
  }
  function windowPane(x, y, z, w, h, side = 0) {
    const offset = side || 1;
    const slab = (a, b, c, width, height, depth, color, target = body) => {
      if (side) target.box(x + c * offset, y + b, z + a, depth, height, width, color);
      else target.box(x + a, y + b, z + c, width, height, depth, color);
    };
    slab(0, 0, 0.034, w + 0.17, h + 0.18, 0.13, metal);
    slab(0, 0, 0.106, w, h, 0.025, '#326175', glass);
    slab(0, h * 0.31, 0.123, w, 0.08, 0.014, '#7293a0', glass);
    const panes = Math.ceil(w / 0.89);
    for (let j = 1; j < panes; j++) slab((j * w) / panes - w / 2, 0, 0.145, 0.05, h, 0.063, metal);
    slab(0, -h / 2 - 0.098, 0.09, w + 0.26, 0.094, 0.23, stone);
  }
  function door(x, z) {
    box(x, 1.54, z + 0.05, 1.13, 2.44, 0.13, metal);
    box(x, 1.54, z + 0.128, 0.9, 2.27, 0.036, timber);
    for (let i = 0; i < 7; i++) box(x, 0.56 + i * 0.31, z + 0.155, 0.88, 0.025, 0.026, walnut);
    box(x + 0.29, 1.42, z + 0.205, 0.046, 0.54, 0.07, '#e2c49a');
  }
  function rail(x, y, z, w) {
    for (let j = 0; j <= Math.ceil(w / 0.63); j++)
      box(x - w / 2 + (j * w) / Math.ceil(w / 0.63), y + 0.45, z, 0.049, 0.9, 0.049, metal);
    for (const h of [0.22, 0.49, 0.86]) box(x, y + h, z, w, 0.052, 0.056, h > 0.8 ? timber : metal);
  }
  function screens(x, y, z, w, h) {
    for (let i = 0; i < Math.round(w / 0.15); i++)
      box(x - w / 2 + 0.06 + i * 0.15, y, z, 0.082, h, 0.139, i % 2 ? timber : '#bc7644');
  }
  function sides(x, base, z, side) {
    for (const o of [-1.39, 1.08]) windowPane(x, base + 1.72, z + o, 1.2, 1.54, side);
  }
  function flowerBox(x, z, w) {
    box(x, 0.3, z, w, 0.43, 0.56, '#c3ab8e');
    for (let j = 0; j < 6; j++) {
      const xx = x + ((j - 2.5) * w) / 6;
      ball(xx, 0.56, z, 0.225, 0.2, 0.225, '#487540');
      ball(xx, 0.74, z, 0.078, 0.065, 0.085, j % 2 ? '#ed8666' : '#fff0b0');
    }
  }
  box(0, 0.23, -0.64, 6.39, 0.31, 6.86, stone);
  if (kind === '2 BHK') {
    box(0, 1.86, -0.84, 6.14, 3.02, 5.75, ivory);
    hip(0, 3.62, -0.84, 6.97, 6.53, 1.49, '#b55738');
    for (const sign of [-1, 1]) {
      windowPane(1.87 * sign, 1.8, 2.035, 1.65, 1.72);
      sides(3.07 * sign, 0.26, -0.84, sign);
      box(1.21 * sign, 1.84, 2.78, 0.16, 2.89, 0.15, walnut);
      flowerBox(2.04 * sign, 3.47, 1.6);
    }
    box(0, 3.08, 2.64, 2.84, 0.17, 1.63, timber);
    hip(0, 3.26, 2.64, 3.12, 1.8, 0.57, '#cf6e49');
    door(0, 2.035);
    walk(0, 2.75, 1.36);
  } else if (kind === '3 BHK') {
    box(0, 1.86, -0.78, 6.2, 3.04, 6.03, ivory);
    box(0, 3.45, -0.64, 6.74, 0.24, 6.8, slate);
    box(-0.92, 4.92, -1.43, 4.24, 2.87, 4.84, stone);
    box(-0.88, 6.4, -1.28, 4.86, 0.21, 5.47, ivory);
    box(-0.88, 6.54, -1.28, 4.75, 0.1, 5.37, metal);
    for (const sign of [-1, 1]) sides(3.1 * sign, 0.27, -0.78, sign);
    sides(-3.04, 3.43, -1.43, -1);
    windowPane(-1.32, 1.75, 2.24, 2.7, 2.04);
    door(1.3, 2.24);
    windowPane(-0.96, 4.94, 1, 3.35, 2.13);
    screens(-2.44, 4.93, 1.31, 1.15, 2.8);
    for (let j = 0; j < 7; j++) box(2.28, 6.21, -3.27 + j * 0.61, 2.08, 0.14, 0.14, timber);
    box(3.19, 4.87, 0.39, 0.17, 2.83, 0.17, metal);
    rail(0, 3.53, 2.66, 6.47);
    walk(1.3, 2.77, 1.45);
    screens(2.64, 1.81, 2.35, 0.66, 2.93);
    flowerBox(-1.52, 3.44, 2.04);
  } else if (kind === 'Villa') {
    box(0, 1.93, -0.95, 6.19, 3.21, 5.69, ivory);
    box(0, 3.57, -0.49, 6.89, 0.28, 6.91, stone);
    box(0, 5.15, -1.08, 5.88, 3, 5.63, ivory);
    hip(0, 6.74, -0.83, 6.94, 6.99, 1.55, '#39495b');
    for (const sign of [-1, 1]) {
      sides(sign * 3.095, 0.32, -0.95, sign);
      sides(sign * 2.94, 3.52, -1.08, sign);
      windowPane(sign * 1.89, 1.88, 1.9, 1.63, 2.26);
      windowPane(sign * 1.67, 5.04, 1.74, 1.95, 2.34);
      for (const x of [1.06, 3.01]) {
        box(sign * x, 3.49, 2.59, 0.225, 6.38, 0.238, x === 1.06 ? '#e3d3b9' : timber);
        box(sign * x, 0.65, 2.59, 0.35, 0.77, 0.35, stone);
      }
      rail(2.06 * sign, 3.69, 2.78, 1.83);
    }
    box(0, 4.97, 1.83, 1.1, 2.91, 0.18, walnut);
    screens(0, 4.97, 1.99, 0.99, 2.94);
    box(0, 3.45, 2.25, 2.46, 0.21, 1.68, timber);
    door(0, 1.9);
    walk(0, 2.77, 1.48);
    box(-2.07, 0.144, 3.94, 2.27, 0.106, 1.64, ivory);
    box(-2.07, 0.21, 3.94, 2.04, 0.028, 1.43, '#4bc1be');
    flowerBox(2.05, 3.7, 1.56);
  } else {
    for (const sign of [-1, 1]) {
      const x = 1.58 * sign,
        front = sign > 0 ? 1.96 : 2.29;
      box(x, 1.86, front - 3.02, 3.15, 3.04, 6.04, sign > 0 ? stone : ivory);
      box(x, 5, front - 3.37, 3.15, 3.14, 5.33, sign < 0 ? '#d9cab9' : ivory);
      box(x, 3.46, front - 2.69, 3.42, 0.25, 6.94, slate);
      box(x, 6.66, front - 2.84, 3.53, 0.3, 6.96, ivory);
      box(x, 6.87, front - 2.84, 3.48, 0.14, 6.9, slate);
      sides(3.155 * sign, 0.3, -0.78, sign);
      sides(3.155 * sign, 3.26, -1.15, sign);
      windowPane(sign * 2.34, 1.84, front, 1.03, 1.83);
      windowPane(x, 5.01, front - 0.7, 2.42, 2.34);
      screens(2.78 * sign, 5.04, front + 0.74, 0.76, 2.95);
      rail(x, 3.56, front + 0.94, 2.98);
      door(0.86 * sign, front);
      walk(0.86 * sign, 2.78, 1.27);
      flowerBox(sign * 2.45, 3.63, 1.34);
    }
    box(0, 3.39, 2.64, 0.24, 6.62, 1.52, walnut);
    box(0, 0.56, 4.01, 0.14, 0.97, 1.94, stone);
  }
  return [body.finish(), glass.finish()];
}

export function neighbourhood(scene, roads) {
  const cache = new Map(),
    drawn = new Map();
  const site = (row) => {
    if (!cache.has(row.uid)) cache.set(row.uid, buildingSite(row, roads));
    return cache.get(row.uid);
  };
  const group = new T.Group();
  scene.add(group);
  const cladding = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.84 });
  const glazing = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.26 });
  const batches = new Map();
  const transform = new T.Object3D();
  let signature = '';
  function sync(records, admin, selected, preview, base, selectedHeight) {
    const houses = [];
    for (const { row, status } of records) {
      const kind =
        row === selected && preview ? preview : !admin && status === 'Sold' ? soldHome(row) : null;
      if (kind) houses.push([row, kind, row === selected ? selectedHeight : base]);
    }
    const key = houses.map(([r, k, y]) => r.uid + k + y).join(',');
    if (key === signature) return false;
    signature = key;
    drawn.clear();
    for (const model of homes) {
      const list = houses.filter(([, kind]) => kind === model);
      let batch = batches.get(model);
      if (!batch && !list.length) continue;
      if (!batch) {
        const bounds = [];
        const meshes = architecture(model,bounds).map((g, i) => {
          const m = new T.InstancedMesh(g, i ? glazing : cladding, records.length);
          m.receiveShadow = m.castShadow = true;
          group.add(m);
          return m;
        });
        const envelope = bounds.reduce((box,part)=>box.union(part),new T.Box3());
        batch = { meshes, bounds, envelope, rows: [] };
        batches.set(model, batch);
      }
      const { meshes, rows } = batch;
      rows.length = 0;
      for (const [row, , height] of list) {
        const pos = site(row);
        if (!pos) continue;
        transform.position.set(pos.x, height, pos.z);
        transform.rotation.y = pos.angle;
        transform.scale.set(pos.sx, pos.sy, pos.sz);
        transform.updateMatrix();
        for (const mesh of meshes) mesh.setMatrixAt(rows.length, transform.matrix);
        rows.push(row);
        drawn.set(
          row.uid,
          height + pos.sy * (model === 'Villa' ? 8.38 : model === '2 BHK' ? 5.23 : 7.12)
        );
      }
      for (const mesh of meshes) {
        mesh.count = rows.length;
        mesh.instanceMatrix.needsUpdate = true;
        mesh.boundingSphere = null;
        mesh.visible = !!rows.length;
      }
    }
    return true;
  }
  // Test the screen rectangle of a label against only the selected instance.
  // Working in model space handles rotation, perspective and near-plane clipping.
  const instance = new T.Matrix4(), clip = new T.Matrix4(), crop = new T.Matrix4();
  const frustum = new T.Frustum();
  function labelMask(row, camera, width, height) {
    if (!row || !group.visible || !drawn.has(row.uid)) return null;
    for (const {meshes,rows,bounds,envelope} of batches.values()) {
      const index = rows.indexOf(row);
      if (index < 0) continue;
      meshes[0].getMatrixAt(index,instance);
      clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
        .multiply(meshes[0].matrixWorld).multiply(instance);
      return (x,y,halfW,halfH) => {
        crop.makeScale(width/(2*halfW),height/(2*halfH),1);
        crop.setPosition((width/2-x)/halfW,(y-height/2)/halfH,0);
        frustum.setFromProjectionMatrix(crop.multiply(clip));
        return frustum.intersectsBox(envelope) && bounds.some(box=>frustum.intersectsBox(box));
      };
    }
    return null;
  }
  return {
    site,
    labelMask,
    sync,
    group,
    drawn,
    lights(night) {
      glazing.emissive.set(night ? '#ffb962' : '#000000');
    },
    pick(caster) {
      if (!group.visible) return;
      const hit = caster.intersectObjects(
        group.children.filter((o) => o.visible),
        false
      )[0];
      if (hit)
        for (const b of batches.values())
          if (b.meshes.includes(hit.object)) return b.rows[hit.instanceId];
    },
  };
}
