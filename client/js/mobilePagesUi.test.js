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
});

test('手机样式包含对局横屏排版', () => {
  const css = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  assert.match(css, /#gameOps/);
  assert.match(css, /\.game-viewport/);
  assert.match(css, /\.chat-panel/);
  assert.match(css, /\.player-panel/);
  assert.match(css, /\.ops-status/);
  assert.match(css, /--chat-panel-top:\s*132px/);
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
  assert.match(css, /#mobileStage:has\(#lobby:not\(\[hidden\]\)\) #game\s*\{[^}]*visibility:\s*hidden/);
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
  assert.match(css, /#mobileStage \.lobby-card:has\(#generalPage:not\(\[hidden\]\):not\(\.match-lord\)\) #hallPageBack\s*\{[^}]*width:\s*88px/);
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
