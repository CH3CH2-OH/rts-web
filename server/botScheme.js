/**
 * 机器人行为树方案。运行时只认得并行、打分、顺序、选择、动作。
 * 动作的指令名必须来自指令表。事实路径读 botFacts，query 路径读下面算好的查询。
 */

import { defaultBotThresholds, fillBotActionQueries, applyRejectedFallbacks, syncBotProbes, rememberProbeAttack } from './botActions.js';
import { defaultBotPlanConfig, readBotPlanConfig } from './botConfig.js';
import { planBotDay, planIssues } from './botPlan.js';

export function defaultBotScheme() {
  return {
    id: 'default',
    name: '默认方案',
    root: {
      id: 'root',
      type: 'parallel',
      title: '总方案',
      children: [
        {
          id: 'victory',
          type: 'score',
          title: '胜负',
          children: [
            {
              id: 'expand',
              title: '扩张',
              when: [{ op: 'eq', fact: 'query.expandReady', value: true }],
              score: 70,
              then: {
                type: 'action',
                command: 'attack',
                args: {
                  cityId: '$query.expandTarget.id',
                  x: '$query.expandTarget.x',
                  y: '$query.expandTarget.y',
                  sources: '$query.expandSources',
                },
                while: { op: 'eq', fact: 'query.expandReady', value: true },
              },
            },
            {
              id: 'win-self',
              title: '自己赢',
              when: [
                { op: 'eq', fact: 'victory.roomMode', value: 'hegemony' },
                { op: 'gt', fact: 'query.highestCitiesLeft', value: 0 },
                { op: 'eq', fact: 'query.victoryReady', value: true },
                { op: 'exists', fact: 'query.mainCity.id' },
              ],
              score: 80,
              then: {
                type: 'action',
                command: 'attack',
                args: {
                  cityId: '$query.lastHighest.id',
                  x: '$query.lastHighest.x',
                  y: '$query.lastHighest.y',
                  sources: '$query.victorySources',
                },
                while: { op: 'gt', fact: 'query.highestCitiesLeft', value: 0 },
              },
            },
            {
              id: 'win-follow',
              title: '跟着赢',
              when: [
                { op: 'eq', fact: 'victory.roomMode', value: 'hegemony' },
                { op: 'gt', fact: 'query.highestCitiesLeft', value: 0 },
                { op: 'eq', fact: 'query.followReady', value: true },
                { op: 'exists', fact: 'query.followTarget.id' },
              ],
              score: 60,
              then: {
                type: 'action',
                command: 'attack',
                args: {
                  cityId: '$query.followTarget.id',
                  x: '$query.followTarget.x',
                  y: '$query.followTarget.y',
                  sources: '$query.followSources',
                },
                while: { op: 'gt', fact: 'query.highestCitiesLeft', value: 0 },
              },
            },
            {
              id: 'block-leader',
              title: '拦住领先者',
              when: [
                { op: 'eq', fact: 'victory.victoryMode', value: 'honor' },
                { op: 'gt', fact: 'query.leaderAhead', value: 0 },
                { op: 'eq', fact: 'query.victoryReady', value: true },
                { op: 'exists', fact: 'query.leaderCity.id' },
                { op: 'exists', fact: 'query.mainCity.id' },
              ],
              score: 50,
              then: {
                type: 'action',
                command: 'attack',
                args: {
                  cityId: '$query.leaderCity.id',
                  x: '$query.leaderCity.x',
                  y: '$query.leaderCity.y',
                  sources: '$query.victorySources',
                },
                while: { op: 'gt', fact: 'query.leaderAhead', value: 0 },
              },
            },
            {
              id: 'stay',
              title: '先留在局里',
              when: [],
              score: 10,
              then: { type: 'action', command: null },
            },
          ],
        },
        {
          id: 'upkeep',
          type: 'score',
          title: '过日子',
          children: [
            {
              id: 'survive',
              title: '保命',
              when: [{ op: 'eq', fact: 'query.surviveReady', value: true }],
              score: 100,
              then: {
                type: 'action',
                command: 'cancel-recruit',
                args: { cityId: '$query.mainCity.id', unitType: '$query.recruitingUnit' },
              },
            },
            {
              id: 'stockpile',
              title: '屯田',
              when: [{ op: 'eq', fact: 'query.stockpileReady', value: true }],
              score: 40,
              then: {
                type: 'action',
                command: 'build',
                args: { cityId: '$query.buildCityId', id: '$query.buildId', qty: 1 },
              },
            },
            {
              id: 'recruit',
              title: '招兵',
              when: [{ op: 'eq', fact: 'query.recruitReady', value: true }],
              score: 55,
              then: {
                type: 'action',
                command: 'recruit-troops',
                args: { cityId: '$query.mainCity.id', unitType: '$query.recruitUnit', qty: '$query.recruitQty' },
              },
            },
          ],
        },
      ],
    },
  };
}

