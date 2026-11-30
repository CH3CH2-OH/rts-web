import assert from 'node:assert/strict';
import test from 'node:test';
import { PITY_MAX, rollDraws } from './generalsTable.js';

test('twenty draws without an orange force the last one orange', () => {
  const rolled = rollDraws(PITY_MAX, 0, () => 0);
  assert.equal(rolled.results.length, 20);
  assert.equal(rolled.results[19].rarity, 'orange');
  assert.equal(rolled.results.slice(0, 19).every((general) => general.rarity !== 'orange'), true);
  assert.equal(rolled.pity, 0);
});

test('an early orange resets the pity counter', () => {
  let calls = 0;
  const random = () => {
    calls += 1;
    return calls === 1 ? 0.99 : 0;
  };
  const rolled = rollDraws(2, 0, random);
  assert.equal(rolled.results[0].rarity, 'orange');
  assert.equal(rolled.results[1].rarity, 'white');
  assert.equal(rolled.pity, 1);
});
