// WiiWubble sound bank reader + renderer. Runs in the browser (client/audio.js) and in
// Node (tools/make-audio.js). The Wii has a line-for-line C port in wii/source/audio.c.
//
// bank.bin (little endian):
//   "WWAU" u32 version u32 nSamples u32 nSounds u32 nEvents
//   samples: u32 offset u32 length u32 loopStart u32 loopEnd u32 rate u32 loop   (offset/length in int16 frames)
//   sounds : char name[16] u32 frames u32 loop f32 gain f32 reverb u32 nEvents u32 firstEvent
//   events : u32 start u32 hold u32 sample f32 ratio f32 gain f32 attack f32 decay f32 sustain f32 release f32 cutoff   (start/hold in 1/1000 s, cutoff Hz)
//   pcm    : int16 frames

export function parseBank(buf) {
  const dv = new DataView(buf); let o = 0;
  const u32 = () => { const v = dv.getUint32(o, true); o += 4; return v; };
  const f32 = () => { const v = dv.getFloat32(o, true); o += 4; return v; };
  if (u32() !== 0x55415757) throw new Error('bad sound bank');
  u32(); const nS = u32(), nSnd = u32(), nEv = u32();
  const samples = [], sounds = [], events = [];
  for (let i = 0; i < nS; i++) samples.push({ offset: u32(), length: u32(), loopStart: u32(), loopEnd: u32(), rate: u32(), loop: u32() });
  for (let i = 0; i < nSnd; i++) {
    let name = ''; for (let k = 0; k < 16; k++) { const c = dv.getUint8(o + k); if (c) name += String.fromCharCode(c); } o += 16;
    sounds.push({ name, frames: u32(), loop: u32(), gain: f32(), reverb: f32(), nEvents: u32(), first: u32() });
  }
  for (let i = 0; i < nEv; i++) events.push({ start: u32(), hold: u32(), sample: u32(), ratio: f32(), gain: f32(), attack: f32(), decay: f32(), sustain: f32(), release: f32(), cutoff: f32() });
  const pcm = new Int16Array(buf.slice(o));
  const byName = {}; sounds.forEach((s, i) => byName[s.name] = i);
  return { samples, sounds, events, pcm, byName };
}

// one note into out[] (additive). ms -> frames at rate.
function renderEvent(bank, e, out, rate) {
  const s = bank.samples[e.sample], pcm = bank.pcm;
  const step = e.ratio * s.rate / rate;
  const start = Math.round(e.start * rate / 1000), hold = Math.max(1, Math.round(e.hold * rate / 1000));
  const att = Math.max(1, e.attack * rate), dec = Math.max(1, e.decay * rate), rel = Math.max(1, e.release * rate);
  const total = hold + rel;
  const decK = Math.pow(0.001, 1 / dec), relK = Math.pow(0.001, 1 / rel);
  let pos = 0, env = 0, relEnv = 1, z1 = 0, z2 = 0;
  const lp = e.cutoff < rate * 0.45 ? 1 - Math.exp(-2 * Math.PI * e.cutoff / rate) : 1;
  const g = e.gain / 32768, base = s.offset, len = s.length, ls = s.loopStart, le = s.loopEnd, loop = s.loop && le > ls + 1;
  for (let i = 0; i < total; i++) {
    const t = start + i; if (t >= out.length) break;
    if (i < att) env = i / att;
    else if (env > e.sustain) env = Math.max(e.sustain, e.sustain + (env - e.sustain) * decK);
    if (i >= hold) relEnv *= relK;
    if (loop) { while (pos >= le) pos -= le - ls; }
    else if (pos >= len - 1) break;
    const ip = pos | 0, fr = pos - ip;
    const a = pcm[base + ip], b = loop && ip + 1 >= le ? pcm[base + ls] : pcm[base + ip + 1];
    let v = a + (b - a) * fr;
    if (lp < 1) { z1 += (v - z1) * lp; z2 += (z1 - z2) * lp; v = z2; }
    out[t] += v * g * env * relEnv;
    pos += step;
  }
}

function reverb(x, rate, amount) {
  const combs = [0.0297, 0.0371, 0.0411, 0.0437].map(d => ({ buf: new Float32Array(Math.round(d * rate)), i: 0 }));
  const aps = [0.005, 0.0017].map(d => ({ buf: new Float32Array(Math.round(d * rate)), i: 0 }));
  const out = new Float32Array(x.length);
  for (let n = 0; n < x.length; n++) {
    let y = 0;
    for (const c of combs) { const v = c.buf[c.i]; y += v; c.buf[c.i] = x[n] + v * 0.78; if (++c.i >= c.buf.length) c.i = 0; }
    y *= 0.25;
    for (const a of aps) { const v = a.buf[a.i]; const w = y + v * 0.7; a.buf[a.i] = w; y = v - w * 0.7; if (++a.i >= a.buf.length) a.i = 0; }
    out[n] = x[n] + y * amount;
  }
  return out;
}

// Float32 mono samples at `rate`. Looping sounds wrap their tails so the loop is seamless.
export function renderSound(bank, idx, rate, clip = true) {
  const snd = bank.sounds[idx];
  const frames = Math.round(snd.frames * rate / 1000);
  const tail = Math.round(rate * 2.5);
  const dry = new Float32Array(frames + tail);
  for (let k = 0; k < snd.nEvents; k++) renderEvent(bank, bank.events[snd.first + k], dry, rate);
  let out;
  if (snd.loop) {
    const L = new Float32Array(frames);
    for (let i = 0; i < dry.length; i++) L[i % frames] += dry[i];
    if (snd.reverb > 0) { const two = new Float32Array(frames * 2); two.set(L); two.set(L, frames); out = reverb(two, rate, snd.reverb).subarray(frames); }
    else out = L;
  } else {
    out = snd.reverb > 0 ? reverb(dry, rate, snd.reverb) : dry;
    let end = out.length; while (end > frames && Math.abs(out[end - 1]) < 1e-4) end--; out = out.subarray(0, end);
  }
  const res = new Float32Array(out.length);
  for (let i = 0; i < out.length; i++) { const v = out[i] * snd.gain; res[i] = !clip ? v : v > 1 ? 1 : v < -1 ? -1 : v; }
  return res;
}
