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
  utDist:   [0, 30, 0.45, 1.0, 0.06],  // 072 Dist. Gt.
  utOver:   [0, 0, 0.45, 1.0, 0.06],   // 100 Over. Gt.
  orchHit:  [1, 58, 0.7, 0.6, 0.2],    // 046 Orchestra Hit
  timp:     [0, 47, 0.8, 1.0, 0.3],    // 031 Timpani
};

// ------------------------------------------------------------------ note helpers
const NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function midi(n) {
  if (typeof n === 'number') return n;
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(n); if (!m) throw new Error('bad note ' + n);
  return 12 * (+m[3] + 1) + NOTE[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
}
const CHORD = { '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], m7: [0, 3, 7, 10], sus: [0, 5, 7] };
function chordAt(c, step) { return chord(Array.isArray(c) ? c[step < 8 ? 0 : 1] : c); }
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
  chords.forEach((c, bar) => { for (const [step, deg, len, up] of pattern) { const { root, iv } = chordAt(c, step); notes.push({ n: 12 * (oct + 1) + root + (deg === 5 ? iv[2] : deg === 3 ? iv[1] : 0) + (up || 0), at: bar * 16 + step, len }); } });
  return notes;
}
function arp(chords, every, len, oct, order = [0, 1, 2, 3], vel = 1) {
  const notes = [];
  chords.forEach((c, bar) => {
    for (let s = 0, k = 0; s < 16; s += every, k++) { const { root, iv } = chordAt(c, s); const tones = [...iv.slice(0, 3), iv[0] + 12]; notes.push({ n: 12 * (oct + 1) + root + tones[order[k % order.length]], at: bar * 16 + s, len, vel }); }
  });
  return notes;
}
function pad(chords, oct, len = 16) {
  const notes = [];
  chords.forEach((c, bar) => { for (const h of Array.isArray(c) ? [0, 8] : [0]) { const { root, iv } = chordAt(c, h); for (const d of iv.slice(0, 3)) notes.push({ n: 12 * (oct + 1) + root + d, at: bar * 16 + h, len: Array.isArray(c) ? Math.min(len, 8) : len }); } });
  return notes;
}
function drumBar(bars, map) { // map: { key: [steps], ... } repeated per bar
  const notes = [];
  for (let b = 0; b < bars; b++) for (const [k, steps] of Object.entries(map)) for (const s of steps) notes.push({ n: +k, at: b * 16 + s, len: 2 });
  return notes;
}
const K = { kick: 36, snare: 38, side: 37, clap: 39, hh: 42, hho: 46, crash: 49, ride: 51, tomL: 41, tomM: 45, tomH: 48, tamb: 54, bell: 53, cow: 56 };

const SONGS = [];

// ------------------------------------------------------------------ WiiWubble's main theme
// One 8-bar tune in scale degrees (0 = tonic), so every song can play it in its own key/mode with its own twist.
// [step, degree, length]
const THEME = [
  [0, 0, 4], [4, 2, 2], [6, 4, 2], [8, 5, 4], [12, 4, 4],          // bar 1  rise
  [16, 3, 2], [18, 2, 2], [20, 1, 4], [24, -3, 8],                  // bar 2  fall to the low fifth
  [32, 0, 4], [36, 2, 2], [38, 4, 2], [40, 7, 4], [44, 6, 2], [46, 5, 2], // bar 3  reach the octave
  [48, 4, 4], [52, 3, 2], [54, 2, 2], [56, 1, 8],                  // bar 4  half close
  [64, 0, 4], [68, 2, 2], [70, 4, 2], [72, 5, 4], [76, 4, 4],
  [80, 3, 2], [82, 2, 2], [84, 1, 4], [88, -3, 8],
  [96, 0, 4], [100, 2, 2], [102, 4, 2], [104, 7, 4], [108, 6, 2], [110, 5, 2],
  [112, 1, 4], [116, -1, 4], [120, 0, 8],                           // bar 8  home
];
const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 11] }; // minor = harmonic minor
function theme(tonic, mode = 'major', at = 0) {
  const sc = SCALES[mode], t = midi(tonic);
  return THEME.map(([st, d, len]) => ({ n: t + Math.floor(d / 7) * 12 + sc[((d % 7) + 7) % 7], at: at * 16 + st, len }));
}
// twists
const syncopate = notes => notes.map(x => (x.at % 16 === 8 || x.at % 16 === 12) ? { ...x, at: x.at - 1, len: x.len + 1 } : x);
function ornament(notes) { // a quick lower neighbour leading into every long note
  const out = [];
  for (const x of notes) { if (x.len >= 4 && x.at % 16 !== 0) out.push({ n: x.n - 1, at: x.at - 1, len: 1, vel: 0.7 }); out.push(x); }
  return out;
}
const drive = notes => notes.flatMap(x => x.len >= 4 ? Array.from({ length: x.len / 2 }, (_, k) => ({ ...x, at: x.at + k * 2, len: 2, vel: k ? 0.8 : 1 })) : [x]);

