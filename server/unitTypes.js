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
  // 弓兵克步兵，骑兵克弓兵，步兵克骑兵。被克制的一方基础伤害是 2，否则是 1。
  return COUNTER[attackerType] === defenderType ? 2 : 1;
}

function byArrival(a, b) {
  const at = Number(a.joinedAt) || 0;
  const bt = Number(b.joinedAt) || 0;
  if (at !== bt) return at - bt;
  return String(a.id || '').localeCompare(String(b.id || ''));
}

export function pickTarget(attacker, enemies, plain) {
  const live = (enemies || []).filter((row) => Math.floor(Number(row && row.troops) || 0) > 0);
  if (!attacker || !live.length) return null;
  const countered = plain ? [] : live.filter((row) => row.unitType === COUNTER[attacker.unitType]);
  const choices = countered.length ? countered : live;
  const most = Math.max(...choices.map((row) => Math.floor(Number(row.troops) || 0)));
  const tied = choices.filter((row) => Math.floor(Number(row.troops) || 0) === most);
  tied.sort(byArrival);
  return tied[0];
}

function wholeShield(value) {
  const n = Math.max(0, Number(value) || 0);
  if (n <= 1e-9) return 0;
  return Math.ceil(n - 1e-9);
}

function positiveScale(value) {
  const scale = Number(value);
  if (!Number.isFinite(scale) || scale <= 0) return 1;
  return Math.round(scale * 100) / 100;
}

function planScale(plan) {
  return positiveScale(plan && plan.scale);
}

/** 打在城防上的伤害不带人数倍伤。没单独给出时，沿用这一击的原伤害。 */
function wallHitOf(plan) {
  if (plan && plan.wallScale !== undefined && plan.wallScale !== null) return positiveScale(plan.wallScale);
  return planScale(plan);
}

/** 伤害可以是 0.5、2.5 这种小数。凑满 1 才扣 1 个兵，余数留到后面的拍。 */
function absorbDamage(army, amount) {
  let left = Math.max(0, Number(amount) || 0);
  if (left <= 0 || army.troops <= 0) return left;
  army.damageBank = (army.damageBank || 0) + left;
  while (army.troops > 0 && army.damageBank >= 1 - 1e-9) {
    army.troops -= 1;
    army.damageBank -= 1;
  }
  if (army.troops > 0) return 0;
  const spill = Math.max(0, army.damageBank);
  army.damageBank = 0;
  return spill;
}

/** 城防先吸收攻方的普通伤害。城防不吃兵种克制，打在城防上的这一击也不会把克制漏给守军。 */
function landPlans(plans, shieldStart, plain) {
  let shield = shieldStart;
  const incoming = new Map();
  const counterHit = new Map();
  const landed = [];
  const attackers = plans.filter((plan) => plan.army.side === 'attacker').sort((a, b) => byArrival(a.army, b.army));
  for (const plan of attackers) {
    let damage = plan.damage;
    let countered = !plain && COUNTER[plan.army.unitType] === plan.target.unitType;
    if (shield > 0) {
      const absorbed = Math.min(shield, wallHitOf(plan));
      shield -= absorbed;
      damage = Math.max(0, planScale(plan) - absorbed);
      countered = false;
    }
    landed.push({ plan, damage, countered });
  }
  for (const plan of plans) {
    if (plan.army.side === 'attacker') continue;
    landed.push({
      plan,
      damage: plan.damage,
      countered: !plain && COUNTER[plan.army.unitType] === plan.target.unitType,
    });
  }
  const hits = [];
  for (const hit of landed) {
    if (hit.damage <= 0 || hit.plan.target.unitType === 'wall') continue;
    hits.push({
      sourceId: hit.plan.army.id,
      targetId: hit.plan.target.id,
      damage: hit.damage,
      countered: hit.countered,
    });
    incoming.set(hit.plan.target.id, (incoming.get(hit.plan.target.id) || 0) + hit.damage);
    if (hit.countered) {
      counterHit.set(hit.plan.target.id, (counterHit.get(hit.plan.target.id) || 0) + hit.damage);
    }
  }
  return { shield, incoming, counterHit, hits };
}

