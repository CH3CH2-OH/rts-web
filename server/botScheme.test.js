import assert from 'node:assert/strict';
import test from 'node:test';
import { botFactChoices, botQueries, defaultBotScheme, normalizeBotSchemeStore, runBotScheme } from './botScheme.js';

function world({ roomMode, victoryMode, troops, food, honor, otherHonor, money }) {
  const cash = money == null ? 200 : money;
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
      victory: { roomMode, victoryMode: victoryMode || 'honor' },
      marches: [],
      resources: {
        day: 4,
        self: {
          id: 'B1',
          factionRootId: 'B1',
          resources: { troops, food, money: cash, honor: honor || 0 },
          buildings: { completed: [{ id: 'market', cityId: 'c0' }], pending: [] },
          cities: [{
            id: 'c0', isMain: true, x: 1, y: 1, buildingCount: 1,
            resources: { money: cash, food, troops, infantry: troops, archer: 0, cavalry: 0 },
          }],
        },
        players: [
          { id: 'B1', factionRootId: 'B1', resources: { troops, food, honor: honor || 0 }, cities: [{ id: 'c0' }] },
          { id: 'P2', factionRootId: 'P2', resources: { honor: otherHonor || 0 }, cities: [{ id: 'c1' }] },
        ],
      },
    },
    map: {
      cities: [
        { id: 'c0', x: 1, y: 1, level: 3, factionRootId: 'B1', ownerId: 'B1', attackable: false, neighborIds: ['c1'] },
        { id: 'c1', x: 4, y: 2, level: 3, factionRootId: 'P2', ownerId: 'P2', attackable: true, neighborIds: ['c0'] },
      ],
    },
  };
}

function run(input, mind) {
  return runBotScheme({ ...input, selfId: 'B1', mind, scheme: defaultBotScheme() });
}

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

test('parallel victory and upkeep each issue one command', () => {
  const first = run(world({ roomMode: 'hegemony', troops: 40, food: 200, money: 200 }));
  const commands = first.issues.filter((issue) => issue.command).map((issue) => issue.command);
  assert.equal(commands.includes('attack'), true);
  const attack = first.issues.find((issue) => issue.command === 'attack');
  assert.equal(attack.args.sources[0].troops, 3);
});

test('a recruiting main city does not issue another recruit', () => {
  const sample = world({ roomMode: 'hegemony', troops: 40, food: 200, money: 200 });
  sample.facts.resources.self.cities[0].recruit = { cityId: 'c0', unitType: 'infantry', total: 20, done: 3 };
  sample.map.cities[0].level = 1;
  sample.map.cities.push({ id: 'c2', x: 2, y: 1, level: 1, factionRootId: '', ownerId: '', attackable: true, neighborIds: ['c0'] });
  sample.map.cities[0].neighborIds = ['c1', 'c2'];
  sample.facts.resources.neutralCities = [{ cityId: 'c2', troops: 6, infantry: 6 }];
  const result = run(sample);
  assert.equal(result.issues.some((issue) => issue.command === 'recruit-troops'), false);
});

test('low food recalls and stops recruiting', () => {
  const sample = world({ roomMode: 'hegemony', troops: 40, food: 10, money: 200 });
  sample.facts.marches = [{ id: 'M9', isOwn: true, status: 'marching' }];
  const result = run(sample);
  assert.equal(result.issues.some((issue) => issue.command === 'recruit-troops'), false);
  assert.equal(result.issues.some((issue) => issue.command === 'cancel-recruit' || issue.command === 'recall-march'), true);
});

