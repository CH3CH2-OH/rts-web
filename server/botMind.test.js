import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryScoreAdjust, updateBotMemory, updateBotMood } from './botMind.js';

test('betrayal lowers alliance memory score', () => {
  const memory = updateBotMemory({}, {
    diplomacy: { relations: [{ a: 'B1', b: 'P2', kind: 'broken' }] },
  }, 'B1', 5, { memoryDays: 6 });
  assert.equal(memoryScoreAdjust(memory, 'P2', 5) < 0, true);
});

test('recent city loss raises pressure', () => {
  const mood = updateBotMood({ mood: { cities: 3, troops: 40 } }, {
    resources: { day: 4, self: { id: 'B1', cities: [{ id: 'c0' }], resources: { troops: 20 } } },
  }, 'B1', 4, { moodDays: 3 });
  assert.equal(mood.pressure > 0, true);
});
