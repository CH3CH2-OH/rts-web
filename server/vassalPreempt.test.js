import test from 'node:test';
import assert from 'node:assert/strict';
import { api, createRoomState, gate, roomContext } from './runtime.js';
import { wsHandlers } from './features/factions.js';

function wsOf(log, uid) {
  return {
    readyState: 1,
    send(raw) {
      log.push({ uid, msg: JSON.parse(raw) });
    },
  };
}

function withRoom(run) {
  const state = createRoomState();
  state.phase = 'lobby';
  gate.fallbackState = state;
  const profiles = new Map();
  const log = [];
  api.roundProfileOf = (uid) => profiles.get(Number(uid)) || null;
  api.vassalMainCityId = (profile) => profile && profile.mainCityId;
  api.cityOwnerOf = () => null;
  api.releaseSeizeHold = () => {};
  api.armOccupationShield = () => 0;
  api.occupationShieldDays = () => 1;
  api.sendTo = (_list, msg) => { log.push({ uid: 0, msg }); };
  api.roundPlayerList = () => [];
  api.broadcastResources = () => {};
  api.broadcastNpcState = () => {};
  api.saveRoundSnapshotNow = () => {};
  api.roomMode = () => 'hegemony';
  api.ensureRoundResources = () => ({ money: 0, food: 0, troops: 0 });
  api.dailyProductionOf = () => ({ money: 0, food: 0, troops: 0 });
  api.vassalTaxOf = (info) => ({ money: info.taxMoneyRate, food: info.taxFoodRate });
  api.tributeRatesOf = () => ({ money: 30, food: 30 });
  api.playerCity = (profile) => (profile ? { id: profile.mainCityId, name: profile.cityName } : null);
  api.canonicalColor = () => null;
  api.cfg = () => ({
    rebelPriceMax: 0,
    cabinetRebelPriceMax: 0,
    cabinetMax: 3,
    raidPercent: 40,
    raidMoneyPercent: 40,
    raidFoodPercent: 40,
    raidDemolishBuildings: false,
    raidHonorCost: 10,
  });
  api.vassalCostOf = () => ({ money: 0, food: 0, troops: 0, premium: 0, honor: 0 });
  api.vassalTaxRanges = () => ({ money: { min: 0, max: 30 }, food: { min: 0, max: 30 } });
  api.vassalTaxText = (rates) => `钱 ${rates.money}%、粮 ${rates.food}%`;
  api.publicLootNpcs = () => [];
  api.lootNpcsAt = () => [];
  api.raidLootPercent = () => 40;
  api.raidMoneyPercent = () => 40;
  api.raidFoodPercent = () => 40;
  api.raidDemolishBuildings = () => false;
  api.raidHonorCost = () => 10;
  api.mainCityIdOf = (uid) => (profiles.get(Number(uid)) || {}).mainCityId || '';
  api.mapCities = () => [];
  api.seizeGarrisonAvailable = () => 0;
  api.seizeGarrisonRows = () => [];
  return roomContext.run(state, () => {
    try {
      return run(state, profiles, log);
    } finally {
      for (const offer of state.vassalOffers.values()) {
        if (offer && offer.timer) clearTimeout(offer.timer);
        if (offer && offer.garrisonTimer) clearTimeout(offer.garrisonTimer);
      }
    }
  });
}

function person(uid, id, name, mainCityId, cityName) {
  return { uid, id, name, mainCityId, cityName, color: '#c45c26', avatar: '' };
}

