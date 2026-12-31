import { defaultBotConfig, normalizeBotConfig } from './botConfig.js';
import { fillBotActionQueries, surviveIssues, applyRejectedFallbacks, rememberProbeAttack } from './botActions.js';
import { planBotDay, planIssues } from './botPlan.js';
import { botFactStamp, botQueries } from './botScheme.js';

function thresholdsOf(config) {
  return {
    surviveFoodDays: config.survive.foodDays,
    recruitFoodDaysAfter: config.recruit.foodDaysAfter,
    expandMinTroops: config.expand.minTroops,
    garrisonMin: config.expand.garrisonMin,
    expandFoodDaysAfter: config.expand.foodDaysAfter,
  };
}

export function runBotWeights({ config, facts, map, selfId, mind, stamp, plan }) {
  const parsed = normalizeBotConfig(config || defaultBotConfig());
  const weights = parsed.ok ? parsed.config : defaultBotConfig();
  const base = botQueries(facts, map, selfId, mind, weights.plan);
  const filled = fillBotActionQueries(base, facts, {
    ...thresholdsOf(weights),
    surviveFoodDays: (weights.plan && weights.plan.surviveFoodDays != null)
      ? weights.plan.surviveFoodDays
      : thresholdsOf(weights).surviveFoodDays,
    minMarkets: weights.plan && weights.plan.minMarkets,
    minBarracks: weights.plan && weights.plan.minBarracks,
    probeStep: weights.plan && weights.plan.probeStep,
    garrisonRatioPct: weights.plan && weights.plan.garrisonRatioPct,
    foodNetBuffer: weights.plan && weights.plan.foodNetBuffer,
  }, { probes: base.probes });
  const nextStamp = stamp || botFactStamp(facts, filled);
  const query = applyRejectedFallbacks(filled, mind && mind.rejected, nextStamp, thresholdsOf(weights));
  const nextPlan = plan || planBotDay({ facts, query, mind, planConfig: weights.plan, stamp: nextStamp });
  const day = Math.max(0, Math.floor(Number(facts && facts.resources && facts.resources.day) || 0));
  const nextMind = {
    day: mind && mind.day || 0,
    actions: mind && mind.actions || 0,
    goal: mind && mind.goal || '',
    rejected: { ...(mind && mind.rejected) },
    rejectedDay: { ...(mind && mind.rejectedDay) },
    branches: { ...((mind && mind.branches) || {}) },
    probes: { ...(query.probes || {}) },
    plan: nextPlan,
  };
  if (nextMind.day !== day) {
    nextMind.day = day;
    nextMind.goal = '';
  }
  const issues = [];
  if (query.surviveReady) {
    nextMind.goal = 'survive';
    issues.push(...surviveIssues(facts, query));
  } else if (nextPlan && nextPlan.current && nextPlan.current.command) {
    issues.push(...planIssues(nextPlan));
  } else {
    const marchOut = ((facts && facts.marches) || []).some((march) => (
      march && march.isOwn && march.status !== 'returning' && march.status !== 'garrison' && march.targetCityId
    ));
    const options = [
      query.stockpileReady ? { id: 'stockpile', weight: weights.stockpile.weight, issue: {
        branch: 'stockpile', command: 'build', title: '屯田',
        args: { cityId: query.buildCityId, id: query.buildId, qty: 1 },
      } } : null,
      query.recruitReady ? { id: 'recruit', weight: weights.recruit.weight, issue: {
        branch: 'recruit', command: 'recruit-troops', title: '招兵',
        args: { cityId: query.mainCity.id, unitType: query.recruitUnit || 'infantry', qty: query.recruitQty },
      } } : null,
      query.expandReady && !marchOut ? { id: 'expand', weight: weights.expand.weight, issue: {
        branch: 'expand', command: 'attack', title: '扩张',
        args: {
          cityId: query.expandTarget.id, x: query.expandTarget.x, y: query.expandTarget.y,
          sources: query.expandSources,
        },
        while: { op: 'eq', fact: 'query.expandReady', value: true },
      } } : null,
      query.victoryReady && !marchOut ? { id: 'victory', weight: facts && facts.victory && facts.victory.roomMode === 'hegemony' ? 80 : 50, issue: {
        branch: 'victory', command: 'attack', title: '攻坚',
        args: {
          cityId: query.victoryTarget.id, x: query.victoryTarget.x, y: query.victoryTarget.y,
          sources: query.victorySources,
        },
      } } : null,
      query.followReady && !marchOut ? { id: 'follow', weight: 60, issue: {
        branch: 'follow', command: 'attack', title: '跟着赢',
        args: {
          cityId: query.followTarget.id, x: query.followTarget.x, y: query.followTarget.y,
          sources: query.followSources,
        },
      } } : null,
    ].filter(Boolean).sort((a, b) => b.weight - a.weight);
    if (nextMind.goal && nextMind.goal !== 'survive') {
      const held = options.find((row) => row.id === nextMind.goal);
      if (held) issues.push(held.issue);
    } else {
      const picked = options[0];
      if (picked) {
        nextMind.goal = picked.id;
        issues.push(picked.issue);
      }
    }
  }
  const kept = issues.filter((issue) => {
    const key = `${issue.branch}:${issue.command}:${JSON.stringify(issue.args)}`;
    issue.key = key;
    return nextMind.rejected[key] !== nextStamp;
  });
  for (const issue of kept) {
    if (issue && issue.command === 'attack' && issue.args && issue.args.cityId) {
      const neighbor = (query.neighbors || []).find((row) => row && row.id === issue.args.cityId);
      nextMind.probes = rememberProbeAttack(nextMind.probes, issue.args.cityId, neighbor && neighbor.ownerId, issue.args.sources);
    }
  }
  return { mind: nextMind, issues: kept, query, stamp: nextStamp, plan: nextPlan };
}
