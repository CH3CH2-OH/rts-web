/**
 * 每日产出的纯计算（不含时钟、不定时器），方便单测与复用
 *
 * 规则：
 *   - 建筑产出按已完成建筑累加：后台配置的 produce（money/food/troops/stratagem）× output；
 *   - 「每日最低系统产出」只发给当前有主的城，没有建筑也照发；
 *   - 没人占领的城，以及弃城后变回无主的城，都没有这份底数，已建成建筑也暂停入账；
 *   - 建筑产出加在这份底数上，不和底数取较大值。兵和计谋只来自建筑。
 */

const PRODUCE_KEYS = ['money', 'food', 'troops', 'stratagem'];

/**
 * 按建筑数量算实际产出
 * @param {Array<{id:string, produce:string, output:number, enabled?:boolean}>} defs 建筑配置表
 * @param {Array<string|{id:string}>} list 玩家已完成的建筑（id 字符串或带 id 的对象）
 */
export function buildingProduction(defs, list) {
  const out = { money: 0, food: 0, troops: 0, stratagem: 0 };
  if (!Array.isArray(defs) || !Array.isArray(list)) return out;
  for (const entry of list) {
    const id = typeof entry === 'string' ? entry : entry && entry.id;
    if (!id) continue;
    const def = defs.find((b) => b && b.id === id);
    if (!def || def.enabled === false) continue;
    if (!PRODUCE_KEYS.includes(def.produce)) continue;
    out[def.produce] += Math.max(0, Number(def.output) || 0);
  }
  return out;
}

/**
 * 一座城的产出先加上每日最低系统产出，再乘收益系数。
 * 副城衰减打在整座城上：只有基础产出、没有建筑的副城也会少产。
 * 系数为 1 时与「建筑产出向下取整后再加底数」一致。
 */
export function cityOutputAfterDecay(built, floor, multiplier) {
  const scale = Number(multiplier);
  const factor = Number.isFinite(scale) ? Math.max(0, scale) : 1;
  const money = Math.max(0, Number(built && built.money) || 0) + Math.max(0, Number(floor && floor.money) || 0);
  const food = Math.max(0, Number(built && built.food) || 0) + Math.max(0, Number(floor && floor.food) || 0);
  const troops = Math.max(0, Number(built && built.troops) || 0);
  const stratagem = Math.max(0, Number(built && built.stratagem) || 0);
  const apply = (value) => Math.max(0, Math.floor(value * factor));
  return {
    money: apply(money),
    food: apply(food),
    troops: apply(troops),
    stratagem: apply(stratagem),
  };
}

/**
 * 每日最低只属于当前有主的城。
 * 没人占领，或弃城后已经无主，底数都是 0；建筑产出另算。
 */
export function ownedDailyFloor(floor, owned) {
  if (!owned) return { money: 0, food: 0 };
  return {
    money: Math.max(0, Number(floor && floor.money) || 0),
    food: Math.max(0, Number(floor && floor.food) || 0),
  };
}

/** 在已经折算好的建筑产出上，加上这一座城的每日最低系统产出。 */
export function withCityDailyFloor(built, floor) {
  const floorMoney = Math.max(0, Number(floor && floor.money) || 0);
  const floorFood = Math.max(0, Number(floor && floor.food) || 0);
  return {
    money: Math.max(0, Math.floor(Number(built && built.money) || 0)) + floorMoney,
    food: Math.max(0, Math.floor(Number(built && built.food) || 0)) + floorFood,
    troops: Math.max(0, Math.floor(Number(built && built.troops) || 0)),
    stratagem: Math.max(0, Math.floor(Number(built && built.stratagem) || 0)),
  };
}

/** 一座城当天的产出：建筑产出加上该城的每日最低系统产出。 */
export function dailyProduction(defs, list, floor) {
  return withCityDailyFloor(buildingProduction(defs, list), floor);
}

/**
 * 把整数数量按系数缩放。系数高于 1 向上取整，低于 1 向下取整，
 * 这样和 1 有差别时结果至少差 1，不会被「先乘再取整」抹平。
 */
/** 按百分比加成。10 表示在现有数量上再加一成。0 或负数不改。 */
export function applyPercentBonus(amount, percent) {
  const pct = Math.max(0, Math.round(Number(percent) || 0));
  const base = Math.max(0, Math.floor(Number(amount) || 0));
  if (pct <= 0 || base <= 0) return base;
  return scaleCountByFactor(base, 1 + pct / 100);
}

export function scaleCountByFactor(amount, factor) {
  const base = Math.max(0, Math.floor(Number(amount) || 0));
  const scale = Number(factor);
  if (!Number.isFinite(scale) || scale === 1 || base <= 0) return base;
  if (scale <= 0) return 0;
  const raw = base * scale;
  const next = scale > 1 ? Math.ceil(raw - 1e-9) : Math.floor(raw + 1e-9);
  if (next !== base) return Math.max(0, next);
  return scale > 1 ? base + 1 : Math.max(0, base - 1);
}
