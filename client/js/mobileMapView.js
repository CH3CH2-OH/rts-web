/** 手机屏幕上六边形外接圆半径至少这么大，大地图不再缩成细格子。 */
export const MOBILE_HEX_ONSCREEN_RADIUS = 22;

export function mobileMapStageScale(stage) {
  if (!stage) return 1;
  const width = stage.getBoundingClientRect().width;
  return stage.offsetWidth > 0 && width > 0 ? width / stage.offsetWidth : 1;
}

export function adaptedHexRadius(fittedRadius, { mobile, stageScale } = {}) {
  const fitted = Math.max(1, Math.round(Number(fittedRadius) || 1));
  if (!mobile) return fitted;
  const scale = Number(stageScale) > 0 ? Number(stageScale) : 1;
  const minRadius = Math.ceil(MOBILE_HEX_ONSCREEN_RADIUS / scale);
  return Math.max(fitted, minRadius);
}
