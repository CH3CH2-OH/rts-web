import test from 'node:test';
import assert from 'node:assert/strict';
import { collapsedSideFocus } from './battleIconLines.js';

const attackers = [
  {
    id: 'a',
    armies: [
      { unitType: 'infantry', troops: 10, current: false },
      { unitType: 'cavalry', troops: 4, current: true },
    ],
  },
  { id: 'b', armies: [{ unitType: 'archer', troops: 91, current: false }] },
];

test('未悬停时攻方只留这一拍轮到的那支部队', () => {
  assert.deepEqual(collapsedSideFocus(attackers, { defense: 0 }), {
    kind: 'army',
    id: 'a',
    unitType: 'cavalry',
    troops: 4,
  });
});

test('守方城防还在时只显示城防', () => {
  assert.deepEqual(collapsedSideFocus([
    { id: 'lord', armies: [{ unitType: 'infantry', troops: 20, current: true }] },
    { id: 'relief', armies: [{ unitType: 'archer', troops: 6, current: false }] },
  ], { defense: 12 }), {
    kind: 'defense',
    value: 12,
  });
});

test('城防为 0 后守方只留这一拍轮到的守军', () => {
  assert.deepEqual(collapsedSideFocus([
    { id: 'lord', armies: [{ unitType: 'infantry', troops: 20, current: false }] },
    { id: 'relief', armies: [{ unitType: 'archer', troops: 6, current: true }] },
  ], { defense: 0 }), {
    kind: 'army',
    id: 'relief',
    unitType: 'archer',
    troops: 6,
  });
});

test('还没有标记这一拍时，先留第一支还有兵的部队', () => {
  assert.deepEqual(collapsedSideFocus([
    { id: 'a', armies: [{ unitType: 'infantry', troops: 3, current: false }] },
    { id: 'b', armies: [{ unitType: 'cavalry', troops: 8, current: false }] },
  ], { defense: 0 }), {
    kind: 'army',
    id: 'a',
    unitType: 'infantry',
    troops: 3,
  });
});
