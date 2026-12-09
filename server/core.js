// WiiWubble game core: all game rules, no networking or files.
// Used by server/server.js (Node: PC / LAN / Wii TCP) and cloudflare/worker.js (Cloudflare Durable Object).
import * as W from '../shared/world.js';

const sameHex = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

export function createGame({ seed = 1337, accounts = {}, world = { buildings: {}, banks: {}, graves: {} }, hashPass, randomHex, onDirty = () => {} }) {
const SEED = seed;
world.buildings ||= {}; world.banks ||= {}; world.graves ||= {};
// ------------------------------------------------------------------ world state
const key = (x, y) => x + ',' + y;
const nodeCache = new Map();
const nodeAt = (x, y) => { const k = key(x, y); let n = nodeCache.get(k); if (n === undefined) { n = W.nodeAt(x, y, SEED); nodeCache.set(k, n); } return n; };
const typeCache = new Map();
const tileAt = (x, y) => { const k = key(x, y); let t = typeCache.get(k); if (t === undefined) { t = W.tileType(x, y, SEED); typeCache.set(k, t); } return t; };
const depleted = new Map(); // "x,y" -> tick it respawns
const SPAWN = W.findSpawn(SEED);
let tick = 0;

function blocked(x, y) {
  const t = tileAt(x, y);
  if (t === W.T.WATER) return true;
  const n = nodeAt(x, y);
  if (n !== W.NODE.NONE && n !== W.NODE.BUSH && !depleted.has(key(x, y))) return true;
  const b = world.buildings[key(x, y)];
  if (b && W.BUILD[b.k][1] && !(b.k === 'door' && b.open)) return true;
  if (b && b.k === 'door' && !b.open) return true;
  return false;
}

// trader stall next to spawn
const TRADER = { id: 'trader', x: SPAWN[0] + 2, y: SPAWN[1] };
if (!world.buildings[key(TRADER.x + 1, TRADER.y)]) world.buildings[key(TRADER.x + 1, TRADER.y)] = { k: 'workbench', o: '' };
if (!world.buildings[key(TRADER.x + 1, TRADER.y + 1)]) world.buildings[key(TRADER.x + 1, TRADER.y + 1)] = { k: 'furnace', o: '' };
if (!world.buildings[key(TRADER.x + 1, TRADER.y - 1)]) world.buildings[key(TRADER.x + 1, TRADER.y - 1)] = { k: 'anvil', o: '' };
if (!world.buildings[key(TRADER.x, TRADER.y + 2)]) world.buildings[key(TRADER.x, TRADER.y + 2)] = { k: 'chest', o: '' };

// ------------------------------------------------------------------ pathfinding (BFS, 8-dir, max 64 tiles)
function findPath(sx, sy, tx, ty, adjacentOk) {
  if (sx === tx && sy === ty) return [];
  const R = 40, prev = new Map(), q = [[sx, sy]];
  prev.set(key(sx, sy), null);
  let goal = null;
  while (q.length) {
    const [x, y] = q.shift();
    const isGoal = adjacentOk ? Math.max(Math.abs(x - tx), Math.abs(y - ty)) <= 1 && !(x === tx && y === ty) && !(Math.abs(x - tx) === 1 && Math.abs(y - ty) === 1)
                              : x === tx && y === ty;
    if (isGoal) { goal = [x, y]; break; }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const nx = x + dx, ny = y + dy, k = key(nx, ny);
      if (prev.has(k) || Math.abs(nx - sx) > R || Math.abs(ny - sy) > R) continue;
      if (blocked(nx, ny) && !(nx === tx && ny === ty && !adjacentOk)) continue;
      if (dx && dy && (blocked(x + dx, y) || blocked(x, y + dy))) continue; // no corner cutting
      if (!adjacentOk && blocked(nx, ny)) continue;
      prev.set(k, [x, y]); q.push([nx, ny]);
    }
  }
  if (!goal) return null;
  const out = []; let c = goal;
  while (c && !(c[0] === sx && c[1] === sy)) { out.push(c); c = prev.get(key(c[0], c[1])); }
  return out.reverse();
}

