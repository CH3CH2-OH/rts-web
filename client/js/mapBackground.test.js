import assert from 'node:assert/strict';
import test from 'node:test';
import {
  backgroundCoversCell,
  backgroundModeOf,
  backgroundZoomLevel,
  cellHiddenByBackground,
  mapBackgroundUrl,
  terrainHiddenByBackground,
} from './mapBackground.js';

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

test('缩放时换用不低于当前倍率的背景档', () => {
  assert.equal(backgroundZoomLevel(1), 1);
  assert.equal(backgroundZoomLevel(1.4), 2);
  assert.equal(backgroundZoomLevel(2), 2);
  assert.equal(backgroundZoomLevel(3), 4);
  assert.equal(backgroundZoomLevel(4), 4);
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
