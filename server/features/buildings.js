import {
  api, state, send, broadcast, inRoom, forEachRoom, currentRoom, currentRoomId,
  rooms, roomDrafts, ruleSets, sessions, sendJson, readJsonBody, roomContext, gate, publishBinding,
} from '../runtime.js';
import { replayNote } from '../replayFormat.js';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { createdLevelNumbers, ensureLevelMarkers, normalizeDecorGrid } from '../../client/js/decor.js';
import { blocksBuild, cellAttrAt } from '../../client/js/cellAttrs.js';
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
} from '../db/index.js';
import { factionRootFrom, hegemonyWinnerFromOwners } from '../hegemony.js';
import { UNIT_TYPES, countsOf } from '../unitTypes.js';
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
import { buildingProduction, cityOutputAfterDecay, scaleCountByFactor, withCityDailyFloor } from '../production.js';

const BUILDING_IDS = new Set(DEFAULT_BUILDINGS.map((b) => b.id));

const BUILDING_ID_ALIAS = { spy: 'shogunate' };

function normalizeBuilding(input, base) {
  return normalizeBuildingParams(input, base, api.sanitizeText);
}

function normalizeRuleBuildings(input) {
  const list = Array.isArray(input) ? input : [];
  return DEFAULT_BUILDINGS.map((d) => {
    const base = buildingTemplate.find((b) => b && b.id === d.id) || d;
    const incoming = list.find((b) => b && b.id === d.id);
    return normalizeBuilding(incoming || {}, base);
  });
}

function loadBuildings() {
  const stored = dbLoadBuildings() || [];
  return DEFAULT_BUILDINGS.map((d) => {
    const hit = stored.find((s) => s && (s.id === d.id || BUILDING_ID_ALIAS[s.id] === d.id));
    return normalizeBuilding(hit || {}, d);
  });
}

function saveBuildings() {
  dbSaveBuildings(buildingTemplate);
}

function produceName(key) {
  return (PRODUCE_KINDS.find((k) => k.key === key) || PRODUCE_KINDS[0]).name;
}

function publicBuildings() {
  return roomBuildings()
    .filter((b) => b.enabled)
    .map((b) => ({
      id: b.id,
      name: b.name,
      cost: { money: b.costMoney, food: b.costFood, troops: b.costTroops, honor: b.costHonor },
      buildSeconds: b.buildSeconds,
      produce: b.produce,
      produceName: produceName(b.produce),
      output: b.output,
      maxCount: b.maxCount,
      // 兵营：每座已建成兵营降低的每日每兵粮耗百分比（多座叠加）
      upkeepReduce: Math.max(0, Math.min(100, Number(b.upkeepReduce) || 0)),
      marchSpeedBonus: Math.max(0, Math.min(100, Number(b.marchSpeedBonus) || 0)),
      recruitTimeBonus: Math.max(0, Math.min(100, Number(b.recruitTimeBonus) || 0)),
      // 取消建造时的折损百分比：0 = 全额返还，100 = 不返还
      cancelLoss: b.cancelLoss,
      // 幕府技能：只下发后台勾选的技能 key，客户端「计谋」面板据此渲染
      skills: Array.isArray(b.skills) ? b.skills.slice() : [],
      note: b.note,
    }));
}

function roomBuildings(room = currentRoom()) {
  const runtime = api.runtimeOf(room);
  return runtime && Array.isArray(runtime.buildings) ? runtime.buildings : buildingTemplate;
}

function buildingsOf(p) {
  const list = state.roundBuildings.get(p.uid);
  if (Array.isArray(list)) return list;
  if (Array.isArray(p.buildings)) return p.buildings;
  return [];
}

function buildingsOfCity(p, cityId) {
  const primaryId = api.playerCity(p)?.id || '';
  return buildingsOf(p).filter((entry) => {
    const ownerCity = entry && entry.cityId ? entry.cityId : primaryId;
    return ownerCity === cityId;
  });
}

function pendingBuildingsOf(p) {
  const list = state.roundBuildQueue.get(p.uid);
  return Array.isArray(list) ? list : [];
}

