import test from 'node:test';
import assert from 'node:assert/strict';
import { api, createRoomState, gate, roomContext } from './runtime.js';
import './features/marches.js';

const map = {
  width: 3,
  height: 3,
  cities: [{ id: 'c1', name: '甲', x: 1, y: 1 }],
  grid: [
    '0000..',
    '0000..',
    '......',
  ],
};

function march(id, uid, cell, extra = {}) {
  return {
    id,
    uid,
    playerId: uid,
    playerName: uid,
    color: '#3fe0c8',
    role: 'move',
    status: 'garrison',
    troops: 4,
    target: { ...cell },
    from: { ...cell },
    path: [{ ...cell }],
    battleId: '',
    ...extra,
  };
}

function withRoom(run) {
  const state = createRoomState();
  state.phase = 'playing';
  gate.fallbackState = state;
  api.roomMap = () => map;
  api.mapCities = () => map.cities;
  api.tileCodeAt = (row, x) => String(row || '').slice(x * 2, x * 2 + 2);
  api.tileIndexOfCode = (code) => {
    if (!code || code === '..' || code === '.') return -1;
    const n = parseInt(code, 16);
    return Number.isInteger(n) && n >= 0 && n < 256 ? n : -1;
  };
  api.factionRootUid = (uid) => uid;
  api.roundPlayerList = () => [];
  api.sendTo = () => {};
  api.broadcastResources = () => {};
  api.saveRoundSnapshotNow = () => {};
  api.stockChangeEpochs = () => ({ economy: 0, garrison: 0 });
  api.cfg = () => ({ battleLossMs: 1000, marchMsPerTile: 1000, marchInsideMsPerTile: 100 });
  return roomContext.run(state, () => run(state));
}

test('非己方部队停在同一个空格就交战，追击和返程也算', () => {
  withRoom((state) => {
    const now = Date.now();
    const cell = { x: 1, y: 0 };
    state.marches.set('a', march('a', 'p1', cell, { role: 'chase', status: 'marching' }));
    state.marches.set('b', march('b', 'p2', cell, { role: 'attack', status: 'returning', returnPath: [{ ...cell }] }));
    assert.equal(api.tickNonCoreEncounters(now), true);
    assert.equal(state.battles.size, 1);
    const battle = [...state.battles.values()][0];
    assert.equal(battle.field, true);
    assert.equal(battle.encounter, true);
    assert.deepEqual(battle.target, cell);
    assert.equal(state.marches.get('a').status, 'fighting');
    assert.equal(state.marches.get('b').status, 'fighting');
  });
});

test('同一空格上的多支驻军合成一场，按攻城规则每拍只交手一对', () => {
  withRoom((state) => {
    const now = Date.now();
    const cell = { x: 1, y: 0 };
    const types = ['infantry', 'archer', 'cavalry'];
    for (const type of types) {
      state.marches.set(`a-${type}`, march(`a-${type}`, 'p1', cell, { unitType: type, troops: 1, playerName: '甲' }));
      state.marches.set(`b-${type}`, march(`b-${type}`, 'p2', cell, { unitType: type, troops: 10, playerName: '乙' }));
    }
    assert.equal(api.tickNonCoreEncounters(now), true);
    assert.equal(state.battles.size, 1);
    const battle = [...state.battles.values()][0];
    assert.equal(battle.encounter, true);
    assert.equal(battle.attackerArmies.length, 3);
    assert.equal(battle.defenderArmies.length, 3);
    for (const type of types) {
      assert.equal(state.marches.get(`a-${type}`).battleId, battle.id);
      assert.equal(state.marches.get(`b-${type}`).battleId, battle.id);
    }
    const counts = api.battleCountsAt(battle, now + 1000);
    assert.ok(counts.attacker >= 1 && counts.attacker <= 2);
    assert.ok(counts.defender >= 28 && counts.defender <= 29);
    api.finishBattle(battle, 3, 0, now);
    for (const type of types) {
      const own = state.marches.get(`a-${type}`);
      assert.equal(own.status, 'garrison');
      assert.equal(own.troops, 1);
      assert.equal(own.battleId, '');
      assert.equal(state.marches.has(`b-${type}`), false);
    }
  });
});

test('同一势力停在同一个空格不开战', () => {
  withRoom((state) => {
    const cell = { x: 0, y: 0 };
    state.marches.set('a', march('a', 'p1', cell));
    state.marches.set('b', march('b', 'p1', cell));
    assert.equal(api.tickNonCoreEncounters(Date.now()), false);
    assert.equal(state.battles.size, 0);
  });
});

