import { UNIT_TYPES, hitDamage } from './unitTypes.js';
import { estimateFight } from './botPlan.js';
import { defaultBotPlanConfig, readBotPlanConfig } from './botConfig.js';

function planCfg(planConfig) {
  const parsed = readBotPlanConfig(planConfig);
  return parsed.ok ? parsed.config : defaultBotPlanConfig();
}

const PROBE_TROOPS = 3;
const PROBE_FAIL_SWITCH = 3;
const BARRACKS_ORDER = ['barracks', 'archerBarracks', 'cavalryBarracks'];

export function defaultBotThresholds() {
  return {
    surviveFoodDays: 1,
    recruitFoodDaysAfter: 2,
    expandMinTroops: 30,
    garrisonMin: 10,
    expandFoodDaysAfter: 2,
  };
}

function buildingCost(rules, id) {
  const row = (rules.buildings || []).find((item) => item && item.id === id && item.enabled !== false);
  return row || null;
}

function buildingAtMax(city, def) {
  const max = Math.max(0, Math.floor(Number(def && def.maxCount) || 0));
  if (!def || max <= 0) return false;
  const have = Math.max(0, Math.floor(Number(city && city.built && city.built[def.id]) || 0));
  return have >= max;
}

function canBuildHere(city, query, def) {
  if (!city || !def || buildingAtMax(city, def)) return false;
  const troops = city.troops != null ? Number(city.troops) || 0 : Number(query.marchTroops) || 0;
  return (Number(city.money) || Number(query.money) || 0) >= def.costMoney
    && (Number(city.food) || Number(query.food) || 0) >= def.costFood
    && troops >= Math.max(0, Math.floor(Number(def.costTroops) || 0));
}

function cityHasRecruitJob(city) {
  if (!city) return false;
  if (city.recruit) return true;
  return Array.isArray(city.recruits) && city.recruits.length > 0;
}

function cityRecruitUnit(city) {
  if (city && city.recruit && city.recruit.unitType) return city.recruit.unitType;
  const row = city && Array.isArray(city.recruits) ? city.recruits.find((item) => item && item.unitType) : null;
  return (row && row.unitType) || '';
}

function cityUnit(city, unitType) {
  if (!city) return 0;
  if (city[unitType] != null) return Math.max(0, Math.floor(Number(city[unitType]) || 0));
  if (unitType === 'infantry') return Math.max(0, Math.floor(Number(city.troops) || 0));
  return 0;
}

function cityTroops(city) {
  const typed = UNIT_TYPES.reduce((sum, type) => sum + cityUnit(city, type), 0);
  return typed > 0 ? typed : Math.max(0, Math.floor(Number(city && city.troops) || 0));
}

function marchStillOut(march) {
  return !!(march && march.status !== 'returning' && march.status !== 'garrison');
}

function ownMarchTo(facts, cityId) {
  if (!cityId) return false;
  return ((facts && facts.marches) || []).some((march) => (
    march && march.isOwn && String(march.targetCityId || '') === String(cityId) && marchStillOut(march)
  ));
}

function battleDefenderIntel(battle) {
  const kinds = { infantry: 0, archer: 0, cavalry: 0 };
  for (const row of battle.defenderPlayers || []) {
    for (const kind of row.kinds || []) {
      if (kinds[kind.unitType] == null) continue;
      kinds[kind.unitType] += Math.max(0, Math.floor(Number(kind.troops) || 0));
    }
  }
  const typed = kinds.infantry + kinds.archer + kinds.cavalry;
  const troops = Math.max(typed, Math.max(0, Math.floor(Number(battle.defenderTroops) || 0)));
  if (typed <= 0 && troops > 0) kinds.infantry = troops;
  return { troops, ...kinds };
}

