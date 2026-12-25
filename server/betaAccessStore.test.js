import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { ensureBetaAccessColumn, ensurePlayerRoomRuleColumn } from './db/index.js';

test('旧 users 表补上 beta_access，已有账号默认关闭', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE users (uid INTEGER PRIMARY KEY, name TEXT)');
  db.prepare('INSERT INTO users (uid, name) VALUES (?, ?)').run(1, '老玩家');
  ensureBetaAccessColumn(db);
  const row = db.prepare('SELECT beta_access FROM users WHERE uid = 1').get();
  assert.equal(row.beta_access, 0);
  db.prepare('UPDATE users SET beta_access = 1 WHERE uid = 1').run();
  assert.equal(db.prepare('SELECT beta_access FROM users WHERE uid = 1').get().beta_access, 1);
});

test('旧 match_settings 补上 player_room_rule_id，默认空串', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE match_settings (id INTEGER PRIMARY KEY CHECK (id = 1), match_rule_id TEXT NOT NULL DEFAULT '')`);
  db.prepare('INSERT INTO match_settings (id, match_rule_id) VALUES (1, ?)').run('rule-1');
  ensurePlayerRoomRuleColumn(db);
  const row = db.prepare('SELECT player_room_rule_id FROM match_settings WHERE id = 1').get();
  assert.equal(row.player_room_rule_id, '');
});
