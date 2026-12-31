/**
 * 新地面层绘制：地面材质按同类格子合并后连续平铺，自然特征再按行叠在上面。
 * 游戏前端和管理后台共用这里的实现。
 */
import { canvasMaxSide, isMobileCanvasBudget, releaseCanvas, terrainCachePixelBudget } from './canvasBudget.js';
import { DECOR_EMPTY, decorCodeAt, decorImage, decorImageVersion, drawDecorSprite } from './decor.js';
import { SQRT3, traceHex } from './hex.js';
import {
  featureImage,
  groundImage,
  hillImagesFor,
  mountainImagesFor,
  terrainAssetVersion,
  terrainOf,
} from './terrain.js';

export const TERRAIN_BASE_CACHE_SCALE = 2;
const CACHE_SCALE = TERRAIN_BASE_CACHE_SCALE;
const TILE_HEXES = 2.4;
const DETAIL_PAD_RATIO = 0.5;
/** 手机半屏余量会把窗口缓存抬到四百万像素以上，预算再对半缩小后地形发糊。 */
const MOBILE_DETAIL_PAD_RATIO = 0.25;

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
let detailGround = null;
let detailGroundCanvas = null;
let lastTerrainView = null;

/** 离开对局后丢掉地形缓存，避免大厅还占着大画布把 iPhone 页面挤掉。 */
export function releaseMatchGroundCaches() {
  cache = null;
  detailGround = null;
  lastTerrainView = null;
  releaseCanvas(groundCanvas);
  releaseCanvas(detailGroundCanvas);
  for (const slot of [featureSlot, decorSlot, detailFeatureSlot, detailDecorSlot]) {
    slot.cache = null;
    releaseCanvas(slot.canvas);
  }
}

export function terrainDetailScale(cameraScale, dpr) {
  const scale = Number(cameraScale) > 0 ? Number(cameraScale) : 1;
  const ratio = Number(dpr) > 0 ? Number(dpr) : 1;
  return scale * ratio;
}

export function terrainNeedsDetailCache(cameraScale, dpr) {
  return terrainDetailScale(cameraScale, dpr) > TERRAIN_BASE_CACHE_SCALE + 0.001;
}

/** 手机只缓存当前窗口。整张地图按六边形半径放大后，开局会再铺一张近八百万像素的底图。 */
export function terrainUsesViewportCache(cameraScale, dpr, mobile = isMobileCanvasBudget()) {
  if (mobile) return true;
  return terrainNeedsDetailCache(cameraScale, dpr);
}

export function viewWorldRect(panX, panY, scale, viewW, viewH) {
  const safeScale = Number(scale) > 0 ? Number(scale) : 1;
  return {
    x0: (0 - (Number(panX) || 0)) / safeScale,
    y0: (0 - (Number(panY) || 0)) / safeScale,
    x1: ((Number(viewW) || 0) - (Number(panX) || 0)) / safeScale,
    y1: ((Number(viewH) || 0) - (Number(panY) || 0)) / safeScale,
  };
}

export function viewportCachePadding(viewW, viewH, scale, mobile = isMobileCanvasBudget()) {
  const safeScale = Number(scale) > 0 ? Number(scale) : 1;
  const ratio = mobile ? MOBILE_DETAIL_PAD_RATIO : DETAIL_PAD_RATIO;
  return {
    x: ((Number(viewW) || 0) * ratio) / safeScale,
    y: ((Number(viewH) || 0) * ratio) / safeScale,
  };
}

export function padWorldRect(rect, padX, padY) {
  return {
    x0: rect.x0 - padX,
    y0: rect.y0 - padY,
    x1: rect.x1 + padX,
    y1: rect.y1 + padY,
  };
}

export function rectContains(outer, inner) {
  return !!outer && !!inner
    && inner.x0 >= outer.x0
    && inner.y0 >= outer.y0
    && inner.x1 <= outer.x1
    && inner.y1 <= outer.y1;
}

/** 地面图案相位。分块缓存换原点后，同一世界坐标仍采到同一纹理。 */
export function groundPatternPhase(frameOrigin, scale, options = {}) {
  const origin = Number(frameOrigin) || 0;
  const safeScale = Number(scale) || 0;
  if (options.patternOrigin != null) return (Number(options.patternOrigin) - origin) * safeScale;
  if (options.alignWorld) return -origin * safeScale;
  return 0;
}

