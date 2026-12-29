import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

function read(rel) {
  return fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
}

test('回到大厅时收起个人信息里的设置页', () => {
  const generals = read('./modules/generals.js');
  const home = generals.slice(generals.indexOf('export function showHallHome'), generals.indexOf('export function setProfileTab'));
  assert.match(home, /setProfileTab\('info'\)/);
});

test('手机个人信息左侧资料和设置按横屏放大', () => {
  const css = read('../m/css/mobile.css');
  assert.match(css, /#mobileStage \.profile-page-nav\s*\{[^}]*width:\s*300px/);
  assert.match(css, /#mobileStage \.profile-page-tab img,\s*#mobileStage \.profile-page-tab-icon\s*\{[^}]*width:\s*168px/);
  assert.match(css, /#mobileStage \.profile-page-tab span\s*\{[^}]*font-size:\s*48px/);
});

test('设置页样式只在个人信息界面打开时生效', () => {
  const css = read('../m/css/mobile.css');
  assert.match(css, /#mobileStage:has\(#profilePage:not\(\[hidden\]\) #settingsPage:not\(\[hidden\]\)\)/);
  assert.doesNotMatch(css, /#mobileStage:has\(#settingsPage:not\(\[hidden\]\)\)/);
  assert.doesNotMatch(css, /#mobileStage \.lobby-card:has\(#settingsPage:not\(\[hidden\]\)\)/);
});
