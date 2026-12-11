import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { ensureReplayEnabledColumn, readReplayFlag, writeReplayFlag } from './db/index.js';

test('旧用户表补上 replay_enabled，默认关', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE users (uid INTEGER PRIMARY KEY, name TEXT)`);
  db.prepare('INSERT INTO users (uid, name) VALUES (?, ?)').run(3, '甲');
  ensureReplayEnabledColumn(db);
  assert.equal(readReplayFlag(db, 3), false);
  writeReplayFlag(db, 3, true);
  assert.equal(readReplayFlag(db, 3), true);
  writeReplayFlag(db, 3, false);
  assert.equal(readReplayFlag(db, 3), false);
});
