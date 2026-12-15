'use strict';

/* Offline-stöd.
   Strategi: nätverket först (med kort timeout), annars sparad kopia.
   → Ny version syns direkt när du har nät, och appen fungerar ändå offline i garaget.
   Byt CACHE-namnet bara om du vill tömma allt sparat och börja om. */

const CACHE = 'traning-v15';
// Med en sparad kopia väntar vi högst så här länge på nätet (dålig täckning i garaget).
const NETWORK_TIMEOUT_MS = 1500;
const ASSETS = [
  './',
  './index.html',
  './style.css',
  './figures.js',
  './library.js',
  './fonts/space-grotesk.woff2',
  './app.js',
  './manifest.webmanifest',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  // cache: 'reload' = hämta från servern, inte från webbläsarens egen HTTP-cache
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('traning-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  const scopePath = new URL(self.registration.scope).pathname;
  if (url.origin !== self.location.origin || !url.pathname.startsWith(scopePath)) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);

    // 'no-cache' = fråga alltid servern om filen ändrats (billigt, svarar 304 om inte)
    const network = fetch(req, { cache: 'no-cache' }).then((res) => {
      if (res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    });

    // Utan nät: använd den sparade kopian direkt i stället för att vänta ut tidsgränsen
    const offline = self.navigator && self.navigator.onLine === false;
    const timeout = new Promise((resolve) => setTimeout(resolve, offline ? 0 : NETWORK_TIMEOUT_MS, null));
    try {
      const res = await Promise.race([network, timeout]);
      if (res) return res;
    } catch { /* offline */ }

    const cached = await cache.match(req, { ignoreSearch: true })
      || (req.mode === 'navigate' ? await cache.match('./index.html') : null);
    if (cached) return cached;
    try { return await network; } catch { return Response.error(); }
  })());
});
