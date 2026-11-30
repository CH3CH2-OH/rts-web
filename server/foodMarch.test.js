import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { api, createRoomState, gate } from './runtime.js';

let loaded = null;
function loadFeatures() {
  if (!loaded) {
    loaded = Promise.all([
      import('./features/marches.js'),
      import('./features/resources.js'),
    ]);
  }
  return loaded;
}

function installRoom() {
  const previous = gate.fallbackState;
  const room = createRoomState();
  gate.fallbackState = room;
  const sent = [];
  const player = {
    uid: 57,
    id: 'P-057',
    name: '123',
    ws: {
      readyState: 1,
      send(data) { sent.push(JSON.parse(data)); },
    },
  };
  room.phase = 'playing';
  room.day = 10;
  room.players.set(player.uid, player);
  room.roundPlayers.add(player.uid);
  room.cityOwners.set('long', player.uid);
  const saved = {
    cfg: api.cfg,
    roundPlayerList: api.roundPlayerList,
    ownedCityIdsOf: api.ownedCityIdsOf,
    designatedMainCityId: api.designatedMainCityId,
    mapCities: api.mapCities,
    playerCity: api.playerCity,
    roomMap: api.roomMap,
    cityIndexAt: api.cityIndexAt,
    buildingsOf: api.buildingsOf,
    buildingsOfCity: api.buildingsOfCity,
    roomBuildings: api.roomBuildings,
    npcUpkeepFactor: api.npcUpkeepFactor,
    npcOutputFactor: api.npcOutputFactor,
    traitPointPercent: api.traitPointPercent,
    settleSchemeBlockDaily: api.settleSchemeBlockDaily,
    collectDailyTribute: api.collectDailyTribute,
    settleFamilyProgress: api.settleFamilyProgress,
    saveRoundSnapshotNow: api.saveRoundSnapshotNow,
    checkHonorVictory: api.checkHonorVictory,
    cityShieldPayload: api.cityShieldPayload,
    neutralCitiesPayload: api.neutralCitiesPayload,
    effectiveFactionBadgeOf: api.effectiveFactionBadgeOf,
    pendingBuildingsOf: api.pendingBuildingsOf,
    factionRootNameOf: api.factionRootNameOf,
    factionRootUid: api.factionRootUid,
    premiumOfUid: api.premiumOfUid,
    playerTraitsOf: api.playerTraitsOf,
    publicCityDefense: api.publicCityDefense,
    buildingCountOf: api.buildingCountOf,
    capitalMovePublic: api.capitalMovePublic,
    recruitCooldownUntilDayOf: api.recruitCooldownUntilDayOf,
    recruitJobPublic: api.recruitJobPublic,
    transportCooldownUntilMsOf: api.transportCooldownUntilMsOf,
    postedCardsAt: api.postedCardsAt,
    sendTo: api.sendTo,
    cityDefenseState: api.cityDefenseState,
    writeCityDefense: api.writeCityDefense,
  };
  api.cfg = () => ({
    troopFoodPerDay: 1,
    daySeconds: 5,
    minDailyMoney: 0,
    minDailyFood: 0,
    cityDecayPercent: 0,
    tradeKinds: {},
  });
  api.roundPlayerList = () => [player];
  api.ownedCityIdsOf = () => ['long'];
  api.designatedMainCityId = () => '';
  api.mapCities = () => [{ id: 'long', name: '龙城', x: 8, y: 10, color: '#e8b45a', level: 1 }];
  api.playerCity = () => ({ id: 'long', name: '龙城' });
  api.roomMap = () => ({ cities: [{ id: 'long', x: 8, y: 10 }] });
  api.cityIndexAt = () => 0;
  api.buildingsOf = () => [];
  api.buildingsOfCity = () => [];
  api.roomBuildings = () => [];
  api.npcUpkeepFactor = () => 1;
  api.npcOutputFactor = () => 1;
  api.traitPointPercent = () => 0;
  api.settleSchemeBlockDaily = () => null;
  api.collectDailyTribute = () => {};
  api.settleFamilyProgress = () => false;
  api.saveRoundSnapshotNow = () => {};
  api.checkHonorVictory = () => {};
  api.cityShieldPayload = () => [];
  api.neutralCitiesPayload = () => [];
  api.effectiveFactionBadgeOf = () => ({ glyph: '', color: '', key: '' });
  api.pendingBuildingsOf = () => [];
  api.factionRootNameOf = () => '';
  api.factionRootUid = () => player.uid;
  api.premiumOfUid = () => 0;
  api.playerTraitsOf = () => ({});
  api.publicCityDefense = () => null;
  api.buildingCountOf = () => 0;
  api.capitalMovePublic = () => null;
  api.recruitCooldownUntilDayOf = () => 0;
  api.recruitJobPublic = () => null;
  api.transportCooldownUntilMsOf = () => 0;
  api.postedCardsAt = () => [];
  api.sendTo = () => {};
  api.cityDefenseState = () => ({ level: 0, hp: 0 });
  api.writeCityDefense = () => {};
  return {
    room,
    player,
    sent,
    restore() {
      gate.fallbackState = previous;
      Object.assign(api, saved);
    },
  };
}

