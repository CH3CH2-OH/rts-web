import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutOffset, layoutSpan, stageZoomFrame } from './stageScale.js';

test('第一次记录当前窗口，不额外缩放', () => {
  const frame = stageZoomFrame({ innerWidth: 1600, innerHeight: 900, dpr: 1 }, null);
  assert.equal(frame.scale, 1);
  assert.equal(frame.layoutWidth, 1600);
  assert.equal(frame.layoutHeight, 900);
  assert.equal(frame.base.dpr, 1);
});

test('浏览器放大时物理屏幕没变，游戏窗口按同一比例缩回原来的排版', () => {
  const base = stageZoomFrame({ innerWidth: 1600, innerHeight: 900, dpr: 1 }, null).base;
  const zoomed = stageZoomFrame({ innerWidth: 800, innerHeight: 450, dpr: 2 }, base);
  assert.equal(zoomed.scale, 0.5);
  assert.equal(zoomed.layoutWidth, 1600);
  assert.equal(zoomed.layoutHeight, 900);
  assert.equal(zoomed.base, base);
  assert.equal(layoutOffset(100, 0, zoomed.scale), 200);
  assert.equal(layoutSpan(40, zoomed.scale), 80);
});

test('只拖动窗口大小时按新窗口排，不锁住旧尺寸', () => {
  const base = stageZoomFrame({ innerWidth: 1600, innerHeight: 900, dpr: 1 }, null).base;
  const resized = stageZoomFrame({ innerWidth: 1200, innerHeight: 800, dpr: 1 }, base);
  assert.equal(resized.scale, 1);
  assert.equal(resized.layoutWidth, 1200);
  assert.equal(resized.layoutHeight, 800);
  assert.equal(resized.base.dpr, 1);
  assert.equal(layoutOffset(100, 0, 1), 100);
});
