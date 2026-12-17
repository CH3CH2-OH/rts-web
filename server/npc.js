/**
 * NPC 卡池目录。
 * 管理后台维护名单；每局开局时复制一份，全场玩家共用这一份。
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findImageFile, imageFileUrl } from './assetFile.js';

export const NPC_QUALITIES = ['N', 'R', 'SR', 'SSR'];
export const NPC_OWN_MAX = 12;
export const NPC_DRAW_COUNT = 3;

const LEGACY_NAMES = new Set([
  '赵衡', '钱朔', '孙策', '李牧', '周瑜', '吴起', '郑和', '王翦', '冯唐', '陈庆',
  '卫青', '蒋琬', '沈括', '韩信', '杨业', '朱棣', '秦琼', '许褚', '何进', '吕布',
  '施琅', '张辽', '孔明', '曹彰', '司马懿',
  '赵敏', '钱婉', '孙尚香', '李清照', '周芷', '吴媛', '郑袖', '王昭君', '冯嫽', '陈阿娇',
  '卫子夫', '蒋巧', '沈琼', '韩娥', '杨玉环', '朱淑真', '秦良玉', '许穆', '何仙姑', '吕雉',
  '施艳', '张丽华', '孔慈', '曹令女', '马秀英',
]);

/** 抽卡立绘。slug 对应 client/assets/npc/<slug>.png，头像在 avatars/。后三项是政商军 */
const PORTRAITS = [
  ['liqingzhao', '李清照', 'female', 'SSR', 17, 20, 15],
  ['caiwenji', '蔡文姬', 'female', 'SSR', 20, 18, 14],
  ['huamulan', '花木兰', 'female', 'SSR', 15, 18, 20],
  ['libai', '李白', 'male', 'SSR', 15, 19, 20],
  ['panan', '潘安', 'male', 'SSR', 18, 20, 16],
  ['hanfei', '韩非', 'male', 'SSR', 20, 16, 14],
  ['simaqian', '司马迁', 'male', 'SR', 18, 14, 15],
  ['zhangheng', '张衡', 'male', 'SR', 17, 19, 13],
  ['songyu', '宋玉', 'male', 'SR', 16, 18, 13],
  ['weijie', '卫玠', 'male', 'SR', 17, 14, 14],
  ['gaojianli', '高渐离', 'male', 'SR', 13, 14, 18],
  ['niezheng', '聂政', 'male', 'SR', 10, 12, 19],
  ['banzhao', '班昭', 'female', 'SR', 18, 14, 14],
  ['huangdaopo', '黄道婆', 'female', 'SR', 13, 19, 13],
  ['xiedaoyun', '谢道韫', 'female', 'SR', 17, 14, 15],
  ['tanyunxian', '谈允贤', 'female', 'SR', 15, 18, 14],
  ['yuenv', '越女', 'female', 'SR', 14, 13, 19],
  ['gongsundaniang', '公孙大娘', 'female', 'SR', 15, 14, 18],
  ['wangzhaojun', '王昭君', 'female', 'R', 15, 12, 13],
  ['xishi', '西施', 'female', 'R', 13, 15, 12],
  ['daqiao', '大乔', 'female', 'R', 13, 15, 11],
  ['zhuowenjun', '卓文君', 'female', 'R', 12, 15, 11],
  ['xuetao', '薛涛', 'female', 'R', 12, 14, 11],
  ['guandaosheng', '管道升', 'female', 'R', 14, 12, 13],
  ['baqing', '巴清', 'female', 'R', 12, 15, 11],
  ['nieyinniang', '聂隐娘', 'female', 'R', 11, 11, 15],
  ['mozi', '墨子', 'male', 'R', 13, 12, 15],
  ['wangxizhi', '王羲之', 'male', 'R', 12, 12, 15],
  ['zhangqian', '张骞', 'male', 'R', 12, 12, 14],
  ['zhenghe', '郑和', 'male', 'R', 13, 11, 15],
  ['luyu', '陆羽', 'male', 'R', 11, 14, 11],
  ['gukaizhi', '顾恺之', 'male', 'R', 14, 12, 13],
  ['shenkuo', '沈括', 'male', 'R', 15, 13, 14],
  ['zuchongzhi', '祖冲之', 'male', 'R', 15, 13, 14],
  ['guoshoujing', '郭守敬', 'male', 'N', 12, 8, 10],
  ['liuhui', '刘徽', 'male', 'N', 12, 8, 8],
  ['wangzhen', '王祯', 'male', 'N', 12, 9, 8],
  ['majun', '马钧', 'male', 'N', 7, 9, 12],
  ['lichun', '李春', 'male', 'N', 12, 8, 8],
  ['lidaoyuan', '郦道元', 'male', 'N', 11, 8, 8],
  ['xuxiake', '徐霞客', 'male', 'N', 7, 7, 12],
  ['tangyin', '唐寅', 'male', 'N', 8, 12, 7],
  ['wudaozi', '吴道子', 'male', 'N', 8, 12, 6],
  ['jikang', '嵇康', 'male', 'N', 9, 8, 12],
  ['chenshou', '陈寿', 'male', 'N', 12, 8, 7],
  ['bisheng', '毕昇', 'male', 'N', 11, 8, 8],
  ['jiasixie', '贾思勰', 'male', 'N', 12, 8, 9],
  ['zhuanzhu', '专诸', 'male', 'N', 8, 7, 12],
  ['yurang', '豫让', 'male', 'N', 8, 7, 12],
  ['genie', '盖聂', 'male', 'N', 8, 8, 12],
  ['fengliao', '冯嫽', 'female', 'N', 12, 7, 8],
  ['weifuren', '卫夫人', 'female', 'N', 8, 11, 5],
  ['yuxuanji', '鱼玄机', 'female', 'N', 7, 11, 6],
  ['zhushuzhen', '朱淑真', 'female', 'N', 8, 12, 5],
  ['huange', '黄娥', 'female', 'N', 9, 12, 6],
  ['liye', '李冶', 'female', 'N', 9, 11, 6],
  ['suxiaoxiao', '苏小小', 'female', 'N', 7, 11, 7],
  ['xiaoqiao', '小乔', 'female', 'N', 9, 12, 8],
  ['diaochan', '貂蝉', 'female', 'N', 8, 9, 12],
  ['lvzhu', '绿珠', 'female', 'N', 8, 11, 7],
  ['lishishi', '李师师', 'female', 'N', 9, 12, 7],
  ['maxianglan', '马湘兰', 'female', 'N', 9, 12, 7],
  ['zhenji', '甄姬', 'female', 'N', 12, 7, 9],
  ['hongxiannv', '红线女', 'female', 'N', 8, 8, 12],
  ['liji', '李寄', 'female', 'N', 9, 7, 12],
  ['zhaoe', '赵娥', 'female', 'N', 9, 7, 12],
];

