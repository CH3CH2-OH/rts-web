/** 机器人行为树的门槛和权重。后台「机器人」页改这一份，决策时按节点读取。 */

function num(key, label, min, max, fallback, hint) {
  return { key, label, min, max, fallback, hint };
}

/** 树的结构和每个输入框。叶子上的 fields 会写进配置。 */
export function botTree() {
  return [
    {
      id: 'daily',
      title: '每天决策',
      hint: '天数结算之后跑一次。下面每条目标先看自己做不做得成；做得成的才打分，取得分最高的一条，再发出指令。',
      fields: [
        num('maxActions', '每天最多指令', 1, 8, 3, '出征、建造、招兵、结盟、叛乱加在一起，同一天不超过这个数'),
      ],
      children: [
        {
          id: 'survive',
          title: '保命',
          hint: '粮不够养指定天数时，这一支的分数就是权重。它高于别的目标时，先停招兵、召回，不把最后的资源拿去扩张或叛乱。',
          fields: [
            num('weight', '权重', 0, 100, 100, '越高越优先于屯田、招兵和扩张'),
            num('foodDays', '粮不足天数', 0, 30, 1, '现存的粮养不了这么多天时，保命才成立'),
          ],
        },
        {
          id: 'stockpile',
          title: '屯田',
          hint: '有空建筑位并且钱够盖时，这一支的分数就是权重。',
          fields: [
            num('weight', '权重', 0, 100, 40, '高于扩张权重时，会先盖建筑再出征'),
          ],
        },
        {
          id: 'recruit',
          title: '招兵',
          hint: '再招一批兵之后，粮仍够养指定天数，这一支才成立，分数就是权重。',
          fields: [
            num('weight', '权重', 0, 100, 55, '和屯田、扩张一起比'),
            num('foodDaysAfter', '招完仍要养的天数', 0, 30, 2, '招完兵后粮养不到这么多天，这一支失败'),
          ],
        },
        {
          id: 'expand',
          title: '扩张',
          hint: '可出征兵力够，并且留下守军后粮仍够养指定天数，才打最近、最弱的邻城。分数就是权重。',
          fields: [
            num('weight', '权重', 0, 100, 70, '高于屯田和招兵时，条件一够就出征'),
            num('minTroops', '最低出征兵力', 0, 99999, 30, '可出征兵力低于这个数，扩张失败'),
            num('garrisonMin', '守军下限', 0, 99999, 10, '出征后城里至少留这么多兵'),
            num('foodDaysAfter', '出征后仍要养的天数', 0, 30, 2, '留下守军后粮养不到这么多天，扩张失败'),
          ],
        },
        {
          id: 'alliance',
          title: '结盟',
          hint: '求盟是自己去当内阁，纳盟是自己当领主。因素加分减分之后过了门槛，才拿这个分数去和保命、扩张比。双方都想当领主，或都想当内阁，这单不做。',
          children: [
            {
              id: 'seek',
              title: '求盟',
              hint: '申请成为对方内阁，或接受对方的邀请。对方明显更强、离胜利更近、和自己接壤，才加分。正在互打、自己还有附庸、对方抽兵很勤，就减分。',
              fields: [
                num('threshold', '门槛', 0, 100, 60, '因素合计低于这个数，不申请，也不接受邀请'),
                num('strength', '实力差', 0, 100, 30, '对方城、兵、荣誉明显强过自己时加上'),
                num('victory', '对方胜面', 0, 100, 20, '对方比自己更可能先达成胜利时加上。领主获胜，内阁同胜'),
                num('border', '边境', 0, 100, 20, '和自己接壤，而且挨着正在打自己的一方时加上'),
                num('skill', '领主技能', 0, 100, 10, '对方技能覆盖内阁时加上'),
                num('seat', '空位', 0, 100, 15, '对方内阁还有空位时加上'),
                num('hostility', '敌意', 0, 100, 50, '正在互打、行军对着对方或刚夺过城时减去'),
                num('vassals', '自己的附庸', 0, 100, 40, '自己名下还有附庸时减去。他们会改挂到对方名下'),
                num('conscript', '被征调', 0, 100, 25, '对方多线开战、会抽走自己的兵时减去'),
              ],
            },
            {
              id: 'take',
              title: '纳盟',
              hint: '邀请对方成为内阁，或接受对方的申请。自己更强、对方接壤而且兵能被征调，才加分。远的、弱的、正在交战的不过门槛。',
              fields: [
                num('threshold', '门槛', 0, 100, 60, '因素合计低于这个数，不邀请，也不接受申请'),
                num('strength', '实力差', 0, 100, 25, '自己比对方强，而且对方值得占一个席位时加上'),
                num('victory', '同胜', 0, 100, 15, '自己赢的时候愿意把同胜分给对方时加上'),
                num('border', '边境', 0, 100, 20, '接壤、挡得住侧翼时加上'),
                num('conscript', '可征调', 0, 100, 25, '自己正在开战、对方兵多时加上'),
                num('seat', '空位', 0, 100, 20, '把所剩不多的席位留给强邻时加上；弱的、远的不加'),
                num('hostility', '敌意', 0, 100, 50, '正在互打或刚夺过城时减去'),
              ],
            },
            {
              id: 'promote',
              title: '附庸转内阁',
              hint: '已经是附庸时，税越重、领主越可能先赢，越想转成内阁。领主打得越凶越不想转。领主这边看听从和助战记录，过了同意门槛才把税降成 0。席位已满时服务器会拒绝。',
              fields: [
                num('askThreshold', '申请门槛', 0, 100, 50, '附庸这一侧的因素合计低于这个数，不申请转内阁'),
                num('tax', '税', 0, 100, 25, '每天被抽的钱粮越重，申请分越高'),
                num('lordVictory', '领主胜面', 0, 100, 20, '领主越可能先获胜，越想转。转成内阁后领主获胜会同胜'),
                num('conscript', '被征调', 0, 100, 20, '领主征调越勤，申请分越低'),
                num('lordThreshold', '同意门槛', 0, 100, 50, '领主这一侧低于这个数，就拒绝'),
                num('record', '听从和助战', 0, 100, 15, '听从、助战记录越高，领主越愿意同意'),
              ],
            },
          ],
        },
        {
          id: 'rebel',
          title: '叛乱',
          hint: '只有已经是内阁或附庸时才出现。离开分减去留下分，过了门槛，并且付得起领主当前这一级的叛乱代价，才断开这一层。付完之后粮还要养得住。正在驰援的部队一叛就会改成攻方，所以这条会压低离开分。',
          fields: [
            num('threshold', '门槛', 0, 100, 65, '离开分减留下分，低于这个数就继续留下'),
            num('foodDaysAfter', '叛完仍要养的天数', 0, 30, 2, '付完代价后粮养不到这么多天，不叛'),
            num('rejoinBlockDays', '不再求盟天数', 0, 30, 3, '叛离这位领主之后，这么多天内不再向他求盟'),
            num('conscript', '征调', 0, 100, 35, '正在被征调，或守军快被收走时，离开分加上'),
            num('tax', '税', 0, 100, 25, '附庸税已经盖过留下来的好处时，离开分加上。内阁税为 0，不加'),
            num('lordCollapse', '领主胜面垮掉', 0, 100, 30, '领主城、兵、荣誉在垮时，离开分加上'),
            num('ownLead', '自己更接近胜利', 0, 100, 15, '自己比领主更接近胜利，同时兵被抽走时，离开分加上'),
            num('priceWindow', '代价还付得起', 0, 100, 20, '领主正在提升叛乱等级，这一级付得起、下一级可能付不起时加上'),
            num('stayVictory', '领主会先赢', 0, 100, 35, '内阁而且领主明显会先达成胜利时，留下分加上'),
            num('staySkill', '领主技能', 0, 100, 10, '领主技能还覆盖着自己，招兵、建造或伏兵用得上时，留下分加上'),
            num('stayRelief', '驰援在路上', 0, 100, 30, '有驰援还没落地时，留下分加上'),
          ],
        },
      ],
    },
  ];
}

