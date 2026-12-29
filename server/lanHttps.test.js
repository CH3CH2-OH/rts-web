import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  HTTPS_PORT,
  certNeedsRefresh,
  certSignedByCa,
  collectLanHosts,
  ensureLanHttpsCert,
  findOpenSsl,
  installLanCaCert,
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

function readCertText(opensslPath, certPath) {
  const result = spawnSync(opensslPath, ['x509', '-in', certPath, '-noout', '-issuer', '-subject', '-ext', 'basicConstraints,subjectAltName'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return `${result.stdout}\n${result.stderr}`;
}

test('没有证书时生成根证书，并由它签发服务器证书', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lan-https-'));
  const opensslPath = findOpenSsl();
  const hosts = ['127.0.0.1', '192.168.10.155', 'localhost'];
  const first = ensureLanHttpsCert({ dataDir, hosts, opensslPath });
  assert.equal(first.created, true);
  assert.equal(fs.existsSync(first.keyPath), true);
  assert.equal(fs.existsSync(first.certPath), true);
  assert.equal(fs.existsSync(first.caCertPath), true);
  assert.equal(fs.existsSync(first.caKeyPath), true);
  assert.equal(lanHttpsDir(dataDir), path.join(dataDir, 'lan-https'));
  assert.equal(certSignedByCa({ certPath: first.certPath, caCertPath: first.caCertPath, opensslPath }), true);
  const caText = readCertText(opensslPath, first.caCertPath);
  const leafText = readCertText(opensslPath, first.certPath);
  assert.match(caText, /CA:TRUE/);
  assert.match(leafText, /CA:FALSE/);
  assert.match(leafText, /IP Address:192\.168\.10\.155/);
  assert.match(leafText, /DNS:localhost/);
  assert.notEqual(
    spawnSync(opensslPath, ['x509', '-in', first.certPath, '-noout', '-issuer'], { encoding: 'utf8' }).stdout.trim(),
    spawnSync(opensslPath, ['x509', '-in', first.certPath, '-noout', '-subject'], { encoding: 'utf8' }).stdout.trim(),
  );
});

test('地址名单不变时复用现有服务器证书', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lan-https-'));
  const opensslPath = findOpenSsl();
  const hosts = ['127.0.0.1', '192.168.10.155', 'localhost'];
  const first = ensureLanHttpsCert({ dataDir, hosts, opensslPath });
  const firstCert = fs.readFileSync(first.certPath, 'utf8');
  const firstCa = fs.readFileSync(first.caCertPath, 'utf8');
  const second = ensureLanHttpsCert({ dataDir, hosts, opensslPath });
  assert.equal(second.created, false);
  assert.equal(fs.readFileSync(second.certPath, 'utf8'), firstCert);
  assert.equal(fs.readFileSync(second.caCertPath, 'utf8'), firstCa);
});

test('局域网 IP 变化后保留根证书，只重签服务器证书', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lan-https-'));
  const opensslPath = findOpenSsl();
  const first = ensureLanHttpsCert({
    dataDir,
    hosts: ['127.0.0.1', '192.168.10.155', 'localhost'],
    opensslPath,
  });
  const firstCa = fs.readFileSync(first.caCertPath, 'utf8');
  const firstCaKey = fs.readFileSync(first.caKeyPath, 'utf8');
  const third = ensureLanHttpsCert({
    dataDir,
    hosts: ['127.0.0.1', '192.168.10.20', 'localhost'],
    opensslPath,
  });
  assert.equal(third.created, true);
  assert.equal(fs.readFileSync(third.caCertPath, 'utf8'), firstCa);
  assert.equal(fs.readFileSync(third.caKeyPath, 'utf8'), firstCaKey);
  assert.equal(certSignedByCa({ certPath: third.certPath, caCertPath: third.caCertPath, opensslPath }), true);
  const leafText = readCertText(opensslPath, third.certPath);
  assert.match(leafText, /IP Address:192\.168\.10\.20/);
  assert.doesNotMatch(leafText, /IP Address:192\.168\.10\.155/);
});

test('旧的自签服务器证书会被根证书重新签发', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lan-https-'));
  const opensslPath = findOpenSsl();
  const dir = lanHttpsDir(dataDir);
  fs.mkdirSync(dir, { recursive: true });
  const keyPath = path.join(dir, 'key.pem');
  const certPath = path.join(dir, 'cert.pem');
  const selfSigned = spawnSync(opensslPath, [
    'req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-days', '825', '-nodes',
    '-keyout', keyPath,
    '-out', certPath,
    '-subj', '/CN=MiniSLG LAN',
    '-addext', 'subjectAltName=IP:127.0.0.1,IP:192.168.10.155,DNS:localhost',
  ], { encoding: 'utf8' });
  assert.equal(selfSigned.status, 0, selfSigned.stderr || selfSigned.stdout);
  fs.writeFileSync(path.join(dir, 'hosts.json'), JSON.stringify(['127.0.0.1', '192.168.10.155', 'localhost']));
  const renewed = ensureLanHttpsCert({
    dataDir,
    hosts: ['127.0.0.1', '192.168.10.155', 'localhost'],
    opensslPath,
  });
  assert.equal(renewed.created, true);
  assert.equal(fs.existsSync(renewed.caCertPath), true);
  assert.equal(certSignedByCa({ certPath: renewed.certPath, caCertPath: renewed.caCertPath, opensslPath }), true);
  assert.match(readCertText(opensslPath, renewed.certPath), /CA:FALSE/);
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

test('Windows 上用当前用户存储安装根证书', () => {
  const calls = [];
  const result = installLanCaCert({
    caCertPath: 'D:\\tmp\\ca-cert.pem',
    platform: 'win32',
    spawnSyncFn: (cmd, args) => {
      calls.push({ cmd, args });
      return { status: 0, stdout: 'ok', stderr: '' };
    },
  });
  assert.equal(result.installed, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, 'certutil');
  assert.deepEqual(calls[0].args, ['-user', '-addstore', 'Root', 'D:\\tmp\\ca-cert.pem']);
});

test('安装根证书失败时保留说明，不抛错', () => {
  const result = installLanCaCert({
    caCertPath: 'D:\\tmp\\ca-cert.pem',
    platform: 'win32',
    spawnSyncFn: () => ({ status: 1, stdout: '', stderr: 'Access denied' }),
  });
  assert.equal(result.installed, false);
  assert.match(result.message, /手动安装/);
});

test('服务端启动 HTTPS 后安装根证书并打印路径', () => {
  const source = fs.readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(source, /installLanCaCert/);
  assert.match(source, /caCertPath/);
  assert.match(source, /局域网根证书/);
});
