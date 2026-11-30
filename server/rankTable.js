/** 爵位、加减星、称号。进度以百分之一分为单位，不读数据库。 */

const TIERS = [
  { id: 0, name: '庶民', starCap: 3, cost: 2000, loss: 0, protect: true, titles: [] },
  { id: 1, name: '男爵', starCap: 4, cost: 5000, loss: 500, protect: true, titles: [
    { id: 'nan-tingzhang', name: '亭长', custom: false },
    { id: 'nan-shizhang', name: '什长', custom: false },
  ] },
  { id: 2, name: '子爵', starCap: 5, cost: 10000, loss: 1000, protect: true, titles: [
    { id: 'zi-zhenzhang', name: '镇长', custom: false },
    { id: 'zi-lizhang', name: '里长', custom: false },
  ] },
  { id: 3, name: '伯爵', starCap: 6, cost: 30000, loss: 1500, protect: true, titles: [
    { id: 'bo-xianling', name: '县令', custom: false },
    { id: 'bo-xiaowei', name: '校尉', custom: false },
  ] },
  { id: 4, name: '侯爵', starCap: 6, cost: 60000, loss: 2000, protect: false, titles: [
    { id: 'hou-zhizhou', name: '知州', custom: false },
    { id: 'hou-general', suffix: '将军', custom: true },
  ] },
  { id: 5, name: '公爵', starCap: 7, cost: 100000, loss: 2500, protect: false, titles: [
    { id: 'gong-zhifu', name: '知府', custom: false },
    { id: 'gong-general', suffix: '将军', custom: true },
  ] },
  { id: 6, name: '王爵', starCap: 50, cost: 150000, loss: 3000, protect: false, titles: [
    { id: 'wang', suffix: '王', custom: true },
  ] },
  { id: 7, name: '帝皇', starCap: null, cost: 900000, loss: 4000, protect: false, titles: [
    { id: 'huang', name: '天下共主', custom: false },
  ] },
];

const AUTO_TITLE_IDS = ['huang', 'gong-zhifu', 'hou-zhizhou', 'bo-xianling', 'zi-zhenzhang', 'nan-tingzhang'];
const HAN_TITLE = /^\p{Script=Han}{1,4}$/u;
let promotionRows = null;
let protectThrough = null;
let victoryRule = null;

function clampCostPoints(value, fallback) {
  const points = Number(value);
  const next = Number.isFinite(points) ? points : fallback;
  return Math.min(99999, Math.max(1, Math.round(next)));
}

function clampLossPoints(value, fallback) {
  const points = Number(value);
  const next = Number.isFinite(points) ? points : fallback;
  return Math.min(99999, Math.max(0, Math.round(next)));
}

function starCostsFor(row, starCap, fallback) {
  const incoming = Array.isArray(row.starCosts) ? row.starCosts : [];
  const single = clampCostPoints(row.costPoints, fallback);
  const count = starCap == null ? 1 : starCap;
  const costs = [];
  for (let index = 0; index < count; index += 1) {
    const given = Number(incoming[index]);
    costs.push(Number.isFinite(given) ? clampCostPoints(given, single) : single);
  }
  return costs;
}

export function defaultRankPromotion() {
  return TIERS.map((tier) => {
    const costPoints = tier.cost / 100;
    const count = tier.starCap == null ? 1 : tier.starCap;
    return {
      name: tier.name,
      starCap: tier.starCap,
      costPoints,
      starCosts: Array.from({ length: count }, () => costPoints),
      lossPoints: tier.loss / 100,
    };
  });
}

export function normalizeRankPromotion(raw) {
  const list = Array.isArray(raw) ? raw : [];
  return TIERS.map((tier, index) => {
    const row = list[index] && typeof list[index] === 'object' ? list[index] : {};
    const lossPoints = clampLossPoints(row.lossPoints, tier.loss / 100);
    if (tier.id === 7) {
      const starCosts = starCostsFor(row, null, tier.cost / 100);
      return { name: tier.name, starCap: null, costPoints: starCosts[0], starCosts, lossPoints };
    }
    const givenStars = Number(row.starCap);
    const starCap = Number.isFinite(givenStars)
      ? Math.min(99, Math.max(1, Math.round(givenStars)))
      : tier.starCap;
    const starCosts = starCostsFor(row, starCap, tier.cost / 100);
    return { name: tier.name, starCap, costPoints: starCosts[0], starCosts, lossPoints };
  });
}

