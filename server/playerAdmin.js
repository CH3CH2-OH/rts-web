/** 后台玩家档案：查询条件和主公行。不读库，写入仍走 db。 */

export function pickPlayers(users, query, limit = 30) {
  const cap = Math.max(1, Math.round(Number(limit) || 30));
  const list = Object.values(users || {}).filter((user) => user && Number(user.uid) > 0);
  const q = String(query || '').trim().toLowerCase();
  const matched = q
    ? list.filter((user) => {
      const uid = String(user.uid);
      const id = String(user.id || '').toLowerCase();
      const name = String(user.name || '').toLowerCase();
      const username = String(user.username || '').toLowerCase();
      return uid === q || id === q || name.includes(q) || username.includes(q);
    })
    : list;
  matched.sort((a, b) => (Number(b.lastSeen) || 0) - (Number(a.lastSeen) || 0) || Number(a.uid) - Number(b.uid));
  return matched.slice(0, cap);
}

export function generalRows(catalog, record) {
  const owned = new Map((record && record.owned || []).map((row) => [row.id, row.active === true]));
  const tokens = new Map((record && record.tokens || []).map((row) => [row.id, Math.max(0, Number(row.count) || 0)]));
  const rows = [];
  const seen = new Set();
  for (const lord of catalog || []) {
    const portrait = String(lord && lord.portrait || '');
    if (!portrait || seen.has(portrait)) continue;
    seen.add(portrait);
    rows.push({
      portrait,
      name: lord.name || portrait,
      star: Number(lord.star) || 0,
      owned: owned.has(portrait),
      active: owned.get(portrait) === true,
      tokens: tokens.get(portrait) || 0,
    });
  }
  return rows;
}

export function missingPortraits(catalog, record) {
  const owned = new Set((record && record.owned || []).map((row) => row.id));
  const missing = [];
  const seen = new Set();
  for (const lord of catalog || []) {
    const portrait = String(lord && lord.portrait || '');
    if (!portrait || seen.has(portrait) || owned.has(portrait)) continue;
    seen.add(portrait);
    missing.push(portrait);
  }
  return missing;
}

export function catalogPortrait(catalog, portrait) {
  const id = String(portrait || '');
  if (!id) return null;
  return (catalog || []).find((row) => String(row && row.portrait || '') === id) || null;
}

/** 元宝上限和信物上限由调用方传入。非法或超出范围返回 null。 */
export function clampAdminAmount(value, max) {
  const n = Math.round(Number(value));
  const cap = Math.round(Number(max) || 0);
  if (!Number.isFinite(n) || n < 0 || n > cap) return null;
  return n;
}
