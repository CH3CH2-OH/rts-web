import assert from 'node:assert/strict';
import test from 'node:test';
import {
  IOS_CANVAS_MAX_PIXELS,
  MOBILE_CACHE_MAX_PIXELS,
  MOBILE_SHEET_MAX_PIXELS,
  backgroundSheetCacheLimit,
  backgroundSheetPixelBudget,
  canvasMaxSide,
  isIosCanvasDevice,
  isMobileCanvasBudget,
  terrainCachePixelBudget,
} from './canvasBudget.js';
import { backgroundSheetTargetSize } from './mapBackground.js';
import { clampCanvasSize } from './canvasBudget.js';
import fs from 'node:fs';

test('iPhone 和 iPadOS 桌面 UA 都按 iOS 画布设备处理', () => {
  assert.equal(isIosCanvasDevice({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', platform: 'iPhone', maxTouchPoints: 5 }), true);
  assert.equal(isIosCanvasDevice({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 }), true);
  assert.equal(isIosCanvasDevice({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', platform: 'Win32', maxTouchPoints: 0 }), false);
});

test('手机舞台页走更小的画布预算', () => {
  const doc = { getElementById: (id) => (id === 'mobileStage' ? {} : null) };
  assert.equal(isMobileCanvasBudget(doc, { userAgent: 'Chrome', platform: 'Win32', maxTouchPoints: 0 }), true);
  assert.equal(isMobileCanvasBudget({ getElementById: () => null }, { userAgent: 'Chrome', platform: 'Win32', maxTouchPoints: 0 }), false);
});

test('手机和 iOS 的背景图、地形缓存都低于 iOS 17 单张画布上限', () => {
  assert.equal(backgroundSheetPixelBudget({ mobile: true, ios: true }), MOBILE_SHEET_MAX_PIXELS);
  assert.equal(terrainCachePixelBudget({ mobile: true, ios: true }), MOBILE_CACHE_MAX_PIXELS);
  assert.ok(MOBILE_SHEET_MAX_PIXELS < IOS_CANVAS_MAX_PIXELS);
  assert.ok(MOBILE_CACHE_MAX_PIXELS < IOS_CANVAS_MAX_PIXELS);
  assert.ok(MOBILE_CACHE_MAX_PIXELS <= 4_000_000);
  assert.equal(canvasMaxSide({ ios: true }), 4096);
  assert.equal(backgroundSheetCacheLimit({ mobile: true, ios: true }), 2);
});

test('画布边长超过设备上限时按比例缩小', () => {
  const sized = clampCanvasSize(4674, 2160, { maxSide: 4096, maxPixels: 16_777_216 });
  assert.ok(sized.width <= 4096);
  assert.ok(sized.height <= 4096);
  assert.ok(sized.width * sized.height <= 16_777_216);
  assert.equal(sized.width, 4096);
});

test('对局画布和网格层都会把尺寸压进设备上限', () => {
  const viewJs = fs.readFileSync(new URL('./modules/view.js', import.meta.url), 'utf8');
  assert.match(viewJs, /clampCanvasSize/);
  assert.match(viewJs, /canvasMaxSide/);
});

test('手机开局最大缩放时背景专用图不再做成两千四百万像素', () => {
  const desktop = backgroundSheetTargetSize(2848, 1600, 4, 2337, 0.722, 24_000_000);
  assert.ok(desktop.width * desktop.height > IOS_CANVAS_MAX_PIXELS);

  const mobile = backgroundSheetTargetSize(2848, 1600, 4, 2337, 0.722, MOBILE_SHEET_MAX_PIXELS);
  assert.ok(mobile.width * mobile.height <= MOBILE_SHEET_MAX_PIXELS);
  assert.ok(mobile.width <= 4096);
  assert.ok(mobile.height <= 4096);
});
