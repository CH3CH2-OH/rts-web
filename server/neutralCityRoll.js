import { UNIT_TYPES } from './unitTypes.js';

function clampCount(value, max) {
  const n = Math.floor(Number(value) || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(max, n));
}

function addBuilding(buildings, id, count) {
  const n = clampCount(count, 99);
  if (!id || n <= 0) return;
  const found = buildings.find((row) => row.id === id);
  if (found) found.count = Math.min(99, found.count + n);
  else buildings.push({ id, count: n });
}

/**
 * 每座无主 1 级城开局抽一套方案。
 * 只有一套时就是这套固定方案；有多套时等概率抽一套。
 * 方案写明初始建筑、每种建筑的数量，以及每种兵的数量。
 */
function unitsOfPlan(plan) {
  const units = { infantry: 0, archer: 0, cavalry: 0 };
  const src = plan && plan.units && typeof plan.units === 'object' ? plan.units : null;
  if (src) {
    for (const type of UNIT_TYPES) units[type] = clampCount(src[type], 9999);
    return units;
  }
  const troopType = UNIT_TYPES.includes(plan && plan.troopType) ? plan.troopType : 'infantry';
  units[troopType] = clampCount(plan && plan.troops, 9999);
  return units;
}

export function rollNeutralCitySetup(config, random = Math.random) {
  const src = config && typeof config === 'object' ? config : {};
  const roll = typeof random === 'function' ? random : Math.random;
  const plans = Array.isArray(src.plans) ? src.plans.filter((row) => row && typeof row === 'object') : [];
  const buildings = [];
  if (!plans.length) {
    return { buildings, units: { infantry: 0, archer: 0, cavalry: 0 }, troops: 0 };
  }
  const index = plans.length === 1 ? 0 : Math.min(plans.length - 1, Math.floor(roll() * plans.length));
  const plan = plans[index];
  for (const entry of Array.isArray(plan.buildings) ? plan.buildings : []) {
    addBuilding(buildings, String(entry && entry.id || ''), entry && entry.count);
  }
  const units = unitsOfPlan(plan);
  return {
    buildings,
    units,
    troops: units.infantry + units.archer + units.cavalry,
  };
}
