# 手机页与电脑页分开加载 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 打开游戏时判断电脑或手机，分别进入现有电脑页或新建的横屏手机页；手机页按 `1920 × 1080` 完整显示，能登录、进游戏大厅、进房间、横屏打完一局并聊天。

**Architecture:** 判断和跳转放在 `client/js/clientKind.js`，启动页、登录页、大厅页在画出界面前调用。手机页放在 `client/m/`，保留与电脑页相同的元素 id，继续用现有 `login.js`、`main.js` 和玩法模块。设计分辨率适配放在 `client/m/js/mobileStage.js`。地图长按拖动和双指缩放的状态机放在 `client/js/mapTouch.js`，只在手机大厅页接入 `view.js`。

**Tech Stack:** 现有静态页、ES modules、`node:test`、Pointer 事件。不改服务端玩法。`server/index.js` 只给 `/m/login`、`/m/hall` 补静态映射。

## Global Constraints

- 规格是 `docs/superpowers/specs/2026-12-25-mobile-pages-design.md`。
- `/`、`/login`、`/hall` 仍是对外地址。`/admin` 不分流。
- 判断顺序：`client=pc` → 电脑；`client=mobile` → 手机；当前标签页已记录的结果；主操作是手指且屏幕较短边不超过 900px → 手机；其余 → 电脑。不看 `iPhone`、`Android` 字样。
- 手机页始终横屏。竖屏时先提示转到横屏。
- 手机页设计分辨率 `1920 × 1080`。缩放 `min(屏幕可用宽 / 1920, 屏幕可用高 / 1080)`。可用宽高先扣刘海和底部横条。完整显示，不裁切，不拉伸。多出的边补给大厅背景或游戏地图区。
- 常用按钮在设计稿上高度大约 100 像素。
- 电脑页不锁死 `1920 × 1080`，拖地图和滚轮缩放保持原样。
- 手机地图：短按选城；长按大约半秒后才能拖；双指缩放，缩放时不选城。
- 手机页不加关闭按钮、不加攻打取消按钮、不加新的取消手势。连续建造再点同一张建造卡退出，只用于手机页。
- 创意工坊在手机上提示到电脑打开。管理后台仍只给电脑用。
- 界面称呼：游戏大厅、房间、游戏地图区、聊天区、操作、操作面板。
- 测试在 PowerShell 里一条一条跑，不把多个文件交给同一次 `node --test`。客户端测试工作目录是仓库根目录。
- 不提交，除非用户明确要求。

## File Structure

- Create: `client/js/clientKind.js` — 判断电脑/手机、记住结果、算出跳转地址、给出大厅路径。
- Create: `client/js/clientKind.test.js` — 判断顺序、查询参数保留、大厅路径。
- Create: `client/js/clientKindBoot.js` — 非 module 的内联替代：各入口页用一小段脚本调用同一套规则。为避免入口页加载 module 太晚，把判断函数再做成可内联的 `client/js/clientKindBoot.js` 普通脚本，或把判断直接写进各页最前的 `<script>`。本计划采用各页最前引入 `/js/clientKindBoot.js`，该文件不使用 `import`。
- Modify: `client/boot.html`、`client/login.html`、`client/hall.html` — 最前加载判断脚本。
- Modify: `client/js/accountUrl.js` — `hallPath`、`writeHallQuery` 识别 `/m/hall`。
- Modify: `client/js/accountUrl` 相关测试若已有则补；没有则在 `clientKind.test.js` 覆盖路径函数。
- Modify: `server/index.js` — `/m/login`、`/m/hall` 指到 `client/m/` 下的 html。
- Create: `client/m/login.html`、`client/m/hall.html` — 手机登录页、手机大厅页，元素 id 与电脑页一致。
- Create: `client/m/css/mobile.css` — 横屏、`1920 × 1080` 舞台、大厅、房间、对局、聊天抽屉。
- Create: `client/m/js/mobileStage.js` — 完整显示缩放、竖屏提示、安全区。
- Create: `client/m/js/mobileStage.test.js` — 缩放和可用尺寸。
- Create: `client/js/mapTouch.js` — 长按拖动、双指缩放状态机。
- Create: `client/js/mapTouch.test.js` — 短按、未满半秒滑动、长按后拖、双指缩放。
- Modify: `client/js/modules/view.js` — 手机页改用地图触摸状态机；增加按锚点缩放。
- Modify: `client/js/modules/playerPanel.js` — 手机页连续建造再点同一张卡退出。
- Modify: `client/js/modules/workshop.js` — 手机页打开工坊时提示到电脑打开。
- Create: `client/js/mobilePagesUi.test.js` — 入口页、手机页、路径源码检查。

