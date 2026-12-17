/** 在一个目录里按编号找 jpg、png、webp。上传换格式后，地址跟着实际文件走。 */

import fs from 'node:fs';
import path from 'node:path';

export const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const IMAGE_EXTS = ['webp', 'png', 'jpg'];

export function findImageFile(dir, id) {
  const name = String(id || '');
  if (!/^[a-z0-9-]+$/.test(name)) return null;
  const root = path.resolve(dir);
  for (const ext of IMAGE_EXTS) {
    const file = path.resolve(root, `${name}.${ext}`);
    if (file !== root && !file.startsWith(root + path.sep)) continue;
    try {
      if (fs.statSync(file).isFile()) return { ext, file };
    } catch {
      /* 这个后缀没有文件 */
    }
  }
  return null;
}

/** 有文件就用它的后缀，没有就退回原来的默认后缀。 */
export function imageFileUrl(dir, urlDir, id, fallbackExt) {
  const found = findImageFile(dir, id);
  const ext = found ? found.ext : fallbackExt;
  return `${String(urlDir || '').replace(/\/$/, '')}/${id}.${ext}`;
}