function clampWeight(value, fallback) {
  const weight = Number(value);
  const next = Number.isFinite(weight) ? weight : fallback;
  return Math.min(100, Math.max(0.1, Math.round(next * 10) / 10));
}

function clampQueueCount(value) {
  const count = Math.round(Number(value));
  if (!Number.isFinite(count)) return 12;
  return Math.min(12, Math.max(1, count));
}

export function normalizeRankSettingSchemes(raw, playerCount = 12) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const hasSchemes = Array.isArray(source.schemes);
  const incoming = hasSchemes
    ? source.schemes
    : [{
      id: 'scheme-default',
      name: '方案1',
      playerCount,
      protectThrough: source.protectThrough,
      victory: source.victory,
      ladder: Array.isArray(source.tiers) ? source.tiers : raw,
    }];
  const schemes = [];
  const seen = new Set();
  for (const item of incoming) {
    if (!item || typeof item !== 'object') continue;
    let id = String(item.id || '').slice(0, 40);
    if (!/^scheme-[A-Za-z0-9-]+$/.test(id) || seen.has(id)) id = `scheme-${schemes.length + 1}`;
    seen.add(id);
    const rules = normalizeRankRules({
      tiers: item.ladder || item.tiers,
      protectThrough: item.protectThrough,
      victory: item.victory,
    });
    schemes.push({
      id,
      name: String(item.name || '').trim().slice(0, 24) || `方案${schemes.length + 1}`,
      playerCount: clampQueueCount(item.playerCount != null ? item.playerCount : playerCount),
      protectThrough: rules.protectThrough,
      victory: rules.victory,
      ladder: rules.tiers,
    });
    if (schemes.length >= 20) break;
  }
  const activeId = schemes.some((row) => row.id === source.activeId) ? source.activeId : (schemes[0] ? schemes[0].id : '');
  const active = schemes.find((row) => row.id === activeId);
  const live = active
    ? normalizeRankRules({ tiers: active.ladder, protectThrough: active.protectThrough, victory: active.victory })
    : normalizeRankRules([]);
  return {
    ...live,
    activeId,
    schemes,
    playerCount: active ? active.playerCount : clampQueueCount(playerCount),
  };
}

export function normalizeRankRules(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : { tiers: raw };
  const tiers = normalizeRankPromotion(Array.isArray(source.tiers) ? source.tiers : (Array.isArray(raw) ? raw : []));
  const givenProtect = Number(source.protectThrough);
  const protect = Number.isFinite(givenProtect) ? Math.min(7, Math.max(0, Math.round(givenProtect))) : 3;
  const victoryIn = source.victory && typeof source.victory === 'object' ? source.victory : {};
  return {
    tiers,
    protectThrough: protect,
    victory: {
      totalPoints: clampCostPoints(victoryIn.totalPoints, 100),
      leaderWeight: clampWeight(victoryIn.leaderWeight, 1.5),
      memberWeight: clampWeight(victoryIn.memberWeight, 1),
    },
  };
}

export function setRankPromotion(raw) {
  if (raw == null) {
    promotionRows = null;
    protectThrough = null;
    victoryRule = null;
    return;
  }
  const rules = normalizeRankRules(raw);
  promotionRows = rules.tiers;
  protectThrough = rules.protectThrough;
  victoryRule = rules.victory;
}

export function victoryPointRule() {
  return victoryRule || { totalPoints: 100, leaderWeight: 1.5, memberWeight: 1 };
}

function tierSpec(index) {
  const base = TIERS[index] || TIERS[0];
  const row = promotionRows && promotionRows[index];
  if (!row) return base;
  const costs = (row.starCosts || [row.costPoints]).map((points) => points * 100);
  const protect = protectThrough == null ? base.protect : index <= protectThrough;
  const loss = Math.round(Number(row.lossPoints) * 100);
  return {
    ...base,
    starCap: row.starCap,
    cost: costs[0],
    costs,
    protect,
    loss: Number.isFinite(loss) ? loss : base.loss,
  };
}

function starCost(spec, starIndex) {
  if (Array.isArray(spec.costs) && spec.costs.length) {
    if (spec.starCap == null) return spec.costs[0];
    const index = Math.max(0, Math.min(spec.costs.length - 1, Math.floor(Number(starIndex) || 0)));
    return spec.costs[index];
  }
  return spec.cost;
}

function findTitle(titleId) {
  for (const tier of TIERS) {
    const title = tier.titles.find((item) => item.id === titleId);
    if (title) return { ...title, tier: tier.id };
  }
  return null;
}

