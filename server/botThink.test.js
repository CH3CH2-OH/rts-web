import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultBotScheme } from './botScheme.js';
import { assembleBotThink } from './botThink.js';

function world({ food, troops, money }) {
  return {
    facts: {
      rules: {
        troopFoodPerDay: 1,
        recruitPrice: 10,
        recruitPayKind: 'money',
        buildingLimit: 8,
        maxConcurrentBuilds: 3,
        buildings: [
          { id: 'field', costMoney: 30, costFood: 0, costTroops: 0, enabled: true, maxCount: 4 },
          { id: 'market', costMoney: 50, costFood: 10, costTroops: 0, enabled: true, maxCount: 2 },
        ],
      },
      victory: { roomMode: 'hegemony', victoryMode: 'city' },
      marches: [{ id: 'M9', isOwn: true, status: 'marching' }],
      resources: {
        day: 4,
        self: {
          id: 'B1',
          factionRootId: 'B1',
          resources: { troops, food, money, honor: 0 },
          cities: [{
            id: 'c0', isMain: true, x: 1, y: 1, buildingCount: 0,
            resources: { money, food, troops, infantry: troops, archer: 0, cavalry: 0 },
            recruit: { cityId: 'c0', unitType: 'infantry', total: 8, done: 1 },
          }],
        },
        players: [
          { id: 'B1', factionRootId: 'B1', resources: { troops, food, honor: 0 }, cities: [{ id: 'c0' }] },
        ],
      },
    },
    map: {
      cities: [
        { id: 'c0', name: '主城', x: 1, y: 1, level: 1, neighborIds: ['c1'], ownerId: 'B1', factionRootId: 'B1', occupied: true, attackable: false },
        { id: 'c1', name: '邻城', x: 2, y: 1, level: 1, neighborIds: ['c0'], ownerId: '', factionRootId: '', occupied: false, attackable: true },
      ],
    },
  };
}

test('low food adds survive issues and does not recruit', () => {
  const sample = world({ food: 10, troops: 40, money: 200 });
  const result = assembleBotThink({
    brain: 'scheme',
    scheme: defaultBotScheme(),
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: { branches: {}, rejected: {}, probes: {} },
    maxActions: 3,
  });
  assert.equal(result.query.surviveReady, true);
  assert.equal(result.issues.some((issue) => issue.command === 'recruit-troops'), false);
  assert.equal(result.issues.some((issue) => issue.command === 'cancel-recruit' || issue.command === 'recall-march'), true);
});

test('daily cap keeps only maxActions commands', () => {
  const sample = world({ food: 10, troops: 40, money: 200 });
  const result = assembleBotThink({
    brain: 'scheme',
    scheme: defaultBotScheme(),
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: { branches: {}, rejected: {}, probes: {}, day: 4, actions: 0 },
    maxActions: 1,
  });
  assert.equal(result.issues.filter((issue) => issue.command).length, 1);
});
