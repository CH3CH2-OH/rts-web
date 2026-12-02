# 主公技能库 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把主公技能拆成独立技能库，主公只按顺序绑定技能编号，对局里每条绑定技能各自冷却和发动。

**Architecture:** 技能正文存在 `game_rules.lord_skills`。`server/lords.js` 负责默认名单、校验、迁移和按编号取出技能。`server/features/lords.js` 启动时迁移旧档，对局按编号读技能库。后台 NPC 管理加「技能库」页签。城池面板和主公详情按 `skills` 数组逐条显示。

**Tech Stack:** Node.js ES modules、`node:test`、SQLite `game_rules`、现有后台 `client/admin`、城池面板 `client/js/modules/minePanel.js`。

## Global Constraints

- 技能库和主公名单分开存。对局按编号当场从技能库取出，不把正文抄回主公。正在进行的对局也读这一份。
- 技能字段是 `id`、`name`、`type`、`effect`、`cost`、`costText`、`condition`、`cooldown`、`cooldown_text`、`icon`。`id` 是 1–9999 且库内不重复。`name` 最多 16 字，可空。`type` 是 1–16 字。`effect` 最多 200 字，可空。`cost` 是 `{ resource, amount }` 或空。资源最多 8 字，数量是 0–1000000。填了数量就要填资源。`costText` 最多 16 字。`condition` 最多 80 字，留空存 `null`。`cooldown` 是 `{ ms }` 或空，毫秒是 0–`LORD_COOLDOWN_MS_MAX`，0 或留空表示不冷却。旧的天数或秒数仍走 `lordCooldownMsOf`，一天按 10 秒。`cooldown_text` 最多 24 字。`icon` 是现有技能图的立绘编号或空字符串，地址用 `lordSkillIconUrl`。技能库最多 200 条。
- 主公去掉 `skill`，改为 `skillIds`：有序、不重复、0–8 个，每个编号必须已在技能库里。
- 启动时若主公还有 `skill` 对象：技能编号沿用主公编号，`icon` 用立绘编号（没有对应技能图则为空），`skillIds` 写成 `[原编号]`。曹操的空技能也搬。技能库已有记录时不再抽正文；主公仍带着 `skill` 且没有合法 `skillIds` 时，只补绑已有编号。
- NPC 管理加「技能库」页签，自带添加、保存、恢复默认。删除仍被主公占用的技能要拒绝，并写出主公名字。主公编辑改为按顺序选技能编号，带出名称和类型。两个「恢复默认」都把主公名单和技能库一起回到最初 31 对 31。
- 接口：`GET/PUT /api/admin/skills`，`POST /api/admin/skills/reset`。`GET /api/admin/lords` 和 `GET /api/admin/npcs` 带上主公的 `skillIds` 和当前技能库。
- 对外主公资料用 `skills` 数组，去掉摊平的 `skillName`、`skillEffect`、`skillIconUrl` 等单技能字段。每条带 `readyAt`、`readyDay`、`cooldownTotalMs`、`status`。
- 城池面板按顺序每条一张卡。被动不能点使用。点使用打开现在的确认层，内容是被点的那一条。没有技能时显示「这位主公还没有技能」。主公详情同样列出全部技能。
- `lord-skill-use` 带 `skillId`。只接受当前主公 `skillIds` 里的编号。冷却键是「房间 + 玩家 + 技能编号」。效果仍按技能名称结算。同名技能的效果状态按名字共用一份，冷却按编号分开。开局技能按绑定顺序逐条结算。
- 功能模块之间不互相 import。技能库通过 `api.lordSkillCatalog` 给后台读写。`server/index.js` 不新增模块。
- 测试在 PowerShell 里一条一条跑，不把多个文件交给同一次 `node --test`。
- 任务 1 改完校验之后，不要启动服务器，直到任务 2 把启动迁移写完。否则旧档会被存成没有技能正文的主公。

## File Structure

- Modify: `server/lords.js` — 默认技能库、主公 `skillIds`、校验、迁移、按编号取出。
- Modify: `server/lords.test.js` — 主公改为断言 `skillIds`，并测技能库校验和迁移。
- Modify: `server/lord-skills.test.js` — 技能名改从技能库读。
- Modify: `server/db/index.js` — `loadLordSkills` / `saveLordSkills`。
- Modify: `server/features/lords.js` — 启动迁移、按编号结算、分技能冷却。
- Modify: `server/features/admin.js` — 技能库接口，恢复默认同时恢复两边。
- Modify: `server/features/resources.js` — 每条技能自己的冷却和状态。
- Modify: `client/admin/index.html` — 技能库页签和面板。
- Modify: `client/admin/admin.js` — 技能库编辑，主公改为选编号。
- Modify: `client/admin/admin.css` — 技能库列表和绑定行。
- Modify: `client/hall.html` — 城池面板技能区改成列表容器。
- Modify: `client/js/modules/minePanel.js` — 多张技能卡和按编号发动。
- Modify: `client/js/modules/generals.js` — 主公详情列出全部技能。
- Modify: `client/css/style.css` — 技能卡纵向排列。

---

### Task 1: 技能库纯函数

**Files:**
- Modify: `server/lords.js`
- Modify: `server/lords.test.js`
- Modify: `server/lord-skills.test.js`
- Test: `server/lords.test.js`