function ownBattleIntel(facts, cityId, selfId, watchOtherBattles) {
  let seen = null;
  for (const battle of (facts && facts.battles) || []) {
    if (!battle || String(battle.cityId || '') !== String(cityId)) continue;
    const intel = battleDefenderIntel(battle);
    const attackers = Array.isArray(battle.attackerPlayers) ? battle.attackerPlayers : [];
    const own = attackers.some((row) => row && (row.id === selfId || Number(row.uid) === Number(facts && facts.uid)))
      || (battle.attacker && (battle.attacker.id === selfId || Number(battle.attacker.uid) === Number(facts && facts.uid)));
    if (own) return intel;
    if (watchOtherBattles === 0) continue;
    if (!seen) seen = intel;
  }
  return seen;
}

export function syncBotProbes(mind, facts, map, selfId, planConfig) {
  const watchOtherBattles = planCfg(planConfig).watchOtherBattles;
  const probes = {};
  const cities = map && Array.isArray(map.cities) ? map.cities : [];
  for (const [cityId, row] of Object.entries((mind && mind.probes) || {})) {
    if (!row) continue;
    const city = cities.find((item) => item && item.id === cityId) || null;
    if (city && city.ownerId === selfId) continue;
    const ownerId = city ? (city.ownerId || '') : (row.ownerId || '');
    if (city && String(ownerId) !== String(row.ownerId || '')) continue;
    const next = {
      ownerId,
      lastSend: Math.max(0, Math.floor(Number(row.lastSend) || 0)),
      failures: Math.max(0, Math.floor(Number(row.failures) || 0)),
      known: row.known === true,
      troops: Math.max(0, Math.floor(Number(row.troops) || 0)),
      infantry: Math.max(0, Math.floor(Number(row.infantry) || 0)),
      archer: Math.max(0, Math.floor(Number(row.archer) || 0)),
      cavalry: Math.max(0, Math.floor(Number(row.cavalry) || 0)),
      nextSend: Math.max(0, Math.floor(Number(row.nextSend) || 0)),
      out: row.out === true,
    };
    const intel = ownBattleIntel(facts, cityId, selfId, watchOtherBattles);
    if (intel) {
      next.known = true;
      next.troops = intel.troops;
      next.infantry = intel.infantry;
      next.archer = intel.archer;
      next.cavalry = intel.cavalry;
    }
    if (ownMarchTo(facts, cityId)) {
      next.out = true;
    } else if (row.out) {
      next.out = false;
      next.failures += 1;
      if (!next.known) next.nextSend = Math.max(1, (next.lastSend || PROBE_TROOPS) * 2);
    }
    probes[cityId] = next;
  }
  for (const battle of (facts && facts.battles) || []) {
    const cityId = battle && battle.cityId ? String(battle.cityId) : '';
    if (!cityId || probes[cityId]) continue;
    const city = cities.find((item) => item && String(item.id) === cityId) || null;
    if (!city || city.ownerId === selfId) continue;
    const intel = ownBattleIntel(facts, cityId, selfId, watchOtherBattles);
    if (!intel) continue;
    probes[cityId] = {
      ownerId: city.ownerId || '',
      lastSend: 0,
      failures: 0,
      known: true,
      troops: intel.troops,
      infantry: intel.infantry,
      archer: intel.archer,
      cavalry: intel.cavalry,
      nextSend: 0,
      out: ownMarchTo(facts, cityId),
    };
  }
  return probes;
}

export function rememberProbeAttack(probes, cityId, ownerId, sources) {
  if (!cityId) return probes || {};
  const next = { ...(probes || {}) };
  const lastSend = (sources || []).reduce((sum, row) => sum + Math.max(0, Math.floor(Number(row && row.troops) || 0)), 0);
  const prev = next[cityId] || {};
  next[cityId] = {
    ownerId: ownerId || '',
    lastSend,
    failures: Math.max(0, Math.floor(Number(prev.failures) || 0)),
    known: prev.known === true,
    troops: Math.max(0, Math.floor(Number(prev.troops) || 0)),
    infantry: Math.max(0, Math.floor(Number(prev.infantry) || 0)),
    archer: Math.max(0, Math.floor(Number(prev.archer) || 0)),
    cavalry: Math.max(0, Math.floor(Number(prev.cavalry) || 0)),
    nextSend: Math.max(0, Math.floor(Number(prev.nextSend) || 0)),
    out: true,
  };
  return next;
}

