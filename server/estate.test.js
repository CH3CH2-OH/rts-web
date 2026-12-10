import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig } from './config-defaults.js';
import { applyPercentBonus } from './production.js';
import { resolveExchange } from './unitTypes.js';
import { api, createRoomState, gate, roomContext } from './runtime.js';
import * as estates from './features/estates.js';
import './features/marches.js';

const map = {
  width: 3,
  height: 2,
  cities: [{ id: 'c1', name: '甲', x: 1, y: 1 }],
  grid: [
    [0, 0, -1],
    [-1, 0, -1],
  ],
};

function withRoom(run) {
  const state = createRoomState();
  state.phase = 'playing';
  gate.fallbackState = state;
  api.roomMap = () => map;
  api.tileCodeAt = (row, x) => row[x];
  api.tileIndexOfCode = (code) => (code === 0 ? 0 : -1);
  api.factionRootUid = (uid) => uid;
  api.cfg = () => normalizeConfig({}, {});
  api.broadcastMarchState = () => {};
  api.broadcastResources = () => {};
  api.saveRoundSnapshotNow = () => {};
  api.canAffordCost = (uid, cost) => (state.roundResources.get(uid)?.money || 0) >= (Number(cost.money) || 0);
  api.payCost = (uid, cost) => {
    const row = state.roundResources.get(uid);
    row.money -= Number(cost.money) || 0;
    return true;
  };
  api.ensureRoundResources = (uid) => {
    let row = state.roundResources.get(uid);
    if (!row) {
      row = { money: 0, food: 0, troops: 0, honor: 0 };
      state.roundResources.set(uid, row);
    }
    return row;
  };
  api.addCityStock = (cityId, key, delta) => {
    const stock = state.cityResources.get(cityId) || { money: 0, food: 0, troops: 0 };
    stock[key] = Math.max(0, (stock[key] || 0) + delta);
    state.cityResources.set(cityId, stock);
    return delta;
  };
  api.ownedCityIdsOf = () => ['c1'];
  api.sendTo = () => {};
  api.roundPlayerList = () => [];
  api.stockChangeEpochs = () => ({ economy: 0, garrison: 0 });
  api.queueResourceFlush = () => {};
  return roomContext.run(state, () => run(state));
}

function player(uid) {
  const sent = [];
  return {
    uid,
    ws: { readyState: 1, send(raw) { sent.push(JSON.parse(raw)); } },
    sent,
  };
}

test('农庄和市场规则有防御、加成、修复和劫掠奖励', () => {
  const config = normalizeConfig({}, {});
  assert.equal(config.farm.defense, 10);
  assert.equal(config.farm.foodBonusPercent, 10);
  assert.equal(config.farm.plunder.food, 20);
  assert.equal(config.farm.plunder.money, 0);
  assert.equal(config.farm.repairCooldownMs, 0);
  assert.equal(config.market.moneyBonusPercent, 10);
  assert.equal(config.market.plunder.money, 20);
  assert.equal(config.market.plunder.food, 0);
  assert.equal(config.market.repairCooldownMs, 0);
});

test('农庄只保留劫掠粮，市场只保留劫掠钱', () => {
  const config = normalizeConfig({
    farm: { plunder: { money: 9, food: 3 } },
    market: { plunder: { money: 4, food: 8 } },
  }, {});
  assert.deepEqual(config.farm.plunder, { money: 0, food: 3 });
  assert.deepEqual(config.market.plunder, { money: 4, food: 0 });
});

test('百分比加成按一成向上取整', () => {
  assert.equal(applyPercentBonus(100, 10), 110);
  assert.equal(applyPercentBonus(0, 10), 0);
});

test('农庄只能建在自己城的非核心空地上', () => {
  withRoom((state) => {
    state.cityOwners.set('c1', 7);
    state.cityResources.set('c1', { money: 300, food: 0, troops: 0 });
    state.roundResources.set(7, { money: 300, food: 0, troops: 0, honor: 0 });
    const p = player(7);
    estates.wsHandlers['estate-build'](p, { kind: 'farm', cityId: 'c1', x: 1, y: 1 });
    estates.wsHandlers['estate-build'](p, { kind: 'farm', cityId: 'c1', x: 2, y: 0 });
    assert.equal(state.estates.size, 0);
    estates.wsHandlers['estate-build'](p, { kind: 'farm', cityId: 'c1', x: 0, y: 0 });
    estates.wsHandlers['estate-build'](p, { kind: 'market', cityId: 'c1', x: 1, y: 0 });
    assert.equal(state.estates.get('0,0').kind, 'farm');
    assert.equal(state.estates.get('1,0').kind, 'market');
    assert.equal(state.cityResources.get('c1').money, 100);
    assert.equal(state.roundResources.get(7).money, 300);
    assert.equal(api.estateBonusOf('c1').foodPercent, 10);
    assert.equal(api.estateBonusOf('c1').moneyPercent, 10);
    assert.deepEqual(api.estateBonusOf('c1').farm, { percent: 10, count: 1 });
    assert.deepEqual(api.estateBonusOf('c1').market, { percent: 10, count: 1 });
  });
});