---

### Task 1: 电脑 / 手机判断

**Files:**
- Create: `client/js/clientKind.js`
- Create: `client/js/clientKindBoot.js`
- Test: `client/js/clientKind.test.js`

**Interfaces:**
- Consumes: 无
- Produces:
  - `CLIENT_STORE_KEY = 'rts.client.kind'`
  - `readClientOverride(search) -> 'pc' | 'mobile' | ''`
  - `isMobileClient(input) -> boolean`，`input` 为 `{ search, stored, coarsePointer, shortSide }`
  - `resolveClientKind(input) -> 'pc' | 'mobile'`
  - `mobileRedirectPath(pathname, search) -> string | null`，电脑路径返回 `/m/login` 或 `/m/hall` 并保留查询；已在 `/m/` 则返回 `null`
  - `hallBasePath(pathname) -> '/hall' | '/m/hall'`
  - `loginBasePath(pathname) -> '/login' | '/m/login'`

- [ ] **Step 1: Write the failing test**

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hallBasePath,
  isMobileClient,
  loginBasePath,
  mobileRedirectPath,
  readClientOverride,
  resolveClientKind,
} from './clientKind.js';

test('地址里的 client 参数优先', () => {
  assert.equal(readClientOverride('?client=pc'), 'pc');
  assert.equal(readClientOverride('client=mobile&uid=1'), 'mobile');
  assert.equal(resolveClientKind({
    search: '?client=pc',
    stored: 'mobile',
    coarsePointer: true,
    shortSide: 390,
  }), 'pc');
});

test('没有强制参数时沿用本标签页记录', () => {
  assert.equal(resolveClientKind({
    search: '',
    stored: 'mobile',
    coarsePointer: false,
    shortSide: 1200,
  }), 'mobile');
});

test('手指操作且较短边不超过 900 才判手机', () => {
  assert.equal(isMobileClient({
    search: '',
    stored: '',
    coarsePointer: true,
    shortSide: 390,
  }), true);
  assert.equal(isMobileClient({
    search: '',
    stored: '',
    coarsePointer: true,
    shortSide: 901,
  }), false);
  assert.equal(isMobileClient({
    search: '',
    stored: '',
    coarsePointer: false,
    shortSide: 390,
  }), false);
});

test('手机跳到 /m 页并保留查询', () => {
  assert.equal(mobileRedirectPath('/login', '?uid=2&token=abc'), '/m/login?uid=2&token=abc');
  assert.equal(mobileRedirectPath('/hall', '?token=abc'), '/m/hall?token=abc');
  assert.equal(mobileRedirectPath('/m/hall', '?token=abc'), null);
});

