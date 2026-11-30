/** 凑人、预设和结算来源。不读数据库，也不认识房间对象。 */

function search(parties, start, need) {
  if (need === 0) return [];
  for (let i = start; i < parties.length; i += 1) {
    const size = Number(parties[i] && parties[i].size) || 0;
    if (size <= 0 || size > need) continue;
    const rest = search(parties, i + 1, need - size);
    if (rest) return [parties[i], ...rest];
  }
  return null;
}

export function packParties(parties, need = 12) {
  const target = Math.min(12, Math.max(1, Math.round(Number(need) || 12)));
  const rest = Array.isArray(parties) ? parties.slice() : [];
  const matched = [];
  while (rest.length) {
    const picked = search(rest, 0, target);
    if (!picked) break;
    matched.push(picked);
    const ids = new Set(picked.map((item) => item.id));
    for (let i = rest.length - 1; i >= 0; i -= 1) {
      if (ids.has(rest[i].id)) rest.splice(i, 1);
    }
  }
  return { matched, rest };
}

export function presetError(mode, draft, need = 12) {
  const label = mode === 'ranked' ? '排位' : '匹配';
  const count = Math.min(12, Math.max(1, Math.round(Number(need) || 12)));
  if (!draft) return `还没配置${label}房间`;
  const usable = draft.mode === 'hegemony' && Number(draft.levelOneCities) >= count;
  return usable ? '' : `${label}房间已不能使用`;
}

export function settlesRank(origin) {
  return origin === 'ranked';
}
