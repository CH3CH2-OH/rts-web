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

/**
 * 路线定下来之后，按出发时间和每格耗时推算走到哪一跳。
 * 和服务器 marchHopState 同一套：整段路程按 arriveAt - startAt 均到各格耗时上。
 */
export function hopFromSchedule(stepMs, startAt, arriveAt, now) {
  const steps = Array.isArray(stepMs) ? stepMs : [];
  if (!steps.length) return null;
  const weights = steps.map((ms) => Math.max(1, Number(ms) || 1));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (total <= 0) return null;
  const start = Number(startAt) || 0;
  const end = Number(arriveAt);
  const duration = Math.max(1, (Number.isFinite(end) ? end : start) - start);
  const progress = Math.max(0, Math.min(1, ((Number(now) || 0) - start) / duration));
  let remain = progress * total;
  for (let i = 0; i < weights.length; i += 1) {
    if (remain < weights[i]) {
      return { hopIndex: i, hopLocal: remain / weights[i] };
    }
    remain -= weights[i];
  }
  return { hopIndex: weights.length, hopLocal: 1 };
}

/** 把服务器这一跳换算成时间偏移。偏移为 0 时，推算正好落在 placeAt 的服务器位置。 */
export function scheduleBias(stepMs, startAt, arriveAt, placeAt, hopIndex, hopLocal) {
  const steps = Array.isArray(stepMs) ? stepMs : [];
  const weights = steps.map((ms) => Math.max(1, Number(ms) || 1));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const index = Math.max(0, Math.round(Number(hopIndex) || 0));
  const local = Math.max(0, Math.min(1, Number(hopLocal) || 0));
  let done = 0;
  if (index >= weights.length) done = total;
  else {
    for (let i = 0; i < weights.length; i += 1) {
      if (i < index) done += weights[i];
      else if (i === index) done += weights[i] * local;
    }
  }
  const progress = total > 0 ? done / total : 0;
  const start = Number(startAt) || 0;
  const end = Number(arriveAt);
  const duration = Math.max(1, (Number.isFinite(end) ? end : start) - start);
  return (start + progress * duration) - (Number(placeAt) || 0);
}

/** 同一格上的进度差得很小，或正好停在两格交界，都算同一个位置。 */
export function hopsAgree(left, right) {
  if (!left || !right) return false;
  const ai = Math.round(Number(left.hopIndex) || 0);
  const bi = Math.round(Number(right.hopIndex) || 0);
  const al = Number(left.hopLocal) || 0;
  const bl = Number(right.hopLocal) || 0;
  if (ai === bi) return Math.abs(al - bl) <= 0.001;
  if (ai + 1 === bi && al >= 0.999 && bl <= 0.001) return true;
  if (bi + 1 === ai && bl >= 0.999 && al <= 0.001) return true;
  return false;
}

export function advanceHop(hopIndex, hopLocal, stepMs, elapsedMs) {
  const steps = Array.isArray(stepMs) ? stepMs : [];
  const last = Math.max(0, steps.length - 1);
  let index = Math.max(0, Math.min(last, Math.round(Number(hopIndex) || 0)));
  let local = Math.max(0, Math.min(1, Number(hopLocal) || 0));
  let elapsed = Math.max(0, Number(elapsedMs) || 0);
  if (!steps.length || elapsed <= 0) return { hopIndex: index, hopLocal: local };
  while (elapsed > 0) {
    const step = Math.max(1, Number(steps[index]) || 1);
    const remain = (1 - local) * step;
    if (elapsed < remain || index >= last) {
      local = Math.min(1, local + elapsed / step);
      break;
    }
    elapsed -= remain;
    if (elapsed < 1e-6) elapsed = 0;
    index += 1;
    local = 0;
  }
  return { hopIndex: index, hopLocal: local };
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
