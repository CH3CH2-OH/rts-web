import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultBotPlanConfig } from './botConfig.js';
import { botQueries, botFactStamp } from './botScheme.js';
import { compactBotPlan, estimateFight, planBotDay, planIssues } from './botPlan.js';

function rules(extra) {
  return {
    troopFoodPerDay: 80,
    recruitPrice: 200,
    recruitPayKind: 'money',
    buildingLimit: 8,
    maxConcurrentBuilds: 3,
    minDailyFood: 100,
    minDailyMoney: 100,
    battleDamageLevels: [{ times: 3, multiplier: 2 }, { times: 5, multiplier: 3 }, { times: 8, multiplier: 4 }],
    buildings: [
      { id: 'field', costMoney: 200, costFood: 0, costTroops: 1, enabled: true, maxCount: 4, produce: 'food', output: 40 },
      { id: 'market', costMoney: 50, costFood: 100, costTroops: 0, enabled: true, maxCount: 2, produce: 'money', output: 30 },
      { id: 'barracks', costMoney: 60, costFood: 20, costTroops: 0, enabled: true, maxCount: 2, produce: 'none', output: 0 },
    ],
    ...(extra || {}),
  };
}

function fedRules() {
  return rules({
    troopFoodPerDay: 10,
    buildings: [
      { id: 'field', costMoney: 200, costFood: 0, costTroops: 1, enabled: true, maxCount: 4, produce: 'food', output: 80 },
      { id: 'market', costMoney: 50, costFood: 100, costTroops: 0, enabled: true, maxCount: 2, produce: 'money', output: 30 },
      { id: 'barracks', costMoney: 60, costFood: 20, costTroops: 0, enabled: true, maxCount: 2, produce: 'none', output: 0 },
    ],
  });
}

function world({ money, food, troops, buildings, neighborTroops, probes, day, fed }) {
  const built = buildings || [];
  return {
    facts: {
      rules: fed ? fedRules() : rules(),
      victory: { roomMode: 'hegemony', victoryMode: 'city' },
      marches: [],
      resources: {
        day: day || 2,
        self: {
          id: 'B1',
          factionRootId: 'B1',
          resources: { money, food, troops, honor: 1 },
          buildings: { completed: built.map((id) => ({ id, cityId: 'c0' })), pending: [] },
          cities: [{
            id: 'c0', isMain: true, x: 1, y: 1, buildingCount: built.length,
            resources: { money, food, troops, infantry: troops, archer: 0, cavalry: 0 },
          }],
        },
        players: [
          { id: 'B1', factionRootId: 'B1', resources: { troops, food, honor: 1 }, cities: [{ id: 'c0' }] },
        ],
        neutralCities: [{ cityId: 'c2', troops: neighborTroops == null ? 8 : neighborTroops, infantry: neighborTroops == null ? 8 : neighborTroops, archer: 0, cavalry: 0 }],
      },
    },
    map: {
      cities: [
        { id: 'c0', x: 1, y: 1, level: 1, factionRootId: 'B1', ownerId: 'B1', attackable: false, neighborIds: ['c2'] },
        { id: 'c2', x: 2, y: 1, level: 2, factionRootId: '', ownerId: '', attackable: true, neighborIds: ['c0'] },
      ],
    },
    probes: probes || {},
  };
}

function planOf(sample, mind, planConfig) {
  const query = botQueries(sample.facts, sample.map, 'B1', { probes: sample.probes });
  return planBotDay({ facts: sample.facts, query, mind: mind || {}, planConfig });
}

test('short troops and low daily food keep one troop and build a field first', () => {
  const sample = world({ money: 500, food: 500, troops: 3, buildings: [], neighborTroops: 8 });
  const plan = planOf(sample);
  assert.equal(plan.current.id, 'build-field');
  assert.equal(plan.current.command, 'build');
  assert.equal(plan.current.args.id, 'field');
  assert.equal(plan.steps.some((step) => step.command === 'attack'), false);
  assert.equal(plan.goal.win, '占领最高等级城');
});

