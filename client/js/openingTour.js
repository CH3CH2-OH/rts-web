/**
 * 高级城池提醒弹出前，开局镜头还在推近、停住或拉回，地图不能点、拖、缩放。
 * 提醒弹出时镜头阶段已经结束，地图可以操作。
 */
export function openingTourAcceptsPointer(phase) {
  return phase !== 'in' && phase !== 'hold' && phase !== 'out';
}

/**
 * 胜利提醒弹出前锁住鼠标。城池分配弹窗上的「确定」仍可点。
 * @param {boolean} locked
 * @param {{ id?: string, parentElement?: object | null } | null} target
 */
export function openingPointerBlocked(locked, target) {
  if (!locked) return false;
  let node = target || null;
  while (node) {
    if (node.id === 'cityAssignmentMask') return false;
    node = node.parentElement || null;
  }
  return true;
}

/**
 * 开局提示收起，或这张地图没有高级城池提醒时，弹出自己的城。
 * 镜头还在走、提醒还在、或离开对局时不弹。
 * @param {'banner-end' | 'no-banner' | 'leave'} event
 * @param {string} cityId
 */
export function openingOwnCityToReveal(event, cityId) {
  if (event !== 'banner-end' && event !== 'no-banner') return '';
  return String(cityId || '');
}