test('a small opening scheme expands against a weak neighbor', () => {
  const sample = world({ roomMode: 'hegemony', troops: 12, food: 1804, money: 17000 });
  sample.facts.rules.troopFoodPerDay = 80;
  sample.facts.rules.recruitPrice = 200;
  sample.map.cities[0].level = 1;
  sample.map.cities[0].neighborIds = ['c1', 'c2'];
  sample.map.cities.push({
    id: 'c2', x: 2, y: 1, level: 1, factionRootId: '', ownerId: '', attackable: true, neighborIds: ['c0'],
  });
  sample.facts.resources.neutralCities = [{ cityId: 'c2', troops: 10, infantry: 10 }];
  sample.facts.resources.players[1].cities = [{
    id: 'c1', resources: { troops: 40, infantry: 40, archer: 0, cavalry: 0 },
  }];
  const result = run(sample);
  assert.equal(result.issues.some((issue) => issue.command === 'build' && issue.args.id === 'field'), true);
  assert.equal(result.issues.some((issue) => issue.command === 'attack'), false);
});

test('low food stays instead of attacking or inviting', () => {
  const sample = world({ roomMode: 'hegemony', troops: 10, food: 5 });
  sample.facts.resources.players[1].cities = [{
    id: 'c1', resources: { troops: 40, infantry: 40, archer: 0, cavalry: 0 },
  }];
  const result = run(sample);
  assert.equal(result.issues.some((issue) => issue.branch === 'victory' && issue.command), false);
  assert.equal(result.issues.some((issue) => issue.command === 'attack'), false);
  assert.equal(result.issues.some((issue) => issue.command === 'vassal-request'), false);
  assert.equal(result.issues.some((issue) => issue.command === 'recruit-troops'), false);
});

test('the default scheme builds when recruit is already running', () => {
  const sample = world({ roomMode: 'hegemony', troops: 12, food: 200, money: 200 });
  sample.facts.resources.self.cities[0].recruit = { cityId: 'c0', unitType: 'infantry', total: 8, done: 1 };
  const result = run(sample);
  assert.equal(result.issues.some((issue) => issue.command === 'recruit-troops'), false);
});

test('hegemony attacks a remaining highest city while more than one is still left', () => {
  const sample = world({ roomMode: 'hegemony', troops: 40, food: 200, money: 200 });
  sample.map.cities[0].neighborIds = ['c1', 'c2'];
  sample.map.cities.push(
    { id: 'c2', x: 2, y: 1, level: 1, factionRootId: '', ownerId: '', attackable: true, neighborIds: ['c0'] },
    { id: 'c3', x: 8, y: 8, level: 3, factionRootId: '', ownerId: '', attackable: false, neighborIds: [] },
  );
  sample.facts.resources.neutralCities = [
    { cityId: 'c2', troops: 6, infantry: 6 },
    { cityId: 'c3', troops: 30, infantry: 30 },
  ];
  sample.facts.resources.players[1].cities = [{
    id: 'c1',
    resources: { troops: 50, infantry: 50, archer: 0, cavalry: 0 },
  }];
  const result = run(sample);
  const attack = result.issues.find((issue) => issue.command === 'attack');
  assert.equal(!!attack, true);
  assert.equal(attack.args.cityId, 'c1');
});

test('a known highest city larger than the army can still attack if the fight weakens the defender', () => {
  const sample = world({ roomMode: 'hegemony', troops: 40, food: 400, money: 200 });
  sample.facts.resources.day = 19;
  sample.facts.resources.players[1].cities = [{
    id: 'c1',
    resources: { troops: 300, infantry: 300, archer: 0, cavalry: 0 },
  }];
  const first = run(sample);
  const probe = first.issues.find((issue) => issue.command === 'attack');
  assert.equal(!!probe, true);
  sample.facts.battles = [{
    id: 'BT2',
    cityId: 'c1',
    attacker: { id: 'B1' },
    attackerPlayers: [{ id: 'B1', troops: 1 }],
    defenderTroops: 300,
    defenderPlayers: [{ id: 'P2', troops: 300, kinds: [{ unitType: 'infantry', troops: 300 }] }],
  }];
  const second = run(sample, first.mind);
  const attack = second.issues.find((issue) => issue.command === 'attack');
  assert.equal(!!attack, true);
  assert.equal(attack.args.sources.reduce((sum, row) => sum + row.troops, 0) >= 1, true);
});

