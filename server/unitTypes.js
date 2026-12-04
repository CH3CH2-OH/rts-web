export const UNIT_TYPES = Object.freeze(['infantry', 'archer', 'cavalry']);

export const UNIT_LABELS = Object.freeze({
  infantry: '步兵',
  archer: '弓兵',
  cavalry: '骑兵',
});

export const BARRACKS_OF_TYPE = Object.freeze({
  infantry: 'barracks',
  archer: 'archerBarracks',
  cavalry: 'cavalryBarracks',
});

const COUNTER = Object.freeze({
  archer: 'infantry',
  cavalry: 'archer',
  infantry: 'cavalry',
});

const TYPE_RANK = Object.freeze({ infantry: 0, archer: 1, cavalry: 2 });

export function unitTypeOf(value) {
  const id = String(value || '');
  return UNIT_TYPES.includes(id) ? id : '';
}

export function typeOfBarracks(buildingId) {
  const id = String(buildingId || '');
  return UNIT_TYPES.find((type) => BARRACKS_OF_TYPE[type] === id) || '';
}

export function countsOf(source) {
  const raw = source && typeof source === 'object' ? source : {};
  const split = UNIT_TYPES.some((type) => raw[type] !== undefined && raw[type] !== null && raw[type] !== '');
  const counts = { infantry: 0, archer: 0, cavalry: 0 };
  if (split) {
    for (const type of UNIT_TYPES) counts[type] = Math.max(0, Math.floor(Number(raw[type]) || 0));
  } else {
    counts.infantry = Math.max(0, Math.floor(Number(raw.troops) || 0));
  }
  counts.troops = UNIT_TYPES.reduce((sum, type) => sum + counts[type], 0);
  return counts;
}

export function hitDamage(attackerType, defenderType) {
  return COUNTER[attackerType] === defenderType ? 2 : 1;
}

function byArrival(a, b) {
  const at = Number(a.joinedAt) || 0;
  const bt = Number(b.joinedAt) || 0;
  if (at !== bt) return at - bt;
  return String(a.id || '').localeCompare(String(b.id || ''));
}

export function pickTarget(attacker, enemies) {
  const live = (enemies || []).filter((row) => Math.floor(Number(row && row.troops) || 0) > 0);
  if (!attacker || !live.length) return null;
  const countered = live.filter((row) => row.unitType === COUNTER[attacker.unitType]);
  const choices = countered.length ? countered : live;
  const most = Math.max(...choices.map((row) => Math.floor(Number(row.troops) || 0)));
  const tied = choices.filter((row) => Math.floor(Number(row.troops) || 0) === most);
  tied.sort(byArrival);
  return tied[0];
}

export function resolveExchange({ armies, wall, ticks, damageOf }) {
  const rows = (armies || []).map((row) => ({ ...row, troops: Math.max(0, Math.floor(Number(row.troops) || 0)) }));
  let shield = Math.max(0, Math.floor(Number(wall) || 0));
  const steps = Math.max(0, Math.floor(Number(ticks) || 0));
  const scaleOf = typeof damageOf === 'function' ? damageOf : () => 1;
  for (let tick = 0; tick < steps; tick += 1) {
    const plans = [];
    for (const army of rows) {
      if (army.troops <= 0) continue;
      const enemies = rows.filter((row) => row.side !== army.side && row.troops > 0);
      const target = pickTarget(army, enemies);
      if (!target) continue;
      const scale = Math.max(1, Math.round(Number(scaleOf(army)) || 1));
      plans.push({ army, target, damage: hitDamage(army.unitType, target.unitType) * scale });
    }
    if (!plans.length) break;
    const incoming = new Map();
    const attackers = plans.filter((plan) => plan.army.side === 'attacker').sort((a, b) => byArrival(a.army, b.army));
    for (const plan of attackers) {
      let damage = plan.damage;
      if (shield > 0) {
        const absorbed = Math.min(shield, damage);
        shield -= absorbed;
        damage -= absorbed;
      }
      if (damage > 0) incoming.set(plan.target.id, (incoming.get(plan.target.id) || 0) + damage);
    }
    for (const plan of plans) {
      if (plan.army.side === 'attacker') continue;
      incoming.set(plan.target.id, (incoming.get(plan.target.id) || 0) + plan.damage);
    }
    for (const army of rows) army.troops = Math.max(0, army.troops - (incoming.get(army.id) || 0));
  }
  return { armies: rows, wall: shield };
}

export function cutOrder(rows) {
  const list = (rows || []).map((row) => ({
    unitType: unitTypeOf(row.unitType),
    troops: Math.max(0, Math.floor(Number(row.troops) || 0)),
    rate: Number(row.rate) || 0,
  })).filter((row) => row.unitType && row.troops > 0);
  list.sort((a, b) => (
    b.rate - a.rate
    || b.troops - a.troops
    || TYPE_RANK[a.unitType] - TYPE_RANK[b.unitType]
  ));
  return list.map((row) => row.unitType);
}
