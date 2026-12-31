import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultBotConfig } from './botConfig.js';
import { defaultBotScheme } from './botScheme.js';
import { assembleBotThink } from './botThink.js';
import { assertReplayBaselines, replayBotLog } from './botReplay.js';

function sampleFacts({ food, troops, neighborTroops }) {
  return {
    rules: {
      troopFoodPerDay: 1,
      recruitPrice: 10,
      recruitPayKind: 'money',
      buildingLimit: 8,
      maxConcurrentBuilds: 3,
      minDailyFood: 100,
      minDailyMoney: 100,
      battleDamageLevels: [],
        buildings: [
          { id: 'field', costMoney: 30, costFood: 0, costTroops: 0, enabled: true, maxCount: 4, produce: 'food', output: 20 },
          { id: 'market', costMoney: 50, costFood: 10, costTroops: 0, enabled: true, maxCount: 2, produce: 'money', output: 8 },
        ],
    },
    victory: { roomMode: 'hegemony', victoryMode: 'city' },
    marches: [],
    resources: {
      day: 2,
      self: {
        id: 'B1',
        factionRootId: 'B1',
        resources: { money: 200, food, troops, honor: 1 },
        buildings: { completed: [{ id: 'market', cityId: 'c0' }], pending: [] },
        cities: [{
          id: 'c0', isMain: true, x: 1, y: 1, buildingCount: 1,
          resources: { money: 200, food, troops, infantry: troops, archer: 0, cavalry: 0 },
        }],
      },
      players: [
        { id: 'B1', factionRootId: 'B1', resources: { troops, food, honor: 1 }, cities: [{ id: 'c0' }] },
      ],
      neutralCities: [{ cityId: 'c2', troops: neighborTroops, infantry: neighborTroops, archer: 0, cavalry: 0 }],
    },
  };
}

function sampleMap() {
  return {
    cities: [
      { id: 'c0', x: 1, y: 1, level: 1, factionRootId: 'B1', ownerId: 'B1', attackable: false, neighborIds: ['c2'] },
      { id: 'c2', x: 2, y: 1, level: 1, factionRootId: '', ownerId: '', attackable: true, neighborIds: ['c0'] },
    ],
  };
}

function thinkRow({ food, troops, neighborTroops }) {
  const facts = sampleFacts({ food, troops, neighborTroops });
  const map = sampleMap();
  const mind = { branches: {}, rejected: {}, probes: {} };
  const assembled = assembleBotThink({
    brain: 'scheme',
    scheme: defaultBotScheme(),
    facts,
    map,
    selfId: 'B1',
    mind,
    maxActions: 3,
  });
  return {
    t: 'think',
    day: 2,
    uid: -1,
    id: 'B1',
    name: '机器人1',
    brain: 'scheme',
    maxActions: 3,
    facts,
    map,
    mind,
    scheme: defaultBotScheme(),
    issues: assembled.issues.filter((issue) => issue.command).map((issue) => ({
      branch: issue.branch,
      command: issue.command,
      args: issue.args || {},
      ok: true,
    })),
  };
}

test('replay matches logged commands and args', () => {
  const result = replayBotLog([
    { t: 'match', roomId: 'room-2', round: 1, startedAt: 1, bots: [{ uid: -1, id: 'B1', brain: 'scheme' }] },
    thinkRow({ food: 200, troops: 40, neighborTroops: 300 }),
  ]);
  assert.equal(result.ok, true);
  assert.equal(result.failures.length, 0);
});

function attackSend(issue) {
  return (issue.args.sources || []).reduce((sum, row) => sum + (Number(row.troops) || 0), 0);
}

function attackUnitTypes(issue) {
  return [...new Set((issue.args.sources || []).map((row) => row.unitType).filter(Boolean))];
}

