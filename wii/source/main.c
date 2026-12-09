// WiiWubble for Nintendo Wii (Homebrew Channel). libogc + GX.
// PS1 look: every vertex is projected on the CPU and snapped to a 320x240 grid (the wobble),
// 16-bit dithered framebuffer, flat-shaded vertex colours, per-vertex fog.
// Controls: Wii Remote pointer (+ Nunchuk), Classic Controller, GameCube controller.
#include <gccore.h>
#include <wiiuse/wpad.h>
#include <fat.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <malloc.h>
#include <ogc/lwp_watchdog.h>
#include "world.h"
#include "models.h"
#include "net.h"
#include "font.h"
#include "audio.h"

#define FIFO_SIZE (256 * 1024)
#define MAX_ENTS 256
#define MAX_ITEMS 64
#define MAX_RCP 40
#define MAX_BLD 20
#define HASH_SIZE 8192
#define CONFIG_PATH "sd:/apps/wiiwubble/config.txt"
#define BANK_PATH "sd:/apps/wiiwubble/bank.bin"

// ------------------------------------------------------------------ state
typedef struct { char id[24]; char name[32]; u32 color; int heal, food; } Item;
typedef struct { char id[24]; char name[40]; char station[12]; int skill, lvl, nin; int in_item[4], in_n[4]; } Recipe;
typedef struct { char id[16]; char name[32]; int lvl, ncost; int c_item[4], c_n[4]; } Build;
typedef struct { int used; char id[12]; int model; int player; int x, y; float fx, fy; u64 t0; char name[20]; char plat[8]; int hp; char anim[8]; int dead; float face, rot, swing; u32 tint; } Ent;
typedef struct { int key; int state; char k[12]; int r, open; } BCell; // state 0 empty 1 used 2 deleted

static Item items[MAX_ITEMS]; static int nitems;
static Recipe rcps[MAX_RCP]; static int nrcps;
static Build blds[MAX_BLD]; static int nblds;
static Ent ents[MAX_ENTS];
static BCell bmap[HASH_SIZE];
static int depl[HASH_SIZE]; // key+1 if depleted, -1 tombstone
static int inv_item[28], inv_n[28];
static int skill_lvl[13], skill_xp[13];
static int hp = 10, hpmax = 10, hunger = 100, stam = 100, running = 0;
static float weight = 0;
static char me[12] = "";
static int seed = 1337, tick0 = 0, day_ticks = 2400;
static u64 tick_at = 0;
static char chatlog[6][64]; static int chatn = 0;
static char status_msg[96] = "Starting...";
static int logged_in = 0;
static char cfg_server[64] = "192.168.1.100", cfg_name[16] = "", cfg_pass[24] = "";
static int cfg_port = 8081;

// camera / view
static float cam_yaw = 0.785f, cam_pitch = 0.95f, cam_dist = 13.f;
static int view_r = 13;
static float focus_x = 192, focus_y = 192, facing = 0;
static int hover_x = -1, hover_y = -1;
static int build_mode = -1, build_rot = 0;
static int menu_open = 0, menu_tab = 0, menu_sel = 0;
static float ptr_x = -1, ptr_y = -1; static int ptr_ok = 0;
static float step_timer = 0;
static int widescreen = 0;

static GXRModeObj *rmode; static void *xfb[2]; static int fb = 0;
static GXTexObj fontTex;

static u64 now_ms(void) { return ticks_to_millisecs(gettime()); }

// ------------------------------------------------------------------ small helpers
static int hkey(int x, int y) { return x * 1024 + y; }
static BCell *bget(int x, int y) {
  int k = hkey(x, y), i = (k * 2654435761u) % HASH_SIZE;
  for (int n = 0; n < HASH_SIZE; n++, i = (i + 1) % HASH_SIZE) { if (bmap[i].state == 0) return NULL; if (bmap[i].state == 1 && bmap[i].key == k) return &bmap[i]; }
  return NULL;
}
static void bset(int x, int y, const char *k, int r, int open) {
  BCell *c = bget(x, y);
  if (!c) { int key = hkey(x, y), i = (key * 2654435761u) % HASH_SIZE; while (bmap[i].state == 1) i = (i + 1) % HASH_SIZE; c = &bmap[i]; c->key = key; c->state = 1; }
  strncpy(c->k, k, 11); c->k[11] = 0; c->r = r; c->open = open;
}
static void bdel(int x, int y) { BCell *c = bget(x, y); if (c) c->state = 2; }
static int is_depl(int x, int y) { int k = hkey(x, y) + 1, i = (k * 2654435761u) % HASH_SIZE; for (int n = 0; n < HASH_SIZE; n++, i = (i + 1) % HASH_SIZE) { if (depl[i] == 0) return 0; if (depl[i] == k) return 1; } return 0; }
static void set_depl(int x, int y, int on) {
  int k = hkey(x, y) + 1, i = (k * 2654435761u) % HASH_SIZE;
  for (int n = 0; n < HASH_SIZE; n++, i = (i + 1) % HASH_SIZE) {
    if (depl[i] == k) { if (!on) depl[i] = -1; return; }
    if (depl[i] == 0) { if (on) depl[i] = k; return; }
  }
}
static int model_idx(const char *name) { for (int i = 0; i < ww_model_count; i++) if (!strcmp(ww_models[i].name, name)) return i; return -1; }
static int item_idx(const char *id) { for (int i = 0; i < nitems; i++) if (!strcmp(items[i].id, id)) return i; return -1; }
static int have(int it) { int n = 0; for (int i = 0; i < 28; i++) if (inv_item[i] == it) n += inv_n[i]; return n; }
static Ent *ent_get(const char *id, int create) {
  Ent *free_e = NULL;
  for (int i = 0; i < MAX_ENTS; i++) { if (ents[i].used && !strcmp(ents[i].id, id)) return &ents[i]; if (!ents[i].used && !free_e) free_e = &ents[i]; }
  if (!create || !free_e) return NULL;
  memset(free_e, 0, sizeof *free_e); free_e->used = 1; strncpy(free_e->id, id, 11); return free_e;
}
static void chat(const char *s) {
  if (chatn == 6) { memmove(chatlog[0], chatlog[1], 5 * 64); chatn = 5; }
  strncpy(chatlog[chatn], s, 63); chatlog[chatn][63] = 0; chatn++;
}
static void sendf(const char *fmt, ...) {
  char b[256]; va_list ap; va_start(ap, fmt); vsnprintf(b, sizeof b, fmt, ap); va_end(ap);
  static const char *map[][2] = { {"EAT ", "eat"}, {"WIELD ", "equip"}, {"UNWIELD ", "equip"}, {"DROP ", "drop"}, {"LIGHT ", "fire"}, {"SHOP ", "coin"}, {"GIVE ", "drop"} };
  for (unsigned i = 0; i < sizeof map / sizeof map[0]; i++) if (!strncmp(b, map[i][0], strlen(map[i][0]))) ww_audio_sfx(map[i][1], 0.8f);
  ww_net_sendline(b);
}
static void ent_pos(Ent *e, float *x, float *y) { float t = (now_ms() - e->t0) / (float)TICK_MS; if (t > 1) t = 1; *x = e->fx + (e->x - e->fx) * t; *y = e->fy + (e->y - e->fy) * t; }
static u32 hexcol(const char *h) { return strtoul(h, NULL, 16); }

// ------------------------------------------------------------------ config file on SD
static void load_config(void) {
  FILE *f = fopen(CONFIG_PATH, "r"); if (!f) return;
  char line[128];
  while (fgets(line, sizeof line, f)) {
    char *v = strchr(line, '='); if (!v) continue; *v++ = 0; v[strcspn(v, "\r\n")] = 0;
    if (!strcmp(line, "server")) strncpy(cfg_server, v, 63);
    else if (!strcmp(line, "port")) cfg_port = atoi(v);
    else if (!strcmp(line, "name")) strncpy(cfg_name, v, 15);
    else if (!strcmp(line, "pass")) strncpy(cfg_pass, v, 23);
  }
  fclose(f);
}
static void save_config(void) {
  FILE *f = fopen(CONFIG_PATH, "w"); if (!f) return;
  fprintf(f, "server=%s\nport=%d\nname=%s\npass=%s\n", cfg_server, cfg_port, cfg_name, cfg_pass); fclose(f);
}