test('主城附庸提示弹出前，先把攻方未处置的主城收成附庸', () => {
  withRoom((state, profiles, log) => {
    const a = person(1, 'A', '甲', 'a-main', '甲城');
    const b = person(2, 'B', '乙', 'b-main', '乙城');
    const c = person(3, 'C', '丙', 'c-main', '丙城');
    for (const row of [a, b, c]) profiles.set(row.uid, row);
    state.players.set(1, { ...a, ws: wsOf(log, 1) });
    state.players.set(2, { ...b, ws: wsOf(log, 2) });
    state.players.set(3, { ...c, ws: wsOf(log, 3) });
    state.vassalOffers.set('V-old', {
      id: 'V-old',
      canVassal: true,
      attackerUid: 1,
      defenderUid: 2,
      cityId: 'b-main',
      cityName: '乙城',
      attackerName: '甲',
      defenderName: '乙',
      expiresAt: Date.now() + 60000,
    });
    state.vassalOffers.set('V-sub', {
      id: 'V-sub',
      canVassal: false,
      attackerUid: 1,
      defenderUid: 2,
      cityId: 'b-sub',
      cityName: '乙副',
      expiresAt: Date.now() + 60000,
    });
    api.openVassalOffer({
      cityId: 'a-main',
      cityName: '甲城',
      defender: { uid: 1, id: 'A', name: '甲' },
    }, 3);
    assert.equal(state.vassalInfo.get(2).lordUid, 1);
    assert.equal(state.vassalOffers.has('V-old'), false);
    assert.equal(state.vassalOffers.has('V-sub'), true);
    const closedAt = log.findIndex((row) => row.uid === 2 && row.msg.t === 'vassal-offer-close');
    const promptAt = log.findIndex((row) => row.uid === 3 && row.msg.t === 'vassal-offer');
    assert.ok(closedAt >= 0 && promptAt > closedAt);
    assert.match(log.find((row) => row.uid === 0 && row.msg.t === 'sys').msg.text, /主城被攻破，尚未选择/);
  });
});

test('攻方已有领主时，未处置的守方归到最上层领主', () => {
  withRoom((state, profiles, log) => {
    const lord = person(9, 'L', '宗', 'l-main', '宗城');
    const a = person(1, 'A', '甲', 'a-main', '甲城');
    const b = person(2, 'B', '乙', 'b-main', '乙城');
    const c = person(3, 'C', '丙', 'c-main', '丙城');
    for (const row of [lord, a, b, c]) profiles.set(row.uid, row);
    state.players.set(1, { ...a, ws: wsOf(log, 1) });
    state.players.set(2, { ...b, ws: wsOf(log, 2) });
    state.players.set(3, { ...c, ws: wsOf(log, 3) });
    state.vassalInfo.set(1, { lordUid: 9, taxMoneyRate: 10, taxFoodRate: 10, record: {} });
    state.vassals.set(9, new Set([1]));
    state.vassalOffers.set('V-old', {
      id: 'V-old',
      canVassal: true,
      attackerUid: 1,
      defenderUid: 2,
      cityId: 'b-main',
      cityName: '乙城',
      expiresAt: Date.now() + 60000,
    });
    api.openVassalOffer({
      cityId: 'a-main',
      cityName: '甲城',
      defender: { uid: 1, id: 'A', name: '甲' },
    }, 3);
    assert.equal(state.vassalInfo.get(2).lordUid, 9);
  });
});

test('领主解散内阁后，内阁成员不再是内阁也不再是附庸', () => {
  withRoom((state, profiles, log) => {
    state.phase = 'playing';
    api.roomMode = () => 'custom';
    const lord = person(1, 'A', '甲', 'a-main', '甲城');
    const cabinet = person(2, 'B', '乙', 'b-main', '乙城');
    const vassal = person(3, 'C', '丙', 'c-main', '丙城');
    for (const row of [lord, cabinet, vassal]) profiles.set(row.uid, row);
    state.roundPlayers.add(1);
    state.players.set(1, { ...lord, ws: wsOf(log, 1) });
    state.players.set(2, { ...cabinet, ws: wsOf(log, 2) });
    state.players.set(3, { ...vassal, ws: wsOf(log, 3) });
    state.vassalInfo.set(2, { lordUid: 1, cabinet: true, taxMoneyRate: 0, taxFoodRate: 0, record: {} });
    state.vassalInfo.set(3, { lordUid: 1, cabinet: false, taxMoneyRate: 20, taxFoodRate: 20, record: {} });
    state.vassals.set(1, new Set([2, 3]));
    wsHandlers['vassal-cabinet-clear'](state.players.get(1), {});
    assert.equal(state.vassalInfo.has(2), false);
    assert.equal(state.vassals.get(1).has(2), false);
    assert.equal(state.vassalInfo.get(3).cabinet, false);
    assert.equal(state.vassals.get(1).has(3), true);
    assert.ok(log.some((row) => row.uid === 2 && row.msg.t === 'toast' && row.msg.text.includes('解散了内阁')));
    assert.match(log.find((row) => row.uid === 0 && row.msg.t === 'sys').msg.text, /解散内阁/);
  });
});

