/** 商城「部队图标」货品，也是对局里替换默认方阵标志的部队标记。玩家选中的一件皮肤，步兵、弓兵、骑兵共用。 */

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

const DEFAULT_MARKER_FILE = 'default.png';

const byCode = new Map(TROOP_MARKERS.map((item) => [item.code, item]));
const images = new Map();
const crisp = new Map();
let defaultImage = null;
let defaultMask = null;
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

function loadMarkerImage(src, onLoad) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      onLoad(img);
      crisp.clear();
      resolve();
    };
    img.onerror = () => resolve();
    img.src = src;
  });
}

export function loadTroopMarkerImages() {
  if (typeof Image === 'undefined') return Promise.resolve();
  if (!loading) {
    loading = Promise.all([
      ...TROOP_MARKERS.map((item) => loadMarkerImage(`/assets/troops/${item.file}`, (img) => {
        images.set(item.code, img);
      })),
      loadMarkerImage(`/assets/troops/${DEFAULT_MARKER_FILE}`, (img) => {
        defaultImage = img;
        defaultMask = null;
      }),
    ]);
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
 * 同一格子上有兵力的驻军支数。城池领地格也算，不同势力停在一起也一起数。
 * 单独一支、没有落点、兵力为 0 的都是 1。
 * rows: { id, stand, troops }。stand 为空表示这支不占格子。
 */
export function garrisonIconDivisors(rows) {
  const counts = new Map();
  const list = Array.isArray(rows) ? rows : [];
  for (const row of list) {
    if (!row || !row.stand) continue;
    if (Math.max(0, Number(row.troops) || 0) <= 0) continue;
    const key = String(row.stand);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const out = new Map();
  for (const row of list) {
    if (!row || row.id === undefined || row.id === null) continue;
    const key = row.stand && Math.max(0, Number(row.troops) || 0) > 0 ? String(row.stand) : '';
    const n = key ? counts.get(key) || 0 : 0;
    out.set(String(row.id), n > 1 ? n : 1);
  }
  return out;
}

/**
 * 单支图标宽为格子宽度的一半。
 * 多支同格时缩小并拉开，让整圈仍落在格子内，图标之间也能分开。
 */
export function troopIconLayout(cellWidth, count) {
  const width = Math.max(0, Number(cellWidth) || 0);
  const n = Math.max(1, Math.round(Number(count) || 1));
  const half = width / 2;
  if (n <= 1 || width <= 0) return { size: half, shift: 0 };
  const sin = Math.sin(Math.PI / n);
  const distFactor = 0.9 / (2 * sin);
  const size = Math.min(half, (width * 0.46) / (distFactor + 0.5));
  return { size, shift: size * distFactor };
}

/**
 * 皮肤原画朝左。当前这段明显往右时才水平镜像。
 * 尖顶奇数行上下相邻时，屏幕横坐标会左右各偏半格，纵向却更大。
 * 这种偏转不当成转向，否则每进一格就翻面，标记看起来在闪。
 */
export function troopFacesRight(points, index) {
  if (!Array.isArray(points) || points.length < 2) return false;
  const last = points.length - 2;
  const start = Math.max(0, Math.min(last, Math.round(Number(index) || 0)));
  const dxAt = (i) => {
    const a = points[i];
    const b = points[i + 1];
    if (!a || !b) return 0;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (Math.abs(dx) <= Math.abs(dy)) return 0;
    return dx;
  };
  let dx = dxAt(start);
  if (dx !== 0) return dx > 0;
  for (let i = start - 1; i >= 0; i -= 1) {
    dx = dxAt(i);
    if (dx !== 0) return dx > 0;
  }
  for (let i = start + 1; i <= last; i += 1) {
    dx = dxAt(i);
    if (dx !== 0) return dx > 0;
  }
  return false;
}

/** 淡边的透明度。低于这个值的像素是缩小滤出来的虚影，不能收成不透明。 */
const SPRITE_ALPHA_CUTOFF = 176;

/** 丢掉缩小滤出来的虚边。实心像素改为不透明，并记在返回的掩码里。 */
function opaqueSpritePixels(px) {
  const count = px.length / 4;
  const solid = new Uint8Array(count);
  for (let p = 0, i = 0; p < count; p += 1, i += 4) {
    if (px[i + 3] < SPRITE_ALPHA_CUTOFF) {
      px[i] = 0;
      px[i + 1] = 0;
      px[i + 2] = 0;
      px[i + 3] = 0;
      continue;
    }
    solid[p] = 1;
    px[i + 3] = 255;
  }
  return solid;
}

/** 丢掉虚边，实心部分改为不透明，并填上被围住的空隙。 */
export function solidifySpritePixels(px) {
  const solid = opaqueSpritePixels(px);
  sealSpriteHoles(px, solid);
  return solid;
}

/**
 * 按覆盖比例缩小二值图。不到一半的碎点不留，枪与盾之间的缝才不会被填上。
 * 一比一绘制时每个像素原样保留。
 */
export function coverMask(src, srcW, srcH, dstW, dstH, minFraction = 0.45) {
  const sw = Math.max(1, srcW | 0);
  const sh = Math.max(1, srcH | 0);
  const dw = Math.max(1, dstW | 0);
  const dh = Math.max(1, dstH | 0);
  const out = new Uint8Array(dw * dh);
  const scaleX = sw / dw;
  const scaleY = sh / dh;
  for (let y = 0; y < dh; y += 1) {
    const sy0 = Math.min(sh - 1, Math.floor(y * scaleY));
    let sy1 = Math.floor((y + 1) * scaleY);
    if (sy1 <= sy0) sy1 = sy0 + 1;
    if (sy1 > sh) sy1 = sh;
    for (let x = 0; x < dw; x += 1) {
      const sx0 = Math.min(sw - 1, Math.floor(x * scaleX));
      let sx1 = Math.floor((x + 1) * scaleX);
      if (sx1 <= sx0) sx1 = sx0 + 1;
      if (sx1 > sw) sx1 = sw;
      let count = 0;
      let hit = 0;
      for (let sy = sy0; sy < sy1; sy += 1) {
        const row = sy * sw;
        for (let sx = sx0; sx < sx1; sx += 1) {
          count += 1;
          if (src[row + sx]) hit += 1;
        }
      }
      if (count && hit / count >= minFraction) out[y * dw + x] = 1;
    }
  }
  return out;
}

/** 默认方阵的白色换成玩家颜色。盾牌圆孔和背景保持透明，不把镂空填上。 */
export function recolorOpaquePixels(px, red, green, blue) {
  const solid = opaqueSpritePixels(px);
  for (let p = 0, i = 0; p < solid.length; p += 1, i += 4) {
    if (!solid[p]) continue;
    px[i] = red;
    px[i + 1] = green;
    px[i + 2] = blue;
  }
  return solid;
}

/**
 * 人物立绘缩小后，身体之间会留下透明缝。
 * 从画布边缘能走到的透明区保持透明，被立绘围住的空隙填上邻近颜色。
 */
export function sealSpriteHoles(px, solid) {
  const size = Math.round(Math.sqrt(solid.length));
  if (size < 2 || size * size !== solid.length) return;
  const outside = new Uint8Array(solid.length);
  const stack = [];
  const markOutside = (x, y) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const p = y * size + x;
    if (solid[p] || outside[p]) return;
    outside[p] = 1;
    stack.push(p);
  };
  for (let i = 0; i < size; i += 1) {
    markOutside(i, 0);
    markOutside(i, size - 1);
    markOutside(0, i);
    markOutside(size - 1, i);
  }
  while (stack.length) {
    const p = stack.pop();
    const x = p % size;
    const y = (p / size) | 0;
    markOutside(x + 1, y);
    markOutside(x - 1, y);
    markOutside(x, y + 1);
    markOutside(x, y - 1);
  }
  let pending = 0;
  for (let p = 0; p < solid.length; p += 1) {
    if (!solid[p] && !outside[p]) pending += 1;
  }
  while (pending > 0) {
    let filled = 0;
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const p = y * size + x;
        if (solid[p] || outside[p]) continue;
        let red = 0;
        let green = 0;
        let blue = 0;
        let count = 0;
        for (let oy = -1; oy <= 1; oy += 1) {
          for (let ox = -1; ox <= 1; ox += 1) {
            if (!ox && !oy) continue;
            const nx = x + ox;
            const ny = y + oy;
            if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
            const np = ny * size + nx;
            if (!solid[np]) continue;
            const i = np * 4;
            red += px[i];
            green += px[i + 1];
            blue += px[i + 2];
            count += 1;
          }
        }
        if (!count) continue;
        const i = p * 4;
        px[i] = Math.round(red / count);
        px[i + 1] = Math.round(green / count);
        px[i + 2] = Math.round(blue / count);
        px[i + 3] = 255;
        solid[p] = 1;
        filled += 1;
      }
    }
    if (!filled) break;
    pending -= filled;
  }
}

