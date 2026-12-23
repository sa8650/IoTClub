/*
 * Keeps the app shell and product photos available on a weak connection.
 * API answers and pages are never stored: prices, stock and account data must
 * always come from the server.
 */
const SHELL = "shell-v1";
const PHOTOS = "photos-v1";
const PHOTO_LIMIT = 150;

/** Lives here and not in a file: Cloudflare Pages redirects *.html addresses, and a redirect cannot answer a page load. */
const OFFLINE_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>You are offline</title>
<style>
  :root { color-scheme: light dark; --bg: #f3f6f4; --ink: #13201b; --muted: #55655e; --brand: #0b6b50; --on: #fff; }
  @media (prefers-color-scheme: dark) { :root { --bg: #0d1412; --ink: #e4ece9; --muted: #96a69f; --brand: #4cc9a0; --on: #05231a; } }
  body { margin: 0; min-height: 100dvh; display: grid; place-content: center; justify-items: start; padding: 1.5rem; box-sizing: border-box; background: var(--bg); color: var(--ink); font: 1rem/1.55 system-ui, sans-serif; }
  main { max-width: 26rem; }
  svg { width: 3rem; height: 3rem; }
  h1 { margin: 1rem 0 .35rem; font-size: 1.6rem; line-height: 1.2; }
  p { margin: 0 0 1.25rem; color: var(--muted); }
  a { display: inline-block; padding: .6rem 1.1rem; border-radius: 6px; background: var(--brand); color: var(--on); font-weight: 600; text-decoration: none; }
</style>
</head>
<body>
<main>
  <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path fill="#0b6b50" d="M9 3h14a6 6 0 0 1 6 6v14a6 6 0 0 1-6 6H9a6 6 0 0 1-6-6V9a6 6 0 0 1 6-6Z"/><g fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M10 9.5v13"/><path d="M10 16h5.5l4-5"/><path d="m15.5 16 4 5"/></g><g fill="#fff"><circle cx="21.5" cy="9.6" r="2.3"/><circle cx="21.5" cy="22.4" r="2.3"/></g></svg>
  <h1>You are offline</h1>
  <p>Prices and stock change, so the shop needs a connection. Your cart is saved.</p>
  <a href="">Try again</a>
</main>
</body>
</html>`;

self.addEventListener("install", () => { self.skipWaiting(); });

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
    event.respondWith(fetch(request).catch(() => new Response(OFFLINE_PAGE, { status: 503, headers: { "content-type": "text/html; charset=utf-8" } })));
  } else if (url.pathname.startsWith("/assets/")) {
    event.respondWith(fromCache(request, SHELL, 200));
  } else if (url.pathname.startsWith("/media/")) {
    event.respondWith(fromCache(request, PHOTOS, PHOTO_LIMIT));
  }
});
