/** 主公技能分类。对局结算按技能名分发，文案解析只负责「获得资源」这一类。 */

const OPENING = new Set(['积谷屯粮', '取之有道', '揭竿而起']);
const PASSIVE = new Set(['宽农安民', '纵兵劫掠', '据江设防']);
const SIMPLE = new Set(['黄天当立', '屯田', '聚宝盆', '且耕且守', '长钱下谷', '汉室宗亲']);
const ACTIVE = new Set([
  '知己知彼',
  '囤积居奇',
  '府兵征募',
  '巧匠营建',
  '万里奔袭',
  '北筑长城',
  '多计并施',
  '疑兵慑敌',
  '白衣渡江',
  '横征暴敛',
  '变法',
  '火牛破敌',
  '图穷匕见',
  '水淹七军',
  '据水断桥',
  '火烧赤壁',
  '愿者上钩',
  '破釜沉舟',
]);

/**
 * 横征暴敛分两拍。shown：刚释放，本轮结算仍用原税率。
 * live：下一轮已经开始，这一轮结算按技能税率征收。结算后清空。
 */
export function nextExtortStage(stage) {
  if (stage === 'shown') return 'live';
  return '';
}

export function extortCollects(stage) {
  return stage === 'live';
}

export function classifyLordSkill(name) {
  const text = String(name || '');
  if (OPENING.has(text)) return 'opening';
  if (PASSIVE.has(text)) return 'passive';
  if (SIMPLE.has(text)) return 'simple';
  if (ACTIVE.has(text)) return 'active';
  return 'unknown';
}

/** 表上把「图穷匕见」标成被动，效果是主动发动暗杀。 */
export function skillUseKind(name, type) {
  if (String(name || '') === '图穷匕见') return 'active';
  const text = String(type || '');
  if (text.includes('被动')) return 'passive';
  if (text.includes('切换')) return 'toggle';
  return 'active';
}

const GAIN_PATTERN = /(?:获得|和|、)(\d+)(点荣誉|兵|粮食|粮|金币|钱)/g;

/** 按出现顺序取出文案里的每一笔「获得」。点荣誉要写在兵前面，避免被拆开。 */
export function skillGains(effect) {
  const gains = [];
  const source = String(effect || '');
  for (const match of source.matchAll(GAIN_PATTERN)) {
    const amount = Math.round(Number(match[1]) || 0);
    if (amount <= 0) continue;
    gains.push({ amount, token: match[2] });
  }
  return gains;
}
