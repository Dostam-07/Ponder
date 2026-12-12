/* Ponder offline shell (P2.3): cached app shell, cached media, no API fakery. */
const VERSION = "ponder-shell-v3";
const SHELL = ["/", "/index.html", "/manifest.webmanifest", "/icon.svg", "/icon-192x192.png", "/icon-512x512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(VERSION);
      await cache.addAll(SHELL).catch(() => undefined);
      // The hashed entry bundle is what actually makes the shell boot offline:
      // read index.html and cache every built asset it references.
      try {
        const res = await fetch("/");
        const html = await res.clone().text();
        await cache.put("/", res);
        const assets = [...new Set([...html.matchAll(/\/assets\/[A-Za-z0-9._-]+/g)].map((m) => m[0]))];
        await Promise.all(assets.map((a) => cache.add(a).catch(() => undefined)));
      } catch {
        // offline install is impossible; online activation still caches on use
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function isMedia(url) {
  return url.pathname.startsWith("/api/media/") || /\/api\/materials\/[^/]+\/audio$/.test(url.pathname);
}

function isAsset(url) {
  return url.pathname.startsWith("/assets/") || /\.(css|js|svg|png|ico|woff2?)$/.test(url.pathname);
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // SPA navigations: fresh shell when online, cached shell when offline.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone();
          caches.open(VERSION).then((cache) => cache.put("/", copy)).catch(() => undefined);
          return res;
        })
        .catch(async () => (await caches.match("/")) ?? (await caches.match("/index.html")) ?? Response.error()),
    );
    return;
  }

  // Media: cache full responses so a previously played clip works offline.
  // Range requests are left to the network; partial files are not stored.
  if (isMedia(url)) {
    if (request.headers.has("range")) return;
    event.respondWith(
      caches.match(request, { ignoreVary: true }).then(
        (hit) =>
          hit ??
          fetch(request).then((res) => {
            if (res.ok && !res.headers.get("content-range")) {
              const copy = res.clone();
              caches.open(VERSION).then((cache) => cache.put(request, copy)).catch(() => undefined);
            }
            return res;
          }),
      ),
    );
    return;
  }

  // Build assets: cache first, refresh in the background.
  if (isAsset(url)) {
    event.respondWith(
      caches.match(request, { ignoreVary: true }).then((hit) => {
        const network = fetch(request)
          .then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(VERSION).then((cache) => cache.put(request, copy)).catch(() => undefined);
            }
            return res;
          })
          .catch(() => hit);
        return hit ?? network;
      }),
    );
  }
});