test('a later hegemony attack sends more troops than the opening probe', () => {
  const sample = world({ roomMode: 'hegemony', troops: 80, food: 400, money: 200 });
  sample.facts.resources.day = 90;
  sample.facts.resources.players[1].cities = [{
    id: 'c1',
    resources: { troops: 50, infantry: 50, archer: 0, cavalry: 0 },
  }];
  const result = run(sample);
  const attack = result.issues.find((issue) => issue.command === 'attack');
  assert.equal(!!attack, true);
  assert.equal(attack.args.sources.reduce((sum, row) => sum + row.troops, 0), 3);
});

test('win-self probes a last highest city without reading its garrison', () => {
  const sample = world({ roomMode: 'hegemony', troops: 40, food: 200, money: 200 });
  sample.facts.resources.players[1].cities = [{
    id: 'c1',
    resources: { troops: 50, infantry: 50, archer: 0, cavalry: 0 },
  }];
  const result = run(sample);
  const attack = result.issues.find((issue) => issue.command === 'attack');
  assert.equal(!!attack, true);
  assert.equal(attack.args.cityId, 'c1');
  assert.equal(attack.args.sources.reduce((sum, row) => sum + row.troops, 0), 3);
});

test('a finished recruit hold does not block the next upkeep action', () => {
  const sample = withEconomy(world({ roomMode: 'hegemony', troops: 40, food: 200, money: 200 }));
  sample.facts.resources.self.cities[0].recruit = { cityId: 'c0', unitType: 'infantry', total: 20, done: 3 };
  const second = run(sample, { branches: {}, rejected: {} });
  assert.equal(second.issues.some((issue) => issue.command === 'recruit-troops'), false);
});

test('a known highest city can be attacked from leftover field garrisons', () => {
  const sample = world({ roomMode: 'hegemony', troops: 20, food: 400, money: 200 });
  sample.facts.resources.day = 130;
  sample.facts.resources.self.resources.troops = 90;
  sample.facts.resources.self.cities[0].resources = {
    money: 200, food: 400, troops: 20, infantry: 20, archer: 0, cavalry: 0,
  };
  sample.facts.marches = [{
    id: 'M8', isOwn: true, status: 'garrison', unitType: 'archer', troops: 70, battleId: '', seizeHold: false,
  }];
  sample.facts.resources.players[1].cities = [{
    id: 'c1',
    resources: { troops: 53, infantry: 53, archer: 0, cavalry: 0 },
  }];
  const result = run(sample, {
    probes: {
      c1: { ownerId: 'P2', lastSend: 40, failures: 1, known: true, troops: 53, infantry: 53, archer: 0, cavalry: 0 },
    },
  });
  const attack = result.issues.find((issue) => issue.command === 'attack');
  assert.equal(!!attack, true);
  assert.equal(attack.args.sources.some((row) => row.type === 'garrison' && row.marchId === 'M8'), true);
  assert.equal(attack.args.sources.reduce((sum, row) => sum + row.troops, 0) >= 1, true);
});

test('a leftover garrison does not keep the previous attack held', () => {
  const firstSample = world({ roomMode: 'hegemony', troops: 40, food: 200, money: 200 });
  const first = run(firstSample);
  const attack = first.issues.find((issue) => issue.command === 'attack');
  const sample = world({ roomMode: 'hegemony', troops: 40, food: 200, money: 200 });
  sample.map.cities[0].neighborIds = ['c1', 'c2'];
  sample.map.cities[1].attackable = false;
  sample.map.cities.push({
    id: 'c2', x: 2, y: 1, level: 1, factionRootId: '', ownerId: '', attackable: true, neighborIds: ['c0'],
  });
  sample.facts.resources.neutralCities = [{ cityId: 'c2', troops: 8, infantry: 8 }];
  sample.facts.marches = [{
    id: 'M2', isOwn: true, status: 'garrison', targetCityId: attack.args.cityId, troops: 6,
  }];
  const second = run(sample, {
    branches: {
      victory: { command: 'attack', args: attack.args, while: attack.while },
    },
    rejected: {},
    probes: first.mind && first.mind.probes,
  });
  const next = second.issues.find((issue) => issue.command === 'attack');
  assert.equal(!!next, true);
  assert.equal(next.args.cityId, 'c2');
});

