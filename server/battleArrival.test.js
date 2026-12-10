import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveExchange } from './unitTypes.js';
import {
  lossIntervalForHeadcount,
  lossTierDamageMultiplier,
  lossTierHeadcount,
  lossTierSnapshot,
  isCommittedAttackerMarch,
  isDefenderReliefMarch,
  joinsOngoingAttack,
  lateArrivalDisposition,
  shouldRecallOnCityBreak,
  autoReinforceUids,
  canRelieveCity,
  settleBattleTroops,
  battleLossCounts,
  roundRobinRemain,
  cityTakerIndex,
  multiSideLossCounts,
  isCaptureReturnMarch,
  sideTroopsAfterRemoval,
  reinforceCityGarrison,
  creditGarrisonArmy,
  returnSpeedMode,
  hopUsesInsideSpeed,
} from './battleArrival.js';

const lord = 'lord';

test('领命随军和攻方援军算攻方部队，守方驰援不算', () => {
  assert.equal(isCommittedAttackerMarch({
    role: 'attack', uid: 'vassal', claimUid: lord, forLord: true, vassalOrderId: 'o1',
  }, lord), false);
  assert.equal(isCommittedAttackerMarch({
    role: 'support', uid: 'vassal', supportSide: 'attacker',
  }, lord), true);
  assert.equal(isCommittedAttackerMarch({
    role: 'attack', uid: lord,
  }, lord), true);
  assert.equal(isCommittedAttackerMarch({
    role: 'support', uid: 'ally', supportSide: 'defender',
  }, lord), false);
  assert.equal(isCommittedAttackerMarch({
    role: 'attack', uid: 'stranger',
  }, lord), false);
  assert.equal(isDefenderReliefMarch({
    role: 'support', supportSide: 'defender', status: 'marching',
  }), true);
  assert.equal(isDefenderReliefMarch({
    role: 'attack', forLord: true, claimUid: lord,
  }), false);
});

test('城破提示弹出后，还在路上的己方部队和征召部队不再另开城破', () => {
  const attacker = 'lord';
  assert.equal(shouldRecallOnCityBreak({
    status: 'marching', role: 'attack', uid: attacker, troops: 6,
  }, attacker), true);
  assert.equal(shouldRecallOnCityBreak({
    status: 'marching', role: 'attack', uid: 'vassal', claimUid: attacker, forLord: true,
  }, attacker), true);
  assert.equal(shouldRecallOnCityBreak({
    status: 'marching', role: 'support', uid: 'ally', supportSide: 'attacker',
  }, attacker), false);
  assert.equal(shouldRecallOnCityBreak({
    status: 'garrison', role: 'attack', uid: attacker, seizeHold: true,
  }, attacker), false);
  assert.equal(shouldRecallOnCityBreak({
    status: 'marching', role: 'move', uid: attacker,
  }, attacker), false);
});

test('攻方被消灭后，还在路上的攻方和征召部队继续攻打，守方驰援回撤', () => {
  const wiped = { attackerUid: lord, attackerTroops: 0, defenderTroops: 5 };
  assert.equal(lateArrivalDisposition({
    role: 'attack', uid: 'vassal', claimUid: lord, forLord: true,
  }, wiped), 'continue');
  assert.equal(lateArrivalDisposition({
    role: 'attack', uid: lord,
  }, wiped), 'continue');
  assert.equal(lateArrivalDisposition({
    role: 'support', uid: 'ally', supportSide: 'defender',
  }, wiped), 'return');
});

test('守军被打空时，赶到的攻方部队不按战败消灭', () => {
  assert.equal(lateArrivalDisposition({
    role: 'support', uid: 'vassal', supportSide: 'attacker',
  }, { attackerUid: lord, attackerTroops: 4, defenderTroops: 0 }), 'return');
});

