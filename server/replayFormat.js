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

export function replayActionText(kind, detail) {
  const row = detail || {};
  if (kind === 'attack') return `从${row.from}向${row.to}出兵 ${row.troops}`;
  if (kind === 'build') return `建造${row.name}`;
  if (kind === 'demolish') return `拆除${row.name}`;
  if (kind === 'buy') return `购买${row.name} ${row.qty} 份`;
  if (kind === 'scheme') return `使用计谋${row.name}`;
  if (kind === 'recall') return `召回 ${row.troops} 兵`;
  if (kind === 'tax') return `把${row.name}的钱税率设为 ${row.money}、粮税率设为 ${row.food}`;
  if (kind === 'recruit') return `在${row.city}招兵 ${row.troops}`;
  if (kind === 'transport') return `从${row.from}向${row.to}运输`;
  if (kind === 'trade') return `与${row.name}达成交易`;
  if (kind === 'vassal') return `对${row.name}选择${row.choice}`;
  if (kind === 'fortress') return '建造堡垒';
  if (kind === 'estate') return `建造${row.name}`;
  return '';
}

export function replayNote(record, player, kind, detail, cell) {
  if (typeof record !== 'function' || !player) return;
  const text = replayActionText(kind, detail);
  if (!text) return;
  const entry = { uid: player.uid, text };
  if (cell && cell.x != null && cell.y != null) {
    entry.x = cell.x;
    entry.y = cell.y;
  }
  record(entry);
}
