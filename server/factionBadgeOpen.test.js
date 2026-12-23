import test from 'node:test';
import assert from 'node:assert/strict';
import { api } from './runtime.js';
import './features/factions.js';

test('开局徽章计划给每人一个不重复的底色和文字', () => {
  const plan = api.openingFactionBadgePlan(6, () => 0.31);
  assert.equal(plan.length, 6);
  assert.equal(new Set(plan.map((row) => row.color)).size, 6);
  assert.equal(new Set(plan.map((row) => row.text)).size, 6);
  for (const row of plan) {
    assert.match(row.color, /^#[0-9a-f]{6}$/);
    assert.equal(Array.from(row.text).length, 1);
    assert.match(row.textColor, /^#[0-9a-f]{6}$/);
  }
});

test('开局徽章分配写到玩家身上，已有开局徽章的人不再重抽', () => {
  const players = [
    { uid: 1, role: 'player', badgeOpenText: '' },
    { uid: 2, role: 'player', badgeOpenText: '甲', badgeOpenColor: '#3fe0c8', badgeOpenTextColor: '#061312', badgeText: '甲', badgeColor: '#3fe0c8', badgeTextColor: '#061312' },
  ];
  api.assignOpeningFactionBadges(players);
  assert.equal(players[1].badgeText, '甲');
  assert.equal(players[1].badgeColor, '#3fe0c8');
  assert.equal(Array.from(players[0].badgeText).length, 1);
  assert.match(players[0].badgeColor, /^#[0-9a-f]{6}$/);
  assert.equal(players[0].badgeOpenText, players[0].badgeText);
  assert.equal(players[0].badgeOpenColor, players[0].badgeColor);
});
