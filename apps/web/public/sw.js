/* global self, caches, fetch, URL, Request, Response, AbortController, setTimeout, clearTimeout */
// __BUILD_ID__ được vite.config.ts thay bằng mã băm của bản build.
// Bộ icon thương hiệu v2 (mẫu d — phiếu trả lời, 2026-12-29).
const CACHE_PREFIX = "vietexam-teacher-shell-";
const CACHE_NAME = `${CACHE_PREFIX}__BUILD_ID__`;
const PRECACHE_URLS = [
  "/",
  "/index.html",
  "/manifest.webmanifest",
  "/privacy.html",
  "/terms.html",
  "/icons/icon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png",
];
const STATIC_ASSET_PATHS = new Set([
  "/manifest.webmanifest",
  "/privacy.html",
  "/terms.html",
]);
const NAVIGATE_TIMEOUT_MS = 3000;
// __EXTRA_ASSETS__ được vite.config.ts thay bằng danh sách chunk (gồm Web Worker) trong /assets/.
const EXTRA_PRECACHE_URLS = [];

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
        // "reload": không lấy bản cũ từ HTTP cache của trình duyệt.
        await cache.addAll(PRECACHE_URLS.map((path) => new Request(self.location.origin + path, { cache: "reload" })));
        const indexRes = await cache.match("/index.html", { ignoreVary: true });
        const assetUrls = new Set(EXTRA_PRECACHE_URLS);
        if (indexRes) {
          const html = await indexRes.text();
          for (const url of extractAssetUrls(html)) assetUrls.add(url);
        }
        if (assetUrls.size > 0) {
          await cache.addAll(Array.from(assetUrls));
        }
      }),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME).map((k) => caches.delete(k))))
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
  // Điều hướng lấy mạng trước để bản triển khai mới tới ngay; rớt mạng hoặc lỗi 5xx thì dùng bản đã lưu.
  // Không ghi phản hồi vào cache: bản offline chỉ đổi khi worker mới precache đủ index và assets.
  if (request.mode === "navigate") {
    const fallbackPath = url.pathname === "/privacy.html" || url.pathname === "/terms.html" ? url.pathname : "/index.html";
    const offline = async () => {
      const cache = await caches.open(CACHE_NAME);
      return (
        (await cache.match(fallbackPath, { ignoreVary: true })) ||
        (await caches.match("/index.html", { ignoreVary: true })) ||
        Response.error()
      );
    };
    const controller = typeof AbortController === "function" ? new AbortController() : undefined;
    const timer = controller ? setTimeout(() => controller.abort(), NAVIGATE_TIMEOUT_MS) : undefined;
    event.respondWith(
      fetch(request, controller ? { cache: "no-cache", signal: controller.signal } : { cache: "no-cache" })
        .then(async (response) => (response.status >= 500 ? (await offline()) || response : response))
        .catch(offline)
        .finally(() => {
          if (timer !== undefined) clearTimeout(timer);
        }),
    );
    return;
  }
  if (!url.pathname.startsWith("/assets/") && !url.pathname.startsWith("/icons/") && !STATIC_ASSET_PATHS.has(url.pathname)) {
    return;
  }
  if (url.search) return;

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
