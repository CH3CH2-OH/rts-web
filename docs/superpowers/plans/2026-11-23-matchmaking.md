# 匹配与排位 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 游戏大厅可以组队进入匹配或排位，凑满 12 人后按后台预设开房；匹配房间不结算积分和爵位，排位房间沿用现有爵位结算，并可以按爵位和星领取抽卡券。

**Architecture:** `server/matchmakingTable.js` 只做凑人和预设校验。`server/features/matchmaking.js` 在内存里管队伍、邀请和两条队列，用 HTTP 给游戏大厅。开房、入座、倒计时和结算仍在 `server/features/rooms.js`，房间用来源字段区分。抽卡券的达成和领取算在 `server/rankTable.js`，写入跟现有段位结算放在同一笔事务里。

**Tech Stack:** Node.js >= 18、ES modules、`node:test`、现有 SQLite 封装 `server/db/index.js`、现有大厅页面 `client/hall.html`。

## Global Constraints

- 一队 1 到 4 人。只有队长能邀请和开始。被邀请的人要正在游戏大厅、不在房间、不在别的队伍里。一名玩家同时只在一队里，也只有一条待处理邀请。
- 匹配和排位各有一支队列，整队不拆开。从最早的一队开始，能和后面的队伍正好凑满 12 人就带上，否则跳过。凑满后立刻再凑。
- 最近 15 秒内没有大厅查询，视为不在游戏大厅。匹配成功后 15 秒内 12 人没有全部进房，房间销毁。
- 预设必须是已保存房间，12 座、争霸模式，地图一级城至少 12 座。匹配房间来源是 `match`，不调用 `settleMatchRank`。排位房间来源是 `ranked`，仍调用。玩家自建房间照旧。
- 抽卡券记在账号上，不能用来观星。每个条件只能领一次。张数是 0 的条件不能领。已经领过的不补差额。
- 庶到公逐星配置。王和皇各用一个「每升一星」张数，列表只显示已达到的星和下一星。
- 功能模块之间不互相 import。跨模块调用写 `api.函数名()`。`server/index.js` 只登记模块的 `wsHandlers`、`httpClaims`、`handleHttp`。
- 队列、邀请和在线时间不写数据库。房间来源和名单要随房间存档。
- 测试在 PowerShell 里一条一条跑，不把多个文件交给同一次 `node --test`。

## File Structure

- Create: `server/matchmakingTable.js` — 凑人、预设校验、来源是否结算。不读数据库。
- Create: `server/matchmakingTable.test.js` — 上面这些纯函数的测试。
- Modify: `server/rankTable.js` — 结算跨过的星和爵位、奖励列表、领取判断。
- Modify: `server/rankTable.test.js` — 补上奖励测试。
- Modify: `server/db/index.js` — 抽卡券、已达条件和匹配配置。段位事务同时写入已达条件。
- Modify: `server/features/rank.js` — `GET /api/ranked`、`POST /api/ranked/claim`，结算时抬高已达条件。
- Create: `server/features/matchmaking.js` — 队伍、邀请、队列、HTTP。
- Create: `server/matchmaking.test.js` — 用假依赖测队伍和队列。
- Modify: `server/features/rooms.js` — 来源、名单、入座、跳过匹配结算、结算后解散。
- Modify: `server/index.js` — 恢复房间来源和名单，登记匹配模块。
- Modify: `server/features/admin.js` — 读取和保存匹配配置。
- Modify: `client/admin/index.html` — 房间管理里的匹配配置。
- Modify: `client/admin/admin.js` — 填充并提交这块配置。
- Modify: `client/hall.html` — 排位页和组队页。
- Create: `client/js/modules/matchmaking.js` — 大厅里的组队、排队、排位和领券。
- Modify: `client/js/main.js` — 启动这块大厅逻辑。
- Modify: `client/js/modules/roomPicker.js` — 导出进房，去掉「还没开放」。
- Modify: `client/js/modules/session.js` — 匹配和排位的结算按钮回到游戏大厅。
- Modify: `client/css/style.css` — 组队位子和奖励列表。
- Modify: `server/features.test.js` — 登记路径和新页面上的文案。

---

### Task 1: 凑人和预设校验

**Files:**
- Create: `server/matchmakingTable.js`
- Test: `server/matchmakingTable.test.js`

**Interfaces:**
- Consumes: 无。
- Produces:
  - `packParties(parties)` → `{ matched: party[][], rest: party[] }`。`party` 至少有 `id` 和 `size`。
  - `presetError(mode, draft)` → 空字符串，或规格里的配置失败句。`draft` 是 `{ mode, capacity, levelOneCities }` 或空。
  - `settlesRank(origin)` → 来源不是 `match` 时为 `true`。

- [ ] **Step 1: Write the failing test**

把下面的文件写成 `server/matchmakingTable.test.js`。

