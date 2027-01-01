import { roadGrid, routeTo } from './visitRoute.js';
import { createVisit } from './siteVisit.js';
import { plotOverlay } from './plotOverlay.js';
import { contains, streets, parkPoint, distance } from './site.cjs';
import { neighbourhood } from './houses.js';
import { createLife, wind } from './life.js';
import { climate } from './climate.js';
import { walkControls } from './walk.js';
import { availability, statuses } from './records.cjs';
import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

function outline(rings) {
  const pts = (ring) => ring.map(([x, z]) => new T.Vector2(x, -z));
  const result = new T.Shape(pts(rings[0]));
  for (const hole of rings.slice(1)) result.holes.push(new T.Path(pts(hole)));
  return result;
}
function geometry(rings, base, depth = 0) {
  const shape = outline(rings);
  const g =
    depth > 0
      ? new T.ExtrudeGeometry(shape, { depth, bevelEnabled: false })
      : new T.ShapeGeometry(shape);
  g.rotateX(-Math.PI / 2);
  return g.translate(0, base, 0);
}
const TOP = 1.365,
  LOW = 0.22;
// Keep every label on its own plot. In dense rows, shrink adjacent
// labels to fit their projected spacing instead of dropping one of them.
function fitOverviewLabels(items) {
  const maxFont = 13;
  const widest = items.reduce((width, item) => Math.max(width, item.em), 0);
  items.sort((a, b) => a.x - b.x);
  for (let i = 0; i < items.length; i++) {
    const a = items[i];
    for (let j = i + 1; j < items.length; j++) {
      const b = items[j];
      const dx = b.x - a.x;
      if (dx > maxFont * widest) break;
      const fit = Math.max((2 * dx) / (a.em + b.em), Math.abs(a.y - b.y));
      a.font = Math.min(a.font, fit);
      b.font = Math.min(b.font, fit);
    }
    const scale = Math.max(0.12, a.font / maxFont);
    a.label.style.transform = `translate(-50%, -50%) scale(${scale * 0.88}, ${scale})`;
  }
}
function centre(row) {
  return new T.Vector3(row.anchor[0], TOP, row.anchor[1]);
}
// Keep the original green, blue and sand row view. Batch all inset meshes
// into one geometry and update only the affected colour and height ranges.
function plotLayer(plan, scene) {
  const palette = ['#198775', '#527db0', '#e7d9b8', '#8964a9', ...Object.values(availability), '#19c974', '#bdc8c1'];
  const shades = ['#e2d4b7', '#e8daba', '#eadfc4', '#e8d7b6', '#e6dbbf', '#e3d6b8'];
  let start = 0;
  const ranges = new Map();
  const shapes = plan.plots.map((row, i) => {
    const g = geometry(row.inset[0], 0, 1);
    const count = g.attributes.position.count;
    ranges.set(row.uid, { start, count, index: i, category: -1 });
    start += count;
    return g;
  });
  const merged = mergeGeometries(shapes);
  shapes.forEach((g) => g.dispose());
  const { position, normal } = merged.attributes;
  const colors = new T.BufferAttribute(new Float32Array(start * 3), 3);
  merged.setAttribute('color', colors);
  const originalY = Array.from({ length: start }, (_, i) => position.getY(i) > 0.5);
  const mesh = new T.Mesh(
    merged,
    new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.93 })
  );
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);
  function style(row, category) {
    const range = ranges.get(row.uid);
    if (range.category === category) return false;
    range.category = category;
    const color = new T.Color(
      category === 2 ? shades[range.index % shades.length] : palette[category]
    );
    const wall = color.clone().multiplyScalar(0.5);
    for (let i = range.start; i < range.start + range.count; i++) {
      const face = normal.getY(i) > 0.9 ? color : wall;
      colors.setXYZ(i, face.r, face.g, face.b);
      position.setY(i, originalY[i] ? (category === 2 ? LOW : TOP) : 0.11);
    }
    colors.needsUpdate = true;
    position.needsUpdate = true;
    merged.boundingSphere = null;
    return true;
  }
  return { mesh, style };
}
function scenery(plan, scene, windTime) {
  let roadMaterial;
  let seed = 1343;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const batches = new Map(),
    landscape = new T.Group();
  scene.add(landscape);
  function paint(rings, base, depth, color) {
    const key = color + (depth ? 's' : 'f');
    if (!batches.has(key)) batches.set(key, { color, items: [] });
    batches.get(key).items.push(geometry(rings, base, depth));
  }
  for (const s of plan.site) {
    paint(s, -6.8, 1.35, '#736551');
    paint(s, -5.45, 4.7, '#c7ae88');
    paint(s, -0.75, 0.75, '#9baf79');
    paint(s, 0.001, 0, '#e1ddc8');
  }
  for (const s of plan.roads) paint(s, 0.025, 0, '#c7c3b4');
  for (const s of plan.asphalt) paint(s, 0.055, 0, '#646971');
  for (const s of plan.parks) paint(s, 0.04, 0.32, '#97bc6a');
  for (const s of plan.walks) paint(s, 0.395, 0, '#ead2a0');
  for (const row of plan.plots) paint(row.shape, 0.104, 0, '#faf5df');
  for (const row of plan.other) {
    paint(row.shape, 0.104, 0, '#faf5df');
    paint(row.inset[0], LOW, 0, '#c19874');
  }
  for (const { items, color } of batches.values()) {
    const mesh = new T.Mesh(
      mergeGeometries(items),
      new T.MeshStandardMaterial({ color, roughness: 0.93 })
    );
    if (color === '#646971') roadMaterial = mesh.material;
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
    items.forEach((item) => item.dispose());
  }
  const trunk = new T.CylinderGeometry(0.72, 1, 1, 7);
  const oak = new T.IcosahedronGeometry(1, 1);
  const cypress = new T.IcosahedronGeometry(1, 1);
  const box = new T.BoxGeometry(1, 1, 1);
  const ball = new T.IcosahedronGeometry(1, 0);
  const props = new Map();
  function add(geo, x, y, z, w, h, d, angle, color) {
    if (!props.has(geo)) props.set(geo, []);
    const obj = new T.Object3D();
    obj.position.set(x, y, z);
    obj.rotation.y = angle;
    obj.scale.set(w, h, d);
    obj.updateMatrix();
    props.get(geo).push([obj.matrix, new T.Color(color)]);
  }
  for (const [x, z, u, v] of plan.dashes) {
    const angle = Math.atan2(x - u, z - v);
    add(
      box,
      (x + u) / 2,
      0.083,
      (z + v) / 2,
      0.174,
      0.02,
      Math.hypot(x - u, z - v),
      angle,
      '#f3edda'
    );
  }
  const leafy = [
    '#346146',
    '#517f44',
    '#6e944c',
    '#487f51',
    '#91a84e',
    '#668847',
    '#386446',
    '#859942',
    '#53875b',
  ];
  const pick = () => leafy[Math.floor(rand() * leafy.length)];
  const shadows = [];
  for (const [x, z, r] of plan.trees) {
    const c = rand() < 0.21,
      color = pick();
    const h = 0.7 + r * (c ? 1.86 : 1.55);
    add(trunk, x, h * 0.45, z, r * 0.12, h * 0.93, r * 0.12, 0, '#614a36');
    if (c) {
      add(cypress, x, h + 0.5, z, r * 0.68, r * 1.78, r * 0.68, rand() * 3, '#316749');
    } else {
      add(oak, x, h, z, r * 0.97, r * 0.98, r * 0.93, rand() * 4, color);
      for (let j = 0; j < 3; j++) {
        const a = j * 2.094 + rand() * 0.45;
        add(
          ball,
          x + r * 0.55 * Math.sin(a),
          h + r * (rand() * 0.68 - 0.32),
          z + r * 0.55 * Math.cos(a),
          0.67 * r,
          0.69 * r,
          0.64 * r,
          a,
          j === 0 ? pick() : color
        );
      }
    }
    shadows.push([x, z, r * (c ? 1.4 : 2.05)]);
  }
  for (const [geo, items] of props) {
    const mesh = new T.InstancedMesh(
      geo,
      new T.MeshStandardMaterial({ flatShading: true, roughness: 1 }),
      items.length
    );
    items.forEach(([matrix, col], i) => {
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, col);
    });
    mesh.receiveShadow = mesh.castShadow = geo !== box;
    if (geo !== trunk && geo !== box) wind(mesh, windTime);
    (geo === box ? scene : landscape).add(mesh);
  }
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const ctx = cv.getContext('2d'),
    gradient = ctx.createRadialGradient(32, 32, 1, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(24,38,7,.40)');
  gradient.addColorStop(0.4, 'rgba(24,38,7,.21)');
  gradient.addColorStop(1, 'rgba(24,38,7,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  const map = new T.CanvasTexture(cv);
  const ao = new T.InstancedMesh(
    new T.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
    new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false }),
    shadows.length
  );
  shadows.forEach(([x, z, r], i) =>
    ao.setMatrixAt(i, new T.Matrix4().makeScale(r, 1, r).setPosition(x, 0.44, z))
  );
  landscape.add(ao);
  return { landscape, roadMaterial, softMap: map };
}