**Interfaces:**
- Consumes: 现有 `skill()`、`lord()`、`text()`、`intIn()`、`optionalInt()`、`PORTRAIT_IDS`、`LORD_COOLDOWN_MS_MAX`、`lordCooldownMsOf()`、`lordSkillIconUrl()`。
- Produces:
  - `defaultLordSkillCatalog(): Array<Skill>`
  - `defaultLordCatalog(): Array<Lord>`，其中每名主公是 `{ ..., skillIds: [id] }`，没有 `skill`
  - `normalizeLordSkillCatalog(raw) => { ok: true, list } | { ok: false, error }`
  - `normalizeLordCatalog(raw, knownSkillIds) => { ok: true, list } | { ok: false, error }`。`knownSkillIds` 是 `Set<number>` 或数字数组
  - `migrateEmbeddedLordSkills(raw) => { lords, skills }`
  - `rebindLordSkillIds(lords, catalog) => { lords, changed }`
  - `lordSkillsOf(lord, catalog) => Skill[]`
  - `lordHasSkillName(skills, name) => boolean`
  - `boundSkillConflicts(lords, nextIds) => Array<{ name: string, ids: number[] }>`
  - `lordSkillReadyKey(roomId, uid, skillId) => string`
  - `openingContributions(skills) => { gains: Array<{ name, amount, token }>, shield: boolean }`
  - `Skill` 字段：`id, name, effect, cost, costText, condition, cooldown, cooldown_text, type, icon`

- [ ] **Step 1: 把主公测试改成技能编号，并写技能库失败测试**

把 `server/lords.test.js` 的 import 改为：

```js
import {
  defaultLordCatalog,
  defaultLordSkillCatalog,
  lordBackgroundUrl,
  lordFigureUrl,
  lordHasSkillName,
  lordSkillsOf,
  boundSkillConflicts,
  lordSkillReadyKey,
  migrateEmbeddedLordSkills,
  normalizeLordCatalog,
  normalizeLordSkillCatalog,
  openingContributions,
  rebindLordSkillIds,
} from './lords.js';
```

`default lords match the general sheet` 里，`list[0]` 的期望删掉 `skill`，改成 `skillIds: [1]`。后面所有 `list[n].skill` / `row.skill` 改成从技能库取：

```js
const skills = defaultLordSkillCatalog();
const skill = (id) => skills.find((row) => row.id === id);
assert.equal(skills.length, 31);
assert.equal(skill(4).cost, null);
assert.equal(skill(4).costText, '免费');
assert.deepEqual(skill(4).cooldown, { ms: 60000 });
assert.equal(skill(1).icon, 'zao-zhi');
assert.equal(skill(24).name, '汉室宗亲');
assert.deepEqual(skill(24).cost, { resource: '钱', amount: 100 });
assert.equal(skill(24).condition, '需花费100钱');
assert.deepEqual(skill(23).cost, { resource: '钱', amount: 3000 });
assert.deepEqual(skill(9).cost, { resource: '金币', amount: 1000 });
assert.equal(skill(27).name, '');
assert.equal(skill(27).effect, '');
assert.equal(skill(27).type, '主动');
assert.equal(skill(27).icon, '');
assert.match(skill(31).effect, /粮食-1000/);
assert.equal(normalizeLordCatalog(list, skills.map((row) => row.id)).ok, true);
```

`normalize keeps every configured value` 改为主公只带 `skillIds: [1]`，第二个参数是 `[1]`。断言 `parsed.list[0].skillIds` 深度等于 `[1]`，不再断言 `parsed.list[0].skill`。消耗、条件和冷却的断言移到下面的新测试。

`normalize stores cooldown as milliseconds` 和它上面那条消耗断言，改测 `normalizeLordSkillCatalog`：

```js
test('skill catalog keeps cost, condition, and cooldown milliseconds', () => {
  const parsed = normalizeLordSkillCatalog([{
    id: '8',
    name: '王霸之气',
    effect: '花费20金币，获得2点荣誉',
    type: '主动',
    condition: '',
    cooldown_text: '5天（180s）',
    costText: '',
    icon: 'liu-bei',
    cost: { resource: '金币', amount: '20' },
    cooldown: { days: '5', seconds: '' },
  }]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.list[0].id, 8);
  assert.equal(parsed.list[0].condition, null);
  assert.equal(parsed.list[0].icon, 'liu-bei');
  assert.deepEqual(parsed.list[0].cost, { resource: '金币', amount: 20 });
  assert.deepEqual(parsed.list[0].cooldown, { ms: 50000 });

  const withMs = normalizeLordSkillCatalog([{
    ...parsed.list[0],
    cooldown: { ms: '1500' },
  }]);
  assert.deepEqual(withMs.list[0].cooldown, { ms: 1500 });

  const secondsOnly = normalizeLordSkillCatalog([{
    ...parsed.list[0],
    id: 2,
    cooldown: { seconds: 12 },
  }]);
  assert.deepEqual(secondsOnly.list[0].cooldown, { ms: 12000 });

  const tooBig = normalizeLordSkillCatalog([{
    ...parsed.list[0],
    cooldown: { ms: 999999999 },
  }]);
  assert.equal(tooBig.ok, false);
  assert.match(tooBig.error, /毫秒/);
});
```

再追加：

