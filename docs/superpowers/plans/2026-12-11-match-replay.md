# 对局回放 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 开局前打开「记录回放」的玩家，在结算时把整场回放存进当前浏览器，并能暂停、倍速、拖动时间轴、跟随某一名玩家；分享上传后服务器只留 24 小时。

**Architecture:** 纯函数负责差量帧、播放时刻和分享码。对局进行时每个房间在内存里每秒取一帧，结算时只让本局接收人领取，离开结算就丢掉。客户端把文件放进 IndexedDB，观看时把还原出的局面写进现有的地图状态，沿用现在的画法。

**Tech Stack:** Node.js ES modules、`node:test`、`node:sqlite`、现有 WebSocket / HTTP 登记、IndexedDB、`client/hall.html` 的设置页和结算页。

## Global Constraints

- 服务器不保留对局回放。只有开局前已经打开「记录回放」的玩家，才会在结算时收到这份文件，并把它存进当前浏览器。
- 局中或结算时修改开关，从下一局生效。没有接收人的房间不记。每个正在记录的房间各记各的。
- 取样间隔 1 秒，从开局记到对局结束，不设时长上限。第一帧是完整局面，之后每一帧只记变化。不补假帧。
- 回放文件版本为 1。对局编号是「房间编号-开局时刻」。
- 操作是服务器已经接受的、会改变局面或资源的玩家请求。每条含时间、玩家、一句当时写好的短文案、以及地图坐标（有坐标时）。聊天和不发出去的草稿不进文件。
- 结算阶段可以重复领取。玩家回到房间或游戏大厅，或者结算被关掉，服务器丢掉这份内存。对局中途重启则这场没有回放。
- 本机用 IndexedDB，库名 `rts-replays`。不限制场数。空间不够时提示「本机空间不够，回放没保存」，不覆盖已有文件。
- 分享是 `POST /api/replay/share`。回放码 8 位，字符集 `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`。文件写到 `server/data/replays/`，满 24 小时删除。服务器重启不提前删除未到期的分享。
- 单次上传最大 32MB。超过时提示「文件太大，分享失败」，本机文件保留。
- 领取是 `GET /api/replay/claim/:matchId`，只有本局接收人能取。分享读取是 `GET /api/replay/shared/:code`。开关是 `GET /api/replay/setting` 与 `POST /api/replay/setting`。这些接口都要带现有的账号凭证。
- 回放码不存在或已过期时，提示「回放不存在或已超过 1 天」。
- 设置页包含开关、本机列表、删除、分享、回放码。结算页只在写入成功后显示「观看回放」。
- 播放条有暂停、1 倍、2 倍、4 倍，以及按对局秒数拖动的时间轴。跟随玩家时换镜头、他的钱粮兵荣誉、他的操作标记。观看者仍可拖动和缩放。观看时不能出兵、建造或发计谋。
- 从结算进来的，退出回到结算。从设置进来的，退出回到设置。聊天区仍是现在的真实聊天。
- 模块之间不互相 import。`server/index.js` 只登记 `wsHandlers`、`httpClaims`、`handleHttp`。
- 测试在 PowerShell 里一条一条跑，不把多个文件交给同一次 `node --test`。

## File Structure

- Create: `server/replayFormat.js` — 差量帧、施加差量、操作条目、对局编号。
- Create: `server/replayFormat.test.js` — 上面这些纯函数。
- Create: `server/replayShare.js` — 回放码、32MB、24 小时、磁盘文件。
- Create: `server/replayShare.test.js` — 用临时目录和注入的时钟。
- Create: `server/replaySession.js` — 一个房间的内存记录、领取和丢弃。
- Create: `server/replaySession.test.js` — 没有接收人、领取权限、离开结算。
- Modify: `server/db/index.js` — `users.replay_enabled`，以及读取、保存。
- Create: `server/features/replay.js` — HTTP、取样定时器、结算通知。
- Modify: `server/index.js` — 登记这个模块。
- Modify: `server/features/rooms.js` — 开局开始记、结算可领取、离开结算丢掉。
- Modify: `server/features/marches.js`、`buildings.js`、`shop.js`、`schemes.js`、`factions.js`、`cities.js`、`transport.js`、`trade.js`、`fortresses.js`、`estates.js` — 接受操作时写一句文案。
- Create: `client/js/replayPlayback.js` — 还原某一时刻、60 秒缓存、跟随玩家的标记。
- Create: `client/js/replayPlayback.test.js` — 播放时刻和跟随。
- Create: `client/js/modules/replay.js` — 设置页、IndexedDB、领取、播放条。
- Modify: `client/hall.html` — 设置页和结算按钮、播放条。
- Modify: `client/js/modules/session.js` — 收下 `replay-ready`。
- Modify: `client/js/modules/state.js` — 观看中的局面。
- Modify: `client/js/modules/view.js` — 观看时用回放时钟，并挡住地图操作。
- Modify: `client/js/main.js` — 初始化回放模块。

---

### Task 1: 差量帧

**Files:**
- Create: `server/replayFormat.js`
- Test: `server/replayFormat.test.js`

**Interfaces:**
- Consumes: 无
- Produces: `matchReplayId(roomId, startedAt)`、`diffFrame(prev, next)`、`applyFrames(base, frames)`、`actionEntry({ t, uid, text, x, y })`

- [ ] **Step 1: Write the failing test**

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import { actionEntry, applyFrames, diffFrame, matchReplayId } from './replayFormat.js';

test('对局编号用房间编号和开局时刻', () => {
  assert.equal(matchReplayId('room-1', 1000), 'room-1-1000');
});

test('第一帧保留全部局面，之后只留变化', () => {
  const first = diffFrame(null, {
    t: 0,
    day: 1,
    cities: [{ id: 'a', ownerUid: 1, level: 1 }],
    marches: [{ id: 'm1', uid: 1, x: 2, y: 3, troops: 10, status: 'marching' }],
    battles: [],
    resources: [{ uid: 1, money: 5, food: 6, troops: 7, honor: 8 }],
  });
  assert.equal(first.full, true);
  assert.equal(first.cities.length, 1);
  const second = diffFrame(first, {
    t: 1000,
    day: 1,
    cities: [{ id: 'a', ownerUid: 2, level: 1 }],
    marches: [],
    battles: [{ id: 'b1', cityId: 'a', x: 2, y: 3 }],
    resources: [{ uid: 1, money: 9, food: 6, troops: 7, honor: 8 }],
  });
  assert.equal(second.full, undefined);
  assert.deepEqual(second.cities, [{ id: 'a', ownerUid: 2, level: 1 }]);
  assert.deepEqual(second.marchesRemoved, ['m1']);
  assert.equal(second.resources[0].money, 9);
  assert.equal(second.resources[0].food, undefined);
});