function cityReadyBuilt(city) {
  if (city && city.readyBuilt && typeof city.readyBuilt === 'object') return city.readyBuilt;
  return (city && city.built) || {};
}

function barracksReady(city) {
  const built = cityReadyBuilt(city);
  return BARRACKS_ORDER.every((id) => Math.max(0, Math.floor(Number(built[id]) || 0)) >= 1);
}

function canRecruitUnit(city, unitType) {
  const built = cityReadyBuilt(city);
  if (unitType === 'infantry') return true;
  if (unitType === 'archer') return Math.max(0, Math.floor(Number(built.archerBarracks) || 0)) >= 1;
  if (unitType === 'cavalry') return Math.max(0, Math.floor(Number(built.cavalryBarracks) || 0)) >= 1;
  return false;
}

function counterType(defenderType) {
  return UNIT_TYPES.find((type) => hitDamage(type, defenderType) === 2) || 'infantry';
}

function knownMajorityType(probe) {
  if (!probe || probe.known !== true) return '';
  let best = 'infantry';
  let most = -1;
  for (const type of UNIT_TYPES) {
    const count = Math.max(0, Math.floor(Number(probe[type]) || 0));
    if (count > most) {
      most = count;
      best = type;
    }
  }
  return most > 0 ? best : 'infantry';
}

function preferredAttackUnit(query, target) {
  const probe = target && query.probes ? query.probes[target.id] : null;
  if (probe && probe.known) return counterType(knownMajorityType(probe));
  const units = query.units || {};
  if (Math.max(0, Number(units.infantry) || 0) > 0) return 'infantry';
  let best = 'infantry';
  let most = -1;
  for (const type of UNIT_TYPES) {
    const count = Math.max(0, Number(units[type]) || 0);
    if (count > most) {
      most = count;
      best = type;
    }
  }
  return best;
}

function matchDay(query) {
  return Math.max(0, Math.floor(Number(query && query.day) || 0));
}

function siegeFloor(query) {
  const day = matchDay(query);
  const own = Math.max(0, Math.floor(Number(query && query.marchTroops) || 0));
  if (day < 20) return PROBE_TROOPS;
  const byDay = PROBE_TROOPS + Math.floor((day - 10) / 2);
  const ratio = Math.min(0.6, (day - 10) / 180);
  const byArmy = Math.floor(own * ratio);
  return Math.max(PROBE_TROOPS, byDay, byArmy);
}

function usableGarrison(row) {
  if (!row || row.isOwn === false) return false;
  if (String(row.status || '') !== 'garrison') return false;
  if (row.battleId || row.seizeHold) return false;
  if (row.decoyArmy) return false;
  return Math.max(0, Math.floor(Number(row.troops) || 0)) > 0 && !!(row.id || row.marchId);
}

function garrisonTroops(query) {
  return ((query && query.garrisons) || []).reduce((sum, row) => (
    usableGarrison(row) ? sum + Math.max(0, Math.floor(Number(row.troops) || 0)) : sum
  ), 0);
}

function ownArmy(query) {
  const listed = (query.cities || []).reduce((sum, city) => sum + (city && city.id ? cityTroops(city) : 0), 0);
  const field = garrisonTroops(query);
  if (listed > 0 || field > 0) return listed + field;
  return Math.max(0, Math.floor(Number(query && query.marchTroops) || 0));
}

function ownFieldGarrisons(facts) {
  return ((facts && facts.marches) || []).filter((row) => row && row.isOwn && usableGarrison({ ...row, isOwn: true }));
}

function knownDefend(query, target) {
  const probe = target && query.probes ? query.probes[target.id] : null;
  if (!probe || !probe.known) return null;
  return {
    troops: Math.max(0, Math.floor(Number(probe.troops) || 0)),
    infantry: Math.max(0, Math.floor(Number(probe.infantry) || 0)),
    archer: Math.max(0, Math.floor(Number(probe.archer) || 0)),
    cavalry: Math.max(0, Math.floor(Number(probe.cavalry) || 0)),
  };
}

