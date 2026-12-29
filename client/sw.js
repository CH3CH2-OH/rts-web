const PWA_CACHE_VERSION = 'minislg-pwa-v1';
const PRECACHE_URLS = [
  '/login', '/hall', '/m/login', '/m/hall',
  '/login.html', '/hall.html', '/m/login.html', '/m/hall.html',
  '/css/login.css', '/css/style.css', '/css/workshop-map.css',
  '/m/css/login.css', '/m/css/hall.css', '/m/css/workshop-map.css', '/m/css/rule-editor.css', '/m/css/mobile.css',
  '/js/clientKindBoot.js', '/js/pwaBoot.js', '/js/pwa.js', '/js/pwaVersion.js', '/js/login.js', '/js/main.js',
  '/m/js/mobileStage.js',
  '/manifest-pc.webmanifest', '/m/manifest.webmanifest',
  '/favicon.png', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png',
];

function shouldBypassCache(url) {
  const parsed = new URL(url, self.location.origin);
  if (parsed.protocol === 'ws:' || parsed.protocol === 'wss:') return true;
  const path = parsed.pathname;
  return path === '/admin' || path.startsWith('/admin/') || path.startsWith('/api/') || path.startsWith('/vendor/funloom/');
}

function isStaticAsset(url) {
  if (shouldBypassCache(url)) return false;
  const path = new URL(url, self.location.origin).pathname;
  return /\.(?:css|js|png|jpg|webp|svg|woff2|webmanifest|html)$/i.test(path)
    || path === '/login' || path === '/hall' || path === '/m/login' || path === '/m/hall' || path === '/';
}

function offlineFallbackPath(pathname) {
  const path = String(pathname || '');
  if (path === '/m/hall' || path === '/m/hall/') return '/m/hall';
  if (path.startsWith('/m/')) return '/m/login';
  if (path === '/hall' || path === '/hall/') return '/hall';
  return '/login';
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(PWA_CACHE_VERSION).then((cache) => cache.addAll(PRECACHE_URLS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key !== PWA_CACHE_VERSION).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  if (shouldBypassCache(request.url)) return;
  event.respondWith((async () => {
    const cache = await caches.open(PWA_CACHE_VERSION);
    try {
      const fresh = await fetch(request);
      if (fresh && fresh.ok && (request.mode === 'navigate' || isStaticAsset(request.url))) {
        cache.put(request, fresh.clone());
      }
      return fresh;
    } catch (err) {
      const cached = await cache.match(request);
      if (cached) return cached;
      if (request.mode === 'navigate') {
        const fallback = await cache.match(offlineFallbackPath(new URL(request.url).pathname));
        if (fallback) return fallback;
      }
      throw err;
    }
  })());
});