test('unknown neighbor first attack stays 3 infantry even if hidden troops change', () => {
  const first = thinkRow({ food: 200, troops: 40, neighborTroops: 6 });
  const attack = first.issues.find((issue) => issue.command === 'attack');
  assert.equal(!!attack, true);
  assert.equal(attackSend(attack), 3);
  assert.deepEqual(attackUnitTypes(attack), ['infantry']);
  const mutated = structuredClone(first);
  mutated.facts.resources.neutralCities[0].troops = 300;
  mutated.facts.resources.neutralCities[0].infantry = 300;
  mutated.facts.resources.players.push({
    id: 'P2',
    factionRootId: 'P2',
    cities: [{ id: 'c2', resources: { troops: 280, infantry: 0, archer: 280, cavalry: 0 } }],
  });
  const replayed = replayBotLog([{ t: 'match' }, mutated]);
  assert.equal(replayed.ok, true);
  const again = replayed.steps[0].issues.find((issue) => issue.command === 'attack');
  assert.equal(attackSend(again), 3);
  assert.deepEqual(attackUnitTypes(again), ['infantry']);
});

test('low food replay does not recruit', () => {
  const row = thinkRow({ food: 10, troops: 40, neighborTroops: 6 });
  assert.equal(row.issues.some((issue) => issue.command === 'recruit-troops'), false);
  const replayed = replayBotLog([{ t: 'match' }, row]);
  assert.equal(replayed.ok, true);
});

test('attack target must be an existing neighbor', () => {
  const row = thinkRow({ food: 200, troops: 40, neighborTroops: 6 });
  const replayed = replayBotLog([{ t: 'match' }, row]);
  assert.equal(replayed.ok, true);
  const attack = replayed.steps[0].issues.find((issue) => issue.command === 'attack');
  const city = row.map.cities.find((item) => item.id === attack.args.cityId);
  const own = row.map.cities.find((item) => item.ownerId === 'B1');
  assert.equal(!!city, true);
  assert.equal(own.neighborIds.includes(city.id), true);
});

test('city attack source cannot exceed that city troops', () => {
  const row = thinkRow({ food: 200, troops: 40, neighborTroops: 6 });
  const attack = row.issues.find((issue) => issue.command === 'attack');
  const source = attack.args.sources.find((item) => item.type !== 'garrison');
  source.troops = 99;
  assert.throws(() => assertReplayBaselines(row), /城池来源超过该城当时兵力/);
});

test('schemeRef replay reuses the earlier scheme snapshot', () => {
  const first = thinkRow({ food: 200, troops: 40, neighborTroops: 6 });
  const second = structuredClone(first);
  delete second.scheme;
  second.schemeRef = true;
  second.day = 3;
  second.facts.resources.day = 3;
  const replayed = replayBotLog([{ t: 'match' }, first, second]);
  assert.equal(replayed.ok, true);
  assert.equal(replayed.steps.length, 2);
});

test('weightsRef replay reuses the earlier weights snapshot', () => {
  const facts = sampleFacts({ food: 200, troops: 40, neighborTroops: 6 });
  const map = sampleMap();
  const mind = { branches: {}, rejected: {}, probes: {}, goal: '' };
  const weights = defaultBotConfig();
  const assembled = assembleBotThink({
    brain: 'weights',
    weights,
    facts,
    map,
    selfId: 'B1',
    mind,
    maxActions: 3,
  });
  const first = {
    t: 'think',
    day: 2,
    uid: -1,
    id: 'B1',
    name: '机器人1',
    brain: 'weights',
    maxActions: 3,
    facts,
    map,
    mind,
    weights,
    issues: assembled.issues.filter((issue) => issue.command).map((issue) => ({
      branch: issue.branch,
      command: issue.command,
      args: issue.args || {},
      ok: true,
    })),
  };
  const second = structuredClone(first);
  delete second.weights;
  second.weightsRef = true;
  const replayed = replayBotLog([{ t: 'match' }, first, second]);
  assert.equal(replayed.ok, true);
  assert.equal(replayed.steps.length, 2);
});

