/** 地图背景图：整张图对齐地图范围。非城池区模式只露出城外格子，整图模式铺在地形下面。 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IMAGE_MAX_BYTES } from './assetFile.js';

const ASSET_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../client/assets/map/backgrounds');
const EXTS = ['png', 'jpg', 'webp'];
const URL_RE = /^\/assets\/map\/backgrounds\/([a-z0-9-]+)\.(png|jpg|webp)$/;

export function normalizeBackgroundMode(raw) {
  const mode = String(raw || '');
  return mode === 'wild' || mode === 'full' ? mode : '';
}

/** 共用背景图地址。任何地图都可以引用同一张，不要求文件名等于地图编号。 */
export function normalizeMapBackground(raw) {
  const match = String(raw || '').match(URL_RE);
  return match ? match[0] : '';
}

function imageExt(buf) {
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return '';
}

function decodeImage(dataUrl) {
  const match = String(dataUrl || '').match(/^data:image\/(?:png|jpe?g|webp);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return { error: '请上传 JPG、PNG 或 WEBP 图片' };
  const buf = Buffer.from(match[1].replace(/\s/g, ''), 'base64');
  if (!buf.length || buf.length > IMAGE_MAX_BYTES) return { error: '图片需小于 10MB' };
  const ext = imageExt(buf);
  if (!ext) return { error: '请上传 JPG、PNG 或 WEBP 图片' };
  return { buf, ext };
}

function backgroundFile(root, id, ext) {
  if (!/^[a-z0-9-]+$/.test(String(id || '')) || !EXTS.includes(ext)) return '';
  const base = path.resolve(root);
  const dest = path.resolve(base, `${id}.${ext}`);
  if (dest !== base && !dest.startsWith(base + path.sep)) return '';
  return dest;
}

/** 文件还在目录里才算一张可共用的背景。 */
export function sharedBackgroundUrl(raw, root = ASSET_ROOT) {
  const url = normalizeMapBackground(raw);
  if (!url) return '';
  const match = url.match(URL_RE);
  const file = backgroundFile(root, match[1], match[2]);
  if (!file) return '';
  try {
    if (!fs.statSync(file).isFile()) return '';
  } catch {
    return '';
  }
  return url;
}

/** 目录里已有的背景图，新的排在前面。各地图从这里选用。 */
export function listMapBackgrounds(root = ASSET_ROOT) {
  let names = [];
  try {
    names = fs.readdirSync(root);
  } catch {
    return [];
  }
  const rows = [];
  for (const name of names) {
    const match = String(name).match(/^([a-z0-9-]+)\.(png|jpg|webp)$/);
    if (!match) continue;
    const file = backgroundFile(root, match[1], match[2]);
    if (!file) continue;
    let updatedAt = 0;
    try {
      updatedAt = fs.statSync(file).mtimeMs;
    } catch {
      continue;
    }
    rows.push({ url: `/assets/map/backgrounds/${name}`, updatedAt });
  }
  rows.sort((a, b) => b.updatedAt - a.updatedAt);
  return rows;
}

/** 上传进共用图库，不覆盖任何地图自己的文件。root 只在测试里换成临时目录。 */
export function saveSharedBackground(dataUrl, root = ASSET_ROOT) {
  const decoded = decodeImage(dataUrl);
  if (decoded.error) return decoded;
  const id = `bg-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const dest = backgroundFile(root, id, decoded.ext);
  if (!dest) return { error: '图片路径不正确' };
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, decoded.buf);
  return { background: `/assets/map/backgrounds/${id}.${decoded.ext}` };
}