export function emptyRank() {
  return { tier: 0, stars: 0, progress: 0, unlocked: 0, titleId: '', titleText: '' };
}

export function formatRankPoints(hundredths) {
  const text = ((Number(hundredths) || 0) / 100).toFixed(2);
  return text.replace(/\.?0+$/, '');
}

export function tierLoss(tier) {
  return tierSpec(tier).loss;
}

function autoTitle(unlocked) {
  for (const titleId of AUTO_TITLE_IDS) {
    const found = findTitle(titleId);
    if (found && (unlocked & (1 << found.tier)) !== 0) return titleId;
  }
  return '';
}

export function applyRankDelta(input, deltaHundredths) {
  const rank = {
    tier: input && input.tier ? Number(input.tier) : 0,
    stars: input && input.stars ? Number(input.stars) : 0,
    progress: input && input.progress ? Number(input.progress) : 0,
    unlocked: input && input.unlocked ? Number(input.unlocked) : 0,
    titleId: input && input.titleId ? String(input.titleId) : '',
    titleText: input && input.titleText ? String(input.titleText) : '',
  };
  let protectedHit = false;
  const milestones = [];
  rank.progress += Math.round(Number(deltaHundredths) || 0);
  for (let guard = 0; guard < 10000; guard += 1) {
    const tier = tierSpec(rank.tier);
    const nextCost = starCost(tier, rank.stars);
    if (rank.progress >= nextCost) {
      rank.progress -= nextCost;
      rank.stars += 1;
      milestones.push({ kind: 'star', tier: rank.tier, star: rank.stars });
      if (tier.starCap != null && rank.stars >= tier.starCap) {
        rank.tier += 1;
        rank.stars = 0;
        rank.unlocked |= 1 << rank.tier;
        milestones.push({ kind: 'tier', tier: rank.tier });
      }
      continue;
    }
    if (rank.progress < 0) {
      if (rank.stars > 0) {
        const refund = starCost(tier, rank.stars - 1);
        rank.stars -= 1;
        rank.progress += refund;
        continue;
      }
      if (tier.protect || rank.tier === 0) {
        rank.progress = 0;
        protectedHit = true;
        break;
      }
      rank.tier -= 1;
      const previous = tierSpec(rank.tier);
      const refund = starCost(previous, previous.starCap - 1);
      rank.stars = previous.starCap - 1;
      rank.progress += refund;
      continue;
    }
    break;
  }
  if (!rank.titleId) rank.titleId = autoTitle(rank.unlocked);
  return { ...rank, protected: protectedHit, milestones };
}

export function displayTitle(titleId, titleText) {
  const found = findTitle(titleId);
  if (!found) return '';
  if (found.custom) {
    const text = String(titleText || '');
    return text ? `${text}${found.suffix}` : '';
  }
  return found.name;
}

export function rankResultLine(rank, deltaHundredths, protectedHit) {
  const tier = tierSpec(rank.tier);
  const title = displayTitle(rank.titleId, rank.titleText);
  const nextCost = starCost(tier, rank.stars);
  const standing = `${tier.name} ${rank.stars}星（${formatRankPoints(rank.progress)}/${formatRankPoints(nextCost)}）`;
  if (protectedHit) {
    const signed = signedPoints(deltaHundredths);
    return `${signed} → ${tier.name} 0星，段位保护`;
  }
  if (!deltaHundredths) return title ? `${standing} · ${title}` : standing;
  const signed = signedPoints(deltaHundredths);
  return title ? `${signed} → ${standing} · ${title}` : `${signed} → ${standing}`;
}

function signedPoints(deltaHundredths) {
  const text = formatRankPoints(Math.abs(deltaHundredths));
  return deltaHundredths > 0 ? `+${text}` : `-${text}`;
}

/** 中途退出且所在势力获胜的人不参与扣分；其余参与者仍按爵位扣分。 */
export function settlementParticipants(participants, winnerUid, exitFaction) {
  const winner = Number(winnerUid);
  return (participants || []).filter((person) => {
    const uid = Number(person && person.uid);
    if (!uid || !exitFaction || !exitFaction.has(uid)) return !!uid;
    return Number(exitFaction.get(uid)) !== winner;
  });
}

