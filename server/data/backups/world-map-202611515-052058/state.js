/**
 * 共享状态与 DOM 引用
 * 只放数据和 refs，不放渲染逻辑，避免各模块互相 import 成环。
 */

export const refs = {
  dot: document.getElementById('statusDot'),
  statusText: document.getElementById('statusText'),
  latencyText: document.getElementById('latencyText'),
  playerCount: document.getElementById('playerCount'),
  lobbyHeadProfile: document.getElementById('lobbyHeadProfile'),
  lobbyHeadAvatar: document.getElementById('lobbyHeadAvatar'),
  lobbyHeadName: document.getElementById('lobbyHeadName'),
  switchAccountBtn: document.getElementById('switchAccountBtn'),
  canvas: document.getElementById('game'),

  lobby: document.getElementById('lobby'),
  lobbyCount: document.getElementById('lobbyCount'),
  playerList: document.getElementById('playerList'),
  startGameBtn: document.getElementById('startGameBtn'),
  readyBtn: document.getElementById('readyBtn'),
  createRoomBtn: document.getElementById('createRoomBtn'),
  createRoomModal: document.getElementById('createRoomModal'),
  createRoomCapacity: document.getElementById('createRoomCapacity'),
  createRoomMode: document.getElementById('createRoomMode'),
  createRoomRule: document.getElementById('createRoomRule'),
  createRoomHint: document.getElementById('createRoomHint'),
  createRoomCancel: document.getElementById('createRoomCancel'),
  createRoomConfirm: document.getElementById('createRoomConfirm'),

  gameBar: document.getElementById('gameBar'),
  gamePhase: document.getElementById('gamePhase'),
  gameViewport: document.querySelector('.game-viewport'),
  gameOps: document.getElementById('gameOps'),
  zoomOutBtn: document.getElementById('zoomOutBtn'),
  zoomInBtn: document.getElementById('zoomInBtn'),
  opsHint: document.getElementById('opsHint'),
  opsProfile: document.getElementById('opsProfile'),
  opsAvatar: document.getElementById('opsAvatar'),
  opsName: document.getElementById('opsName'),
  playerPanel: document.getElementById('playerPanel'),
  ppCityCount: document.getElementById('ppCityCount'),
  ppCityCards: document.getElementById('ppCityCards'),
  ppCityPager: document.getElementById('ppCityPager'),
  ppCityPrev: document.getElementById('ppCityPrev'),
  ppCityPage: document.getElementById('ppCityPage'),
  ppCityNext: document.getElementById('ppCityNext'),
  ppCityContext: document.getElementById('ppCityContext'),
  ppCtxSwatch: document.getElementById('ppCtxSwatch'),
  ppCtxName: document.getElementById('ppCtxName'),
  ppCtxRole: document.getElementById('ppCtxRole'),
  ppCtxStat: document.getElementById('ppCtxStat'),
  ppCtxStock: document.getElementById('ppCtxStock'),
  ppCtxOutput: document.getElementById('ppCtxOutput'),
  ppViewTabs: document.getElementById('ppViewTabs'),
  ppBuildTabBadge: document.getElementById('ppBuildTabBadge'),
  ppSchemeTabBadge: document.getElementById('ppSchemeTabBadge'),
  ppCityDetail: document.getElementById('ppCityDetail'),
  ppTransportKind: document.getElementById('ppTransportKind'),
  ppTransportAmount: document.getElementById('ppTransportAmount'),
  ppTransportTarget: document.getElementById('ppTransportTarget'),
  ppTransportBtn: document.getElementById('ppTransportBtn'),
  ppTransportHint: document.getElementById('ppTransportHint'),
  ppRecruitAmount: document.getElementById('ppRecruitAmount'),
  ppRecruitRate: document.getElementById('ppRecruitRate'),
  ppRecruitCd: document.getElementById('ppRecruitCd'),
  ppRecruitCdText: document.getElementById('ppRecruitCdText'),
  ppRecruitBtn: document.getElementById('ppRecruitBtn'),
  ppRecruitHint: document.getElementById('ppRecruitHint'),
  ppBuildings: document.getElementById('ppBuildings'),
  schemePanel: document.getElementById('ppViewScheme'),
  schemeCityName: document.getElementById('schemeCityName'),
  schemeCityState: document.getElementById('schemeCityState'),
  schemeLockSection: document.getElementById('schemeLockSection'),
  schemeLockHint: document.getElementById('schemeLockHint'),
  schemeBuildBtn: document.getElementById('schemeBuildBtn'),
  schemeSkillsSection: document.getElementById('schemeSkillsSection'),
  schemeSkillCount: document.getElementById('schemeSkillCount'),
  schemeState: document.getElementById('schemeState'),
  schemeBlockBanner: document.getElementById('schemeBlockBanner'),
  schemeSkills: document.getElementById('schemeSkills'),
  schemeFootSection: document.getElementById('schemeFootSection'),
  schemeOutput: document.getElementById('schemeOutput'),
  schemeHint: document.getElementById('schemeHint'),
  vassalPanel: document.getElementById('vassalPanel'),
  vassalList: document.getElementById('vassalList'),
  vassalHint: document.getElementById('vassalHint'),
  vassalEmpty: document.getElementById('vassalEmpty'),
  vassalLordSection: document.getElementById('vassalLordSection'),
  vassalLordName: document.getElementById('vassalLordName'),
  vassalLordTax: document.getElementById('vassalLordTax'),
  vassalRebelBtn: document.getElementById('vassalRebelBtn'),
  shopPanel: document.getElementById('shopPanel'),
  shopPremium: document.getElementById('shopPremium'),
  shopProducts: document.getElementById('shopProducts'),
  shopRechargeGrid: document.getElementById('shopRechargeGrid'),
  shopStateHint: document.getElementById('shopStateHint'),
  shopRechargeAmount: document.getElementById('shopRechargeAmount'),
  shopRechargeBtn: document.getElementById('shopRechargeBtn'),
  troopPanel: document.getElementById('troopPanel'),
  troopTabs: document.getElementById('troopTabs'),
  troopList: document.getElementById('troopList'),
  troopCount: document.getElementById('troopCount'),
  troopHint: document.getElementById('troopHint'),
  attackPanel: document.getElementById('attackPanel'),
  apTargetBox: document.getElementById('apTargetBox'),
  apTargetName: document.getElementById('apTargetName'),
  apTargetMeta: document.getElementById('apTargetMeta'),
  apTargetHint: document.getElementById('apTargetHint'),
  apTabOwn: document.getElementById('apTabOwn'),
  apTabVassal: document.getElementById('apTabVassal'),
  apSources: document.getElementById('apSources'),
  apVassalList: document.getElementById('apVassalList'),
  apVassalHint: document.getElementById('apVassalHint'),
  apSourceTotal: document.getElementById('apSourceTotal'),
  apError: document.getElementById('apError'),
  apClearBtn: document.getElementById('apClearBtn'),
  apConfirmBtn: document.getElementById('apConfirmBtn'),
  mobilizePanel: document.getElementById('mobilizePanel'),
  moTargetBox: document.getElementById('moTargetBox'),
  moTargetName: document.getElementById('moTargetName'),
  moTargetMeta: document.getElementById('moTargetMeta'),
  moTargetHint: document.getElementById('moTargetHint'),
  moSources: document.getElementById('moSources'),
  moSourceTotal: document.getElementById('moSourceTotal'),
  moDefyHint: document.getElementById('moDefyHint'),
  moDefyBtn: document.getElementById('moDefyBtn'),
  moObeyBtn: document.getElementById('moObeyBtn'),
  moError: document.getElementById('moError'),
  buildPanel: document.getElementById('ppViewBuild'),
  buildCityName: document.getElementById('buildCityName'),
  buildList: document.getElementById('buildList'),
  buildBalance: document.getElementById('buildBalance'),
  buildCount: document.getElementById('buildCount'),
  buildQueue: document.getElementById('buildQueue'),
  buildQueueCount: document.getElementById('buildQueueCount'),
  buildQueueNote: document.getElementById('buildQueueNote'),

  chatLog: document.getElementById('chatLog'),
  chatInput: document.getElementById('chatInput'),
  chatInputRow: document.getElementById('chatInputRow'),
  sendBtn: document.getElementById('sendBtn'),
  chatTabs: document.getElementById('chatTabs'),
  pmTools: document.getElementById('pmTools'),
  pmBackBtn: document.getElementById('pmBackBtn'),
  pmListLabel: document.getElementById('pmListLabel'),
  pmPlayerList: document.getElementById('pmPlayerList'),
  groupTools: document.getElementById('groupTools'),
  groupBackBtn: document.getElementById('groupBackBtn'),
  groupCreateBtn: document.getElementById('groupCreateBtn'),
  groupList: document.getElementById('groupList'),
};

