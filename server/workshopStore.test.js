import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { ensureMatchMapColumns, ensurePlayerRoomCountColumn, ensurePlayerRoomMapColumn, ensureWorkshopRuleTables, ensureWorkshopTables } from './db/index.js';

test('工坊三张表能写入稿、版本和收藏', () => {
  const db = new DatabaseSync(':memory:');
  ensureWorkshopTables(db);
  db.prepare(`
    INSERT INTO workshop_drafts (id, owner_uid, name, payload, listed, latest_version, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run('draft-1', 3, '江东', '{"width":2}', 1, 1, 10);
  db.prepare(`
    INSERT INTO workshop_versions (draft_id, version, payload, published_at)
    VALUES (?, ?, ?, ?)
  `).run('draft-1', 1, '{"name":"江东"}', 11);
  db.prepare(`
    INSERT INTO workshop_versions (draft_id, version, payload, published_at)
    VALUES (?, ?, ?, ?)
  `).run('draft-1', 2, '{"name":"江东2"}', 12);
  db.prepare(`
    INSERT INTO workshop_favorites (id, owner_uid, source_draft_id, source_version, author_uid, author_name, name, payload, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run('fav-1', 4, 'draft-1', 1, 3, '甲', '江东', '{"name":"江东"}', 13);
  const versions = db.prepare('SELECT version FROM workshop_versions WHERE draft_id = ? ORDER BY version').all('draft-1');
  assert.deepEqual(versions.map((row) => row.version), [1, 2]);
  const fav = db.prepare('SELECT source_version, payload FROM workshop_favorites WHERE id = ?').get('fav-1');
  assert.equal(fav.source_version, 1);
  assert.equal(JSON.parse(fav.payload).name, '江东');
  const draftCols = db.prepare('PRAGMA table_info(workshop_drafts)').all().map((row) => row.name);
  const versionCols = db.prepare('PRAGMA table_info(workshop_versions)').all().map((row) => row.name);
  const favCols = db.prepare('PRAGMA table_info(workshop_favorites)').all().map((row) => row.name);
  assert.ok(draftCols.includes('description'));
  assert.ok(draftCols.includes('version_label'));
  assert.ok(versionCols.includes('description'));
  assert.ok(versionCols.includes('version_label'));
  assert.ok(favCols.includes('description'));
  assert.ok(favCols.includes('version_label'));
});

test('旧 match_settings 补上三张官方地图编号，默认空串', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE match_settings (id INTEGER PRIMARY KEY CHECK (id = 1), match_rule_id TEXT NOT NULL DEFAULT '')`);
  db.prepare('INSERT INTO match_settings (id, match_rule_id) VALUES (1, ?)').run('rule-1');
  ensureMatchMapColumns(db);
  const row = db.prepare('SELECT match_map_id, ranked_map_id, tutorial_map_id FROM match_settings WHERE id = 1').get();
  assert.equal(row.match_map_id, '');
  assert.equal(row.ranked_map_id, '');
  assert.equal(row.tutorial_map_id, '');
});

test('旧 match_settings 补上自创房间默认地图，默认空串', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE match_settings (id INTEGER PRIMARY KEY CHECK (id = 1), match_rule_id TEXT NOT NULL DEFAULT '')`);
  db.prepare('INSERT INTO match_settings (id, match_rule_id) VALUES (1, ?)').run('rule-1');
  ensurePlayerRoomMapColumn(db);
  const row = db.prepare('SELECT player_room_map_id FROM match_settings WHERE id = 1').get();
  assert.equal(row.player_room_map_id, '');
});

test('旧 match_settings 补上自创房间默认人数，默认 6', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE match_settings (id INTEGER PRIMARY KEY CHECK (id = 1), match_rule_id TEXT NOT NULL DEFAULT '')`);
  db.prepare('INSERT INTO match_settings (id, match_rule_id) VALUES (1, ?)').run('rule-1');
  ensurePlayerRoomCountColumn(db);
  const row = db.prepare('SELECT player_room_player_count FROM match_settings WHERE id = 1').get();
  assert.equal(row.player_room_player_count, 6);
});

test('工坊规则三张表能写入稿、版本和收藏', () => {
  const db = new DatabaseSync(':memory:');
  ensureWorkshopRuleTables(db);
  db.prepare(`
    INSERT INTO workshop_rule_drafts (id, owner_uid, name, payload, listed, latest_version, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run('rdraft-1', 3, '快攻', '{"name":"快攻"}', 1, 1, 10);
  db.prepare(`
    INSERT INTO workshop_rule_versions (draft_id, version, payload, published_at)
    VALUES (?, ?, ?, ?)
  `).run('rdraft-1', 1, '{"name":"快攻"}', 11);
  db.prepare(`
    INSERT INTO workshop_rule_favorites (id, owner_uid, source_draft_id, source_version, author_uid, author_name, name, payload, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run('rfav-1', 4, 'rdraft-1', 1, 3, '甲', '快攻', '{"name":"快攻"}', 13);
  const fav = db.prepare('SELECT source_version, payload FROM workshop_rule_favorites WHERE id = ?').get('rfav-1');
  assert.equal(fav.source_version, 1);
  assert.equal(JSON.parse(fav.payload).name, '快攻');
  const draftCols = db.prepare('PRAGMA table_info(workshop_rule_drafts)').all().map((row) => row.name);
  const versionCols = db.prepare('PRAGMA table_info(workshop_rule_versions)').all().map((row) => row.name);
  const favCols = db.prepare('PRAGMA table_info(workshop_rule_favorites)').all().map((row) => row.name);
  assert.ok(draftCols.includes('description'));
  assert.ok(draftCols.includes('version_label'));
  assert.ok(versionCols.includes('description'));
  assert.ok(versionCols.includes('version_label'));
  assert.ok(favCols.includes('description'));
  assert.ok(favCols.includes('version_label'));
});
