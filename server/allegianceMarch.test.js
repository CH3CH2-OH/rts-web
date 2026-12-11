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

test('守军连续招兵时，攻方仍按折损间隔减兵', () => {
  withRoom((state) => {
    api.cfg = () => ({ battleLossMs: 4000, marchMsPerTile: 1000 });
    api.setCityTroops = () => {};
    api.addCityTroopKind = () => {};
    api.troopsOfCity = () => 10;
    const start = 1_000_000;
    const battle = {
      id: 'B-qinghai',
      cityId: 'qinghai',
      cityName: '青海',
      field: false,
      attacker: { uid: 57, id: 'P-057', name: '123' },
      defender: { uid: 177, id: 'P-177', name: '234' },
      attackerMarchId: 'M-1',
      attackerTroops: 10,
      defenderTroops: 10,
      initialAttacker: 10,
      initialDefender: 10,
      attackerArmies: [{ marchId: 'M-1', initial: 10 }],
      defenderArmies: [{ marchId: '', garrison: true, initial: 10 }],
      attackerCursor: 0,
      defenderCursor: 0,
      startedAt: start,
      lossIntervalMs: 4000,
      supportMarchIds: [],
      attackerSupportMarchIds: [],
    };
    state.battles.set(battle.id, battle);
    state.cityOwners.set('qinghai', 177);
    state.marches.set('M-1', march('M-1', {
      uid: 57,
      status: 'fighting',
      battleId: battle.id,
      troops: 10,
      initialTroops: 10,
    }));
    for (let i = 1; i <= 5; i += 1) {
      api.reinforceDefenderGarrison(battle, 1, start + i * 500);
    }
    const mid = api.battleCountsAt(battle, start + 2500);
    assert.equal(mid.attacker, 10);
    assert.equal(mid.defender, 15);
    const after = api.battleCountsAt(battle, start + 4000);
    assert.equal(after.attacker, 9);
    assert.equal(after.defender, 14);

    api.reinforceDefenderGarrison(battle, 1, start + 4500);
    const next = api.battleCountsAt(battle, start + 8000);
    assert.equal(next.attacker, 8);
    assert.equal(next.defender, 14);
  });
});

test('城池交战中加入攻方或守方后，下一拍按新的人数倍伤计算', () => {
  withRoom((state) => {
    api.cfg = () => ({
      battleLossMs: 1000,
      battleDamageLevels: [{ times: 1, multiplier: 5 }],
    });
    api.setCityTroops = () => {};
    api.addCityTroopKind = () => {};
    api.troopsOfCity = () => 0;
    const start = 3_000_000;
    const levels = [{ times: 1, multiplier: 5 }];
    const battle = {
      id: 'B-ratio-join',
      cityId: 'c1',
      cityName: '测试',
      field: false,
      attacker: { uid: 1, id: 'p1', name: '攻' },
      defender: { uid: 2, id: 'p2', name: '守' },
      attackerMarchId: 'atk',
      attackerTroops: 10,
      defenderTroops: 10,
      initialAttacker: 10,
      initialDefender: 10,
      attackerArmies: [{ marchId: 'atk', initial: 10, unitType: 'infantry', joinedAt: start }],
      defenderArmies: [{ marchId: '', garrison: true, initial: 10, unitType: 'infantry', joinedAt: start }],
      attackerCursor: 0,
      defenderCursor: 0,
      startedAt: start,
      lossIntervalMs: 1000,
      damageLevels: levels,
      supportMarchIds: [],
      attackerSupportMarchIds: [],
    };
    state.battles.set(battle.id, battle);
    state.cityOwners.set('c1', 2);
    state.marches.set('atk', march('atk', {
      uid: 1,
      status: 'fighting',
      battleId: battle.id,
      troops: 10,
      initialTroops: 10,
      unitType: 'infantry',
    }));
    state.marches.set('aid', march('aid', {
      uid: 1,
      playerName: '攻援',
      status: 'marching',
      role: 'support',
      supportSide: 'attacker',
      troops: 20,
      initialTroops: 20,
      unitType: 'infantry',
    }));
    const mid = api.battleCountsAt(battle, start + 1000);
    assert.equal(mid.attacker, 9);
    assert.equal(mid.defender, 9);
    api.addAttackerSupportToBattle(state.marches.get('aid'), battle, start + 1000);
    const attackJoined = api.battleCountsAt(battle, start + 2000);
    assert.equal(attackJoined.attacker, 28);
    assert.equal(attackJoined.defender, 4);

    const defend = {
      ...battle,
      id: 'B-ratio-defend',
      startedAt: start,
      attackerTroops: 10,
      defenderTroops: 10,
      initialAttacker: 10,
      initialDefender: 10,
      attackerArmies: [{ marchId: 'atk2', initial: 10, unitType: 'infantry', joinedAt: start }],
      defenderArmies: [{ marchId: '', garrison: true, initial: 10, unitType: 'infantry', joinedAt: start }],
      attackerSupportMarchIds: [],
      supportMarchIds: [],
      damageLevels: levels,
      lossIntervalMs: 1000,
    };
    state.battles.set(defend.id, defend);
    state.marches.set('atk2', march('atk2', {
      uid: 1,
      status: 'fighting',
      battleId: defend.id,
      troops: 10,
      initialTroops: 10,
      unitType: 'infantry',
    }));
    api.battleCountsAt(defend, start + 1000);
    api.reinforceDefenderGarrison(defend, 20, start + 1000, { unitType: 'infantry' });
    const defendJoined = api.battleCountsAt(defend, start + 2000);
    assert.equal(defendJoined.attacker, 4);
    assert.equal(defendJoined.defender, 28);
  });
});

