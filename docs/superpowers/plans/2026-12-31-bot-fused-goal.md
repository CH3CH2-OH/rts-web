# 机器人融合模型 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 方案模型和决策模型合成一套。每次思考更新中长期意图，按风格、局势和记忆给阶段目标打分，再发指令；并堵住同一座城反复试探、迟迟不总攻。

**Architecture:** 新增纯计算模块 `server/botMind.js`（记忆、临场倾向）、`server/botIntent.js`（中长期意图）、`server/botScore.js`（连续打分）。`botPlan.js` 继续倒推步骤，但目标城和出征量改由意图与打分结果驱动。`assembleBotThink` 只走这一套，不再按 `scheme` / `weights` 分路。新动作参数仍在 `botActions.js` 计算，派发仍走 `issueBotCommand`。配置写进现有 `weights.plan` 和名单 `style`。

**Tech Stack:** Node.js ES modules、`node:test`、现有 `botPlan.js` / `botThink.js` / `botActions.js` / `botConfig.js` / `botRoster.js`、管理后台 `client/admin/admin.js`。

## Global Constraints

- 规格是 `docs/superpowers/specs/2026-12-30-bot-fused-goal-design.md`。
- 文档和后台文案用「方案模型」「决策模型」。代码旧字段 `brain` / `botBrain` 可读旧档，新入座不再按两套分路思考。
- 保命、做不成的指令、隐藏守军、别人隐藏钱粮兵、每日上限、城破留守是硬约束，不参加风格打分。
- 试探只用于未知城。探明后不得再派试探兵力。同一座城连续试探上限默认 `maxProbeTimes=2`。
- 结盟、计谋、运输、任官只用真人看得见或自己侦察、交战得到的信息。没有侦察存量时不盗窃。
- 不在这次做：税率、叛乱、赠城、征调、驰援答复；运输暂停/继续/取消；通知和聊天；主公技能；迁都、弃城、升级城防；拆除建筑；招兵数量或总兵力新上限；大模型。
- 不重置「默认方案test」。不改测试服务器。不提交，除非用户明确要求。
- `server/index.js` 不新增玩法函数。功能模块之间不互相 import。要用别的模块函数，走 `api`。
- 测试在 PowerShell 里一条一条跑。服务端测试的工作目录是 `server\`。客户端测试从仓库根目录跑。测试用 `RTS_DATA_DIR` 指到临时目录。
- 界面改完后，用浏览器打开本地管理后台「机器人」页，核對名单风格、共用页新字段，以及方案模型、决策模型两页已收掉。

## File Structure

- Modify: `server/botConfig.js` — 计划段增加 `maxProbeTimes`、`switchMargin`、`memoryDays`、`moodDays`；增加三档风格默认值。
- Modify: `server/botRoster.js` — 名单增加 `style`：`aggressive` / `steady` / `diplomatic`。
- Create: `server/botMind.js` — 外交记忆、临场倾向。
- Create: `server/botIntent.js` — 中长期意图的维持和重定。
- Create: `server/botScore.js` — 阶段目标打分。
- Modify: `server/botPlan.js` — 推演带真实兵种和已看见城防；探明后禁止试探兵力；按意图选城。
- Modify: `server/botThink.js` — 统一思考入口；召回用真实兵种和城防；试探接战前不因无望召回。
- Modify: `server/botActions.js` — 结盟、任官、运输、计谋的候选指令；动作表改为支持。
- Modify: `server/features/bots.js` — 入座抄风格；事实补家族和官员；思考改走统一入口；记忆写入心智。
- Modify: `server/botReplay.js` — 回放走统一思考，旧日志仍能读。
- Modify: `client/admin/admin.js`、`client/admin/index.html`、`client/js/botAdminTabsUi.test.js` — 名单改风格，收掉两套模型页。
- Test: `server/botConfig.test.js`、`server/botRoster.test.js`、`server/botMind.test.js`、`server/botIntent.test.js`、`server/botScore.test.js`、`server/botPlan.test.js`、`server/botThink.test.js`、`server/botActions.test.js`、`server/botFacts.test.js`、`server/botReplay.test.js`、`server/botSeat.test.js`。

---

### Task 1: 共用配置补上试探上限、换向差额和风格默认值

**Files:**
- Modify: `server/botConfig.js`
- Test: `server/botConfig.test.js`

**Interfaces:**
- Consumes: 现有 `defaultBotPlanConfig()`、`readBotPlanConfig(raw)`、`defaultBotConfig()`、`normalizeBotConfig(body)`
- Produces:
  - `defaultBotPlanConfig()` 增加 `maxProbeTimes: 2`、`switchMargin: 8`、`memoryDays: 6`、`moodDays: 3`
  - `defaultBotStyles()` 返回 `{ aggressive, steady, diplomatic }`，每档含 `attack`、`farm`、`ally`、`scheme`、`caution`，取值 0–100
  - `readBotStyle(raw)` 返回 `{ ok, style }`
  - `defaultBotConfig().styles` 与 `normalizeBotConfig` 成功时的 `config.styles`

- [ ] **Step 1: Write the failing test**

在 `server/botConfig.test.js` 末尾追加：

```javascript
test('plan defaults include probe cap, switch margin and memory days', () => {
  const plan = defaultBotPlanConfig();
  assert.equal(plan.maxProbeTimes, 2);
  assert.equal(plan.switchMargin, 8);
  assert.equal(plan.memoryDays, 6);
  assert.equal(plan.moodDays, 3);
});

