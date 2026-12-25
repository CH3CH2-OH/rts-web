# 创意工坊浏览界面 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 电脑打开创意工坊后默认显示公共仓库，左侧列表、右侧地图预览；大厅导航栏右侧放「我的」「新建」「收藏」。

**Architecture:** 只改电脑大厅 `client/hall.html`、`client/css/style.css`、`client/js/modules/generals.js`、`client/js/modules/workshop.js` 和 `client/js/workshopEntry.test.js`。`#workshopNav` 放在 `#hallPageBackWrap` 前面，显示隐藏跟 `#shopPremiumNav` 同一处。工坊脚本默认 `tab = 'warehouse'`，公共仓库和收藏走左右浏览，我的地图仍点开现有编辑器。服务端接口不改。手机大厅 `client/m/hall.html` 不改。

**Tech Stack:** 现有电脑大厅页、CSS、ES modules、`node:test`。

## Global Constraints

- 规格是 `docs/superpowers/specs/2026-12-25-workshop-browse-design.md`。
- 不改工坊保存、发布、下架、删除、收藏的服务端规则。不改创建房间时的地图选择。
- 不改手机页：手机上点创意工坊仍提示到电脑打开。不重做地图编辑器本身。
- 大厅页眉标题仍是「创意工坊」。
- 导航三个按钮文案固定为「我的」「新建」「收藏」。
- 测试在 PowerShell 里一条一条跑，不把多个文件交给同一次 `node --test`。客户端测试工作目录是仓库根目录。
- 不提交，除非用户明确要求。
- 不更新测试服务器，除非用户明确要求。
- 界面改完后用浏览器走一遍：设置进入工坊、换预览、收藏、我的、新建、返回。

## File Structure

- Modify: `client/js/workshopEntry.test.js` — 电脑工坊导航、左右布局、默认公共仓库、手机拦截。
- Modify: `client/hall.html` — 增加 `#workshopNav`，工坊页改成左右浏览，去掉旧三栏页签。
- Modify: `client/js/modules/generals.js` — 打开工坊页时显示 `#workshopNav`，回大厅或其他页时隐藏。
- Modify: `client/css/style.css` — 工坊左右布局、导航按钮、选中卡片、预览区。
- Modify: `client/js/modules/workshop.js` — 默认公共仓库、三个导航按钮、返回顺序、第一张自动预览。

---

### Task 1: 先写会失败的工坊浏览测试

**Files:**
- Modify: `client/js/workshopEntry.test.js`
- Test: `client/js/workshopEntry.test.js`

**Interfaces:**
- Consumes: 现有 `client/hall.html`、`client/m/hall.html`、`client/js/modules/workshop.js`、`client/js/modules/generals.js`
- Produces: 测试名 `电脑工坊默认公共仓库，导航有我的新建收藏`、`工坊脚本默认拉公共仓库并预览第一张`、`手机工坊入口仍提示到电脑打开`

- [ ] **Step 1: Write the failing test**

把 `client/js/workshopEntry.test.js` 里第一个测试改成：

```javascript
test('设置页有创意工坊按钮，大厅有工坊页', () => {
  const html = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  assert.match(html, /id="workshopOpenBtn"/);
  assert.match(html, /创意工坊/);
  assert.match(html, /id="workshopPage"/);
});
```

在文件末尾追加：

