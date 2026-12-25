import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const HTTPS_PORT = 3443;

export function lanHttpsDir(dataDir) {
  return path.join(dataDir, 'lan-https');
}

export function collectLanHosts(interfaces) {
  const hosts = new Set(['localhost', '127.0.0.1']);
  for (const list of Object.values(interfaces || {})) {
    for (const item of list || []) {
      if (item && item.family === 'IPv4' && !item.internal && item.address) hosts.add(item.address);
    }
  }
  return [...hosts].sort();
}

export function certNeedsRefresh(savedHosts, currentHosts) {
  return JSON.stringify([...(savedHosts || [])].sort()) !== JSON.stringify([...(currentHosts || [])].sort());
}

export function findOpenSsl() {
  const candidates = [
    'openssl',
    'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
  ];
  for (const candidate of candidates) {
    const result = spawnSync(candidate, ['version'], { encoding: 'utf8' });
    if (result.status === 0) return candidate;
  }
  throw new Error('找不到 openssl，无法生成局域网 HTTPS 证书');
}

function sanList(hosts) {
  return hosts.map((host) => (host === 'localhost' ? 'DNS:localhost' : `IP:${host}`)).join(',');
}

export function ensureLanHttpsCert({ dataDir, hosts, opensslPath }) {
  const dir = lanHttpsDir(dataDir);
  const keyPath = path.join(dir, 'key.pem');
  const certPath = path.join(dir, 'cert.pem');
  const metaPath = path.join(dir, 'hosts.json');
  fs.mkdirSync(dir, { recursive: true });
  let saved = [];
  try {
    saved = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  } catch {
    saved = [];
  }
  const ready = fs.existsSync(keyPath) && fs.existsSync(certPath) && !certNeedsRefresh(saved, hosts);
  if (ready) return { keyPath, certPath, hosts, created: false };

  const result = spawnSync(opensslPath, [
    'req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-days', '825', '-nodes',
    '-keyout', keyPath,
    '-out', certPath,
    '-subj', '/CN=MiniSLG LAN',
    '-addext', `subjectAltName=${sanList(hosts)}`,
  ], { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error((result.stderr || result.stdout || 'openssl 生成证书失败').trim());
  }
  fs.writeFileSync(metaPath, JSON.stringify(hosts));
  return { keyPath, certPath, hosts, created: true };
}
