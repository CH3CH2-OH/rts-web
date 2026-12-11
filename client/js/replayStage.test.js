import test from 'node:test';
import assert from 'node:assert/strict';
import { aimReplayCamera, hasReplayGrid, pointAlongPath } from './replayStage.js';

test('路径中点落在两格正中', () => {
  const mid = pointAlongPath([{ x: 0, y: 0 }, { x: 10, y: 0 }], 0.5);
  assert.equal(mid.x, 5);
  assert.equal(mid.y, 0);
});

test('有格子才算能画出地图', () => {
  assert.equal(hasReplayGrid({ width: 2, height: 1, grid: ['....'] }), true);
  assert.equal(hasReplayGrid({ cities: [{ id: 'a', x: 1, y: 1 }] }), false);
});

test('镜头对准城池时偏移是有限数', () => {
  const camera = aimReplayCamera(800, 600, {
    width: 4,
    height: 3,
    grid: ['........', '........', '........'],
    cities: [{ id: 'a', x: 1, y: 1 }],
  }, { x: 1, y: 1 });
  assert.equal(Number.isFinite(camera.panX), true);
  assert.equal(Number.isFinite(camera.panY), true);
  assert.equal(camera.scale > 1, true);
});
