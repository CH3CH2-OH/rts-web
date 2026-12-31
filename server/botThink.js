import { allianceIssues, officeIssue, recruitSwitchIssues, surviveIssues, schemeIntelIssue, schemeIssues, transportIssue } from './botActions.js';
import { defaultBotPlanConfig, defaultBotStyles, readBotPlanConfig } from './botConfig.js';
import { planBotIntent } from './botIntent.js';
import { updateBotMemory, updateBotMood } from './botMind.js';
import { estimateFight, maxDamageTimes, planBotDay, planIssues } from './botPlan.js';
import { botQueries } from './botScheme.js';
import { scoreBotGoals } from './botScore.js';
import { botLateState, pickLateAllyTarget, lateAttackTarget, lordHaulIssue, lordBarracksIssue, cabinetPromoteIssue, cabinetApplyIssue, memberProduceIssue } from './botLate.js';

function planConfigOf(weights) {
  const parsed = readBotPlanConfig(weights && weights.plan ? weights.plan : weights);
  return parsed.ok ? parsed.config : defaultBotPlanConfig();
}

function issuePriority(issue) {
  const cmd = issue && issue.command;
  if (cmd === 'cancel-recruit' || cmd === 'recall-march') return 0;
  if (cmd === 'attack' || cmd === 'recruit-troops' || cmd === 'vassal-response' || cmd === 'vassal-cabinet-apply-reply' || cmd === 'vassal-cabinet' || cmd === 'vassal-cabinet-apply') return 1;
  if (cmd === 'build' || cmd === 'estate-build' || cmd === 'transport-resource' || cmd === 'transport-task-create') return 2;
  return 3;
}

export function capBotIssues(mind, issues, { day, maxActions }) {
  const next = { ...(mind || {}), rejected: { ...((mind && mind.rejected) || {}) }, rejectedDay: { ...((mind && mind.rejectedDay) || {}) } };
  const today = Math.max(0, Math.floor(Number(day) || 0));
  if (next.day !== today) {
    next.day = today;
    next.actions = 0;
  }
  const cap = Math.max(1, Math.min(8, Math.floor(Number(maxActions) || 3)));
  const list = issues || [];
  const ranked = list.map((issue, index) => ({ issue, index, priority: issuePriority(issue) }));
  ranked.sort((a, b) => a.priority - b.priority || a.index - b.index);
  const kept = new Set();
  for (const row of ranked) {
    if (!row.issue || !row.issue.command) {
      kept.add(row.index);
      continue;
    }
    if ((Number(next.actions) || 0) >= cap) break;
    kept.add(row.index);
    next.actions = (Number(next.actions) || 0) + 1;
  }
  const keptIssues = list.filter((_, index) => kept.has(index));
  return { mind: next, issues: keptIssues };
}

function stepSend(step) {
  return ((step && step.args && step.args.sources) || []).reduce((sum, row) => sum + Math.max(0, Math.floor(Number(row && row.troops) || 0)), 0);
}

export function updateBotMetrics(mind, plan, day) {
  const prev = (mind && mind.metrics) || {};
  const cities = { ...(prev.cities || {}) };
  const metrics = {
    thinkRounds: Math.max(0, Math.floor(Number(prev.thinkRounds) || 0)) + 1,
    cities,
    firstAttackRound: prev.firstAttackRound == null ? null : prev.firstAttackRound,
    totalAttackSend: Math.max(0, Math.floor(Number(prev.totalAttackSend) || 0)),
  };
  const steps = (plan && plan.steps) || [];
  for (const step of steps) {
    const cityId = step.args && step.args.cityId;
    if (!cityId) continue;
    const row = cities[cityId] || { probes: 0, attacks: 0, chips: 0, attackSend: 0 };
    const send = stepSend(step);
    if (step.id === 'probe') row.probes += 1;
    else if (step.id === 'attack') { row.attacks += 1; row.attackSend = Math.max(row.attackSend, send); }
    else if (step.id === 'chip') row.chips += 1;
    cities[cityId] = row;
  }
  const attack = steps.find((s) => s.id === 'attack');
  if (attack && metrics.firstAttackRound == null) {
    metrics.firstAttackRound = Math.max(0, Math.floor(Number(day) || 0));
    metrics.totalAttackSend = stepSend(attack);
  }
  return metrics;
}