test('从第一帧施加差量得到目标时刻的局面', () => {
  const frames = [
    diffFrame(null, {
      t: 0, day: 1,
      cities: [{ id: 'a', ownerUid: 1, level: 1 }],
      marches: [{ id: 'm1', uid: 1, x: 0, y: 0, troops: 4, status: 'marching' }],
      battles: [],
      resources: [{ uid: 1, money: 1, food: 1, troops: 1, honor: 1 }],
    }),
  ];
  frames.push(diffFrame(frames[0], {
    t: 1000, day: 2,
    cities: [{ id: 'a', ownerUid: 1, level: 1 }],
    marches: [{ id: 'm1', uid: 1, x: 3, y: 4, troops: 4, status: 'marching' }],
    battles: [],
    resources: [{ uid: 1, money: 1, food: 1, troops: 1, honor: 2 }],
  }));
  const world = applyFrames(frames, 1000);
  assert.equal(world.day, 2);
  assert.equal(world.marches[0].x, 3);
  assert.equal(world.resources[0].honor, 2);
});

test('操作条目带着时间和文案', () => {
  assert.deepEqual(actionEntry({ t: 1500, uid: 7, text: '出兵 100', x: 4, y: 5 }), {
    t: 1500, uid: 7, text: '出兵 100', x: 4, y: 5,
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/replayFormat.test.js`

Expected: FAIL，找不到 `./replayFormat.js`

- [ ] **Step 3: Write minimal implementation**

```javascript
export function matchReplayId(roomId, startedAt) {
  return `${roomId}-${Number(startedAt) || 0}`;
}

function byId(list) {
  const map = new Map();
  for (const row of list || []) map.set(String(row.id), row);
  return map;
}

function resourceMap(list) {
  const map = new Map();
  for (const row of list || []) map.set(Number(row.uid), row);
  return map;
}

function changedResource(prev, next) {
  const out = { uid: next.uid };
  let changed = false;
  for (const key of ['money', 'food', 'troops', 'honor']) {
    if (!prev || prev[key] !== next[key]) {
      out[key] = next[key];
      changed = true;
    }
  }
  return changed ? out : null;
}

export function diffFrame(prev, next) {
  if (!prev) return { ...next, full: true };
  const prevCities = byId(prev.cities);
  const cities = [];
  for (const city of next.cities || []) {
    const old = prevCities.get(String(city.id));
    if (!old || old.ownerUid !== city.ownerUid || old.level !== city.level) cities.push(city);
  }
  const prevMarches = byId(prev.marches);
  const marches = [];
  const seen = new Set();
  for (const march of next.marches || []) {
    seen.add(String(march.id));
    const old = prevMarches.get(String(march.id));
    if (!old || JSON.stringify(old) !== JSON.stringify(march)) marches.push(march);
  }
  const marchesRemoved = [...prevMarches.keys()].filter((id) => !seen.has(id));
  const prevBattles = byId(prev.battles);
  const battles = [];
  const seenBattles = new Set();
  for (const battle of next.battles || []) {
    seenBattles.add(String(battle.id));
    const old = prevBattles.get(String(battle.id));
    if (!old || JSON.stringify(old) !== JSON.stringify(battle)) battles.push(battle);
  }
  const battlesRemoved = [...prevBattles.keys()].filter((id) => !seenBattles.has(id));
  const prevResources = resourceMap(prev.resources);
  const resources = [];
  for (const row of next.resources || []) {
    const changed = changedResource(prevResources.get(Number(row.uid)), row);
    if (changed) resources.push(changed);
  }
  const frame = { t: next.t };
  if (prev.day !== next.day) frame.day = next.day;
  if (cities.length) frame.cities = cities;
  if (marches.length) frame.marches = marches;
  if (marchesRemoved.length) frame.marchesRemoved = marchesRemoved;
  if (battles.length) frame.battles = battles;
  if (battlesRemoved.length) frame.battlesRemoved = battlesRemoved;
  if (resources.length) frame.resources = resources;
  return frame;
}

function applyOne(world, frame) {
  const next = {
    t: frame.t,
    day: frame.day != null ? frame.day : world.day,
    cities: world.cities.map((row) => ({ ...row })),
    marches: world.marches.map((row) => ({ ...row })),
    battles: world.battles.map((row) => ({ ...row })),
    resources: world.resources.map((row) => ({ ...row })),
  };
  for (const city of frame.cities || []) {
    const index = next.cities.findIndex((row) => row.id === city.id);
    if (index >= 0) next.cities[index] = { ...next.cities[index], ...city };
    else next.cities.push({ ...city });
  }
  for (const id of frame.marchesRemoved || []) {
    next.marches = next.marches.filter((row) => String(row.id) !== String(id));
  }
  for (const march of frame.marches || []) {
    const index = next.marches.findIndex((row) => String(row.id) === String(march.id));
    if (index >= 0) next.marches[index] = { ...next.marches[index], ...march };
    else next.marches.push({ ...march });
  }
  for (const id of frame.battlesRemoved || []) {
    next.battles = next.battles.filter((row) => String(row.id) !== String(id));
  }
  for (const battle of frame.battles || []) {
    const index = next.battles.findIndex((row) => String(row.id) === String(battle.id));
    if (index >= 0) next.battles[index] = { ...next.battles[index], ...battle };
    else next.battles.push({ ...battle });
  }
  for (const row of frame.resources || []) {
    const index = next.resources.findIndex((item) => Number(item.uid) === Number(row.uid));
    if (index >= 0) next.resources[index] = { ...next.resources[index], ...row };
    else next.resources.push({ ...row });
  }
  return next;
}

export function applyFrames(frames, at) {
  let world = { t: 0, day: 1, cities: [], marches: [], battles: [], resources: [] };
  for (const frame of frames || []) {
    if (frame.t > at) break;
    world = frame.full ? {
      t: frame.t,
      day: frame.day,
      cities: (frame.cities || []).map((row) => ({ ...row })),
      marches: (frame.marches || []).map((row) => ({ ...row })),
      battles: (frame.battles || []).map((row) => ({ ...row })),
      resources: (frame.resources || []).map((row) => ({ ...row })),
    } : applyOne(world, frame);
  }
  return world;
}

export function actionEntry({ t, uid, text, x, y }) {
  const entry = { t: Number(t) || 0, uid: Number(uid) || 0, text: String(text || '') };
  if (x != null && y != null) {
    entry.x = Number(x);
    entry.y = Number(y);
  }
  return entry;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/replayFormat.test.js`

Expected: PASS，4 个测试

- [ ] **Step 5: Commit**

```powershell
git add server/replayFormat.js server/replayFormat.test.js
git commit -m "feat: add replay frame diffs"
```

---

### Task 2: 分享文件

**Files:**
- Create: `server/replayShare.js`
- Test: `server/replayShare.test.js`

**Interfaces:**
- Consumes: 无
- Produces: `REPLAY_SHARE_MAX_BYTES`、`createShareStore({ dir, now, ttlMs, random, writeFile, readFile, unlink, readdir })`。`store.save(body)` 返回 `{ ok, code, expiresAt, error }`。`store.read(code)` 返回 `{ ok, body }` 或 `{ ok:false, error }`。`store.sweep()` 删除到期文件。

- [ ] **Step 1: Write the failing test**

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import { REPLAY_SHARE_MAX_BYTES, createShareStore } from './replayShare.js';

function memoryFs() {
  const files = new Map();
  return {
    files,
    writeFile(name, body) { files.set(name, body); },
    readFile(name) { return files.get(name) || null; },
    unlink(name) { files.delete(name); },
    readdir() { return [...files.keys()]; },
  };
}

test('超过 32MB 不发回放码', () => {
  const fs = memoryFs();
  const store = createShareStore({ dir: 'replays', now: () => 0, ...fs });
  const big = Buffer.alloc(REPLAY_SHARE_MAX_BYTES + 1);
  const saved = store.save(big);
  assert.equal(saved.ok, false);
  assert.equal(saved.error, '文件太大，分享失败');
  assert.equal(fs.files.size, 0);
});

test('回放码 24 小时内可以取，到期后删除', () => {
  const fs = memoryFs();
  let now = 1_000;
  const store = createShareStore({
    dir: 'replays',
    now: () => now,
    random: () => 0,
    ...fs,
  });
  const saved = store.save(Buffer.from('{"v":1}'));
  assert.equal(saved.ok, true);
  assert.equal(saved.code, 'AAAAAAAA');
  assert.equal(store.read(saved.code).ok, true);
  now = saved.expiresAt + 1;
  assert.deepEqual(store.read(saved.code), { ok: false, error: '回放不存在或已超过 1 天' });
  assert.equal(fs.files.size, 0);
});

test('新的 store 能读到还没到期的文件', () => {
  const fs = memoryFs();
  let now = 1_000;
  const first = createShareStore({ dir: 'replays', now: () => now, random: () => 0, ...fs });
  const saved = first.save(Buffer.from('{"v":1}'));
  const second = createShareStore({ dir: 'replays', now: () => now, random: () => 0, ...fs });
  assert.equal(second.read(saved.code).ok, true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/replayShare.test.js`

Expected: FAIL，找不到 `./replayShare.js`

- [ ] **Step 3: Write minimal implementation**

```javascript
export const REPLAY_SHARE_MAX_BYTES = 32 * 1024 * 1024;
export const REPLAY_SHARE_TTL_MS = 24 * 60 * 60 * 1000;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function codeFrom(random) {
  let code = '';
  for (let i = 0; i < 8; i += 1) {
    const index = Math.min(ALPHABET.length - 1, Math.floor(random() * ALPHABET.length));
    code += ALPHABET[index];
  }
  return code;
}

export function createShareStore(options) {
  const now = options.now || (() => Date.now());
  const ttlMs = options.ttlMs || REPLAY_SHARE_TTL_MS;
  const random = options.random || Math.random;
  const records = new Map();
  const pathOf = (code) => `${options.dir}/${code}.json`;

  const expiresPath = (code) => `${options.dir}/${code}.expires`;

  function sweep() {
    const at = now();
    for (const [code, row] of [...records]) {
      if (row.expiresAt <= at) {
        options.unlink(pathOf(code));
        options.unlink(expiresPath(code));
        records.delete(code);
      }
    }
  }

  function load() {
    const prefix = `${options.dir}/`;
    for (const name of options.readdir()) {
      if (!String(name).endsWith('.expires')) continue;
      const code = String(name).startsWith(prefix)
        ? String(name).slice(prefix.length, -'.expires'.length)
        : String(name).slice(0, -'.expires'.length);
      const raw = options.readFile(name);
      const expiresAt = Number(Buffer.isBuffer(raw) ? raw.toString() : raw);
      if (expiresAt > now() && options.readFile(pathOf(code))) records.set(code, { expiresAt });
      else {
        options.unlink(pathOf(code));
        options.unlink(name);
      }
    }
  }

  load();
  return {
    sweep,
    save(body) {
      const bytes = Buffer.isBuffer(body) ? body : Buffer.from(body);
      if (bytes.length > REPLAY_SHARE_MAX_BYTES) {
        return { ok: false, error: '文件太大，分享失败' };
      }
      sweep();
      let code = codeFrom(random);
      while (records.has(code)) code = codeFrom(random);
      const expiresAt = now() + ttlMs;
      options.writeFile(pathOf(code), bytes);
      options.writeFile(expiresPath(code), Buffer.from(String(expiresAt)));
      records.set(code, { expiresAt });
      return { ok: true, code, expiresAt };
    },
    read(code) {
      sweep();
      const key = String(code || '').toUpperCase();
      const row = records.get(key);
      if (!row) return { ok: false, error: '回放不存在或已超过 1 天' };
      const body = options.readFile(pathOf(key));
      if (!body) return { ok: false, error: '回放不存在或已超过 1 天' };
      return { ok: true, body };
    },
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/replayShare.test.js`

Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add server/replayShare.js server/replayShare.test.js
git commit -m "feat: keep shared replays for one day"
```

---

### Task 3: 房间内存记录

**Files:**
- Create: `server/replaySession.js`
- Test: `server/replaySession.test.js`

**Interfaces:**
- Consumes: `matchReplayId`、`diffFrame`、`actionEntry`
- Produces: `createReplaySession(input)`。`input` 含 `roomId`、`roomName`、`startedAt`、`players`、`recipientUids`、`map`。方法：`sample(world, at)`、`action({ uid, text, x, y, at })`、`finish()`、`claim(uid)`、`drop()`、`recording`。

- [ ] **Step 1: Write the failing test**

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import { createReplaySession } from './replaySession.js';

const world = {
  day: 1,
  cities: [{ id: 'a', ownerUid: 1, level: 1 }],
  marches: [],
  battles: [],
  resources: [{ uid: 1, money: 1, food: 1, troops: 1, honor: 1 }, { uid: 2, money: 3, food: 3, troops: 3, honor: 3 }],
};

test('没有接收人就不记', () => {
  const session = createReplaySession({
    roomId: 'room-1', roomName: '试炼', startedAt: 50,
    players: [{ uid: 1, name: '甲' }], recipientUids: [], map: { cities: [] },
  });
  assert.equal(session.recording, false);
  session.sample(world, 50);
  session.finish();
  assert.equal(session.claim(1), null);
});

test('只有接收人能领取全体玩家的局面', () => {
  const session = createReplaySession({
    roomId: 'room-1', roomName: '试炼', startedAt: 50,
    players: [{ uid: 1, name: '甲' }, { uid: 2, name: '乙' }],
    recipientUids: [1],
    map: { cities: [{ id: 'a', name: '城', x: 1, y: 2 }] },
  });
  session.sample(world, 50);
  session.action({ uid: 1, text: '出兵 10', x: 1, y: 2, at: 80 });
  session.finish();
  assert.equal(session.claim(2), null);
  const file = session.claim(1);
  assert.equal(file.v, 1);
  assert.equal(file.matchId, 'room-1-50');
  assert.equal(file.frames[0].full, true);
  assert.equal(file.actions[0].text, '出兵 10');
  assert.equal(file.resourcesHidden, undefined);
  session.drop();
  assert.equal(session.claim(1), null);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/replaySession.test.js`

Expected: FAIL，找不到 `./replaySession.js`

- [ ] **Step 3: Write minimal implementation**

```javascript
import { actionEntry, diffFrame, matchReplayId } from './replayFormat.js';

export function createReplaySession(input) {
  const recipients = new Set((input.recipientUids || []).map((uid) => Number(uid)));
  const recording = recipients.size > 0;
  let prev = null;
  const frames = [];
  const actions = [];
  let file = null;
  let open = true;
  return {
    get recording() { return recording; },
    sample(world, at) {
      if (!recording || !open || file) return;
      const next = {
        t: Math.max(0, Number(at) - Number(input.startedAt)),
        day: world.day,
        cities: world.cities || [],
        marches: world.marches || [],
        battles: world.battles || [],
        resources: world.resources || [],
      };
      const frame = diffFrame(prev, next);
      frames.push(frame);
      prev = { ...next, full: true, cities: next.cities, marches: next.marches, battles: next.battles, resources: next.resources };
    },
    action({ uid, text, x, y, at }) {
      if (!recording || !open || file) return;
      actions.push(actionEntry({
        t: Math.max(0, Number(at) - Number(input.startedAt)),
        uid, text, x, y,
      }));
    },
    finish() {
      if (!recording || file) return null;
      file = {
        v: 1,
        matchId: matchReplayId(input.roomId, input.startedAt),
        roomName: input.roomName || '',
        startedAt: Number(input.startedAt) || 0,
        players: input.players || [],
        map: input.map || { cities: [] },
        frames,
        actions,
      };
      return file;
    },
    claim(uid) {
      if (!open || !file || !recipients.has(Number(uid))) return null;
      return file;
    },
    drop() {
      open = false;
      file = null;
    },
  };
}
```

`diffFrame` 的第二帧比较需要上一帧的完整局面。`sample` 里把 `prev` 设成带 `full: true` 的完整局面，这样 `diffFrame` 不会把它再当成第一帧。第一帧 `prev === null`，返回 `full: true`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/replaySession.test.js`

Expected: PASS，2 个测试

- [ ] **Step 5: Commit**

```powershell
git add server/replaySession.js server/replaySession.test.js
git commit -m "feat: keep a match replay in memory until claim"
```

---

### Task 4: 开关、领取和分享接口

**Files:**
- Modify: `server/db/index.js`
- Create: `server/features/replay.js`
- Modify: `server/index.js`
- Test: `server/replaySetting.test.js`

**Interfaces:**
- Consumes: `createReplaySession`、`createShareStore`、`getReplayEnabled`、`setReplayEnabled`
- Produces: `api.replayEnabled(uid)`、`api.beginReplay(input)`、`api.sampleReplay(world, at)`、`api.recordReplayAction(entry)`、`api.finishReplay()`、`api.dropReplay()`、`api.replayRecipients()`。HTTP 路径见 Global Constraints。WebSocket 消息 `replay-ready`：`{ t, matchId }`。

- [ ] **Step 1: Write the failing test**

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { ensureReplayEnabledColumn, readReplayFlag, writeReplayFlag } from './db/index.js';

test('旧用户表补上 replay_enabled，默认关', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE users (uid INTEGER PRIMARY KEY, name TEXT)`);
  db.prepare('INSERT INTO users (uid, name) VALUES (?, ?)').run(3, '甲');
  ensureReplayEnabledColumn(db);
  assert.equal(readReplayFlag(db, 3), false);
  writeReplayFlag(db, 3, true);
  assert.equal(readReplayFlag(db, 3), true);
  writeReplayFlag(db, 3, false);
  assert.equal(readReplayFlag(db, 3), false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/replaySetting.test.js`

Expected: FAIL，`ensureReplayEnabledColumn` 不是函数

- [ ] **Step 3: Write minimal implementation**

在 `server/db/index.js` 现有的 `users` 补列段落后面加：

```javascript
export function ensureReplayEnabledColumn(database) {
  const columns = database.prepare('PRAGMA table_info(users)').all().map((column) => column.name);
  if (!columns.includes('replay_enabled')) {
    database.exec('ALTER TABLE users ADD COLUMN replay_enabled INTEGER NOT NULL DEFAULT 0');
  }
}

export function readReplayFlag(database, uid) {
  const row = database.prepare('SELECT replay_enabled FROM users WHERE uid = ?').get(Number(uid));
  return !!(row && Number(row.replay_enabled) === 1);
}

export function writeReplayFlag(database, uid, enabled) {
  database.prepare('UPDATE users SET replay_enabled = ? WHERE uid = ?').run(enabled ? 1 : 0, Number(uid));
}
```

模块加载时对单例调用 `ensureReplayEnabledColumn(db)`。再导出给功能模块用的薄包装：

```javascript
export function getReplayEnabled(uid) {
  return readReplayFlag(db, uid);
}

export function setReplayEnabled(uid, enabled) {
  writeReplayFlag(db, uid, enabled);
}
```

`server/features/replay.js`：

```javascript
import fs from 'node:fs';
import path from 'node:path';
import { getReplayEnabled, setReplayEnabled } from '../db/index.js';
import { createReplaySession } from '../replaySession.js';
import { createShareStore, REPLAY_SHARE_MAX_BYTES } from '../replayShare.js';
import { api, currentRoom, readJsonBody, send, sendJson, state } from '../runtime.js';

const SHARE_DIR = path.resolve(process.cwd(), 'server', 'data', 'replays');
fs.mkdirSync(SHARE_DIR, { recursive: true });

const share = createShareStore({
  dir: SHARE_DIR,
  writeFile: (name, body) => fs.writeFileSync(name, body),
  readFile: (name) => (fs.existsSync(name) ? fs.readFileSync(name) : null),
  unlink: (name) => { if (fs.existsSync(name)) fs.unlinkSync(name); },
  readdir: () => fs.readdirSync(SHARE_DIR),
});

let session = null;
let timer = null;

function accountOf(token) {
  return typeof api.findAccount === 'function' ? api.findAccount(token) : null;
}

export const wsHandlers = {};
export const httpClaims = [
  { method: 'GET', pathname: '/api/replay/setting' },
  { method: 'POST', pathname: '/api/replay/setting' },
  { method: 'GET', pathname: '/api/replay/claim' },
  { method: 'POST', pathname: '/api/replay/share' },
  { method: 'GET', pathname: '/api/replay/shared' },
];

function stopTimer() {
  if (timer) clearInterval(timer);
  timer = null;
}

/* BEGIN API */
Object.assign(api, {
  replayEnabled(uid) { return getReplayEnabled(uid); },
  beginReplay(input) {
    stopTimer();
    session = createReplaySession(input);
    if (!session.recording) return;
    timer = setInterval(() => {
      if (typeof api.captureReplayWorld === 'function') {
        api.sampleReplay(api.captureReplayWorld(), Date.now());
      }
    }, 1000);
  },
  sampleReplay(world, at) { if (session) session.sample(world, at); },
  recordReplayAction(entry) { if (session) session.action({ ...entry, at: Date.now() }); },
  finishReplay() {
    stopTimer();
    if (!session) return;
    const file = session.finish();
    if (!file) return;
    const room = currentRoom();
    for (const uid of sessionRecipientUids()) {
      const player = state.players.get(Number(uid));
      if (player && player.ws && player.ws.readyState === 1) {
        send(player.ws, { t: 'replay-ready', matchId: file.matchId });
      }
    }
    void room;
  },
  dropReplay() {
    stopTimer();
    if (session) session.drop();
    session = null;
  },
  replayRecipients() { return sessionRecipientUids(); },
});
/* END API */

function sessionRecipientUids() {
  return session && session.recipientUids ? session.recipientUids() : [];
}
```

`createReplaySession` 要补 `recipientUids()`，返回 `[...recipients]`。测试里不需要这条，补上后再跑 Task 3 的测试，确认仍然 PASS。

`handleHttp` 按下面实现，并在 `server/index.js` 的 import、`mergeWsHandlers`、`mergeHttpClaims`、`createServer` 的 `accounts.handleHttp` 下一行登记 `replay.handleHttp`。

- `GET /api/replay/setting?token=`：无账号返回 401 `{ ok:false, error:'账号无效或不存在，请重新登录' }`，有账号返回 `{ ok:true, enabled }`。
- `POST /api/replay/setting`：JSON `{ token, enabled }`。保存后返回 `{ ok:true, enabled }`。
- `GET /api/replay/claim/:matchId?token=`：账号不是接收人，或编号不对，返回 404 `{ ok:false, error:'这场回放已经不能领取' }`。成功返回文件 JSON。
- `POST /api/replay/share`：先用 `readJsonBody(req, REPLAY_SHARE_MAX_BYTES + 1024)`。账号无效 401。`share.save` 失败返回 400，正文用它的 `error`。成功返回 `{ ok:true, code, expiresAt }`。
- `GET /api/replay/shared/:code?token=`：无账号 401。`share.read` 失败返回 404，正文 `回放不存在或已超过 1 天`。成功时 `Content-Type: application/json`，正文是文件字节。

`httpClaims` 对带参数的路径用前缀。看 `mergeHttpClaims` 只比较 `pathname`。领取和分享码的声明写成：

```javascript
{ method: 'GET', pathname: '/api/replay/claim', prefix: true },
{ method: 'GET', pathname: '/api/replay/shared', prefix: true },
```

`mergeHttpClaims` 只按 `method` 和 `pathname` 查重，不看前缀。领取和分享码在 `httpClaims` 里写成 `/api/replay/claim` 与 `/api/replay/shared`。`handleHttp` 用 `url.pathname.startsWith('/api/replay/claim/')` 和 `url.pathname.startsWith('/api/replay/shared/')` 接住后面的编号。`server/index.js` 的 `createServer` 已经按 `handleHttp` 的返回值决定谁处理请求，在 `accounts.handleHttp` 下一行加上 `replay.handleHttp`。

`captureReplayWorld` 放在 `replay.js` 的 API 里，读取 `state`：

```javascript
captureReplayWorld() {
  const map = typeof api.roomMap === 'function' ? api.roomMap() : null;
  const cities = [];
  for (const [cityId, ownerUid] of state.cityOwners || []) {
    cities.push({
      id: cityId,
      ownerUid: Number(ownerUid) || 0,
      level: Number(state.runtimeCityLevels && state.runtimeCityLevels.get(cityId)) || 1,
    });
  }
  const marches = [];
  for (const march of state.marches.values()) {
    const cell = march.target || march.from || {};
    marches.push({
      id: march.id,
      uid: Number(march.uid) || 0,
      playerName: march.playerName || '',
      status: march.status || '',
      troops: Math.max(0, Math.round(Number(march.troops) || 0)),
      x: Number(cell.x) || 0,
      y: Number(cell.y) || 0,
      path: Array.isArray(march.path) ? march.path : [],
      startAt: Number(march.startAt) || 0,
      arriveAt: Number(march.arriveAt) || 0,
      from: march.from || null,
      target: march.target || null,
    });
  }
  const battles = [...state.battles.values()].map((battle) => ({
    id: battle.id,
    cityId: battle.cityId || '',
    x: Number(battle.target && battle.target.x) || 0,
    y: Number(battle.target && battle.target.y) || 0,
  }));
  const resources = [];
  for (const [uid, row] of state.roundResources || []) {
    resources.push({
      uid: Number(uid),
      money: Math.round(Number(row.money) || 0),
      food: Math.round(Number(row.food) || 0),
      troops: Math.round(Number(row.troops) || 0),
      honor: Math.round(Number(state.roundHonor && state.roundHonor.get(uid)) || 0),
    });
  }
  return { day: state.day || 1, cities, marches, battles, resources, map };
}
```

`beginReplay` 调用时由 `rooms.js` 传入的 `map` 用 `api.roomMap()` 的城池 `{ id, name, x, y, level }`。`captureReplayWorld` 不替换这个静态地图。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/replaySetting.test.js`

Expected: PASS

再跑：`node --test server/replaySession.test.js`

Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add server/db/index.js server/features/replay.js server/index.js server/replaySession.js server/replaySetting.test.js
git commit -m "feat: add replay setting and claim endpoints"
```

---

### Task 5: 接到开局和结算

**Files:**
- Modify: `server/features/rooms.js` 的 `beginGame`、`endRound`、`finishResultToIdle`、`resetRoomToIdle`

**Interfaces:**
- Consumes: `api.beginReplay`、`api.sampleReplay`、`api.captureReplayWorld`、`api.finishReplay`、`api.dropReplay`、`api.replayEnabled`、`api.roomMap`
- Produces: 开局立刻有第一帧。结算发送 `replay-ready`。离开结算后 `claim` 失败。

- [ ] **Step 1: Write the failing test**

把 `createReplaySession` 的行为留在 Task 3。这里加 `server/replayLifecycle.test.js`，不启动整个房间。测一个纯函数 `replayBeginInput(room, participants, enabled)`，放在 `server/replaySession.js`：

```javascript
export function replayBeginInput(room, participants, enabled, map, startedAt) {
  const people = participants.map((player) => ({ uid: Number(player.uid), name: player.name || '' }));
  return {
    roomId: room.id,
    roomName: room.name || '',
    startedAt,
    players: people,
    recipientUids: people.filter((player) => enabled(player.uid)).map((player) => player.uid),
    map,
  };
}
```

测试：

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import { replayBeginInput } from './replaySession.js';

test('只有开局前开着的玩家是接收人', () => {
  const input = replayBeginInput(
    { id: 'room-9', name: '试炼' },
    [{ uid: 1, name: '甲' }, { uid: 2, name: '乙' }],
    (uid) => uid === 2,
    { cities: [] },
    80,
  );
  assert.deepEqual(input.recipientUids, [2]);
  assert.equal(input.roomName, '试炼');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/replayLifecycle.test.js`

Expected: FAIL，`replayBeginInput` 不是函数

- [ ] **Step 3: Write minimal implementation**

实现上面的函数。然后在 `beginGame` 里，`state.roundStartedAt = Date.now()` 并且 `participants` 已经确定之后加：

```javascript
if (typeof api.beginReplay === 'function') {
  const map = typeof api.roomMap === 'function' ? api.roomMap() : { cities: [] };
  const input = replayBeginInput(
    currentRoom() || { id: currentRoomId(), name: '' },
    participants,
    (uid) => api.replayEnabled(uid),
    {
      cities: (map.cities || []).map((city) => ({
        id: city.id, name: city.name || '', x: city.x, y: city.y, level: city.level || 1,
      })),
    },
    state.roundStartedAt,
  );
  api.beginReplay(input);
  if (typeof api.captureReplayWorld === 'function') api.sampleReplay(api.captureReplayWorld(), state.roundStartedAt);
}
```

`rooms.js` 不能 import `replaySession.js` 以外的功能模块。`replayBeginInput` 属于回放记录，放在 `replaySession.js`。`rooms.js` 若 import 它，就和「功能模块之间不互相 import」冲突，因为 `replaySession.js` 不是 `server/features` 里的模块。允许 `rooms.js` import `../replaySession.js`，它是纯函数，不是另一个功能模块。

在 `endRound` 把 `state.phase = 'result'` 之后调用 `api.finishReplay()`。

在 `finishResultToIdle` 和 `resetRoomToIdle` 的开头调用 `api.dropReplay()`。两处都要有，因为结算倒计时和直接清房间都会离开结算。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/replayLifecycle.test.js`

Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add server/replaySession.js server/replayLifecycle.test.js server/features/rooms.js
git commit -m "feat: start and drop replay with the match"
```

---

### Task 6: 记下接受的操作

**Files:**
- Modify: `server/features/marches.js`、`server/features/buildings.js`、`server/features/shop.js`、`server/features/schemes.js`、`server/features/factions.js`、`server/features/cities.js`、`server/features/transport.js`、`server/features/trade.js`、`server/features/fortresses.js`、`server/features/estates.js`

**Interfaces:**
- Consumes: `api.recordReplayAction({ uid, text, x, y })`
- Produces: 文件 `actions` 里的短文案。拒绝的请求不记。

- [ ] **Step 1: Write the failing test**

`server/replayAction.test.js` 只测文案函数。把函数放在 `server/replayFormat.js`：

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import { replayActionText } from './replayFormat.js';

test('出兵、建造、购买、计谋各有一句固定文案', () => {
  assert.equal(replayActionText('attack', { from: '甲城', to: '乙城', troops: 100 }), '从甲城向乙城出兵 100');
  assert.equal(replayActionText('build', { name: '农田' }), '建造农田');
  assert.equal(replayActionText('demolish', { name: '农田' }), '拆除农田');
  assert.equal(replayActionText('buy', { name: '粮', qty: 2 }), '购买粮 2 份');
  assert.equal(replayActionText('scheme', { name: '放火' }), '使用计谋放火');
  assert.equal(replayActionText('recall', { troops: 12 }), '召回 12 兵');
  assert.equal(replayActionText('tax', { name: '乙', money: 10, food: 20 }), '把乙的钱税率设为 10、粮税率设为 20');
  assert.equal(replayActionText('recruit', { city: '甲城', troops: 30 }), '在甲城招兵 30');
  assert.equal(replayActionText('transport', { from: '甲城', to: '乙城' }), '从甲城向乙城运输');
  assert.equal(replayActionText('trade', { name: '乙' }), '与乙达成交易');
  assert.equal(replayActionText('vassal', { name: '乙', choice: '附庸' }), '对乙选择附庸');
  assert.equal(replayActionText('fortress', {}), '建造堡垒');
  assert.equal(replayActionText('estate', { name: '农庄' }), '建造农庄');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/replayAction.test.js`

Expected: FAIL，`replayActionText` 不是函数

- [ ] **Step 3: Write minimal implementation**

```javascript
export function replayActionText(kind, detail) {
  const row = detail || {};
  if (kind === 'attack') return `从${row.from}向${row.to}出兵 ${row.troops}`;
  if (kind === 'build') return `建造${row.name}`;
  if (kind === 'demolish') return `拆除${row.name}`;
  if (kind === 'buy') return `购买${row.name} ${row.qty} 份`;
  if (kind === 'scheme') return `使用计谋${row.name}`;
  if (kind === 'recall') return `召回 ${row.troops} 兵`;
  if (kind === 'tax') return `把${row.name}的钱税率设为 ${row.money}、粮税率设为 ${row.food}`;
  if (kind === 'recruit') return `在${row.city}招兵 ${row.troops}`;
  if (kind === 'transport') return `从${row.from}向${row.to}运输`;
  if (kind === 'trade') return `与${row.name}达成交易`;
  if (kind === 'vassal') return `对${row.name}选择${row.choice}`;
  if (kind === 'fortress') return '建造堡垒';
  if (kind === 'estate') return `建造${row.name}`;
  return '';
}
```

接线只写在服务器已经决定接受之后：

- `attackOrder` 末尾两段「已从……出征」toast 之后，调用 `api.recordReplayAction({ uid: p.uid, text: replayActionText('attack', { from: 出发城名, to: 目标城名, troops: dispatchedTotal }), x: target.x, y: target.y })`。两路出征用两座出发城的名字，中间加「、」。
- 召回成功、toast 含「已从交战中召回」或普通召回成功的那一次 `send` 之后，记 `recall`，兵数用剩余兵力。
- `startBuild` 成功创建建造项之后记 `build`。失败 toast 的分支不记。
- `已拆除` toast 之前记 `demolish`。
- `onBuy` 扣款成功之后记 `buy`。`fail(...)` 的路径不记。
- `runSchemeAction`、`runPublicity`、`runDaggerScheme` 在计谋已经被接受（不是「当前不能使用」这类 toast）之后记 `scheme`。
- `setVassalTax` 成功之后记 `tax`。
- `onRecruitTroops` 成功之后记 `recruit`。`server/features/cities.js` 同样 import `replayActionText`。
- 运输任务创建成功之后记 `transport`。`server/features/transport.js` import `replayActionText`。
- `trade-accept` 成功之后记 `trade`。`server/features/trade.js` import `replayActionText`。
- 城破后选择附庸或劫掠被接受时记 `vassal`，`choice` 用「附庸」或「劫掠」。
- `fortress-build` 成功之后记 `fortress`。`server/features/fortresses.js` import `replayActionText`。
- `estate-build` 成功之后记 `estate`。`server/features/estates.js` import `replayActionText`。

每个调用前都判断 `typeof api.recordReplayAction === 'function'`。`marches.js` 可以 import `replayActionText` from `../replayFormat.js`。其他四个文件同样 import 这个纯函数。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/replayAction.test.js`

Expected: PASS

- [ ] **Step 5: Commit**

```powershell
git add server/replayFormat.js server/replayAction.test.js server/features/marches.js server/features/buildings.js server/features/shop.js server/features/schemes.js server/features/factions.js server/features/cities.js server/features/transport.js server/features/trade.js server/features/fortresses.js server/features/estates.js
git commit -m "feat: log accepted commands into the replay"
```

---

### Task 7: 播放时刻

**Files:**
- Create: `client/js/replayPlayback.js`
- Test: `client/js/replayPlayback.test.js`

**Interfaces:**
- Consumes: 与 `applyFrames` 相同的帧。客户端再写一份 `applyFrames`，不要 import 服务端文件。
- Produces: `worldAt(file, ms, cache)`、`followActions(file, uid)`、`followCamera(world, uid)`。`cache` 是 `{ marks: [{ t, world }] }`，由 `worldAt` 在穿过 60 秒边界时写入。

- [ ] **Step 1: Write the failing test**

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import { followActions, followCamera, worldAt } from './replayPlayback.js';

const file = {
  players: [{ uid: 1, name: '甲' }, { uid: 2, name: '乙' }],
  map: { cities: [{ id: 'a', name: '甲城', x: 1, y: 1 }] },
  frames: [
    { t: 0, full: true, day: 1, cities: [{ id: 'a', ownerUid: 1, level: 1 }], marches: [], battles: [], resources: [
      { uid: 1, money: 1, food: 1, troops: 1, honor: 1 },
      { uid: 2, money: 4, food: 4, troops: 4, honor: 4 },
    ] },
    { t: 1000, resources: [{ uid: 1, money: 9 }] },
  ],
  actions: [
    { t: 100, uid: 1, text: '出兵 1', x: 2, y: 3 },
    { t: 200, uid: 2, text: '购买粮 1 份' },
  ],
};

test('拖到 1 秒看到差量后的钱', () => {
  const world = worldAt(file, 1000, { marks: [] });
  assert.equal(world.resources.find((row) => row.uid === 1).money, 9);
  assert.equal(world.resources.find((row) => row.uid === 1).food, 1);
});

test('跟随只留下这个玩家的操作', () => {
  assert.deepEqual(followActions(file, 1).map((row) => row.text), ['出兵 1']);
});

test('镜头框住这个玩家的城和部队', () => {
  const world = worldAt(file, 0, { marks: [] });
  world.marches.push({ id: 'm', uid: 1, x: 8, y: 9, troops: 3, status: 'marching' });
  const box = followCamera(world, 1);
  assert.equal(box.points.some((point) => point.x === 8 && point.y === 9), true);
});
```

`followCamera` 的城坐标来自 `file.map.cities`。测试文件里的 `a` 城是 `{ x: 1, y: 1 }`。期望点包含 `{ x: 1, y: 1 }` 和部队点。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/js/replayPlayback.test.js`

Expected: FAIL，找不到模块

- [ ] **Step 3: Write minimal implementation**

把 Task 1 的 `applyFrames` 复制到 `client/js/replayPlayback.js`，改名为内部函数。`worldAt`：

```javascript
function emptyWorld() {
  return { t: 0, day: 1, cities: [], marches: [], battles: [], resources: [] };
}

export function worldAt(file, ms, cache) {
  const marks = cache && Array.isArray(cache.marks) ? cache.marks : [];
  let start = emptyWorld();
  let from = 0;
  for (const mark of marks) {
    if (mark.t <= ms && mark.t >= from) {
      start = mark.world;
      from = mark.t;
    }
  }
  const frames = file.frames || [];
  const world = applyFrom(start, frames.filter((frame) => frame.t > from && frame.t <= ms));
  const bucket = Math.floor(ms / 60000) * 60000;
  if (bucket > from && !marks.some((mark) => mark.t === bucket)) {
    marks.push({
      t: bucket,
      world: applyFrom(start, frames.filter((frame) => frame.t > from && frame.t <= bucket)),
    });
  }
  return attachCityPoints(file, world);
}
```

`applyFrom` 从 `start` 起按时间施加这些帧。第一帧 `full: true` 时用它替换局面，其余帧按字段合并。`attachCityPoints` 给每座城补上 `file.map.cities` 里的 `x`、`y`、`name`。60 秒缓存只在 `bucket` 晚于已经用上的标记时写入，不再调用 `worldAt`。

`followActions` 过滤 `uid`。`followCamera` 收集该玩家拥有的城坐标，以及 `march.uid` 相同的部队坐标，返回 `{ points }`。没有坐标的城不放进 `points`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test client/js/replayPlayback.test.js`

Expected: PASS，3 个测试

- [ ] **Step 5: Commit**

```powershell
git add client/js/replayPlayback.js client/js/replayPlayback.test.js
git commit -m "feat: seek a replay to a timestamp"
```

---

### Task 8: 设置、本机和播放

**Files:**
- Modify: `client/hall.html`
- Create: `client/js/modules/replay.js`
- Modify: `client/js/main.js`
- Modify: `client/js/modules/session.js`
- Modify: `client/js/modules/state.js`
- Modify: `client/js/modules/view.js`

**Interfaces:**
- Consumes: `worldAt`、`followActions`、`followCamera`、`GET/POST /api/replay/setting`、`GET /api/replay/claim/:matchId`、`POST /api/replay/share`、`GET /api/replay/shared/:code`
- Produces: 设置页可以开关、列表、删除、分享、输入回放码。结算页按钮只在 IndexedDB 写入成功后出现。播放占用游戏地图区和操作。

- [ ] **Step 1: Write the failing test**

`client/js/replayLibrary.test.js`：

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import { listSaved, rememberSave, watchButtonVisible } from './replayLibrary.js';

test('写入成功才显示观看回放，空间不够不覆盖旧文件', () => {
  const library = [];
  assert.equal(watchButtonVisible(false), false);
  const saved = rememberSave(library, { matchId: 'a-1', roomName: '试炼' }, { quota: false });
  assert.equal(saved.ok, false);
  assert.equal(saved.error, '本机空间不够，回放没保存');
  assert.equal(library.length, 0);
  assert.equal(watchButtonVisible(true), true);
  rememberSave(library, { matchId: 'a-1', roomName: '试炼', startedAt: 5 }, { quota: true });
  assert.equal(listSaved(library)[0].roomName, '试炼');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/js/replayLibrary.test.js`

Expected: FAIL，找不到 `./replayLibrary.js`

- [ ] **Step 3: Write minimal implementation**

`client/js/replayLibrary.js` 导出这三个函数。`rememberSave` 在 `quota === false` 时返回失败并且不 `push`。成功时把记录放进数组。`listSaved` 按 `startedAt` 从新到旧排。`watchButtonVisible` 就是 `saved === true`。

`client/hall.html` 的 `#settingsPage` 里，大厅背景那一行下面加：

```html
<label class="settings-row" for="replayRecordToggle">
  <span>记录回放</span>
  <input id="replayRecordToggle" type="checkbox" />
</label>
<p id="replaySettingError" class="profile-hint error" aria-live="polite"></p>
<ul id="replayLocalList" class="room-list"></ul>
<form id="replayCodeForm">
  <input id="replayCodeInput" maxlength="8" placeholder="回放码" autocomplete="off" />
  <button type="submit">打开回放</button>
</form>
<p id="replayCodeError" class="profile-hint error" aria-live="polite"></p>
```

`#roundResult` 的按钮区，在「返回房间」前加：

```html
<button id="roundResultReplay" type="button" hidden>观看回放</button>
```

`#gameOps` 末尾加播放条，默认隐藏：

```html
<div id="replayBar" class="ops-actions" hidden>
  <button id="replayPause" type="button">暂停</button>
  <button id="replaySpeed1" type="button">1倍</button>
  <button id="replaySpeed2" type="button">2倍</button>
  <button id="replaySpeed4" type="button">4倍</button>
  <input id="replayScrub" type="range" min="0" value="0" />
  <select id="replayFollow"></select>
  <button id="replayExit" type="button">退出回放</button>
</div>
```

`client/js/modules/state.js` 增加：

```javascript
export const replayWatch = { on: false, returnTo: '' };
```

`client/js/modules/view.js` 的 `onCanvasPointerDown` 仍允许拖动地图。进入攻打、建造或其他选格之前加 `if (replayWatch.on) return;`。`march.js` 里点格开始出兵的函数第一行同样加上这句。

`serverNow()` 在 `replayWatch.on` 时返回 `replayWatch.serverNow`，不再用本机时钟。

`client/js/modules/replay.js` 的 `initReplay()`：

- 打开设置页时 `GET /api/replay/setting?token=`，把 `enabled` 写进 `#replayRecordToggle`。
- 开关变化时 `POST /api/replay/setting`。失败则把勾选恢复成请求前的值，`#replaySettingError` 写「没保存成功」。
- IndexedDB 打开 `rts-replays`，object store `replays`，key 是 `matchId`。`put` 失败时按 `rememberSave` 的文案提示，不删旧记录。
- 列表画出房间名和开局时间。每行有观看、删除、分享。删除只删 IndexedDB。分享 `POST /api/replay/share`，body 是 `{ token, file }`。成功把回放码写在这一行。失败把接口返回的 `error` 写出来。
- 回放码表单 `GET /api/replay/shared/:code?token=`。失败写「回放不存在或已超过 1 天」。成功后可以观看，并提供「存到本机」，存的是下载到的这份，不再请求服务器。
- `net.on` 不在这个文件里注册。`session.js` 的 `net.on('replay-ready')` 调用 `claimReplay(msg.matchId)`。领取成功后若结算层还在，显示 `#roundResultReplay`。
- `startReplay(file, returnTo)`：`returnTo` 为 `result` 或 `settings`。隐藏 `.ops-actions` 里原来的操作按钮，显示 `#replayBar`。`replayWatch.on = true`。用 `requestAnimationFrame` 按速度推进毫秒。暂停时速度为 0。1/2/4 倍对应每秒 1000/2000/4000 毫秒对局时间。拖动 `#replayScrub` 时调用 `worldAt`。`#replayFollow` 列出 `file.players`。切换时用 `followActions` 重画时间轴上的按钮，每个按钮的 `dataset.t` 是操作时间，点击把播放毫秒设到那里。资源栏 `#resMoney`、`#resFood`、`#resTroops`、`#resHonor` 写成被跟随玩家在 `world.resources` 里的四个数。
- 把 `world.marches` 写进 `marchView.marches`，把城的归属写进 `roundRoster.players` 里对应该玩家的 `cities`。`replayWatch.serverNow` 设为 `file.startedAt + world.t`，让现有行军按路径画到这一刻。`followCamera` 的点用现有镜头函数框进画面；找不到现成的框选函数时，把镜头中心设到这些点的平均值。
- `退出回放`：`replayWatch.on = false`，隐藏播放条，恢复操作按钮。`returnTo === 'result'` 时显示 `#roundResult`。`returnTo === 'settings'` 时打开设置页。

`main.js` 在 `initHallSmoke()` 后面调用 `initReplay()`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test client/js/replayLibrary.test.js`

Expected: PASS

再跑：`node --test client/js/replayPlayback.test.js`

Expected: PASS

然后在浏览器里做这几步：设置里打开记录回放并刷新，勾选还在；把开关请求改成失败时勾选会弹回。用一份 Task 7 的样例文件调用 `startReplay`，确认暂停、2 倍、拖动和切换玩家会改资源数字。结算页在 `watchButtonVisible(false)` 时按钮保持隐藏。

- [ ] **Step 5: Commit**

```powershell
git add client/hall.html client/js/replayLibrary.js client/js/replayLibrary.test.js client/js/modules/replay.js client/js/modules/session.js client/js/modules/state.js client/js/modules/view.js client/js/main.js
git commit -m "feat: watch a saved match replay from settings"
```

---

### Task 9: 串起来核对规格

**Files:**
- Modify: 仅当 Task 4 到 Task 8 的核对发现缺口时，改对应文件

**Interfaces:**
- Consumes: 前面全部任务
- Produces: 规格里的每条都能在一次手动走查里对上

- [ ] **Step 1: Run the unit tests**

逐条运行：

```powershell
node --test server/replayFormat.test.js
node --test server/replayShare.test.js
node --test server/replaySession.test.js
node --test server/replaySetting.test.js
node --test server/replayLifecycle.test.js
node --test server/replayAction.test.js
node --test client/js/replayPlayback.test.js
node --test client/js/replayLibrary.test.js
```

Expected: 每条都是 PASS

- [ ] **Step 2: Walk the match**

用两个账号进同一房间。只有甲在开局前打开记录回放。打出一次出兵后结束对局。甲在结算页看到「观看回放」，乙没有。甲观看时能暂停、改成 2 倍、拖动，并切到乙，顶部资源变成乙的。退出后回到结算。

甲在设置里分享。乙输入回放码能看。把服务器上这份文件的到期时间改成过去，或等测试用的短到期时间，再输入，页面显示「回放不存在或已超过 1 天」。甲的本机列表还在。

对局开始后再给乙打开开关。这一局乙仍然没有回放。再开一局，乙有。

- [ ] **Step 3: Commit any gap fixes**

有改动才提交：

```powershell
git add -u
git commit -m "fix: close replay gaps found in the walkthrough"
```

没有改动就不要做空提交。
