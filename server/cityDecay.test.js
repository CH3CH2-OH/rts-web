import test from 'node:test';
import assert from 'node:assert/strict';
import { api, createRoomState, gate } from './runtime.js';
import { normalizeConfig } from './config-defaults.js';

test('normalizeConfig defaults city decay start to the 4th city', () => {
  assert.equal(normalizeConfig({}, {}).cityDecayFrom, 4);
  assert.equal(normalizeConfig({ cityDecayFrom: 1 }, {}).cityDecayFrom, 2);
  assert.equal(normalizeConfig({ cityDecayFrom: 6.8 }, {}).cityDecayFrom, 7);
  assert.equal(normalizeConfig({ cityDecayFrom: 200 }, {}).cityDecayFrom, 99);
});

test('vassal income decay starts at the configured city and spares earlier cities', async () => {
  await import('./features/resources.js');
  const previous = gate.fallbackState;
  const room = createRoomState();
  gate.fallbackState = room;
  const saved = {
    cfg: api.cfg,
    ownedCityIdsOf: api.ownedCityIdsOf,
    designatedMainCityId: api.designatedMainCityId,
    mapCities: api.mapCities,
  };
  const cities = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, name: id }));
  const player = { uid: 1 };
  api.mapCities = () => cities;
  api.designatedMainCityId = () => 'a';
  const own = (ids) => {
    room.cityOwners.clear();
    for (const id of ids) room.cityOwners.set(id, player.uid);
    api.ownedCityIdsOf = () => ids.slice();
  };
  try {
    api.cfg = () => ({ cityDecayPercent: 10, cityDecayFrom: 4 });
    own(['a', 'b', 'c']);
    assert.equal(api.cityMultiplierFor(player, { id: 'a' }), 1);
    assert.equal(api.cityMultiplierFor(player, { id: 'b' }), 1);
    assert.equal(api.cityMultiplierFor(player, { id: 'c' }), 1);
    assert.equal(api.cityIncomeMultiplierForCount(3), 1);

    own(['a', 'b', 'c', 'd']);
    assert.equal(api.cityMultiplierFor(player, { id: 'b' }), 1);
    assert.equal(api.cityMultiplierFor(player, { id: 'c' }), 1);
    assert.equal(api.cityMultiplierFor(player, { id: 'd' }), 0.9);

    own(['a', 'b', 'c', 'd', 'e']);
    assert.equal(api.cityMultiplierFor(player, { id: 'a' }), 1);
    assert.equal(api.cityMultiplierFor(player, { id: 'c' }), 1);
    assert.equal(api.cityMultiplierFor(player, { id: 'd' }), 0.8);
    assert.equal(api.cityMultiplierFor(player, { id: 'e' }), 0.8);

    api.cfg = () => ({ cityDecayPercent: 10 });
    own(['a', 'b', 'c', 'd']);
    assert.equal(api.cityDecayFrom(), 4);
    assert.equal(api.cityMultiplierFor(player, { id: 'c' }), 1);
    assert.equal(api.cityMultiplierFor(player, { id: 'd' }), 0.9);

    api.cfg = () => ({ cityDecayPercent: 10, cityDecayFrom: 2 });
    own(['a', 'b', 'c']);
    assert.equal(api.cityMultiplierFor(player, { id: 'a' }), 1);
    assert.equal(api.cityMultiplierFor(player, { id: 'b' }), 0.8);
    assert.equal(api.cityMultiplierFor(player, { id: 'c' }), 0.8);

    api.cfg = () => ({ cityDecayPercent: 0, cityDecayFrom: 4 });
    own(['a', 'b', 'c', 'd', 'e']);
    assert.equal(api.cityMultiplierFor(player, { id: 'e' }), 1);
  } finally {
    Object.assign(api, saved);
    gate.fallbackState = previous;
  }
});

test('advanced cities follow the same decay start as other cities', async () => {
  await import('./features/resources.js');
  const previous = gate.fallbackState;
  const room = createRoomState();
  gate.fallbackState = room;
  const saved = {
    cfg: api.cfg,
    ownedCityIdsOf: api.ownedCityIdsOf,
    designatedMainCityId: api.designatedMainCityId,
    mapCities: api.mapCities,
  };
  const cities = [
    { id: 'a', name: 'a', level: 1 },
    { id: 'b', name: 'b', level: 1 },
    { id: 'high', name: 'high', level: 3 },
    { id: 'd', name: 'd', level: 1 },
    { id: 'e', name: 'e', level: 1 },
  ];
  const player = { uid: 1 };
  api.mapCities = () => cities;
  api.designatedMainCityId = () => 'a';
  const own = (ids) => {
    room.cityOwners.clear();
    for (const id of ids) room.cityOwners.set(id, player.uid);
    api.ownedCityIdsOf = () => ids.slice();
  };
  try {
    api.cfg = () => ({ cityDecayPercent: 100, cityDecayFrom: 3 });
    own(['a', 'high']);
    assert.equal(api.cityMultiplierFor(player, { id: 'a' }), 1);
    assert.equal(api.cityMultiplierFor(player, { id: 'high' }), 1);

    own(['a', 'high', 'b', 'd', 'e']);
    assert.equal(api.cityMultiplierFor(player, { id: 'a' }), 1);
    assert.equal(api.cityMultiplierFor(player, { id: 'high' }), 1);
    assert.equal(api.cityMultiplierFor(player, { id: 'b' }), 0);
    assert.equal(api.cityMultiplierFor(player, { id: 'd' }), 0);
    assert.equal(api.cityMultiplierFor(player, { id: 'e' }), 0);

    api.cfg = () => ({ cityDecayPercent: 10, cityDecayFrom: 4 });
    own(['a', 'b', 'high']);
    assert.equal(api.cityMultiplierFor(player, { id: 'high' }), 1);

    own(['a', 'b', 'd', 'high']);
    assert.equal(api.cityMultiplierFor(player, { id: 'b' }), 1);
    assert.equal(api.cityMultiplierFor(player, { id: 'd' }), 1);
    assert.equal(api.cityMultiplierFor(player, { id: 'high' }), 0.9);

    api.cfg = () => ({ cityDecayPercent: 0, cityDecayFrom: 4 });
    own(['a', 'high']);
    assert.equal(api.cityMultiplierFor(player, { id: 'high' }), 1);
  } finally {
    Object.assign(api, saved);
    gate.fallbackState = previous;
  }
});
