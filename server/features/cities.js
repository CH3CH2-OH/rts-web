import {
  api, state, send, broadcast, inRoom, forEachRoom, currentRoom, currentRoomId,
  rooms, roomDrafts, ruleSets, sessions, sendJson, readJsonBody, roomContext, gate, publishBinding,
} from '../runtime.js';
import { replayNote } from '../replayFormat.js';
import { BARRACKS_OF_TYPE, typeOfBarracks, unitTypeOf } from '../unitTypes.js';
import { rollNeutralCitySetup } from '../neutralCityRoll.js';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { createdLevelNumbers, ensureLevelMarkers, normalizeDecorGrid } from '../../client/js/decor.js';
import { normalizeCellAttrGrid } from '../../client/js/cellAttrs.js';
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
import { hegemonyCitiesLeft, occupationBroadcastText } from '../hegemony.js';
import { attackFrontTouches, citiesTouch, fieldActionAllowed, hexNeighbors } from '../attackTarget.js';
import { isOpeningCity, pickSeparatedCities } from '../cityAssignment.js';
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

function mapCities() {
  const map = api.roomMap();
  return map && Array.isArray(map.cities) ? map.cities.filter((c) => c && c.id) : [];
}

function assignableCities() {
  return mapCities().filter(isOpeningCity);
}

function cityLevelOf(city) {
  if (!city || !city.id) return 1;
  const runtime = state.runtimeCityLevels.get(city.id);
  if (runtime) return clampInt(runtime, 1, 10, 1);
  return clampInt(city.level, 1, 10, 1);
}

function publicCityRow(city) {
  if (!city) return city;
  return { ...city, level: cityLevelOf(city) };
}

function pushMapToRooms(map) {
  let changed = false;
  for (const target of rooms.values()) {
    const fixed = target.fixedMap;
    if (!fixed || fixed.id !== map.id) continue;
    if (fixed.width !== map.width || fixed.height !== map.height) continue;
    fixed.levelMarkers = ensureLevelMarkers(map.levelMarkers, map.cities);
    fixed.levels = createdLevelNumbers(fixed.levelMarkers).map((level) => ({ level }));
    fixed.wildTerrain = api.normalizeWildTerrain(map.wildTerrain);
    fixed.background = typeof map.background === 'string' ? map.background : '';
    fixed.backgroundMode = map.backgroundMode === 'wild' || map.backgroundMode === 'full' ? map.backgroundMode : '';
    if (fixed.width === map.width && fixed.height === map.height) {
      fixed.terrain = map.terrain.map((row) => row);
      fixed.decor = map.decor.map((row) => row);
      fixed.cellAttrs = normalizeCellAttrGrid(map.cellAttrs, map.width, map.height);
    }
    changed = true;
    inRoom(target, () => broadcast({ t: 'map', map: publicMapPayload(fixed) }));
  }
  if (changed) api.saveRoomsConfig();
}

function publicMapPayload(map) {
  if (!map) return null;
  return {
    id: map.id,
    name: map.name,
    width: map.width,
    height: map.height,
    grid: map.grid,
    terrain: api.normalizeTerrainGrid(map.terrain, map.width, map.height),
    wildTerrain: api.normalizeWildTerrain(map.wildTerrain),
    background: typeof map.background === 'string' ? map.background : '',
    backgroundMode: map.backgroundMode === 'wild' || map.backgroundMode === 'full' ? map.backgroundMode : '',
    updatedAt: Number(map.updatedAt) || 0,
    decor: normalizeDecorGrid(map.decor, map.width, map.height),
    cellAttrs: normalizeCellAttrGrid(map.cellAttrs, map.width, map.height),
    levelMarkers: ensureLevelMarkers(map.levelMarkers, map.cities),
    cities: map.cities.map(publicCityRow),
    levels: map.levels || [],
    neutralCities: neutralCitiesPayload(),
  };
}

function cityLevelProfile(level) {
  const room = currentRoom();
  const map = api.roomMap();
  const fixedMapLevels = api.cityLevelRowsFromCities(mapCities());
  const allowed = fixedMapLevels.length ? fixedMapLevels : api.normalizeCityLevels(map && map.levels);
  const ruleRows = room && Array.isArray(room.cityLevels) && room.cityLevels.length
    ? room.cityLevels
    : (map && map.levels);
  const rows = api.normalizeCityLevelDefaults(ruleRows, allowed, api.cfg().startTroops);
  return rows.find((item) => item.level === level) || { level, troops: 0, buildings: [] };
}

function neutralCityProfile() {
  const neutral = api.cfg().neutralCity || {};
  return {
    level: 1,
    troops: Math.max(0, Math.floor(Number(neutral.troops) || 0)),
    buildings: Array.isArray(neutral.buildings) ? neutral.buildings : [],
  };
}

function expandLevelBuildings(profile) {
  const defs = api.roomBuildings();
  const out = [];
  for (const entry of Array.isArray(profile && profile.buildings) ? profile.buildings : []) {
    const def = defs.find((b) => b && b.id === entry.id) || DEFAULT_BUILDINGS.find((b) => b.id === entry.id);
    if (!def) continue;
    for (let i = 0; i < entry.count; i += 1) {
      out.push({ id: def.id, name: def.name, fromCityLevel: true });
    }
  }
  return out;
}

function unitCountsOf(units) {
  const src = units && typeof units === 'object' ? units : null;
  if (!src) return null;
  const counts = {
    infantry: Math.max(0, Math.floor(Number(src.infantry) || 0)),
    archer: Math.max(0, Math.floor(Number(src.archer) || 0)),
    cavalry: Math.max(0, Math.floor(Number(src.cavalry) || 0)),
  };
  counts.troops = counts.infantry + counts.archer + counts.cavalry;
  return counts;
}

function initializeCityLevels() {
  state.neutralCities.clear();
  const map = api.roomMap();
  for (const city of mapCities()) {
    if (state.cityOwners.has(city.id)) continue;
    const level = cityLevelOf(city);
    // 每座无主 1 级城单独抽。只有一套方案时不随机，所有城都用这一套。
    const rolled = level === 1 ? rollNeutralCitySetup(api.cfg().neutralCity || {}) : null;
    const profile = rolled || cityLevelProfile(level);
    const profileUnits = !rolled && profile.units && typeof profile.units === 'object'
      ? {
        infantry: Math.max(0, Math.floor(Number(profile.units.infantry) || 0)),
        archer: Math.max(0, Math.floor(Number(profile.units.archer) || 0)),
        cavalry: Math.max(0, Math.floor(Number(profile.units.cavalry) || 0)),
      }
      : null;
    const profileTroops = profileUnits
      ? profileUnits.infantry + profileUnits.archer + profileUnits.cavalry
      : Math.max(0, Number(profile.troops) || 0);
    state.neutralCities.set(city.id, {
      cityId: city.id,
      name: city.name,
      level,
      troops: rolled ? Math.max(0, Number(profile.troops) || 0) : profileTroops,
      units: rolled ? { ...rolled.units } : profileUnits,
      money: 0,
      food: 0,
      buildings: expandLevelBuildings(profile),
    });
  }
  if (state.neutralCities.size) {
    const rows = [...state.neutralCities.values()].map(
      (item) => `${item.name}(${item.level}级 兵${item.troops} 建筑${item.buildings.length})`,
    );
    console.log(`[城池等级] 中立城初始化：${rows.join('，')}`);
  }
  return state.neutralCities;
}

function neutralCitiesPayload() {
  return [...state.neutralCities.values()].map((item) => {
    const units = unitCountsOf(item.units) || {
      infantry: Math.max(0, Math.floor(Number(item.troops) || 0)),
      archer: 0,
      cavalry: 0,
      troops: Math.max(0, Math.floor(Number(item.troops) || 0)),
    };
    return {
    cityId: item.cityId,
    name: item.name,
    level: item.level,
    troops: units.troops,
    infantry: units.infantry,
    archer: units.archer,
    cavalry: units.cavalry,
    money: Math.max(0, Number(item.money) || 0),
    food: Math.max(0, Number(item.food) || 0),
    buildings: (Array.isArray(item.buildings) ? item.buildings : []).map((b, index) => ({
      index,
      id: b.id,
      name: b.name,
    })),
    defense: publicCityDefense(item.cityId),
  };
  });
}

function neutralCityTroops(cityId) {
  const neutral = state.neutralCities.get(String(cityId || ''));
  return neutral ? Math.max(0, Math.floor(Number(neutral.troops) || 0)) : 0;
}

