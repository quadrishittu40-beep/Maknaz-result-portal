// Bump CACHE whenever a shell file changes, otherwise installed clients
// keep serving the old copy (config.js in particular).
const CACHE = "maknazul-gh-v2";
const SHELL = [
  "./",
  "style.css",
  "config.js",
  "manifest.webmanifest",
  "assets/icon-144.png",
  "assets/icon-512.png",
];

self.addEventListener("install", e => {
  e.waitUntil(
    caches.open(CACHE)
      // addAll rejects atomically: one missing file means the worker never
      // installs, so each file is added individually instead.
      .then(c => Promise.all(SHELL.map(f => c.add(f).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== location.origin) return;
  // Never cache API responses: results must be fresh.
  if (u.pathname.startsWith("/api/")) return;
  e.respondWith(
    fetch(r)
      .then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(r, copy)).catch(() => {});
        return res;
      })
      .catch(() => caches.match(r).then(m => m || caches.match("./")))
  );
});