```js
test('lord skill ids must be known, unique, and at most eight', () => {
  const base = { ...defaultLordCatalog()[0], skillIds: [1, 1] };
  assert.match(normalizeLordCatalog([base], [1]).error, /重复/);
  assert.match(normalizeLordCatalog([{ ...base, skillIds: [9] }], [1]).error, /不在技能库/);
  assert.match(normalizeLordCatalog([{ ...base, skillIds: [1, 2, 3, 4, 5, 6, 7, 8, 9] }], [1, 2, 3, 4, 5, 6, 7, 8, 9]).error, /8/);
  const ok = normalizeLordCatalog([{ ...defaultLordCatalog()[0], skillIds: [] }], []);
  assert.deepEqual(ok.list[0].skillIds, []);
});

test('embedded lord skills move into the catalog under the lord id', () => {
  const moved = migrateEmbeddedLordSkills([{
    id: 27,
    name: '曹操',
    portrait: '',
    skill: { name: '', effect: '', type: '主动', cost: null, costText: '', condition: null, cooldown: null, cooldown_text: '', },
  }]);
  assert.equal(moved.skills[0].id, 27);
  assert.equal(moved.skills[0].name, '');
  assert.equal(moved.skills[0].icon, '');
  assert.deepEqual(moved.lords[0].skillIds, [27]);
  assert.equal(moved.lords[0].skill, undefined);

  const again = rebindLordSkillIds([{ id: 27, name: '曹操', skill: { name: '忽略' }, skillIds: [] }], moved.skills);
  assert.deepEqual(again.lords[0].skillIds, [27]);
  assert.equal(again.changed, true);
  assert.equal(again.lords[0].skill, undefined);

  const skills = defaultLordSkillCatalog();
  const bound = lordSkillsOf({ skillIds: [31, 27, 31] }, skills);
  assert.deepEqual(bound.map((row) => row.id), [31, 27]);
  assert.equal(lordHasSkillName(bound, '破釜沉舟'), true);
  assert.equal(lordHasSkillName(bound, '积谷屯粮'), false);
  assert.deepEqual(boundSkillConflicts([{ name: '刘备', skillIds: [24, 25] }], [24]), [{ name: '刘备', ids: [25] }]);
  assert.equal(boundSkillConflicts([{ name: '刘备', skillIds: [24] }], [24]).length, 0);
  assert.notEqual(lordSkillReadyKey('room-1', 3, 24), lordSkillReadyKey('room-1', 3, 25));
  const opening = openingContributions([
    { name: '积谷屯粮', effect: '开局时获得200粮' },
    { name: '取之有道', effect: '开局时获得200钱' },
    { name: '据江设防', effect: '' },
  ]);
  assert.deepEqual(opening.gains, [
    { name: '积谷屯粮', amount: 200, token: '粮' },
    { name: '取之有道', amount: 200, token: '钱' },
  ]);
  assert.equal(opening.shield, true);
});
```

`server/lord-skills.test.js` 的第一测改为：

```js
import { defaultLordSkillCatalog } from './lords.js';

test('every default lord skill has a settlement class', () => {
  const names = defaultLordSkillCatalog().map((row) => row.name);
  assert.equal(names.length, 31);
  assert.deepEqual(names.filter((name) => name && classifyLordSkill(name) === 'unknown'), []);
  assert.equal(names.filter((name) => !name).length, 1);
});
```

- [ ] **Step 2: 跑测试，确认失败**

Run: `node --test server/lords.test.js`

Expected: FAIL，`defaultLordSkillCatalog` 或 `normalizeLordSkillCatalog` 未导出。

- [ ] **Step 3: 实现技能库和主公绑定**

`server/lords.js` 里 `defaultLordCatalog` 改为：

```js
export function defaultLordSkillCatalog() {
  return DEFAULT_LORDS.map((row) => {
    const skillRow = structuredClone(row.skill);
    return {
      id: row.id,
      name: skillRow.name,
      effect: skillRow.effect,
      cost: skillRow.cost,
      costText: skillRow.costText,
      condition: skillRow.condition,
      cooldown: skillRow.cooldown,
      cooldown_text: skillRow.cooldown_text,
      type: skillRow.type,
      icon: PORTRAIT_IDS.has(row.portrait) ? row.portrait : '',
    };
  });
}

export function defaultLordCatalog() {
  return DEFAULT_LORDS.map((row) => {
    const copy = structuredClone(row);
    delete copy.skill;
    copy.skillIds = [row.id];
    return copy;
  });
}
```

把现在 `normalizeLordCatalog` 里从 `const skillRow` 到 `cooldown` 组装的那段，抽成 `normalizeSkillBody(skillRow, where)`，返回 `{ ok: false, error }` 或 `{ ok: true, skill }`。`skill` 含 `name, effect, cost, costText, condition, cooldown, cooldown_text, type`。错误文案里的「技能」保留。

新增：

```js
export function normalizeLordSkillCatalog(raw) {
  if (!Array.isArray(raw)) return { ok: false, error: '技能库格式不对' };
  if (raw.length > 200) return { ok: false, error: '技能最多 200 条' };
  const seen = new Set();
  const list = [];
  for (let i = 0; i < raw.length; i += 1) {
    const row = raw[i] || {};
    const where = `第 ${i + 1} 条技能`;
    const id = intIn(row.id, 1, 9999);
    if (id === null) return { ok: false, error: `${where}的编号需为 1–9999 的整数` };
    if (seen.has(id)) return { ok: false, error: `技能编号 ${id} 重复` };
    seen.add(id);
    const body = normalizeSkillBody(row, where);
    if (!body.ok) return body;
    const icon = text(row.icon, 32);
    if (icon === null) return { ok: false, error: `${where}的图标编号最多 32 个字` };
    if (icon && !PORTRAIT_IDS.has(icon)) return { ok: false, error: `${where}的图标不存在` };
    list.push({ id, ...body.skill, icon: icon || '' });
  }
  return { ok: true, list };
}

function knownSkillIdSet(knownSkillIds) {
  if (knownSkillIds instanceof Set) return knownSkillIds;
  return new Set(Array.isArray(knownSkillIds) ? knownSkillIds.map((id) => Number(id)) : []);
}
```

`normalizeLordCatalog(raw, knownSkillIds)` 开头取 `const known = knownSkillIdSet(knownSkillIds)`。编号、名字、性别、三维、星级、立绘、备注的校验和原来一样。删掉从 `const skillRow` 到技能 `cooldown` 的整段。在 `list.push` 前换成：

```js
const rawIds = Array.isArray(row.skillIds) ? row.skillIds : [];
if (rawIds.length > 8) return { ok: false, error: `${where}最多绑定 8 个技能` };
const skillIds = [];
for (const item of rawIds) {
  const skillId = intIn(item, 1, 9999);
  if (skillId === null) return { ok: false, error: `${where}的技能编号需为 1–9999 的整数` };
  if (skillIds.includes(skillId)) return { ok: false, error: `${where}的技能编号 ${skillId} 重复` };
  if (!known.has(skillId)) return { ok: false, error: `${where}的技能编号 ${skillId} 不在技能库里` };
  skillIds.push(skillId);
}
list.push({ id, name, gender, politics, commerce, military, star, portrait, note, skillIds });
```

