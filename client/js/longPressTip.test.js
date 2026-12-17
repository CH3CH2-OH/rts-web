import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LONG_PRESS_MS,
  TIP_HOST_SELECTOR,
  acceptHoverTip,
  createLongPressSession,
  resolveTipHost,
} from './longPressTip.js';

function clock() {
  const queue = [];
  return {
    schedule(fn) {
      const id = queue.length + 1;
      queue.push({ id, fn });
      return id;
    },
    clear(id) {
      const index = queue.findIndex((item) => item.id === id);
      if (index >= 0) queue.splice(index, 1);
    },
    flush() {
      const due = queue.splice(0);
      for (const item of due) item.fn();
    },
    get pending() {
      return queue.length;
    },
  };
}

function host(selectorHit = 'pp-help') {
  const classes = new Set();
  const events = [];
  const node = {
    events,
    dataset: {},
    classList: {
      add(name) { classes.add(name); },
      remove(name) { classes.delete(name); },
      contains(name) { return classes.has(name); },
    },
    matches(selector) {
      return selector.split(',').some((part) => part.trim() === `.${selectorHit}`);
    },
    querySelector(selector) {
      return selector.includes('pp-help-tip') ? { tip: true } : null;
    },
    closest(selector) {
      if (/input|textarea|select|contenteditable/.test(selector)) return null;
      if (selector === TIP_HOST_SELECTOR) return node;
      return null;
    },
    dispatchEvent(event) { events.push(event.type); },
  };
  return node;
}

test('触控按住超过阈值后显示提示，松手收起', () => {
  const time = clock();
  const session = createLongPressSession({ schedule: time.schedule, clear: time.clear });
  const tip = host();
  session.down(tip, { pointerType: 'touch', pointerId: 3, clientX: 10, clientY: 20, coarse: true });
  assert.equal(tip.classList.contains('is-long-tip'), false);
  time.flush();
  assert.equal(tip.classList.contains('is-long-tip'), true);
  assert.deepEqual(tip.events, ['mouseenter', 'pointerenter']);
  const opened = session.up({ pointerId: 3 });
  assert.equal(opened, true);
  assert.equal(tip.classList.contains('is-long-tip'), false);
  assert.deepEqual(tip.events, ['mouseenter', 'pointerenter', 'mouseleave', 'pointerleave']);
});

test('手指挪开或提前松手都不显示', () => {
  const time = clock();
  const session = createLongPressSession({ schedule: time.schedule, clear: time.clear });
  const moved = host();
  session.down(moved, { pointerType: 'touch', pointerId: 1, clientX: 0, clientY: 0, coarse: true });
  session.move({ pointerId: 1, clientX: 20, clientY: 0 });
  time.flush();
  assert.equal(moved.classList.contains('is-long-tip'), false);
  assert.equal(time.pending, 0);

  const early = host();
  session.down(early, { pointerType: 'pen', pointerId: 2, clientX: 0, clientY: 0, coarse: false });
  assert.equal(session.up({ pointerId: 2 }), false);
  time.flush();
  assert.equal(early.events.length, 0);
});

test('鼠标悬停不走长按', () => {
  const time = clock();
  const session = createLongPressSession({ schedule: time.schedule, clear: time.clear });
  const tip = host();
  session.down(tip, { pointerType: 'mouse', pointerId: 1, clientX: 0, clientY: 0, coarse: false });
  time.flush();
  assert.equal(tip.events.length, 0);
  assert.equal(LONG_PRESS_MS >= 400, true);
});

test('粗指针上只有长按打开的提示才允许显示', () => {
  const tip = host();
  assert.equal(acceptHoverTip(tip, false), true);
  assert.equal(acceptHoverTip(tip, true), false);
  tip.classList.add('is-long-tip');
  assert.equal(acceptHoverTip(tip, true), true);
});

test('输入框和没有提示的元素不作为长按目标', () => {
  const field = {
    closest(selector) {
      if (/input|textarea|select|contenteditable/.test(selector)) return field;
      return null;
    },
  };
  assert.equal(resolveTipHost(field), null);
  const plain = host('seat');
  plain.querySelector = () => null;
  plain.matches = () => false;
  assert.equal(resolveTipHost(plain), null);
  const help = host('pp-help');
  assert.equal(resolveTipHost(help), help);
});
