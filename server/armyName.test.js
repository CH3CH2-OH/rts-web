import test from 'node:test';
import assert from 'node:assert/strict';
import { api, createRoomState, gate, roomContext } from './runtime.js';
import './features/marches.js';

function withRoom(run) {
  const state = createRoomState();
  gate.fallbackState = state;
  api.roomMap = () => ({
    cities: [{ id: 'c1', name: '江陵', x: 0, y: 0 }],
    grid: [],
    width: 1,
    height: 1,
  });
  return roomContext.run(state, () => run(state));
}

test('城池派出的部队按当前已有数量命名为第n军', () => {
  withRoom((state) => {
    const first = { id: 'a', originCityId: 'c1', troops: 10, homeCityName: '江陵' };
    api.stampCityArmyName(first, { id: 'c1', name: '江陵' });
    assert.equal(first.name, '江陵城第1军');
    state.marches.set(first.id, first);

    const second = { id: 'b', originCityId: 'c1', troops: 6 };
    api.stampCityArmyName(second, { id: 'c1', name: '江陵' });
    assert.equal(second.name, '江陵城第2军');
    state.marches.set(second.id, second);

    state.marches.delete('b');
    const third = { id: 'c', troops: 4 };
    api.stampCityArmyName(third, { id: 'c1', name: '北京' });
    assert.equal(third.name, '北京城第2军');
  });
});

test('城名本身以城结尾时不重复加城', () => {
  withRoom(() => {
    const march = { id: 'a', originCityId: 'c1', troops: 3 };
    api.stampCityArmyName(march, { id: 'c1', name: '北京城' });
    assert.equal(march.name, '北京城第1军');
  });
});