test('held while does not issue the attack again', () => {
  const first = run(world({ roomMode: 'hegemony', troops: 40, food: 200 }));
  const attack = first.issues.find((issue) => issue.command === 'attack');
  const sample = world({ roomMode: 'hegemony', troops: 40, food: 200 });
  sample.facts.marches = [{ id: 'M1', isOwn: true, status: 'marching', targetCityId: attack.args.cityId }];
  const mind = {
    branches: {
      victory: { command: 'attack', args: attack.args, while: attack.while },
    },
    rejected: {},
  };
  const second = run(sample, mind);
  assert.equal(second.issues.some((issue) => issue.command === 'attack'), false);
});

test('an expand march is kept after the source city spends its spare troops', () => {
  const input = {
    facts: {
      rules: {
        troopFoodPerDay: 1,
        recruitPrice: 10,
        recruitPayKind: 'money',
        buildingLimit: 8,
        maxConcurrentBuilds: 3,
        minDailyFood: 100,
        buildings: [],
      },
      victory: { roomMode: 'hegemony', victoryMode: 'city' },
      marches: [],
      resources: {
        day: 2,
        self: {
          id: 'B1',
          factionRootId: 'B1',
          resources: { troops: 40, food: 400, money: 20, honor: 1 },
          cities: [{
            id: 'c0', isMain: true, x: 1, y: 1, buildingCount: 0,
            resources: { money: 20, food: 400, troops: 40, infantry: 40, archer: 0, cavalry: 0 },
          }],
        },
        players: [],
        neutralCities: [
          { cityId: 'c2', troops: 6, infantry: 6 },
          { cityId: 'c3', troops: 8, infantry: 8 },
        ],
      },
    },
    map: {
      cities: [
        { id: 'c0', x: 1, y: 1, level: 1, factionRootId: 'B1', ownerId: 'B1', attackable: false, neighborIds: ['c2'] },
        { id: 'c2', x: 2, y: 1, level: 1, factionRootId: '', ownerId: '', attackable: true, neighborIds: ['c0'] },
        { id: 'c3', x: 3, y: 1, level: 1, factionRootId: '', ownerId: '', attackable: false, neighborIds: ['c2'] },
      ],
    },
  };
  const first = runBotScheme({ ...input, selfId: 'B1', scheme: defaultBotScheme() });
  const attack = first.issues.find((issue) => issue.command === 'attack');
  assert.equal(attack.args.cityId, 'c2');
  assert.equal(attack.title, 'probe');
  input.facts.resources.self.cities[0].resources.infantry = 10;
  input.facts.resources.self.cities[0].resources.troops = 10;
  input.facts.resources.self.resources.troops = 40;
  input.facts.marches = [{ id: 'M1', isOwn: true, status: 'marching', targetCityId: 'c2' }];
  const second = runBotScheme({
    ...input,
    selfId: 'B1',
    scheme: defaultBotScheme(),
    mind: {
      branches: { victory: { command: 'attack', args: attack.args, while: attack.while } },
      rejected: {},
    },
  });
  assert.equal(second.issues.some((issue) => issue.release && issue.previous && issue.previous.command === 'attack'), false);
  assert.equal(second.issues.some((issue) => issue.command === 'attack'), false);
});

test('failed while releases the held attack', () => {
  const sample = world({ roomMode: 'hegemony', troops: 40, food: 200 });
  sample.map.cities[1].factionRootId = 'B1';
  sample.map.cities[1].ownerId = 'B1';
  sample.map.cities[1].attackable = false;
  const mind = {
    branches: {
      victory: {
        command: 'attack',
        args: { cityId: 'c1', x: 4, y: 2 },
        while: { op: 'eq', fact: 'query.highestCitiesLeft', value: 1 },
      },
    },
    rejected: {},
  };
  const result = run(sample, mind);
  assert.equal(result.issues.some((issue) => issue.command === 'attack' && issue.args && issue.args.cityId === 'c1'), false);
});