// ------------------------------------------------------------------ protocol
static int split(char *s, char **out, int max) { int n = 0; while (*s && n < max) { while (*s == ' ') s++; if (!*s) break; out[n++] = s; while (*s && *s != ' ') s++; if (*s) *s++ = 0; } return n; }
static void join_rest(char **a, int from, int n, char *dst, int len) { dst[0] = 0; for (int i = from; i < n; i++) { if (i > from) strncat(dst, " ", len - strlen(dst) - 1); strncat(dst, a[i], len - strlen(dst) - 1); } }
static void parse_pairs(char *s, int *it, int *n, int *cnt) { *cnt = 0; char *p = strtok(s, ","); while (p && *cnt < 4) { char *c = strchr(p, ':'); if (c) { *c = 0; it[*cnt] = item_idx(p); n[*cnt] = atoi(c + 1); (*cnt)++; } p = strtok(NULL, ","); } }

// ------------------------------------------------------------------ sound helpers
static u64 sounds_from = 0, last_fight = 0;
static Ent *my_ent(void);
static void sfx_at(const char *name, float vol, int x, int y) { // quieter with distance from me
  Ent *m = my_ent(); if (m) { float d = sqrtf((float)((m->x - x) * (m->x - x) + (m->y - y) * (m->y - y))); if (d > 14) return; vol *= 1 - d / 14; }
  ww_audio_sfx(name, vol);
}
static const char *skill_sound(int s) { switch (s) { case 6: return "splash"; case 7: return "sizzle"; case 8: return "fire"; case 9: return "smith"; case 10: return "craft"; case 12: return "pick"; } return NULL; }

static void on_line(char *line) {
  char *a[40]; char copy[512]; strncpy(copy, line, 511); copy[511] = 0;
  int n = split(copy, a, 40); if (!n) return;
  const char *c = a[0];
  if (!strcmp(c, "WELCOME") && n >= 5) {
    // WELCOME id seed worldSize tick dayTicks traderX traderY
    strncpy(me, a[1], 11); seed = atoi(a[2]); tick0 = atoi(a[4]); if (n >= 6) day_ticks = atoi(a[5]); tick_at = now_ms();
    logged_in = 1; save_config(); ww_audio_sfx("login", 1); sounds_from = now_ms() + 2500; snprintf(status_msg, sizeof status_msg, "Logged in as %s", cfg_name);
    if (n >= 8) { Ent *t = ent_get("trader", 1); t->model = model_idx("player"); t->player = 1; t->x = atoi(a[6]); t->y = atoi(a[7]); t->fx = t->x; t->fy = t->y; strcpy(t->name, "Trader"); t->tint = 0xc0a030; }
  } else if (!strcmp(c, "ERR")) { join_rest(a, 1, n, status_msg, sizeof status_msg); chat(status_msg); ww_audio_sfx("error", 0.7f); }
  else if (!strcmp(c, "ITEM") && n >= 6 && nitems < MAX_ITEMS) { Item *it = &items[nitems++]; strncpy(it->id, a[1], 23); it->color = hexcol(a[2]); it->heal = atoi(a[3]); it->food = atoi(a[4]); join_rest(a, 5, n, it->name, 32); }
  else if (!strcmp(c, "RCP") && n >= 8 && nrcps < MAX_RCP) { Recipe *r = &rcps[nrcps++]; strncpy(r->id, a[1], 23); strncpy(r->station, a[2], 11); r->skill = atoi(a[3]); r->lvl = atoi(a[4]); parse_pairs(a[5], r->in_item, r->in_n, &r->nin); join_rest(a, 7, n, r->name, 40); }
  else if (!strcmp(c, "BLD") && n >= 5 && nblds < MAX_BLD) { Build *b = &blds[nblds++]; strncpy(b->id, a[1], 15); b->lvl = atoi(a[2]); parse_pairs(a[3], b->c_item, b->c_n, &b->ncost); join_rest(a, 4, n, b->name, 32); }
  else if (!strcmp(c, "S") && n >= 4) { int s = atoi(a[1]); if (s >= 0 && s < 13) { int xp = atoi(a[3]); if (now_ms() > sounds_from && xp > skill_xp[s] && skill_sound(s)) ww_audio_sfx(skill_sound(s), 0.8f); skill_lvl[s] = atoi(a[2]); skill_xp[s] = xp; } }
  else if (!strcmp(c, "INV")) { for (int i = 0; i < 28; i++) { inv_item[i] = -1; inv_n[i] = 0; if (i + 1 < n && a[i + 1][0] != '-') { char *col = strchr(a[i + 1], ':'); if (col) { *col = 0; inv_item[i] = item_idx(a[i + 1]); inv_n[i] = atoi(col + 1); } } } }
  else if (!strcmp(c, "V") && n >= 7) { if (hp > 0 && atoi(a[1]) <= 0) ww_audio_sfx("death", 1); hp = atoi(a[1]); hpmax = atoi(a[2]); hunger = atoi(a[3]); stam = atoi(a[4]); weight = atof(a[5]); running = atoi(a[6]); }
  else if ((!strcmp(c, "P") && n >= 8) || (!strcmp(c, "M") && n >= 7)) {
    int isP = c[0] == 'P';
    Ent *e = ent_get(a[1], 1); if (!e) return;
    int x = atoi(a[isP ? 2 : 3]), y = atoi(a[isP ? 3 : 4]);
    if (!e->model && !e->t0) { e->fx = x; e->fy = y; e->x = x; e->y = y; e->t0 = now_ms(); }
    if (e->x != x || e->y != y) { float px, py; ent_pos(e, &px, &py); e->fx = px; e->fy = py; e->x = x; e->y = y; e->t0 = now_ms(); }
    if (isP) {
      e->player = 1; e->model = model_idx("player"); strncpy(e->name, a[4], 19); strncpy(e->plat, a[5], 7); e->hp = atoi(a[6]); strncpy(e->anim, a[7], 7);
      e->tint = !strcmp(e->plat, "wii") ? 0xe8e8f0 : !strcmp(e->plat, "vr") || !strcmp(e->plat, "quest") ? 0x9a4ad0 : !strcmp(e->plat, "phone") ? 0xe08a2a : 0x3a9a4a;
    } else { int dead = atoi(a[6]); if (!e->dead && dead && e->model) sfx_at("mobdie", 0.8f, x, y); e->player = 0; e->model = model_idx(a[2]); strncpy(e->name, a[2], 19); e->hp = atoi(a[5]); e->dead = dead; }
  }
  else if (!strcmp(c, "PL") && n >= 2) { Ent *e = ent_get(a[1], 0); if (e) e->used = 0; }
  else if (!strcmp(c, "B") && n >= 7) { int x = atoi(a[1]), y = atoi(a[2]), op = atoi(a[6]); if (now_ms() > sounds_from) { BCell *o = bget(x, y); if (!o) sfx_at("build", 0.9f, x, y); else if (o->open != op) sfx_at("door", 0.9f, x, y); } bset(x, y, a[3], atoi(a[4]), op); }
  else if (!strcmp(c, "BR") && n >= 3) { sfx_at("demolish", 0.9f, atoi(a[1]), atoi(a[2])); bdel(atoi(a[1]), atoi(a[2])); }
  else if (!strcmp(c, "R") && n >= 4) set_depl(atoi(a[1]), atoi(a[2]), a[3][0] == '0');
  else if (!strcmp(c, "T") && n >= 2) { tick0 = atoi(a[1]); tick_at = now_ms(); }
  else if (!strcmp(c, "MSG")) { char t[96]; join_rest(a, 1, n, t, sizeof t); chat(t); }
  else if (!strcmp(c, "CHAT") && n >= 2) { char t[96], body[80]; join_rest(a, 2, n, body, sizeof body); if (!strcmp(a[1], "*")) snprintf(t, sizeof t, "%s", body); else { snprintf(t, sizeof t, "%s: %s", a[1], body); ww_audio_sfx("chat", 0.6f); } chat(t); }
  else if (!strcmp(c, "OPEN")) { menu_open = 1; menu_tab = (n >= 2 && !strcmp(a[1], "shop")) ? 0 : 1; menu_sel = 0; }
  else if (!strcmp(c, "HURT")) { WPAD_Rumble(0, 1); ww_audio_sfx("hurt", 1); last_fight = now_ms(); }
  else if ((!strcmp(c, "HIT") || !strcmp(c, "HITP")) && n >= 3) {
    Ent *e = ent_get(a[1], 0); Ent *m = my_ent();
    if (e && e != m) sfx_at(atoi(a[2]) ? "hit" : "miss", 0.8f, e->x, e->y);
    if (c[3] == 0 && m && !strcmp(m->anim, "attack")) last_fight = now_ms();
  }
  else if (!strcmp(c, "FX") && n >= 3 && !strcmp(a[1], "lvl")) { Ent *e = ent_get(a[2], 0); if (!strcmp(a[2], me)) ww_audio_sfx("levelup", 1); else if (e) sfx_at("levelup", 0.5f, e->x, e->y); }
}