test('zero troops recruit one before trying to build a field', () => {
  const sample = world({ money: 500, food: 500, troops: 0, buildings: [], neighborTroops: 8 });
  const plan = planOf(sample);
  assert.equal(plan.current.id, 'recruit-one');
  assert.equal(plan.current.command, 'recruit-troops');
  assert.equal(plan.current.args.qty, 1);
});

test('empty slots do not fill markets before planned fields', () => {
  const sample = world({ money: 5000, food: 500, troops: 3, buildings: [], neighborTroops: 8 });
  const plan = planOf(sample);
  assert.equal(plan.steps.some((step) => step.command === 'build' && step.args.id === 'market'), false);
  assert.equal(plan.current.args.id, 'field');
});

test('unknown targets do not read hidden neighbor troops', () => {
  const low = world({ money: 5000, food: 2000, troops: 20, buildings: ['field', 'field', 'field', 'field', 'market', 'barracks'], neighborTroops: 6, fed: true });
  const high = world({ money: 5000, food: 2000, troops: 20, buildings: ['field', 'field', 'field', 'field', 'market', 'barracks'], neighborTroops: 300, fed: true });
  const first = planOf(low);
  const second = planOf(high);
  assert.equal(first.current.command, 'attack');
  assert.equal(second.current.command, 'attack');
  const send = (plan) => (plan.current.args.sources || []).reduce((sum, row) => sum + row.troops, 0);
  assert.equal(send(first), 3);
  assert.equal(send(second), 3);
  assert.equal(first.current.args.sources[0].unitType, 'infantry');
});

test('known targets use counters and damage levels instead of defender plus one', () => {
  const sample = world({
    money: 5000,
    food: 4000,
    troops: 12,
    buildings: ['field', 'field', 'field', 'field', 'market', 'barracks'],
    fed: true,
    probes: {
      c2: { ownerId: '', lastSend: 3, failures: 1, known: true, troops: 10, infantry: 10, archer: 0, cavalry: 0 },
    },
  });
  sample.facts.resources.self.cities[0].resources.archer = 12;
  sample.facts.resources.self.cities[0].resources.infantry = 0;
  sample.facts.resources.self.resources.troops = 12;
  const plan = planOf(sample);
  assert.equal(plan.current.command, 'attack');
  const send = (plan.current.args.sources || []).reduce((sum, row) => sum + row.troops, 0);
  assert.equal(send < 11, true);
  const fight = estimateFight(
    { infantry: 0, archer: send, cavalry: 0 },
    { infantry: 10, archer: 0, cavalry: 0 },
    sample.facts.rules.battleDamageLevels,
  );
  assert.equal(fight.win, true);
});

test('a known city that cannot be won recruits instead of chipping', () => {
  const sample = world({
    money: 5000,
    food: 4000,
    troops: 6,
    buildings: ['field', 'field', 'field', 'field', 'market', 'barracks'],
    fed: true,
    probes: {
      c2: { ownerId: '', lastSend: 3, failures: 1, known: true, troops: 20, infantry: 20, archer: 0, cavalry: 0 },
    },
  });
  const defaultPlan = planOf(sample);
  assert.equal(defaultPlan.steps.some((step) => step.id === 'chip'), false);
  assert.equal(defaultPlan.current.command, 'recruit-troops');

  const guardedPlan = planOf(sample, {}, { chipMinAttackerLeft: 999, chipDefenderDrop: 0 });
  assert.equal(guardedPlan.steps.some((step) => step.command === 'attack'), false);
});

