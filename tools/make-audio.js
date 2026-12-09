// Builds assets/audio/bank.bin: WiiWubble's music and sound effects, played with
// instruments taken from a SoundFont 2 file. Only the samples actually used are copied,
// so the bank stays small; the soundfont itself is not needed at runtime.
//   node tools/make-audio.js "path/to/soundfont.sf2"
// Writes assets/audio/bank.bin and (for checking) assets/audio/preview/*.wav when --wav is given.
import fs from 'node:fs';
import path from 'node:path';
import { openSF2, GEN } from './sf2.js';
import { parseBank, renderSound } from '../shared/audio-render.js';

const sfPath = process.argv[2];
if (!sfPath) { console.error('usage: node tools/make-audio.js <soundfont.sf2> [--wav]'); process.exit(1); }
const WAV = process.argv.includes('--wav');
const sf = openSF2(sfPath);

// ------------------------------------------------------------------ instruments (bank, program, gain, max one-shot length s, release cap s)
const INST = {
  pulse:  [0, 64, 0.55, 1.0, 0.12],   // 25% pulse
  pulse8: [0, 63, 0.45, 1.0, 0.12],   // 12.5% pulse
  tri:    [0, 65, 0.9, 1.0, 0.08],
  sine:   [0, 100, 0.9, 1.0, 0.1],
  noise:  [0, 62, 0.5, 1.0, 0.1],
  drums:  [0, 66, 0.9, 0.9, 0.2],
  flute:  [0, 75, 0.6, 1.0, 0.25],
  oboe:   [0, 73, 0.5, 1.0, 0.2],
  mbox:   [0, 77, 0.8, 1.4, 0.4],
  xylo:   [0, 25, 0.7, 0.6, 0.2],
  glock:  [0, 32, 0.6, 1.0, 0.4],
  celesta:[0, 45, 0.8, 0.9, 0.4],
  harp:   [2, 7, 0.75, 1.0, 0.4],
  bass:   [0, 51, 0.9, 1.0, 0.12],
  taiko:  [1, 81, 0.9, 0.6, 0.2],
  impact: [8, 55, 0.8, 0.8, 0.2],
  bells:  [0, 44, 0.5, 1.4, 0.6],
  // the instruments the Undertale soundtrack is known for (preset numbers = soundtrack track numbers)
  utPiano:  [0, 93, 0.9, 1.2, 0.35],   // 004 Piano — the soft "Piano 1"
  utPiano2: [0, 102, 0.7, 1.0, 0.3],   // 006 Piano
  utSquare: [0, 1, 0.45, 1.0, 0.08],   // 100 Square
  utSaw:    [0, 6, 0.35, 1.0, 0.08],   // 100 Saw Wave
  utBass:   [0, 14, 0.9, 0.5, 0.06],   // 100 Bass
  utOrgan:  [0, 12, 0.4, 1.0, 0.1],    // 100 Rock Organ
  utStr:    [0, 2, 0.45, 2.0, 0.4],    // 100 Strings
  utStr72:  [0, 48, 0.4, 1.0, 0.3],    // 072 Strings
  utSlap:   [0, 36, 0.8, 1.0, 0.1],    // 072 Slap Bass
  utBrass:  [0, 3, 0.45, 1.0, 0.15],   // 072 Brass
  utTrump:  [0, 57, 0.45, 1.0, 0.15],  // 036 Trumpet
  utChoir:  [0, 52, 0.45, 1.0, 0.5],   // 024 Choir
  utXylo:   [0, 25, 0.6, 0.6, 0.2],    // 024 Xylophone
  utFlute:  [0, 26, 0.55, 1.0, 0.25],  // 024 Flute
  utSq25:   [0, 19, 0.5, 1.0, 0.08],   // 016 Square Wave 25%
  utDrums:  [0, 17, 0.9, 0.9, 0.2],    // 015 Drums
  utWaspy:  [0, 55, 0.4, 1.0, 0.15],   // 036 Waspy
  utImpact: [0, 9, 0.8, 0.8, 0.2],     // 100 Impact Hit
};

