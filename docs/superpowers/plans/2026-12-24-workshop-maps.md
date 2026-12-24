# 创意工坊与自建房地图 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 玩家从设置进入创意工坊画图、保存、发布和收藏；自建房创建时可选官方地图、自己的稿或收藏副本；规则不再绑定地图。

**Architecture:** 纯规则放在 `server/workshopMaps.js`。SQLite 只在 `server/db/index.js` 读写工坊三张表和匹配/排位/教学地图编号。`server/features/workshop.js` 提供登录后的 HTTP。房间模块开房时用 `roomCreationConfig(ruleId, map)` 打快照。客户端抽出共用画图模块，工坊页和后台地图创建页共用；工坊不能改素材、不能上传背景。

**Tech Stack:** Node.js ES modules、`node:test`、现有 SQLite、现有大厅页和后台六边形地图编辑。

## Global Constraints

- 规格是 `docs/superpowers/specs/2026-12-24-workshop-maps-design.md`。
- 匹配和排位不让玩家选地图。进房后的房间设置不能换地图。
- 玩家不能更换或删除全局素材，不能上传地图背景。工坊地图的 `background` 固定为 `''`，`backgroundMode` 固定为 `''`。
- 不做审核、评分、评论、搜索和把收藏复制成自己的稿。
- 每人最多 20 张工坊稿。地图名称最长 24 字。尺寸范围沿用 `MIN_MAP_SIDE`/`MAX_MAP_SIDE`（1–400）。
- 每次发布版本号加 1，不覆盖旧版。公共仓库每张稿只显示最新已发布版本。
- 收藏是当时那一版的整图副本。下架或删除稿后，仓库不显示，已有收藏仍能开房。
- 选自己的稿开房时，用当前已保存的稿，不用仓库里的发布版。
- 游戏规则不再保存地图。城池等级卡固定配置 1–10 级。
- 模块之间不互相 import。`server/index.js` 只登记 `wsHandlers`、`httpClaims`、`handleHttp`。`/api/admin` 仍只由后台模块认领。
- 界面称呼：游戏大厅、设置、创意工坊、创建房间。不要把工坊画进对局里的游戏地图区或操作面板。
- 测试在 PowerShell 里一条一条跑，不把多个文件交给同一次 `node --test`。服务端工作目录是 `server\`，客户端测试工作目录是仓库根目录。
- 不提交，除非用户明确要求。

## File Structure

- Create: `server/workshopMaps.js` — 校验、发布版本、仓库列表、收藏副本、开房选图。
- Create: `server/workshopMaps.test.js` — 上面这些纯函数。
- Modify: `server/db/index.js` — 工坊三张表；`match_settings` 增加 `match_map_id`、`ranked_map_id`、`tutorial_map_id`。
- Create: `server/workshopStore.test.js` — 内存库上的建表和地图编号列。
- Create: `server/features/workshop.js` — 工坊 HTTP。
- Create: `server/workshopHttp.test.js` — 路由登记和源码约束。
- Modify: `server/index.js` — 登记工坊模块。
- Modify: `server/features/rooms.js` — 规则不再读地图；开房接收地图；自建房三组选图。
- Create: `server/roomMapPick.test.js` — 开房选图和人数上限。
- Modify: `server/features/admin.js` — 规则保存不再要地图；匹配/排位/教学/后台开房改存官方地图。
- Modify: `server/features/matchmaking.js` — 开房人数检查改读后台指定地图。
- Modify: `client/admin/index.html`、`client/admin/admin.js` — 规则页去掉地图；匹配/排位/教学/创建房间加上官方地图。
- Create: `client/js/mapEditorCore.js` — 从后台抽出的画图核心，不含素材替换和背景上传。
- Create: `client/js/mapEditorCore.test.js` — 核心点缺失时不能保存。
- Modify: `client/admin/admin.js` — 地图创建页改走共用核心，素材管理仍留在后台。
- Create: `client/js/modules/workshop.js` — 工坊三栏和编辑。
- Modify: `client/hall.html`、`client/css/style.css`、`client/js/main.js`、`client/js/modules/generals.js`、`client/js/modules/hallSmoke.js`、`client/js/modules/roomPicker.js`、`client/js/modules/chat.js`、`client/js/modules/matchmaking.js` — 设置入口、工坊页、创建房间选地图。
- Create: `client/js/workshopEntry.test.js` — 设置入口和创建房间地图字段的源码检查。

---

### Task 1: 工坊纯函数

**Files:**
- Create: `server/workshopMaps.js`
- Test: `server/workshopMaps.test.js`

**Interfaces:**
- Consumes: 无
- Produces:
  - `WORKSHOP_DRAFT_MAX = 20`
  - `levelOneCount(map) -> number`
  - `workshopSaveError(map) -> string`，通过时返回 `''`
  - `workshopPublishError(map) -> string`
  - `nextPublishVersion(currentVersion) -> number`
  - `warehouseList(drafts, versions) -> array`
  - `favoriteCopy({ uid, draft, version, authorName, now }) -> object`
  - `resolvePlayerRoomMap({ uid, kind, id, officialMaps, drafts, favorites }) -> { map } | { error }`
  - 地图对象至少含 `id`、`name`、`width`、`height`、`grid`、`cities`

- [ ] **Step 1: Write the failing test**

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  favoriteCopy,
  levelOneCount,
  nextPublishVersion,
  resolvePlayerRoomMap,
  warehouseList,
  workshopPublishError,
  workshopSaveError,
} from './workshopMaps.js';

function city( partial ) {
  return { id: 'c1', name: '甲', x: 0, y: 0, level: 1, ...partial };
}

function readyMap(partial = {}) {
  return {
    id: 'draft-1',
    name: '江东',
    width: 2,
    height: 2,
    grid: ['00..', '....'],
    cities: [city()],
    ...partial,
  };
}

test('没有核心点不能保存', () => {
  const error = workshopSaveError(readyMap({ cities: [city({ x: null, y: null })] }));
  assert.match(error, /核心点/);
});

test('有核心点且尺寸合法可以通过保存', () => {
  assert.equal(workshopSaveError(readyMap()), '');
});

test('没有 1 级城不能发布', () => {
  const error = workshopPublishError(readyMap({ cities: [city({ level: 2 })] }));
  assert.match(error, /1 级城/);
});

test('发布版本从 1 起每次加 1', () => {
  assert.equal(nextPublishVersion(0), 1);
  assert.equal(nextPublishVersion(3), 4);
});

test('仓库只列出仍在展示的最新版本', () => {
  const rows = warehouseList(
    [
      { id: 'draft-1', ownerUid: 1, listed: true, latestVersion: 2, name: '江东' },
      { id: 'draft-2', ownerUid: 2, listed: false, latestVersion: 1, name: '下架图' },
    ],
    [
      { draftId: 'draft-1', version: 1, map: readyMap({ name: '旧江东' }) },
      { draftId: 'draft-1', version: 2, map: readyMap({ name: '新江东' }) },
      { draftId: 'draft-2', version: 1, map: readyMap({ id: 'draft-2', name: '下架图' }) },
    ],
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].draftId, 'draft-1');
  assert.equal(rows[0].version, 2);
  assert.equal(rows[0].name, '新江东');
  assert.equal(rows[0].levelOne, 1);
});

test('收藏复制当时整图，之后改稿不影响副本', () => {
  const draft = { id: 'draft-1', ownerUid: 9, name: '江东' };
  const version = { draftId: 'draft-1', version: 2, map: readyMap({ name: '新江东' }) };
  const fav = favoriteCopy({ uid: 3, draft, version, authorName: '作者', now: 100 });
  version.map.name = '改过了';
  version.map.cities[0].name = '乙';
  assert.equal(fav.map.name, '新江东');
  assert.equal(fav.map.cities[0].name, '甲');
  assert.equal(fav.ownerUid, 3);
  assert.equal(fav.sourceVersion, 2);
});

test('自建房可以选官方地图、自己的稿、自己的收藏', () => {
  const official = readyMap({ id: 'map-1', name: '官方' });
  const mine = readyMap({ id: 'draft-1', ownerUid: 3, name: '我的稿' });
  const fav = favoriteCopy({
    uid: 3,
    draft: { id: 'draft-9', ownerUid: 8, name: '别人的' },
    version: { draftId: 'draft-9', version: 1, map: readyMap({ id: 'draft-9', name: '别人的' }) },
    authorName: '乙',
    now: 1,
  });
  const pack = { uid: 3, officialMaps: [official], drafts: [mine], favorites: [fav] };
  assert.equal(resolvePlayerRoomMap({ ...pack, kind: 'official', id: 'map-1' }).map.name, '官方');
  assert.equal(resolvePlayerRoomMap({ ...pack, kind: 'draft', id: 'draft-1' }).map.name, '我的稿');
  assert.equal(resolvePlayerRoomMap({ ...pack, kind: 'favorite', id: fav.id }).map.name, '别人的');
});

test('不能用别人的稿或别人的收藏开房', () => {
  const mine = readyMap({ id: 'draft-1', ownerUid: 8 });
  const fav = favoriteCopy({
    uid: 8,
    draft: { id: 'draft-9', ownerUid: 1, name: '图' },
    version: { draftId: 'draft-9', version: 1, map: readyMap() },
    authorName: '甲',
    now: 1,
  });
  const pack = { uid: 3, officialMaps: [], drafts: [mine], favorites: [fav] };
  assert.equal(resolvePlayerRoomMap({ ...pack, kind: 'draft', id: 'draft-1' }).error, '只能使用自己保存的地图');
  assert.equal(resolvePlayerRoomMap({ ...pack, kind: 'favorite', id: fav.id }).error, '只能使用自己收藏的地图');
});

test('1 级城数量只统计等级 1', () => {
  assert.equal(levelOneCount(readyMap({
    cities: [city({ id: 'a', level: 1 }), city({ id: 'b', name: '乙', x: 1, level: 2 })],
  })), 1);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test workshopMaps.test.js`  