test('大厅和登录路径跟着当前页走', () => {
  assert.equal(hallBasePath('/hall'), '/hall');
  assert.equal(hallBasePath('/m/hall'), '/m/hall');
  assert.equal(loginBasePath('/m/login'), '/m/login');
  assert.equal(loginBasePath('/login'), '/login');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/js/clientKind.test.js`

Expected: FAIL，找不到 `clientKind.js` 或导出。

- [ ] **Step 3: Write minimal implementation**

`client/js/clientKind.js`:

```javascript
export const CLIENT_STORE_KEY = 'rts.client.kind';

export function readClientOverride(search) {
  const query = new URLSearchParams(String(search || '').replace(/^\?/, ''));
  const value = query.get('client') || '';
  return value === 'pc' || value === 'mobile' ? value : '';
}

export function isMobileClient(input) {
  return resolveClientKind(input) === 'mobile';
}

export function resolveClientKind(input) {
  const override = readClientOverride(input && input.search);
  if (override) return override;
  if (input && (input.stored === 'pc' || input.stored === 'mobile')) return input.stored;
  const shortSide = Number(input && input.shortSide) || 0;
  if (input && input.coarsePointer && shortSide > 0 && shortSide <= 900) return 'mobile';
  return 'pc';
}

export function mobileRedirectPath(pathname, search) {
  const path = String(pathname || '');
  if (path === '/m/login' || path === '/m/login/' || path === '/m/hall' || path === '/m/hall/') return null;
  const query = String(search || '');
  const suffix = query && query !== '?' ? (query.startsWith('?') ? query : `?${query}`) : '';
  if (path === '/login' || path === '/login/' || path === '/') return `/m/login${suffix}`;
  if (path === '/hall' || path === '/hall/') return `/m/hall${suffix}`;
  return null;
}

export function hallBasePath(pathname) {
  return String(pathname || '').startsWith('/m/') ? '/m/hall' : '/hall';
}

export function loginBasePath(pathname) {
  return String(pathname || '').startsWith('/m/') ? '/m/login' : '/login';
}
```

`client/js/clientKindBoot.js` 写成普通脚本，逻辑与上面相同，结束时：

```javascript
(function () {
  var stored = '';
  try { stored = sessionStorage.getItem('rts.client.kind') || ''; } catch (e) {}
  var coarse = false;
  try { coarse = matchMedia('(hover: none), (pointer: coarse)').matches; } catch (e) {}
  var shortSide = Math.min(window.innerWidth || 0, window.innerHeight || 0);
  var kind = resolveClientKind({
    search: location.search,
    stored: stored,
    coarsePointer: coarse,
    shortSide: shortSide,
  });
  try { sessionStorage.setItem('rts.client.kind', kind); } catch (e) {}
  if (kind !== 'mobile') return;
  var next = mobileRedirectPath(location.pathname, location.search);
  if (next) location.replace(next);
})();
```

把 `resolveClientKind`、`mobileRedirectPath` 在该文件内再写一遍，不要 `import`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test client/js/clientKind.test.js`

Expected: PASS

---

### Task 2: 入口页接入判断，大厅路径跟着走

**Files:**
- Modify: `client/boot.html`
- Modify: `client/login.html`
- Modify: `client/hall.html`
- Modify: `client/js/accountUrl.js`
- Modify: `client/js/modules/session.js`
- Modify: `client/js/modules/profilePanel.js`
- Modify: `server/index.js`
- Test: `client/js/mobilePagesUi.test.js`
- Test: `client/js/clientKind.test.js`

**Interfaces:**
- Consumes: `hallBasePath`、`loginBasePath`、`CLIENT_STORE_KEY`
- Produces: `hallPath()` 在 `/m/hall` 返回 `/m/hall?...`；`writeHallQuery` 在 `/m/hall` 也改地址；退出登录去 `/login` 或 `/m/login`

- [ ] **Step 1: Write the failing test**

`client/js/mobilePagesUi.test.js`:

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('启动、登录、大厅页最前加载判断脚本', () => {
  for (const file of ['../boot.html', '../login.html', '../hall.html']) {
    const html = fs.readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.match(html, /<script src="\/js\/clientKindBoot\.js"><\/script>/);
  }
});

test('服务端把手机登录和大厅指到 m 目录', () => {
  const source = fs.readFileSync(new URL('../../server/index.js', import.meta.url), 'utf8');
  assert.match(source, /pathname === '\/m\/login'/);
  assert.match(source, /\/m\/login\.html/);
  assert.match(source, /pathname === '\/m\/hall'/);
  assert.match(source, /\/m\/hall\.html/);
});
```

在 `client/js/clientKind.test.js` 不必测 `accountUrl`。另写对 `hallPath` 的断言：测试文件无法轻易改 `location`，所以在 `mobilePagesUi.test.js` 读源码：

```javascript
test('大厅地址在手机页写成 /m/hall', () => {
  const source = fs.readFileSync(new URL('./accountUrl.js', import.meta.url), 'utf8');
  assert.match(source, /hallBasePath/);
  assert.match(source, /\/m\/hall/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/js/mobilePagesUi.test.js`

Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

三个入口页在现有第一段脚本之前加：

```html
<script src="/js/clientKindBoot.js"></script>
```

`accountUrl.js`：

```javascript
import { hallBasePath } from './clientKind.js';

export function hallPath(uid, token) {
  const query = new URLSearchParams();
  if (uid != null && String(uid) !== '') query.set('uid', String(uid));
  if (token) query.set('token', token);
  const search = query.toString();
  const base = hallBasePath(typeof location === 'undefined' ? '/hall' : location.pathname);
  return search ? `${base}?${search}` : base;
}

export function writeHallQuery(uid, token) {
  if (!token) return;
  const path = location.pathname;
  if (path !== '/hall' && path !== '/hall/' && path !== '/m/hall' && path !== '/m/hall/') return;
  ...
}
```

`session.js`、`profilePanel.js` 里所有 `location.replace('/login...')` 改成：

```javascript
import { loginBasePath } from '../clientKind.js';
location.replace(`${loginBasePath(location.pathname)}?switch=1`);
```

其它 `/login`、`/login?revoked=1`、`/login?password=1` 同样改。

`server/index.js` 在现有 `/login`、`/hall` 映射旁增加：

```javascript
if (pathname === '/m/login' || pathname === '/m/login/') pathname = '/m/login.html';
if (pathname === '/m/hall' || pathname === '/m/hall/') pathname = '/m/hall.html';
```

此时 `client/m/login.html`、`client/m/hall.html` 还不存在。本任务先建两个最小页，避免跳转 404：

`client/m/login.html`：

```html
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>登录</title>
  <script src="/js/clientKindBoot.js"></script>
</head>
<body>
  <p>手机登录页</p>
</body>
</html>
```

`client/m/hall.html` 同样先放占位，并保留无 token 回 `/` 的检查。

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test client/js/clientKind.test.js`

Run: `node --test client/js/mobilePagesUi.test.js`

Expected: PASS

---

### Task 3: 1920×1080 完整显示和横屏提示

**Files:**
- Create: `client/m/js/mobileStage.js`
- Create: `client/m/css/mobile.css`
- Test: `client/m/js/mobileStage.test.js`

**Interfaces:**
- Consumes: 无
- Produces:
  - `DESIGN_WIDTH = 1920`
  - `DESIGN_HEIGHT = 1080`
  - `usableStageSize({ width, height, insetTop, insetRight, insetBottom, insetLeft }) -> { width, height }`
  - `stageFitScale(usableWidth, usableHeight) -> number`
  - `isPortrait(width, height) -> boolean`
  - `installMobileStage()`：给 `body` 设设计尺寸和 `transform: scale(...)`，竖屏时显示 `#rotateHint`

- [ ] **Step 1: Write the failing test**

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import { isPortrait, stageFitScale, usableStageSize } from './mobileStage.js';

test('可用尺寸扣掉安全区', () => {
  assert.deepEqual(
    usableStageSize({
      width: 844,
      height: 390,
      insetTop: 0,
      insetRight: 47,
      insetBottom: 21,
      insetLeft: 47,
    }),
    { width: 750, height: 369 },
  );
});

test('完整显示取宽高里更小的缩放', () => {
  assert.equal(stageFitScale(1920, 1080), 1);
  assert.equal(stageFitScale(844, 390), 390 / 1080);
  assert.equal(stageFitScale(1180, 820), 1180 / 1920);
});

test('高大于宽就是竖屏', () => {
  assert.equal(isPortrait(390, 844), true);
  assert.equal(isPortrait(844, 390), false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/m/js/mobileStage.test.js`

Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

```javascript
export const DESIGN_WIDTH = 1920;
export const DESIGN_HEIGHT = 1080;

export function usableStageSize(box) {
  return {
    width: Math.max(0, box.width - (box.insetLeft || 0) - (box.insetRight || 0)),
    height: Math.max(0, box.height - (box.insetTop || 0) - (box.insetBottom || 0)),
  };
}

export function stageFitScale(usableWidth, usableHeight) {
  if (!usableWidth || !usableHeight) return 1;
  return Math.min(usableWidth / DESIGN_WIDTH, usableHeight / DESIGN_HEIGHT);
}

export function isPortrait(width, height) {
  return height > width;
}

function readInset(name) {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name);
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? value : 0;
}

export function installMobileStage() {
  const hint = document.getElementById('rotateHint');
  const stage = document.getElementById('mobileStage');
  const sync = () => {
    const portrait = isPortrait(window.innerWidth, window.innerHeight);
    document.body.classList.toggle('is-portrait-lock', portrait);
    if (hint) hint.hidden = !portrait;
    if (!stage || portrait) return;
    const usable = usableStageSize({
      width: window.innerWidth,
      height: window.innerHeight,
      insetTop: readInset('--sat'),
      insetRight: readInset('--sar'),
      insetBottom: readInset('--sab'),
      insetLeft: readInset('--sal'),
    });
    const scale = stageFitScale(usable.width, usable.height);
    stage.style.width = `${DESIGN_WIDTH}px`;
    stage.style.height = `${DESIGN_HEIGHT}px`;
    stage.style.transform = `scale(${scale})`;
  };
  sync();
  window.addEventListener('resize', sync);
  window.visualViewport?.addEventListener('resize', sync);
}
```

`mobile.css` 至少包含：

```css
:root {
  --sat: env(safe-area-inset-top, 0px);
  --sar: env(safe-area-inset-right, 0px);
  --sab: env(safe-area-inset-bottom, 0px);
  --sal: env(safe-area-inset-left, 0px);
}
html, body {
  margin: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: #060c0d;
}
#mobileStage {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 1920px;
  height: 1080px;
  transform-origin: center center;
  margin-left: -960px;
  margin-top: -540px;
}
#rotateHint {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #060c0d;
  color: #cfe3e1;
  font-size: 28px;
}
#rotateHint[hidden] { display: none; }
```

舞台用中心对齐。`installMobileStage` 里改成：

```javascript
stage.style.left = '50%';
stage.style.top = '50%';
stage.style.marginLeft = `${-DESIGN_WIDTH / 2}px`;
stage.style.marginTop = `${-DESIGN_HEIGHT / 2}px`;
stage.style.transform = `scale(${scale})`;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test client/m/js/mobileStage.test.js`

Expected: PASS

---

### Task 4: 手机登录页

**Files:**
- Modify: `client/m/login.html`
- Modify: `client/m/css/mobile.css`
- Test: `client/js/mobilePagesUi.test.js`

**Interfaces:**
- Consumes: `installMobileStage`、现有 `/js/login.js`、电脑登录页的输入框 id
- Produces: 手机登录页含 `#mobileStage`、`#rotateHint`，以及电脑登录页里 `login.js` 用到的全部 id

- [ ] **Step 1: Write the failing test**

```javascript
test('手机登录页能走现有登录脚本', () => {
  const html = fs.readFileSync(new URL('../m/login.html', import.meta.url), 'utf8');
  for (const id of ['mobileStage', 'rotateHint', 'loginForm', 'account', 'password', 'submitBtn', 'agree']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(html, /src="\/js\/login.js"/);
  assert.match(html, /src="\/m\/js\/mobileStage.js"/);
});
```

不要改 `login.js`。`client/login.html` 里其余登录、注册、第三方登录节点一并复制过去。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/js/mobilePagesUi.test.js`

Expected: FAIL

- [ ] **Step 3: Write the mobile login page**

复制 `client/login.html` 到 `client/m/login.html`，然后：

- `viewport` 改为 `width=device-width, initial-scale=1, viewport-fit=cover`
- 最前保留 `/js/clientKindBoot.js`
- 样式改为 `/css/login.css` 加 `/m/css/mobile.css`
- `body` 内包一层 `<div id="mobileStage">`，原登录内容放进去
- 增加 `<div id="rotateHint" hidden>请将手机转为横屏</div>`
- 末尾增加：

```html
<script type="module">
  import { installMobileStage } from '/m/js/mobileStage.js';
  installMobileStage();
</script>
```

`mobile.css` 补登录横屏：舞台内登录卡片水平垂直居中，输入框和按钮高度 100px。软键盘弹出时 `visualViewport` 变化会再次 `sync`，输入框仍在舞台内。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test client/js/mobilePagesUi.test.js`

Expected: PASS

---

### Task 5: 手机大厅、房间和大厅内页

**Files:**
- Modify: `client/m/hall.html`
- Modify: `client/m/css/mobile.css`
- Modify: `client/js/modules/workshop.js`
- Test: `client/js/mobilePagesUi.test.js`

**Interfaces:**
- Consumes: 现有 `client/hall.html` 的全部 id、`/js/main.js`、`installMobileStage`
- Produces: 手机大厅页 id 与电脑大厅页一致，能进游戏大厅、房间、商城、主公、观星、背包

- [ ] **Step 1: Write the failing test**

```javascript
test('手机大厅页保留大厅关键节点', () => {
  const html = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  for (const id of ['mobileStage', 'rotateHint', 'roomPicker', 'roomList', 'lobbyBody', 'playerList', 'gameOps', 'game', 'chatPanel', 'inChatPanel']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(html, /src="\/js\/main.js"/);
  assert.match(html, /src="\/m\/js\/mobileStage.js"/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/js/mobilePagesUi.test.js`

Expected: FAIL

- [ ] **Step 3: Copy hall and restyle for landscape**

把 `client/hall.html` 复制为 `client/m/hall.html`：

- 保留全部 id 和 `/js/main.js`
- 增加 `viewport-fit=cover`、`/js/clientKindBoot.js`、`#mobileStage`、`#rotateHint`
- 样式增加 `/m/css/mobile.css`
- 末尾 `installMobileStage()`
- 无 token 仍回 `/`

`mobile.css` 在 `#mobileStage` 内按 1920×1080 排：

- 游戏大厅入口保持横屏可点，按钮高度约 100px
- `.room-list` 保持多列，必要时改成 4 列，卡片仍可点
- `.room-pick-stage` 保持左座位、中主公、右立绘
- 聊天区默认只显示 dock 按钮，点开再显示 sheet
- 大厅背景铺满舞台多出来的区域

`workshop.js` 打开工坊时：

```javascript
if (location.pathname.startsWith('/m/')) {
  hostToastOrAlert('请到电脑打开创意工坊');
  return;
}
```

用该文件现有的提示函数，不要新做一套弹窗系统。若没有现成提示，用 `window.alert('请到电脑打开创意工坊')`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test client/js/mobilePagesUi.test.js`

Expected: PASS

---

### Task 6: 手机对局排版

**Files:**
- Modify: `client/m/css/mobile.css`
- Modify: `client/m/hall.html`（若需给操作、聊天加手机用 class，优先只改 CSS）
- Test: `client/js/mobilePagesUi.test.js`

**Interfaces:**
- Consumes: `#gameOps`、`.game-viewport`、`#game`、`.chat-panel`、`.player-panel`
- Produces: 对局里游戏地图区铺满中间，操作在顶部，聊天默认收起，操作面板从右侧滑出

- [ ] **Step 1: Write the failing test**

```javascript
test('手机样式包含对局横屏排版', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  assert.match(css, /#gameOps/);
  assert.match(css, /\.game-viewport/);
  assert.match(css, /\.chat-panel/);
  assert.match(css, /\.player-panel/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/js/mobilePagesUi.test.js`

Expected: FAIL，直到 CSS 写上这些选择器。

- [ ] **Step 3: Write match layout CSS**

在 `mobile.css` 写：

- `#mobileStage .game-ops` 高度约 120px，按钮高度约 100px
- `#mobileStage .game-viewport` 吃掉剩余高度；舞台比 16:9 更宽时，多出的宽度也给游戏地图区
- `#mobileStage .chat-panel` 默认只露出 dock
- `#mobileStage .player-panel`、`#attackPanel`、`#vassalPanel`、`#taskPanel`、`#noticePanel` 从右侧滑出，宽度按设计稿约 520px，同一时间只开一个，沿用现有 hidden/open 逻辑
- 操作面板里的按钮高度约 100px

不改电脑 `style.css` 的对局排版。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test client/js/mobilePagesUi.test.js`

Expected: PASS

---

### Task 7: 长按拖地图和双指缩放

**Files:**
- Create: `client/js/mapTouch.js`
- Test: `client/js/mapTouch.test.js`
- Modify: `client/js/modules/view.js`

**Interfaces:**
- Consumes: `LONG_PRESS_MS` 用 `480`，与现有长按说明一致
- Produces:
  - `MAP_DRAG_HOLD_MS = 480`
  - `createMapTouchState() -> state`
  - `mapTouchPointerDown(state, pointer) -> state`
  - `mapTouchPointerMove(state, pointer) -> { state, panDx, panDy, pinchScale, pinchCenter }`
  - `mapTouchPointerUp(state, pointer) -> { state, tap: boolean }`
  - `view.js` 导出或内部增加 `zoomAt(nextScale, anchorX, anchorY)`，锚点是画布坐标
  - 仅当 `location.pathname.startsWith('/m/')` 时，画布走这套触摸；电脑页仍按下即拖、滚轮缩放

- [ ] **Step 1: Write the failing test**

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAP_DRAG_HOLD_MS,
  createMapTouchState,
  mapTouchPointerDown,
  mapTouchPointerMove,
  mapTouchPointerUp,
} from './mapTouch.js';

test('短按抬手算点选', () => {
  let state = createMapTouchState();
  state = mapTouchPointerDown(state, { id: 1, x: 10, y: 10, t: 0 });
  const up = mapTouchPointerUp(state, { id: 1, x: 12, y: 11, t: 120 });
  assert.equal(up.tap, true);
});

test('没到半秒就滑动，不拖地图也不算点选', () => {
  let state = createMapTouchState();
  state = mapTouchPointerDown(state, { id: 1, x: 10, y: 10, t: 0 });
  const moved = mapTouchPointerMove(state, { id: 1, x: 40, y: 10, t: 200 });
  assert.equal(moved.panDx, 0);
  const up = mapTouchPointerUp(moved.state, { id: 1, x: 40, y: 10, t: 220 });
  assert.equal(up.tap, false);
});

test('长按满半秒后才能拖', () => {
  let state = createMapTouchState();
  state = mapTouchPointerDown(state, { id: 1, x: 10, y: 10, t: 0 });
  const hold = mapTouchPointerMove(state, { id: 1, x: 10, y: 10, t: MAP_DRAG_HOLD_MS });
  const dragged = mapTouchPointerMove(hold.state, { id: 1, x: 30, y: 18, t: MAP_DRAG_HOLD_MS + 16 });
  assert.equal(dragged.panDx, 20);
  assert.equal(dragged.panDy, 8);
  const up = mapTouchPointerUp(dragged.state, { id: 1, x: 30, y: 18, t: MAP_DRAG_HOLD_MS + 40 });
  assert.equal(up.tap, false);
});

test('双指距离变化给出缩放，且抬手不算点选', () => {
  let state = createMapTouchState();
  state = mapTouchPointerDown(state, { id: 1, x: 0, y: 0, t: 0 });
  state = mapTouchPointerDown(state, { id: 2, x: 100, y: 0, t: 10 });
  const pinched = mapTouchPointerMove(state, { id: 2, x: 150, y: 0, t: 30 });
  assert.equal(pinched.pinchScale, 1.5);
  assert.deepEqual(pinched.pinchCenter, { x: 75, y: 0 });
  const up = mapTouchPointerUp(pinched.state, { id: 2, x: 150, y: 0, t: 40 });
  assert.equal(up.tap, false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/js/mapTouch.test.js`

Expected: FAIL

- [ ] **Step 3: Implement the state machine and wire view.js**

实现 `mapTouch.js`，使上面测试通过。规则：

- 单指按下后，移动超过 10px 且未满 480ms，记为滑动，取消点选和拖动
- 满 480ms 且移动未超过 10px，进入可拖动
- 第二指按下后进入捏合，记录初始距离
- 捏合中 `pinchScale = 当前距离 / 初始距离`
- 任意捏合或拖动后，`tap` 为 false

`view.js`：

- 把现有 `zoomTo` 改成可接收锚点；无锚点时仍用画布中心，电脑滚轮行为不变
- 手机页 `pointerdown/move/up` 交给 `mapTouch*`
- `tap === true` 时走现有 `onCanvasClick`
- `panDx/panDy` 非 0 时按现有拖动改 `camera.panX/panY`
- `pinchScale` 有值时调用锚点缩放：`zoomAt(camera.scale * pinchScale, centerX, centerY)`，然后把状态里的初始距离更新为当前距离，避免倍率连乘爆炸
- 攻打选目标、计谋选城时仍允许长按后拖和双指缩放；短按仍选目标

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test client/js/mapTouch.test.js`

Expected: PASS

再跑：`node --test client/js/stageScale.test.js`

Expected: PASS，确认没改坏电脑缩放。

---

### Task 8: 手机页连续建造再点一次退出

**Files:**
- Modify: `client/js/modules/playerPanel.js`
- Test: `client/js/mobilePagesUi.test.js`

**Interfaces:**
- Consumes: `location.pathname.startsWith('/m/')`、现有 `stopFortressPick`
- Produces: 手机页再点同一张建造卡时退出连续建造；电脑页第二次点击仍直接 return，右键仍取消

- [ ] **Step 1: Write the failing test**

```javascript
test('手机页连续建造再点同一张卡会退出', () => {
  const source = fs.readFileSync(new URL('./modules/playerPanel.js', import.meta.url), 'utf8');
  assert.match(source, /startsWith\('\/m\/'\)/);
  assert.match(source, /stopFortressPick/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/js/mobilePagesUi.test.js`

Expected: FAIL

- [ ] **Step 3: Change the picking click**

把

```javascript
if (picking) return;
```

改成：

```javascript
if (picking) {
  if (location.pathname.startsWith('/m/')) {
    stopFortressPick();
    refreshOutdoorBuildCards(current);
  }
  return;
}
```

电脑页行为不变。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test client/js/mobilePagesUi.test.js`

Expected: PASS

---

### Task 9: 对照规格做一遍页面验收

**Files:**
- 不新增文件。若验收失败，只修本计划已经列出的文件。

**Interfaces:**
- Consumes: 本地服务 `http://192.168.9.116:3000`
- Produces: 规格「测试」一节全部可勾选

- [ ] **Step 1: Run automated tests one by one**

```
node --test client/js/clientKind.test.js
node --test client/m/js/mobileStage.test.js
node --test client/js/mapTouch.test.js
node --test client/js/mobilePagesUi.test.js
```

Expected: 全部 PASS

- [ ] **Step 2: Check PC pages in the browser**

打开 `http://192.168.9.116:3000/login?client=pc`，确认仍是现在的电脑登录页。登录后进 `/hall`，确认游戏大厅、房间、对局仍是电脑排版。滚轮能缩放，按下能拖地图。

- [ ] **Step 3: Check mobile pages in the browser**

打开 `http://192.168.9.116:3000/login?client=mobile`，应进入 `/m/login`。用横屏尺寸查看：登录、游戏大厅、房间、对局按 `1920 × 1080` 完整显示。把窗口改成竖屏，应看到「请将手机转为横屏」。

对局中：短按选城；按住不足半秒滑动，地图不动；长按后再拖，地图移动；双指缩放时不选城。再点军事、势力、进程、通知能退出或关闭。普通状态点地图能收起势力、进程、通知。聊天能打开并发送。

- [ ] **Step 4: Check workshop and admin stay on PC**

手机大厅点创意工坊，提示到电脑打开。`/admin` 仍是电脑后台。

---

## Spec coverage

- 打开判断、强制参数、标签页记忆：Task 1–2
- `/m/login`、`/m/hall`：Task 2、4、5
- 始终横屏、竖屏提示：Task 3–5、9
- `1920 × 1080` 完整显示：Task 3、6、9
- 登录、大厅、房间、大厅内页：Task 4–5
- 对局排版、聊天、操作面板：Task 6
- 长按拖动、双指缩放：Task 7
- 取消沿用现有点法、连续建造：Task 8，其余点法沿用现有脚本
- 工坊提示、后台不分流：Task 5、9
- 电脑页保持原样：Task 9
