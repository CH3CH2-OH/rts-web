import test from 'node:test';
import assert from 'node:assert/strict';
import {
  countsOf, hitDamage, pickTarget, resolveExchange, cutOrder,
} from './unitTypes.js';

test('没有分兵种的旧兵数全部算步兵', () => {
  assert.deepEqual(countsOf({ troops: 12 }), {
    infantry: 12, archer: 0, cavalry: 0, troops: 12,
  });
});

test('克制打掉 2，同兵种打掉 1', () => {
  assert.equal(hitDamage('archer', 'infantry'), 2);
  assert.equal(hitDamage('cavalry', 'archer'), 2);
  assert.equal(hitDamage('infantry', 'cavalry'), 2);
  assert.equal(hitDamage('infantry', 'infantry'), 1);
  assert.equal(hitDamage('archer', 'cavalry'), 1);
});

test('优先打克制兵种里人数最多的，人数相同打先入场的', () => {
  const enemies = [
    { id: 'late', unitType: 'infantry', troops: 10, joinedAt: 2 },
    { id: 'early', unitType: 'infantry', troops: 10, joinedAt: 1 },
    { id: 'horse', unitType: 'cavalry', troops: 50, joinedAt: 0 },
  ];
  assert.equal(pickTarget({ unitType: 'archer' }, enemies).id, 'early');
});

test('弓兵和步兵打骑兵时，骑兵只还手打弓兵', () => {
  const result = resolveExchange({
    ticks: 1,
    wall: 0,
    armies: [
      { id: 'arch', side: 'attacker', unitType: 'archer', troops: 100, joinedAt: 0 },
      { id: 'foot', side: 'attacker', unitType: 'infantry', troops: 100, joinedAt: 1 },
      { id: 'horse', side: 'defender', unitType: 'cavalry', troops: 100, joinedAt: 0 },
    ],
  });
  const byId = Object.fromEntries(result.armies.map((row) => [row.id, row.troops]));
  assert.deepEqual(byId, { arch: 98, foot: 100, horse: 97 });
});

test('城防按攻方入场顺序吸收，溢出打到选中的守军', () => {
  const result = resolveExchange({
    ticks: 1,
    wall: 3,
    armies: [
      { id: 'first', side: 'attacker', unitType: 'archer', troops: 10, joinedAt: 0 },
      { id: 'second', side: 'attacker', unitType: 'cavalry', troops: 10, joinedAt: 1 },
      { id: 'foot', side: 'defender', unitType: 'infantry', troops: 10, joinedAt: 0 },
      { id: 'arch', side: 'defender', unitType: 'archer', troops: 10, joinedAt: 1 },
    ],
  });
  assert.equal(result.wall, 0);
  const byId = Object.fromEntries(result.armies.map((row) => [row.id, row.troops]));
  assert.equal(byId.foot, 10);
  assert.equal(byId.arch, 9);
});

test('粮耗高的兵种先裁，粮耗相同人数多的先裁', () => {
  assert.deepEqual(cutOrder([
    { unitType: 'infantry', troops: 30, rate: 1 },
    { unitType: 'archer', troops: 10, rate: 1 },
    { unitType: 'cavalry', troops: 4, rate: 2 },
  ]), ['cavalry', 'infantry', 'archer']);
});
