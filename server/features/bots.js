/**
 * 机器人实例。对局需要补空位时坐进房间，对局结束离开。
 * 入局时抄一份方案。可见数据在 botFacts，房间逻辑地图在 botMap，局内操作在 botCommands。
 * 事实更新后按方案模型走一轮：并行的胜负和过日子各最多发一条指令。
 */

import { DATA_DIR, loadBotConfig as dbLoadBotConfig, saveBotConfig as dbSaveBotConfig } from '../db/index.js';
import { citiesTouch } from '../attackTarget.js';
import { defaultBotConfig, normalizeBotConfig } from '../botConfig.js';
import { normalizeBotRoster, rosterEntryForIndex } from '../botRoster.js';
import { seizeChoiceArgs, defaultBotThresholds, syncBotProbes } from '../botActions.js';
import {
  appendBotLogLine,
  botBrainAlreadyLogged,
  botLogFilePath,
  compactBotQuery,
  ensureBotMatchLog,
  ownCityLogRows,
  pruneBotLogs,
  safeBotLog,
} from '../botLog.js';
import { defaultBotScheme, normalizeBotScheme, normalizeBotSchemeStore, runBotScheme, schemeHasPhaseOneActions } from '../botScheme.js';
import { assembleBotThink, battleAbortIssues, capBotIssues, heldAttackRecallIssues } from '../botThink.js';
import { compactBotPlan } from '../botPlan.js';
import { runBotWeights } from '../botWeights.js';
import { dispatchMessage } from '../registry.js';
import { api, currentRoom, inRoom, publishBinding, rooms, send, state } from '../runtime.js';

const stored = dbLoadBotConfig() || {};
const storedSchemes = normalizeBotSchemeStore(stored);
let botSchemes = storedSchemes.schemes.map((scheme) => {
  if (!scheme || scheme.id !== 'default' || schemeHasPhaseOneActions(scheme)) return scheme;
  const parsed = normalizeBotScheme(defaultBotScheme());
  return parsed.ok ? parsed.scheme : scheme;
});
let botWeights = (() => {
  const parsed = normalizeBotConfig(stored.weights);
  return parsed.ok ? parsed.config : defaultBotConfig();
})();
let botRoster = normalizeBotRoster(stored.roster).roster;
if (JSON.stringify(botSchemes) !== JSON.stringify(storedSchemes.schemes)) {
  dbSaveBotConfig({ schemes: botSchemes, weights: botWeights, roster: botRoster });
}

publishBinding('botSchemes', () => botSchemes, (value) => {
  const parsed = normalizeBotSchemeStore({ schemes: value });
  botSchemes = parsed.schemes;
});
publishBinding('botWeights', () => botWeights, (value) => {
  const parsed = normalizeBotConfig(value);
  botWeights = parsed.ok ? parsed.config : defaultBotConfig();
});
publishBinding('botRoster', () => botRoster, (value) => {
  botRoster = normalizeBotRoster(value).roster;
});

const SKIP_ORIGINS = new Set(['match', 'ranked', 'tutorial']);

export function isBot(player) {
  return !!(player && player.bot === true);
}

/** 这一局要补哪些空位。没有真人、没开开关、或座位已满时为空。 */
export function botSeatPlan({ fillEmpty, count, capacity, humanSeats, closedSeats, origin }) {
  if (SKIP_ORIGINS.has(origin)) return [];
  if (fillEmpty !== true) return [];
  const seats = Array.isArray(humanSeats) ? humanSeats.map((seat) => Number(seat)).filter((seat) => seat > 0) : [];
  if (!seats.length) return [];
  const n = Math.max(0, Math.min(12, Math.round(Number(count) || 0)));
  if (!n) return [];
  const cap = Math.max(1, Math.min(12, Math.round(Number(capacity) || 0)));
  const used = new Set(seats);
  const closed = new Set((Array.isArray(closedSeats) ? closedSeats : []).map((seat) => Number(seat)));
  const open = [];
  for (let seat = 1; seat <= cap; seat += 1) {
    if (!used.has(seat) && !closed.has(seat)) open.push(seat);
  }
  return open.slice(0, n);
}

function roomBotRule() {
  const conf = typeof api.cfg === 'function' ? api.cfg() : null;
  const bots = conf && conf.bots;
  const room = currentRoom();
  return {
    fillEmpty: !!(bots && bots.fillEmpty === true),
    count: bots ? bots.count : 0,
    schemeId: bots && bots.schemeId ? String(bots.schemeId) : 'default',
    capacity: conf ? conf.capacity : 0,
    origin: room && room.origin ? room.origin : '',
    closedSeats: room && Array.isArray(room.closedSeats) ? room.closedSeats : [],
  };
}

function humanSeatNumbers() {
  const seats = [];
  for (const player of state.players.values()) {
    if (!player || player.role !== 'player' || isBot(player)) continue;
    const seat = Number(player.seat) || 0;
    if (seat > 0) seats.push(seat);
  }
  return seats;
}

function planForRoom() {
  const rule = roomBotRule();
  return botSeatPlan({
    fillEmpty: rule.fillEmpty,
    count: rule.count,
    capacity: rule.capacity,
    humanSeats: humanSeatNumbers(),
    closedSeats: rule.closedSeats,
    origin: rule.origin,
  });
}

function nextBotUid() {
  let lowest = 0;
  for (const room of rooms.values()) {
    const players = room && room.state && room.state.players;
    if (!players) continue;
    for (const player of players.values()) {
      const uid = Number(player && player.uid) || 0;
      if (uid < lowest) lowest = uid;
    }
    const tutorialUid = Number(room && room.tutorial && room.tutorial.botUid) || 0;
    if (tutorialUid < lowest) lowest = tutorialUid;
  }
  return lowest - 1;
}

function schemeById(schemeId) {
  const id = String(schemeId || 'default');
  return botSchemes.find((scheme) => scheme.id === id)
    || botSchemes.find((scheme) => scheme.id === 'default')
    || botSchemes[0]
    || defaultBotScheme();
}

