import test from 'node:test';
import assert from 'node:assert/strict';
import { meleeStartRemainMinutes } from './meleeStart.js';

const started = 1_000_000;

test('定时关闭为 0 时不显示鏖战倒计时', () => {
  assert.equal(meleeStartRemainMinutes(0, started, started), null);
  assert.equal(meleeStartRemainMinutes(null, started, started), null);
});

test('没有开局时间时不显示', () => {
  assert.equal(meleeStartRemainMinutes(60000, 0, started), null);
});

test('按剩余真实时间向上取整到分钟', () => {
  assert.equal(meleeStartRemainMinutes(90_000, started, started), 2);
  assert.equal(meleeStartRemainMinutes(60_000, started, started + 1), 1);
  assert.equal(meleeStartRemainMinutes(120_000, started, started + 60_000), 1);
});

test('到达定时关闭后不再显示', () => {
  assert.equal(meleeStartRemainMinutes(60_000, started, started + 60_000), null);
  assert.equal(meleeStartRemainMinutes(60_000, started, started + 90_000), null);
});
