import test from 'node:test';
import assert from 'node:assert/strict';
import { api, createRoomState, gate, roomContext } from './runtime.js';
import { normalizeBuilding, DEFAULT_BUILDINGS } from './config-defaults.js';
import './features/resources.js';
import './features/marches.js';
import './features/cities.js';
import './features/transport.js';

const realBroadcastMarchState = api.broadcastMarchState;

test('旧库存的兵数读成步兵，加弓兵后总数跟着变', () => {
  const state = createRoomState();
  gate.fallbackState = state;
  roomContext.run(state, () => {
    state.cityResources.set('c1', { money: 0, food: 0, troops: 8 });
    assert.deepEqual(api.troopCountsOfCity('c1'), {
      infantry: 8, archer: 0, cavalry: 0, troops: 8,
    });
    assert.equal(api.addCityTroopKind('c1', 'archer', 3), 3);
    assert.equal(api.troopsOfCity('c1'), 11);
    assert.equal(api.addCityTroopKind('c1', 'archer', -10), -3);
    assert.equal(api.troopCountsOfCity('c1').archer, 0);
  });
});

test('弓兵营和骑兵营使用兵营默认值，且不产兵', () => {
  const ids = DEFAULT_BUILDINGS.map((row) => row.id);
  assert.deepEqual(ids.filter((id) => String(id).includes('arracks')), [
    'barracks', 'archerBarracks', 'cavalryBarracks',
  ]);
  const archer = DEFAULT_BUILDINGS.find((row) => row.id === 'archerBarracks');
  assert.equal(archer.name, '弓兵营');
  assert.equal(archer.costMoney, 60);
  assert.equal(archer.costFood, 20);
  assert.equal(archer.buildSeconds, 15);
  assert.equal(archer.maxCount, 3);
  assert.equal(archer.upkeepReduce, 10);
  const named = normalizeBuilding({ id: 'barracks', name: '兵营' }, DEFAULT_BUILDINGS.find((row) => row.id === 'barracks'));
  assert.equal(named.name, '步兵营');
  assert.equal(named.produce, 'none');
  assert.equal(normalizeBuilding({}, archer).produce, 'none');
});

test('弓兵营只减少这座城弓兵的粮耗比例', () => {
  const state = createRoomState();
  gate.fallbackState = state;
  roomContext.run(state, () => {
    api.relationProfile = () => ({ uid: 1 });
    api.roomBuildings = () => [
      { id: 'archerBarracks', upkeepReduce: 10 },
      { id: 'barracks', upkeepReduce: 10 },
    ];
    api.buildingsOfCity = (_player, cityId) => (
      cityId === 'c1' ? [{ id: 'archerBarracks', cityId: 'c1' }] : []
    );
    api.buildingIdOf = (entry) => entry.id;
    assert.equal(api.barracksEffectPercent(1, 'upkeepReduce', 'c1', 'archer'), 10);
    assert.equal(api.barracksEffectPercent(1, 'upkeepReduce', 'c1', 'infantry'), 0);
    assert.equal(api.barracksEffectPercent(1, 'upkeepReduce', 'c2', 'archer'), 0);
  });
});

