// WiiWubble on Cloudflare: one Durable Object runs the whole world (same game core as
// the Node server). The Worker also serves the web client from static assets.
//   wss://<worker>/ws   -> game connection (browser, phone, Quest, and Wii via tools/wii-bridge.js)
//   https://<worker>/   -> the game client
import { DurableObject } from 'cloudflare:workers';
import crypto from 'node:crypto';
import { createGame } from '../server/core.js';
import * as W from '../shared/world.js';

export class GameWorld extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.timer = null; this.n = 0;
    ctx.blockConcurrencyWhile(async () => {
      const accounts = {};
      for (const [k, v] of await ctx.storage.list({ prefix: 'acc:' })) accounts[k.slice(4)] = v;
      const world = await ctx.storage.get('world');
      this.game = createGame({
        seed: +(env.SEED || 1337), accounts, world,
        hashPass: (pw, salt) => crypto.pbkdf2Sync(pw, salt, 20000, 32, 'sha256').toString('hex'),
        randomHex: n => crypto.randomBytes(n).toString('hex'),
        onDirty: () => this.save(),
      });
    });
  }

  async save() {
    const { accounts, world } = this.game.snapshot();
    const entries = Object.entries(accounts).map(([k, v]) => ['acc:' + k, v]);
    for (let i = 0; i < entries.length; i += 100) await this.ctx.storage.put(Object.fromEntries(entries.slice(i, i + 100)));
    await this.ctx.storage.put('world', world);
  }

  async fetch(request) {
    if (new URL(request.url).pathname === '/status') {
      const players = [...this.game.players.values()].filter(p => p.account).map(p => ({ name: p.name, platform: p.platform }));
      return Response.json({ players, tick: this.game.tick });
    }
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    const p = this.game.makePlayer(line => { try { server.send(line); } catch {} }, () => { try { server.close(); } catch {} }, request.headers.get('CF-Connecting-IP') || '');
    server.addEventListener('message', e => String(e.data).split('\n').forEach(l => this.game.onLine(p, l)));
    const bye = () => { this.game.logout(p); if (!this.game.players.size) { clearInterval(this.timer); this.timer = null; this.save(); } };
    server.addEventListener('close', bye);
    server.addEventListener('error', bye);
    if (!this.timer) this.timer = setInterval(() => { this.game.gameTick(); if (++this.n % 50 === 0) this.save(); }, W.TICK_MS);
    return new Response(null, { status: 101, webSocket: client });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/ws' || url.pathname === '/status') {
      const stub = env.WORLD.get(env.WORLD.idFromName('main'));
      return stub.fetch(request);
    }
    return env.ASSETS.fetch(request);
  },
};
