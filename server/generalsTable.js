/** 观星卡池。编号与主公立绘文件一致，抽卡界面直接用这些立绘。 */

import { lordPortraitUrl } from './lords.js';

export const PITY_MAX = 20;
export const DRAW_COST = { 1: 80, 5: 390 };

export const RARITY_LABEL = {
  white: '白',
  green: '绿',
  blue: '蓝',
  purple: '紫',
  orange: '橙',
};

const DEFAULT_WEIGHTS = {
  white: 45,
  green: 30,
  blue: 15,
  purple: 8,
  orange: 2,
};

const RARITY_ORDER = ['white', 'green', 'blue', 'purple', 'orange'];

export const GENERALS = [
  { id: 'zao-zhi', name: '枣祗', rarity: 'white' },
  { id: 'zi-gong', name: '子贡', rarity: 'white' },
  { id: 'chen-sheng', name: '陈胜', rarity: 'white' },
  { id: 'sun-wu', name: '孙武', rarity: 'green' },
  { id: 'zhang-jiao', name: '张角', rarity: 'green' },
  { id: 'deng-ai', name: '邓艾', rarity: 'blue' },
  { id: 'shen-wansan', name: '沈万三', rarity: 'blue' },
  { id: 'zhou-wang', name: '纣王', rarity: 'purple' },
  { id: 'shang-yang', name: '商鞅', rarity: 'purple' },
  { id: 'tian-dan', name: '田单', rarity: 'purple' },
  { id: 'jing-ke', name: '荆轲', rarity: 'purple' },
  { id: 'liu-bei', name: '刘备', rarity: 'orange' },
  { id: 'xiang-yu', name: '项羽', rarity: 'orange' },
  { id: 'jiang-ziya', name: '姜子牙', rarity: 'orange' },
];

const BY_ID = new Map(GENERALS.map((general) => [general.id, general]));

export function generalById(id) {
  return BY_ID.get(id) || null;
}

export function publicGeneral(general, extra = {}) {
  return {
    id: general.id,
    name: general.name,
    rarity: general.rarity,
    rarityLabel: RARITY_LABEL[general.rarity] || general.rarity,
    portraitUrl: lordPortraitUrl(general.id),
    ...extra,
  };
}

function rarityOf(random, weights) {
  const total = RARITY_ORDER.reduce((sum, rarity) => sum + (Number(weights[rarity]) || 0), 0) || 1;
  const roll = random() * total;
  let cursor = 0;
  for (const rarity of RARITY_ORDER) {
    cursor += Number(weights[rarity]) || 0;
    if (roll < cursor) return rarity;
  }
  return 'white';
}

function pickOf(rarity, random) {
  const pool = GENERALS.filter((general) => general.rarity === rarity);
  return pool[Math.floor(random() * pool.length)];
}

/** pity 是距离上次橙之后已经抽过的次数。满 pityMax 的这一抽必出橙，出橙后归零。 */
export function rollDraws(count, pity, random = Math.random, weights = DEFAULT_WEIGHTS, pityMax = PITY_MAX) {
  const results = [];
  let cursor = Math.max(0, Number(pity) || 0);
  const times = Math.max(0, Number(count) || 0);
  const cap = Math.max(1, Math.round(Number(pityMax) || PITY_MAX));
  const table = { ...DEFAULT_WEIGHTS, ...(weights || {}) };
  for (let i = 0; i < times; i += 1) {
    const rarity = cursor + 1 >= cap ? 'orange' : rarityOf(random, table);
    results.push(pickOf(rarity, random));
    cursor = rarity === 'orange' ? 0 : cursor + 1;
  }
  return { results, pity: cursor };
}