function buildingCountOf(p) {
  return buildingsOf(p).length + pendingBuildingsOf(p).length;
}

function pendingBuildingsOfCity(p, cityId) {
  const wanted = String(cityId || '');
  return pendingBuildingsOf(p).filter((entry) => entry && String(entry.cityId || '') === wanted);
}

function buildingCountOfCity(p, cityId) {
  return buildingsOfCity(p, cityId).length + pendingBuildingsOfCity(p, cityId).length;
}

function ensureShogunateKeys(list) {
  if (!Array.isArray(list)) return;
  const taken = new Set();
  for (const entry of list) {
    if (entry && entry.key) taken.add(String(entry.key));
  }
  const seenKeys = new Set();
  const seenObjects = new Set();
  let seq = 0;
  for (let i = 0; i < list.length; i += 1) {
    let entry = list[i];
    if (!entry || typeof entry !== 'object' || buildingIdOf(entry) !== 'shogunate') continue;
    const duplicateObject = seenObjects.has(entry);
    if (duplicateObject) {
      entry = { ...entry, key: '' };
      list[i] = entry;
    }
    const key = entry.key ? String(entry.key) : '';
    if (key && !seenKeys.has(key)) {
      seenKeys.add(key);
      seenObjects.add(entry);
      continue;
    }
    let fresh = '';
    do {
      seq += 1;
      fresh = `sg${seq}`;
    } while (taken.has(fresh) || seenKeys.has(fresh));
    entry.key = fresh;
    taken.add(fresh);
    seenKeys.add(fresh);
    seenObjects.add(entry);
  }
}

function buildingIdOf(entry) {
  return typeof entry === 'string' ? entry : entry && entry.id;
}

function buildingTypeCountOf(p, id) {
  const completed = buildingsOf(p).filter((entry) => buildingIdOf(entry) === id).length;
  const pending = pendingBuildingsOf(p).filter((entry) => entry.id === id).length;
  return completed + pending;
}

function buildingTypeCountOfCity(p, id, cityId) {
  const wanted = String(cityId || '');
  const completed = buildingsOfCity(p, cityId).filter((entry) => buildingIdOf(entry) === id).length;
  const pending = pendingBuildingsOfCity(p, cityId)
    .filter((entry) => entry && String(entry.cityId || '') === wanted && entry.id === id)
    .length;
  return completed + pending;
}

function clearBuildTimers() {
  for (const timer of state.buildTimers) clearTimeout(timer);
  state.buildTimers.clear();
  state.buildTimerByKey.clear();
}

function completeBuild(uid, key) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(uid)) return;
  const queue = state.roundBuildQueue.get(uid);
  if (!Array.isArray(queue)) return;
  const index = queue.findIndex((entry) => entry.key === key);
  if (index < 0) return;
  state.buildTimerByKey.delete(key);
  const [pending] = queue.splice(index, 1);

  const completed = state.roundBuildings.get(uid);
  if (Array.isArray(completed)) {
    completed.push({
      key: pending.key,
      id: pending.id,
      name: pending.name,
      cityId: pending.cityId || '',
      completedAt: Date.now(),
      // 保存建造时的成本与折损，拆除时和「建造中途取消」使用同一口径
      cost: pending.cost ? { ...pending.cost } : null,
      cancelLoss: pending.cancelLoss,
    });
  }

  const p = state.players.get(uid);
  if (p) {
    // 建造完成后重新计算日产出（已完成建筑才计入产出）
    p.dailyOutput = api.dailyProductionOf(p);
    const daily = p.dailyOutput || {};
    send(p.ws, {
      t: 'build-complete',
      building: { id: pending.id, name: pending.name },
      text: `${pending.name}建造完成，日产出已重新计算`,
      daily: { money: daily.money, food: daily.food, troops: daily.troops, stratagem: daily.stratagem },
    });
  }
  api.broadcastResources();
  if (p) pushSchemeState(p);
  api.saveRoundSnapshotNow();
  console.log(`[建造] ${p ? p.name : uid} 的 ${pending.name} 建造完成`);
}

