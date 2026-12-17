/** 主公名单。默认 31 名来自武将表 V1.3 全量，后台每一项都可以改。立绘、界面背景和人物图在 client/assets/lords。技能正文在技能库，主公只保存技能编号。 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { imageFileUrl } from './assetFile.js';
import { behaviorIdOf, behaviorUseKind, describeSkill, migrateLegacySkill, normalizeSkillParams, skillParams } from './lord-skill-behaviors.js';

const LORD_ASSET_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../client/assets/lords');

function lordAssetUrl(id, folder, fallbackExt) {
  const dir = folder ? path.join(LORD_ASSET_ROOT, folder) : LORD_ASSET_ROOT;
  const urlDir = folder ? `/assets/lords/${folder}` : '/assets/lords';
  return imageFileUrl(dir, urlDir, id, fallbackExt);
}

/** 冷却上限：旧规则最多 365 天，且一天最长 600 秒 */
export const LORD_COOLDOWN_MS_MAX = 365 * 600 * 1000;

/** 主公界面右侧立绘的边缘渐隐。按主公单独保存，单位是像素。0 表示不渐隐。 */
export const LORD_FADE_PX_DEFAULT = 40;
export const LORD_FADE_PX_MAX = 400;

export const LORD_PORTRAITS = [
  ['zao-zhi', '枣祗'],
  ['zi-gong', '子贡'],
  ['chen-sheng', '陈胜'],
  ['sun-wu', '孙武'],
  ['zhang-jiao', '张角'],
  ['deng-ai', '邓艾'],
  ['shen-wansan', '沈万三'],
  ['yi-yin', '伊尹'],
  ['lv-buwei', '吕不韦'],
  ['yuwen-tai', '宇文泰'],
  ['lu-ban', '鲁班'],
  ['ma-yuan', '马援'],
  ['bai-gui', '白圭'],
  ['chen-tang', '陈汤'],
  ['meng-tian', '蒙恬'],
  ['chen-ping', '陈平'],
  ['fu-jian', '苻坚'],
  ['dong-zhuo', '董卓'],
  ['lv-meng', '吕蒙'],
  ['zhou-wang', '纣王'],
  ['shang-yang', '商鞅'],
  ['tian-dan', '田单'],
  ['jing-ke', '荆轲'],
  ['liu-bei', '刘备'],
  ['guan-yu', '关羽'],
  ['zhang-fei', '张飞'],
  ['sun-quan', '孙权'],
  ['zhou-yu', '周瑜'],
  ['jiang-ziya', '姜子牙'],
  ['xiang-yu', '项羽'],
];

const PORTRAIT_IDS = new Set(LORD_PORTRAITS.map(([id]) => id));

