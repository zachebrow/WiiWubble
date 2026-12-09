// VR / AR tabletop mode (Quest passthrough AR, or PC VR).
// 1. Draw the play area: hold the trigger and trace a circle on your real floor or table.
//    The circle's centre, radius and height become the play area (or use the slider values).
// 2. Play: the world is a round diorama on that surface. Left stick walks (the world scrolls
//    under you), right stick turns the world (left/right) and zooms (up/down).
//    Trigger = act on what the laser points at. Left Y/B = wrist menu, left X/A = redraw area.
import * as THREE from 'three';
import * as W from './shared/world.js';
import { PS1, ps1Material } from './ps1.js';
const $ = id => document.getElementById(id);

export function initXR(G) {
  const renderer = G.renderer, scene = G.scene;
  const xr = { phase: 'off', passthrough: false, center: new THREE.Vector3(0, 0.75, -0.6), yaw: 0, sources: [], hitSources: new Map(), draw: [], menuOpen: true, menuTab: 'pack' };
  G.xr = xr;

  // ---------------- capability check
  (async () => {
    if (!navigator.xr) return;
    const ar = await navigator.xr.isSessionSupported('immersive-ar').catch(() => false);
    const vr = await navigator.xr.isSessionSupported('immersive-vr').catch(() => false);
    if (ar || vr) { $('bxr').hidden = false; $('bxr').textContent = ar ? 'Tabletop AR (passthrough)' : 'Tabletop VR'; xr.mode = ar ? 'immersive-ar' : 'immersive-vr'; }
  })();
  $('bxr').onclick = start;

  // ---------------- scene objects that live in the room (not in the world)
  const room = new THREE.Group(); room.visible = false; scene.add(room);
  const plate = new THREE.Mesh(new THREE.CylinderGeometry(1, 1.04, 0.04, 32, 1), ps1Material({ color: 0x3a2a1a }));
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1.02, 0.015, 4, 48), ps1Material({ color: 0xffd84a }));
  rim.rotation.x = Math.PI / 2;
  room.add(plate, rim);
  const floorGrid = new THREE.GridHelper(6, 12, 0x6a4aa0, 0x2a1a40); floorGrid.visible = false; scene.add(floorGrid);
  const trailGeo = new THREE.BufferGeometry(); trailGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(3 * 512), 3));
  const trail = new THREE.Line(trailGeo, new THREE.LineBasicMaterial({ color: 0x7ae0ff })); trail.frustumCulled = false; scene.add(trail);
  const marker = new THREE.Mesh(new THREE.RingGeometry(0.02, 0.03, 16), new THREE.MeshBasicMaterial({ color: 0x7ae0ff, side: THREE.DoubleSide })); marker.rotation.x = -Math.PI / 2; marker.visible = false; scene.add(marker);

  // text / menu panel on a canvas
  function makePanel(w, h, mw, mh) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const tex = new THREE.CanvasTexture(c); tex.magFilter = THREE.NearestFilter;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(mw, mh), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false }));
    mesh.renderOrder = 20; return { c, g: c.getContext('2d'), tex, mesh, regions: [] };
  }
  const info = makePanel(512, 128, 0.5, 0.125); scene.add(info.mesh); info.mesh.visible = false;
  const menu = makePanel(512, 640, 0.2, 0.25); menu.mesh.visible = false;
  function infoText(lines) {
    const { g, c } = info; g.clearRect(0, 0, c.width, c.height); g.fillStyle = 'rgba(27,20,48,.85)'; g.fillRect(0, 0, c.width, c.height);
    g.font = 'bold 22px Courier New'; g.fillStyle = '#ffd84a'; lines.forEach((l, i) => { g.fillText(l, 12, 30 + i * 28); g.fillStyle = '#f4ecd0'; });
    info.tex.needsUpdate = true;
  }

  // ---------------- controllers
  const ctrls = [0, 1].map(i => {
    const c = renderer.xr.getController(i);
    const laser = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]), new THREE.LineBasicMaterial({ color: 0xffd84a }));
    laser.scale.z = 2; c.add(laser);
    const grip = renderer.xr.getControllerGrip(i);
    const tip = new THREE.Mesh(new THREE.OctahedronGeometry(0.012), new THREE.MeshBasicMaterial({ color: 0x7ae0ff })); tip.position.set(0, -0.02, -0.06); grip.add(tip);
    const st = { c, grip, laser, tip, src: null, prev: [] };
    c.addEventListener('connected', e => { st.src = e.data; if (e.data.handedness === 'left') grip.add(menu.mesh); requestHitSource(st); });
    c.addEventListener('disconnected', () => { st.src = null; });
    c.addEventListener('selectstart', () => onSelect(st, true));
    c.addEventListener('selectend', () => onSelect(st, false));
    scene.add(c, grip); return st;
  });
  menu.mesh.position.set(0, 0.06, -0.12); menu.mesh.rotation.x = -1.0;

  async function requestHitSource(st) {
    const s = renderer.xr.getSession();
    if (!s || !st.src || !s.requestHitTestSource) return;
    try { xr.hitSources.set(st, await s.requestHitTestSource({ space: st.src.targetRaySpace })); } catch { /* no hit-test (PC VR): use controller tip */ }
  }

  xr.pulse = (v, ms) => { for (const st of ctrls) st.src?.gamepad?.hapticActuators?.[0]?.pulse?.(v, ms); };

  // where the controller is "drawing": real surface hit (AR) or the controller tip
  const tmpM = new THREE.Matrix4(), tmpV = new THREE.Vector3(), tmpQ = new THREE.Quaternion();
  function drawPoint(st) {
    const frame = renderer.xr.getFrame(), hs = xr.hitSources.get(st);
    if (frame && hs) {
      const r = frame.getHitTestResults(hs)[0];
      const pose = r?.getPose(renderer.xr.getReferenceSpace());
      if (pose) { const p = pose.transform.position; return new THREE.Vector3(p.x, p.y, p.z); }
    }
    return st.tip.getWorldPosition(new THREE.Vector3());
  }
  function rayOf(st) {
    st.c.updateMatrixWorld();
    const o = new THREE.Vector3().setFromMatrixPosition(st.c.matrixWorld);
    const d = new THREE.Vector3(0, 0, -1).applyQuaternion(st.c.getWorldQuaternion(tmpQ));
    return [o, d];
  }

  // ---------------- wrist menu
  function drawMenu() {
    const { g, c } = menu; menu.regions = [];
    g.fillStyle = 'rgba(27,20,48,.95)'; g.fillRect(0, 0, c.width, c.height);
    g.strokeStyle = '#8a72c0'; g.lineWidth = 6; g.strokeRect(3, 3, c.width - 6, c.height - 6);
    const v = G.vitals; g.font = 'bold 20px Courier New';
    const bar = (y, val, max, col, label) => { g.fillStyle = '#200'; g.fillRect(16, y, 480, 22); g.fillStyle = col; g.fillRect(16, y, 480 * Math.max(0, Math.min(1, val / max)), 22); g.fillStyle = '#fff'; g.fillText(`${label} ${Math.round(val)}/${max}`, 22, y + 18); };
    bar(14, v.hp, v.max, '#c02828', 'HP'); bar(40, v.hunger, 100, '#c88a28', 'Food'); bar(66, v.stam, 100, '#2aa048', 'Stamina');
    const tabs = ['pack', 'craft', 'build', 'run'];
    tabs.forEach((t, i) => {
      const x = 16 + i * 122, on = t === xr.menuTab || (t === 'run' && v.run);
      g.fillStyle = on ? '#6a4aa0' : '#3a2a5a'; g.fillRect(x, 96, 114, 36); g.fillStyle = '#fff'; g.fillText(t === 'run' ? (v.run ? 'Run ✓' : 'Run') : t[0].toUpperCase() + t.slice(1), x + 12, 121);
      menu.regions.push([x, 96, 114, 36, () => t === 'run' ? G.send('RUN ' + (v.run ? 0 : 1)) : (xr.menuTab = t)]);
    });
    const have = id => G.inv.reduce((a, s) => a + (s && s.i === id ? s.n : 0), 0);
    if (xr.menuTab === 'pack') {
      for (let i = 0; i < 28; i++) {
        const x = 16 + (i % 4) * 122, y = 142 + Math.floor(i / 4) * 70, s = G.inv[i];
        g.fillStyle = '#120c20'; g.fillRect(x, y, 114, 64);
        if (s) {
          g.fillStyle = G.items[s.i]?.color || '#f0f'; g.fillRect(x + 8, y + 8, 30, 30);
          g.fillStyle = '#fff'; g.font = '15px Courier New'; g.fillText((G.items[s.i]?.name || s.i).slice(0, 11), x + 4, y + 58);
          if (s.n > 1) { g.fillStyle = '#ffd84a'; g.fillText(String(s.n), x + 44, y + 28); }
          menu.regions.push([x, y, 114, 64, () => G.ui.invClick(i)]);
        }
      }
    } else {
      const list = xr.menuTab === 'craft'
        ? Object.entries(G.recipes).filter(([, r]) => r.ins.every(([i, n]) => have(i) >= n)).map(([id, r]) => [r.name, () => G.send(`CRAFT ${id} 28`)])
        : [['Stop building', () => G.ui.cancelModes()], ['Rotate', () => G.buildRot = (G.buildRot + 1) & 3],
           ...Object.entries(G.builds).filter(([, b]) => b.cost.every(([i, n]) => have(i) >= n)).map(([id, b]) => [b.name + (G.buildMode === id ? ' ✓' : ''), () => { G.buildMode = id; G.demolish = false; }])];
      g.font = 'bold 20px Courier New';
      list.slice(0, 11).forEach(([label, fn], i) => {
        const y = 142 + i * 44; g.fillStyle = '#3a2a5a'; g.fillRect(16, y, 480, 38); g.fillStyle = '#fff'; g.fillText(label, 26, y + 26);
        menu.regions.push([16, y, 480, 38, fn]);
      });
      if (!list.length) { g.fillStyle = '#b9a8e0'; g.fillText('Nothing you can make yet.', 26, 170); }
    }
    menu.tex.needsUpdate = true;
  }
  function menuHit(st) {
    if (!menu.mesh.visible || !menu.mesh.parent) return null;
    const [o, d] = rayOf(st); const rc = new THREE.Raycaster(o, d);
    const h = rc.intersectObject(menu.mesh)[0]; if (!h) return null;
    const x = h.uv.x * menu.c.width, y = (1 - h.uv.y) * menu.c.height;
    return menu.regions.find(([rx, ry, rw, rh]) => x >= rx && x <= rx + rw && y >= ry && y <= ry + rh) || 'panel';
  }

  // ---------------- select (trigger / hand pinch)
  function onSelect(st, down) {
    if (xr.phase === 'place') {
      if (down) { xr.drawing = st; xr.draw = []; }
      else if (xr.drawing === st) { xr.drawing = null; finishDraw(); }
      return;
    }
    if (!down || xr.phase !== 'play') return;
    const m = menuHit(st);
    if (m) { if (m !== 'panel') { m[4](); drawMenu(); xr.pulse(0.3, 30); } return; }
    const t = pick(st);
    if (t) { G.actAt(t[0], t[1]); xr.pulse(0.4, 40); }
  }
  function finishDraw() {
    const pts = xr.draw;
    if (pts.length < 8) { infoText(['Too short - hold the trigger and', 'draw a full circle.']); return; }
    const c = pts.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / pts.length);
    const r = pts.reduce((a, p) => a + Math.hypot(p.x - c.x, p.z - c.z), 0) / pts.length;
    G.settings.vrRadius = Math.max(0.12, Math.min(2.5, r));
    G.settings.vrHeight = Math.max(0, Math.min(1.6, c.y));
    G.saveSettings();
    xr.center.set(c.x, G.settings.vrHeight, c.z);
    beginPlay();
  }

  function pick(st) {
    const [o, d] = rayOf(st);
    return G.pickRay(o, d);
  }

  // ---------------- session lifecycle
  async function start() {
    if (renderer.xr.isPresenting) return;
    const opts = { requiredFeatures: ['local-floor'], optionalFeatures: ['hit-test', 'hand-tracking'] };
    let session;
    try { session = await navigator.xr.requestSession(xr.mode, opts); }
    catch (e) { G.ui.chat('Could not start VR: ' + e.message, 'sys'); return; }
    renderer.xr.setReferenceSpaceType('local-floor');
    await renderer.xr.setSession(session);
    xr.passthrough = xr.mode === 'immersive-ar';
    renderer.setClearColor(0x000000, xr.passthrough ? 0 : 1);
    floorGrid.visible = !xr.passthrough;
    G.xrActive = true; G.send('HELLO 1 vr');
    PS1.uniforms.uSnap.value.set(G.settings.wobble ? 360 : 4096, G.settings.wobble ? 360 : 4096);
    for (const st of ctrls) requestHitSource(st);
    xr.phase = 'place'; xr.needsCenter = true;
    info.mesh.visible = true; room.visible = false; G.worldRoot.visible = false;
    infoText(['DRAW YOUR PLAY AREA', 'Hold trigger, trace a circle on the', 'floor or table. Press A to skip and', `use ${G.settings.vrRadius.toFixed(2)}m radius at ${G.settings.vrHeight.toFixed(2)}m height.`]);
    session.addEventListener('end', () => {
      G.xrActive = false; xr.phase = 'off'; room.visible = false; info.mesh.visible = false; menu.mesh.visible = false; floorGrid.visible = false;
      G.worldRoot.visible = true; renderer.setClearColor(0x000000, 1); G.send('HELLO 1 ' + G.platform); G.resize();
    });
  }
  function beginPlay() {
    xr.phase = 'play'; info.mesh.visible = false; room.visible = true; G.worldRoot.visible = true; menu.mesh.visible = xr.menuOpen;
    trail.geometry.setDrawRange(0, 0); marker.visible = false; drawMenu();
  }

  // ---------------- per-frame
  let menuTimer = 0;
  xr.update = (dt) => {
    const cam = renderer.xr.getCamera();
    const head = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.getWorldQuaternion(tmpQ)); fwd.y = 0; fwd.normalize();
    if (xr.needsCenter && head.lengthSq() > 0) { xr.needsCenter = false; xr.center.set(head.x + fwd.x * 0.6, G.settings.vrHeight, head.z + fwd.z * 0.6); }
    const S = G.settings, scale = S.vrRadius / S.vrTiles;

    // read sticks / buttons
    let left = null, right = null;
    for (const st of ctrls) { if (!st.src?.gamepad) continue; if (st.src.handedness === 'left') left = st; else right = st; }
    const btnDown = (st, i) => st && st.src.gamepad.buttons[i]?.pressed && !st.prev[i];
    const stick = st => st ? [st.src.gamepad.axes[2] || 0, st.src.gamepad.axes[3] || 0] : [0, 0];

    if (xr.phase === 'place') {
      info.mesh.position.copy(head).addScaledVector(fwd, 0.7); info.mesh.position.y -= 0.15; info.mesh.lookAt(head);
      if (xr.drawing) {
        const p = drawPoint(xr.drawing);
        if (!xr.draw.length || p.distanceTo(xr.draw[xr.draw.length - 1]) > 0.01) {
          xr.draw.push(p);
          const arr = trail.geometry.attributes.position.array, n = Math.min(512, xr.draw.length);
          for (let i = 0; i < n; i++) arr.set([xr.draw[i].x, xr.draw[i].y + 0.003, xr.draw[i].z], i * 3);
          trail.geometry.attributes.position.needsUpdate = true; trail.geometry.setDrawRange(0, n);
        }
      }
      const hover = right || left; if (hover) { marker.visible = true; marker.position.copy(drawPoint(hover)); }
      if (btnDown(right, 4) || btnDown(left, 4)) beginPlay();
    } else if (xr.phase === 'play') {
      // left stick: walk relative to where you are looking
      const [lx, ly] = stick(left);
      const headYaw = Math.atan2(-fwd.x, -fwd.z);
      G.input.stepDir(lx, ly, headYaw - xr.yaw, dt);
      // right stick: x = turn world, y = zoom
      const [rx, ry] = stick(right);
      if (Math.abs(rx) > 0.3) xr.yaw -= rx * dt * 1.5;
      if (Math.abs(ry) > 0.3) S.vrTiles = Math.max(5, Math.min(40, S.vrTiles * (1 + ry * dt * 1.2)));
      if (btnDown(left, 5)) { xr.menuOpen = !xr.menuOpen; menu.mesh.visible = xr.menuOpen; }
      if (btnDown(left, 4)) { xr.phase = 'place'; info.mesh.visible = true; room.visible = false; G.worldRoot.visible = false; infoText(['REDRAW PLAY AREA', 'Hold trigger and trace a circle.', 'Press A to keep the current one.']); }
      if (btnDown(right, 4)) G.send('RUN ' + (G.vitals.run ? 0 : 1));
      if (btnDown(right, 5)) G.ui.cancelModes();
      // hover tile from the right laser (or smart target when not pointing at the world)
      const aim = right || left;
      G.hoverTile = aim && !menuHit(aim) ? pick(aim) : null;
      if (!G.hoverTile && (Math.abs(lx) > 0.3 || Math.abs(ly) > 0.3)) G.hoverTile = G.smartTarget();
      if ((menuTimer -= dt) < 0 && menu.mesh.visible) { drawMenu(); menuTimer = 0.25; }
    }
    for (const st of ctrls) if (st.src?.gamepad) st.prev = st.src.gamepad.buttons.map(b => b.pressed);

    // place the diorama: water level sits on the table surface
    const R = G.worldRoot;
    R.position.set(xr.center.x, xr.center.y + 0.02 + 0.1 * scale, xr.center.z);
    R.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), xr.yaw);
    R.scale.setScalar(scale);
    room.position.set(xr.center.x, xr.center.y, xr.center.z); room.scale.set(S.vrRadius, 1, S.vrRadius);
    PS1.uniforms.uClip.value.set(G.focus.x, G.focus.y, S.vrTiles);
    PS1.uniforms.uFogNear.value = 1e5; PS1.uniforms.uFogFar.value = 1e5 + 1;
    G.camera.far = 50;
  };
}