function scheduleBuildCompletion(uid, pending) {
  const delay = Math.max(0, pending.finishAt - Date.now());
  const timer = setTimeout(() => {
    state.buildTimers.delete(timer);
    state.buildTimerByKey.delete(pending.key);
    completeBuild(uid, pending.key);
  }, delay);
  state.buildTimers.add(timer);
  state.buildTimerByKey.set(pending.key, timer);
}

function writeTroopCounts(stock) {
  const counts = countsOf(stock);
  stock.infantry = counts.infantry;
  stock.archer = counts.archer;
  stock.cavalry = counts.cavalry;
  stock.troops = counts.troops;
}

/** 只扣这座城库存账本里的兵。按账本上的兵数从多到少扣，人数相同则按步兵、弓兵、骑兵。不扣其它城，也不扣已派出的部队。 */
function takeCityTroops(stock, amount) {
  let need = Math.max(0, Math.round(Number(amount) || 0));
  if (!stock || need <= 0) return 0;
  const counts = countsOf(stock);
  const types = [...UNIT_TYPES].sort(
    (a, b) => counts[b] - counts[a] || UNIT_TYPES.indexOf(a) - UNIT_TYPES.indexOf(b),
  );
  let taken = 0;
  for (const type of types) {
    if (need <= 0) break;
    const have = counts[type];
    const take = Math.min(have, need);
    if (take <= 0) continue;
    counts[type] = have - take;
    stock[type] = counts[type];
    need -= take;
    taken += take;
  }
  writeTroopCounts(stock);
  return taken;
}

function giveCityTroops(stock, amount) {
  const gain = Math.max(0, Math.round(Number(amount) || 0));
  if (!stock || gain <= 0) return 0;
  const counts = countsOf(stock);
  let type = UNIT_TYPES[0];
  for (const key of UNIT_TYPES) {
    if (counts[key] > counts[type]) type = key;
  }
  stock[type] = counts[type] + gain;
  writeTroopCounts(stock);
  return gain;
}

function pushSchemeState(p) {
  if (p && typeof api.sendSchemeState === 'function') api.sendSchemeState(p);
}

function refundSummary(refund) {
  const parts = RESOURCE_KINDS.filter((kind) => Number(refund[kind.key]) > 0).map(
    (kind) => `${kind.name} ${refund[kind.key]}`,
  );
  return parts.length ? parts.join(' · ') : '无';
}

function refundBuildCost(p, cityId, cost, loss) {
  const owned = api.playerCities(p);
  const city = owned.find((item) => item.id === String(cityId || '')) || owned[0] || null;
  const stock = city ? api.cityStockOf(city.id) : null;
  const honor = api.resourcesOf(p);
  const refund = {};
  for (const kind of RESOURCE_KINDS) {
    const back = Math.floor((Math.max(0, Number(cost[kind.key]) || 0) * (100 - loss)) / 100);
    refund[kind.key] = back;
    if (kind.key === 'honor') {
      honor.honor = Math.max(0, Math.floor(Number(honor.honor) || 0)) + back;
    } else if (stock && kind.key === 'troops') {
      giveCityTroops(stock, back);
    } else if (stock) {
      stock[kind.key] = Math.max(0, Math.floor(Number(stock[kind.key]) || 0)) + back;
    }
  }
  return refund;
}

