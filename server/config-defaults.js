/**
 * 管理后台可配置项的「默认值 + 归一化」定义
 *
 * 这里只放数据结构和默认值，不放服务器业务逻辑：
 *   - 后台真正生效的配置存在 SQLite 的 game_rules / buildings / maps 表里，
 *     服务启动时读出来放进运行期变量 config.applied，运行中由「应用配置」直接替换，
 *     不需要改这份文件、也不需要重启。
 *   - 本文件里的 DEFAULT_* 仅作为「库里没有记录时」的兜底，运行时不会被修改。
 */

import {
  clampActionCost,
  clampBreedLimit,
  clampProgressDays,
  DEFAULT_BREED_DAYS,
  DEFAULT_BREED_LIMIT,
  DEFAULT_GROWTH_DAYS,
  emptyActionCost,
} from './npc.js';
import { UNIT_TYPES } from './unitTypes.js';

export const VICTORY_MODES = ['honor', 'survival', 'timeout', 'blood'];

// 玩家四种资源：钱 / 粮 / 兵 / 荣誉（荣誉作为声望/积分，一般不作为建造消耗）
export const RESOURCE_KINDS = [
  { key: 'money', name: '钱' },
  { key: 'food', name: '粮' },
  { key: 'troops', name: '兵' },
  { key: 'honor', name: '荣誉' },
];

// 建筑产出类型：钱 / 粮 / 兵 + 幕府的计谋（计谋不是常规资源，按"可用计谋"计数）
export const PRODUCE_KINDS = [
  { key: 'money', name: '钱' },
  { key: 'food', name: '粮' },
  { key: 'troops', name: '兵' },
  { key: 'stratagem', name: '计谋' },
  { key: 'none', name: '无产出' },
];

// 幕府技能：随游戏规则保存时逐项勾选是否出现在「计谋」面板
export const SHOGUNATE_SKILLS = Object.freeze([
  Object.freeze({ key: 'fire', name: '放火' }),
  Object.freeze({ key: 'incite', name: '策反' }),
  Object.freeze({ key: 'steal', name: '盗窃' }),
  Object.freeze({ key: 'intel', name: '情报' }),
  Object.freeze({ key: 'block', name: '阻断' }),
  Object.freeze({ key: 'publicity', name: '宣传' }),
]);

// 交易可用的资源类型（后台可逐项开关；默认全部开启）
export const TRADE_KINDS = [
  { key: 'money', name: '钱' },
  { key: 'food', name: '粮' },
  { key: 'troops', name: '兵' },
  { key: 'honor', name: '荣誉' },
  { key: 'premium', name: '元宝' },
  { key: 'captive', name: '俘虏' },
];

const DEFAULT_TRADE_KINDS = Object.freeze({
  money: true,
  food: true,
  troops: true,
  honor: true,
  premium: true,
  captive: true,
});

// 附庸事务消耗可用货币：钱 / 粮 / 兵 / 元宝 / 荣誉（每项独立填数量，0 = 不消耗该项）
export const COST_KINDS = Object.freeze([
  Object.freeze({ key: 'money', name: '钱' }),
  Object.freeze({ key: 'food', name: '粮' }),
  Object.freeze({ key: 'troops', name: '兵' }),
  Object.freeze({ key: 'premium', name: '元宝' }),
  Object.freeze({ key: 'honor', name: '荣誉' }),
]);

function emptyVassalCost() {
  return { money: 0, food: 0, troops: 0, premium: 0, honor: 0 };
}

/** 叛乱代价最多能提升到的等级。0 = 领主不能提升。 */
export const REBEL_PRICE_CAP = 10;
export const DEFENSE_LEVEL_CAP = 10;

function rebelPriceLevel(rebelMoney, upgradeMoney) {
  return Object.freeze({
    rebel: Object.freeze({ ...emptyVassalCost(), money: rebelMoney }),
    upgrade: Object.freeze({ ...emptyVassalCost(), money: upgradeMoney }),
  });
}

// 盗窃可选的「偷取种类」：钱 / 粮；后台可逐项勾选，执行时从中随机取一种
export const SCHEME_KINDS = Object.freeze(['money', 'food']);

// 幕府计谋的默认参数。每个技能独立消耗、冷却和成功率，后台「游戏规则」可改。
export const DEFAULT_SCHEME_CONFIG = Object.freeze({
  block: Object.freeze({
    // 开启阻断时支付一次，之后每进入新的一天再支付一次；资源不足自动关闭
    cost: Object.freeze({ ...emptyVassalCost(), money: 20 }),
    cooldownMs: 0, // 真实毫秒。0 = 不冷却
    durationMs: 0, // 真实毫秒。0 = 没有持续时间，保持开启直到手动关闭或资源不足
  }),
  intel: Object.freeze({
    cost: Object.freeze({ ...emptyVassalCost(), money: 10 }),
    cooldownMs: 20000, // 真实毫秒。0 = 不冷却。默认相当于旧规则 2 天且一天 10 秒
    durationMs: 0, // 真实毫秒。0 = 没有持续时间
  }),
  steal: Object.freeze({
    cost: Object.freeze({ ...emptyVassalCost(), money: 30 }),
    cooldownMs: 20000,
    durationMs: 0,
    successRate: 65,
    percent: 20, // 偷取目标当前钱 / 粮的百分比（0-100，后台可改）
    kinds: Object.freeze(['money', 'food']),
  }),
  incite: Object.freeze({
    cost: Object.freeze({ ...emptyVassalCost(), money: 40 }),
    cooldownMs: 30000, // 默认相当于旧规则 3 天且一天 10 秒
    durationMs: 0,
    successRate: 50,
    amount: 5,
  }),
  fire: Object.freeze({
    cost: Object.freeze({ ...emptyVassalCost(), money: 50 }),
    cooldownMs: 30000,
    durationMs: 0,
    successRate: 60,
  }),
  publicity: Object.freeze({
    cost: Object.freeze(emptyVassalCost()),
    cooldownMs: 20000, // 宣传读条，真实毫秒。0 = 不冷却。默认相当于旧规则 2 天且一天 10 秒
    honor: 5, // 使用时立即获得的荣誉
  }),
});