```js
export function migrateEmbeddedLordSkills(raw) {
  const source = Array.isArray(raw) ? raw : [];
  const skills = [];
  const lords = [];
  for (const row of source) {
    if (!row || typeof row !== 'object') continue;
    const embedded = row.skill && typeof row.skill === 'object' ? row.skill : null;
    const existing = Array.isArray(row.skillIds)
      ? row.skillIds.map((id) => Math.round(Number(id))).filter((id) => Number.isInteger(id) && id > 0)
      : [];
    const next = { ...row };
    delete next.skill;
    if (embedded && !existing.length) {
      const id = Math.round(Number(row.id) || 0);
      skills.push({
        id,
        name: embedded.name || '',
        effect: embedded.effect || '',
        cost: embedded.cost && typeof embedded.cost === 'object' ? embedded.cost : null,
        costText: embedded.costText || '',
        condition: embedded.condition ?? null,
        cooldown: embedded.cooldown && typeof embedded.cooldown === 'object' ? embedded.cooldown : null,
        cooldown_text: embedded.cooldown_text || '',
        type: embedded.type || '主动',
        icon: PORTRAIT_IDS.has(String(row.portrait || '')) ? String(row.portrait) : '',
      });
      next.skillIds = id > 0 ? [id] : [];
    } else {
      next.skillIds = existing;
    }
    lords.push(next);
  }
  return { lords, skills };
}

export function rebindLordSkillIds(lords, catalog) {
  const known = new Set((Array.isArray(catalog) ? catalog : []).map((row) => Number(row && row.id)));
  let changed = false;
  const next = (Array.isArray(lords) ? lords : []).map((row) => {
    if (!row || typeof row !== 'object') return row;
    const existing = Array.isArray(row.skillIds)
      ? row.skillIds.map((id) => Math.round(Number(id))).filter((id) => Number.isInteger(id) && id > 0)
      : [];
    const copy = { ...row };
    if (copy.skill) {
      delete copy.skill;
      changed = true;
    }
    if (!existing.length && copy.id && known.has(Number(copy.id)) && row.skill) {
      copy.skillIds = [Number(copy.id)];
      changed = true;
      return copy;
    }
    copy.skillIds = existing;
    return copy;
  });
  return { lords: next, changed };
}

export function lordSkillsOf(lord, catalog) {
  const byId = new Map((Array.isArray(catalog) ? catalog : []).map((row) => [Number(row.id), row]));
  const seen = new Set();
  const list = [];
  for (const raw of (lord && Array.isArray(lord.skillIds) ? lord.skillIds : [])) {
    const id = Number(raw);
    if (seen.has(id)) continue;
    seen.add(id);
    const skill = byId.get(id);
    if (skill) list.push(skill);
  }
  return list;
}

export function lordHasSkillName(skills, name) {
  const text = String(name || '');
  return (Array.isArray(skills) ? skills : []).some((row) => row && row.name === text);
}

export function boundSkillConflicts(lords, nextIds) {
  const known = new Set((Array.isArray(nextIds) ? nextIds : []).map((id) => Number(id)));
  const blocked = [];
  for (const lord of Array.isArray(lords) ? lords : []) {
    const used = (lord && Array.isArray(lord.skillIds) ? lord.skillIds : [])
      .map((id) => Number(id))
      .filter((id) => !known.has(id));
    if (used.length) blocked.push({ name: lord.name || '主公', ids: used });
  }
  return blocked;
}

export function lordSkillReadyKey(roomId, uid, skillId) {
  return `${roomId || ''}:${Number(uid) || 0}:${Number(skillId) || 0}`;
}

export function openingContributions(skills) {
  const gains = [];
  let shield = false;
  for (const skill of Array.isArray(skills) ? skills : []) {
    const name = skill && skill.name;
    if (name === '积谷屯粮' || name === '取之有道' || name === '揭竿而起') {
      for (const row of skillGains(skill.effect)) gains.push({ name, amount: row.amount, token: row.token });
    }
    if (name === '据江设防') shield = true;
  }
  return { gains, shield };
}
```

`server/lords.js` 从 `./lord-skills.js` 导入 `skillGains`。`openingContributions` 用它拆效果文案。

`normalizeSkillBody` 的 `where` 已经包含「第 N 条技能」或「第 N 名主公」。技能库调用时传入 `第 ${i + 1} 条技能`。原主公路径不再调用它。

- [ ] **Step 4: 跑测试**

Run: `node --test server/lords.test.js`

Expected: PASS

Run: `node --test server/lord-skills.test.js`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/lords.js server/lords.test.js server/lord-skills.test.js
git commit -m "feat: split lord skills into a catalog"
```

---

### Task 2: 存档和启动迁移

**Files:**
- Modify: `server/db/index.js:719-736`
- Modify: `server/features/lords.js:1-56` 和 `publishBinding('lordCatalog'...)`
- Test: 任务 1 的纯函数已覆盖迁移。本任务用 `node --check` 确认能加载。

**Interfaces:**
- Consumes: `defaultLordSkillCatalog`、`normalizeLordSkillCatalog`、`normalizeLordCatalog`、`migrateEmbeddedLordSkills`、`rebindLordSkillIds`。
- Produces: `loadLordSkills()`、`saveLordSkills(payload)`。`api.lordSkillCatalog` 可读可写。启动后主公记录只有 `skillIds`。

- [ ] **Step 1: 加上技能库存取**

在 `server/db/index.js` 的 `saveLords` 后面加：

```js
export function loadLordSkills() {
  const row = db.prepare("SELECT payload FROM game_rules WHERE scope = 'lord_skills'").get();
  if (!row) return null;
  try {
    return JSON.parse(row.payload);
  } catch {
    return null;
  }
}