// ------------------------------------------------------------------ CPU projection (the wobble)
typedef struct { float x, y, z; } V3;
static float view[3][4]; // world -> camera
static float cam_f, cam_aspect;
static float fog_near = 14, fog_far = 24;
static float light = 1, amb = 0.5f; static u8 sky[3] = {158, 196, 232};

static void setup_camera(void) {
  float cy = cosf(cam_yaw), sy = sinf(cam_yaw), cp = cosf(cam_pitch), sp = sinf(cam_pitch);
  V3 eye = { focus_x + sy * cp * cam_dist, sp * cam_dist + 1.0f, focus_y + cy * cp * cam_dist };
  float fh = ww_corner_h((int)focus_x, (int)focus_y, seed);
  eye.y += fh;
  V3 at = { focus_x, fh + 1.0f, focus_y };
  V3 zf = { eye.x - at.x, eye.y - at.y, eye.z - at.z }; float l = sqrtf(zf.x * zf.x + zf.y * zf.y + zf.z * zf.z); zf.x /= l; zf.y /= l; zf.z /= l;
  V3 xr = { zf.z, 0, -zf.x }; l = sqrtf(xr.x * xr.x + xr.z * xr.z); xr.x /= l; xr.z /= l;
  V3 yu = { zf.y * xr.z - zf.z * xr.y, zf.z * xr.x - zf.x * xr.z, zf.x * xr.y - zf.y * xr.x };
  float m[3][3] = {{xr.x, xr.y, xr.z}, {yu.x, yu.y, yu.z}, {zf.x, zf.y, zf.z}};
  for (int r = 0; r < 3; r++) { view[r][0] = m[r][0]; view[r][1] = m[r][1]; view[r][2] = m[r][2]; view[r][3] = -(m[r][0] * eye.x + m[r][1] * eye.y + m[r][2] * eye.z); }
  cam_f = 1.0f / tanf(50.f * M_PI / 360.f); cam_aspect = widescreen ? 16.f / 9.f : 4.f / 3.f;
  fog_near = view_r * 0.6f + cam_dist * 0.5f; fog_far = view_r + cam_dist * 0.9f;
}
// returns 0 if behind the camera. sx, sy snapped to the 320x240 grid.
static int project(float x, float y, float z, float *sx, float *sy, float *depth) {
  float cx = view[0][0] * x + view[0][1] * y + view[0][2] * z + view[0][3];
  float cy = view[1][0] * x + view[1][1] * y + view[1][2] * z + view[1][3];
  float cz = view[2][0] * x + view[2][1] * y + view[2][2] * z + view[2][3];
  if (cz > -0.2f) return 0;
  float iz = -1.0f / cz;
  *sx = floorf((320.f + cx * iz * cam_f / cam_aspect * 320.f) * 0.5f) * 2.f;
  *sy = floorf((240.f - cy * iz * cam_f * 240.f) * 0.5f) * 2.f;
  *depth = -cz; return 1;
}
static void shade(u8 *rgb, float nx, float ny, float nz, float depth, u8 *out) {
  float d = nx * 0.37f + ny * 0.86f + nz * 0.28f; if (d < 0) d = 0;
  float k = amb + light * d;
  float f = (depth - fog_near) / (fog_far - fog_near); if (f < 0) f = 0; if (f > 1) f = 1;
  for (int i = 0; i < 3; i++) { float v = rgb[i] * k; if (v > 255) v = 255; out[i] = (u8)(v + (sky[i] - v) * f); }
}
typedef struct { float x, y, z; u8 r, g, b, a; } SV;
#define VBUF 60000
static SV vbuf[VBUF]; static int vn;
static int emit_tri(float *p, u8 *rgb) {
  // p: 3 world-space points (9 floats)
  float sx[3], sy[3], dz[3];
  if (vn + 3 > VBUF) return 0;
  for (int i = 0; i < 3; i++) if (!project(p[i * 3], p[i * 3 + 1], p[i * 3 + 2], &sx[i], &sy[i], &dz[i])) return 0;
  float ux = p[3] - p[0], uy = p[4] - p[1], uz = p[5] - p[2], vx = p[6] - p[0], vy = p[7] - p[1], vz = p[8] - p[2];
  float nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = sqrtf(nx * nx + ny * ny + nz * nz);
  if (l < 1e-9f) return 0; nx /= l; ny /= l; nz /= l;
  if (ny < -0.2f && nx * nx + nz * nz < 0.5f) { nx = -nx; ny = -ny; nz = -nz; }
  u8 c[3]; shade(rgb, fabsf(nx), fabsf(ny), fabsf(nz), (dz[0] + dz[1] + dz[2]) / 3, c);
  for (int i = 0; i < 3; i++) vbuf[vn++] = (SV){ sx[i], sy[i], -dz[i], c[0], c[1], c[2], 255 };
  return 1;
}

// ------------------------------------------------------------------ drawing the world
static void begin_tris(void) { vn = 0; }
static void end_tris(void) {
  GX_SetTevOp(GX_TEVSTAGE0, GX_PASSCLR); GX_SetNumTexGens(0); GX_SetVtxDesc(GX_VA_TEX0, GX_NONE);
  for (int start = 0; start < vn; start += 60000) {
    int cnt = vn - start; if (cnt > 60000) cnt = 60000;
    GX_Begin(GX_TRIANGLES, GX_VTXFMT0, cnt);
    for (int i = start; i < start + cnt; i++) { GX_Position3f32(vbuf[i].x, vbuf[i].y, vbuf[i].z); GX_Color4u8(vbuf[i].r, vbuf[i].g, vbuf[i].b, 255); }
    GX_End();
  }
}
static void tri(float *p, u8 *rgb) { emit_tri(p, rgb); }

