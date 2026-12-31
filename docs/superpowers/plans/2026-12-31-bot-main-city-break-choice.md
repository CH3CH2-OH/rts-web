# 机器人主城破城选择 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 机器人打下其他玩家主城后，按可配置公式立刻选择劫掠或附庸，守方不再空等处置时限。

**Architecture:** 主城破城仍由共用层 `issueSeizeIfNeeded` 先处理。`canVassal` 为假时继续 `seizeChoiceArgs` 占领。`canVassal` 为真时，`breakChoiceArgs` 先过硬约束，再按 `weights.break` 的因素权重计算劫掠分和附庸分，发出 `raid` 或 `vassal`。城破公开字段补进 `seizeOffers`。后台共用页增加「主城破城」配置。

**Tech Stack:** Node.js ES modules、`node:test`、现有 `botActions.js` / `botConfig.js` / `features/bots.js`、管理后台 `client/admin/admin.js`。

## Global Constraints

- 规格是 `docs/superpowers/specs/2026-12-31-bot-main-city-break-choice-design.md`。
- 主城只能劫掠或附庸，不能占领。副城和无主城仍占领并设置留守。
- 城破由共用层先处理，不进入当天阶段目标打分，也不占每日指令上限。
- 别人主城和副城里的隐藏钱、粮、兵不进公式。未探明守军不进公式。
- 荣誉低于这次劫掠消耗时只能附庸。没有主城时，需要主城的附庸或俘虏路不选。
- 有可处置 NPC 时，劫掠必须给每一名做出俘虏或处死。
- 附庸税率用城破提示上的默认钱税率、粮税率，缺省 30。这次不配税率滑条。
- 已经入座的机器人用入座时抄走的配置。不重置「默认方案test」。不改测试服务器。不提交，除非用户明确要求。
- `server/index.js` 不新增玩法函数。功能模块之间不互相 import。要用别的模块函数，走 `api`。
- 测试在 PowerShell 里一条一条跑。服务端测试的工作目录是 `server\`。客户端测试从仓库根目录跑。测试用 `RTS_DATA_DIR` 指到临时目录。
- 界面改完后，用浏览器打开本地管理后台「机器人」→「共用」，核对「主城破城」字段能看见、能改。

## File Structure

- Modify: `server/botConfig.js` — 增加 `defaultBotBreakConfig()`、`readBotBreakConfig(raw)`，并让 `defaultBotConfig` / `normalizeBotConfig` 带上 `break`。
- Modify: `server/botActions.js` — 增加 `breakChoiceArgs(...)`；`seizeChoiceArgs` 仍只处理占领。
- Modify: `server/features/bots.js` — `seizeOfferFacts` 补公开字段；`collectBotFacts` 补俘虏人数；`issueSeizeIfNeeded` 按 `canVassal` 分支；日志记下分数。
- Modify: `client/admin/admin.js`、`client/admin/index.html`、`client/js/botAdminTabsUi.test.js` — 共用页增加主城破城配置。
- Test: `server/botConfig.test.js`、`server/botActions.test.js`、`server/botFacts.test.js`、`server/botCommand.test.js`、`server/botThink.test.js`、`server/botSeat.test.js`。

---

### Task 1: 共用配置增加主城破城权重和阈值

**Files:**
- Modify: `server/botConfig.js`
- Test: `server/botConfig.test.js`

**Interfaces:**
- Consumes: 现有 `defaultBotConfig()`、`normalizeBotConfig(body)`、`readPlanInt(raw, key, min, max)`
- Produces:
  - `defaultBotBreakConfig()` 返回 `{ threshold: 0, food: 40, money: 20, attack: 35, revenge: 25, raidRate: 15, ally: 40, caution: 20, cities: 25, hegemony: 20, oldTie: 15, moneyLine: 200, cityCap: 4 }`
  - `readBotBreakConfig(raw)` 返回 `{ ok, config }` 或 `{ ok: false, error }`
  - `defaultBotConfig().break` 与 `normalizeBotConfig` 成功时的 `config.break`

- [ ] **Step 1: Write the failing test**

在 `server/botConfig.test.js` 末尾追加：

```javascript
test('break defaults expose raid and vassal weights', async () => {
  const { defaultBotBreakConfig, defaultBotConfig } = await import('./botConfig.js');
  const br = defaultBotBreakConfig();
  assert.equal(br.threshold, 0);
  assert.equal(br.food, 40);
  assert.equal(br.ally, 40);
  assert.equal(br.moneyLine, 200);
  assert.equal(br.cityCap, 4);
  assert.equal(defaultBotConfig().break.threshold, 0);
});