/** 自己的身份（服务端 login 下发） */
export const me = { id: null, uid: null, name: '', username: '', avatar: '', role: null, seat: 0, ready: false, color: '', inGame: false, deprived: false, hasCity: true, isHost: false };

/** 交易允许的资源类型（后台可逐项开关，服务端随登录 / 对局下发） */
export const tradeKinds = { money: true, food: true, troops: true, honor: true, premium: true };

/** 大厅 / 房间的公共状态（服务端 lobby 下发） */
export const lobby = {
  phase: 'lobby',
  countdown: 0,
  round: 0,
  capacity: 12,
  config: null,
  palette: [],
  buildings: [],
  players: [],
  online: { total: 0, players: 0 },
  playerCreated: false,
  hostId: null,
  hostName: '',
  startManual: false,
};

/** 对局地图（由 game-start 下发；对局不限时，没有计时状态） */
let gameMap = null;

/** 本局玩家列表（game-start 下发：id / 昵称 / 颜色 / 座位 / 分到的城池 / 当前资源） */
export const roundRoster = { players: [] };

/** 宗主 / 附庸关系（game-start 下发，战后附庸关系变化时由 relations 消息更新） */
export const relations = { list: [] };

/** 附庸操作消耗（由后台配置：剥夺 / 抗命 / 叛乱，五种货币各填数量，0 = 不消耗）
 *  附庸税率范围按「对钱 / 对粮」两个税种分别下发 */
