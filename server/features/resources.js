import {
  api, state, send, sendRaw, broadcast, inRoom, forEachRoom, currentRoom, currentRoomId,
  rooms, roomDrafts, ruleSets, sessions, sendJson, readJsonBody, roomContext, gate, publishBinding,
} from '../runtime.js';
import { behaviorIdOf } from '../lord-skill-behaviors.js';
import { countsOf, cutOrder, UNIT_LABELS, unitTypeOf } from '../unitTypes.js';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { createdLevelNumbers, ensureLevelMarkers, isLevelMarkerDecor, normalizeDecorGrid } from '../../client/js/decor.js';
import { isTroopMarker } from '../../client/js/troopMarkers.js';
import { isAvatarFrame } from '../../client/js/avatarFrames.js';
import {
  DATA_DIR,
  DB_FILE,
  loadAccounts as dbLoadAccounts,
  saveAccounts as dbSaveAccounts,
  loadConfig as dbLoadConfig,
  saveConfig as dbSaveConfig,
  loadMaps as dbLoadMaps,
  saveMaps as dbSaveMaps,
  loadBuildings as dbLoadBuildings,
  saveBuildings as dbSaveBuildings,
  loadRechargeOrders,
  createRechargeOrder,
  decideRechargeOrder,
  rechargeOrderStats,
  loadShop,
  saveShop,
  loadRooms as dbLoadRooms,
  saveRooms as dbSaveRooms,
  loadRoomDrafts as dbLoadRoomDrafts,
  saveRoomDrafts as dbSaveRoomDrafts,
  loadRuleSets as dbLoadRuleSets,
  saveRuleSets as dbSaveRuleSets,
  loadRoundSnapshot,
  saveRoundSnapshot,
  clearRoundSnapshot,
  loadNpcs as dbLoadNpcs,
  saveNpcs as dbSaveNpcs,
  storageSummary,
  verifyAdminLogin,
  createAdmin,
  changeAdminPassword,
  deleteAdmin,
  listAdmins,
  adminAllowIp,
  bindAdminAllowIp,
  createAdminSession,
  adminFromSession,
  revokeAdminSession,
  equippedCityIcon,
  equippedTroopIcon,
  equippedAvatarFrame,
} from '../db/index.js';
import { factionRootFrom, hegemonyWinnerFromOwners } from '../hegemony.js';
import { attackFrontTouches, citiesTouch, fieldActionAllowed } from '../attackTarget.js';
import { defaultNpcCatalog, adoptPortraitCatalog, normalizeNpcCatalog, publicNpc, portraitOf, portraitChoices, assignChildPortrait, NPC_DRAW_COUNT, NPC_OWN_MAX, unpackNpcStore, packNpcStore, rollOffspring, clampProgressDays, clampBreedLimit, clampActionCost, emptyActionCost, DEFAULT_BREED_DAYS, DEFAULT_GROWTH_DAYS, DEFAULT_BREED_LIMIT } from '../npc.js';
import { offerAllowsVassal, secondaryCityIds } from '../vassalCapture.js';
import { planSeizeGarrisonByMarch } from '../seizeGarrison.js';
import {
  isCommittedAttackerMarch,
  isDefenderReliefMarch,
  joinsOngoingAttack,
  lateArrivalDisposition,
  shouldRecallOnCityBreak,
  autoReinforceUids,
  canRelieveCity,
  settleBattleTroops,
  battleLossCounts,
  multiSideLossCounts,
  isCaptureReturnMarch,
  sideTroopsAfterRemoval,
  reinforceCityGarrison,
  returnSpeedMode,
  hopUsesInsideSpeed,
} from '../battleArrival.js';
import {
  COST_KINDS,
  DEFAULT_BUILDINGS,
  DEFAULT_CONFIG,
  DEFAULT_SHOP,
  PRODUCE_KINDS,
  RESOURCE_KINDS,
  SHOP_PAY_KINDS,
  SHOP_PRODUCT_KINDS,
  SHOGUNATE_SKILLS,
  TRADE_KINDS,
  clampInt,
  normalizeBuilding as normalizeBuildingParams,
  normalizeConfig,
  normalizeSchemeConfig,
  normalizeShop,
  DEFENSE_LEVEL_CAP,
  rebelPriceLevelCost,
  rebelPriceUpgradeCost,
} from '../config-defaults.js';
import { applyPercentBonus, buildingProduction, cityOutputAfterDecay, ownedDailyFloor, scaleCountByFactor, withCityDailyFloor } from '../production.js';

const watchedCityStocks = new WeakSet();

let resourceFlushQueued = false;

let resourceFlushing = false;

let resourceFlushAgain = false;

let resourceBroadcastRound = -1;

let resourceBroadcastMeta = '';

let resourceBroadcastPlayers = new Map();

let resourceDirtyAll = false;

let resourceDirtyCityIds = new Set();

let resourceDirtyShellUids = new Set();

const dirtyCityScratch = [];

const dirtyShellScratch = [];

function drainSet(set, into) {
  into.length = 0;
  for (const value of set) into.push(value);
  set.clear();
  return into;
}

/** 本局库存写入次数。行军循环用前后差值判断钱粮荣誉或兵力变了，不再拼整表字符串。 */
const stockEpoch = { economy: 0, garrison: 0 };

/** bot 事实快照共享的原始资源载荷：同一轮采集阶段内只构建一次，避免每个 bot 全量重建。 */
let botSharedRawPayload = null;
let botSharedRawKey = '';

function botSharedResourcesPayload() {
  const epoch = stockEpoch.economy + stockEpoch.garrison;
  const key = `${state.round}|${state.day}|${epoch}`;
  if (botSharedRawPayload && botSharedRawKey === key) return botSharedRawPayload;
  botSharedRawPayload = resourcesPayload();
  botSharedRawKey = key;
  return botSharedRawPayload;
}

function invalidateBotSharedResources() {
  botSharedRawPayload = null;
  botSharedRawKey = '';
}

function stockChangeEpochs() {
  return stockEpoch;
}

function watchCityStock(cityId, stock) {
  if (!stock || watchedCityStocks.has(stock)) return stock;
  const id = String(cityId || '');
  const proxy = new Proxy(stock, {
    set(target, key, value) {
      const prev = target[key];
      target[key] = value;
      if (prev !== value && (key === 'money' || key === 'food' || key === 'troops')) noteDirtyCityId(id, key);
      return true;
    },
  });
  watchedCityStocks.add(proxy);
  return proxy;
}

function cityStockOf(cityId) {
  const id = String(cityId || '');
  if (!id) return { money: 0, food: 0, troops: 0 };
  let stock = state.cityResources.get(id);
  if (!stock) stock = { money: 0, food: 0, troops: 0 };
  if (!watchedCityStocks.has(stock)) {
    stock = watchCityStock(id, stock);
    state.cityResources.set(id, stock);
  }
  return syncTroopSum(stock);
}

function syncTroopSum(stock) {
  if (!stock || typeof stock !== 'object') return stock;
  const counts = countsOf(stock);
  stock.infantry = counts.infantry;
  stock.archer = counts.archer;
  stock.cavalry = counts.cavalry;
  stock.troops = counts.troops;
  return stock;
}

function troopCountsOfCity(cityId) {
  return countsOf(cityStockOf(cityId));
}

function addCityTroopKind(cityId, unitType, delta) {
  const type = unitTypeOf(unitType);
  const change = Math.round(Number(delta) || 0);
  if (!cityId || !type || !change) return 0;
  const stock = cityStockOf(cityId);
  const have = Math.max(0, Math.floor(Number(stock[type]) || 0));
  stock[type] = Math.max(0, have + change);
  syncTroopSum(stock);
  return stock[type] - have;
}

function cityStockRow(cityId) {
  const stock = state.cityResources.get(String(cityId || '')) || { money: 0, food: 0, troops: 0 };
  syncTroopSum(stock);
  return {
    money: Math.floor(Number(stock.money) || 0),
    food: Math.floor(Number(stock.food) || 0),
    troops: Math.max(0, Math.floor(Number(stock.troops) || 0)),
    infantry: Math.max(0, Math.floor(Number(stock.infantry) || 0)),
    archer: Math.max(0, Math.floor(Number(stock.archer) || 0)),
    cavalry: Math.max(0, Math.floor(Number(stock.cavalry) || 0)),
  };
}

function troopsOfCity(cityId) {
  return cityStockRow(cityId).troops;
}

