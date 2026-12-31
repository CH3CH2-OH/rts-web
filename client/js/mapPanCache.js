/** 拖动地图时复用带留边的上一帧。倍率不变、内容没变、镜头还在留边里，就只挪缓存。 */

export function mapPanPad(width, height) {
  const shortSide = Math.min(Math.max(1, Number(width) || 1), Math.max(1, Number(height) || 1));
  return Math.max(48, Math.round(shortSide * 0.4));
}

export function mapPanCacheCanBlit(cache, view = {}) {
  if (!cache) return false;
  if (view.mapDirty || view.contentAnimating) return false;
  if (Number(cache.scale) !== Number(view.scale)) return false;
  if (Number(cache.dpr) !== Number(view.dpr)) return false;
  if (Number(cache.width) !== Number(view.width) || Number(cache.height) !== Number(view.height)) return false;
  const pad = Number(cache.pad) || 0;
  const dx = (Number(view.panX) || 0) - (Number(cache.panX) || 0);
  const dy = (Number(view.panY) || 0) - (Number(cache.panY) || 0);
  return Math.abs(dx) <= pad && Math.abs(dy) <= pad;
}

export function mapPanCacheBlitOrigin(cache, panX, panY) {
  const pad = Number(cache && cache.pad) || 0;
  return {
    x: pad - ((Number(panX) || 0) - (Number(cache && cache.panX) || 0)),
    y: pad - ((Number(panY) || 0) - (Number(cache && cache.panY) || 0)),
  };
}
