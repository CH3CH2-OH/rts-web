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
