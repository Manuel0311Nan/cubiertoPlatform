/*
 * PLT-12 · service worker del panel instalable. No hace funcionar nada sin conexión (fuera del MVP):
 * solo cambia el error del navegador por la pantalla "Sin conexión" cuando una página no carga.
 * No guarda en caché páginas, datos ni peticiones POST: todo lo demás va a la red como siempre.
 * Si cambias la lógica o OFFLINE_ASSETS, sube VERSION.
 */
const VERSION = "1";
const CACHE = `cubierto-offline-v${VERSION}`;
const OFFLINE_URL = "/sin-conexion.html";
const OFFLINE_ASSETS = [OFFLINE_URL, "/brand/cubierto-simbolo-color.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(OFFLINE_ASSETS.map((url) => new Request(url, { cache: "reload" }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((key) => key.startsWith("cubierto-offline-") && key !== CACHE).map((key) => caches.delete(key)));
      // Que el service worker no retrase la carga de cada página del panel.
      if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method === "GET" && new URL(request.url).pathname === "/brand/cubierto-simbolo-color.svg") {
    event.respondWith(caches.match(request).then((cached) => cached || fetch(request)));
    return;
  }
  if (request.mode !== "navigate") return;
  event.respondWith(
    (async () => {
      try {
        const preloaded = await event.preloadResponse;
        return preloaded || (await fetch(request));
      } catch {
        const offline = await caches.match(OFFLINE_URL);
        return offline || Response.error();
      }
    })(),
  );
});
