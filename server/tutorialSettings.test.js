import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { ensureTutorialRuleColumn, readTutorialRuleId, writeTutorialRuleId } from './db/index.js';

test('教学规则编号单独保存，空字符串表示不启用', () => {
  const database = new DatabaseSync(':memory:');
  database.exec(`CREATE TABLE match_settings (id INTEGER PRIMARY KEY, match_rule_id TEXT, ranked_rule_id TEXT)`);
  database.prepare('INSERT INTO match_settings (id, match_rule_id, ranked_rule_id) VALUES (1, ?, ?)').run('m', 'r');
  ensureTutorialRuleColumn(database);
  assert.equal(readTutorialRuleId(database), '');
  writeTutorialRuleId(database, 'rule-1');
  assert.equal(readTutorialRuleId(database), 'rule-1');
  writeTutorialRuleId(database, '');
  assert.equal(readTutorialRuleId(database), '');
});

test('还没有匹配设置时，保存教学规则会先补上这一行', () => {
  const database = new DatabaseSync(':memory:');
  database.exec(`CREATE TABLE match_settings (
    id INTEGER PRIMARY KEY,
    match_rule_id TEXT NOT NULL DEFAULT '',
    ranked_rule_id TEXT NOT NULL DEFAULT ''
  )`);
  ensureTutorialRuleColumn(database);
  writeTutorialRuleId(database, 'rule-1');
  assert.equal(readTutorialRuleId(database), 'rule-1');
});
