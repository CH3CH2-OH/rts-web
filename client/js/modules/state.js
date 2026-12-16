/**
 * 共享状态与 DOM 引用
 * 只放数据和 refs，不放渲染逻辑，避免各模块互相 import 成环。
 */

/** 断线重连弹窗正在「退出本局」：这段时间收到进入对局推送也不进游戏 */
export const reconnectExit = { active: false };

/** 玩家在断线重连里选择继续对局：下一包进入游戏先走预加载 */
export const rejoinLoad = { pending: false };

export const refs = {
  dot: document.getElementById('statusDot'),
  statusText: document.getElementById('statusText'),
  latencyText: document.getElementById('latencyText'),
  playerCount: document.getElementById('playerCount'),
  lobbyHeadProfile: document.getElementById('lobbyHeadProfile'),
  lobbyHeadAvatar: document.getElementById('lobbyHeadAvatar'),
  lobbyHeadName: document.getElementById('lobbyHeadName'),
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
  minePanel: document.getElementById('minePanel'),
  mineTraitList: document.getElementById('mineTraitList'),
  mineTraitHint: document.getElementById('mineTraitHint'),
  mineSkillUseBtn: document.getElementById('mineSkillUseBtn'),
  mineFamilyCount: document.getElementById('mineFamilyCount'),
  mineFamilyHelp: document.getElementById('mineFamilyHelp'),
  mineFamilyPager: document.getElementById('mineFamilyPager'),
  mineFamilyPrev: document.getElementById('mineFamilyPrev'),
  mineFamilyPage: document.getElementById('mineFamilyPage'),
  mineFamilyNext: document.getElementById('mineFamilyNext'),
  mineFamilyList: document.getElementById('mineFamilyList'),
  mineCaptiveCount: document.getElementById('mineCaptiveCount'),
  mineCaptivePager: document.getElementById('mineCaptivePager'),
  mineCaptivePrev: document.getElementById('mineCaptivePrev'),
  mineCaptivePage: document.getElementById('mineCaptivePage'),
  mineCaptiveNext: document.getElementById('mineCaptiveNext'),
  mineCaptiveList: document.getElementById('mineCaptiveList'),
  mineDrawBtn: document.getElementById('mineDrawBtn'),
  npcDrawStage: document.getElementById('npcDrawStage'),
  npcDrawBoard: document.getElementById('npcDrawBoard'),
  npcDrawHint: document.getElementById('npcDrawHint'),
  npcDrawClose: document.getElementById('npcDrawClose'),
  npcDrawConfirm: document.getElementById('npcDrawConfirm'),
  npcDrawOpsTitle: document.getElementById('npcDrawOpsTitle'),
  npcChildStage: document.getElementById('npcChildStage'),
  npcChildBoard: document.getElementById('npcChildBoard'),
  ppCityListView: document.getElementById('ppCityListView'),
  ppCityDetailView: document.getElementById('ppCityDetailView'),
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
  ppCtxUpkeep: document.getElementById('ppCtxUpkeep'),
  ppCtxDefenseIntegrity: document.getElementById('ppCtxDefenseIntegrity'),
  ppCtxDefenseLevel: document.getElementById('ppCtxDefenseLevel'),
  ppCtxExtraDefense: document.getElementById('ppCtxExtraDefense'),
  ppCtxDecay: document.getElementById('ppCtxDecay'),
  ppViewTabs: document.getElementById('ppViewTabs'),
  ppCityDetail: document.getElementById('ppCityDetail'),
  ppViewTransport: document.getElementById('ppViewTransport'),
  ppOpenRecruitBtn: document.getElementById('ppOpenRecruitBtn'),
  ppOpenDefenseBtn: document.getElementById('ppOpenDefenseBtn'),
  ppOpenFortressBtn: document.getElementById('ppOpenFortressBtn'),
  ppOpenFarmBtn: document.getElementById('ppOpenFarmBtn'),
  ppOpenMarketBtn: document.getElementById('ppOpenMarketBtn'),
  ppAbandonCityBtn: document.getElementById('ppAbandonCityBtn'),
  ppMoveCapitalBtn: document.getElementById('ppMoveCapitalBtn'),
  ppTaskList: document.getElementById('ppTaskList'),
  ppTaskCity: document.getElementById('ppTaskCity'),
  ppRecruitAmount: document.getElementById('ppRecruitAmount'),
  ppRecruitRate: document.getElementById('ppRecruitRate'),
  ppRecruitCd: document.getElementById('ppRecruitCd'),
  ppRecruitBtn: document.getElementById('ppRecruitBtn'),
  ppRecruitLabel: document.getElementById('ppRecruitLabel'),
  ppRecruitHint: document.getElementById('ppRecruitHint'),
  ppBuildings: document.getElementById('ppBuildings'),
  schemePanel: document.getElementById('ppViewScheme'),
  ppViewNpc: document.getElementById('ppViewNpc'),
  ppNpcCityName: document.getElementById('ppNpcCityName'),
  ppNpcList: document.getElementById('ppNpcList'),
  ppNpcPager: document.getElementById('ppNpcPager'),
  ppNpcPrev: document.getElementById('ppNpcPrev'),
  ppNpcPage: document.getElementById('ppNpcPage'),
  ppNpcNext: document.getElementById('ppNpcNext'),
  taskPanel: document.getElementById('taskPanel'),
  noticePanel: document.getElementById('noticePanel'),
  noticeList: document.getElementById('noticeList'),
  schemeCityName: document.getElementById('schemeCityName'),
  schemeCityState: document.getElementById('schemeCityState'),
  schemeLockSection: document.getElementById('schemeLockSection'),
  schemeLockHint: document.getElementById('schemeLockHint'),
  schemeBuildBtn: document.getElementById('schemeBuildBtn'),
  schemeSkillsSection: document.getElementById('schemeSkillsSection'),
  schemeSkillCount: document.getElementById('schemeSkillCount'),
  schemeOfficeSwitch: document.getElementById('schemeOfficeSwitch'),
  schemeState: document.getElementById('schemeState'),
  schemeBlockBanner: document.getElementById('schemeBlockBanner'),
  schemeSkills: document.getElementById('schemeSkills'),
  schemeOpsSection: document.getElementById('schemeOpsSection'),
  schemeOpsBody: document.getElementById('schemeOpsBody'),
  schemeFootSection: document.getElementById('schemeFootSection'),
  schemeOutput: document.getElementById('schemeOutput'),
  schemeHint: document.getElementById('schemeHint'),
  vassalPanel: document.getElementById('vassalPanel'),
  vassalTabs: document.getElementById('vassalTabs'),
  vassalMemberSection: document.getElementById('vassalMemberSection'),
  vassalMemberList: document.getElementById('vassalMemberList'),
  vassalList: document.getElementById('vassalList'),
  vassalCabinetList: document.getElementById('vassalCabinetList'),
  vassalTabVassals: document.getElementById('vassalTabVassals'),
  vassalTabCabinet: document.getElementById('vassalTabCabinet'),
  vassalTabDiplomacy: document.getElementById('vassalTabDiplomacy'),
  vassalTabVassalsBtn: document.getElementById('vassalTabVassalsBtn'),
  vassalTabCabinetBtn: document.getElementById('vassalTabCabinetBtn'),
  vassalTabDiplomacyBtn: document.getElementById('vassalTabDiplomacyBtn'),
  vassalTabSelfBtn: document.getElementById('vassalTabSelfBtn'),
  vassalTabBadgeBtn: document.getElementById('vassalTabBadgeBtn'),
  vassalTabBadge: document.getElementById('vassalTabBadge'),
  vassalHint: document.getElementById('vassalHint'),
  vassalCostSection: document.getElementById('vassalCostSection'),
  raiseVassalRebelBtn: document.getElementById('raiseVassalRebelBtn'),
  disbandCabinetBtn: document.getElementById('disbandCabinetBtn'),
  raiseCabinetRebelBtn: document.getElementById('raiseCabinetRebelBtn'),
  vassalEmpty: document.getElementById('vassalEmpty'),
  vassalLordSection: document.getElementById('vassalLordSection'),
  vassalLordName: document.getElementById('vassalLordName'),
  vassalLordTax: document.getElementById('vassalLordTax'),
  vassalRebelBtn: document.getElementById('vassalRebelBtn'),
  vassalApplyBtn: document.getElementById('vassalApplyCabinetBtn'),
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
  troopPager: document.getElementById('troopPager'),
  troopCount: document.getElementById('troopCount'),
  troopHint: document.getElementById('troopHint'),
  attackPanel: document.getElementById('attackPanel'),
  apHoverBox: document.getElementById('apHoverBox'),
  apHoverName: document.getElementById('apHoverName'),
  apHoverMeta: document.getElementById('apHoverMeta'),
  apTargetBox: document.getElementById('apTargetBox'),
  apTargetName: document.getElementById('apTargetName'),
  apTargetMeta: document.getElementById('apTargetMeta'),
  apTargetHelp: document.getElementById('apTargetHelp'),
  apTargetHelpTip: document.getElementById('apTargetHelpTip'),
  apTabOwn: document.getElementById('apTabOwn'),
  apTabVassal: document.getElementById('apTabVassal'),
  apTabCabinet: document.getElementById('apTabCabinet'),
  apTabOther: document.getElementById('apTabOther'),
  apOwnPane: document.getElementById('apOwnPane'),
  apVassalPane: document.getElementById('apVassalPane'),
  apCabinetPane: document.getElementById('apCabinetPane'),
  apOtherPane: document.getElementById('apOtherPane'),
  apOtherList: document.getElementById('apOtherList'),
  apOtherPager: document.getElementById('apOtherPager'),
  apOtherDetail: document.getElementById('apOtherDetail'),
  apOtherDetailName: document.getElementById('apOtherDetailName'),
  apOtherView: document.getElementById('apOtherView'),
  apOtherHint: document.getElementById('apOtherHint'),
  apSources: document.getElementById('apSources'),
  apSourcePager: document.getElementById('apSourcePager'),
  apVassalPager: document.getElementById('apVassalPager'),
  apCabinetPager: document.getElementById('apCabinetPager'),
  apVassalList: document.getElementById('apVassalList'),
  apCabinetList: document.getElementById('apCabinetList'),
  apVassalDetail: document.getElementById('apVassalDetail'),
  apCabinetDetail: document.getElementById('apCabinetDetail'),
  apVassalDetailName: document.getElementById('apVassalDetailName'),
  apCabinetDetailName: document.getElementById('apCabinetDetailName'),
  apVassalView: document.getElementById('apVassalView'),
  apCabinetView: document.getElementById('apCabinetView'),
  apVassalHint: document.getElementById('apVassalHint'),
  apCabinetHint: document.getElementById('apCabinetHint'),
  apError: document.getElementById('apError'),
  apActionBtn: document.getElementById('apActionBtn'),
  chasePanel: document.getElementById('chasePanel'),
  cpTargetBox: document.getElementById('cpTargetBox'),
  cpTargetName: document.getElementById('cpTargetName'),
  cpTargetMeta: document.getElementById('cpTargetMeta'),
  cpTargetHint: document.getElementById('cpTargetHint'),
  cpSources: document.getElementById('cpSources'),
  cpSourceTotal: document.getElementById('cpSourceTotal'),
  cpError: document.getElementById('cpError'),
  cpConfirmBtn: document.getElementById('cpConfirmBtn'),
  mobilizePanel: document.getElementById('mobilizePanel'),
  moTargetBox: document.getElementById('moTargetBox'),
  moTargetName: document.getElementById('moTargetName'),
  moTargetMeta: document.getElementById('moTargetMeta'),
  moTargetHint: document.getElementById('moTargetHint'),
  moSources: document.getElementById('moSources'),
  moSourceTotal: document.getElementById('moSourceTotal'),
  moClock: document.getElementById('moClock'),
  moClockValue: document.getElementById('moClockValue'),
  moReadyBtn: document.getElementById('moReadyBtn'),
  moError: document.getElementById('moError'),
  reliefPanel: document.getElementById('reliefPanel'),
  rfLordName: document.getElementById('rfLordName'),
  rfTargets: document.getElementById('rfTargets'),
  rfSources: document.getElementById('rfSources'),
  rfError: document.getElementById('rfError'),
  rfClockValue: document.getElementById('rfClockValue'),
  rfDispatchBtn: document.getElementById('rfDispatchBtn'),
  buildPanel: document.getElementById('ppViewBuild'),
  buildCityName: document.getElementById('buildCityName'),
  builtCityName: document.getElementById('builtCityName'),
  builtPager: document.getElementById('builtPager'),
  builtPrev: document.getElementById('builtPrev'),
  builtNext: document.getElementById('builtNext'),
  queueCityName: document.getElementById('queueCityName'),
  queuePager: document.getElementById('queuePager'),
  queuePrev: document.getElementById('queuePrev'),
  queueNext: document.getElementById('queueNext'),
  buildList: document.getElementById('buildList'),
  buildQueueSection: document.getElementById('buildQueueSection'),
  buildQueue: document.getElementById('buildQueue'),

  chatLog: document.getElementById('chatLog'),
  chatInput: document.getElementById('chatInput'),
  chatInputRow: document.getElementById('chatInputRow'),
  sendBtn: document.getElementById('sendBtn'),
  chatTabs: document.getElementById('chatTabs'),
  pmTools: document.getElementById('pmTools'),
  pmBackBtn: document.getElementById('pmBackBtn'),
  pmListLabel: document.getElementById('pmListLabel'),
  pmPlayerList: document.getElementById('pmPlayerList'),
};

