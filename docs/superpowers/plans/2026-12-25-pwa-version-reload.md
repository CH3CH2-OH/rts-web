# 版本号变化后自动刷新 PWA Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 后台改了登录页版本号之后，已经打开的 MiniSLG 在登录页或游戏大厅自动刷新；房间和对局里先等，回到安全页面再刷新。

**Architecture:** 版本比较、是否允许刷新、本机记录放在 `client/js/pwaVersion.js`。`client/js/pwa.js` 在现有 `installPwa()` 里启动检查：请求 `/api/version`，安全页立刻刷新，房间和对局只记待刷新。电脑页和手机页已经加载 `login.js` / `main.js`，不用改布局。

**Tech Stack:** 现有静态页、ES modules、`localStorage`、`GET /api/version`、`node:test`。

## Global Constraints

- 规格是 `docs/superpowers/specs/2026-12-25-pwa-version-reload-design.md`。
- 用后台登录页版本号判断更新，不靠 `/sw.js` 是否变化，也不走 WebSocket。
- 不弹「发现新版本」提示，也不在房间或对局里立刻刷新。
- 不改 `/api/version` 的含义和后台版本号管理。
- 不改电脑页布局，也不改手机横屏和 `1920 × 1080` 适配。
- 管理后台不参与这次刷新。
- `/api/version` 继续不进 Service Worker 缓存。
- 界面称呼：游戏大厅、房间、对局。
- 测试在 PowerShell 里一条一条跑，不把多个文件交给同一次 `node --test`。客户端测试工作目录是仓库根目录。
- 不提交，除非用户明确要求。
- 不更新测试服务器，除非用户明确要求。

## File Structure

- Create: `client/js/pwaVersion.js` — 版本号比较、安全页判断、读写本机版本号。
- Create: `client/js/pwaVersion.test.js` — 第一次保存、版本变化、房间和对局不刷新、写失败不刷新。
- Modify: `client/js/pwa.js` — 启动后检查版本，安全页刷新，房间和对局记下待刷新。
- Modify: `client/js/pwaUi.test.js` — 登录和大厅启动版本检查。
- Modify: `client/js/pwaCache.js`、`client/sw.js`、`client/js/pwaCache.test.js` — 预缓存新脚本。

---

### Task 1: 版本判断和安全页

**Files:**
- Create: `client/js/pwaVersion.js`
- Create: `client/js/pwaVersion.test.js`

**Interfaces:**
- Consumes: 无
- Produces:
  - `VERSION_STORE_KEY = 'rts.pwa.clientVersion'`
  - `normalizeVersion(raw) -> string`
  - `decideVersionAction({ stored, remote }) -> 'save' | 'same' | 'update' | 'skip'`
  - `isSafeReloadPage({ pathname, lobbyHidden, gameOpsHidden, resultHidden }) -> boolean`
  - `readStoredVersion(storage) -> string`
  - `writeStoredVersion(storage, version) -> boolean`

- [ ] **Step 1: Write the failing test**

创建 `client/js/pwaVersion.test.js`：

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VERSION_STORE_KEY,
  decideVersionAction,
  isSafeReloadPage,
  normalizeVersion,
  readStoredVersion,
  writeStoredVersion,
} from './pwaVersion.js';

test('版本号去掉首尾空格', () => {
  assert.equal(normalizeVersion(' 1.003t.1214 '), '1.003t.1214');
  assert.equal(normalizeVersion(''), '');
  assert.equal(VERSION_STORE_KEY, 'rts.pwa.clientVersion');
});

test('第一次只保存，相同不刷新，不同才更新', () => {
  assert.equal(decideVersionAction({ stored: '', remote: '1.003t.1214' }), 'save');
  assert.equal(decideVersionAction({ stored: '1.003t.1214', remote: '1.003t.1214' }), 'same');
  assert.equal(decideVersionAction({ stored: '1.003t.1214', remote: '1.003t.1215' }), 'update');
  assert.equal(decideVersionAction({ stored: '1.003t.1214', remote: '' }), 'skip');
});

test('登录页和游戏大厅可以刷新，房间和对局不行', () => {
  assert.equal(isSafeReloadPage({ pathname: '/login', lobbyHidden: true, gameOpsHidden: true, resultHidden: true }), true);
  assert.equal(isSafeReloadPage({ pathname: '/m/login', lobbyHidden: true, gameOpsHidden: true, resultHidden: true }), true);
  assert.equal(isSafeReloadPage({ pathname: '/hall', lobbyHidden: true, gameOpsHidden: true, resultHidden: true }), true);
  assert.equal(isSafeReloadPage({ pathname: '/m/hall', lobbyHidden: true, gameOpsHidden: true, resultHidden: true }), true);
  assert.equal(isSafeReloadPage({ pathname: '/hall', lobbyHidden: false, gameOpsHidden: true, resultHidden: true }), false);
  assert.equal(isSafeReloadPage({ pathname: '/hall', lobbyHidden: true, gameOpsHidden: false, resultHidden: true }), false);
  assert.equal(isSafeReloadPage({ pathname: '/m/hall', lobbyHidden: true, gameOpsHidden: true, resultHidden: false }), false);
});