// ------------------------------------------------------------------ monsters
const mobs = new Map();
let mobSeq = 1;
function spawnMob(kind, x, y) {
  const m = { id: 'm' + mobSeq++, kind, x, y, hx: x, hy: y, hp: W.MOBS[kind][1], target: null, cd: 0, dead: 0 };
  mobs.set(m.id, m); return m;
}
(function populate() {
  let placed = { chicken: 0, mudling: 0, wolf: 0 };
  const want = { chicken: 40, mudling: 30, wolf: 24 };
  for (let i = 0; i < 200000 && (placed.chicken < want.chicken || placed.mudling < want.mudling || placed.wolf < want.wolf); i++) {
    const x = W.hash(i, 1, SEED) % W.WORLD_SIZE, y = W.hash(i, 2, SEED) % W.WORLD_SIZE;
    if (blocked(x, y)) continue;
    const t = tileAt(x, y), d = Math.hypot(x - SPAWN[0], y - SPAWN[1]);
    let kind = null;
    if (t === W.T.GRASS && d < 60 && placed.chicken < want.chicken) kind = 'chicken';
    else if ((t === W.T.FOREST || t === W.T.SAND) && d > 25 && placed.mudling < want.mudling) kind = 'mudling';
    else if ((t === W.T.HILL || t === W.T.SNOW || t === W.T.FOREST) && d > 50 && placed.wolf < want.wolf) kind = 'wolf';
    if (kind) { spawnMob(kind, x, y); placed[kind]++; }
  }
})();

// ------------------------------------------------------------------ players
const players = new Map(); // id -> player
let pidSeq = 1;
const isNight = () => { const t = tick % W.DAY_TICKS; return t > W.DAY_TICKS * 0.79 || t < W.DAY_TICKS * 0.21; };

function newChar() {
  const xp = W.SKILLS.map(() => 0); xp[W.SK.HITPOINTS] = W.XP_TABLE[10];
  return { x: SPAWN[0], y: SPAWN[1], xp, hp: 10, hunger: 100, stamina: 100, inv: W.STARTER_KIT.map(([i, n]) => ({ i, n })),
           gear: {}, rest: null };
}
function charOf(p) { return { x: p.x, y: p.y, xp: p.xp, hp: p.hp, hunger: p.hunger, stamina: p.stamina, inv: p.inv, gear: p.gear, rest: p.rest }; }
const lvl = (p, s) => W.levelFor(p.xp[s]);

function send(p, line) { try { p.send(line + '\n'); } catch {} }
function broadcast(line, except) { for (const p of players.values()) if (p.account && p !== except) send(p, line); }
const clean = s => String(s).replace(/[\r\n\t]/g, ' ').slice(0, 200);
const msg = (p, text) => send(p, 'MSG ' + clean(text));

function invCount(p, item) { let c = 0; for (const s of p.inv) if (s && s.i === item) c += s.n; return c; }
function invWeight(p) { let w = 0; for (const s of p.inv) if (s) w += W.ITEMS[s.i][2] * s.n; return w; }
function invAdd(p, item, n = 1) {
  if (W.ITEMS[item][1]) {
    const s = p.inv.find(s => s && s.i === item);
    if (s) { s.n += n; return true; }
    const free = p.inv.length < 28 ? p.inv.length : p.inv.indexOf(null);
    if (free < 0) return false;
    p.inv[free] = { i: item, n }; return true;
  }
  for (let k = 0; k < n; k++) {
    let free = p.inv.indexOf(null);
    if (free < 0) { if (p.inv.length >= 28) return k > 0; free = p.inv.length; }
    p.inv[free] = { i: item, n: 1 };
  }
  return true;
}
function invRemove(p, item, n = 1) {
  if (invCount(p, item) < n) return false;
  for (let i = 0; i < p.inv.length && n > 0; i++) {
    const s = p.inv[i]; if (!s || s.i !== item) continue;
    const take = Math.min(n, s.n); s.n -= take; n -= take; if (!s.n) p.inv[i] = null;
  }
  return true;
}
const freeSlots = p => 28 - p.inv.filter(Boolean).length;

function sendInv(p) { send(p, 'INV ' + Array.from({ length: 28 }, (_, i) => p.inv[i] ? p.inv[i].i + ':' + p.inv[i].n : '-').join(' ')); }
function sendGear(p) { send(p, 'GEAR ' + (['weapon', 'shield', 'body'].map(s => p.gear[s] || '-').join(' '))); }
function sendVitals(p) { send(p, `V ${p.hp} ${lvl(p, W.SK.HITPOINTS)} ${Math.round(p.hunger)} ${Math.round(p.stamina)} ${invWeight(p).toFixed(1)} ${p.run ? 1 : 0}`); }
function sendSkill(p, s) { send(p, `S ${s} ${lvl(p, s)} ${p.xp[s]}`); }
function addXp(p, s, amount) {
  const before = lvl(p, s); p.xp[s] = Math.min(200000000, p.xp[s] + amount); const after = lvl(p, s);
  sendSkill(p, s);
  if (after > before) { msg(p, `Congratulations, your ${W.SKILLS[s]} level is now ${after}.`); broadcast(`FX lvl ${p.id}`); }
}
const playerLine = p => `P ${p.id} ${p.x} ${p.y} ${p.name} ${p.platform} ${p.hp} ${p.anim || 'idle'} ${p.gear.weapon || '-'}`;
const mobLine = m => `M ${m.id} ${m.kind} ${m.x} ${m.y} ${m.hp} ${m.dead ? 1 : 0}`;
const buildLine = (k, b) => { const [x, y] = k.split(','); return `B ${x} ${y} ${b.k} ${b.r || 0} ${b.o || '-'} ${b.open ? 1 : 0}`; };

