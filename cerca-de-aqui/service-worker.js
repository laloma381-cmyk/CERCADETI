const VERSION = '20261204-13';
const CACHE = `cerca-de-ti-shell-${VERSION}`;
const TILE_CACHE = 'cerca-de-ti-tiles-v3';
const APP_SCOPE = self.registration.scope;
const APP_INDEX = new URL("./index.html", APP_SCOPE).href;
const SHELL_PATHS = [
  './',
  './index.html',
  './anunciate.html',
  './privacidad.html',
  './terminos.html',
  './cookies.html',
  './aviso-legal.html',
  './publicidad.html',
  './geolocalizacion.html',
  './manifest.webmanifest',
  './icon.svg',
  './apple-touch-icon.png',
  './pwa-192x192.png',
  './pwa-512x512.png',
  './pwa-maskable-512x512.png',
  './redesign.css',
  './app-config.js',
  './legal-config.js',
  './supabase-client.js',
  './search-utils.js',
  './map.js',
  './ads-config.js',
  './ads.js',
  './cookies-banner.js',
  './pwa.js',
  './directory.js',
  './admin.js'
];
const SHELL_URLS = SHELL_PATHS.map((path) => new URL(path, APP_SCOPE).href);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then(async (cache) => {
        const results = await Promise.allSettled(SHELL_URLS.map((url) => cache.add(url)));
        const failed = results.filter((result) => result.status === 'rejected');
        if (failed.length) {
          console.warn('Algunos recursos no pudieron guardarse para uso sin conexión:', failed.length);
        }
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) =>
          (key.startsWith('cerca-de-ti-shell-') && key !== CACHE) ||
          (key.startsWith('cerca-de-ti-tiles-') && key !== TILE_CACHE)
        )
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  const apiPath = new URL('./api/', APP_SCOPE).pathname;
  const downloadPath = new URL('./download/', APP_SCOPE).pathname;

  // API requests and downloads must always reach their real server.
  if (url.origin === self.location.origin &&
      (url.pathname.startsWith(apiPath) || url.pathname.startsWith(downloadPath))) return;

  // Map tiles: return a cached tile immediately and refresh it in the background.
  if (url.hostname === 'tiles.openfreemap.org' ||
      url.hostname.includes('basemaps.cartocdn.com') ||
      url.hostname === 'tile.openstreetmap.org' ||
      url.hostname.endsWith('.tile.openstreetmap.org') ||
      url.hostname === 'tile.openstreetmap.de' ||
      url.hostname === 'tiles.maps.eox.at') {
    event.respondWith(
      caches.open(TILE_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const refresh = fetch(request).then((response) => {
          if (response.ok) cache.put(request, response.clone());
          return response;
        }).catch(() => cached);
        return cached || refresh;
      })
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(new Request(request, { cache: 'no-store' }))
        .then((response) => {
          if (response.ok) caches.open(CACHE).then((cache) => cache.put(request, response.clone()));
          return response;
        })
        .catch(async () => (await caches.match(request)) ||
          (await caches.match(APP_INDEX)) ||
          new Response('Estás sin conexión. Vuelve a intentarlo cuando recuperes Internet.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
          }))
    );
    return;
  }

  event.respondWith(
    fetch(new Request(request, { cache: 'no-store' }))
      .then((response) => {
        if (response.ok) caches.open(CACHE).then((cache) => cache.put(request, response.clone()));
        return response;
      })
      .catch(async () => (await caches.match(request)) || Response.error())
  );
});
