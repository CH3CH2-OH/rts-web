import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const adminJs = fs.readFileSync(new URL('../admin/admin.js', import.meta.url), 'utf8');
const adminHtml = fs.readFileSync(new URL('../admin/index.html', import.meta.url), 'utf8');
const adminCss = fs.readFileSync(new URL('../admin/admin.css', import.meta.url), 'utf8');

test('机器人页用绿色问号说明页眉、标签、按钮和字段', () => {
  assert.match(adminJs, /const BOT_HELP\s*=/);
  assert.match(adminJs, /function decorateBotPageHelp\(/);
  assert.match(adminJs, /function botHelpMark\(/);
  for (const key of [
    'page', 'save', 'reset',
    'tabRoster', 'tabDaily', 'tabActions', 'tabScheme', 'tabWeights',
    'rosterName', 'rosterBrain', 'rosterScheme', 'rosterAdd', 'rosterRemove',
    'maxActions',
    'planSurviveFoodDays', 'planProbeTroops', 'planProbeUnit', 'planMinMarkets', 'planMinBarracks', 'planFieldKeep',
    'planAllowChip', 'planSwitchHopeless', 'planWatchOtherBattles', 'planAbortMaxRatio', 'planAbortHopelessFight',
    'surviveWeight', 'surviveFoodDays', 'stockpileWeight', 'recruitWeight', 'recruitFoodDaysAfter',
    'expandWeight', 'expandMinTroops', 'expandGarrisonMin', 'expandFoodDaysAfter',
    'schemeName', 'schemeId', 'schemeCreate', 'schemeDelete', 'schemeOutline',
    'nodeTitle', 'nodeType', 'nodeScore', 'nodeThreshold', 'nodeWhen', 'nodeCommand', 'nodeWhile',
    'attackTarget', 'recruitUnit', 'recruitQty', 'vassalKind',
    'nodeAdd', 'nodeDelete', 'condAdd', 'condRemove',
  ]) {
    assert.match(adminJs, new RegExp(`${key}:\\s*'`));
  }
  assert.match(adminHtml, /id="botSaveBtn"/);
  assert.match(adminHtml, /id="botResetBtn"/);
  assert.match(adminCss, /#view-bots \.help-mark/);
});

test('动作对照每一行都有问号说明', () => {
  assert.match(adminJs, /BOT_HELP\.action\[row\.id\]/);
  for (const id of ['survive', 'stockpile', 'recruit', 'expand', 'victory', 'seize', 'alliance', 'scheme', 'transport', 'office']) {
    assert.match(adminJs, new RegExp(`${id}:\\s*'`));
  }
});
