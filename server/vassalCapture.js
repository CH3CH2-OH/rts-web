/**
 * 战后选择规则。
 * 玩家主城战败：只能劫掠或附庸，不能占领。
 * 玩家副城战败：只能劫掠或占领，不能附庸。
 */
/** 城池按主城在前排列，第一座之后的是副城。结成附庸不转移这些副城。 */
export function secondaryCityIds(orderedCityIds) {
  if (!Array.isArray(orderedCityIds) || orderedCityIds.length <= 1) return [];
  return orderedCityIds.slice(1);
}

/** 只有打下的这座城是守方主城时，守方本人才成为附庸。副城不算。 */
export function defenderBecomesVassal(capturedCityId, mainCityId) {
  return !!mainCityId && String(capturedCityId) === String(mainCityId);
}

/**
 * 战后面板能否选「附庸」。
 * 主城可以，不论守方是否已经是附庸。副城不可以。
 */
export function offerAllowsVassal({ capturedCityId, mainCityId }) {
  return defenderBecomesVassal(capturedCityId, mainCityId);
}

export function resolveVassalCapture({ attackerLordUid, defenderUid, cityIsMain }) {
  if (!attackerLordUid || !defenderUid) return null;
  if (cityIsMain) return { action: 'vassalize', lordUid: attackerLordUid, vassalUid: defenderUid };
  return { action: 'seize', lordUid: attackerLordUid, fromUid: defenderUid };
}
