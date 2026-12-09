// Minimal SoundFont 2 reader (Node). Reads the preset/instrument/sample tables and
// pulls individual samples straight from disk, so a 500 MB soundfont never has to be
// loaded into memory. Used by tools/make-audio.js at build time only.
import fs from 'node:fs';

const GEN = { startAddrsOffset: 0, endAddrsOffset: 1, startloopAddrsOffset: 2, endloopAddrsOffset: 3, startAddrsCoarseOffset: 4, initialFilterFc: 8,
  endAddrsCoarseOffset: 12, pan: 17, delayVolEnv: 33, attackVolEnv: 34, holdVolEnv: 35, decayVolEnv: 36, sustainVolEnv: 37, releaseVolEnv: 38,
  instrument: 41, keyRange: 43, velRange: 44, startloopAddrsCoarseOffset: 45, initialAttenuation: 48, endloopAddrsCoarseOffset: 50,
  coarseTune: 51, fineTune: 52, sampleID: 53, sampleModes: 54, scaleTuning: 56, overridingRootKey: 58 };
export { GEN };
// generators that are offsets/ranges/indices and therefore never summed at preset level
const NOT_ADDITIVE = new Set([0, 1, 2, 3, 4, 12, 41, 43, 44, 45, 50, 53, 54, 57, 58]);
const DEFAULTS = { 8: 13500, 33: -12000, 34: -12000, 35: -12000, 36: -12000, 38: -12000, 56: 100, 58: -1 };