static void draw_model(int mi, float x, float y, float z, float rot, float scale, u32 tint, Ent *anim) {
  if (mi < 0) return;
  const WWModel *m = &ww_models[mi];
  float cr = cosf(rot), sr = sinf(rot);
  for (int pi = 0; pi < m->nparts; pi++) {
    const WWPart *p = &m->parts[pi];
    float ax = 0; // limb swing around the part pivot (X axis)
    if (anim) {
      float s = sinf(anim->swing);
      int act = !strcmp(anim->anim, "chop") || !strcmp(anim->anim, "mine") || !strcmp(anim->anim, "attack") || !strcmp(anim->anim, "smith") || !strcmp(anim->anim, "build");
      int moving = (anim->x != anim->fx || anim->y != anim->fy) && now_ms() - anim->t0 < TICK_MS;
      float A = moving ? 0.7f : 0;
      if (!strcmp(p->name, "arm_r")) ax = act ? -1.2f + s * 1.1f : s * A;
      else if (!strcmp(p->name, "arm_l")) ax = -s * A;
      else if (!strcmp(p->name, "leg_l")) ax = -s * A;
      else if (!strcmp(p->name, "leg_r")) ax = s * A;
    }
    float ca = cosf(ax), sa = sinf(ax);
    int is_body = tint && !strcmp(p->name, "body");
    for (int v = 0; v + 2 < p->count; v += 3) {
      float pts[9]; u8 rgb[3];
      for (int k = 0; k < 3; k++) {
        const WWVert *w = &p->v[v + k];
        float lx = w->x, ly = w->y * ca - w->z * sa, lz = w->y * sa + w->z * ca; // rotate about X at pivot
        lx += p->pivot[0]; ly += p->pivot[1]; lz += p->pivot[2];
        lx *= scale; ly *= scale; lz *= scale;
        pts[k * 3] = x + lx * cr + lz * sr; pts[k * 3 + 1] = y + ly; pts[k * 3 + 2] = z - lx * sr + lz * cr;
      }
      const WWVert *w = &p->v[v];
      if (is_body) { rgb[0] = tint >> 16; rgb[1] = tint >> 8; rgb[2] = tint; } else { rgb[0] = w->r; rgb[1] = w->g; rgb[2] = w->b; }
      tri(pts, rgb);
    }
  }
}

static float tile_h(int x, int y) { return (ww_corner_h(x, y, seed) + ww_corner_h(x + 1, y, seed) + ww_corner_h(x, y + 1, seed) + ww_corner_h(x + 1, y + 1, seed)) / 4; }

// cached window of terrain around the focus
#define WMAX 41
static int win_x0 = -999, win_y0 = -999, win_n = 0;
static float win_h[WMAX + 1][WMAX + 1];
static u8 win_t[WMAX][WMAX], win_node[WMAX][WMAX];
static void refresh_window(void) {
  int n = view_r * 2 + 1; if (n > WMAX) n = WMAX;
  int x0 = (int)focus_x - n / 2, y0 = (int)focus_y - n / 2;
  if (x0 == win_x0 && y0 == win_y0 && n == win_n) return;
  win_x0 = x0; win_y0 = y0; win_n = n;
  for (int j = 0; j <= n; j++) for (int i = 0; i <= n; i++) win_h[j][i] = ww_corner_h(x0 + i, y0 + j, seed);
  for (int j = 0; j < n; j++) for (int i = 0; i < n; i++) { win_t[j][i] = ww_tile(x0 + i, y0 + j, seed); win_node[j][i] = ww_node(x0 + i, y0 + j, seed); }
}

static const char *node_model(int n, int dep) {
  switch (n) {
    case N_TREE: return dep ? "stump" : "tree"; case N_OAK: return dep ? "stump" : "oak";
    case N_COPPER: return dep ? "rock_empty" : "rock_copper"; case N_TIN: return dep ? "rock_empty" : "rock_tin";
    case N_IRON: return dep ? "rock_empty" : "rock_iron"; case N_COAL: return dep ? "rock_empty" : "rock_coal";
    case N_STONE: return dep ? "rock_empty" : "rock_stone"; case N_BUSH: return dep ? "bush_empty" : "bush";
    case N_FISH: return dep ? NULL : "fish_spot";
  }
  return NULL;
}

static void draw_world(float t) {
  refresh_window();
  int n = win_n; float r2 = (view_r + 0.5f) * (view_r + 0.5f);
  begin_tris();
  for (int j = 0; j < n; j++) for (int i = 0; i < n; i++) {
    int x = win_x0 + i, y = win_y0 + j;
    float dx = x + 0.5f - focus_x, dy = y + 0.5f - focus_y; if (dx * dx + dy * dy > r2) continue;
    u8 tt = win_t[j][i]; const u8 *base = ww_tile_colors[tt];
    int jit = (int)(ww_hash(x, y, 5) & 15) - 8; u8 c[3];
    for (int k = 0; k < 3; k++) { int v = base[k] + jit; c[k] = v < 0 ? 0 : v > 255 ? 255 : v; }
    float h00 = win_h[j][i], h10 = win_h[j][i + 1], h01 = win_h[j + 1][i], h11 = win_h[j + 1][i + 1];
    if (tt == T_WATER) { float w = sinf(t * 1.7f + x * 1.3f + y * 0.9f) * 0.06f; h00 += w; h10 += w; h01 += w; h11 += w; }
    float a[9] = { (float)x, h00, (float)y, (float)x, h01, (float)y + 1, (float)x + 1, h11, (float)y + 1 };
    float b[9] = { (float)x, h00, (float)y, (float)x + 1, h11, (float)y + 1, (float)x + 1, h10, (float)y };
    tri(a, c); tri(b, c);
    // resource node
    int nd = win_node[j][i];
    if (nd) { const char *mn = node_model(nd, is_depl(x, y)); if (mn) { u32 hh = ww_hash(x, y, 99); draw_model(model_idx(mn), x + 0.5f, nd == N_FISH ? -0.05f : tile_h(x, y), y + 0.5f, (hh & 3) * M_PI / 2 + ((hh >> 4) & 15) / 40.f, 0.85f + ((hh >> 8) & 31) / 100.f, 0, NULL); } }
    // building
    BCell *b2 = bget(x, y);
    if (b2) { draw_model(model_idx(b2->k), x + 0.5f, tile_h(x, y), y + 0.5f, b2->r * M_PI / 2 + (!strcmp(b2->k, "door") && b2->open ? M_PI / 2 : 0), 1, 0, NULL); }
  }
  // entities
  for (int i = 0; i < MAX_ENTS; i++) {
    Ent *e = &ents[i]; if (!e->used || e->dead) continue;
    float px, py; ent_pos(e, &px, &py);
    float dx = px + 0.5f - focus_x, dy = py + 0.5f - focus_y; if (dx * dx + dy * dy > r2) continue;
    if (e->x != (int)e->fx || e->y != (int)e->fy) e->face = atan2f(e->x - e->fx, e->y - e->fy);
    float d = e->face - e->rot; while (d > M_PI) d -= 2 * M_PI; while (d < -M_PI) d += 2 * M_PI; e->rot += d * 0.2f;
    { int cyc = (int)(e->swing / (2 * M_PI)); e->swing += 0.15f;
      if ((int)(e->swing / (2 * M_PI)) != cyc && e->player && e->x == (int)e->fx && e->y == (int)e->fy) {
        const char *sw = !strcmp(e->anim, "chop") ? "chop" : !strcmp(e->anim, "mine") ? "mine" : !strcmp(e->anim, "smith") ? "smith" : !strcmp(e->anim, "build") ? "build" : !strcmp(e->anim, "attack") ? "swing" : NULL;
        if (sw) sfx_at(sw, !strcmp(e->id, me) ? 0.7f : 0.5f, e->x, e->y);
      } }
    draw_model(e->model, px + 0.5f, tile_h((int)(px + 0.5f), (int)(py + 0.5f)), py + 0.5f, e->rot, 1, e->player ? e->tint : 0, e->player ? e : NULL);
  }
  // hover cursor / build ghost
  if (hover_x >= 0) {
    float hh = tile_h(hover_x, hover_y);
    if (build_mode >= 0) draw_model(model_idx(blds[build_mode].id), hover_x + 0.5f, hh, hover_y + 0.5f, build_rot * M_PI / 2, 1, 0, NULL);
    draw_model(model_idx("cursor"), hover_x + 0.5f, hh + 1.3f + sinf(t * 5) * 0.08f, hover_y + 0.5f, t * 3, 1, 0, NULL);
  }
  end_tris();
}