// Title — the main theme played plainly on piano (bars 1-8), then a gentle second strain. D major.
{
  const ch = ['D', 'A', ['D', 'Bm'], 'A', 'D', 'A', ['D', 'Bm'], ['A', 'D'], 'Bm', 'F#m', 'G', 'D', 'G', 'A', 'D', 'D'];
  const second = seq(`B5:4 A5:2 F#5:2 D5:4 B4:4 | C#5:4 F#5:4 A5:8 | G5:4 F#5:4 E5:4 D5:4 | F#5:8 A5:8
    B5:4 G5:4 D5:4 B4:4 | C#5:4 E5:4 A5:4 G5:4 | F#5:4 E5:4 D5:4 C#5:4 | D5:12 r:4`).map(n => ({ ...n, at: n.at + 128 }));
  const counter = seq(`r:128 D5:16 C#5:16 D5:16 A4:16 B4:16 C#5:16 A4:16 F#4:16`);
  SONGS.push(song('title', 84, 16, [
    part('utPiano', 0.95, [...theme('D5'), ...second]),
    part('utPiano2', 0.4, arp(ch, 2, 3, 3, [0, 1, 2, 3, 2, 1, 0, 2])),
    part('utPiano', 0.55, bassLine(ch, [[0, 1, 8], [8, 5, 8, -12]], 2)),
    part('utStr', 0.35, pad(ch.slice(8), 4).map(n => ({ ...n, at: n.at + 128 })), { attack: 0.4 }),
    part('utChoir', 0.3, counter, { attack: 0.3 }),
  ], 0.3));
}

// ------------------------------------------------------------------ the three motifs (transcribed from the
// recordings with tools/transcribe.js). Each is [step, note, length] on a 16th-note grid, 4 bars long.
const MOTIF = {
  // feild-motif.ogg — day. B-flat major, ~125 BPM
  field: [[0, 'Bb5', 2], [8, 'Bb5', 2], [10, 'A5', 1], [11, 'A5', 1], [12, 'G#5', 1], [13, 'G5', 1], [14, 'A5', 2], [16, 'Bb5', 4],
    [24, 'Bb5', 2], [26, 'A5', 1], [27, 'A5', 1], [28, 'G#5', 1], [29, 'G5', 1], [30, 'A5', 2], [32, 'Bb5', 4],
    [38, 'A5', 2], [40, 'F5', 5], [46, 'Eb5', 2], [48, 'D5', 5], [54, 'C5', 2], [56, 'Bb4', 2], [58, 'C5', 2], [60, 'D5', 2], [62, 'Eb5', 2]],
  // black-motif.ogg — night. E-flat with a borrowed D-flat, ~70 BPM
  black: [[0, 'G4', 4], [4, 'Eb4', 2], [6, 'Eb5', 2], [8, 'D5', 2], [10, 'Bb4', 2], [12, 'G4', 2], [14, 'F4', 2],
    [16, 'Ab4', 4], [20, 'Db4', 2], [22, 'Db5', 2], [24, 'C5', 2], [26, 'Ab4', 2], [28, 'F4', 2], [30, 'Ab4', 2],
    [32, 'G4', 4], [36, 'Eb4', 2], [38, 'Eb5', 2], [40, 'D5', 2], [42, 'Bb4', 2], [44, 'G4', 2], [46, 'Ab4', 2],
    [48, 'Bb4', 6], [54, 'Ab4', 1], [55, 'G4', 1], [56, 'F4', 4], [60, 'Eb4', 2], [62, 'Ab4', 2]],
  // battle-motif.ogg — combat. B major, ~95 BPM
  battle: [[0, 'B4', 3], [9, 'B4', 1], [10, 'A#4', 1], [11, 'B4', 1], [12, 'F#5', 2], [14, 'A#4', 1], [15, 'B4', 4],
    [25, 'B4', 1], [26, 'A#4', 1], [27, 'G#4', 1], [28, 'F#4', 2], [30, 'A#4', 2],
    [32, 'B4', 1], [33, 'A#4', 1], [34, 'B4', 1], [35, 'F#5', 3], [38, 'F#5', 1], [39, 'G#5', 1], [40, 'F#5', 2], [42, 'E5', 1], [43, 'D#5', 3],
    [46, 'B4', 2], [48, 'C#5', 3], [51, 'G#4', 3], [54, 'C#5', 2], [56, 'D#5', 3], [59, 'E5', 1], [60, 'C#5', 4]],
};
// motif bars a..b (0-based, end exclusive) placed at bar `at`, shifted by `semi`
function motif(name, at = 0, semi = 0, a = 0, b = 4) {
  return MOTIF[name].filter(([st]) => st >= a * 16 && st < b * 16).map(([st, n, len]) => ({ n: midi(n) + semi, at: at * 16 + st - a * 16, len }));
}
// move every note `deg` steps along a scale (e.g. -2 = a third below); off-scale notes move by semitones
function diatonic(notes, tonic, deg) {
  const MAJ = [0, 2, 4, 5, 7, 9, 11];
  return notes.map(x => {
    const pc = ((x.n - tonic) % 12 + 12) % 12, k = MAJ.indexOf(pc);
    if (k < 0) return { ...x, n: x.n + (deg < 0 ? -3 : 4) };
    const oct = Math.floor((x.n - tonic) / 12), idx = oct * 7 + k + deg;
    return { ...x, n: tonic + Math.floor(idx / 7) * 12 + MAJ[((idx % 7) + 7) % 7] };
  });
}
const shift = (notes, bars) => notes.map(x => ({ ...x, at: x.at + bars * 16 }));
const octave = (notes, o) => notes.map(x => ({ ...x, n: x.n + 12 * o }));


