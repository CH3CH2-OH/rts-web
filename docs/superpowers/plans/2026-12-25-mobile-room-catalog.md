# 手机房间列表与创建房间 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 手机横屏打开房间列表、创建房间、查找房间、房间设置时，字和按钮按 `1920 × 1080` 放大；创建房间改成左右两栏，右边放大地图预览。电脑页仍用现在的上下排列。

**Architecture:** 只改手机大厅 `client/m/hall.html` 和 `client/m/css/mobile.css`。创建房间、查找房间、房间设置、房间列表继续用现有节点 id，共用 `client/js/modules/roomPicker.js`。地图预览仍由 `drawCreateRoomMap` 按 canvas 的 CSS 宽高来画。电脑 `client/hall.html`、`client/css/style.css` 不改。

**Tech Stack:** 现有手机大厅页、CSS、`node:test`。

## Global Constraints

- 规格是 `docs/superpowers/specs/2026-12-25-mobile-room-catalog-design.md`。
- 不改房间里的选主公界面。不改电脑的 `client/hall.html`、`client/css/style.css`。
- 不改创建、查找、进房、改设置的玩法和服务端。
- 不改 `1920 × 1080` 完整显示规则。不改安全区算法。
- 房间列表仍排 4 列。翻页和「创建房间」「快速加入」「查看房间」按钮高度大约 100 设计像素。
- 创建房间弹窗大约宽 1400 设计像素。查找房间、房间设置弹窗大约宽 900 设计像素。
- 界面称呼：游戏大厅、房间。
- 测试在 PowerShell 里一条一条跑，不把多个文件交给同一次 `node --test`。客户端测试工作目录是仓库根目录。
- 不提交，除非用户明确要求。
- 不更新测试服务器，除非用户明确要求。

## File Structure

- Modify: `client/js/mobilePagesUi.test.js` — 手机创建房间左右两栏、弹窗宽度、房间列表按钮高度；电脑创建房间仍是上下排列。
- Modify: `client/m/hall.html` — 创建房间弹窗拆成左栏表单、右栏预览。查找房间、房间设置只保留现有结构。
- Modify: `client/m/css/mobile.css` — 放大房间列表、创建房间、查找房间、房间设置。

---

### Task 1: 先写会失败的手机房间界面测试

**Files:**
- Modify: `client/js/mobilePagesUi.test.js`
- Test: `client/js/mobilePagesUi.test.js`

**Interfaces:**
- Consumes: 现有 `client/m/hall.html`、`client/hall.html`、`client/m/css/mobile.css`
- Produces: 测试名 `手机房间列表和创建房间按横屏放大，电脑创建房间不改`

- [ ] **Step 1: Write the failing test**

在 `client/js/mobilePagesUi.test.js` 末尾追加：

```javascript
test('手机房间列表和创建房间按横屏放大，电脑创建房间不改', () => {
  const mobileHall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const pcHall = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const mobileModal = mobileHall.slice(mobileHall.indexOf('id="createRoomModal"'), mobileHall.indexOf('id="gazeRateMask"'));
  const pcModal = pcHall.slice(pcHall.indexOf('id="createRoomModal"'), pcHall.indexOf('id="gazeRateMask"'));
  assert.match(mobileModal, /class="create-room-main"/);
  assert.match(mobileModal, /class="create-room-side"/);
  assert.match(mobileModal, /id="createRoomCapacity"/);
  assert.match(mobileModal, /id="createRoomMap"/);
  assert.match(mobileModal, /id="createRoomMapCanvas"/);
  assert.match(mobileModal, /id="createRoomConfirm"/);
  assert.doesNotMatch(pcModal, /class="create-room-main"/);
  assert.doesNotMatch(pcModal, /class="create-room-side"/);
  assert.match(css, /#mobileStage \.room-list\s*\{[^}]*grid-template-columns:\s*repeat\(4,/);
  assert.match(css, /#mobileStage \.room-catalog-foot \.hall-menu-btn\s*\{[^}]*height:\s*100px/);
  assert.match(css, /#mobileStage #createRoomModal \.create-room-card\s*\{[^}]*width:\s*min\(1400px/);
  assert.match(css, /#mobileStage #findRoomModal \.create-room-card\s*\{[^}]*width:\s*min\(900px/);
  assert.match(css, /#mobileStage #roomSettingsModal \.create-room-card\s*\{[^}]*width:\s*min\(900px/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test client/js/mobilePagesUi.test.js`

Expected: FAIL，`手机房间列表和创建房间按横屏放大，电脑创建房间不改` 找不到 `create-room-main`。

- [ ] **Step 3: Commit**

不提交。

---

### Task 2: 手机创建房间 HTML 改成左右两栏

**Files:**
- Modify: `client/m/hall.html:1405-1437`
- Test: `client/js/mobilePagesUi.test.js`

**Interfaces:**
- Consumes: 现有 id `createRoomTitle`、`createRoomCapacity`、`createRoomRuleField`、`createRoomRule`、`createRoomRuleNote`、`createRoomMap`、`createRoomMapNote`、`createRoomMapCanvas`、`createRoomMapEmpty`、`createRoomMapCaption`、`createRoomHint`、`createRoomCancel`、`createRoomConfirm`
- Produces: 手机创建房间弹窗内的 `.create-room-main`、`.create-room-side`

