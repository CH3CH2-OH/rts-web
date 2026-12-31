import assert from 'node:assert/strict';
import test from 'node:test';
import { fillBotActionQueries, seizeChoiceArgs, defaultBotThresholds, applyRejectedFallbacks, syncBotProbes, schemeIntelIssue, allianceIssues, officeIssue, transportIssue, schemeIssues } from './botActions.js';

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
  assert.equal(byId.alliance.supported, true);
  assert.equal(byId.alliance.commands.includes('vassal-cabinet-apply-reply'), true);
  assert.equal(byId.alliance.commands.includes('vassal-cabinet'), true);
  assert.equal(byId.scheme.supported, true);
  assert.equal(byId.scheme.commands.includes('scheme-intel'), true);
  assert.equal(byId.scheme.commands.includes('scheme-fire'), true);
  assert.equal(byId.scheme.commands.includes('scheme-steal'), true);
  assert.equal(byId.transport.supported, true);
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
      attackerPlayers: [{ id: 'B1', uid: -1, kinds: [{ unitType: 'infantry', troops: 12 }] }],
      attackerTroops: 15,
      defenderTroops: 293,
      defenderPlayers: [{ kinds: [{ unitType: 'infantry', troops: 293 }] }],
    }],
  }, {
    cities: [{ id: 'c2', ownerId: '' }],
  }, 'B1');
  assert.equal(probes.c2.known, true);
  assert.equal(probes.c2.troops, 293);
  assert.equal(probes.c2.infantry, 293);
  assert.equal(probes.c2.ownLeft, 12);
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

test('scheme intel result writes an unknown neighbor into the probe memory', () => {
  const probes = syncBotProbes({ probes: {} }, {
    uid: -1,
    marches: [],
    battles: [],
    schemes: {
      recentIntel: [{ cityId: 'c3', intel: { resources: { troops: 40, infantry: 40 } } }],
    },
  }, {
    cities: [{ id: 'c3', ownerId: 'E1' }],
  }, 'B1');
  assert.equal(probes.c3.known, true);
  assert.equal(probes.c3.troops, 40);
  assert.equal(probes.c3.infantry, 40);
});

test('scheme intel issue stays off by default', () => {
  const issue = schemeIntelIssue(
    { neighbors: [{ id: 'c3' }], probes: {} },
    { schemes: { offices: [{ key: 'o1', cityId: 'c0' }], cooldowns: { o1: { intel: { remainingDays: 0 } } } } },
    { enableSchemeIntel: 0 },
  );
  assert.equal(issue, null);
});

test('scheme intel issues against an unknown ready neighbor', () => {
  const issue = schemeIntelIssue(
    { neighbors: [{ id: 'c3' }], probes: {} },
    { schemes: { offices: [{ key: 'o1', cityId: 'c0' }], cooldowns: { o1: { intel: { remainingDays: 0 } } } } },
    { enableSchemeIntel: 1 },
  );
  assert.equal(issue.command, 'scheme-intel');
  assert.equal(issue.args.sourceCityId, 'c0');
  assert.equal(issue.args.cityId, 'c3');
});

test('scheme intel waits while the office is on cooldown or the neighbor is known', () => {
  const known = schemeIntelIssue(
    { neighbors: [{ id: 'c3' }], probes: { c3: { known: true } } },
    { schemes: { offices: [{ key: 'o1', cityId: 'c0' }], cooldowns: { o1: { intel: { remainingDays: 0 } } } } },
    { enableSchemeIntel: 1 },
  );
  assert.equal(known, null);
  const cooling = schemeIntelIssue(
    { neighbors: [{ id: 'c3' }], probes: {} },
    { schemes: { offices: [{ key: 'o1', cityId: 'c0' }], cooldowns: { o1: { intel: { remainingDays: 2 } } } } },
    { enableSchemeIntel: 1 },
  );
  assert.equal(cooling, null);
});

