/*
 * Keeps the app shell and product photos available on a weak connection.
 * API answers and pages are never stored: prices, stock and account data must
 * always come from the server.
 */
const SHELL = "shell-v1";
const PHOTOS = "photos-v1";
const PHOTO_LIMIT = 150;
const OFFLINE = ["/offline.html", "/icons/mark.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL).then((cache) => cache.addAll(OFFLINE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name !== SHELL && name !== PHOTOS) await caches.delete(name);
    await self.clients.claim();
  })());
});

async function trim(name, limit) {
  const cache = await caches.open(name);
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - limit)).map((key) => cache.delete(key)));
}

/** File names carry a content hash or a random ID, so a stored copy never goes stale. */
async function fromCache(request, name, limit) {
  const cache = await caches.open(name);
  const stored = await cache.match(request);
  if (stored) return stored;
  const response = await fetch(request);
  if (response.ok && response.type === "basic") {
    await cache.put(request, response.clone());
    await trim(name, limit);
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(async () => (await caches.match("/offline.html")) ?? Response.error()));
  } else if (url.pathname.startsWith("/assets/")) {
    event.respondWith(fromCache(request, SHELL, 200));
  } else if (url.pathname.startsWith("/media/")) {
    event.respondWith(fromCache(request, PHOTOS, PHOTO_LIMIT));
  } else if (OFFLINE.includes(url.pathname)) {
    event.respondWith(caches.match(request).then((stored) => stored ?? fetch(request)));
  }
});