test('replay includes recall-march when a held attack is released', () => {
  const facts = sampleFacts({ food: 200, troops: 40, neighborTroops: 6 });
  facts.resources.day = 4;
  facts.marches = [{ id: 'M1', isOwn: true, status: 'garrison', targetCityId: 'c2', troops: 8 }];
  const map = sampleMap();
  map.cities[1].ownerId = 'B1';
  map.cities[1].factionRootId = 'B1';
  map.cities[1].attackable = false;
  const mind = {
    branches: {
      victory: {
        command: 'attack',
        args: { cityId: 'c2', sources: [{ type: 'city', cityId: 'c0', unitType: 'infantry', troops: 3 }] },
        while: { op: 'eq', fact: 'query.highestCitiesLeft', value: 1 },
      },
    },
    rejected: {},
    probes: {},
  };
  const assembled = assembleBotThink({
    brain: 'scheme',
    scheme: defaultBotScheme(),
    facts,
    map,
    selfId: 'B1',
    mind,
    maxActions: 3,
  });
  assert.equal(assembled.issues.some((issue) => issue.release && issue.previous && issue.previous.command === 'attack'), true);
  const row = {
    t: 'think',
    day: 4,
    uid: -1,
    id: 'B1',
    name: '机器人1',
    brain: 'scheme',
    maxActions: 3,
    facts,
    map,
    mind,
    scheme: defaultBotScheme(),
    issues: [
      { branch: 'victory', command: 'recall-march', args: { id: 'M1' }, ok: true },
      ...assembled.issues.filter((issue) => issue.command).map((issue) => ({
        branch: issue.branch,
        command: issue.command,
        args: issue.args || {},
        ok: true,
      })),
    ],
  };
  const replayed = replayBotLog([{ t: 'match' }, row]);
  assert.equal(replayed.ok, true);
  assert.equal(replayed.steps[0].issues.some((issue) => issue.command === 'recall-march' && issue.args.id === 'M1'), true);
});

test('new style logs replay without a scheme tree', () => {
  const facts = sampleFacts({ food: 200, troops: 40, neighborTroops: 8 });
  facts.resources.self.buildings = {
    completed: [
      { id: 'field', cityId: 'c0' }, { id: 'field', cityId: 'c0' }, { id: 'field', cityId: 'c0' }, { id: 'field', cityId: 'c0' },
    ],
    pending: [],
  };
  facts.resources.self.cities[0].buildingCount = 4;
  const map = sampleMap();
  const mind = {
    branches: {},
    rejected: {},
    probes: { c2: { ownerId: '', lastSend: 3, failures: 1, known: true, troops: 4, infantry: 4, archer: 0, cavalry: 0 } },
  };
  const weights = defaultBotConfig();
  const assembled = assembleBotThink({
    facts,
    map,
    selfId: 'B1',
    mind,
    maxActions: 3,
    weights,
    style: 'aggressive',
  });
  const row = {
    t: 'think',
    day: 2,
    uid: -1,
    id: 'B1',
    name: '机器人1',
    style: 'aggressive',
    maxActions: 3,
    facts,
    map,
    mind,
    weights,
    issues: assembled.issues.filter((issue) => issue.command).map((issue) => ({
      branch: issue.branch,
      command: issue.command,
      args: issue.args || {},
      ok: true,
    })),
  };
  const replayed = replayBotLog([{ t: 'match' }, row]);
  assert.equal(replayed.ok, true);
  assert.equal(replayed.failures.length, 0);
});

test('old scheme logs still replay without throwing', () => {
  const row = thinkRow({ food: 200, troops: 40, neighborTroops: 300 });
  row.brain = 'scheme';
  row.scheme = defaultBotScheme();
  assert.doesNotThrow(() => replayBotLog([{ t: 'match' }, row]));
});

test('replay recomputes the plan and still matches logged commands', () => {
  const row = thinkRow({ food: 200, troops: 40, neighborTroops: 300 });
  row.plan = {
    goal: { win: '占领最高等级城', targetId: 'c2', gap: '' },
    keep: false,
    reason: '还没有计划',
    current: row.issues[0] || null,
    steps: [],
  };
  const replayed = replayBotLog([{ t: 'match' }, row]);
  assert.equal(replayed.ok, true);
  assert.equal(!!replayed.steps[0].plan, true);
});