```javascript
import assert from 'node:assert/strict';
import test from 'node:test';
import { packParties, presetError, settlesRank } from './matchmakingTable.js';

const party = (id, size) => ({ id, size });

test('三支 4 人队凑成一桌', () => {
  const result = packParties([party('a', 4), party('b', 4), party('c', 4)]);
  assert.deepEqual(result.matched.map((group) => group.map((item) => item.id)), [['a', 'b', 'c']]);
  assert.deepEqual(result.rest, []);
});

test('四支 3 人队凑成一桌', () => {
  const result = packParties([party('a', 3), party('b', 3), party('c', 3), party('d', 3)]);
  assert.deepEqual(result.matched.map((group) => group.map((item) => item.id)), [['a', 'b', 'c', 'd']]);
  assert.deepEqual(result.rest, []);
});

test('4、4、3、3、2 跳过中间那支 4 人队', () => {
  const result = packParties([
    party('a', 4), party('b', 4), party('c', 3), party('d', 3), party('e', 2),
  ]);
  assert.deepEqual(result.matched.map((group) => group.map((item) => item.id)), [['a', 'c', 'd', 'e']]);
  assert.deepEqual(result.rest.map((item) => item.id), ['b']);
});

test('凑不满 12 人时队列顺序不变', () => {
  const queued = [party('a', 4), party('b', 4), party('c', 3)];
  const result = packParties(queued);
  assert.deepEqual(result.matched, []);
  assert.deepEqual(result.rest.map((item) => item.id), ['a', 'b', 'c']);
});

test('预设缺失和预设无效使用规格里的句子', () => {
  assert.equal(presetError('match', null), '还没配置匹配房间');
  assert.equal(presetError('ranked', null), '还没配置排位房间');
  assert.equal(presetError('match', { mode: 'endless', capacity: 12, levelOneCities: 12 }), '匹配房间已不能使用');
  assert.equal(presetError('ranked', { mode: 'hegemony', capacity: 11, levelOneCities: 12 }), '排位房间已不能使用');
  assert.equal(presetError('match', { mode: 'hegemony', capacity: 12, levelOneCities: 11 }), '匹配房间已不能使用');
  assert.equal(presetError('match', { mode: 'hegemony', capacity: 12, levelOneCities: 12 }), '');
});

test('只有匹配房间不结算段位', () => {
  assert.equal(settlesRank('match'), false);
  assert.equal(settlesRank('ranked'), true);
  assert.equal(settlesRank(''), true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/matchmakingTable.test.js`

Expected: FAIL，找不到 `./matchmakingTable.js`。

- [ ] **Step 3: Write minimal implementation**

把下面的文件写成 `server/matchmakingTable.js`。

```javascript
/** 凑人、预设和结算来源。不读数据库，也不认识房间对象。 */

function search(parties, start, need) {
  if (need === 0) return [];
  for (let i = start; i < parties.length; i += 1) {
    const size = Number(parties[i] && parties[i].size) || 0;
    if (size <= 0 || size > need) continue;
    const rest = search(parties, i + 1, need - size);
    if (rest) return [parties[i], ...rest];
  }
  return null;
}

export function packParties(parties) {
  const rest = Array.isArray(parties) ? parties.slice() : [];
  const matched = [];
  while (rest.length) {
    const picked = search(rest, 0, 12);
    if (!picked) break;
    matched.push(picked);
    const ids = new Set(picked.map((item) => item.id));
    for (let i = rest.length - 1; i >= 0; i -= 1) {
      if (ids.has(rest[i].id)) rest.splice(i, 1);
    }
  }
  return { matched, rest };
}

export function presetError(mode, draft) {
  const label = mode === 'ranked' ? '排位' : '匹配';
  if (!draft) return `还没配置${label}房间`;
  const usable = draft.mode === 'hegemony'
    && Number(draft.capacity) === 12
    && Number(draft.levelOneCities) >= 12;
  return usable ? '' : `${label}房间已不能使用`;
}

export function settlesRank(origin) {
  return origin !== 'match';
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/matchmakingTable.test.js`

Expected: PASS，6 项测试通过。

- [ ] **Step 5: Commit**

```bash
git add server/matchmakingTable.js server/matchmakingTable.test.js
git commit -m "feat: 加上凑人和匹配预设的纯计算"
```

---

### Task 2: 升星奖励的纯计算

**Files:**
- Modify: `server/rankTable.js`
- Modify: `server/rankTable.test.js`
- Test: `server/rankTable.test.js`

**Interfaces:**
- Consumes: 现有的 `applyRankDelta(rank, deltaHundredths)` 和 `emptyRank()`。
- Produces:
  - `applyRankDelta` 的返回值增加 `milestones`。元素是 `{ kind: 'star', tier, star }` 或 `{ kind: 'tier', tier }`。
  - `emptyRewardConfig()` → `{ arrive: number[8], stars: number[][6], wangPerStar, huangPerStar }`。
  - `rewardPeaksFromRank(rank)` → `{ tierPeak, starPeaks: number[8] }`。
  - `raiseRewardPeaks(peaks, milestones)` → 同样的形状，只升不降。
  - `rewardList(peaks, config, claimed)` → `{ id, label, tickets, state }[]`。`state` 是 `ready`、`claimed` 或 `locked`。
  - `decideRewardClaim(peaks, claimed, config, conditionId)` → `{ ok: true, tickets }` 或 `{ ok: false, error }`。

- [ ] **Step 1: Write the failing test**

在 `server/rankTable.test.js` 的 import 里加上 `decideRewardClaim, emptyRewardConfig, raiseRewardPeaks, rewardList, rewardPeaksFromRank`。文件末尾加上这些测试。

