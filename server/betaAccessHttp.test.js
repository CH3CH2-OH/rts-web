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

test('创建房间选项和开房改走内测资格与默认规则', () => {
  const source = fs.readFileSync(new URL('./features/rooms.js', import.meta.url), 'utf8');
  assert.match(source, /from '\.\.\/playerRoomRules\.js'/);
  assert.match(source, /playerRoomRuleOptions/);
  assert.match(source, /resolveCreateRoomRuleId/);
  assert.match(source, /defaultRuleReady/);
  assert.match(source, /playerRoomRuleId/);
  assert.doesNotMatch(source, /这套规则对玩家不可见，无法创建房间/);
});

test('房间设置只有内测房主能改规则', () => {
  const source = fs.readFileSync(new URL('./features/rooms.js', import.meta.url), 'utf8');
  assert.match(source, /resolveSettingsRuleId/);
  assert.match(source, /betaAccessOf/);
});
