import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAP_DRAG_HOLD_MS,
  createMapTouchState,
  mapTouchPointerDown,
  mapTouchPointerMove,
  mapTouchPointerUp,
} from './mapTouch.js';

test('拖地图长按是 0.1 秒', () => {
  assert.equal(MAP_DRAG_HOLD_MS, 100);
});

test('短按抬手算点选', () => {
  let state = createMapTouchState();
  state = mapTouchPointerDown(state, { id: 1, x: 10, y: 10, t: 0 });
  const up = mapTouchPointerUp(state, { id: 1, x: 12, y: 11, t: 80 });
  assert.equal(up.tap, true);
});

test('按住超过 0.1 秒但没有滑动，抬手仍算点选', () => {
  let state = createMapTouchState();
  state = mapTouchPointerDown(state, { id: 1, x: 10, y: 10, t: 0 });
  const hold = mapTouchPointerMove(state, { id: 1, x: 10, y: 10, t: 160 });
  const up = mapTouchPointerUp(hold.state, { id: 1, x: 11, y: 10, t: 180 });
  assert.equal(up.tap, true);
});

test('没到 0.1 秒就滑动，不拖地图也不算点选', () => {
  let state = createMapTouchState();
  state = mapTouchPointerDown(state, { id: 1, x: 10, y: 10, t: 0 });
  const moved = mapTouchPointerMove(state, { id: 1, x: 40, y: 10, t: 50 });
  assert.equal(moved.panDx, 0);
  const up = mapTouchPointerUp(moved.state, { id: 1, x: 40, y: 10, t: 70 });
  assert.equal(up.tap, false);
});

test('长按满 0.1 秒后才能拖', () => {
  let state = createMapTouchState();
  state = mapTouchPointerDown(state, { id: 1, x: 10, y: 10, t: 0 });
  const hold = mapTouchPointerMove(state, { id: 1, x: 10, y: 10, t: MAP_DRAG_HOLD_MS });
  const dragged = mapTouchPointerMove(hold.state, { id: 1, x: 30, y: 18, t: MAP_DRAG_HOLD_MS + 16 });
  assert.equal(dragged.panDx, 20);
  assert.equal(dragged.panDy, 8);
  const up = mapTouchPointerUp(dragged.state, { id: 1, x: 30, y: 18, t: MAP_DRAG_HOLD_MS + 40 });
  assert.equal(up.tap, false);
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
