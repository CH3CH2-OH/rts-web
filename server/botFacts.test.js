import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { dataDir } from './botTestEnv.js';
import { DATA_DIR } from './db/index.js';
import { collectBotFacts } from './features/bots.js';
import { botQueries } from './botScheme.js';
import { api, createRoomState, inRoom, rooms } from './runtime.js';

test('bot fact tests use a temp data dir', () => {
  assert.equal(path.resolve(DATA_DIR), path.resolve(dataDir));
});

test('visible facts keep this seat view and drop other seats secrets', () => {
  const room = { id: 'bot-facts-test', origin: '', state: createRoomState() };
  rooms.set(room.id, room);
  const previous = {
    marchStatePayload: api.marchStatePayload,
    visibleResourceFacts: api.visibleResourceFacts,
    visibleAmbushRows: api.visibleAmbushRows,
    relationsPayload: api.relationsPayload,
    vassalCostsFor: api.vassalCostsFor,
    relationProfile: api.relationProfile,
  };
  api.marchStatePayload = (uid) => {
    assert.equal(uid, -2);
    return {
      serverNow: 50,
      marches: [{ id: 'own', uid: -2, decoyTroops: 4, troops: 10 }],
      battles: [{ id: 'b1', attackerTroops: 8, defenderTroops: 6 }],
      bridges: [],
      fortresses: [],
      estates: [],
    };
  };
  api.visibleResourceFacts = () => ({
    day: 3,
    players: [
      { id: 'B2', resources: { money: 1, food: 2, troops: 3, honor: 4 } },
      { id: 'P9', resources: { money: 9, food: 9, troops: 9, honor: 9 } },
    ],
    self: { id: 'B2', decoys: 6, buildings: { pending: [{ id: 'wall' }] } },
  });
  api.visibleAmbushRows = (uid) => (uid === -2 ? [{ x: 1, y: 2 }] : [{ x: 9, y: 9 }]);
  api.relationsPayload = () => [{ lordUid: 1, vassalUid: -2 }];
  api.vassalCostsFor = (uid) => ({ uid, cabinetMax: 3 });
  api.relationProfile = (uid) => ({ id: `U${uid}`, name: `玩家${uid}` });
  try {
    inRoom(room, () => {
      room.state.players.set(-2, { uid: -2, id: 'B2', role: 'player', seat: 2, bot: true, name: '机器人1' });
      room.state.vassalRequests.set('R-1', {
        id: 'R-1', kind: 'invite', fromUid: 8, targetUid: -2, expiresAt: Date.now() + 60_000,
      });
      room.state.vassalRequests.set('R-2', {
        id: 'R-2', kind: 'apply', fromUid: 3, targetUid: 4, expiresAt: Date.now() + 60_000,
      });
      room.state.vassalOrders.set('VO-1', {
        id: 'VO-1', lordUid: 8, vassalUid: -2, status: 'pending', cityId: 'c1', cityName: '城', decideBy: Date.now() + 30_000, expiresAt: Date.now() + 30_000,
      });
      room.state.vassalOrders.set('VO-2', {
        id: 'VO-2', lordUid: 3, vassalUid: 4, status: 'pending', decideBy: Date.now() + 30_000, expiresAt: Date.now() + 30_000,
      });
      const facts = collectBotFacts(-2);
      assert.equal(facts.marches.length, 1);
      assert.equal(facts.marches[0].decoyTroops, 4);
      assert.equal(facts.resources.self.decoys, 6);
      assert.equal(facts.resources.players[1].decoys, undefined);
      assert.deepEqual(facts.ambushes, [{ x: 1, y: 2 }]);
      assert.deepEqual(facts.diplomacy.requests.map((row) => row.id), ['R-1']);
      assert.equal(facts.diplomacy.requests[0].role, 'incoming');
      assert.deepEqual(facts.diplomacy.orders.map((row) => row.id), ['VO-1']);
      assert.equal(facts.diplomacy.orders[0].sources, undefined);
      const stored = api.refreshMatchBotFacts();
      assert.equal(stored, 1);
      facts.marches.push({ id: 'later' });
      assert.equal(room.state.players.get(-2).botFacts.marches.length, 1);
      const patched = api.patchMatchBotFacts({
        serverNow: 80,
        marches: [{ id: 'own', troops: 7 }, { id: 'hidden', troops: 99 }],
        battles: [{ id: 'b1', attackerTroops: 1, defenderTroops: 2 }],
        players: [{ id: 'P9', troops: 5 }],
        cities: [],
      });
      assert.equal(patched, 1);
      const next = room.state.players.get(-2).botFacts;
      assert.equal(next.marches.length, 1);
      assert.equal(next.marches[0].troops, 7);
      assert.equal(next.battles[0].attackerTroops, 1);
      assert.equal(next.resources.players[1].resources.troops, 5);
      assert.equal(next.serverNow, 80);
    });
  } finally {
    rooms.delete(room.id);
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete api[key];
      else api[key] = value;
    }
  }
});