const PORTRAIT_BY_NAME = new Map(PORTRAITS.map(([slug, name]) => [name, `/assets/npc/${slug}.png`]));

function portraitSlug(raw) {
  const text = String(raw || '').replace(/^\/img\/npc\//, '/assets/npc/');
  const match = text.match(/^\/assets\/npc\/([a-z0-9-]+)\.(?:png|jpg|webp)$/);
  return match ? match[1] : '';
}

function safePortrait(raw) {
  const slug = portraitSlug(raw);
  return slug ? imageFileUrl(NPC_ASSET_ROOT, '/assets/npc', slug, 'png') : '';
}

const NPC_ASSET_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../client/assets/npc');

/** 后台可选的立绘。src 是立绘图，avatar 是已经上传的头像。 */
export function portraitChoices() {
  return PORTRAITS.map(([slug, name]) => {
    const avatarDir = path.join(NPC_ASSET_ROOT, 'avatars');
    return {
      id: slug,
      name,
      src: imageFileUrl(NPC_ASSET_ROOT, '/assets/npc', slug, 'png'),
      avatar: findImageFile(avatarDir, slug)
        ? imageFileUrl(avatarDir, '/assets/npc/avatars', slug, 'png')
        : '',
    };
  });
}

/** 已上传的 NPC 头像。没有文件时返回空，调用方继续用立绘图。 */
export function npcAvatarUrl(portrait) {
  const slug = portraitSlug(portrait);
  if (!slug) return '';
  const dir = path.join(NPC_ASSET_ROOT, 'avatars');
  if (!findImageFile(dir, slug)) return '';
  return imageFileUrl(dir, '/assets/npc/avatars', slug, 'png');
}

export function randomPortrait() {
  const list = portraitChoices();
  if (!list.length) return '';
  return list[Math.floor(Math.random() * list.length)].src;
}

/** 本局已经发出的旧卡没有立绘字段时，按编号固定一张，避免每次刷新换图 */
function portraitForId(id) {
  const list = portraitChoices();
  if (!list.length) return '';
  const digits = String(id || '').match(/\d+/);
  const n = digits ? Number(digits[0]) : 0;
  if (n > 0) return list[(n - 1) % list.length].src;
  let hash = 0;
  const text = String(id || 'npc');
  for (let i = 0; i < text.length; i += 1) hash = (hash * 33 + text.charCodeAt(i)) >>> 0;
  return list[hash % list.length].src;
}

/**
 * 已保存的立绘优先。没有这个字段时，才按名字对上默认立绘。
 * 空字符串表示后台明确选了「不使用立绘」。
 */
export function portraitOf(npc) {
  if (!npc) return '';
  if (Object.prototype.hasOwnProperty.call(npc, 'portrait')) return safePortrait(npc.portrait);
  return safePortrait(PORTRAIT_BY_NAME.get(String(npc.name || '').trim()) || portraitForId(npc.id));
}

/** 后代还没有立绘时随机指定一张，并写回对象，避免每次刷新换图 */
export function assignChildPortrait(child) {
  const saved = safePortrait(child && child.portrait);
  if (saved) return saved;
  const next = randomPortrait();
  if (child && typeof child === 'object') child.portrait = next;
  return next;
}

/** 默认卡池。能力用名单里写死的政商军，不在这里再随机 */
export function defaultNpcCatalog() {
  return PORTRAITS.map(([slug, name, gender, quality, politics, commerce, military]) => ({
    id: `npc-${slug}`,
    name,
    gender,
    quality,
    politics,
    commerce,
    military,
    portrait: `/assets/npc/${slug}.png`,
  }));
}

/**
 * 旧的默认人名名单换成立绘角色。
 * 已经改过名字的名单只给对得上的人补立绘，不覆盖。
 */
export function adoptPortraitCatalog(list) {
  const source = Array.isArray(list) ? list : [];
  const matched = source.some((npc) => PORTRAIT_BY_NAME.has(String(npc && npc.name || '').trim()));
  const legacy = source.length > 0 && source.every((npc) => LEGACY_NAMES.has(String(npc && npc.name || '').trim()));
  if (!source.length || (!matched && legacy)) return defaultNpcCatalog();
  return source.map((npc) => ({ ...npc, portrait: portraitOf(npc) }));
}

function statValue(raw) {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || n < 0 || n > 20) return null;
  return n;
}

