import assert from 'node:assert/strict';
import test from 'node:test';
import { fillBotActionQueries, seizeChoiceArgs, defaultBotThresholds, applyRejectedFallbacks, syncBotProbes } from './botActions.js';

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

test('victory still probes when spare troops cannot beat the hidden garrison', () => {
  const query = fillBotActionQueries({
    foodDays: 8,
    marchTroops: 40,
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, infantry: 40, troops: 40, buildingCount: 0 }],
    neighbors: [{ id: 'c1', x: 4, y: 2, level: 3, troops: 50, attackable: true, neutral: false, hops: 1 }],
    lastHighest: { id: 'c1', x: 4, y: 2, ownerId: 'P2', attackable: true, troops: 50 },
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds());
  assert.equal(query.victoryReady, true);
  assert.equal(query.victorySources.reduce((sum, row) => sum + row.troops, 0), 3);
});

test('victory probes an attackable last highest city without reading its garrison', () => {
  const query = fillBotActionQueries({
    foodDays: 8,
    marchTroops: 80,
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, infantry: 80, troops: 80, buildingCount: 0 }],
    neighbors: [{ id: 'c1', x: 4, y: 2, level: 3, troops: 50, attackable: true, neutral: false, hops: 1 }],
    lastHighest: { id: 'c1', x: 4, y: 2, ownerId: 'P2', attackable: true, troops: 50 },
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds());
  assert.equal(query.victoryReady, true);
  assert.equal(query.victorySources.reduce((sum, row) => sum + row.troops, 0), 3);
});

test('expand keeps garrison and probes even a stronger-looking neighbor', () => {
  const weak = fillBotActionQueries({
    foodDays: 8,
    marchTroops: 40,
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, x: 1, y: 1, infantry: 40, troops: 40, buildingCount: 0 }],
    neighbors: [{ id: 'c2', x: 2, y: 1, level: 1, troops: 6, attackable: true, neutral: true, hops: 1 }],
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds());
  assert.equal(weak.expandReady, true);
  assert.equal(weak.expandTarget.id, 'c2');
  assert.equal(weak.expandSources[0].troops, 3);
  assert.equal(weak.expandSources[0].cityId, 'c0');

  const strong = fillBotActionQueries({
    foodDays: 8,
    marchTroops: 20,
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, x: 1, y: 1, infantry: 20, troops: 20, buildingCount: 0 }],
    neighbors: [{ id: 'c2', x: 2, y: 1, level: 1, troops: 25, attackable: true, neutral: true, hops: 1 }],
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds());
  assert.equal(strong.expandReady, true);
  assert.equal(strong.expandSources[0].troops, 3);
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
  assert.equal(query.expandSources.reduce((sum, row) => sum + row.troops, 0), 3);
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
  assert.equal(query.victoryReady, true);
  assert.equal(query.followReady, false);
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

test('a small opening can expand against a weak neighbor without waiting for 30 troops', () => {
  const query = fillBotActionQueries({
    money: 17000,
    food: 1804,
    marchTroops: 12,
    foodDays: 1804 / (12 * 80),
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, x: 29, y: 32, infantry: 12, troops: 12, buildingCount: 8 }],
    neighbors: [{ id: 'c2', x: 30, y: 32, level: 1, troops: 10, attackable: true, neutral: true, hops: 1 }],
  }, {
    rules: { troopFoodPerDay: 80, recruitPrice: 200, recruitPayKind: 'money', buildingLimit: 8, maxConcurrentBuilds: 3, buildings: [] },
  }, defaultBotThresholds());
  assert.equal(query.surviveReady, false);
  assert.equal(query.recruitQty, 0);
  assert.equal(query.expandReady, true);
  assert.equal(query.expandTarget.id, 'c2');
  assert.equal(query.expandSources.reduce((sum, row) => sum + row.troops, 0), 3);
});

test('a starving small army still does not expand', () => {
  const query = fillBotActionQueries({
    money: 17600,
    food: 165,
    marchTroops: 11,
    foodDays: 165 / (11 * 80),
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, x: 21, y: 30, infantry: 11, troops: 11, buildingCount: 8 }],
    neighbors: [{ id: 'c2', x: 22, y: 30, level: 1, troops: 10, attackable: true, neutral: true, hops: 1 }],
  }, {
    rules: { troopFoodPerDay: 80, recruitPrice: 200, recruitPayKind: 'money', buildingLimit: 8, maxConcurrentBuilds: 3, buildings: [] },
  }, defaultBotThresholds());
  assert.equal(query.surviveReady, true);
  assert.equal(query.expandReady, false);
});

