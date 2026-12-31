/** 地图背景默认按窗口宽度整张铺开，比例不变。地图更大或镜头缩小时，背景至少盖住地图和看得见的范围。wild 只露出城外格子；full 整张贴上并藏起城外格子。 */

import {
  backgroundSheetCacheLimit,
  backgroundSheetPixelBudget,
  canvasMaxSide,
  isMobileCanvasBudget,
  releaseCanvas,
} from './canvasBudget.js';
import { traceHex } from './hex.js';

const URL_RE = /^\/assets\/map\/backgrounds\/[a-z0-9-]+\.(png|jpg|webp)$/;

const images = new Map();
const loadListeners = new Set();

export function backgroundModeOf(raw) {
  const mode = String(raw || '');
  return mode === 'wild' || mode === 'full' ? mode : '';
}

export function mapBackgroundUrl(map) {
  const file = String(map && map.background || '');
  if (!URL_RE.test(file)) return '';
  const stamp = map.backgroundStamp || map.updatedAt || '';
  return stamp ? `${file}?v=${encodeURIComponent(stamp)}` : file;
}

/** 这一格要不要露出背景。wild 只盖住城池以外，full 盖住整张地图。 */
export function backgroundCoversCell(map, x, y, isCity) {
  const mode = backgroundModeOf(map && map.backgroundMode);
  if (!mode || !map || !map.background) return false;
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return false;
  if (mode === 'full') return true;
  return !isCity(x, y);
}

/** 城外不再画地形。整张图模式连地图外面的非城池区也不铺地形。 */
export function terrainHiddenByBackground(map, x, y, isCity) {
  const mode = backgroundModeOf(map && map.backgroundMode);
  if (!mode || !map || !map.background) return false;
  const outside = x < 0 || y < 0 || x >= map.width || y >= map.height;
  if (mode === 'full') return outside || !isCity(x, y);
  if (outside) return false;
  return !isCity(x, y);
}

/** 整张图作为地图背景时，城池以外的格子整格不画。 */
export function cellHiddenByBackground(map, x, y, isCity) {
  return backgroundModeOf(map && map.backgroundMode) === 'full'
    && terrainHiddenByBackground(map, x, y, isCity);
}

export function onMapBackgroundLoad(fn) {
  loadListeners.add(fn);
}

export function mapBackgroundImage(map) {
  return readyImage(mapBackgroundUrl(map));
}

function readyImage(src) {
  if (!src) return null;
  let row = images.get(src);
  if (!row) {
    const img = new Image();
    row = { img, ready: false };
    img.onload = () => {
      row.ready = true;
      for (const fn of loadListeners) fn(src);
    };
    img.onerror = () => {
      row.ready = false;
    };
    img.src = src;
    if (img.complete && img.naturalWidth) row.ready = true;
    images.set(src, row);
  }
  return row.ready ? row.img : null;
}

function mapFrame(hex, width, height) {
  let originX = Infinity;
  let right = -Infinity;
  const maxX = Math.max(0, width - 1);
  const maxY = Math.max(0, height - 1);
  for (let y = 0; y <= maxY; y += 1) {
    originX = Math.min(originX, hex.centerX(0, y) - hex.hexW / 2);
    right = Math.max(right, hex.centerX(maxX, y) + hex.hexW / 2);
  }
  const originY = hex.centerY(0) - hex.radius;
  const bottom = hex.centerY(maxY) + hex.radius;
  return {
    originX,
    originY,
    width: Math.max(1, right - originX),
    height: Math.max(1, bottom - originY),
  };
}

/** 按原图像素居中画到地图上，不放大也不缩小。 */
function drawImageNative(ctx, image, frame) {
  const iw = image.naturalWidth || image.width;
  const ih = image.naturalHeight || image.height;
  if (!iw || !ih) return;
  ctx.drawImage(image, frame.originX + (frame.width - iw) / 2, frame.originY + (frame.height - ih) / 2);
}

/** 把背景图铺进当前画布。cells 有值时只画这几格，编辑器分块用。 */
export function paintMapBackground(ctx, map, hex, radius, image, cells, isCity) {
  if (!ctx || !map || !hex || !image) return;
  const mode = backgroundModeOf(map.backgroundMode);
  if (!mode) return;
  const frame = mapFrame(hex, map.width, map.height);
  if (mode === 'full') {
    drawImageNative(ctx, image, frame);
    return;
  }
  ctx.save();
  ctx.beginPath();
  let any = false;
  const list = cells || null;
  if (list) {
    for (const cell of list) {
      if (!backgroundCoversCell(map, cell.x, cell.y, isCity)) continue;
      traceHex(ctx, hex.centerX(cell.x, cell.y), hex.centerY(cell.y), radius, 1.02);
      any = true;
    }
  } else {
    for (let y = 0; y < map.height; y += 1) {
      for (let x = 0; x < map.width; x += 1) {
        if (!backgroundCoversCell(map, x, y, isCity)) continue;
        traceHex(ctx, hex.centerX(x, y), hex.centerY(y), radius, 1.02);
        any = true;
      }
    }
  }
  if (!any) {
    ctx.restore();
    return;
  }
  ctx.clip();
  drawImageNative(ctx, image, frame);
  ctx.restore();
}

