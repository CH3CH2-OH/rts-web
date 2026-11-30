import assert from 'node:assert/strict';
import test from 'node:test';
import { packParties, presetError, settlesRank } from './matchmakingTable.js';

const party = (id, size) => ({ id, size });

test('三支 4 人队凑成一桌', () => {
  const result = packParties([party('a', 4), party('b', 4), party('c', 4)]);
  assert.deepEqual(result.matched.map((group) => group.map((item) => item.id)), [['a', 'b', 'c']]);
  assert.deepEqual(result.rest, []);
});

test('四支 3 人队凑成一桌', () => {
  const result = packParties([party('a', 3), party('b', 3), party('c', 3), party('d', 3)]);
  assert.deepEqual(result.matched.map((group) => group.map((item) => item.id)), [['a', 'b', 'c', 'd']]);
  assert.deepEqual(result.rest, []);
});

test('4、4、3、3、2 跳过中间那支 4 人队', () => {
  const result = packParties([
    party('a', 4), party('b', 4), party('c', 3), party('d', 3), party('e', 2),
  ]);
  assert.deepEqual(result.matched.map((group) => group.map((item) => item.id)), [['a', 'c', 'd', 'e']]);
  assert.deepEqual(result.rest.map((item) => item.id), ['b']);
});

test('按设定人数凑满才开房', () => {
  const queued = [party('a', 4), party('b', 3), party('c', 2), party('d', 1)];
  assert.deepEqual(packParties(queued, 10).matched.map((group) => group.map((item) => item.id)), [['a', 'b', 'c', 'd']]);
  assert.deepEqual(packParties(queued, 11).matched, []);
  assert.deepEqual(packParties([party('solo', 1)], 1).matched.map((group) => group.map((item) => item.id)), [['solo']]);
});

test('凑不满 12 人时队列顺序不变', () => {
  const queued = [party('a', 4), party('b', 4), party('c', 3)];
  const result = packParties(queued);
  assert.deepEqual(result.matched, []);
  assert.deepEqual(result.rest.map((item) => item.id), ['a', 'b', 'c']);
});

test('预设缺失和预设无效使用规格里的句子', () => {
  assert.equal(presetError('match', null), '还没配置匹配房间');
  assert.equal(presetError('ranked', null), '还没配置排位房间');
  assert.equal(presetError('match', { mode: 'endless', capacity: 12, levelOneCities: 12 }), '匹配房间已不能使用');
  assert.equal(presetError('ranked', { mode: 'hegemony', capacity: 11, levelOneCities: 12 }, 12), '');
  assert.equal(presetError('match', { mode: 'hegemony', capacity: 12, levelOneCities: 11 }), '匹配房间已不能使用');
  assert.equal(presetError('match', { mode: 'hegemony', capacity: 12, levelOneCities: 6 }, 6), '');
  assert.equal(presetError('ranked', { mode: 'hegemony', capacity: 12, levelOneCities: 5 }, 6), '排位房间已不能使用');
  assert.equal(presetError('match', { mode: 'hegemony', capacity: 12, levelOneCities: 12 }), '');
});

test('只有排位房间结算段位', () => {
  assert.equal(settlesRank('match'), false);
  assert.equal(settlesRank('ranked'), true);
  assert.equal(settlesRank(''), false);
});