test('追击途中在空格遇上非己方部队，打完还有兵就继续追原目标', () => {
  withRoom((state) => {
    api.relationProfile = () => null;
    const now = Date.now();
    const meet = { x: 1, y: 0 };
    const goal = { x: 0, y: 0 };
    state.marches.set('chase', march('chase', 'p1', meet, {
      role: 'chase',
      status: 'marching',
      troops: 5,
      chaseTargetId: 'goal',
      chaseTargetPlayerName: 'p3',
      baseSpeedMs: 1000,
    }));
    state.marches.set('block', march('block', 'p2', meet, { troops: 2 }));
    state.marches.set('goal', march('goal', 'p3', goal, {
      role: 'attack',
      status: 'marching',
      troops: 6,
      playerName: 'p3',
      chasedBy: ['chase'],
    }));
    assert.equal(api.tickNonCoreEncounters(now), true);
    const chase = state.marches.get('chase');
    assert.equal(chase.status, 'fighting');
    assert.equal(chase.resumeChaseTargetId, 'goal');
    assert.equal(chase.chaseTargetId, '');
    assert.deepEqual(state.marches.get('goal').chasedBy, []);
    const battle = [...state.battles.values()][0];
    assert.equal(battle.encounter, true);
    api.finishBattle(battle, 3, 0, now);
    const after = state.marches.get('chase');
    assert.equal(after.status, 'marching');
    assert.equal(after.role, 'chase');
    assert.equal(after.chaseTargetId, 'goal');
    assert.equal(after.troops, 3);
    assert.equal(after.battleId, '');
    assert.ok(state.marches.get('goal').chasedBy.includes('chase'));
    assert.equal(state.marches.has('block'), false);
    assert.equal(after.target.x, goal.x);
    assert.equal(after.target.y, goal.y);
  });
});

test('追击途中打光了就不再追', () => {
  withRoom((state) => {
    const now = Date.now();
    const meet = { x: 1, y: 0 };
    state.marches.set('chase', march('chase', 'p1', meet, {
      role: 'chase',
      status: 'marching',
      troops: 1,
      chaseTargetId: 'goal',
    }));
    state.marches.set('block', march('block', 'p2', meet, { troops: 4 }));
    state.marches.set('goal', march('goal', 'p3', { x: 0, y: 0 }, {
      status: 'marching',
      chasedBy: ['chase'],
    }));
    assert.equal(api.tickNonCoreEncounters(now), true);
    const battle = [...state.battles.values()][0];
    api.finishBattle(battle, 0, 3, now);
    assert.equal(state.marches.has('chase'), false);
    assert.deepEqual(state.marches.get('goal').chasedBy, []);
    assert.equal(state.marches.get('block').status, 'garrison');
  });
});

test('追上追击目标本身时不把这场当成途中遭遇后继续追', () => {
  withRoom((state) => {
    const now = Date.now();
    const cell = { x: 1, y: 0 };
    state.marches.set('chase', march('chase', 'p1', cell, {
      role: 'chase',
      status: 'marching',
      chaseTargetId: 'goal',
      chaseTargetPlayerName: 'p2',
    }));
    state.marches.set('goal', march('goal', 'p2', cell, {
      status: 'marching',
      chasedBy: ['chase'],
    }));
    assert.equal(api.startFieldBattle(
      state.marches.get('chase'),
      state.marches.get('goal'),
      cell,
      now,
      false,
    ), true);
    assert.equal(state.marches.get('chase').resumeChaseTargetId || '', '');
    assert.equal(state.marches.get('chase').chaseTargetId, '');
    assert.deepEqual(state.marches.get('goal').chasedBy, []);
  });
});

test('空格上先遇到的是对方部队时，追击方打赢也继续追', () => {
  withRoom((state) => {
    api.relationProfile = () => null;
    const now = Date.now();
    const meet = { x: 1, y: 0 };
    state.marches.set('block', march('block', 'p2', meet, { troops: 2 }));
    state.marches.set('chase', march('chase', 'p1', meet, {
      role: 'chase',
      status: 'marching',
      troops: 5,
      chaseTargetId: 'goal',
      chaseTargetPlayerName: 'p3',
      baseSpeedMs: 1000,
    }));
    state.marches.set('goal', march('goal', 'p3', { x: 0, y: 0 }, {
      status: 'marching',
      playerName: 'p3',
      chasedBy: ['chase'],
    }));
    assert.equal(api.tickNonCoreEncounters(now), true);
    const battle = [...state.battles.values()][0];
    assert.equal(battle.defenderMarchId, 'chase');
    api.finishBattle(battle, 0, 3, now);
    const after = state.marches.get('chase');
    assert.equal(after.status, 'marching');
    assert.equal(after.chaseTargetId, 'goal');
    assert.equal(after.troops, 3);
  });
});