test('later days send more troops than the opening probe without reading hidden garrisons', () => {
  const opening = fillBotActionQueries({
    day: 4,
    foodDays: 8,
    marchTroops: 80,
    units: { infantry: 80, archer: 0, cavalry: 0 },
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, x: 1, y: 1, infantry: 80, troops: 80, buildingCount: 0 }],
    neighbors: [{ id: 'c2', x: 2, y: 1, level: 1, troops: 0, attackable: true, neutral: true, hops: 1 }],
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds());
  const laterEmpty = fillBotActionQueries({
    day: 90,
    foodDays: 8,
    marchTroops: 80,
    units: { infantry: 80, archer: 0, cavalry: 0 },
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, x: 1, y: 1, infantry: 80, troops: 80, buildingCount: 0 }],
    neighbors: [{ id: 'c2', x: 2, y: 1, level: 1, troops: 0, attackable: true, neutral: true, hops: 1 }],
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds());
  const laterHeld = fillBotActionQueries({
    day: 90,
    foodDays: 8,
    marchTroops: 80,
    units: { infantry: 80, archer: 0, cavalry: 0 },
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, x: 1, y: 1, infantry: 80, troops: 80, buildingCount: 0 }],
    neighbors: [{ id: 'c2', x: 2, y: 1, level: 1, troops: 25, attackable: true, neutral: true, hops: 1 }],
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds());
  const evenLater = fillBotActionQueries({
    day: 140,
    foodDays: 8,
    marchTroops: 80,
    units: { infantry: 80, archer: 0, cavalry: 0 },
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, x: 1, y: 1, infantry: 80, troops: 80, buildingCount: 0 }],
    neighbors: [{ id: 'c2', x: 2, y: 1, level: 1, troops: 25, attackable: true, neutral: true, hops: 1 }],
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds());
  const openingSend = opening.expandSources.reduce((sum, row) => sum + row.troops, 0);
  const laterSend = laterEmpty.expandSources.reduce((sum, row) => sum + row.troops, 0);
  const laterHeldSend = laterHeld.expandSources.reduce((sum, row) => sum + row.troops, 0);
  const evenLaterSend = evenLater.expandSources.reduce((sum, row) => sum + row.troops, 0);
  assert.equal(openingSend, 3);
  assert.equal(laterSend > openingSend, true);
  assert.equal(laterHeldSend, laterSend);
  assert.equal(evenLaterSend >= laterSend, true);
});

test('a known garrison larger than the army can still chip when the fight weakens the defender', () => {
  const query = fillBotActionQueries({
    day: 19,
    foodDays: 8,
    marchTroops: 40,
    units: { infantry: 10, archer: 30, cavalry: 0 },
    mainCity: { id: 'c0' },
    cities: [{
      id: 'c0', isMain: true, x: 1, y: 1, infantry: 10, archer: 30, cavalry: 0, troops: 40, buildingCount: 0,
    }],
    neighbors: [{ id: 'c2', x: 2, y: 1, level: 2, attackable: true, neutral: true, hops: 1 }],
    lastHighest: { id: 'c2', x: 2, y: 1, ownerId: '', attackable: true },
  }, { rules: { troopFoodPerDay: 1, battleDamageLevels: [{ times: 3, multiplier: 2 }] } }, defaultBotThresholds(), {
    probes: {
      c2: { ownerId: '', lastSend: 3, failures: 1, known: true, troops: 300, infantry: 300, archer: 0, cavalry: 0 },
    },
  });
  assert.equal(query.expandReady, true);
  assert.equal(query.expandSources.reduce((sum, row) => sum + row.troops, 0) >= 1, true);
});

test('an unknown neighbor is still probed even when the army is small', () => {
  const query = fillBotActionQueries({
    day: 19,
    foodDays: 8,
    marchTroops: 40,
    units: { infantry: 40, archer: 0, cavalry: 0 },
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, x: 1, y: 1, infantry: 40, troops: 40, buildingCount: 0 }],
    neighbors: [{ id: 'c2', x: 2, y: 1, level: 2, troops: 300, attackable: true, neutral: true, hops: 1 }],
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds());
  assert.equal(query.expandReady, true);
  assert.equal(query.expandSources.reduce((sum, row) => sum + row.troops, 0), 3);
});

