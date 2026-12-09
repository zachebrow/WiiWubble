// WiiWubble browser client: PC, Android phone, Quest (flat + tabletop VR/AR).
import * as THREE from 'three';
import * as W from './shared/world.js';
import { PS1, ps1Material, noiseTexture, LowRes } from './ps1.js';
import { loadModels, model, tintPart } from './models.js';
import { initUI } from './ui.js';
import { initInput } from './input.js';
import { initXR } from './xr.js';
import { initAudio } from './audio.js';

const $ = id => document.getElementById(id);
const ua = navigator.userAgent;
const PLATFORM = /OculusBrowser|Quest/.test(ua) ? 'quest' : /Android|iPhone|iPad/.test(ua) ? 'phone' : 'pc';
const PLATFORM_COLORS = { pc: 0x3a9a4a, wii: 0xe8e8f0, phone: 0xe08a2a, quest: 0x9a4ad0, vr: 0x9a4ad0, test: 0x888888 };

export const G = {
  platform: PLATFORM, me: null, seed: 0, tick: 0, tickAt: 0, dayTicks: 2400, trader: [0, 0],
  items: {}, recipes: {}, builds: {}, shop: {}, inv: [], bank: null, gear: {}, skills: W.SKILLS.map(() => [1, 0]),
  vitals: { hp: 10, max: 10, hunger: 100, stam: 100, weight: 0, run: false },
  ents: new Map(), buildings: new Map(), depleted: new Set(),
  settings: Object.assign({ res: 240, wobble: true, dither: true, viewR: 30, vrHeight: 0.75, vrRadius: 0.45, vrTiles: 14 },
                          JSON.parse(localStorage.getItem('ww_settings') || '{}')),
  buildMode: null, buildRot: 0, demolish: false,
  cam: { yaw: Math.PI / 4, pitch: 0.95, dist: 14 },
  focus: new THREE.Vector2(), facing: 0,
  xrActive: false,
};
G.saveSettings = () => localStorage.setItem('ww_settings', JSON.stringify(G.settings));

// ------------------------------------------------------------------ renderer / scene
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(1);
renderer.xr.enabled = true;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 200);
const lowres = new LowRes(renderer, G.settings.res);
G.renderer = renderer; G.scene = scene; G.camera = camera; G.lowres = lowres;

// worldRoot is moved/scaled for the VR tabletop; worldGroup is offset so the focus is at the origin.
const worldRoot = new THREE.Group(); scene.add(worldRoot);
const worldGroup = new THREE.Group(); worldRoot.add(worldGroup);
G.worldRoot = worldRoot; G.worldGroup = worldGroup;

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  lowres.height = G.settings.res; lowres.resize(w, h);
  if (!G.settings.wobble) PS1.uniforms.uSnap.value.set(4096, 4096);
}
addEventListener('resize', resize); G.resize = resize;

// ------------------------------------------------------------------ terrain chunks
const CH = 16;
const terrainTex = noiseTexture();
const terrainMat = ps1Material({ vertexColors: true, map: terrainTex, wave: true });
const chunks = new Map();
const hCache = new Map();
function cornerH(x, y) { const k = x * 4096 + y; let h = hCache.get(k); if (h === undefined) { h = W.cornerHeight(x, y, G.seed) * W.HEIGHT_SCALE; hCache.set(k, h); } return h; }
export function tileH(x, y) { return (cornerH(x, y) + cornerH(x + 1, y) + cornerH(x, y + 1) + cornerH(x + 1, y + 1)) / 4; }
G.tileH = tileH;

const NODE_MODEL = { [W.NODE.TREE]: ['tree', 'stump'], [W.NODE.OAK]: ['oak', 'stump'], [W.NODE.COPPER]: ['rock_copper', 'rock_empty'],
  [W.NODE.TIN]: ['rock_tin', 'rock_empty'], [W.NODE.IRON]: ['rock_iron', 'rock_empty'], [W.NODE.COAL]: ['rock_coal', 'rock_empty'],
  [W.NODE.STONE]: ['rock_stone', 'rock_empty'], [W.NODE.FISH]: ['fish_spot', null], [W.NODE.BUSH]: ['bush', 'bush_empty'] };

