import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultBotStyles } from './botConfig.js';
import { scoreBotGoals } from './botScore.js';

function base(styleName) {
  return {
    facts: { victory: { roomMode: 'hegemony' }, resources: { day: 2, self: { resources: { food: 400, troops: 20, money: 400 } } } },
    query: { surviveReady: false, foodDays: 8, recruitReady: true, neighbors: [{ id: 'c2', attackable: true }], probes: { c2: { known: true, troops: 6, infantry: 6, archer: 0, cavalry: 0 } } },
    mind: { memory: {}, mood: { pressure: 0, momentum: 0 } },
    style: defaultBotStyles()[styleName],
    intent: { stance: 'expand', focusCityId: 'c2' },
    planConfig: { switchMargin: 8 },
  };
}

test('aggressive and steady pick different goals in the same scene', () => {
  const aggressive = scoreBotGoals(base('aggressive'));
  const steady = scoreBotGoals(base('steady'));
  assert.notEqual(aggressive.picked.id, steady.picked.id);
});

test('betrayal lowers the reply score', () => {
  const clean = base('diplomatic');
  clean.facts.diplomacy = { requests: [{ id: 'R1', role: 'incoming', fromId: 'P2' }] };
  const betrayed = base('diplomatic');
  betrayed.facts.diplomacy = { requests: [{ id: 'R1', role: 'incoming', fromId: 'P2' }] };
  betrayed.mind.memory = { P2: { betrayed: true, day: 2, lastSeenDay: 2 } };
  const cleanScore = scoreBotGoals(clean).goals.find((row) => row.id === 'reply');
  const betrayedScore = scoreBotGoals(betrayed).goals.find((row) => row.id === 'reply');
  assert.equal(!!cleanScore && !!betrayedScore, true);
  assert.equal(betrayedScore.score < cleanScore.score, true);
});

test('survive stays a hard constraint', () => {
  const input = base('aggressive');
  input.query.surviveReady = true;
  assert.equal(scoreBotGoals(input).picked.id, 'survive');
});
