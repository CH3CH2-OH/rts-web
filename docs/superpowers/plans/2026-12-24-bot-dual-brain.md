# 机器人双大脑 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 机器人入座时按后台名单选定方案树或权重决策，两套大脑共用事实、查询、动作参数和派发，第一期都能保命、屯田、招兵、扩张、攻坚，城破后由共用层占领并留守。

**Architecture:** `server/botRoster.js` 归一名单。`server/botActions.js` 根据事实和查询算出招兵数量、屯田目标、扩张来源和留守分配。`server/botScheme.js` 继续跑方案树，`server/botWeights.js` 新增 `runBotWeights`。`server/features/bots.js` 入座抄名单，收集规则和城破待决，按 `botBrain` 分流，先留守再思考，再按每日上限派发。后台 `/bots` 同时读写方案、权重和名单。

**Tech Stack:** Node.js ES modules、`node:test`、现有 SQLite `game_rules.bot_config`、现有 WebSocket 指令、`client/admin` 机器人页。

## Global Constraints

- 规格是 `docs/superpowers/specs/2026-12-24-bot-dual-brain-design.md`。
- 身体共用，大脑可换。方案树走 `runBotScheme`，权重决策走 `runBotWeights`。
- 思考入口是事实、地图、自己的 id、心智。出口是更新后的心智和本拍指令列表。指令保持 `command`、`args`、`branch`、`while`。
- 思考函数不碰 ws 和房间 `state`。派发只走 `issueBotCommand`。
- 后台名单最多 12 条。每条有名字、大脑 `scheme` 或 `weights`。方案树再选方案。
- 房间规则保留开关和人数。原来的 `schemeId` 改为回退方案。
- 开局按空位顺序取名单。入座抄名字、大脑和对应快照，整局不换脑。
- 旧数据没有名单时，补位全部按方案树加该房 `schemeId`。
- 每一拍顺序：收集事实、更新地图、计算查询、先处理城破留守、再按大脑思考、再按每日上限派发。
- 第一期动作：保命、屯田、招兵、扩张、攻坚、留守。结盟、计谋、运输、任官、克制选兵、多种权重档、难度开关、大模型、决策日志和离线回放都不做。
- 模块之间不互相 import。纯计算放 `server/bot*.js`。`server/index.js` 不新增玩法函数。`/api/admin` 仍只由后台模块认领。
- 测试在 PowerShell 里一条一条跑，不把多个文件交给同一次 `node --test`。工作目录是 `server\`。

## File Structure

- Create: `server/botRoster.js` — 名单归一、按空位顺序取出入座条目。
- Create: `server/botRoster.test.js` — 名单长度、非法大脑、旧数据空名单。
- Create: `server/botActions.js` — 招兵数量、屯田、扩张/攻坚来源、保命召回、城破留守参数。
- Create: `server/botActions.test.js` — 动态数量、留守下限、打不过不出兵。
- Create: `server/botWeights.js` — `runBotWeights`。
- Create: `server/botWeights.test.js` — 同一事实下保命、招兵、扩张。
- Modify: `server/botConfig.js` — 保持现有校验；缺省配置继续由这里给出。
- Modify: `server/botScheme.js` — 扩充 `botQueries` 和 `botFactChoices`；默认树改用查询参数。
- Modify: `server/botScheme.test.js` — 默认树断言改为动态数量，并补扩张场景。
- Modify: `server/features/bots.js` — 存取权重和名单、按名单入座、事实补规则和城破、按大脑分流、先留守、每日上限。
- Modify: `server/botSeat.test.js` — 不同大脑和名字、旧 `schemeId` 回退。
- Modify: `server/botFacts.test.js` — 规则和城破待决进入事实。
- Modify: `server/features/admin.js` — `/bots` 读写权重和名单。
- Modify: `client/admin/index.html`、`client/admin/admin.js` — 名单和权重编辑；房间规则文案改为回退方案。
- Modify: `server/db/index.js` — 注释改为方案、权重和名单；存取函数名保持 `loadBotConfig` / `saveBotConfig`。

---

### Task 1: 名单归一

**Files:**
- Create: `server/botRoster.js`
- Test: `server/botRoster.test.js`

**Interfaces:**
- Consumes: 无
- Produces:
  - `normalizeBotRoster(raw) -> { ok: true, roster } | { ok: false, error, roster }`
  - `rosterEntryForIndex(roster, index, fallback) -> { name, brain, schemeId }`
  - `fallback` 形如 `{ schemeId }`
  - 合法条目形如 `{ name, brain: 'scheme' | 'weights', schemeId }`

- [ ] **Step 1: Write the failing test**

```javascript
import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeBotRoster, rosterEntryForIndex } from './botRoster.js';

test('an empty or missing roster stays empty', () => {
  assert.deepEqual(normalizeBotRoster(null).roster, []);
  assert.deepEqual(normalizeBotRoster({}).roster, []);
  assert.equal(normalizeBotRoster([]).ok, true);
});

test('roster keeps at most twelve named brains', () => {
  const raw = Array.from({ length: 13 }, (_, i) => ({
    name: `甲${i + 1}`,
    brain: i === 1 ? 'weights' : 'scheme',
    schemeId: 'hold',
  }));
  const parsed = normalizeBotRoster(raw);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.roster.length, 12);
  assert.equal(parsed.roster[1].brain, 'weights');
  assert.equal(parsed.roster[1].schemeId, '');
  assert.equal(parsed.roster[0].schemeId, 'hold');
});

test('a bad brain falls back when seating by index', () => {
  const parsed = normalizeBotRoster([{ name: '关羽', brain: 'llm', schemeId: 'rush' }]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.roster[0].brain, '');
  const seated = rosterEntryForIndex(parsed.roster, 0, { schemeId: 'default' });
  assert.deepEqual(seated, { name: '关羽', brain: 'scheme', schemeId: 'default' });
  const missing = rosterEntryForIndex(parsed.roster, 3, { schemeId: 'hold' });
  assert.deepEqual(missing, { name: '机器人4', brain: 'scheme', schemeId: 'hold' });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test botRoster.test.js`  
Expected: FAIL with cannot find module `./botRoster.js`

- [ ] **Step 3: Write minimal implementation**

```javascript
const SCHEME_ID = /^[A-Za-z0-9_-]{1,32}$/;

function cleanName(value) {
  return String(value || '').trim().slice(0, 12);
}

function cleanSchemeId(value) {
  const id = String(value || '').trim();
  return SCHEME_ID.test(id) ? id : '';
}

export function normalizeBotRoster(raw) {
  const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.roster) ? raw.roster : []);
  const roster = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const brain = item.brain === 'scheme' || item.brain === 'weights' ? item.brain : '';
    roster.push({
      name: cleanName(item.name),
      brain,
      schemeId: brain === 'scheme' ? cleanSchemeId(item.schemeId) : '',
    });
    if (roster.length >= 12) break;
  }
  return { ok: true, roster };
}