test('打下副城时不提前收附庸', () => {
  withRoom((state, profiles) => {
    const a = person(1, 'A', '甲', 'a-main', '甲城');
    const b = person(2, 'B', '乙', 'b-main', '乙城');
    const c = person(3, 'C', '丙', 'c-main', '丙城');
    for (const row of [a, b, c]) profiles.set(row.uid, row);
    state.players.set(1, { ...a, ws: { readyState: 1, send() {} } });
    state.players.set(3, { ...c, ws: { readyState: 1, send() {} } });
    state.vassalOffers.set('V-old', {
      id: 'V-old',
      canVassal: true,
      attackerUid: 1,
      defenderUid: 2,
      cityId: 'b-main',
      cityName: '乙城',
      expiresAt: Date.now() + 60000,
    });
    api.openVassalOffer({
      cityId: 'a-sub',
      cityName: '甲副',
      defender: { uid: 1, id: 'A', name: '甲' },
    }, 3);
    assert.equal(state.vassalInfo.has(2), false);
    assert.equal(state.vassalOffers.has('V-old'), true);
  });
});

test('a bot without a connection can still receive a cabinet invite', () => {
  withRoom((state, profiles, log) => {
    const a = person(-1, 'B1', '机器人1', 'a-main', '甲城');
    const b = person(-2, 'B2', '机器人2', 'b-main', '乙城');
    profiles.set(a.uid, a);
    profiles.set(b.uid, b);
    state.phase = 'playing';
    state.roundPlayers = new Set([-1, -2]);
    state.players.set(-1, { ...a, role: 'player', bot: true, ws: null });
    state.players.set(-2, { ...b, role: 'player', bot: true, ws: null });
    api.roundParticipantList = () => [a, b];
    wsHandlers['vassal-request'](state.players.get(-1), { to: 'B2', kind: 'invite' });
    assert.equal(state.vassalRequests.size, 1);
    const request = [...state.vassalRequests.values()][0];
    assert.equal(request.fromUid, -1);
    assert.equal(request.targetUid, -2);
    assert.equal(log.some((row) => row.msg && /不在线/.test(String(row.msg.text || ''))), false);
  });
});

test('a bot lord without a connection can still receive a cabinet apply', () => {
  withRoom((state, profiles, log) => {
    const a = person(-1, 'B1', '机器人1', 'a-main', '甲城');
    const b = person(-2, 'B2', '机器人2', 'b-main', '乙城');
    profiles.set(a.uid, a);
    profiles.set(b.uid, b);
    state.phase = 'playing';
    state.roundPlayers = new Set([-1, -2]);
    state.players.set(-1, { ...a, role: 'player', bot: true, ws: null });
    state.players.set(-2, { ...b, role: 'player', bot: true, ws: null });
    state.vassalInfo.set(-2, { lordUid: -1, cabinet: false, taxMoneyRate: 0, taxFoodRate: 0 });
    api.roundParticipantList = () => [a, b];
    wsHandlers['vassal-cabinet-apply'](state.players.get(-2), {});
    assert.equal((state.cabinetApplyRequests && state.cabinetApplyRequests.size) || 0, 1);
    assert.equal(log.some((row) => row.msg && /不在线/.test(String(row.msg.text || ''))), false);
  });
});