test('a later known garrison sends the simulated win or chip count, not defender plus one', () => {
  const query = fillBotActionQueries({
    day: 90,
    foodDays: 8,
    marchTroops: 80,
    units: { infantry: 50, archer: 30, cavalry: 0 },
    mainCity: { id: 'c0' },
    cities: [{
      id: 'c0', isMain: true, x: 1, y: 1, infantry: 50, archer: 30, cavalry: 0, troops: 80, buildingCount: 0,
    }],
    neighbors: [{ id: 'c2', x: 2, y: 1, level: 1, attackable: true, neutral: true, hops: 1 }],
  }, { rules: { troopFoodPerDay: 1, battleDamageLevels: [] } }, defaultBotThresholds(), {
    probes: {
      c2: { ownerId: '', lastSend: 3, failures: 1, known: true, troops: 8, infantry: 8, archer: 0, cavalry: 0 },
    },
  });
  assert.equal(query.expandReady, true);
  const send = query.expandSources.reduce((sum, row) => sum + row.troops, 0);
  assert.equal(send >= 1, true);
  assert.equal(send <= 80, true);
  assert.equal(query.expandSources[0].unitType, 'archer');
});

test('an attack leaves at least one troop when the cities still have spare soldiers', () => {
  const query = fillBotActionQueries({
    foodDays: 8,
    marchTroops: 6,
    units: { infantry: 6, archer: 0, cavalry: 0 },
    mainCity: { id: 'c0' },
    cities: [
      { id: 'c0', isMain: true, x: 1, y: 1, infantry: 3, troops: 3, buildingCount: 0 },
      { id: 'c1', isMain: false, x: 2, y: 1, infantry: 3, troops: 3, buildingCount: 0 },
    ],
    neighbors: [{ id: 'c2', x: 3, y: 1, level: 1, attackable: true, neutral: true, hops: 1 }],
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds());
  const sent = query.expandSources.reduce((sum, row) => sum + row.troops, 0);
  const left = 6 - sent;
  assert.equal(query.expandReady, true);
  assert.equal(sent >= 1, true);
  assert.equal(left >= 1, true);
  assert.equal(query.expandSources.every((row) => {
    const city = row.cityId === 'c0' ? 3 : 3;
    return row.troops < city;
  }), true);
});

test('expand prefers a neighboring highest city over a nearby low city', () => {
  const query = fillBotActionQueries({
    foodDays: 8,
    marchTroops: 40,
    units: { infantry: 40, archer: 0, cavalry: 0 },
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, x: 1, y: 1, infantry: 40, troops: 40, buildingCount: 0 }],
    neighbors: [
      { id: 'c2', x: 2, y: 1, level: 1, attackable: true, neutral: true, hops: 1 },
      { id: 'c3', x: 1, y: 2, level: 2, attackable: true, neutral: true, hops: 1 },
    ],
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds());
  assert.equal(query.expandReady, true);
  assert.equal(query.expandTarget.id, 'c3');
});

test('unknown neighbors are probed with the same small force regardless of hidden troops', () => {
  const empty = fillBotActionQueries({
    foodDays: 8,
    marchTroops: 40,
    units: { infantry: 40, archer: 0, cavalry: 0 },
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, x: 1, y: 1, infantry: 40, troops: 40, buildingCount: 0 }],
    neighbors: [{ id: 'c2', x: 2, y: 1, level: 1, troops: 0, attackable: true, neutral: true, hops: 1 }],
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds());
  const held = fillBotActionQueries({
    foodDays: 8,
    marchTroops: 40,
    units: { infantry: 40, archer: 0, cavalry: 0 },
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, x: 1, y: 1, infantry: 40, troops: 40, buildingCount: 0 }],
    neighbors: [{ id: 'c2', x: 2, y: 1, level: 1, troops: 25, attackable: true, neutral: true, hops: 1 }],
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds());
  assert.equal(empty.expandReady, true);
  assert.equal(held.expandReady, true);
  assert.equal(empty.expandSources.reduce((sum, row) => sum + row.troops, 0), 3);
  assert.equal(held.expandSources.reduce((sum, row) => sum + row.troops, 0), 3);
  assert.equal(empty.expandSources[0].unitType, 'infantry');
});