test('被追击途中撞上的行军部队打完还有兵就继续行军', () => {
  withRoom((state) => {
    api.relationProfile = () => null;
    const now = Date.now();
    const meet = { x: 1, y: 0 };
    const dest = { x: 0, y: 1 };
    state.marches.set('block', march('block', 'p2', meet, {
      role: 'move',
      status: 'marching',
      troops: 4,
      target: { ...dest },
      path: [{ ...meet }],
      startAt: now,
      arriveAt: now + 60000,
      targetCityName: '空地',
      baseSpeedMs: 1000,
    }));
    state.marches.set('chase', march('chase', 'p1', meet, {
      role: 'chase',
      status: 'marching',
      troops: 1,
      chaseTargetId: 'goal',
      baseSpeedMs: 1000,
    }));
    state.marches.set('goal', march('goal', 'p3', { x: 0, y: 0 }, {
      status: 'marching',
      chasedBy: ['chase'],
    }));
    assert.equal(api.tickNonCoreEncounters(now), true);
    const battle = [...state.battles.values()][0];
    assert.equal(battle.attackerMarchId, 'block');
    api.finishBattle(battle, 3, 0, now);
    const after = state.marches.get('block');
    assert.equal(after.status, 'marching');
    assert.equal(after.troops, 3);
    assert.equal(after.target.x, dest.x);
    assert.equal(after.target.y, dest.y);
    assert.equal(state.marches.has('chase'), false);
  });
});

test('被追上的行军或返程部队打完还有兵就接着原来的路走', () => {
  withRoom((state) => {
    api.relationProfile = () => null;
    const now = Date.now();
    const meet = { x: 1, y: 0 };
    const dest = { x: 0, y: 1 };
    const chaser = march('chase', 'p1', meet, {
      role: 'chase',
      status: 'marching',
      troops: 2,
      chaseTargetId: 'goal',
      baseSpeedMs: 1000,
    });
    const goal = march('goal', 'p2', meet, {
      role: 'move',
      status: 'marching',
      troops: 5,
      target: { ...dest },
      path: [{ ...meet }, { ...dest }],
      targetCityName: '空地',
      baseSpeedMs: 1000,
      chasedBy: ['chase'],
    });
    state.marches.set(chaser.id, chaser);
    state.marches.set(goal.id, goal);
    assert.equal(api.startFieldBattle(chaser, goal, meet, now, false), true);
    api.finishBattle([...state.battles.values()][0], 0, 3, now);
    const marched = state.marches.get('goal');
    assert.equal(marched.status, 'marching');
    assert.equal(marched.troops, 3);
    assert.equal(marched.target.x, dest.x);
    assert.equal(marched.target.y, dest.y);

    const back = march('back', 'p1', meet, {
      role: 'chase',
      status: 'marching',
      troops: 1,
      chaseTargetId: 'home',
      baseSpeedMs: 1000,
    });
    const home = march('home', 'p4', meet, {
      role: 'attack',
      status: 'returning',
      troops: 4,
      home: { x: 0, y: 0 },
      returnPath: [{ ...meet }, { x: 0, y: 0 }],
      baseSpeedMs: 1000,
      chasedBy: ['back'],
    });
    state.marches.set(back.id, back);
    state.marches.set(home.id, home);
    assert.equal(api.startFieldBattle(back, home, meet, now, false), true);
    api.finishBattle([...state.battles.values()][0], 0, 3, now);
    const returning = state.marches.get('home');
    assert.equal(returning.status, 'returning');
    assert.equal(returning.troops, 3);
    assert.equal(state.marches.has('back'), false);
  });
});

