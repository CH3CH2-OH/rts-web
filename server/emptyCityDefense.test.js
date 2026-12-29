import test from 'node:test';
import assert from 'node:assert/strict';
import { api, createRoomState, gate, roomContext } from './runtime.js';
import './features/resources.js';
import './features/marches.js';
import './features/cities.js';

const map = {
  width: 5,
  height: 1,
  cities: [
    { id: 'home', name: '主城', x: 0, y: 0 },
    { id: 'empty', name: '空城', x: 2, y: 0 },
    { id: 'ally', name: '援城', x: 4, y: 0 },
  ],
  grid: ['0000010202'],
};

function withRoom(run) {
  const state = createRoomState();
  state.phase = 'playing';
  gate.fallbackState = state;
  const offers = [];
  const defender = { uid: 2, id: 'p2', name: '守方' };
  const attacker = { uid: 1, id: 'p1', name: '攻方' };
  state.players.set(1, attacker);
  state.players.set(2, defender);
  state.roundPlayers.add(1);
  state.roundPlayers.add(2);
  state.cityOwners.set('home', 1);
  state.cityOwners.set('empty', 2);
  state.cityOwners.set('ally', 2);
  state.cityResources.set('empty', { money: 0, food: 0, infantry: 0, archer: 0, cavalry: 0, troops: 0 });
  state.cityResources.set('ally', { money: 0, food: 0, infantry: 8, archer: 0, cavalry: 0, troops: 8 });
  state.cityDefense.set('empty', { level: 1, hp: 5 });
  api.roomMap = () => map;
  api.tileCodeAt = (row, x) => String(row || '').slice(x * 2, x * 2 + 2);
  api.tileIndexOfCode = (code) => {
    const n = parseInt(code, 16);
    return Number.isInteger(n) ? n : -1;
  };
  api.factionRootUid = (uid) => uid;
  api.roundPlayerList = () => [attacker, defender];
  api.participantObject = (uid) => (Number(uid) === 1 ? attacker : Number(uid) === 2 ? defender : null);
  api.sendTo = () => {};
  api.broadcastResources = () => {};
  api.setCityTroops = () => {};
  api.cancelTasksOfCity = () => {};
  api.holdInboundOwnCitiesForSeize = () => {};
  api.pendingCityBreakOffer = () => null;
  api.cancelCapitalMoveOnCityAttack = () => {};
  api.occupationShieldBlock = () => '';
  api.cityHasWallShield = () => false;
  api.lordWallShield = () => 0;
  api.cfg = () => ({
    battleLossMs: 1000,
    cityDefense: {
      levels: [{ level: 1, absorb: 5, cost: { money: 40 } }],
      repairCost: { money: 50 },
    },
  });
  api.openVassalOffer = (_battle, uid) => {
    offers.push(uid);
    return true;
  };
  return roomContext.run(state, () => run(state, offers, { attacker, defender }));
}

function arrivingAttack(troops = 6) {
  return {
    id: 'atk',
    uid: 1,
    playerId: 'p1',
    playerName: '攻方',
    role: 'attack',
    status: 'marching',
    troops,
    initialTroops: troops,
    unitType: 'infantry',
    targetCityId: 'empty',
    targetCityName: '空城',
    target: { x: 2, y: 0 },
    from: { x: 0, y: 0 },
    battleId: '',
  };
}

test('没有守军但城防还在的空城，抵达后要开战，不能直接占领', () => {
  withRoom((state, offers) => {
    const now = Date.now();
    const march = arrivingAttack();
    state.marches.set(march.id, march);
    assert.equal(api.troopsOfCity('empty'), 0);
    assert.equal(api.cityDefenseState('empty').hp, 5);

    api.startBattle(march, now);

    assert.equal(offers.length, 0);
    assert.equal(state.battles.size, 1);
    const battle = [...state.battles.values()][0];
    assert.equal(battle.cityId, 'empty');
    assert.equal(battle.defenderTroops, 0);
    assert.equal(battle.defenseStart, 5);
    assert.equal(march.status, 'fighting');
    const counts = api.battleCountsAt(battle, now);
    assert.equal(counts.done, false);
    assert.equal(counts.defenseHolds, true);
    assert.equal(counts.defenseLeft, 5);
    const later = api.battleCountsAt(battle, now + 1000);
    assert.equal(later.done, false);
    assert.equal(later.defenseHolds, true);
    assert.equal(later.defenseLeft, 4);
    assert.equal(later.attacker, 6);
  });
});