function placeNode(ch, x, y, n) {
  const old = ch.nodes.get(x + ',' + y); if (old) ch.objs.remove(old);
  const name = NODE_MODEL[n][G.depleted.has(x + ',' + y) ? 1 : 0];
  if (!name) { ch.nodes.delete(x + ',' + y); return; }
  const o = model(name);
  const r = W.hash(x, y, 99);
  o.position.set(x + 0.5, n === W.NODE.FISH ? -0.05 : tileH(x, y), y + 0.5);
  o.rotation.y = (r & 3) * Math.PI / 2 + ((r >> 4) & 15) / 40;
  const s = 0.85 + ((r >> 8) & 31) / 100; o.scale.set(s, s, s);
  o.userData.tile = [x, y];
  ch.objs.add(o); ch.nodes.set(x + ',' + y, o);
}

function buildChunk(cx, cy) {
  const pos = [], col = [], uv = [], wave = [], idx = [];
  const x0 = cx * CH, y0 = cy * CH;
  let v = 0;
  for (let ty = 0; ty < CH; ty++) for (let tx = 0; tx < CH; tx++) {
    const x = x0 + tx, y = y0 + ty;
    const t = W.tileType(x, y, G.seed);
    const c = W.TILE_COLORS[t], jit = ((W.hash(x, y, 5) & 15) - 8) / 255;
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const hh = cornerH(x + dx, y + dy);
      pos.push(x + dx, hh, y + dy);
      // vertex colour: tile colour + jitter, slightly darker low ground (fake AO)
      const k = 1 + jit + (t === W.T.WATER ? 0 : Math.min(0.08, hh * 0.02));
      col.push(c[0] / 255 * k, c[1] / 255 * k, c[2] / 255 * k);
      uv.push((x + dx) / 4, (y + dy) / 4);
      wave.push(t === W.T.WATER ? 1 : 0);
    }
    // pick the diagonal that follows the slope
    if (Math.abs(cornerH(x, y) - cornerH(x + 1, y + 1)) < Math.abs(cornerH(x + 1, y) - cornerH(x, y + 1))) idx.push(v, v + 2, v + 3, v, v + 3, v + 1);
    else idx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
    v += 4;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('wave', new THREE.Float32BufferAttribute(wave, 1));
  g.setIndex(idx); g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, terrainMat); mesh.userData.terrain = true;
  const ch = { mesh, objs: new THREE.Group(), nodes: new Map() };
  for (let ty = 0; ty < CH; ty++) for (let tx = 0; tx < CH; tx++) {
    const n = W.nodeAt(x0 + tx, y0 + ty, G.seed);
    if (n) placeNode(ch, x0 + tx, y0 + ty, n);
  }
  worldGroup.add(mesh, ch.objs);
  return ch;
}

function updateChunks() {
  const r = Math.ceil((G.xrActive ? G.settings.vrTiles + 2 : G.settings.viewR) / CH);
  const fx = Math.floor(G.focus.x / CH), fy = Math.floor(G.focus.y / CH);
  let built = 0;
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    const cx = fx + dx, cy = fy + dy;
    if (cx < 0 || cy < 0 || cx * CH >= W.WORLD_SIZE || cy * CH >= W.WORLD_SIZE) continue;
    const k = cx + ',' + cy;
    if (!chunks.has(k) && built < 2) { chunks.set(k, buildChunk(cx, cy)); built++; }
  }
  for (const [k, ch] of chunks) {
    const [cx, cy] = k.split(',').map(Number);
    if (Math.abs(cx - fx) > r + 1 || Math.abs(cy - fy) > r + 1) { worldGroup.remove(ch.mesh, ch.objs); ch.mesh.geometry.dispose(); chunks.delete(k); }
  }
}
function chunkOf(x, y) { return chunks.get(Math.floor(x / CH) + ',' + Math.floor(y / CH)); }

// ------------------------------------------------------------------ buildings
function setBuilding(x, y, b) {
  const k = x + ',' + y, old = G.buildings.get(k);
  if (old?.obj) worldGroup.remove(old.obj);
  if (!b) { G.buildings.delete(k); return; }
  const o = model(b.k); o.position.set(x + 0.5, tileH(x, y), y + 0.5); o.rotation.y = b.r * Math.PI / 2;
  if (b.k === 'door' && b.open) { const leaf = o.getObjectByName('leaf'); if (leaf) leaf.rotation.y = -Math.PI / 2; }
  o.userData.tile = [x, y]; worldGroup.add(o);
  G.buildings.set(k, { ...b, obj: o });
}