function schemeSnapshot(schemeId) {
  const scheme = schemeById(schemeId);
  return JSON.parse(JSON.stringify(scheme));
}

function weightSnapshot() {
  const parsed = normalizeBotConfig(api.botWeights || defaultBotConfig());
  return JSON.parse(JSON.stringify(parsed.ok ? parsed.config : defaultBotConfig()));
}

function pickLordId() {
  const list = Array.isArray(api.lordCatalog) ? api.lordCatalog : [];
  if (!list.length) return 0;
  const lord = list[Math.floor(Math.random() * list.length)];
  return lord && lord.id ? Number(lord.id) : 0;
}

function clearMatchBots() {
  if (!state.players) return [];
  const gone = [];
  for (const player of [...state.players.values()]) {
    if (!isBot(player)) continue;
    state.players.delete(player.uid);
    if (state.roundPlayers) state.roundPlayers.delete(player.uid);
    gone.push(player.name);
  }
  return gone;
}

function seatMatchBots() {
  clearMatchBots();
  const seats = planForRoom();
  if (!seats.length || !state.players) return [];
  const rule = roomBotRule();
  const names = [];
  for (const seat of seats) {
    const uid = nextBotUid();
    const lordId = pickLordId();
    const entry = rosterEntryForIndex(api.botRoster, seats.indexOf(seat), { schemeId: rule.schemeId });
    const name = entry.name;
    const badge = typeof api.factionBadgeForColor === 'function'
      ? api.factionBadgeForColor('')
      : { glyph: '', color: '', key: '' };
    const player = {
      uid,
      id: `B${Math.abs(uid)}`,
      name,
      avatar: '',
      lordId,
      lordRandom: !lordId,
      role: 'player',
      seat,
      color: '',
      badge: badge.glyph || '',
      badgeColor: badge.color || '',
      badgeKey: badge.key || '',
      ready: true,
      bot: true,
      botBrain: entry.brain,
      botScheme: entry.brain === 'scheme' ? schemeSnapshot(entry.schemeId) : schemeSnapshot(rule.schemeId),
      botWeightConfig: weightSnapshot(),
      botMind: entry.brain === 'weights'
        ? { day: 0, actions: 0, goal: '', rejected: {}, probes: {} }
        : { branches: {}, rejected: {}, probes: {} },
      botCommands: botCommandCatalog(),
      ip: '',
      ws: null,
      token: '',
      inGame: false,
      cityId: '',
      homeCityId: '',
      cityIds: [],
      joinedAt: Date.now(),
      seq: state.nextSeq++,
      windowStart: Date.now(),
      windowCount: 0,
    };
    state.players.set(uid, player);
    names.push(name);
  }
  if (names.length) console.log(`[机器人] ${names.join('、')} 入座`);
  return names;
}

function restoreMatchBots() {
  if (!state.players || !state.roundPlayers) return [];
  const rule = roomBotRule();
  const names = [];
  for (const rawUid of state.roundPlayers) {
    const uid = Number(rawUid);
    if (!(uid < 0)) continue;
    if (state.roundLeft && state.roundLeft.has(uid)) continue;
    const existing = state.players.get(uid);
    if (existing && isBot(existing)) continue;
    const profile = (state.roundProfiles && state.roundProfiles.get(uid)) || {};
    const brain = profile.botBrain === 'weights' ? 'weights' : 'scheme';
    const schemeId = profile.botSchemeId || rule.schemeId;
    const player = {
      uid,
      id: profile.id || `B${Math.abs(uid)}`,
      name: profile.name || `机器人${Math.abs(uid)}`,
      avatar: profile.avatar || '',
      lordId: Number(profile.lordId) || 0,
      lordRandom: false,
      role: 'player',
      seat: Number(profile.seat) || 0,
      color: profile.color || '',
      badge: profile.badgeText || '',
      badgeColor: profile.badgeColor || '',
      badgeKey: '',
      ready: true,
      bot: true,
      botBrain: brain,
      botScheme: brain === 'scheme' ? schemeSnapshot(schemeId) : schemeSnapshot(rule.schemeId),
      botWeightConfig: weightSnapshot(),
      botMind: brain === 'weights'
        ? { day: 0, actions: 0, goal: '', rejected: {}, probes: {} }
        : { branches: {}, rejected: {}, probes: {} },
      botCommands: botCommandCatalog(),
      ip: '',
      ws: null,
      token: '',
      inGame: true,
      cityId: profile.cityId || '',
      homeCityId: profile.homeCityId || profile.cityId || '',
      cityIds: Array.isArray(profile.cityIds) ? profile.cityIds.slice() : [],
      joinedAt: Date.now(),
      seq: state.nextSeq++,
      windowStart: Date.now(),
      windowCount: 0,
    };
    if (typeof api.applyFactionBadgeFields === 'function') api.applyFactionBadgeFields(player, profile);
    state.players.set(uid, player);
    names.push(player.name);
  }
  if (names.length) console.log(`[机器人] ${names.join('、')} 按快照回到座位`);
  return names;
}

function profileBrief(uid) {
  if (typeof api.relationProfile !== 'function') return { id: '', name: '' };
  const row = api.relationProfile(uid) || {};
  return { id: row.id || '', name: row.name || '' };
}

