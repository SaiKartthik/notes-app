const CACHE_PREFIX = "notes-app-";
const CACHE_NAME = `${CACHE_PREFIX}v120`;

const FILES_TO_CACHE = [
  "./",
  "./index.html",
  "./styles.css?v=120",
  "./app.js?v=118",
  "./js/data.js",
  "./js/formatting.js",
  "./js/storage.js",
  "./manifest.json"
];
const APP_SHELL_URLS = new Set(
  FILES_TO_CACHE.map(path => new URL(path, self.registration.scope).href)
);

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(
      FILES_TO_CACHE.map(path => new Request(new URL(path, self.registration.scope), { cache: "reload" }))
    ))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys.map(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME && caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const requestUrl = new URL(event.request.url);
  // Leave third-party requests to the browser; do not intercept failed beacons/CDN requests.
  if (requestUrl.origin !== self.location.origin) return;
  const isAppShellRequest = APP_SHELL_URLS.has(requestUrl.href);

  if (event.request.mode === "navigate" || isAppShellRequest) {
    event.respondWith(
      fetch(event.request, { cache: "no-cache" })
        .then((response) => {
          if (!response.ok) return response;
          return caches.open(CACHE_NAME)
            .then(cache => cache.put(event.request, response.clone()))
            .catch(() => {})
            .then(() => response);
        })
        .catch(() => caches.match(event.request))
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then(
      cached => cached || fetch(event.request)
    )
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.action === "skipWaiting") {
    self.skipWaiting();
  }
});
