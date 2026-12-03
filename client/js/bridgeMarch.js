/**
 * 据水断桥的行军时间。
 * 人站在被减速的城池格上时，这段时间不往前走。路线和每格耗时都不改，寻路也不看这个技能。
 */

export function mergeBridgeWindows(holds, globals) {
  const rows = [];
  const seen = new Set();
  const push = (row) => {
    if (!row || row.cityId === undefined || row.cityId === null || row.cityId === '') return;
    const from = Number(row.from) || 0;
    const until = Number(row.until) || 0;
    if (!(until > from)) return;
    const factionKey = String(row.factionKey || (
      row.factionRootId !== undefined && row.factionRootId !== null && String(row.factionRootId) !== ''
        ? `f:${row.factionRootId}`
        : ''
    ));
    const key = `${row.cityId}|${from}|${until}|${factionKey}`;
    if (seen.has(key)) return;
    seen.add(key);
    rows.push({ cityId: String(row.cityId), from, until, factionKey });
  };
  for (const row of holds || []) push(row);
  for (const row of globals || []) push(row);
  return rows;
}

export function bridgeTouches(path, windows, cityIdOf, factionKey) {
  const mine = String(factionKey || '');
  const cities = new Set();
  for (const row of windows || []) {
    if (!row || !row.cityId) continue;
    if (String(row.factionKey || '') === mine) continue;
    cities.add(String(row.cityId));
  }
  if (!cities.size || !path) return false;
  for (const cell of path) {
    if (cell && cities.has(String(cityIdOf(cell) || ''))) return true;
  }
  return false;
}

/**
 * 沿原路线走到 now。返回的 progress 用每格耗时作权重，和原来的行军插值同一套。
 * done 为真时，这支部队已经走完原路线。
 */
export function bridgeHopState(path, steps, startAt, now, windows, cityIdOf, factionKey) {
  const hops = Math.max(0, (path ? path.length : 0) - 1);
  const weights = new Array(hops);
  let total = 0;
  for (let i = 0; i < hops; i += 1) {
    const raw = steps && Number(steps[i]);
    const weight = Number.isFinite(raw) && raw > 0 ? raw : 1;
    weights[i] = weight;
    total += weight;
  }
  if (!hops) {
    return { index: 0, local: 0, done: true, stallMs: 0, movingMs: 0, progress: 1 };
  }
  const active = [];
  for (const row of windows || []) {
    if (!row || !row.cityId) continue;
    const from = Number(row.from) || 0;
    const until = Number(row.until) || 0;
    if (!(until > from)) continue;
    active.push({
      cityId: String(row.cityId),
      from,
      until,
      factionKey: String(row.factionKey || ''),
    });
  }
  let t = Number(startAt) || 0;
  const cap = Number(now);
  if (!(cap > t)) {
    return { index: 0, local: 0, done: false, stallMs: 0, movingMs: 0, progress: 0 };
  }
  let stallMs = 0;
  let movingMs = 0;
  const mine = String(factionKey || '');
  const freezeEndAt = (cityId, time) => {
    let end = 0;
    for (const row of active) {
      if (row.cityId !== cityId || row.factionKey === mine) continue;
      if (time < row.from || time >= row.until) continue;
      if (row.until > end) end = row.until;
    }
    return end;
  };
  const nextFrom = (cityId, time) => {
    let start = Infinity;
    for (const row of active) {
      if (row.cityId !== cityId || row.factionKey === mine) continue;
      if (!(row.from > time) || !(row.until > time)) continue;
      if (row.from < start) start = row.from;
    }
    return start;
  };
  for (let i = 0; i < hops; i += 1) {
    let remain = weights[i];
    const cityId = cityIdOf ? String(cityIdOf(path[i]) || '') : '';
    while (remain > 0) {
      if (t >= cap) {
        const used = weights[i] - remain;
        return {
          index: i,
          local: used / weights[i],
          done: false,
          stallMs,
          movingMs,
          progress: total > 0 ? movingMs / total : 0,
        };
      }
      const freezeEnd = cityId ? freezeEndAt(cityId, t) : 0;
      if (freezeEnd > t) {
        const end = Math.min(freezeEnd, cap);
        stallMs += end - t;
        t = end;
        continue;
      }
      const next = cityId ? nextFrom(cityId, t) : Infinity;
      let slice = remain;
      if (next < Infinity) slice = Math.min(slice, next - t);
      if (t + slice > cap) slice = cap - t;
      t += slice;
      remain -= slice;
      movingMs += slice;
    }
  }
  return { index: Math.max(0, path.length - 1), local: 1, done: true, stallMs, movingMs: total, progress: 1 };
}
