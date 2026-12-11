function emptyWorld() {
  return { t: 0, day: 1, cities: [], marches: [], battles: [], resources: [] };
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

function applyFrom(start, frames) {
  let world = {
    t: start.t,
    day: start.day,
    cities: (start.cities || []).map((row) => ({ ...row })),
    marches: (start.marches || []).map((row) => ({ ...row })),
    battles: (start.battles || []).map((row) => ({ ...row })),
    resources: (start.resources || []).map((row) => ({ ...row })),
  };
  for (const frame of frames) {
    world = frame.full
      ? {
        t: frame.t,
        day: frame.day,
        cities: (frame.cities || []).map((row) => ({ ...row })),
        marches: (frame.marches || []).map((row) => ({ ...row })),
        battles: (frame.battles || []).map((row) => ({ ...row })),
        resources: (frame.resources || []).map((row) => ({ ...row })),
      }
      : applyOne(world, frame);
  }
  return world;
}

function attachCityPoints(file, world) {
  const spots = new Map(((file && file.map && file.map.cities) || []).map((city) => [city.id, city]));
  return {
    ...world,
    cities: (world.cities || []).map((city) => {
      const spot = spots.get(city.id);
      if (!spot) return city;
      return { ...city, x: spot.x, y: spot.y, name: spot.name || city.name || '' };
    }),
  };
}

export function worldAt(file, ms, cache) {
  const marks = cache && Array.isArray(cache.marks) ? cache.marks : [];
  let start = emptyWorld();
  let from = 0;
  for (const mark of marks) {
    if (mark.t <= ms && mark.t >= from) {
      start = mark.world;
      from = mark.t;
    }
  }
  const frames = (file && file.frames) || [];
  const inclusive = from === 0
    && (!(start.cities && start.cities.length) && !(start.resources && start.resources.length));
  const picked = (limit) => frames.filter((frame) => frame.t <= limit && (inclusive ? frame.t >= from : frame.t > from));
  const world = applyFrom(start, picked(ms));
  const bucket = Math.floor(ms / 60000) * 60000;
  if (bucket > from && !marks.some((mark) => mark.t === bucket)) {
    marks.push({ t: bucket, world: applyFrom(start, picked(bucket)) });
  }
  return attachCityPoints(file, world);
}

export function followActions(file, uid) {
  return ((file && file.actions) || []).filter((row) => Number(row.uid) === Number(uid));
}

export function followCamera(world, uid) {
  const points = [];
  for (const city of (world && world.cities) || []) {
    if (Number(city.ownerUid) === Number(uid) && city.x != null && city.y != null) {
      points.push({ x: city.x, y: city.y });
    }
  }
  for (const march of (world && world.marches) || []) {
    if (Number(march.uid) === Number(uid) && march.x != null && march.y != null) {
      points.push({ x: march.x, y: march.y });
    }
  }
  return { points };
}
