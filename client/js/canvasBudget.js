/** 画布像素预算。iPhone 开局会按最大缩放做背景图和地形缓存，超限时 Safari 会丢掉画布甚至杀掉页面。 */

/** iOS 17 及更早：单张画布最多 4096×4096。 */
export const IOS_CANVAS_MAX_PIXELS = 16_777_216;
export const IOS_CANVAS_MAX_SIDE = 4096;
export const DESKTOP_CANVAS_MAX_SIDE = 8192;

export const DESKTOP_SHEET_MAX_PIXELS = 24_000_000;
/** 手机默认最大缩放时，背景专用图按屏幕裁切即可，不必做成整张放大图。 */
export const MOBILE_SHEET_MAX_PIXELS = 6_000_000;

export const DESKTOP_CACHE_MAX_PIXELS = 18_000_000;
export const MOBILE_CACHE_MAX_PIXELS = 8_000_000;

export function isIosCanvasDevice(nav = typeof navigator === 'undefined' ? null : navigator) {
  if (!nav) return false;
  const ua = String(nav.userAgent || '');
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  return nav.platform === 'MacIntel' && Number(nav.maxTouchPoints) > 1;
}

export function isMobileCanvasBudget(
  doc = typeof document === 'undefined' ? null : document,
  nav = typeof navigator === 'undefined' ? null : navigator,
) {
  if (isIosCanvasDevice(nav)) return true;
  return !!(doc && typeof doc.getElementById === 'function' && doc.getElementById('mobileStage'));
}

export function backgroundSheetPixelBudget({
  mobile = isMobileCanvasBudget(),
  ios = isIosCanvasDevice(),
} = {}) {
  if (ios || mobile) return MOBILE_SHEET_MAX_PIXELS;
  return DESKTOP_SHEET_MAX_PIXELS;
}

export function terrainCachePixelBudget({
  mobile = isMobileCanvasBudget(),
  ios = isIosCanvasDevice(),
} = {}) {
  if (ios || mobile) return MOBILE_CACHE_MAX_PIXELS;
  return DESKTOP_CACHE_MAX_PIXELS;
}

export function canvasMaxSide({
  ios = isIosCanvasDevice(),
} = {}) {
  return ios ? IOS_CANVAS_MAX_SIDE : DESKTOP_CANVAS_MAX_SIDE;
}

/** 把画布像素压进设备边长和面积上限，避免 iPhone 直接丢掉画布。 */
export function clampCanvasSize(width, height, {
  maxSide = canvasMaxSide(),
  maxPixels = IOS_CANVAS_MAX_PIXELS,
} = {}) {
  let targetW = Math.max(1, Math.floor(Number(width) || 1));
  let targetH = Math.max(1, Math.floor(Number(height) || 1));
  const side = Math.max(1, Number(maxSide) || targetW);
  if (targetW > side || targetH > side) {
    const k = Math.min(side / targetW, side / targetH);
    targetW = Math.max(1, Math.floor(targetW * k));
    targetH = Math.max(1, Math.floor(targetH * k));
  }
  const pixels = Math.max(1, Number(maxPixels) || targetW * targetH);
  if (targetW * targetH > pixels) {
    const k = Math.sqrt(pixels / (targetW * targetH));
    targetW = Math.max(1, Math.floor(targetW * k));
    targetH = Math.max(1, Math.floor(targetH * k));
  }
  return { width: targetW, height: targetH };
}

export function backgroundSheetCacheLimit({
  mobile = isMobileCanvasBudget(),
  ios = isIosCanvasDevice(),
} = {}) {
  return ios || mobile ? 2 : 6;
}

/** 用完的离屏画布立刻缩成 1×1，避免 iOS 继续占着旧像素。 */
export function releaseCanvas(canvas) {
  if (!canvas) return;
  canvas.width = 1;
  canvas.height = 1;
}