```javascript
test('电脑工坊默认公共仓库，导航有我的新建收藏', () => {
  const html = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const nav = html.slice(html.indexOf('id="workshopNav"'), html.indexOf('id="hallPageBackWrap"'));
  const page = html.slice(html.indexOf('id="workshopPage"'), html.indexOf('id="roomPickerHint"'));
  assert.match(html, /id="workshopNav"/);
  assert.match(nav, /id="workshopMineBtn"[^>]*>我的</);
  assert.match(nav, /id="workshopNewBtn"[^>]*>新建</);
  assert.match(nav, /id="workshopFavoritesBtn"[^>]*>收藏</);
  assert.match(page, /id="workshopBrowse"/);
  assert.match(page, /id="workshopList"/);
  assert.match(page, /id="workshopPreview"/);
  assert.match(page, /id="workshopFavoriteBtn"/);
  assert.match(page, /id="workshopUnfavoriteBtn"/);
  assert.doesNotMatch(html, /我的地图/);
  assert.doesNotMatch(html, /公共仓库/);
  assert.doesNotMatch(html, /我的收藏/);
  assert.doesNotMatch(page, /workshop-tab/);
});

test('工坊脚本默认拉公共仓库并预览第一张', () => {
  const js = fs.readFileSync(new URL('./modules/workshop.js', import.meta.url), 'utf8');
  const generals = fs.readFileSync(new URL('./modules/generals.js', import.meta.url), 'utf8');
  assert.match(js, /tab = 'warehouse'/);
  assert.match(js, /\/api\/workshop\/warehouse/);
  assert.match(js, /openRow\(browseRows\[0\]/);
  assert.match(js, /workshopMineBtn/);
  assert.match(js, /workshopFavoritesBtn/);
  assert.match(js, /workshopNewBtn/);
  assert.match(generals, /workshopNav/);
  assert.match(generals, /id !== 'workshopPage'|id === 'workshopPage'/);
});

test('手机工坊入口仍提示到电脑打开', () => {
  const js = fs.readFileSync(new URL('./modules/workshop.js', import.meta.url), 'utf8');
  const mobile = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  assert.match(js, /请到电脑打开创意工坊/);
  assert.match(mobile, /我的地图/);
  assert.match(mobile, /公共仓库/);
  assert.match(mobile, /我的收藏/);
  assert.doesNotMatch(mobile, /id="workshopNav"/);
});
```

保留原来的 `创建房间弹窗有游戏地图选择` 和 `公共仓库和收藏可以预览地图`。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/js/workshopEntry.test.js`

Expected: FAIL。`电脑工坊默认公共仓库，导航有我的新建收藏` 找不到 `id="workshopNav"`。

- [ ] **Step 3: Commit**

不提交。

---

### Task 2: 电脑大厅加上导航按钮和左右浏览骨架

**Files:**
- Modify: `client/hall.html:871-879`
- Modify: `client/hall.html:1067-1086`
- Modify: `client/js/modules/generals.js:86-104`
- Test: `client/js/workshopEntry.test.js`

**Interfaces:**
- Consumes: Task 1 的 HTML 断言
- Produces: `#workshopNav`、`#workshopMineBtn`、`#workshopNewBtn`、`#workshopFavoritesBtn`、`#workshopBrowse`；`openPage` / `showHallHome` 切换 `#workshopNav.hidden`

- [ ] **Step 1: Confirm the test still fails**

Run: `node --test client/js/workshopEntry.test.js`

Expected: FAIL，仍然找不到 `id="workshopNav"`。

- [ ] **Step 2: Write minimal implementation**

在 `client/hall.html` 的 `#shopPremiumNav` 和 `#hallPageBackWrap` 之间插入：

```html
                <div id="workshopNav" class="workshop-nav" hidden>
                  <button id="workshopMineBtn" class="hall-menu-btn" type="button">我的</button>
                  <button id="workshopNewBtn" class="hall-menu-btn" type="button">新建</button>
                  <button id="workshopFavoritesBtn" class="hall-menu-btn" type="button">收藏</button>
                </div>
```

把电脑 `client/hall.html` 里 `#workshopPage` 从开头到 `<div id="workshopEditor"` 之前替换成：

```html
              <section id="workshopPage" class="hall-page" hidden>
                <div class="workshop-toolbar">
                  <button id="workshopSaveBtn" class="hall-menu-btn" type="button" hidden>保存</button>
                  <button id="workshopPublishBtn" class="hall-menu-btn" type="button" hidden>发布</button>
                  <button id="workshopUnpublishBtn" class="hall-menu-btn" type="button" hidden>下架</button>
                  <button id="workshopDeleteBtn" class="hall-menu-btn" type="button" hidden>删除</button>
                  <button id="workshopCloseEditorBtn" class="hall-menu-btn" type="button" hidden>返回列表</button>
                </div>
                <p id="workshopStatus" class="hall-page-note"></p>
                <div id="workshopBrowse" class="workshop-browse">
                  <div id="workshopList" class="workshop-list"></div>
                  <div class="workshop-preview-pane">
                    <canvas id="workshopPreview" class="workshop-preview" width="320" height="180" hidden></canvas>
                    <button id="workshopFavoriteBtn" class="hall-menu-btn" type="button" hidden>收藏</button>
                    <button id="workshopUnfavoriteBtn" class="hall-menu-btn" type="button" hidden>取消收藏</button>
                  </div>
                </div>
                <div id="workshopEditor" class="workshop-editor" hidden>
```

编辑器内部其余节点不动。不要改 `client/m/hall.html`。

