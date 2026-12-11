export function matchReplayId(roomId, startedAt) {
  return `${roomId}-${Number(startedAt) || 0}`;
}

function byId(list) {
  const map = new Map();
  for (const row of list || []) map.set(String(row.id), row);
  return map;
}

function resourceMap(list) {
  const map = new Map();
  for (const row of list || []) map.set(Number(row.uid), row);
  return map;
}

function changedResource(prev, next) {
  const out = { uid: next.uid };
  let changed = false;
  for (const key of ['money', 'food', 'troops', 'honor']) {
    if (!prev || prev[key] !== next[key]) {
      out[key] = next[key];
      changed = true;
    }
  }
  return changed ? out : null;
}

export function diffFrame(prev, next) {
  if (!prev) return { ...next, full: true };
  const prevCities = byId(prev.cities);
  const cities = [];
  for (const city of next.cities || []) {
    const old = prevCities.get(String(city.id));
    if (!old || old.ownerUid !== city.ownerUid || old.level !== city.level) cities.push(city);
  }
  const prevMarches = byId(prev.marches);
  const marches = [];
  const seen = new Set();
  for (const march of next.marches || []) {
    seen.add(String(march.id));
    const old = prevMarches.get(String(march.id));
    if (!old || JSON.stringify(old) !== JSON.stringify(march)) marches.push(march);
  }
  const marchesRemoved = [...prevMarches.keys()].filter((id) => !seen.has(id));
  const prevBattles = byId(prev.battles);
  const battles = [];
  const seenBattles = new Set();
  for (const battle of next.battles || []) {
    seenBattles.add(String(battle.id));
    const old = prevBattles.get(String(battle.id));
    if (!old || JSON.stringify(old) !== JSON.stringify(battle)) battles.push(battle);
  }
  const battlesRemoved = [...prevBattles.keys()].filter((id) => !seenBattles.has(id));
  const prevResources = resourceMap(prev.resources);
  const resources = [];
  for (const row of next.resources || []) {
    const changed = changedResource(prevResources.get(Number(row.uid)), row);
    if (changed) resources.push(changed);
  }
  const frame = { t: next.t };
  if (prev.day !== next.day) frame.day = next.day;
  if (cities.length) frame.cities = cities;
  if (marches.length) frame.marches = marches;
  if (marchesRemoved.length) frame.marchesRemoved = marchesRemoved;
  if (battles.length) frame.battles = battles;
  if (battlesRemoved.length) frame.battlesRemoved = battlesRemoved;
  if (resources.length) frame.resources = resources;
  return frame;
}

function applyOne(world, frame) {
  const next = {
    t: frame.t,
    day: frame.day != null ? frame.day : world.day,
    cities: world.cities.map((row) => ({ ...row })),
    marches: world.marches.map((row) => ({ ...row })),
    battles: world.battles.map((row) => ({ ...row })),
    resources: world.resources.map((row) => ({ ...row })),
  };
  for (const city of frame.cities || []) {
    const index = next.cities.findIndex((row) => row.id === city.id);
    if (index >= 0) next.cities[index] = { ...next.cities[index], ...city };
    else next.cities.push({ ...city });
  }
  for (const id of frame.marchesRemoved || []) {
    next.marches = next.marches.filter((row) => String(row.id) !== String(id));
  }
  for (const march of frame.marches || []) {
    const index = next.marches.findIndex((row) => String(row.id) === String(march.id));
    if (index >= 0) next.marches[index] = { ...next.marches[index], ...march };
    else next.marches.push({ ...march });
  }
  for (const id of frame.battlesRemoved || []) {
    next.battles = next.battles.filter((row) => String(row.id) !== String(id));
  }
  for (const battle of frame.battles || []) {
    const index = next.battles.findIndex((row) => String(row.id) === String(battle.id));
    if (index >= 0) next.battles[index] = { ...next.battles[index], ...battle };
    else next.battles.push({ ...battle });
  }
  for (const row of frame.resources || []) {
    const index = next.resources.findIndex((item) => Number(item.uid) === Number(row.uid));
    if (index >= 0) next.resources[index] = { ...next.resources[index], ...row };
    else next.resources.push({ ...row });
  }
  return next;
}

export function applyFrames(frames, at) {
  let world = { t: 0, day: 1, cities: [], marches: [], battles: [], resources: [] };
  for (const frame of frames || []) {
    if (frame.t > at) break;
    world = frame.full ? {
      t: frame.t,
      day: frame.day,
      cities: (frame.cities || []).map((row) => ({ ...row })),
      marches: (frame.marches || []).map((row) => ({ ...row })),
      battles: (frame.battles || []).map((row) => ({ ...row })),
      resources: (frame.resources || []).map((row) => ({ ...row })),
    } : applyOne(world, frame);
  }
  return world;
}

export function actionEntry({ t, uid, text, x, y }) {
  const entry = { t: Number(t) || 0, uid: Number(uid) || 0, text: String(text || '') };
  if (x != null && y != null) {
    entry.x = Number(x);
    entry.y = Number(y);
  }
  return entry;
}