test('default styles expose aggressive, steady and diplomatic tilts', () => {
  const styles = defaultBotStyles();
  assert.equal(styles.aggressive.attack > styles.steady.attack, true);
  assert.equal(styles.steady.farm > styles.aggressive.farm, true);
  assert.equal(styles.diplomatic.ally > styles.aggressive.ally, true);
});

test('normalize fills missing style defaults and rejects out of range probe cap', () => {
  const parsed = normalizeBotConfig({ daily: { maxActions: 3 } });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.config.plan.maxProbeTimes, 2);
  assert.equal(parsed.config.styles.steady.farm, defaultBotStyles().steady.farm);
  const bad = readBotPlanConfig({ maxProbeTimes: 0 });
  assert.equal(bad.ok, false);
});
```

文件顶部补上：

```javascript
import { defaultBotPlanConfig, defaultBotStyles, normalizeBotConfig, readBotPlanConfig } from './botConfig.js';
```

若已有这些 import，只补缺的名字。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test botConfig.test.js`

Expected: FAIL，`defaultBotStyles` 未导出，或 `maxProbeTimes` 为 `undefined`。

- [ ] **Step 3: Write minimal implementation**

在 `server/botConfig.js` 的 `defaultBotPlanConfig` 返回值中追加：

```javascript
    maxProbeTimes: 2,
    switchMargin: 8,
    memoryDays: 6,
    moodDays: 3,
```

`readBotPlanConfig` 的 `ints` 追加：

```javascript
    ['maxProbeTimes', 1, 8],
    ['switchMargin', 0, 40],
    ['memoryDays', 1, 30],
    ['moodDays', 1, 10],
```

`planFieldLabel` 追加对应中文名。然后导出：

```javascript
export function defaultBotStyles() {
  return {
    aggressive: { attack: 80, farm: 35, ally: 30, scheme: 45, caution: 25 },
    steady: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 },
    diplomatic: { attack: 45, farm: 50, ally: 85, scheme: 40, caution: 55 },
  };
}

export function readBotStyle(raw) {
  const id = String(raw || '');
  if (id === 'aggressive' || id === 'steady' || id === 'diplomatic') return { ok: true, style: id };
  if (!id) return { ok: true, style: 'steady' };
  return { ok: false, error: '风格需要是进取、求稳或结交' };
}
```

`defaultBotConfig` 增加 `config.styles = defaultBotStyles()`。`normalizeBotConfig` 在读完 `plan` 后写入 `config.styles = defaultBotStyles()`，若 `source.styles` 是对象则按 0–100 整数覆盖各档字段，越界返回错误。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test botConfig.test.js`

Expected: PASS

---

### Task 2: 名单改为风格，不再选模型

**Files:**
- Modify: `server/botRoster.js`
- Test: `server/botRoster.test.js`（若无此文件则创建）
- Modify: `server/botSeat.test.js`
- Modify: `server/features/bots.js`

**Interfaces:**
- Consumes: `readBotStyle(raw)` from Task 1
- Produces:
  - `normalizeBotRoster` 每行 `{ name, style }`
  - `rosterEntryForIndex` 返回 `{ name, style }`
  - 入座写入 `player.botStyle`，思考不再依赖 `entry.brain`

- [ ] **Step 1: Write the failing test**

创建或追加 `server/botRoster.test.js`：

```javascript
import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeBotRoster, rosterEntryForIndex } from './botRoster.js';

test('roster keeps style and ignores old brain field for new seats', () => {
  const parsed = normalizeBotRoster([
    { name: '张角', style: 'aggressive', brain: 'scheme', schemeId: 'hold' },
    { name: '陈平', brain: 'weights' },
  ]);
  assert.equal(parsed.roster[0].style, 'aggressive');
  assert.equal(parsed.roster[1].style, 'steady');
  assert.equal(rosterEntryForIndex(parsed.roster, 0).style, 'aggressive');
  assert.equal(rosterEntryForIndex(parsed.roster, 1).name, '陈平');
});
```

在 `server/botSeat.test.js` 把对 `botBrain` 的断言改成：新入座机器人带 `botStyle`，且 `assembleBotThink` 不再需要按模型分路。先加：

```javascript
assert.equal(bots[0].botStyle, 'aggressive');
assert.equal(bots[1].botStyle, 'steady');
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test botRoster.test.js`

Expected: FAIL，名单仍返回 `brain`。

- [ ] **Step 3: Write minimal implementation**

`normalizeBotRoster` 改为：

```javascript
import { readBotStyle } from './botConfig.js';

