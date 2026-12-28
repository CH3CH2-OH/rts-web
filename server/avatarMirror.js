/**
 * 把 Funloom 头像拉到本机再给页面用。
 * 浏览器直接打开 neo.kurangames.cn 会因证书主机名不符而拒绝显示。
 * 现行头像地址在 kurangames.cn，旧地址仍可能是 neo.kurangames.cn。
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';

const DEFAULT_HOSTS = new Set(['neo.kurangames.cn', 'kurangames.cn']);
const PATH_PREFIX = '/interactive-fiction-game-avatar/';
const MAX_BYTES = 512 * 1024;
const TIMEOUT_MS = 8000;

const inflight = new Map();

export function acceptedAvatarUrl(raw, hosts = DEFAULT_HOSTS) {
  const value = String(raw || '').trim();
  if (!value || value.length > 500) return '';
  let url;
  try {
    url = new URL(value);
  } catch {
    return '';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
  if (url.username || url.password) return '';
  if (!hosts.has(url.hostname)) return '';
  if (!url.pathname.startsWith(PATH_PREFIX)) return '';
  return url.href;
}

export function sniffImage(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { type: 'image/png' };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { type: 'image/jpeg' };
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    return { type: 'image/webp' };
  }
  return null;
}

function cacheFile(cacheDir, href) {
  const hash = createHash('sha256').update(href).digest('hex');
  return path.join(cacheDir, hash);
}

function readCache(file) {
  try {
    const body = fs.readFileSync(file);
    const image = sniffImage(body);
    if (!image) return null;
    return { body, type: image.type };
  } catch {
    return null;
  }
}

function download(href) {
  return new Promise((resolve, reject) => {
    const url = new URL(href);
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.get(url, {
      timeout: TIMEOUT_MS,
      // 证书链仍校验；只跳过主机名。neo 的证书名字和域名不一致。
      checkServerIdentity: () => undefined,
    }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`status ${res.statusCode}`));
        return;
      }
      const chunks = [];
      let size = 0;
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BYTES) {
          req.destroy(new Error('too-large'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

export async function loadMirroredAvatar(raw, { cacheDir, hosts } = {}) {
  const href = acceptedAvatarUrl(raw, hosts);
  if (!href || !cacheDir) return null;
  fs.mkdirSync(cacheDir, { recursive: true });
  const file = cacheFile(cacheDir, href);
  const cached = readCache(file);
  if (cached) return cached;

  let pending = inflight.get(href);
  if (!pending) {
    pending = download(href).finally(() => inflight.delete(href));
    inflight.set(href, pending);
  }
  const body = await pending;
  const image = sniffImage(body);
  if (!image) throw new Error('not-image');
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, body);
  fs.renameSync(tmp, file);
  return { body, type: image.type };
}
