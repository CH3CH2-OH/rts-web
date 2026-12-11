import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rts-funloom-'));
process.env.RTS_DATA_DIR = dataDir;

function postAccount(api, body) {
  const req = new EventEmitter();
  req.method = 'POST';
  req.headers = {};
  req.socket = { remoteAddress: '127.0.0.1' };
  req.destroy = () => {};
  const sent = [];
  const res = {
    writeHead(status, headers) {
      sent.push({ status, headers });
    },
    end(payload) {
      sent.push({ body: payload });
    },
  };
  const pending = api.handleLoginApi(req, res, new URL('http://localhost/api/account'));
  req.emit('data', Buffer.from(JSON.stringify(body)));
  req.emit('end');
  return pending.then(() => ({
    status: sent[0].status,
    body: JSON.parse(sent.at(-1).body),
  }));
}

test('Funloom 玩家会落成带平台身份的本机账号，并且不能走密码登录', async () => {
  const { api, gate } = await import('./runtime.js');
  await import('./features/accounts.js');
  const { loadAccounts } = await import('./db/index.js');
  gate.fallbackState = { players: new Map() };
  api.normalizeIp = (req) => req.socket.remoteAddress || '';

  const created = api.createFunloomUser({ funloomUserId: 'fu_player_1' });
  const again = api.createFunloomUser({ funloomUserId: 'fu_player_1' });
  assert.equal(again.uid, created.uid);
  assert.equal(created.externalUserId, 'rts-000001');
  assert.equal(created.passwordHash.length > 0, true);

  const session = api.openAccountSession(created, '127.0.0.1');
  assert.equal(session.ok, true);
  assert.equal(session.passwordSet, true);
  assert.equal(typeof session.token, 'string');

  const stored = loadAccounts();
  const row = stored.users[created.username.toLowerCase()];
  assert.equal(row.funloomUserId, 'fu_player_1');
  assert.equal(row.externalUserId, 'rts-000001');

  const req = new EventEmitter();
  req.method = 'POST';
  req.headers = {};
  req.socket = { remoteAddress: '127.0.0.1' };
  req.destroy = () => {};
  const sent = [];
  const res = {
    writeHead(status, headers) {
      sent.push({ status, headers });
    },
    end(body) {
      sent.push({ body });
    },
  };
  const pending = api.handleLoginApi(req, res, new URL('http://localhost/api/login'));
  req.emit('data', Buffer.from(JSON.stringify({ account: created.username, password: 'secret1' })));
  req.emit('end');
  await pending;
  const payload = JSON.parse(sent.at(-1).body);
  assert.deepEqual(payload, {
    ok: false,
    error: '这个账号请使用 Funloom 登录',
    reason: 'funloom',
  });
});

test('Funloom 登录资料会换成平台昵称，过长昵称截成 6 个字', async () => {
  const { api } = await import('./runtime.js');
  await import('./features/accounts.js');
  const user = api.createFunloomUser({ funloomUserId: 'fu_profile_1' });
  const avatar = 'http://neo.example/interactive-fiction-game-avatar/fu_profile_1/face.webp';
  const updated = api.applyFunloomProfile(user.uid, { nickname: '城主-甲乙丙丁戊', avatar });
  assert.equal(updated.name, '城主甲乙丙丁');
  assert.equal(updated.avatar, avatar);
  assert.equal(updated.avatarDefault, false);

  const kept = api.applyFunloomProfile(user.uid, { nickname: '!', avatar: '' });
  assert.equal(kept.name, '城主甲乙丙丁');
  assert.equal(kept.avatar, avatar);
});

test('改过的昵称和头像在下次 Funloom 登录时保留，没改过的跟随平台', async () => {
  const { api } = await import('./runtime.js');
  await import('./features/accounts.js');
  const { loadAccounts } = await import('./db/index.js');
  api.normalizeIp = (req) => req.socket.remoteAddress || '';
  const user = api.createFunloomUser({ funloomUserId: 'fu_keep_1' });
  const first = api.applyFunloomProfile(user.uid, {
    nickname: '平台甲',
    avatar: 'http://neo.example/a.webp',
  });
  assert.equal(first.name, '平台甲');
  assert.equal(first.avatar, 'http://neo.example/a.webp');
  assert.equal(!!first.nameCustom, false);
  assert.equal(!!first.avatarCustom, false);

  const session = api.openAccountSession(user, '127.0.0.1');
  const renamed = await postAccount(api, { token: session.token, name: '自定名' });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.name, '自定名');

  const afterName = api.applyFunloomProfile(user.uid, {
    nickname: '平台乙',
    avatar: 'http://neo.example/b.webp',
  });
  assert.equal(afterName.name, '自定名');
  assert.equal(afterName.avatar, 'http://neo.example/b.webp');

  const avatar = 'data:image/png;base64,aaaa';
  const reavatar = await postAccount(api, { token: session.token, name: '自定名', avatar });
  assert.equal(reavatar.status, 200);
  const afterAvatar = api.applyFunloomProfile(user.uid, {
    nickname: '平台丙',
    avatar: 'http://neo.example/c.webp',
  });
  assert.equal(afterAvatar.name, '自定名');
  assert.equal(afterAvatar.avatar, avatar);
  assert.equal(user.nameCustom, true);
  assert.equal(user.avatarCustom, true);

  await new Promise((resolve) => setTimeout(resolve, 400));
  const stored = loadAccounts().users[user.username.toLowerCase()];
  assert.equal(stored.nameCustom, true);
  assert.equal(stored.avatarCustom, true);
  assert.equal(stored.name, '自定名');
  assert.equal(stored.avatar, avatar);
});

test('查询账号会带上 Funloom 绑定和禁止登录状态', async () => {
  const { api } = await import('./runtime.js');
  await import('./features/accounts.js');
  const user = api.createFunloomUser({ funloomUserId: 'fu_status_1' });
  user.loginBanned = true;
  const session = api.openAccountSession(user, '127.0.0.1');

  const req = new EventEmitter();
  req.method = 'GET';
  req.headers = {};
  req.socket = { remoteAddress: '127.0.0.1' };
  req.destroy = () => {};
  const sent = [];
  const res = {
    writeHead(status, headers) {
      sent.push({ status, headers });
    },
    end(body) {
      sent.push({ body });
    },
  };
  await api.handleLoginApi(req, res, new URL(`http://localhost/api/account?token=${session.token}`));
  const payload = JSON.parse(sent.at(-1).body);
  assert.equal(sent[0].status, 200);
  assert.equal(payload.ok, true);
  assert.equal(payload.funloomLinked, true);
  assert.equal(payload.loginBanned, true);
});

test('没有房间时 Funloom 账号仍能拿到登录凭证', async () => {
  const { api, gate } = await import('./runtime.js');
  await import('./features/accounts.js');
  gate.fallbackState = null;
  const user = api.createFunloomUser({ funloomUserId: 'fu_noroom_1' });
  const session = api.openAccountSession(user, '127.0.0.1');
  assert.equal(session.ok, true);
  assert.equal(typeof session.token, 'string');
  assert.equal(session.uid, user.uid);
});
