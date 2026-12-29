import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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

test('开局拉回全图时手机缩到能看全图并居中，高级城池才对得准', () => {
  const view = fs.readFileSync(new URL('./modules/view.js', import.meta.url), 'utf8');
  const zoomOut = view.slice(view.indexOf('function beginOpeningZoomOut'), view.indexOf('function onOpeningZoomedIn'));
  assert.match(zoomOut, /mobileStageOn\(\) \? cameraMinScale\(w, h, layout\) : cameraDefaultScale\(\)/);
  assert.match(zoomOut, /centerCameraOnMap\(w, h, layout, endScale\)/);
  assert.doesNotMatch(zoomOut, /clampCamera\(0, 0, endScale/);
  const flash = view.slice(view.indexOf('function flashOpeningHighCities'), view.indexOf('function beginOpeningZoomOut'));
  assert.match(flash, /fitOpeningCameraToMap\(\)/);
  assert.match(view, /function fitOpeningCameraToMap\(\) \{[\s\S]*cameraMinScale\(w, h, layout\)/);
});

test('胜利提醒弹出前挡住鼠标，城池分配弹窗除外', () => {
  const button = { id: '', parentElement: { id: 'cityAssignmentMask', parentElement: null } };
  const map = { id: 'game', parentElement: null };
  assert.equal(openingPointerBlocked(true, map), true);
  assert.equal(openingPointerBlocked(true, button), false);
  assert.equal(openingPointerBlocked(false, map), false);
});
