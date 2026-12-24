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
  return (Number(city.money) || Number(query.money) || 0) >= def.costMoney
    && (Number(city.food) || Number(query.food) || 0) >= def.costFood;
}

function cityHasRecruitJob(city) {
  if (!city) return false;
  if (city.recruit) return true;
  return Array.isArray(city.recruits) && city.recruits.length > 0;
}

export function fillBotActionQueries(query, facts, thresholds) {
  const rules = (facts && facts.rules) || {};
  const t = { ...defaultBotThresholds(), ...(thresholds || {}) };
  const next = { ...query };
  const price = Math.max(1, Math.floor(Number(rules.recruitPrice) || 1));
  const pay = rules.recruitPayKind === 'food' ? Number(query.food) || 0 : Number(query.money) || 0;
  const afford = Math.floor(pay / price);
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
  next.surviveReady = Number(query.foodDays) < t.surviveFoodDays;
  const main = (query.cities || []).find((row) => row && row.isMain) || (query.cities || [])[0] || query.mainCity;
  next.recruiting = cityHasRecruitJob(main);
  next.recruitReady = !next.surviveReady && recruitQty >= 1 && !!query.mainCity && !next.recruiting;

  const field = buildingCost(rules, 'field');
  const market = buildingCost(rules, 'market');
  const city = (query.cities || []).find((row) => row && row.isMain) || (query.cities || [])[0] || null;
  const pending = Number(query.pendingBuilds) || 0;
  const limit = Math.max(0, Math.floor(Number(rules.buildingLimit) || 0));
  const slots = city && limit > 0 ? Math.max(0, limit - (Number(city.buildingCount) || 0)) : 0;
  next.freeSlots = slots;
  const wantField = field && (Number(query.foodDays) <= Number(query.money) || !market);
  const preferred = wantField ? field : market;
  const fallback = preferred === field ? market : field;
  const pick = canBuildHere(city, query, preferred)
    ? preferred
    : (canBuildHere(city, query, fallback) ? fallback : null);
  const canPay = !!pick;
  next.stockpileReady = !next.surviveReady && slots > 0 && pending < (Number(rules.maxConcurrentBuilds) || 0) && !!canPay;
  next.buildCityId = next.stockpileReady ? city.id : '';
  next.buildId = next.stockpileReady ? pick.id : '';

  Object.assign(next, pickExpand(next, t));
  Object.assign(next, pickVictory(next, t));
  Object.assign(next, pickFollow(next, t));
  return next;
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

function targetGarrison(query, target) {
  const neighbor = (query.neighbors || []).find((row) => row && target && row.id === target.id);
  if (neighbor) return Math.max(0, Math.floor(Number(neighbor.troops) || 0));
  return Math.max(0, Math.floor(Number(target && target.troops) || 0));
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

function pickAttackSources(query, target, need, minSend, garrisonMin) {
  const want = Math.max(need, minSend);
  const cities = [...(query.cities || [])].filter((row) => row && row.id);
  cities.sort((a, b) => cityDistance(a, target) - cityDistance(b, target) || String(a.id).localeCompare(String(b.id)));
  const sources = [];
  let left = want;
  for (const city of cities) {
    const spare = Math.max(0, (Number(city.infantry) || Number(city.troops) || 0) - garrisonMin);
    if (spare < 1) continue;
    const take = Math.min(spare, left);
    sources.push({ type: 'city', cityId: city.id, unitType: 'infantry', troops: take });
    left -= take;
    if (left <= 0) break;
  }
  return left <= 0 ? sources : [];
}

function attackPlan(query, raw, thresholds) {
  const t = { ...defaultBotThresholds(), ...(thresholds || {}) };
  const target = raw && raw.id
    ? { id: raw.id, x: raw.x, y: raw.y, ownerId: raw.ownerId || '' }
    : null;
  const need = target ? Math.max(t.expandMinTroops, targetGarrison(query, raw) + 1) : 0;
  const sources = target && targetIsAttackable(query, raw)
    ? pickAttackSources(query, raw, need, t.expandMinTroops, t.garrisonMin)
    : [];
  return { target, sources, ready: sources.length > 0 };
}

function pickVictory(query, thresholds) {
  const raw = query.lastHighest && query.lastHighest.id ? query.lastHighest : (query.leaderCity || null);
  const plan = attackPlan(query, raw, thresholds);
  return {
    victoryTarget: plan.target,
    victorySources: plan.sources,
    victoryReady: plan.ready,
  };
}

function pickFollow(query, thresholds) {
  const last = query.lastHighest;
  const empty = { followTarget: null, followSources: [], followReady: false };
  if (!last || !last.id || !last.ownerId) return empty;
  if (pickVictory(query, thresholds).victoryReady) return empty;
  const candidates = (query.neighbors || [])
    .filter((row) => row && row.attackable && row.ownerId === last.ownerId && row.id !== last.id)
    .sort((a, b) => (a.troops - b.troops) || String(a.id).localeCompare(String(b.id)));
  for (const row of candidates) {
    const plan = attackPlan(query, row, thresholds);
    if (!plan.ready) continue;
    return { followTarget: plan.target, followSources: plan.sources, followReady: true };
  }
  return empty;
}

function pickExpand(query, thresholds) {
  const t = { ...defaultBotThresholds(), ...(thresholds || {}) };
  const neighbors = (query.neighbors || []).filter((row) => row && row.attackable && row.neutral && row.level === 1);
  neighbors.sort((a, b) => (a.hops - b.hops) || (a.troops - b.troops) || String(a.id).localeCompare(String(b.id)));
  const target = neighbors[0] || null;
  const need = target ? Math.max(t.expandMinTroops, (Number(target.troops) || 0) + 1) : 0;
  const expandSources = target ? pickAttackSources(query, target, need, t.expandMinTroops, t.garrisonMin) : [];
  return {
    expandTarget: target,
    expandSources,
    expandReady: expandSources.length > 0 && Number(query.foodDays) >= t.expandFoodDaysAfter,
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
    next.lastHighest = alt ? { id: alt.id, x: alt.x, y: alt.y, ownerId: alt.ownerId || '', attackable: true, troops: alt.troops } : null;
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
  next.recruitReady = !next.surviveReady && qty >= 1 && !!next.mainCity && !next.recruiting;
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
      args: { cityId, unitType: 'infantry' },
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
