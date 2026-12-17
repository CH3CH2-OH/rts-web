import assert from 'node:assert/strict';
import test from 'node:test';
import {
  boundSkillConflicts,
  defaultLordCatalog,
  defaultLordSkillCatalog,
  lordBackgroundUrl,
  lordFigureUrl,
  lordSkillIconUrl,
  lordHasSkillName,
  lordSkillReadyKey,
  lordSkillsOf,
  acceptIncomingSkillIds,
  migrateEmbeddedLordSkills,
  migrateSkillIdFormat,
  normalizeLordCatalog,
  normalizeLordSkillCatalog,
  fillSkillDescriptions,
  openingContributions,
  rebindLordSkillIds,
  remapLordSkillIds,
  skillCastCostLine,
  skillDisplayText,
} from './lords.js';

test('default lords match the general sheet', () => {
  const list = defaultLordCatalog();
  const skills = defaultLordSkillCatalog();
  const skill = (name) => skills.find((row) => row.name === name);
  assert.equal(list.length, 31);
  assert.equal(skill('积谷屯粮').id, 1000001);
  assert.equal(skill('积谷屯粮').type, '被动');
  assert.equal(skill('取之有道').id, 1100001);
  assert.equal(skill('知己知彼').id, 1000002);
  assert.deepEqual(list[0], {
    id: 1,
    name: '枣祗',
    gender: '男',
    politics: 12,
    commerce: 9,
    military: 9,
    star: 3,
    portrait: 'zao-zhi',
    note: '',
    skillIds: [1000001],
  });
  assert.equal(skills.length, 31);
  assert.equal(skill('知己知彼').cost, null);
  assert.equal(skill('知己知彼').costText, '免费');
  assert.deepEqual(skill('知己知彼').cooldown, { ms: 60000 });
  assert.equal(skill('积谷屯粮').icon, 'zao-zhi');
  assert.equal(skill('图穷匕见').behavior, 'dagger');
  assert.deepEqual(skill('图穷匕见').params, { requireOffice: true, successRate: 50 });
  assert.equal(skill('图穷匕见').effect, undefined);
  const blankRate = normalizeLordSkillCatalog([{
    id: 1000019, name: '图穷匕见', type: '主动', behavior: '图穷匕见', params: { requireOffice: true, successRate: '' },
  }]);
  assert.equal(blankRate.ok, false);
  const customRate = normalizeLordSkillCatalog([{
    id: 1000019, name: '图穷匕见', type: '主动', behavior: '图穷匕见', params: { requireOffice: true, successRate: 80 },
  }]);
  assert.equal(customRate.list[0].params.successRate, 80);
  const badRate = normalizeLordSkillCatalog([{
    id: 1000019, name: '图穷匕见', type: '主动', behavior: '图穷匕见', params: { requireOffice: true, successRate: 101 },
  }]);
  assert.equal(badRate.ok, false);
  const other = normalizeLordSkillCatalog([{
    id: 1000001, name: '积谷屯粮', type: '主动', behavior: '积谷屯粮', params: { food: 200 },
  }]);
  assert.equal(other.ok, true);
  assert.equal(other.list[0].successRate, undefined);
  const forcedType = normalizeLordSkillCatalog([{
    id: 1000001, name: '积谷屯粮', type: '切换', behavior: '积谷屯粮', params: { food: 200 },
  }]);
  assert.equal(forcedType.ok, true);
  assert.equal(forcedType.list[0].type, '被动');
  assert.equal(forcedType.list[0].behavior, 'grain-store');
  const daggerType = normalizeLordSkillCatalog([{
    id: 1000019, name: '图穷匕见', type: '被动', behavior: '图穷匕见', params: { requireOffice: true, successRate: 50 },
  }]);
  assert.equal(daggerType.list[0].type, '主动');
  const liu = list.find((row) => row.name === '刘备');
  assert.equal(liu.id, 24);
  assert.equal(liu.commerce, 10);
  assert.equal(liu.military, 12);
  assert.equal(skill('汉室宗亲').cost.resource, '钱');
  assert.equal(skill('汉室宗亲').cost.amount, 100);
  assert.equal(skill('汉室宗亲').condition, undefined);
  assert.equal(list.find((row) => row.name === '荆轲').note.includes('核对'), true);
  assert.deepEqual(skill('图穷匕见').cost, { resource: '钱', amount: 3000 });
  assert.deepEqual(skill('囤积居奇').cost, { resource: '钱', amount: 1000 });
  const cao = list.find((row) => row.name === '曹操');
  assert.equal(cao.id, 27);
  assert.equal(cao.politics, 16);
  assert.equal(cao.commerce, 11);
  assert.equal(cao.military, 12);
  assert.equal(cao.star, 5);
  const blankSkill = skills.find((row) => row.name === '');
  assert.equal(blankSkill.behavior, '');
  assert.deepEqual(blankSkill.params, {});
  assert.equal(blankSkill.type, '主动');
  assert.equal(blankSkill.icon, '');
  assert.equal(blankSkill.id, 1000023);
  assert.equal(list.find((row) => row.name === '孙权').id, 28);
  assert.equal(list.find((row) => row.name === '项羽').id, 31);
  assert.equal(skill('破釜沉舟').id, 1000026);
  assert.equal(skill('破釜沉舟').params.foodLoss, 1000);
  assert.deepEqual(
    [3, 4, 5].map((star) => list.filter((row) => row.star === star).length),
    [7, 16, 8],
  );
  assert.equal(normalizeLordCatalog(list, skills.map((row) => row.id)).ok, true);
  assert.equal(lordBackgroundUrl('liu-bei'), '/assets/lords/backgrounds/liu-bei.jpg');
  assert.equal(lordFigureUrl('xiang-yu'), '/assets/lords/figures/xiang-yu.png');
  assert.equal(lordBackgroundUrl('missing'), '');
  assert.equal(list.filter((row) => lordFigureUrl(row.portrait)).length, 30);
});

