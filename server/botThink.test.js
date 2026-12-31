import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultBotScheme } from './botScheme.js';
import { assembleBotThink, battleAbortIssues, updateBotMetrics } from './botThink.js';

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

test('metrics accumulate probes, attacks and first attack round', () => {
  const probePlan = { steps: [
    { id: 'probe', command: 'attack', args: { cityId: 'c2', sources: [{ troops: 3 }] } },
  ] };
  const first = updateBotMetrics({}, probePlan, 2);
  assert.equal(first.thinkRounds, 1);
  assert.equal(first.cities.c2.probes, 1);
  assert.equal(first.firstAttackRound, null);

  const attackPlan = { steps: [
    { id: 'attack', command: 'attack', args: { cityId: 'c2', sources: [{ troops: 12 }, { troops: 8 }] } },
  ] };
  const second = updateBotMetrics({ metrics: first }, attackPlan, 4);
  assert.equal(second.thinkRounds, 2);
  assert.equal(second.cities.c2.probes, 1);
  assert.equal(second.cities.c2.attacks, 1);
  assert.equal(second.firstAttackRound, 4);
  assert.equal(second.totalAttackSend, 20);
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

test('typed archer attack is kept when infantry estimate would call it hopeless', () => {
  const sample = world({ food: 500, troops: 6, money: 500 });
  sample.facts.resources.self.cities[0].resources = { money: 500, food: 500, troops: 6, infantry: 0, archer: 6, cavalry: 0 };
  sample.facts.resources.self.cities[0].recruit = null;
  sample.facts.resources.self.buildings = {
    completed: [
      { id: 'field', cityId: 'c0' }, { id: 'field', cityId: 'c0' }, { id: 'field', cityId: 'c0' }, { id: 'field', cityId: 'c0' },
      { id: 'market', cityId: 'c0' }, { id: 'barracks', cityId: 'c0' },
    ],
    pending: [],
  };
  sample.facts.resources.self.cities[0].buildingCount = 6;
  sample.facts.marches = [];
  sample.facts.rules.battleDamageLevels = [];
  const result = assembleBotThink({
    brain: 'scheme',
    scheme: defaultBotScheme(),
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: {
      branches: {},
      rejected: {},
      probes: { c1: { ownerId: '', lastSend: 3, failures: 1, known: true, troops: 10, infantry: 10, archer: 0, cavalry: 0 } },
    },
    maxActions: 3,
    weights: { plan: { allowChip: 0, minMarkets: 1, minBarracks: 1 } },
  });
  const attack = result.issues.find((issue) => issue.command === 'attack' && issue.args && issue.args.cityId === 'c1');
  assert.equal(!!attack, true);
  const send = (attack.args.sources || []).reduce((sum, row) => sum + row.troops, 0);
  assert.equal(send >= 6, true);
});

test('old scheme and weights brains issue the same commands under one style', () => {
  const sample = world({ food: 500, troops: 8, money: 500 });
  sample.facts.rules.minDailyFood = 100;
  sample.facts.rules.minDailyMoney = 100;
  sample.facts.resources.self.cities[0].recruit = null;
  sample.facts.resources.self.buildings = {
    completed: [
      { id: 'field', cityId: 'c0' }, { id: 'field', cityId: 'c0' }, { id: 'field', cityId: 'c0' }, { id: 'field', cityId: 'c0' },
      { id: 'market', cityId: 'c0' }, { id: 'barracks', cityId: 'c0' },
    ],
    pending: [],
  };
  sample.facts.resources.self.cities[0].buildingCount = 6;
  sample.facts.marches = [];
  const shared = {
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: {
      branches: {},
      rejected: {},
      probes: { c1: { ownerId: '', lastSend: 6, failures: 2, known: false, nextSend: 9 } },
    },
    maxActions: 3,
    style: 'aggressive',
    weights: { plan: { maxProbeTimes: 2, minMarkets: 1, minBarracks: 1 } },
    scheme: defaultBotScheme(),
  };
  const scheme = assembleBotThink({ ...shared, brain: 'scheme' });
  const weights = assembleBotThink({ ...shared, brain: 'weights' });
  const brief = (result) => (result.issues || []).filter((issue) => issue.command).map((issue) => ({
    command: issue.command,
    args: issue.args || {},
  }));
  assert.deepEqual(brief(scheme), brief(weights));
});

test('known unbeatable city does not send a probe-sized attack', () => {
  const sample = world({ food: 500, troops: 8, money: 500 });
  sample.facts.rules.minDailyFood = 100;
  sample.facts.rules.minDailyMoney = 100;
  sample.facts.rules.battleDamageLevels = [];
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
      probes: { c1: { ownerId: '', lastSend: 3, failures: 1, known: true, troops: 40, infantry: 40, archer: 0, cavalry: 0 } },
    },
    maxActions: 3,
    style: 'aggressive',
    weights: { plan: { allowChip: 0, minMarkets: 1 } },
  });
  const small = (result.issues || []).some((issue) => {
    if (issue.command !== 'attack' || !issue.args || issue.args.cityId !== 'c1') return false;
    const send = (issue.args.sources || []).reduce((sum, row) => sum + (row.troops || 0), 0);
    return send <= 3;
  });
  assert.equal(small, false);
});