function cityStock(city) {
  const stock = city && city.resources ? city.resources : {};
  const infantry = Math.max(0, Math.floor(Number(stock.infantry != null ? stock.infantry : stock.troops) || 0));
  const archer = Math.max(0, Math.floor(Number(stock.archer) || 0));
  const cavalry = Math.max(0, Math.floor(Number(stock.cavalry) || 0));
  return {
    money: Math.max(0, Math.floor(Number(stock.money) || 0)),
    food: Math.max(0, Math.floor(Number(stock.food) || 0)),
    infantry,
    archer,
    cavalry,
    troops: Math.max(0, Math.floor(Number(stock.troops) || (infantry + archer + cavalry))),
  };
}

export function botQueries(facts, map, selfId, mind, planConfig) {
  const resources = facts && facts.resources ? facts.resources : {};
  const players = Array.isArray(resources.players) ? resources.players : [];
  const self = resources.self || players.find((player) => player && player.id === selfId) || null;
  const selfRoot = (self && (self.factionRootId || self.id)) || selfId || '';
  const troops = Math.max(0, Number(self && self.resources && self.resources.troops) || 0);
  const food = Math.max(0, Number(self && self.resources && self.resources.food) || 0);
  const money = Math.max(0, Number(self && self.resources && self.resources.money) || 0);
  const honor = Math.max(0, Number(self && self.resources && self.resources.honor) || 0);
  const rules = facts && facts.rules ? facts.rules : {};
  const rawUpkeep = rules.troopFoodPerDay;
  const upkeep = rawUpkeep == null || rawUpkeep === '' ? 1 : Math.max(0, Math.floor(Number(rawUpkeep) || 0));
  const foodDays = troops <= 0 ? (food > 0 ? 99 : 0) : (upkeep <= 0 ? 99 : food / (troops * upkeep));
  const cities = map && Array.isArray(map.cities) ? map.cities : [];
  let maxLevel = 0;
  for (const city of cities) maxLevel = Math.max(maxLevel, Number(city && city.level) || 0);
  const highest = cities.filter((city) => city && (Number(city.level) || 0) === maxLevel && maxLevel > 0);
  const left = highest.filter((city) => city.factionRootId !== selfRoot);
  left.sort((a, b) => Number(b.attackable) - Number(a.attackable));
  const last = left[0] || null;
  const lastHighest = last ? {
    id: last.id,
    x: last.x,
    y: last.y,
    ownerId: last.ownerId || '',
    attackable: last.attackable === true,
  } : null;
  const owned = self && Array.isArray(self.cities) ? self.cities : [];
  const main = owned.find((city) => city && city.isMain) || owned[0] || null;
  let leader = null;
  for (const player of players) {
    if (!player || player.id === (self && self.id)) continue;
    const otherHonor = Number(player.resources && player.resources.honor) || 0;
    if (!leader || otherHonor > leader.honor) leader = { id: player.id, honor: otherHonor };
  }
  const selfHonor = Number(self && self.resources && self.resources.honor) || 0;
  const leaderCity = leader
    ? cities.find((city) => city && city.ownerId === leader.id && city.attackable) || null
    : null;
  const ownedIds = new Set(owned.map((city) => city && city.id).filter(Boolean));
  const completed = self && self.buildings && Array.isArray(self.buildings.completed) ? self.buildings.completed : [];
  const pendingRows = self && self.buildings && Array.isArray(self.buildings.pending) ? self.buildings.pending : [];
  const queryCities = owned.map((city) => {
    const stock = cityStock(city);
    const built = {};
    const readyBuilt = {};
    for (const row of completed) {
      if (!row || !row.id) continue;
      const cityId = row.cityId || (main && main.id) || '';
      if (String(cityId) !== String(city.id)) continue;
      readyBuilt[row.id] = (readyBuilt[row.id] || 0) + 1;
      built[row.id] = (built[row.id] || 0) + 1;
    }
    for (const row of pendingRows) {
      if (!row || !row.id) continue;
      const cityId = row.cityId || (main && main.id) || '';
      if (String(cityId) !== String(city.id)) continue;
      built[row.id] = (built[row.id] || 0) + 1;
    }
    return {
      id: city.id,
      isMain: city.isMain === true,
      x: city.x,
      y: city.y,
      money: stock.money,
      food: stock.food,
      infantry: stock.infantry,
      archer: stock.archer,
      cavalry: stock.cavalry,
      troops: stock.troops,
      buildingCount: Math.max(0, Math.floor(Number(city.buildingCount) || 0)),
      built,
      readyBuilt,
      recruit: city.recruit || null,
      recruits: Array.isArray(city.recruits) ? city.recruits : [],
    };
  });
  const units = queryCities.reduce((sum, city) => ({
    infantry: sum.infantry + city.infantry,
    archer: sum.archer + city.archer,
    cavalry: sum.cavalry + city.cavalry,
  }), { infantry: 0, archer: 0, cavalry: 0 });
  const garrisonMin = defaultBotThresholds().garrisonMin;
  const marchableTroops = queryCities.reduce((sum, city) => sum + Math.max(0, city.troops - garrisonMin), 0);
  const neighbors = [];
  const seen = new Set();
  for (const city of cities) {
    if (!city) continue;
    if (!ownedIds.has(city.id) && city.factionRootId !== selfRoot) continue;
    for (const id of city.neighborIds || []) {
      if (seen.has(id)) continue;
      const other = cities.find((row) => row && row.id === id);
      if (!other || !other.attackable) continue;
      seen.add(id);
      neighbors.push({
        id: other.id,
        x: other.x,
        y: other.y,
        level: Number(other.level) || 1,
        ownerId: other.ownerId || '',
        attackable: true,
        hops: 1,
        neutral: !other.ownerId,
      });
    }
  }
  const pending = self && self.buildings && Array.isArray(self.buildings.pending) ? self.buildings.pending.length : 0;
  const fieldDef = (rules.buildings || []).find((row) => row && row.produce === 'food');
  const fieldCount = completed.filter((row) => row && row.id === 'field').length;
  const cityCount = Math.max(1, owned.length);
  const dailyFood = Math.max(0, Math.floor(Number(rules.minDailyFood) || 0)) * cityCount
    + (fieldDef ? fieldCount * Math.max(0, Math.floor(Number(fieldDef.output) || 0)) : 0);
  const seizeOffers = facts && Array.isArray(facts.seizeOffers) ? facts.seizeOffers : [];
  const query = {
    day: Math.max(0, Math.floor(Number(resources.day) || 0)),
    marchTroops: troops,
    foodDays,
    dailyFood,
    money,
    food,
    honor,
    units,
    cities: queryCities,
    garrisons: ((facts && facts.marches) || []).filter((row) => (
      row && row.isOwn && row.status === 'garrison' && !row.battleId && !row.seizeHold && !row.decoyArmy
      && Math.max(0, Math.floor(Number(row.troops) || 0)) > 0
    )),
    marchableTroops,
    neighbors,
    highestCitiesLeft: left.length,
    ownHighestCount: highest.length - left.length,
    lastHighest,
    mainCity: main ? { id: main.id } : null,
    leaderAhead: leader ? leader.honor - selfHonor : 0,
    leaderCity: leaderCity ? {
      id: leaderCity.id,
      x: leaderCity.x,
      y: leaderCity.y,
      ownerId: leaderCity.ownerId || '',
      attackable: true,
    } : null,
    pendingBuilds: pending,
    freeSlots: 0,
    recruitQty: 0,
    buildCityId: '',
    buildId: '',
    expandTarget: null,
    expandSources: [],
    victoryTarget: null,
    victorySources: [],
    seizeOffer: seizeOffers[0] || null,
    schemes: facts && facts.schemes ? facts.schemes : null,
    probes: syncBotProbes(mind, facts, map, selfId, planConfig),
  };
  const parsed = readBotPlanConfig(planConfig);
  const cfg = parsed.ok ? parsed.config : defaultBotPlanConfig();
  return fillBotActionQueries(query, facts, {
    ...defaultBotThresholds(),
    surviveFoodDays: cfg.surviveFoodDays,
    minMarkets: cfg.minMarkets,
    minBarracks: cfg.minBarracks,
    probeStep: cfg.probeStep,
    garrisonRatioPct: cfg.garrisonRatioPct,
    foodNetBuffer: cfg.foodNetBuffer,
  }, { probes: query.probes });
}

