# 机器人计划层后台配置 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 管理后台「机器人」页的「共用」标签能改计划层的数字、选项和开关；两种大脑入座时抄同一份，默认行为与现在的拟人操作相同。

**Architecture:** 计划字段写进现有 `weights.plan`。`botConfig.js` 负责默认值、补齐和校验。`planBotDay`、`assembleBotThink`、`syncBotProbes`、保命判断都读这份配置，缺省时用默认值。两种大脑入座都抄整份共用配置。后台「共用」页编辑这些字段。

**Tech Stack:** Node.js ES modules、`node:test`、现有 `normalizeBotConfig` / `planBotDay` / `assembleBotThink` / `PUT /bots`、管理后台 `client/admin/admin.js`。

## Global Constraints

- 规格是 `docs/superpowers/specs/2026-12-29-bot-plan-config-design.md`。
- 计划字段放「共用」，两种大脑共用一份。步骤顺序不改：保命，留兵盖田，盖田，坊市，招兵，试探或出征，兵营。
- 默认值：`surviveFoodDays=1`，`probeTroops=3`，`probeUnit=infantry`，`minMarkets=1`，`minBarracks=1`，`fieldKeep=0`，五个开关默认 `1`。
- `fieldKeep=0` 时盖田留兵跟本局田地耗兵。
- 保存后只影响之后入座的机器人。已经在打的局仍用入座抄件。
- 不改计划步骤顺序。不做计谋府侦察、内阁联合出兵。不重置「默认方案test」。不给招兵数量或总兵力加新上限。
- `server/index.js` 不新增玩法函数。功能模块之间不互相 import。
- 测试在 PowerShell 里一条一条跑。服务端测试的工作目录是 `server\`。客户端测试从仓库根目录跑。
- 不提交，除非用户明确要求。
- 不更新测试服务器。重启只动这台电脑上的本地服务。
- 界面改完后，用浏览器打开本地管理后台「机器人」页核对「共用」和「动作对照」。

## File Structure

- Modify: `server/botConfig.js` — `defaultBotPlanConfig`、`readBotPlanConfig`，`defaultBotConfig` / `normalizeBotConfig` 带上 `plan`。
- Modify: `server/botConfig.test.js` — 默认段、缺段补齐、越界、非法兵种。
- Modify: `server/botPlan.js` — 计划步骤读 `planConfig`。
- Modify: `server/botPlan.test.js` — 改试探兵力、坊市、留兵、关闭消耗进攻、关闭换城。
- Modify: `server/botThink.js` — 保命、试探过滤、交战召回读配置。
- Modify: `server/botThink.test.js` — 关闭最大倍数召回、试探兵力改 4。
- Modify: `server/botActions.js` — `syncBotProbes` 按开关决定是否采用别人的交战。
- Modify: `server/botActions.test.js` — 关闭「别人交战时更新守军」。
- Modify: `server/botScheme.js` — `botQueries` 把计划配置传给探子同步和保命判断。
- Modify: `server/botWeights.js` — 计划计算带上 `weights.plan`。
- Modify: `server/features/bots.js` — 两种大脑入座都抄共用配置；思考、同日召回、日志带上抄件。
- Modify: `server/botReplay.js` — 回放把日志里的共用配置交给 `assembleBotThink`。
- Modify: `server/botSeat.test.js` — 方案树机器人也抄到 `plan.probeTroops`。
- Modify: `client/admin/admin.js`、`client/admin/index.html` — 「共用」字段、动作说明、权重页注明。
- Modify: `client/admin/admin.css` 仅当新勾选或下拉需要现有表单样式对不齐时。

---

### Task 1: 配置里加上计划段

**Files:**
- Modify: `server/botConfig.js`
- Test: `server/botConfig.test.js`

**Interfaces:**
- Consumes: 现有 `defaultBotConfig()`、`normalizeBotConfig(body)`
- Produces: `defaultBotPlanConfig()`、`readBotPlanConfig(raw)`、`defaultBotConfig().plan`、`normalizeBotConfig` 成功时 `config.plan`

- [ ] **Step 1: Write the failing test**

在 `server/botConfig.test.js` 末尾追加：

```javascript
test('default bot config includes the plan section', () => {
  const config = defaultBotConfig();
  assert.equal(config.plan.surviveFoodDays, 1);
  assert.equal(config.plan.probeTroops, 3);
  assert.equal(config.plan.probeUnit, 'infantry');
  assert.equal(config.plan.minMarkets, 1);
  assert.equal(config.plan.minBarracks, 1);
  assert.equal(config.plan.fieldKeep, 0);
  assert.equal(config.plan.allowChip, 1);
  assert.equal(config.plan.switchHopeless, 1);
  assert.equal(config.plan.watchOtherBattles, 1);
  assert.equal(config.plan.abortMaxRatio, 1);
  assert.equal(config.plan.abortHopelessFight, 1);
});