test('守军人数超过攻方并跨过梯度后，双方按较快的间隔掉兵', () => {
  withRoom((state) => {
    api.cfg = () => ({
      battleLossMs: 4000,
      marchMsPerTile: 1000,
      battleLossTiers: [{ troops: 10, percent: 100 }],
    });
    api.setCityTroops = () => {};
    api.addCityTroopKind = () => {};
    api.troopsOfCity = () => 8;
    const start = 2_000_000;
    const battle = {
      id: 'B-yunzhong',
      cityId: 'yunzhong',
      cityName: '云中城',
      field: false,
      attacker: { uid: 57, id: 'P-057', name: '123' },
      defender: { uid: 177, id: 'P-177', name: '234' },
      attackerMarchId: 'M-1',
      attackerTroops: 8,
      defenderTroops: 8,
      initialAttacker: 8,
      initialDefender: 8,
      attackerArmies: [{ marchId: 'M-1', initial: 8, unitType: 'infantry' }],
      defenderArmies: [{ marchId: '', garrison: true, initial: 8, unitType: 'infantry' }],
      attackerCursor: 0,
      defenderCursor: 0,
      startedAt: start,
      lossIntervalMs: 4000,
      lossTiers: [{ troops: 10, percent: 100 }],
      supportMarchIds: [],
      attackerSupportMarchIds: [],
    };
    state.battles.set(battle.id, battle);
    state.cityOwners.set('yunzhong', 177);
    state.marches.set('M-1', march('M-1', {
      uid: 57,
      status: 'fighting',
      battleId: battle.id,
      troops: 8,
      initialTroops: 8,
    }));
    for (let at = 500; at <= 20000; at += 500) {
      api.reinforceDefenderGarrison(battle, 1, start + at);
    }
    const after = api.battleCountsAt(battle, start + 20000);
    assert.equal(after.attacker, 0);
    assert.equal(after.defender, 31);
  });
});

test('一方归零后，其余各方从当前剩余兵力继续', () => {
  withRoom((state) => {
    api.cfg = () => ({ battleLossMs: 1000, marchMsPerTile: 1000 });
    const start = 5_000_000;
    const battle = {
      id: 'B-multi',
      cityId: 'c1',
      cityName: '测试',
      field: true,
      attacker: { uid: 1, id: 'p1', name: '攻' },
      defender: { uid: 2, id: 'p2', name: '守' },
      attackerMarchId: 'atk',
      defenderMarchId: 'def',
      attackerTroops: 4,
      defenderTroops: 12,
      initialAttacker: 4,
      initialDefender: 12,
      attackerArmies: [{ marchId: 'atk', initial: 4, unitType: 'infantry', joinedAt: start }],
      defenderArmies: [{ marchId: 'def', initial: 12, unitType: 'infantry', joinedAt: start }],
      attackerCursor: 0,
      defenderCursor: 0,
      startedAt: start,
      lossIntervalMs: 1000,
      supportMarchIds: [],
      attackerSupportMarchIds: [],
      parties: [{
        id: 'S-foe',
        uid: 3,
        playerId: 'p3',
        name: '第三方',
        initial: 9,
        troops: 9,
        marchIds: ['foe'],
      }],
    };
    state.battles.set(battle.id, battle);
    state.marches.set('atk', march('atk', { uid: 1, status: 'fighting', battleId: battle.id, troops: 4 }));
    state.marches.set('def', march('def', { uid: 2, playerId: 'p2', playerName: '守', status: 'fighting', battleId: battle.id, troops: 12 }));
    state.marches.set('foe', march('foe', { uid: 3, playerId: 'p3', playerName: '第三方', status: 'fighting', battleId: battle.id, troops: 9 }));
    const counts = api.battleCountsAt(battle, start + 4000);
    assert.equal(counts.attacker, 0);
    assert.equal(counts.defender, 4);
    assert.equal(counts.parties[0], 5);
    assert.equal(counts.eliminatedAttacker, true);
    api.continueMultiBattle(battle, counts, start + 4000);
    const next = api.battleCountsAt(battle, start + 4000);
    assert.equal(next.attacker, 0);
    assert.equal(next.defender, 4);
    assert.equal(battle.defenderArmies[0].initial, 4);
    assert.equal(state.marches.has('atk'), false);
  });
});

test('交战在援军抵达前结束时，不论胜负都回撤', () => {
  withRoom((state) => {
    const relief = march('aid', {
      uid: 2,
      role: 'support',
      supportSide: 'defender',
      targetCityId: 'c1',
      status: 'marching',
    });
    state.marches.set(relief.id, relief);
    const battle = {
      id: 'B-end',
      cityId: 'c1',
      cityName: '黑龙江',
      field: false,
      attackerMarchId: 'atk',
    };
    api.settleInboundRelief(battle, true, Date.now());
    assert.equal(relief.status, 'returning');
    assert.notEqual(relief.reliefCounterattack, true);
    assert.equal(state.marches.has('aid'), true);
  });
});

test('叛出原势力后，赶往原势力交战城的援军改为攻方并继续行军', () => {
  withRoom((state) => {
    state.cityOwners.set('c1', 2);
    state.cityOwners.set('home', 1);
    const relief = march('aid', {
      uid: 1,
      role: 'support',
      supportSide: 'defender',
      targetCityId: 'c1',
      status: 'marching',
    });
    const own = march('own', {
      uid: 1,
      role: 'support',
      supportSide: 'defender',
      targetCityId: 'home',
      status: 'marching',
    });
    state.marches.set(relief.id, relief);
    state.marches.set(own.id, own);
    api.turnDefectedReliefIntoAttack(1);
    assert.equal(relief.role, 'support');
    assert.equal(relief.supportSide, 'attacker');
    assert.equal(relief.status, 'marching');
    assert.equal(own.supportSide, 'defender');
    assert.equal(own.status, 'marching');
  });
});