/** 自己的身份（服务端 login 下发） */
export const me = { id: null, uid: null, name: '', username: '', avatar: '', role: null, seat: 0, ready: false, color: '', inGame: false, deprived: false, hasCity: true, isHost: false };

/** 交易允许的资源类型（后台可逐项开关，服务端随登录 / 对局下发） */
export const tradeKinds = { money: true, food: true, troops: true, honor: true, premium: true, captive: true };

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
  closedSeats: [],
  pendingInvites: [],
  startManual: false,
  origin: '',
  roomName: '',
  roomCode: '',
};

/** 对局地图（由 game-start 下发；对局不限时，没有计时状态） */
let gameMap = null;

/** 本局玩家列表（game-start 下发：id / 昵称 / 颜色 / 座位 / 分到的城池 / 当前资源） */
export const roundRoster = { players: [] };

/** 宗主 / 附庸关系（game-start 下发，战后附庸关系变化时由 relations 消息更新） */
export const relations = { list: [] };

/**
 * 城池内轮廓的筛选。
 * active 为 false 时有主的城画该玩家主城颜色，无人城池画更淡的白色。
 * 附属面板打开时只画 memberIds 里这些玩家的城，轮廓一律加粗，
 * 并改用领主主城颜色（unify 为 true）。
 */