function sendDefinitions(p) {
  for (const [id, it] of Object.entries(W.ITEMS)) send(p, `ITEM ${id} ${it[3].toString(16)} ${it[5]} ${it[6]} ${it[0]}`);
  for (const [id, r] of Object.entries(W.RECIPES))
    send(p, `RCP ${id} ${r[1] || '-'} ${r[2]} ${r[3]} ${Object.entries(r[5]).map(([i, n]) => i + ':' + n).join(',')} ${Object.entries(r[6]).map(([i, n]) => i + ':' + n).join(',')} ${r[0]}`);
  for (const [id, b] of Object.entries(W.BUILD)) if (id !== 'grave')
    send(p, `BLD ${id} ${b[3]} ${Object.entries(b[2]).map(([i, n]) => i + ':' + n).join(',')} ${b[0]}`);
  for (const [id, price] of Object.entries(W.SHOP)) send(p, `SHOP ${id} ${price}`);
}

function login(p, name, char, display) {
  p.account = name; p.name = display || name;
  Object.assign(p, char);
  if (!p.gear) p.gear = {};
  while (p.xp.length < W.SKILLS.length) p.xp.push(0);
  p.path = []; p.action = null; p.combat = null;
  send(p, `WELCOME ${p.id} ${SEED} ${W.WORLD_SIZE} ${tick} ${W.DAY_TICKS} ${TRADER.x} ${TRADER.y}`);
  sendDefinitions(p);
  for (let s = 0; s < W.SKILLS.length; s++) sendSkill(p, s);
  sendInv(p); sendGear(p); sendVitals(p);
  for (const [k, b] of Object.entries(world.buildings)) send(p, buildLine(k, b));
  for (const k of depleted.keys()) { const [x, y] = k.split(','); send(p, `R ${x} ${y} 0`); }
  for (const m of mobs.values()) send(p, mobLine(m));
  for (const o of players.values()) if (o.account) send(p, playerLine(o));
  broadcast(playerLine(p));
  broadcast(`CHAT * ${name} joined from ${p.platform}.`);
  msg(p, 'Welcome to WiiWubble! Chop, mine, fish, build and survive.');
}

function logout(p) {
  if (p.account) {
    accounts[p.account].char = charOf(p);
    broadcast(`PL ${p.id}`, p);
    broadcast(`CHAT * ${p.name} left.`, p);
  }
  players.delete(p.id);
}

// ------------------------------------------------------------------ commands
function stationNear(p, station) {
  if (!station) return true;
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const b = world.buildings[key(p.x + dx, p.y + dy)];
    if (b && W.BUILD[b.k][6] === station) return true;
  }
  return false;
}
function claimOwner(x, y) {
  for (const [k, b] of Object.entries(world.buildings)) {
    if (b.k !== 'claim') continue;
    const [bx, by] = k.split(',').map(Number);
    if (Math.max(Math.abs(bx - x), Math.abs(by - y)) <= W.CLAIM_RADIUS) return b.o;
  }
  return null;
}
function bestTool(p, kind) {
  const list = kind === 'axe' ? W.AXES : kind === 'pickaxe' ? W.PICKAXES : null;
  if (!list) return kind === 'rod' ? (invCount(p, 'fishing_rod') ? ['fishing_rod', 1, 0] : null) : ['hand', 1, 0];
  const skill = kind === 'axe' ? W.SK.WOODCUTTING : W.SK.MINING;
  for (const t of list) if ((invCount(p, t[0]) || p.gear.weapon === t[0]) && lvl(p, skill) >= t[1]) return t;
  return null;
}

