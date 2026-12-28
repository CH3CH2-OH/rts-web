import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('后台玩家详情和内测资格接口带 betaAccess', () => {
  const source = fs.readFileSync(new URL('./features/admin.js', import.meta.url), 'utf8');
  assert.match(source, /betaAccess: user\.betaAccess === true/);
  assert.match(source, /players\\\/\(\\d\+\)\(\?:\\\/\(premium\|generals\|tokens\|restrictions\|tutorial\|delete\|beta\)\)\?/);
  assert.match(source, /action === 'beta'/);
  assert.match(source, /typeof body\.betaAccess !== 'boolean'/);
});

test('保存服务器房间规则时写入自创房间规则', () => {
  const source = fs.readFileSync(new URL('./features/admin.js', import.meta.url), 'utf8');
  assert.match(source, /playerRoomRuleId/);
  assert.match(source, /请选择自创房间使用的游戏规则/);
});

test('保存服务器房间规则时写入默认地图，自创房间地图可空', () => {
  const source = fs.readFileSync(new URL('./features/admin.js', import.meta.url), 'utf8');
  assert.match(source, /playerRoomMapId/);
  assert.match(source, /请选择自创房间使用的官方地图/);
  assert.match(source, /matchMapId/);
  assert.match(source, /rankedMapId/);
});

test('保存服务器房间规则时写入三个模式的默认人数', () => {
  const source = fs.readFileSync(new URL('./features/admin.js', import.meta.url), 'utf8');
  assert.match(source, /playerRoomPlayerCount/);
  assert.match(source, /matchPlayerCount/);
  assert.match(source, /rankedPlayerCount/);
});

test('创建房间选项和开房改走默认规则与工坊规则', () => {
  const source = fs.readFileSync(new URL('./features/rooms.js', import.meta.url), 'utf8');
  assert.match(source, /from '\.\.\/playerRoomRules\.js'/);
  assert.match(source, /playerRoomRuleChoices/);
  assert.match(source, /defaultRuleReady/);
  assert.match(source, /playerRoomRuleId/);
});

test('房间设置由房主改规则', () => {
  const source = fs.readFileSync(new URL('./features/rooms.js', import.meta.url), 'utf8');
  assert.match(source, /resolveSettingsRuleChange/);
});