test('fact refresh remembers own battle intel before the daily think', () => {
  const room = { id: 'bot-facts-probe', origin: '', state: createRoomState() };
  rooms.set(room.id, room);
  const previous = {
    marchStatePayload: api.marchStatePayload,
    visibleResourceFacts: api.visibleResourceFacts,
    visibleAmbushRows: api.visibleAmbushRows,
    relationsPayload: api.relationsPayload,
    vassalCostsFor: api.vassalCostsFor,
    relationProfile: api.relationProfile,
    roomMap: api.roomMap,
  };
  api.roomMap = () => ({
    id: 'm1', width: 4, height: 4, grid: [],
    cities: [
      { id: 'c0', name: '主城', x: 1, y: 1, level: 1 },
      { id: 'c2', name: '邻城', x: 2, y: 1, level: 2 },
    ],
  });
  api.marchStatePayload = () => ({
    serverNow: 50,
    marches: [{ id: 'm1', uid: -2, isOwn: true, targetCityId: 'c2', status: 'fighting', troops: 3 }],
    battles: [{
      id: 'b1',
      cityId: 'c2',
      attacker: { id: 'B2', uid: -2 },
      attackerPlayers: [{ id: 'B2', uid: -2 }],
      defenderTroops: 293,
      defenderPlayers: [{ kinds: [{ unitType: 'infantry', troops: 293 }] }],
    }],
    bridges: [],
    fortresses: [],
    estates: [],
  });
  api.visibleResourceFacts = () => ({
    day: 3,
    players: [],
    self: {
      id: 'B2',
      factionRootId: 'B2',
      resources: { money: 200, food: 400, troops: 40, honor: 1 },
      cities: [{ id: 'c0', isMain: true, x: 1, y: 1, buildingCount: 0, resources: { money: 200, food: 400, troops: 40, infantry: 40, archer: 0, cavalry: 0 } }],
    },
  });
  api.visibleAmbushRows = () => [];
  api.relationsPayload = () => [];
  api.vassalCostsFor = () => null;
  api.relationProfile = (uid) => ({ id: `U${uid}`, name: `玩家${uid}` });
  try {
    inRoom(room, () => {
      room.state.phase = 'playing';
      room.state.players.set(-2, {
        uid: -2, id: 'B2', role: 'player', bot: true, name: '机器人1',
        botMind: {
          thoughtDay: 3,
          probes: { c2: { ownerId: '', lastSend: 3, failures: 0, known: false, out: true } },
        },
      });
      api.refreshMatchBotFacts();
      const probe = room.state.players.get(-2).botMind.probes.c2;
      assert.equal(probe.known, true);
      assert.equal(probe.troops, 293);
    });
  } finally {
    rooms.delete(room.id);
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete api[key];
      else api[key] = value;
    }
  }
});

