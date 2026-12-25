# 创意工坊玩家规则 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 电脑创意工坊「新建」可选新建地图或新建规则；玩家能保存、发布、收藏规则；自创房间可选默认规则、自己的规则或收藏的规则。

**Architecture:** 规则稿校验、仓库列表、收藏副本和开房选规则放在 `server/workshopRules.js`。SQLite 只在 `server/db/index.js` 读写三张规则表。`server/features/workshop.js` 提供登录后的规则 HTTP。房间模块开房时把选中的规则打成快照，不再只查 `ruleSets`。规则编辑界面抽成共用模块，大厅工坊和后台共用；玩家规则不写进 `ruleSets`。

**Tech Stack:** Node.js ES modules、`node:test`、现有 SQLite、现有大厅页和后台规则编辑页。

## Global Constraints

- 规格是 `docs/superpowers/specs/2026-12-25-workshop-player-rules-design.md`。
- 不改手机工坊：手机上点创意工坊仍提示到电脑打开。
- 不做审核、评分、评论、搜索，也不把收藏复制成自己的稿。
- 后台仍能新建、编辑、删除官方规则。匹配、排位、教学和后台创建的房间，规则仍由管理后台指定。
- 进房后仍不能换地图。
- 每人最多 20 套规则稿。规则名称去掉首尾空格后须为 1 到 12 字。同一作者自己的规则稿不能重名。
- 每次发布版本号加 1，不覆盖旧版。公共仓库每套稿只显示最新已发布版本。
- 收藏是当时那一版的整份副本。下架或删除稿后，仓库不显示，已有收藏仍能开房。
- 选自己的稿开房时，用当前已保存的稿，不用仓库里的发布版。
- 所有玩家创建房间都显示「游戏规则」。列表只有默认规则、我的规则、我的收藏。默认规则界面显示「默认规则」。
- 内测资格不再决定能不能看见或改游戏规则。
- 玩家规则没有「对玩家不可见」。工坊规则编辑器不出现导入、复制、编辑锁。
- 模块之间不互相 import。`server/index.js` 只登记已有模块，这次不新增功能模块。`/api/admin` 仍只由后台模块认领。
- 界面称呼：游戏大厅、设置、创意工坊、创建房间、房间设置、游戏规则。
- 测试在 PowerShell 里一条一条跑，不把多个文件交给同一次 `node --test`。服务端工作目录是 `server\`，客户端测试工作目录是仓库根目录。
- 不提交，除非用户明确要求。

## File Structure

- Create: `server/workshopRules.js` — 名称校验、发布版本、仓库列表、收藏副本、开房选规则。
- Create: `server/workshopRules.test.js` — 上面这些纯函数。
- Modify: `server/playerRoomRules.js` — 开房规则列表和选用改为默认/自己的稿/收藏，不再按内测资格过滤后台规则。
- Modify: `server/playerRoomRules.test.js` — 跟上新的选用规则。
- Modify: `server/db/index.js` — 三张规则表及读写函数。
- Modify: `server/workshopStore.test.js` — 内存库建规则表。
- Modify: `server/features/workshop.js` — `/api/workshop/rules*`。
- Modify: `server/workshopHttp.test.js` — 规则路径源码约束。
- Modify: `server/features/rooms.js` — 创建房间选项、创建房间、房间设置改用规则快照。
- Create: `server/playerRoomRulePick.test.js` — 房间模块选规则源码约束。
- Modify: `server/features/admin.js` — 只读列出和查看玩家规则稿。
- Modify: `server/betaAccessHttp.test.js` — 房间设置不再要求内测房主才能改规则。
- Create: `client/rule-editor.html` — 从后台 `#view-ruleEdit` 抽出的规则编辑 markup，不含对玩家不可见。
- Create: `client/js/ruleEditorCore.js` — 填表、读表、只读摘要。
- Create: `client/css/rule-editor.css` — 从 `client/admin/admin.css` 抽出规则编辑样式。
- Modify: `client/admin/index.html`、`client/admin/admin.js`、`client/admin/admin.css` — 官方规则编辑改走共用模块；游戏规则页增加玩家规则只读列表。
- Modify: `client/hall.html`、`client/css/style.css`、`client/js/modules/workshop.js` — 新建弹窗、地图/规则两栏、规则编辑器。
- Modify: `client/js/modules/roomPicker.js` — 创建房间和房间设置的三组规则。
- Modify: `client/js/workshopEntry.test.js`、`client/js/betaAccessUi.test.js` — 界面源码检查。
- Create: `client/js/ruleEditorCore.test.js` — 共用编辑器不出现对玩家不可见。

---

### Task 1: 工坊规则纯函数

**Files:**
- Create: `server/workshopRules.js`
- Test: `server/workshopRules.test.js`

**Interfaces:**
- Consumes: 无
- Produces:
  - `WORKSHOP_RULE_MAX = 20`
  - `WORKSHOP_RULE_NAME_MAX = 12`
  - `normalizeRuleName(name) -> string`
  - `workshopRuleNameError(name, ownerDrafts, selfId) -> string`，通过时返回 `''`
  - `workshopRuleSaveError(rule) -> string`
  - `workshopRulePublishError(rule) -> string`
  - `nextPublishVersion(currentVersion) -> number`（从 `workshopMaps.js` 再导出，避免两套版本算法）
  - `ruleWarehouseList(drafts, versions) -> array`
  - `ruleFavoriteCopy({ uid, draft, version, authorName, now }) -> object`
  - `resolvePlayerRoomRule({ uid, kind, id, defaultRule, drafts, favorites }) -> { rule, ruleId, ruleLabel, kind } | { error }`
  - 规则对象至少含 `id`、`name`、`fixed`、`cityLevels`、`buildings`、`match`

- [ ] **Step 1: Write the failing test**

Create `server/workshopRules.test.js`:

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORKSHOP_RULE_MAX,
  nextPublishVersion,
  normalizeRuleName,
  resolvePlayerRoomRule,
  ruleFavoriteCopy,
  ruleWarehouseList,
  workshopRuleNameError,
  workshopRulePublishError,
  workshopRuleSaveError,
} from './workshopRules.js';

