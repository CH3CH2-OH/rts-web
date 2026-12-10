/**
 * 攻城战里「还没进交战的部队」怎么处理。
 * 守方驰援：交战在抵达前结束就回撤，不论城池是否被打下。
 * 攻方自己还在路上的部队：攻方兵力归零后不消失，继续前往目标城攻打。
 * 征召部队同样继续前往目标城攻打。
 */

/** 替宗主出战的征召部队：领命随军，兵力记在附庸身上，战果记给宗主。 */
export function isConscriptMarch(march) {
  if (!march) return false;
  if (march.forLord || march.vassalOrderId) return true;
  if (
    march.claimUid !== undefined
    && march.claimUid !== null
    && march.claimUid !== ''
    && (march.uid === undefined || march.uid === null || String(march.claimUid) !== String(march.uid))
  ) {
    return true;
  }
  return false;
}

/** 认出还在赶往这座城、属于胜利方的部队。占领窗口开着时不返程；窗口关闭后这些部队才原路返回。已经留在城下的部队不在此列。 */
export function shouldRecallOnCityBreak(march, attackerUid) {
  if (!march || march.status !== 'marching') return false;
  if (march.seizeHold || march.battleId) return false;
  if (march.role === 'move' || march.role === 'chase') return false;
  if (attackerUid === undefined || attackerUid === null || attackerUid === '') return false;
  if (isConscriptMarch(march)) return String(march.claimUid) === String(attackerUid);
  return march.uid !== undefined && march.uid !== null && String(march.uid) === String(attackerUid);
}

export function isCommittedAttackerMarch(march, attackerUid) {
  if (!march || attackerUid === undefined || attackerUid === null || attackerUid === '') return false;
  if (march.role === 'chase') return false;
  if (march.supportSide === 'defender') return false;
  if (isConscriptMarch(march)) return false;
  const attacker = String(attackerUid);
  if (march.supportSide === 'attacker') return true;
  if (march.uid !== undefined && march.uid !== null && String(march.uid) === attacker && march.role !== 'move') {
    return true;
  }
  return false;
}

export function isDefenderReliefMarch(march) {
  if (!march || march.role !== 'support') return false;
  if (march.supportSide === 'attacker') return false;
  if (march.forLord || march.vassalOrderId) return false;
  return true;
}

/** 攻方兵力已经归零时，还在赶往这座城的攻方部队继续攻打，守方驰援回撤 */
export function lateArrivalDisposition(march, outcome) {
  const attackerTroops = Number(outcome && outcome.attackerTroops) || 0;
  const defenderTroops = Number(outcome && outcome.defenderTroops) || 0;
  const attackerWiped = attackerTroops <= 0 && attackerTroops <= defenderTroops;
  if (!attackerWiped) return 'return';
  if (isConscriptMarch(march) || isCommittedAttackerMarch(march, outcome && outcome.attackerUid)) return 'continue';
  return 'return';
}

/**
 * 城池被攻击时不自动出兵驰援。
 * 领主的城被打，附庸和内阁不出兵；附庸或内阁的城被打，领主也不出兵。
 * 驰援只由领主在附属面板手动发起。
 */
export function autoReinforceUids() {
  return [];
}

/** 手动驰援：只能去本势力、并且正在交战的城池 */
export function canRelieveCity({ sameFaction = false, cityInBattle = false } = {}) {
  return sameFaction === true && cityInBattle === true;
}

/**
 * 按折损间隔计算双方还剩多少兵。每过一个间隔双方各减 1，
 * 减到较少的一方归零就停，不再按固定交战时长截断。
 * 例如间隔 0.5 秒、20 对 15，打到 7.5 秒是 5 对 0。
 */
/**
 * 集团内按到达顺序轮流扣 1 兵。cursor 是下一次该扣的军队下标。
 * 已经没有兵的军队跳过。lastHitIndex 是最后一次实际扣兵的军队。
 */