// ------------------------------------------------------------------ 2D: rectangles and text
static void ortho2d_begin_color(void) { GX_SetTevOp(GX_TEVSTAGE0, GX_PASSCLR); GX_SetNumTexGens(0); GX_SetVtxDesc(GX_VA_TEX0, GX_NONE); GX_SetZMode(GX_FALSE, GX_ALWAYS, GX_FALSE); }
static void rect(float x, float y, float w, float h, u32 rgb, u8 alpha) {
  ortho2d_begin_color();
  GX_Begin(GX_QUADS, GX_VTXFMT0, 4);
  GX_Position3f32(x, y, -1); GX_Color4u8(rgb >> 16, rgb >> 8, rgb, alpha);
  GX_Position3f32(x + w, y, -1); GX_Color4u8(rgb >> 16, rgb >> 8, rgb, alpha);
  GX_Position3f32(x + w, y + h, -1); GX_Color4u8(rgb >> 16, rgb >> 8, rgb, alpha);
  GX_Position3f32(x, y + h, -1); GX_Color4u8(rgb >> 16, rgb >> 8, rgb, alpha);
  GX_End();
}
static void text(float x, float y, const char *s, u32 rgb) {
  int len = strlen(s); if (!len) return;
  GX_SetTevOp(GX_TEVSTAGE0, GX_MODULATE); GX_SetNumTexGens(1); GX_SetVtxDesc(GX_VA_TEX0, GX_DIRECT);
  GX_SetTexCoordGen(GX_TEXCOORD0, GX_TG_MTX2x4, GX_TG_TEX0, GX_IDENTITY);
  GX_SetTevOrder(GX_TEVSTAGE0, GX_TEXCOORD0, GX_TEXMAP0, GX_COLOR0A0);
  GX_LoadTexObj(&fontTex, GX_TEXMAP0);
  GX_SetZMode(GX_FALSE, GX_ALWAYS, GX_FALSE);
  for (int pass = 0; pass < 2; pass++) { // shadow then text
    u32 c = pass ? rgb : 0; float o = pass ? 0 : 1;
    GX_Begin(GX_QUADS, GX_VTXFMT1, len * 4);
    for (int i = 0; i < len; i++) {
      int ch = (unsigned char)s[i]; if (ch < 32 || ch > 126) ch = '?'; ch -= 32;
      float u0 = (ch % 16) * 8 / 128.f, v0 = (ch / 16) * 10 / 64.f, u1 = u0 + 8 / 128.f, v1 = v0 + 10 / 64.f;
      float X = x + i * 8 + o, Y = y + o;
      GX_Position3f32(X, Y, -1); GX_Color4u8(c >> 16, c >> 8, c, 255); GX_TexCoord2f32(u0, v0);
      GX_Position3f32(X + 8, Y, -1); GX_Color4u8(c >> 16, c >> 8, c, 255); GX_TexCoord2f32(u1, v0);
      GX_Position3f32(X + 8, Y + 10, -1); GX_Color4u8(c >> 16, c >> 8, c, 255); GX_TexCoord2f32(u1, v1);
      GX_Position3f32(X, Y + 10, -1); GX_Color4u8(c >> 16, c >> 8, c, 255); GX_TexCoord2f32(u0, v1);
    }
    GX_End();
  }
}
static void make_font(void) {
  static u8 tex[128 * 64] __attribute__((aligned(32)));
  memset(tex, 0, sizeof tex);
  for (int ch = 0; ch < 95; ch++) for (int y = 0; y < 10; y++) for (int x = 0; x < 8; x++) {
    if (!(ww_font[ch][y] & (0x80 >> x))) continue;
    int px = (ch % 16) * 8 + x, py = (ch / 16) * 10 + y;
    int off = ((py / 4) * (128 / 8) + (px / 8)) * 32 + (py % 4) * 8 + (px % 8); // I8 tiling: 8x4 blocks
    tex[off] = 255;
  }
  DCFlushRange(tex, sizeof tex);
  GX_InitTexObj(&fontTex, tex, 128, 64, GX_TF_I8, GX_CLAMP, GX_CLAMP, GX_FALSE);
  GX_InitTexObjLOD(&fontTex, GX_NEAR, GX_NEAR, 0, 0, 0, GX_FALSE, GX_FALSE, GX_ANISO_1);
}

// ------------------------------------------------------------------ describe / act
static Ent *ent_at(int x, int y) { for (int i = 0; i < MAX_ENTS; i++) if (ents[i].used && !ents[i].dead && ents[i].x == x && ents[i].y == y && strcmp(ents[i].id, me)) return &ents[i]; return NULL; }
static void describe(int x, int y, char *out, int len) {
  if (build_mode >= 0) { snprintf(out, len, "Build %s", blds[build_mode].name); return; }
  Ent *e = ent_at(x, y);
  if (e) { if (!strcmp(e->id, "trader")) snprintf(out, len, "Trade with Trader"); else if (e->player) snprintf(out, len, "%s (%s)", e->name, e->plat); else snprintf(out, len, "Attack %s", e->name); return; }
  BCell *b = bget(x, y); if (b) { snprintf(out, len, "Use %s", b->k); return; }
  int nd = ww_node(x, y, seed);
  if (nd && !is_depl(x, y)) { snprintf(out, len, "%s %s", nd == N_TREE || nd == N_OAK ? "Chop down" : nd == N_FISH ? "Fish at" : nd == N_BUSH ? "Pick" : "Mine", ww_node_names[nd]); return; }
  snprintf(out, len, "Walk here");
}
static void act(int x, int y) {
  if (build_mode >= 0) sendf("BUILD %s %d %d %d", blds[build_mode].id, x, y, build_rot);
  else sendf("ACT %d %d", x, y);
}
static Ent *my_ent(void) { return me[0] ? ent_get(me, 0) : NULL; }
static int smart_target(int *tx, int *ty) {
  Ent *m = my_ent(); if (!m) return 0;
  float best = 1e9, fx = sinf(facing), fy = cosf(facing); int found = 0;
  for (int dy = -4; dy <= 4; dy++) for (int dx = -4; dx <= 4; dx++) {
    int x = m->x + dx, y = m->y + dy; float d = sqrtf(dx * dx + dy * dy); if (d < 0.5f || d > 4.5f) continue;
    Ent *e = ent_at(x, y);
    int useful = (e && !e->player) || (e && !strcmp(e->id, "trader")) || bget(x, y) || (ww_node(x, y, seed) && !is_depl(x, y));
    if (!useful) continue;
    float s = d - (dx * fx + dy * fy) / d * 1.2f;
    if (s < best) { best = s; *tx = x; *ty = y; found = 1; }
  }
  return found;
}
static void pick_pointer(void) {
  float best = 30 * 30; hover_x = -1;
  for (int j = 0; j < win_n; j++) for (int i = 0; i < win_n; i++) {
    int x = win_x0 + i, y = win_y0 + j; float sx, sy, d; float h = tile_h(x, y);
    int tall = (ww_node(x, y, seed) && !is_depl(x, y)) || bget(x, y) || ent_at(x, y);
    for (int k = 0; k < (tall ? 2 : 1); k++) {
      if (!project(x + 0.5f, h + k * 0.9f, y + 0.5f, &sx, &sy, &d)) continue;
      float dd = (sx - ptr_x) * (sx - ptr_x) + (sy - ptr_y) * (sy - ptr_y) - (tall ? 60 : 0);
      if (dd < best) { best = dd; hover_x = x; hover_y = y; }
    }
  }
}
static void step(float sx, float sy, float dt) {
  step_timer -= dt;
  if (sqrtf(sx * sx + sy * sy) < 0.4f) return;
  float wx = sx * cosf(cam_yaw) + sy * sinf(cam_yaw), wy = -sx * sinf(cam_yaw) + sy * cosf(cam_yaw);
  int oct = (int)roundf(atan2f(wy, wx) / (M_PI / 4));
  int dx = (int)roundf(cosf(oct * M_PI / 4)), dy = (int)roundf(sinf(oct * M_PI / 4));
  facing = atan2f(dx, dy);
  if (step_timer <= 0) { sendf("STEP %d %d", dx, dy); step_timer = running ? 0.3f : 0.55f; }
}

