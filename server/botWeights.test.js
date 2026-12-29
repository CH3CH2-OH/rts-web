import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultBotConfig } from './botConfig.js';
import { runBotWeights } from './botWeights.js';

function world({ food, money, troops, neighborTroops }) {
  return {
    facts: {
      rules: {
        troopFoodPerDay: 1,
        recruitPrice: 10,
        recruitPayKind: 'money',
        buildingLimit: 8,
        maxConcurrentBuilds: 3,
        minDailyFood: 100,
        minDailyMoney: 100,
        buildings: [
          { id: 'field', costMoney: 30, costFood: 0, costTroops: 0, enabled: true, maxCount: 4, produce: 'food', output: 20 },
          { id: 'market', costMoney: 50, costFood: 10, costTroops: 0, enabled: true, maxCount: 2, produce: 'money', output: 8 },
        ],
      },
      victory: { roomMode: 'hegemony', victoryMode: 'city' },
      resources: {
        day: 3,
        self: {
          id: 'B1',
          factionRootId: 'B1',
          resources: { money, food, troops, honor: 1 },
          buildings: { completed: [{ id: 'market', cityId: 'c0' }], pending: [] },
          cities: [{
            id: 'c0', isMain: true, x: 1, y: 1, buildingCount: 1,
            resources: { money, food, troops, infantry: troops, archer: 0, cavalry: 0 },
          }],
        },
        players: [],
        neutralCities: [{ cityId: 'c2', troops: neighborTroops, infantry: neighborTroops, archer: 0, cavalry: 0 }],
      },
      marches: [],
      seizeOffers: [],
    },
    map: {
      cities: [
        { id: 'c0', x: 1, y: 1, level: 1, factionRootId: 'B1', ownerId: 'B1', attackable: false, neighborIds: ['c2'] },
        { id: 'c2', x: 2, y: 1, level: 1, factionRootId: '', ownerId: '', attackable: true, neighborIds: ['c0'] },
      ],
    },
  };
}

test('weights survive when food days are low', () => {
  const result = runBotWeights({
    config: defaultBotConfig(),
    ...world({ food: 10, money: 200, troops: 40, neighborTroops: 6 }),
    selfId: 'B1',
  });
  assert.equal(result.issues.some((issue) => issue.command === 'cancel-recruit'), true);
  assert.equal(result.issues.some((issue) => issue.command === 'attack'), false);
});

test('weights send more troops later in the match than the opening probe', () => {
  const sample = world({ food: 400, money: 20, troops: 80, neighborTroops: 6 });
  sample.facts.resources.day = 90;
  sample.facts.resources.self.cities[0].resources.infantry = 80;
  sample.facts.resources.self.cities[0].resources.troops = 80;
  const result = runBotWeights({
    config: defaultBotConfig(),
    ...sample,
    selfId: 'B1',
  });
  const attack = result.issues.find((issue) => issue.command === 'attack');
  assert.equal(!!attack, true);
  assert.equal(attack.args.sources.reduce((sum, row) => sum + row.troops, 0), 3);
});

test('weights attack a remaining highest city instead of a nearby low city', () => {
  const sample = world({ food: 400, money: 20, troops: 40, neighborTroops: 6 });
  sample.facts.victory = { roomMode: 'hegemony', victoryMode: 'city' };
  sample.map.cities[0].level = 3;
  sample.map.cities[0].neighborIds = ['c1', 'c2'];
  sample.map.cities.push(
    { id: 'c1', x: 4, y: 2, level: 3, factionRootId: 'P2', ownerId: 'P2', attackable: true, neighborIds: ['c0'] },
    { id: 'c3', x: 8, y: 8, level: 3, factionRootId: '', ownerId: '', attackable: false, neighborIds: [] },
  );
  sample.facts.resources.players = [
    { id: 'B1', factionRootId: 'B1', resources: { troops: 40, food: 400, honor: 1 }, cities: [{ id: 'c0' }] },
    { id: 'P2', factionRootId: 'P2', resources: { honor: 1 }, cities: [{ id: 'c1' }] },
  ];
  sample.facts.resources.neutralCities = [
    { cityId: 'c2', troops: 6, infantry: 6, archer: 0, cavalry: 0 },
    { cityId: 'c3', troops: 30, infantry: 30, archer: 0, cavalry: 0 },
  ];
  const result = runBotWeights({
    config: defaultBotConfig(),
    ...sample,
    selfId: 'B1',
  });
  const attack = result.issues.find((issue) => issue.command === 'attack');
  assert.equal(!!attack, true);
  assert.equal(attack.args.cityId, 'c1');
});

test('weights expand when troops and food are enough', () => {
  const result = runBotWeights({
    config: defaultBotConfig(),
    ...world({ food: 400, money: 20, troops: 40, neighborTroops: 6 }),
    selfId: 'B1',
  });
  const attack = result.issues.find((issue) => issue.command === 'attack');
  assert.equal(attack.args.cityId, 'c2');
  assert.equal(attack.args.sources[0].troops, 3);
});