```javascript
test('庶 2 星进度 10，加 100，跨过庶第 3 星、男和男第 1 星', () => {
  const after = applyRankDelta(rank({ stars: 2, progress: points(10) }), points(100));
  assert.deepEqual(after.milestones, [
    { kind: 'star', tier: 0, star: 3 },
    { kind: 'tier', tier: 1 },
    { kind: 'star', tier: 1, star: 1 },
  ]);
});

test('伯 4 星第一次补记只到当前爵位和当前星', () => {
  const peaks = rewardPeaksFromRank(rank({ tier: 3, stars: 4 }));
  assert.equal(peaks.tierPeak, 3);
  assert.deepEqual(peaks.starPeaks, [3, 4, 5, 4, 0, 0, 0, 0]);
});

test('掉段不降低已经达到的星', () => {
  const reached = raiseRewardPeaks(
    { tierPeak: 4, starPeaks: [3, 4, 5, 6, 4, 0, 0, 0] },
    [],
  );
  assert.equal(reached.tierPeak, 4);
  assert.equal(reached.starPeaks[4], 4);
});

test('张数为 0 不能领，领过一次不能再领', () => {
  const peaks = rewardPeaksFromRank(rank({ tier: 0, stars: 1 }));
  const config = emptyRewardConfig();
  assert.deepEqual(decideRewardClaim(peaks, [], config, 'star:0:1'), {
    ok: false,
    error: '这个条件没有奖励',
  });
  config.stars[0][0] = 2;
  assert.deepEqual(decideRewardClaim(peaks, [], config, 'star:0:1'), { ok: true, tickets: 2 });
  assert.deepEqual(decideRewardClaim(peaks, ['star:0:1'], config, 'star:0:1'), {
    ok: false,
    error: '已经领过',
  });
  assert.deepEqual(decideRewardClaim(peaks, [], config, 'star:0:2'), {
    ok: false,
    error: '还没达到',
  });
});

test('王只列出已达到的星和下一星', () => {
  const peaks = { tierPeak: 6, starPeaks: [3, 4, 5, 6, 6, 7, 2, 0] };
  const rows = rewardList(peaks, emptyRewardConfig(), []);
  const wang = rows.filter((row) => row.id.startsWith('star:6:'));
  assert.deepEqual(wang.map((row) => row.id), ['star:6:1', 'star:6:2', 'star:6:3']);
  assert.equal(wang[2].state, 'locked');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/rankTable.test.js`

Expected: FAIL，`applyRankDelta(...).milestones` 不是数组，或新函数不存在。

- [ ] **Step 3: Write minimal implementation**

在 `server/rankTable.js` 的 `applyRankDelta` 里，`let protectedHit = false` 下面加 `const milestones = []`。升星的分支改成：

```javascript
    if (rank.progress >= tier.cost) {
      rank.progress -= tier.cost;
      rank.stars += 1;
      milestones.push({ kind: 'star', tier: rank.tier, star: rank.stars });
      if (tier.starCap != null && rank.stars >= tier.starCap) {
        rank.tier += 1;
        rank.stars = 0;
        rank.unlocked |= 1 << rank.tier;
        milestones.push({ kind: 'tier', tier: rank.tier });
      }
      continue;
    }
```

返回值改成 `return { ...rank, protected: protectedHit, milestones };`。

文件末尾加上：

```javascript
const STAR_CAPS = [3, 4, 5, 6, 6, 7, 50];

export function emptyRewardConfig() {
  return {
    arrive: [0, 0, 0, 0, 0, 0, 0, 0],
    stars: STAR_CAPS.slice(0, 6).map((cap) => Array(cap).fill(0)),
    wangPerStar: 0,
    huangPerStar: 0,
  };
}

export function rewardPeaksFromRank(input) {
  const current = input || emptyRank();
  const tier = Math.max(0, Math.min(7, Number(current.tier) || 0));
  const starPeaks = [0, 0, 0, 0, 0, 0, 0, 0];
  for (let id = 0; id < tier; id += 1) starPeaks[id] = STAR_CAPS[id];
  starPeaks[tier] = Math.max(0, Number(current.stars) || 0);
  return { tierPeak: tier, starPeaks };
}

export function raiseRewardPeaks(peaks, milestones) {
  const current = peaks || rewardPeaksFromRank(emptyRank());
  const starPeaks = current.starPeaks.slice();
  let tierPeak = Number(current.tierPeak) || 0;
  for (const item of milestones || []) {
    if (item && item.kind === 'tier') tierPeak = Math.max(tierPeak, Number(item.tier) || 0);
    if (item && item.kind === 'star') {
      const tier = Number(item.tier) || 0;
      starPeaks[tier] = Math.max(starPeaks[tier] || 0, Number(item.star) || 0);
    }
  }
  return { tierPeak, starPeaks };
}

function ticketCount(config, conditionId) {
  const current = config || emptyRewardConfig();
  const tierMatch = /^tier:(\d+)$/.exec(String(conditionId || ''));
  if (tierMatch) return Math.max(0, Number(current.arrive[Number(tierMatch[1])]) || 0);
  const starMatch = /^star:(\d+):(\d+)$/.exec(String(conditionId || ''));
  if (!starMatch) return 0;
  const tier = Number(starMatch[1]);
  const star = Number(starMatch[2]);
  if (tier === 6) return Math.max(0, Number(current.wangPerStar) || 0);
  if (tier === 7) return Math.max(0, Number(current.huangPerStar) || 0);
  const row = current.stars[tier] || [];
  return Math.max(0, Number(row[star - 1]) || 0);
}

function reached(peaks, conditionId) {
  const tierMatch = /^tier:(\d+)$/.exec(String(conditionId || ''));
  if (tierMatch) return Number(tierMatch[1]) <= peaks.tierPeak;
  const starMatch = /^star:(\d+):(\d+)$/.exec(String(conditionId || ''));
  if (!starMatch) return false;
  return Number(starMatch[2]) <= (peaks.starPeaks[Number(starMatch[1])] || 0);
}

function rewardState(peaks, claimed, conditionId) {
  if (!reached(peaks, conditionId)) return 'locked';
  return (claimed || []).includes(conditionId) ? 'claimed' : 'ready';
}

export function rewardList(peaks, config, claimed) {
  const current = peaks || rewardPeaksFromRank(emptyRank());
  const rows = [];
  for (let tier = 0; tier < 8; tier += 1) {
    const tierId = `tier:${tier}`;
    rows.push({
      id: tierId,
      label: `升到${TIERS[tier].name}`,
      tickets: ticketCount(config, tierId),
      state: rewardState(current, claimed, tierId),
    });
    if (tier <= 5) {
      for (let star = 1; star <= STAR_CAPS[tier]; star += 1) {
        const id = `star:${tier}:${star}`;
        rows.push({
          id,
          label: `${TIERS[tier].name}第${star}星`,
          tickets: ticketCount(config, id),
          state: rewardState(current, claimed, id),
        });
      }
    } else {
      const cap = tier === 6 ? STAR_CAPS[6] : Infinity;
      const peak = current.starPeaks[tier] || 0;
      const last = Math.min(cap, peak + 1);
      for (let star = 1; star <= last; star += 1) {
        const id = `star:${tier}:${star}`;
        rows.push({
          id,
          label: `${TIERS[tier].name}第${star}星`,
          tickets: ticketCount(config, id),
          state: rewardState(current, claimed, id),
        });
      }
    }
  }
  return rows;
}

export function decideRewardClaim(peaks, claimed, config, conditionId) {
  const id = String(conditionId || '');
  if (!reached(peaks || rewardPeaksFromRank(emptyRank()), id)) return { ok: false, error: '还没达到' };
  if ((claimed || []).includes(id)) return { ok: false, error: '已经领过' };
  const tickets = ticketCount(config, id);
  if (tickets <= 0) return { ok: false, error: '这个条件没有奖励' };
  return { ok: true, tickets };
}
```

