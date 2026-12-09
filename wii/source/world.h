// Integer-exact port of shared/world.js terrain + resource placement.
#pragma once
#include <stdint.h>

#define WORLD_SIZE 384
#define WATER_LEVEL 92
#define TICK_MS 600

enum { T_WATER, T_SAND, T_GRASS, T_FOREST, T_HILL, T_MOUNTAIN, T_SNOW };
enum { N_NONE, N_TREE, N_OAK, N_COPPER, N_TIN, N_IRON, N_COAL, N_FISH, N_BUSH, N_STONE };

uint32_t ww_hash(int x, int y, int seed);
int ww_elevation(int x, int y, int seed);
int ww_tile(int x, int y, int seed);
int ww_node(int x, int y, int seed);
float ww_corner_h(int x, int y, int seed);   // world units
extern const uint8_t ww_tile_colors[7][3];
extern const char *ww_node_names[10];
extern const char *ww_skill_names[13];