export function botFactStamp(facts, query) {
  const victory = facts && facts.victory ? facts.victory : {};
  return JSON.stringify({
    roomMode: victory.roomMode || '',
    victoryMode: victory.victoryMode || '',
    left: query.highestCitiesLeft,
    troops: query.marchTroops,
    food: query.foodDays,
    leader: query.leaderAhead,
    day: facts && facts.resources ? facts.resources.day : 0,
  });
}

function readPath(path, facts, query) {
  const text = String(path || '');
  let cursor = text.startsWith('query.') ? query : facts;
  const parts = text.startsWith('query.') ? text.slice(6).split('.') : text.split('.');
  for (const part of parts) {
    if (part === '') continue;
    if (cursor == null) return undefined;
    cursor = cursor[part];
  }
  return cursor;
}

function sameValue(left, right) {
  const a = typeof left === 'number' ? left : Number(left);
  const b = typeof right === 'number' ? right : Number(right);
  if (Number.isFinite(a) && Number.isFinite(b) && String(left) !== '' && String(right) !== '') return a === b;
  return left === right;
}

function compare(op, left, right) {
  if (op === 'exists') return left != null && left !== '';
  if (op === 'eq') return sameValue(left, right);
  if (op === 'neq') return !sameValue(left, right);
  const a = Number(left);
  const b = Number(right);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  if (op === 'gt') return a > b;
  if (op === 'gte') return a >= b;
  if (op === 'lt') return a < b;
  if (op === 'lte') return a <= b;
  return false;
}

