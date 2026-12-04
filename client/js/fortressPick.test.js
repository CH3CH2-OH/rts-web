import test from 'node:test';
import assert from 'node:assert/strict';
import { fortressCellAllowed } from './fortressPick.js';

test('只有当前城还没有堡垒的非核心格可以建造', () => {
  assert.equal(fortressCellAllowed({ cityIndex: 1, targetIndex: 1, core: false, occupied: false }), true);
  assert.equal(fortressCellAllowed({ cityIndex: 1, targetIndex: 1, core: true, occupied: false }), false);
  assert.equal(fortressCellAllowed({ cityIndex: 2, targetIndex: 1, core: false, occupied: false }), false);
  assert.equal(fortressCellAllowed({ cityIndex: 1, targetIndex: 1, core: false, occupied: true }), false);
  assert.equal(fortressCellAllowed(null), false);
});
