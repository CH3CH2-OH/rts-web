# 服务端按功能拆文件 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 一次把 `server/index.js` 里的玩法、账号、后台和房间逻辑拆进 `server/features/`，协议和对局规则保持不变。

**Architecture:** `server/runtime.js` 持有 `AsyncLocalStorage`、`state` 代理和 `api` 登记表。每个功能文件在加载末尾把本文件函数登记到 `api`。功能文件之间不 import。跨文件调用写成 `api.函数名()`。`server/index.js` 只做启动、静态文件、`/api/health`，以及按固定顺序分发 HTTP 和 WebSocket。

**Tech Stack:** Node.js >= 18、ES modules、`node:test`、`node:http`、`ws`、现有 SQLite 封装 `server/db/`。

## Global Constraints

- 一次改动完成。WebSocket 消息名、HTTP 路径、状态码、JSON 形状和对局规则保持不变。
- 模块之间仍共用现在这套房间上下文：`AsyncLocalStorage` 加 `state` 代理。函数体原样搬家。跨文件调用改为 `api.函数名()`。不把 380 多处 `state.xxx` 改成传参。
- 这些文件保持现有导出，这次只被功能文件引用：`server/db/`、`server/config-defaults.js`、`server/hegemony.js`、`server/attackTarget.js`、`server/npc.js`、`server/vassalCapture.js`、`server/seizeGarrison.js`、`server/battleArrival.js`、`server/production.js`。
- 功能文件只引用 `runtime.js`、`db/`、`config-defaults.js`、上面的纯计算模块、Node 内置模块，以及现有代码已经引用的 `client/js/decor.js`。功能文件之间不 `import`。
- 功能文件顶层只定义函数和登记，不在 import 阶段调用 `api`。
- 同一 `msg.t` 被两个功能登记，或同一个「HTTP 方法 + 路径」被两个功能登记时，在 `listen` 之前抛错并退出。
- `/api/admin` 只由 `admin.js` 认领前缀。账号与房间登记完整路径。
- 不新增统一的异常捕获。消息过大、操作过快、JSON 无法解析仍回复 `消息过大`、`操作过快，请稍候`、`消息格式错误`。没有 `t` 字段的消息仍然丢弃。调用尚未登记的 `api` 函数仍是 `TypeError`。
- 被剥夺附庸身份时回复原文：`你已被剥夺附庸身份，本局无法进行这项操作`。
- 只有 `server/index.js` 作为主模块运行时才 `listen`。
- 现有七个 `server/*.test.js` 纯计算测试不改导出。用下面这条命令跑测试（PowerShell 不会展开通配符）：

```powershell
node --test server/features.test.js server/hegemony.test.js server/attackTarget.test.js server/npc.test.js server/vassalCapture.test.js server/seizeGarrison.test.js server/battleArrival.test.js server/production.test.js
```

- 行号以当前 `server/index.js` 为参照。剪切时如果行号已经漂移，用函数名或 `case '消息名'` 定位，不要按过期行号硬切。

## File Structure

- Create: `server/registry.js` — 合并 WebSocket 处理表和 HTTP 认领，重复即抛错。
- Create: `server/runtime.js` — 房间表、`state` 代理、`gate`、`send`、`broadcast`、`sendJson`、`readJsonBody`、`sessions`、`api`。
- Create: `server/features/accounts.js` — 账号与 `/api/login`、`/api/register`、`/api/account`。
- Create: `server/features/chat.js` — 公共、私聊、群组。
- Create: `server/features/shop.js` — 商店配置、购买、充值消息、商店定时器。
- Create: `server/features/trade.js` — 交易。
- Create: `server/features/schemes.js` — 计谋。
- Create: `server/features/buildings.js` — 建筑目录与建造。
- Create: `server/features/transport.js` — 运输。
- Create: `server/features/people.js` — 人物目录、抽卡、亲属、俘虏、属性、性别。
- Create: `server/features/resources.js` — 每城库存、日产出、天数、军饷。
- Create: `server/features/cities.js` — 分配、迁都、弃城、城防、招兵。
- Create: `server/features/marches.js` — 出征、追击、增援、战斗结算。
- Create: `server/features/factions.js` — 附属、分封、霸业、剥夺后的操作限制。
- Create: `server/features/rooms.js` — 地图、规则、大厅、连接、断线、开局、结算。
- Create: `server/features/admin.js` — `/api/admin/*`。
- Create: `server/features.test.js` — 登记测试。
- Create then delete: `scripts/split/rewire.mjs`、`scripts/split/bind-api.mjs`。最后一步删除这两个脚本。
- Modify: `server/index.js` — 每一步剪走已搬走的函数；最后只留启动、静态文件和健康检查。

每个功能文件的固定外壳：

```javascript
import { api, state, send, broadcast, inRoom, forEachRoom, currentRoom, currentRoomId, rooms, roomDrafts, ruleSets, sessions, sendJson, readJsonBody, roomContext, gate } from '../runtime.js';
// 紧接着粘贴 server/index.js 第 28–119 行的全部 import。
// 粘贴后的函数体先保持原样，再交给 rewire.mjs。

/* BEGIN API */
Object.assign(api, {});
/* END API */

export const wsHandlers = {};
export const httpClaims = [];
export function handleHttp(_req, _res, _url) {
  return false;
}
```

`bind-api.mjs` 会重写 `BEGIN API` 与 `END API` 之间的内容。手写的 `wsHandlers`、`httpClaims`、`handleHttp` 放在标记后面，脚本不会覆盖它们。

可变绑定用 getter，避免 ES module 的导入绑定不能重新赋值：

```javascript
function publishBinding(name, read, write) {
  Object.defineProperty(api, name, { get: read, set: write, enumerable: true, configurable: true });
}
```

`publishBinding` 写在 `server/runtime.js` 并 export。功能文件调用它，不要在 import 阶段读取 `api.某个绑定`。

---

### Task 1: 登记表、改写脚本、禁止测试时监听

**Files:**
- Create: `server/registry.js`
- Create: `server/features.test.js`
- Create: `scripts/split/rewire.mjs`
- Create: `scripts/split/bind-api.mjs`
- Modify: `server/index.js`

**Interfaces:**
- Consumes: 无。
- Produces:
  - `mergeWsHandlers(maps: Array<Record<string, Function>>): Record<string, Function>` 重复键抛出 `Error('duplicate ws handler: ' + name)`。
  - `mergeHttpClaims(lists: Array<Array<{method: string, pathname: string, prefix?: boolean}>>)` 重复的 `method + pathname` 抛出 `Error('duplicate http claim: ' + method + ' ' + pathname)`。
  - `dispatchMessage(handlers, client, msg, deps)` 见下面的实现。`deps.operationBlocked(p, type)` 返回布尔。`deps.send(ws, msg)` 发消息。
  - `rewire.mjs` 把「本文件未声明、也不是 import 进来的调用」改成 `api.名字(`。把 `fallbackState`、`nextRoomSeq`、`nextRoomDraftSeq`、`nextRuleSetSeq` 改成 `gate.同名`。
  - `bind-api.mjs` 把文件里的顶层函数名写进 `BEGIN API` 标记。

- [ ] **Step 1: 写会失败的重复登记测试**

创建 `server/features.test.js`：

```javascript
import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeHttpClaims, mergeWsHandlers } from './registry.js';

test('duplicate ws handler throws before listen', () => {
  assert.throws(
    () => mergeWsHandlers([{ ping(p, msg) {} }, { ping(p, msg) {} }]),
    /duplicate ws handler: ping/,
  );
});

test('duplicate http claim throws before listen', () => {
  assert.throws(
    () => mergeHttpClaims([[{ method: 'POST', pathname: '/api/login' }], [{ method: 'POST', pathname: '/api/login' }]]),
    /duplicate http claim: POST \/api\/login/,
  );
});
```

- [ ] **Step 2: 运行测试，确认失败**

Run: `node --test server/features.test.js`

Expected: FAIL，`Cannot find module` 或 `mergeWsHandlers is not defined`。

- [ ] **Step 3: 写 registry.js**