function diplomacyFacts(uid) {
  const id = Number(uid);
  const now = Date.now();
  const requests = [];
  const bags = [
    [state.vassalRequests, ''],
    [state.cabinetApplyRequests, 'cabinet-apply'],
  ];
  for (const [bag, forcedKind] of bags) {
    if (!bag) continue;
    for (const request of bag.values()) {
      if (!request || now > Number(request.expiresAt)) continue;
      const kind = forcedKind || request.kind || '';
      if (Number(request.targetUid) === id) {
        const from = profileBrief(request.fromUid);
        requests.push({
          id: request.id,
          kind,
          role: 'incoming',
          fromId: from.id,
          fromName: from.name,
          expiresAt: Number(request.expiresAt) || 0,
        });
      } else if (Number(request.fromUid) === id) {
        const target = profileBrief(request.targetUid);
        requests.push({
          id: request.id,
          kind,
          role: 'outgoing',
          targetId: target.id,
          targetName: target.name,
          expiresAt: Number(request.expiresAt) || 0,
        });
      }
    }
  }
  const orders = [];
  const liveOrder = new Set(['choosing', 'pending', 'preparing', 'ready', 'obeyed', 'defied']);
  if (state.vassalOrders) {
    for (const order of state.vassalOrders.values()) {
      if (!order || !liveOrder.has(order.status)) continue;
      const vassal = Number(order.vassalUid) === id;
      const lord = Number(order.lordUid) === id;
      if (!vassal && !lord) continue;
      const other = profileBrief(vassal ? order.lordUid : order.vassalUid);
      orders.push({
        id: order.id,
        role: vassal ? 'vassal' : 'lord',
        status: order.status,
        cityId: order.cityId || '',
        cityName: order.cityName || '',
        otherId: other.id,
        otherName: other.name,
        decideBy: Number(order.decideBy) || 0,
        expiresAt: Number(order.expiresAt) || 0,
      });
    }
  }
  let applyCooldownUntil = 0;
  if (state.cabinetApplyCooldowns) {
    const until = Number(state.cabinetApplyCooldowns.get(String(id))) || 0;
    if (until > now) applyCooldownUntil = until;
  }
  return {
    relations: typeof api.relationsPayload === 'function' ? api.relationsPayload() : [],
    costs: typeof api.vassalCostsFor === 'function' ? api.vassalCostsFor(id) : null,
    requests,
    orders,
    applyCooldownUntil,
  };
}

function victoryFacts() {
  const conf = typeof api.cfg === 'function' ? api.cfg() || {} : {};
  const victoryMode = conf.victoryMode || 'honor';
  const roundSeconds = Math.max(0, Math.round(Number(conf.roundSeconds) || 0));
  const roundStartedAt = Number(state.roundStartedAt) || 0;
  const timed = victoryMode !== 'blood' && roundSeconds > 0 && roundStartedAt > 0;
  return {
    roomMode: typeof api.roomMode === 'function' ? api.roomMode() : '',
    roomModeName: typeof api.roomModeName === 'function' ? api.roomModeName() : '',
    victoryMode,
    victoryModeName: typeof api.victoryLabel === 'function' ? api.victoryLabel(victoryMode) : '',
    victoryHonor: Math.max(0, Math.round(Number(conf.victoryHonor) || 0)),
    roundSeconds,
    roundStartedAt,
    endsAt: timed ? roundStartedAt + roundSeconds * 1000 : 0,
  };
}

function ruleFacts() {
  const conf = typeof api.cfg === 'function' ? api.cfg() || {} : {};
  const fromRoom = typeof api.roomBuildings === 'function' ? api.roomBuildings() : null;
  const buildings = Array.isArray(fromRoom) && fromRoom.length
    ? fromRoom
    : (Array.isArray(conf.buildings) ? conf.buildings : []);
  const levels = Array.isArray(conf.battleDamageLevels) ? conf.battleDamageLevels : [];
  return {
    troopFoodPerDay: Math.max(0, Math.floor(Number(conf.troopFoodPerDay) || 0)),
    recruitPrice: Math.max(1, Math.floor(Number(conf.recruitPrice) || 1)),
    recruitPayKind: conf.recruitPayKind || 'money',
    buildingLimit: Math.max(0, Math.floor(Number(conf.buildingLimit) || 0)),
    maxConcurrentBuilds: Math.max(0, Math.floor(Number(conf.maxConcurrentBuilds) || 0)),
    minDailyFood: Math.max(0, Math.floor(Number(conf.minDailyFood) || 0)),
    minDailyMoney: Math.max(0, Math.floor(Number(conf.minDailyMoney) || 0)),
    battleDamageLevels: levels.map((row) => ({
      times: Number(row && row.times) || 0,
      multiplier: Number(row && row.multiplier) || 0,
    })).filter((row) => row.times > 0),
    buildings: buildings.map((row) => ({
      id: row && row.id ? String(row.id) : '',
      costMoney: Math.max(0, Math.floor(Number(row && row.costMoney) || 0)),
      costFood: Math.max(0, Math.floor(Number(row && row.costFood) || 0)),
      costTroops: Math.max(0, Math.floor(Number(row && row.costTroops) || 0)),
      enabled: row && row.enabled !== false,
      maxCount: Math.max(0, Math.floor(Number(row && row.maxCount) || 0)),
      produce: row && row.produce ? String(row.produce) : 'none',
      output: Math.max(0, Math.floor(Number(row && row.output) || 0)),
    })).filter((row) => row.id),
  };
}

function seizeOfferFacts(uid) {
  const id = Number(uid);
  const now = Date.now();
  const rows = [];
  if (!state.vassalOffers) return rows;
  for (const offer of state.vassalOffers.values()) {
    if (!offer || offer.resolved || Number(offer.attackerUid) !== id) continue;
    if (Number(offer.expiresAt) && now > Number(offer.expiresAt)) continue;
    const marches = typeof api.seizeGarrisonRows === 'function' ? api.seizeGarrisonRows(offer) : [];
    rows.push({
      offerId: offer.id,
      cityId: offer.cityId || '',
      expiresAt: Number(offer.expiresAt) || 0,
      canVassal: offer.canVassal !== false,
      neutral: offer.neutral === true,
      marches: marches.map((row) => ({ marchId: row.marchId, troops: row.troops })),
    });
  }
  return rows;
}

function schemeFacts(uid) {
  if (typeof api.schemeStatePayload !== 'function') return null;
  const player = (state.players && state.players.get(Number(uid)))
    || (typeof api.participantObject === 'function' ? api.participantObject(Number(uid)) : null)
    || { uid: Number(uid) };
  const payload = api.schemeStatePayload(player);
  if (!payload || typeof payload !== 'object') return null;
  const { t, ...rest } = payload;
  return rest;
}

