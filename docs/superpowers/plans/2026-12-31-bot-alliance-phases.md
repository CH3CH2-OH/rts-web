# 机器人结盟、转内阁与入盟后协作 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 争霸局里去掉后期判定，改按第一条领主关系和自己是否入盟决定攻城、结盟、转内阁和入盟后协作。

**Architecture:** 把 `server/botLate.js` 里的后期判定改成三阶段状态：场上有没有领主关系、自己有没有入盟、当天是否掷中寻求结盟。打分、意图、计划和发指令都改读这个状态。转内阁、运粮、改兵营仍放在同一纯模块。后台共用页去掉「后期」文案，决策模型区块增加「未结盟时寻求结盟概率」。

**Tech Stack:** Node.js ES modules、`node:test`、现有 `botThink.js` / `botScore.js` / `botActions.js` / `botConfig.js` / `botLate.js` / `features/bots.js`、管理后台 `client/admin/admin.js`。

## Global Constraints

- 规格是 `docs/superpowers/specs/2026-12-31-bot-late-alliance-design.md`。
- 游戏称呼是领主，文案和注释都不用宗主。
- 不再定义后期。争霸局只看：场上有没有第一条领主关系，以及自己有没有入盟。
- 还没有第一条关系时优先攻城；每天按「未结盟时寻求结盟概率」决定是否改为寻求结盟。默认 5，范围 0 到 100。同一天、同一名机器人只取一次结果。
- 出现第一条关系后，还没入盟的机器人寻求结盟。已经入盟后打未归己方的最高城或过渡城。
- 可结盟默认开。关掉后不主动结盟，也不为结盟回应。城破收附仍照旧。
- 可分工默认开。打开后，入盟后才转内阁、运钱粮、由领主改兵营。关掉后不转内阁，也不协作运粮改兵营。
- 可结盟关闭、可分工打开时，只有已经因城破成为同一势力的机器人按分工协作和转内阁。
- 已经是附庸或内阁时，不向别人另结新盟。背弃过自己的人拒绝。同一势力的城不打。
- 内阁上限用现有 `cabinetMax`，缺省 3。0 表示不能设置内阁。
- 运输目的地必须是领主主城。每座城留下按当前招兵单价足够招 3 人的钱或粮。
- 不读别人城里的隐藏钱、粮、兵。`relations` 上若带着别人的钱粮兵，决策不得使用。未探明守军不读。
- 粮不够撑过保命天数时，保命先于结盟、转内阁、运输和改建。
- 已经入座的机器人用入座时抄走的开关和概率。不重置「默认方案test」。不改测试服务器。不提交，除非用户明确要求。
- `server/index.js` 不新增玩法函数。功能模块之间不互相 import。
- 测试在 PowerShell 里一条一条跑。服务端测试的工作目录是 `server\`。客户端测试从仓库根目录跑。需要房间状态的测试用 `RTS_DATA_DIR` 指到临时目录。
- 界面改完后，用浏览器打开本地管理后台「机器人」→「共用」，核对「可结盟」「可分工」仍在、页面不再出现「后期」「后期协作」，「决策模型」里能看见「未结盟时寻求结盟概率」，默认 5。不要点保存，除非只为确认能改再改回并放弃未保存修改。

## File Structure

- Modify: `server/botConfig.js` — `late` 增加 `seekRate: 5`；错误文案不再写「后期」。
- Modify: `server/botLate.js` — `botLateState` 改为三阶段状态；增加当天结盟掷点和转内阁步骤。保留领主身份、结盟对象、最高城目标、运粮、改兵营。
- Modify: `server/botLate.test.js` — 改掉后期判定测试，补上三阶段、掷点和转内阁。
- Modify: `server/features/bots.js` — 事实层补上是否内阁、内阁空席、场上有没有领主关系。
- Modify: `server/botScore.js` — 按三阶段抬攻城或结盟分，不再看 `late.late`。
- Modify: `server/botIntent.js`、`server/botPlan.js`、`server/botThink.js` — 入盟后才走最高城、禁止顺手出征、成员不主攻最高城；转内阁先于普通出征。
- Modify: `server/botActions.js` — 结盟对象在寻求结盟阶段使用；内阁申请在有空席时同意。
- Modify: `client/admin/admin.js`、`client/admin/index.html`、`client/js/botAdminTabsUi.test.js` — 去掉后期文案，决策模型增加概率。
- Test: `server/botConfig.test.js`、`server/botFacts.test.js`、`server/botSeat.test.js`、`server/botThink.test.js`、`server/botActions.test.js`。

内部仍可把共用配置存在 `weights.late`，避免已入座机器人丢开关。界面、日志说明和思考结果不再出现「后期」「后期协作」。`query.lateTarget`、`query.lateAssault` 可继续作为内部字段，但赋值条件改为「自己已经入盟」，不再看无主邻城。

---

### Task 1: 共用配置增加寻求结盟概率

**Files:**
- Modify: `server/botConfig.js`
- Modify: `client/admin/admin.js`
- Test: `server/botConfig.test.js`
- Test: `server/botSeat.test.js`

**Interfaces:**
- Consumes: 现有 `defaultBotLateConfig()`、`readBotLateConfig(raw)`、`normalizeBotConfig(body)`
- Produces:
  - `defaultBotLateConfig()` 返回 `{ allowAlly: 1, allowSplit: 1, seekRate: 5 }`
  - `readBotLateConfig` 接受 `seekRate` 为 0 到 100 的整数；缺省 5
  - 入座抄走的 `botWeightConfig.late.seekRate` 为 5

- [ ] **Step 1: Write the failing test**

把 `server/botConfig.test.js` 里现有的 `late switches default on and reject values outside 0 or 1` 改成：

```javascript
test('alliance switches default on and seek rate defaults to 5', async () => {
  const { defaultBotLateConfig, defaultBotConfig, normalizeBotConfig, readBotLateConfig } = await import('./botConfig.js');
  assert.deepEqual(defaultBotLateConfig(), { allowAlly: 1, allowSplit: 1, seekRate: 5 });
  assert.equal(defaultBotConfig().late.seekRate, 5);
  const parsed = normalizeBotConfig({ daily: { maxActions: 3 } });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.config.late.allowAlly, 1);
  assert.equal(parsed.config.late.allowSplit, 1);
  assert.equal(parsed.config.late.seekRate, 5);
  const off = readBotLateConfig({ allowAlly: 0, allowSplit: 0, seekRate: 0 });
  assert.equal(off.ok, true);
  assert.equal(off.config.seekRate, 0);
  const bad = readBotLateConfig({ seekRate: 101 });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /寻求结盟概率/);
});
```

在 `server/botSeat.test.js` 现有入座断言后追加：

```javascript
assert.equal(bots[0].botWeightConfig.late.seekRate, 5);
```

- [ ] **Step 2: Run tests to verify they fail**

Run from `server\`:

```powershell
node --test botConfig.test.js
```

Expected: FAIL，`seekRate` 还不存在。

Run from `server\`:

```powershell
node --test botSeat.test.js
```

Expected: FAIL，入座配置没有 `seekRate`。

- [ ] **Step 3: Write minimal implementation**

`server/botConfig.js`：

```javascript
export function defaultBotLateConfig() {
  return { allowAlly: 1, allowSplit: 1, seekRate: 5 };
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
    if (value == null) return { ok: false, error: `结盟的「${label}」需要是 0 或 1` };
    next[key] = value;
  }
  if (source.seekRate != null && source.seekRate !== '') {
    const value = readPlanInt(source.seekRate, 'seekRate', 0, 100);
    if (value == null) return { ok: false, error: '未结盟时寻求结盟概率需要是 0 到 100 的整数' };
    next.seekRate = value;
  }
  return { ok: true, config: next };
}
```

`client/admin/admin.js` 的 `botDefaultWeights()` 把 `late` 改成 `{ allowAlly: 1, allowSplit: 1, seekRate: 5 }`。`botEnsureWeights()` 在现有开关校正后追加：

```javascript
  const seekRate = Math.round(Number(botAdmin.weights.late.seekRate));
  botAdmin.weights.late.seekRate = Number.isFinite(seekRate) ? Math.max(0, Math.min(100, seekRate)) : 5;