function walk(nodes, visit) {
  for (const node of nodes) {
    visit(node);
    if (node.children) walk(node.children, visit);
  }
}

const PLAN_UNITS = new Set(['infantry', 'archer', 'cavalry']);

export function defaultBotPlanConfig() {
  return {
    surviveFoodDays: 1,
    probeTroops: 3,
    probeUnit: 'infantry',
    minMarkets: 1,
    minBarracks: 1,
    fieldKeep: 0,
    allowChip: 1,
    switchHopeless: 1,
    watchOtherBattles: 1,
    abortMaxRatio: 1,
    abortHopelessFight: 1,
    expeditionLine: 0,
    probeStep: 3,
    chipMinAttackerLeft: 0,
    chipDefenderDrop: 0,
    rejectedTtlDays: 0,
    garrisonRatioPct: 0,
    foodNetBuffer: 0,
    enableSchemeIntel: 0,
    maxProbeTimes: 2,
    switchMargin: 8,
    memoryDays: 6,
    moodDays: 3,
  };
}

function readPlanInt(raw, key, min, max) {
  if (raw == null || raw === '') return undefined;
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

function planFieldLabel(key) {
  return {
    surviveFoodDays: '保命粮不足天数',
    probeTroops: '试探兵力',
    minMarkets: '最少坊市',
    minBarracks: '最少步兵营',
    fieldKeep: '盖田留兵',
    allowChip: '打不下但能削守军时允许消耗进攻',
    switchHopeless: '硬城换邻城',
    watchOtherBattles: '别人交战时更新守军',
    abortMaxRatio: '吃到最大倍数就召回',
    abortHopelessFight: '交战中打不下也削不动就召回',
    expeditionLine: '出征兵力线（0 为不设额外门槛）',
    probeStep: '未知情报试探的固定加兵步长',
    chipMinAttackerLeft: '磨血时我方最少剩余兵',
    chipDefenderDrop: '守军至少被削掉的数量',
    rejectedTtlDays: '拒攻缓存过期天数（0 为不重试）',
    garrisonRatioPct: '守城留兵占己方总兵百分比（0 用固定留兵）',
    foodNetBuffer: '出征后净粮安全垫天数（0 只按天数判断）',
    enableSchemeIntel: '允许派情报计谋侦察未知目标（0 关闭，仍靠出兵探路）',
    maxProbeTimes: '同一座城连续试探上限',
    switchMargin: '换焦点所需的分数差额',
    memoryDays: '外交记忆持续天数',
    moodDays: '临场倾向持续天数',
  }[key] || key;
}

export function readBotPlanConfig(raw) {
  const fallback = defaultBotPlanConfig();
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const next = { ...fallback };
  const ints = [
    ['surviveFoodDays', 0, 30],
    ['probeTroops', 1, 99999],
    ['minMarkets', 0, 8],
    ['minBarracks', 0, 8],
    ['fieldKeep', 0, 99999],
    ['allowChip', 0, 1],
    ['switchHopeless', 0, 1],
    ['watchOtherBattles', 0, 1],
    ['abortMaxRatio', 0, 1],
    ['abortHopelessFight', 0, 1],
    ['expeditionLine', 0, 99999],
    ['probeStep', 1, 99999],
    ['chipMinAttackerLeft', 0, 99999],
    ['chipDefenderDrop', 0, 99999],
    ['rejectedTtlDays', 0, 30],
    ['garrisonRatioPct', 0, 90],
    ['foodNetBuffer', 0, 30],
    ['enableSchemeIntel', 0, 1],
    ['maxProbeTimes', 1, 8],
    ['switchMargin', 0, 40],
    ['memoryDays', 1, 30],
    ['moodDays', 1, 10],
  ];
  for (const [key, min, max] of ints) {
    if (source[key] == null || source[key] === '') continue;
    const value = readPlanInt(source[key], key, min, max);
    if (value == null) return { ok: false, error: `计划的「${planFieldLabel(key)}」需要是 ${min}–${max} 的整数` };
    next[key] = value;
  }
  if (source.probeUnit != null && source.probeUnit !== '') {
    const unit = String(source.probeUnit);
    if (!PLAN_UNITS.has(unit)) return { ok: false, error: '计划的「试探兵种」需要是步兵、弓兵或骑兵' };
    next.probeUnit = unit;
  }
  return { ok: true, config: next };
}

export function defaultBotConfig() {
  const config = {};
  walk(botTree(), (node) => {
    if (!node.fields) return;
    const row = {};
    for (const field of node.fields) row[field.key] = field.fallback;
    config[node.id] = row;
  });
  config.plan = defaultBotPlanConfig();
  config.styles = defaultBotStyles();
  config.break = defaultBotBreakConfig();
  config.late = defaultBotLateConfig();
  return config;
}

export function defaultBotLateConfig() {
  return { allowAlly: 1, allowSplit: 1, seekRate: 5 };
}

export function readBotLateConfig(raw) {
  const fallback = defaultBotLateConfig();
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const next = { ...fallback };
  const fields = [
    ['allowAlly', '可结盟'],
    ['allowSplit', '可分工'],
  ];
  for (const [key, label] of fields) {
    if (source[key] == null || source[key] === '') continue;
    const value = readPlanInt(source[key], key, 0, 1);
    if (value == null) return { ok: false, error: `结盟的「${label}」需要是 0 或 1` };
    next[key] = value;
  }
  if (source.seekRate != null && source.seekRate !== '') {
    const value = readPlanInt(source.seekRate, 'seekRate', 0, 100);
    if (value == null) return { ok: false, error: '未结盟时寻求结盟概率需要是 0 到 100 的整数' };
    next.seekRate = value;
  }
  return { ok: true, config: next };
}

export function defaultBotBreakConfig() {
  return {
    threshold: 0,
    food: 40,
    money: 20,
    attack: 35,
    revenge: 25,
    raidRate: 15,
    ally: 40,
    caution: 20,
    cities: 25,
    hegemony: 20,
    oldTie: 15,
    moneyLine: 200,
    cityCap: 4,
  };
}

function breakFieldLabel(key) {
  return {
    threshold: '阈值',
    food: '缺粮',
    money: '缺钱',
    attack: '进取',
    revenge: '记仇',
    raidRate: '劫掠比例',
    ally: '结交',
    caution: '谨慎',
    cities: '对方城多',
    hegemony: '争霸',
    oldTie: '旧交',
    moneyLine: '缺钱线',
    cityCap: '对方城数计入上限',
  }[key] || key;
}

export function readBotBreakConfig(raw) {
  const fallback = defaultBotBreakConfig();
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const next = { ...fallback };
  const ints = [
    ['threshold', 0, 100],
    ['food', 0, 100],
    ['money', 0, 100],
    ['attack', 0, 100],
    ['revenge', 0, 100],
    ['raidRate', 0, 100],
    ['ally', 0, 100],
    ['caution', 0, 100],
    ['cities', 0, 100],
    ['hegemony', 0, 100],
    ['oldTie', 0, 100],
    ['moneyLine', 0, 99999],
    ['cityCap', 1, 12],
  ];
  for (const [key, min, max] of ints) {
    if (source[key] == null || source[key] === '') continue;
    const value = readPlanInt(source[key], key, min, max);
    if (value == null) return { ok: false, error: `主城破城的「${breakFieldLabel(key)}」需要是 ${min}–${max} 的整数` };
    next[key] = value;
  }
  return { ok: true, config: next };
}

const STYLE_KEYS = ['attack', 'farm', 'ally', 'scheme', 'caution'];
const STYLE_IDS = ['aggressive', 'steady', 'diplomatic'];

export function defaultBotStyles() {
  return {
    aggressive: { attack: 80, farm: 35, ally: 30, scheme: 45, caution: 25 },
    steady: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 },
    diplomatic: { attack: 45, farm: 50, ally: 85, scheme: 40, caution: 55 },
  };
}

