# 新手引导对局 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 未完成教学的玩家登录后直接进入一局两人教学对局，按四步真实操作走完或确认跳过后，解散对局并进入游戏大厅，之后不再进入。

**Architecture:** `server/tutorialRules.js` 做规则检查、城池分配和步骤推进，不碰房间。`server/features/tutorial.js` 开教学房、推当前步、处理跳过和「知道了」。建造、招兵、出征、内阁请求在原模块入口询问 `api.tutorialAdvance`。客户端用捕获阶段挡住当前目标以外的点击。

**Tech Stack:** Node.js ES modules、`node:test`、现有 SQLite 账号与 `match_settings`、现有 WebSocket / HTTP 登记、`client/hall.html` 的对局场景。

## Global Constraints

- 规格是 `docs/superpowers/specs/2026-12-16-tutorial-match-design.md`。
- 新账号 `tutorialDone` 为假。加列时把当时已有账号全部写成真。
- 没选规则，或规则检查失败：进游戏大厅，`tutorialDone` 仍为假。
- 教学房 `origin` 为 `tutorial`，`listed` 为假，不出现在 `GET /api/rooms` 和房间号查找里。一个账号同时只有一间。已开出的房继续用开局快照。
- 两个座位。地图用规则里的整张地图。玩家主城 A、教习的城 B、出征目标 N 是三座不同的城。A、B 是 1 级城，A 与 N 共边。共边用 `server/attackTarget.js` 的 `citiesTouch`。多组时用地图顺序第一组。
- 主公名单是全局 `api.lordCatalog`，不写在某一套规则里。玩家用名单第一名，教习用第二名。不足两名不能当教学规则。
- 假账号显示名「教习」，没有登录账号，不出征、不说话、不接受内阁。
- 不选主公，不点准备。开局直接 `playing`。
- 服务器步骤只有 `farm`、`recruit`、`wait`、`march`、`cabinet`。不在当前步的建造、招兵、出征、内阁请求拒绝，提示「请按引导操作」。
- 田地的建筑 id 是 `field`。建造消耗只能有钱、粮。招 1 个步兵，费用只能是城内的钱或粮，不能持续招兵。开局库存够付这两笔。内阁上限 `cabinetMax` 至少 1。
- 田地被服务器收下即进入招兵，不等盖完。招兵单被收下进入等待。这份招兵 `done >= 1` 才进入出征。开局已有的兵不算。出征被收下即进入内阁，不等兵走到。目标是 N，兵是这 1 个步兵。
- 「邀请内阁」不发送、不创建 `vassal-request`。介绍两段：「内阁成员和你共享胜利。」「附庸不共享胜利。」点「知道了」或确认「跳过后不再弹出」才完成。
- 完成后写 `tutorialDone`，立刻解散，客户端走现有 `hall-return` 进入游戏大厅。
- 刷新时房还在就回到同一步。服务器重启后房消失，标记仍为假，下次从 `farm` 再来。
- 遮罩右上角始终有「跳过」，包括等待和介绍。
- 模块之间不互相 import。`server/index.js` 只登记 `wsHandlers`、`httpClaims`、`handleHttp`。`/api/admin` 仍只由后台模块认领。
- 测试在 PowerShell 里一条一条跑，不把多个文件交给同一次 `node --test`。

## File Structure

- Create: `server/tutorialRules.js` — 检查、分配、步骤推进。
- Create: `server/tutorialRules.test.js` — 上面这些纯函数。
- Modify: `server/db/index.js` — `users.tutorial_done`、`match_settings.tutorial_rule_id`。
- Modify: `server/features/accounts.js` — 新账号写成未完成，登录结果带上教学房。
- Modify: `server/features/rooms.js` — 开教学房、名单入座、列表里隐藏、按计划分城。
- Modify: `server/features/cities.js` — 分城时服从教学计划；招兵到账时通知。
- Modify: `server/features/buildings.js` — 建造前问教学步骤。
- Modify: `server/features/marches.js` — 出征前问教学步骤。
- Modify: `server/features/factions.js` — 内阁请求在教学的 `cabinet` 步改为介绍。
- Create: `server/features/tutorial.js` — 开房、推步、跳过、「知道了」。
- Modify: `server/features/admin.js` — `PUT /api/admin/tutorial-rule`。
- Modify: `server/index.js` — 登记教学模块。
- Create: `client/js/tutorialTarget.js` — 当前步要点哪一个目标。
- Create: `client/js/tutorialTarget.test.js` — 目标顺序。
- Create: `client/js/modules/tutorial.js` — 遮罩、挡点击、介绍弹窗。
- Modify: `client/hall.html` — 遮罩节点。
- Modify: `client/css/style.css` — 遮罩。
- Modify: `client/js/main.js` — 初始化教学遮罩。
- Modify: `client/js/login.js` — 把教学房编号带到大厅页。
- Modify: `client/js/modules/roomPicker.js` — 有教学房时直接进入，不画房间列表。
- Modify: `client/admin/index.html`、`client/admin/admin.js` — 「新手引导」标签。