```javascript
export function mergeWsHandlers(maps) {
  const out = {};
  for (const map of maps) {
    for (const [name, handler] of Object.entries(map || {})) {
      if (Object.prototype.hasOwnProperty.call(out, name)) {
        throw new Error(`duplicate ws handler: ${name}`);
      }
      out[name] = handler;
    }
  }
  return out;
}

export function mergeHttpClaims(lists) {
  const seen = new Set();
  const out = [];
  for (const list of lists) {
    for (const claim of list || []) {
      const key = `${claim.method} ${claim.pathname}`;
      if (seen.has(key)) throw new Error(`duplicate http claim: ${key}`);
      seen.add(key);
      out.push(claim);
    }
  }
  return out;
}

export function dispatchMessage(handlers, client, msg, deps) {
  const p = deps.state.players.get(client.uid);
  if (!p) return;
  if (deps.operationBlocked(p, msg.t)) {
    deps.send(p.ws, { t: 'toast', text: '你已被剥夺附庸身份，本局无法进行这项操作' });
    return;
  }
  const handler = handlers[msg.t];
  if (!handler) {
    deps.send(p.ws, { t: 'toast', text: `未知消息类型：${msg.t}` });
    return;
  }
  return handler(p, msg);
}
```

把 `scripts/split/rewire.mjs` 写成：

```javascript
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const file = process.argv[2];
if (!file || file.endsWith('runtime.js')) {
  console.error('usage: node scripts/split/rewire.mjs <feature-or-index.js>');
  process.exit(1);
}

const builtins = new Set(`
Object Array Map Set Date JSON Math Number String Boolean Error Promise Buffer
console setTimeout clearTimeout setInterval clearInterval queueMicrotask
structuredClone isNaN parseInt parseFloat decodeURIComponent encodeURIComponent
undefined NaN Infinity
`.split(/\s+/).filter(Boolean));

const slots = ['fallbackState', 'nextRoomSeq', 'nextRoomDraftSeq', 'nextRuleSetSeq'];
const bindingFile = fileURLToPath(new URL('./bindings.json', import.meta.url));
const bindings = fs.existsSync(bindingFile) ? JSON.parse(fs.readFileSync(bindingFile, 'utf8')) : [];
const source = fs.readFileSync(file, 'utf8');
const declared = new Set(builtins);

for (const match of source.matchAll(/import\s+(?:(.+?)\s+from\s+)?['"][^'"]+['"]/gs)) {
  const clause = match[1] || '';
  const named = clause.match(/\{([^}]+)\}/);
  if (named) {
    for (const part of named[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop().trim();
      if (name) declared.add(name);
    }
  }
  const def = clause.match(/^(?:[A-Za-z0-9_]+\s*,\s*)?([A-Za-z0-9_]+)/);
  if (def && !clause.trim().startsWith('{')) declared.add(def[1]);
}
for (const match of source.matchAll(/^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_]+)/gm)) declared.add(match[1]);
for (const match of source.matchAll(/^(?:export\s+)?(?:let|const|var)\s+([A-Za-z0-9_]+)/gm)) declared.add(match[1]);

function rewriteCalls(code) {
  return code.replace(/(?<![\w.])([A-Za-z_][A-Za-z0-9_]*)(?=\s*\()/g, (name, _n, offset, whole) => {
    const ahead = whole.slice(Math.max(0, offset - 16), offset);
    if (/function\s+$/.test(ahead)) return name;
    if (declared.has(name)) return name;
    return `api.${name}`;
  });
}

let next = rewriteCalls(source);
for (const slot of slots) {
  if (declared.has(slot)) continue;
  const pattern = new RegExp(`(?<![\\w.])${slot}(?![\\w])`, 'g');
  next = next.replace(pattern, `gate.${slot}`);
}
for (const binding of bindings) {
  if (declared.has(binding)) continue;
  const pattern = new RegExp(`(?<![\\w.])${binding}(?![\\w])`, 'g');
  next = next.replace(pattern, `api.${binding}`);
}

if (next !== source) fs.writeFileSync(file, next);
console.log(next === source ? `unchanged ${file}` : `rewired ${file}`);
```

创建 `scripts/split/bindings.json`，内容为 `[]`。某个任务调用 `publishBinding` 之前，先把该名字写进这个数组，再运行 `rewire.mjs`。还没发布的绑定不要写进数组。`bindings.json` 随发布它的那个任务一起提交。Task 17 连同两个脚本一起删除。

把 `scripts/split/bind-api.mjs` 写成：

```javascript
import fs from 'node:fs';

const file = process.argv[2];
const source = fs.readFileSync(file, 'utf8');
const names = [...source.matchAll(/^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_]+)/gm)].map((m) => m[1]);
const block = `/* BEGIN API */\nObject.assign(api, {\n${names.map((name) => `  ${name},`).join('\n')}\n});\n/* END API */`;
const marked = /\/\* BEGIN API \*\/[\s\S]*?\/\* END API \*\//;
if (!marked.test(source)) {
  console.error(`missing API markers in ${file}`);
  process.exit(1);
}
fs.writeFileSync(file, source.replace(marked, block));
console.log(`bound ${names.length} functions in ${file}`);
```

在 `server/index.js` 的 `server.listen` 整段外包一层主模块判断。现有 `const server = http.createServer(...)` 和 `const wss = ...` 保留，这样测试 import 时会创建对象但不会占端口。这一步不要 import 还不存在的 `runtime.js`：

```javascript
import { pathToFileURL } from 'node:url';

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  server.listen(PORT, HOST, () => {
    // 原来的 listen 回调原样留在这里
  });
}
```

Task 2 才会创建 `runtime.js` 和 `BEGIN API` 标记。这一步先不要执行 `node -e "import './server/index.js'"`。主模块判断加上之后，`node server/index.js` 仍会监听并打印 `服务端已启动`。

- [ ] **Step 4: 运行测试，确认通过**

Run: `node --test server/features.test.js`

Expected: PASS，2 tests。

- [ ] **Step 5: Commit**

```powershell
git add server/registry.js server/features.test.js scripts/split/rewire.mjs scripts/split/bind-api.mjs scripts/split/bindings.json server/index.js
git commit -m "登记 WebSocket 与 HTTP 的重复检查，测试导入时不监听端口"
```

---

### Task 2: 抽出 runtime.js

**Files:**
- Create: `server/runtime.js`
- Modify: `server/index.js`

**Interfaces:**
- Consumes: `AsyncLocalStorage`、现有 `createRoomState`、`send`、`broadcast`、`sendJson`、`readJsonBody`。
- Produces: export `api`、`state`、`rooms`、`roomDrafts`、`ruleSets`、`sessions`、`roomContext`、`gate`、`currentRoom`、`currentRoomId`、`inRoom`、`forEachRoom`、`send`、`broadcast`、`sendJson`、`readJsonBody`、`publishBinding`。`gate` 的字段是 `fallbackState`、`nextRoomSeq`、`nextRoomDraftSeq`、`nextRuleSetSeq`。`api` 初始是普通对象 `{}`。

- [ ] **Step 1: 写 runtime.js**

从 `server/index.js` 剪切这些函数和绑定的函数体，不改函数体里的 `state` 用法：`createRoomState`、`currentRoom`、`currentRoomId`、`inRoom`、`forEachRoom`、`send`、`broadcast`、`sendJson`、`readJsonBody`。

`rooms`、`roomDrafts`、`ruleSets`、`sessions` 用 `export const` 放在 `runtime.js`。`roomContext` 同样 export。

`state` 代理写在 `runtime.js`，读取顺序改成 `roomContext.getStore() || gate.fallbackState`。`currentRoom` 里原来的 `fallbackState` 写成 `gate.fallbackState`。这是这四个计数器仅有的手改，因为导入的 `let` 不能 `++`。

```javascript
export const gate = {
  fallbackState: null,
  nextRoomSeq: 1,
  nextRoomDraftSeq: 1,
  nextRuleSetSeq: 1,
};

export const api = {};

export function publishBinding(name, read, write) {
  Object.defineProperty(api, name, { get: read, set: write, enumerable: true, configurable: true });
}
```

`index.js` 删除已经剪切的声明，在文件顶部改为下面的 import，并在 `listen` 判断之前放上空的 API 标记：

```javascript
/* BEGIN API */
Object.assign(api, {});
/* END API */
```

