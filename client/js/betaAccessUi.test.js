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