export const DEFAULT_CONFIG = Object.freeze({
  roomName: '默认房间', // 房间名称（后台「房间管理」展示，大厅也用这个名字）
  capacity: 12, // 玩家座位数（1-12）
  countdownSeconds: 3, // 开局倒计时（1-30 秒）
  roundSeconds: 0, // 单局时长（0 = 不限时，最长 600 秒；本游戏默认不限时）
  startMoney: 100, // 开局初始钱（0-9999）
  startFood: 60, // 开局初始粮（0-9999）
  startTroops: 20, // 开局初始兵（0-9999）
  startHonor: 0, // 开局初始荣誉（0-9999）
  buildingLimit: 8, // 每个玩家的建筑总数上限（0 = 不限，最长 50）
  familyMax: 12, // 每位玩家本局最多持有的家族成员（抽卡与抚养合计，1-99）
  captiveMax: 12, // 每位玩家同时关押的俘虏上限（0 = 不能俘虏，最长 99）
  maxConcurrentBuilds: 2, // 最大施工量：每人最多同时施工的建筑数（1-20）
  marchMsPerTile: 1000, // 城外移动速度：进攻时不在出发城领地内的格子，每格毫秒（1-60000）
  marchInsideMsPerTile: 1000, // 城内移动速度：进攻时在自己的城、内阁成员的城，以及内阁成员所在领主的城里；返程和召回整段也用，每格毫秒（1-60000）
  ownCityMarchBonusPercent: 0, // 旧的己方城池移速加成。没有单独的城内速度时，仍按这个百分比从移动速度折算
  battleLossMs: 1000, // 交战折损速度：双方每隔这么多毫秒各减 1 兵，直到一方归零（1-60000，默认 1000）
  battleLossTiers: Object.freeze([]), // 折损加速梯度：{ troops, percent }。人数较多的一方超过 troops 时折损加快 percent%
  battleDamageLevels: Object.freeze([]), // 伤害梯度：{ times, multiplier }，按填写顺序保留。times、multiplier 可以是小数。人数较多的一方超过较少一方的 times 倍时，人数较多的一方造成 multiplier 倍伤害
  // 城防默认 1 级，后台可加到 10 级。每一级各自有升级消耗、修复消耗和可抵消兵力。0 级没有城防。
  // repairCost 是旧规则的共用修复消耗；等级上没有 repairCost 时仍用它。
  cityDefense: Object.freeze({
    levels: Object.freeze([
      Object.freeze({
        level: 1,
        absorb: 5,
        cost: Object.freeze({ ...emptyVassalCost(), money: 100 }),
        repairCost: Object.freeze({ ...emptyVassalCost(), money: 50 }),
      }),
    ]),
    repairCost: Object.freeze({ ...emptyVassalCost(), money: 50 }),
  }),
  // 堡垒：非核心领地格上的可抵消兵力。建造和修复只扣钱。兵力 0 表示不能建造。修复冷却按每座堡垒单独计算，0 表示不冷却。
  fortress: Object.freeze({ buildMoney: 100, absorb: 10, repairMoney: 50, repairCooldownMs: 6000 }),
  // 农庄：非核心空地建造。防御力只在被劫掠时当兵打，不克制、不耗粮。完好时给所属城池粮产量加成。
  farm: Object.freeze({
    buildMoney: 100,
    defense: 10,
    foodBonusPercent: 10,
    repairMoney: 50,
    repairCooldownMs: 0,
    plunder: Object.freeze({ money: 0, food: 20 }),
  }),
  // 市场：规则同农庄，加成打在所属城池的钱产量上。
  market: Object.freeze({
    buildMoney: 100,
    defense: 10,
    moneyBonusPercent: 10,
    repairMoney: 50,
    repairCooldownMs: 0,
    plunder: Object.freeze({ money: 20, food: 0 }),
  }),
  minDailyMoney: 0, // 每座有主城每天的钱底数（没有建筑也发，建筑产出另加；无主和弃城后不发，0 = 不发底数，0-9999）
  minDailyFood: 0, // 每座有主城每天的粮底数（没有建筑也发，建筑产出另加；无主和弃城后不发，0 = 不发底数，0-9999）
  troopFoodPerDay: 1, // 每名兵每日消耗的粮（0 = 不消耗，0-99）：粮不足时按剩余粮裁减兵员
  // 人物属性每点影响（相对 10 点，0-100）。政治影响粮产出，商业影响钱产出，军事影响粮耗和招兵时间
  traitPoliticsPercent: 1,
  traitCommercePercent: 1,
  traitMilitaryPercent: 1,
  daySeconds: 10, // 产出周期（游戏内一天多少秒，1-600）：服务端对局时钟按它推进，每天结算一次产出
  // 招兵（城池面板按城招兵，不再作为商店商品）：每人价格 / 招兵时长
  recruitPayKind: 'money', // 结算货币：money / food / troops / premium / honor；创建新规则时默认「钱」
  recruitPrice: 1, // 每招 1 人花费的结算货币（1-99999），显示为「钱/人」等
  recruitCooldownMs: 10000, // 每个兵的倒计时（毫秒，0 = 马上入账）。默认 10000，相当于旧规则「1 天」且一天 10 秒
  transportCooldownMs: 10000, // 运输冷却：同一座源城两次运输之间的最小间隔（真实毫秒，0 = 不冷却）。默认 10000，相当于旧规则「1 天」且一天 10 秒
  capitalMoveCooldownMs: 10000, // 迁都耗时（真实毫秒，0 = 马上完成）。进行中不能再次迁都
  tradeDeliveryMs: 10000, // 玩家交易达成后，服务器保管双方提供物、再交给对方的真实毫秒。0 = 达成后立即交付。协商本身不限时
  cityDecayPercent: 0, // 副城收益衰减：每多一座城，衰减区内的城再加这个百分比（0-100，0 = 不衰减）
  cityDecayFrom: 4, // 从第几座城开始衰减（2-99）。默认 4：主城和前 2 座副城不衰减
  // 附庸税率范围：按「对钱 / 对粮」两个税种各自配置区间（0-100）
  vassalTaxMoneyMin: 0, // 对钱税率下限
  vassalTaxMoneyMax: 100, // 对钱税率上限
  vassalTaxFoodMin: 0, // 对粮税率下限
  vassalTaxFoodMax: 100, // 对粮税率上限
  cabinetMax: 3, // 每位宗主的内阁人数上限（0-99，0 = 不能设置内阁）
  cabinetApplyCooldownSeconds: 30, // 附庸申请内阁被领主拒绝后，再次申请前要等的秒数（0-600，0 = 拒绝后可立刻再申请）。同意不进入冷却
  vassalDecisionSeconds: 15, // 征召倒计时：附庸必须在这么多秒内领命或抗命，超时按全量领命（1-600）
  conscriptMarchSeconds: 60, // 附庸就绪后，宗主必须在这么多秒内出征，超时取消这次征召（1-600）
  conscriptCooldownSeconds: 30, // 就绪征召超时取消后，再次征召同一附庸前要等的秒数（0-600，0 表示不冷却）
  reliefRejectSeconds: 30, // 附庸或内阁拒绝驰援后，领主再次向此人发起前要等的秒数（1-600）
  reliefDispatchSeconds: 30, // 同意驰援后，驰援面板倒计时；到时强制派出全部可出守军和驻扎部队（1-600）
  aidRejectSeconds: 30, // 领主或内阁拒绝求援后，求援方再次向此人发起前要等的秒数（1-600）
  aidDispatchSeconds: 30, // 同意求援后，驰援面板倒计时；到时强制派出全部可出守军和驻扎部队（1-600）
  vassalRequestCooldownSeconds: 30, // 向同一玩家邀请内阁或申请内阁后，再次发起同一种请求前要等的秒数（0-600，0 表示不冷却）。其他玩家不受影响
  // 旧版单一税率范围：仅用于读取旧规则时拆成钱 / 粮两组
  vassalTaxMin: 0,
  vassalTaxMax: 100,
  // 无主城池：本局没有分配到玩家的 1 级城。每套方案写明初始建筑、数量和每种兵的数量。只有一套时每座城都用它；有多套时等概率抽一套
  neutralCity: Object.freeze({
    plans: Object.freeze([]),
  }),
  depriveCost: Object.freeze({ ...emptyVassalCost(), money: 100 }), // 宗主「剥夺」附庸身份的消耗（五种货币各自填数量，0 = 不消耗）
  defyCost: Object.freeze({ ...emptyVassalCost(), money: 50 }), // 附庸「抗命」不驰援的消耗
  rebelCost: Object.freeze({ ...emptyVassalCost(), money: 150 }), // 旧字段：等于附庸叛乱代价 0 级，保存时由等级表写回
  cabinetRebelCost: Object.freeze({ ...emptyVassalCost(), money: 150 }), // 旧字段：等于内阁叛乱代价 0 级
  // 下标就是等级。默认只有 0 级；1 级起同时有叛乱消耗和领主升级消耗
  rebelPriceMax: 0,
  rebelPriceLevels: Object.freeze([
    rebelPriceLevel(150, 0),
  ]),
  cabinetRebelPriceMax: 0,
  cabinetRebelPriceLevels: Object.freeze([
    rebelPriceLevel(150, 0),
  ]),
  raidPercent: 40, // 与劫掠钱百分比相同，留给仍读取单一百分比的旧逻辑
  raidMoneyPercent: 40, // 战胜后劫掠：扣被攻打那一座城钱的百分比（0-100，默认 40）
  raidFoodPercent: 40, // 战胜后劫掠：扣被攻打那一座城粮的百分比（0-100，默认 40）
  raidDemolishInnerBuildings: false, // 劫掠时是否拆除这座城已经建成和正在建造的城内建筑。默认不拆
  raidDemolishOuterBuildings: false, // 劫掠时是否拆除这座城城外的农庄、市场、堡垒。默认不拆
  raidDemolishBuildings: false, // 旧开关：城内和城外一起拆。只有这份旧值、没有两个新开关时，两边都沿用它
  raidHonorCost: 10, // 劫掠消耗攻方荣誉（0-9999，默认 10）。0 表示不消耗荣誉
  seizeGarrisonSeconds: 30, // 城破提示弹出后的处置倒计时（1-600 秒，默认 30）。到时未选择则占领且不驻军，并关闭城破提示和留守兵数窗口
  occupationShieldDays: 1, // 占领空城、占领玩家副城，或打下玩家主城并收为附庸后的保护，按游戏日计算（0-30，默认 1）。0 表示不保护
  settleCountdownMs: 30000, // 占领全部最高等级城池后、进入结算前的胜利倒计时（0-600000 毫秒，默认 30000）。客户端按秒显示。倒计时期间玩家仍可操作。0 表示立刻结算
  victoryCountdownCutoffMs: 0, // 从本局开局起的真实时间（0-604800000 毫秒，默认 0）。达到后同一势力占领全部最高等级城池时不再开胜利倒计时，直接进入结算。0 表示不关闭
  enfeoffReward: Object.freeze(emptyVassalCost()), // 发起分封的领主获得的奖励；五项全 0 = 没有奖励
  // NPC 结婚、离婚、繁衍：全员共用，不按单个 NPC 配置
  npcMarryCost: Object.freeze(emptyVassalCost()),
  npcDivorceCost: Object.freeze(emptyVassalCost()),
  npcBreedCost: Object.freeze(emptyVassalCost()),
  // 抽卡与家族进度：原先写在 NPC 名单里，现随游戏规则保存，创建房间时写入快照
  npcBreedDays: DEFAULT_BREED_DAYS, // 繁衍所需游戏内天数（1-30）
  npcGrowthDays: DEFAULT_GROWTH_DAYS, // 后代出生后到成年的游戏内天数（1-30）
  npcBreedLimit: DEFAULT_BREED_LIMIT, // 每个家族成员本局最多开始繁衍的次数（0 = 不能繁衍）
  npcDrawCost: Object.freeze(emptyActionCost()), // 抽卡消耗，五项全 0 = 免费
  // 幕府五技能参数：消耗（五种货币）、冷却天数、成功率、数量、盗窃可偷种类
  scheme: DEFAULT_SCHEME_CONFIG,
  tradeKinds: DEFAULT_TRADE_KINDS, // 交易允许的资源类型，后台可逐项开关
  // 空位机器人。fillEmpty 为真时，开局用机器人补空位，人数不超过 count，也不超过还空着的座位。schemeId 指向后台机器人方案。
  bots: Object.freeze({
    fillEmpty: false,
    count: 0,
    schemeId: 'default',
  }),
  victoryMode: 'honor', // 胜利条件：honor 荣誉达标 / survival 一方独存 / timeout 时间结算 / blood 血战到底（不自动结束）
  victoryHonor: 200, // 荣誉目标（victoryMode = honor 时生效，1-9999）
});