export function collectDeltas({ awards, participants, userExists }) {
  const winnerUids = new Set();
  const deltas = [];
  for (const award of awards || []) {
    const uid = Number(award && award.uid);
    if (!uid || !userExists(uid)) continue;
    winnerUids.add(uid);
    deltas.push({ uid, delta: Number(award.points) || 0, name: award.name || '' });
  }
  for (const person of participants || []) {
    const uid = Number(person && person.uid);
    if (!uid || winnerUids.has(uid) || !userExists(uid)) continue;
    deltas.push({ uid, delta: -Number(person.loss) || 0, name: person.name || '' });
  }
  return deltas;
}

export function planStandingUpdates(deltas, loadRank) {
  const rankRows = [];
  const changes = [];
  for (const item of deltas || []) {
    const uid = Number(item && item.uid);
    if (!uid) continue;
    const before = (typeof loadRank === 'function' && loadRank(uid)) || emptyRank();
    const after = applyRankDelta(before, item.delta);
    const stored = {
      tier: after.tier,
      stars: after.stars,
      progress: after.progress,
      unlocked: after.unlocked,
      titleId: after.titleId,
      titleText: after.titleText,
    };
    rankRows.push({ uid, ...stored });
    changes.push({
      uid,
      name: item.name || '',
      delta: item.delta,
      line: rankResultLine(stored, item.delta, after.protected),
      milestones: after.milestones,
      ...stored,
    });
  }
  return { rankRows, changes };
}

export function selectTitle(rank, titleId, titleText) {
  const found = findTitle(titleId);
  const current = rank || emptyRank();
  if (!found || (current.unlocked & (1 << found.tier)) === 0) {
    return { ok: false, error: '这个称号还没解锁' };
  }
  if (found.custom) {
    const text = String(titleText ?? '').trim();
    if (!HAN_TITLE.test(text)) return { ok: false, error: '称号要填 1 到 4 个汉字' };
    return { ok: true, titleId: found.id, titleText: text };
  }
  return { ok: true, titleId: found.id, titleText: current.titleText || '' };
}

export function titleChoices(rank) {
  const current = rank || emptyRank();
  const list = [];
  for (const tier of TIERS) {
    for (const title of tier.titles) {
      const unlocked = (current.unlocked & (1 << tier.id)) !== 0;
      const base = title.custom ? `${tier.name} · ○○${title.suffix}` : title.name;
      list.push({
        id: title.id,
        label: unlocked ? base : `${base} · ${tier.name}解锁`,
        custom: title.custom,
        unlocked,
        selected: current.titleId === title.id,
        tierName: tier.name,
      });
    }
  }
  return list;
}

export function publicRank(rank) {
  const current = rank || emptyRank();
  const tier = tierSpec(current.tier);
  const title = displayTitle(current.titleId, current.titleText);
  return {
    tier: tier.id,
    tierName: tier.name,
    stars: current.stars,
    progressText: formatRankPoints(current.progress),
    costText: formatRankPoints(starCost(tier, current.stars)),
    progress: current.progress,
    cost: starCost(tier, current.stars),
    starCap: tier.starCap,
    protect: !!tier.protect,
    progressLine: `${formatRankPoints(current.progress)}/${formatRankPoints(starCost(tier, current.stars))}`,
    title,
    titleId: current.titleId || '',
    titleText: current.titleText || '',
    line: title ? `${tier.name} · ${current.stars}星 · ${title}` : `${tier.name} · ${current.stars}星`,
    standing: `${tier.name} ${current.stars}星`,
    titles: titleChoices(current),
  };
}

const STAR_CAPS = [3, 4, 5, 6, 6, 7, 50];

const REWARD_STAR_MAX = [3, 4, 5, 6, 6, 7, 50, 99];
const REWARD_TYPES = new Set(['ticket', 'disk', 'premium', 'general', 'token', 'avatar', 'frame', 'skin']);
const NAMED_REWARD_TYPES = new Set(['general', 'token', 'avatar', 'frame', 'skin']);