export function saveLordSkills(payload) {
  const body = Array.isArray(payload) ? payload : [];
  db.prepare('INSERT OR REPLACE INTO game_rules (scope, payload) VALUES (?, ?)').run(
    'lord_skills',
    JSON.stringify(body),
  );
}
```

- [ ] **Step 2: 启动时迁移，避免只改主公丢掉技能正文**

`server/features/lords.js` 增加 import：`loadLordSkills as dbLoadLordSkills`、`saveLordSkills as dbSaveLordSkills`，以及 `defaultLordSkillCatalog`、`migrateEmbeddedLordSkills`、`normalizeLordSkillCatalog`、`rebindLordSkillIds`。

把现有读档段尾部改成：先得到 `lordCatalog`（武将表全量更新或 `normalizeLordCatalog`）。`normalizeLordCatalog(rawLords)` 这处在迁移前不能直接用来覆盖带 `skill` 的旧档。替换为：

```js
let lordSkillCatalog = [];

function skillIdSet() {
  return new Set(lordSkillCatalog.map((row) => Number(row.id)));
}

function installSkills(raw) {
  const stored = normalizeLordSkillCatalog(dbLoadLordSkills());
  if (stored.ok && stored.list.length) {
    lordSkillCatalog = stored.list;
    const rebound = rebindLordSkillIds(raw, lordSkillCatalog);
    if (rebound.changed) {
      const parsed = normalizeLordCatalog(rebound.lords, skillIdSet());
      if (parsed.ok) {
        lordCatalog = parsed.list;
        dbSaveLords(lordCatalog);
      }
    }
    return;
  }
  const migrated = migrateEmbeddedLordSkills(raw);
  const parsedSkills = normalizeLordSkillCatalog(migrated.skills);
  lordSkillCatalog = parsedSkills.ok && parsedSkills.list.length
    ? parsedSkills.list
    : defaultLordSkillCatalog();
  const parsedLords = normalizeLordCatalog(migrated.lords, skillIdSet());
  if (parsedLords.ok && parsedLords.list.length) lordCatalog = parsedLords.list;
  dbSaveLords(lordCatalog);
  dbSaveLordSkills(lordSkillCatalog);
}
```

两条启动分支都在写出 `lordCatalog` 之后调用 `installSkills`。武将表全量更新分支传入 `defaultLordCatalog()` 的原始结果之前的 `rawLords`：如果这次是全量替换，传入替换后的 `lordCatalog`，技能库用 `defaultLordSkillCatalog()` 并 `dbSaveLordSkills`。已有 `lords_sheet_v13_x10` 时，传入数据库里的 `rawLords`，这样旧的嵌套技能会进库。

`normalizeLordCatalog(rawLords)` 的旧调用删掉，避免在迁移前把没有 `skillIds` 的主公存成空绑定。

在 `publishBinding('lordCatalog', ...)` 旁加：

```js
publishBinding('lordSkillCatalog', () => lordSkillCatalog, (value) => { lordSkillCatalog = value; });
```

- [ ] **Step 3: 确认模块能加载**

Run: `node --check server/db/index.js`

Expected: 无输出，退出码 0

Run: `node --check server/features/lords.js`

Expected: 无输出，退出码 0

Run: `node --test server/lords.test.js`

Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add server/db/index.js server/features/lords.js
git commit -m "feat: persist the lord skill catalog"
```

---

### Task 3: 后台接口

**Files:**
- Modify: `server/features/admin.js:64` 的 import，`lordAdminPayload`，`PUT /lords`，`POST /lords/reset`，以及这些路由后面
- Test: `node --check server/features/admin.js`

**Interfaces:**
- Consumes: `api.lordCatalog`、`api.lordSkillCatalog`、`normalizeLordCatalog(raw, ids)`、`normalizeLordSkillCatalog(raw)`、`boundSkillConflicts(lords, nextIds)`、`defaultLordCatalog()`、`defaultLordSkillCatalog()`、`dbSaveLords`、`dbSaveLordSkills`。
- Produces: `GET/PUT /api/admin/skills`，`POST /api/admin/skills/reset`。两边的恢复默认都写回 31 名主公和 31 条技能。`lordAdminPayload()` 和 `npcAdminPayload()` 含 `skills`。主公对象含 `skillIds`。

- [ ] **Step 1: 保存和恢复两边一起写**

`admin.js` 从 `../db/index.js` 再导入 `saveLordSkills as dbSaveLordSkills`。从 `../lords.js` 再导入 `boundSkillConflicts`、`defaultLordSkillCatalog`、`normalizeLordSkillCatalog`。

```js
function skillAdminPayload() {
  return {
    skills: api.lordSkillCatalog,
    portraits: lordPortraitChoices(),
    lords: api.lordCatalog,
  };
}

function resetLordsAndSkills() {
  api.lordSkillCatalog = defaultLordSkillCatalog();
  api.lordCatalog = defaultLordCatalog();
  dbSaveLordSkills(api.lordSkillCatalog);
  dbSaveLords(api.lordCatalog);
}
```

`lordAdminPayload` 加 `skills: api.lordSkillCatalog`。`npcAdminPayload` 加 `lords: api.lordCatalog` 和 `skills: api.lordSkillCatalog`。

`PUT /lords` 改为：

```js
const known = new Set((api.lordSkillCatalog || []).map((row) => Number(row.id)));
const parsed = normalizeLordCatalog(body.lords ?? body, known);
```

`POST /lords/reset` 改为调用 `resetLordsAndSkills()`，响应仍是 `lordAdminPayload()`。

在 `POST /lords/reset` 后加：