```

- [ ] **Step 4: Run tests to verify they pass**

Run from `server\`:

```powershell
node --test botConfig.test.js
```

Expected: PASS

Run from `server\`:

```powershell
node --test botSeat.test.js
```

Expected: PASS

---

### Task 2: 共用页去掉后期文案并加上概率

**Files:**
- Modify: `client/admin/admin.js`
- Modify: `client/admin/index.html`
- Test: `client/js/botAdminTabsUi.test.js`

**Interfaces:**
- Consumes: Task 1 的 `weights.late.seekRate`
- Produces: 共用页「结盟」开关；共用页「决策模型」里的「未结盟时寻求结盟概率」

- [ ] **Step 1: Write the failing test**

把 `client/js/botAdminTabsUi.test.js` 里 `共用页带可结盟和可分工开关` 改成：

```javascript
test('共用页带可结盟、可分工和寻求结盟概率，且不再写后期', () => {
  assert.match(adminJs, /可结盟/);
  assert.match(adminJs, /可分工/);
  assert.match(adminJs, /未结盟时寻求结盟概率/);
  assert.match(adminJs, /seekRate/);
  assert.match(adminJs, /决策模型/);
  assert.doesNotMatch(adminJs, /后期协作/);
  assert.doesNotMatch(adminJs, /后期开关/);
  assert.match(adminHtml, /可结盟/);
  assert.match(adminHtml, /可分工/);
  assert.match(adminHtml, /未结盟时寻求结盟概率/);
  assert.doesNotMatch(adminHtml, /后期协作/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run from repo root:

```powershell
node --test client/js/botAdminTabsUi.test.js
```

Expected: FAIL，页面还没有概率，并且仍有「后期协作」。

- [ ] **Step 3: Write minimal implementation**

`client/admin/index.html` 机器人页说明改成：

```html
<p class="hint">名单、共用、动作对照分开配置。名单决定每名机器人的名字和风格。共用页同时改每天上限、计划层、主城破城的阈值和因素权重、可结盟、可分工、未结盟时寻求结盟概率，以及三档风格默认值。已经入座的机器人仍用入座时抄走的那一份。</p>
```

`renderBotDailyPanel()` 的 hint 改成：

```javascript
hint.textContent = '之后入座的机器人都用这个每天最多指令、计划层、主城破城、结盟开关和三档风格。';
```

`renderBotLateFields` 的标题改成 `结盟`。在 `renderBotDailyPanel()` 里、`renderBotStyleDefaults` 之前追加决策模型区块：

```javascript
function renderBotSeekRateField(weights) {
  const wrap = document.createElement('div');
  wrap.className = 'bot-style-defaults';
  const title = document.createElement('h4');
  title.textContent = '决策模型';
  wrap.append(title);
  const input = document.createElement('input');
  input.type = 'number';
  input.min = '0';
  input.max = '100';
  input.step = '1';
  input.value = String(weights.late.seekRate);
  input.addEventListener('change', () => {
    const value = Math.round(Number(input.value));
    weights.late.seekRate = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 5;
    input.value = String(weights.late.seekRate);
    botMarkDirty();
  });
  wrap.append(botLabeled('未结盟时寻求结盟概率', input));
  return wrap;
}
```

`renderBotDailyPanel()` 改为：

```javascript
  panel.append(renderBotLateFields(weights));
  panel.append(renderBotBreakFields(weights));
  panel.append(renderBotSeekRateField(weights));
  panel.append(renderBotStyleDefaults(weights));
```

- [ ] **Step 4: Run test to verify it passes**

Run from repo root:

```powershell
node --test client/js/botAdminTabsUi.test.js
```

Expected: PASS

- [ ] **Step 5: Check the admin page in the browser**

打开本地管理后台，进入「机器人」→「共用」。确认能看见「可结盟」「可分工」「结盟」「决策模型」「未结盟时寻求结盟概率」，默认 5，页面上没有「后期」「后期协作」。不要点保存。

---

### Task 3: 用三阶段替换后期判定

**Files:**
- Modify: `server/botLate.js`
- Test: `server/botLate.test.js`

**Interfaces:**
- Consumes: `facts.victory.roomMode`、`facts.diplomacy.relations`、`weights.late`
- Produces: `botLateState({ facts, query, weights, selfId, day })` 返回：
  - `hegemony`、`anyRelation`、`joined`、`seekAlly`、`preferAttack`、`assault`
  - 原有 `allowAlly`、`allowSplit`、`isLord`、`lordId`、`lordMainCityId`、`hasFollowers`、`member`、`split`
  - `late` 不再表示后期；为避免旧测试误用，改为 `late: false` 或删除该字段。本计划删除 `late`，后续任务全部改读 `assault` / `seekAlly` / `preferAttack`
  - `seekAllyDayRoll(selfId, day)` 返回 0 到 99

- [ ] **Step 1: Write the failing test**

把 `server/botLate.test.js` 第一个测试换成：

```javascript
test('hegemony phases follow the first relation and whether the bot has joined', () => {
  const open = botLateState({
    facts: facts(),
    query: { neighbors: [{ id: 'n1', neutral: true, attackable: true }] },
    weights: { late: { allowAlly: 1, allowSplit: 1, seekRate: 0 } },
    selfId: 'B1',
    day: 4,
  });
  assert.equal(open.hegemony, true);
  assert.equal(open.anyRelation, false);
  assert.equal(open.joined, false);
  assert.equal(open.preferAttack, true);
  assert.equal(open.seekAlly, false);
  assert.equal(open.assault, false);

  const seen = botLateState({
    facts: facts({ relations: [{ lordId: 'B8', vassalId: 'B9' }] }),
    query: { neighbors: [{ id: 'n1', neutral: true, attackable: true }] },
    weights: { late: { allowAlly: 1, allowSplit: 1, seekRate: 0 } },
    selfId: 'B1',
    day: 4,
  });
  assert.equal(seen.anyRelation, true);
  assert.equal(seen.joined, false);
  assert.equal(seen.seekAlly, true);
  assert.equal(seen.preferAttack, false);
  assert.equal(seen.assault, false);

  const joined = botLateState({
    facts: facts({ relations: [{ lordId: 'B2', vassalId: 'B1' }] }),
    query: { neighbors: [] },
    weights: { late: { allowAlly: 1, allowSplit: 1, seekRate: 5 } },
    selfId: 'B1',
    day: 4,
  });
  assert.equal(joined.joined, true);
  assert.equal(joined.assault, true);
  assert.equal(joined.seekAlly, false);

  const endless = botLateState({
    facts: facts({ facts: { victory: { roomMode: 'endless' } } }),
    query: { neighbors: [] },
    weights: { late: { allowAlly: 1, allowSplit: 1, seekRate: 100 } },
    selfId: 'B1',
    day: 4,
  });
  assert.equal(endless.hegemony, false);
  assert.equal(endless.preferAttack, false);
  assert.equal(endless.seekAlly, false);
  assert.equal(endless.assault, false);
});

test('seek roll is stable for the same bot and day', () => {
  assert.equal(seekAllyDayRoll('B1', 4), seekAllyDayRoll('B1', 4));
  const always = botLateState({
    facts: facts(),
    query: {},
    weights: { late: { allowAlly: 1, allowSplit: 1, seekRate: 100 } },
    selfId: 'B1',
    day: 4,
  });
  assert.equal(always.seekAlly, true);
  assert.equal(always.preferAttack, false);
});
```

测试文件顶部改成：

```javascript
import { botLateState, pickLateAllyTarget, lateAttackTarget, lordHaulIssue, lordBarracksIssue, seekAllyDayRoll } from './botLate.js';
```

保留「a vassal is not the lord」测试，但断言改为 `state.joined === true`、`state.split === false`，不再断言后期。

- [ ] **Step 2: Run test to verify it fails**

Run from `server\`:

```powershell
node --test botLate.test.js
```

Expected: FAIL，还在用无主邻城判断后期。

- [ ] **Step 3: Write minimal implementation**

在 `server/botLate.js` 增加：

```javascript
export function seekAllyDayRoll(selfId, day) {
  const text = `${selfId || ''}:${Math.max(0, Math.floor(Number(day) || 0))}`;
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = (hash * 33 + text.charCodeAt(i)) >>> 0;
  return hash % 100;
}
```

把 `botLateState` 改成：

```javascript
export function botLateState({ facts, query, weights, selfId, day } = {}) {
  const cfg = lateConfig(weights);
  const role = factionRole(facts);
  const roomMode = facts && facts.victory ? facts.victory.roomMode : '';
  const hegemony = roomMode === 'hegemony';
  const relations = relationsOf(facts);
  const anyRelation = relations.length > 0;
  const joined = !!(role.member || role.hasFollowers);
  const allowAlly = cfg.allowAlly !== 0;
  const allowSplit = cfg.allowSplit !== 0;
  const seekRate = Math.max(0, Math.min(100, Math.floor(Number(cfg.seekRate) || 0)));
  const id = selfId || selfIdOf(facts);
  const today = day != null ? day : (facts && facts.resources && facts.resources.day);
  const rolled = seekRate >= 100 || (seekRate > 0 && seekAllyDayRoll(id, today) < seekRate);
  const preferAttack = hegemony && !anyRelation && !joined && !(allowAlly && rolled);
  const seekAlly = hegemony && allowAlly && !joined && (anyRelation || (!anyRelation && rolled));
  const assault = hegemony && joined;
  return {
    hegemony,
    anyRelation,
    joined,
    preferAttack,
    seekAlly,
    assault,
    allowAlly,
    allowSplit,
    seekRate,
    ...role,
    split: allowSplit && joined,
  };
}
```

`query` 可以留在参数里，本函数不再用无主邻城判断阶段。

- [ ] **Step 4: Run test to verify it passes**

Run from `server\`:

```powershell
node --test botLate.test.js
```

Expected: PASS。运粮和改兵营测试若仍传 `late: true`，先改成 `joined: true` 或只保留 `split` / `isLord` 条件；`lordBarracksIssue` 下一步改为看 `joined` 而不是 `late`。

同步改 `lordBarracksIssue` 开头：

```javascript
  if (!late || !late.joined || !late.split || !late.isLord || !late.hasFollowers || late.member) return null;
```

并把 `botLate.test.js` 里兵营用例的 `{ late: true, ... }` 改成 `{ joined: true, ... }`。

再跑一次 `node --test botLate.test.js`，Expected: PASS。

---

### Task 4: 事实层补上内阁空席和第一条关系

**Files:**
- Modify: `server/botLate.js`
- Modify: `server/features/bots.js`
- Test: `server/botFacts.test.js`

**Interfaces:**
- Consumes: `facts.diplomacy.relations`、`facts.diplomacy.costs.cabinetMax`
- Produces: `factionRole(facts)` 增加 `cabinet`、`cabinetOpen`、`anyRelation`、`promoteVassalId`
  - `cabinet`：自己是不是内阁
  - `cabinetOpen`：自己当领主时是否还有空席；自己是附庸时看领主是否还有空席
  - `anyRelation`：`relations.length > 0`
  - `promoteVassalId`：自己是领主时，第一名还不是内阁的附庸 id；没有则 `''`

- [ ] **Step 1: Write the failing test**

在 `server/botFacts.test.js` 的 faction 测试后追加：

```javascript
test('faction facts expose cabinet seats without copying hidden stock', () => {
  const room = { id: 'bot-cabinet-facts', origin: '', state: createRoomState() };
  rooms.set(room.id, room);
  const previous = {
    visibleResourceFacts: api.visibleResourceFacts,
    relationsPayload: api.relationsPayload,
    vassalCostsFor: api.vassalCostsFor,
    marchStatePayload: api.marchStatePayload,
  };
  api.marchStatePayload = () => ({ marches: [], battles: [], bridges: [], fortresses: [], estates: [], serverNow: 1 });
  api.visibleResourceFacts = () => ({
    day: 2,
    players: [
      { id: 'B1', cities: [{ id: 'c0', isMain: true }] },
      { id: 'B2', cities: [{ id: 'c2', isMain: true }] },
    ],
    self: { id: 'B1', cities: [{ id: 'c0', isMain: true }] },
  });
  api.vassalCostsFor = () => ({ cabinetMax: 3 });
  api.relationsPayload = () => ([{
    lordId: 'B1', lordUid: -1, vassalId: 'B2', vassalUid: -2,
    money: 777, food: 666, troops: 555, cabinet: false,
  }]);
  try {
    inRoom(room, () => {
      room.state.players.set(-1, { uid: -1, id: 'B1', role: 'player', bot: true });
      const facts = collectBotFacts(-1);
      assert.equal(facts.faction.hasFollowers, true);
      assert.equal(facts.faction.anyRelation, true);
      assert.equal(facts.faction.cabinetOpen, true);
      assert.equal(facts.faction.promoteVassalId, 'B2');
      assert.equal(Object.prototype.hasOwnProperty.call(facts.faction, 'money'), false);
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
$env:RTS_DATA_DIR = Join-Path $env:TEMP ('rts-bot-facts-' + [guid]::NewGuid().ToString('n'))
node --test botFacts.test.js
```

Expected: FAIL，`cabinetOpen` 还不存在。

- [ ] **Step 3: Write minimal implementation**

`factionRole` 增加内阁计算。只读 `lordId`、`vassalId`、`cabinet`，不读 `money` / `food` / `troops`：

```javascript
export function factionRole(facts) {
  const selfId = selfIdOf(facts);
  const rows = relationsOf(facts);
  const mine = rows.find((row) => row && asId(row.vassalId) === selfId) || null;
  const lordId = mine && mine.lordId ? asId(mine.lordId) : selfId;
  const followers = rows.filter((row) => row && asId(row.lordId) === selfId);
  const cabinetMax = Math.max(0, Math.floor(Number(facts && facts.diplomacy && facts.diplomacy.costs && facts.diplomacy.costs.cabinetMax) || 0));
  const lordCabinetCount = rows.filter((row) => row && asId(row.lordId) === lordId && row.cabinet === true).length;
  const promote = followers.find((row) => row && row.cabinet !== true);
  return {
    isLord: !mine,
    lordId,
    lordMainCityId: mainCityIdOf(facts, lordId),
    hasFollowers: followers.length > 0,
    member: !!mine,
    cabinet: !!(mine && mine.cabinet === true),
    anyRelation: rows.length > 0,
    cabinetOpen: cabinetMax > 0 && lordCabinetCount < cabinetMax,
    promoteVassalId: !mine && promote && promote.vassalId ? asId(promote.vassalId) : '',
  };
}
```

`collectBotFacts` 继续把 `factionRole(...)` 写入 `facts.faction`。`botLateState` 展开 `role` 后，这些字段会一起返回。

- [ ] **Step 4: Run test to verify it passes**

Run from `server\`:

```powershell
$env:RTS_DATA_DIR = Join-Path $env:TEMP ('rts-bot-facts-' + [guid]::NewGuid().ToString('n'))
node --test botFacts.test.js
```

Expected: PASS

---

### Task 5: 按三阶段给攻城和结盟打分

**Files:**
- Modify: `server/botScore.js`
- Modify: `server/botThink.js`
- Test: `server/botThink.test.js`

**Interfaces:**
- Consumes: Task 3 的 `preferAttack`、`seekAlly`、`assault`、`allowAlly`、`joined`
- Produces: `scoreBotGoals` 在 `preferAttack` 时把攻城或探明抬到至少 90；在 `seekAlly` 时把求盟或回应抬到至少 90；在 `assault` 且最高城已探明能打下时仍把攻城抬到 96

- [ ] **Step 1: Write the failing test**

改 `server/botThink.test.js` 的 `lateWorld`：保持无主邻城不出现也可以，但默认 `diplomacy.relations` 为空。把后期结盟测试换成：

```javascript
test('before the first relation a steady bot prefers attack when seek rate is 0', () => {
  const sample = lateWorld();
  const result = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 3,
    style: 'steady',
    weights: { late: { allowAlly: 1, allowSplit: 1, seekRate: 0 }, styles: { steady: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 } } },
  });
  assert.equal(result.picked.id === 'attack' || result.picked.id === 'probe', true);
});

test('before the first relation seek rate 100 prefers alliance', () => {
  const sample = lateWorld();
  const result = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 3,
    style: 'steady',
    weights: { late: { allowAlly: 1, allowSplit: 1, seekRate: 100 }, styles: { steady: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 } } },
  });
  assert.equal(result.picked.id === 'ally' || result.picked.id === 'reply', true);
});

test('after the first relation an unjoined bot prefers alliance', () => {
  const sample = lateWorld();
  sample.facts.diplomacy.relations = [{ lordId: 'B8', vassalId: 'B9' }];
  const result = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 3,
    style: 'steady',
    weights: { late: { allowAlly: 1, allowSplit: 1, seekRate: 0 }, styles: { steady: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 } } },
  });
  assert.equal(result.picked.id === 'ally' || result.picked.id === 'reply', true);
});