function tradePart(part) {
  if (!part || typeof part !== 'object') return null;
  return {
    key: part.key || '',
    qty: Math.max(0, Math.round(Number(part.qty) || 0)),
    captiveId: part.captiveId || '',
    captiveName: part.captiveName || '',
  };
}

function tradeFacts(uid) {
  const id = Number(uid);
  const now = Date.now();
  const rows = [];
  if (!state.tradeOffers) return rows;
  for (const offer of state.tradeOffers.values()) {
    if (!offer || (Number(offer.expiresAt) && now > Number(offer.expiresAt))) continue;
    const incoming = Number(offer.toUid) === id;
    const outgoing = Number(offer.fromUid) === id;
    if (!incoming && !outgoing) continue;
    const other = profileBrief(incoming ? offer.fromUid : offer.toUid);
    rows.push({
      id: offer.id,
      role: incoming ? 'incoming' : 'outgoing',
      otherId: other.id,
      otherName: other.name,
      give: tradePart(offer.give),
      want: tradePart(offer.want),
      expiresAt: Number(offer.expiresAt) || 0,
    });
  }
  return rows;
}

function reliefFacts(uid) {
  const id = Number(uid);
  const rows = [];
  if (!state.reliefOrders) return rows;
  for (const order of state.reliefOrders.values()) {
    if (!order) continue;
    const requester = Number(order.lordUid) === id;
    const helper = Number(order.vassalUid) === id;
    if (!requester && !helper) continue;
    const other = profileBrief(requester ? order.vassalUid : order.lordUid);
    rows.push({
      id: order.id,
      kind: order.kind === 'aid' ? 'aid' : 'relief',
      role: requester ? 'requester' : 'helper',
      status: order.status || '',
      otherId: other.id,
      otherName: other.name,
      targetCityId: order.targetCityId || '',
      cities: (Array.isArray(order.cities) ? order.cities : []).map((city) => ({
        id: city && city.id ? city.id : '',
        name: city && city.name ? city.name : '',
      })),
      rejectUntil: Number(order.rejectUntil) || 0,
      dispatchBy: Number(order.dispatchBy) || 0,
    });
  }
  return rows;
}

function transportFacts(uid) {
  const id = Number(uid);
  const active = (task) => task && !(task.status === 'done' && task.periodic !== true);
  const rowOf = (task, extra = {}) => {
    if (typeof api.transportTaskPublic === 'function') return { ...api.transportTaskPublic(task), ...extra };
    return {
      id: task.id,
      sourceCityId: task.sourceCityId || '',
      sourceCityName: task.sourceCityName || '',
      targetCityId: task.targetCityId || '',
      targetCityName: task.targetCityName || '',
      loads: Array.isArray(task.loads) ? task.loads.map((load) => ({ ...load })) : [],
      periodic: task.periodic === true,
      status: task.status || '',
      cycleMs: Math.max(0, Number(task.cycleMs) || 0),
      startedAt: Number(task.startedAt) || 0,
      finishAt: Number(task.finishAt) || 0,
      pausedRemainingMs: Math.max(0, Number(task.pausedRemainingMs) || 0),
      note: task.note || '',
      ...extra,
    };
  };
  const tasks = [];
  if (state.transportTasks) {
    for (const task of state.transportTasks.values()) {
      if (active(task) && Number(task.uid) === id) tasks.push(rowOf(task));
    }
  }
  if (typeof api.tradeTasksFor === 'function') tasks.push(...api.tradeTasksFor(id));
  const owned = new Set(typeof api.ownedCityIdsOf === 'function' ? api.ownedCityIdsOf(id) : []);
  const incoming = [];
  if (state.transportTasks) {
    for (const task of state.transportTasks.values()) {
      if (!active(task) || !owned.has(task.targetCityId)) continue;
      const sourceOwner = typeof api.cityOwnerOf === 'function' ? api.cityOwnerOf(task.sourceCityId) : null;
      incoming.push(rowOf(task, { ownerName: (sourceOwner && sourceOwner.name) || '' }));
    }
  }
  return { tasks, incoming };
}

/** 这个座位当前看得到的房间数据。隐身行军、看不见的伏兵、别人的疑兵不在里面。 */
export function collectBotFacts(uid) {
  const march = state.marches && typeof api.marchStatePayload === 'function'
    ? api.marchStatePayload(uid)
    : { marches: [], battles: [], bridges: [], fortresses: [], estates: [], serverNow: Date.now() };
  return {
    uid: Number(uid),
    collectedAt: Date.now(),
    serverNow: Number(march.serverNow) || Date.now(),
    victory: victoryFacts(),
    rules: ruleFacts(),
    seizeOffers: seizeOfferFacts(uid),
    resources: typeof api.visibleResourceFacts === 'function' ? api.visibleResourceFacts(uid) : null,
    marches: Array.isArray(march.marches) ? march.marches : [],
    battles: Array.isArray(march.battles) ? march.battles : [],
    bridges: Array.isArray(march.bridges) ? march.bridges : [],
    fortresses: Array.isArray(march.fortresses) ? march.fortresses : [],
    estates: Array.isArray(march.estates) ? march.estates : [],
    ambushes: typeof api.visibleAmbushRows === 'function' ? api.visibleAmbushRows(uid) : [],
    diplomacy: diplomacyFacts(uid),
    schemes: schemeFacts(uid),
    skills: typeof api.lordSkillFacts === 'function' ? api.lordSkillFacts(uid) : [],
    trades: tradeFacts(uid),
    reliefs: reliefFacts(uid),
    transports: transportFacts(uid),
  };
}

function tileCodeAt(row, x) {
  if (typeof api.tileCodeAt === 'function') return api.tileCodeAt(row, x);
  return String(row || '').slice(x * 2, x * 2 + 2);
}

function tileIndexOfCode(code) {
  if (typeof api.tileIndexOfCode === 'function') return api.tileIndexOfCode(code);
  if (!code || code === '..' || code === '.') return -1;
  const n = Number.parseInt(code, 16);
  return Number.isInteger(n) && n >= 0 && n < 256 ? n : -1;
}