test('城池账本不够时不能建造，不扣玩家总账', () => {
  withRoom((state) => {
    state.cityOwners.set('c1', 7);
    state.cityResources.set('c1', { money: 50, food: 0, troops: 0 });
    state.roundResources.set(7, { money: 500, food: 0, troops: 0, honor: 0 });
    const p = player(7);
    estates.wsHandlers['estate-build'](p, { kind: 'farm', cityId: 'c1', x: 0, y: 0 });
    assert.equal(state.estates.size, 0);
    assert.equal(state.cityResources.get('c1').money, 50);
    assert.equal(state.roundResources.get(7).money, 500);
    assert.equal(p.sent.some((msg) => msg.t === 'toast' && msg.text.includes('这座城的钱不够')), true);
  });
});

test('路过不交战，只有带着劫掠标记的非己方才打', () => {
  withRoom(() => {
    const row = { x: 0, y: 0, defenseLeft: 10, ownerUid: 7 };
    assert.equal(api.estateShouldFight({ uid: 8, plunderKey: '' }, row), false);
    assert.equal(api.estateShouldFight({ uid: 8, plunderKey: '1,0' }, row), false);
    assert.equal(api.estateShouldFight({ uid: 7, plunderKey: '0,0' }, row), false);
    assert.equal(api.estateShouldFight({ uid: 8, plunderKey: '0,0' }, row), true);
    assert.equal(api.estateShouldFight({ uid: 8, plunderKey: '0,0' }, { ...row, defenseLeft: 0 }), false);
  });
});

test('农庄、市场和堡垒交战不吃人数倍伤，也不吃克制', () => {
  withRoom(() => {
    const now = 10_000;
    const levels = [{ times: 1, multiplier: 10 }];
    const farm = api.battleCountsAt({
      id: 'E-farm',
      estate: true,
      estateKind: 'farm',
      startedAt: now - 1000,
      lossIntervalMs: 1000,
      damageLevels: levels,
      attackerArmies: [{ marchId: 'M-A', initial: 20, unitType: 'archer', joinedAt: 0 }],
      defenderArmies: [
        { marchId: 'M-D', initial: 4, unitType: 'infantry', joinedAt: 0 },
        { marchId: '', structure: true, unitType: 'farm', initial: 6, joinedAt: 0 },
      ],
    }, now);
    assert.equal(farm.attacker, 19);
    assert.equal(farm.defender, 9);

    const market = api.battleCountsAt({
      id: 'E-market',
      estate: true,
      estateKind: 'market',
      startedAt: now - 1000,
      lossIntervalMs: 1000,
      damageLevels: levels,
      attackerArmies: [{ marchId: 'M-B', initial: 20, unitType: 'cavalry', joinedAt: 0 }],
      defenderArmies: [{ marchId: '', structure: true, unitType: 'market', initial: 6, joinedAt: 0 }],
    }, now);
    assert.equal(market.attacker, 19);
    assert.equal(market.defender, 5);

    const fort = api.battleCountsAt({
      id: 'E-fort',
      fortress: true,
      startedAt: now - 1000,
      lossIntervalMs: 1000,
      damageLevels: levels,
      initialAttacker: 20,
      defenseExtraStart: 0,
      defenseWallStart: 6,
      attackerArmies: [{ marchId: 'M-C', initial: 20, unitType: 'archer', joinedAt: 0 }],
      defenderArmies: [],
    }, now);
    assert.equal(fort.attacker, 19);
    assert.equal(fort.defenseLeft, 5);
  });
});