// ------------------------------------------------------------------ menu
static const char *TABS[] = {"Pack", "Craft", "Build", "Skills", "Chat"};
static const char *PHRASES[] = {"Hi!", "Want to trade?", "Help, I'm being attacked!", "Nice build!", "Follow me", "Thanks!", "Good game", "Bye!"};
typedef struct { float x, y, w, h; int kind, arg; } Btn;
static Btn btns[64]; static int nbtns;
static void menu_activate(Btn *b) {
  if (b->kind == 0) { menu_tab = b->arg; menu_sel = 0; }
  else if (b->kind == 1) { // inventory slot
    int it = inv_item[b->arg]; if (it < 0) return;
    if (items[it].heal || items[it].food) sendf("EAT %d", b->arg);
    else if (strstr(items[it].id, "logs")) sendf("LIGHT %d", b->arg);
    else sendf("WIELD %d", b->arg);
  }
  else if (b->kind == 2) sendf("CRAFT %s 28", rcps[b->arg].id);
  else if (b->kind == 3) { build_mode = b->arg == build_mode ? -1 : b->arg; menu_open = 0; }
  else if (b->kind == 4) sendf("CHAT %s", PHRASES[b->arg]);
  else if (b->kind == 5) sendf("RUN %d", running ? 0 : 1);
}
static void draw_menu(void) {
  float X = widescreen ? 400 : 380, Y = 70, W = 240, H = 370;
  rect(X, Y, W, H, 0x1b1430, 230); rect(X, Y, W, 3, 0x8a72c0, 255);
  nbtns = 0;
  for (int i = 0; i < 5; i++) btns[nbtns++] = (Btn){ X + 4 + i * 47, Y + 6, 45, 18, 0, i };
  float ly = Y + 30;
  if (menu_tab == 0) {
    for (int i = 0; i < 28; i++) btns[nbtns++] = (Btn){ X + 8 + (i % 4) * 57, ly + (i / 4) * 44, 53, 40, 1, i };
  } else if (menu_tab == 1) {
    for (int i = 0; i < nrcps && nbtns < 60; i++) { int ok = 1; for (int k = 0; k < rcps[i].nin; k++) if (rcps[i].in_item[k] < 0 || have(rcps[i].in_item[k]) < rcps[i].in_n[k]) ok = 0; if (ok) btns[nbtns++] = (Btn){ X + 8, ly + (nbtns - 5) * 22, W - 16, 20, 2, i }; }
  } else if (menu_tab == 2) {
    for (int i = 0; i < nblds && nbtns < 60; i++) btns[nbtns++] = (Btn){ X + 8, ly + i * 22, W - 16, 20, 3, i };
  } else if (menu_tab == 4) {
    for (int i = 0; i < 8; i++) btns[nbtns++] = (Btn){ X + 8, ly + i * 24, W - 16, 22, 4, i };
    btns[nbtns++] = (Btn){ X + 8, ly + 8 * 24 + 8, W - 16, 22, 5, 0 };
  }
  if (menu_sel >= nbtns) menu_sel = nbtns - 1;
  for (int i = 0; i < nbtns; i++) {
    Btn *b = &btns[i]; int sel = i == menu_sel, on = (b->kind == 0 && b->arg == menu_tab) || (b->kind == 3 && b->arg == build_mode);
    rect(b->x, b->y, b->w, b->h, sel ? 0xffd84a : on ? 0x6a4aa0 : 0x3a2a5a, 255);
    if (sel) rect(b->x + 2, b->y + 2, b->w - 4, b->h - 4, on ? 0x6a4aa0 : 0x3a2a5a, 255);
    char t[48] = "";
    if (b->kind == 0) { text(b->x + 2, b->y + 4, TABS[b->arg], 0xffffff); continue; }
    if (b->kind == 1) { int it = inv_item[b->arg]; if (it >= 0) { rect(b->x + 4, b->y + 4, 18, 18, items[it].color, 255); if (inv_n[b->arg] > 1) { snprintf(t, sizeof t, "%d", inv_n[b->arg]); text(b->x + 24, b->y + 6, t, 0xffd84a); } char nm[8]; strncpy(nm, items[it].name, 6); nm[6] = 0; text(b->x + 2, b->y + 28, nm, 0xf4ecd0); } continue; }
    if (b->kind == 2) snprintf(t, sizeof t, "%.28s", rcps[b->arg].name);
    if (b->kind == 3) snprintf(t, sizeof t, "%.20s (Con %d)", blds[b->arg].name, blds[b->arg].lvl);
    if (b->kind == 4) snprintf(t, sizeof t, "%.28s", PHRASES[b->arg]);
    if (b->kind == 5) snprintf(t, sizeof t, running ? "Running (press to walk)" : "Walking (press to run)");
    text(b->x + 4, b->y + 5, t, 0xffffff);
  }
  if (menu_tab == 3) for (int i = 0; i < 13; i++) { char t[40]; snprintf(t, sizeof t, "%-13s %2d", ww_skill_names[i], skill_lvl[i]); text(X + 12, ly + i * 20, t, 0xf4ecd0); }
  if (menu_tab == 1 && nbtns == 5) text(X + 12, ly, "Nothing to make yet.", 0xb9a8e0);
}

// ------------------------------------------------------------------ HUD
static void bar(float x, float y, float v, float max, u32 col, const char *label) {
  rect(x, y, 160, 14, 0x200000, 220); float w = max > 0 ? 160 * v / max : 0; if (w < 0) w = 0; if (w > 160) w = 160;
  rect(x, y, w, 14, col, 255); char t[32]; snprintf(t, sizeof t, "%s %d/%d", label, (int)v, (int)max); text(x + 4, y + 2, t, 0xffffff);
}
static void draw_hud(void) {
  float L = widescreen ? 40 : 24;
  bar(L, 20, hp, hpmax, 0xc02828, "HP"); bar(L, 38, hunger, 100, 0xc88a28, "Food"); bar(L, 56, stam, 100, 0x2aa048, "Stam");
  char t[96];
  float tday = fmodf((tick0 + (now_ms() - tick_at) / (float)TICK_MS) / day_ticks, 1.0f);
  snprintf(t, sizeof t, "%02d:%02d %s  %.1fkg", (int)(tday * 24), (int)(fmodf(tday * 24, 1) * 60), running ? "RUN" : "walk", weight); text(L, 74, t, 0xf4ecd0);
  if (hover_x >= 0) { describe(hover_x, hover_y, t, sizeof t); text(320 - strlen(t) * 4, 20, t, 0xffd84a); }
  for (int i = 0; i < chatn; i++) text(L, 380 + i * 12, chatlog[i], i == chatn - 1 ? 0xa0f0ff : 0xf4ecd0);
  if (build_mode >= 0) text(320 - 15 * 8, 36, "BUILD MODE - B to stop", 0x7ae0ff);
  if (!logged_in) text(L, 100, status_msg, 0xff8080);
  if (menu_open) draw_menu();
  else text(widescreen ? 470 : 440, 460, "1/Y: menu  -/+: zoom", 0xb9a8e0);
  if (ptr_ok) { rect(ptr_x - 3, ptr_y - 3, 7, 7, 0x000000, 255); rect(ptr_x - 2, ptr_y - 2, 5, 5, 0xffd84a, 255); }
}