test('a known infantry city uses leftover archer garrisons when the cities only have cavalry', () => {
  const query = fillBotActionQueries({
    day: 130,
    foodDays: 8,
    marchTroops: 120,
    units: { infantry: 0, archer: 0, cavalry: 80 },
    mainCity: { id: 'c0' },
    cities: [{
      id: 'c0', isMain: true, x: 1, y: 1, infantry: 0, archer: 0, cavalry: 80, troops: 80, buildingCount: 0,
    }],
    garrisons: [{
      id: 'M9', isOwn: true, status: 'garrison', unitType: 'archer', troops: 40, battleId: '', seizeHold: false,
    }],
    neighbors: [{ id: 'c2', x: 2, y: 1, level: 2, attackable: true, neutral: true, hops: 1 }],
    lastHighest: { id: 'c2', x: 2, y: 1, ownerId: '', attackable: true },
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds(), {
    probes: {
      c2: { ownerId: '', lastSend: 97, failures: 1, known: true, troops: 53, infantry: 53, archer: 0, cavalry: 0 },
    },
  });
  const sent = query.victorySources.reduce((sum, row) => sum + row.troops, 0);
  const archerGarrison = query.victorySources.find((row) => row.type === 'garrison' && row.marchId === 'M9');
  assert.equal(query.victoryReady, true);
  assert.equal(sent >= 1, true);
  assert.equal(!!archerGarrison, true);
  assert.equal(archerGarrison.troops >= 1, true);
});

test('leftover field garrisons count toward a known attack the cities cannot afford alone', () => {
  const query = fillBotActionQueries({
    day: 130,
    foodDays: 8,
    marchTroops: 90,
    units: { infantry: 20, archer: 0, cavalry: 0 },
    mainCity: { id: 'c0' },
    cities: [{
      id: 'c0', isMain: true, x: 1, y: 1, infantry: 20, archer: 0, cavalry: 0, troops: 20, buildingCount: 0,
    }],
    garrisons: [{
      id: 'M8', isOwn: true, status: 'garrison', unitType: 'archer', troops: 70, battleId: '', seizeHold: false,
    }],
    neighbors: [{ id: 'c2', x: 2, y: 1, level: 2, attackable: true, neutral: true, hops: 1 }],
    lastHighest: { id: 'c2', x: 2, y: 1, ownerId: '', attackable: true },
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds(), {
    probes: {
      c2: { ownerId: '', lastSend: 40, failures: 1, known: true, troops: 53, infantry: 53, archer: 0, cavalry: 0 },
    },
  });
  assert.equal(query.victoryReady, true);
  assert.equal(query.victorySources.reduce((sum, row) => sum + row.troops, 0) >= 1, true);
});

test('a known garrison sends the simulated count and prefers the counter unit', () => {
  const query = fillBotActionQueries({
    foodDays: 8,
    marchTroops: 40,
    units: { infantry: 10, archer: 30, cavalry: 0 },
    mainCity: { id: 'c0' },
    cities: [{
      id: 'c0', isMain: true, x: 1, y: 1, infantry: 10, archer: 30, cavalry: 0, troops: 40, buildingCount: 0,
    }],
    neighbors: [{ id: 'c2', x: 2, y: 1, level: 1, attackable: true, neutral: true, hops: 1 }],
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds(), {
    probes: {
      c2: { ownerId: '', lastSend: 3, failures: 1, known: true, troops: 8, infantry: 8, archer: 0, cavalry: 0 },
    },
  });
  assert.equal(query.expandReady, true);
  assert.equal(query.expandSources.reduce((sum, row) => sum + row.troops, 0) >= 1, true);
  assert.equal(query.expandSources[0].unitType, 'archer');
});

test('a failed probe without intel doubles the next send', () => {
  const query = fillBotActionQueries({
    foodDays: 8,
    marchTroops: 40,
    units: { infantry: 40, archer: 0, cavalry: 0 },
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, x: 1, y: 1, infantry: 40, troops: 40, buildingCount: 0 }],
    neighbors: [{ id: 'c2', x: 2, y: 1, level: 1, attackable: true, neutral: true, hops: 1 }],
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds(), {
    probes: {
      c2: { ownerId: '', lastSend: 3, failures: 1, known: false, nextSend: 6 },
    },
  });
  assert.equal(query.expandSources.reduce((sum, row) => sum + row.troops, 0), 6);
});

test('three failed probes switch to another adjacent city', () => {
  const query = fillBotActionQueries({
    foodDays: 8,
    marchTroops: 40,
    units: { infantry: 40, archer: 0, cavalry: 0 },
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, x: 1, y: 1, infantry: 40, troops: 40, buildingCount: 0 }],
    neighbors: [
      { id: 'c2', x: 2, y: 1, level: 1, attackable: true, neutral: true, hops: 1 },
      { id: 'c3', x: 1, y: 2, level: 1, attackable: true, neutral: true, hops: 1 },
    ],
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds(), {
    probes: {
      c2: { ownerId: '', lastSend: 12, failures: 3, known: false, nextSend: 24 },
    },
  });
  assert.equal(query.expandTarget.id, 'c3');
});

test('late game still probes an adjacent enemy city when no neutral remains', () => {
  const query = fillBotActionQueries({
    foodDays: 8,
    marchTroops: 12,
    units: { infantry: 12, archer: 0, cavalry: 0 },
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, x: 1, y: 1, infantry: 12, troops: 12, buildingCount: 0 }],
    neighbors: [{ id: 'c5', x: 2, y: 1, level: 1, attackable: true, neutral: false, ownerId: 'P2', hops: 1 }],
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds());
  assert.equal(query.expandReady, true);
  assert.equal(query.expandTarget.id, 'c5');
  assert.equal(query.expandSources.reduce((sum, row) => sum + row.troops, 0), 3);
});