test('有同势力部队时先打部队，农庄不吃克制', () => {
  const trace = [];
  const first = resolveExchange({
    armies: [
      { id: 'a', side: 'attacker', unitType: 'archer', troops: 5, joinedAt: 1 },
      { id: 'd', side: 'defender', unitType: 'infantry', troops: 3, joinedAt: 1 },
      { id: 'f', side: 'defender', unitType: 'farm', troops: 4, joinedAt: 0 },
    ],
    wall: 0,
    ticks: 1,
    defenderLossOrder: ['infantry'],
    trace,
  });
  const byId = Object.fromEntries(first.armies.map((row) => [row.id, row.troops]));
  assert.equal(byId.d, 1);
  assert.equal(byId.f, 4);
  assert.equal(byId.a, 4);
  const second = resolveExchange({
    armies: [
      { id: 'a', side: 'attacker', unitType: 'archer', troops: 5, joinedAt: 1 },
      { id: 'f', side: 'defender', unitType: 'farm', troops: 4, joinedAt: 0 },
    ],
    wall: 0,
    ticks: 1,
  });
  const only = Object.fromEntries(second.armies.map((row) => [row.id, row.troops]));
  assert.equal(only.a, 4);
  assert.equal(only.f, 3);
});

test('损毁后可修复，完好才有产量加成', () => {
  withRoom((state) => {
    state.cityOwners.set('c1', 7);
    state.cityResources.set('c1', { money: 200, food: 0, troops: 0 });
    state.roundResources.set(7, { money: 200, food: 0, troops: 0, honor: 0 });
    const p = player(7);
    estates.wsHandlers['estate-build'](p, { kind: 'farm', cityId: 'c1', x: 0, y: 0 });
    api.setEstateDefense(0, 0, 0);
    assert.equal(api.estateBonusOf('c1').foodPercent, 0);
    assert.deepEqual(api.estateBonusOf('c1').farm, { percent: 0, count: 0 });
    estates.wsHandlers['estate-repair'](p, { kind: 'farm', cityId: 'c1', x: 0, y: 0 });
    assert.equal(state.estates.get('0,0').defenseLeft, 10);
    assert.equal(api.estateBonusOf('c1').foodPercent, 10);
    assert.equal(state.cityResources.get('c1').money, 50);
    assert.equal(state.roundResources.get(7).money, 200);
  });
});

test('修复时间结束才恢复防御，到时之前没有产量加成', () => {
  withRoom((state) => {
    api.cfg = () => normalizeConfig({ farm: { repairCooldownMs: 5000, repairMoney: 50, defense: 10 } }, {});
    state.cityOwners.set('c1', 7);
    state.cityResources.set('c1', { money: 200, food: 0, troops: 0 });
    state.roundResources.set(7, { money: 200, food: 0, troops: 0, honor: 0 });
    const p = player(7);
    estates.wsHandlers['estate-build'](p, { kind: 'farm', cityId: 'c1', x: 0, y: 0 });
    api.setEstateDefense(0, 0, 0);
    estates.wsHandlers['estate-repair'](p, { kind: 'farm', cityId: 'c1', x: 0, y: 0 });
    const stored = state.estates.get('0,0');
    assert.equal(stored.defenseLeft, 0);
    assert.equal(api.estateAt(0, 0).repairing, true);
    assert.equal(api.estateBonusOf('c1').foodPercent, 0);
    assert.equal(api.settleEstateRepairs(stored.repairedAt + 4999), false);
    assert.equal(api.settleEstateRepairs(stored.repairedAt + 5000), true);
    assert.equal(state.estates.get('0,0').defenseLeft, 10);
    assert.equal(api.estateBonusOf('c1').foodPercent, 10);
    assert.equal(state.cityResources.get('c1').money, 50);
    assert.equal(state.roundResources.get(7).money, 200);
  });
});

test('劫掠的钱粮从建筑所属城池扣除，可以变成负数', () => {
  withRoom((state) => {
    state.cityResources.set('c1', { money: 5, food: 3, troops: 0 });
    const reward = api.grantEstateReward('c2', 'farm', 'c1');
    assert.equal(reward.food, 20);
    assert.equal(reward.money, 0);
    assert.equal(state.cityResources.get('c2').food, 20);
    assert.equal(state.cityResources.get('c1').food, -17);
    assert.equal(state.cityResources.get('c1').money, 5);
  });
  withRoom((state) => {
    state.cityResources.set('c1', { money: 0, food: 4, troops: 0 });
    const reward = api.grantEstateReward('c3', 'market', 'c1');
    assert.equal(reward.money, 20);
    assert.equal(reward.food, 0);
    assert.equal(state.cityResources.get('c3').money, 20);
    assert.equal(state.cityResources.get('c1').money, -20);
    assert.equal(state.cityResources.get('c1').food, 4);
  });
});

