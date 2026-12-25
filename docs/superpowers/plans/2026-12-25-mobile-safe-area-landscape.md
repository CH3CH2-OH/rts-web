# 手机页安全区与横屏锁定 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 手机横屏时按钮和面板让开刘海、挖孔和底部横条，背景仍铺满全屏；能锁横屏就锁，锁不住继续提示转横屏。

**Architecture:** 安全区像素、安全区矩形和横屏锁定放在 `client/m/js/mobileStage.js`。`client/m/login.html`、`client/m/hall.html` 在 `#mobileStage` 里增加 `#mobileSafe`。背景留在舞台上铺满全屏，操作放进安全区。电脑页不改。

**Tech Stack:** 现有手机页、CSS `env(safe-area-inset-*)`、Screen Orientation API、`node:test`。

## Global Constraints

- 规格是 `docs/superpowers/specs/2026-12-25-mobile-safe-area-landscape-design.md`。
- 不按 `iPhone`、`Android` 这类浏览器字样判断设备。
- 不把整页画面在竖屏时硬转 90 度。
- 不改电脑页。不改 `1920 × 1080` 完整显示规则。
- 不改玩法、登录流程和现有取消点法。
- 手机登录页、大厅页继续使用 `viewport-fit=cover`。
- 界面称呼：游戏大厅、房间、游戏地图区、聊天区、操作、操作面板。
- 测试在 PowerShell 里一条一条跑，不把多个文件交给同一次 `node --test`。客户端测试工作目录是仓库根目录。
- 不提交，除非用户明确要求。
- 不更新测试服务器，除非用户明确要求。

## File Structure

- Modify: `client/m/js/mobileStage.js` — 探针读安全区、计算安全区矩形、铺舞台、锁定横屏。
- Modify: `client/m/js/mobileStage.test.js` — 边距、探针失败、安全区矩形、横屏锁定。
- Modify: `client/m/login.html`、`client/m/hall.html` — 增加 `#mobileSafe`，背景留在舞台上。
- Modify: `client/m/css/mobile.css` — `#mobileSafe` 定位，登录背景铺满舞台，大厅舞台补背景。
- Modify: `client/js/mobilePagesUi.test.js` — 手机页包含 `#mobileSafe`，电脑页不包含。

---

### Task 1: 安全区读数和矩形

**Files:**
- Modify: `client/m/js/mobileStage.js`
- Modify: `client/m/js/mobileStage.test.js`

**Interfaces:**
- Consumes: 现有 `usableStageSize`、`stageFitScale`
- Produces:
  - `readSafeAreaInsets(doc) -> { top, right, bottom, left }`
  - `safeAreaBox({ layout, insets, scale }) -> { left, top, width, height }`
  - `lockLandscape(win) -> Promise<boolean>`

- [ ] **Step 1: Write the failing test**

在 `client/m/js/mobileStage.test.js` 顶部改为：

```javascript
import { isPortrait, layoutStageSize, lockLandscape, readSafeAreaInsets, safeAreaBox, stageFillSize, stageFitScale, usableStageSize } from './mobileStage.js';
```

文件末尾追加：

```javascript
test('探针读出安全区像素，失败时得到 0', () => {
  const probe = {
    style: {},
    remove() {},
  };
  const doc = {
    body: {
      appendChild() {},
    },
    createElement() { return probe; },
    defaultView: {
      getComputedStyle() {
        return {
          paddingTop: '0px',
          paddingRight: '47px',
          paddingBottom: '21px',
          paddingLeft: '47px',
        };
      },
    },
  };
  assert.deepEqual(readSafeAreaInsets(doc), { top: 0, right: 47, bottom: 21, left: 47 });
  assert.deepEqual(readSafeAreaInsets(null), { top: 0, right: 0, bottom: 0, left: 0 });
  assert.deepEqual(
    readSafeAreaInsets({
      body: { appendChild() { throw new Error('no body'); } },
      createElement() { return probe; },
      defaultView: { getComputedStyle() { return {}; } },
    }),
    { top: 0, right: 0, bottom: 0, left: 0 },
  );
});

test('安全区矩形落在扣掉边距后的舞台坐标里', () => {
  const box = safeAreaBox({
    layout: { width: 844, height: 390 },
    insets: { top: 0, right: 47, bottom: 21, left: 47 },
    scale: 369 / 1080,
  });
  assert.ok(Math.abs(box.left - 47 / (369 / 1080)) < 1e-6);
  assert.equal(box.top, 0);
  assert.ok(Math.abs(box.width - 750 / (369 / 1080)) < 1e-6);
  assert.ok(Math.abs(box.height - 369 / (369 / 1080)) < 1e-6);
});

test('能锁横屏就返回成功，锁不住返回失败', async () => {
  assert.equal(await lockLandscape({ screen: { orientation: { lock: async (value) => { if (value !== 'landscape') throw new Error('bad'); } } } }), true);
  assert.equal(await lockLandscape({ screen: { orientation: { lock: async () => { throw new Error('denied'); } } } }), false);
  assert.equal(await lockLandscape({}), false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/m/js/mobileStage.test.js`

