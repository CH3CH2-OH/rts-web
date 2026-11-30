/** 抽卡品质权重。NPC 按品质先抽，主公按三星、四星、五星的权重抽，五星另有保底。 */

import { generalById } from './generalsTable.js';

export const NPC_DRAW_QUALITIES = ['N', 'R', 'SR', 'SSR'];
export const GENERAL_RARITIES = ['white', 'green', 'blue', 'purple', 'orange'];

export const GENERAL_RARITY_LABEL = {
  white: '白',
  green: '绿',
  blue: '蓝',
  purple: '紫',
  orange: '橙',
};

export const DEFAULT_DRAW_COSTS = { single: 80, five: 390 };
export const DEFAULT_STAR_RATES = { star5: 8, star4: 30, star3: 62 };
export const DEFAULT_STAR_POOLS = {
  star5: ['liu-bei', 'xiang-yu', 'jiang-ziya'],
  star4: ['zhou-wang', 'shang-yang', 'tian-dan', 'jing-ke'],
  star3: ['deng-ai', 'shen-wansan'],
};

export const DEFAULT_RATE_NOTE = [
  '20抽必出橙色（5星）主公',
  '5抽必出紫色（4星）主公',
  '5星常规概率：8%；4星常规概率：30%，3星常规概率：62%',
].join('\n');

function generalsFromStarRates(starRates) {
  return {
    white: 0,
    green: 0,
    blue: starRates.star3,
    purple: starRates.star4,
    orange: starRates.star5,
  };
}

export function defaultDrawRates() {
  const starRates = { ...DEFAULT_STAR_RATES };
  return {
    npc: { N: 1, R: 1, SR: 1, SSR: 1 },
    starRates,
    generals: generalsFromStarRates(starRates),
    pityMax: 20,
    pityStar4: 5,
    rateNote: DEFAULT_RATE_NOTE,
    starPools: {
      star5: DEFAULT_STAR_POOLS.star5.slice(),
      star4: DEFAULT_STAR_POOLS.star4.slice(),
      star3: DEFAULT_STAR_POOLS.star3.slice(),
    },
    costs: { ...DEFAULT_DRAW_COSTS },
  };
}

function priceOf(raw, fallback) {
  if (raw == null || raw === '') return fallback;
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || n < 0 || n > 999999) return null;
  return n;
}

function readStarRates(raw) {
  const source = raw && raw.starRates;
  if (source == null) return { ok: true, starRates: { ...DEFAULT_STAR_RATES } };
  if (typeof source !== 'object') return { ok: false, error: '主公星级权重格式不对' };
  const star5 = weightOf(source.star5);
  const star4 = weightOf(source.star4);
  const star3 = weightOf(source.star3);
  if (star5 === null || star4 === null || star3 === null) {
    return { ok: false, error: '三星、四星、五星权重需为 0–10000 的整数' };
  }
  if (star5 + star4 + star3 === 0) {
    return { ok: false, error: '三星、四星、五星权重不能全是 0' };
  }
  return { ok: true, starRates: { star5, star4, star3 } };
}

function weightOf(raw) {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || n < 0 || n > 10000) return null;
  return n;
}

export function normalizeDrawRates(raw) {
  if (!raw || typeof raw !== 'object') return { ok: false, error: '抽卡概率格式不对' };
  const npc = {};
  for (const key of NPC_DRAW_QUALITIES) {
    const n = weightOf(raw.npc && raw.npc[key]);
    if (n === null) return { ok: false, error: `NPC ${key} 权重需为 0–10000 的整数` };
    npc[key] = n;
  }
  if (NPC_DRAW_QUALITIES.every((key) => npc[key] === 0)) {
    return { ok: false, error: 'NPC 品质权重不能全是 0' };
  }
  const stars = readStarRates(raw);
  if (!stars.ok) return stars;
  const generals = generalsFromStarRates(stars.starRates);
  const pityMax = Math.round(Number(raw.pityMax));
  if (!Number.isFinite(pityMax) || pityMax < 1 || pityMax > 100) {
    return { ok: false, error: '五星保底次数需为 1–100 的整数' };
  }
  const pityStar4 = raw.pityStar4 == null || raw.pityStar4 === ''
    ? 5
    : Math.round(Number(raw.pityStar4));
  if (!Number.isFinite(pityStar4) || pityStar4 < 1 || pityStar4 > 100) {
    return { ok: false, error: '四星保底次数需为 1–100 的整数' };
  }
  const rateNote = readRateNote(raw.rateNote);
  if (rateNote == null) return { ok: false, error: '查看概率说明最多 2000 字' };
  const pools = readStarPools(raw.starPools);
  if (!pools.ok) return pools;
  const single = priceOf(raw.costs && raw.costs.single, DEFAULT_DRAW_COSTS.single);
  const five = priceOf(raw.costs && raw.costs.five, DEFAULT_DRAW_COSTS.five);
  if (single === null) return { ok: false, error: '观星一次价格需为 0–999999 的整数' };
  if (five === null) return { ok: false, error: '观星五次价格需为 0–999999 的整数' };
  return {
    ok: true,
    rates: {
      npc,
      starRates: stars.starRates,
      starPools: pools.starPools,
      generals,
      pityMax,
      pityStar4,
      rateNote,
      costs: { single, five },
    },
  };
}

