// Keeps the whole app on the phone so it opens with no signal.
// VERSION is filled in by desk/build_phone.py whenever a file changes.
const VERSION = '32b86d545b';
const NAME = 'asbuilt-app-' + VERSION;
const FILES = ['./', 'style.css', 'core.js', 'walk.js', 'draw.js', 'team.js', 'desk.js', 'online.js', 'app.js', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png', 'sample.json', 'inter.woff2'];

self.addEventListener('install', e => {
  // all or nothing: if one file fails, the old version stays in charge
  e.waitUntil(caches.open(NAME).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('asbuilt-app-') && k !== NAME).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('message', e => { if (e.data === 'update') self.skipWaiting(); });
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || !url.href.startsWith(self.registration.scope)) return;
  const want = e.request.mode === 'navigate' ? './' : e.request;
  e.respondWith(caches.open(NAME).then(c => c.match(want, { ignoreSearch: true })).then(hit => hit || fetch(e.request)));
});