export function rosterEntryForIndex(roster, index, fallback) {
  const row = Array.isArray(roster) ? roster[index] : null;
  const schemeId = cleanSchemeId(fallback && fallback.schemeId) || 'default';
  const name = (row && row.name) || `机器人${index + 1}`;
  if (!row || (row.brain !== 'scheme' && row.brain !== 'weights')) {
    return { name, brain: 'scheme', schemeId };
  }
  if (row.brain === 'weights') return { name, brain: 'weights', schemeId: '' };
  return { name, brain: 'scheme', schemeId: row.schemeId || schemeId };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test botRoster.test.js`  
Expected: PASS，3 tests

- [ ] **Step 5: Commit**

```bash
git add server/botRoster.js server/botRoster.test.js
git commit -m "feat: normalize per-bot brain roster"
```

---

### Task 2: 存取方案、权重和名单

**Files:**
- Modify: `server/features/bots.js`
- Modify: `server/features/admin.js:467-474`、`2086-2106`
- Modify: `server/db/index.js:1098-1114`
- Test: `server/botConfig.test.js`

**Interfaces:**
- Consumes: `normalizeBotRoster`、`defaultBotConfig`、`normalizeBotConfig`、`normalizeBotSchemeStore`
- Produces:
  - `api.botSchemes` 仍是方案数组
  - `api.botWeights` 是归一后的权重对象
  - `api.botRoster` 是归一后的名单数组
  - `GET /bots` 返回 `{ schemes, commands, facts, weights, roster }`
  - `PUT /bots` 接受 `{ schemes, weights, roster }`；缺 `weights` 或 `roster` 时保留原值
  - `POST /bots/reset` 恢复默认方案、默认权重、空名单

- [ ] **Step 1: Write the failing test**

在 `server/botConfig.test.js` 末尾追加：

```javascript
test('admin bot payload shape keeps weights and roster beside schemes', async () => {
  const { defaultBotConfig, normalizeBotConfig } = await import('./botConfig.js');
  const { normalizeBotRoster } = await import('./botRoster.js');
  const weights = normalizeBotConfig({ weights: defaultBotConfig() });
  const roster = normalizeBotRoster([{ name: '张角', brain: 'weights' }]);
  assert.equal(weights.ok, true);
  assert.equal(weights.config.daily.maxActions, 3);
  assert.equal(roster.roster[0].brain, 'weights');
});
```

这一步先锁住归一函数能一起工作。真正的 `/bots` 读写在实现里改 `admin.js`，并用现有后台手工保存验证；本任务的自动测试以归一结果为准。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test botConfig.test.js`  
Expected: 若 `botRoster.js` 已在 Task 1 完成，这一条会 PASS。若执行顺序被打乱，FAIL with cannot find module `./botRoster.js`。

- [ ] **Step 3: Write minimal implementation**

`server/features/bots.js` 启动时同时读出三份：

```javascript
import { defaultBotConfig, normalizeBotConfig } from '../botConfig.js';
import { normalizeBotRoster } from '../botRoster.js';

const stored = dbLoadBotConfig() || {};
const storedSchemes = normalizeBotSchemeStore(stored);
let botSchemes = storedSchemes.schemes;
let botWeights = (() => {
  const parsed = normalizeBotConfig(stored.weights);
  return parsed.ok ? parsed.config : defaultBotConfig();
})();
let botRoster = normalizeBotRoster(stored.roster).roster;

function persistBots() {
  dbSaveBotConfig({ schemes: botSchemes, weights: botWeights, roster: botRoster });
}

publishBinding('botSchemes', () => botSchemes, (value) => {
  const parsed = normalizeBotSchemeStore({ schemes: value });
  botSchemes = parsed.schemes;
  persistBots();
});
publishBinding('botWeights', () => botWeights, (value) => {
  const parsed = normalizeBotConfig(value);
  botWeights = parsed.ok ? parsed.config : defaultBotConfig();
  persistBots();
});
publishBinding('botRoster', () => botRoster, (value) => {
  botRoster = normalizeBotRoster(value).roster;
  persistBots();
});
```

`admin.js` 的 `botAdminPayload` 增加 `weights` 和 `roster`。`PUT /bots` 在保存方案后：

```javascript
if (body.weights !== undefined) {
  const parsedWeights = normalizeBotConfig(body.weights);
  if (!parsedWeights.ok) return sendJson(res, 400, { error: parsedWeights.error });
  api.botWeights = parsedWeights.config;
}
if (body.roster !== undefined) api.botRoster = body.roster;
dbSaveBotConfig({ schemes: api.botSchemes, weights: api.botWeights, roster: api.botRoster });
```

`POST /bots/reset` 同时把权重恢复 `defaultBotConfig()`，名单恢复 `[]`。

`loadBotConfig` 注释改为：机器人方案、权重和名单。没有保存过时返回 null。

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test botConfig.test.js`  
Expected: PASS  

Run: `node --test botRoster.test.js`  
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/features/bots.js server/features/admin.js server/db/index.js server/botConfig.test.js
git commit -m "feat: persist bot weights and roster with schemes"
```

---

### Task 3: 按名单入座

**Files:**
- Modify: `server/features/bots.js:96-174`
- Modify: `server/botSeat.test.js`

**Interfaces:**
- Consumes: `rosterEntryForIndex(api.botRoster, index, { schemeId })`、`schemeSnapshot`、`api.botWeights`
- Produces: 入座玩家带 `name`、`botBrain`、`botScheme` 或 `botWeightConfig`、`botMind`

- [ ] **Step 1: Write the failing test**

在 `server/botSeat.test.js` 追加：

```javascript
test('each seated bot copies its roster name and brain', () => {
  const room = { id: 'bot-roster-seat', origin: '', closedSeats: [], state: createRoomState() };
  rooms.set(room.id, room);
  const previousCfg = api.cfg;
  const previousSchemes = api.botSchemes;
  const previousRoster = api.botRoster;
  const previousWeights = api.botWeights;
  const previousCatalog = api.lordCatalog;
  const previousBadge = api.factionBadgeForColor;
  api.botSchemes = [
    { id: 'default', name: '默认方案', root: { id: 'root', type: 'parallel', title: '并行', children: [] } },
    { id: 'hold', name: '固守', root: { id: 'root', type: 'action', title: '待命', command: null, args: {} } },
  ];
  api.botRoster = [
    { name: '张角', brain: 'scheme', schemeId: 'hold' },
    { name: '陈平', brain: 'weights', schemeId: '' },
  ];
  api.botWeights = { daily: { maxActions: 3 } };
  api.cfg = () => ({ capacity: 4, bots: { fillEmpty: true, count: 2, schemeId: 'default' } });
  api.lordCatalog = [{ id: 7, name: '测试主公' }];
  api.factionBadgeForColor = () => ({ glyph: '', color: '', key: '' });
  try {
    inRoom(room, () => {
      room.state.players.set(1, { uid: 1, role: 'player', seat: 1, name: '玩家' });
      api.seatMatchBots();
      const bots = [...room.state.players.values()].filter(isBot).sort((a, b) => a.seat - b.seat);
      assert.equal(bots[0].name, '张角');
      assert.equal(bots[0].botBrain, 'scheme');
      assert.equal(bots[0].botScheme.id, 'hold');
      assert.equal(bots[1].name, '陈平');
      assert.equal(bots[1].botBrain, 'weights');
      assert.equal(bots[1].botWeightConfig.daily.maxActions, 3);
    });
  } finally {
    rooms.delete(room.id);
    api.botSchemes = previousSchemes;
    api.botRoster = previousRoster;
    api.botWeights = previousWeights;
    if (previousCfg === undefined) delete api.cfg;
    else api.cfg = previousCfg;
    if (previousCatalog === undefined) delete api.lordCatalog;
    else api.lordCatalog = previousCatalog;
    if (previousBadge === undefined) delete api.factionBadgeForColor;
    else api.factionBadgeForColor = previousBadge;
  }
});

test('an empty roster still seats scheme bots from the room scheme', () => {
  const room = { id: 'bot-roster-fallback', origin: '', closedSeats: [], state: createRoomState() };
  rooms.set(room.id, room);
  const previousCfg = api.cfg;
  const previousRoster = api.botRoster;
  const previousCatalog = api.lordCatalog;
  const previousBadge = api.factionBadgeForColor;
  api.botRoster = [];
  api.cfg = () => ({ capacity: 4, bots: { fillEmpty: true, count: 1, schemeId: 'default' } });
  api.lordCatalog = [{ id: 7, name: '测试主公' }];
  api.factionBadgeForColor = () => ({ glyph: '', color: '', key: '' });
  try {
    inRoom(room, () => {
      room.state.players.set(1, { uid: 1, role: 'player', seat: 1, name: '玩家' });
      api.seatMatchBots();
      const bot = [...room.state.players.values()].find(isBot);
      assert.equal(bot.name, '机器人1');
      assert.equal(bot.botBrain, 'scheme');
      assert.equal(bot.botScheme.id, 'default');
    });
  } finally {
    rooms.delete(room.id);
    api.botRoster = previousRoster;
    if (previousCfg === undefined) delete api.cfg;
    else api.cfg = previousCfg;
    if (previousCatalog === undefined) delete api.lordCatalog;
    else api.lordCatalog = previousCatalog;
    if (previousBadge === undefined) delete api.factionBadgeForColor;
    else api.factionBadgeForColor = previousBadge;
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test botSeat.test.js`  
Expected: FAIL，`bot.botBrain` 为 `undefined`，名字仍是 `机器人1`

- [ ] **Step 3: Write minimal implementation**

`seatMatchBots` 里按补位顺序取名单：

```javascript
import { rosterEntryForIndex } from '../botRoster.js';
import { defaultBotConfig, normalizeBotConfig } from '../botConfig.js';

function weightSnapshot() {
  const parsed = normalizeBotConfig(api.botWeights || defaultBotConfig());
  return JSON.parse(JSON.stringify(parsed.ok ? parsed.config : defaultBotConfig()));
}

// 在 for (const seat of seats) 内，用 seats.indexOf(seat) 作为名单下标
const entry = rosterEntryForIndex(api.botRoster, seats.indexOf(seat), { schemeId: rule.schemeId });
const player = {
  // ...现有字段
  name: entry.name,
  botBrain: entry.brain,
  botScheme: entry.brain === 'scheme' ? schemeSnapshot(entry.schemeId) : schemeSnapshot(rule.schemeId),
  botWeightConfig: entry.brain === 'weights' ? weightSnapshot() : null,
  botMind: entry.brain === 'weights'
    ? { day: 0, actions: 0, goal: '', rejected: {} }
    : { branches: {}, rejected: {} },
};
```

日志改成打印名字和大脑。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test botSeat.test.js`  
Expected: PASS，原有 4 条加新 2 条

- [ ] **Step 5: Commit**

```bash
git add server/features/bots.js server/botSeat.test.js
git commit -m "feat: seat each bot from the admin roster"
```

---

### Task 4: 事实补上房间规则和城破待决

**Files:**
- Modify: `server/features/bots.js:255-271`、`388-412`
- Modify: `server/botFacts.test.js`

**Interfaces:**
- Consumes: `api.cfg()`、`state.vassalOffers`、`api.seizeGarrisonRows`
- Produces: `facts.rules`、`facts.seizeOffers`

`facts.rules` 至少包含：

```javascript
{
  troopFoodPerDay,
  recruitPrice,
  recruitPayKind,
  buildingLimit,
  maxConcurrentBuilds,
  buildings: [{ id, costMoney, costFood, costTroops, enabled }],
}
```

`facts.seizeOffers` 只含本机器人作为攻方、尚未 resolved 的条目：

```javascript
{
  offerId, cityId, expiresAt, canVassal, neutral,
  marches: [{ marchId, troops }],
}
```

- [ ] **Step 1: Write the failing test**

在 `server/botFacts.test.js` 追加：

```javascript
test('fact collection adds room rules and this bot seize offers', () => {
  const room = { id: 'bot-facts-rules', origin: '', state: createRoomState() };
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
  };
  api.cfg = () => ({
    victoryMode: 'honor',
    troopFoodPerDay: 80,
    recruitPrice: 200,
    recruitPayKind: 'money',
    buildingLimit: 8,
    maxConcurrentBuilds: 3,
    buildings: [{ id: 'field', costMoney: 200, costFood: 0, costTroops: 1, enabled: true }],
  });
  api.marchStatePayload = () => ({ marches: [], battles: [], bridges: [], fortresses: [], estates: [], serverNow: 1 });
  api.visibleResourceFacts = () => ({ players: [], self: null, day: 2 });
  api.visibleAmbushRows = () => [];
  api.relationsPayload = () => [];
  api.vassalCostsFor = () => null;
  api.relationProfile = (uid) => ({ id: `U${uid}`, name: `玩家${uid}` });
  api.seizeGarrisonRows = (offer) => [{ marchId: 'M1', troops: 12 }];
  try {
    inRoom(room, () => {
      room.state.players.set(-2, { uid: -2, id: 'B2', role: 'player', bot: true });
      room.state.vassalOffers.set('V-1', {
        id: 'V-1', attackerUid: -2, cityId: 'c9', expiresAt: Date.now() + 30_000,
        canVassal: false, neutral: true, resolved: false,
      });
      room.state.vassalOffers.set('V-2', {
        id: 'V-2', attackerUid: 8, cityId: 'c8', expiresAt: Date.now() + 30_000,
        canVassal: false, neutral: true, resolved: false,
      });
      const facts = collectBotFacts(-2);
      assert.equal(facts.rules.troopFoodPerDay, 80);
      assert.equal(facts.rules.recruitPrice, 200);
      assert.equal(facts.rules.buildings[0].id, 'field');
      assert.deepEqual(facts.seizeOffers.map((row) => row.offerId), ['V-1']);
      assert.equal(facts.seizeOffers[0].marches[0].troops, 12);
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

Run: `node --test botFacts.test.js`  
Expected: FAIL，`facts.rules` 为 `undefined`

- [ ] **Step 3: Write minimal implementation**

```javascript
function ruleFacts() {
  const conf = typeof api.cfg === 'function' ? api.cfg() || {} : {};
  const buildings = Array.isArray(conf.buildings) ? conf.buildings : [];
  return {
    troopFoodPerDay: Math.max(0, Math.floor(Number(conf.troopFoodPerDay) || 0)),
    recruitPrice: Math.max(1, Math.floor(Number(conf.recruitPrice) || 1)),
    recruitPayKind: conf.recruitPayKind || 'money',
    buildingLimit: Math.max(0, Math.floor(Number(conf.buildingLimit) || 0)),
    maxConcurrentBuilds: Math.max(0, Math.floor(Number(conf.maxConcurrentBuilds) || 0)),
    buildings: buildings.map((row) => ({
      id: row && row.id ? String(row.id) : '',
      costMoney: Math.max(0, Math.floor(Number(row && row.costMoney) || 0)),
      costFood: Math.max(0, Math.floor(Number(row && row.costFood) || 0)),
      costTroops: Math.max(0, Math.floor(Number(row && row.costTroops) || 0)),
      enabled: row && row.enabled !== false,
    })).filter((row) => row.id),
  };
}

function seizeOfferFacts(uid) {
  const id = Number(uid);
  const now = Date.now();
  const rows = [];
  if (!state.vassalOffers) return rows;
  for (const offer of state.vassalOffers.values()) {
    if (!offer || offer.resolved || Number(offer.attackerUid) !== id) continue;
    if (Number(offer.expiresAt) && now > Number(offer.expiresAt)) continue;
    const marches = typeof api.seizeGarrisonRows === 'function' ? api.seizeGarrisonRows(offer) : [];
    rows.push({
      offerId: offer.id,
      cityId: offer.cityId || '',
      expiresAt: Number(offer.expiresAt) || 0,
      canVassal: offer.canVassal !== false,
      neutral: offer.neutral === true,
      marches: marches.map((row) => ({ marchId: row.marchId, troops: row.troops })),
    });
  }
  return rows;
}
```

`collectBotFacts` 增加 `rules: ruleFacts()` 和 `seizeOffers: seizeOfferFacts(uid)`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test botFacts.test.js`  
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/features/bots.js server/botFacts.test.js
git commit -m "feat: expose bot rule facts and pending seize offers"
```

---

### Task 5: 扩充共用查询

**Files:**
- Modify: `server/botScheme.js:133-169`、`331-351`
- Test: `server/botScheme.test.js`

**Interfaces:**
- Consumes: `facts.rules`、`facts.resources`、`facts.seizeOffers`、`map.cities`
- Produces: `botQueries` 在保留旧字段的同时增加：
  - `money`、`food`、`honor`
  - `foodDays`：兵为 0 时有粮记 99、无粮记 0；粮耗为 0 时记 99；否则为 `food / (troops * troopFoodPerDay)`
  - `units: { infantry, archer, cavalry }`
  - `cities`: 自有城 `{ id, isMain, x, y, infantry, archer, cavalry, troops, buildingCount }`
  - `marchableTroops`：各城步兵减去 `garrisonMin` 后的合计，缺省 `garrisonMin` 为 10
  - `neighbors`: 可打邻城 `{ id, x, y, level, ownerId, attackable, troops, hops, neutral }`
  - `expandTarget`、`expandSources`、`victoryTarget`、`victorySources`
  - `recruitQty`、`buildCityId`、`buildId`
  - `freeSlots`、`pendingBuilds`
  - `seizeOffer`: 第一条待决城破

粮耗读取 `facts.rules.troopFoodPerDay`。缺省当 1，保证旧测试在没带 rules 时仍能算出原来的数量级。

- [ ] **Step 1: Write the failing test**

```javascript
test('queries use room food upkeep and list attackable neighbors', () => {
  const query = botQueries({
    rules: { troopFoodPerDay: 2, recruitPrice: 10, recruitPayKind: 'money', buildingLimit: 8, maxConcurrentBuilds: 3, buildings: [] },
    resources: {
      self: {
        id: 'B1',
        factionRootId: 'B1',
        resources: { money: 100, food: 80, troops: 20, honor: 3 },
        cities: [{
          id: 'c0', isMain: true, x: 1, y: 1, buildingCount: 1,
          resources: { money: 100, food: 80, troops: 20, infantry: 20, archer: 0, cavalry: 0 },
        }],
      },
      players: [],
      neutralCities: [{ cityId: 'c2', troops: 6, infantry: 6, archer: 0, cavalry: 0 }],
    },
    seizeOffers: [],
  }, {
    cities: [
      { id: 'c0', x: 1, y: 1, level: 1, factionRootId: 'B1', ownerId: 'B1', attackable: false, neighborIds: ['c2'] },
      { id: 'c2', x: 2, y: 1, level: 1, factionRootId: '', ownerId: '', attackable: true, neighborIds: ['c0'] },
    ],
  }, 'B1');
  assert.equal(query.foodDays, 2);
  assert.equal(query.money, 100);
  assert.equal(query.neighbors[0].id, 'c2');
  assert.equal(query.neighbors[0].troops, 6);
  assert.equal(query.neighbors[0].neutral, true);
});
```

把 `botQueries` 加进 `botScheme.test.js` 的 import。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test botScheme.test.js`  
Expected: FAIL，`query.foodDays` 仍是 `80/20 = 4`，且没有 `neighbors`

- [ ] **Step 3: Write minimal implementation**

在 `botQueries` 里：

```javascript
const rules = facts && facts.rules ? facts.rules : {};
const upkeep = Math.max(0, Math.floor(Number(rules.troopFoodPerDay)));
const foodDays = troops <= 0 ? (food > 0 ? 99 : 0)
  : (upkeep <= 0 ? 99 : food / (troops * upkeep));
```

自有城从 `self.cities` 读 `resources.infantry` 等。邻城：己方城的 `neighborIds` 里 `attackable` 为真的城。中立守军从 `facts.resources.neutralCities` 按 `cityId` 查找；玩家城守军若事实里没有分城数字，先记 `troops: 0`，本任务只保证中立城数字正确。`hops` 先写 1，因为邻城就是接壤。

`botFactChoices` 补上 `query.foodDays` 以外的新路径：`query.money`、`query.recruitQty`、`query.expandTarget.id`、`query.buildId`。

`expandTarget` 等动作字段在 Task 6 由 `botActions` 填进查询；本任务先把原料字段算全，动作字段可以先给 `null` / `0`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test botScheme.test.js`  
Expected: 新测试 PASS。旧测试若仍用无 rules 的 world()，`foodDays` 在粮耗缺省为 1 时应保持原值。

- [ ] **Step 5: Commit**

```bash
git add server/botScheme.js server/botScheme.test.js
git commit -m "feat: expand shared bot queries for upkeep and neighbors"
```

---

### Task 6: 共用动作参数

**Files:**
- Create: `server/botActions.js`
- Create: `server/botActions.test.js`
- Modify: `server/botScheme.js` — `botQueries` 末尾调用 `fillBotActionQueries`

**Interfaces:**
- Consumes: Task 5 的查询原料、`facts.rules`、默认门槛 `{ surviveFoodDays: 1, recruitFoodDaysAfter: 2, expandMinTroops: 30, garrisonMin: 10, expandFoodDaysAfter: 2 }`
- Produces:
  - `defaultBotThresholds() -> thresholds`
  - `fillBotActionQueries(query, facts, thresholds) -> query`
  - 写入 `query.recruitQty`、`query.buildCityId`、`query.buildId`、`query.expandTarget`、`query.expandSources`、`query.victoryTarget`、`query.victorySources`、`query.surviveReady`、`query.stockpileReady`、`query.recruitReady`、`query.expandReady`、`query.victoryReady`
  - `seizeChoiceArgs(offer, garrisonMin) -> { offerId, action: 'seize', garrisons }`
  - `surviveIssues(facts, query) -> issues[]`

- [ ] **Step 1: Write the failing test**

```javascript
import assert from 'node:assert/strict';
import test from 'node:test';
import { fillBotActionQueries, seizeChoiceArgs, defaultBotThresholds } from './botActions.js';

test('recruit qty follows money and food leftover', () => {
  const query = fillBotActionQueries({
    money: 100,
    food: 80,
    marchTroops: 10,
    foodDays: 8,
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, infantry: 10, troops: 10, buildingCount: 0 }],
    neighbors: [],
  }, {
    rules: { recruitPrice: 10, recruitPayKind: 'money', troopFoodPerDay: 1, buildingLimit: 8, maxConcurrentBuilds: 3, buildings: [] },
  }, defaultBotThresholds());
  assert.equal(query.recruitQty, 10);
  assert.equal(query.recruitReady, true);
});

test('expand keeps garrison and skips a stronger neighbor', () => {
  const weak = fillBotActionQueries({
    foodDays: 8,
    marchTroops: 40,
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, x: 1, y: 1, infantry: 40, troops: 40, buildingCount: 0 }],
    neighbors: [{ id: 'c2', x: 2, y: 1, level: 1, troops: 6, attackable: true, neutral: true, hops: 1 }],
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds());
  assert.equal(weak.expandReady, true);
  assert.equal(weak.expandTarget.id, 'c2');
  assert.equal(weak.expandSources[0].troops, 30);
  assert.equal(weak.expandSources[0].cityId, 'c0');

  const strong = fillBotActionQueries({
    foodDays: 8,
    marchTroops: 20,
    mainCity: { id: 'c0' },
    cities: [{ id: 'c0', isMain: true, x: 1, y: 1, infantry: 20, troops: 20, buildingCount: 0 }],
    neighbors: [{ id: 'c2', x: 2, y: 1, level: 1, troops: 15, attackable: true, neutral: true, hops: 1 }],
  }, { rules: { troopFoodPerDay: 1 } }, defaultBotThresholds());
  assert.equal(strong.expandReady, false);
});

test('seize leaves the garrison minimum on the first march', () => {
  const args = seizeChoiceArgs({
    offerId: 'V-1',
    marches: [{ marchId: 'M1', troops: 18 }, { marchId: 'M2', troops: 4 }],
  }, 10);
  assert.equal(args.action, 'seize');
  assert.deepEqual(args.garrisons, [{ marchId: 'M1', troops: 10 }, { marchId: 'M2', troops: 0 }]);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test botActions.test.js`  
Expected: FAIL with cannot find module `./botActions.js`

- [ ] **Step 3: Write minimal implementation**

```javascript
export function defaultBotThresholds() {
  return {
    surviveFoodDays: 1,
    recruitFoodDaysAfter: 2,
    expandMinTroops: 30,
    garrisonMin: 10,
    expandFoodDaysAfter: 2,
  };
}

function buildingCost(rules, id) {
  const row = (rules.buildings || []).find((item) => item && item.id === id && item.enabled !== false);
  return row || null;
}

export function fillBotActionQueries(query, facts, thresholds) {
  const rules = (facts && facts.rules) || {};
  const t = { ...defaultBotThresholds(), ...(thresholds || {}) };
  const next = { ...query };
  const price = Math.max(1, Math.floor(Number(rules.recruitPrice) || 1));
  const pay = rules.recruitPayKind === 'food' ? Number(query.food) || 0 : Number(query.money) || 0;
  const afford = Math.floor(pay / price);
  const upkeep = Math.max(0, Math.floor(Number(rules.troopFoodPerDay) || 0)) || 1;
  const food = Number(query.food) || 0;
  const troops = Number(query.marchTroops) || 0;
  let recruitQty = 0;
  for (let n = afford; n >= 1; n -= 1) {
    const days = (troops + n) > 0 ? food / ((troops + n) * upkeep) : 99;
    if (days >= t.recruitFoodDaysAfter) {
      recruitQty = n;
      break;
    }
  }
  next.recruitQty = recruitQty;
  next.surviveReady = Number(query.foodDays) < t.surviveFoodDays;
  next.recruitReady = !next.surviveReady && recruitQty >= 1 && !!query.mainCity;

  const field = buildingCost(rules, 'field');
  const market = buildingCost(rules, 'market');
  const city = (query.cities || []).find((row) => row && row.isMain) || (query.cities || [])[0] || null;
  const pending = Number(query.pendingBuilds) || 0;
  const limit = Math.max(0, Math.floor(Number(rules.buildingLimit) || 0));
  const slots = city && limit > 0 ? Math.max(0, limit - (Number(city.buildingCount) || 0)) : 0;
  next.freeSlots = slots;
  const wantField = field && (Number(query.foodDays) <= Number(query.money) || !market);
  const pick = wantField ? field : market;
  const canPay = pick && city
    && (Number(city.money) || Number(query.money) || 0) >= pick.costMoney
    && (Number(city.food) || Number(query.food) || 0) >= pick.costFood;
  next.stockpileReady = !next.surviveReady && slots > 0 && pending < (Number(rules.maxConcurrentBuilds) || 0) && !!canPay;
  next.buildCityId = next.stockpileReady ? city.id : '';
  next.buildId = next.stockpileReady ? pick.id : '';

  const neighbors = (query.neighbors || []).filter((row) => row && row.attackable && row.neutral && row.level === 1);
  neighbors.sort((a, b) => (a.hops - b.hops) || (a.troops - b.troops) || String(a.id).localeCompare(String(b.id)));
  const target = neighbors[0] || null;
  const source = (query.cities || []).find((row) => row && row.isMain) || (query.cities || [])[0] || null;
  const spare = source ? Math.max(0, (Number(source.infantry) || Number(source.troops) || 0) - t.garrisonMin) : 0;
  const need = target ? Math.max(t.expandMinTroops, (Number(target.troops) || 0) + 1) : 0;
  const send = Math.min(spare, Math.max(need, t.expandMinTroops));
  next.expandTarget = target;
  next.expandSources = target && source && send >= need && send >= t.expandMinTroops
    ? [{ type: 'city', cityId: source.id, unitType: 'infantry', troops: send }]
    : [];
  next.expandReady = next.expandSources.length > 0 && Number(query.foodDays) >= t.expandFoodDaysAfter;

  next.victoryTarget = query.lastHighest && query.lastHighest.id
    ? { id: query.lastHighest.id, x: query.lastHighest.x, y: query.lastHighest.y, ownerId: query.lastHighest.ownerId || '' }
    : (query.leaderCity || null);
  next.victorySources = next.victoryTarget && source && spare >= t.expandMinTroops
    ? [{ type: 'city', cityId: source.id, unitType: 'infantry', troops: Math.min(spare, Math.max(t.expandMinTroops, spare)) }]
    : [];
  next.victoryReady = !!(next.victoryTarget && next.victorySources.length);
  return next;
}

export function seizeChoiceArgs(offer, garrisonMin) {
  let left = Math.max(0, Math.floor(Number(garrisonMin) || 0));
  const garrisons = [];
  for (const row of offer.marches || []) {
    const have = Math.max(0, Math.floor(Number(row.troops) || 0));
    const take = Math.min(have, left);
    garrisons.push({ marchId: row.marchId, troops: take });
    left -= take;
  }
  return { offerId: offer.offerId, action: 'seize', garrisons };
}

export function surviveIssues(facts, query) {
  const issues = [];
  const cityId = query.mainCity && query.mainCity.id;
  if (cityId) {
    issues.push({
      branch: 'survive',
      command: 'cancel-recruit',
      args: { cityId, unitType: 'infantry' },
      while: { op: 'lt', fact: 'query.foodDays', value: 1 },
      title: '保命',
    });
  }
  for (const march of (facts && facts.marches) || []) {
    if (!march || !march.isOwn || march.status === 'returning') continue;
    issues.push({
      branch: 'survive',
      command: 'recall-march',
      args: { id: march.id },
      while: { op: 'lt', fact: 'query.foodDays', value: 1 },
      title: '保命',
    });
  }
  return issues;
}
```

`botQueries` 返回前调用 `fillBotActionQueries(query, facts, defaultBotThresholds())`。权重大脑在 Task 9 用自己的门槛再算一遍动作字段。

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test botActions.test.js`  
Expected: PASS  

Run: `node --test botScheme.test.js`  
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/botActions.js server/botActions.test.js server/botScheme.js
git commit -m "feat: compute shared bot action arguments"
```

---

### Task 7: 先留守，再按每日上限派发

**Files:**
- Modify: `server/features/bots.js:579-606`
- Test: `server/botCommand.test.js`

**Interfaces:**
- Consumes: `facts.seizeOffers`、`seizeChoiceArgs`、`api.botWeights.daily.maxActions`
- Produces: `stepBotMind` 先发 `vassal-choice`；每个机器人按游戏日重置 `botMind.actions`；超出 `maxActions` 的指令本拍不发

- [ ] **Step 1: Write the failing test**

在 `server/botCommand.test.js` 追加。这个测试直接调用将要导出的 `capBotIssues`，避免拉起整局：

```javascript
test('daily action cap drops extra commands and resets on a new day', async () => {
  const { capBotIssues } = await import('./features/bots.js');
  const mind = { day: 2, actions: 2, rejected: {} };
  const issues = [
    { command: 'recruit-troops', args: { qty: 1 } },
    { command: 'build', args: { id: 'field' } },
  ];
  const first = capBotIssues(mind, issues, { day: 2, maxActions: 3 });
  assert.equal(first.issues.length, 1);
  assert.equal(first.mind.actions, 3);
  const nextDay = capBotIssues(first.mind, issues, { day: 3, maxActions: 3 });
  assert.equal(nextDay.issues.length, 2);
  assert.equal(nextDay.mind.day, 3);
  assert.equal(nextDay.mind.actions, 2);
});
```

并把 `capBotIssues` 加进 `bots.js` 的 export。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test botCommand.test.js`  
Expected: FAIL，`capBotIssues` 不是函数

- [ ] **Step 3: Write minimal implementation**

```javascript
import { seizeChoiceArgs, defaultBotThresholds } from '../botActions.js';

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

function issueSeizeIfNeeded(player) {
  const offers = (player.botFacts && player.botFacts.seizeOffers) || [];
  const offer = offers[0];
  if (!offer) return false;
  const garrisonMin = defaultBotThresholds().garrisonMin;
  const issued = issueBotCommand(player.uid, 'vassal-choice', seizeChoiceArgs(offer, garrisonMin));
  return !commandRejected(issued);
}
```

`stepBotMind` 开头：若 `issueSeizeIfNeeded(player)` 成功，仍继续思考，但本拍留守已发出。思考得到的 issues 先经 `capBotIssues`，`maxActions` 取该机器人权重快照或 `api.botWeights.daily.maxActions`，方案树机器人也用这个上限。`day` 取 `facts.resources.day`。

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test botCommand.test.js`  
Expected: PASS  

Run: `node --test botFacts.test.js`  
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/features/bots.js server/botCommand.test.js
git commit -m "feat: seize captured cities and cap daily bot actions"
```

---

### Task 8: 默认方案树改用共用动作

**Files:**
- Modify: `server/botScheme.js:6-131`
- Modify: `server/botScheme.test.js`

**Interfaces:**
- Consumes: `query.surviveReady`、`query.stockpileReady`、`query.recruitQty`、`query.expandTarget`、`query.expandSources`、`query.victorySources`
- Produces: 默认树过日子含保命、屯田、招兵；胜负含扩张、自己赢、跟着赢、拦领先者、待命

- [ ] **Step 1: Write the failing test**

更新 `world()`，给 facts 补上 rules 和主城库存，并改第一条测试：

```javascript
test('parallel victory and upkeep each issue one command', () => {
  const first = run(world({ roomMode: 'hegemony', troops: 40, food: 200, money: 200 }));
  const commands = first.issues.filter((issue) => issue.command).map((issue) => issue.command);
  assert.equal(commands.includes('attack'), true);
  assert.equal(commands.includes('recruit-troops'), true);
  const attack = first.issues.find((issue) => issue.command === 'attack');
  const recruit = first.issues.find((issue) => issue.command === 'recruit-troops');
  assert.equal(attack.args.sources[0].troops >= 30, true);
  assert.equal(recruit.args.qty > 0, true);
  assert.equal(recruit.args.qty === 10, false);
});

test('low food recalls and stops recruiting', () => {
  const sample = world({ roomMode: 'hegemony', troops: 40, food: 10, money: 200 });
  sample.facts.marches = [{ id: 'M9', isOwn: true, status: 'marching' }];
  const result = run(sample);
  assert.equal(result.issues.some((issue) => issue.command === 'recruit-troops'), false);
  assert.equal(result.issues.some((issue) => issue.command === 'cancel-recruit' || issue.command === 'recall-march'), true);
});
```

`world()` 的 `self.resources` 增加 `money`，`cities` 增加库存和坐标，`map.cities` 保持可攻击最高城，以便旧的攻坚测试仍能选出 attack。扩张测试另做一张只有中立 1 级邻城的地图。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test botScheme.test.js`  
Expected: FAIL，招兵数量仍是 10，缺粮时仍可能招兵

- [ ] **Step 3: Write minimal implementation**

默认树关键节点改成：

```javascript
{
  id: 'survive',
  title: '保命',
  when: [{ op: 'eq', fact: 'query.surviveReady', value: true }],
  score: 100,
  then: {
    type: 'action',
    command: 'cancel-recruit',
    args: { cityId: '$query.mainCity.id', unitType: 'infantry' },
  },
},
{
  id: 'stockpile',
  title: '屯田',
  when: [{ op: 'eq', fact: 'query.stockpileReady', value: true }],
  score: 40,
  then: {
    type: 'action',
    command: 'build',
    args: { cityId: '$query.buildCityId', id: '$query.buildId', qty: 1 },
  },
},
{
  id: 'recruit',
  title: '招兵',
  when: [{ op: 'eq', fact: 'query.recruitReady', value: true }],
  score: 55,
  then: {
    type: 'action',
    command: 'recruit-troops',
    args: { cityId: '$query.mainCity.id', unitType: 'infantry', qty: '$query.recruitQty' },
  },
},
```

胜负分支最前增加：

```javascript
{
  id: 'expand',
  title: '扩张',
  when: [{ op: 'eq', fact: 'query.expandReady', value: true }],
  score: 70,
  then: {
    type: 'action',
    command: 'attack',
    args: {
      cityId: '$query.expandTarget.id',
      x: '$query.expandTarget.x',
      y: '$query.expandTarget.y',
      sources: '$query.expandSources',
    },
    while: { op: 'eq', fact: 'query.expandReady', value: true },
  },
},
```

自己赢、拦领先者的 `sources` 改为 `'$query.victorySources'`，兵力条件改为 `query.victoryReady`。保命分支若需要召回，方案树一次只能发一条指令；召回由 Task 7 之后的权重大脑用 `surviveIssues` 发多条。方案树保命先发 `cancel-recruit`，并在 `stepBotMind` 里若选中 `survive` 再补发 `surviveIssues` 中的召回。把这段补发写进 `bots.js`：当本拍方案树 issues 含 `branch === 'survive'` 或 `query.surviveReady` 时，追加尚未发出的召回，再走每日上限。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test botScheme.test.js`  
Expected: PASS。逐条改旧断言，使它们使用新 world 和新数量口径。

- [ ] **Step 5: Commit**

```bash
git add server/botScheme.js server/botScheme.test.js server/features/bots.js
git commit -m "feat: drive the default bot scheme from shared queries"
```

---

### Task 9: 权重决策大脑

**Files:**
- Create: `server/botWeights.js`
- Create: `server/botWeights.test.js`

**Interfaces:**
- Consumes: `botQueries`、`fillBotActionQueries`、`surviveIssues`、`normalizeBotConfig`、`botFactStamp`
- Produces: `runBotWeights({ config, facts, map, selfId, mind, stamp }) -> { mind, issues, query, stamp }`

选择规则：若 `surviveReady`，issues 为 `surviveIssues`。否则在屯田、招兵、扩张、攻坚里取权重最高且 ready 的一条。攻坚权重第一期固定 50，低于扩张默认 70。每天只选一类目标；该类若是保命，可以带多条召回。

- [ ] **Step 1: Write the failing test**

```javascript
import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultBotConfig } from './botConfig.js';
import { runBotWeights } from './botWeights.js';

function world({ food, money, troops, neighborTroops }) {
  return {
    facts: {
      rules: {
        troopFoodPerDay: 1,
        recruitPrice: 10,
        recruitPayKind: 'money',
        buildingLimit: 8,
        maxConcurrentBuilds: 3,
        buildings: [
          { id: 'field', costMoney: 30, costFood: 0, costTroops: 0, enabled: true },
          { id: 'market', costMoney: 50, costFood: 10, costTroops: 0, enabled: true },
        ],
      },
      victory: { roomMode: 'hegemony', victoryMode: 'city' },
      resources: {
        day: 3,
        self: {
          id: 'B1',
          factionRootId: 'B1',
          resources: { money, food, troops, honor: 1 },
          cities: [{
            id: 'c0', isMain: true, x: 1, y: 1, buildingCount: 0,
            resources: { money, food, troops, infantry: troops, archer: 0, cavalry: 0 },
          }],
        },
        players: [],
        neutralCities: [{ cityId: 'c2', troops: neighborTroops, infantry: neighborTroops, archer: 0, cavalry: 0 }],
      },
      marches: [],
      seizeOffers: [],
    },
    map: {
      cities: [
        { id: 'c0', x: 1, y: 1, level: 1, factionRootId: 'B1', ownerId: 'B1', attackable: false, neighborIds: ['c2'] },
        { id: 'c2', x: 2, y: 1, level: 1, factionRootId: '', ownerId: '', attackable: true, neighborIds: ['c0'] },
      ],
    },
  };
}

test('weights survive when food days are low', () => {
  const result = runBotWeights({
    config: defaultBotConfig(),
    ...world({ food: 10, money: 200, troops: 40, neighborTroops: 6 }),
    selfId: 'B1',
  });
  assert.equal(result.issues.some((issue) => issue.command === 'cancel-recruit'), true);
  assert.equal(result.issues.some((issue) => issue.command === 'attack'), false);
});

test('weights expand when troops and food are enough', () => {
  const result = runBotWeights({
    config: defaultBotConfig(),
    ...world({ food: 400, money: 20, troops: 40, neighborTroops: 6 }),
    selfId: 'B1',
  });
  const attack = result.issues.find((issue) => issue.command === 'attack');
  assert.equal(attack.args.cityId, 'c2');
  assert.equal(attack.args.sources[0].troops >= 30, true);
});

test('weights recruit when expand is not ready', () => {
  const result = runBotWeights({
    config: defaultBotConfig(),
    ...world({ food: 400, money: 200, troops: 12, neighborTroops: 6 }),
    selfId: 'B1',
  });
  assert.equal(result.issues.some((issue) => issue.command === 'recruit-troops'), true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test botWeights.test.js`  
Expected: FAIL with cannot find module `./botWeights.js`

- [ ] **Step 3: Write minimal implementation**

```javascript
import { defaultBotConfig, normalizeBotConfig } from './botConfig.js';
import { fillBotActionQueries, surviveIssues } from './botActions.js';
import { botFactStamp, botQueries } from './botScheme.js';

function thresholdsOf(config) {
  return {
    surviveFoodDays: config.survive.foodDays,
    recruitFoodDaysAfter: config.recruit.foodDaysAfter,
    expandMinTroops: config.expand.minTroops,
    garrisonMin: config.expand.garrisonMin,
    expandFoodDaysAfter: config.expand.foodDaysAfter,
  };
}

export function runBotWeights({ config, facts, map, selfId, mind, stamp }) {
  const parsed = normalizeBotConfig(config || defaultBotConfig());
  const weights = parsed.ok ? parsed.config : defaultBotConfig();
  const base = botQueries(facts, map, selfId);
  const query = fillBotActionQueries(base, facts, thresholdsOf(weights));
  const nextStamp = stamp || botFactStamp(facts, query);
  const nextMind = {
    day: mind && mind.day || 0,
    actions: mind && mind.actions || 0,
    goal: mind && mind.goal || '',
    rejected: { ...(mind && mind.rejected) },
  };
  const issues = [];
  if (query.surviveReady) {
    nextMind.goal = 'survive';
    issues.push(...surviveIssues(facts, query));
  } else {
    const options = [
      query.stockpileReady ? { id: 'stockpile', weight: weights.stockpile.weight, issue: {
        branch: 'stockpile', command: 'build', title: '屯田',
        args: { cityId: query.buildCityId, id: query.buildId, qty: 1 },
      } } : null,
      query.recruitReady ? { id: 'recruit', weight: weights.recruit.weight, issue: {
        branch: 'recruit', command: 'recruit-troops', title: '招兵',
        args: { cityId: query.mainCity.id, unitType: 'infantry', qty: query.recruitQty },
      } } : null,
      query.expandReady ? { id: 'expand', weight: weights.expand.weight, issue: {
        branch: 'expand', command: 'attack', title: '扩张',
        args: {
          cityId: query.expandTarget.id, x: query.expandTarget.x, y: query.expandTarget.y,
          sources: query.expandSources,
        },
        while: { op: 'eq', fact: 'query.expandReady', value: true },
      } } : null,
      query.victoryReady ? { id: 'victory', weight: 50, issue: {
        branch: 'victory', command: 'attack', title: '攻坚',
        args: {
          cityId: query.victoryTarget.id, x: query.victoryTarget.x, y: query.victoryTarget.y,
          sources: query.victorySources,
        },
      } } : null,
    ].filter(Boolean).sort((a, b) => b.weight - a.weight);
    const picked = options[0];
    if (picked) {
      nextMind.goal = picked.id;
      issues.push(picked.issue);
    }
  }
  const kept = issues.filter((issue) => {
    const key = `${issue.branch}:${issue.command}:${JSON.stringify(issue.args)}`;
    issue.key = key;
    return nextMind.rejected[key] !== nextStamp;
  });
  return { mind: nextMind, issues: kept, query, stamp: nextStamp };
}
```

`botFactStamp` 已经从 `botScheme.js` 导出，直接 import。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test botWeights.test.js`  
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/botWeights.js server/botWeights.test.js server/botScheme.js
git commit -m "feat: run bot decisions from weight config"
```

---

### Task 10: 按大脑分流

**Files:**
- Modify: `server/features/bots.js:579-606`
- Test: `server/botSeat.test.js` 或新建一条 `botCommand.test.js` 分流测试

**Interfaces:**
- Consumes: `player.botBrain`、`runBotScheme`、`runBotWeights`
- Produces: 权重机器人调用 `runBotWeights({ config: player.botWeightConfig, ... })`

- [ ] **Step 1: Write the failing test**

在 `server/botCommand.test.js` 追加。先把 `thinkBot` 从 `bots.js` 导出：

```javascript
test('a weights bot thinks with runBotWeights', async () => {
  const { thinkBot } = await import('./features/bots.js');
  const player = {
    id: 'B1',
    botBrain: 'weights',
    botWeightConfig: { daily: { maxActions: 3 } },
    botScheme: { id: 'default', root: { id: 'root', type: 'action', command: null } },
    botFacts: {
      rules: { troopFoodPerDay: 1, recruitPrice: 10, recruitPayKind: 'money', buildingLimit: 8, maxConcurrentBuilds: 3, buildings: [] },
      victory: { roomMode: 'hegemony', victoryMode: 'city' },
      resources: {
        day: 1,
        self: {
          id: 'B1',
          factionRootId: 'B1',
          resources: { money: 200, food: 400, troops: 12, honor: 1 },
          cities: [{ id: 'c0', isMain: true, x: 1, y: 1, buildingCount: 0, resources: { money: 200, food: 400, troops: 12, infantry: 12, archer: 0, cavalry: 0 } }],
        },
        players: [],
        neutralCities: [{ cityId: 'c2', troops: 6, infantry: 6 }],
      },
      marches: [],
      seizeOffers: [],
    },
    botMap: {
      cities: [
        { id: 'c0', x: 1, y: 1, level: 1, factionRootId: 'B1', ownerId: 'B1', attackable: false, neighborIds: ['c2'] },
        { id: 'c2', x: 2, y: 1, level: 1, factionRootId: '', ownerId: '', attackable: true, neighborIds: ['c0'] },
      ],
    },
    botMind: { day: 0, actions: 0, goal: '', rejected: {} },
  };
  const result = thinkBot(player);
  assert.equal(result.issues.some((issue) => issue.command === 'recruit-troops'), true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test botCommand.test.js`  
Expected: FAIL，`thinkBot` 不是函数

- [ ] **Step 3: Write minimal implementation**

```javascript
import { runBotWeights } from '../botWeights.js';

function thinkBot(player) {
  if (player.botBrain === 'weights') {
    return runBotWeights({
      config: player.botWeightConfig,
      facts: player.botFacts,
      map: player.botMap,
      selfId: player.id,
      mind: player.botMind,
    });
  }
  return runBotScheme({
    scheme: player.botScheme,
    facts: player.botFacts,
    map: player.botMap,
    selfId: player.id,
    mind: player.botMind,
  });
}
```

把 `thinkBot` 写成 export。`stepBotMind` 用 `thinkBot(player)` 替换直接的 `runBotScheme`。损坏的权重配置由 `runBotWeights` 内部回退 `defaultBotConfig()`。

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test botSeat.test.js`  
Expected: PASS  

Run: `node --test botWeights.test.js`  
Expected: PASS  

Run: `node --test botScheme.test.js`  
Expected: PASS  

Run: `node --test botCommand.test.js`  
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/features/bots.js server/botSeat.test.js
git commit -m "feat: dispatch bot thinking by seated brain"
```

---

### Task 11: 后台名单和权重

**Files:**
- Modify: `client/admin/index.html:477-481`、`1249-1258`
- Modify: `client/admin/admin.js:4288`、`5060`、`5474`、`10838-11552`
- Modify: `server/botConfig.test.js`（若需）

**Interfaces:**
- Consumes: `GET /bots` 的 `weights`、`roster`、`schemes`
- Produces: 保存时 PUT `{ schemes, weights, roster }`

- [ ] **Step 1: Write the failing check**

后台没有现成的前端单测。本任务用手工核对清单代替先写失败测试：

1. 打开管理后台「机器人」页，应看到名单和权重，而不是只有方案树。
2. 房间规则「使用方案」文案应改为「回退方案」。

实现前这两处都还不存在，视为失败。

- [ ] **Step 2: Confirm the current page lacks roster fields**

打开 `client/admin/index.html` 机器人页，确认没有名单表格。Expected: 只有方案、行为树、检查器。

- [ ] **Step 3: Write minimal implementation**

房间规则标签改为「回退方案」，提示改为：名单缺项或没写大脑时，这一名按方案树入座并抄这份方案。

机器人页在方案列上方或下方增加：

- 权重：每天最多指令、保命权重和粮不足天数、屯田权重、招兵权重和招完仍要养的天数、扩张权重和最低出征兵力、守军下限。输入框范围与 `botTree()` 一致。
- 名单表：最多 12 行。每行名字、大脑下拉（方案树 / 权重决策）、方案下拉。大脑为权重决策时方案下拉禁用。
- 「增加一名」「删除最后一名」。

`botApplyLoaded` 读入 `data.weights` 和 `data.roster`。`saveBotAdmin` 提交这三份。恢复默认后名单为空，权重回到默认。

`admin.js` 保存成功提示改为：之后入座的机器人按名单抄走名字和大脑。

- [ ] **Step 4: Verify in the browser**

打开本地服务的管理后台。保存一名方案树机器人、一名权重决策机器人。刷新页面后名单仍在。房间规则页能看到「回退方案」。

若本地服务未开，先说明未能在浏览器核对，并用 `GET /bots` 确认返回含 `weights` 和 `roster`。

- [ ] **Step 5: Commit**

```bash
git add client/admin/index.html client/admin/admin.js server/features/admin.js
git commit -m "feat: edit bot roster and weights in admin"
```

---

### Task 12: 回归现有机器人测试

**Files:**
- Test: 现有 `server/bot*.test.js`

**Interfaces:**
- Consumes: Task 1–11 的全部产物
- Produces: 全部 bot 测试通过

- [ ] **Step 1: Run each bot test file alone**

```
node --test botRoster.test.js
node --test botActions.test.js
node --test botWeights.test.js
node --test botConfig.test.js
node --test botScheme.test.js
node --test botSeat.test.js
node --test botFacts.test.js
node --test botMap.test.js
node --test botCommand.test.js
```

Expected: 每个文件 PASS，fail 0

- [ ] **Step 2: Fix any leftover assertion that still expects qty 10 or troops 30 as a hard-coded default**

只改测试夹具或默认树断言，不把动态数量改回写死值。

- [ ] **Step 3: Commit only if Step 2 changed files**

```bash
git add server/botScheme.test.js server/botSeat.test.js
git commit -m "test: align bot tests with dual brains"
```

---

## Self-review

规格覆盖：

- 双大脑与统一出口：Task 9、Task 10
- 名单、回退方案、旧 `schemeId`：Task 1、Task 3
- 事实中的规则和城破：Task 4
- 共用查询和动作：Task 5、Task 6
- 先留守、每日上限：Task 7
- 默认方案树五类动作：Task 8
- 失败回退：Task 1 非法大脑、Task 9 损坏权重、Task 3 空名单
- 后台保存三份：Task 2、Task 11
- 测试清单：Task 12

未纳入本期：结盟、计谋、运输、任官、日志回放。