export function shouldRebuildDetailCache({ settled, neededScale, cacheScale, cacheRect, viewRect } = {}) {
  if (!settled) return false;
  if (!(Number(cacheScale) > 0) || Math.abs(Number(cacheScale) - Number(neededScale)) > 0.001) return true;
  return !rectContains(cacheRect, viewRect);
}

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
    map.background || '',
    map.backgroundMode || '',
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

function takeDetailGroundCanvas(width, height) {
  if (!detailGroundCanvas) detailGroundCanvas = document.createElement('canvas');
  if (detailGroundCanvas.width !== width) detailGroundCanvas.width = width;
  if (detailGroundCanvas.height !== height) detailGroundCanvas.height = height;
  const ctx = detailGroundCanvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return { canvas: detailGroundCanvas, ctx };
}

export function fitTerrainCacheScale(frame, wanted, {
  maxPixels = terrainCachePixelBudget(),
  maxSide = canvasMaxSide(),
} = {}) {
  const wantedScale = Number(wanted) || CACHE_SCALE;
  const minScale = Math.min(0.2, Math.max(0.02, wantedScale));
  let scale = Math.max(minScale, wantedScale);
  let width = Math.ceil(frame.width * scale);
  let height = Math.ceil(frame.height * scale);
  const side = Math.max(1, Number(maxSide) || width);
  const pixels = Math.max(1, Number(maxPixels) || width * height);
  if (width > side || height > side) {
    scale *= Math.min(side / width, side / height);
    width = Math.ceil(frame.width * scale);
    height = Math.ceil(frame.height * scale);
  }
  if (width * height > pixels) {
    scale *= Math.sqrt(pixels / (width * height));
    width = Math.ceil(frame.width * scale);
    height = Math.ceil(frame.height * scale);
  }
  while (scale > minScale && (width * height > pixels || width > side || height > side)) {
    scale *= 0.98;
    width = Math.ceil(frame.width * scale);
    height = Math.ceil(frame.height * scale);
  }
  if (width < 1 || height < 1 || width * height > pixels || width > side || height > side) return null;
  return { scale, width, height };
}

function fitCacheScale(frame, wanted) {
  return fitTerrainCacheScale(frame, wanted);
}

function cellBoundsForWorld(hex, rect, radius) {
  const minY = Math.floor((rect.y0 - radius * 2.4) / hex.rowStep) - 1;
  const maxY = Math.ceil((rect.y1 + radius) / hex.rowStep) + 1;
  let minX = Infinity;
  let maxX = -Infinity;
  for (const y of [minY, minY + 1, maxY - 1, maxY]) {
    const shift = Math.abs(y) % 2 === 1 ? hex.colStep / 2 : 0;
    minX = Math.min(minX, Math.floor((rect.x0 - shift) / hex.colStep) - 2);
    maxX = Math.max(maxX, Math.ceil((rect.x1 - shift) / hex.colStep) + 2);
  }
  return { minX, minY, maxX, maxY };
}

/** 当前镜头盖住的格子。ox/oy 是六边形坐标落到画布上的偏移。 */
export function paintHexBounds(hex, ox, oy, view) {
  if (!hex) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  const rect = viewWorldRect(
    view && view.panX,
    view && view.panY,
    view && view.scale,
    view && view.viewW,
    view && view.viewH,
  );
  return cellBoundsForWorld(hex, {
    x0: rect.x0 - (Number(ox) || 0),
    y0: rect.y0 - (Number(oy) || 0),
    x1: rect.x1 - (Number(ox) || 0),
    y1: rect.y1 - (Number(oy) || 0),
  }, hex.radius);
}

function intersectBounds(a, b) {
  if (!a) return b;
  if (!b) return a;
  return {
    minX: Math.max(a.minX, b.minX),
    minY: Math.max(a.minY, b.minY),
    maxX: Math.min(a.maxX, b.maxX),
    maxY: Math.min(a.maxY, b.maxY),
  };
}

