export const PWA_CACHE_VERSION = 'minislg-pwa-v1';

export const PRECACHE_URLS = [
  '/login',
  '/hall',
  '/m/login',
  '/m/hall',
  '/login.html',
  '/hall.html',
  '/m/login.html',
  '/m/hall.html',
  '/css/login.css',
  '/css/style.css',
  '/css/workshop-map.css',
  '/m/css/login.css',
  '/m/css/hall.css',
  '/m/css/workshop-map.css',
  '/m/css/rule-editor.css',
  '/m/css/mobile.css',
  '/js/clientKindBoot.js',
  '/js/pwaBoot.js',
  '/js/pwa.js',
  '/js/pwaVersion.js',
  '/js/login.js',
  '/js/main.js',
  '/m/js/mobileStage.js',
  '/m/js/mobileAssets.js',
  '/manifest-pc.webmanifest',
  '/m/manifest.webmanifest',
  '/favicon.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

export function shouldBypassCache(url) {
  const parsed = new URL(url, 'http://localhost');
  if (parsed.protocol === 'ws:' || parsed.protocol === 'wss:') return true;
  const path = parsed.pathname;
  return path === '/admin' || path.startsWith('/admin/') || path.startsWith('/api/') || path.startsWith('/vendor/funloom/');
}

export function isStaticAsset(url) {
  if (shouldBypassCache(url)) return false;
  const path = new URL(url, 'http://localhost').pathname;
  return /\.(?:css|js|png|jpg|webp|svg|woff2|webmanifest|html)$/i.test(path)
    || path === '/login' || path === '/hall' || path === '/m/login' || path === '/m/hall' || path === '/';
}

export function offlineFallbackPath(pathname) {
  const path = String(pathname || '');
  if (path === '/m/hall' || path === '/m/hall/') return '/m/hall';
  if (path.startsWith('/m/')) return '/m/login';
  if (path === '/hall' || path === '/hall/') return '/hall';
  return '/login';
}