test('a rejected city blocks on matching stamp, reopens on stale stamp or TTL expiry', () => {
  const sample = world({
    money: 5000,
    food: 4000,
    troops: 20,
    buildings: ['field', 'field', 'field', 'field', 'market', 'barracks'],
    fed: true,
    probes: {
      c2: { ownerId: '', lastSend: 3, failures: 1, known: true, troops: 4, infantry: 4, archer: 0, cavalry: 0 },
    },
  });
  const query = botQueries(sample.facts, sample.map, 'B1', { probes: sample.probes });
  const factStamp = botFactStamp(sample.facts, query);
  const key = `attack:attack:${JSON.stringify({ cityId: 'c2' })}`;
  const day = sample.facts.resources.day;

  const blocked = planBotDay({
    facts: sample.facts, query, planConfig: {}, stamp: factStamp,
    mind: { rejected: { [key]: factStamp }, rejectedDay: { [key]: day } },
  });
  assert.equal(blocked.steps.some((step) => step.command === 'attack'), false);

  const stale = planBotDay({
    facts: sample.facts, query, planConfig: {}, stamp: factStamp,
    mind: { rejected: { [key]: 'stale' }, rejectedDay: { [key]: day } },
  });
  assert.equal(stale.current.command, 'attack');

  const expired = planBotDay({
    facts: sample.facts, query, planConfig: { rejectedTtlDays: 1 }, stamp: factStamp,
    mind: { rejected: { [key]: factStamp }, rejectedDay: { [key]: 0 } },
  });
  assert.equal(expired.current.command, 'attack');
});

test('a known archer garrison with no cavalry sends the cavalry barracks first', () => {
  const sample = world({
    money: 5000,
    food: 4000,
    troops: 20,
    buildings: ['field', 'field', 'market', 'barracks'],
    fed: true,
    probes: {
      c2: { ownerId: '', lastSend: 3, failures: 1, known: true, troops: 20, infantry: 0, archer: 20, cavalry: 0 },
    },
  });
  sample.facts.rules.buildings.push({ id: 'cavalryBarracks', costMoney: 60, costFood: 20, costTroops: 0, enabled: true, maxCount: 2, produce: 'none', output: 0 });
  const plan = planOf(sample);
  assert.equal(plan.current.command, 'build');
  assert.equal(plan.current.args.id, 'cavalryBarracks');
});

test('the chosen target is locked and reused on the next plan', () => {
  const sample = world({ money: 500, food: 500, troops: 6, neighborTroops: 8 });
  const first = planOf(sample);
  assert.equal(first.targetId, 'c2');
  const second = planOf(sample, { plan: first });
  assert.equal(second.targetId, 'c2');
});

test('keep the old plan when the current step can still finish', () => {
  const sample = world({ money: 500, food: 500, troops: 3, buildings: [], neighborTroops: 8 });
  const first = planOf(sample);
  const second = planOf(sample, { plan: first });
  assert.equal(second.keep, true);
  assert.equal(second.reason, '旧计划仍能完成目标');
  assert.equal(second.current.id, first.current.id);
});

test('replan when the field step can no longer be paid', () => {
  const sample = world({ money: 500, food: 500, troops: 3, buildings: [], neighborTroops: 8 });
  const first = planOf(sample);
  sample.facts.resources.self.resources.money = 10;
  sample.facts.resources.self.cities[0].resources.money = 10;
  const second = planOf(sample, { plan: first });
  assert.equal(second.keep, false);
  assert.equal(second.reason, '当前步骤已经做不成');
});

test('replan when a newly known garrison changes the key numbers', () => {
  const sample = world({
    money: 5000,
    food: 4000,
    troops: 20,
    buildings: ['field', 'field', 'field', 'field'],
  });
  sample.fed = true;
  sample.facts.rules = fedRules();
  sample.facts.resources.self.buildings.completed = ['field', 'field', 'field', 'field', 'barracks'].map((id) => ({ id, cityId: 'c0' }));
  sample.facts.resources.self.cities[0].buildingCount = 5;
  const first = planOf(sample);
  sample.probes = {
    c2: { ownerId: '', lastSend: 3, failures: 1, known: true, troops: 10, infantry: 10, archer: 0, cavalry: 0 },
  };
  const second = planOf(sample, { plan: first });
  assert.equal(second.keep, false);
  assert.equal(second.reason, '关键数字变了');
});

test('plan issues and compact summary keep command fields', () => {
  const sample = world({ money: 500, food: 500, troops: 3, buildings: [], neighborTroops: 8 });
  const plan = planOf(sample);
  const issues = planIssues(plan);
  assert.equal(issues[0].command, 'build');
  assert.deepEqual(compactBotPlan(plan).current.id, 'build-field');
});

