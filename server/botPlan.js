/**
 * 机器人目标与步骤计划。纯计算，不碰房间 state，不发指令。
 */

import { UNIT_TYPES, resolveExchange } from './unitTypes.js';
import { damageRatioMultiplier } from './battleArrival.js';
import { defaultBotPlanConfig, readBotPlanConfig } from './botConfig.js';

function planCfg(planConfig) {
  const parsed = readBotPlanConfig(planConfig);
  return parsed.ok ? parsed.config : defaultBotPlanConfig();
}

function n(value) {
  return Math.max(0, Math.floor(Number(value) || 0));
}

function buildingOf(rules, id) {
  return ((rules && rules.buildings) || []).find((row) => row && row.id === id && row.enabled !== false) || null;
}

function countsOfArmy(row) {
  const infantry = n(row && row.infantry);
  const archer = n(row && row.archer);
  const cavalry = n(row && row.cavalry);
  const typed = infantry + archer + cavalry;
  if (typed > 0) return { infantry, archer, cavalry, troops: typed };
  const troops = n(row && row.troops);
  return { infantry: troops, archer: 0, cavalry: 0, troops };
}

function armyLeft(rows, side) {
  const next = { infantry: 0, archer: 0, cavalry: 0, troops: 0 };
  for (const row of rows || []) {
    if (!row || row.side !== side) continue;
    const type = UNIT_TYPES.includes(row.unitType) ? row.unitType : 'infantry';
    next[type] += n(row.troops);
    next.troops += n(row.troops);
  }
  return next;
}

export function estimateFight(attack, defend, levels, wall) {
  const start = countsOfArmy(attack);
  const guard = countsOfArmy(defend);
  const armies = [];
  for (const type of UNIT_TYPES) {
    if (start[type] > 0) armies.push({ id: `a-${type}`, side: 'attacker', unitType: type, troops: start[type] });
  }
  for (const type of UNIT_TYPES) {
    if (guard[type] > 0) armies.push({ id: `d-${type}`, side: 'defender', unitType: type, troops: guard[type] });
  }
  const rows = Array.isArray(levels) ? levels : [];
  const damageOf = (army, live) => {
    const atk = (live || []).filter((row) => row.side === 'attacker').reduce((sum, row) => sum + n(row.troops), 0);
    const def = (live || []).filter((row) => row.side === 'defender').reduce((sum, row) => sum + n(row.troops), 0);
    return damageRatioMultiplier(rows, atk, def, army && army.side);
  };
  const out = resolveExchange({
    armies,
    wall: n(wall),
    ticks: 400,
    damageOf,
    wallDamageOf: () => 1,
  });
  const attackerLeft = armyLeft(out.armies, 'attacker');
  const defenderLeft = armyLeft(out.armies, 'defender');
  return {
    attackerLeft,
    defenderLeft,
    win: defenderLeft.troops <= 0 && attackerLeft.troops > 0 && n(out.wall) <= 0,
    weakened: defenderLeft.troops < guard.troops,
  };
}

export function maxDamageTimes(levels) {
  let best = 0;
  for (const level of Array.isArray(levels) ? levels : []) {
    const times = Number(level && level.times);
    if (Number.isFinite(times) && times > best) best = times;
  }
  return best;
}

function mainCity(query) {
  return (query.cities || []).find((row) => row && row.isMain) || (query.cities || [])[0] || null;
}

function ownTroops(query) {
  const cityTroops = (query.cities || []).reduce((sum, city) => sum + n(city && city.troops), 0);
  const garrisonTroops = ((query && query.garrisons) || []).reduce((sum, row) => (
    row && row.isOwn !== false && String(row.status || 'garrison') === 'garrison' && !row.battleId && !row.seizeHold
      ? sum + n(row.troops)
      : sum
  ), 0);
  return cityTroops + garrisonTroops;
}

export function ownDaily(query, facts) {
  const rules = (facts && facts.rules) || {};
  const cities = query.cities || [];
  const cityCount = Math.max(1, cities.length);
  let food = n(rules.minDailyFood) * cityCount;
  let money = n(rules.minDailyMoney) * cityCount;
  const field = buildingOf(rules, 'field');
  const market = buildingOf(rules, 'market');
  for (const city of cities) {
    const built = city.readyBuilt || city.built || {};
    if (field && field.produce === 'food') food += n(built.field) * n(field.output);
    if (market && market.produce === 'money') money += n(built.market) * n(market.output);
  }
  return { food, money };
}