export const vassalCosts = {
  depriveCost: { money: 0, food: 0, troops: 0, premium: 0, honor: 0 },
  defyCost: { money: 0, food: 0, troops: 0, premium: 0, honor: 0 },
  rebelCost: { money: 0, food: 0, troops: 0, premium: 0, honor: 0 },
  taxMoneyMin: 0,
  taxMoneyMax: 100,
  taxFoodMin: 0,
  taxFoodMax: 100,
};

/** 服务端统一对局时钟（由 game-start / resources 下发）：第几天、这一天开始时刻、一天多少秒 */
export const roundClock = { day: 0, dayStartedAt: 0, daySeconds: 0, serverOffsetMs: 0 };

/** 自己在对局里的当前资源（服务端权威，随 resources 消息更新） */
export const myResources = { money: 0, food: 0, troops: 0, honor: 0 };

/** 自己当天的产出（服务端按建筑数量 + 每日保底算好后下发） */
export const myDailyOutput = { money: 0, food: 0, troops: 0, stratagem: 0 };

/** 每日总产出：所有城池建筑 + 每日保底 + 名下附庸税款（操作区右侧展示） */
export const myTotalDailyOutput = { money: 0, food: 0 };

/** 自己已有的建筑数量（服务端下发，已完成 + 在建） */
export const myBuildingCount = { value: 0 };

/** 自己的建筑明细：已完成 / 在建（随 resources 消息更新） */
export const myBuildings = { completed: [], pending: [] };

/** 自己当前拥有的城池（随 resources 消息更新；按数组保存以支持多城） */
export const myCities = { list: [] };

/** 中立城已建成建筑清单（随 game-start / resources 更新；用于放火指定建筑） */
export const neutralCities = { list: [] };

/** 自己的氪金余额（账号级，登录下发 / 后台通过订单后推送；跨对局保留） */
export const myPremium = { value: 0 };

/** 自己本局各商品已购数量（商品 id -> 已购数，服务端随 resources 下发；商店「购买上限」按它算剩余） */
export const myShopPurchased = {};

/** 商店运行时配置（登录/大厅/后台改动推送的 shop 消息更新） */
export const shop = {
  open: false,
  auto: false,
  openAt: 0,
  closeAt: 0,
  products: [],
};

/** 攻打模式：true 时画布切攻击光标，点击非己方城池打开出兵弹窗 */
export const attackState = { active: false, target: null };

/** 变更驻扎点模式：true 时点击地图上的非核心格子，把部队改派到该格驻扎 */
export const retargetPick = { active: false, marchId: '' };

/** 所有玩家的行军路线与交战快照（服务端 march-state 广播） */
export const marchView = {
  marches: [],
  battles: [],
  serverNow: 0,
  receivedAt: 0,
  offsetMs: 0,
};

