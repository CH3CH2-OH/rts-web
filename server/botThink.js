import { recruitSwitchIssues, surviveIssues } from './botActions.js';
import { botQueries, runBotScheme } from './botScheme.js';
import { runBotWeights } from './botWeights.js';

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

export function assembleBotThink({ brain, scheme, weights, facts, map, selfId, mind, maxActions }) {
  const previousMind = mind || {};
  const result = brain === 'weights'
    ? runBotWeights({ config: weights, facts, map, selfId, mind: previousMind })
    : runBotScheme({ scheme, facts, map, selfId, mind: previousMind });
  const day = facts && facts.resources && facts.resources.day;
  const issues = [...(result.issues || [])];
  const query = result.query || botQueries(facts, map, selfId, result.mind);
  if (query.surviveReady) {
    for (const extra of surviveIssues(facts, query)) {
      if (extra.command === 'cancel-recruit' && issues.some((issue) => issue.command === 'cancel-recruit')) continue;
      if (issues.some((issue) => issue.command === extra.command && JSON.stringify(issue.args) === JSON.stringify(extra.args))) continue;
      issues.push(extra);
    }
  }
  for (const extra of recruitSwitchIssues(query)) {
    if (issues.some((issue) => issue.command === extra.command && JSON.stringify(issue.args) === JSON.stringify(extra.args))) continue;
    issues.push(extra);
  }
  const capped = capBotIssues({
    ...result.mind,
    day: previousMind.day,
    actions: previousMind.actions,
  }, issues, { day, maxActions });
  return {
    mind: {
      ...result.mind,
      ...capped.mind,
      thoughtDay: Math.max(0, Math.floor(Number(day) || 0)),
    },
    issues: capped.issues,
    query,
    stamp: result.stamp,
    day,
  };
}