test('allowAlly off does not pick alliance after the first relation', () => {
  const sample = lateWorld();
  sample.facts.diplomacy.relations = [{ lordId: 'B8', vassalId: 'B9' }];
  const result = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 3,
    style: 'steady',
    weights: { late: { allowAlly: 0, allowSplit: 1, seekRate: 100 }, styles: { steady: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 } } },
  });
  assert.equal(result.picked.id === 'ally' || result.picked.id === 'reply', false);
});
```

`assembleBotThink` 必须把 `selfId` 和当天传给 `botLateState`。

- [ ] **Step 2: Run test to verify it fails**

Run from `server\`:

```powershell
node --test botThink.test.js
```

Expected: FAIL，求稳仍选补粮，或仍按旧后期条件结盟。

- [ ] **Step 3: Write minimal implementation**

`assembleBotThink`：

```javascript
  const day = facts && facts.resources && facts.resources.day;
  const late = botLateState({ facts, query, weights, selfId, day });
  if (late.assault) query.lateTarget = lateAttackTarget(query, map);
  if (late.assault && (!late.allowSplit || late.isLord)) query.lateAssault = true;
```

`scoreBotGoals` 把 `lateOn` 换成三阶段：

```javascript
  const assault = !!(late && late.assault);
  const preferAttack = !!(late && late.preferAttack);
  const seekAlly = !!(late && late.seekAlly);
  const canAlly = !late || late.allowAlly !== false;