export function roundRobinRemain(armies, losses, cursor = 0) {
  const troops = (Array.isArray(armies) ? armies : []).map((army) => Math.max(0, Math.round(Number(army && army.troops) || 0)));
  const count = troops.length;
  if (!count) return { troops, cursor: 0, lastHitIndex: -1 };
  let index = ((Math.round(Number(cursor) || 0) % count) + count) % count;
  let lastHitIndex = -1;
  let left = Math.max(0, Math.round(Number(losses) || 0));
  let guard = 0;
  const limit = left * count + count + 1;
  while (left > 0 && troops.some((n) => n > 0) && guard < limit) {
    if (troops[index] > 0) {
      troops[index] -= 1;
      lastHitIndex = index;
      left -= 1;
    }
    index = (index + 1) % count;
    guard += 1;
  }
  return { troops, cursor: index, lastHitIndex };
}

/** 打出最后 1 点伤害的军队还有兵、并且能够占领时，由它获得城池。不能占领或兵力归零则顺延到后面第一支还有兵且能够占领的军队。 */
export function cityTakerIndex(troops, lastHitIndex, canTake) {
  const list = Array.isArray(troops) ? troops : [];
  if (!list.length || lastHitIndex < 0 || lastHitIndex >= list.length) return -1;
  const allowed = (index) => !Array.isArray(canTake) || canTake[index] !== false;
  if (list[lastHitIndex] > 0 && allowed(lastHitIndex)) return lastHitIndex;
  for (let step = 1; step <= list.length; step += 1) {
    const index = (lastHitIndex + step) % list.length;
    if (list[index] > 0 && allowed(index)) return index;
  }
  return -1;
}

/** 折损加速看攻守双方里人数更多的那一方。 */
export function lossTierHeadcount(attacker, defender) {
  const attack = Math.max(0, Math.floor(Number(attacker) || 0));
  const defend = Math.max(0, Math.floor(Number(defender) || 0));
  return Math.max(attack, defend);
}

/** 当前人数超过的最高一档。没超过任何一档时没有加速，也没有伤害倍数。 */
function activeLossTier(tiers, headcount) {
  const count = Math.max(0, Math.round(Number(headcount) || 0));
  let best = null;
  let bestTroops = -1;
  for (const tier of Array.isArray(tiers) ? tiers : []) {
    const troops = Math.round(Number(tier && tier.troops) || 0);
    if (count > troops && troops >= bestTroops) {
      bestTroops = troops;
      best = tier;
    }
  }
  return best;
}

/** 当前判断人数超过梯度人数时，用人数最高的那一档。percent 是加速比例，20 表示在基础速度上加快 20%。 */
export function lossIntervalForHeadcount(baseMs, tiers, headcount) {
  const base = Math.max(1, Math.min(60000, Math.round(Number(baseMs) || 1000)));
  const tier = activeLossTier(tiers, headcount);
  const bonus = Math.round(Number(tier && tier.percent) || 0);
  const ratio = 100 + Math.max(0, Math.min(900, bonus));
  return Math.max(1, Math.min(60000, Math.round(base * 100 / ratio)));
}

function damageLevelDecimal(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const rounded = Math.round(n * 100) / 100;
  if (rounded < min || rounded > max) return null;
  return rounded;
}

/**
 * 人数较多的一方超过较少一方的某一档倍数时，人数较多的一方按这一档填写的伤害倍数造成伤害。
 * 超过多档时用超过倍数最高的那一档。倍数可以是小数。伤害倍数 0、刚好等于、双方相同，或有一方没有兵时不加倍。
 */
export function damageRatioMultiplier(levels, attacker, defender, side) {
  const attack = Math.max(0, Math.floor(Number(attacker) || 0));
  const defend = Math.max(0, Math.floor(Number(defender) || 0));
  if (attack <= 0 || defend <= 0) return 1;
  if (side !== 'attacker' && side !== 'defender') return 1;
  const more = attack > defend ? 'attacker' : defend > attack ? 'defender' : '';
  if (side !== more) return 1;
  const smaller = Math.min(attack, defend);
  const larger = Math.max(attack, defend);
  const ratio = larger / smaller;
  let bestTimes = 0;
  let bestDamage = 1;
  for (const level of Array.isArray(levels) ? levels : []) {
    const times = damageLevelDecimal(level && level.times, 0.01, 99);
    if (times === null || times < bestTimes || !(ratio > times)) continue;
    const written = level.multiplier === undefined || level.multiplier === null || level.multiplier === '';
    const multiplier = written ? times : damageLevelDecimal(level.multiplier, 0, 99);
    if (multiplier === null || !Number.isInteger(multiplier)) continue;
    bestTimes = times;
    bestDamage = multiplier > 0 ? multiplier : 1;
  }
  return bestDamage;
}