function livingTypes(rows, side) {
  const types = new Set();
  for (const row of rows) {
    if (row.side === side && row.troops > 0) types.add(row.unitType || 'infantry');
  }
  return types;
}

function armyScale(scaleOf, army, rows) {
  return positiveScale(scaleOf(army, rows));
}

function pushPlan(plans, army, target, scaleOf, rows, wallScaleOf, plain) {
  if (!army || !target || army.troops <= 0 || target.troops <= 0) return;
  // 基础伤害 1。打出这一击的兵种克制对方时，对方受到的基础变成 2。再乘打出这一击的一方的伤害加成。
  // 堡垒、农庄、市场整场不形成克制，基础始终是 1。
  const bonus = armyScale(scaleOf, army, rows);
  const base = plain ? 1 : hitDamage(army.unitType, target.unitType);
  const plan = {
    army,
    target,
    scale: bonus,
    damage: base * bonus,
  };
  // 城防只吃不带人数倍伤的伤害。人数倍伤留在部队对部队的这一击上。
  if (army.side === 'attacker' && typeof wallScaleOf === 'function') {
    plan.wallScale = positiveScale(wallScaleOf(army, rows));
  }
  plans.push(plan);
}

/** 每拍服务器同时给攻守双方各发一次伤害。被克制受到 2，否则受到 1，再乘对方的伤害加成。 */
function buildAlternatePlans(rows, scaleOf, defenderLossOrder, attackerOrder, cursor, wallScaleOf, plain) {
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
    pushPlan(plans, focus, defender, scaleOf, rows, wallScaleOf, plain);
    pushPlan(plans, defender, focus, scaleOf, rows, wallScaleOf, plain);
    if (!plain) keepLoneCounterTroop(plans, rows, focus, defender);
  }
  for (const army of rows) {
    if (army.troops <= 0 || army.side === 'attacker' || army.side === 'defender') continue;
    const enemies = rows.filter((row) => row.side !== army.side && row.troops > 0);
    const target = pickTarget(army, enemies, plain);
    pushPlan(plans, army, target, scaleOf, rows, wallScaleOf, plain);
    // 单独成一方时也要挨打。被打中的那一支还手，这一方的兵力按这一拍减下去。
    pushPlan(plans, target, army, scaleOf, rows, wallScaleOf, plain);
  }
  return { plans, focusType, nextCursor, focus };
}

function sideTroopTotal(rows, side) {
  let total = 0;
  for (const row of rows) {
    if (row.side === side) total += Math.max(0, row.troops);
  }
  return total;
}

/** 没有人数差加成、双方各只剩 1 兵、又形成克制时，被克制的一方归零，克制的一方留下这 1 兵。 */
function keepLoneCounterTroop(plans, rows, attacker, defender) {
  if (sideTroopTotal(rows, 'attacker') !== 1 || sideTroopTotal(rows, 'defender') !== 1) return;
  const outgoing = plans.find((plan) => plan.army === attacker && plan.target === defender);
  const incoming = plans.find((plan) => plan.army === defender && plan.target === attacker);
  if (!outgoing || !incoming || outgoing.scale !== 1 || incoming.scale !== 1) return;
  const attackerCounters = COUNTER[attacker.unitType] === defender.unitType;
  const defenderCounters = COUNTER[defender.unitType] === attacker.unitType;
  if (attackerCounters === defenderCounters) return;
  if (attackerCounters) incoming.damage = 0;
  else outgoing.damage = 0;
}

/** 伤害加上已积的零头，超过这支部队现有人数，才算溢出。刚好打光不算溢出。 */
function damageOverflows(army, damage) {
  if (!army || army.troops <= 0 || damage <= 0) return false;
  const bank = Math.max(0, Number(army.damageBank) || 0);
  return damage + bank > army.troops + 1e-9;
}

