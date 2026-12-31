import assert from 'node:assert/strict';
import test from 'node:test';
import {
  backgroundCoversCell,
  backgroundModeOf,
  backgroundSheetTargetSize,
  backgroundWorldWidth,
  backgroundZoomLevel,
  shouldUpsampleBackgroundSheet,
  cellHiddenByBackground,
  mapBackgroundUrl,
  releaseBackgroundSheets,
  terrainHiddenByBackground,
} from './mapBackground.js';
import fs from 'node:fs';
import { MOBILE_SHEET_MAX_PIXELS } from './canvasBudget.js';

const map = {
  id: 'map-1',
  width: 3,
  height: 2,
  background: '/assets/map/backgrounds/map-1.png',
  backgroundMode: 'wild',
  updatedAt: 9,
};

test('整张图地址带上更新时间，避免换图后还显示旧图', () => {
  assert.equal(mapBackgroundUrl(map), '/assets/map/backgrounds/map-1.png?v=9');
  assert.equal(mapBackgroundUrl({ background: '/assets/lords/a.png' }), '');
  assert.equal(backgroundModeOf('full'), 'full');
});

test('非城池区去地形只盖住城外格子，并藏起那里的地形', () => {
  const isCity = (x, y) => x === 0 && y === 0;
  assert.equal(backgroundCoversCell(map, 1, 0, isCity), true);
  assert.equal(backgroundCoversCell(map, 0, 0, isCity), false);
  assert.equal(terrainHiddenByBackground(map, 1, 0, isCity), true);
  assert.equal(terrainHiddenByBackground(map, 0, 0, isCity), false);
  assert.equal(cellHiddenByBackground(map, 1, 0, isCity), false);
});

test('缩小后背景宽度盖住看得见的地图，电脑默认倍率仍铺满窗口', () => {
  assert.equal(backgroundWorldWidth(1920, 1485, 1), 1920);
  assert.equal(backgroundWorldWidth(1920, 1485, 2), 1920);
  assert.ok(backgroundWorldWidth(1920, 3064, 0.54) >= 1920 / 0.54);
  assert.ok(backgroundWorldWidth(1920, 3064, 4) >= 3064);
});

test('缩放时换用不低于当前倍率的背景档', () => {
  assert.equal(backgroundZoomLevel(1), 1);
  assert.equal(backgroundZoomLevel(1.4), 2);
  assert.equal(backgroundZoomLevel(2), 2);
  assert.equal(backgroundZoomLevel(3), 4);
  assert.equal(backgroundZoomLevel(4), 4);
});

test('手机开局最大缩放时不再另做一张放大背景图', () => {
  assert.equal(shouldUpsampleBackgroundSheet({ mobile: true, level: 4 }), false);
  assert.equal(shouldUpsampleBackgroundSheet({ mobile: true, level: 2 }), false);
  assert.equal(shouldUpsampleBackgroundSheet({ mobile: false, level: 4 }), true);
  const backgroundJs = fs.readFileSync(new URL('./mapBackground.js', import.meta.url), 'utf8');
  assert.match(backgroundJs, /shouldUpsampleBackgroundSheet/);
});

test('背景专用图压进预算后，对齐 32 像素也不会再超出去', () => {
  const size = backgroundSheetTargetSize(2848, 1600, 4, 2337, 0.722, MOBILE_SHEET_MAX_PIXELS, 4096);
  assert.ok(size.width * size.height <= MOBILE_SHEET_MAX_PIXELS);
  assert.ok(size.width <= 4096);
  assert.ok(size.height <= 4096);
});

test('离开对局后释放地图背景专用图', () => {
  assert.equal(typeof releaseBackgroundSheets, 'function');
  const backgroundJs = fs.readFileSync(new URL('./mapBackground.js', import.meta.url), 'utf8');
  assert.match(backgroundJs, /export function releaseBackgroundSheets/);
  assert.match(backgroundJs, /releaseCanvas/);
});

test('整张图作为地图背景时藏起全部非城池区格子', () => {
  const isCity = (x, y) => x === 0 && y === 0;
  const full = { ...map, backgroundMode: 'full' };
  assert.equal(backgroundCoversCell(full, 0, 0, isCity), true);
  assert.equal(terrainHiddenByBackground(full, 1, 0, isCity), true);
  assert.equal(terrainHiddenByBackground(full, 0, 0, isCity), false);
  assert.equal(cellHiddenByBackground(full, 1, 0, isCity), true);
  assert.equal(cellHiddenByBackground(full, 0, 0, isCity), false);
  assert.equal(terrainHiddenByBackground(full, -1, 0, isCity), true);
});
