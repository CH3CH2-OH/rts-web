/** 管理后台上传主公、NPC、技能图片。文件写进 client/assets，地址和现有立绘编号对齐。 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IMAGE_MAX_BYTES } from './assetFile.js';
import { lordPortraitUrl, skillIdParts } from './lords.js';
import { portraitChoices } from './npc.js';

const ASSET_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../client/assets');
const IMAGE_EXTS = ['jpg', 'png', 'webp'];

const SLOTS = {
  lord: {
    bust: { parts: ['lords'], label: '主公半身像' },
    avatar: { parts: ['lords', 'avatars'], label: '主公头像' },
    figure: { parts: ['lords', 'figures'], label: '主公立绘' },
  },
  npc: {
    avatar: { parts: ['npc', 'avatars'], label: 'NPC头像' },
    figure: { parts: ['npc'], label: 'NPC立绘' },
  },
  skill: {
    icon: { parts: ['lords', 'skills'], label: '技能图标' },
  },
};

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

function knownId(group, rawId) {
  if (group === 'lord') {
    return lordPortraitUrl(rawId) ? { fileId: rawId } : { error: '主公立绘不存在' };
  }
  if (group === 'npc') {
    return portraitChoices().some((row) => row.id === rawId) ? { fileId: rawId } : { error: 'NPC 立绘不存在' };
  }
  const parts = skillIdParts(rawId);
  if (!parts) return { error: '技能编号不正确' };
  return { fileId: `s${parts.id}`, skillId: parts.id, icon: `s${parts.id}` };
}

/**
 * 把一张后台上传的图片写到固定素材路径。
 * 同一张图只保留这次的格式，旧的 jpg、png、webp 会删掉。
 * root 只在测试里换成临时目录。
 */
export function savePortraitUpload(body, root = ASSET_ROOT) {
  const group = String(body && body.group || '');
  const slot = String(body && body.slot || '');
  const spec = SLOTS[group] && SLOTS[group][slot];
  if (!spec) return { error: '图片类型不正确' };
  const rawId = String(body && body.id || '').trim();
  if (!/^[a-z0-9-]+$/.test(rawId)) return { error: '图片编号不正确' };
  const known = knownId(group, rawId);
  if (known.error) return known;
  const decoded = decodeImage(body && body.dataUrl);
  if (decoded.error) return decoded;
  const base = path.resolve(root);
  const dir = path.resolve(base, ...spec.parts);
  const dest = path.resolve(dir, `${known.fileId}.${decoded.ext}`);
  if (dest !== base && !dest.startsWith(base + path.sep)) return { error: '图片路径不正确' };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(dest, decoded.buf);
  for (const ext of IMAGE_EXTS) {
    if (ext === decoded.ext) continue;
    fs.rmSync(path.resolve(dir, `${known.fileId}.${ext}`), { force: true });
  }
  const url = `/${path.posix.join('assets', ...spec.parts, `${known.fileId}.${decoded.ext}`)}`;
  return {
    ok: true,
    group,
    slot,
    id: rawId,
    fileId: known.fileId,
    icon: known.icon || '',
    skillId: known.skillId || 0,
    label: spec.label,
    url,
  };
}
