import test from 'node:test';
import assert from 'node:assert/strict';
import {
  favoriteCopy,
  favoriteCountOf,
  levelOneCount,
  nextPublishVersion,
  resolvePlayerRoomMap,
  warehouseList,
  workshopPublishError,
  workshopPublishMetaError,
  workshopSaveError,
} from './workshopMaps.js';

function city(partial) {
  return { id: 'c1', name: '甲', x: 0, y: 0, level: 1, ...partial };
}

function readyMap(partial = {}) {
  return {
    id: 'draft-1',
    name: '江东',
    width: 2,
    height: 2,
    grid: ['00..', '....'],
    cities: [city()],
    ...partial,
  };
}

test('没有核心点不能保存', () => {
  const error = workshopSaveError(readyMap({ cities: [city({ x: null, y: null })] }));
  assert.match(error, /核心点/);
});

test('有核心点且尺寸合法可以通过保存', () => {
  assert.equal(workshopSaveError(readyMap()), '');
});

test('没有 1 级城不能发布', () => {
  const error = workshopPublishError(readyMap({ cities: [city({ level: 2 })] }));
  assert.match(error, /1 级城/);
});

test('发布版本从 1 起每次加 1', () => {
  assert.equal(nextPublishVersion(0), 1);
  assert.equal(nextPublishVersion(3), 4);
});

test('仓库只列出仍在展示的最新版本', () => {
  const rows = warehouseList(
    [
      { id: 'draft-1', ownerUid: 1, listed: true, latestVersion: 2, name: '江东' },
      { id: 'draft-2', ownerUid: 2, listed: false, latestVersion: 1, name: '下架图' },
    ],
    [
      { draftId: 'draft-1', version: 1, map: readyMap({ name: '旧江东' }) },
      { draftId: 'draft-1', version: 2, map: readyMap({ name: '新江东' }) },
      { draftId: 'draft-2', version: 1, map: readyMap({ id: 'draft-2', name: '下架图' }) },
    ],
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].draftId, 'draft-1');
  assert.equal(rows[0].version, 2);
  assert.equal(rows[0].name, '新江东');
  assert.equal(rows[0].levelOne, 1);
});

test('收藏数量按草稿累计，取消后减少', () => {
  const favorites = [
    { sourceDraftId: 'draft-1', sourceVersion: 1, ownerUid: 2 },
    { sourceDraftId: 'draft-1', sourceVersion: 2, ownerUid: 3 },
    { sourceDraftId: 'draft-2', sourceVersion: 1, ownerUid: 2 },
  ];
  assert.equal(favoriteCountOf(favorites, 'draft-1'), 2);
  assert.equal(favoriteCountOf(favorites, 'draft-2'), 1);
  assert.equal(favoriteCountOf(favorites, 'draft-3'), 0);
  assert.equal(favoriteCountOf([], 'draft-1'), 0);
});

test('仓库带上发布时的描述和作者写的版本', () => {
  const rows = warehouseList(
    [{ id: 'draft-1', ownerUid: 1, listed: true, latestVersion: 2, name: '江东' }],
    [{ draftId: 'draft-1', version: 2, versionLabel: '1.2', description: '江南水战', map: readyMap({ name: '新江东' }) }],
  );
  assert.equal(rows[0].description, '江南水战');
  assert.equal(rows[0].versionLabel, '1.2');
});

test('发布必须写版本，描述可以空', () => {
  assert.equal(workshopPublishMetaError({ versionLabel: '', description: '' }), '请填写版本');
  assert.equal(workshopPublishMetaError({ versionLabel: '1.0', description: '' }), '');
  assert.equal(workshopPublishMetaError({ versionLabel: '一二三四五六七八九十一二三四五六七', description: '' }), '版本最长 16 字');
});

test('收藏复制当时整图，之后改稿不影响副本', () => {
  const draft = { id: 'draft-1', ownerUid: 9, name: '江东' };
  const version = { draftId: 'draft-1', version: 2, versionLabel: '1.2', description: '江南水战', map: readyMap({ name: '新江东' }) };
  const fav = favoriteCopy({ uid: 3, draft, version, authorName: '作者', now: 100 });
  assert.equal(fav.description, '江南水战');
  assert.equal(fav.versionLabel, '1.2');
  version.map.name = '改过了';
  version.map.cities[0].name = '乙';
  assert.equal(fav.map.name, '新江东');
  assert.equal(fav.map.cities[0].name, '甲');
  assert.equal(fav.ownerUid, 3);
  assert.equal(fav.sourceVersion, 2);
});

test('自建房可以选官方地图、自己的稿、自己的收藏', () => {
  const official = readyMap({ id: 'map-1', name: '官方' });
  const mine = readyMap({ id: 'draft-1', ownerUid: 3, name: '我的稿' });
  const fav = favoriteCopy({
    uid: 3,
    draft: { id: 'draft-9', ownerUid: 8, name: '别人的' },
    version: { draftId: 'draft-9', version: 1, map: readyMap({ id: 'draft-9', name: '别人的' }) },
    authorName: '乙',
    now: 1,
  });
  const pack = { uid: 3, officialMaps: [official], drafts: [mine], favorites: [fav] };
  assert.equal(resolvePlayerRoomMap({ ...pack, kind: 'official', id: 'map-1' }).map.name, '官方');
  assert.equal(resolvePlayerRoomMap({ ...pack, kind: 'draft', id: 'draft-1' }).map.name, '我的稿');
  assert.equal(resolvePlayerRoomMap({ ...pack, kind: 'favorite', id: fav.id }).map.name, '别人的');
});

test('不能用别人的稿或别人的收藏开房', () => {
  const mine = readyMap({ id: 'draft-1', ownerUid: 8 });
  const fav = favoriteCopy({
    uid: 8,
    draft: { id: 'draft-9', ownerUid: 1, name: '图' },
    version: { draftId: 'draft-9', version: 1, map: readyMap() },
    authorName: '甲',
    now: 1,
  });
  const pack = { uid: 3, officialMaps: [], drafts: [mine], favorites: [fav] };
  assert.equal(resolvePlayerRoomMap({ ...pack, kind: 'draft', id: 'draft-1' }).error, '只能使用自己保存的地图');
  assert.equal(resolvePlayerRoomMap({ ...pack, kind: 'favorite', id: fav.id }).error, '只能使用自己收藏的地图');
});

test('1 级城数量只统计等级 1', () => {
  assert.equal(levelOneCount(readyMap({
    cities: [city({ id: 'a', level: 1 }), city({ id: 'b', name: '乙', x: 1, level: 2 })],
  })), 1);
});
