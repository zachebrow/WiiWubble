// WiiWubble audio for the Wii: loads sd:/apps/wiiwubble/bank.bin (made by tools/make-audio.js
// from the soundfont), renders the music and effects once at start-up with the same
// algorithm as shared/audio-render.js, and plays them through ASND.
#include <gccore.h>
#include <asndlib.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <malloc.h>
#include <math.h>
#include "audio.h"

#define RATE 22050
#define MAX_SOUNDS 48
typedef struct { u32 offset, length, loopStart, loopEnd, rate, loop; } Smp;
typedef struct { char name[17]; u32 frames, loop; float gain, reverb; u32 nEvents, first; } Snd;
typedef struct { u32 start, hold, sample; float ratio, gain, attack, decay, sustain, release, cutoff; } Ev;

static Smp *smp; static Snd snd[MAX_SOUNDS]; static Ev *ev; static s16 *pcm;
static u32 nS, nSnd, nEv;
static s16 *out[MAX_SOUNDS]; static u32 outLen[MAX_SOUNDS];
static int ok = 0, music_cur = -1, music_next = -1, next_voice = 1;
static float music_vol = 0, music_target = 1, master_music = 0.6f, master_sfx = 0.9f;

static u32 le32(const u8 *p) { return p[0] | p[1] << 8 | p[2] << 16 | (u32)p[3] << 24; }
static float lef(const u8 *p) { union { u32 u; float f; } v; v.u = le32(p); return v.f; }

static void render_event(const Ev *e, float *o, u32 len) {
  const Smp *s = &smp[e->sample];
  float step = e->ratio * s->rate / RATE;
  u32 start = (u32)((u64)e->start * RATE / 1000), hold = (u32)((u64)e->hold * RATE / 1000); if (!hold) hold = 1;
  float att = e->attack * RATE, dec = e->decay * RATE, rel = e->release * RATE;
  if (att < 1) att = 1; if (dec < 1) dec = 1; if (rel < 1) rel = 1;
  u32 total = hold + (u32)rel;
  float decK = powf(0.001f, 1 / dec), relK = powf(0.001f, 1 / rel);
  float pos = 0, env = 0, relEnv = 1, z1 = 0, z2 = 0;
  float lp = e->cutoff < RATE * 0.45f ? 1 - expf(-2 * M_PI * e->cutoff / RATE) : 1;
  float g = e->gain / 32768.f;
  const s16 *base = pcm + s->offset; u32 ls = s->loopStart, le = s->loopEnd; int loop = s->loop && le > ls + 1;
  for (u32 i = 0; i < total; i++) {
    u32 t = start + i; if (t >= len) break;
    if (i < att) env = i / att;
    else if (env > e->sustain) { env = e->sustain + (env - e->sustain) * decK; if (env < e->sustain) env = e->sustain; }
    if (i >= hold) relEnv *= relK;
    if (loop) { while (pos >= le) pos -= le - ls; }
    else if (pos >= s->length - 1) break;
    u32 ip = (u32)pos; float fr = pos - ip;
    float a = base[ip], b = (loop && ip + 1 >= le) ? base[ls] : base[ip + 1];
    float v = a + (b - a) * fr;
    if (lp < 1) { z1 += (v - z1) * lp; z2 += (z1 - z2) * lp; v = z2; }
    o[t] += v * g * env * relEnv;
    pos += step;
  }
}

static void reverb(float *x, u32 n, float amount) {
  static const float cd[4] = { 0.0297f, 0.0371f, 0.0411f, 0.0437f }, ad[2] = { 0.005f, 0.0017f };
  float *cb[4], *ab[2]; u32 cl[4], al[2], ci[4] = {0}, ai[2] = {0};
  for (int k = 0; k < 4; k++) { cl[k] = (u32)(cd[k] * RATE); cb[k] = calloc(cl[k], sizeof(float)); }
  for (int k = 0; k < 2; k++) { al[k] = (u32)(ad[k] * RATE); ab[k] = calloc(al[k], sizeof(float)); }
  for (u32 i = 0; i < n; i++) {
    float y = 0, in = x[i];
    for (int k = 0; k < 4; k++) { float v = cb[k][ci[k]]; y += v; cb[k][ci[k]] = in + v * 0.78f; if (++ci[k] >= cl[k]) ci[k] = 0; }
    y *= 0.25f;
    for (int k = 0; k < 2; k++) { float v = ab[k][ai[k]], w = y + v * 0.7f; ab[k][ai[k]] = w; y = v - w * 0.7f; if (++ai[k] >= al[k]) ai[k] = 0; }
    x[i] = in + y * amount;
  }
  for (int k = 0; k < 4; k++) free(cb[k]);
  for (int k = 0; k < 2; k++) free(ab[k]);
}