export function openSF2(path) {
  const fd = fs.openSync(path, 'r');
  const rd = (pos, len) => { const b = Buffer.alloc(len); fs.readSync(fd, b, 0, len, pos); return b; };
  const hdr = rd(0, 12);
  if (hdr.toString('latin1', 0, 4) !== 'RIFF' || hdr.toString('latin1', 8, 12) !== 'sfbk') throw new Error('not a SoundFont 2 file');
  const total = hdr.readUInt32LE(4) + 8;
  let smplPos = 0; const pd = {};
  for (let pos = 12; pos < total;) {
    const h = rd(pos, 12), id = h.toString('latin1', 0, 4), size = h.readUInt32LE(4);
    if (id === 'LIST') {
      const kind = h.toString('latin1', 8, 12);
      for (let p = pos + 12; p < pos + 8 + size;) {
        const c = rd(p, 8), cid = c.toString('latin1', 0, 4), cs = c.readUInt32LE(4);
        if (kind === 'sdta' && cid === 'smpl') smplPos = p + 8;
        if (kind === 'pdta') pd[cid] = rd(p + 8, cs);
        p += 8 + cs + (cs & 1);
      }
    }
    pos += 8 + size + (size & 1);
  }
  const name = (b, o) => b.toString('latin1', o, o + 20).split('\0')[0].trim();
  const gens = buf => { const out = []; for (let o = 0; o < buf.length; o += 4) out.push([buf.readUInt16LE(o), buf.readInt16LE(o + 2), buf[o + 2], buf[o + 3]]); return out; };
  const bags = buf => { const out = []; for (let o = 0; o < buf.length; o += 4) out.push(buf.readUInt16LE(o)); return out; };
  const pgen = gens(pd.pgen), igen = gens(pd.igen), pbag = bags(pd.pbag), ibag = bags(pd.ibag);
  const samples = [];
  for (let o = 0; o + 46 <= pd.shdr.length; o += 46) {
    const b = pd.shdr;
    samples.push({ name: name(b, o), start: b.readUInt32LE(o + 20), end: b.readUInt32LE(o + 24), loopStart: b.readUInt32LE(o + 28), loopEnd: b.readUInt32LE(o + 32),
      rate: b.readUInt32LE(o + 36), pitch: b[o + 40], corr: b.readInt8(o + 41), type: b.readUInt16LE(o + 44) });
  }
  // zones: list of { gens: Map, range }
  const zonesOf = (bagStart, bagEnd, bagArr, genArr) => {
    const zones = [];
    for (let z = bagStart; z < bagEnd; z++) {
      const g = new Map();
      for (let k = bagArr[z]; k < bagArr[z + 1]; k++) { const [op, amt, lo, hi] = genArr[k]; g.set(op, op === 43 || op === 44 ? [lo, hi] : amt); }
      zones.push(g);
    }
    return zones;
  };
  const instruments = [];
  for (let o = 0; o + 22 <= pd.inst.length - 22; o += 22) {
    const bag = pd.inst.readUInt16LE(o + 20), next = pd.inst.readUInt16LE(o + 42);
    instruments.push({ name: name(pd.inst, o), zones: zonesOf(bag, next, ibag, igen) });
  }
  const presets = [];
  for (let o = 0; o + 38 <= pd.phdr.length - 38; o += 38) {
    const b = pd.phdr, bag = b.readUInt16LE(o + 24), next = b.readUInt16LE(o + 38 + 24);
    presets.push({ name: name(b, o), preset: b.readUInt16LE(o + 20), bank: b.readUInt16LE(o + 22), zones: zonesOf(bag, next, pbag, pgen) });
  }
  const inRange = (g, op, v) => { const r = g.get(op); return !r || (v >= r[0] && v <= r[1]); };

  // every sample zone that sounds for (preset, key, vel) with merged generators
  function regions(preset, key, vel = 100) {
    const out = [];
    let pGlobal = null; const pz = preset.zones.slice();
    if (pz.length && !pz[0].has(GEN.instrument)) pGlobal = pz.shift();
    for (const z of pz) {
      if (!inRange(z, 43, key) || !inRange(z, 44, vel) || !z.has(GEN.instrument)) continue;
      const inst = instruments[z.get(GEN.instrument)]; if (!inst) continue;
      let iGlobal = null; const iz = inst.zones.slice();
      if (iz.length && !iz[0].has(GEN.sampleID)) iGlobal = iz.shift();
      for (const y of iz) {
        if (!inRange(y, 43, key) || !inRange(y, 44, vel) || !y.has(GEN.sampleID)) continue;
        const g = new Map(Object.entries(DEFAULTS).map(([k, v]) => [+k, v]));
        if (iGlobal) for (const [k, v] of iGlobal) g.set(k, v);
        for (const [k, v] of y) g.set(k, v);
        const add = new Map(); if (pGlobal) for (const [k, v] of pGlobal) add.set(k, v); for (const [k, v] of z) add.set(k, v);
        for (const [k, v] of add) if (!NOT_ADDITIVE.has(k)) g.set(k, (g.get(k) || 0) + v);
        const s = samples[g.get(GEN.sampleID)];
        if (!s || s.type & 0x8000) continue;
        out.push({ gens: g, sample: s, sampleIndex: g.get(GEN.sampleID), inst: inst.name });
      }
    }
    // a stereo pair would play twice in a mono mix: keep left/mono halves when both exist
    const hasLeftOrMono = out.some(r => r.sample.type !== 2);
    const kept = hasLeftOrMono ? out.filter(r => r.sample.type !== 2) : out;
    // some fonts mark both halves of a stereo pair as mono: drop same-sized twins
    const seen = new Set();
    return kept.filter(r => { const k = `${r.inst}:${r.sample.end - r.sample.start}:${r.sample.rate}`; if (seen.has(k)) return false; seen.add(k); return true; });
  }
  const cache = new Map();
  function sampleData(r) {
    const g = r.gens, s = r.sample;
    const start = s.start + (g.get(0) || 0) + (g.get(4) || 0) * 32768, end = s.end + (g.get(1) || 0) + (g.get(12) || 0) * 32768;
    const ls = s.loopStart + (g.get(2) || 0) + (g.get(45) || 0) * 32768, le = s.loopEnd + (g.get(3) || 0) + (g.get(50) || 0) * 32768;
    const k = `${start}:${end}`;
    let pcm = cache.get(k);
    if (!pcm) { const b = rd(smplPos + start * 2, (end - start) * 2); pcm = new Int16Array(end - start); for (let i = 0; i < pcm.length; i++) pcm[i] = b.readInt16LE(i * 2); cache.set(k, pcm); }
    return { pcm, loopStart: ls - start, loopEnd: le - start };
  }
  const find = (bank, prog) => presets.find(p => p.bank === bank && p.preset === prog);
  return { presets, instruments, samples, regions, sampleData, find, close: () => fs.closeSync(fd) };
}
