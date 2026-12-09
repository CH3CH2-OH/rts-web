/** 商城「部队图标」货品，也是对局里替换默认圆点的部队标记。玩家选中的一件皮肤，步兵、弓兵、骑兵共用。 */

const SKIN_UNIT = Object.freeze({
  infantry: '步兵',
  archer: '弓兵',
  cavalry: '骑兵',
});

export const TROOP_MARKERS = Object.freeze([
  { code: 'spear', name: '枪兵', file: 'spear.png' },
  { code: 'sword', name: '刀兵', file: 'sword.png' },
  { code: 'bow', name: '弓兵', file: 'bow.png' },
  { code: 'crossbow', name: '弩兵', file: 'crossbow.png' },
  { code: 'light', name: '轻骑', file: 'light.png' },
  { code: 'heavy', name: '重骑', file: 'heavy.png' },
  { code: 'chariot', name: '战车', file: 'chariot.png' },
  { code: 'scout', name: '斥候', file: 'scout.png' },
  { code: 'ram', name: '冲车', file: 'ram.png' },
  { code: 'catapult', name: '投石', file: 'catapult.png' },
  { code: 'drum', name: '中军', file: 'drum.png' },
  { code: 'supply', name: '辎重', file: 'supply.png' },
  { code: 'guard', name: '亲卫', file: 'guard.png' },
  { code: 'ambush', name: '伏兵', file: 'ambush.png' },
  { code: 'support', name: '援军', file: 'support.png' },
]);

const byCode = new Map(TROOP_MARKERS.map((item) => [item.code, item]));
const images = new Map();
const crisp = new Map();
let loading = null;

export function isTroopMarker(code) {
  return byCode.has(String(code || ''));
}

const DEFAULT_UNIT_ICON = Object.freeze({
  infantry: 'spear',
  archer: 'bow',
  cavalry: 'light',
});

/** 没选皮肤时按兵种用默认图。选了一件皮肤后，所有兵种都用这一张。 */
export function unitIconFile(unitType, troopIcon) {
  const kind = SKIN_UNIT[unitType] ? unitType : 'infantry';
  const equipped = typeof troopIcon === 'string' ? troopIcon : '';
  const code = isTroopMarker(equipped) ? equipped : DEFAULT_UNIT_ICON[kind];
  const item = byCode.get(code);
  return item ? item.file : `${DEFAULT_UNIT_ICON.infantry}.png`;
}

export function troopMarkerCatalog() {
  return TROOP_MARKERS.map((item) => ({
    code: item.code,
    name: item.name,
    file: item.file,
  }));
}

export function loadTroopMarkerImages() {
  if (typeof Image === 'undefined') return Promise.resolve();
  if (!loading) {
    loading = Promise.all(TROOP_MARKERS.map((item) => new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        images.set(item.code, img);
        crisp.clear();
        resolve();
      };
      img.onerror = () => resolve();
      img.src = `/img/troops/${item.file}`;
    })));
  }
  return loading;
}

export function troopMarkerImage(code) {
  return images.get(String(code || '')) || null;
}

/**
 * 最近邻贴图不能再被缩放，也不能落在半像素上。
 * 否则标记一移动，采样就会隔帧抽掉或重复像素行，图标跟着变扁变宽。
 * 返回设备像素上的整数矩形，宽高就是精灵本身。
 */
/**
 * 空格子上同一势力（含同一玩家）的驻军支数。
 * 大于 1 时图标按这个倍数缩小；单独一支、城池格、别的势力都保持 1。
 * rows: { id, stand, group, troops }。stand 为空表示不是空格子。
 */
