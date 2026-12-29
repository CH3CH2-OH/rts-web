import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('共用规则编辑器 markup 含后台页签，工坊稿不含内测可见开关', () => {
  const html = fs.readFileSync(new URL('../rule-editor.html', import.meta.url), 'utf8');
  assert.match(html, /data-rule-tab="economy"/);
  assert.match(html, /data-rule-tab="city"/);
  assert.match(html, /data-rule-tab="building"/);
  assert.match(html, /data-rule-tab="battle"/);
  assert.match(html, /data-rule-entry="scheme-main"/);
  assert.match(html, /data-rule-tab="faction"/);
  assert.match(html, /data-rule-tab="people"/);
  assert.match(html, /id="ruleSetNameInput"/);
  assert.match(html, /maxlength="12"/);
  assert.doesNotMatch(html, /对内测玩家可见/);
  assert.doesNotMatch(html, /ruleHiddenFromPlayers/);
});

test('规则编辑核心可按开关控制内测可见', () => {
  const js = fs.readFileSync(new URL('./ruleEditorCore.js', import.meta.url), 'utf8');
  assert.match(js, /export function createRuleEditor/);
  assert.match(js, /allowHiddenFromPlayers/);
  assert.match(js, /readRulesForm|function read\(/);
  assert.match(js, /renderRuleCityLevels|ruleCityLevels/);
  assert.match(js, /ruleBuildingGrid/);
  assert.match(js, /initSchemeConfigForm|SCHEME_ADMIN_SPEC/);
});