test('fact collection adds victory, own skills, schemes, trades, and reliefs', () => {
  const room = { id: 'bot-facts-extra', origin: '', state: createRoomState() };
  rooms.set(room.id, room);
  room.state.roundStartedAt = 1_000;
  const previous = {
    cfg: api.cfg,
    roomMode: api.roomMode,
    roomModeName: api.roomModeName,
    victoryLabel: api.victoryLabel,
    marchStatePayload: api.marchStatePayload,
    visibleResourceFacts: api.visibleResourceFacts,
    visibleAmbushRows: api.visibleAmbushRows,
    relationsPayload: api.relationsPayload,
    vassalCostsFor: api.vassalCostsFor,
    relationProfile: api.relationProfile,
    schemeStatePayload: api.schemeStatePayload,
    lordSkillFacts: api.lordSkillFacts,
  };
  api.cfg = () => ({ victoryMode: 'honor', victoryHonor: 200, roundSeconds: 60 });
  api.roomMode = () => 'hegemony';
  api.roomModeName = () => '争霸模式';
  api.victoryLabel = () => '荣誉达标';
  api.marchStatePayload = () => ({ marches: [], battles: [], bridges: [], fortresses: [], estates: [], serverNow: 1 });
  api.visibleResourceFacts = () => ({ players: [], self: null });
  api.visibleAmbushRows = () => [];
  api.relationsPayload = () => [];
  api.vassalCostsFor = () => null;
  api.relationProfile = (uid) => ({ id: `U${uid}`, name: `玩家${uid}` });
  api.schemeStatePayload = (player) => {
    assert.equal(player.uid, -2);
    return { t: 'scheme-state', cooldowns: { office: { fire: { readyAt: 9 } } } };
  };
  api.lordSkillFacts = (uid) => {
    assert.equal(uid, -2);
    return [{ id: 3, name: '白衣渡江', readyAt: 50, ready: false }];
  };
  try {
    inRoom(room, () => {
      room.state.players.set(-2, { uid: -2, id: 'B2', role: 'player', bot: true });
      room.state.tradeOffers.set('T-1', {
        id: 'T-1', fromUid: 8, toUid: -2, give: { key: 'money', qty: 10 }, want: { key: 'food', qty: 4 }, expiresAt: Date.now() + 60_000,
      });
      room.state.tradeOffers.set('T-2', {
        id: 'T-2', fromUid: 3, toUid: 4, give: { key: 'money', qty: 1 }, want: { key: 'food', qty: 1 }, expiresAt: Date.now() + 60_000,
      });
      room.state.reliefOrders.set('R-1', {
        id: 'R-1', kind: 'relief', lordUid: 8, vassalUid: -2, status: 'pending', targetCityId: 'c1', cities: [{ id: 'c1', name: '城' }], rejectUntil: 0, dispatchBy: 0, timer: setTimeout(() => {}, 10_000),
      });
      const facts = collectBotFacts(-2);
      assert.equal(facts.victory.roomMode, 'hegemony');
      assert.equal(facts.victory.victoryMode, 'honor');
      assert.equal(facts.victory.victoryHonor, 200);
      assert.equal(facts.victory.endsAt, 61_000);
      assert.equal(facts.schemes.cooldowns.office.fire.readyAt, 9);
      assert.equal(facts.schemes.t, undefined);
      assert.equal(facts.skills[0].name, '白衣渡江');
      assert.deepEqual(facts.trades.map((row) => row.id), ['T-1']);
      assert.equal(facts.trades[0].role, 'incoming');
      assert.equal(facts.trades[0].give.qty, 10);
      assert.deepEqual(facts.reliefs.map((row) => row.id), ['R-1']);
      assert.equal(facts.reliefs[0].role, 'helper');
      assert.equal(facts.reliefs[0].timer, undefined);
      clearTimeout(room.state.reliefOrders.get('R-1').timer);
    });
  } finally {
    rooms.delete(room.id);
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete api[key];
      else api[key] = value;
    }
  }
});