Expected: FAIL，`readSafeAreaInsets`、`safeAreaBox`、`lockLandscape` 还没有导出。

- [ ] **Step 3: Write inset, box, and lock helpers**

在 `client/m/js/mobileStage.js` 的 `layoutStageSize` 后面加入：

```javascript
const EMPTY_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

function insetNumber(raw) {
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? value : 0;
}

export function readSafeAreaInsets(doc) {
  if (!doc || !doc.body || typeof doc.createElement !== 'function') return { ...EMPTY_INSETS };
  let probe = null;
  try {
    probe = doc.createElement('div');
    probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)';
    doc.body.appendChild(probe);
    const style = doc.defaultView.getComputedStyle(probe);
    return {
      top: insetNumber(style.paddingTop),
      right: insetNumber(style.paddingRight),
      bottom: insetNumber(style.paddingBottom),
      left: insetNumber(style.paddingLeft),
    };
  } catch {
    return { ...EMPTY_INSETS };
  } finally {
    if (probe && typeof probe.remove === 'function') probe.remove();
  }
}

export function safeAreaBox({ layout, insets, scale }) {
  const usable = usableStageSize({
    width: layout.width,
    height: layout.height,
    insetTop: insets.top,
    insetRight: insets.right,
    insetBottom: insets.bottom,
    insetLeft: insets.left,
  });
  const safeScale = scale || 1;
  return {
    left: (insets.left || 0) / safeScale,
    top: (insets.top || 0) / safeScale,
    width: usable.width / safeScale,
    height: usable.height / safeScale,
  };
}

export async function lockLandscape(win) {
  const orientation = win && win.screen && win.screen.orientation;
  if (!orientation || typeof orientation.lock !== 'function') return false;
  try {
    await orientation.lock('landscape');
    return true;
  } catch {
    return false;
  }
}
```

删掉原来的 `readInset`，后面改用 `readSafeAreaInsets`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test client/m/js/mobileStage.test.js`

Expected: PASS

---

### Task 2: 安全区画布和横屏锁定

**Files:**
- Modify: `client/m/login.html`
- Modify: `client/m/hall.html`
- Modify: `client/m/css/mobile.css`
- Modify: `client/m/js/mobileStage.js`
- Modify: `client/js/mobilePagesUi.test.js`
- Test: `client/m/js/mobileStage.test.js`

**Interfaces:**
- Consumes: Task 1 的 `readSafeAreaInsets`、`safeAreaBox`、`lockLandscape`
- Produces:
  - 手机登录页、大厅页包含 `#mobileSafe`
  - `#mobileStage` 铺满全屏，`#mobileSafe` 落在安全区矩形
  - 打开页面和第一次点击时请求锁定横屏

- [ ] **Step 1: Write the failing test**

在 `client/js/mobilePagesUi.test.js` 追加：

```javascript
test('手机页把操作放进安全区，电脑页不放', () => {
  const mobileLogin = fs.readFileSync(new URL('../m/login.html', import.meta.url), 'utf8');
  const mobileHall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const pcLogin = fs.readFileSync(new URL('../login.html', import.meta.url), 'utf8');
  const pcHall = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const stageJs = fs.readFileSync(new URL('../m/js/mobileStage.js', import.meta.url), 'utf8');
  assert.match(mobileLogin, /id="mobileSafe"/);
  assert.match(mobileHall, /id="mobileSafe"/);
  assert.match(mobileLogin, /viewport-fit=cover/);
  assert.match(mobileHall, /viewport-fit=cover/);
  assert.doesNotMatch(pcLogin, /id="mobileSafe"/);
  assert.doesNotMatch(pcHall, /id="mobileSafe"/);
  assert.match(css, /#mobileSafe/);
  assert.match(stageJs, /readSafeAreaInsets/);
  assert.match(stageJs, /lockLandscape/);
  assert.match(stageJs, /pointerdown/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/js/mobilePagesUi.test.js`

Expected: FAIL，手机页还没有 `#mobileSafe`。

- [ ] **Step 3: Wrap mobile UI and apply safe layout**

`client/m/login.html`：`login-bg` 仍直接放在 `#mobileStage` 下。从 `<main class="login-stage">` 到 `#ageSheet` 整段包进 `<div id="mobileSafe">...</div>`。