function whenOk(when, facts, query) {
  const list = Array.isArray(when) ? when : (when ? [when] : []);
  return list.every((item) => compare(item.op, readPath(item.fact, facts, query), item.value));
}

function resolveValue(value, facts, query) {
  if (typeof value === 'string' && value.startsWith('$')) return readPath(value.slice(1), facts, query);
  if (Array.isArray(value)) return value.map((item) => resolveValue(item, facts, query));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = resolveValue(item, facts, query);
    return out;
  }
  return value;
}

function scoreOf(node, facts, query) {
  if (typeof node.score === 'number') return node.score;
  const spec = node.score && typeof node.score === 'object' ? node.score : {};
  let total = Number(spec.base) || 0;
  for (const term of spec.add || []) total += (Number(readPath(term.fact, facts, query)) || 0) * (Number(term.weight) || 0);
  for (const term of spec.sub || []) total -= (Number(readPath(term.fact, facts, query)) || 0) * (Number(term.weight) || 0);
  return total;
}

function eligible(node, facts, query) {
  if (!whenOk(node.when, facts, query)) return false;
  if (node.score && typeof node.score === 'object' && node.score.threshold != null) {
    return scoreOf(node, facts, query) >= Number(node.score.threshold);
  }
  return true;
}

function walk(node, ctx) {
  if (!node || typeof node !== 'object') return null;
  if (node.type === 'score') {
    let best = null;
    let bestScore = -Infinity;
    for (const child of node.children || []) {
      if (!eligible(child, ctx.facts, ctx.query)) continue;
      const score = scoreOf(child, ctx.facts, ctx.query);
      if (score > bestScore) {
        best = child;
        bestScore = score;
      }
    }
    if (!best) return null;
    const picked = walk(best.then || best, ctx);
    if (picked && best.title && !picked.title) picked.title = best.title;
    return picked;
  }
  if (node.type === 'selector') {
    for (const child of node.children || []) {
      if (!whenOk(child.when, ctx.facts, ctx.query)) continue;
      const picked = walk(child, ctx);
      if (picked && picked.command && !commandBlocked(ctx, picked)) return picked;
    }
    return null;
  }
  if (node.type === 'sequence') {
    for (const child of node.children || []) {
      if (!whenOk(child.when, ctx.facts, ctx.query)) return null;
      const picked = walk(child, ctx);
      if (picked && picked.command) return picked;
    }
    return null;
  }
  if (node.type === 'action') {
    if (!whenOk(node.when, ctx.facts, ctx.query)) return null;
    return {
      command: node.command || null,
      args: resolveValue(node.args || {}, ctx.facts, ctx.query),
      while: node.while || null,
      title: node.title || '',
    };
  }
  return null;
}