const ruleBody = {
  name: '快攻',
  fixed: { startMoney: 100 },
  cityLevels: [{ level: 1 }],
  buildings: [],
  match: null,
};

test('规则名称去掉空格后须为 1 到 12 字', () => {
  assert.equal(normalizeRuleName('  快攻  '), '快攻');
  assert.equal(workshopRuleNameError('', [], ''), '请填写规则名称');
  assert.equal(workshopRuleNameError('一二三四五六七八九十一二三', [], ''), '规则名称最长 12 字');
  assert.equal(workshopRuleSaveError({ ...ruleBody, name: '快攻' }), '');
});

test('同一作者不能重名，改自己原来的名字可以通过', () => {
  const mine = [{ id: 'rule-a', name: '快攻' }];
  assert.equal(workshopRuleNameError('快攻', mine, ''), '已有同名规则');
  assert.equal(workshopRuleNameError('快攻', mine, 'rule-a'), '');
});

test('每人最多 20 套，发布版本加 1', () => {
  assert.equal(WORKSHOP_RULE_MAX, 20);
  assert.equal(nextPublishVersion(0), 1);
  assert.equal(nextPublishVersion(2), 3);
  assert.equal(workshopRulePublishError(ruleBody), '');
});

test('仓库只列出已上架稿的最新版本', () => {
  const drafts = [
    { id: 'd1', ownerUid: 3, name: '快攻', listed: true, latestVersion: 2 },
    { id: 'd2', ownerUid: 4, name: '防守', listed: false, latestVersion: 1 },
  ];
  const versions = [
    { draftId: 'd1', version: 1, rule: { ...ruleBody, name: '旧' } },
    { draftId: 'd1', version: 2, rule: { ...ruleBody, name: '快攻' } },
    { draftId: 'd2', version: 1, rule: { ...ruleBody, name: '防守' } },
  ];
  const rows = ruleWarehouseList(drafts, versions);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].draftId, 'd1');
  assert.equal(rows[0].version, 2);
  assert.equal(rows[0].rule.name, '快攻');
});

test('收藏是当时那一版的副本', () => {
  const copy = ruleFavoriteCopy({
    uid: 8,
    draft: { id: 'd1', ownerUid: 3, name: '快攻' },
    version: { draftId: 'd1', version: 2, rule: ruleBody },
    authorName: '甲',
    now: 10,
  });
  assert.equal(copy.id, 'rfav-8-d1-v2');
  assert.equal(copy.sourceVersion, 2);
  assert.equal(copy.rule.name, '快攻');
  copy.rule.name = '改了';
  assert.equal(ruleBody.name, '快攻');
});

test('开房可选默认规则、自己的稿、自己的收藏', () => {
  const defaultRule = { id: 'rule-set-1', name: '官方', ...ruleBody };
  const drafts = [{ id: 'd1', ownerUid: 3, name: '快攻', rule: ruleBody }];
  const favorites = [{ id: 'rfav-3-d9-v1', ownerUid: 3, name: '别人的', rule: { ...ruleBody, name: '别人的' } }];
  assert.deepEqual(
    resolvePlayerRoomRule({ uid: 3, kind: 'default', id: '', defaultRule, drafts, favorites }).ruleLabel,
    '默认规则',
  );
  assert.equal(
    resolvePlayerRoomRule({ uid: 3, kind: 'mine', id: 'd1', defaultRule, drafts, favorites }).rule.name,
    '快攻',
  );
  assert.equal(
    resolvePlayerRoomRule({ uid: 3, kind: 'favorite', id: 'rfav-3-d9-v1', defaultRule, drafts, favorites }).rule.name,
    '别人的',
  );
  assert.equal(
    resolvePlayerRoomRule({ uid: 3, kind: 'mine', id: 'd1', defaultRule, drafts: [{ id: 'd1', ownerUid: 9, rule: ruleBody }], favorites }).error,
    '只能使用自己保存的规则',
  );
  assert.equal(
    resolvePlayerRoomRule({ uid: 3, kind: 'official', id: 'rule-set-2', defaultRule, drafts, favorites }).error,
    '请选择游戏规则',
  );
});
```

- [ ] **Step 2: Run test to verify it fails**

Run from `server\`:

```powershell
node --test workshopRules.test.js
```

Expected: FAIL with `Cannot find module` or `workshopRules.js` missing.

- [ ] **Step 3: Write minimal implementation**

Create `server/workshopRules.js`:

```javascript
import { nextPublishVersion } from './workshopMaps.js';

export { nextPublishVersion };
export const WORKSHOP_RULE_MAX = 20;
export const WORKSHOP_RULE_NAME_MAX = 12;

export function normalizeRuleName(name) {
  return String(name || '').trim();
}

export function workshopRuleNameError(name, ownerDrafts, selfId) {
  const next = normalizeRuleName(name);
  if (!next) return '请填写规则名称';
  if (next.length > WORKSHOP_RULE_NAME_MAX) return '规则名称最长 12 字';
  const taken = (Array.isArray(ownerDrafts) ? ownerDrafts : []).some((row) => (
    String(row.id) !== String(selfId || '') && normalizeRuleName(row.name) === next
  ));
  return taken ? '已有同名规则' : '';
}

export function workshopRuleSaveError(rule) {
  if (!rule || typeof rule !== 'object') return '规则数据无效';
  return workshopRuleNameError(rule.name, [], '');
}

export function workshopRulePublishError(rule) {
  return workshopRuleSaveError(rule);
}

export function ruleWarehouseList(drafts, versions) {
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
      const rule = version.rule || {};
      return {
        draftId: draft.id,
        ownerUid: draft.ownerUid,
        name: rule.name || draft.name,
        version: Number(version.version),
        rule,
      };
    })
    .filter(Boolean);
}