export const territoryOutline = {
  active: false,
  lordId: '',
  memberIds: '',
  unify: false,
};

/** 附庸操作消耗（由后台配置：剥夺 / 抗命 / 叛乱，五种货币各填数量，0 = 不消耗）
 *  附庸税率范围按「对钱 / 对粮」两个税种分别下发 */
export const vassalCosts = {
  depriveCost: { money: 0, food: 0, troops: 0, premium: 0, honor: 0 },
  defyCost: { money: 0, food: 0, troops: 0, premium: 0, honor: 0 },
  rebelCost: { money: 0, food: 0, troops: 0, premium: 0, honor: 0 },
  cabinetRebelCost: { money: 0, food: 0, troops: 0, premium: 0, honor: 0 },
  rebelPrice: { vassal: 0, cabinet: 0 },
  rebelPriceMax: 0,
  cabinetRebelPriceMax: 0,
  rebelPriceLevels: [],
  cabinetRebelPriceLevels: [],
  taxMoneyMin: 0,
  taxMoneyMax: 100,
  taxFoodMin: 0,
  taxFoodMax: 100,
  cabinetMax: 3,
  lordCabinetCount: 0,
};

/** 服务端统一对局时钟（由 game-start / resources 下发）：第几天、这一天开始时刻、一天多少秒、本局开局时刻 */
export const roundClock = { day: 0, dayStartedAt: 0, daySeconds: 0, serverOffsetMs: 0, roundStartedAt: 0 };

