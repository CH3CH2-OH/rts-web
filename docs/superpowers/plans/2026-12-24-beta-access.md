# 内测资格与自创房间默认规则 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 管理后台给玩家开关默认关闭的内测资格；普通玩家自创房间一律用房间管理指定的自创房间规则且看不到游戏规则；只有内测房主能看见全部规则并把地图绑到另一套规则。

**Architecture:** 规则可见性和开房选用哪套规则放在纯函数 `server/playerRoomRules.js`。账号 `betaAccess` 和 `match_settings.playerRoomRuleId` 只在 `server/db/index.js` 读写。后台模块保存内测资格和自创房间规则。房间模块在创建房间选项、创建房间、房间设置里调用纯函数。客户端改玩家管理、房间管理和大厅创建房间/房间设置。

**Tech Stack:** Node.js ES modules、`node:test`、现有 SQLite、现有管理后台和游戏大厅。

## Global Constraints

- 规格是 `docs/superpowers/specs/2026-12-24-beta-access-design.md`。
- 匹配、排位、教学、后台创建空房间的规则和地图仍由管理后台控制。
- 进房后仍不能换地图。
- 玩家大厅不显示内测资格。
- 不新开管理后台标签页。匹配房间规则和排位房间规则仍留在房间管理。
- 内测资格默认关闭。已有账号补列后全部为关闭。
- 自创房间规则可以是「对玩家不可见」的规则。普通玩家仍用它开房，但看不到规则名，也不能改成别的规则。
- 没有有效自创房间规则时，玩家不能创建房间，提示「请先到管理后台指定自创房间规则」。
- 普通玩家提交其他规则编号时，服务器忽略并仍用自创房间默认规则开房。
- 房间设置里的「游戏规则」只对开启内测资格的房主显示。
- 模块之间不互相 import。`server/index.js` 只登记已有模块，这次不新增功能模块。`/api/admin` 仍只由后台模块认领。
- 界面称呼：游戏大厅、创建房间、房间设置、玩家管理、房间管理。
- 测试在 PowerShell 里一条一条跑，不把多个文件交给同一次 `node --test`。服务端工作目录是 `server\`，客户端测试工作目录是仓库根目录。
- 不提交，除非用户明确要求。

## File Structure

- Create: `server/playerRoomRules.js` — 内测资格判断、规则列表、创建房间选用规则、房间设置是否改规则。
- Create: `server/playerRoomRules.test.js` — 上面这些纯函数。
- Modify: `server/db/index.js` — `users.beta_access`、`match_settings.player_room_rule_id`，账号和匹配设置读写带上新字段。
- Create: `server/betaAccessStore.test.js` — 内存库补列，默认关闭、默认空规则编号。
- Modify: `server/features/accounts.js` — 新账号 `betaAccess: false`。
- Modify: `server/features/admin.js` — 玩家详情带 `betaAccess`；`POST /players/:uid/beta` 开关资格；保存服务器房间规则时写入 `playerRoomRuleId`。
- Modify: `server/features/rooms.js` — 创建房间选项、创建房间、房间设置按内测资格和默认规则执行；大厅状态带当前玩家 `betaAccess`。
- Create: `server/betaAccessHttp.test.js` — 后台和房间源码约束。
- Modify: `client/admin/index.html`、`client/admin/admin.js` — 玩家基础属性开关；房间管理增加自创房间规则。
- Modify: `client/hall.html`、`client/js/modules/roomPicker.js` — 按资格显示或隐藏游戏规则。
- Create: `client/js/betaAccessUi.test.js` — 大厅和管理后台源码检查。

---

### Task 1: 自创房间规则纯函数

**Files:**
- Create: `server/playerRoomRules.js`
- Test: `server/playerRoomRules.test.js`

**Interfaces:**
- Consumes: 无
- Produces:
  - `betaAccessOf(user) -> boolean`
  - `playerRoomDefaultRule(ruleSets, defaultRuleId) -> object | null`
  - `playerRoomRuleOptions(ruleSets, betaAccess) -> array<{ id, name }>`
  - `resolveCreateRoomRuleId({ betaAccess, requestedRuleId, defaultRuleId, ruleSets }) -> { ruleId } | { error }`
  - `resolveSettingsRuleId({ betaAccess, isHost, requestedRuleId, currentRuleId, ruleSets }) -> { ruleId, change } | { error }`
  - 缺默认规则时 `error` 为 `请先到管理后台指定自创房间规则`
  - 内测玩家提交不存在的规则时 `error` 为 `该游戏规则不存在，无法创建房间`

- [ ] **Step 1: Write the failing test**

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  betaAccessOf,
  playerRoomDefaultRule,
  playerRoomRuleOptions,
  resolveCreateRoomRuleId,
  resolveSettingsRuleId,
} from './playerRoomRules.js';

const rules = [
  { id: 'open', name: '公开规则', hiddenFromPlayers: false },
  { id: 'secret', name: '内测规则', hiddenFromPlayers: true },
];

test('内测资格默认关闭，只有明确为 true 才算开启', () => {
  assert.equal(betaAccessOf(null), false);
  assert.equal(betaAccessOf({}), false);
  assert.equal(betaAccessOf({ betaAccess: false }), false);
  assert.equal(betaAccessOf({ betaAccess: true }), true);
});

test('普通玩家看不到规则列表，内测玩家看到全部规则', () => {
  assert.deepEqual(playerRoomRuleOptions(rules, false), []);
  assert.deepEqual(playerRoomRuleOptions(rules, true), [
    { id: 'open', name: '公开规则' },
    { id: 'secret', name: '内测规则' },
  ]);
});

test('没有默认规则时不能开房', () => {
  assert.equal(playerRoomDefaultRule(rules, ''), null);
  assert.deepEqual(
    resolveCreateRoomRuleId({ betaAccess: false, requestedRuleId: 'open', defaultRuleId: '', ruleSets: rules }),
    { error: '请先到管理后台指定自创房间规则' },
  );
});

test('普通玩家提交其他规则时仍用默认规则，默认规则可以是不可见规则', () => {
  assert.deepEqual(
    resolveCreateRoomRuleId({ betaAccess: false, requestedRuleId: 'open', defaultRuleId: 'secret', ruleSets: rules }),
    { ruleId: 'secret' },
  );
});

test('内测玩家可以用不可见规则开房，规则不存在则拒绝', () => {
  assert.deepEqual(
    resolveCreateRoomRuleId({ betaAccess: true, requestedRuleId: 'secret', defaultRuleId: 'open', ruleSets: rules }),
    { ruleId: 'secret' },
  );
  assert.deepEqual(
    resolveCreateRoomRuleId({ betaAccess: true, requestedRuleId: 'missing', defaultRuleId: 'open', ruleSets: rules }),
    { error: '该游戏规则不存在，无法创建房间' },
  );
});

test('只有内测房主能改房间规则', () => {
  assert.deepEqual(
    resolveSettingsRuleId({
      betaAccess: false, isHost: true, requestedRuleId: 'secret', currentRuleId: 'open', ruleSets: rules,
    }),
    { ruleId: 'open', change: false },
  );
  assert.deepEqual(
    resolveSettingsRuleId({
      betaAccess: true, isHost: false, requestedRuleId: 'secret', currentRuleId: 'open', ruleSets: rules,
    }),
    { ruleId: 'open', change: false },
  );
  assert.deepEqual(
    resolveSettingsRuleId({
      betaAccess: true, isHost: true, requestedRuleId: 'secret', currentRuleId: 'open', ruleSets: rules,
    }),
    { ruleId: 'secret', change: true },
  );
});
```