```javascript
import {
  api, state, rooms, roomDrafts, ruleSets, sessions, roomContext, gate,
  currentRoom, currentRoomId, inRoom, forEachRoom, send, broadcast, sendJson, readJsonBody,
} from './runtime.js';
```

然后运行：

```powershell
node scripts/split/rewire.mjs server/index.js
node scripts/split/bind-api.mjs server/index.js
```

`rewire` 会把留在 `index.js` 里的 `fallbackState`、`nextRoomSeq`、`nextRoomDraftSeq`、`nextRuleSetSeq` 改成 `gate.` 前缀。不要对 `runtime.js` 运行 rewire。

- [ ] **Step 2: 确认能加载且不监听**

Run: `node --check server/runtime.js; node --check server/index.js; node -e "import './server/index.js'"`

Expected: 退出码 0，输出里没有 `服务端已启动`。若 SQLite 被正在运行的服务锁住，先停掉占用 `server/data` 的进程再跑这条命令。

Run: `node --test server/features.test.js server/hegemony.test.js server/attackTarget.test.js server/npc.test.js server/vassalCapture.test.js server/seizeGarrison.test.js server/battleArrival.test.js server/production.test.js`

Expected: PASS。

- [ ] **Step 3: Commit**

```powershell
git add server/runtime.js server/index.js
git commit -m "把多房间上下文抽到 runtime，功能函数仍留在入口文件"
```

---

### Task 3: 账号

**Files:**
- Create: `server/features/accounts.js`
- Modify: `server/index.js`
- Test: `server/features.test.js`

**Interfaces:**
- Consumes: `publishBinding`、`sendJson`、`readJsonBody`、`dbLoadAccounts`、`dbSaveAccounts`。
- Produces: `api.findAccount(token)`、`api.loadAccounts()`、`api.saveAccounts()`、`api.createUser(...)`、`api.accounts` getter。`httpClaims` 为 `POST /api/login`、`POST /api/register`、`GET /api/account`、`POST /api/account`。`handleHttp` 命中这三条路径时调用原来的 `handleLoginApi` 并返回 `true`。`wsHandlers` 为 `{}`。

- [ ] **Step 1: 扩展测试**

在 `server/features.test.js` 增加：

```javascript
test('account routes are claimed once', async () => {
  const accounts = await import('./features/accounts.js');
  const claims = mergeHttpClaims([accounts.httpClaims]);
  const keys = claims.map((item) => `${item.method} ${item.pathname}`);
  assert.deepEqual(keys.sort(), [
    'GET /api/account',
    'POST /api/account',
    'POST /api/login',
    'POST /api/register',
  ]);
});
```

Run: `node --test server/features.test.js`

Expected: FAIL，找不到 `./features/accounts.js`。

- [ ] **Step 2: 剪切函数**

按本计划开头的外壳创建 `server/features/accounts.js`。剪切这些顶层函数和常量：`USERNAME_PATTERN`、`TOKEN_PATTERN`、`MAX_NAME_LEN`、`MAX_AVATAR_LEN`、`AVATAR_DATA_RE`、`LOGIN_RATE_LIMIT`、`loginWindow`、`usernameKey`、`loadAccounts`、`saveAccounts`、`playerId`、`premiumOfUser`、`findUserByUid`、`premiumOfUid`、`defaultName`、`findAccount`、`findUserByUsername`、`resolveAccount`、`issueToken`、`revokeTokensOfUser`、`createUser`、`sanitizeText`、`sanitizeAvatar`、`escapeXmlText`、`defaultAvatarForName`、`allowLogin`、`refreshAccountProfile`、`handleLoginApi`、`sendPremiumNow`。

`const accounts = loadAccounts()` 和 `let saveTimer` 一起剪切。文件末尾、`BEGIN API` 之前写：

```javascript
publishBinding('accounts', () => accounts, () => { throw new Error('accounts is not reassigned'); });
publishBinding('saveTimer', () => saveTimer, (value) => { saveTimer = value; });
```

把 `accounts` 和 `saveTimer` 写进 `scripts/split/bindings.json`，然后再运行下面的脚本。

`handleHttp`：

```javascript
export const httpClaims = [
  { method: 'POST', pathname: '/api/login' },
  { method: 'POST', pathname: '/api/register' },
  { method: 'GET', pathname: '/api/account' },
  { method: 'POST', pathname: '/api/account' },
];

export function handleHttp(req, res, url) {
  if (url.pathname === '/api/login' || url.pathname === '/api/register' || url.pathname === '/api/account') {
    handleLoginApi(req, res, url);
    return true;
  }
  return false;
}
```

从 `index.js` 的 `createServer` 删除这三条路径的 `if`，改成最先执行：

```javascript
if (accountsHandle(req, res, url)) return;
```

`accountsHandle` 来自 `import { handleHttp as accountsHandle } from './features/accounts.js';`。后续任务把房间和后台插在它后面、健康检查前面。

```powershell
node scripts/split/rewire.mjs server/features/accounts.js
node scripts/split/rewire.mjs server/index.js
node scripts/split/bind-api.mjs server/features/accounts.js
node scripts/split/bind-api.mjs server/index.js
```

检查引号里没有被误改的 `api.`：

```powershell
rg "['\`"].*api\." server/features/accounts.js server/index.js
```

Expected: 无匹配。有匹配则把字符串里的 `api.` 改回原词。

- [ ] **Step 3: 运行测试**

Run: `node --check server/features/accounts.js; node -e "import './server/index.js'"; node --test server/features.test.js server/hegemony.test.js server/attackTarget.test.js server/npc.test.js server/vassalCapture.test.js server/seizeGarrison.test.js server/battleArrival.test.js server/production.test.js`

Expected: 退出码 0，测试 PASS，没有 `服务端已启动`。

- [ ] **Step 4: Commit**

```powershell
git add server/features/accounts.js server/index.js server/features.test.js scripts/split/bindings.json
git commit -m "把登录注册和账号凭证拆到账号模块"
```

---

### Task 4: 聊天

**Files:**
- Create: `server/features/chat.js`
- Modify: `server/index.js`
- Test: `server/features.test.js`

**Interfaces:**
- Consumes: `api.sanitizeText`、`send`、`broadcast`、`state`。
- Produces: `wsHandlers` 的键：`chat`、`pm`、`group-create`、`group-invite`、`group-join`、`group-leave`、`group-dissolve`、`gchat`。函数 `groupRow`、`groupsPayload`、`broadcastGroups` 登记到 `api`。`httpClaims` 为 `[]`。

- [ ] **Step 1: 扩展测试**

```javascript
test('chat messages are registered once', async () => {
  const chat = await import('./features/chat.js');
  const handlers = mergeWsHandlers([chat.wsHandlers]);
  assert.deepEqual(Object.keys(handlers).sort(), [
    'chat', 'gchat', 'group-create', 'group-dissolve', 'group-invite', 'group-join', 'group-leave', 'pm',
  ]);
});
```

Run: `node --test server/features.test.js`

Expected: FAIL，找不到聊天模块。

- [ ] **Step 2: 剪切**

外壳同 Task 3。剪切 `MAX_CHAT_LEN`、`groupRow`、`groupsPayload`、`broadcastGroups`。

把 `handleMessage` 里这些 `case` 的函数体原样剪成命名函数，`return` 保持不变：

```javascript
function onChat(p, msg) { /* case 'chat' 的原函数体 */ }
function onPm(p, msg) { /* case 'pm' 的原函数体 */ }
function onGroupCreate(p, msg) { /* case 'group-create' */ }
function onGroupInvite(p, msg) { /* case 'group-invite' */ }
function onGroupJoin(p, msg) { /* case 'group-join' */ }
function onGroupLeave(p, msg) { /* case 'group-leave' */ }
function onGroupDissolve(p, msg) { /* case 'group-dissolve' */ }
function onGchat(p, msg) { /* case 'gchat' */ }

export const wsHandlers = {
  chat: onChat,
  pm: onPm,
  'group-create': onGroupCreate,
  'group-invite': onGroupInvite,
  'group-join': onGroupJoin,
  'group-leave': onGroupLeave,
  'group-dissolve': onGroupDissolve,
  gchat: onGchat,
};
```

从 `index.js` 的 `switch` 删除这些 `case`。`handleMessage` 在 `switch` 之前增加：

```javascript
if (chatHandlers[msg.t]) return chatHandlers[msg.t](p, msg);
```