function fieldKeep(rules, cfg) {
  if (cfg && cfg.fieldKeep > 0) return cfg.fieldKeep;
  const field = buildingOf(rules, 'field');
  return n(field && field.costTroops);
}

function citySlots(city, facts) {
  const limit = n(facts && facts.rules && facts.rules.buildingLimit);
  if (!city || limit <= 0) return 0;
  return Math.max(0, limit - n(city.buildingCount));
}

function freeSlots(query, facts) {
  return (query.cities || []).reduce((sum, city) => sum + citySlots(city, facts), 0);
}

function canPayBuild(city, query, def) {
  if (!city || !def) return false;
  const money = city.money != null ? n(city.money) : n(query.money);
  const food = city.food != null ? n(city.food) : n(query.food);
  const troops = city.troops != null ? n(city.troops) : n(query.marchTroops);
  return money >= n(def.costMoney) && food >= n(def.costFood) && troops >= n(def.costTroops);
}

function builtCount(city, id) {
  return n((city && (city.readyBuilt || city.built) || {})[id]);
}

function pickBuildCity(query, facts, def) {
  const cities = [...(query.cities || [])].filter((city) => city && city.id);
  cities.sort((a, b) => Number(b.isMain === true) - Number(a.isMain === true) || String(a.id).localeCompare(String(b.id)));
  return cities.find((city) => citySlots(city, facts) > 0 && canPayBuild(city, query, def) && builtCount(city, def.id) < n(def.maxCount)) || null;
}

function neededFields(query, facts, plannedTroops) {
  const rules = (facts && facts.rules) || {};
  const field = buildingOf(rules, 'field');
  if (!field || field.produce !== 'food') return 0;
  const upkeep = n(rules.troopFoodPerDay) || 1;
  const have = ownDaily(query, facts).food;
  const need = Math.max(0, plannedTroops) * upkeep;
  if (have >= need) return 0;
  const output = Math.max(1, n(field.output));
  const built = (query.cities || []).reduce((sum, city) => sum + builtCount(city, 'field'), 0);
  const maxAdd = Math.max(0, n(field.maxCount) * Math.max(1, (query.cities || []).length) - built);
  return Math.min(maxAdd, Math.ceil((need - have) / output));
}

function knownProbe(query, cityId) {
  const probe = query && query.probes && query.probes[cityId];
  return probe && probe.known ? probe : null;
}

function marchOutTo(facts, cityId) {
  return ((facts && facts.marches) || []).some((march) => (
    march && march.isOwn && String(march.targetCityId || '') === String(cityId || '')
    && march.status !== 'returning' && march.status !== 'garrison'
  ));
}

function rejectedIsActive(value, recordedDay, factStamp, currentDay, ttlDays) {
  if (value !== factStamp) return false;
  const ttl = Math.max(0, Math.floor(n(ttlDays) || 0));
  if (ttl <= 0) return true;
  return currentDay - Math.floor(n(recordedDay) || 0) <= ttl;
}

function rejectedCityIds(mind, factStamp, currentDay, ttlDays) {
  const ids = new Set();
  const days = (mind && mind.rejectedDay) || {};
  for (const [key, value] of Object.entries((mind && mind.rejected) || {})) {
    if (!rejectedIsActive(value, days[key], factStamp, currentDay, ttlDays)) continue;
    const first = key.indexOf(':');
    const second = key.indexOf(':', first + 1);
    if (first < 0 || second < 0) continue;
    try {
      const args = JSON.parse(key.slice(second + 1));
      if (args && args.cityId) ids.add(String(args.cityId));
    } catch {
      continue;
    }
  }
  return ids;
}