function commandKey(branch, picked) {
  return `${branch}:${picked.command}:${JSON.stringify(picked.args)}`;
}

function commandBlocked(ctx, picked) {
  return !!(picked && picked.command && ctx.mind.rejected[commandKey(ctx.branch, picked)] === ctx.stamp);
}

function ownMarchTo(facts, cityId) {
  if (!cityId) return false;
  return ((facts && facts.marches) || []).some((march) => (
    march && march.isOwn && String(march.targetCityId || '') === String(cityId)
    && march.status !== 'returning' && march.status !== 'garrison'
  ));
}

function considerBranch(node, ctx) {
  const branch = node.id || ctx.branch;
  ctx.branch = branch;
  const held = ctx.mind.branches[branch];
  if (held && held.command === 'attack' && ownMarchTo(ctx.facts, held.args && held.args.cityId)) return;
  if (held && held.command && held.command !== 'attack' && held.while && whenOk(held.while, ctx.facts, ctx.query)) return;
  if (held && held.command) {
    ctx.issues.push({ branch, release: true, previous: held });
    ctx.mind.branches[branch] = null;
  }
  const picked = walk(node, ctx);
  if (!picked || !picked.command) return;
  const key = commandKey(branch, picked);
  if (ctx.mind.rejected[key] === ctx.stamp) return;
  ctx.issues.push({
    branch,
    key,
    command: picked.command,
    args: picked.args,
    while: picked.while,
    title: picked.title,
  });
}

const NODE_TYPES = new Set(['parallel', 'score', 'sequence', 'selector', 'action']);
const CONDITION_OPS = new Set(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'exists']);
const SCHEME_ID = /^[A-Za-z0-9_-]{1,32}$/;

export function botFactChoices() {
  return [
    { path: 'victory.roomMode', label: '房间模式' },
    { path: 'victory.victoryMode', label: '胜利方式' },
    { path: 'victory.victoryHonor', label: '荣誉胜利线' },
    { path: 'resources.day', label: '天数' },
    { path: 'resources.self.resources.troops', label: '自己的兵' },
    { path: 'resources.self.resources.food', label: '自己的粮' },
    { path: 'resources.self.resources.money', label: '自己的钱' },
    { path: 'resources.self.resources.honor', label: '自己的荣誉' },
    { path: 'query.marchTroops', label: '可出征兵力' },
    { path: 'query.foodDays', label: '粮还能养的天数' },
    { path: 'query.highestCitiesLeft', label: '未归己方的最高城数' },
    { path: 'query.ownHighestCount', label: '己方最高城数' },
    { path: 'query.lastHighest.id', label: '最后一座最高城' },
    { path: 'query.lastHighest.ownerId', label: '最后一座最高城的城主' },
    { path: 'query.mainCity.id', label: '主城' },
    { path: 'query.leaderAhead', label: '领先者高出的荣誉' },
    { path: 'query.leaderCity.id', label: '领先者旁边能打的城' },
    { path: 'query.money', label: '自己的钱' },
    { path: 'query.food', label: '自己的粮' },
    { path: 'query.recruitQty', label: '这次招兵数量' },
    { path: 'query.expandTarget.id', label: '扩张目标' },
    { path: 'query.buildId', label: '要盖的建筑' },
    { path: 'query.buildCityId', label: '要盖建筑的城' },
    { path: 'query.surviveReady', label: '该保命' },
    { path: 'query.stockpileReady', label: '该屯田' },
    { path: 'query.recruitReady', label: '该招兵' },
    { path: 'query.expandReady', label: '该扩张' },
    { path: 'query.victoryReady', label: '该攻坚' },
    { path: 'query.freeSlots', label: '空建筑位' },
    { path: 'query.seizeOffer.offerId', label: '待占领城池' },
    { path: 'query.lastHighest.attackable', label: '最后一座最高城能打' },
    { path: 'query.recruitUnit', label: '这次招兵兵种' },
    { path: 'query.followReady', label: '该跟着赢' },
    { path: 'query.followTarget.id', label: '跟着赢的目标' },
  ];
}