const DEFAULT_LORDS = [
  lord(1, '枣祗', '男', 12, 9, 9, 3, 'zao-zhi', skill('积谷屯粮', '开局时获得200粮', null, null, null, '无', '被动')),
  lord(2, '子贡', '男', 9, 12, 9, 3, 'zi-gong', skill('取之有道', '开局时获得200钱', null, null, null, '无', '被动')),
  lord(3, '陈胜', '男', 9, 9, 12, 3, 'chen-sheng', skill('揭竿而起', '开局时获得2兵', null, null, null, '无', '被动')),
  lord(4, '孙武', '男', 10, 10, 10, 3, 'sun-wu', skill('知己知彼', '只有在有谋略府时才能使用：免费使用并立刻结算一次“情报”', '免费', '需拥有谋略府', 60000, '6天', '主动')),
  lord(5, '张角', '男', 8, 8, 12, 3, 'zhang-jiao', skill('黄天当立', '获得1兵', null, null, 50000, '5天', '主动')),
  lord(6, '邓艾', '男', 12, 8, 8, 3, 'deng-ai', skill('屯田', '获得100粮', null, null, 50000, '5天', '主动')),
  lord(7, '沈万三', '男', 8, 12, 8, 3, 'shen-wansan', skill('聚宝盆', '获得100钱', null, null, 50000, '5天', '主动')),
  lord(8, '伊尹', '男', 13, 11, 7, 4, 'yi-yin', skill('宽农安民', '你以及你的内阁的粮总产量+10%', null, null, null, '无', '被动'), '原表该英雄下方另有一行「你以及你的内阁的钱总产量+10%」（英雄名称与三维为空），按要求未收录，疑为第二技能且缺技能名'),
  lord(9, '吕不韦', '男', 12, 12, 2, 4, 'lv-buwei', skill('囤积居奇', '你可以立刻赠与1000钱给一名玩家，视为“投资”', { resource: '钱', amount: 1000 }, null, 80000, '8天', '主动'), '钱为转给目标玩家的“投资”，非销毁'),
  lord(10, '宇文泰', '男', 12, 8, 10, 4, 'yuwen-tai', skill('府兵征募', '60s内，你以及你的内阁的招兵速度提高20%', null, null, 50000, '5天', '主动')),
  lord(11, '鲁班', '男', 5, 9, 15, 4, 'lu-ban', skill('巧匠营建', '60s内，你以及你的内阁的建造速度提高20%', null, null, 50000, '5天', '主动')),
  lord(12, '马援', '男', 11, 8, 14, 4, 'ma-yuan', skill('且耕且守', '花费3兵，获得300钱和300粮', { resource: '兵', amount: 3 }, '需支付3兵', 40000, '4天', '主动')),
  lord(13, '白圭', '男', 11, 13, 7, 4, 'bai-gui', skill('长钱下谷', '花费300钱，获得600粮', { resource: '钱', amount: 300 }, '需支付300钱', 40000, '4天', '主动'), '原表该英雄下方另有一行「花费300粮，获得600钱」（英雄名称与三维为空），按要求未收录，疑为第二技能且缺技能名'),
  lord(14, '陈汤', '男', 8, 7, 14, 4, 'chen-tang', skill('万里奔袭', '60s内，你的军队移动速度翻倍', null, null, 40000, '4天', '主动')),
  lord(15, '蒙恬', '男', 9, 7, 16, 4, 'meng-tian', skill('北筑长城', '花费200钱，恢复城墙5点耐久', { resource: '钱', amount: 200 }, '需支付200钱', 40000, '4天', '主动')),
  lord(16, '陈平', '男', 12, 8, 12, 4, 'chen-ping', skill('多计并施', '只有在有谋略府且当前未执行任何谋略时才能使用：指定一个目标，花费500钱，随机对其使用两个谋略', { resource: '钱', amount: 500 }, '只有在有谋略府且当前未执行任何谋略时才能使用；需花费500钱；指定一个目标', 60000, '6天', '主动')),
  lord(17, '苻坚', '男', 12, 8, 10, 4, 'fu-jian', skill('疑兵慑敌', '在主城获得10个“疑兵”，多次使用可以累积。疑兵不会消耗任何资源，可以参与攻打任务，疑兵在接战后消失', null, null, 70000, '7天', '主动')),
  lord(18, '董卓', '男', 4, 8, 15, 4, 'dong-zhuo', skill('纵兵劫掠', '你劫掠所需要的荣誉-1；你劫掠的比率翻倍', null, null, null, '无', '被动')),
  lord(19, '吕蒙', '男', 8, 8, 15, 4, 'lv-meng', skill('白衣渡江', '指定你派出的一支军队隐身，守军不能指定。领主和内阁的隐身部队只对领主和全体内阁可见，附庸看不见。附庸的隐身部队只对领主可见。叛乱后，已经不是领主或内阁的玩家看不见这些部队。开始交战后解除，留下来的部队也不再隐身', null, null, 50000, '5天', '主动')),
  lord(20, '纣王', '男', 7, 10, 9, 4, 'zhou-wang', skill('横征暴敛', '下一轮结算时，你的附庸的钱税和粮税提升到150%', null, null, 60000, '6天', '主动'), '释放后本轮结算仍按原税率，下一轮开始才提高到技能税率，并在该轮结算时征收'),
  lord(21, '商鞅', '男', 13, 13, 6, 4, 'shang-yang', skill('变法', '只影响主城。降低20%钱收入以提升30%粮收入，或降低20%粮收入以提升30%钱收入。选定后一直生效。再次使用时不能选择当前方案，只能改选另一种，或取消当前方案', null, null, 50000, '5天', '主动'), '效果为双向切换型'),
  lord(22, '田单', '男', 8, 7, 15, 4, 'tian-dan', skill('火牛破敌', '下一次使用放火时，会额外烧毁目标城池的一座建筑', null, null, 40000, '4天', '主动'), '原表发动条件列为空，效果限定“下一次使用火攻时”触发；额外烧毁的是目标城池里的一座建筑'),
  lord(23, '荆轲', '男', 4, 5, 15, 4, 'jing-ke', skill('图穷匕见', '只有在有谋略府时才能使用：花费3000钱（CD7天），主城和副城已建成的幕府获得计谋「图穷匕见」。在某座城的幕府对有人占领的城池使用：成功则视为攻破目标；失败则放出计谋的这座城视为被目标攻破。主城弹出是否成为附庸的城破提示，副城由对方占有并弹出破城提示。计谋使用后从所有幕府移除，直到再次使用本技能', { resource: '钱', amount: 3000 }, '只有在有谋略府时才能使用；需花费3000钱', 70000, '7天', '被动'), '原表技能类型标注为“被动”，但效果为花费3000钱主动获得一次暗杀计谋，类型建议核对；该谋略自带7天CD'),
  lord(24, '刘备', '男', 15, 10, 12, 5, 'liu-bei', skill('汉室宗亲', '花费100钱，获得2点荣誉', { resource: '钱', amount: 100 }, '需花费100钱', 50000, '5天', '主动')),
  lord(25, '关羽', '男', 8, 7, 20, 5, 'guan-yu', skill('水淹七军', '只有在你势力（包括附庸和内阁）城池范围内的非本势力军队损失1兵', null, null, 50000, '5天', '主动')),
  lord(26, '张飞', '男', 6, 5, 19, 5, 'zhang-fei', skill('据水断桥', '指定一座自己势力下的城市（若你只是附庸，你只能指定自己的城市，若你是势力领袖或内阁，则可以指定该势力下的所有城市），在60s内，所有非本势力在该城市领土上的移动速度降低100%', null, '指定一座自己势力下的城市（若你只是附庸，你只能指定自己的城市；若你是势力领袖或内阁，则可以指定该势力下的所有城市）', 50000, '5天', '主动')),
  lord(27, '曹操', '男', 16, 11, 12, 5, '', skill('', '', null, null, null, '', '主动'), '原表该行技能名、发动条件、效果描述、冷却时间均为空，仅“技能类型”标注为主动；技能内容待补'),
  lord(28, '孙权', '男', 15, 12, 8, 5, 'sun-quan', skill('据江设防', '初始拥有3（+当前城墙等级）点城墙耐久，这部分的耐久会被先消耗，且每2天自然恢复1点', null, null, null, '无', '被动')),
  lord(29, '周瑜', '男', 10, 9, 17, 5, 'zhou-yu', skill('火烧赤壁', '强化下一次火攻，若其成功，会视为对其周围的所有非己方势力（即不为自己的附庸或内阁）成功造成一次火攻，无视阻断', null, null, 50000, '5天', '主动'), '原表发动条件列为空，效果限定“下一次火攻成功时”触发'),
  lord(30, '姜子牙', '男', 13, 9, 15, 5, 'jiang-ziya', skill('愿者上钩', '花费2兵，不区分兵种，优先从主城人数最多的兵种消耗。在指定格子设下一支伏兵，每个格子同时只能有一支。敌人走到普通格子固定失去4兵，不与步兵、弓兵、骑兵克制。设在己方城池任意格子时，非己方攻打该城会先触发伏兵，再按交战规则计算。已经开打后再到的攻城部队也会触发。设在非己方城池核心时，只有从该城派出的部队会触发，守军不受影响', { resource: '兵', amount: 2 }, '需支付2兵，不区分兵种，优先扣人数最多的兵种；指定一个格子', 40000, '4天', '主动')),
  lord(31, '项羽', '男', 8, 5, 18, 5, 'xiang-yu', skill('破釜沉舟', '下一次结算时，主城以及直辖城获得粮食-1000/天，粮可以扣成负数；60s内，你的无增援的兵士每次造成的伤害翻倍，不能被增援。生效期内你的部队不能作为援军或进入混战；已在战斗中时盟友不能加入，第三方只能攻打你的部队', null, null, 80000, '8天', '主动')),
];

