import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { normalizeConfig } from './config-defaults.js';
import { api, createRoomState, gate, roomContext } from './runtime.js';
import * as fortresses from './features/fortresses.js';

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
  api.engageFortressAt = () => {};
  api.canAffordCost = (uid, cost) => (state.roundResources.get(uid)?.money || 0) >= (Number(cost.money) || 0);
  api.payCost = (uid, cost) => {
    const row = state.roundResources.get(uid);
    row.money -= Number(cost.money) || 0;
    return true;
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
