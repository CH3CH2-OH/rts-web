# 机器人目标与步骤计划 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 机器人每天先写下要赢本局的目标和未完成步骤，再按当场数据和公开规则倒推盖田、留兵、招兵和出征；出征不再使用“守军加 1”的固定门槛。

**Architecture:** 新增纯计算模块 `server/botPlan.js`。`assembleBotThink` 先收集查询，再调用 `planBotDay`，把计划写入心智。方案脑和权重脑有可执行的当前步骤时发计划指令，没有步骤时才回到原来的即时开关。事实层补上田地和坊市产出、每日保底产出、兵力伤害倍数档。日志和回放带上计划摘要。

**Tech Stack:** Node.js ES modules、`node:test`、现有 `botQueries` / `runBotScheme` / `runBotWeights` / `assembleBotThink`、`hitDamage`、`damageRatioMultiplier`。

## Global Constraints

- 规格是 `docs/superpowers/specs/2026-12-29-bot-goal-plan-design.md`。
- 最高目标是赢下本局。争霸局去占领尚未被自己或自己势力占领的最高等级城。
- 第一版计划链：缺兵 → 缺粮 → 盖田 → 留 1 兵 → 招兵；粮和可出征兵力够用后再出征。
- 出征不设固定兵力门槛。已探明目标用当场兵力、克制和 `battleDamageLevels` 推演。未探明目标仍先试探，第一次合计 3 兵，优先步兵。
- 决策层不得读取未探明城池的隐藏守军和兵种。不从事实层删掉别人城池和中立城的隐藏库存。
- 招兵数量和总兵力不加新上限。
- 第一版指令仍然只有建造、招兵、取消招兵、出征、召回、留守。
- 结盟、主公技能、任官、计谋、运输、拆除建筑、管理后台计划页都不做。
- 已经把建筑位盖满、且没有田地的旧局，这一版不靠拆除来救。
- `server/index.js` 不新增玩法函数。功能模块之间不互相 import。纯计算放 `server/bot*.js`。
- 测试在 PowerShell 里一条一条跑，不把多个文件交给同一次 `node --test`。服务端测试的工作目录是 `server\`。
- 测试用 `RTS_DATA_DIR` 指到临时目录。`botFacts.test.js` 已通过 `server/botTestEnv.js` 设置。
- 不提交，除非用户明确要求。
- 不更新测试服务器，除非用户明确要求。
- 重启只动这台电脑上的本地服务。
- 不重置后台已保存的方案「默认方案test」。
- 不给招兵数量或总兵力加新上限。

## File Structure

- Create: `server/botPlan.js` — 每日目标、步骤、出征推演、维持或推翻。不碰房间 `state`，不发指令。
- Create: `server/botPlan.test.js` — 规格里的计划用例。
- Modify: `server/features/bots.js` — `ruleFacts()` 补公开产出和伤害倍数；`logThink` 写入计划摘要。
- Modify: `server/botThink.js` — 思考时先算计划，保命后重算，有当前步骤时发计划指令。
- Modify: `server/botScheme.js` — `runBotScheme` 先读计划。
- Modify: `server/botWeights.js` — `runBotWeights` 先读计划。权重脑原来的 `mind.goal` 仍表示上一拍即时动作，计划放在 `mind.plan`。
- Modify: `server/botActions.js` — 取消 `knownNeed` 的守军加 1 门槛；已知目标的出兵数改由推演决定。
- Modify: `server/botLog.js` — 如需压缩计划，增加 `compactBotPlan` 的调用点；计划压缩函数放在 `botPlan.js`。
- Modify: `server/botLogExport.js` — 导出思考行时打印目标、维持、当前步骤和原因。
- Modify: `server/botReplay.js` — 回放继续走 `assembleBotThink`，因此会重算计划。
- Modify: `server/botFacts.test.js`、`botThink.test.js`、`botScheme.test.js`、`botWeights.test.js`、`botActions.test.js`、`botReplay.test.js`、`botLog.test.js` — 按新规则改旧断言并补规格用例。

---

### Task 1: 事实补上公开产出和伤害倍数

**Files:**
- Modify: `server/features/bots.js:374-395`
- Test: `server/botFacts.test.js`

**Interfaces:**
- Consumes: `api.cfg()`、`api.roomBuildings()`
- Produces: `facts.rules.minDailyFood`、`facts.rules.minDailyMoney`、`facts.rules.battleDamageLevels`、`facts.rules.buildings[].produce`、`facts.rules.buildings[].output`

- [ ] **Step 1: Write the failing test**

在 `server/botFacts.test.js` 的 `fact collection adds room rules and this bot seize offers` 里，把 `api.cfg` 和 `api.roomBuildings` 的桩改成：

```javascript
  api.cfg = () => ({
    victoryMode: 'honor',
    troopFoodPerDay: 80,
    recruitPrice: 200,
    recruitPayKind: 'money',
    buildingLimit: 8,
    maxConcurrentBuilds: 3,
    minDailyFood: 100,
    minDailyMoney: 100,
    battleDamageLevels: [{ times: 3, multiplier: 2 }, { times: 5, multiplier: 3 }],
  });
  api.roomBuildings = () => ([
    { id: 'field', costMoney: 200, costFood: 0, costTroops: 1, enabled: true, maxCount: 4, produce: 'food', output: 40 },
    { id: 'market', costMoney: 50, costFood: 10, costTroops: 0, enabled: true, maxCount: 2, produce: 'money', output: 30 },
  ]);
```

并在现有断言后追加：

```javascript
      assert.equal(facts.rules.minDailyFood, 100);
      assert.equal(facts.rules.minDailyMoney, 100);
      assert.equal(facts.rules.buildings[0].produce, 'food');
      assert.equal(facts.rules.buildings[0].output, 40);
      assert.equal(facts.rules.buildings[1].produce, 'money');
      assert.equal(facts.rules.buildings[1].output, 30);
      assert.deepEqual(facts.rules.battleDamageLevels, [
        { times: 3, multiplier: 2 },
        { times: 5, multiplier: 3 },
      ]);
```

- [ ] **Step 2: Run test to verify it fails**

Run:

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botFacts.test.js
```

Expected: FAIL，`facts.rules.minDailyFood` 为 `undefined`，或 `buildings[0].produce` 为 `undefined`。

- [ ] **Step 3: Write minimal implementation**

把 `server/features/bots.js` 的 `ruleFacts()` 改成：

```javascript
function ruleFacts() {
  const conf = typeof api.cfg === 'function' ? api.cfg() || {} : {};
  const fromRoom = typeof api.roomBuildings === 'function' ? api.roomBuildings() : null;
  const buildings = Array.isArray(fromRoom) && fromRoom.length
    ? fromRoom
    : (Array.isArray(conf.buildings) ? conf.buildings : []);
  const levels = Array.isArray(conf.battleDamageLevels) ? conf.battleDamageLevels : [];
  return {
    troopFoodPerDay: Math.max(0, Math.floor(Number(conf.troopFoodPerDay) || 0)),
    recruitPrice: Math.max(1, Math.floor(Number(conf.recruitPrice) || 1)),
    recruitPayKind: conf.recruitPayKind || 'money',
    buildingLimit: Math.max(0, Math.floor(Number(conf.buildingLimit) || 0)),
    maxConcurrentBuilds: Math.max(0, Math.floor(Number(conf.maxConcurrentBuilds) || 0)),
    minDailyFood: Math.max(0, Math.floor(Number(conf.minDailyFood) || 0)),
    minDailyMoney: Math.max(0, Math.floor(Number(conf.minDailyMoney) || 0)),
    battleDamageLevels: levels.map((row) => ({
      times: Number(row && row.times) || 0,
      multiplier: Number(row && row.multiplier) || 0,
    })).filter((row) => row.times > 0),
    buildings: buildings.map((row) => ({
      id: row && row.id ? String(row.id) : '',
      costMoney: Math.max(0, Math.floor(Number(row && row.costMoney) || 0)),
      costFood: Math.max(0, Math.floor(Number(row && row.costFood) || 0)),
      costTroops: Math.max(0, Math.floor(Number(row && row.costTroops) || 0)),
      enabled: row && row.enabled !== false,
      maxCount: Math.max(0, Math.floor(Number(row && row.maxCount) || 0)),
      produce: row && row.produce ? String(row.produce) : 'none',
      output: Math.max(0, Math.floor(Number(row && row.output) || 0)),
    })).filter((row) => row.id),
  };
}
```

`minDailyFood` / `minDailyMoney` 是规则页能看见的每日保底，计划用它们加田地和坊市产出算出每日粮。它们不是隐藏守军。

- [ ] **Step 4: Run test to verify it passes**

