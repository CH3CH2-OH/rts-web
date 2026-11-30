import test from 'node:test';
import assert from 'node:assert/strict';
import { api, createRoomState, gate, roomContext } from './runtime.js';
import './features/marches.js';

function withRoom(run) {
  const state = createRoomState();
  gate.fallbackState = state;
  api.roomMap = () => null;
  api.roundPlayerList = () => [];
  api.sendTo = () => {};
  api.broadcastResources = () => {};
  api.playerCities = () => [];
  api.mapCities = () => [];
  api.factionRootUid = (uid) => uid;
  api.relationProfile = () => null;
  api.cfg = () => ({ battleLossMs: 1000, marchMsPerTile: 1000 });
  return roomContext.run(state, () => run(state));
}

function march(id, extra) {
  return {
    id,
    uid: 1,
    playerId: 'p1',
    playerName: '领主',
    role: 'attack',
    status: 'marching',
    troops: 8,
    initialTroops: 8,
    speedMs: 1000,
    path: [{ x: 0, y: 0 }, { x: 1, y: 0 }],
    from: { x: 0, y: 0 },
    home: { x: 0, y: 0 },
    target: { x: 2, y: 0 },
    targetCityId: 'c1',
    targetCityName: '黑龙江',
    battleId: '',
    chaseTargetId: '',
    chasedBy: [],
    ...extra,
  };
}

test('被追击方成为领主附庸后，追击部队立即返程并记入附庸页', () => {
  withRoom((state) => {
    const target = march('def', {
      uid: 2,
      playerId: 'p2',
      playerName: '附庸',
      role: 'move',
      status: 'garrison',
      target: { x: 2, y: 0 },
      path: [{ x: 2, y: 0 }],
    });
    const chase = march('chase', {
      role: 'chase',
      chaseTargetId: 'def',
      target: { x: 2, y: 0 },
    });
    target.chasedBy = ['chase'];
    state.marches.set(target.id, target);
    state.marches.set(chase.id, chase);
    api.reconcileAllegianceMarches(1, 2);
    assert.equal(chase.status, 'returning');
    assert.equal(chase.chaseTargetId, '');
    assert.deepEqual(target.chasedBy, []);
    assert.equal(target.listedForLord, 1);
    assert.equal(target.status, 'garrison');
  });
});

test('追击已经交战后成为内阁，追击部队退出交战并返程', () => {
  withRoom((state) => {
    const target = march('def', {
      uid: 2,
      playerId: 'p2',
      playerName: '内阁',
      role: 'move',
      status: 'fighting',
      battleId: 'B-1',
      path: [{ x: 2, y: 0 }],
      target: { x: 2, y: 0 },
    });
    const chase = march('chase', {
      role: 'chase',
      status: 'fighting',
      battleId: 'B-1',
      chaseTargetId: '',
      target: { x: 2, y: 0 },
    });
    state.marches.set(target.id, target);
    state.marches.set(chase.id, chase);
    state.battles.set('B-1', {
      id: 'B-1',
      cityId: '',
      cityName: '野外',
      field: true,
      encounter: false,
      defenderWasGarrison: true,
      target: { x: 2, y: 0 },
      attacker: { uid: 1, id: 'p1', name: '领主' },
      defender: { uid: 2, id: 'p2', name: '内阁' },
      attackerMarchId: 'chase',
      defenderMarchId: 'def',
      attackerTroops: 8,
      defenderTroops: 8,
      initialAttacker: 8,
      initialDefender: 8,
      attackerArmies: [{ marchId: 'chase', initial: 8 }],
      defenderArmies: [{ marchId: 'def', initial: 8 }],
      attackerCursor: 0,
      defenderCursor: 0,
      supportMarchIds: [],
      attackerSupportMarchIds: [],
      parties: [],
      startedAt: Date.now(),
    });
    api.reconcileAllegianceMarches(1, 2, { attacks: false });
    assert.equal(state.battles.has('B-1'), false);
    assert.equal(chase.status, 'returning');
    assert.equal(chase.battleId, '');
    assert.equal(target.listedForLord, 1);
    assert.equal(target.status, 'garrison');
    assert.equal(state.marches.has('def'), true);
  });
});

