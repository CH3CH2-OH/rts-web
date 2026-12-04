/**
 * 新地面层绘制：地面材质按同类格子合并后连续平铺，自然特征再按行叠在上面。
 * 游戏前端和管理后台共用这里的实现。
 */
import { SQRT3, traceHex } from './hex.js';
import {
  featureImage,
  groundImage,
  hillImagesFor,
  mountainImagesFor,
  terrainAssetVersion,
  terrainOf,
} from './terrain.js';

const CACHE_SCALE = 2;
const TILE_HEXES = 2.4;
const MAX_CACHE_PIXELS = 18_000_000;

const FEATURE_STYLE = {
  forest: { scale: 1.3, y: 0.04, anchor: 'center' },
  marsh: { scale: 1.3, y: 0.04, anchor: 'center' },
  scrub: { scale: 1.2, y: 0.08, anchor: 'center' },
  woodland: { scale: 1.3, y: 0.04, anchor: 'center' },
  hills: { scale: 1.32, y: 1.02, anchor: 'bottom' },
  mountain: { scale: 1.28, y: 0.76, anchor: 'bottom' },
};

let cache = null;

function hash2(x, y, seed) {
  let h = Math.imul((x | 0) + 374761393, 668265263);
  h ^= Math.imul((y | 0) + 1274126177, 2246822519);
  h ^= Math.imul(seed | 0, 3266489917);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

function cacheKey(map, radius) {
  return [
    map.id || map.name || '',
    map.width,
    map.height,
    radius,
    terrainAssetVersion(),
    (map.terrain || []).join('|'),
    (map.grid || []).join('|'),
    map.wildTerrain || '',
  ].join(';');
}

function buildGroundLayer(map, hex, radius, terrainAt) {
  let scale = CACHE_SCALE;
  let width = Math.ceil(hex.totalW * scale);
  let height = Math.ceil(hex.totalH * scale);
  while (scale > 1 && (width * height > MAX_CACHE_PIXELS || width > 8192 || height > 8192)) {
    scale /= 2;
    width = Math.ceil(hex.totalW * scale);
    height = Math.ceil(hex.totalH * scale);
  }
  if (width < 1 || height < 1 || width * height > MAX_CACHE_PIXELS) return null;

  const groups = new Map();
  for (let y = 0; y < map.height; y += 1) {
    for (let x = 0; x < map.width; x += 1) {
      const type = terrainOf(terrainAt(x, y));
      if (!type || !type.ground) continue;
      let list = groups.get(type.ground);
      if (!list) {
        list = [];
        groups.set(type.ground, list);
      }
      list.push(x, y);
    }
  }
  if (!groups.size) return null;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const tile = hex.colStep * scale * TILE_HEXES;
  for (const [groundId, cells] of groups) {
    const img = groundImage(groundId);
    if (!img) continue;
    const pattern = ctx.createPattern(img, 'repeat');
    if (!pattern) continue;
    if (typeof pattern.setTransform === 'function') {
      const s = tile / img.width;
      pattern.setTransform(new DOMMatrix([s, 0, 0, s, 0, 0]));
    }
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < cells.length; i += 2) {
      traceHex(
        ctx,
        hex.centerX(cells[i], cells[i + 1]) * scale,
        hex.centerY(cells[i + 1]) * scale,
        radius * scale,
        1.02,
      );
    }
    ctx.clip();
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  return { canvas, width: hex.totalW, height: hex.totalH, key: cacheKey(map, radius) };
}

/** 在 ctx 的世界坐标 (ox, oy) 处铺整张地面层。 */
export function drawGroundBase(ctx, map, layout, terrainAt) {
  if (!map || !layout || !layout.hex || !layout.radius) return;
  const key = cacheKey(map, layout.radius);
  if (!cache || cache.key !== key) {
    cache = buildGroundLayer(map, layout.hex, layout.radius, terrainAt);
  }
  if (!cache) return;
  ctx.drawImage(cache.canvas, layout.ox, layout.oy, cache.width, cache.height);
}

function pickVariant(list, x, y, seed, fallback) {
  const source = list && list.length ? list : fallback;
  if (!source || !source.length) return null;
  return source[hash2(x, y, seed) % source.length];
}

/** 画一格的自然特征。高度超出格子的山/树会在逐行绘制时盖住上一行。 */
export function drawNaturalFeature(ctx, code, cx, cy, radius, x, y) {
  const type = terrainOf(code);
  if (!type || !type.feature) return;
  const style = FEATURE_STYLE[type.feature];
  if (!style) return;

  let img = null;
  if (type.feature === 'hills') {
    img = pickVariant(hillImagesFor(type.ground), x, y, 17, hillImagesFor('grass'));
  } else if (type.feature === 'mountain') {
    img = pickVariant(
      mountainImagesFor(type.mountainSet || type.ground),
      x,
      y,
      29,
      mountainImagesFor('snow'),
    );
  } else {
    img = featureImage(type.feature);
  }
  if (!img || !img.width) return;

  const destW = SQRT3 * radius * style.scale;
  const destH = destW;
  const destX = cx - destW / 2;
  const destY = style.anchor === 'bottom'
    ? cy + radius * style.y - destH
    : cy - destH / 2 + radius * style.y;
  ctx.drawImage(img, destX, destY, destW, destH);
}