test('城池被攻击时领主和附庸都不自动驰援', () => {
  assert.deepEqual(autoReinforceUids({ vassalUids: ['v1', 'v2'], lordUids: ['lord'] }), []);
  assert.deepEqual(autoReinforceUids({ vassalUids: ['v1'], lordUids: [] }), []);
  assert.deepEqual(autoReinforceUids({ vassalUids: [], lordUids: ['lord'] }), []);
});

test('折损加速按攻守双方人数较多的一方判断', () => {
  assert.equal(lossTierHeadcount(8, 30), 30);
  assert.equal(lossTierHeadcount(30, 8), 30);
  assert.equal(lossTierHeadcount(0, 0), 0);
  const tiers = [{ troops: 10, percent: 100 }];
  assert.equal(lossIntervalForHeadcount(4000, tiers, lossTierHeadcount(8, 8)), 4000);
  assert.equal(lossIntervalForHeadcount(4000, tiers, lossTierHeadcount(8, 11)), 2000);
  assert.equal(lossIntervalForHeadcount(4000, tiers, lossTierHeadcount(11, 4)), 2000);
});

test('人数较多并进入梯度的一方按该档倍数造成伤害', () => {
  const tiers = [
    { troops: 2, percent: 0, multiplier: 2 },
    { troops: 6, percent: 0, multiplier: 4 },
  ];
  assert.equal(lossTierDamageMultiplier(tiers, 4, 8, 'defender'), 4);
  assert.equal(lossTierDamageMultiplier(tiers, 4, 8, 'attacker'), 1);
  assert.equal(lossTierDamageMultiplier(tiers, 8, 3, 'attacker'), 4);
  assert.equal(lossTierDamageMultiplier(tiers, 8, 3, 'defender'), 1);
  assert.equal(lossTierDamageMultiplier(tiers, 4, 1, 'attacker'), 2);
  assert.equal(lossTierDamageMultiplier(tiers, 8, 8, 'attacker'), 4);
  assert.equal(lossTierDamageMultiplier(tiers, 8, 8, 'defender'), 4);
  assert.equal(lossTierDamageMultiplier([{ troops: 2, percent: 20, multiplier: 0 }], 2, 8, 'defender'), 1);
  assert.equal(lossTierDamageMultiplier(tiers, 2, 1, 'attacker'), 1);

  const tracker = {};
  assert.equal(lossTierDamageMultiplier(tiers, 3, 5, 'defender', tracker), 2);
  assert.equal(lossTierDamageMultiplier(tiers, 3, 5, 'attacker', tracker), 1);
  assert.equal(lossTierDamageMultiplier(tiers, 8, 5, 'attacker', tracker), 4);
  assert.equal(lossTierDamageMultiplier(tiers, 8, 5, 'defender', tracker), 1);
  assert.equal(lossTierDamageMultiplier(tiers, 8, 9, 'attacker', tracker), 4);
  assert.equal(lossTierDamageMultiplier(tiers, 8, 9, 'defender', tracker), 1);
  assert.equal(lossTierDamageMultiplier(tiers, 4, 5, 'defender', tracker), 2);
  assert.equal(lossTierDamageMultiplier(tiers, 4, 5, 'attacker', tracker), 1);
  assert.equal(lossTierDamageMultiplier(tiers, 5, 5, 'attacker', tracker), 2);
  assert.equal(lossTierDamageMultiplier(tiers, 5, 5, 'defender', tracker), 2);
  assert.equal(lossTierDamageMultiplier(tiers, 5, 4, 'defender', tracker), 2);
  assert.equal(lossTierDamageMultiplier(tiers, 5, 4, 'attacker', tracker), 1);

  const pace = {};
  const paced = [
    { troops: 2, percent: 20, multiplier: 2 },
    { troops: 6, percent: 50, multiplier: 4 },
  ];
  assert.deepEqual(lossTierSnapshot(paced, 3, 5, pace), { percent: 20, attackMultiplier: 1, defendMultiplier: 2 });
  assert.deepEqual(lossTierSnapshot(paced, 8, 5, pace), { percent: 50, attackMultiplier: 4, defendMultiplier: 1 });
  assert.deepEqual(lossTierSnapshot([], 8, 5, {}), { percent: 0, attackMultiplier: 1, defendMultiplier: 1 });

  const scaleOf = (list) => (army, rows) => {
    const sum = (side) => (rows || []).reduce((total, row) => total + (row.side === side ? row.troops : 0), 0);
    return lossTierDamageMultiplier(list, sum('attacker'), sum('defender'), army.side);
  };
  const defended = resolveExchange({
    ticks: 1,
    wall: 0,
    armies: [
      { id: 'a', side: 'attacker', unitType: 'infantry', troops: 4 },
      { id: 'd', side: 'defender', unitType: 'infantry', troops: 8 },
    ],
    damageOf: scaleOf(tiers),
  });
  const defendedById = Object.fromEntries(defended.armies.map((row) => [row.id, row.troops]));
  assert.equal(defendedById.a, 0);
  assert.equal(defendedById.d, 7);

  const faded = resolveExchange({
    ticks: 2,
    wall: 0,
    armies: [
      { id: 'a', side: 'attacker', unitType: 'infantry', troops: 7 },
      { id: 'd', side: 'defender', unitType: 'infantry', troops: 6 },
    ],
    damageOf: scaleOf([{ troops: 6, percent: 0, multiplier: 2 }]),
  });
  const fadedById = Object.fromEntries(faded.armies.map((row) => [row.id, row.troops]));
  assert.equal(fadedById.a, 5);
  assert.equal(fadedById.d, 3);
});