test('追击走过一半仍在上一格时，不和下一格的部队交战', () => {
  withRoom((state) => {
    const now = Date.now();
    const from = { x: 0, y: 0 };
    const meet = { x: 1, y: 0 };
    const goal = { x: 1, y: 1 };
    state.marches.set('chase', march('chase', 'p1', from, {
      role: 'chase',
      status: 'marching',
      troops: 4,
      chaseTargetId: 'goal',
      path: [{ ...from }, { ...meet }, { ...goal }],
      target: { ...goal },
      startAt: now - 200,
      arriveAt: now - 200 + 500,
      stepMs: [250, 250],
      baseSpeedMs: 250,
    }));
    state.marches.set('block', march('block', 'p2', meet, { troops: 3 }));
    state.marches.set('goal', march('goal', 'p3', goal, {
      status: 'marching',
      path: [{ ...goal }],
      chasedBy: ['chase'],
    }));
    api.tickChases(now, { value: false });
    assert.equal(state.battles.size, 0);
    assert.equal(state.marches.get('chase').status, 'marching');
  });
});

test('追击进入下一格空地时就和那里的非己方部队交战', () => {
  withRoom((state) => {
    const now = Date.now();
    const from = { x: 0, y: 0 };
    const meet = { x: 1, y: 0 };
    const goal = { x: 1, y: 1 };
    state.marches.set('chase', march('chase', 'p1', from, {
      role: 'chase',
      status: 'marching',
      troops: 4,
      chaseTargetId: 'goal',
      path: [{ ...from }, { ...meet }, { ...goal }],
      target: { ...goal },
      startAt: now - 250,
      arriveAt: now - 250 + 500,
      stepMs: [250, 250],
      baseSpeedMs: 250,
    }));
    state.marches.set('block', march('block', 'p2', meet, { troops: 3 }));
    state.marches.set('goal', march('goal', 'p3', goal, {
      status: 'marching',
      path: [{ ...goal }],
      chasedBy: ['chase'],
    }));
    api.tickChases(now, { value: false });
    assert.equal(state.battles.size, 1);
    const battle = [...state.battles.values()][0];
    assert.equal(battle.encounter, true);
    assert.deepEqual(battle.target, meet);
    const ids = [battle.attackerMarchId, battle.defenderMarchId].sort();
    assert.deepEqual(ids, ['block', 'chase']);
    assert.equal(state.marches.get('chase').resumeChaseTargetId, 'goal');
  });
});

test('追击还没进入下一格时，即使下一格已有非己方部队也不交战', () => {
  withRoom((state) => {
    const now = Date.now();
    const from = { x: 0, y: 0 };
    const meet = { x: 1, y: 0 };
    const goal = { x: 1, y: 1 };
    state.marches.set('chase', march('chase', 'p1', from, {
      role: 'chase',
      status: 'marching',
      troops: 4,
      chaseTargetId: 'goal',
      path: [{ ...from }, { ...meet }, { ...goal }],
      target: { ...goal },
      startAt: now,
      arriveAt: now + 500,
      stepMs: [250, 250],
    }));
    state.marches.set('block', march('block', 'p2', meet, { troops: 3 }));
    state.marches.set('goal', march('goal', 'p3', goal, {
      status: 'marching',
      path: [{ ...goal }],
      chasedBy: ['chase'],
    }));
    api.tickChases(now, { value: false });
    assert.equal(state.battles.size, 0);
    assert.equal(state.marches.get('block').status, 'garrison');
  });
});

test('采样跨过中间空地时，仍然和那一格的非己方部队交战', async () => {
  await withRoom(async (state) => {
    const from = { x: 0, y: 0 };
    const meet = { x: 1, y: 0 };
    const goal = { x: 1, y: 1 };
    const start = Date.now();
    state.marches.set('chase', march('chase', 'p1', from, {
      role: 'chase',
      status: 'marching',
      troops: 4,
      chaseTargetId: 'goal',
      path: [{ ...from }, { ...meet }, { ...goal }],
      target: { ...goal },
      startAt: start,
      arriveAt: start + 500,
      stepMs: [250, 250],
      baseSpeedMs: 250,
    }));
    state.marches.set('block', march('block', 'p2', meet, { troops: 3 }));
    state.marches.set('goal', march('goal', 'p3', goal, {
      status: 'marching',
      path: [{ ...goal }],
      chasedBy: ['chase'],
    }));
    api.tickMarchEngine();
    assert.equal(state.battles.size, 0);
    await new Promise((resolve) => setTimeout(resolve, 520));
    api.tickMarchEngine();
    assert.equal(state.battles.size, 1);
    const battle = [...state.battles.values()][0];
    assert.equal(battle.encounter, true);
    assert.deepEqual(battle.target, meet);
    assert.equal(state.marches.get('chase').resumeChaseTargetId, 'goal');
  });
});