```

在 farm / recruit 之后、原攻城打分之后：

```javascript
  if (preferAttack) {
    const attack = goals.find((goal) => goal.id === 'attack' || goal.id === 'probe' || goal.id === 'chip');
    if (attack) attack.score = Math.max(attack.score, 90);
    else if (city) pushGoal(goals, probeOrAttackId, 90, '优先攻城');
  }
```

若焦点城未知，现有逻辑会推 `probe`；优先攻城时把已有的 `probe`/`attack`/`chip` 抬到 90。没有可打邻城时不强行造一条攻城目标。

结盟段改成：

```javascript
  if (canAlly && (!late || !late.joined)) {
    const requests = (facts && facts.diplomacy && facts.diplomacy.requests) || [];
    const incoming = requests.find((row) => row && row.role === 'incoming');
    if (incoming) {
      const adjust = memoryScoreAdjust(memory, incoming.fromId, day);
      let reply = tilts.ally + adjust + pressure / 4;
      if (seekAlly) reply = Math.max(reply, 90);
      pushGoal(goals, 'reply', reply, '回应结盟');
    } else if (!late || !late.member) {
      ...
      if (seekAlly) ally = Math.max(ally, 90);
      pushGoal(goals, 'ally', ally, '求盟');
    }
  }
```

最高城能打下时的 96 分，把 `lateOn` 改成 `assault`。

- [ ] **Step 4: Run test to verify it passes**

Run from `server\`:

```powershell
node --test botThink.test.js
```

Expected: 本任务新增的四条 PASS。旧的后期测试若仍失败，留到 Task 6 一起改。

---

### Task 6: 入盟后打最高城，未入盟时不再走后期攻城

**Files:**
- Modify: `server/botIntent.js`
- Modify: `server/botPlan.js`
- Modify: `server/botThink.js`
- Test: `server/botThink.test.js`

**Interfaces:**
- Consumes: `late.assault`、`query.lateTarget`、`query.lateAssault`
- Produces: 入盟后意图指向最高城或过渡城；入盟后选了补粮或补兵不再顺手出征；可分工打开时成员不主攻最高城

- [ ] **Step 1: Write the failing test**

把 `botThink.test.js` 里仍按旧后期写的测试改成入盟后行为：

```javascript
test('joined caution does not lock onto a known low city when a higher neighbor can still be attacked', () => {
  const sample = lateWorld({ attackablePeak: true });
  sample.facts.diplomacy.relations = [{ lordId: 'B1', vassalId: 'B3' }];
  sample.map.cities[0].neighborIds = ['side', 'peak'];
  sample.map.cities[2].neighborIds = ['side', 'c0'];
  sample.mind.probes = { side: { known: true, ownerId: 'P9', troops: 8, infantry: 8, archer: 0, cavalry: 0 } };
  const result = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 3,
    style: 'steady',
    weights: { late: { allowAlly: 0, allowSplit: 1, seekRate: 0 }, styles: { steady: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 } } },
  });
  const focus = result.intent && result.intent.focusCityId;
  const target = result.plan && result.plan.targetId;
  const lateId = result.query && result.query.lateTarget && result.query.lateTarget.id;
  assert.equal(focus === 'peak' || target === 'peak' || lateId === 'peak', true);
});

