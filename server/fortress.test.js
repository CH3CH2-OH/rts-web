import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { normalizeConfig } from './config-defaults.js';
import { api, createRoomState, gate, roomContext } from './runtime.js';
import * as fortresses from './features/fortresses.js';
import './features/marches.js';

const map = {
  width: 3,
  height: 2,
  cities: [{ id: 'c1', name: '甲', x: 1, y: 1 }],
  grid: [
    [0, 0, -1],
    [-1, 0, -1],
  ],
};

function withRoom(run) {
  const state = createRoomState();
  state.phase = 'playing';
  gate.fallbackState = state;
  api.roomMap = () => map;
  api.tileCodeAt = (row, x) => row[x];
  api.tileIndexOfCode = (code) => (code === 0 ? 0 : -1);
  api.factionRootUid = (uid) => uid;
  api.cfg = () => normalizeConfig({ fortress: { buildMoney: 100, absorb: 10, repairMoney: 50 } }, {});
  api.broadcastMarchState = () => {};
  api.broadcastResources = () => {};
  api.saveRoundSnapshotNow = () => {};
  api.roundPlayerList = () => [];
  api.sendTo = () => {};
  api.stockChangeEpochs = () => ({ economy: 0, garrison: 0 });
  api.canAffordCost = (uid, cost) => (state.roundResources.get(uid)?.money || 0) >= (Number(cost.money) || 0);
  api.payCost = (uid, cost) => {
    const row = state.roundResources.get(uid);
    row.money -= Number(cost.money) || 0;
    return true;
  };
  api.ensureRoundResources = (uid) => {
    let row = state.roundResources.get(uid);
    if (!row) {
      row = { money: 0, food: 0, troops: 0, honor: 0 };
      state.roundResources.set(uid, row);
    }
    return row;
  };
  return roomContext.run(state, () => run(state));
}

function player(uid) {
  const sent = [];
  return {
    uid,
    ws: { readyState: 1, send(raw) { sent.push(JSON.parse(raw)); } },
    sent,
  };
}

test('堡垒规则缺省为建造 100、兵力 10、修复 50', () => {
  const config = normalizeConfig({}, {});
  assert.deepEqual(config.fortress, { buildMoney: 100, absorb: 10, repairMoney: 50 });
});

test('堡垒规则按整数夹到范围内', () => {
  const config = normalizeConfig({
    fortress: { buildMoney: -5, absorb: 20000, repairMoney: 12.6 },
  }, {});
  assert.deepEqual(config.fortress, { buildMoney: 0, absorb: 9999, repairMoney: 13 });
});

test('堡垒记录写入对局快照，恢复后还在', () => {
  const rooms = fs.readFileSync(new URL('./features/rooms.js', import.meta.url), 'utf8');
  const resources = fs.readFileSync(new URL('./features/resources.js', import.meta.url), 'utf8');
  assert.match(rooms, /fortresses: typeof api\.fortressSnapshot === 'function' \? api\.fortressSnapshot\(\) : \[\]/);
  assert.match(rooms, /api\.restoreFortresses\(snap\.fortresses\)/);
  assert.equal(resources.split('state.fortresses.clear()').length - 1, 2);
  const state = createRoomState();
  gate.fallbackState = state;
  roomContext.run(state, () => {
    state.fortresses.set('0,1', { cityId: 'c1', x: 0, y: 1, absorbLeft: 4 });
    const snap = api.fortressSnapshot();
    assert.deepEqual(snap, [['0,1', { cityId: 'c1', x: 0, y: 1, absorbLeft: 4 }]]);
    state.fortresses.clear();
    api.restoreFortresses(snap);
    assert.equal(state.fortresses.get('0,1').absorbLeft, 4);
  });
});

test('在非核心领地格建造堡垒并扣钱', () => {
  withRoom((state) => {
    state.cityOwners.set('c1', 7);
    state.roundResources.set(7, { money: 150, food: 0, troops: 0, honor: 0 });
    const p = player(7);
    fortresses.wsHandlers['fortress-build'](p, { cityId: 'c1', x: 0, y: 0 });
    assert.equal(state.roundResources.get(7).money, 50);
    assert.equal(state.fortresses.get('0,0').absorbLeft, 10);
    assert.equal(p.sent.at(-1).ok, true);
  });
});