function hexChannel(color) {
  const match = /^#([0-9a-f]{6})$/i.exec(String(color || ''));
  if (!match) return [91, 124, 224];
  const value = Number.parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/** 默认圆点按整数像素填实，边缘不留半透明，避免贴着草地闪。 */
export function markerDiscPixels(size, red, green, blue) {
  const n = Math.max(4, size | 0);
  const px = new Uint8ClampedArray(n * n * 4);
  const c = (n - 1) / 2;
  const radius = Math.max(1, c - 1);
  const fill = radius * radius;
  const edge = (radius + 1) * (radius + 1);
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      const dist = (x - c) * (x - c) + (y - c) * (y - c);
      if (dist > edge) continue;
      const i = (y * n + x) * 4;
      if (dist > fill) {
        px[i] = 246;
        px[i + 1] = 251;
        px[i + 2] = 249;
      } else {
        px[i] = red;
        px[i + 1] = green;
        px[i + 2] = blue;
      }
      px[i + 3] = 255;
    }
  }
  return px;
}

const dots = new Map();

export function troopDotSprite(color, pixelDiameter) {
  if (typeof document === 'undefined') return null;
  const size = Math.max(8, Math.round(Number(pixelDiameter) || 8));
  const key = `${color}|${size}`;
  const cached = dots.get(key);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const [red, green, blue] = hexChannel(color);
  const image = ctx.createImageData(size, size);
  image.data.set(markerDiscPixels(size, red, green, blue));
  ctx.putImageData(image, 0, 0);
  dots.set(key, canvas);
  return canvas;
}