`chatHandlers` 来自 `import { wsHandlers as chatHandlers } from './features/chat.js';`。

然后对 `server/features/chat.js` 和 `server/index.js` 运行 `rewire.mjs` 与 `bind-api.mjs`。再跑 Task 3 Step 2 的 `rg` 检查。

- [ ] **Step 3: 运行测试**

命令与 Task 3 Step 3 相同。Expected: PASS，且没有 `服务端已启动`。

- [ ] **Step 4: Commit**

```powershell
git add server/features/chat.js server/index.js server/features.test.js
git commit -m "把公共聊天、私聊和群组拆到聊天模块"
```

---

### Task 5: 商店

**Files:**
- Create: `server/features/shop.js`
- Modify: `server/index.js`
- Test: `server/features.test.js`

**Interfaces:**
- Consumes: `loadShop`、`saveShop`、`normalizeShop`、`DEFAULT_SHOP`、`publishBinding`。
- Produces: `api.roomShop`、`api.publicShop`、`api.applyShopConfig`、`api.startShopScheduleTimer`、`api.approveRechargeOrder`、`api.rejectRechargeOrder`。getter：`shopTemplate`、`shopScheduleTimer`、`shopUsesStoredGlobal`。`wsHandlers` 键：`recharge`、`buy`。

- [ ] **Step 1: 扩展测试**

```javascript
test('shop messages are registered once', async () => {
  const shop = await import('./features/shop.js');
  assert.deepEqual(Object.keys(mergeWsHandlers([shop.wsHandlers])).sort(), ['buy', 'recharge']);
});
```

Run: `node --test server/features.test.js`

Expected: FAIL，找不到商店模块。

- [ ] **Step 2: 剪切**

剪切 `roomShop`、`saveShopConfig`、`publicShop`、`broadcastShopAll`、`pickAdminShopRoom`、`shopForAdmin`、`syncRoomShops`、`applyShopConfig`、`checkShopSchedule`、`startShopScheduleTimer`、`approveRechargeOrder`、`rejectRechargeOrder`，以及 `let shopTemplate`、`let shopScheduleTimer`、`let shopUsesStoredGlobal` 和它们的初始化语句。初始化只调用本文件函数和 `db`，放在 `publishBinding` 之前，不要调用 `api`。

```javascript
publishBinding('shopTemplate', () => shopTemplate, (value) => { shopTemplate = value; });
publishBinding('shopScheduleTimer', () => shopScheduleTimer, (value) => { shopScheduleTimer = value; });
publishBinding('shopUsesStoredGlobal', () => shopUsesStoredGlobal, (value) => { shopUsesStoredGlobal = value; });
```

把这三个名字追加进 `scripts/split/bindings.json`，然后再运行脚本。

`case 'recharge'` 和 `case 'buy'` 剪成 `onRecharge`、`onBuy`，登记到 `wsHandlers`，并从 `index.js` 的 `switch` 删除。分发方式与 Task 4 相同：`if (shopHandlers[msg.t]) return shopHandlers[msg.t](p, msg);`。

`listen` 回调里的 `startShopScheduleTimer()` 改成 `api.startShopScheduleTimer()`。这条调用发生在全部 import 之后，允许使用 `api`。

对商店文件和 `index.js` 运行 `rewire.mjs`、`bind-api.mjs`，并做引号检查。

- [ ] **Step 3: 运行测试**

命令与 Task 3 Step 3 相同。Expected: PASS。

- [ ] **Step 4: Commit**

```powershell
git add server/features/shop.js server/index.js server/features.test.js scripts/split/bindings.json
git commit -m "把商店配置、购买和充值消息拆到商店模块"
```

---

### Task 6: 交易

**Files:**
- Create: `server/features/trade.js`
- Modify: `server/index.js`
- Test: `server/features.test.js`

**Interfaces:**
- Consumes: `api.accounts`、库存与人物函数（此时多数还在 `index.js`，经 `api` 调用）。
- Produces: `wsHandlers` 键：`trade-create`、`trade-captives`、`trade-accept`、`trade-reject`、`trade-ignore`、`trade-counter`。

- [ ] **Step 1: 扩展测试**

```javascript
test('trade messages are registered once', async () => {
  const trade = await import('./features/trade.js');
  assert.deepEqual(Object.keys(mergeWsHandlers([trade.wsHandlers])).sort(), [
    'trade-accept', 'trade-captives', 'trade-counter', 'trade-create', 'trade-ignore', 'trade-reject',
  ]);
});
```

Run: `node --test server/features.test.js`

Expected: FAIL，找不到交易模块。

- [ ] **Step 2: 剪切**

剪切 `tradeKindOf`、`tradeAmountOf`、`tradeBalanceOf`、`tradeSpend`、`tradeGain`、`tradeTextOf`、`parseTradePart`、`tradeCaptiveName`、`describeCaptiveHold`、`receiveCaptiveError`、`sendTradeOffer`、`validateTradeParts`、`clearPairTrades`、`createTrade`、`findTradeFor`、`transferTradedCaptive`、`applyTradePart`、`acceptTrade`、`rejectTrade`、`ignoreTrade`、`counterTrade`。

六个 `case` 的函数体分别剪进 `onTradeCreate`、`onTradeCaptives`、`onTradeAccept`、`onTradeReject`、`onTradeIgnore`、`onTradeCounter`。从 `switch` 删除这些 `case`，并用 `tradeHandlers[msg.t]` 提前返回。

运行 `rewire.mjs` 与 `bind-api.mjs`，并做引号检查。

- [ ] **Step 3: 运行测试**

命令与 Task 3 Step 3 相同。Expected: PASS。

- [ ] **Step 4: Commit**

```powershell
git add server/features/trade.js server/index.js server/features.test.js
git commit -m "把玩家交易拆到交易模块"
```

---

### Task 7: 计谋

**Files:**
- Create: `server/features/schemes.js`
- Modify: `server/index.js`
- Test: `server/features.test.js`

**Interfaces:**
- Consumes: `SHOGUNATE_SKILLS`、`DATA_DIR`、`fs`。
- Produces: `api.writeSchemeProfile`、`api.writeRoomSchemeProfile`、`api.lockSchemeCooldowns`、`api.sendSchemeState`、`api.flushSchemeResults`。`wsHandlers` 键：`scheme-block`、`scheme-intel`、`scheme-steal`、`scheme-incite`、`scheme-fire`、`scheme-claim`。

- [ ] **Step 1: 扩展测试**

```javascript
test('scheme messages are registered once', async () => {
  const schemes = await import('./features/schemes.js');
  assert.deepEqual(Object.keys(mergeWsHandlers([schemes.wsHandlers])).sort(), [
    'scheme-block', 'scheme-claim', 'scheme-fire', 'scheme-incite', 'scheme-intel', 'scheme-steal',
  ]);
});
```

Run: `node --test server/features.test.js`

Expected: FAIL，找不到计谋模块。

- [ ] **Step 2: 剪切**

剪切 `SCHEME_CONFIG_FILE`、`SCHEME_LABEL`、`SCHEME_COOLDOWN_KEYS`、`buildSchemeProfile`、`writeSchemeProfile`、`writeRoomSchemeProfile`、`lockSchemeCooldowns`，以及从 `schemeConfigOf` 到 `claimSchemeResult` 的全部顶层函数。

删除 `index.js` 顶层那句 `writeSchemeProfile();`。`writeSchemeProfile` 要读 `config`，而 `let config` 要到 Task 15 才进入 `rooms.js`。这一步先让 `config` 留在 `index.js`，把 `'config'` 写进 `scripts/split/bindings.json`，并在 `boot()` 之前发布 getter：

```javascript
publishBinding('config', () => config, (value) => { config = value; });
```

`index.js` 从 `runtime.js` 增加 `publishBinding` 的 import。在 API 标记之后、`listen` 判断之前增加 `boot()`，并立刻调用它。`boot` 里只放这句：

```javascript
function boot() {
  api.writeSchemeProfile();
}
boot();
```

六个计谋 `case` 剪成 `onSchemeBlock`、`onSchemeIntel`、`onSchemeSteal`、`onSchemeIncite`、`onSchemeFire`、`onSchemeClaim`。`scheme-intel`、`scheme-steal`、`scheme-incite`、`scheme-fire` 现在共用一个 `case` 体，四个键指向同一个函数。从 `switch` 删除这些 `case`。

