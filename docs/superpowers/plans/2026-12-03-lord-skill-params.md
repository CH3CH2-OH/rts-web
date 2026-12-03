# 主公技能参数 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 技能库每种现有行为的门槛和数字可在后台填写，结算读这些数字，玩家看到的效果和条件由模板拼出。

**Architecture:** `server/lord-skill-behaviors.js` 保存封闭行为表、参数校验、旧文案迁移和说明生成。`server/lords.js` 把技能库存成 `behavior` + `params`，不再存 `effect` 和 `condition`。对局下发仍带算好的两段文字。`server/features/lords.js` 按行为结算。后台技能编辑器只画出当前行为的字段。

**Tech Stack:** Node.js ES modules、`node:test`、现有 `game_rules.lord_skills`、`client/admin/admin.js`。

## Global Constraints

- 行为是封闭的 30 个名字加空字符串。空行为不能发动。后台不能发明新行为，也不能改选目标的方式。
- `name` 和 `type` 只用于显示。使用方式由行为决定：`opening`、`passive` 不能手动使用；`active` 可以；`toggle` 是变法。
- `params` 只含该行为字段表里的键。消耗只存在 `cost`。图穷匕见成功率是 `params.successRate`。
- 数量 0–1000000。百分比 0–1000。成功率 0–100。毫秒 0–219000000。倍率 1–100。间隔天数 1–365。谋略数 1–8。布尔是 `true` 或 `false`。
- 未知行为、缺键、类型不对、越界，拒绝整次保存。未知行为的错误写明技能编号和收到的 `behavior`。其他错误写明技能编号和键名。多余键丢掉。空行为忽略传来的 `params`，存成 `{}`。
- 没有 `behavior` 的旧记录：技能名对上行为表就写入；简单资源和三条开局技能用文案里的「获得 N」；横征暴敛用文案百分号，没有则 150；破釜沉舟用「粮食-N」，没有则 1000，持续和倍率用默认；图穷匕见用已有 `successRate`，没有则 50，`requireOffice` 为 true。其余用默认值。然后删除 `effect`、`condition`。已有合法 `behavior` 的记录不改参数。
- 同一名主公多条相同行为：开局、被动、限时（含持续毫秒和百分比、倍率）用 `skillIds` 第一条。点另一条只触发并进入那一条的冷却。释放当时入账的主动用被点的那一条。破釜沉舟的后续扣粮和伤害倍率、图穷匕见出手成功率用第一条。伏兵伤害和火牛建筑数用设下或武装那次的技能编号，触发前改数字则用改后的数，技能已不在库里则用默认值。
- 说明由 `describeSkill` 生成。持续时间写成秒，毫秒除以 1000，最多一位小数。布尔为 false 时不出现「需拥有谋略府」「当前未执行任何谋略」。消耗不写进条件。
- 对局客户端不下发 `params`。后台接口返回 `behavior`、`params` 和行为字段表。进行中的对局直接读技能库。已写下的限时结束时刻不改。对局里缺键用该行为默认值。
- 公式：粮产量 `1 + foodPercent / 100`。劫掠荣誉 `max(0, 基础 - honorReduction)`，比率 `min(100, 基础 × rateMultiplier)`。城墙护盾 `baseHp + 城墙等级`，每 `recoverDays` 天恢复 `recoverHp`。招兵和建造耗时 `speedPercent <= 0 ? 1 : 1 / (1 + speedPercent / 100)`。行军耗时 `1 / speedMultiplier`。据水断桥减速达到 100 即停住。变法降低一边 `max(0, 1 - cutPercent / 100)`，提升一边 `1 + boostPercent / 100`。横征暴敛下一轮税率改为 `taxPercent`，当轮不变。破釜沉舟伤害乘 `damageMultiplier`。
- 功能模块之间不互相 import。后台继续通过 `api.lordSkillCatalog` 读写。`server/index.js` 不新增模块。
- 测试在 PowerShell 里一条一条跑，不把多个文件交给同一次 `node --test`。
- 任务 2 改完校验后不要启动服务器，直到任务 3 把启动迁移写完。否则已有技能库会被校验拒绝后走错分支。

## File Structure

- Create: `server/lord-skill-behaviors.js` — 行为表、校验、迁移、说明、倍率公式、取第一条行为。
- Create: `server/lord-skill-behaviors.test.js` — 上列纯函数的测试。
- Modify: `server/lords.js` — 默认库、校验、开局结算改为行为和参数。
- Modify: `server/lords.test.js` — 去掉对手写效果和顶层 `successRate` 的断言。
- Modify: `server/lord-skills.js` — 删除按技能名分类和文案解析。保留横征暴敛轮次函数。
- Modify: `server/lord-skills.test.js` — 改为断言生成说明和使用方式。
- Modify: `server/features/lords.js` — 启动迁移、按行为结算、缺键用默认值。
- Modify: `server/features/admin.js` — 技能库接口附上行为字段表。
- Modify: `client/admin/admin.js` — 技能编辑改为行为下拉和参数字段。

对局客户端的城池面板、主公详情、技能确认层继续读下发的 `effect` 和 `condition`，本计划不改那些文件。

---

### Task 1: 行为表和说明

**Files:**
- Create: `server/lord-skill-behaviors.js`
- Create: `server/lord-skill-behaviors.test.js`
- Test: `server/lord-skill-behaviors.test.js`

**Interfaces:**
- Consumes: 无。
- Produces:
  - `behaviorSchemas(): Array<{ behavior, useKind, fields, effect, conditionParts }>`
  - `behaviorDef(behavior): schema | null`
  - `behaviorUseKind(behavior): 'opening' | 'passive' | 'active' | 'toggle' | ''`
  - `normalizeSkillParams(behavior, params, where): { ok: true, params } | { ok: false, error }`
  - `skillParams(skill): object`，缺键补默认值。空行为返回 `{}`。
  - `describeSkill(skill): { effect: string, condition: string }`
  - `migrateLegacySkill(row): { skill, changed }`
  - `firstSkillWithBehavior(skills, behavior): skill | null`
  - `foodYieldMultiplier(percent): number`
  - `cutMultiplier(percent): number`
  - `boostMultiplier(percent): number`
  - `speedTimeScale(percent): number`
  - `moveTimeScale(multiplier): number`
  - `raidHonorCost(base, reduction): number`
  - `raidRate(base, multiplier): number`
  - `slowPercent(percent): number`，返回 0–100，输入大于 100 时返回 100
  - 字段对象：`{ key, label, kind: 'int' | 'bool', min?, max?, default }`