test('joined farm does not also send an attack', () => {
  const sample = lateWorld();
  sample.facts.diplomacy.relations = [{ lordId: 'B1', vassalId: 'B3' }];
  const result = assembleBotThink({
    facts: sample.facts,
    map: sample.map,
    selfId: 'B1',
    mind: sample.mind,
    maxActions: 3,
    style: 'steady',
    weights: { late: { allowAlly: 0, allowSplit: 1, seekRate: 0 }, styles: { steady: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 } } },
  });
  assert.equal(result.issues.some((issue) => issue.command === 'attack'), false);
});
```

保留并改写 vassal haul 测试：世界里已经有 `lordId: 'B2', vassalId: 'B1'`，这就是入盟，不再依赖无主邻城消失。

- [ ] **Step 2: Run test to verify it fails**

Run from `server\`:

```powershell
node --test botThink.test.js
```

Expected: FAIL，意图和计划仍看旧的 `late.late`。

- [ ] **Step 3: Write minimal implementation**

`server/botIntent.js` 里所有 `late && late.late` 改成 `late && late.assault`。

`server/botThink.js`：

```javascript
    if (picked && (picked.id === 'ally' || picked.id === 'reply')) {
      const allyTarget = late.seekAlly ? pickLateAllyTarget(facts, map, selfId, resultMind) : null;
      issues = allianceIssues(query, facts, resultMind, scores, allyTarget);
    }
    ...
    if (late.member && late.split) {
      const haul = lordHaulIssue(facts, late);
      if (haul) issues.push(haul);
    }
    const rebuild = lordBarracksIssue(facts, late);
    if (rebuild) issues.push(rebuild);
    if (late.assault && late.member && late.split) {
      const block = new Set([query.lateTarget && query.lateTarget.id, query.lastHighest && query.lastHighest.id].filter(Boolean).map(String));
      issues = issues.filter((issue) => !(issue.command === 'attack' && issue.args && block.has(String(issue.args.cityId))));
    }