运行 `rewire.mjs` 与 `bind-api.mjs`，并做引号检查。

- [ ] **Step 3: 运行测试**

命令与 Task 3 Step 3 相同。Expected: PASS。

- [ ] **Step 4: Commit**

```powershell
git add server/features/schemes.js server/index.js server/features.test.js scripts/split/bindings.json
git commit -m "把幕府计谋拆到计谋模块"
```

---

### Task 8: 建筑

**Files:**
- Create: `server/features/buildings.js`
- Modify: `server/index.js`
- Test: `server/features.test.js`

**Interfaces:**
- Consumes: `DEFAULT_BUILDINGS`、`normalizeBuildingParams`、`dbLoadBuildings`、`dbSaveBuildings`、`publishBinding`。
- Produces: `api.buildingTemplate` getter、`api.loadBuildings`、`api.publicBuildings`、`api.roomBuildings`、`api.startBuild`、`api.cancelBuild`、`api.demolishBuilding`。`wsHandlers` 键：`build`、`cancel-build`、`demolish-building`。

- [ ] **Step 1: 扩展测试**

```javascript
test('building messages are registered once', async () => {
  const buildings = await import('./features/buildings.js');
  assert.deepEqual(Object.keys(mergeWsHandlers([buildings.wsHandlers])).sort(), [
    'build', 'cancel-build', 'demolish-building',
  ]);
});
```

Run: `node --test server/features.test.js`

Expected: FAIL，找不到建筑模块。

- [ ] **Step 2: 剪切**

剪切 `BUILDING_IDS`、`BUILDING_ID_ALIAS`、`normalizeBuilding`、`normalizeRuleBuildings`、`loadBuildings`、`saveBuildings`、`produceName`、`publicBuildings`、`roomBuildings`、`buildingsOf`、`buildingsOfCity`、`pendingBuildingsOf`、`buildingCountOf`、`pendingBuildingsOfCity`、`buildingCountOfCity`、`buildingIdOf`、`buildingTypeCountOf`、`buildingTypeCountOfCity`、`clearBuildTimers`、`completeBuild`、`scheduleBuildCompletion`、`refundSummary`、`refundBuildCost`、`cancelBuild`、`demolishBuilding`、`startBuild`，以及 `let buildingTemplate = loadBuildings();`。

```javascript
publishBinding('buildingTemplate', () => buildingTemplate, (value) => { buildingTemplate = value; });
```

把 `buildingTemplate` 追加进 `scripts/split/bindings.json`，然后再运行脚本。

三个 `case` 剪成 `onBuild`、`onCancelBuild`、`onDemolishBuilding`。从 `switch` 删除。运行两个脚本和引号检查。

- [ ] **Step 3: 运行测试**

命令与 Task 3 Step 3 相同。Expected: PASS。

- [ ] **Step 4: Commit**

```powershell
git add server/features/buildings.js server/index.js server/features.test.js scripts/split/bindings.json
git commit -m "把建筑目录和建造操作拆到建筑模块"
```

---

### Task 9: 运输

**Files:**
- Create: `server/features/transport.js`
- Modify: `server/index.js`
- Test: `server/features.test.js`

**Interfaces:**
- Consumes: `api` 上的库存、城池和行军函数。
- Produces: `api.sendTransportTasks`、`api.settleTransportTasks`、`api.transportBaseMs`。`wsHandlers` 键：`transport-resource`、`transport-task-create`、`transport-task-pause`、`transport-task-resume`、`transport-task-cancel`。

- [ ] **Step 1: 扩展测试**

```javascript
test('transport messages are registered once', async () => {
  const transport = await import('./features/transport.js');
  assert.deepEqual(Object.keys(mergeWsHandlers([transport.wsHandlers])).sort(), [
    'transport-resource', 'transport-task-cancel', 'transport-task-create', 'transport-task-pause', 'transport-task-resume',
  ]);
});
```

Run: `node --test server/features.test.js`

Expected: FAIL，找不到运输模块。

- [ ] **Step 2: 剪切**

剪切 `transportBaseMs`、`TRANSPORT_KINDS`，以及从 `transportResourceOrder` 到 `cancelTransportTask` 的全部顶层函数。不要剪切 `soldierIntervalMs` 及之后的招兵函数，那些属于城池。

五个 `case` 剪成 `onTransportResource`、`onTransportTaskCreate`、`onTransportTaskPause`、`onTransportTaskResume`、`onTransportTaskCancel`。从 `switch` 删除。运行两个脚本和引号检查。

- [ ] **Step 3: 运行测试**

命令与 Task 3 Step 3 相同。Expected: PASS。

- [ ] **Step 4: Commit**

```powershell
git add server/features/transport.js server/index.js server/features.test.js
git commit -m "把资源运输拆到运输模块"
```

---

### Task 10: 人物

**Files:**
- Create: `server/features/people.js`
- Modify: `server/index.js`
- Test: `server/features.test.js`

**Interfaces:**
- Consumes: `server/npc.js` 的现有导出、`dbLoadNpcs`、`dbSaveNpcs`、`publishBinding`。
- Produces: getter `npcCatalog`、`npcRules`。`api.npcViewFor`、`api.broadcastNpcState`、`api.restoreNpcRound`、`api.initNpcRound`、`api.assignPlayerTraits`、`api.ensurePlayerGenders`。`wsHandlers` 键是规格「消息归属」里 `people.js` 的全部消息名。

- [ ] **Step 1: 扩展测试**

```javascript
test('people messages are registered once', async () => {
  const people = await import('./features/people.js');
  assert.deepEqual(Object.keys(mergeWsHandlers([people.wsHandlers])).sort(), [
    'gender-set', 'kinship-accept', 'kinship-propose', 'kinship-reject',
    'npc-abandon', 'npc-acquire', 'npc-breed', 'npc-captive-breed', 'npc-captive-execute',
    'npc-captive-marry', 'npc-captive-notice-close', 'npc-captive-notify', 'npc-captive-recall',
    'npc-captive-station', 'npc-child-abandon', 'npc-child-raise', 'npc-city-dismiss', 'npc-divorce',
    'npc-draw', 'npc-marry', 'npc-ransom-offer', 'npc-ransom-reply', 'npc-recall', 'npc-release', 'npc-station',
  ]);
});
```

Run: `node --test server/features.test.js`

Expected: FAIL，找不到人物模块。

- [ ] **Step 2: 剪切**

剪切 `copyMissingNpcProgress`、`overlayLegacyNpcProgress`、`let npcCatalog`、`let npcRules` 及它们后面的目录初始化 `if`、从 `rollTraitValue` 到 `restoreNpcRound` 的人物与属性函数、`kinshipCost`、`breedCostOf`、`payKinship`、`announceKinship`、`announceBirth`。

`directVassalUids` 留在 `index.js`，这一步不要剪。它在势力任务里进入 `factions.js`。人物文件里的调用会被 rewire 写成 `api.directVassalUids(`，而 `index.js` 的 `bind-api` 会把它登记到 `api`。

```javascript
publishBinding('npcCatalog', () => npcCatalog, (value) => { npcCatalog = value; });
publishBinding('npcRules', () => npcRules, (value) => { npcRules = value; });
```

把 `npcCatalog` 和 `npcRules` 追加进 `scripts/split/bindings.json`，然后再运行脚本。

规格里人物的每个 `case` 各剪成一个函数，键名与 `case` 字符串相同。从 `switch` 删除。运行两个脚本和引号检查。

- [ ] **Step 3: 运行测试**

命令与 Task 3 Step 3 相同。Expected: PASS。`server/npc.test.js` 仍测试 `server/npc.js`，不要改那个文件。

- [ ] **Step 4: Commit**

```powershell
git add server/features/people.js server/index.js server/features.test.js scripts/split/bindings.json
git commit -m "把抽卡、亲属和俘虏拆到人物模块"
```

---

### Task 11: 资源与天数

**Files:**
- Create: `server/features/resources.js`
- Modify: `server/index.js`
- Test: `server/features.test.js`