function cityIndexAt(map, x, y) {
  if (!map || !Array.isArray(map.grid) || y < 0 || x < 0 || y >= map.height || x >= map.width) return -1;
  return tileIndexOfCode(tileCodeAt(map.grid[y], x));
}

function cityCoreOf(map, city, index) {
  if (Number.isInteger(city.x) && Number.isInteger(city.y)) return { x: city.x, y: city.y };
  const code = typeof api.cityTileChar === 'function'
    ? api.cityTileChar(index)
    : index.toString(16).padStart(2, '0');
  for (let y = 0; y < map.height; y += 1) {
    const row = map.grid[y] || '';
    for (let x = 0; x < map.width; x += 1) {
      if (tileCodeAt(row, x) === code) return { x, y };
    }
  }
  return { x: null, y: null };
}

function mapStamp(live) {
  const cities = Array.isArray(live.cities) ? live.cities : [];
  return `${live.id || ''}:${live.width}x${live.height}:${cities.map((city) => city && city.id).join(',')}`;
}

/** 房间逻辑地图：领地格子、城池坐标、相邻关系。不含地形和装饰。 */
function buildBotMap(live) {
  const source = (Array.isArray(live.cities) ? live.cities : []).filter((city) => city && city.id);
  const map = {
    id: live.id || '',
    name: live.name || '',
    width: live.width,
    height: live.height,
    grid: Array.isArray(live.grid) ? live.grid.map((row) => String(row)) : [],
    cellAttrs: Array.isArray(live.cellAttrs)
      ? live.cellAttrs.map((row) => (Array.isArray(row) ? row.slice() : row))
      : null,
    cities: [],
  };
  map.cities = source.map((city, index) => {
    const core = cityCoreOf({ ...map, cities: source }, city, index);
    return {
      id: city.id,
      name: city.name || '',
      x: core.x,
      y: core.y,
      level: Number(city.level) || 1,
      neighborIds: [],
      ownerId: '',
      ownerName: '',
      factionRootId: '',
      occupied: false,
      attackable: false,
      neighbors: [],
    };
  });
  for (let i = 0; i < map.cities.length; i += 1) {
    for (let j = i + 1; j < map.cities.length; j += 1) {
      if (!citiesTouch(map, map.cities[i], map.cities[j], (x, y) => cityIndexAt(map, x, y))) continue;
      map.cities[i].neighborIds.push(map.cities[j].id);
      map.cities[j].neighborIds.push(map.cities[i].id);
    }
  }
  return map;
}

function paintBotMap(map, facts, selfId) {
  const players = facts && facts.resources && Array.isArray(facts.resources.players) ? facts.resources.players : [];
  const owners = new Map();
  let selfRoot = '';
  for (const player of players) {
    const root = player.factionRootId || player.id || '';
    if (selfId && player.id === selfId) selfRoot = root;
    for (const city of player.cities || []) {
      if (!city || !city.id) continue;
      owners.set(city.id, { ownerId: player.id || '', ownerName: player.name || '', factionRootId: root });
    }
  }
  const byId = new Map(map.cities.map((city) => [city.id, city]));
  const ownCityIds = new Set();
  for (const city of map.cities) {
    const owner = owners.get(city.id);
    city.ownerId = owner ? owner.ownerId : '';
    city.ownerName = owner ? owner.ownerName : '';
    city.factionRootId = owner ? owner.factionRootId : '';
    city.occupied = city.ownerId !== '';
    if (city.occupied && selfRoot && city.factionRootId === selfRoot) ownCityIds.add(city.id);
  }
  for (const city of map.cities) {
    const sameFaction = city.occupied && selfRoot && city.factionRootId === selfRoot;
    city.neighbors = city.neighborIds.map((id) => {
      const other = byId.get(id);
      return {
        id,
        name: other ? other.name : '',
        ownerId: other ? other.ownerId : '',
        ownerName: other ? other.ownerName : '',
        occupied: !!(other && other.occupied),
        sameFaction: !!(other && other.occupied && selfRoot && other.factionRootId === selfRoot),
      };
    });
    city.attackable = !sameFaction && city.neighborIds.some((id) => ownCityIds.has(id));
  }
}

function syncBotMap(player) {
  const live = typeof api.roomMap === 'function' ? api.roomMap() : null;
  if (!live || !live.width || !live.height) return null;
  const stamp = mapStamp(live);
  if (!player.botMap || player.botMap.stamp !== stamp) {
    player.botMap = buildBotMap(live);
    player.botMap.stamp = stamp;
  } else if (Array.isArray(live.cellAttrs)) {
    player.botMap.cellAttrs = live.cellAttrs.map((row) => (Array.isArray(row) ? row.slice() : row));
  }
  paintBotMap(player.botMap, player.botFacts, player.id);
  return player.botMap;
}

function botByUid(uid) {
  if (!state.players) return null;
  const player = state.players.get(Number(uid));
  return isBot(player) ? player : null;
}

function botRoutePreview(uid, fromCityId, toCityId) {
  const player = botByUid(uid);
  const map = player && player.botMap;
  if (!map || typeof api.shortestPath !== 'function') return null;
  const from = map.cities.find((city) => city.id === fromCityId);
  const to = map.cities.find((city) => city.id === toCityId);
  if (!from || !to || !Number.isInteger(from.x) || !Number.isInteger(to.x)) return null;
  const path = api.shortestPath(map, { x: from.x, y: from.y }, { x: to.x, y: to.y });
  if (!path) return null;
  return { fromId: from.id, toId: to.id, path, hops: Math.max(0, path.length - 1) };
}

let refreshingFacts = false;

export function botFactsReady(facts) {
  const self = facts && facts.resources && facts.resources.self;
  const cities = self && self.cities;
  if (!Array.isArray(cities) || !cities.length) return false;
  const res = self.resources || {};
  return (Number(res.troops) || 0) > 0 || (Number(res.food) || 0) > 0 || (Number(res.money) || 0) > 0;
}

export function botFactsAreStale(facts, now = Date.now(), maxAgeMs = 2000) {
  const collected = Number(facts && facts.collectedAt) || 0;
  if (!collected) return true;
  return (Number(now) || Date.now()) - collected > Math.max(0, Number(maxAgeMs) || 0);
}

