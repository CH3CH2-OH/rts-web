import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMapTouchState,
  mapTouchPointerDown,
  mapTouchPointerMove,
  mapTouchPointerUp,
} from './mapTouch.js';
import fs from 'node:fs';

test('拖地图不再等待长按', () => {
  const src = fs.readFileSync(new URL('./mapTouch.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /MAP_DRAG_HOLD_MS/);
  assert.doesNotMatch(src, /startT/);
});

test('短按抬手算点选', () => {
  let state = createMapTouchState();
  state = mapTouchPointerDown(state, { id: 1, x: 10, y: 10, t: 0 });
  const up = mapTouchPointerUp(state, { id: 1, x: 12, y: 11, t: 80 });
  assert.equal(up.tap, true);
});

test('按住没有滑动，抬手仍算点选', () => {
  let state = createMapTouchState();
  state = mapTouchPointerDown(state, { id: 1, x: 10, y: 10, t: 0 });
  const hold = mapTouchPointerMove(state, { id: 1, x: 10, y: 10, t: 160 });
  const up = mapTouchPointerUp(hold.state, { id: 1, x: 11, y: 10, t: 180 });
  assert.equal(up.tap, true);
});

test('按下后滑动立刻拖地图，抬手不算点选', () => {
  let state = createMapTouchState();
  state = mapTouchPointerDown(state, { id: 1, x: 10, y: 10, t: 0 });
  const moved = mapTouchPointerMove(state, { id: 1, x: 40, y: 18, t: 16 });
  assert.equal(moved.panDx, 30);
  assert.equal(moved.panDy, 8);
  const up = mapTouchPointerUp(moved.state, { id: 1, x: 40, y: 18, t: 40 });
  assert.equal(up.tap, false);
});

test('滑动未超过点选范围时不拖地图', () => {
  let state = createMapTouchState();
  state = mapTouchPointerDown(state, { id: 1, x: 10, y: 10, t: 0 });
  const moved = mapTouchPointerMove(state, { id: 1, x: 16, y: 12, t: 16 });
  assert.equal(moved.panDx, 0);
  assert.equal(moved.panDy, 0);
});

test('双指距离变化给出缩放，且抬手不算点选', () => {
  let state = createMapTouchState();
  state = mapTouchPointerDown(state, { id: 1, x: 0, y: 0, t: 0 });
  state = mapTouchPointerDown(state, { id: 2, x: 100, y: 0, t: 10 });
  const pinched = mapTouchPointerMove(state, { id: 2, x: 150, y: 0, t: 30 });
  assert.equal(pinched.pinchScale, 1.5);
  assert.deepEqual(pinched.pinchCenter, { x: 75, y: 0 });
  const up = mapTouchPointerUp(pinched.state, { id: 2, x: 150, y: 0, t: 40 });
  assert.equal(up.tap, false);
});