`client/m/hall.html`：在 `#mobileStage` 开头、`<main class="stage">` 之前加：

```html
  <div class="hall-stage-bg" aria-hidden="true"></div>
  <div id="mobileSafe">
```

在 `#matchLoad` 结束后、`#mobileStage` 结束前补上 `</div>`，让 `main.stage` 和 `#matchLoad` 都在 `#mobileSafe` 里。

`client/m/css/mobile.css` 在 `#mobileStage` 规则后追加：

```css
#mobileSafe {
  position: absolute;
  left: 0;
  top: 0;
  width: 1920px;
  height: 1080px;
  overflow: hidden;
}

#mobileStage .login-bg,
#mobileStage .hall-stage-bg {
  position: absolute;
  inset: 0;
}

#mobileStage .hall-stage-bg {
  background: #1c1814 url("/assets/ui/hall/hall-home-bg.jpg") left center / cover no-repeat;
}
```

把 `installMobileStage` 改成：

```javascript
export function installMobileStage() {
  const hint = document.getElementById('rotateHint');
  const stage = document.getElementById('mobileStage');
  const safe = document.getElementById('mobileSafe');
  let applying = false;
  let locked = false;
  const tryLock = async () => {
    if (locked) return;
    locked = await lockLandscape(window);
  };
  const sync = () => {
    if (applying) return;
    applying = true;
    const layout = layoutStageSize(document, window);
    const portrait = isPortrait(layout.width, layout.height);
    document.body.classList.toggle('is-portrait-lock', portrait);
    if (hint) hint.hidden = !portrait;
    if (!stage || portrait) {
      applying = false;
      return;
    }
    const insets = readSafeAreaInsets(document);
    const usable = usableStageSize({
      width: layout.width,
      height: layout.height,
      insetTop: insets.top,
      insetRight: insets.right,
      insetBottom: insets.bottom,
      insetLeft: insets.left,
    });
    const scale = stageFitScale(usable.width, usable.height);
    const fillWidth = layout.width / scale;
    const fillHeight = layout.height / scale;
    stage.style.width = `${fillWidth}px`;
    stage.style.height = `${fillHeight}px`;
    stage.style.left = '50%';
    stage.style.top = '50%';
    stage.style.marginLeft = `${-fillWidth / 2}px`;
    stage.style.marginTop = `${-fillHeight / 2}px`;
    stage.style.transform = `scale(${scale})`;
    if (safe) {
      const box = safeAreaBox({ layout, insets, scale });
      safe.style.left = `${box.left}px`;
      safe.style.top = `${box.top}px`;
      safe.style.width = `${box.width}px`;
      safe.style.height = `${box.height}px`;
    }
    window.dispatchEvent(new Event('resize'));
    applying = false;
  };
  tryLock();
  sync();
  window.addEventListener('resize', sync);
  window.addEventListener('orientationchange', sync);
  window.visualViewport?.addEventListener('resize', sync);
  window.addEventListener('pointerdown', () => { tryLock(); }, { once: true });
}
```

不要改电脑页，也不要把竖屏画面硬转 90 度。

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test client/m/js/mobileStage.test.js`

Expected: PASS

Run: `node --test client/js/mobilePagesUi.test.js`

Expected: PASS

---

### Task 3: 验收

**Files:**
- Test: `client/m/js/mobileStage.test.js`
- Test: `client/js/mobilePagesUi.test.js`
- Test: `client/js/pwaUi.test.js`

**Interfaces:**
- Consumes: Task 1–2 的安全区和横屏锁定
- Produces: 验收记录

- [ ] **Step 1: Run automated tests one file at a time**

```powershell
node --test client/m/js/mobileStage.test.js
node --test client/js/mobilePagesUi.test.js
node --test client/js/pwaUi.test.js
```

Expected: 全部 PASS

- [ ] **Step 2: Check mobile pages in the browser**

静态文件由本地服务直接读，通常不用重启。若仍是旧页，只重启本地服务。

1. 打开 `http://127.0.0.1:3000/m/login?client=mobile`，确认登录页能显示。
2. 把窗口收成竖屏，确认出现「请将手机转为横屏」。
3. 再拉回横屏，确认登录卡片完整可见。
4. 登录进入手机大厅，确认头像、背包、设置、征战都在画面内。
5. 打开电脑登录页 `http://127.0.0.1:3000/login?client=pc`，确认电脑页没有被改布局。

电脑浏览器里安全区多半是 0。iPhone 和安卓真机横屏时，再确认刘海、挖孔和底部横条没有挡住按钮。

- [ ] **Step 3: Record leftover limits**

记下：iPhone Safari 通常锁不住横屏，仍靠转屏提示。未经用户要求，不更新测试服务器，也不提交。
