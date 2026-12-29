import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { GUIDE_TERMS, markGuideTerms, searchGuideEntries } from './guideTerms.js';

function read(rel) {
  return fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
}

test('大厅背包左侧有指引按钮，电脑和手机都能打开指引页', () => {
  const pc = read('../hall.html');
  const mobile = read('../m/hall.html');
  for (const html of [pc, mobile]) {
    const tools = html.slice(html.indexOf('class="hall-home-tools"'), html.indexOf('class="hall-home-tiles"'));
    assert.match(tools, /id="hallGuideBtn"/);
    assert.match(tools, /<span>指引<\/span>/);
    assert.ok(tools.indexOf('hallGuideBtn') < tools.indexOf('hallBagBtn'));
    assert.match(html, /id="guidePage"/);
    const page = html.slice(html.indexOf('id="guidePage"'), html.indexOf('id="bagPage"'));
    assert.match(page, /id="guideSearch"/);
    assert.match(page, /id="guideCatalog"/);
    assert.match(page, /id="guideDemo"/);
    assert.match(page, /id="guideDemoVideo"/);
    assert.doesNotMatch(page, /id="guideDemo"[^>]*\ssrc=/);
    assert.doesNotMatch(page, /id="guideDemoVideo"[^>]*\ssrc=/);
    assert.match(page, /id="guideText"/);
    assert.match(page, /id="guideTermTip"/);
  }
});

