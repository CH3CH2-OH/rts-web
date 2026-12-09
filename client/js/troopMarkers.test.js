import test from 'node:test';
import assert from 'node:assert/strict';
import { crispSpriteRect, garrisonIconDivisors, troopFacesRight, unitIconFile } from './troopMarkers.js';

test('行军标记贴图按整数像素原样贴上，移动时不缩放', () => {
  const parked = crispSpriteRect(100, 80, 48, 48);
  const moving = crispSpriteRect(100.4, 80.7, 48, 48);
  const later = crispSpriteRect(103.9, 84.2, 48, 48);

  for (const rect of [parked, moving, later]) {
    assert.equal(rect.w, 48);
    assert.equal(rect.h, 48);
    assert.equal(Number.isInteger(rect.x), true);
    assert.equal(Number.isInteger(rect.y), true);
  }

  assert.equal(moving.x + moving.w / 2, Math.round(100.4));
  assert.equal(moving.y + moving.h / 2, Math.round(80.7));
  assert.equal(later.x + later.w / 2, Math.round(103.9));
  assert.equal(later.y + later.h / 2, Math.round(84.2));
  assert.notDeepEqual(
    [moving.x, moving.y],
    [later.x, later.y],
  );
});

test('空格子上同一势力或同一玩家的多支驻军按支数缩小', () => {
  const divisors = garrisonIconDivisors([
    { id: 'a1', stand: '3,4', group: 'faction:lord', troops: 10 },
    { id: 'a2', stand: '3,4', group: 'faction:lord', troops: 8 },
    { id: 'vassal', stand: '3,4', group: 'faction:lord', troops: 6 },
    { id: 'enemy', stand: '3,4', group: 'faction:other', troops: 9 },
    { id: 'alone', stand: '1,1', group: 'faction:lord', troops: 4 },
    { id: 'city', stand: '', group: 'faction:lord', troops: 12 },
    { id: 'city2', stand: '', group: 'faction:lord', troops: 7 },
    { id: 'empty', stand: '3,4', group: 'faction:lord', troops: 0 },
  ]);
  assert.equal(divisors.get('a1'), 3);
  assert.equal(divisors.get('a2'), 3);
  assert.equal(divisors.get('vassal'), 3);
  assert.equal(divisors.get('enemy'), 1);
  assert.equal(divisors.get('alone'), 1);
  assert.equal(divisors.get('city'), 1);
  assert.equal(divisors.get('city2'), 1);
  assert.equal(divisors.get('empty'), 1);
});

test('行军往右时皮肤镜像，往左保持原画朝向', () => {
  const points = [
    { x: 0, y: 0 },
    { x: 40, y: 8 },
    { x: 40, y: 48 },
    { x: 0, y: 56 },
  ];
  assert.equal(troopFacesRight(points, 0), true);
  assert.equal(troopFacesRight(points, 1), true);
  assert.equal(troopFacesRight(points, 2), false);
  assert.equal(troopFacesRight([{ x: 10, y: 0 }, { x: 0, y: 4 }], 0), false);
  assert.equal(troopFacesRight([{ x: 0, y: 0 }], 0), false);
});

test('部队皮肤全兵种共用玩家选择的那一张', () => {
  assert.equal(unitIconFile('infantry', 'bow'), 'bow.png');
  assert.equal(unitIconFile('archer', 'bow'), 'bow.png');
  assert.equal(unitIconFile('cavalry', 'bow'), 'bow.png');
  assert.equal(unitIconFile('infantry', ''), 'spear.png');
  assert.equal(unitIconFile('archer', ''), 'bow.png');
  assert.equal(unitIconFile('cavalry', ''), 'light.png');
  assert.equal(unitIconFile('cavalry', 'missing'), 'light.png');
});
