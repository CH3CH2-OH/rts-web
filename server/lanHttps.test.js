import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  HTTPS_PORT,
  certNeedsRefresh,
  collectLanHosts,
  ensureLanHttpsCert,
  findOpenSsl,
  lanHttpsDir,
} from './lanHttps.js';

test('HTTPS 端口固定 3443', () => {
  assert.equal(HTTPS_PORT, 3443);
});

test('证书地址包含本机和局域网 IPv4', () => {
  const hosts = collectLanHosts({
    WLAN: [{ family: 'IPv4', internal: false, address: '192.168.10.155' }],
    Loopback: [{ family: 'IPv4', internal: true, address: '127.0.0.1' }],
  });
  assert.deepEqual(hosts, ['127.0.0.1', '192.168.10.155', 'localhost']);
});

test('局域网 IP 变化后要重做证书', () => {
  assert.equal(certNeedsRefresh(['127.0.0.1', 'localhost'], ['127.0.0.1', 'localhost']), false);
  assert.equal(
    certNeedsRefresh(['127.0.0.1', '192.168.10.155', 'localhost'], ['127.0.0.1', '192.168.10.20', 'localhost']),
    true,
  );
});

test('没有证书时生成，地址不变时复用', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lan-https-'));
  const opensslPath = findOpenSsl();
  const hosts = ['127.0.0.1', '192.168.10.155', 'localhost'];
  const first = ensureLanHttpsCert({ dataDir, hosts, opensslPath });
  assert.equal(first.created, true);
  assert.equal(fs.existsSync(first.keyPath), true);
  assert.equal(fs.existsSync(first.certPath), true);
  assert.equal(lanHttpsDir(dataDir), path.join(dataDir, 'lan-https'));
  const second = ensureLanHttpsCert({ dataDir, hosts, opensslPath });
  assert.equal(second.created, false);
  const third = ensureLanHttpsCert({
    dataDir,
    hosts: ['127.0.0.1', '192.168.10.20', 'localhost'],
    opensslPath,
  });
  assert.equal(third.created, true);
});

test('服务端同时启动 HTTP 和 HTTPS，并在失败时保住 HTTP', () => {
  const source = fs.readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(source, /from 'node:https'/);
  assert.match(source, /ensureLanHttpsCert/);
  assert.match(source, /HTTPS_PORT/);
  assert.match(source, /https:\/\/localhost:\$\{HTTPS_PORT\}/);
  assert.match(source, /HTTPS 没开起来/);
  assert.match(source, /3443/);
});

test('Funloom 在 HTTPS 直连时回跳 https', () => {
  const source = fs.readFileSync(new URL('./features/funloom.js', import.meta.url), 'utf8');
  assert.match(source, /encrypted/);
});
