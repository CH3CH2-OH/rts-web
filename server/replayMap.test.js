import test from 'node:test';
import assert from 'node:assert/strict';
import { findReplayMap, replayMapSnapshot } from './replayMap.js';

test('快照留下格子和地形，够单独把地图画出来', () => {
  const snap = replayMapSnapshot({
    id: 'map-1',
    name: '战场',
    width: 2,
    height: 1,
    grid: ['00..'],
    terrain: ['k.'],
    wildTerrain: 'i',
    cities: [{ id: 'a', name: '甲', x: 0, y: 0, level: 2, color: '#abc', extra: 1 }],
  });
  assert.equal(snap.width, 2);
  assert.deepEqual(snap.grid, ['00..']);
  assert.deepEqual(snap.terrain, ['k.']);
  assert.equal(snap.cities[0].color, '#abc');
  assert.equal(snap.cities[0].extra, undefined);
});

test('没有格子时只留城池坐标', () => {
  const snap = replayMapSnapshot({ cities: [{ id: 'a', name: '甲', x: 1, y: 2 }] });
  assert.equal(snap.grid, undefined);
  assert.equal(snap.cities[0].x, 1);
});

test('按城池编号和坐标找回原来的地图', () => {
  const maps = [
    { width: 2, height: 1, grid: ['....'], cities: [{ id: 'a', x: 0, y: 0 }] },
    { id: 'right', width: 2, height: 1, grid: ['00..'], terrain: ['k.'], cities: [{ id: 'a', name: '甲', x: 1, y: 2, color: '#fff' }] },
  ];
  const found = findReplayMap(maps, [{ id: 'a', x: 1, y: 2 }]);
  assert.equal(found.id, 'right');
  assert.deepEqual(found.grid, ['00..']);
});

test('坐标对不上就不拿另一张地图充数', () => {
  const maps = [{ width: 2, height: 1, grid: ['00..'], cities: [{ id: 'a', x: 0, y: 0 }] }];
  assert.equal(findReplayMap(maps, [{ id: 'a', x: 3, y: 3 }]), null);
});