function captureNeutralCity(cityId, attackerUid, options = {}) {
  const city = mapCities().find((item) => item.id === cityId);
  const p = state.players.get(attackerUid) || api.roundProfileOf(attackerUid);
  const online = state.players.get(attackerUid);
  if (!city || !p || state.cityOwners.has(city.id)) return null;
  const neutral = state.neutralCities.get(cityId) || null;
  const seized = { money: 0, food: 0 };
  // 空城里的钱粮随城被占领，留在该城自己的库存里；守军已在交战/抵达时被消耗
  const capturedStock = { money: 0, food: 0, troops: 0 };
  if (neutral) {
    for (const key of ['money', 'food']) {
      capturedStock[key] = Math.max(0, Math.floor(Number(neutral[key]) || 0));
      seized[key] = capturedStock[key];
    }
    const units = unitCountsOf(neutral.units);
    if (units) {
      capturedStock.infantry = units.infantry;
      capturedStock.archer = units.archer;
      capturedStock.cavalry = units.cavalry;
      capturedStock.troops = units.troops;
    } else {
      capturedStock.troops = Math.max(0, Math.floor(Number(neutral.troops) || 0));
    }
  }
  const garrison = Math.max(0, Math.round(Number(options.garrison) || 0));
  const garrisonStacks = (Array.isArray(options.garrisonStacks) ? options.garrisonStacks : [])
    .map((stack) => ({
      unitType: unitTypeOf(stack && stack.unitType) || 'infantry',
      troops: Math.max(0, Math.round(Number(stack && stack.troops) || 0)),
    }))
    .filter((stack) => stack.troops > 0);
  if (!garrisonStacks.length) capturedStock.troops += garrison;
  if (neutral && Array.isArray(neutral.buildings)) {
    const list = state.roundBuildings.get(attackerUid) || [];
    for (const entry of neutral.buildings) {
      if (!entry || !entry.id) continue;
      list.push({ id: entry.id, name: entry.name || entry.id, cityId: city.id, fromNeutral: true });
    }
    state.roundBuildings.set(attackerUid, list);
  }
  state.neutralCities.delete(cityId);
  bindCityToPlayer(p, city.id);
  if (typeof api.noteCityCaptured === 'function') api.noteCityCaptured(p.uid);
  api.settleNpcPostsOnCityTaken(city.id, attackerUid, 0);
  state.cityResources.set(city.id, capturedStock);
  for (const stack of garrisonStacks) api.addCityTroopKind(city.id, stack.unitType, stack.troops);
  const fallen = fallenRecruitRow(city.id);
  if (fallen && Number(fallen.attackerUid) === Number(attackerUid)) {
    fallenRecruitBook().delete(String(city.id));
    for (const [type, count] of Object.entries(fallen.byType || {})) {
      const n = Math.max(0, Math.round(Number(count) || 0));
      if (n) api.addCityTroopKind(city.id, type, n);
    }
  }
  api.syncPlayerResources(p.uid);
  if (online) online.dailyOutput = api.dailyProductionOf(online);
  const order = api.playerCities(p).findIndex((item) => item.id === city.id);
  const multiplier = api.cityMultiplierFor(p, city);
  const decayText = Math.round((1 - multiplier) * 100);
  const decayFrom = typeof api.cityDecayFrom === 'function' ? api.cityDecayFrom() : 4;
  const decayPercent = api.cityDecayPercent();
  const decayNote = decayPercent <= 0
    ? '收益不衰减'
    : multiplier < 1
      ? `从第 ${decayFrom} 座城开始衰减，本城衰减 ${decayText}%，每多一座再加 ${decayPercent}%`
      : `从第 ${decayFrom} 座城开始衰减，本城在起点之前，不衰减`;
  const payload = {
    cityId: city.id,
    name: city.name,
    color: city.color,
    x: city.x,
    y: city.y,
    level: cityLevelOf(city),
    order,
    incomeMultiplier: multiplier,
  };
  const lootText =
    [
      seized.money ? `钱 ${seized.money}` : '',
      seized.food ? `粮 ${seized.food}` : '',
    ]
      .filter(Boolean)
      .join('、') || '没有留下钱粮';
  const stayText = garrison > 0 ? `，留守 ${garrison} 兵转入该城` : '';
  api.sendTo(api.roundPlayerList(), {
    t: 'city-captured',
    by: { id: p.id, name: p.name },
    city: payload,
    text: `${p.name} 占领「${city.name}」，这是其第 ${order + 1} 座城（第 ${order} 座副城），本城收益系数 ${Math.round(multiplier * 100)}%（${decayNote}），城里留下 ${lootText}${stayText}`,
  });
  announceOccupiedCity(city, p);
  api.saveRoundSnapshotNow();
  api.checkHegemonyVictory();
  return payload;
}

/** 争霸局里非一级城被占领后，按本势力还差的最高等级城座数向房间广播。 */
function announceOccupiedCity(city, player) {
  if (!city || !player || cityLevelOf(city) <= 1) return;
  if (typeof api.roomMode === 'function' && api.roomMode() !== 'hegemony') return;
  const { cities } = highestLevelCities();
  const lordOf = typeof api.vassalLordOf === 'function' ? api.vassalLordOf : () => '';
  const remain = hegemonyCitiesLeft(
    cities.map((item) => state.cityOwners.get(item.id) || ''),
    player.uid,
    lordOf,
  );
  api.sendTo(api.roundPlayerList(), {
    t: 'room-broadcast',
    text: occupationBroadcastText(city.name, player.name, remain),
    cityId: city.id,
    remain,
  });
}

function syncRoundProfileCities(uid, cityIds) {
  const ids = Array.isArray(cityIds) ? cityIds.slice() : ownedCityIdsOf(uid);
  const apply = (person) => {
    if (!person) return;
    person.cityIds = ids.slice();
    if (person.homeCityId && !ids.includes(person.homeCityId)) person.homeCityId = '';
    if (!person.homeCityId && person.cityId && ids.includes(person.cityId)) person.homeCityId = person.cityId;
    if (!person.cityId || !ids.includes(person.cityId)) person.cityId = person.homeCityId || '';
  };
  apply(state.roundProfiles.get(uid));
  const online = state.players.get(uid);
  apply(online);
  if (online) online.dailyOutput = api.dailyProductionOf(online);
}

function highestLevelCities() {
  const cities = mapCities();
  if (!cities.length) return { level: 0, cities: [] };
  const level = Math.max(...cities.map((city) => cityLevelOf(city)));
  return { level, cities: cities.filter((city) => cityLevelOf(city) === level) };
}

function distributePlayerLedgerToCities(uid, cityIds) {
  const shares = new Map();
  const ids = Array.isArray(cityIds) ? cityIds : [];
  if (!ids.length) return shares;
  const res = api.resourcesOf(api.relationProfile(uid) || { uid });
  const totals = {};
  for (const key of ['money', 'food', 'troops']) {
    totals[key] = Math.max(0, Math.floor(Number(res[key]) || 0));
    res[key] = 0;
  }
  state.roundResources.set(uid, res);
  const base = {};
  for (const key of ['money', 'food', 'troops']) base[key] = Math.floor(totals[key] / ids.length);
  const remainder = {};
  for (const key of ['money', 'food', 'troops']) remainder[key] = totals[key] - base[key] * ids.length;
  ids.forEach((cityId, index) => {
    const extra = index === 0 ? 1 : 0;
    shares.set(cityId, {
      money: base.money + remainder.money * extra,
      food: base.food + remainder.food * extra,
      troops: base.troops + remainder.troops * extra,
    });
  });
  return shares;
}

function abandonPlayerCitiesToNeutral(uid) {
  const p = api.relationProfile(uid);
  if (!p) return { count: 0, names: [] };
  const cities = api.playerCities(p);
  if (!cities.length) {
    syncRoundProfileCities(uid, []);
    return { count: 0, names: [] };
  }
  const ids = cities.map((city) => city.id);
  const primary = p.cityId || ids[0];
  const allBuildings = state.roundBuildings.get(uid) || [];
  const keptBuildings = [];
  const movedByCity = new Map(ids.map((cityId) => [cityId, []]));
  for (const entry of allBuildings) {
    if (!entry || !entry.id) continue;
    const cityId = entry.cityId || primary;
    if (movedByCity.has(cityId)) movedByCity.get(cityId).push({ id: entry.id, name: entry.name || entry.id });
    else keptBuildings.push(entry);
  }
  state.roundBuildings.set(uid, keptBuildings);

  // 在建工程无法随无主城保留；取消该城的施工计时，避免退出后继续完成
  const queue = state.roundBuildQueue.get(uid) || [];
  const keptQueue = [];
  for (const pending of queue) {
    const cityId = pending.cityId || primary;
    if (movedByCity.has(cityId)) {
      const timer = pending.key ? state.buildTimerByKey.get(pending.key) : null;
      if (timer) {
        clearTimeout(timer);
        state.buildTimers.delete(timer);
        state.buildTimerByKey.delete(pending.key);
      }
      continue;
    }
    keptQueue.push(pending);
  }
  state.roundBuildQueue.set(uid, keptQueue);

  for (const city of cities) {
    const stock = api.cityStockOf(city.id);
    unbindCityFromPlayer(city.id);
    state.neutralCities.set(city.id, {
      cityId: city.id,
      name: city.name,
      level: cityLevelOf(city),
      troops: stock.troops,
      money: stock.money,
      food: stock.food,
      buildings: movedByCity.get(city.id) || [],
    });
  }
  state.roundResources.delete(uid);
  syncRoundProfileCities(uid, []);
  return { count: cities.length, names: cities.map((city) => city.name) };
}

function clearCityAssignments() {  state.cityAssignments.clear();
  state.cityOwners.clear();
  state.occupationShields.clear();
  for (const p of api.allPlayers()) {
    p.cityId = '';
    p.cityIds = [];
    p.homeCityId = '';
  }
}