- [ ] **Step 2: Run test to verify it fails**

Run（工作目录 `server\`）: `node --test playerRoomRules.test.js`

Expected: FAIL，找不到 `./playerRoomRules.js`

- [ ] **Step 3: Write minimal implementation**

```javascript
export function betaAccessOf(user) {
  return !!(user && user.betaAccess === true);
}

export function playerRoomDefaultRule(ruleSets, defaultRuleId) {
  const id = String(defaultRuleId || '');
  if (!id) return null;
  return (Array.isArray(ruleSets) ? ruleSets : []).find((item) => item && String(item.id) === id) || null;
}

export function playerRoomRuleOptions(ruleSets, betaAccess) {
  if (!betaAccess) return [];
  return (Array.isArray(ruleSets) ? ruleSets : [])
    .filter((item) => item && item.id)
    .map((item) => ({
      id: String(item.id),
      name: String(item.name || '未命名规则').slice(0, 24),
    }));
}

export function resolveCreateRoomRuleId({ betaAccess, requestedRuleId, defaultRuleId, ruleSets }) {
  const fallback = playerRoomDefaultRule(ruleSets, defaultRuleId);
  if (!fallback) return { error: '请先到管理后台指定自创房间规则' };
  if (!betaAccess) return { ruleId: String(fallback.id) };
  const requested = String(requestedRuleId || '').trim() || String(fallback.id);
  const chosen = (Array.isArray(ruleSets) ? ruleSets : []).find((item) => item && String(item.id) === requested);
  if (!chosen) return { error: '该游戏规则不存在，无法创建房间' };
  return { ruleId: String(chosen.id) };
}