function lateWorld({ attackablePeak = false, knownPeak = false, peakTroops = 40 } = {}) {
  return {
    facts: {
      rules: {
        troopFoodPerDay: 1,
        recruitPrice: 10,
        recruitPayKind: 'money',
        buildingLimit: 8,
        maxConcurrentBuilds: 3,
        buildings: [],
        battleDamageLevels: [],
      },
      victory: { roomMode: 'hegemony', victoryMode: 'city' },
      marches: [],
      diplomacy: { relations: [], requests: [] },
      resources: {
        day: 30,
        self: {
          id: 'B1',
          factionRootId: 'B1',
          resources: { troops: 20, food: 400, money: 400, honor: 10 },
          cities: [{
            id: 'c0', isMain: true, x: 1, y: 1, buildingCount: 2,
            resources: { money: 400, food: 400, troops: 20, infantry: 20, archer: 0, cavalry: 0 },
          }],
        },
        players: [
          { id: 'B1', factionRootId: 'B1', resources: { troops: 20, food: 400, honor: 10 }, cities: [{ id: 'c0', isMain: true }] },
          { id: 'P9', factionRootId: 'P9', resources: { troops: 40, food: 400, honor: 10 }, cities: [{ id: 'peak', isMain: true }, { id: 'side' }] },
        ],
      },
    },
    map: {
      cities: [
        { id: 'c0', name: '主城', x: 1, y: 1, level: 1, neighborIds: ['side'], ownerId: 'B1', factionRootId: 'B1', occupied: true, attackable: false },
        { id: 'side', name: '邻城', x: 2, y: 1, level: 1, neighborIds: ['c0', 'peak'], ownerId: 'P9', factionRootId: 'P9', occupied: true, attackable: true },
        { id: 'peak', name: '最高城', x: 3, y: 1, level: 2, neighborIds: ['side'], ownerId: 'P9', factionRootId: 'P9', occupied: true, attackable: attackablePeak },
      ],
    },
    mind: {
      branches: {},
      rejected: {},
      probes: knownPeak ? { peak: { known: true, ownerId: 'P9', troops: peakTroops, infantry: peakTroops, archer: 0, cavalry: 0 } } : {},
    },
  };
}

test('late hegemony prefers alliance over farming when the highest city cannot be taken yet', () => {
  const sample = lateWorld();
  sample.facts.diplomacy.relations = [{ lordId: 'B8', vassalId: 'B9' }];
  const result = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 3,
    style: 'steady',
    weights: { late: { allowAlly: 1, allowSplit: 1, seekRate: 0 }, styles: { steady: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 } } },
  });
  assert.equal(result.picked.id === 'ally' || result.picked.id === 'reply', true);
});

test('late hegemony does not pick alliance when allowAlly is off', () => {
  const sample = lateWorld();
  const result = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 3,
    style: 'steady',
    weights: { late: { allowAlly: 0, allowSplit: 1 }, styles: { steady: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 } } },
  });
  assert.equal(result.picked.id === 'ally' || result.picked.id === 'reply', false);
});