test('one archer against ten infantry does not weaken the defender', () => {
  const fight = estimateFight(
    { infantry: 0, archer: 1, cavalry: 0 },
    { infantry: 10, archer: 0, cavalry: 0 },
    rules().battleDamageLevels,
  );
  assert.equal(fight.weakened, false);
  assert.equal(fight.defenderLeft.troops, 10);
  assert.equal(fight.win, false);
});

test('a known ten-garrison city is not attacked with one leftover troop', () => {
  const sample = world({
    money: 5000,
    food: 4000,
    troops: 2,
    buildings: ['field', 'field', 'field', 'field', 'market', 'barracks'],
    fed: true,
    probes: {
      c2: { ownerId: '', lastSend: 1, failures: 1, known: true, troops: 10, infantry: 10, archer: 0, cavalry: 0 },
    },
  });
  sample.facts.resources.self.cities[0].resources.archer = 1;
  sample.facts.resources.self.cities[0].resources.infantry = 1;
  const plan = planOf(sample);
  const send = plan.current && plan.current.command === 'attack'
    ? (plan.current.args.sources || []).reduce((sum, row) => sum + row.troops, 0)
    : 0;
  assert.equal(plan.current.command === 'recruit-troops' || send >= 2, true);
  assert.equal(send === 1, false);
});

test('known targets send enough troops to damage or take the city', () => {
  const sample = world({
    money: 5000,
    food: 4000,
    troops: 12,
    buildings: ['field', 'field', 'field', 'field', 'market', 'barracks'],
    fed: true,
    probes: {
      c2: { ownerId: '', lastSend: 3, failures: 1, known: true, troops: 10, infantry: 10, archer: 0, cavalry: 0 },
    },
  });
  sample.facts.resources.self.cities[0].resources.archer = 12;
  sample.facts.resources.self.cities[0].resources.infantry = 0;
  const plan = planOf(sample);
  assert.equal(plan.current.command, 'attack');
  const send = (plan.current.args.sources || []).reduce((sum, row) => sum + row.troops, 0);
  const fight = estimateFight(
    { infantry: 0, archer: send, cavalry: 0 },
    { infantry: 10, archer: 0, cavalry: 0 },
    sample.facts.rules.battleDamageLevels,
  );
  assert.equal(fight.weakened || fight.win, true);
  assert.equal(send >= 2, true);
});

test('probe gathers three troops from branch cities before sending', () => {
  const sample = world({
    money: 5000,
    food: 2000,
    troops: 4,
    buildings: ['field', 'field', 'field', 'field', 'market', 'barracks'],
    fed: true,
  });
  sample.facts.resources.self.cities[0].resources.troops = 1;
  sample.facts.resources.self.cities[0].resources.infantry = 1;
  sample.facts.resources.self.cities.push({
    id: 'c1', isMain: false, x: 1, y: 2, buildingCount: 0,
    resources: { money: 100, food: 100, troops: 3, infantry: 3, archer: 0, cavalry: 0 },
  });
  sample.map.cities[0].neighborIds = ['c2'];
  sample.map.cities.push({ id: 'c1', x: 1, y: 2, level: 1, factionRootId: 'B1', ownerId: 'B1', attackable: false, neighborIds: ['c0'] });
  const plan = planOf(sample);
  assert.equal(plan.current.command, 'attack');
  const send = (plan.current.args.sources || []).reduce((sum, row) => sum + row.troops, 0);
  assert.equal(send, 3);
});

test('one leftover troop recruits instead of probing', () => {
  const sample = world({
    money: 5000,
    food: 2000,
    troops: 1,
    buildings: ['field', 'field', 'field', 'field', 'market', 'barracks'],
    fed: true,
  });
  const plan = planOf(sample);
  assert.equal(plan.current.command, 'recruit-troops');
  assert.equal(plan.steps.some((step) => step.command === 'attack'), false);
});