test('核心格、别人的城和兵力为 0 不能建造', () => {
  withRoom((state) => {
    state.cityOwners.set('c1', 7);
    state.roundResources.set(7, { money: 500, food: 0, troops: 0, honor: 0 });
    const p = player(7);
    fortresses.wsHandlers['fortress-build'](p, { cityId: 'c1', x: 1, y: 1 });
    fortresses.wsHandlers['fortress-build'](p, { cityId: 'c1', x: 2, y: 0 });
    assert.equal(state.fortresses.size, 0);
    api.cfg = () => normalizeConfig({ fortress: { absorb: 0 } }, {});
    fortresses.wsHandlers['fortress-build'](p, { cityId: 'c1', x: 0, y: 0 });
    assert.equal(state.fortresses.size, 0);
    assert.equal(state.roundResources.get(7).money, 500);
  });
});

test('拆除堡垒按两成折损退钱，交战中不能拆，同城按建造顺序命名', () => {
  withRoom((state) => {
    state.cityOwners.set('c1', 7);
    state.roundResources.set(7, { money: 0, food: 0, troops: 0, honor: 0 });
    state.fortresses.set('0,0', { cityId: 'c1', x: 0, y: 0, absorbLeft: 10, buildMoney: 100 });
    state.fortresses.set('2,0', { cityId: 'c1', x: 2, y: 0, absorbLeft: 10, buildMoney: 100 });
    assert.deepEqual(api.fortressPublic().map((row) => row.name), ['堡垒一', '堡垒二']);
    const p = player(7);
    fortresses.wsHandlers['fortress-demolish'](p, { cityId: 'c1', x: 0, y: 0 });
    assert.equal(state.fortresses.has('0,0'), false);
    assert.equal(state.roundResources.get(7).money, 80);
    assert.equal(api.fortressPublic()[0].name, '堡垒一');
    state.battles.set('b1', { fortress: true, fortressKey: '2,0' });
    fortresses.wsHandlers['fortress-demolish'](p, { cityId: 'c1', x: 2, y: 0 });
    assert.equal(state.fortresses.has('2,0'), true);
    assert.equal(state.roundResources.get(7).money, 80);
  });
});

test('修复按损失比例向上取整，交战中不能修', () => {
  withRoom((state) => {
    state.cityOwners.set('c1', 7);
    state.roundResources.set(7, { money: 80, food: 0, troops: 0, honor: 0 });
    state.fortresses.set('0,0', { cityId: 'c1', x: 0, y: 0, absorbLeft: 7 });
    const p = player(7);
    fortresses.wsHandlers['fortress-repair'](p, { cityId: 'c1', x: 0, y: 0 });
    assert.equal(state.roundResources.get(7).money, 65);
    assert.equal(state.fortresses.get('0,0').absorbLeft, 10);
    state.fortresses.get('0,0').absorbLeft = 6;
    state.battles.set('b1', { fortress: true, fortressKey: '0,0' });
    fortresses.wsHandlers['fortress-repair'](p, { cityId: 'c1', x: 0, y: 0 });
    assert.equal(state.fortresses.get('0,0').absorbLeft, 6);
    assert.equal(state.roundResources.get(7).money, 65);
  });
});

function standing(id, uid, cell, extra = {}) {
  return {
    id,
    uid,
    playerName: String(uid),
    role: 'move',
    status: 'marching',
    troops: 4,
    initialTroops: 4,
    target: { ...cell },
    from: { x: cell.x, y: cell.y + 1 },
    path: [{ x: cell.x, y: cell.y + 1 }, { ...cell }],
    stepMs: [1],
    startAt: Date.now() - 10,
    arriveAt: Date.now() - 9,
    battleId: '',
    ...extra,
  };
}

test('非友方走进堡垒格后按折损间隔抵消，还有兵就继续原路线', () => {
  withRoom((state) => {
    state.cityOwners.set('c1', 7);
    state.fortresses.set('0,0', { cityId: 'c1', x: 0, y: 0, absorbLeft: 2 });
    const now = Date.now();
    state.marches.set('a', standing('a', 8, { x: 0, y: 0 }, {
      troops: 4,
      path: [{ x: 0, y: 1 }, { x: 0, y: 0 }, { x: 1, y: 0 }],
      stepMs: [1000, 1000],
      startAt: now - 1000,
      arriveAt: now + 1000,
    }));
    api.roundPlayerList = () => [{ uid: 7, id: 'p7', name: '城主' }];
    assert.equal(api.tickFortressEntries(now), true);
    const battle = [...state.battles.values()][0];
    assert.equal(battle.fortress, true);
    assert.deepEqual(battle.defender, { uid: 7, id: 'p7', name: '城主' });
    assert.equal(api.battleCountsAt(battle, now + 1000).attacker, 3);
    assert.equal(api.battleCountsAt(battle, now + 1000).defenseLeft, 1);
    api.finishBattle(battle, 2, 0, now + 2000);
    assert.equal(state.fortresses.get('0,0').absorbLeft, 0);
    assert.equal(state.marches.get('a').status, 'marching');
    assert.equal(state.marches.get('a').troops, 2);
    assert.equal(state.marches.get('a').path[0].x, 0);
    assert.equal(state.marches.get('a').path.at(-1).x, 1);
  });
});

