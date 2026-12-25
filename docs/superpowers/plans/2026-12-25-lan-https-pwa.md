# 局域网用 HTTPS 安装 PWA Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 本地服务继续用 HTTP `3000` 提供普通访问，同时用 HTTPS `3443` 让局域网手机在安全上下文里安装 MiniSLG PWA。

**Architecture:** 证书和局域网地址判断放在 `server/lanHttps.js`。`server/index.js` 把现有请求处理抽成共用函数，HTTP 与 HTTPS 各挂一个 WebSocket。证书写到 `DATA_DIR/lan-https/`，不进仓库。页面和 PWA 文件不改布局。

**Tech Stack:** Node `http`/`https`、现有 `ws`、Git 自带或 PATH 里的 `openssl`、`node:test`。

## Global Constraints

- 规格是 `docs/superpowers/specs/2026-12-25-lan-https-pwa-design.md`。
- HTTP 端口保持 `3000`。HTTPS 端口固定 `3443`。不把两种协议做到同一个端口。
- HTTP `3000` 不强制跳到 HTTPS。
- 证书写上 `localhost`、`127.0.0.1` 和当前局域网 IPv4。IP 变了就重新生成。
- 证书放在本机数据目录，不进仓库。
- 证书生成失败或 `3443` 被占用时，HTTP `3000` 仍照常启动。
- 不改测试服务器和正式环境。不在页面上加入安装按钮。不要求手机安装本地根证书。
- 不改电脑页布局，也不改手机横屏和 `1920 × 1080` 适配。
- 测试在 PowerShell 里一条一条跑，不把多个文件交给同一次 `node --test`。
- 不提交，除非用户明确要求。
- 不更新测试服务器，除非用户明确要求。

## File Structure

- Create: `server/lanHttps.js` — 收集局域网 IPv4、判断证书是否要重做、调用 openssl 生成证书。
- Create: `server/lanHttps.test.js` — 地址名单、证书复用和 IP 变化后重做。
- Modify: `server/index.js` — 共用请求处理、HTTPS `3443`、第二个 WebSocket、启动日志。
- Modify: `server/features/funloom.js` — HTTPS 直连时回跳地址用 `https`。
- Modify: `.gitignore` — 忽略 `lan-https` 证书目录。

---

### Task 1: 自签证书

**Files:**
- Create: `server/lanHttps.js`
- Create: `server/lanHttps.test.js`
- Modify: `.gitignore`

**Interfaces:**
- Consumes: `DATA_DIR`、本机网卡 IPv4、`openssl`
- Produces:
  - `HTTPS_PORT = 3443`
  - `lanHttpsDir(dataDir) -> string`
  - `collectLanHosts(interfaces) -> string[]`，含 `localhost`、`127.0.0.1` 和局域网 IPv4，去重后排序
  - `certNeedsRefresh(savedHosts, currentHosts) -> boolean`
  - `findOpenSsl() -> string`
  - `ensureLanHttpsCert({ dataDir, hosts, opensslPath }) -> { keyPath, certPath, hosts, created }`

- [ ] **Step 1: Write the failing test**

创建 `server/lanHttps.test.js`：

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  HTTPS_PORT,
  certNeedsRefresh,
  collectLanHosts,
  ensureLanHttpsCert,
  findOpenSsl,
  lanHttpsDir,
} from './lanHttps.js';

test('HTTPS 端口固定 3443', () => {
  assert.equal(HTTPS_PORT, 3443);
});

test('证书地址包含本机和局域网 IPv4', () => {
  const hosts = collectLanHosts({
    WLAN: [{ family: 'IPv4', internal: false, address: '192.168.10.155' }],
    Loopback: [{ family: 'IPv4', internal: true, address: '127.0.0.1' }],
  });
  assert.deepEqual(hosts, ['127.0.0.1', '192.168.10.155', 'localhost']);
});