export function garrisonIconDivisors(rows) {
  const counts = new Map();
  const list = Array.isArray(rows) ? rows : [];
  for (const row of list) {
    if (!row || !row.stand || !row.group) continue;
    if (Math.max(0, Number(row.troops) || 0) <= 0) continue;
    const key = `${row.stand}|${row.group}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const out = new Map();
  for (const row of list) {
    if (!row || row.id === undefined || row.id === null) continue;
    const key = row.stand && row.group && Math.max(0, Number(row.troops) || 0) > 0
      ? `${row.stand}|${row.group}`
      : '';
    const n = key ? counts.get(key) || 0 : 0;
    out.set(String(row.id), n > 1 ? n : 1);
  }
  return out;
}

/**
 * 皮肤原画朝左。当前这段往右（dx>0）时要水平镜像。
 * 纯上下走时沿用最近一段有左右分量的方向，避免每格来回翻面。
 */
export function troopFacesRight(points, index) {
  if (!Array.isArray(points) || points.length < 2) return false;
  const last = points.length - 2;
  const start = Math.max(0, Math.min(last, Math.round(Number(index) || 0)));
  const dxAt = (i) => {
    const a = points[i];
    const b = points[i + 1];
    if (!a || !b) return 0;
    return b.x - a.x;
  };
  let dx = dxAt(start);
  if (Math.abs(dx) >= 0.5) return dx > 0;
  for (let i = start - 1; i >= 0; i -= 1) {
    dx = dxAt(i);
    if (Math.abs(dx) >= 0.5) return dx > 0;
  }
  for (let i = start + 1; i <= last; i += 1) {
    dx = dxAt(i);
    if (Math.abs(dx) >= 0.5) return dx > 0;
  }
  return false;
}

export function crispSpriteRect(deviceX, deviceY, spriteWidth, spriteHeight) {
  const w = Math.max(1, spriteWidth | 0);
  const h = Math.max(1, spriteHeight | 0);
  return {
    x: Math.round(deviceX) - Math.round(w / 2),
    y: Math.round(deviceY) - Math.round(h / 2),
    w,
    h,
  };
}

/**
 * 缩到格子上再画。大图直接缩小会把描边滤成半透明残影，
 * 所以先缩到屏幕像素，再把还看得见的像素收成不透明，并补一圈深色边。
 */
export function troopMarkerSprite(code, pixelSize, minSize = 24) {
  const src = images.get(String(code || ''));
  if (!src || typeof document === 'undefined') return src || null;
  const floor = Math.max(4, Math.min(24, Math.round(Number(minSize) || 24)));
  const size = Math.max(floor, Math.min(160, Math.round(Number(pixelSize) / 4) * 4 || floor));
  const key = `${code}:${size}`;
  const cached = crisp.get(key);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return src;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const sourceWidth = src.naturalWidth || src.width;
  const sourceHeight = src.naturalHeight || src.height;
  const fit = Math.min(size / sourceWidth, size / sourceHeight);
  const dw = Math.max(1, sourceWidth * fit);
  const dh = Math.max(1, sourceHeight * fit);
  ctx.drawImage(src, (size - dw) / 2, (size - dh) / 2, dw, dh);
  const image = ctx.getImageData(0, 0, size, size);
  const px = image.data;
  const solid = new Uint8Array(size * size);
  for (let p = 0, i = 0; p < solid.length; p += 1, i += 4) {
    if (px[i + 3] < 72) {
      px[i] = 0;
      px[i + 1] = 0;
      px[i + 2] = 0;
      px[i + 3] = 0;
      continue;
    }
    solid[p] = 1;
    px[i + 3] = 255;
  }
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const p = y * size + x;
      if (solid[p]) continue;
      let edge = false;
      for (let oy = -1; oy <= 1 && !edge; oy += 1) {
        for (let ox = -1; ox <= 1; ox += 1) {
          const nx = x + ox;
          const ny = y + oy;
          if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
          if (solid[ny * size + nx]) edge = true;
        }
      }
      if (!edge) continue;
      const i = p * 4;
      px[i] = 8;
      px[i + 1] = 12;
      px[i + 2] = 14;
      px[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  crisp.set(key, canvas);
  return canvas;
}