const handlers = {
  HELLO(p, [ver, platform]) { p.platform = (platform || 'pc').replace(/\W/g, '').slice(0, 8); send(p, `HI ${W.PROTOCOL_VERSION} WiiWubble`); },
  REG(p, [name, pass]) {
    if (!/^[A-Za-z0-9_]{3,12}$/.test(name || '')) return send(p, 'ERR Name must be 3-12 letters, numbers or _');
    if (!pass || pass.length < 4) return send(p, 'ERR Password must be at least 4 characters');
    const k = name.toLowerCase();
    if (accounts[k]) return send(p, 'ERR That name is taken');
    const salt = randomHex(16);
    accounts[k] = { name, salt, hash: hashPass(pass, salt), char: newChar(), created: Date.now() };
    onDirty();
    login(p, k, accounts[k].char, name);
  },
  LOGIN(p, [name, pass]) {
    const k = (name || '').toLowerCase(), a = accounts[k];
    if (!a || !pass) return send(p, 'ERR Unknown name or wrong password');
    const h = hashPass(pass, a.salt);
    if (!sameHex(h, a.hash)) return send(p, 'ERR Unknown name or wrong password');
    for (const o of players.values()) if (o.account === k) { send(o, 'ERR Logged in from another device'); o.close(); logout(o); }
    login(p, k, a.char, a.name);
  },
  WALK(p, [x, y]) { x = +x; y = +y; p.action = null; p.combat = null; p.path = findPath(p.x, p.y, x, y, blocked(x, y)) || []; if (!p.path.length) msg(p, "You can't reach that."); },
  STEP(p, [dx, dy]) { // joystick movement: one tile in a direction
    dx = Math.sign(+dx); dy = Math.sign(+dy); p.action = null; p.combat = null;
    const nx = p.x + dx, ny = p.y + dy;
    const ok = (ax, ay, bx, by) => !blocked(bx, by) && !(dx && dy && (blocked(ax + dx, ay) || blocked(ax, ay + dy)));
    p.path = [];
    if (ok(p.x, p.y, nx, ny)) { p.path.push([nx, ny]); if (p.run && ok(nx, ny, nx + dx, ny + dy)) p.path.push([nx + dx, ny + dy]); }
  },
  RUN(p, [on]) { p.run = on === '1'; sendVitals(p); },
  ACT(p, [x, y]) {
    x = +x; y = +y; p.combat = null;
    const m = [...mobs.values()].find(m => !m.dead && m.x === x && m.y === y);
    if (m) { p.combat = m.id; p.action = null; return; }
    const target = [...players.values()].find(o => o !== p && o.account && o.x === x && o.y === y);
    if (target) return msg(p, `${target.name} (${target.platform}). Use Give to hand them items.`);
    if (x === TRADER.x && y === TRADER.y) { p.action = { type: 'shop', x, y }; p.path = findPath(p.x, p.y, x, y, true) || []; return; }
    const b = world.buildings[key(x, y)];
    if (b) { p.action = { type: 'use', x, y }; p.path = findPath(p.x, p.y, x, y, W.BUILD[b.k][1] || b.k === 'door') || []; return; }
    const n = nodeAt(x, y);
    if (n && !depleted.has(key(x, y))) { p.action = { type: 'gather', x, y, node: n, t: 0 }; p.path = findPath(p.x, p.y, x, y, true) || []; return; }
    handlers.WALK(p, [x, y]);
  },
  BUILD(p, [kind, x, y, r]) {
    x = +x; y = +y; const def = W.BUILD[kind];
    if (!def || kind === 'grave') return msg(p, 'Unknown building.');
    if (Math.max(Math.abs(x - p.x), Math.abs(y - p.y)) > 3) return msg(p, 'Too far away to build there.');
    if (lvl(p, W.SK.CONSTRUCTION) < def[3]) return msg(p, `You need Construction level ${def[3]}.`);
    if (kind !== 'campfire' && !invCount(p, 'hammer')) return msg(p, 'You need a hammer.');
    if (kind === 'campfire' && !invCount(p, 'tinderbox')) return msg(p, 'You need a tinderbox to light a fire.');
    if (tileAt(x, y) === W.T.WATER || (nodeAt(x, y) && !depleted.has(key(x, y))) || world.buildings[key(x, y)] || (x === p.x && y === p.y && def[1]))
      return msg(p, "You can't build there.");
    const owner = claimOwner(x, y);
    if (owner && owner !== p.account) return msg(p, 'This land is claimed by someone else.');
    if (kind === 'claim' && owner) return msg(p, 'This land is already claimed.');
    for (const [i, n] of Object.entries(def[2])) if (invCount(p, i) < n) return msg(p, `You need ${n} x ${W.ITEMS[i][0]}.`);
    for (const [i, n] of Object.entries(def[2])) invRemove(p, i, n);
    const b = { k: kind, r: (+r || 0) & 3, o: p.account };
    if (kind === 'campfire') { b.until = tick + 200; addXp(p, W.SK.FIREMAKING, 40); }
    world.buildings[key(x, y)] = b;
    if (def[4]) addXp(p, W.SK.CONSTRUCTION, def[4]);
    broadcast(buildLine(key(x, y), b)); sendInv(p); p.anim = 'build';
  },
  DEMOLISH(p, [x, y]) {
    const k = key(+x, +y), b = world.buildings[k];
    if (!b || b.k === 'grave') return;
    if (b.o !== p.account) return msg(p, 'You can only take down your own buildings.');
    if (Math.max(Math.abs(+x - p.x), Math.abs(+y - p.y)) > 3) return msg(p, 'Too far away.');
    delete world.buildings[k]; broadcast(`BR ${x} ${y}`);
    for (const [i, n] of Object.entries(W.BUILD[b.k][2])) if (i !== 'coins') invAdd(p, i, Math.floor(n / 2));
    sendInv(p);
  },
  CRAFT(p, [id, count]) {
    const r = W.RECIPES[id]; if (!r) return;
    if (!stationNear(p, r[1])) return msg(p, `You need to be near a ${r[1] === 'fire' ? 'campfire' : r[1]}.`);
    if (lvl(p, r[2]) < r[3]) return msg(p, `You need ${W.SKILLS[r[2]]} level ${r[3]}.`);
    if (r[1] === 'anvil' && !invCount(p, 'hammer')) return msg(p, 'You need a hammer.');
    p.action = { type: 'craft', id, left: Math.max(1, Math.min(28, +count || 1)), t: 0 }; p.path = [];
  },
  EAT(p, [slot]) {
    const s = p.inv[+slot]; if (!s) return;
    const it = W.ITEMS[s.i]; if (!it[5] && !it[6]) return msg(p, "You can't eat that.");
    invRemove(p, s.i, 1);
    p.hp = Math.min(lvl(p, W.SK.HITPOINTS), p.hp + it[5]); p.hunger = Math.min(100, p.hunger + it[6]);
    msg(p, `You eat the ${it[0].toLowerCase()}.`); sendInv(p); sendVitals(p); p.eatCd = 3;
  },
  WIELD(p, [slot]) {
    const s = p.inv[+slot]; if (!s || !W.GEAR[s.i]) return msg(p, "You can't wield that.");
    const [gslot, , , , req] = W.GEAR[s.i];
    if (lvl(p, gslot === 'weapon' ? W.SK.ATTACK : W.SK.DEFENCE) < req) return msg(p, `You need level ${req} to use that.`);
    const old = p.gear[gslot]; p.gear[gslot] = s.i; p.inv[+slot] = old ? { i: old, n: 1 } : null;
    sendInv(p); sendGear(p); broadcast(playerLine(p));
  },
  UNWIELD(p, [gslot]) { const g = p.gear[gslot]; if (!g || !freeSlots(p)) return; delete p.gear[gslot]; invAdd(p, g); sendInv(p); sendGear(p); broadcast(playerLine(p)); },
  DROP(p, [slot]) { if (p.inv[+slot]) { p.inv[+slot] = null; sendInv(p); sendVitals(p); } },
  LIGHT(p, [slot]) { // firemaking from inventory logs
    const s = p.inv[+slot]; if (!s || !/logs/.test(s.i)) return;
    handlers.BUILD(p, ['campfire', p.x + 1, p.y, 0]);
  },
  BANK(p, [op, a, n]) {
    if (!p.bankOpen) return msg(p, 'Open a storage chest first.');
    const bank = world.banks[p.account] ||= [];
    if (op === 'DEP') { const s = p.inv[+a]; if (!s) return; const amt = W.ITEMS[s.i][1] ? s.n : invCount(p, s.i); const it = s.i; invRemove(p, it, amt); const e = bank.find(b => b.i === it); e ? e.n += amt : bank.push({ i: it, n: amt }); }
    if (op === 'WD') { const e = bank[+a]; if (!e) return; let take = Math.min(e.n, Math.max(1, +n || 1)); if (!W.ITEMS[e.i][1]) take = Math.min(take, freeSlots(p)); if (!take || !invAdd(p, e.i, take)) return msg(p, 'Your pack is full.'); e.n -= take; if (!e.n) bank.splice(+a, 1); }
    sendInv(p); sendBank(p); sendVitals(p);
  },
  SHOP(p, [op, item, n]) {
    if (Math.max(Math.abs(p.x - TRADER.x), Math.abs(p.y - TRADER.y)) > 2) return msg(p, 'Go talk to the Trader first.');
    n = Math.max(1, Math.min(28, +n || 1));
    if (op === 'BUY') { const price = W.SHOP[item]; if (!price) return; if (invCount(p, 'coins') < price * n) return msg(p, "You don't have enough coins."); invRemove(p, 'coins', price * n); invAdd(p, item, n); }
    if (op === 'SELL') { const s = p.inv[+item]; if (!s || s.i === 'coins') return; const v = Math.floor(W.ITEMS[s.i][4] * 0.4) * (W.ITEMS[s.i][1] ? s.n : 1); p.inv[+item] = W.ITEMS[s.i][1] ? null : (s.n > 1 ? { i: s.i, n: s.n - 1 } : null); invAdd(p, 'coins', v); msg(p, `Sold for ${v} coins.`); }
    sendInv(p);
  },
  GIVE(p, [pid, slot]) {
    const o = players.get(+pid), s = p.inv[+slot];
    if (!o || !s || !o.account) return;
    if (Math.max(Math.abs(o.x - p.x), Math.abs(o.y - p.y)) > 2) return msg(p, 'Stand next to them to give items.');
    if (!invAdd(o, s.i, s.n)) return msg(p, `${o.name}'s pack is full.`);
    p.inv[+slot] = null; sendInv(p); sendInv(o); msg(p, `You give ${s.n} x ${W.ITEMS[s.i][0]} to ${o.name}.`); msg(o, `${p.name} gives you ${s.n} x ${W.ITEMS[s.i][0]}.`);
  },
  CHAT(p, args) { const text = clean(args.join(' ')).slice(0, 120); if (text) broadcast(`CHAT ${p.name} ${text}`); },
  PING(p) { send(p, 'PONG'); },
};

