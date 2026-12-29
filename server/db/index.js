/**
 * 本地数据存储（SQLite，node:sqlite 内置模块，无需依赖）
 *
 * 设计约定（为了后期能平移到 MySQL）：
 *   - 只有这一层写 SQL，业务代码不直接拼 SQL；
 *   - 只用两边都有的语法：整数毫秒时间戳、TEXT 存 JSON、主键用 TEXT/INTEGER；
 *   - 对外函数保持同步签名（node:sqlite 是同步 API），换 mysql2 时把实现改成 async、
 *     调用处加 await 即可，SQL 基本照搬；
 *   - 首次启动时若表为空，会从旧的 accounts.json / config.json / maps.json /
 *     buildings.json 一次性导入，之后 JSON 只作为备份留在盘上，不再写入。
 */

import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { normalizeRankSettingSchemes } from '../rankTable.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * 数据目录：默认 server/data。
 * 调试服要与开发服各用一份互不干扰的数据（否则两边同开一个 SQLite 会互相踩），
 * 所以允许用 `--data <目录>` 参数或环境变量 RTS_DATA_DIR 覆盖：
 *   node server/index.js --port 3001 --data server/data-debug
 * 相对路径按进程工作目录（一般是项目根）解析。
 */
function resolveDataDir() {
  const argv = process.argv.slice(2);
  let fromArg = '';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--data') {
      fromArg = argv[i + 1] || '';
      i++;
    } else if (argv[i].startsWith('--data=')) {
      fromArg = argv[i].slice('--data='.length);
    }
  }
  const raw = String(fromArg || process.env.RTS_DATA_DIR || '').trim();
  if (!raw) return path.resolve(__dirname, '..', 'data');
  return path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(process.cwd(), raw);
}

export const DATA_DIR = resolveDataDir();
export const DB_FILE = path.join(DATA_DIR, 'rts.db');

const ACCOUNTS_JSON = path.join(DATA_DIR, 'accounts.json');
const CONFIG_JSON = path.join(DATA_DIR, 'config.json');
const MAPS_JSON = path.join(DATA_DIR, 'maps.json');
const BUILDINGS_JSON = path.join(DATA_DIR, 'buildings.json');

fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA journal_mode = WAL');
db.exec(`
  CREATE TABLE IF NOT EXISTS app_meta (
    k TEXT PRIMARY KEY,
    v TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    username_key TEXT PRIMARY KEY,
    uid          INTEGER NOT NULL,
    id           TEXT NOT NULL,
    name         TEXT NOT NULL,
    username     TEXT NOT NULL,
    color        TEXT NOT NULL DEFAULT '',
    created_at   INTEGER NOT NULL DEFAULT 0,
    last_seen    INTEGER NOT NULL DEFAULT 0,
    last_ip      TEXT NOT NULL DEFAULT '',
    premium      INTEGER NOT NULL DEFAULT 0,
    avatar       TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS tokens (
    token        TEXT PRIMARY KEY,
    username_key TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS game_rules (
    scope   TEXT PRIMARY KEY,
    payload TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS maps (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    width      INTEGER NOT NULL,
    height     INTEGER NOT NULL,
    grid       TEXT NOT NULL,
    cities     TEXT NOT NULL DEFAULT '[]',
    updated_at INTEGER NOT NULL,
    pos        INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS buildings (
    id      TEXT PRIMARY KEY,
    payload TEXT NOT NULL,
    pos     INTEGER NOT NULL
  );

  -- 元宝订单：玩家提交 → 后台确认 → 通过后给该玩家账号加元宝
  -- 管理后台账号：与玩家账号分开。密码只存 scrypt 摘要。
  CREATE TABLE IF NOT EXISTS admins (
    username      TEXT PRIMARY KEY,
    password_hash TEXT NOT NULL,
    created_at    INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS admin_sessions (
    token      TEXT PRIMARY KEY,
    username   TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS recharge_orders (
    id           TEXT PRIMARY KEY,
    uid          INTEGER NOT NULL,
    username_key TEXT NOT NULL DEFAULT '',
    player_id    TEXT NOT NULL DEFAULT '',
    player_name  TEXT NOT NULL DEFAULT '',
    amount       INTEGER NOT NULL,
    status       TEXT NOT NULL DEFAULT 'pending',
    created_at   INTEGER NOT NULL DEFAULT 0,
    decided_at   INTEGER NOT NULL DEFAULT 0,
    decided_by   TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS leaderboard (
    uid        INTEGER PRIMARY KEY,
    points     INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS leaderboard_awards (
    award_key TEXT PRIMARY KEY,
    at        INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS player_ranks (
    uid        INTEGER PRIMARY KEY,
    tier       INTEGER NOT NULL DEFAULT 0,
    stars      INTEGER NOT NULL DEFAULT 0,
    progress   INTEGER NOT NULL DEFAULT 0,
    unlocked   INTEGER NOT NULL DEFAULT 0,
    title_id   TEXT NOT NULL DEFAULT '',
    title_text TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS player_generals (
    uid         INTEGER NOT NULL,
    general_id  TEXT NOT NULL,
    active      INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (uid, general_id)
  );

  CREATE TABLE IF NOT EXISTS player_tokens (
    uid         INTEGER NOT NULL,
    general_id  TEXT NOT NULL,
    count       INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (uid, general_id)
  );

  CREATE TABLE IF NOT EXISTS player_general_pity (
    uid   INTEGER PRIMARY KEY,
    pity  INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS player_cosmetics (
    uid      INTEGER NOT NULL,
    kind     TEXT NOT NULL,
    item_key TEXT NOT NULL,
    name     TEXT NOT NULL DEFAULT '',
    count    INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (uid, kind, item_key)
  );

  CREATE TABLE IF NOT EXISTS player_city_icons (
    uid  INTEGER PRIMARY KEY,
    code TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS player_troop_icons (
    uid  INTEGER PRIMARY KEY,
    code TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS player_avatar_frames (
    uid  INTEGER PRIMARY KEY,
    code TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS player_rank_rewards (
    uid        INTEGER PRIMARY KEY,
    tier_peak  INTEGER NOT NULL DEFAULT 0,
    star_peaks TEXT NOT NULL DEFAULT '[0,0,0,0,0,0,0,0]',
    claimed    TEXT NOT NULL DEFAULT '[]',
    tickets    INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS match_settings (
    id              INTEGER PRIMARY KEY CHECK (id = 1),
    match_draft_id  TEXT NOT NULL DEFAULT '',
    ranked_draft_id TEXT NOT NULL DEFAULT '',
    rewards         TEXT NOT NULL DEFAULT '{}',
    match_lord_seconds INTEGER NOT NULL DEFAULT 30,
    ranked_lord_seconds INTEGER NOT NULL DEFAULT 30,
    match_player_count INTEGER NOT NULL DEFAULT 12,
    ranked_player_count INTEGER NOT NULL DEFAULT 12,
    rank_ladder TEXT NOT NULL DEFAULT '[]'
  );

  CREATE TABLE IF NOT EXISTS friendships (
    uid_lo     INTEGER NOT NULL,
    uid_hi     INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (uid_lo, uid_hi)
  );

  CREATE TABLE IF NOT EXISTS friend_requests (
    from_uid   INTEGER NOT NULL,
    to_uid     INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (from_uid, to_uid)
  );
`);

// 兼容旧库：maps 表补上 cities 列（城池列表 JSON，含颜色与核心点坐标）
{
  const columns = db
    .prepare('PRAGMA table_info(maps)')
    .all()
    .map((c) => c.name);
  if (!columns.includes('cities')) {
    db.exec(`ALTER TABLE maps ADD COLUMN cities TEXT NOT NULL DEFAULT '[]'`);
    console.log('[存储] maps 表已补 cities 列');
  }
  if (!columns.includes('terrain')) {
    db.exec(`ALTER TABLE maps ADD COLUMN terrain TEXT NOT NULL DEFAULT '[]'`);
    console.log('[存储] maps 表已补 terrain 列');
  }
  if (!columns.includes('decor')) {
    db.exec(`ALTER TABLE maps ADD COLUMN decor TEXT NOT NULL DEFAULT '[]'`);
    console.log('[存储] maps 表已补 decor 列');
  }
  if (!columns.includes('level_markers')) {
    db.exec(`ALTER TABLE maps ADD COLUMN level_markers TEXT NOT NULL DEFAULT '{}'`);
    console.log('[存储] maps 表已补 level_markers 列');
  }
  if (!columns.includes('wild_terrain')) {
    db.exec(`ALTER TABLE maps ADD COLUMN wild_terrain TEXT NOT NULL DEFAULT ''`);
    console.log('[存储] maps 表已补 wild_terrain 列');
  }
  if (!columns.includes('cell_attrs')) {
    db.exec(`ALTER TABLE maps ADD COLUMN cell_attrs TEXT NOT NULL DEFAULT '[]'`);
    console.log('[存储] maps 表已补 cell_attrs 列');
  }
  if (!columns.includes('background')) {
    db.exec(`ALTER TABLE maps ADD COLUMN background TEXT NOT NULL DEFAULT ''`);
    console.log('[存储] maps 表已补 background 列');
  }
  if (!columns.includes('background_mode')) {
    db.exec(`ALTER TABLE maps ADD COLUMN background_mode TEXT NOT NULL DEFAULT ''`);
    console.log('[存储] maps 表已补 background_mode 列');
  }
}

{
  const columns = db.prepare('PRAGMA table_info(player_troop_icons)').all().map((c) => c.name);
  if (columns.includes('unit_type')) {
    const rows = db.prepare('SELECT uid, unit_type, code FROM player_troop_icons').all();
    const rank = { infantry: 0, archer: 1, cavalry: 2 };
    const chosen = new Map();
    for (const row of rows) {
      const code = String(row.code || '');
      if (!code) continue;
      const uid = Number(row.uid);
      const score = rank[row.unit_type] ?? 9;
      const prev = chosen.get(uid);
      if (!prev || score < prev.score) chosen.set(uid, { code, score });
    }
    db.exec(`
      CREATE TABLE player_troop_icons_next (
        uid  INTEGER PRIMARY KEY,
        code TEXT NOT NULL DEFAULT ''
      )
    `);
    const insert = db.prepare('INSERT INTO player_troop_icons_next (uid, code) VALUES (?, ?)');
    for (const [uid, row] of chosen) insert.run(uid, row.code);
    db.exec('DROP TABLE player_troop_icons');
    db.exec('ALTER TABLE player_troop_icons_next RENAME TO player_troop_icons');
    console.log('[存储] player_troop_icons 已改成全兵种共用一件皮肤');
  }
}

{
  const columns = db.prepare('PRAGMA table_info(match_settings)').all().map((c) => c.name);
  if (columns.length && !columns.includes('match_lord_seconds')) {
    db.exec(`ALTER TABLE match_settings ADD COLUMN match_lord_seconds INTEGER NOT NULL DEFAULT 30`);
    console.log('[存储] match_settings 表已补 match_lord_seconds 列');
  }
  if (columns.length && !columns.includes('ranked_lord_seconds')) {
    db.exec(`ALTER TABLE match_settings ADD COLUMN ranked_lord_seconds INTEGER NOT NULL DEFAULT 30`);
    console.log('[存储] match_settings 表已补 ranked_lord_seconds 列');
  }
  if (columns.length && !columns.includes('match_rule_id')) {
    db.exec(`ALTER TABLE match_settings ADD COLUMN match_rule_id TEXT NOT NULL DEFAULT ''`);
    console.log('[存储] match_settings 表已补 match_rule_id 列');
  }
  if (columns.length && !columns.includes('ranked_rule_id')) {
    db.exec(`ALTER TABLE match_settings ADD COLUMN ranked_rule_id TEXT NOT NULL DEFAULT ''`);
    console.log('[存储] match_settings 表已补 ranked_rule_id 列');
  }
  ensureTutorialRuleColumn(db);
  ensureMatchMapColumns(db);
  ensurePlayerRoomRuleColumn(db);
  ensurePlayerRoomMapColumn(db);
  ensurePlayerRoomCountColumn(db);
  ensureWorkshopTables(db);
  ensureWorkshopRuleTables(db);
  if (columns.length && !columns.includes('match_player_count')) {
    db.exec(`ALTER TABLE match_settings ADD COLUMN match_player_count INTEGER NOT NULL DEFAULT 12`);
    console.log('[存储] match_settings 表已补 match_player_count 列');
  }
  if (columns.length && !columns.includes('ranked_player_count')) {
    db.exec(`ALTER TABLE match_settings ADD COLUMN ranked_player_count INTEGER NOT NULL DEFAULT 12`);
    console.log('[存储] match_settings 表已补 ranked_player_count 列');
  }
  if (columns.length && !columns.includes('rank_ladder')) {
    db.exec(`ALTER TABLE match_settings ADD COLUMN rank_ladder TEXT NOT NULL DEFAULT '[]'`);
    console.log('[存储] match_settings 表已补 rank_ladder 列');
  }
}

