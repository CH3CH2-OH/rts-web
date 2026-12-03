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

test('额外城防单独成条，和普通城防一样铺满总长度', () => {
  const extra = defenseBarBlocks(2, 100, 4);
  const wall = defenseBarBlocks(3, 100, 4);
  const span = (blocks) => blocks[blocks.length - 1].x + blocks[blocks.length - 1].w;
  assert.equal(extra.length, 2);
  assert.equal(wall.length, 3);
  assert.ok(Math.abs(span(extra) - 100) < 1e-9);
  assert.ok(Math.abs(span(wall) - 100) < 1e-9);
});