export function commandRejected(issued) {
  if (!issued || issued.ok === false) return true;
  if (issued.result && issued.result.ok === false) return true;
  const notes = Array.isArray(issued.notes) ? issued.notes : [];
  if (notes.some((note) => note && (note.ok === false || note.t === 'scheme-fail' || note.t === 'march-recall-denied'))) {
    return true;
  }
  if (notes.some((note) => note && (note.ok === true || note.t === 'build-started' || note.t === 'march-recalled' || note.cancelled === true))) {
    return false;
  }
  const toasts = notes.filter((note) => note && note.t === 'toast');
  if (!toasts.length) return false;
  return !toasts.some((note) => /^(已从|已出征|已召回)/.test(String(note.text || '')));
}

function releaseHeldAttack(player, previous, branch) {
  const issuedRows = [];
  for (const recall of heldAttackRecallIssues(player.botFacts, previous, branch)) {
    const issued = issueBotCommand(player.uid, recall.command, recall.args);
    const ok = !commandRejected(issued);
    const logged = { branch: recall.branch, command: recall.command, args: recall.args, ok };
    if (!ok) logged.notes = issued && issued.notes || [];
    issuedRows.push(logged);
  }
  return issuedRows;
}

export { capBotIssues };

function matchLogMeta() {
  const room = currentRoom() || {};
  const live = typeof api.roomMap === 'function' ? api.roomMap() : null;
  const bots = [];
  if (state.players) {
    for (const player of state.players.values()) {
      if (!isBot(player)) continue;
      bots.push({ uid: player.uid, id: player.id, name: player.name, brain: player.botBrain === 'weights' ? 'weights' : 'scheme' });
    }
  }
  return {
    dataDir: DATA_DIR,
    roomId: room.id || '',
    roomName: room.name || '',
    round: Math.max(0, Math.floor(Number(state.round) || 0)),
    startedAt: Number(state.roundStartedAt) || 0,
    mapId: live && live.id || '',
    mapName: live && live.name || '',
    bots,
  };
}

function writeMatchHeader(meta) {
  return ensureBotMatchLog({
    dataDir: meta.dataDir,
    header: {
      t: 'match',
      roomId: meta.roomId,
      roomName: meta.roomName,
      round: meta.round,
      startedAt: meta.startedAt,
      mapId: meta.mapId,
      mapName: meta.mapName,
      bots: meta.bots,
    },
  });
}

function logSeize(player, args, issued) {
  safeBotLog(() => {
    const meta = matchLogMeta();
    if (!meta.roomId || !meta.startedAt) return { ok: true };
    writeMatchHeader(meta);
    const row = {
      t: 'seize',
      at: Date.now(),
      day: Math.max(0, Math.floor(Number(player.botFacts && player.botFacts.resources && player.botFacts.resources.day) || 0)),
      uid: player.uid,
      id: player.id,
      name: player.name,
      command: 'vassal-choice',
      args: args || {},
      ok: !commandRejected(issued),
    };
    if (!row.ok) row.notes = issued && issued.notes || [];
    return appendBotLogLine({ ...meta, row });
  });
}

function logThink(player, before, assembled, issuedRows) {
  safeBotLog(() => {
    const meta = matchLogMeta();
    if (!meta.roomId || !meta.startedAt) return { ok: true };
    const header = writeMatchHeader(meta);
    const self = before.facts && before.facts.resources && before.facts.resources.self;
    const stock = self && self.resources ? self.resources : {};
    const brain = player.botBrain === 'weights' ? 'weights' : 'scheme';
    const row = {
      t: 'think',
      at: Date.now(),
      day: Math.max(0, Math.floor(Number(assembled.day) || 0)),
      uid: player.uid,
      id: player.id,
      name: player.name,
      brain,
      money: Math.max(0, Math.floor(Number(stock.money) || 0)),
      food: Math.max(0, Math.floor(Number(stock.food) || 0)),
      troops: Math.max(0, Math.floor(Number(stock.troops) || 0)),
      honor: Math.max(0, Math.floor(Number(stock.honor) || 0)),
      foodDays: Number(assembled.query && assembled.query.foodDays) || 0,
      cities: ownCityLogRows(before.facts),
      probes: before.mind && before.mind.probes || {},
      query: compactBotQuery(assembled.query),
      plan: compactBotPlan(assembled.plan || (assembled.mind && assembled.mind.plan)),
      maxActions: botMaxActions(player),
      issues: issuedRows,
      facts: before.facts,
      map: before.map,
      mind: before.mind,
    };
    const filePath = header.path || botLogFilePath(meta);
    if (botBrainAlreadyLogged(filePath, player.uid, brain)) {
      row.weightsRef = true;
      if (brain !== 'weights') row.schemeRef = true;
    } else {
      row.weights = player.botWeightConfig;
      if (brain !== 'weights') row.scheme = player.botScheme;
    }
    return appendBotLogLine({ ...meta, row });
  });
}

function issueSeizeIfNeeded(player) {
  const offers = (player.botFacts && player.botFacts.seizeOffers) || [];
  const offer = offers[0];
  if (!offer) return false;
  const garrisonMin = defaultBotThresholds().garrisonMin;
  const args = seizeChoiceArgs(offer, garrisonMin);
  const issued = issueBotCommand(player.uid, 'vassal-choice', args);
  logSeize(player, args, issued);
  return !commandRejected(issued);
}

function botMaxActions(player) {
  const fromPlayer = player && player.botWeightConfig && player.botWeightConfig.daily
    ? player.botWeightConfig.daily.maxActions
    : null;
  const fromApi = api.botWeights && api.botWeights.daily ? api.botWeights.daily.maxActions : null;
  return fromPlayer || fromApi || 3;
}