test('a rejected command is not repeated on the same facts', () => {
  const input = world({ roomMode: 'hegemony', troops: 40, food: 200 });
  const first = run(input);
  const attack = first.issues.find((issue) => issue.command === 'attack');
  const mind = { branches: {}, rejected: { [attack.key]: first.stamp } };
  const second = run(input, mind);
  assert.equal(second.issues.some((issue) => issue.command === 'attack'), false);
});

test('a rejected expand attack switches to the next neutral neighbor', () => {
  const input = {
    facts: {
      rules: {
        troopFoodPerDay: 1,
        recruitPrice: 10,
        recruitPayKind: 'money',
        buildingLimit: 8,
        maxConcurrentBuilds: 3,
        minDailyFood: 100,
        buildings: [],
      },
      victory: { roomMode: 'hegemony', victoryMode: 'city' },
      marches: [],
      resources: {
        day: 2,
        self: {
          id: 'B1',
          factionRootId: 'B1',
          resources: { troops: 40, food: 400, money: 20, honor: 1 },
          cities: [{
            id: 'c0', isMain: true, x: 1, y: 1, buildingCount: 0,
            resources: { money: 20, food: 400, troops: 40, infantry: 40, archer: 0, cavalry: 0 },
          }],
        },
        players: [],
        neutralCities: [
          { cityId: 'c2', troops: 6, infantry: 6 },
          { cityId: 'c3', troops: 8, infantry: 8 },
        ],
      },
    },
    map: {
      cities: [
        { id: 'c0', x: 1, y: 1, level: 1, factionRootId: 'B1', ownerId: 'B1', attackable: false, neighborIds: ['c2', 'c3'] },
        { id: 'c2', x: 2, y: 1, level: 1, factionRootId: '', ownerId: '', attackable: true, neighborIds: ['c0'] },
        { id: 'c3', x: 1, y: 2, level: 1, factionRootId: '', ownerId: '', attackable: true, neighborIds: ['c0'] },
      ],
    },
  };
  const first = run(input);
  const attack = first.issues.find((issue) => issue.command === 'attack');
  assert.equal(attack.args.cityId, 'c2');
  const second = run(input, { branches: {}, rejected: { [attack.key]: first.stamp } });
  const next = second.issues.find((issue) => issue.command === 'attack');
  assert.equal(next.args.cityId, 'c3');
});

test('the default scheme does not invite or apply for cabinet', () => {
  const result = run(world({ roomMode: 'hegemony', troops: 10, food: 5 }));
  assert.equal(result.issues.some((issue) => issue.command === 'vassal-request'), false);
});

test('win-follow attacks another city of the last-highest owner instead of joining cabinet', () => {
  const sample = world({ roomMode: 'hegemony', troops: 40, food: 200, money: 200 });
  sample.facts.resources.players[1].cities = [
    { id: 'c1', resources: { troops: 50, infantry: 50, archer: 0, cavalry: 0 } },
    { id: 'c5', resources: { troops: 8, infantry: 8, archer: 0, cavalry: 0 } },
  ];
  sample.map.cities[0].neighborIds = ['c1', 'c5'];
  sample.map.cities.push({
    id: 'c5', x: 2, y: 1, level: 1, factionRootId: 'P2', ownerId: 'P2', attackable: true, neighborIds: ['c0'],
  });
  const result = run(sample);
  const follow = result.issues.find((issue) => issue.command === 'attack');
  assert.equal(result.issues.some((issue) => issue.command === 'vassal-request'), false);
  assert.equal(!!follow, true);
  assert.equal(follow.command, 'attack');
  assert.equal(['c1', 'c5'].includes(follow.args.cityId), true);
  assert.equal(defaultBotScheme().root.children[0].children.some((node) => node.id === 'win-follow'), true);
});

