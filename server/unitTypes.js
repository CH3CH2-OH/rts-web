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
  // 弓兵克步兵，骑兵克弓兵，步兵克骑兵。克制打掉 2，否则打掉 1。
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

/** 城防先吸收攻方伤害，再记下打到兵身上的伤害。克制伤害单独记一笔。 */
function landPlans(plans, shieldStart) {
  let shield = shieldStart;
  const incoming = new Map();
  const counterHit = new Map();
  const landed = [];
  const attackers = plans.filter((plan) => plan.army.side === 'attacker').sort((a, b) => byArrival(a.army, b.army));
  for (const plan of attackers) {
    let damage = plan.damage;
    if (shield > 0) {
      const absorbed = Math.min(shield, damage);
      shield -= absorbed;
      damage -= absorbed;
    }
    landed.push({ plan, damage });
  }
  for (const plan of plans) {
    if (plan.army.side === 'attacker') continue;
    landed.push({ plan, damage: plan.damage });
  }
  for (const hit of landed) {
    if (hit.damage <= 0) continue;
    incoming.set(hit.plan.target.id, (incoming.get(hit.plan.target.id) || 0) + hit.damage);
    if (COUNTER[hit.plan.army.unitType] === hit.plan.target.unitType) {
      counterHit.set(hit.plan.target.id, (counterHit.get(hit.plan.target.id) || 0) + hit.damage);
    }
  }
  return { shield, incoming, counterHit };
}

function livingTypes(rows, side) {
  const types = new Set();
  for (const row of rows) {
    if (row.side === side && row.troops > 0) types.add(row.unitType || 'infantry');
  }
  return types;
}

function armyScale(scaleOf, army) {
  return Math.max(1, Math.round(Number(scaleOf(army)) || 1));
}

function pushPlan(plans, army, target, scaleOf) {
  if (!army || !target || army.troops <= 0 || target.troops <= 0) return;
  plans.push({
    army,
    target,
    damage: hitDamage(army.unitType, target.unitType) * armyScale(scaleOf, army),
  });
}

/** 双方都有多个兵种时：攻方按入场顺序轮流挨打，守方按给定兵种顺序一种扣完再换下一种。 */
function buildAlternatePlans(rows, scaleOf, defenderLossOrder, attackerOrder, cursor) {
  const plans = [];
  const defTypes = livingTypes(rows, 'defender');
  const order = (Array.isArray(defenderLossOrder) ? defenderLossOrder : [])
    .map((type) => unitTypeOf(type) || (type === 'infantry' ? 'infantry' : ''))
    .filter((type) => defTypes.has(type));
  for (const type of UNIT_TYPES) {
    if (defTypes.has(type) && !order.includes(type)) order.push(type);
  }
  const focusType = order[0] || '';
  const defStacks = rows
    .filter((row) => row.side === 'defender' && row.troops > 0 && (row.unitType || 'infantry') === focusType)
    .sort(byArrival);
  let focus = null;
  let nextCursor = cursor;
  if (attackerOrder.length) {
    for (let step = 0; step < attackerOrder.length; step += 1) {
      const index = (cursor + step) % attackerOrder.length;
      if (attackerOrder[index].troops <= 0) continue;
      focus = attackerOrder[index];
      nextCursor = (index + 1) % attackerOrder.length;
      break;
    }
  }
  const attackers = attackerOrder.filter((row) => row.troops > 0).sort(byArrival);
  const room = new Map(defStacks.map((stack) => [stack.id, stack.troops]));
  for (const army of attackers) {
    let left = defStacks.length
      ? hitDamage(army.unitType, focusType) * armyScale(scaleOf, army)
      : 0;
    for (const stack of defStacks) {
      if (left <= 0) break;
      const open = room.get(stack.id) || 0;
      if (open <= 0) continue;
      const take = Math.min(open, left);
      plans.push({ army, target: stack, damage: take });
      room.set(stack.id, open - take);
      left -= take;
    }
    if (left > 0 && defStacks.length) plans.push({ army, target: defStacks[defStacks.length - 1], damage: left });
  }
  for (const army of rows) {
    if (army.side !== 'defender' || army.troops <= 0) continue;
    pushPlan(plans, army, focus, scaleOf);
  }
  for (const army of rows) {
    if (army.troops <= 0 || army.side === 'attacker' || army.side === 'defender') continue;
    const enemies = rows.filter((row) => row.side !== army.side && row.troops > 0);
    pushPlan(plans, army, pickTarget(army, enemies), scaleOf);
  }
  return { plans, focusType, nextCursor };
}

