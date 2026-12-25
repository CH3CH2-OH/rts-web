import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('创建房间选项返回三组玩家规则', () => {
  const source = fs.readFileSync(new URL('./features/rooms.js', import.meta.url), 'utf8');
  assert.match(source, /playerRoomRuleChoices/);
  assert.match(source, /workshopRuleDrafts/);
  assert.match(source, /workshopRuleFavorites/);
  assert.match(source, /ruleKind/);
  assert.match(source, /resolvePlayerRoomRule/);
  assert.match(source, /roomCreationConfigFromRule/);
  assert.doesNotMatch(source, /playerRoomRuleOptions\(ruleSets, betaAccess\)/);
});

test('房间设置按房主改规则，不再看内测资格', () => {
  const source = fs.readFileSync(new URL('./features/rooms.js', import.meta.url), 'utf8');
  assert.match(source, /resolveSettingsRuleChange/);
  assert.doesNotMatch(source, /betaAccess: betaAccessOf\(hostUser/);
});
