// WiiWubble server for Node (PC, LAN, home hosting).
// - HTTP: serves the browser / phone / Quest client
// - WebSocket at /ws: browser, phone and VR clients
// - Raw TCP on PORT+1: Wii clients
// Both transports speak the same line protocol (docs/PROTOCOL.md).
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import * as W from '../shared/world.js';
import { createGame } from './core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = +(process.env.PORT || 8080);
const TCP_PORT = +(process.env.TCP_PORT || PORT + 1);
const DATA = process.env.DATA_DIR || path.join(ROOT, 'data');
const SEED = +(process.env.SEED || 1337);
fs.mkdirSync(DATA, { recursive: true });

const load = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')); } catch { return d; } };
const writeJson = (f, obj) => { fs.writeFileSync(path.join(DATA, f + '.tmp'), JSON.stringify(obj)); fs.renameSync(path.join(DATA, f + '.tmp'), path.join(DATA, f)); };

const game = createGame({
  seed: SEED,
  accounts: load('accounts.json', {}),
  world: load('world.json', undefined),
  hashPass: (pw, salt) => crypto.pbkdf2Sync(pw, salt, 20000, 32, 'sha256').toString('hex'),
  randomHex: n => crypto.randomBytes(n).toString('hex'),
  onDirty: () => save(),
});
function save() { const s = game.snapshot(); writeJson('accounts.json', s.accounts); writeJson('world.json', s.world); }
setInterval(save, 30000);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { save(); process.exit(0); });
setInterval(game.gameTick, W.TICK_MS);

// ------------------------------------------------------------------ HTTP + WebSocket
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.glb': 'model/gltf-binary', '.svg': 'image/svg+xml', '.md': 'text/plain' };
const ROUTES = [['/shared/', 'shared'], ['/three/', 'node_modules/three'], ['/assets/', 'assets'], ['/', 'client']];
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (url === '/status') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ players: [...game.players.values()].filter(p => p.account).map(p => ({ name: p.name, platform: p.platform })), tick: game.tick })); }
  const [prefix, dir] = ROUTES.find(([pre]) => url.startsWith(pre));
  const base = path.join(ROOT, dir);
  let file = path.join(base, url.slice(prefix.length) || 'index.html');
  if (!file.startsWith(base)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(data);
  });
});
const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (ws, req) => {
  const p = game.makePlayer(s => ws.readyState === 1 && ws.send(s), () => ws.close(), req.socket.remoteAddress);
  ws.on('message', d => String(d).split('\n').forEach(l => game.onLine(p, l)));
  ws.on('close', () => game.logout(p));
  ws.on('error', () => {});
});
server.listen(PORT, () => console.log(`WiiWubble server: http://localhost:${PORT}  (Wii TCP on ${TCP_PORT})  seed ${SEED}  spawn ${game.SPAWN}`));

// ------------------------------------------------------------------ raw TCP for the Wii
net.createServer(sock => {
  sock.setNoDelay(true);
  let buf = '';
  const p = game.makePlayer(s => sock.writable && sock.write(s), () => sock.destroy(), sock.remoteAddress);
  p.platform = 'wii';
  sock.on('data', d => { buf += d.toString('utf8'); let i; while ((i = buf.indexOf('\n')) >= 0) { game.onLine(p, buf.slice(0, i)); buf = buf.slice(i + 1); } if (buf.length > 4096) sock.destroy(); });
  sock.on('close', () => game.logout(p));
  sock.on('error', () => {});
}).listen(TCP_PORT);
