import assert from 'node:assert/strict';
import test from 'node:test';
import { pickOwnedLordId } from './features/lords.js';

test('倒计时结束时从该玩家拥有的主公里随机指定一位', () => {
  assert.equal(pickOwnedLordId([]), 0);
  assert.equal(pickOwnedLordId([4, 9], () => 0), 4);
  assert.equal(pickOwnedLordId([4, 9], () => 0.99), 9);
  assert.equal(pickOwnedLordId([4, 4, 9], () => 0), 4);
});