- [ ] **Step 1: Replace the mobile create-room modal body**

把 `client/m/hall.html` 里 `#createRoomModal` 整块换成：

```html
    <div id="createRoomModal" class="modal-mask hidden" role="dialog" aria-modal="true" aria-labelledby="createRoomTitle">
      <div class="modal-card create-room-card">
        <div class="create-room-main">
          <h2 id="createRoomTitle">创建房间</h2>
          <div class="create-room-field">
            <label for="createRoomCapacity">房间人数</label>
            <input id="createRoomCapacity" type="number" min="1" max="12" step="1" value="6" inputmode="numeric" />
            <span class="create-room-note">1–12 人，房主点「开始」时以当前在座且已准备的玩家开局</span>
          </div>
          <div class="create-room-field" id="createRoomRuleField" hidden>
            <label for="createRoomRule">游戏规则</label>
            <select id="createRoomRule"></select>
            <span id="createRoomRuleNote" class="create-room-note">可选择全部已保存规则</span>
          </div>
          <div class="create-room-field">
            <label for="createRoomMap">游戏地图</label>
            <select id="createRoomMap"></select>
            <span id="createRoomMapNote" class="create-room-note">可选官方地图、自己保存的地图和收藏的地图</span>
          </div>
          <p id="createRoomHint" class="profile-hint" aria-live="polite"></p>
          <div class="modal-actions">
            <button id="createRoomCancel" class="ghost" type="button">取消</button>
            <button id="createRoomConfirm" class="primary" type="button">创建并进入</button>
          </div>
        </div>
        <div class="create-room-side">
          <div class="create-room-map-field">
            <label>地图预览</label>
            <div class="create-room-map-preview">
              <canvas id="createRoomMapCanvas" aria-label="所选地图预览"></canvas>
              <span id="createRoomMapEmpty" class="create-room-map-empty hidden">暂无地图预览</span>
              <span id="createRoomMapCaption" class="create-room-map-caption"></span>
            </div>
          </div>
        </div>
      </div>
    </div>
```

不要改 `client/hall.html`。不要改查找房间、房间设置的字段顺序。

- [ ] **Step 2: Run test to verify HTML assertions pass and CSS assertions still fail**

Run: `node --test client/js/mobilePagesUi.test.js`

Expected: FAIL，还缺手机样式里的 `1400px`、`900px`、`height: 100px`。`create-room-main` 已经能匹配。

- [ ] **Step 3: Commit**

不提交。

---

### Task 3: 手机样式放大房间列表和三个弹窗

**Files:**
- Modify: `client/m/css/mobile.css`
- Test: `client/js/mobilePagesUi.test.js`

**Interfaces:**
- Consumes: Task 2 的 `.create-room-main`、`.create-room-side`
- Produces: 手机房间列表 4 列、底部按钮高 100、创建房间宽 1400、查找房间和房间设置宽 900

- [ ] **Step 1: Append mobile room catalog and dialog CSS**

在 `client/m/css/mobile.css` 末尾追加：

