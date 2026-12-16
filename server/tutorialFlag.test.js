import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { ensureTutorialColumn, readTutorialDone, writeTutorialDone } from './db/index.js';

test('加列时已有账号视为完成，之后写入的新账号可以是未完成', () => {
  const database = new DatabaseSync(':memory:');
  database.exec(`CREATE TABLE users (uid INTEGER PRIMARY KEY, name TEXT)`);
  database.prepare('INSERT INTO users (uid, name) VALUES (?, ?)').run(1, '老玩家');
  ensureTutorialColumn(database);
  assert.equal(readTutorialDone(database, 1), true);
  database.prepare('INSERT INTO users (uid, name, tutorial_done) VALUES (?, ?, 0)').run(2, '新玩家');
  assert.equal(readTutorialDone(database, 2), false);
  writeTutorialDone(database, 2, true);
  assert.equal(readTutorialDone(database, 2), true);
});
