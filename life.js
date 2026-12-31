import * as T from 'three';
import { kit } from './houses.js';
import { contains, distance, laneLoop } from './site.cjs';

const path3 = (points, y) =>
  new T.CatmullRomCurve3(
    points.map(([x, z]) => new T.Vector3(x, y, z)),
    true
  );
const pointAt = (path, t) => path.getPointAt(t % 1);
const up = new T.Vector3(0, 1, 0);
const flat = new T.Vector3(1, 0, 0);
const shadowTint = '#202a23';

function automobile(color) {
  const car = kit(),
    headlights = kit();
  const { box, ball } = car;
  const trim = '#20323b',
    window = '#345465';
  box(0, 0.54, 0, 1.61, 0.54, 3.48, color);
  box(0, 0.84, -0.1, 1.57, 0.24, 3.1, color);
  box(0, 1.07, -0.14, 1.43, 0.48, 1.96, window);
  const slope = new T.Quaternion();
  box(0, 1.1, 1.02, 1.41, 0.12, 0.74, window, slope.setFromAxisAngle(flat, 0.73));
  box(0, 1.11, -1.25, 1.41, 0.12, 0.64, window, slope.setFromAxisAngle(flat, -0.88));
  box(0, 1.383, -0.14, 1.46, 0.105, 1.89, color);
  box(0, 0.405, 1.753, 1.5, 0.125, 0.08, trim);
  box(0, 0.405, -1.753, 1.5, 0.125, 0.08, trim);
  box(0, 0.627, 1.75, 0.67, 0.22, 0.045, trim);
  box(0, 0.48, -1.8, 0.5, 0.13, 0.025, '#f8e9bf');
  for (const side of [-1, 1]) {
    box(side * 0.728, 1.117, -0.144, 0.056, 0.52, 0.085, trim);
    box(side * 0.795, 1.01, 0.74, 0.226, 0.122, 0.2, color);
    box(side * 0.802, 0.3, 0, 0.05, 0.104, 1.86, trim);
    for (const end of [-1, 1]) {
      box(side * 0.706, 1.1, -0.14 + end * 0.967, 0.066, 0.52, 0.083, color);
      ball(side * 0.55, 0.67, 1.74, 0.247, 0.11, 0.068, '#fff7d9');
      box(side * 0.551, 0.7, -1.757, 0.38, 0.152, 0.057, '#e33322');
    }
    headlights.box(side * 0.55, 0.665, 1.797, 0.36, 0.099, 0.038, '#ffebbb');
    headlights.box(side * 0.551, 0.699, -1.792, 0.32, 0.09, 0.03, '#ff220d');
  }
  return [car.finish(), headlights.finish()];
}
function streetLight() {
  const m = kit();
  m.tube(0, 2.45, 0, 0.067, 4.9, 0.067, '#354c54');
  m.tube(0, 0.39, 0, 0.113, 0.81, 0.113, '#30414a');
  m.bar([0, 4.46, 0], [0, 4.96, 1.24], 0.082, '#39474f');
  m.box(0, 4.98, 1.29, 0.34, 0.106, 0.85, '#2b3940');
  return m.finish();
}
function bench() {
  const m = kit();
  for (const x of [-0.68, 0.68]) {
    m.box(x, 0.22, 0, 0.09, 0.44, 0.43, '#334149');
    m.box(x, 0.64, -0.22, 0.077, 0.69, 0.08, '#334149');
  }
  for (let i = 0; i < 4; i++) m.box(0, 0.46, -0.195 + i * 0.13, 1.86, 0.085, 0.113, '#ac6031');
  for (let i = 0; i < 2; i++) m.box(0, 0.68 + i * 0.181, -0.22, 1.86, 0.15, 0.062, '#a75e2d');
  return m.finish();
}

function offsetRing(ring, amount, inside) {
  return ring.map(([x, z], i) => {
    const a = ring[(i + ring.length - 1) % ring.length],
      b = ring[(i + 1) % ring.length];
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0]) + Math.PI / 2;
    for (const side of [1, -1]) {
      const q = [x + side * amount * Math.cos(angle), z + side * amount * Math.sin(angle)];
      if (inside(q)) return q;
    }
    return [x, z];
  });
}

