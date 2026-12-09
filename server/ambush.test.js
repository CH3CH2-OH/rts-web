import test from 'node:test';
import assert from 'node:assert/strict';
import { api, createRoomState, gate, roomContext } from './runtime.js';
import './features/lords.js';

function withRoom(run) {
  const state = createRoomState();
  gate.fallbackState = state;
  api.sendAmbushBattleNotice = () => {};
  api.bumpMarchStruct = () => {};
  return roomContext.run(state, () => run(state));
}

function ambushSkillId() {
  const skill = (api.lordSkillCatalog || []).find((row) => row && row.name === '愿者上钩');
  return skill ? Number(skill.id) || 0 : 0;
}

test('伏兵写入对局快照，重启后还在', () => {
  withRoom(() => {
    api.restoreLordAmbushes([[7, [{ x: 3, y: 4, skillId: 9, viewers: [7, 8] }]]]);
    const snap = api.lordAmbushSnapshot();
    assert.deepEqual(snap, [[7, [{ x: 3, y: 4, skillId: 9, viewers: [7, 8] }]]]);
    api.restoreLordAmbushes([]);
    assert.deepEqual(api.lordAmbushSnapshot(), []);
    api.restoreLordAmbushes(snap);
    assert.deepEqual(api.lordAmbushSnapshot(), snap);
  });
});

test('己方城池非核心格子上的伏兵，攻城时先扣兵', () => {
  withRoom((state) => {
    state.roundPlayers.add(7);
    state.cityOwners.set('bj', 7);
    api.roomMap = () => ({
      cities: [{ id: 'bj', name: '北京', x: 1, y: 1 }],
    });
    api.cityCore = () => ({ x: 1, y: 1 });
    api.cityIndexAt = (_map, x, y) => ((x === 2 && y === 1) || (x === 1 && y === 1) ? 0 : -1);
    api.restoreLordAmbushes([[7, [{ x: 2, y: 1, skillId: ambushSkillId(), viewers: [7] }]]]);
    const march = {
      id: 'm1',
      uid: 8,
      targetCityId: 'bj',
      targetCityName: '北京',
      troops: 10,
      initialTroops: 10,
    };
    state.marches.set(march.id, march);
    assert.equal(api.triggerCityAttackAmbush(march), true);
    assert.equal(march.troops, 6);
    assert.deepEqual(api.lordAmbushSnapshot(), []);
    assert.equal(api.triggerCityAttackAmbush(march), false);
  });
});