// ------------------------------------------------------------------ input
static float js(const joystick_t *j, int axis) { // -1..1, screen convention (down = +y)
  if (j->mag < 0.15f) return 0; float a = j->ang * M_PI / 180.f; return axis ? -cosf(a) * j->mag : sinf(a) * j->mag;
}
static void input(float dt) {
  WPAD_ScanPads(); PAD_ScanPads();
  u32 d = WPAD_ButtonsDown(0), h = WPAD_ButtonsHeld(0);
  u16 gd = PAD_ButtonsDown(0), gh = PAD_ButtonsHeld(0);
  WPADData *wd = WPAD_Data(0);
  if ((d & WPAD_BUTTON_HOME) || (d & WPAD_CLASSIC_BUTTON_HOME)) { WPAD_Shutdown(); exit(0); }
  WPAD_Rumble(0, 0);
  // pointer
  ptr_ok = wd && wd->ir.valid;
  if (ptr_ok) { ptr_x = wd->ir.x; ptr_y = wd->ir.y; }
  // sticks: nunchuk / classic left / gamecube main
  float sx = 0, sy = 0, rx = 0, ry = 0, zoom = 0;
  if (wd && wd->exp.type == WPAD_EXP_NUNCHUK) { sx = js(&wd->exp.nunchuk.js, 0); sy = js(&wd->exp.nunchuk.js, 1); if (d & WPAD_NUNCHUK_BUTTON_C) sendf("RUN %d", running ? 0 : 1); }
  if (wd && wd->exp.type == WPAD_EXP_CLASSIC) { sx = js(&wd->exp.classic.ljs, 0); sy = js(&wd->exp.classic.ljs, 1); rx = js(&wd->exp.classic.rjs, 0); ry = js(&wd->exp.classic.rjs, 1);
    if (h & WPAD_CLASSIC_BUTTON_FULL_L) zoom += 1; if (h & WPAD_CLASSIC_BUTTON_FULL_R) zoom -= 1; }
  int gsx = PAD_StickX(0), gsy = PAD_StickY(0), gcx = PAD_SubStickX(0), gcy = PAD_SubStickY(0);
  if (abs(gsx) > 18 || abs(gsy) > 18) { sx = gsx / 90.f; sy = -gsy / 90.f; }
  if (abs(gcx) > 18 || abs(gcy) > 18) { rx = gcx / 90.f; ry = -gcy / 90.f; }
  if (PAD_TriggerL(0) > 60) zoom += 1; if (PAD_TriggerR(0) > 60) zoom -= 1;
  if (h & WPAD_BUTTON_MINUS) zoom += 1; if (h & WPAD_BUTTON_PLUS) zoom -= 1;
  cam_dist *= 1 + zoom * dt * 1.2f; if (cam_dist < 5) cam_dist = 5; if (cam_dist > 26) cam_dist = 26;
  view_r = 10 + (int)(cam_dist * 0.35f); if (view_r > 20) view_r = 20;
  cam_yaw -= rx * dt * 2.5f; cam_pitch += ry * dt * 1.5f; if (cam_pitch < 0.4f) cam_pitch = 0.4f; if (cam_pitch > 1.45f) cam_pitch = 1.45f;
  int menu_btn = (d & (WPAD_BUTTON_1 | WPAD_CLASSIC_BUTTON_Y)) || (gd & (PAD_BUTTON_Y | PAD_BUTTON_START));
  int a_btn = (d & (WPAD_BUTTON_A | WPAD_CLASSIC_BUTTON_A)) || (gd & PAD_BUTTON_A);
  int b_btn = (d & (WPAD_BUTTON_B | WPAD_CLASSIC_BUTTON_B)) || (gd & PAD_BUTTON_B);
  int up = (d & (WPAD_BUTTON_UP | WPAD_CLASSIC_BUTTON_UP)) || (gd & PAD_BUTTON_UP), down = (d & (WPAD_BUTTON_DOWN | WPAD_CLASSIC_BUTTON_DOWN)) || (gd & PAD_BUTTON_DOWN);
  int left = (d & (WPAD_BUTTON_LEFT | WPAD_CLASSIC_BUTTON_LEFT)) || (gd & PAD_BUTTON_LEFT), right = (d & (WPAD_BUTTON_RIGHT | WPAD_CLASSIC_BUTTON_RIGHT)) || (gd & PAD_BUTTON_RIGHT);
  if (menu_btn) { menu_open = !menu_open; menu_sel = 0; }
  if ((d & WPAD_BUTTON_2) && menu_open) { menu_tab = (menu_tab + 1) % 5; menu_sel = 0; }
  if (menu_open) {
    // pointer hover selects, D-pad moves, A activates, B closes
    int over = -1;
    if (ptr_ok) for (int i = 0; i < nbtns; i++) if (ptr_x >= btns[i].x && ptr_x <= btns[i].x + btns[i].w && ptr_y >= btns[i].y && ptr_y <= btns[i].y + btns[i].h) over = menu_sel = i;
    int cols = menu_tab == 0 ? 4 : 1;
    // buttons 0..4 are the tabs; the rest is the tab's grid/list
    if (down) menu_sel = menu_sel < 5 ? 5 : menu_sel + cols;
    if (up) menu_sel = menu_sel < 5 ? menu_sel : (menu_sel - cols < 5 ? menu_tab : menu_sel - cols);
    if (right) menu_sel++; if (left && menu_sel > 0) menu_sel--;
    if (menu_sel < 0) menu_sel = 0; if (menu_sel >= nbtns) menu_sel = nbtns - 1;
    if (a_btn) { if (ptr_ok && over < 0 && ptr_x < btns[0].x - 10) menu_open = 0; else if (menu_sel >= 0 && menu_sel < nbtns) menu_activate(&btns[menu_sel]); }
    if (b_btn) menu_open = 0;
    return;
  }
  // play
  if (left && !(wd && wd->exp.type == WPAD_EXP_CLASSIC)) cam_yaw += 0.4f; if (right && !(wd && wd->exp.type == WPAD_EXP_CLASSIC)) cam_yaw -= 0.4f;
  if (up && build_mode >= 0) build_rot = (build_rot + 1) & 3;
  step(sx, sy, dt);
  if (ptr_ok) pick_pointer();
  else { int tx, ty; Ent *m = my_ent(); if (build_mode >= 0 && m) { hover_x = m->x + (int)roundf(sinf(facing)); hover_y = m->y + (int)roundf(cosf(facing)); } else if (smart_target(&tx, &ty)) { hover_x = tx; hover_y = ty; } else hover_x = -1; }
  if (a_btn && hover_x >= 0) act(hover_x, hover_y);
  if (b_btn) build_mode = -1;
  if ((d & WPAD_CLASSIC_BUTTON_X) || (gd & PAD_BUTTON_X)) sendf("RUN %d", running ? 0 : 1);
}