export function heldAttackRecallIssues(facts, previous, branch) {
  if (!previous || previous.command !== 'attack' || !previous.args) return [];
  const cityId = previous.args.cityId;
  const issues = [];
  for (const march of (facts && facts.marches) || []) {
    if (!march || !march.isOwn || march.targetCityId !== cityId || march.status === 'returning') continue;
    issues.push({
      branch: branch || '',
      command: 'recall-march',
      args: { id: march.id },
    });
  }
  return issues;
}

function ownAttacker(battle, selfId, uid) {
  const attackers = Array.isArray(battle && battle.attackerPlayers) ? battle.attackerPlayers : [];
  return attackers.some((row) => row && (row.id === selfId || Number(row.uid) === Number(uid)))
    || (battle && battle.attacker && (battle.attacker.id === selfId || Number(battle.attacker.uid) === Number(uid)));
}

export function battleAbortIssues(facts, selfId, planConfig) {
  const cfg = planConfigOf({ plan: planConfig });
  const levels = facts && facts.rules && facts.rules.battleDamageLevels || [];
  const maxTimes = maxDamageTimes(levels);
  const issues = [];
  const seen = new Set();
  for (const battle of (facts && facts.battles) || []) {
    if (!battle || !ownAttacker(battle, selfId, facts && facts.uid)) continue;
    const attacker = Math.max(0, Math.floor(Number(battle.attackerTroops) || 0));
    const defender = Math.max(0, Math.floor(Number(battle.defenderTroops) || 0));
    if (attacker < 1 || defender < 1) continue;
    const ratio = defender / attacker;
    const maxed = cfg.abortMaxRatio !== 0 && maxTimes > 0 && ratio > maxTimes;
    const fight = estimateFight(
      armyFromRows(battle.attackerArmies, attacker),
      armyFromRows(battle.defenderArmies, defender),
      levels,
      visibleWall(facts, battle.cityId),
    );
    const hopeless = cfg.abortHopelessFight !== 0 && (cfg.allowChip === 0 ? !fight.win : !(fight.win || fight.weakened));
    if (!maxed && !hopeless) continue;
    for (const march of (facts && facts.marches) || []) {
      if (!march || !march.isOwn || march.status === 'returning') continue;
      if (march.status === 'marching' && !march.battleId) continue;
      if (String(march.targetCityId || '') !== String(battle.cityId || '') && String(march.battleId || '') !== String(battle.id || '')) continue;
      if (seen.has(march.id)) continue;
      seen.add(march.id);
      issues.push({ branch: 'plan', command: 'recall-march', args: { id: march.id }, title: 'abort' });
    }
  }
  return issues;
}

function attackSend(issue) {
  return ((issue && issue.args && issue.args.sources) || []).reduce((sum, row) => sum + Math.max(0, Math.floor(Number(row && row.troops) || 0)), 0);
}

function armyFromRows(rows, fallbackTroops) {
  const army = { infantry: 0, archer: 0, cavalry: 0, troops: 0 };
  if (Array.isArray(rows) && rows.length) {
    for (const row of rows) {
      const type = row && (row.unitType === 'archer' || row.unitType === 'cavalry') ? row.unitType : 'infantry';
      const troops = Math.max(0, Math.floor(Number(row && row.troops) || 0));
      army[type] += troops;
      army.troops += troops;
    }
    if (army.troops > 0) return army;
  }
  const total = Math.max(0, Math.floor(Number(fallbackTroops) || 0));
  return { infantry: total, archer: 0, cavalry: 0, troops: total };
}

function armyFromSources(sources) {
  return armyFromRows(sources, 0);
}

function visibleWall(facts, cityId) {
  const id = String(cityId || '');
  if (!id) return 0;
  const bags = [];
  const selfCities = facts && facts.resources && facts.resources.self && facts.resources.self.cities;
  if (Array.isArray(selfCities)) bags.push(...selfCities);
  for (const player of (facts && facts.resources && facts.resources.players) || []) {
    if (player && Array.isArray(player.cities)) bags.push(...player.cities);
  }
  if (Array.isArray(facts && facts.resources && facts.resources.neutralCities)) {
    bags.push(...facts.resources.neutralCities);
  }
  const city = bags.find((row) => row && String(row.id) === id);
  const defense = city && city.defense;
  if (!defense || typeof defense !== 'object') return 0;
  const hp = Math.max(0, Math.floor(Number(defense.hp) || 0));
  const extra = Math.max(0, Math.floor(Number(defense.extraDefense) || 0));
  return hp + extra;
}