在 `client/js/modules/generals.js` 的 `showHallHome` 里，`shopPremiumNav` 隐藏之后加上：

```javascript
  const workshopNav = el('workshopNav');
  if (workshopNav) workshopNav.hidden = true;
```

在 `openPage` 里，`shopPremiumNav` 那两行之后加上：

```javascript
  const workshopNav = el('workshopNav');
  if (workshopNav) workshopNav.hidden = id !== 'workshopPage';
```

- [ ] **Step 3: Run test to verify HTML and generals assertions**

Run: `node --test client/js/workshopEntry.test.js`

Expected: `电脑工坊默认公共仓库，导航有我的新建收藏` PASS。`工坊脚本默认拉公共仓库并预览第一张` 仍 FAIL，因为 `workshop.js` 还没改。`generals.js` 相关断言应已通过。

- [ ] **Step 4: Commit**

不提交。

---

### Task 3: 工坊左右布局样式

**Files:**
- Modify: `client/css/style.css:18965-19018`
- Test: `client/js/workshopEntry.test.js`

**Interfaces:**
- Consumes: Task 2 的 `#workshopNav`、`#workshopBrowse`
- Produces: `.workshop-nav`、`.workshop-browse`、`.workshop-preview-pane`、`.workshop-card.active`、`#workshopBrowse.is-mine`

- [ ] **Step 1: Add a failing CSS assertion**

在 `client/js/workshopEntry.test.js` 末尾追加：

```javascript
test('电脑工坊是左列表右预览', () => {
  const css = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.workshop-nav\s*\{[^}]*display:\s*flex/);
  assert.match(css, /\.workshop-browse\s*\{[^}]*grid-template-columns:\s*minmax\(240px,\s*320px\)\s+minmax\(0,\s*1fr\)/);
  assert.match(css, /#workshopBrowse\.is-mine\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(css, /\.workshop-card\.active/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/js/workshopEntry.test.js`

Expected: FAIL，`电脑工坊是左列表右预览` 找不到 `.workshop-browse` 的两列网格。

- [ ] **Step 3: Write minimal implementation**

把 `client/css/style.css` 里现有 `.workshop-tabs` 到 `.workshop-preview[hidden]` 这一段换成：

```css
.workshop-nav {
  display: flex;
  align-items: center;
  gap: 8px;
}
.workshop-nav[hidden] { display: none; }
.workshop-nav .hall-menu-btn.active {
  border-color: #3fe0c8;
  color: #fff;
}
.workshop-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.workshop-browse {
  display: grid;
  grid-template-columns: minmax(240px, 320px) minmax(0, 1fr);
  gap: 12px;
  flex: 1 1 auto;
  min-height: 0;
}
.workshop-browse[hidden] { display: none; }
#workshopBrowse.is-mine {
  grid-template-columns: minmax(0, 1fr);
}
#workshopBrowse.is-mine .workshop-preview-pane { display: none; }
.workshop-card {
  border: 1px solid rgba(63, 224, 200, 0.28);
  background: rgba(8, 18, 17, 0.72);
  color: #d7ece8;
  padding: 8px 12px;
  cursor: pointer;
}
.workshop-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  overflow: auto;
  min-height: 0;
}
.workshop-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  text-align: left;
}
.workshop-card.active {
  border-color: #3fe0c8;
  color: #fff;
}
.workshop-preview-pane {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  min-height: 0;
}
.workshop-preview {
  display: block;
  width: 100%;
  flex: 1 1 auto;
  min-height: 280px;
  border: 1px solid rgba(63, 224, 200, 0.28);
  background: #08110f;
}
.workshop-preview[hidden] { display: none; }
```

保留后面的 `.workshop-editor` 规则。`.workshop-list[hidden]` 若还在，改成同时覆盖 `#workshopBrowse[hidden]` 已由上面处理。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test client/js/workshopEntry.test.js`

Expected: `电脑工坊是左列表右预览` PASS。工坊脚本测试仍 FAIL。

- [ ] **Step 5: Commit**

不提交。

---

### Task 4: 工坊脚本改成默认公共仓库和三个导航按钮

**Files:**
- Modify: `client/js/modules/workshop.js`
- Test: `client/js/workshopEntry.test.js`

**Interfaces:**
- Consumes: `#workshopNav`、`#workshopMineBtn`、`#workshopNewBtn`、`#workshopFavoritesBtn`、`#workshopBrowse`、现有 `/api/workshop/*`
- Produces: 默认 `tab = 'warehouse'`；`openRow(rows[0], tab)`；返回顺序为编辑器 → 我的列表，我的/收藏 → 公共仓库，公共仓库 → 设置

