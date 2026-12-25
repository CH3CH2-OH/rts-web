import test from 'node:test';
import assert from 'node:assert/strict';
import {
  betaAccessOf,
  playerRoomDefaultRule,
  playerRoomRuleOptions,
  resolveCreateRoomRuleId,
  resolveSettingsRuleId,
} from './playerRoomRules.js';

const rules = [
  { id: 'open', name: '公开规则', hiddenFromPlayers: false },
  { id: 'secret', name: '内测规则', hiddenFromPlayers: true },
];

test('内测资格默认关闭，只有明确为 true 才算开启', () => {
  assert.equal(betaAccessOf(null), false);
  assert.equal(betaAccessOf({}), false);
  assert.equal(betaAccessOf({ betaAccess: false }), false);
  assert.equal(betaAccessOf({ betaAccess: true }), true);
});

test('普通玩家看不到规则列表，内测玩家看到全部规则', () => {
  assert.deepEqual(playerRoomRuleOptions(rules, false), []);
  assert.deepEqual(playerRoomRuleOptions(rules, true), [
    { id: 'open', name: '公开规则' },
    { id: 'secret', name: '内测规则' },
  ]);
});

test('没有默认规则时不能开房', () => {
  assert.equal(playerRoomDefaultRule(rules, ''), null);
  assert.deepEqual(
    resolveCreateRoomRuleId({ betaAccess: false, requestedRuleId: 'open', defaultRuleId: '', ruleSets: rules }),
    { error: '请先到管理后台指定自创房间规则' },
  );
});

test('普通玩家提交其他规则时仍用默认规则，默认规则可以是不可见规则', () => {
  assert.deepEqual(
    resolveCreateRoomRuleId({ betaAccess: false, requestedRuleId: 'open', defaultRuleId: 'secret', ruleSets: rules }),
    { ruleId: 'secret' },
  );
});

test('内测玩家可以用不可见规则开房，规则不存在则拒绝', () => {
  assert.deepEqual(
    resolveCreateRoomRuleId({ betaAccess: true, requestedRuleId: 'secret', defaultRuleId: 'open', ruleSets: rules }),
    { ruleId: 'secret' },
  );
  assert.deepEqual(
    resolveCreateRoomRuleId({ betaAccess: true, requestedRuleId: 'missing', defaultRuleId: 'open', ruleSets: rules }),
    { error: '该游戏规则不存在，无法创建房间' },
  );
});

test('只有内测房主能改房间规则', () => {
  assert.deepEqual(
    resolveSettingsRuleId({
      betaAccess: false, isHost: true, requestedRuleId: 'secret', currentRuleId: 'open', ruleSets: rules,
    }),
    { ruleId: 'open', change: false },
  );
  assert.deepEqual(
    resolveSettingsRuleId({
      betaAccess: true, isHost: false, requestedRuleId: 'secret', currentRuleId: 'open', ruleSets: rules,
    }),
    { ruleId: 'open', change: false },
  );
  assert.deepEqual(
    resolveSettingsRuleId({
      betaAccess: true, isHost: true, requestedRuleId: 'secret', currentRuleId: 'open', ruleSets: rules,
    }),
    { ruleId: 'secret', change: true },
  );
});
