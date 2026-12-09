// Must produce exactly the same numbers as shared/world.js (checked by tools/check_world_port.py).
#include "world.h"

const uint8_t ww_tile_colors[7][3] = {
  {0x2a, 0x5c, 0xa8}, {0xd8, 0xc4, 0x7a}, {0x5c, 0x9a, 0x3a}, {0x3a, 0x74, 0x2c},
  {0x8a, 0x86, 0x58}, {0x80, 0x7a, 0x74}, {0xee, 0xf0, 0xf4}};
const char *ww_node_names[10] = {"", "Tree", "Oak tree", "Copper rock", "Tin rock", "Iron rock", "Coal rock", "Fishing spot", "Berry bush", "Stone"};
const char *ww_skill_names[13] = {"Attack", "Strength", "Defence", "Hitpoints", "Woodcutting", "Mining", "Fishing",
  "Cooking", "Firemaking", "Smithing", "Crafting", "Construction", "Foraging"};

uint32_t ww_hash(int x, int y, int seed) {
  uint32_t h = (uint32_t)seed * 2654435761u ^ (uint32_t)x * 374761393u ^ (uint32_t)y * 668265263u;
  h = (h ^ (h >> 13)) * 1274126177u;
  h ^= h >> 16;
  return h;
}

static int lattice(int x, int y, int seed) { return ww_hash(x, y, seed) & 255; }

static int vnoise(int x, int y, int shift, int seed) {
  int s = 1 << shift;
  int cx = x >> shift, cy = y >> shift;
  int tx = ((x & (s - 1)) << 8) >> shift;
  int ty = ((y & (s - 1)) << 8) >> shift;
  tx = (tx * tx * (768 - 2 * tx)) >> 16;
  ty = (ty * ty * (768 - 2 * ty)) >> 16;
  int a = lattice(cx, cy, seed), b = lattice(cx + 1, cy, seed);
  int c = lattice(cx, cy + 1, seed), d = lattice(cx + 1, cy + 1, seed);
  int ab = a + (((b - a) * tx) >> 8);
  int cd = c + (((d - c) * tx) >> 8);
  return ab + (((cd - ab) * ty) >> 8);
}

int ww_elevation(int x, int y, int seed) {
  int e = (vnoise(x, y, 6, seed) * 8 + vnoise(x, y, 5, seed + 1) * 4 + vnoise(x, y, 4, seed + 2) * 2 + vnoise(x, y, 3, seed + 3)) / 15;
  int half = WORLD_SIZE >> 1, dx = x - half, dy = y - half;
  int d = (dx * dx + dy * dy) * 256 / (half * half);
  e = e + 30 - ((d * d) >> 8);
  return e < 0 ? 0 : e > 255 ? 255 : e;
}

static int moisture(int x, int y, int seed) { return vnoise(x, y, 5, seed + 101); }

int ww_tile(int x, int y, int seed) {
  if (x < 0 || y < 0 || x >= WORLD_SIZE || y >= WORLD_SIZE) return T_WATER;
  int e = ww_elevation(x, y, seed);
  if (e < WATER_LEVEL) return T_WATER;
  if (e < WATER_LEVEL + 5) return T_SAND;
  if (e > 205) return T_SNOW;
  if (e > 180) return T_MOUNTAIN;
  if (e > 160) return T_HILL;
  return moisture(x, y, seed) > 140 ? T_FOREST : T_GRASS;
}

float ww_corner_h(int x, int y, int seed) {
  int e = ww_elevation(x, y, seed);
  return ((e < WATER_LEVEL ? WATER_LEVEL - 1 : e) - WATER_LEVEL) / 10.0f;
}

int ww_node(int x, int y, int seed) {
  int t = ww_tile(x, y, seed);
  int r = ww_hash(x, y, seed + 7) & 1023;
  int r2 = ww_hash(x, y, seed + 8) & 255;
  if (t == T_FOREST) { if (r < 140) return r2 < 60 ? N_OAK : N_TREE; if (r < 150) return N_BUSH; }
  else if (t == T_GRASS) { if (r < 10) return N_TREE; if (r < 18) return N_BUSH; if (r < 20) return N_STONE; }
  else if (t == T_HILL || t == T_MOUNTAIN) {
    if (r < 70) return r2 < 90 ? N_COPPER : r2 < 170 ? N_TIN : r2 < 220 ? N_IRON : N_COAL;
    if (r < 90) return N_STONE;
  } else if (t == T_WATER && r < 160) {
    if (ww_tile(x + 1, y, seed) != T_WATER || ww_tile(x - 1, y, seed) != T_WATER ||
        ww_tile(x, y + 1, seed) != T_WATER || ww_tile(x, y - 1, seed) != T_WATER) return N_FISH;
  }
  return N_NONE;
}