Working directory: `server`  
Expected: FAIL with `Cannot find module` 或 `workshopSaveError` 未导出

- [ ] **Step 3: Write minimal implementation**

```javascript
export const WORKSHOP_DRAFT_MAX = 20;

export function levelOneCount(map) {
  const cities = map && Array.isArray(map.cities) ? map.cities : [];
  return cities.filter((city) => Math.max(1, Math.min(10, Number(city && city.level) || 1)) === 1).length;
}

export function workshopSaveError(map) {
  if (!map || typeof map !== 'object') return '地图数据无效';
  const width = Math.round(Number(map.width) || 0);
  const height = Math.round(Number(map.height) || 0);
  if (width < 1 || height < 1 || width > 400 || height > 400) return '地图尺寸不合法';
  const name = String(map.name || '').trim();
  if (!name) return '请填写地图名称';
  if (name.length > 24) return '地图名称最长 24 字';
  const missing = (Array.isArray(map.cities) ? map.cities : []).filter((city) => city.x == null || city.y == null);
  if (missing.length) return `${missing.map((city) => `「${city.name}」`).join('、')} 还没有设置核心点，不能保存`;
  return '';
}

export function workshopPublishError(map) {
  const saveError = workshopSaveError(map);
  if (saveError) return saveError;
  if (levelOneCount(map) < 1) return '至少要有 1 座 1 级城才能发布';
  return '';
}

export function nextPublishVersion(currentVersion) {
  return Math.max(0, Math.round(Number(currentVersion) || 0)) + 1;
}

export function warehouseList(drafts, versions) {
  const latest = new Map();
  for (const row of Array.isArray(versions) ? versions : []) {
    const key = String(row.draftId || '');
    const prev = latest.get(key);
    if (!prev || Number(row.version) > Number(prev.version)) latest.set(key, row);
  }
  return (Array.isArray(drafts) ? drafts : [])
    .filter((draft) => draft && draft.listed === true && Number(draft.latestVersion) > 0)
    .map((draft) => {
      const version = latest.get(String(draft.id));
      if (!version || Number(version.version) !== Number(draft.latestVersion)) return null;
      const map = version.map || {};
      return {
        draftId: draft.id,
        ownerUid: draft.ownerUid,
        name: map.name || draft.name,
        version: Number(version.version),
        width: Number(map.width) || 0,
        height: Number(map.height) || 0,
        levelOne: levelOneCount(map),
        map,
      };
    })
    .filter(Boolean);
}

export function favoriteCopy({ uid, draft, version, authorName, now }) {
  const map = structuredClone(version.map || {});
  return {
    id: `fav-${uid}-${draft.id}-v${version.version}`,
    ownerUid: Number(uid),
    sourceDraftId: String(draft.id),
    sourceVersion: Number(version.version),
    authorUid: Number(draft.ownerUid),
    authorName: String(authorName || ''),
    name: String(map.name || draft.name || ''),
    map,
    createdAt: Number(now) || Date.now(),
  };
}

export function resolvePlayerRoomMap({ uid, kind, id, officialMaps, drafts, favorites }) {
  const self = Number(uid);
  const key = String(id || '');
  if (kind === 'official') {
    const map = (officialMaps || []).find((item) => String(item.id) === key);
    return map ? { map } : { error: '官方地图不存在' };
  }
  if (kind === 'draft') {
    const draft = (drafts || []).find((item) => String(item.id) === key);
    if (!draft) return { error: '地图不存在' };
    if (Number(draft.ownerUid) !== self) return { error: '只能使用自己保存的地图' };
    return { map: draft.map || draft };
  }
  if (kind === 'favorite') {
    const fav = (favorites || []).find((item) => String(item.id) === key);
    if (!fav) return { error: '收藏不存在' };
    if (Number(fav.ownerUid) !== self) return { error: '只能使用自己收藏的地图' };
    return { map: fav.map };
  }
  return { error: '请选择游戏地图' };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test workshopMaps.test.js`  