/** 背景在地图坐标里的宽度。默认铺满窗口；地图更大或镜头缩小后，至少盖住地图和当前看得见的范围。 */
export function backgroundWorldWidth(viewW, boxW, scale) {
  const view = Number(viewW) > 0 ? Number(viewW) : 0;
  const box = Number(boxW) > 0 ? Number(boxW) : 0;
  const safeScale = Number(scale) > 0 ? Number(scale) : 1;
  const visible = view > 0 ? view / safeScale : 0;
  return Math.max(view, box, visible, 1);
}

/** 镜头倍率对应的背景档。过渡中用更高一档，这样是在缩小一张更清晰的图，而不是把小图拉大。 */
export function backgroundZoomLevel(scale) {
  const value = Number(scale) || 1;
  if (value <= 1) return 1;
  if (value <= 2) return 2;
  return 4;
}

const levelSheets = new Map();

function fitSheetSize(width, height, maxPixels, maxSide) {
  let targetW = Math.max(1, width);
  let targetH = Math.max(1, height);
  const side = Math.max(1, Number(maxSide) || targetW);
  if (targetW > side || targetH > side) {
    const k = Math.min(side / targetW, side / targetH);
    targetW = Math.max(1, Math.floor(targetW * k));
    targetH = Math.max(1, Math.floor(targetH * k));
  }
  if (targetW * targetH > maxPixels) {
    const k = Math.sqrt(maxPixels / (targetW * targetH));
    targetW = Math.max(1, Math.floor(targetW * k));
    targetH = Math.max(1, Math.floor(targetH * k));
  }
  return { width: targetW, height: targetH };
}

/** 背景专用图的目标像素。先按窗口和倍率放大，再压进当前设备的画布预算。 */
export function backgroundSheetTargetSize(iw, ih, level, viewW, dpr, maxPixels, maxSide = 8192) {
  const srcW = Math.max(1, Number(iw) || 1);
  const srcH = Math.max(1, Number(ih) || 1);
  let targetW = Math.max(1, Math.round((viewW || srcW) * level * (dpr || 1)));
  let targetH = Math.max(1, Math.round(targetW * srcH / srcW));
  ({ width: targetW, height: targetH } = fitSheetSize(targetW, targetH, maxPixels, maxSide));
  targetW = Math.ceil(targetW / 32) * 32;
  targetH = Math.max(1, Math.round(targetW * srcH / srcW));
  return fitSheetSize(targetW, targetH, maxPixels, maxSide);
}

/** 电脑放大时另做更清晰的背景图。手机直接用原图，避免开局再铺一张六百万像素画布。 */
export function shouldUpsampleBackgroundSheet({
  mobile = isMobileCanvasBudget(),
  level = 1,
} = {}) {
  if (mobile) return false;
  return Number(level) > 1;
}

/** 按缩放档做一张专用背景。最大档的像素和画面一样多，贴上去时不用再放大。 */
function backgroundSheet(image, src, level, viewW, dpr) {
  const iw = image.naturalWidth || image.width;
  const ih = image.naturalHeight || image.height;
  const maxPixels = backgroundSheetPixelBudget();
  const maxSide = canvasMaxSide();
  const size = backgroundSheetTargetSize(iw, ih, level, viewW, dpr, maxPixels, maxSide);
  const targetW = size.width;
  const targetH = size.height;
  if (!shouldUpsampleBackgroundSheet({ level }) || targetW <= iw + 1 || typeof document === 'undefined') return image;
  const key = `${src}|${level}|${targetW}x${targetH}`;
  const cached = levelSheets.get(key);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const g = canvas.getContext('2d');
  if (!g) {
    releaseCanvas(canvas);
    return image;
  }
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  let source = image;
  let sw = iw;
  let sh = ih;
  let owned = null;
  while (sw * 2 <= targetW && sh * 2 <= targetH) {
    const stepW = sw * 2;
    const stepH = sh * 2;
    if (stepW * stepH > maxPixels || stepW > maxSide || stepH > maxSide) break;
    const step = document.createElement('canvas');
    step.width = stepW;
    step.height = stepH;
    const sg = step.getContext('2d');
    if (!sg) {
      releaseCanvas(step);
      break;
    }
    sg.imageSmoothingEnabled = true;
    sg.imageSmoothingQuality = 'high';
    sg.drawImage(source, 0, 0, step.width, step.height);
    if (owned) releaseCanvas(owned);
    owned = step;
    source = step;
    sw = step.width;
    sh = step.height;
  }
  g.drawImage(source, 0, 0, targetW, targetH);
  if (owned) releaseCanvas(owned);
  levelSheets.set(key, canvas);
  const keep = backgroundSheetCacheLimit();
  while (levelSheets.size > keep) {
    const oldest = levelSheets.keys().next().value;
    const stale = levelSheets.get(oldest);
    levelSheets.delete(oldest);
    releaseCanvas(stale);
  }
  return canvas;
}