test('fact collection keeps own transports and shipments into own cities', () => {
  const room = { id: 'bot-facts-transport', origin: '', state: createRoomState() };
  rooms.set(room.id, room);
  const previous = {
    marchStatePayload: api.marchStatePayload,
    visibleResourceFacts: api.visibleResourceFacts,
    visibleAmbushRows: api.visibleAmbushRows,
    relationsPayload: api.relationsPayload,
    vassalCostsFor: api.vassalCostsFor,
    ownedCityIdsOf: api.ownedCityIdsOf,
    cityOwnerOf: api.cityOwnerOf,
    tradeTasksFor: api.tradeTasksFor,
  };
  api.marchStatePayload = () => ({ marches: [], battles: [], bridges: [], fortresses: [], estates: [], serverNow: 1 });
  api.visibleResourceFacts = () => ({ players: [], self: null });
  api.visibleAmbushRows = () => [];
  api.relationsPayload = () => [];
  api.vassalCostsFor = () => null;
  api.ownedCityIdsOf = () => ['mine'];
  api.cityOwnerOf = (cityId) => (cityId === 'ally' ? { uid: 8, name: '盟友' } : null);
  api.tradeTasksFor = () => [];
  try {
    inRoom(room, () => {
      room.state.players.set(-2, { uid: -2, id: 'B2', role: 'player', bot: true });
      room.state.transportTasks.set('out', {
        id: 'out', uid: -2, sourceCityId: 'mine', sourceCityName: '云中城', targetCityId: 'ally', targetCityName: '凉州城',
        loads: [{ key: 'food', qty: 20 }], status: 'running', finishAt: 5000, periodic: false,
      });
      room.state.transportTasks.set('in', {
        id: 'in', uid: 8, sourceCityId: 'ally', sourceCityName: '凉州城', targetCityId: 'mine', targetCityName: '云中城',
        loads: [{ key: 'troops', qty: 30 }], status: 'running', finishAt: 8000, periodic: false,
      });
      room.state.transportTasks.set('other', {
        id: 'other', uid: 3, sourceCityId: 'a', targetCityId: 'b', loads: [{ key: 'money', qty: 1 }], status: 'running', periodic: false,
      });
      room.state.transportTasks.set('done', {
        id: 'done', uid: -2, sourceCityId: 'mine', targetCityId: 'ally', loads: [], status: 'done', periodic: false,
      });
      const facts = collectBotFacts(-2);
      assert.deepEqual(facts.transports.tasks.map((row) => row.id), ['out']);
      assert.equal(facts.transports.tasks[0].targetCityName, '凉州城');
      assert.equal(facts.transports.tasks[0].loads[0].qty, 20);
      assert.deepEqual(facts.transports.incoming.map((row) => row.id), ['in']);
      assert.equal(facts.transports.incoming[0].ownerName, '盟友');
      assert.equal(facts.transports.incoming[0].loads[0].key, 'troops');
    });
  } finally {
    rooms.delete(room.id);
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete api[key];
      else api[key] = value;
    }
  }
});

