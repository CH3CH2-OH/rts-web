import assert from 'node:assert/strict';
import test from 'node:test';
import { collectBotFacts } from './features/bots.js';
import { api, createRoomState, inRoom, rooms } from './runtime.js';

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
  });
  api.roomBuildings = () => ([
    { id: 'field', costMoney: 200, costFood: 0, costTroops: 1, enabled: true, maxCount: 4 },
    { id: 'market', costMoney: 50, costFood: 10, costTroops: 0, enabled: true, maxCount: 2 },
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