test('weights switch expand target after that city is rejected', () => {
  const sample = world({ food: 400, money: 20, troops: 40, neighborTroops: 6 });
  sample.facts.resources.neutralCities.push({ cityId: 'c3', troops: 8, infantry: 8, archer: 0, cavalry: 0 });
  sample.map.cities[0].neighborIds = ['c2', 'c3'];
  sample.map.cities.push({ id: 'c3', x: 1, y: 2, level: 1, factionRootId: '', ownerId: '', attackable: true, neighborIds: ['c0'] });
  const first = runBotWeights({ config: defaultBotConfig(), ...sample, selfId: 'B1' });
  const attack = first.issues.find((issue) => issue.command === 'attack');
  assert.equal(attack.args.cityId, 'c2');
  const second = runBotWeights({
    config: defaultBotConfig(),
    ...sample,
    selfId: 'B1',
    mind: { rejected: { [attack.key]: first.stamp } },
  });
  const next = second.issues.find((issue) => issue.command === 'attack');
  assert.equal(next.args.cityId, 'c3');
});

test('weights still attack while leftover troops are only garrisoning', () => {
  const sample = world({ food: 400, money: 20, troops: 40, neighborTroops: 6 });
  sample.facts.marches = [{ id: 'M2', isOwn: true, status: 'garrison', targetCityId: 'c2', troops: 6 }];
  const result = runBotWeights({
    config: defaultBotConfig(),
    ...sample,
    selfId: 'B1',
  });
  assert.equal(result.issues.some((issue) => issue.command === 'attack'), true);
});

test('weights do not attack again while the expand march is still out', () => {
  const sample = world({ food: 400, money: 20, troops: 70, neighborTroops: 6 });
  const first = runBotWeights({ config: defaultBotConfig(), ...sample, selfId: 'B1' });
  const attack = first.issues.find((issue) => issue.command === 'attack');
  assert.equal(attack.args.cityId, 'c2');
  sample.facts.resources.self.cities[0].resources.infantry = 40;
  sample.facts.resources.self.cities[0].resources.troops = 40;
  sample.facts.marches = [{ id: 'M1', isOwn: true, status: 'marching', targetCityId: 'c2' }];
  const second = runBotWeights({
    config: defaultBotConfig(),
    ...sample,
    selfId: 'B1',
    mind: first.mind,
  });
  assert.equal(second.issues.some((issue) => issue.command === 'attack'), false);
});

test('weights skip recruit while the main city is already recruiting', () => {
  const sample = world({ food: 400, money: 200, troops: 12, neighborTroops: 6 });
  sample.facts.resources.self.cities[0].recruit = { cityId: 'c0', unitType: 'infantry', total: 8, done: 1 };
  const result = runBotWeights({
    config: defaultBotConfig(),
    ...sample,
    selfId: 'B1',
  });
  assert.equal(result.issues.some((issue) => issue.command === 'recruit-troops'), false);
});

test('weights stockpile when recruit is already running', () => {
  const sample = world({ food: 400, money: 200, troops: 12, neighborTroops: 20 });
  sample.map.cities[1].attackable = false;
  sample.facts.resources.self.cities[0].recruit = { cityId: 'c0', unitType: 'infantry', total: 8, done: 1 };
  const result = runBotWeights({
    config: defaultBotConfig(),
    ...sample,
    selfId: 'B1',
  });
  const build = result.issues.find((issue) => issue.command === 'build');
  assert.equal(!!build, true);
  assert.equal(build.args.id, 'field');
});

test('weights probe the last highest city when no neutral neighbor remains', () => {
  const sample = world({ food: 400, money: 20, troops: 80, neighborTroops: 6 });
  sample.facts.resources.self.cities[0].recruit = { cityId: 'c0', unitType: 'infantry', total: 8, done: 1 };
  sample.map.cities[1].level = 3;
  sample.map.cities[1].ownerId = 'P2';
  sample.map.cities[1].factionRootId = 'P2';
  sample.map.cities[1].neutral = false;
  sample.facts.resources.neutralCities = [];
  sample.facts.resources.players = [{
    id: 'P2', factionRootId: 'P2',
    cities: [{ id: 'c2', resources: { troops: 40, infantry: 40, archer: 0, cavalry: 0 } }],
  }];
  sample.facts.victory = { roomMode: 'hegemony', victoryMode: 'city' };
  const result = runBotWeights({
    config: defaultBotConfig(),
    ...sample,
    selfId: 'B1',
  });
  const attack = result.issues.find((issue) => issue.command === 'attack');
  assert.equal(!!attack, true);
  assert.equal(attack.args.cityId, 'c2');
  assert.equal(attack.args.sources.reduce((sum, row) => sum + row.troops, 0), 3);
});