test('normalize fills missing break defaults and rejects out of range threshold', async () => {
  const { normalizeBotConfig, readBotBreakConfig } = await import('./botConfig.js');
  const parsed = normalizeBotConfig({ daily: { maxActions: 3 } });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.config.break.food, 40);
  const bad = readBotBreakConfig({ threshold: 101 });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /阈值/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run from `server\`:

```powershell
node --test botConfig.test.js
```

Expected: FAIL，`defaultBotBreakConfig` 未导出，或 `defaultBotConfig().break` 为 `undefined`。

- [ ] **Step 3: Write minimal implementation**

在 `server/botConfig.js` 的 `defaultBotPlanConfig` 之后加入：

```javascript
export function defaultBotBreakConfig() {
  return {
    threshold: 0,
    food: 40,
    money: 20,
    attack: 35,
    revenge: 25,
    raidRate: 15,
    ally: 40,
    caution: 20,
    cities: 25,
    hegemony: 20,
    oldTie: 15,
    moneyLine: 200,
    cityCap: 4,
  };
}

function breakFieldLabel(key) {
  return {
    threshold: '阈值',
    food: '缺粮',
    money: '缺钱',
    attack: '进取',
    revenge: '记仇',
    raidRate: '劫掠比例',
    ally: '结交',
    caution: '谨慎',
    cities: '对方城多',
    hegemony: '争霸',
    oldTie: '旧交',
    moneyLine: '缺钱线',
    cityCap: '对方城数计入上限',
  }[key] || key;
}

export function readBotBreakConfig(raw) {
  const fallback = defaultBotBreakConfig();
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const next = { ...fallback };
  const ints = [
    ['threshold', 0, 100],
    ['food', 0, 100],
    ['money', 0, 100],
    ['attack', 0, 100],
    ['revenge', 0, 100],
    ['raidRate', 0, 100],
    ['ally', 0, 100],
    ['caution', 0, 100],
    ['cities', 0, 100],
    ['hegemony', 0, 100],
    ['oldTie', 0, 100],
    ['moneyLine', 0, 99999],
    ['cityCap', 1, 12],
  ];
  for (const [key, min, max] of ints) {
    if (source[key] == null || source[key] === '') continue;
    const value = readPlanInt(source[key], key, min, max);
    if (value == null) return { ok: false, error: `主城破城的「${breakFieldLabel(key)}」需要是 ${min}–${max} 的整数` };
    next[key] = value;
  }
  return { ok: true, config: next };
}
```

`defaultBotConfig()` 在 `config.styles = defaultBotStyles();` 之后加 `config.break = defaultBotBreakConfig();`。

`normalizeBotConfig` 在读取 `styles` 之后、检查四项权重之前：

```javascript
  const br = readBotBreakConfig(source.break);
  if (!br.ok) return br;
  config.break = br.config;
```

- [ ] **Step 4: Run test to verify it passes**

Run from `server\`:

```powershell
node --test botConfig.test.js
```

Expected: PASS。

---

### Task 2: 城破事实补上公开字段

**Files:**
- Modify: `server/features/bots.js` 的 `seizeOfferFacts`、`collectBotFacts`
- Test: `server/botFacts.test.js`

**Interfaces:**
- Consumes: `state.vassalOffers`、`api.seizeGarrisonRows`、`api.lootNpcsAt`、`api.publicLootNpcs`、`api.lordRaidHonorCost`、`api.raidHonorCost`、`api.lordRaidRates`、`api.raidMoneyPercent`、`api.raidFoodPercent`、`api.clampVassalTax`、`api.captiveCountOf`、`api.captiveMax`
- Produces: `facts.seizeOffers[]` 增加 `defenderId`、`defenderName`、`cityName`、`raidHonorCost`、`raidMoneyPercent`、`raidFoodPercent`、`defaultTaxMoneyRate`、`defaultTaxFoodRate`、`npcs`；`facts.captives` 为 `{ count, max }`；`facts.victory.roomMode` 已有则继续用

- [ ] **Step 1: Write the failing test**

在 `server/botFacts.test.js` 的现有 seize 测试后追加：

```javascript
test('main city seize offer facts keep public break fields and drop hidden stock', () => {
  const room = { id: 'bot-facts-break', origin: '', state: createRoomState() };
  rooms.set(room.id, room);
  const previous = {
    cfg: api.cfg,
    marchStatePayload: api.marchStatePayload,
    visibleResourceFacts: api.visibleResourceFacts,
    visibleAmbushRows: api.visibleAmbushRows,
    relationsPayload: api.relationsPayload,
    vassalCostsFor: api.vassalCostsFor,
    relationProfile: api.relationProfile,
    seizeGarrisonRows: api.seizeGarrisonRows,
    lootNpcsAt: api.lootNpcsAt,
    publicLootNpcs: api.publicLootNpcs,
    raidHonorCost: api.raidHonorCost,
    clampVassalTax: api.clampVassalTax,
    captiveCountOf: api.captiveCountOf,
    captiveMax: api.captiveMax,
  };
  api.cfg = () => ({ victoryMode: 'honor', troopFoodPerDay: 1, recruitPrice: 1, recruitPayKind: 'money', buildingLimit: 8, maxConcurrentBuilds: 3 });
  api.marchStatePayload = () => ({ marches: [], battles: [], bridges: [], fortresses: [], estates: [], serverNow: 1 });
  api.visibleResourceFacts = () => ({
    day: 2,
    players: [{ id: 'P9', cities: [{ id: 'c9', resources: { money: 800, food: 800, troops: 30 } }] }],
    self: { id: 'B2', resources: { money: 200, food: 200, troops: 10, honor: 20 }, cities: [{ id: 'c0', isMain: true }] },
  });
  api.visibleAmbushRows = () => [];
  api.relationsPayload = () => [];
  api.vassalCostsFor = () => null;
  api.relationProfile = (uid) => ({ id: uid === 9 ? 'P9' : `U${uid}`, name: uid === 9 ? '守方' : `玩家${uid}` });
  api.seizeGarrisonRows = () => [];
  api.lootNpcsAt = () => [{ id: 'n1', name: '甲' }];
  api.publicLootNpcs = (rows) => rows;
  api.raidHonorCost = () => 10;
  api.clampVassalTax = (value) => value;
  api.captiveCountOf = () => 1;
  api.captiveMax = () => 12;
  try {
    inRoom(room, () => {
      room.state.players.set(-2, { uid: -2, id: 'B2', role: 'player', bot: true });
      room.state.vassalOffers.set('V-9', {
        id: 'V-9', attackerUid: -2, defenderUid: 9, defenderId: 'P9', defenderName: '守方',
        cityId: 'c9', cityName: '辽宁', expiresAt: Date.now() + 30_000,
        canVassal: true, neutral: false, resolved: false,
      });
      const facts = collectBotFacts(-2);
      const offer = facts.seizeOffers[0];
      assert.equal(offer.canVassal, true);
      assert.equal(offer.defenderId, 'P9');
      assert.equal(offer.cityName, '辽宁');
      assert.equal(offer.raidHonorCost, 10);
      assert.equal(offer.npcs[0].id, 'n1');
      assert.equal(offer.money, undefined);
      assert.equal(offer.food, undefined);
      assert.equal(facts.captives.count, 1);
      assert.equal(facts.captives.max, 12);
    });
  } finally {
    rooms.delete(room.id);
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete api[key];
      else api[key] = value;
    }
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run from `server\`:

```powershell
node --test botFacts.test.js
```

Expected: FAIL，`offer.defenderId` 或 `facts.captives` 为 `undefined`。

- [ ] **Step 3: Write minimal implementation**

把 `seizeOfferFacts` 改成：

```javascript
function seizeOfferFacts(uid) {
  const id = Number(uid);
  const now = Date.now();
  const rows = [];
  if (!state.vassalOffers) return rows;
  for (const offer of state.vassalOffers.values()) {
    if (!offer || offer.resolved || Number(offer.attackerUid) !== id) continue;
    if (Number(offer.expiresAt) && now > Number(offer.expiresAt)) continue;
    const marches = typeof api.seizeGarrisonRows === 'function' ? api.seizeGarrisonRows(offer) : [];
    const loot = typeof api.lootNpcsAt === 'function' ? api.lootNpcsAt(offer.cityId, id) : [];
    const npcs = typeof api.publicLootNpcs === 'function' ? api.publicLootNpcs(loot) : loot;
    const honorCost = typeof api.lordRaidHonorCost === 'function'
      ? api.lordRaidHonorCost(id)
      : (typeof api.raidHonorCost === 'function' ? api.raidHonorCost() : 10);
    const rates = typeof api.lordRaidRates === 'function'
      ? api.lordRaidRates(id)
      : {
        money: typeof api.raidMoneyPercent === 'function' ? api.raidMoneyPercent() : 40,
        food: typeof api.raidFoodPercent === 'function' ? api.raidFoodPercent() : 40,
      };
    const tax = typeof api.clampVassalTax === 'function' ? api.clampVassalTax : (value) => value;
    rows.push({
      offerId: offer.id,
      cityId: offer.cityId || '',
      cityName: offer.cityName || '',
      expiresAt: Number(offer.expiresAt) || 0,
      canVassal: offer.canVassal !== false,
      neutral: offer.neutral === true,
      defenderId: offer.defenderId || '',
      defenderName: offer.defenderName || '',
      raidHonorCost: Math.max(0, Math.floor(Number(honorCost) || 0)),
      raidMoneyPercent: Math.max(0, Math.min(100, Math.round(Number(rates.money) || 0))),
      raidFoodPercent: Math.max(0, Math.min(100, Math.round(Number(rates.food) || 0))),
      defaultTaxMoneyRate: tax(30, 'money'),
      defaultTaxFoodRate: tax(30, 'food'),
      npcs: (Array.isArray(npcs) ? npcs : []).map((row) => ({ id: String(row && row.id || ''), name: String(row && row.name || '') })).filter((row) => row.id),
      marches: marches.map((row) => ({ marchId: row.marchId, troops: row.troops })),
    });
  }
  return rows;
}
```

`collectBotFacts` 的返回对象增加：

```javascript
    captives: {
      count: typeof api.captiveCountOf === 'function' ? Math.max(0, Math.floor(Number(api.captiveCountOf(uid)) || 0)) : 0,
      max: typeof api.captiveMax === 'function' ? Math.max(0, Math.floor(Number(api.captiveMax()) || 0)) : 12,
    },
```

- [ ] **Step 4: Run test to verify it passes**

Run from `server\`:

```powershell
node --test botFacts.test.js
```

Expected: PASS。旧测试 `facts.seizeOffers[0].marches[0].troops === 12` 仍成立。

---

### Task 3: 主城破城公式选出劫掠或附庸

**Files:**
- Modify: `server/botActions.js`
- Test: `server/botActions.test.js`

**Interfaces:**
- Consumes: `defaultBotBreakConfig()`、`readBotBreakConfig(raw)`、`defaultBotStyles()`、offer 公开字段、`facts`、`map`、`mind.memory`、`style`
- Produces: `breakChoiceArgs({ offer, facts, map, mind, style, breakConfig })` 返回 `{ offerId, action, taxMoneyRate, taxFoodRate, npcActions, raidScore, vassalScore, threshold, reason }` 或 `null`

强度和加分按下面计算，全部先取整数：

- 缺粮：`foodDays >= 6` 时强度 0，否则 `Math.round((6 - foodDays) / 6 * 100)`，再夹到 0–100
- 缺钱：自己的钱 `< moneyLine` 时强度 100，否则 0
- 进取：`style.attack`
- 记仇：记忆里 `attacked`、`tookCity` 或 `betrayed` 为真时强度 100，否则 0
- 劫掠比例：`Math.round((raidMoneyPercent + raidFoodPercent) / 2)`
- 结交：`style.ally`
- 谨慎：`style.caution`
- 对方城多：对方城数记为 `n`，`extra = Math.min(cityCap, Math.max(0, n - 1))`，强度 `Math.round(extra / cityCap * 100)`
- 争霸：`facts.victory.roomMode === 'hegemony'` 时强度 100，否则 0
- 旧交：记忆里 `accepted` 为真，或既没有 `attacked` 也没有 `tookCity` 时强度 100，否则 0
- 单项得分：`Math.round(强度 * 权重 / 100)`

`foodDays`：兵为 0 且粮大于 0 时取 99；否则 `粮 / (兵 * troopFoodPerDay)`，粮耗为 0 时取 99。

- [ ] **Step 1: Write the failing test**

在 `server/botActions.test.js` 末尾追加：

```javascript
test('main city break never returns seize', async () => {
  const { breakChoiceArgs } = await import('./botActions.js');
  const choice = breakChoiceArgs({
    offer: {
      offerId: 'V-1', canVassal: true, defenderId: 'P9',
      raidHonorCost: 10, raidMoneyPercent: 40, raidFoodPercent: 40,
      defaultTaxMoneyRate: 30, defaultTaxFoodRate: 30, npcs: [],
    },
    facts: {
      resources: { self: { id: 'B2', resources: { money: 500, food: 500, troops: 10, honor: 20 }, cities: [{ id: 'c0', isMain: true }] } },
      rules: { troopFoodPerDay: 1 },
      victory: { roomMode: 'hegemony' },
      captives: { count: 0, max: 12 },
    },
    map: { cities: [{ id: 'c9', ownerId: 'P9' }] },
    mind: { memory: {} },
    style: { attack: 80, farm: 35, ally: 30, scheme: 45, caution: 25 },
  });
  assert.equal(choice.action === 'raid' || choice.action === 'vassal', true);
  assert.notEqual(choice.action, 'seize');
});

test('low honor forces vassal on a main city break', async () => {
  const { breakChoiceArgs } = await import('./botActions.js');
  const choice = breakChoiceArgs({
    offer: {
      offerId: 'V-1', canVassal: true, defenderId: 'P9',
      raidHonorCost: 10, raidMoneyPercent: 40, raidFoodPercent: 40,
      defaultTaxMoneyRate: 30, defaultTaxFoodRate: 30, npcs: [],
    },
    facts: {
      resources: { self: { id: 'B2', resources: { money: 0, food: 0, troops: 10, honor: 1 }, cities: [{ id: 'c0', isMain: true }] } },
      rules: { troopFoodPerDay: 1 },
      victory: { roomMode: 'honor' },
      captives: { count: 0, max: 12 },
    },
    map: { cities: [{ id: 'c9', ownerId: 'P9' }] },
    mind: { memory: { P9: { attacked: true } } },
    style: { attack: 80, farm: 35, ally: 30, scheme: 45, caution: 25 },
  });
  assert.equal(choice.action, 'vassal');
  assert.equal(choice.reason, '荣誉不够劫掠');
});

test('hungry vengeful aggressive bot raids when the score clears the threshold', async () => {
  const { breakChoiceArgs } = await import('./botActions.js');
  const choice = breakChoiceArgs({
    offer: {
      offerId: 'V-1', canVassal: true, defenderId: 'P9',
      raidHonorCost: 10, raidMoneyPercent: 40, raidFoodPercent: 40,
      defaultTaxMoneyRate: 30, defaultTaxFoodRate: 30, npcs: [],
    },
    facts: {
      resources: { self: { id: 'B2', resources: { money: 0, food: 0, troops: 10, honor: 20 }, cities: [{ id: 'c0', isMain: true }] } },
      rules: { troopFoodPerDay: 1 },
      victory: { roomMode: 'honor' },
      captives: { count: 0, max: 12 },
    },
    map: { cities: [{ id: 'c9', ownerId: 'P9' }] },
    mind: { memory: { P9: { attacked: true, tookCity: true } } },
    style: { attack: 80, farm: 35, ally: 30, scheme: 45, caution: 25 },
    breakConfig: { threshold: 0 },
  });
  assert.equal(choice.action, 'raid');
  assert.equal(choice.raidScore >= choice.vassalScore, true);
});

test('diplomatic style vassalizes the same comfortable main city', async () => {
  const { breakChoiceArgs } = await import('./botActions.js');
  const base = {
    offer: {
      offerId: 'V-1', canVassal: true, defenderId: 'P9',
      raidHonorCost: 10, raidMoneyPercent: 40, raidFoodPercent: 40,
      defaultTaxMoneyRate: 30, defaultTaxFoodRate: 30, npcs: [],
    },
    facts: {
      resources: { self: { id: 'B2', resources: { money: 500, food: 500, troops: 10, honor: 20 }, cities: [{ id: 'c0', isMain: true }] } },
      rules: { troopFoodPerDay: 1 },
      victory: { roomMode: 'hegemony' },
      captives: { count: 0, max: 12 },
    },
    map: { cities: [{ id: 'c9', ownerId: 'P9' }, { id: 'c8', ownerId: 'P9' }] },
    mind: { memory: {} },
  };
  const diplomatic = breakChoiceArgs({
    ...base,
    style: { attack: 45, farm: 50, ally: 85, scheme: 40, caution: 55 },
  });
  assert.equal(diplomatic.action, 'vassal');
});

test('break formula ignores hidden city stock on the offer and facts players', async () => {
  const { breakChoiceArgs } = await import('./botActions.js');
  const facts = {
    resources: {
      self: { id: 'B2', resources: { money: 500, food: 500, troops: 10, honor: 20 }, cities: [{ id: 'c0', isMain: true }] },
      players: [{ id: 'P9', cities: [{ id: 'c9', resources: { money: 1, food: 1, troops: 1 } }] }],
    },
    rules: { troopFoodPerDay: 1 },
    victory: { roomMode: 'hegemony' },
    captives: { count: 0, max: 12 },
  };
  const offer = {
    offerId: 'V-1', canVassal: true, defenderId: 'P9',
    raidHonorCost: 10, raidMoneyPercent: 40, raidFoodPercent: 40,
    defaultTaxMoneyRate: 30, defaultTaxFoodRate: 30, npcs: [],
  };
  const left = breakChoiceArgs({
    offer, facts, map: { cities: [{ id: 'c9', ownerId: 'P9' }] }, mind: { memory: {} },
    style: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 },
  });
  facts.resources.players[0].cities[0].resources = { money: 9999, food: 9999, troops: 9999 };
  const right = breakChoiceArgs({
    offer: { ...offer, money: 9999, food: 9999 }, facts,
    map: { cities: [{ id: 'c9', ownerId: 'P9' }] }, mind: { memory: {} },
    style: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 },
  });
  assert.equal(left.action, right.action);
  assert.equal(left.raidScore, right.raidScore);
  assert.equal(left.vassalScore, right.vassalScore);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run from `server\`:

```powershell
node --test botActions.test.js
```

Expected: FAIL，`breakChoiceArgs` 未导出。

- [ ] **Step 3: Write minimal implementation**

在 `server/botActions.js` 顶部增加：

```javascript
import { defaultBotBreakConfig, readBotBreakConfig, defaultBotStyles } from './botConfig.js';
```

若文件已从 `./botConfig.js` 导入，把上述名字并进现有 import。

在 `seizeChoiceArgs` 之后加入：

```javascript
function breakCfg(raw) {
  const parsed = readBotBreakConfig(raw);
  return parsed.ok ? parsed.config : defaultBotBreakConfig();
}

function clamp100(value) {
  return Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
}

function addPart(score, intensity, weight) {
  return score + Math.round(clamp100(intensity) * clamp100(weight) / 100);
}

function ownFoodDays(facts) {
  const self = facts && facts.resources && facts.resources.self;
  const stock = self && self.resources ? self.resources : {};
  const food = Math.max(0, Number(stock.food) || 0);
  const troops = Math.max(0, Number(stock.troops) || 0);
  const upkeep = Math.max(0, Number(facts && facts.rules && facts.rules.troopFoodPerDay) || 0);
  if (troops <= 0) return food > 0 ? 99 : 0;
  if (upkeep <= 0) return 99;
  return food / (troops * upkeep);
}

function ownMainCity(facts) {
  const cities = facts && facts.resources && facts.resources.self && facts.resources.self.cities;
  return Array.isArray(cities) && cities.some((city) => city && city.isMain);
}

function defenderCityCount(map, defenderId) {
  const id = String(defenderId || '');
  if (!id) return 0;
  return ((map && map.cities) || []).filter((city) => city && String(city.ownerId || '') === id).length;
}

function styleRow(style) {
  if (style && typeof style === 'object') return style;
  const id = style === 'aggressive' || style === 'diplomatic' ? style : 'steady';
  return defaultBotStyles()[id];
}

export function breakChoiceArgs({ offer, facts, map, mind, style, breakConfig } = {}) {
  if (!offer || offer.canVassal === false) return null;
  const cfg = breakCfg(breakConfig);
  const tilts = styleRow(style);
  const self = facts && facts.resources && facts.resources.self;
  const stock = self && self.resources ? self.resources : {};
  const honor = Math.max(0, Math.floor(Number(stock.honor) || 0));
  const raidCost = Math.max(0, Math.floor(Number(offer.raidHonorCost) || 0));
  const hasMain = ownMainCity(facts);
  const memory = mind && mind.memory && offer.defenderId ? mind.memory[offer.defenderId] || {} : {};
  const canRaid = honor >= raidCost;
  const canVassal = hasMain;
  if (!canRaid && !canVassal) return null;
  if (!canRaid) {
    return {
      offerId: offer.offerId,
      action: 'vassal',
      taxMoneyRate: Math.round(Number(offer.defaultTaxMoneyRate) || 30),
      taxFoodRate: Math.round(Number(offer.defaultTaxFoodRate) || 30),
      raidScore: 0,
      vassalScore: 0,
      threshold: cfg.threshold,
      reason: '荣誉不够劫掠',
    };
  }
  const foodDays = ownFoodDays(facts);
  const foodIntensity = foodDays >= 6 ? 0 : clamp100((6 - foodDays) / 6 * 100);
  const moneyIntensity = Math.max(0, Math.floor(Number(stock.money) || 0)) < cfg.moneyLine ? 100 : 0;
  const revengeIntensity = memory.attacked || memory.tookCity || memory.betrayed ? 100 : 0;
  const rateIntensity = clamp100((Number(offer.raidMoneyPercent) + Number(offer.raidFoodPercent)) / 2);
  let raidScore = 0;
  raidScore = addPart(raidScore, foodIntensity, cfg.food);
  raidScore = addPart(raidScore, moneyIntensity, cfg.money);
  raidScore = addPart(raidScore, tilts.attack, cfg.attack);
  raidScore = addPart(raidScore, revengeIntensity, cfg.revenge);
  raidScore = addPart(raidScore, rateIntensity, cfg.raidRate);
  const cityCount = defenderCityCount(map, offer.defenderId);
  const extra = Math.min(cfg.cityCap, Math.max(0, cityCount - 1));
  const cityIntensity = cfg.cityCap > 0 ? clamp100(extra / cfg.cityCap * 100) : 0;
  const hegemonyIntensity = facts && facts.victory && facts.victory.roomMode === 'hegemony' ? 100 : 0;
  const oldTieIntensity = memory.accepted || (!memory.attacked && !memory.tookCity) ? 100 : 0;
  let vassalScore = 0;
  vassalScore = addPart(vassalScore, tilts.ally, cfg.ally);
  vassalScore = addPart(vassalScore, tilts.caution, cfg.caution);
  vassalScore = addPart(vassalScore, cityIntensity, cfg.cities);
  vassalScore = addPart(vassalScore, hegemonyIntensity, cfg.hegemony);
  vassalScore = addPart(vassalScore, oldTieIntensity, cfg.oldTie);
  const raid = canVassal ? (raidScore - vassalScore >= cfg.threshold) : true;
  if (!raid) {
    return {
      offerId: offer.offerId,
      action: 'vassal',
      taxMoneyRate: Math.round(Number(offer.defaultTaxMoneyRate) || 30),
      taxFoodRate: Math.round(Number(offer.defaultTaxFoodRate) || 30),
      raidScore,
      vassalScore,
      threshold: cfg.threshold,
      reason: '附庸分不低于劫掠分',
    };
  }
  const npcs = Array.isArray(offer.npcs) ? offer.npcs : [];
  const captives = facts && facts.captives ? facts.captives : { count: 0, max: 12 };
  let room = Math.max(0, Math.floor(Number(captives.max) || 0) - Math.floor(Number(captives.count) || 0));
  const npcActions = npcs.map((row) => {
    const capture = hasMain && room > 0;
    if (capture) room -= 1;
    return { id: row.id, action: capture ? 'capture' : 'execute' };
  });
  return {
    offerId: offer.offerId,
    action: 'raid',
    npcActions,
    raidScore,
    vassalScore,
    threshold: cfg.threshold,
    reason: '劫掠分达到阈值',
  };
}
```

`seizeChoiceArgs` 保持只返回 `action: 'seize'`。现有「seize leaves the garrison minimum」测试不得改期望。

- [ ] **Step 4: Run test to verify it passes**

Run from `server\`:

```powershell
node --test botActions.test.js
```

Expected: PASS。

---

### Task 4: 共用层按公式发出主城选择

**Files:**
- Modify: `server/features/bots.js` 的 `issueSeizeIfNeeded`、`logSeize`
- Test: `server/botCommand.test.js`

**Interfaces:**
- Consumes: `breakChoiceArgs(...)`、`seizeChoiceArgs(...)`、`player.botFacts`、`player.botMap`、`player.botMind`、`player.botStyle`、`player.botWeightConfig`
- Produces: 主城城破发出 `vassal-choice` 且 `action` 为 `raid` 或 `vassal`；副城和无主城仍发 `seize`

- [ ] **Step 1: Write the failing test**

在 `server/botCommand.test.js` 现有 seize 测试后追加：

```javascript
test('main city break issues vassal or raid instead of seize', () => {
  const room = { id: 'bot-command-break', origin: '', state: createRoomState() };
  rooms.set(room.id, room);
  const previous = {
    wsHandlers: api.wsHandlers,
    cfg: api.cfg,
    roomMap: api.roomMap,
    marchStatePayload: api.marchStatePayload,
    visibleResourceFacts: api.visibleResourceFacts,
    visibleAmbushRows: api.visibleAmbushRows,
    relationsPayload: api.relationsPayload,
    vassalCostsFor: api.vassalCostsFor,
    relationProfile: api.relationProfile,
    seizeGarrisonRows: api.seizeGarrisonRows,
    lootNpcsAt: api.lootNpcsAt,
    publicLootNpcs: api.publicLootNpcs,
    raidHonorCost: api.raidHonorCost,
    clampVassalTax: api.clampVassalTax,
  };
  const seen = [];
  api.wsHandlers = {
    'vassal-choice'(player, msg) {
      seen.push({ action: msg.action, offerId: msg.offerId, taxMoneyRate: msg.taxMoneyRate, npcActions: msg.npcActions });
      send(player.ws, { t: 'vassal-result', ok: true, action: msg.action });
    },
  };
  api.cfg = () => ({ troopFoodPerDay: 1, recruitPrice: 10, recruitPayKind: 'money', buildingLimit: 8, maxConcurrentBuilds: 3, victoryMode: 'honor' });
  api.roomMap = () => ({
    id: 'm1', width: 4, height: 4, grid: [],
    cities: [{ id: 'c0', name: '主城', x: 1, y: 1, level: 1 }, { id: 'c9', name: '辽宁', x: 2, y: 1, level: 1 }],
  });
  api.marchStatePayload = () => ({ marches: [], battles: [], bridges: [], fortresses: [], estates: [], serverNow: 1 });
  api.visibleResourceFacts = () => ({
    day: 2,
    players: [{ id: 'P9', cities: [{ id: 'c9' }] }],
    self: {
      id: 'B2',
      factionRootId: 'B2',
      resources: { money: 200, food: 400, troops: 12, honor: 1 },
      cities: [{ id: 'c0', isMain: true, x: 1, y: 1, buildingCount: 0, resources: { money: 200, food: 400, troops: 12, infantry: 12, archer: 0, cavalry: 0 } }],
    },
  });
  api.visibleAmbushRows = () => [];
  api.relationsPayload = () => [];
  api.vassalCostsFor = () => null;
  api.relationProfile = (uid) => ({ id: uid === 9 ? 'P9' : `U${uid}`, name: `玩家${uid}` });
  api.seizeGarrisonRows = () => [];
  api.lootNpcsAt = () => [];
  api.publicLootNpcs = (rows) => rows;
  api.raidHonorCost = () => 10;
  api.clampVassalTax = (value) => value;
  try {
    inRoom(room, () => {
      room.state.phase = 'playing';
      room.state.players.set(-2, {
        uid: -2, id: 'B2', role: 'player', bot: true, name: '机器人1', ws: null,
        windowStart: 0, windowCount: 0, botStyle: 'aggressive',
        botMind: { day: 0, actions: 0, rejected: {}, branches: {}, memory: {} },
      });
      room.state.vassalOffers.set('V-9', {
        id: 'V-9', attackerUid: -2, defenderUid: 9, defenderId: 'P9', defenderName: '守方',
        cityId: 'c9', cityName: '辽宁', expiresAt: Date.now() + 30_000,
        canVassal: true, neutral: false, resolved: false,
      });
      api.refreshMatchBotFacts();
      assert.equal(seen.length, 1);
      assert.equal(seen[0].offerId, 'V-9');
      assert.equal(seen[0].action, 'vassal');
    });
  } finally {
    rooms.delete(room.id);
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete api[key];
      else api[key] = value;
    }
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run from `server\`:

```powershell
node --test botCommand.test.js
```

Expected: FAIL，`seen[0].action` 仍是 `seize`。

- [ ] **Step 3: Write minimal implementation**

`server/features/bots.js` 的 import 增加 `breakChoiceArgs`。

把 `logSeize` 改成可记下分数：

```javascript
function logSeize(player, args, issued, choice) {
  safeBotLog(() => {
    const meta = matchLogMeta();
    if (!meta.roomId || !meta.startedAt) return { ok: true };
    writeMatchHeader(meta);
    const row = {
      t: 'seize',
      at: Date.now(),
      day: Math.max(0, Math.floor(Number(player.botFacts && player.botFacts.resources && player.botFacts.resources.day) || 0)),
      uid: player.uid,
      id: player.id,
      name: player.name,
      command: 'vassal-choice',
      args: args || {},
      ok: !commandRejected(issued),
    };
    if (choice && (choice.action === 'raid' || choice.action === 'vassal')) {
      row.raidScore = choice.raidScore;
      row.vassalScore = choice.vassalScore;
      row.threshold = choice.threshold;
      row.reason = choice.reason || '';
    }
    if (!row.ok) row.notes = issued && issued.notes || [];
    return appendBotLogLine({ ...meta, row });
  });
}
```

把 `issueSeizeIfNeeded` 改成：

```javascript
function styleTilts(player) {
  const styles = player && player.botWeightConfig && player.botWeightConfig.styles;
  const id = player && (player.botStyle === 'aggressive' || player.botStyle === 'diplomatic') ? player.botStyle : 'steady';
  return (styles && styles[id]) || null;
}

function issueSeizeIfNeeded(player) {
  const offers = (player.botFacts && player.botFacts.seizeOffers) || [];
  const offer = offers[0];
  if (!offer) return false;
  let args;
  let choice = null;
  if (offer.canVassal) {
    choice = breakChoiceArgs({
      offer,
      facts: player.botFacts,
      map: player.botMap,
      mind: player.botMind,
      style: styleTilts(player) || player.botStyle,
      breakConfig: player.botWeightConfig && player.botWeightConfig.break,
    });
    if (!choice) return false;
    args = {
      offerId: choice.offerId,
      action: choice.action,
    };
    if (choice.action === 'vassal') {
      args.taxMoneyRate = choice.taxMoneyRate;
      args.taxFoodRate = choice.taxFoodRate;
    }
    if (choice.action === 'raid') args.npcActions = choice.npcActions || [];
  } else {
    const garrisonMin = defaultBotThresholds().garrisonMin;
    args = seizeChoiceArgs(offer, garrisonMin);
  }
  const issued = issueBotCommand(player.uid, 'vassal-choice', args);
  logSeize(player, args, issued, choice);
  return !commandRejected(issued);
}
```

`refreshBotFactsOnly` 和 `stepBotMind` 里已有的 `issueSeizeIfNeeded(player)` 调用不用改签名。

- [ ] **Step 4: Run test to verify it passes**

Run from `server\`:

```powershell
node --test botCommand.test.js
```

Expected: PASS。原有无主城 `seize` 测试仍通过。

---

### Task 5: 后台共用页增加主城破城配置

**Files:**
- Modify: `client/admin/admin.js`
- Modify: `client/admin/index.html`
- Test: `client/js/botAdminTabsUi.test.js`

**Interfaces:**
- Consumes: `botAdmin.weights.break`、现有保存 `weights: botEnsureWeights()`
- Produces: 共用页渲染阈值、十个权重、缺钱线、城数上限；缺省与 `defaultBotBreakConfig()` 相同

- [ ] **Step 1: Write the failing test**

在 `client/js/botAdminTabsUi.test.js` 末尾追加：

```javascript
test('共用页带主城破城阈值和因素权重', () => {
  assert.match(adminJs, /主城破城/);
  assert.match(adminJs, /BOT_BREAK_FIELDS/);
  assert.match(adminJs, /threshold/);
  assert.match(adminJs, /moneyLine/);
  assert.match(adminJs, /cityCap/);
  assert.match(adminHtml, /名单、共用、动作对照分开配置/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run from repo root:

```powershell
node --test client/js/botAdminTabsUi.test.js
```

Expected: FAIL，找不到 `主城破城` 或 `BOT_BREAK_FIELDS`。

- [ ] **Step 3: Write minimal implementation**

`botDefaultWeights()` 增加：

```javascript
    break: {
      threshold: 0, food: 40, money: 20, attack: 35, revenge: 25, raidRate: 15,
      ally: 40, caution: 20, cities: 25, hegemony: 20, oldTie: 15,
      moneyLine: 200, cityCap: 4,
    },
```

在 `BOT_PLAN_FIELDS` 之后增加：

```javascript
const BOT_BREAK_FIELDS = [
  { key: 'threshold', label: '阈值', min: 0, max: 100, fallback: 0 },
  { key: 'food', label: '缺粮', min: 0, max: 100, fallback: 40 },
  { key: 'money', label: '缺钱', min: 0, max: 100, fallback: 20 },
  { key: 'attack', label: '进取', min: 0, max: 100, fallback: 35 },
  { key: 'revenge', label: '记仇', min: 0, max: 100, fallback: 25 },
  { key: 'raidRate', label: '劫掠比例', min: 0, max: 100, fallback: 15 },
  { key: 'ally', label: '结交', min: 0, max: 100, fallback: 40 },
  { key: 'caution', label: '谨慎', min: 0, max: 100, fallback: 20 },
  { key: 'cities', label: '对方城多', min: 0, max: 100, fallback: 25 },
  { key: 'hegemony', label: '争霸', min: 0, max: 100, fallback: 20 },
  { key: 'oldTie', label: '旧交', min: 0, max: 100, fallback: 15 },
  { key: 'moneyLine', label: '缺钱线', min: 0, max: 99999, fallback: 200 },
  { key: 'cityCap', label: '对方城数计入上限', min: 1, max: 12, fallback: 4 },
];
```

`botEnsureWeights()` 在 plan 字段补齐之后增加：

```javascript
  if (!botAdmin.weights.break || typeof botAdmin.weights.break !== 'object') {
    botAdmin.weights.break = { ...botDefaultWeights().break };
  }
  for (const field of BOT_BREAK_FIELDS) {
    if (!Number.isFinite(Number(botAdmin.weights.break[field.key]))) {
      botAdmin.weights.break[field.key] = field.fallback;
    } else {
      botAdmin.weights.break[field.key] = Math.round(Number(botAdmin.weights.break[field.key]));
    }
  }
```

`renderBotDailyPanel()` 在 `panel.append(renderBotStyleDefaults(weights));` 之前插入主城破城区块：标题「主城破城」，每个 `BOT_BREAK_FIELDS` 一个数字输入，改动时写回 `weights.break[field.key]` 并 `botMarkDirty()`。

`client/admin/index.html` 机器人页说明补一句：共用页同时改主城破城的阈值和因素权重。

- [ ] **Step 4: Run test to verify it passes**

Run from repo root:

```powershell
node --test client/js/botAdminTabsUi.test.js
```

Expected: PASS。

- [ ] **Step 5: Check the admin page in the browser**

打开 `http://127.0.0.1:3000/admin/`，进入「机器人」→「共用」。确认能看到「主城破城」、阈值和缺钱线。不要点「恢复默认」，也不要保存，除非只为确认字段存在。已保存的「默认方案test」不要动。

---

### Task 6: 回归

**Files:**
- Test: `server/botThink.test.js`、`server/botSeat.test.js`、`server/botActions.test.js`、`server/botCommand.test.js`、`server/botFacts.test.js`、`server/botConfig.test.js`

**Interfaces:**
- Consumes: 前五步的配置、事实、公式、派发和后台
- Produces: 回归全绿；主城不再发 `seize`

- [ ] **Step 1: Run the related tests one file at a time**

从 `server\`：

```powershell
node --test botConfig.test.js
node --test botActions.test.js
node --test botFacts.test.js
node --test botCommand.test.js
node --test botThink.test.js
node --test botSeat.test.js
```

从仓库根目录：

```powershell
node --test client/js/botAdminTabsUi.test.js
```

Expected: 全部 PASS。

- [ ] **Step 2: Confirm the live failure mode is gone after local restart if the user asks**

这次不主动重启本地服务。若用户要求重启，再核對决策日志里主城城破不再反复出现「这是对方主城，请选择收为附庸或劫掠」。
