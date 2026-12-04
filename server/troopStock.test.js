import test from 'node:test';
import assert from 'node:assert/strict';
import { api, createRoomState, gate, roomContext } from './runtime.js';
import { normalizeBuilding, DEFAULT_BUILDINGS } from './config-defaults.js';
import './features/resources.js';
import './features/marches.js';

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