test('after planned fields, money growth builds a market before barracks', () => {
  const sample = world({
    money: 5000,
    food: 2000,
    troops: 8,
    buildings: ['field', 'field', 'field', 'field'],
    neighborTroops: 8,
    fed: true,
  });
  const plan = planOf(sample);
  assert.equal(plan.steps.some((step) => step.command === 'build' && step.args.id === 'market'), true);
  const marketAt = plan.steps.findIndex((step) => step.command === 'build' && step.args.id === 'market');
  const barracksAt = plan.steps.findIndex((step) => step.id === 'build-barracks');
  assert.equal(marketAt >= 0, true);
  assert.equal(barracksAt === -1 || marketAt < barracksAt, true);
});

test('a known city whose garrison dropped after another fight is planned from the new count', () => {
  const sample = world({
    money: 5000,
    food: 4000,
    troops: 8,
    buildings: ['field', 'field', 'field', 'field', 'market', 'barracks'],
    fed: true,
    probes: {
      c2: { ownerId: '', lastSend: 3, failures: 1, known: true, troops: 30, infantry: 30, archer: 0, cavalry: 0 },
    },
  });
  sample.facts.battles = [{
    cityId: 'c2',
    attacker: { id: 'P2', uid: 2 },
    attackerPlayers: [{ id: 'P2', uid: 2 }],
    defenderTroops: 4,
    defenderPlayers: [{ kinds: [{ unitType: 'infantry', troops: 4 }] }],
  }];
  const plan = planOf(sample);
  assert.equal(plan.goal.targetId, 'c2');
  assert.equal(plan.current.command, 'attack');
  const send = (plan.current.args.sources || []).reduce((sum, row) => sum + row.troops, 0);
  const fight = estimateFight(
    { infantry: send, archer: 0, cavalry: 0 },
    { infantry: 4, archer: 0, cavalry: 0 },
    sample.facts.rules.battleDamageLevels,
  );
  assert.equal(fight.weakened || fight.win, true);
});

test('a hopeless known city switches to an unknown neighbor instead of feeding troops', () => {
  const sample = world({
    money: 5000,
    food: 4000,
    troops: 3,
    buildings: ['field', 'field', 'field', 'field', 'market', 'barracks'],
    fed: true,
    probes: {
      c2: { ownerId: '', lastSend: 1, failures: 4, known: true, troops: 30, infantry: 30, archer: 0, cavalry: 0 },
    },
  });
  sample.map.cities[0].neighborIds = ['c2', 'c3'];
  sample.map.cities.push({ id: 'c3', x: 1, y: 2, level: 1, factionRootId: '', ownerId: '', attackable: true, neighborIds: ['c0'] });
  const plan = planOf(sample);
  assert.equal(plan.goal.targetId, 'c3');
  assert.equal(plan.current.command, 'attack');
  assert.equal(plan.current.args.cityId, 'c3');
});

test('barracks wait until daily food can feed the planned army', () => {
  const hungry = world({ money: 5000, food: 2000, troops: 8, buildings: [], neighborTroops: 8 });
  const hungryPlan = planOf(hungry);
  assert.equal(hungryPlan.steps.some((step) => step.command === 'build' && step.args.id === 'barracks'), false);
  const fed = world({
    money: 5000,
    food: 2000,
    troops: 8,
    buildings: ['field', 'field', 'field', 'field', 'market'],
    neighborTroops: 8,
    fed: true,
  });
  const fedPlan = planOf(fed);
  assert.equal(fedPlan.steps.some((step) => step.id === 'build-barracks'), true);
});

test('probe troops follow the plan config', () => {
  const sample = world({
    money: 5000, food: 2000, troops: 20,
    buildings: ['field', 'field', 'field', 'field', 'market', 'barracks'],
    neighborTroops: 8, fed: true,
  });
  const plan = planOf(sample, {}, { ...defaultBotPlanConfig(), probeTroops: 4 });
  assert.equal(plan.current.command, 'attack');
  const send = (plan.current.args.sources || []).reduce((sum, row) => sum + row.troops, 0);
  assert.equal(send, 4);
});