- [ ] **Step 1: Confirm the script test still fails**

Run: `node --test client/js/workshopEntry.test.js`

Expected: FAIL，`工坊脚本默认拉公共仓库并预览第一张` 找不到 `tab = 'warehouse'` 或 `openRow(browseRows[0]`。

- [ ] **Step 2: Write minimal implementation**

改 `client/js/modules/workshop.js`：

1. 把 `let tab = 'mine';` 改成 `let tab = 'warehouse';`，并增加 `let browseRows = [];`。

2. 把 `showListChrome` 换成：

```javascript
function paintNav() {
  el('workshopMineBtn')?.classList.toggle('active', tab === 'mine');
  el('workshopFavoritesBtn')?.classList.toggle('active', tab === 'favorites');
}

function showListChrome(editing) {
  const browse = el('workshopBrowse');
  if (browse) {
    browse.hidden = !!editing;
    browse.classList.toggle('is-mine', tab === 'mine');
  }
  el('workshopList').hidden = !!editing;
  el('workshopPreview').hidden = true;
  el('workshopEditor').hidden = !editing;
  el('workshopSaveBtn').hidden = !editing || tab !== 'mine';
  el('workshopPublishBtn').hidden = !editing || tab !== 'mine';
  el('workshopUnpublishBtn').hidden = !editing || tab !== 'mine' || !(currentDraft && currentDraft.listed);
  el('workshopDeleteBtn').hidden = !editing || tab !== 'mine';
  el('workshopFavoriteBtn').hidden = editing || tab !== 'warehouse' || !currentWarehouse;
  el('workshopUnfavoriteBtn').hidden = editing || tab !== 'favorites' || !currentFavorite;
  el('workshopCloseEditorBtn').hidden = !editing;
  paintNav();
}
```

`#workshopNewBtn` 不再由 `showListChrome` 隐藏。

3. `renderList` 给当前预览行加 `active`。仓库用 `row.draftId`，收藏用 `row.id`：

```javascript
function rowKey(row, kind) {
  if (kind === 'warehouse') return String(row.draftId || '');
  return String(row.id || '');
}

function currentKey(kind) {
  if (kind === 'warehouse') return currentWarehouse ? String(currentWarehouse.draftId || '') : '';
  if (kind === 'favorites') return currentFavorite ? String(currentFavorite.id || '') : '';
  return '';
}
```

在创建卡片后：

```javascript
    if (rowKey(row, kind) && rowKey(row, kind) === currentKey(kind)) card.classList.add('active');
```

4. 把 `loadTab` 换成：

```javascript
async function loadTab() {
  currentDraft = null;
  currentWarehouse = null;
  currentFavorite = null;
  browseRows = [];
  showListChrome(false);
  try {
    if (tab === 'mine') {
      const data = await workshopFetch(`/api/workshop/mine?${tokenQuery()}`);
      mineRows = Array.isArray(data.maps) ? data.maps : [];
      browseRows = mineRows;
      renderList(mineRows, 'mine');
    } else if (tab === 'warehouse') {
      const data = await workshopFetch(`/api/workshop/warehouse?${tokenQuery()}`);
      browseRows = Array.isArray(data.maps) ? data.maps : [];
      renderList(browseRows, 'warehouse');
    } else {
      const data = await workshopFetch(`/api/workshop/favorites?${tokenQuery()}`);
      browseRows = Array.isArray(data.maps) ? data.maps : [];
      renderList(browseRows, 'favorites');
    }
    setStatus('');
    if ((tab === 'warehouse' || tab === 'favorites') && browseRows.length) {
      await openRow(browseRows[0], tab);
      renderList(browseRows, tab);
    }
  } catch (err) {
    setStatus(err.message || '加载失败');
  }
}
```

5. `openRow` 在仓库和收藏分支里继续 `drawWorkshopPreview`，并在预览后调用 `renderList(browseRows, kind)` 以刷新选中态。仓库分支保持请求 `/api/workshop/warehouse/${draftId}`。收藏分支继续用列表里的副本。

6. `createDraft` 成功后仍 `tab = 'mine'` 并打开编辑器。

7. `deleteDraft` 成功后 `tab = 'mine'` 再 `loadTab()`。`unfavoriteCurrent` 成功后留在 `favorites` 再 `loadTab()`。