- [ ] **Step 1: 写失败测试**

创建 `server/lord-skill-behaviors.test.js`：

```js
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  behaviorSchemas,
  behaviorUseKind,
  boostMultiplier,
  cutMultiplier,
  describeSkill,
  firstSkillWithBehavior,
  foodYieldMultiplier,
  migrateLegacySkill,
  moveTimeScale,
  normalizeSkillParams,
  raidHonorCost,
  raidRate,
  skillParams,
  slowPercent,
  speedTimeScale,
} from './lord-skill-behaviors.js';

test('behavior table has the closed set and empty use kind', () => {
  const names = behaviorSchemas().map((row) => row.behavior);
  assert.equal(names.length, 30);
  assert.equal(new Set(names).size, 30);
  assert.equal(behaviorUseKind('屯田'), 'active');
  assert.equal(behaviorUseKind('积谷屯粮'), 'opening');
  assert.equal(behaviorUseKind('宽农安民'), 'passive');
  assert.equal(behaviorUseKind('变法'), 'toggle');
  assert.equal(behaviorUseKind(''), '');
  assert.equal(behaviorUseKind('不存在'), '');
});

test('params reject unknown behavior, missing keys, and out of range', () => {
  const missing = normalizeSkillParams('屯田', {}, '技能 6');
  assert.equal(missing.ok, false);
  assert.match(missing.error, /技能 6/);
  assert.match(missing.error, /food/);
  const high = normalizeSkillParams('屯田', { food: 1000001 }, '技能 6');
  assert.equal(high.ok, false);
  const extra = normalizeSkillParams('屯田', { food: 80, money: 1 }, '技能 6');
  assert.equal(extra.ok, true);
  assert.deepEqual(extra.params, { food: 80 });
  const unknown = normalizeSkillParams('王霸之气', {}, '技能 8');
  assert.equal(unknown.ok, false);
  assert.match(unknown.error, /技能 8/);
  assert.match(unknown.error, /王霸之气/);
  const empty = normalizeSkillParams('', { food: 1 }, '技能 27');
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.params, {});
});

test('describeSkill fills defaults and hides a closed office gate', () => {
  const farm = describeSkill({ behavior: '屯田', params: { food: 80 } });
  assert.equal(farm.effect, '获得80粮');
  assert.equal(farm.condition, '');
  const intel = describeSkill({ behavior: '知己知彼', params: { requireOffice: false } });
  assert.equal(intel.condition, '指定一座城池');
  const both = describeSkill({ behavior: '多计并施', params: { requireOffice: true, blockWhileScheme: false, schemeCount: 2 } });
  assert.equal(both.condition, '需拥有谋略府；指定一座目标城池');
  const timed = describeSkill({ behavior: '府兵征募', params: { durationMs: 1500, speedPercent: 20 } });
  assert.equal(timed.effect, '1.5秒内，你以及你的内阁的招兵速度提高20%');
  const partial = skillParams({ behavior: '破釜沉舟', params: { foodLoss: 50 } });
  assert.equal(partial.foodLoss, 50);
  assert.equal(partial.durationMs, 60000);
  assert.equal(partial.damageMultiplier, 2);
});

test('legacy text fills parsed numbers and then drops the prose', () => {
  const farm = migrateLegacySkill({ name: '屯田', effect: '获得80粮' });
  assert.equal(farm.changed, true);
  assert.equal(farm.skill.behavior, '屯田');
  assert.deepEqual(farm.skill.params, { food: 80 });
  assert.equal(farm.skill.effect, undefined);
  assert.equal(farm.skill.condition, undefined);
  const extort = migrateLegacySkill({ name: '横征暴敛', effect: '提升到180%' });
  assert.equal(extort.skill.params.taxPercent, 180);
  const boats = migrateLegacySkill({ name: '破釜沉舟', effect: '粮食-250' });
  assert.equal(boats.skill.params.foodLoss, 250);
  assert.equal(boats.skill.params.durationMs, 60000);
  const dagger = migrateLegacySkill({ name: '图穷匕见', successRate: 80, type: '被动' });
  assert.deepEqual(dagger.skill.params, { requireOffice: true, successRate: 80 });
  const blank = migrateLegacySkill({ name: '', effect: '' });
  assert.equal(blank.skill.behavior, '');
  assert.deepEqual(blank.skill.params, {});
  const kept = migrateLegacySkill({ behavior: '屯田', params: { food: 12 }, effect: '获得999粮' });
  assert.equal(kept.skill.params.food, 12);
  assert.equal(kept.skill.effect, undefined);
});

test('first matching behavior wins and formulas match the spec', () => {
  const skills = [
    { id: 1, behavior: '屯田', params: { food: 10 } },
    { id: 2, behavior: '屯田', params: { food: 90 } },
  ];
  assert.equal(firstSkillWithBehavior(skills, '屯田').id, 1);
  assert.equal(firstSkillWithBehavior(skills, '水淹七军'), null);
  assert.equal(foodYieldMultiplier(10), 1.1);
  assert.equal(cutMultiplier(20), 0.8);
  assert.equal(cutMultiplier(1000), 0);
  assert.equal(boostMultiplier(30), 1.3);
  assert.equal(speedTimeScale(20), 1 / 1.2);
  assert.equal(speedTimeScale(0), 1);
  assert.equal(moveTimeScale(2), 0.5);
  assert.equal(raidHonorCost(3, 1), 2);
  assert.equal(raidHonorCost(1, 5), 0);
  assert.equal(raidRate(40, 2), 80);
  assert.equal(raidRate(60, 2), 100);
  assert.equal(slowPercent(100), 100);
  assert.equal(slowPercent(140), 100);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test server/lord-skill-behaviors.test.js`

Expected: FAIL，找不到 `./lord-skill-behaviors.js`。

- [ ] **Step 3: 写行为模块**