test('normalize keeps every configured value and clears empty optionals', () => {
  const parsed = normalizeLordCatalog([{
    id: '8',
    name: ' 刘备 ',
    gender: '男',
    politics: 15,
    commerce: 8,
    military: 8,
    star: 5,
    note: '备注',
    skillIds: [1000001],
  }], [1000001]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.list[0].id, 8);
  assert.equal(parsed.list[0].name, '刘备');
  assert.equal(parsed.list[0].portrait, '');
  assert.equal(parsed.list[0].note, '备注');
  assert.deepEqual(parsed.list[0].skillIds, [1000001]);
});

test('skill catalog keeps cost and cooldown milliseconds', () => {
  const parsed = normalizeLordSkillCatalog([{
    id: '1000008',
    name: '屯田',
    type: '主动',
    behavior: '屯田',
    params: { food: 100 },
    cooldown_text: '5天（180s）',
    costText: '',
    icon: 'liu-bei',
    cost: { resource: '金币', amount: '20' },
    cooldown: { days: '5', seconds: '' },
  }]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.list[0].id, 1000008);
  assert.equal(parsed.list[0].effect, undefined);
  assert.equal(parsed.list[0].description, '');
  assert.equal(parsed.list[0].cooldown_text, undefined);
  const described = normalizeLordSkillCatalog([{
    ...parsed.list[0],
    description: ' 自己写的描述 ',
  }]);
  assert.equal(described.list[0].description, '自己写的描述');
  const tooLong = normalizeLordSkillCatalog([{
    ...parsed.list[0],
    description: '述'.repeat(401),
  }]);
  assert.equal(tooLong.ok, false);
  assert.match(tooLong.error, /技能描述/);
  assert.equal(parsed.list[0].icon, 'liu-bei');
  const uploadedIcon = normalizeLordSkillCatalog([{ ...parsed.list[0], icon: 's1000008' }]);
  assert.equal(uploadedIcon.ok, true);
  assert.equal(uploadedIcon.list[0].icon, 's1000008');
  assert.equal(lordSkillIconUrl('s1000008'), '/assets/lords/skills/s1000008.jpg');
  assert.equal(lordSkillIconUrl('s0000001'), '');
  const badIcon = normalizeLordSkillCatalog([{ ...parsed.list[0], icon: 'not-a-real-icon' }]);
  assert.equal(badIcon.ok, false);
  assert.deepEqual(parsed.list[0].cost, { resource: '金币', amount: 20 });
  assert.deepEqual(parsed.list[0].cooldown, { ms: 50000 });

  const withMs = normalizeLordSkillCatalog([{
    ...parsed.list[0],
    cooldown: { ms: '1500' },
  }]);
  assert.deepEqual(withMs.list[0].cooldown, { ms: 1500 });

  const secondsOnly = normalizeLordSkillCatalog([{
    ...parsed.list[0],
    id: 1000002,
    cooldown: { seconds: 12 },
  }]);
  assert.deepEqual(secondsOnly.list[0].cooldown, { ms: 12000 });

  const tooBig = normalizeLordSkillCatalog([{
    ...parsed.list[0],
    cooldown: { ms: 999999999 },
  }]);
  assert.equal(tooBig.ok, false);
  assert.match(tooBig.error, /毫秒/);
});