const ACTION_COST_KEYS = ['money', 'food', 'troops', 'honor', 'premium'];

export function emptyActionCost() {
  return { money: 0, food: 0, troops: 0, honor: 0, premium: 0 };
}

/** 抽卡这类全局消耗。缺省或非法值按 0，表示不消耗该项。 */
export function clampActionCost(raw) {
  const out = emptyActionCost();
  if (!raw || typeof raw !== 'object') return out;
  for (const key of ACTION_COST_KEYS) out[key] = feeValue(raw[key]);
  return out;
}

function feeValue(raw) {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(1000000, n);
}

/** 校验后台提交的名单。失败时返回 error，成功时返回 list */
export function normalizeNpcCatalog(raw) {
  if (!Array.isArray(raw)) return { ok: false, error: 'NPC 列表格式不对' };
  if (raw.length > 200) return { ok: false, error: 'NPC 最多 200 个' };
  const seen = new Set();
  const list = [];
  for (let i = 0; i < raw.length; i += 1) {
    const row = raw[i] || {};
    const where = `第 ${i + 1} 个 NPC`;
    const id = String(row.id || '').trim();
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) return { ok: false, error: `${where}的编号无效` };
    if (seen.has(id)) return { ok: false, error: `编号 ${id} 重复` };
    seen.add(id);
    const name = String(row.name || '').trim();
    if (!name || [...name].length > 8) return { ok: false, error: `${where}的名字需为 1–8 个字` };
    const gender = row.gender === 'female' ? 'female' : row.gender === 'male' ? 'male' : '';
    if (!gender) return { ok: false, error: `${where}的性别无效` };
    const quality = String(row.quality || '');
    if (!NPC_QUALITIES.includes(quality)) return { ok: false, error: `${where}的品质无效` };
    const politics = statValue(row.politics);
    const commerce = statValue(row.commerce);
    const military = statValue(row.military);
    if (politics === null || commerce === null || military === null) {
      return { ok: false, error: `${where}的能力需为 0–20 的整数` };
    }
    list.push({
      id,
      name,
      gender,
      quality,
      politics,
      commerce,
      military,
      portrait: Object.prototype.hasOwnProperty.call(row, 'portrait')
        ? safePortrait(row.portrait)
        : (PORTRAIT_BY_NAME.get(name) || portraitForId(id)),
    });
  }
  return { ok: true, list };
}

