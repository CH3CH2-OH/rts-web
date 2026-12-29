/**
 * 大厅指引。条目、图片、视频和术语由管理后台配置，玩家打开指引页时读取。
 */

import fs from 'node:fs';
import path from 'node:path';
import { GUIDE_CATALOG, GUIDE_TERMS } from '../../client/js/guideTerms.js';
import { DATA_DIR, loadGuideConfig, saveGuideConfig } from '../db/index.js';
import { api, sendJson } from '../runtime.js';

const IMAGE_DIR = path.join(DATA_DIR, 'guide-images');
const VIDEO_DIR = path.join(DATA_DIR, 'guide-videos');
const IMAGE_NAME = /^[A-Za-z0-9._-]+\.(png|jpe?g|webp)$/i;
const VIDEO_NAME = /^[A-Za-z0-9._-]+\.mp4$/i;
const IMAGE_MAX_BYTES = 2 * 1024 * 1024;
const VIDEO_MAX_BYTES = 20 * 1024 * 1024;

let cached = null;

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function cleanId(raw, fallback) {
  const id = String(raw || '').trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
  return id || fallback;
}

function cleanText(raw, max) {
  return String(raw || '').trim().slice(0, max);
}

function normalizeImage(raw) {
  const value = String(raw || '').trim();
  if (/^\/assets\/[A-Za-z0-9._\-\/]+$/.test(value)) return value;
  if (/^\/api\/guide\/image\/[A-Za-z0-9._-]+\.(png|jpe?g|webp)$/i.test(value)) return value;
  return '';
}

function normalizeVideo(raw) {
  const value = String(raw || '').trim();
  if (/^\/assets\/[A-Za-z0-9._\-\/]+\.mp4$/i.test(value)) return value;
  if (/^\/api\/guide\/video\/[A-Za-z0-9._-]+\.mp4$/i.test(value)) return value;
  return '';
}

export function defaultGuideConfig() {
  return normalizeGuideConfig({
    catalog: clone(GUIDE_CATALOG),
    terms: clone(GUIDE_TERMS),
  });
}

export function normalizeGuideConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const catalog = [];
  const usedCat = new Set();
  for (const category of Array.isArray(src.catalog) ? src.catalog : []) {
    if (catalog.length >= 20) break;
    const title = cleanText(category && category.title, 20);
    const entries = [];
    const usedEntry = new Set();
    for (const entry of Array.isArray(category && category.entries) ? category.entries : []) {
      if (entries.length >= 40) break;
      const entryTitle = cleanText(entry && entry.title, 40);
      const body = cleanText(entry && entry.body, 2000);
      if (!entryTitle && !body) continue;
      let id = cleanId(entry && entry.id, `entry-${entries.length + 1}`);
      while (usedEntry.has(id)) id = `${id}-${entries.length + 1}`;
      usedEntry.add(id);
      entries.push({
        id,
        title: entryTitle || '未命名条目',
        image: normalizeImage(entry && entry.image),
        video: normalizeVideo(entry && entry.video),
        body,
      });
    }
    if (!title && !entries.length) continue;
    let id = cleanId(category && category.id, `cat-${catalog.length + 1}`);
    while (usedCat.has(id)) id = `${id}-${catalog.length + 1}`;
    usedCat.add(id);
    catalog.push({
      id,
      title: title || '未命名分类',
      entries,
    });
  }
  const terms = {};
  const termSrc = src.terms && typeof src.terms === 'object' && !Array.isArray(src.terms) ? src.terms : {};
  for (const [nameRaw, descRaw] of Object.entries(termSrc)) {
    if (Object.keys(terms).length >= 80) break;
    const name = cleanText(nameRaw, 20);
    const desc = cleanText(descRaw, 200);
    if (!name || !desc) continue;
    terms[name] = desc;
  }
  return { catalog, terms };
}

function ensureLoaded() {
  if (cached) return cached;
  const stored = loadGuideConfig();
  cached = stored ? normalizeGuideConfig(stored) : defaultGuideConfig();
  if (!stored) saveGuideConfig(cached);
  return cached;
}

export function guideConfig() {
  return clone(ensureLoaded());
}

export function replaceGuideConfig(raw) {
  const next = normalizeGuideConfig(raw);
  if (!next.catalog.length) return { error: '至少保留一个分类' };
  cached = next;
  saveGuideConfig(cached);
  return { ok: true, ...guideConfig() };
}

function isWebp(buf) {
  return buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
}