---

### Task 1: 规则检查与步骤推进

**Files:**
- Create: `server/tutorialRules.js`
- Test: `server/tutorialRules.test.js`

**Interfaces:**
- Consumes: `citiesTouch` from `server/attackTarget.js`
- Produces:
  - `tutorialRuleError(input) -> string`，通过时返回 `''`
  - `tutorialLayout(input) -> { cityA, cityB, cityN } | null`
  - `tutorialAdvance(progress, action) -> { ok: boolean, step: string, error: string }`
  - `input` 形如 `{ map, buildings, lords, fixed }`
  - `progress` 形如 `{ step, cityA, cityN }`
  - `action.kind` 为 `build`、`recruit`、`troop`、`march`、`ack`、`skip`

- [ ] **Step 1: Write the failing test**

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import { tutorialAdvance, tutorialLayout, tutorialRuleError } from './tutorialRules.js';

function indexAt(map) {
  return (x, y) => {
    const row = map.grid[y];
    if (!row) return -1;
    const code = String(row).slice(x * 2, x * 2 + 2);
    if (!code || code === '..') return -1;
    return parseInt(code, 16);
  };
}

function mapOf() {
  return {
    width: 3,
    height: 1,
    grid: ['000102'],
    cities: [
      { id: 'a', level: 1 },
      { id: 'n', level: 2 },
      { id: 'b', level: 1 },
    ],
  };
}

function input(extra = {}) {
  return {
    map: mapOf(),
    cityIndexAt: indexAt(mapOf()),
    buildings: [{ id: 'field', name: '田地', enabled: true, costMoney: 30, costFood: 0, costTroops: 0, costHonor: 0 }],
    lords: [{ id: 1, name: '甲' }, { id: 2, name: '乙' }],
    fixed: {
      startMoney: 100,
      startFood: 100,
      recruitPayKind: 'money',
      recruitPrice: 10,
      cabinetMax: 3,
    },
    ...extra,
  };
}

test('共边的 1 级城分给玩家，另一座 1 级城分给教习，邻城保持无主', () => {
  const layout = tutorialLayout(input());
  assert.deepEqual(layout, { cityA: 'a', cityB: 'b', cityN: 'n' });
  assert.equal(tutorialRuleError(input()), '');
});

test('只有两座互相共边的 1 级城时不能把目标分给教习', () => {
  const map = {
    width: 2,
    height: 1,
    grid: ['0001'],
    cities: [{ id: 'a', level: 1 }, { id: 'b', level: 1 }],
  };
  const sample = input({ map, cityIndexAt: indexAt(map) });
  assert.equal(tutorialLayout(sample), null);
  assert.match(tutorialRuleError(sample), /1 级城/);
});

test('田地含兵耗、招兵用元宝、主公不足、内阁上限为 0 都不能用', () => {
  assert.match(tutorialRuleError(input({
    buildings: [{ id: 'field', name: '田地', enabled: true, costMoney: 30, costFood: 0, costTroops: 1, costHonor: 0 }],
  })), /田地/);
  assert.match(tutorialRuleError(input({ fixed: { ...input().fixed, recruitPayKind: 'premium' } })), /钱或粮/);
  assert.match(tutorialRuleError(input({ lords: [{ id: 1 }] })), /主公/);
  assert.match(tutorialRuleError(input({ fixed: { ...input().fixed, cabinetMax: 0 } })), /内阁/);
  assert.match(tutorialRuleError(input({ fixed: { ...input().fixed, startMoney: 30 } })), /钱/);
});

