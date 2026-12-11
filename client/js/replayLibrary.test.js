import test from 'node:test';
import assert from 'node:assert/strict';
import { listSaved, rememberSave, watchButtonVisible } from './replayLibrary.js';

test('写入成功才显示观看回放，空间不够不覆盖旧文件', () => {
  const library = [];
  assert.equal(watchButtonVisible(false), false);
  const saved = rememberSave(library, { matchId: 'a-1', roomName: '试炼' }, { quota: false });
  assert.equal(saved.ok, false);
  assert.equal(saved.error, '本机空间不够，回放没保存');
  assert.equal(library.length, 0);
  assert.equal(watchButtonVisible(true), true);
  rememberSave(library, { matchId: 'a-1', roomName: '试炼', startedAt: 5 }, { quota: true });
  assert.equal(listSaved(library)[0].roomName, '试炼');
});
