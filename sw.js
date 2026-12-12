const CACHE_NAME = 'idescan-v12';
const APP_ASSETS = [
  './',
  './index.html',
  './excel.js',
  './crypto-backup.js',
  './cloud-config.js',
  './cloud-auth.js',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png'
];
const VENDOR_ASSETS = [
  './vendor/zxing-reader.js',
  './vendor/zxing_reader.wasm',
  './vendor/html5-qrcode.min.js'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(async cache => {
        await cache.addAll(APP_ASSETS).catch(() => {});
        await Promise.all(VENDOR_ASSETS.map(u => cache.add(u).catch(() => {})));
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  const isSameOrigin = url.origin === self.location.origin;
  const isOAuthCallback = isSameOrigin && (url.pathname.endsWith('/oauth-callback.html') || url.searchParams.has('code') || url.searchParams.has('error'));
  if (isOAuthCallback) return;

  const isVendor = isSameOrigin && url.pathname.indexOf('/vendor/') !== -1;
  const isQrCdn = url.hostname === 'cdn.jsdelivr.net' || url.hostname === 'fastly.jsdelivr.net';

  if (isVendor) {
    // Cache-first cho thư viện giải mã QR (ZXing-WASM) để khởi động tức thì & chạy 100% offline trên iPhone
    event.respondWith(
      caches.match(req).then(hit => hit || fetch(req).then(res => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then(c => c.put(req, copy)).catch(() => {});
        }
        return res;
      }))
    );
  } else if (isSameOrigin) {
    event.respondWith(
      fetch(req)
        .then(res => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then(c => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req).then(hit => hit || caches.match('./index.html')))
    );
  } else if (isQrCdn) {
    event.respondWith(
      caches.match(req).then(hit => hit || fetch(req).then(res => {
        if (res && (res.ok || res.type === 'opaque')) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then(c => c.put(req, copy)).catch(() => {});
        }
        return res;
      }))
    );
  }
});