test('折损加速按当前人数选用最高一档，20% 是在基础速度上加快', () => {
  const tiers = [
    { troops: 10, percent: 20 },
    { troops: 20, percent: 50 },
  ];
  assert.equal(lossIntervalForHeadcount(1000, tiers, 10), 1000);
  assert.equal(lossIntervalForHeadcount(1000, tiers, 11), 833);
  assert.equal(lossIntervalForHeadcount(1000, tiers, 20), 833);
  assert.equal(lossIntervalForHeadcount(1000, tiers, 21), 667);
  assert.equal(lossIntervalForHeadcount(1000, [], 9999), 1000);
});

test('兵力掉回门槛以下后，下一拍恢复较慢的折损间隔', () => {
  const tiers = [{ troops: 4, percent: 20 }];
  const intervalOf = (rows) => lossIntervalForHeadcount(1000, tiers, rows.reduce((sum, row) => sum + row.troops, 0));
  const fast = resolveExchange({
    armies: [
      { id: 'a', side: 'attacker', unitType: 'infantry', troops: 3 },
      { id: 'd', side: 'defender', unitType: 'infantry', troops: 3 },
    ],
    wall: 0,
    elapsedMs: 1000,
    intervalOf,
  });
  assert.equal(fast.armies.find((row) => row.id === 'a').troops, 2);
  assert.equal(fast.remainderMs, 167);
  const slowed = resolveExchange({
    armies: [
      { id: 'a', side: 'attacker', unitType: 'infantry', troops: 2 },
      { id: 'd', side: 'defender', unitType: 'infantry', troops: 2 },
    ],
    wall: 0,
    elapsedMs: 999,
    intervalOf,
  });
  assert.equal(slowed.armies.find((row) => row.id === 'a').troops, 2);
  assert.equal(slowed.remainderMs, 999);
});

test('折损速度 0.5 秒时双方各减 1，较少的一方归零后不再多扣', () => {
  assert.deepEqual(battleLossCounts(0, 500, 20, 15), { attacker: 20, defender: 15, done: false });
  assert.deepEqual(battleLossCounts(500, 500, 20, 15), { attacker: 19, defender: 14, done: false });
  assert.deepEqual(battleLossCounts(1000, 500, 20, 15), { attacker: 18, defender: 13, done: false });
  assert.deepEqual(battleLossCounts(7500, 500, 20, 15), { attacker: 5, defender: 0, done: true });
  assert.deepEqual(battleLossCounts(20000, 500, 20, 15), { attacker: 5, defender: 0, done: true });
  assert.deepEqual(battleLossCounts(5000, 500, 10, 10), { attacker: 0, defender: 0, done: true });
});

