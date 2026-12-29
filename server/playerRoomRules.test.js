import test from 'node:test';
import assert from 'node:assert/strict';
import {
  betaAccessOf,
  playerRoomDefaultRule,
  playerRoomRuleChoices,
  resolveSettingsRuleChange,
} from './playerRoomRules.js';

const rules = [
  { id: 'open', name: '普通规则', hiddenFromPlayers: false },
  { id: 'secret', name: '内测规则', hiddenFromPlayers: true },
];

test('内测资格判断保持原样', () => {
  assert.equal(betaAccessOf({ betaAccess: true }), true);
  assert.equal(betaAccessOf({}), false);
});

test('普通玩家只看到默认规则、自己的稿、自己的收藏', () => {
  const choices = playerRoomRuleChoices({
    defaultRule: rules[0],
    uid: 3,
    drafts: [
      { id: 'd1', ownerUid: 3, name: '快攻' },
      { id: 'd2', ownerUid: 9, name: '别人的' },
    ],
    favorites: [
      { id: 'f1', ownerUid: 3, name: '收藏甲' },
      { id: 'f2', ownerUid: 8, name: '别人收藏' },
    ],
    betaAccess: false,
    betaRules: [rules[1]],
  });
  assert.equal(choices.defaultRuleReady, true);
  assert.deepEqual(choices.rules.default, { kind: 'default', id: '', name: '默认规则' });
  assert.deepEqual(choices.rules.mine, [{ kind: 'mine', id: 'd1', name: '快攻' }]);
  assert.deepEqual(choices.rules.favorites, [{ kind: 'favorite', id: 'f1', name: '收藏甲' }]);
});

test('内测玩家在默认规则下追加标记内测可见的规则', () => {
  const choices = playerRoomRuleChoices({
    defaultRule: rules[0],
    uid: 3,
    drafts: [],
    favorites: [],
    betaAccess: true,
    betaRules: [rules[1]],
  });
  assert.deepEqual(choices.rules.default, {
    kind: 'default',
    id: '',
    name: '默认规则',
    extra: [{ kind: 'beta', id: 'secret', name: '内测规则' }],
  });
});

test('没有默认规则时列表不可用', () => {
  assert.equal(playerRoomDefaultRule(rules, ''), null);
  assert.equal(playerRoomRuleChoices({ defaultRule: null, uid: 3, drafts: [], favorites: [] }).defaultRuleReady, false);
});

test('只有房主能改房间规则，内测资格不再起作用', () => {
  assert.deepEqual(
    resolveSettingsRuleChange({ isHost: false, requestedKind: 'mine', requestedId: 'd1', currentKind: 'default', currentId: '' }),
    { change: false },
  );
  assert.deepEqual(
    resolveSettingsRuleChange({ isHost: true, requestedKind: 'mine', requestedId: 'd1', currentKind: 'default', currentId: '' }),
    { change: true },
  );
  assert.deepEqual(
    resolveSettingsRuleChange({ isHost: true, requestedKind: 'default', requestedId: '', currentKind: 'default', currentId: '' }),
    { change: false },
  );
});
