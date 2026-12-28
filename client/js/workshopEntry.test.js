import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('设置页有创意工坊按钮，大厅有工坊页', () => {
  const html = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  assert.match(html, /id="workshopOpenBtn"/);
  assert.match(html, /创意工坊/);
  assert.match(html, /id="workshopPage"/);
});

test('创建房间弹窗有游戏地图选择', () => {
  const html = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  assert.match(html, /id="createRoomMap"/);
  assert.match(html, /游戏地图/);
  const js = fs.readFileSync(new URL('./modules/roomPicker.js', import.meta.url), 'utf8');
  assert.match(js, /mapKind/);
  assert.match(js, /createRoomMap/);
  assert.match(js, /defaultMapId/);
  assert.match(js, /defaultPlayerCount/);
});

test('公共仓库和收藏可以预览地图', () => {
  const js = fs.readFileSync(new URL('./modules/workshop.js', import.meta.url), 'utf8');
  assert.match(js, /workshopPreview/);
  assert.match(js, /drawWorkshopPreview/);
  assert.match(js, /preview\.hidden = false/);
});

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

test('电脑工坊是左列表右预览', () => {
  const css = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.workshop-nav\s*\{[^}]*display:\s*flex/);
  assert.match(css, /\.workshop-browse\s*\{[^}]*grid-template-columns:\s*minmax\(240px,\s*320px\)\s+minmax\(0,\s*1fr\)/);
  assert.match(css, /#workshopBrowse\.is-mine\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(css, /\.workshop-card\.active/);
});

test('电脑工坊新建弹出新建地图和新建规则', () => {
  const html = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  assert.match(html, /id="workshopNewModal"/);
  assert.match(html, /id="workshopNewMapBtn"[^>]*>新建地图</);
  assert.match(html, /id="workshopNewRuleBtn"[^>]*>新建规则</);
  const js = fs.readFileSync(new URL('./modules/workshop.js', import.meta.url), 'utf8');
  assert.match(js, /workshopNewModal/);
  assert.match(js, /\/api\/workshop\/rules/);
  assert.doesNotMatch(js, /ruleHiddenFromPlayers/);
});

test('工坊公共仓库我的收藏分成地图和规则', () => {
  const html = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const page = html.slice(html.indexOf('id="workshopPage"'), html.indexOf('id="roomPickerHint"'));
  assert.match(page, /id="workshopKindMapBtn"/);
  assert.match(page, /id="workshopKindRuleBtn"/);
  assert.match(page, /id="workshopRuleEditor"/);
  assert.match(page, /id="workshopRuleSummary"/);
});

