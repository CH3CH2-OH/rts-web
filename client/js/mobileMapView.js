/** 手机屏幕上六边形外接圆半径至少这么大，大地图不再缩成细格子。 */
export const MOBILE_HEX_ONSCREEN_RADIUS = 22;
/** 手机对局默认用最大缩放，双指捏合再缩小看全局。 */
export const MOBILE_MAP_DEFAULT_SCALE = 4;
/** 电脑游戏地图区城池名字屏幕像素。 */
export const PC_MAP_CITY_NAME_FONT = 12;
/** 手机游戏地图区城池名字屏幕像素。 */
export const MOBILE_MAP_CITY_NAME_FONT = 44;
/** 电脑头像下玩家名屏幕像素。 */
export const PC_MAP_CORE_CAPTION_FONT = 11;
/** 手机头像下玩家名屏幕像素。 */
export const MOBILE_MAP_CORE_CAPTION_FONT = 22;
/** 电脑城池信息徽章单字 / 多字屏幕像素。 */
export const PC_MAP_CITY_INFO_BADGE_FONT = { short: 22, long: 16 };
/** 手机城池信息徽章单字 / 多字屏幕像素。 */
export const MOBILE_MAP_CITY_INFO_BADGE_FONT = { short: 44, long: 32 };

export function mapCityNameFontPx(mobile) {
  return mobile ? MOBILE_MAP_CITY_NAME_FONT : PC_MAP_CITY_NAME_FONT;
}

export function mapCoreCaptionFontPx(mobile) {
  return mobile ? MOBILE_MAP_CORE_CAPTION_FONT : PC_MAP_CORE_CAPTION_FONT;
}

export function mapCityInfoBadgeFontPx(mobile, textLength) {
  const fonts = mobile ? MOBILE_MAP_CITY_INFO_BADGE_FONT : PC_MAP_CITY_INFO_BADGE_FONT;
  return Number(textLength) > 1 ? fonts.long : fonts.short;
}

export function mobileMapMinScale(fitScale) {
  const fit = Number(fitScale);
  if (!(fit > 0)) return 1;
  return Math.min(1, fit);
}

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
