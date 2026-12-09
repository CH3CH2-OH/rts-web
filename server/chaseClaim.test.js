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

test('无主城已有交战时，另一玩家攻到后加入攻方并带上兵种', () => {
  withRoom((state) => {
    api.pendingCityBreakOffer = () => null;
    api.cancelCapitalMoveOnCityAttack = () => {};
    api.cfg = () => ({ battleLossMs: 1000 });
    const now = Date.now();
    const battle = cityBattle({
      cityId: 'liangzhou',
      cityName: '凉州城',
      neutral: true,
      defender: { uid: null, id: 'NEUTRAL', name: '凉州城中立守军' },
      attacker: { uid: 345, id: 'p345', name: '345' },
      attackerMarchId: 'first',
      attackerSupportMarchIds: [],
      attackerTroops: 10,
      defenderTroops: 8,
      initialAttacker: 10,
      initialDefender: 8,
      attackerArmies: [{ marchId: 'first', initial: 10, unitType: 'infantry', joinedAt: now }],
      defenderArmies: [{ marchId: '', garrison: true, initial: 8, unitType: 'infantry', joinedAt: 0 }],
      startedAt: now,
      lossIntervalMs: 1000,
    });
    state.battles.set(battle.id, battle);
    state.marches.set('first', {
      id: 'first', uid: 345, playerId: 'p345', playerName: '345', role: 'attack', status: 'fighting',
      troops: 10, initialTroops: 10, unitType: 'infantry', battleId: battle.id,
    });
    const late = {
      id: 'late',
      uid: 234,
      playerId: 'p234',
      playerName: '234',
      role: 'attack',
      status: 'marching',
      troops: 6,
      initialTroops: 6,
      unitType: 'cavalry',
      targetCityId: 'liangzhou',
      targetCityName: '凉州城',
      target: { x: 1, y: 0 },
      battleId: '',
    };
    state.marches.set(late.id, late);
    api.startBattle(late, now);
    assert.equal(late.status, 'fighting');
    assert.equal(late.battleId, battle.id);
    assert.deepEqual(battle.parties || [], []);
    assert.deepEqual(battle.supportMarchIds, []);
    assert.ok(battle.attackerSupportMarchIds.includes('late'));
    const army = battle.attackerArmies.find((item) => item.marchId === 'late');
    assert.equal(army && army.unitType, 'cavalry');
    assert.equal(army && army.initial, 6);
  });
});

test('有主城已有交战时，另一势力直接攻打并进攻方', () => {
  withRoom((state) => {
    api.pendingCityBreakOffer = () => null;
    api.cancelCapitalMoveOnCityAttack = () => {};
    api.cfg = () => ({ battleLossMs: 1000 });
    const now = Date.now();
    const battle = cityBattle({
      neutral: false,
      defender: { uid: 2, id: 'p2', name: '城主' },
      attacker: { uid: 1, id: 'p1', name: '攻方' },
      attackerMarchId: 'first',
      attackerSupportMarchIds: [],
      attackerTroops: 10,
      defenderTroops: 8,
      initialAttacker: 10,
      initialDefender: 8,
      attackerArmies: [{ marchId: 'first', initial: 10, unitType: 'infantry', joinedAt: now }],
      defenderArmies: [{ marchId: '', garrison: true, initial: 8, unitType: 'infantry', joinedAt: 0 }],
      startedAt: now,
      lossIntervalMs: 1000,
    });
    state.battles.set(battle.id, battle);
    const late = {
      id: 'late',
      uid: 3,
      playerId: 'p3',
      playerName: '第三方',
      role: 'attack',
      status: 'marching',
      troops: 4,
      initialTroops: 4,
      unitType: 'archer',
      targetCityId: 'target',
      target: { x: 1, y: 0 },
      battleId: '',
    };
    state.marches.set(late.id, late);
    api.startBattle(late, now);
    assert.equal((battle.parties || []).length, 0);
    assert.equal((battle.supportMarchIds || []).includes('late'), false);
    assert.ok(battle.attackerSupportMarchIds.includes('late'));
    const army = battle.attackerArmies.find((item) => item.marchId === 'late');
    assert.equal(army && army.unitType, 'archer');
  });
});

