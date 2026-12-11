import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { catalogPortrait, clampAdminAmount, generalRows, missingPortraits, pickPlayers } from './playerAdmin.js';

const catalog = [
  { name: '刘备', portrait: 'liu-bei', star: 5 },
  { name: '关羽', portrait: 'guan-yu', star: 4 },
  { name: '无名', portrait: '', star: 1 },
];

test('按编号、玩家号、账号或昵称找出玩家，空查询按最近上线取前几名', () => {
  const users = {
    a: { uid: 3, id: 'P-003', username: 'liu', name: '刘备', lastSeen: 10 },
    b: { uid: 12, id: 'P-012', username: 'guan', name: '关羽', lastSeen: 30 },
    c: { uid: 1, id: 'P-001', username: 'cao', name: '曹操', lastSeen: 20 },
  };
  assert.deepEqual(pickPlayers(users, '12', 10).map((user) => user.uid), [12]);
  assert.deepEqual(pickPlayers(users, 'p-003', 10).map((user) => user.uid), [3]);
  assert.deepEqual(pickPlayers(users, 'CAO', 10).map((user) => user.uid), [1]);
  assert.deepEqual(pickPlayers(users, '羽', 10).map((user) => user.uid), [12]);
  assert.deepEqual(pickPlayers(users, '', 2).map((user) => user.uid), [12, 1]);
});

test('主公行按名单标记拥有、上阵和信物，没有立绘的不出现', () => {
  const rows = generalRows(catalog, {
    owned: [{ id: 'liu-bei', active: true }, { id: 'guan-yu', active: false }],
    tokens: [{ id: 'guan-yu', count: 4 }, { id: 'liu-bei', count: 0 }],
  });
  assert.deepEqual(rows, [
    { portrait: 'liu-bei', name: '刘备', star: 5, owned: true, active: true, tokens: 0 },
    { portrait: 'guan-yu', name: '关羽', star: 4, owned: true, active: false, tokens: 4 },
  ]);
  assert.deepEqual(missingPortraits(catalog, { owned: [{ id: 'liu-bei', active: true }] }), ['guan-yu']);
  assert.equal(catalogPortrait(catalog, 'guan-yu').name, '关羽');
  assert.equal(catalogPortrait(catalog, 'missing'), null);
});

test('元宝和信物只接受范围内的整数', () => {
  assert.equal(clampAdminAmount('12', 1000000000), 12);
  assert.equal(clampAdminAmount(1.6, 9999), 2);
  assert.equal(clampAdminAmount(-1, 9999), null);
  assert.equal(clampAdminAmount('很多', 9999), null);
  assert.equal(clampAdminAmount(10000, 9999), null);
});

test('解锁、收回和信物数量写入玩家档案', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rts-player-admin-'));
  process.env.RTS_DATA_DIR = dir;
  const db = await import(`./db/index.js?player-admin=${Date.now()}`);
  assert.equal(db.grantOwnedGeneral(7, 'liu-bei'), true);
  assert.equal(db.grantOwnedGeneral(7, 'liu-bei'), false);
  assert.equal(db.grantOwnedGeneral(7, 'guan-yu'), true);
  let record = db.loadGeneralRecord(7);
  assert.deepEqual(record.owned, [
    { id: 'guan-yu', active: false },
    { id: 'liu-bei', active: true },
  ]);

  assert.equal(db.revokeOwnedGeneral(7, 'liu-bei'), true);
  record = db.loadGeneralRecord(7);
  assert.deepEqual(record.owned, [{ id: 'guan-yu', active: true }]);

  assert.equal(db.setOwnedTokenCount(7, 'guan-yu', 3), true);
  assert.equal(db.loadGeneralRecord(7).tokens[0].count, 3);
  assert.equal(db.setOwnedTokenCount(7, 'guan-yu', 0), true);
  assert.equal(db.loadGeneralRecord(7).tokens.length, 0);

  assert.equal(db.grantOwnedGenerals(8, ['liu-bei', 'liu-bei', 'guan-yu']), 2);
  const unlocked = db.loadGeneralRecord(8);
  assert.equal(unlocked.owned.find((row) => row.id === 'liu-bei').active, true);
  assert.equal(unlocked.owned.find((row) => row.id === 'guan-yu').active, false);
  assert.equal(db.grantOwnedGenerals(8, ['liu-bei']), 0);

  db.saveAccounts({
    nextUid: 10,
    users: {
      banned: {
        uid: 9,
        id: 'P-009',
        name: '禁号',
        username: 'banned',
        loginBanned: true,
        chatBanned: true,
      },
    },
    tokens: {},
  });
  const loaded = db.loadAccounts();
  assert.equal(loaded.users.banned.loginBanned, true);
  assert.equal(loaded.users.banned.chatBanned, true);
  db.addFriendship(7, 8);
  assert.equal(db.areFriends(7, 8), true);
  assert.equal(db.deletePlayerRecords(7), true);
  assert.equal(db.loadGeneralRecord(7).owned.length, 0);
  assert.equal(db.areFriends(7, 8), false);
});
