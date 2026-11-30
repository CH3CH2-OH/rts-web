/** 抽卡品质权重。NPC 按品质先抽，主公按白绿蓝紫橙抽，橙色另有保底。 */

export const NPC_DRAW_QUALITIES = ['N', 'R', 'SR', 'SSR'];
export const GENERAL_RARITIES = ['white', 'green', 'blue', 'purple', 'orange'];

export const GENERAL_RARITY_LABEL = {
  white: '白',
  green: '绿',
  blue: '蓝',
  purple: '紫',
  orange: '橙',
};

export function defaultDrawRates() {
  return {
    npc: { N: 1, R: 1, SR: 1, SSR: 1 },
    generals: { white: 45, green: 30, blue: 15, purple: 8, orange: 2 },
    pityMax: 20,
  };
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
  const generals = {};
  for (const key of GENERAL_RARITIES) {
    const n = weightOf(raw.generals && raw.generals[key]);
    if (n === null) return { ok: false, error: `主公${GENERAL_RARITY_LABEL[key]}权重需为 0–10000 的整数` };
    generals[key] = n;
  }
  if (GENERAL_RARITIES.every((key) => generals[key] === 0)) {
    return { ok: false, error: '主公品质权重不能全是 0' };
  }
  const pityMax = Math.round(Number(raw.pityMax));
  if (!Number.isFinite(pityMax) || pityMax < 1 || pityMax > 100) {
    return { ok: false, error: '主公保底抽数需为 1–100 的整数' };
  }
  return { ok: true, rates: { npc, generals, pityMax } };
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
