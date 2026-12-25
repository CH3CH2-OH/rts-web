import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRECACHE_URLS,
  PWA_CACHE_VERSION,
  isStaticAsset,
  offlineFallbackPath,
  shouldBypassCache,
} from './pwaCache.js';

test('接口、后台和 Funloom 不进缓存', () => {
  assert.equal(shouldBypassCache('http://localhost:3000/api/account?token=1'), true);
  assert.equal(shouldBypassCache('http://localhost:3000/api/health'), true);
  assert.equal(shouldBypassCache('http://localhost:3000/admin'), true);
  assert.equal(shouldBypassCache('http://localhost:3000/admin/index.html'), true);
  assert.equal(shouldBypassCache('http://localhost:3000/vendor/funloom/browser.js'), true);
  assert.equal(shouldBypassCache('http://localhost:3000/login'), false);
  assert.equal(shouldBypassCache('ws://localhost:3000/'), true);
});

test('静态外壳可以缓存', () => {
  assert.equal(isStaticAsset('http://localhost:3000/css/style.css'), true);
  assert.equal(isStaticAsset('http://localhost:3000/js/main.js'), true);
  assert.equal(isStaticAsset('http://localhost:3000/assets/lords/meng-tian.png'), true);
  assert.equal(isStaticAsset('http://localhost:3000/api/login'), false);
  assert.ok(PRECACHE_URLS.includes('/login'));
  assert.ok(PRECACHE_URLS.includes('/hall'));
  assert.ok(PRECACHE_URLS.includes('/m/login'));
  assert.ok(PRECACHE_URLS.includes('/m/hall'));
  assert.ok(PRECACHE_URLS.includes('/m/js/mobileAssets.js'));
  assert.ok(PRECACHE_URLS.includes('/js/pwaVersion.js'));
  assert.equal(PWA_CACHE_VERSION, 'minislg-pwa-v1');
});

test('没网时按端回退到登录或大厅外壳', () => {
  assert.equal(offlineFallbackPath('/login'), '/login');
  assert.equal(offlineFallbackPath('/hall'), '/hall');
  assert.equal(offlineFallbackPath('/m/login'), '/m/login');
  assert.equal(offlineFallbackPath('/m/hall'), '/m/hall');
  assert.equal(offlineFallbackPath('/m/other'), '/m/login');
  assert.equal(offlineFallbackPath('/unknown'), '/login');
});
