import { UNIT_TYPES, hitDamage } from './unitTypes.js';
import { estimateFight } from './botPlan.js';
import { defaultBotPlanConfig, readBotPlanConfig, defaultBotBreakConfig, readBotBreakConfig, defaultBotStyles } from './botConfig.js';
import { memoryScoreAdjust } from './botMind.js';
import { factionRole } from './botLate.js';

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
    minMarkets: 1,
    minBarracks: 1,
    probeStep: 3,
    garrisonRatioPct: 0,
    foodNetBuffer: 0,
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

function ownTotalTroops(query) {
  return (query.cities || []).reduce((sum, city) => sum + cityTroops(city), 0)
    + garrisonTroops(query);
}

function baselineKeep(query, thresholds, total) {
  const t = { ...defaultBotThresholds(), ...(thresholds || {}) };
  const ratioPct = Math.max(0, Math.floor(Number(t.garrisonRatioPct) || 0));
  if (ratioPct <= 0) return Math.max(0, Math.floor(Number(t.garrisonMin) || 0));
  return Math.max(0, Math.floor((Math.max(0, total) * ratioPct) / 100));
}

function netFoodOk(query, send, thresholds) {
  const t = { ...defaultBotThresholds(), ...(thresholds || {}) };
  const buffer = Math.max(0, Math.floor(Number(t.foodNetBuffer) || 0));
  if (buffer <= 0) return true; // 旧行为：只看存量天数
  const total = ownTotalTroops(query);
  const dailyFood = Number(query.dailyFood) || 0;
  const food = Number(query.food) || 0;
  const foodDays = Number(query.foodDays) || 0;
  const upkeep = (total > 0 && foodDays > 0 && food > 0) ? food / (total * foodDays) : 1;
  const remain = Math.max(0, total - Math.floor(Number(send) || 0));
  return dailyFood >= remain * upkeep - buffer * upkeep;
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

function battleAttackerLeft(battle, selfId, uid) {
  const attackers = Array.isArray(battle.attackerPlayers) ? battle.attackerPlayers : [];
  const own = attackers.find((row) => row && (row.id === selfId || Number(row.uid) === Number(uid)));
  if (own && Array.isArray(own.kinds)) {
    const typed = own.kinds.reduce((sum, kind) => sum + Math.max(0, Math.floor(Number(kind.troops) || 0)), 0);
    if (typed > 0) return typed;
  }
  if (battle.attacker && (battle.attacker.id === selfId || Number(battle.attacker.uid) === Number(uid))) {
    return Math.max(0, Math.floor(Number(battle.attackerTroops) || 0));
  }
  return null;
}

function schemeIntelOf(facts, cityId) {
  const schemes = facts && facts.schemes;
  const list = schemes && Array.isArray(schemes.recentIntel) ? schemes.recentIntel : [];
  const row = list.find((item) => item && String(item.cityId) === String(cityId));
  if (!row || !row.intel) return null;
  const res = row.intel.resources || {};
  const infantry = Math.max(0, Math.floor(Number(res.infantry) || 0));
  const archer = Math.max(0, Math.floor(Number(res.archer) || 0));
  const cavalry = Math.max(0, Math.floor(Number(res.cavalry) || 0));
  const typed = infantry + archer + cavalry;
  let troops = Math.max(0, Math.floor(Number(res.troops) || 0));
  if (typed > 0) troops = Math.max(troops, typed);
  else if (troops > 0) return { troops, infantry: troops, archer: 0, cavalry: 0 };
  return { troops, infantry, archer, cavalry };
}

function ownBattleIntel(facts, cityId, selfId, watchOtherBattles) {  let seen = null;
  for (const battle of (facts && facts.battles) || []) {
    if (!battle || String(battle.cityId || '') !== String(cityId)) continue;
    const intel = battleDefenderIntel(battle);
    const own = battleAttackerLeft(battle, selfId, facts && facts.uid) != null;
    intel.ownLeft = own ? battleAttackerLeft(battle, selfId, facts && facts.uid) : null;
    if (own) return intel;
    if (watchOtherBattles === 0) continue;
    if (!seen) seen = intel;
  }
  return seen;
}

export function syncBotProbes(mind, facts, map, selfId, planConfig) {
  const plan = planCfg(planConfig);
  const watchOtherBattles = plan.watchOtherBattles;
  const probeStep = Math.max(1, Math.floor(Number(plan.probeStep) || 3));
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
      ownLeft: row.ownLeft == null ? null : Math.max(0, Math.floor(Number(row.ownLeft) || 0)),
    };
    const intel = ownBattleIntel(facts, cityId, selfId, watchOtherBattles);
    if (intel) {
      next.known = true;
      next.troops = intel.troops;
      next.infantry = intel.infantry;
      next.archer = intel.archer;
      next.cavalry = intel.cavalry;
      next.ownLeft = intel.ownLeft == null ? next.ownLeft : intel.ownLeft;
    }
    const scheme = schemeIntelOf(facts, cityId);
    if (scheme) {
      next.known = true;
      next.troops = scheme.troops;
      next.infantry = scheme.infantry;
      next.archer = scheme.archer;
      next.cavalry = scheme.cavalry;
    }
    if (ownMarchTo(facts, cityId)) {
      next.out = true;
    } else if (row.out) {
      next.out = false;
      next.failures += 1;
      if (!next.known) next.nextSend = Math.max(1, (next.lastSend || PROBE_TROOPS) + probeStep);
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
      ownLeft: intel.ownLeft == null ? null : intel.ownLeft,
      out: ownMarchTo(facts, cityId),
    };
  }
  for (const entry of (facts && facts.schemes && facts.schemes.recentIntel) || []) {
    const cityId = String((entry && entry.cityId) || '');
    if (!cityId || probes[cityId]) continue;
    const city = cities.find((item) => item && String(item.id) === cityId) || null;
    if (!city || city.ownerId === selfId) continue;
    const scheme = schemeIntelOf(facts, cityId);
    if (!scheme) continue;
    probes[cityId] = {
      ownerId: city.ownerId || '',
      lastSend: 0,
      failures: 0,
      known: true,
      troops: scheme.troops,
      infantry: scheme.infantry,
      archer: scheme.archer,
      cavalry: scheme.cavalry,
      nextSend: 0,
      ownLeft: null,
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
    ownLeft: prev.ownLeft == null ? null : Math.max(0, Math.floor(Number(prev.ownLeft) || 0)),
    out: true,
  };
  return next;
}

