import test from 'node:test';
import assert from 'node:assert/strict';
import { api, createRoomState, gate, roomContext } from './runtime.js';
import './features/marches.js';

function withRoom(run) {
  const state = createRoomState();
  gate.fallbackState = state;
  api.roomMap = () => ({ cities: [], grid: [], width: 1, height: 1 });
  api.roundPlayerList = () => [];
  api.sendTo = () => {};
  api.broadcastResources = () => {};
  api.cfg = () => ({ battleLossMs: 1000 });
  return roomContext.run(state, () => run(state));
}

test('被追击的驻军打完还有兵就留在原地', () => {
  withRoom((state) => {
    const cell = { x: 2, y: 3 };
    const defender = {
      id: 'def',
      uid: 'p2',
      playerId: 'p2',
      playerName: '守方',
      role: 'move',
      status: 'fighting',
      troops: 6,
      initialTroops: 6,
      target: { ...cell },
      from: { ...cell },
      path: [{ ...cell }],
      home: { x: 0, y: 0 },
      homeCityName: '黑龙江',
      name: '黑龙江城第1军',
      battleId: 'B-001',
    };
    const attacker = {
      id: 'atk',
      uid: 'p1',
      playerId: 'p1',
      playerName: '攻方',
      role: 'chase',
      status: 'fighting',
      troops: 4,
      initialTroops: 4,
      target: { ...cell },
      from: { ...cell },
      path: [{ ...cell }],
      battleId: 'B-001',
    };
    state.marches.set(defender.id, defender);
    state.marches.set(attacker.id, attacker);
    const battle = {
      id: 'B-001',
      cityId: '',
      cityName: '野外',
      field: true,
      encounter: false,
      defenderWasGarrison: true,
      target: { ...cell },
      attacker: { uid: 'p1', id: 'p1', name: '攻方' },
      defender: { uid: 'p2', id: 'p2', name: '守方' },
      attackerMarchId: 'atk',
      defenderMarchId: 'def',
      attackerTroops: 4,
      defenderTroops: 6,
      initialAttacker: 4,
      initialDefender: 6,
      attackerArmies: [{ marchId: 'atk', initial: 4 }],
      defenderArmies: [{ marchId: 'def', initial: 6 }],
      attackerCursor: 0,
      defenderCursor: 0,
      supportMarchIds: [],
      attackerSupportMarchIds: [],
    };
    state.battles.set(battle.id, battle);
    api.finishBattle(battle, 0, 6, Date.now());
    const stayed = state.marches.get('def');
    assert.ok(stayed);
    assert.equal(stayed.status, 'garrison');
    assert.equal(stayed.troops, 6);
    assert.deepEqual(stayed.target, cell);
    assert.equal(stayed.battleId, '');
    assert.equal(state.marches.has('atk'), false);
  });
});
