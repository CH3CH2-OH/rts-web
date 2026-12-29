import { pathToFileURL } from 'node:url';
import { assembleBotThink, heldAttackRecallIssues } from './botThink.js';
import { readBotLogLines } from './botLog.js';

function commandIssues(issues) {
  return (issues || []).filter((issue) => issue && issue.command).map((issue) => ({
    command: issue.command,
    args: issue.args || {},
    branch: issue.branch || '',
  }));
}

function sameIssues(left, right) {
  if (left.length !== right.length) return false;
  return left.every((issue, index) => (
    issue.command === right[index].command
    && JSON.stringify(issue.args) === JSON.stringify(right[index].args)
  ));
}

function ownNeighborIds(map, selfId, facts) {
  const self = facts && facts.resources && facts.resources.self;
  const selfRoot = (self && (self.factionRootId || self.id)) || selfId || '';
  const ids = new Set();
  for (const city of (map && map.cities) || []) {
    if (!city) continue;
    const own = city.ownerId === selfId || (selfRoot && city.factionRootId === selfRoot);
    if (!own) continue;
    for (const id of city.neighborIds || []) ids.add(id);
  }
  return ids;
}

export function assertReplayBaselines(step) {
  const fail = (text) => {
    const issue = (step.issues || []).find((row) => row && row.command === 'attack') || {};
    throw new Error(`第 ${step.day} 天 ${step.name || step.id} ${issue.branch || ''} ${issue.command || ''} ${JSON.stringify(issue.args || {})} ${text}`);
  };
  const neighbors = ownNeighborIds(step.map, step.id, step.facts);
  const cityIds = new Set(((step.map && step.map.cities) || []).map((city) => city && city.id).filter(Boolean));
  for (const issue of step.issues || []) {
    if (!issue || issue.command !== 'attack') continue;
    const cityId = issue.args && issue.args.cityId;
    if (!cityIds.has(cityId) || !neighbors.has(cityId)) fail('出征目标不是邻城');
    const sources = Array.isArray(issue.args && issue.args.sources) ? issue.args.sources : [];
    for (const source of sources) {
      if (!source || source.type === 'garrison') continue;
      const city = ((step.facts && step.facts.resources && step.facts.resources.self && step.facts.resources.self.cities) || [])
        .find((row) => row && row.id === source.cityId);
      const have = Math.max(0, Math.floor(Number(city && city.resources && city.resources.troops) || 0));
      if ((Number(source.troops) || 0) > have) fail('城池来源超过该城当时兵力');
    }
  }
  if (step.query && step.query.surviveReady && (step.issues || []).some((issue) => issue.command === 'recruit-troops')) {
    fail('缺粮时仍招兵');
  }
}

export function replayBotLog(rows) {
  const brains = new Map();
  const steps = [];
  const failures = [];
  for (const row of rows || []) {
    if (!row || row.t !== 'think') continue;
    const prev = brains.get(row.uid) || {};
    const scheme = row.scheme || prev.scheme;
    const weights = row.weights || prev.weights;
    if (row.scheme) brains.set(row.uid, { ...prev, scheme: row.scheme });
    if (row.weights) brains.set(row.uid, { ...prev, weights: row.weights });
    const assembled = assembleBotThink({
      brain: row.brain,
      scheme,
      weights,
      facts: row.facts,
      map: row.map,
      selfId: row.id,
      mind: row.mind,
      maxActions: row.maxActions,
    });
    const replayed = [];
    const releaseRecalls = [];
    for (const issue of assembled.issues || []) {
      if (issue && issue.release) {
        const recalls = commandIssues(heldAttackRecallIssues(row.facts, issue.previous, issue.branch));
        releaseRecalls.push(...recalls);
        replayed.push(...recalls);
      }
      if (issue && issue.command) replayed.push(...commandIssues([issue]));
    }
    const logged = commandIssues(row.issues);
    const step = { ...row, query: assembled.query, plan: assembled.plan, issues: replayed };
    try {
      assertReplayBaselines({ ...row, query: assembled.query, issues: assembled.issues });
      const matched = sameIssues(replayed, logged)
        || (releaseRecalls.length > 0 && sameIssues(replayed.filter((issue) => !releaseRecalls.some((recall) => (
          recall.command === issue.command && JSON.stringify(recall.args) === JSON.stringify(issue.args)
        ))), logged));
      if (!matched) {
        failures.push({
          day: row.day,
          name: row.name,
          text: '回放指令与日志不一致',
          replayed,
          logged,
        });
      }
    } catch (err) {
      failures.push({ day: row.day, name: row.name, text: err && err.message ? err.message : String(err) });
    }
    steps.push(step);
  }
  return { ok: failures.length === 0, steps, failures };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const filePath = process.argv[2];
  if (!filePath) {
    console.error('用法: node server/botReplay.js <日志文件>');
    process.exit(1);
  }
  const result = replayBotLog(readBotLogLines(filePath));
  if (!result.ok) {
    for (const failure of result.failures) console.error(failure.text || JSON.stringify(failure));
    process.exit(1);
  }
  console.log(`回放 ${result.steps.length} 步，指令一致`);
}