test('没有步兵营可以招步兵，没有弓兵营不能招弓兵，拆掉弓兵营会退回未进账费用', () => {
  const state = createRoomState();
  state.phase = 'playing';
  gate.fallbackState = state;
  const sent = [];
  const player = {
    uid: 7,
    ws: { readyState: 1, send(raw) { sent.push(JSON.parse(raw)); } },
  };
  roomContext.run(state, () => {
    state.roundPlayers.add(7);
    state.players.set(7, player);
    api.playerCities = () => [{ id: 'c1', name: '甲' }];
    api.cfg = () => ({
      recruitEnabled: true,
      recruitPrice: 1,
      recruitAmount: 1,
      recruitPayKind: 'money',
      recruitCooldownMs: 60000,
      daySeconds: 20,
    });
    api.buildingsOfCity = () => [];
    api.roomBuildings = () => [];
    api.buildingIdOf = (entry) => entry.id;
    api.relationProfile = () => player;
    api.cityOwnerOf = () => player;
    api.postedCardsAt = () => [];
    api.syncPlayerResources = () => {};
    api.broadcastResources = () => {};
    api.saveRoundSnapshotNow = () => {};
    api.queueResourceFlush = () => {};
    api.defenderCityBattle = () => null;
    api.checkHonorVictory = () => {};
    api.noteDirtyCityId = () => {};
    api.saveAccounts = () => {};
    state.cityResources.set('c1', { money: 10, food: 0, troops: 0 });
    api.recruitTroopsOrder(player, { cityId: 'c1', qty: 1, unitType: 'infantry' });
    const ok = sent.filter((row) => row.t === 'recruit-result').pop();
    assert.equal(ok.ok, true);
    assert.equal(state.recruitJobs.has('c1:infantry'), true);
    const money = api.cityStockOf('c1').money;
    sent.length = 0;
    api.recruitTroopsOrder(player, { cityId: 'c1', qty: 1, unitType: 'archer' });
    const denied = sent.filter((row) => row.t === 'recruit-result').pop();
    assert.equal(denied.ok, false);
    assert.equal(api.cityStockOf('c1').money, money);

    state.recruitJobs.set('c1:archer', {
      uid: 7,
      cityId: 'c1',
      unitType: 'archer',
      funded: true,
      paidCharge: 2,
      paidMilli: 2000,
      payKind: 'money',
      price: 1,
      amount: 1,
      escrowMilli: 0,
    });
    api.addCityStock('c1', 'money', -2);
    api.noteBarracksLost(7, 'c1', 'archerBarracks');
    assert.equal(state.recruitJobs.has('c1:archer'), false);
    assert.equal(api.cityStockOf('c1').money, money);

    state.recruitJobs.set('c1:infantry', {
      uid: 7,
      cityId: 'c1',
      unitType: 'infantry',
      funded: false,
      total: 1,
      done: 0,
    });
    api.noteBarracksLost(7, 'c1', 'barracks');
    assert.equal(state.recruitJobs.has('c1:infantry'), true);
  });
});

test('运弓兵出发时从源城扣除，进度走完才进入目的城，取消则退回', () => {
  const state = createRoomState();
  state.phase = 'playing';
  state.nextTransportTaskId = 1;
  gate.fallbackState = state;
  const sent = [];
  const player = {
    uid: 7,
    name: '甲',
    ws: { readyState: 1, send(raw) { sent.push(JSON.parse(raw)); } },
  };
  roomContext.run(state, () => {
    state.roundPlayers.add(7);
    state.players.set(7, player);
    api.playerCities = () => [{ id: 'c1', name: '甲' }];
    api.mapCities = () => [{ id: 'c1', name: '甲' }, { id: 'c2', name: '乙' }];
    api.cityOwnerOf = () => player;
    api.factionRootUid = () => 7;
    api.cfg = () => ({ transportCooldownMs: 5000 });
    api.syncPlayerResources = () => {};
    api.queueResourceFlush = () => {};
    api.participantObject = () => player;
    state.cityResources.set('c1', { money: 0, food: 0, infantry: 5, archer: 4, cavalry: 0, troops: 9 });
    state.cityResources.set('c2', { money: 0, food: 0, troops: 0 });
    api.createTransportTask(player, {
      sourceCityId: 'c1',
      targetCityId: 'c2',
      loads: [{ kind: 'troops', unitType: 'archer', amount: 2 }],
    });
    assert.equal(api.troopCountsOfCity('c1').archer, 2);
    assert.equal(api.troopCountsOfCity('c2').archer, 0);
    const task = [...state.transportTasks.values()][0];
    task.finishAt = Date.now() - 1;
    api.settleTransportTasks();
    assert.equal(api.troopCountsOfCity('c2').archer, 2);

    api.createTransportTask(player, {
      sourceCityId: 'c1',
      targetCityId: 'c2',
      loads: [{ kind: 'troops', unitType: 'archer', amount: 1 }],
    });
    assert.equal(api.troopCountsOfCity('c1').archer, 1);
    const second = [...state.transportTasks.values()][0];
    api.cancelTransportTask(player, { id: second.id });
    assert.equal(api.troopCountsOfCity('c1').archer, 2);
    assert.equal(api.troopCountsOfCity('c2').archer, 2);
  });
});

