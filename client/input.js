// Mouse + keyboard, touch, and every browser gamepad (standard mapping: Xbox, PlayStation,
// Switch Pro, 8BitDo, generic). Controllers can drive the menus with the D-pad.
import { PS1 } from './ps1.js';
const $ = id => document.getElementById(id);

export function initInput(G) {
  const cv = $('game');
  const inp = { keys: new Set(), stepTimer: 0, menu: false, focusEl: null, padPrev: {} };
  G.input = inp;
  G.applyDither = () => { PS1.uniforms.uDither.value = G.settings.dither ? 1 : 0; };
  G.applyDither();
  const zoom = f => { G.cam.dist = Math.max(4, Math.min(40, G.cam.dist * f)); };
  G.zoom = zoom;

  // ---------------- mouse
  let mouse = null, drag = null;
  cv.addEventListener('pointermove', e => {
    mouse = [e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1];
    if (drag && e.pointerType === 'mouse') { G.cam.yaw -= (e.clientX - drag[0]) * 0.008; G.cam.pitch = Math.max(0.35, Math.min(1.45, G.cam.pitch + (e.clientY - drag[1]) * 0.006)); drag = [e.clientX, e.clientY]; }
  });
  cv.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse') return;
    if (e.button === 2 || e.button === 1) { drag = [e.clientX, e.clientY]; return; }
    const t = G.pickScreen(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    if (t) G.actAt(t[0], t[1]);
  });
  addEventListener('pointerup', () => drag = null);
  cv.addEventListener('contextmenu', e => e.preventDefault());
  cv.addEventListener('wheel', e => { zoom(e.deltaY > 0 ? 1.12 : 1 / 1.12); e.preventDefault(); }, { passive: false });

  // ---------------- touch: tap = act, one-finger drag = rotate, pinch = zoom
  const touches = new Map(); let pinch0 = null, tapStart = null;
  cv.addEventListener('touchstart', e => {
    for (const t of e.changedTouches) touches.set(t.identifier, [t.clientX, t.clientY]);
    if (touches.size === 1) { const t = e.changedTouches[0]; tapStart = [t.clientX, t.clientY, performance.now()]; }
    if (touches.size === 2) { const [a, b] = [...touches.values()]; pinch0 = [Math.hypot(a[0] - b[0], a[1] - b[1]), G.cam.dist]; tapStart = null; }
    e.preventDefault();
  }, { passive: false });
  cv.addEventListener('touchmove', e => {
    for (const t of e.changedTouches) {
      const prev = touches.get(t.identifier);
      if (touches.size === 1 && prev) { G.cam.yaw -= (t.clientX - prev[0]) * 0.01; G.cam.pitch = Math.max(0.35, Math.min(1.45, G.cam.pitch + (t.clientY - prev[1]) * 0.006)); }
      touches.set(t.identifier, [t.clientX, t.clientY]);
    }
    if (touches.size === 2 && pinch0) { const [a, b] = [...touches.values()]; const d = Math.hypot(a[0] - b[0], a[1] - b[1]); G.cam.dist = Math.max(4, Math.min(40, pinch0[1] * pinch0[0] / d)); }
    if (tapStart) { const t = e.changedTouches[0]; if (Math.hypot(t.clientX - tapStart[0], t.clientY - tapStart[1]) > 12) tapStart = null; }
    e.preventDefault();
  }, { passive: false });
  cv.addEventListener('touchend', e => {
    for (const t of e.changedTouches) touches.delete(t.identifier);
    if (touches.size < 2) pinch0 = null;
    if (tapStart && performance.now() - tapStart[2] < 400) {
      const t = G.pickScreen(tapStart[0] / innerWidth * 2 - 1, -(tapStart[1] / innerHeight) * 2 + 1);
      if (t) { G.hoverTile = t; G.actAt(t[0], t[1]); }
    }
    tapStart = null;
  });
  $('tzoomin').onclick = () => zoom(1 / 1.25); $('tzoomout').onclick = () => zoom(1.25); $('trot').onclick = () => G.cam.yaw += Math.PI / 4;
  if (!matchMedia('(pointer: coarse)').matches) $('touch').hidden = true;

  // ---------------- keyboard
  addEventListener('keydown', e => {
    if (document.activeElement?.tagName === 'INPUT' && document.activeElement.type !== 'range' && document.activeElement.type !== 'checkbox') return;
    const k = e.key.toLowerCase(); inp.keys.add(k);
    if (k === 'enter') { $('chatin').focus(); e.preventDefault(); }
    if (k === 'escape') G.ui.cancelModes();
    if (k === 'r') { if (G.buildMode) G.buildRot = (G.buildRot + 1) & 3; else G.send('RUN ' + (G.vitals.run ? 0 : 1)); }
    if (k === ' ') { const t = G.hoverTile || G.smartTarget(); if (t) G.actAt(t[0], t[1]); e.preventDefault(); }
    if (k === 'i') G.ui.openTab('pack'); if (k === 'k') G.ui.openTab('skills'); if (k === 'b') G.ui.openTab('build'); if (k === 'c') G.ui.openTab('craft'); if (k === 'g') G.ui.openTab('gear');
    if (k === '=' || k === '+') zoom(1 / 1.15); if (k === '-') zoom(1.15);
  });
  addEventListener('keyup', e => inp.keys.delete(e.key.toLowerCase()));
  addEventListener('blur', () => inp.keys.clear());

  // ---------------- step movement shared by keys, sticks and VR
  // (dx, dy) is a screen/stick direction; yaw turns it into a world direction.
  inp.stepDir = (sx, sy, yaw, dt) => {
    inp.stepTimer -= dt;
    if (Math.hypot(sx, sy) < 0.4) return false;
    const wx = sx * Math.cos(yaw) + sy * Math.sin(yaw);
    const wy = -sx * Math.sin(yaw) + sy * Math.cos(yaw);
    const a = Math.atan2(wy, wx), oct = Math.round(a / (Math.PI / 4));
    const dx = Math.round(Math.cos(oct * Math.PI / 4)), dy = Math.round(Math.sin(oct * Math.PI / 4));
    G.facing = Math.atan2(dx, dy);
    if (inp.stepTimer <= 0) { G.send(`STEP ${dx} ${dy}`); inp.stepTimer = G.vitals.run ? 0.3 : 0.55; }
    return true;
  };

  // ---------------- controller menu navigation
  const navEls = () => [...document.querySelectorAll('[data-nav]')].filter(el => el.offsetParent !== null && !el.closest('[hidden]'));
  inp.navRefresh = () => { if (inp.menu && (!inp.focusEl || !document.contains(inp.focusEl))) setFocus(navEls().find(e => e.closest('#tabbody')) || navEls()[0]); };
  function setFocus(el) { document.querySelectorAll('.focus').forEach(x => x.classList.remove('focus')); inp.focusEl = el; if (el) { el.classList.add('focus'); el.scrollIntoView({ block: 'nearest' }); } }
  function moveFocus(dx, dy) {
    const els = navEls(); if (!inp.focusEl) return setFocus(els[0]);
    const r0 = inp.focusEl.getBoundingClientRect(), c0 = [r0.x + r0.width / 2, r0.y + r0.height / 2];
    let best = null, bs = 1e9;
    for (const el of els) {
      if (el === inp.focusEl) continue;
      const r = el.getBoundingClientRect(), c = [r.x + r.width / 2, r.y + r.height / 2], vx = c[0] - c0[0], vy = c[1] - c0[1];
      const along = vx * dx + vy * dy; if (along <= 4) continue;
      const s = along + Math.abs(vx * dy - vy * dx) * 2.5;
      if (s < bs) { bs = s; best = el; }
    }
    if (best) setFocus(best);
  }
  function activate(el) {
    if (!el) return;
    if (el.tagName === 'INPUT' && el.type === 'checkbox') { el.checked = !el.checked; el.dispatchEvent(new Event('change')); }
    else if (el.tagName === 'INPUT' && el.type === 'range') { /* use left/right */ }
    else if (el.tagName === 'INPUT') el.focus();
    else el.click();
  }

  // ---------------- gamepads
  const pressed = (pad, i) => pad.buttons[i] && pad.buttons[i].pressed;
  inp.update = dt => {
    // keyboard WASD / arrows walk relative to the camera
    if (!G.xrActive && G.me) {
      let sx = 0, sy = 0; const K = inp.keys;
      if (K.has('w') || K.has('arrowup')) sy -= 1; if (K.has('s') || K.has('arrowdown')) sy += 1;
      if (K.has('a') || K.has('arrowleft')) sx -= 1; if (K.has('d') || K.has('arrowright')) sx += 1;
      if (K.has('q')) G.cam.yaw += dt * 2; if (K.has('e')) G.cam.yaw -= dt * 2;
      if (sx || sy) inp.stepDir(sx, sy, G.cam.yaw, dt);
      if (mouse && !drag) G.hoverTile = G.pickScreen(mouse[0], mouse[1]);
    }
    if (G.xrActive) return; // VR controllers are read in xr.js
    const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
    for (const pad of pads) {
      const prev = inp.padPrev[pad.index] || [];
      const down = i => pressed(pad, i) && !prev[i];
      const ax = i => Math.abs(pad.axes[i] || 0) > 0.2 ? pad.axes[i] : 0;
      // login screen: drive it as a menu
      const inMenu = inp.menu || !G.me;
      if (inMenu) {
        if (down(12) || (ax(1) < -0.6 && !prev.ly)) moveFocus(0, -1);
        if (down(13) || (ax(1) > 0.6 && !prev.ly)) moveFocus(0, 1);
        if (down(14) || (ax(0) < -0.6 && !prev.lx)) { if (inp.focusEl?.type === 'range') { inp.focusEl.stepDown(); inp.focusEl.dispatchEvent(new Event('input')); } else moveFocus(-1, 0); }
        if (down(15) || (ax(0) > 0.6 && !prev.lx)) { if (inp.focusEl?.type === 'range') { inp.focusEl.stepUp(); inp.focusEl.dispatchEvent(new Event('input')); } else moveFocus(1, 0); }
        if (down(0)) activate(inp.focusEl);
        if (down(1) && G.me) { inp.menu = false; setFocus(null); }
        if (!inp.focusEl) setFocus(navEls()[0]);
        prev.ly = Math.abs(ax(1)) > 0.6; prev.lx = Math.abs(ax(0)) > 0.6;
      } else {
        // play: left stick walks, right stick turns camera, triggers zoom
        if (inp.stepDir(ax(0), ax(1), G.cam.yaw, dt)) {}
        G.cam.yaw -= ax(2) * dt * 2.5;
        G.cam.pitch = Math.max(0.35, Math.min(1.45, G.cam.pitch + ax(3) * dt * 1.5));
        const lt = pad.buttons[6]?.value || 0, rt = pad.buttons[7]?.value || 0;
        if (lt > 0.1) zoom(1 + lt * dt * 2); if (rt > 0.1) zoom(1 / (1 + rt * dt * 2));
        if (pressed(pad, 4)) G.cam.yaw += dt * 2; if (pressed(pad, 5)) G.cam.yaw -= dt * 2;
        G.hoverTile = G.buildMode ? (() => { const me = G.ents.get(G.me); return me ? [me.x + Math.round(Math.sin(G.facing)), me.y + Math.round(Math.cos(G.facing))] : null; })() : G.smartTarget();
        if (down(0) && G.hoverTile) G.actAt(G.hoverTile[0], G.hoverTile[1]);       // A / Cross
        if (down(1)) G.ui.cancelModes();                                             // B / Circle
        if (down(2)) G.send('RUN ' + (G.vitals.run ? 0 : 1));                        // X / Square
        if (down(3) || down(9)) { inp.menu = true; setFocus(navEls().find(e => e.closest('#tabbody')) || navEls()[0]); } // Y / Triangle, Start
        if (down(12)) G.buildRot = (G.buildRot + 1) & 3;
      }
      inp.padPrev[pad.index] = Object.assign(pad.buttons.map(b => b.pressed), { ly: prev.ly, lx: prev.lx });
    }
  };
  addEventListener('gamepadconnected', e => G.ui?.chat(`Controller connected: ${e.gamepad.id.slice(0, 40)}. Y/Triangle opens menus.`, 'sys'));
}
