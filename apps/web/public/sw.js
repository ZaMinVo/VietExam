/* global self, caches, fetch, URL, Response */
const CACHE_NAME = "vietexam-teacher-shell-v2";
const PRECACHE_URLS = ["/", "/index.html"];

function extractAssetUrls(html) {
  const urls = new Set();
  const pattern = /(?:src|href)=["'](\/assets\/[^"']+)["']/g;
  let match;
  while ((match = pattern.exec(html)) !== null) {
    if (match[1]) urls.add(match[1]);
  }
  return Array.from(urls);
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(async (cache) => {
        await cache.addAll(PRECACHE_URLS);
        const indexRes = await cache.match("/index.html", { ignoreVary: true });
        if (indexRes) {
          const html = await indexRes.text();
          const assetUrls = extractAssetUrls(html);
          if (assetUrls.length > 0) {
            await cache.addAll(assetUrls);
          }
        }
      })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // Chỉ phục vụ tài nguyên cùng origin; không gọi mạng ra ngoài.
  if (url.origin !== self.location.origin) return;

  // Chỉ cache vỏ ứng dụng. URL khác (API, relay, có query) có thể chứa dữ liệu học sinh.
  if (request.mode === "navigate") {
    event.respondWith(
      caches
        .match(request, { ignoreVary: true })
        .then((cached) => cached || fetch(request))
        .catch(() => caches.match("/index.html", { ignoreVary: true })),
    );
    return;
  }
  if (!url.pathname.startsWith("/assets/") || url.search) return;

  event.respondWith(
    caches.match(request, { ignoreVary: true }).then((cached) => {
      if (cached) return cached;
      return fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === "basic") {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => Response.error());
    }),
  );
});