```css
#mobileStage .lobby-card.is-room-catalog > .lobby-head {
  height: 120px;
  min-height: 120px;
}

#mobileStage .lobby-card.is-room-catalog > .lobby-head::before {
  height: 120px;
}

#mobileStage .lobby-card.is-room-catalog #hallPageBack {
  width: 88px;
  height: 54px;
  min-width: 88px;
  min-height: 54px;
}

#mobileStage .lobby-card.is-room-catalog .lobby-title {
  padding-left: 120px;
}

#mobileStage .lobby-card.is-room-catalog #hallPageTitle {
  font-size: 48px;
}

#mobileStage .lobby-card.is-room-catalog #roomPicker {
  padding: 20px 40px 0;
}

#mobileStage .room-list {
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 20px;
  padding: 16px;
}

#mobileStage .room-pick-card {
  gap: 12px 16px;
  padding: 24px 22px;
  border-radius: 16px;
}

#mobileStage .room-pick-name {
  font-size: 32px;
}

#mobileStage .room-pick-count {
  font-size: 28px;
}

#mobileStage .room-pick-mode {
  font-size: 34px;
}

#mobileStage .room-pick-code {
  font-size: 26px;
}

#mobileStage .room-pick-enter {
  height: 72px;
  padding: 0 28px;
  font-size: 28px;
  border-radius: 10px;
}

#mobileStage .room-pick-empty,
#mobileStage .room-page-label {
  font-size: 32px;
}

#mobileStage .room-catalog-foot {
  gap: 20px;
  margin-top: 20px;
}

#mobileStage .room-catalog-pager,
#mobileStage .room-catalog-actions {
  gap: 20px;
}

#mobileStage .room-catalog-foot .hall-menu-btn {
  height: 100px;
  min-height: 100px;
  padding: 0 36px;
  font-size: 32px;
}

#mobileStage #createRoomModal .create-room-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr);
  gap: 36px;
  width: min(1400px, 100%);
  max-height: 960px;
  padding: 40px 44px;
}

#mobileStage #createRoomModal .create-room-main,
#mobileStage #createRoomModal .create-room-side,
#mobileStage #createRoomModal .create-room-map-field,
#mobileStage #createRoomModal .create-room-map-preview {
  min-width: 0;
  min-height: 0;
}

#mobileStage #createRoomModal .create-room-side,
#mobileStage #createRoomModal .create-room-map-field,
#mobileStage #createRoomModal .create-room-map-preview {
  display: flex;
  flex-direction: column;
  height: 100%;
}

#mobileStage #createRoomModal .create-room-card h2,
#mobileStage #findRoomModal .create-room-card h2,
#mobileStage #roomSettingsModal .create-room-card h2 {
  margin-bottom: 24px;
  font-size: 40px;
}

#mobileStage #createRoomModal .create-room-field,
#mobileStage #findRoomModal .create-room-field,
#mobileStage #roomSettingsModal .create-room-field {
  grid-template-columns: 160px minmax(0, 1fr);
  gap: 12px 20px;
  margin-bottom: 24px;
}

#mobileStage #createRoomModal .create-room-field label,
#mobileStage #findRoomModal .create-room-field label,
#mobileStage #roomSettingsModal .create-room-field label,
#mobileStage #createRoomModal .create-room-map-field label {
  font-size: 28px;
}

#mobileStage #createRoomModal .create-room-field input,
#mobileStage #createRoomModal .create-room-field select,
#mobileStage #findRoomModal .create-room-field input,
#mobileStage #roomSettingsModal .create-room-field input,
#mobileStage #roomSettingsModal .create-room-field select {
  min-height: 88px;
  padding: 16px 20px;
  font-size: 28px;
}

#mobileStage #createRoomModal .create-room-note,
#mobileStage #findRoomModal .create-room-note,
#mobileStage #roomSettingsModal .create-room-note,
#mobileStage #roomSettingsModal #roomSettingsNote {
  font-size: 24px;
}

#mobileStage #createRoomModal .create-room-map-preview {
  flex: 1 1 auto;
}

#mobileStage #createRoomModal #createRoomMapCanvas {
  width: 100%;
  height: 100%;
  min-height: 520px;
}

#mobileStage #createRoomModal .create-room-map-empty,
#mobileStage #createRoomModal .create-room-map-caption {
  font-size: 24px;
}

#mobileStage #createRoomModal .modal-actions button,
#mobileStage #findRoomModal .modal-actions button,
#mobileStage #roomSettingsModal .modal-actions button {
  min-height: 100px;
  font-size: 32px;
}

#mobileStage #findRoomModal .create-room-card,
#mobileStage #roomSettingsModal .create-room-card {
  width: min(900px, 100%);
  padding: 40px 44px;
}
```

`#mobileStage .room-list` 已经写过 `repeat(4, ...)`。如果文件里已有这条规则，只保留一处，并保证测试能匹配 `grid-template-columns: repeat(4,`。

- [ ] **Step 2: Run the mobile UI test**

Run: `node --test client/js/mobilePagesUi.test.js`

Expected: PASS，全部通过。

- [ ] **Step 3: Run related existing tests one file at a time**

Run: `node --test client/js/betaAccessUi.test.js`

Expected: PASS

Run: `node --test client/js/workshopEntry.test.js`

Expected: PASS

- [ ] **Step 4: Commit**

不提交。

---

### Task 4: 手机横屏核对房间列表和三个弹窗

**Files:**
- Test: 本地服务 `http://127.0.0.1:3000/m/hall`

**Interfaces:**
- Consumes: Task 2 的左右两栏 HTML，Task 3 的放大样式
- Produces: 浏览器核对记录

- [ ] **Step 1: Open the mobile hall in landscape**

打开 `http://127.0.0.1:3000/m/login?client=mobile`，登录后进游戏大厅。视口用横屏，例如 `844 × 390`。

- [ ] **Step 2: Check the room list**

点「征战」，再点「房间」。确认标题、返回、空列表提示、翻页、「创建房间」「快速加入」「查看房间」能看清、能点到。有房间时确认仍是 4 列，卡片上的房间名、人数、模式、房间号、「进入」能看清。

- [ ] **Step 3: Check create room**

点「创建房间」。确认弹窗是左右两栏，左边能改人数、选地图，右边预览能看清。换一张地图后预览跟着换。点「取消」能关掉。再打开后点「创建并进入」能进房间。

- [ ] **Step 4: Check find room and room settings**

回到房间列表，点「查看房间」，确认查找房间弹窗的输入框和按钮能看清、能点到，点「取消」关掉。再进刚才创建的房间，点「房间设置」，确认人数、模式、关闭、保存能看清、能点到。不要改房间里的选主公界面。

- [ ] **Step 5: Check the PC create-room dialog is unchanged**

打开 `http://127.0.0.1:3000/hall?client=pc`，进入房间列表，打开创建房间。确认仍是上下排列，人数、地图、预览依次往下排。

- [ ] **Step 6: Commit**

不提交。
