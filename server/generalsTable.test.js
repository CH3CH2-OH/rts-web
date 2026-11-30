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

test('the fifth draw is purple when the four-star pity is 5', () => {
  const rolled = rollDraws(5, 0, () => 0, undefined, 20, 0, 5);
  assert.equal(rolled.results[4].rarity, 'purple');
  assert.equal(rolled.results.slice(0, 4).every((general) => general.rarity === 'white'), true);
  assert.equal(rolled.pity, 5);
  assert.equal(rolled.pityStar4, 0);
});

test('five-star pity wins when both counters are due', () => {
  const rolled = rollDraws(1, 19, () => 0, undefined, 20, 4, 5);
  assert.equal(rolled.results[0].rarity, 'orange');
  assert.equal(rolled.pity, 0);
  assert.equal(rolled.pityStar4, 0);
});

test('draws use the configured star pools', () => {
  const pools = {
    orange: [{ id: 'sun-wu', name: '孙武', rarity: 'orange' }],
    purple: [{ id: 'deng-ai', name: '邓艾', rarity: 'purple' }],
    blue: [{ id: 'zao-zhi', name: '枣祗', rarity: 'blue' }],
    green: [],
    white: [],
  };
  const forced = rollDraws(1, 19, () => 0, undefined, 20, 0, 5, pools);
  assert.equal(forced.results[0].id, 'sun-wu');
  const weights = { white: 0, green: 0, blue: 1, purple: 0, orange: 0 };
  const rolled = rollDraws(1, 0, () => 0, weights, 20, 0, 5, pools);
  assert.equal(rolled.results[0].id, 'zao-zhi');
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