// 兼容旧库：users 表补上 premium 列（元宝余额，账号级、跨对局保留）
{
  const columns = db
    .prepare('PRAGMA table_info(users)')
    .all()
    .map((c) => c.name);
  if (!columns.includes('premium')) {
    db.exec(`ALTER TABLE users ADD COLUMN premium INTEGER NOT NULL DEFAULT 0`);
    console.log('[存储] users 表已补 premium 列');
  }
  if (!columns.includes('star_disks')) {
    db.exec(`ALTER TABLE users ADD COLUMN star_disks INTEGER NOT NULL DEFAULT 0`);
    console.log('[存储] users 表已补 star_disks 列');
  }
}

{
  const columns = db.prepare('PRAGMA table_info(player_general_pity)').all().map((c) => c.name);
  if (!columns.includes('pity_star4')) {
    db.exec('ALTER TABLE player_general_pity ADD COLUMN pity_star4 INTEGER NOT NULL DEFAULT 0');
    console.log('[存储] player_general_pity 表已补 pity_star4 列');
  }
}

// 兼容旧库：users 表补上 avatar 列（注册时上传的方形头像，data URL）
{
  const columns = db
    .prepare('PRAGMA table_info(users)')
    .all()
    .map((c) => c.name);
  if (!columns.includes('avatar')) {
    db.exec(`ALTER TABLE users ADD COLUMN avatar TEXT NOT NULL DEFAULT ''`);
    console.log('[存储] users 表已补 avatar 列');
  }
  if (!columns.includes('password_hash')) {
    db.exec(`ALTER TABLE users ADD COLUMN password_hash TEXT NOT NULL DEFAULT ''`);
    console.log('[存储] users 表已补 password_hash 列');
  }
  if (!columns.includes('login_banned')) {
    db.exec(`ALTER TABLE users ADD COLUMN login_banned INTEGER NOT NULL DEFAULT 0`);
    console.log('[存储] users 表已补 login_banned 列');
  }
  if (!columns.includes('chat_banned')) {
    db.exec(`ALTER TABLE users ADD COLUMN chat_banned INTEGER NOT NULL DEFAULT 0`);
    console.log('[存储] users 表已补 chat_banned 列');
  }
  if (!columns.includes('funloom_user_id')) {
    db.exec(`ALTER TABLE users ADD COLUMN funloom_user_id TEXT NOT NULL DEFAULT ''`);
    console.log('[存储] users 表已补 funloom_user_id 列');
  }
  if (!columns.includes('external_user_id')) {
    db.exec(`ALTER TABLE users ADD COLUMN external_user_id TEXT NOT NULL DEFAULT ''`);
    console.log('[存储] users 表已补 external_user_id 列');
  }
  if (!columns.includes('name_custom')) {
    db.exec(`ALTER TABLE users ADD COLUMN name_custom INTEGER NOT NULL DEFAULT 0`);
    console.log('[存储] users 表已补 name_custom 列');
  }
  if (!columns.includes('avatar_custom')) {
    db.exec(`ALTER TABLE users ADD COLUMN avatar_custom INTEGER NOT NULL DEFAULT 0`);
    console.log('[存储] users 表已补 avatar_custom 列');
  }
  ensureReplayEnabledColumn(db);
  ensureTutorialColumn(db);
  ensureBetaAccessColumn(db);
}

export function ensureReplayEnabledColumn(database) {
  const columns = database.prepare('PRAGMA table_info(users)').all().map((column) => column.name);
  if (!columns.includes('replay_enabled')) {
    database.exec('ALTER TABLE users ADD COLUMN replay_enabled INTEGER NOT NULL DEFAULT 0');
  }
}

export function readReplayFlag(database, uid) {
  const row = database.prepare('SELECT replay_enabled FROM users WHERE uid = ?').get(Number(uid));
  return !!(row && Number(row.replay_enabled) === 1);
}

export function writeReplayFlag(database, uid, enabled) {
  database.prepare('UPDATE users SET replay_enabled = ? WHERE uid = ?').run(enabled ? 1 : 0, Number(uid));
}

export function getReplayEnabled(uid) {
  return readReplayFlag(db, uid);
}

export function setReplayEnabled(uid, enabled) {
  writeReplayFlag(db, uid, enabled);
}

export function ensureTutorialColumn(database) {
  const columns = database.prepare('PRAGMA table_info(users)').all().map((column) => column.name);
  if (columns.includes('tutorial_done')) return;
  database.exec('ALTER TABLE users ADD COLUMN tutorial_done INTEGER NOT NULL DEFAULT 0');
  database.exec('UPDATE users SET tutorial_done = 1');
  console.log('[存储] users 表已补 tutorial_done 列，已有账号记为已完成引导');
}

export function readTutorialDone(database, uid) {
  const row = database.prepare('SELECT tutorial_done FROM users WHERE uid = ?').get(Number(uid));
  if (!row) return true;
  return Number(row.tutorial_done) === 1;
}

export function writeTutorialDone(database, uid, done) {
  database.prepare('UPDATE users SET tutorial_done = ? WHERE uid = ?').run(done ? 1 : 0, Number(uid));
}

export function ensureBetaAccessColumn(database) {
  const columns = database.prepare('PRAGMA table_info(users)').all().map((column) => column.name);
  if (!columns.length || columns.includes('beta_access')) return;
  database.exec('ALTER TABLE users ADD COLUMN beta_access INTEGER NOT NULL DEFAULT 0');
  console.log('[存储] users 表已补 beta_access 列');
}

export function ensurePlayerRoomRuleColumn(database) {
  const columns = database.prepare('PRAGMA table_info(match_settings)').all().map((column) => column.name);
  if (!columns.length || columns.includes('player_room_rule_id')) return;
  database.exec(`ALTER TABLE match_settings ADD COLUMN player_room_rule_id TEXT NOT NULL DEFAULT ''`);
  console.log('[存储] match_settings 表已补 player_room_rule_id 列');
}

export function ensurePlayerRoomMapColumn(database) {
  const columns = database.prepare('PRAGMA table_info(match_settings)').all().map((column) => column.name);
  if (!columns.length || columns.includes('player_room_map_id')) return;
  database.exec(`ALTER TABLE match_settings ADD COLUMN player_room_map_id TEXT NOT NULL DEFAULT ''`);
  console.log('[存储] match_settings 表已补 player_room_map_id 列');
}

export function ensurePlayerRoomCountColumn(database) {
  const columns = database.prepare('PRAGMA table_info(match_settings)').all().map((column) => column.name);
  if (!columns.length || columns.includes('player_room_player_count')) return;
  database.exec(`ALTER TABLE match_settings ADD COLUMN player_room_player_count INTEGER NOT NULL DEFAULT 6`);
  console.log('[存储] match_settings 表已补 player_room_player_count 列');
}

export function getTutorialDone(uid) {
  return readTutorialDone(db, uid);
}

export function setTutorialDone(uid, done) {
  writeTutorialDone(db, uid, done);
}

export function ensureTutorialRuleColumn(database) {
  const columns = database.prepare('PRAGMA table_info(match_settings)').all().map((column) => column.name);
  if (!columns.length || columns.includes('tutorial_rule_id')) return;
  database.exec(`ALTER TABLE match_settings ADD COLUMN tutorial_rule_id TEXT NOT NULL DEFAULT ''`);
}

export function readTutorialRuleId(database) {
  const row = database.prepare('SELECT tutorial_rule_id FROM match_settings WHERE id = 1').get();
  return row ? String(row.tutorial_rule_id || '') : '';
}

export function writeTutorialRuleId(database, ruleId) {
  const value = String(ruleId || '');
  const row = database.prepare('SELECT id FROM match_settings WHERE id = 1').get();
  if (!row) {
    database.prepare('INSERT INTO match_settings (id, tutorial_rule_id) VALUES (1, ?)').run(value);
    return;
  }
  database.prepare('UPDATE match_settings SET tutorial_rule_id = ? WHERE id = 1').run(value);
}

export function ensureWorkshopTables(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS workshop_drafts (
      id TEXT PRIMARY KEY,
      owner_uid INTEGER NOT NULL,
      name TEXT NOT NULL,
      payload TEXT NOT NULL,
      listed INTEGER NOT NULL DEFAULT 0,
      latest_version INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workshop_versions (
      draft_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      payload TEXT NOT NULL,
      published_at INTEGER NOT NULL,
      PRIMARY KEY (draft_id, version)
    );
    CREATE TABLE IF NOT EXISTS workshop_favorites (
      id TEXT PRIMARY KEY,
      owner_uid INTEGER NOT NULL,
      source_draft_id TEXT NOT NULL,
      source_version INTEGER NOT NULL,
      author_uid INTEGER NOT NULL,
      author_name TEXT NOT NULL,
      name TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);
  addWorkshopMetaColumns(database, 'workshop_drafts');
  addWorkshopMetaColumns(database, 'workshop_versions');
  addWorkshopMetaColumns(database, 'workshop_favorites');
}

function addWorkshopMetaColumns(database, table) {
  const cols = database.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);
  if (!cols.length) return;
  if (!cols.includes('description')) database.exec(`ALTER TABLE ${table} ADD COLUMN description TEXT NOT NULL DEFAULT ''`);
  if (!cols.includes('version_label')) database.exec(`ALTER TABLE ${table} ADD COLUMN version_label TEXT NOT NULL DEFAULT ''`);
}

export function ensureMatchMapColumns(database) {
  const cols = database.prepare('PRAGMA table_info(match_settings)').all().map((row) => row.name);
  if (!cols.length) return;
  if (!cols.includes('match_map_id')) database.exec(`ALTER TABLE match_settings ADD COLUMN match_map_id TEXT NOT NULL DEFAULT ''`);
  if (!cols.includes('ranked_map_id')) database.exec(`ALTER TABLE match_settings ADD COLUMN ranked_map_id TEXT NOT NULL DEFAULT ''`);
  if (!cols.includes('tutorial_map_id')) database.exec(`ALTER TABLE match_settings ADD COLUMN tutorial_map_id TEXT NOT NULL DEFAULT ''`);
}

function parseJsonObject(raw, fallback) {
  try {
    const value = JSON.parse(raw || '');
    return value && typeof value === 'object' ? value : fallback;
  } catch {
    return fallback;
  }
}

function draftFromRow(row) {
  const map = parseJsonObject(row.payload, {});
  return {
    id: String(row.id),
    ownerUid: Number(row.owner_uid),
    name: String(row.name || map.name || ''),
    map,
    listed: Number(row.listed) === 1,
    latestVersion: Number(row.latest_version) || 0,
    description: String(row.description || ''),
    versionLabel: String(row.version_label || ''),
    updatedAt: Number(row.updated_at) || 0,
  };
}

export function loadWorkshopDrafts() {
  return db.prepare('SELECT id, owner_uid, name, payload, listed, latest_version, description, version_label, updated_at FROM workshop_drafts ORDER BY updated_at DESC, id').all().map(draftFromRow);
}

export function saveWorkshopDraft(draft) {
  const map = draft && draft.map && typeof draft.map === 'object' ? draft.map : {};
  db.prepare(`
    INSERT INTO workshop_drafts (id, owner_uid, name, payload, listed, latest_version, description, version_label, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      owner_uid = excluded.owner_uid,
      name = excluded.name,
      payload = excluded.payload,
      listed = excluded.listed,
      latest_version = excluded.latest_version,
      description = excluded.description,
      version_label = excluded.version_label,
      updated_at = excluded.updated_at
  `).run(
    String(draft.id),
    Number(draft.ownerUid),
    String(draft.name || map.name || ''),
    JSON.stringify(map),
    draft.listed === true ? 1 : 0,
    Number(draft.latestVersion) || 0,
    String(draft.description || ''),
    String(draft.versionLabel || ''),
    Number(draft.updatedAt) || Date.now(),
  );
}

export function deleteWorkshopDraft(id) {
  db.prepare('DELETE FROM workshop_drafts WHERE id = ?').run(String(id));
}

export function loadWorkshopVersions() {
  return db.prepare('SELECT draft_id, version, payload, description, version_label, published_at FROM workshop_versions ORDER BY draft_id, version').all().map((row) => ({
    draftId: String(row.draft_id),
    version: Number(row.version) || 0,
    versionLabel: String(row.version_label || ''),
    description: String(row.description || ''),
    map: parseJsonObject(row.payload, {}),
    publishedAt: Number(row.published_at) || 0,
  }));
}