function terrainViewState(layout) {
  const view = layout && layout.terrainView;
  if (!view) return null;
  lastTerrainView = view;
  const viewRect = viewWorldRect(view.panX, view.panY, view.scale, view.viewW, view.viewH);
  const neededScale = terrainDetailScale(view.scale, view.dpr);
  return { view, viewRect, neededScale };
}

function detailCacheRect(view) {
  const viewRect = viewWorldRect(view.panX, view.panY, view.scale, view.viewW, view.viewH);
  const pad = viewportCachePadding(view.viewW, view.viewH, view.scale);
  return padWorldRect(viewRect, pad.x, pad.y);
}

function buildGroundLayer(map, hex, radius, terrainAt, bounds, alignWorld, options = {}) {
  const frame = options.frame || layerFrame(hex, bounds);
  const fitted = fitCacheScale(frame, options.scale || CACHE_SCALE);
  if (!fitted) return null;
  const { scale, width, height } = fitted;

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

  const taken = options.detail ? takeDetailGroundCanvas(width, height) : takeGroundCanvas(width, height);
  const canvas = taken.canvas;
  const ctx = taken.ctx;
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const tile = hex.colStep * scale * TILE_HEXES;
  for (const [groundId, cells] of groups) {
    const img = groundImage(groundId);
    if (!img) continue;
    const pattern = ctx.createPattern(img, 'repeat');
    if (!pattern) continue;
    if (typeof pattern.setTransform === 'function') {
      const s = tile / img.width;
      // 分块绘制时图案要按世界坐标对齐，相邻块的纹理才接得上
      const phaseX = groundPatternPhase(frame.originX, scale, {
        patternOrigin: options.patternOriginX,
        alignWorld,
      });
      const phaseY = groundPatternPhase(frame.originY, scale, {
        patternOrigin: options.patternOriginY,
        alignWorld,
      });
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
    scale,
    rect: {
      x0: frame.originX,
      y0: frame.originY,
      x1: frame.originX + frame.width,
      y1: frame.originY + frame.height,
    },
  };
}

function blitLayer(ctx, layer, layout) {
  if (!layer || !layer.canvas) return;
  ctx.drawImage(
    layer.canvas,
    layout.ox + (layer.originX || 0),
    layout.oy + (layer.originY || 0),
    layer.width,
    layer.height,
  );
}

function ensureFullGround(map, layout, terrainAt, bounds) {
  const area = bounds || mapBounds(map);
  const alignWorld = !!layout.alignWorldPattern;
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
  return cache;
}

function ensureDetailGround(map, layout, terrainAt, bounds, state) {
  const view = state.view;
  const cacheRect = detailCacheRect(view);
  const hexRect = {
    x0: cacheRect.x0 - layout.ox,
    y0: cacheRect.y0 - layout.oy,
    x1: cacheRect.x1 - layout.ox,
    y1: cacheRect.y1 - layout.oy,
  };
  const viewHex = {
    x0: state.viewRect.x0 - layout.ox,
    y0: state.viewRect.y0 - layout.oy,
    x1: state.viewRect.x1 - layout.ox,
    y1: state.viewRect.y1 - layout.oy,
  };
  const key = `${cacheKey(map, layout.radius, bounds || mapBounds(map))}|${state.neededScale}`;
  const rebuild = shouldRebuildDetailCache({
    settled: !!view.settled,
    neededScale: state.neededScale,
    cacheScale: detailGround && detailGround.scale,
    cacheRect: detailGround && detailGround.viewRect,
    viewRect: state.viewRect,
  }) || (!!view.settled && (!detailGround || detailGround.key !== key));
  if (!rebuild) return detailGround;
  const area = cellBoundsForWorld(layout.hex, hexRect, layout.radius);
  if (!area || area.maxX < area.minX || area.maxY < area.minY) return detailGround;
  const fullFrame = layerFrame(layout.hex, bounds || mapBounds(map));
  const frame = {
    originX: hexRect.x0,
    originY: hexRect.y0,
    width: Math.max(1, hexRect.x1 - hexRect.x0),
    height: Math.max(1, hexRect.y1 - hexRect.y0),
  };
  const built = buildGroundLayer(map, layout.hex, layout.radius, terrainAt, area, true, {
    detail: true,
    scale: state.neededScale,
    frame,
    patternOriginX: fullFrame.originX,
    patternOriginY: fullFrame.originY,
  });
  if (!built) return detailGround;
  detailGround = {
    ...built,
    key,
    viewRect: cacheRect,
    hexViewRect: viewHex,
  };
  return detailGround;
}

/** 在 ctx 的世界坐标 (ox, oy) 处铺整张地面层。bounds 可含地图外的非城池区。 */
export function drawGroundBase(ctx, map, layout, terrainAt, bounds) {
  if (!map || !layout || !layout.hex || !layout.radius) return;
  const state = terrainViewState(layout);
  if (state && (terrainUsesViewportCache(state.view.scale, state.view.dpr) || (detailGround && !state.view.settled))) {
    const detail = ensureDetailGround(map, layout, terrainAt, bounds, state);
    if (detail && detail.canvas && (state.view.settled || rectContains(detail.viewRect, state.viewRect))) {
      blitLayer(ctx, detail, layout);
      return;
    }
  }
  blitLayer(ctx, ensureFullGround(map, layout, terrainAt, bounds), layout);
}

function coverFrame(hex, bounds, radius) {
  const base = layerFrame(hex, bounds);
  const padX = hex.hexW * 0.45;
  const padTop = radius * 1.2;
  const padBottom = radius * 0.25;
  return {
    originX: base.originX - padX,
    originY: base.originY - padTop,
    width: base.width + padX * 2,
    height: base.height + padTop + padBottom,
  };
}

function createLayerSlot() {
  return { cache: null, canvas: null };
}

const featureSlot = createLayerSlot();
const decorSlot = createLayerSlot();
const detailFeatureSlot = createLayerSlot();
const detailDecorSlot = createLayerSlot();

function takeLayerCanvas(slot, width, height) {
  if (!slot.canvas) slot.canvas = document.createElement('canvas');
  if (slot.canvas.width !== width) slot.canvas.width = width;
  if (slot.canvas.height !== height) slot.canvas.height = height;
  const ctx = slot.canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return { canvas: slot.canvas, ctx };
}

function buildScaledLayer(slot, hex, radius, bounds, paint, options = {}) {
  const frame = options.frame || coverFrame(hex, bounds, radius);
  const fitted = fitCacheScale(frame, options.scale || CACHE_SCALE);
  if (!fitted) return null;
  const { scale, width, height } = fitted;
  const taken = takeLayerCanvas(slot, width, height);
  if (!taken.ctx) return null;
  taken.ctx.imageSmoothingEnabled = true;
  taken.ctx.imageSmoothingQuality = 'high';
  taken.ctx.setTransform(scale, 0, 0, scale, -frame.originX * scale, -frame.originY * scale);
  paint(taken.ctx);
  taken.ctx.setTransform(1, 0, 0, 1, 0, 0);
  return {
    canvas: taken.canvas,
    width: frame.width,
    height: frame.height,
    originX: frame.originX,
    originY: frame.originY,
    scale,
  };
}

function drawScaledLayer(slot, ctx, layout, area, key, paint) {
  if (!ctx || !layout || !layout.hex || !layout.radius || !area) return false;
  if (!slot.cache || slot.cache.key !== key) {
    const built = buildScaledLayer(slot, layout.hex, layout.radius, area, paint);
    slot.cache = built ? { ...built, key } : { key, canvas: null };
  }
  const layer = slot.cache;
  if (!layer || !layer.canvas) return false;
  blitLayer(ctx, layer, layout);
  return true;
}

function drawDetailScaledLayer(slot, ctx, layout, bounds, key, paint, state) {
  const view = state.view;
  const cacheRect = detailCacheRect(view);
  const rebuild = shouldRebuildDetailCache({
    settled: !!view.settled,
    neededScale: state.neededScale,
    cacheScale: slot.cache && slot.cache.scale,
    cacheRect: slot.cache && slot.cache.viewRect,
    viewRect: state.viewRect,
  }) || (!!view.settled && (!slot.cache || slot.cache.key !== key));
  if (rebuild) {
    const hexRect = {
      x0: cacheRect.x0 - layout.ox,
      y0: cacheRect.y0 - layout.oy,
      x1: cacheRect.x1 - layout.ox,
      y1: cacheRect.y1 - layout.oy,
    };
    const area = cellBoundsForWorld(layout.hex, hexRect, layout.radius);
    if (area && area.maxX >= area.minX && area.maxY >= area.minY) {
      const frame = coverFrame(layout.hex, area, layout.radius);
      const built = buildScaledLayer(slot, layout.hex, layout.radius, area, (layer) => paint(layer, area), {
        scale: state.neededScale,
        frame,
      });
      slot.cache = built ? { ...built, key, viewRect: cacheRect } : { key, canvas: null, viewRect: cacheRect, scale: 0 };
    }
  }
  const layer = slot.cache;
  if (!layer || !layer.canvas) return false;
  if (!view.settled && !rectContains(layer.viewRect, state.viewRect)) return false;
  blitLayer(ctx, layer, layout);
  return true;
}

function areaKey(map, radius, area, version, rows) {
  return [
    map.id || map.name || '',
    map.width,
    map.height,
    radius,
    version,
    area.minX,
    area.minY,
    area.maxX,
    area.maxY,
    rows,
  ].join(';');
}

/** 自然特征整张缓存。山和树高出格子，画布比地面多留一圈，避免顶行被切掉。 */
export function drawFeatureCover(ctx, map, layout, terrainAt, bounds) {
  if (!map || !layout) return false;
  const area = bounds || mapBounds(map);
  const key = areaKey(
    map,
    layout.radius,
    area,
    terrainAssetVersion(),
    `${(map.terrain || []).join('|')};${(map.grid || []).join('|')};${map.wildTerrain || ''};${map.background || ''};${map.backgroundMode || ''}`,
  );
  const paint = (layer, paintArea) => {
    for (let y = paintArea.minY; y <= paintArea.maxY; y += 1) {
      for (let x = paintArea.minX; x <= paintArea.maxX; x += 1) {
        drawNaturalFeature(
          layer,
          terrainAt(x, y),
          layout.hex.centerX(x, y),
          layout.hex.centerY(y),
          layout.radius,
          x,
          y,
        );
      }
    }
  };
  const state = terrainViewState(layout);
  if (state && (terrainUsesViewportCache(state.view.scale, state.view.dpr) || (detailFeatureSlot.cache && detailFeatureSlot.cache.canvas && !state.view.settled))) {
    if (drawDetailScaledLayer(detailFeatureSlot, ctx, layout, area, `${key}|detail|${state.neededScale}`, paint, state)) {
      return true;
    }
  }
  return drawScaledLayer(featureSlot, ctx, layout, area, key, (layer) => paint(layer, area));
}

/** 地图装饰整张缓存。等级标志和封地图标不在这里，它们会随城池或损毁变化。 */
export function drawDecorCover(ctx, map, layout, bounds, keep) {
  if (!map || !layout) return false;
  const area = bounds || mapBounds(map);
  const rows = map.decor || [];
  const key = areaKey(
    map,
    layout.radius,
    area,
    decorImageVersion(),
    `${rows.join('|')};${map.backgroundMode || ''};${keep ? (map.grid || []).join('|') : ''}`,
  );
  const paint = (layer, paintArea) => {
    for (let y = paintArea.minY; y <= paintArea.maxY; y += 1) {
      if (y < 0 || y >= map.height) continue;
      const row = rows[y] || '';
      for (let x = paintArea.minX; x <= paintArea.maxX; x += 1) {
        if (x < 0 || x >= map.width) continue;
        if (keep && !keep(x, y)) continue;
        const code = decorCodeAt(row, x);
        if (code === DECOR_EMPTY) continue;
        const img = decorImage(code);
        if (!img) continue;
        drawDecorSprite(
          layer,
          img,
          layout.hex.centerX(x, y),
          layout.hex.centerY(y),
          layout.radius,
          code,
        );
      }
    }
  };
  const state = terrainViewState(layout);
  if (state && (terrainUsesViewportCache(state.view.scale, state.view.dpr) || (detailDecorSlot.cache && detailDecorSlot.cache.canvas && !state.view.settled))) {
    if (drawDetailScaledLayer(detailDecorSlot, ctx, layout, area, `${key}|detail|${state.neededScale}`, paint, state)) {
      return true;
    }
  }
  return drawScaledLayer(decorSlot, ctx, layout, area, key, (layer) => paint(layer, area));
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