```

`server/botPlan.js` 已按 `query.lateTarget` / `query.lateAssault` 工作，只要 Task 5 改了赋值条件即可。确认 `pickedId === 'farm' || pickedId === 'recruit'` 时，入盟后仍去掉攻城步骤。

- [ ] **Step 4: Run test to verify it passes**

Run from `server\`:

```powershell
node --test botThink.test.js
```

Expected: PASS

Run from `server\`:

```powershell
node --test botLate.test.js
```

Expected: PASS

---

### Task 7: 入盟后把附庸转成内阁

**Files:**
- Modify: `server/botLate.js`
- Modify: `server/botThink.js`
- Modify: `server/botActions.js`
- Test: `server/botLate.test.js`
- Test: `server/botThink.test.js`
- Test: `server/botActions.test.js`

**Interfaces:**
- Consumes: `late.split`、`late.isLord`、`late.member`、`late.cabinet`、`late.cabinetOpen`、`late.promoteVassalId`
- Produces:
  - `cabinetPromoteIssue(late)`：领主返回 `{ command: 'vassal-cabinet', args: { vassalId } }`
  - `cabinetApplyIssue(late)`：附庸返回 `{ command: 'vassal-cabinet-apply', args: {} }`
  - 思考在保命之后、普通出征之前插入这两条
  - 领主回应内阁申请时，有空席且对方没有背弃过自己就同意

- [ ] **Step 1: Write the failing test**

`server/botLate.test.js` 追加：

```javascript
test('a lord promotes a vassal while a cabinet seat remains', () => {
  const issue = cabinetPromoteIssue({
    split: true, isLord: true, member: false, cabinetOpen: true, promoteVassalId: 'B2',
  });
  assert.equal(issue.command, 'vassal-cabinet');
  assert.equal(issue.args.vassalId, 'B2');
});