export function schemeHasPhaseOneActions(scheme) {
  const text = JSON.stringify(scheme || {});
  return text.includes('query.expandReady')
    && text.includes('query.stockpileReady')
    && text.includes('query.recruitQty')
    && text.includes('query.recruitUnit')
    && text.includes('win-follow')
    && text.includes('"op":"gt","fact":"query.highestCitiesLeft"');
}

function schemeNodeId(raw, used, fallback) {
  const text = String(raw || '').trim();
  let id = SCHEME_ID.test(text) ? text : fallback;
  if (used.has(id)) {
    let n = 2;
    while (used.has(`${id}-${n}`)) n += 1;
    id = `${id}-${n}`.slice(0, 32);
  }
  used.add(id);
  return id;
}

function normalizeConditionList(raw) {
  const list = Array.isArray(raw) ? raw : (raw && typeof raw === 'object' ? [raw] : []);
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const op = String(item.op || '');
    if (!CONDITION_OPS.has(op)) continue;
    const fact = String(item.fact || '').trim().slice(0, 80);
    if (!fact) continue;
    const row = { op, fact };
    if (op !== 'exists') row.value = normalizeArgValue(item.value, 0);
    out.push(row);
    if (out.length >= 12) break;
  }
  return out;
}

function normalizeArgValue(value, depth) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return value.slice(0, 80);
  if (depth >= 4 || value == null) return '';
  if (Array.isArray(value)) return value.slice(0, 12).map((item) => normalizeArgValue(item, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value).slice(0, 16)) {
      const name = String(key).slice(0, 40);
      if (name) out[name] = normalizeArgValue(item, depth + 1);
    }
    return out;
  }
  return '';
}

function normalizeScore(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.max(-9999, Math.min(9999, Math.round(raw)));
  if (!raw || typeof raw !== 'object') return 0;
  const spec = { base: Math.max(-9999, Math.min(9999, Math.round(Number(raw.base) || 0))) };
  if (raw.threshold != null && raw.threshold !== '' && Number.isFinite(Number(raw.threshold))) {
    spec.threshold = Math.max(-9999, Math.min(9999, Math.round(Number(raw.threshold))));
  }
  const terms = (list) => (Array.isArray(list) ? list : []).slice(0, 8).map((term) => ({
    fact: String(term && term.fact || '').slice(0, 80),
    weight: Math.round(Number(term && term.weight) || 0),
  })).filter((term) => term.fact);
  const add = terms(raw.add);
  const sub = terms(raw.sub);
  if (add.length) spec.add = add;
  if (sub.length) spec.sub = sub;
  if (spec.threshold == null && !spec.add && !spec.sub) return spec.base;
  return spec;
}

function normalizeSchemeNode(raw, depth, used) {
  if (!raw || typeof raw !== 'object' || depth > 8) return null;
  let source = raw;
  if (!NODE_TYPES.has(raw.type) && raw.then && typeof raw.then === 'object') {
    source = {
      ...raw.then,
      id: raw.id || raw.then.id,
      title: raw.title || raw.then.title,
      when: raw.when || raw.then.when,
      score: raw.score != null ? raw.score : raw.then.score,
      while: raw.then.while || raw.while,
    };
  }
  if (!NODE_TYPES.has(source.type)) return null;
  const node = {
    id: schemeNodeId(source.id, used, `n${depth}${used.size}`),
    type: source.type,
    title: String(source.title || source.type).trim().slice(0, 24) || source.type,
  };
  const when = normalizeConditionList(source.when);
  if (when.length) node.when = when;
  if (source.score != null) node.score = normalizeScore(source.score);
  if (source.type === 'action') {
    const command = source.command == null ? '' : String(source.command).trim();
    node.command = command ? command.slice(0, 40) : null;
    node.args = source.args && typeof source.args === 'object' && !Array.isArray(source.args)
      ? normalizeArgValue(source.args, 0)
      : {};
    const hold = normalizeConditionList(source.while);
    if (hold.length === 1) node.while = hold[0];
    else if (hold.length) node.while = hold;
    return node;
  }
  node.children = [];
  const childIds = new Set();
  for (const child of Array.isArray(source.children) ? source.children : []) {
    const next = normalizeSchemeNode(child, depth + 1, childIds);
    if (next) node.children.push(next);
  }
  return node;
}