function plunderMarch(id, uid, cityId, troops) {
  return {
    id,
    uid,
    playerId: `p${uid}`,
    playerName: `玩家${uid}`,
    originCityId: cityId,
    homeCityName: `${cityId}城`,
    troops,
    initialTroops: troops,
    unitType: 'infantry',
    status: 'garrison',
    plunderKey: '0,0',
    target: { x: 0, y: 0 },
    from: { x: 0, y: 0 },
    path: [{ x: 0, y: 0 }],
  };
}

function plantFarm(state, defense) {
  state.cityOwners.set('c1', 7);
  state.players.set(7, { uid: 7, id: 'p7', name: '城主' });
  state.estates.set('0,0', {
    cityId: 'c1',
    kind: 'farm',
    x: 0,
    y: 0,
    ownerUid: 7,
    defenseLeft: defense,
    buildMoney: 100,
  });
}

function foodOf(state, cityId) {
  const row = state.cityResources.get(cityId);
  return row ? row.food || 0 : 0;
}

test('劫掠市场成功后，持有方和得手方都收到折损通知', () => {
  withRoom((state) => {
    const heard = { owner: [], winner: [] };
    const ws = (bag) => ({ readyState: 1, send(raw) { bag.push(JSON.parse(raw)); } });
    state.cityOwners.set('c1', 7);
    state.players.set(7, { uid: 7, id: 'p7', name: '城主', ws: ws(heard.owner) });
    state.players.set(8, { uid: 8, id: 'p8', name: '劫掠', ws: ws(heard.winner) });
    state.cityResources.set('c1', { money: 5, food: 0, troops: 0 });
    state.estates.set('0,0', {
      cityId: 'c1',
      kind: 'market',
      x: 0,
      y: 0,
      ownerUid: 7,
      defenseLeft: 1,
      buildMoney: 100,
    });
    const march = plunderMarch('M1', 8, 'c2', 6);
    state.marches.set(march.id, march);
    api.startEstatePlunder(march, { x: 0, y: 0 }, Date.now() - 600000);
    api.tickMarchEngine();
    assert.equal(state.cityResources.get('c1').money, -15);
    const lossOf = (bag) => bag.filter((msg) => msg.kind === 'loss' || msg.category === 'loss');
    const owner = lossOf(heard.owner);
    const winner = lossOf(heard.winner);
    assert.ok(owner.some((msg) => msg.t === 'player-notice' && msg.text === '「甲」的市场被劫掠，折损钱 20'));
    assert.ok(owner.some((msg) => msg.t === 'toast' && msg.category === 'loss' && msg.text.includes('折损钱 20')));
    assert.ok(winner.some((msg) => msg.t === 'player-notice' && msg.text === '劫掠「甲」的市场成功，获得 钱 20'));
    assert.ok(winner.some((msg) => msg.t === 'toast' && msg.category === 'loss' && msg.text.includes('获得 钱 20')));
  });
});

test('同势力劫掠并进攻方，其他势力直接来打也并进攻方', () => {
  withRoom((state) => {
    plantFarm(state, 10);
    const first = plunderMarch('M1', 8, 'c2', 6);
    const ally = plunderMarch('M2', 8, 'c4', 4);
    const third = plunderMarch('M3', 3, 'c3', 5);
    state.marches.set(first.id, first);
    state.marches.set(ally.id, ally);
    state.marches.set(third.id, third);
    const now = Date.now();
    api.startEstatePlunder(first, { x: 0, y: 0 }, now);
    api.startEstatePlunder(ally, { x: 0, y: 0 }, now);
    api.startEstatePlunder(third, { x: 0, y: 0 }, now);
    const battle = [...state.battles.values()][0];
    assert.equal(battle.attackerArmies.length, 3);
    assert.equal(battle.parties.length, 0);
    assert.equal(battle.attackerArmies.some((army) => army.marchId === 'M3'), true);
  });
});

