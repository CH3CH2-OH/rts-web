import { AsyncLocalStorage } from 'node:async_hooks';

export const gate = {
  fallbackState: null,
  nextRoomSeq: 1,
  nextRoomDraftSeq: 1,
  nextRuleSetSeq: 1,
};

export const api = {};

export function publishBinding(name, read, write) {
  Object.defineProperty(api, name, { get: read, set: write, enumerable: true, configurable: true });
}

export const rooms = new Map();
export const roomDrafts = [];
export const ruleSets = [];
export const sessions = new Map();

export const roomContext = new AsyncLocalStorage();

export const state = new Proxy(
  {},
  {
    get(_target, key) {
      const s = roomContext.getStore() || gate.fallbackState;
      return s ? s[key] : undefined;
    },
    set(_target, key, value) {
      const s = roomContext.getStore() || gate.fallbackState;
      if (s) s[key] = value;
      return true;
    },
  },
);

export function createRoomState() {
  return {
    startedAt: Date.now(),
    players: new Map(), // uid -> { uid, id, name, role, seat, ready, ip, ws, joinedAt, seq }
    phase: 'lobby', // lobby | countdown | playing
    // 开局加载门：uid -> 0-100。全员到 100 或超时后才放进战场
    loadReady: new Map(),
    loadGoSent: false,
    loadTimer: null,
    // 本局参与者（开局那一刻在场的玩家 uid）；对局中途登录/补位的人不在里面，只留在大厅等下一局
    roundPlayers: new Set(),
    // 本局玩家快照（uid -> {id,name,seat,color,cityId}）：玩家离线/退出后仍保留，用于重连和挂机产出
    roundProfiles: new Map(),
    // 本局人物属性（uid -> {politics, commerce, military}），开局各随机 0-20，重连不重摇
    playerTraits: new Map(),
    // 本局 NPC 卡池：开局从后台目录复制。available 是尚未抽出的 id；pending / owned 按玩家 uid
    npcCards: [],
    npcAvailable: [],
    npcPending: new Map(),
    npcOwned: new Map(),
    npcPosts: new Map(),
    npcOffices: new Map(),
    npcCaptives: new Map(),
    npcRansoms: new Map(),
    captiveNotices: new Map(),
    playerGender: new Map(),
    npcMarried: new Map(),
    npcBreed: new Map(),
    npcBreedCounts: new Map(),
    offspring: new Map(),
    kinshipOffers: new Map(),
    kinshipLinks: [],
    nextKinshipId: 1,
    // 本局主动「退出本局」的玩家；荣誉/血战模式下房间不结束，玩家可重新回到房间继续
    roundLeft: new Set(),
    // 中途退出时的势力宗主。结算时势力赢了不给分，输了仍按爵位扣分。
    roundExitFaction: new Map(),
    // 争霸模式只剩一名活跃玩家时，等待他选择「继续争霸 / 登基」；存 uid 以便重连补弹
    hegemonySoloPromptUid: '',
    // 结算状态：{ winnerUid, mode, label, reason, at, returnAt }
    roundResult: null,
    // 结算界面 10 秒倒计时：到点自动结束本局、房间回到空闲（玩家仍留在房间里）
    resultTimer: null,
    resultReturnAt: 0,
    // 占领全部最高等级城池后、进入结算前的倒计时。until 是结束时间戳
    settleCountdown: null,
    settleTimer: null,
    roundSnapshotSavedAt: 0,
    countdown: 0,
    countdownTimer: null,
    round: 0,
    roundTimer: null,
    roundStartedAt: 0,
    // 出征部队：mid -> { id, uid, playerId, playerName, role, targetCityId, targetCityName,
    //   target, from, path, speedMs, startAt, arriveAt, troops, initialTroops, status, battleId }
    marches: new Map(),
    nextMarchId: 1,
    // 正在进行的城池交战：bid -> { id, cityId, cityName, target, attacker..., defender..., startedAt, durationMs, ... }
    battles: new Map(),
    nextBattleId: 1,
    marchTimer: null,
    nextSeq: 1, // 在线玩家的进场序号：大厅列表、重新排座、候补补位都按它排序
    cityAssignments: new Map(), // 本局主城：uid -> city.id（兼容旧逻辑；完整归属看 cityOwners / player.cityIds）
    cityOwners: new Map(), // 城池归属：cityId -> uid（一人可持多城，攻占/分封都改这里）
    // 刚占领并设完驻军的城：cityId -> 保护结束的时间戳。期间其他玩家不能攻打这座城
    occupationShields: new Map(),
    // 本局随机出来的城池等级：cityId -> level。地图只保存各等级数量，开局再随机落位
    runtimeCityLevels: new Map(),
    // 城防：cityId -> { level, hp }。level 0 表示没有城防，hp 是还能抵消的攻方兵力
    cityDefense: new Map(),
    // 堡垒：`${x},${y}` -> { cityId, x, y, absorbLeft }
    fortresses: new Map(),
    // 农庄 / 市场：`${x},${y}` -> { kind, cityId, x, y, defenseLeft, buildMoney }
    estates: new Map(),
    // 2 级以上中立城运行态：cityId -> { cityId, level, troops, buildings:[{id,name}] }
    neutralCities: new Map(),
    // 服务端统一对局时钟：day 从 1 开始，dayStartedAt 是「这一天」的开始时刻（毫秒）
    day: 0,
    dayStartedAt: 0,
    dayTimer: null,
    // 本局目标进度：uid -> { capture, done }。每次开局清空，同一目标一局只能完成一次
    goalProgress: new Map(),
    // 本局资源账本（uid -> {money, food, troops, honor}）：存在服务端，重连的玩家也按它恢复
    // 钱粮兵现在以每座城自己的库存为准，这里的对象是各城库存的聚合视图；荣誉仍按玩家记账。
    roundResources: new Map(),
    // 每座城池自己的钱粮兵库存：cityId -> {money, food, troops}
    cityResources: new Map(),
    // 荣誉按玩家记账（不随城池走）
    roundHonor: new Map(),
    // 幕府计谋运行态：uid -> { blockActive, blockSince, blockPaidDay, cooldowns:{...}, results:[...] }
    schemeState: new Map(),
    // 计谋冷却结束的结果定时器；一局结束/解散时统一清掉
    schemeTimers: new Set(),
    nextSchemeResultId: 1,
    // 本局商店购买计数（uid -> {商品id: 已购数量}）：用于「购买上限」按单个玩家累计
    shopPurchases: new Map(),
    // 招兵冷却：cityId -> 冷却结束的游戏内天数（旧批次冷却；新招兵改为逐个倒计时）
    recruitCooldowns: new Map(),
    // 逐个招兵：cityId -> { uid, total, done, startedAt, finishAt, payKind, price, amount, waitingPay, payNotified }
    recruitJobs: new Map(),
    // 不足 1 单位货币的招兵尾数：cityId -> 千分之一货币，凑满 1 再扣
    recruitAccrual: new Map(),
    recruitTimer: null,
    recruitSettling: false,
    // 运输冷却：源城 cityId -> 冷却结束的毫秒时间戳
    transportCooldowns: new Map(),
    // 运输任务：id -> { id, uid, sourceCityId, targetCityId, loads, periodic, status, cycleMs, startedAt, finishAt }
    transportTasks: new Map(),
    nextTransportTaskId: 1,
    // 已达成、尚未交付的玩家交易。服务器扣下双方提供物后保管，到点再交给对方
    tradeTasks: new Map(),
    nextTradeTaskId: 1,
    // 迁都：uid -> { cityId, cityName, startedAt, finishAt }。进行中时不能再发起
    capitalMoves: new Map(),
    // 本局玩家已完成的建筑（uid -> [{id, name, completedAt}]）：每日产出只按这里算
    roundBuildings: new Map(),
    // 本局正在建造的建筑（uid -> [{key, id, name, startedAt, finishAt}]）
    roundBuildQueue: new Map(),
    // 建造完成定时器；一局结束/解散时统一清掉
    buildTimers: new Set(),
    // 本局建造 key -> 定时器，取消建造时按 key 精确停表
    buildTimerByKey: new Map(),
    nextBuildKey: 1,
    // 宗主 / 附庸关系：vassalUid -> { lordUid, taxMoneyRate, taxFoodRate, record }（每局重来，随快照保存）
    vassalInfo: new Map(),
    // 叛乱次数按玩家累加，换领主不清零。uid -> count。新一局才清掉
    vassalRebelCounts: new Map(),
    // 脱离后暂存的附庸统计。回到同一个领主时接上；换成别的领主就丢掉
    vassalRecordKeep: new Map(),
    // 尚未结束的助战部队：marchId -> { uid, lordUid, sent, refunded }
    vassalAssistPending: new Map(),
    // 领主已提升的叛乱代价等级：uid -> { vassal, cabinet }。0 级用规则里的基础叛乱消耗
    rebelPriceLevels: new Map(),
    // 旧档的城内阁（cityId -> vassalUid）。读档时并入附庸关系上的 cabinet 标记后清空
    cityCabinet: new Map(),
    // lordUid -> Set<vassalUid>，便于快速找某位宗主名下的附庸
    vassals: new Map(),
    // 刚打赢城池战后待攻方选择的「附庸 / 劫掠」机会：offerId -> {...}
    vassalOffers: new Map(),
    nextVassalOfferId: 1,
    // 玩家操作面板的邀请内阁 / 申请内阁：requestId -> {id, kind, fromUid, targetUid, createdAt, expiresAt}
    vassalRequests: new Map(),
    nextVassalRequestId: 1,
    // `${fromUid}:${targetUid}` -> 该发起者再次向这名玩家发起附庸的冷却结束时间戳
    vassalRequestCooldowns: new Map(),
    // 附庸向领主申请成为内阁：requestId -> {id, fromUid, targetUid, createdAt, expiresAt}
    cabinetApplyRequests: new Map(),
    nextCabinetApplyId: 1,
    // 附庸或内阁把副城赠给领主，等领主同意：requestId -> {id, fromUid, targetUid, cityId, cityName, fromName, createdAt, expiresAt}
    cityGiftOffers: new Map(),
    nextCityGiftId: 1,
    // vassalUid -> 被领主拒绝后，再次申请内阁的冷却结束时间戳
    cabinetApplyCooldowns: new Map(),
    // 宗主征调：orderId -> {id, lordUid, vassalUid, cityId, cityName, createdAt, expiresAt}
    vassalOrders: new Map(),
    nextVassalOrderId: 1,
    // 领主驰援：orderId -> {id, lordUid, vassalUid, status, cities, dispatchBy, rejectUntil}
    reliefOrders: new Map(),
    nextReliefOrderId: 1,
    // 就绪征召超时后，`${lordUid}:${vassalUid}` -> 冷却结束时间戳
    conscriptCooldowns: new Map(),
    // 被宗主剥夺过附庸身份的玩家：本局内禁用建造 / 攻打 / 附属 / 部队 / 商店 / 我的等操作
    roundDeprived: new Set(),
    // 交易请求：tradeId -> {id, fromUid, toUid, give:{key,qty}, want:{key,qty}, createdAt, expiresAt}
    tradeOffers: new Map(),
    nextTradeOfferId: 1,
  };
}

export function currentRoom() {
  const s = roomContext.getStore() || gate.fallbackState;
  for (const room of rooms.values()) if (room.state === s) return room;
  return null;
}

export function currentRoomId() {
  const room = currentRoom();
  return room ? room.id : '';
}

export function inRoom(room, fn) {
  if (!room) return fn();
  return roomContext.run(room.state, fn);
}

export function forEachRoom(fn) {
  for (const room of [...rooms.values()]) inRoom(room, () => fn(room));
}

export function send(ws, msg) {
  if (!ws || ws.readyState !== 1) return;
  ws.send(JSON.stringify(msg));
}

/** 同一份 JSON 发给多名玩家时用，避免每人再序列化一次。 */
export function sendRaw(ws, data) {
  if (!ws || ws.readyState !== 1) return;
  ws.send(data);
}

export function broadcast(msg, exceptUid = null) {
  const data = JSON.stringify(msg);
  for (const p of state.players.values()) {
    if (p.uid === exceptUid) continue;
    if (p.ws && p.ws.readyState === 1) p.ws.send(data);
  }
}

export function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

export function readJsonBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('too-large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('bad-json'));
      }
    });
    req.on('error', reject);
  });
}
