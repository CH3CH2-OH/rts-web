/** 城池信息徽章要聚焦的城：别人的城看那座，自己的城仍回主城。 */
export function cityInfoBadgeFocusCityId(shownCityId, shownIsOwn, ownMainCityId) {
  const shown = String(shownCityId || '');
  if (shown && shownIsOwn !== true) return shown;
  return String(ownMainCityId || '');
}