export function normalizeRankRewardItems(list) {
  const items = [];
  const seen = new Set();
  for (const raw of Array.isArray(list) ? list : []) {
    if (!raw || typeof raw !== 'object') continue;
    const tier = Math.max(0, Math.min(7, Math.round(Number(raw.tier) || 0)));
    const stars = Math.max(0, Math.min(tierSpec(tier).starCap == null ? 99 : tierSpec(tier).starCap, Math.round(Number(raw.stars) || 0)));
    const rewardType = REWARD_TYPES.has(raw.rewardType) ? raw.rewardType : 'ticket';
    const amount = Math.max(0, Math.round(Number(raw.amount) || 0));
    if (amount <= 0) continue;
    const named = NAMED_REWARD_TYPES.has(rewardType);
    const targetId = named && /^[A-Za-z0-9-]{1,40}$/.test(String(raw.targetId || '')) ? String(raw.targetId) : '';
    const targetName = named ? String(raw.targetName || '').trim().slice(0, 24) : '';
    if ((rewardType === 'general' || rewardType === 'token') && !targetId) continue;
    if ((rewardType === 'avatar' || rewardType === 'frame' || rewardType === 'skin') && !targetName) continue;
    let id = String(raw.id || '').slice(0, 40);
    if (!/^reward-[A-Za-z0-9-]+$/.test(id) || seen.has(id)) {
      id = `reward-${tier}-${stars}-${rewardType}-${items.length + 1}`;
    }
    seen.add(id);
    items.push({ id, tier, stars, rewardType, amount, targetId, targetName });
  }
  return items.slice(0, 80);
}

export function normalizeRankRewardSchemes(saved) {
  const source = saved && typeof saved === 'object' ? saved : {};
  const incoming = Array.isArray(source.schemes)
    ? source.schemes
    : Array.isArray(source.items)
      ? [{ id: 'scheme-default', name: '默认方案', items: source.items }]
      : [];
  const schemes = [];
  const seen = new Set();
  for (const raw of incoming) {
    if (!raw || typeof raw !== 'object') continue;
    let id = String(raw.id || '').slice(0, 40);
    if (!/^scheme-[A-Za-z0-9-]+$/.test(id) || seen.has(id)) id = `scheme-${schemes.length + 1}`;
    seen.add(id);
    const name = String(raw.name || '').trim().slice(0, 24) || `方案${schemes.length + 1}`;
    schemes.push({ id, name, items: normalizeRankRewardItems(raw.items) });
  }
  const list = schemes.slice(0, 20);
  const activeId = list.some((row) => row.id === source.activeId) ? source.activeId : (list[0] ? list[0].id : '');
  return { activeId, schemes: list };
}

export function activeRankRewardItems(saved) {
  const source = saved && typeof saved === 'object' ? saved : {};
  if (Array.isArray(source.schemes)) {
    const pack = normalizeRankRewardSchemes(source);
    const active = pack.schemes.find((row) => row.id === pack.activeId);
    return active ? active.items : [];
  }
  if (Array.isArray(source.items)) return normalizeRankRewardItems(source.items);
  return [];
}

function itemReached(peaks, tier, stars) {
  if (stars <= 0) return tier <= (Number(peaks.tierPeak) || 0);
  return stars <= (peaks.starPeaks[tier] || 0);
}

export function emptyRewardConfig() {
  return {
    arrive: [0, 0, 0, 0, 0, 0, 0, 0],
    stars: STAR_CAPS.slice(0, 6).map((cap) => Array(cap).fill(0)),
    wangPerStar: 0,
    huangPerStar: 0,
  };
}

export function rewardPeaksFromRank(input) {
  const current = input || emptyRank();
  const tier = Math.max(0, Math.min(7, Number(current.tier) || 0));
  const starPeaks = [0, 0, 0, 0, 0, 0, 0, 0];
  for (let id = 0; id < tier; id += 1) starPeaks[id] = STAR_CAPS[id];
  starPeaks[tier] = Math.max(0, Number(current.stars) || 0);
  return { tierPeak: tier, starPeaks };
}

export function raiseRewardPeaks(peaks, milestones) {
  const current = peaks || rewardPeaksFromRank(emptyRank());
  const starPeaks = current.starPeaks.slice();
  let tierPeak = Number(current.tierPeak) || 0;
  for (const item of milestones || []) {
    if (item && item.kind === 'tier') tierPeak = Math.max(tierPeak, Number(item.tier) || 0);
    if (item && item.kind === 'star') {
      const tier = Number(item.tier) || 0;
      starPeaks[tier] = Math.max(starPeaks[tier] || 0, Number(item.star) || 0);
    }
  }
  return { tierPeak, starPeaks };
}