创建 `server/lord-skill-behaviors.js`。字段用下面的 `intField` / `boolField`。每条行为的 `effect` 和 `conditionParts` 按设计说明里的句子写。`{秒}` 留给 `describeSkill` 替换。条件片段的 `when` 省略表示永远加入。

行为清单和默认值：

- 积谷屯粮 opening，`food` 默认 200。效果 `开局时获得{food}粮`。
- 取之有道 opening，`money` 默认 200。效果 `开局时获得{money}钱`。
- 揭竿而起 opening，`troops` 默认 2。效果 `开局时获得{troops}兵`。
- 黄天当立 active，`troops` 默认 1。效果 `获得{troops}兵`。
- 屯田 active，`food` 默认 100。效果 `获得{food}粮`。
- 聚宝盆 active，`money` 默认 100。效果 `获得{money}钱`。
- 且耕且守 active，`money` 300、`food` 300。效果 `获得{money}钱和{food}粮`。
- 长钱下谷 active，`food` 600。效果 `获得{food}粮`。
- 汉室宗亲 active，`honor` 2。效果 `获得{honor}点荣誉`。
- 宽农安民 passive，`foodPercent` 10，min 0 max 1000。效果 `你以及你的内阁的粮总产量+{foodPercent}%`。
- 纵兵劫掠 passive，`honorReduction` 1（数量范围），`rateMultiplier` 2（倍率范围）。效果 `你劫掠所需要的荣誉-{honorReduction}；你劫掠的比率×{rateMultiplier}`。
- 据江设防 passive，`baseHp` 3，`recoverDays` 2（1–365），`recoverHp` 1。效果 `初始拥有{baseHp}（+当前城墙等级）点城墙耐久，这部分的耐久会被先消耗，且每{recoverDays}天自然恢复{recoverHp}点`。
- 知己知彼 active，`requireOffice` true。效果 `免费使用并立刻结算一次情报`。条件片段：`when: requireOffice` 的 `需拥有谋略府`，然后 `指定一座城池`。
- 囤积居奇 active，无字段。效果 `立刻把消耗的钱赠与一名玩家，视为投资`。条件 `指定一名其他玩家`。
- 府兵征募 active，`durationMs` 60000，`speedPercent` 20。效果 `{秒}内，你以及你的内阁的招兵速度提高{speedPercent}%`。
- 巧匠营建 active，`durationMs` 60000，`speedPercent` 20。效果 `{秒}内，你以及你的内阁的建造速度提高{speedPercent}%`。
- 万里奔袭 active，`durationMs` 60000，`speedMultiplier` 2。效果 `{秒}内，你的军队移动速度×{speedMultiplier}`。
- 北筑长城 active，`repairHp` 5。效果 `恢复主城城墙{repairHp}点耐久`。
- 多计并施 active，`requireOffice` true，`blockWhileScheme` true，`schemeCount` 2（1–8）。效果 `随机对目标使用{schemeCount}个谋略`。条件片段依次是谋略府、`当前未执行任何谋略`、`指定一座目标城池`。
- 疑兵慑敌 active，`decoys` 10。效果 `在主城获得{decoys}个疑兵，多次使用可以累积。疑兵不消耗资源，可以参与攻打，接战后消失`。
- 白衣渡江 active，无字段。效果 `指定的军队只对你、领主和内阁可见，开始交战后解除`。条件 `指定你派出的一支军队，守军不能指定`。
- 横征暴敛 active，`taxPercent` 150。效果 `下一轮结算时，附庸的钱税和粮税按{taxPercent}%计算。释放后本轮结算仍按原税率`。
- 变法 toggle，`cutPercent` 20，`boostPercent` 30。效果 `只影响主城。降低{cutPercent}%钱收入以提升{boostPercent}%粮收入，或降低{cutPercent}%粮收入以提升{boostPercent}%钱收入。选定后一直生效。再次使用不能选择当前方案，只能改选另一种，或取消`。
- 火牛破敌 active，`buildings` 1。效果 `下一次放火成功时，额外烧毁目标城池的{buildings}座建筑`。
- 图穷匕见 active，`requireOffice` true，`successRate` 50（0–100）。效果 `主城和副城已建成的幕府获得计谋图穷匕见。成功率为{successRate}%。对有人占领的城池使用：成功则视为攻破目标；失败则放出计谋的这座城视为被目标攻破。计谋使用后从所有幕府移除，直到再次使用本技能`。条件只有谋略府片段。
- 水淹七军 active，`troopLoss` 1。效果 `你势力城池范围内的非本势力军队每支损失{troopLoss}兵`。
- 据水断桥 active，`durationMs` 60000，`slowPercent` 100。效果 `{秒}内，非本势力军队在所选城市领土上的移动速度降低{slowPercent}%`。条件 `指定一座自己势力下的城市。附庸只能指定自己的城市；势力领袖或内阁可以指定该势力下的城市`。
- 火烧赤壁 active，无字段。效果 `强化下一次火攻。成功时对周围所有非己方城池再造成一次火攻，无视阻断`。
- 愿者上钩 active，`troopLoss` 4。效果 `在指定格子设下一支伏兵，每个格子同时只能有一支。触发时失去{troopLoss}兵。设在己方城池核心时，非己方攻打该城会先触发伏兵，再按交战规则计算。设在非己方城池核心时，只有从该城派出的部队会触发，守军不受影响`。条件 `指定一个格子`。
- 破釜沉舟 active，`foodLoss` 1000，`durationMs` 60000，`damageMultiplier` 2。效果 `下一次结算主城和直辖城粮食-{foodLoss}，粮可以扣成负数；{秒}内无增援伤害×{damageMultiplier}，不能被增援。生效期内部队不能作为援军或进入混战`。

数量键的 min 是 0、max 是 1000000。百分比键的 min 是 0、max 是 1000。毫秒键的 min 是 0、max 是 219000000。倍率键的 min 是 1、max 是 100。

模块其余函数按这个实现：