/** 刚占领城池的保护：{ cityId, until }，until 是服务端时间戳 */
export const occupationShields = { list: [] };

export function occupationShieldOf(cityId) {
  const now = Date.now() + (Number(roundClock.serverOffsetMs) || 0);
  const id = String(cityId || '');
  for (const row of occupationShields.list) {
    if (row && String(row.cityId) === id && Number(row.until) > now) return row;
  }
  return null;
}

/** 自己在对局里的当前资源（服务端权威，随 resources 消息更新） */
export const myResources = { money: 0, food: 0, troops: 0, honor: 0 };

/** 自己当天的产出（服务端按各城底数 + 建筑产出算好后下发） */
export const myDailyOutput = { money: 0, food: 0, troops: 0, stratagem: 0 };

/** 每日总产出：各城（每日最低系统产出 + 建筑产出）之和 + 名下附庸税款（操作区右侧展示） */
export const myTotalDailyOutput = { money: 0, food: 0 };

/** 自己已有的建筑数量（服务端下发，已完成 + 在建） */
export const myBuildingCount = { value: 0 };

/** 自己的建筑明细：已完成 / 在建（随 resources 消息更新） */
export const myBuildings = { completed: [], pending: [] };

/** 巧匠营建结束时刻。覆盖到的主公和内阁在这之前，在建倒计时显示加速。 */
export const myBuildBoost = { until: 0 };