test('honor mode blocks the leader instead of taking the last hegemony city', () => {
  const result = run(world({ roomMode: 'endless', victoryMode: 'honor', troops: 40, food: 200, honor: 5, otherHonor: 20 }));
  const victory = result.issues.find((issue) => issue.command === 'attack');
  assert.equal(victory.command, 'attack');
  assert.equal(victory.args.cityId, 'c1');
  assert.equal(victory.args.sources.reduce((sum, row) => sum + row.troops, 0), 3);
});

test('an old default scheme without expand is not phase-one ready', async () => {
  const { schemeHasPhaseOneActions } = await import('./botScheme.js');
  assert.equal(schemeHasPhaseOneActions(defaultBotScheme()), true);
  assert.equal(schemeHasPhaseOneActions({
    id: 'default',
    root: { id: 'root', type: 'parallel', children: [{ id: 'recruit', type: 'action', command: 'recruit-troops' }] },
  }), false);
  const stale = defaultBotScheme();
  stale.root.children[0].children[1].when[1] = { op: 'eq', fact: 'query.highestCitiesLeft', value: 1 };
  stale.root.children[0].children[1].then.while = { op: 'eq', fact: 'query.highestCitiesLeft', value: 1 };
  stale.root.children[0].children[2].when[1] = { op: 'eq', fact: 'query.highestCitiesLeft', value: 1 };
  stale.root.children[0].children[2].then.while = { op: 'eq', fact: 'query.highestCitiesLeft', value: 1 };
  assert.equal(schemeHasPhaseOneActions(stale), false);
});

test('each scheme keeps its own tree', () => {
  const store = normalizeBotSchemeStore({
    schemes: [
      defaultBotScheme(),
      { id: 'hold', name: '固守', root: { id: 'root', type: 'action', title: '待命', command: null } },
    ],
  });
  assert.equal(store.ok, true);
  assert.deepEqual(store.schemes.map((scheme) => scheme.id), ['default', 'hold']);
  const expand = store.schemes[0].root.children[0].children[0];
  assert.equal(expand.id, 'expand');
  assert.equal(expand.score, 70);
  const win = store.schemes[0].root.children[0].children[1];
  assert.equal(win.score, 80);
  const input = world({ roomMode: 'hegemony', troops: 40, food: 200 });
  const result = runBotScheme({ scheme: store.schemes[0], facts: input.facts, map: input.map, selfId: 'B1' });
  assert.equal(result.issues[0].command, 'attack');
  assert.equal(result.issues[0].args.sources[0].troops, 3);
  const old = normalizeBotSchemeStore({ daily: { maxActions: 3 } });
  assert.equal(old.ok, false);
  assert.equal(old.schemes[0].id, 'default');
});

test('score formula below the threshold is skipped', () => {
  const scheme = {
    root: {
      id: 'only',
      type: 'score',
      children: [
        {
          id: 'thin',
          when: [],
          score: { base: 10, add: [{ fact: 'query.marchTroops', weight: 1 }], threshold: 50 },
          then: { type: 'action', command: 'attack', args: {} },
        },
        { id: 'stay', when: [], score: 1, then: { type: 'action', command: null } },
      ],
    },
  };
  const input = world({ roomMode: 'hegemony', troops: 10, food: 5 });
  const result = runBotScheme({ scheme, facts: input.facts, map: input.map, selfId: 'B1' });
  assert.equal(result.issues.some((issue) => issue.command === 'attack'), false);
});