function cityWorthAttack(query, facts, city, keep, cfg) {
  if (!city || !city.id) return false;
  const probe = knownProbe(query, city.id);
  if (!probe) return ownTroops(query) >= 1;
  const defend = countsOfArmy(probe);
  const levels = (facts && facts.rules && facts.rules.battleDamageLevels) || [];
  if (minWinSend(query, defend, levels, keep)) return true;
  return cfg.allowChip !== 0 && !!minDamageSend(query, defend, levels, keep, cfg);
}

function pickTarget(query, facts, mind, keep, cfg, factStamp, currentDay, intent) {
  const blocked = rejectedCityIds(mind, factStamp, currentDay, cfg.rejectedTtlDays);
  const open = (row) => row && row.id && row.attackable && !blocked.has(String(row.id)) && !marchOutTo(facts, row.id);
  const victory = (facts && facts.victory) || {};
  const neighbors = (query.neighbors || []).filter(open);
  neighbors.sort((a, b) => (n(b.level) - n(a.level)) || String(a.id).localeCompare(String(b.id)));
  const ranked = [];
  if (query.lateTarget && open(query.lateTarget)) ranked.push(query.lateTarget);
  if (victory.roomMode === 'hegemony' && open(query.lastHighest)) ranked.push(query.lastHighest);
  for (const row of neighbors) {
    if (!ranked.some((item) => item.id === row.id)) ranked.push(row);
  }
  const focusId = intent && intent.focusCityId;
  if (focusId) {
    const focused = ranked.find((row) => String(row.id) === String(focusId));
    if (focused) return focused;
  }
  if (cfg.switchHopeless === 0) return ranked[0] || null;
  const prevId = mind && mind.plan && mind.plan.targetId;
  if (prevId && !(query.lateTarget && query.lateTarget.id)) {
    const locked = ranked.find((row) => String(row.id) === String(prevId));
    if (locked) return locked;
  }
  return ranked.find((row) => cityWorthAttack(query, facts, row, keep, cfg)) || ranked[0] || null;
}

function counterType(defenderType) {
  if (defenderType === 'infantry') return 'archer';
  if (defenderType === 'archer') return 'cavalry';
  if (defenderType === 'cavalry') return 'infantry';
  return 'infantry';
}

function barracksIdOf(unitType) {
  if (unitType === 'archer') return 'archerBarracks';
  if (unitType === 'cavalry') return 'cavalryBarracks';
  return 'barracks';
}

function ownTypeTroops(query, type) {
  return (query.cities || []).reduce((sum, city) => sum + n(city && city[type]), 0);
}

function pickSources(query, want, keep, preferred) {
  const cities = [...(query.cities || [])].filter((row) => row && row.id);
  if (!cities.length) return [];
  const main = mainCity(query);
  const order = [preferred, ...UNIT_TYPES.filter((type) => type !== preferred)].filter(Boolean);
  const garrisons = ((query && query.garrisons) || []).filter((row) => (
    row && row.isOwn !== false && String(row.status || 'garrison') === 'garrison'
    && !row.battleId && !row.seizeHold && n(row.troops) > 0
  ));
  const garrisonTotal = garrisons.reduce((sum, row) => sum + n(row.troops), 0);
  const citySpare = cities.reduce((sum, city) => {
    const reserved = main && city.id === main.id ? Math.max(0, keep) : 0;
    return sum + Math.max(0, n(city.troops) - reserved);
  }, 0);
  let left = Math.min(Math.max(0, want), citySpare + garrisonTotal);
  if (left < 1) return [];
  const sources = [];
  for (const type of order) {
    for (const city of cities) {
      const reserved = main && city.id === main.id ? Math.max(0, keep) : 0;
      const already = sources.filter((row) => row.cityId === city.id).reduce((sum, row) => sum + row.troops, 0);
      const take = Math.min(n(city[type]), left, Math.max(0, n(city.troops) - reserved - already));
      if (take >= 1) {
        sources.push({ type: 'city', cityId: city.id, unitType: type, troops: take });
        left -= take;
        if (left <= 0) return sources;
      }
    }
    for (const row of garrisons) {
      if ((row.unitType || 'infantry') !== type) continue;
      const garrisonTake = Math.min(n(row.troops), left);
      if (garrisonTake < 1) continue;
      sources.push({ type: 'garrison', marchId: String(row.marchId || row.id || ''), unitType: type, troops: garrisonTake });
      left -= garrisonTake;
      if (left <= 0) return sources;
    }
  }
  return sources;
}

