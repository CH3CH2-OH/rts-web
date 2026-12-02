import test from 'node:test';
import assert from 'node:assert/strict';
import { cityOutputAfterDecay, dailyProduction, ownedDailyFloor, scaleCountByFactor, withCityDailyFloor } from './production.js';

const defs = [
  { id: 'market', produce: 'money', output: 8 },
  { id: 'farm', produce: 'food', output: 6 },
  { id: 'camp', produce: 'troops', output: 4 },
];

test('没人占领和弃城后都没有每日最低产出', () => {
  const floor = { money: 10, food: 8 };
  assert.deepEqual(ownedDailyFloor(floor, false), { money: 0, food: 0 });
  assert.deepEqual(ownedDailyFloor(floor, true), { money: 10, food: 8 });
  const abandoned = dailyProduction(defs, ['market', 'farm'], ownedDailyFloor(floor, false));
  assert.equal(abandoned.money, 8);
  assert.equal(abandoned.food, 6);
});

test('无主城没有每日最低系统产出，只保留建筑产出', () => {
  const out = dailyProduction(defs, ['market', 'farm'], { money: 0, food: 0 });
  assert.equal(out.money, 8);
  assert.equal(out.food, 6);
  assert.equal(out.troops, 0);
});

test('没有建筑时，每座城仍拿到每日最低系统产出', () => {
  const out = dailyProduction(defs, [], { money: 10, food: 5 });
  assert.deepEqual(out, { money: 10, food: 5, troops: 0, stratagem: 0 });
});

test('建筑产出加在每日最低系统产出上，不是和保底取较大值', () => {
  const out = dailyProduction(defs, ['market', 'farm', 'camp'], { money: 10, food: 5 });
  assert.equal(out.money, 18);
  assert.equal(out.food, 11);
  assert.equal(out.troops, 4);
});

test('折算后的建筑产出同样加在每座城的底数上', () => {
  const out = withCityDailyFloor(
    { money: 3.9, food: 0, troops: 1.2, stratagem: 2 },
    { money: 10, food: 5 },
  );
  assert.deepEqual(out, { money: 13, food: 5, troops: 1, stratagem: 2 });
});

test('副城衰减作用在整座城的产出上，只有基础产出也会被衰减', () => {
  const baseOnly = cityOutputAfterDecay(
    { money: 0, food: 0, troops: 0, stratagem: 0 },
    { money: 10, food: 10 },
    0.8,
  );
  assert.deepEqual(baseOnly, { money: 8, food: 8, troops: 0, stratagem: 0 });
  const mixed = cityOutputAfterDecay(
    { money: 8, food: 6, troops: 4, stratagem: 1 },
    { money: 10, food: 10 },
    0.5,
  );
  assert.deepEqual(mixed, { money: 9, food: 8, troops: 2, stratagem: 0 });
  const main = cityOutputAfterDecay(
    { money: 8, food: 6, troops: 4, stratagem: 1 },
    { money: 10, food: 10 },
    1,
  );
  assert.deepEqual(main, { money: 18, food: 16, troops: 4, stratagem: 1 });
});

test('派遣系数和 1 有差别时，钱粮或粮耗至少差 1', () => {
  assert.equal(scaleCountByFactor(10, 0.99), 9);
  assert.equal(scaleCountByFactor(10, 0.98), 9);
  assert.equal(scaleCountByFactor(15, 0.99), 14);
  assert.equal(scaleCountByFactor(10, 0.95), 9);
  assert.equal(scaleCountByFactor(15, 1), 15);
  assert.equal(scaleCountByFactor(10, 1.01), 11);
  assert.equal(scaleCountByFactor(6, 1.02), 7);
  assert.equal(scaleCountByFactor(4, 0.96), 3);
  assert.equal(scaleCountByFactor(0, 0.95), 0);
});
