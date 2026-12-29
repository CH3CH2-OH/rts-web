# 管理后台引导配置：分类子标签、折叠、排序和搜索 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 管理后台「引导配置」按分类子标签编辑条目，条目默认折叠，可上移下移分类和条目，并能搜索分类、条目、下划线黄字后跳转展开。

**Architecture:** 搜索、排序、空名称文案放在 `client/js/guideAdminUi.js`，方便单测。`client/admin/admin.js` 只负责页面状态和重绘。保存仍走现有 `PUT /api/guide`，`catalog` 与各分类 `entries` 的数组顺序就是大厅指引页顺序。大厅指引页不改。

**Tech Stack:** 现有管理后台 HTML/CSS/JS、`node:test`。

## Global Constraints

- 规格是 `docs/superpowers/specs/2026-12-29-admin-guide-config-tabs-design.md`。
- 只改管理后台「引导配置」。不改大厅指引页的布局和搜索。不改下划线黄字的保存格式。不改演示图片、演示视频的上传规则。
- 不把折叠状态、当前分类、搜索词写入服务器。
- 分类名直接用作子标签文字。分类名为空时显示「未命名分类」。条目标题为空时显示「未命名条目」。
- 条目默认折叠。点标题展开或收起。新加的条目默认展开。
- 分类和条目用上移、下移调整顺序。第一个不能再上移，最后一个不能再下移。
- 搜索框占位文字为「搜索分类、条目、下划线黄字」。匹配分类名、条目标题、条目正文、黄字名称、黄字解释。点结果跳转并展开。
- 保存接口仍是 `PUT /api/guide`，提交 `{ catalog, terms }`。
- 测试在 PowerShell 里一条一条跑，不把多个文件交给同一次 `node --test`。客户端测试工作目录是仓库根目录。服务端测试工作目录是 `server\`。
- 不提交，除非用户明确要求。
- 不更新测试服务器，除非用户明确要求。
- 重启只动这台电脑上的本地服务。
- 界面改完后，用浏览器打开本地服务管理后台核对引导配置页。

## File Structure

- Create: `client/js/guideAdminUi.js` — 空名称文案、数组上移下移、删除分类后的相邻下标、搜索分类/条目/黄字。
- Create: `client/js/guideAdminUi.test.js` — 上述纯函数的单测。
- Modify: `client/admin/index.html` — 搜索框、搜索结果区、分类子标签容器。
- Modify: `client/admin/admin.css` — 搜索结果、分类子标签、折叠条目行。
- Modify: `client/admin/admin.js` — 按当前分类重绘、折叠、排序、搜索跳转。
- Modify: `client/js/guidePageUi.test.js` — 后台页面结构和脚本关键字检查。
- Modify: `server/guideConfig.test.js` — 确认整理后仍保持提交数组顺序。

---

### Task 1: 引导配置后台的文案、排序和搜索函数

**Files:**
- Create: `client/js/guideAdminUi.js`
- Create: `client/js/guideAdminUi.test.js`

**Interfaces:**
- Consumes: 无
- Produces:
  - `guideAdminCatLabel(title) -> string`
  - `guideAdminEntryLabel(title) -> string`
  - `moveGuideAdminItem(list, index, delta) -> boolean`
  - `nextGuideCatIndexAfterRemove(oldLength, removedIndex) -> number`
  - `searchGuideAdmin(catalog, terms, query) -> { categories, entries, terms }`
    - `categories`: `{ id, title }[]`
    - `entries`: `{ categoryId, categoryTitle, id, title }[]`
    - `terms`: `{ name, desc }[]`

- [ ] **Step 1: Write the failing test**

创建 `client/js/guideAdminUi.test.js`：

```javascript
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  guideAdminCatLabel,
  guideAdminEntryLabel,
  moveGuideAdminItem,
  nextGuideCatIndexAfterRemove,
  searchGuideAdmin,
} from './guideAdminUi.js';

test('空分类名和空条目标题用固定文案', () => {
  assert.equal(guideAdminCatLabel(''), '未命名分类');
  assert.equal(guideAdminCatLabel('  大厅  '), '大厅');
  assert.equal(guideAdminEntryLabel(''), '未命名条目');
  assert.equal(guideAdminEntryLabel('占领城池'), '占领城池');
});

test('上移下移只在合法范围内交换相邻项', () => {
  const list = ['a', 'b', 'c'];
  assert.equal(moveGuideAdminItem(list, 0, -1), false);
  assert.deepEqual(list, ['a', 'b', 'c']);
  assert.equal(moveGuideAdminItem(list, 2, 1), false);
  assert.equal(moveGuideAdminItem(list, 1, -1), true);
  assert.deepEqual(list, ['b', 'a', 'c']);
  assert.equal(moveGuideAdminItem(list, 1, 1), true);
  assert.deepEqual(list, ['b', 'c', 'a']);
});

test('删除分类后优先切到后一个，没有后一个则切到前一个', () => {
  assert.equal(nextGuideCatIndexAfterRemove(1, 0), -1);
  assert.equal(nextGuideCatIndexAfterRemove(3, 0), 0);
  assert.equal(nextGuideCatIndexAfterRemove(3, 1), 1);
  assert.equal(nextGuideCatIndexAfterRemove(3, 2), 1);
});

