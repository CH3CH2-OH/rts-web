import test from 'node:test';
import assert from 'node:assert/strict';
import { api, createRoomState, gate, roomContext } from './runtime.js';
import './features/cities.js';
import './features/lords.js';
import './features/marches.js';

function withRoom(run) {
  const state = createRoomState();
  gate.fallbackState = state;
  api.roundPlayerList = () => [];
  api.playerCities = (player) => (player && player.cities) || [];
  api.addCityStock = () => {};
  api.broadcastMarchState = () => {};
  api.costObjectOf = (cost) => cost || {};
  api.cfg = () => ({
    cityDefense: {
      levels: [
        { level: 1, absorb: 5, cost: { money: 100 } },
        { level: 2, absorb: 8, cost: { money: 200 } },
      ],
      repairCost: { money: 50 },
    },
  });
  return roomContext.run(state, () => run(state));
}

test('据江设防的主城和副城在城池详情里带当前额外城防', () => {
  withRoom((state) => {
    state.day = 4;
    state.cityOwners.set('main', 7);
    state.cityOwners.set('sub', 7);
    state.cityOwners.set('other', 8);
    state.cityDefense.set('main', { level: 2, hp: 8 });
    state.cityDefense.set('sub', { level: 1, hp: 5 });
    state.roundProfiles.set(7, { uid: 7, lordId: 28, name: '权' });
    state.players.set(7, { uid: 7, name: '权', cities: [{ id: 'main' }, { id: 'sub' }] });
    api.applyOpeningLordSkills(state.players.get(7), 'main');
    api.grantLordWallShield('sub');
    assert.equal(api.publicCityDefense('main').extraDefense, 5);
    assert.equal(api.publicCityDefense('main').extraDefenseMax, 5);
    assert.equal(api.publicCityDefense('sub').extraDefense, 4);
    assert.equal(api.publicCityDefense('sub').extraDefenseMax, 4);
    assert.equal(api.publicCityDefense('other').extraDefense, null);
    assert.equal(api.publicCityDefense('other').extraDefenseMax, null);
    api.settleLordWallShield('sub', { level: 1, hp: 5 }, 4, 2, { extraLeft: 2, wallLeft: 5 });
    state.cityDefense.set('sub', { level: 2, hp: 8 });
    assert.equal(api.publicCityDefense('sub').extraDefense, 2);
    assert.equal(api.publicCityDefense('sub').extraDefenseMax, 5);

    const now = Date.now();
    state.battles.set('B-1', {
      id: 'B-1',
      cityId: 'main',
      field: false,
      defenseStart: 10,
      defenseOrigin: 10,
      defenseLeft: 10,
      defenseExtraStart: 5,
      defenseWallStart: 5,
      defenseExtraLeft: 5,
      defenseWallLeft: 5,
      initialAttacker: 20,
      initialDefender: 10,
      attackerTroops: 20,
      defenderTroops: 10,
      attackerArmies: [{ marchId: 'a', initial: 20 }],
      defenderArmies: [{ marchId: '', garrison: true, initial: 10 }],
      startedAt: now - 3000,
      lossIntervalMs: 1000,
    });
    assert.equal(api.publicCityDefense('main').extraDefense, 2);
  });
});
