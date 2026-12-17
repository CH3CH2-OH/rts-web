import test from 'node:test';
import assert from 'node:assert/strict';
import { openingOwnCityToReveal, openingPointerBlocked, openingTourAcceptsPointer } from './openingTour.js';

test('提醒弹出前不能操作地图', () => {
  assert.equal(openingTourAcceptsPointer('in'), false);
  assert.equal(openingTourAcceptsPointer('hold'), false);
  assert.equal(openingTourAcceptsPointer('out'), false);
});

test('提醒弹出后可以操作地图', () => {
  assert.equal(openingTourAcceptsPointer(null), true);
  assert.equal(openingTourAcceptsPointer(undefined), true);
  assert.equal(openingTourAcceptsPointer(''), true);
});

test('开局提示结束后弹出自己的城', () => {
  assert.equal(openingOwnCityToReveal('banner-end', 'city-a'), 'city-a');
  assert.equal(openingOwnCityToReveal('no-banner', 'city-a'), 'city-a');
  assert.equal(openingOwnCityToReveal('leave', 'city-a'), '');
  assert.equal(openingOwnCityToReveal('banner-end', ''), '');
});

test('胜利提醒弹出前挡住鼠标，城池分配弹窗除外', () => {
  const button = { id: '', parentElement: { id: 'cityAssignmentMask', parentElement: null } };
  const map = { id: 'game', parentElement: null };
  assert.equal(openingPointerBlocked(true, map), true);
  assert.equal(openingPointerBlocked(true, button), false);
  assert.equal(openingPointerBlocked(false, map), false);
});
