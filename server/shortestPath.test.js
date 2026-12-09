import test from 'node:test';
import assert from 'node:assert/strict';
import { api } from './runtime.js';

api.tileCodeAt = (row, x) => String(row || '').slice(x * 2, x * 2 + 2);
api.tileIndexOfCode = (code) => {
  if (!code || code === '..' || code === '.') return -1;
  const n = parseInt(code, 16);
  return Number.isInteger(n) && n >= 0 && n < 256 ? n : -1;
};

const { shortestPath, marchPace } = await import('./features/marches.js').then((mod) => {
  void mod;
  return api;
});

function row(codes) {
  return codes.join('');
}

function mapOf(grid, cities) {
  return { width: grid[0].length / 2, height: grid.length, grid, cities };
}

function key(cell) {
  return `${cell.x},${cell.y}`;
}

test('最短路径只走城池格子，不穿过非城池空地', () => {
  const map = mapOf([
    row(['00', '00', '00', '00', '00']),
    row(['00', '..', '..', '..', '01']),
    row(['00', '00', '00', '00', '00']),
  ], [
    { id: 'a', x: 0, y: 1 },
    { id: 'b', x: 4, y: 1 },
  ]);
  const path = shortestPath(map, { x: 0, y: 1 }, { x: 4, y: 1 });
  assert.ok(path);
  assert.equal(path.some((cell) => cell.y === 1 && cell.x > 0 && cell.x < 4), false);
  assert.equal(path[0].x, 0);
  assert.equal(path[path.length - 1].x, 4);
  for (let i = 1; i < path.length; i += 1) {
    const dx = Math.abs(path[i].x - path[i - 1].x);
    const dy = Math.abs(path[i].y - path[i - 1].y);
    assert.ok(dx + dy === 1 || (dx === 1 && dy === 1));
  }
});

test('最短路径绕开核心点和不存在的格子', () => {
  const map = mapOf([
    row(['00', '00', '!!', '00', '00']),
    row(['00', '00', '02', '00', '01']),
    row(['00', '00', '00', '00', '00']),
  ], [
    { id: 'a', x: 0, y: 1 },
    { id: 'b', x: 4, y: 1 },
    { id: 'c', x: 2, y: 1 },
  ]);
  const path = shortestPath(map, { x: 0, y: 1 }, { x: 4, y: 1 });
  assert.ok(path);
  const cells = path.map(key);
  assert.equal(cells.includes('2,1'), false);
  assert.equal(cells.includes('2,0'), false);
  assert.equal(cells[0], '0,1');
  assert.equal(cells[cells.length - 1], '4,1');
  assert.equal(path.length, 6);
});

function travelMs(path, fast, inside, outside, width) {
  let total = 0;
  for (let i = 0; i < path.length - 1; i += 1) {
    const idx = path[i].y * width + path[i].x;
    total += fast[idx] ? inside : outside;
  }
  return total;
}

test('城内更快时走城内更久的路，城内更慢时尽快离开', () => {
  const grid = [
    row(['00', '00', '00', '00', '00', '01', '01']),
    row(['00', '01', '01', '01', '00', '01', '01']),
    row(['01', '01', '01', '01', '01', '01', '01']),
  ];
  const map = mapOf(grid, [
    { id: 'a', x: 0, y: 1 },
    { id: 'b', x: 6, y: 1 },
  ]);
  const fast = new Uint8Array(map.width * map.height);
  for (const [x, y] of [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [0, 1], [4, 1]]) {
    fast[y * map.width + x] = 1;
  }
  const quick = shortestPath(map, { x: 0, y: 1 }, { x: 6, y: 1 }, {
    inside: 1,
    outside: 10,
    fast,
    width: map.width,
  });
  const straight = [
    { x: 0, y: 1 },
    { x: 1, y: 1 },
    { x: 2, y: 1 },
    { x: 3, y: 1 },
    { x: 4, y: 1 },
    { x: 5, y: 1 },
    { x: 6, y: 1 },
  ];
  assert.ok(quick);
  assert.ok(travelMs(quick, fast, 1, 10, map.width) < travelMs(straight, fast, 1, 10, map.width));
  assert.ok(quick.some((cell) => cell.y === 0));

  const slow = shortestPath(map, { x: 0, y: 1 }, { x: 6, y: 1 }, {
    inside: 100,
    outside: 1,
    fast,
    width: map.width,
  });
  assert.ok(slow);
  assert.ok(travelMs(slow, fast, 100, 1, map.width) < travelMs(quick, fast, 100, 1, map.width));
  assert.equal(slow.some((cell) => cell.x === 4 && cell.y === 0), false);
});

test('耗时相同时贴着起终点连线，不顺着先展开的东侧绕出去', () => {
  const grid = [];
  for (let y = 0; y < 4; y += 1) grid.push(row(['00', '00', '00', '00']));
  const map = mapOf(grid, []);
  const path = shortestPath(map, { x: 0, y: 0 }, { x: 3, y: 3 });
  assert.ok(path);
  assert.equal(path.length, 6);
  assert.deepEqual(path.map(key), ['0,0', '0,1', '1,1', '2,2', '3,2', '3,3']);
  assert.notEqual(path[1].x, 1);
});

test('起终点本身可以是核心点，地图外或不存在的终点没有路径', () => {
  const map = mapOf([
    row(['00', '!!']),
  ], [
    { id: 'a', x: 0, y: 0 },
  ]);
  assert.deepEqual(shortestPath(map, { x: 0, y: 0 }, { x: 0, y: 0 }), [{ x: 0, y: 0 }]);
  assert.equal(shortestPath(map, { x: 0, y: 0 }, { x: 1, y: 0 }), null);
  assert.equal(shortestPath(map, { x: 0, y: 0 }, { x: 3, y: 0 }), null);
});

test('禁行军格子不能穿过，减速格子把离开耗时加倍', () => {
  const grid = [];
  for (let y = 0; y < 3; y += 1) grid.push(row(['00', '00', '00', '00', '00']));
  const blockedMap = mapOf(grid, []);
  blockedMap.cellAttrs = ['00000', '00100', '00000'];
  const path = shortestPath(blockedMap, { x: 0, y: 1 }, { x: 4, y: 1 });
  assert.ok(path);
  assert.equal(path.some((cell) => cell.x === 2 && cell.y === 1), false);
  assert.equal(path[0].x, 0);
  assert.equal(path[path.length - 1].x, 4);

  const slowMap = mapOf(grid.map((line) => line), []);
  slowMap.cellAttrs = ['00000', '00400', '00000'];
  api.cfg = () => ({ marchInsideMsPerTile: 1, marchMsPerTile: 1 });
  const pace = marchPace(slowMap, null, null, 'attack');
  assert.equal(pace.scale[1 * slowMap.width + 2], pace.scale[0] * 2);
});