function shuffleList(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

function bindCityToPlayer(p, cityId) {
  if (!p || !cityId) return;
  if (!Array.isArray(p.cityIds)) p.cityIds = [];
  if (p.cityId && !p.cityIds.includes(p.cityId)) p.cityIds.unshift(p.cityId);
  state.cityOwners.set(cityId, p.uid);
  if (typeof api.grantLordWallShield === 'function') api.grantLordWallShield(cityId);
  if (!state.cityResources.has(cityId)) {
    state.cityResources.set(cityId, { money: 0, food: 0, troops: 0 });
  }
  if (!p.cityIds.includes(cityId)) p.cityIds.push(cityId);
  if (!p.cityId) p.cityId = cityId;
  // 还没有主城时，第一座城就是主城。占领来的城不改主城；剥夺后由分封另行指定。
  if (!p.homeCityId) p.homeCityId = cityId;
  if (!state.cityAssignments.has(p.uid)) state.cityAssignments.set(p.uid, p.homeCityId || p.cityId);
  if (typeof api.evaluateAchievements === 'function') api.evaluateAchievements(p.uid);
}

function unbindCityFromPlayer(cityId) {
  if (typeof api.clearLordWallShield === 'function') api.clearLordWallShield(cityId);
  const oldUid = state.cityOwners.get(cityId);
  if (!oldUid) return null;
  state.cityOwners.delete(cityId);
  // 占领保护从城破提示弹出时算起。换城主不删、不重计。
  const p = state.players.get(oldUid) || state.roundProfiles.get(oldUid);
  const clearMain = (person) => {
    if (!person) return;
    if (Array.isArray(person.cityIds)) person.cityIds = person.cityIds.filter((id) => id !== cityId);
    if (person.homeCityId === cityId) person.homeCityId = '';
    if (person.cityId === cityId) person.cityId = person.homeCityId || '';
  };
  clearMain(p);
  const profile = state.roundProfiles.get(oldUid);
  if (profile && profile !== p) clearMain(profile);
  if (state.cityAssignments.get(oldUid) === cityId) {
    const remaining = (p && p.homeCityId) || (profile && profile.homeCityId) || '';
    if (remaining) state.cityAssignments.set(oldUid, remaining);
    else state.cityAssignments.delete(oldUid);
  }
  return p || { uid: oldUid };
}

function abandonOwnedCity(uid, cityId) {
  const p = api.relationProfile(uid);
  if (!p) return { error: '找不到玩家' };
  const city = api.playerCities(p).find((item) => item && item.id === cityId);
  if (!city) return { error: '这座城不是你的' };
  if (city.id === designatedMainCityId(p)) return { error: '主城不能弃城' };
  if (api.defenderCityBattle(city.id)) return { error: '这座城正在交战，不能弃城' };
  if (occupationShieldUntil(city.id)) {
    return { error: `「${city.name || '这座城'}」处于占领保护，保护期内不能弃城` };
  }

  const jobs = recruitJobsOfCity(city.id).map(([, job]) => job).filter((job) => job.uid === uid);
  for (const job of jobs) {
    if (job.funded) refundFundedSoldier(job);
    refundRecruitEscrow(job);
    state.recruitJobs.delete(recruitJobKey(city.id, job.unitType));
  }

  const primary = designatedMainCityId(p) || p.cityId || '';
  const allBuildings = state.roundBuildings.get(uid) || [];
  const moved = [];
  const kept = [];
  for (const entry of allBuildings) {
    if (!entry || !entry.id) continue;
    const ownerCity = entry.cityId || primary;
    if (ownerCity === city.id) moved.push({ id: entry.id, name: entry.name || entry.id });
    else kept.push(entry);
  }
  state.roundBuildings.set(uid, kept);

  const queue = state.roundBuildQueue.get(uid) || [];
  const keptQueue = [];
  for (const pending of queue) {
    const ownerCity = pending && (pending.cityId || primary);
    if (ownerCity === city.id) {
      const timer = pending.key ? state.buildTimerByKey.get(pending.key) : null;
      if (timer) {
        clearTimeout(timer);
        state.buildTimers.delete(timer);
        state.buildTimerByKey.delete(pending.key);
      }
      continue;
    }
    keptQueue.push(pending);
  }
  state.roundBuildQueue.set(uid, keptQueue);

  const taskOwners = new Set();
  for (const [id, task] of [...state.transportTasks]) {
    if (!task || (task.sourceCityId !== city.id && task.targetCityId !== city.id)) continue;
    taskOwners.add(task.uid);
    if (typeof api.refundTransportHeld === 'function') api.refundTransportHeld(task);
    state.transportTasks.delete(id);
  }

  const npcUids = new Set([uid]);
  if (state.npcPosts) {
    const elsewhere = api.playerCities(p).filter((item) => item && item.id !== city.id);
    const holdId = elsewhere[0] ? elsewhere[0].id : '';
    for (const [cardId, posted] of [...state.npcPosts]) {
      if (posted !== city.id) continue;
      const captive = state.npcCaptives && state.npcCaptives.get(cardId);
      if (captive) {
        npcUids.add(Number(captive.holderUid));
        npcUids.add(Number(captive.ownerUid));
        if (holdId && Number(captive.holderUid) === Number(uid)) state.npcPosts.set(cardId, holdId);
        else state.npcPosts.delete(cardId);
        continue;
      }
      const ownerUid = Number(api.familyOwnerOf(cardId));
      if (ownerUid) npcUids.add(ownerUid);
      if (ownerUid === Number(uid)) state.npcPosts.delete(cardId);
    }
  }

  const stock = api.cityStockOf(city.id);
  unbindCityFromPlayer(city.id);
  state.neutralCities.set(city.id, {
    cityId: city.id,
    name: city.name,
    level: cityLevelOf(city),
    troops: Math.max(0, Math.floor(Number(stock.troops) || 0)),
    money: Math.max(0, Math.floor(Number(stock.money) || 0)),
    food: Math.max(0, Math.floor(Number(stock.food) || 0)),
    buildings: moved,
  });
  syncRoundProfileCities(uid, ownedCityIdsOf(uid));
  const moving = state.capitalMoves.get(uid);
  if (moving && moving.cityId === city.id) state.capitalMoves.delete(uid);
  let detached = 0;
  for (const march of state.marches.values()) {
    if (!march || Number(march.uid) !== Number(uid) || march.abandoned) continue;
    const fromCity = String(march.originCityId || '');
    const home = march.home;
    const fromHome = !!(home && Number(home.x) === Number(city.x) && Number(home.y) === Number(city.y));
    if (fromCity !== String(city.id) && !fromHome) continue;
    march.abandoned = true;
    detached += 1;
  }
  return { city, taskOwners: [...taskOwners], npcUids: [...npcUids], detached };
}

function capitalLevelError(mainCity, target) {
  if (!mainCity || !target) return '';
  if (cityLevelOf(mainCity) !== 1 || cityLevelOf(target) !== 1) return '只能在 1 级城池之间迁都';
  return '';
}

function finishCapitalMove(p, cityId) {
  const city = api.playerCities(p).find((item) => item && item.id === cityId);
  if (!city) return { error: '这座城已经不是你的' };
  const mainId = designatedMainCityId(p);
  if (!mainId) return { error: '还没有主城，不能迁都' };
  if (city.id === mainId) return { error: '这座城已经是主城' };
  const previousCity = mapCities().find((item) => item && item.id === mainId);
  const levelError = capitalLevelError(previousCity, city);
  if (levelError) return { error: levelError };

  for (const entry of state.roundBuildings.get(p.uid) || []) {
    if (entry && !entry.cityId) entry.cityId = mainId;
  }
  for (const pending of state.roundBuildQueue.get(p.uid) || []) {
    if (pending && !pending.cityId) pending.cityId = mainId;
  }

  const applyCapital = (person) => {
    if (!person) return;
    person.homeCityId = city.id;
    person.cityId = city.id;
  };
  applyCapital(p);
  applyCapital(state.roundProfiles.get(p.uid));
  const online = state.players.get(p.uid);
  if (online && online !== p) applyCapital(online);
  state.cityAssignments.set(p.uid, city.id);
  const owner = online || p;
  owner.dailyOutput = api.dailyProductionOf(owner);
  const previous = mapCities().find((item) => item && item.id === mainId);
  return { city, previous };
}

function cityBattleAt(cityId) {
  const id = String(cityId || '');
  if (!id) return null;
  return [...state.battles.values()].find((battle) => battle && !battle.field && String(battle.cityId || '') === id) || null;
}

/** 这座城是某位玩家的主城，并且他正在把主城迁走时，取消这次迁都。 */
function cancelCapitalMoveOnCityAttack(cityId) {
  const id = String(cityId || '');
  if (!id) return false;
  let ownerUid = state.cityOwners.get(id);
  if (ownerUid === undefined) ownerUid = state.cityOwners.get(cityId);
  if (!ownerUid) return false;
  const owner = state.players.get(ownerUid) || state.roundProfiles.get(ownerUid);
  if (!owner || String(designatedMainCityId(owner)) !== id) return false;
  const move = state.capitalMoves.get(ownerUid);
  if (!move) return false;
  state.capitalMoves.delete(ownerUid);
  const main = mapCities().find((item) => item && String(item.id) === id);
  const mainName = (main && main.name) || '主城';
  const destName = move.cityName || '目标城';
  const who = state.players.get(ownerUid) || owner;
  const toast = `「${mainName}」被攻打，迁往「${destName}」已取消`;
  if (who.ws) send(who.ws, { t: 'toast', text: toast });
  api.sendTo(api.roundPlayerList(), {
    t: 'sys',
    text: `${who.name || '玩家'} 的主城「${mainName}」被攻打，迁往「${destName}」已取消`,
  });
  api.broadcastResources();
  api.saveRoundSnapshotNow();
  return true;
}

function capitalMovePublic(uid) {
  const move = state.capitalMoves.get(uid);
  if (!move) return null;
  const city = mapCities().find((item) => item && item.id === move.cityId);
  return {
    cityId: move.cityId,
    cityName: (city && city.name) || move.cityName || '',
    startedAt: Number(move.startedAt) || 0,
    finishAt: Number(move.finishAt) || 0,
  };
}

function settleCapitalMoves() {
  if (state.phase !== 'playing') return;
  const now = Date.now();
  let dirty = false;
  for (const [uid, move] of [...state.capitalMoves]) {
    const p = state.players.get(uid) || state.roundProfiles.get(uid);
    const city = p && api.playerCities(p).find((item) => item && item.id === move.cityId);
    if (!p || !city) {
      state.capitalMoves.delete(uid);
      dirty = true;
      continue;
    }
    if (cityBattleAt(designatedMainCityId(p))) {
      cancelCapitalMoveOnCityAttack(designatedMainCityId(p));
      continue;
    }
    if (now < Number(move.finishAt)) continue;
    const done = finishCapitalMove(p, move.cityId);
    state.capitalMoves.delete(uid);
    dirty = true;
    if (done.error) continue;
    const who = state.players.get(uid) || p;
    const text = `${who.name} 把主城从「${done.previous ? done.previous.name : '原主城'}」迁到「${done.city.name}」`;
    if (who.ws) send(who.ws, { t: 'toast', text: `已迁都到「${done.city.name}」` });
    api.sendTo(api.roundPlayerList(), { t: 'sys', text });
  }
  if (dirty) {
    api.broadcastResources();
    api.saveRoundSnapshotNow();
  }
}

function moveCapitalOrder(p, msg) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: '当前不在对局中' });
  }
  if (state.roundDeprived.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: '你已被剥夺附庸身份，本局无法迁都' });
  }
  if (state.capitalMoves.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: '迁都还没完成，完成前不能再次迁都' });
  }
  const cityId = String(msg && msg.cityId || '');
  const city = api.playerCities(p).find((item) => item && item.id === cityId);
  if (!city) return send(p.ws, { t: 'toast', text: '这座城不是你的' });
  const mainId = designatedMainCityId(p);
  if (!mainId) return send(p.ws, { t: 'toast', text: '还没有主城，不能迁都' });
  if (city.id === mainId) return send(p.ws, { t: 'toast', text: '这座城已经是主城' });
  const mainCity = mapCities().find((item) => item && item.id === mainId);
  if (cityBattleAt(mainId)) {
    return send(p.ws, { t: 'toast', text: `「${mainCity && mainCity.name || '主城'}」正在交战，不能迁都` });
  }
  const levelError = capitalLevelError(mainCity, city);
  if (levelError) return send(p.ws, { t: 'toast', text: levelError });

  const wait = capitalMoveBaseMs();
  if (wait <= 0) {
    const done = finishCapitalMove(p, city.id);
    if (done.error) return send(p.ws, { t: 'toast', text: done.error });
    api.broadcastResources();
    api.saveRoundSnapshotNow();
    const text = `${p.name} 把主城从「${done.previous ? done.previous.name : '原主城'}」迁到「${done.city.name}」`;
    send(p.ws, { t: 'toast', text: `已迁都到「${done.city.name}」` });
    api.sendTo(api.roundPlayerList(), { t: 'sys', text });
    return;
  }
  const now = Date.now();
  state.capitalMoves.set(p.uid, {
    cityId: city.id,
    cityName: city.name || '',
    startedAt: now,
    finishAt: now + wait,
  });
  api.broadcastResources();
  api.saveRoundSnapshotNow();
  send(p.ws, { t: 'toast', text: `开始迁都到「${city.name}」，完成前不能再次迁都` });
}

