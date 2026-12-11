import test from 'node:test';
import assert from 'node:assert/strict';
import { followActions, followCamera, worldAt } from './replayPlayback.js';

const file = {
  players: [{ uid: 1, name: '甲' }, { uid: 2, name: '乙' }],
  map: { cities: [{ id: 'a', name: '甲城', x: 1, y: 1 }] },
  frames: [
    { t: 0, full: true, day: 1, cities: [{ id: 'a', ownerUid: 1, level: 1 }], marches: [], battles: [], resources: [
      { uid: 1, money: 1, food: 1, troops: 1, honor: 1 },
      { uid: 2, money: 4, food: 4, troops: 4, honor: 4 },
    ] },
    { t: 1000, resources: [{ uid: 1, money: 9 }] },
  ],
  actions: [
    { t: 100, uid: 1, text: '出兵 1', x: 2, y: 3 },
    { t: 200, uid: 2, text: '购买粮 1 份' },
  ],
};

test('拖到 1 秒看到差量后的钱', () => {
  const world = worldAt(file, 1000, { marks: [] });
  assert.equal(world.resources.find((row) => row.uid === 1).money, 9);
  assert.equal(world.resources.find((row) => row.uid === 1).food, 1);
});

test('跟随只留下这个玩家的操作', () => {
  assert.deepEqual(followActions(file, 1).map((row) => row.text), ['出兵 1']);
});

test('镜头框住这个玩家的城和部队', () => {
  const world = worldAt(file, 0, { marks: [] });
  world.marches.push({ id: 'm', uid: 1, x: 8, y: 9, troops: 3, status: 'marching' });
  const box = followCamera(world, 1);
  assert.equal(box.points.some((point) => point.x === 1 && point.y === 1), true);
  assert.equal(box.points.some((point) => point.x === 8 && point.y === 9), true);
});
