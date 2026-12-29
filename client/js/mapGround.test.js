import assert from 'node:assert/strict';
import test from 'node:test';
import {
  TERRAIN_BASE_CACHE_SCALE,
  padWorldRect,
  rectContains,
  shouldRebuildDetailCache,
  terrainDetailScale,
  terrainNeedsDetailCache,
  viewWorldRect,
  viewportCachePadding,
} from './mapGround.js';

test('屏幕所需地形分辨率等于镜头倍率乘屏幕像素比', () => {
  assert.equal(terrainDetailScale(1, 1), 1);
  assert.equal(terrainDetailScale(4, 1), 4);
  assert.equal(terrainDetailScale(2, 2), 4);
  assert.equal(terrainDetailScale(4, 2), 8);
});

test('所需分辨率不超过基础缓存档时继续用全图缓存', () => {
  assert.equal(TERRAIN_BASE_CACHE_SCALE, 2);
  assert.equal(terrainNeedsDetailCache(1, 1), false);
  assert.equal(terrainNeedsDetailCache(2, 1), false);
  assert.equal(terrainNeedsDetailCache(2, 2), true);
  assert.equal(terrainNeedsDetailCache(4, 1), true);
});

test('可见区按镜头和窗口换成世界坐标', () => {
  assert.deepEqual(viewWorldRect(-100, -40, 2, 800, 600), {
    x0: 50,
    y0: 20,
    x1: 450,
    y1: 320,
  });
});

test('高清缓存比当前窗口多留半屏余量', () => {
  const pad = viewportCachePadding(800, 600, 4);
  assert.equal(pad.x, 100);
  assert.equal(pad.y, 75);
  assert.deepEqual(padWorldRect({ x0: 10, y0: 20, x1: 30, y1: 40 }, 5, 6), {
    x0: 5,
    y0: 14,
    x1: 35,
    y1: 46,
  });
});

test('拖动仍在余量内时不重建高清缓存', () => {
  const cacheRect = { x0: 0, y0: 0, x1: 200, y1: 160 };
  const viewRect = { x0: 20, y0: 10, x1: 120, y1: 90 };
  assert.equal(rectContains(cacheRect, viewRect), true);
  assert.equal(shouldRebuildDetailCache({
    settled: true,
    neededScale: 4,
    cacheScale: 4,
    cacheRect,
    viewRect,
  }), false);
});

test('缩放动画或拖出余量后才重建高清缓存', () => {
  const cacheRect = { x0: 0, y0: 0, x1: 200, y1: 160 };
  assert.equal(shouldRebuildDetailCache({
    settled: false,
    neededScale: 4,
    cacheScale: 2,
    cacheRect,
    viewRect: { x0: 20, y0: 10, x1: 120, y1: 90 },
  }), false);
  assert.equal(shouldRebuildDetailCache({
    settled: true,
    neededScale: 4,
    cacheScale: 4,
    cacheRect,
    viewRect: { x0: 20, y0: 10, x1: 220, y1: 90 },
  }), true);
  assert.equal(shouldRebuildDetailCache({
    settled: true,
    neededScale: 4,
    cacheScale: 2,
    cacheRect,
    viewRect: { x0: 20, y0: 10, x1: 120, y1: 90 },
  }), true);
});