test('joined caution does not lock onto a known low city when a higher neighbor can still be attacked', () => {
  const sample = lateWorld({ attackablePeak: true });
  sample.facts.diplomacy.relations = [{ lordId: 'B1', vassalId: 'B3' }];
  sample.map.cities[0].neighborIds = ['side', 'peak'];
  sample.map.cities[2].neighborIds = ['side', 'c0'];
  sample.mind.probes = { side: { known: true, ownerId: 'P9', troops: 8, infantry: 8, archer: 0, cavalry: 0 } };
  const result = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 3,
    style: 'steady',
    weights: { late: { allowAlly: 0, allowSplit: 1, seekRate: 0 }, styles: { steady: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 } } },
  });
  const focus = result.intent && result.intent.focusCityId;
  const target = result.plan && result.plan.targetId;
  const lateId = result.query && result.query.lateTarget && result.query.lateTarget.id;
  assert.equal(focus === 'peak' || target === 'peak' || lateId === 'peak', true);
});

test('a joined lord probes a stepping neighbor when the highest city is not attackable', () => {
  const sample = lateWorld();
  sample.facts.diplomacy.relations = [{ lordId: 'B1', vassalId: 'B3' }];
  const result = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 3,
    style: 'steady',
    weights: { late: { allowAlly: 0, allowSplit: 1, seekRate: 0 }, styles: { steady: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 } } },
  });
  assert.equal(result.picked.id === 'probe' || result.picked.id === 'attack' || result.picked.id === 'chip', true);
  assert.equal(result.issues.some((issue) => issue.command === 'attack'), true);
});

test('a joined lord probes an unknown highest city instead of farming', () => {
  const sample = lateWorld({ attackablePeak: true });
  sample.map.cities[0].neighborIds = ['side', 'peak'];
  sample.map.cities[2].neighborIds = ['side', 'c0'];
  sample.facts.diplomacy.relations = [{ lordId: 'B1', vassalId: 'B3' }];
  const result = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 3,
    style: 'steady',
    weights: { late: { allowAlly: 1, allowSplit: 1, seekRate: 0 }, styles: { steady: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 } } },
  });
  assert.equal(result.picked.id === 'probe' || result.picked.id === 'attack' || result.picked.id === 'chip', true);
  assert.equal(result.issues.some((issue) => issue.command === 'attack'), true);
});

test('an incoming alliance request is answered even when farm would otherwise win', () => {
  const sample = lateWorld();
  sample.facts.diplomacy.relations = [{ lordId: 'B1', vassalId: 'B3' }];
  sample.facts.diplomacy.requests = [{ id: 'R1', kind: 'invite', role: 'incoming', fromId: 'B8' }];
  const result = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 3,
    style: 'steady',
    weights: { late: { allowAlly: 1, allowSplit: 1, seekRate: 0 }, styles: { steady: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 } } },
  });
  const reply = result.issues.find((issue) => issue.command === 'vassal-response');
  assert.equal(!!reply, true);
  assert.equal(reply.args.requestId, 'R1');
});

test('a known unbeatable city recruits instead of sending a chip', () => {
  const sample = lateWorld({ attackablePeak: true, knownPeak: true, peakTroops: 269 });
  sample.map.cities[0].neighborIds = ['side', 'peak'];
  sample.map.cities[2].neighborIds = ['side', 'c0'];
  sample.facts.resources.self.resources.troops = 6;
  sample.facts.resources.self.cities[0].resources.troops = 6;
  sample.facts.resources.self.cities[0].resources.infantry = 6;
  const result = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 3,
    style: 'steady',
    weights: { late: { allowAlly: 1, allowSplit: 1, seekRate: 0 }, styles: { steady: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 } } },
  });
  assert.equal(result.issues.some((issue) => issue.command === 'attack' && issue.args && (issue.args.sources || []).reduce((sum, row) => sum + (row.troops || 0), 0) <= 3), false);
  assert.equal(result.issues.some((issue) => issue.command === 'recruit-troops'), true);
});

test('joined hegemony attacks a known winnable highest city before allying', () => {
  const sample = lateWorld({ attackablePeak: true, knownPeak: true, peakTroops: 2 });
  sample.facts.diplomacy.relations = [{ lordId: 'B1', vassalId: 'B3' }];
  sample.facts.resources.self.resources.troops = 40;
  sample.facts.resources.self.cities[0].resources.troops = 40;
  sample.facts.resources.self.cities[0].resources.infantry = 40;
  const result = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 3,
    style: 'steady',
    weights: { late: { allowAlly: 1, allowSplit: 1, seekRate: 0 }, styles: { steady: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 } } },
  });
  assert.equal(result.picked.id, 'attack');
});