8. 把 `initWorkshop` 换成：

```javascript
function closeEditorToMine() {
  currentDraft = null;
  tab = 'mine';
  loadTab();
}

function showWarehouse() {
  currentDraft = null;
  tab = 'warehouse';
  loadTab();
}

export function initWorkshop() {
  el('workshopOpenBtn')?.addEventListener('click', () => {
    if (location.pathname.startsWith('/m/')) {
      showGameToast('请到电脑打开创意工坊');
      return;
    }
    openPage('workshopPage');
    tab = 'warehouse';
    loadTab();
  });
  el('workshopMineBtn')?.addEventListener('click', () => {
    if (tab === 'mine' && el('workshopEditor')?.hidden) {
      showWarehouse();
      return;
    }
    currentDraft = null;
    tab = 'mine';
    loadTab();
  });
  el('workshopFavoritesBtn')?.addEventListener('click', () => {
    if (tab === 'favorites' && el('workshopEditor')?.hidden) {
      showWarehouse();
      return;
    }
    currentDraft = null;
    tab = 'favorites';
    loadTab();
  });
  el('workshopNewBtn')?.addEventListener('click', () => createDraft());
  el('workshopSaveBtn')?.addEventListener('click', () => saveDraft());
  el('workshopPublishBtn')?.addEventListener('click', () => publishDraft());
  el('workshopUnpublishBtn')?.addEventListener('click', () => unpublishDraft());
  el('workshopDeleteBtn')?.addEventListener('click', () => deleteDraft());
  el('workshopFavoriteBtn')?.addEventListener('click', () => favoriteCurrent());
  el('workshopUnfavoriteBtn')?.addEventListener('click', () => unfavoriteCurrent());
  el('workshopCloseEditorBtn')?.addEventListener('click', () => closeEditorToMine());
  el('hallPageBack')?.addEventListener('click', (event) => {
    const page = el('workshopPage');
    if (!page || page.hidden) return;
    event.stopImmediatePropagation();
    if (el('workshopEditor') && !el('workshopEditor').hidden) {
      closeEditorToMine();
      return;
    }
    if (tab !== 'warehouse') {
      showWarehouse();
      return;
    }
    openPage('settingsPage');
  }, true);
}
```

删掉 `.workshop-tab` 的点击绑定。编辑器打开时点「我的」走上面的 `workshopMineBtn` 分支：因为编辑器未隐藏条件不成立，会 `tab = 'mine'` 并 `loadTab()`，从而关掉编辑器。点「收藏」同理进入收藏。点「新建」仍走 `createDraft()`。

- [ ] **Step 3: Run test to verify it passes**

Run: `node --test client/js/workshopEntry.test.js`

Expected: PASS，全部工坊入口测试通过。

- [ ] **Step 4: Commit**

不提交。

---

### Task 5: 浏览器确认电脑工坊浏览

**Files:**
- Test: 本地服务 `http://127.0.0.1:3000/hall`

**Interfaces:**
- Consumes: Task 2–4 完成后的电脑大厅
- Produces: 浏览路径的人工确认结果

- [ ] **Step 1: Open the PC hall**

打开 `http://127.0.0.1:3000/login?client=pc`，登录后进游戏大厅。若本地服务没在跑，先确认 `http://127.0.0.1:3000/api/health` 可访问。

- [ ] **Step 2: Walk the workshop browse path**

1. 设置 → 创意工坊。页眉是「创意工坊」，右侧依次是「我的」「新建」「收藏」「返回」。主体是左列表右预览。有仓库地图时第一张已预览。
2. 点左侧另一张，右侧预览跟着换。点「收藏」，状态变成已收藏。
3. 点「收藏」导航，左侧换成收藏列表，右侧预览第一张，下方是「取消收藏」。再点「收藏」，回到公共仓库。
4. 点「我的」，左侧是自己的稿，没有右侧预览。点一张进入编辑器。点「返回」回到「我的」列表。再点「返回」回到公共仓库。再点「返回」回到设置。
5. 再进工坊，点「新建」，输入名称后进入编辑器。导航三个按钮仍在。
6. 用手机地址 `http://127.0.0.1:3000/login?client=mobile` 进设置，点创意工坊，仍提示「请到电脑打开创意工坊」。

- [ ] **Step 3: Fix anything the walkthrough finds, then re-run**

Run: `node --test client/js/workshopEntry.test.js`

Expected: PASS。

- [ ] **Step 4: Commit**

不提交。
