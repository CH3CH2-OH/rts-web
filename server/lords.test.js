import assert from 'node:assert/strict';
import test from 'node:test';
import {
  boundSkillConflicts,
  defaultLordCatalog,
  defaultLordSkillCatalog,
  lordBackgroundUrl,
  lordFigureUrl,
  lordHasSkillName,
  lordSkillReadyKey,
  lordSkillsOf,
  migrateEmbeddedLordSkills,
  normalizeLordCatalog,
  normalizeLordSkillCatalog,
  openingContributions,
  rebindLordSkillIds,
} from './lords.js';

test('default lords match the general sheet', () => {
  const list = defaultLordCatalog();
  const skills = defaultLordSkillCatalog();
  const skill = (id) => skills.find((row) => row.id === id);
  assert.equal(list.length, 31);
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
    skillIds: [1],
  });
  assert.equal(skills.length, 31);
  assert.equal(skill(4).cost, null);
  assert.equal(skill(4).costText, '免费');
  assert.deepEqual(skill(4).cooldown, { ms: 60000 });
  assert.equal(skill(1).icon, 'zao-zhi');
  assert.equal(skill(23).name, '图穷匕见');
  assert.equal(skill(23).behavior, '图穷匕见');
  assert.deepEqual(skill(23).params, { requireOffice: true, successRate: 50 });
  assert.equal(skill(23).effect, undefined);
  const blankRate = normalizeLordSkillCatalog([{
    id: 23, name: '图穷匕见', type: '主动', behavior: '图穷匕见', params: { requireOffice: true, successRate: '' },
  }]);
  assert.equal(blankRate.ok, false);
  const customRate = normalizeLordSkillCatalog([{
    id: 23, name: '图穷匕见', type: '主动', behavior: '图穷匕见', params: { requireOffice: true, successRate: 80 },
  }]);
  assert.equal(customRate.list[0].params.successRate, 80);
  const badRate = normalizeLordSkillCatalog([{
    id: 23, name: '图穷匕见', type: '主动', behavior: '图穷匕见', params: { requireOffice: true, successRate: 101 },
  }]);
  assert.equal(badRate.ok, false);
  const other = normalizeLordSkillCatalog([{
    id: 1, name: '积谷屯粮', type: '主动', behavior: '积谷屯粮', params: { food: 200 },
  }]);
  assert.equal(other.ok, true);
  assert.equal(other.list[0].successRate, undefined);
  const liu = list.find((row) => row.name === '刘备');
  assert.equal(liu.id, 24);
  assert.equal(liu.commerce, 10);
  assert.equal(liu.military, 12);
  assert.equal(skill(24).name, '汉室宗亲');
  assert.deepEqual(skill(24).cost, { resource: '钱', amount: 100 });
  assert.equal(skill(24).condition, undefined);
  assert.equal(list.find((row) => row.name === '荆轲').note.includes('核对'), true);
  assert.deepEqual(skill(23).cost, { resource: '钱', amount: 3000 });
  assert.deepEqual(skill(9).cost, { resource: '金币', amount: 1000 });
  const cao = list.find((row) => row.name === '曹操');
  assert.equal(cao.id, 27);
  assert.equal(cao.politics, 16);
  assert.equal(cao.commerce, 11);
  assert.equal(cao.military, 12);
  assert.equal(cao.star, 5);
  assert.equal(skill(27).name, '');
  assert.equal(skill(27).behavior, '');
  assert.deepEqual(skill(27).params, {});
  assert.equal(skill(27).type, '主动');
  assert.equal(skill(27).icon, '');
  assert.equal(list.find((row) => row.name === '孙权').id, 28);
  assert.equal(list.find((row) => row.name === '项羽').id, 31);
  assert.equal(skill(31).params.foodLoss, 1000);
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
    skillIds: [1],
  }], [1]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.list[0].id, 8);
  assert.equal(parsed.list[0].name, '刘备');
  assert.equal(parsed.list[0].portrait, '');
  assert.equal(parsed.list[0].note, '备注');
  assert.deepEqual(parsed.list[0].skillIds, [1]);
});

test('skill catalog keeps cost and cooldown milliseconds', () => {
  const parsed = normalizeLordSkillCatalog([{
    id: '8',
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
  assert.equal(parsed.list[0].id, 8);
  assert.equal(parsed.list[0].effect, undefined);
  assert.equal(parsed.list[0].icon, 'liu-bei');
  assert.deepEqual(parsed.list[0].cost, { resource: '金币', amount: 20 });
  assert.deepEqual(parsed.list[0].cooldown, { ms: 50000 });

  const withMs = normalizeLordSkillCatalog([{
    ...parsed.list[0],
    cooldown: { ms: '1500' },
  }]);
  assert.deepEqual(withMs.list[0].cooldown, { ms: 1500 });

  const secondsOnly = normalizeLordSkillCatalog([{
    ...parsed.list[0],
    id: 2,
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

test('normalize rejects an unknown portrait', () => {
  const row = { ...defaultLordCatalog()[0], portrait: 'missing' };
  const parsed = normalizeLordCatalog([row], [1]);
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /立绘不存在/);
});

test('normalize rejects a duplicate id', () => {
  const row = defaultLordCatalog()[0];
  const parsed = normalizeLordCatalog([row, { ...row }], [1]);
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /重复/);
});

test('lord skill ids must be known, unique, and at most eight', () => {
  const base = { ...defaultLordCatalog()[0], skillIds: [1, 1] };
  assert.match(normalizeLordCatalog([base], [1]).error, /重复/);
  assert.match(normalizeLordCatalog([{ ...base, skillIds: [9] }], [1]).error, /不在技能库/);
  assert.match(normalizeLordCatalog([{ ...base, skillIds: [1, 2, 3, 4, 5, 6, 7, 8, 9] }], [1, 2, 3, 4, 5, 6, 7, 8, 9]).error, /8/);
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
  const bound = lordSkillsOf({ skillIds: [31, 27, 31] }, skills);
  assert.deepEqual(bound.map((row) => row.id), [31, 27]);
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
