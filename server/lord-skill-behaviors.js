/** 主公技能的封闭行为表。结算和说明都读这里的参数，不读手写效果。 */

const AMOUNT = [0, 1000000];
const PERCENT = [0, 1000];
const MS = [0, 219000000];
const RATE = [1, 100];

function intField(key, label, min, max, fallback) {
  return { key, label, kind: 'int', min, max, default: fallback };
}

function boolField(key, label, fallback) {
  return { key, label, kind: 'bool', default: fallback };
}

function amount(key, label, fallback) {
  return intField(key, label, AMOUNT[0], AMOUNT[1], fallback);
}

function percent(key, label, fallback) {
  return intField(key, label, PERCENT[0], PERCENT[1], fallback);
}

function millis(key, label, fallback) {
  return intField(key, label, MS[0], MS[1], fallback);
}

function rate(key, label, fallback) {
  return intField(key, label, RATE[0], RATE[1], fallback);
}

const OFFICE = { when: 'requireOffice', text: '需拥有谋略府' };
const BUSY = { when: 'blockWhileScheme', text: '当前未执行任何谋略' };

const BEHAVIORS = [
  { id: 'grain-store', name: '积谷屯粮', behavior: 'grain-store', useKind: 'opening', fields: [amount('food', '获得粮', 200)], effect: '开局时获得{food}粮', conditionParts: [] },
  { id: 'take-money', name: '取之有道', behavior: 'take-money', useKind: 'opening', fields: [amount('money', '获得钱', 200)], effect: '开局时获得{money}钱', conditionParts: [] },
  { id: 'raise-troops', name: '揭竿而起', behavior: 'raise-troops', useKind: 'opening', fields: [amount('troops', '获得兵', 2)], effect: '开局时获得{troops}兵', conditionParts: [] },
  { id: 'yellow-heaven', name: '黄天当立', behavior: 'yellow-heaven', useKind: 'active', fields: [amount('troops', '获得兵', 1)], effect: '获得{troops}兵', conditionParts: [] },
  { id: 'farm', name: '屯田', behavior: 'farm', useKind: 'active', fields: [amount('food', '获得粮', 100)], effect: '获得{food}粮', conditionParts: [] },
  { id: 'treasure', name: '聚宝盆', behavior: 'treasure', useKind: 'active', fields: [amount('money', '获得钱', 100)], effect: '获得{money}钱', conditionParts: [] },
  { id: 'farm-guard', name: '且耕且守', behavior: 'farm-guard', useKind: 'active', fields: [amount('money', '获得钱', 300), amount('food', '获得粮', 300)], effect: '获得{money}钱和{food}粮', conditionParts: [] },
  { id: 'cheap-grain', name: '长钱下谷', behavior: 'cheap-grain', useKind: 'active', fields: [amount('food', '获得粮', 600)], effect: '获得{food}粮', conditionParts: [] },
  { id: 'han-kin', name: '汉室宗亲', behavior: 'han-kin', useKind: 'active', fields: [amount('honor', '获得数量', 2)], effect: '获得{honor}点荣誉', conditionParts: [] },
  { id: 'grain-yield', name: '宽农安民', behavior: 'grain-yield', useKind: 'passive', fields: [percent('foodPercent', '粮产量加成', 10)], effect: '你以及你的内阁的粮总产量+{foodPercent}%', conditionParts: [] },
  { id: 'raid', name: '纵兵劫掠', behavior: 'raid', useKind: 'passive', fields: [amount('honorReduction', '荣誉减少', 1), rate('rateMultiplier', '劫掠比率倍率', 2)], effect: '你劫掠所需要的荣誉-{honorReduction}；你劫掠的比率×{rateMultiplier}', conditionParts: [] },
  { id: 'river-wall', name: '据江设防', behavior: 'river-wall', useKind: 'passive', fields: [amount('baseHp', '基础耐久', 3), intField('recoverDays', '恢复间隔天数', 1, 365, 2), amount('recoverHp', '每次恢复', 1)], effect: '初始拥有{baseHp}（+当前城墙等级）点城墙耐久，这部分的耐久会被先消耗，且每{recoverDays}天自然恢复{recoverHp}点', conditionParts: [] },
  { id: 'intel', name: '知己知彼', behavior: 'intel', useKind: 'active', fields: [boolField('requireOffice', '需要谋略府', true)], effect: '免费使用并立刻结算一次情报', conditionParts: [OFFICE, { text: '指定一座城池' }] },
  { id: 'invest', name: '囤积居奇', behavior: 'invest', useKind: 'active', fields: [], effect: '立刻把消耗的钱赠与一名玩家，视为投资', conditionParts: [{ text: '指定一名其他玩家' }] },
  { id: 'recruit', name: '府兵征募', behavior: 'recruit', useKind: 'active', fields: [millis('durationMs', '持续毫秒', 60000), percent('speedPercent', '速度加成', 20)], effect: '{秒}内，你以及你的内阁的招兵速度提高{speedPercent}%', conditionParts: [] },
  { id: 'build', name: '巧匠营建', behavior: 'build', useKind: 'active', fields: [millis('durationMs', '持续毫秒', 60000), percent('speedPercent', '速度加成', 20)], effect: '{秒}内，你以及你的内阁的建造速度提高{speedPercent}%', conditionParts: [] },
  { id: 'march', name: '万里奔袭', behavior: 'march', useKind: 'active', fields: [millis('durationMs', '持续毫秒', 60000), rate('speedMultiplier', '移速倍率', 2)], effect: '{秒}内，你的军队移动速度×{speedMultiplier}', conditionParts: [] },
  { id: 'wall-repair', name: '北筑长城', behavior: 'wall-repair', useKind: 'active', fields: [amount('repairHp', '恢复耐久', 5)], effect: '恢复主城城墙{repairHp}点耐久', conditionParts: [] },
  { id: 'twin-scheme', name: '多计并施', behavior: 'twin-scheme', useKind: 'active', fields: [boolField('requireOffice', '需要谋略府', true), boolField('blockWhileScheme', '计谋进行中不可用', true), intField('schemeCount', '放出谋略数', 1, 8, 2)], effect: '随机对目标使用{schemeCount}个谋略', conditionParts: [OFFICE, BUSY, { text: '指定一座目标城池' }] },
  { id: 'decoy', name: '疑兵慑敌', behavior: 'decoy', useKind: 'active', fields: [amount('decoys', '获得疑兵', 10)], effect: '在主城获得{decoys}个疑兵，多次使用可以累积。疑兵不消耗资源，可以参与攻打，接战后消失', conditionParts: [] },
  { id: 'hide-march', name: '白衣渡江', behavior: 'hide-march', useKind: 'active', fields: [], effect: '领主和内阁的隐身部队只对领主和内阁可见；附庸的隐身部队只对领主可见。叛乱后原领主和内阁不再可见。开始交战后解除', conditionParts: [{ text: '指定你派出的一支军队，守军不能指定' }] },
  { id: 'extort', name: '横征暴敛', behavior: 'extort', useKind: 'active', fields: [percent('taxPercent', '税率', 150)], effect: '下一轮结算时，附庸的钱税和粮税按{taxPercent}%计算。释放后本轮结算仍按原税率', conditionParts: [] },
  { id: 'reform', name: '变法', behavior: 'reform', useKind: 'toggle', fields: [percent('cutPercent', '降低收入', 20), percent('boostPercent', '提升收入', 30)], effect: '只影响主城。降低{cutPercent}%钱收入以提升{boostPercent}%粮收入，或降低{cutPercent}%粮收入以提升{boostPercent}%钱收入。选定后一直生效。再次使用不能选择当前方案，只能改选另一种，或取消', conditionParts: [] },
  { id: 'fire-ox', name: '火牛破敌', behavior: 'fire-ox', useKind: 'active', fields: [amount('buildings', '额外烧毁建筑数', 1)], effect: '下一次放火成功时，额外烧毁目标城池的{buildings}座建筑', conditionParts: [] },
  { id: 'dagger', name: '图穷匕见', behavior: 'dagger', useKind: 'active', fields: [boolField('requireOffice', '需要谋略府', true), intField('successRate', '成功率', 0, 100, 50)], effect: '主城和副城已建成的幕府获得计谋图穷匕见。成功率为{successRate}%。对有人占领的城池使用：成功则视为攻破目标；失败则放出计谋的这座城视为被目标攻破。不能对占领保护中的城池，以及领主、附庸、内阁成员的城池使用。计谋使用后从所有幕府移除，直到再次使用本技能', conditionParts: [OFFICE] },
  { id: 'flood', name: '水淹七军', behavior: 'flood', useKind: 'active', fields: [amount('troopLoss', '损失兵', 1)], effect: '你势力城池范围内的非本势力军队每支损失{troopLoss}兵', conditionParts: [] },
  { id: 'bridge', name: '据水断桥', behavior: 'bridge', useKind: 'active', fields: [millis('durationMs', '持续毫秒', 60000), percent('slowPercent', '减速', 100)], effect: '{秒}内，非本势力军队在所选城市领土上的移动速度降低{slowPercent}%', conditionParts: [{ text: '指定一座自己势力下的城市。附庸只能指定自己的城市；势力领袖或内阁可以指定该势力下的城市' }] },
  { id: 'fire-wall', name: '火烧赤壁', behavior: 'fire-wall', useKind: 'active', fields: [], effect: '强化下一次火攻。成功时对周围所有非己方城池再造成一次火攻，无视阻断', conditionParts: [] },
  { id: 'ambush', name: '愿者上钩', behavior: 'ambush', useKind: 'active', fields: [amount('troopLoss', '损失兵', 4)], effect: '在指定格子设下一支伏兵，每个格子同时只能有一支。触发时固定失去{troopLoss}兵，不与步兵、弓兵、骑兵产生克制。设在己方城池任意格子时，非己方攻打该城会先触发伏兵，再按交战规则计算。已经开打后再到的攻城部队也会触发。设在非己方城池核心时，只有从该城派出的部队会触发，守军不受影响', conditionParts: [{ text: '消耗2兵，不区分兵种，优先从主城人数最多的兵种扣除' }, { text: '指定一个格子' }] },
  { id: 'boats', name: '破釜沉舟', behavior: 'boats', useKind: 'active', fields: [amount('foodLoss', '扣除粮', 1000), millis('durationMs', '持续毫秒', 60000), rate('damageMultiplier', '伤害倍率', 2)], effect: '下一次结算主城和直辖城粮食-{foodLoss}，粮可以扣成负数；{秒}内无增援伤害×{damageMultiplier}，不能被增援。生效期内部队不能作为援军或进入混战', conditionParts: [] },
];

