import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORKSHOP_RULE_MAX,
  nextPublishVersion,
  normalizeRuleName,
  resolvePlayerRoomRule,
  ruleFavoriteCopy,
  ruleWarehouseList,
  workshopRuleNameError,
  workshopRulePublishError,
  workshopRuleSaveError,
} from './workshopRules.js';

const ruleBody = {
  name: '快攻',
  fixed: { startMoney: 100 },
  cityLevels: [{ level: 1 }],
  buildings: [],
  match: null,
};

test('规则名称去掉空格后须为 1 到 12 字', () => {
  assert.equal(normalizeRuleName('  快攻  '), '快攻');
  assert.equal(workshopRuleNameError('', [], ''), '请填写规则名称');
  assert.equal(workshopRuleNameError('一二三四五六七八九十一二三', [], ''), '规则名称最长 12 字');
  assert.equal(workshopRuleSaveError({ ...ruleBody, name: '快攻' }), '');
});

test('同一作者不能重名，改自己原来的名字可以通过', () => {
  const mine = [{ id: 'rule-a', name: '快攻' }];
  assert.equal(workshopRuleNameError('快攻', mine, ''), '已有同名规则');
  assert.equal(workshopRuleNameError('快攻', mine, 'rule-a'), '');
});

test('每人最多 20 套，发布版本加 1', () => {
  assert.equal(WORKSHOP_RULE_MAX, 20);
  assert.equal(nextPublishVersion(0), 1);
  assert.equal(nextPublishVersion(2), 3);
  assert.equal(workshopRulePublishError(ruleBody), '');
});

test('仓库只列出已上架稿的最新版本', () => {
  const drafts = [
    { id: 'd1', ownerUid: 3, name: '快攻', listed: true, latestVersion: 2 },
    { id: 'd2', ownerUid: 4, name: '防守', listed: false, latestVersion: 1 },
  ];
  const versions = [
    { draftId: 'd1', version: 1, rule: { ...ruleBody, name: '旧' } },
    { draftId: 'd1', version: 2, rule: { ...ruleBody, name: '快攻' } },
    { draftId: 'd2', version: 1, rule: { ...ruleBody, name: '防守' } },
  ];
  const rows = ruleWarehouseList(drafts, versions);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].draftId, 'd1');
  assert.equal(rows[0].version, 2);
  assert.equal(rows[0].rule.name, '快攻');
});

test('规则仓库带上发布描述和作者版本', () => {
  const rows = ruleWarehouseList(
    [{ id: 'd1', ownerUid: 3, name: '快攻', listed: true, latestVersion: 1 }],
    [{ draftId: 'd1', version: 1, versionLabel: '2.0', description: '前期压制', rule: { ...ruleBody, name: '快攻' } }],
  );
  assert.equal(rows[0].description, '前期压制');
  assert.equal(rows[0].versionLabel, '2.0');
});

test('收藏是当时那一版的副本', () => {
  const copy = ruleFavoriteCopy({
    uid: 8,
    draft: { id: 'd1', ownerUid: 3, name: '快攻' },
    version: { draftId: 'd1', version: 2, versionLabel: '2.0', description: '前期压制', rule: ruleBody },
    authorName: '甲',
    now: 10,
  });
  assert.equal(copy.id, 'rfav-8-d1-v2');
  assert.equal(copy.sourceVersion, 2);
  assert.equal(copy.rule.name, '快攻');
  assert.equal(copy.description, '前期压制');
  assert.equal(copy.versionLabel, '2.0');
  copy.rule.name = '改了';
  assert.equal(ruleBody.name, '快攻');
});

test('开房可选默认规则、自己的稿、自己的收藏', () => {
  const defaultRule = { id: 'rule-set-1', name: '官方', ...ruleBody };
  const drafts = [{ id: 'd1', ownerUid: 3, name: '快攻', rule: ruleBody }];
  const favorites = [{ id: 'rfav-3-d9-v1', ownerUid: 3, name: '别人的', rule: { ...ruleBody, name: '别人的' } }];
  assert.deepEqual(
    resolvePlayerRoomRule({ uid: 3, kind: 'default', id: '', defaultRule, drafts, favorites }).ruleLabel,
    '默认规则',
  );
  assert.equal(
    resolvePlayerRoomRule({ uid: 3, kind: 'mine', id: 'd1', defaultRule, drafts, favorites }).rule.name,
    '快攻',
  );
  assert.equal(
    resolvePlayerRoomRule({ uid: 3, kind: 'favorite', id: 'rfav-3-d9-v1', defaultRule, drafts, favorites }).rule.name,
    '别人的',
  );
  assert.equal(
    resolvePlayerRoomRule({ uid: 3, kind: 'mine', id: 'd1', defaultRule, drafts: [{ id: 'd1', ownerUid: 9, rule: ruleBody }], favorites }).error,
    '只能使用自己保存的规则',
  );
  assert.equal(
    resolvePlayerRoomRule({ uid: 3, kind: 'official', id: 'rule-set-2', defaultRule, drafts, favorites }).error,
    '请选择游戏规则',
  );
  const betaRule = { id: 'rule-set-2', name: '内测规则', ...ruleBody, name: '内测规则' };
  assert.equal(
    resolvePlayerRoomRule({ uid: 3, kind: 'beta', id: 'rule-set-2', defaultRule, drafts, favorites, betaAccess: false, betaRules: [betaRule] }).error,
    '规则不可见',
  );
  assert.equal(
    resolvePlayerRoomRule({ uid: 3, kind: 'beta', id: 'rule-set-2', defaultRule, drafts, favorites, betaAccess: true, betaRules: [betaRule] }).rule.name,
    '内测规则',
  );
});