Working directory: `server`  
Expected: PASS

---

### Task 2: 工坊表和后台地图编号

**Files:**
- Modify: `server/db/index.js`
- Test: `server/workshopStore.test.js`

**Interfaces:**
- Consumes: 无
- Produces:
  - `ensureWorkshopTables(database)`
  - `ensureMatchMapColumns(database)`
  - `loadWorkshopDrafts()` / `saveWorkshopDraft(draft)` / `deleteWorkshopDraft(id)`
  - `loadWorkshopVersions()` / `insertWorkshopVersion(row)`
  - `loadWorkshopFavorites()` / `saveWorkshopFavorite(row)` / `deleteWorkshopFavorite(id)`
  - `getMatchSettings()` 增加 `matchMapId`、`rankedMapId`、`tutorialMapId`
  - `saveMatchSettings(settings)` 读写这三个字段

- [ ] **Step 1: Write the failing test**

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { ensureMatchMapColumns, ensureWorkshopTables } from './db/index.js';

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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test workshopStore.test.js`  
Working directory: `server`  
Expected: FAIL，`ensureWorkshopTables` 未导出

- [ ] **Step 3: Write minimal implementation**

在 `server/db/index.js` 的 `CREATE TABLE IF NOT EXISTS match_settings` 之后增加建表，并在启动迁移处调用。`ensureWorkshopTables` 和 `ensureMatchMapColumns` 必须能接收外部 `database`，写法对齐现有的 `ensureReplayEnabledColumn(database)`。

```javascript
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
}

export function ensureMatchMapColumns(database) {
  const cols = database.prepare('PRAGMA table_info(match_settings)').all().map((row) => row.name);
  if (!cols.includes('match_map_id')) database.exec(`ALTER TABLE match_settings ADD COLUMN match_map_id TEXT NOT NULL DEFAULT ''`);
  if (!cols.includes('ranked_map_id')) database.exec(`ALTER TABLE match_settings ADD COLUMN ranked_map_id TEXT NOT NULL DEFAULT ''`);
  if (!cols.includes('tutorial_map_id')) database.exec(`ALTER TABLE match_settings ADD COLUMN tutorial_map_id TEXT NOT NULL DEFAULT ''`);
}
```

`getMatchSettings` 的 SELECT 加上这三列，返回值增加：

```javascript
matchMapId: row ? String(row.match_map_id || '') : '',
rankedMapId: row ? String(row.ranked_map_id || '') : '',
tutorialMapId: row ? String(row.tutorial_map_id || '') : '',
```

`saveMatchSettings` 的 INSERT/UPDATE 同样写入这三列，缺省时沿用 `previous.matchMapId` 等。

工坊读写函数把 `payload` 当 JSON 地图对象。`saveWorkshopDraft` 用 `INSERT ... ON CONFLICT(id) DO UPDATE`。`insertWorkshopVersion` 只插入，不更新旧版本。删除稿只删 `workshop_drafts` 行，不删 `workshop_versions` 和 `workshop_favorites`。

启动时若 `matchMapId` 为空，用当前 `matchRuleId` 对应规则里原来的 `mapId` 填上；排位、教学同样处理。规则存档里的 `mapId` 可以留着。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test workshopStore.test.js`  
Working directory: `server`  
Expected: PASS

---

### Task 3: 工坊 HTTP 模块

**Files:**
- Create: `server/features/workshop.js`
- Create: `server/workshopHttp.test.js`
- Modify: `server/index.js`

**Interfaces:**
- Consumes: Task 1 的纯函数；Task 2 的读写函数；`api.findAccount(token)`
- Produces:
  - `wsHandlers = {}`
  - `httpClaims` 覆盖下列路径
  - `handleHttp(req, res, url) -> boolean`
  - `api.workshopDrafts()`、`api.workshopFavorites()`、`api.normalizeWorkshopMap(body, fallback)` 供房间模块通过 `api` 取图

HTTP 路径：

- `GET /api/workshop/mine?token=`
- `POST /api/workshop/maps` 新建空稿，body `{ token, name, width, height }`
- `GET /api/workshop/maps/:id?token=`
- `PUT /api/workshop/maps/:id` 保存，body 含 token 和整图；丢掉 `background`/`backgroundMode`，写成空串
- `DELETE /api/workshop/maps/:id` body `{ token }`，删稿并把该稿 `listed` 视为不再展示
- `POST /api/workshop/maps/:id/publish` body `{ token }`
- `POST /api/workshop/maps/:id/unpublish` body `{ token }`
- `GET /api/workshop/warehouse?token=`
- `GET /api/workshop/warehouse/:draftId?token=` 最新已发布整图，未上架则 404
- `POST /api/workshop/favorites` body `{ token, draftId }`，只能收藏当前仓库最新版
- `GET /api/workshop/favorites?token=`
- `GET /api/workshop/favorites/:id?token=`
- `DELETE /api/workshop/favorites/:id` body `{ token }`
- `GET /api/workshop/assets?token=` 只读返回地形/装饰清单和隐藏列表，不提供更换、删除、上传

