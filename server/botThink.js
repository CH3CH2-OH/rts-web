import { recruitSwitchIssues, surviveIssues } from './botActions.js';
import { defaultBotPlanConfig, readBotPlanConfig } from './botConfig.js';
import { estimateFight, maxDamageTimes, planBotDay, planIssues } from './botPlan.js';
import { botQueries, runBotScheme } from './botScheme.js';
import { runBotWeights } from './botWeights.js';

function planConfigOf(weights) {
  const parsed = readBotPlanConfig(weights && weights.plan ? weights.plan : weights);
  return parsed.ok ? parsed.config : defaultBotPlanConfig();
}

export function capBotIssues(mind, issues, { day, maxActions }) {
  const next = { ...(mind || {}), rejected: { ...((mind && mind.rejected) || {}) } };
  const today = Math.max(0, Math.floor(Number(day) || 0));
  if (next.day !== today) {
    next.day = today;
    next.actions = 0;
  }
  const cap = Math.max(1, Math.min(8, Math.floor(Number(maxActions) || 3)));
  const kept = [];
  for (const issue of issues || []) {
    if (!issue || !issue.command) {
      kept.push(issue);
      continue;
    }
    if ((Number(next.actions) || 0) >= cap) continue;
    kept.push(issue);
    next.actions = (Number(next.actions) || 0) + 1;
  }
  return { mind: next, issues: kept };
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
      { infantry: attacker, archer: 0, cavalry: 0, troops: attacker },
      { infantry: defender, archer: 0, cavalry: 0, troops: defender },
      levels,
    );
    const hopeless = cfg.abortHopelessFight !== 0 && !(fight.win || fight.weakened);
    if (!maxed && !hopeless) continue;
    for (const march of (facts && facts.marches) || []) {
      if (!march || !march.isOwn || march.status === 'returning') continue;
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

function hopelessAttack(issue, query, facts, planConfig) {
  if (!issue || issue.command !== 'attack') return false;
  const cfg = planConfigOf({ plan: planConfig });
  const send = attackSend(issue);
  if (send < 1) return true;
  const cityId = issue.args && issue.args.cityId;
  const probe = query && query.probes && query.probes[cityId];
  if (!probe || !probe.known) return send < cfg.probeTroops;
  const fight = estimateFight(
    { infantry: send, archer: 0, cavalry: 0, troops: send },
    {
      infantry: probe.infantry,
      archer: probe.archer,
      cavalry: probe.cavalry,
      troops: probe.troops,
    },
    (facts && facts.rules && facts.rules.battleDamageLevels) || [],
  );
  if (cfg.allowChip === 0) return !fight.win;
  return !(fight.win || fight.weakened);
}

export function assembleBotThink({ brain, scheme, weights, facts, map, selfId, mind, maxActions }) {
  const previousMind = mind || {};
  const planConfig = planConfigOf(weights);
  const query = botQueries(facts, map, selfId, previousMind, planConfig);
  let plan = planBotDay({ facts, query, mind: previousMind, planConfig });
  const day = facts && facts.resources && facts.resources.day;
  let issues = [];
  let resultMind = previousMind;
  let stamp = '';
  if (query.surviveReady) {
    issues = surviveIssues(facts, query);
    plan = planBotDay({ facts, query, mind: previousMind, forceReplan: true, planConfig });
  } else if (plan.current && plan.current.command) {
    const brainResult = brain === 'weights'
      ? runBotWeights({ config: weights, facts, map, selfId, mind: previousMind, plan })
      : runBotScheme({ scheme, facts, map, selfId, mind: previousMind, plan });
    resultMind = brainResult.mind;
    stamp = brainResult.stamp;
    issues = [
      ...(brainResult.issues || []).filter((issue) => issue && issue.release),
      ...planIssues(plan),
    ];
  } else {
    const brainResult = brain === 'weights'
      ? runBotWeights({ config: weights, facts, map, selfId, mind: previousMind, plan })
      : runBotScheme({ scheme, facts, map, selfId, mind: previousMind, plan });
    resultMind = brainResult.mind;
    stamp = brainResult.stamp;
    issues = [...(brainResult.issues || [])];
  }
  issues = issues.filter((issue) => !hopelessAttack(issue, query, facts, planConfig));
  for (const extra of battleAbortIssues(facts, selfId, planConfig)) {
    if (issues.some((issue) => issue.command === extra.command && issue.args && extra.args && issue.args.id === extra.args.id)) continue;
    issues.unshift(extra);
  }
  if (!query.surviveReady) {
    for (const extra of recruitSwitchIssues(query)) {
      if (issues.some((issue) => issue.command === extra.command && JSON.stringify(issue.args) === JSON.stringify(extra.args))) continue;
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
    },
    issues: capped.issues,
    query,
    plan,
    stamp,
    day,
  };
}