export function lordPortraitChoices() {
  return LORD_PORTRAITS.map(([id, name]) => ({
    id,
    name,
    url: lordPortraitUrl(id),
    avatarUrl: lordAvatarUrl(id),
    skillIconUrl: lordSkillIconUrl(id),
    backgroundUrl: lordBackgroundUrl(id),
    figureUrl: lordFigureUrl(id),
  }));
}

export function lordPortraitUrl(slug) {
  const id = String(slug || '');
  return PORTRAIT_IDS.has(id) ? lordAssetUrl(id, '', 'jpg') : '';
}

export function lordAvatarUrl(slug) {
  const id = String(slug || '');
  return PORTRAIT_IDS.has(id) ? lordAssetUrl(id, 'avatars', 'jpg') : '';
}

/** 技能自己上传的图标。编号形如 s1000001，文件在 client/assets/lords/skills。 */
export function isUploadedSkillIcon(icon) {
  const match = /^s(\d{7})$/.exec(String(icon || ''));
  return !!(match && skillIdParts(Number(match[1])));
}

export function lordSkillIconUrl(slug) {
  const id = String(slug || '');
  if (!PORTRAIT_IDS.has(id) && !isUploadedSkillIcon(id)) return '';
  return lordAssetUrl(id, 'skills', 'jpg');
}

