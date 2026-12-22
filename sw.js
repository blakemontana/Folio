/* Service worker: guarda la app para usarla sin conexión. Sube VERSION al cambiar archivos. */
const VERSION = 'folio-v13';
// vendor/pdfjs y vendor/foliate-mobi.js (2 MB) no van aquí: se guardan la primera vez que conviertes algo.
const ASSETS = [
  './', 'index.html', 'css/app.css', 'js/db.js', 'js/optimize.js', 'js/convert.js', 'js/app.js', 'js/discover.js', 'js/cloud.js',
  'vendor/epub.min.js', 'vendor/jszip.min.js',
  'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
];
// GitHub Pages deja que el navegador reutilice cada archivo 10 minutos. 'reload' evita guardar copias viejas en la caché nueva.
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  // Red primero (para recibir actualizaciones), caché si no hay conexión.
  // 'no-cache' pregunta siempre al servidor si el archivo cambió; si no cambió, responde 304 y no se descarga de nuevo.
  e.respondWith(
    fetch(req, { cache: 'no-cache' }).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