// ------------------------------------------------------------------ note helpers
const NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function midi(n) {
  if (typeof n === 'number') return n;
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(n); if (!m) throw new Error('bad note ' + n);
  return 12 * (+m[3] + 1) + NOTE[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
}
const CHORD = { '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], m7: [0, 3, 7, 10], sus: [0, 5, 7] };
function chord(name) { const m = /^([A-G][#b]?)(m7|m|7|sus)?$/.exec(name); return { root: midi(m[1] + '3') % 12, iv: CHORD[m[2] || ''] }; }

// "C5:4 E5:2 r:2" -> [{n, at, len}] in steps
function seq(str, defLen = 2) {
  const out = []; let at = 0;
  for (const tok of str.trim().split(/\s+/)) {
    if (tok === '|') continue;
    const [n, l] = tok.split(':'); const len = l ? +l : defLen;
    if (n !== 'r') out.push({ n: midi(n), at, len });
    at += len;
  }
  return out;
}

// ------------------------------------------------------------------ songs
// A song: bpm, steps per beat (4 = 16ths), bars (16 steps each), parts of {inst, vol, notes:[{n,at,len,vel}]}
function song(name, bpm, bars, parts, reverb = 0.25) { return { name, kind: 'music', bpm, bars, parts, reverb }; }
const part = (inst, vol, notes, opts = {}) => ({ inst, vol, notes, ...opts });

function bassLine(chords, pattern, oct = 2) {
  const notes = [];
  chords.forEach((c, bar) => { const { root, iv } = chord(c); for (const [step, deg, len, up] of pattern) notes.push({ n: 12 * (oct + 1) + root + (deg === 5 ? iv[2] : deg === 3 ? iv[1] : 0) + (up || 0), at: bar * 16 + step, len }); });
  return notes;
}
function arp(chords, every, len, oct, order = [0, 1, 2, 3], vel = 1) {
  const notes = [];
  chords.forEach((c, bar) => {
    const { root, iv } = chord(c); const tones = [...iv.slice(0, 3), iv[0] + 12];
    for (let s = 0, k = 0; s < 16; s += every, k++) notes.push({ n: 12 * (oct + 1) + root + tones[order[k % order.length]], at: bar * 16 + s, len, vel });
  });
  return notes;
}
function pad(chords, oct, len = 16) {
  const notes = [];
  chords.forEach((c, bar) => { const { root, iv } = chord(c); for (const d of iv.slice(0, 3)) notes.push({ n: 12 * (oct + 1) + root + d, at: bar * 16, len }); });
  return notes;
}
function drumBar(bars, map) { // map: { key: [steps], ... } repeated per bar
  const notes = [];
  for (let b = 0; b < bars; b++) for (const [k, steps] of Object.entries(map)) for (const s of steps) notes.push({ n: +k, at: b * 16 + s, len: 2 });
  return notes;
}
const K = { kick: 36, snare: 38, side: 37, clap: 39, hh: 42, hho: 46, crash: 49, ride: 51, tomL: 41, tomM: 45, tomH: 48, tamb: 54, bell: 53, cow: 56 };

const SONGS = [];

// Title — "Wubble's Lullaby": music box over harp, D major, gentle.
{
  const ch = ['D', 'A', 'Bm', 'G', 'D', 'A', 'G', 'A', 'Bm', 'F#m', 'G', 'D', 'G', 'A', 'D', 'D'];
  const mel = seq(`F#5:4 A5:4 F#5:4 D5:4 | E5:4 C#5:4 A4:8 | B4:4 D5:4 F#5:4 E5:2 D5:2 | D5:4 B4:4 G4:8
    F#5:4 A5:4 D6:4 A5:4 | C#6:4 B5:2 A5:2 E5:8 | D5:4 E5:4 G5:4 B5:4 | A5:12 r:4
    B5:4 A5:2 F#5:2 D5:4 B4:4 | C#5:4 F#5:4 A5:8 | G5:4 F#5:4 E5:4 D5:4 | F#5:8 A5:8
    B5:4 G5:4 D5:4 B4:4 | C#5:4 E5:4 A5:4 G5:4 | F#5:4 E5:4 D5:4 C#5:4 | D5:12 r:4`);
  const counter = seq(`r:128 D5:16 C#5:16 D5:16 A4:16 B4:16 C#5:16 A4:16 F#4:16`);
  SONGS.push(song('title', 84, 16, [
    part('utPiano', 0.95, mel),
    part('utPiano2', 0.4, arp(ch, 2, 3, 3, [0, 1, 2, 3, 2, 1, 0, 2])),
    part('utPiano', 0.55, bassLine(ch, [[0, 1, 8], [8, 5, 8, -12]], 2)),
    part('utStr', 0.35, pad(ch.slice(8).map(c => c), 4).map(n => ({ ...n, at: n.at + 128 })), { attack: 0.4 }),
    part('utChoir', 0.3, counter, { attack: 0.3 }),
  ], 0.3));
}

// Day — "Meadow Errands": bouncy pulse lead, G major.
{
  const ch = ['G', 'D', 'Em', 'C', 'G', 'D', 'C', 'D', 'Em', 'C', 'G', 'D', 'C', 'D', 'G', 'G'];
  const mel = seq(`B4:4 D5:2 B4:2 A4:4 G4:4 | A4:6 F#4:2 D4:8 | E4:4 G4:2 B4:2 D5:4 B4:4 | C5:6 B4:2 A4:8
    B4:2 C5:2 D5:4 G5:4 D5:4 | C5:2 B4:2 A4:4 F#4:8 | E4:4 G4:4 C5:4 E5:4 | D5:12 r:4
    E5:4 D5:2 B4:2 G4:4 E4:4 | E4:2 G4:2 C5:4 E5:8 | D5:4 B4:2 G4:2 D4:4 G4:4 | F#4:4 A4:4 D5:8
    E5:4 C5:4 G4:4 E5:4 | F#5:4 D5:4 A4:4 F#5:4 | G5:6 D5:2 B4:4 G4:4 | G4:12 r:4`);
  const drums = drumBar(16, { [K.kick]: [0, 8, 10], [K.snare]: [4, 12], [K.hh]: [0, 2, 4, 6, 8, 10, 12], [K.hho]: [14] });
  drums.push({ n: K.crash, at: 0, len: 4 }, { n: K.crash, at: 128, len: 4 });
  SONGS.push(song('day', 112, 16, [
    part('utSq25', 0.5, mel),
    part('utXylo', 0.45, mel.filter(n => n.at >= 128).map(n => ({ ...n, n: n.n + 12 }))),
    part('utStr72', 0.3, arp(ch, 4, 3, 4, [0, 2, 1, 2])),
    part('utSlap', 0.8, bassLine(ch, [[0, 1, 3], [4, 1, 2, 12], [8, 5, 3], [12, 1, 2, 12]], 2)),
    part('utTrump', 0.3, pad(ch.slice(8), 4, 4).map(n => ({ ...n, at: n.at + 128 + 4 }))),
    part('utDrums', 0.5, drums),
  ], 0.12));
}

// Night — "Lanterns": flute melody over celesta, A minor, slow.
{
  const ch = ['Am', 'F', 'C', 'G', 'Am', 'Dm', 'E', 'E', 'F', 'G', 'Em', 'Am', 'Dm', 'E', 'Am', 'Am'];
  const mel = seq(`E5:8 C5:4 A4:4 | A4:8 C5:4 F5:4 | E5:12 G5:4 | D5:16
    C5:8 E5:4 A5:4 | F5:8 D5:4 A4:4 | B4:8 G#4:4 E4:4 | E4:12 r:4
    A4:4 C5:4 F5:8 | G5:4 F5:4 D5:8 | E5:4 G5:4 B5:8 | A5:12 r:4
    F5:6 E5:2 D5:8 | B4:4 G#4:4 E5:8 | C5:4 B4:4 A4:8 | A4:12 r:4`);
  const chE = ch.map(c => c === 'E' ? 'E' : c);
  SONGS.push(song('night', 72, 16, [
    part('utPiano', 0.9, mel),
    part('mbox', 0.3, arp(chE, 2, 2, 5, [0, 1, 2, 3, 2, 1])),
    part('utChoir', 0.35, pad(chE, 3), { attack: 0.5 }),
    part('utStr', 0.3, mel.filter(n => n.at >= 128).map(n => ({ ...n, n: n.n - 12 })), { attack: 0.2 }),
    part('utPiano', 0.5, bassLine(chE, [[0, 1, 8], [8, 5, 8, -12]], 2)),
  ], 0.4));
}

// Combat — "Scuffle": fast pulse duet, E minor.
{
  const ch = ['Em', 'C', 'D', 'B', 'Em', 'C', 'Am', 'B'];
  const ch16 = [...ch, ...ch];
  const A = `E5:2 r:2 E5:2 G5:2 F#5:4 E5:2 D5:2 | E5:2 r:2 G5:2 E5:2 C5:8 | D5:2 r:2 D5:2 F#5:2 A5:4 F#5:2 D5:2 | B4:4 D#5:4 F#5:4 B5:4
    G5:2 r:2 G5:2 B5:2 A5:4 G5:2 F#5:2 | E5:4 G5:4 C6:8 | A5:2 G5:2 F#5:2 E5:2 C5:4 E5:4 | D#5:4 F#5:4 B5:6 r:2`;
  const mel = seq(A + ' ' + A);
  const harm = seq(A).map(n => ({ ...n, n: n.n - 4, at: n.at + 128 })); // a third-ish below on the repeat
  const drums = drumBar(16, { [K.kick]: [0, 6, 8], [K.snare]: [4, 12], [K.hh]: [0, 2, 4, 6, 8, 10, 12, 14] });
  for (let b = 0; b < 16; b += 4) drums.push({ n: K.crash, at: b * 16, len: 4 });
  const taiko = []; for (let b = 0; b < 16; b++) taiko.push({ n: 48, at: b * 16, len: 4 }, { n: 48, at: b * 16 + 10, len: 4, vel: 0.7 });
  SONGS.push(song('combat', 150, 16, [
    part('utSquare', 0.5, mel),
    part('utSaw', 0.3, harm),
    part('utBass', 0.9, bassLine(ch16, [0, 2, 4, 6, 8, 10, 12, 14].map(s => [s, 1, 2, s % 4 ? 12 : 0]), 2)),
    part('utOrgan', 0.25, pad(ch16, 4, 2).flatMap(n => [n, { ...n, at: n.at + 6 }, { ...n, at: n.at + 12 }])),
    part('utDrums', 0.55, drums),
    part('taiko', 0.35, taiko),
  ], 0.08));
}

// ------------------------------------------------------------------ sound effects (times in seconds)
// [inst, note, at, dur, vol]
const SFX = {
  click:   [['xylo', 'C6', 0, 0.06, 0.35]],
  chop:    [['drums', K.side, 0, 0.1, 0.9], ['drums', K.tomL, 0, 0.12, 0.6]],
  mine:    [['xylo', 'E7', 0, 0.08, 0.6], ['drums', K.side, 0, 0.08, 0.7], ['glock', 'B6', 0.01, 0.15, 0.3]],
  splash:  [['noise', 'C4', 0, 0.12, 0.6, { release: 0.35 }], ['noise', 'G5', 0.04, 0.08, 0.3, { release: 0.25 }]],
  pick:    [['harp', 'G5', 0, 0.1, 0.6], ['harp', 'D6', 0.06, 0.15, 0.5]],
  sizzle:  [['noise', 'C7', 0, 0.5, 0.25, { attack: 0.05, release: 0.3 }]],
  smith:   [['drums', K.bell, 0, 0.3, 0.8], ['glock', 'A6', 0, 0.2, 0.4]],
  craft:   [['harp', 'C5', 0, 0.12, 0.5], ['harp', 'G5', 0.08, 0.2, 0.5]],
  build:   [['drums', K.kick, 0, 0.1, 0.9], ['drums', K.tomM, 0.03, 0.15, 0.6]],
  demolish:[['drums', K.tomM, 0, 0.1, 0.7], ['drums', K.tomL, 0.08, 0.15, 0.7], ['noise', 'C3', 0.05, 0.15, 0.3, { release: 0.3 }]],
  door:    [['drums', K.tomH, 0, 0.08, 0.6], ['drums', K.side, 0.06, 0.08, 0.5]],
  swing:   [['noise', 'C6', 0, 0.06, 0.3, { attack: 0.03, release: 0.08 }]],
  hit:     [['utImpact', 'C6', 0, 0.15, 0.6], ['drums', K.snare, 0, 0.1, 0.5]],
  miss:    [['noise', 'G6', 0, 0.06, 0.25, { attack: 0.02, release: 0.1 }]],
  hurt:    [['utSquare', 'E5', 0, 0.05, 0.6], ['utSquare', 'B4', 0.05, 0.05, 0.6], ['utSquare', 'F4', 0.1, 0.08, 0.6]],
  mobdie:  [['utSq25', 'C6', 0, 0.05, 0.5], ['utSq25', 'G5', 0.05, 0.05, 0.5], ['utSq25', 'E5', 0.1, 0.05, 0.5], ['utSq25', 'C5', 0.15, 0.12, 0.5]],
  eat:     [['noise', 'C5', 0, 0.04, 0.4], ['noise', 'A4', 0.12, 0.04, 0.4], ['noise', 'C5', 0.24, 0.04, 0.4]],
  coin:    [['celesta', 'C6', 0, 0.08, 0.7], ['celesta', 'G6', 0.07, 0.3, 0.7]],
  equip:   [['drums', K.tamb, 0, 0.1, 0.5], ['drums', K.side, 0, 0.08, 0.5]],
  drop:    [['drums', K.tomM, 0, 0.08, 0.5]],
  levelup: [['utSquare', 'C5', 0, 0.1, 0.5], ['utSquare', 'E5', 0.1, 0.1, 0.5], ['utSquare', 'G5', 0.2, 0.1, 0.5], ['utSquare', 'C6', 0.3, 0.5, 0.5],
            ['celesta', 'C6', 0.3, 0.6, 0.6], ['celesta', 'E6', 0.3, 0.6, 0.5], ['utBass', 'C3', 0.3, 0.5, 0.7], ['drums', K.crash, 0.3, 0.5, 0.4]],
  death:   [['utSquare', 'A4', 0, 0.2, 0.5], ['utSquare', 'F4', 0.22, 0.2, 0.5], ['utSquare', 'D4', 0.44, 0.2, 0.5], ['utSquare', 'C#4', 0.66, 0.6, 0.5], ['utBass', 'D2', 0.66, 0.8, 0.8]],
  chat:    [['utSq25', 'E6', 0, 0.04, 0.4], ['utSq25', 'B6', 0.05, 0.06, 0.4]],
  error:   [['utSquare', 'C3', 0, 0.08, 0.5], ['utSquare', 'C3', 0.12, 0.12, 0.5]],
  fire:    [['noise', 'G3', 0, 0.05, 0.4], ['noise', 'C5', 0.1, 0.03, 0.3], ['noise', 'E4', 0.2, 0.05, 0.4], ['noise', 'C6', 0.3, 0.4, 0.15, { attack: 0.1, release: 0.3 }]],
  login:   [['celesta', 'G5', 0, 0.1, 0.6], ['celesta', 'D6', 0.1, 0.1, 0.6], ['celesta', 'G6', 0.2, 0.4, 0.6], ['harp', 'G4', 0, 0.6, 0.4]],
};

// ------------------------------------------------------------------ resolve notes into bank events
const samples = []; const sampleKey = new Map(); const pcmChunks = []; let pcmLen = 0;
function addSample(r, maxLen) {
  const { pcm, loopStart, loopEnd } = sf.sampleData(r);
  const mode = r.gens.get(GEN.sampleModes) || 0;
  let rate = r.sample.rate, loop = (mode & 1) === 1 && loopEnd > loopStart + 1 && loopEnd <= pcm.length;
  if (loop && loopEnd > rate * maxLen) loop = false; // long loops: treat as one-shot and cut
  const k = `${r.sampleIndex}:${loop}:${maxLen}`;
  if (sampleKey.has(k)) return sampleKey.get(k);
  let data, ls = 0, le = 0;
  if (loop) { data = pcm.slice(0, loopEnd + 1); ls = loopStart; le = loopEnd; }
  else {
    data = pcm.slice(0, Math.min(pcm.length, Math.round(rate * maxLen)));
    if (rate > 30000) { // halve long one-shots
      const h = new Int16Array(data.length >> 1); for (let i = 0; i < h.length; i++) h[i] = (data[2 * i] + data[2 * i + 1]) >> 1; data = h; rate /= 2;
    }
    const fade = Math.min(data.length, Math.round(rate * 0.03));
    if (data.length < pcm.length) for (let i = 0; i < fade; i++) data[data.length - 1 - i] = data[data.length - 1 - i] * i / fade;
  }
  const idx = samples.length;
  samples.push({ offset: pcmLen, length: data.length, loopStart: ls, loopEnd: le, rate, loop: loop ? 1 : 0 });
  pcmChunks.push(data); pcmLen += data.length; sampleKey.set(k, idx);
  return idx;
}
const tc = v => Math.pow(2, v / 1200);
function noteEvents(instName, key, startMs, holdMs, vol, vel = 1, opts = {}) {
  const [bank, prog, igain, maxLen, relCap] = INST[instName];
  const preset = sf.find(bank, prog); if (!preset) throw new Error('missing preset ' + instName);
  const regs = sf.regions(preset, key, Math.round(100 * vel));
  if (!regs.length) console.warn(`no sample for ${instName} key ${key}`);
  return regs.map(r => {
    const g = r.gens, s = r.sample;
    const root = g.get(GEN.overridingRootKey) >= 0 ? g.get(GEN.overridingRootKey) : s.pitch;
    const semis = (key - root) * (g.get(GEN.scaleTuning) / 100) + (g.get(GEN.coarseTune) || 0) + ((g.get(GEN.fineTune) || 0) + s.corr) / 100;
    const atten = Math.max(0, (g.get(GEN.initialAttenuation) || 0)) * 0.4;
    return {
      start: Math.round(startMs), hold: Math.max(1, Math.round(holdMs)), sample: addSample(r, maxLen),
      ratio: Math.pow(2, semis / 12), gain: igain * vol * vel * vel * Math.pow(10, -atten / 200),
      attack: opts.attack ?? Math.min(0.5, tc(g.get(GEN.attackVolEnv)) + 0.002),
      decay: Math.min(8, tc(g.get(GEN.decayVolEnv)) + tc(g.get(GEN.holdVolEnv))),
      sustain: Math.pow(10, -Math.max(0, g.get(GEN.sustainVolEnv) || 0) / 200),
      release: opts.release ?? Math.min(relCap, tc(g.get(GEN.releaseVolEnv))),
      cutoff: 8.176 * Math.pow(2, Math.min(13500, g.get(GEN.initialFilterFc)) / 1200),
    };
  });
}

const sounds = [], events = [];
function addSound(name, evs, frames, loop, reverb) {
  sounds.push({ name, frames: Math.round(frames), loop: loop ? 1 : 0, gain: 1, reverb, nEvents: evs.length, first: events.length });
  events.push(...evs);
}
for (const s of SONGS) {
  const stepMs = 60000 / s.bpm / 4, evs = [];
  for (const p of s.parts) for (const n of p.notes) evs.push(...noteEvents(p.inst, n.n, n.at * stepMs, n.len * stepMs * (p.inst === 'drums' ? 1 : 0.92), p.vol, n.vel ?? 1, { attack: p.attack }));
  addSound(s.name, evs, s.bars * 16 * stepMs, true, s.reverb);
}
for (const [name, notes] of Object.entries(SFX)) {
  const evs = []; let end = 0;
  for (const [inst, n, at, dur, vol, opts] of notes) { evs.push(...noteEvents(inst, midi(n), at * 1000, dur * 1000, vol, 1, opts || {})); end = Math.max(end, (at + dur) * 1000); }
  addSound(name, evs, end, false, 0.12);
}

// ------------------------------------------------------------------ write
function write(gains) {
  const head = 20 + samples.length * 24 + sounds.length * 40 + events.length * 44;
  const buf = Buffer.alloc(head + pcmLen * 2); let o = 0;
  const u32 = v => { buf.writeUInt32LE(v >>> 0, o); o += 4; }, f32 = v => { buf.writeFloatLE(v, o); o += 4; };
  u32(0x55415757); u32(2); u32(samples.length); u32(sounds.length); u32(events.length);
  for (const s of samples) { u32(s.offset); u32(s.length); u32(s.loopStart); u32(s.loopEnd); u32(s.rate); u32(s.loop); }
  sounds.forEach((s, i) => { buf.write(s.name.padEnd(16, '\0'), o, 16, 'latin1'); o += 16; u32(s.frames); u32(s.loop); f32(gains ? gains[i] : 1); f32(s.reverb); u32(s.nEvents); u32(s.first); });
  for (const e of events) { u32(e.start); u32(e.hold); u32(e.sample); f32(e.ratio); f32(e.gain); f32(e.attack); f32(e.decay); f32(e.sustain); f32(e.release); f32(e.cutoff); }
  for (const c of pcmChunks) for (let i = 0; i < c.length; i++) { buf.writeInt16LE(c[i], o); o += 2; }
  return buf;
}
// normalise: render each sound once, then scale so music peaks at 0.6 and effects at 0.85
const RATE = 32000;
let buf = write(null);
let bank = parseBank(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
const gains = bank.sounds.map((s, i) => {
  const x = renderSound(bank, i, RATE, false); let pk = 0, sq = 0; for (const v of x) { pk = Math.max(pk, Math.abs(v)); sq += v * v; }
  const rms = Math.sqrt(sq / x.length);
  return s.loop ? Math.min(0.95 / Math.max(pk, 1e-3), 0.17 / Math.max(rms, 1e-4)) : 0.85 / Math.max(pk, 1e-3);
});
buf = write(gains);
fs.mkdirSync('assets/audio', { recursive: true });
fs.writeFileSync('assets/audio/bank.bin', buf);
console.log(`bank.bin ${(buf.length / 1024).toFixed(0)} KB: ${samples.length} samples, ${sounds.length} sounds, ${events.length} notes`);

if (WAV) {
  bank = parseBank(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
  fs.mkdirSync('assets/audio/preview', { recursive: true });
  bank.sounds.forEach((s, i) => {
    const x = renderSound(bank, i, RATE); let pk = 0, sq = 0; for (const v of x) { pk = Math.max(pk, Math.abs(v)); sq += v * v; }
    const w = Buffer.alloc(44 + x.length * 2);
    w.write('RIFF', 0); w.writeUInt32LE(36 + x.length * 2, 4); w.write('WAVEfmt ', 8); w.writeUInt32LE(16, 16); w.writeUInt16LE(1, 20); w.writeUInt16LE(1, 22);
    w.writeUInt32LE(RATE, 24); w.writeUInt32LE(RATE * 2, 28); w.writeUInt16LE(2, 32); w.writeUInt16LE(16, 34); w.write('data', 36); w.writeUInt32LE(x.length * 2, 40);
    for (let k = 0; k < x.length; k++) w.writeInt16LE(Math.round(x[k] * 32767), 44 + k * 2);
    fs.writeFileSync(path.join('assets/audio/preview', s.name + '.wav'), w);
    console.log(`  ${s.name.padEnd(9)} ${(x.length / RATE).toFixed(2)}s peak ${pk.toFixed(2)} rms ${Math.sqrt(sq / x.length).toFixed(3)}`);
  });
}
sf.close();