export function resolveSettingsRuleId({ betaAccess, isHost, requestedRuleId, currentRuleId, ruleSets }) {
  const current = String(currentRuleId || '');
  if (!isHost || !betaAccess) return { ruleId: current, change: false };
  const requested = String(requestedRuleId || current).trim();
  if (!requested || requested === current) return { ruleId: current, change: false };
  const chosen = (Array.isArray(ruleSets) ? ruleSets : []).find((item) => item && String(item.id) === requested);
  if (!chosen) return { error: '这套规则不能用' };
  return { ruleId: String(chosen.id), change: true };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run（工作目录 `server\`）: `node --test playerRoomRules.test.js`

Expected: PASS

- [ ] **Step 5: Commit**

这次不提交，除非用户明确要求。

---

### Task 2: 账号内测资格和自创房间规则编号

**Files:**
- Modify: `server/db/index.js`
- Modify: `server/features/accounts.js`
- Test: `server/betaAccessStore.test.js`

**Interfaces:**
- Consumes: 无
- Produces:
  - `ensureBetaAccessColumn(database)`：`users.beta_access INTEGER NOT NULL DEFAULT 0`，已有行保持 0
  - `ensurePlayerRoomRuleColumn(database)`：`match_settings.player_room_rule_id TEXT NOT NULL DEFAULT ''`
  - `loadAccounts()` 用户对象带 `betaAccess`
  - `saveAccounts()` 写入 `beta_access`
  - `getMatchSettings()` 返回 `playerRoomRuleId`
  - `saveMatchSettings()` 读写 `playerRoomRuleId`
  - 新注册账号 `betaAccess: false`

- [ ] **Step 1: Write the failing test**

```javascript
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
```

- [ ] **Step 2: Run test to verify it fails**

Run（工作目录 `server\`）: `node --test betaAccessStore.test.js`

Expected: FAIL，`ensureBetaAccessColumn` 未导出

- [ ] **Step 3: Write minimal implementation**

在 `server/db/index.js` 的 `CREATE TABLE IF NOT EXISTS users` 里，现有列之后不必强行改初始建表语句也可以，但新库要能落到补列逻辑。紧挨 `ensureTutorialColumn` 增加：

```javascript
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
```

在现有 users 补列块末尾调用 `ensureBetaAccessColumn(db)`。在 `ensureMatchMapColumns(db)` 之后调用 `ensurePlayerRoomRuleColumn(db)`。

`loadAccounts()` 读用户时增加：

```javascript
betaAccess: Number(row.beta_access) === 1,
```

`saveAccounts()` 的 INSERT 列清单加上 `beta_access`，对应值为 `user.betaAccess ? 1 : 0`。

`getMatchSettings()` 的 SELECT 加上 `player_room_rule_id`，返回值加上：

```javascript
playerRoomRuleId: row ? String(row.player_room_rule_id || '') : '',
```

`saveMatchSettings()` 的 INSERT/UPDATE 加上 `player_room_rule_id`，值为：

```javascript
String(current.playerRoomRuleId != null ? current.playerRoomRuleId : previous.playerRoomRuleId)
```

`server/features/accounts.js` 的 `createUser` 增加 `betaAccess: false`。

- [ ] **Step 4: Run test to verify it passes**

Run（工作目录 `server\`）: `node --test betaAccessStore.test.js`

Expected: PASS

再跑：`node --test tutorialFlag.test.js`

Expected: PASS

- [ ] **Step 5: Commit**

这次不提交，除非用户明确要求。

---

### Task 3: 后台开关内测资格并保存自创房间规则

**Files:**
- Modify: `server/features/admin.js`
- Test: `server/betaAccessHttp.test.js`

**Interfaces:**
- Consumes:
  - `getMatchSettings().playerRoomRuleId`
  - `saveMatchSettings({ ..., playerRoomRuleId })`
  - `user.betaAccess`
- Produces:
  - `playerDossier(user).betaAccess`
  - `POST /api/admin/players/:uid/beta`，body `{ betaAccess: boolean }`，返回 `{ player }`
  - `PUT /api/admin/match-room-rules` 同时接收 `playerRoomRuleId`；规则必须存在，可以是 `hiddenFromPlayers`

- [ ] **Step 1: Write the failing test**

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('后台玩家详情和内测资格接口带 betaAccess', () => {
  const source = fs.readFileSync(new URL('./features/admin.js', import.meta.url), 'utf8');
  assert.match(source, /betaAccess: user\.betaAccess === true/);
  assert.match(source, /players\\\/\(\\d\+\)\(\?:\\\/\(premium\|generals\|tokens\|restrictions\|tutorial\|delete\|beta\)\)\?/);
  assert.match(source, /action === 'beta'/);
  assert.match(source, /typeof body\.betaAccess !== 'boolean'/);
});

test('保存服务器房间规则时写入自创房间规则', () => {
  const source = fs.readFileSync(new URL('./features/admin.js', import.meta.url), 'utf8');
  assert.match(source, /playerRoomRuleId/);
  assert.match(source, /请选择自创房间使用的游戏规则/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run（工作目录 `server\`）: `node --test betaAccessHttp.test.js`

Expected: FAIL，源码还没有 `betaAccess` 和 `playerRoomRuleId`

- [ ] **Step 3: Write minimal implementation**

`playerDossier` 增加：

```javascript
betaAccess: user.betaAccess === true,
```

把玩家路由改成：

```javascript
const playerRoute = p.match(/^\/players\/(\d+)(?:\/(premium|generals|tokens|restrictions|tutorial|delete|beta))?$/);
```

在 `tutorial` 分支后增加：

```javascript
if (action === 'beta') {
  if (!body || typeof body.betaAccess !== 'boolean') {
    return sendJson(res, 400, { error: '请选择是否开启内测资格' });
  }
  user.betaAccess = body.betaAccess;
  api.saveAccounts();
  console.log(`[后台] ${adminUser} 把 ${user.name}(${uid}) 的内测资格改为${body.betaAccess ? '开启' : '关闭'}`);
  return sendJson(res, 200, { player: playerDossier(user) });
}
```

`PUT /match-room-rules` 在现有匹配、排位检查之后增加：

```javascript
const playerRoomRuleId = String((body && body.playerRoomRuleId) || '');
if (!playerRoomRuleId) return sendJson(res, 400, { error: '请选择自创房间使用的游戏规则' });
if (!ruleSets.find((item) => item.id === playerRoomRuleId)) {
  return sendJson(res, 400, { error: '自创房间的游戏规则不存在' });
}
```

`saveMatchSettings` 增加 `playerRoomRuleId`。日志补上自创房间规则编号。自创房间规则不检查地图，也不因为它 `hiddenFromPlayers` 而拒绝。

- [ ] **Step 4: Run test to verify it passes**

Run（工作目录 `server\`）: `node --test betaAccessHttp.test.js`

Expected: PASS

- [ ] **Step 5: Commit**

这次不提交，除非用户明确要求。

---

### Task 4: 创建房间和房间设置按内测资格执行

**Files:**
- Modify: `server/features/rooms.js`
- Modify: `server/betaAccessHttp.test.js`

**Interfaces:**
- Consumes:
  - `betaAccessOf`、`playerRoomRuleOptions`、`playerRoomDefaultRule`、`resolveCreateRoomRuleId`、`resolveSettingsRuleId`
  - `getMatchSettings().playerRoomRuleId`
  - `api.findAccount(token).betaAccess`
- Produces:
  - `GET /api/player-room-options` 返回 `betaAccess`、`defaultRuleReady`；普通玩家 `rules` 为空数组；内测玩家 `rules` 为全部规则，并返回 `defaultRuleId`
  - `POST /api/player-rooms` 用 `resolveCreateRoomRuleId` 决定规则；不再因为 `hiddenFromPlayers` 拒绝内测玩家
  - `onRoomSettings` 用 `resolveSettingsRuleId`；非内测房主改规则编号时保持原规则
  - 大厅 `lobbyPayload` 增加当前玩家 `betaAccess`

- [ ] **Step 1: Write the failing test**

在 `server/betaAccessHttp.test.js` 追加：

```javascript
test('创建房间选项和开房改走内测资格与默认规则', () => {
  const source = fs.readFileSync(new URL('./features/rooms.js', import.meta.url), 'utf8');
  assert.match(source, /from '\.\.\/playerRoomRules\.js'/);
  assert.match(source, /playerRoomRuleOptions/);
  assert.match(source, /resolveCreateRoomRuleId/);
  assert.match(source, /defaultRuleReady/);
  assert.match(source, /playerRoomRuleId/);
  assert.doesNotMatch(source, /这套规则对玩家不可见，无法创建房间/);
});

test('房间设置只有内测房主能改规则', () => {
  const source = fs.readFileSync(new URL('./features/rooms.js', import.meta.url), 'utf8');
  assert.match(source, /resolveSettingsRuleId/);
  assert.match(source, /betaAccessOf/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run（工作目录 `server\`）: `node --test betaAccessHttp.test.js`

Expected: FAIL，`rooms.js` 还没有这些符号

- [ ] **Step 3: Write minimal implementation**

`server/features/rooms.js` 增加：

```javascript
import {
  betaAccessOf,
  playerRoomDefaultRule,
  playerRoomRuleOptions,
  resolveCreateRoomRuleId,
  resolveSettingsRuleId,
} from '../playerRoomRules.js';
```

`lobbyPayload` 在现有字段旁增加：

```javascript
betaAccess: betaAccessOf(api.findAccount(p.token)),
```

如果当前玩家没有 `p.token`，用 `api.findUserByUid(p.uid)` 的 `user` 再算一次。以账号上的 `betaAccess` 为准。

`GET /api/player-room-options`：

```javascript
const betaAccess = betaAccessOf(acc);
const defaultRuleId = String(getMatchSettings().playerRoomRuleId || '');
const defaultRule = playerRoomDefaultRule(ruleSets, defaultRuleId);
sendJson(res, 200, {
  ok: true,
  betaAccess,
  defaultRuleReady: !!defaultRule,
  defaultRuleId: betaAccess ? defaultRuleId : '',
  rules: playerRoomRuleOptions(ruleSets, betaAccess),
  maps: { /* 保持现有三组地图 */ },
  modes: Object.entries(ROOM_MODE_LABELS).map(([id, name]) => ({ id, name })),
  ownedRoom: owned
    ? { id: owned.id, name: owned.name, phase: owned.state.phase, capacity: owned.fixed.capacity }
    : null,
});
```

`POST /api/player-rooms` 去掉：

```javascript
if (chosen && chosen.hiddenFromPlayers === true) {
  sendJson(res, 400, { ok: false, error: '这套规则对玩家不可见，无法创建房间' });
  return;
}
```

改成：

```javascript
const pickedRule = resolveCreateRoomRuleId({
  betaAccess: betaAccessOf(acc),
  requestedRuleId: String(body.ruleId || '').trim(),
  defaultRuleId: getMatchSettings().playerRoomRuleId,
  ruleSets,
});
if (pickedRule.error) {
  sendJson(res, 400, { ok: false, error: pickedRule.error });
  return;
}
const ruleId = pickedRule.ruleId;
```

后面继续用这个 `ruleId` 调用 `roomCreationConfig(ruleId, picked.map)`。

`onRoomSettings`：

```javascript
const hostUser = typeof api.findUserByUid === 'function' ? api.findUserByUid(p.uid) : null;
const pickedRule = resolveSettingsRuleId({
  betaAccess: betaAccessOf(hostUser && hostUser.user),
  isHost: Number(room.hostUid) === Number(p.uid),
  requestedRuleId: String((msg && msg.ruleId) || room.ruleId || '').trim(),
  currentRuleId: room.ruleId || '',
  ruleSets,
});
if (pickedRule.error) return send(p.ws, { t: 'toast', text: pickedRule.error });
let built = null;
if (pickedRule.change) {
  built = roomCreationConfig(pickedRule.ruleId, room.fixedMap);
  if (!built) return send(p.ws, { t: 'toast', text: '这套规则不能用' });
}
```

删掉原来的 `hiddenFromPlayers` 拒绝。人数和模式保存逻辑保持不变。

- [ ] **Step 4: Run test to verify it passes**

Run（工作目录 `server\`）: `node --test betaAccessHttp.test.js`

Expected: PASS

再跑：`node --test roomMapPick.test.js`

Expected: PASS

- [ ] **Step 5: Commit**

这次不提交，除非用户明确要求。

---

### Task 5: 管理后台界面

**Files:**
- Modify: `client/admin/index.html`
- Modify: `client/admin/admin.js`
- Test: `client/js/betaAccessUi.test.js`

**Interfaces:**
- Consumes: `player.betaAccess`、`matchSettings.playerRoomRuleId`、`POST /players/:uid/beta`、`PUT /match-room-rules`
- Produces: 玩家基础属性里的内测资格按钮；房间管理里的 `#playerRoomRuleSelect`

- [ ] **Step 1: Write the failing test**

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('房间管理可以指定自创房间规则', () => {
  const html = fs.readFileSync(new URL('../admin/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="playerRoomRuleSelect"/);
  assert.match(html, /自创房间规则/);
  const js = fs.readFileSync(new URL('../admin/admin.js', import.meta.url), 'utf8');
  assert.match(js, /playerRoomRuleSelect/);
  assert.match(js, /playerRoomRuleId/);
});

test('玩家基础属性可以开关内测资格', () => {
  const js = fs.readFileSync(new URL('../admin/admin.js', import.meta.url), 'utf8');
  assert.match(js, /内测资格/);
  assert.match(js, /开启内测资格/);
  assert.match(js, /关闭内测资格/);
  assert.match(js, /\/beta/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run（工作目录仓库根目录）: `node --test client/js/betaAccessUi.test.js`

Expected: FAIL，页面还没有自创房间规则和内测资格

- [ ] **Step 3: Write minimal implementation**

`client/admin/index.html` 房间管理「服务器创建房间」表单改成三列：

```html
<label class="shop-admin-field">自创房间规则
  <select id="playerRoomRuleSelect"></select>
</label>
<label class="shop-admin-field">匹配房间规则
  <select id="matchRoomRuleSelect"></select>
</label>
<label class="shop-admin-field">排位房间规则
  <select id="rankedRoomRuleSelect"></select>
</label>
```

说明文字补上：玩家自己创建房间时，默认使用这里的自创房间规则。没有内测资格的玩家看不到这套规则，也不能改。

`client/admin/admin.js`：

- `renderServerRoomRules` 增加 `fillServerRoomRuleSelect(el('playerRoomRuleSelect'), rules, settings.playerRoomRuleId || '')`
- `saveServerRoomRulesBtn` 的 body 增加 `playerRoomRuleId: el('playerRoomRuleSelect') ? el('playerRoomRuleSelect').value : ''`
- dirty 监听数组加上 `'playerRoomRuleSelect'`
- `renderPlayerAdminDetail` 的基础属性格子增加 `playerProfileCell('内测资格', player.betaAccess ? '已开启' : '未开启')`
- 操作按钮增加：

```javascript
function playerBetaButton(player) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = player.betaAccess ? 'btn small' : 'btn danger small';
  button.textContent = player.betaAccess ? '关闭内测资格' : '开启内测资格';
  button.addEventListener('click', () => setPlayerBeta(player, !player.betaAccess));
  return button;
}
```

`setPlayerBeta` 确认后 `POST /players/${player.uid}/beta`，body `{ betaAccess: next }`，成功后重绘详情。

- [ ] **Step 4: Run test to verify it passes**

Run（工作目录仓库根目录）: `node --test client/js/betaAccessUi.test.js`

Expected: PASS

- [ ] **Step 5: Commit**

这次不提交，除非用户明确要求。

---

### Task 6: 大厅创建房间和房间设置

**Files:**
- Modify: `client/hall.html`
- Modify: `client/js/modules/roomPicker.js`
- Modify: `client/js/betaAccessUi.test.js`

**Interfaces:**
- Consumes: `/api/player-room-options` 的 `betaAccess`、`defaultRuleReady`、`defaultRuleId`、`rules`；大厅 `lobby.betaAccess`
- Produces: 普通玩家创建房间和房间设置不显示游戏规则；内测玩家创建房间、内测房主房间设置显示全部规则

- [ ] **Step 1: Write the failing test**

在 `client/js/betaAccessUi.test.js` 追加：

```javascript
test('创建房间和房间设置的游戏规则可以按资格隐藏', () => {
  const html = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  assert.match(html, /id="createRoomRuleField"/);
  assert.match(html, /id="roomSettingsRuleField"/);
  const js = fs.readFileSync(new URL('./modules/roomPicker.js', import.meta.url), 'utf8');
  assert.match(js, /defaultRuleReady/);
  assert.match(js, /createRoomBetaAccess/);
  assert.match(js, /lobby\.betaAccess/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run（工作目录仓库根目录）: `node --test client/js/betaAccessUi.test.js`

Expected: FAIL，还没有 `createRoomRuleField`

- [ ] **Step 3: Write minimal implementation**

`client/hall.html`：

- 创建房间的规则那一块外包 `<div class="create-room-field" id="createRoomRuleField">`
- 房间设置的规则那一块外包 `<div class="create-room-field" id="roomSettingsRuleField">`
- 创建房间注释改成「人数 / 游戏地图；内测资格开启时才显示游戏规则」

`client/js/modules/roomPicker.js`：

- 增加 `let createRoomBetaAccess = false;` 和 `let createRoomDefaultReady = false;`
- `fillCreateRoomOptions` 读取 `data.betaAccess === true`、`data.defaultRuleReady === true`、`data.defaultRuleId`
- `createRoomRuleField.hidden = !createRoomBetaAccess`
- 普通玩家 `updateCreateRoomState`：没有 `defaultRuleReady` 时禁用确认并提示「请先到管理后台指定自创房间规则」；有默认规则且已选地图时允许创建。不再要求 `createRoomRules.length`
- 内测玩家仍渲染全部 `createRoomRules`，默认选中 `data.defaultRuleId`（若列表里有）
- `confirmCreateRoom`：普通玩家 POST 的 `ruleId` 传空字符串；内测玩家传所选规则
- `openRoomSettings`：`const showRule = !!(host && lobby.betaAccess);`，`roomSettingsRuleField.hidden = !showRule`。只有 `showRule` 时才拉取规则列表并允许改规则。保存时，不显示规则就把 `ruleId` 设为当前 `settings.ruleId`

普通玩家创建房间的加载提示改成「正在加载可选地图…」，不要再写「正在加载可选规则」。

- [ ] **Step 4: Run test to verify it passes**

Run（工作目录仓库根目录）: `node --test client/js/betaAccessUi.test.js`

Expected: PASS

再跑：`node --test client/js/workshopEntry.test.js`

Expected: PASS

- [ ] **Step 5: Commit**

这次不提交，除非用户明确要求。

---

### Task 7: 回归和界面确认

**Files:**
- Test: `server/playerRoomRules.test.js`
- Test: `server/betaAccessStore.test.js`
- Test: `server/betaAccessHttp.test.js`
- Test: `server/roomMapPick.test.js`
- Test: `client/js/betaAccessUi.test.js`
- Test: `client/js/workshopEntry.test.js`

**Interfaces:**
- Consumes: Task 1–6 的全部结果
- Produces: 测试通过记录，以及本地服务上的界面确认

- [ ] **Step 1: Run server tests one file at a time**

工作目录 `server\`：

```
node --test playerRoomRules.test.js
node --test betaAccessStore.test.js
node --test betaAccessHttp.test.js
node --test roomMapPick.test.js
node --test tutorialFlag.test.js
```

Expected: 全部 PASS

- [ ] **Step 2: Run client tests one file at a time**

工作目录仓库根目录：

```
node --test client/js/betaAccessUi.test.js
node --test client/js/workshopEntry.test.js
```

Expected: 全部 PASS

- [ ] **Step 3: Restart local service if it is already running**

只重启本机 `server/index.js`，不要动测试服务器。确认 `http://192.168.9.116:3000` 能打开。

- [ ] **Step 4: Verify admin and hall in the browser**

本地服务：

1. 打开管理后台「房间管理」，确认有「自创房间规则」，保存一套规则。
2. 打开「玩家管理」，确认基础属性有内测资格，默认未开启；能开启再关闭。
3. 用未开内测资格的账号登录游戏大厅，打开创建房间，确认看不到「游戏规则」，能选地图并创建。
4. 进入该房间的房间设置，确认看不到「游戏规则」，仍能改人数。
5. 给该账号开启内测资格后刷新大厅，创建房间能看到全部规则，包括对玩家不可见的规则，并能改选后创建。
6. 该账号作为房主打开房间设置，能看到并改游戏规则。

- [ ] **Step 5: Commit**

这次不提交，除非用户明确要求。
