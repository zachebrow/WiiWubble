// Offline cache for the app shell so the installed app (phone / Quest) starts without the network.
const CACHE = 'wiiwubble-v2';
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(['./', 'index.html', 'style.css', 'main.js', 'ps1.js', 'ui.js', 'input.js', 'xr.js', 'models.js', 'audio.js', 'shared/audio-render.js', 'assets/audio/bank.bin']).catch(() => {}))));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.location.origin)) return;
  e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request)));
});
