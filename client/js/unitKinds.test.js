import test from 'node:test';
import assert from 'node:assert/strict';
import { cityTroopLines, garrisonSendRows, marchKindLabel } from './unitKinds.js';

test('城池行和出征行按步兵、弓兵、骑兵列出人数', () => {
  assert.deepEqual(cityTroopLines({
    inside: { infantry: 2, archer: 0, cavalry: 5 },
    outside: { infantry: 0, archer: 0, cavalry: 0 },
  }).map((row) => row.label), [
    '城内步兵', '城内弓兵', '城内骑兵', '城外步兵', '城外弓兵', '城外骑兵',
  ]);
  assert.deepEqual(garrisonSendRows({ infantry: 2, archer: 0, cavalry: 5 }).map((row) => row.unitType), [
    'infantry', 'archer', 'cavalry',
  ]);
  assert.equal(marchKindLabel('archer'), '弓兵');
});