function isMp4(buf) {
  return buf.length >= 12 && buf.toString('ascii', 4, 8) === 'ftyp';
}

function readDataUrl(dataUrl, mimeRe) {
  const match = String(dataUrl || '').match(mimeRe);
  if (!match) return null;
  return Buffer.from(match[1].replace(/\s/g, ''), 'base64');
}

export function saveGuideImage(dataUrl) {
  const buf = readDataUrl(dataUrl, /^data:image\/webp;base64,([A-Za-z0-9+/=\s]+)$/);
  if (!buf || !isWebp(buf)) return { error: '演示图片请上传 WEBP' };
  if (!buf.length || buf.length > IMAGE_MAX_BYTES) return { error: '图片需小于 2MB' };
  fs.mkdirSync(IMAGE_DIR, { recursive: true });
  const name = `guide-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.webp`;
  fs.writeFileSync(path.join(IMAGE_DIR, name), buf);
  return { ok: true, url: `/api/guide/image/${name}` };
}

export function saveGuideVideo(dataUrl) {
  const buf = readDataUrl(dataUrl, /^data:video\/mp4;base64,([A-Za-z0-9+/=\s]+)$/);
  if (!buf || !isMp4(buf)) return { error: '演示视频请上传 MP4' };
  if (!buf.length || buf.length > VIDEO_MAX_BYTES) return { error: '视频需小于 20MB' };
  fs.mkdirSync(VIDEO_DIR, { recursive: true });
  const name = `guide-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mp4`;
  fs.writeFileSync(path.join(VIDEO_DIR, name), buf);
  return { ok: true, url: `/api/guide/video/${name}` };
}

function safeFile(dir, name, pattern) {
  if (!pattern.test(name)) return '';
  const file = path.resolve(dir, name);
  if (!file.startsWith(path.resolve(dir) + path.sep) || !fs.existsSync(file)) return '';
  return file;
}

function sendGuideImage(res, name) {
  const file = safeFile(IMAGE_DIR, name, IMAGE_NAME);
  if (!file) {
    sendJson(res, 404, { ok: false, error: '图片不存在' });
    return;
  }
  const ext = path.extname(name).toLowerCase();
  const type = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}

function sendGuideVideo(req, res, name) {
  const file = safeFile(VIDEO_DIR, name, VIDEO_NAME);
  if (!file) {
    sendJson(res, 404, { ok: false, error: '视频不存在' });
    return;
  }
  const size = fs.statSync(file).size;
  const range = String(req.headers.range || '');
  const match = range.match(/^bytes=(\d*)-(\d*)$/);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Cache-Control', 'no-store');
  if (!match) {
    res.writeHead(200, { 'Content-Length': size });
    fs.createReadStream(file).pipe(res);
    return;
  }
  const start = match[1] ? Number(match[1]) : 0;
  const end = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
    res.writeHead(416, { 'Content-Range': `bytes */${size}` });
    res.end();
    return;
  }
  const last = Math.min(end, size - 1);
  res.writeHead(206, {
    'Content-Range': `bytes ${start}-${last}/${size}`,
    'Content-Length': last - start + 1,
  });
  fs.createReadStream(file, { start, end: last }).pipe(res);
}

/* BEGIN API */
Object.assign(api, {
  guideConfig,
  replaceGuideConfig,
  saveGuideImage,
  saveGuideVideo,
});
/* END API */

export const wsHandlers = {};
export const httpClaims = [
  { method: 'GET', pathname: '/api/guide' },
  { method: 'GET', pathname: '/api/guide/image', prefix: true },
  { method: 'GET', pathname: '/api/guide/video', prefix: true },
];

export function handleHttp(req, res, url) {
  if (req.method !== 'GET') return false;
  if (url.pathname.startsWith('/api/guide/image/')) {
    sendGuideImage(res, decodeURIComponent(url.pathname.slice('/api/guide/image/'.length)));
    return true;
  }
  if (url.pathname.startsWith('/api/guide/video/')) {
    sendGuideVideo(req, res, decodeURIComponent(url.pathname.slice('/api/guide/video/'.length)));
    return true;
  }
  if (url.pathname !== '/api/guide') return false;
  const acc = typeof api.findAccount === 'function'
    ? api.findAccount(String(url.searchParams.get('token') || ''))
    : null;
  if (!acc || !acc.uid) {
    sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
    return true;
  }
  sendJson(res, 200, { ok: true, ...guideConfig() });
  return true;
}