function sendBank(p) { const bank = world.banks[p.account] || []; send(p, 'BANK ' + (bank.map(e => e.i + ':' + e.n).join(' ') || '-')); }

function onLine(p, line) {
  line = line.trim(); if (!line) return;
  const parts = line.split(' '), cmd = parts.shift().toUpperCase();
  if (!handlers[cmd]) return;
  if (!p.account && !['HELLO', 'REG', 'LOGIN', 'PING'].includes(cmd)) return send(p, 'ERR Log in first');
  if (p.dead && !['CHAT', 'PING'].includes(cmd)) return;
  try { handlers[cmd](p, parts); } catch (e) { console.error('cmd error', cmd, e); }
}

function makePlayer(sendFn, closeFn, remote) {
  const p = { id: pidSeq++, send: sendFn, close: closeFn, platform: 'pc', name: '?', remote, idle: 0 };
  players.set(p.id, p); return p;
}

// ------------------------------------------------------------------ game tick
function useBuilding(p, x, y) {
  const k = key(x, y), b = world.buildings[k]; if (!b) return;
  switch (b.k) {
    case 'chest': p.bankOpen = true; sendBank(p); break;
    case 'bed': p.rest = [p.x, p.y]; msg(p, 'You will wake up here if you die.'); break;
    case 'door': b.open = !b.open; broadcast(buildLine(k, b)); break;
    case 'grave':
      if (b.o !== p.account && tick < b.lootable) return msg(p, 'This grave is still fresh. Leave it be for now.');
      for (const s of (world.graves[k] || [])) if (!invAdd(p, s.i, s.n)) { msg(p, 'Your pack is full.'); break; } else s.n = 0;
      world.graves[k] = (world.graves[k] || []).filter(s => s.n);
      if (!world.graves[k].length) { delete world.graves[k]; delete world.buildings[k]; broadcast(`BR ${x} ${y}`); }
      sendInv(p); break;
    default:
      const st = W.BUILD[b.k][6];
      if (st) send(p, `OPEN craft ${st}`); else msg(p, `${W.BUILD[b.k][0]}${b.o ? ' built by ' + (accounts[b.o]?.name || b.o) : ''}.`);
  }
}