function settlePlans(plans, rows, shield, focusType) {
  const suppressed = new Set();
  let landed = landPlans(plans, shield);
  let grew = true;
  while (grew) {
    grew = false;
    for (const army of rows) {
      if (army.troops <= 0 || suppressed.has(army.id)) continue;
      if ((landed.counterHit.get(army.id) || 0) > army.troops) {
        suppressed.add(army.id);
        grew = true;
      }
    }
    if (focusType) {
      let troops = 0;
      let counter = 0;
      const ids = [];
      for (const army of rows) {
        if (army.side !== 'defender' || (army.unitType || 'infantry') !== focusType) continue;
        if (army.troops <= 0 || suppressed.has(army.id)) continue;
        troops += army.troops;
        counter += landed.counterHit.get(army.id) || 0;
        ids.push(army.id);
      }
      if (ids.length && counter > troops) {
        for (const id of ids) {
          if (!suppressed.has(id)) {
            suppressed.add(id);
            grew = true;
          }
        }
      }
    }
    if (grew) landed = landPlans(plans.filter((plan) => !suppressed.has(plan.army.id)), shield);
  }
  if (focusType) {
    const stacks = rows
      .filter((row) => row.side === 'defender' && (row.unitType || 'infantry') === focusType && row.troops > 0)
      .sort(byArrival);
    const wiped = stacks.length > 0 && stacks.every((stack) => suppressed.has(stack.id));
    if (wiped) {
      for (const stack of stacks) stack.troops = 0;
    } else {
      let pool = stacks.reduce((sum, stack) => sum + (landed.incoming.get(stack.id) || 0), 0);
      for (const stack of stacks) {
        const take = Math.min(stack.troops, pool);
        stack.troops -= take;
        pool -= take;
      }
    }
    for (const army of rows) {
      if (army.side === 'defender' && (army.unitType || 'infantry') === focusType) continue;
      army.troops = Math.max(0, army.troops - (landed.incoming.get(army.id) || 0));
    }
  } else {
    for (const army of rows) army.troops = Math.max(0, army.troops - (landed.incoming.get(army.id) || 0));
  }
  return landed.shield;
}

export function resolveExchange({ armies, wall, ticks, damageOf, defenderLossOrder }) {
  const rows = (armies || []).map((row) => ({ ...row, troops: Math.max(0, Math.floor(Number(row.troops) || 0)) }));
  let shield = Math.max(0, Math.floor(Number(wall) || 0));
  const steps = Math.max(0, Math.floor(Number(ticks) || 0));
  const scaleOf = typeof damageOf === 'function' ? damageOf : () => 1;
  const attackerOrder = rows.filter((row) => row.side === 'attacker').sort(byArrival);
  let attackerCursor = 0;
  for (let tick = 0; tick < steps; tick += 1) {
    const multi = livingTypes(rows, 'attacker').size >= 2 && livingTypes(rows, 'defender').size >= 2;
    let plans = [];
    let focusType = '';
    if (multi) {
      const built = buildAlternatePlans(rows, scaleOf, defenderLossOrder, attackerOrder, attackerCursor);
      plans = built.plans;
      focusType = built.focusType;
      attackerCursor = built.nextCursor;
    } else {
      for (const army of rows) {
        if (army.troops <= 0) continue;
        const enemies = rows.filter((row) => row.side !== army.side && row.troops > 0);
        pushPlan(plans, army, pickTarget(army, enemies), scaleOf);
      }
    }
    if (!plans.length) break;
    shield = settlePlans(plans, rows, shield, multi ? focusType : '');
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
