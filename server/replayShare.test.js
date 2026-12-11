import test from 'node:test';
import assert from 'node:assert/strict';
import { REPLAY_SHARE_MAX_BYTES, createShareStore } from './replayShare.js';

function memoryFs() {
  const files = new Map();
  return {
    files,
    writeFile(name, body) { files.set(name, body); },
    readFile(name) { return files.get(name) || null; },
    unlink(name) { files.delete(name); },
    readdir() { return [...files.keys()]; },
  };
}

test('超过 32MB 不发回放码', () => {
  const fs = memoryFs();
  const store = createShareStore({ dir: 'replays', now: () => 0, ...fs });
  const big = Buffer.alloc(REPLAY_SHARE_MAX_BYTES + 1);
  const saved = store.save(big);
  assert.equal(saved.ok, false);
  assert.equal(saved.error, '文件太大，分享失败');
  assert.equal(fs.files.size, 0);
});

test('回放码 24 小时内可以取，到期后删除', () => {
  const fs = memoryFs();
  let now = 1_000;
  const store = createShareStore({
    dir: 'replays',
    now: () => now,
    random: () => 0,
    ...fs,
  });
  const saved = store.save(Buffer.from('{"v":1}'));
  assert.equal(saved.ok, true);
  assert.equal(saved.code, 'AAAAAAAA');
  assert.equal(store.read(saved.code).ok, true);
  now = saved.expiresAt + 1;
  assert.deepEqual(store.read(saved.code), { ok: false, error: '回放不存在或已超过 1 天' });
  assert.equal(fs.files.size, 0);
});

test('新的 store 能读到还没到期的文件', () => {
  const fs = memoryFs();
  let now = 1_000;
  const first = createShareStore({ dir: 'replays', now: () => now, random: () => 0, ...fs });
  const saved = first.save(Buffer.from('{"v":1}'));
  const second = createShareStore({ dir: 'replays', now: () => now, random: () => 0, ...fs });
  assert.equal(second.read(saved.code).ok, true);
});