```js
if (method === 'GET' && p === '/skills') {
  return sendJson(res, 200, skillAdminPayload());
}

if (method === 'PUT' && p === '/skills') {
  const body = await readJsonBody(req, 256 * 1024);
  const parsed = normalizeLordSkillCatalog(body.skills ?? body);
  if (!parsed.ok) return sendJson(res, 400, { error: parsed.error });
  const nextIds = new Set(parsed.list.map((row) => row.id));
  const blocked = boundSkillConflicts(api.lordCatalog, [...nextIds]);
  if (blocked.length) {
    const text = blocked.map((row) => `${row.name}（${row.ids.join('、')}）`).join('，');
    return sendJson(res, 400, { error: `这些技能仍被主公占用：${text}` });
  }
  api.lordSkillCatalog = parsed.list;
  dbSaveLordSkills(api.lordSkillCatalog);
  console.log(`[后台] 技能库已保存，共 ${api.lordSkillCatalog.length} 条`);
  return sendJson(res, 200, skillAdminPayload());
}

if (method === 'POST' && p === '/skills/reset') {
  resetLordsAndSkills();
  console.log(`[后台] 技能库和主公名单已恢复为默认 ${api.lordSkillCatalog.length} 条`);
  return sendJson(res, 200, skillAdminPayload());
}
```

- [ ] **Step 2: 确认能加载**

Run: `node --check server/features/admin.js`

Expected: 无输出，退出码 0

- [ ] **Step 3: Commit**

```bash
git add server/features/admin.js
git commit -m "feat: add admin skill catalog routes"
```

---

### Task 4: 后台技能库界面

**Files:**
- Modify: `client/admin/index.html:969-999`
- Modify: `client/admin/admin.js:8246-8690` 附近的主公草稿、编辑器和页签
- Modify: `client/admin/admin.css` 的 `.lord-admin-editor` 一段后面

**Interfaces:**
- Consumes: `GET/PUT /api/admin/skills`，`POST /api/admin/skills/reset`，`GET/PUT /api/admin/lords`。主公保存体是 `skillIds`，不再有 `skill`。
- Produces: 页签 `data-npc-tab="skills"`。主公草稿字段 `skillIds` 是数字数组。

- [ ] **Step 1: 加上页签和面板**

`client/admin/index.html` 的页签加：

```html
<button class="admin-tab" type="button" data-npc-tab="skills">技能库</button>
```

主公说明改成：编号、名字、性别、星级、政治、商业、军事、备注可以改。技能从技能库按顺序绑定，最多 8 个，不能重复。保存后记住这一份。恢复默认会把主公和技能库一起盖回最初的 31 对 31。

技能库说明：

```html
<p class="hint" id="skillAdminHint" hidden>这里维护技能库。每条技能有自己的编号。名称、类型、效果、消耗、消耗说明、条件、冷却和技能图都可以改。主公只绑定编号。编号不能重复，最多 200 条。技能图从现有立绘对应的技能图里选，可以不选。删除时如果还有主公绑着这个编号，保存会被拒绝。恢复默认会把技能库和主公名单一起盖回最初的 31 对 31。</p>
```

头部按钮加一块，默认隐藏：

```html
<div class="head-actions" id="skillHeadActions" hidden>
  <button class="btn ghost small" id="skillAddBtn" type="button">添加</button>
  <button class="btn ghost small" id="skillResetBtn" type="button">恢复默认</button>
  <button class="btn primary small" id="skillSaveBtn" type="button">保存</button>
</div>
```

`lordAdminPane` 后加：

```html
<div id="skillAdminPane" hidden>
  <p class="status-line" id="skillStatus"></p>
  <div class="lord-admin-list" id="skillAdminList"></div>
  <div class="lord-admin-editor" id="skillAdminEditor" hidden></div>
</div>
```

`client/admin/admin.css` 加：

```css
.skill-bind-row { display: flex; gap: 8px; align-items: center; }
.skill-bind-row select { flex: 1; }
```

- [ ] **Step 2: 主公草稿只保留技能编号**

`blankLord` 删掉 `skillName`、`skillEffect`、`skillType`、`skillCondition`、`skillCooldownText`、`costResource`、`costAmount`、`costText`、`cooldownMs`，改成 `skillIds: []`。

`flattenLord` 返回 `skillIds: Array.isArray(lord.skillIds) ? lord.skillIds.map((id) => Number(id)) : []`，不再读 `lord.skill`。

`packLord` 返回 `skillIds: Array.isArray(row.skillIds) ? row.skillIds : []`，不再返回 `skill`。

`renderLordEditor` 删掉技能名、类型、效果、消耗、条件、冷却这些 `text()` / `area()`。立绘行不再放技能预览。在备注前加绑定区：一个 `div.skill-bind-list`，按 `row.skillIds` 每一项生成一行 `select`（选项来自 `skillDraft`，显示 `#id 名称`）和「移除」按钮。再加「添加技能」按钮：已满 8 个就禁用；点了把技能库第一条尚未选中的编号推进 `row.skillIds`。`select` 变更时替换该位置的编号，选了重复编号则恢复原值。没有技能库数据时显示「技能库还没有技能」。

`setNpcAdminTab` 接受 `lords`、`npcs`、`skills`。三个面板和三组头部按钮、三条说明按当前页签显示一个。打开技能库时调用 `loadSkillAdmin()`。

主公「恢复默认」的确认文案改为「恢复为默认主公名单和技能库？当前两份都会被覆盖。」成功后同时 `lordDraft = data.lords.map(flattenLord)` 和 `skillDraft = data.skills.map(flattenSkill)`，`skillLoaded = true`。

- [ ] **Step 3: 技能库编辑器**

在主公段落后加技能库状态：`skillDraft`、`skillPortraits`、`skillLoaded`、`skillAdminIndex`。

`blankSkill(id)` 返回编号、名称「新技能」、类型「主动」、效果「效果」、条件空、冷却文案「无」、消耗空、`cooldownMs` 空、`icon` 空。