function settlePlans(plans, rows, shield, plain) {
  // 两边的伤害按开打前的兵力同时算好。超过这支部队人数的部分丢掉，不转给其他部队。
  // 某一支被打出溢出时直接归零，它这一拍打出的伤害不再落到对方身上。两边都溢出时仍然对扣。
  const landed = landPlans(plans, shield, plain);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const overflow = new Set();
  for (const [id, damage] of landed.incoming) {
    if (damageOverflows(byId.get(id), damage)) overflow.add(id);
  }
  const spared = new Map();
  const sparedCounter = new Map();
  for (const hit of landed.hits) {
    if (!overflow.has(hit.sourceId) || overflow.has(hit.targetId)) continue;
    spared.set(hit.targetId, (spared.get(hit.targetId) || 0) + hit.damage);
    if (hit.countered) sparedCounter.set(hit.targetId, (sparedCounter.get(hit.targetId) || 0) + hit.damage);
  }
  for (const [id, damage] of landed.incoming) {
    const army = byId.get(id);
    if (!army) continue;
    absorbDamage(army, Math.max(0, damage - (spared.get(id) || 0)));
  }
  for (const [id, amount] of sparedCounter) {
    const left = (landed.counterHit.get(id) || 0) - amount;
    if (left <= 1e-9) landed.counterHit.delete(id);
    else landed.counterHit.set(id, left);
  }
  return { shield: landed.shield, counterHit: landed.counterHit };
}

export function resolveExchange({ armies, wall, ticks, elapsedMs, intervalOf, damageOf, wallDamageOf, defenderLossOrder, trace, plainCombat }) {
  const rows = (armies || []).map((row) => ({ ...row, troops: Math.max(0, Math.floor(Number(row.troops) || 0)) }));
  let shield = Math.max(0, Math.floor(Number(wall) || 0));
  const timed = typeof intervalOf === 'function' && elapsedMs !== undefined && elapsedMs !== null;
  let timeLeft = Math.max(0, Number(elapsedMs) || 0);
  let remainderMs = 0;
  const steps = Math.max(0, Math.floor(Number(ticks) || 0));
  const cap = timed ? 1000000 : steps;
  const scaleOf = typeof damageOf === 'function' ? damageOf : () => 1;
  const wallScaleOf = typeof wallDamageOf === 'function' ? wallDamageOf : null;
  const plain = plainCombat === true;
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
    const built = buildAlternatePlans(rows, scaleOf, defenderLossOrder, attackerOrder, attackerCursor, wallScaleOf, plain);
    attackerCursor = built.nextCursor;
    // 城防还没归零时，这一拍只扣城防。守军先不进交战，也不还手。
    // 城防归零后的下一拍，才按本场抽好的顺序打一支守军部队。
    if (!plain && wholeShield(shield) > 0 && built.focus) {
      const scale = wallScaleOf
        ? positiveScale(wallScaleOf(built.focus, rows))
        : positiveScale(scaleOf(built.focus, rows));
      built.plans = [{
        army: built.focus,
        target: { id: '__wall__', side: 'wall', unitType: 'wall', troops: shield },
        scale,
        wallScale: scale,
        damage: scale,
      }];
    }
    if (!built.plans.length) {
      remainderMs = timeLeft;
      break;
    }
    const settled = settlePlans(built.plans, rows, shield, plain);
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
      wallFrom: wholeShield(beforeWall),
      wallTo: wholeShield(shield),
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
    wall: wholeShield(shield),
    attackerFocusId: focus.attackerFocusId,
    defenderFocusId: wholeShield(shield) > 0 ? '' : focus.defenderFocusId,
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
      const absorbed = Math.min(guard, wallHitOf(plan));
      guard -= absorbed;
      damage = Math.max(0, planScale(plan) - absorbed);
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