export function ruleFavoriteCopy({ uid, draft, version, authorName, now }) {
  const rule = structuredClone(version.rule || {});
  return {
    id: `rfav-${uid}-${draft.id}-v${version.version}`,
    ownerUid: Number(uid),
    sourceDraftId: String(draft.id),
    sourceVersion: Number(version.version),
    authorUid: Number(draft.ownerUid),
    authorName: String(authorName || ''),
    name: String(rule.name || draft.name || ''),
    rule,
    createdAt: Number(now) || Date.now(),
  };
}

export function resolvePlayerRoomRule({ uid, kind, id, defaultRule, drafts, favorites }) {
  const self = Number(uid);
  const picked = String(kind || 'default');
  if (!defaultRule) return { error: '请先到管理后台指定自创房间规则' };
  if (picked === 'default' || picked === '') {
    return {
      kind: 'default',
      rule: defaultRule,
      ruleId: String(defaultRule.id),
      ruleLabel: '默认规则',
    };
  }
  if (picked === 'mine') {
    const draft = (drafts || []).find((item) => String(item.id) === String(id || ''));
    if (!draft) return { error: '规则不存在' };
    if (Number(draft.ownerUid) !== self) return { error: '只能使用自己保存的规则' };
    const rule = draft.rule || draft;
    return { kind: 'mine', rule, ruleId: String(draft.id), ruleLabel: `规则「${rule.name || draft.name}」` };
  }
  if (picked === 'favorite') {
    const fav = (favorites || []).find((item) => String(item.id) === String(id || ''));
    if (!fav) return { error: '收藏不存在' };
    if (Number(fav.ownerUid) !== self) return { error: '只能使用自己收藏的规则' };
    return { kind: 'favorite', rule: fav.rule, ruleId: String(fav.id), ruleLabel: `规则「${fav.name}」` };
  }
  return { error: '请选择游戏规则' };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run from `server\`:

```powershell
node --test workshopRules.test.js
```

Expected: PASS

---

### Task 2: 开房规则选用不再看内测资格

**Files:**
- Modify: `server/playerRoomRules.js`
- Modify: `server/playerRoomRules.test.js`

**Interfaces:**
- Consumes: `resolvePlayerRoomRule` 的 `kind` 取值 `default` / `mine` / `favorite`
- Produces:
  - `playerRoomDefaultRule(ruleSets, defaultRuleId) -> object | null` 保持
  - `playerRoomRuleChoices({ defaultRule, drafts, favorites, uid }) -> { defaultRuleReady, rules: { default, mine, favorites } }`
  - `resolveCreateRoomRuleId` 和 `resolveSettingsRuleId` 改为接收 `kind`/`id`，内部转调房间模块传入的已解析结果也可以；本任务把纯函数改成不再读取 `betaAccess` 来决定列表
  - 缺默认规则时 `error` 仍为 `请先到管理后台指定自创房间规则`

- [ ] **Step 1: Write the failing test**

Replace `server/playerRoomRules.test.js` with:

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  betaAccessOf,
  playerRoomDefaultRule,
  playerRoomRuleChoices,
  resolveSettingsRuleChange,
} from './playerRoomRules.js';

const rules = [
  { id: 'open', name: '公开规则', hiddenFromPlayers: false },
  { id: 'secret', name: '内测规则', hiddenFromPlayers: true },
];

test('内测资格判断保持原样', () => {
  assert.equal(betaAccessOf({ betaAccess: true }), true);
  assert.equal(betaAccessOf({}), false);
});

test('开房规则列表只有默认、自己的稿、自己的收藏', () => {
  const choices = playerRoomRuleChoices({
    defaultRule: rules[1],
    uid: 3,
    drafts: [
      { id: 'd1', ownerUid: 3, name: '快攻' },
      { id: 'd2', ownerUid: 9, name: '别人的' },
    ],
    favorites: [
      { id: 'f1', ownerUid: 3, name: '收藏甲' },
      { id: 'f2', ownerUid: 8, name: '别人收藏' },
    ],
  });
  assert.equal(choices.defaultRuleReady, true);
  assert.deepEqual(choices.rules.default, { kind: 'default', id: '', name: '默认规则' });
  assert.deepEqual(choices.rules.mine, [{ kind: 'mine', id: 'd1', name: '快攻' }]);
  assert.deepEqual(choices.rules.favorites, [{ kind: 'favorite', id: 'f1', name: '收藏甲' }]);
});

test('没有默认规则时列表不可用', () => {
  assert.equal(playerRoomDefaultRule(rules, ''), null);
  assert.equal(playerRoomRuleChoices({ defaultRule: null, uid: 3, drafts: [], favorites: [] }).defaultRuleReady, false);
});

test('只有房主能改房间规则，内测资格不再起作用', () => {
  assert.deepEqual(
    resolveSettingsRuleChange({ isHost: false, requestedKind: 'mine', requestedId: 'd1', currentKind: 'default', currentId: '' }),
    { change: false },
  );
  assert.deepEqual(
    resolveSettingsRuleChange({ isHost: true, requestedKind: 'mine', requestedId: 'd1', currentKind: 'default', currentId: '' }),
    { change: true },
  );
  assert.deepEqual(
    resolveSettingsRuleChange({ isHost: true, requestedKind: 'default', requestedId: '', currentKind: 'default', currentId: '' }),
    { change: false },
  );
});
```

- [ ] **Step 2: Run test to verify it fails**

Run from `server\`:

```powershell
node --test playerRoomRules.test.js
```

Expected: FAIL because `playerRoomRuleChoices` and `resolveSettingsRuleChange` are not exported.

- [ ] **Step 3: Write minimal implementation**

Keep `betaAccessOf` and `playerRoomDefaultRule`. Replace the rest of `server/playerRoomRules.js` with:

```javascript
export function betaAccessOf(user) {
  return !!(user && user.betaAccess === true);
}

export function playerRoomDefaultRule(ruleSets, defaultRuleId) {
  const id = String(defaultRuleId || '');
  if (!id) return null;
  return (Array.isArray(ruleSets) ? ruleSets : []).find((item) => item && String(item.id) === id) || null;
}

export function playerRoomRuleChoices({ defaultRule, drafts, favorites, uid }) {
  const self = Number(uid);
  return {
    defaultRuleReady: !!defaultRule,
    rules: {
      default: { kind: 'default', id: '', name: '默认规则' },
      mine: (Array.isArray(drafts) ? drafts : [])
        .filter((row) => Number(row.ownerUid) === self)
        .map((row) => ({ kind: 'mine', id: String(row.id), name: String(row.name || '未命名规则') })),
      favorites: (Array.isArray(favorites) ? favorites : [])
        .filter((row) => Number(row.ownerUid) === self)
        .map((row) => ({ kind: 'favorite', id: String(row.id), name: String(row.name || '未命名规则') })),
    },
  };
}

export function resolveSettingsRuleChange({ isHost, requestedKind, requestedId, currentKind, currentId }) {
  if (!isHost) return { change: false };
  const nextKind = String(requestedKind || currentKind || 'default');
  const nextId = String(requestedId || '');
  const prevKind = String(currentKind || 'default');
  const prevId = String(currentId || '');
  if (nextKind === prevKind && nextId === prevId) return { change: false };
  return { change: true };
}
```

Delete `playerRoomRuleOptions`、`resolveCreateRoomRuleId`、`resolveSettingsRuleId`。房间模块在 Task 5 改调用点。

- [ ] **Step 4: Run test to verify it passes**

Run from `server\`:

```powershell
node --test playerRoomRules.test.js
```

Expected: PASS

---

### Task 3: 规则表和读写

**Files:**
- Modify: `server/db/index.js`
- Modify: `server/workshopStore.test.js`

**Interfaces:**
- Consumes: 无
- Produces:
  - `ensureWorkshopRuleTables(database)`
  - `loadWorkshopRuleDrafts()`
  - `saveWorkshopRuleDraft(draft)` 其中 `draft.rule` 为规则对象
  - `deleteWorkshopRuleDraft(id)`
  - `loadWorkshopRuleVersions()`
  - `insertWorkshopRuleVersion(row)` 其中 `row.rule` 为规则对象
  - `loadWorkshopRuleFavorites()`
  - `saveWorkshopRuleFavorite(row)`
  - `deleteWorkshopRuleFavorite(id)`
  - 启动时在 `ensureWorkshopTables(db)` 之后调用 `ensureWorkshopRuleTables(db)`

- [ ] **Step 1: Write the failing test**

Append to `server/workshopStore.test.js`:

```javascript
import { ensureWorkshopRuleTables } from './db/index.js';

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
});
```

Keep the existing map table test. Add the new import next to the current `ensureWorkshopTables` import.

- [ ] **Step 2: Run test to verify it fails**

Run from `server\`:

```powershell
node --test workshopStore.test.js
```

Expected: FAIL because `ensureWorkshopRuleTables` is not exported.

- [ ] **Step 3: Write minimal implementation**

In `server/db/index.js`, after `ensureWorkshopTables`, add `ensureWorkshopRuleTables` that creates:

```sql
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
```

Call `ensureWorkshopRuleTables(db)` immediately after `ensureWorkshopTables(db)`.

Add these functions next to the map workshop loaders, same SQL shape, with `payload` holding the rule JSON:

- `loadWorkshopRuleDrafts` selects `id, owner_uid, name, payload, listed, latest_version, updated_at` from `workshop_rule_drafts` and returns `{ id, ownerUid, name, rule, listed, latestVersion, updatedAt }`.
- `saveWorkshopRuleDraft(draft)` upserts those columns; `payload` is `JSON.stringify(draft.rule || {})`; `listed` is `1` only when `draft.listed === true`.
- `deleteWorkshopRuleDraft(id)` deletes by id.
- `loadWorkshopRuleVersions` returns `{ draftId, version, rule, publishedAt }`.
- `insertWorkshopRuleVersion(row)` inserts `draftId`, `version`, `JSON.stringify(row.rule || {})`, `publishedAt`.
- `loadWorkshopRuleFavorites` returns `{ id, ownerUid, sourceDraftId, sourceVersion, authorUid, authorName, name, rule, createdAt }`.
- `saveWorkshopRuleFavorite(row)` inserts those fields, `payload` is `JSON.stringify(row.rule || {})`.
- `deleteWorkshopRuleFavorite(id)` deletes by id.

- [ ] **Step 4: Run test to verify it passes**

Run from `server\`:

```powershell
node --test workshopStore.test.js
```

Expected: PASS

This test imports `db/index.js` and may migrate the live local database. That is acceptable; do not point it at another machine.

---

### Task 4: 工坊规则 HTTP

**Files:**
- Modify: `server/features/workshop.js`
- Modify: `server/workshopHttp.test.js`

**Interfaces:**
- Consumes: Task 1 纯函数；Task 3 读写函数；`api.getMatchSettings` 或房间模块已有的默认规则读取。若工坊模块拿不到默认规则，在 `/* BEGIN API */` 增加 `playerRoomDefaultRuleSet()`，由房间模块登记，工坊只调用 `api.playerRoomDefaultRuleSet()`。
- Produces:
  - `api.workshopRuleDrafts()`
  - `api.workshopRuleFavorites()`
  - HTTP 路径与规格一致
  - 新建稿：没有默认规则时 `400` `{ error: '请先到管理后台指定自创房间规则' }`
  - 超过 20 套：`最多保存 20 套规则`
  - 名称错误用 Task 1 的中文
  - 新建时 `rule` 底稿来自默认规则的 `fixed`、`cityLevels`、`buildings`、`match`，`name` 用请求名，不含 `mapId`、不含 `hiddenFromPlayers`

- [ ] **Step 1: Write the failing test**

Append to `server/workshopHttp.test.js`:

```javascript
test('工坊规则接口路径齐全', () => {
  const source = fs.readFileSync(new URL('./features/workshop.js', import.meta.url), 'utf8');
  assert.match(source, /\/api\/workshop\/rules\/mine/);
  assert.match(source, /\/api\/workshop\/rules\/warehouse/);
  assert.match(source, /\/api\/workshop\/rules\/favorites/);
  assert.match(source, /\/api\/workshop\/rules/);
  assert.match(source, /workshopRuleDrafts/);
  assert.match(source, /最多保存 20 套规则/);
  assert.match(source, /请先到管理后台指定自创房间规则/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run from `server\`:

```powershell
node --test workshopHttp.test.js
```

Expected: FAIL, source does not match `/api/workshop/rules/mine`.

- [ ] **Step 3: Write minimal implementation**

In `server/features/workshop.js`:

1. Import rule store functions and Task 1 helpers.
2. Export `workshopRuleDrafts` and `workshopRuleFavorites` in `/* BEGIN API */`.
3. Handle `/api/workshop/rules` before the final 404. Mirror the map handlers:
   - `GET mine/warehouse/favorites`
   - `POST /api/workshop/rules` creates `rdraft-...`
   - `GET/PUT/DELETE /api/workshop/rules/:id`
   - `POST .../publish` and `.../unpublish`
   - `POST /api/workshop/rules/:id/favorite`
   - `DELETE /api/workshop/rules/favorites/:id`
   - `GET /api/workshop/rules/warehouse/:id`
4. `PUT` body is `{ token, name, fixed, cityLevels, buildings, match }`. Ignore `mapId` and `hiddenFromPlayers`.
5. Existing map routes stay unchanged. `handleHttp` still claims prefix `/api/workshop`.

Normalize saved rule as:

```javascript
function normalizeWorkshopRule(body, fallback, name) {
  return {
    name,
    fixed: body && body.fixed !== undefined ? body.fixed : (fallback && fallback.fixed) || null,
    cityLevels: Array.isArray(body && body.cityLevels) ? body.cityLevels : ((fallback && fallback.cityLevels) || []),
    buildings: body && body.buildings !== undefined ? body.buildings : ((fallback && fallback.buildings) || []),
    match: body && body.match !== undefined ? body.match : ((fallback && fallback.match) || null),
  };
}
```

If `api.normalizeConfig` exists, run `fixed` through it before save.

- [ ] **Step 4: Run test to verify it passes**

Run from `server\`:

```powershell
node --test workshopHttp.test.js
```

Expected: PASS

Restart the local service after this task if later browser checks need the new routes. Do not restart the test server.

---

### Task 5: 创建房间和房间设置改用玩家规则

**Files:**
- Modify: `server/features/rooms.js`
- Create: `server/playerRoomRulePick.test.js`
- Modify: `server/betaAccessHttp.test.js`
- Modify: `server/features/workshop.js` only if Task 4 still needs `api.playerRoomDefaultRuleSet`

**Interfaces:**
- Consumes: `playerRoomRuleChoices`、`resolveSettingsRuleChange`、`resolvePlayerRoomRule`、`api.workshopRuleDrafts`、`api.workshopRuleFavorites`
- Produces:
  - `GET /api/player-room-options` 返回 `defaultRuleReady` 和 `rules: { default, mine, favorites }`，不再返回后台全部规则
  - `POST /api/player-rooms` 读取 `ruleKind`、`ruleId`
  - `room-settings` 读取 `ruleKind`、`ruleId`
  - `roomCreationConfigFromRule(rule, map)` 用传入规则对象打快照，不再要求规则在 `ruleSets` 里
  - 官方匹配/排位/教学/后台开房仍走 `roomCreationConfig(ruleId, map)` 查 `ruleSets`

- [ ] **Step 1: Write the failing test**

Create `server/playerRoomRulePick.test.js`:

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('创建房间选项返回三组玩家规则', () => {
  const source = fs.readFileSync(new URL('./features/rooms.js', import.meta.url), 'utf8');
  assert.match(source, /playerRoomRuleChoices/);
  assert.match(source, /workshopRuleDrafts/);
  assert.match(source, /workshopRuleFavorites/);
  assert.match(source, /ruleKind/);
  assert.match(source, /resolvePlayerRoomRule/);
  assert.match(source, /roomCreationConfigFromRule/);
  assert.doesNotMatch(source, /playerRoomRuleOptions\(ruleSets, betaAccess\)/);
});

test('房间设置按房主改规则，不再看内测资格', () => {
  const source = fs.readFileSync(new URL('./features/rooms.js', import.meta.url), 'utf8');
  assert.match(source, /resolveSettingsRuleChange/);
  assert.doesNotMatch(source, /betaAccess: betaAccessOf\(hostUser/);
});
```

Update `server/betaAccessHttp.test.js` last two tests so they no longer require `playerRoomRuleOptions` or 「只有内测房主能改规则」:

```javascript
test('创建房间选项和开房改走默认规则与工坊规则', () => {
  const source = fs.readFileSync(new URL('./features/rooms.js', import.meta.url), 'utf8');
  assert.match(source, /from '\.\.\/playerRoomRules\.js'/);
  assert.match(source, /playerRoomRuleChoices/);
  assert.match(source, /defaultRuleReady/);
  assert.match(source, /playerRoomRuleId/);
});

test('房间设置由房主改规则', () => {
  const source = fs.readFileSync(new URL('./features/rooms.js', import.meta.url), 'utf8');
  assert.match(source, /resolveSettingsRuleChange/);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run from `server\`, one file at a time:

```powershell
node --test playerRoomRulePick.test.js
```

```powershell
node --test betaAccessHttp.test.js
```

Expected: FAIL on missing `playerRoomRuleChoices` / `ruleKind`.

- [ ] **Step 3: Write minimal implementation**

In `server/features/rooms.js`:

1. Import `resolvePlayerRoomRule` from `../workshopRules.js`.
2. Import `playerRoomRuleChoices` and `resolveSettingsRuleChange`. Stop importing `playerRoomRuleOptions`、`resolveCreateRoomRuleId`、`resolveSettingsRuleId`.
3. Split snapshot:

```javascript
function roomCreationConfigFromRule(rule, map) {
  const base = snapshotRoomConfig();
  if (!rule || !map) return null;
  const fixed = normalizeConfig(rule.fixed, base.fixed);
  const cityLevels = normalizeCityLevelDefaults(rule.cityLevels, normalizeCityLevels(map.levels), fixed.startTroops);
  const runtime = {
    ...base.runtime,
    scheme: api.lockSchemeCooldowns(normalizeSchemeConfig(fixed.scheme, base.runtime.scheme, fixed.daySeconds), fixed.scheme),
    buildings: api.normalizeRuleBuildings(rule.buildings),
  };
  return {
    ruleId: rule.id,
    ruleLabel: rule.ruleLabel || `规则「${rule.name}」`,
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

function roomCreationConfig(ruleId, map) {
  const ruleSet = ruleId && ruleId !== 'template'
    ? ruleSets.find((item) => item.id === String(ruleId))
    : null;
  if (ruleId && ruleId !== 'template' && !ruleSet) return null;
  if (!ruleSet || !map) return null;
  return roomCreationConfigFromRule(ruleSet, map);
}
```

Keep the rest of the existing return fields that `addRoom` needs (`runtime` inside `config`). Read the current `roomCreationConfig` return and copy every field `addRoom` and later room start still use.

4. Player-room-options:

```javascript
const defaultRule = playerRoomDefaultRule(ruleSets, defaultRuleId);
const choices = playerRoomRuleChoices({
  defaultRule,
  uid: acc.uid,
  drafts: typeof api.workshopRuleDrafts === 'function' ? api.workshopRuleDrafts() : [],
  favorites: typeof api.workshopRuleFavorites === 'function' ? api.workshopRuleFavorites() : [],
});
```

Return `rules: choices.rules`. Keep `maps` as now. `betaAccess` may still be returned; the hall no longer uses it to hide rules.

5. Create room: `resolvePlayerRoomRule({ uid, kind: body.ruleKind, id: body.ruleId, defaultRule, drafts, favorites })`. Then `roomCreationConfigFromRule({ ...picked.rule, id: picked.ruleId, name: picked.rule.name, ruleLabel: picked.ruleLabel }, picked.map)`.

6. Room settings: if host and `resolveSettingsRuleChange` says change, resolve the requested kind/id the same way and rebuild from `room.fixedMap`. Store `room.ruleKind` and `room.ruleSourceId` so the settings dialog can reselect. Non-host messages ignore rule fields.

7. Register `api.playerRoomDefaultRuleSet` if Task 4 needs it:

```javascript
playerRoomDefaultRuleSet() {
  return playerRoomDefaultRule(ruleSets, getMatchSettings().playerRoomRuleId);
},
```

- [ ] **Step 4: Run tests to verify they pass**

Run from `server\`, one file at a time:

```powershell
node --test playerRoomRulePick.test.js
```

```powershell
node --test betaAccessHttp.test.js
```

```powershell
node --test playerRoomRules.test.js
```

Expected: PASS

---

### Task 6: 后台只读查看玩家规则

**Files:**
- Modify: `server/features/admin.js`
- Modify: `server/workshopHttp.test.js`

**Interfaces:**
- Consumes: `api.workshopRuleDrafts()`，`api.findUserByUid`
- Produces:
  - `GET /api/admin/workshop-rules` → `{ ok: true, rules: [{ id, ownerUid, authorName, name, listed, latestVersion, updatedAt }] }`
  - `GET /api/admin/workshop-rules/:id` → `{ ok: true, rule: draft }`
  - 不提供 PUT/DELETE

- [ ] **Step 1: Write the failing test**

Append to `server/workshopHttp.test.js`:

```javascript
test('后台可以只读列出玩家规则', () => {
  const source = fs.readFileSync(new URL('./features/admin.js', import.meta.url), 'utf8');
  assert.match(source, /\/workshop-rules/);
  assert.match(source, /workshopRuleDrafts/);
  assert.doesNotMatch(source, /workshop-rules[\s\S]{0,200}method === 'PUT'/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run from `server\`:

```powershell
node --test workshopHttp.test.js
```

Expected: FAIL, admin source has no `/workshop-rules`.

- [ ] **Step 3: Write minimal implementation**

In `server/features/admin.js` HTTP handler, after admin session check, add GET handlers. List rows from `api.workshopRuleDrafts()`. Author name uses the same `api.findUserByUid` pattern as workshop warehouse. Unknown id returns 404 `{ error: '规则不存在' }`. Do not write drafts.

- [ ] **Step 4: Run test to verify it passes**

Run from `server\`:

```powershell
node --test workshopHttp.test.js
```

Expected: PASS

---

### Task 7: 抽出共用规则编辑器

**Files:**
- Create: `client/rule-editor.html`
- Create: `client/js/ruleEditorCore.js`
- Create: `client/css/rule-editor.css`
- Create: `client/js/ruleEditorCore.test.js`
- Modify: `client/admin/index.html`
- Modify: `client/admin/admin.js`
- Modify: `client/admin/admin.css`

**Interfaces:**
- Consumes: 后台现有 `#view-ruleEdit`、`readRulesForm`、`readRuleCityLevels`、`readRuleBuildings`、`readMatchForm`、填表函数
- Produces:
  - `createRuleEditor({ root, allowHiddenFromPlayers }) -> { load(rule), read(), setMode('edit'|'view') }`
  - `read()` 返回 `{ name, config, cityLevels, buildings, match, hiddenFromPlayers }`
  - 工坊调用时 `allowHiddenFromPlayers: false`，markup 不渲染 `#ruleHiddenFromPlayers`
  - 后台调用时 `allowHiddenFromPlayers: true`

- [ ] **Step 1: Write the failing test**

Create `client/js/ruleEditorCore.test.js`:

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('共用规则编辑器 markup 含后台页签，工坊稿不含对玩家不可见', () => {
  const html = fs.readFileSync(new URL('../rule-editor.html', import.meta.url), 'utf8');
  assert.match(html, /data-rule-tab="economy"/);
  assert.match(html, /data-rule-tab="city"/);
  assert.match(html, /data-rule-tab="building"/);
  assert.match(html, /data-rule-tab="battle"/);
  assert.match(html, /data-rule-entry="scheme-main"/);
  assert.match(html, /data-rule-tab="faction"/);
  assert.match(html, /data-rule-tab="people"/);
  assert.match(html, /id="ruleSetNameInput"/);
  assert.match(html, /maxlength="12"/);
});

test('规则编辑核心可按开关隐藏对玩家不可见', () => {
  const js = fs.readFileSync(new URL('./ruleEditorCore.js', import.meta.url), 'utf8');
  assert.match(js, /export function createRuleEditor/);
  assert.match(js, /allowHiddenFromPlayers/);
  assert.match(js, /readRulesForm|function read\(/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run from repo root:

```powershell
node --test client/js/ruleEditorCore.test.js
```

Expected: FAIL, `client/rule-editor.html` missing.

- [ ] **Step 3: Write minimal implementation**

1. Copy `#view-ruleEdit` inner editor from `client/admin/index.html` into `client/rule-editor.html`. Keep ids used by the form. Do not copy 导入规则、复制、编辑锁。`#ruleHiddenFromPlayers` 留在 markup 里，由 `allowHiddenFromPlayers` 决定显示。
2. Move rule form fill/read/tab switching from `client/admin/admin.js` into `client/js/ruleEditorCore.js`. Keep function names the moved code already uses, but query inside `root`.
3. Move rule editor CSS selectors from `client/admin/admin.css` into `client/css/rule-editor.css`. Admin page links the new stylesheet. Leave unrelated admin layout in `admin.css`.
4. Admin `index.html` `#view-ruleEdit` keeps the page chrome（返回规则列表、保存规则）and loads the shared markup into a container, or keeps the same ids if the shared file is inlined at build-less runtime by fetching `/rule-editor.html`. Prefer fetch/inject so there is one copy of the form.
5. `saveRuleSet` in admin still POSTs `/api/admin/rule-sets` using `editor.read()`.

Do not change official rule save semantics except reading through the shared editor.

- [ ] **Step 4: Run test to verify it passes**

Run from repo root:

```powershell
node --test client/js/ruleEditorCore.test.js
```

Expected: PASS

Also open local admin 游戏规则, create or edit one official rule, save, and confirm the form still fills. Local service only.

---

### Task 8: 电脑工坊新建弹窗和规则栏

**Files:**
- Modify: `client/hall.html`
- Modify: `client/css/style.css`
- Modify: `client/js/modules/workshop.js`
- Modify: `client/js/workshopEntry.test.js`

**Interfaces:**
- Consumes: Task 4 HTTP；Task 7 `createRuleEditor`
- Produces: 电脑工坊新建弹窗、地图/规则两栏、规则编辑保存发布下架删除收藏

- [ ] **Step 1: Write the failing test**

Append to `client/js/workshopEntry.test.js`:

```javascript
test('电脑工坊新建弹出新建地图和新建规则', () => {
  const html = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  assert.match(html, /id="workshopNewModal"/);
  assert.match(html, /id="workshopNewMapBtn"[^>]*>新建地图</);
  assert.match(html, /id="workshopNewRuleBtn"[^>]*>新建规则</);
  const js = fs.readFileSync(new URL('./modules/workshop.js', import.meta.url), 'utf8');
  assert.match(js, /workshopNewModal/);
  assert.match(js, /\/api\/workshop\/rules/);
  assert.doesNotMatch(js, /ruleHiddenFromPlayers/);
});

test('工坊公共仓库我的收藏分成地图和规则', () => {
  const html = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const page = html.slice(html.indexOf('id="workshopPage"'), html.indexOf('id="roomPickerHint"'));
  assert.match(page, /id="workshopKindMapBtn"/);
  assert.match(page, /id="workshopKindRuleBtn"/);
  assert.match(page, /id="workshopRuleEditor"/);
  assert.match(page, /id="workshopRuleSummary"/);
});
```

Keep the mobile test unchanged.

- [ ] **Step 2: Run test to verify it fails**

Run from repo root:

```powershell
node --test client/js/workshopEntry.test.js
```

Expected: FAIL, `#workshopNewModal` missing.

- [ ] **Step 3: Write minimal implementation**

In `client/hall.html` `#workshopPage`:

- Add `#workshopNewModal` with 新建地图、新建规则、取消.
- Add kind buttons `#workshopKindMapBtn`「地图」、`#workshopKindRuleBtn`「规则」.
- Add `#workshopRuleSummary` in the preview pane for rules.
- Add `#workshopRuleEditor` container. On first open, fetch `/rule-editor.html` and inject it, then `createRuleEditor({ root, allowHiddenFromPlayers: false })`.
- Link `/css/rule-editor.css`.

In `workshop.js`:

- `#workshopNewBtn` opens the modal instead of `createDraft()`.
- 新建地图 still prompts for a map name and calls existing `createDraft` body.
- 新建规则 `POST /api/workshop/rules` with `{ token, name }` after `window.prompt('新规则名称', '未命名规则')`. Name slice 12.
- `kind` state `'map' | 'rule'`, default `'map'`.
- Load `/api/workshop/rules/mine|warehouse|favorites` when kind is rule.
- Empty copy: 「还没有保存的规则。」「公共仓库还没有规则。」「还没有收藏规则。」
- Mine + rule opens `#workshopRuleEditor`. Warehouse/favorites show summary text from rule name, author, version, and a short dump of start money/food if present.
- Save/publish/unpublish/delete/favorite call the rule routes when kind is rule.
- Back button closes rule editor the same way as the map editor.
- Mobile path still toasts 「请到电脑打开创意工坊」.

CSS: kind buttons in a row above the list; rule editor fills the browse area.

- [ ] **Step 4: Run test to verify it passes**

Run from repo root:

```powershell
node --test client/js/workshopEntry.test.js
```

Expected: PASS

---

### Task 9: 创建房间和房间设置选规则

**Files:**
- Modify: `client/hall.html`
- Modify: `client/js/modules/roomPicker.js`
- Modify: `client/js/betaAccessUi.test.js`

**Interfaces:**
- Consumes: Task 5 `rules: { default, mine, favorites }`
- Produces: 所有玩家看见游戏规则；提交 `ruleKind` 和 `ruleId`；房间设置房主可改

- [ ] **Step 1: Write the failing test**

Replace the last test in `client/js/betaAccessUi.test.js` with:

```javascript
test('创建房间和房间设置显示默认规则、我的规则和收藏规则', () => {
  const html = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  assert.match(html, /id="createRoomRuleField"/);
  assert.match(html, /id="roomSettingsRuleField"/);
  assert.doesNotMatch(html, /游戏规则只对开启内测资格的房主显示/);
  const js = fs.readFileSync(new URL('./modules/roomPicker.js', import.meta.url), 'utf8');
  assert.match(js, /ruleKind/);
  assert.match(js, /默认规则/);
  assert.match(js, /rules\.mine|data\.rules/);
  assert.doesNotMatch(js, /ruleField.hidden = !createRoomBetaAccess/);
});
```

Keep the admin beta tests.

- [ ] **Step 2: Run test to verify it fails**

Run from repo root:

```powershell
node --test client/js/betaAccessUi.test.js
```

Expected: FAIL, roomPicker still hides the rule field unless beta.

- [ ] **Step 3: Write minimal implementation**

In `client/hall.html`:

- `#createRoomRuleField` 去掉 `hidden`，或打开弹窗后始终显示。
- `#createRoomRuleNote` 改为「可选默认规则、自己保存的规则和收藏的规则」。
- `#roomSettingsNote` 改为「人数和模式所有人都可以查看，只有房主可以修改。房主可以改游戏规则。」

In `roomPicker.js`:

- `fillCreateRoomOptions` always shows the rule field when `defaultRuleReady`.
- Fill `#createRoomRule` with optgroups: 默认规则、我的规则、我的收藏. Option value is `${kind}:${id}`.
- Submit `ruleKind` and `ruleId` parsed from that value. Default is `default` and `''`.
- `openRoomSettings`: host sees the same three groups. Save sends `ruleKind` and `ruleId`.
- Stop using `createRoomBetaAccess` to hide rules. `createRoomBetaAccess` may remain unused.

- [ ] **Step 4: Run test to verify it passes**

Run from repo root:

```powershell
node --test client/js/betaAccessUi.test.js
```

Expected: PASS

---

### Task 10: 后台玩家规则只读列表

**Files:**
- Modify: `client/admin/index.html`
- Modify: `client/admin/admin.js`
- Create: `client/js/adminWorkshopRules.test.js`

**Interfaces:**
- Consumes: Task 6 GET `/api/admin/workshop-rules`
- Produces: 游戏规则页下方只读列表，点开用共用编辑器 `setMode('view')`

- [ ] **Step 1: Write the failing test**

Create `client/js/adminWorkshopRules.test.js`:

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('后台游戏规则页能只读查看玩家规则', () => {
  const html = fs.readFileSync(new URL('../admin/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="workshopRulesList"/);
  assert.match(html, /玩家规则/);
  const js = fs.readFileSync(new URL('../admin/admin.js', import.meta.url), 'utf8');
  assert.match(js, /\/workshop-rules/);
  assert.match(js, /workshopRulesList/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run from repo root:

```powershell
node --test client/js/adminWorkshopRules.test.js
```

Expected: FAIL, `#workshopRulesList` missing.

- [ ] **Step 3: Write minimal implementation**

In `#view-rules`, below the official list, add:

```html
<div class="panel">
  <h3>玩家规则</h3>
  <div class="rule-card-grid" id="workshopRulesList"></div>
  <p class="status-line">这里只能查看玩家在创意工坊保存的规则，不能修改。</p>
</div>
```

On opening 游戏规则, `GET /api/admin/workshop-rules`. Clicking a card `GET /api/admin/workshop-rules/:id`, open the shared editor in view mode, hide 保存规则. Back returns to the list. Do not call PUT/DELETE for these ids.

- [ ] **Step 4: Run test to verify it passes**

Run from repo root:

```powershell
node --test client/js/adminWorkshopRules.test.js
```

Expected: PASS

---

### Task 11: 回归和界面确认

**Files:**
- Modify: any test still expecting beta-only rule lists or prompt-only 新建
- Test: files listed below

**Interfaces:**
- Consumes: Tasks 1–10
- Produces: 本地服务上的可点流程

- [ ] **Step 1: Run the related tests one file at a time**

From `server\`:

```powershell
node --test workshopRules.test.js
```

```powershell
node --test playerRoomRules.test.js
```

```powershell
node --test workshopStore.test.js
```

```powershell
node --test workshopHttp.test.js
```

```powershell
node --test playerRoomRulePick.test.js
```

```powershell
node --test betaAccessHttp.test.js
```

```powershell
node --test workshopMaps.test.js
```

From repo root:

```powershell
node --test client/js/ruleEditorCore.test.js
```

```powershell
node --test client/js/workshopEntry.test.js
```

```powershell
node --test client/js/betaAccessUi.test.js
```

```powershell
node --test client/js/adminWorkshopRules.test.js
```

Expected: each PASS. If an older test still asserts 内测房主看到全部后台规则, update that assertion to the new list.

- [ ] **Step 2: Restart the local service**

Restart only the Node process on this LAN machine. Do not touch the test server.

- [ ] **Step 3: Browser check on the local hall**

Open `http://192.168.9.116:3000` if that is still the LAN address; otherwise use the address printed by the local service.

1. 设置 → 创意工坊 → 新建，看到新建地图和新建规则。
2. 新建规则，改一个数值，保存，发布。
3. 公共仓库规则栏能看到该规则并收藏。
4. 创建房间能选默认规则、自己的规则、收藏的规则，列表里没有其他后台规则名。
5. 管理后台游戏规则页能只读打开这套玩家规则，保存按钮不可用。

If a step fails, fix it and rerun the matching test plus the browser step.

---