// connect notes: each lasts until the next one starts (up to `max` steps), so a lead sings instead of blipping
function legato(notes, max = 6) {
  const a = [...notes].sort((x, y) => x.at - y.at);
  return a.map((x, i) => ({ ...x, len: Math.max(x.len, Math.min(max, (a[i + 1]?.at ?? x.at + max) - x.at)) }));
}
// power chords (root, fifth, octave) on the given steps of each bar
function power(chords, steps, oct, len = 2) {
  const notes = [];
  chords.forEach((c, bar) => { for (const st of steps) { const { root } = chordAt(c, st); const r = 12 * (oct + 1) + root; for (const d of [0, 7, 12]) notes.push({ n: r + d, at: bar * 16 + st, len }); } });
  return notes;
}
// tom fill over the last beat of every `every`-th bar
function fills(bars, every) {
  const notes = [];
  for (let b = every - 1; b < bars; b += every) [[12, K.tomH], [13, K.tomH], [14, K.tomM], [15, K.tomL]].forEach(([st, n]) => notes.push({ n, at: b * 16 + st, len: 1 }));
  return notes;
}

// Day — main theme in B-flat major, syncopated (the twist), easy-going 118 BPM groove.
// A: theme (8 bars)  B: the field motif (8 bars)  A: theme again with a brass harmony.
{
  const A = ['Bb', 'F', ['Bb', 'Gm'], 'F', 'Bb', 'F', ['Bb', 'Gm'], ['F', 'Bb']];
  const B = ['Bb', 'Gm', 'F', ['Bb', 'Cm'], 'Eb', 'Cm', 'C', 'F'];
  const ch = [...A, ...B, ...A];
  const th = syncopate(theme('Bb4'));
  const field = [...motif('field', 8, -12), ...motif('field', 12, -7, 0, 2), ...motif('field', 14, -5, 2, 4)];
  const drums = drumBar(24, { [K.kick]: [0, 8], [K.snare]: [4, 12], [K.hh]: [0, 4, 8, 12], [K.side]: [10] });
  drums.push(...fills(24, 8), ...[0, 128, 256].map(at => ({ n: K.crash, at, len: 4 })));
  SONGS.push(song('day', 118, 24, [
    part('utSq25', 0.45, legato([...th, ...shift(th, 16)])),
    part('utFlute', 0.35, shift(th, 16)),
    part('utPiano', 0.75, legato(field, 4)),
    part('utBrass', 0.25, diatonic(shift(th, 16), midi('Bb3'), -2)),
    part('utStr72', 0.25, arp(ch, 4, 4, 4, [0, 1, 2, 1])),
    part('utPiano2', 0.35, pad(ch, 3, 4).flatMap(n => [n, { ...n, at: n.at + 6 }])),
    part('utBass', 0.75, bassLine(ch, [[0, 1, 4], [6, 1, 2], [8, 5, 4], [12, 1, 4]], 1)),
    part('utDrums', 0.35, drums),
  ], 0.18));
}

