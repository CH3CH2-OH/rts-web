# 机器人后期结盟与领主协作 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 争霸后期让机器人按后台开关结盟，并由领主招兵攻打最高城，附庸和内阁把多余钱粮运给领主，领主把非兵营改成兵营。

**Architecture:** 后期判定、领主身份、结盟对象、运粮和改兵营放在新的纯模块 `server/botLate.js`。`collectBotFacts` 补上公开的领主身份和领主主城。`scoreBotGoals` 在后期把结盟分抬过补粮；能立刻打下最高城时仍先攻城。`assembleBotThink` 按入座时抄走的 `weights.late` 决定是否结盟、是否分工。后台共用页增加「可结盟」「可分工」，默认都开。

**Tech Stack:** Node.js ES modules、`node:test`、现有 `botThink.js` / `botScore.js` / `botActions.js` / `botConfig.js` / `features/bots.js`、管理后台 `client/admin/admin.js`。

## Global Constraints

- 规格是 `docs/superpowers/specs/2026-12-31-bot-late-alliance-design.md`。
- 游戏称呼是领主，文案和注释都不用宗主。
- 后期同时满足：本局是争霸、己方尚未占齐最高等级城、自己当前没有可打的无主邻城。
- 可结盟默认开。打开后，后期才主动求盟、纳盟、回应结盟。关掉后，后期不主动结盟，也不为后期协作回应结盟。主城被攻破后的劫掠或附庸不受这个开关影响。
- 可分工默认开。打开后，结盟后才由领主招兵攻打、附庸和内阁运钱粮、领主改兵营。关掉后，即使已经结盟，各机器人仍各自做事，领主也不因协作拆田改兵营。
- 可结盟关闭、可分工打开时，只有已经因城破成为同一势力的机器人按分工协作。
- 已经是附庸或内阁时，不向别人另结新盟。背弃过自己的人拒绝。同一势力的城不打。
- 运输目的地必须是领主主城。各成员只根据自己城里的存量决定运多少。每座城留下按当前招兵单价足够招 3 人的钱或粮，其余可运走。
- 不读别人城里的隐藏钱、粮、兵。`relations` 上若带着别人的钱粮兵，决策不得使用。未探明守军不读。
- 粮不够撑过保命天数时，保命先于结盟、运输和改建。
- 已经入座的机器人用入座时抄走的开关。不重置「默认方案test」。不改测试服务器。不提交，除非用户明确要求。
- `server/index.js` 不新增玩法函数。功能模块之间不互相 import。
- 测试在 PowerShell 里一条一条跑。服务端测试的工作目录是 `server\`。客户端测试从仓库根目录跑。需要房间状态的测试用 `RTS_DATA_DIR` 指到临时目录。
- 界面改完后，用浏览器打开本地管理后台「机器人」→「共用」，核对「可结盟」「可分工」能看见、默认勾选、能改。不要点保存，除非只为确认开关能勾上再改回并放弃未保存修改。

## File Structure

- Create: `server/botLate.js` — 后期开关、后期判定、领主身份、结盟对象、向领主主城运输、领主拆建兵营。
- Create: `server/botLate.test.js` — 上述纯函数的测试。
- Modify: `server/botConfig.js` — `defaultBotConfig` / `normalizeBotConfig` 带上 `late: { allowAlly: 1, allowSplit: 1 }`。
- Modify: `server/features/bots.js` — `collectBotFacts` 增加 `faction`；入座继续走 `weightSnapshot()`，因此新开关会随 `normalizeBotConfig` 抄走。
- Modify: `server/botScore.js` — 后期结盟分压过补粮；能立刻打下的最高城仍优先攻打；开关关闭时后期不抬结盟分。
- Modify: `server/botActions.js` — `allianceIssues` 改用后期结盟对象；已有领主时不另结新盟。
- Modify: `server/botIntent.js` — 后期谨慎不再因为邻城已探明就放弃更高等级或更接近最高城的邻城。
- Modify: `server/botPlan.js` — 后期目标指向最高城或过渡城；选了补粮或补兵时不再顺手出征；后期领主招兵按打下目标所需，不再被试探兵力卡住。
- Modify: `server/botThink.js` — 接入后期分工：成员运粮、领主改兵营、成员不主攻最高城。
- Modify: `client/admin/admin.js`、`client/admin/index.html`、`client/js/botAdminTabsUi.test.js` — 共用页增加两个开关。
- Test: `server/botConfig.test.js`、`server/botFacts.test.js`、`server/botSeat.test.js`、`server/botThink.test.js`、`server/botActions.test.js`。

---

### Task 1: 共用配置增加可结盟和可分工

**Files:**
- Modify: `server/botConfig.js`
- Test: `server/botConfig.test.js`
- Test: `server/botSeat.test.js`

**Interfaces:**
- Consumes: 现有 `defaultBotConfig()`、`normalizeBotConfig(body)`、`readPlanInt(raw, key, min, max)`
- Produces:
  - `defaultBotLateConfig()` 返回 `{ allowAlly: 1, allowSplit: 1 }`
  - `readBotLateConfig(raw)` 返回 `{ ok: true, config }` 或 `{ ok: false, error }`
  - `defaultBotConfig().late` 与 `normalizeBotConfig` 成功时的 `config.late`

- [ ] **Step 1: Write the failing test**

在 `server/botConfig.test.js` 末尾追加：

```javascript
test('late switches default on and reject values outside 0 or 1', async () => {
  const { defaultBotLateConfig, defaultBotConfig, normalizeBotConfig, readBotLateConfig } = await import('./botConfig.js');
  assert.deepEqual(defaultBotLateConfig(), { allowAlly: 1, allowSplit: 1 });
  assert.equal(defaultBotConfig().late.allowAlly, 1);
  assert.equal(defaultBotConfig().late.allowSplit, 1);
  const parsed = normalizeBotConfig({ daily: { maxActions: 3 } });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.config.late.allowAlly, 1);
  assert.equal(parsed.config.late.allowSplit, 1);
  const off = readBotLateConfig({ allowAlly: 0, allowSplit: 0 });
  assert.equal(off.ok, true);
  assert.equal(off.config.allowAlly, 0);
  assert.equal(off.config.allowSplit, 0);
  const bad = readBotLateConfig({ allowAlly: 2 });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /可结盟/);
});
```

在 `server/botSeat.test.js` 的 `each seated bot copies its roster name and brain` 里，`assert.equal(bots[1].botWeightConfig.plan.probeTroops, 3);` 后面追加：

```javascript
      assert.equal(bots[0].botWeightConfig.late.allowAlly, 1);
      assert.equal(bots[0].botWeightConfig.late.allowSplit, 1);
