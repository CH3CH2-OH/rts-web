/** 游戏地图区分成地图层和部队层。这里只判断这一帧该重画哪一层。 */

export function mapLayerNeedsRedraw({
  inGame = false,
  mapDirty = false,
  cameraMoving = false,
  mapAnimating = false,
} = {}) {
  if (!inGame) return !!mapDirty;
  return !!(mapDirty || cameraMoving || mapAnimating);
}

export function troopLayerNeedsRedraw({
  inGame = false,
  troopDirty = false,
  cameraMoving = false,
  troopsMoving = false,
  mapRedrawn = false,
} = {}) {
  if (!inGame) return false;
  return !!(troopDirty || cameraMoving || troopsMoving || mapRedrawn);
}
