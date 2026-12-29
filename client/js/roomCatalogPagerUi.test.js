import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

function read(rel) {
  return fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
}

function headRight(html) {
  const start = html.indexOf('class="lobby-head-right"');
  const end = html.indexOf('id="roomPickerHint"');
  return html.slice(start, end);
}

test('房间列表翻页放在导航栏右侧，底部不再放上一页下一页', () => {
  const pc = read('../hall.html');
  const mobile = read('../m/hall.html');
  for (const html of [pc, mobile]) {
    const right = headRight(html);
    const foot = html.slice(html.indexOf('id="roomCatalogFoot"'), html.indexOf('id="createRoomPage"'));
    assert.match(right, /id="roomCatalogPager"/);
    assert.match(right, /id="roomPrevBtn"/);
    assert.match(right, /id="roomPageLabel"/);
    assert.match(right, /id="roomNextBtn"/);
    assert.doesNotMatch(foot, /id="roomPrevBtn"/);
    assert.doesNotMatch(foot, /id="roomPageLabel"/);
    assert.doesNotMatch(foot, /id="roomNextBtn"/);
    assert.match(foot, /id="createRoomBtn"/);
  }
});

test('房间数量不超过一页时隐藏导航栏翻页和页码', () => {
  const picker = read('./modules/roomPicker.js');
  assert.match(picker, /roomCatalogPager/);
  assert.match(picker, /roomCatalog\.length\s*>\s*ROOM_PAGE_SIZE/);
  assert.match(picker, /pager\.hidden\s*=/);
});

test('房间列表导航栏翻页按钮按端调整大小', () => {
  const pcCss = read('../css/style.css');
  const mobileHall = read('../m/css/hall.css');
  const mobileCss = read('../m/css/mobile.css');
  assert.match(pcCss, /\.lobby-card\.is-room-catalog \.room-catalog-pager \.hall-menu-btn\s*\{[^}]*height:\s*36px/);
  assert.match(mobileHall, /\.lobby-card\.is-room-catalog \.room-catalog-pager \.hall-menu-btn\s*\{[^}]*height:\s*36px/);
  assert.match(mobileCss, /#mobileStage \.lobby-card\.is-room-catalog \.room-catalog-pager \.hall-menu-btn\s*\{[^}]*height:\s*72px/);
  assert.match(mobileCss, /#mobileStage \.lobby-card\.is-room-catalog \.room-catalog-pager \.hall-menu-btn\s*\{[^}]*min-height:\s*72px/);
  assert.match(pcCss, /\.room-catalog-pager\[hidden\]\s*\{\s*display:\s*none/);
  assert.match(mobileHall, /\.room-catalog-pager\[hidden\]\s*\{\s*display:\s*none/);
});
