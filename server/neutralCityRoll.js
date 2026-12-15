import { UNIT_TYPES } from './unitTypes.js';

function clampCount(value, max) {
  const n = Math.floor(Number(value) || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(max, n));
}

function shuffle(list, random) {
  const copy = list.slice();
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

function addBuilding(buildings, id, count) {
  const n = clampCount(count, 99);
  if (!id || n <= 0) return;
  const found = buildings.find((row) => row.id === id);
  if (found) found.count = Math.min(99, found.count + n);
  else buildings.push({ id, count: n });
}

/**
 * 每座无主 1 级城开局用一种方式。
 * fixed：只放固定建筑和默认步兵。
 * random：从勾选建筑里不重复抽「建筑数量」座，每种一座；从勾选兵种里抽一种，放入「兵种数量」名。
 */
export function rollNeutralCitySetup(config, random = Math.random) {
  const src = config && typeof config === 'object' ? config : {};
  const roll = typeof random === 'function' ? random : Math.random;
  const buildings = [];
  const units = { infantry: 0, archer: 0, cavalry: 0 };
  if (src.mode === 'random') {
    const pool = [...new Set((Array.isArray(src.randomBuildings) ? src.randomBuildings : []).map((id) => String(id || '')).filter(Boolean))];
    const want = clampCount(src.randomBuildingCount, 99);
    if (want > 0 && pool.length) {
      const picked = shuffle(pool, roll).slice(0, Math.min(want, pool.length));
      for (const id of picked) addBuilding(buildings, id, 1);
    }
    const types = [...new Set((Array.isArray(src.randomTroopTypes) ? src.randomTroopTypes : []).filter((type) => UNIT_TYPES.includes(type)))];
    const troopCount = clampCount(src.randomTroopCount, 9999);
    if (troopCount > 0 && types.length) {
      const index = Math.min(types.length - 1, Math.floor(roll() * types.length));
      units[types[index]] += troopCount;
    }
  } else {
    for (const entry of Array.isArray(src.buildings) ? src.buildings : []) {
      const id = String(entry && entry.id || '');
      addBuilding(buildings, id, entry && entry.count);
    }
    units.infantry = clampCount(src.troops, 9999);
  }
  return {
    buildings,
    units,
    troops: units.infantry + units.archer + units.cavalry,
  };
}
