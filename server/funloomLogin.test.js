import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rts-funloom-'));
process.env.RTS_DATA_DIR = dataDir;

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