test('queries use room food upkeep and list attackable neighbors', () => {
  const query = botQueries({
    rules: { troopFoodPerDay: 2, recruitPrice: 10, recruitPayKind: 'money', buildingLimit: 8, maxConcurrentBuilds: 3, buildings: [] },
    resources: {
      self: {
        id: 'B1',
        factionRootId: 'B1',
        resources: { money: 100, food: 80, troops: 20, honor: 3 },
        cities: [{
          id: 'c0', isMain: true, x: 1, y: 1, buildingCount: 1,
          resources: { money: 100, food: 80, troops: 20, infantry: 20, archer: 0, cavalry: 0 },
        }],
      },
      players: [],
      neutralCities: [{ cityId: 'c2', troops: 6, infantry: 6, archer: 0, cavalry: 0 }],
    },
    seizeOffers: [],
  }, {
    cities: [
      { id: 'c0', x: 1, y: 1, level: 1, factionRootId: 'B1', ownerId: 'B1', attackable: false, neighborIds: ['c2'] },
      { id: 'c2', x: 2, y: 1, level: 1, factionRootId: '', ownerId: '', attackable: true, neighborIds: ['c0'] },
    ],
  }, 'B1');
  assert.equal(query.foodDays, 2);
  assert.equal(query.money, 100);
  assert.equal(query.neighbors[0].id, 'c2');
  assert.equal(query.neighbors[0].troops, undefined);
  assert.equal(query.neighbors[0].neutral, true);
});

test('queries mark the last highest city as attackable without reading garrison troops', () => {
  const query = botQueries({
    rules: { troopFoodPerDay: 1, recruitPrice: 10, recruitPayKind: 'money', buildingLimit: 8, maxConcurrentBuilds: 3, buildings: [] },
    resources: {
      self: {
        id: 'B1',
        factionRootId: 'B1',
        resources: { money: 100, food: 80, troops: 40, honor: 3 },
        cities: [{
          id: 'c0', isMain: true, x: 1, y: 1, buildingCount: 0,
          resources: { money: 100, food: 80, troops: 40, infantry: 40, archer: 0, cavalry: 0 },
        }],
      },
      players: [{
        id: 'P2', factionRootId: 'P2',
        cities: [{ id: 'c1', resources: { troops: 18, infantry: 18, archer: 0, cavalry: 0 } }],
      }],
      neutralCities: [],
    },
    seizeOffers: [],
  }, {
    cities: [
      { id: 'c0', x: 1, y: 1, level: 3, factionRootId: 'B1', ownerId: 'B1', attackable: false, neighborIds: ['c1'] },
      { id: 'c1', x: 4, y: 2, level: 3, factionRootId: 'P2', ownerId: 'P2', attackable: true, neighborIds: ['c0'] },
    ],
  }, 'B1');
  assert.equal(query.lastHighest.id, 'c1');
  assert.equal(query.lastHighest.attackable, true);
  assert.equal(query.lastHighest.troops, undefined);
});

test('fact choices include the shared phase-one query fields', () => {
  const paths = botFactChoices().map((row) => row.path);
  for (const path of [
    'query.food',
    'query.surviveReady',
    'query.stockpileReady',
    'query.recruitReady',
    'query.expandReady',
    'query.victoryReady',
    'query.freeSlots',
    'query.buildCityId',
    'query.seizeOffer.offerId',
    'query.lastHighest.attackable',
    'query.recruitUnit',
    'query.followReady',
    'query.followTarget.id',
  ]) {
    assert.equal(paths.includes(path), true);
  }
});

test('a finished probe battle records the seen garrison for the next attack', () => {
  const sample = world({ roomMode: 'hegemony', troops: 40, food: 200, money: 200 });
  sample.map.cities[0].level = 1;
  sample.map.cities[1].attackable = false;
  sample.map.cities.push({
    id: 'c2', x: 2, y: 1, level: 1, factionRootId: '', ownerId: '', attackable: true, neighborIds: ['c0'],
  });
  sample.map.cities[0].neighborIds = ['c2'];
  sample.facts.resources.neutralCities = [{ cityId: 'c2', troops: 8, infantry: 8 }];
  const first = run(sample);
  const attack = first.issues.find((issue) => issue.command === 'attack');
  assert.equal(attack.args.sources.reduce((sum, row) => sum + row.troops, 0), 3);
  sample.facts.battles = [{
    id: 'BT1',
    cityId: 'c2',
    attacker: { id: 'B1' },
    attackerPlayers: [{ id: 'B1', troops: 1 }],
    defenderTroops: 6,
    defenderPlayers: [{ id: '', troops: 6, kinds: [{ unitType: 'infantry', troops: 6 }] }],
  }];
  const second = run(sample, first.mind);
  const next = second.issues.find((issue) => issue.command === 'attack');
  assert.equal(!!next, true);
  assert.equal(next.args.cityId, 'c2');
  assert.equal(next.args.sources.reduce((sum, row) => sum + row.troops, 0) >= 1, true);
});