export function lordBackgroundUrl(slug) {
  const id = String(slug || '');
  return PORTRAIT_IDS.has(id) ? lordAssetUrl(id, 'backgrounds', 'jpg') : '';
}

export function lordFigureUrl(slug) {
  const id = String(slug || '');
  return PORTRAIT_IDS.has(id) ? lordAssetUrl(id, 'figures', 'png') : '';
}

function lord(id, name, gender, politics, commerce, military, star, portrait, skillRow, note = '') {
  return { id, name, gender, politics, commerce, military, star, portrait, note, skill: skillRow };
}

/**
 * 主公技能冷却的真实毫秒。已保存的毫秒优先。
 * 旧数据只有游戏天数时，按这一天多少秒换算；只有秒数时按秒换算。天数和秒数同时存在时以天数换算，秒数不再另计。
 * 0 = 不冷却。
 */
export function lordCooldownMsOf(cooldown, daySeconds = 10) {
  const row = cooldown && typeof cooldown === 'object' ? cooldown : null;
  if (!row) return 0;
  const clamp = (value) => {
    const n = Math.round(Number(value) || 0);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.min(LORD_COOLDOWN_MS_MAX, n);
  };
  if (row.ms !== undefined && row.ms !== null && row.ms !== '') return clamp(row.ms);
  const dayLen = Math.max(1, Number(daySeconds) || 10);
  const daysSet = row.days !== undefined && row.days !== null && row.days !== '';
  const secondsSet = row.seconds !== undefined && row.seconds !== null && row.seconds !== '';
  if (daysSet) return clamp(Math.round(Number(row.days) * dayLen * 1000));
  if (secondsSet) return clamp(Math.round(Number(row.seconds) * 1000));
  return 0;
}

function skill(name, effect, cost, condition, cooldownMs, cooldownText, type) {
  const ms = Math.round(Number(cooldownMs) || 0);
  return {
    name,
    effect,
    cost: cost && typeof cost === 'object' ? { resource: cost.resource, amount: cost.amount } : null,
    costText: typeof cost === 'string' ? cost : '',
    condition,
    cooldown: ms > 0 ? { ms: Math.min(LORD_COOLDOWN_MS_MAX, ms) } : null,
    cooldown_text: cooldownText,
    type,
  };
}

const SKILL_ID_SEQ_MAX = 99999;

export function skillIdParts(id) {
  const n = Math.round(Number(id));
  if (!Number.isInteger(n)) return null;
  if (n >= 1000001 && n <= 1099999) return { series: 'active', seq: n - 1000000, id: n };
  if (n >= 1100001 && n <= 1199999) return { series: 'passive', seq: n - 1100000, id: n };
  return null;
}

export function isFixedSkillId(id) {
  return skillIdParts(id) !== null;
}

export function readSkillIdSeq(raw) {
  const row = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const seq = (value) => {
    const n = Math.round(Number(value));
    if (!Number.isInteger(n) || n < 0) return 0;
    return Math.min(SKILL_ID_SEQ_MAX, n);
  };
  return { active: seq(row.active), passive: seq(row.passive) };
}

export function mergeSkillIdSeq(left, right) {
  const a = readSkillIdSeq(left);
  const b = readSkillIdSeq(right);
  return { active: Math.max(a.active, b.active), passive: Math.max(a.passive, b.passive) };
}

function noteSkillId(seq, id) {
  const parts = skillIdParts(id);
  if (!parts) return;
  if (parts.seq > seq[parts.series]) seq[parts.series] = parts.seq;
}

function takeSkillId(seq, type) {
  const series = type === '被动' ? 'passive' : 'active';
  const next = (Number(seq[series]) || 0) + 1;
  if (next > SKILL_ID_SEQ_MAX) return null;
  seq[series] = next;
  return (series === 'passive' ? 1100000 : 1000000) + next;
}