export function normalizeBotRoster(raw) {
  const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.roster) ? raw.roster : []);
  const roster = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const parsed = readBotStyle(item.style);
    roster.push({
      name: cleanName(item.name),
      style: parsed.ok ? parsed.style : 'steady',
    });
    if (roster.length >= 12) break;
  }
  return { ok: true, roster };
}

export function rosterEntryForIndex(roster, index) {
  const row = Array.isArray(roster) ? roster[index] : null;
  return {
    name: (row && row.name) || `机器人${index + 1}`,
    style: (row && row.style) || 'steady',
  };
}
```

`seatMatchBots` / `restoreMatchBots` 写入 `botStyle: entry.style`。`botBrain` 可留空字符串以兼容旧日志，但 `stepBotMind` 不再按它分支。`botMind` 统一为 `{ day: 0, actions: 0, rejected: {}, probes: {}, memory: {}, mood: {}, intent: null }`。

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test botRoster.test.js`

Run: `node --test botSeat.test.js`

Expected: PASS

---

### Task 3: 出征推演使用真实兵种和已看见的城防

**Files:**
- Modify: `server/botPlan.js`
- Modify: `server/botThink.js`
- Test: `server/botPlan.test.js`
- Test: `server/botThink.test.js`

**Interfaces:**
- Consumes: 现有 `estimateFight(attack, defend, levels, wall)`
- Produces:
  - `visibleWall(facts, cityId)`：从自己事实里该城 `defense.extraDefense` 或公开城防读取，看不见则 `0`
  - `armyFromCounts(row)`：按 `infantry` / `archer` / `cavalry` 组进攻方，不再把总数全记成步兵
  - `battleAbortIssues` 与 `hopelessAttack` 改用上述两个函数

- [ ] **Step 1: Write the failing test**

在 `server/botPlan.test.js` 追加：

```javascript
test('fight estimate uses typed armies and visible wall', () => {
  const open = estimateFight(
    { infantry: 0, archer: 10, cavalry: 0, troops: 10 },
    { infantry: 10, archer: 0, cavalry: 0, troops: 10 },
    [],
    0,
  );
  const walled = estimateFight(
    { infantry: 0, archer: 10, cavalry: 0, troops: 10 },
    { infantry: 10, archer: 0, cavalry: 0, troops: 10 },
    [],
    20,
  );
  assert.equal(open.win, true);
  assert.equal(walled.win, false);
});
```

在 `server/botThink.test.js` 追加：召回判定在进攻方全是弓兵、守方全是步兵时，不得再按全步兵估成打不过。构造 `battle.attackerTroops` 同时带上 `attackerArmies: [{ unitType: 'archer', troops: 12 }]`、`defenderArmies: [{ unitType: 'infantry', troops: 10 }]`，断言 `battleAbortIssues` 不召回。

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test botPlan.test.js`

Expected: 若现有 `estimateFight` 已支持兵种和城防，第一条可能已通过；`botThink.test.js` 的召回用例应 FAIL，因为现在把双方都当成步兵。

- [ ] **Step 3: Write minimal implementation**

在 `server/botThink.js` 增加：

```javascript
function armyFromBattle(battle, side) {
  const rows = side === 'attacker' ? battle.attackerArmies : battle.defenderArmies;
  if (Array.isArray(rows) && rows.length) {
    const army = { infantry: 0, archer: 0, cavalry: 0, troops: 0 };
    for (const row of rows) {
      const type = row && (row.unitType === 'archer' || row.unitType === 'cavalry') ? row.unitType : 'infantry';
      const troops = Math.max(0, Math.floor(Number(row && row.troops) || 0));
      army[type] += troops;
      army.troops += troops;
    }
    if (army.troops > 0) return army;
  }
  const total = Math.max(0, Math.floor(Number(side === 'attacker' ? battle.attackerTroops : battle.defenderTroops) || 0));
  return { infantry: total, archer: 0, cavalry: 0, troops: total };
}
```

`battleAbortIssues` 调用 `estimateFight(armyFromBattle(battle, 'attacker'), armyFromBattle(battle, 'defender'), levels, visibleWall(facts, battle.cityId))`。

`hopelessAttack` 用 `issue.args.sources` 汇总真实兵种，守方用 probe 的三种兵，城防用 `visibleWall`。

`visibleWall` 只读事实里已经公开的城防，不读隐藏耐久以外的秘密字段。

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test botPlan.test.js`

Run: `node --test botThink.test.js`

Expected: PASS

---

### Task 4: 堵住反复试探