test('没有第三方交战时，领主攻向新附庸城池的部队立即返程', () => {
  withRoom((state) => {
    state.cityOwners.set('c1', 2);
    const attack = march('atk');
    const third = march('third', { uid: 3, playerId: 'p3', playerName: '第三方', targetCityId: 'c1' });
    state.marches.set(attack.id, attack);
    state.marches.set(third.id, third);
    api.reconcileAllegianceMarches(1, 2);
    assert.equal(attack.status, 'returning');
    assert.equal(third.status, 'marching');
  });
});

test('第三方已经在交战时，领主的攻方部队改为驰援', () => {
  withRoom((state) => {
    state.cityOwners.set('c1', 2);
    const attack = march('atk');
    state.marches.set(attack.id, attack);
    state.battles.set('B-9', {
      id: 'B-9',
      cityId: 'c1',
      cityName: '黑龙江',
      field: false,
      target: { x: 4, y: 1 },
      attacker: { uid: 3, id: 'p3', name: '第三方' },
      defender: { uid: 2, id: 'p2', name: '附庸' },
      attackerMarchId: 'foe',
      defenderMarchId: '',
      attackerTroops: 6,
      defenderTroops: 6,
      initialAttacker: 6,
      initialDefender: 6,
      attackerArmies: [{ marchId: 'foe', initial: 6 }],
      defenderArmies: [{ marchId: '', garrison: true, initial: 6 }],
      attackerCursor: 0,
      defenderCursor: 0,
      supportMarchIds: [],
      attackerSupportMarchIds: [],
      parties: [],
      startedAt: Date.now(),
    });
    state.marches.set('foe', march('foe', { uid: 3, playerId: 'p3', status: 'fighting', battleId: 'B-9' }));
    api.reconcileAllegianceMarches(1, 2);
    assert.equal(attack.role, 'support');
    assert.equal(attack.supportSide, 'defender');
    assert.equal(attack.status, 'marching');
    assert.equal(state.battles.has('B-9'), true);
    assert.equal(state.marches.get('foe').status, 'fighting');
  });
});

test('领主正在攻城且第三方已加入交战时，领主部队转为守方援军', () => {
  withRoom((state) => {
    state.cityOwners.set('c1', 2);
    const attack = march('atk', { status: 'fighting', battleId: 'B-2' });
    state.marches.set(attack.id, attack);
    state.marches.set('foe', march('foe', {
      uid: 3,
      playerId: 'p3',
      playerName: '第三方',
      status: 'fighting',
      battleId: 'B-2',
    }));
    state.battles.set('B-2', {
      id: 'B-2',
      cityId: 'c1',
      cityName: '黑龙江',
      field: false,
      target: { x: 4, y: 1 },
      attacker: { uid: 1, id: 'p1', name: '领主' },
      defender: { uid: 2, id: 'p2', name: '附庸' },
      attackerMarchId: 'atk',
      defenderMarchId: '',
      attackerTroops: 8,
      defenderTroops: 6,
      initialAttacker: 8,
      initialDefender: 6,
      attackerArmies: [{ marchId: 'atk', initial: 8 }],
      defenderArmies: [{ marchId: '', garrison: true, initial: 6 }],
      attackerCursor: 0,
      defenderCursor: 0,
      supportMarchIds: [],
      attackerSupportMarchIds: [],
      parties: [{
        id: 'S-foe',
        uid: 3,
        playerId: 'p3',
        name: '第三方',
        initial: 5,
        troops: 5,
        marchIds: ['foe'],
      }],
      startedAt: Date.now(),
    });
    api.reconcileAllegianceMarches(1, 2);
    assert.equal(attack.role, 'support');
    assert.equal(attack.supportSide, 'defender');
    assert.equal(attack.battleId, 'B-2');
    assert.equal(state.battles.get('B-2').attacker.uid, 3);
    assert.ok((state.battles.get('B-2').supportMarchIds || []).includes('atk'));
  });
});
