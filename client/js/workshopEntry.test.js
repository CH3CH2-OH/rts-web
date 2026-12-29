import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('大厅首页右侧有创意工坊按钮，大厅有工坊页', () => {
  const html = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const mobile = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('./modules/workshop.js', import.meta.url), 'utf8');
  for (const page of [html, mobile]) {
    const home = page.match(/id="hallHomeStage"[\s\S]*?id="hallPageBar"/);
    assert.ok(home);
    assert.match(home[0], /id="workshopOpenBtn"/);
    assert.match(home[0], /创意工坊/);
    const settings = page.match(/id="settingsPage"[\s\S]*?id="profileLogoutBtn"/);
    assert.ok(settings);
    assert.doesNotMatch(settings[0], /workshopOpenBtn/);
    assert.match(page, /id="workshopPage"/);
  }
  assert.match(js, /showHallHome\(\)/);
});

test('创建房间界面有游戏地图选择', () => {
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
  assert.doesNotMatch(nav, /id="workshopKindMapBtn"/);
  assert.doesNotMatch(nav, /id="workshopKindRuleBtn"/);
  assert.match(page, /id="workshopKindMapBtn"[^>]*>地图</);
  assert.match(page, /id="workshopKindRuleBtn"[^>]*>规则</);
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

test('手机工坊和电脑同一套，点入口直接打开', () => {
  const js = fs.readFileSync(new URL('./modules/workshop.js', import.meta.url), 'utf8');
  const mobile = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const pc = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  assert.doesNotMatch(js, /请到电脑打开创意工坊/);
  assert.doesNotMatch(js, /pathname\.startsWith\('\/m\/'\)/);
  assert.match(js, /openPage\('workshopPage'\)/);
  for (const html of [pc, mobile]) {
    const nav = html.slice(html.indexOf('id="workshopNav"'), html.indexOf('id="hallPageBackWrap"'));
    const page = html.slice(html.indexOf('id="workshopPage"'), html.indexOf('id="roomPickerHint"'));
    assert.match(html, /id="workshopNav"/);
    assert.match(nav, /id="workshopMineBtn"[^>]*>我的</);
    assert.match(nav, /id="workshopNewBtn"[^>]*>新建</);
    assert.match(nav, /id="workshopFavoritesBtn"[^>]*>收藏</);
    assert.match(page, /id="workshopKindBar"/);
    assert.match(page, /id="workshopBrowse"/);
    assert.match(page, /id="workshopList"/);
    assert.match(page, /id="workshopPreview"/);
    assert.match(page, /id="workshopRuleEditor"/);
    assert.match(page, /id="workshopPager"/);
    assert.match(html, /id="workshopNewModal"/);
    assert.match(html, /id="workshopPublishModal"/);
    assert.doesNotMatch(page, /workshop-tab/);
    assert.doesNotMatch(page, /我的地图/);
  }
  assert.match(mobile, /href="\/m\/css\/rule-editor\.css"/);
});

test('电脑工坊是左列表右预览', () => {
  const css = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.workshop-nav\s*\{[^}]*display:\s*flex/);
  assert.match(css, /\.workshop-browse\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1fr\)/);
  assert.match(css, /#workshopBrowse\.is-mine\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(css, /\.workshop-preview\s*\{[^}]*aspect-ratio:\s*1\s*\/\s*1/);
  assert.match(css, /\.workshop-card\.active/);
});

test('工坊地图和规则列表带上玩家昵称', () => {
  const js = fs.readFileSync(new URL('./modules/workshop.js', import.meta.url), 'utf8');
  const server = fs.readFileSync(new URL('../../server/features/workshop.js', import.meta.url), 'utf8');
  assert.match(js, /authorName/);
  assert.match(js, /玩家昵称|authorName/);
  assert.match(server, /\/api\/workshop\/mine[\s\S]*authorName/);
  assert.match(server, /\/api\/workshop\/rules\/mine[\s\S]*authorName/);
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

test('工坊左侧列表一行两列并补全空格子', () => {
  const css = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('./modules/workshop.js', import.meta.url), 'utf8');
  assert.match(css, /\.workshop-list\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(css, /\.workshop-card\.is-empty/);
  assert.match(js, /is-empty/);
  assert.match(js, /fillEmptyWorkshopCells|workshop-card is-empty/);
});

test('工坊列表最多四行，超过四行翻页', () => {
  const html = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const page = html.slice(html.indexOf('id="workshopPage"'), html.indexOf('id="roomPickerHint"'));
  const css = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('./modules/workshop.js', import.meta.url), 'utf8');
  assert.match(css, /\.workshop-list\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(css, /\.workshop-list\s*\{[^}]*grid-template-rows:\s*repeat\(4,/);
  assert.match(page, /id="workshopPager"/);
  assert.doesNotMatch(page, /id="workshopPager"[^>]*hidden/);
  assert.match(page, /id="workshopPrevPageBtn"/);
  assert.match(page, /id="workshopNextPageBtn"/);
  assert.match(page, /id="workshopPageLabel"/);
  assert.match(js, /WORKSHOP_PAGE_SIZE\s*=\s*8|workshopPageSize\s*=\s*8|PAGE_SIZE\s*=\s*8/);
  assert.match(js, /workshopPrevPageBtn/);
  assert.match(js, /workshopNextPageBtn/);
  assert.match(js, /workshopPageLabel/);
  assert.match(js, /listPage/);
  const paint = js.slice(js.indexOf('function paintWorkshopPager'), js.indexOf('function renderList'));
  assert.doesNotMatch(paint, /pager\.hidden\s*=\s*total\s*<=/);
  assert.match(paint, /pager\.hidden\s*=\s*false/);
});

test('工坊背景和导航与房间页一致，并去掉描述标签', () => {
  const html = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const page = html.slice(html.indexOf('id="workshopPage"'), html.indexOf('id="roomPickerHint"'));
  const css = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('./modules/workshop.js', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /id="workshopStatus"/);
  assert.doesNotMatch(js, /workshopStatus/);
  assert.match(css, /\.lobby-card:has\(#workshopPage:not\(\[hidden\]\)\)\s*\{[^}]*radial-gradient\(circle at 50% 42%/);
  assert.match(css, /\.lobby-card:has\(#workshopPage:not\(\[hidden\]\)\) #hallPageTitle/);
  assert.match(css, /\.lobby-card:has\(#workshopPage:not\(\[hidden\]\)\) #hallPageBack/);
  assert.match(css, /\.lobby-card:has\(#workshopPage:not\(\[hidden\]\)\) > \.lobby-head::before/);
});

test('工坊公共仓库我的收藏分成地图和规则', () => {
  const html = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const nav = html.slice(html.indexOf('id="workshopNav"'), html.indexOf('id="hallPageBackWrap"'));
  const page = html.slice(html.indexOf('id="workshopPage"'), html.indexOf('id="roomPickerHint"'));
  assert.doesNotMatch(nav, /id="workshopKindMapBtn"/);
  assert.doesNotMatch(nav, /id="workshopKindRuleBtn"/);
  assert.match(page, /id="workshopKindBar"/);
  assert.match(page, /id="workshopKindMapBtn"/);
  assert.match(page, /id="workshopKindRuleBtn"/);
  assert.doesNotMatch(page, /id="workshopKindRow"/);
  assert.match(page, /id="workshopRuleEditor"/);
  assert.match(page, /id="workshopRuleSummary"/);
});

test('工坊收藏按钮放在列表格子上', () => {
  const html = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const page = html.slice(html.indexOf('id="workshopPage"'), html.indexOf('id="roomPickerHint"'));
  const js = fs.readFileSync(new URL('./modules/workshop.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /id="workshopFavoriteBtn"/);
  assert.doesNotMatch(page, /id="workshopUnfavoriteBtn"/);
  assert.match(js, /workshop-card-fav/);
  assert.match(js, /favoriteRow|favoriteCurrent/);
  assert.match(css, /\.workshop-card-fav/);
});

test('工坊格子用心形收藏，并按标题信息区分层排版', () => {
  const js = fs.readFileSync(new URL('./modules/workshop.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const mobileCss = fs.readFileSync(new URL('../m/css/hall.css', import.meta.url), 'utf8');
  assert.match(js, /workshop-card-title/);
  assert.match(js, /workshop-card-grid/);
  assert.match(js, /workshop-card-k/);
  assert.match(js, /地图大小/);
  assert.match(js, /作者/);
  assert.match(js, /版本/);
  assert.match(js, /详细/);
  const cardHtml = js.slice(js.indexOf('function workshopCardHtml'), js.indexOf('function fillEmptyWorkshopCells'));
  assert.match(cardHtml, /map\.cities/);
  assert.match(cardHtml, /初始金钱/);
  assert.match(js, /fav-heart\.png/);
  assert.match(js, /fav-heart-on\.png/);
  assert.doesNotMatch(js, /fav-star\.png/);
  assert.doesNotMatch(js, /fav\.textContent = kind === 'favorites'/);
  assert.match(css, /\/assets\/ui\/workshop\/fav-heart\.png/);
  assert.match(css, /\/assets\/ui\/workshop\/fav-heart-on\.png/);
  assert.match(css, /\.workshop-card-grid/);
  assert.match(mobileCss, /\/m\/assets\/ui\/workshop\/fav-heart\.png/);
  assert.match(mobileCss, /\/m\/assets\/ui\/workshop\/fav-heart-on\.png/);
  assert.equal(fs.existsSync(new URL('../assets/ui/workshop/fav-heart.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../assets/ui/workshop/fav-heart-on.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/workshop/fav-heart.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/workshop/fav-heart-on.png', import.meta.url)), true);
});

test('工坊仓库已收藏显示实心爱心', () => {
  const js = fs.readFileSync(new URL('./modules/workshop.js', import.meta.url), 'utf8');
  const render = js.slice(js.indexOf('function renderList'), js.indexOf('async function loadTab'));
  const load = js.slice(js.indexOf('async function loadTab'), js.indexOf('function openEditor'));
  const fav = js.slice(js.indexOf('async function favoriteRow'), js.indexOf('async function unfavoriteRow'));
  assert.match(js, /sourceDraftId/);
  assert.match(load, /\/api\/workshop\/favorites|\/api\/workshop\/rules\/favorites/);
  assert.match(render, /is-on/);
  assert.match(render, /取消收藏/);
  assert.match(fav, /renderList|loadTab|loadFavoriteIndex/);
});

test('工坊地图规则标签在左侧竖直排列，标题随切换变成创意工坊·地图或规则', () => {
  const html = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const page = html.slice(html.indexOf('id="workshopPage"'), html.indexOf('id="roomPickerHint"'));
  const nav = html.slice(html.indexOf('id="workshopNav"'), html.indexOf('id="hallPageBackWrap"'));
  const js = fs.readFileSync(new URL('./modules/workshop.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  assert.doesNotMatch(nav, /id="workshopKindMapBtn"/);
  assert.match(page, /id="workshopKindBar"/);
  assert.match(page, /id="workshopKindMapBtn"/);
  assert.match(page, /id="workshopKindRuleBtn"/);
  assert.ok(page.indexOf('id="workshopKindBar"') < page.indexOf('id="workshopBrowse"'));
  assert.match(css, /\.workshop-kind-bar\s*\{[^}]*flex-direction:\s*column/);
  assert.match(css, /\.workshop-kind-bar\s+\.hall-menu-btn/);
  assert.match(js, /创意工坊·地图/);
  assert.match(js, /创意工坊·规则/);
  assert.match(js, /setHallPageTitle/);
});

test('工坊格子显示收藏率，记下已被收藏的数量', () => {
  const js = fs.readFileSync(new URL('./modules/workshop.js', import.meta.url), 'utf8');
  const cardHtml = js.slice(js.indexOf('function workshopCardHtml'), js.indexOf('function fillEmptyWorkshopCells'));
  assert.match(cardHtml, /收藏率/);
  assert.match(cardHtml, /favoriteCount/);
  const fav = js.slice(js.indexOf('async function favoriteRow'), js.indexOf('async function unfavoriteRow'));
  assert.match(fav, /loadTab|favoriteCount/);
});

test('工坊格子改成标题栏、信息标签和底部描述', () => {
  const js = fs.readFileSync(new URL('./modules/workshop.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const cardHtml = js.slice(js.indexOf('function workshopCardHtml'), js.indexOf('function fillEmptyWorkshopCells'));
  assert.match(cardHtml, /workshop-card-desc/);
  assert.match(cardHtml, /workshop-card-head/);
  assert.match(cardHtml, /workshop-card-grid/);
  assert.match(css, /\.workshop-card-desc/);
  assert.match(css, /\.workshop-card-desc\s*\{[^}]*min-height:\s*0/);
  assert.match(css, /\.workshop-card-field\s*\{[^}]*flex-direction:\s*row/);
  assert.match(css, /\.workshop-card-main\s*\{[^}]*height:\s*100%/);
  assert.match(css, /\.workshop-card-main\s*\{[^}]*min-height:\s*0/);
  assert.match(css, /\.workshop-card\s*\{[^}]*padding:\s*12px 12px 16px 14px/);
});

test('工坊地图格子和规则格子用带图案的背景图，格子尺寸不变', () => {
  const js = fs.readFileSync(new URL('./modules/workshop.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const mobileCss = fs.readFileSync(new URL('../m/css/hall.css', import.meta.url), 'utf8');
  const render = js.slice(js.indexOf('function renderList'), js.indexOf('async function loadTab'));
  assert.match(render, /is-map/);
  assert.match(render, /is-rule/);
  assert.match(css, /\.workshop-card\.is-map\s*\{[^}]*url\("\/assets\/ui\/workshop\/cell-map-bg\.png"\)/);
  assert.match(css, /\.workshop-card\.is-rule\s*\{[^}]*url\("\/assets\/ui\/workshop\/cell-rule-bg\.png"\)/);
  assert.match(css, /\.workshop-card\.is-map\s*\{[^}]*background-size:\s*cover/);
  assert.match(css, /\.workshop-card\.is-rule\s*\{[^}]*background-size:\s*cover/);
  assert.match(mobileCss, /\.workshop-card\.is-map\s*\{[^}]*url\("\/m\/assets\/ui\/workshop\/cell-map-bg\.png"\)/);
  assert.match(mobileCss, /\.workshop-card\.is-rule\s*\{[^}]*url\("\/m\/assets\/ui\/workshop\/cell-rule-bg\.png"\)/);
  assert.equal(fs.existsSync(new URL('../assets/ui/workshop/cell-map-bg.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../assets/ui/workshop/cell-rule-bg.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/workshop/cell-map-bg.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/workshop/cell-rule-bg.png', import.meta.url)), true);
  assert.match(css, /\.workshop-list\s*\{[^}]*grid-template-rows:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\)/);
});

test('工坊规则格子布局和地图格子一样，信息拆成标签', () => {
  const js = fs.readFileSync(new URL('./modules/workshop.js', import.meta.url), 'utf8');
  const cardHtml = js.slice(js.indexOf('function workshopCardHtml'), js.indexOf('function fillEmptyWorkshopCells'));
  assert.match(cardHtml, /workshop-card-head/);
  assert.match(cardHtml, /workshop-card-grid/);
  assert.match(cardHtml, /workshop-card-desc/);
  assert.match(cardHtml, /workshopCardField\('初始金钱'/);
  assert.match(cardHtml, /workshopCardField\('初始粮草'/);
  assert.match(cardHtml, /workshopCardField\('产出周期'/);
  assert.doesNotMatch(cardHtml, /workshopCardField\('详细', detail \|\| '无', isRule\(\)\)/);
  assert.doesNotMatch(cardHtml, /is-wide/);
});

test('工坊格子显示作者描述，发布时弹出描述和版本对话框', () => {
  const html = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('./modules/workshop.js', import.meta.url), 'utf8');
  const cardHtml = js.slice(js.indexOf('function workshopCardHtml'), js.indexOf('function fillEmptyWorkshopCells'));
  assert.match(cardHtml, /描述/);
  assert.match(cardHtml, /作者太懒，没有添加描述/);
  assert.match(html, /id="workshopPublishModal"/);
  assert.match(html, /id="workshopPublishDesc"/);
  assert.match(html, /id="workshopPublishVersion"/);
  assert.match(js, /workshopPublishModal/);
  assert.match(js, /versionLabel/);
  assert.match(js, /description/);
});