function splitBaseOr(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function cityCardTroops(cityId) {
  const id = String(cityId || '');
  let total = troopsOfCity(id);
  if (!id) return total;
  for (const march of state.marches.values()) {
    if (!march || api.marchOriginCityId(march) !== id) continue;
    const alive = Math.max(0, Math.floor(Number(api.aliveTroopsOfMarch(march)) || 0));
    const decoys = Math.min(alive, Math.max(0, Math.floor(Number(march.decoyTroops) || 0)));
    total += alive - decoys;
  }
  return total;
}

function outsideTroopsOf(cityId) {
  const id = String(cityId || '');
  const out = { infantry: 0, archer: 0, cavalry: 0 };
  if (!id) return out;
  for (const march of state.marches.values()) {
    if (!march || api.marchOriginCityId(march) !== id) continue;
    if (march.decoyArmy === true) continue;
    const type = unitTypeOf(march.unitType) || 'infantry';
    const alive = Math.max(0, Math.floor(Number(api.aliveTroopsOfMarch(march)) || 0));
    const decoys = Math.min(alive, Math.max(0, Math.floor(Number(march.decoyTroops) || 0)));
    out[type] += alive - decoys;
  }
  return out;
}

function conscriptReservedTroops(uid, cityId) {
  const id = String(cityId || '');
  if (!id || !state.vassalOrders) return 0;
  let reserved = 0;
  for (const order of state.vassalOrders.values()) {
    if (!order || order.vassalUid !== uid) continue;
    if (order.status !== 'ready' && order.status !== 'obeyed') continue;
    for (const src of order.sources || []) {
      if (String(src.cityId || '') !== id) continue;
      reserved += Math.max(0, Math.round(Number(src.troops) || 0));
    }
  }
  return reserved;
}

function freeTroopsOfCity(uid, cityId) {
  return Math.max(0, troopsOfCity(cityId) - conscriptReservedTroops(uid, cityId) - fallenRecruitReserved(cityId));
}

function setCityTroops(cityId, amount) {
  if (!cityId) return 0;
  const stock = cityStockOf(cityId);
  const value = Math.max(0, Math.round(Number(amount) || 0));
  stock.infantry = value;
  stock.archer = 0;
  stock.cavalry = 0;
  syncTroopSum(stock);
  return stock.troops;
}

function recruitCooldownUntilDayOf(cityId) {
  const until = Math.max(0, Number(state.recruitCooldowns.get(String(cityId || '')) || 0));
  return until > state.day ? until : 0;
}

function transportCooldownUntilMsOf(cityId) {
  const until = Math.max(0, Number(state.transportCooldowns.get(String(cityId || '')) || 0));
  return until > Date.now() ? until : 0;
}

function restoreDayCooldowns(entries) {
  const out = new Map();
  const dayMs = Math.max(1000, Number(api.cfg().daySeconds) * 1000);
  for (const [cityId, raw] of entries || []) {
    const value = Number(raw);
    if (!cityId || !Number.isFinite(value) || value <= 0) continue;
    if (value > 10000000) {
      // 旧毫秒时间戳：换算成剩余天数，避免被当成「第 17 亿天」永久冷却
      const remainMs = value - Date.now();
      if (remainMs <= 0) continue;
      out.set(String(cityId), state.day + Math.max(1, Math.ceil(remainMs / dayMs)));
    } else if (value > state.day) {
      out.set(String(cityId), value);
    }
  }
  return out;
}

function restoreTransportCooldowns(entries) {
  const out = new Map();
  const dayMs = Math.max(1000, Number(api.cfg().daySeconds) * 1000);
  const now = Date.now();
  for (const [cityId, raw] of entries || []) {
    const value = Number(raw);
    if (!cityId || !Number.isFinite(value) || value <= 0) continue;
    if (value > 10000000) {
      if (value > now) out.set(String(cityId), value);
    } else if (value > state.day) {
      out.set(String(cityId), now + (value - state.day) * dayMs);
    }
  }
  return out;
}

function addCityStock(cityId, key, delta) {
  if (!cityId || !['money', 'food', 'troops'].includes(key)) return 0;
  if (key === 'troops') return addCityTroopKind(cityId, 'infantry', delta);
  const stock = cityStockOf(cityId);
  const before = Math.floor(Number(stock[key]) || 0);
  const deltaN = Math.round(Number(delta) || 0);
  let after;
  if (deltaN >= 0) after = before + deltaN;
  else if (before < 0) after = before;
  else after = Math.max(0, before + deltaN);
  stock[key] = after;
  return after - before;
}

function fallenRecruitTroopAdjust(uid) {
  const book = state.fallenCityRecruits;
  if (!book || !book.size) return 0;
  let extra = 0;
  for (const [cityId, row] of book) {
    const troops = Math.max(0, Math.floor(Number(row && row.troops) || 0));
    if (!troops) continue;
    const owner = state.cityOwners.get(String(cityId));
    if (Number(row.attackerUid) === Number(uid)) {
      if (Number(owner) !== Number(uid)) extra += troops;
    } else if (Number(owner) === Number(uid)) {
      extra -= troops;
    }
  }
  return extra;
}

function fallenRecruitReserved(cityId) {
  const book = state.fallenCityRecruits;
  const row = book && book.get(String(cityId || ''));
  if (!row) return 0;
  const owner = state.cityOwners.get(String(cityId || ''));
  if (Number(owner) === Number(row.attackerUid)) return 0;
  return Math.max(0, Math.floor(Number(row.troops) || 0));
}

function playerCityStockTotal(uid, key) {
  let total = 0;
  for (const cityId of api.ownedCityIdsOf(uid)) {
    const stock = state.cityResources.get(String(cityId));
    if (!stock) continue;
    const value = Number(stock[key]) || 0;
    total += key === 'troops' ? Math.max(0, value) : value;
  }
  total = Math.floor(total);
  if (key !== 'troops') return total;
  return Math.max(0, total + fallenRecruitTroopAdjust(uid));
}

function playerCityStockOrder(uid) {
  const ids = api.ownedCityIdsOf(uid);
  const p = state.players.get(uid) || state.roundProfiles.get(uid);
  const primary = p && p.cityId ? p.cityId : '';
  if (primary && ids.includes(primary)) return [primary, ...ids.filter((id) => id !== primary)];
  return ids;
}

function applyCityStockDelta(uid, key, delta) {
  if (!['money', 'food', 'troops'].includes(key)) return 0;
  let remaining = Math.round(Number(delta) || 0);
  if (!remaining) return 0;
  const order = playerCityStockOrder(uid);
  if (!order.length) return 0;
  if (key === 'troops') {
    if (remaining > 0) return addCityTroopKind(order[0], 'infantry', remaining);
    let need = -remaining;
    let moved = 0;
    for (const cityId of order) {
      if (need <= 0) break;
      const have = troopCountsOfCity(cityId).infantry;
      const take = Math.min(have, need);
      if (take <= 0) continue;
      addCityTroopKind(cityId, 'infantry', -take);
      moved += take;
      need -= take;
    }
    return -moved;
  }
  if (remaining > 0) {
    const primary = cityStockOf(order[0]);
    const base = key === 'troops'
      ? Math.max(0, Math.floor(Number(primary[key]) || 0))
      : Math.floor(Number(primary[key]) || 0);
    primary[key] = base + remaining;
    return remaining;
  }
  let need = -remaining;
  let moved = 0;
  for (const cityId of order) {
    if (need <= 0) break;
    const stock = cityStockOf(cityId);
    const available = Math.max(0, Math.floor(Number(stock[key]) || 0));
    const take = Math.min(available, need);
    if (take <= 0) continue;
    stock[key] = available - take;
    moved += take;
    need -= take;
  }
  return -moved;
}

function setPlayerCityStockTotal(uid, key, value) {
  const target = Math.max(0, Math.floor(Number(value) || 0));
  const current = playerCityStockTotal(uid, key);
  applyCityStockDelta(uid, key, target - current);
}

function createPlayerResourceView(uid) {
  const view = {};
  for (const key of ['money', 'food', 'troops']) {
    Object.defineProperty(view, key, {
      enumerable: true,
      configurable: true,
      get() {
        const cityTotal = playerCityStockTotal(uid, key);
        return key === 'troops' ? cityTotal + api.playerMarchTroops(uid) : cityTotal;
      },
      set(value) {
        setPlayerCityStockTotal(uid, key, value);
      },
    });
  }
  Object.defineProperty(view, 'honor', {
    enumerable: true,
    configurable: true,
    get() {
      return Math.max(0, Math.floor(Number(state.roundHonor.get(uid)) || 0));
    },
    set(value) {
      const next = Math.max(0, Math.floor(Number(value) || 0));
      const prev = Math.max(0, Math.floor(Number(state.roundHonor.get(uid)) || 0));
      state.roundHonor.set(uid, next);
      if (next !== prev) noteDirtyShell(uid);
    },
  });
  return view;
}

function syncPlayerResources(uid) {
  const p = state.players.get(uid) || state.roundProfiles.get(uid);
  if (!p) return null;
  let view = state.roundResources.get(uid);
  const desc = view ? Object.getOwnPropertyDescriptor(view, 'money') : null;
  if (!desc || typeof desc.get !== 'function') {
    view = createPlayerResourceView(uid);
    state.roundResources.set(uid, view);
  }
  return view;
}

function playerCities(p) {
  if (!p) return [];
  // 城池归属以权威归属表 cityOwners 为准；在线/快照对象上的 cityIds 只是冗余缓存，
  // 仅在归属表为空时兜底。避免缓存陈旧（漏记/多记一座城）导致副城数量算错，
  // 进而把副城收益衰减档位算成 0%。
  let ids = api.ownedCityIdsOf(p.uid);
  if (!ids.length) {
    ids = Array.isArray(p.cityIds) && p.cityIds.length ? p.cityIds : [p.cityId].filter(Boolean);
  }
  const owned = ids.filter((id) => state.cityOwners.get(id) === p.uid);
  // 当前主城排在首位。没有主城时不把别的城升成主城。
  const primary = api.designatedMainCityId(p);
  const ordered = primary
    ? [primary, ...owned.filter((id) => id !== primary)]
    : owned;
  return ordered
    .map((id) => api.mapCities().find((c) => c.id === id))
    .filter(Boolean);
}

function troopIconOf(uid) {
  const code = equippedTroopIcon(uid);
  return isTroopMarker(code) ? code : '';
}

function playerInfoRow(p) {
  const city = api.playerCity(p);
  const mainId = api.designatedMainCityId(p);
  const homeCity = mainId ? api.mapCities().find((c) => c.id === mainId) || null : null;
  const res = resourcesOf(p);
  const badge = api.effectiveFactionBadgeOf(p.uid);
  return {
    id: p.id,
    name: p.name,
    seat: p.seat,
    color: p.color || '',
    avatar: p.avatar || '',
    cityIcon: (() => {
      const code = equippedCityIcon(p.uid);
      return isLevelMarkerDecor(code) ? code : '';
    })(),
    troopIcon: troopIconOf(p.uid),
    avatarFrame: (() => {
      const code = equippedAvatarFrame(p.uid);
      return isAvatarFrame(code) ? code : '';
    })(),
    badge: badge.glyph,
    badgeColor: badge.color,
    badgeTextColor: badge.textColor || '#061312',
    badgeKey: badge.key,
    factionName: api.factionRootNameOf(p.uid),
    online: true,
    traits: api.playerTraitsOf(p.uid),
    lord: (() => {
      const lordId = roundLordId(p);
      const lord = typeof api.lordPublicOf === 'function' ? api.lordPublicOf(lordId) : null;
      if (!lord) return null;
      return {
        ...lord,
        skills: (lord.skills || []).map((skill) => {
          const ready = typeof api.lordSkillReadyOf === 'function' ? api.lordSkillReadyOf(p.uid, skill.id) : null;
          return {
            ...skill,
            readyDay: ready && ready.day ? ready.day : 0,
            readyAt: ready && ready.at ? ready.at : 0,
            cooldownTotalMs: ready && ready.totalMs ? ready.totalMs : 0,
            status: typeof api.lordSkillStatus === 'function' ? api.lordSkillStatus(p.uid, skill.behavior || skill.name) : '',
            fireOx: behaviorIdOf(skill.behavior) === 'fire-ox' && typeof api.lordFireOxArmed === 'function' && api.lordFireOxArmed(p.uid),
            fireWall: behaviorIdOf(skill.behavior) === 'fire-wall' && typeof api.lordFireWallArmed === 'function' && api.lordFireWallArmed(p.uid),
            dagger: behaviorIdOf(skill.behavior) === 'dagger' && typeof api.lordDaggerArmed === 'function' && api.lordDaggerArmed(p.uid),
          };
        }),
      };
    })(),
    city: city ? { id: city.id, name: city.name, color: city.color, level: city.level, x: city.x, y: city.y } : null,
    // 当前主城。被剥夺后为空；分封的新城会写到这里。副城不标成主城。
    homeCity: homeCity ? { id: homeCity.id, name: homeCity.name, color: homeCity.color, level: homeCity.level, x: homeCity.x, y: homeCity.y } : null,
    cities: playerCities(p).map((c) => ({
      id: c.id,
      name: c.name,
      color: c.color,
      level: c.level,
      x: c.x,
      y: c.y,
      isMain: !!mainId && c.id === mainId,
      buildingCount: api.buildingsOfCity(p, c.id).length,
      incomeMultiplier: cityMultiplierFor(p, c),
      daily: cityDailyOutputOf(p, c),
      // 该城自己的钱粮兵库存：出兵弹窗按城选择兵力时要用
      resources: cityStockRow(c.id),
      // 城池卡片兵力：含已派出尚未损耗的部队，出兵本身不减少
      cardTroops: cityCardTroops(c.id),
      outsideTroops: outsideTroopsOf(c.id),
      // 该城招兵冷却结束的游戏内天数（0 = 不在冷却）
      recruitCooldownUntilDay: recruitCooldownUntilDayOf(c.id),
      recruit: api.recruitJobPublic(c.id),
      recruits: typeof api.recruitJobsPublic === 'function' ? api.recruitJobsPublic(c.id) : [],
      // 该城作为运输源城时的冷却结束时刻（毫秒时间戳，0 = 不在冷却）
      transportCooldownUntilMs: transportCooldownUntilMsOf(c.id),
    })),
    resources: {
      money: res.money,
      food: res.food,
      troops: res.troops,
      honor: res.honor,
      premium: api.premiumOfUid(p.uid),
    },
    daily: (() => {
      const out = dailyProductionOf(p);
      return { money: out.money, food: out.food, troops: out.troops, stratagem: out.stratagem };
    })(),
    totalDaily: totalDailyOutputOf(p),
    capitalMove: api.capitalMovePublic(p.uid),
    outOfRound: state.roundLeft.has(p.uid),
    deprived: state.roundDeprived.has(p.uid),
  };
}

function roundLordId(player) {
  const uid = player && player.uid;
  const profile = state.roundProfiles.get(uid);
  const direct = Number(player && player.lordId) || Number(profile && profile.lordId) || 0;
  if (direct) return direct;
  const room = currentRoom();
  const matchRoom = room && (room.origin === 'match' || room.origin === 'ranked');
  if (matchRoom) return 0;
  return typeof api.lordPickOf === 'function' ? Number(api.lordPickOf(uid)) || 0 : 0;
}

function roundProfileOf(uid) {
  const online = state.players.get(uid);
  const saved = state.roundProfiles.get(uid) || null;
  if (online) {
    const row = {
      uid,
      id: online.id,
      name: online.name,
      seat: online.seat,
      color: online.color || '',
      avatar: online.avatar || '',
      badgeText: online.badgeText != null ? String(online.badgeText) : String((saved && saved.badgeText) || ''),
      badgeColor: online.badgeColor != null ? String(online.badgeColor) : String((saved && saved.badgeColor) || ''),
      badgeTextColor: online.badgeTextColor != null ? String(online.badgeTextColor) : String((saved && saved.badgeTextColor) || ''),
      badgeOpenText: online.badgeOpenText != null ? String(online.badgeOpenText) : String((saved && saved.badgeOpenText) || ''),
      badgeOpenColor: online.badgeOpenColor != null ? String(online.badgeOpenColor) : String((saved && saved.badgeOpenColor) || ''),
      badgeOpenTextColor: online.badgeOpenTextColor != null ? String(online.badgeOpenTextColor) : String((saved && saved.badgeOpenTextColor) || ''),
      lordId: Number(online.lordId) || Number(saved && saved.lordId) || 0,
      botBrain: online.bot === true
        ? (online.botBrain === 'weights' ? 'weights' : (online.botBrain || (saved && saved.botBrain) || 'scheme'))
        : String((saved && saved.botBrain) || ''),
      botStyle: online.bot === true
        ? (online.botStyle === 'aggressive' || online.botStyle === 'diplomatic' ? online.botStyle : (online.botStyle || (saved && saved.botStyle) || 'steady'))
        : String((saved && saved.botStyle) || ''),
      botSchemeId: online.bot === true && online.botScheme && online.botScheme.id
        ? String(online.botScheme.id)
        : String((saved && saved.botSchemeId) || ''),
      online: true,
      cityId: api.playerCity(online)?.id || state.cityAssignments.get(uid) || online.cityId || '',
      homeCityId: online.homeCityId || state.cityAssignments.get(uid) || '',
      cityIds: playerCities(online).map((city) => city.id),
    };
    state.roundProfiles.set(uid, row);
    return row;
  }
  return saved;
}

function participantObject(uid) {
  const online = state.players.get(uid);
  if (online) return online;
  const profile = roundProfileOf(uid);
  if (!profile) return null;
  return {
    uid,
    id: profile.id,
    name: profile.name,
    seat: profile.seat,
    color: profile.color || '',
    avatar: profile.avatar || '',
    cityId: profile.cityId || '',
    homeCityId: profile.homeCityId || '',
    cityIds: Array.isArray(profile.cityIds) ? profile.cityIds : [profile.cityId].filter(Boolean),
    ws: null,
    dailyOutput: null,
  };
}

function roundParticipantList() {
  return [...state.roundPlayers].map(participantObject).filter(Boolean);
}

function activeRoundParticipants() {
  return roundParticipantList().filter((p) => !state.roundLeft.has(p.uid));
}

function cityDecayPercent() {
  const conf = api.cfg();
  const value = Number(conf.cityDecayPercent);
  if (Number.isFinite(value)) return Math.max(0, Math.min(100, value));
  const legacy = Array.isArray(conf.cityIncomeDecay) ? Number(conf.cityIncomeDecay[0]) : 0;
  return Number.isFinite(legacy) ? Math.max(0, Math.min(100, legacy)) : 0;
}

// 从第几座城开始衰减。主城是第 1 座且始终不衰减，所以最小为 2。缺省 4：主城和前两座副城不衰减。
function cityDecayFrom() {
  const conf = api.cfg() || {};
  const value = Number(conf.cityDecayFrom);
  const start = Number.isFinite(value) ? Math.floor(value) : 4;
  return Math.max(2, Math.min(99, start));
}

// 持有 total 座城时，衰减区共用的档数。第 start 座是第 1 档，之后每多一座再加 1 档。
function cityDecaySteps(total) {
  const count = Math.max(0, Math.floor(Number(total) || 0));
  return Math.max(0, count - cityDecayFrom() + 1);
}

function multiplierForDecaySteps(steps) {
  if (steps <= 0) return 1;
  const percent = cityDecayPercent();
  if (percent <= 0) return 1;
  return Math.max(0, 1 - (steps * percent) / 100);
}

function cityIncomeMultiplierForCount(count) {
  return multiplierForDecaySteps(cityDecaySteps(count));
}

function cityMultiplierFor(p, city) {
  const cities = playerCities(p);
  const mainId = api.designatedMainCityId(p);
  if (mainId && city && city.id === mainId) return 1;
  const index = cities.findIndex((item) => item && city && item.id === city.id);
  const position = index >= 0 ? index + 1 : 0;
  if (position <= 0) return 1;
  const steps = cityDecaySteps(cities.length);
  // 主城不衰减。起点之前的城都不衰减，高级城池也一样。
  // 高级城池仍计入城池总数，所以会把起点及之后的城推到更高一档。
  if (position < cityDecayFrom()) return 1;
  return multiplierForDecaySteps(steps);
}

function cityDailyOutputOf(p, city) {
  const multiplier = cityMultiplierFor(p, city);
  const raw = buildingProduction(api.roomBuildings(), api.buildingsOfCity(p, city.id));
  const lord = mainCityLordBonus(p, city && city.id);
  const commercePercent = api.traitPointPercent('traitCommercePercent');
  const politicsPercent = api.traitPointPercent('traitPoliticsPercent');
  const militaryPercent = api.traitPointPercent('traitMilitaryPercent');
  const moneyDelta = lord ? lordAttributeDelta(lord.commerce, commercePercent) : 0;
  const foodDelta = lord ? lordAttributeDelta(lord.politics, politicsPercent) : 0;
  const militaryDelta = lord ? lordAttributeDelta(lord.military, militaryPercent) : 0;
  const moneyFactor = 1 + moneyDelta;
  const foodFactor = 1 + foodDelta;
  const built = {
    money: (Number(raw.money) || 0) * moneyFactor,
    food: (Number(raw.food) || 0) * foodFactor,
    troops: Number(raw.troops) || 0,
    stratagem: Number(raw.stratagem) || 0,
  };
  // 只有此刻仍归这名玩家的城才有每日最低。弃城后城会进无主列表，底数停掉。
  const owned = !!(
    p
    && city
    && state.cityOwners.get(city.id) === p.uid
    && !state.neutralCities.has(city.id)
    && !state.neutralCities.has(String(city.id || ''))
  );
  const floor = ownedDailyFloor({
    money: api.cfg().minDailyMoney,
    food: api.cfg().minDailyFood,
  }, owned);
  const out = cityOutputAfterDecay(built, floor, multiplier);
  const npcMoneyFactor = api.npcOutputFactor(city.id, 'commerce', 'traitCommercePercent');
  const npcFoodFactor = api.npcOutputFactor(city.id, 'politics', 'traitPoliticsPercent');
  const beforeNpc = { money: out.money, food: out.food, troops: out.troops, stratagem: out.stratagem };
  out.money = scaleCountByFactor(out.money, npcMoneyFactor);
  out.food = scaleCountByFactor(out.food, npcFoodFactor);
  const beforeLord = { money: out.money, food: out.food };
  const mainId = api.designatedMainCityId(p);
  const isMain = !!(mainId && city && String(city.id) === String(mainId));
  const lordScales = typeof api.lordYieldScales === 'function' ? (api.lordYieldScales(p.uid, { mainCity: isMain }) || {}) : {};
  const moneyScale = Number(lordScales.money);
  const foodScale = Number(lordScales.food);
  if (Number.isFinite(moneyScale) && moneyScale !== 1) out.money = Math.max(0, Math.floor(out.money * moneyScale));
  if (Number.isFinite(foodScale) && foodScale !== 1) out.food = Math.max(0, Math.floor(out.food * foodScale));
  const estateBonus = typeof api.estateBonusOf === 'function' ? (api.estateBonusOf(city && city.id) || {}) : {};
  const estateMoneyPercent = Math.max(0, Math.round(Number(estateBonus.moneyPercent) || 0));
  const estateFoodPercent = Math.max(0, Math.round(Number(estateBonus.foodPercent) || 0));
  const beforeEstate = { money: out.money, food: out.food };
  if (estateMoneyPercent > 0) out.money = applyPercentBonus(out.money, estateMoneyPercent);
  if (estateFoodPercent > 0) out.food = applyPercentBonus(out.food, estateFoodPercent);
  out.foodByType = cityTroopFoodByType(p, city.id);
  out.foodUpkeep = out.foodByType.infantry + out.foodByType.archer + out.foodByType.cavalry;
  // 告诉客户端：钱粮已经含每座城的每日最低系统产出，详情不要再加一次，也不要当成 0
  out.systemFloor = true;
  const produceLabel = { money: '钱', food: '粮', troops: '兵', stratagem: '计谋' };
  const defs = api.roomBuildings();
  out.detail = {
    floor: {
      money: Math.max(0, Number(floor.money) || 0),
      food: Math.max(0, Number(floor.food) || 0),
    },
    buildings: api.buildingsOfCity(p, city.id).map((entry) => {
      const id = api.buildingIdOf(entry);
      const def = defs.find((item) => item && item.id === id);
      const produce = def && def.produce;
      const output = def && def.enabled !== false ? Math.max(0, Number(def.output) || 0) : 0;
      return {
        name: (entry && entry.name) || (def && def.name) || '建筑',
        text: produceLabel[produce] && output > 0 ? `+${output} ${produceLabel[produce]}` : '无产出',
      };
    }),
    building: {
      money: Math.max(0, Number(raw.money) || 0),
      food: Math.max(0, Number(raw.food) || 0),
      troops: Math.max(0, Number(raw.troops) || 0),
      stratagem: Math.max(0, Number(raw.stratagem) || 0),
    },
      traits: lord ? {
        active: true,
        commerce: lord.commerce,
        politics: lord.politics,
        military: lord.military,
        moneyPercent: Math.round(moneyDelta * 100),
        foodPercent: Math.round(foodDelta * 100),
        militaryPercent: Math.round(militaryDelta * 100),
      } : { active: false },
    decayPercent: Math.max(0, Math.min(100, Math.round((1 - multiplier) * 100))),
    afterDecay: beforeNpc,
    npcs: api.postedCardsAt(city.id).flatMap((card) => {
      const office = typeof api.npcOfficeOf === 'function' ? api.npcOfficeOf(card.id, city.id) : '';
      if (!office) return [];
      const politicsOn = api.npcStatActive(card.id, city.id, 'politics');
      const commerceOn = api.npcStatActive(card.id, city.id, 'commerce');
      const militaryOn = api.npcStatActive(card.id, city.id, 'military');
      return [{
        name: card.name || 'NPC',
        office,
        officeName: api.npcOfficeName(office),
        politics: card.politics,
        commerce: card.commerce,
        military: card.military,
        politicsOn,
        commerceOn,
        militaryOn,
        moneyPercent: commerceOn ? Math.round(api.traitDelta(card.commerce, commercePercent) * 100) : 0,
        foodPercent: politicsOn ? Math.round(api.traitDelta(card.politics, politicsPercent) * 100) : 0,
        militaryPercent: militaryOn ? Math.round(api.traitDelta(card.military, militaryPercent) * 100) : 0,
      }];
    }),
    npcMoneyFactor,
    npcFoodFactor,
    lordYield: {
      before: beforeLord,
      moneyScale: Number.isFinite(moneyScale) ? moneyScale : 1,
      foodScale: Number.isFinite(foodScale) ? foodScale : 1,
      reform: lordScales.reform === 'food' || lordScales.reform === 'money' ? lordScales.reform : '',
    },
    estates: {
      moneyPercent: estateMoneyPercent,
      foodPercent: estateFoodPercent,
      before: beforeEstate,
      farm: estateBonus.farm || { percent: 0, count: 0 },
      market: estateBonus.market || { percent: 0, count: 0 },
    },
  };
  return out;
}

function dailyProductionOf(p) {
  const totals = { money: 0, food: 0, troops: 0, stratagem: 0 };
  const cities = playerCities(p);
  if (cities.length) {
    cities.forEach((city) => {
      const out = cityDailyOutputOf(p, city);
      totals.money += out.money;
      totals.food += out.food;
      totals.troops += out.troops;
      totals.stratagem += out.stratagem;
    });
    return totals;
  }
  const raw = buildingProduction(api.roomBuildings(), api.buildingsOf(p));
  const mainId = typeof api.designatedMainCityId === 'function' ? api.designatedMainCityId(p) : '';
  const lord = mainCityLordBonus(p, mainId);
  const moneyDelta = lord ? lordAttributeDelta(lord.commerce, api.traitPointPercent('traitCommercePercent')) : 0;
  const foodDelta = lord ? lordAttributeDelta(lord.politics, api.traitPointPercent('traitPoliticsPercent')) : 0;
  return withCityDailyFloor({
    money: (Number(raw.money) || 0) * (1 + moneyDelta),
    food: (Number(raw.food) || 0) * (1 + foodDelta),
    troops: Number(raw.troops) || 0,
    stratagem: Number(raw.stratagem) || 0,
  }, { money: 0, food: 0 });
}

function creditCityDailyProduction(p) {
  const daily = dailyProductionOf(p);
  playerCities(p).forEach((city) => {
    const out = cityDailyOutputOf(p, city);
    const stock = cityStockOf(city.id);
    stock.money = Math.max(0, Math.floor(Number(stock.money) || 0)) + Math.max(0, Math.floor(Number(out.money) || 0));
    stock.food = Math.floor(Number(stock.food) || 0) + Math.max(0, Math.floor(Number(out.food) || 0));
    stock.troops = Math.max(0, Math.floor(Number(stock.troops) || 0)) + Math.max(0, Math.floor(Number(out.troops) || 0));
  });
  if (typeof api.applyLordFoodPenalty === 'function') api.applyLordFoodPenalty(p);
  p.dailyOutput = daily;
  return daily;
}

function creditNeutralCityProduction() {
  // 无人城池的已建成建筑暂停入账。建筑留在城里，被占领后再随城主结算。
}

function totalDailyOutputOf(p) {
  const own = dailyProductionOf(p);
  let taxMoney = 0;
  let taxFood = 0;
  for (const [vassalUid, info] of state.vassalInfo) {
    if (Number(info.lordUid) !== Number(p.uid)) continue;
    const vassal = participantObject(vassalUid);
    if (!vassal) continue;
    const out = dailyProductionOf(vassal);
    const baseRates = api.tributeRatesOf(vassalUid, info);
    const rates = typeof api.lordTributeRates === 'function'
      ? api.lordTributeRates(p.uid, baseRates, vassalUid)
      : baseRates;
    taxMoney += Math.floor((Number(out.money) || 0) * rates.money / 100);
    taxFood += Math.floor((Number(out.food) || 0) * rates.food / 100);
  }
  return {
    money: Math.max(0, Math.floor(own.money + taxMoney)),
    food: Math.max(0, Math.floor(own.food + taxFood)),
  };
}

function resetRoundResources() {
  invalidateBotSharedResources();
  if (typeof api.resetLordSkills === 'function') api.resetLordSkills();
  api.clearSchemeRuntime();
  state.roundResources.clear();
  state.cityResources.clear();
  state.cityDefense.clear();
  state.fortresses.clear();
  if (state.estates) state.estates.clear();
  state.roundHonor.clear();
  state.neutralCities.clear();
  state.shopPurchases.clear();
  state.roundBuildings.clear();
  state.roundBuildQueue.clear();
  state.marches.clear();
  state.battles.clear();
  if (state.finishedBattles) state.finishedBattles.clear();
  if (state.dismissedBattles) state.dismissedBattles.clear();
  state.vassalInfo.clear();
  state.vassals.clear();
  if (typeof api.pushFactionChannels === 'function') api.pushFactionChannels();
  if (state.vassalRebelCounts) state.vassalRebelCounts.clear();
  if (state.vassalAssistPending) state.vassalAssistPending.clear();
  if (state.vassalRecordKeep) state.vassalRecordKeep.clear();
  state.cityCabinet.clear();
  state.rebelPriceLevels.clear();
  api.clearVassalOffers();
  state.vassalRequests.clear();
  state.vassalRequestCooldowns.clear();
  if (state.cabinetApplyRequests) state.cabinetApplyRequests.clear();
  if (state.cabinetApplyCooldowns) state.cabinetApplyCooldowns.clear();
  if (state.cityGiftOffers) state.cityGiftOffers.clear();
  state.vassalOrders.clear();
  state.conscriptCooldowns.clear();
  if (typeof api.clearReliefOrders === 'function') api.clearReliefOrders();
  state.roundDeprived.clear();
  state.tradeOffers.clear();
  state.shopPurchases.clear(); // 每位玩家的商店购买计数按局清零
  state.recruitCooldowns.clear(); // 招兵冷却按局清零
  state.recruitJobs.clear();
  state.recruitAccrual.clear();
  if (state.fallenCityRecruits) state.fallenCityRecruits.clear();
  state.transportCooldowns.clear(); // 运输冷却按局清零
  state.transportTasks.clear();
  state.nextTransportTaskId = 1;
  state.tradeTasks.clear();
  state.nextTradeTaskId = 1;
  state.capitalMoves.clear();
  state.occupationShields.clear();
  api.stopMarchTimer();
  api.clearBuildTimers();
  for (const p of api.roundPlayerList()) {
    const city = api.playerCity(p);
    const profile = city ? api.cityLevelProfile(api.cityLevelOf(city)) : null;
    const seededBuildings = profile
      ? api.expandLevelBuildings(profile).map((entry) => ({ ...entry, cityId: city ? city.id : '' }))
      : [];
    const openingTroops = profile
      ? Math.max(0, Number(profile.troops) || 0)
      : Math.max(0, Number(api.cfg().startTroops) || 0);
    const openingUnits = profile && profile.units && typeof profile.units === 'object' ? profile.units : null;
    const startStock = {
      money: Math.max(0, Math.floor(Number(api.cfg().startMoney) || 0)),
      food: Math.max(0, Math.floor(Number(api.cfg().startFood) || 0)),
      troops: openingTroops,
      infantry: openingUnits ? Math.max(0, Math.floor(Number(openingUnits.infantry) || 0)) : openingTroops,
      archer: openingUnits ? Math.max(0, Math.floor(Number(openingUnits.archer) || 0)) : 0,
      cavalry: openingUnits ? Math.max(0, Math.floor(Number(openingUnits.cavalry) || 0)) : 0,
    };
    // 开局时每位玩家只有主城；初始钱粮兵全部放在主城，之后由每城产出/运输/战利品分别记账。
    if (city) {
      state.cityResources.set(city.id, startStock);
      if (typeof api.applyOpeningLordSkills === 'function') api.applyOpeningLordSkills(p, city.id);
    }
    state.roundHonor.set(p.uid, Math.max(0, Number(api.cfg().startHonor) || 0));
    state.roundResources.set(p.uid, createPlayerResourceView(p.uid));
    state.roundBuildings.set(p.uid, seededBuildings);
    state.roundBuildQueue.set(p.uid, []);
    p.dailyOutput = dailyProductionOf(p); // 当天产出（建筑来自城池等级初始化）
    if (city && profile) {
      console.log(
        `[城池等级] ${p.name} 分配到 ${city.name}（${profile.level}级）：兵 ${profile.troops}，建筑 ${seededBuildings.length} 座`,
      );
    }
  }
  api.initializeCityLevels();
  state.achievementChecks = true;
  if (typeof api.evaluateAchievements === 'function') {
    for (const p of api.roundPlayerList()) api.evaluateAchievements(p.uid);
  }
}

function resourcesOf(p) {
  if (!p) return { money: 0, food: 0, troops: 0, honor: 0 };
  return api.ensureRoundResources(p.uid);
}

function resourcesPayload() {
  return {
    t: 'resources',
    round: state.round,
    day: state.day,
    dayStartedAt: state.dayStartedAt,
    daySeconds: api.cfg().daySeconds,
    serverNow: Date.now(),
    cityShields: api.cityShieldPayload(),
    tradeKinds: { ...api.cfg().tradeKinds },
    // 中立城建筑清单（放火需要按目标城选择具体建筑）
    neutralCities: api.neutralCitiesPayload(),
    players: roundParticipantList().map((p) => api.resourcePlayerSnapshot(p)),
  };
}

function noteDirtyCityId(cityId, key) {
  const id = String(cityId || '');
  if (id) resourceDirtyCityIds.add(id);
  if (key === 'troops') {
    stockEpoch.garrison += 1;
    const owner = state.cityOwners.get(id);
    if (owner != null && typeof api.evaluateAchievements === 'function') api.evaluateAchievements(owner);
  } else if (key === 'money' || key === 'food') stockEpoch.economy += 1;
}

function noteDirtyShell(uid) {
  const id = Number(uid);
  if (Number.isFinite(id)) resourceDirtyShellUids.add(id);
  stockEpoch.economy += 1;
}

function queueResourceFlush() {
  if (resourceFlushing) {
    resourceFlushAgain = true;
    return;
  }
  if (resourceFlushQueued) return;
  resourceFlushQueued = true;
  queueMicrotask(flushResourceBroadcast);
}

function broadcastResources() {
  resourceDirtyAll = true;
  queueResourceFlush();
}

function resourceMetaKey(full) {
  return JSON.stringify({
    day: full.day,
    dayStartedAt: full.dayStartedAt,
    daySeconds: full.daySeconds,
    cityShields: full.cityShields,
    tradeKinds: full.tradeKinds,
    neutralCities: full.neutralCities,
  });
}

function decoyCountOf(playerId) {
  if (typeof api.lordDecoyCount !== 'function') return 0;
  for (const player of state.players.values()) {
    if (player && player.id === playerId) return api.lordDecoyCount(player.uid);
  }
  const profile = [...(state.roundProfiles ? state.roundProfiles.values() : [])].find((row) => row && row.id === playerId);
  return profile ? api.lordDecoyCount(profile.uid) : 0;
}

function resourcePrivateKey(raw) {
  return JSON.stringify({
    premium: raw.resources && raw.resources.premium,
    shopPurchased: raw.shopPurchased || {},
    buildings: raw.buildings || {},
    capitalMove: raw.capitalMove || null,
    buildBoostUntil: Number(raw.buildBoostUntil) || 0,
    recruitBoostUntil: Number(raw.recruitBoostUntil) || 0,
    decoys: decoyCountOf(raw.id),
    daily: raw.daily || {},
    totalDaily: raw.totalDaily || {},
    buildingCount: raw.buildingCount,
  });
}

function sameResourceIds(left, right) {
  if (!left || !right || left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (String(left[i]) !== String(right[i])) return false;
  }
  return true;
}

function resourcePublicView(raw, prev, partial) {
  const resources = raw.resources || {};
  const cities = Array.isArray(raw.cities) ? raw.cities : [];
  const completed = partial && prev
    ? prev.completed
    : (raw.buildings && Array.isArray(raw.buildings.completed) ? raw.buildings.completed : []);
  const shell = {
    id: raw.id,
    name: raw.name,
    color: raw.color || '',
    avatar: raw.avatar || '',
    avatarFrame: isAvatarFrame(raw.avatarFrame) ? raw.avatarFrame : '',
    troopIcon: isTroopMarker(raw.troopIcon) ? raw.troopIcon : '',
    badge: raw.badge,
    badgeColor: raw.badgeColor,
    badgeTextColor: raw.badgeTextColor || '#061312',
    badgeKey: raw.badgeKey,
    factionName: raw.factionName,
    factionRootId: raw.factionRootId,
    online: raw.online,
    outOfRound: raw.outOfRound === true,
    deprived: raw.deprived,
    resources: {
      money: resources.money,
      food: resources.food,
      troops: resources.troops,
      honor: resources.honor,
    },
    traits: raw.traits,
    daily: raw.daily,
    totalDaily: raw.totalDaily,
    buildingCount: raw.buildingCount,
  };
  const cityMap = partial && prev ? new Map(prev.cityMap) : new Map();
  for (const city of cities) {
    if (!city || !city.id) continue;
    cityMap.set(city.id, { key: JSON.stringify(city), city });
  }
  return {
    shell,
    shellKey: JSON.stringify(shell),
    cityMap,
    cityIds: partial && prev ? prev.cityIds : cities.map((city) => city && city.id).filter(Boolean),
    completed,
    completedKey: partial && prev ? prev.completedKey : JSON.stringify(completed),
    privateKey: resourcePrivateKey(raw),
    raw,
  };
}

function compactPublicPlayer(view, prev) {
  const player = { ...view.shell };
  const idsChanged = !prev || prev.cityIds.join('\u0001') !== view.cityIds.join('\u0001');
  if (idsChanged) player.cityIds = view.cityIds;
  const changedCities = [];
  for (const [id, entry] of view.cityMap) {
    const prevEntry = prev && prev.cityMap.get(id);
    if (!prevEntry || prevEntry.key !== entry.key) changedCities.push(entry.city);
  }
  if (changedCities.length) player.cities = changedCities;
  if (!prev || prev.completedKey !== view.completedKey) {
    player.buildings = { completed: view.completed };
  }
  return player;
}

function visibleResourceFacts(viewerUid) {
  const full = botSharedResourcesPayload();
  const viewerId = (() => {
    const uid = Number(viewerUid);
    for (const player of roundParticipantList()) {
      if (Number(player.uid) === uid) return player.id;
    }
    const live = state.players && state.players.get(uid);
    return live ? live.id : '';
  })();
  const players = [];
  let self = null;
  for (const raw of full.players) {
    if (!raw || !raw.id) continue;
    const view = resourcePublicView(raw);
    const row = {
      ...view.shell,
      cityIds: view.cityIds,
      cities: [...view.cityMap.values()].map((entry) => entry.city),
      buildings: { completed: view.completed },
    };
    players.push(row);
    if (viewerId && raw.id === viewerId) self = { ...row, ...resourceSelfPayload(raw) };
  }
  return {
    round: full.round,
    day: full.day,
    dayStartedAt: full.dayStartedAt,
    daySeconds: full.daySeconds,
    serverNow: full.serverNow,
    cityShields: full.cityShields,
    tradeKinds: full.tradeKinds,
    neutralCities: full.neutralCities,
    players,
    self,
  };
}

function resourceSelfPayload(raw) {
  return {
    premium: raw.resources && raw.resources.premium,
    shopPurchased: raw.shopPurchased || {},
    buildings: raw.buildings || { completed: [], pending: [] },
    capitalMove: raw.capitalMove || null,
    buildBoostUntil: Number(raw.buildBoostUntil) || 0,
    recruitBoostUntil: Number(raw.recruitBoostUntil) || 0,
    decoys: decoyCountOf(raw.id),
    daily: raw.daily,
    totalDaily: raw.totalDaily,
    buildingCount: raw.buildingCount,
  };
}

function resourceViewChanged(view, prev) {
  if (!prev) return true;
  if (prev.shellKey !== view.shellKey || prev.completedKey !== view.completedKey) return true;
  if (prev.cityIds.join('\u0001') !== view.cityIds.join('\u0001')) return true;
  for (const [id, entry] of view.cityMap) {
    const prevEntry = prev.cityMap.get(id);
    if (!prevEntry || prevEntry.key !== entry.key) return true;
  }
  return false;
}

function emitResourcePatch(head, next, previous, meta, metaChanged, dirty, removed) {
  resourceBroadcastPlayers = next;
  resourceBroadcastMeta = meta;
  const privateChanged = (() => {
    for (const [id, view] of next) {
      const prev = previous.get(id);
      if (!prev || prev.privateKey !== view.privateKey) return true;
    }
    return false;
  })();
  if (!dirty.length && !removed.length && !metaChanged && !privateChanged) return;
  const shared = {
    t: 'resources',
    patch: true,
    round: head.round,
    serverNow: head.serverNow,
  };
  if (metaChanged) {
    shared.day = head.day;
    shared.dayStartedAt = head.dayStartedAt;
    shared.daySeconds = head.daySeconds;
    shared.cityShields = head.cityShields;
    shared.tradeKinds = head.tradeKinds;
    shared.neutralCities = head.neutralCities;
  }
  if (dirty.length) shared.players = dirty;
  if (removed.length) shared.removed = removed;
  const sharedText = JSON.stringify(shared);
  for (const viewer of api.roundPlayerList()) {
    const view = viewer && next.get(viewer.id);
    const prev = view && previous.get(viewer.id);
    const selfChanged = view && (!prev || prev.privateKey !== view.privateKey);
    if (!dirty.length && !removed.length && !metaChanged && !selfChanged) continue;
    if (!selfChanged) sendRaw(viewer.ws, sharedText);
    else send(viewer.ws, { ...shared, self: resourceSelfPayload(view.raw) });
  }
  if (typeof api.refreshMatchBotFacts === 'function') api.refreshMatchBotFacts();
}

function flushAllResources() {
  const full = resourcesPayload();
  const meta = resourceMetaKey(full);
  const metaChanged = meta !== resourceBroadcastMeta;
  const next = new Map();
  const dirty = [];
  for (const raw of full.players) {
    if (!raw || !raw.id) continue;
    const view = resourcePublicView(raw);
    next.set(raw.id, view);
    const prev = resourceBroadcastPlayers.get(raw.id);
    if (resourceViewChanged(view, prev)) dirty.push(compactPublicPlayer(view, prev));
  }
  const removed = [];
  for (const id of resourceBroadcastPlayers.keys()) {
    if (!next.has(id)) removed.push(id);
  }
  emitResourcePatch(full, next, resourceBroadcastPlayers, meta, metaChanged, dirty, removed);
}

function flushScopedResources(cityIds, shellUids) {
  const byUid = new Map();
  for (const cityId of cityIds) {
    const owner = api.cityOwnerOf(cityId);
    if (!owner) continue;
    const uid = Number(owner.uid);
    let set = byUid.get(uid);
    if (!set) {
      set = new Set();
      byUid.set(uid, set);
    }
    set.add(String(cityId));
  }
  for (const uid of shellUids) {
    if (!byUid.has(uid)) byUid.set(uid, new Set());
  }
  const head = {
    round: state.round,
    day: state.day,
    dayStartedAt: state.dayStartedAt,
    daySeconds: api.cfg().daySeconds,
    serverNow: Date.now(),
    tradeKinds: api.cfg().tradeKinds,
    neutralCities: api.neutralCitiesPayload(),
  };
  const meta = resourceMetaKey(head);
  const metaChanged = meta !== resourceBroadcastMeta;
  const next = new Map(resourceBroadcastPlayers);
  const dirty = [];
  for (const [uid, cityFilter] of byUid) {
    const player = participantObject(uid);
    if (!player || !player.id) continue;
    const prev = resourceBroadcastPlayers.get(player.id);
    const owned = playerCities(player).map((city) => city && city.id).filter(Boolean);
    const partial = !!(prev && sameResourceIds(prev.cityIds, owned));
    const raw = api.resourcePlayerSnapshot(player, partial ? cityFilter : null);
    const view = resourcePublicView(raw, prev, partial);
    next.set(player.id, view);
    if (resourceViewChanged(view, prev)) dirty.push(compactPublicPlayer(view, prev));
  }
  emitResourcePatch(head, next, resourceBroadcastPlayers, meta, metaChanged, dirty, []);
}

function flushResourceBroadcast() {
  resourceFlushQueued = false;
  resourceFlushing = true;
  const dirtyAll = resourceDirtyAll;
  const cityIds = drainSet(resourceDirtyCityIds, dirtyCityScratch);
  const shellUids = drainSet(resourceDirtyShellUids, dirtyShellScratch);
  resourceDirtyAll = false;
  try {
    if (resourceBroadcastRound !== state.round) {
      resourceBroadcastRound = state.round;
      resourceBroadcastMeta = '';
      resourceBroadcastPlayers = new Map();
      invalidateBotSharedResources();
    }
    if (!dirtyAll && resourceBroadcastPlayers.size && !cityIds.length && !shellUids.length) return;
    if (dirtyAll || !resourceBroadcastPlayers.size) flushAllResources();
    else flushScopedResources(cityIds, shellUids);
  } finally {
    resourceFlushing = false;
    if (resourceFlushAgain) {
      resourceFlushAgain = false;
      queueResourceFlush();
    }
  }
}

function troopUpkeepReductionOf(p, cityId, unitType) {
  if (!p) return 0;
  return api.barracksEffectPercent(p.uid, 'upkeepReduce', cityId, unitType || 'infantry');
}

function marchHomeCityId(map, p, march) {
  const fallback = api.playerCity(p)?.id || '';
  const home = march.home || march.from;
  if (!home) return fallback;
  const index = api.cityIndexAt(map, home.x, home.y);
  return index >= 0 ? map.cities[index].id : fallback;
}

function applyTroopGroupShares(group, survivors) {
  const cityTroops = Math.max(0, Math.floor(Number(group.cityTroops) || 0));
  const marchSources = group.marches.map((march) => {
    const troops = Math.max(0, Math.floor(Number(march.troops) || 0));
    const decoys = Math.min(troops, Math.max(0, Math.floor(Number(march.decoyTroops) || 0)));
    return { march, troops: troops - decoys, decoys };
  });
  const before = cityTroops + marchSources.reduce((sum, item) => sum + item.troops, 0);
  const target = Math.max(0, Math.floor(Number(survivors) || 0));
  if (!before || target >= before) return;

  // 粮不够时城内兵和野外部队按现有兵力比例分摊，不能先把驻军整支裁光、城里却一兵不减。
  const shares = [{ kind: 'city', troops: cityTroops }];
  for (const item of marchSources) shares.push({ kind: 'march', march: item.march, troops: item.troops });
  const kept = shares.map((item) => Math.floor(target * item.troops / before));
  let left = target - kept.reduce((sum, n) => sum + n, 0);
  const rank = shares.map((item, index) => ({
    index,
    frac: (target * item.troops) / before - kept[index],
  }));
  rank.sort((a, b) => b.frac - a.frac || a.index - b.index);
  for (const row of rank) {
    if (left <= 0) break;
    kept[row.index] += 1;
    left -= 1;
  }

  addCityTroopKind(group.cityId, group.unitType || 'infantry', kept[0] - cityTroops);
  let changed = false;
  for (let i = 0; i < marchSources.length; i += 1) {
    const item = marchSources[i];
    const share = kept[i + 1];
    if (share === item.troops) continue;
    const next = share + (item.decoys || 0);
    if (typeof api.applyFoodLossToMarch === 'function') api.applyFoodLossToMarch(item.march, next);
    else item.march.troops = next;
    changed = true;
  }
  if (api.pruneEmptyMarches('粮耗裁兵') > 0) changed = true;
  return changed;
}

const FOOD_TYPES = ['infantry', 'archer', 'cavalry'];

function eatingByType(p, cityId, marches) {
  const counts = troopCountsOfCity(cityId);
  const out = { infantry: counts.infantry, archer: counts.archer, cavalry: counts.cavalry };
  for (const march of marches || []) {
    const type = unitTypeOf(march.unitType) || 'infantry';
    const troops = Math.max(0, Math.floor(Number(march.troops) || 0));
    const decoys = Math.min(troops, Math.max(0, Math.floor(Number(march.decoyTroops) || 0)));
    out[type] += troops - decoys;
  }
  return out;
}

function typeFoodCost(count, rate, npc) {
  if (count <= 0 || rate <= 0) return 0;
  return scaleCountByFactor(Math.ceil(count * rate), npc);
}

function foodOfCounts(counts, rates, npc) {
  return FOOD_TYPES.reduce((sum, type) => sum + typeFoodCost(counts[type], rates[type], npc), 0);
}

function survivorsForFood(counts, rates, npc, food) {
  const left = { infantry: counts.infantry, archer: counts.archer, cavalry: counts.cavalry };
  let need = foodOfCounts(left, rates, npc);
  const guard = FOOD_TYPES.reduce((sum, type) => sum + left[type], 0);
  for (let step = 0; step < guard && need > food; step += 1) {
    const order = cutOrder(FOOD_TYPES.filter((type) => left[type] > 0).map((type) => ({
      unitType: type,
      troops: left[type],
      rate: rates[type],
    })));
    const type = order.find((item) => rates[item] > 0 && left[item] > 0);
    if (!type) break;
    left[type] -= 1;
    need = foodOfCounts(left, rates, npc);
  }
  return { counts: left, need };
}

function marchesOfType(marches, type) {
  return (marches || []).filter((march) => (unitTypeOf(march.unitType) || 'infantry') === type);
}

function troopsEatingAt(p, cityId) {
  const counts = eatingByType(p, cityId, marchesEatingAt(p, cityId));
  return FOOD_TYPES.reduce((sum, type) => sum + counts[type], 0);
}

function cityTroopFoodByType(p, cityId) {
  const military = militaryFoodFactor(p, cityId);
  const npc = typeof api.npcUpkeepFactor === 'function' ? api.npcUpkeepFactor(cityId) : 1;
  const counts = eatingByType(p, cityId, marchesEatingAt(p, cityId));
  const out = { infantry: 0, archer: 0, cavalry: 0 };
  for (const type of FOOD_TYPES) {
    const rate = playerTroopFoodRate(p, cityId, type) * military;
    out[type] = typeFoodCost(counts[type], rate, npc);
  }
  return out;
}

function cityTroopFoodOf(p, cityId) {
  const byType = cityTroopFoodByType(p, cityId);
  return byType.infantry + byType.archer + byType.cavalry;
}
function marchesEatingAt(p, cityId) {
  const wanted = String(cityId || '');
  const map = api.roomMap();
  const marches = [];
  for (const march of state.marches.values()) {
    if (!march || !p || march.uid !== p.uid) continue;
    if (marchHomeCityId(map, p, march) !== wanted) continue;
    marches.push(march);
  }
  return marches;
}

function playerTroopFoodRate(p, cityId, unitType) {
  const perTroop = Math.max(0, Math.floor(Number(api.cfg().troopFoodPerDay) || 0));
  const reductionPercent = troopUpkeepReductionOf(p, cityId, unitType);
  return perTroop * (1 - reductionPercent / 100);
}

function militaryFoodFactor(p, cityId) {
  const lord = mainCityLordBonus(p, cityId);
  if (!lord) return 1;
  return Math.max(0, 1 - lordAttributeDelta(lord.military, api.traitPointPercent('traitMilitaryPercent')));
}

function settleTroopFood(p) {
  const perTroop = Math.max(0, Math.floor(Number(api.cfg().troopFoodPerDay) || 0));
  if (perTroop <= 0) return null;

  const map = api.roomMap();
  const groups = new Map();
  for (const city of playerCities(p)) {
    groups.set(city.id, {
      cityId: city.id,
      cityTroops: troopsOfCity(city.id),
      marches: [],
    });
  }
  for (const march of state.marches.values()) {
    if (!march || march.uid !== p.uid) continue;
    const homeCityId = marchHomeCityId(map, p, march);
    let group = groups.get(homeCityId);
    if (!group) {
      const fallback = api.playerCity(p);
      if (!fallback) continue;
      if (!groups.has(fallback.id)) {
        groups.set(fallback.id, { cityId: fallback.id, cityTroops: troopsOfCity(fallback.id), marches: [] });
      }
      group = groups.get(fallback.id);
    }
    group.marches.push(march);
  }

  let beforeTotal = 0;
  let afterTotal = 0;
  let foodBeforeTotal = 0;
  let foodUsedTotal = 0;
  let marchesChanged = false;
  let reductionPercent = 0;
  const cities = [];

  for (const group of groups.values()) {
    const stock = cityStockOf(group.cityId);
    const military = militaryFoodFactor(p, group.cityId);
    const npc = typeof api.npcUpkeepFactor === 'function' ? api.npcUpkeepFactor(group.cityId) : 1;
    const counts = eatingByType(p, group.cityId, group.marches);
    const rates = {};
    for (const type of FOOD_TYPES) rates[type] = playerTroopFoodRate(p, group.cityId, type) * military;
    if (!reductionPercent) reductionPercent = troopUpkeepReductionOf(p, group.cityId, 'infantry');
    const before = FOOD_TYPES.reduce((sum, type) => sum + counts[type], 0);
    const rawFood = Math.floor(Number(stock.food) || 0);
    const foodBefore = Math.max(0, rawFood);
    const fullNeed = foodOfCounts(counts, rates, npc);
    let after = before;
    let foodUsed = fullNeed;

    beforeTotal += before;
    foodBeforeTotal += foodBefore;

    const applyType = (type, survivors) => {
      const typed = {
        cityId: group.cityId,
        cityTroops: troopCountsOfCity(group.cityId)[type] || 0,
        marches: marchesOfType(group.marches, type),
        unitType: type,
      };
      if (applyTroopGroupShares(typed, survivors)) marchesChanged = true;
    };

    const survived = { infantry: counts.infantry, archer: counts.archer, cavalry: counts.cavalry };
    if (rawFood < 0) {
      foodUsed = 0;
      after = 0;
      for (const type of FOOD_TYPES) {
        if (rates[type] > 0 && counts[type] > 0) {
          survived[type] = 0;
          applyType(type, 0);
        } else after += counts[type];
      }
    } else if (foodBefore >= fullNeed) {
      stock.food = rawFood - fullNeed;
    } else {
      const fit = survivorsForFood(counts, rates, npc, foodBefore);
      after = FOOD_TYPES.reduce((sum, type) => sum + fit.counts[type], 0);
      foodUsed = Math.min(foodBefore, fit.need);
      stock.food = foodBefore - foodUsed;
      for (const type of FOOD_TYPES) {
        survived[type] = fit.counts[type];
        if (fit.counts[type] !== counts[type]) applyType(type, fit.counts[type]);
      }
    }

    afterTotal += after;
    foodUsedTotal += foodUsed;
    const losses = { infantry: 0, archer: 0, cavalry: 0 };
    for (const type of FOOD_TYPES) losses[type] = Math.max(0, counts[type] - survived[type]);
    const lost = FOOD_TYPES.reduce((sum, type) => sum + losses[type], 0);
    if (lost > 0) {
      const city = api.mapCities().find((item) => item && item.id === group.cityId);
      cities.push({ name: (city && city.name) || '城池', deducted: lost, losses });
    }
  }

  if (!beforeTotal) return null;
  return {
    deducted: beforeTotal - afterTotal,
    before: beforeTotal,
    after: afterTotal,
    foodUsed: foodUsedTotal,
    perTroop,
    reductionPercent,
    foodBefore: foodBeforeTotal,
    foodAfter: foodBeforeTotal - foodUsedTotal,
    marchesChanged,
    cities,
  };
}

/** 粮耗改过野外部队后，把减员或移除后的行军快照发给在局玩家。 */
function publishMarchFoodLoss(changed) {
  if (!changed || typeof api.broadcastMarchState !== 'function') return;
  api.broadcastMarchState();
}

function foodLossSubtitle(losses) {
  const parts = [];
  for (const type of FOOD_TYPES) {
    const count = Math.max(0, Math.round(Number(losses && losses[type]) || 0));
    if (count > 0) parts.push(`${UNIT_LABELS[type]} ${count}`);
  }
  return parts.join('、');
}

function sendFoodShortNotice(player, name, losses) {
  if (!player || !player.ws) return;
  const subtitle = foodLossSubtitle(losses);
  const lost = FOOD_TYPES.reduce((sum, type) => sum + Math.max(0, Math.round(Number(losses && losses[type]) || 0)), 0);
  if (lost <= 0) return;
  const cityName = name || '城池';
  const text = `「${cityName}」粮草不足：损失 ${lost} 名兵力`;
  send(player.ws, { t: 'toast', tone: 'danger', category: 'loss', text });
  send(player.ws, { t: 'player-notice', kind: 'loss', at: Date.now(), text });
  send(player.ws, {
    t: 'player-notice',
    kind: 'attack',
    at: Date.now(),
    text: subtitle,
    title: `${cityName}粮耗不足损兵`,
    subtitle,
    cityName,
  });
}

function sendTroopUpkeepNotice(p, upkeep) {
  if (!upkeep || !p || !p.ws) return;
  const cities = Array.isArray(upkeep.cities) ? upkeep.cities : [];
  for (const city of cities) sendFoodShortNotice(p, city.name, city.losses);
}

function advanceDay() {
  if (state.phase !== 'playing') return;
  state.day += 1;
  state.dayStartedAt = Date.now();
  if (typeof api.onLordDay === 'function') api.onLordDay();
  const players = roundParticipantList();
  const upkeepNotices = [];
  const blockNotices = [];
  let marchesChanged = false;
  for (const p of players) {
    // 有主的城把「每日最低系统产出 + 该城建筑产出」记入该城库存。无主城的建筑暂停入账。
    const out = creditCityDailyProduction(p);
    // 先让部队吃粮，再向宗主缴税；粮不够时裁减到剩余粮能供养的兵数
    const upkeep = settleTroopFood(p);
    if (upkeep && upkeep.deducted > 0) upkeepNotices.push({ p, upkeep });
    if (upkeep && upkeep.marchesChanged) marchesChanged = true;
    const blockNotice = api.settleSchemeBlockDaily(p);
    if (blockNotice) blockNotices.push({ p, notice: blockNotice });
  }
  publishMarchFoodLoss(marchesChanged);
  creditNeutralCityProduction();
  api.collectDailyTribute(1);
  const familyChanged = api.settleFamilyProgress();
  broadcastResources();
  if (familyChanged) api.broadcastNpcState();
  for (const item of upkeepNotices) sendTroopUpkeepNotice(item.p, item.upkeep);
  for (const item of blockNotices) {
    if (item.notice.closed && item.notice.text) send(item.p.ws, { t: 'toast', text: item.notice.text });
    api.sendSchemeState(item.p);
  }
  api.saveRoundSnapshotNow();
  api.checkHonorVictory();
  if (typeof api.tickMatchBotsDaily === 'function') api.tickMatchBotsDaily();
  const first = players[0]?.dailyOutput;
  console.log(
    `[对局] 第 ${state.day} 天：${players.length} 名玩家结算，每人 钱+${first ? first.money : 0} 粮+${first ? first.food : 0} 兵+${first ? first.troops : 0}（有主城每日最低系统产出 钱${api.cfg().minDailyMoney}/粮${api.cfg().minDailyFood}，无主城建筑暂停入账，兵粮消耗 ${api.cfg().troopFoodPerDay}/兵）`,
  );
  if (upkeepNotices.length) {
    console.log(
      `[兵粮] 第 ${state.day} 天裁兵：${upkeepNotices.map(({ p, upkeep }) => `${p.name} ${upkeep.before}→${upkeep.after}（-${upkeep.deducted}）`).join('，')}`,
    );
  }
}

function startGameClock() {
  api.stopDayTimer();
  state.day = 1;
  state.dayStartedAt = Date.now();
  state.dayTimer = setInterval(advanceDay, api.cfg().daySeconds * 1000);
  api.startRecruitTicker();
  if (typeof api.tickMatchBotsDaily === 'function') api.tickMatchBotsDaily();
}

function alignGameClock() {
  api.stopDayTimer();
  const dayMs = Math.max(1000, (Number(api.cfg().daySeconds) || 10) * 1000);
  const now = Date.now();
  const elapsed = Math.max(0, now - (Number(state.dayStartedAt) || now));
  const wait = Math.max(0, dayMs - (elapsed % dayMs));
  state.dayTimer = setTimeout(() => {
    advanceDay();
    state.dayTimer = setInterval(advanceDay, dayMs);
  }, wait);
  api.startRecruitTicker();
  if (typeof api.tickMatchBotsDaily === 'function') api.tickMatchBotsDaily();
}

function stopGameClock() {
  if (typeof api.resetLordSkills === 'function') api.resetLordSkills();
  api.stopResultTimer();
  state.resultReturnAt = 0;
  api.stopDayTimer();
  api.stopMarchTimer();
  api.stopRecruitTicker();
  api.clearBuildTimers();
  api.clearSchemeRuntime();
  state.day = 0;
  state.dayStartedAt = 0;
  state.roundResources.clear();
  state.cityResources.clear();
  state.cityDefense.clear();
  state.fortresses.clear();
  if (state.estates) state.estates.clear();
  state.roundHonor.clear();
  state.shopPurchases.clear();
  state.roundBuildings.clear();
  state.roundBuildQueue.clear();
  state.marches.clear();
  state.battles.clear();
  if (state.finishedBattles) state.finishedBattles.clear();
  if (state.dismissedBattles) state.dismissedBattles.clear();
  state.vassalInfo.clear();
  state.vassals.clear();
  if (typeof api.pushFactionChannels === 'function') api.pushFactionChannels();
  if (state.vassalRebelCounts) state.vassalRebelCounts.clear();
  if (state.vassalAssistPending) state.vassalAssistPending.clear();
  if (state.vassalRecordKeep) state.vassalRecordKeep.clear();
  state.cityCabinet.clear();
  state.rebelPriceLevels.clear();
  api.clearVassalOffers();
  state.vassalRequests.clear();
  state.vassalRequestCooldowns.clear();
  if (state.cabinetApplyRequests) state.cabinetApplyRequests.clear();
  if (state.cabinetApplyCooldowns) state.cabinetApplyCooldowns.clear();
  if (state.cityGiftOffers) state.cityGiftOffers.clear();
  state.vassalOrders.clear();
  state.conscriptCooldowns.clear();
  if (typeof api.clearReliefOrders === 'function') api.clearReliefOrders();
  state.roundDeprived.clear();
  state.tradeOffers.clear();
  state.recruitCooldowns.clear();
  state.recruitJobs.clear();
  state.recruitAccrual.clear();
  if (state.fallenCityRecruits) state.fallenCityRecruits.clear();
  api.stopRecruitTicker();
  state.transportCooldowns.clear();
  state.transportTasks.clear();
  state.nextTransportTaskId = 1;
  state.tradeTasks.clear();
  state.nextTradeTaskId = 1;
  state.capitalMoves.clear();
  state.occupationShields.clear();
  for (const p of api.allPlayers()) {
    p.resources = null;
    p.dailyOutput = null;
  }
  api.broadcastTransportTasks();
}

function catchUpDays(now = Date.now()) {
  if (state.phase !== 'playing') return 0;
  const dayMs = Math.max(1000, (Number(api.cfg().daySeconds) || 10) * 1000);
  const last = Number(state.dayStartedAt) || now;
  const elapsed = Math.max(0, now - last);
  const days = Math.floor(elapsed / dayMs);
  if (days <= 0) return 0;
  const players = roundParticipantList();
  // 逐日补算：先产出、再兵粮消耗、再收税，避免多天合并后兵粮消耗算错
  const upkeepTotals = [];
  let marchesChanged = false;
  for (let i = 0; i < days; i += 1) {
    for (const p of players) {
      creditCityDailyProduction(p);
      const upkeep = settleTroopFood(p);
      if (upkeep && upkeep.marchesChanged) marchesChanged = true;
      if (upkeep && upkeep.deducted > 0) {
        const total = upkeepTotals.find((item) => item.p.uid === p.uid);
        const bucket = total || { p, deducted: 0, cities: new Map() };
        if (!total) upkeepTotals.push(bucket);
        bucket.deducted += upkeep.deducted;
        for (const city of upkeep.cities || []) {
          const name = city.name || '城池';
          const row = bucket.cities.get(name) || { infantry: 0, archer: 0, cavalry: 0 };
          for (const type of FOOD_TYPES) {
            row[type] += Math.max(0, Math.round(Number(city.losses && city.losses[type]) || 0));
          }
          bucket.cities.set(name, row);
        }
      }
    }
    creditNeutralCityProduction();
    api.collectDailyTribute(1);
  }
  if (upkeepTotals.length) {
    for (const item of upkeepTotals) {
      if (!item.p || !item.p.ws || !(item.cities instanceof Map)) continue;
      for (const [name, losses] of item.cities) sendFoodShortNotice(item.p, name, losses);
    }
    console.log(
      `[兵粮] 离线补算 ${days} 天裁兵：${upkeepTotals.map(({ p, deducted }) => `${p.name} -${deducted}`).join('，')}`,
    );
  }
  state.day += days;
  state.dayStartedAt = last + days * dayMs;
  publishMarchFoodLoss(marchesChanged);
  api.settleFamilyProgress();
  return days;
}

function resourcePlayerSnapshot(p, cityFilter) {
      const daily = p.dailyOutput || api.dailyProductionOf(p);
      const factionBadge = api.effectiveFactionBadgeOf(p.uid);
      const primaryCityId = api.playerCity(p)?.id || '';
      const built = api.buildingsOf(p);
      if (typeof api.ensureShogunateKeys === 'function') api.ensureShogunateKeys(built);
      const completed = built.map((entry) => {
        return {
          key: entry && entry.key ? entry.key : '',
          id: api.buildingIdOf(entry) || '',
          name: (api.buildingIdOf(entry) && (api.roomBuildings().find((b) => b.id === api.buildingIdOf(entry)) || {}).name) || '',
          cityId: entry && entry.cityId ? entry.cityId : primaryCityId,
        };
      });
      const pending = api.pendingBuildingsOf(p).map((entry) => ({
        key: entry.key,
        id: entry.id,
        name: entry.name,
        cityId: entry.cityId || primaryCityId,
        startedAt: entry.startedAt,
        finishAt: entry.finishAt,
        cancelLoss: entry.cancelLoss,
      }));
      return {
        id: p.id,
        name: p.name,
        color: p.color || '',
        avatar: p.avatar || '',
        avatarFrame: (() => {
          const code = equippedAvatarFrame(p.uid);
          return isAvatarFrame(code) ? code : '';
        })(),
        troopIcon: troopIconOf(p.uid),
        badge: factionBadge.glyph,
        badgeColor: factionBadge.color,
        badgeTextColor: factionBadge.textColor || '#061312',
        badgeKey: factionBadge.key,
        factionName: api.factionRootNameOf(p.uid),
        // 己方势力根 uid：客户端据此聚合“同势力所有城池”，用于运输目的地
        factionRootId: api.factionRootUid(p.uid),
        online: state.players.has(p.uid),
        outOfRound: state.roundLeft.has(p.uid),
        deprived: state.roundDeprived.has(p.uid),
        resources: { ...resourcesOf(p), premium: api.premiumOfUid(p.uid) },
        traits: api.playerTraitsOf(p.uid),
        // 当前拥有的城池：城池面板按数组渲染；数组顺序即城序（起始城在第 1 位）
        cities: api.playerCities(p).filter((c) => !cityFilter || cityFilter.has(String(c.id))).map((c) => ({
          id: c.id,
          name: c.name,
          color: c.color,
          level: c.level,
          x: c.x,
          y: c.y,
          isMain: c.id === api.designatedMainCityId(p),
          buildingCount: api.buildingsOfCity(p, c.id).length,
          incomeMultiplier: api.cityMultiplierFor(p, c),
          // 该城自己的钱粮兵库存（运输按此扣减/增加）
          resources: api.cityStockRow(c.id),
          // 城池卡片兵力：含已派出尚未损耗的部队，出兵本身不减少
          cardTroops: api.cityCardTroops(c.id),
          outsideTroops: api.outsideTroopsOf(c.id),
          // 该城招兵冷却结束的游戏内天数（0 = 不在冷却），客户端按它显示剩余天数
          recruitCooldownUntilDay: api.recruitCooldownUntilDayOf(c.id),
          // 这座城正在逐个招的兵：完成数 / 总数，以及当前这一个兵的起止时间
          recruit: api.recruitJobPublic(c.id),
          recruits: typeof api.recruitJobsPublic === 'function' ? api.recruitJobsPublic(c.id) : [],
          // 该城作为运输源城时的冷却结束时刻（毫秒时间戳，0 = 不在冷却）
          transportCooldownUntilMs: api.transportCooldownUntilMsOf(c.id),
          // 该城自己的产出（已按收益系数折算），供城池详情在切换城池时同步
          daily: api.cityDailyOutputOf(p, c),
          defense: api.publicCityDefense(c.id),
        })),
        // 当天产出（钱/粮/兵/计谋），面板「产出数量」按它显示
        daily: { money: daily.money, food: daily.food, troops: daily.troops, stratagem: daily.stratagem },
        // 每日总产出：各城（每日最低系统产出 + 建筑产出）之和 + 名下附庸税款，操作区右侧展示
        totalDaily: api.totalDailyOutputOf(p),
        // 本局商店已购数量（商品 id -> 已购数）：客户端按它算「购买上限」剩余
        shopPurchased: { ...(state.shopPurchases.get(p.uid) || {}) },
        // 建筑数量 = 已完成 + 在建；同时带两份明细，供「我的 / 建造」面板显示
        buildingCount: api.buildingCountOf(p),
        buildings: { completed, pending },
        capitalMove: api.capitalMovePublic(p.uid),
        buildBoostUntil: typeof api.lordBuildBoostUntil === 'function' ? api.lordBuildBoostUntil(p.uid) : 0,
        recruitBoostUntil: typeof api.lordRecruitBoostUntil === 'function' ? api.lordRecruitBoostUntil(p.uid) : 0,
      };
}

function ensureRoundResources(uid) {
  let res = state.roundResources.get(uid);
  const desc = res ? Object.getOwnPropertyDescriptor(res, 'money') : null;
  if (!res || !desc || typeof desc.get !== 'function') {
    res = api.createPlayerResourceView(uid);
    state.roundResources.set(uid, res);
  }
  return res;
}

function costObjectOf(value, legacyMoney) {
  const src = value && typeof value === 'object' ? value : {};
  const out = {};
  for (const kind of COST_KINDS) {
    const raw = src[kind.key];
    const legacy = kind.key === 'money' ? legacyMoney : undefined;
    out[kind.key] = Math.max(0, Math.round(Number(raw !== undefined ? raw : legacy) || 0));
  }
  return out;
}

function costTextOf(cost) {
  const parts = COST_KINDS.filter((kind) => (Number(cost[kind.key]) || 0) > 0).map(
    (kind) => `${kind.name} ${Math.round(Number(cost[kind.key]) || 0)}`,
  );
  return parts.length ? parts.join('、') : '免费';
}

function payPhrase(cost) {
  const text = costTextOf(cost);
  return text === '免费' ? '未消耗资源' : `支付 ${text}`;
}

function canAffordCost(uid, cost) {
  const res = ensureRoundResources(uid);
  for (const kind of COST_KINDS) {
    const need = Math.round(Number(cost[kind.key]) || 0);
    if (need <= 0) continue;
    const have = kind.key === 'premium' ? api.premiumOfUid(uid) : Math.max(0, Number(res[kind.key]) || 0);
    if (have < need) return false;
  }
  return true;
}

function payCost(uid, cost) {
  const res = ensureRoundResources(uid);
  let premiumSpent = 0;
  for (const kind of COST_KINDS) {
    const need = Math.round(Number(cost[kind.key]) || 0);
    if (need <= 0) continue;
    if (kind.key === 'premium') {
      const hit = api.findUserByUid(uid);
      if (!hit) continue;
      hit.user.premium = Math.max(0, api.premiumOfUser(hit.user) - need);
      premiumSpent += need;
    } else {
      res[kind.key] = Math.max(0, (Number(res[kind.key]) || 0) - need);
    }
  }
  if (premiumSpent > 0) api.saveAccounts();
  if (premiumSpent > 0) api.sendPremiumNow(uid);
  return true;
}

function lordAttributeDelta(stat, percent) {
  const n = Math.round(Number(stat));
  if (!Number.isFinite(n)) return 0;
  const pct = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
  return (n - 10) * pct / 100;
}

function mainCityLordBonus(p, cityId) {
  if (!p) return null;
  const mainId = typeof api.designatedMainCityId === 'function' ? api.designatedMainCityId(p) : '';
  if (!mainId || String(cityId) !== String(mainId)) return null;
  const lordId = roundLordId(p);
  const lord = lordId && typeof api.lordPublicOf === 'function' ? api.lordPublicOf(lordId) : null;
  if (!lord) return null;
  return {
    commerce: Number(lord.commerce) || 0,
    politics: Number(lord.politics) || 0,
    military: Number(lord.military) || 0,
  };
}

/* BEGIN API */
Object.assign(api, {
  stockChangeEpochs,
  watchCityStock,
  lordAttributeDelta,
  mainCityLordBonus,
  cityStockOf,
  cityStockRow,
  troopsOfCity,
  troopCountsOfCity,
  addCityTroopKind,
  splitBaseOr,
  cityCardTroops,
  outsideTroopsOf,
  conscriptReservedTroops,
  freeTroopsOfCity,
  setCityTroops,
  recruitCooldownUntilDayOf,
  transportCooldownUntilMsOf,
  restoreDayCooldowns,
  restoreTransportCooldowns,
  addCityStock,
  playerCityStockTotal,
  playerCityStockOrder,
  applyCityStockDelta,
  setPlayerCityStockTotal,
  createPlayerResourceView,
  syncPlayerResources,
  playerCities,
  playerInfoRow,
  roundProfileOf,
  participantObject,
  roundParticipantList,
  activeRoundParticipants,
  cityDecayPercent,
  cityDecayFrom,
  cityIncomeMultiplierForCount,
  cityMultiplierFor,
  cityDailyOutputOf,
  dailyProductionOf,
  creditCityDailyProduction,
  creditNeutralCityProduction,
  totalDailyOutputOf,
  resetRoundResources,
  resourcesOf,
  resourcesPayload,
  visibleResourceFacts,
  noteDirtyCityId,
  noteDirtyShell,
  queueResourceFlush,
  broadcastResources,
  resourceMetaKey,
  resourcePrivateKey,
  sameResourceIds,
  resourcePublicView,
  compactPublicPlayer,
  resourceSelfPayload,
  resourceViewChanged,
  emitResourcePatch,
  flushAllResources,
  flushScopedResources,
  flushResourceBroadcast,
  troopUpkeepReductionOf,
  marchHomeCityId,
  applyTroopGroupShares,
  troopsEatingAt,
  playerTroopFoodRate,
  cityTroopFoodOf,
  settleTroopFood,
  sendTroopUpkeepNotice,
  advanceDay,
  startGameClock,
  alignGameClock,
  stopGameClock,
  catchUpDays,
  resourcePlayerSnapshot,
  ensureRoundResources,
  costObjectOf,
  costTextOf,
  payPhrase,
  canAffordCost,
  payCost,
  handleHttp,
});
/* END API */

export const wsHandlers = {};
export const httpClaims = [];
export function handleHttp(_req, _res, _url) {
  return false;
}
