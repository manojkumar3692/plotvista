import * as T from 'three';

function skyMap(night, wet) {
  const cv = document.createElement('canvas');
  cv.width = 2048;
  cv.height = 1024;
  const ctx = cv.getContext('2d');
  const colors = night
    ? wet
      ? ['#090e1b', '#192439', '#34455c']
      : ['#070d25', '#152653', '#645775']
    : wet
    ? ['#41556b', '#8193a2', '#c1ccce']
    : ['#2866a4', '#7cb9e0', '#ffefd5'];
  const gradient = ctx.createLinearGradient(0, 0, 0, 526);
  colors.forEach((c, i) => gradient.addColorStop([0, 0.69, 1][i], c));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 2048, 1024);
  let seed = 7331;
  function random() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  function circle(x, y, r, fill) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2 * Math.PI);
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (!wet) {
    if (night)
      for (let i = 0; i < 950; i++)
        circle(random() * 2048, random() * 482, random() * 1.22, 'rgba(244,244,255,.67)');
    const glow = ctx.createRadialGradient(1280, 388, 10, 1280, 388, 128);
    glow.addColorStop(0, night ? '#b6cdff61' : '#fff8dbcc');
    glow.addColorStop(1, '#fff6eb00');
    circle(1280, 388, 128, glow);
    circle(1280, 388, night ? 13 : 20, night ? '#e5f3ff' : '#fffce9');
  }
  for (let i = 0; i < (wet ? 110 : 38); i++) {
    const x = random() * 2100,
      y = 300 + 185 * random(),
      size = 13 + random() * 43;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1.75, 0.56);
    for (let j = 0; j < 12; j++) {
      const a = random() * 2 - 1;
      circle(
        a * size,
        size * (random() - 0.5) * 0.5,
        (0.46 + random() * 0.34) * size * (1 - 0.35 * Math.abs(a)),
        night ? '#a7b3d808' : wet ? '#5163780e' : '#fffdf411'
      );
    }
    ctx.restore();
  }
  for (let layer = 0; layer < 3; layer++) {
    ctx.beginPath();
    ctx.moveTo(0, 600);
    for (let x = 0; x <= 2048; x += 2) {
      const a = (x / 2048) * Math.PI * 2;
      ctx.lineTo(
        x,
        497 +
          layer * 5 +
          Math.sin(a * 9 + layer * 11) * 6 +
          Math.sin(a * 23 + layer * 8) * 3 -
          random() * (2 + layer * 1.4)
      );
    }
    ctx.lineTo(2048, 600);
    ctx.fillStyle = night
      ? ['#303953', '#222a41', '#192638'][layer]
      : ['#97ada9', '#788f87', '#5b7868'][layer];
    ctx.fill();
  }
  const map = new T.CanvasTexture(cv);
  map.colorSpace = T.SRGBColorSpace;
  return map;
}

export function climate(scene, sun, hemi, ground, roadMaterial, life, houses, windTime) {
  const backdrop = new T.Mesh(
    new T.SphereGeometry(910, 48, 30),
    new T.MeshBasicMaterial({ side: T.BackSide, depthWrite: false, fog: false })
  );
  backdrop.renderOrder = -2;
  const meadow = new T.Mesh(
    new T.PlaneGeometry(3500, 3500).rotateX(-Math.PI / 2),
    new T.MeshStandardMaterial({ color: '#91aa76' })
  );
  meadow.position.y = -0.29;
  scene.add(backdrop, meadow);
  const drops = 2300,
    points = new Float32Array(drops * 6);
  const values = Array.from({ length: drops }, () => [
    Math.random() - 0.5,
    Math.random(),
    Math.random() - 0.5,
    0.7 + Math.random() * 0.5,
  ]);
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(points, 3).setUsage(T.DynamicDrawUsage));
  const rain = new T.LineSegments(
    g,
    new T.LineBasicMaterial({
      color: '#cde4fb',
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    })
  );
  rain.frustumCulled = false;
  scene.add(rain);
  let wet = false,
    night = false,
    skyKey,
    close = false;
  function set(options, near, plan) {
    wet = options.rain && !plan;
    night = options.night;
    close = near;
    const key = night + ':' + wet;
    if (near && key !== skyKey) {
      backdrop.material.map?.dispose();
      backdrop.material.map = skyMap(night, wet);
      backdrop.material.needsUpdate = true;
      skyKey = key;
    }
    backdrop.visible = meadow.visible = near;
    ground.visible = !near;
    const fog = night ? '#27324a' : wet ? '#b1bec4' : '#c0d1c8';
    scene.fog = near ? new T.FogExp2(fog, wet ? 0.013 : night ? 0.009 : 0.0043) : null;
    sun.color.set(night ? '#8ab8ff' : wet ? '#e2edff' : '#fff0d6');
    sun.intensity = night ? 0.66 : wet ? 1.02 : 2.24;
    sun.shadow.intensity = night ? 0.48 : wet ? 0.34 : 0.74;
    hemi.color.set(night ? '#9aaff6' : wet ? '#c6daee' : '#fffdf3');
    hemi.groundColor.set(night ? '#9690ac' : wet ? '#dde1dc' : '#efe5da');
    hemi.intensity = night ? (near ? 0.64 : 0.93) : wet ? 1.65 : 1.68;
    if (roadMaterial) {
      roadMaterial.color.set(wet ? '#425361' : '#646971');
      roadMaterial.roughness = wet ? 0.19 : 0.88;
    }
    life.lights(night);
    houses.lights(night);
    rain.visible = wet;
    windTime.value.y = wet ? 2.3 : 1;
  }
  function update(time, camera, focus, width) {
    windTime.value.x = time;
    if (close) backdrop.position.copy(camera.position);
    if (!wet) return;
    const span = close ? 57 : Math.max(37, (width / camera.zoom) * 1.34);
    const scale = close ? 1 : Math.max(1, span / 175);
    const origin = close ? camera.position : focus;
    const fall = close ? 28 : span * 0.6;
    for (let i = 0; i < drops; i++) {
      const [x, y, z, speed] = values[i],
        j = i * 6;
      const h = (((y * fall - time * speed * 14 * scale) % fall) + fall) % fall;
      points[j] = origin.x + span * x - 0.16 * h;
      points[j + 1] = h;
      points[j + 2] = origin.z + span * z;
      points[j + 3] = points[j] - 0.17 * scale;
      points[j + 4] = h + 0.98 * scale;
      points[j + 5] = points[j + 2] - 0.07 * scale;
    }
    g.attributes.position.needsUpdate = true;
  }
  return { set, update };
}