export function skillIdSeqFromSkills(skills) {
  const seq = { active: 0, passive: 0 };
  for (const row of Array.isArray(skills) ? skills : []) noteSkillId(seq, row && row.id);
  return seq;
}

export function acceptIncomingSkillIds(list, previousIds, seq) {
  const floor = readSkillIdSeq(seq);
  const prev = previousIds instanceof Set ? previousIds : new Set(previousIds || []);
  for (const row of Array.isArray(list) ? list : []) {
    const parts = skillIdParts(row && row.id);
    if (!parts) return { ok: false, error: `技能编号 ${row && row.id} 格式不对` };
    if (prev.has(parts.id)) continue;
    if (parts.seq <= floor[parts.series]) return { ok: false, error: `技能编号 ${parts.id} 已用过` };
  }
  const next = { ...floor };
  for (const row of list) noteSkillId(next, row.id);
  return { ok: true, seq: next };
}

export function migrateSkillIdFormat(skills) {
  const source = (Array.isArray(skills) ? skills : []).map((row) => ({ ...(row || {}) }));
  const seq = { active: 0, passive: 0 };
  for (const row of source) {
    if (isFixedSkillId(row.id)) noteSkillId(seq, row.id);
  }
  let changed = false;
  const idMap = new Map();
  for (const row of source) {
    if (isFixedSkillId(row.id)) continue;
    const oldId = Math.round(Number(row.id) || 0);
    let id;
    if (row.name === '积谷屯粮' && seq.active < 1) {
      id = 1000001;
      noteSkillId(seq, id);
    } else {
      id = takeSkillId(seq, skillTypeOf(row.behavior));
    }
    if (oldId > 0) idMap.set(oldId, id);
    row.id = id;
    changed = true;
  }
  return { skills: source, seq, changed, idMap };
}

export function remapLordSkillIds(lords, idMap) {
  const map = idMap instanceof Map ? idMap : new Map();
  let changed = false;
  const next = (Array.isArray(lords) ? lords : []).map((row) => {
    if (!row || typeof row !== 'object' || !Array.isArray(row.skillIds)) return row;
    const skillIds = row.skillIds.map((id) => {
      const n = Math.round(Number(id));
      if (map.has(n)) {
        changed = true;
        return map.get(n);
      }
      return n;
    });
    return { ...row, skillIds };
  });
  return { lords: next, changed };
}

export function skillDisplayText(skill) {
  return String(skill && skill.description || '').trim();
}

/** 释放时实际扣掉的资源。没有可扣的资源时写成「消耗：无」，和有消耗的技能同一行。 */
export function skillCastCostLine(skill) {
  const cost = skill && skill.cost;
  const resource = cost && typeof cost === 'object' ? String(cost.resource || '').trim() : '';
  const amount = cost && typeof cost === 'object' ? Math.round(Number(cost.amount)) : 0;
  if (!resource || !Number.isFinite(amount) || amount <= 0) return '消耗：无';
  return `消耗 ${resource} ${amount}`;
}

export function skillDescriptionFromBehavior(skill) {
  const text = describeSkill(skill);
  const parts = [];
  if (text.effect) parts.push(text.effect);
  if (text.condition) parts.push(`触发条件 ${text.condition}`);
  return parts.join('\n');
}

export function fillSkillDescriptions(skills) {
  let changed = false;
  const list = (Array.isArray(skills) ? skills : []).map((row) => {
    if (!row || typeof row !== 'object') return row;
    if (String(row.description || '').trim()) return row;
    const description = skillDescriptionFromBehavior(row);
    if (!description) return row;
    changed = true;
    return { ...row, description };
  });
  return { skills: list, changed };
}

export function defaultLordSkillCatalog() {
  const seq = { active: 0, passive: 0 };
  return DEFAULT_LORDS.map((row) => {
    const skillRow = structuredClone(row.skill);
    const behavior = behaviorIdOf(skillRow.name);
    const params = skillParams({ behavior, params: {} });
    const type = skillTypeOf(behavior);
    let id;
    if (skillRow.name === '积谷屯粮' && seq.active < 1) {
      id = 1000001;
      noteSkillId(seq, id);
    } else {
      id = takeSkillId(seq, type);
    }
    return {
      id,
      name: skillRow.name,
      behavior,
      params,
      cost: skillRow.cost,
      costText: skillRow.costText,
      cooldown: skillRow.cooldown,
      description: skillDescriptionFromBehavior(skillRow.name ? { behavior, params } : { behavior: '', params: {} }),
      type,
      icon: PORTRAIT_IDS.has(row.portrait) ? row.portrait : '',
    };
  });
}

