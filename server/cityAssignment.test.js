import test from 'node:test';
import assert from 'node:assert/strict';
import { isOpeningCity, pickSeparatedCities } from './cityAssignment.js';

function city(id) {
  return { id, name: id };
}

test('开局只接受一级城', () => {
  assert.equal(isOpeningCity({ id: 'a', level: 1 }), true);
  assert.equal(isOpeningCity({ id: 'b' }), true);
  assert.equal(isOpeningCity({ id: 'c', level: 2 }), false);
  assert.equal(isOpeningCity({ id: 'd', level: 10 }), false);
  assert.equal(isOpeningCity({ level: 1 }), false);
});

test('能选出两两不相邻的城', () => {
  const cities = ['A', 'B', 'C', 'D', 'E'].map(city);
  const edges = new Set(['A:B', 'B:C', 'C:D', 'D:E']);
  const touches = (a, b) => edges.has(`${a.id}:${b.id}`) || edges.has(`${b.id}:${a.id}`);
  const picked = pickSeparatedCities(cities, 3, touches);
  assert.ok(picked);
  assert.deepEqual(picked.map((item) => item.id).sort(), ['A', 'C', 'E']);
});

test('城池互相贴在一起、凑不齐不相邻时返回空', () => {
  const cities = ['A', 'B', 'C'].map(city);
  const picked = pickSeparatedCities(cities, 2, () => true);
  assert.equal(picked, null);
});

test('一座城或没有人时直接返回', () => {
  const cities = ['A', 'B'].map(city);
  assert.deepEqual(pickSeparatedCities(cities, 0, () => true), []);
  assert.equal(pickSeparatedCities(cities, 1, () => true).length, 1);
  assert.equal(pickSeparatedCities(cities, 3, () => false), null);
});

test('谁也不相邻时按人数取城', () => {
  const cities = ['A', 'B', 'C', 'D'].map(city);
  const picked = pickSeparatedCities(cities, 3, () => false);
  assert.equal(picked.length, 3);
  assert.equal(new Set(picked.map((item) => item.id)).size, 3);
});
