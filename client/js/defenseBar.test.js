import test from 'node:test';
import assert from 'node:assert/strict';
import { defenseBarBlocks } from './defenseBar.js';

test('城防为 0 时不显示城防条', () => {
  assert.deepEqual(defenseBarBlocks(0, 90, 4), []);
  assert.deepEqual(defenseBarBlocks(-2, 90, 4), []);
});

test('城防点数决定块数，总长度不变', () => {
  const five = defenseBarBlocks(5, 100, 4);
  const four = defenseBarBlocks(4, 100, 4);
  assert.equal(five.length, 5);
  assert.equal(four.length, 4);
  const span = (blocks) => blocks[blocks.length - 1].x + blocks[blocks.length - 1].w;
  assert.ok(Math.abs(span(five) - 100) < 1e-9);
  assert.ok(Math.abs(span(four) - 100) < 1e-9);
  assert.ok(four[0].w > five[0].w);
  for (let i = 1; i < five.length; i += 1) {
    assert.ok(Math.abs(five[i].w - five[0].w) < 1e-9);
  }
});
