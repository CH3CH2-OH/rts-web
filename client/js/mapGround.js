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
let groundCanvas = null;

function takeGroundCanvas(width, height) {
  if (!groundCanvas) groundCanvas = document.createElement('canvas');
  if (groundCanvas.width !== width) groundCanvas.width = width;
  if (groundCanvas.height !== height) groundCanvas.height = height;
  const ctx = groundCanvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return { canvas: groundCanvas, ctx };
}

function hash2(x, y, seed) {
  let h = Math.imul((x | 0) + 374761393, 668265263);
  h ^= Math.imul((y | 0) + 1274126177, 2246822519);
  h ^= Math.imul(seed | 0, 3266489917);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

function cacheKey(map, radius, bounds) {
  return [
    map.id || map.name || '',
    map.width,
    map.height,
    radius,
    terrainAssetVersion(),
    (map.terrain || []).join('|'),
    (map.grid || []).join('|'),
    map.wildTerrain || '',
    bounds.minX,
    bounds.minY,
    bounds.maxX,
    bounds.maxY,
  ].join(';');
}

function mapBounds(map) {
  return { minX: 0, minY: 0, maxX: Math.max(0, map.width - 1), maxY: Math.max(0, map.height - 1) };
}

function layerFrame(hex, bounds) {
  let originX = Infinity;
  let right = -Infinity;
  for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
    originX = Math.min(originX, hex.centerX(bounds.minX, y) - hex.hexW / 2);
    right = Math.max(right, hex.centerX(bounds.maxX, y) + hex.hexW / 2);
  }
  const originY = hex.centerY(bounds.minY) - hex.radius;
  const bottom = hex.centerY(bounds.maxY) + hex.radius;
  return { originX, originY, width: Math.max(1, right - originX), height: Math.max(1, bottom - originY) };
}

function buildGroundLayer(map, hex, radius, terrainAt, bounds, alignWorld) {
  const frame = layerFrame(hex, bounds);
  let scale = CACHE_SCALE;
  let width = Math.ceil(frame.width * scale);
  let height = Math.ceil(frame.height * scale);
  while (scale > 0.2 && (width * height > MAX_CACHE_PIXELS || width > 8192 || height > 8192)) {
    scale /= 2;
    width = Math.ceil(frame.width * scale);
    height = Math.ceil(frame.height * scale);
  }
  if (width < 1 || height < 1 || width * height > MAX_CACHE_PIXELS) return null;

  const groups = new Map();
  for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
    for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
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

  const taken = takeGroundCanvas(width, height);
  const canvas = taken.canvas;
  const ctx = taken.ctx;
  if (!ctx) return null;

  const tile = hex.colStep * scale * TILE_HEXES;
  for (const [groundId, cells] of groups) {
    const img = groundImage(groundId);
    if (!img) continue;
    const pattern = ctx.createPattern(img, 'repeat');
    if (!pattern) continue;
    if (typeof pattern.setTransform === 'function') {
      const s = tile / img.width;
      // 分块绘制时图案要按世界坐标对齐，相邻块的纹理才接得上
      const phaseX = alignWorld ? -frame.originX * scale : 0;
      const phaseY = alignWorld ? -frame.originY * scale : 0;
      pattern.setTransform(new DOMMatrix([s, 0, 0, s, phaseX, phaseY]));
    }
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < cells.length; i += 2) {
      traceHex(
        ctx,
        (hex.centerX(cells[i], cells[i + 1]) - frame.originX) * scale,
        (hex.centerY(cells[i + 1]) - frame.originY) * scale,
        radius * scale,
        1.02,
      );
    }
    ctx.clip();
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  return {
    canvas,
    width: frame.width,
    height: frame.height,
    originX: frame.originX,
    originY: frame.originY,
  };
}

/** 在 ctx 的世界坐标 (ox, oy) 处铺整张地面层。bounds 可含地图外的非城池区。 */
export function drawGroundBase(ctx, map, layout, terrainAt, bounds) {
  if (!map || !layout || !layout.hex || !layout.radius) return;
  const area = bounds || mapBounds(map);
  const alignWorld = !!layout.alignWorldPattern;
  // cacheToken 只覆盖这块范围。编辑器逐格涂抹时不必把整张地图的地形串拼进缓存键。
  const key = layout.cacheToken != null
    ? ['tok', layout.cacheToken, layout.radius, area.minX, area.minY, area.maxX, area.maxY, terrainAssetVersion(), alignWorld ? 1 : 0].join(';')
    : cacheKey(map, layout.radius, area);
  if (!cache || cache.key !== key) {
    cache = buildGroundLayer(map, layout.hex, layout.radius, terrainAt, area, alignWorld);
    if (!cache && bounds && layout.cacheToken == null) {
      cache = buildGroundLayer(map, layout.hex, layout.radius, terrainAt, mapBounds(map), alignWorld);
      if (cache) cache.key = key;
    }
    if (cache) cache.key = key;
  }
  if (!cache) return;
  ctx.drawImage(
    cache.canvas,
    layout.ox + (cache.originX || 0),
    layout.oy + (cache.originY || 0),
    cache.width,
    cache.height,
  );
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
