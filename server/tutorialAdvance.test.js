import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tutorialAdvance, tutorialMarchCap } from './tutorialRules.js';

test('出征目标不是 N 或数量不是最大兵力时留在 march', () => {
  const progress = { step: 'march', cityA: 'a', cityN: 'n' };
  assert.equal(tutorialAdvance(progress, {
    kind: 'march', fromCityId: 'a', targetCityId: 'b', unitType: 'infantry', qty: 4, maxQty: 4,
  }).error, '请按引导操作');
  assert.equal(tutorialAdvance(progress, {
    kind: 'march', fromCityId: 'a', targetCityId: 'n', unitType: 'infantry', qty: 2, maxQty: 4,
  }).error, '请按引导操作');
  assert.equal(tutorialAdvance(progress, {
    kind: 'march', fromCityId: 'a', targetCityId: 'n', unitType: 'infantry', qty: 4, maxQty: 4,
  }).step, 'occupy');
});

test('出征记上一笔时把已经离城的兵力加回去', () => {
  assert.equal(tutorialMarchCap(8, 0, 8, false), 8);
  assert.equal(tutorialMarchCap(0, 0, 8, true), 8);
});

test('建造、招兵、出征、内阁都询问教学门禁', () => {
  const build = fs.readFileSync(new URL('./features/buildings.js', import.meta.url), 'utf8');
  const cities = fs.readFileSync(new URL('./features/cities.js', import.meta.url), 'utf8');
  const marches = fs.readFileSync(new URL('./features/marches.js', import.meta.url), 'utf8');
  const factions = fs.readFileSync(new URL('./features/factions.js', import.meta.url), 'utf8');
  assert.match(build, /tutorialGate/);
  assert.match(cities, /tutorialGate/);
  assert.match(cities, /tutorialTroop/);
  assert.match(marches, /tutorialGate/);
  assert.match(factions, /tutorialGate/);
});