function abandonCityOrder(p, msg) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: '当前不在对局中' });
  }
  if (state.roundDeprived.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: '你已被剥夺附庸身份，本局无法弃城' });
  }
  const result = abandonOwnedCity(p.uid, String(msg && msg.cityId || ''));
  if (result.error) return send(p.ws, { t: 'toast', text: result.error });
  api.refreshNpcEconomy(result.npcUids);
  for (const ownerUid of result.taskOwners) api.sendTransportTasks(ownerUid);
  const text = result.detached > 0
    ? `${p.name} 放弃了「${result.city.name}」，这座城变为无主城市，从这里派出的 ${result.detached} 支部队不再视为己方`
    : `${p.name} 放弃了「${result.city.name}」，这座城变为无主城市`;
  send(p.ws, { t: 'toast', text: `已放弃「${result.city.name}」，这座城现在无主` });
  api.sendTo(api.roundPlayerList(), { t: 'sys', text });
  api.broadcastMarchState();
  api.broadcastResources();
}

/** 1 级城之间的领地共边。只比较传入的城，中间隔着高等级城或空地则不算相邻。 */
function territoryTouchSets(cities) {
  const touch = new Map(cities.map((city) => [city.id, new Set()]));
  const map = api.roomMap();
  if (!map || !cities.length || typeof api.cityIndexAt !== 'function') return touch;
  const byIndex = new Map();
  for (let index = 0; index < (map.cities || []).length; index += 1) {
    const city = map.cities[index];
    if (city && touch.has(city.id)) byIndex.set(index, city.id);
  }
  const width = map.width | 0;
  const height = map.height | 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const id = byIndex.get(api.cityIndexAt(map, x, y));
      if (!id) continue;
      for (const n of hexNeighbors(x, y, width, height)) {
        const other = byIndex.get(api.cityIndexAt(map, n.x, n.y));
        if (other && other !== id) touch.get(id).add(other);
      }
    }
  }
  return touch;
}

function touchesBy(touch) {
  return (a, b) => !!(a && b && touch.get(a.id)?.has(b.id));
}

/**
 * 开局主城优先两两不相邻。凑不齐这么多座时返回 null，调用方改随机。
 * need 是要分出去的座数（玩家数和 1 级城数里较小的那个）。
 */
function separatedAssignable(cities, takenIds, need) {
  if (need <= 0) return null;
  const free = cities.filter((city) => !takenIds.has(city.id));
  const assigned = cities.filter((city) => takenIds.has(city.id));
  const touch = territoryTouchSets(cities);
  const linked = touchesBy(touch);
  const clear = assigned.length
    ? free.filter((city) => !assigned.some((held) => linked(city, held)))
    : free;
  return pickSeparatedCities(clear, need, linked);
}

function assignCities() {
  const plan = typeof api.tutorialCityPlan === 'function' ? api.tutorialCityPlan() : null;
  if (plan) {
    clearCityAssignments();
    const human = state.players.get(plan.uid);
    const bot = state.players.get(plan.botUid);
    if (human) bindCityToPlayer(human, plan.cityA);
    if (bot) bindCityToPlayer(bot, plan.cityB);
    return { assigned: state.cityAssignments.size, cities: assignableCities().length };
  }
  const participants = api.readyPlayers();
  const cities = assignableCities();
  clearCityAssignments();

  const need = Math.min(participants.length, cities.length);
  const separated = separatedAssignable(cities, new Set(), need);
  const pool = shuffleList((separated || cities).filter(isOpeningCity));
  const pairs = [];
  for (const p of participants) {
    const city = pool.pop() || null;
    if (!isOpeningCity(city)) continue;
    bindCityToPlayer(p, city.id);
    pairs.push(`${p.name}→${city.name}`);
  }
  if (participants.length > cities.length) {
    console.warn(
      `[房间] 1级城池不够分：${participants.length} 名玩家 / ${cities.length} 座1级城，多出的玩家没有城池（高等级城为中立城，不参与分配）`,
    );
  }
  const mode = separated ? '互不相邻' : '随机';
  console.log(`[房间] 城池分配（${mode}）：${pairs.join('，') || '无可分配城池'}`);
  return { assigned: state.cityAssignments.size, cities: cities.length };
}

function ensureCityAssignments() {
  const cities = assignableCities();
  const taken = new Set(state.cityOwners.keys());
  const missing = api.readyPlayers().filter((p) => !api.playerCities(p).length);
  if (!missing.length) return;
  const free = cities.filter((city) => isOpeningCity(city) && !taken.has(city.id));
  const separated = separatedAssignable(cities, taken, Math.min(missing.length, free.length));
  const pool = shuffleList((separated || free).filter(isOpeningCity));
  for (const p of missing) {
    const city = pool.pop() || null;
    if (!isOpeningCity(city)) break;
    bindCityToPlayer(p, city.id);
    taken.add(city.id);
  }
}

function playerCity(p) {
  return api.playerCities(p)[0] || null;
}

function designatedMainCityId(p) {
  if (!p || p.uid === undefined || p.uid === null || p.uid === '') return '';
  if (p.homeCityId && state.cityOwners.get(p.homeCityId) === p.uid) return p.homeCityId;
  if (p.cityId && state.cityOwners.get(p.cityId) === p.uid) return p.cityId;
  return '';
}

function ownedCityIdsOf(uid) {
  if (uid === undefined || uid === null || uid === '') return [];
  const ids = [];
  for (const [cityId, ownerUid] of state.cityOwners) {
    if (ownerUid === uid) ids.push(cityId);
  }
  return ids;
}

function capitalMoveBaseMs() {
  const n = Math.round(Number(api.cfg().capitalMoveCooldownMs));
  if (Number.isFinite(n)) return Math.max(0, n);
  return DEFAULT_CONFIG.capitalMoveCooldownMs;
}

function recruitBaseMs() {
  const rules = api.cfg();
  if (rules.recruitCooldownMs !== undefined && rules.recruitCooldownMs !== null && rules.recruitCooldownMs !== '') {
    const n = Math.round(Number(rules.recruitCooldownMs));
    if (Number.isFinite(n)) return Math.max(0, n);
  }
  const days = Math.max(0, Math.round(Number(rules.recruitCooldownDays ?? DEFAULT_CONFIG.recruitCooldownDays) || 0));
  const dayMs = Math.max(1000, Number(rules.daySeconds || DEFAULT_CONFIG.daySeconds) * 1000);
  return days * dayMs;
}

function recruitDurationMs(p, cityId, unitType) {
  const base = recruitBaseMs();
  if (base <= 0 || !p) return 0;
  const bonus = api.barracksEffectPercent(p.uid, 'recruitTimeBonus', cityId, unitType || 'infantry');
  const scaled = bonus > 0 ? base / (1 + bonus / 100) : base;
  const lord = typeof api.mainCityLordBonus === 'function' ? api.mainCityLordBonus(p, cityId) : null;
  const militaryFactor = lord && typeof api.lordAttributeDelta === 'function'
    ? Math.max(0, 1 - api.lordAttributeDelta(lord.military, api.traitPointPercent('traitMilitaryPercent')))
    : 1;
  let ms = scaled * militaryFactor;
  if (typeof api.lordRecruitTimeScale === 'function') ms *= api.lordRecruitTimeScale(p.uid);
  for (const card of api.postedCardsAt(cityId)) {
    if (typeof api.npcStatActive === 'function' && !api.npcStatActive(card.id, cityId, 'military')) continue;
    ms *= api.militaryTimeFactor(card.military);
  }
  return Math.max(0, ms);
}

function soldierIntervalMs(uid, cityId, unitType) {
  const player = state.players.get(uid) || api.participantObject(uid);
  return player ? recruitDurationMs(player, cityId, unitType) : 0;
}

function recruitJobKey(cityId, unitType) {
  return `${cityId}:${unitTypeOf(unitType) || 'infantry'}`;
}

function recruitJobsOfCity(cityId) {
  const wanted = String(cityId || '');
  return [...state.recruitJobs.entries()].filter(([, job]) => job && job.cityId === wanted);
}

function soldierCostMilli(price, amount) {
  const unit = Math.max(1, Math.round(Number(amount) || 1));
  return Math.max(0, Math.round((Number(price) * 1000) / unit));
}

function recruitPayBalance(uid, cityId, payKind) {
  if (payKind === 'premium') {
    const hit = api.findUserByUid(uid);
    return hit && hit.user ? api.premiumOfUser(hit.user) : 0;
  }
  const stock = api.cityStockOf(cityId);
  return Math.max(0, Math.floor(Number(stock[payKind]) || 0));
}

function takeRecruitCurrency(uid, cityId, payKind, amount) {
  const qty = Math.max(0, Math.round(Number(amount) || 0));
  if (!qty) return true;
  if (payKind === 'premium') {
    const hit = api.findUserByUid(uid);
    if (!hit || !hit.user || api.premiumOfUser(hit.user) < qty) return false;
    hit.user.premium = api.premiumOfUser(hit.user) - qty;
    return 'premium';
  }
  if (recruitPayBalance(uid, cityId, payKind) < qty) return false;
  api.addCityStock(cityId, payKind, -qty);
  api.syncPlayerResources(uid);
  return true;
}

