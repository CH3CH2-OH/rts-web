import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('后台游戏规则页能只读查看玩家规则', () => {
  const html = fs.readFileSync(new URL('../admin/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="workshopRulesList"/);
  assert.match(html, /玩家规则/);
  const js = fs.readFileSync(new URL('../admin/admin.js', import.meta.url), 'utf8');
  assert.match(js, /\/workshop-rules/);
  assert.match(js, /workshopRulesList/);
});
