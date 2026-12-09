// Music and sound effects. Everything is rendered in the browser from assets/audio/bank.bin
// (instrument samples + note lists made by tools/make-audio.js), so loops are gapless and
// the download stays around 1 MB.
import { parseBank, renderSound } from './shared/audio-render.js';

const RATE = 32000;

export function initAudio(G) {
  const S = G.settings;
  if (S.music === undefined) S.music = 0.5;
  if (S.sfx === undefined) S.sfx = 0.8;
  const A = { ctx: null, bank: null, buffers: new Map(), music: null, want: null, ready: false };
  let master, musicBus, sfxBus, loading = null;

  function unlock() {
    if (!A.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      A.ctx = new AC();
      master = A.ctx.createGain(); master.connect(A.ctx.destination);
      musicBus = A.ctx.createGain(); musicBus.connect(master);
      sfxBus = A.ctx.createGain(); sfxBus.connect(master);
      applyVolumes();
      loading = fetch('assets/audio/bank.bin').then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
        .then(b => { A.bank = parseBank(b); A.ready = true; if (A.want) setMusic(A.want, true); })
        .catch(e => console.warn('sound bank not loaded', e));
    }
    if (A.ctx.state === 'suspended') A.ctx.resume();
  }
  for (const ev of ['pointerdown', 'keydown', 'touchend']) addEventListener(ev, unlock, { capture: true });
  A.unlock = unlock;

  function applyVolumes() { if (!musicBus) return; musicBus.gain.value = S.music * S.music; sfxBus.gain.value = S.sfx * S.sfx; }
  A.applyVolumes = applyVolumes;

  function buffer(name) {
    if (!A.ready) return null;
    let b = A.buffers.get(name); if (b) return b;
    const idx = A.bank.byName[name]; if (idx === undefined) return null;
    const data = renderSound(A.bank, idx, RATE);
    b = A.ctx.createBuffer(1, data.length, RATE); b.copyToChannel(data, 0);
    A.buffers.set(name, b); return b;
  }

  // play an effect; (x, y) = world tile for distance fall-off from the local player
  A.play = (name, vol = 1, x, y) => {
    if (!A.ready || !S.sfx) return;
    if (x !== undefined) {
      const me = G.ents.get(G.me); if (me) { const d = Math.hypot(me.x - x, me.y - y); if (d > 14) return; vol *= Math.max(0, 1 - d / 14); }
    }
    const b = buffer(name); if (!b || vol <= 0.01) return;
    const src = A.ctx.createBufferSource(), g = A.ctx.createGain();
    src.buffer = b; src.playbackRate.value = 0.96 + Math.random() * 0.08; g.gain.value = vol;
    src.connect(g).connect(sfxBus); src.start();
  };

  // cross-fade to another looping track
  function setMusic(name, force) {
    if (A.want === name && !force) return;
    A.want = name;
    if (!A.ready) return;
    const t = A.ctx.currentTime;
    if (A.music) { const old = A.music; old.g.gain.setTargetAtTime(0, t, 0.6); old.src.stop(t + 4); A.music = null; }
    if (!name) return;
    const b = buffer(name); if (!b) return;
    const src = A.ctx.createBufferSource(), g = A.ctx.createGain();
    src.buffer = b; src.loop = true; g.gain.value = 0; g.gain.setTargetAtTime(1, t, 0.8);
    src.connect(g).connect(musicBus); src.start(t);
    A.music = { name, src, g };
  }
  A.setMusic = setMusic;

  // pick the track from game state once a second
  A.lastFight = -1e9;
  setInterval(() => {
    if (!G.me) return setMusic('title');
    if (performance.now() - A.lastFight < 9000) return setMusic('combat');
    setMusic(G.isNight ? 'night' : 'day');
  }, 1000);

  // ------------------------------------------------------------ game events -> sounds
  const SKILL_SOUND = { Fishing: 'splash', Cooking: 'sizzle', Firemaking: 'fire', Crafting: 'craft', Foraging: 'pick', Construction: null, Smithing: 'smith' };
  A.onSkill = (skillName, gained) => { if (gained && SKILL_SOUND[skillName]) A.play(SKILL_SOUND[skillName], 0.8); };
  // animation swing hits (called from the animation loop for every entity)
  const SWING_SOUND = { chop: 'chop', mine: 'mine', smith: 'smith', build: 'build', attack: 'swing' };
  A.onSwing = (e, anim) => { const s = SWING_SOUND[anim]; if (s) A.play(s, e.id === G.me ? 0.7 : 0.5, e.x, e.y); };
  // wrap outgoing commands for instant feedback
  const send = G.send;
  G.send = line => {
    const cmd = line.split(' ', 1)[0];
    const s = { EAT: 'eat', WIELD: 'equip', UNWIELD: 'equip', DROP: 'drop', LIGHT: 'fire', GIVE: 'drop' }[cmd];
    if (s) A.play(s, 0.8);
    if (cmd === 'SHOP') A.play('coin', 0.8);
    send(line);
  };
  // soft click for every menu button
  addEventListener('click', e => { if (e.target.closest?.('button, select, input[type=checkbox]')) A.play('click', 0.6); }, true);

  return A;
}