function plannedKnownSend(query, target) {
  const defend = knownDefend(query, target);
  if (!defend) return 0;
  const own = {
    infantry: Math.max(0, Math.floor(Number(query.units && query.units.infantry) || 0)),
    archer: Math.max(0, Math.floor(Number(query.units && query.units.archer) || 0)),
    cavalry: Math.max(0, Math.floor(Number(query.units && query.units.cavalry) || 0)),
    troops: ownArmy(query),
  };
  if (own.troops <= 0) return 0;
  const levels = Array.isArray(query.battleDamageLevels) ? query.battleDamageLevels : [];
  const win = estimateFight(own, defend, levels);
  if (win.win) {
    for (let send = 1; send <= own.troops; send += 1) {
      const slice = { infantry: 0, archer: 0, cavalry: 0, troops: send };
      const preferred = preferredAttackUnit(query, target);
      slice[preferred] = Math.min(send, Math.max(0, Math.floor(Number(query.units && query.units[preferred]) || 0)));
      slice.troops = slice.infantry + slice.archer + slice.cavalry || send;
      if (slice.infantry + slice.archer + slice.cavalry <= 0) slice.infantry = send;
      if (estimateFight(slice, defend, levels).win) return send;
    }
    return own.troops;
  }
  if (win.weakened) return own.troops;
  return 0;
}

function knownNeed(query, target) {
  return plannedKnownSend(query, target);
}

function canAffordKnown(query, target) {
  const probe = target && query.probes ? query.probes[target.id] : null;
  if (!probe || !probe.known) return ownArmy(query) >= 1;
  return plannedKnownSend(query, target) >= 1;
}

function sendNeed(query, target) {
  const floor = siegeFloor(query);
  const probe = target && query.probes ? query.probes[target.id] : null;
  if (probe && probe.known) return plannedKnownSend(query, target);
  if (probe && probe.nextSend) return Math.max(floor, Math.floor(Number(probe.nextSend) || 0));
  if (probe && probe.failures > 0 && !probe.known) {
    return Math.max(floor, (Math.floor(Number(probe.lastSend) || PROBE_TROOPS) * 2));
  }
  return floor;
}

function attackKeep(query, target, garrisonMin) {
  const probe = target && query.probes ? query.probes[target.id] : null;
  if (probe && probe.known) return 0;
  return garrisonMin;
}

function unitOrder(preferred) {
  return [preferred, ...UNIT_TYPES.filter((type) => type !== preferred)];
}

function pickRecruitUnit(query, main) {
  const target = query.expandTarget || query.victoryTarget || query.followTarget || null;
  const probe = target && query.probes ? query.probes[target.id] : null;
  if (probe && probe.known) {
    const want = counterType(knownMajorityType(probe));
    const have = Math.max(0, Number(query.units && query.units[want]) || 0);
    if (canRecruitUnit(main, want) && have < sendNeed(query, target)) return want;
  }
  if (!barracksReady(main)) return 'infantry';
  const options = UNIT_TYPES.filter((type) => canRecruitUnit(main, type));
  options.sort((a, b) => (
    (Math.max(0, Number(query.units && query.units[a]) || 0) - Math.max(0, Number(query.units && query.units[b]) || 0))
    || UNIT_TYPES.indexOf(a) - UNIT_TYPES.indexOf(b)
  ));
  return options[0] || 'infantry';
}

function pickBuild(city, query, rules, thresholds) {
  const field = buildingCost(rules, 'field');
  const market = buildingCost(rules, 'market');
  const foodTight = Number(query.foodDays) < thresholds.recruitFoodDaysAfter;
  const wantField = field && (Number(query.foodDays) <= Number(query.money) || !market);
  const preferred = wantField ? field : market;
  const fallback = preferred === field ? market : field;
  const economy = canBuildHere(city, query, preferred)
    ? preferred
    : (canBuildHere(city, query, fallback) ? fallback : null);
  if (foodTight && economy) return economy;
  for (const id of BARRACKS_ORDER) {
    const def = buildingCost(rules, id);
    const have = Math.max(0, Math.floor(Number(city && city.built && city.built[id]) || 0));
    if (have >= 1) continue;
    if (canBuildHere(city, query, def)) return def;
  }
  return economy;
}