// ------------------------------------------------------------------ entities (players + monsters)
function labelSprite(text, color = '#fff') {
  const c = document.createElement('canvas'); c.width = 128; c.height = 24;
  const g = c.getContext('2d'); g.font = 'bold 14px Courier New'; g.textAlign = 'center';
  g.fillStyle = '#000'; g.fillText(text, 65, 17); g.fillStyle = color; g.fillText(text, 64, 16);
  const t = new THREE.CanvasTexture(c); t.magFilter = t.minFilter = THREE.NearestFilter;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
  s.scale.set(2.6, 0.49, 1); s.renderOrder = 10; s.raycast = () => {}; return s;
}
function upsertEnt(id, kind, x, y, extra) {
  let e = G.ents.get(id);
  const now = performance.now();
  if (!e) {
    const obj = model(kind === 'player' ? 'player' : kind === 'trader' ? 'player' : kind);
    e = { id, kind, x, y, fx: x, fy: y, t0: now, obj, face: 0, swing: Math.random() * 6 };
    obj.userData.ent = id;
    G.ents.set(id, e); worldGroup.add(obj);
  } else if (e.x !== x || e.y !== y) {
    const p = entPos(e, now); e.fx = p.x; e.fy = p.y; e.t0 = now; e.x = x; e.y = y;
  }
  Object.assign(e, extra);
  return e;
}
function entPos(e, now) { const t = Math.min(1, (now - e.t0) / W.TICK_MS); return { x: e.fx + (e.x - e.fx) * t, y: e.fy + (e.y - e.fy) * t }; }
function removeEnt(id) { const e = G.ents.get(id); if (e) { worldGroup.remove(e.obj); G.ents.delete(id); } }
G.entPos = entPos;

const splats = [];
function splat(id, dmg) {
  const e = G.ents.get(id); if (!e) return;
  const s = labelSprite(String(dmg), dmg ? '#ff4040' : '#60a0ff'); s.scale.set(1.2, 0.22, 1);
  s.position.copy(e.obj.position).y += 1.5; worldGroup.add(s); splats.push({ s, t: performance.now() });
}

