import assert from 'node:assert/strict';
import test from 'node:test';
import { fillBotActionQueries, seizeChoiceArgs, defaultBotThresholds, applyRejectedFallbacks } from './botActions.js';

test('recruit qty follows money and food leftover even when both are huge', () => {
  const query = fillBotActionQueries({
    money: 9999,
    food: 9999,
    marchTroops: 20,
    foodDays: 499,
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, infantry: 20, troops: 20, buildingCount: 0 }],
    neighbors: [],
  }, {
    rules: { recruitPrice: 1, recruitPayKind: 'money', troopFoodPerDay: 1, buildingLimit: 8, maxConcurrentBuilds: 3, buildings: [] },
  }, defaultBotThresholds());
  assert.equal(query.recruitQty, 4979);
  assert.equal(query.recruitReady, true);
});

test('recruit qty follows money and food leftover', () => {
  const query = fillBotActionQueries({
    money: 100,
    food: 80,
    marchTroops: 10,
    foodDays: 8,
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, infantry: 10, troops: 10, buildingCount: 0 }],
    neighbors: [],
  }, {
    rules: { recruitPrice: 10, recruitPayKind: 'money', troopFoodPerDay: 1, buildingLimit: 8, maxConcurrentBuilds: 3, buildings: [] },
  }, defaultBotThresholds());
  assert.equal(query.recruitQty, 10);
  assert.equal(query.recruitReady, true);
});

test('stockpile skips a building that already reached its city max', () => {
  const query = fillBotActionQueries({
    money: 200,
    food: 200,
    foodDays: 8,
    pendingBuilds: 0,
    mainCity: { id: 'c0' },
    cities: [{
      id: 'c0', isMain: true, infantry: 20, troops: 20, buildingCount: 4, money: 200, food: 200,
      built: { field: 4 },
    }],
    neighbors: [],
  }, {
    rules: {
      recruitPrice: 10, recruitPayKind: 'money', troopFoodPerDay: 1, buildingLimit: 8, maxConcurrentBuilds: 3,
      buildings: [
        { id: 'field', costMoney: 30, costFood: 0, costTroops: 0, enabled: true, maxCount: 4 },
        { id: 'market', costMoney: 50, costFood: 10, costTroops: 0, enabled: true, maxCount: 2 },
      ],
    },
  }, defaultBotThresholds());
  assert.equal(query.stockpileReady, true);
  assert.equal(query.buildId, 'market');
});

test('victory stays off when the last highest city is not attackable', () => {
  const query = fillBotActionQueries({
    foodDays: 8,
    marchTroops: 40,
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, infantry: 40, troops: 40, buildingCount: 0 }],
    neighbors: [],
    lastHighest: { id: 'c9', x: 8, y: 8, ownerId: 'P2', attackable: false, troops: 12 },
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds());
  assert.equal(query.victoryReady, false);
});

test('victory stays off when spare troops cannot beat the target garrison', () => {
  const query = fillBotActionQueries({
    foodDays: 8,
    marchTroops: 40,
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, infantry: 40, troops: 40, buildingCount: 0 }],
    neighbors: [{ id: 'c1', x: 4, y: 2, level: 3, troops: 50, attackable: true, neutral: false, hops: 1 }],
    lastHighest: { id: 'c1', x: 4, y: 2, ownerId: 'P2', attackable: true, troops: 50 },
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds());
  assert.equal(query.victoryReady, false);
});

test('victory sends enough troops to beat an attackable last highest city', () => {
  const query = fillBotActionQueries({
    foodDays: 8,
    marchTroops: 80,
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, infantry: 80, troops: 80, buildingCount: 0 }],
    neighbors: [{ id: 'c1', x: 4, y: 2, level: 3, troops: 50, attackable: true, neutral: false, hops: 1 }],
    lastHighest: { id: 'c1', x: 4, y: 2, ownerId: 'P2', attackable: true, troops: 50 },
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds());
  assert.equal(query.victoryReady, true);
  assert.equal(query.victorySources[0].troops >= 51, true);
  assert.equal(query.victorySources[0].troops <= 70, true);
});

test('expand keeps garrison and skips a stronger neighbor', () => {
  const weak = fillBotActionQueries({
    foodDays: 8,
    marchTroops: 40,
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, x: 1, y: 1, infantry: 40, troops: 40, buildingCount: 0 }],
    neighbors: [{ id: 'c2', x: 2, y: 1, level: 1, troops: 6, attackable: true, neutral: true, hops: 1 }],
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds());
  assert.equal(weak.expandReady, true);
  assert.equal(weak.expandTarget.id, 'c2');
  assert.equal(weak.expandSources[0].troops, 30);
  assert.equal(weak.expandSources[0].cityId, 'c0');

  const strong = fillBotActionQueries({
    foodDays: 8,
    marchTroops: 20,
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, x: 1, y: 1, infantry: 20, troops: 20, buildingCount: 0 }],
    neighbors: [{ id: 'c2', x: 2, y: 1, level: 1, troops: 15, attackable: true, neutral: true, hops: 1 }],
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds());
  assert.equal(strong.expandReady, false);
});