function cancelBuild(p, key) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: '不在本局对局中，不能取消建造' });
  }
  const queue = state.roundBuildQueue.get(p.uid);
  if (!Array.isArray(queue)) return send(p.ws, { t: 'toast', text: '施工列表里没有这座建筑' });
  const index = queue.findIndex((entry) => entry.key === key);
  if (index < 0) return send(p.ws, { t: 'toast', text: '这座建筑已经完工或不存在' });
  const [pending] = queue.splice(index, 1);

  const timer = state.buildTimerByKey.get(key);
  if (timer) {
    clearTimeout(timer);
    state.buildTimers.delete(timer);
    state.buildTimerByKey.delete(key);
  }

  const def = roomBuildings().find((b) => b && b.id === pending.id);
  const loss = Math.min(100, Math.max(0, Number(pending.cancelLoss ?? (def && def.cancelLoss)) || 0));
  const cost = pending.cost || {
    money: Math.max(0, Number(def && def.costMoney) || 0),
    food: Math.max(0, Number(def && def.costFood) || 0),
    troops: Math.max(0, Number(def && def.costTroops) || 0),
    honor: Math.max(0, Number(def && def.costHonor) || 0),
  };
  const refund = refundBuildCost(p, pending.cityId || api.playerCity(p)?.id || '', cost, loss);

  p.dailyOutput = api.dailyProductionOf(p);
  api.broadcastResources();
  pushSchemeState(p);
  send(p.ws, {
    t: 'build-cancelled',
    key,
    building: { id: pending.id, name: pending.name },
    refund,
    loss,
    text: `已取消${pending.name}建造，返还 ${refundSummary(refund)}${
      loss > 0 ? `（折损 ${loss}%）` : ''
    }`,
  });
  console.log(
    `[建造] ${p.name} 取消 ${pending.name}，折损 ${loss}% ，返还 ${refundSummary(refund)}`,
  );
}

function demolishBuilding(p, buildingId, cityId = '') {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: '不在本局对局中，不能拆除建筑' });
  }
  const list = buildingsOf(p);
  if (!Array.isArray(list) || list.length === 0) {
    return send(p.ws, { t: 'toast', text: '你还没有已建成的建筑' });
  }
  // 同名建筑可能分布在多座城：优先按客户端选中的城池定位，避免拆错城
  const targetCityId = String(cityId || '');
  const primaryCityId = api.playerCity(p)?.id || '';
  const index = list.findIndex(
    (entry) =>
      buildingIdOf(entry) === buildingId &&
      (!targetCityId || (entry.cityId || primaryCityId) === targetCityId),
  );
  if (index < 0) return send(p.ws, { t: 'toast', text: '找不到这座建筑' });
  const [removed] = list.splice(index, 1);
  const def = roomBuildings().find((b) => b && b.id === buildingIdOf(removed));
  const loss = Math.min(
    100,
    Math.max(0, Number(removed.cancelLoss ?? (def && def.cancelLoss)) || 0),
  );
  const cost = removed.cost || {
    money: Math.max(0, Number(def && def.costMoney) || 0),
    food: Math.max(0, Number(def && def.costFood) || 0),
    troops: Math.max(0, Number(def && def.costTroops) || 0),
    honor: Math.max(0, Number(def && def.costHonor) || 0),
  };
  const refund = refundBuildCost(p, removed.cityId || primaryCityId, cost, loss);
  if (typeof api.noteBarracksLost === 'function') {
    api.noteBarracksLost(p.uid, removed.cityId || primaryCityId, buildingIdOf(removed));
  }

  p.dailyOutput = api.dailyProductionOf(p);
  api.broadcastResources();
  pushSchemeState(p);
  const removedName = removed.name || (def && def.name) || '建筑';
  replayNote(api.recordReplayAction, p, 'demolish', { name: removedName });
  send(p.ws, {
    t: 'building-demolished',
    building: { id: buildingIdOf(removed), name: removed.name || (def && def.name) || '建筑' },
    refund,
    loss,
    text: `已拆除${removed.name || (def && def.name) || '建筑'}，返还 ${refundSummary(refund)}${
      loss > 0 ? `（折损 ${loss}%）` : ''
    }`,
  });
  send(p.ws, {
    t: 'toast',
    text: `已拆除${removed.name || (def && def.name) || '建筑'}，返还 ${refundSummary(refund)}${
      loss > 0 ? `（折损 ${loss}%）` : ''
    }`,
  });
  console.log(
    `[建造] ${p.name} 拆除 ${removed.name || buildingId}，折损 ${loss}% ，返还 ${refundSummary(refund)}`,
  );
}

