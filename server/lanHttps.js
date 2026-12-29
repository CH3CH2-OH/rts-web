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

function runOpenSsl(opensslPath, args) {
  const result = spawnSync(opensslPath, args, { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error((result.stderr || result.stdout || 'openssl 生成证书失败').trim());
  }
  return result;
}

export function certSignedByCa({ certPath, caCertPath, opensslPath }) {
  if (!fs.existsSync(certPath) || !fs.existsSync(caCertPath)) return false;
  const result = spawnSync(opensslPath, ['verify', '-CAfile', caCertPath, certPath], { encoding: 'utf8' });
  return result.status === 0;
}

function ensureCa({ dir, opensslPath }) {
  const caKeyPath = path.join(dir, 'ca-key.pem');
  const caCertPath = path.join(dir, 'ca-cert.pem');
  if (fs.existsSync(caKeyPath) && fs.existsSync(caCertPath)) {
    return { caKeyPath, caCertPath, created: false };
  }
  runOpenSsl(opensslPath, [
    'req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-days', '3650', '-nodes',
    '-keyout', caKeyPath,
    '-out', caCertPath,
    '-subj', '/CN=MiniSLG LAN CA',
    '-addext', 'basicConstraints=critical,CA:TRUE',
    '-addext', 'keyUsage=critical,keyCertSign,cRLSign',
  ]);
  return { caKeyPath, caCertPath, created: true };
}

function issueServerCert({ dir, hosts, opensslPath, caKeyPath, caCertPath }) {
  const keyPath = path.join(dir, 'key.pem');
  const certPath = path.join(dir, 'cert.pem');
  const csrPath = path.join(dir, 'server.csr');
  const extPath = path.join(dir, 'server.ext');
  runOpenSsl(opensslPath, [
    'req', '-newkey', 'rsa:2048', '-sha256', '-nodes',
    '-keyout', keyPath,
    '-out', csrPath,
    '-subj', '/CN=MiniSLG LAN',
  ]);
  fs.writeFileSync(extPath, [
    'basicConstraints=critical,CA:FALSE',
    'keyUsage=critical,digitalSignature,keyEncipherment',
    'extendedKeyUsage=serverAuth',
    `subjectAltName=${sanList(hosts)}`,
    '',
  ].join('\n'));
  runOpenSsl(opensslPath, [
    'x509', '-req', '-in', csrPath,
    '-CA', caCertPath,
    '-CAkey', caKeyPath,
    '-CAcreateserial',
    '-out', certPath,
    '-days', '825',
    '-sha256',
    '-extfile', extPath,
  ]);
  fs.rmSync(csrPath, { force: true });
  fs.rmSync(extPath, { force: true });
  return { keyPath, certPath };
}

export function ensureLanHttpsCert({ dataDir, hosts, opensslPath }) {
  const dir = lanHttpsDir(dataDir);
  const keyPath = path.join(dir, 'key.pem');
  const certPath = path.join(dir, 'cert.pem');
  const metaPath = path.join(dir, 'hosts.json');
  fs.mkdirSync(dir, { recursive: true });
  const ca = ensureCa({ dir, opensslPath });
  let saved = [];
  try {
    saved = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  } catch {
    saved = [];
  }
  const ready = fs.existsSync(keyPath)
    && fs.existsSync(certPath)
    && !certNeedsRefresh(saved, hosts)
    && certSignedByCa({ certPath, caCertPath: ca.caCertPath, opensslPath });
  if (ready) {
    return {
      keyPath,
      certPath,
      caCertPath: ca.caCertPath,
      caKeyPath: ca.caKeyPath,
      hosts,
      created: false,
    };
  }
  const issued = issueServerCert({
    dir,
    hosts,
    opensslPath,
    caKeyPath: ca.caKeyPath,
    caCertPath: ca.caCertPath,
  });
  fs.writeFileSync(metaPath, JSON.stringify(hosts));
  return {
    keyPath: issued.keyPath,
    certPath: issued.certPath,
    caCertPath: ca.caCertPath,
    caKeyPath: ca.caKeyPath,
    hosts,
    created: true,
  };
}

export function installLanCaCert({
  caCertPath,
  platform = process.platform,
  spawnSyncFn = spawnSync,
} = {}) {
  if (platform !== 'win32') {
    return { installed: false, message: `请手动安装局域网根证书: ${caCertPath}` };
  }
  const result = spawnSyncFn('certutil', ['-user', '-addstore', 'Root', caCertPath], { encoding: 'utf8' });
  if (result.status === 0) {
    return { installed: true, message: `已安装局域网根证书: ${caCertPath}` };
  }
  const detail = String(result.stderr || result.stdout || '安装失败').trim();
  return { installed: false, message: `请手动安装局域网根证书: ${caCertPath} (${detail})` };
}