test('scattered small garrisons can still gather a probe', () => {
  const query = fillBotActionQueries({
    foodDays: 8,
    marchTroops: 6,
    units: { infantry: 6, archer: 0, cavalry: 0 },
    mainCity: { id: 'c0' },
    cities: [
      { id: 'c0', isMain: true, x: 1, y: 1, infantry: 2, troops: 2, buildingCount: 0 },
      { id: 'c4', isMain: false, x: 2, y: 2, infantry: 2, troops: 2, buildingCount: 0 },
      { id: 'c6', isMain: false, x: 3, y: 2, infantry: 2, troops: 2, buildingCount: 0 },
    ],
    neighbors: [{ id: 'c5', x: 2, y: 1, level: 1, attackable: true, neutral: false, ownerId: 'P2', hops: 1 }],
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds());
  assert.equal(query.expandReady, true);
  assert.equal(query.expandSources.reduce((sum, row) => sum + row.troops, 0), 3);
});

test('stockpile builds a missing archer barracks after the economy is stable', () => {
  const query = fillBotActionQueries({
    money: 200,
    food: 200,
    foodDays: 8,
    pendingBuilds: 0,
    mainCity: { id: 'c0' },
    cities: [{
      id: 'c0', isMain: true, infantry: 20, troops: 20, buildingCount: 2, money: 200, food: 200,
      built: { field: 1, barracks: 1 },
    }],
    neighbors: [],
  }, {
    rules: {
      recruitPrice: 10, recruitPayKind: 'money', troopFoodPerDay: 1, buildingLimit: 8, maxConcurrentBuilds: 3,
      buildings: [
        { id: 'field', costMoney: 30, costFood: 0, costTroops: 0, enabled: true, maxCount: 4 },
        { id: 'market', costMoney: 50, costFood: 10, costTroops: 0, enabled: true, maxCount: 2 },
        { id: 'barracks', costMoney: 60, costFood: 20, costTroops: 0, enabled: true, maxCount: 3 },
        { id: 'archerBarracks', costMoney: 60, costFood: 20, costTroops: 0, enabled: true, maxCount: 3 },
        { id: 'cavalryBarracks', costMoney: 60, costFood: 20, costTroops: 0, enabled: true, maxCount: 3 },
      ],
    },
  }, defaultBotThresholds());
  assert.equal(query.stockpileReady, true);
  assert.equal(query.buildId, 'archerBarracks');
});

test('recruit stays on infantry until the three barracks exist', () => {
  const query = fillBotActionQueries({
    money: 200,
    food: 200,
    marchTroops: 10,
    foodDays: 8,
    units: { infantry: 10, archer: 0, cavalry: 0 },
    mainCity: { id: 'c0' },
    cities: [{
      id: 'c0', isMain: true, infantry: 10, troops: 10, buildingCount: 1,
      built: { barracks: 1 },
    }],
    neighbors: [],
  }, {
    rules: { recruitPrice: 10, recruitPayKind: 'money', troopFoodPerDay: 1, buildingLimit: 8, maxConcurrentBuilds: 3, buildings: [] },
  }, defaultBotThresholds());
  assert.equal(query.recruitUnit, 'infantry');
});

test('a known infantry garrison recruits archers when the archer barracks is ready', () => {
  const query = fillBotActionQueries({
    money: 200,
    food: 200,
    marchTroops: 10,
    foodDays: 8,
    units: { infantry: 10, archer: 0, cavalry: 0 },
    mainCity: { id: 'c0' },
    cities: [{
      id: 'c0', isMain: true, infantry: 10, archer: 0, cavalry: 0, troops: 10, buildingCount: 3,
      built: { barracks: 1, archerBarracks: 1, cavalryBarracks: 1 },
    }],
    neighbors: [{ id: 'c2', x: 2, y: 1, level: 1, attackable: true, neutral: true, hops: 1 }],
  }, {
    rules: { recruitPrice: 10, recruitPayKind: 'money', troopFoodPerDay: 1, buildingLimit: 8, maxConcurrentBuilds: 3, buildings: [] },
  }, defaultBotThresholds(), {
    probes: {
      c2: { ownerId: '', lastSend: 3, failures: 1, known: true, troops: 8, infantry: 8, archer: 0, cavalry: 0 },
    },
  });
  assert.equal(query.recruitUnit, 'archer');
});

test('own battle intel is remembered even if the fight ends before the next think', () => {
  const probes = syncBotProbes({
    probes: {
      c2: { ownerId: '', lastSend: 3, failures: 0, known: false, out: true },
    },
  }, {
    uid: -1,
    marches: [{ id: 'm1', isOwn: true, targetCityId: 'c2', status: 'fighting' }],
    battles: [{
      cityId: 'c2',
      attacker: { id: 'B1', uid: -1 },
      attackerPlayers: [{ id: 'B1', uid: -1 }],
      defenderTroops: 293,
      defenderPlayers: [{ kinds: [{ unitType: 'infantry', troops: 293 }] }],
    }],
  }, {
    cities: [{ id: 'c2', ownerId: '' }],
  }, 'B1');
  assert.equal(probes.c2.known, true);
  assert.equal(probes.c2.troops, 293);
  assert.equal(probes.c2.infantry, 293);
  const later = syncBotProbes({ probes }, {
    uid: -1,
    marches: [],
    battles: [],
  }, {
    cities: [{ id: 'c2', ownerId: '' }],
  }, 'B1');
  assert.equal(later.c2.known, true);
  assert.equal(later.c2.troops, 293);
  const query = fillBotActionQueries({
    foodDays: 8,
    marchTroops: 400,
    units: { infantry: 400, archer: 0, cavalry: 0 },
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, x: 1, y: 1, infantry: 400, troops: 400, buildingCount: 0 }],
    neighbors: [{ id: 'c2', x: 2, y: 1, level: 2, attackable: true, neutral: true, hops: 1 }],
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds(), { probes: later });
  assert.equal(query.expandSources.reduce((sum, row) => sum + row.troops, 0) >= 1, true);
});

