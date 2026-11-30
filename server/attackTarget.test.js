import test from 'node:test';
import assert from 'node:assert/strict';
import { attackFrontTouches, citiesTouch, fieldActionAllowed } from './attackTarget.js';

function tileIndex(code) {
  if (!code || code === '..') return -1;
  return parseInt(code, 16);
}

function indexAt(map) {
  return (x, y) => {
    const row = map.grid[y];
    if (!row) return -1;
    return tileIndex(String(row).slice(x * 2, x * 2 + 2));
  };
}

function pathExists(map, from, goal) {
  const { width, height } = map;
  const at = indexAt(map);
  if (at(from.x, from.y) < 0 || at(goal.x, goal.y) < 0) return false;
  const seen = new Set([`${from.x},${from.y}`]);
  const queue = [from];
  const even = (y) => [[1, 0], [-1, 0], [0, -1], [-1, -1], [0, 1], [-1, 1]];
  const odd = (y) => [[1, 0], [-1, 0], [0, -1], [1, -1], [0, 1], [1, 1]];
  while (queue.length) {
    const cur = queue.shift();
    if (cur.x === goal.x && cur.y === goal.y) return true;
    for (const [dx, dy] of (cur.y % 2 === 0 ? even() : odd())) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const key = `${nx},${ny}`;
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push({ x: nx, y: ny });
    }
  }
  return false;
}

test('隔着空地能走到的城池不能当攻打目标', () => {
  const map = {
    width: 3,
    height: 1,
    grid: ['00..01'],
    cities: [
      { id: 'mine', name: '凉州城', x: 0, y: 0 },
      { id: 'far', name: '锦城', x: 2, y: 0 },
    ],
  };
  const at = indexAt(map);
  assert.equal(pathExists(map, { x: 0, y: 0 }, { x: 2, y: 0 }), true);
  assert.equal(citiesTouch(map, map.cities[0], map.cities[1], at), false);
  assert.equal(attackFrontTouches(map, [map.cities[0]], map.cities[1], at), false);
});

test('领地共边的城池可以当攻打目标', () => {
  const map = {
    width: 2,
    height: 1,
    grid: ['0001'],
    cities: [
      { id: 'mine', name: '云中城', x: 0, y: 0 },
      { id: 'near', name: '凉州城', x: 1, y: 0 },
    ],
  };
  const at = indexAt(map);
  assert.equal(citiesTouch(map, map.cities[0], map.cities[1], at), true);
  assert.equal(attackFrontTouches(map, [map.cities[0]], map.cities[1], at), true);
});

test('势力里有一座接壤即可，隔海的另一座不能单独放行', () => {
  const map = {
    width: 4,
    height: 1,
    grid: ['0001..02'],
    cities: [
      { id: 'front', x: 0, y: 0 },
      { id: 'target', x: 1, y: 0 },
      { id: 'far', x: 3, y: 0 },
    ],
  };
  const at = indexAt(map);
  assert.equal(attackFrontTouches(map, [map.cities[0], map.cities[2]], map.cities[1], at), true);
  assert.equal(attackFrontTouches(map, [map.cities[2]], map.cities[1], at), false);
});

test('空格子驻军不看出兵格是不是己方，也不要求接壤', () => {
  assert.equal(fieldActionAllowed({ action: 'garrison', factionTouches: false, ownCell: true }), true);
  assert.equal(fieldActionAllowed({ action: 'garrison', factionTouches: false, ownCell: false }), true);
});

test('空格子上的部队攻城仍要与己方势力接壤', () => {
  assert.equal(fieldActionAllowed({ action: 'attack-city', factionTouches: false }), false);
  assert.equal(fieldActionAllowed({ action: 'attack-city', factionTouches: true }), true);
});

test('攻击非己方部队不受接壤限制', () => {
  assert.equal(fieldActionAllowed({ action: 'attack-troops', factionTouches: false }), true);
  assert.equal(fieldActionAllowed({ action: 'attack-troops', factionTouches: true }), true);
});