```

- [ ] **Step 2: Run tests to verify they fail**

Run from `server\`:

```powershell
node --test botConfig.test.js
```

Expected: FAIL，`defaultBotLateConfig` 不是函数，或 `late` 为 `undefined`。

```powershell
node --test botSeat.test.js
```

Expected: FAIL，`botWeightConfig.late` 为 `undefined`。

- [ ] **Step 3: Write minimal implementation**

在 `server/botConfig.js` 的 `defaultBotBreakConfig` 之前加入：

```javascript
export function defaultBotLateConfig() {
  return { allowAlly: 1, allowSplit: 1 };
}

export function readBotLateConfig(raw) {
  const fallback = defaultBotLateConfig();
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const next = { ...fallback };
  const fields = [
    ['allowAlly', '可结盟'],
    ['allowSplit', '可分工'],
  ];
  for (const [key, label] of fields) {
    if (source[key] == null || source[key] === '') continue;
    const value = readPlanInt(source[key], key, 0, 1);
    if (value == null) return { ok: false, error: `后期的「${label}」需要是 0 或 1` };
    next[key] = value;
  }
  return { ok: true, config: next };
}
```

`defaultBotConfig` 在 `config.break = defaultBotBreakConfig();` 后加：

```javascript
  config.late = defaultBotLateConfig();
```

`normalizeBotConfig` 在写入 `config.break` 之后、检查目标权重之前加：

```javascript
  const late = readBotLateConfig(source.late);
  if (!late.ok) return late;
  config.late = late.config;
