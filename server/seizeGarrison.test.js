import test from 'node:test';
import assert from 'node:assert/strict';
import { planSeizeGarrison, planSeizeGarrisonByMarch, seizeGarrisonAvailableCount } from './seizeGarrison.js';

test('攻方部队还在返程时，留守上限就是这支部队的兵力', () => {
  assert.equal(seizeGarrisonAvailableCount({ marchTroops: 12, returnedTroops: 99, cityTroops: 99 }), 12);
  assert.equal(seizeGarrisonAvailableCount({ marchTroops: 0 }), 0);
});

test('攻方部队已经回到出发城时，只能划走这次返回且城里还在的那一份', () => {
  assert.equal(seizeGarrisonAvailableCount({ marchTroops: null, returnedTroops: 8, cityTroops: 20 }), 8);
  assert.equal(seizeGarrisonAvailableCount({ marchTroops: null, returnedTroops: 8, cityTroops: 3 }), 3);
  assert.equal(seizeGarrisonAvailableCount({ returnedTroops: 0, cityTroops: 10 }), 0);
});

test('留守可以是 0，也可以是全部攻方兵力', () => {
  assert.deepEqual(planSeizeGarrison(7, 0), { ok: true, garrison: 0, returning: 7 });
  assert.deepEqual(planSeizeGarrison(7, 7), { ok: true, garrison: 7, returning: 0 });
  assert.deepEqual(planSeizeGarrison(7, 3), { ok: true, garrison: 3, returning: 4 });
});

test('没填、小数或超过攻方兵力时不能留守', () => {
  assert.equal(planSeizeGarrison(7, undefined).ok, false);
  assert.equal(planSeizeGarrison(7, '').ok, false);
  assert.equal(planSeizeGarrison(7, 1.5).ok, false);
  assert.equal(planSeizeGarrison(7, -1).ok, false);
  assert.match(planSeizeGarrison(7, 8).error, /只有 7 兵/);
});

test('可以按不同部队分别设置留守兵数', () => {
  const rows = [
    { marchId: 'a', cityName: '北平城', troops: 8 },
    { marchId: 'b', cityName: '幽州城', troops: 5 },
  ];
  const plan = planSeizeGarrisonByMarch(rows, [
    { marchId: 'a', troops: 3 },
    { marchId: 'b', troops: 0 },
  ]);
  assert.deepEqual(plan, {
    ok: true,
    garrison: 3,
    splits: [
      { marchId: 'a', troops: 3 },
      { marchId: 'b', troops: 0 },
    ],
  });
  assert.equal(planSeizeGarrisonByMarch([], []).ok, true);
  assert.equal(planSeizeGarrisonByMarch(rows, [{ marchId: 'a', troops: 3 }]).ok, false);
  assert.match(planSeizeGarrisonByMarch(rows, [
    { marchId: 'a', troops: 9 },
    { marchId: 'b', troops: 1 },
  ]).error, /北平城/);
});
