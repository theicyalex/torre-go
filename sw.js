// Guarda la app para que funcione sin conexión. Cambia VERSION al publicar cambios.
const VERSION = 'torre-go-27';
const FILES = ["./", "index.html", "styles.css", "design.css", "app.js", "ui.js", "shapes.js", "notes.js", "boards.js", "manifest.webmanifest", "VT323-Regular.ttf", "icon-180.png", "icon-192.png", "icon-512.png", "assets/armillary.png", "assets/check.png", "assets/folder.png", "assets/gear.png", "assets/home.png", "assets/JetBrainsMono-Bold.ttf", "assets/JetBrainsMono-Regular.ttf", "assets/notebook.png", "assets/palace.png", "assets/play.png", "assets/rune.png", "assets/seal.png", "assets/target.png"];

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
