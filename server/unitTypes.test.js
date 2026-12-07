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
  assert.equal(hitDamage('cavalry', 'infantry'), 1);
  assert.equal(hitDamage('infantry', 'archer'), 1);
  assert.equal(hitDamage('archer', 'cavalry'), 1);
  assert.equal(hitDamage('infantry', 'infantry'), 1);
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

test('步兵克制骑兵，损失 1 名步兵对应 2 名骑兵', () => {
  const result = resolveExchange({
    ticks: 5,
    wall: 0,
    armies: [
      { id: 'horse', side: 'attacker', unitType: 'cavalry', troops: 10, joinedAt: 0 },
      { id: 'foot', side: 'defender', unitType: 'infantry', troops: 10, joinedAt: 0 },
    ],
  });
  const byId = Object.fromEntries(result.armies.map((row) => [row.id, row.troops]));
  assert.deepEqual(byId, { horse: 0, foot: 5 });
});

test('1 名骑兵对 1 名弓兵时留下骑兵', () => {
  const result = resolveExchange({
    ticks: 1,
    wall: 0,
    armies: [
      { id: 'horse', side: 'attacker', unitType: 'cavalry', troops: 1, joinedAt: 0 },
      { id: 'arch', side: 'defender', unitType: 'archer', troops: 1, joinedAt: 0 },
    ],
  });
  const byId = Object.fromEntries(result.armies.map((row) => [row.id, row.troops]));
  assert.deepEqual(byId, { horse: 1, arch: 0 });
});

test('弓兵人数正好够吃下克制伤害时仍会还手', () => {
  const result = resolveExchange({
    ticks: 1,
    wall: 0,
    armies: [
      { id: 'horse', side: 'attacker', unitType: 'cavalry', troops: 2, joinedAt: 0 },
      { id: 'arch', side: 'defender', unitType: 'archer', troops: 2, joinedAt: 0 },
    ],
  });
  const byId = Object.fromEntries(result.armies.map((row) => [row.id, row.troops]));
  assert.deepEqual(byId, { horse: 1, arch: 0 });
});

test('3 名骑兵打 3 名弓兵，最后剩下 2 名骑兵', () => {
  const result = resolveExchange({
    ticks: 2,
    wall: 0,
    armies: [
      { id: 'horse', side: 'attacker', unitType: 'cavalry', troops: 3, joinedAt: 0 },
      { id: 'arch', side: 'defender', unitType: 'archer', troops: 3, joinedAt: 0 },
    ],
  });
  const byId = Object.fromEntries(result.armies.map((row) => [row.id, row.troops]));
  assert.deepEqual(byId, { horse: 2, arch: 0 });
});

test('同兵种 1 对 1 双方都没', () => {
  const result = resolveExchange({
    ticks: 1,
    wall: 0,
    armies: [
      { id: 'a', side: 'attacker', unitType: 'infantry', troops: 1, joinedAt: 0 },
      { id: 'b', side: 'defender', unitType: 'infantry', troops: 1, joinedAt: 0 },
    ],
  });
  const byId = Object.fromEntries(result.armies.map((row) => [row.id, row.troops]));
  assert.deepEqual(byId, { a: 0, b: 0 });
});

test('双方都有多个兵种时，守方按给定顺序一种扣完再换，攻方按部队轮流挨打', () => {
  const armies = [
    { id: 'atk-arch', side: 'attacker', unitType: 'archer', troops: 30, joinedAt: 0 },
    { id: 'atk-foot', side: 'attacker', unitType: 'infantry', troops: 30, joinedAt: 1 },
    { id: 'def-horse', side: 'defender', unitType: 'cavalry', troops: 3, joinedAt: 0 },
    { id: 'def-foot', side: 'defender', unitType: 'infantry', troops: 10, joinedAt: 1 },
    { id: 'def-arch', side: 'defender', unitType: 'archer', troops: 10, joinedAt: 2 },
  ];
  const first = resolveExchange({
    ticks: 1,
    wall: 0,
    defenderLossOrder: ['cavalry', 'infantry', 'archer'],
    armies,
  });
  const atTick1 = Object.fromEntries(first.armies.map((row) => [row.id, row.troops]));
  assert.equal(atTick1['def-horse'], 0);
  assert.equal(atTick1['def-foot'], 10);
  assert.equal(atTick1['def-arch'], 10);
  assert.equal(atTick1['atk-arch'], 26);
  assert.equal(atTick1['atk-foot'], 30);

  const second = resolveExchange({
    ticks: 2,
    wall: 0,
    defenderLossOrder: ['cavalry', 'infantry', 'archer'],
    armies,
  });
  const atTick2 = Object.fromEntries(second.armies.map((row) => [row.id, row.troops]));
  assert.equal(atTick2['def-horse'], 0);
  assert.equal(atTick2['def-foot'], 7);
  assert.equal(atTick2['def-arch'], 10);
  assert.equal(atTick2['atk-arch'], 26);
  assert.equal(atTick2['atk-foot'], 27);
});

test('只有一方一种兵时，仍先打克制的兵种', () => {
  const result = resolveExchange({
    ticks: 1,
    wall: 0,
    defenderLossOrder: ['infantry', 'archer', 'cavalry'],
    armies: [
      { id: 'horse', side: 'attacker', unitType: 'cavalry', troops: 10, joinedAt: 0 },
      { id: 'foot', side: 'defender', unitType: 'infantry', troops: 10, joinedAt: 0 },
      { id: 'arch', side: 'defender', unitType: 'archer', troops: 10, joinedAt: 1 },
      { id: 'cav', side: 'defender', unitType: 'cavalry', troops: 10, joinedAt: 2 },
    ],
  });
  const byId = Object.fromEntries(result.armies.map((row) => [row.id, row.troops]));
  assert.equal(byId.arch, 8);
  assert.equal(byId.foot, 10);
  assert.equal(byId.cav, 10);
});

test('城防按攻方入场顺序吸收，溢出打到当前扣血的守军', () => {
  const result = resolveExchange({
    ticks: 1,
    wall: 2,
    defenderLossOrder: ['infantry', 'archer'],
    armies: [
      { id: 'first', side: 'attacker', unitType: 'archer', troops: 10, joinedAt: 0 },
      { id: 'second', side: 'attacker', unitType: 'cavalry', troops: 10, joinedAt: 1 },
      { id: 'foot', side: 'defender', unitType: 'infantry', troops: 10, joinedAt: 0 },
      { id: 'arch', side: 'defender', unitType: 'archer', troops: 10, joinedAt: 1 },
    ],
  });
  assert.equal(result.wall, 0);
  const byId = Object.fromEntries(result.armies.map((row) => [row.id, row.troops]));
  assert.equal(byId.foot, 9);
  assert.equal(byId.arch, 10);
});

test('粮耗高的兵种先裁，粮耗相同人数多的先裁', () => {
  assert.deepEqual(cutOrder([
    { unitType: 'infantry', troops: 30, rate: 1 },
    { unitType: 'archer', troops: 10, rate: 1 },
    { unitType: 'cavalry', troops: 4, rate: 2 },
  ]), ['cavalry', 'infantry', 'archer']);
});