**Interfaces:**
- Consumes: `buildingProduction`、`cityOutputAfterDecay`、`withCityDailyFloor`、`scaleCountByFactor`。
- Produces: `api.cityStockOf`、`api.addCityStock`、`api.applyCityStockDelta`、`api.syncPlayerResources`、`api.resourcesPayload`、`api.broadcastResources`、`api.advanceDay`、`api.startGameClock`、`api.catchUpDays`、`api.creditCityDailyProduction`。这个文件没有玩家消息，`wsHandlers` 为 `{}`。

- [ ] **Step 1: 写断言确认模块可加载**

```javascript
test('resources module loads and claims no messages', async () => {
  const resources = await import('./features/resources.js');
  assert.deepEqual(resources.wsHandlers, {});
  assert.equal(typeof resources.handleHttp, 'function');
});
```

Run: `node --test server/features.test.js`

Expected: FAIL，找不到资源模块。

- [ ] **Step 2: 剪切**

剪切从 `cityStockOf` 到 `activeRoundParticipants` 的库存与玩家资源视图函数。其中 `marchOriginCityId`、`portionAmongMarches`、`attackerAliveSplit`、`defenderAliveSplit`、`marchesOfIds`、`aliveTroopsOfMarch`、`assignMarchPortions`、`syncBattleMarchTroops`、`defenderCityBattle`、`reinforceDefenderGarrison`、`creditReturningTroops`、`noteSeizeGarrisonReturn`、`seizeGarrisonRows`、`seizeGarrisonAvailable`、`applySeizeGarrisonSplits`、`planOfferSeize`、`activeBattleMarchIds`、`pruneEmptyMarches`、`playerMarchTroops` 留在 `index.js`，这些属于行军，下一步不剪。

另外剪切 `cityDailyOutputOf`、`dailyProductionOf`、`creditCityDailyProduction`、`creditNeutralCityProduction`、`totalDailyOutputOf`、`resetRoundResources`、`resourcesOf`、`resourcesPayload`、`broadcastResources`、`cityDecayPercent`、`cityIncomeMultiplierForCount`、`cityMultiplierFor`、从 `troopUpkeepReductionOf` 到 `sendTroopUpkeepNotice`、`advanceDay`、`startGameClock`、`alignGameClock`、`stopGameClock`、`catchUpDays`。

不要剪切 `enfeoffRewardOf` 和 `grantEnfeoffReward`，它们属于势力。

运行两个脚本和引号检查。

- [ ] **Step 3: 运行测试**

命令与 Task 3 Step 3 相同。Expected: PASS。`server/production.test.js` 仍测试 `server/production.js`。

- [ ] **Step 4: Commit**

```powershell
git add server/features/resources.js server/index.js server/features.test.js
git commit -m "把每城库存、日产出和天数拆到资源模块"
```

---

### Task 12: 城池

**Files:**
- Create: `server/features/cities.js`
- Modify: `server/index.js`
- Test: `server/features.test.js`

**Interfaces:**
- Consumes: `api.addCityStock`、`api.cityStockOf`、`DEFENSE_LEVEL_CAP`。
- Produces: `api.assignCities`、`api.captureNeutralCity`、`api.playerCity`、`api.ownedCityIdsOf`、`api.abandonOwnedCity`、`api.moveCapitalOrder`、`api.settleCapitalMoves`。`wsHandlers` 键：`abandon-city`、`city-defense-upgrade`、`city-defense-repair`、`move-capital`、`recruit-troops`、`cancel-recruit`。

- [ ] **Step 1: 扩展测试**

```javascript
test('city messages are registered once', async () => {
  const cities = await import('./features/cities.js');
  assert.deepEqual(Object.keys(mergeWsHandlers([cities.wsHandlers])).sort(), [
    'abandon-city', 'cancel-recruit', 'city-defense-repair', 'city-defense-upgrade', 'move-capital', 'recruit-troops',
  ]);
});
```

Run: `node --test server/features.test.js`

Expected: FAIL，找不到城池模块。

- [ ] **Step 2: 剪切**

剪切从 `mapCities` 到 `ownedCityIdsOf` 的城池归属函数。`checkHegemonyVictory`、`promptHegemonySoloIfNeeded`、`sendHegemonySoloPrompt`、`detachDirectVassals` 留在 `index.js`，它们属于势力。

另外剪切从 `soldierIntervalMs` 到 `cancelRecruitOrder` 的招兵函数，以及 `defenseRules`、`defenseLevelLimit`、`cityDefenseState`、`writeCityDefense`、`publicCityDefense`、`cityInCombat`、`upgradeCityDefense`、`repairCityDefense`、`capitalMoveBaseMs`、`recruitBaseMs`、`recruitDurationMs`。

六个 `case` 剪成对应的 `onAbandonCity`、`onCityDefenseUpgrade`、`onCityDefenseRepair`、`onMoveCapital`、`onRecruitTroops`、`onCancelRecruit`。从 `switch` 删除。运行两个脚本和引号检查。

- [ ] **Step 3: 运行测试**

命令与 Task 3 Step 3 相同。Expected: PASS。

- [ ] **Step 4: Commit**

```powershell
git add server/features/cities.js server/index.js server/features.test.js
git commit -m "把城池分配、迁都、弃城、城防和招兵拆到城池模块"
```

---

### Task 13: 行军战斗

**Files:**
- Create: `server/features/marches.js`
- Modify: `server/index.js`
- Test: `server/features.test.js`

**Interfaces:**
- Consumes: `server/attackTarget.js`、`server/battleArrival.js`、`server/seizeGarrison.js`、`api.captureNeutralCity`、`api.addCityStock`。
- Produces: `api.attackOrder`、`api.broadcastMarchState`、`api.startMarchTimer`、`api.tickMarchEngine`、`api.finishBattle`。getter `marchBroadcastCache`。`wsHandlers` 键：`attack`、`march-to`、`recall-march`、`station-march`、`retarget-march`、`retarget-cell`、`reinforce-march`、`chase`。

- [ ] **Step 1: 扩展测试**

```javascript
test('march messages are registered once', async () => {
  const marches = await import('./features/marches.js');
  assert.deepEqual(Object.keys(mergeWsHandlers([marches.wsHandlers])).sort(), [
    'attack', 'chase', 'march-to', 'recall-march', 'reinforce-march', 'retarget-cell', 'retarget-march', 'station-march',
  ]);
});
```

Run: `node --test server/features.test.js`

Expected: FAIL，找不到行军模块。

- [ ] **Step 2: 剪切**

剪切 Task 11 留在 `index.js` 的行军库存辅助函数，再剪切从 `marchRow` 到 `startMarchTimer`、从 `hexNeighbors` 到 `reinforceMarch` 这一整段里的行军与战斗函数。`transportBaseMs` 如果还在，说明 Task 9 漏剪，先补进 `transport.js`，不要放进行军文件。

`const marchBroadcastCache` 一起剪切，并：

```javascript
publishBinding('marchBroadcastCache', () => marchBroadcastCache, (value) => { marchBroadcastCache = value; });
```

把 `marchBroadcastCache` 追加进 `scripts/split/bindings.json`，然后再运行脚本。若原声明是 `const`，改成 `let`，只为让 setter 可赋值；对象本身仍是原来的那个字面量。

八个 `case` 剪成 `onAttack`、`onMarchTo`、`onRecallMarch`、`onStationMarch`、`onRetargetMarch`、`onRetargetCell`、`onReinforceMarch`、`onChase`。从 `switch` 删除。运行两个脚本和引号检查。

- [ ] **Step 3: 运行测试**

命令与 Task 3 Step 3 相同。Expected: PASS。`attackTarget.test.js`、`battleArrival.test.js`、`seizeGarrison.test.js` 不改。

- [ ] **Step 4: Commit**

```powershell
git add server/features/marches.js server/index.js server/features.test.js scripts/split/bindings.json
git commit -m "把出征、追击和战斗结算拆到行军模块"
```

---

### Task 14: 势力

**Files:**
- Create: `server/features/factions.js`
- Modify: `server/index.js`
- Test: `server/features.test.js`

**Interfaces:**
- Consumes: `server/hegemony.js`、`server/vassalCapture.js`、`gate`。
- Produces: `api.operationBlocked(p, type): boolean`、`api.checkHegemonyVictory`、`api.broadcastRelations`、`api.attachVassal`、`api.detachVassal`。`FACTION_COLORS` 与 `FACTION_BADGES` 放在本文件。`wsHandlers` 键是规格里 `factions.js` 的全部消息名。

