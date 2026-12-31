import test from 'node:test';
import assert from 'node:assert/strict';
import { canvasPaintDpr, canvasViewWidth } from './canvasPaintDpr.js';
import fs from 'node:fs';

test('电脑画布按设备像素比绘制，最高 2', () => {
  assert.equal(canvasPaintDpr({
    devicePixelRatio: 1,
    clientWidth: 1280,
    viewWidth: 1280,
  }), 1);
  assert.equal(canvasPaintDpr({
    devicePixelRatio: 3,
    clientWidth: 1280,
    viewWidth: 1280,
  }), 2);
});

test('手机舞台缩小后，画布像素跟屏幕走，不再按放大后的布局尺寸乘 2', () => {
  const dpr = canvasPaintDpr({
    devicePixelRatio: 3,
    clientWidth: 2337,
    viewWidth: 844,
  });
  assert.ok(Math.abs(dpr - (844 / 2337) * 2) < 1e-9);
  const backing = Math.floor(2337 * dpr);
  assert.equal(backing, Math.floor(844 * 2));
  assert.ok(backing < 2337);
});

test('手机舞台还没缩小完成时，用屏幕宽度而不是布局宽度', () => {
  assert.equal(canvasViewWidth({
    clientWidth: 2337,
    rectWidth: 2337,
    viewportWidth: 844,
    mobileStage: true,
  }), 844);
  assert.equal(canvasViewWidth({
    clientWidth: 2337,
    rectWidth: 844,
    viewportWidth: 844,
    mobileStage: true,
  }), 844);
  assert.equal(canvasViewWidth({
    clientWidth: 1280,
    rectWidth: 1280,
    viewportWidth: 1280,
    mobileStage: false,
  }), 1280);
});

test('对局缩放按屏幕上的画布尺寸计算像素比', () => {
  const viewJs = fs.readFileSync(new URL('./modules/view.js', import.meta.url), 'utf8');
  assert.match(viewJs, /canvasPaintDpr/);
  assert.match(viewJs, /canvasViewWidth/);
  assert.match(viewJs, /getBoundingClientRect\(\)/);
  assert.doesNotMatch(viewJs, /dpr = Math\.min\(2, window\.devicePixelRatio \|\| 1\);\s*sizeCanvas/);
});