export function publicNpc(npc) {
  if (!npc) return null;
  const portrait = portraitOf(npc);
  return {
    id: npc.id,
    name: npc.name,
    gender: npc.gender,
    quality: npc.quality,
    politics: npc.politics,
    commerce: npc.commerce,
    military: npc.military,
    portrait,
    avatar: npcAvatarUrl(portrait),
  };
}

export const DEFAULT_BREED_DAYS = 3;
export const DEFAULT_GROWTH_DAYS = 5;
export const DEFAULT_BREED_LIMIT = 1;

export function clampProgressDays(raw, fallback) {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(30, n));
}

export function clampBreedLimit(raw, fallback) {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(99, n));
}

/** 旧存档是 NPC 数组，新存档带繁衍天数和成长天数 */
export function unpackNpcStore(raw) {
  if (Array.isArray(raw)) {
    return {
      npcs: raw,
      breedDays: DEFAULT_BREED_DAYS,
      growthDays: DEFAULT_GROWTH_DAYS,
      breedLimit: DEFAULT_BREED_LIMIT,
      drawCost: emptyActionCost(),
    };
  }
  if (raw && typeof raw === 'object' && Array.isArray(raw.npcs)) {
    return {
      npcs: raw.npcs,
      breedDays: clampProgressDays(raw.breedDays, DEFAULT_BREED_DAYS),
      growthDays: clampProgressDays(raw.growthDays, DEFAULT_GROWTH_DAYS),
      breedLimit: clampBreedLimit(raw.breedLimit, DEFAULT_BREED_LIMIT),
      drawCost: clampActionCost(raw.drawCost),
    };
  }
  return null;
}

export function packNpcStore(list, rules) {
  return {
    npcs: list,
    breedDays: clampProgressDays(rules && rules.breedDays, DEFAULT_BREED_DAYS),
    growthDays: clampProgressDays(rules && rules.growthDays, DEFAULT_GROWTH_DAYS),
    breedLimit: clampBreedLimit(rules && rules.breedLimit, DEFAULT_BREED_LIMIT),
    drawCost: clampActionCost(rules && rules.drawCost),
  };
}

const QUALITY_ORDER = ['N', 'R', 'SR', 'SSR'];

function mixStat(parent, player) {
  const swing = Math.random() < 0.5 ? -1 : 1;
  const n = Math.round(((Number(parent) || 0) + (Number(player) || 0)) / 2 + swing);
  return Math.max(0, Math.min(20, n));
}

/** 后代：能力取父母均值，品质以 NPC 为准，小概率升降一档 */
export function rollOffspring(parent, playerTraits) {
  const base = QUALITY_ORDER.indexOf(parent.quality);
  let tier = base < 0 ? 0 : base;
  if (Math.random() < 0.2) tier += Math.random() < 0.5 ? -1 : 1;
  tier = Math.max(0, Math.min(QUALITY_ORDER.length - 1, tier));
  const gender = Math.random() < 0.5 ? 'male' : 'female';
  const traits = playerTraits || { politics: 10, commerce: 10, military: 10 };
  return {
    gender,
    quality: QUALITY_ORDER[tier],
    politics: mixStat(parent.politics, traits.politics),
    commerce: mixStat(parent.commerce, traits.commerce),
    military: mixStat(parent.military, traits.military),
    relation: gender === 'male' ? '儿子' : '女儿',
    portrait: randomPortrait(),
  };
}
