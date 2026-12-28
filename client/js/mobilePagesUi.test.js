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

test('大厅地址在手机页写成 /m/hall', () => {
  const source = fs.readFileSync(new URL('./accountUrl.js', import.meta.url), 'utf8');
  assert.match(source, /hallBasePath/);
  assert.match(source, /\/m\/hall/);
});

test('手机登录页能走现有登录脚本', () => {
  const html = fs.readFileSync(new URL('../m/login.html', import.meta.url), 'utf8');
  for (const id of ['mobileStage', 'rotateHint', 'loginForm', 'account', 'password', 'submitBtn', 'agree']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(html, /src="\/js\/login.js"/);
  assert.match(html, /src="\/m\/js\/mobileStage.js"/);
});

test('手机大厅页保留大厅关键节点', () => {
  const html = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  for (const id of ['mobileStage', 'rotateHint', 'roomPicker', 'roomList', 'lobbyBody', 'playerList', 'gameOps', 'game', 'chatPanel', 'inChatPanel']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(html, /src="\/js\/main.js"/);
  assert.match(html, /src="\/m\/js\/mobileStage.js"/);
  assert.match(html, /src="\/m\/js\/mobileAssets.js"/);
});

test('手机页使用自己的图片目录，电脑页仍用原来的 assets', () => {
  const mobileHall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const mobileLogin = fs.readFileSync(new URL('../m/login.html', import.meta.url), 'utf8');
  const mobileHallCss = fs.readFileSync(new URL('../m/css/hall.css', import.meta.url), 'utf8');
  const mobileLoginCss = fs.readFileSync(new URL('../m/css/login.css', import.meta.url), 'utf8');
  const mobileCss = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcHall = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const assetsJs = fs.readFileSync(new URL('../m/js/mobileAssets.js', import.meta.url), 'utf8');
  const stripMobile = (text) => text.replaceAll('/m/assets/', '/');
  for (const text of [mobileHall, mobileLogin, mobileHallCss, mobileLoginCss, mobileCss]) {
    assert.match(text, /\/m\/assets\//);
    assert.doesNotMatch(stripMobile(text), /\/assets\//);
  }
  assert.match(mobileLogin, /src="\/m\/js\/mobileAssets.js"/);
  assert.match(assetsJs, /\/m\/assets\//);
  assert.match(pcHall, /\/assets\//);
  assert.match(pcCss, /\/assets\//);
  assert.doesNotMatch(pcHall, /\/m\/assets\//);
  assert.doesNotMatch(pcCss, /\/m\/assets\//);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/nav/nav-ribbon.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../assets/ui/nav/nav-ribbon.png', import.meta.url)), true);
});

test('手机样式包含对局横屏排版', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  assert.match(css, /#gameOps/);
  assert.match(css, /\.game-viewport/);
  assert.match(css, /\.chat-panel/);
  assert.match(css, /\.player-panel/);
  assert.match(css, /\.ops-status/);
  assert.match(css, /--chat-panel-top:\s*300px/);
  assert.match(css, /#mobileStage \.daily-output-chip \.daily-output-item\s*\{[^}]*height:\s*72px/);
  assert.match(css, /#mobileStage \.daily-output-chip \.daily-output-item\s*\{[^}]*font-size:\s*32px/);
  assert.match(css, /#mobileStage \.goal-panel\s*\{[^}]*width:\s*420px/);
  assert.match(css, /#mobileStage \.city-info-tag\s*\{[^}]*width:\s*640px/);
  assert.match(css, /#mobileStage \.city-info-tools button,\s*#mobileStage #cityInfoAction\s*\{[^}]*height:\s*88px/);
  const chatJs = fs.readFileSync(new URL('./modules/chat.js', import.meta.url), 'utf8');
  assert.match(chatJs, /mobileStage/);
  assert.match(chatJs, /stage\.offsetHeight/);
  assert.match(css, /#mobileStage \.stage\s*\{[^}]*--chat-panel-width:\s*520px/);
});

test('手机商城页签和商品卡按横屏放大', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage \.shop-hall-tab\s*\{[^}]*min-height:\s*100px/);
  assert.match(css, /#mobileStage \.shop-hall-card\s*\{[^}]*min-height:\s*280px/);
  assert.match(css, /#mobileStage \.lobby-card:has\(#shopPage:not\(\[hidden\]\)\) #hallPageBack\s*\{[^}]*min-height:\s*80px/);
  assert.match(css, /#mobileStage \.shop-hall-card \.hall-menu-btn\s*\{[^}]*min-height:\s*72px/);
});

test('手机商城顶栏返回和标题分开，元宝条加大', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage \.lobby-card:has\(#shopPage:not\(\[hidden\]\)\) \.lobby-title\s*\{[^}]*padding-left:\s*188px/);
  assert.match(css, /#mobileStage \.shop-premium-bar\s*\{[^}]*width:\s*300px/);
});

test('手机登录页卡片和说明文字加大', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage \.login-card\s*\{[^}]*width:\s*min\(1200px/);
  assert.match(css, /#mobileStage \.agree\s*\{[^}]*font-size:\s*24px/);
  assert.match(css, /#mobileStage \.health-note\s*\{[^}]*transform:\s*none/);
});

test('手机登录卡片加大并略下移', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage \.login-card\s*\{[^}]*width:\s*min\(1200px/);
  assert.match(css, /#mobileStage \.login-card\s*\{[^}]*margin-top:\s*80px/);
  assert.match(css, /#mobileStage \.login-stage\s*\{[^}]*padding:\s*24px 80px 248px/);
});

test('手机三方登录按钮保持圆形', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage \.login-card \.oauth-btn\s*\{[^}]*width:\s*100px/);
  assert.match(css, /#mobileStage \.login-card \.oauth-btn\s*\{[^}]*height:\s*100px/);
  assert.match(css, /#mobileStage \.login-card \.oauth-btn\s*\{[^}]*min-height:\s*100px/);
  assert.match(css, /#mobileStage \.login-card \.oauth-btn\s*\{[^}]*font-size:\s*0/);
});

test('手机大厅入口略缩小，头像背包设置略放大', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage \.hall-home-tiles\s*\{[^}]*width:\s*min\(44cqw/);
  assert.match(css, /#mobileStage \.hall-home \.lobby-head-profile\s*\{[^}]*width:\s*156px/);
  assert.match(css, /#mobileStage \.hall-home-tool\s*\{[^}]*height:\s*132px/);
});

test('手机页连续建造再点同一张卡会退出', () => {
  const source = fs.readFileSync(new URL('./modules/playerPanel.js', import.meta.url), 'utf8');
  assert.match(source, /startsWith\('\/m\/'\)/);
  assert.match(source, /stopFortressPick/);
});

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

test('手机大厅入口按舞台宽度计算，不跟安全区一起缩小', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage\s*\{[^}]*container-type:\s*(?:inline-size|size)/);
  assert.match(css, /#mobileStage \.hall-home-tiles\s*\{[^}]*width:\s*min\(44cqw,\s*90%\)/);
  assert.match(css, /#mobileStage \.hall-home-tiles\s*\{[^}]*transform:\s*none/);
  assert.match(css, /#mobileStage \.hall-home-tiles\s*\{[^}]*24px \+ 132px/);
});

test('手机页禁止整页捏合和双击缩放，电脑页不改', () => {
  const mobileLogin = fs.readFileSync(new URL('../m/login.html', import.meta.url), 'utf8');
  const mobileHall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const pcLogin = fs.readFileSync(new URL('../login.html', import.meta.url), 'utf8');
  const pcHall = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const stageJs = fs.readFileSync(new URL('../m/js/mobileStage.js', import.meta.url), 'utf8');
  for (const html of [mobileLogin, mobileHall]) {
    assert.match(html, /maximum-scale=1/);
    assert.match(html, /user-scalable=no/);
    assert.match(html, /viewport-fit=cover/);
  }
  assert.doesNotMatch(pcLogin, /user-scalable=no/);
  assert.doesNotMatch(pcHall, /user-scalable=no/);
  assert.match(css, /html,\s*body\s*\{[^}]*touch-action:\s*pan-x pan-y/);
  assert.match(stageJs, /preventPageZoom/);
  assert.match(stageJs, /gesturestart/);
});

test('手机大厅只用舞台上一张背景，横屏底边不留空', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const stageJs = fs.readFileSync(new URL('../m/js/mobileStage.js', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage \.hall-home\s*\{[^}]*background:\s*transparent/);
  assert.match(css, /hall-home-bg\.jpg/);
  assert.match(css, /#mobileStage:has\(#lobby:not\(\.hidden\)\) #game\s*\{[^}]*visibility:\s*hidden/);
  assert.doesNotMatch(css, /#mobileStage:has\(#lobby:not\(\[hidden\]\)\) #game/);
  assert.match(stageJs, /landscapeSafeInsets/);
});

test('手机页只加载手机 CSS，电脑页仍加载电脑 CSS', () => {
  const mobileLogin = fs.readFileSync(new URL('../m/login.html', import.meta.url), 'utf8');
  const mobileHall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const pcLogin = fs.readFileSync(new URL('../login.html', import.meta.url), 'utf8');
  const pcHall = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  assert.match(mobileLogin, /href="\/m\/css\/login\.css"/);
  assert.match(mobileLogin, /href="\/m\/css\/mobile\.css"/);
  assert.doesNotMatch(mobileLogin, /href="\/css\/login\.css"/);
  assert.match(mobileHall, /href="\/m\/css\/hall\.css"/);
  assert.match(mobileHall, /href="\/m\/css\/workshop-map\.css"/);
  assert.match(mobileHall, /href="\/m\/css\/mobile\.css"/);
  assert.doesNotMatch(mobileHall, /href="\/css\/style\.css"/);
  assert.doesNotMatch(mobileHall, /href="\/css\/workshop-map\.css"/);
  assert.match(pcLogin, /href="\/css\/login\.css"/);
  assert.match(pcHall, /href="\/css\/style\.css"/);
  assert.match(pcHall, /href="\/css\/workshop-map\.css"/);
  assert.doesNotMatch(pcLogin, /href="\/m\/css\//);
  assert.doesNotMatch(pcHall, /href="\/m\/css\//);
});

test('手机各界面背景铺在舞台上，好友和主公按横屏放大', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const hall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage \.hall-stage-bg\s*\{[^}]*display:\s*block/);
  assert.match(css, /#mobileStage:has\(\.lobby-card\.is-room-catalog\) \.hall-stage-bg/);
  assert.match(css, /#mobileStage \.friend-rail\s*\{[^}]*width:\s*min\(720px/);
  assert.match(css, /#mobileStage \.friend-rail-close|#mobileStage #friendRailClose/);
  assert.match(css, /#mobileStage \.lobby-card:has\(#generalPage:not\(\[hidden\]\):not\(\.match-lord\)\) #hallPageBack\s*\{[^}]*width:\s*128px/);
  assert.match(hall, /id="lordSceneBg"/);
  assert.match(hall, /id="friendRail"/);
});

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

test('手机房间列表和主公导航背景铺到左边缘', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const hall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const stageJs = fs.readFileSync(new URL('../m/js/mobileStage.js', import.meta.url), 'utf8');
  assert.match(hall, /class="hall-nav-bleed"/);
  assert.match(hall, /hall-nav-bleed[\s\S]*id="mobileSafe"/);
  assert.match(stageJs, /--safe-left/);
  assert.match(stageJs, /--safe-top/);
  assert.match(css, /#mobileStage \.hall-nav-bleed\s*\{[^}]*left:\s*0/);
  assert.match(css, /#mobileStage \.hall-nav-bleed\s*\{[^}]*var\(--safe-left/);
  assert.match(css, /#mobileStage:has\(\.lobby-card\.is-room-catalog\) \.hall-nav-bleed/);
  assert.match(css, /#mobileStage:has\(#generalPage:not\(\[hidden\]\):not\(\.match-lord\)\) \.hall-nav-bleed/);
  assert.match(css, /#mobileStage:has\(#shopPage:not\(\[hidden\]\)\) \.hall-nav-bleed/);
  assert.match(css, /#mobileStage:has\(#stargazePage:not\(\[hidden\]\)\) \.hall-nav-bleed/);
  assert.match(css, /#mobileStage:has\(\.lobby-card\.is-game-room\) \.hall-nav-bleed/);
  assert.match(css, /#mobileStage:has\(#bagPage:not\(\[hidden\]\)\) \.hall-nav-bleed/);
  assert.match(css, /#mobileStage:has\(#settingsPage:not\(\[hidden\]\)\) \.hall-nav-bleed/);
  assert.match(css, /#mobileStage:has\(#rankedPage:not\(\[hidden\]\)\) \.hall-nav-bleed/);
  assert.match(css, /#mobileStage \.lobby-card\.is-room-catalog > \.lobby-head::before\s*\{[^}]*display:\s*none/);
  assert.match(css, /#mobileStage \.lobby-card\.is-game-room > \.lobby-head::before\s*\{[^}]*display:\s*none/);
  assert.match(css, /#mobileStage \.lobby-card:has\(#generalPage:not\(\[hidden\]\):not\(\.match-lord\)\) > \.lobby-head::before\s*\{[^}]*display:\s*none/);
  assert.match(css, /#mobileStage \.lobby-card:has\(#shopPage:not\(\[hidden\]\)\) > \.lobby-head::before\s*\{[^}]*display:\s*none/);
  assert.match(css, /#mobileStage \.lobby-card:has\(#bagPage:not\(\[hidden\]\)\) > \.lobby-head::before\s*\{[^}]*display:\s*none/);
  assert.match(css, /#mobileStage \.gaze-top::before\s*\{[^}]*display:\s*none/);
});

test('手机主公界面四列上下滑动，电脑仍是十二张一页', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const generals = fs.readFileSync(new URL('./modules/generals.js', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage \.lord-hall:not\(\.match-lord\) \.general-board\.lord-board\s*\{[^}]*grid-template-columns:\s*repeat\(4,/);
  assert.match(css, /#mobileStage \.lord-hall:not\(\.match-lord\) \.general-board\.lord-board\s*\{[^}]*overflow-y:\s*auto/);
  assert.match(css, /#mobileStage \.lord-hall:not\(\.match-lord\) \.general-board\.lord-board\s*\{[^}]*grid-auto-rows:\s*460px/);
  assert.match(pcCss, /\.lord-hall:not\(\.match-lord\) \.general-board\.lord-board\s*\{[^}]*grid-template-rows:\s*repeat\(3,/);
  assert.match(generals, /function hallLordPageSize\(/);
  assert.match(generals, /isMobileHall\(\) \? Number\.POSITIVE_INFINITY/);
  assert.match(generals, /const mobileScroll = isMobileHall\(\) && lordBoardPaged/);
  assert.match(generals, /GENERAL_PAGE_SIZE = 12/);
});

test('手机主公界面去掉圆点翻页，电脑仍保留翻页按钮', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const generals = fs.readFileSync(new URL('./modules/generals.js', import.meta.url), 'utf8');
  assert.match(generals, /if \(isMobileHall\(\)\) \{\s*pager\.hidden = true;/);
  assert.doesNotMatch(css, /lord-page-dot/);
  assert.match(css, /#mobileStage \.lord-hall:not\(\.match-lord\) \.lord-sheet-name\s*\{[^}]*font-size:\s*28px/);
  assert.match(pcCss, /\.general-pager span/);
  assert.doesNotMatch(pcCss, /lord-page-dot/);
});

test('手机进局后按大厅 hidden 类显示地图', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const lobby = fs.readFileSync(new URL('./modules/lobby.js', import.meta.url), 'utf8');
  assert.match(lobby, /refs\.lobby\.classList\.toggle\('hidden', inGame \|\| rejoinLoad\.pending \|\| isMatchLoading\(\)\)/);
  assert.match(css, /#mobileStage:has\(#lobby:not\(\.hidden\)\) #game\s*\{[^}]*visibility:\s*hidden/);
  assert.doesNotMatch(css, /#lobby:not\(\[hidden\]\)/);
});

test('手机背包、观星、排位、匹配和选主公按横屏放大，电脑样式不改', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const mobileHall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const pcHall = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const generals = fs.readFileSync(new URL('./modules/generals.js', import.meta.url), 'utf8');
  assert.match(mobileHall, /href="\/m\/css\/mobile\.css"/);
  assert.doesNotMatch(mobileHall, /href="\/css\/style\.css"/);
  assert.doesNotMatch(pcHall, /href="\/m\/css\//);
  assert.match(css, /#mobileStage \.bag-board\s*\{[^}]*align-self:\s*stretch/);
  assert.match(css, /#mobileStage \.bag-detail\s*\{[^}]*flex:\s*0 0 420px/);
  assert.match(css, /#mobileStage \.bag-detail-name\s*\{[^}]*font-size:\s*32px/);
  assert.match(css, /#mobileStage \.bag-detail-actions button\s*\{[^}]*min-height:\s*88px/);
  assert.match(css, /#mobileStage \.gaze-draw\s*\{[^}]*height:\s*100px/);
  assert.match(css, /#mobileStage \.gaze-round\s*\{[^}]*height:\s*88px/);
  assert.match(css, /#mobileStage \.gaze-return\.hall-return-icon\s*\{[^}]*width:\s*128px/);
  assert.match(css, /#mobileStage #rankedPage\.ranked-hall\s*\{[^}]*--ranked-start-h:\s*100px/);
  assert.match(css, /#mobileStage \.ranked-board-btn\s*\{[^}]*height:\s*72px/);
  assert.match(css, /#mobileStage \.ranked-hall-back\.hall-return-icon\s*\{[^}]*width:\s*128px/);
  assert.match(css, /#mobileStage \.lobby-card\.is-match-party \.party-seat\s*\{[^}]*width:\s*280px/);
  assert.match(css, /#mobileStage \.lobby-card\.is-match-party #matchStartBtn\s*\{[^}]*min-height:\s*100px/);
  assert.match(css, /#mobileStage \.room-lord-board\s*\{[^}]*grid-template-columns:\s*repeat\(4,/);
  assert.match(css, /#mobileStage \.room-lord-tile\s*\{[^}]*height:\s*200px/);
  assert.match(css, /#mobileStage \.room-pick-stage\s*\{[^}]*grid-template-columns:\s*580px/);
  assert.match(css, /#mobileStage \.room-pick-detail\s*\{[^}]*justify-self:\s*start/);
  assert.match(css, /#mobileStage \.room-pick-detail\s*\{[^}]*width:\s*388px/);
  assert.match(css, /#mobileStage \.room-pick-detail\s*\{[^}]*margin-left:\s*0/);
  assert.match(css, /#mobileStage \.room-pick-detail\s*\{[^}]*transform:\s*translateX\(10px\)/);
  assert.match(css, /#mobileStage \.room-pick-lords\s*\{[^}]*margin-left:\s*28px/);
  assert.match(css, /#mobileStage #playerList\.room-seat-rail\s*\{[^}]*width:\s*580px/);
  assert.match(css, /#mobileStage #playerList\.room-seat-rail\s*\{[^}]*grid-template-columns:\s*repeat\(2,/);
  assert.match(css, /#mobileStage #playerList\.room-seat-rail\s*\{[^}]*grid-auto-flow:\s*column/);
  assert.match(css, /#mobileStage #playerList\.room-seat-rail\s*\{[^}]*overflow:\s*hidden/);
  assert.match(css, /#mobileStage #playerList\.room-seat-rail \.room-seat-slot\s*\{[^}]*height:\s*100%/);
  assert.match(css, /#mobileStage #playerList\.room-seat-rail \.room-seat\s*\{[^}]*height:\s*100%/);
  assert.match(css, /#mobileStage #playerList\.room-seat-rail\s*\{[^}]*--seat-card-size:\s*calc\(\(100% - 5 \* var\(--seat-gap\)\) \/ 6\)/);
  assert.match(css, /#mobileStage #playerList\.room-seat-rail\s*\{[^}]*align-content:\s*start/);
  assert.match(css, /#mobileStage #playerList\.room-seat-rail\[data-seat-rows="2"\]\s*\{[^}]*grid-template-rows:\s*repeat\(2,\s*var\(--seat-card-size\)\)/);
  assert.match(css, /#mobileStage #playerList\.room-seat-rail\[data-seat-rows="6"\]\s*\{[^}]*grid-template-rows:\s*repeat\(6,\s*var\(--seat-card-size\)\)/);
  assert.doesNotMatch(css, /#mobileStage #playerList\.room-seat-rail\[data-seat-rows="[1-6]"\]\s*\{[^}]*minmax\(0,\s*1fr\)/);
  assert.match(css, /#mobileStage #playerList\.room-seat-rail \.room-seat-avatar,\s*#mobileStage #playerList\.room-seat-rail \.room-seat-avatar-wrap\s*\{[^}]*inset:\s*0/);
  assert.match(css, /#mobileStage #playerList\.room-seat-rail \.room-seat-name,\s*#mobileStage #playerList\.room-seat-rail \.room-seat-meta,\s*#mobileStage #playerList\.room-seat-rail \.room-seat-ready\s*\{[^}]*font-size:\s*20px/);
  assert.match(css, /#mobileStage \.bag-grid\s*\{[^}]*grid-template-columns:\s*repeat\(8,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(css, /#mobileStage \.bag-grid\s*\{[^}]*grid-template-rows:\s*repeat\(var\(--bag-rows/);
  assert.match(css, /#mobileStage \.bag-slot\s*\{[^}]*height:\s*100%/);
  assert.match(css, /#mobileStage:has\(#bagPage:not\(\[hidden\]\)\) \.hall-stage-bg/);
  assert.match(css, /#mobileStage:has\(#settingsPage:not\(\[hidden\]\)\) \.hall-stage-bg/);
  assert.match(css, /#mobileStage \.ranked-board\s*\{[^}]*width:\s*min\(720px/);
  assert.match(css, /#mobileStage \.ranked-reward\s*\{[^}]*min-height:\s*300px/);
  assert.match(css, /#mobileStage \.ranked-hall-nav\s*\{[^}]*background:\s*none/);
  assert.match(css, /#mobileStage \.gaze-top-title\s*\{[^}]*padding-left:\s*188px/);
  assert.match(css, /#mobileStage \.ranked-hall-nav > \.nav-ribbon\s*\{[^}]*padding-left:\s*188px/);
  assert.match(generals, /--bag-rows/);
  assert.match(generals, /const slot = isMobileHall\(\) \? slotFloor : slotFromHeight/);
  assert.match(css, /#mobileStage \.gaze-script-main,\s*#mobileStage \.gaze-script-sub\s*\{[^}]*Songti SC/);
  assert.match(css, /#mobileStage \.hall-home \.lobby-head-avatar\s*\{[^}]*pointer-events:\s*none/);
  assert.match(mobileHall, /\/m\/assets\/lords\/liu-bei\.png/);
  assert.match(mobileHall, /\/m\/assets\/lords\/xiang-yu\.png/);
  assert.doesNotMatch(mobileHall, /liu-bei\.jpg|xiang-yu\.jpg/);
  const lobby = fs.readFileSync(new URL('./modules/lobby.js', import.meta.url), 'utf8');
  assert.match(lobby, /dataset\.seatRows/);
  assert.match(lobby, /Math\.ceil\(\(lobby\.capacity \|\| 1\) \/ 2\)/);
  assert.match(css, /#mobileStage \.gaze-spots\s*\{[^}]*top:\s*140px/);
  assert.match(css, /#mobileStage \.gaze-script-main\s*\{[^}]*font-size:\s*64px/);
  assert.match(css, /#mobileStage \.gaze-script-sub\s*\{[^}]*font-size:\s*34px/);
  assert.match(css, /#mobileStage #lobbyBody \.room-seat-actions \.hall-menu-btn\s*\{[^}]*min-height:\s*100px/);
  assert.match(generals, /function bagSlotSize\(/);
  assert.match(generals, /isMobileHall\(\) \? 120 : BAG_SLOT/);
  assert.match(generals, /gridWidth - \(BAG_COLUMNS - 1\) \* gap/);
  assert.match(pcCss, /\.bag-detail\s*\{[^}]*flex:\s*0 0 240px/);
  assert.match(pcCss, /\.gaze-draw\s*\{[^}]*height:\s*48px/);
  assert.match(pcCss, /\.room-lord-board\s*\{[^}]*grid-template-columns:\s*repeat\(6,/);
  assert.doesNotMatch(pcCss, /--ranked-start-h:\s*100px/);
});

test('手机主公详情区向右移动，电脑主公详情不改', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage \.lobby-card:has\(#generalPage:not\(\[hidden\]\):not\(\.match-lord\)\) > \.lobby-body\s*\{[^}]*padding:\s*8px 0 10px 28px/);
  assert.match(css, /#mobileStage \.lord-hall:not\(\.match-lord\) \.match-lord-lords\s*\{[^}]*column-gap:\s*20px/);
  assert.match(css, /#mobileStage \.lord-hall:not\(\.match-lord\) \.match-lord-detail\s*\{[^}]*transform:\s*translateX\(20px\)/);
  assert.match(css, /#mobileStage \.lord-hall:not\(\.match-lord\) \.lord-sheet-effect,\s*#mobileStage \.room-pick-detail \.lord-sheet-effect\s*\{[^}]*height:\s*110px/);
  assert.match(css, /#mobileStage \.lord-hall:not\(\.match-lord\) \.lord-sheet-effect,\s*#mobileStage \.room-pick-detail \.lord-sheet-effect\s*\{[^}]*overflow-y:\s*auto/);
  assert.match(css, /#mobileStage \.lord-hall:not\(\.match-lord\) \.lord-sheet-stat,\s*#mobileStage \.lord-hall:not\(\.match-lord\) \.lord-sheet-skill,\s*#mobileStage \.lord-hall:not\(\.match-lord\) \.lord-sheet-effect,\s*#mobileStage \.lord-hall:not\(\.match-lord\) \.lord-sheet-cd\s*\{[^}]*font-size:\s*32px/);
  assert.doesNotMatch(pcCss, /column-gap:\s*20px/);
});

test('手机对局地图铺满左右，头像和城名按横屏放大', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const stageJs = fs.readFileSync(new URL('../m/js/mobileStage.js', import.meta.url), 'utf8');
  const viewJs = fs.readFileSync(new URL('./modules/view.js', import.meta.url), 'utf8');
  const pcView = viewJs;
  assert.match(stageJs, /inGameSafeBox/);
  assert.match(stageJs, /lobby\.classList\.contains\('hidden'\)/);
  assert.match(css, /#mobileStage:has\(#lobby\.hidden\) #gameOps\s*\{[^}]*--safe-left/);
  assert.match(css, /#mobileStage:has\(#lobby\.hidden\) #gameOps\s*\{[^}]*--safe-right/);
  assert.match(css, /#mobileStage:has\(#lobby\.hidden\) \.chat-panel,\s*#mobileStage:has\(#lobby\.hidden\) \.goal-panel\s*\{[^}]*--safe-left/);
  assert.match(css, /#mobileStage:has\(#lobby\.hidden\) \.player-panel\s*\{[^}]*right:\s*0/);
  assert.match(viewJs, /function mobileMapUiScale\(/);
  assert.match(viewJs, /getElementById\('mobileStage'\)/);
  assert.match(viewJs, /42 \* mobileMapUiScale\(\)/);
  assert.match(viewJs, /12 \* mobileMapUiScale\(\)/);
  assert.match(viewJs, /11 \* mobileMapUiScale\(\)/);
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  assert.doesNotMatch(pcCss, /mobileMapUiScale/);
  assert.doesNotMatch(pcCss, /#lobby\.hidden\) #gameOps/);
});

test('手机对局大地图格子按屏幕放大，电脑仍整图适配', () => {
  const viewJs = fs.readFileSync(new URL('./modules/view.js', import.meta.url), 'utf8');
  const helper = fs.readFileSync(new URL('./mobileMapView.js', import.meta.url), 'utf8');
  assert.match(helper, /MOBILE_HEX_ONSCREEN_RADIUS/);
  assert.match(viewJs, /adaptedHexRadius/);
  assert.match(viewJs, /mobileMapView\.js/);
  assert.match(viewJs, /layoutCache\.radius/);
});

test('手机对局顶栏和右侧操作面板按横屏放大并对齐右边缘', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage:has\(#lobby\.hidden\) \.player-panel\s*\{[^}]*right:\s*0/);
  assert.match(css, /#mobileStage \.daily-output-chip,\s*#mobileStage \.latency-chip,\s*#mobileStage \.city-cap-chip[\s\S]*?flex-wrap:\s*wrap/);
  assert.match(css, /#mobileStage \.day-clock\s*\{[^}]*width:\s*112px/);
  assert.match(css, /#mobileStage \.day-clock b\s*\{[^}]*font-size:\s*36px/);
  assert.match(css, /#mobileStage \.game-resources\s*\{[^}]*min-width:\s*max-content/);
  assert.match(css, /#mobileStage #attackPanel \.ap-step,\s*#mobileStage #attackPanel \.ap-source-board \.ap-source-side \.ap-step\s*\{[^}]*width:\s*88px/);
  assert.match(css, /#mobileStage #attackPanel \.ap-source-board \.ap-source-side\s*\{[^}]*min-height:\s*88px/);
  assert.match(css, /#mobileStage #attackPanel \.ap-source-op[\s\S]*?min-height:\s*112px/);
  assert.match(css, /#mobileStage #attackPanel \.ap-tab,\s*#mobileStage \.pp-view-tab\s*\{[^}]*min-height:\s*112px/);
  assert.match(css, /#mobileStage #attackPanel,\s*#mobileStage #vassalPanel,\s*#mobileStage #taskPanel,\s*#mobileStage #noticePanel,\s*#mobileStage #playerPanel\s*\{[^}]*width:\s*760px/);
  assert.match(css, /#mobileStage #noticePanel \.notice-filter-btn\s*\{[^}]*width:\s*72px/);
  assert.match(css, /#mobileStage #vassalPanel \.mine-lord strong\s*\{[^}]*font-size:\s*32px/);
  assert.match(css, /#mobileStage #taskPanel \.pp-task-city select\s*\{[^}]*height:\s*80px/);
  assert.doesNotMatch(pcCss, /\.day-clock\s*\{[^}]*width:\s*80px/);
  assert.doesNotMatch(pcCss, /#attackPanel \.ap-step\s*\{[^}]*width:\s*88px/);
});

test('手机城池信息标签在操作面板左侧下方并按横屏放大', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const viewJs = fs.readFileSync(new URL('./modules/view.js', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage \.city-info-tag\s*\{[^}]*top:\s*auto/);
  assert.match(css, /#mobileStage \.city-info-tag\s*\{[^}]*bottom:\s*12px/);
  assert.match(css, /#mobileStage:has\(#lobby\.hidden\) \.game-viewport:has\(> \.player-panel:not\(\.hidden\)\) > \.city-info-tag\s*\{[^}]*right:\s*calc\(760px \+ 12px\)/);
  assert.match(css, /#mobileStage \.city-info-tag\s*\{[^}]*width:\s*640px/);
  assert.match(css, /#mobileStage \.city-info-tools button,\s*#mobileStage #cityInfoAction\s*\{[^}]*height:\s*88px/);
  assert.match(css, /#mobileStage \.city-info-stock\s*\{[^}]*width:\s*300px/);
  assert.match(viewJs, /56 \* mobileMapUiScale\(\)/);
  assert.doesNotMatch(pcCss, /\.city-info-tag\s*\{[^}]*bottom:\s*12px/);
  assert.doesNotMatch(pcCss, /right:\s*calc\(760px \+ 12px\)/);
});

test('手机对局导航栏半透明，资源和四个操作按钮按横屏放大', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage #gameOps\s*\{[^}]*min-height:\s*288px/);
  assert.match(css, /#mobileStage #gameOps\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(css, /#mobileStage #gameOps\s*\{[^}]*background:\s*rgba\(8,\s*18,\s*20,\s*0\.42\)/);
  assert.match(css, /#mobileStage #liveOps\s*\{[^}]*justify-content:\s*flex-end/);
  assert.match(css, /#mobileStage #liveOps button\s*\{[^}]*min-width:\s*140px/);
  assert.match(css, /#mobileStage #liveOps button\s*\{[^}]*height:\s*140px/);
  assert.match(css, /#mobileStage #liveOps button\s*\{[^}]*font-size:\s*40px/);
  assert.match(css, /#mobileStage \.daily-output-chip > em,\s*#mobileStage \.latency-chip > em,\s*#mobileStage \.city-cap-chip > em\s*\{[^}]*font-size:\s*32px/);
  assert.doesNotMatch(pcCss, /#gameOps\s*\{[^}]*background:\s*rgba\(8,\s*18,\s*20,\s*0\.42\)/);
  assert.doesNotMatch(pcCss, /#liveOps button\s*\{[^}]*height:\s*140px/);
});

test('账号信息弹窗改为个人信息界面，电脑和手机都改', () => {
  const pcHall = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const mobileHall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const profileJs = fs.readFileSync(new URL('./modules/profilePanel.js', import.meta.url), 'utf8');
  const generalsJs = fs.readFileSync(new URL('./modules/generals.js', import.meta.url), 'utf8');
  const chatJs = fs.readFileSync(new URL('./modules/chat.js', import.meta.url), 'utf8');
  const pickerJs = fs.readFileSync(new URL('./modules/roomPicker.js', import.meta.url), 'utf8');
  for (const html of [pcHall, mobileHall]) {
    assert.match(html, /id="profilePage"/);
    assert.match(html, /title="个人信息"/);
    assert.doesNotMatch(html, /id="profileModal"/);
    assert.doesNotMatch(html, /账号信息/);
    assert.match(html, /id="profileAvatarPreview"/);
    assert.match(html, /id="profileSaveBtn"/);
  }
  assert.match(generalsJs, /profilePage:\s*'个人信息'/);
  assert.match(profileJs, /openPage\('profilePage'\)/);
  assert.match(chatJs, /'profilePage'/);
  assert.match(pickerJs, /'profilePage'/);
});

test('个人信息界面按大厅样式美化，电脑和手机都改', () => {
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const mobileCss = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const hallCss = fs.readFileSync(new URL('../m/css/hall.css', import.meta.url), 'utf8');
  assert.match(pcCss, /\.lobby-card:has\(#profilePage:not\(\[hidden\]\)\)\s*\{[^}]*hall-home-bg/);
  assert.match(pcCss, /\.profile-page-nav\s*\{/);
  assert.match(pcCss, /\.profile-page-main\s*\{[^}]*justify-content:\s*flex-end/);
  assert.match(pcCss, /\.profile-avatar\s*\{[^}]*width:\s*112px/);
  assert.match(hallCss, /\.profile-page-nav\s*\{/);
  assert.match(mobileCss, /#mobileStage:has\(#profilePage:not\(\[hidden\]\)\) \.hall-stage-bg\s*\{[^}]*hall-home-bg/);
  assert.match(pcCss, /\.profile-page-card,\s*\.profile-settings-pane\s*\{[^}]*background:\s*transparent/);
  assert.match(hallCss, /\.profile-page-card,\s*\.profile-settings-pane\s*\{[^}]*background:\s*transparent/);
  assert.match(mobileCss, /#mobileStage \.profile-page-card,\s*#mobileStage \.profile-settings-pane\s*\{[^}]*border:\s*0/);
  assert.match(mobileCss, /#mobileStage \.profile-page-card,\s*#mobileStage \.profile-settings-pane\s*\{[^}]*background:\s*transparent/);
});

test('设置按钮移到个人信息，设置标签页里放退出登录', () => {
  const pcHall = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const mobileHall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const generalsJs = fs.readFileSync(new URL('./modules/generals.js', import.meta.url), 'utf8');
  for (const html of [pcHall, mobileHall]) {
    const home = html.match(/id="hallHomeStage"[\s\S]*?id="hallPageBar"/);
    assert.ok(home);
    assert.doesNotMatch(home[0], /id="hallSettingsBtn"/);
    assert.match(home[0], /id="workshopOpenBtn"/);
    assert.match(html, /id="profilePage"[\s\S]*id="hallSettingsBtn"/);
    assert.match(html, /id="profileTabInfo"/);
    assert.match(html, /id="profileTabAvatar"/);
    assert.match(html, /class="profile-page-tab-icon"/);
    assert.match(html, /id="profilePage"[\s\S]*id="settingsPage"/);
    assert.match(html, /id="settingsPage"[\s\S]*id="profileLogoutBtn"/);
    const infoPane = html.match(/id="profileInfoPane"[\s\S]*?id="settingsPage"/);
    assert.ok(infoPane);
    assert.doesNotMatch(infoPane[0], /profileLogoutBtn/);
  }
  assert.match(generalsJs, /setProfileTab/);
  assert.match(generalsJs, /settingsPage/);
});

test('手机个人信息界面按横屏放大，电脑界面不套手机尺寸', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const profileJs = fs.readFileSync(new URL('./modules/profilePanel.js', import.meta.url), 'utf8');
  const sessionJs = fs.readFileSync(new URL('./modules/session.js', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage:has\(#profilePage:not\(\[hidden\]\)\) \.hall-nav-bleed/);
  assert.match(css, /#mobileStage \.profile-page-nav\s*\{[^}]*width:\s*220px/);
  assert.match(css, /#mobileStage \.profile-page-tab img,\s*#mobileStage \.profile-page-tab-icon\s*\{[^}]*width:\s*112px/);
  assert.match(css, /#mobileStage \.profile-page-card,\s*#mobileStage \.profile-settings-pane\s*\{[^}]*width:\s*min\(760px/);
  assert.match(css, /#mobileStage \.profile-avatar\s*\{[^}]*width:\s*112px/);
  assert.match(css, /#mobileStage \.profile-field input,\s*#mobileStage \.profile-field select\s*\{[^}]*height:\s*60px/);
  assert.match(css, /#mobileStage \.profile-actions button,\s*#mobileStage \.profile-logout-btn\s*\{[^}]*min-height:\s*80px/);
  assert.match(pcCss, /#profilePage/);
  assert.match(pcCss, /\.profile-page-card/);
  assert.match(profileJs, /applyAvatar\(/);
  assert.match(sessionJs, /applyAvatar\(refs\.lobbyHeadAvatar/);
  assert.doesNotMatch(pcCss, /\.profile-page-card\s*\{[^}]*width:\s*min\(980px/);
  assert.doesNotMatch(pcCss, /#mobileStage \.profile-avatar/);
});



