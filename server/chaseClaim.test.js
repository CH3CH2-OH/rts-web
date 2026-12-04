import test from 'node:test';
import assert from 'node:assert/strict';
import { api, createRoomState, gate, roomContext } from './runtime.js';
import './features/marches.js';

const map = {
  width: 4,
  height: 1,
  cities: [
    { id: 'front', name: '前线', x: 0, y: 0 },
    { id: 'target', name: '目标', x: 1, y: 0 },
    { id: 'far', name: '远城', x: 3, y: 0 },
  ],
  grid: [[0, 1, -1, 2]],
};

function withRoom(run) {
  const state = createRoomState();
  state.phase = 'playing';
  gate.fallbackState = state;
  const offers = [];
  api.roomMap = () => map;
  api.tileCodeAt = (row, x) => row[x];
  api.tileIndexOfCode = (code) => code;
  api.factionRootUid = (uid) => uid;
  api.roundPlayerList = () => [];
  api.sendTo = () => {};
  api.broadcastResources = () => {};
  api.setCityTroops = () => {};
  api.cancelTasksOfCity = () => {};
  api.holdInboundOwnCitiesForSeize = () => {};
  api.openVassalOffer = (_battle, uid) => {
    offers.push(uid);
    return true;
  };
  return roomContext.run(state, () => run(state, offers));
}

function cityBattle(extra) {
  return {
    id: 'B-1',
    cityId: 'target',
    cityName: '目标',
    neutral: true,
    field: false,
    target: { x: 1, y: 0 },
    attacker: { uid: 1, id: 'p1', name: '攻方' },
    defender: { uid: 2, id: 'p2', name: '守方' },
    attackerMarchId: 'atk',
    defenderMarchId: '',
    attackerSupportMarchIds: ['chase'],
    supportMarchIds: [],
    attackerCursor: 0,
    defenderCursor: 0,
    defenderArmies: [{ marchId: '', garrison: true, initial: 1 }],
    parties: [],
    startedAt: Date.now(),
    lossIntervalMs: 1000,
    ...extra,
  };
}

test('不接壤的追击部队打出最后一击时，城池归接壤的攻方', () => {
  withRoom((state, offers) => {
    state.cityOwners.set('front', 1);
    state.cityOwners.set('target', 2);
    state.cityOwners.set('far', 3);
    state.marches.set('atk', {
      id: 'atk', uid: 1, playerName: '攻方', role: 'attack', status: 'fighting', troops: 2, initialTroops: 2,
    });
    state.marches.set('chase', {
      id: 'chase', uid: 3, playerName: '追击', role: 'chase', status: 'fighting', troops: 2, initialTroops: 2,
    });
    const battle = cityBattle({
      attackerTroops: 4,
      defenderTroops: 1,
      initialAttacker: 4,
      initialDefender: 1,
      attackerArmies: [
        { marchId: 'atk', initial: 2 },
        { marchId: 'chase', initial: 2 },
      ],
    });
    state.battles.set(battle.id, battle);
    api.finishBattle(battle, 2, 0, Date.now());
    assert.deepEqual(offers, [1]);
  });
});

test('接壤攻方已经没兵时，不接壤的追击部队也不能获得城池', () => {
  withRoom((state, offers) => {
    state.cityOwners.set('front', 1);
    state.cityOwners.set('target', 2);
    state.cityOwners.set('far', 3);
    state.marches.set('atk', {
      id: 'atk', uid: 1, playerName: '攻方', role: 'attack', status: 'fighting', troops: 1, initialTroops: 1,
    });
    state.marches.set('chase', {
      id: 'chase', uid: 3, playerName: '追击', role: 'chase', status: 'fighting', troops: 2, initialTroops: 2,
    });
    const battle = cityBattle({
      attackerTroops: 3,
      defenderTroops: 1,
      initialAttacker: 3,
      initialDefender: 1,
      attackerArmies: [
        { marchId: 'atk', initial: 1 },
        { marchId: 'chase', initial: 2 },
      ],
    });
    state.battles.set(battle.id, battle);
    api.finishBattle(battle, 1, 0, Date.now());
    assert.deepEqual(offers, [1]);
  });
});