**Files:**
- Modify: `server/botPlan.js`
- Modify: `server/botThink.js`
- Modify: `server/botActions.js`
- Test: `server/botPlan.test.js`
- Test: `server/botThink.test.js`

**Interfaces:**
- Consumes: `maxProbeTimes`、`probeTroops`、`probeStep`、已探明 `query.probes[cityId]`
- Produces:
  - 已探明目标的步骤只能是 `attack`、`chip`、`recruit`、补克制营，不能是 `probe`
  - 未知城 `failures >= maxProbeTimes` 时不再生成 `probe` 步骤
  - 试探行军在 `status === 'marching'` 且尚未进入交战时，`battleAbortIssues` 不召回该试探

- [ ] **Step 1: Write the failing test**

在 `server/botPlan.test.js` 追加：

```javascript
test('known hard city recruits instead of probing again', () => {
  const sample = world({
    money: 5000, food: 4000, troops: 8,
    buildings: ['field', 'field', 'field', 'field', 'market', 'barracks'],
    fed: true,
    probes: { c2: { ownerId: '', lastSend: 3, failures: 1, known: true, troops: 30, infantry: 30, archer: 0, cavalry: 0 } },
  });
  const plan = planOf(sample);
  const send = plan.current && plan.current.command === 'attack'
    ? (plan.current.args.sources || []).reduce((sum, row) => sum + row.troops, 0)
    : 0;
  assert.equal(plan.steps.some((step) => step.id === 'probe'), false);
  assert.equal(send > 0 && send <= 3, false);
  assert.equal(plan.current.command === 'recruit-troops' || plan.current.command === 'build' || send > 3, true);
});

test('unknown city stops probing after maxProbeTimes', () => {
  const sample = world({
    money: 5000, food: 4000, troops: 20,
    buildings: ['field', 'field', 'field', 'field', 'market', 'barracks'],
    fed: true,
    probes: { c2: { ownerId: '', lastSend: 6, failures: 2, known: false, nextSend: 9 } },
  });
  const plan = planOf(sample, {}, { ...defaultBotPlanConfig(), maxProbeTimes: 2 });
  assert.equal(plan.steps.some((step) => step.id === 'probe'), false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test botPlan.test.js`

Expected: FAIL，已探明硬城仍可能派出小股，或未知城在 `failures=2` 时仍生成 `probe`。

- [ ] **Step 3: Write minimal implementation**

在 `buildPlan` 生成 `probe` 步骤前增加：

```javascript
    const probeRow = target ? (query.probes && query.probes[target.id]) : null;
    const probeCount = probeRow ? Math.max(0, Math.floor(Number(probeRow.failures) || 0)) : 0;
    if (target && fieldsNeeded <= 0 && city && !probe && probeCount < cfg.maxProbeTimes) {
      // 现有试探步骤
    }
```

已探明分支保持：能赢走 `attack`，能削走 `chip`，否则只招兵或补营，不回退到 `probe`。

`hopelessAttack`：若目标未知且 `send >= cfg.probeTroops`，返回 `false`。

`battleAbortIssues`：若该城 probe 未知，且己方行军仍是 `marching`、没有 `battleId`，跳过召回。

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test botPlan.test.js`

Run: `node --test botThink.test.js`

Expected: PASS

---

### Task 5: 事实补上家族成员和城上官员

**Files:**
- Modify: `server/features/bots.js`
- Modify: `server/features/people.js`（仅当需要把只读查询挂到 `api`）
- Test: `server/botFacts.test.js`

**Interfaces:**
- Consumes: `api.familyOwnerOf`、`state.npcOwned`、`state.npcOffices`、`api.playerCities`
- Produces: `collectBotFacts(uid).people = { family: [{ id, name, appointable }], offices: [{ cityId, office, cardId }] }`

- [ ] **Step 1: Write the failing test**

在 `server/botFacts.test.js` 追加：在房间状态写入自己的家族成员和一座城的太守后，`collectBotFacts` 的 `people.family` 含该成员，`people.offices` 含该城 `taishou`。别人的家族不出现。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test botFacts.test.js`

Expected: FAIL，`facts.people` 为 `undefined`。

- [ ] **Step 3: Write minimal implementation**

在 `server/features/bots.js` 增加 `peopleFacts(uid)`，只收集该 `uid` 自己的家族和自己城上的官员。`collectBotFacts` 增加 `people: peopleFacts(uid)`。若 `people.js` 尚未导出所需只读函数，在该文件 `api` 赋值处挂上，不让 `bots.js` import `people.js`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test botFacts.test.js`

Expected: PASS

---

### Task 6: 外交记忆和临场倾向

**Files:**
- Create: `server/botMind.js`
- Test: `server/botMind.test.js`

**Interfaces:**
- Consumes: `facts.diplomacy`、`facts.map` 城主变化、`facts.schemes` 结果、`plan.memoryDays`、`plan.moodDays`
- Produces:
  - `updateBotMemory(mind, facts, selfId, day, planConfig)` 返回新的 `memory`
  - `updateBotMood(mind, facts, selfId, day, planConfig)` 返回 `{ pressure, momentum, grudgeId, untilDay }`
  - `memoryScoreAdjust(memory, otherId, day)`：背刺为负，长期未交战为正

- [ ] **Step 1: Write the failing test**

创建 `server/botMind.test.js`：

```javascript
import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryScoreAdjust, updateBotMemory, updateBotMood } from './botMind.js';