function cityReadyBuilt(city) {
  if (city && city.readyBuilt && typeof city.readyBuilt === 'object') return city.readyBuilt;
  return (city && city.built) || {};
}

function builtCountOf(city, id) {
  const built = (city && city.built) || cityReadyBuilt(city);
  return Math.max(0, Math.floor(Number(built[id]) || 0));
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

function sendNeed(query, target, probeStep) {
  const floor = siegeFloor(query);
  const probe = target && query.probes ? query.probes[target.id] : null;
  if (probe && probe.known) return plannedKnownSend(query, target);
  if (probe && probe.nextSend) return Math.max(floor, Math.floor(Number(probe.nextSend) || 0));
  const step = Math.max(1, Math.floor(Number(probeStep) || 3));
  if (probe && probe.failures > 0 && !probe.known) {
    return Math.max(floor, (Math.floor(Number(probe.lastSend) || PROBE_TROOPS) + step));
  }
  return floor;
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
  const builtMarkets = (next.cities || []).reduce((sum, row) => sum + builtCountOf(row, 'market'), 0);
  const builtBarracks = (next.cities || []).reduce((sum, row) => sum + builtCountOf(row, 'barracks'), 0);
  const minMarkets = Math.max(0, Math.floor(Number(t.minMarkets) || 0));
  const minBarracks = Math.max(0, Math.floor(Number(t.minBarracks) || 0));
  next.economySaturated = builtMarkets >= minMarkets && builtBarracks >= minBarracks;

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
  next.recruitReady = !next.surviveReady && (next.economySaturated || !economyBuildReady(next)) && recruitQty >= 1 && !!query.mainCity && !next.recruiting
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

function collectAttackSources(query, target, want, keepOf, preferred) {
  const cities = [...(query.cities || [])].filter((row) => row && row.id);
  cities.sort((a, b) => cityDistance(a, target) - cityDistance(b, target) || String(a.id).localeCompare(String(b.id)));
  const fields = ((query && query.garrisons) || []).filter((row) => usableGarrison(row));
  const sources = [];
  let left = want;
  for (const unitType of unitOrder(preferred)) {
    for (const city of cities) {
      const spareTotal = Math.max(0, cityTroops(city) - keepOf(city));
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

function pickAttackSources(query, target, need, thresholds) {
  const want = Math.max(0, Math.floor(Number(need) || 0));
  if (want < 1) return [];
  const preferred = preferredAttackUnit(query, target);
  const total = ownTotalTroops(query);
  const keep = baselineKeep(query, thresholds, total);
  const known = target && query.probes && query.probes[target.id] && query.probes[target.id].known === true;
  const keepOf = () => (known ? 0 : keep);
  const keepOneOf = () => 1;
  const noneOf = () => 0;
  const send = Math.min(want, total);
  const preferredSources = collectAttackSources(query, target, send, keepOf, preferred);
  const preferredCount = preferredSources.reduce((sum, row) => sum + row.troops, 0);
  if (preferredCount >= want) return preferredSources;
  const keepOneSources = collectAttackSources(query, target, send, keepOneOf, preferred);
  const keepOneCount = keepOneSources.reduce((sum, row) => sum + row.troops, 0);
  if (keepOneCount >= send) return keepOneSources;
  if (total > send) {
    const spare = collectAttackSources(query, target, total - 1, keepOneOf, preferred);
    if (spare.reduce((sum, row) => sum + row.troops, 0) >= 1) return spare;
  }
  return collectAttackSources(query, target, send, noneOf, preferred);
}

function attackPlan(query, raw, thresholds) {
  const t = { ...defaultBotThresholds(), ...(thresholds || {}) };
  const target = raw && raw.id
    ? { id: raw.id, x: raw.x, y: raw.y, ownerId: raw.ownerId || '' }
    : null;
  const sources = target && targetIsAttackable(query, raw) && canAffordKnown(query, raw)
    ? pickAttackSources(query, raw, sendNeed(query, raw, t.probeStep), t)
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
    victoryReady: plan.ready && Number(query.foodDays) >= t.surviveFoodDays
      && netFoodOk(query, plan.sources.reduce((s, row) => s + row.troops, 0), t),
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
      followReady: plan.ready && Number(query.foodDays) >= defaultBotThresholds().surviveFoodDays
        && netFoodOk(query, plan.sources.reduce((s, row) => s + row.troops, 0), thresholds),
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
  const expandSources = target ? pickAttackSources(query, target, sendNeed(query, target, t.probeStep), t) : [];
  return {
    expandTarget: target,
    expandSources,
    expandReady: expandSources.length > 0 && Number(query.foodDays) >= t.surviveFoodDays
      && netFoodOk(query, expandSources.reduce((s, row) => s + row.troops, 0), t),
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
    { id: 'alliance', title: '结盟', supported: true, commands: ['vassal-request', 'vassal-response', 'vassal-cabinet', 'vassal-cabinet-apply', 'vassal-cabinet-apply-reply'] },
    { id: 'scheme', title: '计谋', supported: true, commands: ['scheme-intel', 'scheme-steal', 'scheme-incite', 'scheme-fire', 'scheme-dagger', 'scheme-publicity', 'scheme-block', 'scheme-claim'] },
    { id: 'transport', title: '运输', supported: true, commands: ['transport-resource', 'transport-task-create'] },
    { id: 'office', title: '任官', supported: true, commands: ['npc-office-set'] },
  ];
}

export function schemeIntelIssue(query, facts, planConfig) {
  const cfg = planCfg(planConfig);
  if (cfg.enableSchemeIntel === 0) return null;
  const schemes = (query && query.schemes) || (facts && facts.schemes) || null;
  const offices = schemes && Array.isArray(schemes.offices) ? schemes.offices : [];
  const office = offices[0];
  if (!office || !office.cityId) return null;
  const cooldowns = schemes.cooldowns || {};
  const cd = cooldowns[office.key] && cooldowns[office.key].intel;
  if (cd && Number(cd.remainingDays) > 0) return null;
  const probes = (query && query.probes) || {};
  const unknown = (query && query.neighbors || []).find((row) => {
    if (!row || !row.id) return false;
    const probe = probes[row.id];
    if (probe && (probe.known === true || probe.out === true)) return false;
    return true;
  });
  if (!unknown) return null;
  return {
    branch: 'plan',
    command: 'scheme-intel',
    title: 'intel',
    args: { sourceCityId: office.cityId, cityId: unknown.id },
  };
}

function schemeReady(schemes, office, kind) {
  const cooldowns = (schemes && schemes.cooldowns) || {};
  const row = office && cooldowns[office.key] && cooldowns[office.key][kind];
  return !(row && Number(row.remainingDays) > 0);
}

function intelOf(schemes, cityId) {
  const rows = schemes && Array.isArray(schemes.recentIntel) ? schemes.recentIntel : [];
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (row && String(row.cityId) === String(cityId) && row.intel) return row.intel;
  }
  return null;
}

function fireBuildingId(intel) {
  const buildings = intel && Array.isArray(intel.buildings) ? intel.buildings : [];
  const prefer = ['field', 'market', 'barracks', 'archerBarracks', 'cavalryBarracks'];
  for (const id of prefer) {
    if (buildings.some((row) => row && (row.id === id || row.buildingId === id))) return id;
  }
  return '';
}

export function schemeIssues(query, facts, planConfig, intent) {
  const issues = [];
  const schemes = (facts && facts.schemes) || (query && query.schemes) || null;
  if (!schemes) return issues;
  if (Number(schemes.pendingClaims) > 0) {
    const results = Array.isArray(schemes.results) ? schemes.results : [];
    const claim = results.find((row) => row && row.claimable && !row.claimed && row.id);
    issues.push({
      branch: 'scheme',
      command: 'scheme-claim',
      args: claim ? { resultId: claim.id } : {},
      title: '领取计谋',
    });
  }
  const offices = Array.isArray(schemes.offices) ? schemes.offices : [];
  const office = offices[0];
  if (!office || !office.cityId) return issues;
  const focusId = intent && intent.focusCityId ? String(intent.focusCityId) : '';
  const neighbors = (query && query.neighbors) || [];
  const focus = neighbors.find((row) => row && String(row.id) === focusId) || neighbors[0] || null;
  const cityId = focus && focus.id ? focus.id : focusId;
  if (!cityId) return issues;
  const intel = intelOf(schemes, cityId);
  const sourceCityId = office.cityId;

  const intelIssue = schemeIntelIssue(query, facts, planConfig);
  if (intelIssue && (!focusId || String(intelIssue.args.cityId) === focusId || !(query.probes && query.probes[focusId] && query.probes[focusId].known))) {
    issues.push(intelIssue);
  }

  const buildingId = fireBuildingId(intel);
  if (buildingId && schemeReady(schemes, office, 'fire')) {
    issues.push({
      branch: 'scheme',
      command: 'scheme-fire',
      args: { sourceCityId, cityId, buildingId },
      title: '火攻',
    });
  }

  const stock = intel && intel.resources;
  if (stock && (Number(stock.money) > 0 || Number(stock.food) > 0) && schemeReady(schemes, office, 'steal')) {
    issues.push({
      branch: 'scheme',
      command: 'scheme-steal',
      args: { sourceCityId, cityId },
      title: '盗窃',
    });
  }

  const seenTroops = intel && intel.resources && Number(intel.resources.troops);
  const probe = query && query.probes && query.probes[cityId];
  const knownTroops = Number.isFinite(seenTroops) ? seenTroops : (probe && probe.known ? Number(probe.troops) : 0);
  if (knownTroops >= 8 && schemeReady(schemes, office, 'incite')) {
    issues.push({
      branch: 'scheme',
      command: 'scheme-incite',
      args: { sourceCityId, cityId },
      title: '策反',
    });
  }

  return issues;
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
  next.recruitReady = !next.surviveReady && (next.economySaturated || !economyBuildReady(next)) && qty >= 1 && !!next.mainCity && !next.recruiting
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

function breakCfg(raw) {
  const parsed = readBotBreakConfig(raw);
  return parsed.ok ? parsed.config : defaultBotBreakConfig();
}

function clamp100(value) {
  return Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
}

function addPart(score, intensity, weight) {
  return score + Math.round(clamp100(intensity) * clamp100(weight) / 100);
}

function ownFoodDays(facts) {
  const self = facts && facts.resources && facts.resources.self;
  const stock = self && self.resources ? self.resources : {};
  const food = Math.max(0, Number(stock.food) || 0);
  const troops = Math.max(0, Number(stock.troops) || 0);
  const upkeep = Math.max(0, Number(facts && facts.rules && facts.rules.troopFoodPerDay) || 0);
  if (troops <= 0) return food > 0 ? 99 : 0;
  if (upkeep <= 0) return 99;
  return food / (troops * upkeep);
}

function ownMainCity(facts) {
  const cities = facts && facts.resources && facts.resources.self && facts.resources.self.cities;
  return Array.isArray(cities) && cities.some((city) => city && city.isMain);
}

function defenderCityCount(map, defenderId) {
  const id = String(defenderId || '');
  if (!id) return 0;
  return ((map && map.cities) || []).filter((city) => city && String(city.ownerId || '') === id).length;
}

function styleRow(style) {
  if (style && typeof style === 'object') return style;
  const id = style === 'aggressive' || style === 'diplomatic' ? style : 'steady';
  return defaultBotStyles()[id];
}

export function breakChoiceArgs({ offer, facts, map, mind, style, breakConfig } = {}) {
  if (!offer || offer.canVassal === false) return null;
  const cfg = breakCfg(breakConfig);
  const tilts = styleRow(style);
  const self = facts && facts.resources && facts.resources.self;
  const stock = self && self.resources ? self.resources : {};
  const honor = Math.max(0, Math.floor(Number(stock.honor) || 0));
  const raidCost = Math.max(0, Math.floor(Number(offer.raidHonorCost) || 0));
  const hasMain = ownMainCity(facts);
  const memory = mind && mind.memory && offer.defenderId ? mind.memory[offer.defenderId] || {} : {};
  const canRaid = honor >= raidCost;
  const canVassal = hasMain;
  if (!canRaid && !canVassal) return null;
  if (!canRaid) {
    return {
      offerId: offer.offerId,
      action: 'vassal',
      taxMoneyRate: Math.round(Number(offer.defaultTaxMoneyRate) || 30),
      taxFoodRate: Math.round(Number(offer.defaultTaxFoodRate) || 30),
      raidScore: 0,
      vassalScore: 0,
      threshold: cfg.threshold,
      reason: '荣誉不够劫掠',
    };
  }
  const foodDays = ownFoodDays(facts);
  const foodIntensity = foodDays >= 6 ? 0 : clamp100((6 - foodDays) / 6 * 100);
  const moneyIntensity = Math.max(0, Math.floor(Number(stock.money) || 0)) < cfg.moneyLine ? 100 : 0;
  const revengeIntensity = memory.attacked || memory.tookCity || memory.betrayed ? 100 : 0;
  const rateIntensity = clamp100((Number(offer.raidMoneyPercent) + Number(offer.raidFoodPercent)) / 2);
  let raidScore = 0;
  raidScore = addPart(raidScore, foodIntensity, cfg.food);
  raidScore = addPart(raidScore, moneyIntensity, cfg.money);
  raidScore = addPart(raidScore, tilts.attack, cfg.attack);
  raidScore = addPart(raidScore, revengeIntensity, cfg.revenge);
  raidScore = addPart(raidScore, rateIntensity, cfg.raidRate);
  const cityCount = defenderCityCount(map, offer.defenderId);
  const extra = Math.min(cfg.cityCap, Math.max(0, cityCount - 1));
  const cityIntensity = cfg.cityCap > 0 ? clamp100(extra / cfg.cityCap * 100) : 0;
  const hegemonyIntensity = facts && facts.victory && facts.victory.roomMode === 'hegemony' ? 100 : 0;
  const oldTieIntensity = memory.accepted || (!memory.attacked && !memory.tookCity) ? 100 : 0;
  let vassalScore = 0;
  vassalScore = addPart(vassalScore, tilts.ally, cfg.ally);
  vassalScore = addPart(vassalScore, tilts.caution, cfg.caution);
  vassalScore = addPart(vassalScore, cityIntensity, cfg.cities);
  vassalScore = addPart(vassalScore, hegemonyIntensity, cfg.hegemony);
  vassalScore = addPart(vassalScore, oldTieIntensity, cfg.oldTie);
  const raid = canVassal ? (raidScore - vassalScore >= cfg.threshold) : true;
  if (!raid) {
    return {
      offerId: offer.offerId,
      action: 'vassal',
      taxMoneyRate: Math.round(Number(offer.defaultTaxMoneyRate) || 30),
      taxFoodRate: Math.round(Number(offer.defaultTaxFoodRate) || 30),
      raidScore,
      vassalScore,
      threshold: cfg.threshold,
      reason: '附庸分不低于劫掠分',
    };
  }
  const npcs = Array.isArray(offer.npcs) ? offer.npcs : [];
  const captives = facts && facts.captives ? facts.captives : { count: 0, max: 12 };
  let room = Math.max(0, Math.floor(Number(captives.max) || 0) - Math.floor(Number(captives.count) || 0));
  const npcActions = npcs.map((row) => {
    const capture = hasMain && room > 0;
    if (capture) room -= 1;
    return { id: row.id, action: capture ? 'capture' : 'execute' };
  });
  return {
    offerId: offer.offerId,
    action: 'raid',
    npcActions,
    raidScore,
    vassalScore,
    threshold: cfg.threshold,
    reason: '劫掠分达到阈值',
  };
}

function publicCityCount(facts, playerId) {
  const self = facts && facts.resources && facts.resources.self;
  if (self && String(self.id) === String(playerId)) {
    return Array.isArray(self.cities) ? self.cities.length : 0;
  }
  const row = ((facts && facts.resources && facts.resources.players) || []).find((player) => player && String(player.id) === String(playerId));
  return row && Array.isArray(row.cities) ? row.cities.length : 0;
}

function allianceAccept(facts, mind, otherId, scores) {
  const day = Math.max(0, Math.floor(Number(facts && facts.resources && facts.resources.day) || 0));
  const adjust = memoryScoreAdjust(mind && mind.memory, otherId, day);
  if (adjust < 0) return false;
  const picked = scores && scores.picked;
  if (picked && picked.id === 'reply' && Number(picked.score) < 40) return false;
  return true;
}

function cabinetSeatOpen(facts) {
  return factionRole(facts).cabinetOpen === true;
}

export function allianceIssues(query, facts, mind, scores, lateTarget) {
  const issues = [];
  const requests = (facts && facts.diplomacy && facts.diplomacy.requests) || [];
  const incoming = requests.filter((row) => row && row.role === 'incoming');
  for (const row of incoming) {
    const cabinet = row.kind === 'cabinet-apply';
    issues.push({
      branch: 'alliance',
      command: cabinet ? 'vassal-cabinet-apply-reply' : 'vassal-response',
      args: {
        requestId: row.id,
        accept: cabinet
          ? allianceAccept(facts, mind, row.fromId, scores) && cabinetSeatOpen(facts)
          : allianceAccept(facts, mind, row.fromId, scores),
      },
      title: cabinet ? '回应内阁申请' : '回应结盟',
    });
  }
  if (issues.length) return issues;

  const pickedId = scores && scores.picked && scores.picked.id;
  if (pickedId && pickedId !== 'ally' && pickedId !== 'reply') return issues;

  const self = facts && facts.resources && facts.resources.self;
  const selfId = self && self.id;
  const relations = (facts && facts.diplomacy && facts.diplomacy.relations) || [];
  const selfLord = relations.find((row) => row && (String(row.vassalId) === String(selfId) || String(row.vassalUid) === String(facts && facts.uid)));
  if (selfLord) {
    issues.push({
      branch: 'alliance',
      command: 'vassal-cabinet-apply',
      args: {},
      title: '申请转内阁',
    });
    return issues;
  }

  const joinedIds = new Set();
  for (const row of relations) {
    if (row && row.lordId) joinedIds.add(String(row.lordId));
    if (row && row.vassalId) joinedIds.add(String(row.vassalId));
  }
  const neighbor = ((query && query.neighbors) || []).find((row) => (
    row && row.ownerId && String(row.ownerId) !== String(selfId) && !joinedIds.has(String(row.ownerId))
  ));
  const otherId = lateTarget && lateTarget.id ? lateTarget.id : (neighbor && neighbor.ownerId);
  if (!otherId || joinedIds.has(String(otherId))) return issues;
  const day = Math.max(0, Math.floor(Number(facts && facts.resources && facts.resources.day) || 0));
  if (memoryScoreAdjust(mind && mind.memory, otherId, day) < 0) return issues;
  const ownCities = publicCityCount(facts, selfId);
  const otherCities = publicCityCount(facts, otherId);
  const kind = lateTarget && lateTarget.kind
    ? lateTarget.kind
    : (otherCities > ownCities ? 'apply' : 'invite');
  issues.push({
    branch: 'alliance',
    command: 'vassal-request',
    args: { to: otherId, kind },
    title: kind === 'apply' ? '求盟' : '纳盟',
  });
  return issues;
}

const CITY_OFFICE_ORDER = ['taishou', 'sinong', 'sishang', 'xiaowei'];

export function officeIssue(facts) {
  const people = facts && facts.people;
  const family = people && Array.isArray(people.family) ? people.family : [];
  const member = family.find((row) => row && row.appointable && row.id);
  if (!member) return null;
  const cities = (facts && facts.resources && facts.resources.self && facts.resources.self.cities) || [];
  if (!cities.length) return null;
  const offices = people && Array.isArray(people.offices) ? people.offices : [];
  const ordered = [...cities].sort((a, b) => Number(!!(b && b.isMain)) - Number(!!(a && a.isMain)));
  for (const city of ordered) {
    if (!city || !city.id) continue;
    for (const office of CITY_OFFICE_ORDER) {
      const taken = offices.some((row) => row && String(row.cityId) === String(city.id) && row.office === office);
      if (taken) continue;
      return {
        branch: 'office',
        command: 'npc-office-set',
        args: { cityId: city.id, office, id: member.id },
        title: '任官',
      };
    }
  }
  return null;
}

function cityStock(city, key) {
  if (!city) return 0;
  if (city[key] != null) return Math.max(0, Math.floor(Number(city[key]) || 0));
  const bag = city.resources || {};
  return Math.max(0, Math.floor(Number(bag[key]) || 0));
}

function ownTransportCities(query, facts) {
  const fromFacts = facts && facts.resources && facts.resources.self && facts.resources.self.cities;
  if (Array.isArray(fromFacts) && fromFacts.length) return fromFacts;
  return (query && query.cities) || [];
}

function sourceCooling(city, facts) {
  const until = Math.max(0, Math.floor(Number(city && city.transportCooldownUntilMs) || 0));
  const now = Math.max(0, Math.floor(Number(facts && facts.serverNow) || Date.now()));
  return until > now;
}

function activeTransportTo(facts, sourceCityId, targetCityId, kind) {
  const tasks = facts && facts.transports && Array.isArray(facts.transports.tasks) ? facts.transports.tasks : [];
  return tasks.some((task) => (
    task
    && String(task.sourceCityId) === String(sourceCityId)
    && String(task.targetCityId) === String(targetCityId)
    && task.status !== 'done'
    && (!kind || (Array.isArray(task.loads) && task.loads.some((load) => load && load.kind === kind)))
  ));
}

export function transportIssue(query, facts) {
  const cities = ownTransportCities(query, facts);
  if (cities.length < 2) return null;
  const kinds = ['food', 'money', 'troops'];
  for (const kind of kinds) {
    const needy = cities
      .filter((city) => city && city.id && cityStock(city, kind) <= 0)
      .sort((a, b) => Number(!!b.isMain) - Number(!!a.isMain));
    for (const target of needy) {
      const source = cities.find((city) => (
        city && city.id && String(city.id) !== String(target.id)
        && cityStock(city, kind) > 1
        && !sourceCooling(city, facts)
      ));
      if (!source) continue;
      const spare = cityStock(source, kind) - 1;
      if (spare < 1) continue;
      if (activeTransportTo(facts, source.id, target.id, kind)) return null;
      const gapRepeats = cityStock(target, kind) <= 0 && spare > 20
        && ((facts && facts.transports && facts.transports.gapDays) || 0) >= 2;
      if (gapRepeats) {
        return {
          branch: 'transport',
          command: 'transport-task-create',
          args: {
            sourceCityId: source.id,
            targetCityId: target.id,
            loads: [{ kind, amount: Math.min(spare, 20) }],
            periodic: true,
          },
          title: '持续运输',
        };
      }
      return {
        branch: 'transport',
        command: 'transport-resource',
        args: {
          kind,
          sourceCityId: source.id,
          targetCityId: target.id,
          amount: spare,
        },
        title: '运输',
      };
    }
  }
  return null;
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
