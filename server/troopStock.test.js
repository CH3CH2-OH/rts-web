import test from 'node:test';
import assert from 'node:assert/strict';
import { api, createRoomState, gate, roomContext } from './runtime.js';
import { normalizeBuilding, DEFAULT_BUILDINGS } from './config-defaults.js';
import './features/resources.js';
import './features/marches.js';
import './features/cities.js';
import './features/transport.js';
import './features/buildings.js';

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

test('每个运输任务持有自己扣下的资源，冷却结束从任务送达，取消退回出发地', () => {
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
    state.cityResources.set('c1', { money: 100, food: 40, infantry: 9, archer: 0, cavalry: 0, troops: 9 });
    state.cityResources.set('c2', { money: 0, food: 0, troops: 0 });
    api.createTransportTask(player, {
      sourceCityId: 'c1',
      targetCityId: 'c2',
      loads: [
        { kind: 'money', amount: 60 },
        { kind: 'food', amount: 15 },
        { kind: 'troops', unitType: 'infantry', amount: 4 },
      ],
    });
    const first = [...state.transportTasks.values()][0];
    assert.deepEqual(first.held, [
      { kind: 'money', amount: 60 },
      { kind: 'food', amount: 15 },
      { kind: 'troops', unitType: 'infantry', amount: 4 },
    ]);
    assert.equal(api.cityStockOf('c1').money, 40);
    assert.equal(api.cityStockOf('c1').food, 25);
    assert.equal(api.troopCountsOfCity('c1').infantry, 5);
    api.createTransportTask(player, {
      sourceCityId: 'c1',
      targetCityId: 'c2',
      loads: [{ kind: 'money', amount: 40 }],
    });
    const second = [...state.transportTasks.values()].find((task) => task.id !== first.id);
    assert.deepEqual(second.held, [{ kind: 'money', amount: 40 }]);
    assert.equal(api.cityStockOf('c1').money, 0);
    api.addCityStock('c1', 'money', 8);
    first.finishAt = Date.now() - 1;
    api.settleTransportTasks();
    assert.equal(api.cityStockOf('c1').money, 8);
    assert.equal(api.cityStockOf('c1').food, 25);
    assert.equal(api.troopCountsOfCity('c1').infantry, 5);
    assert.equal(api.cityStockOf('c2').money, 60);
    assert.equal(api.cityStockOf('c2').food, 15);
    assert.equal(api.troopCountsOfCity('c2').infantry, 4);
    assert.deepEqual(second.held, [{ kind: 'money', amount: 40 }]);
    api.cancelTransportTask(player, { id: second.id });
    assert.equal(state.transportTasks.has(second.id), false);
    assert.equal(api.cityStockOf('c1').money, 48);
    assert.equal(api.cityStockOf('c2').money, 60);
  });
});

test('冷却结束时任务没有持有货物，不会再从出发地扣', () => {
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
    state.cityResources.set('c1', { money: 80, food: 0, troops: 0 });
    state.cityResources.set('c2', { money: 0, food: 0, troops: 0 });
    api.createTransportTask(player, {
      sourceCityId: 'c1',
      targetCityId: 'c2',
      loads: [{ kind: 'money', amount: 30 }],
    });
    const task = [...state.transportTasks.values()][0];
    task.held = null;
    api.addCityStock('c1', 'money', 30);
    task.finishAt = Date.now() - 1;
    api.settleTransportTasks();
    assert.equal(api.cityStockOf('c1').money, 80);
    assert.equal(api.cityStockOf('c2').money, 0);
  });
});

test('出发地不够时不能创建运输任务，也不会留下等待中的任务', () => {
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
    state.cityResources.set('c1', { money: 10, food: 0, troops: 0 });
    state.cityResources.set('c2', { money: 0, food: 0, troops: 0 });
    api.createTransportTask(player, {
      sourceCityId: 'c1',
      targetCityId: 'c2',
      loads: [{ kind: 'money', amount: 11 }],
    });
    const created = sent.filter((row) => row.t === 'transport-task-result').pop();
    assert.equal(created.ok, false);
    assert.match(created.text, /不足/);
    assert.equal(state.transportTasks.size, 0);
    assert.equal(api.cityStockOf('c1').money, 10);
  });
});