test('betrayal lowers alliance memory score', () => {
  const memory = updateBotMemory({}, {
    diplomacy: { relations: [{ a: 'B1', b: 'P2', kind: 'broken' }] },
  }, 'B1', 5, { memoryDays: 6 });
  assert.equal(memoryScoreAdjust(memory, 'P2', 5) < 0, true);
});

test('recent city loss raises pressure', () => {
  const mood = updateBotMood({ mood: { cities: 3, troops: 40 } }, {
    resources: { day: 4, self: { id: 'B1', cities: [{ id: 'c0' }], resources: { troops: 20 } } },
  }, 'B1', 4, { moodDays: 3 });
  assert.equal(mood.pressure > 0, true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test botMind.test.js`

Expected: FAIL，模块不存在。

- [ ] **Step 3: Write minimal implementation**

`server/botMind.js` 只根据自己看见的事件更新记忆。关系从 `facts.diplomacy.relations` 读。丢城通过比较 `mind.mood.cities` 与当前自己的城数。记忆条目带 `day`，超过 `memoryDays` 的扣分减半或清掉。不读取别人隐藏库存。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test botMind.test.js`

Expected: PASS

---

### Task 7: 中长期意图

**Files:**
- Create: `server/botIntent.js`
- Test: `server/botIntent.test.js`

**Interfaces:**
- Consumes: `query`、`facts`、`mind.intent`、`plan.switchMargin`、风格
- Produces: `planBotIntent({ facts, query, mind, style, planConfig })` 返回 `{ stance, focusPlayerId, focusCityId, flank, keep, reason }`

- [ ] **Step 1: Write the failing test**

创建 `server/botIntent.test.js`：

```javascript
import assert from 'node:assert/strict';
import test from 'node:test';
import { planBotIntent } from './botIntent.js';

test('keeps focus city while it is still attackable', () => {
  const intent = planBotIntent({
    facts: { victory: { roomMode: 'hegemony' }, resources: { day: 3 } },
    query: {
      lastHighest: { id: 'c9', attackable: true },
      neighbors: [
        { id: 'c2', attackable: true, ownerId: '', level: 1 },
        { id: 'c3', attackable: true, ownerId: '', level: 1 },
      ],
      probes: { c2: { known: true, troops: 8 } },
    },
    mind: { intent: { stance: 'expand', focusCityId: 'c2', focusPlayerId: '', flank: 'c2', keep: true } },
    style: { attack: 80, farm: 35, ally: 30, scheme: 45, caution: 25 },
    planConfig: { switchMargin: 8 },
  });
  assert.equal(intent.focusCityId, 'c2');
  assert.equal(intent.keep, true);
});

test('rebuilds intent after focus city is taken', () => {
  const intent = planBotIntent({
    facts: { victory: { roomMode: 'hegemony' }, resources: { day: 4, self: { id: 'B1', cities: [{ id: 'c2' }] } } },
    query: {
      lastHighest: { id: 'c9', attackable: true },
      neighbors: [{ id: 'c3', attackable: true, ownerId: '', level: 1 }],
      probes: {},
    },
    mind: { intent: { stance: 'expand', focusCityId: 'c2' } },
    style: { attack: 80, farm: 35, ally: 30, scheme: 45, caution: 25 },
    planConfig: { switchMargin: 8 },
  });
  assert.equal(intent.focusCityId, 'c3');
  assert.equal(intent.keep, false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test botIntent.test.js`

Expected: FAIL，模块不存在。

- [ ] **Step 3: Write minimal implementation**

焦点城仍可打、且自己尚未占领时维持。邻城分数必须高出当前焦点 `switchMargin` 才换城。焦点城已探明时，不因「再探别的城更便宜」换焦点。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test botIntent.test.js`

Expected: PASS

---

### Task 8: 阶段目标连续打分

**Files:**
- Create: `server/botScore.js`
- Test: `server/botScore.test.js`

**Interfaces:**
- Consumes: 风格、意图、记忆、临场倾向、`query`、`facts`
- Produces: `scoreBotGoals({ facts, query, mind, style, intent, planConfig })` 返回 `{ goals: [{ id, score, reason }], picked }`。`picked.id` 为 `survive` 时由硬约束直接给出，不走风格。

- [ ] **Step 1: Write the failing test**

创建 `server/botScore.test.js`：

```javascript
import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultBotStyles } from './botConfig.js';
import { scoreBotGoals } from './botScore.js';

function base(styleName) {
  return {
    facts: { victory: { roomMode: 'hegemony' }, resources: { day: 2, self: { resources: { food: 400, troops: 20, money: 400 } } } },
    query: { surviveReady: false, foodDays: 8, recruitReady: true, neighbors: [{ id: 'c2', attackable: true }], probes: { c2: { known: true, troops: 6, infantry: 6, archer: 0, cavalry: 0 } } },
    mind: { memory: {}, mood: { pressure: 0, momentum: 0 } },
    style: defaultBotStyles()[styleName],
    intent: { stance: 'expand', focusCityId: 'c2' },
    planConfig: { switchMargin: 8 },
  };
}

test('aggressive and steady pick different goals in the same scene', () => {
  const aggressive = scoreBotGoals(base('aggressive'));
  const steady = scoreBotGoals(base('steady'));
  assert.notEqual(aggressive.picked.id, steady.picked.id);
});

test('survive stays a hard constraint', () => {
  const input = base('aggressive');
  input.query.surviveReady = true;
  assert.equal(scoreBotGoals(input).picked.id, 'survive');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test botScore.test.js`

Expected: FAIL，模块不存在。

- [ ] **Step 3: Write minimal implementation**

每个候选目标分数限制在 0–100。出征分用推演剩余兵、守军下降和能否拿城，不只看 `win`。结盟分读取城数、接壤、公开胜负、压力和 `memoryScoreAdjust`。求稳在可出征时仍可因 `farm` 分更高而先补经济，但不得因此生成试探步骤。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test botScore.test.js`

Expected: PASS

---

### Task 9: 统一思考入口

**Files:**
- Modify: `server/botThink.js`
- Modify: `server/botPlan.js`
- Modify: `server/features/bots.js`
- Test: `server/botThink.test.js`

**Interfaces:**
- Consumes: Task 6–8 的 `updateBotMemory`、`updateBotMood`、`planBotIntent`、`scoreBotGoals`；现有 `planBotDay`、`surviveIssues`、`capBotIssues`
- Produces: `assembleBotThink({ facts, map, selfId, mind, maxActions, weights, style })`。`brain` 可忽略。返回值增加 `intent`、`scores`、`picked`

- [ ] **Step 1: Write the failing test**

在 `server/botThink.test.js` 追加：同一事实分别传入旧 `brain: 'scheme'` 与 `brain: 'weights'`，在相同 `style` 下发出的 `command` 和 `args` 相同。已探明且打不动时，结果里没有对该城 `troops <= 3` 的 `attack`。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test botThink.test.js`

Expected: FAIL，两套旧入口仍可能走出不同指令。

- [ ] **Step 3: Write minimal implementation**

`assembleBotThink` 顺序改为：查询 → 保命硬约束 → 更新记忆和临场 → 意图 → 打分 → 按入选目标生成步骤 → 过滤无望出征 → 召回 → 每日上限。删除对 `runBotScheme` / `runBotWeights` 的调用。`stepBotMind` 传入 `player.botStyle` 和 `player.botWeightConfig`。

`planBotDay` 增加参数 `intent` 和 `picked`：选城优先 `intent.focusCityId`；步骤种类服从 `picked.id`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test botThink.test.js`

Expected: PASS

---

### Task 10: 结盟指令

**Files:**
- Modify: `server/botActions.js`
- Modify: `server/botScore.js`
- Modify: `server/botThink.js`
- Test: `server/botActions.test.js`
- Test: `server/botScore.test.js`

**Interfaces:**
- Consumes: `facts.diplomacy.requests`、`weights.alliance`
- Produces:
  - `allianceIssues(query, facts, mind, scores)` 返回 `vassal-response` / `vassal-cabinet-apply-reply` / `vassal-request` / `vassal-cabinet-apply`
  - 动作表 `alliance.supported = true`，commands 含 `vassal-cabinet-apply-reply`

- [ ] **Step 1: Write the failing test**

在 `server/botActions.test.js` 追加：有一条 `role: 'incoming'` 的结盟请求时，`allianceIssues` 给出 `vassal-response`，`args.requestId` 对应该请求。背刺记忆使接受分低于拒绝分时，`args.accept` 为 `false`。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test botActions.test.js`

Expected: FAIL，`allianceIssues` 未导出。

- [ ] **Step 3: Write minimal implementation**

回应参数：`{ requestId, accept }`。求盟 / 纳盟：`vassal-request`，`{ to, kind }`，`kind` 为对方成为自己内阁或自己申请成为对方内阁，与现有 `requestVassal` 一致。附庸转内阁：`vassal-cabinet-apply`。内阁申请答复：`vassal-cabinet-apply-reply`，`{ requestId, accept }`。判断不用别人隐藏荣誉和隐藏库存。

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test botActions.test.js`

Run: `node --test botScore.test.js`

Expected: PASS

---

### Task 11: 任官

**Files:**
- Modify: `server/botActions.js`
- Modify: `server/botThink.js`
- Test: `server/botActions.test.js`

**Interfaces:**
- Consumes: `facts.people`
- Produces: `officeIssue(facts)` 在缺官且有可任命成员时返回 `{ command: 'npc-office-set', args: { cityId, office, id } }`；动作表 `office.supported = true`

- [ ] **Step 1: Write the failing test**

```javascript
test('office issue appoints an idle family member', () => {
  const issue = officeIssue({
    people: {
      family: [{ id: 'n1', name: '甲', appointable: true }],
      offices: [],
    },
    resources: { self: { cities: [{ id: 'c0', isMain: true }] } },
  });
  assert.equal(issue.command, 'npc-office-set');
  assert.equal(issue.args.cityId, 'c0');
  assert.equal(issue.args.id, 'n1');
  assert.equal(['taishou', 'sinong', 'sishang', 'xiaowei'].includes(issue.args.office), true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test botActions.test.js`

Expected: FAIL，`officeIssue` 未导出。

- [ ] **Step 3: Write minimal implementation**

主城优先补太守，再补司农、司商、校尉。没有 `appointable` 成员时返回 `null`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test botActions.test.js`

Expected: PASS

---

### Task 12: 运输

**Files:**
- Modify: `server/botActions.js`
- Test: `server/botActions.test.js`

**Interfaces:**
- Consumes: 自己各城钱粮兵、`facts.transports`、城上 `transportCooldownUntilMs`
- Produces: `transportIssue(query, facts)` 返回 `transport-resource` 或 `transport-task-create`；动作表 `transport.supported = true`

- [ ] **Step 1: Write the failing test**

构造主城粮 0、分城粮 80，断言发出 `transport-resource`，`kind` 为 `food`，源城是分城，目标是主城。源城冷却未结束时返回 `null`。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test botActions.test.js`

Expected: FAIL，`transportIssue` 未导出。

- [ ] **Step 3: Write minimal implementation**

只在自己的城之间运。一次性能补上缺口用 `transport-resource`；同一缺口连续存在且尚无进行中的任务时用 `transport-task-create`。不向别人的城运输。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test botActions.test.js`

Expected: PASS

---

### Task 13: 针对性计谋

**Files:**
- Modify: `server/botActions.js`
- Test: `server/botActions.test.js`

**Interfaces:**
- Consumes: `facts.schemes.recentIntel`、焦点城、冷却
- Produces: `schemeIssues(query, facts, planConfig, intent)`；无侦察存量时不返回 `scheme-steal`；侦察看见田地时 `scheme-fire` 的 `buildingId` 为 `field`

- [ ] **Step 1: Write the failing test**

```javascript
test('steal stays out without scouted stock', () => {
  const issues = schemeIssues(
    { probes: { c2: { known: true, troops: 8 } }, neighbors: [{ id: 'c2' }] },
    { schemes: { offices: [{ key: 'o1', cityId: 'c0' }], cooldowns: {}, recentIntel: [] } },
    { enableSchemeIntel: 1 },
    { focusCityId: 'c2' },
  );
  assert.equal(issues.some((issue) => issue.command === 'scheme-steal'), false);
});

test('fire prefers a scouted field', () => {
  const issues = schemeIssues(
    { probes: { c2: { known: true, troops: 8 } }, neighbors: [{ id: 'c2' }] },
    { schemes: { offices: [{ key: 'o1', cityId: 'c0' }], cooldowns: {}, recentIntel: [{ cityId: 'c2', intel: { buildings: [{ id: 'field' }], resources: { money: 10, food: 10 } } }] } },
    { enableSchemeIntel: 1 },
    { focusCityId: 'c2' },
  );
  const fire = issues.find((issue) => issue.command === 'scheme-fire');
  assert.equal(fire.args.buildingId, 'field');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test botActions.test.js`

Expected: FAIL，`schemeIssues` 未导出，或盗窃仍会发出。

- [ ] **Step 3: Write minimal implementation**

保留现有 `schemeIntelIssue`。没有幕府时，打分可把盖幕府作为 `build` 步骤，建筑 id 为 `shogunate`。新增计谋只使用 `recentIntel` 里该城的 `resources` 和 `buildings`。`scheme-claim` 在 `pendingClaims > 0` 时发出。动作表计谋 commands 补全为规格所列八种。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test botActions.test.js`

Expected: PASS

---

### Task 14: 日志和回放

**Files:**
- Modify: `server/features/bots.js`
- Modify: `server/botReplay.js`
- Modify: `server/botLogExport.js`
- Test: `server/botReplay.test.js`
- Test: `server/botLog.test.js`

**Interfaces:**
- Consumes: `assembleBotThink` 新返回值
- Produces: 思考行增加 `intent`、`scores`、`picked`、`style`、`mood`、`memory` 摘要；回放调用统一入口

- [ ] **Step 1: Write the failing test**

在 `server/botReplay.test.js` 追加：构造一行不含 `scheme`、只含 `weights` 和 `style` 的新日志，回放指令与记录一致。再构造一行旧日志仍带 `brain: 'scheme'` 和 `scheme`，回放不抛错。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test botReplay.test.js`

Expected: FAIL，回放仍把 `brain` 传给旧分路，或新字段缺失导致指令对不上。

- [ ] **Step 3: Write minimal implementation**

`logThink` 写入新字段。第一行仍写共用配置全文，并写 `style`。`replayBotLog` 调用：

```javascript
    const assembled = assembleBotThink({
      facts: row.facts,
      map: row.map,
      selfId: row.id,
      mind: row.mind,
      maxActions: row.maxActions,
      weights: row.weights || prev.weights,
      style: row.style || prev.style || 'steady',
    });
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test botReplay.test.js`

Run: `node --test botLog.test.js`

Expected: PASS

---

### Task 15: 管理后台

**Files:**
- Modify: `client/admin/admin.js`
- Modify: `client/admin/index.html`
- Modify: `client/js/botAdminTabsUi.test.js`

**Interfaces:**
- Consumes: Task 1 的计划字段和风格，Task 2 的名单 `style`
- Produces: 机器人页只留名单、共用、动作对照；名单列改为名字和风格

- [ ] **Step 1: Write the failing test**

改 `client/js/botAdminTabsUi.test.js`：

```javascript
test('机器人页用三个标签页分开名单、共用和动作对照', () => {
  assert.match(adminHtml, /名单、共用、动作对照分开配置/);
  assert.match(adminJs, /\['roster',\s*'名单'\]/);
  assert.match(adminJs, /\['daily',\s*'共用'\]/);
  assert.match(adminJs, /\['actions',\s*'动作对照'\]/);
  assert.doesNotMatch(adminJs, /\['scheme',\s*'方案模型'\]/);
  assert.doesNotMatch(adminJs, /\['weights',\s*'决策模型'\]/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/js/botAdminTabsUi.test.js`

工作目录：仓库根目录。

Expected: FAIL，页面仍写着五个标签。

- [ ] **Step 3: Write minimal implementation**

`BOT_ADMIN_TABS` 只留三项。名单表头改为「名字」「风格」，选项为进取、求稳、结交。`BOT_PLAN_FIELDS` 追加 `maxProbeTimes`、`switchMargin`、`memoryDays`、`moodDays`。共用页增加三档风格默认数字。`index.html` 说明改成「名单、共用、动作对照分开配置」。保存仍走现有机器人保存接口，名单提交 `style`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test client/js/botAdminTabsUi.test.js`

Expected: PASS

- [ ] **Step 5: Verify in the browser**

打开 `http://127.0.0.1:3000/admin/`，进入「机器人」。确认只有三个标签；名单能选风格；共用页能看到连续试探上限和换向差额。不要点「恢复默认」，不要重置「默认方案test」。

---

### Task 16: 回归

**Files:**
- Test: 现有机器人测试文件

**Interfaces:**
- Consumes: Task 1–15 的全部产出
- Produces: 规格测试节列出的命令全部通过

- [ ] **Step 1: Run server tests one file at a time**

在 `server\` 下依次执行：

```
node --test botConfig.test.js
node --test botRoster.test.js
node --test botMind.test.js
node --test botIntent.test.js
node --test botScore.test.js
node --test botPlan.test.js
node --test botThink.test.js
node --test botActions.test.js
node --test botFacts.test.js
node --test botReplay.test.js
node --test botLog.test.js
node --test botSeat.test.js
node --test botCommand.test.js
```

Expected: 每个文件 fail 0。

- [ ] **Step 2: Run the admin tab test**

在仓库根目录执行：`node --test client/js/botAdminTabsUi.test.js`

Expected: PASS

- [ ] **Step 3: Check probe metrics on a known hard city fixture**

用 Task 4 的已探明硬城局面再跑一次 `planBotDay`，确认 `steps` 里没有 `id: 'probe'`，且 `mind.metrics` 若已接入则该城 `probes` 不再增加。

---

## Self-Review

规格覆盖：

- 融合一套思考：Task 9
- 风格打分：Task 1、2、8、15
- 中长期意图：Task 7
- 连续打分：Task 8
- 临场倾向和外交记忆：Task 6
- 防止反复试探：Task 3、4
- 结盟、任官、运输、计谋：Task 10–13
- 事实、日志、回放、后台：Task 5、14、15
- 回归：Task 16

未纳入本次：税率、叛乱、通知、聊天、主公技能，与规格「不在这次做」一致。
