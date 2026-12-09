// Wii <-> online server bridge.
// The Wii speaks plain TCP; Cloudflare only takes WebSockets. Run this on any PC on the same
// network as your Wii and point the Wii at this PC's IP (port 8081):
//   node tools/wii-bridge.js wss://wiiwubble.zacee.party/ws
import net from 'node:net';
import os from 'node:os';
import WebSocket from 'ws';

const target = process.argv[2] || 'ws://localhost:8080/ws';
const PORT = +(process.env.PORT || 8081);
net.createServer(sock => {
  sock.setNoDelay(true);
  const ws = new WebSocket(target);
  const pending = [];
  let buf = '';
  ws.on('open', () => { for (const l of pending) ws.send(l); pending.length = 0; });
  ws.on('message', d => { if (sock.writable) sock.write(String(d).endsWith('\n') ? String(d) : d + '\n'); });
  ws.on('close', () => sock.destroy());
  ws.on('error', e => { console.error('server:', e.message); sock.destroy(); });
  sock.on('data', d => {
    buf += d.toString('utf8'); let i;
    while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); ws.readyState === 1 ? ws.send(line) : pending.push(line); }
  });
  sock.on('close', () => ws.close());
  sock.on('error', () => ws.close());
  console.log('Wii connected from', sock.remoteAddress);
}).listen(PORT, () => {
  const ips = Object.values(os.networkInterfaces()).flat().filter(i => i && i.family === 'IPv4' && !i.internal).map(i => i.address);
  console.log(`Wii bridge listening on ${ips.join(', ')} port ${PORT} -> ${target}`);
  console.log('Put one of those IPs in sd:/apps/wiiwubble/config.txt on the Wii.');
});
