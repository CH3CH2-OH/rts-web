/**
 * 基础地形贴图。画布是 256×384，六边形底座在 y=128 起的 256×256 里，
 * 上面多出来的是山、树这类高出格子的部分。格子外的像素是透明的。
 */
import { SQRT3 } from './hex.js';

export const TERRAIN_EMPTY = '.';

export const TERRAIN_LIST = Object.freeze([
  { id: 'base', code: 'a', name: '基地', file: 'base.png' },
  { id: 'dirt', code: 'b', name: '泥土', file: 'dirt.png' },
  { id: 'dunes', code: 'c', name: '沙丘', file: 'dunes.png' },
  { id: 'highlands', code: 'd', name: '高地', file: 'highlands.png' },
  { id: 'forest', code: 'e', name: '阔叶林', file: 'forest.png' },
  { id: 'marsh', code: 'f', name: '沼泽', file: 'marsh.png' },
  { id: 'hills', code: 'g', name: '丘陵', file: 'hills.png' },
  { id: 'ocean-transition', code: 'o', name: '过渡', file: 'ocean-transition.png' },
  { id: 'ocean-calm', code: 'h', name: '静海', file: 'ocean-calm.png' },
  { id: 'ocean', code: 'i', name: '海洋', file: 'ocean.png' },
  { id: 'mountain', code: 'j', name: '雪山', file: 'mountain.png' },
  { id: 'plains', code: 'k', name: '平原', file: 'plains.png' },
  { id: 'scrub', code: 'l', name: '灌木', file: 'scrub.png' },
  { id: 'woodlands', code: 'm', name: '林地', file: 'woodlands.png' },
  { id: 'void', code: 'n', name: '虚空', file: 'void.png' },
]);

const byCode = new Map(TERRAIN_LIST.map((tile) => [tile.code, tile]));
const images = new Map();
const imageTokens = new Map();
let loading = null;

function putTerrainImage(code, file) {
  const token = (imageTokens.get(code) || 0) + 1;
  imageTokens.set(code, token);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      if (imageTokens.get(code) !== token) return resolve(false);
      images.set(code, img);
      resolve(true);
    };
    img.onerror = () => resolve(false);
    img.src = `/img/terrain/${file}?v=${Date.now()}`;
  });
}

export function terrainOf(code) {
  return byCode.get(code) || null;
}

/** 非城池区默认地形：合法地形码，未设置时为空串。 */
export function normalizeWildTerrain(raw) {
  const ch = String(raw || '').charAt(0);
  return byCode.has(ch) ? ch : '';
}

export function terrainCodeAt(row, x) {
  const ch = String(row || '').charAt(x);
  return byCode.has(ch) ? ch : TERRAIN_EMPTY;
}

export function normalizeTerrainGrid(raw, width, height) {
  const grid = [];
  for (let y = 0; y < height; y++) {
    const src = String((raw && raw[y]) || '');
    let line = '';
    for (let x = 0; x < width; x++) {
      const ch = src.charAt(x);
      line += byCode.has(ch) ? ch : TERRAIN_EMPTY;
    }
    grid.push(line);
  }
  return grid;
}

export function loadTerrainImages() {
  if (typeof Image === 'undefined') return Promise.resolve();
  if (!loading) {
    loading = Promise.all(TERRAIN_LIST.map((tile) => putTerrainImage(tile.code, tile.file)));
  }
  return loading;
}

/** 素材文件被替换后重新读取这一张，后完成的旧请求不会盖掉新图。 */
export function reloadTerrainImage(code) {
  const tile = byCode.get(code);
  if (!tile || typeof Image === 'undefined') return Promise.resolve(false);
  return putTerrainImage(tile.code, tile.file);
}

export function terrainImage(code) {
  return images.get(code) || null;
}

/** 静海、过渡、海洋略放大，盖住格缝。 */
export function terrainSpriteCover(code) {
  return code === 'o' || code === 'h' || code === 'i' ? 1.04 : 1;
}

/** 把贴图的六边形底座对准格子。高出底座的部分画在格子上方。
 *  cover 略大于 1 时整张图绕格子中心放大，用来让无缝水面盖住格缝。 */
export function drawTerrainSprite(ctx, img, cx, cy, radius, cover = 1) {
  if (!img || !img.width) return;
  const destW = SQRT3 * radius * cover;
  const destH = radius * 2 * cover;
  const scaleX = destW / 256;
  const scaleY = destH / 256;
  ctx.drawImage(
    img,
    cx - (img.width / 2) * scaleX,
    cy - radius * cover - 128 * scaleY,
    img.width * scaleX,
    img.height * scaleY,
  );
}
