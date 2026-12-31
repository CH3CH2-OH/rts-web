import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const adminJs = fs.readFileSync(new URL('../admin/admin.js', import.meta.url), 'utf8');
const adminHtml = fs.readFileSync(new URL('../admin/index.html', import.meta.url), 'utf8');
const adminCss = fs.readFileSync(new URL('../admin/admin.css', import.meta.url), 'utf8');

test('机器人页用三个标签页分开名单、共用和动作对照', () => {
  assert.match(adminHtml, /名单、共用、动作对照分开配置/);
  assert.match(adminJs, /\['roster',\s*'名单'\]/);
  assert.match(adminJs, /\['daily',\s*'共用'\]/);
  assert.match(adminJs, /\['actions',\s*'动作对照'\]/);
  assert.doesNotMatch(adminJs, /\['scheme',\s*'方案模型'\]/);
  assert.doesNotMatch(adminJs, /\['weights',\s*'决策模型'\]/);
});

test('机器人页一次只显示当前标签页内容', () => {
  assert.match(adminJs, /rosterPane\.hidden\s*=\s*botAdmin\.brainTab\s*!==\s*'roster'/);
  assert.match(adminJs, /dailyPane\.hidden\s*=\s*botAdmin\.brainTab\s*!==\s*'daily'/);
  assert.match(adminJs, /actionPane\.hidden\s*=\s*botAdmin\.brainTab\s*!==\s*'actions'/);
  assert.doesNotMatch(adminJs, /schemePane\.hidden\s*=\s*botAdmin\.brainTab\s*!==\s*'scheme'/);
  assert.doesNotMatch(adminJs, /weightsPane\.hidden\s*=\s*botAdmin\.brainTab\s*!==\s*'weights'/);
  assert.doesNotMatch(
    adminJs,
    /root\.append\(\s*renderBotRosterPanel\(\),\s*renderBotDailyPanel\(\),\s*renderBotActionTable\(\)/,
  );
  assert.match(adminCss, /\.bot-roster-panel\[hidden\]/);
  assert.match(adminCss, /\.bot-daily-panel\[hidden\]/);
  assert.match(adminCss, /\.bot-action-panel\[hidden\]/);
});

test('共用页带主城破城阈值和因素权重', () => {
  assert.match(adminJs, /主城破城/);
  assert.match(adminJs, /BOT_BREAK_FIELDS/);
  assert.match(adminJs, /threshold/);
  assert.match(adminJs, /moneyLine/);
  assert.match(adminJs, /cityCap/);
  assert.match(adminHtml, /名单、共用、动作对照分开配置/);
});

test('清理日志按钮显示当前已有日志大小', () => {
  assert.match(adminHtml, /id="botLogClearBtn"/);
  assert.match(adminJs, /logBytes/);
  assert.match(adminJs, /renderBotLogClear/);
  assert.match(adminJs, /清理日志/);
});

test('共用页带可结盟、可分工和寻求结盟概率，且不再写后期', () => {
  assert.match(adminJs, /可结盟/);
  assert.match(adminJs, /可分工/);
  assert.match(adminJs, /未结盟时寻求结盟概率/);
  assert.match(adminJs, /seekRate/);
  assert.match(adminJs, /决策模型/);
  assert.doesNotMatch(adminJs, /后期协作/);
  assert.doesNotMatch(adminJs, /后期开关/);
  assert.match(adminHtml, /可结盟/);
  assert.match(adminHtml, /可分工/);
  assert.match(adminHtml, /未结盟时寻求结盟概率/);
  assert.doesNotMatch(adminHtml, /后期协作/);
});