function addMarch(room, troops) {
  const march = {
    id: 'M-1',
    uid: 57,
    playerId: 'P-057',
    playerName: '123',
    role: 'attack',
    status: 'marching',
    troops,
    initialTroops: troops,
    home: { x: 8, y: 10 },
    from: { x: 8, y: 10 },
    target: { x: 12, y: 17 },
    path: [{ x: 8, y: 10 }, { x: 12, y: 17 }],
    targetCityId: 'jiange',
    targetCityName: '剑阁城',
  };
  room.marches.set(march.id, march);
  return march;
}

describe('粮耗裁兵', { concurrency: 1 }, () => {
test('粮不够时行军部队减员，减到 0 后移除并广播', async () => {
  await loadFeatures();
  const partial = installRoom();
  try {
    partial.room.cityResources.set('long', { money: 0, food: 12, troops: 10 });
    const march = addMarch(partial.room, 8);
    api.advanceDay();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(march.troops, 5);
    assert.equal(partial.room.marches.has('M-1'), true);
    assert.equal(partial.room.cityResources.get('long').troops, 7);
    const state = partial.sent.filter((msg) => msg.t === 'march-state');
    assert.equal(state.length, 1);
    assert.equal(state[0].marches.find((row) => row.id === 'M-1').troops, 5);
  } finally {
    partial.restore();
  }

  const wiped = installRoom();
  try {
    wiped.room.cityResources.set('long', { money: 0, food: 0, troops: 195 });
    addMarch(wiped.room, 40);
    api.advanceDay();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(wiped.room.marches.has('M-1'), false);
    assert.equal(wiped.room.cityResources.get('long').troops, 0);
    const state = wiped.sent.filter((msg) => msg.t === 'march-state');
    assert.equal(state.length, 1);
    assert.equal(state[0].marches.some((row) => row.id === 'M-1'), false);
  } finally {
    wiped.restore();
  }
});

test('交战中的部队被粮耗裁到 0 时立刻删除并结束少兵的一方', async () => {
  await loadFeatures();
  const ctx = installRoom();
  try {
    ctx.room.cityResources.set('long', { money: 0, food: 0, troops: 0 });
    const march = addMarch(ctx.room, 10);
    march.status = 'fighting';
    march.battleId = 'B-1';
    ctx.room.battles.set('B-1', {
      id: 'B-1',
      cityId: 'jiange',
      cityName: '剑阁城',
      field: false,
      target: { x: 12, y: 17 },
      attacker: { uid: 57, id: 'P-057', name: '123' },
      defender: { uid: 56, id: 'P-056', name: '789' },
      attackerMarchId: 'M-1',
      defenderMarchId: '',
      attackerSupportMarchIds: [],
      supportMarchIds: [],
      attackerArmies: [{ marchId: 'M-1', initial: 10 }],
      defenderArmies: [{ marchId: '', garrison: true, initial: 20 }],
      attackerCursor: 0,
      defenderCursor: 0,
      initialAttacker: 10,
      initialDefender: 20,
      attackerTroops: 10,
      defenderTroops: 20,
      startedAt: Date.now(),
      lossIntervalMs: 1000,
    });
    api.advanceDay();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(ctx.room.marches.has('M-1'), false);
    assert.equal(ctx.room.battles.has('B-1'), false);
  } finally {
    ctx.restore();
  }
});

test('粮够供给时不改行军兵力，也不广播行军状态', async () => {
  await loadFeatures();
  const ctx = installRoom();
  try {
    ctx.room.cityResources.set('long', { money: 0, food: 100, troops: 10 });
    const march = addMarch(ctx.room, 8);
    api.advanceDay();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(march.troops, 8);
    assert.equal(ctx.room.marches.has('M-1'), true);
    assert.equal(ctx.sent.some((msg) => msg.t === 'march-state'), false);
  } finally {
    ctx.restore();
  }
});
});