function giveRecruitCurrency(uid, cityId, payKind, amount) {
  const qty = Math.max(0, Math.round(Number(amount) || 0));
  if (!qty) return false;
  if (payKind === 'premium') {
    const hit = api.findUserByUid(uid);
    if (!hit || !hit.user) return false;
    hit.user.premium = api.premiumOfUser(hit.user) + qty;
    return true;
  }
  api.addCityStock(cityId, payKind, qty);
  api.syncPlayerResources(uid);
  return false;
}

function addRecruitCredit(cityId, payKind, uid, milli) {
  const add = Math.max(0, Math.round(Number(milli) || 0));
  if (!add) return { give: 0, premium: false };
  let credit = (state.recruitAccrual.get(cityId) || 0) + add;
  const give = Math.floor(credit / 1000);
  credit -= give * 1000;
  if (credit > 0) state.recruitAccrual.set(cityId, credit);
  else state.recruitAccrual.delete(cityId);
  const premium = give > 0 ? giveRecruitCurrency(uid, cityId, payKind, give) === true : false;
  if (!premium) api.syncPlayerResources(uid);
  return { give, premium };
}

function soldierPayQuote(job) {
  const milli = soldierCostMilli(job.price, job.amount);
  const credit = state.recruitAccrual.get(job.cityId) || 0;
  const charge = Math.floor((credit + milli) / 1000);
  return { milli, credit, charge };
}

function canPaySoldier(job) {
  const quote = soldierPayQuote(job);
  return recruitPayBalance(job.uid, job.cityId, job.payKind) >= quote.charge;
}

function paySoldier(job) {
  const quote = soldierPayQuote(job);
  const taken = takeRecruitCurrency(job.uid, job.cityId, job.payKind, quote.charge);
  if (taken === false) return false;
  const left = quote.credit + quote.milli - quote.charge * 1000;
  if (left > 0) state.recruitAccrual.set(job.cityId, left);
  else state.recruitAccrual.delete(job.cityId);
  job.paidCharge = quote.charge;
  job.paidMilli = quote.milli;
  if (taken === 'premium') job.premiumChanged = true;
  return true;
}

function refundFundedSoldier(job) {
  if (!job.funded) return { give: 0, premium: false };
  const milli = Number.isFinite(Number(job.paidMilli))
    ? Number(job.paidMilli)
    : soldierCostMilli(job.price, job.amount);
  const charge = Math.max(0, Math.round(Number(job.paidCharge) || 0));
  const left = state.recruitAccrual.get(job.cityId) || 0;
  const restored = left - milli + charge * 1000;
  if (restored > 0) state.recruitAccrual.set(job.cityId, restored);
  else state.recruitAccrual.delete(job.cityId);
  job.funded = false;
  job.paidCharge = 0;
  job.paidMilli = 0;
  const premium = giveRecruitCurrency(job.uid, job.cityId, job.payKind, charge);
  return { give: charge, premium: premium === true };
}

function recruitJobActive(job) {
  if (!job) return false;
  if (job.continuous === true) return true;
  return Number(job.done) < Number(job.total);
}

function recruitJobRow(job) {
  return {
    continuous: job.continuous === true,
    total: Math.max(0, Number(job.total) || 0),
    done: Math.max(0, Number(job.done) || 0),
    startedAt: job.startedAt,
    finishAt: job.finishAt,
    waitingPay: job.waitingPay === true || job.paused === true,
    pausedRemainingMs: job.paused ? Math.max(0, Number(job.pausedRemainingMs) || 0) : 0,
    cityId: job.cityId,
    cityName: job.cityName || '',
    payKind: job.payKind || 'money',
    unitType: job.unitType || 'infantry',
  };
}

function recruitJobsPublic(cityId) {
  return recruitJobsOfCity(cityId)
    .map(([, job]) => job)
    .filter(recruitJobActive)
    .sort((a, b) => (Number(a.startedAt) || 0) - (Number(b.startedAt) || 0))
    .map(recruitJobRow);
}

function recruitJobPublic(cityId) {
  const jobs = recruitJobsPublic(cityId);
  return jobs.length ? jobs[jobs.length - 1] : null;
}

const FALLEN_RECRUIT_SLACK_MS = 300;

function fallenRecruitBook() {
  if (!state.fallenCityRecruits) state.fallenCityRecruits = new Map();
  return state.fallenCityRecruits;
}

function fallenRecruitRow(cityId) {
  const book = state.fallenCityRecruits;
  return book ? book.get(String(cityId || '')) : null;
}

/** 城还没归攻方时，这批兵在城里，但不算守方的兵。 */
function fallenRecruitHold(cityId) {
  const row = fallenRecruitRow(cityId);
  if (!row || !(Number(row.troops) > 0)) return null;
  const owner = state.cityOwners.get(String(cityId || ''));
  if (Number(owner) === Number(row.attackerUid)) return null;
  return row;
}

function ensureFallenRecruitRow(cityId, attackerUid, now) {
  const book = fallenRecruitBook();
  const id = String(cityId || '');
  let row = book.get(id);
  if (!row || Number(row.attackerUid) !== Number(attackerUid)) {
    row = { attackerUid, at: now, troops: 0, byType: {} };
  } else {
    row.at = now;
  }
  book.set(id, row);
  return row;
}

function soldierDueAtCityFall(job, cityId, row) {
  if (!job || !row || String(job.cityId || '') !== String(cityId || '')) return false;
  if (!recruitJobActive(job) || !job.funded) return false;
  if (Number(job.startedAt) > Number(row.at)) return false;
  return Number(job.finishAt) <= Number(row.at) + FALLEN_RECRUIT_SLACK_MS;
}

function absorbFallenSoldier(job, row) {
  const type = unitTypeOf(job.unitType) || 'infantry';
  api.addCityTroopKind(job.cityId, type, 1);
  if (!row.byType) row.byType = {};
  row.byType[type] = Math.max(0, Math.round(Number(row.byType[type]) || 0)) + 1;
  row.troops = Math.max(0, Math.round(Number(row.troops) || 0)) + 1;
  const bought = state.shopPurchases.get(row.attackerUid) || {};
  bought.troops = (Number(bought.troops) || 0) + 1;
  state.shopPurchases.set(row.attackerUid, bought);
  job.funded = false;
  job.paidCharge = 0;
  job.paidMilli = 0;
  if (typeof api.syncPlayerResources === 'function') {
    api.syncPlayerResources(row.attackerUid);
    api.syncPlayerResources(job.uid);
  }
  if (typeof api.sendTo === 'function' && typeof api.roundPlayerList === 'function') {
    api.sendTo(api.roundPlayerList(), {
      t: 'sys',
      text: `「${job.cityName || '本城'}」城破时刚好招到 1 兵，这名兵算作攻方的兵，并留在该城`,
    });
  }
  return 'ok';
}

/** 城破时记下攻方。已经招完的那一个兵立刻入城；马上招完的，下一次结算再入城。 */
function claimFallenCityRecruits(cityId, attackerUid, now) {
  if (!cityId || attackerUid === undefined || attackerUid === null || attackerUid === '') return 0;
  const row = ensureFallenRecruitRow(cityId, attackerUid, now);
  if (!state.recruitJobs) return 0;
  let added = 0;
  for (const [key, job] of [...state.recruitJobs]) {
    if (!soldierDueAtCityFall(job, cityId, row)) continue;
    if (absorbFallenSoldier(job, row) !== 'ok') continue;
    job.done = Math.max(0, Number(job.done) || 0) + 1;
    added += 1;
    if (!job.continuous && job.done >= Number(job.total)) state.recruitJobs.delete(key);
  }
  if (added && typeof api.noteDirtyCityId === 'function') api.noteDirtyCityId(cityId);
  if (added && typeof api.queueResourceFlush === 'function') api.queueResourceFlush();
  return added;
}

/** 攻方收下这座城时，兵已经在城里，只去掉单独记账。没收下则把兵交给攻方。 */
function releaseFallenCityRecruits(cityId) {
  const book = state.fallenCityRecruits;
  if (!book) return;
  const id = String(cityId || '');
  const row = book.get(id);
  if (!row) return;
  const owner = state.cityOwners.get(id);
  if (Number(owner) === Number(row.attackerUid)) {
    book.delete(id);
    return;
  }
  const order = typeof api.playerCityStockOrder === 'function' ? api.playerCityStockOrder(row.attackerUid) : [];
  if (!order.length) return;
  book.delete(id);
  for (const [type, count] of Object.entries(row.byType || {})) {
    const n = Math.max(0, Math.round(Number(count) || 0));
    if (!n) continue;
    api.addCityTroopKind(id, type, -n);
    if (typeof api.addTroopsToPlayer === 'function') api.addTroopsToPlayer(row.attackerUid, n, type);
  }
}

function grantSoldier(job) {
  const fallen = fallenRecruitRow(job.cityId);
  if (soldierDueAtCityFall(job, job.cityId, fallen)) return absorbFallenSoldier(job, fallen);
  const owner = api.cityOwnerOf(job.cityId);
  if (!owner || owner.uid !== job.uid) return 'lost';
  if (!job.funded) return 'broke';
  const battle = api.defenderCityBattle(job.cityId);
  if (battle && Number(battle.defender.uid) === Number(job.uid)) {
    const joined = api.reinforceDefenderGarrison(battle, 1, Date.now(), {
      unitType: job.unitType || 'infantry',
    });
    // 交战已经结束才不补。守军打光但城防还在时，新兵照样加入交战。
    if (!joined) return 'wait';
    api.sendTo(api.roundPlayerList(), {
      t: 'sys',
      text: `「${job.cityName || battle.cityName || '本城'}」招到 1 兵，加入守军，守军 ${battle.defenderTroops} 兵继续交战`,
    });
  } else {
    api.addCityTroopKind(job.cityId, job.unitType || 'infantry', 1);
  }
  api.syncPlayerResources(job.uid);
  const boughtMap = state.shopPurchases.get(job.uid) || {};
  boughtMap.troops = (Number(boughtMap.troops) || 0) + 1;
  state.shopPurchases.set(job.uid, boughtMap);
  job.funded = false;
  job.paidCharge = 0;
  job.paidMilli = 0;
  return 'ok';
}

