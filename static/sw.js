/* Herboristitie — service worker : garde une copie locale des fichiers de l'application
   pour qu'elle fonctionne hors ligne (web-app ajoutée à l'écran d'accueil).
   Il ne stocke que les fichiers de l'app, jamais les consultations. */
const VERSION = "herboristitie-1.6.0";
const FILES = [
  "./",
  "index.html",
  "style.css",
  "app.js",
  "theme.js",
  "data.js",
  "jardin.js",
  "manifest.webmanifest",
  "icon.svg",
  "icon-180.png",
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-512.png",
  "fonts/atkinson-hyperlegible-latin-400-normal.woff2",
  "fonts/atkinson-hyperlegible-latin-400-italic.woff2",
  "fonts/atkinson-hyperlegible-latin-700-normal.woff2",
  "fonts/spectral-latin-400-italic.woff2",
  "fonts/spectral-latin-500-italic.woff2",
  "fonts/spectral-latin-500-normal.woff2",
  "fonts/spectral-latin-600-normal.woff2"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* Copie locale d'abord (démarrage instantané, hors ligne), puis mise à jour en arrière-plan
   quand le réseau est disponible : une modification publiée apparaît au lancement suivant. */
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;

  const network = fetch(req).then(async (res) => {
    if (res && res.ok && res.type === "basic") {
      const cache = await caches.open(VERSION);
      await cache.put(req, res.clone());
    }
    return res;
  }).catch(() => null);
  event.waitUntil(network);

  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const cached = await cache.match(req, { ignoreSearch: true });
    if (cached) return cached;
    const res = await network;
    if (res) return res;
    if (req.mode === "navigate") return (await cache.match("index.html")) || Response.error();
    return Response.error();
  })());
});