function recruitPayOf(query, main, payKind) {
  if (main && main[payKind] != null) return Math.max(0, Number(main[payKind]) || 0);
  return Math.max(0, Number(payKind === 'food' ? query.food : query.money) || 0);
}

function stockpileReserve(pick, payKind) {
  if (!pick) return 0;
  return Math.max(0, Math.floor(Number(payKind === 'food' ? pick.costFood : pick.costMoney) || 0));
}

function economyBuildReady(query) {
  return !!(query && query.stockpileReady && (query.buildId === 'field' || query.buildId === 'market'));
}

export function fillBotActionQueries(query, facts, thresholds, mind) {
  const rules = (facts && facts.rules) || {};
  const t = { ...defaultBotThresholds(), ...(thresholds || {}) };
  const next = { ...query };
  if (next.day == null) next.day = facts && facts.resources ? facts.resources.day : 0;
  next.probes = (mind && mind.probes) || query.probes || {};
  next.battleDamageLevels = Array.isArray(rules.battleDamageLevels) ? rules.battleDamageLevels : [];
  if (!Array.isArray(next.garrisons)) next.garrisons = ownFieldGarrisons(facts);
  next.surviveReady = Number(query.foodDays) < t.surviveFoodDays;
  const main = (query.cities || []).find((row) => row && row.isMain) || (query.cities || [])[0] || query.mainCity;
  next.recruiting = cityHasRecruitJob(main);
  next.recruitingUnit = cityRecruitUnit(main) || 'infantry';
  next.recruitSwitchReady = false;

  const city = (query.cities || []).find((row) => row && row.isMain) || (query.cities || [])[0] || null;
  const pending = Number(query.pendingBuilds) || 0;
  const limit = Math.max(0, Math.floor(Number(rules.buildingLimit) || 0));
  const slots = city && limit > 0 ? Math.max(0, limit - (Number(city.buildingCount) || 0)) : 0;
  next.freeSlots = slots;
  const pick = pickBuild(city, query, rules, t);
  const canPay = !!pick;
  next.stockpileReady = !next.surviveReady && slots > 0 && pending < (Number(rules.maxConcurrentBuilds) || 0) && !!canPay;
  next.buildCityId = next.stockpileReady ? city.id : '';
  next.buildId = next.stockpileReady ? pick.id : '';

  const price = Math.max(1, Math.floor(Number(rules.recruitPrice) || 1));
  const payKind = rules.recruitPayKind === 'food' ? 'food' : 'money';
  const pay = recruitPayOf(query, main, payKind);
  const reserve = next.stockpileReady ? stockpileReserve(pick, payKind) : 0;
  const afford = Math.floor(Math.max(0, pay - reserve) / price);
  const upkeep = Math.max(0, Math.floor(Number(rules.troopFoodPerDay) || 0)) || 1;
  const food = Number(query.food) || 0;
  const troops = Number(query.marchTroops) || 0;
  let recruitQty = 0;
  for (let n = afford; n >= 1; n -= 1) {
    const days = (troops + n) > 0 ? food / ((troops + n) * upkeep) : 99;
    if (days >= t.recruitFoodDaysAfter) {
      recruitQty = n;
      break;
    }
  }
  next.recruitQty = recruitQty;

  Object.assign(next, pickExpand(next, t));
  Object.assign(next, pickVictory(next, t));
  Object.assign(next, pickFollow(next, t));
  next.recruitUnit = pickRecruitUnit(next, main);
  next.recruitReady = !next.surviveReady && !economyBuildReady(next) && recruitQty >= 1 && !!query.mainCity && !next.recruiting
    && canRecruitUnit(main, next.recruitUnit);
  next.recruitSwitchReady = !next.surviveReady && next.recruiting && next.recruitingUnit === 'infantry'
    && next.recruitUnit && next.recruitUnit !== 'infantry' && canRecruitUnit(main, next.recruitUnit);
  return next;
}

