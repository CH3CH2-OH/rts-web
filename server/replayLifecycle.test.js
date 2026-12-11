import test from 'node:test';
import assert from 'node:assert/strict';
import { replayBeginInput } from './replaySession.js';

test('只有开局前开着的玩家是接收人', () => {
  const input = replayBeginInput(
    { id: 'room-9', name: '试炼' },
    [{ uid: 1, name: '甲' }, { uid: 2, name: '乙' }],
    (uid) => uid === 2,
    { cities: [] },
    80,
  );
  assert.deepEqual(input.recipientUids, [2]);
  assert.equal(input.roomName, '试炼');
});