test('集团内按到达顺序轮流扣 1 兵', () => {
  const armies = [{ troops: 3 }, { troops: 2 }];
  assert.deepEqual(roundRobinRemain(armies, 1, 0), { troops: [2, 2], cursor: 1, lastHitIndex: 0 });
  assert.deepEqual(roundRobinRemain(armies, 2, 0), { troops: [2, 1], cursor: 0, lastHitIndex: 1 });
  assert.deepEqual(roundRobinRemain(armies, 3, 0), { troops: [1, 1], cursor: 1, lastHitIndex: 0 });
  assert.deepEqual(roundRobinRemain([{ troops: 1 }], 4, 0).troops, [0]);
});

test('最后一击的军队归零时，城池顺延给后面还有兵的军队', () => {
  assert.equal(cityTakerIndex([1, 2], 0), 0);
  assert.equal(cityTakerIndex([0, 2], 0), 1);
  assert.equal(cityTakerIndex([0, 0], 0), -1);
  assert.equal(cityTakerIndex([0, 4, 0], 2), 1);
});

test('不能占领的军队即使打出最后一击，城池也顺延给还能占领的军队', () => {
  assert.equal(cityTakerIndex([1, 2], 1, [true, false]), 0);
  assert.equal(cityTakerIndex([0, 2], 1, [true, false]), -1);
  assert.equal(cityTakerIndex([0, 2], 1, [false, true]), 1);
});

test('交战结束保留折损后的残兵，兵多的一方胜，相等守方胜', () => {
  assert.deepEqual(settleBattleTroops(10, 5), { attackerWon: true, attacker: 10, defender: 5 });
  assert.deepEqual(settleBattleTroops(5, 10), { attackerWon: false, attacker: 5, defender: 10 });
  assert.deepEqual(settleBattleTroops(10, 10), { attackerWon: false, attacker: 10, defender: 10 });
  assert.deepEqual(settleBattleTroops(12, 0), { attackerWon: true, attacker: 12, defender: 0 });
  assert.deepEqual(settleBattleTroops(0, 22), { attackerWon: false, attacker: 0, defender: 22 });
});

test('领命随军在交战还没结束时并入攻方，无关玩家不并入', () => {
  assert.equal(joinsOngoingAttack({
    role: 'attack', uid: 'vassal', claimUid: lord, forLord: true,
  }, lord, true), true);
  assert.equal(joinsOngoingAttack({
    role: 'attack', uid: 'stranger',
  }, lord, false), false);
  assert.equal(joinsOngoingAttack({
    role: 'attack', uid: lord,
  }, lord, true), true);
});

test('驰援只派往本势力正在交战的城池', () => {
  assert.equal(canRelieveCity({ sameFaction: true, cityInBattle: true }), true);
  assert.equal(canRelieveCity({ sameFaction: true, cityInBattle: false }), false);
  assert.equal(canRelieveCity({ sameFaction: false, cityInBattle: true }), false);
});

test('攻占后返程的部队仍标记为返程，指定新攻打目标时不会被改去新城', () => {
  const capture = { status: 'returning', returnReason: 'capture', troops: 12, uid: 'a', role: 'attack' };
  assert.equal(isCaptureReturnMarch(capture, 'a'), true);
  assert.equal(isCaptureReturnMarch({ ...capture, claimUid: 'lord', uid: 'vassal', forLord: true }, 'lord'), false);
  assert.equal(isCaptureReturnMarch({ ...capture, uid: 'vassal' }, 'a'), false);
  assert.equal(isCaptureReturnMarch(capture, 'other'), false);
  assert.equal(isCaptureReturnMarch({ ...capture, returnReason: '' }, 'a'), false);
  assert.equal(isCaptureReturnMarch({ ...capture, status: 'marching' }, 'a'), false);
  assert.equal(isCaptureReturnMarch({ ...capture, recallUsed: true }, 'a'), false);
  assert.equal(isCaptureReturnMarch({ ...capture, troops: 0 }, 'a'), false);
});