function lateVassalWorld({ allowSplit = 1 } = {}) {
  const sample = lateWorld({ attackablePeak: true });
  sample.facts.diplomacy.relations = [{ lordId: 'B2', vassalId: 'B1', money: 9000, food: 9000, troops: 9000 }];
  sample.facts.resources.self.factionRootId = 'B2';
  sample.facts.resources.self.cities[0].resources.money = 80;
  sample.facts.resources.self.cities[0].resources.food = 40;
  sample.facts.resources.self.resources.money = 80;
  sample.facts.resources.self.resources.food = 40;
  sample.facts.resources.players = [
    { id: 'B1', factionRootId: 'B2', resources: { troops: 20, food: 40, money: 80, honor: 10 }, cities: [{ id: 'c0', isMain: true }] },
    { id: 'B2', factionRootId: 'B2', resources: { troops: 30, food: 9000, money: 9000, honor: 20 }, cities: [{ id: 'lord-main', isMain: true }] },
    { id: 'P9', factionRootId: 'P9', resources: { troops: 40, food: 400, money: 7777, honor: 10 }, cities: [{ id: 'peak', isMain: true }, { id: 'side' }] },
  ];
  sample.facts.transports = { tasks: [] };
  sample.map.cities.push({
    id: 'ally-city', name: '同势力邻城', x: 1, y: 2, level: 1, neighborIds: ['c0'], ownerId: 'B2', factionRootId: 'B2', occupied: true, attackable: true,
  });
  sample.map.cities[0].neighborIds = ['side', 'ally-city'];
  sample.weights = { late: { allowAlly: 1, allowSplit }, styles: { steady: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 } } };
  return sample;
}

test('late vassal hauls only food to the lord main city and does not attack the highest city', () => {
  const sample = lateVassalWorld();
  const result = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 8,
    style: 'steady',
    weights: sample.weights,
  });
  const haul = result.issues.find((issue) => (
    (issue.command === 'transport-resource' || issue.command === 'transport-task-create')
    && issue.args && issue.args.targetCityId === 'lord-main'
  ));
  assert.equal(!!haul, true);
  const foodLoad = haul.command === 'transport-task-create'
    ? (haul.args.loads || []).find((load) => load && load.kind === 'food')
    : (haul.args.kind === 'food' ? haul.args : null);
  const moneyLoad = haul.command === 'transport-task-create'
    ? (haul.args.loads || []).find((load) => load && load.kind === 'money')
    : (haul.args.kind === 'money' ? haul.args : null);
  assert.equal(!!foodLoad, true);
  assert.equal(foodLoad.amount, 40);
  assert.equal(!!moneyLoad, false);
  assert.equal(result.issues.some((issue) => issue.command === 'attack' && issue.args && issue.args.cityId === 'peak'), false);
  assert.equal(result.issues.some((issue) => issue.command === 'attack' && issue.args && issue.args.cityId === 'ally-city'), false);
});

test('a joined food hauler also builds food production after hauling', () => {
  const sample = lateVassalWorld();
  sample.facts.rules.buildings = [
    { id: 'field', costMoney: 30, costFood: 0, costTroops: 0, enabled: true, maxCount: 4, produce: 'food', output: 40 },
    { id: 'market', costMoney: 50, costFood: 10, costTroops: 0, enabled: true, maxCount: 2, produce: 'money', output: 30 },
  ];
  sample.facts.rules.buildingLimit = 8;
  sample.facts.resources.self.cities[0].buildingCount = 1;
  sample.facts.resources.self.buildings = {
    completed: [{ id: 'field', cityId: 'c0' }],
    pending: [],
  };
  const result = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 8,
    style: 'steady',
    weights: sample.weights,
  });
  assert.equal(result.issues.some((issue) => (
    (issue.command === 'transport-resource' || issue.command === 'transport-task-create')
    && issue.args && issue.args.targetCityId === 'lord-main'
  )), true);
  assert.equal(result.issues.some((issue) => issue.command === 'build' && issue.args && issue.args.id === 'field'), true);
});