function armyFromSources(sources) {
  const army = { infantry: 0, archer: 0, cavalry: 0, troops: 0 };
  for (const row of sources || []) {
    const type = UNIT_TYPES.includes(row.unitType) ? row.unitType : 'infantry';
    army[type] += n(row.troops);
    army.troops += n(row.troops);
  }
  return army;
}

function majorityType(counts) {
  let best = 'infantry';
  let most = -1;
  for (const type of UNIT_TYPES) {
    if (counts[type] > most) {
      most = counts[type];
      best = type;
    }
  }
  return best;
}

function minWinSend(query, defend, levels, keep) {
  const available = Math.max(0, ownTroops(query) - keep);
  for (let send = 1; send <= available; send += 1) {
    const sources = pickSources(query, send, keep, counterType(majorityType(defend)));
    const fight = estimateFight(armyFromSources(sources), defend, levels);
    if (fight.win) return { send, sources, fight };
  }
  return null;
}

function chipAccepts(fight, defend, cfg) {
  if (!fight || !fight.weakened) return false;
  const minLeft = Math.max(0, Math.floor(n(cfg && cfg.chipMinAttackerLeft) || 0));
  const minDrop = Math.max(0, Math.floor(n(cfg && cfg.chipDefenderDrop) || 0));
  if (fight.attackerLeft.troops < minLeft) return false;
  return Math.max(0, defend.troops - fight.defenderLeft.troops) >= minDrop;
}

function minDamageSend(query, defend, levels, keep, cfg) {
  const available = Math.max(0, ownTroops(query) - keep);
  for (let send = 1; send <= available; send += 1) {
    const sources = pickSources(query, send, keep, counterType(majorityType(defend)));
    const fight = estimateFight(armyFromSources(sources), defend, levels);
    if (fight.win) return { send, sources, fight };
    if (chipAccepts(fight, defend, cfg)) return { send, sources, fight };
  }
  return null;
}

function chipSend(query, defend, levels, keep, cfg) {
  return minDamageSend(query, defend, levels, keep, cfg);
}

function planStamp(facts, query, mind) {
  const known = {};
  for (const [id, probe] of Object.entries((query && query.probes) || {})) {
    if (probe && probe.known) known[id] = n(probe.troops);
  }
  const daily = ownDaily(query, facts);
  const rejected = Object.keys((mind && mind.rejected) || {}).sort();
  return JSON.stringify({
    roomMode: facts && facts.victory && facts.victory.roomMode || '',
    victoryMode: facts && facts.victory && facts.victory.victoryMode || '',
    cities: (query.cities || []).map((city) => city && city.id).filter(Boolean).sort(),
    troops: ownTroops(query),
    dailyFood: daily.food,
    dailyMoney: daily.money,
    highest: query.lastHighest && query.lastHighest.id || '',
    known,
    rejected,
  });
}

function stepDone(step, query) {
  if (!step) return true;
  if (step.id === 'build-field') {
    const built = (query.cities || []).reduce((sum, city) => sum + builtCount(city, 'field'), 0);
    return built >= n(step.needFields);
  }
  if (step.id === 'build-market') {
    const built = (query.cities || []).reduce((sum, city) => sum + builtCount(city, 'market'), 0);
    return built >= n(step.needMarkets);
  }
  if (step.id === 'recruit-one' || step.id === 'recruit') return ownTroops(query) >= n(step.needTroops);
  return false;
}

function currentFeasible(step, query, facts) {
  if (!step || !step.command) return false;
  const rules = (facts && facts.rules) || {};
  if (step.command === 'build') {
    const def = buildingOf(rules, step.args && step.args.id);
    const city = (query.cities || []).find((row) => row && row.id === (step.args && step.args.cityId)) || mainCity(query);
    return !!def && citySlots(city, facts) > 0 && canPayBuild(city, query, def);
  }
  if (step.command === 'recruit-troops') {
    const city = (query.cities || []).find((row) => row && row.id === (step.args && step.args.cityId)) || mainCity(query);
    const recruiting = !!(city && (city.recruit || (Array.isArray(city.recruits) && city.recruits.length)));
    return n(step.args && step.args.qty) >= 1 && !!city && !recruiting;
  }
  if (step.command === 'attack') {
    const send = ((step.args && step.args.sources) || []).reduce((sum, row) => sum + n(row.troops), 0);
    return send >= 1 && ownTroops(query) >= send;
  }
  return true;
}

