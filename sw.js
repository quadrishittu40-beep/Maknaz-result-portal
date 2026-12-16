// Service worker.
//
// v3 fixes two problems in v2:
//   1. It now caches the application scripts (a1.js-a5.js) as well as the
//      shell. v2 did not, so an updated index.html could be paired with a
//      stale a1.js and logins failed with the old error text.
//   2. The offline fallback used to answer ANY failed request with the app
//      shell, including requests for .js files. That handed the browser
//      HTML where it expected JavaScript. The fallback is now limited to
//      page navigations.
// It also reloads open pages once a new version takes control, so a device
// cannot keep running last week's code indefinitely.
const CACHE = "maknazul-portal-v6";

const SHELL = [
  "./",
  "index.html",
  "style.css",
  "config.js",
  "a1.js",
  "a2.js",
  "a3.js",
  "a4.js",
  "a5.js",
  "a6.js",
  "a7.js",
  "signup.html",
  "billing.html",
  "manifest.webmanifest",
];

// Large vendored libraries: cached on first use, not at install time.
const OPTIONAL = [
  "assets/pdf.js",
  "assets/jspdf.umd.min.js",
  "assets/jspdf.autotable.min.js",
  "assets/icon-144.png",
  "assets/signature.png",
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE).then(cache =>
      // addAll is atomic: one missing file would stop the worker ever
      // installing, so add each entry independently.
      Promise.all(SHELL.map(url => cache.add(url).catch(() => null)))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(key => key !== CACHE).map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
      .then(() => {
        // A new worker has taken over: refresh any open page so it stops
        // running the previous version's JavaScript.
        if (self.registration && self.registration.navigationPreload === undefined) {
          // no-op; kept simple for older browsers
        }
        return self.clients.matchAll({ type: "window" });
      })
      .then(clients => {
        (clients || []).forEach(client => {
          if (client && typeof client.navigate === "function") {
            client.navigate(client.url).catch(() => {});
          }
        });
      })
  );
});

// Cache scripts and styles network-first so an update lands immediately,
// but still works offline afterwards.
const FRESH_FIRST = /\.(?:js|css|html?)$|\/$/;

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== location.origin) return;

  // Never cache or intercept API traffic: results and logins must be live.
  if (url.pathname.startsWith("/api/")) return;

  const isPage = request.mode === "navigate";

  if (FRESH_FIRST.test(url.pathname) || isPage) {
    event.respondWith(
      fetch(request)
        .then(response => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE).then(cache => cache.put(request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(() =>
          caches.match(request).then(cached => {
            if (cached) return cached;
            // Only fall back to the app shell for page navigations.
            if (isPage) return caches.match("./");
            // For a missing script, fail honestly rather than serving HTML.
            return new Response("", { status: 504, statusText: "Offline" });
          })
        )
    );
    return;
  }

  // Everything else (images, fonts, the PDF libraries): cache first.
  event.respondWith(
    caches.match(request).then(cached => {
      if (cached) return cached;
      return fetch(request).then(response => {
        if (response && response.status === 200) {
          const copy = response.clone();
          caches.open(CACHE).then(cache => cache.put(request, copy)).catch(() => {});
        }
        return response;
      });
    })
  );
});

// Warm the optional large files once the worker is active.
self.addEventListener("message", event => {
  if (event.data === "warm" || (event.data && event.data.type === "warm")) {
    event.waitUntil(
      caches.open(CACHE).then(cache =>
        Promise.all(OPTIONAL.map(url => cache.add(url).catch(() => null)))
      )
    );
  }
});
