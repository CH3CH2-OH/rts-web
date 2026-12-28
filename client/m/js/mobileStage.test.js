import test from 'node:test';
import assert from 'node:assert/strict';
import { inGameSafeBox, isPortrait, landscapeSafeInsets, layoutStageSize, lockLandscape, preventPageZoom, readSafeAreaInsets, safeAreaBox, stageFillSize, stageFitScale, usableStageSize } from './mobileStage.js';

test('可用尺寸扣掉安全区', () => {
  assert.deepEqual(
    usableStageSize({
      width: 844,
      height: 390,
      insetTop: 0,
      insetRight: 47,
      insetBottom: 21,
      insetLeft: 47,
    }),
    { width: 750, height: 369 },
  );
});

test('完整显示取宽高里更小的缩放', () => {
  assert.equal(stageFitScale(1920, 1080), 1);
  assert.equal(stageFitScale(844, 390), 390 / 1080);
  assert.equal(stageFitScale(1180, 820), 1180 / 1920);
});

test('完整显示后舞台铺满屏幕，多出的边补给画面', () => {
  const fill = stageFillSize(844, 390);
  assert.equal(fill.scale, 390 / 1080);
  assert.ok(Math.abs(fill.width * fill.scale - 844) < 1e-6);
  assert.ok(Math.abs(fill.height * fill.scale - 390) < 1e-6);
  assert.ok(fill.width > 1920);
  assert.equal(fill.height, 1080);
});

test('高大于宽就是竖屏', () => {
  assert.equal(isPortrait(390, 844), true);
  assert.equal(isPortrait(844, 390), false);
});

test('舞台按排版宽高而不是另一套窗口尺寸', () => {
  assert.deepEqual(
    layoutStageSize(
      { documentElement: { clientWidth: 844, clientHeight: 390 } },
      { innerWidth: 1382, innerHeight: 639 },
    ),
    { width: 844, height: 390 },
  );
});

test('探针读出安全区像素，失败时得到 0', () => {
  const probe = {
    style: {},
    remove() {},
  };
  const doc = {
    body: {
      appendChild() {},
    },
    createElement() { return probe; },
    defaultView: {
      getComputedStyle() {
        return {
          paddingTop: '0px',
          paddingRight: '47px',
          paddingBottom: '21px',
          paddingLeft: '47px',
        };
      },
    },
  };
  assert.deepEqual(readSafeAreaInsets(doc), { top: 0, right: 47, bottom: 21, left: 47 });
  assert.deepEqual(readSafeAreaInsets(null), { top: 0, right: 0, bottom: 0, left: 0 });
  assert.deepEqual(
    readSafeAreaInsets({
      body: { appendChild() { throw new Error('no body'); } },
      createElement() { return probe; },
      defaultView: { getComputedStyle() { return {}; } },
    }),
    { top: 0, right: 0, bottom: 0, left: 0 },
  );
});

test('安全区矩形落在扣掉边距后的舞台坐标里', () => {
  const box = safeAreaBox({
    layout: { width: 844, height: 390 },
    insets: { top: 0, right: 47, bottom: 21, left: 47 },
    scale: 369 / 1080,
  });
  assert.ok(Math.abs(box.left - 47 / (369 / 1080)) < 1e-6);
  assert.equal(box.top, 0);
  assert.ok(Math.abs(box.width - 750 / (369 / 1080)) < 1e-6);
  assert.ok(Math.abs(box.height - 369 / (369 / 1080)) < 1e-6);
});

test('横屏安全区不扣底边，画面落到最底部', () => {
  assert.deepEqual(
    landscapeSafeInsets({ top: 0, right: 47, bottom: 21, left: 47 }),
    { top: 0, right: 47, bottom: 0, left: 47 },
  );
  const insets = landscapeSafeInsets({ top: 0, right: 47, bottom: 80, left: 47 });
  const usable = usableStageSize({
    width: 844,
    height: 390,
    insetTop: insets.top,
    insetRight: insets.right,
    insetBottom: insets.bottom,
    insetLeft: insets.left,
  });
  assert.deepEqual(usable, { width: 750, height: 390 });
  const scale = stageFitScale(usable.width, usable.height);
  const box = safeAreaBox({
    layout: { width: 844, height: 390 },
    insets,
    scale,
  });
  assert.equal(box.top, 0);
  assert.ok(Math.abs(box.height - 390 / scale) < 1e-6);
});

test('整页捏合和双指滑动会被拦住', () => {
  const listeners = {};
  const doc = {
    addEventListener(type, handler, options) {
      listeners[type] = { handler, options };
    },
  };
  preventPageZoom(doc);
  let gesturePrevented = false;
  listeners.gesturestart.handler({ preventDefault() { gesturePrevented = true; } });
  assert.equal(gesturePrevented, true);
  let pinchPrevented = false;
  listeners.touchmove.handler({
    touches: [{}, {}],
    preventDefault() { pinchPrevented = true; },
  });
  assert.equal(pinchPrevented, true);
  let singlePrevented = false;
  listeners.touchmove.handler({
    touches: [{}],
    preventDefault() { singlePrevented = true; },
  });
  assert.equal(singlePrevented, false);
  assert.equal(listeners.touchmove.options.passive, false);
});

test('对局里地图左右铺满舞台，大厅仍让出安全区', () => {
  const insets = landscapeSafeInsets({ top: 0, right: 47, bottom: 21, left: 47 });
  const fill = stageFillSize(844, 390);
  const hall = safeAreaBox({
    layout: { width: 844, height: 390 },
    insets,
    scale: fill.scale,
  });
  const game = inGameSafeBox({
    layout: { width: 844, height: 390 },
    insets,
    scale: fill.scale,
    fillWidth: fill.width,
    fillHeight: fill.height,
  });
  assert.ok(hall.left > 0);
  assert.ok(hall.width < fill.width);
  assert.equal(game.left, 0);
  assert.equal(game.top, hall.top);
  assert.equal(game.width, fill.width);
  assert.equal(game.height, hall.height);
});

test('能锁横屏就返回成功，锁不住返回失败', async () => {
  assert.equal(await lockLandscape({ screen: { orientation: { lock: async (value) => { if (value !== 'landscape') throw new Error('bad'); } } } }), true);
  assert.equal(await lockLandscape({ screen: { orientation: { lock: async () => { throw new Error('denied'); } } } }), false);
  assert.equal(await lockLandscape({}), false);
});
