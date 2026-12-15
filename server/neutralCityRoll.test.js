import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG, normalizeConfig } from './config-defaults.js';
import { rollNeutralCitySetup } from './neutralCityRoll.js';

test('只有一套方案时每座城都用它', () => {
  const rolled = rollNeutralCitySetup({
    plans: [{ buildings: [{ id: 'field', count: 2 }], troopType: 'archer', troops: 6 }],
  }, () => 0.99);
  assert.deepEqual(rolled.buildings, [{ id: 'field', count: 2 }]);
  assert.deepEqual(rolled.units, { infantry: 0, archer: 6, cavalry: 0 });
  assert.equal(rolled.troops, 6);
});

test('多套方案等概率，随机数落在第几段就用哪一套', () => {
  const plans = [
    { buildings: [{ id: 'field', count: 1 }], troopType: 'infantry', troops: 1 },
    { buildings: [{ id: 'market', count: 1 }], troopType: 'archer', troops: 2 },
    { buildings: [{ id: 'barracks', count: 1 }], troopType: 'cavalry', troops: 3 },
  ];
  assert.equal(rollNeutralCitySetup({ plans }, () => 0).units.infantry, 1);
  assert.equal(rollNeutralCitySetup({ plans }, () => 0.34).units.archer, 2);
  assert.equal(rollNeutralCitySetup({ plans }, () => 0.67).units.cavalry, 3);
});

test('多座无主 1 级城各自抽方案，只有一套时全部用同一套', () => {
  const plans = [
    { buildings: [{ id: 'field', count: 1 }], troopType: 'infantry', troops: 1 },
    { buildings: [{ id: 'market', count: 1 }], troopType: 'archer', troops: 2 },
  ];
  const seq = [0, 0.9];
  let cursor = 0;
  const rolled = [0, 1].map(() => rollNeutralCitySetup({ plans }, () => seq[cursor++]));
  assert.equal(rolled[0].units.infantry, 1);
  assert.equal(rolled[1].units.archer, 2);

  const fixed = [0, 1, 2].map(() => rollNeutralCitySetup({
    plans: [{ buildings: [{ id: 'field', count: 2 }], troopType: 'cavalry', troops: 4 }],
  }, () => 0.8));
  assert.deepEqual(fixed.map((row) => row.units.cavalry), [4, 4, 4]);
});

test('没有方案时开局没有建筑和守军', () => {
  const rolled = rollNeutralCitySetup({ plans: [] }, () => 0);
  assert.deepEqual(rolled.buildings, []);
  assert.equal(rolled.troops, 0);
});

test('旧的固定配置保存成一套方案', () => {
  const cfg = normalizeConfig({
    neutralCity: {
      troops: 2,
      buildings: [{ id: 'field', count: 1 }, { id: 'missing', count: 3 }],
    },
  }, DEFAULT_CONFIG);
  assert.equal(cfg.neutralCity.plans.length, 1);
  assert.deepEqual(cfg.neutralCity.plans[0].units, { infantry: 2, archer: 0, cavalry: 0 });
  assert.deepEqual(cfg.neutralCity.plans[0].buildings, [{ id: 'field', count: 1 }]);
  assert.equal(cfg.neutralCity.mode, undefined);
});

test('旧的随机初始化收成一套具体方案，不再按建筑池抽', () => {
  const cfg = normalizeConfig({
    neutralCity: {
      mode: 'random',
      troops: 9,
      buildings: [{ id: 'field', count: 1 }],
      randomBuildings: ['market', 'market', 'nope'],
      randomBuildingCount: 4,
      randomTroopTypes: ['cavalry', 'archer'],
      randomTroopCount: 8,
    },
  }, DEFAULT_CONFIG);
  assert.equal(cfg.neutralCity.plans.length, 1);
  assert.deepEqual(cfg.neutralCity.plans[0].buildings, [{ id: 'market', count: 1 }]);
  assert.deepEqual(cfg.neutralCity.plans[0].units, { infantry: 0, archer: 0, cavalry: 8 });
});

test('一套方案可以同时放多种兵，各自有数量', () => {
  const rolled = rollNeutralCitySetup({
    plans: [{
      buildings: [],
      units: { infantry: 3, archer: 4, cavalry: 5 },
    }],
  }, () => 0.5);
  assert.deepEqual(rolled.units, { infantry: 3, archer: 4, cavalry: 5 });
  assert.equal(rolled.troops, 12);
});