test('搜索能命中分类名、条目标题、条目正文、黄字名称和黄字解释', () => {
  const catalog = [
    {
      id: 'hall',
      title: '大厅',
      entries: [
        { id: 'home', title: '游戏大厅', body: '登录后进入游戏大厅。' },
        { id: 'bag', title: '背包', body: '买到的物品会进入背包。' },
      ],
    },
    {
      id: 'city',
      title: '城池',
      entries: [
        { id: 'take', title: '占领城池', body: '打下后归自己。' },
      ],
    },
  ];
  const terms = {
    城池: '地图上可以占领的据点。',
    背包: '存放已获得道具的地方。',
  };
  assert.deepEqual(searchGuideAdmin(catalog, terms, ''), { categories: [], entries: [], terms: [] });
  assert.deepEqual(searchGuideAdmin(catalog, terms, '大厅').categories.map((row) => row.id), ['hall']);
  assert.deepEqual(searchGuideAdmin(catalog, terms, '占领').entries.map((row) => row.id), ['take']);
  assert.deepEqual(searchGuideAdmin(catalog, terms, '打下').entries.map((row) => row.id), ['take']);
  assert.deepEqual(searchGuideAdmin(catalog, terms, '据点').terms.map((row) => row.name), ['城池']);
  assert.deepEqual(searchGuideAdmin(catalog, terms, 'CITY').categories.map((row) => row.id), []);
  assert.equal(searchGuideAdmin(catalog, terms, '没有这个词').categories.length, 0);
  assert.equal(searchGuideAdmin(catalog, terms, '没有这个词').entries.length, 0);
  assert.equal(searchGuideAdmin(catalog, terms, '没有这个词').terms.length, 0);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/js/guideAdminUi.test.js`

Expected: FAIL，找不到 `./guideAdminUi.js` 或导出函数。

- [ ] **Step 3: Write minimal implementation**

创建 `client/js/guideAdminUi.js`：

```javascript
/** 管理后台引导配置：空名称文案、排序和搜索。 */

export function guideAdminCatLabel(title) {
  const text = String(title || '').trim();
  return text || '未命名分类';
}

export function guideAdminEntryLabel(title) {
  const text = String(title || '').trim();
  return text || '未命名条目';
}

export function moveGuideAdminItem(list, index, delta) {
  if (!Array.isArray(list)) return false;
  const from = Number(index);
  const step = Number(delta);
  const to = from + step;
  if (!Number.isInteger(from) || !Number.isInteger(step)) return false;
  if (from < 0 || from >= list.length || to < 0 || to >= list.length) return false;
  const [item] = list.splice(from, 1);
  list.splice(to, 0, item);
  return true;
}

export function nextGuideCatIndexAfterRemove(oldLength, removedIndex) {
  const length = Number(oldLength);
  const index = Number(removedIndex);
  const nextLength = length - 1;
  if (!Number.isInteger(length) || !Number.isInteger(index) || nextLength <= 0) return -1;
  if (index < nextLength) return index;
  return nextLength - 1;
}

function includesQuery(text, query) {
  return String(text || '').toLowerCase().includes(query);
}

export function searchGuideAdmin(catalog, terms, query) {
  const q = String(query || '').trim().toLowerCase();
  const empty = { categories: [], entries: [], terms: [] };
  if (!q) return empty;
  const categories = [];
  const entries = [];
  const termHits = [];
  for (const category of Array.isArray(catalog) ? catalog : []) {
    const catTitle = String(category && category.title || '');
    const catLabel = guideAdminCatLabel(catTitle);
    if (includesQuery(catTitle, q) || includesQuery(catLabel, q)) {
      categories.push({ id: category.id, title: catTitle });
    }
    for (const entry of Array.isArray(category && category.entries) ? category.entries : []) {
      const title = String(entry && entry.title || '');
      const body = String(entry && entry.body || '');
      const entryLabel = guideAdminEntryLabel(title);
      if (includesQuery(title, q) || includesQuery(body, q) || includesQuery(entryLabel, q)) {
        entries.push({
          categoryId: category.id,
          categoryTitle: catTitle,
          id: entry.id,
          title,
        });
      }
    }
  }
  const termSrc = terms && typeof terms === 'object' && !Array.isArray(terms) ? terms : {};
  for (const [name, desc] of Object.entries(termSrc)) {
    if (includesQuery(name, q) || includesQuery(desc, q)) {
      termHits.push({ name, desc: String(desc || '') });
    }
  }
  return { categories, entries, terms: termHits };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test client/js/guideAdminUi.test.js`

Expected: PASS，4 个测试通过。

---

### Task 2: 引导配置页加上搜索框和分类子标签骨架

**Files:**
- Modify: `client/admin/index.html`
- Modify: `client/admin/admin.css`
- Modify: `client/js/guidePageUi.test.js`

**Interfaces:**
- Consumes: 无
- Produces: 页面节点 `#guideAdminSearch`、`#guideAdminSearchResults`、`#guideAdminCatTabs`

- [ ] **Step 1: Write the failing test**

在 `client/js/guidePageUi.test.js` 末尾追加：

```javascript
test('管理后台引导配置有搜索框和分类子标签容器', () => {
  const adminHtml = read('../admin/index.html');
  const adminCss = read('../admin/admin.css');
  const pane = adminHtml.slice(adminHtml.indexOf('id="view-guideConfig"'), adminHtml.indexOf('id="view-version"'));
  assert.match(pane, /id="guideAdminSearch"/);
  assert.match(pane, /placeholder="搜索分类、条目、下划线黄字"/);
  assert.match(pane, /id="guideAdminSearchResults"/);
  assert.match(pane, /id="guideAdminCatTabs"/);
  assert.ok(pane.indexOf('id="guideAdminSearch"') < pane.indexOf('id="guideConfigTabs"'));
  assert.ok(pane.indexOf('id="guideAdminSearchResults"') < pane.indexOf('id="guideConfigTabs"'));
  assert.ok(pane.indexOf('id="guideConfigTabs"') < pane.indexOf('id="guideAdminCatTabs"'));
  assert.match(adminCss, /\.guide-admin-search-results\[hidden\]\s*\{[^}]*display:\s*none/);
  assert.match(adminCss, /\.guide-admin-cat-tabs/);
  assert.match(adminCss, /\.guide-admin-entry\.is-collapsed/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/js/guidePageUi.test.js`

Expected: FAIL，页面里还没有 `guideAdminSearch`。

- [ ] **Step 3: Write minimal implementation**

把 `client/admin/index.html` 里 `#view-guideConfig` 整段换成：

```html
    <section class="view" id="view-guideConfig" hidden>
      <div class="panel-head">
        <div>
          <h2>引导配置</h2>
          <label class="guide-admin-search">搜索
            <input id="guideAdminSearch" type="search" maxlength="40" placeholder="搜索分类、条目、下划线黄字" autocomplete="off" />
          </label>
          <div class="guide-admin-search-results" id="guideAdminSearchResults" hidden></div>
          <div class="admin-tabs" id="guideConfigTabs">
            <button class="admin-tab active" type="button" data-guide-tab="entries">条目</button>
            <button class="admin-tab" type="button" data-guide-tab="terms">下划线黄字</button>
          </div>
          <p class="hint">这里配置大厅「指引」页。条目包含分类、标题、演示图、演示视频和正文。条目可以不使用演示图片和演示视频。演示图片用 WEBP，演示视频用 MP4。正文里出现的下划线黄字会标成黄色并加下划线，悬浮或点击后显示解释。保存后玩家重新打开指引页即可看到。</p>
        </div>
        <div class="head-actions">
          <button class="btn ghost small" id="guideAddCategoryBtn" type="button">添加分类</button>
          <button class="btn ghost small" id="guideAddTermBtn" type="button">添加黄字</button>
          <button class="btn primary small" id="guideSaveBtn" type="button">保存</button>
        </div>
      </div>
      <p class="status-line" id="guideConfigStatus"></p>
      <div class="panel" id="guideEntriesPane">
        <div class="admin-tabs guide-admin-cat-tabs" id="guideAdminCatTabs"></div>
        <div class="guide-admin-list" id="guideAdminCatalog"></div>
      </div>
      <div class="panel" id="guideTermsPane" hidden>
        <div class="guide-admin-list" id="guideAdminTerms"></div>
      </div>
    </section>
```

在 `client/admin/admin.css` 的 `.guide-admin-term-name` 规则后面追加：

```css
.guide-admin-search { display: flex; flex-direction: column; gap: 4px; margin: 0 0 12px; font-size: 12px; color: var(--dim); max-width: 420px; }
.guide-admin-search input { width: 100%; }
.guide-admin-search-results {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0 0 12px;
  padding: 10px;
  border: 1px solid var(--border-dim);
  background: rgba(8, 16, 16, 0.45);
}
.guide-admin-search-results[hidden] { display: none; }
.guide-admin-search-group { display: flex; flex-direction: column; gap: 6px; }
.guide-admin-search-group h3 { margin: 0; font-size: 12px; color: var(--dim); font-weight: 600; }
.guide-admin-search-hit {
  display: block;
  width: 100%;
  text-align: left;
  padding: 6px 8px;
  border: 1px solid var(--border-dim);
  background: transparent;
  color: var(--text);
  font: inherit;
  cursor: pointer;
}
.guide-admin-cat-tabs { flex-wrap: wrap; max-width: 100%; }
.guide-admin-entry.is-collapsed .guide-admin-entry-body { display: none; }
.guide-admin-entry-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.guide-admin-entry-title { font-weight: 600; }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test client/js/guidePageUi.test.js`

Expected: PASS，原有指引页测试和新测试都通过。

---

### Task 3: 按分类子标签重绘，条目默认折叠，并可上移下移

**Files:**
- Modify: `client/admin/admin.js`
- Modify: `client/js/guidePageUi.test.js`

**Interfaces:**
- Consumes:
  - `guideAdminCatLabel`、`guideAdminEntryLabel`、`moveGuideAdminItem`、`nextGuideCatIndexAfterRemove` from `client/js/guideAdminUi.js`
  - `#guideAdminCatTabs`、`#guideAdminCatalog`
- Produces:
  - `guideAdminCatId`：当前分类 id
  - `guideAdminOpenEntries`：`Set`，当前展开的条目键，格式为 `` `${categoryId}:${entryId}` ``
  - `renderGuideAdmin()` 只绘制当前分类
  - 分类按钮「分类上移」「分类下移」，条目按钮「上移」「下移」

- [ ] **Step 1: Write the failing test**

在 `client/js/guidePageUi.test.js` 末尾追加：

```javascript
test('管理后台引导配置按分类子标签编辑，条目默认折叠，并可上移下移', () => {
  const adminJs = read('../admin/admin.js');
  assert.match(adminJs, /from '\.\.\/js\/guideAdminUi\.js'/);
  assert.match(adminJs, /guideAdminCatTabs/);
  assert.match(adminJs, /guideAdminCatLabel/);
  assert.match(adminJs, /guideAdminEntryLabel/);
  assert.match(adminJs, /guide-admin-entry is-collapsed|classList\.add\('is-collapsed'\)|is-collapsed/);
  assert.match(adminJs, /guideAdminOpenEntries/);
  assert.match(adminJs, /分类上移/);
  assert.match(adminJs, /分类下移/);
  assert.match(adminJs, /moveGuideAdminItem/);
  assert.match(adminJs, /nextGuideCatIndexAfterRemove/);
  assert.match(adminJs, /未命名分类|guideAdminCatLabel/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/js/guidePageUi.test.js`

Expected: FAIL，`admin.js` 还没有引用 `guideAdminUi.js`。

- [ ] **Step 3: Write minimal implementation**

在 `client/admin/admin.js` 现有 `markGuideTerms` 那一行后面增加：

```javascript
import {
  guideAdminCatLabel,
  guideAdminEntryLabel,
  moveGuideAdminItem,
  nextGuideCatIndexAfterRemove,
  searchGuideAdmin,
} from '../js/guideAdminUi.js';
```

把

```javascript
let guideCatalog = [];
let guideTerms = {};
let guideAdminTab = 'entries';
```

换成：

```javascript
let guideCatalog = [];
let guideTerms = {};
let guideAdminTab = 'entries';
let guideAdminCatId = '';
let guideAdminOpenEntries = new Set();
let guideAdminQuery = '';
```

新增这些辅助函数，放在 `setGuideAdminTab` 前面：

```javascript
function currentGuideAdminCategory() {
  if (!guideCatalog.length) {
    guideAdminCatId = '';
    return null;
  }
  const found = guideCatalog.find((category) => category.id === guideAdminCatId);
  if (found) return found;
  guideAdminCatId = guideCatalog[0].id;
  return guideCatalog[0];
}

function guideAdminEntryKey(categoryId, entryId) {
  return `${categoryId}:${entryId}`;
}

function resetGuideAdminUiState() {
  guideAdminOpenEntries = new Set();
  guideAdminQuery = '';
  const search = document.getElementById('guideAdminSearch');
  if (search) search.value = '';
}

function guideAdminMoveButton(label, disabled, onClick) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn ghost small';
  btn.textContent = label;
  btn.disabled = disabled;
  btn.addEventListener('click', onClick);
  return btn;
}
```

把整个 `renderGuideAdmin` 换成下面这一版。条目展开后的图片、视频、正文编辑逻辑保持现在的上传和预览行为，只是放进 `.guide-admin-entry-body`，并受折叠控制：

```javascript
function renderGuideAdmin() {
  const catalogRoot = document.getElementById('guideAdminCatalog');
  const termsRoot = document.getElementById('guideAdminTerms');
  const catTabs = document.getElementById('guideAdminCatTabs');
  const category = currentGuideAdminCategory();
  if (catTabs) {
    catTabs.replaceChildren();
    guideCatalog.forEach((item) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `admin-tab${item.id === guideAdminCatId ? ' active' : ''}`;
      btn.dataset.guideCat = item.id;
      btn.textContent = guideAdminCatLabel(item.title);
      btn.addEventListener('click', () => {
        guideAdminCatId = item.id;
        renderGuideAdmin();
      });
      catTabs.append(btn);
    });
  }
  if (catalogRoot) {
    catalogRoot.replaceChildren();
    if (category) {
      const catIndex = guideCatalog.findIndex((item) => item.id === category.id);
      const box = document.createElement('section');
      box.className = 'guide-admin-cat';
      const title = document.createElement('input');
      title.value = category.title || '';
      title.maxLength = 20;
      title.addEventListener('input', () => {
        category.title = title.value;
        const tab = catTabs && catTabs.querySelector(`[data-guide-cat="${category.id}"]`);
        if (tab) tab.textContent = guideAdminCatLabel(category.title);
      });
      const addEntry = document.createElement('button');
      addEntry.type = 'button';
      addEntry.className = 'btn ghost small';
      addEntry.textContent = '添加条目';
      addEntry.addEventListener('click', () => {
        category.entries = Array.isArray(category.entries) ? category.entries : [];
        const id = `entry-${Date.now()}`;
        category.entries.push({ id, title: '', image: '', video: '', body: '' });
        guideAdminOpenEntries.add(guideAdminEntryKey(category.id, id));
        renderGuideAdmin();
      });
      const removeCat = document.createElement('button');
      removeCat.type = 'button';
      removeCat.className = 'btn ghost small';
      removeCat.textContent = '删除分类';
      removeCat.addEventListener('click', () => {
        const nextIndex = nextGuideCatIndexAfterRemove(guideCatalog.length, catIndex);
        guideCatalog.splice(catIndex, 1);
        guideAdminCatId = nextIndex >= 0 && guideCatalog[nextIndex] ? guideCatalog[nextIndex].id : '';
        renderGuideAdmin();
      });
      const moveCatUp = guideAdminMoveButton('分类上移', catIndex <= 0, () => {
        if (!moveGuideAdminItem(guideCatalog, catIndex, -1)) return;
        renderGuideAdmin();
      });
      const moveCatDown = guideAdminMoveButton('分类下移', catIndex >= guideCatalog.length - 1, () => {
        if (!moveGuideAdminItem(guideCatalog, catIndex, 1)) return;
        renderGuideAdmin();
      });
      const head = document.createElement('div');
      head.className = 'guide-admin-row';
      const actions = document.createElement('div');
      actions.className = 'guide-admin-actions';
      actions.append(addEntry, removeCat, moveCatUp, moveCatDown);
      head.append(guideField('分类名称', title), actions);
      box.append(head);
      (category.entries || []).forEach((entry, entryIndex) => {
        const entryKey = guideAdminEntryKey(category.id, entry.id);
        const open = guideAdminOpenEntries.has(entryKey);
        const card = document.createElement('div');
        card.className = `guide-admin-entry${open ? '' : ' is-collapsed'}`;
        card.dataset.guideEntry = entry.id;
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'guide-admin-entry-toggle';
        const toggleTitle = document.createElement('span');
        toggleTitle.className = 'guide-admin-entry-title';
        toggleTitle.textContent = guideAdminEntryLabel(entry.title);
        toggle.append(toggleTitle);
        toggle.addEventListener('click', () => {
          if (guideAdminOpenEntries.has(entryKey)) guideAdminOpenEntries.delete(entryKey);
          else guideAdminOpenEntries.add(entryKey);
          renderGuideAdmin();
        });
        const moveUp = guideAdminMoveButton('上移', entryIndex <= 0, () => {
          if (!moveGuideAdminItem(category.entries, entryIndex, -1)) return;
          renderGuideAdmin();
        });
        const moveDown = guideAdminMoveButton('下移', entryIndex >= category.entries.length - 1, () => {
          if (!moveGuideAdminItem(category.entries, entryIndex, 1)) return;
          renderGuideAdmin();
        });
        const removeEntry = document.createElement('button');
        removeEntry.type = 'button';
        removeEntry.className = 'btn ghost small';
        removeEntry.textContent = '删除条目';
        removeEntry.addEventListener('click', () => {
          category.entries.splice(entryIndex, 1);
          guideAdminOpenEntries.delete(entryKey);
          renderGuideAdmin();
        });
        const collapsedActions = document.createElement('div');
        collapsedActions.className = 'guide-admin-actions';
        collapsedActions.append(moveUp, moveDown, removeEntry);
        const top = document.createElement('div');
        top.className = 'guide-admin-row';
        top.append(toggle, collapsedActions);
        const bodyWrap = document.createElement('div');
        bodyWrap.className = 'guide-admin-entry-body';
        const entryTitle = document.createElement('input');
        entryTitle.value = entry.title || '';
        entryTitle.maxLength = 40;
        entryTitle.addEventListener('input', () => {
          entry.title = entryTitle.value;
          toggleTitle.textContent = guideAdminEntryLabel(entry.title);
        });
        const preview = document.createElement('img');
        preview.className = 'guide-admin-preview';
        preview.alt = '';
        preview.hidden = !entry.image;
        if (entry.image) preview.src = entry.image;
        const file = document.createElement('input');
        file.type = 'file';
        file.accept = 'image/webp,.webp';
        const removeImage = document.createElement('button');
        removeImage.type = 'button';
        removeImage.className = 'btn ghost small';
        removeImage.textContent = '删除演示图片';
        removeImage.disabled = !entry.image;
        const videoPreview = document.createElement('video');
        videoPreview.className = 'guide-admin-preview';
        videoPreview.muted = true;
        videoPreview.playsInline = true;
        videoPreview.preload = 'metadata';
        videoPreview.controls = false;
        videoPreview.hidden = !entry.video;
        if (entry.image) videoPreview.poster = entry.image;
        if (entry.video) {
          videoPreview.src = entry.video;
          videoPreview.addEventListener('loadeddata', () => {
            videoPreview.pause();
            try { videoPreview.currentTime = 0.01; } catch { /* 首帧未就绪时保持暂停 */ }
          }, { once: true });
        }
        const paintGuideAdminImage = () => {
          preview.hidden = !entry.image;
          if (entry.image) preview.src = entry.image;
          else preview.removeAttribute('src');
          if (entry.image && entry.video) videoPreview.poster = entry.image;
          else videoPreview.removeAttribute('poster');
          removeImage.disabled = !entry.image;
        };
        file.addEventListener('change', async () => {
          const picked = file.files && file.files[0];
          if (!picked) return;
          const status = document.getElementById('guideConfigStatus');
          try {
            if (picked.type && picked.type !== 'image/webp') throw new Error('演示图片请上传 WEBP');
            if (!/\.webp$/i.test(picked.name || '')) throw new Error('演示图片请上传 WEBP');
            let dataUrl = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result || ''));
              reader.onerror = () => reject(new Error('图片读取失败'));
              reader.readAsDataURL(picked);
            });
            dataUrl = dataUrl.replace(/^data:[^;]+/, 'data:image/webp');
            const data = await api('/guide/image', {
              method: 'POST',
              body: JSON.stringify({ dataUrl }),
            });
            entry.image = data.url || '';
            paintGuideAdminImage();
            if (status) status.textContent = '图片已上传，记得保存配置';
          } catch (err) {
            if (status) status.textContent = err.message || '图片上传失败';
            toast(err.message, 'error');
          }
        });
        removeImage.addEventListener('click', () => {
          entry.image = '';
          file.value = '';
          paintGuideAdminImage();
          const status = document.getElementById('guideConfigStatus');
          if (status) status.textContent = '演示图片已删除，记得保存配置';
        });
        const videoFile = document.createElement('input');
        videoFile.type = 'file';
        videoFile.accept = 'video/mp4,.mp4';
        const removeVideo = document.createElement('button');
        removeVideo.type = 'button';
        removeVideo.className = 'btn ghost small';
        removeVideo.textContent = '删除演示视频';
        removeVideo.disabled = !entry.video;
        const paintGuideAdminVideo = () => {
          videoPreview.hidden = !entry.video;
          if (entry.video) {
            videoPreview.src = entry.video;
            videoPreview.addEventListener('loadeddata', () => {
              videoPreview.pause();
              try { videoPreview.currentTime = 0.01; } catch { /* 首帧未就绪时保持暂停 */ }
            }, { once: true });
            if (entry.image) videoPreview.poster = entry.image;
          } else {
            videoPreview.pause();
            videoPreview.removeAttribute('src');
            videoPreview.removeAttribute('poster');
            videoPreview.load();
          }
          removeVideo.disabled = !entry.video;
        };
        videoFile.addEventListener('change', async () => {
          const picked = videoFile.files && videoFile.files[0];
          if (!picked) return;
          const status = document.getElementById('guideConfigStatus');
          try {
            if (picked.type && picked.type !== 'video/mp4') throw new Error('演示视频请上传 MP4');
            if (!/\.mp4$/i.test(picked.name || '')) throw new Error('演示视频请上传 MP4');
            let dataUrl = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result || ''));
              reader.onerror = () => reject(new Error('视频读取失败'));
              reader.readAsDataURL(picked);
            });
            dataUrl = dataUrl.replace(/^data:[^;]+/, 'data:video/mp4');
            const data = await api('/guide/video', {
              method: 'POST',
              body: JSON.stringify({ dataUrl }),
            });
            entry.video = data.url || '';
            paintGuideAdminVideo();
            if (status) status.textContent = '视频已上传，记得保存配置';
          } catch (err) {
            if (status) status.textContent = err.message || '视频上传失败';
            toast(err.message, 'error');
          }
        });
        removeVideo.addEventListener('click', () => {
          entry.video = '';
          videoFile.value = '';
          paintGuideAdminVideo();
          const status = document.getElementById('guideConfigStatus');
          if (status) status.textContent = '演示视频已删除，记得保存配置';
        });
        const body = document.createElement('textarea');
        body.value = entry.body || '';
        body.maxLength = 2000;
        const previewText = document.createElement('div');
        previewText.className = 'guide-admin-body-preview';
        const previewHint = document.createElement('p');
        previewHint.className = 'guide-admin-term-hint';
        const refreshPreview = () => {
          const hits = paintGuideAdminPreview(previewText, entry.body) || [];
          previewHint.textContent = hits.length
            ? `本条下划线黄字：${hits.join('、')}`
            : '本条正文里还没有下划线黄字。到「下划线黄字」页添加后，正文出现这些词就会标黄。';
        };
        body.addEventListener('input', () => {
          entry.body = body.value;
          refreshPreview();
        });
        refreshPreview();
        const row = document.createElement('div');
        row.className = 'guide-admin-row';
        row.append(
          guideField('条目标题', entryTitle),
          preview,
          guideField('演示图片', file),
          removeImage,
          videoPreview,
          guideField('演示视频', videoFile),
          removeVideo,
        );
        bodyWrap.append(row, guideField('条目内容', body), previewHint, previewText);
        card.append(top, bodyWrap);
        box.append(card);
      });
      catalogRoot.append(box);
    }
  }
  if (termsRoot) {
    termsRoot.replaceChildren();
    Object.keys(guideTerms).forEach((name) => {
      const row = document.createElement('div');
      row.className = 'guide-admin-term';
      row.dataset.guideTerm = name;
      const term = document.createElement('input');
      term.className = 'guide-admin-term-name';
      term.value = name;
      term.maxLength = 20;
      const desc = document.createElement('input');
      desc.value = guideTerms[name] || '';
      desc.maxLength = 200;
      desc.addEventListener('input', () => { guideTerms[term.value] = desc.value; });
      term.addEventListener('change', () => {
        const next = term.value.trim();
        const text = desc.value;
        delete guideTerms[name];
        if (next) guideTerms[next] = text;
        renderGuideAdmin();
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn ghost small';
      remove.textContent = '删除黄字';
      remove.addEventListener('click', () => {
        delete guideTerms[name];
        renderGuideAdmin();
      });
      const line = document.createElement('div');
      line.className = 'guide-admin-row';
      line.append(guideField('黄字', term), guideField('解释', desc), remove);
      row.append(line);
      termsRoot.append(row);
    });
  }
  setGuideAdminTab(guideAdminTab);
  paintGuideAdminSearch();
}
```

先放一个空的 `paintGuideAdminSearch`，Task 4 再填搜索结果：

```javascript
function paintGuideAdminSearch() {
  const root = document.getElementById('guideAdminSearchResults');
  if (!root) return;
  root.hidden = true;
  root.replaceChildren();
}
```

把 `loadGuideConfigAdmin` 成功读取后的处理改成：

```javascript
    guideCatalog = Array.isArray(data.catalog) ? data.catalog.map((category) => ({
      ...category,
      entries: Array.isArray(category.entries) ? category.entries.map((entry) => ({ ...entry })) : [],
    })) : [];
    guideTerms = data.terms && typeof data.terms === 'object' ? { ...data.terms } : {};
    resetGuideAdminUiState();
    guideAdminCatId = guideCatalog[0] ? guideCatalog[0].id : '';
    renderGuideAdmin();
```

把保存成功后的处理改成：

```javascript
    guideCatalog = Array.isArray(data.catalog) ? data.catalog : [];
    guideTerms = data.terms && typeof data.terms === 'object' ? { ...data.terms } : {};
    resetGuideAdminUiState();
    if (!guideCatalog.some((category) => category.id === guideAdminCatId)) {
      guideAdminCatId = guideCatalog[0] ? guideCatalog[0].id : '';
    }
    renderGuideAdmin();
```

把「添加分类」改成：

```javascript
document.getElementById('guideAddCategoryBtn')?.addEventListener('click', () => {
  const id = `cat-${Date.now()}`;
  guideCatalog.push({ id, title: '', entries: [] });
  guideAdminCatId = id;
  setGuideAdminTab('entries');
  renderGuideAdmin();
});
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test client/js/guideAdminUi.test.js`

Expected: PASS

Run: `node --test client/js/guidePageUi.test.js`

Expected: PASS。原测试「管理后台每个指引条目可以删除演示图片和演示视频」仍能匹配 `删除演示图片`、`删除演示视频`。

---

### Task 4: 搜索分类、条目、下划线黄字并跳转

**Files:**
- Modify: `client/admin/admin.js`
- Modify: `client/js/guidePageUi.test.js`

**Interfaces:**
- Consumes:
  - `searchGuideAdmin(catalog, terms, query)`
  - `#guideAdminSearch`、`#guideAdminSearchResults`
  - `guideAdminCatId`、`guideAdminOpenEntries`、`setGuideAdminTab`
- Produces:
  - `paintGuideAdminSearch()` 按查询绘制三组结果
  - 点分类结果：切到条目页并打开该分类
  - 点条目结果：切到条目页、打开所属分类、展开该条目
  - 点黄字结果：切到下划线黄字页并滚动到该黄字

- [ ] **Step 1: Write the failing test**

在 `client/js/guidePageUi.test.js` 末尾追加：

```javascript
test('管理后台引导配置能搜索分类、条目和下划线黄字，点结果会跳转', () => {
  const adminJs = read('../admin/admin.js');
  assert.match(adminJs, /searchGuideAdmin/);
  assert.match(adminJs, /guideAdminSearch/);
  assert.match(adminJs, /没有找到/);
  assert.match(adminJs, /guideAdminSearchResults/);
  assert.match(adminJs, /setGuideAdminTab\('terms'\)/);
  assert.match(adminJs, /guideAdminOpenEntries\.add/);
  assert.match(adminJs, /guideAdminEntryKey/);
  assert.match(adminJs, /scrollIntoView/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/js/guidePageUi.test.js`

Expected: FAIL，还没有 `没有找到` 或 `scrollIntoView`。

- [ ] **Step 3: Write minimal implementation**

把 Task 3 里的空 `paintGuideAdminSearch` 换成：

```javascript
function paintGuideAdminSearch() {
  const root = document.getElementById('guideAdminSearchResults');
  if (!root) return;
  const query = String(guideAdminQuery || '').trim();
  root.replaceChildren();
  if (!query) {
    root.hidden = true;
    return;
  }
  root.hidden = false;
  const hits = searchGuideAdmin(guideCatalog, guideTerms, query);
  const groups = [
    ['分类', hits.categories, (row) => {
      guideAdminCatId = row.id;
      setGuideAdminTab('entries');
      renderGuideAdmin();
    }, (row) => guideAdminCatLabel(row.title)],
    ['条目', hits.entries, (row) => {
      guideAdminCatId = row.categoryId;
      guideAdminOpenEntries.add(guideAdminEntryKey(row.categoryId, row.id));
      setGuideAdminTab('entries');
      renderGuideAdmin();
    }, (row) => `${guideAdminCatLabel(row.categoryTitle)} · ${guideAdminEntryLabel(row.title)}`],
    ['下划线黄字', hits.terms, (row) => {
      setGuideAdminTab('terms');
      renderGuideAdmin();
      const target = document.querySelector(`[data-guide-term="${CSS.escape(row.name)}"]`);
      if (target) target.scrollIntoView({ block: 'nearest' });
    }, (row) => row.name],
  ];
  let any = false;
  for (const [title, rows, onPick, labelOf] of groups) {
    if (!rows.length) continue;
    any = true;
    const group = document.createElement('section');
    group.className = 'guide-admin-search-group';
    const heading = document.createElement('h3');
    heading.textContent = title;
    group.append(heading);
    for (const row of rows) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'guide-admin-search-hit';
      btn.textContent = labelOf(row);
      btn.addEventListener('click', () => onPick(row));
      group.append(btn);
    }
    root.append(group);
  }
  if (!any) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = '没有找到';
    root.append(empty);
  }
}
```

在 `guideAddCategoryBtn` 监听前面加上：

```javascript
document.getElementById('guideAdminSearch')?.addEventListener('input', (event) => {
  guideAdminQuery = event.target.value || '';
  paintGuideAdminSearch();
});
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test client/js/guideAdminUi.test.js`

Expected: PASS

Run: `node --test client/js/guidePageUi.test.js`

Expected: PASS

---

### Task 5: 保存后仍保持分类和条目顺序

**Files:**
- Modify: `server/guideConfig.test.js`

**Interfaces:**
- Consumes: `normalizeGuideConfig`
- Produces: 测试确认整理后的 `catalog` 和 `entries` 顺序与提交顺序一致

- [ ] **Step 1: Write the failing test**

在 `server/guideConfig.test.js` 末尾追加：

```javascript
test('引导配置整理后仍保持分类和条目的提交顺序', () => {
  const config = normalizeGuideConfig({
    catalog: [
      {
        id: 'city',
        title: '城池',
        entries: [
          { id: 'take', title: '占领城池', body: '打下城池。' },
          { id: 'farm', title: '建造田地', body: '建造田地。' },
        ],
      },
      {
        id: 'hall',
        title: '大厅',
        entries: [
          { id: 'home', title: '游戏大厅', body: '进入大厅。' },
        ],
      },
    ],
    terms: {},
  });
  assert.deepEqual(config.catalog.map((row) => row.id), ['city', 'hall']);
  assert.deepEqual(config.catalog[0].entries.map((row) => row.id), ['take', 'farm']);
});
```

这条测试用来锁住现有行为。如果当前实现已经保持顺序，它会直接通过；若失败，再改 `normalizeGuideConfig`，不要重排数组。

- [ ] **Step 2: Run test**

在 `server` 目录运行：`node --test guideConfig.test.js`

Expected: PASS。若 FAIL，只修顺序被打乱的问题，然后重跑直到 PASS。

- [ ] **Step 3: Keep normalize order if the test already passes**

不改 `server/features/guide.js`，除非 Step 2 失败。失败时保证 `catalog` 和每个分类的 `entries` 仍按输入数组顺序 `push`。

- [ ] **Step 4: Re-run related tests**

在仓库根目录运行：`node --test client/js/guidePageUi.test.js`

Expected: PASS

在 `server` 目录运行：`node --test guideConfig.test.js`

Expected: PASS

---

### Task 6: 在本地管理后台核对引导配置页

**Files:**
- 不改新文件。只在浏览器里操作本地服务。

**Interfaces:**
- Consumes: 本地服务 `http://127.0.0.1:3000/admin/`
- Produces: 核对记录：分类子标签、折叠、排序、搜索跳转都可用

- [ ] **Step 1: Open the admin page**

打开 `http://127.0.0.1:3000/admin/`。用现有管理员账号登录。点左侧「引导配置」。

- [ ] **Step 2: Check category tabs and collapse**

确认「条目」下面出现分类子标签，文字是分类名。确认当前分类的条目默认只显示标题行。点标题后出现标题、演示图片、演示视频和正文。再点标题后收起。

- [ ] **Step 3: Check reorder and add category**

点「分类下移」，确认子标签顺序变化。点某条「下移」，确认条目顺序变化。点「添加分类」，确认出现新的「未命名分类」子标签，并切到该分类。不要点保存，除非本来就要留下这次排序。

- [ ] **Step 4: Check search jump**

在搜索框输入一个已有分类名，点分类结果，确认切到该分类。再搜一个条目标题，点条目结果，确认打开所属分类并展开该条目。再搜一个黄字，点结果，确认切到「下划线黄字」并能看到该黄字。清空搜索框，确认结果区消失。

- [ ] **Step 5: Check terms tab and player guide page stay usable**

切到「下划线黄字」，确认仍能看到黄字列表，「添加黄字」可用。打开游戏大厅「指引」页，确认仍是原来的左侧分类列表，没有被改成后台这套子标签。