/** 府兵征募开始或结束时，按当前速度重算还在走的这一个兵，已走过的比例不变。 */
function restampRecruitJobs() {
  if (!state.recruitJobs) return;
  const now = Date.now();
  let changed = false;
  for (const [cityId, job] of state.recruitJobs) {
    if (!recruitJobActive(job) || job.paused || job.waitingPay || !job.funded) continue;
    const interval = Math.max(0, soldierIntervalMs(job.uid, job.cityId, job.unitType));
    const start = Number(job.startedAt) || now;
    const end = Number(job.finishAt) || now;
    const span = end - start;
    const ratio = span > 0 ? Math.min(1, Math.max(0, (now - start) / span)) : 1;
    const remain = interval <= 0 ? 0 : Math.round(interval * (1 - ratio));
    const nextFinish = now + remain;
    const nextStart = interval <= 0 ? now : nextFinish - interval;
    if (nextFinish === end && nextStart === start) continue;
    job.startedAt = nextStart;
    job.finishAt = nextFinish;
    changed = true;
    if (typeof api.noteDirtyCityId === 'function') api.noteDirtyCityId(job.cityId);
  }
  if (changed && typeof api.queueResourceFlush === 'function') api.queueResourceFlush();
  if (changed && typeof api.saveRoundSnapshotNow === 'function') api.saveRoundSnapshotNow();
}

function armSoldierTimer(job, now) {
  const interval = Math.max(0, soldierIntervalMs(job.uid, job.cityId));
  job.funded = true;
  job.paused = false;
  job.waitingPay = false;
  job.payNotified = false;
  job.pausedRemainingMs = 0;
  job.startedAt = now;
  job.finishAt = now + interval;
}

function holdSoldierForPay(job, now) {
  if (job.waitingPay && job.paused && !job.funded) return false;
  const interval = Math.max(0, soldierIntervalMs(job.uid, job.cityId));
  job.funded = false;
  job.paused = true;
  job.waitingPay = true;
  job.startedAt = now;
  job.finishAt = now + interval;
  job.pausedRemainingMs = interval;
  return true;
}

function refundRecruitEscrow(job) {
  const milli = Math.max(0, job.escrowMilli || 0);
  job.escrowMilli = 0;
  job.unpaidMilli = 0;
  if (!milli) return { give: 0, premium: false };
  return addRecruitCredit(job.cityId, job.payKind, job.uid, milli);
}

function stopRecruitTicker() {
  if (state.recruitTimer) clearInterval(state.recruitTimer);
  state.recruitTimer = null;
}

function startRecruitTicker() {
  stopRecruitTicker();
  state.recruitTimer = setInterval(() => {
    settleRecruitJobs();
    api.settleTransportTasks();
    if (typeof api.settleTradeTasks === 'function') api.settleTradeTasks();
    settleCapitalMoves();
  }, 250);
}

function settleRecruitJobs() {
  if (state.phase !== 'playing' || state.recruitSettling) return;
  state.recruitSettling = true;
  let changed = false;
  let premiumDirty = false;
  const notices = [];
  const dirtyCities = new Set();
  try {
    const now = Date.now();
    for (const [jobKey, job] of [...state.recruitJobs]) {
      const cityId = job.cityId || String(jobKey).split(':')[0];
      const touchCity = () => {
        changed = true;
        dirtyCities.add(String(cityId));
      };
      const owner = api.cityOwnerOf(cityId);
      if (!owner || owner.uid !== job.uid || !state.roundPlayers.has(job.uid)) {
        const refund = refundRecruitEscrow(job);
        if (refund.premium) premiumDirty = true;
        state.recruitJobs.delete(jobKey);
        touchCity();
        continue;
      }
      if ((job.escrowMilli || 0) > 0 || (job.unpaidMilli || 0) > 0) {
        const refund = refundRecruitEscrow(job);
        if (refund.premium) premiumDirty = true;
        touchCity();
      }
      const payName = () => {
        const kind = SHOP_PAY_KINDS.find((item) => item.id === job.payKind);
        return kind ? kind.name : '货币';
      };
      const noteBroke = () => {
        if (job.payNotified) return;
        job.payNotified = true;
        const progressText = job.continuous ? `已招 ${job.done}` : `${job.done}/${job.total}`;
        notices.push({
          uid: job.uid,
          text: `「${job.cityName || '本城'}」招兵 ${progressText}，${payName()}不足，凑够一个兵的费用后继续`,
        });
      };
      const fundSoldier = () => {
        if (job.funded) return true;
        job.premiumChanged = false;
        if (!canPaySoldier(job) || !paySoldier(job)) {
          if (holdSoldierForPay(job, now)) touchCity();
          noteBroke();
          return false;
        }
        if (job.premiumChanged) premiumDirty = true;
        armSoldierTimer(job, now);
        touchCity();
        return true;
      };
      let guard = 0;
      while (recruitJobActive(job) && guard < 100000) {
        guard += 1;
        if (!fundSoldier()) break;
        if (job.finishAt > now) break;
        const result = grantSoldier(job);
        if (result === 'lost') {
          const refund = refundFundedSoldier(job);
          if (refund.premium) premiumDirty = true;
          const rest = refundRecruitEscrow(job);
          if (rest.premium) premiumDirty = true;
          state.recruitJobs.delete(jobKey);
          touchCity();
          break;
        }
        if (result === 'wait') break;
        if (result !== 'ok') {
          if (holdSoldierForPay(job, now)) touchCity();
          noteBroke();
          break;
        }
        const beforeDone = job.done;
        job.done += 1;
        if (beforeDone < 1 && job.done >= 1 && typeof api.tutorialTroop === 'function') {
          api.tutorialTroop(job.uid, job.cityId, job.unitType, job.done);
        }
        touchCity();
        if (!job.continuous && job.done >= job.total) {
          notices.push({
            uid: job.uid,
            text: `「${job.cityName || '本城'}」招兵完成 ${job.total}/${job.total}`,
          });
          state.recruitJobs.delete(jobKey);
          break;
        }
        if (job.continuous && soldierIntervalMs(job.uid, job.cityId, job.unitType) <= 0) break;
      }
    }
  } finally {
    state.recruitSettling = false;
  }
  if (premiumDirty) api.saveAccounts();
  if (changed) {
    for (const id of dirtyCities) api.noteDirtyCityId(id);
    api.queueResourceFlush();
    api.saveRoundSnapshotNow();
    api.checkHonorVictory();
  }
  for (const notice of notices) {
    const player = state.players.get(notice.uid);
    if (!player || !player.ws) continue;
    send(player.ws, { t: 'toast', text: notice.text });
  }
}

function recruitResultPayload(job, extra) {
  return {
    t: 'recruit-result',
    ok: true,
    cityId: job ? job.cityId : extra.cityId,
    cityName: job ? job.cityName || '' : extra.cityName || '',
    total: job ? job.total : extra.done || 0,
    done: job ? job.done : extra.done || 0,
    startedAt: job ? job.startedAt : 0,
    finishAt: job ? job.finishAt : 0,
    ...(extra || {}),
  };
}

function recruitTroopsOrder(p, msg) {
  const cityId = String(msg.cityId || '');
  const fail = (text, extra = null) => {
    send(p.ws, { t: 'toast', text });
    send(p.ws, { t: 'recruit-result', ok: false, cityId, text, ...(extra || {}) });
  };
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return fail('只能在对局中招兵');
  }
  const city = api.playerCities(p).find((item) => item && item.id === cityId);
  if (!city) return fail('只能在本方城池招兵');
  const unitType = unitTypeOf(msg.unitType);
  if (!unitType) return fail('请选择兵种');
  if (unitType !== 'infantry') {
    const buildingId = BARRACKS_OF_TYPE[unitType];
    const built = api.buildingsOfCity(p, city.id).filter((entry) => api.buildingIdOf(entry) === buildingId).length;
    if (built < 1) return fail(unitType === 'archer' ? '请先建造弓兵营' : '请先建造骑兵营');
  }

  // 招兵配置在「游戏规则」里（不是商店商品）：结算货币、每人价格
  const rules = api.cfg();

  const continuous = msg.continuous === true;
  let count = continuous ? 0 : Math.round(Number(msg.qty));
  if (!continuous && (!Number.isFinite(count) || count < 1)) return fail('请填写有效的招兵数量');
  if (typeof api.tutorialGate === 'function') {
    const blocked = api.tutorialGate(p.uid, {
      kind: 'recruit',
      cityId: city.id,
      unitType,
      qty: count,
      continuous,
    });
    if (blocked) return fail(blocked);
  }

  const jobKey = recruitJobKey(city.id, unitType);
  const active = state.recruitJobs.get(jobKey);
  if (recruitJobActive(active)) {
    const replacingPeriodic = active.continuous === true && !continuous;
    if (!replacingPeriodic) return fail(`「${city.name || '本城'}」正在招兵`);
    const dropped = refundAndDropRecruit(active);
    if (dropped.premiumDirty) api.saveAccounts();
  }

  const price = Math.max(1, Math.round(Number(rules.recruitPrice ?? DEFAULT_CONFIG.recruitPrice) || 1));
  const amount = 1;
  const payKindId = rules.recruitPayKind || DEFAULT_CONFIG.recruitPayKind;
  const payKind = SHOP_PAY_KINDS.find((k) => k.id === payKindId) || SHOP_PAY_KINDS.find((k) => k.id === 'premium');
  if (payKind.id === 'premium' && !(api.findUserByUid(p.uid) || {}).user) return fail('账号状态异常，无法招兵');
  if (!continuous) {
    const balance = recruitPayBalance(p.uid, city.id, payKind.id);
    const affordable = Math.floor(balance / price) * amount;
    if (affordable < 1) return fail(`「${city.name || '本城'}」的${payKind.name}不够招兵`);
    if (count > affordable) count = affordable;
  }

  const now = Date.now();
  const interval = soldierIntervalMs(p.uid, city.id, unitType);
  const job = {
    uid: p.uid,
    cityId: city.id,
    cityName: city.name || '',
    unitType,
    continuous,
    total: count,
    done: 0,
    startedAt: now,
    finishAt: now + interval,
    payKind: payKind.id,
    price,
    amount,
    escrowMilli: 0,
    unpaidMilli: 0,
    funded: false,
    paidCharge: 0,
    paidMilli: 0,
    waitingPay: true,
    paused: true,
    pausedRemainingMs: interval,
    payNotified: true,
  };
  state.recruitJobs.set(jobKey, job);
  settleRecruitJobs();
  const live = state.recruitJobs.get(jobKey) || job;
  const perTroop = price;
  const text = live.waitingPay
    ? `「${city.name || '本城'}」${continuous ? '持续招兵' : `招 ${count} 兵`}已记下，${payKind.name}不够支付第 1 个兵，凑够后先扣费再开始`
    : continuous
      ? `「${city.name || '本城'}」开始持续招兵：每完成 1 兵就继续下一个，费用不够时暂停（${perTroop}${payKind.name}/人）`
      : `「${city.name || '本城'}」开始招 ${count} 兵：每次完成 1 兵，招满 ${count} 兵后停止（${perTroop}${payKind.name}/人）`;
  send(p.ws, {
    t: 'recruit-result',
    ok: true,
    cityId: city.id,
    cityName: city.name || '',
    continuous,
    qty: count,
    total: live.total,
    done: live.done,
    startedAt: live.startedAt,
    finishAt: live.finishAt,
    waitingPay: live.waitingPay === true,
    pausedRemainingMs: live.paused ? Math.max(0, Number(live.pausedRemainingMs) || 0) : 0,
    unitType,
    price,
    amount,
    payKind: payKind.id,
    text,
  });
  send(p.ws, { t: 'toast', text });
  replayNote(api.recordReplayAction, p, 'recruit', { city: city.name || '本城', troops: count });
  console.log(`[招兵] ${p.name} 在「${city.name}」${continuous ? '开始持续招兵' : `开始逐个招 ${count} 兵`}`);
  if (typeof api.tutorialNote === 'function') {
    api.tutorialNote(p.uid, { kind: 'recruit', cityId: city.id, unitType, qty: count, continuous });
  }
  if (state.recruitJobs.has(jobKey)) {
    api.broadcastResources();
    api.saveRoundSnapshotNow();
  }
}

