const CACHE = 'cerca-de-ti-v5';
const SCOPE_URL = self.registration.scope;
const scopedUrl = (path) => new URL(path, SCOPE_URL).toString();
const SHELL = [
  './',
  'index.html',
  'anunciate.html',
  'privacidad.html',
  'terminos.html',
  'cookies.html',
  'aviso-legal.html',
  'publicidad.html',
  'geolocalizacion.html',
  'manifest.webmanifest',
  'icon.svg',
  'apple-touch-icon.png',
  'pwa-192x192.png',
  'pwa-512x512.png',
  'redesign.css',
  'app-config.js',
  'legal-config.js',
  'supabase-client.js',
  'search-utils.js',
  'map.js',
  'ads-config.js',
  'ads.js',
  'cookies-banner.js',
  'ai-assistant.js',
  'pwa.js',
  'directory.js',
  'admin.js',
].map(scopedUrl);

const INDEX_URL = scopedUrl('index.html');
const API_PATH = new URL('api/', SCOPE_URL).pathname;
const DOWNLOAD_PATH = new URL('download/', SCOPE_URL).pathname;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key.startsWith('cerca-de-ti-') && key !== CACHE).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // Never intercept backend API calls or generated downloads.
  if (
    url.origin === self.location.origin &&
    (url.pathname.startsWith(API_PATH) || url.pathname.startsWith(DOWNLOAD_PATH))
  ) {
    return;
  }

  // Third-party services (Supabase, OpenStreetMap, Overpass, Nominatim) keep
  // their own cache and usage policies; this worker does not proxy or cache them.
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(new Request(request, { cache: 'no-store' }))
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached || caches.match(INDEX_URL)))
    );
    return;
  }

  event.respondWith(
    fetch(new Request(request, { cache: 'no-store' }))
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request))
  );
});
