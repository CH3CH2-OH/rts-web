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

test('攻方有弓兵和步兵、守方只有骑兵时，这一拍只由先入场的弓兵交手', () => {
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
  assert.deepEqual(byId, { arch: 98, foot: 100, horse: 99 });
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

test('局外建筑交战不形成克制，弓兵打步兵只造成加成后的 1 倍', () => {
  const trace = [];
  const result = resolveExchange({
    ticks: 1,
    wall: 0,
    plainCombat: true,
    damageOf: (army) => (army.side === 'attacker' ? 10 : 1),
    trace,
    armies: [
      { id: 'arch', side: 'attacker', unitType: 'archer', troops: 8, joinedAt: 0 },
      { id: 'foot', side: 'defender', unitType: 'infantry', troops: 8, joinedAt: 0 },
    ],
  });
  const byId = Object.fromEntries(result.armies.map((row) => [row.id, row.troops]));
  assert.deepEqual(byId, { arch: 8, foot: 0 });
  assert.deepEqual(trace[0].countered, []);
});

test('有伤害加成时，1 兵对 1 兵不再保留克制方', () => {
  const result = resolveExchange({
    ticks: 1,
    wall: 0,
    damageOf: (army) => (army.side === 'attacker' ? 10 : 1),
    armies: [
      { id: 'arch', side: 'attacker', unitType: 'archer', troops: 1, joinedAt: 0 },
      { id: 'horse', side: 'defender', unitType: 'cavalry', troops: 1, joinedAt: 0 },
    ],
  });
  const byId = Object.fromEntries(result.armies.map((row) => [row.id, row.troops]));
  assert.deepEqual(byId, { arch: 0, horse: 0 });
});

test('没有人数差加成时，1 兵克制 1 兵，被克制的一方归零，克制方留下这 1 兵', () => {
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

test('被克制方有 10 倍加成时，克制方受到 10，被克制方受到 2，人不够就归零', () => {
  const result = resolveExchange({
    ticks: 1,
    wall: 0,
    damageOf: (army) => (army.side === 'attacker' ? 10 : 1),
    armies: [
      { id: 'arch', side: 'attacker', unitType: 'archer', troops: 1, joinedAt: 0 },
      { id: 'horse', side: 'defender', unitType: 'cavalry', troops: 3, joinedAt: 0 },
      { id: 'other', side: 'defender', unitType: 'cavalry', troops: 8, joinedAt: 1 },
    ],
  });
  const byId = Object.fromEntries(result.armies.map((row) => [row.id, row.troops]));
  assert.deepEqual(byId, { arch: 0, horse: 0, other: 8 });
});

test('伤害溢出时这支部队归零，对方这一拍不再掉人', () => {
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
  const oneShot = resolveExchange({
    ticks: 1,
    wall: 0,
    damageOf: (army) => (army.side === 'attacker' ? 5 : 1),
    armies: [
      { id: 'foot', side: 'attacker', unitType: 'infantry', troops: 6, joinedAt: 0 },
      { id: 'hold', side: 'defender', unitType: 'infantry', troops: 2, joinedAt: 0 },
    ],
  });
  const shot = Object.fromEntries(oneShot.armies.map((row) => [row.id, row.troops]));
  assert.deepEqual(shot, { foot: 6, hold: 0 });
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
  assert.equal(atTick1['def-horse'], 2);
  assert.equal(atTick1['def-foot'], 10);
  assert.equal(atTick1['def-arch'], 10);
  assert.equal(atTick1['atk-arch'], 28);
  assert.equal(atTick1['atk-foot'], 30);

  const second = resolveExchange({
    ticks: 2,
    wall: 0,
    defenderLossOrder: ['cavalry', 'infantry', 'archer'],
    armies,
  });
  const atTick2 = Object.fromEntries(second.armies.map((row) => [row.id, row.troops]));
  assert.equal(atTick2['def-horse'], 0);
  assert.equal(atTick2['def-foot'], 10);
  assert.equal(atTick2['def-arch'], 10);
  assert.equal(atTick2['atk-arch'], 28);
  assert.equal(atTick2['atk-foot'], 29);
});

test('攻方只剩骑兵时，守方其他兵种不会在同一拍一起开火', () => {
  const result = resolveExchange({
    ticks: 1,
    wall: 0,
    defenderLossOrder: ['archer', 'infantry'],
    armies: [
      { id: 'horse', side: 'attacker', unitType: 'cavalry', troops: 4, joinedAt: 0 },
      { id: 'arch', side: 'defender', unitType: 'archer', troops: 14, joinedAt: 0 },
      { id: 'foot', side: 'defender', unitType: 'infantry', troops: 23, joinedAt: 1 },
    ],
  });
  const byId = Object.fromEntries(result.armies.map((row) => [row.id, row.troops]));
  assert.equal(byId.horse, 3);
  assert.equal(byId.arch, 12);
  assert.equal(byId.foot, 23);
  const trace = [];
  resolveExchange({
    ticks: 1,
    wall: 0,
    defenderLossOrder: ['archer', 'infantry'],
    trace,
    armies: [
      { id: 'horse', side: 'attacker', unitType: 'cavalry', name: '234', troops: 4, joinedAt: 0 },
      { id: 'arch', side: 'defender', unitType: 'archer', name: '345', troops: 14, joinedAt: 0 },
      { id: 'foot', side: 'defender', unitType: 'infantry', name: '345', troops: 23, joinedAt: 1 },
    ],
  });
  assert.equal(trace.length, 1);
  assert.deepEqual(trace[0].changes.map((row) => [row.name, row.unitType, row.from, row.to, row.countered]), [
    ['234', 'cavalry', 4, 3, false],
    ['345', 'archer', 14, 12, true],
  ]);
  assert.deepEqual(trace[0].countered.map((row) => row.unitType), ['archer']);
});

test('城防按攻方入场顺序吸收普通伤害，克制不会多扣城防', () => {
  const trace = [];
  const result = resolveExchange({
    ticks: 1,
    wall: 2,
    defenderLossOrder: ['infantry', 'archer'],
    trace,
    armies: [
      { id: 'first', side: 'attacker', unitType: 'archer', name: '弓', troops: 10, joinedAt: 0 },
      { id: 'second', side: 'attacker', unitType: 'cavalry', troops: 10, joinedAt: 1 },
      { id: 'foot', side: 'defender', unitType: 'infantry', name: '步', troops: 10, joinedAt: 0 },
      { id: 'arch', side: 'defender', unitType: 'archer', troops: 10, joinedAt: 1 },
    ],
  });
  assert.equal(result.wall, 1);
  const byId = Object.fromEntries(result.armies.map((row) => [row.id, row.troops]));
  assert.equal(byId.foot, 10);
  assert.equal(byId.arch, 10);
  assert.equal(byId.first, 10);
  assert.equal(byId.second, 10);
  assert.equal(result.attackerFocusId, 'second');
  assert.equal(result.defenderFocusId, '');
  assert.deepEqual(trace[0].countered, []);
  assert.deepEqual(trace[0].changes, []);
  assert.equal(trace[0].wallFrom, 2);
  assert.equal(trace[0].wallTo, 1);
});

test('城防还在时只扣城防，人数倍伤不打到守军', () => {
  const result = resolveExchange({
    ticks: 1,
    wall: 10,
    damageOf: (army) => (army.side === 'attacker' ? 10 : 1),
    wallDamageOf: () => 1,
    armies: [
      { id: 'foot', side: 'attacker', unitType: 'infantry', troops: 20, joinedAt: 0 },
      { id: 'hold', side: 'defender', unitType: 'infantry', troops: 20, joinedAt: 0 },
    ],
  });
  const byId = Object.fromEntries(result.armies.map((row) => [row.id, row.troops]));
  assert.equal(result.wall, 9);
  assert.equal(byId.hold, 20);
  assert.equal(byId.foot, 20);
});

test('只剩城防时不按人数倍伤扣城防', () => {
  const result = resolveExchange({
    ticks: 1,
    wall: 10,
    damageOf: () => 10,
    wallDamageOf: () => 1,
    armies: [
      { id: 'foot', side: 'attacker', unitType: 'infantry', troops: 5, joinedAt: 0 },
    ],
  });
  assert.equal(result.wall, 9);
  assert.equal(result.armies[0].troops, 5);
});

test('城防还在时这一击不把克制漏给守军，城防没了才按克制结算', () => {
  const blocked = resolveExchange({
    ticks: 1,
    wall: 1,
    damageOf: (army) => (army.side === 'attacker' ? 3 : 1),
    armies: [
      { id: 'arch', side: 'attacker', unitType: 'archer', troops: 10, joinedAt: 0 },
      { id: 'foot', side: 'defender', unitType: 'infantry', troops: 10, joinedAt: 0 },
    ],
  });
  const blockedById = Object.fromEntries(blocked.armies.map((row) => [row.id, row.troops]));
  assert.equal(blocked.wall, 0);
  assert.equal(blockedById.foot, 10);
  assert.equal(blockedById.arch, 10);
  const followed = resolveExchange({
    ticks: 2,
    wall: 1,
    damageOf: (army) => (army.side === 'attacker' ? 3 : 1),
    armies: [
      { id: 'arch', side: 'attacker', unitType: 'archer', troops: 10, joinedAt: 0 },
      { id: 'foot', side: 'defender', unitType: 'infantry', troops: 10, joinedAt: 0 },
    ],
  });
  const followedById = Object.fromEntries(followed.armies.map((row) => [row.id, row.troops]));
  assert.equal(followed.wall, 0);
  assert.equal(followedById.foot, 4);
  assert.equal(followedById.arch, 9);

  const open = resolveExchange({
    ticks: 1,
    wall: 0,
    armies: [
      { id: 'arch', side: 'attacker', unitType: 'archer', troops: 10, joinedAt: 0 },
      { id: 'foot', side: 'defender', unitType: 'infantry', troops: 10, joinedAt: 0 },
    ],
  });
  const openById = Object.fromEntries(open.armies.map((row) => [row.id, row.troops]));
  assert.equal(openById.foot, 8);
  assert.equal(openById.arch, 9);
});

test('粮耗高的兵种先裁，粮耗相同人数多的先裁', () => {
  assert.deepEqual(cutOrder([
    { unitType: 'infantry', troops: 30, rate: 1 },
    { unitType: 'archer', troops: 10, rate: 1 },
    { unitType: 'cavalry', troops: 4, rate: 2 },
  ]), ['cavalry', 'infantry', 'archer']);
});
