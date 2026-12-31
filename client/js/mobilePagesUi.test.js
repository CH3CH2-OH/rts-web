import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';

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
  assert.match(css, /--chat-panel-top:\s*140px/);
  assert.match(css, /#mobileStage \.daily-output-chip \.daily-output-item\s*\{[^}]*height:\s*64px/);
  assert.match(css, /#mobileStage \.daily-output-chip \.daily-output-item\s*\{[^}]*width:\s*128px/);
  assert.match(css, /#mobileStage \.daily-output-chip \.daily-output-item\s*\{[^}]*font-size:\s*22px/);
  assert.match(css, /#mobileStage \.goal-panel\s*\{[^}]*width:\s*520px/);
  assert.match(css, /#mobileStage \.city-info-tag\s*\{[^}]*width:\s*800px/);
  assert.match(css, /#mobileStage #cityInfoAction\s*\{[^}]*height:\s*88px/);
  assert.match(css, /#mobileStage \.city-info-tools button\s*\{[^}]*height:\s*68px/);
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
  assert.match(mobileHall, /href="\/m\/css\/rule-editor\.css"/);
  assert.match(mobileHall, /href="\/m\/css\/mobile\.css"/);
  assert.doesNotMatch(mobileHall, /href="\/css\/style\.css"/);
  assert.doesNotMatch(mobileHall, /href="\/css\/workshop-map\.css"/);
  assert.doesNotMatch(mobileHall, /href="\/css\/rule-editor\.css"/);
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

test('手机房间列表和创建房间按横屏放大，电脑创建房间也改成界面', () => {
  const mobileHall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const pcHall = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const mobilePage = mobileHall.slice(mobileHall.indexOf('id="createRoomPage"'), mobileHall.indexOf('id="roomInviteModal"'));
  const pcPage = pcHall.slice(pcHall.indexOf('id="createRoomPage"'), pcHall.indexOf('id="roomInviteModal"'));
  assert.match(mobilePage, /class="create-room-main"/);
  assert.match(mobilePage, /class="create-room-side"/);
  assert.match(mobilePage, /id="createRoomCapacity"/);
  assert.match(mobilePage, /id="createRoomMap"/);
  assert.match(mobilePage, /id="createRoomMapCanvas"/);
  assert.match(mobilePage, /id="createRoomConfirm"/);
  assert.match(pcPage, /class="create-room-main"/);
  assert.match(pcPage, /class="create-room-side"/);
  assert.match(css, /#mobileStage \.room-list\s*\{[^}]*grid-template-columns:\s*repeat\(4,/);
  assert.match(css, /#mobileStage \.room-catalog-foot \.hall-menu-btn\s*\{[^}]*height:\s*100px/);
  assert.match(css, /#mobileStage #createRoomPage \.create-room-card\s*\{[^}]*width:\s*100%/);
  assert.match(css, /#mobileStage #findRoomModal \.create-room-card\s*\{[^}]*width:\s*min\(900px/);
  assert.match(css, /#mobileStage #roomSettingsModal \.create-room-card\s*\{[^}]*width:\s*min\(900px/);
});

test('手机导航栏返回热区铺满栏高并贴到左边缘，图标不拉伸', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  assert.match(css, /导航栏返回：热区铺满栏高并贴到屏幕左缘/);
  assert.match(css, /#mobileStage #lobby \.lobby-card:has\(#shopPage:not\(\[hidden\]\)\) #hallPageBackWrap,[\s\S]*?left:\s*calc\(-1 \* var\(--safe-left/);
  assert.match(css, /#mobileStage #lobby \.lobby-card:has\(#shopPage:not\(\[hidden\]\)\) #hallPageBackWrap,[\s\S]*?height:\s*120px/);
  assert.match(css, /#mobileStage #lobby \.lobby-card:has\(#shopPage:not\(\[hidden\]\)\) #hallPageBack,[\s\S]*?background:[^;]*right center \/ 128px auto no-repeat/);
  assert.match(css, /#mobileStage #lobby \.gaze-return\.hall-return-icon,[\s\S]*?height:\s*120px/);
  assert.match(css, /#mobileStage #lobby \.ranked-hall-back\.hall-return-icon \{[\s\S]*?width:\s*calc\(156px \+ var\(--safe-left/);
  assert.match(css, /#mobileStage:has\(#lobby:not\(\.hidden\)\) #mobileSafe,[\s\S]*?overflow:\s*visible/);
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
  assert.match(css, /#mobileStage:has\(#profilePage:not\(\[hidden\]\) #settingsPage:not\(\[hidden\]\)\) \.hall-nav-bleed/);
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
  assert.match(css, /#mobileStage:has\(#profilePage:not\(\[hidden\]\) #settingsPage:not\(\[hidden\]\)\) \.hall-stage-bg/);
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
  assert.match(viewJs, /mapCityNameFontPx\(/);
  assert.match(viewJs, /mapCoreCaptionFontPx\(/);
  assert.doesNotMatch(viewJs, /28 \* mobileMapUiScale\(\)/);
  assert.doesNotMatch(viewJs, /12 \* mobileMapUiScale\(\)/);
  assert.doesNotMatch(viewJs, /11 \* mobileMapUiScale\(\)/);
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
  assert.match(css, /#mobileStage \.daily-output-chip,\s*#mobileStage \.latency-chip,\s*#mobileStage \.city-cap-chip[\s\S]*?flex-wrap:\s*nowrap/);
  assert.match(css, /#mobileStage \.day-clock\s*\{[^}]*width:\s*92px/);
  assert.match(css, /#mobileStage \.day-clock b\s*\{[^}]*font-size:\s*30px/);
  assert.match(css, /#mobileStage \.game-resources\s*\{[^}]*min-width:\s*max-content/);
  assert.match(css, /#mobileStage #attackPanel \.ap-step,\s*#mobileStage #attackPanel \.ap-source-board \.ap-source-side \.ap-step\s*\{[^}]*width:\s*88px/);
  assert.match(css, /#mobileStage #attackPanel \.ap-source-board \.ap-source-side\s*\{[^}]*min-height:\s*88px/);
  assert.match(css, /#mobileStage #attackPanel \.ap-source-op[\s\S]*?min-height:\s*112px/);
  assert.match(css, /#mobileStage #attackPanel \.ap-tab,\s*#mobileStage \.pp-view-tab\s*\{[^}]*min-height:\s*112px/);
  assert.match(css, /#mobileStage #attackPanel,\s*#mobileStage #vassalPanel,\s*#mobileStage #taskPanel,\s*#mobileStage #noticePanel,\s*#mobileStage #playerPanel\s*\{[^}]*width:\s*520px/);
  assert.match(css, /#mobileStage #noticePanel \.notice-filter-btn\s*\{[^}]*display:\s*none/);
  assert.match(css, /#mobileStage #vassalPanel \.mine-lord strong\s*\{[^}]*font-size:\s*32px/);
  assert.match(css, /#mobileStage #taskPanel \.pp-task-city select\s*\{[^}]*height:\s*80px/);
  assert.doesNotMatch(pcCss, /\.day-clock\s*\{[^}]*width:\s*80px/);
  assert.doesNotMatch(pcCss, /#attackPanel \.ap-step\s*\{[^}]*width:\s*88px/);
});

test('手机城池信息标签的建筑管理运输计谋在标签上方，电脑仍在下方', () => {
  const mobileHall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const pcHall = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const mobileTag = mobileHall.slice(mobileHall.indexOf('id="cityInfoTag"'), mobileHall.indexOf('id="roomBroadcast"'));
  const pcTag = pcHall.slice(pcHall.indexOf('id="cityInfoTag"'), pcHall.indexOf('id="roomBroadcast"'));
  assert.ok(mobileTag.indexOf('id="cityInfoHead"') < mobileTag.indexOf('class="city-info-body"'));
  assert.ok(pcTag.indexOf('class="city-info-body"') < pcTag.indexOf('id="cityInfoHead"'));
  assert.ok(mobileTag.indexOf('class="city-info-body"') < mobileTag.indexOf('id="cityInfoSwitch"'));
  assert.ok(mobileTag.indexOf('id="cityInfoSwitch"') < mobileTag.indexOf('id="cityInfoBadge"'));
  assert.match(mobileTag, /id="cityInfoBadge"[^>]*aria-label="聚焦主城"/);
  assert.doesNotMatch(mobileTag, /id="cityInfoBadge"[^>]*aria-hidden="true"/);
  assert.ok(pcTag.indexOf('id="cityInfoSwitch"') < pcTag.indexOf('class="city-info-body"'));
  assert.match(mobileTag, /data-city-view="build"[^>]*aria-label="建筑"/);
  assert.match(mobileTag, /data-city-view="detail"[^>]*aria-label="管理"/);
  assert.match(mobileTag, /data-city-view="transport"[^>]*aria-label="运输"/);
  assert.match(mobileTag, /data-city-view="scheme"[^>]*aria-label="计谋"/);
  assert.match(mobileTag, /\/m\/assets\/ui\/match\/city-view-build\.png/);
  assert.match(mobileTag, /\/m\/assets\/ui\/match\/city-view-manage\.png/);
  assert.match(mobileTag, /\/m\/assets\/ui\/match\/city-view-transport\.png/);
  assert.match(mobileTag, /\/m\/assets\/ui\/match\/city-view-scheme\.png/);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/city-view-build.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/city-view-manage.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/city-view-transport.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/city-view-scheme.png', import.meta.url)), true);
});

test('手机城池信息标签在操作面板左侧下方并按横屏放大', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const viewJs = fs.readFileSync(new URL('./modules/view.js', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage \.city-info-tag\s*\{[^}]*top:\s*auto/);
  assert.match(css, /#mobileStage \.city-info-tag\s*\{[^}]*bottom:\s*12px/);
  assert.match(css, /#mobileStage:has\(#lobby\.hidden\) \.game-viewport:has\(> \.player-panel:not\(\.hidden\)\) > \.city-info-tag\s*\{[^}]*right:\s*calc\(520px \+ 12px\)/);
  assert.match(css, /#mobileStage \.city-info-tag\s*\{[^}]*width:\s*800px/);
  assert.match(css, /#mobileStage #cityInfoAction\s*\{[^}]*height:\s*88px/);
  assert.match(css, /#mobileStage \.city-info-tag\.is-own #cityInfoAction:not\(\[hidden\]\)\s*\{[^}]*top:\s*0/);
  assert.match(css, /#mobileStage \.city-info-tag\.is-own #cityInfoAction:not\(\[hidden\]\)\s*\{[^}]*right:\s*calc\(125px \* 4 \+ 8px \* 3 \+ 8px\)/);
  assert.match(css, /#mobileStage \.city-info-switch\s*\{[^}]*justify-content:\s*space-between/);
  assert.match(css, /#mobileStage \.city-info-switch button\s*\{[^}]*city-view-switch\.png/);
  assert.match(css, /#mobileStage \.city-info-switch button\s*\{[^}]*width:\s*125px/);
  assert.match(css, /#mobileStage \.city-info-switch button\s*\{[^}]*height:\s*68px/);
  assert.match(css, /#mobileStage \.city-info-switch button\s*\{[^}]*color:\s*#fff2cc/);
  assert.doesNotMatch(pcCss, /city-view-switch\.png/);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/city-view-switch.png', import.meta.url)), true);
  assert.match(css, /#mobileStage \.faction-badge\.city-info-badge\s*\{[^}]*align-self:\s*center/);
  assert.match(css, /#mobileStage \.city-info-switch\s*\{[^}]*pointer-events:\s*none/);
  assert.match(css, /#mobileStage \.city-info-switch button\s*\{[^}]*pointer-events:\s*auto/);
  assert.match(css, /#mobileStage \.city-info-tools button\s*\{[^}]*height:\s*68px/);
  assert.match(css, /#mobileStage \.city-info-stock\s*\{[^}]*width:\s*400px/);
  assert.doesNotMatch(pcCss, /\.city-info-tag\.is-own #cityInfoAction:not\(\[hidden\]\)\s*\{[^}]*top:\s*0/);
  assert.match(viewJs, /56 \* mobileMapUiScale\(\)/);
  assert.match(viewJs, /mapCityInfoBadgeFontPx\(/);
  assert.match(viewJs, /cityInfoBadge[\s\S]*focusCityFromInfoBadge/);
  assert.match(viewJs, /function focusCityFromInfoBadge\(/);
  assert.match(viewJs, /cityInfoBadgeFocusCityId\(/);
  assert.match(viewJs, /panToCity\(city\)/);
  assert.match(viewJs, /citySwitchLockUntil/);
  assert.match(viewJs, /now < citySwitchLockUntil/);
  assert.doesNotMatch(pcCss, /\.city-info-tag\s*\{[^}]*bottom:\s*12px/);
  assert.doesNotMatch(pcCss, /right:\s*calc\(760px \+ 12px\)/);
  assert.doesNotMatch(pcCss, /right:\s*calc\(920px \+ 12px\)/);
});

test('手机局内右下有城池按钮，点击只开城池信息，长按再移动镜头', () => {
  const mobileHall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const pcHall = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const viewJs = fs.readFileSync(new URL('./modules/view.js', import.meta.url), 'utf8');
  const icon = new URL('../m/assets/ui/hall/mobile-city-btn.png', import.meta.url);
  assert.match(mobileHall, /id="mobileCityBtn"/);
  assert.match(mobileHall, /id="mobileCityBtn"[^>]*aria-label="城池"/);
  assert.match(mobileHall, /\/m\/assets\/ui\/hall\/mobile-city-btn\.png/);
  assert.equal(fs.existsSync(icon), true);
  assert.doesNotMatch(pcHall, /id="mobileCityBtn"/);
  assert.match(css, /#mobileStage:has\(#lobby\.hidden\):has\(#cityInfoTag\[hidden\]\) #mobileCityBtn\s*\{[^}]*display:\s*inline-flex/);
  assert.match(css, /#mobileStage:has\(#lobby\.hidden\):has\(#cityInfoTag:not\(\[hidden\]\)\) #mobileCityBtn\s*\{[^}]*display:\s*none/);
  assert.match(css, /#mobileStage #mobileCityBtn\s*\{[^}]*right:\s*calc\(12px \+ var\(--safe-right/);
  assert.match(css, /#mobileStage #mobileCityBtn\s*\{[^}]*bottom:\s*calc\(12px \+ var\(--safe-right/);
  assert.match(css, /#mobileStage #mobileCityBtn\s*\{[^}]*border-radius:\s*50%/);
  assert.match(css, /#mobileStage #mobileCityBtn img\s*\{[^}]*width:\s*100%/);
  assert.match(css, /#mobileStage:has\(#lobby\.hidden\) \.city-info-tag\s*\{[^}]*right:\s*calc\(12px \+ var\(--safe-right/);
  assert.match(css, /#mobileStage:has\(#lobby\.hidden\) \.game-viewport:has\(> \.player-panel:not\(\.hidden\)\) > \.city-info-tag\s*\{[^}]*right:\s*calc\(520px \+ 12px\)/);
  assert.match(viewJs, /mobileCityBtn/);
  assert.match(viewJs, /isMain === true/);
  assert.match(viewJs, /openOwnCapitalFromMobileButton\(\{ pan: false \}\)/);
  assert.match(viewJs, /openOwnCapitalFromMobileButton\(\{ pan: true \}\)/);
  assert.match(viewJs, /if \(options\.pan\) panToCity\(city\)/);
  assert.match(viewJs, /MOBILE_CITY_LONG_PRESS_MS/);
  assert.doesNotMatch(pcCss, /#mobileCityBtn/);
});

test('手机对局导航栏改成单行矮栏，资源和四个操作按钮仍可点', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage #gameOps\s*\{[^}]*min-height:\s*128px/);
  assert.match(css, /#mobileStage #gameOps\s*\{[^}]*flex-wrap:\s*nowrap/);
  assert.match(css, /#mobileStage #gameOps\s*\{[^}]*background:\s*rgba\(8,\s*18,\s*20,\s*0\.32\)/);
  assert.match(css, /#mobileStage:has\(#lobby\.hidden\) #gameOps\s*\{[^}]*position:\s*absolute/);
  assert.match(css, /#mobileStage:has\(#lobby\.hidden\) #gameOps\s*\{[^}]*padding-left:\s*calc\(4px \+ var\(--safe-left/);
  assert.match(css, /#mobileStage #gameOps \.ops-status\s*\{[^}]*flex:\s*1 1 auto/);
  assert.match(css, /#mobileStage #liveOps\s*\{[^}]*flex:\s*0 0 auto/);
  assert.match(css, /#mobileStage #liveOps\s*\{[^}]*justify-content:\s*flex-end/);
  assert.match(css, /#mobileStage #liveOps button\s*\{[^}]*min-width:\s*112px/);
  assert.match(css, /#mobileStage #liveOps button\s*\{[^}]*height:\s*112px/);
  assert.match(css, /#mobileStage #liveOps button\s*\{[^}]*border-radius:\s*50%/);
  assert.match(css, /#mobileStage \.daily-output-chip\s*\{[^}]*flex-flow:\s*row wrap/);
  assert.match(css, /#mobileStage \.daily-output-chip > em\s*\{[^}]*flex:\s*1 0 100%/);
  assert.match(css, /#mobileStage \.daily-output-chip > em\s*\{[^}]*font-size:\s*22px/);
  assert.match(css, /#mobileStage \.daily-output-chip > em,\s*#mobileStage \.latency-chip > em,\s*#mobileStage \.city-cap-chip > em\s*\{[^}]*color:\s*#f6ead2/);
  assert.match(css, /#mobileStage \.city-cap-chip,\s*#mobileStage \.latency-chip\s*\{[^}]*flex-flow:\s*column nowrap/);
  assert.match(css, /#mobileStage \.latency-chip > em\s*\{[^}]*width:\s*auto/);
  assert.match(css, /@media \(max-width: 1240px\)\s*\{[\s\S]*#mobileStage #gameOps\s*\{[^}]*flex-wrap:\s*nowrap/);
  assert.doesNotMatch(css, /#mobileStage #gameOps\s*\{[^}]*min-height:\s*288px/);
  assert.doesNotMatch(pcCss, /#gameOps\s*\{[^}]*background:\s*rgba\(8,\s*18,\s*20,\s*0\.32\)/);
  assert.doesNotMatch(pcCss, /#liveOps button\s*\{[^}]*height:\s*112px/);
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
  assert.match(css, /#mobileStage \.profile-page-nav\s*\{[^}]*width:\s*300px/);
  assert.match(css, /#mobileStage \.profile-page-tab img,\s*#mobileStage \.profile-page-tab-icon\s*\{[^}]*width:\s*168px/);
  assert.match(css, /#mobileStage \.profile-page-card,\s*#mobileStage \.profile-settings-pane\s*\{[^}]*width:\s*min\(1040px/);
  assert.match(css, /#mobileStage \.profile-avatar\s*\{[^}]*width:\s*148px/);
  assert.match(css, /#mobileStage \.profile-field input,\s*#mobileStage \.profile-field select\s*\{[^}]*height:\s*72px/);
  assert.match(css, /#mobileStage \.profile-actions button,\s*#mobileStage \.profile-logout-btn\s*\{[^}]*min-height:\s*80px/);
  assert.match(pcCss, /#profilePage/);
  assert.match(pcCss, /\.profile-page-card/);
  assert.match(profileJs, /applyAvatar\(/);
  assert.match(sessionJs, /applyAvatar\(refs\.lobbyHeadAvatar/);
  assert.doesNotMatch(pcCss, /\.profile-page-card\s*\{[^}]*width:\s*min\(980px/);
  assert.doesNotMatch(pcCss, /#mobileStage \.profile-avatar/);
});

test('主公导航栏右侧三个按钮用无圆头的观星墨条背景，电脑和手机都换新图', () => {
  const css = fs.readFileSync(new URL('../m/css/hall.css', import.meta.url), 'utf8');
  const mobileCss = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const mobileAsset = new URL('../m/assets/ui/hall/lord-own-tab.png', import.meta.url);
  const pcAsset = new URL('../assets/ui/hall/lord-own-tab.png', import.meta.url);
  assert.equal(fs.existsSync(mobileAsset), true);
  assert.equal(fs.existsSync(pcAsset), true);
  assert.match(css, /\.general-own-tab\.nav-ribbon\s*\{[^}]*url\("\/m\/assets\/ui\/hall\/lord-own-tab\.png"\)/);
  assert.match(css, /\.general-own-tab\.nav-ribbon\.is-on\s*\{[^}]*url\("\/m\/assets\/ui\/hall\/lord-own-tab\.png"\)/);
  assert.match(mobileCss, /#mobileStage \.general-own-tab\.nav-ribbon\s*\{[^}]*width:\s*220px/);
  assert.match(mobileCss, /#mobileStage \.general-own-tab\.nav-ribbon\s*\{[^}]*height:\s*72px/);
  assert.match(pcCss, /\.general-own-tab\.nav-ribbon\s*\{[^}]*url\("\/assets\/ui\/hall\/lord-own-tab\.png"\)/);
  assert.match(pcCss, /\.general-own-tab\.nav-ribbon\.is-on\s*\{[^}]*url\("\/assets\/ui\/hall\/lord-own-tab\.png"\)/);
  assert.match(pcCss, /\.general-own-tab\.nav-ribbon\s*\{[^}]*width:\s*136px/);
  assert.match(pcCss, /\.general-own-tab\.nav-ribbon\s*\{[^}]*height:\s*44px/);
  assert.doesNotMatch(pcCss, /\.general-own-tab\.nav-ribbon[^{]*\{[^}]*\/assets\/ui\/hall\/own-tab\.png/);
  assert.doesNotMatch(pcCss, /\.general-own-tab\.nav-ribbon[^{]*\{[^}]*\/assets\/ui\/hall\/own-tab-on\.png/);
});

test('手机对局任务面板改名加高，折叠按钮按任务条，并和聊天互斥', () => {
  const mobileHall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const pcHall = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const mobileCss = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const goalsJs = fs.readFileSync(new URL('./modules/achievements.js', import.meta.url), 'utf8');
  const chatJs = fs.readFileSync(new URL('./modules/chat.js', import.meta.url), 'utf8');
  const mobileTag = mobileHall.slice(mobileHall.indexOf('id="goalPanel"'), mobileHall.indexOf('class="game-col"'));
  const pcTag = pcHall.slice(pcHall.indexOf('id="goalPanel"'), pcHall.indexOf('class="game-col"'));
  assert.match(mobileTag, /aria-label="对局任务"/);
  assert.match(mobileTag, /<strong>对局任务<\/strong>/);
  assert.match(mobileTag, /id="goalPanelCount"/);
  assert.match(mobileTag, /id="goalPanelToggle"/);
  assert.match(mobileTag, /goal-panel-toggle-icon/);
  assert.match(mobileTag, /<strong>对局任务<\/strong>\s*<span id="goalPanelCount"/);
  assert.match(mobileTag, /id="goalPanelCount"/);
  assert.match(mobileTag, /<\/header>\s*<button id="goalPanelToggle"/);
  assert.doesNotMatch(mobileTag, /<header class="goal-panel-head">[\s\S]*id="goalPanelToggle"[\s\S]*<\/header>/);
  assert.doesNotMatch(mobileTag, />收起</);
  assert.match(pcTag, /aria-label="目标"/);
  assert.match(pcTag, /<strong>目标<\/strong>/);
  assert.match(pcTag, />收起</);
  assert.doesNotMatch(pcTag, /对局任务/);
  assert.match(mobileCss, /#mobileStage:has\(#lobby\.hidden\) \.goal-panel:not\(\.is-collapsed\)\s*\{[^}]*top:\s*50%;[^}]*transform:\s*translateY\(-50%\)/);
  assert.match(mobileCss, /#mobileStage \.goal-panel\.is-collapsed\s*\{[^}]*top:\s*50%;[^}]*transform:\s*translateY\(-50%\)/);
  assert.match(mobileCss, /#mobileStage \.goal-panel-list\s*\{[^}]*max-height:\s*calc\(4 \* 102px\)/);
  assert.match(mobileCss, /#mobileStage \.goal-card\.goal-victory\s*\{[^}]*min-height:\s*102px/);
  assert.match(mobileCss, /#mobileStage \.goal-card:not\(\.goal-victory\)\s*\{[^}]*grid-template-columns:\s*20px 1fr auto/);
  assert.match(mobileCss, /#mobileStage \.goal-card\.goal-victory \.goal-victory-cities\s*\{[^}]*justify-self:\s*end/);
  assert.match(mobileCss, /#mobileStage \.goal-victory-item\s*\{[^}]*border:\s*1px solid/);
  assert.match(mobileCss, /#mobileStage \.goal-victory-item button\.ghost\.small\s*\{[^}]*font-size:\s*22px/);
  assert.match(mobileCss, /#mobileStage \.goal-panel\.is-collapsed \.goal-panel-body\s*\{[^}]*display:\s*block/);
  assert.match(mobileCss, /#mobileStage \.goal-panel\.is-collapsed \.goal-card:not\(\.is-pinned\)\s*\{[^}]*display:\s*none/);
  assert.match(mobileCss, /#mobileStage #inChatPanel\.is-goal-hidden\s*\{[^}]*display:\s*none/);
  assert.match(mobileCss, /#mobileStage #goalPanel\.is-chat-hidden\s*\{[^}]*display:\s*none/);
  assert.match(mobileCss, /#mobileStage \.goal-panel-count\s*\{[^}]*margin-left:\s*12px/);
  assert.doesNotMatch(mobileCss, /#mobileStage \.goal-panel-count\s*\{[^}]*margin-left:\s*auto/);
  assert.match(mobileCss, /#mobileStage \.goal-panel-head\s*\{[^}]*justify-content:\s*flex-start/);
  assert.match(mobileCss, /#mobileStage \.goal-panel-head\s*\{[^}]*cursor:\s*pointer/);
  assert.match(pcCss, /\.goal-panel-head\s*\{[^}]*justify-content:\s*space-between/);
  assert.match(mobileCss, /#mobileStage \.goal-panel\s*\{[^}]*overflow:\s*hidden/);
  assert.match(mobileCss, /#mobileStage \.goal-panel-toggle\s*\{[^}]*right:\s*8px/);
  assert.match(mobileCss, /#mobileStage \.goal-card-main strong\s*\{[^}]*color:\s*#ffe7a8/);
  assert.match(mobileCss, /#mobileStage \.goal-card-cond,[\s\S]*color:\s*#cbb892/);
  assert.match(mobileCss, /#mobileStage \.goal-card-progress\s*\{[^}]*color:\s*#7ee0a8/);
  assert.doesNotMatch(mobileCss, /#mobileStage \.goal-panel-head button\s*\{[^}]*margin-left:\s*auto/);
  assert.match(goalsJs, /mobileStage/);
  assert.match(goalsJs, /goalPanelCount/);
  assert.match(goalsJs, /is-goal-hidden/);
  assert.match(goalsJs, /is-chat-hidden/);
  assert.match(goalsJs, /rts-close-in-chat/);
  assert.match(goalsJs, /goal-panel-head[\s\S]*toggleGoalPanel/);
  assert.match(chatJs, /rts-close-in-chat/);
  assert.match(chatJs, /goalPanel/);
});

test('手机势力面板新增主公标签页，与城池人才俘虏并列并展示主公技能', () => {
  const mobileHall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const pcHall = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const panelJs = fs.readFileSync(new URL('./modules/minePanel.js', import.meta.url), 'utf8');
  assert.match(mobileHall, /id="mineTabLord"[^>]*data-mine-tab="lord"[^>]*aria-label="主公"/);
  assert.match(mobileHall, /id="mineLordSection"[^>]*aria-labelledby="mineTabLord"/);
  assert.match(mobileHall, /id="mineSkillSection"/);
  assert.match(panelJs, /lord:\s*document\.getElementById\('mineLordSection'\)/);
  assert.match(panelJs, /lord:\s*document\.getElementById\('mineTabLord'\)/);
  assert.doesNotMatch(pcHall, /mineTabLord|mineLordSection/);
});

test('手机运输页运出运入子标签保留左侧竖向栏，去掉青色字体和轮廓线', () => {
  const mobileCss = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const transportBlock = mobileCss.slice(mobileCss.indexOf('#ppViewTransport'));
  // 子标签不被改成顶部横向排列，保留原始竖向侧栏
  assert.doesNotMatch(transportBlock, /\.pp-manage-tabs\s*\{[^}]*flex-direction:\s*row/);
  assert.doesNotMatch(transportBlock, /#3fe0c8/);
  // 数量行：步进按钮、全部/一半按钮与输入框按移动端放大
  assert.match(transportBlock, /\.transport-amount-step\s*\{[^}]*flex:\s*0 0 56px/);
  assert.match(transportBlock, /\.transport-amount-fill\s*\{[^}]*min-width:\s*72px/);
  assert.match(transportBlock, /\.transport-amount-stepper input\[type="number"\]\s*\{[^}]*height:\s*56px/);
});

test('手机城池信息加宽，操作按钮有背景图，聊天和任务同宽半透，点对话框打开聊天', () => {
  const mobileHall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const pcHall = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const mobileCss = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const chatJs = fs.readFileSync(new URL('./modules/chat.js', import.meta.url), 'utf8');
  const viewJs = fs.readFileSync(new URL('./modules/view.js', import.meta.url), 'utf8');
  const helper = fs.readFileSync(new URL('./mobileMapView.js', import.meta.url), 'utf8');
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/live-ops-military.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/live-ops-faction.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/live-ops-progress.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/live-ops-notice.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/panel-fade.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/task-cell-fade.png', import.meta.url)), true);
  assert.match(mobileHall, /aria-label="军事"/);
  assert.match(mobileHall, /aria-label="势力"/);
  assert.match(mobileHall, /aria-label="进程"/);
  assert.match(mobileHall, /aria-label="通知"/);
  assert.match(mobileHall, /\/m\/assets\/ui\/match\/live-ops-military\.png/);
  assert.match(mobileHall, /\/m\/assets\/ui\/match\/live-ops-faction\.png/);
  assert.match(mobileHall, /\/m\/assets\/ui\/match\/live-ops-progress\.png/);
  assert.match(mobileHall, /\/m\/assets\/ui\/match\/live-ops-notice\.png/);
  assert.doesNotMatch(mobileHall, /data-action="attack"[^>]*>军事</);
  assert.doesNotMatch(mobileHall, /data-action="subordinate"[^>]*>势力</);
  assert.match(pcHall, /data-action="attack"[^>]*>军事</);
  assert.match(mobileCss, /#mobileStage \.city-info-tag\s*\{[^}]*width:\s*800px/);
  assert.match(mobileCss, /#mobileStage #liveOps button img\s*\{[^}]*width:\s*100%/);
  assert.match(mobileCss, /#mobileStage #liveOps button\.active\s*\{[^}]*box-shadow:/);
  assert.match(mobileCss, /#mobileStage:has\(#lobby\.hidden\) #inChatDock[\s\S]*panel-fade\.png/);
  assert.match(mobileCss, /#mobileStage \.goal-card\s*\{[^}]*task-cell-fade\.png/);
  assert.match(mobileCss, /#mobileStage \.goal-panel\s*\{[^}]*width:\s*520px/);
  assert.match(mobileCss, /#mobileStage \.chat-panel\s*\{[^}]*width:\s*min\(520px/);
  assert.match(mobileCss, /#mobileStage:has\(#lobby\.hidden\) #inChatToggleBtn\s*\{[^}]*display:\s*none/);
  assert.match(chatJs, /chat-peek[\s\S]*setChatOpen\(!zoneOpen\(\)\)/);
  assert.match(helper, /MOBILE_MAP_DEFAULT_SCALE/);
  assert.match(helper, /mobileMapMinScale/);
  assert.match(viewJs, /MOBILE_MAP_DEFAULT_SCALE/);
  assert.match(viewJs, /mobileMapMinScale/);
  assert.match(viewJs, /centerCameraOnMap/);
  assert.match(viewJs, /mapCityNameFontPx\(/);
  assert.doesNotMatch(viewJs, /28 \* mobileMapUiScale\(\)/);
  assert.doesNotMatch(pcCss, /live-ops-btn\.png/);
  assert.doesNotMatch(pcCss, /panel-fade\.png/);
  assert.match(pcHall, /id="inChatToggleBtn"/);
  assert.match(mobileHall, /id="inChatToggleBtn"/);
});

test('手机预加载界面按横屏放大卡片和文字，电脑尺寸不改', () => {
  const mobileHall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const mobileCss = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const stage = mobileHall.slice(mobileHall.indexOf('id="mobileStage"'), mobileHall.lastIndexOf('</div>'));
  assert.match(stage, /id="matchLoad"/);
  assert.match(mobileCss, /#mobileStage \.match-load\s*\{[^}]*position:\s*absolute/);
  assert.match(mobileCss, /#mobileStage \.match-load-status\s*\{[^}]*font-size:\s*40px/);
  assert.match(mobileCss, /#mobileStage \.match-load-card\s*\{[^}]*width:\s*360px/);
  assert.match(mobileCss, /#mobileStage \.match-load-card\s*\{[^}]*max-width:\s*360px/);
  assert.match(mobileCss, /#mobileStage \.match-load-meta strong\s*\{[^}]*font-size:\s*28px/);
  assert.match(mobileCss, /#mobileStage \.match-load-meta span\s*\{[^}]*font-size:\s*22px/);
  assert.match(mobileCss, /#mobileStage \.match-load-pct\s*\{[^}]*font-size:\s*26px/);
  assert.match(mobileCss, /#mobileStage \.match-load:has\(#matchLoadBottom:not\(:empty\)\) \.match-load-card\s*\{[^}]*width:\s*240px/);
  assert.match(pcCss, /\.match-load-card\s*\{[^}]*width:\s*156px/);
  assert.match(pcCss, /\.match-load-status\s*\{[^}]*font-size:\s*18px/);
  assert.doesNotMatch(pcCss, /#mobileStage \.match-load-card/);
});

test('手机对局任务列表无底板，聊天左实右透，操作面板右实左透', () => {
  const mobileCss = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/ops-panel-fade.png', import.meta.url)), true);
  assert.match(mobileCss, /#mobileStage \.goal-panel\s*\{[^}]*background:\s*transparent/);
  assert.doesNotMatch(mobileCss, /#mobileStage \.goal-panel\s*\{[^}]*panel-fade\.png/);
  assert.match(mobileCss, /#mobileStage \.goal-panel-body,\s*#mobileStage \.goal-panel-list\s*\{[^}]*background:\s*transparent/);
  assert.match(mobileCss, /#mobileStage:has\(#lobby\.hidden\) #inChatPanel \.chat-sheet[\s\S]*task-cell-fade\.png/);
  assert.match(mobileCss, /#mobileStage:has\(#lobby\.hidden\) #inChatPanel \.chat-log\s*\{[^}]*background:\s*transparent/);
  assert.match(mobileCss, /#mobileStage:has\(#lobby\.hidden\) #inChatPanel \.chat-log\s*\{[^}]*border-color:\s*transparent/);
  assert.match(mobileCss, /#mobileStage #attackPanel,\s*#mobileStage #vassalPanel,\s*#mobileStage #taskPanel,\s*#mobileStage #playerPanel,[\s\S]*ops-panel-fade\.png/);
  assert.match(mobileCss, /#mobileStage #playerPanel,[\s\S]*background-color:\s*rgba\(20, 22, 22, 0\.55\)/);
  assert.match(mobileCss, /#mobileStage #noticePanel[\s\S]*ops-panel-fade\.png/);
  assert.match(mobileCss, /#mobileStage \.player-panel \.pp-sticky\s*\{[^}]*background:\s*transparent/);
  assert.match(mobileCss, /#mobileStage #playerPanel \.build-modal-row,[\s\S]*rgba\(20, 22, 22, 0\.55\)/);
  assert.match(mobileCss, /#mobileStage #attackPanel \.ap-source-card,[\s\S]*rgba\(20, 22, 22, 0\.55\)/);
  assert.match(mobileCss, /#mobileStage #noticePanel \.notice-card,[\s\S]*rgba\(20, 22, 22, 0\.55\)/);
  assert.match(mobileCss, /#mobileStage #playerPanel \.transport-task-resource,[\s\S]*rgba\(20, 22, 22, 0\.55\)/);
  assert.match(mobileCss, /#mobileStage #attackPanel \.ap-source-card,[\s\S]*ops-panel-fade\.png/);
  assert.doesNotMatch(pcCss, /ops-panel-fade\.png/);
  assert.doesNotMatch(pcCss, /task-cell-fade\.png/);
});

test('手机退出和重连弹窗用背景图，聊天列表透出渐透底，电脑弹窗不改', () => {
  const mobileCss = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const session = fs.readFileSync(new URL('./modules/session.js', import.meta.url), 'utf8');
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/dialog-bg.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/dialog-btn.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/dialog-btn-ok.png', import.meta.url)), true);
  assert.match(mobileCss, /#mobileStage #leaveMatchMask \.modal-card,\s*#mobileStage #reconnectMask \.modal-card\s*\{[^}]*dialog-bg\.png/);
  assert.match(mobileCss, /#mobileStage #leaveMatchMask \.modal-card,\s*#mobileStage #reconnectMask \.modal-card\s*\{[^}]*border:\s*0/);
  assert.match(mobileCss, /#mobileStage #leaveMatchMask \.modal-actions button,\s*#mobileStage #reconnectMask \.modal-actions button\s*\{[^}]*dialog-btn\.png/);
  assert.match(mobileCss, /#mobileStage #leaveMatchMask \.modal-actions button\.primary,\s*#mobileStage #reconnectMask \.modal-actions button\.primary\s*\{[^}]*dialog-btn-ok\.png/);
  assert.match(mobileCss, /#mobileStage #liveOps button\s*\{[^}]*width:\s*112px/);
  assert.match(session, /getElementById\('mobileSafe'\)/);
  assert.match(session, /leaveMatchMask/);
  assert.doesNotMatch(pcCss, /dialog-bg\.png/);
  assert.doesNotMatch(pcCss, /dialog-btn\.png/);
});

test('手机开局高级城池提示和城池分配弹窗按舞台放大，分配窗用背景图并去掉青色', () => {
  const mobileCss = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const hallCss = fs.readFileSync(new URL('../m/css/hall.css', import.meta.url), 'utf8');
  const modals = fs.readFileSync(new URL('./modules/modals.js', import.meta.url), 'utf8');
  assert.match(mobileCss, /#mobileStage \.high-city-banner\s*\{[^}]*top:\s*50%/);
  assert.match(mobileCss, /#mobileStage \.high-city-banner\s*\{[^}]*translate\(-50%,\s*-50%\)/);
  assert.match(mobileCss, /#mobileStage \.high-city-banner\s*\{[^}]*min-width:\s*980px/);
  assert.match(mobileCss, /#mobileStage \.high-city-banner strong\s*\{[^}]*font-size:\s*72px/);
  assert.match(mobileCss, /#mobileStage \.high-city-banner span\s*\{[^}]*font-size:\s*36px/);
  assert.match(mobileCss, /high-city-banner-pulse-center/);
  assert.match(mobileCss, /#mobileStage #cityAssignmentMask\s*\{[^}]*position:\s*absolute/);
  assert.match(mobileCss, /#mobileStage #cityAssignmentMask \.modal-card\s*\{[^}]*dialog-bg\.png/);
  assert.match(mobileCss, /#mobileStage #cityAssignmentMask \.modal-card\s*\{[^}]*border:\s*0/);
  assert.match(mobileCss, /#mobileStage #cityAssignmentMask \.modal-card h2\s*\{[^}]*color:\s*#f3ead4/);
  assert.match(mobileCss, /#mobileStage #cityAssignmentMask \.modal-card h2\s*\{[^}]*font-size:\s*40px/);
  assert.match(mobileCss, /#mobileStage #cityAssignmentMask \.city-assignment-row\s*\{[^}]*rgba\(226, 195, 122/);
  assert.doesNotMatch(mobileCss, /#mobileStage #cityAssignmentMask \.city-assignment-row\s*\{[^}]*63, 224, 200/);
  assert.match(mobileCss, /#mobileStage #cityAssignmentMask \.modal-actions button\.primary\s*\{[^}]*border-image:[^}]*dialog-btn-ok\.png/);
  assert.match(mobileCss, /#mobileStage #cityAssignmentMask \.modal-actions button\.primary\s*\{[^}]*120 fill/);
  assert.match(modals, /cityAssignmentMask/);
  assert.match(modals, /getElementById\('mobileSafe'\)/);
  assert.match(hallCss, /\.high-city-banner strong\s*\{[^}]*font-size:\s*28px/);
  assert.match(pcCss, /\.high-city-banner strong\s*\{[^}]*font-size:\s*28px/);
  assert.match(pcCss, /\.modal-card h2\s*\{[^}]*color:\s*var\(--accent\)/);
  assert.doesNotMatch(pcCss, /#cityAssignmentMask/);
  assert.doesNotMatch(pcCss, /dialog-bg\.png/);
});

function decodePngRgba(buf) {
  assert.equal(buf.subarray(0, 8).toString('binary'), '\x89PNG\r\n\x1a\n');
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idats = [];
  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const data = buf.subarray(offset + 8, offset + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + len;
  }
  assert.equal(bitDepth, 8);
  assert.equal(colorType, 6);
  assert.equal(interlace, 0);
  const inflated = zlib.inflateSync(Buffer.concat(idats));
  const bpp = 4;
  const stride = width * bpp;
  const rgba = Buffer.alloc(height * stride);
  let src = 0;
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    if (pb <= pc) return b;
    return c;
  };
  for (let y = 0; y < height; y++) {
    const filter = inflated[src++];
    const row = y * stride;
    const prev = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const raw = inflated[src++];
      const left = x >= bpp ? rgba[row + x - bpp] : 0;
      const up = y > 0 ? rgba[prev + x] : 0;
      const upLeft = y > 0 && x >= bpp ? rgba[prev + x - bpp] : 0;
      let val = raw;
      if (filter === 1) val = (raw + left) & 255;
      else if (filter === 2) val = (raw + up) & 255;
      else if (filter === 3) val = (raw + ((left + up) >> 1)) & 255;
      else if (filter === 4) val = (raw + paeth(left, up, upLeft)) & 255;
      else assert.equal(filter, 0);
      rgba[row + x] = val;
    }
  }
  return { width, height, data: rgba };
}

function pngPixel(img, x, y) {
  const i = (y * img.width + x) * 4;
  return [img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]];
}

function measureCreamTextHeight(img) {
  const { width: w, height: h, data } = img;
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const rmax = Math.min(cx, cy);
  let minY = h;
  let maxY = 0;
  let count = 0;
  for (let y = Math.floor(h * 0.70); y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const a = data[i + 3];
      if (a < 180) continue;
      if (Math.hypot(x - cx, y - cy) > rmax * 0.78) continue;
      if (r >= 190 && g >= 155 && b >= 95 && (r - b) >= 40) {
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        count += 1;
      }
    }
  }
  assert.ok(count > 80, 'cream text pixels missing');
  return maxY - minY + 1;
}

test('手机军事势力进程通知按钮灰底半透，文字接近城池', () => {
  const city = decodePngRgba(fs.readFileSync(new URL('../m/assets/ui/hall/mobile-city-btn.png', import.meta.url)));
  const cityFill = pngPixel(city, 100, 434);
  assert.ok(cityFill[3] >= 80 && cityFill[3] <= 120, `city fill alpha ${cityFill[3]}`);
  const cityTextOnScreen = measureCreamTextHeight(city) / city.height * 128;

  const buttons = [
    {
      name: 'military',
      file: '../m/assets/ui/match/live-ops-military.png',
      fill: [[200, 512], [180, 512], [820, 512]],
      art: [[512, 512], [512, 280]],
    },
    {
      name: 'faction',
      file: '../m/assets/ui/match/live-ops-faction.png',
      fill: [[200, 512], [180, 700], [820, 512]],
      art: [[356, 421], [512, 400]],
    },
    {
      name: 'progress',
      file: '../m/assets/ui/match/live-ops-progress.png',
      fill: [[200, 512], [180, 512], [820, 512]],
      art: [[512, 350], [430, 360]],
    },
    {
      name: 'notice',
      file: '../m/assets/ui/match/live-ops-notice.png',
      fill: [[200, 512], [180, 512], [820, 512]],
      art: [[512, 450], [500, 280]],
    },
  ];

  for (const button of buttons) {
    const img = decodePngRgba(fs.readFileSync(new URL(button.file, import.meta.url)));
    for (const [x, y] of button.fill) {
      const [r, g, b, a] = pngPixel(img, x, y);
      assert.ok(Math.max(r, g, b) < 80, `${button.name} fill color ${r},${g},${b}`);
      assert.ok(a >= 80 && a <= 120, `${button.name} fill alpha ${a} at ${x},${y}`);
    }
    for (const [x, y] of button.art) {
      const art = pngPixel(img, x, y);
      assert.equal(art[3], 255, `${button.name} art alpha at ${x},${y}`);
    }
    const textOnScreen = measureCreamTextHeight(img) / img.height * 112;
    assert.ok(
      textOnScreen >= cityTextOnScreen * 0.92,
      `${button.name} text ${textOnScreen.toFixed(2)} vs city ${cityTextOnScreen.toFixed(2)}`,
    );
  }
});

test('手机建筑管理运输计谋按钮是长方形金边图，灰底半透', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const pcHall = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage \.city-info-tools button\s*\{[^}]*width:\s*125px/);
  assert.match(css, /#mobileStage \.city-info-tools button\s*\{[^}]*height:\s*68px/);
  assert.match(css, /#mobileStage \.city-info-tools button img\s*\{[^}]*height:\s*100%/);
  assert.match(css, /#mobileStage \.city-info-tools button\.is-active[\s\S]*?box-shadow:/);
  assert.match(css, /#mobileStage \.city-info-card\s*\{[^}]*city-info-tag-bg\.png/);
  assert.match(css, /#mobileStage \.city-info-card\s*\{[^}]*border-image-width:\s*10px/);
  assert.match(css, /#mobileStage \.city-info-troop-line,[\s\S]*?white-space:\s*nowrap/);
  assert.doesNotMatch(css, /#mobileStage \.city-info-tag\s*\{[^}]*city-info-tag-bg\.png/);
  assert.match(css, /#mobileStage \.city-info-card\s*\{[^}]*background:\s*transparent/);
  assert.doesNotMatch(css, /#mobileStage \.city-info-tools button\s*\{[^}]*border-radius:\s*50%/);
  assert.doesNotMatch(css, /#mobileStage \.city-info-tools button\s*\{[^}]*live-ops-btn\.png/);
  assert.doesNotMatch(pcCss, /city-info-tag-bg\.png/);
  assert.match(pcHall, /data-city-view="build">建筑</);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/city-info-tag-bg.png', import.meta.url)), true);

  const buttons = [
    { name: 'build', file: '../m/assets/ui/match/city-view-build.png' },
    { name: 'manage', file: '../m/assets/ui/match/city-view-manage.png' },
    { name: 'transport', file: '../m/assets/ui/match/city-view-transport.png' },
    { name: 'scheme', file: '../m/assets/ui/match/city-view-scheme.png' },
  ];
  let sharedSize = '';
  for (const button of buttons) {
    const img = decodePngRgba(fs.readFileSync(new URL(button.file, import.meta.url)));
    const size = `${img.width}x${img.height}`;
    if (!sharedSize) sharedSize = size;
    assert.equal(size, sharedSize, `${button.name} size ${size} != ${sharedSize}`);
    assert.ok(img.width > img.height * 1.6, `${button.name} not rectangular ${img.width}x${img.height}`);
    assert.equal(pngPixel(img, 0, 0)[3], 0);
    const fill = pngPixel(img, Math.round(img.width * 0.18), Math.round(img.height * 0.18));
    assert.ok(Math.max(fill[0], fill[1], fill[2]) < 80, `${button.name} fill color ${fill}`);
    assert.ok(fill[3] >= 168 && fill[3] <= 184, `${button.name} fill alpha ${fill[3]}`);
    let cream = 0;
    let creamX = 0;
    let creamY = 0;
    for (let y = Math.round(img.height * 0.28); y < Math.round(img.height * 0.72); y += 2) {
      for (let x = Math.round(img.width * 0.22); x < Math.round(img.width * 0.78); x += 2) {
        const [r, g, b, a] = pngPixel(img, x, y);
        if (a === 255 && r > 180 && g > 150 && b > 90) {
          cream += 1;
          creamX += x;
          creamY += y;
        }
      }
    }
    assert.ok(cream > 40, `${button.name} cream text pixels ${cream}`);
    const midX = creamX / cream;
    const midY = creamY / cream;
    assert.ok(Math.abs(midX - img.width / 2) < img.width * 0.08, `${button.name} text not centered x ${midX.toFixed(1)}`);
    assert.ok(Math.abs(midY - img.height / 2) < img.height * 0.10, `${button.name} text not centered y ${midY.toFixed(1)}`);
    let goldR = 0;
    let goldG = 0;
    let goldB = 0;
    let goldN = 0;
    const band = 22;
    for (let y = 0; y < img.height; y += 2) {
      for (let x = 0; x < img.width; x += 2) {
        if (!(x < band || y < band || x >= img.width - band || y >= img.height - band)) continue;
        const [r, g, b, a] = pngPixel(img, x, y);
        if (a > 200 && r > 110 && g > 80 && r > b + 18 && g > b + 4 && (r + g + b) / 3 > 90) {
          goldR += r;
          goldG += g;
          goldB += b;
          goldN += 1;
        }
      }
    }
    assert.ok(goldN > 80, `${button.name} gold rim pixels ${goldN}`);
    assert.ok(goldR / goldN >= 200, `${button.name} gold rim red ${(goldR / goldN).toFixed(1)}`);
    assert.ok(goldG / goldN >= 168, `${button.name} gold rim green ${(goldG / goldN).toFixed(1)}`);
    let creamBright = 0;
    let creamBrightN = 0;
    for (let y = Math.round(img.height * 0.28); y < Math.round(img.height * 0.72); y += 2) {
      for (let x = Math.round(img.width * 0.22); x < Math.round(img.width * 0.78); x += 2) {
        const [r, g, b, a] = pngPixel(img, x, y);
        if (a === 255 && r > 180 && g > 150 && b > 90) {
          creamBright += r;
          creamBrightN += 1;
        }
      }
    }
    assert.ok(creamBrightN > 40, `${button.name} cream text pixels ${creamBrightN}`);
    assert.ok(creamBright / creamBrightN >= 230, `${button.name} cream text red ${(creamBright / creamBrightN).toFixed(1)}`);
  }

  const tag = decodePngRgba(fs.readFileSync(new URL('../m/assets/ui/match/city-info-tag-bg.png', import.meta.url)));
  assert.equal(pngPixel(tag, 0, 0)[3], 0);
  const tagFill = pngPixel(tag, Math.round(tag.width * 0.5), Math.round(tag.height * 0.5));
  assert.ok(Math.max(tagFill[0], tagFill[1], tagFill[2]) < 80, `tag fill color ${tagFill}`);
  assert.ok(tagFill[3] >= 168 && tagFill[3] <= 184, `tag fill alpha ${tagFill[3]}`);
  const tagRim = pngPixel(tag, 8, Math.round(tag.height / 2));
  assert.ok(tagRim[0] >= 220 && tagRim[1] >= 190, `tag rim ${tagRim}`);

  const blank = decodePngRgba(fs.readFileSync(new URL('../m/assets/ui/match/city-view-switch.png', import.meta.url)));
  assert.equal(`${blank.width}x${blank.height}`, sharedSize);
  assert.equal(pngPixel(blank, 0, 0)[3], 0);
  const blankFill = pngPixel(blank, Math.round(blank.width * 0.5), Math.round(blank.height * 0.5));
  assert.ok(Math.max(blankFill[0], blankFill[1], blankFill[2]) < 80, `switch fill color ${blankFill}`);
  assert.ok(blankFill[3] >= 168 && blankFill[3] <= 184, `switch fill alpha ${blankFill[3]}`);
  let blankCream = 0;
  for (let y = Math.round(blank.height * 0.28); y < Math.round(blank.height * 0.72); y += 2) {
    for (let x = Math.round(blank.width * 0.22); x < Math.round(blank.width * 0.78); x += 2) {
      const [r, g, b, a] = pngPixel(blank, x, y);
      if (a === 255 && r > 180 && g > 150 && b > 90) blankCream += 1;
    }
  }
  assert.equal(blankCream, 0, `switch blank still has text pixels ${blankCream}`);
  const blankRim = pngPixel(blank, 8, Math.round(blank.height / 2));
  assert.ok(blankRim[0] >= 220 && blankRim[1] >= 190, `switch rim ${blankRim}`);
});

test('手机创意工坊按横屏放大，电脑工坊不套手机尺寸', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('./modules/workshop.js', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage \.workshop-kind-bar\s*\{[^}]*width:\s*120px/);
  assert.match(css, /#mobileStage \.workshop-kind-bar \.hall-menu-btn\s*\{[^}]*font-size:\s*28px/);
  assert.match(css, /#mobileStage \.workshop-card-title\s*\{[^}]*font-size:\s*32px/);
  assert.match(css, /#mobileStage \.workshop-card-k\s*\{[^}]*font-size:\s*22px/);
  assert.match(css, /#mobileStage \.workshop-card-v\s*\{[^}]*font-size:\s*24px/);
  assert.match(css, /#mobileStage \.workshop-nav \.hall-menu-btn\s*\{[^}]*min-height:\s*100px/);
  assert.match(css, /#mobileStage #workshopList > \.hall-page-note\s*\{[^}]*font-size:\s*28px/);
  assert.match(css, /#mobileStage #workshopRuleEditor \.rule-entry-cat[\s\S]*?font-size:\s*26px/);
  assert.match(css, /#mobileStage #workshopRuleEditor \.battle-damage-field[\s\S]*?font-size:\s*26px/);
  assert.match(css, /#mobileStage #workshopRuleEditor \.battle-damage-field > input[\s\S]*?width:\s*140px/);
  assert.match(css, /#mobileStage #workshopRuleEditor #ruleSetNameInput\s*\{[^}]*width:\s*280px/);
  assert.match(css, /#mobileStage #workshopEditor \.map-assets\s*\{[^}]*height:\s*360px/);
  assert.match(css, /#mobileStage \.workshop-list\s*\{[^}]*grid-template-rows:\s*repeat\(2,/);
  assert.match(css, /#mobileStage \.workshop-card-desc\s*\{[^}]*min-height:\s*88px/);
  assert.match(css, /#mobileStage \.workshop-rule-summary\s*\{[^}]*font-size:\s*32px/);
  assert.match(css, /#mobileStage #workshopRuleEditor \.rule-city-levels-wrap\s*\{[^}]*grid-template-columns:\s*repeat\(2,/);
  assert.match(js, /function workshopPageSize\(/);
  assert.match(js, /mobileStage/);
  assert.match(js, /return document\.getElementById\('mobileStage'\) \? 4 : WORKSHOP_PAGE_SIZE/);
  assert.doesNotMatch(pcCss, /#mobileStage \.workshop-card-title/);
  assert.doesNotMatch(pcCss, /#mobileStage \.workshop-list/);
});

test('手机建筑面板加宽，建造卡片一行三列，正在建造做成并列子标签', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const mobileHall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const pcHall = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const buildJs = fs.readFileSync(new URL('./modules/buildPanel.js', import.meta.url), 'utf8');
  const mobileBuild = mobileHall.slice(mobileHall.indexOf('id="ppViewBuild"'), mobileHall.indexOf('id="ppViewScheme"'));
  const pcBuild = pcHall.slice(pcHall.indexOf('id="ppViewBuild"'), pcHall.indexOf('id="ppViewScheme"'));
  assert.match(css, /#mobileStage #playerPanel\s*\{[^}]*width:\s*520px/);
  assert.match(css, /#mobileStage #playerPanel \.build-modal-list,[\s\S]*?grid-template-columns:\s*repeat\(2,/);
  assert.match(css, /#mobileStage #playerPanel \.defense-fort-list,[\s\S]*?grid-template-columns:\s*repeat\(2,/);
  assert.match(css, /#mobileStage #playerPanel \.build-modal-row,[\s\S]*?min-height:\s*220px/);
  assert.match(css, /#mobileStage #playerPanel \.build-card-line\.is-cost \.res-value\s*\{[^}]*height:\s*34px/);
  assert.match(css, /#mobileStage #playerPanel \.build-go,[\s\S]*?min-height:\s*64px/);
  assert.match(css, /#mobileStage #playerPanel #cityDefenseUpgradeBtn,[\s\S]*?min-height:\s*72px/);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/build-btn-bg.png', import.meta.url)), true);
  assert.match(css, /#mobileStage #ppViewBuild button\s*\{[^}]*border-image:[^}]*live-ops-btn\.png/);
  assert.doesNotMatch(css, /#mobileStage #ppViewBuild button\s*\{[^}]*build-btn-bg\.png/);
  assert.match(css, /#mobileStage #ppViewBuild \.defense-meter-fill,[\s\S]*?#e8b45a/);
  assert.match(css, /#mobileStage #ppViewBuild \.build-type-quota,[\s\S]*?#e8b45a/);
  assert.doesNotMatch(css, /#mobileStage #ppViewBuild[\s\S]{0,400}#3fe0c8/);
  assert.doesNotMatch(pcCss, /build-btn-bg\.png/);
  assert.match(css, /#mobileStage #ppViewBuild \.pp-build-branch-pane\s*\{[^}]*overflow:\s*auto/);
  assert.match(css, /#mobileStage #ppViewBuild \.build-modal-row,[\s\S]*?rgba\(12, 10, 8, 0\.32\)/);
  assert.match(css, /#mobileStage #ppViewBuild \.build-card\s*\{[\s\S]*?backdrop-filter:\s*blur\(8px\)/);
  assert.doesNotMatch(css, /#mobileStage #ppViewBuild \.build-modal-row,[\s\S]*?rgba\(12, 10, 8, 0\.94\)/);
  assert.match(css, /#mobileStage #ppViewBuild \.pp-build-block > h3,[\s\S]*?font-size:\s*32px/);
  assert.doesNotMatch(pcCss, /#mobileStage #ppViewBuild \.build-card\s*\{[\s\S]*?backdrop-filter:\s*blur\(8px\)/);
  assert.match(css, /#mobileStage #playerPanel \.defense-tiles span,[\s\S]*?font-size:\s*24px/);
  assert.match(css, /#mobileStage #playerPanel \.defense-info-actions\s*\{[^}]*grid-column:\s*2/);
  assert.match(css, /#mobileStage #playerPanel \.defense-info-actions\s*\{[^}]*order:\s*3/);
  assert.match(css, /#mobileStage #playerPanel \.defense-tiles\s*\{[^}]*order:\s*6/);
  assert.match(css, /#mobileStage #playerPanel \.defense-meter-track\s*\{[^}]*grid-column:\s*1/);
  assert.match(css, /#mobileStage #playerPanel \.defense-meter-track\s*\{[^}]*order:\s*3/);
  const mobileViewport = mobileHall.slice(mobileHall.indexOf('class="game-viewport"'), mobileHall.indexOf('id="playerPanel"'));
  assert.match(mobileViewport, /id="ppBuildTabs"[\s\S]*id="ppBuildTabConstruct"[\s\S]*id="ppBuildTabBuilt"[\s\S]*id="ppBuildTabQueue"/);
  assert.match(mobileViewport, /id="ppBuildTabQueue"[^>]*aria-label="建造中"/);
  assert.doesNotMatch(mobileBuild, /id="ppBuildTabConstruct"/);
  assert.match(mobileBuild, /id="ppBuildBuiltPane"[\s\S]*id="buildQueueSection"/);
  assert.match(mobileBuild, /aria-label="建造中"/);
  assert.doesNotMatch(mobileHall, /正在建造/);
  assert.doesNotMatch(pcBuild, /id="ppBuildTabQueue"/);
  assert.match(pcBuild, /id="buildQueueSection"[\s\S]*id="ppBuildTabConstruct"/);
  assert.match(buildJs, /ppBuildTabQueue/);
  assert.doesNotMatch(pcCss, /#mobileStage #playerPanel \.pp-build-queue/);
  assert.doesNotMatch(pcCss, /width:\s*920px/);
  assert.doesNotMatch(pcCss, /#playerPanel \.build-modal-list,[\s\S]*?repeat\(3,/);
});

test('手机管理面板招兵和官员按横屏放大，卡片按钮缩小后下面的内容能看见', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage #playerPanel \.recruit-kind-head\s*\{[^}]*min-height:\s*72px/);
  assert.match(css, /#mobileStage #playerPanel \.recruit-kind-head button\s*\{[^}]*min-height:\s*72px/);
  assert.match(css, /#mobileStage #playerPanel \.recruit-kind-card \.recruit-amount input\s*\{[^}]*min-height:\s*72px/);
  assert.match(css, /#mobileStage #playerPanel \.pp-office-portrait\s*\{[^}]*width:\s*88px/);
  assert.match(css, /#mobileStage #playerPanel \.office-roster-actions button\s*\{[^}]*min-height:\s*72px/);
  assert.match(css, /#mobileStage #ppManagePane,\s*#mobileStage #ppManageOfficePane\s*\{[^}]*overflow:\s*auto/);
  assert.match(css, /#mobileStage #ppCityDetail\s*\{[^}]*color:\s*#f3ead4/);
  assert.match(css, /#mobileStage #ppCityDetail button\s*\{[^}]*border-image:[^}]*live-ops-btn\.png/);
  assert.match(css, /#mobileStage #ppCityDetail \.manage-modal-head h3,[\s\S]*?font-size:\s*32px/);
  assert.match(css, /#mobileStage #ppCityDetail \.office-roster-card \.office-modal-portrait\s*\{[^}]*width:\s*88px/);
  assert.match(css, /#mobileStage #ppCityDetail \.office-roster-card \.office-modal-portrait\s*\{[^}]*overflow:\s*visible/);
  assert.match(css, /#mobileStage #ppCityDetail \.office-roster-card \.office-roster-name\s*\{[^}]*position:\s*static/);
  assert.match(css, /#mobileStage #ppCityDetail \.office-roster-card \.office-modal-fact\s*\{[^}]*min-height:\s*64px/);
  assert.match(css, /#mobileStage #ppCityDetail \.office-roster-card \.office-modal-stat i,[\s\S]*?font-size:\s*26px/);
  assert.match(css, /#mobileStage #ppCityDetail \.recruit-kind-card,[\s\S]*?rgba\(12, 10, 8, 0\.54\)/);
  assert.doesNotMatch(css, /#mobileStage #ppCityDetail[\s\S]{0,500}#3fe0c8/);
  assert.doesNotMatch(pcCss, /#mobileStage #ppCityDetail/);
  assert.doesNotMatch(pcCss, /#mobileStage #playerPanel \.recruit-kind-head/);
  assert.doesNotMatch(pcCss, /#mobileStage #playerPanel \.pp-office-portrait/);
});

test('手机城池兵种卡、管理圆钮、确定按钮和招兵消耗按截图换底并放大', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const mobileHall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const pcHall = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage \.city-info-troops > span\s*\{[^}]*city-info-troop-bg\.png/);
  assert.match(css, /#mobileStage #ppOpenRecruitBtn\s*\{[^}]*manage-recruit\.png/);
  assert.match(css, /#mobileStage #ppMoveCapitalBtn\s*\{[^}]*manage-capital\.png/);
  assert.match(css, /#mobileStage #ppAbandonCityBtn\s*\{[^}]*manage-abandon\.png/);
  assert.match(css, /#mobileStage #ppOfficeTab\s*\{[^}]*manage-office\.png/);
  assert.match(css, /#mobileStage #ppCityManageTabs > \.pp-transport-btn,[\s\S]*?height:\s*80px/);
  assert.doesNotMatch(css, /#mobileStage #ppCityManageTabs > \.pp-transport-btn,[^{]*\{[^}]*border-radius:\s*50%/);
  assert.match(css, /#mobileStage #ppCityDetail \.recruit-kind-head button\s*\{[^}]*nav-action-btn\.png/);
  assert.match(css, /#mobileStage #playerPanel \.recruit-kind-cost\.res-value:has\(\.res-kind-icon\)\s*\{[^}]*min-width:\s*140px/);
  assert.match(css, /#mobileStage #playerPanel \.recruit-kind-cost\.res-value:has\(\.res-kind-icon\)\s*\{[^}]*height:\s*56px/);
  assert.match(css, /#mobileStage #playerPanel \.recruit-kind-cost \.res-kind-icon\s*\{[^}]*width:\s*32px/);
  assert.match(mobileHall, /id="ppOpenRecruitBtn"[^>]*aria-label="招兵"/);
  assert.match(mobileHall, /id="ppMoveCapitalBtn"[^>]*aria-label="迁都"/);
  assert.match(mobileHall, /id="ppAbandonCityBtn"[^>]*aria-label="弃城"/);
  assert.match(mobileHall, /id="ppOfficeTab"[^>]*aria-label="官员"/);
  assert.doesNotMatch(css, /#mobileStage #ppCityManageTabs > \.pp-transport-btn,[\s\S]*?live-ops-btn\.png/);
  assert.doesNotMatch(pcCss, /city-info-troop-bg\.png/);
  assert.doesNotMatch(pcCss, /manage-recruit\.png/);
  assert.doesNotMatch(pcCss, /manage-confirm-btn\.png/);
  assert.doesNotMatch(pcCss, /nav-action-btn\.png/);
  assert.doesNotMatch(pcHall, /manage-recruit\.png/);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/city-info-troop-bg.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/manage-recruit.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/manage-capital.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/manage-abandon.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/manage-office.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/nav-action-btn.png', import.meta.url)), true);
});

test('手机建筑页签移出操作面板，修复升级建造和招兵确定换成导航栏底图', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const mobileHall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const pcHall = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const viewport = mobileHall.slice(mobileHall.indexOf('class="game-viewport"'), mobileHall.indexOf('id="playerPanel"'));
  const buildView = mobileHall.slice(mobileHall.indexOf('id="ppViewBuild"'), mobileHall.indexOf('id="ppViewScheme"'));
  assert.match(viewport, /id="ppBuildTabs"/);
  assert.doesNotMatch(buildView, /id="ppBuildTabs"/);
  assert.match(pcHall, /id="ppViewBuild"[\s\S]*id="ppBuildTabConstruct"/);
  assert.match(css, /#mobileStage \.game-viewport:has\(> #playerPanel:not\(\.hidden\) #ppViewBuild:not\(\.hidden\)\) > #ppBuildTabs/);
  assert.match(css, /#mobileStage \.game-viewport > #ppBuildTabs > #ppBuildTabConstruct\s*\{[^}]*build-tab-construct\.png/);
  assert.match(css, /#mobileStage \.game-viewport > #ppBuildTabs > #ppBuildTabBuilt\s*\{[^}]*build-tab-built\.png/);
  assert.match(css, /#mobileStage \.game-viewport > #ppBuildTabs > #ppBuildTabQueue\s*\{[^}]*build-tab-queue\.png/);
  assert.match(css, /#mobileStage \.game-viewport > #ppBuildTabs > \.pp-transport-btn,[\s\S]*?height:\s*80px/);
  assert.doesNotMatch(css, /#mobileStage \.game-viewport > #ppBuildTabs > \.pp-transport-btn,[^{]*\{[^}]*border-radius:\s*50%/);
  assert.match(css, /#mobileStage #ppViewBuild \.build-go,[\s\S]*?nav-action-btn\.png/);
  assert.match(css, /#mobileStage #ppViewBuild #cityDefenseRepairBtn,[\s\S]*?nav-action-btn\.png/);
  assert.match(mobileHall, /id="ppBuildTabConstruct"[^>]*aria-label="建造"/);
  assert.match(mobileHall, /id="ppBuildTabBuilt"[^>]*aria-label="已建造"/);
  assert.match(mobileHall, />建造中</);
  assert.doesNotMatch(pcCss, /build-tab-construct\.png/);
  assert.doesNotMatch(pcCss, /nav-action-btn\.png/);
  assert.match(pcHall, /正在建造/);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/build-tab-construct.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/build-tab-built.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/build-tab-queue.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/nav-action-btn.png', import.meta.url)), true);
});

test('手机计谋幕府圆钮移出操作面板，运输圆钮和计谋运输格子按截图放大', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const mobileHall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const pcHall = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const schemeJs = fs.readFileSync(new URL('./modules/schemePanel.js', import.meta.url), 'utf8');
  const viewport = mobileHall.slice(mobileHall.indexOf('class="game-viewport"'), mobileHall.indexOf('id="playerPanel"'));
  const schemeView = mobileHall.slice(mobileHall.indexOf('id="ppViewScheme"'), mobileHall.indexOf('id="noticePanel"'));
  assert.match(viewport, /id="schemeOfficeSwitch"/);
  assert.doesNotMatch(schemeView, /id="schemeOfficeSwitch"/);
  assert.match(pcHall, /id="ppViewScheme"[\s\S]*id="schemeOfficeSwitch"/);
  assert.match(css, /#mobileStage \.game-viewport:has\(> #playerPanel:not\(\.hidden\) #ppViewScheme:not\(\.hidden\)\) > #schemeOfficeSwitch:not\(\.hidden\)/);
  assert.match(css, /#mobileStage #schemeSkillsSection > \.pp-city-head\s*\{[^}]*display:\s*none/);
  assert.match(css, /#mobileStage #ppViewScheme \.scheme-skill-card\s*\{[^}]*min-height:\s*148px/);
  assert.match(css, /#mobileStage #ppViewScheme \.scheme-skill-name\s*\{[^}]*font-size:\s*28px/);
  assert.match(css, /#mobileStage #ppViewScheme \.scheme-skill-ring\s*\{[^}]*width:\s*64px/);
  assert.match(css, /#mobileStage \.game-viewport > #schemeOfficeSwitch > \.scheme-office-btn\s*\{[^}]*scheme-office\.png/);
  assert.match(css, /#mobileStage \.game-viewport > #ppTransportTabs > #ppTransportTabOut\s*\{[^}]*transport-out\.png/);
  assert.match(css, /#mobileStage \.game-viewport > #ppTransportTabs > #ppTransportTabIn\s*\{[^}]*transport-in\.png/);
  assert.match(css, /#mobileStage \.game-viewport > #ppTransportTabs > \.pp-transport-btn,[\s\S]*?height:\s*80px/);
  assert.doesNotMatch(css, /#mobileStage \.game-viewport > #ppTransportTabs > \.pp-transport-btn,[^{]*\{[^}]*border-radius:\s*50%/);
  assert.doesNotMatch(css, /#mobileStage \.game-viewport > #ppTransportTabs > \.pp-transport-btn\s*\{[^}]*live-ops-btn\.png/);
  assert.match(css, /#mobileStage #ppViewTransport \.transport-amount-have,[\s\S]*?font-size:\s*26px/);
  assert.match(css, /#mobileStage #ppViewTransport \.transport-task-head h2\s*\{[^}]*font-size:\s*32px/);
  assert.match(mobileHall, /id="ppTransportTabOut"[^>]*aria-label="运出"/);
  assert.match(mobileHall, /id="ppTransportTabIn"[^>]*aria-label="运入"/);
  assert.match(schemeJs, /button\.setAttribute\('aria-label', label\)/);
  assert.doesNotMatch(pcCss, /scheme-office\.png/);
  assert.doesNotMatch(pcCss, /transport-out\.png/);
  assert.doesNotMatch(pcHall, /scheme-office\.png/);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/scheme-office.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/transport-out.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/transport-in.png', import.meta.url)), true);
});

test('手机招募人才铺满屏幕，官员可拖放任职，势力面板去掉青色', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const panelJs = fs.readFileSync(new URL('./modules/playerPanel.js', import.meta.url), 'utf8');
  const btn = new URL('../m/assets/ui/match/vassal-btn-bg.png', import.meta.url);
  const tab = new URL('../m/assets/ui/match/vassal-tab-on-bg.png', import.meta.url);
  assert.equal(fs.existsSync(btn), true);
  assert.equal(fs.existsSync(tab), true);
  assert.match(css, /#mobileStage:has\(#lobby\.hidden\) \.npc-draw-stage\s*\{[^}]*top:\s*128px/);
  assert.match(css, /#mobileStage:has\(#lobby\.hidden\) \.npc-draw-stage\s*\{[^}]*left:\s*0/);
  assert.match(css, /#mobileStage:has\(#lobby\.hidden\) \.npc-draw-stage\s*\{[^}]*right:\s*0/);
  assert.match(css, /#mobileStage:has\(#lobby\.hidden\) \.npc-draw-stage\s*\{[^}]*bottom:\s*0/);
  assert.match(css, /#mobileStage \.game-viewport:has\(> \.player-panel:not\(\.hidden\)\) > \.npc-draw-stage\s*\{[^}]*right:\s*0/);
  assert.match(css, /#mobileStage:has\(#lobby\.hidden\):has\(#npcDrawStage:not\(\.hidden\)\) #mobileCityBtn\s*\{[^}]*display:\s*none/);
  assert.match(css, /#mobileStage \.npc-draw-close,[\s\S]*?vassal-btn-bg\.png/);
  assert.match(css, /#mobileStage \.draw-front \.npc-card-head span,[\s\S]*?font-size:\s*28px/);
  assert.match(css, /#mobileStage #vassalPanel \.vassal-tabs button,[\s\S]*?vassal-btn-bg\.png/);
  assert.match(css, /#mobileStage #vassalPanel \.vassal-tabs button\.active,[\s\S]*?vassal-tab-on-bg\.png/);
  assert.doesNotMatch(css, /#mobileStage #vassalPanel[\s\S]{0,400}#3fe0c8/);
  assert.match(panelJs, /office-drag-ghost/);
  assert.match(panelJs, /npc-office-set/);
  assert.match(panelJs, /kind: roster \? 'appoint' : 'dismiss'/);
  assert.doesNotMatch(pcCss, /vassal-btn-bg\.png/);
  assert.doesNotMatch(pcCss, /office-drag-ghost/);
});

test('手机军事面板选择目标在已选目标后面，部队卡片和操作分行铺开', () => {
  const mobileHall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const pcHall = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const mobileTarget = mobileHall.slice(mobileHall.indexOf('id="attackPanel"'), mobileHall.indexOf('id="apError"'));
  const pcTarget = pcHall.slice(pcHall.indexOf('id="attackPanel"'), pcHall.indexOf('id="apError"'));
  const mobileCards = mobileTarget.slice(mobileTarget.indexOf('class="ap-target-cards"'));
  const pcCards = pcTarget.slice(pcTarget.indexOf('class="ap-target-cards"'), pcTarget.indexOf('id="apActionBtn"'));

  assert.match(mobileCards, /id="apTargetBox"[\s\S]*<\/div>\s*<button id="apActionBtn"[\s\S]*<\/button>\s*<\/div>/);
  assert.doesNotMatch(pcCards, /id="apActionBtn"/);
  assert.match(pcTarget, /class="ap-target-cards"[\s\S]*<\/div>\s*<button id="apActionBtn"/);

  assert.match(css, /#mobileStage #attackPanel \.ap-target-cards\s*\{[^}]*align-items:\s*stretch/);
  assert.match(css, /#mobileStage #attackPanel #apHoverBox\s*\{[^}]*display:\s*none/);
  assert.match(css, /#mobileStage #attackPanel \.ap-target-cards > #apActionBtn\s*\{[^}]*flex:\s*0 0 200px/);
  assert.match(css, /#mobileStage #attackPanel #apSources \.ap-source-meta\s*\{[^}]*flex-direction:\s*column/);
  assert.match(css, /#mobileStage #attackPanel #apSources \.ap-source-cmds\s*\{[^}]*width:\s*100%/);
  assert.match(css, /#mobileStage #attackPanel \.ap-source-board \.ap-source-card\s*\{[^}]*height:\s*88px/);
  assert.match(css, /#mobileStage #attackPanel #apSources \.ap-source-cmds > \.ap-source-op,\s*#mobileStage #attackPanel \.ap-source-board \.ap-source-stock > \.ap-source-op\s*\{[^}]*height:\s*80px/);
  assert.match(css, /#mobileStage #attackPanel \.ap-source-board \.ap-source-copy\s*\{[^}]*min-height:\s*0/);
  assert.match(css, /#mobileStage #attackPanel \.ap-source-board \.ap-source-name\s*\{[^}]*font-size:\s*28px/);
  assert.match(css, /#mobileStage #attackPanel #apSources \.ap-source-row:not\(\.is-garrison\) \.ap-source-name\s*\{[^}]*width:\s*100%/);
  assert.doesNotMatch(pcCss, /#apSources \.ap-source-meta\s*\{[^}]*flex-direction:\s*column/);
  assert.doesNotMatch(pcCss, /\.ap-source-board \.ap-source-card\s*\{[^}]*height:\s*88px/);
  assert.doesNotMatch(pcCss, /#apHoverBox\s*\{[^}]*display:\s*none/);
  assert.match(pcHall, /id="apHoverBox"/);
});

test('手机军事面板各标签页去掉青色字体，按钮换金边背景图', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const block = css.slice(css.indexOf('/* 军事面板：己方 / 附庸 / 内阁 / 非己方'));
  assert.match(css, /#mobileStage #attackPanel\s*\{[^}]*color:\s*#f3ead4/);
  assert.match(css, /#mobileStage #attackPanel h2,[\s\S]*?color:\s*#f3ead4/);
  assert.match(css, /#mobileStage #attackPanel \.ap-target-kicker,[\s\S]*?color:\s*#cbb892/);
  assert.match(css, /#mobileStage #attackPanel button:not\(\.pp-help-btn\)\s*\{[^}]*vassal-btn-bg\.png/);
  assert.match(css, /#mobileStage #attackPanel button:not\(\.pp-help-btn\)\s*\{[^}]*48 \/ 16px/);
  assert.doesNotMatch(css, /#mobileStage #attackPanel button:not\(\.pp-help-btn\)\s*\{[^}]*48 fill/);
  assert.match(css, /#mobileStage #attackPanel button:not\(\.pp-help-btn\)\s*\{[^}]*rgba\(28, 24, 18, 0\.55\)/);
  assert.match(css, /#mobileStage #attackPanel button:not\(\.pp-help-btn\)\s*\{[^}]*color:\s*#ffe7a8/);
  assert.match(css, /#mobileStage #attackPanel button:not\(\.pp-help-btn\):hover:not\(:disabled\)\s*\{[^}]*vassal-tab-on-bg\.png/);
  assert.match(css, /#mobileStage #attackPanel button:not\(\.pp-help-btn\):hover:not\(:disabled\)\s*\{[^}]*48 \/ 16px/);
  assert.match(css, /#mobileStage #attackPanel \.ap-source-board \.ap-source-card em,[\s\S]*?color:\s*#ffe7a8/);
  assert.match(css, /#mobileStage #attackPanel \.pp-help-btn\s*\{[^}]*color:\s*#e8b45a/);
  assert.match(css, /#mobileStage #attackPanel \.pp-help-tip\s*\{[^}]*border-color:\s*rgba\(232, 180, 90, 0\.42\)/);
  assert.doesNotMatch(block, /#3fe0c8/);
  assert.doesNotMatch(block, /#cfe3e1/);
  assert.doesNotMatch(block, /var\(--accent\)/);
  assert.doesNotMatch(pcCss, /#mobileStage #attackPanel button:not\(\.pp-help-btn\)/);
  assert.match(pcCss, /\.ap-confirm-btn\s*\{[^}]*color:\s*var\(--accent\)/);
});

test('手机钱粮小底板用高分辨率图并按新圆角切片', () => {
  const hallCss = fs.readFileSync(new URL('../m/css/hall.css', import.meta.url), 'utf8');
  const mobileCss = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const money = fs.readFileSync(new URL('../m/assets/ui/res/bg-money-sm.png', import.meta.url));
  const food = fs.readFileSync(new URL('../m/assets/ui/res/bg-food-sm.png', import.meta.url));
  const pcMoney = fs.readFileSync(new URL('../assets/ui/res/bg-money-sm.png', import.meta.url));
  assert.equal(money.readUInt32BE(20) >= 128, true);
  assert.equal(food.readUInt32BE(20) >= 128, true);
  assert.equal(pcMoney.readUInt32BE(20), 72);
  assert.match(hallCss, /--res-money-plate-sm:\s*url\("\/m\/assets\/ui\/res\/bg-money-sm\.png"\)/);
  assert.match(hallCss, /--res-food-plate-sm:\s*url\("\/m\/assets\/ui\/res\/bg-food-sm\.png"\)/);
  assert.match(hallCss, /border-image:\s*var\(--res-money-plate-sm\)\s*36 fill/);
  assert.match(hallCss, /border-image:\s*var\(--res-food-plate-sm\)\s*36 fill/);
  assert.doesNotMatch(hallCss, /border-image:\s*var\(--res-money-plate-sm\)\s*24 fill/);
  assert.doesNotMatch(hallCss, /border-image:\s*var\(--res-food-plate-sm\)\s*24 fill/);
  assert.match(mobileCss, /#mobileStage #vassalPanel \.pp-city-card-stock > span:has\(\.res-kind-icon\.money\)\s*\{[^}]*border-image:\s*var\(--res-money-plate-sm\)\s*36 fill \/ 6px/);
  assert.match(mobileCss, /#mobileStage #vassalPanel \.pp-city-card-stock > span:has\(\.res-kind-icon\.food\)\s*\{[^}]*border-image:\s*var\(--res-food-plate-sm\)\s*36 fill \/ 6px/);
  assert.match(pcCss, /border-image:\s*var\(--res-money-plate-sm\)\s*24 fill/);
  assert.match(pcCss, /--res-money-plate-sm:\s*url\("\/assets\/ui\/res\/bg-money-sm\.png"\)/);
});

test('手机势力自己页城池卡片一行两列', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage #vassalPanel \.pp-city-cards\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(css, /#mobileStage #vassalPanel button\.pp-city-card:not\(\.pp-help-btn\):not\(\.ap-tab\)\s*\{[^}]*min-width:\s*0/);
  assert.match(css, /#mobileStage #vassalPanel \.pp-city-card-name\s*\{[^}]*font-size:\s*26px/);
  assert.match(css, /button:not\(\.pp-help-btn\):not\(\.ap-tab\):not\(\.pm-player-btn\):not\(\.pm-player-info\):not\(\.pp-city-card\)/);
  assert.doesNotMatch(css, /#mobileStage #vassalPanel \.pp-city-cards\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(pcCss, /\.pp-city-cards\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
});

test('手机势力外交玩家格子按横屏放大，去掉按钮金框', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage #vassalPanel \.pm-player-item\s*\{[^}]*min-height:\s*112px/);
  assert.match(css, /#mobileStage #vassalPanel \.pm-player-main strong\s*\{[^}]*font-size:\s*28px/);
  assert.match(css, /#mobileStage #vassalPanel \.pm-player-avatar\s*\{[^}]*width:\s*72px/);
  assert.match(css, /#mobileStage #vassalPanel button\.pm-player-btn:not\(\.pp-help-btn\):not\(\.ap-tab\)\s*\{[^}]*justify-content:\s*flex-start/);
  assert.match(css, /#mobileStage #vassalPanel button\.pm-player-info:not\(\.pp-help-btn\):not\(\.ap-tab\)\s*\{[^}]*width:\s*64px/);
  assert.match(css, /button:not\(\.pp-help-btn\):not\(\.ap-tab\):not\(\.pm-player-btn\):not\(\.pm-player-info\)/);
  assert.doesNotMatch(pcCss, /\.pm-player-main strong\s*\{[^}]*font-size:\s*28px/);
  assert.doesNotMatch(pcCss, /\.pm-player-avatar\s*\{[^}]*width:\s*72px/);
});

test('手机建筑卡片描边、计谋操作和侧栏圆钮按横屏换底并放大', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const mobileHall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const pcHall = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage #ppViewBuild \.build-card\s*\{[\s\S]*?border:\s*2px solid rgba\(232, 180, 90, 0\.92\)/);
  assert.match(css, /#mobileStage #ppViewBuild \.build-card\s*\{[\s\S]*?rgba\(12, 10, 8, 0\.32\)/);
  assert.match(css, /#mobileStage #ppViewScheme \.scheme-ops-hint,[\s\S]*?font-size:\s*26px/);
  assert.match(css, /#mobileStage #ppViewScheme \.scheme-ops-building\s*\{[^}]*height:\s*72px/);
  assert.match(css, /#mobileStage #ppViewScheme \.scheme-ops-building\s*\{[^}]*font-size:\s*26px/);
  assert.match(css, /#mobileStage #ppViewScheme \.scheme-ops-actions button\s*\{[^}]*height:\s*72px/);
  assert.match(css, /#mobileStage \.game-viewport > #attackTabs > \.ap-tab,[\s\S]*?height:\s*80px/);
  assert.doesNotMatch(css, /#mobileStage \.game-viewport > #attackTabs > \.ap-tab,[^{]*\{[^}]*border-radius:\s*50%/);
  assert.match(css, /#mobileStage \.game-viewport > #attackTabs > #apTabOwn\s*\{[^}]*attack-tab-own\.png/);
  assert.match(css, /#mobileStage \.game-viewport > #attackTabs > #apTabOther\s*\{[^}]*attack-tab-other\.png/);
  assert.match(css, /#mobileStage \.game-viewport > #vassalTabs > #vassalTabSelfBtn\s*\{[^}]*vassal-tab-self\.png/);
  assert.match(css, /#mobileStage \.game-viewport > #noticeTabs > \[data-notice-tab="battle"\]\s*\{[^}]*notice-tab-war\.png/);
  assert.match(css, /#mobileStage \.game-viewport > #taskTabs > \[data-task-tab="transport"\]\s*\{[^}]*task-tab-transport\.png/);
  assert.match(css, /#mobileStage \.game-viewport > #taskTabs > \[data-task-tab="recruit"\]\s*\{[^}]*task-tab-recruit\.png/);
  assert.match(css, /#mobileStage \.game-viewport > #taskTabs > \[data-task-tab="build"\]\s*\{[^}]*task-tab-build\.png/);
  assert.match(css, /#mobileStage \.game-viewport > #taskTabs > \[data-task-tab="capital"\]\s*\{[^}]*task-tab-capital\.png/);
  assert.doesNotMatch(css, /#mobileStage \.game-viewport > #attackTabs > \.ap-tab,[\s\S]{0,400}live-ops-btn\.png/);
  assert.match(css, /#mobileStage #vassalPanel \.mine-roster-tabs \.ap-tab,[\s\S]*?mine-roster-tab-bg\.png/);
  assert.match(css, /#mobileStage #vassalPanel \.mine-roster-tabs \.ap-tab\.is-active,[\s\S]*?mine-roster-tab-on-bg\.png/);
  assert.doesNotMatch(css, /#mobileStage #vassalPanel \.mine-roster-tabs[\s\S]{0,900}#3fe0c8/);
  assert.match(css, /#mobileStage \.game-viewport > #vassalTabs,[\s\S]*?background:\s*transparent/);
  assert.match(css, /#mobileStage #vassalPanel \.pp-city-card-stock b,[\s\S]*?font-size:\s*22px/);
  const stateJs = fs.readFileSync(new URL('./modules/state.js', import.meta.url), 'utf8');
  const vassalJs = fs.readFileSync(new URL('./modules/vassal.js', import.meta.url), 'utf8');
  assert.match(stateJs, /vassalDock:\s*document\.getElementById\('vassalDock'\)/);
  assert.match(vassalJs, /vassalDock\.classList\.toggle\('hidden', !memberView \|\| vassalTab !== 'cabinet'\)/);
  assert.match(mobileHall, /id="apTabOwn"[^>]*aria-label="己方"/);
  assert.match(mobileHall, /id="vassalTabSelfBtn"[^>]*aria-label="自己"/);
  assert.match(mobileHall, /id="mineTabLord"[^>]*>主公</);
  assert.match(mobileHall, /id="mineTabCity"[^>]*>城池</);
  assert.match(mobileHall, /id="mineFamilyCount"/);
  assert.match(mobileHall, /id="mineCaptiveCount"/);
  assert.doesNotMatch(mobileHall, /mine-tab-lord\.png/);
  assert.doesNotMatch(pcCss, /attack-tab-own\.png/);
  assert.doesNotMatch(pcCss, /mine-tab-lord\.png/);
  assert.doesNotMatch(pcHall, /mine-tab-lord\.png/);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/attack-tab-own.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/side-tab-vassal.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/side-tab-cabinet.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/notice-tab-alert.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/task-tab-transport.png', import.meta.url)), true);
});

test('手机势力自己页主公城池人才俘虏用金框背景图，数量跟在标题后', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const mobileHall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const pcHall = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  assert.match(mobileHall, /id="mineTabFamily"[^>]*>人才<span id="mineFamilyCount"/);
  assert.match(mobileHall, /id="mineTabCaptive"[^>]*>俘虏<span id="mineCaptiveCount"/);
  assert.doesNotMatch(mobileHall, /mine-tab-(lord|city|family|captive)\.png/);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/mine-roster-tab-bg.png', import.meta.url)), true);
  assert.equal(fs.existsSync(new URL('../m/assets/ui/match/mine-roster-tab-on-bg.png', import.meta.url)), true);
  assert.match(css, /#mobileStage #vassalPanel \.mine-roster-tabs \.ap-tab,[\s\S]*?border:\s*0/);
  assert.match(css, /#mobileStage #vassalPanel \.mine-roster-tabs \.ap-tab,[\s\S]*?mine-roster-tab-bg\.png/);
  assert.match(css, /#mobileStage #vassalPanel \.mine-roster-tabs \.ap-tab,[\s\S]*?font-size:\s*26px/);
  assert.match(css, /#mobileStage #vassalPanel \.mine-roster-tabs \.ap-tab,[\s\S]*?color:\s*#d7c4a0/);
  assert.match(css, /#mobileStage #vassalPanel \.mine-roster-tabs \.ap-tab\.is-active,[\s\S]*?color:\s*#ffe7a8/);
  assert.match(css, /#mobileStage #vassalPanel \.mine-roster-tabs \.ap-tab\.is-active,[\s\S]*?mine-roster-tab-on-bg\.png/);
  assert.match(css, /#mobileStage #vassalPanel \.mine-roster-tabs \.pp-city-count\s*\{[^}]*position:\s*static/);
  assert.match(css, /#mobileStage #vassalPanel \.mine-roster-tabs \.pp-city-count\s*\{[^}]*font-size:\s*22px/);
  assert.doesNotMatch(css, /#mobileStage #vassalPanel \.mine-roster-tabs[\s\S]{0,900}#3fe0c8/);
  assert.doesNotMatch(css, /#mobileStage #vassalPanel \.mine-roster-tabs \.ap-tab,[\s\S]*?border-radius:\s*8px 8px 0 0/);
  assert.doesNotMatch(css, /#mobileStage #vassalPanel \.mine-roster-tabs \.ap-tab img/);
  assert.doesNotMatch(pcCss, /mine-roster-tab-bg\.png/);
  assert.doesNotMatch(pcHall, /mineTabLord/);
});

test('手机城破提示和留守兵数去掉青色，结算改成铺满舞台的界面', () => {
  const mobileCss = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const mobileHall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const pcHall = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const vassalJs = fs.readFileSync(new URL('./modules/vassal.js', import.meta.url), 'utf8');
  assert.match(vassalJs, /getElementById\('mobileSafe'\)/);
  assert.match(mobileCss, /#mobileStage #vassalMask \.modal-card\s*\{[^}]*dialog-bg\.png/);
  assert.match(mobileCss, /#mobileStage #vassalMask \.modal-card h2,[\s\S]*?color:\s*#f3ead4/);
  assert.match(mobileCss, /#mobileStage #vassalMask \.pp-help-btn\s*\{[^}]*color:\s*#e8b45a/);
  assert.match(mobileCss, /#mobileStage #vassalMask \.modal-actions button\s*\{[^}]*dialog-btn\.png/);
  assert.match(mobileCss, /#mobileStage #vassalMask \.modal-actions button\.primary\s*\{[^}]*dialog-btn-ok\.png/);
  assert.doesNotMatch(mobileCss, /#mobileStage #vassalMask[\s\S]{0,1800}#3fe0c8/);
  assert.match(mobileHall, /<\/main>[\s\S]*id="roundResult"/);
  assert.doesNotMatch(mobileHall, /对局结算：只盖住游戏区/);
  assert.match(mobileCss, /#mobileStage #roundResult\.round-result\s*\{[^}]*inset:\s*0/);
  assert.match(mobileCss, /#mobileStage #roundResult\.round-result\s*\{[^}]*#07111f/);
  assert.match(mobileCss, /#mobileStage #roundResult \.round-result-card\s*\{[^}]*background:\s*transparent/);
  assert.match(mobileCss, /#mobileStage #roundResult \.round-result-player\.is-cabinet em\s*\{[^}]*color:\s*#f5d785/);
  assert.match(mobileCss, /#mobileStage #roundResult \.round-result-actions button\s*\{[^}]*dialog-btn-ok\.png/);
  assert.match(pcCss, /\.modal-card h2\s*\{[^}]*color:\s*var\(--accent\)/);
  assert.doesNotMatch(pcCss, /#vassalMask \.modal-card/);
  assert.doesNotMatch(pcCss, /dialog-bg\.png/);
});

test('电脑结算界面铺满窗口，背景与商城一致', () => {
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const pcHall = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  assert.match(pcHall, /<\/main>[\s\S]*id="roundResult"/);
  assert.doesNotMatch(pcHall, /对局结算：只盖住游戏区/);
  assert.match(pcCss, /\.round-result\s*\{[^}]*position:\s*fixed/);
  assert.match(pcCss, /\.round-result\s*\{[^}]*inset:\s*0/);
  assert.match(pcCss, /\.round-result\s*\{[^}]*#07111f/);
  assert.match(pcCss, /\.round-result-card\s*\{[^}]*background:\s*transparent/);
  assert.match(pcCss, /\.round-result-card\s*\{[^}]*border:\s*0/);
  assert.match(pcCss, /\.round-result-player\.is-cabinet em\s*\{[^}]*color:\s*#f5d785/);
  assert.match(pcCss, /\.round-result-actions button\s*\{[^}]*background:\s*#f0c26a/);
  assert.doesNotMatch(pcCss, /\.round-result-card\s*\{[^}]*width:\s*min\(760px,\s*100%\)/);
  assert.doesNotMatch(pcCss, /\.round-result-player\.is-cabinet\s*\{[^}]*63,\s*224,\s*200/);
});

test('手机导航栏和侧边标签未选中半透、选中不透明，城池信息标签更矮', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage #liveOps button\.active img\s*\{[^}]*opacity:\s*0/);
  assert.match(css, /#mobileStage #liveOps button\[data-action="attack"\]\.active\s*\{[^}]*live-ops-military-on\.png/);
  assert.match(css, /#mobileStage #liveOps button\[data-action="subordinate"\]\.active\s*\{[^}]*live-ops-faction-on\.png/);
  assert.match(css, /#mobileStage #liveOps button\[data-action="tasks"\]\.active\s*\{[^}]*live-ops-progress-on\.png/);
  assert.match(css, /#mobileStage #liveOps button\[data-action="notice"\]\.active\s*\{[^}]*live-ops-notice-on\.png/);
  assert.match(css, /#mobileStage \.game-viewport > #attackTabs > #apTabOwn\.is-active\s*\{[^}]*attack-tab-own-on\.png/);
  assert.match(css, /#mobileStage \.game-viewport > #vassalTabs > #vassalTabSelfBtn\.active\s*\{[^}]*vassal-tab-self-on\.png/);
  assert.match(css, /#mobileStage \.game-viewport > #noticeTabs > \[data-notice-tab="battle"\]\.active\s*\{[^}]*notice-tab-war-on\.png/);
  assert.match(css, /#mobileStage \.game-viewport > #taskTabs > \[data-task-tab="transport"\]\.active\s*\{[^}]*task-tab-transport-on\.png/);
  assert.match(css, /#mobileStage \.game-viewport > #taskTabs > \[data-task-tab="build"\]\.active\s*\{[^}]*task-tab-build-on\.png/);
  assert.match(css, /#mobileStage \.game-viewport > #taskTabs > \[data-task-tab="recruit"\]\.active\s*\{[^}]*task-tab-recruit-on\.png/);
  assert.match(css, /#mobileStage \.game-viewport > #taskTabs > \[data-task-tab="capital"\]\.active\s*\{[^}]*task-tab-capital-on\.png/);
  assert.match(css, /#mobileStage #ppOpenRecruitBtn\.is-active\s*\{[^}]*manage-recruit-on\.png/);
  assert.match(css, /#mobileStage \.game-viewport > #ppTransportTabs > #ppTransportTabOut\.is-active\s*\{[^}]*transport-out-on\.png/);
  assert.match(css, /#mobileStage \.game-viewport > #schemeOfficeSwitch > \.scheme-office-btn\.is-active\s*\{[^}]*scheme-office-on\.png/);
  assert.match(css, /#mobileStage \.game-viewport > #ppBuildTabs > #ppBuildTabConstruct\.is-active\s*\{[^}]*build-tab-construct-on\.png/);
  assert.match(css, /#mobileStage \.city-info-tag\.is-own\s*\{[^}]*min-height:\s*300px/);
  assert.match(css, /#mobileStage \.city-info-card\s*\{[^}]*padding:\s*16px 16px 8px/);
  assert.doesNotMatch(pcCss, /live-ops-military-on\.png/);
  assert.doesNotMatch(pcCss, /attack-tab-own-on\.png/);
  assert.doesNotMatch(pcCss, /\.city-info-tag\.is-own\s*\{[^}]*min-height:\s*300px/);

  const findFill = (img, minA, maxA) => {
    for (let y = Math.round(img.height * 0.22); y < Math.round(img.height * 0.42); y += 3) {
      for (let x = Math.round(img.width * 0.16); x < Math.round(img.width * 0.30); x += 3) {
        const [r, g, b, a] = pngPixel(img, x, y);
        if (a >= minA && a <= maxA && Math.max(r, g, b) < 80) return [x, y];
      }
    }
    return null;
  };

  const navFiles = [
    'live-ops-military',
    'live-ops-faction',
    'live-ops-progress',
    'live-ops-notice',
  ];
  const sideFiles = [
    'attack-tab-own',
    'attack-tab-other',
    'side-tab-vassal',
    'side-tab-cabinet',
    'vassal-tab-self',
    'vassal-tab-diplo',
    'vassal-tab-badge',
    'notice-tab-war',
    'notice-tab-resource',
    'notice-tab-gov',
    'notice-tab-alert',
    'task-tab-transport',
    'task-tab-build',
    'task-tab-recruit',
    'task-tab-capital',
    'build-tab-construct',
    'build-tab-built',
    'build-tab-queue',
    'manage-recruit',
    'manage-capital',
    'manage-abandon',
    'manage-office',
    'transport-out',
    'transport-in',
    'scheme-office',
  ];
  for (const name of navFiles) {
    const semi = decodePngRgba(fs.readFileSync(new URL(`../m/assets/ui/match/${name}.png`, import.meta.url)));
    const on = decodePngRgba(fs.readFileSync(new URL(`../m/assets/ui/match/${name}-on.png`, import.meta.url)));
    const fill = findFill(semi, 80, 120);
    assert.ok(fill, `${name} missing semi fill`);
    const [x, y] = fill;
    assert.equal(pngPixel(on, x, y)[3], 255, `${name}-on fill alpha at ${x},${y}`);
  }
  for (const name of sideFiles) {
    const semi = decodePngRgba(fs.readFileSync(new URL(`../m/assets/ui/match/${name}.png`, import.meta.url)));
    const on = decodePngRgba(fs.readFileSync(new URL(`../m/assets/ui/match/${name}-on.png`, import.meta.url)));
    const fill = findFill(semi, 168, 184);
    assert.ok(fill, `${name} missing readable semi fill`);
    const [x, y] = fill;
    assert.equal(pngPixel(on, x, y)[3], 255, `${name}-on fill alpha at ${x},${y}`);
  }
});

test('手机侧边标签改成长方形，字加亮，进程通知跟主按钮同一套图', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage \.game-viewport > #ppCityManageTabs > \.pp-transport-btn,[\s\S]*?height:\s*80px/);
  assert.match(css, /#mobileStage \.game-viewport > #attackTabs > \.ap-tab,[\s\S]*?height:\s*80px/);
  assert.match(css, /#mobileStage \.game-viewport > #attackTabs > \.ap-tab,[\s\S]*?border-radius:\s*12px/);
  assert.doesNotMatch(css, /#mobileStage \.game-viewport > #attackTabs > \.ap-tab,[^{]*\{[^}]*border-radius:\s*50%/);
  assert.match(css, /#mobileStage #liveOps button\s*\{[^}]*border-radius:\s*50%/);
  assert.doesNotMatch(pcCss, /task-tab-build\.png/);
  assert.doesNotMatch(pcCss, /task-tab-recruit\.png/);

  const files = [
    'attack-tab-own',
    'attack-tab-other',
    'side-tab-vassal',
    'side-tab-cabinet',
    'vassal-tab-self',
    'vassal-tab-diplo',
    'vassal-tab-badge',
    'notice-tab-war',
    'notice-tab-resource',
    'notice-tab-gov',
    'notice-tab-alert',
    'task-tab-transport',
    'task-tab-build',
    'task-tab-recruit',
    'task-tab-capital',
    'build-tab-construct',
    'build-tab-built',
    'build-tab-queue',
    'manage-recruit',
    'manage-capital',
    'manage-abandon',
    'manage-office',
    'transport-out',
    'transport-in',
    'scheme-office',
  ];
  for (const name of files) {
    const img = decodePngRgba(fs.readFileSync(new URL(`../m/assets/ui/match/${name}.png`, import.meta.url)));
    assert.ok(img.width > img.height, `${name} should be landscape ${img.width}x${img.height}`);
    assert.ok(Math.abs(img.width / img.height - 112 / 80) < 0.08, `${name} ratio ${img.width}x${img.height}`);
    assert.equal(pngPixel(img, 2, 2)[3], 0, `${name} corner should be transparent`);
    let cream = 0;
    let creamR = 0;
    for (let y = Math.round(img.height * 0.68); y < img.height; y += 2) {
      for (let x = Math.round(img.width * 0.18); x < Math.round(img.width * 0.82); x += 2) {
        const [r, g, b, a] = pngPixel(img, x, y);
        if (a > 180 && r > 180 && g > 150 && b > 90) {
          cream += 1;
          creamR += r;
        }
      }
    }
    assert.ok(cream > 40, `${name} cream text pixels ${cream}`);
    assert.ok(creamR / cream >= 220, `${name} cream text red ${(creamR / cream).toFixed(1)}`);

    const fill = pngPixel(img, 80, 400);
    assert.ok(fill[3] >= 168 && fill[3] <= 184, `${name} unselected fill alpha ${fill[3]}`);

    let textMin = img.height;
    let textMax = 0;
    let opaqueCream = 0;
    for (let y = Math.round(img.height * 0.48); y < img.height; y++) {
      for (let x = Math.round(img.width * 0.18); x < Math.round(img.width * 0.82); x++) {
        const [r, g, b, a] = pngPixel(img, x, y);
        if (a >= 240 && r > 190 && g > 160 && b > 100) {
          opaqueCream += 1;
          if (y < textMin) textMin = y;
          if (y > textMax) textMax = y;
        }
      }
    }
    assert.ok(opaqueCream > 80, `${name} opaque cream text ${opaqueCream}`);
    const textOnScreen = (textMax - textMin + 1) / img.height * 80;
    assert.ok(textOnScreen >= 24, `${name} text on screen ${textOnScreen.toFixed(1)}px`);
  }
});

test('手机侧边按钮点击时不出现方形高亮', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  assert.match(css, /#mobileStage \.game-viewport > #ppCityManageTabs > \.pp-transport-btn,[\s\S]*?#mobileStage \.game-viewport > #taskTabs > \.pp-view-tab\s*\{[^}]*-webkit-tap-highlight-color:\s*transparent/);
  assert.match(css, /#mobileStage \.game-viewport > #ppCityManageTabs > \.pp-transport-btn,[\s\S]*?#mobileStage \.game-viewport > #taskTabs > \.pp-view-tab\s*\{[^}]*outline:\s*none/);
  assert.doesNotMatch(pcCss, /#taskTabs > \.pp-view-tab\s*\{[^}]*-webkit-tap-highlight-color:\s*transparent/);
});

test('手机和电脑页面全局去掉点击方形高亮', () => {
  const files = [
    '../m/css/mobile.css',
    '../m/css/login.css',
    '../m/css/hall.css',
    '../css/style.css',
    '../css/login.css',
    '../boot.html',
    '../admin/admin.css',
  ];
  for (const file of files) {
    const text = fs.readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.match(text, /(?:html,\s*body|html)\s*\{[^}]*-webkit-tap-highlight-color:\s*transparent/, file);
  }
});