`httpClaims` 对带编号的路径使用 `{ method: '*', pathname: '/api/workshop', prefix: true }`，避免漏登记。

- [ ] **Step 1: Write the failing test**

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('工坊模块已登记', () => {
  const source = fs.readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(source, /features\/workshop\.js/);
  assert.match(source, /workshop\.wsHandlers/);
  assert.match(source, /workshop\.httpClaims/);
  assert.match(source, /workshop\.handleHttp/);
});

test('工坊模块不改素材、不收背景', () => {
  const source = fs.readFileSync(new URL('./features/workshop.js', import.meta.url), 'utf8');
  assert.match(source, /\/api\/workshop/);
  assert.doesNotMatch(source, /map-assets/);
  assert.match(source, /background.*=.*''/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test workshopHttp.test.js`  
Working directory: `server`  
Expected: FAIL，找不到 `features/workshop.js` 或 `index.js` 未登记

- [ ] **Step 3: Write minimal implementation**

`server/features/workshop.js` 骨架：

```javascript
import { api, readJsonBody, sendJson } from '../runtime.js';
import {
  deleteWorkshopDraft,
  deleteWorkshopFavorite,
  insertWorkshopVersion,
  loadWorkshopDrafts,
  loadWorkshopFavorites,
  loadWorkshopVersions,
  saveWorkshopDraft,
  saveWorkshopFavorite,
} from '../db/index.js';
import {
  WORKSHOP_DRAFT_MAX,
  favoriteCopy,
  nextPublishVersion,
  warehouseList,
  workshopPublishError,
  workshopSaveError,
} from '../workshopMaps.js';

const LOGIN_ERROR = '账号无效或不存在，请重新登录';

export const wsHandlers = {};
export const httpClaims = [
  { method: '*', pathname: '/api/workshop', prefix: true },
];

function accountOf(token) {
  return typeof api.findAccount === 'function' ? api.findAccount(token) : null;
}

/* BEGIN API */
Object.assign(api, {
  workshopDrafts() {
    return loadWorkshopDrafts();
  },
  workshopFavorites() {
    return loadWorkshopFavorites();
  },
});
/* END API */

function readToken(req, url, body) {
  if (body && body.token) return String(body.token);
  return String(url.searchParams.get('token') || '');
}

function ownDraft(id, uid) {
  return loadWorkshopDrafts().find((row) => String(row.id) === String(id) && Number(row.ownerUid) === Number(uid)) || null;
}

export function handleHttp(req, res, url) {
  if (!url.pathname.startsWith('/api/workshop')) return false;

  if (req.method === 'GET' && url.pathname === '/api/workshop/mine') {
    const acc = accountOf(url.searchParams.get('token') || '');
    if (!acc) sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
    else sendJson(res, 200, { ok: true, maps: loadWorkshopDrafts().filter((row) => Number(row.ownerUid) === Number(acc.uid)) });
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/workshop/warehouse') {
    const acc = accountOf(url.searchParams.get('token') || '');
    if (!acc) sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
    else sendJson(res, 200, { ok: true, maps: warehouseList(loadWorkshopDrafts(), loadWorkshopVersions()) });
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/workshop/maps') {
    readJsonBody(req, 64 * 1024).then((body) => {
      const acc = accountOf(readToken(req, url, body));
      if (!acc) return sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
      const mine = loadWorkshopDrafts().filter((row) => Number(row.ownerUid) === Number(acc.uid));
      if (mine.length >= WORKSHOP_DRAFT_MAX) return sendJson(res, 400, { ok: false, error: '最多保存 20 张地图' });
      const map = api.makeMap(`draft-${Date.now().toString(36)}`, body && body.name, body && body.width, body && body.height);
      map.background = '';
      map.backgroundMode = '';
      const draft = { id: map.id, ownerUid: acc.uid, name: map.name, map, listed: false, latestVersion: 0, updatedAt: Date.now() };
      saveWorkshopDraft(draft);
      sendJson(res, 200, { ok: true, map: draft });
    }).catch(() => sendJson(res, 400, { ok: false, error: '没有创建成功' }));
    return true;
  }

  const mapMatch = url.pathname.match(/^\/api\/workshop\/maps\/([^/]+)(?:\/(publish|unpublish))?$/);
  if (mapMatch) {
    const draftId = decodeURIComponent(mapMatch[1]);
    const action = mapMatch[2] || '';
    if (req.method === 'GET' && !action) {
      const acc = accountOf(url.searchParams.get('token') || '');
      if (!acc) sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
      else {
        const draft = ownDraft(draftId, acc.uid);
        if (!draft) sendJson(res, 404, { ok: false, error: '地图不存在' });
        else sendJson(res, 200, { ok: true, map: draft });
      }
      return true;
    }
    readJsonBody(req, 8 * 1024 * 1024).then((body) => {
      const acc = accountOf(readToken(req, url, body));
      if (!acc) return sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
      const draft = ownDraft(draftId, acc.uid);
      if (!draft) return sendJson(res, 404, { ok: false, error: '地图不存在' });
      if (req.method === 'PUT' && !action) {
        const next = { ...draft.map, ...body, id: draft.id, background: '', backgroundMode: '' };
        const error = workshopSaveError(next);
        if (error) return sendJson(res, 400, { ok: false, error });
        draft.map = next;
        draft.name = next.name;
        draft.updatedAt = Date.now();
        saveWorkshopDraft(draft);
        return sendJson(res, 200, { ok: true, map: draft });
      }
      if (req.method === 'POST' && action === 'publish') {
        const error = workshopPublishError(draft.map);
        if (error) return sendJson(res, 400, { ok: false, error });
        const version = nextPublishVersion(draft.latestVersion);
        insertWorkshopVersion({ draftId: draft.id, version, map: structuredClone(draft.map), publishedAt: Date.now() });
        draft.latestVersion = version;
        draft.listed = true;
        saveWorkshopDraft(draft);
        return sendJson(res, 200, { ok: true, version });
      }
      if (req.method === 'POST' && action === 'unpublish') {
        draft.listed = false;
        saveWorkshopDraft(draft);
        return sendJson(res, 200, { ok: true });
      }
      if (req.method === 'DELETE' && !action) {
        deleteWorkshopDraft(draft.id);
        return sendJson(res, 200, { ok: true });
      }
      return sendJson(res, 405, { ok: false, error: '不支持这个操作' });
    }).catch(() => sendJson(res, 400, { ok: false, error: '没有保存成功' }));
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/workshop/favorites') {
    readJsonBody(req, 16 * 1024).then((body) => {
      const acc = accountOf(readToken(req, url, body));
      if (!acc) return sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
      const listed = warehouseList(loadWorkshopDrafts(), loadWorkshopVersions())
        .find((row) => String(row.draftId) === String(body && body.draftId));
      if (!listed) return sendJson(res, 404, { ok: false, error: '这张地图不在公共仓库里' });
      const exists = loadWorkshopFavorites().find((row) => (
        Number(row.ownerUid) === Number(acc.uid)
        && String(row.sourceDraftId) === String(listed.draftId)
        && Number(row.sourceVersion) === Number(listed.version)
      ));
      if (exists) return sendJson(res, 200, { ok: true, favorite: exists });
      const draft = loadWorkshopDrafts().find((row) => String(row.id) === String(listed.draftId));
      const favorite = favoriteCopy({
        uid: acc.uid,
        draft,
        version: { draftId: listed.draftId, version: listed.version, map: listed.map },
        authorName: '',
        now: Date.now(),
      });
      saveWorkshopFavorite(favorite);
      sendJson(res, 200, { ok: true, favorite });
    }).catch(() => sendJson(res, 400, { ok: false, error: '没有收藏成功' }));
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/workshop/favorites') {
    const acc = accountOf(url.searchParams.get('token') || '');
    if (!acc) sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
    else sendJson(res, 200, { ok: true, maps: loadWorkshopFavorites().filter((row) => Number(row.ownerUid) === Number(acc.uid)) });
    return true;
  }

  const favMatch = url.pathname.match(/^\/api\/workshop\/favorites\/([^/]+)$/);
  if (favMatch) {
    const favId = decodeURIComponent(favMatch[1]);
    if (req.method === 'GET') {
      const acc = accountOf(url.searchParams.get('token') || '');
      const fav = loadWorkshopFavorites().find((row) => String(row.id) === favId);
      if (!acc) sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
      else if (!fav || Number(fav.ownerUid) !== Number(acc.uid)) sendJson(res, 404, { ok: false, error: '收藏不存在' });
      else sendJson(res, 200, { ok: true, favorite: fav });
      return true;
    }
    readJsonBody(req, 16 * 1024).then((body) => {
      const acc = accountOf(readToken(req, url, body));
      const fav = loadWorkshopFavorites().find((row) => String(row.id) === favId);
      if (!acc) return sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
      if (!fav || Number(fav.ownerUid) !== Number(acc.uid)) return sendJson(res, 404, { ok: false, error: '收藏不存在' });
      if (req.method !== 'DELETE') return sendJson(res, 405, { ok: false, error: '不支持这个操作' });
      deleteWorkshopFavorite(fav.id);
      sendJson(res, 200, { ok: true });
    }).catch(() => sendJson(res, 400, { ok: false, error: '没有取消成功' }));
    return true;
  }

  const warehouseOne = url.pathname.match(/^\/api\/workshop\/warehouse\/([^/]+)$/);
  if (req.method === 'GET' && warehouseOne) {
    const acc = accountOf(url.searchParams.get('token') || '');
    if (!acc) sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
    else {
      const listed = warehouseList(loadWorkshopDrafts(), loadWorkshopVersions())
        .find((row) => String(row.draftId) === decodeURIComponent(warehouseOne[1]));
      if (!listed) sendJson(res, 404, { ok: false, error: '这张地图不在公共仓库里' });
      else sendJson(res, 200, { ok: true, map: listed });
    }
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/workshop/assets') {
    const acc = accountOf(url.searchParams.get('token') || '');
    if (!acc) sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
    else sendJson(res, 200, { ok: true, hidden: typeof api.hiddenMapAssets === 'function' ? api.hiddenMapAssets() : { terrain: [], decor: [] } });
    return true;
  }

  sendJson(res, 404, { ok: false, error: '没有这个工坊接口' });
  return true;
}
```

在 `server/index.js`：

1. `import * as workshop from './features/workshop.js';`
2. `mergeWsHandlers` 数组加入 `workshop.wsHandlers`
3. `mergeHttpClaims` 数组在 `admin.httpClaims` 之前加入 `workshop.httpClaims`
4. `createServer` 里在 `admin.handleHttp` 之前加入 `if (workshop.handleHttp(req, res, url)) return;`

保存时用 `api.normalizeGrid`、`api.normalizeCities`、`api.makeMap` 把客户端提交的图收成与官方地图相同的结构。这些函数已由房间模块挂到 `api`。

后台模块在现有 `/* BEGIN API */` 里增加：

```javascript
hiddenMapAssets() {
  return loadHiddenMapAssets();
},
```

工坊只读这份隐藏列表，不提供更换、删除、上传。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test workshopHttp.test.js`  
Working directory: `server`  
Expected: PASS

---

### Task 4: 规则解绑，开房改吃传入地图

**Files:**
- Modify: `server/features/rooms.js`
- Modify: `server/features/admin.js`
- Test: `server/roomMapPick.test.js`

**Interfaces:**
- Consumes: 官方地图 `api.maps`；`normalizeCityLevelDefaults`
- Produces:
  - `roomCreationConfig(ruleId, map)`：规则提供参数，地图由调用方传入
  - `officialMapById(mapId)`
  - `applyMapToBuilt(built, map)`：写入 `fixedMap`、`mapId`、`mapLabel`、按该图等级重算 `cityLevels`
  - 规则保存不再要求 `mapId`

- [ ] **Step 1: Write the failing test**

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('开房配置改为规则加地图两个参数', () => {
  const source = fs.readFileSync(new URL('./features/rooms.js', import.meta.url), 'utf8');
  assert.match(source, /function roomCreationConfig\(ruleId, map\)/);
  assert.doesNotMatch(source, /地图不再是创建房间时的独立选择，而是规则的一部分/);
});

test('保存规则不再要求选择地图', () => {
  const source = fs.readFileSync(new URL('./features/admin.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /请选择这套规则使用的游戏地图/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test roomMapPick.test.js`  
Working directory: `server`  
Expected: FAIL，`roomCreationConfig(ruleId, map)` 还不存在

- [ ] **Step 3: Write minimal implementation**

把 `roomCreationConfig` 改成：

```javascript
function officialMapById(mapId) {
  return maps.find((item) => item.id === String(mapId || '')) || null;
}

function roomCreationConfig(ruleId, map) {
  const base = snapshotRoomConfig();
  const ruleSet = ruleId && ruleId !== 'template'
    ? ruleSets.find((item) => item.id === String(ruleId))
    : null;
  if (ruleId && ruleId !== 'template' && !ruleSet) return null;
  if (!map) return null;
  const fixed = ruleSet
    ? normalizeConfig(ruleSet.fixed, base.fixed)
    : normalizeConfig(config.applied, base.fixed);
  const cityLevels = normalizeCityLevelDefaults(ruleSet ? ruleSet.cityLevels : [], normalizeCityLevels(map.levels), fixed.startTroops);
  const runtime = {
    ...base.runtime,
    scheme: api.lockSchemeCooldowns(normalizeSchemeConfig(fixed.scheme, base.runtime.scheme, fixed.daySeconds), fixed.scheme),
    buildings: api.normalizeRuleBuildings(ruleSet.buildings),
  };
  return {
    ruleId: ruleSet.id,
    ruleLabel: `规则「${ruleSet.name}」`,
    mapId: map.id,
    mapLabel: `地图「${map.name}」`,
    cityLevels,
    config: {
      fixed,
      fixedMap: cloneConfig(map),
      runtime,
    },
  };
}
```

所有旧调用点改为先取地图再传入：

- 匹配：`officialMapById(getMatchSettings().matchMapId)`
- 排位：`officialMapById(getMatchSettings().rankedMapId)`
- 教学：`tutorialSnapshot` 和 `openTutorialRoom` 用 `officialMapById(getMatchSettings().tutorialMapId)`
- `matchRuleSummary(ruleId)` 改为同时读对应队列地图；教学检查读教学地图

`admin.js` 保存/更新规则时删掉「必须选地图」。`cityLevels` 改为：

```javascript
const allLevels = Array.from({ length: 10 }, (_, i) => ({ level: i + 1 }));
const cityLevels = api.normalizeCityLevelDefaults(body.cityLevels, allLevels, fixed.startTroops);
```

规则行可以继续保存旧 `mapId`，但 `ruleSetRow` 不再用它决定能不能开房。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test roomMapPick.test.js`  
Working directory: `server`  
Expected: PASS

---

### Task 5: 匹配、排位、教学、后台开房改由后台指定地图

**Files:**
- Modify: `server/features/admin.js`
- Modify: `server/features/matchmaking.js`
- Modify: `server/features/rooms.js`
- Modify: `server/features.test.js`（若其中断言了 `settings.matchRuleId` 旁的地图来源）
- Test: `server/roomMapPick.test.js`

**Interfaces:**
- Consumes: `getMatchSettings().matchMapId` / `rankedMapId` / `tutorialMapId`；`officialMapById`
- Produces: 后台保存这三张地图；后台 `POST /rooms` 读取 `body.mapId`

- [ ] **Step 1: Write the failing test**

在 `server/roomMapPick.test.js` 追加：

```javascript
test('匹配排位教学开房读取后台指定地图', () => {
  const rooms = fs.readFileSync(new URL('./features/rooms.js', import.meta.url), 'utf8');
  assert.match(rooms, /matchMapId/);
  assert.match(rooms, /rankedMapId/);
  assert.match(rooms, /tutorialMapId/);
});

test('后台保存匹配排位规则时同时保存地图', () => {
  const admin = fs.readFileSync(new URL('./features/admin.js', import.meta.url), 'utf8');
  assert.match(admin, /matchMapId/);
  assert.match(admin, /rankedMapId/);
  assert.match(admin, /tutorialMapId/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test roomMapPick.test.js`  
Working directory: `server`  
Expected: FAIL，源码还没有这些字段

- [ ] **Step 3: Write minimal implementation**

`PUT /api/admin/match-room-rules` 增加 `matchMapId`、`rankedMapId`。校验：

```javascript
function officialMapError(mapId, need, label) {
  const map = api.maps.find((item) => item.id === String(mapId || ''));
  if (!map) return `请选择${label}使用的官方地图`;
  const cities = api.mapLevelOneCount(map);
  if (cities < need) return `${label}的地图只有 ${cities} 座 1 级城，开房人数是 ${need}`;
  return '';
}
```

`PUT /api/admin/tutorial-rule` 增加 `mapId`。规则仍要能走完教学步骤，但步骤检查用教学地图，不再用规则里的旧地图。教学地图 1 级城至少 2 座。

`PUT /api/admin/queue-size` 用对应队列地图的 1 级城数限制人数，提示改成「这张地图只有 N 座 1 级城」。

`POST /api/admin/rooms` 读取 `body.mapId`，用 `api.roomCreationConfig(body.rule, officialMap)`。缺地图返回「请选择官方地图」。

`matchmaking.js` 里按规则检查 1 级城的地方，改为检查对应 `matchMapId`/`rankedMapId`。

- [ ] **Step 4: Run existing and new tests**

Run: `node --test roomMapPick.test.js`  
Working directory: `server`  
Expected: PASS

Run: `node --test features.test.js`  
Working directory: `server`  
Expected: PASS。若失败，只改与「规则必须带地图」相关的断言。

---

### Task 6: 玩家自建房选择三组地图

**Files:**
- Modify: `server/features/rooms.js`
- Test: `server/roomMapPick.test.js`

**Interfaces:**
- Consumes: `resolvePlayerRoomMap`；`api.workshopDrafts()`；`api.workshopFavorites()`；`api.maps`
- Produces:
  - `GET /api/player-room-options` 返回 `rules`（不再带地图）和 `maps: { official, mine, favorites }`
  - `POST /api/player-rooms` 读取 `ruleId`、`capacity`、`mapKind`、`mapId`

- [ ] **Step 1: Write the failing test**

```javascript
test('自建房选项不再把地图绑在规则上', () => {
  const source = fs.readFileSync(new URL('./features/rooms.js', import.meta.url), 'utf8');
  assert.match(source, /mapKind/);
  assert.match(source, /resolvePlayerRoomMap/);
  assert.match(source, /favorites/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test roomMapPick.test.js`  
Working directory: `server`  
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

`GET /api/player-room-options`：

- 规则只要对玩家可见就返回 `{ id, name }`，不再附带 `map`、`capacity`、`cityLimit`。
- `maps.official`：每张官方地图 `{ id, name, width, height, grid, cities, levelOne }`
- `maps.mine`：当前账号的稿，字段同上
- `maps.favorites`：当前账号的收藏，`id` 用收藏编号

预览只需要 `width`、`height`、`grid`、`cities`。

`POST /api/player-rooms`：

```javascript
const picked = resolvePlayerRoomMap({
  uid: acc.uid,
  kind: String(body.mapKind || ''),
  id: String(body.mapId || ''),
  officialMaps: api.maps,
  drafts: typeof api.workshopDrafts === 'function' ? api.workshopDrafts().filter((row) => Number(row.ownerUid) === Number(acc.uid)) : [],
  favorites: typeof api.workshopFavorites === 'function' ? api.workshopFavorites() : [],
});
if (picked.error) {
  sendJson(res, 400, { ok: false, error: picked.error });
  return;
}
const built = roomCreationConfig(ruleId, picked.map);
```

人数超过该图 1 级城时返回：`所选地图只有 ${cityLimit} 座 1 级城可分配，最多容纳 ${limit} 人，请降低人数或换一张地图`。

房间设置继续只改人数和规则，不改 `room.fixedMap`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test roomMapPick.test.js`  
Working directory: `server`  
Expected: PASS

---

### Task 7: 后台界面改地图入口

**Files:**
- Modify: `client/admin/index.html`
- Modify: `client/admin/admin.js`

**Interfaces:**
- Consumes: Task 5 的后台字段
- Produces: 规则页无地图下拉；匹配管理、排位管理、新手引导、创建房间都能选官方地图

- [ ] **Step 1: 改 HTML**

规则页删掉 `#ruleMapSelect` 那一块，城池等级卡说明改成「按 1–10 级配置，开房时套到所选地图实际出现的等级」。

匹配管理在开房人数旁加：

```html
<label class="shop-admin-field">匹配地图
  <select id="matchMapSelect"></select>
</label>
```

排位管理设置页加 `#rankedMapSelect`。新手引导加 `#tutorialMapSelect`。创建房间表单在规则下拉后加 `#createRoomMapSelect`。

房间管理里「服务器创建房间」那一段说明改成：规则和地图分开指定。

- [ ] **Step 2: 改 admin.js**

- `loadRuleCityLevels` 不再请求某一张地图，直接画 1–10 级。
- 保存规则的 body 去掉 `mapId`。
- 保存匹配/排位规则时带上对应 `mapId`。
- 保存教学规则时带上 `mapId`。
- 创建后台房间时带上 `mapId`。
- 预览人数上限改读所选官方地图的 1 级城，不再读规则。

- [ ] **Step 3: 手工核对后台**

打开本地服务的 `/admin`。确认规则能在不选地图时保存；匹配、排位、教学、创建房间不选地图时保存失败。

---

### Task 8: 抽出共用画图核心

**Files:**
- Create: `client/js/mapEditorCore.js`
- Create: `client/js/mapEditorCore.test.js`
- Modify: `client/admin/admin.js`

**Interfaces:**
- Consumes: 现有 `client/js/hex.js`、`terrain.js`、`decor.js`、`cellAttrs.js`、`mapGround.js`
- Produces:
  - `missingCoreError(map) -> string`
  - `createMapEditor(options) -> { load(map), toJSON(), destroy() }`
  - `options.allowAssetAdmin`：后台为 `true`，工坊为 `false`
  - `options.allowBackground`：后台为 `true`，工坊为 `false`

- [ ] **Step 1: Write the failing test**

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import { missingCoreError } from './mapEditorCore.js';

test('缺核心点时给出与后台相同的保存错误', () => {
  const error = missingCoreError({
    cities: [{ name: '许昌', x: null, y: null }],
  });
  assert.equal(error, '「许昌」 还没有设置核心点。选中该城后点「核心点」，在本城领地内点一格把它设为核心。');
});

test('核心点齐全时没有错误', () => {
  assert.equal(missingCoreError({ cities: [{ name: '许昌', x: 1, y: 2 }] }), '');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/js/mapEditorCore.test.js`  
Working directory: 仓库根目录  
Expected: FAIL，找不到模块

- [ ] **Step 3: Write minimal implementation**

```javascript
export function missingCoreError(map) {
  const missing = (map && Array.isArray(map.cities) ? map.cities : [])
    .filter((city) => city.x === null || city.y === null);
  if (!missing.length) return '';
  const names = missing.map((city) => `「${city.name}」`).join('、');
  return `${names} 还没有设置核心点。选中该城后点「核心点」，在本城领地内点一格把它设为核心。`;
}
```

然后把 `client/admin/admin.js` 里地图创建相关的画布、涂抹、城池、核心点、缩放、拖拽函数移到 `createMapEditor`。后台 `saveMap` 仍走 `/api/admin/maps`。`allowAssetAdmin === false` 时不绑定「更换素材」「删除素材」。`allowBackground === false` 时不显示背景上传。

后台页面改完后，打开「地图创建」，确认仍能打开旧图、涂地形、保存。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test client/js/mapEditorCore.test.js`  
Working directory: 仓库根目录  
Expected: PASS

---

### Task 9: 设置入口和工坊页

**Files:**
- Create: `client/js/modules/workshop.js`
- Create: `client/js/workshopEntry.test.js`
- Modify: `client/hall.html`
- Modify: `client/css/style.css`
- Modify: `client/js/main.js`
- Modify: `client/js/modules/generals.js`
- Modify: `client/js/modules/hallSmoke.js`
- Modify: `client/js/modules/roomPicker.js`
- Modify: `client/js/modules/chat.js`
- Modify: `client/js/modules/matchmaking.js`

**Interfaces:**
- Consumes: Task 3 的 HTTP；Task 8 的 `createMapEditor`
- Produces: `initWorkshop()`；大厅页 id `workshopPage`

- [ ] **Step 1: Write the failing test**

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('设置页有创意工坊按钮，大厅有工坊页', () => {
  const html = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  assert.match(html, /id="workshopOpenBtn"/);
  assert.match(html, /创意工坊/);
  assert.match(html, /id="workshopPage"/);
  assert.match(html, /我的地图/);
  assert.match(html, /公共仓库/);
  assert.match(html, /我的收藏/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/js/workshopEntry.test.js`  
Working directory: 仓库根目录  
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

`client/hall.html` 的 `#settingsPage` 顶部加：

```html
<button id="workshopOpenBtn" class="hall-menu-btn" type="button">创意工坊</button>
```

并增加 `#workshopPage`，内含三栏按钮和列表、预览画布、编辑器容器。编辑器打开时盖住列表。

`PAGE_TITLES.workshopPage = '创意工坊'`。`PAGES`、`HIDE_PROFILE_PAGES`、以及 `roomPicker.js` / `chat.js` / `matchmaking.js` 里隐藏大厅页的名单都加上 `workshopPage`。

`workshop.js`：

- 点 `#workshopOpenBtn` 调用 `openPage('workshopPage')` 并拉「我的地图」
- 工坊页打开时，点「返回」回到设置，而不是游戏大厅。在 `generals.js` 的 `hallPageBack` 或 `roomPicker.js` 的返回处理里：若当前是 `workshopPage`，则 `openPage('settingsPage')`
- 三栏分别请求 `/api/workshop/mine`、`/warehouse`、`/favorites`
- 新建、保存、发布、下架、删除、收藏、取消收藏走 Task 3 的接口
- 编辑时 `createMapEditor({ allowAssetAdmin: false, allowBackground: false })`

`client/js/main.js` 调用 `initWorkshop()`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test client/js/workshopEntry.test.js`  
Working directory: 仓库根目录  
Expected: PASS

---

### Task 10: 创建房间选择地图

**Files:**
- Modify: `client/hall.html`
- Modify: `client/js/modules/roomPicker.js`
- Modify: `client/js/workshopEntry.test.js`
- Modify: `client/css/style.css`

**Interfaces:**
- Consumes: `GET /api/player-room-options` 的 `maps`；`POST /api/player-rooms` 的 `mapKind`、`mapId`
- Produces: 创建房间弹窗能列出三组地图并预览

- [ ] **Step 1: Write the failing test**

在 `client/js/workshopEntry.test.js` 追加：

```javascript
test('创建房间弹窗有游戏地图选择', () => {
  const html = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  assert.match(html, /id="createRoomMap"/);
  assert.match(html, /游戏地图/);
  const js = fs.readFileSync(new URL('./modules/roomPicker.js', import.meta.url), 'utf8');
  assert.match(js, /mapKind/);
  assert.match(js, /createRoomMap/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/js/workshopEntry.test.js`  
Working directory: 仓库根目录  
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

在 `#createRoomRule` 字段后增加：

```html
<div class="create-room-field">
  <label for="createRoomMap">游戏地图</label>
  <select id="createRoomMap"></select>
  <span id="createRoomMapNote" class="create-room-note">可选官方地图、自己保存的地图和收藏的地图</span>
</div>
```

`#createRoomRuleNote` 改成「只显示对玩家开放的规则」。

`roomPicker.js`：

- `fillCreateRoomOptions` 保存 `data.maps`
- `#createRoomMap` 用 `<optgroup>` 分成「官方地图」「我的地图」「我的收藏」，option 的 value 写成 `official:map-1`、`draft:draft-1`、`favorite:fav-1`
- `drawCreateRoomMap` 改读当前选中地图，不再读 `rule.map`
- 人数上限改读所选地图 `levelOne`
- 提交 `{ token, ruleId, capacity, mode, mapKind, mapId }`

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test client/js/workshopEntry.test.js`  
Working directory: 仓库根目录  
Expected: PASS

- [ ] **Step 5: 浏览器核对**

打开本地服务 `http://192.168.9.116:3000`，登录后走完：

1. 游戏大厅 → 设置 → 看到「创意工坊」
2. 进入工坊，新建一张有 1 级城和核心点的地图，保存
3. 发布后，公共仓库能看到最新版本
4. 用另一个账号收藏
5. 创建房间时三组地图都能选，预览会变，人数上限跟 1 级城走
6. 进房后房间设置没有换地图

没有浏览器工具时，用上述步骤手工点，并在回复里写明未做浏览器核对的部分。

---

### Task 11: 回归旧测试

**Files:**
- Modify: 任何仍假定「规则自带地图」而失败的测试

- [ ] **Step 1: 逐个跑相关旧测试**

工作目录 `server`：

```
node --test features.test.js
node --test tutorialRoom.test.js
node --test tutorialRules.test.js
node --test tutorialSettings.test.js
```

客户端：

```
node --test client/js/tutorialEntry.test.js
```

- [ ] **Step 2: 只修正因地图解绑而失败的断言**

例如教学快照改为吃教学地图；匹配开房人数改为吃匹配地图。不要借机改无关玩法。

---

## Self-Review

规格覆盖：

- 设置入口、工坊三栏、保存发布下架删除：Task 9、Task 3
- 公共仓库只显示最新版、收藏副本、下架后收藏仍能开房：Task 1、Task 3、Task 6
- 自建房三组选图、进房后不能换地图：Task 6、Task 10
- 规则解绑、城池等级 1–10：Task 4、Task 7
- 匹配/排位/教学/后台开房由后台指定官方地图：Task 5、Task 7
- 不能改素材、不能上传背景：Task 3、Task 8、Task 9
- 每人 20 张、核心点、1 级城：Task 1、Task 3

没有 TBD。函数名前后一致：`roomCreationConfig(ruleId, map)`、`resolvePlayerRoomMap`、`matchMapId`、`rankedMapId`、`tutorialMapId`、`mapKind`。