export function normalizeBotScheme(raw) {
  if (!raw || typeof raw !== 'object') return { ok: false, error: '方案格式不对' };
  const id = String(raw.id || '').trim();
  if (!SCHEME_ID.test(id)) return { ok: false, error: '方案编号只能用字母、数字、下划线和短横线' };
  const root = normalizeSchemeNode(raw.root, 0, new Set());
  if (!root) return { ok: false, error: `${raw.name || id} 缺少行为树` };
  return {
    ok: true,
    scheme: {
      id,
      name: String(raw.name || id).trim().slice(0, 24) || id,
      root,
    },
  };
}

export function defaultBotSchemes() {
  const parsed = normalizeBotScheme(defaultBotScheme());
  return parsed.ok ? [parsed.scheme] : [];
}

export function normalizeBotSchemeStore(raw) {
  const fallback = () => ({ ok: false, error: '还没有方案', schemes: defaultBotSchemes() });
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.schemes)) return fallback();
  const schemes = [];
  const seen = new Set();
  for (const item of raw.schemes) {
    const parsed = normalizeBotScheme(item);
    if (!parsed.ok || seen.has(parsed.scheme.id)) continue;
    seen.add(parsed.scheme.id);
    schemes.push(parsed.scheme);
    if (schemes.length >= 24) break;
  }
  if (!schemes.length) return fallback();
  return { ok: true, schemes };
}

export function runBotScheme({ scheme, facts, map, selfId, mind, stamp, plan, planConfig }) {
  const tree = scheme || defaultBotScheme();
  const baseQuery = botQueries(facts, map, selfId, mind, planConfig);
  const nextStamp = stamp || botFactStamp(facts, baseQuery);
  const query = applyRejectedFallbacks(baseQuery, mind && mind.rejected, nextStamp);
  const nextPlan = plan || planBotDay({ facts, query, mind, planConfig, stamp: nextStamp });
  const state = {
    branches: { ...(mind && mind.branches) },
    rejected: { ...(mind && mind.rejected) },
    rejectedDay: { ...(mind && mind.rejectedDay) },
    probes: { ...(query.probes || {}) },
    plan: nextPlan,
  };
  const issues = [];
  for (const [branch, held] of Object.entries(state.branches || {})) {
    if (!held || held.command !== 'attack') continue;
    if (ownMarchTo(facts, held.args && held.args.cityId)) continue;
    issues.push({ branch, release: true, previous: held });
    state.branches[branch] = null;
  }
  if (nextPlan && nextPlan.current && nextPlan.current.command && !query.surviveReady) {
    issues.push(...planIssues(nextPlan));
  } else {
    const ctx = { facts: facts || {}, query, mind: state, stamp: nextStamp, issues };
    const root = tree.root;
    if (root && root.type === 'parallel') {
      for (const child of root.children || []) considerBranch(child, ctx);
    } else if (root) {
      considerBranch({ ...root, id: root.id || 'root' }, ctx);
    }
  }
  for (const issue of issues) {
    if (issue && issue.command === 'attack' && issue.args && issue.args.cityId) {
      const neighbor = (query.neighbors || []).find((row) => row && row.id === issue.args.cityId);
      state.probes = rememberProbeAttack(state.probes, issue.args.cityId, neighbor && neighbor.ownerId, issue.args.sources);
    }
  }
  return { mind: state, issues, query, stamp: nextStamp, plan: nextPlan };
}
