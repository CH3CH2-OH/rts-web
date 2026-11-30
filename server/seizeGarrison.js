/**
 * 占领副城时，从攻方自身剩余兵力里划出留守。
 * 援军不参与。兵还在返程部队上时用部队兵力；已经回到出发城时，只能划走这次返回的那一份。
 */

/** 此刻还能转入新城的兵。marchTroops 为 null 表示攻方部队已经不在路上。 */
export function seizeGarrisonAvailableCount({ marchTroops = null, returnedTroops = 0, cityTroops = 0 } = {}) {
  if (marchTroops !== null && marchTroops !== undefined) {
    return Math.max(0, Math.floor(Number(marchTroops) || 0));
  }
  const parked = Math.max(0, Math.floor(Number(returnedTroops) || 0));
  const stock = Math.max(0, Math.floor(Number(cityTroops) || 0));
  return Math.min(parked, stock);
}

/** garrison 必须是 0 到 available 的整数。0 表示占领后不留兵。 */
export function planSeizeGarrison(available, garrison) {
  const have = Math.max(0, Math.floor(Number(available) || 0));
  if (garrison === undefined || garrison === null || garrison === '') {
    return { ok: false, error: '请设置留守兵数' };
  }
  const n = Number(garrison);
  if (!Number.isFinite(n) || Math.round(n) !== n || n < 0) {
    return { ok: false, error: '留守兵数须为不小于 0 的整数' };
  }
  if (n > have) {
    return { ok: false, error: `攻方部队只有 ${have} 兵，留守不能超过这个数` };
  }
  return { ok: true, garrison: n, returning: have - n };
}

/**
 * 按部队设置留守。每一支可留守部队都要给出 0 到该部队兵力的整数。
 * 多出来的部队或漏掉的部队都不接受。
 */
export function planSeizeGarrisonByMarch(availableRows, choices) {
  const rows = Array.isArray(availableRows) ? availableRows : [];
  const picks = Array.isArray(choices) ? choices : null;
  if (!rows.length) {
    if (picks && picks.some((pick) => Math.round(Number(pick && pick.troops)) > 0)) {
      return { ok: false, error: '没有可留守的部队' };
    }
    return { ok: true, splits: [], garrison: 0 };
  }
  if (!picks) return { ok: false, error: '请为每支部队设置留守兵数' };
  const byId = new Map();
  for (const pick of picks) {
    const id = String((pick && (pick.marchId || pick.id)) || '');
    if (!id || byId.has(id)) return { ok: false, error: '留守部队重复或无效' };
    byId.set(id, pick ? pick.troops : undefined);
  }
  if (byId.size !== rows.length) return { ok: false, error: '请为每支可留守部队设置留守兵数' };
  const splits = [];
  let garrison = 0;
  for (const row of rows) {
    const id = String(row.marchId || '');
    if (!byId.has(id)) return { ok: false, error: '请为每支部队设置留守兵数' };
    const raw = byId.get(id);
    if (raw === undefined || raw === null || raw === '') {
      return { ok: false, error: '请为每支部队设置留守兵数' };
    }
    const n = Number(raw);
    const have = Math.max(0, Math.floor(Number(row.troops) || 0));
    const name = row.cityName || '部队';
    if (!Number.isFinite(n) || Math.round(n) !== n || n < 0) {
      return { ok: false, error: `「${name}」的留守兵数须为不小于 0 的整数` };
    }
    if (n > have) {
      return { ok: false, error: `「${name}」只有 ${have} 兵，留守不能超过这个数` };
    }
    splits.push({ marchId: id, troops: n });
    garrison += n;
  }
  return { ok: true, splits, garrison };
}