static void render_sound(int idx) {
  Snd *s = &snd[idx];
  u32 frames = (u32)((u64)s->frames * RATE / 1000), tail = RATE * 5 / 2, n = frames + tail;
  float *dry = calloc(n, sizeof(float)); if (!dry) return;
  for (u32 k = 0; k < s->nEvents; k++) render_event(&ev[s->first + k], dry, n);
  float *res; u32 len;
  if (s->loop) {
    float *two = calloc(frames * 2, sizeof(float)); if (!two) { free(dry); return; }
    for (u32 i = 0; i < n; i++) two[i % frames] += dry[i];
    memcpy(two + frames, two, frames * sizeof(float));
    if (s->reverb > 0) reverb(two, frames * 2, s->reverb);
    res = two + frames; len = frames;
    s16 *buf = memalign(32, (len * 2 + 31) & ~31); if (buf) memset(buf, 0, (len * 2 + 31) & ~31);
    if (buf) for (u32 i = 0; i < len; i++) { float v = res[i] * s->gain * 32767; buf[i] = v > 32767 ? 32767 : v < -32768 ? -32768 : (s16)v; }
    free(two); free(dry); out[idx] = buf; outLen[idx] = buf ? len : 0;
  } else {
    if (s->reverb > 0) reverb(dry, n, s->reverb);
    len = n; while (len > frames && fabsf(dry[len - 1]) < 1e-4f) len--;
    s16 *buf = memalign(32, (len * 2 + 31) & ~31); if (buf) memset(buf, 0, (len * 2 + 31) & ~31);
    if (buf) for (u32 i = 0; i < len; i++) { float v = dry[i] * s->gain * 32767; buf[i] = v > 32767 ? 32767 : v < -32768 ? -32768 : (s16)v; }
    free(dry); out[idx] = buf; outLen[idx] = buf ? len : 0;
  }
  if (out[idx]) DCFlushRange(out[idx], (outLen[idx] * 2 + 31) & ~31);
}

int ww_audio_init(const char *path, void (*progress)(const char *what)) {
  FILE *f = fopen(path, "rb"); if (!f) return 0;
  fseek(f, 0, SEEK_END); long size = ftell(f); fseek(f, 0, SEEK_SET);
  u8 *b = malloc(size); if (!b) { fclose(f); return 0; }
  fread(b, 1, size, f); fclose(f);
  if (le32(b) != 0x55415757 || le32(b + 4) != 2) { free(b); return 0; }
  nS = le32(b + 8); nSnd = le32(b + 12); nEv = le32(b + 16); if (nSnd > MAX_SOUNDS) nSnd = MAX_SOUNDS;
  const u8 *p = b + 20;
  smp = malloc(nS * sizeof(Smp)); ev = malloc(nEv * sizeof(Ev));
  for (u32 i = 0; i < nS; i++, p += 24) { smp[i].offset = le32(p); smp[i].length = le32(p + 4); smp[i].loopStart = le32(p + 8); smp[i].loopEnd = le32(p + 12); smp[i].rate = le32(p + 16); smp[i].loop = le32(p + 20); }
  for (u32 i = 0; i < le32(b + 12); i++, p += 40) if (i < nSnd) {
    memcpy(snd[i].name, p, 16); snd[i].name[16] = 0; snd[i].frames = le32(p + 16); snd[i].loop = le32(p + 20); snd[i].gain = lef(p + 24); snd[i].reverb = lef(p + 28); snd[i].nEvents = le32(p + 32); snd[i].first = le32(p + 36);
  }
  for (u32 i = 0; i < nEv; i++, p += 44) { Ev *e = &ev[i]; e->start = le32(p); e->hold = le32(p + 4); e->sample = le32(p + 8); e->ratio = lef(p + 12); e->gain = lef(p + 16);
    e->attack = lef(p + 20); e->decay = lef(p + 24); e->sustain = lef(p + 28); e->release = lef(p + 32); e->cutoff = lef(p + 36); }
  u32 frames = (size - (p - b)) / 2; pcm = malloc(frames * 2);
  for (u32 i = 0; i < frames; i++) pcm[i] = (s16)(p[2 * i] | p[2 * i + 1] << 8);
  free(b);
  for (u32 i = 0; i < nSnd; i++) { if (progress) { char m[48]; snprintf(m, sizeof m, "Tuning up: %.16s", snd[i].name); progress(m); } render_sound(i); }
  free(pcm); pcm = NULL; free(ev); ev = NULL;
  ASND_Init(); ASND_Pause(0);
  ok = 1; return 1;
}

static int find(const char *name) { for (u32 i = 0; i < nSnd; i++) if (!strcmp(snd[i].name, name)) return i; return -1; }

void ww_audio_sfx(const char *name, float vol) {
  if (!ok || vol <= 0.01f) return;
  int i = find(name); if (i < 0 || !out[i]) return;
  int v = (int)(vol * master_sfx * 255); if (v > 255) v = 255;
  ASND_SetVoice(next_voice, VOICE_MONO_16BIT, RATE, 0, out[i], (outLen[i] * 2 + 31) & ~31, v, v, NULL);
  if (++next_voice >= 16) next_voice = 1;
}

void ww_audio_music(const char *name) {
  if (!ok) return;
  int i = name ? find(name) : -1;
  if (i == music_next) return;
  music_next = i; music_target = 0; // fade out, then switch in ww_audio_update
}

void ww_audio_update(float dt) {
  if (!ok) return;
  if (music_next != music_cur || music_target == 0) {
    music_vol -= dt / 1.2f;
    if (music_vol <= 0) {
      music_vol = 0; ASND_StopVoice(0); music_cur = music_next;
      if (music_cur >= 0 && out[music_cur]) ASND_SetInfiniteVoice(0, VOICE_MONO_16BIT, RATE, 0, out[music_cur], outLen[music_cur] * 2 & ~31, 0, 0);
      music_target = 1;
    }
  } else if (music_vol < 1) { music_vol += dt / 1.5f; if (music_vol > 1) music_vol = 1; }
  if (music_cur >= 0) { int v = (int)(music_vol * master_music * 255); ASND_ChangeVolumeVoice(0, v, v); }
}

void ww_audio_volume(float music, float sfx) { master_music = music; master_sfx = sfx; }
