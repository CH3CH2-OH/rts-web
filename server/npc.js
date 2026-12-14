/**
 * NPC 卡池目录。
 * 管理后台维护名单；每局开局时复制一份，全场玩家共用这一份。
 */

export const NPC_QUALITIES = ['N', 'R', 'SR', 'SSR'];
export const NPC_OWN_MAX = 12;
export const NPC_DRAW_COUNT = 3;

const STAT_BAND = {
  N: [4, 11],
  R: [8, 14],
  SR: [12, 17],
  SSR: [16, 20],
};

const LEGACY_NAMES = new Set([
  '赵衡', '钱朔', '孙策', '李牧', '周瑜', '吴起', '郑和', '王翦', '冯唐', '陈庆',
  '卫青', '蒋琬', '沈括', '韩信', '杨业', '朱棣', '秦琼', '许褚', '何进', '吕布',
  '施琅', '张辽', '孔明', '曹彰', '司马懿',
  '赵敏', '钱婉', '孙尚香', '李清照', '周芷', '吴媛', '郑袖', '王昭君', '冯嫽', '陈阿娇',
  '卫子夫', '蒋巧', '沈琼', '韩娥', '杨玉环', '朱淑真', '秦良玉', '许穆', '何仙姑', '吕雉',
  '施艳', '张丽华', '孔慈', '曹令女', '马秀英',
]);

/** 抽卡立绘与 NPC 头像。slug 对应 client/assets/npc/<slug>.png */
const PORTRAITS = [
  ['yueshanshan', '岳山山', 'female', 'R'],
  ['shenjizi', '沈继子', 'male', 'SR'],
  ['morongbai', '慕容白', 'male', 'SR'],
  ['juese-01', '青笛', 'male', 'N'],
  ['huoerba', '火儿巴', 'female', 'N'],
  ['banruowang', '般若王', 'male', 'SSR'],
  ['kongming', '空明', 'male', 'SR'],
  ['linyecao', '林野草', 'female', 'N'],
  ['jiuzhixing', '九指星', 'male', 'N'],
  ['randengdashi', '燃灯大师', 'male', 'SSR'],
  ['huixin', '慧心', 'female', 'R'],
  ['saodiseng', '扫地僧', 'male', 'SSR'],
  ['xuanzhenwuseng', '玄真武僧', 'male', 'R'],
  ['xiaomianfo', '小面佛', 'male', 'N'],
  ['gongsunpopo', '公孙婆婆', 'female', 'SR'],
  ['longlinger', '龙灵儿', 'female', 'R'],
  ['mochoujie', '莫愁姐', 'female', 'SR'],
  ['linhuaiying', '林怀英', 'female', 'N'],
  ['yangsiguo', '杨思果', 'male', 'N'],
  ['huangmeiling', '黄梅玲', 'female', 'N'],
  ['meiyanfeng', '梅艳凤', 'female', 'R'],
  ['guoshediao', '郭射雕', 'male', 'R'],
  ['hanxiaozhao', '韩小昭', 'male', 'R'],
  ['zhangsanfeng', '张三丰', 'male', 'SSR'],
  ['zhangqingshan', '张清山', 'male', 'N'],
  ['zhouzile', '周子乐', 'male', 'R'],
  ['huangyishi', '黄一石', 'male', 'R'],
  ['linshouye', '林守业', 'male', 'N'],
  ['zhangyoupeng', '张幼鹏', 'male', 'N'],
  ['huawuxin', '花无心', 'female', 'R'],
  ['yaomingyue', '姚明月', 'female', 'N'],
  ['huayingniang', '花影娘', 'female', 'N'],
  ['yaolianxing', '姚怜星', 'male', 'N'],
  ['chougui', '仇归', 'male', 'R'],
  ['xiaoyi', '萧逸', 'female', 'N'],
  ['feifeng', '飞凤', 'female', 'R'],
  ['lipingping', '李萍萍', 'male', 'N'],
  ['yeqingcheng', '叶青城', 'male', 'SR'],
  ['pic-sc-001', '双侠', 'male', 'N'],
  ['ximenzhuixue', '西门追雪', 'male', 'SR'],
  ['songqingsong', '宋青松', 'male', 'N'],
  ['yinbuhui', '尹不悔', 'female', 'R'],
  ['hit-nan', '游侠', 'male', 'N'],
  ['liqingxuan', '李清轩', 'male', 'N'],
  ['zhouxinyuan', '周心愿', 'female', 'N'],
  ['wangqingshitai', '王清师太', 'female', 'SR'],
  ['chenyuan', '陈元', 'male', 'N'],
  ['luchijiao', '陆赤脚', 'male', 'N'],
  ['honglaoqi', '洪老七', 'male', 'N'],
  ['zhuziwei', '朱子薇', 'female', 'N'],
  ['linghuxiao', '令狐啸', 'male', 'R'],
  ['jinlun', '金轮', 'male', 'R'],
  ['qiaoxiaotian', '乔小天', 'male', 'N'],
];

const PORTRAIT_BY_NAME = new Map(PORTRAITS.map(([slug, name]) => [name, `/assets/npc/${slug}.png`]));

function safePortrait(raw) {
  const text = String(raw || '').replace(/^\/img\/npc\//, '/assets/npc/');
  return /^\/assets\/npc\/[a-z0-9-]+\.png$/.test(text) ? text : '';
}

/** 后台可选的立绘。src 是抽卡卡片和 NPC 头像用的图片地址 */
export function portraitChoices() {
  return PORTRAITS.map(([slug, name]) => ({
    id: slug,
    name,
    src: `/assets/npc/${slug}.png`,
  }));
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
  return PORTRAIT_BY_NAME.get(String(npc.name || '').trim()) || portraitForId(npc.id);
}

/** 后代还没有立绘时随机指定一张，并写回对象，避免每次刷新换图 */
export function assignChildPortrait(child) {
  const saved = safePortrait(child && child.portrait);
  if (saved) return saved;
  const next = randomPortrait();
  if (child && typeof child === 'object') child.portrait = next;
  return next;
}

function bandStat(index, quality, salt) {
  const [lo, hi] = STAT_BAND[quality];
  return lo + ((index * 17 + salt * 13 + 5) % (hi - lo + 1));
}

/** 默认卡池：每张立绘对应一名 NPC */
export function defaultNpcCatalog() {
  return PORTRAITS.map(([slug, name, gender, quality], index) => ({
    id: `npc-${slug}`,
    name,
    gender,
    quality,
    politics: bandStat(index, quality, 0),
    commerce: bandStat(index, quality, 1),
    military: bandStat(index, quality, 2),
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
  return {
    id: npc.id,
    name: npc.name,
    gender: npc.gender,
    quality: npc.quality,
    politics: npc.politics,
    commerce: npc.commerce,
    military: npc.military,
    portrait: portraitOf(npc),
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