function doGather(p) {
  const a = p.action, n = nodeAt(a.x, a.y), g = W.GATHER[n];
  if (!g || depleted.has(key(a.x, a.y))) { p.action = null; p.anim = 'idle'; return; }
  const [skill, req, xp, item, respawn, toolKind, dep] = g;
  if (lvl(p, skill) < req) { msg(p, `You need ${W.SKILLS[skill]} level ${req}.`); p.action = null; return; }
  const tool = toolKind ? bestTool(p, toolKind) : ['hand', 1, 0];
  if (!tool) { msg(p, `You need ${toolKind === 'rod' ? 'a fishing rod' : 'an ' + toolKind} you can use.`); p.action = null; return; }
  if (!freeSlots(p) && !(W.ITEMS[item][1] && invCount(p, item))) { msg(p, 'Your pack is too full.'); p.action = null; p.anim = 'idle'; return; }
  p.anim = toolKind === 'axe' ? 'chop' : toolKind === 'pickaxe' ? 'mine' : toolKind === 'rod' ? 'fish' : 'pick';
  if (++a.t < 4 - tool[2] / 2) return; a.t = 0;
  const chance = 60 + lvl(p, skill) * 3 - req * 2 + tool[2] * 20;
  if ((Math.random() * 256) > chance) return;
  invAdd(p, item, item === 'berries' ? 2 : 1); addXp(p, skill, xp); sendInv(p); sendVitals(p);
  p.hunger = Math.max(0, p.hunger - 0.6); p.stamina = Math.max(0, p.stamina - 1);
  if (n === W.NODE.BUSH && Math.random() < 0.5) invAdd(p, 'fiber', 3);
  if (Math.random() * 256 < dep) {
    depleted.set(key(a.x, a.y), tick + respawn); broadcast(`R ${a.x} ${a.y} 0`);
    p.action = null; p.anim = 'idle';
  }
}

