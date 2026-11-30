import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultDrawRates, normalizeDrawRates, pickWeightedId } from './drawRates.js';

test('defaults keep the current general rates and even NPC qualities', () => {
  const rates = defaultDrawRates();
  assert.deepEqual(rates.generals, { white: 45, green: 30, blue: 15, purple: 8, orange: 2 });
  assert.equal(rates.pityMax, 20);
  assert.equal(normalizeDrawRates(rates).ok, true);
});

test('normalize rejects an all-zero quality row', () => {
  const rates = defaultDrawRates();
  rates.npc = { N: 0, R: 0, SR: 0, SSR: 0 };
  const parsed = normalizeDrawRates(rates);
  assert.equal(parsed.ok, false);
});

test('pickWeightedId follows the weights', () => {
  const id = pickWeightedId([
    { id: 'N', weight: 0 },
    { id: 'SSR', weight: 1 },
  ], () => 0);
  assert.equal(id, 'SSR');
});