/**
 * 是否收到本局的「进入游戏」推送（服务端只发给已准备、非候补的本局玩家）。
 * 没收到这条推送的人一律留在游戏大厅，不看 phase 猜。
 */
let enteredGame = false;

export function getGameMap() {
  return gameMap;
}

export function setGameMap(map) {
  gameMap = map || null;
}

export function hasEnteredGame() {
  return enteredGame;
}

export function enterGame() {
  enteredGame = true;
}

/** 更新后台下发的附庸事务消耗：新格式为五项对象，兼容旧版单个 money 标量 */
export function setVassalCosts(src) {
  if (!src || typeof src !== 'object') return;
  const apply = (target, cost, legacyMoney) => {
    const box = cost && typeof cost === 'object' ? cost : { money: legacyMoney };
    for (const key of ['money', 'food', 'troops', 'premium', 'honor']) {
      target[key] = Math.max(0, Math.round(Number(box[key]) || 0));
    }
  };
  apply(vassalCosts.depriveCost, src.depriveCost, src.depriveCostMoney);
  apply(vassalCosts.defyCost, src.defyCost, src.defyCostMoney);
  apply(vassalCosts.rebelCost, src.rebelCost, src.rebelCostMoney);
  // 附庸税率范围：钱 / 粮 各自一组；旧服务端只下发单一 taxMin / taxMax 时两边都用它
  const clampRange = (minSrc, maxSrc) => {
    const min = Math.max(0, Math.min(100, Math.round(Number(minSrc) || 0)));
    const maxRaw = Math.round(Number(maxSrc));
    return { min, max: Math.max(min, Math.min(100, Number.isFinite(maxRaw) ? maxRaw : 100)) };
  };
  const legacyMin = src.taxMin;
  const legacyMax = src.taxMax;
  const money = clampRange(src.taxMoneyMin ?? legacyMin, src.taxMoneyMax ?? legacyMax);
  const food = clampRange(src.taxFoodMin ?? legacyMin, src.taxFoodMax ?? legacyMax);
  vassalCosts.taxMoneyMin = money.min;
  vassalCosts.taxMoneyMax = money.max;
  vassalCosts.taxFoodMin = food.min;
  vassalCosts.taxFoodMax = food.max;
}

export function exitGame() {
  enteredGame = false;
  me.deprived = false;
  gameMap = null;
  roundRoster.players = [];
  relations.list = [];
  vassalCosts.depriveCost = { money: 0, food: 0, troops: 0, premium: 0, honor: 0 };
  vassalCosts.defyCost = { money: 0, food: 0, troops: 0, premium: 0, honor: 0 };
  vassalCosts.rebelCost = { money: 0, food: 0, troops: 0, premium: 0, honor: 0 };
  vassalCosts.taxMoneyMin = 0;
  vassalCosts.taxMoneyMax = 100;
  vassalCosts.taxFoodMin = 0;
  vassalCosts.taxFoodMax = 100;
  roundClock.day = 0;
  roundClock.dayStartedAt = 0;
  roundClock.daySeconds = 0;
  myDailyOutput.money = 0;
  myDailyOutput.food = 0;
  myDailyOutput.troops = 0;
  myDailyOutput.stratagem = 0;
  myTotalDailyOutput.money = 0;
  myTotalDailyOutput.food = 0;
  myBuildingCount.value = 0;
  myBuildings.completed = [];
  myBuildings.pending = [];
  myCities.list = [];
  neutralCities.list = [];
  me.hasCity = true;
  for (const key of Object.keys(myShopPurchased)) delete myShopPurchased[key];
  lobby.buildings = [];
  attackState.active = false;
  attackState.target = null;
  marchView.marches = [];
  marchView.battles = [];
  marchView.serverNow = 0;
  marchView.receivedAt = 0;
  marchView.offsetMs = 0;
}

/** 只有收到进入游戏推送、且房间仍在对局中（或结算中）时才铺开对局画面 */
export function inGameView() {
  return enteredGame && (lobby.phase === 'playing' || lobby.phase === 'result');
}

/** 城池格子字符表：0-9a-z 对应 map.cities 下标，"." 为空地（地图已无地形概念） */
export const CITY_TILE_CHARS = '0123456789abcdefghijklmnopqrstuvwxyz';
export const EMPTY_TILE = '.';