export function recruitSwitchIssues(query) {
  const cityId = query && query.mainCity && query.mainCity.id;
  if (!cityId || !query.recruitSwitchReady) return [];
  return [{
    branch: 'recruit',
    command: 'cancel-recruit',
    args: { cityId, unitType: query.recruitingUnit || 'infantry' },
    title: '改招',
  }];
}

function parseRejectedKey(key) {
  const text = String(key || '');
  const first = text.indexOf(':');
  const second = text.indexOf(':', first + 1);
  if (first < 0 || second < 0) return null;
  try {
    return {
      branch: text.slice(0, first),
      command: text.slice(first + 1, second),
      args: JSON.parse(text.slice(second + 1)),
    };
  } catch {
    return null;
  }
}

function targetIsAttackable(query, target) {
  if (!target || !target.id) return false;
  if (target.attackable === true) return true;
  return (query.neighbors || []).some((row) => row && row.id === target.id && row.attackable);
}

function cityDistance(city, target) {
  if (!city || !target) return 99;
  return Math.abs((Number(city.x) || 0) - (Number(target.x) || 0))
    + Math.abs((Number(city.y) || 0) - (Number(target.y) || 0));
}

function collectAttackSources(query, target, want, garrisonMin, preferred) {
  const cities = [...(query.cities || [])].filter((row) => row && row.id);
  cities.sort((a, b) => cityDistance(a, target) - cityDistance(b, target) || String(a.id).localeCompare(String(b.id)));
  const fields = ((query && query.garrisons) || []).filter((row) => usableGarrison(row));
  const sources = [];
  let left = want;
  for (const unitType of unitOrder(preferred)) {
    for (const city of cities) {
      const spareTotal = Math.max(0, cityTroops(city) - garrisonMin);
      const already = sources.filter((row) => row.cityId === city.id).reduce((sum, row) => sum + row.troops, 0);
      const spare = Math.max(0, Math.min(cityUnit(city, unitType), spareTotal - already));
      if (spare < 1) continue;
      const take = Math.min(spare, left);
      sources.push({ type: 'city', cityId: city.id, unitType, troops: take });
      left -= take;
      if (left <= 0) return sources;
    }
    for (const row of fields) {
      if ((row.unitType || 'infantry') !== unitType) continue;
      const marchId = String(row.marchId || row.id || '');
      const already = sources.filter((item) => item.marchId === marchId).reduce((sum, item) => sum + item.troops, 0);
      const spare = Math.max(0, Math.floor(Number(row.troops) || 0) - already);
      if (spare < 1) continue;
      const take = Math.min(spare, left);
      sources.push({ type: 'garrison', marchId, unitType, troops: take });
      left -= take;
      if (left <= 0) return sources;
    }
  }
  return sources;
}

function pickAttackSources(query, target, need, garrisonMin) {
  const want = Math.max(0, Math.floor(Number(need) || 0));
  if (want < 1) return [];
  const keep = Math.max(0, Math.floor(Number(garrisonMin) || 0));
  const preferred = preferredAttackUnit(query, target);
  const total = (query.cities || []).reduce((sum, city) => sum + (city && city.id ? cityTroops(city) : 0), 0)
    + garrisonTroops(query);
  if (total < 1) return [];
  const send = Math.min(want, total);
  const preferredSources = collectAttackSources(query, target, send, keep, preferred);
  const preferredCount = preferredSources.reduce((sum, row) => sum + row.troops, 0);
  if (preferredCount >= send) return preferredSources;
  const keepOne = collectAttackSources(query, target, send, 1, preferred);
  const keepOneCount = keepOne.reduce((sum, row) => sum + row.troops, 0);
  if (keepOneCount >= send) return keepOne;
  if (total > send) {
    const spare = collectAttackSources(query, target, total - 1, 1, preferred);
    if (spare.reduce((sum, row) => sum + row.troops, 0) >= 1) return spare;
  }
  return collectAttackSources(query, target, send, 0, preferred);
}

