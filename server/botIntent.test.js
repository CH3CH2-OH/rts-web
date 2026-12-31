import assert from 'node:assert/strict';
import test from 'node:test';
import { planBotIntent } from './botIntent.js';

test('keeps focus city while it is still attackable', () => {
  const intent = planBotIntent({
    facts: { victory: { roomMode: 'hegemony' }, resources: { day: 3 } },
    query: {
      lastHighest: { id: 'c9', attackable: true },
      neighbors: [
        { id: 'c2', attackable: true, ownerId: '', level: 1 },
        { id: 'c3', attackable: true, ownerId: '', level: 1 },
      ],
      probes: { c2: { known: true, troops: 8 } },
    },
    mind: { intent: { stance: 'expand', focusCityId: 'c2', focusPlayerId: '', flank: 'c2', keep: true } },
    style: { attack: 80, farm: 35, ally: 30, scheme: 45, caution: 25 },
    planConfig: { switchMargin: 8 },
  });
  assert.equal(intent.focusCityId, 'c2');
  assert.equal(intent.keep, true);
});

test('rebuilds intent after focus city is taken', () => {
  const intent = planBotIntent({
    facts: { victory: { roomMode: 'hegemony' }, resources: { day: 4, self: { id: 'B1', cities: [{ id: 'c2' }] } } },
    query: {
      lastHighest: { id: 'c9', attackable: true },
      neighbors: [{ id: 'c3', attackable: true, ownerId: '', level: 1 }],
      probes: {},
    },
    mind: { intent: { stance: 'expand', focusCityId: 'c2' } },
    style: { attack: 80, farm: 35, ally: 30, scheme: 45, caution: 25 },
    planConfig: { switchMargin: 8 },
  });
  assert.equal(intent.focusCityId, 'c3');
  assert.equal(intent.keep, false);
});