function nextOpenStep(steps, query, facts) {
  return (steps || []).find((step) => !stepDone(step, query) && currentFeasible(step, query, facts)) || null;
}

function plannedSendNeed(query, facts, target, keep, cfg) {
  if (!target) return cfg.probeTroops;
  const probe = knownProbe(query, target.id);
  if (!probe) return cfg.probeTroops;
  const defend = countsOfArmy(probe);
  const levels = (facts && facts.rules && facts.rules.battleDamageLevels) || [];
  const win = minWinSend(query, defend, levels, keep);
  if (win) return win.send;
  if (cfg.allowChip !== 0) {
    const damage = minDamageSend(query, defend, levels, keep, cfg);
    if (damage) return damage.send;
  }
  const last = Math.max(cfg.probeTroops, n(probe.lastSend) + 1);
  return Math.max(last, cfg.probeTroops);
}

function buildPlan(facts, query, mind, planConfig, factStamp, intent, picked) {
  const cfg = planCfg(planConfig);
  const rules = (facts && facts.rules) || {};
  const city = mainCity(query);
  const troops = ownTroops(query);
  const fieldKeepTroops = fieldKeep(rules, cfg);
  const replanStamp = planStamp(facts, query, mind);
  const currentDay = n(facts && facts.resources && facts.resources.day);
  const target = pickTarget(query, facts, mind, 0, cfg, factStamp, currentDay, intent);
  const pickedId = picked && picked.id ? String(picked.id) : '';
  const probe = target ? knownProbe(query, target.id) : null;
  const plannedTroops = Math.max(troops, plannedSendNeed(query, facts, target, 0, cfg), cfg.probeTroops);
  const fieldsNeeded = neededFields(query, facts, plannedTroops);
  const field = buildingOf(rules, 'field');
  const builtFields = (query.cities || []).reduce((sum, row) => sum + builtCount(row, 'field'), 0);
  const keep = fieldsNeeded > 0 ? fieldKeepTroops : 0;
  const steps = [];
  const goal = {
    win: facts && facts.victory && facts.victory.roomMode === 'hegemony' ? '占领最高等级城' : '赢下本局',
    targetId: target && target.id || '',
    gap: '',
  };

  if (keep > 0 && n(city && city.troops) < keep && fieldsNeeded > 0 && city) {
    const price = n(rules.recruitPrice) || 1;
    const pay = rules.recruitPayKind === 'food' ? n(query.food) : n(query.money);
    if (pay >= price) {
      goal.gap = '城里没有盖田所需的兵';
      steps.push({
        id: 'recruit-one',
        command: 'recruit-troops',
        args: { cityId: city.id, unitType: 'infantry', qty: 1 },
        needTroops: troops + 1,
      });
    }
  }

  if (fieldsNeeded > 0 && field) {
    const fieldCity = pickBuildCity(query, facts, field);
    if (fieldCity) {
      goal.gap = goal.gap || '每日粮不够养计划兵力';
      steps.push({
        id: 'build-field',
        command: 'build',
        args: { cityId: fieldCity.id, id: 'field', qty: 1 },
        needFields: builtFields + 1,
      });
    }
  }

  const market = buildingOf(rules, 'market');
  const builtMarkets = (query.cities || []).reduce((sum, row) => sum + builtCount(row, 'market'), 0);
  if (fieldsNeeded <= 0 && market && market.produce === 'money' && builtMarkets < cfg.minMarkets && !query.skipMarkets) {
    const marketCity = pickBuildCity(query, facts, market);
    if (marketCity) {
      goal.gap = goal.gap || '提高每日钱粮';
      steps.push({
        id: 'build-market',
        command: 'build',
        args: { cityId: marketCity.id, id: 'market', qty: 1 },
        needMarkets: builtMarkets + 1,
      });
    }
  }

  const needSend = plannedSendNeed(query, facts, target, keep, cfg);

  if (target && probe && fieldsNeeded <= 0 && city) {
    const defend = countsOfArmy(probe);
    const threat = majorityType(defend);
    if (threat === 'archer' || threat === 'cavalry') {
      const want = counterType(threat);
      const barracksId = barracksIdOf(want);
      if (barracksId !== 'barracks' && ownTypeTroops(query, want) <= 0 && builtCount(city, barracksId) <= 0) {
        const def = buildingOf(rules, barracksId);
        const buildCity = def ? pickBuildCity(query, facts, def) : null;
        if (buildCity) {
          goal.gap = goal.gap || '补克制兵种营';
          steps.push({
            id: 'build-counter-barracks',
            command: 'build',
            args: { cityId: buildCity.id, id: barracksId, qty: 1 },
          });
        }
      }
    }
  }
  const recruitQty = n(query.recruitQty);
  let combatReady = false;
  if (target && fieldsNeeded <= 0 && city) {
    if (!probe) combatReady = troops >= cfg.probeTroops;
    else {
      const defend = countsOfArmy(probe);
      const levels = rules.battleDamageLevels || [];
      const canWin = !!minWinSend(query, defend, levels, keep);
      combatReady = canWin;
    }
  }
  if (fieldsNeeded <= 0 && city && !query.surviveReady && !combatReady) {
    const want = Math.max(1, needSend - troops);
    const qty = query.lateAssault && recruitQty >= 1
      ? recruitQty
      : (recruitQty >= 1 ? Math.min(recruitQty, want) : want);
    if (qty >= 1) {
      goal.gap = goal.gap || '可出征兵力不够';
      steps.push({
        id: 'recruit',
        command: 'recruit-troops',
        args: { cityId: city.id, unitType: query.recruitUnit || 'infantry', qty },
        needTroops: troops + qty,
      });
    }
  }

  if (target && fieldsNeeded <= 0 && city) {
    if (!probe) {
      const probeRow = query.probes && query.probes[target.id];
      const probeCount = probeRow ? Math.max(0, Math.floor(Number(probeRow.failures) || 0)) : 0;
      if (probeCount >= cfg.maxProbeTimes) {
        goal.gap = goal.gap || '试探次数已满';
        const qty = recruitQty >= 1 ? recruitQty : 1;
        if (city && qty >= 1) {
          steps.push({
            id: 'recruit',
            command: 'recruit-troops',
            args: { cityId: city.id, unitType: query.recruitUnit || 'infantry', qty },
            needTroops: troops + qty,
          });
        }
      } else {
        const want = Math.max(cfg.probeTroops, Math.floor(Number(probeRow && probeRow.nextSend) || 0));
        const sources = pickSources(query, want, keep, cfg.probeUnit);
        const send = sources.reduce((sum, row) => sum + row.troops, 0);
        if (send >= cfg.probeTroops) {
          goal.gap = goal.gap || '目标守军未探明';
          steps.push({
            id: 'probe',
            command: 'attack',
            args: { cityId: target.id, x: target.x, y: target.y, sources },
          });
        }
      }
    } else {
      const defend = countsOfArmy(probe);
      const levels = rules.battleDamageLevels || [];
      const win = minWinSend(query, defend, levels, keep);
      const lateStuck = query.lateAssault && query.lateTarget && String(query.lateTarget.id) === String(target.id) && !win;
      if (win) {
        goal.gap = goal.gap || '争夺目标城';
        steps.push({
          id: 'attack',
          command: 'attack',
          args: { cityId: target.id, x: target.x, y: target.y, sources: win.sources },
        });
      } else {
        goal.gap = goal.gap || (lateStuck ? '后期目标打不下，先招兵' : '守军打不下，先招兵');
      }
    }
  }

  if (fieldsNeeded <= 0 && city && freeSlots(query, facts) > 0) {
    const barracks = buildingOf(rules, 'barracks');
    const haveBarracks = builtCount(city, 'barracks');
    if (barracks && cfg.minBarracks > 0 && haveBarracks < cfg.minBarracks && canPayBuild(city, query, barracks)) {
      goal.gap = goal.gap || '补兵种营';
      steps.push({
        id: 'build-barracks',
        command: 'build',
        args: { cityId: city.id, id: 'barracks', qty: 1 },
      });
    }
  }

  if ((pickedId === 'farm' || pickedId === 'recruit') && (query.lateTarget || query.lateAssault)) {
    const kept = steps.filter((step) => (
      step.command !== 'attack'
      && step.id !== 'probe'
      && step.id !== 'attack'
      && step.id !== 'chip'
    ));
    steps.length = 0;
    steps.push(...kept);
  } else if (pickedId === 'farm') {
    const kept = steps.filter((step) => step.id === 'build-field' || step.id === 'build-market' || step.id === 'recruit-one');
    if (kept.length) {
      steps.length = 0;
      steps.push(...kept);
    }
  } else if (pickedId === 'recruit') {
    const recruit = steps.filter((step) => step.command === 'recruit-troops' || step.id === 'build-field' || step.id === 'build-market');
    if (recruit.length) {
      steps.length = 0;
      steps.push(...recruit);
    }
  } else if (pickedId === 'attack' || pickedId === 'probe' || pickedId === 'chip') {
    const combat = steps.filter((step) => (
      step.id === 'build-field' || step.id === 'recruit-one' || step.id === 'build-counter-barracks'
      || step.id === 'probe' || step.id === 'attack' || step.id === 'chip' || step.id === 'recruit'
    ));
    if (combat.length) {
      steps.length = 0;
      steps.push(...combat);
    }
  }

  const current = nextOpenStep(steps, query, facts);
  if (!goal.gap && current) goal.gap = current.id;
  return { goal, steps, current, stamp: replanStamp, targetId: target && target.id || null, pickedId };
}

