# 局域网 HTTPS 改用受信任根证书 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 本地服务的 HTTPS `3443` 改用局域网根证书签发的服务器证书，并让这台 Windows 电脑信任该根证书，使 Chrome 能把 MiniSLG 当作可安装 PWA。

**Architecture:** 根证书和服务器证书都由 `server/lanHttps.js` 用现有 openssl 生成，文件仍放在 `DATA_DIR/lan-https/`。启动时如果没有根证书就先做根证书；服务器证书缺失、地址变化、或仍是旧自签证书时，用同一张根证书重签。`server/index.js` 继续只负责启动 HTTPS，并在本机安装根证书。HTTP `3000` 不改。

**Tech Stack:** Node `https`、Git 自带或 PATH 里的 `openssl`、Windows `certutil`、`node:test`。

## Global Constraints

- 规格是 `docs/superpowers/specs/2026-12-29-lan-https-trusted-ca-design.md`。
- HTTP 端口保持 `3000`。HTTPS 端口固定 `3443`。不把两种协议做到同一个端口。
- HTTP `3000` 不强制跳到 HTTPS。
- 证书目录是 `server/data/lan-https/`，不进仓库。文件包括 `ca-key.pem`、`ca-cert.pem`、`key.pem`、`cert.pem`、`hosts.json`。
- 服务器证书写上 `localhost`、`127.0.0.1` 和当前局域网 IPv4。用途是服务器身份验证，`CA:FALSE`。
- 根证书只生成一次。局域网 IP 变化时保留根证书和根私钥，只重签服务器证书。
- 旧的自签 `cert.pem` 不再继续使用。启动时如果当前服务器证书不是这张根证书签发的，就重签。
- 根私钥不进 git，也不通过网页提供下载。不替手机自动安装根证书。
- 证书生成失败或 `3443` 被占用时，HTTP `3000` 仍照常启动。
- 这台电脑安装根证书如果因为权限失败，证书文件仍保留，并说明需要手动安装。
- 不改测试服务器和正式环境。不在页面上加入安装按钮。不改电脑页布局，也不改手机横屏和 `1920 × 1080` 适配。
- 测试在 PowerShell 里一条一条跑，不把多个文件交给同一次 `node --test`。
- 不提交，除非用户明确要求。
- 不更新测试服务器，除非用户明确要求。
- 重启只动这台电脑上的本地服务。

## File Structure

- Modify: `server/lanHttps.js` — 生成根证书、用根证书签发服务器证书、判断是否要重签、在 Windows 上安装根证书。
- Modify: `server/lanHttps.test.js` — 根证书签发、复用、IP 变化只重签服务器证书、旧自签证书会被替换。
- Modify: `server/index.js` — HTTPS 启动后安装本机根证书，并在日志里写出根证书路径。

---

### Task 1: 用根证书签发服务器证书

**Files:**
- Modify: `server/lanHttps.js`
- Modify: `server/lanHttps.test.js`

**Interfaces:**
- Consumes: `DATA_DIR`、本机网卡 IPv4、`openssl`
- Produces:
  - `HTTPS_PORT = 3443`
  - `lanHttpsDir(dataDir) -> string`
  - `collectLanHosts(interfaces) -> string[]`
  - `certNeedsRefresh(savedHosts, currentHosts) -> boolean`
  - `findOpenSsl() -> string`
  - `ensureLanHttpsCert({ dataDir, hosts, opensslPath }) -> { keyPath, certPath, caCertPath, caKeyPath, hosts, created }`
  - `certSignedByCa({ certPath, caCertPath, opensslPath }) -> boolean`

- [ ] **Step 1: Write the failing tests**

