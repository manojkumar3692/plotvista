import * as T from 'three';
import { contains } from './site.cjs';

export function walkControls(camera, canvas, plan, exit, schedule, blocked) {
  let yaw = 0,
    pitch = 0,
    drag = null,
    active = false,
    steps = 0;
  const keys = new Set();
  const allowed = new Set([
    'KeyW',
    'KeyA',
    'KeyS',
    'KeyD',
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
  ]);
  function clear() {
    keys.clear();
    drag = null;
  }
  function key(event) {
    if (!active) return;
    if (event.type === 'keyup') {
      keys.delete(event.code);
      return;
    }
    if (
      event.target.closest('input,textarea,select,dialog') ||
      document.querySelector('dialog[open]')
    )
      return;
    if (event.code === 'Escape') exit();
    if (!allowed.has(event.code)) return;
    event.preventDefault();
    keys.add(event.code);
    schedule();
  }
  function down(event) {
    if (!active) return;
    canvas.setPointerCapture(event.pointerId);
    drag = [event.clientX, event.clientY];
  }
  function move(event) {
    if (!drag || !active) return;
    yaw -= (event.clientX - drag[0]) * 0.005;
    pitch = T.MathUtils.clamp(pitch - (event.clientY - drag[1]) * 0.004, -0.8, 1.06);
    drag = [event.clientX, event.clientY];
    schedule();
  }
  function release() {
    drag = null;
  }
  const events = [
    [window, 'keydown', key],
    [window, 'keyup', key],
    [window, 'blur', clear],
    [canvas, 'pointerdown', down],
    [canvas, 'pointermove', move],
    [canvas, 'pointerup', release],
    [canvas, 'pointercancel', release],
  ];
  for (const [o, name, fn] of events) o.addEventListener(name, fn);
  function update(delta) {
    if (!active) return;
    const pressed = (...codes) => Number(codes.some((c) => keys.has(c)));
    yaw += (pressed('ArrowLeft') - pressed('ArrowRight')) * delta * 1.52;
    const forward = pressed('KeyW', 'ArrowUp') - pressed('KeyS', 'ArrowDown');
    const strafe = pressed('KeyA') - pressed('KeyD');
    const speed = (delta * 2.22) / Math.max(1, Math.hypot(forward, strafe));
    const pos = camera.position;
    const x = pos.x + (Math.sin(yaw) * forward + Math.cos(yaw) * strafe) * speed;
    const z = pos.z + (Math.cos(yaw) * forward - Math.sin(yaw) * strafe) * speed;
    if ((forward || strafe) && plan.site.some((s) => contains([x, z], s)) && !blocked(x, z)) {
      pos.x = x;
      pos.z = z;
      steps += delta * 10;
    }
    const base = plan.parks.some((s) => contains([pos.x, pos.z], s)) ? 0.38 : 0.11;
    const bounce = forward || strafe ? Math.sin(steps) * 0.029 : 0;
    pos.y = T.MathUtils.lerp(pos.y, base + 1.61 + bounce, Math.min(1, delta * 11));
    camera.lookAt(pos.x + Math.sin(yaw), pos.y + Math.tan(pitch), pos.z + Math.cos(yaw));
  }
  return {
    set(value, eye, target) {
      clear();
      active = value;
      if (!active) return;
      camera.position.copy(eye);
      yaw = Math.atan2(target.x - eye.x, target.z - eye.z);
      pitch = Math.atan2(target.y - eye.y, Math.hypot(target.x - eye.x, target.z - eye.z));
      update(0);
    },
    update,
    moving: () => active && keys.size > 0,
    control(code, on) {
      if (on) keys.add(code);
      else keys.delete(code);
      schedule();
    },
    dispose() {
      for (const [o, name, fn] of events) o.removeEventListener(name, fn);
    },
  };
}