test('weights still probe the last highest city when spare troops look too few', () => {
  const sample = world({ food: 400, money: 20, troops: 40, neighborTroops: 6 });
  sample.facts.resources.self.cities[0].recruit = { cityId: 'c0', unitType: 'infantry', total: 8, done: 1 };
  sample.map.cities[1].level = 3;
  sample.map.cities[1].ownerId = 'P2';
  sample.map.cities[1].factionRootId = 'P2';
  sample.facts.resources.neutralCities = [];
  sample.facts.resources.players = [{
    id: 'P2', factionRootId: 'P2',
    cities: [{ id: 'c2', resources: { troops: 50, infantry: 50, archer: 0, cavalry: 0 } }],
  }];
  const result = runBotWeights({
    config: defaultBotConfig(),
    ...sample,
    selfId: 'B1',
  });
  const attack = result.issues.find((issue) => issue.command === 'attack');
  assert.equal(!!attack, true);
  assert.equal(attack.args.sources.reduce((sum, row) => sum + row.troops, 0), 3);
});

function withEconomy(sample) {
  const city = sample.facts.resources.self.cities[0];
  city.buildingCount = 6;
  sample.facts.resources.self.buildings = {
    completed: [
      { id: 'field', cityId: 'c0' },
      { id: 'field', cityId: 'c0' },
      { id: 'field', cityId: 'c0' },
      { id: 'field', cityId: 'c0' },
      { id: 'market', cityId: 'c0' },
      { id: 'market', cityId: 'c0' },
    ],
    pending: [],
  };
  return sample;
}

test('weights keep the same goal for the rest of the day', () => {
  const sample = withEconomy(world({ food: 400, money: 200, troops: 12, neighborTroops: 20 }));
  sample.map.cities[1].attackable = false;
  const first = runBotWeights({
    config: defaultBotConfig(),
    ...sample,
    selfId: 'B1',
  });
  assert.equal(first.issues.some((issue) => issue.command === 'recruit-troops'), true);
  assert.equal(first.mind.plan.current.command, 'recruit-troops');
  sample.facts.resources.self.cities[0].resources.infantry = 40;
  sample.facts.resources.self.cities[0].resources.troops = 40;
  sample.facts.resources.self.resources.troops = 40;
  sample.facts.resources.self.cities[0].recruit = { cityId: 'c0', unitType: 'infantry', total: 8, done: 8 };
  const second = runBotWeights({
    config: defaultBotConfig(),
    ...sample,
    selfId: 'B1',
    mind: first.mind,
  });
  assert.equal(second.mind.plan.keep, false);
  assert.equal(second.issues.some((issue) => issue.command === 'attack'), false);
});

test('weights pick a new goal on the next day', () => {
  const sample = withEconomy(world({ food: 400, money: 200, troops: 12, neighborTroops: 20 }));
  sample.map.cities[1].attackable = false;
  const first = runBotWeights({
    config: defaultBotConfig(),
    ...sample,
    selfId: 'B1',
  });
  sample.facts.resources.day = 4;
  sample.map.cities[1].attackable = true;
  sample.facts.resources.self.cities[0].resources.infantry = 40;
  sample.facts.resources.self.cities[0].resources.troops = 40;
  sample.facts.resources.self.resources.troops = 40;
  sample.facts.resources.self.cities[0].recruit = { cityId: 'c0', unitType: 'infantry', total: 8, done: 8 };
  const second = runBotWeights({
    config: defaultBotConfig(),
    ...sample,
    selfId: 'B1',
    mind: first.mind,
  });
  assert.equal(second.issues.some((issue) => issue.command === 'attack'), true);
});

test('weights expand from a small opening when a weak neighbor can be beaten', () => {
  const result = runBotWeights({
    config: defaultBotConfig(),
    ...world({ food: 1804, money: 17000, troops: 12, neighborTroops: 10 }),
    selfId: 'B1',
  });
  const attack = result.issues.find((issue) => issue.command === 'attack');
  assert.equal(!!attack, true);
  assert.equal(attack.args.cityId, 'c2');
  assert.equal(attack.args.sources.reduce((sum, row) => sum + row.troops, 0), 3);
});

test('weights recruit when expand is not ready', () => {
  const sample = withEconomy(world({ food: 400, money: 200, troops: 12, neighborTroops: 20 }));
  sample.map.cities[1].attackable = false;
  const result = runBotWeights({
    config: defaultBotConfig(),
    ...sample,
    selfId: 'B1',
  });
  assert.equal(result.issues.some((issue) => issue.command === 'recruit-troops'), true);
});

test('weights brain issues the plan step when daily food cannot feed the army', () => {
  const sample = world({ food: 500, money: 500, troops: 3, neighborTroops: 6 });
  sample.facts.rules.troopFoodPerDay = 80;
  sample.facts.rules.recruitPrice = 200;
  sample.facts.rules.minDailyFood = 100;
  sample.facts.rules.buildings = [
    { id: 'field', costMoney: 200, costFood: 0, costTroops: 1, enabled: true, maxCount: 4, produce: 'food', output: 40 },
    { id: 'market', costMoney: 50, costFood: 100, costTroops: 0, enabled: true, maxCount: 2, produce: 'money', output: 30 },
  ];
  const result = runBotWeights({ config: defaultBotConfig(), ...sample, selfId: 'B1' });
  assert.equal(result.mind.plan.current.id, 'build-field');
  assert.equal(result.issues.some((issue) => issue.command === 'attack'), false);
});
