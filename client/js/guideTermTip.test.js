import test from 'node:test';
import assert from 'node:assert/strict';
import { placeGuideTermTip } from './guideTermTip.js';

const phone = {
  view: { width: 844, height: 390 },
  host: { left: 280, top: 80, width: 520, height: 280 },
  hostLayout: { width: 1444, height: 778 },
  tip: { width: 420, height: 90 },
};

function layoutOf(placed, host, hostLayout) {
  const scaleX = host.width / hostLayout.width;
  const scaleY = host.height / hostLayout.height;
  return {
    left: host.left + placed.left * scaleX,
    top: host.top + placed.top * scaleY,
    width: 420 * scaleX,
    height: 90 * scaleY,
  };
}

test('手机缩放后黄字提示仍贴在对应词条下方', () => {
  const anchor = { left: 400, top: 300, right: 440, bottom: 324, width: 40, height: 24 };
  const placed = placeGuideTermTip({ ...phone, anchor });
  const box = layoutOf(placed, phone.host, phone.hostLayout);
  assert.ok(Math.abs(box.left - anchor.left) < 1.5, `left ${box.left} should sit by term ${anchor.left}`);
  assert.ok(box.top >= anchor.bottom, `top ${box.top} should be below term ${anchor.bottom}`);
  assert.ok(box.top - anchor.bottom <= 12, `gap ${box.top - anchor.bottom} should stay near the term`);
});

test('词条靠近屏幕右缘时提示向左收进屏幕', () => {
  const anchor = { left: 780, top: 180, right: 820, bottom: 204, width: 40, height: 24 };
  const placed = placeGuideTermTip({ ...phone, anchor });
  const box = layoutOf(placed, phone.host, phone.hostLayout);
  assert.ok(box.left >= 8, `left ${box.left}`);
  assert.ok(box.left + box.width <= phone.view.width - 8, `right ${box.left + box.width}`);
  assert.ok(box.left < anchor.left, 'should shift left of the term to stay on screen');
  assert.ok(box.left + box.width >= anchor.left, 'tip should still cover or touch the term');
  assert.ok(anchor.right - box.left < box.width + 24, 'tip should stay near the term');
});

test('词条靠近屏幕底缘时提示改到词条上方', () => {
  const anchor = { left: 400, top: 350, right: 440, bottom: 374, width: 40, height: 24 };
  const placed = placeGuideTermTip({ ...phone, anchor });
  const box = layoutOf(placed, phone.host, phone.hostLayout);
  assert.ok(box.top + box.height <= anchor.top, `tip bottom ${box.top + box.height} should sit above term ${anchor.top}`);
  assert.ok(anchor.top - (box.top + box.height) <= 12, 'should stay near the term');
  assert.ok(box.top >= 8, `top ${box.top}`);
});

test('词条靠近屏幕左缘时提示不超出左边缘', () => {
  const host = { left: 20, top: 80, width: 520, height: 280 };
  const anchor = { left: 4, top: 180, right: 44, bottom: 204, width: 40, height: 24 };
  const placed = placeGuideTermTip({ ...phone, host, anchor });
  const box = layoutOf(placed, host, phone.hostLayout);
  assert.ok(box.left >= 7.9, `left ${box.left}`);
  assert.ok(box.left + box.width <= phone.view.width - 8);
  assert.ok(box.left <= anchor.right, 'tip should stay near the left-edge term');
});