function hopelessAttack(issue, query, facts, planConfig) {
  if (!issue || issue.command !== 'attack') return false;
  const cfg = planConfigOf({ plan: planConfig });
  const send = attackSend(issue);
  if (send < 1) return true;
  const cityId = issue.args && issue.args.cityId;
  const probe = query && query.probes && query.probes[cityId];
  if (!probe || !probe.known) return send < cfg.probeTroops;
  const fight = estimateFight(
    armyFromSources(issue.args && issue.args.sources),
    {
      infantry: probe.infantry,
      archer: probe.archer,
      cavalry: probe.cavalry,
      troops: probe.troops,
    },
    (facts && facts.rules && facts.rules.battleDamageLevels) || [],
    visibleWall(facts, cityId),
  );
  if (cfg.allowChip === 0) return !fight.win;
  return !(fight.win || fight.weakened);
}

function ownMarchTo(facts, cityId) {
  if (!cityId) return false;
  return ((facts && facts.marches) || []).some((march) => (
    march && march.isOwn && String(march.targetCityId || '') === String(cityId)
    && march.status !== 'returning' && march.status !== 'garrison'
  ));
}

function releaseHeldAttacks(facts, mind) {
  const issues = [];
  const branches = { ...((mind && mind.branches) || {}) };
  for (const [branch, held] of Object.entries(branches)) {
    if (!held || held.command !== 'attack') continue;
    if (ownMarchTo(facts, held.args && held.args.cityId)) continue;
    issues.push({ branch, release: true, previous: held });
    branches[branch] = null;
  }
  return { issues, branches };
}

function styleTilts(style, weights) {
  const styles = (weights && weights.styles) || defaultBotStyles();
  if (style && typeof style === 'object') return style;
  const id = style === 'aggressive' || style === 'diplomatic' || style === 'steady' ? style : 'steady';
  return styles[id] || defaultBotStyles().steady;
}

