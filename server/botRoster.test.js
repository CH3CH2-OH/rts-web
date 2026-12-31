import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeBotRoster, rosterEntryForIndex } from './botRoster.js';

test('an empty or missing roster stays empty', () => {
  assert.deepEqual(normalizeBotRoster(null).roster, []);
  assert.deepEqual(normalizeBotRoster({}).roster, []);
  assert.equal(normalizeBotRoster([]).ok, true);
});

test('roster keeps at most twelve named styles', () => {
  const raw = Array.from({ length: 13 }, (_, i) => ({
    name: `甲${i + 1}`,
    style: i === 1 ? 'aggressive' : 'steady',
  }));
  const parsed = normalizeBotRoster(raw);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.roster.length, 12);
  assert.equal(parsed.roster[1].style, 'aggressive');
  assert.equal(parsed.roster[0].style, 'steady');
});

test('a bad style falls back when seating by index', () => {
  const parsed = normalizeBotRoster([{ name: '关羽', style: 'llm' }]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.roster[0].style, 'steady');
  const seated = rosterEntryForIndex(parsed.roster, 0);
  assert.deepEqual(seated, { name: '关羽', style: 'steady' });
  const missing = rosterEntryForIndex(parsed.roster, 3);
  assert.deepEqual(missing, { name: '机器人4', style: 'steady' });
});

test('roster keeps style and ignores old brain field for new seats', () => {
  const parsed = normalizeBotRoster([
    { name: '张角', style: 'aggressive', brain: 'scheme', schemeId: 'hold' },
    { name: '陈平', brain: 'weights' },
  ]);
  assert.equal(parsed.roster[0].style, 'aggressive');
  assert.equal(parsed.roster[1].style, 'steady');
  assert.equal(rosterEntryForIndex(parsed.roster, 0).style, 'aggressive');
  assert.equal(rosterEntryForIndex(parsed.roster, 1).name, '陈平');
});