const BY_ID = new Map(BEHAVIORS.map((row) => [row.id, row]));
const BY_DEFAULT_NAME = new Map(BEHAVIORS.map((row) => [row.name, row]));

export function behaviorIdOf(raw) {
  const text = String(raw || '');
  if (!text) return '';
  if (BY_ID.has(text)) return text;
  const legacy = BY_DEFAULT_NAME.get(text);
  return legacy ? legacy.id : '';
}

export function behaviorSchemas(names) {
  const overrides = names && typeof names === 'object' ? names : {};
  return BEHAVIORS.map((row) => {
    const copy = structuredClone(row);
    const custom = String(overrides[row.id] ?? '').trim();
    if (custom) copy.name = custom;
    return copy;
  });
}

export function normalizeBehaviorNames(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  if (!source) return { ok: false, error: '行为名称格式不对' };
  const next = {};
  for (const [key, value] of Object.entries(source)) {
    if (!BY_ID.has(key)) return { ok: false, error: `行为编号 ${key} 不存在` };
    const name = String(value ?? '').trim();
    if (!name || [...name].length > 16) return { ok: false, error: `行为 ${key} 的名称须为 1 到 16 个字` };
    if (name !== BY_ID.get(key).name) next[key] = name;
  }
  return { ok: true, names: next };
}

