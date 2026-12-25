import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VERSION_STORE_KEY,
  decideVersionAction,
  isSafeReloadPage,
  normalizeVersion,
  readStoredVersion,
  writeStoredVersion,
} from './pwaVersion.js';

test('版本号去掉首尾空格', () => {
  assert.equal(normalizeVersion(' 1.003t.1214 '), '1.003t.1214');
  assert.equal(normalizeVersion(''), '');
  assert.equal(VERSION_STORE_KEY, 'rts.pwa.clientVersion');
});

test('第一次只保存，相同不刷新，不同才更新', () => {
  assert.equal(decideVersionAction({ stored: '', remote: '1.003t.1214' }), 'save');
  assert.equal(decideVersionAction({ stored: '1.003t.1214', remote: '1.003t.1214' }), 'same');
  assert.equal(decideVersionAction({ stored: '1.003t.1214', remote: '1.003t.1215' }), 'update');
  assert.equal(decideVersionAction({ stored: '1.003t.1214', remote: '' }), 'skip');
});

test('登录页和游戏大厅可以刷新，房间和对局不行', () => {
  assert.equal(isSafeReloadPage({ pathname: '/login', lobbyHidden: true, gameOpsHidden: true, resultHidden: true }), true);
  assert.equal(isSafeReloadPage({ pathname: '/m/login', lobbyHidden: true, gameOpsHidden: true, resultHidden: true }), true);
  assert.equal(isSafeReloadPage({ pathname: '/hall', lobbyHidden: true, gameOpsHidden: true, resultHidden: true }), true);
  assert.equal(isSafeReloadPage({ pathname: '/m/hall', lobbyHidden: true, gameOpsHidden: true, resultHidden: true }), true);
  assert.equal(isSafeReloadPage({ pathname: '/hall', lobbyHidden: false, gameOpsHidden: true, resultHidden: true }), false);
  assert.equal(isSafeReloadPage({ pathname: '/hall', lobbyHidden: true, gameOpsHidden: false, resultHidden: true }), false);
  assert.equal(isSafeReloadPage({ pathname: '/m/hall', lobbyHidden: true, gameOpsHidden: true, resultHidden: false }), false);
});

test('本机版本号能写下才能刷新', () => {
  const memory = new Map();
  const storage = {
    getItem: (key) => (memory.has(key) ? memory.get(key) : null),
    setItem: (key, value) => { memory.set(key, String(value)); },
  };
  assert.equal(readStoredVersion(storage), '');
  assert.equal(writeStoredVersion(storage, '1.003t.1215'), true);
  assert.equal(readStoredVersion(storage), '1.003t.1215');
  const broken = {
    getItem: () => '1.003t.1214',
    setItem: () => { throw new Error('quota'); },
  };
  assert.equal(writeStoredVersion(broken, '1.003t.1215'), false);
});