export function insertWorkshopVersion(row) {
  db.prepare(`
    INSERT INTO workshop_versions (draft_id, version, payload, description, version_label, published_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    String(row.draftId),
    Number(row.version) || 0,
    JSON.stringify(row.map || {}),
    String(row.description || ''),
    String(row.versionLabel || ''),
    Number(row.publishedAt) || Date.now(),
  );
}

export function loadWorkshopFavorites() {
  return db.prepare(`
    SELECT id, owner_uid, source_draft_id, source_version, author_uid, author_name, name, description, version_label, payload, created_at
    FROM workshop_favorites ORDER BY created_at DESC, id
  `).all().map((row) => ({
    id: String(row.id),
    ownerUid: Number(row.owner_uid),
    sourceDraftId: String(row.source_draft_id),
    sourceVersion: Number(row.source_version) || 0,
    authorUid: Number(row.author_uid),
    authorName: String(row.author_name || ''),
    name: String(row.name || ''),
    description: String(row.description || ''),
    versionLabel: String(row.version_label || ''),
    map: parseJsonObject(row.payload, {}),
    createdAt: Number(row.created_at) || 0,
  }));
}

export function saveWorkshopFavorite(row) {
  db.prepare(`
    INSERT INTO workshop_favorites (id, owner_uid, source_draft_id, source_version, author_uid, author_name, name, description, version_label, payload, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    String(row.id),
    Number(row.ownerUid),
    String(row.sourceDraftId),
    Number(row.sourceVersion) || 0,
    Number(row.authorUid) || 0,
    String(row.authorName || ''),
    String(row.name || ''),
    String(row.description || ''),
    String(row.versionLabel || ''),
    JSON.stringify(row.map || {}),
    Number(row.createdAt) || Date.now(),
  );
}

export function deleteWorkshopFavorite(id) {
  db.prepare('DELETE FROM workshop_favorites WHERE id = ?').run(String(id));
}

export function ensureWorkshopRuleTables(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS workshop_rule_drafts (
      id TEXT PRIMARY KEY,
      owner_uid INTEGER NOT NULL,
      name TEXT NOT NULL,
      payload TEXT NOT NULL,
      listed INTEGER NOT NULL DEFAULT 0,
      latest_version INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workshop_rule_versions (
      draft_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      payload TEXT NOT NULL,
      published_at INTEGER NOT NULL,
      PRIMARY KEY (draft_id, version)
    );
    CREATE TABLE IF NOT EXISTS workshop_rule_favorites (
      id TEXT PRIMARY KEY,
      owner_uid INTEGER NOT NULL,
      source_draft_id TEXT NOT NULL,
      source_version INTEGER NOT NULL,
      author_uid INTEGER NOT NULL,
      author_name TEXT NOT NULL,
      name TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);
  addWorkshopMetaColumns(database, 'workshop_rule_drafts');
  addWorkshopMetaColumns(database, 'workshop_rule_versions');
  addWorkshopMetaColumns(database, 'workshop_rule_favorites');
}

function ruleDraftFromRow(row) {
  const rule = parseJsonObject(row.payload, {});
  return {
    id: String(row.id),
    ownerUid: Number(row.owner_uid),
    name: String(row.name || rule.name || ''),
    rule,
    listed: Number(row.listed) === 1,
    latestVersion: Number(row.latest_version) || 0,
    description: String(row.description || ''),
    versionLabel: String(row.version_label || ''),
    updatedAt: Number(row.updated_at) || 0,
  };
}

export function loadWorkshopRuleDrafts() {
  return db.prepare('SELECT id, owner_uid, name, payload, listed, latest_version, description, version_label, updated_at FROM workshop_rule_drafts ORDER BY updated_at DESC, id').all().map(ruleDraftFromRow);
}

export function saveWorkshopRuleDraft(draft) {
  const rule = draft && draft.rule && typeof draft.rule === 'object' ? draft.rule : {};
  db.prepare(`
    INSERT INTO workshop_rule_drafts (id, owner_uid, name, payload, listed, latest_version, description, version_label, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      owner_uid = excluded.owner_uid,
      name = excluded.name,
      payload = excluded.payload,
      listed = excluded.listed,
      latest_version = excluded.latest_version,
      description = excluded.description,
      version_label = excluded.version_label,
      updated_at = excluded.updated_at
  `).run(
    String(draft.id),
    Number(draft.ownerUid),
    String(draft.name || rule.name || ''),
    JSON.stringify(rule),
    draft.listed === true ? 1 : 0,
    Number(draft.latestVersion) || 0,
    String(draft.description || ''),
    String(draft.versionLabel || ''),
    Number(draft.updatedAt) || Date.now(),
  );
}

export function deleteWorkshopRuleDraft(id) {
  db.prepare('DELETE FROM workshop_rule_drafts WHERE id = ?').run(String(id));
}

export function loadWorkshopRuleVersions() {
  return db.prepare('SELECT draft_id, version, payload, description, version_label, published_at FROM workshop_rule_versions ORDER BY draft_id, version').all().map((row) => ({
    draftId: String(row.draft_id),
    version: Number(row.version) || 0,
    versionLabel: String(row.version_label || ''),
    description: String(row.description || ''),
    rule: parseJsonObject(row.payload, {}),
    publishedAt: Number(row.published_at) || 0,
  }));
}

export function insertWorkshopRuleVersion(row) {
  db.prepare(`
    INSERT INTO workshop_rule_versions (draft_id, version, payload, description, version_label, published_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    String(row.draftId),
    Number(row.version) || 0,
    JSON.stringify(row.rule || {}),
    String(row.description || ''),
    String(row.versionLabel || ''),
    Number(row.publishedAt) || Date.now(),
  );
}

export function loadWorkshopRuleFavorites() {
  return db.prepare(`
    SELECT id, owner_uid, source_draft_id, source_version, author_uid, author_name, name, description, version_label, payload, created_at
    FROM workshop_rule_favorites ORDER BY created_at DESC, id
  `).all().map((row) => ({
    id: String(row.id),
    ownerUid: Number(row.owner_uid),
    sourceDraftId: String(row.source_draft_id),
    sourceVersion: Number(row.source_version) || 0,
    authorUid: Number(row.author_uid),
    authorName: String(row.author_name || ''),
    name: String(row.name || ''),
    description: String(row.description || ''),
    versionLabel: String(row.version_label || ''),
    rule: parseJsonObject(row.payload, {}),
    createdAt: Number(row.created_at) || 0,
  }));
}

export function saveWorkshopRuleFavorite(row) {
  db.prepare(`
    INSERT INTO workshop_rule_favorites (id, owner_uid, source_draft_id, source_version, author_uid, author_name, name, description, version_label, payload, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    String(row.id),
    Number(row.ownerUid),
    String(row.sourceDraftId),
    Number(row.sourceVersion) || 0,
    Number(row.authorUid) || 0,
    String(row.authorName || ''),
    String(row.name || ''),
    String(row.description || ''),
    String(row.versionLabel || ''),
    JSON.stringify(row.rule || {}),
    Number(row.createdAt) || Date.now(),
  );
}

export function deleteWorkshopRuleFavorite(id) {
  db.prepare('DELETE FROM workshop_rule_favorites WHERE id = ?').run(String(id));
}

export function setTutorialRuleId(ruleId) {
  writeTutorialRuleId(db, ruleId);
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function tx(fn) {
  db.exec('BEGIN');
  try {
    fn();
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function tableCount(table) {
  const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get();
  return Number(row.n) || 0;
}

/* ------------------------------------------------------------------ */
/* 一次性迁移：旧的 JSON 文件 → 表                                      */
/* ------------------------------------------------------------------ */

function migrateAccountsFromJson() {
  const data = readJson(ACCOUNTS_JSON);
  if (!data) return { nextUid: 1, users: {}, tokens: {} };

  const users = {};
  const tokens = {};
  if (data.users && typeof data.users === 'object') {
    Object.assign(users, data.users);
    Object.assign(tokens, data.tokens || {});
  } else if (data.tokens && typeof data.tokens === 'object') {
    // 最老的旧档：token 直接指向账号对象，按 uid 归并
    const keyByUid = new Map();
    for (const [token, acc] of Object.entries(data.tokens)) {
      if (!acc || typeof acc !== 'object') continue;
      let key = keyByUid.get(acc.uid);
      if (!key) {
        const base = String(acc.name || `user${acc.uid}`).trim().toLowerCase();
        key = base;
        while (users[key]) key = `${base}-${acc.uid}`;
        users[key] = {
          uid: acc.uid,
          id: acc.id || `P-${String(acc.uid).padStart(3, '0')}`,
          name: acc.name || `玩家${acc.uid}`,
          username: acc.name || `玩家${acc.uid}`,
          color: acc.color || '',
          createdAt: acc.createdAt || Date.now(),
          lastSeen: acc.lastSeen || 0,
          lastIp: acc.lastIp || '',
        };
        keyByUid.set(acc.uid, key);
      }
      tokens[token] = key;
    }
  }

  for (const user of Object.values(users)) {
    delete user.passSalt;
    delete user.passHash;
  }

  const result = { nextUid: Number(data.nextUid) || 1, users, tokens };
  saveAccounts(result);
  console.log(
    `[存储] 已从 accounts.json 导入 ${Object.keys(users).length} 个账号、${Object.keys(tokens).length} 张凭证`,
  );
  return result;
}

/* ------------------------------------------------------------------ */
/* 账号                                                                */
/* ------------------------------------------------------------------ */

export function loadAccounts() {
  if (tableCount('users') === 0) return migrateAccountsFromJson();

  const users = {};
  for (const row of db.prepare('SELECT * FROM users').all()) {
    users[row.username_key] = {
      uid: Number(row.uid),
      id: row.id,
      name: row.name,
      username: row.username,
      color: row.color || '',
      createdAt: Number(row.created_at) || 0,
      lastSeen: Number(row.last_seen) || 0,
      lastIp: row.last_ip || '',
      premium: Number(row.premium) || 0,
      starDisks: Number(row.star_disks) || 0,
      avatar: row.avatar || '',
      passwordHash: row.password_hash || '',
      loginBanned: Number(row.login_banned) === 1,
      chatBanned: Number(row.chat_banned) === 1,
      funloomUserId: row.funloom_user_id || '',
      externalUserId: row.external_user_id || '',
      nameCustom: Number(row.name_custom) === 1,
      avatarCustom: Number(row.avatar_custom) === 1,
      replayEnabled: Number(row.replay_enabled) === 1,
      tutorialDone: Number(row.tutorial_done) === 1,
      betaAccess: Number(row.beta_access) === 1,
    };
  }

  const tokens = {};
  for (const row of db.prepare('SELECT * FROM tokens').all()) {
    tokens[row.token] = row.username_key;
  }

  const metaRow = db.prepare("SELECT v FROM app_meta WHERE k = 'nextUid'").get();
  let nextUid = Number(metaRow && metaRow.v) || 1;
  const maxUid = Object.values(users).reduce((max, u) => Math.max(max, Number(u.uid) || 0), 0);
  if (nextUid <= maxUid) nextUid = maxUid + 1;

  return { nextUid, users, tokens };
}

export function saveAccounts(accounts) {
  tx(() => {
    db.exec('DELETE FROM users');
    db.exec('DELETE FROM tokens');

    const insertUser = db.prepare(`
      INSERT INTO users (
        username_key, uid, id, name, username, color, created_at, last_seen, last_ip,
        premium, star_disks, avatar, password_hash, login_banned, chat_banned,
        funloom_user_id, external_user_id, name_custom, avatar_custom, replay_enabled,
        tutorial_done, beta_access
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const [key, user] of Object.entries(accounts.users || {})) {
      insertUser.run(
        key,
        Number(user.uid) || 0,
        String(user.id || ''),
        String(user.name || ''),
        String(user.username || ''),
        String(user.color || ''),
        Number(user.createdAt) || 0,
        Number(user.lastSeen) || 0,
        String(user.lastIp || ''),
        Math.max(0, Number(user.premium) || 0),
        Math.max(0, Math.round(Number(user.starDisks) || 0)),
        String(user.avatar || ''),
        String(user.passwordHash || ''),
        user.loginBanned ? 1 : 0,
        user.chatBanned ? 1 : 0,
        String(user.funloomUserId || ''),
        String(user.externalUserId || ''),
        user.nameCustom ? 1 : 0,
        user.avatarCustom ? 1 : 0,
        user.replayEnabled ? 1 : 0,
        user.tutorialDone ? 1 : 0,
        user.betaAccess ? 1 : 0,
      );
    }

    const insertToken = db.prepare('INSERT INTO tokens (token, username_key) VALUES (?, ?)');
    for (const [token, key] of Object.entries(accounts.tokens || {})) {
      insertToken.run(token, key);
    }

    db.prepare("INSERT OR REPLACE INTO app_meta (k, v) VALUES ('nextUid', ?)").run(
      String(Number(accounts.nextUid) || 1),
    );
  });
}

/* ------------------------------------------------------------------ */
/* 游戏规则（applied / draft）                                          */
/* ------------------------------------------------------------------ */

export function loadConfig() {
  if (tableCount('game_rules') === 0) {
    const config = readJson(CONFIG_JSON);
    if (config) {
      saveConfig(config);
      console.log('[存储] 已从 config.json 导入规则');
    }
    return config;
  }
  const out = {};
  for (const row of db.prepare('SELECT scope, payload FROM game_rules').all()) {
    try {
      out[row.scope] = JSON.parse(row.payload);
    } catch {
      /* 单条坏了就跳过，后面归一化会用默认值 */
    }
  }
  return out;
}

export function saveConfig(config) {
  const upsert = db.prepare('INSERT OR REPLACE INTO game_rules (scope, payload) VALUES (?, ?)');
  tx(() => {
    upsert.run('applied', JSON.stringify(config.applied ?? {}));
    upsert.run('draft', JSON.stringify(config.draft ?? {}));
  });
}

/* 房间列表（多房间）：存在 game_rules 的 'rooms' scope，一条 JSON 数组 */
export function loadRooms() {
  const row = db.prepare("SELECT payload FROM game_rules WHERE scope = 'rooms'").get();
  if (!row) return [];
  try {
    const list = JSON.parse(row.payload);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function saveRooms(list) {
  db.prepare('INSERT OR REPLACE INTO game_rules (scope, payload) VALUES (?, ?)').run(
    'rooms',
    JSON.stringify(Array.isArray(list) ? list : []),
  );
}

/* 房间配置草稿：后台保存、客户端不可见，应用后才创建正式房间 */
export function loadRoomDrafts() {
  const row = db.prepare("SELECT payload FROM game_rules WHERE scope = 'room_drafts'").get();
  if (!row) return [];
  try {
    const list = JSON.parse(row.payload);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function saveRoomDrafts(list) {
  db.prepare('INSERT OR REPLACE INTO game_rules (scope, payload) VALUES (?, ?)').run(
    'room_drafts',
    JSON.stringify(Array.isArray(list) ? list : []),
  );
}

/* 已保存的游戏规则：后台每保存一套规则存一份，创建房间时选用 */
export function loadRuleSets() {
  const row = db.prepare("SELECT payload FROM game_rules WHERE scope = 'rule_sets'").get();
  if (!row) return [];
  try {
    const list = JSON.parse(row.payload);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function saveRuleSets(list) {
  db.prepare('INSERT OR REPLACE INTO game_rules (scope, payload) VALUES (?, ?)').run(
    'rule_sets',
    JSON.stringify(Array.isArray(list) ? list : []),
  );
}

/* 商店配置（独立 scope，改动不影响房间规则，也不需要重启） */
export function loadShop() {
  const row = db.prepare("SELECT payload FROM game_rules WHERE scope = 'shop'").get();
  if (!row) return null;
  try {
    return JSON.parse(row.payload);
  } catch {
    return null;
  }
}

function loadRulePayload(scope) {
  const row = db.prepare('SELECT payload FROM game_rules WHERE scope = ?').get(scope);
  if (!row) return null;
  try {
    return JSON.parse(row.payload);
  } catch {
    return null;
  }
}

function saveRulePayload(scope, payload) {
  db.prepare('INSERT OR REPLACE INTO game_rules (scope, payload) VALUES (?, ?)').run(
    scope,
    JSON.stringify(payload ?? null),
  );
}

const DEFAULT_ROOM_IDLE_MINUTES = 15;

export function normalizeRoomIdleMinutes(value) {
  const minutes = Math.round(Number(value));
  if (!Number.isInteger(minutes)) return null;
  if (minutes < 1 || minutes > 180) return null;
  return minutes;
}

export function getRoomIdleMinutes() {
  const data = loadRulePayload('room_admin');
  const saved = data && data.idleMinutes;
  return normalizeRoomIdleMinutes(saved) || DEFAULT_ROOM_IDLE_MINUTES;
}

export function saveRoomIdleMinutes(minutes) {
  const idleMinutes = normalizeRoomIdleMinutes(minutes);
  if (!idleMinutes) throw new Error('无操作解散时间请填写 1 到 180 的整数分钟');
  const data = loadRulePayload('room_admin');
  saveRulePayload('room_admin', { ...(data && typeof data === 'object' ? data : {}), idleMinutes });
  return idleMinutes;
}

export function loadAchievements() {
  const data = loadRulePayload('achievements');
  return Array.isArray(data) ? data : null;
}

export function saveAchievements(list) {
  saveRulePayload('achievements', Array.isArray(list) ? list : []);
}

export function loadGuideConfig() {
  const data = loadRulePayload('guide_config');
  return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
}

export function saveGuideConfig(config) {
  saveRulePayload('guide_config', config && typeof config === 'object' ? config : {});
}

export function loadAchievementClaims() {
  const data = loadRulePayload('achievement_claims');
  return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
}

export function saveAchievementClaims(claims) {
  saveRulePayload('achievement_claims', claims && typeof claims === 'object' ? claims : {});
}

export function saveShop(shop) {
  db.prepare('INSERT OR REPLACE INTO game_rules (scope, payload) VALUES (?, ?)').run(
    'shop',
    JSON.stringify(shop ?? {}),
  );
}

function normalizeCityIconSales(raw) {
  const rows = Array.isArray(raw)
    ? raw
    : (raw && typeof raw === 'object'
      ? Object.entries(raw).map(([code, row]) => ({ code, ...(row || {}) }))
      : []);
  const seen = new Set();
  const icons = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const code = String(row.code || '').trim().slice(0, 8);
    if (!code || seen.has(code)) continue;
    seen.add(code);
    icons.push({
      code,
      price: Math.min(999999, Math.max(0, Math.round(Number(row.price) || 0))),
      timed: !!row.timed,
      offAt: Math.max(0, Math.round(Number(row.offAt) || 0)),
    });
  }
  return icons;
}

const HALL_MALL_CATEGORIES = new Set(['item', 'lord', 'skin']);
const HALL_MALL_DEFAULTS = [
  { id: 'enhance-card', category: 'item', name: '强化卡', price: 50, offAt: 0, link: '' },
  { id: 'lord', category: 'lord', name: '主公', price: 100, offAt: 0, link: '' },
  { id: 'avatar-frame', category: 'skin', name: '头像框', price: 80, offAt: 0, link: 'avatar-frame' },
  { id: 'city-icon', category: 'skin', name: '主城图标', price: 100, offAt: 0, link: 'city-icon' },
  { id: 'troop-icon', category: 'skin', name: '部队图标', price: 80, offAt: 0, link: 'troop-icon' },
];

export function normalizeHallMall(raw) {
  const source = Array.isArray(raw) ? raw : HALL_MALL_DEFAULTS;
  const seen = new Set();
  const goods = [];
  for (const row of source) {
    if (!row || typeof row !== 'object') continue;
    const name = String(row.name || '').trim().slice(0, 24);
    if (!name) continue;
    const category = HALL_MALL_CATEGORIES.has(row.category) ? row.category : 'item';
    let id = String(row.id || '').trim().replace(/[^\w-]/g, '').slice(0, 40);
    if (!id) id = `goods-${goods.length + 1}`;
    while (seen.has(id)) id = `${id}-${goods.length + 1}`;
    seen.add(id);
    const price = Math.min(999999, Math.max(0, Math.round(Number(row.price) || 0)));
    const offAt = Math.max(0, Math.round(Number(row.offAt) || 0));
    const timed = !!row.timed;
    const knownLink = row.link === 'city-icon' || row.link === 'troop-icon' || row.link === 'avatar-frame' ? row.link : '';
    const link = knownLink || (id === 'city-icon' || id === 'troop-icon' || id === 'avatar-frame' ? id : '');
    const good = { id, category, name, price, offAt, timed, link };
    if (link === 'city-icon' || link === 'troop-icon' || link === 'avatar-frame') good.icons = normalizeCityIconSales(row.icons);
    goods.push(good);
  }
  return goods;
}

export function loadHallMall() {
  return normalizeHallMall(loadRulePayload('hall_mall'));
}

export function saveHallMall(list) {
  const goods = normalizeHallMall(Array.isArray(list) ? list : []);
  db.prepare('INSERT OR REPLACE INTO game_rules (scope, payload) VALUES (?, ?)').run(
    'hall_mall',
    JSON.stringify(goods),
  );
  return goods;
}

export function hallMallListed(row, now = Date.now()) {
  if (!row) return false;
  if (!row.timed) return true;
  return !(row.offAt > 0 && row.offAt <= now);
}

/* NPC 目录（全局，开局时复制进本局卡池） */
export function loadNpcs() {
  const row = db.prepare("SELECT payload FROM game_rules WHERE scope = 'npcs'").get();
  if (!row) return null;
  try {
    return JSON.parse(row.payload);
  } catch {
    return null;
  }
}

export function saveNpcs(payload) {
  const body = Array.isArray(payload) || (payload && typeof payload === 'object') ? payload : [];
  db.prepare('INSERT OR REPLACE INTO game_rules (scope, payload) VALUES (?, ?)').run(
    'npcs',
    JSON.stringify(body),
  );
}

/* 主公名单（全局配置，后台可改每一项） */
export function loadLords() {
  const row = db.prepare("SELECT payload FROM game_rules WHERE scope = 'lords'").get();
  if (!row) return null;
  try {
    return JSON.parse(row.payload);
  } catch {
    return null;
  }
}

export function saveLords(payload) {
  const body = Array.isArray(payload) ? payload : [];
  db.prepare('INSERT OR REPLACE INTO game_rules (scope, payload) VALUES (?, ?)').run(
    'lords',
    JSON.stringify(body),
  );
}

export function loadLordSkills() {
  const row = db.prepare("SELECT payload FROM game_rules WHERE scope = 'lord_skills'").get();
  if (!row) return null;
  try {
    return JSON.parse(row.payload);
  } catch {
    return null;
  }
}

export function saveLordSkills(payload) {
  const body = Array.isArray(payload) ? payload : [];
  db.prepare('INSERT OR REPLACE INTO game_rules (scope, payload) VALUES (?, ?)').run(
    'lord_skills',
    JSON.stringify(body),
  );
}

export function loadBehaviorNames() {
  const row = db.prepare("SELECT payload FROM game_rules WHERE scope = 'lord_behavior_names'").get();
  if (!row) return {};
  try {
    const parsed = JSON.parse(row.payload);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function loadSkillIdSeq() {
  const row = db.prepare("SELECT payload FROM game_rules WHERE scope = 'lord_skill_seq'").get();
  if (!row) return { active: 0, passive: 0 };
  try {
    const parsed = JSON.parse(row.payload);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : { active: 0, passive: 0 };
  } catch {
    return { active: 0, passive: 0 };
  }
}

export function saveSkillIdSeq(payload) {
  const body = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : { active: 0, passive: 0 };
  db.prepare('INSERT OR REPLACE INTO game_rules (scope, payload) VALUES (?, ?)').run(
    'lord_skill_seq',
    JSON.stringify({ active: Number(body.active) || 0, passive: Number(body.passive) || 0 }),
  );
}

export function saveBehaviorNames(payload) {
  const body = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
  db.prepare('INSERT OR REPLACE INTO game_rules (scope, payload) VALUES (?, ?)').run(
    'lord_behavior_names',
    JSON.stringify(body),
  );
}

export function metaValue(key) {
  const row = db.prepare('SELECT v FROM app_meta WHERE k = ?').get(String(key || ''));
  return row ? String(row.v) : '';
}

export function setMetaValue(key, value) {
  db.prepare('INSERT OR REPLACE INTO app_meta (k, v) VALUES (?, ?)').run(String(key || ''), String(value ?? ''));
}

function trimUrl(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}

function flagEnabled(key, fallback) {
  const raw = metaValue(key).trim();
  if (raw === '1') return true;
  if (raw === '0') return false;
  return fallback;
}

export function loadFunloomSettings() {
  const settings = {
    appId: metaValue('funloom.appId').trim(),
    appSecret: metaValue('funloom.appSecret').trim(),
    apiBaseUrl: trimUrl(metaValue('funloom.apiBaseUrl')),
    frontendBaseUrl: trimUrl(metaValue('funloom.frontendBaseUrl')),
  };
  const configured = !!(settings.appId && settings.appSecret && settings.apiBaseUrl && settings.frontendBaseUrl);
  settings.enabled = flagEnabled('funloom.enabled', configured);
  return settings;
}

export function saveFunloomSettings(next = {}) {
  const current = loadFunloomSettings();
  const appId = next.appId == null ? current.appId : String(next.appId).trim();
  const apiBaseUrl = next.apiBaseUrl == null ? current.apiBaseUrl : trimUrl(next.apiBaseUrl);
  const frontendBaseUrl = next.frontendBaseUrl == null ? current.frontendBaseUrl : trimUrl(next.frontendBaseUrl);
  const typedSecret = next.appSecret == null ? '' : String(next.appSecret).trim();
  const appSecret = typedSecret || current.appSecret;
  const configured = !!(appId && appSecret && apiBaseUrl && frontendBaseUrl);
  const enabled = next.enabled == null ? flagEnabled('funloom.enabled', configured) : !!next.enabled;
  setMetaValue('funloom.appId', appId);
  setMetaValue('funloom.appSecret', appSecret);
  setMetaValue('funloom.apiBaseUrl', apiBaseUrl);
  setMetaValue('funloom.frontendBaseUrl', frontendBaseUrl);
  setMetaValue('funloom.enabled', enabled ? '1' : '0');
  return { appId, apiBaseUrl, frontendBaseUrl, secretSet: !!appSecret, enabled };
}

export function loadOAuthProvider(provider) {
  const name = String(provider || '').trim();
  const clientId = metaValue(`oauth.${name}.id`).trim();
  const clientSecret = metaValue(`oauth.${name}.secret`).trim();
  return {
    clientId,
    clientSecret,
    redirectUri: metaValue(`oauth.${name}.redirect`).trim(),
    enabled: flagEnabled(`oauth.${name}.enabled`, false),
  };
}

export function saveOAuthProvider(provider, next = {}) {
  const name = String(provider || '').trim();
  const clientId = String(next.clientId ?? '').trim();
  const clientSecret = String(next.clientSecret ?? '').trim();
  const redirectUri = String(next.redirectUri ?? '').trim();
  const enabled = !!next.enabled;
  setMetaValue(`oauth.${name}.id`, clientId);
  setMetaValue(`oauth.${name}.secret`, clientSecret);
  setMetaValue(`oauth.${name}.redirect`, redirectUri);
  setMetaValue(`oauth.${name}.enabled`, enabled ? '1' : '0');
  return {
    clientId,
    clientSecret,
    redirectUri,
    enabled,
    configured: !!(clientId && clientSecret),
  };
}

/** 每个账号当前选用的主公编号。空对象表示还没选。 */
export function loadLordPicks() {
  const row = db.prepare("SELECT payload FROM game_rules WHERE scope = 'lord_picks'").get();
  if (!row) return {};
  try {
    const parsed = JSON.parse(row.payload);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function saveLordPicks(picks) {
  const body = picks && typeof picks === 'object' && !Array.isArray(picks) ? picks : {};
  db.prepare('INSERT OR REPLACE INTO game_rules (scope, payload) VALUES (?, ?)').run(
    'lord_picks',
    JSON.stringify(body),
  );
}

/* 抽卡概率（NPC 品质、主公品质、主公保底） */
export function loadDrawRates() {
  const row = db.prepare("SELECT payload FROM game_rules WHERE scope = 'draw_rates'").get();
  if (!row) return null;
  try {
    return JSON.parse(row.payload);
  } catch {
    return null;
  }
}

export function saveDrawRates(payload) {
  db.prepare('INSERT OR REPLACE INTO game_rules (scope, payload) VALUES (?, ?)').run(
    'draw_rates',
    JSON.stringify(payload && typeof payload === 'object' ? payload : {}),
  );
}

/** 机器人方案、权重和名单。没有保存过时返回 null，由调用方用默认值。 */
export function loadBotConfig() {
  const row = db.prepare("SELECT payload FROM game_rules WHERE scope = 'bot_config'").get();
  if (!row) return null;
  try {
    return JSON.parse(row.payload);
  } catch {
    return null;
  }
}

export function saveBotConfig(payload) {
  db.prepare('INSERT OR REPLACE INTO game_rules (scope, payload) VALUES (?, ?)').run(
    'bot_config',
    JSON.stringify(payload && typeof payload === 'object' ? payload : {}),
  );
}

/* 新用户进入游戏大厅时赠送的主公。id 为空表示还没配过。 */
export function loadStarterGeneralId() {
  const row = db.prepare("SELECT payload FROM game_rules WHERE scope = 'starter_general'").get();
  if (!row) return '';
  try {
    const parsed = JSON.parse(row.payload);
    return parsed && typeof parsed.id === 'string' ? parsed.id : '';
  } catch {
    return '';
  }
}

export function saveStarterGeneralId(id) {
  db.prepare('INSERT OR REPLACE INTO game_rules (scope, payload) VALUES (?, ?)').run(
    'starter_general',
    JSON.stringify({ id: String(id || '') }),
  );
}

/** 账号还没有主公时写入这一名并上阵。已经有主公则不动。 */
export function grantGeneralIfEmpty(uid, generalId) {
  const id = Number(uid);
  const general = String(generalId || '');
  if (!id || !general) return false;
  const row = db.prepare('SELECT COUNT(*) AS n FROM player_generals WHERE uid = ?').get(id);
  if (Number(row && row.n) > 0) return false;
  db.prepare('INSERT INTO player_generals (uid, general_id, active) VALUES (?, ?, 1)').run(id, general);
  return true;
}

/**
 * 把每个账号的已拥有主公换成只保留这一名，并上阵。
 * 同一标记只做一次，避免下次启动再清掉后来观星得到的主公。
 */
export function resetOwnedGeneralsToStarter(generalId, flag = 'owned_generals_keep_starter_v1') {
  const general = String(generalId || '');
  if (!general) return { applied: false, accounts: 0 };
  if (db.prepare('SELECT v FROM app_meta WHERE k = ?').get(flag)) return { applied: false, accounts: 0 };
  const uids = db.prepare('SELECT uid FROM users').all().map((row) => Number(row.uid)).filter((uid) => uid > 0);
  const insert = db.prepare('INSERT INTO player_generals (uid, general_id, active) VALUES (?, ?, 1)');
  let applied = false;
  tx(() => {
    if (db.prepare('SELECT v FROM app_meta WHERE k = ?').get(flag)) return;
    db.exec('DELETE FROM player_generals');
    for (const uid of uids) insert.run(uid, general);
    db.prepare('INSERT OR REPLACE INTO app_meta (k, v) VALUES (?, ?)').run(flag, String(Date.now()));
    applied = true;
  });
  return { applied, accounts: applied ? uids.length : 0 };
}

/* ------------------------------------------------------------------ */
/* 地图                                                                */
/* ------------------------------------------------------------------ */

export function loadMaps() {
  if (tableCount('maps') === 0) {
    const file = readJson(MAPS_JSON);
    if (file && Array.isArray(file.maps) && file.maps.length) {
      saveMaps(file.maps);
      console.log(`[存储] 已从 maps.json 导入 ${file.maps.length} 张地图`);
    }
    return null;
  }
  return db
    .prepare('SELECT id, name, width, height, grid, cities, terrain, decor, level_markers, wild_terrain, cell_attrs, background, background_mode, updated_at FROM maps ORDER BY pos, id')
    .all()
    .map((row) => ({
      id: row.id,
      name: row.name,
      width: Number(row.width),
      height: Number(row.height),
      grid: JSON.parse(row.grid),
      cities: parseCities(row.cities),
      terrain: parseTerrain(row.terrain),
      decor: parseDecor(row.decor),
      levelMarkers: parseLevelMarkers(row.level_markers),
      wildTerrain: String(row.wild_terrain || ''),
      cellAttrs: parseTerrain(row.cell_attrs),
      background: String(row.background || ''),
      backgroundMode: String(row.background_mode || ''),
      updatedAt: Number(row.updated_at) || 0,
    }));
}

function parseTerrain(raw) {
  try {
    const list = JSON.parse(raw || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function parseDecor(raw) {
  try {
    const list = JSON.parse(raw || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function parseLevelMarkers(raw) {
  try {
    const value = JSON.parse(raw || '{}');
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

function parseCities(raw) {
  try {
    const list = JSON.parse(raw || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function saveMaps(maps) {
  tx(() => {
    db.exec('DELETE FROM maps');
    const insert = db.prepare(`
      INSERT INTO maps (id, name, width, height, grid, cities, terrain, decor, level_markers, wild_terrain, cell_attrs, background, background_mode, updated_at, pos)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    maps.forEach((map, i) => {
      insert.run(
        String(map.id),
        String(map.name || ''),
        Number(map.width) || 0,
        Number(map.height) || 0,
        JSON.stringify(map.grid || []),
        JSON.stringify(map.cities || []),
        JSON.stringify(map.terrain || []),
        JSON.stringify(map.decor || []),
        JSON.stringify(map.levelMarkers || {}),
        String(map.wildTerrain || ''),
        JSON.stringify(map.cellAttrs || []),
        String(map.background || ''),
        String(map.backgroundMode || ''),
        Number(map.updatedAt) || Date.now(),
        i,
      );
    });
  });
}

/* ------------------------------------------------------------------ */
/* 建筑                                                                */
/* ------------------------------------------------------------------ */

export function loadBuildings() {
  if (tableCount('buildings') === 0) {
    const file = readJson(BUILDINGS_JSON);
    if (file && Array.isArray(file.buildings) && file.buildings.length) {
      saveBuildings(file.buildings);
      console.log(`[存储] 已从 buildings.json 导入 ${file.buildings.length} 座建筑`);
    }
    return null;
  }
  return db
    .prepare('SELECT payload FROM buildings ORDER BY pos, id')
    .all()
    .map((row) => {
      try {
        return JSON.parse(row.payload);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

export function saveBuildings(list) {
  tx(() => {
    db.exec('DELETE FROM buildings');
    const insert = db.prepare('INSERT INTO buildings (id, payload, pos) VALUES (?, ?, ?)');
    list.forEach((item, i) => {
      insert.run(String(item.id), JSON.stringify(item), i);
    });
  });
}

/* ------------------------------------------------------------------ */
/* 元宝订单                                                            */
/* ------------------------------------------------------------------ */

function rowToOrder(row) {
  if (!row) return null;
  return {
    id: row.id,
    uid: Number(row.uid) || 0,
    usernameKey: row.username_key || '',
    playerId: row.player_id || '',
    playerName: row.player_name || '',
    amount: Number(row.amount) || 0,
    status: row.status || 'pending',
    createdAt: Number(row.created_at) || 0,
    decidedAt: Number(row.decided_at) || 0,
    decidedBy: row.decided_by || '',
  };
}

/** 最近的元宝订单（新→旧），status 传 'pending' 只看待确认的 */
export function loadRechargeOrders(limit = 100, status = '') {
  const n = Math.min(500, Math.max(1, Number(limit) || 100));
  const rows = status
    ? db.prepare('SELECT * FROM recharge_orders WHERE status = ? ORDER BY created_at DESC LIMIT ?').all(status, n)
    : db.prepare('SELECT * FROM recharge_orders ORDER BY created_at DESC LIMIT ?').all(n);
  return rows.map(rowToOrder);
}

export function rechargeOrderStats() {
  const rows = db.prepare('SELECT status, COUNT(*) AS n FROM recharge_orders GROUP BY status').all();
  const stats = { pending: 0, approved: 0, rejected: 0, total: 0 };
  for (const row of rows) {
    const n = Number(row.n) || 0;
    stats.total += n;
    if (row.status in stats) stats[row.status] = n;
  }
  return stats;
}

export function createRechargeOrder(order) {
  db.prepare(
    `INSERT INTO recharge_orders (id, uid, username_key, player_id, player_name, amount, status, created_at, decided_at, decided_by)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, 0, '')`,
  ).run(
    String(order.id),
    Number(order.uid) || 0,
    String(order.usernameKey || ''),
    String(order.playerId || ''),
    String(order.playerName || ''),
    Math.max(1, Number(order.amount) || 1),
    Number(order.createdAt) || Date.now(),
  );
  return getRechargeOrder(order.id);
}

export function getRechargeOrder(id) {
  return rowToOrder(db.prepare('SELECT * FROM recharge_orders WHERE id = ?').get(String(id)));
}

/**
 * 确认/拒绝订单：只在 pending 状态可改，返回 { order, changed }
 * 并发/重复点击时 changed=false，调用方据此决定要不要发元宝
 */
export function decideRechargeOrder(id, status, decidedBy = '') {
  if (status !== 'approved' && status !== 'rejected') {
    return { order: getRechargeOrder(id), changed: false };
  }
  const before = getRechargeOrder(id);
  if (!before || before.status !== 'pending') return { order: before, changed: false };
  db.prepare('UPDATE recharge_orders SET status = ?, decided_at = ?, decided_by = ? WHERE id = ? AND status = ?').run(
    status,
    Date.now(),
    String(decidedBy || ''),
    String(id),
    'pending',
  );
  const after = getRechargeOrder(id);
  return { order: after, changed: !!(after && after.status === status) };
}

/* ------------------------------------------------------------------ */
/* 对局快照：房间在无人/全部退出时也要保留，重启后按快照继续挂机产出      */
/* ------------------------------------------------------------------ */

export function roundSnapshotKey(roomId = '') {
  return roomId ? `roundSnapshot:` + roomId : 'roundSnapshot';
}

export function loadRoundSnapshot(roomId = '') {
  try {
    const row = db.prepare('SELECT v FROM app_meta WHERE k = ?').get(roundSnapshotKey(roomId));
    if (!row || !row.v) return null;
    const parsed = JSON.parse(row.v);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (err) {
    console.warn(`[存储] 读取对局快照失败：${err.message}`);
    return null;
  }
}

export function saveRoundSnapshot(snapshot, roomId = '') {
  if (!snapshot || typeof snapshot !== 'object') return false;
  try {
    db.prepare('INSERT OR REPLACE INTO app_meta (k, v) VALUES (?, ?)').run(
      roundSnapshotKey(roomId),
      JSON.stringify(snapshot),
    );
    return true;
  } catch (err) {
    console.warn(`[存储] 写入对局快照失败：${err.message}`);
    return false;
  }
}

export function clearRoundSnapshot(roomId = '') {
  try {
    db.prepare('DELETE FROM app_meta WHERE k = ?').run(roundSnapshotKey(roomId));
  } catch (err) {
    console.warn(`[存储] 清理对局快照失败：${err.message}`);
  }
}

/* 存储概览：给启动日志/排查用 */
export function storageSummary() {
  return {
    file: DB_FILE,
    users: tableCount('users'),
    tokens: tableCount('tokens'),
    maps: tableCount('maps'),
    buildings: tableCount('buildings'),
    rules: tableCount('game_rules'),
    orders: tableCount('recharge_orders'),
    admins: tableCount('admins'),
  };
}

/* ------------------------------------------------------------------ */
/* 管理后台账号                                                        */
/* ------------------------------------------------------------------ */

const ADMIN_NAME = /^[\u4e00-\u9fa5A-Za-z0-9_-]{2,16}$/;
const ADMIN_KEYLEN = 32;
const ADMIN_SCRYPT = { N: 16384, r: 8, p: 1 };

function hashAdminPassword(password) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, ADMIN_KEYLEN, ADMIN_SCRYPT);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function adminPasswordMatches(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = Buffer.from(parts[1], 'hex');
  const expected = Buffer.from(parts[2], 'hex');
  if (salt.length !== 16 || expected.length !== ADMIN_KEYLEN) return false;
  const actual = scryptSync(String(password), salt, ADMIN_KEYLEN, ADMIN_SCRYPT);
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

export function normalizeAdminName(raw) {
  const name = String(raw || '').trim().toLowerCase();
  return ADMIN_NAME.test(name) ? name : '';
}

export function hashPassword(password) {
  return hashAdminPassword(password);
}

export function passwordMatches(password, stored) {
  return adminPasswordMatches(password, stored);
}

export function normalizeAdminPassword(raw) {
  const password = String(raw ?? '');
  if (password.length < 4 || password.length > 64) return '';
  return password;
}

{
  const columns = db.prepare('PRAGMA table_info(admins)').all().map((column) => column.name);
  if (!columns.includes('allow_ip')) {
    db.exec(`ALTER TABLE admins ADD COLUMN allow_ip TEXT NOT NULL DEFAULT ''`);
    console.log('[存储] admins 表已补 allow_ip 列');
  }
}

function ensureDefaultAdmin() {
  const count = tableCount('admins');
  if (count > 0) return;
  db.prepare('INSERT INTO admins (username, password_hash, created_at) VALUES (?, ?, ?)').run(
    'admin',
    hashAdminPassword('admin'),
    Date.now(),
  );
  console.log('[存储] 已创建默认管理账号 admin');
}

ensureDefaultAdmin();

export function listAdmins() {
  return db
    .prepare('SELECT username, created_at, allow_ip FROM admins ORDER BY created_at ASC, username ASC')
    .all()
    .map((row) => ({
      username: row.username,
      createdAt: Number(row.created_at) || 0,
      allowIp: row.username === 'admin' ? String(row.allow_ip || '') : '',
    }));
}

export function adminAllowIp() {
  const row = db.prepare(`SELECT allow_ip FROM admins WHERE username = 'admin'`).get();
  return row ? String(row.allow_ip || '') : '';
}

export function bindAdminAllowIp(ip) {
  const clean = String(ip || '').trim();
  if (!clean) return '';
  db.prepare(`UPDATE admins SET allow_ip = ? WHERE username = 'admin'`).run(clean);
  return clean;
}

export function verifyAdminLogin(username, password) {
  const name = normalizeAdminName(username);
  const pass = String(password ?? '');
  if (!name || !pass) return null;
  const row = db.prepare('SELECT username, password_hash FROM admins WHERE username = ?').get(name);
  if (!row || !adminPasswordMatches(pass, row.password_hash)) return null;
  return { username: row.username };
}

export function createAdmin(username, password) {
  const name = normalizeAdminName(username);
  if (!name) return { ok: false, status: 400, error: '账号需要 2–16 位中文、字母、数字、下划线或短横线' };
  const pass = normalizeAdminPassword(password);
  if (!pass) return { ok: false, status: 400, error: '密码需要 4–64 位' };
  const exists = db.prepare('SELECT username FROM admins WHERE username = ?').get(name);
  if (exists) return { ok: false, status: 409, error: '这个管理员账号已经存在' };
  db.prepare('INSERT INTO admins (username, password_hash, created_at) VALUES (?, ?, ?)').run(
    name,
    hashAdminPassword(pass),
    Date.now(),
  );
  return { ok: true, username: name };
}

export function changeAdminPassword(username, oldPassword, newPassword) {
  const name = normalizeAdminName(username);
  const next = normalizeAdminPassword(newPassword);
  if (!name) return { ok: false, status: 400, error: '账号无效' };
  if (!next) return { ok: false, status: 400, error: '新密码需要 4–64 位' };
  const row = db.prepare('SELECT username, password_hash FROM admins WHERE username = ?').get(name);
  if (!row || !adminPasswordMatches(String(oldPassword ?? ''), row.password_hash)) {
    return { ok: false, status: 400, error: '当前密码不正确' };
  }
  if (adminPasswordMatches(next, row.password_hash)) {
    return { ok: false, status: 400, error: '新密码不能和当前密码相同' };
  }
  db.prepare('UPDATE admins SET password_hash = ? WHERE username = ?').run(hashAdminPassword(next), name);
  db.prepare('DELETE FROM admin_sessions WHERE username = ?').run(name);
  return { ok: true };
}

export function deleteAdmin(username) {
  const name = normalizeAdminName(username);
  if (!name) return { ok: false, status: 400, error: '账号无效' };
  const row = db.prepare('SELECT username FROM admins WHERE username = ?').get(name);
  if (!row) return { ok: false, status: 404, error: '这个管理员不存在' };
  if (tableCount('admins') <= 1) return { ok: false, status: 400, error: '至少保留一个管理员' };
  db.prepare('DELETE FROM admins WHERE username = ?').run(name);
  db.prepare('DELETE FROM admin_sessions WHERE username = ?').run(name);
  return { ok: true };
}

export function createAdminSession(username) {
  const name = normalizeAdminName(username);
  if (!name) return '';
  const token = randomBytes(24).toString('hex');
  db.prepare('INSERT INTO admin_sessions (token, username, created_at) VALUES (?, ?, ?)').run(
    token,
    name,
    Date.now(),
  );
  return token;
}

export function adminFromSession(token) {
  const key = String(token || '').trim();
  if (!key) return null;
  const row = db
    .prepare(
      `SELECT s.username AS username
       FROM admin_sessions s
       JOIN admins a ON a.username = s.username
       WHERE s.token = ?`,
    )
    .get(key);
  return row ? { username: row.username } : null;
}

export function revokeAdminSession(token) {
  const key = String(token || '').trim();
  if (!key) return;
  db.prepare('DELETE FROM admin_sessions WHERE token = ?').run(key);
}

/** 同一局只记一次。points 以百分之一分为单位，100 分记为 10000。 */
export function grantLeaderboardPoints(awardKey, rows) {
  const key = String(awardKey || '').trim();
  if (!key || !Array.isArray(rows) || !rows.length) return false;
  if (db.prepare('SELECT 1 AS ok FROM leaderboard_awards WHERE award_key = ?').get(key)) return false;
  const insertAward = db.prepare('INSERT INTO leaderboard_awards (award_key, at) VALUES (?, ?)');
  const upsert = db.prepare(`
    INSERT INTO leaderboard (uid, points, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(uid) DO UPDATE SET
      points = points + excluded.points,
      updated_at = excluded.updated_at
  `);
  db.exec('BEGIN');
  try {
    insertAward.run(key, Date.now());
    const at = Date.now();
    for (const row of rows) {
      const uid = Number(row && row.uid);
      const points = Math.max(0, Math.round(Number(row && row.points) || 0));
      if (!uid || points <= 0) continue;
      upsert.run(uid, points, at);
    }
    db.exec('COMMIT');
    return true;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function listLeaderboard() {
  return db.prepare(`
    SELECT l.uid AS uid, l.points AS points, u.name AS name, u.avatar AS avatar
    FROM leaderboard l
    LEFT JOIN users u ON u.uid = l.uid
    WHERE l.points > 0
    ORDER BY l.points DESC, l.updated_at ASC
  `).all();
}

export function getLeaderboardPoints(uid) {
  const row = db.prepare('SELECT points FROM leaderboard WHERE uid = ?').get(Number(uid));
  return row ? Number(row.points) || 0 : 0;
}

function rankFromRow(row) {
  if (!row) return null;
  return {
    tier: Number(row.tier) || 0,
    stars: Number(row.stars) || 0,
    progress: Number(row.progress) || 0,
    unlocked: Number(row.unlocked) || 0,
    titleId: row.title_id || '',
    titleText: row.title_text || '',
  };
}

export function getPlayerRank(uid) {
  const row = db.prepare(`
    SELECT tier, stars, progress, unlocked, title_id, title_text
    FROM player_ranks WHERE uid = ?
  `).get(Number(uid));
  return rankFromRow(row);
}

export function userExists(uid) {
  return !!db.prepare('SELECT 1 AS ok FROM users WHERE uid = ?').get(Number(uid));
}

export function settleMatchStanding(awardKey, pointRows, rankRows, rewardRows = []) {
  const key = String(awardKey || '').trim();
  if (!key) return false;
  if (db.prepare('SELECT 1 AS ok FROM leaderboard_awards WHERE award_key = ?').get(key)) return false;
  const insertAward = db.prepare('INSERT INTO leaderboard_awards (award_key, at) VALUES (?, ?)');
  const upsertPoints = db.prepare(`
    INSERT INTO leaderboard (uid, points, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(uid) DO UPDATE SET
      points = points + excluded.points,
      updated_at = excluded.updated_at
  `);
  const upsertRank = db.prepare(`
    INSERT INTO player_ranks (uid, tier, stars, progress, unlocked, title_id, title_text)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(uid) DO UPDATE SET
      tier = excluded.tier,
      stars = excluded.stars,
      progress = excluded.progress,
      unlocked = excluded.unlocked,
      title_id = excluded.title_id,
      title_text = excluded.title_text
  `);
  const readReward = db.prepare('SELECT tier_peak, star_peaks FROM player_rank_rewards WHERE uid = ?');
  const upsertReward = db.prepare(`
    INSERT INTO player_rank_rewards (uid, tier_peak, star_peaks, claimed, tickets)
    VALUES (?, ?, ?, '[]', 0)
    ON CONFLICT(uid) DO UPDATE SET
      tier_peak = MAX(player_rank_rewards.tier_peak, excluded.tier_peak),
      star_peaks = excluded.star_peaks
  `);
  db.exec('BEGIN');
  try {
    const at = Date.now();
    insertAward.run(key, at);
    for (const row of pointRows || []) {
      const uid = Number(row && row.uid);
      const scored = Math.round(Number(row && row.points) || 0);
      if (!uid || scored <= 0) continue;
      upsertPoints.run(uid, scored, at);
    }
    for (const row of rankRows || []) {
      const uid = Number(row && row.uid);
      if (!uid) continue;
      upsertRank.run(
        uid,
        Number(row.tier) || 0,
        Number(row.stars) || 0,
        Number(row.progress) || 0,
        Number(row.unlocked) || 0,
        row.titleId || '',
        row.titleText || '',
      );
    }
    for (const row of rewardRows || []) {
      const uid = Number(row && row.uid);
      if (!uid) continue;
      const previous = readReward.get(uid);
      const merged = mergeStarPeaks(previous && previous.star_peaks, row.starPeaks);
      const tierPeak = Math.max(Number(previous && previous.tier_peak) || 0, Number(row.tierPeak) || 0);
      upsertReward.run(uid, tierPeak, JSON.stringify(merged));
    }
    db.exec('COMMIT');
    return true;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function starPeakList(value) {
  const peaks = [0, 0, 0, 0, 0, 0, 0, 0];
  const source = Array.isArray(value) ? value : [];
  for (let i = 0; i < peaks.length; i += 1) peaks[i] = Math.max(0, Math.round(Number(source[i]) || 0));
  return peaks;
}

function mergeStarPeaks(stored, incoming) {
  let previous = [];
  try {
    previous = JSON.parse(stored || '[]');
  } catch {
    previous = [];
  }
  const oldPeaks = starPeakList(previous);
  const nextPeaks = starPeakList(incoming);
  return oldPeaks.map((value, index) => Math.max(value, nextPeaks[index]));
}

function rewardFromRow(row) {
  if (!row) return null;
  let claimed = [];
  try {
    const parsed = JSON.parse(row.claimed || '[]');
    claimed = Array.isArray(parsed) ? parsed.map((item) => String(item)) : [];
  } catch {
    claimed = [];
  }
  return {
    tierPeak: Number(row.tier_peak) || 0,
    starPeaks: mergeStarPeaks(row.star_peaks, []),
    claimed,
    tickets: Math.max(0, Number(row.tickets) || 0),
  };
}

export function getRewardRecord(uid) {
  return rewardFromRow(db.prepare(`
    SELECT tier_peak, star_peaks, claimed, tickets FROM player_rank_rewards WHERE uid = ?
  `).get(Number(uid)));
}

export function saveRewardRecord(uid, record) {
  const current = record || {};
  db.prepare(`
    INSERT INTO player_rank_rewards (uid, tier_peak, star_peaks, claimed, tickets)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(uid) DO UPDATE SET
      tier_peak = excluded.tier_peak,
      star_peaks = excluded.star_peaks,
      claimed = excluded.claimed,
      tickets = excluded.tickets
  `).run(
    Number(uid),
    Math.max(0, Number(current.tierPeak) || 0),
    JSON.stringify(starPeakList(current.starPeaks)),
    JSON.stringify(Array.isArray(current.claimed) ? current.claimed : []),
    Math.max(0, Math.round(Number(current.tickets) || 0)),
  );
}

export function claimRewardTickets(uid, conditionId, tickets) {
  const id = Number(uid);
  const condition = String(conditionId || '');
  const amount = Math.max(0, Math.round(Number(tickets) || 0));
  db.exec('BEGIN');
  try {
    const row = db.prepare('SELECT claimed, tickets FROM player_rank_rewards WHERE uid = ?').get(id);
    if (!row) {
      db.exec('ROLLBACK');
      return null;
    }
    let claimed = [];
    try {
      const parsed = JSON.parse(row.claimed || '[]');
      claimed = Array.isArray(parsed) ? parsed.map((item) => String(item)) : [];
    } catch {
      claimed = [];
    }
    if (claimed.includes(condition)) {
      db.exec('ROLLBACK');
      return null;
    }
    claimed.push(condition);
    const balance = Math.max(0, Number(row.tickets) || 0) + amount;
    db.prepare('UPDATE player_rank_rewards SET claimed = ?, tickets = ? WHERE uid = ?').run(
      JSON.stringify(claimed), balance, id,
    );
    db.exec('COMMIT');
    return balance;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function queuePlayerCount(value) {
  const count = Math.round(Number(value));
  if (!Number.isFinite(count)) return 12;
  return Math.min(12, Math.max(1, count));
}

export function playerRoomCount(value) {
  const count = Math.round(Number(value));
  if (!Number.isFinite(count)) return 6;
  return Math.min(12, Math.max(1, count));
}

export function getMatchSettings() {
  const row = db.prepare(`
    SELECT match_draft_id, ranked_draft_id, match_rule_id, ranked_rule_id, tutorial_rule_id,
           match_map_id, ranked_map_id, tutorial_map_id, player_room_rule_id, player_room_map_id,
           player_room_player_count, rewards, match_lord_seconds, ranked_lord_seconds,
           match_player_count, ranked_player_count, rank_ladder
    FROM match_settings WHERE id = 1
  `).get();
  let rewards = {};
  let storedLadder = [];
  try {
    rewards = JSON.parse((row && row.rewards) || '{}') || {};
  } catch {
    rewards = {};
  }
  try {
    storedLadder = JSON.parse((row && row.rank_ladder) || '[]');
  } catch {
    storedLadder = [];
  }
  const rankRules = normalizeRankSettingSchemes(storedLadder, queuePlayerCount(row && row.ranked_player_count));
  const rankLadder = rankRules.tiers;
  return {
    matchDraftId: row ? String(row.match_draft_id || '') : '',
    rankedDraftId: row ? String(row.ranked_draft_id || '') : '',
    matchRuleId: row ? String(row.match_rule_id || '') : '',
    rankedRuleId: row ? String(row.ranked_rule_id || '') : '',
    tutorialRuleId: row ? String(row.tutorial_rule_id || '') : '',
    matchMapId: row ? String(row.match_map_id || '') : '',
    rankedMapId: row ? String(row.ranked_map_id || '') : '',
    tutorialMapId: row ? String(row.tutorial_map_id || '') : '',
    playerRoomRuleId: row ? String(row.player_room_rule_id || '') : '',
    playerRoomMapId: row ? String(row.player_room_map_id || '') : '',
    playerRoomPlayerCount: playerRoomCount(row && row.player_room_player_count),
    matchLordSeconds: lordSelectSeconds(row && row.match_lord_seconds),
    rankedLordSeconds: lordSelectSeconds(row && row.ranked_lord_seconds),
    matchPlayerCount: queuePlayerCount(row && row.match_player_count),
    rankedPlayerCount: rankRules.playerCount,
    rankLadder,
    rankRules,
    rewards,
  };
}

function lordSelectSeconds(value) {
  const seconds = Math.round(Number(value));
  if (!Number.isFinite(seconds)) return 30;
  return Math.min(180, Math.max(5, seconds));
}

export function saveMatchSettings(settings) {
  const current = settings || {};
  const previous = getMatchSettings();
  const rankPack = normalizeRankSettingSchemes(
    current.rankRules != null
      ? current.rankRules
      : (current.rankLadder != null ? current.rankLadder : previous.rankRules),
    current.rankedPlayerCount != null ? current.rankedPlayerCount : previous.rankedPlayerCount,
  );
  db.prepare(`
    INSERT INTO match_settings (
      id, match_draft_id, ranked_draft_id, match_rule_id, ranked_rule_id, tutorial_rule_id,
      match_map_id, ranked_map_id, tutorial_map_id, player_room_rule_id, player_room_map_id,
      player_room_player_count, rewards, match_lord_seconds, ranked_lord_seconds,
      match_player_count, ranked_player_count, rank_ladder
    )
    VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      match_draft_id = excluded.match_draft_id,
      ranked_draft_id = excluded.ranked_draft_id,
      match_rule_id = excluded.match_rule_id,
      ranked_rule_id = excluded.ranked_rule_id,
      tutorial_rule_id = excluded.tutorial_rule_id,
      match_map_id = excluded.match_map_id,
      ranked_map_id = excluded.ranked_map_id,
      tutorial_map_id = excluded.tutorial_map_id,
      player_room_rule_id = excluded.player_room_rule_id,
      player_room_map_id = excluded.player_room_map_id,
      player_room_player_count = excluded.player_room_player_count,
      rewards = excluded.rewards,
      match_lord_seconds = excluded.match_lord_seconds,
      ranked_lord_seconds = excluded.ranked_lord_seconds,
      match_player_count = excluded.match_player_count,
      ranked_player_count = excluded.ranked_player_count,
      rank_ladder = excluded.rank_ladder
  `).run(
    String(current.matchDraftId != null ? current.matchDraftId : previous.matchDraftId),
    String(current.rankedDraftId != null ? current.rankedDraftId : previous.rankedDraftId),
    String(current.matchRuleId != null ? current.matchRuleId : previous.matchRuleId),
    String(current.rankedRuleId != null ? current.rankedRuleId : previous.rankedRuleId),
    String(current.tutorialRuleId != null ? current.tutorialRuleId : previous.tutorialRuleId),
    String(current.matchMapId != null ? current.matchMapId : previous.matchMapId),
    String(current.rankedMapId != null ? current.rankedMapId : previous.rankedMapId),
    String(current.tutorialMapId != null ? current.tutorialMapId : previous.tutorialMapId),
    String(current.playerRoomRuleId != null ? current.playerRoomRuleId : previous.playerRoomRuleId),
    String(current.playerRoomMapId != null ? current.playerRoomMapId : previous.playerRoomMapId),
    playerRoomCount(current.playerRoomPlayerCount != null ? current.playerRoomPlayerCount : previous.playerRoomPlayerCount),
    JSON.stringify(current.rewards != null ? current.rewards : (previous.rewards || {})),
    lordSelectSeconds(current.matchLordSeconds != null ? current.matchLordSeconds : previous.matchLordSeconds),
    lordSelectSeconds(current.rankedLordSeconds != null ? current.rankedLordSeconds : previous.rankedLordSeconds),
    queuePlayerCount(current.matchPlayerCount != null ? current.matchPlayerCount : previous.matchPlayerCount),
    rankPack.playerCount,
    JSON.stringify(rankPack),
  );
}

function migrateQueueMapsFromRules() {
  const settings = getMatchSettings();
  if (settings.matchMapId && settings.rankedMapId && settings.tutorialMapId) return;
  const rules = loadRuleSets();
  const mapOf = (ruleId) => {
    const rule = rules.find((item) => String(item.id) === String(ruleId || ''));
    return rule && rule.mapId ? String(rule.mapId) : '';
  };
  const next = {
    ...settings,
    matchMapId: settings.matchMapId || mapOf(settings.matchRuleId),
    rankedMapId: settings.rankedMapId || mapOf(settings.rankedRuleId),
    tutorialMapId: settings.tutorialMapId || mapOf(settings.tutorialRuleId),
  };
  if (
    next.matchMapId === settings.matchMapId
    && next.rankedMapId === settings.rankedMapId
    && next.tutorialMapId === settings.tutorialMapId
  ) return;
  saveMatchSettings(next);
  console.log('[存储] 已把规则里原来的地图填到匹配、排位、教学地图');
}

migrateQueueMapsFromRules();

export function savePlayerTitle(uid, titleId, titleText) {
  db.prepare(`
    UPDATE player_ranks SET title_id = ?, title_text = ? WHERE uid = ?
  `).run(titleId || '', titleText || '', Number(uid));
}

export function listRankBoard() {
  return db.prepare(`
    SELECT r.uid AS uid, r.tier AS tier, r.stars AS stars, r.progress AS progress,
           r.unlocked AS unlocked, r.title_id AS title_id, r.title_text AS title_text,
           u.name AS name, u.avatar AS avatar
    FROM player_ranks r
    LEFT JOIN users u ON u.uid = r.uid
    ORDER BY r.tier DESC, r.stars DESC, r.progress DESC, r.uid ASC
  `).all().map((row) => ({
    uid: Number(row.uid),
    name: row.name || '',
    avatar: row.avatar || '',
    ...rankFromRow(row),
  }));
}

export function loadGeneralRecord(uid) {
  const id = Number(uid);
  const pityRow = db.prepare('SELECT pity, pity_star4 FROM player_general_pity WHERE uid = ?').get(id);
  const owned = db.prepare('SELECT general_id, active FROM player_generals WHERE uid = ? ORDER BY general_id').all(id);
  const tokens = db.prepare('SELECT general_id, count FROM player_tokens WHERE uid = ? AND count > 0 ORDER BY general_id').all(id);
  return {
    pity: Math.max(0, Number(pityRow && pityRow.pity) || 0),
    pityStar4: Math.max(0, Number(pityRow && pityRow.pity_star4) || 0),
    owned: owned.map((row) => ({ id: row.general_id, active: Number(row.active) === 1 })),
    tokens: tokens.map((row) => ({ id: row.general_id, count: Math.max(0, Number(row.count) || 0) })),
  };
}

export function saveGeneralDraw(uid, { pity, pityStar4, newIds, tokenAdds, activeId }) {
  const id = Number(uid);
  const upsertPity = db.prepare(`
    INSERT INTO player_general_pity (uid, pity, pity_star4) VALUES (?, ?, ?)
    ON CONFLICT(uid) DO UPDATE SET pity = excluded.pity, pity_star4 = excluded.pity_star4
  `);
  const insertGeneral = db.prepare('INSERT OR IGNORE INTO player_generals (uid, general_id, active) VALUES (?, ?, 0)');
  const addToken = db.prepare(`
    INSERT INTO player_tokens (uid, general_id, count) VALUES (?, ?, ?)
    ON CONFLICT(uid, general_id) DO UPDATE SET count = count + excluded.count
  `);
  const clearActive = db.prepare('UPDATE player_generals SET active = 0 WHERE uid = ?');
  const markActive = db.prepare('UPDATE player_generals SET active = 1 WHERE uid = ? AND general_id = ?');
  tx(() => {
    upsertPity.run(id, Math.max(0, Number(pity) || 0), Math.max(0, Number(pityStar4) || 0));
    for (const generalId of newIds || []) insertGeneral.run(id, generalId);
    for (const row of tokenAdds || []) addToken.run(id, row.id, Math.max(1, Number(row.count) || 1));
    if (activeId) {
      clearActive.run(id);
      markActive.run(id, activeId);
    }
  });
}

export function setActiveGeneral(uid, generalId) {
  const id = Number(uid);
  const owned = db.prepare('SELECT 1 AS ok FROM player_generals WHERE uid = ? AND general_id = ?').get(id, generalId);
  if (!owned) return false;
  tx(() => {
    db.prepare('UPDATE player_generals SET active = 0 WHERE uid = ?').run(id);
    db.prepare('UPDATE player_generals SET active = 1 WHERE uid = ? AND general_id = ?').run(id, generalId);
  });
  return true;
}

export function grantGeneralReward(uid, generalId, amount) {
  const id = Number(uid);
  const general = String(generalId || '');
  const count = Math.max(1, Math.round(Number(amount) || 1));
  if (!id || !general) return false;
  const owned = db.prepare('SELECT 1 AS ok FROM player_generals WHERE uid = ? AND general_id = ?').get(id, general);
  const insertGeneral = db.prepare('INSERT OR IGNORE INTO player_generals (uid, general_id, active) VALUES (?, ?, 0)');
  const addToken = db.prepare(`
    INSERT INTO player_tokens (uid, general_id, count) VALUES (?, ?, ?)
    ON CONFLICT(uid, general_id) DO UPDATE SET count = count + excluded.count
  `);
  tx(() => {
    if (!owned) {
      insertGeneral.run(id, general);
      if (count > 1) addToken.run(id, general, count - 1);
    } else {
      addToken.run(id, general, count);
    }
  });
  return true;
}

/** 删掉这个账号在库里的主公、信物、段位、好友和外观。账号行本身由调用方从账号表去掉。 */
export function deletePlayerRecords(uid) {
  const id = Number(uid);
  if (!id) return false;
  tx(() => {
    const byUid = [
      'player_generals',
      'player_tokens',
      'player_general_pity',
      'player_cosmetics',
      'player_city_icons',
      'player_troop_icons',
      'player_avatar_frames',
      'player_rank_rewards',
      'player_ranks',
      'leaderboard',
    ];
    for (const table of byUid) db.prepare(`DELETE FROM ${table} WHERE uid = ?`).run(id);
    db.prepare('DELETE FROM friendships WHERE uid_lo = ? OR uid_hi = ?').run(id, id);
    db.prepare('DELETE FROM friend_requests WHERE from_uid = ? OR to_uid = ?').run(id, id);
  });
  return true;
}
export function grantOwnedGeneral(uid, generalId) {
  const id = Number(uid);
  const general = String(generalId || '');
  if (!id || !general) return false;
  const existing = db.prepare('SELECT 1 AS ok FROM player_generals WHERE uid = ? AND general_id = ?').get(id, general);
  if (existing) return false;
  const any = db.prepare('SELECT COUNT(*) AS n FROM player_generals WHERE uid = ?').get(id);
  const active = Number(any && any.n) > 0 ? 0 : 1;
  db.prepare('INSERT INTO player_generals (uid, general_id, active) VALUES (?, ?, ?)').run(id, general, active);
  return true;
}

/** 一次解锁多名主公。已拥有的跳过。账号还没有主公时，第一名直接上阵。返回新解锁的人数。 */
export function grantOwnedGenerals(uid, generalIds) {
  const id = Number(uid);
  if (!id) return 0;
  const ids = [];
  const seen = new Set();
  for (const raw of generalIds || []) {
    const general = String(raw || '');
    if (!general || seen.has(general)) continue;
    seen.add(general);
    ids.push(general);
  }
  if (!ids.length) return 0;
  let added = 0;
  const existing = db.prepare('SELECT 1 AS ok FROM player_generals WHERE uid = ? AND general_id = ?');
  const count = db.prepare('SELECT COUNT(*) AS n FROM player_generals WHERE uid = ?');
  const insert = db.prepare('INSERT INTO player_generals (uid, general_id, active) VALUES (?, ?, ?)');
  tx(() => {
    let hasAny = Number((count.get(id) || {}).n) > 0;
    for (const general of ids) {
      if (existing.get(id, general)) continue;
      insert.run(id, general, hasAny ? 0 : 1);
      hasAny = true;
      added += 1;
    }
  });
  return added;
}

/** 后台收回主公。信物不动。收回的是上阵主公时，改由另一名已拥有主公上阵。 */
export function revokeOwnedGeneral(uid, generalId) {
  const id = Number(uid);
  const general = String(generalId || '');
  if (!id || !general) return false;
  const row = db.prepare('SELECT active FROM player_generals WHERE uid = ? AND general_id = ?').get(id, general);
  if (!row) return false;
  tx(() => {
    db.prepare('DELETE FROM player_generals WHERE uid = ? AND general_id = ?').run(id, general);
    if (Number(row.active) === 1) {
      const next = db.prepare('SELECT general_id FROM player_generals WHERE uid = ? ORDER BY general_id LIMIT 1').get(id);
      if (next) db.prepare('UPDATE player_generals SET active = 1 WHERE uid = ? AND general_id = ?').run(id, next.general_id);
    }
  });
  return true;
}

/** 把某位主公的信物改成指定数量。0 表示删掉这条信物。 */
export function setOwnedTokenCount(uid, generalId, count) {
  const id = Number(uid);
  const general = String(generalId || '');
  const next = Math.max(0, Math.round(Number(count) || 0));
  if (!id || !general) return false;
  if (next <= 0) {
    db.prepare('DELETE FROM player_tokens WHERE uid = ? AND general_id = ?').run(id, general);
    return true;
  }
  db.prepare(`
    INSERT INTO player_tokens (uid, general_id, count) VALUES (?, ?, ?)
    ON CONFLICT(uid, general_id) DO UPDATE SET count = excluded.count
  `).run(id, general, next);
  return true;
}

export function grantGeneralTokens(uid, generalId, amount) {
  const id = Number(uid);
  const general = String(generalId || '');
  const count = Math.max(1, Math.round(Number(amount) || 1));
  if (!id || !general) return false;
  db.prepare(`
    INSERT INTO player_tokens (uid, general_id, count) VALUES (?, ?, ?)
    ON CONFLICT(uid, general_id) DO UPDATE SET count = count + excluded.count
  `).run(id, general, count);
  return true;
}

export function listCosmetics(uid, kind) {
  return db.prepare(`
    SELECT item_key AS code, name, count FROM player_cosmetics
    WHERE uid = ? AND kind = ?
    ORDER BY item_key
  `).all(Number(uid), String(kind || ''));
}

export function hasCosmetic(uid, kind, itemKey) {
  return !!db.prepare(`
    SELECT 1 AS ok FROM player_cosmetics WHERE uid = ? AND kind = ? AND item_key = ?
  `).get(Number(uid), String(kind || ''), String(itemKey || ''));
}

export function equippedCityIcon(uid) {
  const row = db.prepare('SELECT code FROM player_city_icons WHERE uid = ?').get(Number(uid));
  return row && row.code ? String(row.code) : '';
}

export function setEquippedCityIcon(uid, code) {
  const id = Number(uid);
  const next = String(code || '');
  if (!id) return '';
  if (!next) {
    db.prepare('DELETE FROM player_city_icons WHERE uid = ?').run(id);
    return '';
  }
  db.prepare(`
    INSERT INTO player_city_icons (uid, code) VALUES (?, ?)
    ON CONFLICT(uid) DO UPDATE SET code = excluded.code
  `).run(id, next);
  return next;
}

export function equippedAvatarFrame(uid) {
  const row = db.prepare('SELECT code FROM player_avatar_frames WHERE uid = ?').get(Number(uid));
  return row && row.code ? String(row.code) : '';
}

export function setEquippedAvatarFrame(uid, code) {
  const id = Number(uid);
  const next = String(code || '');
  if (!id) return '';
  if (!next) {
    db.prepare('DELETE FROM player_avatar_frames WHERE uid = ?').run(id);
    return '';
  }
  db.prepare(`
    INSERT INTO player_avatar_frames (uid, code) VALUES (?, ?)
    ON CONFLICT(uid) DO UPDATE SET code = excluded.code
  `).run(id, next);
  return next;
}

export function equippedTroopIcon(uid) {
  const row = db.prepare('SELECT code FROM player_troop_icons WHERE uid = ?').get(Number(uid));
  return row && row.code ? String(row.code) : '';
}

export function setEquippedTroopIcon(uid, code) {
  const id = Number(uid);
  const next = String(code || '');
  if (!id) return '';
  if (!next) {
    db.prepare('DELETE FROM player_troop_icons WHERE uid = ?').run(id);
    return '';
  }
  db.prepare(`
    INSERT INTO player_troop_icons (uid, code) VALUES (?, ?)
    ON CONFLICT(uid) DO UPDATE SET code = excluded.code
  `).run(id, next);
  return next;
}

export function grantCosmetic(uid, kind, itemKey, name, amount) {
  const id = Number(uid);
  const key = String(itemKey || '').slice(0, 40);
  const sort = String(kind || '');
  const count = Math.max(1, Math.round(Number(amount) || 1));
  if (!id || !key || !sort) return false;
  db.prepare(`
    INSERT INTO player_cosmetics (uid, kind, item_key, name, count) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(uid, kind, item_key) DO UPDATE SET
      count = count + excluded.count,
      name = excluded.name
  `).run(id, sort, key, String(name || '').slice(0, 24), count);
  return true;
}

function friendPair(uidA, uidB) {
  const a = Number(uidA);
  const b = Number(uidB);
  return a < b ? [a, b] : [b, a];
}

export function listFriendUids(uid) {
  const id = Number(uid);
  const rows = db.prepare(`
    SELECT uid_lo, uid_hi FROM friendships WHERE uid_lo = ? OR uid_hi = ?
  `).all(id, id);
  return rows.map((row) => (row.uid_lo === id ? row.uid_hi : row.uid_lo));
}

export function areFriends(uidA, uidB) {
  const [lo, hi] = friendPair(uidA, uidB);
  if (lo === hi) return false;
  return !!db.prepare('SELECT 1 AS ok FROM friendships WHERE uid_lo = ? AND uid_hi = ?').get(lo, hi);
}

export function addFriendship(uidA, uidB) {
  const [lo, hi] = friendPair(uidA, uidB);
  if (!lo || !hi || lo === hi) return false;
  db.prepare('INSERT OR IGNORE INTO friendships (uid_lo, uid_hi, created_at) VALUES (?, ?, ?)').run(lo, hi, Date.now());
  return true;
}

export function removeFriendship(uidA, uidB) {
  const [lo, hi] = friendPair(uidA, uidB);
  const result = db.prepare('DELETE FROM friendships WHERE uid_lo = ? AND uid_hi = ?').run(lo, hi);
  return result.changes > 0;
}

export function listIncomingFriendRequests(uid) {
  return db.prepare('SELECT from_uid AS fromUid, created_at AS createdAt FROM friend_requests WHERE to_uid = ? ORDER BY created_at').all(Number(uid));
}

export function listOutgoingFriendRequests(uid) {
  return db.prepare('SELECT to_uid AS toUid FROM friend_requests WHERE from_uid = ?').all(Number(uid));
}

export function findFriendRequest(fromUid, toUid) {
  return db.prepare('SELECT from_uid AS fromUid, to_uid AS toUid FROM friend_requests WHERE from_uid = ? AND to_uid = ?').get(Number(fromUid), Number(toUid)) || null;
}

export function addFriendRequest(fromUid, toUid) {
  db.prepare('INSERT OR IGNORE INTO friend_requests (from_uid, to_uid, created_at) VALUES (?, ?, ?)').run(Number(fromUid), Number(toUid), Date.now());
}

export function removeFriendRequest(fromUid, toUid) {
  db.prepare('DELETE FROM friend_requests WHERE from_uid = ? AND to_uid = ?').run(Number(fromUid), Number(toUid));
}
