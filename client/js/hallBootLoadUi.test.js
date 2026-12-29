import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

function read(rel) {
  return fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
}

test('手机大厅检查登录时显示中心 loading 和底部进度条，并藏起聊天入口', () => {
  const html = read('../m/hall.html');
  const css = read('../m/css/mobile.css');
  const pcHtml = read('../hall.html');
  assert.match(html, /id="hallBootLoad"/);
  assert.match(html, /id="hallBootLoadText"[^>]*>正在检查登录状态…/);
  assert.match(html, /class="hall-boot-spinner"/);
  assert.match(html, /id="hallBootLoadFill"/);
  assert.match(html, /id="hallBootLoadPct"/);
  assert.match(css, /#mobileStage \.hall-boot-load\s*\{[^}]*position:\s*absolute/);
  assert.match(css, /#mobileStage \.hall-boot-spinner/);
  assert.match(css, /#mobileStage \.hall-boot-progress/);
  assert.match(css, /#mobileStage:has\(#hallBootLoad:not\(\[hidden\]\)\) #chatPanel/);
  assert.doesNotMatch(pcHtml, /id="hallBootLoad"/);
});

test('手机大厅启动时预加载大厅背景和入口按钮图，检查完再进大厅', () => {
  const loadJs = read('./modules/hallBootLoad.js');
  const picker = read('./modules/roomPicker.js');
  const chat = read('./modules/chat.js');
  assert.match(loadJs, /hall-home-bg\.jpg/);
  assert.match(loadJs, /hall-tile-shop\.png/);
  assert.match(loadJs, /hall-tile-campaign\.png/);
  assert.match(loadJs, /hall-tool-a\.png/);
  assert.match(loadJs, /export function startHallBootLoad/);
  assert.match(loadJs, /export function finishHallBootLoad/);
  assert.match(picker, /startHallBootLoad/);
  assert.match(picker, /finishHallBootLoad/);
  assert.match(picker, /await startHallBootLoad\(\)/);
  assert.match(chat, /hallBootLoad/);
});