test('min markets zero skips the market step', () => {
  const sample = world({
    money: 5000, food: 2000, troops: 8,
    buildings: ['field', 'field', 'field', 'field'],
    neighborTroops: 8, fed: true,
  });
  const plan = planOf(sample, {}, { ...defaultBotPlanConfig(), minMarkets: 0 });
  assert.equal(plan.steps.some((step) => step.command === 'build' && step.args.id === 'market'), false);
});

test('field keep uses the configured troop count', () => {
  const sample = world({ money: 500, food: 500, troops: 1, buildings: [], neighborTroops: 8 });
  const plan = planOf(sample, {}, { ...defaultBotPlanConfig(), fieldKeep: 2 });
  assert.equal(plan.current.id, 'recruit-one');
});

test('allow chip off recruits instead of chipping a known city', () => {
  const sample = world({
    money: 5000, food: 4000, troops: 6,
    buildings: ['field', 'field', 'field', 'field', 'market', 'barracks'],
    fed: true,
    probes: { c2: { ownerId: '', lastSend: 3, failures: 1, known: true, troops: 20, infantry: 20, archer: 0, cavalry: 0 } },
  });
  const plan = planOf(sample, {}, { ...defaultBotPlanConfig(), allowChip: 0 });
  assert.equal(plan.steps.some((step) => step.id === 'chip'), false);
  assert.equal(plan.current.command, 'recruit-troops');
});

test('switch hopeless off keeps the hard known city', () => {
  const sample = world({
    money: 5000, food: 4000, troops: 3,
    buildings: ['field', 'field', 'field', 'field', 'market', 'barracks'],
    fed: true,
    probes: { c2: { ownerId: '', lastSend: 1, failures: 4, known: true, troops: 30, infantry: 30, archer: 0, cavalry: 0 } },
  });
  sample.map.cities[0].neighborIds = ['c2', 'c3'];
  sample.map.cities.push({ id: 'c3', x: 1, y: 2, level: 1, factionRootId: '', ownerId: '', attackable: true, neighborIds: ['c0'] });
  const plan = planOf(sample, {}, { ...defaultBotPlanConfig(), switchHopeless: 0 });
  assert.equal(plan.goal.targetId, 'c2');
});

test('known hard city recruits instead of probing again', () => {
  const sample = world({
    money: 5000, food: 4000, troops: 8,
    buildings: ['field', 'field', 'field', 'field', 'market', 'barracks'],
    fed: true,
    probes: { c2: { ownerId: '', lastSend: 3, failures: 1, known: true, troops: 30, infantry: 30, archer: 0, cavalry: 0 } },
  });
  const plan = planOf(sample);
  const send = plan.current && plan.current.command === 'attack'
    ? (plan.current.args.sources || []).reduce((sum, row) => sum + row.troops, 0)
    : 0;
  assert.equal(plan.steps.some((step) => step.id === 'probe'), false);
  assert.equal(send > 0 && send <= 3, false);
  assert.equal(plan.current.command === 'recruit-troops' || plan.current.command === 'build' || send > 3, true);
});

test('unknown city stops probing after maxProbeTimes', () => {
  const sample = world({
    money: 5000, food: 4000, troops: 20,
    buildings: ['field', 'field', 'field', 'field', 'market', 'barracks'],
    fed: true,
    probes: { c2: { ownerId: '', lastSend: 6, failures: 2, known: false, nextSend: 9 } },
  });
  const plan = planOf(sample, {}, { ...defaultBotPlanConfig(), maxProbeTimes: 2 });
  assert.equal(plan.steps.some((step) => step.id === 'probe'), false);
});

test('fight estimate uses typed armies and visible wall', () => {
  const open = estimateFight(
    { infantry: 0, archer: 6, cavalry: 0, troops: 6 },
    { infantry: 10, archer: 0, cavalry: 0, troops: 10 },
    [],
    0,
  );
  const walled = estimateFight(
    { infantry: 0, archer: 6, cavalry: 0, troops: 6 },
    { infantry: 10, archer: 0, cavalry: 0, troops: 10 },
    [],
    400,
  );
  assert.equal(open.win, true);
  assert.equal(walled.win, false);
});