test('四步只接受当前这一下，招兵到账才给出征', () => {
  const progress = { step: 'farm', cityA: 'a', cityN: 'n' };
  assert.equal(tutorialAdvance(progress, { kind: 'recruit' }).error, '请按引导操作');
  const farmed = tutorialAdvance(progress, { kind: 'build', cityId: 'a', buildingId: 'field' });
  assert.equal(farmed.step, 'recruit');
  const recruited = tutorialAdvance(farmed, { kind: 'recruit', cityId: 'a', unitType: 'infantry', qty: 1, continuous: false });
  assert.equal(recruited.step, 'wait');
  assert.equal(tutorialAdvance(recruited, { kind: 'march' }).error, '请按引导操作');
  const ready = tutorialAdvance(recruited, { kind: 'troop', cityId: 'a', unitType: 'infantry', done: 1 });
  assert.equal(ready.step, 'march');
  const marched = tutorialAdvance(ready, { kind: 'march', fromCityId: 'a', targetCityId: 'n', unitType: 'infantry', qty: 1 });
  assert.equal(marched.step, 'cabinet');
  assert.equal(tutorialAdvance(marched, { kind: 'ack' }).step, 'done');
  assert.equal(tutorialAdvance(progress, { kind: 'skip' }).step, 'done');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/tutorialRules.test.js`

Expected: FAIL，找不到 `./tutorialRules.js`

- [ ] **Step 3: Write minimal implementation**

`tutorialLayout` 按地图里的城池顺序枚举：A、B 的 `level` 折成 1–10 后等于 1，N 与 A、B 都不同，并且 `citiesTouch(map, A, N, input.cityIndexAt)` 为真。返回第一组。没有则 `null`。

`tutorialRuleError` 按这个顺序返回第一句失败原因，通过返回 `''`：

- 没有布局：`需要两座不同的 1 级城，以及另一座和玩家主城共边的城`
- `lords.length < 2`：`至少两名主公`
- 没有 `enabled !== false` 且 `id === 'field'`、`name === '田地'` 的建筑：`建筑目录里没有田地`
- 这座田地的 `costTroops` 或 `costHonor` 大于 0，或钱和粮都不是非负整数：`田地的建造消耗只能是钱或粮`
- `recruitPayKind` 不是 `money` 或 `food`：`步兵费用只能是这座城的钱或粮`
- `recruitPrice` 小于 1：`步兵费用只能是这座城的钱或粮`
- 钱不够或粮不够：`主城开局的钱粮不够建造 1 座田地并招 1 个步兵`。田地的钱、粮加上招兵费用（招兵种类是钱就加在钱上，是粮就加在粮上），分别和 `startMoney`、`startFood` 比。
- `cabinetMax < 1`：`内阁人数上限至少 1`

`tutorialAdvance`：`skip` 在任一步返回 `{ ok: true, step: 'done', error: '' }`。其它不符时 `{ ok: false, step: progress.step, error: '请按引导操作' }`。符合时 `ok: true`，`error: ''`，步骤变为下一项：

- `farm` 且 `build`、`cityId === cityA`、`buildingId === 'field'` → `recruit`
- `recruit` 且 `recruit`、`cityId === cityA`、`unitType === 'infantry'`、`qty === 1`、`continuous === false` → `wait`
- `wait` 且 `troop`、`cityId === cityA`、`unitType === 'infantry'`、`done >= 1` → `march`
- `march` 且 `march`、`fromCityId === cityA`、`targetCityId === cityN`、`unitType === 'infantry'`、`qty === 1` → `cabinet`
- `cabinet` 且 `ack` → `done`

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/tutorialRules.test.js`

Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add server/tutorialRules.js server/tutorialRules.test.js
git commit -m "feat: check tutorial rules and advance the four steps"
```

---

### Task 2: 账号上的教学完成标记

**Files:**
- Modify: `server/db/index.js`
- Modify: `server/features/accounts.js`
- Test: `server/tutorialFlag.test.js`

**Interfaces:**
- Consumes: 无
- Produces:
  - `ensureTutorialColumn(database)`
  - `readTutorialDone(database, uid) -> boolean`
  - `writeTutorialDone(database, uid, done)`
  - 账号对象字段 `tutorialDone`
  - `createUser` 写 `tutorialDone: false`

- [ ] **Step 1: Write the failing test**

```javascript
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/tutorialFlag.test.js`

Expected: FAIL，`ensureTutorialColumn` 未导出

- [ ] **Step 3: Write minimal implementation**

在 `server/db/index.js` 仿 `ensureReplayEnabledColumn`：

- 没有 `tutorial_done` 列时 `ALTER TABLE users ADD COLUMN tutorial_done INTEGER NOT NULL DEFAULT 0`，然后 `UPDATE users SET tutorial_done = 1`。这一次更新只在加列时跑。
- `readTutorialDone` 读不到行时返回真，避免把不存在的旧数据放进教学。
- `writeTutorialDone` 写 1 或 0。
- `loadAccounts` 的用户对象增加 `tutorialDone: Number(row.tutorial_done) === 1`。
- `saveAccounts` 的 INSERT 带上 `tutorial_done`。
- `createUser` 的对象写 `tutorialDone: false`，这样保存时新账号是 0。

已有列时不要再把所有人更新成真。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/tutorialFlag.test.js`

Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add server/db/index.js server/features/accounts.js server/tutorialFlag.test.js
git commit -m "feat: remember which accounts have finished the tutorial"
```

---

### Task 3: 后台保存教学规则

**Files:**
- Modify: `server/db/index.js` (`getMatchSettings` / `saveMatchSettings`)
- Modify: `server/features/admin.js`
- Modify: `server/features/rooms.js`（把 `roomCreationConfig` 经 `api` 暴露给检查）
- Modify: `client/admin/index.html`
- Modify: `client/admin/admin.js`
- Test: `server/tutorialSettings.test.js`

**Interfaces:**
- Consumes: `tutorialRuleError`
- Produces:
  - `getMatchSettings().tutorialRuleId: string`
  - `PUT /api/admin/tutorial-rule`，body `{ ruleId }`
  - `api.tutorialSnapshot(ruleId) -> input | null`
  - 侧栏按钮 `data-view="tutorial"`，页 `#view-tutorial`，下拉 `#tutorialRuleSelect`，按钮 `#saveTutorialRuleBtn`

- [ ] **Step 1: Write the failing test**

```javascript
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/tutorialSettings.test.js`

Expected: FAIL，函数未导出

- [ ] **Step 3: Write minimal implementation**

`match_settings` 加 `tutorial_rule_id TEXT NOT NULL DEFAULT ''`。`getMatchSettings` 返回 `tutorialRuleId`。`saveMatchSettings` 在更新其它列时保留它；`writeTutorialRuleId` 只改这一列。

`rooms.js` 在 `/* BEGIN API */` 增加 `tutorialSnapshot(ruleId)`：`roomCreationConfig(ruleId)` 为空则 `null`。否则返回

```javascript
{
  map: built.config.fixedMap,
  cityIndexAt: (x, y) => tileIndexOfCode(tileCodeAt(built.config.fixedMap.grid[y], x)),
  buildings: built.config.runtime.buildings,
  lords: api.lordCatalog || [],
  fixed: {
    startMoney: built.config.fixed.startMoney,
    startFood: built.config.fixed.startFood,
    recruitPayKind: built.config.fixed.recruitPayKind,
    recruitPrice: built.config.fixed.recruitPrice,
    cabinetMax: built.config.fixed.cabinetMax,
  },
}
```

`admin.js` 增加 `PUT /tutorial-rule`。`ruleId` 为空：写入空字符串并返回 `adminState()`。非空：`api.tutorialSnapshot(id)` 为空时 400，`这套游戏规则不存在，或还没有选择地图`。`tutorialRuleError(snapshot)` 非空时 400，原文返回。通过则 `writeTutorialRuleId`。

后台侧栏「匹配管理」后面加按钮「新手引导」。新页里一句说明、规则下拉、保存按钮、`#tutorialRuleStatus`。下拉数据与匹配房间规则下拉相同。打开页时选中 `tutorialRuleId`。保存请求 `PUT /api/admin/tutorial-rule`。失败把 `error` 写进状态行。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/tutorialSettings.test.js`

Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add server/db/index.js server/features/admin.js server/features/rooms.js server/tutorialSettings.test.js client/admin/index.html client/admin/admin.js
git commit -m "feat: let the admin choose the tutorial rule set"
```

---

### Task 4: 开出隐藏的教学房

**Files:**
- Create: `server/features/tutorial.js`
- Modify: `server/features/rooms.js`
- Modify: `server/features/cities.js`
- Modify: `server/features/accounts.js`
- Modify: `server/index.js`
- Test: `server/tutorialRoom.test.js`

**Interfaces:**
- Consumes: `tutorialLayout`、`tutorialSnapshot`、`getMatchSettings`、`readTutorialDone`
- Produces:
  - `api.openTutorialRoom(user) -> { roomId, roomName, roomCode } | null`
  - `api.tutorialCityPlan() -> { uid, botUid, cityA, cityB } | null`，只在当前房间 `origin === 'tutorial'` 时有值
  - 登录成功体增加 `tutorialRoom`，没有则为 `null`
  - `wsHandlers`: `tutorial-skip`、`tutorial-ack`（这一任务先记下，下一步才改步骤）
  - `httpClaims`: `[]`

- [ ] **Step 1: Write the failing test**

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('大厅列表和房间号查找都排除教学房', () => {
  const source = fs.readFileSync(new URL('./features/rooms.js', import.meta.url), 'utf8');
  assert.match(source, /origin !== 'tutorial'/);
  assert.match(source, /function openTutorialRoom/);
});

test('教学模块已登记', () => {
  const source = fs.readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(source, /features\/tutorial\.js/);
  assert.match(source, /tutorial\.wsHandlers/);
  assert.match(source, /tutorial\.handleHttp/);
});
```

这只锁登记和隐藏。开房行为由下面的实现核对：`openTutorialRoom` 在规则不可用或 `tutorialDone === true` 时返回 `null`。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/tutorialRoom.test.js`

Expected: FAIL，源码里还没有这些字符串

- [ ] **Step 3: Write minimal implementation**

`openTutorialRoom(user)`：

- `user.tutorialDone === true` 返回 `null`。
- 已有 `origin === 'tutorial'` 且 `room.tutorial.uid === user.uid` 的房，返回这间，不新开。
- `tutorialRuleId` 为空，或 `tutorialSnapshot` 为空，或 `tutorialRuleError` 非空，返回 `null`。
- `tutorialLayout` 得到 A、B、N。`lords[0]`、`lords[1]` 是两名主公。
- `addRoom('教学', { fixed, fixedMap, cityLevels, runtime, ruleId, ruleLabel, mode: 'hegemony', listed: false, playerCreated: false, systemHosted: true, origin: 'tutorial' })`。`fixed.capacity = 2`。房名 `教学` 加房间号，最长 12 字。
- `room.tutorial = { uid, botUid, step: 'farm', cityA, cityB, cityN }`。`botUid` 用负数，从 `-1` 递减，不与已有教学房冲突。
- `room.matchRoster = [{ uid: user.uid, seat: 1 }, { uid: botUid, seat: 2 }]`。
- 在房间上下文里放两名 `role: 'player'`、`ready: true` 的玩家。本人用账号的 `uid`、`id`、`name`，`ws` 为空。教习 `id` 为 `bot`，`name` 为 `教习`，`ws` 为空。两人的 `lordId` 分别是名单第一、第二名。
- 调用现有 `beginGame()`。`assignCities` 开头若 `api.tutorialCityPlan()` 有值，只把 A 绑给本人、B 绑给教习，不再洗牌。
- `room.tutorial` 先记下 `step: 'farm'`。`tutorial-skip` 和 `tutorial-ack` 先登记成空处理，下一步再改步骤。每次 `handleRoomConnection` 把本人的 `ws` 挂上时，按当前 `room.tutorial.step` 重发 `{ t: 'tutorial-step', step, cityA, cityN, botId, botName: '教习' }`。刷新不重置步骤。

`GET /api/rooms` 的过滤和 `GET /api/room-lookup` 的拒绝条件加上 `origin !== 'tutorial'`，与匹配、排位并列。

`openAccountSession` 的 payload 增加 `tutorialRoom: api.openTutorialRoom(user)`。4 秒内复用的登录结果也带上当时的 `tutorialRoom`。

`index.js` 的 `mergeWsHandlers`、`mergeHttpClaims`、`createServer` 的 `handleHttp` 顺序里登记 `tutorial`。`handleHttp` 始终返回 `false`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/tutorialRoom.test.js`

Expected: PASS

再跑：`node --test server/tutorialRules.test.js`

Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add server/features/tutorial.js server/features/rooms.js server/features/cities.js server/features/accounts.js server/index.js server/tutorialRoom.test.js
git commit -m "feat: open a hidden two-seat tutorial match"
```

---

### Task 5: 用真实操作推进四步

**Files:**
- Modify: `server/features/tutorial.js`
- Modify: `server/features/buildings.js`
- Modify: `server/features/cities.js`
- Modify: `server/features/marches.js`
- Modify: `server/features/factions.js`
- Test: `server/tutorialAdvance.test.js`

**Interfaces:**
- Consumes: `tutorialAdvance`
- Produces:
  - `api.tutorialGate(uid, action) -> string`，允许时 `''`，否则是要吐司的原因
  - `api.tutorialNote(uid, action)`，在对应操作已经被原逻辑接受之后调用
  - `api.tutorialTroop(uid, cityId, unitType, done)`
  - 客户端消息 `tutorial-skip`、`tutorial-ack`
  - 服务端消息 `tutorial-step`、沿用 `hall-return`

- [ ] **Step 1: Write the failing test**

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import { tutorialAdvance } from './tutorialRules.js';

test('出征数量不是 1 或目标不是 N 时留在 march', () => {
  const progress = { step: 'march', cityA: 'a', cityN: 'n' };
  assert.equal(tutorialAdvance(progress, {
    kind: 'march', fromCityId: 'a', targetCityId: 'b', unitType: 'infantry', qty: 1,
  }).error, '请按引导操作');
  assert.equal(tutorialAdvance(progress, {
    kind: 'march', fromCityId: 'a', targetCityId: 'n', unitType: 'infantry', qty: 2,
  }).error, '请按引导操作');
});
```

门禁接线用源码断言补一条：

```javascript
import fs from 'node:fs';

test('建造、招兵、出征、内阁都询问教学门禁', () => {
  const build = fs.readFileSync(new URL('./features/buildings.js', import.meta.url), 'utf8');
  const cities = fs.readFileSync(new URL('./features/cities.js', import.meta.url), 'utf8');
  const marches = fs.readFileSync(new URL('./features/marches.js', import.meta.url), 'utf8');
  const factions = fs.readFileSync(new URL('./features/factions.js', import.meta.url), 'utf8');
  assert.match(build, /tutorialGate/);
  assert.match(cities, /tutorialGate/);
  assert.match(cities, /tutorialTroop/);
  assert.match(marches, /tutorialGate/);
  assert.match(factions, /tutorialGate/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/tutorialAdvance.test.js`

Expected: FAIL，四个模块还没有 `tutorialGate`

- [ ] **Step 3: Write minimal implementation**

`tutorialGate`：当前连接不在教学房则返回 `''`。否则 `tutorialAdvance(room.tutorial, action)`。`ok` 为假时返回 `error`。这一步还没把步骤写上。

`tutorialNote`：操作已被原逻辑接受后调用。`tutorialAdvance` 得到新步骤。不是 `done` 就写入 `room.tutorial.step` 并 `send(ws, { t: 'tutorial-step', ... })`。是 `done` 就 `writeTutorialDone(uid, true)`，再按 `dissolveMatchRoom` 的方式给在线玩家发 `hall-return`，删除这间房。`hall-return` 的 `text` 为空。

接线位置：

- 建造入口接受之前：`action` 为 `{ kind: 'build', cityId, buildingId }`。拒绝时吐司 `tutorialGate` 的返回值并 return。接受成功后 `tutorialNote`。
- `recruitTroopsOrder` 开头：`{ kind: 'recruit', cityId, unitType, qty, continuous }`。拒绝则走现有 `fail`。成功发完 `recruit-result` 后 `tutorialNote`。
- 招兵结算里这份任务 `done` 从 0 变成大于 0 时调用 `tutorialTroop(uid, cityId, unitType, done)`。它构造 `{ kind: 'troop', cityId, unitType, done }` 并 `tutorialNote`。
- 出征接受之前：`{ kind: 'march', fromCityId, targetCityId, unitType, qty }`。`qty` 是这次从 A 派出的步兵数。拒绝时吐司并 return。接受成功后 `tutorialNote`。
- `vassal-request` 入口：教学房且步骤是 `cabinet` 时不创建请求，向本人发送

```javascript
{
  t: 'tutorial-intro',
  lines: ['内阁成员和你共享胜利。', '附庸不共享胜利。'],
}
```

其它步骤的 `vassal-request` 被 `tutorialGate` 拒绝。

`tutorial-skip`：发 `{ t: 'tutorial-confirm-skip' }` 不在这一步做。客户端确认后发 `{ t: 'tutorial-skip', confirm: true }`。服务端见到 `confirm === true` 就 `tutorialNote(uid, { kind: 'skip' })`。

`tutorial-ack`：`tutorialNote(uid, { kind: 'ack' })`。

原逻辑自己的拒绝（钱不够、目标不共边）保持原样，不调用 `tutorialNote`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/tutorialAdvance.test.js`

Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add server/features/tutorial.js server/features/buildings.js server/features/cities.js server/features/marches.js server/features/factions.js server/tutorialAdvance.test.js
git commit -m "feat: advance the tutorial only when the real action succeeds"
```

---

### Task 6: 登录后直接进入教学对局

**Files:**
- Modify: `client/js/login.js`
- Modify: `client/js/modules/roomPicker.js`
- Test: `client/js/tutorialEntry.test.js`

**Interfaces:**
- Consumes: 登录体 `tutorialRoom: { roomId, roomName, roomCode } | null`
- Produces: `hallPath` 在有教学房时带上 `tutorialRoom`、`tutorialName`、`tutorialCode` 查询参数。大厅启动时若这三个都在，调用 `enterRoom`，并且不显示 `#roomPicker`。

- [ ] **Step 1: Write the failing test**

把查询参数拼装抽到 `client/js/tutorialEntry.js`：

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import { tutorialHallQuery } from './tutorialEntry.js';

test('有教学房时大厅地址带上房间编号', () => {
  const query = tutorialHallQuery({ roomId: 'room-9', roomName: '教学12345', roomCode: '12345' });
  assert.equal(query.get('tutorialRoom'), 'room-9');
  assert.equal(query.get('tutorialName'), '教学12345');
  assert.equal(query.get('tutorialCode'), '12345');
});

test('没有教学房时不带参数', () => {
  assert.equal(tutorialHallQuery(null), null);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/js/tutorialEntry.test.js`

Expected: FAIL，模块不存在

- [ ] **Step 3: Write minimal implementation**

`tutorialHallQuery(tutorialRoom)`：参数不是含 `roomId` 的对象时返回 `null`。否则返回 `URLSearchParams`，三个键如上。

`login.js` 的 `finish` 在 `hallPath` 的查询串上合并这份参数。`roomPicker.js` 启动时读取它们。三个都有就调用现有 `enterRoom({ id, name, code })`，并让 `#roomPicker` 保持隐藏。缺任何一个就照旧显示游戏大厅。

进入房间后的场景仍是现在的对局场景。服务器已把对局开到 `playing`，连接按重连挂上原来的座位。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test client/js/tutorialEntry.test.js`

Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add client/js/tutorialEntry.js client/js/tutorialEntry.test.js client/js/login.js client/js/modules/roomPicker.js
git commit -m "feat: send a new player straight into the tutorial match"
```

---

### Task 7: 只亮当前目标

**Files:**
- Create: `client/js/tutorialTarget.js`
- Create: `client/js/tutorialTarget.test.js`
- Create: `client/js/modules/tutorial.js`
- Modify: `client/hall.html`
- Modify: `client/css/style.css`
- Modify: `client/js/main.js`
- Modify: `client/js/modules/view.js`

**Interfaces:**
- Consumes: `tutorial-step`、`tutorial-intro`、`hitCityId(clientX, clientY)`
- Produces:
  - `tutorialClicks(step, sub, ctx) -> { kind: 'city', cityId } | { kind: 'selector', selector } | { kind: 'none' }`
  - `nextSub(step, sub) -> number`
  - `ctx` 含 `cityA`、`cityN`、`botId`、`tagOpen`
  - `view.js` 导出 `hitCityId`

- [ ] **Step 1: Write the failing test**

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import { tutorialClicks, nextSub } from './tutorialTarget.js';

test('造田按主城、建筑、田地建造三下走', () => {
  assert.deepEqual(tutorialClicks('farm', 0, { cityA: 'a', cityN: 'n' }), { kind: 'city', cityId: 'a' });
  assert.deepEqual(tutorialClicks('farm', 1, { cityA: 'a', cityN: 'n' }), { kind: 'selector', selector: '#cityInfoTools [data-city-view="build"]' });
  assert.deepEqual(tutorialClicks('farm', 2, { cityA: 'a', cityN: 'n' }), { kind: 'selector', selector: '[data-building-id="field"] [data-build-go]' });
  assert.equal(nextSub('farm', 2), 2);
});

test('等待招兵时没有可点目标', () => {
  assert.deepEqual(tutorialClicks('wait', 0, { cityA: 'a', cityN: 'n' }), { kind: 'none' });
});

test('城池标签还开着时招兵直接亮管理', () => {
  const ctx = { cityA: 'a', cityN: 'n', tagOpen: true };
  assert.equal(tutorialClicks('recruit', 0, ctx).selector, '#cityInfoTools [data-city-view="detail"]');
  assert.equal(tutorialClicks('recruit', 1, ctx).selector, '#ppManageModal [data-recruit-confirm]');
  assert.deepEqual(tutorialClicks('recruit', 0, { ...ctx, tagOpen: false }), { kind: 'city', cityId: 'a' });
});

test('出征按中立城、攻打、步兵、出征按钮走', () => {
  const ctx = { cityA: 'a', cityN: 'n' };
  assert.deepEqual(tutorialClicks('march', 0, ctx), { kind: 'city', cityId: 'n' });
  assert.equal(tutorialClicks('march', 1, ctx).selector, '#cityInfoAction');
  assert.equal(tutorialClicks('march', 2, ctx).selector, '#apSources [data-tutorial-troop="infantry"]');
  assert.equal(tutorialClicks('march', 3, ctx).selector, '#apActionBtn');
});

test('内阁按势力、外交、教习、邀请内阁走', () => {
  const ctx = { cityA: 'a', cityN: 'n', botId: 'bot' };
  assert.equal(tutorialClicks('cabinet', 0, ctx).selector, '#gameOps [data-action="subordinate"]');
  assert.equal(tutorialClicks('cabinet', 1, ctx).selector, '#vassalTabDiplomacyBtn');
  assert.equal(tutorialClicks('cabinet', 2, ctx).selector, '#pmPlayerList .pm-player-info[data-id="bot"]');
  assert.equal(tutorialClicks('cabinet', 3, ctx).selector, '#playerActionMask [data-vassal-kind="invite"]');
});
```

`nextSub` 在点中当前目标后加 1，最后一子步停住，等服务器推进 `step` 时子步归零。标签还关着时，招兵的第 0 下是主城，点开之后从「管理」继续。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/js/tutorialTarget.test.js`

Expected: FAIL，模块不存在

- [ ] **Step 3: Write minimal implementation**

`tutorialTarget.js` 按测试里的顺序返回目标。招兵确认按钮的选择器是 `#ppManageModal [data-recruit-confirm]`。出征部队行的选择器是 `#apSources [data-tutorial-troop="infantry"]`。若现有按钮没有这些属性，在 `playerPanel.js` 的招兵确认按钮和 `attack` 面板渲染步兵来源时补上，不改它们原来的点击逻辑。

`view.js` 导出 `hitCityId(clientX, clientY)`：用现有 `cellFromPointer` 和城芯判断，点在某城核心上就返回城 id，否则返回 `''`。

`hall.html` 在对局场景里加：

```html
<div id="tutorialMask" class="tutorial-mask" hidden>
  <p id="tutorialHint"></p>
  <button id="tutorialSkip" type="button">跳过</button>
</div>
<div id="tutorialIntro" class="tutorial-intro" hidden>
  <p id="tutorialIntroCabinet"></p>
  <p id="tutorialIntroVassal"></p>
  <button id="tutorialIntroOk" type="button">知道了</button>
</div>
```

`tutorial.js`：

- 收到 `tutorial-step` 就显示遮罩，子步归零。`farm` 的提示是「建造 1 个农田」。`wait` 的提示是「正在招兵，到账后继续」。其余步提示当前要点的名字。
- `pointerdown` 用捕获阶段监听。目标是 `#tutorialSkip`、`#tutorialIntroOk` 时放行。`kind === 'city'` 时，只有 `hitCityId` 等于 `cityId` 才放行。`kind === 'selector'` 时，只有点中该选择器才放行。其它调用 `stopPropagation`。
- 点中当前选择器后 `nextSub`。点中城之后，城池标签打开，子步加 1。
- `#tutorialSkip` 先把 `#tutorialIntro` 显示成确认句「跳过后不再弹出」，确认按钮再发 `{ t: 'tutorial-skip', confirm: true }`。
- `tutorial-intro` 把两句分别写入两个段落。`#tutorialIntroOk` 发 `{ t: 'tutorial-ack' }`。
- `hall-return` 时卸下遮罩。

`main.js` 调用这个模块的初始化。遮罩盖住页面，`pointer-events: none` 留给捕获阶段做判断；跳过按钮 `pointer-events: auto`。不要另做一套地图。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test client/js/tutorialTarget.test.js`

Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add client/js/tutorialTarget.js client/js/tutorialTarget.test.js client/js/modules/tutorial.js client/hall.html client/css/style.css client/js/main.js client/js/modules/view.js client/js/modules/playerPanel.js
git commit -m "feat: spotlight only the current tutorial target"
```

出征部队行若在别的文件里渲染，把那个文件一并加进这次提交。

---

### Task 8: 核对整条路径

**Files:**
- Modify: 仅当核对发现偏差时，改前几步已列出的文件
- Test: 前几步的测试文件

- [ ] **Step 1: Run the tutorial tests**

```powershell
node --test server/tutorialRules.test.js
node --test server/tutorialFlag.test.js
node --test server/tutorialSettings.test.js
node --test server/tutorialRoom.test.js
node --test server/tutorialAdvance.test.js
node --test client/js/tutorialEntry.test.js
node --test client/js/tutorialTarget.test.js
```

Expected: 每个文件都是 PASS

- [ ] **Step 2: 在本地服务核对一局**

用一个新账号登录。规则有效时直接进入对局，游戏大厅的房间列表不出现。遮罩外的点击没有反应。造 1 座田地后进入招兵。招 1 个步兵后停在「正在招兵，到账后继续」，这 1 个兵到账才出现中立城。出征目标是和主城共边的那座城。点「邀请内阁」不产生内阁请求，两句介绍出现。点「知道了」后进入游戏大厅。再次登录不再进入教学。

另用一个功能上线前已有的账号登录，直接看到游戏大厅。

后台把不满足检查的规则保存为教学规则，状态行写出失败原因，原选择不变。清空规则后，新的未完成账号登录进入游戏大厅。

- [ ] **Step 3: Commit any fixes**

核对中改了代码才提交。信息写明修正的是哪一条路径。没有改动就不做空提交。