`flattenSkill` / `packSkill` 沿用现在主公草稿对消耗和冷却毫秒的转换，字段放到技能自己身上，并带 `icon`。

列表一行显示 `#id 名称 · 类型`，点选后在 `#skillAdminEditor` 编辑全部字段。图标是 `select`，选项用 `skillPortraits` 的 `id` 和 `name`，空选项是「不选」。选中后用该立绘的 `skillIconUrl` 预览。

`loadSkillAdmin` 请求 `GET /skills`。保存 `PUT /skills`，体是 `{ skills: skillDraft.map(packSkill) }`。添加用当前最大编号加 1。恢复默认确认后 `POST /skills/reset`，同时刷新 `skillDraft` 和 `lordDraft`。

- [ ] **Step 4: 在浏览器里核对**

启动现有服务器，打开管理后台的 NPC 管理。技能库能看到迁出来的技能，主公编辑里只有技能编号选择。给一名主公加上第二条技能并保存，刷新后还在。把一条仍被绑定的技能从库里删掉再保存，应看到占用提示，名单不变。

- [ ] **Step 5: Commit**

```bash
git add client/admin/index.html client/admin/admin.js client/admin/admin.css
git commit -m "feat: edit lord skills from a catalog"
```

---

### Task 5: 对局按编号结算

**Files:**
- Modify: `server/features/lords.js` 里 `publicSkill`、`publicLord`、`skillReadyKey`、`skillNameOf`、`replySkill`、`markReady`、`finishSkill`、`onLordSkillUse`、`applyOpeningLordSkills`、`lordYieldScales`、`timedScale`、`lordMarchHopScale`、`lordTributeRates`、`finishLordTribute`、`applyLordFoodPenalty`、`onLordDay`、`lordWallShield`、`lordPublicOf`、`lordSkillReadyOf`、`lordSkillStatus`，以及所有 `lord.skill` 读取
- Modify: `server/features/resources.js:418-429`
- Test: `server/lords.test.js` 已覆盖 `lordSkillsOf` 和 `lordHasSkillName`

**Interfaces:**
- Consumes: `lordSkillsOf(lord, catalog)`、`lordHasSkillName(skills, name)`、`lordSkillReadyKey(roomId, uid, skillId)`、`openingContributions(skills)`、`api.lordSkillCatalog`。
- Produces: `lordPublicOf(lordId)` 返回 `skills: PublicSkill[]`，没有摊平技能字段，也没有主公级 `skillIconUrl`。`PublicSkill` 是 `{ id, name, effect, type, condition, cooldownText, cooldownMs, costText, iconUrl }`。`lordSkillReadyOf(uid, skillId)` 返回该编号的冷却。`lordSkillStatus(uid, name)` 只返回这个技能名对应的状态。`lord-skill-result` 带 `skillId`。

- [ ] **Step 1: 用绑定列表替换单个技能**

`features/lords.js` 的 `lords.js` import 加上 `lordSkillReadyKey`、`lordSkillsOf`、`lordHasSkillName`、`openingContributions`。

在 `features/lords.js` 增加：

```js
function boundSkills(uid) {
  return lordSkillsOf(roundLord(uid), lordSkillCatalog);
}

function skillOf(uid, skillId) {
  return boundSkills(uid).find((row) => Number(row.id) === Number(skillId)) || null;
}

function lordHasSkill(uid, name) {
  return lordHasSkillName(boundSkills(uid), name);
}

function skillReadyKey(uid, skillId) {
  return lordSkillReadyKey(currentRoomId(), uid, skillId);
}
```

删掉 `skillNameOf`。把 `skillNameOf(uid) === '某技能'` 换成 `lordHasSkill(uid, '某技能')`，`!==` 换成 `!lordHasSkill(...)`。`features/lords.js` 里每一处 `lord.skill` 改成 `boundSkills` 里按名字找到的那条；发动路径改成 `skillOf(p.uid, msg && msg.skillId)`。

`publicSkill` 改为返回一条：

```js
function publicSkill(skill) {
  const row = skill && typeof skill === 'object' ? skill : {};
  return {
    id: Number(row.id) || 0,
    name: row.name || '',
    effect: row.effect || '',
    type: row.type || '',
    condition: row.condition || '',
    cooldownText: row.cooldown_text || '',
    cooldownMs: lordCooldownMsOf(row.cooldown, 10),
    costText: skillCostText(row),
    iconUrl: lordSkillIconUrl(row.icon),
  };
}
```

`publicLord` 和 `lordPublicOf` 删掉摊平的技能字段和主公级 `skillIconUrl`，改为 `skills: lordSkillsOf(row, lordSkillCatalog).map(publicSkill)`。

`replySkill(p, skillId, body)` 和 `markReady(p, skillId, skill, extra)` 使用 `skillReadyKey(p.uid, skillId)`。`finishSkill` 把 `skill.id` 传进去。结果消息加 `skillId: Number(skillId) || 0`。

`onLordSkillUse`：

```js
const skill = skillOf(p.uid, msg && msg.skillId);
if (!skill || !skill.name) return replySkill(p, msg && msg.skillId, { ok: false, text: '还没有可以使用的主公技能' });
const kind = skillUseKind(skill.name, skill.type);
if (kind === 'passive') return replySkill(p, skill.id, { ok: false, text: `「${skill.name}」是被动技能，不能手动使用` });
const cooling = coolingText(skillReady.get(skillReadyKey(p.uid, skill.id)));
if (cooling) return replySkill(p, skill.id, { ok: false, text: `「${skill.name}」${cooling}` });
```

后面的结算失败也把 `skill.id` 传给 `replySkill`。成功走 `finishSkill(p, skill, result.text, result)`。