test('a rejected expand city falls through to the next neighbor', () => {
  const query = fillBotActionQueries({
    foodDays: 8,
    marchTroops: 40,
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, x: 1, y: 1, infantry: 40, troops: 40, buildingCount: 0 }],
    neighbors: [
      { id: 'c2', x: 2, y: 1, level: 1, troops: 6, attackable: true, neutral: true, hops: 1 },
      { id: 'c3', x: 1, y: 2, level: 1, troops: 8, attackable: true, neutral: true, hops: 1 },
    ],
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds());
  assert.equal(query.expandTarget.id, 'c2');
  const stamp = 'same-facts';
  const rejected = {
    [`expand:attack:${JSON.stringify({
      cityId: 'c2', x: 2, y: 1, sources: query.expandSources,
    })}`]: stamp,
  };
  const next = applyRejectedFallbacks(query, rejected, stamp);
  assert.equal(next.expandTarget.id, 'c3');
  assert.equal(next.expandReady, true);
});

test('recruit stays off while the main city already has a recruit job', () => {
  const query = fillBotActionQueries({
    money: 100,
    food: 80,
    marchTroops: 10,
    foodDays: 8,
    mainCity: { id: 'c0' },
    cities: [{
      id: 'c0', isMain: true, infantry: 10, troops: 10, buildingCount: 0,
      recruit: { cityId: 'c0', unitType: 'infantry', total: 10, done: 2 },
    }],
    neighbors: [],
  }, {
    rules: { recruitPrice: 10, recruitPayKind: 'money', troopFoodPerDay: 1, buildingLimit: 8, maxConcurrentBuilds: 3, buildings: [] },
  }, defaultBotThresholds());
  assert.equal(query.recruitQty >= 1, true);
  assert.equal(query.recruitReady, false);
});

test('a rejected recruit qty drops to a smaller batch', () => {
  const query = fillBotActionQueries({
    money: 100,
    food: 80,
    marchTroops: 10,
    foodDays: 8,
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, infantry: 10, troops: 10, buildingCount: 0 }],
    neighbors: [],
  }, {
    rules: { recruitPrice: 10, recruitPayKind: 'money', troopFoodPerDay: 1, buildingLimit: 8, maxConcurrentBuilds: 3, buildings: [] },
  }, defaultBotThresholds());
  assert.equal(query.recruitQty, 10);
  const stamp = 'same-facts';
  const rejected = {
    [`recruit:recruit-troops:${JSON.stringify({ cityId: 'c0', unitType: 'infantry', qty: 10 })}`]: stamp,
  };
  const next = applyRejectedFallbacks(query, rejected, stamp);
  assert.equal(next.recruitQty, 9);
  assert.equal(next.recruitReady, true);
});

test('expand draws spare infantry from more than one city', () => {
  const query = fillBotActionQueries({
    foodDays: 8,
    marchTroops: 50,
    mainCity: { id: 'c0' },
    cities: [
      { id: 'c0', isMain: true, x: 1, y: 1, infantry: 25, troops: 25, buildingCount: 0 },
      { id: 'c4', isMain: false, x: 2, y: 2, infantry: 25, troops: 25, buildingCount: 0 },
    ],
    neighbors: [{ id: 'c2', x: 2, y: 1, level: 1, troops: 6, attackable: true, neutral: true, hops: 1 }],
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds());
  assert.equal(query.expandReady, true);
  assert.equal(query.expandSources.length, 2);
  assert.equal(query.expandSources.reduce((sum, row) => sum + row.troops, 0) >= 30, true);
  assert.equal(query.expandSources.every((row) => row.troops <= 15), true);
});

test('follow attacks another city of the last-highest owner when that city cannot be beaten', () => {
  const query = fillBotActionQueries({
    foodDays: 8,
    marchTroops: 40,
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, x: 1, y: 1, infantry: 40, troops: 40, buildingCount: 0 }],
    neighbors: [
      { id: 'c1', x: 4, y: 2, level: 3, troops: 50, attackable: true, neutral: false, ownerId: 'P2', hops: 1 },
      { id: 'c5', x: 2, y: 1, level: 1, troops: 8, attackable: true, neutral: false, ownerId: 'P2', hops: 1 },
    ],
    lastHighest: { id: 'c1', x: 4, y: 2, ownerId: 'P2', attackable: true, troops: 50 },
    highestCitiesLeft: 1,
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds());
  assert.equal(query.victoryReady, false);
  assert.equal(query.followReady, true);
  assert.equal(query.followTarget.id, 'c5');
  assert.equal(query.followSources[0].troops >= 9, true);
});

test('phase-one action table marks the six actions supported and later commands unused', async () => {
  const { botPhaseOneActionTable } = await import('./botActions.js');
  const rows = botPhaseOneActionTable();
  const byId = Object.fromEntries(rows.map((row) => [row.id, row]));
  for (const id of ['survive', 'stockpile', 'recruit', 'expand', 'victory', 'seize']) {
    assert.equal(byId[id].supported, true);
    assert.equal(byId[id].commands.length > 0, true);
  }
  assert.equal(byId.alliance.supported, false);
  assert.equal(byId.scheme.supported, false);
  assert.equal(byId.transport.supported, false);
});

test('seize leaves the garrison minimum on the first march', () => {
  const args = seizeChoiceArgs({
    offerId: 'V-1',
    marches: [{ marchId: 'M1', troops: 18 }, { marchId: 'M2', troops: 4 }],
  }, 10);
  assert.equal(args.action, 'seize');
  assert.deepEqual(args.garrisons, [{ marchId: 'M1', troops: 10 }, { marchId: 'M2', troops: 0 }]);
});