export function assembleBotThink({ brain, scheme, weights, facts, map, selfId, mind, maxActions, style }) {
  const previousMind = mind || {};
  const planConfig = planConfigOf(weights);
  const query = botQueries(facts, map, selfId, previousMind, planConfig);
  const day = facts && facts.resources && facts.resources.day;
  const late = botLateState({ facts, query, weights, selfId, day });
  if (late.assault) query.lateTarget = lateAttackTarget(query, map);
  if (late.assault && (!late.allowSplit || late.isLord)) query.lateAssault = true;
  if (late.joined && late.split && late.isLord && late.hasFollowers) query.skipMarkets = true;
  const tilts = styleTilts(style, weights);
  let plan = planBotDay({ facts, query, mind: previousMind, planConfig });
  let issues = [];
  let resultMind = previousMind;
  let stamp = '';
  let intent = previousMind.intent || null;
  let scores = { goals: [], picked: null };
  let picked = null;
  if (query.surviveReady) {
    issues = surviveIssues(facts, query);
    plan = planBotDay({ facts, query, mind: previousMind, forceReplan: true, planConfig });
    picked = { id: 'survive', score: 100, reason: '粮不够撑过保命天数' };
    scores = { goals: [picked], picked };
  } else {
    const memory = updateBotMemory(previousMind, facts, selfId, day, planConfig);
    const mood = updateBotMood({ ...previousMind, memory }, facts, selfId, day, planConfig);
    resultMind = { ...previousMind, memory, mood };
    intent = planBotIntent({ facts, query, mind: resultMind, style: tilts, planConfig, late });
    resultMind.intent = intent;
    scores = scoreBotGoals({ facts, query, mind: resultMind, style: tilts, intent, planConfig, late });
    picked = scores.picked;
    plan = planBotDay({ facts, query, mind: resultMind, planConfig, intent, picked });
    issues = planIssues(plan);
    if (picked && (picked.id === 'ally' || picked.id === 'reply')) {
      const lateTarget = late.seekAlly ? pickLateAllyTarget(facts, map, selfId, resultMind) : null;
      issues = allianceIssues(query, facts, resultMind, scores, lateTarget);
    } else if (picked && picked.id === 'office') {
      const office = officeIssue(facts);
      issues = office ? [office] : issues;
    } else if (picked && picked.id === 'transport') {
      const haul = transportIssue(query, facts);
      issues = haul ? [haul] : issues;
    } else if (picked && picked.id === 'scheme') {
      const schemes = schemeIssues(query, facts, planConfig, intent);
      if (schemes.length) issues = schemes.slice(0, 1);
    }
    if (!(picked && (picked.id === 'ally' || picked.id === 'reply'))) {
      const incoming = ((facts && facts.diplomacy && facts.diplomacy.requests) || [])
        .some((row) => row && row.role === 'incoming');
      if (incoming) {
        const replies = allianceIssues(query, facts, resultMind, scores, null);
        if (replies.length) issues = [...replies, ...issues.filter((issue) => issue.command !== 'vassal-response' && issue.command !== 'vassal-cabinet-apply-reply')];
      }
    }
    const promote = cabinetPromoteIssue(late);
    if (promote && !issues.some((issue) => issue.command === 'vassal-cabinet')) issues.unshift(promote);
    const apply = cabinetApplyIssue(late);
    if (apply && !issues.some((issue) => issue.command === 'vassal-cabinet-apply')) issues.unshift(apply);
    if (late.member && late.split) {
      const haul = lordHaulIssue(facts, late);
      if (haul) issues.push(haul);
      const produce = memberProduceIssue(facts, map, late);
      if (produce && !issues.some((issue) => issue.command === produce.command && issue.args && produce.args
        && issue.args.cityId === produce.args.cityId && issue.args.id === produce.args.id
        && issue.args.kind === produce.args.kind)) {
        issues.push(produce);
      }
    }
    const rebuild = lordBarracksIssue(facts, late);
    if (rebuild) issues.push(rebuild);
    if (late.assault && late.member && late.split) {
      const block = new Set([query.lateTarget && query.lateTarget.id, query.lastHighest && query.lastHighest.id].filter(Boolean).map(String));
      issues = issues.filter((issue) => !(issue.command === 'attack' && issue.args && block.has(String(issue.args.cityId))));
    }
  }
  const released = releaseHeldAttacks(facts, previousMind);
  if (released.issues.length) {
    resultMind = { ...resultMind, branches: released.branches };
    issues = [...released.issues, ...issues];
  }
  issues = issues.filter((issue) => issue && (issue.release || !hopelessAttack(issue, query, facts, planConfig)));
  if (!query.surviveReady) {
    const intelIssue = schemeIntelIssue(query, facts, planConfig);
    if (intelIssue) {
      issues = issues.filter((issue) => !(issue.command === 'attack' && issue.args
        && String(issue.args.cityId) === String(intelIssue.args.cityId)));
      issues.push(intelIssue);
    }
  }
  for (const extra of battleAbortIssues(facts, selfId, planConfig)) {
    if (issues.some((issue) => issue.command === extra.command && issue.args && extra.args && issue.args.id === extra.args.id)) continue;
    issues.unshift(extra);
  }
  if (!query.surviveReady) {
    for (const extra of recruitSwitchIssues(query)) {
      if (issues.some((issue) => issue.command === extra.command && issue.args && extra.args
        && issue.args.cityId === extra.args.cityId && issue.args.unitType === extra.args.unitType)) continue;
      issues.push(extra);
    }
  }
  const capped = capBotIssues({
    ...resultMind,
    day: previousMind.day,
    actions: previousMind.actions,
  }, issues, { day, maxActions });
  return {
    mind: {
      ...resultMind,
      ...capped.mind,
      plan,
      thoughtDay: Math.max(0, Math.floor(Number(day) || 0)),
      metrics: updateBotMetrics(previousMind, plan, day),
    },
    issues: capped.issues,
    query,
    plan,
    stamp,
    day,
    intent,
    scores,
    picked,
  };
}