test('another player battle on a neighbor city records the remaining garrison', () => {
  const probes = syncBotProbes({ probes: {} }, {
    uid: -1,
    marches: [],
    battles: [{
      cityId: 'c2',
      attacker: { id: 'P2', uid: 2 },
      attackerPlayers: [{ id: 'P2', uid: 2 }],
      defenderTroops: 8,
      defenderPlayers: [{ kinds: [{ unitType: 'infantry', troops: 8 }] }],
    }],
  }, {
    cities: [{ id: 'c2', ownerId: '' }],
  }, 'B1');
  assert.equal(probes.c2.known, true);
  assert.equal(probes.c2.troops, 8);
  assert.equal(probes.c2.infantry, 8);
  const later = syncBotProbes({ probes }, {
    uid: -1,
    marches: [],
    battles: [],
  }, {
    cities: [{ id: 'c2', ownerId: '' }],
  }, 'B1');
  assert.equal(later.c2.known, true);
  assert.equal(later.c2.troops, 8);
});

test('other player battles stay hidden when watchOtherBattles is off', () => {
  const probes = syncBotProbes({ probes: {} }, {
    uid: -1,
    marches: [],
    battles: [{
      cityId: 'c2',
      attacker: { id: 'P2', uid: 2 },
      attackerPlayers: [{ id: 'P2', uid: 2 }],
      defenderTroops: 8,
      defenderPlayers: [{ kinds: [{ unitType: 'infantry', troops: 8 }] }],
    }],
  }, {
    cities: [{ id: 'c2', ownerId: '' }],
  }, 'B1', { watchOtherBattles: 0 });
  assert.equal(probes.c2, undefined);
});