test('late vassal does not haul when split is closed', () => {
  const sample = lateVassalWorld({ allowSplit: 0 });
  const result = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 8,
    style: 'steady',
    weights: sample.weights,
  });
  assert.equal(result.issues.some((issue) => (issue.command === 'transport-resource' || issue.command === 'transport-task-create') && issue.args && issue.args.targetCityId === 'lord-main'), false);
});

test('abort estimate uses typed battle armies instead of treating everyone as infantry', () => {
  const issues = battleAbortIssues({
    uid: -1,
    rules: { battleDamageLevels: [] },
    battles: [{
      id: 'bt1',
      cityId: 'c2',
      attackerTroops: 6,
      defenderTroops: 10,
      attacker: { id: 'B1', uid: -1 },
      attackerArmies: [{ unitType: 'archer', troops: 6 }],
      defenderArmies: [{ unitType: 'infantry', troops: 10 }],
    }],
    marches: [{ id: 'M1', isOwn: true, status: 'fighting', targetCityId: 'c2', battleId: 'bt1', troops: 6, unitType: 'archer' }],
  }, 'B1', { abortMaxRatio: 0, abortHopelessFight: 1, allowChip: 0 });
  assert.equal(issues.length, 0);
});

test('before the first relation a steady bot prefers attack when seek rate is 0', () => {
  const sample = lateWorld();
  const result = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 3,
    style: 'steady',
    weights: { late: { allowAlly: 1, allowSplit: 1, seekRate: 0 }, styles: { steady: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 } } },
  });
  assert.equal(result.picked.id === 'attack' || result.picked.id === 'probe', true);
});

test('before the first relation seek rate 100 prefers alliance', () => {
  const sample = lateWorld();
  const result = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 3,
    style: 'steady',
    weights: { late: { allowAlly: 1, allowSplit: 1, seekRate: 100 }, styles: { steady: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 } } },
  });
  assert.equal(result.picked.id === 'ally' || result.picked.id === 'reply', true);
});

test('after the first relation an unjoined bot prefers alliance', () => {
  const sample = lateWorld();
  sample.facts.diplomacy.relations = [{ lordId: 'B8', vassalId: 'B9' }];
  const result = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 3,
    style: 'steady',
    weights: { late: { allowAlly: 1, allowSplit: 1, seekRate: 0 }, styles: { steady: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 } } },
  });
  assert.equal(result.picked.id === 'ally' || result.picked.id === 'reply', true);
});

test('an unjoined bot does not apply to a neighbor who already joined', () => {
  const sample = lateWorld();
  sample.facts.uid = -1;
  sample.facts.diplomacy.relations = [{ lordId: 'B8', vassalId: 'P9', vassalUid: -9 }];
  sample.facts.resources.players.push(
    { id: 'B3', factionRootId: 'B3', resources: { troops: 8, food: 200, honor: 4 }, cities: [{ id: 'free', isMain: true }] },
  );
  sample.map.cities.push({
    id: 'free', name: '未结盟城', x: 1, y: 2, level: 1, neighborIds: ['c0'], ownerId: 'B3', factionRootId: 'B3', occupied: true, attackable: true,
  });
  sample.map.cities[0].neighborIds = ['side', 'free'];
  const result = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 3,
    style: 'steady',
    weights: { late: { allowAlly: 1, allowSplit: 1, seekRate: 0 }, styles: { steady: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 } } },
  });
  const request = result.issues.find((issue) => issue.command === 'vassal-request');
  assert.equal(!!request, true);
  assert.equal(request.args.to, 'B3');
});

test('a joined lord promotes a vassal to cabinet when split is on', () => {
  const sample = lateWorld();
  sample.facts.diplomacy.costs = { cabinetMax: 3 };
  sample.facts.diplomacy.relations = [{ lordId: 'B1', vassalId: 'B3', cabinet: false }];
  const result = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 8,
    style: 'steady',
    weights: { late: { allowAlly: 1, allowSplit: 1, seekRate: 0 }, styles: { steady: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 } } },
  });
  assert.equal(result.issues.some((issue) => issue.command === 'vassal-cabinet' && issue.args && issue.args.vassalId === 'B3'), true);
});