/** 府兵征募结束时刻。领主和内阁在这之前，招兵进度显示加速。 */
export const myRecruitBoost = { until: 0, percent: 0 };

/** 主城里尚未派出的疑兵。只在自己的资源消息里更新。 */
export const myDecoys = { count: 0 };

/** 自己当前拥有的城池（随 resources 消息更新；按数组保存以支持多城） */
export const myCities = { list: [] };

/** 中立城已建成建筑清单（随 game-start / resources 更新；用于放火指定建筑） */
export const neutralCities = { list: [] };

/** 自己的元宝余额（账号级，登录下发 / 后台通过订单后推送；跨对局保留） */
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

/** 驰援模式：true 时点击本势力正在交战的城池核心，把部队派去加入守军 */
export const reinforcePick = { active: false, marchId: '' };

/** 领主技能：点地图格子选目标 */
export const lordHexPick = { active: false };

/** 图穷匕见：点地图上的城池核心后直接发动 */
export const daggerCityPick = { active: false, sourceCityId: '', buildingKey: '' };

/** 放火、策反、盗窃、情报：点技能后在地图上选非己方城池。放火再在操作区选建筑。 */
export const schemeCityPick = {
  active: false,
  skill: '',
  sourceCityId: '',
  buildingKey: '',
  ids: new Set(),
  targetCityId: '',
  targetCityName: '',
  targetOwnerId: '',
  buildingId: '',
  buildingName: '',
};

/** 城防里建造堡垒：点当前城的非核心领地格 */
export const fortressPick = { active: false, cityId: '', kind: '' };

/** 自己设下的伏兵。只存在于使用者客户端，别人看不到这些格子。 */
export const myAmbushes = { list: [], name: '', effect: '' };

/** 所有玩家的行军路线与交战快照（服务端 march-state 广播） */
export const marchView = {
  marches: [],
  battles: [],
  serverNow: 0,
  receivedAt: 0,
  offsetMs: 0,
  /** 目前见过的最快时钟差。晚到的包更慢，不能拿来把部队标记往回拉。 */
  offsetAim: 0,
  offsetTick: 0,
  clockReady: false,
  /** 路线形状、颜色或显隐变了才加一。画布用这个数判断要不要重画路线，不用每帧把路径拼成字符串。 */
  routeVersion: 0,
  routeSignature: 0,
  /** 还在生效的据水断桥。所有玩家都能看到城池闪烁，非本势力部队在城里减速。 */
  bridges: [],
  fortresses: [],
  estates: [],
};