把 `server/lanHttps.test.js` 里「没有证书时生成，地址不变时复用」整段换成下面这些测试，并补上新的 import。文件开头改成：

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  HTTPS_PORT,
  certNeedsRefresh,
  certSignedByCa,
  collectLanHosts,
  ensureLanHttpsCert,
  findOpenSsl,
  lanHttpsDir,
} from './lanHttps.js';
```

保留现有的端口、地址名单、IP 变化判断、服务端双端口、Funloom 测试。把「没有证书时生成，地址不变时复用」替换为：

```javascript
function readCertText(opensslPath, certPath) {
  const result = spawnSync(opensslPath, ['x509', '-in', certPath, '-noout', '-issuer', '-subject', '-ext', 'basicConstraints,subjectAltName'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return `${result.stdout}\n${result.stderr}`;
}

test('没有证书时生成根证书，并由它签发服务器证书', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lan-https-'));
  const opensslPath = findOpenSsl();
  const hosts = ['127.0.0.1', '192.168.10.155', 'localhost'];
  const first = ensureLanHttpsCert({ dataDir, hosts, opensslPath });
  assert.equal(first.created, true);
  assert.equal(fs.existsSync(first.keyPath), true);
  assert.equal(fs.existsSync(first.certPath), true);
  assert.equal(fs.existsSync(first.caCertPath), true);
  assert.equal(fs.existsSync(first.caKeyPath), true);
  assert.equal(lanHttpsDir(dataDir), path.join(dataDir, 'lan-https'));
  assert.equal(certSignedByCa({ certPath: first.certPath, caCertPath: first.caCertPath, opensslPath }), true);
  const caText = readCertText(opensslPath, first.caCertPath);
  const leafText = readCertText(opensslPath, first.certPath);
  assert.match(caText, /CA:TRUE/);
  assert.match(leafText, /CA:FALSE/);
  assert.match(leafText, /IP Address:192\.168\.10\.155/);
  assert.match(leafText, /DNS:localhost/);
  assert.notEqual(
    spawnSync(opensslPath, ['x509', '-in', first.certPath, '-noout', '-issuer'], { encoding: 'utf8' }).stdout.trim(),
    spawnSync(opensslPath, ['x509', '-in', first.certPath, '-noout', '-subject'], { encoding: 'utf8' }).stdout.trim(),
  );
});

test('地址名单不变时复用现有服务器证书', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lan-https-'));
  const opensslPath = findOpenSsl();
  const hosts = ['127.0.0.1', '192.168.10.155', 'localhost'];
  const first = ensureLanHttpsCert({ dataDir, hosts, opensslPath });
  const firstCert = fs.readFileSync(first.certPath, 'utf8');
  const firstCa = fs.readFileSync(first.caCertPath, 'utf8');
  const second = ensureLanHttpsCert({ dataDir, hosts, opensslPath });
  assert.equal(second.created, false);
  assert.equal(fs.readFileSync(second.certPath, 'utf8'), firstCert);
  assert.equal(fs.readFileSync(second.caCertPath, 'utf8'), firstCa);
});

test('局域网 IP 变化后保留根证书，只重签服务器证书', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lan-https-'));
  const opensslPath = findOpenSsl();
  const first = ensureLanHttpsCert({
    dataDir,
    hosts: ['127.0.0.1', '192.168.10.155', 'localhost'],
    opensslPath,
  });
  const firstCa = fs.readFileSync(first.caCertPath, 'utf8');
  const firstCaKey = fs.readFileSync(first.caKeyPath, 'utf8');
  const third = ensureLanHttpsCert({
    dataDir,
    hosts: ['127.0.0.1', '192.168.10.20', 'localhost'],
    opensslPath,
  });
  assert.equal(third.created, true);
  assert.equal(fs.readFileSync(third.caCertPath, 'utf8'), firstCa);
  assert.equal(fs.readFileSync(third.caKeyPath, 'utf8'), firstCaKey);
  assert.equal(certSignedByCa({ certPath: third.certPath, caCertPath: third.caCertPath, opensslPath }), true);
  const leafText = readCertText(opensslPath, third.certPath);
  assert.match(leafText, /IP Address:192\.168\.10\.20/);
  assert.doesNotMatch(leafText, /IP Address:192\.168\.10\.155/);
});

