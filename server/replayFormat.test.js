import test from 'node:test';
import assert from 'node:assert/strict';
import { actionEntry, applyFrames, diffFrame, matchReplayId } from './replayFormat.js';

test('对局编号用房间编号和开局时刻', () => {
  assert.equal(matchReplayId('room-1', 1000), 'room-1-1000');
});

test('第一帧保留全部局面，之后只留变化', () => {
  const first = diffFrame(null, {
    t: 0,
    day: 1,
    cities: [{ id: 'a', ownerUid: 1, level: 1 }],
    marches: [{ id: 'm1', uid: 1, x: 2, y: 3, troops: 10, status: 'marching' }],
    battles: [],
    resources: [{ uid: 1, money: 5, food: 6, troops: 7, honor: 8 }],
  });
  assert.equal(first.full, true);
  assert.equal(first.cities.length, 1);
  const second = diffFrame(first, {
    t: 1000,
    day: 1,
    cities: [{ id: 'a', ownerUid: 2, level: 1 }],
    marches: [],
    battles: [{ id: 'b1', cityId: 'a', x: 2, y: 3 }],
    resources: [{ uid: 1, money: 9, food: 6, troops: 7, honor: 8 }],
  });
  assert.equal(second.full, undefined);
  assert.deepEqual(second.cities, [{ id: 'a', ownerUid: 2, level: 1 }]);
  assert.deepEqual(second.marchesRemoved, ['m1']);
  assert.equal(second.resources[0].money, 9);
  assert.equal(second.resources[0].food, undefined);
});

test('从第一帧施加差量得到目标时刻的局面', () => {
  const frames = [
    diffFrame(null, {
      t: 0, day: 1,
      cities: [{ id: 'a', ownerUid: 1, level: 1 }],
      marches: [{ id: 'm1', uid: 1, x: 0, y: 0, troops: 4, status: 'marching' }],
      battles: [],
      resources: [{ uid: 1, money: 1, food: 1, troops: 1, honor: 1 }],
    }),
  ];
  frames.push(diffFrame(frames[0], {
    t: 1000, day: 2,
    cities: [{ id: 'a', ownerUid: 1, level: 1 }],
    marches: [{ id: 'm1', uid: 1, x: 3, y: 4, troops: 4, status: 'marching' }],
    battles: [],
    resources: [{ uid: 1, money: 1, food: 1, troops: 1, honor: 2 }],
  }));
  const world = applyFrames(frames, 1000);
  assert.equal(world.day, 2);
  assert.equal(world.marches[0].x, 3);
  assert.equal(world.resources[0].honor, 2);
});

test('操作条目带着时间和文案', () => {
  assert.deepEqual(actionEntry({ t: 1500, uid: 7, text: '出兵 100', x: 4, y: 5 }), {
    t: 1500, uid: 7, text: '出兵 100', x: 4, y: 5,
  });
});