/**
 * 用服务端时间校正行军时钟。
 * 每个包的时间戳都比真实服务器时间晚一个传输延迟。延迟一变就把 offset 改掉的话，
 * 部队标记会先停住（时钟被拨回），下一包延迟变小再突然往前跳一截。
 * 只采纳更快的样本，并且在画面里慢慢追上，标记就按原速度往前走。
 */
export function syncMarchClock(serverNow) {
  const stamped = Number(serverNow);
  if (!Number.isFinite(stamped) || stamped <= 0) return;
  const sample = stamped - Date.now();
  marchView.serverNow = stamped;
  marchView.receivedAt = Date.now();
  if (!marchView.clockReady) {
    marchView.offsetMs = sample;
    marchView.offsetAim = sample;
    marchView.offsetTick = Date.now();
    marchView.clockReady = true;
    return;
  }
  if (sample > marchView.offsetAim) marchView.offsetAim = sample;
}

/** 行军绘制用的服务器时间。落后的校正按实时间的一小部分补上，避免标记瞬移。 */
export function marchServerNow() {
  const now = Date.now();
  if (marchView.clockReady && marchView.offsetAim > marchView.offsetMs) {
    const last = marchView.offsetTick || now;
    const dt = Math.max(0, Math.min(40, now - last));
    if (dt > 0) {
      const step = Math.min(marchView.offsetAim - marchView.offsetMs, Math.max(0.5, dt * 0.2));
      marchView.offsetMs += step;
    }
  }
  marchView.offsetTick = now;
  return now + (Number(marchView.offsetMs) || 0);
}

export function resetMarchClock() {
  marchView.serverNow = 0;
  marchView.receivedAt = 0;
  marchView.offsetMs = 0;
  marchView.offsetAim = 0;
  marchView.offsetTick = 0;
  marchView.clockReady = false;
}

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
  document.dispatchEvent(new CustomEvent('rts-enter-game'));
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
  apply(vassalCosts.cabinetRebelCost, src.cabinetRebelCost || src.rebelCost, src.cabinetRebelCostMoney ?? src.rebelCostMoney);
  const price = src.rebelPrice && typeof src.rebelPrice === 'object' ? src.rebelPrice : {};
  vassalCosts.rebelPrice.vassal = Math.max(0, Math.round(Number(price.vassal) || 0));
  vassalCosts.rebelPrice.cabinet = Math.max(0, Math.round(Number(price.cabinet) || 0));
  const priceMax = (value) => {
    const n = Math.round(Number(value));
    return Number.isFinite(n) ? Math.max(0, Math.min(10, n)) : 0;
  };
  if (src.rebelPriceMax !== undefined) vassalCosts.rebelPriceMax = priceMax(src.rebelPriceMax);
  if (src.cabinetRebelPriceMax !== undefined) vassalCosts.cabinetRebelPriceMax = priceMax(src.cabinetRebelPriceMax);
  const copyLevels = (rows) => (Array.isArray(rows) ? rows.slice(0, 10).map((row) => {
    const rebel = { money: 0, food: 0, troops: 0, premium: 0, honor: 0 };
    const upgrade = { money: 0, food: 0, troops: 0, premium: 0, honor: 0 };
    const source = row && typeof row === 'object' ? row : {};
    for (const key of ['money', 'food', 'troops', 'premium', 'honor']) {
      rebel[key] = Math.max(0, Math.round(Number(source.rebel && source.rebel[key]) || 0));
      upgrade[key] = Math.max(0, Math.round(Number(source.upgrade && source.upgrade[key]) || 0));
    }
    return { rebel, upgrade };
  }) : []);
  if (Array.isArray(src.rebelPriceLevels)) vassalCosts.rebelPriceLevels = copyLevels(src.rebelPriceLevels);
  if (Array.isArray(src.cabinetRebelPriceLevels)) vassalCosts.cabinetRebelPriceLevels = copyLevels(src.cabinetRebelPriceLevels);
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
  const cabinetMax = Math.round(Number(src.cabinetMax));
  vassalCosts.cabinetMax = Number.isFinite(cabinetMax) ? Math.max(0, Math.min(99, cabinetMax)) : 3;
  const lordCabinetCount = Math.round(Number(src.lordCabinetCount));
  vassalCosts.lordCabinetCount = Number.isFinite(lordCabinetCount) ? Math.max(0, lordCabinetCount) : 0;
}