test('each lord keeps its own figure fade width', () => {
  const row = defaultLordCatalog()[0];
  const known = row.skillIds;
  const parsed = normalizeLordCatalog([{ ...row, fadePx: '80' }], known);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.list[0].fadePx, 80);
  const missing = normalizeLordCatalog([{ ...row, fadePx: '' }], known);
  assert.equal(missing.list[0].fadePx, 40);
  const none = normalizeLordCatalog([{ ...row, fadePx: 0 }], known);
  assert.equal(none.list[0].fadePx, 0);
  const bad = normalizeLordCatalog([{ ...row, fadePx: 401 }], known);
  assert.equal(bad.ok, false);
  assert.match(bad.error, /渐隐宽度/);
});

test('normalize rejects an unknown portrait', () => {
  const row = { ...defaultLordCatalog()[0], portrait: 'missing' };
  const parsed = normalizeLordCatalog([row], [1]);
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /立绘不存在/);
});

test('normalize rejects a duplicate id', () => {
  const row = defaultLordCatalog()[0];
  const parsed = normalizeLordCatalog([row, { ...row }], [1000001]);
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /重复/);
});

test('lord skill ids must be known, unique, and at most eight', () => {
  const base = { ...defaultLordCatalog()[0], skillIds: [1000001, 1000001] };
  assert.match(normalizeLordCatalog([base], [1000001]).error, /重复/);
  assert.match(normalizeLordCatalog([{ ...base, skillIds: [1000009] }], [1000001]).error, /不在技能库/);
  assert.match(normalizeLordCatalog([{
    ...base,
    skillIds: [1000001, 1000002, 1000003, 1000004, 1000005, 1000006, 1000007, 1000008, 1000009],
  }], [1000001, 1000002, 1000003, 1000004, 1000005, 1000006, 1000007, 1000008, 1000009]).error, /8/);
  const ok = normalizeLordCatalog([{ ...defaultLordCatalog()[0], skillIds: [] }], []);
  assert.deepEqual(ok.list[0].skillIds, []);
});

test('embedded lord skills move into the catalog under the lord id', () => {
  const moved = migrateEmbeddedLordSkills([{
    id: 27,
    name: '曹操',
    portrait: '',
    skill: { name: '', effect: '', type: '主动', cost: null, costText: '', condition: null, cooldown: null, cooldown_text: '' },
  }]);
  assert.equal(moved.skills[0].id, 27);
  assert.equal(moved.skills[0].name, '');
  assert.equal(moved.skills[0].icon, '');
  assert.deepEqual(moved.lords[0].skillIds, [27]);
  assert.equal(moved.lords[0].skill, undefined);

  const again = rebindLordSkillIds([{ id: 27, name: '曹操', skill: { name: '忽略' }, skillIds: [] }], moved.skills);
  assert.deepEqual(again.lords[0].skillIds, [27]);
  assert.equal(again.changed, true);
  assert.equal(again.lords[0].skill, undefined);

  const skills = defaultLordSkillCatalog();
  const boats = skills.find((row) => row.name === '破釜沉舟');
  const caoSkill = skills.find((row) => row.name === '');
  const bound = lordSkillsOf({ skillIds: [boats.id, caoSkill.id, boats.id] }, skills);
  assert.deepEqual(bound.map((row) => row.id), [boats.id, caoSkill.id]);
  assert.equal(lordHasSkillName(bound, '破釜沉舟'), true);
  assert.equal(lordHasSkillName(bound, '积谷屯粮'), false);
  assert.deepEqual(boundSkillConflicts([{ name: '刘备', skillIds: [24, 25] }], [24]), [{ name: '刘备', ids: [25] }]);
  assert.equal(boundSkillConflicts([{ name: '刘备', skillIds: [24] }], [24]).length, 0);
  assert.notEqual(lordSkillReadyKey('room-1', 3, 24), lordSkillReadyKey('room-1', 3, 25));
  const opening = openingContributions([
    { name: '显示名', behavior: '积谷屯粮', params: { food: 200 } },
    { name: '取之有道', behavior: '取之有道', params: { money: 200 } },
    { name: '第二条屯粮', behavior: '积谷屯粮', params: { food: 999 } },
    { behavior: '据江设防', params: { baseHp: 3, recoverDays: 2, recoverHp: 1 } },
  ]);
  assert.deepEqual(opening.gains, [
    { name: '显示名', amount: 200, token: '粮' },
    { name: '取之有道', amount: 200, token: '钱' },
  ]);
  assert.equal(opening.shield, true);
});

