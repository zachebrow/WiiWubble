// Scripted bot: registers, walks to the nearest tree, chops, builds, checks the Wii TCP port.
import WebSocket from 'ws';
import net from 'node:net';
import * as W from '../shared/world.js';
const url = process.argv[2] || 'ws://localhost:8080/ws';
const name = 'bot' + Math.floor(Math.random() * 9999);
const ws = new WebSocket(url);
const log = []; let me = null, seed, pos;
const send = s => ws.send(s);
ws.on('open', () => { send('HELLO 1 test'); send(`REG ${name} secret12`); });
ws.on('message', d => String(d).split('\n').filter(Boolean).forEach(l => {
  const a = l.split(' ');
  if (a[0] === 'WELCOME') { me = a[1]; seed = +a[2]; }
  if (a[0] === 'P' && a[1] === me) pos = [+a[2], +a[3]];
  if (['MSG', 'ERR', 'S', 'INV', 'B', 'WELCOME'].includes(a[0]) || (a[0] === 'P' && a[1] === me)) log.push(l.slice(0, 110));
}));
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  await wait(1500);
  console.log('me', me, 'pos', pos);
  // nearest tree
  let best = null;
  for (let dy = -15; dy <= 15; dy++) for (let dx = -15; dx <= 15; dx++) if (W.nodeAt(pos[0] + dx, pos[1] + dy, seed) === W.NODE.TREE) { const d = Math.abs(dx) + Math.abs(dy); if (!best || d < best[2]) best = [pos[0] + dx, pos[1] + dy, d]; }
  console.log('tree at', best);
  send(`ACT ${best[0]} ${best[1]}`);
  await wait(15000);
  send(`BUILD campfire ${pos[0] + 1} ${pos[1]} 0`);
  send('CHAT hello from the smoke test');
  await wait(1500);
  console.log(log.filter(l => !l.startsWith('S ') || l.includes(' 4 ')).join('\n'));
  // Wii TCP
  const s = net.connect(+(process.argv[3] || 8081), 'localhost', () => s.write(`HELLO 1 wii\nLOGIN ${name} secret12\n`));
  let got = ''; s.on('data', d => got += d);
  await wait(1000); console.log('TCP got', got.split('\n').slice(0, 3).join(' | '), '... lines:', got.split('\n').length);
  s.destroy(); ws.close(); process.exit(0);
})();