export function readBotStyle(raw) {
  const id = String(raw || '');
  if (id === 'aggressive' || id === 'steady' || id === 'diplomatic') return { ok: true, style: id };
  if (!id) return { ok: true, style: 'steady' };
  return { ok: false, error: '风格需要是进取、求稳或结交' };
}

function readBotStyles(raw) {
  const next = defaultBotStyles();
  if (raw == null) return { ok: true, styles: next };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: '风格配置格式不对' };
  for (const id of STYLE_IDS) {
    const row = raw[id];
    if (row == null) continue;
    if (typeof row !== 'object' || Array.isArray(row)) return { ok: false, error: '风格配置格式不对' };
    for (const key of STYLE_KEYS) {
      if (row[key] == null || row[key] === '') continue;
      const value = readPlanInt(row[key], key, 0, 100);
      if (value == null) return { ok: false, error: `风格的「${key}」需要是 0–100 的整数` };
      next[id][key] = value;
    }
  }
  return { ok: true, styles: next };
}

function readField(raw, field) {
  if (raw == null || raw === '') return field.fallback;
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || n < field.min || n > field.max) return null;
  return n;
}

export function normalizeBotConfig(body) {
  if (body == null) return { ok: true, config: defaultBotConfig() };
  const source = body.config && typeof body.config === 'object' ? body.config : body;
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    return { ok: false, error: '机器人配置格式不对' };
  }
  const config = {};
  let error = '';
  walk(botTree(), (node) => {
    if (!node.fields || error) return;
    const raw = source[node.id];
    if (raw != null && (typeof raw !== 'object' || Array.isArray(raw))) {
      error = `${node.title}的配置格式不对`;
      return;
    }
    const row = {};
    for (const field of node.fields) {
      const value = readField(raw && raw[field.key], field);
      if (value == null) {
        error = `${node.title}的「${field.label}」需要是 ${field.min}–${field.max} 的整数`;
        return;
      }
      row[field.key] = value;
    }
    config[node.id] = row;
  });
  if (error) return { ok: false, error };
  const plan = readBotPlanConfig(source.plan);
  if (!plan.ok) return plan;
  config.plan = plan.config;
  const styles = readBotStyles(source.styles);
  if (!styles.ok) return styles;
  config.styles = styles.styles;
  const br = readBotBreakConfig(source.break);
  if (!br.ok) return br;
  config.break = br.config;
  const late = readBotLateConfig(source.late);
  if (!late.ok) return late;
  config.late = late.config;
  const goals = ['survive', 'stockpile', 'recruit', 'expand'];
  if (goals.every((id) => config[id].weight === 0)) {
    return { ok: false, error: '保命、屯田、招兵、扩张的权重不能全是 0' };
  }
  return { ok: true, config };
}