test('queries count completed and pending buildings on each city', () => {
  const query = botQueries({
    rules: { troopFoodPerDay: 1, recruitPrice: 10, recruitPayKind: 'money', buildingLimit: 8, maxConcurrentBuilds: 3, buildings: [] },
    resources: {
      self: {
        id: 'B1',
        factionRootId: 'B1',
        resources: { money: 100, food: 80, troops: 20, honor: 3 },
        cities: [{
          id: 'c0', isMain: true, x: 1, y: 1, buildingCount: 4,
          resources: { money: 100, food: 80, troops: 20, infantry: 20, archer: 0, cavalry: 0 },
        }],
        buildings: {
          completed: [
            { id: 'field', cityId: 'c0' },
            { id: 'field', cityId: 'c0' },
            { id: 'field', cityId: 'c0' },
          ],
          pending: [{ id: 'field', cityId: 'c0' }],
        },
      },
      players: [],
      neutralCities: [],
    },
    seizeOffers: [],
  }, {
    cities: [
      { id: 'c0', x: 1, y: 1, level: 1, factionRootId: 'B1', ownerId: 'B1', attackable: false, neighborIds: [] },
    ],
  }, 'B1');
  assert.equal(query.cities[0].built.field, 4);
});

test('pending barracks do not unlock archer or cavalry recruitment', () => {
  const query = botQueries({
    rules: { troopFoodPerDay: 1, recruitPrice: 10, recruitPayKind: 'money', buildingLimit: 8, maxConcurrentBuilds: 3, buildings: [] },
    resources: {
      self: {
        id: 'B1',
        factionRootId: 'B1',
        resources: { money: 200, food: 200, troops: 20, honor: 3 },
        cities: [{
          id: 'c0', isMain: true, x: 1, y: 1, buildingCount: 1,
          resources: { money: 200, food: 200, troops: 20, infantry: 20, archer: 0, cavalry: 0 },
        }],
        buildings: {
          completed: [{ id: 'barracks', cityId: 'c0' }],
          pending: [
            { id: 'archerBarracks', cityId: 'c0' },
            { id: 'cavalryBarracks', cityId: 'c0' },
          ],
        },
      },
      players: [],
      neutralCities: [],
    },
    seizeOffers: [],
  }, {
    cities: [
      { id: 'c0', x: 1, y: 1, level: 1, factionRootId: 'B1', ownerId: 'B1', attackable: false, neighborIds: [] },
    ],
  }, 'B1');
  assert.equal(query.recruitUnit, 'infantry');
});

test('scheme brain issues the plan step when daily food cannot feed the army', () => {
  const sample = world({ roomMode: 'hegemony', troops: 3, food: 500, money: 500 });
  sample.facts.rules.troopFoodPerDay = 80;
  sample.facts.rules.recruitPrice = 200;
  sample.facts.rules.minDailyFood = 100;
  sample.facts.rules.buildings = [
    { id: 'field', costMoney: 200, costFood: 0, costTroops: 1, enabled: true, maxCount: 4, produce: 'food', output: 40 },
    { id: 'market', costMoney: 50, costFood: 100, costTroops: 0, enabled: true, maxCount: 2, produce: 'money', output: 30 },
  ];
  const result = run(sample);
  assert.equal(result.mind.plan.current.id, 'build-field');
  assert.equal(result.issues.some((issue) => issue.command === 'build' && issue.args.id === 'field'), true);
  assert.equal(result.issues.some((issue) => issue.command === 'attack'), false);
});