export function thinkBot(player) {
  if (player.botBrain === 'weights') {
    return runBotWeights({
      config: player.botWeightConfig,
      facts: player.botFacts,
      map: player.botMap,
      selfId: player.id,
      mind: player.botMind,
    });
  }
  return runBotScheme({
    scheme: player.botScheme,
    facts: player.botFacts,
    map: player.botMap,
    selfId: player.id,
    mind: player.botMind,
    planConfig: player.botWeightConfig && player.botWeightConfig.plan,
  });
}

function stepBotMind(player) {
  if (state.phase !== 'playing' || !player.botFacts) return;
  if (botFactsAreStale(player.botFacts)) {
    player.botFacts = JSON.parse(JSON.stringify(collectBotFacts(player.uid)));
    syncBotMap(player);
    rememberBotBattleIntel(player);
    if (botFactsReady(player.botFacts)) issueSeizeIfNeeded(player);
  }
  if (!botFactsReady(player.botFacts)) return;
  const previousMind = player.botMind || {};
  const before = {
    facts: JSON.parse(JSON.stringify(player.botFacts)),
    map: JSON.parse(JSON.stringify(player.botMap)),
    mind: JSON.parse(JSON.stringify(previousMind)),
  };
  const assembled = assembleBotThink({
    brain: player.botBrain,
    scheme: player.botScheme,
    weights: player.botWeightConfig,
    facts: player.botFacts,
    map: player.botMap,
    selfId: player.id,
    mind: previousMind,
    maxActions: botMaxActions(player),
  });
  player.botMind = assembled.mind;
  const issuedRows = [];
  for (const issue of assembled.issues) {
    if (issue.release) issuedRows.push(...releaseHeldAttack(player, issue.previous, issue.branch));
    if (!issue.command) continue;
    const issued = issueBotCommand(player.uid, issue.command, issue.args || {});
    const ok = !commandRejected(issued);
    const logged = { branch: issue.branch, command: issue.command, args: issue.args || {}, ok };
    if (!ok) logged.notes = issued && issued.notes || [];
    issuedRows.push(logged);
    if (!ok) {
      player.botMind.rejected[issue.key] = assembled.stamp;
      if (player.botMind.branches) player.botMind.branches[issue.branch] = null;
      continue;
    }
    if (!player.botMind.branches) player.botMind.branches = {};
    player.botMind.branches[issue.branch] = {
      command: issue.command,
      args: issue.args || {},
      while: issue.while || null,
    };
    console.log(`[机器人] ${player.name} ${issue.branch} ${issue.command}`);
  }
  logThink(player, before, assembled, issuedRows);
}

function botThoughtDay(player) {
  return Math.max(0, Math.floor(Number(player && player.botMind && player.botMind.thoughtDay) || 0));
}

function botFactDay(player) {
  return Math.max(0, Math.floor(Number(player && player.botFacts && player.botFacts.resources && player.botFacts.resources.day) || 0));
}

function rememberBotBattleIntel(player) {
  if (!player) return;
  if (!player.botMind) player.botMind = {};
  if (!player.botFacts || !player.botMap) return;
  player.botMind.probes = syncBotProbes(
    player.botMind,
    player.botFacts,
    player.botMap,
    player.id,
    player.botWeightConfig && player.botWeightConfig.plan,
  );
}

function refreshBotFactsOnly(player) {
  player.botFacts = JSON.parse(JSON.stringify(collectBotFacts(player.uid)));
  syncBotMap(player);
  rememberBotBattleIntel(player);
  if (state.phase === 'playing' && botFactsReady(player.botFacts)) issueSeizeIfNeeded(player);
}

function refreshMatchBotFacts() {
  if (refreshingFacts || !state.players) return 0;
  refreshingFacts = true;
  try {
    let count = 0;
    for (const player of state.players.values()) {
      if (!isBot(player)) continue;
      refreshBotFactsOnly(player);
      if (botFactsReady(player.botFacts) && botThoughtDay(player) !== botFactDay(player)) {
        stepBotMind(player);
      } else if (botFactsReady(player.botFacts)) {
        abortHopelessBattle(player);
      }
      count += 1;
    }
    return count;
  } finally {
    refreshingFacts = false;
  }
}

function abortHopelessBattle(player) {
  const issues = battleAbortIssues(player.botFacts, player.id, player.botWeightConfig && player.botWeightConfig.plan);
  for (const issue of issues) {
    if (!issue || issue.command !== 'recall-march') continue;
    issueBotCommand(player.uid, issue.command, issue.args || {});
  }
}

function tickMatchBotsDaily() {
  if (refreshingFacts || !state.players) return 0;
  refreshingFacts = true;
  try {
    let count = 0;
    for (const player of state.players.values()) {
      if (!isBot(player)) continue;
      refreshBotFactsOnly(player);
      if (botFactsReady(player.botFacts) && botThoughtDay(player) !== botFactDay(player)) {
        stepBotMind(player);
      }
      count += 1;
    }
    return count;
  } finally {
    refreshingFacts = false;
  }
}

function patchMatchBotFacts(patch) {
  if (!state.players || !patch) return 0;
  let count = 0;
  for (const player of state.players.values()) {
    if (!isBot(player) || !player.botFacts) continue;
    const facts = player.botFacts;
    const known = new Set((facts.marches || []).map((row) => row.id));
    for (const row of patch.marches || []) {
      if (!known.has(row.id)) continue;
      const march = facts.marches.find((item) => item.id === row.id);
      if (march) march.troops = row.troops;
    }
    for (const row of patch.battles || []) {
      const battle = (facts.battles || []).find((item) => item.id === row.id);
      if (!battle) continue;
      if (row.attackerTroops != null) battle.attackerTroops = row.attackerTroops;
      if (row.defenderTroops != null) battle.defenderTroops = row.defenderTroops;
    }
    const resources = facts.resources;
    if (resources && Array.isArray(resources.players)) {
      for (const row of patch.players || []) {
        const seat = resources.players.find((item) => item.id === row.id);
        if (seat && seat.resources) seat.resources.troops = row.troops;
        if (resources.self && resources.self.id === row.id && resources.self.resources) {
          resources.self.resources.troops = row.troops;
        }
      }
      for (const row of patch.cities || []) {
        for (const seat of resources.players) {
          const city = (seat.cities || []).find((item) => item.id === row.id);
          if (!city) continue;
          if (row.cardTroops != null) city.cardTroops = row.cardTroops;
          if (row.troops != null && city.resources) city.resources.troops = row.troops;
        }
      }
    }
    if (patch.serverNow) facts.serverNow = patch.serverNow;
    count += 1;
  }
  return count;
}