```js
const AMOUNT = [0, 1000000];
const PERCENT = [0, 1000];
const MS = [0, 219000000];
const RATE = [1, 100];

function intField(key, label, min, max, fallback) {
  return { key, label, kind: 'int', min, max, default: fallback };
}

function boolField(key, label, fallback) {
  return { key, label, kind: 'bool', default: fallback };
}

const BEHAVIORS = [ /* 上表 31 条 */ ];
const BY_BEHAVIOR = new Map(BEHAVIORS.map((row) => [row.behavior, row]));

export function behaviorSchemas() {
  return BEHAVIORS.map((row) => structuredClone(row));
}

export function behaviorDef(behavior) {
  return BY_BEHAVIOR.get(String(behavior || '')) || null;
}

export function behaviorUseKind(behavior) {
  const def = behaviorDef(behavior);
  return def ? def.useKind : '';
}

function intParam(raw, min, max) {
  if (typeof raw === 'string' && raw.trim() === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  const rounded = Math.round(n);
  if (rounded < min || rounded > max) return null;
  return rounded;
}

export function normalizeSkillParams(behavior, params, where) {
  const label = `${where}`;
  const name = String(behavior || '');
  if (!name) return { ok: true, params: {} };
  const def = behaviorDef(name);
  if (!def) return { ok: false, error: `${label}的行为「${name}」不存在` };
  const source = params && typeof params === 'object' ? params : {};
  const next = {};
  for (const field of def.fields) {
    if (!(field.key in source)) return { ok: false, error: `${label}缺少 ${field.key}` };
    if (field.kind === 'bool') {
      if (typeof source[field.key] !== 'boolean') return { ok: false, error: `${label}的 ${field.key} 须为布尔` };
      next[field.key] = source[field.key];
      continue;
    }
    const value = intParam(source[field.key], field.min, field.max);
    if (value === null) return { ok: false, error: `${label}的 ${field.key} 超出范围` };
    next[field.key] = value;
  }
  return { ok: true, params: next };
}

export function skillParams(skill) {
  const def = behaviorDef(skill && skill.behavior);
  if (!def) return {};
  const source = skill.params && typeof skill.params === 'object' ? skill.params : {};
  const next = {};
  for (const field of def.fields) {
    if (field.kind === 'bool') {
      next[field.key] = typeof source[field.key] === 'boolean' ? source[field.key] : field.default;
    } else {
      const value = intParam(source[field.key], field.min, field.max);
      next[field.key] = value === null ? field.default : value;
    }
  }
  return next;
}

function secondsText(ms) {
  const rounded = Math.round((Number(ms) || 0) / 100) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function describeSkill(skill) {
  const def = behaviorDef(skill && skill.behavior);
  if (!def) return { effect: '', condition: '' };
  const params = skillParams(skill);
  const fill = (template) => String(template || '').replace(/\{(\w+)\}/g, (_, key) => (
    key === '秒' ? secondsText(params.durationMs) : String(params[key] ?? '')
  ));
  const parts = [];
  for (const part of def.conditionParts || []) {
    if (part.when && params[part.when] !== true) continue;
    parts.push(part.text);
  }
  return { effect: fill(def.effect), condition: parts.join('；') };
}

const GAIN = /(?:获得|和|、)(\d+)(点荣誉|兵|粮食|粮|金币|钱)/g;

function gainsOf(effect) {
  const rows = [];
  for (const match of String(effect || '').matchAll(GAIN)) {
    rows.push({ amount: Math.round(Number(match[1]) || 0), token: match[2] });
  }
  return rows.filter((row) => row.amount > 0);
}

function defaultParams(def) {
  const params = {};
  for (const field of def.fields) params[field.key] = field.default;
  return params;
}

export function migrateLegacySkill(row) {
  const source = row && typeof row === 'object' ? { ...row } : {};
  const known = source.behavior === '' || behaviorDef(source.behavior);
  if (known) {
    const changed = source.effect !== undefined || source.condition !== undefined || source.successRate !== undefined;
    delete source.effect;
    delete source.condition;
    delete source.successRate;
    return { skill: source, changed };
  }
  const def = behaviorDef(source.name);
  const params = def ? defaultParams(def) : {};
  if (def) {
    const gains = gainsOf(source.effect);
    const take = (token) => {
      const hit = gains.find((item) => item.token === token || (token === '钱' && item.token === '金币') || (token === '粮' && item.token === '粮食'));
      return hit ? hit.amount : null;
    };
    if ('food' in params) {
      const food = take('粮');
      if (food != null) params.food = food;
    }
    if ('money' in params) {
      const money = take('钱');
      if (money != null) params.money = money;
    }
    if ('troops' in params) {
      const troops = take('兵');
      if (troops != null) params.troops = troops;
    }
    if ('honor' in params) {
      const honor = take('点荣誉');
      if (honor != null) params.honor = honor;
    }
    if (def.behavior === '横征暴敛') {
      const match = String(source.effect || '').match(/(\d+(?:\.\d+)?)\s*%/);
      if (match) params.taxPercent = Math.round(Number(match[1]));
    }
    if (def.behavior === '破釜沉舟') {
      const match = String(source.effect || '').match(/粮食-(\d+)/);
      if (match) params.foodLoss = Math.round(Number(match[1]));
    }
    if (def.behavior === '图穷匕见') {
      const rate = Math.round(Number(source.successRate));
      if (Number.isFinite(rate) && rate >= 0 && rate <= 100) params.successRate = rate;
    }
  }
  delete source.effect;
  delete source.condition;
  delete source.successRate;
  source.behavior = def ? def.behavior : '';
  source.params = params;
  return { skill: source, changed: true };
}

export function firstSkillWithBehavior(skills, behavior) {
  const name = String(behavior || '');
  if (!name) return null;
  return (Array.isArray(skills) ? skills : []).find((row) => row && row.behavior === name) || null;
}

export function foodYieldMultiplier(percent) {
  return 1 + (Number(percent) || 0) / 100;
}

export function cutMultiplier(percent) {
  return Math.max(0, 1 - (Number(percent) || 0) / 100);
}

export function boostMultiplier(percent) {
  return 1 + (Number(percent) || 0) / 100;
}

export function speedTimeScale(percent) {
  const value = Number(percent) || 0;
  if (value <= 0) return 1;
  return 1 / (1 + value / 100);
}

export function moveTimeScale(multiplier) {
  const value = Number(multiplier) || 1;
  return 1 / value;
}

export function raidHonorCost(base, reduction) {
  return Math.max(0, (Number(base) || 0) - (Number(reduction) || 0));
}

export function raidRate(base, multiplier) {
  return Math.min(100, (Number(base) || 0) * (Number(multiplier) || 0));
}

export function slowPercent(percent) {
  return Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
}
```