// ------------------------------------------------------------------ network
let ws = null;
G.send = line => { if (ws && ws.readyState === 1) ws.send(line); };
const handlers = {
  HI() {},
  ERR(a) { $('lerr').textContent = a.join(' '); G.ui?.chat(a.join(' '), 'sys'); G.audio?.play('error', 0.7); },
  WELCOME([id, seed, size, tick, day, tx, ty]) {
    G.audio?.play('login'); G.soundsFrom = performance.now() + 2500;
    G.me = id; G.seed = +seed; G.tick = +tick; G.tickAt = performance.now(); G.dayTicks = +day; G.trader = [+tx, +ty];
    hCache.clear(); for (const [, ch] of chunks) worldGroup.remove(ch.mesh, ch.objs); chunks.clear();
    $('login').hidden = true; $('hud').hidden = false;
    upsertEnt('trader', 'trader', +tx, +ty, { name: 'Trader' });
    const t = G.ents.get('trader'); tintPart(t.obj, 'body', 0xc0a030); const tl = labelSprite('Trader', '#ffd84a'); tl.position.y = 1.6; t.obj.add(tl);
  },
  ITEM([id, hex, heal, food, ...name]) { G.items[id] = { name: name.join(' '), color: '#' + hex.padStart(6, '0'), heal: +heal, food: +food }; },
  RCP([id, station, skill, lvl, ins, outs, ...name]) { const parse = s => s.split(',').map(p => p.split(':')).map(([i, n]) => [i, +n]); G.recipes[id] = { name: name.join(' '), station: station === '-' ? null : station, skill: +skill, lvl: +lvl, ins: parse(ins), outs: parse(outs) }; },
  BLD([id, lvl, cost, ...name]) { G.builds[id] = { name: name.join(' '), lvl: +lvl, cost: cost.split(',').map(p => p.split(':')).map(([i, n]) => [i, +n]) }; },
  SHOP([id, price]) { G.shop[id] = +price; },
  S([s, lvl, xp]) { const old = G.skills[+s]; if (old && performance.now() > G.soundsFrom && +xp > old[1]) G.audio?.onSkill(W.SKILLS[+s], true); G.skills[+s] = [+lvl, +xp]; G.ui?.refresh('skills'); },
  INV(a) { G.inv = a.map(s => s === '-' ? null : { i: s.split(':')[0], n: +s.split(':')[1] }); G.ui?.refresh('pack'); G.ui?.refresh('craft'); G.ui?.refresh('build'); },
  GEAR([w, s, b]) { G.gear = { weapon: w, shield: s, body: b }; for (const k in G.gear) if (G.gear[k] === '-') delete G.gear[k]; G.ui?.refresh('gear'); },
  V([hp, max, hunger, stam, weight, run]) { if (G.vitals.hp > 0 && +hp <= 0) G.audio?.play('death'); Object.assign(G.vitals, { hp: +hp, max: +max, hunger: +hunger, stam: +stam, weight: +weight, run: run === '1' }); G.ui?.vitals(); },
  BANK(a) { G.bank = a[0] === '-' ? [] : a.map(s => ({ i: s.split(':')[0], n: +s.split(':')[1] })); G.ui?.openTab('bank'); },
  OPEN([what, station]) { if (what === 'shop') G.ui?.openTab('shop'); else { G.ui.craftFilter = station; G.ui?.openTab('craft'); } },
  P([id, x, y, name, platform, hp, anim, weapon]) {
    const e = upsertEnt(id, 'player', +x, +y, { name, platform, hp: +hp, anim, weapon });
    if (!e.labelled) { e.labelled = true; tintPart(e.obj, 'body', PLATFORM_COLORS[platform] || 0x3a6ac0); e.lbl = labelSprite(name + (platform === 'wii' ? ' [Wii]' : platform === 'vr' || platform === 'quest' ? ' [VR]' : ''), id === G.me ? '#9effa0' : '#fff'); e.lbl.position.y = 1.6; e.obj.add(e.lbl); }
    if (e.platform !== platform) { e.platform = platform; tintPart(e.obj, 'body', PLATFORM_COLORS[platform] || 0x3a6ac0); }
  },
  PL([id]) { removeEnt(id); },
  M([id, kind, x, y, hp, dead]) { const was = G.ents.get(id); if (was && !was.dead && dead === '1') G.audio?.play('mobdie', 0.8, +x, +y); const e = upsertEnt(id, kind, +x, +y, { hp: +hp, dead: dead === '1', name: { chicken: 'Chicken', mudling: 'Mudling', wolf: 'Wolf' }[kind] }); e.obj.visible = !e.dead; },
  B([x, y, k, r, o, open]) { if (performance.now() > G.soundsFrom) { const old = G.buildings.get(x + ',' + y); if (!old) G.audio?.play('build', 0.9, +x, +y); else if (old.open !== (open === '1')) G.audio?.play('door', 0.9, +x, +y); } setBuilding(+x, +y, { k, r: +r, o, open: open === '1' }); },
  BR([x, y]) { G.audio?.play('demolish', 0.9, +x, +y); setBuilding(+x, +y, null); },
  R([x, y, alive]) { const k = x + ',' + y; alive === '1' ? G.depleted.delete(k) : G.depleted.add(k); const ch = chunkOf(+x, +y); if (ch) placeNode(ch, +x, +y, W.nodeAt(+x, +y, G.seed)); },
  T([t]) { G.tick = +t; G.tickAt = performance.now(); },
  MSG(a) { const t = a.join(' '); G.ui?.chat(t, 'game'); if (/^(You need|You can't|Your pack is too full|You've run out)/.test(t)) G.audio?.play('error', 0.5); },
  CHAT([name, ...a]) { G.ui?.chat(a.join(' '), name === '*' ? 'sys' : name); if (name !== '*') G.audio?.play('chat', 0.6); },
  HIT([id, d]) { splat(id, +d); const e = G.ents.get(id); if (e) G.audio?.play(+d ? 'hit' : 'miss', 0.8, e.x, e.y); if (G.ents.get(G.me)?.anim === 'attack') G.audio && (G.audio.lastFight = performance.now()); },
  HITP([id, d]) { splat(id, +d); const e = G.ents.get(id); if (e && id !== G.me) G.audio?.play(+d ? 'hit' : 'miss', 0.6, e.x, e.y); },
  HURT() { G.xr?.pulse(0.6, 80); G.audio?.play('hurt'); if (G.audio) G.audio.lastFight = performance.now(); },
  FX([kind, id]) { if (kind === 'lvl') { const e = G.ents.get(id); if (id === G.me) G.audio?.play('levelup'); else if (e) G.audio?.play('levelup', 0.5, e.x, e.y); } },
  PONG() {},
};
G.connect = function (url, onOpen) {
  if (ws) ws.close();
  ws = new WebSocket(url);
  ws.onopen = () => { G.send(`HELLO ${W.PROTOCOL_VERSION} ${G.platform}`); onOpen?.(); };
  ws.onmessage = ev => String(ev.data).split('\n').forEach(line => { if (!line) return; const a = line.split(' '); const h = handlers[a[0]]; if (h) try { h(a.slice(1)); } catch (e) { console.error(line, e); } });
  ws.onclose = () => { if (G.me) { G.ui?.chat('Disconnected from server. Reload to reconnect.', 'sys'); } else $('lerr').textContent = 'Could not reach the server.'; };
};

