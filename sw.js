// Network-first app shell. Plans and private entries are stored in the browser, outside this cache.
const SCOPE = self.registration.scope;
const CACHE_PREFIX = `tfu-shell:${new URL(SCOPE).pathname}:`;
const CACHE = `${CACHE_PREFIX}v35`;
const SHELL = new Set([
  './', './index.html', './manifest.webmanifest',
  './css/app.css', './css/garden.css', './css/tokens.css', './css/base.css',
  './js/dom.js', './js/store.js', './js/app.js', './js/today.js', './js/plans.js',
  './js/garden.js', './js/reminders.js', './js/sheets.js', './js/settings.js', './js/review.js',
  './assets/icon-192.png', './assets/icon-512.png', './assets/icon-maskable-512.png',
  './assets/apple-touch-icon.png', './assets/dusk-desk.jpg', './assets/mark.png',
  './assets/fonts/geist-sans.woff2', './assets/fonts/geist-mono.woff2',
].map((path) => new URL(path, SCOPE).href));

self.addEventListener('install', (event) => {
  // Keep the previous worker active if the complete shell cannot be installed.
  event.waitUntil(caches.open(CACHE).then(async (cache) => {
    await cache.addAll([...SHELL]);
    await self.skipWaiting();
  }));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function loadShell(request, key) {
  const cache = await caches.open(CACHE).catch(() => null);
  let response;
  try { response = await fetch(request); }
  catch { /* Use the installed shell when the network is unavailable. */ }
  if (response?.ok && cache && response.url.startsWith(SCOPE)) {
    await cache.put(key, response.clone()).catch(() => {});
  }
  if (response && response.status < 500) return response;
  const cached = cache ? await cache.match(key).catch(() => null) : null;
  return cached || response || Response.error();
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  url.search = '';
  url.hash = '';
  if (request.method !== 'GET' || !SHELL.has(url.href)) return;
  event.respondWith(loadShell(request, url.href));
});

// Clicking a notification shown by the service worker (Android) opens or focuses the app on Today.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const today = new URL('#/today', SCOPE).href;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (wins) => {
    const win = wins.find((client) => client.url.startsWith(SCOPE));
    if (!win) return self.clients.openWindow(today);
    const moved = await win.navigate(today).catch(() => null);
    return (moved || win).focus();
  }));
});
