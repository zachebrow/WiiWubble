// WiiWubble shared world rules. Used by the server and the browser client.
// The terrain functions are integer-only so the Wii client (wii/source/world.c)
// produces exactly the same map from the same seed.

export const PROTOCOL_VERSION = 1;
export const WORLD_SIZE = 384;
export const TICK_MS = 600;
export const DAY_TICKS = 2400; // 24 minutes
export const WATER_LEVEL = 92;

export const T = { WATER: 0, SAND: 1, GRASS: 2, FOREST: 3, HILL: 4, MOUNTAIN: 5, SNOW: 6 };

// ---------- integer hash + value noise (mirrored in C) ----------
export function hash(x, y, seed) {
  let h = (Math.imul(seed, -1640531535) ^ Math.imul(x, 374761393) ^ Math.imul(y, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return h >>> 0;
}

function lattice(x, y, seed) { return hash(x, y, seed) & 255; }

// value noise with cell size 2^shift, result 0..255
function vnoise(x, y, shift, seed) {
  const s = 1 << shift;
  const cx = x >> shift, cy = y >> shift;
  let tx = ((x & (s - 1)) << 8) >> shift; // 0..255
  let ty = ((y & (s - 1)) << 8) >> shift;
  tx = (tx * tx * (768 - 2 * tx)) >> 16; // smoothstep
  ty = (ty * ty * (768 - 2 * ty)) >> 16;
  const a = lattice(cx, cy, seed), b = lattice(cx + 1, cy, seed);
  const c = lattice(cx, cy + 1, seed), d = lattice(cx + 1, cy + 1, seed);
  const ab = a + (((b - a) * tx) >> 8);
  const cd = c + (((d - c) * tx) >> 8);
  return ab + (((cd - ab) * ty) >> 8);
}

// elevation 0..255. Island falloff keeps the edge of the world ocean.
export function elevation(x, y, seed) {
  let e = (vnoise(x, y, 6, seed) * 8 + vnoise(x, y, 5, seed + 1) * 4 +
           vnoise(x, y, 4, seed + 2) * 2 + vnoise(x, y, 3, seed + 3) * 1) / 15 | 0;
  const half = WORLD_SIZE >> 1;
  const dx = x - half, dy = y - half;
  const d = ((dx * dx + dy * dy) * 256 / (half * half)) | 0; // 0 centre .. 256 edge
  e = e + 30 - ((d * d) >> 8);
  return e < 0 ? 0 : e > 255 ? 255 : e;
}

export function moisture(x, y, seed) { return vnoise(x, y, 5, seed + 101); }

export function tileType(x, y, seed) {
  if (x < 0 || y < 0 || x >= WORLD_SIZE || y >= WORLD_SIZE) return T.WATER;
  const e = elevation(x, y, seed);
  if (e < WATER_LEVEL) return T.WATER;
  if (e < WATER_LEVEL + 5) return T.SAND;
  if (e > 205) return T.SNOW;
  if (e > 180) return T.MOUNTAIN;
  if (e > 160) return T.HILL;
  return moisture(x, y, seed) > 140 ? T.FOREST : T.GRASS;
}

// Height of a tile corner in world units (1 tile = 1 unit).
export function cornerHeight(x, y, seed) {
  const e = elevation(x, y, seed);
  return (e < WATER_LEVEL ? WATER_LEVEL - 1 : e) - WATER_LEVEL;
}
export const HEIGHT_SCALE = 1 / 10;

export const TILE_COLORS = {
  [T.WATER]: [0x2a, 0x5c, 0xa8], [T.SAND]: [0xd8, 0xc4, 0x7a], [T.GRASS]: [0x5c, 0x9a, 0x3a],
  [T.FOREST]: [0x3a, 0x74, 0x2c], [T.HILL]: [0x8a, 0x86, 0x58], [T.MOUNTAIN]: [0x80, 0x7a, 0x74],
  [T.SNOW]: [0xee, 0xf0, 0xf4],
};

// ---------- resource nodes (deterministic placement) ----------
export const NODE = { NONE: 0, TREE: 1, OAK: 2, COPPER: 3, TIN: 4, IRON: 5, COAL: 6, FISH: 7, BUSH: 8, STONE: 9 };
export const NODE_NAMES = ['', 'Tree', 'Oak tree', 'Copper rock', 'Tin rock', 'Iron rock', 'Coal rock', 'Fishing spot', 'Berry bush', 'Stone'];

export function nodeAt(x, y, seed) {
  const t = tileType(x, y, seed);
  const r = hash(x, y, seed + 7) & 1023;
  const r2 = hash(x, y, seed + 8) & 255;
  if (t === T.FOREST) { if (r < 140) return r2 < 60 ? NODE.OAK : NODE.TREE; if (r < 150) return NODE.BUSH; }
  else if (t === T.GRASS) { if (r < 10) return NODE.TREE; if (r < 18) return NODE.BUSH; if (r < 20) return NODE.STONE; }
  else if (t === T.HILL || t === T.MOUNTAIN) {
    if (r < 70) return r2 < 90 ? NODE.COPPER : r2 < 170 ? NODE.TIN : r2 < 220 ? NODE.IRON : NODE.COAL;
    if (r < 90) return NODE.STONE;
  } else if (t === T.WATER && r < 160) {
    // fishing spots only next to land
    if (tileType(x + 1, y, seed) !== T.WATER || tileType(x - 1, y, seed) !== T.WATER ||
        tileType(x, y + 1, seed) !== T.WATER || tileType(x, y - 1, seed) !== T.WATER) return NODE.FISH;
  }
  return NODE.NONE;
}

// ---------- skills ----------
export const SKILLS = ['Attack', 'Strength', 'Defence', 'Hitpoints', 'Woodcutting', 'Mining', 'Fishing',
  'Cooking', 'Firemaking', 'Smithing', 'Crafting', 'Construction', 'Foraging'];
export const SK = Object.fromEntries(SKILLS.map((s, i) => [s.toUpperCase(), i]));

// The public RuneScape-style curve: XP for level L = floor(sum_{n=1}^{L-1} floor(n + 300*2^(n/7)) / 4)
export const XP_TABLE = (() => {
  const t = [0, 0]; let pts = 0;
  for (let lvl = 1; lvl < 99; lvl++) { pts += Math.floor(lvl + 300 * Math.pow(2, lvl / 7)); t.push(Math.floor(pts / 4)); }
  return t;
})();
export function levelFor(xp) { let l = 1; while (l < 99 && xp >= XP_TABLE[l + 1]) l++; return l; }

// ---------- items ----------
// id: [name, stackable, weightKg, colorHex, value, healHp, hungerFood]
export const ITEMS = {
  coins: ['Coins', 1, 0, 0xf0d040, 1, 0, 0],
  logs: ['Logs', 0, 1.5, 0x8a5a2a, 4, 0, 0],
  oak_logs: ['Oak logs', 0, 1.8, 0x6a4420, 10, 0, 0],
  plank: ['Plank', 0, 1.0, 0xb07a40, 12, 0, 0],
  stone: ['Stone', 0, 2.0, 0x909090, 2, 0, 0],
  fiber: ['Plant fiber', 1, 0.1, 0x9ac060, 1, 0, 0],
  rope: ['Rope', 1, 0.2, 0xc8b070, 6, 0, 0],
  copper_ore: ['Copper ore', 0, 2.0, 0xc87040, 5, 0, 0],
  tin_ore: ['Tin ore', 0, 2.0, 0xb0b0b8, 5, 0, 0],
  iron_ore: ['Iron ore', 0, 2.2, 0x8a5040, 14, 0, 0],
  coal: ['Coal', 0, 1.5, 0x303030, 20, 0, 0],
  bronze_bar: ['Bronze bar', 0, 1.5, 0xc08850, 16, 0, 0],
  iron_bar: ['Iron bar', 0, 1.5, 0x9a9aa0, 40, 0, 0],
  raw_fish: ['Raw fish', 0, 0.4, 0x7090b0, 6, 0, 0],
  cooked_fish: ['Cooked fish', 0, 0.4, 0xd09050, 12, 5, 30],
  burnt_fish: ['Burnt fish', 0, 0.4, 0x302018, 0, 0, 0],
  berries: ['Berries', 1, 0.05, 0xc02050, 2, 1, 8],
  raw_chicken: ['Raw chicken', 0, 0.5, 0xf0b0a0, 5, 0, 0],
  cooked_chicken: ['Cooked chicken', 0, 0.5, 0xc08040, 10, 4, 35],
  feather: ['Feather', 1, 0, 0xffffff, 2, 0, 0],
  bones: ['Bones', 0, 0.5, 0xe8e0c8, 3, 0, 0],
  pelt: ['Wolf pelt', 0, 1.0, 0x707070, 25, 0, 0],
  tinderbox: ['Tinderbox', 0, 0.2, 0x8a6a3a, 2, 0, 0],
  hammer: ['Hammer', 0, 1.0, 0x6a6a6a, 2, 0, 0],
  fishing_rod: ['Fishing rod', 0, 0.5, 0xa07840, 8, 0, 0],
  bronze_axe: ['Bronze axe', 0, 1.5, 0xc08850, 25, 0, 0],
  bronze_pickaxe: ['Bronze pickaxe', 0, 1.8, 0xc08850, 25, 0, 0],
  iron_axe: ['Iron axe', 0, 1.6, 0x9a9aa0, 60, 0, 0],
  iron_pickaxe: ['Iron pickaxe', 0, 2.0, 0x9a9aa0, 60, 0, 0],
  bronze_sword: ['Bronze sword', 0, 1.5, 0xc08850, 40, 0, 0],
  iron_sword: ['Iron sword', 0, 1.6, 0x9a9aa0, 100, 0, 0],
  wooden_shield: ['Wooden shield', 0, 2.5, 0x8a5a2a, 20, 0, 0],
  leather_body: ['Fur body', 0, 3.0, 0x707070, 60, 0, 0],
};
// wielded gear: id -> [slot, attackBonus, strengthBonus, defenceBonus, levelReq]
export const GEAR = {
  bronze_sword: ['weapon', 6, 5, 0, 1], iron_sword: ['weapon', 12, 10, 0, 10],
  wooden_shield: ['shield', 0, 0, 6, 1], leather_body: ['body', 0, 0, 10, 5],
  bronze_axe: ['weapon', 3, 3, 0, 1], iron_axe: ['weapon', 5, 5, 0, 1],
};
export const AXES = [['iron_axe', 6, 3], ['bronze_axe', 1, 1]];        // item, level, speed bonus
export const PICKAXES = [['iron_pickaxe', 6, 3], ['bronze_pickaxe', 1, 1]];

// ---------- gathering ----------
// node: [skill, level, xp, item, respawnTicks, toolKind, depleteChance(0..255)]
export const GATHER = {
  [NODE.TREE]: [SK.WOODCUTTING, 1, 25, 'logs', 25, 'axe', 80],
  [NODE.OAK]: [SK.WOODCUTTING, 15, 38, 'oak_logs', 40, 'axe', 50],
  [NODE.COPPER]: [SK.MINING, 1, 18, 'copper_ore', 8, 'pickaxe', 255],
  [NODE.TIN]: [SK.MINING, 1, 18, 'tin_ore', 8, 'pickaxe', 255],
  [NODE.IRON]: [SK.MINING, 15, 35, 'iron_ore', 15, 'pickaxe', 255],
  [NODE.COAL]: [SK.MINING, 30, 50, 'coal', 50, 'pickaxe', 255],
  [NODE.STONE]: [SK.MINING, 1, 8, 'stone', 12, 'pickaxe', 120],
  [NODE.FISH]: [SK.FISHING, 1, 20, 'raw_fish', 0, 'rod', 0],
  [NODE.BUSH]: [SK.FORAGING, 1, 10, 'berries', 60, null, 90],
};

// ---------- buildings ----------
// kind: [name, blocks, cost {item:n}, constructionLevel, xp, colorHex, station]
export const BUILD = {
  wall: ['Wooden wall', 1, { plank: 2 }, 1, 20, 0x9a6a3a, null],
  stone_wall: ['Stone wall', 1, { stone: 4 }, 10, 35, 0x8a8a8a, null],
  floor: ['Wooden floor', 0, { plank: 1 }, 1, 10, 0xb08050, null],
  door: ['Door', 0, { plank: 3 }, 5, 30, 0x7a4a20, null],
  fence: ['Fence', 1, { logs: 2 }, 1, 12, 0x8a5a2a, null],
  campfire: ['Campfire', 1, { logs: 1 }, 1, 0, 0xff8030, 'fire'],
  bed: ['Bed', 1, { plank: 4, fiber: 6 }, 8, 60, 0xb04040, null],
  chest: ['Storage chest', 1, { plank: 4, bronze_bar: 1 }, 6, 50, 0x8a5a2a, null],
  furnace: ['Furnace', 1, { stone: 8 }, 3, 40, 0x6a6a6a, 'furnace'],
  anvil: ['Anvil', 1, { bronze_bar: 3 }, 5, 40, 0x404048, 'anvil'],
  workbench: ['Workbench', 1, { plank: 4 }, 2, 30, 0xa07040, 'workbench'],
  claim: ['Claim flag', 0, { plank: 2, fiber: 10, coins: 100 }, 1, 20, 0xd04040, null],
  grave: ['Grave', 1, {}, 99, 0, 0x8a8a7a, null],
};
export const CLAIM_RADIUS = 7;

// ---------- crafting ----------
// id: [name, station, skill, level, xp, inputs, outputs, failChance(level->0..1) or null]
export const RECIPES = {
  plank: ['Saw plank', 'workbench', SK.CRAFTING, 1, 8, { logs: 1 }, { plank: 2 }],
  plank_oak: ['Saw oak planks', 'workbench', SK.CRAFTING, 10, 15, { oak_logs: 1 }, { plank: 3 }],
  rope: ['Twist rope', null, SK.CRAFTING, 1, 5, { fiber: 4 }, { rope: 1 }],
  fishing_rod: ['Make fishing rod', 'workbench', SK.CRAFTING, 3, 15, { logs: 1, rope: 1 }, { fishing_rod: 1 }],
  shield: ['Make wooden shield', 'workbench', SK.CRAFTING, 5, 25, { plank: 3 }, { wooden_shield: 1 }],
  fur_body: ['Sew fur body', 'workbench', SK.CRAFTING, 8, 40, { pelt: 2, rope: 1 }, { leather_body: 1 }],
  bronze_bar: ['Smelt bronze', 'furnace', SK.SMITHING, 1, 6, { copper_ore: 1, tin_ore: 1 }, { bronze_bar: 1 }],
  iron_bar: ['Smelt iron', 'furnace', SK.SMITHING, 15, 13, { iron_ore: 1, coal: 1 }, { iron_bar: 1 }],
  bronze_axe: ['Smith bronze axe', 'anvil', SK.SMITHING, 1, 12, { bronze_bar: 1 }, { bronze_axe: 1 }],
  bronze_pickaxe: ['Smith bronze pickaxe', 'anvil', SK.SMITHING, 1, 12, { bronze_bar: 1 }, { bronze_pickaxe: 1 }],
  bronze_sword: ['Smith bronze sword', 'anvil', SK.SMITHING, 4, 25, { bronze_bar: 2 }, { bronze_sword: 1 }],
  iron_axe: ['Smith iron axe', 'anvil', SK.SMITHING, 16, 25, { iron_bar: 1 }, { iron_axe: 1 }],
  iron_pickaxe: ['Smith iron pickaxe', 'anvil', SK.SMITHING, 17, 25, { iron_bar: 1 }, { iron_pickaxe: 1 }],
  iron_sword: ['Smith iron sword', 'anvil', SK.SMITHING, 19, 50, { iron_bar: 2 }, { iron_sword: 1 }],
  cook_fish: ['Cook fish', 'fire', SK.COOKING, 1, 30, { raw_fish: 1 }, { cooked_fish: 1 }],
  cook_chicken: ['Cook chicken', 'fire', SK.COOKING, 1, 30, { raw_chicken: 1 }, { cooked_chicken: 1 }],
};
export const BURN = { cook_fish: 'burnt_fish', cook_chicken: 'burnt_fish' };

// ---------- monsters ----------
// kind: [name, hp, attack, strength, defence, aggressive(0 none,1 always,2 night), xp, drops[[item,n,chance255]], colorHex]
export const MOBS = {
  chicken: ['Chicken', 3, 1, 1, 1, 0, 12, [['raw_chicken', 1, 255], ['feather', 5, 200], ['bones', 1, 255]], 0xf0f0e0],
  mudling: ['Mudling', 8, 4, 4, 3, 1, 32, [['coins', 12, 200], ['bones', 1, 255], ['copper_ore', 1, 60]], 0x6a8a3a],
  wolf: ['Wolf', 14, 8, 8, 6, 2, 56, [['pelt', 1, 200], ['bones', 1, 255]], 0x808088],
};

// Trader stock: item -> buy price (sell price is 40%)
export const SHOP = { tinderbox: 2, hammer: 3, fishing_rod: 10, bronze_axe: 30, bronze_pickaxe: 30, rope: 8, fiber: 2, cooked_fish: 18 };

export const STARTER_KIT = [['bronze_axe', 1], ['bronze_pickaxe', 1], ['tinderbox', 1], ['fishing_rod', 1], ['hammer', 1], ['coins', 150], ['cooked_fish', 3]];

export function findSpawn(seed) {
  const c = WORLD_SIZE >> 1;
  for (let r = 0; r < c; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const x = c + dx, y = c + dy;
        if (tileType(x, y, seed) === T.GRASS && nodeAt(x, y, seed) === NODE.NONE) return [x, y];
      }
  return [c, c];
}
