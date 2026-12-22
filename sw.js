// Kevyt PWA Service Worker — mahdollistaa "Lisää kotinäytölle" -asennuksen puhelimeen
const CACHE_NAME = 'taksitutka-pks-v7-decision-quality';
const STATIC_ASSETS = ['/', '/index.html', '/styles.css', '/app.js', '/api.js', '/data.js', '/signal-status.js', '/linked-events.js', '/guidance.js', '/local-weather.js', '/decision-quality.js', '/manifest.json', '/icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys
    .filter((key) => key.startsWith('taksitutka-pks-') && key !== CACHE_NAME)
    .map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Always fetch live APIs fresh from network
  if (url.pathname.startsWith('/api/') || url.origin !== self.location.origin) {
    return;
  }
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});