// ------------------------------------------------------------------ what is at a tile / what would clicking do
G.entAt = (x, y) => { for (const e of G.ents.values()) if (e.x === x && e.y === y && !e.dead && e.id !== G.me) return e; return null; };
G.describe = (x, y) => {
  if (G.buildMode) return `Build ${G.builds[G.buildMode]?.name || G.buildMode}`;
  if (G.demolish) { const b = G.buildings.get(x + ',' + y); return b ? `Take down ${b.k}` : 'Take down…'; }
  const e = G.entAt(x, y);
  if (e) return e.kind === 'player' ? `${e.name} (${e.platform})` : e.kind === 'trader' ? 'Trade with Trader' : `Attack ${e.name}`;
  const b = G.buildings.get(x + ',' + y);
  if (b) return { chest: 'Open Storage chest', bed: 'Rest in Bed', door: b.open ? 'Close door' : 'Open door', grave: 'Search Grave' }[b.k] || `Use ${W.BUILD[b.k]?.[0] || b.k}`;
  const n = W.nodeAt(x, y, G.seed);
  if (n && !G.depleted.has(x + ',' + y)) return ({ [W.NODE.TREE]: 'Chop down', [W.NODE.OAK]: 'Chop down', [W.NODE.FISH]: 'Fish at', [W.NODE.BUSH]: 'Pick' }[n] || 'Mine') + ' ' + W.NODE_NAMES[n];
  return 'Walk here';
};
G.actAt = (x, y) => {
  if (G.buildMode) { G.send(`BUILD ${G.buildMode} ${x} ${y} ${G.buildRot}`); return; }
  if (G.demolish) { G.send(`DEMOLISH ${x} ${y}`); return; }
  const e = G.entAt(x, y);
  if (e?.kind === 'trader') { G.send(`ACT ${x} ${y}`); return; }
  G.send(`ACT ${x} ${y}`);
};

// ray picking shared by mouse, touch and VR controllers
const ray = new THREE.Raycaster();
G.pickRay = (origin, dir) => {
  ray.set(origin, dir); ray.camera = camera;
  const hits = ray.intersectObjects(worldGroup.children, true);
  for (const h of hits) {
    let o = h.object, tile = null;
    while (o && o !== worldGroup) { if (o.userData.tile) { tile = o.userData.tile; break; } if (o.userData.ent) { const e = G.ents.get(o.userData.ent); if (e && !e.dead) tile = [e.x, e.y]; break; } o = o.parent; }
    if (tile) return tile;
    if (h.object.userData.terrain) { const p = worldGroup.worldToLocal(h.point.clone()); return [Math.floor(p.x), Math.floor(p.z)]; }
  }
  return null;
};
G.pickScreen = (nx, ny) => { ray.setFromCamera(new THREE.Vector2(nx, ny), camera); return G.pickRay(ray.ray.origin.clone(), ray.ray.direction.clone()); };