function startBuild(p, msg) {
  const fail = (text) => {
    send(p.ws, { t: 'toast', text });
    send(p.ws, { t: 'build-result', ok: false, text });
  };
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return fail('不在本局对局中，不能建造');
  }
  const targetCityId = String((msg && msg.cityId) || '');
  const city = targetCityId
    ? api.playerCities(p).find((item) => item.id === targetCityId)
    : api.playerCity(p);
  if (!city) return fail('你还没有这座城池，不能建造');
  const tutorialBuildingId = String(
    (msg && (msg.id || msg.buildingId))
    || (Array.isArray(msg && msg.orders) && msg.orders[0] && (msg.orders[0].id || msg.orders[0].buildingId))
    || '',
  );
  if (typeof api.tutorialGate === 'function') {
    const blocked = api.tutorialGate(p.uid, { kind: 'build', cityId: city.id, buildingId: tutorialBuildingId });
    if (blocked) return fail(blocked);
  }
  const map = api.roomMap();
  if (map && Number.isInteger(city.x) && Number.isInteger(city.y) && blocksBuild(cellAttrAt(map.cellAttrs, city.x, city.y))) {
    return fail('这座城的核心点格子不能放置建筑');
  }

  const rawOrders = Array.isArray(msg && msg.orders)
    ? msg.orders
    : [{ id: msg && (msg.id || msg.buildingId), qty: msg && msg.qty !== undefined ? msg.qty : 1 }];
  const orders = [];
  for (const row of rawOrders) {
    const qty = Math.round(Number(row && row.qty));
    if (!Number.isFinite(qty) || qty < 1) continue;
    if (qty > 99) return fail('同时建造数量不能超过 99');
    const id = String((row && (row.id || row.buildingId)) || '');
    const def = roomBuildings().find((b) => b && b.enabled && b.id === id);
    if (!def) return fail('没有这个建筑');
    orders.push({ def, qty });
  }
  if (!orders.length) return fail('请填写建造数量');

  const limit = api.cfg().buildingLimit;
  const maxBuilds = api.cfg().maxConcurrentBuilds;
  let cityCount = buildingCountOfCity(p, city.id);
  let pendingCount = pendingBuildingsOf(p).length;
  const typeCounts = new Map();
  const stock = api.cityStockOf(city.id);
  const honor = api.resourcesOf(p);
  const foodDebt = Math.min(0, Math.floor(Number(stock.food) || 0));
  const remain = {
    money: Math.max(0, Math.floor(Number(stock.money) || 0)),
    food: Math.max(0, Math.floor(Number(stock.food) || 0)),
    troops: Math.max(0, Math.floor(Number(stock.troops) || 0)),
    honor: Math.max(0, Math.floor(Number(honor.honor) || 0)),
  };
  const planned = [];
  for (const order of orders) {
    const cost = {
      money: Math.max(0, Number(order.def.costMoney) || 0),
      food: Math.max(0, Number(order.def.costFood) || 0),
      troops: Math.max(0, Number(order.def.costTroops) || 0),
      honor: Math.max(0, Number(order.def.costHonor) || 0),
    };
    const owned = buildingTypeCountOfCity(p, order.def.id, city.id);
    for (let i = 0; i < order.qty; i += 1) {
      if (limit > 0 && cityCount >= limit) {
        return fail(`「${city.name || '本城'}」建筑数量已达上限（${limit} 座）`);
      }
      if (maxBuilds > 0 && pendingCount >= maxBuilds) {
        return fail(`施工量已满（最多同时施工 ${maxBuilds} 座）`);
      }
      const have = owned + (typeCounts.get(order.def.id) || 0);
      if (order.def.maxCount > 0 && have >= order.def.maxCount) {
        return fail(`「${city.name || '本城'}」的${order.def.name}已达单种建造上限（${order.def.maxCount} 座）`);
      }
      for (const kind of RESOURCE_KINDS) {
        if (remain[kind.key] < cost[kind.key]) {
          return fail(`「${city.name || '本城'}」${kind.name}不足：同时建造 ${order.qty} 座${order.def.name}需要 ${cost[kind.key] * order.qty} ${kind.name}`);
        }
      }
      for (const kind of RESOURCE_KINDS) remain[kind.key] -= cost[kind.key];
      typeCounts.set(order.def.id, (typeCounts.get(order.def.id) || 0) + 1);
      cityCount += 1;
      pendingCount += 1;
      planned.push({ def: order.def, cost });
    }
  }

  stock.money = remain.money;
  stock.food = remain.food + foodDebt;
  honor.honor = remain.honor;
  let troops = 0;
  for (const item of planned) {
    troops += Math.max(0, Math.round(Number(item.cost.troops) || 0));
  }
  // 兵只从正在建造的这座城的库存账本扣，按该账本里人数最多的兵种先扣。
  if (troops > 0) takeCityTroops(stock, troops);

  const now = Date.now();
  let queue = state.roundBuildQueue.get(p.uid);
  if (!Array.isArray(queue)) {
    queue = [];
    state.roundBuildQueue.set(p.uid, queue);
  }
  const started = [];
  for (const item of planned) {
    const pending = {
      key: `b${state.nextBuildKey++}`,
      id: item.def.id,
      name: item.def.name,
      cityId: city.id,
      startedAt: now,
      finishAt: now + Math.max(0, Number(item.def.buildSeconds) || 0) * 1000 * (
        typeof api.lordBuildTimeScale === 'function' ? api.lordBuildTimeScale(p.uid) : 1
      ),
      cost: { ...item.cost },
      cancelLoss: Math.min(100, Math.max(0, Number(item.def.cancelLoss) || 0)),
    };
    queue.push(pending);
    scheduleBuildCompletion(p.uid, pending);
    started.push(pending);
  }
  p.dailyOutput = api.dailyProductionOf(p);
  api.broadcastResources();
  pushSchemeState(p);
  const summary = orders.map((order) => `${order.def.name} ×${order.qty}`).join('、');
  const text = `「${city.name || '本城'}」开始同时建造 ${summary}`;
  replayNote(api.recordReplayAction, p, 'build', { name: summary });
  send(p.ws, {
    t: 'build-started',
    cityId: city.id,
    count: started.length,
    text,
  });
  if (started[0] && typeof api.tutorialNote === 'function') {
    api.tutorialNote(p.uid, { kind: 'build', cityId: city.id, buildingId: started[0].id });
  }
  console.log(`[建造] ${p.name} ${text}`);
}