test('probe retry adds the fixed step instead of doubling the last send', () => {
  const probes = syncBotProbes({
    probes: { c2: { ownerId: '', lastSend: 10, failures: 0, known: false, out: true } },
  }, { uid: -1, marches: [], battles: [] }, {
    cities: [{ id: 'c2', ownerId: '' }],
  }, 'B1', { probeStep: 5 });
  assert.equal(probes.c2.failures, 1);
  assert.equal(probes.c2.nextSend, 15);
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

test('recruit is allowed once the minimum market and barracks are built', () => {
  const query = fillBotActionQueries({
    money: 400,
    food: 27000,
    marchTroops: 10,
    foodDays: 27000 / 80,
    pendingBuilds: 0,
    mainCity: { id: 'c0' },
    cities: [{
      id: 'c0', isMain: true, money: 400, food: 27000, infantry: 10, troops: 10, buildingCount: 2,
      built: { market: 1, barracks: 1 },
      readyBuilt: { market: 1, barracks: 1 },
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
      ],
    },
  }, defaultBotThresholds());
  assert.equal(query.economySaturated, true);
  assert.equal(query.stockpileReady, true);
  assert.equal(query.recruitReady, true);
});

test('incoming alliance request is answered with vassal-response', () => {
  const issues = allianceIssues({}, {
    diplomacy: { requests: [{ id: 'R1', kind: '', role: 'incoming', fromId: 'P2' }] },
    resources: { day: 3 },
  }, { memory: {} }, { picked: { id: 'reply', score: 72 } });
  const reply = issues.find((issue) => issue.command === 'vassal-response');
  assert.equal(!!reply, true);
  assert.equal(reply.args.requestId, 'R1');
});

test('a lord accepts a cabinet apply while a seat remains', () => {
  const issues = allianceIssues({}, {
    diplomacy: {
      costs: { cabinetMax: 3 },
      relations: [{ lordId: 'B1', vassalId: 'B2', cabinet: false }],
      requests: [{ id: 'C1', kind: 'cabinet-apply', role: 'incoming', fromId: 'B2' }],
    },
    resources: { day: 3, self: { id: 'B1' } },
  }, { memory: {} }, { picked: { id: 'reply', score: 72 } });
  const reply = issues.find((issue) => issue.command === 'vassal-cabinet-apply-reply');
  assert.equal(!!reply, true);
  assert.equal(reply.args.accept, true);
});

test('betrayal memory rejects an incoming alliance', () => {
  const issues = allianceIssues({}, {
    diplomacy: { requests: [{ id: 'R1', kind: '', role: 'incoming', fromId: 'P2' }] },
    resources: { day: 5 },
  }, { memory: { P2: { betrayed: true, day: 5, lastSeenDay: 5 } } }, { picked: { id: 'reply', score: 18 } });
  const reply = issues.find((issue) => issue.command === 'vassal-response');
  assert.equal(!!reply, true);
  assert.equal(reply.args.requestId, 'R1');
  assert.equal(reply.args.accept, false);
});

test('office issue appoints an idle family member', () => {
  const issue = officeIssue({
    people: {
      family: [{ id: 'n1', name: '甲', appointable: true }],
      offices: [],
    },
    resources: { self: { cities: [{ id: 'c0', isMain: true }] } },
  });
  assert.equal(issue.command, 'npc-office-set');
  assert.equal(issue.args.cityId, 'c0');
  assert.equal(issue.args.id, 'n1');
  assert.equal(['taishou', 'sinong', 'sishang', 'xiaowei'].includes(issue.args.office), true);
});

test('hungry main city pulls food from a branch city', () => {
  const issue = transportIssue({
    cities: [
      { id: 'c0', isMain: true, food: 0, money: 10, troops: 8 },
      { id: 'c1', isMain: false, food: 80, money: 10, troops: 8 },
    ],
  }, {
    serverNow: 1000,
    resources: {
      self: {
        cities: [
          { id: 'c0', isMain: true, transportCooldownUntilMs: 0, resources: { food: 0, money: 10, troops: 8 } },
          { id: 'c1', isMain: false, transportCooldownUntilMs: 0, resources: { food: 80, money: 10, troops: 8 } },
        ],
      },
    },
    transports: { tasks: [], incoming: [] },
  });
  assert.equal(issue.command, 'transport-resource');
  assert.equal(issue.args.kind, 'food');
  assert.equal(issue.args.sourceCityId, 'c1');
  assert.equal(issue.args.targetCityId, 'c0');
});

test('transport waits while the source city is cooling down', () => {
  const issue = transportIssue({
    cities: [
      { id: 'c0', isMain: true, food: 0, money: 10, troops: 8 },
      { id: 'c1', isMain: false, food: 80, money: 10, troops: 8 },
    ],
  }, {
    serverNow: 1000,
    resources: {
      self: {
        cities: [
          { id: 'c0', isMain: true, transportCooldownUntilMs: 0, resources: { food: 0, money: 10, troops: 8 } },
          { id: 'c1', isMain: false, transportCooldownUntilMs: 5000, resources: { food: 80, money: 10, troops: 8 } },
        ],
      },
    },
    transports: { tasks: [], incoming: [] },
  });
  assert.equal(issue, null);
});

test('steal stays out without scouted stock', () => {
  const issues = schemeIssues(
    { probes: { c2: { known: true, troops: 8 } }, neighbors: [{ id: 'c2' }] },
    { schemes: { offices: [{ key: 'o1', cityId: 'c0' }], cooldowns: {}, recentIntel: [] } },
    { enableSchemeIntel: 1 },
    { focusCityId: 'c2' },
  );
  assert.equal(issues.some((issue) => issue.command === 'scheme-steal'), false);
});

test('fire prefers a scouted field', () => {
  const issues = schemeIssues(
    { probes: { c2: { known: true, troops: 8 } }, neighbors: [{ id: 'c2' }] },
    { schemes: { offices: [{ key: 'o1', cityId: 'c0' }], cooldowns: {}, recentIntel: [{ cityId: 'c2', intel: { buildings: [{ id: 'field' }], resources: { money: 10, food: 10 } } }] } },
    { enableSchemeIntel: 1 },
    { focusCityId: 'c2' },
  );
  const fire = issues.find((issue) => issue.command === 'scheme-fire');
  assert.equal(fire.args.buildingId, 'field');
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

test('main city break never returns seize', async () => {
  const { breakChoiceArgs } = await import('./botActions.js');
  const choice = breakChoiceArgs({
    offer: {
      offerId: 'V-1', canVassal: true, defenderId: 'P9',
      raidHonorCost: 10, raidMoneyPercent: 40, raidFoodPercent: 40,
      defaultTaxMoneyRate: 30, defaultTaxFoodRate: 30, npcs: [],
    },
    facts: {
      resources: { self: { id: 'B2', resources: { money: 500, food: 500, troops: 10, honor: 20 }, cities: [{ id: 'c0', isMain: true }] } },
      rules: { troopFoodPerDay: 1 },
      victory: { roomMode: 'hegemony' },
      captives: { count: 0, max: 12 },
    },
    map: { cities: [{ id: 'c9', ownerId: 'P9' }] },
    mind: { memory: {} },
    style: { attack: 80, farm: 35, ally: 30, scheme: 45, caution: 25 },
  });
  assert.equal(choice.action === 'raid' || choice.action === 'vassal', true);
  assert.notEqual(choice.action, 'seize');
});

test('low honor forces vassal on a main city break', async () => {
  const { breakChoiceArgs } = await import('./botActions.js');
  const choice = breakChoiceArgs({
    offer: {
      offerId: 'V-1', canVassal: true, defenderId: 'P9',
      raidHonorCost: 10, raidMoneyPercent: 40, raidFoodPercent: 40,
      defaultTaxMoneyRate: 30, defaultTaxFoodRate: 30, npcs: [],
    },
    facts: {
      resources: { self: { id: 'B2', resources: { money: 0, food: 0, troops: 10, honor: 1 }, cities: [{ id: 'c0', isMain: true }] } },
      rules: { troopFoodPerDay: 1 },
      victory: { roomMode: 'honor' },
      captives: { count: 0, max: 12 },
    },
    map: { cities: [{ id: 'c9', ownerId: 'P9' }] },
    mind: { memory: { P9: { attacked: true } } },
    style: { attack: 80, farm: 35, ally: 30, scheme: 45, caution: 25 },
  });
  assert.equal(choice.action, 'vassal');
  assert.equal(choice.reason, '荣誉不够劫掠');
});

test('hungry vengeful aggressive bot raids when the score clears the threshold', async () => {
  const { breakChoiceArgs } = await import('./botActions.js');
  const choice = breakChoiceArgs({
    offer: {
      offerId: 'V-1', canVassal: true, defenderId: 'P9',
      raidHonorCost: 10, raidMoneyPercent: 40, raidFoodPercent: 40,
      defaultTaxMoneyRate: 30, defaultTaxFoodRate: 30, npcs: [],
    },
    facts: {
      resources: { self: { id: 'B2', resources: { money: 0, food: 0, troops: 10, honor: 20 }, cities: [{ id: 'c0', isMain: true }] } },
      rules: { troopFoodPerDay: 1 },
      victory: { roomMode: 'honor' },
      captives: { count: 0, max: 12 },
    },
    map: { cities: [{ id: 'c9', ownerId: 'P9' }] },
    mind: { memory: { P9: { attacked: true, tookCity: true } } },
    style: { attack: 80, farm: 35, ally: 30, scheme: 45, caution: 25 },
    breakConfig: { threshold: 0 },
  });
  assert.equal(choice.action, 'raid');
  assert.equal(choice.raidScore >= choice.vassalScore, true);
});

test('diplomatic style vassalizes the same comfortable main city', async () => {
  const { breakChoiceArgs } = await import('./botActions.js');
  const base = {
    offer: {
      offerId: 'V-1', canVassal: true, defenderId: 'P9',
      raidHonorCost: 10, raidMoneyPercent: 40, raidFoodPercent: 40,
      defaultTaxMoneyRate: 30, defaultTaxFoodRate: 30, npcs: [],
    },
    facts: {
      resources: { self: { id: 'B2', resources: { money: 500, food: 500, troops: 10, honor: 20 }, cities: [{ id: 'c0', isMain: true }] } },
      rules: { troopFoodPerDay: 1 },
      victory: { roomMode: 'hegemony' },
      captives: { count: 0, max: 12 },
    },
    map: { cities: [{ id: 'c9', ownerId: 'P9' }, { id: 'c8', ownerId: 'P9' }] },
    mind: { memory: {} },
  };
  const diplomatic = breakChoiceArgs({
    ...base,
    style: { attack: 45, farm: 50, ally: 85, scheme: 40, caution: 55 },
  });
  assert.equal(diplomatic.action, 'vassal');
});

test('break formula ignores hidden city stock on the offer and facts players', async () => {
  const { breakChoiceArgs } = await import('./botActions.js');
  const facts = {
    resources: {
      self: { id: 'B2', resources: { money: 500, food: 500, troops: 10, honor: 20 }, cities: [{ id: 'c0', isMain: true }] },
      players: [{ id: 'P9', cities: [{ id: 'c9', resources: { money: 1, food: 1, troops: 1 } }] }],
    },
    rules: { troopFoodPerDay: 1 },
    victory: { roomMode: 'hegemony' },
    captives: { count: 0, max: 12 },
  };
  const offer = {
    offerId: 'V-1', canVassal: true, defenderId: 'P9',
    raidHonorCost: 10, raidMoneyPercent: 40, raidFoodPercent: 40,
    defaultTaxMoneyRate: 30, defaultTaxFoodRate: 30, npcs: [],
  };
  const left = breakChoiceArgs({
    offer, facts, map: { cities: [{ id: 'c9', ownerId: 'P9' }] }, mind: { memory: {} },
    style: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 },
  });
  facts.resources.players[0].cities[0].resources = { money: 9999, food: 9999, troops: 9999 };
  const right = breakChoiceArgs({
    offer: { ...offer, money: 9999, food: 9999 }, facts,
    map: { cities: [{ id: 'c9', ownerId: 'P9' }] }, mind: { memory: {} },
    style: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 },
  });
  assert.equal(left.action, right.action);
  assert.equal(left.raidScore, right.raidScore);
  assert.equal(left.vassalScore, right.vassalScore);
});
