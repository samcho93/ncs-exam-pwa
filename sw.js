// 서비스 워커 (모바일 PWA 오프라인 실행)
// VERSION / ASSETS 는 npm run build:pwa 가 채운다. 서버 실행(start.bat/exe)에서는 등록하지 않는다.
const VERSION = 'e9ded7859b';
const ASSETS = [
  "./",
  "assets/hwpx/container.xml",
  "assets/hwpx/header.xml",
  "assets/hwpx/manifest.xml",
  "assets/hwpx/secpr.xml",
  "assets/hwpx/section-head.xml",
  "assets/hwpx/settings.xml",
  "assets/hwpx/version.xml",
  "css/style.css",
  "favicon.png",
  "icons/apple-touch-icon.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/maskable-512.png",
  "js/app.js",
  "js/core/gen-core.js",
  "js/core/hwpx-core.js",
  "js/core/llm-core.js",
  "js/core/rulegen.js",
  "js/core/scan-core.js",
  "js/layout.js",
  "js/mode.js",
  "js/pwa/localapi.js",
  "manifest.webmanifest",
  "vendor/jszip.min.js",
  "vendor/pdfjs/pdf.min.mjs",
  "vendor/pdfjs/pdf.worker.min.mjs"
];
const CACHE = 'ncs-exam-' + VERSION;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('ncs-exam-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  // LLM API 등 다른 주소로 가는 요청은 그대로 보낸다
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).catch(() => {
      if (req.mode === 'navigate') return caches.match('./');
      throw new Error('offline');
    })),
  );
});