test('同一次出征的步兵和弓兵各成一支部队，没写兵种则拒绝', () => {
  const state = createRoomState();
  state.phase = 'playing';
  state.nextMarchId = 1;
  gate.fallbackState = state;
  const sent = [];
  const attacker = {
    uid: 7,
    id: 'P-007',
    name: '甲',
    color: '#3fe0c8',
    ws: { readyState: 1, send(raw) { sent.push(JSON.parse(raw)); } },
  };
  const defender = { uid: 8, id: 'P-008', name: '乙', color: '#e0703f', ws: { readyState: 1, send() {} } };
  const map = {
    width: 2,
    height: 1,
    grid: ['0001'],
    cities: [
      { id: 'c1', name: '甲城', x: 0, y: 0 },
      { id: 'c2', name: '乙城', x: 1, y: 0 },
    ],
  };
  roomContext.run(state, () => {
    state.roundPlayers.add(7);
    state.players.set(7, attacker);
    state.players.set(8, defender);
    state.cityOwners.set('c1', 7);
    state.cityOwners.set('c2', 8);
    state.cityResources.set('c1', { money: 0, food: 0, infantry: 6, archer: 4, cavalry: 0, troops: 10 });
    api.roomMap = () => map;
    api.tileCodeAt = (row, x) => String(row || '').slice(x * 2, x * 2 + 2);
    api.tileIndexOfCode = (code) => {
      const n = parseInt(code, 16);
      return Number.isInteger(n) ? n : -1;
    };
    api.cfg = () => ({ marchMsPerTile: 1000, marchInsideMsPerTile: 1000 });
    api.roundPlayerList = () => [attacker, defender];
    api.factionRootUid = (uid) => uid;
    api.playerCity = () => map.cities[0];
    api.occupationShieldBlock = () => '';
    api.cancelCapitalMoveOnCityAttack = () => {};
    api.broadcastResources = () => {};
    api.broadcastMarchState = () => {};
    api.conscriptReservedTroops = () => 0;
    api.attackOrder(attacker, {
      x: 1,
      y: 0,
      cityId: 'c2',
      sources: [
        { type: 'city', cityId: 'c1', unitType: 'infantry', troops: 2 },
        { type: 'city', cityId: 'c1', unitType: 'archer', troops: 3 },
      ],
    });
    const marches = [...state.marches.values()];
    assert.deepEqual(marches.map((march) => [march.unitType, march.troops]).sort(), [
      ['archer', 3],
      ['infantry', 2],
    ]);
    assert.equal(api.troopCountsOfCity('c1').infantry, 4);
    assert.equal(api.troopCountsOfCity('c1').archer, 1);
    const before = api.troopCountsOfCity('c1');
    api.attackOrder(attacker, {
      x: 1,
      y: 0,
      cityId: 'c2',
      sources: [{ type: 'city', cityId: 'c1', troops: 1 }],
    });
    assert.deepEqual(api.troopCountsOfCity('c1'), before);
  });
});

test('同一座城的三种兵可以一起驻军，召回后仍是原来的兵种', () => {
  const state = createRoomState();
  state.phase = 'playing';
  state.nextMarchId = 1;
  gate.fallbackState = state;
  const sent = [];
  const player = {
    uid: 7,
    id: 'P-007',
    name: '甲',
    color: '#3fe0c8',
    ws: { readyState: 1, send(raw) { sent.push(JSON.parse(raw)); } },
  };
  const map = {
    width: 3,
    height: 1,
    grid: ['000000'],
    cities: [{ id: 'c1', name: '甲城', x: 0, y: 0 }],
  };
  const previousOwned = api.ownedCityIdsOf;
  roomContext.run(state, () => {
    state.roundPlayers.add(7);
    state.players.set(7, player);
    state.cityOwners.set('c1', 7);
    state.cityResources.set('c1', { money: 0, food: 0, infantry: 2, archer: 3, cavalry: 4, troops: 9 });
    api.roomMap = () => map;
    api.tileCodeAt = (row, x) => String(row || '').slice(x * 2, x * 2 + 2);
    api.tileIndexOfCode = (code) => {
      const n = parseInt(code, 16);
      return Number.isInteger(n) ? n : -1;
    };
    api.cfg = () => ({ marchMsPerTile: 1000, marchInsideMsPerTile: 1000 });
    api.roundPlayerList = () => [player];
    api.factionRootUid = (uid) => uid;
    api.playerCity = () => map.cities[0];
    api.broadcastResources = () => {};
    api.broadcastMarchState = realBroadcastMarchState;
    api.conscriptReservedTroops = () => 0;
    api.ownedCityIdsOf = () => ['c1'];
    api.marchToTileOrder(player, {
      x: 2,
      y: 0,
      sources: [
        { type: 'city', cityId: 'c1', unitType: 'infantry', troops: 1 },
        { type: 'city', cityId: 'c1', unitType: 'archer', troops: 2 },
        { type: 'city', cityId: 'c1', unitType: 'cavalry', troops: 3 },
      ],
    });
    const marches = [...state.marches.values()];
    assert.equal(marches.length, 3);
    assert.deepEqual(marches.map((march) => [march.unitType, march.troops, march.role]).sort(), [
      ['archer', 2, 'move'],
      ['cavalry', 3, 'move'],
      ['infantry', 1, 'move'],
    ]);
    const shown = sent.filter((msg) => msg.t === 'march-state').pop();
    assert.deepEqual((shown.marches || []).map((march) => march.unitType).sort(), ['archer', 'cavalry', 'infantry']);
    assert.deepEqual(api.troopCountsOfCity('c1'), {
      infantry: 1, archer: 1, cavalry: 1, troops: 3,
    });
    for (const march of marches) {
      march.troops = march.initialTroops;
      api.creditReturningTroops(march);
    }
    assert.deepEqual(api.troopCountsOfCity('c1'), {
      infantry: 2, archer: 3, cavalry: 4, troops: 9,
    });
  });
  api.ownedCityIdsOf = previousOwned;
});