test('fact collection adds room rules and this bot seize offers', () => {
  const room = { id: 'bot-facts-rules', origin: '', state: createRoomState() };
  rooms.set(room.id, room);
  const previous = {
    cfg: api.cfg,
    roomBuildings: api.roomBuildings,
    marchStatePayload: api.marchStatePayload,
    visibleResourceFacts: api.visibleResourceFacts,
    visibleAmbushRows: api.visibleAmbushRows,
    relationsPayload: api.relationsPayload,
    vassalCostsFor: api.vassalCostsFor,
    relationProfile: api.relationProfile,
    seizeGarrisonRows: api.seizeGarrisonRows,
  };
  api.cfg = () => ({
    victoryMode: 'honor',
    troopFoodPerDay: 80,
    recruitPrice: 200,
    recruitPayKind: 'money',
    buildingLimit: 8,
    maxConcurrentBuilds: 3,
    minDailyFood: 100,
    minDailyMoney: 100,
    battleDamageLevels: [{ times: 3, multiplier: 2 }, { times: 5, multiplier: 3 }],
  });
  api.roomBuildings = () => ([
    { id: 'field', costMoney: 200, costFood: 0, costTroops: 1, enabled: true, maxCount: 4, produce: 'food', output: 40 },
    { id: 'market', costMoney: 50, costFood: 10, costTroops: 0, enabled: true, maxCount: 2, produce: 'money', output: 30 },
  ]);
  api.marchStatePayload = () => ({ marches: [], battles: [], bridges: [], fortresses: [], estates: [], serverNow: 1 });
  api.visibleResourceFacts = () => ({ players: [], self: null, day: 2 });
  api.visibleAmbushRows = () => [];
  api.relationsPayload = () => [];
  api.vassalCostsFor = () => null;
  api.relationProfile = (uid) => ({ id: `U${uid}`, name: `玩家${uid}` });
  api.seizeGarrisonRows = (offer) => [{ marchId: 'M1', troops: 12 }];
  try {
    inRoom(room, () => {
      room.state.players.set(-2, { uid: -2, id: 'B2', role: 'player', bot: true });
      room.state.vassalOffers.set('V-1', {
        id: 'V-1', attackerUid: -2, cityId: 'c9', expiresAt: Date.now() + 30_000,
        canVassal: false, neutral: true, resolved: false,
      });
      room.state.vassalOffers.set('V-2', {
        id: 'V-2', attackerUid: 8, cityId: 'c8', expiresAt: Date.now() + 30_000,
        canVassal: false, neutral: true, resolved: false,
      });
      const facts = collectBotFacts(-2);
      assert.equal(facts.rules.troopFoodPerDay, 80);
      assert.equal(facts.rules.recruitPrice, 200);
      assert.equal(facts.rules.buildings[0].id, 'field');
      assert.equal(facts.rules.buildings[0].maxCount, 4);
      assert.equal(facts.rules.minDailyFood, 100);
      assert.equal(facts.rules.minDailyMoney, 100);
      assert.equal(facts.rules.buildings[0].produce, 'food');
      assert.equal(facts.rules.buildings[0].output, 40);
      assert.equal(facts.rules.buildings[1].produce, 'money');
      assert.equal(facts.rules.buildings[1].output, 30);
      assert.deepEqual(facts.rules.battleDamageLevels, [
        { times: 3, multiplier: 2 },
        { times: 5, multiplier: 3 },
      ]);
      assert.deepEqual(facts.seizeOffers.map((row) => row.offerId), ['V-1']);
      assert.equal(facts.seizeOffers[0].marches[0].troops, 12);
    });
  } finally {
    rooms.delete(room.id);
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete api[key];
      else api[key] = value;
    }
  }
});

