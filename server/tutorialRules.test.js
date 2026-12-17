import test from 'node:test';
import assert from 'node:assert/strict';
import { tutorialAdvance, tutorialLayout, tutorialRuleError } from './tutorialRules.js';

function indexAt(map) {
  return (x, y) => {
    const row = map.grid[y];
    if (!row) return -1;
    const code = String(row).slice(x * 2, x * 2 + 2);
    if (!code || code === '..') return -1;
    return parseInt(code, 16);
  };
}

function mapOf() {
  return {
    width: 3,
    height: 1,
    grid: ['000102'],
    cities: [
      { id: 'a', level: 1 },
      { id: 'n', level: 2 },
      { id: 'b', level: 1 },
    ],
  };
}

function input(extra = {}) {
  return {
    map: mapOf(),
    cityIndexAt: indexAt(mapOf()),
    buildings: [{ id: 'field', name: '田地', enabled: true, costMoney: 30, costFood: 0, costTroops: 0, costHonor: 0 }],
    lords: [{ id: 1, name: '甲' }, { id: 2, name: '乙' }],
    fixed: {
      startMoney: 100,
      startFood: 100,
      recruitPayKind: 'money',
      recruitPrice: 10,
      cabinetMax: 3,
    },
    ...extra,
  };
}

test('共边的 1 级城分给玩家，另一座 1 级城分给教习，邻城保持无主', () => {
  const layout = tutorialLayout(input());
  assert.deepEqual(layout, { cityA: 'a', cityB: 'b', cityN: 'n' });
  assert.equal(tutorialRuleError(input()), '');
});

test('只有两座互相共边的 1 级城时不能把目标分给教习', () => {
  const map = {
    width: 2,
    height: 1,
    grid: ['0001'],
    cities: [{ id: 'a', level: 1 }, { id: 'b', level: 1 }],
  };
  const sample = input({ map, cityIndexAt: indexAt(map) });
  assert.equal(tutorialLayout(sample), null);
  assert.match(tutorialRuleError(sample), /1 级城/);
});

test('田地含兵耗、招兵用元宝、主公不足、内阁上限为 0 都不能用', () => {
  assert.match(tutorialRuleError(input({
    buildings: [{ id: 'field', name: '田地', enabled: true, costMoney: 30, costFood: 0, costTroops: 1, costHonor: 0 }],
  })), /田地/);
  assert.match(tutorialRuleError(input({ fixed: { ...input().fixed, recruitPayKind: 'premium' } })), /钱或粮/);
  assert.match(tutorialRuleError(input({ lords: [{ id: 1 }] })), /主公/);
  assert.match(tutorialRuleError(input({ fixed: { ...input().fixed, cabinetMax: 0 } })), /内阁/);
  assert.match(tutorialRuleError(input({ fixed: { ...input().fixed, startMoney: 30 } })), /钱/);
});

test('四步只接受当前这一下，招兵到账才给出征', () => {
  const progress = { step: 'farm', cityA: 'a', cityN: 'n' };
  assert.equal(tutorialAdvance(progress, { kind: 'recruit' }).error, '请按引导操作');
  const farmed = tutorialAdvance(progress, { kind: 'build', cityId: 'a', buildingId: 'field' });
  assert.equal(farmed.step, 'recruit');
  const recruited = tutorialAdvance(farmed, { kind: 'recruit', cityId: 'a', unitType: 'infantry', qty: 1, continuous: false });
  assert.equal(recruited.step, 'wait');
  assert.equal(tutorialAdvance(recruited, { kind: 'march' }).error, '请按引导操作');
  const ready = tutorialAdvance(recruited, { kind: 'troop', cityId: 'a', unitType: 'infantry', done: 1 });
  assert.equal(ready.step, 'march');
  assert.equal(tutorialAdvance(ready, { kind: 'march', fromCityId: 'a', targetCityId: 'n', unitType: 'infantry', qty: 1, maxQty: 4 }).error, '请按引导操作');
  const marched = tutorialAdvance(ready, { kind: 'march', fromCityId: 'a', targetCityId: 'n', unitType: 'infantry', qty: 4, maxQty: 4 });
  assert.equal(marched.step, 'occupy');
  const captured = tutorialAdvance(marched, { kind: 'capture', cityId: 'n' });
  assert.equal(captured.step, 'captured');
  assert.equal(tutorialAdvance(marched, { kind: 'capture', cityId: 'a' }).error, '请按引导操作');
  const praised = tutorialAdvance(captured, { kind: 'ack' });
  assert.equal(praised.step, 'cabinet');
  const attacking = tutorialAdvance({ ...praised, cityHigh: 'high' }, { kind: 'ack' });
  assert.equal(attacking.step, 'high');
  assert.equal(tutorialAdvance(attacking, { kind: 'march', targetCityId: 'n', conscript: true }).error, '请按引导操作');
  const conscripted = tutorialAdvance(attacking, { kind: 'march', targetCityId: 'high', conscript: true });
  assert.equal(conscripted.step, 'own');
  assert.equal(tutorialAdvance(conscripted, { kind: 'march', targetCityId: 'high', conscript: true }).error, '请按引导操作');
  assert.equal(tutorialAdvance(conscripted, { kind: 'capture', cityId: 'high' }).step, 'finish');
  const owned = tutorialAdvance(conscripted, { kind: 'march', targetCityId: 'high', qty: 1 });
  assert.equal(owned.step, 'highOccupy');
  assert.equal(tutorialAdvance(owned, { kind: 'capture', cityId: 'n' }).error, '请按引导操作');
  const finished = tutorialAdvance(owned, { kind: 'capture', cityId: 'high' });
  assert.equal(finished.step, 'finish');
  assert.equal(tutorialAdvance(finished, { kind: 'ack' }).step, 'done');
  assert.equal(tutorialAdvance(progress, { kind: 'skip' }).step, 'done');
});