// ------------------------------------------------------------------ video setup
static void video_init(void) {
  VIDEO_Init();
  rmode = VIDEO_GetPreferredMode(NULL);
  widescreen = CONF_GetAspectRatio() == CONF_ASPECT_16_9;
  xfb[0] = MEM_K0_TO_K1(SYS_AllocateFramebuffer(rmode));
  xfb[1] = MEM_K0_TO_K1(SYS_AllocateFramebuffer(rmode));
  VIDEO_Configure(rmode); VIDEO_SetNextFramebuffer(xfb[0]); VIDEO_SetBlack(FALSE); VIDEO_Flush(); VIDEO_WaitVSync();
  if (rmode->viTVMode & VI_NON_INTERLACE) VIDEO_WaitVSync();
  void *fifo = memalign(32, FIFO_SIZE); memset(fifo, 0, FIFO_SIZE);
  GX_Init(fifo, FIFO_SIZE);
  GX_SetCopyClear((GXColor){ 158, 196, 232, 255 }, GX_MAX_Z24);
  GX_SetViewport(0, 0, rmode->fbWidth, rmode->efbHeight, 0, 1);
  f32 ys = GX_GetYScaleFactor(rmode->efbHeight, rmode->xfbHeight);
  u32 xfbH = GX_SetDispCopyYScale(ys);
  GX_SetScissor(0, 0, rmode->fbWidth, rmode->efbHeight);
  GX_SetDispCopySrc(0, 0, rmode->fbWidth, rmode->efbHeight);
  GX_SetDispCopyDst(rmode->fbWidth, xfbH);
  GX_SetCopyFilter(rmode->aa, rmode->sample_pattern, GX_FALSE, rmode->vfilter); // no deflicker blur: keep it crunchy
  GX_SetFieldMode(rmode->field_rendering, ((rmode->viHeight == 2 * rmode->xfbHeight) ? GX_ENABLE : GX_DISABLE));
  GX_SetPixelFmt(GX_PF_RGB565_Z16, GX_ZC_LINEAR); // 16-bit colour like the PS1...
  GX_SetDither(GX_ENABLE);                         // ...with ordered dithering
  GX_SetCullMode(GX_CULL_NONE);
  GX_CopyDisp(xfb[0], GX_TRUE);
  GX_SetDispCopyGamma(GX_GM_1_0);
  GX_ClearVtxDesc();
  GX_SetVtxDesc(GX_VA_POS, GX_DIRECT); GX_SetVtxDesc(GX_VA_CLR0, GX_DIRECT);
  GX_SetVtxAttrFmt(GX_VTXFMT0, GX_VA_POS, GX_POS_XYZ, GX_F32, 0);
  GX_SetVtxAttrFmt(GX_VTXFMT0, GX_VA_CLR0, GX_CLR_RGBA, GX_RGBA8, 0);
  GX_SetVtxAttrFmt(GX_VTXFMT1, GX_VA_POS, GX_POS_XYZ, GX_F32, 0);
  GX_SetVtxAttrFmt(GX_VTXFMT1, GX_VA_CLR0, GX_CLR_RGBA, GX_RGBA8, 0);
  GX_SetVtxAttrFmt(GX_VTXFMT1, GX_VA_TEX0, GX_TEX_ST, GX_F32, 0);
  GX_SetNumChans(1); GX_SetChanCtrl(GX_COLOR0A0, GX_DISABLE, GX_SRC_REG, GX_SRC_VTX, GX_LIGHTNULL, GX_DF_NONE, GX_AF_NONE);
  GX_SetNumTevStages(1);
  GX_SetTevOrder(GX_TEVSTAGE0, GX_TEXCOORDNULL, GX_TEXMAP_NULL, GX_COLOR0A0);
  GX_SetBlendMode(GX_BM_BLEND, GX_BL_SRCALPHA, GX_BL_INVSRCALPHA, GX_LO_CLEAR);
  GX_SetAlphaUpdate(GX_TRUE);
  Mtx44 proj; Mtx mv;
  guOrtho(proj, 0, 479, 0, 639, 0.1f, 500.f); GX_LoadProjectionMtx(proj, GX_ORTHOGRAPHIC);
  guMtxIdentity(mv); GX_LoadPosMtxImm(mv, GX_PNMTX0);
}

static void frame_end(void) {
  GX_DrawDone();
  GX_SetZMode(GX_TRUE, GX_LEQUAL, GX_TRUE); GX_SetColorUpdate(GX_TRUE);
  GX_CopyDisp(xfb[fb], GX_TRUE);
  VIDEO_SetNextFramebuffer(xfb[fb]); VIDEO_Flush(); VIDEO_WaitVSync(); fb ^= 1;
}

static void day_night(void) {
  float t = fmodf((tick0 + (now_ms() - tick_at) / (float)TICK_MS) / day_ticks, 1.0f);
  float sun = sinf((t - 0.25f) * 2 * M_PI) * 0.5f + 0.5f; if (sun < 0) sun = 0;
  float day = (sun - 0.25f) / 0.35f; if (day < 0) day = 0; if (day > 1) day = 1; day = day * day * (3 - 2 * day);
  light = 0.12f + day * 0.88f; amb = 0.15f + day * 0.35f;
  sky[0] = 12 + (158 - 12) * day; sky[1] = 12 + (196 - 12) * day; sky[2] = 36 + (232 - 36) * day;
  GX_SetCopyClear((GXColor){ sky[0], sky[1], sky[2], 255 }, GX_MAX_Z24);
}

// ------------------------------------------------------------------ main
static void audio_progress(const char *what) {
  rect(0, 0, 640, 480, 0x1b1430, 255); text(250, 200, "WiiWubble", 0xffd84a); text(200, 230, what, 0xf4ecd0); frame_end();
}
int main(int argc, char **argv) {
  video_init();
  WPAD_Init(); WPAD_SetDataFormat(WPAD_CHAN_ALL, WPAD_FMT_BTNS_ACC_IR); WPAD_SetVRes(WPAD_CHAN_ALL, 640, 480);
  PAD_Init();
  make_font();
  for (int i = 0; i < 28; i++) inv_item[i] = -1;
  for (int i = 0; i < 13; i++) skill_lvl[i] = 1;

  // splash while the network comes up
  rect(0, 0, 640, 480, 0x1b1430, 255); text(250, 200, "WiiWubble", 0xffd84a); text(200, 230, "Connecting to the network...", 0xf4ecd0); frame_end();

  if (fatInitDefault()) { load_config(); ww_audio_init(BANK_PATH, audio_progress); }
  ww_audio_music("title");
  int known = cfg_name[0] != 0; // has this Wii made an account before?
  if (!cfg_name[0]) { // first run: make an account name and password
    srand(gettime()); snprintf(cfg_name, sizeof cfg_name, "Wii%04d", rand() % 10000);
    const char *al = "abcdefghjkmnpqrstuvwxyz23456789"; for (int i = 0; i < 12; i++) cfg_pass[i] = al[rand() % 31]; cfg_pass[12] = 0;
  }
  char err[96] = "";
  int ok = ww_net_start(err, sizeof err) && ww_net_open(cfg_server, cfg_port, err, sizeof err);
  if (!ok) snprintf(status_msg, sizeof status_msg, "%s", err);
  else {
    sendf("HELLO 1 wii");
    if (known) sendf("LOGIN %s %s", cfg_name, cfg_pass); else sendf("REG %s %s", cfg_name, cfg_pass);
    snprintf(status_msg, sizeof status_msg, "Logging in as %s...", cfg_name);
  }

  u64 last = now_ms();
  for (;;) {
    u64 t = now_ms(); float dt = (t - last) / 1000.f; if (dt > 0.1f) dt = 0.1f; last = t;
    if (ww_net_connected() && !ww_net_poll(on_line)) { snprintf(status_msg, sizeof status_msg, "Disconnected from the server."); logged_in = 0; chat(status_msg); }
    input(dt);
    Ent *m = my_ent();
    if (m) { float px, py; ent_pos(m, &px, &py); focus_x = px + 0.5f; focus_y = py + 0.5f; }
    day_night();
    ww_audio_music(!logged_in ? "title" : t - last_fight < 9000 ? "combat" : light < 0.4f ? "night" : "day");
    ww_audio_update(dt);
    setup_camera();
    GX_SetZMode(GX_TRUE, GX_LEQUAL, GX_TRUE);
    if (logged_in) draw_world(t / 1000.f);
    else { rect(0, 0, 640, 480, 0x1b1430, 255); text(250, 180, "WiiWubble", 0xffd84a);
      char line[96]; snprintf(line, sizeof line, "Server %s:%d", cfg_server, cfg_port); text(150, 220, line, 0xf4ecd0);
      text(60, 250, "Set server=<IP> in sd:/apps/wiiwubble/config.txt", 0xb9a8e0); text(60, 270, "Press HOME to exit.", 0xb9a8e0); }
    draw_hud();
    frame_end();
  }
  return 0;
}
