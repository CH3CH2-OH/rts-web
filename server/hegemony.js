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

/** 占领者所属势力还差几座最高等级城。附庸及其下级占的城算在最上层宗主名下。 */
export function hegemonyCitiesLeft(ownerUids, occupierUid, lordOf) {
  const root = factionRootFrom(occupierUid, lordOf) || occupierUid || '';
  if (!root) return Math.max(0, ownerUids.length);
  let held = 0;
  for (const uid of ownerUids) {
    if (!uid) continue;
    const ownerRoot = factionRootFrom(uid, lordOf) || uid;
    if (ownerRoot === root) held += 1;
  }
  return Math.max(0, ownerUids.length - held);
}

/**
 * 开局真实时间达到关闭时限后，不再开启胜利倒计时。
 * cutoffMs 为 0、空或非法时不关闭。没有开局时间时也不关闭。
 */
export function victoryCountdownClosed(cutoffMs, roundStartedAt, now) {
  const limit = Math.round(Number(cutoffMs));
  if (!Number.isFinite(limit) || limit <= 0) return false;
  const started = Number(roundStartedAt) || 0;
  if (!started) return false;
  const at = Number(now);
  if (!Number.isFinite(at)) return false;
  return at - started >= limit;
}

/** 非一级城被占领后的房间广播。还差 0 座时改为宣布已经凑齐。 */
export function occupationBroadcastText(cityName, playerName, remain) {
  const city = String(cityName || '城池');
  const player = String(playerName || '玩家');
  const left = Math.max(0, Math.floor(Number(remain) || 0));
  if (left <= 0) return `【${city}】被${player}占领，已占有全部最高等级城池`;
  return `【${city}】被${player}占领，再占有${left}座即可取得胜利`;
}
