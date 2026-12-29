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

test('think builds a field plan before attacking when daily food is short', () => {
  const sample = world({ food: 500, troops: 3, money: 500 });
  sample.facts.rules = {
    troopFoodPerDay: 80,
    recruitPrice: 200,
    recruitPayKind: 'money',
    buildingLimit: 8,
    maxConcurrentBuilds: 3,
    minDailyFood: 100,
    minDailyMoney: 100,
    battleDamageLevels: [],
    buildings: [
      { id: 'field', costMoney: 200, costFood: 0, costTroops: 1, enabled: true, maxCount: 4, produce: 'food', output: 40 },
      { id: 'market', costMoney: 50, costFood: 100, costTroops: 0, enabled: true, maxCount: 2, produce: 'money', output: 30 },
    ],
  };
  sample.facts.resources.self.cities[0].recruit = null;
  sample.facts.marches = [];
  const result = assembleBotThink({
    brain: 'scheme',
    scheme: defaultBotScheme(),
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: { branches: {}, rejected: {}, probes: {} },
    maxActions: 3,
  });
  assert.equal(result.plan.current.id, 'build-field');
  assert.equal(result.issues.some((issue) => issue.command === 'build' && issue.args.id === 'field'), true);
  assert.equal(result.issues.some((issue) => issue.command === 'attack'), false);
  assert.equal(result.mind.plan.current.id, 'build-field');
});

test('a hopeless leftover attack is dropped instead of feeding one troop', () => {
  const sample = world({ food: 500, troops: 1, money: 500 });
  sample.facts.rules.minDailyFood = 100;
  sample.facts.rules.minDailyMoney = 100;
  sample.facts.rules.battleDamageLevels = [{ times: 3, multiplier: 2 }, { times: 5, multiplier: 3 }, { times: 8, multiplier: 4 }];
  sample.facts.resources.self.cities[0].recruit = null;
  sample.facts.resources.self.buildings = {
    completed: [
      { id: 'field', cityId: 'c0' }, { id: 'field', cityId: 'c0' }, { id: 'field', cityId: 'c0' }, { id: 'field', cityId: 'c0' },
      { id: 'market', cityId: 'c0' },
    ],
    pending: [],
  };
  sample.facts.resources.self.cities[0].buildingCount = 5;
  sample.facts.marches = [];
  const result = assembleBotThink({
    brain: 'scheme',
    scheme: defaultBotScheme(),
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: {
      branches: {},
      rejected: {},
      probes: { c1: { ownerId: '', lastSend: 1, failures: 2, known: true, troops: 10, infantry: 10, archer: 0, cavalry: 0 } },
    },
    maxActions: 3,
  });
  assert.equal(result.issues.some((issue) => issue.command === 'attack'), false);
});

test('max defender multiplier during own attack recalls the remaining troops', () => {
  const sample = world({ food: 500, troops: 8, money: 500 });
  sample.facts.uid = -1;
  sample.facts.marches = [{ id: 'M1', isOwn: true, status: 'fighting', targetCityId: 'c1', battleId: 'b1', troops: 1 }];
  sample.facts.battles = [{
    id: 'b1',
    cityId: 'c1',
    attacker: { id: 'B1', uid: -1 },
    attackerPlayers: [{ id: 'B1', uid: -1 }],
    attackerTroops: 1,
    defenderTroops: 20,
  }];
  sample.facts.rules.battleDamageLevels = [{ times: 3, multiplier: 2 }, { times: 8, multiplier: 4 }];
  sample.facts.resources.self.cities[0].recruit = null;
  const result = assembleBotThink({
    brain: 'scheme',
    scheme: defaultBotScheme(),
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: { branches: {}, rejected: {}, probes: {} },
    maxActions: 3,
  });
  assert.equal(result.issues.some((issue) => issue.command === 'recall-march' && issue.args.id === 'M1'), true);
});

test('weights brain also reads the field plan', () => {
  const sample = world({ food: 500, troops: 3, money: 500 });
  sample.facts.rules = {
    troopFoodPerDay: 80,
    recruitPrice: 200,
    recruitPayKind: 'money',
    buildingLimit: 8,
    maxConcurrentBuilds: 3,
    minDailyFood: 100,
    minDailyMoney: 100,
    battleDamageLevels: [],
    buildings: [
      { id: 'field', costMoney: 200, costFood: 0, costTroops: 1, enabled: true, maxCount: 4, produce: 'food', output: 40 },
      { id: 'market', costMoney: 50, costFood: 100, costTroops: 0, enabled: true, maxCount: 2, produce: 'money', output: 30 },
    ],
  };
  sample.facts.resources.self.cities[0].recruit = null;
  sample.facts.marches = [];
  const result = assembleBotThink({
    brain: 'weights',
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: { branches: {}, rejected: {}, probes: {} },
    maxActions: 3,
  });
  assert.equal(result.plan.current.command, 'build');
  assert.equal(result.issues.some((issue) => issue.command === 'attack'), false);
});

test('turning off max-ratio abort keeps a one-troop fight', () => {
  const sample = world({ food: 500, troops: 8, money: 500 });
  sample.facts.uid = -1;
  sample.facts.marches = [{ id: 'M1', isOwn: true, status: 'fighting', targetCityId: 'c1', battleId: 'b1', troops: 1 }];
  sample.facts.battles = [{
    id: 'b1',
    cityId: 'c1',
    attacker: { id: 'B1', uid: -1 },
    attackerPlayers: [{ id: 'B1', uid: -1 }],
    attackerTroops: 1,
    defenderTroops: 20,
  }];
  sample.facts.rules.battleDamageLevels = [{ times: 3, multiplier: 2 }, { times: 8, multiplier: 4 }];
  sample.facts.resources.self.cities[0].recruit = null;
  const result = assembleBotThink({
    brain: 'scheme',
    scheme: defaultBotScheme(),
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: { branches: {}, rejected: {}, probes: {} },
    maxActions: 3,
    weights: { plan: { abortMaxRatio: 0, abortHopelessFight: 0 } },
  });
  assert.equal(result.issues.some((issue) => issue.command === 'recall-march' && issue.args.id === 'M1'), false);
});

test('unknown attacks smaller than configured probe troops are dropped', () => {
  const sample = world({ food: 500, troops: 8, money: 500 });
  sample.facts.rules.minDailyFood = 100;
  sample.facts.rules.minDailyMoney = 100;
  sample.facts.resources.self.cities[0].recruit = null;
  sample.facts.resources.self.buildings = {
    completed: [
      { id: 'field', cityId: 'c0' }, { id: 'field', cityId: 'c0' }, { id: 'field', cityId: 'c0' }, { id: 'field', cityId: 'c0' },
      { id: 'market', cityId: 'c0' },
    ],
    pending: [],
  };
  sample.facts.resources.self.cities[0].buildingCount = 5;
  sample.facts.marches = [];
  const result = assembleBotThink({
    brain: 'scheme',
    scheme: defaultBotScheme(),
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: { branches: {}, rejected: {}, probes: {} },
    maxActions: 3,
    weights: { plan: { probeTroops: 4 } },
  });
  const attack = result.issues.find((issue) => issue.command === 'attack');
  const send = attack ? (attack.args.sources || []).reduce((sum, row) => sum + row.troops, 0) : 0;
  assert.equal(send === 0 || send >= 4, true);
});