// nearest useful thing in front of the player (controllers / VR sticks)
G.smartTarget = () => {
  const me = G.ents.get(G.me); if (!me) return null;
  let best = null, bestScore = 1e9;
  const fx = Math.sin(G.facing), fy = Math.cos(G.facing);
  const consider = (x, y) => {
    const dx = x - me.x, dy = y - me.y, d = Math.hypot(dx, dy); if (d < 0.5 || d > 4.5) return;
    const score = d - (dx * fx + dy * fy) / d * 1.2;
    if (score < bestScore) { bestScore = score; best = [x, y]; }
  };
  for (const e of G.ents.values()) if (e.id !== G.me && !e.dead && e.kind !== 'player') consider(e.x, e.y);
  for (const k of G.buildings.keys()) { const [x, y] = k.split(',').map(Number); consider(x, y); }
  for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const x = me.x + dx, y = me.y + dy; if (W.nodeAt(x, y, G.seed) && !G.depleted.has(x + ',' + y)) consider(x, y); }
  return best;
};

// ------------------------------------------------------------------ cursor + build ghost
const cursor = model('cursor'); worldGroup.add(cursor); cursor.visible = false;
let ghost = null, ghostKind = null;
G.hoverTile = null;

// ------------------------------------------------------------------ sky / day-night
const SKY_DAY = new THREE.Color(0x9ec4e8), SKY_NIGHT = new THREE.Color(0x0c0c24), SKY_DUSK = new THREE.Color(0xd08060);
function dayNight() {
  const t = ((G.tick + (performance.now() - G.tickAt) / W.TICK_MS) % G.dayTicks) / G.dayTicks; // 0 = midnight
  const sun = Math.max(0, Math.sin((t - 0.25) * Math.PI * 2) * 0.5 + 0.5);
  const day = THREE.MathUtils.smoothstep(sun, 0.25, 0.6);
  const dusk = Math.max(0, 1 - Math.abs(sun - 0.4) * 6) * 0.6;
  const sky = SKY_NIGHT.clone().lerp(SKY_DAY, day).lerp(SKY_DUSK, dusk);
  PS1.uniforms.uFogColor.value.copy(sky);
  PS1.uniforms.uLight.value.setScalar(0.12 + day * 0.88).lerp(new THREE.Color(1, 0.6, 0.4), dusk * 0.5);
  PS1.uniforms.uAmbient.value.setRGB(0.12 + day * 0.33, 0.14 + day * 0.31, 0.26 + day * 0.24);
  if (!G.xrActive || !G.xr?.passthrough) scene.background = sky; else scene.background = null;
  const hrs = Math.floor(t * 24), mins = Math.floor((t * 24 % 1) * 60);
  G.isNight = day < 0.3;
  G.clockText = `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')} ${day < 0.3 ? '☾ night' : '☀ day'}`;
}