迁移里从文案写入数字之后，用该字段的 `min` 和 `max` 检查。越界就改回 `field.default`。例如税率 1001 或扣粮超过 1000000 时不用文案里的数。

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test server/lord-skill-behaviors.test.js`

Expected: PASS。

- [ ] **Step 5: 提交**

```powershell
git add server/lord-skill-behaviors.js server/lord-skill-behaviors.test.js
git commit -m "add lord skill behavior parameter table"
```

---

### Task 2: 技能库存行为和参数

**Files:**
- Modify: `server/lords.js`
- Modify: `server/lords.test.js`
- Test: `server/lords.test.js`

**Interfaces:**
- Consumes: `behaviorDef`、`defaultParams` 不导出时用 `skillParams({ behavior, params: {} })`、`normalizeSkillParams`、`migrateLegacySkill`。
- Produces: `defaultLordSkillCatalog()` 每条含 `behavior` 和 `params`，不含 `effect`、`condition`、`successRate`。`normalizeLordSkillCatalog` 保存 `behavior` 和校验后的 `params`。`openingContributions(skills)` 按行为取第一条的参数。

- [ ] **Step 1: 改默认库和开局测试，让它们先失败**

`server/lords.test.js` 里这些断言改成：

```js
assert.equal(skill(23).behavior, '图穷匕见');
assert.deepEqual(skill(23).params, { requireOffice: true, successRate: 50 });
assert.equal(skill(23).effect, undefined);
assert.equal(skill(27).behavior, '');
assert.deepEqual(skill(27).params, {});
assert.equal(skill(31).params.foodLoss, 1000);
assert.equal(skill(24).condition, undefined);
```

原来按顶层 `successRate` 调 `normalizeLordSkillCatalog` 的三段，改成行为 `图穷匕见` 且 `params` 带 `requireOffice: true` 和 `successRate`。越界的 101 仍然 `ok === false`。另一条用行为 `积谷屯粮` 和 `params: { food: 200 }`，保存结果没有顶层 `successRate`。

`skill catalog keeps cost...` 那条把 `name: '王霸之气'` 改成 `behavior: '屯田'`、`params: { food: 100 }`，并删掉 `effect`、`condition`。断言不再读 `condition`。

文件底部的 `openingContributions` 输入改成：

```js
const opening = openingContributions([
  { name: '显示名', behavior: '积谷屯粮', params: { food: 200 } },
  { name: '取之有道', behavior: '取之有道', params: { money: 200 } },
  { name: '第二条屯粮', behavior: '积谷屯粮', params: { food: 999 } },
  { behavior: '据江设防', params: { baseHp: 3, recoverDays: 2, recoverHp: 1 } },
]);
assert.deepEqual(opening.gains, [
  { name: '显示名', amount: 200, token: '粮' },
  { name: '取之有道', amount: 200, token: '钱' },
]);
assert.equal(opening.shield, true);
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test server/lords.test.js`

Expected: FAIL，默认技能仍有 `effect` 或没有 `behavior`。

- [ ] **Step 3: 改校验和默认库**

`server/lords.js` 顶部把 `skillGains` 的 import 换成：

```js
import { behaviorDef, migrateLegacySkill, normalizeSkillParams, skillParams } from './lord-skill-behaviors.js';
```

`defaultLordSkillCatalog` 在现有对象上：

```js
const behavior = behaviorDef(skillRow.name) ? skillRow.name : '';
const params = skillParams({ behavior, params: {} });
return {
  id: row.id,
  name: skillRow.name,
  behavior,
  params,
  cost: skillRow.cost,
  costText: skillRow.costText,
  cooldown: skillRow.cooldown,
  cooldown_text: skillRow.cooldown_text,
  type: skillRow.type,
  icon: PORTRAIT_IDS.has(row.portrait) ? row.portrait : '',
};
```

删掉按名字补 `successRate` 的 `.map`。

`normalizeSkillBody` 不再读取 `effect`、`condition`、`successRate`。改为：

```js
const behavior = String(row.behavior || '');
const parsedParams = normalizeSkillParams(behavior, row.params, where);
if (!parsedParams.ok) return parsedParams;
```

返回的 `skill` 含 `behavior` 和 `params: parsedParams.params`，不含 `effect`、`condition`。

`openingContributions`：

```js
export function openingContributions(skills) {
  const gains = [];
  let shield = false;
  const seen = new Set();
  for (const skillRow of Array.isArray(skills) ? skills : []) {
    const behavior = skillRow && skillRow.behavior;
    if (!behavior || seen.has(behavior)) continue;
    seen.add(behavior);
    const params = skillParams(skillRow);
    const name = skillRow.name || behavior;
    if (behavior === '积谷屯粮') gains.push({ name, amount: params.food, token: '粮' });
    if (behavior === '取之有道') gains.push({ name, amount: params.money, token: '钱' });
    if (behavior === '揭竿而起') gains.push({ name, amount: params.troops, token: '兵' });
    if (behavior === '据江设防') shield = true;
  }
  return { gains, shield };
}
```

`migrateEmbeddedLordSkills` 在 `skills.push` 之前对 embedded 对象调用 `migrateLegacySkill`，推入它返回的 `skill` 并补上 `id` 和 `icon`。

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test server/lords.test.js`

Expected: PASS。

- [ ] **Step 5: 提交**

```powershell
git add server/lords.js server/lords.test.js
git commit -m "store lord skills as behavior params"
```

不要启动服务器。

---

### Task 3: 启动时迁移旧技能库

**Files:**
- Modify: `server/features/lords.js` 的 `installSkills` 和 `refreshSkillCopy`
- Test: `server/lords.test.js` 已覆盖 `migrateLegacySkill` 的规则；本任务再跑 `server/lord-skill-behaviors.test.js`