test('同时归零时部队消失，堡垒记为 0', () => {
  withRoom((state) => {
    state.cityOwners.set('c1', 7);
    state.fortresses.set('0,0', { cityId: 'c1', x: 0, y: 0, absorbLeft: 4 });
    const now = Date.now();
    state.marches.set('a', standing('a', 8, { x: 0, y: 0 }, {
      troops: 4,
      path: [{ x: 0, y: 0 }],
      stepMs: [],
      startAt: now,
      arriveAt: now,
    }));
    api.tickFortressEntries(now);
    const battle = [...state.battles.values()][0];
    api.finishBattle(battle, 0, 0, now + 4000);
    assert.equal(state.marches.has('a'), false);
    assert.equal(state.fortresses.get('0,0').absorbLeft, 0);
  });
});

test('友方和可抵消数为 0 不触发，第二支非友方并入攻方', () => {
  withRoom((state) => {
    state.cityOwners.set('c1', 7);
    state.fortresses.set('0,0', { cityId: 'c1', x: 0, y: 0, absorbLeft: 0 });
    const now = Date.now();
    state.marches.set('friend', standing('friend', 7, { x: 0, y: 0 }));
    assert.equal(api.tickFortressEntries(now), false);
    state.fortresses.get('0,0').absorbLeft = 5;
    state.marches.set('enemy', standing('enemy', 8, { x: 0, y: 0 }, { troops: 3 }));
    api.tickFortressEntries(now);
    state.marches.set('second', standing('second', 9, { x: 0, y: 0 }, { troops: 2 }));
    api.tickFortressEntries(now);
    assert.equal(state.battles.size, 1);
    const battle = [...state.battles.values()][0];
    assert.equal(battle.initialAttacker, 5);
    assert.equal(state.marches.get('friend').battleId || '', '');
  });
});

test('建成时格子上已有非友方就立刻打，离开后再走进会再打', () => {
  withRoom((state) => {
    state.cityOwners.set('c1', 7);
    state.fortresses.set('0,0', { cityId: 'c1', x: 0, y: 0, absorbLeft: 3 });
    const now = Date.now();
    state.marches.set('parked', standing('parked', 8, { x: 0, y: 0 }, {
      status: 'garrison',
      path: [{ x: 0, y: 0 }],
      stepMs: [],
      startAt: now,
      arriveAt: now,
    }));
    api.engageFortressAt(0, 0, now);
    assert.equal(state.battles.size, 1);
    const battle = [...state.battles.values()][0];
    api.finishBattle(battle, 1, 0, now);
    assert.equal(state.marches.get('parked').status, 'garrison');
    state.marches.get('parked').status = 'marching';
    state.marches.get('parked').path = [{ x: 0, y: 0 }, { x: 1, y: 0 }];
    state.marches.get('parked').stepMs = [1000];
    state.marches.get('parked').startAt = now;
    state.marches.get('parked').arriveAt = now + 1000;
    assert.equal(api.tickFortressEntries(now), false);
    state.marches.get('parked').path = [{ x: 1, y: 0 }, { x: 0, y: 0 }];
    state.marches.get('parked').from = { x: 1, y: 0 };
    state.marches.get('parked').fortressSeenKey = '';
    state.marches.get('parked').startAt = now - 1000;
    state.marches.get('parked').arriveAt = now;
    state.fortresses.get('0,0').absorbLeft = 3;
    assert.equal(api.tickFortressEntries(now), true);
  });
});

test('无主城的堡垒留在原格，占领后归新城主', () => {
  withRoom((state) => {
    state.fortresses.set('0,0', { cityId: 'c1', x: 0, y: 0, absorbLeft: 3 });
    assert.equal(api.fortressAt(0, 0).ownerUid, '');
    assert.equal(api.fortressFriendly({ uid: 8 }, api.fortressAt(0, 0).ownerUid), false);
    state.cityOwners.set('c1', 9);
    assert.equal(api.fortressAt(0, 0).ownerUid, 9);
    assert.equal(api.fortressFriendly({ uid: 9 }, 9), true);
  });
});