function attackPlan(query, raw, thresholds) {
  const t = { ...defaultBotThresholds(), ...(thresholds || {}) };
  const target = raw && raw.id
    ? { id: raw.id, x: raw.x, y: raw.y, ownerId: raw.ownerId || '' }
    : null;
  const sources = target && targetIsAttackable(query, raw) && canAffordKnown(query, raw)
    ? pickAttackSources(query, raw, sendNeed(query, raw), attackKeep(query, raw, t.garrisonMin))
    : [];
  return { target, sources, ready: sources.length > 0 };
}

function pickVictory(query, thresholds) {
  const t = { ...defaultBotThresholds(), ...(thresholds || {}) };
  const raw = query.lastHighest && query.lastHighest.id ? query.lastHighest : (query.leaderCity || null);
  const plan = attackPlan(query, raw, thresholds);
  return {
    victoryTarget: plan.target,
    victorySources: plan.sources,
    victoryReady: plan.ready && Number(query.foodDays) >= t.surviveFoodDays,
  };
}

function neighborOpen(query, row) {
  if (!row || !row.attackable) return false;
  const probe = query.probes && query.probes[row.id];
  if (probe && probe.out) return false;
  return true;
}

function pickFollow(query, thresholds) {
  const last = query.lastHighest;
  const empty = { followTarget: null, followSources: [], followReady: false };
  if (!last || !last.id || !last.ownerId) return empty;
  if (pickVictory(query, thresholds).victoryReady) return empty;
  const candidates = (query.neighbors || [])
    .filter((row) => neighborOpen(query, row) && row.ownerId === last.ownerId && row.id !== last.id)
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  for (const row of candidates) {
    const plan = attackPlan(query, row, thresholds);
    if (!plan.ready) continue;
    return {
      followTarget: plan.target,
      followSources: plan.sources,
      followReady: plan.ready && Number(query.foodDays) >= defaultBotThresholds().surviveFoodDays,
    };
  }
  return empty;
}

function expandCandidates(query) {
  const neighbors = (query.neighbors || []).filter((row) => neighborOpen(query, row) && canAffordKnown(query, row));
  const maxLevel = neighbors.reduce((max, row) => Math.max(max, Number(row && row.level) || 0), 0);
  const hasLower = neighbors.some((row) => (Number(row && row.level) || 0) < maxLevel);
  const fresh = neighbors.filter((row) => {
    if (hasLower && (Number(row && row.level) || 0) >= maxLevel) return true;
    const probe = query.probes && query.probes[row.id];
    return !(probe && probe.failures >= PROBE_FAIL_SWITCH);
  });
  const pool = fresh.length ? fresh : neighbors;
  pool.sort((a, b) => (
    (Number(b.level) || 0) - (Number(a.level) || 0)
    || Number(b.neutral) - Number(a.neutral)
    || (Number(a.hops) || 0) - (Number(b.hops) || 0)
    || String(a.id).localeCompare(String(b.id))
  ));
  return pool;
}

function pickExpand(query, thresholds) {
  const t = { ...defaultBotThresholds(), ...(thresholds || {}) };
  const target = expandCandidates(query)[0] || null;
  const expandSources = target ? pickAttackSources(query, target, sendNeed(query, target), attackKeep(query, target, t.garrisonMin)) : [];
  return {
    expandTarget: target,
    expandSources,
    expandReady: expandSources.length > 0 && Number(query.foodDays) >= t.surviveFoodDays,
  };
}

export function botPhaseOneActionTable() {
  return [
    { id: 'survive', title: '保命', supported: true, commands: ['cancel-recruit', 'recall-march'] },
    { id: 'stockpile', title: '屯田', supported: true, commands: ['build'] },
    { id: 'recruit', title: '招兵', supported: true, commands: ['recruit-troops'] },
    { id: 'expand', title: '扩张', supported: true, commands: ['attack'] },
    { id: 'victory', title: '攻坚', supported: true, commands: ['attack'] },
    { id: 'seize', title: '留守', supported: true, commands: ['vassal-choice'] },
    { id: 'alliance', title: '结盟', supported: false, commands: ['vassal-request', 'vassal-response', 'vassal-cabinet-apply'] },
    { id: 'scheme', title: '计谋', supported: false, commands: ['scheme-fire', 'scheme-intel', 'scheme-steal', 'scheme-incite', 'scheme-block'] },
    { id: 'transport', title: '运输', supported: false, commands: ['transport-resource', 'transport-task-create'] },
    { id: 'office', title: '任官', supported: false, commands: ['npc-office-set'] },
  ];
}