**Interfaces:**
- Consumes: `migrateLegacySkill`。
- Produces: 数据库里的旧技能在 `normalizeLordSkillCatalog` 之前被迁移。`refreshSkillCopy` 不再改写 `effect`。

- [ ] **Step 1: 改 installSkills**

在 `installSkills` 里，先读原始数组：

```js
function migrateStoredSkills(raw) {
  const source = Array.isArray(raw) ? raw : [];
  let changed = false;
  const list = source.map((row) => {
    const migrated = migrateLegacySkill(row);
    if (migrated.changed) changed = true;
    return migrated.skill;
  });
  return { list, changed };
}
```

`installSkills` 改为：

```js
function installSkills(raw) {
  const source = Array.isArray(raw) ? raw : [];
  const storedRaw = dbLoadLordSkills();
  const migrated = migrateStoredSkills(storedRaw);
  const stored = normalizeLordSkillCatalog(migrated.list);
  if (stored.ok && stored.list.length) {
    lordSkillCatalog = stored.list;
    if (migrated.changed) dbSaveLordSkills(lordSkillCatalog);
    const rebound = rebindLordSkillIds(source, lordSkillCatalog);
    const parsed = normalizeLordCatalog(rebound.lords, skillIdSet());
    if (parsed.ok && parsed.list.length) {
      lordCatalog = withStoredPortraits(rebound.lords, parsed.list);
      if (rebound.changed || JSON.stringify(lordCatalog) !== JSON.stringify(parsed.list)) dbSaveLords(lordCatalog);
    }
    return;
  }
  const embedded = migrateEmbeddedLordSkills(source);
  const parsedSkills = normalizeLordSkillCatalog(embedded.skills);
  lordSkillCatalog = parsedSkills.ok && parsedSkills.list.length
    ? parsedSkills.list
    : defaultLordSkillCatalog();
  const parsedLords = normalizeLordCatalog(embedded.lords, skillIdSet());
  if (parsedLords.ok && parsedLords.list.length) {
    lordCatalog = withStoredPortraits(embedded.lords, parsedLords.list);
  }
  dbSaveLords(lordCatalog);
  dbSaveLordSkills(lordSkillCatalog);
}
```

删除 `refreshSkillCopy` 以及只为它服务的 `EXTORT_SKILL_EFFECT`、`HIDE_SKILL_EFFECT`、`FLOOD_SKILL_EFFECT`、`FIRE_OX_SKILL_EFFECT` 和对应的 OLD 集合。`installSkills` 的两处调用一起删掉。

从 `../lord-skill-behaviors.js` 引入 `migrateLegacySkill`。

- [ ] **Step 2: 跑测试**

Run: `node --test server/lord-skill-behaviors.test.js`

Expected: PASS。

Run: `node --test server/lords.test.js`

Expected: PASS。

- [ ] **Step 3: 提交**

```powershell
git add server/features/lords.js
git commit -m "migrate stored lord skills onto behaviors"
```

---

### Task 4: 下发说明和后台字段表

**Files:**
- Modify: `server/features/lords.js` 的 `publicSkill`
- Modify: `server/features/admin.js` 的 `skillAdminPayload`
- Modify: `server/lord-skills.test.js`
- Modify: `server/lord-skills.js`
- Test: `server/lord-skills.test.js`

**Interfaces:**
- Consumes: `describeSkill`、`behaviorSchemas`、`behaviorUseKind`。
- Produces: `publicSkill` 的 `effect` 和 `condition` 来自 `describeSkill`。`GET /api/admin/skills` 的 JSON 多一个 `behaviors` 数组，元素形状与 `behaviorSchemas()` 相同。`classifyLordSkill`、`skillUseKind`、`skillGains` 仍留到任务 6。

- [ ] **Step 1: 改说明测试**

`server/lord-skills.test.js` 改为从 `./lord-skill-behaviors.js` 引入 `behaviorUseKind`、`describeSkill`，从 `./lords.js` 引入 `defaultLordSkillCatalog`。删除 `classifyLordSkill`、`skillGains`、`skillUseKind` 的导入和「文案解析」那条测试。

四条文案测试改成对 `describeSkill(skill)` 的断言：

```js
const flood = describeSkill(defaultLordSkillCatalog().find((row) => row.behavior === '水淹七军'));
assert.equal(flood.effect.includes('城池范围内'), true);
assert.equal(flood.effect.includes('正在攻打'), false);

const ox = describeSkill(defaultLordSkillCatalog().find((row) => row.behavior === '火牛破敌'));
assert.equal(ox.effect.includes('目标城池的1座建筑'), true);
assert.equal(ox.effect.includes('随机城池'), false);

const hide = describeSkill(defaultLordSkillCatalog().find((row) => row.behavior === '白衣渡江'));
assert.equal(hide.condition.includes('派出的一支军队'), true);
assert.equal(hide.condition.includes('守军不能指定'), true);
assert.equal(hide.effect.includes('全部部队'), false);

const dagger = defaultLordSkillCatalog().find((row) => row.behavior === '图穷匕见');
const daggerText = describeSkill(dagger);
assert.equal(daggerText.effect.includes('计谋图穷匕见'), true);
assert.equal(daggerText.effect.includes('放出计谋的这座城'), true);
assert.equal(behaviorUseKind(dagger.behavior), 'active');
assert.equal(dagger.params.successRate, 50);
assert.equal(behaviorUseKind('宽农安民'), 'passive');
assert.equal(behaviorUseKind('变法'), 'toggle');
```

「每个默认技能都有结算类别」改成：除 `behavior === ''` 的那一条，其余 `behaviorUseKind` 都不是 `''`。空行为恰好一条。

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test server/lord-skills.test.js`

Expected: FAIL，测试还在读 `skill.effect` 或已改导入但 `describeSkill` 的句子尚未被这条测试对上。若 Step 1 已经改完测试且模块已存在，这一步会 PASS；那就直接做 Step 3，不要为了看到失败把测试改回去。

- [ ] **Step 3: 接上说明和字段表**

`publicSkill`：

```js
import { describeSkill } from '../lord-skill-behaviors.js';