export const DEFAULT_BUILDINGS = Object.freeze([
  Object.freeze({
    id: 'field',
    name: '田地',
    costMoney: 30,
    costFood: 0,
    costTroops: 0,
    costHonor: 0,
    buildSeconds: 8,
    produce: 'food',
    output: 5,
    maxCount: 4,
    cancelLoss: 20,
    enabled: true,
    note: '产粮：每回合产出粮食，兵营与其它建筑的粮草来源。',
  }),
  Object.freeze({
    id: 'market',
    name: '坊市',
    costMoney: 50,
    costFood: 10,
    costTroops: 0,
    costHonor: 0,
    buildSeconds: 12,
    produce: 'money',
    output: 8,
    maxCount: 2,
    cancelLoss: 20,
    enabled: true,
    note: '产钱：每回合产出钱，建造与扩军的主要货币来源。',
  }),
  Object.freeze({
    id: 'barracks',
    name: '步兵营',
    costMoney: 60,
    costFood: 20,
    costTroops: 0,
    costHonor: 0,
    buildSeconds: 15,
    produce: 'none',
    output: 0,
    maxCount: 3,
    cancelLoss: 20,
    // 每座已建成兵营降低每日每兵粮耗的百分比；多座兵营相加，最高 100%
    upkeepReduce: 10,
    // 每座已建成兵营给士兵移动速度的百分比加成；多座兵营相加。作用在城内、城外和返程的基础速度上
    marchSpeedBonus: 0,
    // 每座已建成兵营缩短默认招兵时间的百分比；多座兵营相加。军事和 NPC 仍在这之后生效
    recruitTimeBonus: 0,
    enabled: true,
    note: '不产兵：降低这座城步兵的每日粮耗，加快步兵移动，并缩短步兵的招兵时间。多座叠加，单项最高 100%。',
  }),
  Object.freeze({
    id: 'archerBarracks',
    name: '弓兵营',
    costMoney: 60,
    costFood: 20,
    costTroops: 0,
    costHonor: 0,
    buildSeconds: 15,
    produce: 'none',
    output: 0,
    maxCount: 3,
    cancelLoss: 20,
    upkeepReduce: 10,
    marchSpeedBonus: 0,
    recruitTimeBonus: 0,
    enabled: true,
    note: '不产兵：建成后才能招弓兵。降低这座城弓兵的粮耗，加快弓兵移动，并缩短弓兵的招兵时间。',
  }),
  Object.freeze({
    id: 'cavalryBarracks',
    name: '骑兵营',
    costMoney: 60,
    costFood: 20,
    costTroops: 0,
    costHonor: 0,
    buildSeconds: 15,
    produce: 'none',
    output: 0,
    maxCount: 3,
    cancelLoss: 20,
    upkeepReduce: 10,
    marchSpeedBonus: 0,
    recruitTimeBonus: 0,
    enabled: true,
    note: '不产兵：建成后才能招骑兵。降低这座城骑兵的粮耗，加快骑兵移动，并缩短骑兵的招兵时间。',
  }),
  Object.freeze({
    id: 'shogunate',
    name: '幕府',
    costMoney: 80,
    costFood: 20,
    costTroops: 0,
    costHonor: 0,
    buildSeconds: 18,
    produce: 'stratagem',
    output: 1,
    maxCount: 8,
    cancelLoss: 20,
    enabled: true,
    skills: Object.freeze(['fire', 'incite', 'steal', 'intel', 'block', 'publicity']),
    note: '出计谋：每回合产出一张可用计谋，计谋在使用时消耗。',
  }),
]);

export function clampInt(value, min, max, fallback) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** 保留指定位小数后再夹到区间里。空值或非数字用 fallback。 */
export function clampDecimal(value, min, max, fallback, digits = 1) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  const scale = 10 ** digits;
  const rounded = Math.round(n * scale) / scale;
  return Math.min(max, Math.max(min, rounded));
}

/** 归一化交易类型开关：缺省项按默认开启 */
function normalizeTradeKinds(input, base) {
  const src = input && typeof input === 'object' ? input : {};
  const fb = base && typeof base === 'object' ? base : DEFAULT_TRADE_KINDS;
  const out = {};
  for (const kind of TRADE_KINDS) {
    out[kind.key] = src[kind.key] === undefined ? fb[kind.key] !== false : Boolean(src[kind.key]);
  }
  return out;
}

/** 归一化一项附庸事务消耗：兼容旧版单个「钱」字段（xxxCostMoney） */
function normalizeVassalCost(input, legacyMoney, base, fallback) {
  const src = input && typeof input === 'object' ? input : {};
  const fb = base && typeof base === 'object' ? base : fallback;
  const fbCost = fallback && typeof fallback === 'object' ? fallback : emptyVassalCost();
  const out = emptyVassalCost();
  for (const kind of COST_KINDS) {
    const key = kind.key;
    let raw = src[key];
    if (raw === undefined && key === 'money') raw = legacyMoney;
    if (raw === undefined || raw === null || raw === '') raw = fb[key];
    if (raw === undefined || raw === null || raw === '') raw = fbCost[key];
    out[key] = clampInt(raw, 0, 9999, fbCost[key] || 0);
  }
  return out;
}

/** 每格行军毫秒。已保存的毫秒优先；旧的「秒/格」乘 1000。 */
function marchMsPerTileOf(src, base) {
  const read = (row) => {
    if (!row || typeof row !== 'object') return null;
    if (row.marchMsPerTile !== undefined && row.marchMsPerTile !== null && row.marchMsPerTile !== '') {
      return clampInt(row.marchMsPerTile, 1, 60000, DEFAULT_CONFIG.marchMsPerTile);
    }
    if (row.marchSecondsPerTile !== undefined && row.marchSecondsPerTile !== null && row.marchSecondsPerTile !== '') {
      return clampInt(Math.round(Number(row.marchSecondsPerTile) * 1000), 1, 60000, DEFAULT_CONFIG.marchMsPerTile);
    }
    return null;
  };
  const fromSrc = read(src);
  if (fromSrc !== null) return fromSrc;
  const fromBase = read(base);
  if (fromBase !== null) return fromBase;
  return DEFAULT_CONFIG.marchMsPerTile;
}

/** 城内每格毫秒。已写明的城内速度优先；旧规则只有加成百分比时，按城外速度折算。 */
function marchInsideMsPerTileOf(src, outsideMs, base) {
  const outside = Math.max(1, Math.round(Number(outsideMs) || DEFAULT_CONFIG.marchMsPerTile));
  const read = (row) => {
    if (!row || typeof row !== 'object') return null;
    if (row.marchInsideMsPerTile !== undefined && row.marchInsideMsPerTile !== null && row.marchInsideMsPerTile !== '') {
      return clampInt(row.marchInsideMsPerTile, 1, 60000, outside);
    }
    if (row.ownCityMarchBonusPercent !== undefined && row.ownCityMarchBonusPercent !== null && row.ownCityMarchBonusPercent !== '') {
      const bonus = clampInt(row.ownCityMarchBonusPercent, 0, 300, 0);
      if (bonus > 0) return clampInt(Math.round(outside / (1 + bonus / 100)), 1, 60000, outside);
    }
    return null;
  };
  const fromSrc = read(src);
  if (fromSrc !== null) return fromSrc;
  const fromBase = read(base);
  if (fromBase !== null) return fromBase;
  return outside;
}

const BATTLE_LOSS_TIER_CAP = 8;

/** 折损加速梯度。percent 是在基础折损速度上加快的比例，20 表示加快 20%。人数相同的只留后一档。 */
export function normalizeBattleLossTiers(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  for (const row of list) {
    if (!row || typeof row !== 'object') continue;
    const troops = clampInt(row.troops, 0, 999999, 0);
    const percent = clampInt(row.percent, 0, 900, 0);
    const same = out.findIndex((item) => item.troops === troops);
    const next = { troops, percent };
    if (same >= 0) out[same] = next;
    else if (out.length < BATTLE_LOSS_TIER_CAP) out.push(next);
  }
  out.sort((a, b) => a.troops - b.troops);
  return out;
}

/** 伤害梯度。times 是兵力超过倍数，multiplier 是这一档的伤害倍数。按填写顺序保留，不合并、不重排。两者都保留两位小数。 */
export function normalizeBattleDamageLevels(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  for (const row of list) {
    if (!row || typeof row !== 'object') continue;
    const times = damageRatioDecimal(row.times, 0.01, 99);
    if (times === null) continue;
    const missing = row.multiplier === undefined || row.multiplier === null;
    const multiplier = missing ? times : clampDecimal(row.multiplier, 0, 99, 0, 2);
    // 原伤害是 1 个兵，伤害倍数必须是整数，避免打出 0.5、1.5 个兵。
    if (!Number.isInteger(multiplier)) continue;
    if (out.length < BATTLE_LOSS_TIER_CAP) out.push({ times, multiplier });
  }
  return out;
}

/** 人数倍数：两位小数，小于 0.01 或大于 99 的档丢掉，不收成整数。 */
function damageRatioDecimal(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const rounded = Math.round(n * 100) / 100;
  if (rounded < min || rounded > max) return null;
  return rounded;
}

/** 折损间隔毫秒。已保存的毫秒优先；旧的「秒/人」乘 1000。 */
function battleLossMsOf(src, base) {
  const read = (row) => {
    if (!row || typeof row !== 'object') return null;
    if (row.battleLossMs !== undefined && row.battleLossMs !== null && row.battleLossMs !== '') {
      return clampInt(row.battleLossMs, 1, 60000, DEFAULT_CONFIG.battleLossMs);
    }
    if (row.battleLossSeconds !== undefined && row.battleLossSeconds !== null && row.battleLossSeconds !== '') {
      return clampInt(Math.round(Number(row.battleLossSeconds) * 1000), 1, 60000, DEFAULT_CONFIG.battleLossMs);
    }
    return null;
  };
  const fromSrc = read(src);
  if (fromSrc !== null) return fromSrc;
  const fromBase = read(base);
  if (fromBase !== null) return fromBase;
  return DEFAULT_CONFIG.battleLossMs;
}

/** 招兵倒计时上限：旧规则最多 365 天，且一天最长 600 秒 */
const RECRUIT_COOLDOWN_MS_MAX = 365 * 600 * 1000;

/**
 * 计谋冷却毫秒。已保存的毫秒优先；旧规则只有游戏天数或秒数时，按这一天多少秒换算。
 * 0 = 不冷却。
 */
export function schemeCooldownMsOf(src, base, daySeconds, defaultMs) {
  const dayLen = Math.max(1, Number(daySeconds) || DEFAULT_CONFIG.daySeconds);
  const fallback = clampInt(defaultMs, 0, RECRUIT_COOLDOWN_MS_MAX, 0);
  const read = (row) => {
    if (!row || typeof row !== 'object') return null;
    if (row.cooldownMs !== undefined && row.cooldownMs !== null && row.cooldownMs !== '') {
      return clampInt(row.cooldownMs, 0, RECRUIT_COOLDOWN_MS_MAX, fallback);
    }
    if (row.cooldownDays !== undefined && row.cooldownDays !== null && row.cooldownDays !== '') {
      return clampInt(
        Math.round(Number(row.cooldownDays) * dayLen * 1000),
        0,
        RECRUIT_COOLDOWN_MS_MAX,
        fallback,
      );
    }
    if (row.cooldownSeconds !== undefined && row.cooldownSeconds !== null && row.cooldownSeconds !== '') {
      return clampInt(
        Math.round(Number(row.cooldownSeconds) * 1000),
        0,
        RECRUIT_COOLDOWN_MS_MAX,
        fallback,
      );
    }
    return null;
  };
  const fromSrc = read(src);
  if (fromSrc !== null) return fromSrc;
  const fromBase = read(base);
  if (fromBase !== null) return fromBase;
  return fallback;
}