const exitGameHooks = [];

/** 离开对局时清掉各模块里不属于大厅的缓存（任务列表等） */
export function onExitGame(hook) {
  exitGameHooks.push(hook);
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
  vassalCosts.cabinetRebelCost = { money: 0, food: 0, troops: 0, premium: 0, honor: 0 };
  vassalCosts.rebelPrice.vassal = 0;
  vassalCosts.rebelPrice.cabinet = 0;
  vassalCosts.rebelPriceMax = 0;
  vassalCosts.cabinetRebelPriceMax = 0;
  vassalCosts.rebelPriceLevels = [];
  vassalCosts.cabinetRebelPriceLevels = [];
  vassalCosts.taxMoneyMin = 0;
  vassalCosts.taxMoneyMax = 100;
  vassalCosts.taxFoodMin = 0;
  vassalCosts.taxFoodMax = 100;
  vassalCosts.cabinetMax = 3;
  vassalCosts.lordCabinetCount = 0;
  roundClock.day = 0;
  roundClock.dayStartedAt = 0;
  roundClock.daySeconds = 0;
  roundClock.roundStartedAt = 0;
  myDailyOutput.money = 0;
  myDailyOutput.food = 0;
  myDailyOutput.troops = 0;
  myDailyOutput.stratagem = 0;
  myTotalDailyOutput.money = 0;
  myTotalDailyOutput.food = 0;
  myBuildingCount.value = 0;
  myBuildings.completed = [];
  myBuildings.pending = [];
  myBuildBoost.until = 0;
  myRecruitBoost.until = 0;
  myRecruitBoost.percent = 0;
  myDecoys.count = 0;
  myCities.list = [];
  neutralCities.list = [];
  me.hasCity = true;
  me.capitalMove = null;
  for (const key of Object.keys(myShopPurchased)) delete myShopPurchased[key];
  lobby.buildings = [];
  attackState.active = false;
  attackState.target = null;
  marchView.marches = [];
  marchView.battles = [];
  marchView.bridges = [];
  marchView.routeSignature = 0;
  marchView.routeVersion += 1;
  resetMarchClock();
  for (const hook of exitGameHooks) hook();
}

/** 只有收到进入游戏推送、且房间仍在对局中（或结算中）时才铺开对局画面 */
export function inGameView() {
  return enteredGame && (lobby.phase === 'playing' || lobby.phase === 'result');
}

/** 城池格子编码：城下标用双位十六进制（00-ff），空地 ".."；旧版单字符表仅作兼容识别 */
export const EMPTY_TILE = '.';
export const EMPTY_CODE = '..';
export const MAX_CITIES = 256;
export const CITY_TILE_CHARS = '0123456789abcdefghijklmnopqrstuvwxyz';

/** 城下标 → 双位编码 */
export function cityTileChar(index) {
  if (!Number.isInteger(index) || index < 0 || index >= MAX_CITIES) return '';
  return index.toString(16).padStart(2, '0');
}

/** 格子编码 → 城下标；空地/非法返回 -1 */
export function tileIndexOfCode(code) {
  if (!code || code === EMPTY_CODE || code === EMPTY_TILE) return -1;
  const n = parseInt(code, 16);
  return Number.isInteger(n) && n >= 0 && n < MAX_CITIES ? n : -1;
}

/** 取某行第 x 格的编码串（双字符定长）。负坐标不能用 slice，否则会读到行尾。 */
export function tileCodeAt(row, x) {
  if (!Number.isInteger(x) || x < 0) return '';
  return String(row || '').slice(x * 2, x * 2 + 2);
}