test('main city seize offer facts keep public break fields and drop hidden stock', () => {
  const room = { id: 'bot-facts-break', origin: '', state: createRoomState() };
  rooms.set(room.id, room);
  const previous = {
    cfg: api.cfg,
    marchStatePayload: api.marchStatePayload,
    visibleResourceFacts: api.visibleResourceFacts,
    visibleAmbushRows: api.visibleAmbushRows,
    relationsPayload: api.relationsPayload,
    vassalCostsFor: api.vassalCostsFor,
    relationProfile: api.relationProfile,
    seizeGarrisonRows: api.seizeGarrisonRows,
    lootNpcsAt: api.lootNpcsAt,
    publicLootNpcs: api.publicLootNpcs,
    raidHonorCost: api.raidHonorCost,
    clampVassalTax: api.clampVassalTax,
    captiveCountOf: api.captiveCountOf,
    captiveMax: api.captiveMax,
  };
  api.cfg = () => ({ victoryMode: 'honor', troopFoodPerDay: 1, recruitPrice: 1, recruitPayKind: 'money', buildingLimit: 8, maxConcurrentBuilds: 3 });
  api.marchStatePayload = () => ({ marches: [], battles: [], bridges: [], fortresses: [], estates: [], serverNow: 1 });
  api.visibleResourceFacts = () => ({
    day: 2,
    players: [{ id: 'P9', cities: [{ id: 'c9', resources: { money: 800, food: 800, troops: 30 } }] }],
    self: { id: 'B2', resources: { money: 200, food: 200, troops: 10, honor: 20 }, cities: [{ id: 'c0', isMain: true }] },
  });
  api.visibleAmbushRows = () => [];
  api.relationsPayload = () => [];
  api.vassalCostsFor = () => null;
  api.relationProfile = (uid) => ({ id: uid === 9 ? 'P9' : `U${uid}`, name: uid === 9 ? '守方' : `玩家${uid}` });
  api.seizeGarrisonRows = () => [];
  api.lootNpcsAt = () => [{ id: 'n1', name: '甲' }];
  api.publicLootNpcs = (rows) => rows;
  api.raidHonorCost = () => 10;
  api.clampVassalTax = (value) => value;
  api.captiveCountOf = () => 1;
  api.captiveMax = () => 12;
  try {
    inRoom(room, () => {
      room.state.players.set(-2, { uid: -2, id: 'B2', role: 'player', bot: true });
      room.state.vassalOffers.set('V-9', {
        id: 'V-9', attackerUid: -2, defenderUid: 9, defenderId: 'P9', defenderName: '守方',
        cityId: 'c9', cityName: '辽宁', expiresAt: Date.now() + 30_000,
        canVassal: true, neutral: false, resolved: false,
      });
      const facts = collectBotFacts(-2);
      const offer = facts.seizeOffers[0];
      assert.equal(offer.canVassal, true);
      assert.equal(offer.defenderId, 'P9');
      assert.equal(offer.cityName, '辽宁');
      assert.equal(offer.raidHonorCost, 10);
      assert.equal(offer.npcs[0].id, 'n1');
      assert.equal(offer.money, undefined);
      assert.equal(offer.food, undefined);
      assert.equal(facts.captives.count, 1);
      assert.equal(facts.captives.max, 12);
    });
  } finally {
    rooms.delete(room.id);
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete api[key];
      else api[key] = value;
    }
  }
});

test('people facts keep own family and city offices and drop other seats', () => {
  const room = { id: 'bot-people-facts', origin: '', state: createRoomState() };
  rooms.set(room.id, room);
  try {
    inRoom(room, () => {
      room.state.npcCards = [
        { id: 'n1', name: '甲' },
        { id: 'n2', name: '乙' },
      ];
      room.state.npcOwned = new Map([[-2, ['n1']], [9, ['n2']]]);
      room.state.npcOffices = new Map([['n1', { cityId: 'c0', office: 'taishou' }]]);
      room.state.npcPosts = new Map([['n1', 'c0']]);
      const facts = collectBotFacts(-2);
      assert.equal(facts.people.family.some((row) => row.id === 'n1' && row.name === '甲'), true);
      assert.equal(facts.people.family.some((row) => row.id === 'n2'), false);
      assert.equal(facts.people.offices.some((row) => row.cityId === 'c0' && row.office === 'taishou' && row.cardId === 'n1'), true);
    });
  } finally {
    rooms.delete(room.id);
  }
});

test('queries omit hidden neighbor troops even when facts still carry them', () => {
  const facts = {
    resources: {
      day: 2,
      self: {
        id: 'B1',
        factionRootId: 'B1',
        resources: { money: 200, food: 200, troops: 40, honor: 1 },
        cities: [{
          id: 'c0', isMain: true, x: 1, y: 1, buildingCount: 0,
          resources: { money: 200, food: 200, troops: 40, infantry: 40, archer: 0, cavalry: 0 },
        }],
      },
      players: [{
        id: 'P2',
        factionRootId: 'P2',
        resources: { honor: 3 },
        cities: [{ id: 'c1', resources: { money: 9, food: 9, troops: 50, infantry: 50, archer: 0, cavalry: 0 } }],
      }],
      neutralCities: [{ cityId: 'c2', troops: 300, infantry: 300, archer: 0, cavalry: 0 }],
    },
    marches: [],
  };
  const map = {
    cities: [
      { id: 'c0', x: 1, y: 1, level: 1, ownerId: 'B1', factionRootId: 'B1', attackable: false, neighborIds: ['c1', 'c2'] },
      { id: 'c1', x: 2, y: 1, level: 1, ownerId: 'P2', factionRootId: 'P2', attackable: true, neighborIds: ['c0'] },
      { id: 'c2', x: 1, y: 2, level: 2, ownerId: '', factionRootId: '', attackable: true, neighborIds: ['c0'] },
    ],
  };
  const query = botQueries(facts, map, 'B1', { probes: {} });
  for (const row of query.neighbors) {
    assert.equal(row.troops, undefined);
    assert.equal(row.infantry, undefined);
    assert.equal(row.archer, undefined);
    assert.equal(row.cavalry, undefined);
  }
});

