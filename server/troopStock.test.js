import test from 'node:test';
import assert from 'node:assert/strict';
import { api, createRoomState, gate, roomContext } from './runtime.js';
import './features/resources.js';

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