export function planBotDay({ facts, query, mind, forceReplan, planConfig, stamp, intent, picked }) {
  const previous = mind && mind.plan ? mind.plan : null;
  const next = buildPlan(facts || {}, query || {}, mind || {}, planConfig, stamp, intent, picked);
  const pickedId = picked && picked.id ? String(picked.id) : '';
  if (
    !forceReplan
    && previous
    && previous.stamp === next.stamp
    && previous.steps
    && (!pickedId || !previous.pickedId || previous.pickedId === pickedId)
    && nextOpenStep(previous.steps, query, facts)
  ) {
    const current = nextOpenStep(previous.steps, query, facts);
    return {
      goal: previous.goal,
      steps: previous.steps,
      current,
      keep: true,
      reason: '旧计划仍能完成目标',
      stamp: previous.stamp,
      targetId: previous.targetId,
      pickedId: previous.pickedId || pickedId,
    };
  }
  let reason = '重算计划';
  if (forceReplan) reason = '保命后重算';
  else if (!previous) reason = '还没有计划';
  else if (previous.goal && next.goal && previous.goal.targetId !== next.goal.targetId) reason = '最高目标变了';
  else if (previous.current && !currentFeasible(previous.current, query, facts) && !stepDone(previous.current, query)) {
    reason = '当前步骤已经做不成';
  } else if (previous.stamp !== next.stamp) reason = '关键数字变了';
  else if (previous.current && stepDone(previous.current, query)) reason = '当前步骤已完成';
  else if (mind && mind.rejected && previous.current) {
    const key = `plan:${previous.current.command}:${JSON.stringify(previous.current.args || {})}`;
    if (mind.rejected[key]) reason = '上一步被拒绝';
  }
  return { ...next, keep: false, reason };
}

export function planIssues(plan) {
  const current = plan && plan.current;
  if (!current || !current.command) return [];
  const issue = {
    branch: 'plan',
    command: current.command,
    args: current.args || {},
    title: current.id,
  };
  issue.key = `${issue.branch}:${issue.command}:${JSON.stringify(issue.args)}`;
  return [issue];
}

export function compactBotPlan(plan) {
  if (!plan) return null;
  return {
    goal: plan.goal || null,
    keep: plan.keep === true,
    reason: plan.reason || '',
    current: plan.current || null,
    steps: Array.isArray(plan.steps) ? plan.steps : [],
  };
}