test('a joined vassal applies for cabinet when split is on', () => {
  const sample = lateVassalWorld();
  sample.facts.diplomacy.costs = { cabinetMax: 3 };
  sample.facts.diplomacy.relations = [{ lordId: 'B2', vassalId: 'B1', cabinet: false, money: 9000, food: 9000, troops: 9000 }];
  const result = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 8,
    style: 'steady',
    weights: sample.weights,
  });
  assert.equal(result.issues.some((issue) => issue.command === 'vassal-cabinet-apply'), true);
});

test('cabinet conversion stays off when split is closed', () => {
  const sample = lateWorld();
  sample.facts.diplomacy.costs = { cabinetMax: 3 };
  sample.facts.diplomacy.relations = [{ lordId: 'B1', vassalId: 'B3', cabinet: false }];
  const result = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 8,
    style: 'steady',
    weights: { late: { allowAlly: 1, allowSplit: 0, seekRate: 0 }, styles: { steady: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 } } },
  });
  assert.equal(result.issues.some((issue) => issue.command === 'vassal-cabinet'), false);
});

test('allowAlly off does not pick alliance after the first relation', () => {
  const sample = lateWorld();
  sample.facts.diplomacy.relations = [{ lordId: 'B8', vassalId: 'B9' }];
  const result = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 3,
    style: 'steady',
    weights: { late: { allowAlly: 0, allowSplit: 1, seekRate: 100 }, styles: { steady: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 } } },
  });
  assert.equal(result.picked.id === 'ally' || result.picked.id === 'reply', false);
});

test('a joined vassal converts or hauls when split is on, and does neither when split is off', () => {
  const sample = lateVassalWorld();
  sample.facts.diplomacy.costs = { cabinetMax: 3 };
  const on = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 8,
    style: 'steady',
    weights: sample.weights,
  });
  assert.equal(on.issues.some((issue) => (
    issue.command === 'vassal-cabinet-apply'
    || ((issue.command === 'transport-resource' || issue.command === 'transport-task-create') && issue.args && issue.args.targetCityId === 'lord-main')
  )), true);
  assert.equal(on.issues.some((issue) => issue.command === 'attack' && issue.args && issue.args.cityId === 'peak'), false);

  const closed = lateVassalWorld({ allowSplit: 0 });
  closed.facts.diplomacy.costs = { cabinetMax: 3 };
  const off = assembleBotThink({
    facts: closed.facts,
    map: closed.map,
    selfId: 'B1',
    mind: closed.mind,
    maxActions: 8,
    style: 'steady',
    weights: closed.weights,
  });
  assert.equal(off.issues.some((issue) => issue.command === 'vassal-cabinet-apply' || issue.command === 'vassal-cabinet'), false);
  assert.equal(off.issues.some((issue) => (issue.command === 'transport-resource' || issue.command === 'transport-task-create') && issue.args && issue.args.targetCityId === 'lord-main'), false);
});

test('a converting lord does not rebuild the market it just demolished', () => {
  const sample = lateWorld({ attackablePeak: true });
  sample.facts.diplomacy.relations = [{ lordId: 'B1', vassalId: 'B3' }];
  sample.facts.diplomacy.costs = { cabinetMax: 3 };
  sample.facts.rules.buildings = [
    { id: 'field', costMoney: 30, costFood: 0, costTroops: 0, enabled: true, maxCount: 4, produce: 'food', output: 40 },
    { id: 'market', costMoney: 50, costFood: 10, costTroops: 0, enabled: true, maxCount: 2, produce: 'money', output: 30 },
    { id: 'barracks', costMoney: 60, costFood: 20, costTroops: 0, enabled: true, maxCount: 2, produce: 'none', output: 0 },
    { id: 'archerBarracks', costMoney: 60, costFood: 20, costTroops: 0, enabled: true, maxCount: 2, produce: 'none', output: 0 },
  ];
  sample.facts.resources.self.cities[0].buildingCount = 7;
  sample.facts.resources.self.buildings = {
    completed: [
      { id: 'field', cityId: 'c0' },
      { id: 'field', cityId: 'c0' },
      { id: 'barracks', cityId: 'c0' },
    ],
    pending: [],
  };
  const result = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 3,
    style: 'steady',
    weights: { late: { allowAlly: 1, allowSplit: 1, seekRate: 0 }, styles: { steady: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 } } },
  });
  assert.equal(result.issues.some((issue) => issue.command === 'build' && issue.args && issue.args.id === 'market'), false);
});
