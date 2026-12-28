import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('房间管理可以指定自创房间规则', () => {
  const html = fs.readFileSync(new URL('../admin/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="playerRoomRuleSelect"/);
  assert.match(html, /自创房间规则/);
  const js = fs.readFileSync(new URL('../admin/admin.js', import.meta.url), 'utf8');
  assert.match(js, /playerRoomRuleSelect/);
  assert.match(js, /playerRoomRuleId/);
});

test('房间管理可以指定自创、匹配、排位默认地图', () => {
  const html = fs.readFileSync(new URL('../admin/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="playerRoomMapSelect"/);
  assert.match(html, /自创房间默认地图/);
  assert.match(html, /id="matchRoomMapSelect"/);
  assert.match(html, /匹配房间默认地图/);
  assert.match(html, /id="rankedRoomMapSelect"/);
  assert.match(html, /排位房间默认地图/);
  const js = fs.readFileSync(new URL('../admin/admin.js', import.meta.url), 'utf8');
  assert.match(js, /playerRoomMapSelect/);
  assert.match(js, /playerRoomMapId/);
  assert.match(js, /matchRoomMapSelect/);
  assert.match(js, /rankedRoomMapSelect/);
});

test('房间管理分成自建匹配排位，并去掉匹配管理和排位地图', () => {
  const html = fs.readFileSync(new URL('../admin/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="roomAdminTabs"/);
  assert.match(html, /data-room-tab="player"/);
  assert.match(html, /data-room-tab="match"/);
  assert.match(html, /data-room-tab="ranked"/);
  assert.match(html, />自建</);
  assert.match(html, /id="playerRoomCountInput"/);
  assert.match(html, /id="matchRoomCountInput"/);
  assert.match(html, /id="rankedRoomCountInput"/);
  assert.doesNotMatch(html, /匹配管理/);
  assert.doesNotMatch(html, /id="view-matchQueue"/);
  assert.doesNotMatch(html, /id="rankedMapSelect"/);
  assert.doesNotMatch(html, /id="matchMapSelect"/);
  const js = fs.readFileSync(new URL('../admin/admin.js', import.meta.url), 'utf8');
  assert.match(js, /roomAdminTabs/);
  assert.match(js, /playerRoomPlayerCount/);
  assert.match(js, /matchPlayerCount/);
  assert.match(js, /rankedPlayerCount/);
  assert.doesNotMatch(js, /matchMapSelect/);
  assert.doesNotMatch(js, /rankedMapSelect/);
});

test('玩家基础属性可以开关内测资格', () => {
  const js = fs.readFileSync(new URL('../admin/admin.js', import.meta.url), 'utf8');
  assert.match(js, /内测资格/);
  assert.match(js, /开启内测资格/);
  assert.match(js, /关闭内测资格/);
  assert.match(js, /\/beta/);
});

test('创建房间和房间设置显示默认规则、我的规则和收藏规则', () => {
  const html = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  assert.match(html, /id="createRoomRuleField"/);
  assert.match(html, /id="roomSettingsRuleField"/);
  assert.doesNotMatch(html, /游戏规则只对开启内测资格的房主显示/);
  const js = fs.readFileSync(new URL('./modules/roomPicker.js', import.meta.url), 'utf8');
  assert.match(js, /ruleKind/);
  assert.match(js, /默认规则/);
  assert.match(js, /rules\.mine|data\.rules/);
  assert.doesNotMatch(js, /ruleField.hidden = !createRoomBetaAccess/);
});