test('弓兵打步兵一拍打掉两名，堡垒战仍是一对一', () => {
  const state = createRoomState();
  gate.fallbackState = state;
  roomContext.run(state, () => {
    const now = 10_000;
    const counts = api.battleCountsAt({
      id: 'B-1',
      startedAt: now - 1000,
      lossIntervalMs: 1000,
      initialAttacker: 10,
      initialDefender: 10,
      defenseStart: 0,
      attackerArmies: [{ marchId: 'M-A', initial: 10, unitType: 'archer', joinedAt: 0 }],
      defenderArmies: [{ marchId: '', garrison: true, initial: 10, unitType: 'infantry', joinedAt: 0 }],
    }, now);
    assert.equal(counts.attacker, 9);
    assert.equal(counts.defender, 8);

    const fort = api.battleCountsAt({
      id: 'B-2',
      fortress: true,
      startedAt: now - 1000,
      lossIntervalMs: 1000,
      initialAttacker: 5,
      defenseExtraStart: 0,
      defenseWallStart: 5,
      attackerArmies: [{ marchId: 'M-F', initial: 5, unitType: 'archer', joinedAt: 0 }],
      defenderArmies: [],
    }, now);
    assert.equal(fort.attacker, 4);
    assert.equal(fort.defenseLeft, 4);
    assert.equal(fort.defender, 0);
  });
});

test('粮不够时先裁单兵粮耗更高的骑兵', () => {
  const state = createRoomState();
  gate.fallbackState = state;
  const player = { uid: 3, id: 'P-003', name: '丙', ws: { readyState: 1, send() {} } };
  roomContext.run(state, () => {
    state.players.set(3, player);
    state.cityOwners.set('c1', 3);
    state.cityResources.set('c1', {
      money: 0,
      food: 12,
      infantry: 10,
      archer: 0,
      cavalry: 4,
      troops: 14,
    });
    api.cfg = () => ({ troopFoodPerDay: 2 });
    api.playerCities = () => [{ id: 'c1', name: '甲' }];
    api.playerCity = () => ({ id: 'c1' });
    api.roomMap = () => null;
    api.mapCities = () => [{ id: 'c1', name: '甲' }];
    api.barracksEffectPercent = (_uid, _field, _cityId, unitType) => (unitType === 'infantry' ? 50 : 0);
    api.npcUpkeepFactor = () => 1;
    api.pruneEmptyMarches = () => 0;
    api.settleTroopFood(player);
    assert.equal(api.troopCountsOfCity('c1').cavalry, 1);
    assert.equal(api.troopCountsOfCity('c1').infantry, 10);
  });
});