- [ ] **Step 1: 扩展测试**

```javascript
test('faction messages are registered once', async () => {
  const factions = await import('./features/factions.js');
  assert.deepEqual(Object.keys(mergeWsHandlers([factions.wsHandlers])).sort(), [
    'enfeoff', 'hegemony-choice', 'raise-rebel-price', 'vassal-cabinet', 'vassal-cabinet-clear',
    'vassal-choice', 'vassal-deprive', 'vassal-gift-city', 'vassal-mobilize', 'vassal-notice-close',
    'vassal-order-reply', 'vassal-rebel', 'vassal-refresh', 'vassal-request', 'vassal-response', 'vassal-tax',
  ]);
});
```

Run: `node --test server/features.test.js`

Expected: FAIL，找不到势力模块。

- [ ] **Step 2: 剪切**

剪切 `FACTION_COLORS`、`FACTION_BADGES`、`factionBadgeForColor`、`vassalLordOf`、`factionRootUid`、`effectiveFactionBadgeOf`、`directVassalUids`、`DEPRIVED_BLOCKED_MESSAGES`、`checkHegemonyVictory`、`promptHegemonySoloIfNeeded`、`sendHegemonySoloPrompt`、`detachDirectVassals`、`enfeoffRewardOf`、`grantEnfeoffReward`，以及从 `relationProfile` 到 `resolveVassalOrder` 的势力函数。只剪切这些名字，不要把仍留在 `index.js` 的函数拷进势力文件。

新增：

```javascript
function operationBlocked(p, type) {
  return state.roundDeprived.has(p.uid) && DEPRIVED_BLOCKED_MESSAGES.has(type);
}
```

`bind-api` 会把它登记为 `api.operationBlocked`。`index.js` 的 `handleMessage` 改为调用 `dispatchMessage`。在势力模块存在之后，`deps.operationBlocked` 传 `api.operationBlocked`。删除 `handleMessage` 里手写的剥夺判断。

每个势力 `case` 剪成同名处理函数。从 `switch` 删除。运行两个脚本和引号检查。

- [ ] **Step 3: 运行测试**

命令与 Task 3 Step 3 相同。Expected: PASS。`hegemony.test.js` 与 `vassalCapture.test.js` 不改。

- [ ] **Step 4: Commit**

```powershell
git add server/features/factions.js server/index.js server/features.test.js
git commit -m "把附属、分封和霸业拆到势力模块"
```

---

### Task 15: 房间、地图和连接

**Files:**
- Create: `server/features/rooms.js`
- Modify: `server/index.js`
- Test: `server/features.test.js`

**Interfaces:**
- Consumes: `client/js/decor.js`、`gate`、`roomContext`、`api.findAccount`、`api.operationBlocked`。
- Produces: getter `maps`、`nextMapSeq`、`config`。`api.cfg`、`api.loadMaps`、`api.publicConfig`、`api.handleConnection`、`api.bootRooms`。`httpClaims`：`GET /api/rooms`、`GET /api/player-room-options`、`POST /api/player-rooms`、`POST /api/leave-round`、`GET /api/reconnect`。`wsHandlers` 键：`name`、`color`、`ready`、`start-room`、`kick-player`、`leave-round`、`stop`、`round-return`、`ping`。`leave-round` 与 `stop` 指向同一个函数。

- [ ] **Step 1: 扩展测试**

```javascript
test('room messages and routes are registered once', async () => {
  const roomsFeature = await import('./features/rooms.js');
  assert.deepEqual(Object.keys(mergeWsHandlers([roomsFeature.wsHandlers])).sort(), [
    'color', 'kick-player', 'leave-round', 'name', 'ping', 'ready', 'round-return', 'start-room', 'stop',
  ]);
  const keys = roomsFeature.httpClaims.map((item) => `${item.method} ${item.pathname}`).sort();
  assert.deepEqual(keys, [
    'GET /api/player-room-options',
    'GET /api/reconnect',
    'GET /api/rooms',
    'POST /api/leave-round',
    'POST /api/player-rooms',
  ]);
});
```

Run: `node --test server/features.test.js`

Expected: FAIL，找不到房间模块。

- [ ] **Step 2: 剪切**

剪切地图常量与函数：`LEGACY_TILE_CHARS`、`EMPTY_TILE`、`EMPTY_CODE`、`MAX_CITIES`、`MIN_MAP_SIDE`、`MAX_MAP_SIDE`、`TERRAIN_CODES`，从 `cityTileChar` 到 `loadMaps`，以及 `let maps`、`let nextMapSeq`。

剪切规则与房间生命周期：`cloneConfig`、`runtimeOf`、`cfg`、`saveConfig`、`let config` 及其初始化、从 `roomNameOf` 到 `gameStartPayload`、从 `broadcastLobby` 到 `canStartGame`、座位与颜色函数、倒计时与开局、从 `roundRankings` 到 `reseatAll`、`reconnectInfoOf`、`abandonReconnectSeat`、`normalizeIp`、`parseToken`、`handleConnection`、`handleRoomConnection`。`MAX_MESSAGE_BYTES` 与 `MAX_MESSAGE_RATE` 跟着连接函数走。

`let config`、`let maps`、`let nextMapSeq` 剪进 `rooms.js`。删除 `index.js` 里 Task 7 临时写的 `publishBinding('config', ...)`。把 `'maps'` 和 `'nextMapSeq'` 追加进 `scripts/split/bindings.json`（`'config'` 已在里面）。在 `rooms.js` 写：

```javascript
publishBinding('config', () => config, (value) => { config = value; });
publishBinding('maps', () => maps, (value) => { maps = value; });
publishBinding('nextMapSeq', () => nextMapSeq, (value) => { nextMapSeq = value; });
```

地图和 `config` 的初始化放在本文件函数定义之后、`publishBinding` 之前。不要在这里调用 `api.writeSchemeProfile`。`index.js` 的 `boot()` 保持调用 `api.writeSchemeProfile()`。

连接回调里的过大、过快、坏 JSON 文案保持 `消息过大`、`操作过快，请稍候`、`消息格式错误`。`close` 仍先 `inRoom`。

九个房间 `case` 剪成处理函数。`ping` 的函数体仍是 `send(p.ws, { t: 'pong', at: msg.at });`。`leave-round` 和 `stop` 共用一个函数。

`createServer` 里房间相关的五个 `if` 删除，改为 `accountsHandle` 之后调用 `roomsHandle`。`wss.on('connection', handleConnection)` 改为 `wss.on('connection', (ws, req) => api.handleConnection(ws, req));`。

运行两个脚本和引号检查。

- [ ] **Step 3: 运行测试**

命令与 Task 3 Step 3 相同。Expected: PASS。

- [ ] **Step 4: Commit**

```powershell
git add server/features/rooms.js server/index.js server/features.test.js scripts/split/bindings.json
git commit -m "把地图、大厅、连接和开局拆到房间模块"
```

---

### Task 16: 后台

**Files:**
- Create: `server/features/admin.js`
- Modify: `server/index.js`
- Test: `server/features.test.js`

**Interfaces:**
- Consumes: `api.cfg`、`api.maps`、`api.buildingTemplate`、`api.shopTemplate`、`api.npcCatalog`、`api.approveRechargeOrder`、管理员函数 `verifyAdminLogin`、`createAdminSession`。
- Produces: `handleAdminApi`。`httpClaims` 为一项 `{ method: '*', pathname: '/api/admin', prefix: true }`。`handleHttp` 在路径以 `/api/admin` 开头时调用 `handleAdminApi` 并返回 `true`。`wsHandlers` 为 `{}`。

- [ ] **Step 1: 扩展测试**

```javascript
test('admin claims only the /api/admin prefix', async () => {
  const admin = await import('./features/admin.js');
  assert.deepEqual(admin.httpClaims, [{ method: '*', pathname: '/api/admin', prefix: true }]);
  assert.deepEqual(admin.wsHandlers, {});
});
```

Run: `node --test server/features.test.js`

Expected: FAIL，找不到后台模块。

- [ ] **Step 2: 剪切**