/** 计谋持续时间毫秒。0 = 没有持续时间。已保存的毫秒优先。 */
export function schemeDurationMsOf(src, base, defaultMs = 0) {
  const fallback = clampInt(defaultMs, 0, RECRUIT_COOLDOWN_MS_MAX, 0);
  const read = (row) => {
    if (!row || typeof row !== 'object') return null;
    if (row.durationMs !== undefined && row.durationMs !== null && row.durationMs !== '') {
      return clampInt(row.durationMs, 0, RECRUIT_COOLDOWN_MS_MAX, fallback);
    }
    return null;
  };
  const fromSrc = read(src);
  if (fromSrc !== null) return fromSrc;
  const fromBase = read(base);
  if (fromBase !== null) return fromBase;
  return fallback;
}

/** 宣传冷却毫秒。规则与其他计谋相同，缺省 20000。 */
export function publicityCooldownMsOf(src, base, daySeconds) {
  return schemeCooldownMsOf(src, base, daySeconds, DEFAULT_SCHEME_CONFIG.publicity.cooldownMs);
}

/**
 * 每个兵的倒计时毫秒。已保存的毫秒优先；旧的「游戏天数 / 秒」按这一天多少秒换算。
 * 0 = 马上入账。
 */
function recruitCooldownMsOf(src, base, daySeconds) {
  const dayLen = Math.max(1, Number(daySeconds) || DEFAULT_CONFIG.daySeconds);
  const read = (row) => {
    if (!row || typeof row !== 'object') return null;
    if (row.recruitCooldownMs !== undefined && row.recruitCooldownMs !== null && row.recruitCooldownMs !== '') {
      return clampInt(row.recruitCooldownMs, 0, RECRUIT_COOLDOWN_MS_MAX, DEFAULT_CONFIG.recruitCooldownMs);
    }
    if (row.recruitCooldownDays !== undefined && row.recruitCooldownDays !== null && row.recruitCooldownDays !== '') {
      return clampInt(
        Math.round(Number(row.recruitCooldownDays) * dayLen * 1000),
        0,
        RECRUIT_COOLDOWN_MS_MAX,
        DEFAULT_CONFIG.recruitCooldownMs,
      );
    }
    if (row.recruitCooldownSeconds !== undefined && row.recruitCooldownSeconds !== null && row.recruitCooldownSeconds !== '') {
      return clampInt(
        Math.round(Number(row.recruitCooldownSeconds) * 1000),
        0,
        RECRUIT_COOLDOWN_MS_MAX,
        DEFAULT_CONFIG.recruitCooldownMs,
      );
    }
    return null;
  };
  const fromSrc = read(src);
  if (fromSrc !== null) return fromSrc;
  const fromBase = read(base);
  if (fromBase !== null) return fromBase;
  return DEFAULT_CONFIG.recruitCooldownMs;
}

/**
 * 运输冷却毫秒。已保存的毫秒优先；旧的「游戏天数 / 秒」按这一天多少秒换算。
 * 0 = 不冷却。
 */
function transportCooldownMsOf(src, base, daySeconds) {
  const dayLen = Math.max(1, Number(daySeconds) || DEFAULT_CONFIG.daySeconds);
  const read = (row) => {
    if (!row || typeof row !== 'object') return null;
    if (row.transportCooldownMs !== undefined && row.transportCooldownMs !== null && row.transportCooldownMs !== '') {
      return clampInt(row.transportCooldownMs, 0, RECRUIT_COOLDOWN_MS_MAX, DEFAULT_CONFIG.transportCooldownMs);
    }
    if (row.transportCooldownDays !== undefined && row.transportCooldownDays !== null && row.transportCooldownDays !== '') {
      return clampInt(
        Math.round(Number(row.transportCooldownDays) * dayLen * 1000),
        0,
        RECRUIT_COOLDOWN_MS_MAX,
        DEFAULT_CONFIG.transportCooldownMs,
      );
    }
    if (row.transportCooldownSeconds !== undefined && row.transportCooldownSeconds !== null && row.transportCooldownSeconds !== '') {
      return clampInt(
        Math.round(Number(row.transportCooldownSeconds) * 1000),
        0,
        RECRUIT_COOLDOWN_MS_MAX,
        DEFAULT_CONFIG.transportCooldownMs,
      );
    }
    return null;
  };
  const fromSrc = read(src);
  if (fromSrc !== null) return fromSrc;
  const fromBase = read(base);
  if (fromBase !== null) return fromBase;
  return DEFAULT_CONFIG.transportCooldownMs;
}

function capitalMoveCooldownMsOf(src, base) {
  const row = src && typeof src === 'object' ? src : {};
  const fallback = base && typeof base === 'object' ? base : {};
  if (row.capitalMoveCooldownMs !== undefined && row.capitalMoveCooldownMs !== null && row.capitalMoveCooldownMs !== '') {
    return clampInt(row.capitalMoveCooldownMs, 0, RECRUIT_COOLDOWN_MS_MAX, DEFAULT_CONFIG.capitalMoveCooldownMs);
  }
  if (fallback.capitalMoveCooldownMs !== undefined && fallback.capitalMoveCooldownMs !== null && fallback.capitalMoveCooldownMs !== '') {
    return clampInt(fallback.capitalMoveCooldownMs, 0, RECRUIT_COOLDOWN_MS_MAX, DEFAULT_CONFIG.capitalMoveCooldownMs);
  }
  return DEFAULT_CONFIG.capitalMoveCooldownMs;
}

/** 归一化幕府五技能配置：始终输出完整对象，未知技能字段忽略。冷却一律写成毫秒。 */
export function normalizeSchemeConfig(input, base, daySeconds = DEFAULT_CONFIG.daySeconds) {
  const src = input && typeof input === 'object' ? input : {};
  const baseRaw = base && typeof base === 'object' ? base : {};
  const fallback = { ...DEFAULT_SCHEME_CONFIG, ...baseRaw };
  const fbBlock = { ...DEFAULT_SCHEME_CONFIG.block, ...(fallback.block || {}) };
  const fbIntel = { ...DEFAULT_SCHEME_CONFIG.intel, ...(fallback.intel || {}) };
  const fbSteal = { ...DEFAULT_SCHEME_CONFIG.steal, ...(fallback.steal || {}) };
  const fbIncite = { ...DEFAULT_SCHEME_CONFIG.incite, ...(fallback.incite || {}) };
  const fbFire = { ...DEFAULT_SCHEME_CONFIG.fire, ...(fallback.fire || {}) };
  const fbPublicity = { ...DEFAULT_SCHEME_CONFIG.publicity, ...(fallback.publicity || {}) };
  const blockSrc = src.block && typeof src.block === 'object' ? src.block : {};
  const intelSrc = src.intel && typeof src.intel === 'object' ? src.intel : {};
  const stealSrc = src.steal && typeof src.steal === 'object' ? src.steal : {};
  const inciteSrc = src.incite && typeof src.incite === 'object' ? src.incite : {};
  const fireSrc = src.fire && typeof src.fire === 'object' ? src.fire : {};
  const publicitySrc = src.publicity && typeof src.publicity === 'object' ? src.publicity : {};
  const baseBlock = baseRaw.block && typeof baseRaw.block === 'object' ? baseRaw.block : {};
  const baseIntel = baseRaw.intel && typeof baseRaw.intel === 'object' ? baseRaw.intel : {};
  const baseSteal = baseRaw.steal && typeof baseRaw.steal === 'object' ? baseRaw.steal : {};
  const baseIncite = baseRaw.incite && typeof baseRaw.incite === 'object' ? baseRaw.incite : {};
  const baseFire = baseRaw.fire && typeof baseRaw.fire === 'object' ? baseRaw.fire : {};
  const basePublicity = baseRaw.publicity && typeof baseRaw.publicity === 'object' ? baseRaw.publicity : {};

  const stealKinds = (Array.isArray(stealSrc.kinds) ? stealSrc.kinds : fbSteal.kinds || [])
    .filter((key) => SCHEME_KINDS.includes(key));
  return {
    block: {
      cost: normalizeVassalCost(blockSrc.cost, undefined, fbBlock.cost, DEFAULT_SCHEME_CONFIG.block.cost),
      cooldownMs: schemeCooldownMsOf(blockSrc, baseBlock, daySeconds, DEFAULT_SCHEME_CONFIG.block.cooldownMs),
      durationMs: schemeDurationMsOf(blockSrc, baseBlock, DEFAULT_SCHEME_CONFIG.block.durationMs),
    },
    intel: {
      cost: normalizeVassalCost(intelSrc.cost, undefined, fbIntel.cost, DEFAULT_SCHEME_CONFIG.intel.cost),
      cooldownMs: schemeCooldownMsOf(intelSrc, baseIntel, daySeconds, DEFAULT_SCHEME_CONFIG.intel.cooldownMs),
      durationMs: schemeDurationMsOf(intelSrc, baseIntel, DEFAULT_SCHEME_CONFIG.intel.durationMs),
    },
    steal: {
      cost: normalizeVassalCost(stealSrc.cost, undefined, fbSteal.cost, DEFAULT_SCHEME_CONFIG.steal.cost),
      cooldownMs: schemeCooldownMsOf(stealSrc, baseSteal, daySeconds, DEFAULT_SCHEME_CONFIG.steal.cooldownMs),
      durationMs: schemeDurationMsOf(stealSrc, baseSteal, DEFAULT_SCHEME_CONFIG.steal.durationMs),
      successRate: clampInt(stealSrc.successRate ?? fbSteal.successRate, 0, 100, fbSteal.successRate),
      // 旧配置里的 amount 是固定数量，迁移时按同名百分比读取，避免丢配置
      percent: clampInt(stealSrc.percent ?? stealSrc.amount ?? fbSteal.percent, 0, 100, fbSteal.percent),
      kinds: stealKinds.length ? [...new Set(stealKinds)] : [...DEFAULT_SCHEME_CONFIG.steal.kinds],
    },
    incite: {
      cost: normalizeVassalCost(inciteSrc.cost, undefined, fbIncite.cost, DEFAULT_SCHEME_CONFIG.incite.cost),
      cooldownMs: schemeCooldownMsOf(inciteSrc, baseIncite, daySeconds, DEFAULT_SCHEME_CONFIG.incite.cooldownMs),
      durationMs: schemeDurationMsOf(inciteSrc, baseIncite, DEFAULT_SCHEME_CONFIG.incite.durationMs),
      successRate: clampInt(inciteSrc.successRate ?? fbIncite.successRate, 0, 100, fbIncite.successRate),
      amount: clampInt(inciteSrc.amount ?? fbIncite.amount, 0, 9999, fbIncite.amount),
    },
    fire: {
      cost: normalizeVassalCost(fireSrc.cost, undefined, fbFire.cost, DEFAULT_SCHEME_CONFIG.fire.cost),
      cooldownMs: schemeCooldownMsOf(fireSrc, baseFire, daySeconds, DEFAULT_SCHEME_CONFIG.fire.cooldownMs),
      durationMs: schemeDurationMsOf(fireSrc, baseFire, DEFAULT_SCHEME_CONFIG.fire.durationMs),
      successRate: clampInt(fireSrc.successRate ?? fbFire.successRate, 0, 100, fbFire.successRate),
    },
    publicity: {
      cost: normalizeVassalCost(publicitySrc.cost, undefined, fbPublicity.cost, DEFAULT_SCHEME_CONFIG.publicity.cost),
      cooldownMs: publicityCooldownMsOf(publicitySrc, basePublicity, daySeconds),
      honor: clampInt(publicitySrc.honor ?? fbPublicity.honor, 0, 9999, DEFAULT_SCHEME_CONFIG.publicity.honor),
    },
  };
}