test('建筑损毁且劫掠部队还在，奖励发给出发城；部队被消灭则没有奖励', () => {
  withRoom((state) => {
    plantFarm(state, 2);
    state.cityOwners.set('c2', 8);
    const march = plunderMarch('M1', 8, 'c2', 6);
    state.marches.set(march.id, march);
    api.startEstatePlunder(march, { x: 0, y: 0 }, Date.now() - 600000);
    api.tickMarchEngine();
    assert.equal(state.estates.get('0,0').defenseLeft, 0);
    assert.equal(foodOf(state, 'c2'), 20);
    assert.equal(foodOf(state, 'c1'), -20);
    assert.ok(state.marches.get('M1'));
    assert.equal(state.marches.get('M1').troops > 0, true);
  });
  withRoom((state) => {
    plantFarm(state, 5);
    state.cityOwners.set('c2', 8);
    const march = plunderMarch('M1', 8, 'c2', 2);
    state.marches.set(march.id, march);
    api.startEstatePlunder(march, { x: 0, y: 0 }, Date.now() - 600000);
    api.tickMarchEngine();
    assert.equal(state.estates.get('0,0').defenseLeft > 0, true);
    assert.equal(foodOf(state, 'c2'), 0);
    assert.equal(state.marches.has('M1'), false);
  });
  withRoom((state) => {
    plantFarm(state, 3);
    state.cityOwners.set('c2', 8);
    const march = plunderMarch('M1', 8, 'c2', 3);
    state.marches.set(march.id, march);
    api.startEstatePlunder(march, { x: 0, y: 0 }, Date.now() - 600000);
    api.tickMarchEngine();
    assert.equal(state.estates.get('0,0').defenseLeft, 0);
    assert.equal(foodOf(state, 'c2'), 0);
  });
});

test('劫掠奖励只发给最后一拍的部队，归零后顺延给同一方还有兵的部队', () => {
  withRoom((state) => {
    plantFarm(state, 2);
    state.cityOwners.set('c2', 8);
    state.cityOwners.set('c4', 8);
    const first = plunderMarch('M1', 8, 'c2', 6);
    const second = plunderMarch('M2', 8, 'c4', 6);
    state.marches.set(first.id, first);
    state.marches.set(second.id, second);
    const now = Date.now() - 600000;
    api.startEstatePlunder(first, { x: 0, y: 0 }, now);
    api.startEstatePlunder(second, { x: 0, y: 0 }, now);
    api.tickMarchEngine();
    assert.equal(state.estates.get('0,0').defenseLeft, 0);
    assert.equal(foodOf(state, 'c2'), 0);
    assert.equal(foodOf(state, 'c4'), 20);
  });
  withRoom((state) => {
    plantFarm(state, 2);
    state.cityOwners.set('c2', 8);
    state.cityOwners.set('c4', 8);
    const first = plunderMarch('M1', 8, 'c2', 5);
    const second = plunderMarch('M2', 8, 'c4', 1);
    state.marches.set(first.id, first);
    state.marches.set(second.id, second);
    const now = Date.now() - 600000;
    api.startEstatePlunder(first, { x: 0, y: 0 }, now);
    api.startEstatePlunder(second, { x: 0, y: 0 }, now);
    api.tickMarchEngine();
    assert.equal(state.estates.get('0,0').defenseLeft, 0);
    assert.equal(foodOf(state, 'c2'), 20);
    assert.equal(foodOf(state, 'c4'), 0);
  });
  withRoom((state) => {
    plantFarm(state, 1);
    state.cityOwners.set('c2', 8);
    state.cityOwners.set('c3', 3);
    const first = plunderMarch('M1', 8, 'c2', 1);
    const third = plunderMarch('M3', 3, 'c3', 8);
    state.marches.set(first.id, first);
    state.marches.set(third.id, third);
    const now = Date.now() - 600000;
    api.startEstatePlunder(first, { x: 0, y: 0 }, now);
    api.startEstatePlunder(third, { x: 0, y: 0 }, now);
    api.tickMarchEngine();
    assert.equal(state.estates.get('0,0').defenseLeft, 0);
    assert.equal(foodOf(state, 'c2'), 0);
    assert.equal(foodOf(state, 'c3'), 20);
    assert.equal(state.marches.has('M1'), false);
    assert.equal(state.marches.get('M3').troops > 0, true);
  });
  withRoom((state) => {
    plantFarm(state, 3);
    state.cityOwners.set('c2', 8);
    state.cityOwners.set('c3', 3);
    const first = plunderMarch('M1', 8, 'c2', 1);
    const third = plunderMarch('M3', 3, 'c3', 8);
    state.marches.set(first.id, first);
    state.marches.set(third.id, third);
    const now = Date.now() - 600000;
    api.startEstatePlunder(first, { x: 0, y: 0 }, now);
    api.startEstatePlunder(third, { x: 0, y: 0 }, now);
    api.tickMarchEngine();
    assert.equal(state.estates.get('0,0').defenseLeft, 0);
    assert.equal(foodOf(state, 'c2'), 0);
    assert.equal(foodOf(state, 'c3'), 20);
    assert.equal(state.marches.get('M3').troops > 0, true);
  });
});