// ------------------------------------------------------------------ main loop
const clock = new THREE.Timer();
const ANIM_SPEED = { walk: 9, run: 14, chop: 8, mine: 8, attack: 7, fish: 2, smith: 8, cook: 4, craft: 5, build: 8, pick: 5 };
function animate() {
  clock.update(); const dt = Math.min(0.1, clock.getDelta()), now = performance.now();
  PS1.uniforms.uTime.value += dt;
  G.input?.update(dt);
  const me = G.ents.get(G.me);
  if (me) { const p = entPos(me, now); G.focus.set(p.x + 0.5, p.y + 0.5); }
  updateChunks();

  // entities
  for (const e of G.ents.values()) {
    const p = entPos(e, now);
    const h = tileH(Math.round(p.x), Math.round(p.y));
    e.obj.position.set(p.x + 0.5, h, p.y + 0.5);
    const mdx = e.x - e.fx, mdy = e.y - e.fy;
    if ((mdx || mdy) && now - e.t0 < W.TICK_MS) e.face = Math.atan2(mdx, mdy);
    if (e.kind !== 'player' && e.kind !== 'trader') { const me2 = G.ents.get(G.me); if (me2 && e.anim === 'attack') e.face = Math.atan2(me2.x - e.x, me2.y - e.y); }
    e.obj.rotation.y += (((e.face - e.obj.rotation.y + Math.PI * 3) % (Math.PI * 2)) - Math.PI) * Math.min(1, dt * 10);
    // limb animation
    const moving = now - e.t0 < W.TICK_MS && (mdx || mdy);
    const anim = moving ? (e.anim === 'run' ? 'run' : 'walk') : (e.anim || 'idle');
    const cyc = Math.floor(e.swing / (Math.PI * 2));
    e.swing += dt * (ANIM_SPEED[anim] || 0);
    if (!moving && Math.floor(e.swing / (Math.PI * 2)) !== cyc) G.audio?.onSwing(e, anim);
    const s = Math.sin(e.swing), A = anim === 'idle' ? 0 : 0.7;
    const part = n => e.obj.getObjectByName(n);
    const al = part('arm_l'), ar = part('arm_r'), ll = part('leg_l'), lr = part('leg_r');
    if (ar) {
      if (['chop', 'mine', 'attack', 'smith', 'build'].includes(anim)) { ar.rotation.x = -1.2 + s * 1.1; al.rotation.x = 0; ll.rotation.x = lr.rotation.x = 0; }
      else if (anim === 'fish') { ar.rotation.x = -0.9 + s * 0.1; al.rotation.x = -0.9; }
      else { ar.rotation.x = s * A; al.rotation.x = -s * A; ll.rotation.x = -s * A; lr.rotation.x = s * A; }
    }
    if (anim === 'die') e.obj.rotation.z = Math.PI / 2; else e.obj.rotation.z = 0;
    if (e.kind === 'chicken' || e.kind === 'wolf' || e.kind === 'mudling') e.obj.position.y += moving ? Math.abs(s) * 0.06 : 0;
  }
  // splats
  for (let i = splats.length - 1; i >= 0; i--) { const sp = splats[i], t = (now - sp.t) / 1000; sp.s.position.y += dt * 0.6; if (t > 1.1) { worldGroup.remove(sp.s); splats.splice(i, 1); } }
  // campfire flicker
  for (const b of G.buildings.values()) if (b.k === 'campfire') { const f = b.obj.getObjectByName('flame'); if (f) f.scale.y = 0.8 + Math.sin(now / 70 + b.obj.position.x) * 0.25; }

  // hover cursor / build ghost
  const tgt = G.hoverTile;
  if (tgt) {
    cursor.visible = true; cursor.position.set(tgt[0] + 0.5, tileH(tgt[0], tgt[1]) + 1.4 + Math.sin(now / 200) * 0.08, tgt[1] + 0.5); cursor.rotation.y += dt * 3;
    if (!G.xrActive) $('hover').textContent = G.describe(tgt[0], tgt[1]);
  } else { cursor.visible = false; if (!G.xrActive) $('hover').textContent = ''; }
  if (G.buildMode !== ghostKind) { if (ghost) worldGroup.remove(ghost); ghost = G.buildMode ? model(G.buildMode) : null; ghostKind = G.buildMode; if (ghost) worldGroup.add(ghost); }
  if (ghost && tgt) { ghost.visible = true; ghost.position.set(tgt[0] + 0.5, tileH(tgt[0], tgt[1]), tgt[1] + 0.5); ghost.rotation.y = G.buildRot * Math.PI / 2; ghost.scale.setScalar(0.95 + Math.sin(now / 150) * 0.05); }
  else if (ghost) ghost.visible = false;

  dayNight();
  worldGroup.position.set(-G.focus.x, 0, -G.focus.y);
  const fh = tileH(Math.floor(G.focus.x), Math.floor(G.focus.y));

  if (G.xrActive) {
    G.xr.update(dt, fh);
  } else {
    worldRoot.position.set(0, -fh, 0); worldRoot.scale.setScalar(1); worldRoot.quaternion.identity();
    const c = G.cam;
    camera.position.set(Math.sin(c.yaw) * Math.cos(c.pitch) * c.dist, Math.sin(c.pitch) * c.dist + 1, Math.cos(c.yaw) * Math.cos(c.pitch) * c.dist);
    camera.lookAt(0, 1, 0);
    PS1.uniforms.uFogNear.value = G.settings.viewR * 0.55 + c.dist * 0.5; PS1.uniforms.uFogFar.value = G.settings.viewR + c.dist * 0.8;
    PS1.uniforms.uClip.value.set(G.focus.x, G.focus.y, G.settings.viewR + 4);
  }
  worldRoot.updateMatrixWorld(true);
  PS1.uniforms.uWorldInv.value.copy(worldGroup.matrixWorld).invert();

  if (G.ui && me) G.ui.frame(now);
  if (renderer.xr.isPresenting) renderer.render(scene, camera);
  else lowres.render(scene, camera);
}

// ------------------------------------------------------------------ boot
resize();
initUI(G);
initInput(G);
initXR(G);
G.audio = initAudio(G);
await loadModels();
renderer.setAnimationLoop(animate);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
