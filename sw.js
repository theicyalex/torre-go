// Guarda la app para que funcione sin conexión. Cambia VERSION al publicar cambios.
const VERSION = 'torre-go-3';
const FILES = ['./', 'index.html', 'styles.css', 'app.js', 'manifest.webmanifest', 'VT323-Regular.ttf', 'icon-180.png', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION && k.startsWith('torre-go-')).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Primero la red, sin fiarse de la caché del navegador (para recibir las versiones nuevas); sin conexión, lo guardado.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); } return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
