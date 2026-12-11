import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rts-nickname-'));
process.env.RTS_DATA_DIR = dataDir;

function httpCall(methodPath, body) {
  const { api } = globalThis.__rtsApi;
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
  const pending = api.handleLoginApi(req, res, new URL(`http://localhost${methodPath}`));
  req.emit('data', Buffer.from(JSON.stringify(body)));
  req.emit('end');
  return pending.then(() => ({
    status: sent[0].status,
    body: JSON.parse(sent.at(-1).body),
  }));
}

test('注册、改昵称和 Funloom 同步都不能占用别人的昵称', async () => {
  const runtime = await import('./runtime.js');
  await import('./features/accounts.js');
  globalThis.__rtsApi = runtime;
  const { api, gate } = runtime;
  gate.fallbackState = { players: new Map(), roundProfiles: new Map(), phase: 'lobby' };
  api.normalizeIp = (req) => req.socket.remoteAddress || '';
  api.broadcastLobby = () => {};
  api.broadcastResources = () => {};
  api.broadcastRelations = () => {};

  const first = await httpCall('/api/register', {
    username: 'owner_a',
    name: '城主甲',
    password: 'secret1',
    password2: 'secret1',
  });
  assert.equal(first.status, 200);
  assert.equal(first.body.name, '城主甲');

  const same = await httpCall('/api/register', {
    username: 'owner_b',
    name: '城主甲',
    password: 'secret1',
    password2: 'secret1',
  });
  assert.equal(same.status, 409);
  assert.equal(same.body.error, '这个昵称已经有人用了，换一个');

  const folded = await httpCall('/api/register', {
    username: 'owner_c',
    name: 'LORD',
    password: 'secret1',
    password2: 'secret1',
  });
  assert.equal(folded.status, 200);
  const foldedAgain = await httpCall('/api/register', {
    username: 'owner_d',
    name: 'lord',
    password: 'secret1',
    password2: 'secret1',
  });
  assert.equal(foldedAgain.status, 409);

  const second = await httpCall('/api/register', {
    username: 'owner_e',
    name: '城主乙',
    password: 'secret1',
    password2: 'secret1',
  });
  assert.equal(second.status, 200);

  const taken = await httpCall('/api/account', {
    token: second.body.token,
    name: '城主甲',
  });
  assert.equal(taken.status, 409);
  assert.equal(taken.body.error, '这个昵称已经有人用了，换一个');

  const kept = await httpCall('/api/account', {
    token: second.body.token,
    name: '城主乙',
  });
  assert.equal(kept.status, 200);
  assert.equal(kept.body.name, '城主乙');

  const funloom = api.createFunloomUser({ funloomUserId: 'fu_nick_1' });
  const updated = api.applyFunloomProfile(funloom.uid, { nickname: '城主甲', avatar: '' });
  assert.notEqual(updated.name, '城主甲');
  assert.equal(api.resolveAccount('城主甲').user.uid, first.body.uid);
});