/** 人数较多的一方是较少一方的多少倍。有一方没有兵时无法比较。 */
export function troopCountRatio(attacker, defender) {
  const attack = Math.max(0, Math.floor(Number(attacker) || 0));
  const defend = Math.max(0, Math.floor(Number(defender) || 0));
  if (attack <= 0 || defend <= 0) return null;
  return Math.round((Math.max(attack, defend) / Math.min(attack, defend)) * 100) / 100;
}

/** 这一拍的梯度加速比例、兵数差倍数，以及攻守各自的伤害倍数。倍数 1 表示这一方没有加倍。 */
export function lossTierSnapshot(tiers, attacker, defender, damageLevels) {
  const attack = Math.max(0, Math.floor(Number(attacker) || 0));
  const defend = Math.max(0, Math.floor(Number(defender) || 0));
  const tier = activeLossTier(tiers, Math.max(attack, defend));
  const percent = Math.max(0, Math.min(900, Math.round(Number(tier && tier.percent) || 0)));
  return {
    percent,
    attackTroops: attack,
    defendTroops: defend,
    troopRatio: troopCountRatio(attack, defend),
    attackMultiplier: damageRatioMultiplier(damageLevels, attack, defend, 'attacker'),
    defendMultiplier: damageRatioMultiplier(damageLevels, attack, defend, 'defender'),
  };
}

export function battleLossCounts(elapsedMs, intervalMs, attackerTroops, defenderTroops) {
  const interval = Math.max(1, Math.round(Number(intervalMs) || 0));
  const elapsed = Math.max(0, Number(elapsedMs) || 0);
  const attacker0 = Math.max(0, Math.round(Number(attackerTroops) || 0));
  const defender0 = Math.max(0, Math.round(Number(defenderTroops) || 0));
  const ticks = Math.min(Math.floor(elapsed / interval), attacker0, defender0);
  return {
    attacker: attacker0 - ticks,
    defender: defender0 - ticks,
    done: attacker0 === 0 || defender0 === 0 || ticks >= attacker0 || ticks >= defender0,
  };
}

/**
 * 多方交战沿用双方的折损：每过一个间隔，每个还有兵的一方各减 1。
 * 已经是 0 的一方不再减。减到最少的一方归零时，这一轮先停；
 * 还剩两方以上有兵就继续，只剩一方或全部归零才结束。
 */
export function multiSideLossCounts(elapsedMs, intervalMs, troops) {
  const interval = Math.max(1, Math.round(Number(intervalMs) || 0));
  const elapsed = Math.max(0, Number(elapsedMs) || 0);
  const initial = (Array.isArray(troops) ? troops : []).map((n) => Math.max(0, Math.round(Number(n) || 0)));
  const living = initial.filter((n) => n > 0);
  if (living.length <= 1) {
    return {
      troops: initial.slice(),
      done: true,
      eliminated: initial.map((n) => n <= 0),
    };
  }
  const ticks = Math.min(Math.floor(elapsed / interval), ...living);
  const next = initial.map((n) => (n > 0 ? n - ticks : 0));
  const alive = next.filter((n) => n > 0).length;
  return {
    troops: next,
    done: alive <= 1,
    eliminated: next.map((n, index) => initial[index] > 0 && n <= 0),
  };
}

/**
 * 折损后的残兵原样保留。攻方剩余更多才算攻方胜，相等或双方都归零算守方。
 */
export function settleBattleTroops(attackerTroops, defenderTroops) {
  const attacker = Math.max(0, Math.round(Number(attackerTroops) || 0));
  const defender = Math.max(0, Math.round(Number(defenderTroops) || 0));
  return {
    attackerWon: attacker > defender,
    attacker,
    defender,
  };
}

/** 交战还在进行时，领命随军和攻方援军并入这一场，无关玩家的部队不并入 */
export function joinsOngoingAttack(march, attackerUid, sameFaction) {
  if (!march || attackerUid === undefined || attackerUid === null || attackerUid === '') return false;
  if (march.uid !== undefined && march.uid !== null && String(march.uid) === String(attackerUid)) return true;
  if (march.reliefCounterattack && sameFaction) return true;
  if (isConscriptMarch(march)) {
    return march.claimUid !== undefined && march.claimUid !== null && String(march.claimUid) === String(attackerUid);
  }
  if (!sameFaction && !(march.claimUid !== undefined && String(march.claimUid) === String(attackerUid))) return false;
  return isCommittedAttackerMarch(march, attackerUid);
}