test('legacy skill ids become fixed numbers and deleted numbers stay spent', () => {
  const legacy = [
    { id: 1, name: '积谷屯粮', behavior: 'grain-store', type: '被动' },
    { id: 2, name: '取之有道', behavior: 'take-money', type: '被动' },
    { id: 6, name: '屯田', behavior: 'farm', type: '主动' },
  ];
  const moved = migrateSkillIdFormat(legacy);
  assert.equal(moved.changed, true);
  assert.equal(moved.skills[0].id, 1000001);
  assert.equal(moved.skills[1].id, 1100001);
  assert.equal(moved.skills[2].id, 1000002);
  assert.equal(moved.idMap.get(1), 1000001);
  assert.equal(moved.idMap.get(6), 1000002);
  const lords = remapLordSkillIds([{ id: 1, name: '枣祗', skillIds: [1, 6] }], moved.idMap);
  assert.deepEqual(lords.lords[0].skillIds, [1000001, 1000002]);
  const again = migrateSkillIdFormat(moved.skills);
  assert.equal(again.changed, false);
  assert.equal(again.skills[0].id, 1000001);
  const kept = acceptIncomingSkillIds(moved.skills, [1000001, 1100001, 1000002], moved.seq);
  assert.equal(kept.ok, true);
  assert.equal(kept.seq.active, 2);
  const reused = acceptIncomingSkillIds(
    [...moved.skills.slice(0, 2), { id: 1000002, name: '新技能', behavior: '', type: '主动' }],
    [1000001, 1100001],
    moved.seq,
  );
  assert.equal(reused.ok, false);
  const added = acceptIncomingSkillIds(
    [...moved.skills.slice(0, 2), { id: 1000003, name: '新技能', behavior: '', type: '主动' }],
    [1000001, 1100001],
    moved.seq,
  );
  assert.equal(added.ok, true);
  assert.equal(added.seq.active, 3);
});

test('client skill text is the configured description', () => {
  const skills = defaultLordSkillCatalog();
  const invest = skills.find((row) => row.name === '囤积居奇');
  assert.match(invest.description, /立刻把消耗的钱赠与一名玩家/);
  assert.match(invest.description, /触发条件 指定一名其他玩家/);
  assert.equal(skillDisplayText(invest), invest.description);
  assert.equal(skillDisplayText({ description: '  手写描述  ' }), '手写描述');
  assert.equal(skillCastCostLine(invest), '消耗 钱 1000');
  assert.equal(skillCastCostLine(skills.find((row) => row.name === '且耕且守')), '消耗 兵 3');
  assert.equal(skillCastCostLine(skills.find((row) => row.name === '知己知彼')), '消耗：无');
  assert.equal(skillCastCostLine({ cost: { resource: '钱', amount: 0 } }), '消耗：无');
  assert.equal(skillCastCostLine({ cost: null, costText: '免费' }), '消耗：无');
  const blank = skills.find((row) => row.name === '');
  assert.equal(blank.description, '');
  const emptied = skills.map((row) => ({ ...row, description: '' }));
  const filled = fillSkillDescriptions(emptied);
  assert.equal(filled.changed, true);
  assert.equal(filled.skills.find((row) => row.name === '囤积居奇').description, invest.description);
  const kept = fillSkillDescriptions(filled.skills.map((row) => (
    row.name === '囤积居奇' ? { ...row, description: '自定义' } : row
  )));
  assert.equal(kept.skills.find((row) => row.name === '囤积居奇').description, '自定义');
  assert.equal(kept.changed, false);
  for (const row of skills) assert.ok([...String(row.description)].length <= 400, row.name);
});