test('本机版本号能写下才能刷新', () => {
  const memory = new Map();
  const storage = {
    getItem: (key) => (memory.has(key) ? memory.get(key) : null),
    setItem: (key, value) => { memory.set(key, String(value)); },
  };
  assert.equal(readStoredVersion(storage), '');
  assert.equal(writeStoredVersion(storage, '1.003t.1215'), true);
  assert.equal(readStoredVersion(storage), '1.003t.1215');
  const broken = {
    getItem: () => '1.003t.1214',
    setItem: () => { throw new Error('quota'); },
  };
  assert.equal(writeStoredVersion(broken, '1.003t.1215'), false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/js/pwaVersion.test.js`

Expected: FAIL，找不到 `client/js/pwaVersion.js`。

- [ ] **Step 3: Write version helpers**

创建 `client/js/pwaVersion.js`：

```javascript
export const VERSION_STORE_KEY = 'rts.pwa.clientVersion';

export function normalizeVersion(raw) {
  return String(raw ?? '').trim();
}

export function decideVersionAction({ stored, remote }) {
  const next = normalizeVersion(remote);
  if (!next) return 'skip';
  const prev = normalizeVersion(stored);
  if (!prev) return 'save';
  return prev === next ? 'same' : 'update';
}

function cleanPath(pathname) {
  const path = String(pathname || '');
  if (path.length > 1 && path.endsWith('/')) return path.slice(0, -1);
  return path;
}

export function isSafeReloadPage({ pathname, lobbyHidden, gameOpsHidden, resultHidden }) {
  const path = cleanPath(pathname);
  if (path === '/login' || path === '/m/login') return true;
  if (path !== '/hall' && path !== '/m/hall') return false;
  return !!lobbyHidden && !!gameOpsHidden && !!resultHidden;
}

export function readStoredVersion(storage) {
  try {
    return normalizeVersion(storage && storage.getItem(VERSION_STORE_KEY));
  } catch {
    return '';
  }
}

export function writeStoredVersion(storage, version) {
  const next = normalizeVersion(version);
  if (!next || !storage) return false;
  try {
    storage.setItem(VERSION_STORE_KEY, next);
    return readStoredVersion(storage) === next;
  } catch {
    return false;
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test client/js/pwaVersion.test.js`

Expected: PASS

---

### Task 2: 登录页和大厅启动版本检查

**Files:**
- Modify: `client/js/pwa.js`
- Modify: `client/js/pwaUi.test.js`
- Modify: `client/js/pwaCache.js`
- Modify: `client/sw.js`
- Modify: `client/js/pwaCache.test.js`
- Test: `client/js/pwaVersion.test.js`

**Interfaces:**
- Consumes: Task 1 的 `decideVersionAction`、`isSafeReloadPage`、`readStoredVersion`、`writeStoredVersion`
- Produces:
  - `installPwa()` 在登记 Service Worker 之外启动版本检查
  - 安全页版本变化后 `location.reload()`
  - 房间和对局把待刷新记在内存里，回到游戏大厅再刷新

- [ ] **Step 1: Write the failing test**

在 `client/js/pwaUi.test.js` 的「登录和大厅启动 PWA 登记，后台不登记」里追加：

```javascript
  assert.match(pwaJs, /\/api\/version/);
  assert.match(pwaJs, /startVersionWatch/);
  assert.match(pwaJs, /30000/);
```

在 `client/js/pwaCache.test.js` 的「静态外壳可以缓存」里追加：

```javascript
  assert.ok(PRECACHE_URLS.includes('/js/pwaVersion.js'));
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test client/js/pwaUi.test.js`

Expected: FAIL，`pwa.js` 还没有版本检查。

Run: `node --test client/js/pwaCache.test.js`

Expected: FAIL，预缓存还没有 `/js/pwaVersion.js`。

- [ ] **Step 3: Watch version and reload on safe pages**

把 `client/js/pwa.js` 改成：

```javascript
import {
  decideVersionAction,
  isSafeReloadPage,
  readStoredVersion,
  writeStoredVersion,
} from './pwaVersion.js';

const HINT_ID = 'pwaOfflineHint';
const VERSION_POLL_MS = 30000;

let pendingReload = false;
let watchStarted = false;

function hintNode() {
  let node = document.getElementById(HINT_ID);
  if (node) return node;
  node = document.createElement('div');
  node.id = HINT_ID;
  node.hidden = true;
  node.textContent = '需要联网才能对局';
  document.body.appendChild(node);
  return node;
}

function syncOfflineHint() {
  const node = hintNode();
  node.hidden = navigator.onLine;
}

function pageReloadState() {
  const lobby = document.getElementById('lobbyBody');
  const gameOps = document.getElementById('gameOps');
  const result = document.getElementById('roundResult');
  return {
    pathname: location.pathname,
    lobbyHidden: !lobby || lobby.hidden,
    gameOpsHidden: !gameOps || gameOps.classList.contains('hidden'),
    resultHidden: !result || result.classList.contains('hidden'),
  };
}

function canReloadNow() {
  return isSafeReloadPage(pageReloadState());
}

async function readRemoteVersion() {
  const res = await fetch('/api/version', { cache: 'no-store' });
  if (!res.ok) return '';
  const data = await res.json();
  return String(data && data.version || '').trim();
}

function reloadWithVersion(version) {
  if (!writeStoredVersion(localStorage, version)) return;
  pendingReload = false;
  location.reload();
}

async function checkClientVersion() {
  let remote = '';
  try {
    remote = await readRemoteVersion();
  } catch {
    return;
  }
  const action = decideVersionAction({
    stored: readStoredVersion(localStorage),
    remote,
  });
  if (action === 'save') {
    writeStoredVersion(localStorage, remote);
    return;
  }
  if (action !== 'update' && !pendingReload) return;
  if (!canReloadNow()) {
    pendingReload = true;
    return;
  }
  reloadWithVersion(remote || readStoredVersion(localStorage));
}

function startVersionWatch() {
  if (watchStarted) return;
  watchStarted = true;
  checkClientVersion();
  setInterval(checkClientVersion, VERSION_POLL_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkClientVersion();
  });
  window.addEventListener('focus', () => { checkClientVersion(); });
  window.addEventListener('pageshow', () => { checkClientVersion(); });
  const watchIds = ['lobbyBody', 'gameOps', 'roundResult'];
  const observer = new MutationObserver(() => {
    if (pendingReload && canReloadNow()) checkClientVersion();
  });
  for (const id of watchIds) {
    const node = document.getElementById(id);
    if (!node) continue;
    observer.observe(node, { attributes: true, attributeFilter: ['hidden', 'class'] });
  }
}

export async function installPwa() {
  syncOfflineHint();
  window.addEventListener('online', syncOfflineHint);
  window.addEventListener('offline', syncOfflineHint);
  startVersionWatch();
  if (!('serviceWorker' in navigator)) return;
  try {
    await navigator.serviceWorker.register('/sw.js');
  } catch {
    /* 登记失败就继续按普通网页玩 */
  }
}
```

`client/js/pwaCache.js` 的 `PRECACHE_URLS` 在 `'/js/pwa.js'` 后面加上 `'/js/pwaVersion.js'`。

`client/sw.js` 的 `PRECACHE_URLS` 同样加上 `'/js/pwaVersion.js'`。

不要改登录页、大厅页布局，也不要改 `/api/version`。

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test client/js/pwaVersion.test.js`

Expected: PASS

Run: `node --test client/js/pwaUi.test.js`

Expected: PASS

Run: `node --test client/js/pwaCache.test.js`

Expected: PASS

---

### Task 3: 验收

**Files:**
- Test: `client/js/pwaVersion.test.js`
- Test: `client/js/pwaUi.test.js`
- Test: `client/js/pwaCache.test.js`
- Test: `client/js/mobilePagesUi.test.js`

**Interfaces:**
- Consumes: Task 1–2 的版本检查
- Produces: 验收记录

- [ ] **Step 1: Run automated tests one file at a time**

```powershell
node --test client/js/pwaVersion.test.js
node --test client/js/pwaUi.test.js
node --test client/js/pwaCache.test.js
node --test client/js/mobilePagesUi.test.js
```

Expected: 全部 PASS

- [ ] **Step 2: Check login and hall in the browser**

静态脚本由本地服务直接读文件，通常不用为这次改动重启。若页面仍是旧脚本，再只重启本地服务，不要动测试服务器。

1. 打开电脑登录页，确认能登录。
2. 停在登录页，把后台版本号改成一个新值，最多等 30 秒，确认登录页自动刷新，刷新后版本号是新值。
3. 登录进入游戏大厅，再改一次版本号，确认游戏大厅自动刷新，并且仍保持登录。
4. 进入房间，再改一次版本号，确认房间里不刷新。
5. 从房间返回游戏大厅，确认这时才刷新。
6. 手机登录页和手机大厅同样检查一次。

后台版本号验收若不便改测试数据，至少确认：版本号不变时页面不刷新；`/api/version` 仍返回当前版本。

- [ ] **Step 3: Record leftover limits**

记下：版本号没改、只改了页面时，已经开着的窗口不会自动刷新。未经用户要求，不更新测试服务器，也不提交。