test('a vassal applies for cabinet while a seat remains', () => {
  const issue = cabinetApplyIssue({
    split: true, member: true, cabinet: false, cabinetOpen: true,
  });
  assert.equal(issue.command, 'vassal-cabinet-apply');
});

test('cabinet conversion stops when split is closed or seats are full', () => {
  assert.equal(cabinetPromoteIssue({ split: false, isLord: true, member: false, cabinetOpen: true, promoteVassalId: 'B2' }), null);
  assert.equal(cabinetApplyIssue({ split: true, member: true, cabinet: false, cabinetOpen: false }), null);
});
```

`server/botThink.test.js` 追加：领主世界里有一名非内阁附庸，断言 `issues` 含 `vassal-cabinet`；附庸世界断言含 `vassal-cabinet-apply`；`allowSplit: 0` 时两者都没有。

- [ ] **Step 2: Run tests to verify they fail**

Run from `server\`:

```powershell
node --test botLate.test.js
```

Expected: FAIL，`cabinetPromoteIssue` 未定义。

- [ ] **Step 3: Write minimal implementation**

`server/botLate.js`：

```javascript
export function cabinetPromoteIssue(late) {
  if (!late || !late.split || !late.isLord || late.member || !late.cabinetOpen || !late.promoteVassalId) return null;
  return {
    branch: 'alliance',
    command: 'vassal-cabinet',
    args: { vassalId: late.promoteVassalId },
    title: '设为内阁',
  };
}

