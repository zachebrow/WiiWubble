// Rough monophonic transcription of an .ogg melody: YIN pitch per 10 ms frame + note segmentation.
//   node tools/transcribe.js file.ogg
import fs from 'node:fs';
import { OggVorbisDecoder } from '@wasm-audio-decoders/ogg-vorbis';

const file = process.argv[2];
const dec = new OggVorbisDecoder(); await dec.ready;
const { channelData, sampleRate: sr } = await dec.decodeFile(new Uint8Array(fs.readFileSync(file)));
dec.free();
const n = channelData[0].length, x = new Float32Array(n);
for (const ch of channelData) for (let i = 0; i < n; i++) x[i] += ch[i] / channelData.length;
console.log(`${file}: ${(n / sr).toFixed(2)} s, ${sr} Hz, ${channelData.length} ch`);

const hop = Math.round(sr * 0.01), W = 2048, minLag = Math.floor(sr / 1500), maxLag = Math.floor(sr / 55);
const frames = [];
let peak = 0; for (const v of x) peak = Math.max(peak, Math.abs(v));
for (let s = 0; s + W + maxLag < n; s += hop) {
  let e = 0; for (let i = 0; i < W; i++) e += x[s + i] * x[s + i];
  const rms = Math.sqrt(e / W) / peak;
  // YIN difference function
  const d = new Float32Array(maxLag + 1); let run = 0, best = -1;
  for (let tau = 1; tau <= maxLag; tau++) {
    let sum = 0; for (let i = 0; i < W; i++) { const df = x[s + i] - x[s + i + tau]; sum += df * df; }
    run += sum; d[tau] = sum * tau / (run || 1);
  }
  for (let tau = minLag; tau < maxLag; tau++) if (d[tau] < 0.15 && d[tau] < d[tau + 1]) { best = tau; break; }
  let f = 0;
  if (best > 0) { const a = d[best - 1], b = d[best], c = d[best + 1]; const sh = (a - c) / (2 * (a - 2 * b + c) || 1); f = sr / (best + sh); }
  frames.push({ t: s / sr, rms, midi: f ? 69 + 12 * Math.log2(f / 440) : null, conf: best > 0 ? 1 - d[best] : 0 });
}
// segment: a note = run of frames with same rounded pitch and rms above gate; new note on pitch change or energy re-attack
const gate = 0.04, notes = [];
let cur = null;
for (let i = 0; i < frames.length; i++) {
  const f = frames[i], m = f.midi !== null && f.rms > gate ? Math.round(f.midi) : null;
  const attack = i > 2 && f.rms > frames[i - 3].rms * 1.8 && f.rms > 0.1;
  if (cur && (m === null || Math.abs(m - cur.m) >= 1 || attack)) {
    // tolerate single-frame glitches
    if (m !== null && i + 2 < frames.length && Math.round(frames[i + 2].midi ?? -99) === cur.m && !attack) { cur.end = f.t; continue; }
    cur.end = f.t; if (cur.end - cur.t >= 0.05) notes.push(cur); cur = null;
  }
  if (!cur && m !== null) cur = { t: f.t, m, end: f.t, cents: [] };
  if (cur) cur.cents.push((f.midi - cur.m) * 100);
}
if (cur) { cur.end = frames.at(-1).t; notes.push(cur); }
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const nm = m => NAMES[m % 12] + (Math.floor(m / 12) - 1);
for (const nt of notes) {
  const avg = nt.cents.reduce((a, b) => a + b, 0) / nt.cents.length;
  console.log(`${nt.t.toFixed(3)}  ${(nt.end - nt.t).toFixed(3)}s  ${nm(nt.m).padEnd(4)} ${avg >= 0 ? '+' : ''}${avg.toFixed(0)}c`);
}
// energy outline (every 100 ms) to see rhythm / onsets
let line = ''; for (let i = 0; i < frames.length; i += 5) line += ' .:-=+*#%@'[Math.min(9, Math.round(frames[i].rms * 9 / 0.6))];
console.log('energy/50ms:', line);