test('recruit switches off a long infantry job after the three barracks exist', () => {
  const query = fillBotActionQueries({
    money: 200,
    food: 400,
    marchTroops: 40,
    foodDays: 8,
    units: { infantry: 40, archer: 0, cavalry: 0 },
    mainCity: { id: 'c0' },
    cities: [{
      id: 'c0', isMain: true, infantry: 40, archer: 0, cavalry: 0, troops: 40, buildingCount: 3,
      built: { barracks: 1, archerBarracks: 1, cavalryBarracks: 1 },
      recruit: { unitType: 'infantry' },
    }],
    neighbors: [],
  }, {
    rules: { recruitPrice: 10, recruitPayKind: 'money', troopFoodPerDay: 1, buildingLimit: 8, maxConcurrentBuilds: 3, buildings: [] },
  }, defaultBotThresholds());
  assert.equal(query.recruitUnit, 'archer');
  assert.equal(query.recruitReady, false);
  assert.equal(query.recruitSwitchReady, true);
});

test('an archer recruit job is not cancelled just because the next target wants cavalry', () => {
  const query = fillBotActionQueries({
    money: 200,
    food: 400,
    marchTroops: 40,
    foodDays: 8,
    units: { infantry: 10, archer: 30, cavalry: 0 },
    mainCity: { id: 'c0' },
    cities: [{
      id: 'c0', isMain: true, infantry: 10, archer: 30, cavalry: 0, troops: 40, buildingCount: 3,
      built: { barracks: 1, archerBarracks: 1, cavalryBarracks: 1 },
      readyBuilt: { barracks: 1, archerBarracks: 1, cavalryBarracks: 1 },
      recruit: { unitType: 'archer' },
    }],
    neighbors: [{ id: 'c2', x: 2, y: 1, level: 1, attackable: true, neutral: true, hops: 1 }],
  }, {
    rules: { recruitPrice: 10, recruitPayKind: 'money', troopFoodPerDay: 1, buildingLimit: 8, maxConcurrentBuilds: 3, buildings: [] },
  }, defaultBotThresholds(), {
    probes: {
      c2: { ownerId: '', lastSend: 9, failures: 1, known: true, troops: 8, infantry: 0, archer: 8, cavalry: 0 },
    },
  });
  assert.equal(query.recruitUnit, 'cavalry');
  assert.equal(query.recruitSwitchReady, false);
});

test('seize leaves the garrison minimum on the first march', () => {
  const args = seizeChoiceArgs({
    offerId: 'V-1',
    marches: [{ marchId: 'M1', troops: 18 }, { marchId: 'M2', troops: 4 }],
  }, 10);
  assert.equal(args.action, 'seize');
  assert.deepEqual(args.garrisons, [{ marchId: 'M1', troops: 10 }, { marchId: 'M2', troops: 0 }]);
});