/** 贴图按原图像素绘制，不跟着相机缩放。驻军对齐整数像素以免发虚；行军保留亚像素，位移才连续。 */
export function crispSpriteRect(deviceX, deviceY, spriteWidth, spriteHeight, snap = true) {
  const w = Math.max(1, spriteWidth | 0);
  const h = Math.max(1, spriteHeight | 0);
  if (!snap) return { x: deviceX - w / 2, y: deviceY - h / 2, w, h };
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
function outlineSprite(px, solid, size) {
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
}

function spritePixelSize(pixelSize, minSize, maxSize = 160) {
  const floor = Math.max(4, Math.min(24, Math.round(Number(minSize) || 24)));
  const cap = Math.max(floor, Math.round(Number(maxSize) || 160));
  return Math.max(floor, Math.min(cap, Math.round(Number(pixelSize) / 4) * 4 || floor));
}

function paintMarkerCanvas(src, size, recolor) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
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
  const solid = recolor
    ? recolorOpaquePixels(px, recolor[0], recolor[1], recolor[2])
    : solidifySpritePixels(px);
  outlineSprite(px, solid, size);
  ctx.putImageData(image, 0, 0);
  return canvas;
}

function mirrorSprite(source) {
  const flipped = document.createElement('canvas');
  flipped.width = source.width;
  flipped.height = source.height;
  const ctx = flipped.getContext('2d');
  if (!ctx) return source;
  ctx.imageSmoothingEnabled = false;
  ctx.translate(source.width, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(source, 0, 0);
  return flipped;
}

/** 接近白色的是可上色的剪影，其余不透明像素是黑色描边。 */
export function splitDefaultMarkerMask(data, width, height) {
  const count = width * height;
  const fill = new Uint8Array(count);
  const outline = new Uint8Array(count);
  const n = Math.min(count, data.length / 4);
  for (let p = 0, i = 0; p < n; p += 1, i += 4) {
    if (data[i + 3] < 128) continue;
    if (data[i] > 200 && data[i + 1] > 200 && data[i + 2] > 200) fill[p] = 1;
    else outline[p] = 1;
  }
  return { fill, outline };
}

/** 白块换成玩家颜色，黑边盖在上面。同一格两边都有时留黑边。 */
export function paintDefaultMarkerPixels(px, size, fill, outline, ox, oy, dw, dh, red, green, blue) {
  for (let y = 0; y < dh; y += 1) {
    for (let x = 0; x < dw; x += 1) {
      const src = y * dw + x;
      const onOutline = outline[src];
      if (!onOutline && !fill[src]) continue;
      const i = ((oy + y) * size + (ox + x)) * 4;
      if (onOutline) {
        px[i] = 0;
        px[i + 1] = 0;
        px[i + 2] = 0;
      } else {
        px[i] = red;
        px[i + 1] = green;
        px[i + 2] = blue;
      }
      px[i + 3] = 255;
    }
  }
}

function readDefaultMask() {
  if (defaultMask) return defaultMask;
  if (!defaultImage || typeof document === 'undefined') return null;
  const w = defaultImage.naturalWidth || defaultImage.width;
  const h = defaultImage.naturalHeight || defaultImage.height;
  if (!w || !h) return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(defaultImage, 0, 0);
  const split = splitDefaultMarkerMask(ctx.getImageData(0, 0, w, h).data, w, h);
  defaultMask = { w, h, fill: split.fill, outline: split.outline };
  return defaultMask;
}

/** 方阵用低分辨率剪影绘制，不再把细碎边缘都收成实心。黑边单独缩小，避免被玩家颜色盖住。 */
function paintDefaultMarker(size, color) {
  const mask = readDefaultMask();
  if (!mask) return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const fit = Math.min(size / mask.w, size / mask.h);
  const dw = Math.max(1, Math.round(mask.w * fit));
  const dh = Math.max(1, Math.round(mask.h * fit));
  const ox = Math.floor((size - dw) / 2);
  const oy = Math.floor((size - dh) / 2);
  const image = ctx.createImageData(size, size);
  const [red, green, blue] = color;
  paintDefaultMarkerPixels(
    image.data,
    size,
    coverMask(mask.fill, mask.w, mask.h, dw, dh),
    coverMask(mask.outline, mask.w, mask.h, dw, dh),
    ox,
    oy,
    dw,
    dh,
    red,
    green,
    blue,
  );
  ctx.putImageData(image, 0, 0);
  return canvas;
}

/** 没选皮肤时的方阵。白色换成该玩家颜色，黑色描边保持黑色，盾牌上的圆孔保持镂空。 */
export function troopDefaultSprite(color, pixelSize, minSize = 24) {
  if (!defaultImage || typeof document === 'undefined') return null;
  const native = Math.max(defaultImage.naturalWidth || defaultImage.width, defaultImage.naturalHeight || defaultImage.height);
  const size = spritePixelSize(pixelSize, minSize, native || 384);
  const key = `default:${color}:${size}`;
  const cached = crisp.get(key);
  if (cached) return cached;
  const canvas = paintDefaultMarker(size, hexChannel(color));
  if (!canvas) return null;
  crisp.set(key, canvas);
  return canvas;
}

export function troopMarkerSprite(code, pixelSize, minSize = 24, mirror = false) {
  const src = images.get(String(code || ''));
  if (!src || typeof document === 'undefined') return src || null;
  const size = spritePixelSize(pixelSize, minSize);
  const key = `${code}:${size}`;
  let cached = crisp.get(key);
  if (!cached) {
    cached = paintMarkerCanvas(src, size, null);
    if (!cached) return src;
    crisp.set(key, cached);
  }
  if (!mirror) return cached;
  const mirrorKey = `${key}:m`;
  const mirrored = crisp.get(mirrorKey);
  if (mirrored) return mirrored;
  const flipped = mirrorSprite(cached);
  crisp.set(mirrorKey, flipped);
  return flipped;
}

/** 圆心距离不超过两个半径之和的标记连成一簇。只挨着邻居的也算在同一簇里，中间断开的不算。 */
export function connectedMarkerIndexes(hits, startIndex) {
  const list = Array.isArray(hits) ? hits : [];
  if (!list[startIndex]) return [];
  const seen = new Uint8Array(list.length);
  seen[startIndex] = 1;
  const queue = [startIndex];
  const indexes = [];
  while (queue.length) {
    const index = queue.pop();
    indexes.push(index);
    const hit = list[index];
    const hx = Number(hit.x) || 0;
    const hy = Number(hit.y) || 0;
    const hr = Math.max(0, Number(hit.r) || 0);
    for (let i = 0; i < list.length; i += 1) {
      if (seen[i]) continue;
      const other = list[i];
      if (!other) continue;
      const dist = Math.hypot(hx - (Number(other.x) || 0), hy - (Number(other.y) || 0));
      if (dist > hr + Math.max(0, Number(other.r) || 0)) continue;
      seen[i] = 1;
      queue.push(i);
    }
  }
  return indexes;
}