export const TOUR_MS = 7500;

export function start(host, plan, select, viewChange, introduction = null) {
  const scene = new T.Scene(),
    camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 3500);
  const renderer = new T.WebGLRenderer({
    antialias: true,
    alpha: true,
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  const el = renderer.domElement;
  el.setAttribute('aria-label', 'Interactive site model');
  host.appendChild(el);
  const sun = new T.DirectionalLight('#fff0d6', 2.24);
  sun.position.set(-350, 550, -310);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, {
    left: -405,
    right: 405,
    bottom: -405,
    top: 405,
    near: 50,
    far: 1450,
  });
  const resolution = Math.min(
    renderer.capabilities.maxTextureSize,
    host.clientWidth < 690 ? 2048 : 4096
  );
  sun.shadow.mapSize.set(resolution, resolution);
  sun.shadow.normalBias = 0.09;
  sun.shadow.bias = -0.00013;
  sun.shadow.radius = 3;
  sun.shadow.intensity = 0.74;
  const hemi = new T.HemisphereLight('#fffdf3', '#efe5da', 1.68);
  const fill = new T.DirectionalLight('#fff0d7', 0.69);
  fill.position.set(170, 180, 330);
  const porch = new T.PointLight('#ffc181', 0, 8, 1.65);
  scene.add(sun, sun.target, hemi, fill, porch);
  const floor = new T.Mesh(
    new T.PlaneGeometry(5000, 5000).rotateX(-Math.PI / 2),
    new T.ShadowMaterial({ opacity: 0.16 })
  );
  floor.position.y = -6.88;
  floor.receiveShadow = true;
  scene.add(floor);
  const windTime = { value: new T.Vector2(0, 1) };
  const { landscape, roadMaterial, softMap } = scenery(plan, scene, windTime);
  const plots = plotLayer(plan, scene);
  const ways = streets(plan);
  let grid, ride, picking, gate;
  const pin=document.createElement('span');
  pin.className='entrancePin';
  pin.textContent='Entrance';
  pin.hidden=true;
  host.appendChild(pin);
  const homes = neighbourhood(scene, ways.centres);
  const life = createLife(scene, plan, ways, softMap);
  const weather = climate(scene, sun, hemi, floor, roadMaterial, life, homes, windTime);
  const eye = new T.PerspectiveCamera(50, 1, 0.07, 1500);
  const orbit = new OrbitControls(eye, el);
  orbit.enabled = false;
  orbit.enablePan = false;
  orbit.minDistance = 3;
  orbit.maxDistance = 88;
  orbit.maxPolarAngle = Math.PI * 0.531;
  orbit.rotateSpeed = 0.55;
  let near = false,
    rows = [],
    adminView = false,
    preview = null;
  let options = {
    night: false,
    rain: false,
    motion: !matchMedia('(prefers-reduced-motion: reduce)').matches,
  };
  let dirty = true,
    last = 0,
    time = 0,
    timer;
  const walk = walkControls(
    eye,
    el,
    plan,
    () => reset('3D'),
    schedule,
    (x, z) => {
      if (landscape.visible && plan.trees.some((t) => Math.hypot(x - t[0], z - t[1]) < 0.32))
        return true;
      for (const row of plan.plots)
        if (homes.drawn.has(row.uid)) {
          const p = homes.site(row),
            dx = x - p.x,
            dz = z - p.z;
          const u = (dx * Math.cos(p.angle) - dz * Math.sin(p.angle)) / p.sx;
          const v = (dx * Math.sin(p.angle) + dz * Math.cos(p.angle)) / p.sz;
          if (Math.abs(u) < 3.35 && v < 2.68 && v > -4.15) return true;
        }
      return false;
    }
  );
  const raised = new Set();
  const sold = new Set();
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  const mark = new T.Mesh(new T.BufferGeometry(), new T.MeshStandardMaterial({ color: '#ed783f' }));
  mark.visible = false;
  scene.add(mark);
  const controls = new OrbitControls(camera, el);
  controls.maxPolarAngle = Math.PI * 0.425;
  controls.minPolarAngle = 0.001;
  controls.screenSpacePanning = false;
  controls.zoomToCursor = true;
  controls.zoomSpeed = 1.35;
  controls.rotateSpeed = 0.65;
  const compass = document.createElement('span');
  compass.className = 'layoutCompass';
  compass.textContent = 'N';
  compass.setAttribute('aria-label', 'North');
  compass.hidden = true;
  host.appendChild(compass);
  let northAngle = null;
  const cameraDirection = new T.Vector3();
  const currentPlotLabel = document.createElement('span');
  currentPlotLabel.className = 'currentPlotLabel';
  currentPlotLabel.hidden = true;
  host.appendChild(currentPlotLabel);
  const measurements = plotOverlay(host);
  const labelled = plan.plots.map((row) => {
    const label = document.createElement('span');
    label.className = 'number';
    label.textContent = row.number || '';
    label.hidden = true;
    host.appendChild(label);
    return { row, label, pt: centre(row) };
  });
  const corners = plan.site.flatMap((s) => s[0]);
  let width,
    height,
    fit,
    showIds = true,
    selected = null,
    frame = 0,
    tween = 0;
  let mode = '3D',
    initial = true;
  let opening = introduction;
  let openingView, openingStart;
  function arrange() {
    const mobile = width < 690;
    const ang = mode === 'Plan' ? 0 : mobile ? -0.96 : 0.39;
    const phi = mode === 'Plan' ? 0.001 : mobile ? 0.54 : 0.86;
    const ca = Math.cos(ang),
      sa = Math.sin(ang);
    const xs = corners.map(([x, z]) => x * ca - z * sa),
      zs = corners.map(([x, z]) => x * sa + z * ca);
    const centreX = (Math.max(...xs) + Math.min(...xs)) / 2,
      centreZ = (Math.max(...zs) + Math.min(...zs)) / 2;
    const xSpan = Math.max(...xs) - Math.min(...xs),
      zSpan = Math.max(...zs) - Math.min(...zs);
    fit = Math.min(
      (width - (mobile ? 32 : 168)) / xSpan,
      (height - (mobile ? 103 : 100)) / (zSpan * Math.cos(phi) + 15)
    );
    fit = Math.max(fit, 0.18);
    controls.minZoom = fit * 0.6;
    controls.maxZoom = Math.max(26, fit * 24);
    const target = new T.Vector3(centreX * ca + centreZ * sa, 0, centreZ * ca - centreX * sa);
    return { ang, phi, zoom: fit, target };
  }
  function prepareOpening(end) {
    const center = [end.target.x,end.target.z];
    const point = ([x,z]) => new T.Vector3(x,0,z);
    const plots = plan.plots.map(row => row.anchor);
    const closest = (points, to) => points.reduce((a,b) =>
      distance(a,to) <= distance(b,to) ? a : b);
    const park = parkPoint(plan);
    const destination = park || center;
    // Pick a stretch of road approaching the park rather than crossing the
    // entire site at street zoom. Some imports only have road outlines.
    let start, junction, best = Infinity;
    const span = Math.max(width,height)/end.zoom;
    function consider(a,b) {
      const length = distance(a,b);
      if (!length) return;
      const score = distance(b,destination) - Math.min(length,span*.18)*.45;
      if (score >= best) return;
      best = score;
      junction = point(b);
      start = junction.clone().lerp(point(a),Math.min(1,span*.2/length));
    }
    for (const line of ways.drives) {
      const steps = Math.max(3,Math.round(span*.18/5.6));
      for (let i=0;i<line.length;i++) {
        consider(line[Math.max(0,i-steps)],line[i]);
        consider(line[Math.min(line.length-1,i+steps)],line[i]);
      }
    }
    if (!start) {
      for (const [ring] of plan.roads) {
        ring.forEach((a,i)=>{
          const b = ring[(i+1)%ring.length];
          consider(a,b);
          consider(b,a);
        });
      }
    }
    const block = point(closest(plots,center));
    start ||= point(ways.centres.length ? closest(ways.centres,center) : plots[0]);
    if (plan.entrance) start=point(plan.entrance);
    junction ||= start.clone().lerp(block,.5);
    const green = park ? point(park) : junction.clone().lerp(block,.5);
    // Frame several real plot centres just inside the residential area.
    const toward = green.clone().lerp(block,park ? .38 : .8);
    const target = [toward.x,toward.z];
    const group = plots.slice().sort((a,b)=>distance(a,target)-distance(b,target)).slice(0,5);
    const homes = group.reduce((sum,p)=>sum.add(point(p)),new T.Vector3()).divideScalar(group.length);
    // Fit the initial overhead frame independently of the tilted final view.
    const ang = end.ang - .32, phi = .16;
    const c = Math.cos(ang), s = Math.sin(ang);
    let halfWidth = 1, halfHeight = 1;
    for (const [x,z] of corners) {
      const dx = x-end.target.x, dz = z-end.target.z;
      halfWidth = Math.max(halfWidth, Math.abs(dx*c-dz*s));
      halfHeight = Math.max(halfHeight, Math.abs(dx*s+dz*c));
    }
    const zoom = .82 * Math.min(width/(2*halfWidth),height/(2*halfHeight));
    const path = new T.CatmullRomCurve3([end.target,start,junction,green,homes,end.target]);
    const close = Math.min(end.zoom*4.8, Math.max(end.zoom*1.6,Math.min(width,height)/45));
    // Time, zoom, tilt and heading, in the same order as the path points.
    const stops = [
      [0,zoom,phi,ang],
      [.23,close*.8,1.00,end.ang-.21],
      [.39,close,1.08,end.ang-.10],
      [.56,close*.82,.87,end.ang+.06],
      [.74,close*1.12,.98,end.ang+.17],
      [1,end.zoom,end.phi,end.ang]
    ];
    openingView = {path,stops};
  }
  function openingPose(t) {
    const {path,stops} = openingView;
    let i = 0;
    while (i < stops.length-2 && t>stops[i+1][0]) i++;
    const a = stops[i], b = stops[i+1];
    const u = (t-a[0])/(b[0]-a[0]);
    const ease = u*u*(3-2*u);
    const blend = (x,y) => x+(y-x)*ease;
    const progress = i===0 ? u*u*(2-u) : i===stops.length-2 ? u*(1+u-u*u) : u;
    path.getPoint((i+progress)/(stops.length-1),controls.target);
    camera.zoom = Math.exp(blend(Math.log(a[1]),Math.log(b[1])));
    camera.updateProjectionMatrix();
    camera.position.setFromSphericalCoords(950,blend(a[2],b[2]),blend(a[3],b[3])).add(controls.target);
    camera.lookAt(controls.target);
  }
  function skipIntro() {
    if (!opening) return;
    const done = opening.finish;
    opening = null;
    if (openingView) {
      openingPose(1);
      controls.update();
      openingView = null;
    }
    done();
    schedule();
  }
  function finishRide() {
    if (!ride) return;
    const {done,row,animation}=ride;
    ride=null;
    animation.dispose();
    setMode('3D');
    shadows();
    const frame=arrange();
    fly({...frame,target:centre(row),zoom:Math.max(frame.zoom,Math.min(width,height)/85)},0);
    done();
  }
  function draw(now) {
    frame = 0;
    if (document.hidden || !width || !height) return;
    if (opening && openingView) {
      const t = openingStart == null ? 0 : Math.max(0,(now-openingStart)/TOUR_MS);
      if (t >= 1) skipIntro();
      else openingPose(t);
    }
    const delta = last ? Math.min(0.09, (now - last) / 1000) : 0;
    last = now;
    if (ride && ride.animation.update(delta,eye,orbit.target)) finishRide();
    const moving = options.motion && mode !== 'Plan' && !document.querySelector('dialog[open]');
    if (moving) time += delta;
    if (mode === 'Walk') walk.update(delta);
    if (life.root.visible) life.animate(time, near ? eye.position : null);
    const view = near ? eye : camera;
    weather.update(time, view, near ? orbit.target : controls.target, width);
    if (near && mode !== 'Walk' && eye.position.y < 0.53) {
      eye.position.y = 0.53;
      eye.lookAt(orbit.target);
    }
    renderer.render(scene, view);
    if (ride) { schedule(); return; }
    if (picking && gate) {
      const v=new T.Vector3(gate[0],.06,gate[1]).project(view);
      pin.hidden=Math.abs(v.x)>1 || Math.abs(v.y)>1;
      pin.style.left=(v.x+1)*width/2+'px';
      pin.style.top=(1-v.y)*height/2+'px';
    }
    if (opening && openingView) {
      if (openingStart == null) {
        openingStart = performance.now();
        opening.begin();
      }
      schedule();
      return;
    }
    if (northAngle != null) {
      view.getWorldDirection(cameraDirection);
      const heading = Math.atan2(cameraDirection.x, -cameraDirection.z) * 180 / Math.PI;
      compass.style.setProperty('--bearing', (northAngle - heading) + 'deg');
    }
    if (moving || walk.moving()) {
      timer = setTimeout(
        () => {
          if (!frame) frame = requestAnimationFrame(draw);
        },
        walk.moving() ? 0 : near ? 19 : 39
      );
    }
    if (!dirty) return;
    dirty = false;
    const p = new T.Vector3();
    const overview = [];
    const closeView = ['Walk', 'Plot', 'Street'].includes(mode);
    currentPlotLabel.hidden = true;
    if (closeView && showIds) {
      const currentPlot = mode === 'Walk'
        ? labelled.find(({ row }) => contains([eye.position.x, eye.position.z], row.shape))
        : labelled.find(({ row }) => row === selected);
      if (currentPlot?.label.textContent) {
        currentPlotLabel.textContent = 'Plot ' + currentPlot.label.textContent;
        currentPlotLabel.hidden = false;
      }
    }
    const nearby = [];
    const overlapsHouse = homes.labelMask(selected,view,width,height);
    for (const { label, row, pt } of labelled) {
      if ((near && !closeView) || !showIds || !label.textContent) {
        label.hidden = true;
        continue;
      }
      p.copy(pt);
      const roof = homes.group.visible ? homes.drawn.get(row.uid) : undefined;
      let depth = 0, badge = false;
      if (closeView) {
        const lift = T.MathUtils.clamp((6 - eye.position.y) / 4, 0, 1);
        p.y = roof != null ? roof + 0.15 + lift * 0.5 : 0.27 + lift;
        depth = p.distanceTo(eye.position);
        badge = depth < 35 && eye.position.y < 10;
        p.project(eye);
      } else {
        p.y = (raised.has(row.uid) ? TOP : LOW) + (row === selected ? 0.56 : 0.03);
        if (roof != null) p.y = roof + 0.15;
        p.project(camera);
      }
      label.classList.toggle('nearNumber', badge);
      label.hidden = Math.abs(p.x) > 0.99 || Math.abs(p.y) > 0.99 ||
        (closeView && (p.z < -1 || p.z > 1));
      if (label.hidden) continue;
      const x = ((p.x + 1) * width) / 2;
      const y = ((1 - p.y) * height) / 2;
      if (row !== selected && overlapsHouse?.(x,y,label.textContent.length*4.2+(badge?10:3),badge?13:9)) {
        label.hidden = true;
        continue;
      }
      label.style.left = x + 'px';
      label.style.top = y + 'px';
      label.classList.toggle('picked', row === selected);
      if (closeView) nearby.push({ label, x, y, depth, badge, selected: row === selected });
      else if (row === selected) label.style.transform = '';
      else overview.push({ label, x, y, font: 13, em: label.textContent.length * 0.55 + 0.2 });
    }
    if (nearby.length) {
      nearby.sort((a, b) => Number(b.selected) - Number(a.selected) || a.depth - b.depth);
      const visible = [];
      for (const item of nearby) {
        const scale = item.badge || item.selected ? 1 : T.MathUtils.clamp(44 / item.depth, 0.76, 1);
        item.label.style.transform = `translate(-50%, -50%) scale(${scale})`;
        item.halfWidth = (item.label.textContent.length * 4 + (item.badge ? 7 : 1)) * scale;
        item.halfHeight = (item.badge ? 11 : 7) * scale;
        item.label.hidden = visible.some(other =>
          Math.abs(item.x - other.x) < item.halfWidth + other.halfWidth &&
          Math.abs(item.y - other.y) < item.halfHeight + other.halfHeight);
        if (!item.label.hidden) visible.push(item);
      }
    }
    if (overview.length) fitOverviewLabels(overview);
    const measured = !adminView && selected && !['Walk','Park'].includes(mode) ? selected : null;
    const lift = near ? .269 : (raised.has(selected?.uid) ? TOP : LOW) + .55;
    measurements.draw(measured,view,width,height,lift,
      showIds && !near && !homes.drawn.has(selected?.uid),near ? nearby : overview);
  }
  function schedule() {
    clearTimeout(timer);
    dirty = true;
    if (!frame) frame = requestAnimationFrame(draw);
  }
  function stop() {
    cancelAnimationFrame(tween);
    tween = 0;
  }
  function fly(
    { target, zoom, ang = controls.getAzimuthalAngle(), phi = controls.getPolarAngle() },
    duration = 520
  ) {
    stop();
    const from = controls.target.clone(),
      z0 = camera.zoom,
      p0 = controls.getPolarAngle(),
      a0 = controls.getAzimuthalAngle();
    const t0 = performance.now();
    const da = Math.atan2(Math.sin(ang - a0), Math.cos(ang - a0));
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) duration = 0;
    function tick(now) {
      const t = duration ? Math.min(1, (now - t0) / duration) : 1;
      const f = t * t * (3 - 2 * t);
      camera.zoom = z0 * Math.pow(zoom / z0, f);
      camera.updateProjectionMatrix();
      controls.target.lerpVectors(from, target, f);
      camera.position
        .setFromSphericalCoords(950, p0 + (phi - p0) * f, a0 + da * f)
        .add(controls.target);
      controls.update();
      schedule();
      if (t < 1) tween = requestAnimationFrame(tick);
      else tween = 0;
    }
    tick(t0);
  }
  function wake() {
    last = 0;
    schedule();
  }
  document.addEventListener('visibilitychange', wake);
  document.addEventListener('close', wake, true);
  orbit.addEventListener('change', schedule);
  controls.addEventListener('change', schedule);
  controls.addEventListener('start', stop);
  const resize = new ResizeObserver(() => {
    width = host.clientWidth;
    height = host.clientHeight;
    if (!height || !width) return;
    renderer.setSize(width, height);
    Object.assign(camera, {
      left: -width / 2,
      right: width / 2,
      bottom: -height / 2,
      top: height / 2,
    });
    const oldFit = fit;
    const params = arrange();
    if (opening) {
      prepareOpening(params);
      schedule();
    } else if (near && selected && (mode === 'Plot' || mode === 'Street')) visit(mode);
    else if (near) {
      perspective();
      schedule();
    } else if (initial || Math.abs(oldFit - camera.zoom) < 0.03) fly(params, 0);
    else {
      camera.updateProjectionMatrix();
      schedule();
    }
    initial = false;
  });
  resize.observe(host);
  const caster = new T.Raycaster(),
    plane = new T.Plane(new T.Vector3(0, 1, 0), -TOP);
  let press = null;
  function down(e) {
    press = [e.clientX, e.clientY];
  }
  function up(e) {
    if (
      mode === 'Walk' ||
      e.button !== 0 ||
      !press ||
      Math.hypot(e.clientX - press[0], e.clientY - press[1]) > 5
    )
      return;
    const rect = el.getBoundingClientRect();
    caster.setFromCamera(
      new T.Vector2(
        ((e.clientX - rect.x) * 2) / width - 1,
        1 - ((e.clientY - rect.y) * 2) / height
      ),
      near ? eye : camera
    );
    if (picking) {
      const hit=caster.ray.intersectPlane(new T.Plane(new T.Vector3(0,1,0),-.055),new T.Vector3());
      if (!hit) return;
      const p=[hit.x,hit.z];
      const valid=plan.roads.some(r=>contains(p,r)) && !plan.parks.some(r=>contains(p,r))
        && !plan.plots.some(r=>contains(p,r.shape));
      picking(valid ? p : null);
      return;
    }
    const building = homes.pick(caster);
    if (building) {
      if (building !== selected) select(building);
      return;
    }
    if (near) {
      const groundHit = caster.ray.intersectPlane(
        new T.Plane(new T.Vector3(0, 1, 0), -0.21),
        new T.Vector3()
      );
      if (groundHit && groundHit.distanceTo(eye.position) < 95) {
        const row = plan.plots.find((r) => contains([groundHit.x, groundHit.z], r.shape));
        if (row && row !== selected) select(row);
      }
      return;
    }
    const high = caster.ray.intersectPlane(plane, new T.Vector3());
    if (high) {
      const elevated = plan.plots.find(
        (r) => raised.has(r.uid) && contains([high.x, high.z], r.shape)
      );
      if (elevated) {
        select(elevated);
        return;
      }
    }
    const hit = caster.ray.intersectPlane(
      new T.Plane(new T.Vector3(0, 1, 0), -LOW),
      new T.Vector3()
    );
    if (!hit) return;
    const row = plan.plots.find((r) => contains([hit.x, hit.z], r.shape));
    if (row) select(row);
  }
  function lighting() {
    fill.intensity = options.night ? 0.11 : options.rain ? 0.24 : near ? 0.76 : 0.15;
    const front = near && selected && homes.drawn.has(selected.uid) ? homes.site(selected) : null;
    porch.intensity = front && options.night ? 15 : 0;
    if (front)
      porch.position.set(
        front.x + Math.sin(front.angle) * 3.18 * front.sz,
        2.72 * front.sy,
        front.z + Math.cos(front.angle) * 3.18 * front.sz
      );
  }
  function shadows(centre) {
    const span = near && mode !== 'Walk' ? 83 : 405;
    const target = near && mode !== 'Walk' ? centre : new T.Vector3();
    sun.target.position.copy(target);
    sun.position.set(-350, 550, -310).add(target);
    Object.assign(sun.shadow.camera, { left: -span, right: span, top: span, bottom: -span });
    sun.shadow.camera.updateProjectionMatrix();
    renderer.shadowMap.needsUpdate = true;
  }
  function syncHomes() {
    homes.group.visible = mode !== 'Plan';
    if (
      homes.sync(rows, adminView, selected, preview, near ? 0.215 : TOP, near ? 0.27 : TOP + 0.55)
    )
      renderer.shadowMap.needsUpdate = true;
    lighting();
  }
  function highlight(row) {
    selected = row;
    mark.visible = Boolean(row);
    if (mark.visible) {
      mark.material.color.set(sold.has(row.uid) ? '#b42d3c' : '#ed783f');
      mark.geometry.dispose();
      mark.geometry = geometry(
        row.inset[0],
        near ? 0.214 : (raised.has(row.uid) ? TOP : LOW) + 0.02,
        near ? 0.055 : 0.53
      );
    }
    syncHomes();
    schedule();
  }
  function perspective() {
    eye.aspect = width / height;
    const mobile = width < 690;
    const side = selected && !mobile && mode !== 'Walk' && mode !== 'Ride' ? Math.min(130, width * 0.14) : 0;
    const above = selected && mobile && mode !== 'Walk' && mode !== 'Ride' ? Math.min(86, height * 0.12) : 0;
    eye.setViewOffset(width, height, -side, above, width, height);
    eye.updateProjectionMatrix();
  }
  function setMode(next) {
    stop();
    mode = next;
    viewChange(mode);
    near = !['3D', 'Plan'].includes(mode);
    if (!near) eye.clearViewOffset();
    controls.enabled = !near;
    orbit.enabled = near && mode !== 'Walk';
    controls.enableRotate = mode !== 'Plan';
    controls.mouseButtons.LEFT = mode === 'Plan' ? T.MOUSE.PAN : T.MOUSE.ROTATE;
    controls.touches.ONE = mode === 'Plan' ? T.TOUCH.PAN : T.TOUCH.ROTATE;
    walk.set(false);
    // Keep the raised relief in the master plan and bring lawns down to kerb height at eye level.
    plots.mesh.scale.y = near ? 0.075 : 1;
    plots.mesh.position.y = near ? 0.104 : 0;
    life.root.visible = mode !== 'Plan';
    weather.set(options, near, mode === 'Plan');
    renderer.shadowMap.needsUpdate = true;
    highlight(selected);
  }
  function reset(next = '3D') {
    selected = null;
    preview = null;
    setMode(next === 'Plan' ? 'Plan' : '3D');
    shadows();
    fly(arrange());
  }
  function streetEye(site) {
    const forward = [Math.sin(site.angle), Math.cos(site.angle)];
    const right = [forward[1], -forward[0]];
    const far = site.road ? distance(site.road, [site.x, site.z]) : 10 * site.sz;
    const span = T.MathUtils.clamp(
      far + 1.58,
      Math.max(8.8 * site.sz, 10.9 * site.sx),
      Math.max(15 * site.sz, 11 * site.sx)
    );
    let result,
      best = -Infinity;
    // Keep the frontage visible when a street tree falls on the centre line.
    for (const lateral of [0, -1.8, 1.8, -3.5, 3.5, -5, 5]) {
      const x = site.x + forward[0] * span + right[0] * lateral,
        z = site.z + forward[1] * span + right[1] * lateral;
      let score = plan.asphalt.some((r) => contains([x, z], r))
        ? 8
        : plan.roads.some((r) => contains([x, z], r))
        ? 4
        : 0;
      score -= Math.abs(lateral) * 0.18;
      if (landscape.visible)
        for (const [tx, tz, r] of plan.trees) {
          const dx = x - site.x,
            dz = z - site.z;
          const t = ((tx - site.x) * dx + (tz - site.z) * dz) / (dx * dx + dz * dz);
          if (t < 0.2 || t > 1.1) continue;
          const gap = Math.hypot(tx - site.x - t * dx, tz - site.z - t * dz);
          if (gap < r + 0.86) score -= 7 * (r + 0.86 - gap);
        }
      if (score > best) {
        result = new T.Vector3(x, 1.73, z);
        best = score;
      }
    }
    return result;
  }
  function visit(next) {
    if (next === 'Plot' && !selected) return;
    const old = mode;
    setMode(next);
    const mobile = width < 690,
      target = new T.Vector3(),
      pos = new T.Vector3();
    const park = parkPoint(plan);
    const line = ways.drives[0];
    const site = selected ? homes.site(selected) : null;
    const along = (a, b, y) => {
      const dir = new T.Vector3(b[0] - a[0], 0, b[1] - a[1]).normalize();
      pos.set(a[0], y, a[1]);
      target.copy(pos).addScaledVector(dir, 14);
      target.y = 1.45;
    };
    eye.fov = next === 'Plot' ? 43 : next === 'Walk' ? 69 : 59;
    if (next === 'Park' || (next === 'Walk' && old === 'Park' && park)) {
      const a = park || plan.plots[0].anchor;
      const ring = plan.walks.find((p) => p[0][0] === a)?.[0] || plan.parks[0]?.[0];
      if (ring) along(a, ring[Math.min(5, ring.length - 1)], next === 'Park' ? 5.6 : 2);
      else along(a, [a[0] + 6, a[1]], 2);
    } else if (site) {
      const roof = homes.drawn.get(selected.uid);
      target.set(site.x, roof ? roof * 0.46 : 0.53, site.z);
      if (next === 'Plot') {
        const a = site.angle + 0.46;
        const basis = Math.max(site.sy, (site.sx + site.sz) / 2);
        const range = basis * Math.max(mobile ? 23 : 20, 18 / eyeAspect());
        pos.setFromSphericalCoords(range, 1.032, a).add(target);
      } else {
        pos.copy(streetEye(site));
        if (next === 'Walk') target.y = 1.78;
        if (next === 'Walk' && !plan.site.some((r) => contains([pos.x, pos.z], r))) {
          const point = site.road || [
            site.x + Math.sin(site.angle) * 4 * site.sz,
            site.z + Math.cos(site.angle) * 4 * site.sz,
          ];
          pos.set(point[0], 1.74, point[1]);
        }
        if (next === 'Street') {
          const front = pos.distanceTo(target) - site.sz * 3.1;
          const tall = ((roof || 6 * site.sy) * 0.56) / (mobile ? 0.57 : 0.83);
          const wide = (site.sx * 3.95) / eyeAspect();
          const fov = (2 * Math.atan(Math.max(tall, wide) / Math.max(4, front)) * 180) / Math.PI;
          eye.fov = T.MathUtils.clamp(fov, mobile ? 85 : 60, mobile ? 102 : 83);
        }
      }
    } else if (line) {
      const i = Math.min(5, Math.floor(line.length / 3));
      along(line[i], line[i + 2], 1.76);
    } else {
      const [x, z] = plan.plots[0].anchor;
      const a = park || [x, z];
      along(a, [a[0], a[1] - 10], 1.77);
    }
    function eyeAspect() {
      return Math.max(0.3, (width - (selected && !mobile ? 310 : 0)) / height);
    }
    perspective();
    shadows(target);
    if (next === 'Walk') walk.set(true, pos, target);
    else {
      eye.position.copy(pos);
      orbit.target.copy(target);
      orbit.minDistance = site && homes.drawn.has(selected.uid) ? Math.max(3, 6.6 * site.sy) : 1.75;
      orbit.maxPolarAngle = Math.min(
        Math.PI * 0.6,
        Math.PI / 2 + Math.atan2(Math.max(0, target.y - 0.62), target.distanceTo(pos))
      );
      orbit.minPolarAngle = 0.12;
      orbit.update();
    }
    schedule();
  }
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointerup', up);
  return {
    skipIntro,
    entrance(point,callback) {
      picking=callback;
      gate=point;
      pin.hidden=true;
      schedule();
    },
    startRide(row,entrance,mainEdge,done) {
      if (ride || opening || !plan.roads.length || !width || !height) return false;
      let animation;
      try {
        grid ||= roadGrid(plan);
        const route=routeTo(grid,plan,row,entrance,mainEdge,ways.drives);
        if (!route) return false;
        animation=createVisit(scene,route,row);
      } catch (error) {
        console.warn('Unable to prepare site visit',error);
        return false;
      }
      ride={row,animation,done};
      preview=null;
      selected=row;
      setMode('Ride');
      orbit.enabled=false;
      life.root.visible=false;
      eye.fov=56;
      perspective();
      shadows(centre(row));
      schedule();
      return true;
    },
    skipVisit:finishRide,
    annotate(record,sides,mainEdge,area) {
      measurements.set(record,sides,mainEdge,area);
      schedule();
    },
    update(records, admin, issues, matches) {
      rows = records;
      adminView = admin;
      let changed = false;
      const wasBuilt = selected && homes.drawn.has(selected.uid);
      sold.clear();
      for (const [i, r] of records.entries()) {
        const kind = admin ? r.category : 4 + statuses.indexOf(r.status);
        if (!admin && r.status === 'Sold') sold.add(r.row.uid);
        const dim = !admin && matches && !matches.has(r.row.uid);
        const color = admin || !matches || r.status === 'Sold' ? kind : dim ? 9 : 8;
        changed = plots.style(r.row, color) || changed;
        if (kind !== 2) raised.add(r.row.uid);
        else raised.delete(r.row.uid);
        const { label } = labelled[i];
        const flagged = admin && issues?.has(r.row.uid);
        const text = r.label || (flagged ? r.ref : '');
        if (label.textContent !== text) label.textContent = text;
        label.classList.toggle('dimPlot', !!dim);
        label.classList.toggle('flagged', !!flagged);
        label.classList.toggle('good', kind !== 2);
      }
      if (changed) renderer.shadowMap.needsUpdate = true;
      if (selected) {
        highlight(selected);
        if (wasBuilt !== homes.drawn.has(selected.uid) && (mode === 'Street' || mode === 'Plot'))
          visit(mode);
      } else syncHomes();
      schedule();
    },
    focus(row) {
      preview = null;
      if (near) {
        selected = row;
        visit('Plot');
        return;
      }
      highlight(row);
      const target = centre(row);
      if (!raised.has(row.uid)) target.y = LOW;
      const extent = Math.max(
        ...row.shape[0].map(([x, z]) => Math.hypot(x - target.x, z - target.z))
      );
      const zoom = Math.max(
        fit,
        Math.min(17, Math.min(width, height) / Math.max(46, extent * 3.9))
      );
      const angle = controls.getAzimuthalAngle();
      if (!adminView) {
        // Frame the selected boundary inside the space above the phone sheet
        // or beside the desktop card, keeping a margin for the adjacent lots.
        const mobile = width <= 690;
        const left = mobile ? 12 : 308, right = mobile ? 48 : 78;
        const top = mobile ? 104 : 82;
        const bottom = mobile ? Math.min(height*.44,330)+44 : 66;
        const availableW = Math.max(120,width-left-right);
        const availableH = Math.max(110,height-top-bottom);
        const ca = Math.cos(angle), sa = Math.sin(angle);
        const phi = Math.min(controls.getPolarAngle(),.94);
        let halfX = 1, halfY = 1;
        for (const [x,z] of row.shape[0]) {
          const dx=x-target.x,dz=z-target.z;
          halfX=Math.max(halfX,Math.abs(dx*ca-dz*sa));
          halfY=Math.max(halfY,Math.abs(dx*sa+dz*ca)*Math.cos(phi));
        }
        const focusZoom=T.MathUtils.clamp(Math.min(availableW/(halfX*3.15),availableH/(halfY*3.25)),
          fit,controls.maxZoom);
        const side=(right-left)/(2*focusZoom);
        const forward=(bottom-top)/(2*focusZoom*Math.cos(phi));
        target.x+=ca*side+sa*forward;
        target.z+=-sa*side+ca*forward;
        target.y+=.55;
        fly({target,zoom:focusZoom,phi},620);
        return;
      }
      if (width < 690) {
        const dz = Math.min(height * 0.12, 82) / zoom / Math.cos(controls.getPolarAngle());
        target.add(new T.Vector3(Math.sin(angle) * dz, 0, Math.cos(angle) * dz));
      } else if (width < 1150) {
        target.add(new T.Vector3((-Math.cos(angle) * 95) / zoom, 0, (Math.sin(angle) * 95) / zoom));
      }
      fly({ target, zoom });
    },
    clear() {
      preview = null;
      if (near) reset('3D');
      else highlight(null);
    },
    visit,
    reset,
    walk: walk.control,
    preview(kind) {
      preview = kind;
      visit(mode === 'Street' ? 'Street' : 'Plot');
    },
    settings(next) {
      options = next;
      weather.set(options, near, mode === 'Plan');
      lighting();
      schedule();
    },
    zoom(delta) {
      if (near) {
        const offset = eye.position.clone().sub(orbit.target);
        offset.setLength(T.MathUtils.clamp(offset.length() / delta, 3, 88));
        eye.position.copy(orbit.target).add(offset);
        orbit.update();
        schedule();
        return;
      }
      fly(
        {
          target: controls.target.clone(),
          zoom: T.MathUtils.clamp(camera.zoom * delta, controls.minZoom, controls.maxZoom),
        },
        240
      );
    },
    trees(value) {
      landscape.visible = value;
      renderer.shadowMap.needsUpdate = true;
      schedule();
    },
    north(degrees) {
      northAngle = degrees;
      compass.hidden = degrees == null;
      schedule();
    },
    ids(value) {
      showIds = value;
      schedule();
    },
    dispose() {
      ride?.animation.dispose();
      stop();
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
      document.removeEventListener('close', wake, true);
      walk.dispose();
      orbit.dispose();
      resize.disconnect();
      controls.dispose();
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointerup', up);
      scene.traverse((o) => {
        o.geometry?.dispose();
        o.material?.map?.dispose();
        o.material?.dispose();
        if (o.isInstancedMesh) o.dispose();
      });
      sun.shadow.dispose();
      renderer.dispose();
      host.replaceChildren();
    },
  };
}