function refundAndDropRecruit(job) {
  state.recruitSettling = true;
  let premiumDirty = false;
  let give = 0;
  try {
    if (job.funded) {
      const back = refundFundedSoldier(job);
      give += back.give;
      if (back.premium) premiumDirty = true;
    }
    const rest = refundRecruitEscrow(job);
    give += rest.give;
    if (rest.premium) premiumDirty = true;
    state.recruitJobs.delete(recruitJobKey(job.cityId, job.unitType));
  } finally {
    state.recruitSettling = false;
  }
  return { give, premiumDirty };
}

function cancelRecruitOrder(p, msg) {
  const cityId = String(msg.cityId || '');
  const fail = (text) => {
    send(p.ws, { t: 'toast', text });
    send(p.ws, { t: 'recruit-result', ok: false, cityId, text });
  };
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) return fail('只能在对局中取消招兵');
  if (state.recruitSettling) return fail('招兵结算中，请再点一次取消');
  const city = api.playerCities(p).find((item) => item && item.id === cityId);
  if (!city) return fail('只能取消本方城池的招兵');
  const unitType = unitTypeOf(msg.unitType);
  if (!unitType) return fail('请选择兵种');
  const job = state.recruitJobs.get(recruitJobKey(city.id, unitType));
  if (!job || job.uid !== p.uid || !recruitJobActive(job)) return fail('这座城没有正在招的兵');

  const dropped = refundAndDropRecruit(job);
  const premiumDirty = dropped.premiumDirty;
  const give = dropped.give;
  if (premiumDirty) api.saveAccounts();
  const kind = SHOP_PAY_KINDS.find((item) => item.id === (job.payKind || ''));
  const kindName = kind ? kind.name : '货币';
  const refundText = give > 0 ? `，退还 ${give} ${kindName}` : '';
  const text = `「${city.name || '本城'}」招兵已取消${refundText}`;
  send(p.ws, {
    ...recruitResultPayload(null, {
      cityId: city.id,
      cityName: city.name || '',
      done: job.done,
      unitType: job.unitType || 'infantry',
    }),
    text,
    cancelled: true,
  });
  send(p.ws, { t: 'toast', text });
  api.broadcastResources();
  api.saveRoundSnapshotNow();
}

function defenseRules() {
  const raw = api.cfg().cityDefense;
  if (raw && Array.isArray(raw.levels) && raw.levels.length) return raw;
  return DEFAULT_CONFIG.cityDefense;
}

function defenseLevelLimit() {
  const levels = defenseRules().levels || [];
  let highest = 0;
  for (const row of levels) {
    const level = Math.round(Number(row && row.level) || 0);
    if (level > highest) highest = level;
  }
  return Math.max(0, Math.min(DEFENSE_LEVEL_CAP, highest));
}

function cityDefenseState(cityId) {
  const id = String(cityId || '');
  const saved = id ? state.cityDefense.get(id) : null;
  const level = Math.max(0, Math.min(defenseLevelLimit(), Math.round(Number(saved && saved.level) || 0)));
  const spec = (defenseRules().levels || []).find((row) => Number(row.level) === level);
  const max = level > 0 && spec ? Math.max(0, Math.round(Number(spec.absorb) || 0)) : 0;
  const stored = saved && saved.hp !== undefined && saved.hp !== null ? Math.round(Number(saved.hp) || 0) : max;
  return { level, hp: Math.max(0, Math.min(max, stored)), max };
}

function writeCityDefense(cityId, level, hp) {
  const id = String(cityId || '');
  if (!id) return;
  const nextLevel = Math.max(0, Math.min(defenseLevelLimit(), Math.round(Number(level) || 0)));
  state.cityDefense.set(id, { level: nextLevel, hp: Math.max(0, Math.round(Number(hp) || 0)) });
}

function defenseRepairCost(cur) {
  const rules = defenseRules();
  const level = Math.round(Number(cur && cur.level) || 0);
  const spec = (rules.levels || []).find((row) => Number(row.level) === level);
  const own = spec && spec.repairCost && typeof spec.repairCost === 'object' ? spec.repairCost : rules.repairCost;
  const full = api.costObjectOf(own);
  const max = Math.max(0, Math.round(Number(cur && cur.max) || 0));
  const hp = Math.max(0, Math.min(max, Math.round(Number(cur && cur.hp) || 0)));
  const missing = Math.max(0, max - hp);
  const scaled = {};
  for (const kind of COST_KINDS) {
    const amount = Math.round(Number(full[kind.key]) || 0);
    scaled[kind.key] = max <= 0 || missing <= 0 || amount <= 0
      ? 0
      : Math.ceil(amount * missing / max);
  }
  return scaled;
}

function extraDefensePublic(cityId) {
  if (typeof api.cityHasWallShield !== 'function' || !api.cityHasWallShield(cityId)) return null;
  const live = typeof api.readBattleExtraDefense === 'function' ? api.readBattleExtraDefense(cityId) : null;
  const current = live !== null && live !== undefined
    ? Math.max(0, Math.round(Number(live) || 0))
    : (typeof api.lordWallShield === 'function' ? api.lordWallShield(cityId) : 0);
  const max = typeof api.lordWallShieldCap === 'function' ? api.lordWallShieldCap(cityId) : current;
  return {
    current: Math.max(0, Math.min(max, current)),
    max,
  };
}

function publicCityDefense(cityId) {
  const cur = cityDefenseState(cityId);
  const rules = defenseRules();
  const next = (rules.levels || []).find((row) => Number(row.level) === cur.level + 1) || null;
  return {
    level: cur.level,
    hp: cur.hp,
    max: cur.max,
    inBattle: cityInCombat(cityId),
    extraDefense: (() => {
      const extra = extraDefensePublic(cityId);
      return extra ? extra.current : null;
    })(),
    extraDefenseMax: (() => {
      const extra = extraDefensePublic(cityId);
      return extra ? extra.max : null;
    })(),
    next: next
      ? { level: Number(next.level), absorb: Math.max(0, Math.round(Number(next.absorb) || 0)), cost: api.costObjectOf(next.cost) }
      : null,
    repairCost: defenseRepairCost(cur),
  };
}

function cityInCombat(cityId) {
  const id = String(cityId || '');
  if (!id) return false;
  for (const battle of state.battles.values()) {
    if (!battle || battle.field) continue;
    if (String(battle.cityId) === id) return true;
  }
  return false;
}

function replyDefense(p, ok, action, text) {
  send(p.ws, { t: 'toast', text });
  send(p.ws, { t: 'city-defense-result', ok, action, text });
}

function cityLedgerHave(stock, key) {
  return Math.max(0, Math.floor(Number(stock && stock[key]) || 0));
}

/** 兵只从这座城的库存扣，人数多的兵种先扣，人数相同则步兵、弓兵、骑兵。 */
function takeCityLedgerTroops(cityId, amount) {
  let need = Math.max(0, Math.round(Number(amount) || 0));
  if (need <= 0) return;
  const order = ['infantry', 'archer', 'cavalry'];
  const counts = api.troopCountsOfCity(cityId);
  const hold = fallenRecruitHold(cityId);
  const types = [...order].sort((a, b) => (counts[b] || 0) - (counts[a] || 0) || order.indexOf(a) - order.indexOf(b));
  for (const type of types) {
    if (need <= 0) break;
    const reserved = hold ? Math.max(0, Math.round(Number(hold.byType && hold.byType[type]) || 0)) : 0;
    const have = Math.max(0, Math.floor(Number(counts[type]) || 0) - reserved);
    const take = Math.min(have, need);
    if (take <= 0) continue;
    api.addCityTroopKind(cityId, type, -take);
    need -= take;
  }
}

/**
 * 钱、粮、兵只从这一座城的库存账本扣，不挪用其它城。
 * 荣誉在玩家荣誉账本，元宝在账号，这两项本来就不按城分账。
 */