function chaseOnto(state, battle, chase, targetId) {
  const cell = { x: 1, y: 0 };
  state.battles.set(battle.id, battle);
  state.marches.set(chase.id, {
    ...chase,
    role: 'chase',
    status: 'marching',
    chaseTargetId: targetId,
    path: [cell],
    from: cell,
    target: cell,
    battleId: '',
  });
  api.tickChases(Date.now(), { value: false });
}

test('追击攻方部队赶到后加入守方', () => {
  withRoom((state) => {
    api.cfg = () => ({ battleLossMs: 1000 });
    const now = Date.now();
    const battle = cityBattle({
      attackerMarchId: 'atk',
      attackerSupportMarchIds: [],
      supportMarchIds: [],
      attackerTroops: 8,
      defenderTroops: 8,
      initialAttacker: 8,
      initialDefender: 8,
      attackerArmies: [{ marchId: 'atk', initial: 8, unitType: 'infantry', joinedAt: now }],
      defenderArmies: [{ marchId: '', garrison: true, initial: 8, unitType: 'infantry', joinedAt: 0 }],
      startedAt: now,
      lossIntervalMs: 1000,
    });
    state.marches.set('atk', {
      id: 'atk', uid: 1, playerId: 'p1', playerName: '攻方', role: 'attack', status: 'fighting',
      troops: 8, battleId: battle.id, target: { x: 1, y: 0 },
    });
    chaseOnto(state, battle, {
      id: 'chase', uid: 3, playerId: 'p3', playerName: '追击', troops: 5, initialTroops: 5, unitType: 'cavalry',
    }, 'atk');
    assert.ok(battle.supportMarchIds.includes('chase'));
    assert.equal(battle.attackerSupportMarchIds.includes('chase'), false);
    assert.equal((battle.parties || []).length, 0);
  });
});

test('追击守方驰援赶到后加入攻方', () => {
  withRoom((state) => {
    api.cfg = () => ({ battleLossMs: 1000 });
    const now = Date.now();
    const battle = cityBattle({
      attackerMarchId: 'atk',
      attackerSupportMarchIds: [],
      supportMarchIds: ['relief'],
      attackerTroops: 8,
      defenderTroops: 12,
      initialAttacker: 8,
      initialDefender: 12,
      attackerArmies: [{ marchId: 'atk', initial: 8, unitType: 'infantry', joinedAt: now }],
      defenderArmies: [
        { marchId: '', garrison: true, initial: 8, unitType: 'infantry', joinedAt: 0 },
        { marchId: 'relief', initial: 4, unitType: 'archer', joinedAt: now },
      ],
      startedAt: now,
      lossIntervalMs: 1000,
    });
    state.marches.set('atk', {
      id: 'atk', uid: 1, playerId: 'p1', playerName: '攻方', role: 'attack', status: 'fighting',
      troops: 8, battleId: battle.id, target: { x: 1, y: 0 },
    });
    state.marches.set('relief', {
      id: 'relief', uid: 2, playerId: 'p2', playerName: '守方', role: 'support', supportSide: 'defender',
      status: 'fighting', troops: 4, battleId: battle.id, target: { x: 1, y: 0 },
    });
    chaseOnto(state, battle, {
      id: 'chase', uid: 3, playerId: 'p3', playerName: '追击', troops: 5, initialTroops: 5, unitType: 'cavalry',
    }, 'relief');
    assert.ok(battle.attackerSupportMarchIds.includes('chase'));
    assert.equal(battle.supportMarchIds.includes('chase'), false);
    assert.equal((battle.parties || []).length, 0);
    const army = battle.attackerArmies.find((item) => item.marchId === 'chase');
    assert.equal(army && army.unitType, 'cavalry');
  });
});
