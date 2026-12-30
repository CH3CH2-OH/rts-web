import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const adminJs = fs.readFileSync(new URL('../admin/admin.js', import.meta.url), 'utf8');
const adminHtml = fs.readFileSync(new URL('../admin/index.html', import.meta.url), 'utf8');
const adminCss = fs.readFileSync(new URL('../admin/admin.css', import.meta.url), 'utf8');

test('机器人页用五个标签页分开名单、共用、动作对照、方案模型和决策模型', () => {
  assert.match(adminHtml, /名单、共用、动作对照、方案模型、决策模型分开配置/);
  assert.match(adminJs, /\['roster',\s*'名单'\]/);
  assert.match(adminJs, /\['daily',\s*'共用'\]/);
  assert.match(adminJs, /\['actions',\s*'动作对照'\]/);
  assert.match(adminJs, /\['scheme',\s*'方案模型'\]/);
  assert.match(adminJs, /\['weights',\s*'决策模型'\]/);
});

test('机器人页一次只显示当前标签页内容', () => {
  assert.match(adminJs, /rosterPane\.hidden\s*=\s*botAdmin\.brainTab\s*!==\s*'roster'/);
  assert.match(adminJs, /dailyPane\.hidden\s*=\s*botAdmin\.brainTab\s*!==\s*'daily'/);
  assert.match(adminJs, /actionPane\.hidden\s*=\s*botAdmin\.brainTab\s*!==\s*'actions'/);
  assert.match(adminJs, /schemePane\.hidden\s*=\s*botAdmin\.brainTab\s*!==\s*'scheme'/);
  assert.match(adminJs, /weightsPane\.hidden\s*=\s*botAdmin\.brainTab\s*!==\s*'weights'/);
  assert.doesNotMatch(
    adminJs,
    /root\.append\(\s*renderBotRosterPanel\(\),\s*renderBotDailyPanel\(\),\s*renderBotActionTable\(\)/,
  );
  assert.match(adminCss, /\.bot-roster-panel\[hidden\]/);
  assert.match(adminCss, /\.bot-daily-panel\[hidden\]/);
  assert.match(adminCss, /\.bot-action-panel\[hidden\]/);
});
