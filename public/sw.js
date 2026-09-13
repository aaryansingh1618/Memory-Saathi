/**
 * MemorySaathi Service Worker
 * 
 * Caches static assets and API responses for offline functionality.
 * Elderly patients can continue using the app even without internet.
 */

const CACHE_NAME = "memorysaathi-v1";
const STATIC_ASSETS = [
  "/",
  "/index.html",
  "/manifest.json",
];

// API routes to cache for offline
const API_CACHE_NAME = "memorysaathi-api-v1";
const CACHEABLE_API_PATTERNS = [
  /\/activities$/,
  /\/memories$/,
  /\/routines$/,
];

// Install — pre-cache critical assets
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS);
    })
  );
  self.skipWaiting();
});

// Activate — clean up old caches
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME && key !== API_CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

// Fetch — Network-first for API, Cache-first for static assets
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET requests
  if (request.method !== "GET") return;

  // Skip SSE and auth endpoints
  if (url.pathname.includes("/events/") || url.pathname.includes("/auth/")) return;

  // API requests — Network first, cache fallback
  if (url.pathname.startsWith("/api/") || url.pathname.includes("/patients/") || url.pathname.includes("/activities")) {
    const isCacheable = CACHEABLE_API_PATTERNS.some((p) => p.test(url.pathname));
    if (isCacheable) {
      event.respondWith(
        fetch(request)
          .then((response) => {
            const clone = response.clone();
            caches.open(API_CACHE_NAME).then((cache) => cache.put(request, clone));
            return response;
          })
          .catch(() => caches.match(request))
      );
      return;
    }
  }

  // Static assets — Cache first, network fallback
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        // Cache JS, CSS, and font files
        if (
          response.status === 200 &&
          (url.pathname.endsWith(".js") ||
            url.pathname.endsWith(".css") ||
            url.pathname.includes("fonts."))
        ) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return response;
      });
    }).catch(() => {
      // Offline fallback — return cached index.html for navigation requests
      if (request.mode === "navigate") {
        return caches.match("/index.html");
      }
      return new Response("Offline", { status: 503 });
    })
  );
});