function payCityLedgerCost(p, cityId, cost) {
  const stock = api.cityStockOf(cityId);
  const honor = api.resourcesOf(p);
  const needOf = (key) => Math.max(0, Math.round(Number(cost && cost[key]) || 0));
  const moneyNeed = needOf('money');
  const foodNeed = needOf('food');
  const troopNeed = needOf('troops');
  const honorNeed = needOf('honor');
  const premiumNeed = needOf('premium');
  const fallenHold = fallenRecruitHold(cityId);
  const troopHave = cityLedgerHave(stock, 'troops') - (fallenHold ? Math.max(0, Math.round(Number(fallenHold.troops) || 0)) : 0);
  if (cityLedgerHave(stock, 'money') < moneyNeed) return false;
  if (cityLedgerHave(stock, 'food') < foodNeed) return false;
  if (troopHave < troopNeed) return false;
  if (Math.max(0, Math.floor(Number(honor.honor) || 0)) < honorNeed) return false;
  let premiumUser = null;
  if (premiumNeed > 0) {
    if ((Number(api.premiumOfUid(p.uid)) || 0) < premiumNeed) return false;
    const hit = api.findUserByUid(p.uid);
    if (!hit || !hit.user) return false;
    premiumUser = hit.user;
  }
  if (moneyNeed) stock.money = cityLedgerHave(stock, 'money') - moneyNeed;
  if (foodNeed) stock.food = cityLedgerHave(stock, 'food') - foodNeed;
  if (troopNeed) takeCityLedgerTroops(cityId, troopNeed);
  if (honorNeed) honor.honor = Math.max(0, Math.floor(Number(honor.honor) || 0)) - honorNeed;
  if (premiumNeed > 0) {
    premiumUser.premium = Math.max(0, api.premiumOfUser(premiumUser) - premiumNeed);
    api.saveAccounts();
    api.sendPremiumNow(p.uid);
  }
  return true;
}

function upgradeCityDefense(p, msg) {
  if (state.phase !== 'playing') return replyDefense(p, false, 'upgrade', '对局未在进行中');
  const cityId = String(msg.cityId || '');
  const city = api.playerCities(p).find((item) => item && item.id === cityId);
  if (!city) return replyDefense(p, false, 'upgrade', '这不是你的城池');
  if (cityInCombat(cityId)) return replyDefense(p, false, 'upgrade', '这座城正在交战，不能升级城防');
  const cur = cityDefenseState(cityId);
  const next = (defenseRules().levels || []).find((row) => Number(row.level) === cur.level + 1);
  if (!next) return replyDefense(p, false, 'upgrade', '城防已经满级');
  const cost = api.costObjectOf(next.cost);
  if (!payCityLedgerCost(p, cityId, cost)) return replyDefense(p, false, 'upgrade', '这座城的账本资源不足，不能升级城防');
  const absorb = Math.max(0, Math.round(Number(next.absorb) || 0));
  writeCityDefense(cityId, next.level, absorb);
  if (typeof api.noteGoalEvent === 'function') api.noteGoalEvent(p.uid, 'buildWall');
  replyDefense(p, true, 'upgrade', `「${city.name || '城池'}」城防升到 ${next.level} 级，可抵消 ${absorb} 兵力`);
  api.broadcastResources();
  api.saveRoundSnapshotNow();
}

function repairCityDefense(p, msg) {
  if (state.phase !== 'playing') return replyDefense(p, false, 'repair', '对局未在进行中');
  const cityId = String(msg.cityId || '');
  const city = api.playerCities(p).find((item) => item && item.id === cityId);
  if (!city) return replyDefense(p, false, 'repair', '这不是你的城池');
  if (cityInCombat(cityId)) return replyDefense(p, false, 'repair', '交战中不能修复城防');
  const cur = cityDefenseState(cityId);
  if (cur.level <= 0 || cur.max <= 0) return replyDefense(p, false, 'repair', '这座城还没有城防');
  if (cur.hp >= cur.max) return replyDefense(p, false, 'repair', '城防是完好的，不用修复');
  const cost = defenseRepairCost(cur);
  if (!payCityLedgerCost(p, cityId, cost)) return replyDefense(p, false, 'repair', '这座城的账本资源不足，不能修复城防');
  writeCityDefense(cityId, cur.level, cur.max);
  replyDefense(p, true, 'repair', `「${city.name || '城池'}」城防已修复，可抵消 ${cur.max} 兵力`);
  api.broadcastResources();
  api.saveRoundSnapshotNow();
}

function occupationShieldDays() {
  const n = Math.round(Number(api.cfg().occupationShieldDays));
  if (!Number.isFinite(n)) return 1;
  return Math.max(0, Math.min(30, n));
}

function occupationShieldDayMs() {
  return Math.max(1000, Number(api.cfg().daySeconds) * 1000);
}

/** 城破提示弹出时开启占领保护。已经在保护中则不重新计时。返回结束时间戳，0 表示这次没有保护。 */
function armOccupationShield(cityId) {
  const id = String(cityId || '');
  if (!id) return 0;
  const days = occupationShieldDays();
  if (days <= 0) {
    state.occupationShields.delete(id);
    return 0;
  }
  const existing = occupationShieldUntil(id);
  if (existing) return existing;
  const until = Date.now() + days * occupationShieldDayMs();
  state.occupationShields.set(id, until);
  api.saveRoundSnapshotNow();
  if (typeof api.broadcastResources === 'function') api.broadcastResources();
  return until;
}

function occupationShieldUntil(cityId) {
  const id = String(cityId || '');
  const until = Number(state.occupationShields.get(id) || 0);
  if (until <= Date.now()) {
    if (until) state.occupationShields.delete(id);
    return 0;
  }
  return until;
}

function occupationShieldBlock(cityId) {
  const until = occupationShieldUntil(cityId);
  if (!until) return '';
  const leftDays = Math.max(1, Math.ceil((until - Date.now()) / occupationShieldDayMs()));
  const city = mapCities().find((item) => item && String(item.id) === String(cityId));
  return `「${(city && city.name) || '城池'}」处于占领保护，还需 ${leftDays} 天才能攻打`;
}

function cityShieldPayload() {
  const now = Date.now();
  const rows = [];
  for (const [cityId, until] of state.occupationShields) {
    if (Number(until) <= now) {
      state.occupationShields.delete(cityId);
      continue;
    }
    rows.push({ cityId: String(cityId), until: Number(until) });
  }
  return rows;
}

function noteBarracksLost(uid, cityId, buildingId) {
  const type = typeOfBarracks(buildingId);
  if (!type) return;
  const profile = api.relationProfile(uid);
  const left = api.buildingsOfCity(profile, cityId)
    .filter((entry) => api.buildingIdOf(entry) === buildingId).length;
  const key = recruitJobKey(cityId, type);
  const job = state.recruitJobs.get(key);
  if (type === 'infantry' || left > 0) {
    if (job) restampRecruitJobs();
    return;
  }
  if (!job) return;
  if (job.funded) refundFundedSoldier(job);
  refundRecruitEscrow(job);
  state.recruitJobs.delete(key);
}

/* BEGIN API */
Object.assign(api, {
  mapCities,
  assignableCities,
  cityLevelOf,
  publicCityRow,
  pushMapToRooms,
  publicMapPayload,
  cityLevelProfile,
  neutralCityProfile,
  expandLevelBuildings,
  initializeCityLevels,
  neutralCitiesPayload,
  neutralCityTroops,
  neutralCityUnits(cityId) {
    const neutral = state.neutralCities.get(String(cityId || ''));
    return neutral ? unitCountsOf(neutral.units) : null;
  },
  captureNeutralCity,
  announceOccupiedCity,
  syncRoundProfileCities,
  highestLevelCities,
  distributePlayerLedgerToCities,
  abandonPlayerCitiesToNeutral,
  clearCityAssignments,
  occupationShieldDays,
  armOccupationShield,
  occupationShieldUntil,
  occupationShieldBlock,
  cityShieldPayload,
  shuffleList,
  bindCityToPlayer,
  unbindCityFromPlayer,
  abandonOwnedCity,
  finishCapitalMove,
  capitalMovePublic,
  cancelCapitalMoveOnCityAttack,
  settleCapitalMoves,
  moveCapitalOrder,
  abandonCityOrder,
  assignCities,
  ensureCityAssignments,
  playerCity,
  designatedMainCityId,
  ownedCityIdsOf,
  capitalMoveBaseMs,
  recruitBaseMs,
  recruitDurationMs,
  soldierIntervalMs,
  soldierCostMilli,
  recruitPayBalance,
  takeRecruitCurrency,
  giveRecruitCurrency,
  addRecruitCredit,
  soldierPayQuote,
  canPaySoldier,
  paySoldier,
  refundFundedSoldier,
  recruitJobActive,
  recruitJobPublic,
  recruitJobsPublic,
  grantSoldier,
  claimFallenCityRecruits,
  releaseFallenCityRecruits,
  fallenRecruitHold,
  armSoldierTimer,
  holdSoldierForPay,
  refundRecruitEscrow,
  stopRecruitTicker,
  startRecruitTicker,
  settleRecruitJobs,
  restampRecruitJobs,
  recruitResultPayload,
  recruitTroopsOrder,
  cancelRecruitOrder,
  defenseRules,
  defenseLevelLimit,
  cityDefenseState,
  writeCityDefense,
  publicCityDefense,
  cityInCombat,
  upgradeCityDefense,
  repairCityDefense,
  onAbandonCity,
  onCityDefenseUpgrade,
  onCityDefenseRepair,
  onMoveCapital,
  onRecruitTroops,
  onCancelRecruit,
  noteBarracksLost,
  handleHttp,
});
/* END API */

function onAbandonCity(p, msg) {
      return abandonCityOrder(p, msg);
}

function onCityDefenseUpgrade(p, msg) {
      return upgradeCityDefense(p, msg);
}

function onCityDefenseRepair(p, msg) {
      return repairCityDefense(p, msg);
}

function onMoveCapital(p, msg) {
      return moveCapitalOrder(p, msg);
}

function onRecruitTroops(p, msg) {
      return recruitTroopsOrder(p, msg);
}

function onCancelRecruit(p, msg) {
      return cancelRecruitOrder(p, msg);
}

export const wsHandlers = {
  'abandon-city': onAbandonCity,
  'city-defense-upgrade': onCityDefenseUpgrade,
  'city-defense-repair': onCityDefenseRepair,
  'move-capital': onMoveCapital,
  'recruit-troops': onRecruitTroops,
  'cancel-recruit': onCancelRecruit,
};
export const httpClaims = [];
export function handleHttp(_req, _res, _url) {
  return false;
}