/**
 * 攻占城池后正在返程的己方部队。指定新的攻打目标时这些部队仍继续返程，不改去新城。
 * 附庸部队、征召部队、召回和守军撤回本来就不是这种返程。
 */
export function isCaptureReturnMarch(march, playerUid) {
  if (!march || march.status !== 'returning' || march.returnReason !== 'capture') return false;
  if (march.recallUsed === true) return false;
  if (!(Number(march.troops) > 0)) return false;
  if (isConscriptMarch(march)) return false;
  if (playerUid === undefined || playerUid === null || playerUid === '') return false;
  return march.uid !== undefined && march.uid !== null && String(march.uid) === String(playerUid);
}

/**
 * 从一方当前兵力里去掉某玩家的份额。
 * ownBase / supportTotal 是这一方「本体」和「援军」入场时的兵力，按这个比例拆当前剩余。
 * removeOwn 去掉本体；removeSupportInitial 再按援军入场兵力的占比去掉该玩家的援军。
 */
/**
 * 交战中补进守军的兵算这座城自己的兵，不算援军。
 * own、support 是补兵前拆开的当前剩余。援军基数改成当前剩余援军，新兵留在守军本体。
 */
export function reinforceCityGarrison(own, support, add) {
  const ownNow = Math.max(0, Math.round(Number(own) || 0));
  const supportNow = Math.max(0, Math.round(Number(support) || 0));
  const extra = Math.max(0, Math.round(Number(add) || 0));
  return {
    supportBase: ownNow + extra,
    supportTotal: supportNow,
    defender: ownNow + supportNow + extra,
  };
}

/** 新招的守军加进守军本体。交战总数和守军卡片必须一起增加，否则守军显示归零后攻方仍会继续减员。 */
export function creditGarrisonArmy(armies, add, unitType = 'infantry') {
  const extra = Math.max(0, Math.round(Number(add) || 0));
  const type = unitType === 'archer' || unitType === 'cavalry' ? unitType : 'infantry';
  const list = (Array.isArray(armies) ? armies : []).map((army) => ({ ...army }));
  if (extra <= 0) return list;
  let garrison = list.find((army) => army && army.garrison && (army.unitType || 'infantry') === type);
  if (!garrison) {
    const joinedAt = type === 'archer' ? 1 : type === 'cavalry' ? 2 : 0;
    list.push({ marchId: '', garrison: true, initial: extra, unitType: type, joinedAt });
    return list;
  }
  garrison.initial = Math.max(0, Math.round(Number(garrison.initial) || 0)) + extra;
  if (!garrison.unitType) garrison.unitType = type;
  return list;
}

export function returnSpeedMode(reason) {
  if (reason === 'capture' || reason === 'battle' || reason === 'recall') return 'inside';
  return 'attack';
}

/** 这一步是否用城内速度。返程和召回整段都用；进攻在自己的城、内阁成员的城，或内阁成员所在领主的城里用。 */
export function hopUsesInsideSpeed(mode, inZone) {
  if (mode === 'inside') return true;
  if (mode === 'attack' || mode === 'occupied') return inZone === true;
  return false;
}

export function sideTroopsAfterRemoval(total, ownBase, supportTotal, removeOwn, removeSupportInitial) {
  const troops = Math.max(0, Math.round(Number(total) || 0));
  const support = Math.max(0, Math.round(Number(supportTotal) || 0));
  const base = Math.max(0, Math.round(Number(ownBase) || 0));
  let ownShare = troops;
  let supportShare = 0;
  if (support > 0 && troops > 0) {
    const pool = base + support;
    ownShare = pool > 0 ? Math.min(troops, Math.floor((troops * base) / pool)) : 0;
    supportShare = Math.max(0, troops - ownShare);
  }
  let next = troops;
  if (removeOwn) next -= ownShare;
  const cutInitial = Math.max(0, Math.round(Number(removeSupportInitial) || 0));
  if (cutInitial > 0 && supportShare > 0 && support > 0) {
    next -= Math.min(supportShare, Math.floor((supportShare * cutInitial) / support));
  }
  return Math.max(0, next);
}