test('策反只抽被点名城里的一种兵，征调按兵种出兵', async () => {
  await import('./features/schemes.js');
  await import('./features/factions.js');
  const state = createRoomState();
  state.phase = 'playing';
  state.nextMarchId = 1;
  gate.fallbackState = state;
  const caster = { uid: 1, id: 'P-001', name: '甲', ws: { readyState: 1, send() {} } };
  const target = { uid: 2, id: 'P-002', name: '乙', ws: { readyState: 1, send() {} } };
  const lord = { uid: 9, id: 'P-009', name: '宗', ws: { readyState: 1, send() {} } };
  const map = {
    width: 2,
    height: 1,
    grid: ['0001'],
    cities: [
      { id: 'c1', name: '乙城', x: 0, y: 0 },
      { id: 'home', name: '主城', x: 1, y: 0 },
      { id: 'c2', name: '敌城', x: 1, y: 0 },
    ],
  };
  const random = Math.random;
  Math.random = () => 0;
  roomContext.run(state, () => {
    state.roundPlayers.add(1);
    state.roundPlayers.add(2);
    state.players.set(1, caster);
    state.players.set(2, target);
    state.players.set(9, lord);
    state.cityOwners.set('c1', 2);
    state.cityOwners.set('home', 1);
    state.cityResources.set('c1', { money: 0, food: 0, infantry: 1, archer: 0, cavalry: 9, troops: 10 });
    state.cityResources.set('home', { money: 0, food: 0, infantry: 0, archer: 0, cavalry: 0, troops: 0 });
    api.runtimeOf = () => ({ scheme: { incite: { successRate: 100, amount: 5 } } });
    api.cfg = () => ({ daySeconds: 20, marchMsPerTile: 1000 });
    api.buildingsOf = () => [{ id: 'shogunate', key: 'k1', cityId: 'home' }];
    api.buildingIdOf = (entry) => entry && entry.id;
    api.playerCities = (player) => (player && player.uid === 2 ? [{ id: 'c1', name: '乙城' }] : [{ id: 'home', name: '主城' }]);
    api.playerCity = (player) => api.playerCities(player)[0];
    api.mapCities = () => map.cities;
    api.activeRoundParticipants = () => [caster, target];
    api.roomBuildings = () => [];
    api.broadcastResources = () => {};
    api.costTextOf = () => '';
    api.costObjectOf = () => ({});
    api.roundPlayerList = () => [caster, target, lord];
    api.sendTo = () => {};
    api.runSchemeAction(caster, 'incite', { buildingKey: 'k1', cityId: 'c1', lordFree: true });
    assert.equal(api.troopCountsOfCity('c1').infantry, 0);
    assert.equal(api.troopCountsOfCity('c1').cavalry, 9);
    const result = state.schemeState.get(1).results[0];
    assert.equal(result.reward.unitType, 'infantry');
    assert.equal(result.reward.troops, 1);
    api.claimSchemeResult(caster, { resultId: result.id });
    assert.equal(api.troopCountsOfCity('home').infantry, 1);

    state.cityResources.set('c1', { money: 0, food: 0, infantry: 0, archer: 4, cavalry: 5, troops: 9 });
    state.cityOwners.set('c1', 2);
    state.vassalOrders.set('VO-1', {
      id: 'VO-1',
      lordUid: 9,
      vassalUid: 2,
      cityId: 'c2',
      cityName: '敌城',
      target: { x: 1, y: 0 },
      status: 'pending',
      sources: [],
      expiresAt: Date.now() + 60_000,
    });
    api.roomMap = () => map;
    api.roundProfileOf = (uid) => state.players.get(uid);
    api.ownedCityIdsOf = () => ['c1'];
    api.cityOwnerOf = (id) => (id === 'c2' ? lord : target);
    api.factionRootUid = (uid) => uid;
    api.cityCore = (_map, city) => ({ x: city.x, y: city.y });
    api.shortestPath = () => [{ x: 0, y: 0 }, { x: 1, y: 0 }];
    api.marchPace = () => ({});
    api.broadcastMarchState = () => {};
    api.saveRoundSnapshotNow = () => {};
    api.onVassalOrderReply(target, {
      orderId: 'VO-1',
      action: 'obey',
      sources: [
        { type: 'city', cityId: 'c1', unitType: 'cavalry', troops: 2 },
        { type: 'city', cityId: 'c1', unitType: 'archer', troops: 1 },
      ],
    });
    const kinds = [...state.marches.values()].map((march) => march.unitType).sort();
    assert.deepEqual(kinds, ['archer', 'cavalry']);
    assert.equal(api.troopCountsOfCity('c1').cavalry, 3);
    assert.equal(api.troopCountsOfCity('c1').archer, 3);
  });
  Math.random = random;
});
