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

function planScale(plan) {
  const scale = Math.round(Number(plan && plan.scale) || 0);
  return scale > 0 ? scale : 1;
}

/** 城防先吸收攻方的普通伤害。城防不吃兵种克制，打在城防上的这一击也不会把克制漏给守军。 */
function landPlans(plans, shieldStart) {
  let shield = shieldStart;
  const incoming = new Map();
  const counterHit = new Map();
  const landed = [];
  const attackers = plans.filter((plan) => plan.army.side === 'attacker').sort((a, b) => byArrival(a.army, b.army));
  for (const plan of attackers) {
    let damage = plan.damage;
    let countered = COUNTER[plan.army.unitType] === plan.target.unitType;
    if (shield > 0) {
      const absorbed = Math.min(shield, planScale(plan));
      shield -= absorbed;
      damage = planScale(plan) - absorbed;
      countered = false;
    }
    landed.push({ plan, damage, countered });
  }
  for (const plan of plans) {
    if (plan.army.side === 'attacker') continue;
    landed.push({
      plan,
      damage: plan.damage,
      countered: COUNTER[plan.army.unitType] === plan.target.unitType,
    });
  }
  for (const hit of landed) {
    if (hit.damage <= 0 || hit.plan.target.unitType === 'wall') continue;
    incoming.set(hit.plan.target.id, (incoming.get(hit.plan.target.id) || 0) + hit.damage);
    if (hit.countered) {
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

function armyScale(scaleOf, army, rows) {
  return Math.max(1, Math.round(Number(scaleOf(army, rows)) || 1));
}

function pushPlan(plans, army, target, scaleOf, rows) {
  if (!army || !target || army.troops <= 0 || target.troops <= 0) return;
  const scale = armyScale(scaleOf, army, rows);
  plans.push({
    army,
    target,
    scale,
    damage: hitDamage(army.unitType, target.unitType) * scale,
  });
}

/** 每拍只让攻守各一支部队交手。被克制扣 2，否则扣 1。一方只剩一个兵种时也是这样。 */
function buildAlternatePlans(rows, scaleOf, defenderLossOrder, attackerOrder, cursor) {
  const plans = [];
  const defTypes = livingTypes(rows, 'defender');
  const order = (Array.isArray(defenderLossOrder) ? defenderLossOrder : [])
    .map((type) => unitTypeOf(type) || (type === 'infantry' ? 'infantry' : ''))
    .filter((type) => defTypes.has(type));
  for (const type of UNIT_TYPES) {
    if (defTypes.has(type) && !order.includes(type)) order.push(type);
  }
  // 农庄、市场当守方兵力，但排在所有兵种后面。城防是先打，这两种建筑是最后打。
  const structureType = ['farm', 'market'].find((type) => defTypes.has(type) && !order.includes(type)) || '';
  const focusType = order[0] || structureType || '';
  const defender = rows
    .filter((row) => row.side === 'defender' && row.troops > 0 && (row.unitType || 'infantry') === focusType)
    .sort(byArrival)[0] || null;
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
  if (focus && defender) {
    pushPlan(plans, focus, defender, scaleOf, rows);
    pushPlan(plans, defender, focus, scaleOf, rows);
  }
  for (const army of rows) {
    if (army.troops <= 0 || army.side === 'attacker' || army.side === 'defender') continue;
    const enemies = rows.filter((row) => row.side !== army.side && row.troops > 0);
    const target = pickTarget(army, enemies);
    pushPlan(plans, army, target, scaleOf, rows);
    // 单独成一方时也要挨打。被打中的那一支还手，这一方的兵力按这一拍减下去。
    pushPlan(plans, target, army, scaleOf, rows);
  }
  return { plans, focusType, nextCursor, focus };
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
  return { shield: landed.shield, counterHit: landed.counterHit };
}

export function resolveExchange({ armies, wall, ticks, elapsedMs, intervalOf, damageOf, defenderLossOrder, trace }) {
  const rows = (armies || []).map((row) => ({ ...row, troops: Math.max(0, Math.floor(Number(row.troops) || 0)) }));
  let shield = Math.max(0, Math.floor(Number(wall) || 0));
  const timed = typeof intervalOf === 'function' && elapsedMs !== undefined && elapsedMs !== null;
  let timeLeft = Math.max(0, Number(elapsedMs) || 0);
  let remainderMs = 0;
  const steps = Math.max(0, Math.floor(Number(ticks) || 0));
  const cap = timed ? 1000000 : steps;
  const scaleOf = typeof damageOf === 'function' ? damageOf : () => 1;
  const attackerOrder = rows.filter((row) => row.side === 'attacker').sort(byArrival);
  const log = Array.isArray(trace) ? trace : null;
  let attackerCursor = 0;
  let structurePrize = null;
  let tick = 0;
  for (; tick < cap; tick += 1) {
    if (timed) {
      const interval = Math.max(1, Math.round(Number(intervalOf(rows)) || 1));
      if (timeLeft < interval) {
        remainderMs = timeLeft;
        break;
      }
      timeLeft -= interval;
    }
    const beforeTroops = log ? new Map(rows.map((row) => [row.id, row.troops])) : null;
    const beforeWall = shield;
    const beforeRows = rows.map((row) => ({
      id: row.id,
      side: row.side,
      unitType: row.unitType,
      troops: row.troops,
    }));
    const built = buildAlternatePlans(rows, scaleOf, defenderLossOrder, attackerOrder, attackerCursor);
    attackerCursor = built.nextCursor;
    // 没有守军时，攻方这一拍的伤害只打在城防上，不看兵种克制。
    if (!built.plans.length && built.focus && shield > 0) {
      const scale = Math.max(1, Math.round(Number(scaleOf(built.focus)) || 1));
      built.plans.push({
        army: built.focus,
        target: { id: '__wall__', side: 'wall', unitType: 'wall', troops: shield },
        scale,
        damage: scale,
      });
    }
    if (!built.plans.length) {
      remainderMs = timeLeft;
      break;
    }
    const settled = settlePlans(built.plans, rows, shield, built.focusType);
    shield = settled.shield;
    if (!structurePrize) {
      const beforeStruct = structureTroops(beforeRows);
      const afterStruct = structureTroops(rows);
      if (beforeStruct > 0 && afterStruct <= 0) {
        structurePrize = {
          id: structureKillingStrike(built.plans, beforeRows, beforeWall),
          troops: rows.map((row) => ({ id: row.id, side: row.side, troops: row.troops })),
        };
      }
    }
    const counteredIds = new Set(settled.counterHit.keys());
    if (!log) continue;
    let attackTroops = 0;
    let defendTroops = 0;
    for (const row of rows) {
      const from = beforeTroops.get(row.id);
      const count = Math.max(0, Math.floor(Number(from !== undefined ? from : row.troops) || 0));
      if (row.side === 'attacker') attackTroops += count;
      else if (row.side === 'defender') defendTroops += count;
    }
    log.push({
      tick: tick + 1,
      attackTroops,
      defendTroops,
      wallFrom: beforeWall,
      wallTo: shield,
      countered: rows.flatMap((row) => (
        counteredIds.has(row.id)
          ? [{ side: row.side, unitType: row.unitType || 'infantry', name: row.name || '' }]
          : []
      )),
      changes: rows.flatMap((row) => {
        const from = beforeTroops.get(row.id);
        if (from === row.troops) return [];
        return [{
          id: row.id,
          side: row.side,
          unitType: row.unitType || 'infantry',
          name: row.name || '',
          from,
          to: row.troops,
          countered: counteredIds.has(row.id),
        }];
      }),
    });
  }
  const focus = nextBattleFocus(rows, scaleOf, defenderLossOrder, attackerOrder, attackerCursor);
  return {
    armies: rows,
    wall: shield,
    attackerFocusId: focus.attackerFocusId,
    defenderFocusId: focus.defenderFocusId,
    structurePrize,
    remainderMs,
  };
}

function structureTroops(rows) {
  let total = 0;
  for (const row of rows || []) {
    if (row.unitType !== 'farm' && row.unitType !== 'market') continue;
    total += Math.max(0, Math.floor(Number(row.troops) || 0));
  }
  return total;
}

/** 这一拍里把农庄或市场打到 0 的那支部队。攻方伤害先结算，和城防吸收的顺序一致。 */
function structureKillingStrike(plans, beforeRows, shield) {
  const left = new Map();
  for (const row of beforeRows || []) {
    if (row.unitType !== 'farm' && row.unitType !== 'market') continue;
    if (row.troops > 0) left.set(row.id, row.troops);
  }
  if (!left.size) return '';
  const ordered = [
    ...(plans || []).filter((plan) => plan.army.side === 'attacker').sort((a, b) => byArrival(a.army, b.army)),
    ...(plans || []).filter((plan) => plan.army.side !== 'attacker'),
  ];
  let guard = Math.max(0, Math.floor(Number(shield) || 0));
  let killer = '';
  for (const plan of ordered) {
    let damage = plan.damage;
    if (plan.army.side === 'attacker' && guard > 0) {
      const absorbed = Math.min(guard, planScale(plan));
      guard -= absorbed;
      damage = planScale(plan) - absorbed;
    }
    const prev = left.get(plan.target.id);
    if (!(prev > 0) || damage <= 0) continue;
    const next = prev - damage;
    left.set(plan.target.id, next);
    if (next <= 0) killer = plan.army.id;
  }
  const ruined = [...left.values()].every((n) => n <= 0);
  return ruined ? killer : '';
}

/** 下一拍会挨打的那一支：攻方按入场轮换，守方按扣兵顺序。 */
function nextBattleFocus(rows, scaleOf, defenderLossOrder, attackerOrder, attackerCursor) {
  const built = buildAlternatePlans(rows, scaleOf, defenderLossOrder, attackerOrder, attackerCursor);
  const defender = rows
    .filter((row) => row.side === 'defender' && row.troops > 0 && (row.unitType || 'infantry') === built.focusType)
    .sort(byArrival)[0];
  return {
    attackerFocusId: built.focus && built.focus.troops > 0 ? built.focus.id : '',
    defenderFocusId: defender ? defender.id : '',
  };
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