Run:

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botFacts.test.js
```

Expected: PASS。`queries omit hidden neighbor troops even when facts still carry them` 仍然通过。

- [ ] **Step 5: Commit**

不要提交，除非用户明确要求。

---

### Task 2: 计划层倒推盖田、留兵、招兵

**Files:**
- Create: `server/botPlan.js`
- Test: `server/botPlan.test.js`

**Interfaces:**
- Consumes: `facts.rules`、`botQueries` 的 `cities` / `foodDays` / `recruitQty` / `probes` / `lastHighest` / `neighbors`
- Produces:
  - `planBotDay({ facts, query, mind, forceReplan })` → `{ goal, steps, current, keep, reason, stamp }`
  - `planIssues(plan)` → `[{ branch, command, args, title }]`
  - `compactBotPlan(plan)` → `{ goal, keep, reason, current, steps }`
  - `estimateFight(attack, defend, levels)` → `{ attackerLeft, defenderLeft, win, weakened }`
  - `goal` 形状：`{ win, targetId, gap }`
  - `current` / `steps[]` 形状：`{ id, command, args, needFields?, needTroops? }`

- [ ] **Step 1: Write the failing test**

创建 `server/botPlan.test.js`：

```javascript
import assert from 'node:assert/strict';
import test from 'node:test';
import { botQueries } from './botScheme.js';
import { compactBotPlan, estimateFight, planBotDay, planIssues } from './botPlan.js';

function rules(extra) {
  return {
    troopFoodPerDay: 80,
    recruitPrice: 200,
    recruitPayKind: 'money',
    buildingLimit: 8,
    maxConcurrentBuilds: 3,
    minDailyFood: 100,
    minDailyMoney: 100,
    battleDamageLevels: [{ times: 3, multiplier: 2 }, { times: 5, multiplier: 3 }, { times: 8, multiplier: 4 }],
    buildings: [
      { id: 'field', costMoney: 200, costFood: 0, costTroops: 1, enabled: true, maxCount: 4, produce: 'food', output: 40 },
      { id: 'market', costMoney: 50, costFood: 100, costTroops: 0, enabled: true, maxCount: 2, produce: 'money', output: 30 },
      { id: 'barracks', costMoney: 60, costFood: 20, costTroops: 0, enabled: true, maxCount: 2, produce: 'none', output: 0 },
    ],
    ...(extra || {}),
  };
}

function fedRules() {
  return rules({
    troopFoodPerDay: 10,
    buildings: [
      { id: 'field', costMoney: 200, costFood: 0, costTroops: 1, enabled: true, maxCount: 4, produce: 'food', output: 80 },
      { id: 'market', costMoney: 50, costFood: 100, costTroops: 0, enabled: true, maxCount: 2, produce: 'money', output: 30 },
      { id: 'barracks', costMoney: 60, costFood: 20, costTroops: 0, enabled: true, maxCount: 2, produce: 'none', output: 0 },
    ],
  });
}

function world({ money, food, troops, buildings, neighborTroops, probes, day, fed }) {
  const built = buildings || [];
  return {
    facts: {
      rules: fed ? fedRules() : rules(),
      victory: { roomMode: 'hegemony', victoryMode: 'city' },
      marches: [],
      resources: {
        day: day || 2,
        self: {
          id: 'B1',
          factionRootId: 'B1',
          resources: { money, food, troops, honor: 1 },
          buildings: { completed: built.map((id) => ({ id, cityId: 'c0' })), pending: [] },
          cities: [{
            id: 'c0', isMain: true, x: 1, y: 1, buildingCount: built.length,
            resources: { money, food, troops, infantry: troops, archer: 0, cavalry: 0 },
          }],
        },
        players: [
          { id: 'B1', factionRootId: 'B1', resources: { troops, food, honor: 1 }, cities: [{ id: 'c0' }] },
        ],
        neutralCities: [{ cityId: 'c2', troops: neighborTroops == null ? 8 : neighborTroops, infantry: neighborTroops == null ? 8 : neighborTroops, archer: 0, cavalry: 0 }],
      },
    },
    map: {
      cities: [
        { id: 'c0', x: 1, y: 1, level: 1, factionRootId: 'B1', ownerId: 'B1', attackable: false, neighborIds: ['c2'] },
        { id: 'c2', x: 2, y: 1, level: 2, factionRootId: '', ownerId: '', attackable: true, neighborIds: ['c0'] },
      ],
    },
    probes: probes || {},
  };
}

function planOf(sample, mind) {
  const query = botQueries(sample.facts, sample.map, 'B1', { probes: sample.probes });
  return planBotDay({ facts: sample.facts, query, mind: mind || {} });
}

test('short troops and low daily food keep one troop and build a field first', () => {
  const sample = world({ money: 500, food: 500, troops: 3, buildings: [], neighborTroops: 8 });
  const plan = planOf(sample);
  assert.equal(plan.current.id, 'build-field');
  assert.equal(plan.current.command, 'build');
  assert.equal(plan.current.args.id, 'field');
  assert.equal(plan.steps.some((step) => step.command === 'attack'), false);
  assert.equal(plan.goal.win, '占领最高等级城');
});

test('zero troops recruit one before trying to build a field', () => {
  const sample = world({ money: 500, food: 500, troops: 0, buildings: [], neighborTroops: 8 });
  const plan = planOf(sample);
  assert.equal(plan.current.id, 'recruit-one');
  assert.equal(plan.current.command, 'recruit-troops');
  assert.equal(plan.current.args.qty, 1);
});

test('empty slots do not fill markets before planned fields', () => {
  const sample = world({ money: 5000, food: 500, troops: 3, buildings: [], neighborTroops: 8 });
  const plan = planOf(sample);
  assert.equal(plan.steps.some((step) => step.command === 'build' && step.args.id === 'market'), false);
  assert.equal(plan.current.args.id, 'field');
});

test('unknown targets do not read hidden neighbor troops', () => {
  const low = world({ money: 5000, food: 2000, troops: 20, buildings: ['field', 'field', 'field', 'field', 'barracks'], neighborTroops: 6, fed: true });
  const high = world({ money: 5000, food: 2000, troops: 20, buildings: ['field', 'field', 'field', 'field', 'barracks'], neighborTroops: 300, fed: true });
  const first = planOf(low);
  const second = planOf(high);
  assert.equal(first.current.command, 'attack');
  assert.equal(second.current.command, 'attack');
  const send = (plan) => (plan.current.args.sources || []).reduce((sum, row) => sum + row.troops, 0);
  assert.equal(send(first), 3);
  assert.equal(send(second), 3);
  assert.equal(first.current.args.sources[0].unitType, 'infantry');
});

test('known targets use counters and damage levels instead of defender plus one', () => {
  const sample = world({
    money: 5000,
    food: 4000,
    troops: 12,
    buildings: ['field', 'field', 'field', 'field', 'barracks'],
    fed: true,
    probes: {
      c2: { ownerId: '', lastSend: 3, failures: 1, known: true, troops: 10, infantry: 10, archer: 0, cavalry: 0 },
    },
  });
  sample.facts.resources.self.cities[0].resources.archer = 12;
  sample.facts.resources.self.cities[0].resources.infantry = 0;
  sample.facts.resources.self.resources.troops = 12;
  const plan = planOf(sample);
  assert.equal(plan.current.command, 'attack');
  const send = (plan.current.args.sources || []).reduce((sum, row) => sum + row.troops, 0);
  assert.equal(send < 11, true);
  const fight = estimateFight(
    { infantry: 0, archer: send, cavalry: 0 },
    { infantry: 10, archer: 0, cavalry: 0 },
    sample.facts.rules.battleDamageLevels,
  );
  assert.equal(fight.win, true);
});

test('a weaker known army may chip if the defender is weakened and field keep remains', () => {
  const sample = world({
    money: 5000,
    food: 4000,
    troops: 6,
    buildings: ['field', 'field', 'field', 'field', 'barracks'],
    fed: true,
    probes: {
      c2: { ownerId: '', lastSend: 3, failures: 1, known: true, troops: 20, infantry: 20, archer: 0, cavalry: 0 },
    },
  });
  const plan = planOf(sample);
  assert.equal(plan.current.command, 'attack');
  const send = (plan.current.args.sources || []).reduce((sum, row) => sum + row.troops, 0);
  assert.equal(send >= 1, true);
  assert.equal(send <= 5, true);
});

test('keep the old plan when the current step can still finish', () => {
  const sample = world({ money: 500, food: 500, troops: 3, buildings: [], neighborTroops: 8 });
  const first = planOf(sample);
  const second = planOf(sample, { plan: first });
  assert.equal(second.keep, true);
  assert.equal(second.reason, '旧计划仍能完成目标');
  assert.equal(second.current.id, first.current.id);
});

test('replan when the field step can no longer be paid', () => {
  const sample = world({ money: 500, food: 500, troops: 3, buildings: [], neighborTroops: 8 });
  const first = planOf(sample);
  sample.facts.resources.self.resources.money = 10;
  sample.facts.resources.self.cities[0].resources.money = 10;
  const second = planOf(sample, { plan: first });
  assert.equal(second.keep, false);
  assert.equal(second.reason, '当前步骤已经做不成');
});