function ticketCount(config, conditionId) {
  const current = config || emptyRewardConfig();
  const tierMatch = /^tier:(\d+)$/.exec(String(conditionId || ''));
  if (tierMatch) return Math.max(0, Number(current.arrive[Number(tierMatch[1])]) || 0);
  const starMatch = /^star:(\d+):(\d+)$/.exec(String(conditionId || ''));
  if (!starMatch) return 0;
  const tier = Number(starMatch[1]);
  const star = Number(starMatch[2]);
  if (tier === 6) return Math.max(0, Number(current.wangPerStar) || 0);
  if (tier === 7) return Math.max(0, Number(current.huangPerStar) || 0);
  const row = current.stars[tier] || [];
  return Math.max(0, Number(row[star - 1]) || 0);
}

function reached(peaks, conditionId) {
  const tierMatch = /^tier:(\d+)$/.exec(String(conditionId || ''));
  if (tierMatch) return Number(tierMatch[1]) <= peaks.tierPeak;
  const starMatch = /^star:(\d+):(\d+)$/.exec(String(conditionId || ''));
  if (!starMatch) return false;
  return Number(starMatch[2]) <= (peaks.starPeaks[Number(starMatch[1])] || 0);
}

function rewardState(peaks, claimed, conditionId) {
  if (!reached(peaks, conditionId)) return 'locked';
  return (claimed || []).includes(conditionId) ? 'claimed' : 'ready';
}

export function rewardList(peaks, config, claimed) {
  if (Array.isArray(config && config.items)) {
    const current = peaks || rewardPeaksFromRank(emptyRank());
    return normalizeRankRewardItems(config.items).map((item) => {
      const name = TIERS[item.tier].name;
      const reachedNow = itemReached(current, item.tier, item.stars);
      const taken = (claimed || []).includes(item.id);
      return {
        id: item.id,
        tier: item.tier,
        stars: item.stars,
        rewardType: item.rewardType,
        amount: item.amount,
        targetId: item.targetId || '',
        targetName: item.targetName || '',
        tickets: item.rewardType === 'ticket' ? item.amount : 0,
        label: item.stars > 0 ? `${name}第${item.stars}星` : `升到${name}`,
        state: !reachedNow ? 'locked' : taken ? 'claimed' : 'ready',
      };
    });
  }
  const current = peaks || rewardPeaksFromRank(emptyRank());
  const rows = [];
  for (let tier = 0; tier < 8; tier += 1) {
    const tierId = `tier:${tier}`;
    rows.push({
      id: tierId,
      label: `升到${TIERS[tier].name}`,
      tickets: ticketCount(config, tierId),
      state: rewardState(current, claimed, tierId),
    });
    if (tier <= 5) {
      for (let star = 1; star <= STAR_CAPS[tier]; star += 1) {
        const id = `star:${tier}:${star}`;
        rows.push({
          id,
          label: `${TIERS[tier].name}第${star}星`,
          tickets: ticketCount(config, id),
          state: rewardState(current, claimed, id),
        });
      }
    } else {
      const cap = tier === 6 ? STAR_CAPS[6] : Infinity;
      const peak = current.starPeaks[tier] || 0;
      const last = Math.min(cap, peak + 1);
      for (let star = 1; star <= last; star += 1) {
        const id = `star:${tier}:${star}`;
        rows.push({
          id,
          label: `${TIERS[tier].name}第${star}星`,
          tickets: ticketCount(config, id),
          state: rewardState(current, claimed, id),
        });
      }
    }
  }
  return rows;
}

export function decideRewardClaim(peaks, claimed, config, conditionId) {
  const id = String(conditionId || '');
  const currentPeaks = peaks || rewardPeaksFromRank(emptyRank());
  if (Array.isArray(config && config.items)) {
    const item = normalizeRankRewardItems(config.items).find((row) => row.id === id);
    if (!item) return { ok: false, error: '这个条件没有奖励' };
    if (!itemReached(currentPeaks, item.tier, item.stars)) return { ok: false, error: '还没达到' };
    if ((claimed || []).includes(id)) return { ok: false, error: '已经领过' };
    const decision = {
      ok: true,
      tickets: item.rewardType === 'ticket' ? item.amount : 0,
      amount: item.amount,
      rewardType: item.rewardType,
    };
    if (item.targetId) decision.targetId = item.targetId;
    if (item.targetName) decision.targetName = item.targetName;
    return decision;
  }
  if (!reached(currentPeaks, id)) return { ok: false, error: '还没达到' };
  if ((claimed || []).includes(id)) return { ok: false, error: '已经领过' };
  const tickets = ticketCount(config, id);
  if (tickets <= 0) return { ok: false, error: '这个条件没有奖励' };
  return { ok: true, tickets };
}