test('局域网 IP 变化后要重做证书', () => {
  assert.equal(certNeedsRefresh(['127.0.0.1', 'localhost'], ['127.0.0.1', 'localhost']), false);
  assert.equal(
    certNeedsRefresh(['127.0.0.1', '192.168.10.155', 'localhost'], ['127.0.0.1', '192.168.10.20', 'localhost']),
    true,
  );
});

test('没有证书时生成，地址不变时复用', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lan-https-'));
  const opensslPath = findOpenSsl();
  const hosts = ['127.0.0.1', '192.168.10.155', 'localhost'];
  const first = ensureLanHttpsCert({ dataDir, hosts, opensslPath });
  assert.equal(first.created, true);
  assert.equal(fs.existsSync(first.keyPath), true);
  assert.equal(fs.existsSync(first.certPath), true);
  assert.equal(lanHttpsDir(dataDir), path.join(dataDir, 'lan-https'));
  const second = ensureLanHttpsCert({ dataDir, hosts, opensslPath });
  assert.equal(second.created, false);
  const third = ensureLanHttpsCert({
    dataDir,
    hosts: ['127.0.0.1', '192.168.10.20', 'localhost'],
    opensslPath,
  });
  assert.equal(third.created, true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/lanHttps.test.js`

Expected: FAIL，找不到 `server/lanHttps.js`。

- [ ] **Step 3: Write cert helper and ignore rule**

创建 `server/lanHttps.js`：

```javascript
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const HTTPS_PORT = 3443;

export function lanHttpsDir(dataDir) {
  return path.join(dataDir, 'lan-https');
}

export function collectLanHosts(interfaces) {
  const hosts = new Set(['localhost', '127.0.0.1']);
  for (const list of Object.values(interfaces || {})) {
    for (const item of list || []) {
      if (item && item.family === 'IPv4' && !item.internal && item.address) hosts.add(item.address);
    }
  }
  return [...hosts].sort();
}

export function certNeedsRefresh(savedHosts, currentHosts) {
  return JSON.stringify([...(savedHosts || [])].sort()) !== JSON.stringify([...(currentHosts || [])].sort());
}

export function findOpenSsl() {
  const candidates = [
    'openssl',
    'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
  ];
  for (const candidate of candidates) {
    const result = spawnSync(candidate, ['version'], { encoding: 'utf8' });
    if (result.status === 0) return candidate;
  }
  throw new Error('找不到 openssl，无法生成局域网 HTTPS 证书');
}

function sanList(hosts) {
  return hosts.map((host) => (host === 'localhost' ? 'DNS:localhost' : `IP:${host}`)).join(',');
}

export function ensureLanHttpsCert({ dataDir, hosts, opensslPath }) {
  const dir = lanHttpsDir(dataDir);
  const keyPath = path.join(dir, 'key.pem');
  const certPath = path.join(dir, 'cert.pem');
  const metaPath = path.join(dir, 'hosts.json');
  fs.mkdirSync(dir, { recursive: true });
  let saved = [];
  try {
    saved = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  } catch {
    saved = [];
  }
  const ready = fs.existsSync(keyPath) && fs.existsSync(certPath) && !certNeedsRefresh(saved, hosts);
  if (ready) return { keyPath, certPath, hosts, created: false };

  const result = spawnSync(opensslPath, [
    'req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-days', '825', '-nodes',
    '-keyout', keyPath,
    '-out', certPath,
    '-subj', '/CN=MiniSLG LAN',
    '-addext', `subjectAltName=${sanList(hosts)}`,
  ], { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error((result.stderr || result.stdout || 'openssl 生成证书失败').trim());
  }
  fs.writeFileSync(metaPath, JSON.stringify(hosts));
  return { keyPath, certPath, hosts, created: true };
}
```

`.gitignore` 末尾追加：

```
# 局域网 HTTPS 自签证书只留在本机，不入库
**/lan-https/
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/lanHttps.test.js`

Expected: PASS

---

### Task 2: HTTP 与 HTTPS 双入口

**Files:**
- Modify: `server/index.js`
- Modify: `server/features/funloom.js:71-76`
- Test: `server/lanHttps.test.js`

**Interfaces:**
- Consumes: `ensureLanHttpsCert`、`collectLanHosts`、`findOpenSsl`、`HTTPS_PORT`、`DATA_DIR`
- Produces:
  - HTTP `server` 继续听 `PORT`
  - HTTPS server 听 `3443`
  - 两个入口共用请求处理和 `/ws`

- [ ] **Step 1: Write the failing test**

在 `server/lanHttps.test.js` 追加：

```javascript
test('服务端同时启动 HTTP 和 HTTPS，并在失败时保住 HTTP', () => {
  const source = fs.readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(source, /from 'node:https'/);
  assert.match(source, /ensureLanHttpsCert/);
  assert.match(source, /HTTPS_PORT/);
  assert.match(source, /https:\/\/localhost:\$\{HTTPS_PORT\}/);
  assert.match(source, /HTTPS 没开起来/);
  assert.match(source, /3443/);
});

test('Funloom 在 HTTPS 直连时回跳 https', () => {
  const source = fs.readFileSync(new URL('./features/funloom.js', import.meta.url), 'utf8');
  assert.match(source, /encrypted/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/lanHttps.test.js`

Expected: FAIL，`index.js` 还没有 HTTPS 启动。

- [ ] **Step 3: Share request handling and start HTTPS**

`server/index.js` 顶部增加：

```javascript
import https from 'node:https';
import { collectLanHosts, ensureLanHttpsCert, findOpenSsl, HTTPS_PORT } from './lanHttps.js';
```

把现在的 `http.createServer` 回调抽成函数，HTTP 与 HTTPS 都用它：

```javascript
function handleRequest(req, res) {
  const url = new URL(req.url, 'http://localhost');

  if (funloom.handleHttp(req, res, url)) return;
  if (accounts.handleHttp(req, res, url)) return;
  if (replay.handleHttp(req, res, url)) return;
  if (roomsFeature.handleHttp(req, res, url)) return;
  if (leaderboard.handleHttp(req, res, url)) return;
  if (rank.handleHttp(req, res, url)) return;
  if (matchmaking.handleHttp(req, res, url)) return;
  if (generals.handleHttp(req, res, url)) return;
  if (lords.handleHttp(req, res, url)) return;
  if (drawRates.handleHttp(req, res, url)) return;
  if (bots.handleHttp(req, res, url)) return;
  if (achievements.handleHttp(req, res, url)) return;
  if (cityIcons.handleHttp(req, res, url)) return;
  if (troopIcons.handleHttp(req, res, url)) return;
  if (avatarFrames.handleHttp(req, res, url)) return;
  if (shop.handleHttp(req, res, url)) return;
  if (tutorial.handleHttp(req, res, url)) return;
  if (workshop.handleHttp(req, res, url)) return;
  if (versionFeature.handleHttp(req, res, url)) return;
  if (admin.handleHttp(req, res, url)) return;

  if (url.pathname === '/api/health') {
    const payload = healthPayload();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(payload));
    return;
  }

  serveStatic(req, res);
}

function attachWs(target) {
  const wss = new WebSocketServer({ server: target, path: '/ws' });
  wss.on('connection', (ws, req) => api.handleConnection(ws, req));
  return wss;
}

const server = http.createServer(handleRequest);
attachWs(server);
```

删掉原来单独创建的 `const wss = new WebSocketServer({ server, path: '/ws' });` 及其 `connection` 监听，避免重复挂两次。

`start()` 里在 HTTP 日志之后启动 HTTPS。HTTP 的 `listen` 回调保持先恢复房间，再打印 HTTP 地址，然后调用 `startHttps(lan)`：

```javascript
function startHttps(lan) {
  try {
    const hosts = collectLanHosts(os.networkInterfaces());
    const cert = ensureLanHttpsCert({
      dataDir: DATA_DIR,
      hosts,
      opensslPath: findOpenSsl(),
    });
    const httpsServer = https.createServer({
      key: fs.readFileSync(cert.keyPath),
      cert: fs.readFileSync(cert.certPath),
    }, handleRequest);
    attachWs(httpsServer);
    httpsServer.on('error', (err) => {
      console.log(`  HTTPS 没开起来: ${err && err.message ? err.message : err}`);
    });
    httpsServer.listen(HTTPS_PORT, HOST, () => {
      console.log(`  本机 HTTPS:  https://localhost:${HTTPS_PORT}`);
      for (const ip of lan) console.log(`  局域网 HTTPS: https://${ip}:${HTTPS_PORT}`);
      console.log(`  WebSocket:  wss://<同一地址>:${HTTPS_PORT}/ws`);
    });
  } catch (err) {
    console.log(`  HTTPS 没开起来: ${err && err.message ? err.message : err}`);
  }
}
```

`start()` 的 HTTP 日志段改成：

```javascript
  console.log('');
  console.log('  局域网 Web 游戏 · 服务端已启动');
  console.log(`  本机访问:   http://localhost:${PORT}`);
  for (const ip of lan) console.log(`  局域网访问: http://${ip}:${PORT}`);
  console.log(`  WebSocket:  ws://<同一地址>:${PORT}/ws`);
  console.log(`  管理后台:   http://localhost:${PORT}/admin  （局域网同地址 /admin）`);
  startHttps(lan);
```

`server/features/funloom.js` 的 `redirectFromRequest` 改成：

```javascript
function redirectFromRequest(req) {
  const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const proto = forwarded === 'https' || forwarded === 'http'
    ? forwarded
    : (req.socket && req.socket.encrypted ? 'https' : 'http');
  const host = String(req.headers.host || 'localhost');
  return `${proto}://${host}/login`;
}
```

不要改静态页布局，也不要让 HTTP 跳到 HTTPS。

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test server/lanHttps.test.js`

Expected: PASS

Run: `node --test client/js/pwaUi.test.js`

Expected: PASS

---

### Task 3: 重启本地服务并验收

**Files:**
- Test: `server/lanHttps.test.js`
- Test: `client/js/pwaUi.test.js`
- Test: `client/js/pwaCache.test.js`
- Test: `client/js/mobilePagesUi.test.js`

**Interfaces:**
- Consumes: Task 1–2 的证书和双端口
- Produces: 验收记录

- [ ] **Step 1: Run automated tests one file at a time**

```powershell
node --test server/lanHttps.test.js
node --test client/js/pwaUi.test.js
node --test client/js/pwaCache.test.js
node --test client/js/mobilePagesUi.test.js
```

Expected: 全部 PASS

- [ ] **Step 2: Restart the local service**

本地服务由 `server/run-server.ps1` 守护。只结束当前这台电脑上的 `node server/index.js`，等它自动拉起。不要动测试服务器。

重启后日志应同时出现：

- `http://localhost:3000`
- `http://192.168.10.155:3000`
- `https://localhost:3443`
- `https://192.168.10.155:3443`

确认 `server/data/lan-https/cert.pem` 和 `key.pem` 已生成，且 `git status` 不把它们列成待提交文件。

- [ ] **Step 3: Check HTTP and HTTPS in the browser**

1. 打开 `http://192.168.10.155:3000/login?client=pc`，确认仍能看到电脑登录页。
2. 打开 `https://192.168.10.155:3443/login?client=pc`。若证书不受信任，点继续访问。确认登录页能打开。
3. 在 HTTPS 页用开发者工具确认 `window.isSecureContext === true`，并且 Service Worker 能登记。
4. 打开 `https://192.168.10.155:3443/m/login?client=mobile`，确认手机清单仍是 `/m/manifest.webmanifest`。
5. HTTPS 下登录并进入游戏大厅。确认页面协议是 `https:`，连接地址会走 `wss:`。
6. 再打开一次 HTTP `3000` 大厅，确认普通访问还在。

- [ ] **Step 4: Record leftover limits**

记下：手机第一次打开 HTTPS 仍要先接受自签证书；Chrome 安装入口由浏览器提供。未经用户要求，不更新测试服务器，也不提交。
