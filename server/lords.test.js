import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultLordCatalog, lordBackgroundUrl, lordFigureUrl, normalizeLordCatalog } from './lords.js';

test('default lords match the general sheet', () => {
  const list = defaultLordCatalog();
  assert.equal(list.length, 30);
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
    skill: {
      name: '积谷屯粮',
      effect: '开局时获得20粮',
      cost: null,
      costText: '',
      condition: null,
      cooldown: null,
      cooldown_text: '无',
      type: '开局被动',
    },
  });
  assert.equal(list[3].skill.cost, null);
  assert.equal(list[3].skill.costText, '免费');
  assert.deepEqual(list[3].skill.cooldown, { days: 6, seconds: 360 });
  const liu = list.find((row) => row.name === '刘备');
  assert.equal(liu.id, 24);
  assert.equal(liu.commerce, 10);
  assert.equal(liu.military, 12);
  assert.equal(liu.skill.name, '汉室宗亲');
  assert.deepEqual(liu.skill.cost, { resource: '钱', amount: 10 });
  assert.equal(list.find((row) => row.name === '荆轲').note.includes('核对'), true);
  assert.deepEqual(
    [3, 4, 5].map((star) => list.filter((row) => row.star === star).length),
    [7, 16, 7],
  );
  assert.equal(normalizeLordCatalog(list).ok, true);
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
    skill: {
      name: '王霸之气',
      effect: '花费20金币，获得2点荣誉',
      type: '主动',
      condition: '',
      cooldown_text: '5天（180s）',
      costText: '',
      cost: { resource: '金币', amount: '20' },
      cooldown: { days: '5', seconds: '' },
    },
  }]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.list[0].id, 8);
  assert.equal(parsed.list[0].name, '刘备');
  assert.equal(parsed.list[0].portrait, '');
  assert.equal(parsed.list[0].note, '备注');
  assert.equal(parsed.list[0].skill.condition, null);
  assert.deepEqual(parsed.list[0].skill.cost, { resource: '金币', amount: 20 });
  assert.deepEqual(parsed.list[0].skill.cooldown, { days: 5, seconds: null });
});

test('normalize rejects an unknown portrait', () => {
  const row = { ...defaultLordCatalog()[0], portrait: 'missing' };
  const parsed = normalizeLordCatalog([row]);
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /立绘不存在/);
});

test('normalize rejects a duplicate id', () => {
  const row = defaultLordCatalog()[0];
  const parsed = normalizeLordCatalog([row, { ...row }]);
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /重复/);
});