function publicSkill(skill) {
  const row = skill && typeof skill === 'object' ? skill : {};
  const text = describeSkill(row);
  return {
    id: Number(row.id) || 0,
    name: row.name || '',
    effect: text.effect,
    type: row.type || '',
    condition: text.condition,
    cooldownText: row.cooldown_text || '',
    cooldownMs: lordCooldownMsOf(row.cooldown, 10),
    costText: skillCostText(row),
    iconUrl: lordSkillIconUrl(row.icon),
  };
}
```

`server/features/admin.js` 引入 `behaviorSchemas`。`skillAdminPayload` 增加 `behaviors: behaviorSchemas()`。

`server/lord-skills.js` 先留着 `classifyLordSkill`、`skillUseKind`、`skillGains`。`server/features/lords.js` 还在 import 它们，任务 6 改完结算再删。本任务只让测试和 `publicSkill` 不再依赖文案。

- [ ] **Step 4: 跑测试**

Run: `node --test server/lord-skills.test.js`

Expected: PASS。

- [ ] **Step 5: 提交**

```powershell
git add server/features/lords.js server/features/admin.js server/lord-skills.js server/lord-skills.test.js
git commit -m "publish generated lord skill text"
```

---

### Task 5: 后台只编辑当前行为的参数

**Files:**
- Modify: `client/admin/admin.js` 的 `blankSkill`、`flattenSkill`、`packSkill`、`renderSkillEditor`、`loadSkillAdmin`
- Test: 本任务没有 Node 测试。完成后用后台页面核对。

**Interfaces:**
- Consumes: `GET /api/admin/skills` 返回的 `behaviors`。
- Produces: 保存体每条技能含 `behavior` 和 `params`，不含 `effect`、`condition`、顶层 `successRate`。

- [ ] **Step 1: 保存草稿带上行为和参数**

模块级增加 `let skillBehaviors = []`。

`blankSkill` 增加 `behavior: ''`、`params: {}`，删除 `effect` 和 `condition`。

`flattenSkill`：

```js
behavior: skill.behavior || '',
params: skill.params && typeof skill.params === 'object' ? { ...skill.params } : {},
```

删除 `effect`、`condition`、`successRate`。

`packSkill` 删除对「图穷匕见」成功率的特殊分支，改成：

```js
behavior: row.behavior || '',
params: row.params && typeof row.params === 'object' ? { ...row.params } : {},
```

不再发送 `effect` 和 `condition`。

`loadSkillAdmin` 在拿到 `data` 时写 `skillBehaviors = Array.isArray(data.behaviors) ? data.behaviors : []`。

- [ ] **Step 2: 编辑器改成下拉和字段**

`renderSkillEditor` 删除 `area('effect', '效果', 200)`、`text('condition', ...)`、`daggerSuccessField` 和名称输入上为了重绘成功率而加的监听。

在类型字段后面加入行为 `<select>`。选项第一项是「无」，`value` 为 `''`。其余来自 `skillBehaviors`，显示和值都用 `behavior`。

切换行为时：

```js
row.behavior = select.value;
const def = skillBehaviors.find((item) => item.behavior === row.behavior);
row.params = {};
for (const field of (def && def.fields) || []) row.params[field.key] = field.default;
renderSkillEditor(editor, row, index);
```

当前行为的每个字段画一个输入。`kind === 'bool'` 用勾选框，写入 `row.params[key]` 布尔。`kind === 'int'` 用数字框，`min`、`max`、`step` 来自字段表，输入时 `row.params[key] = Math.round(Number(input.value))`。

预览用本地函数，逻辑与 `describeSkill` 相同：替换 `{键}` 和 `{秒}`，`conditionParts` 里 `when` 对应参数不为 `true` 的片段跳过，用 `；` 连接。秒的格式与服务端一致：`Math.round(ms / 100) / 10`，整数不带小数。预览放在网格下面，只读，第一行「效果：」，第二行「条件：」，条件空时写「无」。

- [ ] **Step 3: 在后台核对**

打开管理后台的 NPC 管理、技能库。选「屯田」，只出现获得粮，效果句是「获得100粮」。改成 80，预览变成「获得80粮」。换成「知己知彼」，粮的输入消失，出现谋略府勾选。取消勾选后条件只剩「指定一座城池」。换成「无」，参数区为空。不要在这一步点保存，除非准备覆盖当前技能库。

- [ ] **Step 4: 提交**

```powershell
git add client/admin/admin.js
git commit -m "edit lord skill params in the admin library"
```

---

### Task 6: 对局按行为和参数结算

**Files:**
- Modify: `server/features/lords.js`
- Modify: `server/lord-skills.js` 仅当任务 4 已删分类函数；本任务不再从它引入 `classifyLordSkill`、`skillGains`、`skillUseKind`
- Test: `server/flood.test.js`、`server/features.test.js`

**Interfaces:**
- Consumes: `behaviorUseKind`、`skillParams`、`firstSkillWithBehavior`、`describeSkill`，以及任务 1 的倍率函数。
- Produces: 结算不再读 `skill.name` 或 `skill.effect`。`lordHasBehavior(uid, behavior)` 为真表示绑定列表里有这个行为。

- [ ] **Step 1: 增加读取函数**

在 `server/features/lords.js` 引入任务 1 的函数，并写：

```js
function behaviorOf(skill) {
  return String(skill && skill.behavior || '');
}

function paramsOf(skill) {
  return skillParams(skill);
}

function firstBehavior(uid, behavior) {
  return firstSkillWithBehavior(boundSkills(uid), behavior);
}

function lordHasBehavior(uid, behavior) {
  return !!firstBehavior(uid, behavior);
}

function castParams(skill) {
  return paramsOf(skill);
}

