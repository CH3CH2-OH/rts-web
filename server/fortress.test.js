import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { normalizeConfig } from './config-defaults.js';
import { api, createRoomState, gate, roomContext } from './runtime.js';
import './features/fortresses.js';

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
