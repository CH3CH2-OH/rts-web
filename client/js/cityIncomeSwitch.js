/** 城池信息旁的切换目标：自己名下、收益还在、且不是当前这座。最多两座，顺序跟城池名单一致。 */
export function incomeCitySwitchTargets(cities, currentCityId, earns, limit = 2) {
  const current = String(currentCityId || '');
  const cap = Math.max(0, Math.floor(Number(limit) || 0));
  const rows = [];
  if (!cap) return rows;
  for (const city of Array.isArray(cities) ? cities : []) {
    if (!city || city.id == null || city.id === '') continue;
    if (city.isVassal === true) continue;
    if (typeof earns === 'function' && !earns(city)) continue;
    if (String(city.id) === current) continue;
    rows.push(city);
    if (rows.length >= cap) break;
  }
  return rows;
}