const BOT_COMMAND_GROUPS = [
  ['行军', ['attack', 'march-to', 'estate-plunder', 'recall-march', 'return-conscript', 'station-march', 'retarget-march', 'retarget-cell', 'reinforce-march', 'chase', 'battle-detail', 'battle-dismiss']],
  ['城池', ['abandon-city', 'city-defense-upgrade', 'city-defense-repair', 'move-capital', 'recruit-troops', 'cancel-recruit']],
  ['建造', ['build', 'cancel-build', 'demolish-building', 'fortress-build', 'fortress-repair', 'fortress-demolish', 'estate-build', 'estate-repair', 'estate-demolish']],
  ['运输', ['transport-resource', 'transport-task-create', 'transport-task-pause', 'transport-task-resume', 'transport-task-cancel']],
  ['计谋', ['scheme-block', 'scheme-intel', 'scheme-steal', 'scheme-incite', 'scheme-fire', 'scheme-dagger', 'scheme-publicity', 'scheme-claim']],
  ['主公', ['lord-skill-use']],
  ['势力', ['hegemony-choice', 'enfeoff', 'vassal-request', 'vassal-response', 'vassal-choice', 'vassal-garrison-start', 'vassal-garrison-cancel', 'vassal-notice-close', 'vassal-refresh', 'vassal-tax', 'vassal-cabinet', 'vassal-cabinet-apply', 'vassal-cabinet-apply-reply', 'vassal-cabinet-clear', 'vassal-gift-city', 'vassal-gift-reply', 'vassal-deprive', 'vassal-rebel', 'raise-rebel-price', 'vassal-mobilize', 'troop-conscript', 'vassal-order-reply', 'vassal-order-cancel', 'conscript-target-change', 'faction-badge-set']],
  ['驰援', ['relief-request', 'aid-request', 'aid-cancel', 'relief-reply', 'relief-dispatch']],
  ['家族', ['npc-draw', 'npc-abandon', 'npc-acquire', 'gender-set', 'kinship-propose', 'kinship-reject', 'kinship-accept', 'npc-marry', 'npc-divorce', 'npc-breed', 'npc-captive-execute', 'npc-captive-notify', 'npc-captive-marry', 'npc-captive-station', 'npc-captive-recall', 'npc-captive-breed', 'npc-station', 'npc-office-set', 'npc-city-dismiss', 'npc-recall', 'npc-ransom-offer', 'npc-captive-notice-close', 'npc-ransom-reply', 'npc-release', 'npc-child-abandon', 'npc-child-raise']],
  ['聊天', ['chat', 'room-chat', 'pm', 'faction-chat']],
  ['对局', ['leave-round', 'stop', 'round-return']],
];

const IDLE_IGNORE = new Set(['ping', 'battle-detail', 'vassal-refresh']);
const COMMAND_RATE = 80;

export function botCommandCatalog() {
  const rows = [];
  for (const [group, names] of BOT_COMMAND_GROUPS) {
    for (const name of names) rows.push({ name, group });
  }
  return rows;
}

const commandNames = new Set(botCommandCatalog().map((row) => row.name));

function issueBotCommand(uid, name, args) {
  const player = botByUid(uid);
  if (!player) return { ok: false, text: '机器人不在房间里' };
  const command = String(name || '');
  if (!commandNames.has(command)) return { ok: false, text: '指令表里没有这项操作' };
  const now = Date.now();
  if (now - (Number(player.windowStart) || 0) >= 1000) {
    player.windowStart = now;
    player.windowCount = 0;
  }
  player.windowCount = (Number(player.windowCount) || 0) + 1;
  if (player.windowCount > COMMAND_RATE) return { ok: false, text: '操作过快，请稍候' };
  const msg = { ...(args && typeof args === 'object' ? args : {}), t: command };
  const notes = [];
  const remember = (payload) => {
    if (!payload || typeof payload !== 'object') return;
    const type = String(payload.t || '');
    if (type === 'toast' || type === 'scheme-fail' || type === 'build-started' || type === 'march-recalled' || type === 'march-recall-denied' || type.endsWith('-result')) {
      notes.push(payload);
    }
  };
  const captureSend = (ws, payload) => {
    remember(payload);
    send(ws, payload);
  };
  const previousWs = player.ws;
  player.ws = {
    readyState: 1,
    send(data) {
      try {
        remember(JSON.parse(data));
      } catch {
        // 机器人回执只收 JSON
      }
    },
  };
  let result;
  try {
    inRoom(currentRoom(), () => {
      if (state.phase === 'playing' && !IDLE_IGNORE.has(command) && typeof api.notePlayerAction === 'function') {
        api.notePlayerAction(currentRoom());
      }
      result = dispatchMessage(api.wsHandlers || {}, player, msg, {
        state,
        send: captureSend,
        operationBlocked: typeof api.operationBlocked === 'function' ? api.operationBlocked : () => false,
      });
    });
  } finally {
    player.ws = previousWs;
  }
  return { ok: true, name: command, notes, result };
}

/* BEGIN API */
Object.assign(api, {
  isBot,
  matchBotSeatPlan: planForRoom,
  seatMatchBots,
  restoreMatchBots,
  clearMatchBots,
  collectBotFacts,
  refreshMatchBotFacts,
  tickMatchBotsDaily,
  patchMatchBotFacts,
  botRoutePreview,
  botCommandCatalog,
  issueBotCommand,
  commandRejected,
  capBotIssues,
  botFactsAreStale,
  botFactsReady,
  pruneBotLogs: () => pruneBotLogs({ dataDir: DATA_DIR }),
});
/* END API */

export const wsHandlers = {};
export const httpClaims = [];
export function handleHttp() {
  return false;
}