/** 离开对局后丢掉背景专用图，大厅不再留着对局里放大过的画布。 */
export function releaseBackgroundSheets() {
  for (const canvas of levelSheets.values()) releaseCanvas(canvas);
  levelSheets.clear();
}

/** 游戏画面用。默认把整张图的宽度铺满窗口，比例不变。放大时换用该档的背景图，不再把小图拉糊。 */
export function drawMapBackground(ctx, map, layout, isCity, view) {
  const mode = backgroundModeOf(map && map.backgroundMode);
  const src = mapBackgroundUrl(map);
  if (!mode || !src || !layout || !layout.hex || !layout.radius) return;
  const image = readyImage(src);
  if (!image) return;
  const frame = mapFrame(layout.hex, map.width, map.height);
  const iw = image.naturalWidth || image.width;
  const ih = image.naturalHeight || image.height;
  if (!iw || !ih) return;
  const scale = view && view.scale ? view.scale : 1;
  const dpr = view && view.dpr ? view.dpr : 1;
  const panX = view ? view.panX || 0 : 0;
  const panY = view ? view.panY || 0 : 0;
  const canvasW = ctx.canvas && ctx.canvas.width ? ctx.canvas.width : 0;
  const canvasH = ctx.canvas && ctx.canvas.height ? ctx.canvas.height : 0;
  const viewW = canvasW / dpr;
  const viewH = canvasH / dpr;
  const boxX = layout.boxX != null ? layout.boxX : layout.ox + frame.originX;
  const boxY = layout.boxY != null ? layout.boxY : layout.oy + frame.originY;
  const boxW = layout.boxW != null ? layout.boxW : frame.width;
  const boxH = layout.boxH != null ? layout.boxH : frame.height;
  const worldW = backgroundWorldWidth(viewW, boxW, scale);
  const fit = iw > 0 ? worldW / iw : 1;
  const worldH = ih * fit;
  const worldX = boxX + (boxW - worldW) / 2;
  const worldY = boxY + (boxH - worldH) / 2;
  const left = (0 - panX) / scale;
  const top = (0 - panY) / scale;
  const right = ((viewW || worldW) - panX) / scale;
  const bottom = ((viewH || worldH) - panY) / scale;
  const level = backgroundZoomLevel(scale);
  const sheetViewW = Math.max(viewW || 0, worldW * Math.min(scale, 1));
  const sheet = backgroundSheet(image, src, level, sheetViewW, dpr);
  const sheetW = sheet.naturalWidth || sheet.width;
  const sheetH = sheet.naturalHeight || sheet.height;
  if (!sheetW || !sheetH || worldW <= 0 || worldH <= 0) return;
  const u0 = Math.max(0, (left - worldX) / worldW);
  const v0 = Math.max(0, (top - worldY) / worldH);
  const u1 = Math.min(1, (right - worldX) / worldW);
  const v1 = Math.min(1, (bottom - worldY) / worldH);
  if (u1 <= u0 || v1 <= v0) return;
  const srcX = Math.max(0, Math.floor(u0 * sheetW));
  const srcY = Math.max(0, Math.floor(v0 * sheetH));
  const srcR = Math.min(sheetW, Math.ceil(u1 * sheetW));
  const srcB = Math.min(sheetH, Math.ceil(v1 * sheetH));
  const sw = srcR - srcX;
  const sh = srcB - srcY;
  if (sw <= 0 || sh <= 0) return;
  const originX = worldX * scale * dpr + panX * dpr;
  const originY = worldY * scale * dpr + panY * dpr;
  const dx = Math.round(originX + (srcX / sheetW) * worldW * scale * dpr);
  const dy = Math.round(originY + (srcY / sheetH) * worldH * scale * dpr);
  const dw = Math.round(originX + (srcR / sheetW) * worldW * scale * dpr) - dx;
  const dh = Math.round(originY + (srcB / sheetH) * worldH * scale * dpr) - dy;
  if (dw <= 0 || dh <= 0) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const pixelRatio = dw / sw;
  ctx.imageSmoothingEnabled = pixelRatio < 0.98 || pixelRatio > 1.02;
  if (ctx.imageSmoothingEnabled) ctx.imageSmoothingQuality = 'high';
  if (mode === 'wild') {
    const { hex, radius } = layout;
    ctx.beginPath();
    let any = false;
    for (let y = 0; y < map.height; y += 1) {
      for (let x = 0; x < map.width; x += 1) {
        if (isCity(x, y)) continue;
        const cx = (layout.ox + hex.centerX(x, y)) * scale * dpr + panX * dpr;
        const cy = (layout.oy + hex.centerY(y)) * scale * dpr + panY * dpr;
        traceHex(ctx, cx, cy, radius * scale * dpr, 1.02);
        any = true;
      }
    }
    if (!any) {
      ctx.restore();
      return;
    }
    ctx.clip();
  }
  ctx.drawImage(sheet, srcX, srcY, sw, sh, dx, dy, dw, dh);
  ctx.restore();
}