export function cabinetApplyIssue(late) {
  if (!late || !late.split || !late.member || late.cabinet || !late.cabinetOpen) return null;
  return {
    branch: 'alliance',
    command: 'vassal-cabinet-apply',
    args: {},
    title: '申请转内阁',
  };
}
```

`assembleBotThink` 在非保命分支里、生成普通 issues 之后、haul 之前：

```javascript
    const promote = cabinetPromoteIssue(late);
    if (promote) issues.unshift(promote);
    const apply = cabinetApplyIssue(late);
    if (apply) issues.unshift(apply);
```

若当天已有同一条指令，不要重复插入。

`allianceIssues` 处理 incoming `cabinet-apply` 时：

```javascript
      args: {
        requestId: row.id,
        accept: cabinet
          ? allianceAccept(facts, mind, row.fromId, scores) && cabinetSeatOpen(facts)
          : allianceAccept(facts, mind, row.fromId, scores),
      },
```

`cabinetSeatOpen(facts)` 用 `factionRole(facts).cabinetOpen`，不要读隐藏库存。

动作对照里结盟指令补上 `vassal-cabinet`。

- [ ] **Step 4: Run tests to verify they pass**

Run from `server\`:

```powershell
node --test botLate.test.js
```

Expected: PASS

Run from `server\`:

```powershell
node --test botThink.test.js
```

Expected: PASS

Run from `server\`:

```powershell
node --test botActions.test.js
```

Expected: PASS

---

### Task 8: 回归三阶段、转内阁和开关

**Files:**
- Test: `server/botConfig.test.js`
- Test: `server/botLate.test.js`
- Test: `server/botFacts.test.js`
- Test: `server/botSeat.test.js`
- Test: `server/botThink.test.js`
- Test: `server/botActions.test.js`
- Test: `server/botCommand.test.js`
- Test: `client/js/botAdminTabsUi.test.js`

**Interfaces:**
- Consumes: Task 1 到 Task 7 的行为
- Produces: 回归通过的记录。不提交。

- [ ] **Step 1: Add the combined think test**

在 `server/botThink.test.js` 追加：自己是附庸、可分工打开、主城有多余的钱、领主还有内阁空席。断言当天发出 `vassal-cabinet-apply` 或指向领主主城的 `transport-resource`，且没有攻打最高城。再把 `allowSplit` 设为 0，断言没有转内阁，也没有这条运输。

- [ ] **Step 2: Run the regression files one at a time**

Run from `server\`:

```powershell
node --test botConfig.test.js
```

Expected: PASS

```powershell
node --test botLate.test.js
```

Expected: PASS

```powershell
$env:RTS_DATA_DIR = Join-Path $env:TEMP ('rts-bot-facts-' + [guid]::NewGuid().ToString('n'))
node --test botFacts.test.js
```

Expected: PASS

```powershell
$env:RTS_DATA_DIR = Join-Path $env:TEMP ('rts-bot-seat-' + [guid]::NewGuid().ToString('n'))
node --test botSeat.test.js
```

Expected: PASS

```powershell
node --test botThink.test.js
```

Expected: PASS

```powershell
node --test botActions.test.js
```

Expected: PASS

```powershell
node --test botCommand.test.js
```

Expected: PASS

Run from repo root:

```powershell
node --test client/js/botAdminTabsUi.test.js
```

Expected: PASS

- [ ] **Step 3: Recheck the admin page**

再次打开「机器人」→「共用」，确认没有后期文案，概率默认 5。不要保存。

- [ ] **Step 4: Restart the local service only if think code changed**

只结束本机 `node ... server/index.js`，让 `server/run-server.ps1` 在大约 5 秒后拉起。不要停计划任务，不要动测试服务器。重启后已入座机器人会用入座时抄走的配置；缺 `seekRate` 时按 5。
