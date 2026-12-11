import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rts-funloom-admin-'));
process.env.RTS_DATA_DIR = dataDir;

test('Funloom 配置存在数据库里，留空密钥不会覆盖原来的密钥', async () => {
  const db = await import('./db/index.js');
  const saved = db.saveFunloomSettings({
    appId: 'app_test',
    apiBaseUrl: 'http://neo.example/',
    frontendBaseUrl: 'http://neo.example/funloom/',
    appSecret: 'secret-one',
  });
  assert.equal(saved.secretSet, true);
  assert.equal(saved.apiBaseUrl, 'http://neo.example');
  assert.equal(saved.frontendBaseUrl, 'http://neo.example/funloom');

  const kept = db.saveFunloomSettings({
    appId: 'app_test',
    apiBaseUrl: 'http://neo.example',
    frontendBaseUrl: 'http://neo.example/funloom',
    appSecret: '',
  });
  assert.equal(kept.secretSet, true);
  assert.equal(db.loadFunloomSettings().appSecret, 'secret-one');
});

test('Google、微信、抖音的登录参数按提交内容保存', async () => {
  const db = await import('./db/index.js');
  const saved = db.saveOAuthProvider('google', {
    clientId: 'google-client',
    clientSecret: 'google-secret',
    redirectUri: 'http://127.0.0.1:3000/login',
  });
  assert.equal(saved.configured, true);
  assert.deepEqual(db.loadOAuthProvider('google'), {
    clientId: 'google-client',
    clientSecret: 'google-secret',
    redirectUri: 'http://127.0.0.1:3000/login',
    enabled: false,
  });
  const enabled = db.saveOAuthProvider('google', {
    clientId: 'google-client',
    clientSecret: 'google-secret',
    redirectUri: 'http://127.0.0.1:3000/login',
    enabled: true,
  });
  assert.equal(enabled.enabled, true);
  assert.equal(db.loadOAuthProvider('google').enabled, true);
  const cleared = db.saveOAuthProvider('wechat', { clientId: '', clientSecret: '', redirectUri: '' });
  assert.equal(cleared.configured, false);
  assert.equal(db.loadOAuthProvider('douyin').clientSecret, '');
});
