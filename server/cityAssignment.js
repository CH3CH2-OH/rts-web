/**
 * 开局只能分地图上的一级城。等级缺省按一级；二级及以上不能分给玩家。
 */
export function isOpeningCity(city) {
  if (!city || !city.id) return false;
  const n = Math.round(Number(city.level));
  const level = Number.isFinite(n) ? Math.min(10, Math.max(1, n)) : 1;
  return level === 1;
}

/**
 * 开局主城挑选：从候选城里选出 count 座两两不相邻的城。
 * touches(a, b) 为 true 表示两城领地共边。
 * 选不出来返回 null，调用方再随机分配。
 */

function shuffle(list) {
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = list[i];
    list[i] = list[j];
    list[j] = tmp;
  }
  return list;
}

export function pickSeparatedCities(cities, count, touches) {
  const list = (Array.isArray(cities) ? cities : []).filter((city) => city && city.id);
  const need = Math.max(0, Math.floor(Number(count) || 0));
  if (!need) return [];
  if (list.length < need) return null;
  const order = shuffle(list.slice());
  if (need === 1) return [order[0]];

  const n = order.length;
  const adj = Array.from({ length: n }, () => []);
  const linked = typeof touches === 'function' ? touches : () => false;
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      if (!linked(order[i], order[j])) continue;
      adj[i].push(j);
      adj[j].push(i);
    }
  }

  const chosen = [];
  const banned = new Uint8Array(n);
  let nodes = 0;
  const limit = 200000;

  function available(start) {
    let countFree = 0;
    for (let i = start; i < n; i += 1) if (!banned[i]) countFree += 1;
    return countFree;
  }

  function dfs(start) {
    if (chosen.length === need) return true;
    if (nodes > limit) return false;
    const left = need - chosen.length;
    if (available(start) < left) return false;
    for (let i = start; i <= n - left; i += 1) {
      if (banned[i]) continue;
      nodes += 1;
      if (nodes > limit) return false;
      const undo = [];
      chosen.push(i);
      for (const j of adj[i]) {
        if (!banned[j]) {
          banned[j] = 1;
          undo.push(j);
        }
      }
      banned[i] = 1;
      undo.push(i);
      if (dfs(i + 1)) return true;
      chosen.pop();
      for (const j of undo) banned[j] = 0;
    }
    return false;
  }

  if (!dfs(0)) return null;
  return chosen.map((index) => order[index]);
}