test('replan when a newly known garrison changes the key numbers', () => {
  const sample = world({
    money: 5000,
    food: 4000,
    troops: 20,
    buildings: ['field', 'field', 'field', 'field'],
  });
  sample.fed = true;
  sample.facts.rules = fedRules();
  sample.facts.resources.self.buildings.completed = ['field', 'field', 'field', 'field', 'barracks'].map((id) => ({ id, cityId: 'c0' }));
  sample.facts.resources.self.cities[0].buildingCount = 5;
  const first = planOf(sample);
  sample.probes = {
    c2: { ownerId: '', lastSend: 3, failures: 1, known: true, troops: 10, infantry: 10, archer: 0, cavalry: 0 },
  };
  const second = planOf(sample, { plan: first });
  assert.equal(second.keep, false);
  assert.equal(second.reason, '关键数字变了');
});

test('plan issues and compact summary keep command fields', () => {
  const sample = world({ money: 500, food: 500, troops: 3, buildings: [], neighborTroops: 8 });
  const plan = planOf(sample);
  const issues = planIssues(plan);
  assert.equal(issues[0].command, 'build');
  assert.deepEqual(compactBotPlan(plan).current.id, 'build-field');
});

test('barracks wait until daily food can feed the planned army', () => {
  const hungry = world({ money: 5000, food: 2000, troops: 8, buildings: [], neighborTroops: 8 });
  const hungryPlan = planOf(hungry);
  assert.equal(hungryPlan.steps.some((step) => step.command === 'build' && step.args.id === 'barracks'), false);
  const fed = world({
    money: 5000,
    food: 2000,
    troops: 8,
    buildings: ['field', 'field', 'field', 'field'],
    neighborTroops: 8,
    fed: true,
  });
  const fedPlan = planOf(fed);
  assert.equal(fedPlan.steps.some((step) => step.id === 'build-barracks'), true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run:

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botPlan.test.js
```

Expected: FAIL，`Cannot find module` 或 `planBotDay` 未定义。

- [ ] **Step 3: Write minimal implementation**

创建 `server/botPlan.js`：

```javascript
/**
 * 机器人目标与步骤计划。纯计算，不碰房间 state，不发指令。
 */

import { UNIT_TYPES, hitDamage } from './unitTypes.js';
import { damageRatioMultiplier } from './battleArrival.js';

const PROBE_TROOPS = 3;

function n(value) {
  return Math.max(0, Math.floor(Number(value) || 0));
}

function buildingOf(rules, id) {
  return ((rules && rules.buildings) || []).find((row) => row && row.id === id && row.enabled !== false) || null;
}

function countsOfArmy(row) {
  const infantry = n(row && row.infantry);
  const archer = n(row && row.archer);
  const cavalry = n(row && row.cavalry);
  const typed = infantry + archer + cavalry;
  if (typed > 0) return { infantry, archer, cavalry, troops: typed };
  const troops = n(row && row.troops);
  return { infantry: troops, archer: 0, cavalry: 0, troops };
}

function majorityType(counts) {
  let best = 'infantry';
  let most = -1;
  for (const type of UNIT_TYPES) {
    if (counts[type] > most) {
      most = counts[type];
      best = type;
    }
  }
  return best;
}

function applyLoss(counts, loss) {
  const total = counts.troops;
  const dead = Math.min(total, Math.max(0, Math.floor(Number(loss) || 0)));
  if (dead <= 0) return { ...counts };
  const next = { infantry: counts.infantry, archer: counts.archer, cavalry: counts.cavalry, troops: 0 };
  let left = dead;
  for (const type of UNIT_TYPES) {
    const take = Math.min(next[type], Math.floor((dead * next[type]) / total));
    next[type] -= take;
    left -= take;
  }
  for (const type of UNIT_TYPES) {
    if (left <= 0) break;
    const take = Math.min(next[type], left);
    next[type] -= take;
    left -= take;
  }
  next.troops = next.infantry + next.archer + next.cavalry;
  return next;
}

function sideDamage(from, to, levels, side) {
  if (from.troops <= 0 || to.troops <= 0) return 0;
  const mul = damageRatioMultiplier(levels, from.troops, to.troops, side);
  const defendType = majorityType(to);
  let dmg = 0;
  for (const type of UNIT_TYPES) dmg += from[type] * hitDamage(type, defendType) * mul;
  return dmg;
}

export function estimateFight(attack, defend, levels) {
  let a = countsOfArmy(attack);
  let d = countsOfArmy(defend);
  const startD = d.troops;
  const rows = Array.isArray(levels) ? levels : [];
  for (let tick = 0; tick < 400 && a.troops > 0 && d.troops > 0; tick += 1) {
    const ad = sideDamage(a, d, rows, 'attacker');
    const dd = sideDamage(d, a, rows, 'defender');
    a = applyLoss(a, dd);
    d = applyLoss(d, ad);
  }
  return {
    attackerLeft: a,
    defenderLeft: d,
    win: d.troops <= 0 && a.troops > 0,
    weakened: d.troops < startD,
  };
}

function mainCity(query) {
  return (query.cities || []).find((row) => row && row.isMain) || (query.cities || [])[0] || null;
}

function ownTroops(query) {
  return (query.cities || []).reduce((sum, city) => sum + n(city && city.troops), 0);
}

function ownDaily(query, facts) {
  const rules = (facts && facts.rules) || {};
  const cities = query.cities || [];
  const cityCount = Math.max(1, cities.length);
  let food = n(rules.minDailyFood) * cityCount;
  let money = n(rules.minDailyMoney) * cityCount;
  const field = buildingOf(rules, 'field');
  const market = buildingOf(rules, 'market');
  for (const city of cities) {
    const built = city.readyBuilt || city.built || {};
    if (field && field.produce === 'food') food += n(built.field) * n(field.output);
    if (market && market.produce === 'money') money += n(built.market) * n(market.output);
  }
  return { food, money };
}

function fieldKeep(rules) {
  const field = buildingOf(rules, 'field');
  return n(field && field.costTroops);
}

function freeSlots(query, facts) {
  const city = mainCity(query);
  const limit = n(facts && facts.rules && facts.rules.buildingLimit);
  if (!city || limit <= 0) return 0;
  return Math.max(0, limit - n(city.buildingCount));
}

function canPayBuild(city, query, def) {
  if (!city || !def) return false;
  const money = city.money != null ? n(city.money) : n(query.money);
  const food = city.food != null ? n(city.food) : n(query.food);
  const troops = city.troops != null ? n(city.troops) : n(query.marchTroops);
  return money >= n(def.costMoney) && food >= n(def.costFood) && troops >= n(def.costTroops);
}

function neededFields(query, facts, plannedTroops) {
  const rules = (facts && facts.rules) || {};
  const field = buildingOf(rules, 'field');
  if (!field || field.produce !== 'food') return 0;
  const upkeep = n(rules.troopFoodPerDay) || 1;
  const have = ownDaily(query, facts).food;
  const need = Math.max(0, plannedTroops) * upkeep;
  if (have >= need) return 0;
  const output = Math.max(1, n(field.output));
  const city = mainCity(query);
  const built = city ? n((city.readyBuilt || city.built || {}).field) : 0;
  const maxAdd = Math.max(0, n(field.maxCount) - built);
  return Math.min(maxAdd, Math.ceil((need - have) / output));
}

function knownProbe(query, cityId) {
  const probe = query && query.probes && query.probes[cityId];
  return probe && probe.known ? probe : null;
}

function pickTarget(query, facts) {
  const victory = (facts && facts.victory) || {};
  if (victory.roomMode === 'hegemony' && query.lastHighest && query.lastHighest.id && query.lastHighest.attackable) {
    return query.lastHighest;
  }
  const neighbors = (query.neighbors || []).filter((row) => row && row.attackable);
  neighbors.sort((a, b) => (n(b.level) - n(a.level)) || String(a.id).localeCompare(String(b.id)));
  return neighbors[0] || null;
}

function pickSources(query, want, keep) {
  const city = mainCity(query);
  if (!city) return [];
  const spare = Math.max(0, n(city.troops) - Math.max(0, keep));
  let left = Math.min(Math.max(0, want), spare);
  if (left < 1) return [];
  const sources = [];
  for (const type of UNIT_TYPES) {
    const take = Math.min(n(city[type]), left);
    if (take < 1) continue;
    sources.push({ type: 'city', cityId: city.id, unitType: type, troops: take });
    left -= take;
    if (left <= 0) break;
  }
  return sources;
}

function armyFromSources(sources) {
  const army = { infantry: 0, archer: 0, cavalry: 0, troops: 0 };
  for (const row of sources || []) {
    const type = UNIT_TYPES.includes(row.unitType) ? row.unitType : 'infantry';
    army[type] += n(row.troops);
    army.troops += n(row.troops);
  }
  return army;
}

function minWinSend(query, defend, levels, keep) {
  const city = mainCity(query);
  const available = Math.max(0, n(city && city.troops) - keep);
  for (let send = 1; send <= available; send += 1) {
    const sources = pickSources(query, send, keep);
    const fight = estimateFight(armyFromSources(sources), defend, levels);
    if (fight.win) return { send, sources, fight };
  }
  return null;
}

function chipSend(query, defend, levels, keep) {
  const city = mainCity(query);
  const available = Math.max(0, n(city && city.troops) - keep);
  if (available < 1) return null;
  const sources = pickSources(query, available, keep);
  const fight = estimateFight(armyFromSources(sources), defend, levels);
  if (!fight.weakened) return null;
  return { send: available, sources, fight };
}

function planStamp(facts, query, mind) {
  const known = {};
  for (const [id, probe] of Object.entries((query && query.probes) || {})) {
    if (probe && probe.known) known[id] = n(probe.troops);
  }
  const daily = ownDaily(query, facts);
  const rejected = Object.keys((mind && mind.rejected) || {}).sort();
  return JSON.stringify({
    roomMode: facts && facts.victory && facts.victory.roomMode || '',
    victoryMode: facts && facts.victory && facts.victory.victoryMode || '',
    cities: (query.cities || []).map((city) => city && city.id).filter(Boolean).sort(),
    troops: ownTroops(query),
    dailyFood: daily.food,
    dailyMoney: daily.money,
    highest: query.lastHighest && query.lastHighest.id || '',
    known,
    rejected,
  });
}

function stepDone(step, query) {
  if (!step) return true;
  const city = mainCity(query);
  if (step.id === 'build-field') {
    const built = city && (city.readyBuilt || city.built) || {};
    return n(built.field) >= n(step.needFields);
  }
  if (step.id === 'recruit-one' || step.id === 'recruit') return ownTroops(query) >= n(step.needTroops);
  return false;
}

function currentFeasible(step, query, facts) {
  if (!step || !step.command) return false;
  const city = mainCity(query);
  const rules = (facts && facts.rules) || {};
  if (step.command === 'build') {
    const def = buildingOf(rules, step.args && step.args.id);
    return freeSlots(query, facts) > 0 && canPayBuild(city, query, def);
  }
  if (step.command === 'recruit-troops') return n(step.args && step.args.qty) >= 1 && !!city;
  if (step.command === 'attack') {
    const send = ((step.args && step.args.sources) || []).reduce((sum, row) => sum + n(row.troops), 0);
    return send >= 1 && ownTroops(query) >= send;
  }
  return true;
}

function nextOpenStep(steps, query, facts) {
  return (steps || []).find((step) => !stepDone(step, query) && currentFeasible(step, query, facts)) || null;
}

function buildPlan(facts, query, mind) {
  const rules = (facts && facts.rules) || {};
  const city = mainCity(query);
  const troops = ownTroops(query);
  const keep = fieldKeep(rules);
  const target = pickTarget(query, facts);
  const probe = target ? knownProbe(query, target.id) : null;
  const plannedTroops = Math.max(troops, probe ? n(probe.troops) : PROBE_TROOPS, troops + 1);
  const fieldsNeeded = neededFields(query, facts, plannedTroops);
  const field = buildingOf(rules, 'field');
  const builtFields = city ? n((city.readyBuilt || city.built || {}).field) : 0;
  const steps = [];
  const goal = {
    win: facts && facts.victory && facts.victory.roomMode === 'hegemony' ? '占领最高等级城' : '赢下本局',
    targetId: target && target.id || '',
    gap: '',
  };

  if (keep > 0 && n(city && city.troops) < keep && fieldsNeeded > 0 && city) {
    const price = n(rules.recruitPrice) || 1;
    const pay = rules.recruitPayKind === 'food' ? n(query.food) : n(query.money);
    if (pay >= price) {
      goal.gap = '城里没有盖田所需的兵';
      steps.push({
        id: 'recruit-one',
        command: 'recruit-troops',
        args: { cityId: city.id, unitType: 'infantry', qty: 1 },
        needTroops: troops + 1,
      });
    }
  }

  if (fieldsNeeded > 0 && field && builtFields < n(field.maxCount) && freeSlots(query, facts) > 0 && city) {
    goal.gap = goal.gap || '每日粮不够养计划兵力';
    steps.push({
      id: 'build-field',
      command: 'build',
      args: { cityId: city.id, id: 'field', qty: 1 },
      needFields: builtFields + 1,
    });
  }

  const recruitQty = n(query.recruitQty);
  if (fieldsNeeded <= 0 && recruitQty >= 1 && city && !query.surviveReady) {
    goal.gap = goal.gap || '可出征兵力不够';
    steps.push({
      id: 'recruit',
      command: 'recruit-troops',
      args: { cityId: city.id, unitType: query.recruitUnit || 'infantry', qty: recruitQty },
      needTroops: troops + recruitQty,
    });
  }

  if (target && fieldsNeeded <= 0 && city) {
    const attackKeep = fieldsNeeded > 0 ? keep : 0;
    if (!probe) {
      const sources = pickSources(query, PROBE_TROOPS, Math.max(attackKeep, troops > PROBE_TROOPS ? 0 : 0));
      const send = sources.reduce((sum, row) => sum + row.troops, 0);
      if (send >= 1) {
        goal.gap = goal.gap || '目标守军未探明';
        steps.push({
          id: 'probe',
          command: 'attack',
          args: { cityId: target.id, x: target.x, y: target.y, sources },
        });
      }
    } else {
      const defend = countsOfArmy(probe);
      const levels = rules.battleDamageLevels || [];
      const win = minWinSend(query, defend, levels, 0);
      if (win) {
        goal.gap = goal.gap || '争夺目标城';
        steps.push({
          id: 'attack',
          command: 'attack',
          args: { cityId: target.id, x: target.x, y: target.y, sources: win.sources },
        });
      } else {
        const chip = chipSend(query, defend, levels, keep > 0 && fieldsNeeded > 0 ? keep : 0);
        if (chip) {
          goal.gap = goal.gap || '先削弱守军';
          steps.push({
            id: 'chip',
            command: 'attack',
            args: { cityId: target.id, x: target.x, y: target.y, sources: chip.sources },
          });
        } else {
          goal.gap = goal.gap || '出征会打断补粮补兵';
        }
      }
    }
  }

  if (fieldsNeeded <= 0 && city && freeSlots(query, facts) > 0) {
    const barracks = buildingOf(rules, 'barracks');
    const haveBarracks = n((city.readyBuilt || city.built || {}).barracks);
    if (barracks && haveBarracks < 1 && canPayBuild(city, query, barracks)) {
      goal.gap = goal.gap || '补兵种营';
      steps.push({
        id: 'build-barracks',
        command: 'build',
        args: { cityId: city.id, id: 'barracks', qty: 1 },
      });
    }
  }

  const current = nextOpenStep(steps, query, facts) || steps[0] || null;
  if (!goal.gap && current) goal.gap = current.id;
  return { goal, steps, current, stamp: planStamp(facts, query, mind) };
}

export function planBotDay({ facts, query, mind, forceReplan }) {
  const previous = mind && mind.plan ? mind.plan : null;
  const next = buildPlan(facts || {}, query || {}, mind || {});
  if (
    !forceReplan
    && previous
    && previous.stamp === next.stamp
    && previous.steps
    && nextOpenStep(previous.steps, query, facts)
  ) {
    const current = nextOpenStep(previous.steps, query, facts);
    return {
      goal: previous.goal,
      steps: previous.steps,
      current,
      keep: true,
      reason: '旧计划仍能完成目标',
      stamp: previous.stamp,
    };
  }
  let reason = '重算计划';
  if (forceReplan) reason = '保命后重算';
  else if (!previous) reason = '还没有计划';
  else if (previous.goal && next.goal && previous.goal.targetId !== next.goal.targetId) reason = '最高目标变了';
  else if (previous.current && !currentFeasible(previous.current, query, facts) && !stepDone(previous.current, query)) {
    reason = '当前步骤已经做不成';
  } else if (previous.stamp !== next.stamp) reason = '关键数字变了';
  else if (previous.current && stepDone(previous.current, query)) reason = '当前步骤已完成';
  else if (mind && mind.rejected && previous.current) {
    const key = `plan:${previous.current.command}:${JSON.stringify(previous.current.args || {})}`;
    if (mind.rejected[key]) reason = '上一步被拒绝';
  }
  return { ...next, keep: false, reason };
}

export function planIssues(plan) {
  const current = plan && plan.current;
  if (!current || !current.command) return [];
  return [{
    branch: 'plan',
    command: current.command,
    args: current.args || {},
    title: current.id,
  }];
}

export function compactBotPlan(plan) {
  if (!plan) return null;
  return {
    goal: plan.goal || null,
    keep: plan.keep === true,
    reason: plan.reason || '',
    current: plan.current || null,
    steps: Array.isArray(plan.steps) ? plan.steps : [],
  };
}
```

盖田步骤在城里兵力少于 `costTroops` 时 `currentFeasible` 为 false，因此 0 兵时当前步骤会落到 `recruit-one`。有 3 兵且每日粮不够时，当前步骤是 `build-field`，并且计划里不放 `attack`，避免把兵派光。

- [ ] **Step 4: Run test to verify it passes**

Run:

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botPlan.test.js
```

Expected: PASS。若 `known targets use counters` 的 `send < 11` 失败，先核对 `estimateFight` 是否让弓兵对步兵打出克制伤害 2；不要改回守军加 1。

- [ ] **Step 5: Commit**

不要提交，除非用户明确要求。

---

### Task 3: 取消守军加 1 的出征门槛

**Files:**
- Modify: `server/botActions.js:247-267`
- Modify: `server/botActions.test.js:315-368`
- Modify: `server/botScheme.test.js:161-181`

**Interfaces:**
- Consumes: `estimateFight` from `server/botPlan.js`；`query.probes`；`facts.rules.battleDamageLevels` 若查询里没有，则用空数组
- Produces: `canAffordKnown` 不再要求 `ownArmy >= probe.troops + 1`；`sendNeed` 对已知目标返回推演后的出兵数

- [ ] **Step 1: Write the failing test**

把 `server/botActions.test.js` 里 `a known garrison larger than the army waits instead of feeding troops away` 改成：

```javascript
test('a known garrison larger than the army can still chip when the fight weakens the defender', () => {
  const query = fillBotActionQueries({
    day: 19,
    foodDays: 8,
    marchTroops: 40,
    units: { infantry: 10, archer: 30, cavalry: 0 },
    mainCity: { id: 'c0' },
    cities: [{
      id: 'c0', isMain: true, x: 1, y: 1, infantry: 10, archer: 30, cavalry: 0, troops: 40, buildingCount: 0,
    }],
    neighbors: [{ id: 'c2', x: 2, y: 1, level: 2, attackable: true, neutral: true, hops: 1 }],
    lastHighest: { id: 'c2', x: 2, y: 1, ownerId: '', attackable: true },
  }, { rules: { troopFoodPerDay: 1, battleDamageLevels: [{ times: 3, multiplier: 2 }] } }, defaultBotThresholds(), {
    probes: {
      c2: { ownerId: '', lastSend: 3, failures: 1, known: true, troops: 300, infantry: 300, archer: 0, cavalry: 0 },
    },
  });
  assert.equal(query.expandReady, true);
  assert.equal(query.expandSources.reduce((sum, row) => sum + row.troops, 0) >= 1, true);
});
```

把 `a later known garrison still sends more than the seen troops plus one` 改成：

```javascript
test('a later known garrison sends the simulated win or chip count, not defender plus one', () => {
  const query = fillBotActionQueries({
    day: 90,
    foodDays: 8,
    marchTroops: 80,
    units: { infantry: 50, archer: 30, cavalry: 0 },
    mainCity: { id: 'c0' },
    cities: [{
      id: 'c0', isMain: true, x: 1, y: 1, infantry: 50, archer: 30, cavalry: 0, troops: 80, buildingCount: 0,
    }],
    neighbors: [{ id: 'c2', x: 2, y: 1, level: 1, attackable: true, neutral: true, hops: 1 }],
  }, { rules: { troopFoodPerDay: 1, battleDamageLevels: [] } }, defaultBotThresholds(), {
    probes: {
      c2: { ownerId: '', lastSend: 3, failures: 1, known: true, troops: 8, infantry: 8, archer: 0, cavalry: 0 },
    },
  });
  assert.equal(query.expandReady, true);
  const send = query.expandSources.reduce((sum, row) => sum + row.troops, 0);
  assert.equal(send >= 1, true);
  assert.equal(send <= 80, true);
  assert.equal(query.expandSources[0].unitType, 'archer');
});
```

把 `server/botScheme.test.js` 里 `a known highest city larger than the army does not get another suicide attack` 改成：

```javascript
test('a known highest city larger than the army can still attack if the fight weakens the defender', () => {
  const sample = world({ roomMode: 'hegemony', troops: 40, food: 400, money: 200 });
  sample.facts.resources.day = 19;
  sample.facts.resources.players[1].cities = [{
    id: 'c1',
    resources: { troops: 300, infantry: 300, archer: 0, cavalry: 0 },
  }];
  const first = run(sample);
  const probe = first.issues.find((issue) => issue.command === 'attack');
  assert.equal(!!probe, true);
  sample.facts.battles = [{
    id: 'BT2',
    cityId: 'c1',
    attacker: { id: 'B1' },
    attackerPlayers: [{ id: 'B1', troops: 1 }],
    defenderTroops: 300,
    defenderPlayers: [{ id: 'P2', troops: 300, kinds: [{ unitType: 'infantry', troops: 300 }] }],
  }];
  const second = run(sample, first.mind);
  const attack = second.issues.find((issue) => issue.command === 'attack');
  assert.equal(!!attack, true);
  assert.equal(attack.args.sources.reduce((sum, row) => sum + row.troops, 0) >= 1, true);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run:

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botActions.test.js
```

Expected: FAIL，旧测试名已改，新断言 `expandReady === true` 失败。

Then:

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botScheme.test.js
```

Expected: FAIL，已知 300 守军后不再出征。

- [ ] **Step 3: Write minimal implementation**

在 `server/botActions.js` 顶部增加：

```javascript
import { estimateFight } from './botPlan.js';
```

把 `knownNeed`、`canAffordKnown`、`sendNeed` 换成：

```javascript
function knownDefend(query, target) {
  const probe = target && query.probes ? query.probes[target.id] : null;
  if (!probe || !probe.known) return null;
  return {
    troops: Math.max(0, Math.floor(Number(probe.troops) || 0)),
    infantry: Math.max(0, Math.floor(Number(probe.infantry) || 0)),
    archer: Math.max(0, Math.floor(Number(probe.archer) || 0)),
    cavalry: Math.max(0, Math.floor(Number(probe.cavalry) || 0)),
  };
}

function plannedKnownSend(query, target) {
  const defend = knownDefend(query, target);
  if (!defend) return 0;
  const own = {
    infantry: Math.max(0, Math.floor(Number(query.units && query.units.infantry) || 0)),
    archer: Math.max(0, Math.floor(Number(query.units && query.units.archer) || 0)),
    cavalry: Math.max(0, Math.floor(Number(query.units && query.units.cavalry) || 0)),
    troops: ownArmy(query),
  };
  if (own.troops <= 0) return 0;
  const levels = [];
  const win = estimateFight(own, defend, levels);
  if (win.win) {
    for (let send = 1; send <= own.troops; send += 1) {
      const slice = { infantry: 0, archer: 0, cavalry: 0, troops: send };
      const preferred = preferredAttackUnit(query, target);
      slice[preferred] = Math.min(send, Math.max(0, Math.floor(Number(query.units && query.units[preferred]) || 0)));
      slice.troops = slice.infantry + slice.archer + slice.cavalry || send;
      if (slice.infantry + slice.archer + slice.cavalry <= 0) slice.infantry = send;
      if (estimateFight(slice, defend, levels).win) return send;
    }
    return own.troops;
  }
  if (win.weakened) return own.troops;
  return 0;
}

function knownNeed(query, target) {
  return plannedKnownSend(query, target);
}

function canAffordKnown(query, target) {
  const probe = target && query.probes ? query.probes[target.id] : null;
  if (!probe || !probe.known) return ownArmy(query) >= 1;
  return plannedKnownSend(query, target) >= 1;
}

function sendNeed(query, target) {
  const floor = siegeFloor(query);
  const probe = target && query.probes ? query.probes[target.id] : null;
  if (probe && probe.known) return plannedKnownSend(query, target);
  if (probe && probe.nextSend) return Math.max(floor, Math.floor(Number(probe.nextSend) || 0));
  if (probe && probe.failures > 0 && !probe.known) {
    return Math.max(floor, (Math.floor(Number(probe.lastSend) || PROBE_TROOPS) * 2));
  }
  return floor;
}
```

`preferredAttackUnit` 已在同文件后部定义。若函数声明顺序导致 `preferredAttackUnit` 尚未初始化，把 `plannedKnownSend` 放到 `preferredAttackUnit` 之后。

`fillBotActionQueries` 需要把 `facts.rules.battleDamageLevels` 传进推演。把 `plannedKnownSend` 改成读取 `query.battleDamageLevels`，并在 `fillBotActionQueries` 开头加：

```javascript
  next.battleDamageLevels = Array.isArray(rules.battleDamageLevels) ? rules.battleDamageLevels : [];
```

然后 `plannedKnownSend` 使用 `query.battleDamageLevels || []`。

`pickAttackSources` 仍可能按 `garrisonMin` 10 留兵。计划出征不走这条留兵。回退路径在 Task 4 由计划接管后，已知目标只要 `plannedKnownSend >= 1` 且城里有兵就能派出。把 `pickExpand` / `attackPlan` 里传给 `pickAttackSources` 的 `t.garrisonMin` 在已知目标时改成 `0`：

```javascript
function attackKeep(query, target, garrisonMin) {
  const probe = target && query.probes ? query.probes[target.id] : null;
  if (probe && probe.known) return 0;
  return garrisonMin;
}
```

`attackPlan` 与 `pickExpand` 调用 `pickAttackSources(..., attackKeep(query, target, t.garrisonMin))`。

`pickAttackSources` 开头现在是 `const want = Math.max(1, Math.floor(Number(need) || 0));`。已知目标推演结果为 0 时不要强行派 1 兵。改成：

```javascript
function pickAttackSources(query, target, need, garrisonMin) {
  const want = Math.max(0, Math.floor(Number(need) || 0));
  if (want < 1) return [];
```

`attackPlan` 在 `sendNeed` 为 0 时 `sources` 为空，`ready` 为 false。

- [ ] **Step 4: Run tests to verify they pass**

Run:

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botActions.test.js
```

Expected: PASS。未知邻城仍试探 3 兵。

Then:

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botScheme.test.js
```

Expected: PASS。若 `parallel victory and upkeep each issue one command` 仍要求开局出征，保持该断言；计划接线在 Task 4 之后，方案脑直接调用时仍可能先走旧树。本任务只改查询门槛。

- [ ] **Step 5: Commit**

不要提交，除非用户明确要求。

---

### Task 4: 两套大脑先读计划

**Files:**
- Modify: `server/botThink.js`
- Modify: `server/botScheme.js:687-712`
- Modify: `server/botWeights.js:15-96`
- Test: `server/botThink.test.js`
- Test: `server/botScheme.test.js`
- Test: `server/botWeights.test.js`

**Interfaces:**
- Consumes: `planBotDay`、`planIssues`、`botQueries`
- Produces: `assembleBotThink(...)` 的返回值增加 `plan`；`mind.plan` 为当天计划；有 `plan.current.command` 时两套大脑发出 `planIssues(plan)`

- [ ] **Step 1: Write the failing test**

在 `server/botThink.test.js` 追加：

```javascript
test('think builds a field plan before attacking when daily food is short', () => {
  const sample = world({ food: 500, troops: 3, money: 500 });
  sample.facts.rules = {
    troopFoodPerDay: 80,
    recruitPrice: 200,
    recruitPayKind: 'money',
    buildingLimit: 8,
    maxConcurrentBuilds: 3,
    minDailyFood: 100,
    minDailyMoney: 100,
    battleDamageLevels: [],
    buildings: [
      { id: 'field', costMoney: 200, costFood: 0, costTroops: 1, enabled: true, maxCount: 4, produce: 'food', output: 40 },
      { id: 'market', costMoney: 50, costFood: 100, costTroops: 0, enabled: true, maxCount: 2, produce: 'money', output: 30 },
    ],
  };
  sample.facts.resources.self.cities[0].recruit = null;
  sample.facts.marches = [];
  const result = assembleBotThink({
    brain: 'scheme',
    scheme: defaultBotScheme(),
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: { branches: {}, rejected: {}, probes: {} },
    maxActions: 3,
  });
  assert.equal(result.plan.current.id, 'build-field');
  assert.equal(result.issues.some((issue) => issue.command === 'build' && issue.args.id === 'field'), true);
  assert.equal(result.issues.some((issue) => issue.command === 'attack'), false);
  assert.equal(result.mind.plan.current.id, 'build-field');
});

test('weights brain also reads the field plan', () => {
  const sample = world({ food: 500, troops: 3, money: 500 });
  sample.facts.rules = {
    troopFoodPerDay: 80,
    recruitPrice: 200,
    recruitPayKind: 'money',
    buildingLimit: 8,
    maxConcurrentBuilds: 3,
    minDailyFood: 100,
    minDailyMoney: 100,
    battleDamageLevels: [],
    buildings: [
      { id: 'field', costMoney: 200, costFood: 0, costTroops: 1, enabled: true, maxCount: 4, produce: 'food', output: 40 },
      { id: 'market', costMoney: 50, costFood: 100, costTroops: 0, enabled: true, maxCount: 2, produce: 'money', output: 30 },
    ],
  };
  sample.facts.resources.self.cities[0].recruit = null;
  sample.facts.marches = [];
  const result = assembleBotThink({
    brain: 'weights',
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: { branches: {}, rejected: {}, probes: {} },
    maxActions: 3,
  });
  assert.equal(result.plan.current.command, 'build');
  assert.equal(result.issues.some((issue) => issue.command === 'attack'), false);
});
```

在 `server/botScheme.test.js` 追加：

```javascript
test('scheme brain issues the plan step when daily food cannot feed the army', () => {
  const sample = world({ roomMode: 'hegemony', troops: 3, food: 500, money: 500 });
  sample.facts.rules.troopFoodPerDay = 80;
  sample.facts.rules.recruitPrice = 200;
  sample.facts.rules.minDailyFood = 100;
  sample.facts.rules.buildings = [
    { id: 'field', costMoney: 200, costFood: 0, costTroops: 1, enabled: true, maxCount: 4, produce: 'food', output: 40 },
    { id: 'market', costMoney: 50, costFood: 100, costTroops: 0, enabled: true, maxCount: 2, produce: 'money', output: 30 },
  ];
  const result = run(sample);
  assert.equal(result.mind.plan.current.id, 'build-field');
  assert.equal(result.issues.some((issue) => issue.command === 'build' && issue.args.id === 'field'), true);
  assert.equal(result.issues.some((issue) => issue.command === 'attack'), false);
});
```

在 `server/botWeights.test.js` 追加：

```javascript
test('weights brain issues the plan step when daily food cannot feed the army', () => {
  const sample = world({ food: 500, money: 500, troops: 3, neighborTroops: 6 });
  sample.facts.rules.troopFoodPerDay = 80;
  sample.facts.rules.recruitPrice = 200;
  sample.facts.rules.minDailyFood = 100;
  sample.facts.rules.buildings = [
    { id: 'field', costMoney: 200, costFood: 0, costTroops: 1, enabled: true, maxCount: 4, produce: 'food', output: 40 },
    { id: 'market', costMoney: 50, costFood: 100, costTroops: 0, enabled: true, maxCount: 2, produce: 'money', output: 30 },
  ];
  const result = runBotWeights({ config: defaultBotConfig(), ...sample, selfId: 'B1' });
  assert.equal(result.mind.plan.current.id, 'build-field');
  assert.equal(result.issues.some((issue) => issue.command === 'attack'), false);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run:

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botThink.test.js
```

Expected: FAIL，`result.plan` 为 `undefined`。

Then:

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botScheme.test.js
```

Expected: FAIL，方案脑仍可能出征或盖坊市。

Then:

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botWeights.test.js
```

Expected: FAIL，权重脑没有 `mind.plan`。

- [ ] **Step 3: Write minimal implementation**

`server/botThink.js` 改成：

```javascript
import { recruitSwitchIssues, surviveIssues } from './botActions.js';
import { planBotDay, planIssues } from './botPlan.js';
import { botQueries, runBotScheme } from './botScheme.js';
import { runBotWeights } from './botWeights.js';

export function capBotIssues(mind, issues, { day, maxActions }) {
  const next = { ...(mind || {}), rejected: { ...((mind && mind.rejected) || {}) } };
  const today = Math.max(0, Math.floor(Number(day) || 0));
  if (next.day !== today) {
    next.day = today;
    next.actions = 0;
  }
  const cap = Math.max(1, Math.min(8, Math.floor(Number(maxActions) || 3)));
  const kept = [];
  for (const issue of issues || []) {
    if (!issue || !issue.command) {
      kept.push(issue);
      continue;
    }
    if ((Number(next.actions) || 0) >= cap) continue;
    kept.push(issue);
    next.actions = (Number(next.actions) || 0) + 1;
  }
  return { mind: next, issues: kept };
}

export function heldAttackRecallIssues(facts, previous, branch) {
  if (!previous || previous.command !== 'attack' || !previous.args) return [];
  const cityId = previous.args.cityId;
  const issues = [];
  for (const march of (facts && facts.marches) || []) {
    if (!march || !march.isOwn || march.targetCityId !== cityId || march.status === 'returning') continue;
    issues.push({
      branch: branch || '',
      command: 'recall-march',
      args: { id: march.id },
    });
  }
  return issues;
}

export function assembleBotThink({ brain, scheme, weights, facts, map, selfId, mind, maxActions }) {
  const previousMind = mind || {};
  const query = botQueries(facts, map, selfId, previousMind);
  let plan = planBotDay({ facts, query, mind: previousMind });
  const day = facts && facts.resources && facts.resources.day;
  let issues = [];
  let resultMind = previousMind;
  let stamp = '';
  if (query.surviveReady) {
    issues = surviveIssues(facts, query);
    plan = planBotDay({ facts, query, mind: previousMind, forceReplan: true });
  } else if (plan.current && plan.current.command) {
    issues = planIssues(plan);
    const brainResult = brain === 'weights'
      ? runBotWeights({ config: weights, facts, map, selfId, mind: previousMind, plan })
      : runBotScheme({ scheme, facts, map, selfId, mind: previousMind, plan });
    resultMind = brainResult.mind;
    stamp = brainResult.stamp;
  } else {
    const brainResult = brain === 'weights'
      ? runBotWeights({ config: weights, facts, map, selfId, mind: previousMind, plan })
      : runBotScheme({ scheme, facts, map, selfId, mind: previousMind, plan });
    resultMind = brainResult.mind;
    stamp = brainResult.stamp;
    issues = [...(brainResult.issues || [])];
  }
  if (!query.surviveReady) {
    for (const extra of recruitSwitchIssues(query)) {
      if (issues.some((issue) => issue.command === extra.command && JSON.stringify(issue.args) === JSON.stringify(extra.args))) continue;
      issues.push(extra);
    }
  }
  const capped = capBotIssues({
    ...resultMind,
    day: previousMind.day,
    actions: previousMind.actions,
  }, issues, { day, maxActions });
  return {
    mind: {
      ...resultMind,
      ...capped.mind,
      plan,
      thoughtDay: Math.max(0, Math.floor(Number(day) || 0)),
    },
    issues: capped.issues,
    query,
    plan,
    stamp,
    day,
  };
}
```

`server/botScheme.js` 的 `runBotScheme` 改成：

```javascript
export function runBotScheme({ scheme, facts, map, selfId, mind, stamp, plan }) {
  const tree = scheme || defaultBotScheme();
  const baseQuery = botQueries(facts, map, selfId, mind);
  const nextStamp = stamp || botFactStamp(facts, baseQuery);
  const query = applyRejectedFallbacks(baseQuery, mind && mind.rejected, nextStamp);
  const nextPlan = plan || planBotDay({ facts, query, mind });
  const state = {
    branches: { ...(mind && mind.branches) },
    rejected: { ...(mind && mind.rejected) },
    probes: { ...(query.probes || {}) },
    plan: nextPlan,
  };
  const issues = [];
  if (nextPlan && nextPlan.current && nextPlan.current.command && !query.surviveReady) {
    issues.push(...planIssues(nextPlan));
  } else {
    const ctx = { facts: facts || {}, query, mind: state, stamp: nextStamp, issues };
    const root = tree.root;
    if (root && root.type === 'parallel') {
      for (const child of root.children || []) considerBranch(child, ctx);
    } else if (root) {
      considerBranch({ ...root, id: root.id || 'root' }, ctx);
    }
  }
  for (const issue of issues) {
    if (issue && issue.command === 'attack' && issue.args && issue.args.cityId) {
      const neighbor = (query.neighbors || []).find((row) => row && row.id === issue.args.cityId);
      state.probes = rememberProbeAttack(state.probes, issue.args.cityId, neighbor && neighbor.ownerId, issue.args.sources);
    }
  }
  return { mind: state, issues, query, stamp: nextStamp, plan: nextPlan };
}
```

在 `server/botScheme.js` 顶部增加：

```javascript
import { planBotDay, planIssues } from './botPlan.js';
```

`server/botWeights.js` 的 `runBotWeights` 在算出 `query` 之后：

```javascript
import { planBotDay, planIssues } from './botPlan.js';
```

并把函数改成接收 `plan`：

```javascript
export function runBotWeights({ config, facts, map, selfId, mind, stamp, plan }) {
  const parsed = normalizeBotConfig(config || defaultBotConfig());
  const weights = parsed.ok ? parsed.config : defaultBotConfig();
  const base = botQueries(facts, map, selfId, mind);
  const filled = fillBotActionQueries(base, facts, thresholdsOf(weights), { probes: base.probes });
  const nextStamp = stamp || botFactStamp(facts, filled);
  const query = applyRejectedFallbacks(filled, mind && mind.rejected, nextStamp, thresholdsOf(weights));
  const nextPlan = plan || planBotDay({ facts, query, mind });
  const day = Math.max(0, Math.floor(Number(facts && facts.resources && facts.resources.day) || 0));
  const nextMind = {
    day: mind && mind.day || 0,
    actions: mind && mind.actions || 0,
    goal: mind && mind.goal || '',
    rejected: { ...(mind && mind.rejected) },
    branches: { ...((mind && mind.branches) || {}) },
    probes: { ...(query.probes || {}) },
    plan: nextPlan,
  };
  if (nextMind.day !== day) {
    nextMind.day = day;
    nextMind.goal = '';
  }
  const issues = [];
  if (query.surviveReady) {
    nextMind.goal = 'survive';
    issues.push(...surviveIssues(facts, query));
  } else if (nextPlan && nextPlan.current && nextPlan.current.command) {
    issues.push(...planIssues(nextPlan));
  } else {
    const marchOut = ((facts && facts.marches) || []).some((march) => (
      march && march.isOwn && march.status !== 'returning' && march.status !== 'garrison' && march.targetCityId
    ));
    const options = [
      query.stockpileReady ? { id: 'stockpile', weight: weights.stockpile.weight, issue: {
        branch: 'stockpile', command: 'build', title: '屯田',
        args: { cityId: query.buildCityId, id: query.buildId, qty: 1 },
      } } : null,
      query.recruitReady ? { id: 'recruit', weight: weights.recruit.weight, issue: {
        branch: 'recruit', command: 'recruit-troops', title: '招兵',
        args: { cityId: query.mainCity.id, unitType: query.recruitUnit || 'infantry', qty: query.recruitQty },
      } } : null,
      query.expandReady && !marchOut ? { id: 'expand', weight: weights.expand.weight, issue: {
        branch: 'expand', command: 'attack', title: '扩张',
        args: {
          cityId: query.expandTarget.id, x: query.expandTarget.x, y: query.expandTarget.y,
          sources: query.expandSources,
        },
        while: { op: 'eq', fact: 'query.expandReady', value: true },
      } } : null,
      query.victoryReady && !marchOut ? { id: 'victory', weight: facts && facts.victory && facts.victory.roomMode === 'hegemony' ? 80 : 50, issue: {
        branch: 'victory', command: 'attack', title: '攻坚',
        args: {
          cityId: query.victoryTarget.id, x: query.victoryTarget.x, y: query.victoryTarget.y,
          sources: query.victorySources,
        },
      } } : null,
      query.followReady && !marchOut ? { id: 'follow', weight: 60, issue: {
        branch: 'follow', command: 'attack', title: '跟着赢',
        args: {
          cityId: query.followTarget.id, x: query.followTarget.x, y: query.followTarget.y,
          sources: query.followSources,
        },
      } } : null,
    ].filter(Boolean).sort((a, b) => b.weight - a.weight);
    if (nextMind.goal && nextMind.goal !== 'survive') {
      const held = options.find((row) => row.id === nextMind.goal);
      if (held) issues.push(held.issue);
    } else {
      const picked = options[0];
      if (picked) {
        nextMind.goal = picked.id;
        issues.push(picked.issue);
      }
    }
  }
  const kept = issues.filter((issue) => {
    const key = `${issue.branch}:${issue.command}:${JSON.stringify(issue.args)}`;
    issue.key = key;
    return nextMind.rejected[key] !== nextStamp;
  });
  for (const issue of kept) {
    if (issue && issue.command === 'attack' && issue.args && issue.args.cityId) {
      const neighbor = (query.neighbors || []).find((row) => row && row.id === issue.args.cityId);
      nextMind.probes = rememberProbeAttack(nextMind.probes, issue.args.cityId, neighbor && neighbor.ownerId, issue.args.sources);
    }
  }
  return { mind: nextMind, issues: kept, query, stamp: nextStamp, plan: nextPlan };
}
```

现有方案测试的 `world()` 没有 `minDailyFood` 和建筑产出。`ownDaily` 在缺这些字段时按 0 计算，3 兵、`troopFoodPerDay: 1` 时每日粮为 0，计划会先盖田。这会改变 `parallel victory and upkeep each issue one command`：开局不再同时出征。把该测试改成先满足每日粮，再断言可以出征：

```javascript
test('parallel victory and upkeep each issue one command', () => {
  const sample = withEconomy(world({ roomMode: 'hegemony', troops: 40, food: 200, money: 200 }));
  sample.facts.rules.minDailyFood = 100;
  sample.facts.rules.buildings = [
    { id: 'field', costMoney: 30, costFood: 0, costTroops: 0, enabled: true, maxCount: 4, produce: 'food', output: 5 },
    { id: 'market', costMoney: 50, costFood: 10, costTroops: 0, enabled: true, maxCount: 2, produce: 'money', output: 8 },
  ];
  const first = run(sample);
  const commands = first.issues.filter((issue) => issue.command).map((issue) => issue.command);
  assert.equal(commands.includes('attack'), true);
});
```

`withEconomy` 已有 4 田 2 市。`troopFoodPerDay` 为 1、40 兵需要每日粮 40；4 田若产出仍为 0，则把该测试的 `output` 写成 20，保证 `4 * 20 + minDailyFood` 足够。其它仍假设开局立刻出征的方案测试和权重测试，同样补上足够的田地产出，或改成先断言计划步骤。逐个跑文件，失败的旧断言按“先计划、后出征”改，不要把守军加 1 加回去。

`botThink.test.js` 原有 `low food adds survive issues` 仍应先保命。`world()` 的 `troopFoodPerDay` 为 1、40 兵、10 粮，`surviveReady` 仍为 true。

- [ ] **Step 4: Run tests to verify they pass**

Run:

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botThink.test.js
```

Expected: PASS

Then:

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botScheme.test.js
```

Expected: PASS

Then:

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botWeights.test.js
```

Expected: PASS

- [ ] **Step 5: Commit**

不要提交，除非用户明确要求。

---

### Task 5: 日志和回放带上计划

**Files:**
- Modify: `server/features/bots.js:813-842`
- Modify: `server/botLogExport.js`
- Modify: `server/botReplay.js`
- Test: `server/botLog.test.js`
- Test: `server/botReplay.test.js`

**Interfaces:**
- Consumes: `assembleBotThink().plan`、`compactBotPlan(plan)`
- Produces: 思考行 `plan.goal` / `plan.keep` / `plan.reason` / `plan.current` / `plan.steps`；回放重算后的指令仍只比较 `command` 和 `args`

- [ ] **Step 1: Write the failing test**

在 `server/botLog.test.js` 追加：

```javascript
test('export prints plan goal, keep, current step, and reason', () => {
  const text = formatBotLogExport([
    { t: 'match', roomId: 'room-2', round: 3, mapName: '15城' },
    {
      t: 'think',
      day: 2,
      name: '机器人1',
      money: 10,
      food: 20,
      troops: 30,
      honor: 1,
      plan: {
        goal: { win: '占领最高等级城', targetId: 'c2', gap: '每日粮不够养计划兵力' },
        keep: false,
        reason: '还没有计划',
        current: { id: 'build-field', command: 'build', args: { id: 'field' } },
        steps: [{ id: 'build-field', command: 'build' }],
      },
      issues: [{ branch: 'plan', command: 'build', args: { id: 'field' }, ok: true }],
    },
  ]);
  assert.equal(text.includes('占领最高等级城'), true);
  assert.equal(text.includes('还没有计划'), true);
  assert.equal(text.includes('build-field'), true);
});
```

在 `server/botReplay.test.js` 的 `sampleFacts` 里补上计划所需规则：

```javascript
      troopFoodPerDay: 1,
      recruitPrice: 10,
      recruitPayKind: 'money',
      buildingLimit: 8,
      maxConcurrentBuilds: 3,
      minDailyFood: 100,
      minDailyMoney: 100,
      battleDamageLevels: [],
      buildings: [
        { id: 'field', costMoney: 30, costFood: 0, costTroops: 0, enabled: true, maxCount: 4, produce: 'food', output: 20 },
      ],
```

并追加：

```javascript
test('replay recomputes the plan and still matches logged commands', () => {
  const row = thinkRow({ food: 200, troops: 40, neighborTroops: 300 });
  row.plan = {
    goal: { win: '占领最高等级城', targetId: 'c2', gap: '' },
    keep: false,
    reason: '还没有计划',
    current: row.issues[0] || null,
    steps: [],
  };
  const replayed = replayBotLog([{ t: 'match' }, row]);
  assert.equal(replayed.ok, true);
  assert.equal(!!replayed.steps[0].plan, true);
});
```

`thinkRow` 现在通过 `assembleBotThink` 生成指令，Task 4 之后日志指令会变成计划指令。回放走同一函数，比较仍然只看 `command` 和 `args`。

- [ ] **Step 2: Run tests to verify they fail**

Run:

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botLog.test.js
```

Expected: FAIL，导出文本没有「占领最高等级城」。

Then:

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botReplay.test.js
```

Expected: FAIL，`replayed.steps[0].plan` 为空；或旧夹具因计划改指令导致回放不一致。

- [ ] **Step 3: Write minimal implementation**

`server/features/bots.js` 顶部增加：

```javascript
import { compactBotPlan } from '../botPlan.js';
```

在 `logThink` 的 `row` 里、`query: compactBotQuery(assembled.query)` 之后增加：

```javascript
      plan: compactBotPlan(assembled.plan || (assembled.mind && assembled.mind.plan)),
```

`server/botLogExport.js` 在打印库存行之后、打印指令之前增加：

```javascript
    if (row.plan) {
      const goal = row.plan.goal && row.plan.goal.win ? row.plan.goal.win : '';
      const current = row.plan.current && row.plan.current.id ? row.plan.current.id : '';
      lines.push(`  计划 ${goal} ${row.plan.keep ? '维持' : '重算'} ${row.plan.reason || ''} ${current}`.trim());
    }
```

`server/botReplay.js` 在构造 `step` 时带上计划：

```javascript
    const step = { ...row, query: assembled.query, plan: assembled.plan, issues: replayed };
```

比较逻辑保持只看裁剪后的 `command` 和 `args`。

- [ ] **Step 4: Run tests to verify they pass**

Run:

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botLog.test.js
```

Expected: PASS

Then:

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botReplay.test.js
```

Expected: PASS。未知邻城回放仍是 3 步兵，且改隐藏守军后指令不变。

- [ ] **Step 5: Commit**

不要提交，除非用户明确要求。

---

### Task 6: 现有机器人测试保持全绿

**Files:**
- Test: `server/botPlan.test.js`
- Test: `server/botThink.test.js`
- Test: `server/botScheme.test.js`
- Test: `server/botWeights.test.js`
- Test: `server/botReplay.test.js`
- Test: `server/botFacts.test.js`
- Test: `server/botActions.test.js`
- Test: `server/botCommand.test.js`
- Test: `server/botOffline.test.js`
- Test: `server/botLog.test.js`

**Interfaces:**
- Consumes: Task 1 到 Task 5 的全部产出
- Produces: 规格列出的测试文件全部通过

- [ ] **Step 1: Run each remaining file alone**

一次只跑一个文件：

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botPlan.test.js
```

Expected: PASS

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botThink.test.js
```

Expected: PASS

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botScheme.test.js
```

Expected: PASS

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botWeights.test.js
```

Expected: PASS

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botReplay.test.js
```

Expected: PASS

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botFacts.test.js
```

Expected: PASS

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botActions.test.js
```

Expected: PASS

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botCommand.test.js
```

Expected: PASS

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botOffline.test.js
```

Expected: PASS

```powershell
cd D:\workspace\project\rts-prototype\server
node --test botLog.test.js
```

Expected: PASS

- [ ] **Step 2: Fix any leftover assertion that still encodes the old plus-one gate or market-first opening**

若某个旧测试仍要求“已知守军大于己方就不出征”，改成按推演允许消耗性进攻或因盖田留兵而不出征。若某个旧测试仍要求开局先盖坊市，改成每日粮不够时先盖田。不要恢复 `probe.troops + 1`。

- [ ] **Step 3: Commit**

不要提交，除非用户明确要求。

---

## Self-Review

**Spec coverage**

- 计划层 `server/botPlan.js`：Task 2
- `assembleBotThink` 先查询再计划：Task 4
- 公开规则补产出和 `battleDamageLevels`：Task 1；每日保底一并写入，否则算不出每日粮
- 倒推链缺兵/缺粮/盖田/留兵/招兵：Task 2
- 建筑位空着时不先铺坊市：Task 2
- 兵种营在每日粮够用后再补：Task 2
- 取消守军加 1，按克制和伤害倍数推演，允许削弱守军的消耗性进攻：Task 2、Task 3
- 未探明仍试探 3 步兵，不读隐藏守军：Task 2、Task 5
- 维持或推翻：Task 2
- 两套大脑先读计划，保命优先，无步骤才回即时开关：Task 4
- 日志和回放：Task 5
- 测试清单：Task 6
- 不做结盟、拆除、新兵力上限、后台计划页、测试服务器：Global Constraints

**Placeholder scan:** 无 TBD。旧测试若在 Task 4 之后失败，Task 4 和 Task 6 写明了改法：补田地产出或改成先计划后出征。

**Type consistency:** 计划对象一律使用 `goal` / `steps` / `current` / `keep` / `reason` / `stamp`。指令一律使用现有 `command` / `args`。权重脑的 `mind.goal` 仍是即时动作名，计划在 `mind.plan`。