test('下一格是同一势力或城池核心时不提前交战', () => {
  withRoom((state) => {
    const now = Date.now();
    const from = { x: 0, y: 0 };
    const meet = { x: 1, y: 0 };
    const goal = { x: 1, y: 1 };
    state.marches.set('chase', march('chase', 'p1', from, {
      role: 'chase',
      status: 'marching',
      troops: 4,
      chaseTargetId: 'goal',
      path: [{ ...from }, { ...meet }, { ...goal }],
      target: { ...goal },
      startAt: now,
      arriveAt: now + 500,
      stepMs: [250, 250],
    }));
    state.marches.set('friend', march('friend', 'p1', meet, { troops: 3 }));
    state.marches.set('goal', march('goal', 'p3', goal, {
      status: 'garrison',
      path: [{ ...goal }],
      chasedBy: ['chase'],
    }));
    api.tickChases(now, { value: false });
    assert.equal(state.battles.size, 0);

    const core = { x: 1, y: 1 };
    const chase = state.marches.get('chase');
    chase.path = [{ ...meet }, { ...core }];
    chase.from = { ...meet };
    chase.target = { ...goal };
    chase.startAt = now;
    chase.arriveAt = now + 250;
    chase.stepMs = [250];
    chase.chaseTargetId = 'goal';
    state.marches.set('core', march('core', 'p2', core, { troops: 5, status: 'garrison' }));
    api.tickChases(now, { value: false });
    assert.notEqual(state.marches.get('core').status, 'fighting');
  });
});

test('人在核心格上的行军不因为同格触发野外遭遇', () => {
  withRoom((state) => {
    const core = { x: 1, y: 1 };
    state.marches.set('a', march('a', 'p1', core, { role: 'attack', status: 'marching' }));
    state.marches.set('b', march('b', 'p2', core, { role: 'attack', status: 'marching' }));
    assert.equal(api.tickNonCoreEncounters(Date.now()), false);
    assert.equal(state.battles.size, 0);
  });
});

test('攻城部队在空格打完守军还有兵就继续攻打目标城', () => {
  withRoom((state) => {
    api.mapCities = () => map.cities;
    const now = Date.now();
    const meet = { x: 1, y: 0 };
    const core = { x: 1, y: 1 };
    state.marches.set('atk', march('atk', 'p1', meet, {
      role: 'attack',
      status: 'marching',
      troops: 5,
      targetCityId: 'c1',
      targetCityName: '甲',
      target: { ...core },
      path: [{ ...meet }, { ...core }],
      startAt: now,
      arriveAt: now + 60000,
      baseSpeedMs: 1000,
    }));
    state.marches.set('def', march('def', 'p2', meet, { troops: 2, status: 'garrison' }));
    assert.equal(api.tickNonCoreEncounters(now), true);
    const battle = [...state.battles.values()][0];
    assert.equal(battle.encounter, true);
    assert.equal(battle.attackerMarchId, 'atk');
    api.finishBattle(battle, 3, 0, now);
    const after = state.marches.get('atk');
    assert.equal(after.status, 'marching');
    assert.equal(after.role, 'attack');
    assert.equal(after.troops, 3);
    assert.equal(after.targetCityId, 'c1');
    assert.equal(after.target.x, core.x);
    assert.equal(after.target.y, core.y);
    assert.equal(after.battleId, '');
    assert.equal(state.marches.has('def'), false);
    state.marches.delete('atk');

    state.marches.set('def2', march('def2', 'p2', meet, { troops: 2, status: 'garrison' }));
    state.marches.set('atk2', march('atk2', 'p1', meet, {
      role: 'attack',
      status: 'marching',
      troops: 5,
      targetCityId: 'c1',
      targetCityName: '甲',
      target: { ...core },
      path: [{ ...meet }, { ...core }],
      startAt: now,
      arriveAt: now + 60000,
      baseSpeedMs: 1000,
    }));
    assert.equal(api.tickNonCoreEncounters(now), true);
    const swapped = [...state.battles.values()][0];
    assert.equal(swapped.defenderMarchId, 'atk2');
    api.finishBattle(swapped, 0, 3, now);
    const second = state.marches.get('atk2');
    assert.equal(second.status, 'marching');
    assert.equal(second.role, 'attack');
    assert.equal(second.troops, 3);
    assert.equal(second.target.x, core.x);
    assert.equal(second.target.y, core.y);
    assert.equal(state.marches.has('def2'), false);
  });
});