// Night — main theme in C minor with little grace notes (the twist), 70 BPM.
// A: theme on flute  B: the black motif on piano, then music box over new chords  A: theme on piano + strings.
{
  const A = ['Cm', 'G', ['Cm', 'Ab'], 'G', 'Cm', 'G', ['Cm', 'Ab'], ['G', 'Cm']];
  const B = ['Eb', 'Db', 'Eb', 'Ab', 'Cm', 'Db', 'Eb', 'Bb7'];
  const ch = [...A, ...B, ...A];
  const th = ornament(theme('C5', 'minor'));
  SONGS.push(song('night', 70, 24, [
    part('utFlute', 0.6, th, { attack: 0.06 }),
    part('utPiano', 0.9, [...motif('black', 8), ...shift(octave(th, -1), 16)]),
    part('mbox', 0.55, motif('black', 12, 12)),
    part('utStr', 0.28, shift(octave(th, -1), 16), { attack: 0.15 }),
    part('mbox', 0.16, arp(ch, 2, 2, 5, [0, 1, 2, 3, 2, 1])),
    part('utChoir', 0.33, pad(ch, 3), { attack: 0.5 }),
    part('utPiano', 0.5, bassLine(ch, [[0, 1, 8], [8, 5, 8, -12]], 2)),
  ], 0.4));
}

// Combat — main theme in B minor, hammered out in repeated eighths (the twist), 150 BPM.
// A: theme on guitar + saw  B: the battle motif in B major (bright square lead)  A: theme with saw harmony.
{
  const A = ['Bm', 'F#', ['Bm', 'G'], 'F#', 'Bm', 'F#', ['Bm', 'G'], ['F#', 'Bm']];
  const B = ['B', ['E', 'F#'], ['B', 'G#m'], ['C#m', 'F#'], 'B', ['E', 'F#'], ['B', 'G#m'], ['C#m', 'F#']];
  const ch = [...A, ...B, ...A];
  const th = drive(theme('B4', 'minor'));
  const battle = legato([...motif('battle', 8), ...motif('battle', 12)], 4);
  const drums = drumBar(24, { [K.kick]: [0, 2, 3, 6, 8, 10, 11, 14], [K.snare]: [4, 12], [K.hh]: [...Array(16).keys()] });
  drums.push(...fills(24, 2), ...[...Array(12).keys()].map(b => ({ n: K.crash, at: b * 32, len: 4 })));
  const hits = []; for (let b = 0; b < 24; b += 2) hits.push({ n: midi('B4'), at: b * 16, len: 4 });
  const timp = []; for (let b = 0; b < 24; b++) timp.push({ n: midi('B2'), at: b * 16, len: 3 }, { n: midi('F#2'), at: b * 16 + 8, len: 3 });
  SONGS.push(song('combat', 150, 24, [
    part('utOver', 0.4, [...th, ...shift(th, 16)]),
    part('utSaw', 0.3, [...th, ...shift(th, 16)]),
    part('utSaw', 0.2, diatonic(shift(th, 16), midi('B3'), -2)),
    part('utSquare', 0.45, battle),
    part('utSaw', 0.25, diatonic(motif('battle', 12), midi('B3'), -2)),
    part('utDist', 0.32, power(ch, [...Array(16).keys()], 2, 1)),
    part('utBass', 0.9, bassLine(ch, [...Array(16).keys()].map(st => [st, 1, 1]), 1)),
    part('utOrgan', 0.22, pad(ch, 4, 16)),
    part('orchHit', 0.4, hits),
    part('timp', 0.45, timp),
    part('utDrums', 0.6, drums),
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
    let file = path.join('assets/audio/preview', s.name + '.wav');
    try { fs.writeFileSync(file, w); } catch { file = file.replace('.wav', `-${Date.now() % 100000}.wav`); fs.writeFileSync(file, w); } // open in a player
    console.log(`  ${s.name.padEnd(9)} ${(x.length / RATE).toFixed(2)}s peak ${pk.toFixed(2)} rms ${Math.sqrt(sq / x.length).toFixed(3)}`);
  });
}
sf.close();