test('faction facts name the lord and the lord main city without copying hidden stock', () => {
  const room = { id: 'bot-faction-facts', origin: '', state: createRoomState() };
  rooms.set(room.id, room);
  const previous = {
    visibleResourceFacts: api.visibleResourceFacts,
    relationsPayload: api.relationsPayload,
    marchStatePayload: api.marchStatePayload,
  };
  api.marchStatePayload = () => ({ marches: [], battles: [], bridges: [], fortresses: [], estates: [], serverNow: 1 });
  api.visibleResourceFacts = () => ({
    day: 2,
    players: [
      { id: 'B2', cities: [{ id: 'c0', isMain: true }] },
      { id: 'P9', cities: [{ id: 'c9', isMain: true }] },
    ],
    self: { id: 'B2', cities: [{ id: 'c0', isMain: true }] },
  });
  api.relationsPayload = () => ([{
    lordId: 'P9', lordUid: 9, vassalId: 'B2', vassalUid: -2,
    money: 777, food: 666, troops: 555, cabinet: false,
  }]);
  try {
    inRoom(room, () => {
      room.state.players.set(-2, { uid: -2, id: 'B2', role: 'player', bot: true });
      const facts = collectBotFacts(-2);
      assert.equal(facts.faction.isLord, false);
      assert.equal(facts.faction.lordId, 'P9');
      assert.equal(facts.faction.lordMainCityId, 'c9');
      assert.equal(Object.prototype.hasOwnProperty.call(facts.faction, 'money'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(facts.faction, 'food'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(facts.faction, 'troops'), false);
    });
  } finally {
    rooms.delete(room.id);
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete api[key];
      else api[key] = value;
    }
  }
});

test('faction facts expose cabinet seats without copying hidden stock', () => {
  const room = { id: 'bot-cabinet-facts', origin: '', state: createRoomState() };
  rooms.set(room.id, room);
  const previous = {
    visibleResourceFacts: api.visibleResourceFacts,
    relationsPayload: api.relationsPayload,
    vassalCostsFor: api.vassalCostsFor,
    marchStatePayload: api.marchStatePayload,
  };
  api.marchStatePayload = () => ({ marches: [], battles: [], bridges: [], fortresses: [], estates: [], serverNow: 1 });
  api.visibleResourceFacts = () => ({
    day: 2,
    players: [
      { id: 'B1', cities: [{ id: 'c0', isMain: true }] },
      { id: 'B2', cities: [{ id: 'c2', isMain: true }] },
    ],
    self: { id: 'B1', cities: [{ id: 'c0', isMain: true }] },
  });
  api.vassalCostsFor = () => ({ cabinetMax: 3 });
  api.relationsPayload = () => ([{
    lordId: 'B1', lordUid: -1, vassalId: 'B2', vassalUid: -2,
    money: 777, food: 666, troops: 555, cabinet: false,
  }]);
  try {
    inRoom(room, () => {
      room.state.players.set(-1, { uid: -1, id: 'B1', role: 'player', bot: true });
      const facts = collectBotFacts(-1);
      assert.equal(facts.faction.hasFollowers, true);
      assert.equal(facts.faction.anyRelation, true);
      assert.equal(facts.faction.cabinetOpen, true);
      assert.equal(facts.faction.promoteVassalId, 'B2');
      assert.equal(Object.prototype.hasOwnProperty.call(facts.faction, 'money'), false);
    });
  } finally {
    rooms.delete(room.id);
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete api[key];
      else api[key] = value;
    }
  }
});