test('旧的自签服务器证书会被根证书重新签发', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lan-https-'));
  const opensslPath = findOpenSsl();
  const dir = lanHttpsDir(dataDir);
  fs.mkdirSync(dir, { recursive: true });
  const keyPath = path.join(dir, 'key.pem');
  const certPath = path.join(dir, 'cert.pem');
  const selfSigned = spawnSync(opensslPath, [
    'req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-days', '825', '-nodes',
    '-keyout', keyPath,
    '-out', certPath,
    '-subj', '/CN=MiniSLG LAN',
    '-addext', 'subjectAltName=IP:127.0.0.1,IP:192.168.10.155,DNS:localhost',
  ], { encoding: 'utf8' });
  assert.equal(selfSigned.status, 0, selfSigned.stderr || selfSigned.stdout);
  fs.writeFileSync(path.join(dir, 'hosts.json'), JSON.stringify(['127.0.0.1', '192.168.10.155', 'localhost']));
  const renewed = ensureLanHttpsCert({
    dataDir,
    hosts: ['127.0.0.1', '192.168.10.155', 'localhost'],
    opensslPath,
  });
  assert.equal(renewed.created, true);
  assert.equal(fs.existsSync(renewed.caCertPath), true);
  assert.equal(certSignedByCa({ certPath: renewed.certPath, caCertPath: renewed.caCertPath, opensslPath }), true);
  assert.match(readCertText(opensslPath, renewed.certPath), /CA:FALSE/);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run:

```powershell
node --test server/lanHttps.test.js
```

Expected: FAIL。现有实现没有 `certSignedByCa`，也没有 `caCertPath`，服务器证书仍是自签。

- [ ] **Step 3: Write the implementation**

把 `server/lanHttps.js` 换成：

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

function runOpenSsl(opensslPath, args) {
  const result = spawnSync(opensslPath, args, { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error((result.stderr || result.stdout || 'openssl 生成证书失败').trim());
  }
  return result;
}

export function certSignedByCa({ certPath, caCertPath, opensslPath }) {
  if (!fs.existsSync(certPath) || !fs.existsSync(caCertPath)) return false;
  const result = spawnSync(opensslPath, ['verify', '-CAfile', caCertPath, certPath], { encoding: 'utf8' });
  return result.status === 0;
}

function ensureCa({ dir, opensslPath }) {
  const caKeyPath = path.join(dir, 'ca-key.pem');
  const caCertPath = path.join(dir, 'ca-cert.pem');
  if (fs.existsSync(caKeyPath) && fs.existsSync(caCertPath)) {
    return { caKeyPath, caCertPath, created: false };
  }
  runOpenSsl(opensslPath, [
    'req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-days', '3650', '-nodes',
    '-keyout', caKeyPath,
    '-out', caCertPath,
    '-subj', '/CN=MiniSLG LAN CA',
    '-addext', 'basicConstraints=critical,CA:TRUE',
    '-addext', 'keyUsage=critical,keyCertSign,cRLSign',
  ]);
  return { caKeyPath, caCertPath, created: true };
}

function issueServerCert({ dir, hosts, opensslPath, caKeyPath, caCertPath }) {
  const keyPath = path.join(dir, 'key.pem');
  const certPath = path.join(dir, 'cert.pem');
  const csrPath = path.join(dir, 'server.csr');
  const extPath = path.join(dir, 'server.ext');
  runOpenSsl(opensslPath, [
    'req', '-newkey', 'rsa:2048', '-sha256', '-nodes',
    '-keyout', keyPath,
    '-out', csrPath,
    '-subj', '/CN=MiniSLG LAN',
  ]);
  fs.writeFileSync(extPath, [
    'basicConstraints=critical,CA:FALSE',
    'keyUsage=critical,digitalSignature,keyEncipherment',
    'extendedKeyUsage=serverAuth',
    `subjectAltName=${sanList(hosts)}`,
    '',
  ].join('\n'));
  runOpenSsl(opensslPath, [
    'x509', '-req', '-in', csrPath,
    '-CA', caCertPath,
    '-CAkey', caKeyPath,
    '-CAcreateserial',
    '-out', certPath,
    '-days', '825',
    '-sha256',
    '-extfile', extPath,
  ]);
  fs.rmSync(csrPath, { force: true });
  fs.rmSync(extPath, { force: true });
  return { keyPath, certPath };
}

export function ensureLanHttpsCert({ dataDir, hosts, opensslPath }) {
  const dir = lanHttpsDir(dataDir);
  const keyPath = path.join(dir, 'key.pem');
  const certPath = path.join(dir, 'cert.pem');
  const metaPath = path.join(dir, 'hosts.json');
  fs.mkdirSync(dir, { recursive: true });
  const ca = ensureCa({ dir, opensslPath });
  let saved = [];
  try {
    saved = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  } catch {
    saved = [];
  }
  const ready = fs.existsSync(keyPath)
    && fs.existsSync(certPath)
    && !certNeedsRefresh(saved, hosts)
    && certSignedByCa({ certPath, caCertPath: ca.caCertPath, opensslPath });
  if (ready) {
    return {
      keyPath,
      certPath,
      caCertPath: ca.caCertPath,
      caKeyPath: ca.caKeyPath,
      hosts,
      created: false,
    };
  }
  const issued = issueServerCert({
    dir,
    hosts,
    opensslPath,
    caKeyPath: ca.caKeyPath,
    caCertPath: ca.caCertPath,
  });
  fs.writeFileSync(metaPath, JSON.stringify(hosts));
  return {
    keyPath: issued.keyPath,
    certPath: issued.certPath,
    caCertPath: ca.caCertPath,
    caKeyPath: ca.caKeyPath,
    hosts,
    created: true,
  };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run:

```powershell
node --test server/lanHttps.test.js
```

Expected: PASS

- [ ] **Step 5: Commit**

不提交，除非用户明确要求。

---

### Task 2: 启动时安装本机根证书

**Files:**
- Modify: `server/lanHttps.js`
- Modify: `server/lanHttps.test.js`
- Modify: `server/index.js:2742-2766`

**Interfaces:**
- Consumes: Task 1 的 `ensureLanHttpsCert()`，返回值里有 `caCertPath`
- Produces:
  - `installLanCaCert({ caCertPath, platform, spawnSyncFn }) -> { installed: boolean, message: string }`

- [ ] **Step 1: Write the failing tests**

在 `server/lanHttps.test.js` 追加 import：

```javascript
  installLanCaCert,
```

并追加测试：

```javascript
test('Windows 上用当前用户存储安装根证书', () => {
  const calls = [];
  const result = installLanCaCert({
    caCertPath: 'D:\\tmp\\ca-cert.pem',
    platform: 'win32',
    spawnSyncFn: (cmd, args) => {
      calls.push({ cmd, args });
      return { status: 0, stdout: 'ok', stderr: '' };
    },
  });
  assert.equal(result.installed, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, 'certutil');
  assert.deepEqual(calls[0].args, ['-user', '-addstore', 'Root', 'D:\\tmp\\ca-cert.pem']);
});

test('安装根证书失败时保留说明，不抛错', () => {
  const result = installLanCaCert({
    caCertPath: 'D:\\tmp\\ca-cert.pem',
    platform: 'win32',
    spawnSyncFn: () => ({ status: 1, stdout: '', stderr: 'Access denied' }),
  });
  assert.equal(result.installed, false);
  assert.match(result.message, /手动安装/);
});

test('服务端启动 HTTPS 后安装根证书并打印路径', () => {
  const source = fs.readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(source, /installLanCaCert/);
  assert.match(source, /caCertPath/);
  assert.match(source, /局域网根证书/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run:

```powershell
node --test server/lanHttps.test.js
```

Expected: FAIL，`installLanCaCert` 还不存在，`index.js` 也还没有安装根证书。

- [ ] **Step 3: Write the implementation**

在 `server/lanHttps.js` 末尾追加：

```javascript
export function installLanCaCert({
  caCertPath,
  platform = process.platform,
  spawnSyncFn = spawnSync,
} = {}) {
  if (platform !== 'win32') {
    return { installed: false, message: `请手动安装局域网根证书: ${caCertPath}` };
  }
  const result = spawnSyncFn('certutil', ['-user', '-addstore', 'Root', caCertPath], { encoding: 'utf8' });
  if (result.status === 0) {
    return { installed: true, message: `已安装局域网根证书: ${caCertPath}` };
  }
  const detail = String(result.stderr || result.stdout || '安装失败').trim();
  return { installed: false, message: `请手动安装局域网根证书: ${caCertPath} (${detail})` };
}
```

把 `server/index.js` 的 import 改成：

```javascript
import { collectLanHosts, ensureLanHttpsCert, findOpenSsl, HTTPS_PORT, installLanCaCert } from './lanHttps.js';
```

把 `startHttps` 改成：

```javascript
function startHttps(lan) {
  try {
    const hosts = collectLanHosts(os.networkInterfaces());
    const cert = ensureLanHttpsCert({
      dataDir: DATA_DIR,
      hosts,
      opensslPath: findOpenSsl(),
    });
    const trust = installLanCaCert({ caCertPath: cert.caCertPath });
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
      console.log(`  局域网根证书: ${cert.caCertPath}`);
      console.log(`  ${trust.message}`);
    });
  } catch (err) {
    console.log(`  HTTPS 没开起来: ${err && err.message ? err.message : err}`);
  }
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run:

```powershell
node --test server/lanHttps.test.js
```

Expected: PASS

- [ ] **Step 5: Commit**

不提交，除非用户明确要求。

---

### Task 3: 重启本地服务并验收

**Files:**
- Test: `server/lanHttps.test.js`
- Test: `client/js/pwaUi.test.js`
- Test: `client/js/pwaCache.test.js`
- Test: `client/js/mobilePagesUi.test.js`

**Interfaces:**
- Consumes: Task 1 的根证书签发，Task 2 的本机安装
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

重启后确认：

- `server/data/lan-https/ca-cert.pem`、`ca-key.pem`、`cert.pem`、`key.pem` 都在
- `git status` 不把这些证书列成待提交文件
- 日志出现 `https://localhost:3443`、`https://192.168.10.155:3443`、`局域网根证书:` 
- `http://127.0.0.1:3000/api/health` 仍返回 `ok`

用 openssl 确认服务器证书由根证书签发：

```powershell
& "C:\Program Files\Git\usr\bin\openssl.exe" verify -CAfile "D:\workspace\project\rts-prototype\server\data\lan-https\ca-cert.pem" "D:\workspace\project\rts-prototype\server\data\lan-https\cert.pem"
```

Expected: `cert.pem: OK`

不用 `-k` 请求 HTTPS：

```powershell
curl.exe -sS -o NUL -w "http_code=%{http_code}\n" --max-time 8 "https://192.168.10.155:3443/login"
```

Expected: `http_code=200`。如果 Windows 还没刷新当前进程的证书存储，这一步可以在安装成功后重开终端再测。

- [ ] **Step 3: Check Chrome trust and PWA installability**

用本机真实 Chrome 打开，不要用会忽略证书错误的自动化浏览器：

1. 打开 `http://192.168.10.155:3000/login?client=pc`，确认 HTTP 登录页还在。
2. 打开 `https://192.168.10.155:3443/login?client=pc`。页面标题应是登录页，不能是「隐私设置错误」。如果 Chrome 仍提示证书不受信任，先完全退出 Chrome 再开一次。
3. 在该 HTTPS 页确认 Service Worker 能登记 `/sw.js`。
4. 用 Chrome 的 `Page.getInstallabilityErrors` 确认没有 `not-from-secure-origin`。
5. 打开 `https://192.168.10.155:3443/m/login`，确认手机清单仍是 `/m/manifest.webmanifest`。

- [ ] **Step 4: Record leftover limits**

记下：手机和其他电脑仍要自己安装 `server/data/lan-https/ca-cert.pem`。电脑版 Chrome 在可安装时通常显示地址栏安装图标，页面不会自动弹出安装窗口。未经用户要求，不更新测试服务器，也不提交。