test('运出某项全部库存后，倒计时继续，不会提示资源不足', () => {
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
    state.cityResources.set('c1', { money: 80, food: 30, infantry: 4, archer: 0, cavalry: 0, troops: 4 });
    state.cityResources.set('c2', { money: 0, food: 0, troops: 0 });
    api.createTransportTask(player, {
      sourceCityId: 'c1',
      targetCityId: 'c2',
      loads: [
        { kind: 'money', amount: 80 },
        { kind: 'food', amount: 30 },
        { kind: 'troops', unitType: 'infantry', amount: 4 },
      ],
    });
    const created = sent.filter((row) => row.t === 'transport-task-result').pop();
    assert.equal(created.ok, true);
    const task = [...state.transportTasks.values()][0];
    assert.equal(task.status, 'running');
    assert.equal(api.cityStockOf('c1').money, 0);
    assert.equal(api.cityStockOf('c1').food, 0);
    assert.equal(api.troopCountsOfCity('c1').infantry, 0);
    api.settleTransportTasks();
    assert.equal(task.status, 'running');
    assert.equal(task.note, '');
    api.pauseTransportTask(player, { id: task.id });
    api.resumeTransportTask(player, { id: task.id });
    assert.equal(task.status, 'running');
    assert.equal(task.note, '');
    task.finishAt = Date.now() - 1;
    api.settleTransportTasks();
    assert.equal(state.transportTasks.has(task.id), false);
    assert.equal(api.cityStockOf('c2').money, 80);
    assert.equal(api.cityStockOf('c2').food, 30);
    assert.equal(api.troopCountsOfCity('c2').infantry, 4);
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

test('没有守军时城防按拍抵消，城防还在就不结束', () => {
  const state = createRoomState();
  gate.fallbackState = state;
  roomContext.run(state, () => {
    const now = 20_000;
    const battle = (elapsed) => api.battleCountsAt({
      id: 'B-wall',
      startedAt: now - elapsed,
      lossIntervalMs: 1000,
      initialAttacker: 10,
      initialDefender: 0,
      defenseStart: 8,
      attackerArmies: [{ marchId: 'M-A', initial: 10, unitType: 'cavalry', joinedAt: 0 }],
      defenderArmies: [],
    }, now);

    const opened = battle(0);
    assert.equal(opened.done, false);
    assert.equal(opened.attacker, 10);
    assert.equal(opened.defenseLeft, 8);

    const mid = battle(3000);
    assert.equal(mid.done, false);
    assert.equal(mid.attacker, 10);
    assert.equal(mid.defender, 0);
    assert.equal(mid.defenseLeft, 5);

    const broken = battle(8000);
    assert.equal(broken.done, true);
    assert.equal(broken.attacker, 10);
    assert.equal(broken.defenseLeft, 0);
  });
});

test('守军打光但城防还在时，新招的兵加入交战', () => {
  const state = createRoomState();
  gate.fallbackState = state;
  roomContext.run(state, () => {
    api.roundPlayerList = () => [];
    api.sendTo = () => {};
    api.cfg = () => ({ battleLossMs: 1000 });
    const now = 20_000;
    const battle = {
      id: 'B-wall',
      cityId: 'bj',
      cityName: '北京',
      field: false,
      defender: { uid: 7, id: 'P-007', name: '守' },
      attacker: { uid: 8, id: 'P-008', name: '攻' },
      attackerMarchId: 'M-A',
      startedAt: now - 3000,
      lossIntervalMs: 1000,
      initialAttacker: 10,
      initialDefender: 0,
      attackerTroops: 10,
      defenderTroops: 0,
      defenseStart: 8,
      defenseLeft: 8,
      attackerArmies: [{ marchId: 'M-A', initial: 10, unitType: 'infantry', joinedAt: 0 }],
      defenderArmies: [],
      attackerCursor: 0,
      defenderCursor: 0,
      supportMarchIds: [],
      attackerSupportMarchIds: [],
    };
    state.battles.set(battle.id, battle);
    state.cityOwners.set('bj', 7);
    state.marches.set('M-A', { id: 'M-A', uid: 8, status: 'fighting', troops: 10, battleId: battle.id });
    assert.equal(api.reinforceDefenderGarrison(battle, 1, now, { unitType: 'infantry' }), true);
    assert.equal(battle.defenderTroops, 1);
    assert.equal(battle.defenseLeft, 5);
    assert.equal(battle.attackerTroops, 10);
    const next = api.battleCountsAt(battle, now + 1000);
    assert.equal(next.defenseLeft, 4);
    assert.equal(next.defender, 1);
    assert.equal(next.attacker, 10);
    assert.equal(next.done, false);
  });
});

test('城破时刚好招完的兵算攻方的，也算这座城的', () => {
  const state = createRoomState();
  gate.fallbackState = state;
  roomContext.run(state, () => {
    api.roundPlayerList = () => [
      { uid: 7, id: 'P-7', name: '守' },
      { uid: 8, id: 'P-8', name: '攻' },
    ];
    api.sendTo = () => {};
    api.broadcastResources = () => {};
    api.noteDirtyCityId = () => {};
    api.queueResourceFlush = () => {};
    const now = 50_000;
    state.cityOwners.set('bj', 7);
    state.cityResources.set('bj', { money: 0, food: 0, infantry: 0, archer: 0, cavalry: 0, troops: 0 });
    state.recruitJobs.set('bj:infantry', {
      uid: 7,
      cityId: 'bj',
      cityName: '北京',
      total: 3,
      done: 1,
      continuous: false,
      funded: true,
      startedAt: now - 1000,
      finishAt: now - 20,
      unitType: 'infantry',
      payKind: 'money',
    });
    assert.equal(api.claimFallenCityRecruits('bj', 8, now), 1);
    assert.equal(api.troopCountsOfCity('bj').infantry, 1);
    assert.equal(api.playerCityStockTotal(7, 'troops'), 0);
    assert.equal(api.playerCityStockTotal(8, 'troops'), 1);
    assert.equal(api.freeTroopsOfCity(7, 'bj'), 0);
    assert.equal(state.recruitJobs.get('bj:infantry').done, 2);
    assert.equal(state.recruitJobs.get('bj:infantry').funded, false);

    state.recruitJobs.set('bj:soon', {
      uid: 7,
      cityId: 'bj',
      cityName: '北京',
      total: 3,
      done: 0,
      continuous: false,
      funded: true,
      startedAt: now - 500,
      finishAt: now + 200,
      unitType: 'archer',
      payKind: 'money',
    });
    assert.equal(api.grantSoldier(state.recruitJobs.get('bj:soon')), 'ok');
    state.recruitJobs.get('bj:soon').done += 1;
    assert.equal(api.troopCountsOfCity('bj').archer, 1);
    assert.equal(api.troopCountsOfCity('bj').troops, 2);
    assert.equal(api.playerCityStockTotal(8, 'troops'), 2);
    assert.equal(api.playerCityStockTotal(7, 'troops'), 0);

    state.cityOwners.set('home', 8);
    state.cityResources.set('home', { money: 0, food: 0, infantry: 0, archer: 0, cavalry: 0, troops: 0 });
    api.releaseFallenCityRecruits('bj');
    assert.equal(api.troopCountsOfCity('bj').troops, 0);
    assert.equal(api.playerCityStockTotal(8, 'troops'), 2);
    assert.equal(api.troopCountsOfCity('home').troops, 2);

    state.cityOwners.set('bj', 7);
    state.cityResources.set('bj', { money: 0, food: 0, infantry: 0, archer: 0, cavalry: 0, troops: 0 });
    state.fallenCityRecruits = new Map();
    state.recruitJobs.set('bj:later', {
      uid: 7,
      cityId: 'bj',
      cityName: '北京',
      total: 2,
      done: 0,
      continuous: false,
      funded: true,
      startedAt: now + 1000,
      finishAt: now + 5000,
      unitType: 'infantry',
      payKind: 'money',
    });
    api.claimFallenCityRecruits('bj', 8, now);
    assert.equal(api.grantSoldier(state.recruitJobs.get('bj:later')), 'ok');
    assert.equal(api.troopCountsOfCity('bj').infantry, 1);
    assert.equal(api.playerCityStockTotal(7, 'troops'), 1);
    assert.equal(api.playerCityStockTotal(8, 'troops'), 2);
  });
});

test('守城结束按兵种写回剩余守军', () => {
  const state = createRoomState();
  gate.fallbackState = state;
  roomContext.run(state, () => {
    api.roomMap = () => ({ cities: [], grid: [], width: 1, height: 1 });
    api.roundPlayerList = () => [];
    api.sendTo = () => {};
    api.broadcastResources = () => {};
    api.cfg = () => ({ battleLossMs: 1000 });
    api.factionRootUid = (uid) => uid;
    api.relationProfile = () => ({});
    api.captureAllowsVassal = () => true;
    api.settlePlayerCityCapture = () => {};
    api.cancelTasksOfCity = () => {};
    state.cityOwners.set('c1', 7);
    state.cityResources.set('c1', {
      money: 0, food: 0, infantry: 4, archer: 6, cavalry: 2, troops: 12,
    });
    const battle = {
      id: 'B-keep',
      cityId: 'c1',
      cityName: '甲',
      field: false,
      target: { x: 0, y: 0 },
      attacker: { uid: 8, id: 'P-8', name: '攻' },
      defender: { uid: 7, id: 'P-7', name: '守' },
      attackerMarchId: '',
      defenderMarchId: '',
      attackerSupportMarchIds: [],
      supportMarchIds: [],
      attackerArmies: [{ marchId: 'gone', initial: 3, unitType: 'cavalry', joinedAt: 0, live: 0 }],
      defenderArmies: [
        { marchId: '', garrison: true, initial: 4, unitType: 'infantry', joinedAt: 0, live: 3 },
        { marchId: '', garrison: true, initial: 6, unitType: 'archer', joinedAt: 1, live: 5 },
        { marchId: '', garrison: true, initial: 2, unitType: 'cavalry', joinedAt: 2, live: 2 },
      ],
      initialAttacker: 3,
      initialDefender: 12,
      attackerTroops: 0,
      defenderTroops: 10,
      pendingReturnTroops: 2,
      startedAt: Date.now(),
    };
    state.battles.set(battle.id, battle);
    api.finishBattle(battle, 0, 10, Date.now());
    assert.deepEqual(api.troopCountsOfCity('c1'), {
      infantry: 5, archer: 5, cavalry: 2, troops: 12,
    });

    state.cityResources.set('c1', {
      money: 0, food: 0, infantry: 4, archer: 6, cavalry: 2, troops: 12,
    });
    const taken = {
      ...battle,
      id: 'B-take',
      pendingReturnTroops: 0,
      attackerArmies: [{ marchId: 'gone', initial: 8, unitType: 'infantry', joinedAt: 0, live: 8 }],
      defenderArmies: [
        { marchId: '', garrison: true, initial: 4, unitType: 'infantry', joinedAt: 0, live: 0 },
        { marchId: '', garrison: true, initial: 6, unitType: 'archer', joinedAt: 1, live: 2 },
        { marchId: '', garrison: true, initial: 2, unitType: 'cavalry', joinedAt: 2, live: 1 },
      ],
      initialAttacker: 8,
      initialDefender: 12,
      attackerTroops: 8,
      defenderTroops: 3,
    };
    state.battles.set(taken.id, taken);
    api.finishBattle(taken, 8, 3, Date.now());
    assert.deepEqual(api.troopCountsOfCity('c1'), {
      infantry: 0, archer: 2, cavalry: 1, troops: 3,
    });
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
  const costObjectOf = api.costObjectOf;
  Math.random = () => 0;
  try {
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
  } finally {
    Math.random = random;
    api.costObjectOf = costObjectOf;
  }
});

test('建造扣兵不区分建筑，优先扣人数最多的兵种', () => {
  const state = createRoomState();
  gate.fallbackState = state;
  const prev = {
    playerCities: api.playerCities,
    playerCity: api.playerCity,
    roomMap: api.roomMap,
    runtimeOf: api.runtimeOf,
    cfg: api.cfg,
    resourcesOf: api.resourcesOf,
    dailyProductionOf: api.dailyProductionOf,
    broadcastResources: api.broadcastResources,
  };
  const player = {
    uid: 3,
    name: '甲',
    ws: { readyState: 1, send() {} },
  };
  const building = (id, name, costTroops) => ({
    id,
    name,
    enabled: true,
    costMoney: 0,
    costFood: 0,
    costTroops,
    costHonor: 0,
    buildSeconds: 60,
    maxCount: 0,
    cancelLoss: 0,
  });
  try {
    roomContext.run(state, () => {
      try {
        state.phase = 'playing';
        state.roundPlayers.add(3);
        state.players.set(3, player);
        api.playerCities = () => [{ id: 'c1', name: '甲城' }, { id: 'c2', name: '乙城' }];
        api.playerCity = () => ({ id: 'c1', name: '甲城' });
        api.roomMap = () => null;
        api.cfg = () => ({ buildingLimit: 0, maxConcurrentBuilds: 20 });
        api.resourcesOf = () => ({ honor: 0 });
        api.dailyProductionOf = () => ({});
        api.broadcastResources = () => {};
        api.runtimeOf = () => ({
          buildings: [
            building('market', '坊市', 4),
            building('field', '田地', 3),
            building('barracks', '步兵营', 8),
          ],
        });

        state.cityResources.set('c1', {
          money: 0, food: 0, infantry: 2, archer: 10, cavalry: 5, troops: 17,
        });
        state.cityResources.set('c2', {
          money: 0, food: 0, infantry: 0, archer: 0, cavalry: 30, troops: 30,
        });
        state.marches.set('m1', { id: 'm1', unitType: 'infantry', troops: 40, originCityId: 'c1' });
        api.startBuild(player, { cityId: 'c1', id: 'market', qty: 1 });
        assert.deepEqual(api.troopCountsOfCity('c1'), {
          infantry: 2, archer: 6, cavalry: 5, troops: 13,
        });
        assert.deepEqual(api.troopCountsOfCity('c2'), {
          infantry: 0, archer: 0, cavalry: 30, troops: 30,
        });
        assert.equal(state.marches.get('m1').troops, 40);

        state.roundBuildQueue.delete(3);
        state.cityResources.set('c1', {
          money: 0, food: 0, infantry: 1, archer: 4, cavalry: 6, troops: 11,
        });
        api.startBuild(player, { cityId: 'c1', id: 'barracks', qty: 1 });
        assert.deepEqual(api.troopCountsOfCity('c1'), {
          infantry: 1, archer: 2, cavalry: 0, troops: 3,
        });

        state.roundBuildQueue.delete(3);
        state.cityResources.set('c1', {
          money: 0, food: 0, infantry: 5, archer: 5, cavalry: 1, troops: 11,
        });
        api.startBuild(player, {
          cityId: 'c1',
          orders: [
            { id: 'field', qty: 1 },
            { id: 'market', qty: 1 },
          ],
        });
        assert.deepEqual(api.troopCountsOfCity('c1'), {
          infantry: 0, archer: 3, cavalry: 1, troops: 4,
        });
      } finally {
        api.clearBuildTimers();
      }
    });
  } finally {
    Object.assign(api, prev);
  }
});

test('打下后留在其他城的兵保持出征兵种', () => {
  const state = createRoomState();
  gate.fallbackState = state;
  roomContext.run(state, () => {
    api.refundVassalAssist = () => {};
    state.cityResources.set('taken', { money: 0, food: 0, infantry: 1, archer: 0, cavalry: 0, troops: 1 });
    state.marches.set('m-archer', { id: 'm-archer', seizeOfferId: 'offer-1', unitType: 'archer', troops: 6 });
    state.marches.set('m-cav', { id: 'm-cav', seizeOfferId: 'offer-1', unitType: 'cavalry', troops: 4 });
    const stayed = api.applySeizeGarrisonSplits(
      { id: 'offer-1', cityId: 'taken' },
      [
        { marchId: 'm-archer', troops: 5 },
        { marchId: 'm-cav', troops: 2 },
      ],
    );
    assert.equal(stayed, 7);
    assert.deepEqual(api.troopCountsOfCity('taken'), {
      infantry: 1, archer: 5, cavalry: 2, troops: 8,
    });
    assert.equal(state.marches.get('m-archer').troops, 1);
    assert.equal(state.marches.get('m-cav').troops, 2);
  });
});

test('占领无主城时留守兵按兵种转入，城里原有兵仍是步兵', () => {
  const state = createRoomState();
  gate.fallbackState = state;
  const player = { uid: 1, id: 'P-001', name: '甲', cityId: 'home', homeCityId: 'home', cityIds: ['home'] };
  roomContext.run(state, () => {
    state.players.set(1, player);
    state.neutralCities.set('wild', { cityId: 'wild', troops: 3, money: 0, food: 0 });
    api.roomMap = () => ({ cities: [{ id: 'wild', name: '野城', x: 0, y: 0, level: 1 }] });
    api.playerCities = () => [{ id: 'home', name: '主城' }, { id: 'wild', name: '野城' }];
    api.settleNpcPostsOnCityTaken = () => {};
    api.syncPlayerResources = () => {};
    api.dailyProductionOf = () => ({});
    api.cityMultiplierFor = () => 1;
    api.cityDecayPercent = () => 0;
    api.sendTo = () => {};
    api.roundPlayerList = () => [];
    api.saveRoundSnapshotNow = () => {};
    api.checkHegemonyVictory = () => {};
    api.captureNeutralCity('wild', 1, {
      garrison: 6,
      garrisonStacks: [
        { unitType: 'archer', troops: 4 },
        { unitType: 'cavalry', troops: 2 },
      ],
    });
    assert.deepEqual(api.troopCountsOfCity('wild'), {
      infantry: 3, archer: 4, cavalry: 2, troops: 9,
    });
  });
});

test('占领无主城时按随机兵种转入库存', () => {
  const state = createRoomState();
  gate.fallbackState = state;
  const player = { uid: 1, id: 'P-001', name: '甲', cityId: 'home', homeCityId: 'home', cityIds: ['home'] };
  roomContext.run(state, () => {
    state.players.set(1, player);
    state.neutralCities.set('wild', {
      cityId: 'wild',
      troops: 9,
      units: { infantry: 3, archer: 6, cavalry: 0 },
      money: 0,
      food: 0,
    });
    api.roomMap = () => ({ cities: [{ id: 'wild', name: '野城', x: 0, y: 0, level: 1 }] });
    api.playerCities = () => [{ id: 'home', name: '主城' }, { id: 'wild', name: '野城' }];
    api.settleNpcPostsOnCityTaken = () => {};
    api.syncPlayerResources = () => {};
    api.dailyProductionOf = () => ({});
    api.cityMultiplierFor = () => 1;
    api.cityDecayPercent = () => 0;
    api.sendTo = () => {};
    api.roundPlayerList = () => [];
    api.saveRoundSnapshotNow = () => {};
    api.checkHegemonyVictory = () => {};
    api.captureNeutralCity('wild', 1, { garrison: 0, garrisonStacks: [] });
    assert.deepEqual(api.troopCountsOfCity('wild'), {
      infantry: 3, archer: 6, cavalry: 0, troops: 9,
    });
  });
});

test('城防升级和修复只扣对应城池的账本', () => {
  const state = createRoomState();
  state.phase = 'playing';
  gate.fallbackState = state;
  const sent = [];
  const player = {
    uid: 3,
    ws: { readyState: 1, send(raw) { sent.push(JSON.parse(raw)); } },
  };
  const prev = {
    playerCities: api.playerCities,
    cfg: api.cfg,
    broadcastResources: api.broadcastResources,
    saveRoundSnapshotNow: api.saveRoundSnapshotNow,
  };
  const results = () => sent.filter((msg) => msg.t === 'city-defense-result');
  try {
    roomContext.run(state, () => {
      state.players.set(3, player);
      state.roundHonor.set(3, 5);
      api.playerCities = () => [
        { id: 'home', name: '主城' },
        { id: 'sub', name: '副城' },
      ];
      api.cfg = () => ({
        cityDefense: {
          levels: [
            { level: 1, absorb: 5, cost: { money: 40, food: 10, troops: 3, honor: 2, premium: 0 } },
          ],
          repairCost: { money: 50, food: 0, troops: 0, honor: 0, premium: 0 },
        },
      });
      api.broadcastResources = () => {};
      api.saveRoundSnapshotNow = () => {};
      state.cityResources.set('home', { money: 500, food: 200, infantry: 30, archer: 0, cavalry: 0, troops: 30 });
      state.cityResources.set('sub', { money: 40, food: -4, infantry: 1, archer: 2, cavalry: 4, troops: 7 });

      api.upgradeCityDefense(player, { cityId: 'sub' });
      assert.equal(results().at(-1).ok, false);
      assert.equal(api.cityDefenseState('sub').level, 0);
      assert.equal(api.cityStockOf('sub').money, 40);
      assert.equal(api.cityStockOf('sub').food, -4);
      assert.equal(api.cityStockOf('home').money, 500);
      assert.equal(api.resourcesOf(player).honor, 5);

      api.cityStockOf('sub').food = 10;
      api.upgradeCityDefense(player, { cityId: 'sub' });
      assert.equal(results().at(-1).ok, true);
      assert.equal(api.cityDefenseState('sub').level, 1);
      assert.equal(api.cityDefenseState('sub').hp, 5);
      assert.equal(api.cityStockOf('sub').money, 0);
      assert.equal(api.cityStockOf('sub').food, 0);
      assert.deepEqual(api.troopCountsOfCity('sub'), {
        infantry: 1, archer: 2, cavalry: 1, troops: 4,
      });
      assert.equal(api.cityStockOf('home').money, 500);
      assert.equal(api.cityStockOf('home').food, 200);
      assert.equal(api.troopCountsOfCity('home').troops, 30);
      assert.equal(api.resourcesOf(player).honor, 3);

      state.cityDefense.set('sub', { level: 1, hp: 2 });
      api.cityStockOf('sub').money = 29;
      api.repairCityDefense(player, { cityId: 'sub' });
      assert.equal(results().at(-1).ok, false);
      assert.equal(api.cityDefenseState('sub').hp, 2);
      assert.equal(api.cityStockOf('sub').money, 29);
      assert.equal(api.cityStockOf('home').money, 500);

      api.cityStockOf('sub').money = 30;
      api.repairCityDefense(player, { cityId: 'sub' });
      assert.equal(results().at(-1).ok, true);
      assert.equal(api.cityDefenseState('sub').hp, 5);
      assert.equal(api.cityStockOf('sub').money, 0);
      assert.equal(api.cityStockOf('home').money, 500);

      api.cfg = () => ({
        cityDefense: {
          levels: [
            { level: 1, absorb: 5, cost: { money: 40 }, repairCost: { money: 50 } },
            { level: 2, absorb: 10, cost: { money: 80 }, repairCost: { money: 100, food: 5 } },
          ],
          repairCost: { money: 50 },
        },
      });
      state.cityDefense.set('sub', { level: 2, hp: 0 });
      api.cityStockOf('sub').money = 100;
      api.cityStockOf('sub').food = 5;
      api.repairCityDefense(player, { cityId: 'sub' });
      assert.equal(results().at(-1).ok, true);
      assert.equal(api.cityDefenseState('sub').hp, 10);
      assert.equal(api.cityStockOf('sub').money, 0);
      assert.equal(api.cityStockOf('sub').food, 0);
      assert.equal(api.cityStockOf('home').money, 500);
    });
  } finally {
    api.playerCities = prev.playerCities;
    api.cfg = prev.cfg;
    api.broadcastResources = prev.broadcastResources;
    api.saveRoundSnapshotNow = prev.saveRoundSnapshotNow;
  }
});

test('城池被攻破、占领或成为附庸后，已创建的运输任务继续送达', async () => {
  await import('./features/factions.js');
  const state = createRoomState();
  state.phase = 'playing';
  state.nextTransportTaskId = 1;
  gate.fallbackState = state;
  const owner = {
    uid: 7,
    name: '甲',
    ws: { readyState: 1, send() {} },
  };
  const occupier = {
    uid: 8,
    name: '乙',
    ws: { readyState: 1, send() {} },
  };
  roomContext.run(state, () => {
    state.roundPlayers.add(7);
    state.roundPlayers.add(8);
    state.players.set(7, owner);
    state.players.set(8, occupier);
    const cities = [{ id: 'c1', name: '甲城' }, { id: 'c2', name: '乙城' }];
    api.mapCities = () => cities;
    api.playerCities = () => cities;
    api.cityOwnerOf = () => owner;
    api.factionRootUid = () => 7;
    api.cfg = () => ({ transportCooldownMs: 5000 });
    api.syncPlayerResources = () => {};
    api.queueResourceFlush = () => {};
    api.participantObject = (uid) => (Number(uid) === 8 ? occupier : owner);
    api.broadcastResources = () => {};
    state.cityResources.set('c1', { money: 80, food: 0, troops: 0 });
    state.cityResources.set('c2', { money: 0, food: 0, troops: 0 });
    api.createTransportTask(owner, {
      sourceCityId: 'c1',
      targetCityId: 'c2',
      loads: [{ kind: 'money', amount: 30 }],
    });
    const task = [...state.transportTasks.values()][0];
    assert.equal(task.status, 'running');
    assert.equal(api.cityStockOf('c1').money, 50);

    api.playerCities = () => [];
    api.cityOwnerOf = (cityId) => (cityId === 'c2' ? occupier : occupier);
    api.factionRootUid = (uid) => uid;
    api.cancelTasksOfCity('c1', '「甲城」被攻破，该城的任务已取消');
    api.cancelTasksOfCity('c2', '「乙城」被占领，该城的任务已取消');
    assert.equal(state.transportTasks.has(task.id), true);
    assert.deepEqual(task.held, [{ kind: 'money', amount: 30 }]);
    assert.equal(api.cityStockOf('c1').money, 50);

    task.finishAt = Date.now() - 1;
    api.settleTransportTasks();
    assert.equal(state.transportTasks.has(task.id), false);
    assert.equal(api.cityStockOf('c2').money, 30);
    assert.equal(api.cityStockOf('c1').money, 50);

    api.playerCities = () => cities;
    api.cityOwnerOf = () => owner;
    api.factionRootUid = () => 7;
    api.createTransportTask(owner, {
      sourceCityId: 'c1',
      targetCityId: 'c2',
      periodic: true,
      loads: [{ kind: 'money', amount: 10 }],
    });
    const periodic = [...state.transportTasks.values()][0];
    assert.equal(periodic.periodic, true);
    assert.equal(api.cityStockOf('c1').money, 40);
    api.playerCities = () => [];
    api.cityOwnerOf = (cityId) => (cityId === 'c1' ? occupier : owner);
    api.factionRootUid = (uid) => uid;
    api.settleTransportTasks();
    assert.equal(state.transportTasks.has(periodic.id), true);
    assert.equal(periodic.status, 'running');
    periodic.finishAt = Date.now() - 1;
    api.settleTransportTasks();
    assert.equal(state.transportTasks.has(periodic.id), true);
    assert.equal(periodic.status, 'running');
    assert.equal(api.cityStockOf('c2').money, 40);
    assert.equal(api.cityStockOf('c1').money, 30);
    assert.deepEqual(periodic.held, [{ kind: 'money', amount: 10 }]);

    api.createTransportTask(owner, {
      sourceCityId: 'c1',
      targetCityId: 'c2',
      loads: [{ kind: 'money', amount: 10 }],
    });
    const created = [...state.transportTasks.values()].find((item) => item.id !== periodic.id);
    assert.equal(created, undefined);
  });
});
