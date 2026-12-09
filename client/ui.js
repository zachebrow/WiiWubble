// HUD and menus (DOM). Every button carries data-nav so controllers can move between them.
import * as W from './shared/world.js';
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function initUI(G) {
  const ui = { tab: 'pack', invMode: 'use', craftFilter: null };
  G.ui = ui;

  // ---------------- login
  const defServer = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
  $('lserver').value = localStorage.getItem('ww_server') || defServer;
  // builds for GitHub Pages ship a config.json naming the online server
  fetch('config.json').then(r => r.ok ? r.json() : {}).then(c => { if (c.server && !localStorage.getItem('ww_server')) $('lserver').value = c.server; }).catch(() => {});
  $('lname').value = localStorage.getItem('ww_name') || '';
  const go = reg => {
    const n = $('lname').value.trim(), p = $('lpass').value;
    if (!n || !p) { $('lerr').textContent = 'Enter a name and password.'; return; }
    localStorage.setItem('ww_server', $('lserver').value); localStorage.setItem('ww_name', n);
    $('lerr').textContent = 'Connecting…';
    G.connect($('lserver').value, () => G.send(`${reg ? 'REG' : 'LOGIN'} ${n} ${p}`));
  };
  $('blogin').onclick = () => go(false);
  $('breg').onclick = () => go(true);
  $('lpass').onkeydown = e => { if (e.key === 'Enter') go(false); };

  // ---------------- chat
  ui.chat = (text, who) => {
    const d = document.createElement('div');
    if (who === 'sys' || who === 'game') { d.className = who; d.textContent = text; }
    else d.innerHTML = `<b>${esc(who)}:</b> ${esc(text)}`;
    $('chatlog').appendChild(d);
    while ($('chatlog').children.length > 40) $('chatlog').firstChild.remove();
  };
  $('chatin').onkeydown = e => {
    e.stopPropagation();
    if (e.key === 'Enter') { const t = $('chatin').value.trim(); if (t) G.send('CHAT ' + t); $('chatin').value = ''; $('chatin').blur(); }
    if (e.key === 'Escape') $('chatin').blur();
  };

  // ---------------- vitals
  ui.vitals = () => {
    const v = G.vitals, set = (cls, val, max, txt) => { const b = document.querySelector('.bar.' + cls); b.querySelector('i').style.width = Math.max(0, Math.min(100, val / max * 100)) + '%'; b.querySelector('span').textContent = txt; };
    set('hp', v.hp, v.max, `${v.hp}/${v.max}`); set('food', v.hunger, 100, v.hunger + '%'); set('stam', v.stam, 100, v.stam + '%');
    $('weight').textContent = `Pack ${v.weight} kg${v.weight > 28 ? ' — too heavy to run!' : ''}`;
    $('brun').textContent = v.run ? 'Running' : 'Walking'; $('brun').classList.toggle('on', v.run);
  };
  $('brun').onclick = () => G.send('RUN ' + (G.vitals.run ? 0 : 1));

  // ---------------- tabs
  document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => ui.openTab(b.dataset.tab));
  ui.openTab = t => { ui.tab = t; document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t)); render(); };
  ui.refresh = t => { if (t === ui.tab || (ui.tab === 'bank' && t === 'pack') || (ui.tab === 'shop' && t === 'pack')) render(); };

  const icon = id => { const it = G.items[id] || { color: '#f0f', name: id }; return `<span class="ic" style="background:${it.color}"></span>`; };
  const name = id => G.items[id]?.name || id;
  const have = id => G.inv.reduce((a, s) => a + (s && s.i === id ? s.n : 0), 0);

  function slotHtml(s, i, extra = '') {
    if (!s) return `<button class="slot" data-nav data-slot="${i}" ${extra}></button>`;
    return `<button class="slot" data-nav data-slot="${i}" title="${esc(name(s.i))}">${icon(s.i)}${s.n > 1 ? `<span class="n">${s.n}</span>` : ''}<span class="nm">${esc(name(s.i))}</span></button>`;
  }
  function invClick(i) {
    const s = G.inv[i]; if (!s) return;
    if (ui.tab === 'bank') return G.send(`BANK DEP ${i}`);
    if (ui.tab === 'shop') return G.send(`SHOP SELL ${i}`);
    if (ui.invMode === 'drop') return G.send(`DROP ${i}`);
    if (ui.invMode === 'give') {
      const me = G.ents.get(G.me);
      const near = [...G.ents.values()].find(e => e.kind === 'player' && e.id !== G.me && Math.max(Math.abs(e.x - me.x), Math.abs(e.y - me.y)) <= 2);
      if (!near) return ui.chat('Stand next to a player to give them items.', 'game');
      return G.send(`GIVE ${near.id} ${i}`);
    }
    const it = G.items[s.i];
    if (it && (it.heal || it.food)) return G.send(`EAT ${i}`);
    if (W.GEAR[s.i]) return G.send(`WIELD ${i}`);
    if (/logs/.test(s.i)) return G.send(`LIGHT ${i}`);
    ui.chat(`${name(s.i)}: use it in the Craft or Build tab.`, 'game');
  }
  ui.invClick = invClick;

  function render() {
    const body = $('tabbody'); let h = '';
    if (ui.tab === 'pack' || ui.tab === 'bank' || ui.tab === 'shop') {
      if (ui.tab === 'pack') h += `<div class="modes">${['use', 'drop', 'give'].map(m => `<button data-nav data-mode="${m}" class="${ui.invMode === m ? 'on' : ''}">${m[0].toUpperCase() + m.slice(1)}</button>`).join('')}</div>`;
      if (ui.tab === 'bank') {
        h += `<div class="modes"><b>Bank</b> — click to take out</div><div class="inv">${(G.bank || []).map((e, i) => `<button class="slot" data-nav data-bank="${i}">${icon(e.i)}<span class="n">${e.n}</span><span class="nm">${esc(name(e.i))}</span></button>`).join('') || '<i>Empty</i>'}</div><div class="modes" style="margin-top:6px"><b>Pack</b> — click to deposit</div>`;
      }
      if (ui.tab === 'shop') {
        h += `<div class="modes"><b>Trader</b> — buy</div><div class="list">${Object.entries(G.shop).map(([id, p]) => `<button data-nav data-buy="${id}">${esc(name(id))} <small>${p} coins</small></button>`).join('')}</div><div class="modes"><b>Pack</b> — click to sell</div>`;
      }
      h += `<div class="inv">${Array.from({ length: 28 }, (_, i) => slotHtml(G.inv[i], i)).join('')}</div>`;
    } else if (ui.tab === 'gear') {
      h += '<div class="list">' + ['weapon', 'shield', 'body'].map(s => `<button data-nav data-unwield="${s}">${s}: ${G.gear[s] ? esc(name(G.gear[s])) : '<i>empty</i>'}</button>`).join('') + '</div>';
      const g = Object.values(G.gear).reduce((a, id) => { const d = W.GEAR[id]; if (d) { a[0] += d[1]; a[1] += d[2]; a[2] += d[3]; } return a; }, [0, 0, 0]);
      h += `<p>Attack +${g[0]} · Strength +${g[1]} · Defence +${g[2]}</p><p style="font-size:11px;color:#b9a8e0">Click a weapon or armour in your pack to wear it.</p>`;
    } else if (ui.tab === 'skills') {
      const total = G.skills.reduce((a, s) => a + s[0], 0);
      h += `<div class="skills">${W.SKILLS.map((s, i) => `<div title="${G.skills[i][1]} xp">${s}<b>${G.skills[i][0]}</b></div>`).join('')}</div><p>Total level: ${total}</p>`;
    } else if (ui.tab === 'craft') {
      h += `<div class="modes">${['all', 'workbench', 'furnace', 'anvil', 'fire'].map(f => `<button data-nav data-cf="${f}" class="${(ui.craftFilter || 'all') === f ? 'on' : ''}">${f}</button>`).join('')}</div><div class="list">`;
      for (const [id, r] of Object.entries(G.recipes)) {
        if (ui.craftFilter && ui.craftFilter !== 'all' && r.station !== ui.craftFilter) continue;
        const ok = r.ins.every(([i, n]) => have(i) >= n) && G.skills[r.skill][0] >= r.lvl;
        h += `<button data-nav data-craft="${id}" ${ok ? '' : 'class="dim" style="opacity:.55"'}>${esc(r.name)}<small>${r.ins.map(([i, n]) => n + '× ' + esc(name(i))).join(', ')} · ${W.SKILLS[r.skill]} ${r.lvl}${r.station ? ' · at ' + r.station : ''}</small></button>`;
      }
      h += '</div>';
    } else if (ui.tab === 'build') {
      h += `<div class="modes"><button data-nav data-rot>Rotate ↻</button><button data-nav data-demolish class="${G.demolish ? 'on' : ''}">Take down</button><button data-nav data-cancel>Stop</button></div><div class="list">`;
      for (const [id, b] of Object.entries(G.builds)) {
        const ok = b.cost.every(([i, n]) => have(i) >= n) && G.skills[W.SK.CONSTRUCTION][0] >= b.lvl;
        h += `<button data-nav data-build="${id}" class="${G.buildMode === id ? 'on' : ''}" ${ok ? '' : 'style="opacity:.55"'}>${esc(b.name)}<small>${b.cost.map(([i, n]) => n + '× ' + esc(name(i))).join(', ')} · Construction ${b.lvl}</small></button>`;
      }
      h += '</div><p style="font-size:11px;color:#b9a8e0">Needs a hammer. Pick a building, then click the ground near you.</p>';
    } else if (ui.tab === 'opts') {
      const s = G.settings;
      h += `<div class="opts">
        <label>Resolution <select data-nav id="ores">${[200, 240, 360, 480].map(r => `<option ${s.res == r ? 'selected' : ''}>${r}</option>`).join('')}</select></label>
        <label><input type="checkbox" data-nav id="owob" ${s.wobble ? 'checked' : ''}> Vertex wobble</label>
        <label><input type="checkbox" data-nav id="odit" ${s.dither ? 'checked' : ''}> Dithering</label>
        <label>View distance <input type="range" data-nav id="oview" min="16" max="48" value="${s.viewR}"></label>
        <hr><b>Sound</b>
        <label>Music <input type="range" data-nav id="omus" min="0" max="1" step="0.05" value="${s.music ?? 0.5}"></label>
        <label>Sound effects <input type="range" data-nav id="osfx" min="0" max="1" step="0.05" value="${s.sfx ?? 0.8}"></label>
        <hr><b>VR tabletop</b>
        <label>Play area height <span id="vh">${s.vrHeight.toFixed(2)} m</span><input type="range" data-nav id="ovh" min="0" max="1.4" step="0.01" value="${s.vrHeight}"></label>
        <label>Play area radius <span id="vr">${s.vrRadius.toFixed(2)} m</span><input type="range" data-nav id="ovr" min="0.15" max="2.5" step="0.01" value="${s.vrRadius}"></label>
        <label>Tiles across radius <input type="range" data-nav id="ovt" min="5" max="40" value="${s.vrTiles}"></label>
        <p style="font-size:11px;color:#b9a8e0">In VR you can also draw the play area on your floor or table with the trigger.</p>
        <button data-nav id="ologout">Log out</button></div>`;
    }
    body.innerHTML = h;
    // wire up
    body.querySelectorAll('[data-slot]').forEach(b => b.onclick = () => invClick(+b.dataset.slot));
    body.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { ui.invMode = b.dataset.mode; render(); });
    body.querySelectorAll('[data-bank]').forEach(b => b.onclick = () => G.send(`BANK WD ${b.dataset.bank} 1`));
    body.querySelectorAll('[data-buy]').forEach(b => b.onclick = () => G.send(`SHOP BUY ${b.dataset.buy} 1`));
    body.querySelectorAll('[data-unwield]').forEach(b => b.onclick = () => G.send(`UNWIELD ${b.dataset.unwield}`));
    body.querySelectorAll('[data-cf]').forEach(b => b.onclick = () => { ui.craftFilter = b.dataset.cf; render(); });
    body.querySelectorAll('[data-craft]').forEach(b => b.onclick = () => G.send(`CRAFT ${b.dataset.craft} 28`));
    body.querySelectorAll('[data-build]').forEach(b => b.onclick = () => { G.buildMode = G.buildMode === b.dataset.build ? null : b.dataset.build; G.demolish = false; render(); ui.mode(); });
    const q = s => body.querySelector(s);
    if (q('[data-rot]')) q('[data-rot]').onclick = () => { G.buildRot = (G.buildRot + 1) & 3; };
    if (q('[data-demolish]')) q('[data-demolish]').onclick = () => { G.demolish = !G.demolish; G.buildMode = null; render(); ui.mode(); };
    if (q('[data-cancel]')) q('[data-cancel]').onclick = () => ui.cancelModes();
    if (q('#ores')) {
      const s = G.settings, save = () => { G.saveSettings(); G.resize(); };
      q('#ores').onchange = e => { s.res = +e.target.value; save(); };
      q('#owob').onchange = e => { s.wobble = e.target.checked; save(); };
      q('#odit').onchange = e => { s.dither = e.target.checked; G.applyDither?.(); save(); };
      q('#oview').oninput = e => { s.viewR = +e.target.value; save(); };
      q('#ovh').oninput = e => { s.vrHeight = +e.target.value; q('#vh').textContent = s.vrHeight.toFixed(2) + ' m'; G.saveSettings(); };
      q('#ovr').oninput = e => { s.vrRadius = +e.target.value; q('#vr').textContent = s.vrRadius.toFixed(2) + ' m'; G.saveSettings(); };
      q('#ovt').oninput = e => { s.vrTiles = +e.target.value; G.saveSettings(); };
      q('#omus').oninput = e => { s.music = +e.target.value; G.audio?.applyVolumes(); G.saveSettings(); };
      q('#osfx').oninput = e => { s.sfx = +e.target.value; G.audio?.applyVolumes(); G.saveSettings(); };
      q('#ologout').onclick = () => location.reload();
    }
    G.input?.navRefresh();
  }
  ui.render = render;
  ui.cancelModes = () => { G.buildMode = null; G.demolish = false; if (ui.tab === 'build') render(); ui.mode(); };
  ui.mode = () => { $('modeline').textContent = G.buildMode ? `Building: ${G.builds[G.buildMode]?.name} — R rotates, Esc stops` : G.demolish ? 'Take down mode — click your building, Esc stops' : ''; };

  // ---------------- minimap
  const mm = $('minimap'), mg = mm.getContext('2d');
  let mmKey = '', mmImg = null;
  ui.frame = now => {
    $('clock').textContent = G.clockText || '';
    const me = G.ents.get(G.me); if (!me) return;
    const R = 32, k = me.x + ',' + me.y;
    if (k !== mmKey) {
      mmKey = k; mmImg = mg.createImageData(R * 2, R * 2);
      for (let y = 0; y < R * 2; y++) for (let x = 0; x < R * 2; x++) {
        const tx = me.x - R + x, ty = me.y - R + y;
        let c = W.TILE_COLORS[W.tileType(tx, ty, G.seed)];
        const n = W.nodeAt(tx, ty, G.seed);
        if (n === W.NODE.TREE || n === W.NODE.OAK) c = [0x20, 0x50, 0x18];
        else if (n && n !== W.NODE.FISH && n !== W.NODE.BUSH) c = [0x60, 0x58, 0x50];
        if (G.buildings.has(tx + ',' + ty)) c = [0xc0, 0x90, 0x50];
        mmImg.data.set([c[0], c[1], c[2], 255], (y * R * 2 + x) * 4);
      }
    }
    mg.putImageData(mmImg, 0, 0);
    mg.save(); mg.scale(2, 2); mg.drawImage(mm, 0, 0, R * 2, R * 2, 0, 0, R * 2, R * 2); mg.restore();
    for (const e of G.ents.values()) {
      const x = (e.x - me.x + R) * 2, y = (e.y - me.y + R) * 2;
      if (x < 0 || y < 0 || x > 128 || y > 128 || e.dead) continue;
      mg.fillStyle = e.id === G.me ? '#fff' : e.kind === 'player' ? '#4af' : e.kind === 'trader' ? '#fd4' : '#f44';
      mg.fillRect(x - 1, y - 1, 3, 3);
    }
  };

  ui.openTab('pack');
  return ui;
}