export function defaultLordCatalog() {
  const skills = defaultLordSkillCatalog();
  return DEFAULT_LORDS.map((row, index) => {
    const copy = structuredClone(row);
    delete copy.skill;
    copy.skillIds = [skills[index].id];
    return copy;
  });
}

function chars(value) {
  return [...String(value ?? '')].length;
}

function text(value, max) {
  const out = String(value ?? '').trim();
  if (chars(out) > max) return null;
  return out;
}

function lordFadePx(raw) {
  if (raw === undefined || raw === null || raw === '') return LORD_FADE_PX_DEFAULT;
  return intIn(raw, 0, LORD_FADE_PX_MAX);
}

function intIn(raw, min, max) {
  if (typeof raw === 'string' && raw.trim() === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  const rounded = Math.round(n);
  if (rounded < min || rounded > max) return null;
  return rounded;
}

function optionalInt(raw, min, max) {
  if (raw === null || raw === undefined || raw === '') return null;
  return intIn(raw, min, max);
}

function skillTypeOf(behavior) {
  const kind = behaviorUseKind(behavior);
  return kind === 'passive' || kind === 'opening' ? '被动' : '主动';
}

function normalizeSkillBody(skillRow, where) {
  const row = skillRow && typeof skillRow === 'object' ? skillRow : {};
  const skillName = text(row.name, 16);
  if (skillName === null) return { ok: false, error: `${where}的技能名最多 16 个字` };
  const description = text(row.description, 400);
  if (description === null) return { ok: false, error: `${where}的技能描述最多 400 个字` };
  const costText = text(row.costText, 16);
  if (costText === null) return { ok: false, error: `${where}的消耗文案最多 16 个字` };
  const rawBehavior = String(row.behavior || '');
  const behavior = behaviorIdOf(rawBehavior);
  if (rawBehavior && !behavior) return { ok: false, error: `${where}的行为「${rawBehavior}」不存在` };
  const type = skillTypeOf(behavior);
  const parsedParams = normalizeSkillParams(behavior, row.params, where);
  if (!parsedParams.ok) return parsedParams;

  let cost = null;
  if (row.cost != null) {
    if (typeof row.cost !== 'object') return { ok: false, error: `${where}的技能消耗格式不对` };
    const resource = text(row.cost.resource, 8);
    const amountEmpty = row.cost.amount === null || row.cost.amount === undefined || row.cost.amount === '';
    if (!resource && !amountEmpty) return { ok: false, error: `${where}填了消耗数量就要填消耗资源` };
    if (resource) {
      const amount = intIn(row.cost.amount, 0, 1000000);
      if (amount === null) return { ok: false, error: `${where}的消耗数量需为 0–1000000 的整数` };
      cost = { resource, amount };
    }
  }

  let cooldown = null;
  if (row.cooldown != null) {
    if (typeof row.cooldown !== 'object') return { ok: false, error: `${where}的冷却格式不对` };
    const msEmpty = row.cooldown.ms === null || row.cooldown.ms === undefined || row.cooldown.ms === '';
    const daysEmpty = row.cooldown.days === null || row.cooldown.days === undefined || row.cooldown.days === '';
    const secondsEmpty = row.cooldown.seconds === null || row.cooldown.seconds === undefined || row.cooldown.seconds === '';
    if (!msEmpty) {
      const ms = optionalInt(row.cooldown.ms, 0, LORD_COOLDOWN_MS_MAX);
      if (ms === null) return { ok: false, error: `${where}的冷却时间需为 0–${LORD_COOLDOWN_MS_MAX} 的整数毫秒` };
      if (ms > 0) cooldown = { ms };
    } else if (!daysEmpty || !secondsEmpty) {
      const days = daysEmpty ? null : optionalInt(row.cooldown.days, 0, 999);
      const seconds = secondsEmpty ? null : optionalInt(row.cooldown.seconds, 0, 999999);
      if (!daysEmpty && days === null) return { ok: false, error: `${where}的冷却天数需为 0–999 的整数` };
      if (!secondsEmpty && seconds === null) return { ok: false, error: `${where}的冷却秒数需为 0–999999 的整数` };
      const ms = lordCooldownMsOf({ days, seconds }, 10);
      if (ms > 0) cooldown = { ms };
    }
  }

  return {
    ok: true,
    skill: {
      name: skillName,
      behavior,
      params: parsedParams.params,
      cost,
      costText,
      cooldown,
      description,
      type,
    },
  };
}

export function normalizeLordSkillCatalog(raw) {
  if (!Array.isArray(raw)) return { ok: false, error: '技能库格式不对' };
  if (raw.length > 200) return { ok: false, error: '技能最多 200 条' };
  const seen = new Set();
  const list = [];
  for (let i = 0; i < raw.length; i += 1) {
    const row = raw[i] || {};
    const where = `第 ${i + 1} 条技能`;
    const parts = skillIdParts(row.id);
    if (!parts) return { ok: false, error: `${where}的编号需为 1000001–1099999 或 1100001–1199999 的整数` };
    const id = parts.id;
    if (seen.has(id)) return { ok: false, error: `技能编号 ${id} 重复` };
    seen.add(id);
    const body = normalizeSkillBody(row, where);
    if (!body.ok) return body;
    const icon = text(row.icon, 32);
    if (icon === null) return { ok: false, error: `${where}的图标编号最多 32 个字` };
    if (icon && !PORTRAIT_IDS.has(icon) && !isUploadedSkillIcon(icon)) return { ok: false, error: `${where}的图标不存在` };
    list.push({ id, ...body.skill, icon: icon || '' });
  }
  return { ok: true, list };
}

function knownSkillIdSet(knownSkillIds) {
  if (knownSkillIds instanceof Set) return knownSkillIds;
  return new Set(Array.isArray(knownSkillIds) ? knownSkillIds.map((id) => Number(id)) : []);
}

/** 校验后台提交的主公名单。失败时返回 error，成功时返回 list。knownSkillIds 是技能库里已有的编号。 */
export function normalizeLordCatalog(raw, knownSkillIds) {
  if (!Array.isArray(raw)) return { ok: false, error: '主公列表格式不对' };
  if (raw.length > 100) return { ok: false, error: '主公最多 100 名' };
  const known = knownSkillIdSet(knownSkillIds);
  const seen = new Set();
  const list = [];
  for (let i = 0; i < raw.length; i += 1) {
    const row = raw[i] || {};
    const where = `第 ${i + 1} 名主公`;
    const id = intIn(row.id, 1, 9999);
    if (id === null) return { ok: false, error: `${where}的编号需为 1–9999 的整数` };
    if (seen.has(id)) return { ok: false, error: `编号 ${id} 重复` };
    seen.add(id);
    const name = text(row.name, 16);
    if (!name) return { ok: false, error: `${where}的名字需为 1–16 个字` };
    const gender = text(row.gender, 4);
    if (!gender) return { ok: false, error: `${where}的性别需为 1–4 个字` };
    const politics = intIn(row.politics, 0, 99);
    const commerce = intIn(row.commerce, 0, 99);
    const military = intIn(row.military, 0, 99);
    if (politics === null || commerce === null || military === null) {
      return { ok: false, error: `${where}的政治、商业、军事需为 0–99 的整数` };
    }
    const star = intIn(row.star, 0, 9);
    if (star === null) return { ok: false, error: `${where}的星级需为 0–9 的整数` };
    const portrait = text(row.portrait, 32);
    if (portrait === null) return { ok: false, error: `${where}的立绘编号最多 32 个字` };
    if (portrait && !PORTRAIT_IDS.has(portrait)) return { ok: false, error: `${where}的立绘不存在` };
    const note = text(row.note, 120);
    if (note === null) return { ok: false, error: `${where}的备注最多 120 个字` };
    const fadePx = lordFadePx(row.fadePx);
    if (fadePx === null) return { ok: false, error: `${where}的渐隐宽度需为 0–${LORD_FADE_PX_MAX} 的整数` };
    const rawIds = Array.isArray(row.skillIds) ? row.skillIds : [];
    if (rawIds.length > 8) return { ok: false, error: `${where}最多绑定 8 个技能` };
    const skillIds = [];
    for (const item of rawIds) {
      const skillParts = skillIdParts(item);
      if (!skillParts) return { ok: false, error: `${where}的技能编号需为 1000001–1099999 或 1100001–1199999 的整数` };
      const skillId = skillParts.id;
      if (skillIds.includes(skillId)) return { ok: false, error: `${where}的技能编号 ${skillId} 重复` };
      if (!known.has(skillId)) return { ok: false, error: `${where}的技能编号 ${skillId} 不在技能库里` };
      skillIds.push(skillId);
    }
    list.push({
      id,
      name,
      gender,
      politics,
      commerce,
      military,
      star,
      portrait,
      note,
      fadePx,
      skillIds,
    });
  }
  return { ok: true, list };
}

export function migrateEmbeddedLordSkills(raw) {
  const source = Array.isArray(raw) ? raw : [];
  const skills = [];
  const lords = [];
  for (const row of source) {
    if (!row || typeof row !== 'object') continue;
    const embedded = row.skill && typeof row.skill === 'object' ? row.skill : null;
    const existing = Array.isArray(row.skillIds)
      ? row.skillIds.map((id) => Math.round(Number(id))).filter((id) => Number.isInteger(id) && id > 0)
      : [];
    const next = { ...row };
    delete next.skill;
    if (embedded && !existing.length) {
      const id = Math.round(Number(row.id) || 0);
      const migrated = migrateLegacySkill(embedded);
      skills.push({
        ...migrated.skill,
        id,
        icon: PORTRAIT_IDS.has(String(row.portrait || '')) ? String(row.portrait) : '',
      });
      next.skillIds = id > 0 ? [id] : [];
    } else {
      next.skillIds = existing;
    }
    lords.push(next);
  }
  return { lords, skills };
}

export function rebindLordSkillIds(lords, catalog) {
  const known = new Set((Array.isArray(catalog) ? catalog : []).map((row) => Number(row && row.id)));
  let changed = false;
  const next = (Array.isArray(lords) ? lords : []).map((row) => {
    if (!row || typeof row !== 'object') return row;
    const existing = Array.isArray(row.skillIds)
      ? row.skillIds.map((id) => Math.round(Number(id))).filter((id) => Number.isInteger(id) && id > 0)
      : [];
    const copy = { ...row };
    if (copy.skill) {
      delete copy.skill;
      changed = true;
    }
    if (!existing.length && copy.id && known.has(Number(copy.id)) && row.skill) {
      copy.skillIds = [Number(copy.id)];
      changed = true;
      return copy;
    }
    copy.skillIds = existing;
    return copy;
  });
  return { lords: next, changed };
}

export function lordSkillsOf(lord, catalog) {
  const byId = new Map((Array.isArray(catalog) ? catalog : []).map((row) => [Number(row.id), row]));
  const seen = new Set();
  const list = [];
  for (const rawId of (lord && Array.isArray(lord.skillIds) ? lord.skillIds : [])) {
    const id = Number(rawId);
    if (seen.has(id)) continue;
    seen.add(id);
    const skillRow = byId.get(id);
    if (skillRow) list.push(skillRow);
  }
  return list;
}

export function lordHasSkillName(skills, name) {
  const label = String(name || '');
  return (Array.isArray(skills) ? skills : []).some((row) => row && row.name === label);
}

export function boundSkillConflicts(lords, nextIds) {
  const known = new Set((Array.isArray(nextIds) ? nextIds : []).map((id) => Number(id)));
  const blocked = [];
  for (const lord of Array.isArray(lords) ? lords : []) {
    const used = (lord && Array.isArray(lord.skillIds) ? lord.skillIds : [])
      .map((id) => Number(id))
      .filter((id) => !known.has(id));
    if (used.length) blocked.push({ name: lord.name || '主公', ids: used });
  }
  return blocked;
}

export function lordSkillReadyKey(roomId, uid, skillId) {
  return `${roomId || ''}:${Number(uid) || 0}:${Number(skillId) || 0}`;
}

export function openingContributions(skills) {
  const gains = [];
  let shield = false;
  const seen = new Set();
  for (const skillRow of Array.isArray(skills) ? skills : []) {
    const behavior = behaviorIdOf(skillRow && skillRow.behavior);
    if (!behavior || seen.has(behavior)) continue;
    seen.add(behavior);
    const params = skillParams(skillRow);
    const name = skillRow.name || behavior;
    if (behavior === 'grain-store') gains.push({ name, amount: params.food, token: '粮' });
    if (behavior === 'take-money') gains.push({ name, amount: params.money, token: '钱' });
    if (behavior === 'raise-troops') gains.push({ name, amount: params.troops, token: '兵' });
    if (behavior === 'river-wall') shield = true;
  }
  return { gains, shield };
}
