import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeBotRoster, rosterEntryForIndex } from './botRoster.js';

test('an empty or missing roster stays empty', () => {
  assert.deepEqual(normalizeBotRoster(null).roster, []);
  assert.deepEqual(normalizeBotRoster({}).roster, []);
  assert.equal(normalizeBotRoster([]).ok, true);
});

test('roster keeps at most twelve named brains', () => {
  const raw = Array.from({ length: 13 }, (_, i) => ({
    name: `甲${i + 1}`,
    brain: i === 1 ? 'weights' : 'scheme',
    schemeId: 'hold',
  }));
  const parsed = normalizeBotRoster(raw);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.roster.length, 12);
  assert.equal(parsed.roster[1].brain, 'weights');
  assert.equal(parsed.roster[1].schemeId, '');
  assert.equal(parsed.roster[0].schemeId, 'hold');
});

test('a bad brain falls back when seating by index', () => {
  const parsed = normalizeBotRoster([{ name: '关羽', brain: 'llm', schemeId: 'rush' }]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.roster[0].brain, '');
  const seated = rosterEntryForIndex(parsed.roster, 0, { schemeId: 'default' });
  assert.deepEqual(seated, { name: '关羽', brain: 'scheme', schemeId: 'default' });
  const missing = rosterEntryForIndex(parsed.roster, 3, { schemeId: 'hold' });
  assert.deepEqual(missing, { name: '机器人4', brain: 'scheme', schemeId: 'hold' });
});