test('只有额外城防、没有守军的空城，抵达后也要开战', () => {
  withRoom((state, offers) => {
    state.cityDefense.set('empty', { level: 0, hp: 0 });
    api.cityHasWallShield = (cityId) => cityId === 'empty';
    api.lordWallShield = (cityId) => (cityId === 'empty' ? 3 : 0);
    const now = Date.now();
    const march = arrivingAttack();
    state.marches.set(march.id, march);
    api.startBattle(march, now);
    assert.equal(offers.length, 0);
    assert.equal(state.battles.size, 1);
    const battle = [...state.battles.values()][0];
    assert.equal(battle.defenseStart, 3);
    assert.equal(battle.defenseExtraStart, 3);
    const counts = api.battleCountsAt(battle, now);
    assert.equal(counts.done, false);
    assert.equal(counts.defenseHolds, true);
  });
});

test('无主空城若还留着城防，抵达后要开战，不能直接占领', () => {
  withRoom((state, offers) => {
    state.cityOwners.delete('empty');
    state.neutralCities.set('empty', {
      cityId: 'empty',
      name: '空城',
      troops: 0,
      infantry: 0,
      archer: 0,
      cavalry: 0,
    });
    api.neutralCityTroops = () => 0;
    const now = Date.now();
    const march = arrivingAttack();
    state.marches.set(march.id, march);
    api.startBattle(march, now);
    assert.equal(offers.length, 0);
    assert.equal(state.battles.size, 1);
    assert.equal(state.cityOwners.has('empty'), false);
  });
});

test('自己的空城正在交战时，可以从其他城派出驰援', () => {
  withRoom((state) => {
    const defender = state.players.get(2);
    const notes = [];
    defender.ws = { readyState: 1, send(raw) { notes.push(JSON.parse(raw)); } };
    api.mapCities = () => map.cities;
    api.playerCity = () => map.cities[2];
    api.conscriptReservedTroops = () => 0;
    api.broadcastMarchState = () => {};
    const now = Date.now();
    const incoming = arrivingAttack();
    state.marches.set(incoming.id, incoming);
    api.startBattle(incoming, now);
    assert.equal(state.battles.size, 1);

    api.attackOrder(defender, {
      x: 2,
      y: 0,
      cityId: 'empty',
      troops: 3,
      sources: [{ type: 'city', cityId: 'ally', unitType: 'infantry', troops: 3 }],
    });

    const relief = [...state.marches.values()].find((march) => march && march.uid === 2 && march.role === 'support');
    assert.ok(relief, `应当从援城派出驰援部队：${JSON.stringify(notes)} marches=${JSON.stringify([...state.marches.values()].map((m) => ({ id: m.id, uid: m.uid, role: m.role, status: m.status })))}`);
    assert.equal(relief.supportSide, 'defender');
    assert.equal(relief.targetCityId, 'empty');
    assert.equal(relief.troops, 3);
    assert.equal(api.troopsOfCity('ally'), 5);
  });
});

test('空城城防还在时，主循环这一拍也不能直接结束交战', () => {
  withRoom((state, offers) => {
    const now = Date.now();
    const march = arrivingAttack();
    march.status = 'marching';
    march.arriveAt = now - 1;
    march.target = { x: 2, y: 0 };
    march.startAt = now - 1000;
    state.marches.set(march.id, march);

    api.tickMarchEngine();

    assert.equal(offers.length, 0);
    assert.equal(state.battles.size, 1);
    const battle = [...state.battles.values()][0];
    assert.ok(battle);
    assert.equal(battle.cityId, 'empty');
    assert.equal(state.cityOwners.get('empty'), 2);
  });
});