function passiveParams(uid, behavior) {
  const skill = firstBehavior(uid, behavior);
  return skill ? paramsOf(skill) : skillParams({ behavior, params: {} });
}
```

把现有 `lordHasSkill(uid, '某行为名')` 全部改为 `lordHasBehavior(uid, '某行为名')`。`onLordSkillUse` 里的使用资格改为 `behaviorUseKind(behaviorOf(skill))`。`opening` 和 `passive` 拒绝手动使用。`toggle` 和 `active` 可以手动使用。删除 `classifyLordSkill(skill.name)` 和 `skill.name === '变法'` 的特例。

`castNamed` 的分支改为 `behaviorOf(skill)`。显示在提示里的名字仍用 `skill.name`，空名时用行为名。

- [ ] **Step 2: 把写死的数字换成参数**

按这个对照改，缺键已经由 `skillParams` 补默认值：

- `applySimple` 删除。主动且 `behaviorUseKind` 为 `active` 时，若行为是黄天当立、屯田、聚宝盆、且耕且守、长钱下谷、汉室宗亲，用 `castParams(skill)` 入账到主城。钱粮兵走 `api.addCityStock`，荣誉加到 `ensureRoundResources`。花费仍只看 `skill.cost`。
- `lordYieldScales`：宽农安民用 `food *= foodYieldMultiplier(passiveParams(playerUid, '宽农安民').foodPercent)`。变法用 `cutMultiplier` 和 `boostMultiplier`，百分比来自 `passiveParams(uid, '变法')`。
- `timedScale`：府兵征募和巧匠营建返回 `speedTimeScale(passiveParams(playerUid, behavior).speedPercent)`。现在的 `1 / 1.2` 删掉。
- `lordMarchTimeScale` 返回 `moveTimeScale(passiveParams(uid, '万里奔袭').speedMultiplier)`。没有该行为或未在持续期内仍返回 1。
- `castTimed` 的毫秒用被点技能所在行为的第一条：`passiveParams(p.uid, behaviorOf(skill)).durationMs`。提示里的秒和百分比用同一份参数拼，不再写死 60 和 20。
- `据水断桥` 的 `bridgeUntil` 用 `passiveParams(p.uid, '据水断桥').durationMs`。减速用 `slowPercent(passiveParams(...).slowPercent)`。现有「降低 100%」的停住判断改为减速达到 100。
- `破釜沉舟` 的 `boatsUntil` 用 `passiveParams(p.uid, '破釜沉舟').durationMs`。`boatsFoodLoss` 改为读 `passiveParams(p.uid, '破釜沉舟').foodLoss`。伤害翻倍处改为乘 `damageMultiplier`。
- `extortPercent` 改为 `passiveParams(uid, '横征暴敛').taxPercent`。
- `shieldCap` 的 `3` 改为城池主人的 `passiveParams(owner, '据江设防').baseHp`。恢复间隔 `>= 2` 改为 `>= recoverDays`，恢复量 `+ 1` 改为 `+ recoverHp`。
- `北筑长城` 的 `+ 5` 改为 `castParams(skill).repairHp`。
- `疑兵慑敌` 的 `10` 改为 `castParams(skill).decoys`。
- `水淹七军` 的 `- 1` 改为 `- castParams(skill).troopLoss`。
- `多计并施` 只在 `castParams(skill).requireOffice` 时检查谋略府，只在 `blockWhileScheme` 时检查 `schemeBusy`。`slice(0, 2)` 改为 `slice(0, castParams(skill).schemeCount)`，可用谋略少于此数时仍失败。
- `知己知彼` 和 `图穷匕见` 只在 `castParams(skill).requireOffice` 时检查谋略府。图穷匕见出手成功率改读 `passiveParams(uid, '图穷匕见').successRate`，不再读顶层 `successRate`。把 `lordDaggerSuccessRate` 的实现改到这个参数上。
- `纵兵劫掠` 的荣誉和比率改为 `raidHonorCost(base, passiveParams(uid, '纵兵劫掠').honorReduction)` 和 `raidRate(base, passiveParams(uid, '纵兵劫掠').rateMultiplier)`。
- 招兵加成推送里的 `percent: 20` 改为第一条府兵征募的 `speedPercent`。

- [ ] **Step 3: 伏兵和火牛记住技能编号**

`runtime` 初始对象增加 `fireOxSkillId: 0`。保留 `fireOx` 布尔，武装时同时写：

```js
pack.fireOx = true;
pack.fireOxSkillId = Number(skill.id) || 0;
```

`onLordFireSuccess` 里按 `buildings` 循环调用 `api.burnRandomBuilding`。次数来自：

```js
const armed = boundSkills(p.uid).find((row) => Number(row.id) === Number(pack.fireOxSkillId));
const count = armed ? paramsOf(armed).buildings : skillParams({ behavior: '火牛破敌', params: {} }).buildings;
```

循环中某次没有烧毁到建筑就停止。结算后 `fireOx` 和 `fireOxSkillId` 清空。状态文案里的「一座」改为实际次数。

设伏时往 ambush 对象写入 `skillId: Number(skill.id) || 0`。`damageMarchByAmbush` 和普通格子触发里的 `- 4` 改为 `- loss`。`loss` 从该 `skillId` 在当前技能库里的 `params.troopLoss` 读取；找不到时用愿者上钩的默认值 4。提示里的「4 兵」改成这个数。

`resources.js` 里 `skill.name === '火牛破敌'` 改成 `skill.behavior === '火牛破敌'`。这是读 `api` 已发布技能对象，不新增模块互引。

结算改完后，从 `server/features/lords.js` 去掉对 `classifyLordSkill`、`skillGains`、`skillUseKind` 的 import。再从 `server/lord-skills.js` 删除 `OPENING`、`PASSIVE`、`SIMPLE`、`ACTIVE`、这三个函数和 `GAIN_PATTERN`。文件头只说明横征暴敛轮次。`nextExtortStage` 和 `extortCollects` 保留。

- [ ] **Step 4: 跑回归**

Run: `node --test server/flood.test.js`

Expected: PASS。默认水淹仍是每支 1 兵。

Run: `node --test server/features.test.js`

Expected: PASS。图穷匕见默认成功率仍是 50。

Run: `node --test server/lord-skills.test.js`

Expected: PASS。

- [ ] **Step 5: 提交**

```powershell
git add server/features/lords.js server/features/resources.js
git commit -m "resolve lord skills from behavior params"
```

---

## Self-Review

- 设计说明里的 30 个行为、范围、迁移、说明、第一条与被点那条、伏兵和火牛编号、后台字段表、对局不下发 `params`，分别落在任务 1 到任务 6。
- 城池面板不改，因为它只显示服务端生成的 `effect` 和 `condition`。
- 任务 2 之后、任务 3 之前不能启动服务器。