剪切 `adminAnalytics`、`adminState`、`findMap`、`npcAdminPayload`、`broadcastNpcRules`、`adminTokenFrom`、`ADMIN_LOGIN_MAX_FAILS`、`ADMIN_LOGIN_LOCK_MS`、`adminLoginFails`、`adminLoginBlock`、`noteAdminLoginFail`、`handleAdminApi`、`applyAdminConfig`。充值订单的批准和拒绝已经在商店模块，后台里的调用保持为 `api.approveRechargeOrder` 与 `api.rejectRechargeOrder`。

`index.js` 删除 `pathname.startsWith('/api/admin')` 分支，在房间 HTTP 之后、健康检查之前调用 `adminHandle`。

运行两个脚本和引号检查。

- [ ] **Step 3: 运行测试**

命令与 Task 3 Step 3 相同。Expected: PASS。

- [ ] **Step 4: Commit**

```powershell
git add server/features/admin.js server/index.js server/features.test.js
git commit -m "把管理后台路由整棵拆到后台模块"
```

---

### Task 17: 入口收口并核对全部登记

**Files:**
- Modify: `server/index.js`
- Modify: `server/features.test.js`
- Delete: `scripts/split/rewire.mjs`
- Delete: `scripts/split/bind-api.mjs`

**Interfaces:**
- Consumes: 十四个功能文件的 `wsHandlers`、`httpClaims`、`handleHttp`，以及 `mergeWsHandlers`、`mergeHttpClaims`、`dispatchMessage`。
- Produces: `server/index.js` export `wsHandlers`、`httpClaims`、`mergeWsHandlers`。`start()` 只在主模块调用。`/api/health` 与 `serveStatic` 留在 `index.js`。

- [ ] **Step 1: 写完整登记测试**

把 `server/features.test.js` 增加最终断言。预期消息名就是规格「消息归属」的全集：

```javascript
const MESSAGE_NAMES = [
  'name', 'color', 'ready', 'start-room', 'kick-player', 'leave-round', 'stop', 'round-return', 'ping',
  'build', 'cancel-build', 'demolish-building',
  'scheme-block', 'scheme-intel', 'scheme-steal', 'scheme-incite', 'scheme-fire', 'scheme-claim',
  'hegemony-choice', 'enfeoff', 'vassal-request', 'vassal-response', 'vassal-choice', 'vassal-notice-close',
  'vassal-refresh', 'vassal-tax', 'vassal-cabinet', 'vassal-cabinet-clear', 'vassal-gift-city', 'vassal-deprive',
  'vassal-rebel', 'raise-rebel-price', 'vassal-mobilize', 'vassal-order-reply',
  'attack', 'march-to', 'recall-march', 'station-march', 'retarget-march', 'retarget-cell', 'reinforce-march', 'chase',
  'transport-resource', 'transport-task-create', 'transport-task-pause', 'transport-task-resume', 'transport-task-cancel',
  'abandon-city', 'city-defense-upgrade', 'city-defense-repair', 'move-capital', 'recruit-troops', 'cancel-recruit',
  'trade-create', 'trade-captives', 'trade-accept', 'trade-reject', 'trade-ignore', 'trade-counter',
  'chat', 'pm', 'group-create', 'group-invite', 'group-join', 'group-leave', 'group-dissolve', 'gchat',
  'recharge', 'buy',
  'gender-set', 'kinship-propose', 'kinship-reject', 'kinship-accept',
  'npc-draw', 'npc-abandon', 'npc-acquire', 'npc-marry', 'npc-divorce', 'npc-breed',
  'npc-captive-execute', 'npc-captive-notify', 'npc-captive-marry', 'npc-captive-station', 'npc-captive-recall',
  'npc-captive-breed', 'npc-station', 'npc-city-dismiss', 'npc-recall', 'npc-ransom-offer',
  'npc-captive-notice-close', 'npc-ransom-reply', 'npc-release', 'npc-child-abandon', 'npc-child-raise',
];

test('index registers every current message and http path once', async () => {
  const index = await import('./index.js');
  assert.deepEqual(Object.keys(index.wsHandlers).sort(), [...MESSAGE_NAMES].sort());
  const paths = index.httpClaims.map((item) => item.pathname);
  for (const path of ['/api/login', '/api/register', '/api/account', '/api/rooms', '/api/player-room-options', '/api/player-rooms', '/api/leave-round', '/api/reconnect', '/api/health', '/api/admin']) {
    assert.equal(paths.includes(path), true, path);
  }
  assert.throws(
    () => index.mergeWsHandlers([{ ping() {} }, { ping() {} }]),
    /duplicate ws handler: ping/,
  );
});
```

Run: `node --test server/features.test.js`

Expected: FAIL，`index.js` 还没有导出合并后的 `wsHandlers`，或者键集合不一致。

- [ ] **Step 2: 收口 index.js**

`index.js` 依次 import 十四个功能模块。导出：

```javascript
import { mergeHttpClaims, mergeWsHandlers, dispatchMessage } from './registry.js';

export const wsHandlers = mergeWsHandlers([
  accounts.wsHandlers, chat.wsHandlers, shop.wsHandlers, trade.wsHandlers, schemes.wsHandlers,
  buildings.wsHandlers, transport.wsHandlers, people.wsHandlers, resources.wsHandlers, cities.wsHandlers,
  marches.wsHandlers, factions.wsHandlers, roomsFeature.wsHandlers, admin.wsHandlers,
]);

export const httpClaims = mergeHttpClaims([
  accounts.httpClaims,
  roomsFeature.httpClaims,
  admin.httpClaims,
  [{ method: 'GET', pathname: '/api/health' }],
]);

export { mergeWsHandlers };
```

`createServer` 的顺序固定为：`accounts.handleHttp`、`rooms.handleHttp`、`admin.handleHttp`、`/api/health`、`serveStatic`。删除已经迁走的 `if` 和整个旧 `switch`。消息回调在通过大小、频率和 JSON 检查后调用：

```javascript
inRoom(room, () => dispatchMessage(wsHandlers, client, msg, {
  state,
  send,
  operationBlocked: api.operationBlocked,
}));
```

未知消息的 toast 由 `dispatchMessage` 发出，文案是 `未知消息类型：${msg.t}`。

确认 `index.js` 里不再有顶层 `function`，除了 `parseArgs`、`serveStatic`、`boot`、`healthPayload`、`start`。健康检查的原 JSON 字段放进 `healthPayload`，字段集合保持：`ok`、`phase`、`round`、`day`、`dayStartedAt`、`daySeconds`、`capacity`、`config`、`accounts`、`players`、`rooms`、`uptime`。无房间时仍是 `{ ok: true, rooms: 0, players: [] }`。

`boot()` 只调用 `api.writeSchemeProfile()`。`start()` 包含原来的 `listen` 回调：`api.startShopScheduleTimer()`、按房间 `api.restoreRoundSnapshotFromDisk()`、原来的启动日志。

删除 `/* BEGIN API */` 标记。`index.js` 不再登记功能函数。

```powershell
rg "^function |^async function " server/index.js
rg "from '\\./features/" server/features
```

Expected: 第一条例出的函数只有 `parseArgs`、`serveStatic`、`boot`、`healthPayload`、`start`。第二条无匹配。

- [ ] **Step 3: 删除脚本并跑全部测试**

删除 `scripts/split/rewire.mjs` 和 `scripts/split/bind-api.mjs`。

Run:

```powershell
node --check server/index.js
node --check server/runtime.js
node --check server/registry.js
node -e "import './server/index.js'"
node --test server/features.test.js server/hegemony.test.js server/attackTarget.test.js server/npc.test.js server/vassalCapture.test.js server/seizeGarrison.test.js server/battleArrival.test.js server/production.test.js
```

Expected: `node --check` 与 import 的退出码都是 0，import 不打印 `服务端已启动`。测试全部 PASS。

再启动一次主模块，确认监听仍可用。若 3000 端口已被占用，改用 `node server/index.js --port 3010`，看到 `服务端已启动` 后停掉这个进程。

- [ ] **Step 4: Commit**

```powershell
git add server/index.js server/features.test.js server/features server/runtime.js server/registry.js
git add -A scripts/split
git commit -m "入口只负责启动和分发，十四个功能模块完成登记"
```

最后一条 `git add -A scripts/split` 用来把脚本删除纳入同一次提交。