test('指引页导航和商城同一套，背景用商城那张', () => {
  const css = read('../css/style.css');
  const mobileHall = read('../m/css/hall.css');
  const mobileCss = read('../m/css/mobile.css');
  for (const sheet of [css, mobileHall]) {
    assert.match(sheet, /\.lobby-card:has\(#guidePage:not\(\[hidden\]\)\) #hallPageTitle/);
    assert.match(sheet, /\.lobby-card:has\(#guidePage:not\(\[hidden\]\)\),\s*#guidePage\s*\{[^}]*radial-gradient\(circle at 50% 42%/);
    assert.match(sheet, /\.guide-term\s*\{[^}]*color:\s*#e2c37a/);
    assert.match(sheet, /\.guide-term\s*\{[^}]*text-decoration:\s*underline/);
  }
  assert.match(mobileCss, /#mobileStage:has\(#guidePage:not\(\[hidden\]\)\) \.hall-nav-bleed/);
  assert.match(mobileCss, /#mobileStage:has\(#guidePage:not\(\[hidden\]\)\) \.hall-stage-bg/);
  assert.match(mobileCss, /#mobileStage \.lobby-card:has\(#guidePage:not\(\[hidden\]\)\) #hallPageBack/);
});

test('指引演示图片加高，正文仍留在图片下方', () => {
  const css = read('../css/style.css');
  const mobileHall = read('../m/css/hall.css');
  const mobileCss = read('../m/css/mobile.css');
  assert.match(css, /\.guide-demo\s*\{[^}]*height:\s*min\(62vh,\s*620px\)/);
  assert.match(mobileHall, /\.guide-demo\s*\{[^}]*height:\s*min\(64cqh,\s*700px\)/);
  assert.doesNotMatch(mobileHall, /\.guide-demo\s*\{[^}]*height:\s*min\([^)]*vh/);
  assert.match(mobileCss, /#mobileStage \.guide-demo\s*\{[^}]*height:\s*min\(64cqh,\s*700px\)/);
  assert.doesNotMatch(mobileCss, /#mobileStage \.guide-demo\s*\{[^}]*vh/);
});

test('指引正文保留换行和空行', () => {
  const css = read('../css/style.css');
  const mobileHall = read('../m/css/hall.css');
  assert.match(css, /\.guide-text\s*\{[^}]*white-space:\s*pre-wrap/);
  assert.match(mobileHall, /\.guide-text\s*\{[^}]*white-space:\s*pre-wrap/);
});

test('指引正文里的术语会标成金色下划线', () => {
  const parts = markGuideTerms('占领城池后可以建造田地。', GUIDE_TERMS);
  assert.deepEqual(
    parts.filter((part) => part.term).map((part) => part.text),
    ['城池', '田地'],
  );
  assert.equal(parts.map((part) => part.text).join(''), '占领城池后可以建造田地。');
});

test('搜索条目会按标题和正文过滤', () => {
  const catalog = [
    {
      id: 'city',
      title: '城池',
      entries: [
        { id: 'own', title: '占领城池', body: '打下城池后归自己。' },
        { id: 'farm', title: '建造田地', body: '在自己的城里建造。' },
      ],
    },
  ];
  assert.deepEqual(searchGuideEntries(catalog, '田地').map((row) => row.id), ['farm']);
  assert.deepEqual(searchGuideEntries(catalog, '打下').map((row) => row.id), ['own']);
  assert.equal(searchGuideEntries(catalog, '').length, 2);
});

test('术语悬浮出解释，点击后保持打开，点别处关闭', () => {
  const js = read('./modules/guidePage.js');
  assert.match(js, /mouseenter/);
  assert.match(js, /mouseleave/);
  assert.match(js, /pinnedTerm/);
  assert.match(js, /guideTermTip/);
  assert.match(js, /placeGuideTermTip/);
  assert.match(js, /offsetWidth/);
  assert.match(js, /innerWidth/);
  assert.match(js, /document\.addEventListener\('click'/);
  const generals = read('./modules/generals.js');
  const chat = read('./modules/chat.js');
  const picker = read('./modules/roomPicker.js');
  assert.match(generals, /guidePage:\s*'指引'/);
  assert.match(js, /hallGuideBtn/);
  assert.match(chat, /guidePage/);
  assert.match(picker, /guidePage/);
});

test('指引条目、图片和术语从后台配置读取，不写死在页面脚本里', () => {
  const js = read('./modules/guidePage.js');
  const terms = read('./guideTerms.js');
  const adminHtml = read('../admin/index.html');
  const adminJs = read('../admin/admin.js');
  assert.match(js, /\/api\/guide/);
  assert.doesNotMatch(js, /GUIDE_CATALOG/);
  assert.doesNotMatch(js, /GUIDE_TERMS/);
  assert.match(terms, /export function markGuideTerms/);
  assert.match(adminHtml, /data-view="guideConfig"/);
  assert.match(adminHtml, />引导配置</);
  assert.match(adminHtml, /id="view-guideConfig"/);
  assert.match(adminJs, /\/guide/);
  assert.match(adminJs, /view === 'guideConfig'/);
});

test('引导演示图用 WEBP、演示视频用 MP4，打开指引后才加载，视频先停在首帧', () => {
  const js = read('./modules/guidePage.js');
  const boot = read('./modules/hallBootLoad.js');
  const adminJs = read('../admin/admin.js');
  const pc = read('../hall.html');
  const mobile = read('../m/hall.html');
  assert.match(js, /guideDemoVideo/);
  assert.match(js, /preload\s*=\s*'metadata'/);
  assert.match(js, /autoplay\s*=\s*false/);
  assert.match(js, /\.pause\(/);
  assert.match(js, /openGuide/);
  assert.doesNotMatch(js, /initGuidePage[\s\S]*loadGuideConfig/);
  assert.doesNotMatch(boot, /\/api\/guide/);
  assert.doesNotMatch(boot, /guide-images|guide-videos|guideDemo/);
  assert.match(adminJs, /image\/webp/);
  assert.match(adminJs, /video\/mp4/);
  assert.match(adminJs, /\/guide\/video/);
  for (const html of [pc, mobile]) {
    assert.match(html, /<video id="guideDemoVideo"[^>]*preload="none"/);
    assert.doesNotMatch(html, /<video id="guideDemoVideo"[^>]*autoplay/);
  }
});

test('管理后台引导配置能编辑下划线黄字，并在条目内容里预览黄字', () => {
  const adminHtml = read('../admin/index.html');
  const adminJs = read('../admin/admin.js');
  const adminCss = read('../admin/admin.css');
  assert.match(adminHtml, /data-guide-tab="terms">下划线黄字</);
  assert.match(adminHtml, /添加黄字/);
  assert.match(adminJs, /markGuideTerms/);
  assert.match(adminJs, /guide-admin-term-mark/);
  assert.match(adminJs, /添加黄字|删除黄字/);
  assert.match(adminCss, /\.guide-admin-term-mark\s*\{[^}]*color:\s*#e2c37a/);
  assert.match(adminCss, /\.guide-admin-term-mark\s*\{[^}]*text-decoration:\s*underline/);
});

test('管理后台每个指引条目可以删除演示图片和演示视频，条目可以不用这两项', () => {
  const adminHtml = read('../admin/index.html');
  const adminJs = read('../admin/admin.js');
  const adminCss = read('../admin/admin.css');
  const guideJs = read('./modules/guidePage.js');
  assert.match(adminHtml, /可以不使用演示图片和演示视频/);
  assert.match(adminJs, /删除演示图片/);
  assert.match(adminJs, /删除演示视频/);
  assert.match(adminJs, /entry\.image\s*=\s*''/);
  assert.match(adminJs, /entry\.video\s*=\s*''/);
  assert.match(adminJs, /preview\.hidden\s*=\s*!entry\.image/);
  assert.match(adminJs, /videoPreview\.hidden\s*=\s*!entry\.video/);
  assert.match(adminCss, /\.guide-admin-preview\[hidden\]\s*\{[^}]*display:\s*none/);
  assert.match(guideJs, /else if \(entry\.image && demo\)/);
  assert.match(guideJs, /if \(entry\.video && video\)/);
});

test('管理后台引导配置有搜索框和分类子标签容器', () => {
  const adminHtml = read('../admin/index.html');
  const adminCss = read('../admin/admin.css');
  const pane = adminHtml.slice(adminHtml.indexOf('id="view-guideConfig"'), adminHtml.indexOf('id="view-version"'));
  assert.match(pane, /id="guideAdminSearch"/);
  assert.match(pane, /placeholder="搜索分类、条目、下划线黄字"/);
  assert.match(pane, /id="guideAdminSearchResults"/);
  assert.match(pane, /id="guideAdminCatTabs"/);
  const actions = pane.slice(pane.indexOf('class="head-actions"'), pane.indexOf('id="guideConfigStatus"'));
  assert.ok(actions.indexOf('id="guideAdminSearch"') < actions.indexOf('id="guideAddCategoryBtn"'));
  assert.ok(pane.indexOf('id="guideAdminSearchResults"') > pane.indexOf('class="head-actions"'));
  assert.ok(pane.indexOf('id="guideConfigTabs"') < pane.indexOf('id="guideAdminCatTabs"'));
  assert.match(adminCss, /\.guide-admin-search-results\[hidden\]\s*\{[^}]*display:\s*none/);
  assert.match(adminCss, /\.guide-admin-cat-tabs/);
  assert.match(adminCss, /\.guide-admin-entry\.is-collapsed/);
});

test('管理后台引导配置按分类子标签编辑，条目默认折叠，分类和条目可以拖拽排序', () => {
  const adminJs = read('../admin/admin.js');
  const adminCss = read('../admin/admin.css');
  assert.match(adminJs, /from '\.\.\/js\/guideAdminUi\.js'/);
  assert.match(adminJs, /guideAdminCatTabs/);
  assert.match(adminJs, /guideAdminCatLabel/);
  assert.match(adminJs, /guideAdminEntryLabel/);
  assert.match(adminJs, /guide-admin-entry is-collapsed|classList\.add\('is-collapsed'\)|is-collapsed/);
  assert.match(adminJs, /guideAdminOpenEntries/);
  assert.match(adminJs, /reorderGuideAdminList/);
  assert.match(adminJs, /dragstart/);
  assert.match(adminJs, /draggable = true/);
  assert.match(adminJs, /bindGuideAdminDrag\(toggle/);
  assert.doesNotMatch(adminJs, /分类上移|分类下移|textContent = '上移'|textContent = '下移'/);
  assert.match(adminJs, /nextGuideCatIndexAfterRemove/);
  assert.match(adminJs, /未命名分类|guideAdminCatLabel/);
  assert.match(adminCss, /\.guide-admin-entry\.is-dragging|\.is-dragging/);
});

test('管理后台左侧导航固定在视口内，内容区单独滚动', () => {
  const adminCss = read('../admin/admin.css');
  assert.match(adminCss, /body:not\(\.admin-locked\)\s*\{[^}]*overflow:\s*hidden/);
  assert.match(adminCss, /body:not\(\.admin-locked\) \.rail\s*\{[^}]*overflow:\s*auto/);
  assert.match(adminCss, /body:not\(\.admin-locked\) \.content\s*\{[^}]*overflow:\s*auto/);
});

test('管理后台引导配置能搜索分类、条目和下划线黄字，点结果会跳转', () => {
  const adminJs = read('../admin/admin.js');
  assert.match(adminJs, /searchGuideAdmin/);
  assert.match(adminJs, /guideAdminSearch/);
  assert.match(adminJs, /没有找到/);
  assert.match(adminJs, /guideAdminSearchResults/);
  assert.match(adminJs, /setGuideAdminTab\('terms'\)/);
  assert.match(adminJs, /guideAdminOpenEntries\.add/);
  assert.match(adminJs, /scrollIntoView/);
  assert.match(adminJs, /guideAdminEntryKey/);
});