export function createLife(scene, plan, streets, softMap) {
  const root = new T.Group();
  scene.add(root);
  const material = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.74 });
  const lamplight = new T.MeshBasicMaterial({ color: '#fff4cd' });
  const bulbs = new T.MeshBasicMaterial({ vertexColors: true });
  const part = new T.Object3D();
  const tint = new T.Color();
  function batch(geometry, count, mat = material) {
    const mesh = new T.InstancedMesh(geometry, mat, count);
    mesh.count = 0;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    root.add(mesh);
    return mesh;
  }
  function add(mesh, position, rotation = 0, w = 1, h = 1, d = 1, color) {
    if (typeof rotation === 'number') part.rotation.set(0, rotation, 0);
    else part.quaternion.copy(rotation);
    part.position.copy(position);
    part.scale.set(w, h, d);
    part.updateMatrix();
    mesh.setMatrixAt(mesh.count, part.matrix);
    if (color) mesh.setColorAt(mesh.count, tint.set(color));
    mesh.count++;
  }
  const asphalt = (p) => plan.asphalt.some((s) => contains(p, s));
  const road = (p) => plan.roads.some((s) => contains(p, s));
  const paths = streets.drives.slice(0, 23);
  const parked = [];
  const drives = [];
  for (const line of paths) {
    const loop = laneLoop(line);
    if (loop.some((p) => !asphalt(p))) continue;
    const path = path3(loop, 0.06);
    const index = drives.length;
    drives.push({
      path,
      length: path.getLength(),
      speed: 3.9 + (index % 5) * 0.6,
      offset: (index * 0.413 + 0.19) % 1,
    });
    for (let i = 1; i < line.length; i += 6) {
      const [x, z] = line[i],
        a = line[i - 1];
      const normal = Math.atan2(z - a[1], x - a[0]) + Math.PI / 2;
      for (const sign of [1, -1]) {
        for (let r = 2; r < 7; r += 0.23) {
          const dx = Math.cos(normal) * sign,
            dz = Math.sin(normal) * sign;
          const q = [x + dx * r, z + dz * r];
          if (asphalt(q)) continue;
          if (
            road(q) &&
            !plan.trees.some((t) => distance(t, q) < 1.65) &&
            !parked.some((t) => distance(t, q) < 13)
          )
            parked.push([...q, Math.atan2(-dx, -dz)]);
          break;
        }
      }
    }
  }
  const lanterns = batch(streetLight(), parked.length + 60);
  const bars = batch(new T.BoxGeometry(0.27, 0.065, 0.75), parked.length + 60, lamplight);
  const poolMaterial = new T.MeshBasicMaterial({
    color: '#f7b35b',
    map: softMap,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    blending: T.AdditiveBlending,
  });
  const glow = batch(
    new T.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
    parked.length + 60,
    poolMaterial
  );
  function post(x, z, ang, base = 0) {
    if (lanterns.count >= lanterns.instanceMatrix.count) return;
    add(lanterns, new T.Vector3(x, base, z), ang);
    add(bars, new T.Vector3(x + 1.29 * Math.sin(ang), base + 4.9, z + 1.29 * Math.cos(ang)), ang);
    add(
      glow,
      new T.Vector3(x + 1.65 * Math.sin(ang), base + 0.094, z + 1.65 * Math.cos(ang)),
      ang,
      5,
      1,
      5
    );
  }
  for (const p of parked) post(...p);
  const seats = batch(bench(), 32);
  const walkers = [];
  function people(path, spacing, limit) {
    const length = path.getLength();
    const n = Math.min(limit, Math.ceil(length / spacing));
    for (let i = 0; i < n; i++) {
      const k = walkers.length;
      walkers.push({
        path,
        length,
        offset: (i + 0.29) / n,
        speed: 1.12 + (k % 5) * 0.079,
        sign: k % 3 ? 1 : -1,
      });
    }
  }
  for (const surface of plan.walks) {
    const ring = offsetRing(surface[0], 0.62, (p) => contains(p, surface));
    const path = path3(ring, 0.405);
    people(path, 31, 10);
    const n = Math.floor(path.getLength() / 23);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n,
        p = pointAt(path, t),
        dir = path.getTangentAt(t);
      for (const sign of [-1, 1]) {
        const q = [p.x + dir.z * 1.95 * sign, p.z - dir.x * 1.95 * sign];
        if (
          !plan.parks.some((s) => contains(q, s)) ||
          plan.walks.some((s) => contains(q, s)) ||
          plan.trees.some((a) => distance(q, a) < 1.26)
        )
          continue;
        const facing = Math.atan2(p.x - q[0], p.z - q[1]);
        if (i % 2 && seats.count < 32) add(seats, new T.Vector3(q[0], 0.37, q[1]), facing);
        else post(...q, facing, 0.36);
        break;
      }
    }
  }
  // Follow the kerb separately from the vehicle lanes.
  const pavements = plan.asphalt.flatMap((r) => r).filter((r) => r.length > 7);
  for (const ring of pavements.slice(0, 14)) {
    const border = offsetRing(ring, 0.23, (p) => road(p) && !asphalt(p));
    // Linear segments avoid cutting across road islands at sharp corners.
    const route = new T.CurvePath();
    const pts = border.map(([x, z]) => new T.Vector3(x, 0.065, z));
    pts.forEach((a, i) => route.add(new T.LineCurve3(a, pts[(i + 1) % pts.length])));
    people(route, 68, 14);
  }
  const cars = ['#f9f4e9', '#c74332', '#305576', '#e9ad38', '#578b80'].map((color) => {
    const [body, lights] = automobile(color);
    return [batch(body, drives.length), batch(lights, drives.length, bulbs)];
  });
  const tireMat = new T.MeshStandardMaterial({ color: '#252933' });
  const wheels = batch(
    new T.CylinderGeometry(0.312, 0.312, 0.216, 14).rotateZ(Math.PI / 2),
    drives.length * 4,
    tireMat
  );
  const hubs = batch(
    new T.CylinderGeometry(0.173, 0.173, 0.225, 10).rotateZ(Math.PI / 2),
    drives.length * 4,
    new T.MeshStandardMaterial({ color: '#c7ccc8' })
  );
  const personMat = new T.MeshStandardMaterial({ roughness: 0.95 });
  const joints = batch(new T.SphereGeometry(1, 8, 6), walkers.length * 10, personMat);
  const limbs = batch(new T.CylinderGeometry(0.9, 1, 1, 7), walkers.length * 9, personMat);
  const shade = batch(
    new T.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
    walkers.length + drives.length,
    new T.MeshBasicMaterial({
      color: shadowTint,
      map: softMap,
      transparent: true,
      depthWrite: false,
    })
  );
  const moving = [...cars.flat(), wheels, hubs, joints, limbs, shade];
  const roll = new T.Quaternion(),
    q = new T.Quaternion(),
    vec = new T.Vector3(),
    mid = new T.Vector3();
  function limb(a, b, r, color) {
    vec.subVectors(b, a);
    const height = vec.length();
    q.setFromUnitVectors(up, vec.normalize());
    mid.lerpVectors(a, b, 0.5);
    add(limbs, mid, q, r, height + 0.03, r, color);
  }
  const shirts = ['#ffb640', '#e66c5b', '#1d8e97', '#cbdae4', '#a9597e', '#faf0dd'];
  const skin = ['#ae694b', '#d59667', '#794737', '#d7a67e'];
  function animate(t, eye) {
    for (const mesh of moving) mesh.count = 0;
    for (const [i, car] of drives.entries()) {
      // Ease off the throttle around the bends. Cull actors at the lens so
      // stepping out into the roadway never puts the camera inside a car.
      const phase = (car.offset + (t * car.speed) / car.length) % 1;
      const u = (phase - 0.04 * Math.sin(4 * Math.PI * (phase + 2 / car.length)) + 1) % 1;
      const pos = pointAt(car.path, u);
      if (eye && pos.distanceToSquared(eye) < 21) continue;
      const tangent = car.path.getTangentAt(u);
      const yaw = Math.atan2(tangent.x, tangent.z);
      for (const mesh of cars[i % cars.length]) add(mesh, pos, yaw);
      q.setFromAxisAngle(up, yaw).multiply(roll.setFromAxisAngle(flat, (u * car.length) / 0.312));
      for (const x of [-0.72, 0.72])
        for (const z of [-1.06, 1.06]) {
          vec.set(x, 0.316, z).applyAxisAngle(up, yaw).add(pos);
          add(wheels, vec, q);
          add(hubs, vec, q);
        }
      add(shade, vec.copy(pos).setY(0.097), yaw, 1.37, 1, 2.63);
    }
    for (const [i, person] of walkers.entries()) {
      const u = (1 + person.offset + (((person.sign * t * person.speed) / person.length) % 1)) % 1;
      const pos = pointAt(person.path, u);
      if (eye && Math.hypot(eye.x - pos.x, eye.z - pos.z) < 1.2) continue;
      const dir = person.path.getTangentAt(u).multiplyScalar(person.sign);
      const yaw = Math.atan2(dir.x, dir.z);
      const phase = t * person.speed * 4.76 + i;
      const shift = 0.032 * Math.abs(Math.sin(phase));
      const cloth = shirts[i % shirts.length],
        skinColor = skin[i % skin.length],
        pants = i % 2 ? '#39495d' : '#50413a';
      const local = (x, y, z) => new T.Vector3(x, y, z).applyAxisAngle(up, yaw).add(pos);
      add(shade, local(0, 0.02, 0), yaw, 0.53, 1, 0.42);
      add(joints, local(0, 1.172 + shift, 0.02), yaw, 0.232, 0.36, 0.154, cloth);
      add(joints, local(0, 0.93 + shift, 0), yaw, 0.178, 0.129, 0.129, pants);
      add(joints, local(0, 1.636 + shift, 0.042), yaw, 0.116, 0.156, 0.13, skinColor);
      add(joints, local(0, 1.72 + shift, 0.009), yaw, 0.126, 0.103, 0.14, '#30282a');
      limb(local(0, 1.36 + shift, 0), local(0, 1.55 + shift, 0.03), 0.077, skinColor);
      for (const s of [-1, 1]) {
        const step = s * Math.sin(phase),
          lift = Math.max(0, Math.cos(phase) * s);
        const hip = local(0.095 * s, 0.92 + shift, 0),
          knee = local(0.095 * s, 0.51 + lift * 0.065, 0.15 * step + 0.13 * lift);
        const foot = local(0.095 * s, 0.095 + 0.15 * lift, 0.317 * step);
        limb(hip, knee, 0.088, pants);
        limb(knee, foot, 0.063, pants);
        add(
          joints,
          local(0.095 * s, 0.072 + 0.15 * lift, 0.317 * step + 0.061),
          yaw,
          0.072,
          0.065,
          0.145,
          '#272c35'
        );
        const shoulder = local(0.195 * s, 1.405 + shift, 0.031),
          elbow = local(0.252 * s, 1.135 + shift, -0.175 * step);
        const wrist = local(
          0.258 * s,
          0.896 + shift + 0.054 * Math.abs(step),
          -0.302 * step + 0.115
        );
        limb(shoulder, elbow, 0.077, cloth);
        limb(elbow, wrist, 0.047, skinColor);
        add(joints, wrist, yaw, 0.05, 0.072, 0.05, skinColor);
      }
    }
    for (const mesh of moving) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }
  animate(0);
  return {
    root,
    animate,
    lights(night) {
      glow.visible = night;
      lamplight.color.set(night ? '#fff3bc' : '#bbc7c3');
      bulbs.color.setScalar(night ? 2.2 : 1);
    },
  };
}

// Bend just the crowns. The phase is spatial, so nearby foliage shares a gust.
export function wind(mesh, clock) {
  mesh.material.onBeforeCompile = (shader) => {
    shader.uniforms.breeze = clock;
    shader.vertexShader =
      'uniform vec2 breeze;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        [
          '#include <begin_vertex>',
          'float phase=dot(instanceMatrix[3].xz,vec2(.19,.075));',
          'float gust=sin(breeze.x*1.84+phase)+.36*sin(breeze.x*3.9+phase*2.3);',
          'transformed.xz+=vec2(.057,.024)*gust*(.86+position.y*.54)*breeze.y;',
        ].join('\n')
      );
  };
}