`applyOpeningLordSkills` 调用 `openingContributions(boundSkills(p.uid))`。`gains` 里每一笔用现有 `STOCK_KEYS` 加到主城。`shield` 为真时仍写同一份城墙护盾。同名开局技能会各算一笔，因为贡献按绑定顺序逐条收集。

`lordSkillStatus(uid, name)` 只在 `name` 匹配时加入对应句子：`变法` 看 `reform`，`疑兵慑敌` 看 `decoys`，`愿者上钩` 看 `ambushes`，`火牛破敌` 看 `fireOx`，`火烧赤壁` 看 `fireWall`，`横征暴敛` 看 `taxNext`，`破釜沉舟` 看 `starveNext` 并用该名字那条技能的效果算粮。

`lordSkillReadyOf(uid, skillId)` 返回 `skillReady.get(skillReadyKey(uid, skillId)) || null`。

- [ ] **Step 2: 资源快照按技能带冷却**

`server/features/resources.js` 里主公对象改为：

```js
return {
  ...lord,
  skills: (lord.skills || []).map((skill) => {
    const ready = typeof api.lordSkillReadyOf === 'function' ? api.lordSkillReadyOf(p.uid, skill.id) : null;
    return {
      ...skill,
      readyDay: ready && ready.day ? ready.day : 0,
      readyAt: ready && ready.at ? ready.at : 0,
      cooldownTotalMs: ready && ready.totalMs ? ready.totalMs : 0,
      status: typeof api.lordSkillStatus === 'function' ? api.lordSkillStatus(p.uid, skill.name) : '',
    };
  }),
};
```

删掉原来挂在主公上的 `skillReadyDay`、`skillReadyAt`、`skillCooldownTotalMs`、`skillStatus`。

- [ ] **Step 3: 跑相关测试并检查语法**

Run: `node --check server/features/lords.js`

Expected: 退出码 0

Run: `node --check server/features/resources.js`

Expected: 退出码 0

Run: `node --test server/lords.test.js`

Expected: PASS

Run: `node --test server/lord-skills.test.js`

Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add server/features/lords.js server/features/resources.js
git commit -m "feat: resolve lord skills by id in a match"
```

---

### Task 6: 城池面板和主公详情

**Files:**
- Modify: `client/hall.html:469-489`
- Modify: `client/js/modules/minePanel.js` 的技能绘制、确认层、`lord-skill-use`、`lord-skill-result`
- Modify: `client/js/modules/generals.js:1058-1108` 和 `1171-1184`
- Modify: `client/css/style.css` 的 `.mine-skill-card` 一段

**Interfaces:**
- Consumes: 主公 `skills[]`。每条有 `id, name, effect, type, condition, cooldownText, cooldownMs, costText, iconUrl, readyAt, readyDay, cooldownTotalMs, status`。
- Produces: 城池面板 `#mineSkillList` 里的多张 `.mine-skill-card`。发动消息 `{ t: 'lord-skill-use', skillId, ...原目标字段 }`。

- [ ] **Step 1: 技能区改成列表**

`client/hall.html` 的 `#mineSkillSection` 保留标题，把单张 `#mineSkillCard` 换成：

```html
<div id="mineSkillList" class="mine-skill-list"></div>
```

`client/css/style.css` 加：

```css
.mine-skill-list { display: flex; flex-direction: column; gap: 8px; }
.mine-skill-list .mine-skill-card { width: 100%; }
```

- [ ] **Step 2: 每条技能一张卡**

`minePanel.js` 里技能字段从主公改到单条技能：`skill.name`、`skill.effect`、`skill.type`、`skill.condition`、`skill.iconUrl`、`skill.cooldownMs`、`skill.readyAt`、`skill.readyDay`、`skill.cooldownTotalMs`、`skill.status`。`lordSkillKind(skill)` 读 `skill.name` 和 `skill.type`。

`syncSkillButton` 改为 `paintLordSkills()`：清空 `#mineSkillList`。没有主公时放「还没有技能」。有主公但 `skills` 为空时放「这位主公还没有技能」。否则按数组顺序建卡，结构沿用原来的图标、使用按钮、名称、冷却、描述。被动按钮禁用。使用按钮的 `dataset.skillId` 是该技能编号，点击调用 `openLordSkillModal(skill)`。

`openLordSkillModal(skill)` 用这条技能填确认层。提交时：

```js
const payload = { t: 'lord-skill-use', skillId: skill.id };
```

原有的目标、城池、格子字段照旧附加。`handleLordHexPick` 发送 `{ t: 'lord-skill-use', skillId: lordHexPick.skillId, x, y }`。进入选格前把当前技能编号记到 `lordHexPick.skillId`。

`lord-skill-result` 按 `msg.skillId` 找到 `myLord().skills` 里的那条，写入 `readyAt`、`readyDay`、`cooldownTotalMs`，再 `paintLordSkills()`。

`initMinePanel` 里对 `#mineSkillUseBtn` 的一次性绑定删掉，因为按钮是每次绘制新建的。

- [ ] **Step 3: 主公详情列出全部技能**

`generals.js` 的两处单技能块改成对 `(lord.skills || [])` 循环。每条仍用原来的图标、名称、冷却、效果结构，包在一个容器里依次放入。没有技能时显示「技能」和空效果，和现在空技能的样子一致。冷却天数仍用 `skill.cooldownMs` 和 `skill.cooldownText`。

- [ ] **Step 4: 在浏览器里核对对局**

进入一局，打开城池面板。默认主公显示他绑定的技能。把一名主公改成绑定两条主动技能后，面板出现两张卡。使用第一条进入冷却时，第二条的使用按钮仍可点。被动技能没有可用的使用按钮。主公详情里能看到同一批技能。

- [ ] **Step 5: Commit**

```bash
git add client/hall.html client/js/modules/minePanel.js client/js/modules/generals.js client/css/style.css
git commit -m "feat: show every bound lord skill"
```