const POOL_REWARD_TYPES = new Set(['general', 'token', 'voucher', 'premium', 'skin', 'frame', 'disk']);

function prizeIdentity(prize) {
  return `${prize.type}\n${prize.targetId}\n${prize.targetName}`;
}

function readPrize(raw) {
  if (typeof raw === 'string') {
    const general = generalById(raw);
    if (!general) return { error: '卡池里有不存在的主公' };
    return { prize: { type: 'general', targetId: general.id, targetName: general.name, amount: 1 } };
  }
  if (!raw || typeof raw !== 'object') return { error: '卡池物品格式不对' };
  const type = POOL_REWARD_TYPES.has(raw.type) ? raw.type : '';
  if (!type) return { error: '卡池物品类型不对' };
  const amount = Math.round(Number(raw.amount) || 1);
  if (amount < 1 || amount > 999999) return { error: '卡池物品数量需为 1–999999 的整数' };
  if (type === 'general' || type === 'token') {
    const general = generalById(String(raw.targetId || ''));
    if (!general) return { error: '卡池里有不存在的主公' };
    return { prize: { type, targetId: general.id, targetName: general.name, amount } };
  }
  if (type === 'skin' || type === 'frame') {
    const targetName = String(raw.targetName || '').trim().slice(0, 24);
    if (!targetName) return { error: type === 'skin' ? '皮肤需要填写名称' : '头像框需要填写名称' };
    const targetId = String(raw.targetId || targetName).trim().slice(0, 40);
    return { prize: { type, targetId, targetName, amount } };
  }
  return { prize: { type, targetId: '', targetName: '', amount } };
}

function readStarPools(raw) {
  const source = raw == null ? DEFAULT_STAR_POOLS : raw;
  if (typeof source !== 'object') return { ok: false, error: '主公卡池格式不对' };
  const seen = new Map();
  const starPools = {};
  for (const key of ['star5', 'star4', 'star3']) {
    const list = source[key];
    if (!Array.isArray(list)) return { ok: false, error: '三星、四星、五星卡池都要是名单' };
    const prizes = [];
    const index = new Map();
    for (const item of list) {
      const parsed = readPrize(item);
      if (parsed.error) return { ok: false, error: parsed.error };
      const identity = prizeIdentity(parsed.prize);
      const owner = seen.get(identity);
      if (owner && owner !== key) return { ok: false, error: '同一件奖品只能放在一个档位' };
      seen.set(identity, key);
      if (index.has(identity)) {
        const next = prizes[index.get(identity)].amount + parsed.prize.amount;
        if (next > 999999) return { ok: false, error: '卡池物品数量需为 1–999999 的整数' };
        prizes[index.get(identity)].amount = next;
      } else {
        index.set(identity, prizes.length);
        prizes.push(parsed.prize);
      }
    }
    starPools[key] = prizes;
  }
  return { ok: true, starPools };
}

function readRateNote(raw) {
  if (raw == null || String(raw).trim() === '') return DEFAULT_RATE_NOTE;
  const text = String(raw).replace(/\r\n/g, '\n').trim();
  if (text.length > 2000) return null;
  return text;
}

/** entries: [{ id, weight }]。权重按总和摊开，返回抽中的 id。 */
export function pickWeightedId(entries, random = Math.random) {
  const list = (Array.isArray(entries) ? entries : []).filter((row) => row && Number(row.weight) > 0);
  const total = list.reduce((sum, row) => sum + Number(row.weight), 0);
  if (!list.length || total <= 0) return null;
  let roll = random() * total;
  for (const row of list) {
    roll -= Number(row.weight);
    if (roll < 0) return row.id;
  }
  return list[list.length - 1].id;
}
