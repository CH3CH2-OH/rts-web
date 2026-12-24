# 机器人试探出征 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 机器人出征前不读目标城兵力和兵种，先试探再按自己交战看到的情报加兵和克制选兵，并补齐三种兵营与三种招兵。

**Architecture:** 共用查询不再给邻城带守军。`server/botActions.js` 按心智里的试探记录计算未知、试探中、已知三档出兵。`botQueries` 只提供接壤、城主、等级。方案树和权重决策都把更新后的 `probes` 写回心智。屯田和招兵改为能盖三种营、招三种兵。

**Tech Stack:** Node.js ES modules、`node:test`、现有 `server/unitTypes.js`、现有 bot 查询和两套大脑。

## Global Constraints

- 规格是 `docs/superpowers/specs/2026-12-24-bot-probe-attack-design.md`。
- 决策层不得用未试探、未侦察的目标城兵数或兵种。
- 未知目标第一次试探 3 兵，优先步兵。
- 已知后出兵为守军总数+1，优先派克制兵种。
- 主城步兵营、弓兵营、骑兵营各至少 1 座。
- 招兵数量和总兵力不加新上限。
- 测试在 `server\` 下一条一条跑：`node --test <file>`。
- 不提交，除非用户明确要求。

## File Structure

- Modify: `server/botScheme.js` — 邻城去掉守军；默认方案招兵读 `query.recruitUnit`；思考时传入并写回 `probes`。
- Modify: `server/botActions.js` — 试探记忆、三档出兵、克制选兵、三种营、招兵兵种、保命取消当前兵种。
- Modify: `server/botWeights.js` — 传入心智，招兵用 `query.recruitUnit`，写回 `probes`。
- Modify: `server/features/bots.js` — 入座心智带 `probes`；默认方案升级条件加上 `query.recruitUnit`。
- Modify: `server/botActions.test.js`、`server/botScheme.test.js`、`server/botWeights.test.js` — 按新规则改旧断言并补规格里的用例。

---

### Task 1: 查询去掉邻城守军

**Files:**
- Modify: `server/botScheme.js`
- Test: `server/botScheme.test.js`

**Interfaces:**
- Produces: `botQueries(facts, map, selfId, mind)`；邻城只有 `id/x/y/level/ownerId/attackable/hops/neutral`

- [ ] 先改测试：邻城不再断言 `troops`，并断言查询结果没有 `troops`
- [ ] 跑 `node --test botScheme.test.js`，确认失败
- [ ] 删掉 `neighborTroops` 在邻城、`lastHighest`、`leaderCity` 上的写入
- [ ] 再跑该测试文件

### Task 2: 未知目标只试探

**Files:**
- Modify: `server/botActions.js`
- Test: `server/botActions.test.js`

**Interfaces:**
- Consumes: 无守军的邻城
- Produces: `fillBotActionQueries(query, facts, thresholds, mind)`；未知目标 `expandSources` 合计 3，或不足时的全部可出征兵力

- [ ] 写失败测试：邻城写成 0 兵或 25 兵，首次派出相同且为 3；事实里的守军不影响数量
- [ ] 跑 `node --test botActions.test.js`
- [ ] 实现试探数量和按兵种抽调，扩张改打所有接壤可攻打城，先中立后敌方
- [ ] 再跑该测试文件

### Task 3: 试探记忆、加兵和换目标

**Files:**
- Modify: `server/botActions.js`、`server/botScheme.js`、`server/botWeights.js`、`server/features/bots.js`
- Test: `server/botActions.test.js`

**Interfaces:**
- Produces: `mind.probes[cityId] = { ownerId, lastSend, failures, known, infantry, archer, cavalry, out }`
- Produces: 已知后数量为 `known.troops + 1`；看不到守军则下次 `lastSend * 2`；连续 3 次失败且有别的邻城则换目标

- [ ] 写失败测试覆盖已知加兵、未知加倍、三次失败换城、打下后清记录
- [ ] 实现从己方交战 `defenderPlayers[].kinds` 和 `defenderTroops` 写入已知情报
- [ ] 两套大脑写回 `probes`
- [ ] 跑 `botActions.test.js`

### Task 4: 兵营、招兵兵种和克制

**Files:**
- Modify: `server/botActions.js`、`server/botScheme.js`、`server/botWeights.js`
- Test: `server/botActions.test.js`

**Interfaces:**
- Produces: `query.buildId` 可为 `barracks` / `archerBarracks` / `cavalryBarracks`
- Produces: `query.recruitUnit` 为 `infantry` / `archer` / `cavalry`

- [ ] 写失败测试：缺营会补盖；没营不招弓骑；已知守军以步兵为主时优先招弓兵并派弓兵
- [ ] 实现盖营、招兵兵种、已知后克制抽调
- [ ] 默认方案招兵改为 `$query.recruitUnit`，保命取消当前兵种
- [ ] 跑动作、方案、权重测试

### Task 5: 改完旧测试并核对规格

**Files:**
- Modify: `server/botActions.test.js`、`server/botScheme.test.js`、`server/botWeights.test.js`、`server/botCommand.test.js`

- [ ] 把仍按守军+1、满 30 兵、打不过不出征的旧断言改成试探规则
- [ ] 分别跑 `botActions.test.js`、`botScheme.test.js`、`botWeights.test.js`、`botCommand.test.js`、`botSeat.test.js`
- [ ] 对照规格逐条确认没有漏项
