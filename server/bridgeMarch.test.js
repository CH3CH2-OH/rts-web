import test from 'node:test';
import assert from 'node:assert/strict';
import { bridgeHopState, bridgeTouches, mergeBridgeWindows } from '../client/js/bridgeMarch.js';

const path = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }];
const steps = [1000, 1000, 1000];
const cityOf = (cell) => (cell && cell.x === 1 ? 'city-a' : '');
const bridge = { cityId: 'city-a', from: 500, until: 1500, factionKey: 'f:1' };

test('据水断桥不改路线，只在城池格上把时间停住', () => {
  const before = path.map((cell) => ({ ...cell }));
  const outside = bridgeHopState(path, steps, 0, 400, [bridge], cityOf, 'f:2');
  assert.equal(outside.progress, 0.4 / 3);
  assert.equal(outside.index, 0);
  assert.equal(outside.stallMs, 0);

  const atEntry = bridgeHopState(path, steps, 0, 1000, [bridge], cityOf, 'f:2');
  const frozen = bridgeHopState(path, steps, 0, 1400, [bridge], cityOf, 'f:2');
  assert.equal(frozen.progress, atEntry.progress);
  assert.equal(frozen.index, 1);
  assert.equal(frozen.local, 0);
  assert.equal(frozen.stallMs, 400);
  assert.equal(frozen.done, false);

  const resumed = bridgeHopState(path, steps, 0, 1700, [bridge], cityOf, 'f:2');
  assert.equal(resumed.stallMs, 500);
  assert.equal(resumed.movingMs, 1200);
  assert.deepEqual(path, before);
  assert.deepEqual(steps, [1000, 1000, 1000]);
});

test('本势力部队和没踩到城池的部队不受据水断桥影响', () => {
  const ally = bridgeHopState(path, steps, 0, 1200, [bridge], cityOf, 'f:1');
  assert.equal(ally.stallMs, 0);
  assert.equal(ally.movingMs, 1200);
  const wild = [{ x: 0, y: 0 }, { x: 2, y: 0 }];
  const missed = bridgeHopState(wild, [1000], 0, 800, [bridge], cityOf, 'f:2');
  assert.equal(missed.stallMs, 0);
  assert.equal(bridgeTouches(wild, [bridge], cityOf, 'f:2'), false);
  assert.equal(bridgeTouches(path, [bridge], cityOf, 'f:2'), true);
  assert.equal(bridgeTouches(path, [bridge], cityOf, 'f:1'), false);
});

test('同一段减速窗只计一次', () => {
  const merged = mergeBridgeWindows(
    [bridge],
    [{ cityId: 'city-a', from: 500, until: 1500, factionRootId: 1 }],
  );
  assert.equal(merged.length, 1);
  assert.equal(merged[0].factionKey, 'f:1');
  const once = bridgeHopState(path, steps, 0, 1500, [bridge, bridge], cityOf, 'f:2');
  assert.equal(once.stallMs, 500);
});