function doCraft(p) {
  const a = p.action, r = W.RECIPES[a.id];
  if (++a.t < 3) return; a.t = 0;
  if (!stationNear(p, r[1])) { p.action = null; return; }
  for (const [i, n] of Object.entries(r[5])) if (invCount(p, i) < n) { msg(p, `You've run out of ${W.ITEMS[i][0].toLowerCase()}.`); p.action = null; p.anim = 'idle'; return; }
  for (const [i, n] of Object.entries(r[5])) invRemove(p, i, n);
  p.anim = r[1] === 'anvil' ? 'smith' : r[1] === 'fire' ? 'cook' : 'craft';
  const burnChance = W.BURN[a.id] ? Math.max(0, 0.45 - lvl(p, W.SK.COOKING) * 0.015) : 0;
  if (Math.random() < burnChance) { invAdd(p, W.BURN[a.id]); msg(p, 'You accidentally burn it.'); }
  else { for (const [i, n] of Object.entries(r[6])) invAdd(p, i, n); addXp(p, r[2], r[4]); }
  sendInv(p); sendVitals(p);
  if (--a.left <= 0) { p.action = null; p.anim = 'idle'; }
}

function combatStats(p) {
  let ab = 0, sb = 0, db = 0;
  for (const g of Object.values(p.gear)) if (W.GEAR[g]) { ab += W.GEAR[g][1]; sb += W.GEAR[g][2]; db += W.GEAR[g][3]; }
  return { att: lvl(p, W.SK.ATTACK) + ab, str: lvl(p, W.SK.STRENGTH) + sb, def: lvl(p, W.SK.DEFENCE) + db };
}
function rollHit(att, def, str) {
  const acc = (att + 8) * 64, dfn = (def + 8) * 64;
  const chance = acc > dfn ? 1 - (dfn + 2) / (2 * (acc + 1)) : acc / (2 * (dfn + 1));
  if (Math.random() > chance) return 0;
  const max = Math.max(1, Math.floor(0.5 + (str + 8) * 64 / 640));
  return Math.floor(Math.random() * (max + 1));
}

function killPlayer(p) {
  p.dead = 5; p.anim = 'die'; p.path = []; p.action = null; p.combat = null;
  const items = p.inv.filter(Boolean);
  if (items.length) {
    let gx = p.x, gy = p.y;
    if (world.buildings[key(gx, gy)]) { const f = [[1, 0], [0, 1], [-1, 0], [0, -1]].find(([dx, dy]) => !world.buildings[key(gx + dx, gy + dy)] && !blocked(gx + dx, gy + dy)); if (f) { gx += f[0]; gy += f[1]; } }
    const k = key(gx, gy);
    if (!world.buildings[k]) {
      world.buildings[k] = { k: 'grave', o: p.account, until: tick + 1000, lootable: tick + 200 };
      world.graves[k] = items; broadcast(buildLine(k, world.buildings[k]));
    }
  }
  p.inv = []; sendInv(p);
  msg(p, 'Oh dear, you are dead! Your pack lies in a grave where you fell.');
  broadcast(playerLine(p));
}