export function applyRejectedFallbacks(query, rejected, stamp, thresholds) {
  const next = { ...(query || {}) };
  const blockedCities = new Set();
  const blockedRecruit = new Set();
  for (const [key, value] of Object.entries(rejected || {})) {
    if (value !== stamp) continue;
    const parsed = parseRejectedKey(key);
    if (!parsed || !parsed.args) continue;
    if (parsed.command === 'attack' && parsed.args.cityId) blockedCities.add(parsed.args.cityId);
    if (parsed.command === 'recruit-troops' && parsed.args.qty != null) blockedRecruit.add(Number(parsed.args.qty));
  }
  next.neighbors = (next.neighbors || []).filter((row) => row && !blockedCities.has(row.id));
  Object.assign(next, pickExpand(next, thresholds));
  if (next.victoryTarget && blockedCities.has(next.victoryTarget.id)) {
    const alt = (next.neighbors || []).find((row) => row && row.attackable) || null;
    next.lastHighest = alt ? { id: alt.id, x: alt.x, y: alt.y, ownerId: alt.ownerId || '', attackable: true } : null;
    next.leaderCity = next.lastHighest;
    Object.assign(next, pickVictory(next, thresholds));
  }
  if (next.followTarget && blockedCities.has(next.followTarget.id)) {
    next.neighbors = (next.neighbors || []).filter((row) => row && row.id !== next.followTarget.id);
  }
  Object.assign(next, pickFollow(next, thresholds));
  let qty = Math.max(0, Math.floor(Number(next.recruitQty) || 0));
  while (qty >= 1 && blockedRecruit.has(qty)) qty -= 1;
  next.recruitQty = qty;
  const main = (next.cities || []).find((row) => row && row.isMain) || (next.cities || [])[0] || next.mainCity;
  next.recruitReady = !next.surviveReady && !economyBuildReady(next) && qty >= 1 && !!next.mainCity && !next.recruiting
    && canRecruitUnit(main, next.recruitUnit || 'infantry');
  next.recruitSwitchReady = !next.surviveReady && next.recruiting && next.recruitingUnit === 'infantry'
    && next.recruitUnit && next.recruitUnit !== 'infantry' && canRecruitUnit(main, next.recruitUnit);
  return next;
}

export function seizeChoiceArgs(offer, garrisonMin) {
  let left = Math.max(0, Math.floor(Number(garrisonMin) || 0));
  const garrisons = [];
  for (const row of (offer && offer.marches) || []) {
    const have = Math.max(0, Math.floor(Number(row.troops) || 0));
    const take = Math.min(have, left);
    garrisons.push({ marchId: row.marchId, troops: take });
    left -= take;
  }
  return { offerId: offer.offerId, action: 'seize', garrisons };
}

export function surviveIssues(facts, query) {
  const issues = [];
  const cityId = query.mainCity && query.mainCity.id;
  if (cityId) {
    issues.push({
      branch: 'survive',
      command: 'cancel-recruit',
      args: { cityId, unitType: query.recruitingUnit || query.recruitUnit || 'infantry' },
      while: { op: 'lt', fact: 'query.foodDays', value: 1 },
      title: '保命',
    });
  }
  for (const march of (facts && facts.marches) || []) {
    if (!march || !march.isOwn || march.status === 'returning') continue;
    issues.push({
      branch: 'survive',
      command: 'recall-march',
      args: { id: march.id },
      while: { op: 'lt', fact: 'query.foodDays', value: 1 },
      title: '保命',
    });
  }
  return issues;
}
