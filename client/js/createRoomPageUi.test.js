import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

function read(rel) {
  return fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
}

test('创建房间是大厅界面，不再用弹窗', () => {
  const pc = read('../hall.html');
  const mobile = read('../m/hall.html');
  const picker = read('./modules/roomPicker.js');
  for (const html of [pc, mobile]) {
    assert.match(html, /id="createRoomPage"/);
    assert.match(html, /id="createRoomPage"[^>]*class="hall-page"|class="hall-page"[^>]*id="createRoomPage"/);
    assert.doesNotMatch(html, /id="createRoomModal"/);
    const page = html.slice(html.indexOf('id="createRoomPage"'), html.indexOf('id="roomInviteModal"'));
    assert.match(page, /id="createRoomCapacity"/);
    assert.match(page, /id="createRoomRule"/);
    assert.match(page, /id="createRoomMap"/);
    assert.match(page, /id="createRoomMapCanvas"/);
    assert.match(page, /id="createRoomConfirm"/);
    assert.doesNotMatch(page, /id="createRoomCancel"/);
    assert.match(page, /class="create-room-main"/);
    assert.match(page, /class="create-room-side"/);
    assert.ok(page.indexOf('class="create-room-side"') < page.indexOf('class="create-room-main"'));
  }
  assert.match(picker, /createRoomPage/);
  assert.doesNotMatch(picker, /createRoomModal/);
  assert.match(picker, /setHallPageTitle\('创建房间'\)/);
});

test('创建房间界面沿用房间导航和金色面板', () => {
  const pcCss = read('../css/style.css');
  const mobileHall = read('../m/css/hall.css');
  const mobileCss = read('../m/css/mobile.css');
  for (const css of [pcCss, mobileHall]) {
    assert.match(css, /#createRoomPage/);
    assert.match(css, /\.lobby-card:has\(#createRoomPage:not\(\[hidden\]\)\)/);
    const page = css.slice(css.indexOf('#createRoomPage {'), css.indexOf('#createRoomPage {') + 900);
    assert.doesNotMatch(css, /#createRoomPage \.create-room-card\s*\{[^}]*rgba\(196,\s*160,\s*90/);
    assert.match(css, /#createRoomPage \.create-room-card\s*\{[^}]*background:\s*transparent/);
    assert.match(css, /#createRoomPage \.create-room-card\s*\{[^}]*border:\s*0/);
    assert.match(css, /#createRoomPage \.create-room-card\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1\.2fr\)\s*minmax\(280px,\s*0\.9fr\)/);
    assert.match(page, /display:\s*flex/);
  }
  assert.match(mobileCss, /#mobileStage #createRoomPage/);
  assert.match(mobileCss, /#mobileStage #createRoomPage \.create-room-card\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1\.2fr\)\s*minmax\(0,\s*0\.9fr\)/);
  assert.doesNotMatch(mobileCss, /#mobileStage #createRoomModal/);
});

test('创建房间界面按游戏面板美化，地图预览和房间设置分开', () => {
  const pc = read('../hall.html');
  const mobile = read('../m/hall.html');
  const pcCss = read('../css/style.css');
  const mobileHall = read('../m/css/hall.css');
  const mobileCss = read('../m/css/mobile.css');
  const picker = read('./modules/roomPicker.js');
  for (const html of [pc, mobile]) {
    const page = html.slice(html.indexOf('id="createRoomPage"'), html.indexOf('id="roomInviteModal"'));
    assert.match(page, /class="create-room-panel-head"/);
    assert.match(page, /房间设置/);
    assert.match(page, /class="create-room-stepper"/);
    assert.match(page, /id="createRoomCapMinus"/);
    assert.match(page, /id="createRoomCapPlus"/);
  }
  for (const css of [pcCss, mobileHall]) {
    assert.match(css, /#createRoomPage \.create-room-main\s*\{[^}]*background:\s*transparent/);
    assert.match(css, /#createRoomPage \.create-room-main\s*\{[^}]*border:\s*0/);
    assert.match(css, /#createRoomPage \.create-room-field\s*\{[^}]*grid-template-columns:\s*1fr/);
    assert.match(css, /#createRoomPage \.create-room-actions \.primary\s*\{[^}]*width:\s*100%/);
    assert.match(css, /#createRoomPage \.create-room-map-preview\s*\{[^}]*background:\s*transparent/);
    assert.match(css, /#createRoomPage \.create-room-map-preview\s*\{[^}]*border:\s*0/);
  }
  assert.match(mobileCss, /#mobileStage #createRoomPage \.create-room-field\s*\{[^}]*grid-template-columns:\s*1fr/);
  assert.match(picker, /createRoomCapMinus/);
  assert.match(picker, /createRoomCapPlus/);
});

test('创建房间设置标题旁有帮助，描述都收进帮助里', () => {
  const pc = read('../hall.html');
  const mobile = read('../m/hall.html');
  const picker = read('./modules/roomPicker.js');
  for (const html of [pc, mobile]) {
    const page = html.slice(html.indexOf('id="createRoomPage"'), html.indexOf('id="roomInviteModal"'));
    assert.match(page, /房间设置[\s\S]*id="createRoomHelp"/);
    assert.match(page, /id="createRoomHelpTip"/);
    const tip = page.slice(page.indexOf('id="createRoomHelpTip"'), page.indexOf('id="createRoomCapacity"'));
    assert.match(tip, /房主点「开始」/);
    assert.match(tip, /id="createRoomRuleNote"/);
    assert.match(tip, /id="createRoomMapNote"/);
    assert.match(tip, /人数只影响本房间/);
    assert.doesNotMatch(page, /class="create-room-field"[\s\S]*class="create-room-note"/);
  }
  assert.match(picker, /ctx\.clearRect\(0, 0, cssW, cssH\)/);
  assert.match(picker, /canvasPaintDpr/);
  assert.match(picker, /getBoundingClientRect/);
  assert.doesNotMatch(picker, /wash\.addColorStop/);
  assert.doesNotMatch(picker, /setCreateHint\('人数只影响本房间/);
});

test('创建房间界面隐藏聊天区入口，离开后再显示', () => {
  const chat = read('./modules/chat.js');
  const picker = read('./modules/roomPicker.js');
  assert.match(chat, /HALL_CHAT_HIDDEN_PAGES = \[[^\]]*createRoomPage/);
  assert.match(picker, /syncChatZone/);
  assert.match(picker, /page\.hidden = false;[\s\S]*syncChatZone\(\)/);
  assert.match(picker, /function closeCreateRoom\(\) \{[\s\S]*syncChatZone\(\)/);
});