function gameTick() {
  tick++;
  const night = isNight();
  if (tick % 50 === 0) broadcast(`T ${tick}`);
  // respawn resources
  for (const [k, t] of depleted) if (tick >= t) { depleted.delete(k); const [x, y] = k.split(','); broadcast(`R ${x} ${y} 1`); }
  // fires burn out, graves vanish
  for (const [k, b] of Object.entries(world.buildings)) if (b.until && tick >= b.until) { delete world.buildings[k]; delete world.graves[k]; const [x, y] = k.split(','); broadcast(`BR ${x} ${y}`); }

  for (const p of players.values()) {
    if (!p.account) continue;
    if (p.dead) { if (--p.dead === 0) { const r = p.rest || SPAWN; p.x = r[0]; p.y = r[1]; p.hp = lvl(p, W.SK.HITPOINTS); p.hunger = 60; p.stamina = 100; p.anim = 'idle'; sendVitals(p); broadcast(playerLine(p)); } continue; }
    const before = playerLine(p);
    // movement
    if (p.path && p.path.length) {
      const heavy = invWeight(p) > 28;
      const steps = p.run && p.stamina > 0 && !heavy ? 2 : 1;
      for (let s = 0; s < steps && p.path.length; s++) {
        const [nx, ny] = p.path[0];
        if (blocked(nx, ny)) { p.path = []; break; }
        p.path.shift(); p.x = nx; p.y = ny;
      }
      if (steps === 2) p.stamina = Math.max(0, p.stamina - 0.7);
      p.anim = steps === 2 ? 'run' : 'walk';
      p.bankOpen = false;
    } else if (p.combat) {
      const m = mobs.get(p.combat);
      if (!m || m.dead) { p.combat = null; p.anim = 'idle'; }
      else if (Math.max(Math.abs(m.x - p.x), Math.abs(m.y - p.y)) > 1) { p.path = findPath(p.x, p.y, m.x, m.y, true) || []; if (!p.path.length) p.combat = null; }
      else if (--p.atkCd <= 0 || p.atkCd === undefined || isNaN(p.atkCd)) {
        p.atkCd = 4; p.anim = 'attack';
        const st = combatStats(p), def = W.MOBS[m.kind];
        const dmg = rollHit(st.att, def[4], st.str);
        m.hp -= dmg; m.target = p.id; broadcast(`HIT ${m.id} ${dmg}`);
        addXp(p, [W.SK.ATTACK, W.SK.STRENGTH, W.SK.DEFENCE][tick % 3], dmg * 4); addXp(p, W.SK.HITPOINTS, Math.round(dmg * 1.33));
        p.hunger = Math.max(0, p.hunger - 0.3);
        if (m.hp <= 0) {
          m.dead = 30; m.target = null; p.combat = null; p.anim = 'idle';
          for (const [item, n, ch] of def[7]) if (Math.random() * 256 < ch) invAdd(p, item, item === 'coins' ? 1 + Math.floor(Math.random() * n) : n);
          sendInv(p); msg(p, `You defeat the ${def[0].toLowerCase()}.`);
        }
        broadcast(mobLine(m));
      }
    } else if (p.action) {
      const a = p.action;
      const d = a.x === undefined ? 0 : Math.max(Math.abs(a.x - p.x), Math.abs(a.y - p.y));
      if (d > 1 && a.type !== 'craft') { msg(p, "You can't reach that."); p.action = null; p.anim = 'idle'; }
      else if (a.type === 'gather') doGather(p);
      else if (a.type === 'craft') doCraft(p);
      else if (a.type === 'use') { useBuilding(p, a.x, a.y); p.action = null; p.anim = 'idle'; }
      else if (a.type === 'shop') { send(p, 'OPEN shop'); p.action = null; }
    } else p.anim = 'idle';

    // survival
    if (tick % 5 === 0) {
      p.hunger = Math.max(0, p.hunger - 0.25);
      if (!p.run || !p.path?.length) p.stamina = Math.min(100, p.stamina + (p.hunger > 0 ? 2 : 0.5));
      if (tick % 10 === 0) {
        const max = lvl(p, W.SK.HITPOINTS);
        if (p.hunger > 20 && p.hp < max) p.hp++;
        if (p.hunger <= 0) { p.hp--; msg(p, 'You are starving! Eat something.'); }
      }
      if (p.hp <= 0) killPlayer(p);
      sendVitals(p);
    }
    if (p.stamina <= 0 && p.run) { p.run = false; sendVitals(p); }
    const after = playerLine(p);
    if (after !== before) broadcast(after);
  }

  // monsters
  for (const m of mobs.values()) {
    const def = W.MOBS[m.kind];
    if (m.dead) { if (--m.dead === 0) { m.x = m.hx; m.y = m.hy; m.hp = def[1]; broadcast(mobLine(m)); } continue; }
    const before = mobLine(m);
    let target = m.target ? players.get(m.target) : null;
    if (target && (target.dead || !target.account || Math.max(Math.abs(target.x - m.x), Math.abs(target.y - m.y)) > 12)) { target = null; m.target = null; }
    if (!target && (def[5] === 1 || (def[5] === 2 && night)) && tick % 2 === 0) {
      for (const p of players.values()) if (p.account && !p.dead && Math.max(Math.abs(p.x - m.x), Math.abs(p.y - m.y)) <= 4) { m.target = p.id; target = p; break; }
    }
    if (target) {
      const d = Math.max(Math.abs(target.x - m.x), Math.abs(target.y - m.y));
      if (d > 1) { const step = findPath(m.x, m.y, target.x, target.y, true); if (step && step.length) { m.x = step[0][0]; m.y = step[0][1]; } }
      else if (--m.cd <= 0) {
        m.cd = 4;
        const st = combatStats(target), dmg = rollHit(def[2], st.def, def[3]);
        target.hp -= dmg; send(target, `HURT ${dmg}`); broadcast(`HITP ${target.id} ${dmg}`);
        addXp(target, W.SK.DEFENCE, dmg); sendVitals(target);
        if (!target.combat && !target.path?.length && !target.action) target.combat = m.id; // auto-retaliate
        if (target.hp <= 0) { killPlayer(target); m.target = null; }
      }
    } else if (Math.random() < 0.12) {
      const nx = m.x + Math.floor(Math.random() * 3) - 1, ny = m.y + Math.floor(Math.random() * 3) - 1;
      if (!blocked(nx, ny) && Math.abs(nx - m.hx) < 6 && Math.abs(ny - m.hy) < 6 && !world.buildings[key(nx, ny)]) { m.x = nx; m.y = ny; }
    }
    const after = mobLine(m);
    if (after !== before) broadcast(after);
  }
}

function snapshot() {
  for (const p of players.values()) if (p.account) accounts[p.account].char = charOf(p);
  return { accounts, world };
}
return { makePlayer, onLine, logout, gameTick, snapshot, players, SPAWN, get tick() { return tick; } };
}