function normalizeNeutralIdList(list, validIds) {
  const out = [];
  const seen = new Set();
  for (const entry of Array.isArray(list) ? list : []) {
    const id = String(entry && typeof entry === 'object' ? entry.id : entry || '');
    if (!validIds.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function normalizeNeutralBuildings(list, validIds) {
  const buildings = [];
  const seen = new Set();
  for (const entry of Array.isArray(list) ? list : []) {
    const id = String(entry && typeof entry === 'object' ? entry.id : entry || '');
    if (!validIds.has(id) || seen.has(id)) continue;
    const count = clampInt(entry && typeof entry === 'object' ? entry.count : 1, 0, 99, 0);
    if (count <= 0) continue;
    seen.add(id);
    buildings.push({ id, count });
  }
  return buildings;
}

/** 旧的固定配置或随机初始化，收成一套写明建筑和兵种的方案。 */
function legacyNeutralPlans(src) {
  if (src.mode === 'random') {
    return [{
      buildings: normalizeNeutralIdList(src.randomBuildings, new Set(DEFAULT_BUILDINGS.map((item) => item.id)))
        .map((id) => ({ id, count: 1 })),
      units: unitsFromLegacyTroop(
        (Array.isArray(src.randomTroopTypes) ? src.randomTroopTypes : []).find((id) => UNIT_TYPES.includes(id)) || 'infantry',
        src.randomTroopCount,
      ),
    }];
  }
  if (src.troops != null || Array.isArray(src.buildings) || src.mode === 'fixed') {
    return [{
      buildings: src.buildings,
      units: unitsFromLegacyTroop('infantry', src.troops),
    }];
  }
  return null;
}

function unitsFromLegacyTroop(type, count) {
  const units = { infantry: 0, archer: 0, cavalry: 0 };
  const troopType = UNIT_TYPES.includes(type) ? type : 'infantry';
  units[troopType] = clampInt(count, 0, 9999, 0);
  return units;
}

function normalizeNeutralUnits(row) {
  const src = row && typeof row === 'object' ? row : {};
  if (src.units && typeof src.units === 'object') {
    const units = { infantry: 0, archer: 0, cavalry: 0 };
    for (const type of UNIT_TYPES) units[type] = clampInt(src.units[type], 0, 9999, 0);
    return units;
  }
  return unitsFromLegacyTroop(src.troopType, src.troops);
}

/** 归一化「无主 1 级城池」方案。每套方案是初始建筑、建筑数量，以及每种兵的数量。 */
function normalizeNeutralCity(input, fallback) {
  const src = input && typeof input === 'object' ? input : null;
  const fb = fallback && typeof fallback === 'object' ? fallback : {};
  const validIds = new Set(DEFAULT_BUILDINGS.map((item) => item.id));
  const raw = src
    ? (Array.isArray(src.plans) ? src.plans : (legacyNeutralPlans(src) || []))
    : (Array.isArray(fb.plans) ? fb.plans : (legacyNeutralPlans(fb) || []));
  const used = new Set();
  const plans = [];
  for (const entry of raw.slice(0, 20)) {
    const row = entry && typeof entry === 'object' ? entry : {};
    let id = String(row.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
    if (!id || used.has(id)) id = `plan-${plans.length + 1}`;
    while (used.has(id)) id = `plan-${plans.length + 1}-${used.size}`;
    used.add(id);
    plans.push({
      id,
      buildings: normalizeNeutralBuildings(row.buildings, validIds),
      units: normalizeNeutralUnits(row),
    });
  }
  return { plans };
}

function normalizeDefenseLevel(src, level, fallback, sharedRepair) {
  const row = src && typeof src === 'object' ? src : {};
  const fb = fallback && typeof fallback === 'object' ? fallback : {};
  const fbCost = fb.cost || emptyVassalCost();
  const shared = sharedRepair && typeof sharedRepair === 'object' ? sharedRepair : null;
  const fbRepair = (fb.repairCost && typeof fb.repairCost === 'object')
    ? fb.repairCost
    : (shared || emptyVassalCost());
  const ownRepair = row.repairCost && typeof row.repairCost === 'object' ? row.repairCost : null;
  return {
    level,
    absorb: clampInt(row.absorb ?? fb.absorb, 0, 9999, fb.absorb ?? 0),
    cost: normalizeVassalCost(row.cost, row.money, fbCost, fbCost),
    repairCost: normalizeVassalCost(ownRepair || shared, null, fbRepair, fbRepair),
  };
}

/** 城防等级表。至少 1 级，最多 10 级。每一级各自保留升级消耗和修复消耗。旧规则只有一份修复消耗时，各级都沿用它。 */
function normalizeCityDefense(src, fallback) {
  const raw = src && typeof src === 'object' ? src : {};
  const fb = fallback && typeof fallback === 'object' ? fallback : DEFAULT_CONFIG.cityDefense;
  const fbRows = Array.isArray(fb.levels) && fb.levels.length ? fb.levels : DEFAULT_CONFIG.cityDefense.levels;
  const rows = Array.isArray(raw.levels) ? raw.levels : fbRows;
  const count = Math.max(1, Math.min(DEFENSE_LEVEL_CAP, rows.length || 1));
  const sharedRepair = normalizeVassalCost(
    raw.repairCost,
    raw.repairMoney,
    fb.repairCost || DEFAULT_CONFIG.cityDefense.repairCost,
    DEFAULT_CONFIG.cityDefense.repairCost,
  );
  const levels = [];
  for (let index = 0; index < count; index += 1) {
    const level = index + 1;
    const found = rows.find((item) => item && Number(item.level) === level) || rows[index] || {};
    const fbRow = fbRows.find((item) => item && Number(item.level) === level) || {};
    levels.push(normalizeDefenseLevel(found, level, fbRow, sharedRepair));
  }
  return {
    levels,
    repairCost: levels[0] && levels[0].repairCost ? { ...levels[0].repairCost } : sharedRepair,
  };
}

function normalizeReward(src, fallback) {
  const raw = src && typeof src === 'object' ? src : {};
  const fb = fallback && typeof fallback === 'object' ? fallback : {};
  const num = (key, max, fbValue) => clampInt(raw[key] ?? fb[key], 0, max, fbValue);
  return {
    money: num('money', 99999, fb.money ?? 0),
    food: num('food', 99999, fb.food ?? 0),
  };
}

function normalizeEstatePlunder(reward, bonusKey) {
  const row = reward && typeof reward === 'object' ? { ...reward } : { money: 0, food: 0 };
  if (bonusKey === 'foodBonusPercent') row.money = 0;
  if (bonusKey === 'moneyBonusPercent') row.food = 0;
  return row;
}

function normalizeEstate(src, fallback, bonusKey) {
  const raw = src && typeof src === 'object' ? src : {};
  const fb = fallback && typeof fallback === 'object' ? fallback : {};
  const bonusFallback = fb[bonusKey] ?? 10;
  return {
    buildMoney: clampInt(raw.buildMoney ?? fb.buildMoney, 0, 99999, fb.buildMoney ?? 100),
    defense: clampInt(raw.defense ?? fb.defense, 0, 9999, fb.defense ?? 10),
    [bonusKey]: clampInt(raw[bonusKey] ?? fb[bonusKey], 0, 500, bonusFallback),
    repairMoney: clampInt(raw.repairMoney ?? fb.repairMoney, 0, 99999, fb.repairMoney ?? 50),
    repairCooldownMs: clampInt(raw.repairCooldownMs ?? fb.repairCooldownMs, 0, RECRUIT_COOLDOWN_MS_MAX, fb.repairCooldownMs ?? 0),
    plunder: normalizeEstatePlunder(normalizeReward(raw.plunder, fb.plunder), bonusKey),
  };
}

function normalizeFortress(src, fallback) {
  const raw = src && typeof src === 'object' ? src : {};
  const fb = fallback && typeof fallback === 'object' ? fallback : DEFAULT_CONFIG.fortress;
  return {
    buildMoney: clampInt(raw.buildMoney ?? fb.buildMoney, 0, 99999, fb.buildMoney ?? 100),
    absorb: clampInt(raw.absorb ?? fb.absorb, 0, 9999, fb.absorb ?? 10),
    repairMoney: clampInt(raw.repairMoney ?? fb.repairMoney, 0, 99999, fb.repairMoney ?? 50),
    repairCooldownMs: clampInt(raw.repairCooldownMs ?? fb.repairCooldownMs, 0, RECRUIT_COOLDOWN_MS_MAX, fb.repairCooldownMs ?? 6000),
  };
}

/**
 * 叛乱代价等级表。下标就是等级，长度是 max + 1。
 * 旧表只存 1..max 级时，把当时单独的叛乱消耗补成 0 级。
 */
function normalizeRebelPriceLevels(srcLevels, max, fallbackLevels, legacyBase, useLegacyAsLevel0) {
  const fb = Array.isArray(fallbackLevels) ? fallbackLevels : [];
  const rows = Array.isArray(srcLevels) ? srcLevels : fb;
  const oldShape = rows.length === max;
  const fbOldShape = fb.length === max;
  const levels = [];
  for (let level = 0; level <= max; level += 1) {
    const raw = oldShape
      ? (level === 0 ? { rebel: legacyBase } : rows[level - 1])
      : rows[level];
    const fbRaw = fbOldShape
      ? (level === 0 ? { rebel: legacyBase } : fb[level - 1])
      : fb[level];
    const row = raw && typeof raw === 'object' ? raw : {};
    const fbRow = fbRaw && typeof fbRaw === 'object' ? fbRaw : {};
    const rebelSource = level === 0 && useLegacyAsLevel0 ? legacyBase : row.rebel;
    levels.push({
      rebel: normalizeVassalCost(rebelSource, null, fbRow.rebel || legacyBase, emptyVassalCost()),
      upgrade: level === 0
        ? emptyVassalCost()
        : normalizeVassalCost(row.upgrade, null, fbRow.upgrade, emptyVassalCost()),
    });
  }
  return levels;
}

/** 某一级的叛乱消耗。等级表下标就是等级，0 级是还没提升时的消耗。 */
export function rebelPriceLevelCost(config, kind, level) {
  const cabinet = kind === 'cabinet';
  const source = config && typeof config === 'object' ? config : {};
  const max = Math.max(0, Math.min(
    REBEL_PRICE_CAP,
    Math.round(Number(cabinet ? source.cabinetRebelPriceMax : source.rebelPriceMax) || 0),
  ));
  const lv = Math.max(0, Math.min(max, Math.round(Number(level) || 0)));
  const levels = cabinet ? source.cabinetRebelPriceLevels : source.rebelPriceLevels;
  const row = Array.isArray(levels) ? levels[lv] : null;
  const legacy = cabinet ? source.cabinetRebelCost : source.rebelCost;
  return { ...((row && row.rebel) || legacy || emptyVassalCost()) };
}

/** 领主把叛乱代价提升到 nextLevel 要付的资源。 */
export function rebelPriceUpgradeCost(config, kind, nextLevel) {
  const cabinet = kind === 'cabinet';
  const source = config && typeof config === 'object' ? config : {};
  const levels = cabinet ? source.cabinetRebelPriceLevels : source.rebelPriceLevels;
  const row = Array.isArray(levels) ? levels[Math.round(Number(nextLevel) || 0)] : null;
  return { ...((row && row.upgrade) || emptyVassalCost()) };
}

/** 归一化房间规则：永远输出一份完整、合法的配置对象（不改动入参） */
/** 每人价格。旧规则还存着单位数量时，按价格 ÷ 数量折成每人价格。 */
function recruitPricePerPerson(src, fallbackPrice) {
  const row = src && typeof src === 'object' ? src : {};
  const price = row.recruitPrice ?? fallbackPrice;
  const stored = row.recruitAmount;
  if (stored === undefined || stored === null || stored === '') {
    return clampInt(price, 1, 99999, fallbackPrice ?? DEFAULT_CONFIG.recruitPrice);
  }
  const unit = Math.max(1, Math.round(Number(stored) || 1));
  return clampInt(Math.round(Number(price) / unit), 1, 99999, fallbackPrice ?? DEFAULT_CONFIG.recruitPrice);
}

export function normalizeConfig(input, base) {
  const baseConfig = base && typeof base === 'object' ? base : {};
  const fallback = { ...DEFAULT_CONFIG, ...baseConfig };
  const src = input && typeof input === 'object' ? input : {};
  const daySeconds = clampInt(src.daySeconds ?? fallback.daySeconds, 1, 600, fallback.daySeconds);
  const depriveCost = normalizeVassalCost(src.depriveCost, src.depriveCostMoney, fallback.depriveCost, DEFAULT_CONFIG.depriveCost);
  const defyCost = normalizeVassalCost(src.defyCost, src.defyCostMoney, fallback.defyCost, DEFAULT_CONFIG.defyCost);
  const legacyRebelCost = normalizeVassalCost(src.rebelCost, src.rebelCostMoney, fallback.rebelCost, DEFAULT_CONFIG.rebelCost);
  const legacyCabinetRebelCost = normalizeVassalCost(
    src.cabinetRebelCost,
    src.cabinetRebelCostMoney,
    fallback.cabinetRebelCost,
    DEFAULT_CONFIG.cabinetRebelCost,
  );
  const rebelPriceMax = clampInt(
    src.rebelPriceMax ?? fallback.rebelPriceMax,
    0,
    REBEL_PRICE_CAP,
    DEFAULT_CONFIG.rebelPriceMax,
  );
  const cabinetRebelPriceMax = clampInt(
    src.cabinetRebelPriceMax ?? fallback.cabinetRebelPriceMax,
    0,
    REBEL_PRICE_CAP,
    DEFAULT_CONFIG.cabinetRebelPriceMax,
  );
  const rebelPriceLevels = normalizeRebelPriceLevels(
    src.rebelPriceLevels,
    rebelPriceMax,
    fallback.rebelPriceLevels,
    legacyRebelCost,
    !Array.isArray(src.rebelPriceLevels),
  );
  const cabinetRebelPriceLevels = normalizeRebelPriceLevels(
    src.cabinetRebelPriceLevels,
    cabinetRebelPriceMax,
    fallback.cabinetRebelPriceLevels,
    legacyCabinetRebelCost,
    !Array.isArray(src.cabinetRebelPriceLevels),
  );
  const rebelCost = rebelPriceLevels[0] ? rebelPriceLevels[0].rebel : legacyRebelCost;
  const cabinetRebelCost = cabinetRebelPriceLevels[0] ? cabinetRebelPriceLevels[0].rebel : legacyCabinetRebelCost;
  const npcMarryCost = normalizeVassalCost(src.npcMarryCost, null, fallback.npcMarryCost, DEFAULT_CONFIG.npcMarryCost);
  const npcDivorceCost = normalizeVassalCost(src.npcDivorceCost, null, fallback.npcDivorceCost, DEFAULT_CONFIG.npcDivorceCost);
  const npcBreedCost = normalizeVassalCost(src.npcBreedCost, null, fallback.npcBreedCost, DEFAULT_CONFIG.npcBreedCost);
  const npcDrawCost = clampActionCost(src.npcDrawCost ?? fallback.npcDrawCost ?? DEFAULT_CONFIG.npcDrawCost);
  const enfeoffReward = normalizeVassalCost(src.enfeoffReward, null, fallback.enfeoffReward, DEFAULT_CONFIG.enfeoffReward);
  const scheme = normalizeSchemeConfig(src.scheme, fallback.scheme || DEFAULT_CONFIG.scheme, daySeconds);
  // 副城收益衰减：所有副城共用同一个每档百分比；旧规则里的逐档数组取其第一档作为每档百分比
  const legacyDecay = Array.isArray(src.cityIncomeDecay) ? src.cityIncomeDecay[0] : undefined;
  const decayFallback = fallback.cityDecayPercent ?? fallback.cityIncomeDecay?.[0] ?? 0;
  const cityDecayPercent = clampInt(src.cityDecayPercent ?? legacyDecay ?? decayFallback, 0, 100, 0);
  // 从第几座城开始衰减。缺省为 4：主城和前两座副城不衰减。主城始终不衰减，所以最小是 2
  const cityDecayFrom = clampInt(src.cityDecayFrom ?? fallback.cityDecayFrom, 2, 99, DEFAULT_CONFIG.cityDecayFrom);
  // 附庸税率范围：钱 / 粮 两个税种各自独立（下限不会高于上限）；旧规则只有一个区间时两边沿用该区间
  const legacyTaxMin = src.vassalTaxMin ?? fallback.vassalTaxMin;
  const legacyTaxMax = src.vassalTaxMax ?? fallback.vassalTaxMax;
  const vassalTaxMoneyMin = clampInt(src.vassalTaxMoneyMin ?? legacyTaxMin, 0, 100, 0);
  let vassalTaxMoneyMax = clampInt(src.vassalTaxMoneyMax ?? legacyTaxMax, 0, 100, 100);
  if (vassalTaxMoneyMax < vassalTaxMoneyMin) vassalTaxMoneyMax = vassalTaxMoneyMin;
  const vassalTaxFoodMin = clampInt(src.vassalTaxFoodMin ?? legacyTaxMin, 0, 100, 0);
  let vassalTaxFoodMax = clampInt(src.vassalTaxFoodMax ?? legacyTaxMax, 0, 100, 100);
  if (vassalTaxFoodMax < vassalTaxFoodMin) vassalTaxFoodMax = vassalTaxFoodMin;
  return {
    roomName: String(src.roomName ?? fallback.roomName ?? '默认房间').trim().slice(0, 12) || '默认房间',
    capacity: clampInt(src.capacity ?? fallback.capacity, 1, 12, fallback.capacity),
    countdownSeconds: clampInt(src.countdownSeconds ?? fallback.countdownSeconds, 1, 30, fallback.countdownSeconds),
    roundSeconds: clampInt(src.roundSeconds ?? fallback.roundSeconds, 0, 600, fallback.roundSeconds),
    startMoney: clampInt(src.startMoney ?? fallback.startMoney, 0, 9999, fallback.startMoney),
    startFood: clampInt(src.startFood ?? fallback.startFood, 0, 9999, fallback.startFood),
    startTroops: clampInt(src.startTroops ?? fallback.startTroops, 0, 9999, fallback.startTroops),
    startHonor: clampInt(src.startHonor ?? fallback.startHonor, 0, 9999, fallback.startHonor),
    buildingLimit: clampInt(src.buildingLimit ?? fallback.buildingLimit, 0, 50, fallback.buildingLimit),
    familyMax: clampInt(src.familyMax ?? fallback.familyMax, 1, 99, fallback.familyMax ?? 12),
    captiveMax: clampInt(src.captiveMax ?? fallback.captiveMax, 0, 99, fallback.captiveMax ?? 12),
    maxConcurrentBuilds: clampInt(src.maxConcurrentBuilds ?? fallback.maxConcurrentBuilds, 1, 20, fallback.maxConcurrentBuilds),
    marchMsPerTile: marchMsPerTileOf(src, baseConfig),
    marchInsideMsPerTile: marchInsideMsPerTileOf(src, marchMsPerTileOf(src, baseConfig), baseConfig),
    ownCityMarchBonusPercent: clampInt(
      src.ownCityMarchBonusPercent ?? fallback.ownCityMarchBonusPercent,
      0,
      300,
      DEFAULT_CONFIG.ownCityMarchBonusPercent,
    ),
    // 折损间隔毫秒。旧规则的秒数乘 1000，避免把「1 秒」收成 1 毫秒
    battleLossMs: battleLossMsOf(src, baseConfig),
    battleLossTiers: normalizeBattleLossTiers(
      src.battleLossTiers !== undefined ? src.battleLossTiers : fallback.battleLossTiers,
    ),
    battleDamageLevels: normalizeBattleDamageLevels(
      src.battleDamageLevels !== undefined ? src.battleDamageLevels : fallback.battleDamageLevels,
    ),
    cityDefense: normalizeCityDefense(src.cityDefense, fallback.cityDefense || DEFAULT_CONFIG.cityDefense),
    fortress: normalizeFortress(src.fortress, fallback.fortress || DEFAULT_CONFIG.fortress),
    farm: normalizeEstate(src.farm, fallback.farm || DEFAULT_CONFIG.farm, 'foodBonusPercent'),
    market: normalizeEstate(src.market, fallback.market || DEFAULT_CONFIG.market, 'moneyBonusPercent'),
    minDailyMoney: clampInt(src.minDailyMoney ?? fallback.minDailyMoney, 0, 9999, fallback.minDailyMoney),
    minDailyFood: clampInt(src.minDailyFood ?? fallback.minDailyFood, 0, 9999, fallback.minDailyFood),
    troopFoodPerDay: clampInt(src.troopFoodPerDay ?? fallback.troopFoodPerDay, 0, 9999, fallback.troopFoodPerDay),
    traitPoliticsPercent: clampInt(src.traitPoliticsPercent ?? fallback.traitPoliticsPercent, 0, 100, DEFAULT_CONFIG.traitPoliticsPercent),
    traitCommercePercent: clampInt(src.traitCommercePercent ?? fallback.traitCommercePercent, 0, 100, DEFAULT_CONFIG.traitCommercePercent),
    traitMilitaryPercent: clampInt(src.traitMilitaryPercent ?? fallback.traitMilitaryPercent, 0, 100, DEFAULT_CONFIG.traitMilitaryPercent),
    daySeconds,
    // 招兵（随游戏规则保存）：结算货币、每人价格、招兵时长
    recruitPayKind: ['money', 'food', 'troops', 'premium', 'honor'].includes(src.recruitPayKind)
      ? src.recruitPayKind
      : ['money', 'food', 'troops', 'premium', 'honor'].includes(fallback.recruitPayKind)
        ? fallback.recruitPayKind
        : DEFAULT_CONFIG.recruitPayKind,
    recruitPrice: recruitPricePerPerson(src, fallback.recruitPrice ?? DEFAULT_CONFIG.recruitPrice),
    // 每个兵的倒计时毫秒。旧规则里的游戏天数按「一天多少秒」换算，避免已有规则突然变成 1 毫秒
    recruitCooldownMs: recruitCooldownMsOf(src, baseConfig, daySeconds),
    // 运输冷却毫秒。旧规则里的游戏天数按「一天多少秒」换算，避免已有规则突然变成 1 毫秒
    transportCooldownMs: transportCooldownMsOf(src, baseConfig, daySeconds),
    capitalMoveCooldownMs: capitalMoveCooldownMsOf(src, baseConfig),
    tradeDeliveryMs: clampInt(src.tradeDeliveryMs ?? fallback.tradeDeliveryMs, 0, 219000000, DEFAULT_CONFIG.tradeDeliveryMs),
    depriveCost,
    defyCost,
    rebelCost,
    cabinetRebelCost,
    rebelPriceMax,
    rebelPriceLevels,
    cabinetRebelPriceMax,
    cabinetRebelPriceLevels,
    ...(() => {
      const pickRaidPercent = (key) => {
        if (src[key] !== undefined && src[key] !== null && src[key] !== '') return src[key];
        if (src.raidPercent !== undefined && src.raidPercent !== null && src.raidPercent !== '') return src.raidPercent;
        if (key === 'raidFoodPercent' && src.raidMoneyPercent !== undefined && src.raidMoneyPercent !== null && src.raidMoneyPercent !== '') {
          return src.raidMoneyPercent;
        }
        if (baseConfig[key] !== undefined && baseConfig[key] !== null && baseConfig[key] !== '') return baseConfig[key];
        if (baseConfig.raidPercent !== undefined && baseConfig.raidPercent !== null && baseConfig.raidPercent !== '') {
          return baseConfig.raidPercent;
        }
        if (key === 'raidFoodPercent' && baseConfig.raidMoneyPercent !== undefined && baseConfig.raidMoneyPercent !== null && baseConfig.raidMoneyPercent !== '') {
          return baseConfig.raidMoneyPercent;
        }
        return fallback[key] ?? fallback.raidPercent ?? DEFAULT_CONFIG.raidMoneyPercent;
      };
      const raidMoneyPercent = clampInt(pickRaidPercent('raidMoneyPercent'), 0, 100, DEFAULT_CONFIG.raidMoneyPercent);
      const raidFoodPercent = clampInt(pickRaidPercent('raidFoodPercent'), 0, 100, DEFAULT_CONFIG.raidFoodPercent);
      const raidFlagDefined = (obj, key) => obj && obj[key] !== undefined && obj[key] !== null && obj[key] !== '';
      const raidSplitDefined = (obj) => raidFlagDefined(obj, 'raidDemolishInnerBuildings')
        || raidFlagDefined(obj, 'raidDemolishOuterBuildings');
      const pickRaidDemolish = (key) => {
        if (raidFlagDefined(src, key)) return Boolean(src[key]);
        if (raidSplitDefined(src)) {
          if (raidFlagDefined(baseConfig, key)) return Boolean(baseConfig[key]);
          return false;
        }
        if (raidFlagDefined(src, 'raidDemolishBuildings')) return Boolean(src.raidDemolishBuildings);
        if (raidFlagDefined(baseConfig, key)) return Boolean(baseConfig[key]);
        if (!raidSplitDefined(baseConfig) && raidFlagDefined(baseConfig, 'raidDemolishBuildings')) {
          return Boolean(baseConfig.raidDemolishBuildings);
        }
        if (raidFlagDefined(fallback, key)) return fallback[key] === true;
        return fallback.raidDemolishBuildings === true;
      };
      const raidDemolishInnerBuildings = pickRaidDemolish('raidDemolishInnerBuildings');
      const raidDemolishOuterBuildings = pickRaidDemolish('raidDemolishOuterBuildings');
      return {
        raidPercent: raidMoneyPercent,
        raidMoneyPercent,
        raidFoodPercent,
        raidDemolishInnerBuildings,
        raidDemolishOuterBuildings,
        raidDemolishBuildings: raidDemolishInnerBuildings && raidDemolishOuterBuildings,
      };
    })(),
    raidHonorCost: clampInt(src.raidHonorCost ?? fallback.raidHonorCost, 0, 9999, DEFAULT_CONFIG.raidHonorCost),
    seizeGarrisonSeconds: clampInt(src.seizeGarrisonSeconds ?? fallback.seizeGarrisonSeconds, 1, 600, DEFAULT_CONFIG.seizeGarrisonSeconds),
    occupationShieldDays: clampInt(src.occupationShieldDays ?? fallback.occupationShieldDays, 0, 30, DEFAULT_CONFIG.occupationShieldDays),
    settleCountdownMs: clampInt(src.settleCountdownMs ?? fallback.settleCountdownMs, 0, 600000, 30000),
    victoryCountdownCutoffMs: clampInt(src.victoryCountdownCutoffMs ?? fallback.victoryCountdownCutoffMs, 0, 604800000, 0),
    enfeoffReward,
    npcMarryCost,
    npcDivorceCost,
    npcBreedCost,
    npcBreedDays: clampProgressDays(src.npcBreedDays ?? fallback.npcBreedDays, DEFAULT_BREED_DAYS),
    npcGrowthDays: clampProgressDays(src.npcGrowthDays ?? fallback.npcGrowthDays, DEFAULT_GROWTH_DAYS),
    npcBreedLimit: clampBreedLimit(src.npcBreedLimit ?? fallback.npcBreedLimit, DEFAULT_BREED_LIMIT),
    npcDrawCost,
    // 兼容旧版读取单个「钱」字段的代码 / 旧后台缓存
    depriveCostMoney: depriveCost.money,
    defyCostMoney: defyCost.money,
    rebelCostMoney: rebelCost.money,
    cabinetRebelCostMoney: cabinetRebelCost.money,
    scheme,
    cityDecayPercent,
    cityDecayFrom,
    vassalTaxMoneyMin,
    vassalTaxMoneyMax,
    vassalTaxFoodMin,
    vassalTaxFoodMax,
    cabinetMax: clampInt(src.cabinetMax ?? fallback.cabinetMax, 0, 99, DEFAULT_CONFIG.cabinetMax),
    cabinetApplyCooldownSeconds: clampInt(
      src.cabinetApplyCooldownSeconds ?? fallback.cabinetApplyCooldownSeconds,
      0,
      600,
      DEFAULT_CONFIG.cabinetApplyCooldownSeconds,
    ),
    vassalDecisionSeconds: clampInt(
      src.vassalDecisionSeconds ?? fallback.vassalDecisionSeconds,
      1,
      600,
      DEFAULT_CONFIG.vassalDecisionSeconds,
    ),
    conscriptMarchSeconds: clampInt(
      src.conscriptMarchSeconds ?? fallback.conscriptMarchSeconds,
      1,
      600,
      DEFAULT_CONFIG.conscriptMarchSeconds,
    ),
    conscriptCooldownSeconds: clampInt(
      src.conscriptCooldownSeconds ?? fallback.conscriptCooldownSeconds,
      0,
      600,
      DEFAULT_CONFIG.conscriptCooldownSeconds,
    ),
    reliefRejectSeconds: clampInt(
      src.reliefRejectSeconds ?? fallback.reliefRejectSeconds,
      1,
      600,
      DEFAULT_CONFIG.reliefRejectSeconds,
    ),
    reliefDispatchSeconds: clampInt(
      src.reliefDispatchSeconds ?? fallback.reliefDispatchSeconds,
      1,
      600,
      DEFAULT_CONFIG.reliefDispatchSeconds,
    ),
    aidRejectSeconds: clampInt(
      src.aidRejectSeconds ?? fallback.aidRejectSeconds,
      1,
      600,
      DEFAULT_CONFIG.aidRejectSeconds,
    ),
    aidDispatchSeconds: clampInt(
      src.aidDispatchSeconds ?? fallback.aidDispatchSeconds,
      1,
      600,
      DEFAULT_CONFIG.aidDispatchSeconds,
    ),
    vassalRequestCooldownSeconds: clampInt(
      src.vassalRequestCooldownSeconds ?? fallback.vassalRequestCooldownSeconds,
      0,
      600,
      DEFAULT_CONFIG.vassalRequestCooldownSeconds,
    ),
    bots: normalizeBotRule(src.bots, fallback.bots || DEFAULT_CONFIG.bots),
    neutralCity: normalizeNeutralCity(src.neutralCity, fallback.neutralCity || DEFAULT_CONFIG.neutralCity),
    tradeKinds: normalizeTradeKinds(src.tradeKinds, fallback.tradeKinds),
    victoryMode: VICTORY_MODES.includes(src.victoryMode) ? src.victoryMode : fallback.victoryMode,
    victoryHonor: clampInt(src.victoryHonor ?? fallback.victoryHonor, 1, 9999, fallback.victoryHonor),
  };
}

/** 规则里的空位机器人：是否补位、最多几名、使用哪一份后台方案。 */
export function normalizeBotRule(input, base) {
  const src = input && typeof input === 'object' ? input : {};
  const fb = base && typeof base === 'object' ? base : DEFAULT_CONFIG.bots;
  const rawId = String(src.schemeId ?? fb.schemeId ?? 'default').trim();
  return {
    fillEmpty: typeof src.fillEmpty === 'boolean' ? src.fillEmpty : fb.fillEmpty === true,
    count: clampInt(src.count ?? fb.count, 0, 12, 0),
    schemeId: /^[A-Za-z0-9_-]{1,32}$/.test(rawId) ? rawId : 'default',
  };
}

/** 归一化单个建筑的参数（sanitize 由调用方传入，避免这里依赖全局文本工具） */
export function normalizeBuilding(input, base, sanitize) {
  const src = input && typeof input === 'object' ? input : {};
  const fb = { ...base };
  const clean = typeof sanitize === 'function' ? sanitize : (v, n) => String(v ?? '').trim().slice(0, n);
  const barracksIds = new Set(['barracks', 'archerBarracks', 'cavalryBarracks']);
  const isBarracks = barracksIds.has(fb.id);
  const skillKeys = SHOGUNATE_SKILLS.map((item) => item.key);
  const rawSkills = Array.isArray(src.skills)
    ? src.skills
    : Array.isArray(fb.skills)
      ? fb.skills
      : [];
  return {
    id: fb.id,
    name: (fb.id === 'barracks' && clean(src.name, 12) === '兵营')
      ? '步兵营'
      : (clean(src.name, 12) || fb.name),
    costMoney: clampInt(src.costMoney ?? fb.costMoney, 0, 9999, fb.costMoney),
    costFood: clampInt(src.costFood ?? fb.costFood, 0, 9999, fb.costFood),
    costTroops: clampInt(src.costTroops ?? fb.costTroops, 0, 9999, fb.costTroops),
    costHonor: clampInt(src.costHonor ?? fb.costHonor, 0, 9999, fb.costHonor),
    buildSeconds: clampInt(src.buildSeconds ?? fb.buildSeconds, 0, 600, fb.buildSeconds),
    produce: isBarracks
      ? 'none'
      : PRODUCE_KINDS.some((k) => k.key === src.produce) ? src.produce : fb.produce,
    output: isBarracks ? 0 : clampInt(src.output ?? fb.output, 0, 999, fb.output),
    maxCount: clampInt(src.maxCount ?? fb.maxCount, 0, 20, fb.maxCount),
    cancelLoss: clampInt(src.cancelLoss ?? fb.cancelLoss, 0, 100, fb.cancelLoss),
    // 兵营维护费减免百分比；其它建筑的默认 0，便于统一读写
    upkeepReduce: clampInt(src.upkeepReduce ?? fb.upkeepReduce ?? 0, 0, 100, fb.upkeepReduce ?? 0),
    marchSpeedBonus: clampInt(src.marchSpeedBonus ?? fb.marchSpeedBonus ?? 0, 0, 100, fb.marchSpeedBonus ?? 0),
    recruitTimeBonus: clampInt(src.recruitTimeBonus ?? fb.recruitTimeBonus ?? 0, 0, 100, fb.recruitTimeBonus ?? 0),
    enabled: src.enabled === undefined ? fb.enabled : Boolean(src.enabled),
    skills: skillKeys.filter((key) => rawSkills.includes(key)),
    note: clean(src.note, 60) || fb.note,
  };
}

/* ------------------------------------------------------------------ */
/* 商店（独立于房间规则，运行时可变）                                   */
/* ------------------------------------------------------------------ */

// 商品固定为钱 / 粮；兵在「游戏规则」的招兵配置里，荣誉由幕府「宣传」使用时立即获得
// channel = 这件商品在客户端哪个面板购买
export const SHOP_PRODUCT_KINDS = Object.freeze([
  Object.freeze({ id: 'money', name: '钱', channel: 'shop' }),
  Object.freeze({ id: 'food', name: '粮', channel: 'shop' }),
]);

// 购买类型：钱 / 粮 / 兵 / 元宝 / 荣誉。一件商品可同时要求多种货币（填 0 的货币不参与结算）
export const SHOP_PAY_KINDS = Object.freeze([
  Object.freeze({ id: 'money', name: '钱' }),
  Object.freeze({ id: 'food', name: '粮' }),
  Object.freeze({ id: 'troops', name: '兵' }),
  Object.freeze({ id: 'premium', name: '元宝' }),
  Object.freeze({ id: 'honor', name: '荣誉' }),
]);

const DEFAULT_PAY_KIND = 'premium';

export const DEFAULT_SHOP = Object.freeze({
  open: true, // 商店当前是否开启（默认营业，后台可手动/定时切换）
  auto: false, // 是否按下面的时间定时开关
  openAt: 0, // 定时开启时刻（毫秒时间戳，0 = 未设置）
  closeAt: 0, // 定时关闭时刻（毫秒时间戳，0 = 未设置）
  // 每件商品 = 一种资源；payKind = 用哪种货币买，price = 单位价格（一份花多少货币），amount = 一份给多少资源
  products: Object.freeze([
    Object.freeze({ id: 'money', name: '钱', payKind: 'premium', price: 1, amount: 10, enabled: true }),
    Object.freeze({ id: 'food', name: '粮', payKind: 'premium', price: 1, amount: 10, enabled: true }),
  ]),
});

/** 旧配置的单货币成本 → 购买类型；多货币成本取第一个非 0 的货币 */
function legacyPayKindOf(item) {
  if (!item || typeof item !== 'object') return '';
  if (typeof item.payType === 'string' && item.payType) return item.payType;
  const cost = item.cost && typeof item.cost === 'object' ? item.cost : null;
  if (!cost) return '';
  for (const pay of SHOP_PAY_KINDS) {
    if (Number(cost[pay.id]) > 0) return pay.id;
  }
  return '';
}

/** 归一化商店配置：永远输出钱 / 粮（兵在游戏规则的招兵配置里，荣誉不在商店出售） */
export function normalizeShop(input, base) {
  const src = input && typeof input === 'object' ? input : {};
  const fb = base && typeof base === 'object' ? base : DEFAULT_SHOP;
  const incoming = Array.isArray(src.products) ? src.products : [];
  const baseProducts = Array.isArray(fb.products) ? fb.products : DEFAULT_SHOP.products;

  const products = SHOP_PRODUCT_KINDS.map((kind) => {
    const srcItem = incoming.find((item) => item && item.id === kind.id) || {};
    const baseItem = baseProducts.find((item) => item && item.id === kind.id) || {};
    const fallback = DEFAULT_SHOP.products.find((item) => item.id === kind.id) || DEFAULT_SHOP.products[0];

    // 购买类型：单选一种货币（钱 / 粮 / 兵 / 元宝 / 荣誉）
    const rawPayKind = srcItem.payKind ?? legacyPayKindOf(srcItem) ?? baseItem.payKind ?? fallback.payKind;
    const payKind = SHOP_PAY_KINDS.some((pay) => pay.id === rawPayKind) ? rawPayKind : DEFAULT_PAY_KIND;

    // 单位价格：买一份要花多少「购买类型」货币（旧配置没有这个字段时按 1 一份迁移）
    const price = clampInt(srcItem.price ?? baseItem.price, 1, 99999, fallback.price);
    // 数量：一份能给多少本商品资源（兼容上一版只配了 rate 的写法）
    const amount = clampInt(srcItem.amount ?? srcItem.rate ?? baseItem.amount ?? baseItem.rate, 1, 99999, fallback.amount);

    return {
      id: kind.id,
      name: kind.name,
      // shop = 商店购买；city = 城池面板招兵；scheme = 城池面板计谋页（建成幕府后才能买）
      channel: kind.channel === 'city' ? 'city' : kind.channel === 'scheme' ? 'scheme' : 'shop',
      payKind,
      price,
      amount,
      enabled: srcItem.enabled === undefined ? baseItem.enabled !== false : Boolean(srcItem.enabled),
    };
  });

  const stamp = (value, fallbackValue) => {
    const n = Math.round(Number(value));
    return Number.isFinite(n) && n > 0 ? n : fallbackValue;
  };

  return {
    open: typeof src.open === 'boolean' ? src.open : Boolean(fb.open),
    auto: typeof src.auto === 'boolean' ? src.auto : Boolean(fb.auto),
    openAt: stamp(src.openAt, Number(fb.openAt) || 0),
    closeAt: stamp(src.closeAt, Number(fb.closeAt) || 0),
    products,
  };
}