export function readBehaviorNames(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const next = {};
  for (const [key, value] of Object.entries(source)) {
    if (!BY_ID.has(key)) continue;
    const name = String(value ?? '').trim();
    if (!name || [...name].length > 16 || name === BY_ID.get(key).name) continue;
    next[key] = name;
  }
  return next;
}

export function behaviorDef(behavior) {
  const id = behaviorIdOf(behavior);
  return id ? BY_ID.get(id) : null;
}

export function behaviorUseKind(behavior) {
  const def = behaviorDef(behavior);
  return def ? def.useKind : '';
}

function intParam(raw, min, max) {
  if (typeof raw === 'string' && raw.trim() === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  const rounded = Math.round(n);
  if (rounded < min || rounded > max) return null;
  return rounded;
}

export function normalizeSkillParams(behavior, params, where) {
  const label = `${where}`;
  const name = String(behavior || '');
  if (!name) return { ok: true, params: {} };
  const def = behaviorDef(name);
  if (!def) return { ok: false, error: `${label}的行为「${name}」不存在` };
  const source = params && typeof params === 'object' ? params : {};
  const next = {};
  for (const field of def.fields) {
    if (!(field.key in source)) return { ok: false, error: `${label}缺少 ${field.key}` };
    if (field.kind === 'bool') {
      if (typeof source[field.key] !== 'boolean') return { ok: false, error: `${label}的 ${field.key} 须为布尔` };
      next[field.key] = source[field.key];
      continue;
    }
    const value = intParam(source[field.key], field.min, field.max);
    if (value === null) return { ok: false, error: `${label}的 ${field.key} 超出范围` };
    next[field.key] = value;
  }
  return { ok: true, params: next };
}

export function skillParams(skill) {
  const def = behaviorDef(skill && skill.behavior);
  if (!def) return {};
  const source = skill.params && typeof skill.params === 'object' ? skill.params : {};
  const next = {};
  for (const field of def.fields) {
    if (field.kind === 'bool') {
      next[field.key] = typeof source[field.key] === 'boolean' ? source[field.key] : field.default;
    } else {
      const value = intParam(source[field.key], field.min, field.max);
      next[field.key] = value === null ? field.default : value;
    }
  }
  return next;
}

function secondsText(ms) {
  const rounded = Math.round((Number(ms) || 0) / 100) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function describeSkill(skill) {
  const def = behaviorDef(skill && skill.behavior);
  if (!def) return { effect: '', condition: '' };
  const params = skillParams(skill);
  const fill = (template) => String(template || '').replace(/\{([^}]+)\}/g, (_, key) => (
    key === '秒' ? `${secondsText(params.durationMs)}秒` : String(params[key] ?? '')
  ));
  const parts = [];
  for (const part of def.conditionParts || []) {
    if (part.when && params[part.when] !== true) continue;
    parts.push(part.text);
  }
  return { effect: fill(def.effect), condition: parts.join('；') };
}

const GAIN = /(?:获得|和|、)(\d+)(点荣誉|兵|粮食|粮|金币|钱)/g;

function gainsOf(effect) {
  const rows = [];
  for (const match of String(effect || '').matchAll(GAIN)) {
    rows.push({ amount: Math.round(Number(match[1]) || 0), token: match[2] });
  }
  return rows.filter((row) => row.amount > 0);
}

function defaultParams(def) {
  const params = {};
  for (const field of def.fields) params[field.key] = field.default;
  return params;
}

function putClamped(def, params, key, value) {
  const field = def.fields.find((item) => item.key === key);
  if (!field || field.kind !== 'int') return;
  const parsed = intParam(value, field.min, field.max);
  params[key] = parsed === null ? field.default : parsed;
}

export function migrateLegacySkill(row) {
  const source = row && typeof row === 'object' ? { ...row } : {};
  const id = behaviorIdOf(source.behavior);
  const known = source.behavior === '' || !!id;
  if (known) {
    let changed = source.effect !== undefined || source.condition !== undefined || source.successRate !== undefined;
    if (id && source.behavior !== id) {
      source.behavior = id;
      changed = true;
    }
    delete source.effect;
    delete source.condition;
    delete source.successRate;
    return { skill: source, changed };
  }
  const def = behaviorDef(source.name);
  const params = def ? defaultParams(def) : {};
  if (def) {
    const gains = gainsOf(source.effect);
    const take = (token) => {
      const hit = gains.find((item) => item.token === token || (token === '钱' && item.token === '金币') || (token === '粮' && item.token === '粮食'));
      return hit ? hit.amount : null;
    };
    if ('food' in params) {
      const food = take('粮');
      if (food != null) putClamped(def, params, 'food', food);
    }
    if ('money' in params) {
      const money = take('钱');
      if (money != null) putClamped(def, params, 'money', money);
    }
    if ('troops' in params) {
      const troops = take('兵');
      if (troops != null) putClamped(def, params, 'troops', troops);
    }
    if ('honor' in params) {
      const honor = take('点荣誉');
      if (honor != null) putClamped(def, params, 'honor', honor);
    }
    if (def.id === 'extort') {
      const match = String(source.effect || '').match(/(\d+(?:\.\d+)?)\s*%/);
      if (match) putClamped(def, params, 'taxPercent', Math.round(Number(match[1])));
    }
    if (def.id === 'boats') {
      const match = String(source.effect || '').match(/粮食-(\d+)/);
      if (match) putClamped(def, params, 'foodLoss', Math.round(Number(match[1])));
    }
    if (def.id === 'dagger') {
      const rate = Math.round(Number(source.successRate));
      if (Number.isFinite(rate)) putClamped(def, params, 'successRate', rate);
    }
  }
  delete source.effect;
  delete source.condition;
  delete source.successRate;
  source.behavior = def ? def.id : '';
  source.params = params;
  return { skill: source, changed: true };
}

export function firstSkillWithBehavior(skills, behavior) {
  const id = behaviorIdOf(behavior);
  if (!id) return null;
  return (Array.isArray(skills) ? skills : []).find((row) => row && behaviorIdOf(row.behavior) === id) || null;
}

export function foodYieldMultiplier(percent) {
  return 1 + (Number(percent) || 0) / 100;
}

export function cutMultiplier(percent) {
  return Math.max(0, 1 - (Number(percent) || 0) / 100);
}

export function boostMultiplier(percent) {
  return 1 + (Number(percent) || 0) / 100;
}

export function speedTimeScale(percent) {
  const value = Number(percent) || 0;
  if (value <= 0) return 1;
  return 1 / (1 + value / 100);
}

export function moveTimeScale(multiplier) {
  const value = Number(multiplier) || 1;
  return 1 / value;
}

export function raidHonorCost(base, reduction) {
  return Math.max(0, (Number(base) || 0) - (Number(reduction) || 0));
}

export function raidRate(base, multiplier) {
  return Math.min(100, (Number(base) || 0) * (Number(multiplier) || 0));
}

export function slowPercent(percent) {
  return Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
}