```

- [ ] **Step 4: Run tests to verify they pass**

Run from `server\`:

```powershell
node --test botConfig.test.js
```

Expected: PASS

```powershell
node --test botSeat.test.js
```

Expected: PASS

---

### Task 2: 共用页显示可结盟和可分工

**Files:**
- Modify: `client/admin/admin.js`
- Modify: `client/admin/index.html:1298`
- Test: `client/js/botAdminTabsUi.test.js`

**Interfaces:**
- Consumes: Task 1 的 `late.allowAlly`、`late.allowSplit`，取值 0 或 1
- Produces: 共用页两个开关，保存时随 `weights.late` 送出

- [ ] **Step 1: Write the failing test**

在 `client/js/botAdminTabsUi.test.js` 末尾追加：

```javascript
test('共用页带可结盟和可分工开关', () => {
  assert.match(adminJs, /可结盟/);
  assert.match(adminJs, /可分工/);
  assert.match(adminJs, /allowAlly/);
  assert.match(adminJs, /allowSplit/);
  assert.match(adminJs, /weights\.late/);
  assert.match(adminHtml, /可结盟/);
  assert.match(adminHtml, /可分工/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run from the repo root:

```powershell
node --test client/js/botAdminTabsUi.test.js
```

Expected: FAIL，找不到「可结盟」。

- [ ] **Step 3: Write minimal implementation**

`client/admin/admin.js` 的 `botDefaultWeights()` 返回值里，`break` 之后加：

```javascript
    late: { allowAlly: 1, allowSplit: 1 },
```

`botEnsureWeights` 在补齐 `break` 字段之后加：

```javascript
  if (!botAdmin.weights.late || typeof botAdmin.weights.late !== 'object') {
    botAdmin.weights.late = { ...botDefaultWeights().late };
  }
  if (botAdmin.weights.late.allowAlly !== 0 && botAdmin.weights.late.allowAlly !== 1) {
    botAdmin.weights.late.allowAlly = 1;
  }
  if (botAdmin.weights.late.allowSplit !== 0 && botAdmin.weights.late.allowSplit !== 1) {
    botAdmin.weights.late.allowSplit = 1;
  }
```

`renderBotDailyPanel` 的提示改成：

```javascript
  hint.textContent = '之后入座的机器人都用这个每天最多指令、计划层、主城破城、后期开关和三档风格。';
```

并在 `panel.append(renderBotBreakFields(weights));` 之前加：

```javascript
  panel.append(renderBotLateFields(weights));
```

在 `renderBotBreakFields` 之前加入：

```javascript
function renderBotLateFields(weights) {
  const wrap = document.createElement('div');
  wrap.className = 'bot-style-defaults';
  const title = document.createElement('h4');
  title.textContent = '后期协作';
  wrap.append(title);
  const block = document.createElement('div');
  block.className = 'bot-fields bot-weight-fields';
  const fields = [
    ['allowAlly', '可结盟'],
    ['allowSplit', '可分工'],
  ];
  for (const [key, label] of fields) {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = Number(weights.late[key]) !== 0;
    input.addEventListener('change', () => {
      weights.late[key] = input.checked ? 1 : 0;
      botMarkDirty();
    });
    block.append(botLabeled(label, input));
  }
  wrap.append(block);
  return wrap;
}
```

`client/admin/index.html` 第 1298 行提示改成：

```html
          <p class="hint">名单、共用、动作对照分开配置。名单决定每名机器人的名字和风格。共用页同时改每天上限、计划层、主城破城的阈值和因素权重、可结盟、可分工，以及三档风格默认值。已经入座的机器人仍用入座时抄走的那一份。</p>
```

- [ ] **Step 4: Run test to verify it passes**

Run from the repo root:

```powershell
node --test client/js/botAdminTabsUi.test.js
```

Expected: PASS

- [ ] **Step 5: Check the admin page**

打开 `http://127.0.0.1:3000/admin/`，进入「机器人」→「共用」。确认能看见「可结盟」「可分工」，默认勾选。取消勾选后再勾回，刷新页面，确认未保存的改动没有写进后台。不要点「恢复默认」。

---

### Task 3: 事实层补上领主身份，并判定后期

**Files:**
- Create: `server/botLate.js`
- Create: `server/botLate.test.js`
- Modify: `server/features/bots.js`
- Test: `server/botFacts.test.js`

**Interfaces:**
- Consumes: `facts.victory.roomMode`、`facts.diplomacy.relations`、`facts.resources.self`、`facts.resources.players`、`query.highestCitiesLeft`、`query.neighbors`、`weights.late`
- Produces:
  - `botLateState({ facts, query, weights })` 返回 `{ late, allowAlly, allowSplit, isLord, lordId, lordMainCityId, hasFollowers, member, split }`
  - `collectBotFacts(uid).faction` 为 `{ isLord, lordId, lordMainCityId, hasFollowers }`
  - `member` 为真表示自己上面还有领主
  - `split` 为真表示可分工打开，并且自己已有领主或已有附庸、内阁

- [ ] **Step 1: Write the failing test**

新建 `server/botLate.test.js`：

```javascript
import assert from 'node:assert/strict';
import test from 'node:test';
import { botLateState } from './botLate.js';

function facts(extra = {}) {
  return {
    victory: { roomMode: 'hegemony' },
    diplomacy: { relations: extra.relations || [] },
    resources: {
      self: { id: 'B1', cities: [{ id: 'c0', isMain: true }] },
      players: [
        { id: 'B1', cities: [{ id: 'c0', isMain: true }] },
        { id: 'B2', cities: [{ id: 'c9', isMain: true }] },
      ],
    },
    ...extra.facts,
  };
}

test('late starts only in hegemony after neutral neighbors are gone and highest cities remain', () => {
  const open = botLateState({
    facts: facts(),
    query: { highestCitiesLeft: 1, neighbors: [{ id: 'n1', neutral: true, attackable: true }] },
    weights: { late: { allowAlly: 1, allowSplit: 1 } },
  });
  assert.equal(open.late, false);
  const late = botLateState({
    facts: facts(),
    query: { highestCitiesLeft: 2, neighbors: [{ id: 'n2', neutral: false, attackable: true, ownerId: 'P9' }] },
    weights: { late: { allowAlly: 1, allowSplit: 1 } },
  });
  assert.equal(late.late, true);
  assert.equal(late.isLord, true);
  assert.equal(late.lordId, 'B1');
  assert.equal(late.lordMainCityId, 'c0');
  const endless = botLateState({
    facts: facts({ facts: { victory: { roomMode: 'endless' } } }),
    query: { highestCitiesLeft: 2, neighbors: [] },
    weights: {},
  });
  assert.equal(endless.late, false);
});

test('a vassal is not the lord and split follows the seated switch', () => {
  const state = botLateState({
    facts: facts({ relations: [{ lordId: 'B2', vassalId: 'B1', money: 9999, food: 9999, troops: 9999 }] }),
    query: { highestCitiesLeft: 1, neighbors: [] },
    weights: { late: { allowAlly: 1, allowSplit: 0 } },
  });
  assert.equal(state.member, true);
  assert.equal(state.isLord, false);
  assert.equal(state.lordId, 'B2');
  assert.equal(state.lordMainCityId, 'c9');
  assert.equal(state.allowSplit, false);
  assert.equal(state.split, false);
});
```

在 `server/botFacts.test.js` 末尾追加：

```javascript
test('faction facts name the lord and the lord main city without copying hidden stock', () => {
  const room = { id: 'bot-faction-facts', origin: '', state: createRoomState() };
  rooms.set(room.id, room);
  const previous = api.relationsPayload;
  api.relationsPayload = () => ([{
    lordId: 'P9', lordUid: 9, vassalId: 'B2', vassalUid: -2,
    money: 777, food: 666, troops: 555, cabinet: false,
  }]);
  try {
    inRoom(room, () => {
      const facts = collectBotFacts(-2);
      assert.equal(facts.faction.isLord, false);
      assert.equal(facts.faction.lordId, 'P9');
      assert.equal(Object.prototype.hasOwnProperty.call(facts.faction, 'money'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(facts.faction, 'food'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(facts.faction, 'troops'), false);
    });
  } finally {
    rooms.delete(room.id);
    if (previous === undefined) delete api.relationsPayload;
    else api.relationsPayload = previous;
  }
});
```

这个事实测试依赖当前房间里 `-2` 的公开身份。若 `collectBotFacts(-2)` 在空房间里没有 `resources.self.id`，先按 `botFacts.test.js` 里已有的座位准备方式放入机器人，再断言 `faction`。`lordMainCityId` 在没有公开主城时允许是空字符串。

- [ ] **Step 2: Run tests to verify they fail**

Run from `server\`:

```powershell
node --test botLate.test.js
```

Expected: FAIL，找不到 `./botLate.js`。

```powershell
node --test botFacts.test.js
```

Expected: FAIL，`facts.faction` 为 `undefined`。

- [ ] **Step 3: Write minimal implementation**

新建 `server/botLate.js`：

```javascript
import { defaultBotLateConfig, readBotLateConfig } from './botConfig.js';

function asId(value) {
  return value == null ? '' : String(value);
}

function lateConfig(weights) {
  const parsed = readBotLateConfig(weights && weights.late);
  return parsed.ok ? parsed.config : defaultBotLateConfig();
}

function relationsOf(facts) {
  return (facts && facts.diplomacy && Array.isArray(facts.diplomacy.relations))
    ? facts.diplomacy.relations
    : [];
}

function selfIdOf(facts) {
  const self = facts && facts.resources && facts.resources.self;
  return asId(self && self.id);
}

function mainCityIdOf(facts, playerId) {
  const players = (facts && facts.resources && facts.resources.players) || [];
  const self = facts && facts.resources && facts.resources.self;
  const row = (self && asId(self.id) === asId(playerId))
    ? self
    : players.find((player) => player && asId(player.id) === asId(playerId));
  const cities = row && Array.isArray(row.cities) ? row.cities : [];
  const main = cities.find((city) => city && city.isMain) || cities[0] || null;
  return main && main.id ? String(main.id) : '';
}

export function factionRole(facts) {
  const selfId = selfIdOf(facts);
  const rows = relationsOf(facts);
  const mine = rows.find((row) => row && asId(row.vassalId) === selfId) || null;
  const lordId = mine && mine.lordId ? asId(mine.lordId) : selfId;
  const hasFollowers = rows.some((row) => row && asId(row.lordId) === selfId);
  return {
    isLord: !mine,
    lordId,
    lordMainCityId: mainCityIdOf(facts, lordId),
    hasFollowers,
    member: !!mine,
  };
}

export function botLateState({ facts, query, weights } = {}) {
  const cfg = lateConfig(weights);
  const role = factionRole(facts);
  const roomMode = facts && facts.victory ? facts.victory.roomMode : '';
  const highestLeft = Math.max(0, Math.floor(Number(query && query.highestCitiesLeft) || 0));
  const neutralNeighbor = ((query && query.neighbors) || []).some((row) => row && row.attackable && row.neutral);
  const late = roomMode === 'hegemony' && highestLeft > 0 && !neutralNeighbor;
  const allowAlly = cfg.allowAlly !== 0;
  const allowSplit = cfg.allowSplit !== 0;
  return {
    late,
    allowAlly,
    allowSplit,
    ...role,
    split: allowSplit && (role.member || role.hasFollowers),
  };
}
```

在 `server/features/bots.js` 增加：

```javascript
import { factionRole } from '../botLate.js';
```

`collectBotFacts` 的返回值里，`diplomacy: diplomacyFacts(uid),` 之后加：

```javascript
    faction: factionRole({
      diplomacy: diplomacyFacts(uid),
      resources: typeof api.visibleResourceFacts === 'function' ? api.visibleResourceFacts(uid) : null,
    }),
```

`factionRole` 只读 `lordId`、`vassalId` 和公开城池的 `isMain`，不读 `relations` 上的 `money`、`food`、`troops`。

- [ ] **Step 4: Run tests to verify they pass**

Run from `server\`:

```powershell
node --test botLate.test.js
```

Expected: PASS

```powershell
node --test botFacts.test.js
```

Expected: PASS

---

### Task 4: 后期结盟分压过补粮，并选出结盟对象

**Files:**
- Modify: `server/botScore.js`
- Modify: `server/botActions.js`
- Modify: `server/botLate.js`
- Modify: `server/botThink.js`
- Test: `server/botLate.test.js`
- Test: `server/botThink.test.js`

**Interfaces:**
- Consumes: Task 3 的 `botLateState`
- Produces:
  - `pickLateAllyTarget(facts, map, selfId, mind)` 返回 `{ id, kind }` 或 `null`。`kind` 为 `apply` 或 `invite`
  - `scoreBotGoals` 增加参数 `late`
  - 后期且可结盟打开、自己还没有领主时，结盟分高于补粮分
  - 后期且 `lastHighest.attackable` 并且该城已探明、现有兵力能打下时，攻城分高于结盟分
  - 可结盟关闭时，后期不把结盟或回应抬过补粮

- [ ] **Step 1: Write the failing test**

在 `server/botLate.test.js` 追加：

```javascript
import { pickLateAllyTarget } from './botLate.js';

test('late ally prefers the side that already holds more highest cities', () => {
  const target = pickLateAllyTarget({
    resources: {
      day: 20,
      self: { id: 'B1' },
      players: [
        { id: 'B1', cities: [{ id: 'a' }] },
        { id: 'B2', cities: [{ id: 'b' }, { id: 'c' }] },
        { id: 'B3', cities: [{ id: 'd' }] },
      ],
    },
    diplomacy: { relations: [] },
  }, {
    cities: [
      { id: 'h1', level: 2, ownerId: 'B2' },
      { id: 'h2', level: 2, ownerId: 'B3' },
      { id: 'n1', level: 1, ownerId: 'B1', neighborIds: ['n2'] },
      { id: 'n2', level: 1, ownerId: 'B3', neighborIds: ['n1'] },
    ],
  }, 'B1', { memory: {} });
  assert.equal(target.id, 'B2');
  assert.equal(target.kind, 'apply');
});
```

在 `server/botThink.test.js` 追加一个后期世界：争霸、最高城仍在别人手里、自己没有无主邻城、粮够、风格用求稳。调用 `assembleBotThink`，断言 `result.picked.id` 是 `ally` 或 `reply`。再把 `weights.late.allowAlly` 设为 0，断言 `picked.id` 不是 `ally` 也不是 `reply`。第三例把最高城设成与自己接壤、`probes[cityId].known = true`、守军很少，断言 `picked.id` 是 `attack`。

求稳默认补粮分约 80、结盟分约 45 到 66，所以后期必须显式抬高结盟分，不能只靠风格。

- [ ] **Step 2: Run tests to verify they fail**

Run from `server\`:

```powershell
node --test botLate.test.js
```

Expected: FAIL，`pickLateAllyTarget` 不是函数。

```powershell
node --test botThink.test.js
```

Expected: FAIL，后期仍选 `farm`。

- [ ] **Step 3: Write minimal implementation**

在 `server/botLate.js` 追加：

```javascript
function highestHeld(map, playerId) {
  const cities = (map && map.cities) || [];
  let maxLevel = 0;
  for (const city of cities) maxLevel = Math.max(maxLevel, Number(city && city.level) || 0);
  return cities.filter((city) => city && (Number(city.level) || 0) === maxLevel && asId(city.ownerId) === asId(playerId)).length;
}

function borders(map, selfId, otherId) {
  const cities = (map && map.cities) || [];
  const own = new Set(cities.filter((city) => city && asId(city.ownerId) === asId(selfId)).map((city) => city.id));
  return cities.some((city) => city && asId(city.ownerId) === asId(otherId)
    && (city.neighborIds || []).some((id) => own.has(id)));
}

export function pickLateAllyTarget(facts, map, selfId, mind) {
  const self = asId(selfId);
  const role = factionRole(facts);
  if (role.member) return null;
  const players = (facts && facts.resources && facts.resources.players) || [];
  const ownCities = ((players.find((row) => row && asId(row.id) === self) || {}).cities || []).length;
  const memory = mind && mind.memory;
  const day = Math.max(0, Math.floor(Number(facts && facts.resources && facts.resources.day) || 0));
  const ranked = players
    .filter((row) => row && row.id && asId(row.id) !== self)
    .map((row) => ({
      id: asId(row.id),
      cities: Array.isArray(row.cities) ? row.cities.length : 0,
      highest: highestHeld(map, row.id),
      border: borders(map, self, row.id) ? 1 : 0,
    }))
    .filter((row) => row.highest > 0 || row.border)
    .sort((a, b) => b.highest - a.highest || b.border - a.border || b.cities - a.cities || a.id.localeCompare(b.id));
  const pick = ranked[0];
  if (!pick) return null;
  if (memory && memory[pick.id] && Number(memory[pick.id].adjust) < 0) return null;
  void day;
  return { id: pick.id, kind: pick.cities > ownCities ? 'apply' : 'invite' };
}
```

若 `memoryScoreAdjust` 的记忆结构不是 `memory[id].adjust`，改用 `server/botMind.js` 已导出的 `memoryScoreAdjust(memory, otherId, day)`，小于 0 则跳过该对象，试下一个。不要读取 `players[].resources`。

`scoreBotGoals` 签名改为 `scoreBotGoals({ facts, query, mind, style, intent, planConfig, late } = {})`。在现有结盟分支外包一层：

```javascript
  const lateOn = late && late.late;
  const canAlly = !lateOn || (late.allowAlly && !late.member);
  if (canAlly) {
    const requests = (facts && facts.diplomacy && facts.diplomacy.requests) || [];
    const incoming = requests.find((row) => row && row.role === 'incoming');
    if (incoming) {
      const adjust = memoryScoreAdjust(memory, incoming.fromId, day);
      let reply = tilts.ally + adjust + pressure / 4;
      if (lateOn && late.allowAlly) reply = Math.max(reply, 90);
      pushGoal(goals, 'reply', reply, '回应结盟');
    } else if (!late || !late.member) {
      const other = city && city.ownerId ? city.ownerId : (intent && intent.focusPlayerId);
      const adjust = other ? memoryScoreAdjust(memory, other, day) : 0;
      const cities = ((facts && facts.resources && facts.resources.self && facts.resources.self.cities) || []).length;
      let ally = tilts.ally + adjust + pressure / 5 + Math.min(8, cities) - momentum / 10;
      if (lateOn && late.allowAlly) ally = Math.max(ally, 90);
      pushGoal(goals, 'ally', ally, '求盟');
    }
  }
```

删掉原来无条件 `pushGoal` 结盟的那段，避免重复。

在排序前，若 `lateOn` 且 `query.lastHighest && query.lastHighest.attackable`，并且该城已探明、`estimateFight` 为能打下，把 `attack` 分抬到至少 96。这样领主能立刻打下最高城时先打，不先结盟。

`allianceIssues` 在没有来信、自己没有领主、且 `query` 上带有后期目标时，改用传入的对象。给 `allianceIssues` 增加参数 `lateTarget`：

```javascript
  const otherId = lateTarget && lateTarget.id
    ? lateTarget.id
    : (((query && query.neighbors) || []).find((row) => row && row.ownerId && String(row.ownerId) !== String(selfId)) || {}).ownerId;
  const kind = lateTarget && lateTarget.kind
    ? lateTarget.kind
    : (publicCityCount(facts, otherId) > publicCityCount(facts, selfId) ? 'apply' : 'invite');
```

自己已有领主时，保持现有的 `vassal-cabinet-apply`，不向别人发 `vassal-request`。

`assembleBotThink` 在算 `query` 之后：

```javascript
  const late = botLateState({ facts, query, weights });
```

`scoreBotGoals` 传入 `late`。选中 `ally` 或 `reply` 时：

```javascript
      const lateTarget = late.late && late.allowAlly ? pickLateAllyTarget(facts, map, selfId, resultMind) : null;
      issues = allianceIssues(query, facts, resultMind, scores, lateTarget);
```

可结盟关闭且已进入后期时，不要因为旧逻辑选中 `ally`。`canAlly` 为假时根本不推这两个目标。

- [ ] **Step 4: Run tests to verify they pass**

Run from `server\`:

```powershell
node --test botLate.test.js
```

Expected: PASS

```powershell
node --test botThink.test.js
```

Expected: PASS

```powershell
node --test botActions.test.js
```

Expected: PASS。原有结盟测试若依赖“只找邻城主人”，按新参数补上 `lateTarget` 缺省，保持旧行为。

---

### Task 5: 后期目标指向最高城或过渡城

**Files:**
- Modify: `server/botLate.js`
- Modify: `server/botIntent.js`
- Modify: `server/botPlan.js`
- Modify: `server/botScheme.js`
- Test: `server/botLate.test.js`
- Test: `server/botThink.test.js`

**Interfaces:**
- Consumes: `query.lastHighest`、`query.neighbors`、`map.cities[].neighborIds`
- Produces:
  - `lateAttackTarget(query, map)` 返回最高城；最高城还不可打时，返回通向它的可打邻城
  - `query.lateTarget` 在后期写入该城
  - 后期 `pickFocusCity` 不因谨慎大于等于 70 而改选已探明的低级邻城
  - `pickedId` 为 `farm` 或 `recruit` 时，步骤里不留 `attack`、`probe`、`chip`

- [ ] **Step 1: Write the failing test**

在 `server/botLate.test.js` 追加：

```javascript
import { lateAttackTarget } from './botLate.js';

test('late target is the highest city when it can be attacked, otherwise the stepping neighbor', () => {
  const map = {
    cities: [
      { id: 'home', neighborIds: ['step'], ownerId: 'B1' },
      { id: 'step', neighborIds: ['home', 'peak'], ownerId: '', level: 1 },
      { id: 'peak', neighborIds: ['step'], ownerId: 'P9', level: 2 },
    ],
  };
  const open = lateAttackTarget({
    lastHighest: { id: 'peak', attackable: true, ownerId: 'P9' },
    neighbors: [{ id: 'peak', attackable: true, level: 2 }],
  }, map);
  assert.equal(open.id, 'peak');
  const step = lateAttackTarget({
    lastHighest: { id: 'peak', attackable: false, ownerId: 'P9' },
    neighbors: [{ id: 'step', attackable: true, level: 1, neutral: true }],
  }, map);
  assert.equal(step.id, 'step');
});
```

在 `server/botThink.test.js` 再加一例：后期、谨慎 75、一座已探明的 1 级邻城和一座未探明的更高邻城同时可打。断言焦点或计划目标是更高的那座，或者是 `lateTarget`。另加一例：`picked.id === 'farm'` 时，`issues` 里没有 `attack`。

- [ ] **Step 2: Run tests to verify they fail**

Run from `server\`:

```powershell
node --test botLate.test.js
```

Expected: FAIL，`lateAttackTarget` 不是函数。

- [ ] **Step 3: Write minimal implementation**

在 `server/botLate.js` 追加：

```javascript
function hopsTo(map, fromId, goalId) {
  const cities = (map && map.cities) || [];
  const byId = new Map(cities.filter((city) => city && city.id).map((city) => [String(city.id), city]));
  const seen = new Set([String(fromId)]);
  const queue = [{ id: String(fromId), hops: 0 }];
  while (queue.length) {
    const cur = queue.shift();
    if (cur.id === String(goalId)) return cur.hops;
    const city = byId.get(cur.id);
    for (const next of (city && city.neighborIds) || []) {
      if (seen.has(String(next))) continue;
      seen.add(String(next));
      queue.push({ id: String(next), hops: cur.hops + 1 });
    }
  }
  return 99;
}

export function lateAttackTarget(query, map) {
  const highest = query && query.lastHighest;
  if (highest && highest.id && highest.attackable) return highest;
  const goalId = highest && highest.id ? String(highest.id) : '';
  const neighbors = ((query && query.neighbors) || []).filter((row) => row && row.id && row.attackable);
  if (!goalId || !neighbors.length) return neighbors[0] || null;
  return [...neighbors].sort((a, b) => (
    hopsTo(map, a.id, goalId) - hopsTo(map, b.id, goalId)
    || (Number(b.level) || 0) - (Number(a.level) || 0)
    || String(a.id).localeCompare(String(b.id))
  ))[0] || null;
}
```

`botQueries` 返回前不强制写 `lateTarget`。由 `assembleBotThink` 在 `late.late` 时设置 `query.lateTarget = lateAttackTarget(query, map)`。

`pickFocusCity` 增加参数 `late`。当 `late && late.late` 时，跳过 `style.caution >= 70` 那段“已探明就返回”的逻辑，改为：

```javascript
  if (late && late.late && query.lateTarget && query.lateTarget.id) {
    const hit = rows.find((row) => asId(row.id) === asId(query.lateTarget.id));
    if (hit) return hit;
    if (query.lateTarget.attackable) return query.lateTarget;
  }
```

`maybeSwitch` 在后期同样不要因为当前城已探明就跳过未探明但更接近最高城的邻城。后期直接返回 `query.lateTarget` 对应的邻城或最高城。

`pickTarget` 在 `query.lateTarget` 可打且未被拒绝时，把它放在 `ranked` 最前，并且后期不要因为旧 `targetId` 锁回低级城。

`buildPlan` 里现有补粮过滤是：

```javascript
  if (pickedId === 'farm') {
    const kept = steps.filter((step) => step.id === 'build-field' || step.id === 'build-market' || step.id === 'recruit-one');
    if (kept.length) {
      steps.length = 0;
      steps.push(...kept);
    }
  }
```

改成无论有没有留下的步骤，都去掉出征：

```javascript
  if (pickedId === 'farm' || pickedId === 'recruit') {
    const kept = steps.filter((step) => (
      step.command !== 'attack'
      && step.id !== 'probe'
      && step.id !== 'attack'
      && step.id !== 'chip'
    ));
    steps.length = 0;
    steps.push(...kept);
  }
```

后期且自己是领主、目标已探明但打不下时，招兵数量用 `query.recruitQty`，不要再 `Math.min(recruitQty, want)` 卡在试探缺口上。只在 `query.lateAssault` 为真时放开。`assembleBotThink` 在后期、可分工关闭或自己是领主时设置 `query.lateAssault = true`。

后期目标已经探明并且打不下时，`buildPlan` 不发 `chip`，也不再发试探 `attack`，只留下招兵步骤。已探明并且 `minWinSend` 能给出兵力时，出征数量用这组能打下的兵力，不用 `probeTroops`。

- [ ] **Step 4: Run tests to verify they pass**

Run from `server\`:

```powershell
node --test botLate.test.js
```

Expected: PASS

```powershell
node --test botThink.test.js
```

Expected: PASS

---

### Task 6: 附庸和内阁把多余钱粮运到领主主城

**Files:**
- Modify: `server/botLate.js`
- Modify: `server/botThink.js`
- Test: `server/botLate.test.js`
- Test: `server/botThink.test.js`

**Interfaces:**
- Consumes: Task 3 的 `late.member`、`late.split`、`late.lordMainCityId`，以及自己城里的钱粮
- Produces: `lordHaulIssue(facts, late)` 返回一条 `transport-resource` 或 `null`
- 运量等于该城存量减去 `recruitPrice * 3`。招兵付款种类是粮时，留粮；否则留钱。另一种资源可以全部运走
- 不读取领主或其他成员的库存

- [ ] **Step 1: Write the failing test**

在 `server/botLate.test.js` 追加：

```javascript
import { lordHaulIssue } from './botLate.js';

test('a vassal hauls spare money to the lord main city and keeps three recruits', () => {
  const issue = lordHaulIssue({
    rules: { recruitPrice: 10, recruitPayKind: 'money' },
    resources: {
      self: {
        id: 'B1',
        cities: [{ id: 'c0', isMain: true, resources: { money: 80, food: 40 } }],
      },
    },
    diplomacy: {
      relations: [{ lordId: 'B2', vassalId: 'B1', money: 5000, food: 5000 }],
    },
    transports: { tasks: [] },
  }, {
    member: true,
    split: true,
    lordMainCityId: 'lord-main',
  });
  assert.equal(issue.command, 'transport-resource');
  assert.equal(issue.args.targetCityId, 'lord-main');
  assert.equal(issue.args.sourceCityId, 'c0');
  assert.equal(issue.args.kind, 'money');
  assert.equal(issue.args.amount, 50);
});

test('haul stays off when split is closed or the lord city is unknown', () => {
  const facts = {
    rules: { recruitPrice: 10, recruitPayKind: 'money' },
    resources: { self: { cities: [{ id: 'c0', resources: { money: 80, food: 40 } }] } },
    transports: { tasks: [] },
  };
  assert.equal(lordHaulIssue(facts, { member: true, split: false, lordMainCityId: 'lord-main' }), null);
  assert.equal(lordHaulIssue(facts, { member: true, split: true, lordMainCityId: '' }), null);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run from `server\`:

```powershell
node --test botLate.test.js
```

Expected: FAIL，`lordHaulIssue` 不是函数。

- [ ] **Step 3: Write minimal implementation**

在 `server/botLate.js` 追加：

```javascript
function cityAmount(city, kind) {
  if (!city) return 0;
  if (city[kind] != null) return Math.max(0, Math.floor(Number(city[kind]) || 0));
  const bag = city.resources || {};
  return Math.max(0, Math.floor(Number(bag[kind]) || 0));
}

function haulBusy(facts, sourceCityId, targetCityId, kind) {
  const tasks = facts && facts.transports && Array.isArray(facts.transports.tasks) ? facts.transports.tasks : [];
  return tasks.some((task) => (
    task
    && String(task.sourceCityId) === String(sourceCityId)
    && String(task.targetCityId) === String(targetCityId)
    && task.status !== 'done'
    && (!kind || (Array.isArray(task.loads) && task.loads.some((load) => load && load.kind === kind)))
  ));
}

export function lordHaulIssue(facts, late) {
  if (!late || !late.member || !late.split || !late.lordMainCityId) return null;
  const price = Math.max(1, Math.floor(Number(facts && facts.rules && facts.rules.recruitPrice) || 1));
  const payKind = facts && facts.rules && facts.rules.recruitPayKind === 'food' ? 'food' : 'money';
  const reserve = price * 3;
  const cities = (facts && facts.resources && facts.resources.self && facts.resources.self.cities) || [];
  for (const city of cities) {
    if (!city || !city.id) continue;
    for (const kind of ['money', 'food']) {
      const have = cityAmount(city, kind);
      const keep = kind === payKind ? reserve : 0;
      const amount = have - keep;
      if (amount < 1) continue;
      if (haulBusy(facts, city.id, late.lordMainCityId, kind)) continue;
      return {
        branch: 'transport',
        command: 'transport-resource',
        args: {
          kind,
          sourceCityId: city.id,
          targetCityId: late.lordMainCityId,
          amount,
        },
        title: '运给领主',
      };
    }
  }
  return null;
}
```

`assembleBotThink` 在非保命、且 `late.member && late.split` 时：

```javascript
    const haul = lordHaulIssue(facts, late);
    if (haul) issues.push(haul);
```

成员后期仍可招守城兵，但不把最高城或过渡城作为主攻。在发出计划指令之后：

```javascript
    if (late.late && late.member && late.split) {
      const block = new Set([query.lateTarget && query.lateTarget.id, query.lastHighest && query.lastHighest.id].filter(Boolean).map(String));
      issues = issues.filter((issue) => !(issue.command === 'attack' && issue.args && block.has(String(issue.args.cityId))));
    }
```

可分工关闭时，不调用这段过滤，也不发 `lordHaulIssue`。

- [ ] **Step 4: Run tests to verify they pass**

Run from `server\`:

```powershell
node --test botLate.test.js
```

Expected: PASS

```powershell
node --test botThink.test.js
```

Expected: PASS

---

### Task 7: 领主有盟友后拆除田市并改建兵营

**Files:**
- Modify: `server/botLate.js`
- Modify: `server/botThink.js`
- Test: `server/botLate.test.js`

**Interfaces:**
- Consumes: `facts.resources.self.buildings.completed`、`facts.rules.buildings`、`facts.rules.buildingLimit`、Task 3 的 `late`
- Produces: `lordBarracksIssue(facts, late)` 返回 `demolish-building`、`build` 或 `null`
- 拆除参数是 `{ id, cityId }`，与 `onDemolishBuilding` 读取的 `msg.id`、`msg.cityId` 一致
- 建造参数是 `{ cityId, id, qty: 1 }`
- 保留 `barracks`、`archerBarracks`、`cavalryBarracks`
- 附庸和内阁不走这个函数

- [ ] **Step 1: Write the failing test**

在 `server/botLate.test.js` 追加：

```javascript
import { lordBarracksIssue } from './botLate.js';

const barracksRules = {
  buildingLimit: 4,
  buildings: [
    { id: 'field', enabled: true, maxCount: 4, costMoney: 30, costFood: 0 },
    { id: 'market', enabled: true, maxCount: 2, costMoney: 50, costFood: 10 },
    { id: 'barracks', enabled: true, maxCount: 3, costMoney: 60, costFood: 20 },
    { id: 'archerBarracks', enabled: true, maxCount: 3, costMoney: 60, costFood: 20 },
    { id: 'cavalryBarracks', enabled: true, maxCount: 3, costMoney: 60, costFood: 20 },
  ],
};

test('a lord with followers demolishes a field before building a missing barracks', () => {
  const issue = lordBarracksIssue({
    rules: barracksRules,
    resources: {
      self: {
        cities: [{ id: 'c0', isMain: true, buildingCount: 2, resources: { money: 200, food: 200 } }],
        buildings: {
          completed: [
            { id: 'field', cityId: 'c0' },
            { id: 'barracks', cityId: 'c0' },
          ],
          pending: [],
        },
      },
    },
  }, { late: true, split: true, isLord: true, hasFollowers: true, member: false });
  assert.equal(issue.command, 'demolish-building');
  assert.equal(issue.args.id, 'field');
  assert.equal(issue.args.cityId, 'c0');
});

test('a lord builds the missing barracks type when a slot is free', () => {
  const issue = lordBarracksIssue({
    rules: barracksRules,
    resources: {
      self: {
        cities: [{ id: 'c0', isMain: true, buildingCount: 1, resources: { money: 200, food: 200 } }],
        buildings: { completed: [{ id: 'barracks', cityId: 'c0' }], pending: [] },
      },
    },
  }, { late: true, split: true, isLord: true, hasFollowers: true, member: false });
  assert.equal(issue.command, 'build');
  assert.equal(issue.args.id, 'archerBarracks');
});

test('vassals do not demolish fields for barracks', () => {
  const issue = lordBarracksIssue({
    rules: barracksRules,
    resources: {
      self: {
        cities: [{ id: 'c0', isMain: true, buildingCount: 1, resources: { money: 200, food: 200 } }],
        buildings: { completed: [{ id: 'field', cityId: 'c0' }], pending: [] },
      },
    },
  }, { late: true, split: true, isLord: false, hasFollowers: false, member: true });
  assert.equal(issue, null);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run from `server\`:

```powershell
node --test botLate.test.js
```

Expected: FAIL，`lordBarracksIssue` 不是函数。

- [ ] **Step 3: Write minimal implementation**

在 `server/botLate.js` 追加：

```javascript
const BARRACKS = ['barracks', 'archerBarracks', 'cavalryBarracks'];

function buildingDef(facts, id) {
  return ((facts && facts.rules && facts.rules.buildings) || []).find((row) => row && row.id === id && row.enabled !== false) || null;
}

function completedOf(facts, cityId) {
  const rows = facts && facts.resources && facts.resources.self && facts.resources.self.buildings
    && facts.resources.self.buildings.completed;
  return (Array.isArray(rows) ? rows : []).filter((row) => row && String(row.cityId || cityId) === String(cityId));
}

export function lordBarracksIssue(facts, late) {
  if (!late || !late.late || !late.split || !late.isLord || !late.hasFollowers || late.member) return null;
  const cities = (facts && facts.resources && facts.resources.self && facts.resources.self.cities) || [];
  const city = cities.find((row) => row && row.isMain) || cities[0];
  if (!city || !city.id) return null;
  const built = completedOf(facts, city.id);
  const victim = built.find((row) => row && row.id && !BARRACKS.includes(row.id));
  if (victim) {
    return {
      branch: 'build',
      command: 'demolish-building',
      args: { id: victim.id, cityId: city.id },
      title: '拆除改建',
    };
  }
  const limit = Math.max(0, Math.floor(Number(facts && facts.rules && facts.rules.buildingLimit) || 0));
  const used = Math.max(built.length, Math.floor(Number(city.buildingCount) || 0));
  if (limit > 0 && used >= limit) return null;
  const money = cityAmount(city, 'money');
  const food = cityAmount(city, 'food');
  const missing = BARRACKS
    .map((id) => ({ id, count: built.filter((row) => row.id === id).length, def: buildingDef(facts, id) }))
    .filter((row) => row.def && (row.def.maxCount <= 0 || row.count < row.def.maxCount))
    .sort((a, b) => a.count - b.count || BARRACKS.indexOf(a.id) - BARRACKS.indexOf(b.id));
  const next = missing[0];
  if (!next) return null;
  if (money < next.def.costMoney || food < next.def.costFood) return null;
  return {
    branch: 'build',
    command: 'build',
    args: { cityId: city.id, id: next.id, qty: 1 },
    title: '改建兵营',
  };
}
```

`assembleBotThink` 在非保命时：

```javascript
    const rebuild = lordBarracksIssue(facts, late);
    if (rebuild) issues.push(rebuild);
```

钱粮不够时函数返回 `null`，等盟友运到后再建。保命分支不调用它。

- [ ] **Step 4: Run test to verify it passes**

Run from `server\`:

```powershell
node --test botLate.test.js
```

Expected: PASS

---

### Task 8: 回归后期结盟、分工和开关

**Files:**
- Test: `server/botConfig.test.js`
- Test: `server/botLate.test.js`
- Test: `server/botFacts.test.js`
- Test: `server/botSeat.test.js`
- Test: `server/botScore.js` 经由 `server/botThink.test.js`
- Test: `server/botActions.test.js`
- Test: `server/botCommand.test.js`
- Test: `client/js/botAdminTabsUi.test.js`

**Interfaces:**
- Consumes: Task 1 到 Task 7 的行为
- Produces: 回归通过的记录。不提交。

- [ ] **Step 1: Add the combined think test**

在 `server/botThink.test.js` 追加一例：后期、可分工打开、自己是附庸、主城有多余的钱。断言 `issues` 含有指向领主主城的 `transport-resource`，且没有攻打最高城的 `attack`。再把 `weights.late.allowSplit` 设为 0，断言没有这条运输。

同一文件再确认：`facts` 里即使给其他玩家写了 `resources.money`，运输数量仍只按自己城的存量计算。再放一座 `factionRootId` 与自己相同的邻城，断言后期不会对这座城发出 `attack`。主城破城选择不在本计划里改，`botCommand.test.js` 里原有的主城劫掠或附庸测试必须继续通过。

- [ ] **Step 2: Run the new think test and fix failures**

Run from `server\`:

```powershell
node --test botThink.test.js
```

Expected: PASS

- [ ] **Step 3: Run the regression files one at a time**

Run from `server\`, one command at a time:

```powershell
node --test botConfig.test.js
node --test botLate.test.js
node --test botFacts.test.js
node --test botSeat.test.js
node --test botActions.test.js
node --test botThink.test.js
node --test botCommand.test.js
```

Expected: 每个文件都 PASS。

Run from the repo root:

```powershell
node --test client/js/botAdminTabsUi.test.js
```

Expected: PASS

- [ ] **Step 4: Recheck the admin switches**

再次打开本地管理后台「机器人」→「共用」，确认「可结盟」「可分工」仍在，默认勾选。不要保存，不要点「恢复默认」，不要改「默认方案test」。

本地服务要等用户要求重启后，新的思考逻辑才会进入正在进行的对局。已经入座的机器人继续使用入座时抄走的开关。
