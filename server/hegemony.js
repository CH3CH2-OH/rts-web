/** 沿宗主链走到最上层。lordOf 返回该玩家的直接宗主，没有则为空。 */
export function factionRootFrom(uid, lordOf) {
  let cursor = uid || '';
  const seen = new Set();
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const lordUid = lordOf(cursor);
    if (!lordUid) break;
    cursor = lordUid;
  }
  return cursor || '';
}

/**
 * 争霸胜负：每座最高等级城算给其占有者的最上层宗主。
 * 附庸（含下级附庸）占领的城算宗主占领。全部落在同一人身上才返回胜者。
 */
export function hegemonyWinnerFromOwners(ownerUids, lordOf) {
  if (!ownerUids.length) return '';
  const roots = ownerUids.map((uid) => factionRootFrom(uid, lordOf));
  const winner = roots[0];
  if (!winner || roots.some((uid) => uid !== winner)) return '';
  return winner;
}
