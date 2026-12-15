import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG, normalizeConfig } from './config-defaults.js';
import { rollNeutralCitySetup } from './neutralCityRoll.js';

test('固定配置忽略随机项', () => {
  const rolled = rollNeutralCitySetup({
    mode: 'fixed',
    troops: 4,
    buildings: [{ id: 'field', count: 2 }],
    randomBuildings: ['market'],
    randomBuildingCount: 2,
    randomTroopTypes: ['archer'],
    randomTroopCount: 6,
  }, () => 0);
  assert.deepEqual(rolled.buildings, [{ id: 'field', count: 2 }]);
  assert.deepEqual(rolled.units, { infantry: 4, archer: 0, cavalry: 0 });
  assert.equal(rolled.troops, 4);
});

test('随机配置只从勾选建筑里抽，不带固定建筑', () => {
  const rolled = rollNeutralCitySetup({
    mode: 'random',
    troops: 9,
    buildings: [{ id: 'field', count: 1 }],
    randomBuildings: ['field', 'market', 'barracks'],
    randomBuildingCount: 2,
    randomTroopTypes: [],
    randomTroopCount: 0,
  }, () => 0);
  assert.deepEqual(rolled.buildings, [
    { id: 'market', count: 1 },
    { id: 'barracks', count: 1 },
  ]);
  assert.equal(rolled.troops, 0);
});

test('随机兵种只抽一种，不叠加默认步兵', () => {
  const rolled = rollNeutralCitySetup({
    mode: 'random',
    troops: 3,
    buildings: [],
    randomBuildings: [],
    randomBuildingCount: 0,
    randomTroopTypes: ['archer', 'cavalry'],
    randomTroopCount: 6,
  }, () => 0);
  assert.deepEqual(rolled.units, { infantry: 0, archer: 6, cavalry: 0 });
  assert.equal(rolled.troops, 6);
});

test('没写方式时按固定配置保存，并清掉随机项', () => {
  const cfg = normalizeConfig({
    neutralCity: {
      troops: 2,
      buildings: [{ id: 'field', count: 1 }, { id: 'missing', count: 3 }],
      randomBuildings: ['market'],
      randomBuildingCount: 4,
      randomTroopTypes: ['archer'],
      randomTroopCount: 8,
    },
  }, DEFAULT_CONFIG);
  assert.equal(cfg.neutralCity.mode, 'fixed');
  assert.equal(cfg.neutralCity.troops, 2);
  assert.deepEqual(cfg.neutralCity.buildings, [{ id: 'field', count: 1 }]);
  assert.deepEqual(cfg.neutralCity.randomBuildings, []);
  assert.equal(cfg.neutralCity.randomBuildingCount, 0);
  assert.deepEqual(cfg.neutralCity.randomTroopTypes, []);
  assert.equal(cfg.neutralCity.randomTroopCount, 0);
});

test('随机配置保存时清掉固定守军和建筑', () => {
  const cfg = normalizeConfig({
    neutralCity: {
      mode: 'random',
      troops: 2,
      buildings: [{ id: 'field', count: 1 }],
      randomBuildings: ['market', 'market', 'nope'],
      randomBuildingCount: 4,
      randomTroopTypes: ['cavalry', 'horse', 'archer'],
      randomTroopCount: 8,
    },
  }, DEFAULT_CONFIG);
  assert.equal(cfg.neutralCity.mode, 'random');
  assert.equal(cfg.neutralCity.troops, 0);
  assert.deepEqual(cfg.neutralCity.buildings, []);
  assert.deepEqual(cfg.neutralCity.randomBuildings, ['market']);
  assert.equal(cfg.neutralCity.randomBuildingCount, 4);
  assert.deepEqual(cfg.neutralCity.randomTroopTypes, ['cavalry', 'archer']);
  assert.equal(cfg.neutralCity.randomTroopCount, 8);
});