test('missing plan section falls back to defaults', () => {
  const parsed = normalizeBotConfig({ daily: { maxActions: 3 } });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.config.plan.probeTroops, 3);
  assert.equal(parsed.config.plan.probeUnit, 'infantry');
});

test('plan probe troops out of range is rejected', () => {
  const config = defaultBotConfig();
  config.plan.probeTroops = 0;
  const parsed = normalizeBotConfig(config);
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /试探兵力/);
});

test('plan probe unit must be infantry archer or cavalry', () => {
  const config = defaultBotConfig();
  config.plan.probeUnit = 'spear';
  const parsed = normalizeBotConfig(config);
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /试探兵种/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test botConfig.test.js`  
Working directory: `server\`  
Expected: FAIL，`config.plan` 为 `undefined`

- [ ] **Step 3: Write minimal implementation**

在 `server/botConfig.js` 的 `defaultBotConfig` 之前加入：

```javascript
const PLAN_UNITS = new Set(['infantry', 'archer', 'cavalry']);

export function defaultBotPlanConfig() {
  return {
    surviveFoodDays: 1,
    probeTroops: 3,
    probeUnit: 'infantry',
    minMarkets: 1,
    minBarracks: 1,
    fieldKeep: 0,
    allowChip: 1,
    switchHopeless: 1,
    watchOtherBattles: 1,
    abortMaxRatio: 1,
    abortHopelessFight: 1,
  };
}

function readPlanInt(raw, key, min, max, fallback) {
  if (raw == null || raw === '') return fallback;
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

export function readBotPlanConfig(raw) {
  const fallback = defaultBotPlanConfig();
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const next = { ...fallback };
  const ints = [
    ['surviveFoodDays', 0, 30],
    ['probeTroops', 1, 99999],
    ['minMarkets', 0, 8],
    ['minBarracks', 0, 8],
    ['fieldKeep', 0, 99999],
    ['allowChip', 0, 1],
    ['switchHopeless', 0, 1],
    ['watchOtherBattles', 0, 1],
    ['abortMaxRatio', 0, 1],
    ['abortHopelessFight', 0, 1],
  ];
  for (const [key, min, max] of ints) {
    if (source[key] == null || source[key] === '') continue;
    const value = readPlanInt(source, key, min, max, fallback[key]);
    if (value == null) return { ok: false, error: `计划的「${planFieldLabel(key)}」需要是 ${min}–${max} 的整数` };
    next[key] = value;
  }
  if (source.probeUnit != null && source.probeUnit !== '') {
    const unit = String(source.probeUnit);
    if (!PLAN_UNITS.has(unit)) return { ok: false, error: '计划的「试探兵种」需要是步兵、弓兵或骑兵' };
    next.probeUnit = unit;
  }
  return { ok: true, config: next };
}

function planFieldLabel(key) {
  return {
    surviveFoodDays: '保命粮不足天数',
    probeTroops: '试探兵力',
    minMarkets: '最少坊市',
    minBarracks: '最少步兵营',
    fieldKeep: '盖田留兵',
    allowChip: '打不下但能削守军时允许消耗进攻',
    switchHopeless: '硬城换邻城',
    watchOtherBattles: '别人交战时更新守军',
    abortMaxRatio: '吃到最大倍数就召回',
    abortHopelessFight: '交战中打不下也削不动就召回',
  }[key] || key;
}
```

`defaultBotConfig` 在现有 walk 之后加：

```javascript
  config.plan = defaultBotPlanConfig();
  return config;
```

`normalizeBotConfig` 在权重全 0 检查之前加：

```javascript
  const plan = readBotPlanConfig(source.plan);
  if (!plan.ok) return plan;
  config.plan = plan.config;
```

缺 `plan` 时 `readBotPlanConfig` 返回默认值，旧存档行为不变。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test botConfig.test.js`  
Working directory: `server\`  
Expected: PASS

---

### Task 2: 计划层读取配置

**Files:**
- Modify: `server/botPlan.js`
- Modify: `server/botPlan.test.js`
- Test: `server/botPlan.test.js`

**Interfaces:**
- Consumes: `readBotPlanConfig`、`defaultBotPlanConfig`
- Produces: `planBotDay({ facts, query, mind, forceReplan, planConfig })`

- [ ] **Step 1: Write the failing test**

在 `server/botPlan.test.js` 顶部增加：

```javascript
import { defaultBotPlanConfig } from './botConfig.js';
```

把 `planOf` 改成：

```javascript
function planOf(sample, mind, planConfig) {
  const query = botQueries(sample.facts, sample.map, 'B1', { probes: sample.probes });
  return planBotDay({ facts: sample.facts, query, mind: mind || {}, planConfig });
}
```

在文件末尾追加：

```javascript
test('probe troops follow the plan config', () => {
  const sample = world({
    money: 5000, food: 2000, troops: 20,
    buildings: ['field', 'field', 'field', 'field', 'market', 'barracks'],
    neighborTroops: 8, fed: true,
  });
  const plan = planOf(sample, {}, { ...defaultBotPlanConfig(), probeTroops: 4 });
  assert.equal(plan.current.command, 'attack');
  const send = (plan.current.args.sources || []).reduce((sum, row) => sum + row.troops, 0);
  assert.equal(send, 4);
});

test('min markets zero skips the market step', () => {
  const sample = world({
    money: 5000, food: 2000, troops: 8,
    buildings: ['field', 'field', 'field', 'field'],
    neighborTroops: 8, fed: true,
  });
  const plan = planOf(sample, {}, { ...defaultBotPlanConfig(), minMarkets: 0 });
  assert.equal(plan.steps.some((step) => step.command === 'build' && step.args.id === 'market'), false);
});

test('field keep uses the configured troop count', () => {
  const sample = world({ money: 500, food: 500, troops: 1, buildings: [], neighborTroops: 8 });
  const plan = planOf(sample, {}, { ...defaultBotPlanConfig(), fieldKeep: 2 });
  assert.equal(plan.current.id, 'recruit-one');
});

test('allow chip off recruits instead of chipping a known city', () => {
  const sample = world({
    money: 5000, food: 4000, troops: 6,
    buildings: ['field', 'field', 'field', 'field', 'market', 'barracks'],
    fed: true,
    probes: { c2: { ownerId: '', lastSend: 3, failures: 1, known: true, troops: 20, infantry: 20, archer: 0, cavalry: 0 } },
  });
  const plan = planOf(sample, {}, { ...defaultBotPlanConfig(), allowChip: 0 });
  assert.equal(plan.steps.some((step) => step.id === 'chip'), false);
  assert.equal(plan.current.command, 'recruit-troops');
});

test('switch hopeless off keeps the hard known city', () => {
  const sample = world({
    money: 5000, food: 4000, troops: 3,
    buildings: ['field', 'field', 'field', 'field', 'market', 'barracks'],
    fed: true,
    probes: { c2: { ownerId: '', lastSend: 1, failures: 4, known: true, troops: 30, infantry: 30, archer: 0, cavalry: 0 } },
  });
  sample.map.cities[0].neighborIds = ['c2', 'c3'];
  sample.map.cities.push({ id: 'c3', x: 1, y: 2, level: 1, factionRootId: '', ownerId: '', attackable: true, neighborIds: ['c0'] });
  const plan = planOf(sample, {}, { ...defaultBotPlanConfig(), switchHopeless: 0 });
  assert.equal(plan.goal.targetId, 'c2');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test botPlan.test.js`  
Working directory: `server\`  
Expected: FAIL，试探仍出 3 兵，或 `planConfig` 被忽略

- [ ] **Step 3: Write minimal implementation**

`server/botPlan.js`：

```javascript
import { defaultBotPlanConfig, readBotPlanConfig } from './botConfig.js';
```

删掉 `const PROBE_TROOPS = 3;`。增加：

```javascript
function planCfg(planConfig) {
  const parsed = readBotPlanConfig(planConfig);
  return parsed.ok ? parsed.config : defaultBotPlanConfig();
}
```

`fieldKeep(rules, cfg)`：

```javascript
function fieldKeep(rules, cfg) {
  if (cfg && cfg.fieldKeep > 0) return cfg.fieldKeep;
  const field = buildingOf(rules, 'field');
  return n(field && field.costTroops);
}
```

`cityWorthAttack(query, facts, city, keep, cfg)`：已知城在 `allowChip === 0` 时只认 `minWinSend`。

`pickTarget(query, facts, mind, keep, cfg)`：`switchHopeless === 0` 时返回 `ranked[0] || null`，不再 `ranked.find(cityWorthAttack)`。

`plannedSendNeed`、`buildPlan` 里所有 `PROBE_TROOPS` 改成 `cfg.probeTroops`。未知城 `pickSources(..., cfg.probeUnit)`。坊市条件改成 `builtMarkets < cfg.minMarkets`。兵营条件改成 `haveBarracks < cfg.minBarracks`。`minBarracks === 0` 时不补兵营。

`buildPlan(facts, query, mind, planConfig)` 开头：

```javascript
  const cfg = planCfg(planConfig);
```

`planBotDay`：

```javascript
export function planBotDay({ facts, query, mind, forceReplan, planConfig }) {
  const previous = mind && mind.plan ? mind.plan : null;
  const next = buildPlan(facts || {}, query || {}, mind || {}, planConfig);
```

`chip` 步骤仅在 `cfg.allowChip !== 0` 时加入。关闭后若打不下，走现有招兵。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test botPlan.test.js`  
Working directory: `server\`  
Expected: PASS，旧用例在不传 `planConfig` 时仍绿

---

### Task 3: 思考层读取召回和试探过滤

**Files:**
- Modify: `server/botThink.js`
- Modify: `server/botScheme.js`
- Modify: `server/botWeights.js`
- Modify: `server/botThink.test.js`
- Test: `server/botThink.test.js`

**Interfaces:**
- Consumes: `readBotPlanConfig`、`planBotDay(..., planConfig)`
- Produces: `assembleBotThink({ ..., weights })` 从 `weights.plan` 取配置；`battleAbortIssues(facts, selfId, planConfig)`；`botQueries(facts, map, selfId, mind, planConfig)`

- [ ] **Step 1: Write the failing test**

在 `server/botThink.test.js` 末尾追加：

```javascript
test('turning off max-ratio abort keeps a one-troop fight', () => {
  const sample = world({ food: 500, troops: 8, money: 500 });
  sample.facts.uid = -1;
  sample.facts.marches = [{ id: 'M1', isOwn: true, status: 'fighting', targetCityId: 'c1', battleId: 'b1', troops: 1 }];
  sample.facts.battles = [{
    id: 'b1',
    cityId: 'c1',
    attacker: { id: 'B1', uid: -1 },
    attackerPlayers: [{ id: 'B1', uid: -1 }],
    attackerTroops: 1,
    defenderTroops: 20,
  }];
  sample.facts.rules.battleDamageLevels = [{ times: 3, multiplier: 2 }, { times: 8, multiplier: 4 }];
  sample.facts.resources.self.cities[0].recruit = null;
  const result = assembleBotThink({
    brain: 'scheme',
    scheme: defaultBotScheme(),
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: { branches: {}, rejected: {}, probes: {} },
    maxActions: 3,
    weights: { plan: { abortMaxRatio: 0, abortHopelessFight: 0 } },
  });
  assert.equal(result.issues.some((issue) => issue.command === 'recall-march' && issue.args.id === 'M1'), false);
});

test('unknown attacks smaller than configured probe troops are dropped', () => {
  const sample = world({ food: 500, troops: 8, money: 500 });
  sample.facts.rules.minDailyFood = 100;
  sample.facts.rules.minDailyMoney = 100;
  sample.facts.resources.self.cities[0].recruit = null;
  sample.facts.resources.self.buildings = {
    completed: [
      { id: 'field', cityId: 'c0' }, { id: 'field', cityId: 'c0' }, { id: 'field', cityId: 'c0' }, { id: 'field', cityId: 'c0' },
      { id: 'market', cityId: 'c0' },
    ],
    pending: [],
  };
  sample.facts.resources.self.cities[0].buildingCount = 5;
  sample.facts.marches = [];
  const result = assembleBotThink({
    brain: 'scheme',
    scheme: defaultBotScheme(),
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: { branches: {}, rejected: {}, probes: {} },
    maxActions: 3,
    weights: { plan: { probeTroops: 4 } },
  });
  const attack = result.issues.find((issue) => issue.command === 'attack');
  const send = attack ? (attack.args.sources || []).reduce((sum, row) => sum + row.troops, 0) : 0;
  assert.equal(send === 0 || send >= 4, true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test botThink.test.js`  
Working directory: `server\`  
Expected: FAIL，1 对 20 仍召回，或未知城仍可能出少于 4 兵

- [ ] **Step 3: Write minimal implementation**

`assembleBotThink` 增加从 `weights` 读计划：

```javascript
import { readBotPlanConfig, defaultBotPlanConfig } from './botConfig.js';

function planConfigOf(weights) {
  const parsed = readBotPlanConfig(weights && weights.plan);
  return parsed.ok ? parsed.config : defaultBotPlanConfig();
}
```

```javascript
export function assembleBotThink({ brain, scheme, weights, facts, map, selfId, mind, maxActions }) {
  const previousMind = mind || {};
  const planConfig = planConfigOf(weights);
  const query = botQueries(facts, map, selfId, previousMind, planConfig);
  let plan = planBotDay({ facts, query, mind: previousMind, planConfig });
```

保命重算同样传入 `planConfig`。

`battleAbortIssues(facts, selfId, planConfig)`：

```javascript
  const cfg = planConfigOf({ plan: planConfig });
  ...
    const maxed = cfg.abortMaxRatio !== 0 && maxTimes > 0 && ratio > maxTimes;
    const hopeless = cfg.abortHopelessFight !== 0 && !(fight.win || fight.weakened);
    if (!maxed && !hopeless) continue;
```

`hopelessAttack(issue, query, facts, planConfig)`：未知城 `send < cfg.probeTroops` 则丢掉。已知城在 `allowChip === 0` 时，不能取胜就丢掉。

`botQueries(facts, map, selfId, mind, planConfig)` 把第五参传给 `syncBotProbes`，并把 `fillBotActionQueries` 的 `surviveFoodDays` 改成计划配置：

```javascript
  const cfg = planConfigOf({ plan: planConfig });
  ...
    probes: syncBotProbes(mind, facts, map, selfId, cfg),
  };
  return fillBotActionQueries(query, facts, { ...defaultBotThresholds(), surviveFoodDays: cfg.surviveFoodDays }, { probes: query.probes });
```

`runBotScheme` / `runBotWeights` 若自己算计划，把 `weights.plan` 或传入的配置交给 `planBotDay`。`assembleBotThink` 已经先算计划时，大脑继续用传入的 `plan`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test botThink.test.js`  
Working directory: `server\`  
Expected: PASS

---

### Task 4: 别人交战情报开关

**Files:**
- Modify: `server/botActions.js`
- Modify: `server/botActions.test.js`
- Test: `server/botActions.test.js`

**Interfaces:**
- Consumes: `planConfig.watchOtherBattles`
- Produces: `syncBotProbes(mind, facts, map, selfId, planConfig)`

- [ ] **Step 1: Write the failing test**

```javascript
test('other player battles stay hidden when watchOtherBattles is off', () => {
  const probes = syncBotProbes({ probes: {} }, {
    uid: -1,
    marches: [],
    battles: [{
      cityId: 'c2',
      attacker: { id: 'P2', uid: 2 },
      attackerPlayers: [{ id: 'P2', uid: 2 }],
      defenderTroops: 8,
      defenderPlayers: [{ kinds: [{ unitType: 'infantry', troops: 8 }] }],
    }],
  }, {
    cities: [{ id: 'c2', ownerId: '' }],
  }, 'B1', { watchOtherBattles: 0 });
  assert.equal(probes.c2, undefined);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test botActions.test.js`  
Working directory: `server\`  
Expected: FAIL，`probes.c2.known === true`

- [ ] **Step 3: Write minimal implementation**

`ownBattleIntel(facts, cityId, selfId, watchOtherBattles)`：自己的交战始终采用。`watchOtherBattles === 0` 时忽略别人的交战。

`syncBotProbes(..., planConfig)` 把该开关传进去。已有探子上的别人交战更新也走同一函数。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test botActions.test.js`  
Working directory: `server\`  
Expected: PASS

---

### Task 5: 入座抄件、日志和同日召回

**Files:**
- Modify: `server/features/bots.js`
- Modify: `server/botReplay.js`
- Modify: `server/botSeat.test.js`
- Test: `server/botSeat.test.js`

**Interfaces:**
- Consumes: `weightSnapshot()`、`assembleBotThink({ weights })`、`battleAbortIssues(facts, selfId, planConfig)`
- Produces: 方案树和权重决策机器人都有 `botWeightConfig.plan`

- [ ] **Step 1: Write the failing test**

在 `server/botSeat.test.js` 的 `each seated bot copies its roster name and brain` 里，现有断言后追加：

```javascript
      assert.equal(bots[0].botWeightConfig.plan.probeTroops, 3);
      assert.equal(bots[1].botWeightConfig.plan.probeTroops, 3);
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test botSeat.test.js`  
Working directory: `server\`  
Expected: FAIL，方案树机器人 `botWeightConfig` 为 `null`

- [ ] **Step 3: Write minimal implementation**

`seatMatchBots` 和 `restoreMatchBots`：

```javascript
      botWeightConfig: weightSnapshot(),
```

两种大脑都抄。`weightSnapshot` 继续走 `normalizeBotConfig`，因此旧存档会补上 `plan`。

`stepBotMind`：

```javascript
    weights: player.botWeightConfig,
```

已有。确认方案树机器人现在也有这份抄件。

`abortHopelessBattle`：

```javascript
  const issues = battleAbortIssues(player.botFacts, player.id, player.botWeightConfig && player.botWeightConfig.plan);
```

`rememberBotBattleIntel`：

```javascript
  player.botMind.probes = syncBotProbes(
    player.botMind,
    player.botFacts,
    player.botMap,
    player.id,
    player.botWeightConfig && player.botWeightConfig.plan,
  );
```

`logThink`：两种大脑第一次都写下 `row.weights = player.botWeightConfig`。方案树仍写 `row.scheme`。之后分别 `weightsRef` / `schemeRef`。

`replayBotLog`：

```javascript
    const assembled = assembleBotThink({
      brain: row.brain,
      scheme,
      weights,
      facts: row.facts,
      map: row.map,
      selfId: row.id,
      mind: row.mind,
      maxActions: row.maxActions,
    });
```

`weights` 已从 `row.weights || prev.weights` 取得。方案树日志补上 `weights` 后，回放能读到计划配置。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test botSeat.test.js`  
Working directory: `server\`  
Expected: PASS

---

### Task 6: 后台共用页和动作说明

**Files:**
- Modify: `client/admin/admin.js`
- Modify: `client/admin/index.html`
- Test: 浏览器打开本地管理后台

**Interfaces:**
- Consumes: `GET /bots` 返回的 `weights.plan`
- Produces: 保存时 `weights.plan` 含规格中的全部键

- [ ] **Step 1: Update admin copy and fields**

`BOT_HELP.page` / `tabDaily` / `daily` 改成共用页同时改每天上限和计划层。

`BOT_HELP.action` 改成计划层说明，例如：

```javascript
    survive: '粮不够养计划里的保命天数时，取消持续招兵，召回在外的己方部队。已支持。',
    stockpile: '先按计划盖田，每日粮够了再按最少坊市补坊市。已支持。',
    recruit: '可出征兵力不够下一次试探或出征时招兵。已支持。',
    expand: '未知城按试探兵力和试探兵种出征。已探明后按推演决定打下或削弱。硬城可换邻城。已支持。',
    victory: '争霸局优先最高等级城。已支持。',
    seize: '城破后占领并留下守军，由共用层处理。已支持。',
```

`BOT_HELP.expandMinTroops` 和 `expandGarrisonMin` 末尾加上「只在计划没有给出步骤时才用。」

`botDefaultWeights` 增加：

```javascript
    plan: {
      surviveFoodDays: 1, probeTroops: 3, probeUnit: 'infantry',
      minMarkets: 1, minBarracks: 1, fieldKeep: 0,
      allowChip: 1, switchHopeless: 1, watchOtherBattles: 1,
      abortMaxRatio: 1, abortHopelessFight: 1,
    },
```

`botEnsureWeights` 补齐 `plan`。`probeUnit` 不能走 `Number.isFinite` 那条整数补齐。

`renderBotDailyPanel` 在每天最多指令下面渲染计划数字、试探兵种下拉、五个勾选。勾选写入 `0` 或 `1`。

`index.html` 机器人页 hint 改成：共用页同时改每天上限和计划层。已经入座的机器人仍用入座时抄走的那一份。

- [ ] **Step 2: Restart local service if the running process is older than these files**

只结束本机 `node D:\workspace\project\rts-prototype\server\index.js`，等 `server/run-server.ps1` 拉起。确认 `http://127.0.0.1:3000/api/health` 返回 `ok`。

- [ ] **Step 3: Verify in the browser**

打开 `http://127.0.0.1:3000/admin/`，进入「机器人」→「共用」。确认能看到试探兵力等字段。把试探兵力改成 4，保存，再读回应是 4。再改回 3 并保存，避免留下测试值。打开「动作对照」，确认说明已换成计划层。打开「权重决策」，确认「最低出征兵力」说明含「只在计划没有给出步骤时才用」。

不要点「恢复默认」，避免清掉「默认方案test」。

---

### Task 7: 其余机器人测试保持全绿

**Files:**
- Test: `server/botScheme.test.js`、`botWeights.test.js`、`botReplay.test.js`、`botFacts.test.js`、`botCommand.test.js`、`botLog.test.js`、`botOffline.test.js`

- [ ] **Step 1: Run each remaining file alone**

Working directory: `server\`

```
node --test botScheme.test.js
node --test botWeights.test.js
node --test botReplay.test.js
node --test botFacts.test.js
node --test botCommand.test.js
node --test botLog.test.js
node --test botOffline.test.js
```

Expected: 每个文件 fail 0。若旧断言仍要求方案树机器人没有 `botWeightConfig`，改成允许抄件，并保持默认 `probeTroops === 3`。

- [ ] **Step 2: Confirm local health**

`http://127.0.0.1:3000/api/health` 仍返回 `ok`。不更新测试服务器。不提交。
