import assert from 'node:assert/strict';
import test from 'node:test';
import { hexMetrics } from './hex.js';
import {
  TERRAIN_BASE_CACHE_SCALE,
  fitTerrainCacheScale,
  groundPatternPhase,
  padWorldRect,
  paintHexBounds,
  rectContains,
  releaseMatchGroundCaches,
  shouldRebuildDetailCache,
  terrainDetailScale,
  terrainNeedsDetailCache,
  terrainUsesViewportCache,
  viewWorldRect,
  viewportCachePadding,
} from './mapGround.js';
import { IOS_CANVAS_MAX_PIXELS, MOBILE_CACHE_MAX_PIXELS, terrainCachePixelBudget } from './canvasBudget.js';
import fs from 'node:fs';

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

test('手机对局只建当前窗口地形缓存，不建整张大地图缓存', () => {
  assert.equal(terrainUsesViewportCache(4, 0.722, true), true);
  assert.equal(terrainUsesViewportCache(0.5, 0.722, true), true);
  assert.equal(terrainUsesViewportCache(1, 1, false), false);
  assert.equal(terrainUsesViewportCache(4, 1, false), true);
  const groundJs = fs.readFileSync(new URL('./mapGround.js', import.meta.url), 'utf8');
  assert.match(groundJs, /terrainUsesViewportCache/);
  assert.match(groundJs, /isMobileCanvasBudget/);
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

test('手机窗口地形缓存按屏幕分辨率绘制，缩小后也不对半发糊', () => {
  const viewW = 2337;
  const viewH = 1080;
  const dpr = 1687 / 2337;
  const mobilePad = viewportCachePadding(viewW, viewH, 1, true);
  assert.ok(mobilePad.x < viewW * 0.5);
  for (const scale of [0.285, 1, 4]) {
    const needed = terrainDetailScale(scale, dpr);
    const pad = viewportCachePadding(viewW, viewH, scale, true);
    const frame = {
      width: viewW / scale + pad.x * 2,
      height: viewH / scale + pad.y * 2,
    };
    const fitted = fitTerrainCacheScale(frame, needed, {
      maxPixels: MOBILE_CACHE_MAX_PIXELS,
      maxSide: 4096,
    });
    assert.ok(fitted, `scale ${scale} 应能建缓存`);
    assert.ok(
      fitted.scale >= needed * 0.95,
      `scale ${scale}: 缓存分辨率 ${fitted.scale} 低于镜头所需 ${needed}`,
    );
    assert.ok(fitted.width * fitted.height <= MOBILE_CACHE_MAX_PIXELS);
  }
});

test('地形缓存超出预算时按比例缩小，不直接对半砍分辨率', () => {
  const fitted = fitTerrainCacheScale({ width: 2000, height: 1200 }, 2, {
    maxPixels: 4_000_000,
    maxSide: 4096,
  });
  assert.ok(fitted);
  assert.ok(fitted.width * fitted.height <= 4_000_000);
  assert.ok(fitted.scale > 1.2, `按比例缩小后仍应接近预算，实际 ${fitted.scale}`);
  assert.ok(fitted.scale < 2);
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

test('缩小后地形绘制范围跟着镜头盖住整张地图', () => {
  const hex = hexMetrics(53, 40, 33);
  const ox = -572;
  const oy = -458;
  const zoomedOut = paintHexBounds(hex, ox, oy, {
    panX: 960 - (ox + hex.totalW / 2) * 0.54,
    panY: 540 - (oy + hex.totalH / 2) * 0.54,
    scale: 0.54,
    viewW: 1920,
    viewH: 1080,
  });
  assert.ok(zoomedOut.minX <= 0);
  assert.ok(zoomedOut.minY <= 0);
  assert.ok(zoomedOut.maxX >= 52);
  assert.ok(zoomedOut.maxY >= 39);

  const scaleOne = paintHexBounds(hex, ox, oy, {
    panX: 0,
    panY: 0,
    scale: 1,
    viewW: 1920,
    viewH: 1080,
  });
  assert.ok(scaleOne.maxX < 52 || scaleOne.maxY < 39);
});

test('高清地面缓存换原点后同一世界坐标仍采到同一图案', () => {
  const scale = 4;
  const patternOrigin = 12;
  const world = 90;
  const sample = (frameOrigin) => {
    const phase = groundPatternPhase(frameOrigin, scale, { patternOrigin });
    return (world - frameOrigin) * scale - phase;
  };
  assert.equal(sample(40), sample(88));
  assert.equal(sample(40), (world - patternOrigin) * scale);
});

test('手机地形缓存预算低于 iOS 17 单张画布上限', () => {
  assert.equal(terrainCachePixelBudget({ mobile: true, ios: true }), MOBILE_CACHE_MAX_PIXELS);
  assert.ok(MOBILE_CACHE_MAX_PIXELS < IOS_CANVAS_MAX_PIXELS);
  const groundJs = fs.readFileSync(new URL('./mapGround.js', import.meta.url), 'utf8');
  assert.match(groundJs, /terrainCachePixelBudget/);
  assert.match(groundJs, /canvasMaxSide/);
});

test('离开对局后释放地形缓存画布', () => {
  assert.equal(typeof releaseMatchGroundCaches, 'function');
  const groundJs = fs.readFileSync(new URL('./mapGround.js', import.meta.url), 'utf8');
  assert.match(groundJs, /export function releaseMatchGroundCaches/);
  assert.match(groundJs, /releaseCanvas/);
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