let buildingTemplate = loadBuildings();

publishBinding('buildingTemplate', () => buildingTemplate, (value) => { buildingTemplate = value; });
publishBinding('BUILDING_IDS', () => BUILDING_IDS, () => { throw new Error('BUILDING_IDS is not reassigned'); });

/* BEGIN API */
Object.assign(api, {
  normalizeBuilding,
  normalizeRuleBuildings,
  loadBuildings,
  saveBuildings,
  produceName,
  publicBuildings,
  roomBuildings,
  buildingsOf,
  buildingsOfCity,
  pendingBuildingsOf,
  buildingCountOf,
  pendingBuildingsOfCity,
  buildingCountOfCity,
  buildingIdOf,
  ensureShogunateKeys,
  buildingTypeCountOf,
  buildingTypeCountOfCity,
  clearBuildTimers,
  completeBuild,
  scheduleBuildCompletion,
  refundSummary,
  refundBuildCost,
  cancelBuild,
  demolishBuilding,
  startBuild,
  onBuild,
  onCancelBuild,
  onDemolishBuilding,
  handleHttp,
});
/* END API */

function onBuild(p, msg) {
  return startBuild(p, msg || {});
}

function onCancelBuild(p, msg) {
  return cancelBuild(p, String(msg.key || msg.buildKey || ''));
}

function onDemolishBuilding(p, msg) {
  return demolishBuilding(p, String(msg.id || msg.buildingId || ''), String(msg.cityId || ''));
}

export const wsHandlers = {
  build: onBuild,
  'cancel-build': onCancelBuild,
  'demolish-building': onDemolishBuilding,
};
export const httpClaims = [];
export function handleHttp(_req, _res, _url) {
  return false;
}