test('清掉玩家自己的兵力后，同阵营援军仍留在这一方', () => {
  assert.equal(sideTroopsAfterRemoval(80, 80, 0, true, 0), 0);
  assert.equal(sideTroopsAfterRemoval(90, 100, 50, true, 0), 30);
  assert.equal(sideTroopsAfterRemoval(90, 100, 50, false, 20), 78);
  assert.equal(sideTroopsAfterRemoval(90, 100, 50, true, 20), 18);
});

test('招到的兵加进守军本体，守军归零后的总数和卡片一致', () => {
  const armies = creditGarrisonArmy(
    [{ marchId: '', garrison: true, initial: 0 }, { marchId: 'M-1', initial: 4 }],
    1,
  );
  assert.deepEqual(armies.map((army) => army.initial), [1, 4]);
  assert.equal(armies.find((army) => army.garrison).initial, 1);
});

test('交战中补进守军的兵留在守军本体，不计入援军', () => {
  const withSupport = reinforceCityGarrison(5, 5, 1);
  assert.deepEqual(withSupport, { supportBase: 6, supportTotal: 5, defender: 11 });
  const own = Math.floor((withSupport.defender * withSupport.supportBase) / (withSupport.supportBase + withSupport.supportTotal));
  assert.equal(own, 6);
  assert.equal(withSupport.defender - own, 5);

  const cityOnly = reinforceCityGarrison(6, 0, 1);
  assert.deepEqual(cityOnly, { supportBase: 7, supportTotal: 0, defender: 7 });
  assert.deepEqual(reinforceCityGarrison(4, 2, 0), { supportBase: 4, supportTotal: 2, defender: 6 });
});

test('交战后返程和召回整段用城内速度，进攻只在城内用城内速度', () => {
  assert.equal(returnSpeedMode('capture'), 'inside');
  assert.equal(returnSpeedMode('battle'), 'inside');
  assert.equal(returnSpeedMode('recall'), 'inside');
  assert.equal(returnSpeedMode(''), 'attack');
  assert.equal(hopUsesInsideSpeed('inside', false), true);
  assert.equal(hopUsesInsideSpeed('attack', true), true);
  assert.equal(hopUsesInsideSpeed('attack', false), false);
  assert.equal(hopUsesInsideSpeed('occupied', true), true);
  assert.equal(hopUsesInsideSpeed('occupied', false), false);
});

test('多方交战每方各减 1，最少的一方归零后其余继续，只剩一方才结束', () => {
  const mid = multiSideLossCounts(3000, 1000, [10, 8, 3]);
  assert.deepEqual(mid.troops, [7, 5, 0]);
  assert.equal(mid.done, false);
  assert.deepEqual(mid.eliminated, [false, false, true]);

  const oneLeft = multiSideLossCounts(3000, 1000, [5, 3, 3]);
  assert.deepEqual(oneLeft.troops, [2, 0, 0]);
  assert.equal(oneLeft.done, true);

  const alreadyOut = multiSideLossCounts(2000, 1000, [0, 4, 6]);
  assert.deepEqual(alreadyOut.troops, [0, 2, 4]);
  assert.equal(alreadyOut.done, false);
  assert.deepEqual(alreadyOut.eliminated, [false, false, false]);

  const allEqual = multiSideLossCounts(5000, 1000, [5, 5, 5]);
  assert.deepEqual(allEqual.troops, [0, 0, 0]);
  assert.equal(allEqual.done, true);
});