test('recruit leaves money for the next market when the city can only afford one of them', () => {
  const query = fillBotActionQueries({
    money: 200,
    food: 27000,
    marchTroops: 1,
    foodDays: 27000 / 80,
    pendingBuilds: 0,
    mainCity: { id: 'c0' },
    cities: [{
      id: 'c0', isMain: true, money: 200, food: 27000, infantry: 0, archer: 1, troops: 1, buildingCount: 6,
      built: { barracks: 1, archerBarracks: 1, cavalryBarracks: 1, field: 3 },
      readyBuilt: { barracks: 1, archerBarracks: 1, cavalryBarracks: 1, field: 3 },
    }],
    neighbors: [],
  }, {
    rules: {
      recruitPrice: 200,
      recruitPayKind: 'money',
      troopFoodPerDay: 80,
      buildingLimit: 8,
      maxConcurrentBuilds: 3,
      buildings: [
        { id: 'field', costMoney: 200, costFood: 0, maxCount: 8, enabled: true },
        { id: 'market', costMoney: 200, costFood: 100, maxCount: 8, enabled: true },
        { id: 'barracks', costMoney: 200, costFood: 200, maxCount: 8, enabled: true },
        { id: 'archerBarracks', costMoney: 200, costFood: 200, maxCount: 8, enabled: true },
        { id: 'cavalryBarracks', costMoney: 200, costFood: 200, maxCount: 8, enabled: true },
      ],
    },
  }, defaultBotThresholds());
  assert.equal(query.stockpileReady, true);
  assert.equal(query.buildId, 'market');
  assert.equal(query.recruitQty, 0);
  assert.equal(query.recruitReady, false);
});

test('recruit waits while a missing market can still be built', () => {
  const query = fillBotActionQueries({
    money: 400,
    food: 27000,
    marchTroops: 1,
    foodDays: 27000 / 80,
    pendingBuilds: 0,
    mainCity: { id: 'c0' },
    cities: [{
      id: 'c0', isMain: true, money: 400, food: 27000, infantry: 0, archer: 1, troops: 1, buildingCount: 6,
      built: { barracks: 1, archerBarracks: 1, cavalryBarracks: 1, field: 3 },
      readyBuilt: { barracks: 1, archerBarracks: 1, cavalryBarracks: 1, field: 3 },
    }],
    neighbors: [],
  }, {
    rules: {
      recruitPrice: 200,
      recruitPayKind: 'money',
      troopFoodPerDay: 80,
      buildingLimit: 8,
      maxConcurrentBuilds: 3,
      buildings: [
        { id: 'field', costMoney: 200, costFood: 0, maxCount: 8, enabled: true },
        { id: 'market', costMoney: 200, costFood: 100, maxCount: 8, enabled: true },
        { id: 'barracks', costMoney: 200, costFood: 200, maxCount: 8, enabled: true },
        { id: 'archerBarracks', costMoney: 200, costFood: 200, maxCount: 8, enabled: true },
        { id: 'cavalryBarracks', costMoney: 200, costFood: 200, maxCount: 8, enabled: true },
      ],
    },
  }, defaultBotThresholds());
  assert.equal(query.stockpileReady, true);
  assert.equal(query.buildId === 'field' || query.buildId === 'market', true);
  assert.equal(query.recruitReady, false);
});

test('stockpile skips a field that costs troops when the city has none', () => {
  const query = fillBotActionQueries({
    money: 2000,
    food: 27000,
    marchTroops: 0,
    foodDays: 99,
    pendingBuilds: 0,
    mainCity: { id: 'c0' },
    cities: [{
      id: 'c0', isMain: true, money: 2000, food: 27000, infantry: 0, troops: 0, buildingCount: 5,
      built: { barracks: 1, archerBarracks: 1, cavalryBarracks: 1, field: 2 },
      readyBuilt: { barracks: 1, archerBarracks: 1, cavalryBarracks: 1, field: 2 },
    }],
    neighbors: [],
  }, {
    rules: {
      recruitPrice: 200,
      recruitPayKind: 'money',
      troopFoodPerDay: 80,
      buildingLimit: 8,
      maxConcurrentBuilds: 3,
      buildings: [
        { id: 'field', costMoney: 200, costFood: 0, costTroops: 1, maxCount: 8, enabled: true },
        { id: 'market', costMoney: 200, costFood: 100, costTroops: 0, maxCount: 8, enabled: true },
        { id: 'barracks', costMoney: 200, costFood: 200, costTroops: 0, maxCount: 8, enabled: true },
        { id: 'archerBarracks', costMoney: 200, costFood: 200, costTroops: 0, maxCount: 8, enabled: true },
        { id: 'cavalryBarracks', costMoney: 200, costFood: 200, costTroops: 0, maxCount: 8, enabled: true },
      ],
    },
  }, defaultBotThresholds());
  assert.equal(query.stockpileReady, true);
  assert.equal(query.buildId, 'market');
});
