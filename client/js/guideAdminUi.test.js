import test from 'node:test';
import assert from 'node:assert/strict';
import {
  guideAdminCatLabel,
  guideAdminEntryLabel,
  moveGuideAdminItem,
  nextGuideCatIndexAfterRemove,
  reorderGuideAdminList,
  searchGuideAdmin,
} from './guideAdminUi.js';

test('空分类名和空条目标题用固定文案', () => {
  assert.equal(guideAdminCatLabel(''), '未命名分类');
  assert.equal(guideAdminCatLabel('  大厅  '), '大厅');
  assert.equal(guideAdminEntryLabel(''), '未命名条目');
  assert.equal(guideAdminEntryLabel('占领城池'), '占领城池');
});

test('上移下移只在合法范围内交换相邻项', () => {
  const list = ['a', 'b', 'c'];
  assert.equal(moveGuideAdminItem(list, 0, -1), false);
  assert.deepEqual(list, ['a', 'b', 'c']);
  assert.equal(moveGuideAdminItem(list, 2, 1), false);
  assert.equal(moveGuideAdminItem(list, 1, -1), true);
  assert.deepEqual(list, ['b', 'a', 'c']);
  assert.equal(moveGuideAdminItem(list, 1, 1), true);
  assert.deepEqual(list, ['b', 'c', 'a']);
});

test('拖拽可以把分类或条目放到新位置', () => {
  const list = ['a', 'b', 'c', 'd'];
  assert.equal(reorderGuideAdminList(list, 0, 2), true);
  assert.deepEqual(list, ['b', 'c', 'a', 'd']);
  assert.equal(reorderGuideAdminList(list, 3, 0), true);
  assert.deepEqual(list, ['d', 'b', 'c', 'a']);
  assert.equal(reorderGuideAdminList(list, 1, 1), false);
  assert.equal(reorderGuideAdminList(list, -1, 0), false);
  assert.equal(reorderGuideAdminList(list, 0, 9), false);
});

test('删除分类后优先切到后一个，没有后一个则切到前一个', () => {
  assert.equal(nextGuideCatIndexAfterRemove(1, 0), -1);
  assert.equal(nextGuideCatIndexAfterRemove(3, 0), 0);
  assert.equal(nextGuideCatIndexAfterRemove(3, 1), 1);
  assert.equal(nextGuideCatIndexAfterRemove(3, 2), 1);
});

test('搜索能命中分类名、条目标题、条目正文、黄字名称和黄字解释', () => {
  const catalog = [
    {
      id: 'hall',
      title: '大厅',
      entries: [
        { id: 'home', title: '游戏大厅', body: '登录后进入游戏大厅。' },
        { id: 'bag', title: '背包', body: '买到的物品会进入背包。' },
      ],
    },
    {
      id: 'city',
      title: '城池',
      entries: [
        { id: 'take', title: '占领城池', body: '打下后归自己。' },
      ],
    },
  ];
  const terms = {
    城池: '地图上可以占领的据点。',
    背包: '存放已获得道具的地方。',
  };
  assert.deepEqual(searchGuideAdmin(catalog, terms, ''), { categories: [], entries: [], terms: [] });
  assert.deepEqual(searchGuideAdmin(catalog, terms, '大厅').categories.map((row) => row.id), ['hall']);
  assert.deepEqual(searchGuideAdmin(catalog, terms, '占领').entries.map((row) => row.id), ['take']);
  assert.deepEqual(searchGuideAdmin(catalog, terms, '打下').entries.map((row) => row.id), ['take']);
  assert.deepEqual(searchGuideAdmin(catalog, terms, '据点').terms.map((row) => row.name), ['城池']);
  assert.deepEqual(searchGuideAdmin(catalog, terms, 'CITY').categories.map((row) => row.id), []);
  assert.equal(searchGuideAdmin(catalog, terms, '没有这个词').categories.length, 0);
  assert.equal(searchGuideAdmin(catalog, terms, '没有这个词').entries.length, 0);
  assert.equal(searchGuideAdmin(catalog, terms, '没有这个词').terms.length, 0);
});