`planStandingUpdates` 里 `changes.push` 的对象加上 `milestones: after.milestones`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/rankTable.test.js`

Expected: PASS，原有段位测试和新的 5 项奖励测试都通过。

- [ ] **Step 5: Commit**

```bash
git add server/rankTable.js server/rankTable.test.js
git commit -m "feat: 加上升星和升爵奖励的纯计算"
```

---

### Task 3: 把奖励和匹配配置写入数据库

**Files:**
- Modify: `server/db/index.js:141-169`
- Modify: `server/db/index.js` 里的 `settleMatchStanding`
- Test: `server/rankSettle.test.js`

**Interfaces:**
- Consumes: Task 2 的 `rewardPeaksFromRank`、`raiseRewardPeaks`。数据库测试直接写行，不调用这两个函数。
- Produces:
  - `getRewardRecord(uid)` → `{ tierPeak, starPeaks, claimed, tickets }` 或 `null`。
  - `saveRewardRecord(uid, record)`。
  - `claimRewardTickets(uid, conditionId, tickets)` → 成功时返回新余额；条件已经在 `claimed` 里时返回 `null`。
  - `getMatchSettings()` → `{ matchDraftId, rankedDraftId, rewards }`。
  - `saveMatchSettings(settings)`。
  - `settleMatchStanding(awardKey, pointRows, rankRows, rewardRows)`。`rewardRows` 是 `{ uid, tierPeak, starPeaks }[]`。同一结算键已存在时整笔不写。

- [ ] **Step 1: Write the failing test**

在 `server/rankSettle.test.js` 的 `RTS_RANK_SETTLE_CHILD === '1'` 分支末尾加上：

```javascript
test('奖励行和结算键一起写入，领券只成功一次', () => {
  const row = {
    uid: 51, tier: 0, stars: 1, progress: 0, unlocked: 0, titleId: '', titleText: '',
  };
  assert.equal(db.settleMatchStanding('room-b:1:51', [], [row], [
    { uid: 51, tierPeak: 0, starPeaks: [1, 0, 0, 0, 0, 0, 0, 0] },
  ]), true);
  assert.equal(db.settleMatchStanding('room-b:1:51', [], [row], [
    { uid: 51, tierPeak: 4, starPeaks: [3, 4, 5, 6, 4, 0, 0, 0] },
  ]), false);
  const saved = db.getRewardRecord(51);
  assert.equal(saved.tierPeak, 0);
  assert.equal(saved.starPeaks[0], 1);
  assert.equal(db.claimRewardTickets(51, 'star:0:1', 2), 2);
  assert.equal(db.claimRewardTickets(51, 'star:0:1', 2), null);
  assert.equal(db.getRewardRecord(51).tickets, 2);
  db.saveMatchSettings({
    matchDraftId: 'room-draft-1',
    rankedDraftId: 'room-draft-2',
    rewards: { wangPerStar: 3 },
  });
  const settings = db.getMatchSettings();
  assert.equal(settings.matchDraftId, 'room-draft-1');
  assert.equal(settings.rankedDraftId, 'room-draft-2');
  assert.equal(settings.rewards.wangPerStar, 3);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/rankSettle.test.js`

Expected: FAIL，新函数不存在。

- [ ] **Step 3: Write minimal implementation**

在 `server/db/index.js` 的建表语句后加两张表：

```sql
CREATE TABLE IF NOT EXISTS player_rank_rewards (
  uid        INTEGER PRIMARY KEY,
  tier_peak  INTEGER NOT NULL DEFAULT 0,
  star_peaks TEXT NOT NULL DEFAULT '[0,0,0,0,0,0,0,0]',
  claimed    TEXT NOT NULL DEFAULT '[]',
  tickets    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS match_settings (
  id              INTEGER PRIMARY KEY CHECK (id = 1),
  match_draft_id  TEXT NOT NULL DEFAULT '',
  ranked_draft_id TEXT NOT NULL DEFAULT '',
  rewards         TEXT NOT NULL DEFAULT '{}'
);
```

`settleMatchStanding` 增加第四个参数 `rewardRows`。在它现有的事务里，对每一行执行：

```sql
INSERT INTO player_rank_rewards (uid, tier_peak, star_peaks, claimed, tickets)
VALUES (?, ?, ?, '[]', 0)
ON CONFLICT(uid) DO UPDATE SET
  tier_peak = MAX(player_rank_rewards.tier_peak, excluded.tier_peak),
  star_peaks = excluded.star_peaks
```

写入前在 JavaScript 里把旧的 `star_peaks` 和新的按位置取较大值，再把合并结果写进去。这样掉段不会把星数写低。`awardKey` 已存在时保持现在的提前返回，奖励行也不写。

`getRewardRecord`、`saveRewardRecord`、`claimRewardTickets`、`getMatchSettings`、`saveMatchSettings` 按接口读写这两张表。`claimRewardTickets` 用事务：读出 `claimed`，已经包含条件就返回 `null`；否则追加条件，并把 `tickets` 加上本次张数。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/rankSettle.test.js`

Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add server/db/index.js server/rankSettle.test.js
git commit -m "feat: 把抽卡券和匹配配置写入同一套存档"
```

---

### Task 4: 排位页接口和结算时抬高奖励

**Files:**
- Modify: `server/features/rank.js`
- Modify: `server/features.test.js:170-175`
- Test: `server/features.test.js`

**Interfaces:**
- Consumes: `api.findAccount(token)`、`api.formatScore(points)`、Task 2 的纯函数、Task 3 的数据库函数。`planStandingUpdates` 现在会给出 `milestones`。
- Produces:
  - `GET /api/ranked?token=` 返回 `{ ok, tierName, stars, progressLine, pointsText, tickets, rewards }`。
  - `POST /api/ranked/claim`，JSON 是 `{ token, conditionId }`。失败时 `{ ok: false, error }`，句子用 Task 2 的三句。
  - `settleMatchRank` 在 `settleMatchStanding` 返回真之后，把每个变化前的段位补记再叠加上 `milestones`，放进第四个参数。

- [ ] **Step 1: Write the failing test**

把 `server/features.test.js` 里「rank module has no route of its own」改成断言：

```javascript
assert.deepEqual(rank.httpClaims, [
  { method: 'GET', pathname: '/api/ranked' },
  { method: 'POST', pathname: '/api/ranked/claim' },
]);
```

`handleHttp` 对 `http://localhost/nope` 仍返回 `false`。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/features.test.js`

Expected: FAIL，`httpClaims` 仍是空数组。

- [ ] **Step 3: Write minimal implementation**

`server/features/rank.js` 登记上面两条 `httpClaims`。`handleHttp` 只处理这两条，其余返回 `false`。

`GET /api/ranked`：没有凭证时返回 401 和 `{ ok: false, error: '账号无效或不存在，请重新登录' }`。没有奖励行时，用 `rewardPeaksFromRank(storedRank(uid))` 建立第一行。累计积分读这个账号在 `leaderboard` 里的 `points`，没有记录时是 0，展示用 `api.formatScore`。`rewards` 用 `rewardList`。列表状态在 JSON 里写成规格用的中文：`ready` 是「可领取」，`claimed` 是「已领取」，`locked` 是「未达到」。

`POST /api/ranked/claim`：先按上面的规则保证奖励行存在，再调用 `decideRewardClaim`。成功后调用 `claimRewardTickets`。如果数据库返回 `null`，响应 `{ ok: false, error: '已经领过' }`。

`settleMatchRank` 在调用 `planStandingUpdates` 之后，为每个 `planned.rankRows` 对应的 uid 计算：

```javascript
const before = storedRank(uid);
const base = getRewardRecord(uid)
  ? { tierPeak: record.tierPeak, starPeaks: record.starPeaks }
  : rewardPeaksFromRank(before);
const next = raiseRewardPeaks(base, change.milestones);
```

把 `{ uid, tierPeak, starPeaks }` 作为 `settleMatchStanding` 的第四个参数。结算键已存在时不计算、不写。

在 `server/index.js` 的 `handleHttp` 顺序里，`rank.handleHttp` 保持在它现在的位置。`httpClaims` 数组里的 `rank.httpClaims` 也会因此不再是空的，不需要新的登记行。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/features.test.js`

Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add server/features/rank.js server/features.test.js server/index.js
git commit -m "feat: 排位页可以读取段位并领取抽卡券"
```

---

### Task 5: 组队、邀请和两条队列

**Files:**
- Create: `server/features/matchmaking.js`
- Create: `server/matchmaking.test.js`
- Modify: `server/index.js`
- Modify: `server/features.test.js`
- Test: `server/matchmaking.test.js`

**Interfaces:**
- Consumes: `packParties`、`presetError`。依赖由调用方注入：`now()`、`account(uid)` 返回 `{ uid, name, lordId }` 或 `null`、`inRoom(uid)`、`preset(mode)` 返回 `{ mode, capacity, levelOneCities }` 或 `null`、`openRoom({ origin, members })` 返回 `{ roomId, roomName, roomCode }`。
- Produces:
  - `createMatchmaker(deps)`。
  - `state(uid)`、`candidates(uid)`、`invite(uid, targetUid)`、`answer(uid, accept)`、`leave(uid)`、`start(uid)`、`cancel(uid)`。失败对象是 `{ ok: false, error }`，句子只用规格里的原句。
  - `openRoom` 收到的 `members` 按凑中的队伍顺序展开，队内队长在前。
  - HTTP：`GET /api/match/state`、`GET /api/match/candidates`、`POST /api/match/invite`、`POST /api/match/answer`、`POST /api/match/leave`、`POST /api/match/start`、`POST /api/match/cancel`。凭证用 `api.findAccount`。

- [ ] **Step 1: Write the failing test**

把下面的文件写成 `server/matchmaking.test.js`。

```javascript
import assert from 'node:assert/strict';
import test from 'node:test';
import { createMatchmaker } from './features/matchmaking.js';

function harness() {
  let now = 10_000;
  const accounts = new Map([
    [1, { uid: 1, name: '队长', lordId: 7 }],
    [2, { uid: 2, name: '张三', lordId: 0 }],
    [3, { uid: 3, name: '李四', lordId: 8 }],
  ]);
  const rooms = new Set();
  const opened = [];
  const maker = createMatchmaker({
    now: () => now,
    account: (uid) => accounts.get(uid) || null,
    inRoom: (uid) => rooms.has(uid),
    preset: () => ({ mode: 'hegemony', capacity: 12, levelOneCities: 12 }),
    openRoom: (request) => {
      opened.push(request);
      return { roomId: 'room-9', roomName: '匹配10001', roomCode: '10001' };
    },
  });
  return { maker, accounts, rooms, opened, advance: (ms) => { now += ms; } };
}

test('没有主公的队员不能开始', () => {
  const { maker } = harness();
  maker.state(1, 'match');
  maker.state(2, 'match');
  assert.equal(maker.invite(1, 2).ok, true);
  assert.equal(maker.answer(2, true).ok, true);
  assert.deepEqual(maker.start(1), { ok: false, error: '张三还没有选择主公，不能开始' });
});

test('15 秒没有大厅查询就取消整队匹配', () => {
  const { maker, accounts, advance } = harness();
  accounts.get(2).lordId = 9;
  maker.state(1, 'match');
  maker.state(2, 'match');
  maker.invite(1, 2);
  maker.answer(2, true);
  assert.equal(maker.start(1).ok, true);
  advance(16_000);
  const view = maker.state(1, 'match');
  assert.equal(view.queued, false);
  assert.equal(view.error, '有人离开，已取消匹配');
});

test('凑满 12 个单人后按入队顺序开房', () => {
  const box = harness();
  box.accounts.get(2).lordId = 1;
  for (let uid = 4; uid <= 12; uid += 1) {
    box.accounts.set(uid, { uid, name: `玩家${uid}`, lordId: 1 });
  }
  for (let uid = 1; uid <= 12; uid += 1) {
    box.maker.state(uid, 'match');
    assert.equal(box.maker.start(uid).ok, true);
  }
  assert.equal(box.opened.length, 1);
  assert.equal(box.opened[0].origin, 'match');
  assert.deepEqual(box.opened[0].members.map((item) => item.uid), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.equal(box.maker.state(1, 'match').found.roomId, 'room-9');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/matchmaking.test.js`

Expected: FAIL，找不到模块。

- [ ] **Step 3: Write minimal implementation**

`createMatchmaker` 用五张 `Map`：队伍、uid 到队伍、邀请、大厅查询时间、匹配成功。队伍记录 `{ id, leaderUid, mode, members, queued }`。`state(uid, mode)` 先刷新这个 uid 的查询时间。这个 uid 还没有队伍时，创建一支只有自己的队伍，模式用这次传入的 `mode`。已经有队伍时不改模式，也不换队长。然后剔除超过 15 秒的队员；排队中的队伍因此被取消时，留下 `error: '有人离开，已取消匹配'`。`state` 和 `start` 成功之后都对两条队列调用 `packParties`。

`start` 按规格的顺序检查：不是队长、有人不在大厅或不在 15 秒内、有人没选主公、预设缺失、预设不可用。主公缺失时把这些名字用「、」连起来，接「还没有选择主公，不能开始」。成功后把整队放进 `mode` 对应的队列。

`invite` 拒绝这些情况，句子依次对应：队伍已满、队伍已经开始匹配、对方不在游戏大厅、对方已经在房间里、对方已经在队伍里、对方正在处理别的邀请。`answer(uid, false)` 删除邀请。接受时队伍已满返回「队伍已满」；队伍已经在排队返回「队伍已经开始匹配」；邀请已经不在了，返回「队伍已解散」。这三种失败都不改队伍成员。

`leave(uid)`：这个人在排队中的队伍里时，整队先退出队列并记下「有人离开，已取消匹配」。离开的是队长时，删除整队，其他成员下一次 `state` 看到 `error: '队伍已解散'`。离开的是队员时，只把他移出队伍。

开房成功后解散被选中的队伍，给每个 uid 记下 `{ roomId, roomName, roomCode, origin, until: now + 15000 }`。`state` 在 `until` 之前返回 `found`。

模块导出一个使用 `api` 的单例。`api.accountBrief(uid)` 由账号模块提供 `{ uid, name, lordId }`，`lordId` 用现有的 `api.lordPickOf(uid)`。`api.accountInRoom(uid)` 由房间模块提供。`api.matchPreset(mode)` 读 Task 3 的配置，并到 `roomDrafts` 里取出 `mode`、`fixed.capacity`、一级城数量。`api.openMatchRoom({ origin, members })` 在 Task 6 实现；这一步先把调用接上，任务 6 完成前不要从大厅点开始。

HTTP 六条路径都要求 `api.findAccount`。`POST` 从 JSON 读取 `token`、`targetUid`、`accept`。`state` 的查询参数还读 `mode`，只接受 `match` 或 `ranked`。

在 `server/index.js` 导入这个模块，放进 `mergeWsHandlers`、`mergeHttpClaims`，并在 `createServer` 里于 `rank.handleHttp` 之前调用 `matchmaking.handleHttp`。

`server/features.test.js` 增加一项：匹配模块的 `wsHandlers` 是空对象，`httpClaims` 正好是上面七条路径。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/matchmaking.test.js`

Expected: PASS，3 项测试通过。

然后再跑：`node --test server/features.test.js`

Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add server/features/matchmaking.js server/matchmaking.test.js server/index.js server/features.test.js server/features/accounts.js server/features/rooms.js
git commit -m "feat: 游戏大厅可以组队并进入两条队列"
```

这一步如果 `rooms.js` 还没有 `accountInRoom` 和 `openMatchRoom`，就先在 `api` 上放两个能被 Task 6 替换的函数：`accountInRoom` 返回 `false`，`openMatchRoom` 抛出「匹配房间已不能使用」。不要把未完成的开房逻辑塞进这一次提交。

---

### Task 6: 按预设开房并区分结算

**Files:**
- Modify: `server/features/rooms.js`
- Modify: `server/index.js` 里恢复房间的那一段
- Test: `server/matchmakingTable.test.js` 已覆盖 `settlesRank`。这一步再加 `server/features.test.js` 的源码断言。

**Interfaces:**
- Consumes: `settlesRank(origin)`、`api.roomDraftConfig(draft)`、`api.addRoom`、`api.mapLevelOneCount`。`openMatchRoom` 的参数是 Task 5 的 `{ origin, members }`。
- Produces:
  - 房间字段 `origin` 和 `matchRoster`。`matchRoster` 是 `{ uid, seat }[]`。
  - `api.openMatchRoom({ origin, members })` 返回 `{ roomId, roomName, roomCode }`。
  - `api.accountInRoom(uid)` 在任一房间的在座玩家里找到这个 uid 时返回 `true`。
  - 大厅消息和 `round-end` 带上 `origin`。来源是 `match` 或 `ranked` 时，`round-end` 再带 `hallReturn: true`。

- [ ] **Step 1: Write the failing test**

在 `server/features.test.js` 增加一项，读取 `server/features/rooms.js` 的源码：

```javascript
test('匹配房间跳过段位结算，排位房间仍结算', () => {
  const source = fs.readFileSync(new URL('./features/rooms.js', import.meta.url), 'utf8');
  assert.match(source, /settlesRank\(currentRoom\(\)\?\.origin\)/);
  assert.match(source, /不能进入这间房间/);
  assert.match(source, /有人没有进入房间，匹配已取消/);
  assert.match(source, /hallReturn/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/features.test.js`

Expected: FAIL，源码里还没有这些句子。

- [ ] **Step 3: Write minimal implementation**

`addRoom` 保存 `origin: options.origin === 'ranked' ? 'ranked' : (options.origin === 'match' ? 'match' : '')`。`saveRoomsConfig` 写出 `origin` 和 `matchRoster`。`server/index.js` 恢复房间时传回 `origin`，并在 `addRoom` 之后把 `matchRoster` 赋回去。

`openMatchRoom`：

- 用 `api.matchPreset` 再校验一次。失败时抛出对应的规格句子。
- `addRoom` 使用草稿的 `fixed`、`fixedMap`、`cityLevels`、`runtime`、`ruleId`、`ruleLabel`、`mode`。`listed: false`，`playerCreated: false`，`systemHosted: true`。
- 房间号分配后，把名字改成「匹配」或「排位」加上 5 位房间号，最长 12 个字。
- `matchRoster` 按 `members` 的顺序从座位 1 开始。
- 15 秒后如果在座人数仍少于名单人数，销毁房间。已经连上的玩家收到 `{ t: 'hall-return', text: '有人没有进入房间，匹配已取消' }`。

`handleRoomConnection` 在分配座位前：来源是 `match` 或 `ranked`，而 uid 不在 `matchRoster` 里，就发送「不能进入这间房间」并关闭连接。名单里的 uid 使用预留座位，`ready` 设为 `true`。玩家对象放进房间后调用 `maybeAutoStart()`。

`endRound` 里现有的 `settleMatchRank` 调用改成先看 `settlesRank(currentRoom()?.origin)`。

`finishResultToIdle` 开头：来源是 `match` 或 `ranked` 时，向在座玩家发送 `{ t: 'hall-return', text: '本局已结束' }`，然后 `removeRoomById` 并 `saveRoomsConfig`，不再回到房间空闲态。

倒计时被取消，或开局前有人离开这种房间时，走同一条销毁。提示用「有人离开，已取消匹配」。

`lobbyPayload` 和 `roundEndPayload` 加上 `origin`。后一个在这两种来源上加 `hallReturn: true`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/features.test.js`

Expected: PASS。

再跑：`node --test server/matchmakingTable.test.js`

Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add server/features/rooms.js server/index.js server/features.test.js
git commit -m "feat: 凑满 12 人后按预设开匹配房间或排位房间"
```

---

### Task 7: 后台匹配配置

**Files:**
- Modify: `server/features/admin.js`
- Modify: `client/admin/index.html`
- Modify: `client/admin/admin.js`
- Modify: `server/features.test.js`

**Interfaces:**
- Consumes: `getMatchSettings`、`saveMatchSettings`、`roomDrafts`、`presetError`。
- Produces: `GET /api/admin/state` 的现有响应增加 `matchSettings`。`PUT /api/admin/match-settings` 保存 `{ matchDraftId, rankedDraftId, rewards }`。校验失败时 400，正文 `{ error }` 用 `presetError` 的句子，原来的配置不变。

- [ ] **Step 1: Write the failing test**

在 `server/features.test.js` 增加一项，读取后台页面和 `admin.js`：

```javascript
test('后台房间管理有匹配配置', () => {
  const html = fs.readFileSync(new URL('../client/admin/index.html', import.meta.url), 'utf8');
  const admin = fs.readFileSync(new URL('../client/admin/admin.js', import.meta.url), 'utf8');
  assert.match(html, /id="matchDraftSelect"/);
  assert.match(html, /id="rankedDraftSelect"/);
  assert.match(html, /每升一星/);
  assert.match(admin, /\/api\/admin\/match-settings/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/features.test.js`

Expected: FAIL，页面里还没有这两个下拉框。

- [ ] **Step 3: Write minimal implementation**

`client/admin/index.html` 的房间管理视图里加一块面板，标题是「匹配配置」。两个下拉框的 id 是 `matchDraftSelect`、`rankedDraftSelect`。奖励输入按爵位分组：庶、男、子、伯、侯、公各有「升到该爵位」和每一星；王、皇各有「升到该爵位」和「每升一星」。保存按钮 id 是 `saveMatchSettingsBtn`。

`adminState()` 带上 `matchSettings`。`PUT /api/admin/match-settings` 先用两间已保存房间调用 `presetError`。任一失败就 400，不写数据库。通过后调用 `saveMatchSettings`。张数缺省写成 0，负数写成 0。

`client/admin/admin.js` 在刷新房间管理时，用 `roomDrafts` 填两个下拉框，用 `matchSettings` 填张数。保存按钮把这块面板提交到 `PUT /api/admin/match-settings`。失败时把 `error` 写进房间管理已有的状态行。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/features.test.js`

Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add server/features/admin.js client/admin/index.html client/admin/admin.js server/features.test.js
git commit -m "feat: 后台可以配置匹配房间和抽卡券"
```

---

### Task 8: 游戏大厅的排位页和组队页

**Files:**
- Modify: `client/hall.html`
- Create: `client/js/modules/matchmaking.js`
- Modify: `client/js/main.js`
- Modify: `client/js/modules/roomPicker.js`
- Modify: `client/js/modules/session.js`
- Modify: `client/css/style.css`
- Modify: `server/features.test.js`

**Interfaces:**
- Consumes: Task 4 和 Task 5 的 HTTP，Task 6 的 `hall-return`、`round-end.hallReturn`。`enterRoom(room)` 从 `roomPicker.js` 导出。
- Produces: 游戏大厅里的「排位」页和两种组队页。匹配成功后先显示「匹配成功」，再调用 `enterRoom`。

- [ ] **Step 1: Write the failing test**

在 `server/features.test.js` 现有的客户端文案测试里追加：

```javascript
assert.match(hall, /id="rankedPage"/);
assert.match(hall, /id="matchPage"/);
assert.match(hall, /抽卡券奖励/);
assert.match(session, /返回大厅/);
assert.doesNotMatch(picker, /匹配模式还没开放/);
assert.doesNotMatch(picker, /排位模式还没开放/);
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/features.test.js`

Expected: FAIL，`hall.html` 里还没有 `rankedPage`。

- [ ] **Step 3: Write minimal implementation**

`client/hall.html` 在 `#roomPicker` 里加两块 `section.hall-page`：

- `#rankedPage`：`#rankedTier`、`#rankedProgress`、`#rankedPoints`、`#rankedTickets`、`#rankedRewardBtn`、`#rankedStartBtn`、`#rewardList`。
- `#matchPage`：四个 `#matchSlots` 位子、`#matchCandidates`、`#matchStartBtn`、`#matchCancelBtn`、`#matchHint`。

`roomPicker.js` 把 `enterRoom` 改成导出。删掉 `hallMatchBtn` 和 `hallRankModeBtn` 的「还没开放」监听。

`client/js/modules/matchmaking.js` 导出 `initMatchmaking({ enterRoom })`：

- 点「匹配模式」打开组队页，请求 `GET /api/match/state?token=&mode=match`。
- 点「排位模式」先请求 `GET /api/ranked?token=`，填爵位、进度、累计积分和抽卡券。点「开始排位」再打开组队页，`mode=ranked`。
- 停留在游戏大厅时每秒查询一次 `state`。响应里的 `invite` 显示接受和拒绝，分别 `POST /api/match/answer`，JSON 是 `{ token, accept }`。
- 队长点空位时请求 `GET /api/match/candidates?token=`。点名字时 `POST /api/match/invite`，JSON 是 `{ token, targetUid }`。
- 「开始匹配」或「开始排位」调用 `POST /api/match/start`。`queued` 为真时显示队列人数和「取消匹配」。取消调用 `POST /api/match/cancel`。
- 返回按规格：队长调用的离开会解散；队员调用 `POST /api/match/leave`。服务端已经在离开时处理排队，客户端只显示返回的 `error`。
- `found` 出现时，`#matchHint` 写成「匹配成功」，然后调用 `enterRoom({ id: found.roomId, name: found.roomName, code: found.roomCode })`。同一个 `roomId` 只进入一次。
- 「抽卡券奖励」列出 `rewards`。状态是「可领取」的行可以 `POST /api/ranked/claim`，JSON 是 `{ token, conditionId }`。成功后重新请求 `GET /api/ranked`。

`main.js` 在 `initRoomPicker()` 之后调用 `initMatchmaking({ enterRoom })`。

`session.js` 的 `renderRoundResultCountdown`：最近一条 `round-end` 的 `hallReturn` 为真时，按钮文字用「返回大厅」，倒计时写成「返回大厅 10s」这种形式。`hall-return` 的监听走现有的退出对局回到游戏大厅的路径，并把 `text` 写进大厅提示。

`style.css` 让四个位子横排，空位和奖励列表沿用大厅现有的按钮、列表间距。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/features.test.js`

Expected: PASS。

再跑：

```bash
node --test server/matchmakingTable.test.js
node --test server/rankTable.test.js
node --test server/rankSettle.test.js
node --test server/matchmaking.test.js
```

Expected: 四条都 PASS。

- [ ] **Step 5: Commit**

```bash
git add client/hall.html client/js/modules/matchmaking.js client/js/main.js client/js/modules/roomPicker.js client/js/modules/session.js client/css/style.css server/features.test.js
git commit -m "feat: 游戏大厅可以组队匹配和领取排位奖励"
```
