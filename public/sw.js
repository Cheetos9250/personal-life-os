// Offline shell ONLY. Never cache API data, arbitrary pages, external origins,
// personal URLs or responses marked private/no-store.
const CACHE = "plos-shell-v28";
const PREFIX = "plos-shell-";
// The folder this app is served from: "/" on its own address, "/life/" behind the Home address.
const BASE = (self.location.pathname || "/sw.js").replace(/[^/]*$/, "");
const SHELL = ["", "index.html", "styles.css", "app.js", "balances.js", "money.js", "clips.js", "life.js", "health.js", "summary.js", "plan.js", "offline-queue.js", "manifest.json", "icon.svg"].map((file) => BASE + file);
const ALLOWED = new Set(SHELL);

self.addEventListener("install", (event) => event.waitUntil(
  caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting())
));

self.addEventListener("activate", (event) => event.waitUntil((async () => {
  const names = await caches.keys();
  // Never delete CacheStorage entries belonging to another application.
  await Promise.all(names.filter((name) => name.startsWith(PREFIX) && name !== CACHE)
    .map((name) => caches.delete(name)));
  await self.clients.claim();
})()));

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || request.headers.has("authorization")) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !ALLOWED.has(url.pathname)) return;
  if (url.search && url.pathname !== BASE) return; // No query-dependent assets.

  // Cache keys are canonical and must never include URL parameters.
  const path = url.pathname;
  event.respondWith((async () => {
    try {
      const response = await fetch(request);
      const directives = response.headers.get("cache-control") || "";
      const cacheable = !url.search && response.ok && response.type === "basic" &&
        !/(?:^|,)\s*(?:private|no-store)\b/i.test(directives) &&
        !response.headers.has("set-cookie");
      if (cacheable) {
        // Cache quota errors must not break the live network response.
        try { const cache = await caches.open(CACHE); await cache.put(path, response.clone()); }
        catch { /* Offline fallback still uses the last valid shell. */ }
      }
      return response;
    } catch {
      return (await caches.match(path)) || Response.error();
    }
  })());
});
