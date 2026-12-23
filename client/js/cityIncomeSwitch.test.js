import test from 'node:test';
import assert from 'node:assert/strict';
import { incomeCitySwitchTargets } from './cityIncomeSwitch.js';

const earns = (city) => Number(city.incomeMultiplier) > 0;

test('只列出有收益的其他城，最多两座', () => {
  const cities = [
    { id: 'main', name: '主城', incomeMultiplier: 1 },
    { id: 'a', name: '甲', incomeMultiplier: 1 },
    { id: 'b', name: '乙', incomeMultiplier: 1 },
    { id: 'c', name: '丙', incomeMultiplier: 0.34 },
    { id: 'd', name: '丁', incomeMultiplier: 0 },
  ];
  assert.deepEqual(
    incomeCitySwitchTargets(cities, 'main', earns).map((city) => city.id),
    ['a', 'b'],
  );
  assert.deepEqual(
    incomeCitySwitchTargets(cities, 'a', earns).map((city) => city.id),
    ['main', 'b'],
  );
});

test('当前城没有收益时，仍列出有收益的城', () => {
  const cities = [
    { id: 'main', name: '主城', incomeMultiplier: 1 },
    { id: 'a', name: '甲', incomeMultiplier: 1 },
    { id: 'silent', name: '废城', incomeMultiplier: 0 },
  ];
  assert.deepEqual(
    incomeCitySwitchTargets(cities, 'silent', earns).map((city) => city.id),
    ['main', 'a'],
  );
});

test('附庸城和没有其他收益城时不给出切换目标', () => {
  const cities = [
    { id: 'main', name: '主城', incomeMultiplier: 1 },
    { id: 'vassal', name: '附庸', incomeMultiplier: 1, isVassal: true },
  ];
  assert.deepEqual(incomeCitySwitchTargets(cities, 'main', earns), []);
  assert.deepEqual(incomeCitySwitchTargets([], 'main', earns), []);
});
