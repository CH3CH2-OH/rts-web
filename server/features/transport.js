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
import { UNIT_LABELS, unitTypeOf } from '../unitTypes.js';
import { createdLevelNumbers, ensureLevelMarkers, normalizeDecorGrid } from '../../client/js/decor.js';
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

function transportBaseMs() {
  const rules = api.cfg();
  if (rules.transportCooldownMs !== undefined && rules.transportCooldownMs !== null && rules.transportCooldownMs !== '') {
    const n = Math.round(Number(rules.transportCooldownMs));
    if (Number.isFinite(n)) return Math.max(0, n);
  }
  if (rules.transportCooldownDays !== undefined && rules.transportCooldownDays !== null && rules.transportCooldownDays !== '') {
    const days = Math.max(0, Math.round(Number(rules.transportCooldownDays) || 0));
    const dayMs = Math.max(1000, Number(rules.daySeconds || DEFAULT_CONFIG.daySeconds) * 1000);
    return days * dayMs;
  }
  if (rules.transportCooldownSeconds !== undefined && rules.transportCooldownSeconds !== null && rules.transportCooldownSeconds !== '') {
    return Math.max(0, Math.round(Number(rules.transportCooldownSeconds) * 1000));
  }
  return DEFAULT_CONFIG.transportCooldownMs;
}

const TRANSPORT_KINDS = {
  money: '钱',
  food: '粮',
  troops: '兵',
  decoys: '疑军',
};

function transportLoadName(load) {
  if (load && load.kind === 'troops') return UNIT_LABELS[unitTypeOf(load.unitType)] || '兵';
  return TRANSPORT_KINDS[load && load.kind] || '';
}
publishBinding('TRANSPORT_KINDS', () => TRANSPORT_KINDS, () => { throw new Error('TRANSPORT_KINDS is not reassigned'); });

function sendResourceNotice(fromName, targetUid, sourceName, targetName, loads) {
  const target = state.players.get(targetUid);
  if (!target || !target.ws || targetUid === undefined) return;
  const moved = (Array.isArray(loads) ? loads : [])
    .filter((load) => load && TRANSPORT_KINDS[load.kind] && Number(load.amount) > 0)
    .map((load) => `${transportLoadName(load)} ${Math.floor(Number(load.amount))}`)
    .join('、');
  if (!moved) return;
  const text = `「${targetName || '城池'}」接收 ${fromName || '玩家'}的${moved}`;
  send(target.ws, { t: 'toast', tone: 'good', category: 'resource', text });
  send(target.ws, {
    t: 'player-notice',
    kind: 'transport',
    at: Date.now(),
    text: `${fromName || '玩家'} 从「${sourceName || '城池'}」向「${targetName || '你的城池'}」运来${moved}`,
  });
}

function transportResourceOrder(p, msg) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return send(p.ws, { t: 'transport-result', ok: false, text: '当前不在对局中' });
  }
  const kind = String(msg.kind || msg.resource || '');
  if (!TRANSPORT_KINDS[kind]) {
    return send(p.ws, { t: 'transport-result', ok: false, text: '只能运输钱、粮、兵、疑军' });
  }
  const sourceCityId = String(msg.sourceCityId || msg.fromCityId || '');
  const targetCityId = String(msg.targetCityId || msg.toCityId || '');
  if (!sourceCityId || !targetCityId) {
    return send(p.ws, { t: 'transport-result', ok: false, text: '请选择源城和目的地' });
  }
  if (sourceCityId === targetCityId) {
    return send(p.ws, { t: 'transport-result', ok: false, text: '目的地不能是当前查看的城池' });
  }
  const sourceCity = api.playerCities(p).find((city) => city.id === sourceCityId);
  if (!sourceCity) {
    return send(p.ws, { t: 'transport-result', ok: false, text: '源城不是你的城池' });
  }
  // 运输冷却按源城、按真实毫秒：同一座城两次运输之间至少间隔 transportCooldownMs
  const cooldownMs = transportBaseMs();
  const coolingUntilMs = api.transportCooldownUntilMsOf(sourceCity.id);
  if (cooldownMs > 0 && coolingUntilMs > 0) {
    const remain = Math.max(1, coolingUntilMs - Date.now());
    return send(p.ws, {
      t: 'transport-result',
      ok: false,
      kind,
      sourceCityId: sourceCity.id,
      cooldownUntilMs: coolingUntilMs,
      cooldownMs,
      text: `「${sourceCity.name || '源城'}」运输冷却中，还需 ${remain} 毫秒`,
    });
  }
  const targetCity = api.mapCities().find((city) => city && city.id === targetCityId);
  if (!targetCity) {
    return send(p.ws, { t: 'transport-result', ok: false, text: '目的地城池不存在' });
  }
  const targetOwner = api.cityOwnerOf(targetCity.id);
  if (!targetOwner) {
    return send(p.ws, { t: 'transport-result', ok: false, text: '目的地不是己方势力城池' });
  }
  if (api.factionRootUid(targetOwner.uid) !== api.factionRootUid(p.uid)) {
    return send(p.ws, { t: 'transport-result', ok: false, text: '只能运输到己方势力的城池' });
  }
  const amount = Math.floor(Number(msg.amount));
  if (!Number.isFinite(amount) || amount < 1) {
    return send(p.ws, { t: 'transport-result', ok: false, text: '运输数量至少为 1' });
  }
  const sourceStock = api.cityStockOf(sourceCity.id);
  const reservedTroops = kind === 'troops' ? api.conscriptReservedTroops(p.uid, sourceCity.id) : 0;
  const available = kind === 'decoys'
    ? (typeof api.cityDecoyCount === 'function' ? api.cityDecoyCount(p.uid, sourceCity.id) : 0)
    : kind === 'troops'
      ? api.freeTroopsOfCity(p.uid, sourceCity.id)
      : Math.max(0, Math.floor(Number(sourceStock[kind]) || 0));
  if (available < amount) {
    const reservedText = reservedTroops > 0 ? `，其中 ${reservedTroops} 兵已被征召` : '';
    return send(p.ws, {
      t: 'transport-result',
      ok: false,
      text: `${sourceCity.name || '源城'}的${TRANSPORT_KINDS[kind]}不足：还可动用 ${available}${reservedText}`,
    });
  }
  if (kind === 'decoys') {
    const moved = typeof api.transferCityDecoys === 'function'
      ? api.transferCityDecoys(p.uid, sourceCity.id, targetOwner.uid, targetCity.id, amount)
      : { error: '现在不能运输疑军' };
    if (moved.error) return send(p.ws, { t: 'transport-result', ok: false, text: moved.error });
  } else {
    api.addCityStock(sourceCity.id, kind, -amount);
    api.addCityStock(targetCity.id, kind, amount);
    if (targetOwner.uid !== p.uid && typeof api.noteVassalFactionGift === 'function') {
      api.noteVassalFactionGift(p.uid, kind, amount);
    }
  }
  // 成功运输后记下源城的运输冷却（真实毫秒时间戳）
  const cooldownUntilMs = cooldownMs > 0 ? Date.now() + cooldownMs : 0;
  if (cooldownUntilMs > 0) state.transportCooldowns.set(sourceCity.id, cooldownUntilMs);
  else state.transportCooldowns.delete(sourceCity.id);
  api.syncPlayerResources(p.uid);
  api.syncPlayerResources(targetOwner.uid);
  api.broadcastResources();
  const text = `已从「${sourceCity.name || '源城'}」运输${TRANSPORT_KINDS[kind]} ${amount} 到「${targetCity.name || '目的地'}」`;
  if (typeof api.noteGoalEvent === 'function') api.noteGoalEvent(p.uid, 'transport');
  send(p.ws, {
    t: 'transport-result',
    ok: true,
    kind,
    amount,
    sourceCityId: sourceCity.id,
    sourceCityName: sourceCity.name || '',
    targetCityId: targetCity.id,
    targetCityName: targetCity.name || '',
    cooldownMs,
    cooldownUntilMs,
    text,
  });
  const targetOnline = state.players.get(targetOwner.uid);
  if (targetOnline && targetOwner.uid !== p.uid) {
    sendResourceNotice(p.name, targetOwner.uid, sourceCity.name, targetCity.name, [{ kind, amount }]);
  }
}

function transportTaskCycleMs(periodic) {
  const base = transportBaseMs();
  if (base > 0) return base;
  return periodic ? 1000 : 0;
}

function transportTaskPublic(task) {
  const source = api.mapCities().find((city) => city && city.id === task.sourceCityId);
  const target = api.mapCities().find((city) => city && city.id === task.targetCityId);
  return {
    id: task.id,
    sourceCityId: task.sourceCityId,
    sourceCityName: (source && source.name) || task.sourceCityName || '',
    targetCityId: task.targetCityId,
    targetCityName: (target && target.name) || task.targetCityName || '',
    loads: task.loads,
    periodic: task.periodic === true,
    status: task.status,
    cycleMs: Math.max(0, Number(task.cycleMs) || 0),
    startedAt: Number(task.startedAt) || 0,
    finishAt: Number(task.finishAt) || 0,
    pausedRemainingMs: Math.max(0, Number(task.pausedRemainingMs) || 0),
    note: task.note || '',
  };
}

function transportWatchers(task) {
  const uids = new Set();
  if (task && task.uid) uids.add(task.uid);
  const targetOwner = task && api.cityOwnerOf(task.targetCityId);
  if (targetOwner && targetOwner.uid) uids.add(targetOwner.uid);
  return uids;
}

function sendTransportTaskWatchers(task) {
  for (const uid of transportWatchers(task)) sendTransportTasks(uid);
}

/** 运到该玩家城池的任务，包含自己从别的城运来的，也包含其他玩家运来的。 */
function incomingTransportTasksFor(uid) {
  const owned = new Set(typeof api.ownedCityIdsOf === 'function' ? api.ownedCityIdsOf(uid) : []);
  return [...state.transportTasks.values()]
    .filter((task) => task && owned.has(task.targetCityId) && !(task.status === 'done' && task.periodic !== true))
    .map((task) => {
      const sourceOwner = api.cityOwnerOf(task.sourceCityId);
      return {
        ...transportTaskPublic(task),
        ownerName: (sourceOwner && sourceOwner.name) || '',
      };
    });
}

function sendTransportTasks(uid) {
  const player = state.players.get(uid);
  if (!player) return;
  for (const [id, task] of state.transportTasks) {
    if (task && task.uid === uid && task.status === 'done' && task.periodic !== true) {
      state.transportTasks.delete(id);
    }
  }
  const tasks = [...state.transportTasks.values()]
    .filter((task) => task && task.uid === uid && !(task.status === 'done' && task.periodic !== true))
    .map(transportTaskPublic);
  const trades = typeof api.tradeTasksFor === 'function' ? api.tradeTasksFor(uid) : [];
  send(player.ws, { t: 'transport-tasks', tasks: [...tasks, ...trades], incoming: incomingTransportTasksFor(uid) });
  if (typeof api.refreshMatchBotFacts === 'function') api.refreshMatchBotFacts();
}

function broadcastTransportTasks() {
  for (const player of api.allPlayers()) {
    if (player && player.ws) sendTransportTasks(player.uid);
  }
}

function beginTransportTaskCycle(task, now) {
  const reserved = reserveTransportLoads(task);
  if (!reserved.ok) {
    holdTransportCountdown(task, now, reserved.text || '运输货物不足');
    return reserved;
  }
  task.cycleMs = transportTaskCycleMs(task.periodic === true);
  task.startedAt = now;
  task.pausedRemainingMs = 0;
  task.finishAt = now + task.cycleMs;
  task.status = 'running';
  return { ok: true };
}

function parseTransportLoads(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const seen = new Set();
  const loads = [];
  for (const item of list) {
    const kind = String(item && item.kind || '');
    if (!TRANSPORT_KINDS[kind]) continue;
    const unitType = kind === 'troops' ? unitTypeOf(item && item.unitType) : '';
    if (kind === 'troops' && !unitType) return { error: '请选择兵种' };
    const dedupe = `${kind}:${unitType}`;
    if (seen.has(dedupe)) continue;
    const amount = Math.floor(Number(item && item.amount));
    if (!Number.isFinite(amount) || amount < 1) {
      return { error: `${TRANSPORT_KINDS[kind]}的数量至少为 1` };
    }
    if (!Number.isSafeInteger(amount)) {
      return { error: `${TRANSPORT_KINDS[kind]}的数量过大` };
    }
    seen.add(dedupe);
    loads.push(kind === 'troops' ? { kind, unitType, amount } : { kind, amount });
  }
  if (!loads.length) return { error: '请至少选择一种资源' };
  return { loads };
}

function transportTaskRoute(p, sourceCityId, targetCityId) {
  const sourceCity = api.playerCities(p).find((city) => city.id === sourceCityId);
  if (!sourceCity) return { error: '出发地不是你的城池' };
  const targetCity = api.mapCities().find((city) => city && city.id === targetCityId);
  if (!targetCity) return { error: '目的地城池不存在' };
  if (sourceCity.id === targetCity.id) return { error: '目的地不能是出发地' };
  const targetOwner = api.cityOwnerOf(targetCity.id);
  if (!targetOwner) return { error: '目的地不是己方势力城池' };
  if (api.factionRootUid(targetOwner.uid) !== api.factionRootUid(p.uid)) return { error: '只能运输到己方势力的城池' };
  return { sourceCity, targetCity, targetOwner };
}

/** 已经创建的任务按城池编号继续走。城池易主或势力变化不再让任务停掉。 */
function transportTaskCities(task) {
  const sourceCity = api.mapCities().find((city) => city && city.id === task.sourceCityId);
  if (!sourceCity) return { error: '出发地城池不存在' };
  const targetCity = api.mapCities().find((city) => city && city.id === task.targetCityId);
  if (!targetCity) return { error: '目的地城池不存在' };
  const targetOwner = api.cityOwnerOf(targetCity.id);
  return { sourceCity, targetCity, targetOwner, ownerUid: task.uid };
}

function takeTransportLoad(route, load) {
  if (load.kind === 'troops') {
    return api.addCityTroopKind(route.sourceCity.id, load.unitType, -load.amount) === -load.amount;
  }
  if (load.kind === 'decoys') {
    const peeled = typeof api.peelCityDecoys === 'function'
      ? api.peelCityDecoys(route.ownerUid, route.sourceCity.id, load.amount)
      : { error: '现在不能运输疑军' };
    return peeled && !peeled.error;
  }
  return api.addCityStock(route.sourceCity.id, load.kind, -load.amount) === -load.amount;
}

function giveTransportLoad(cityId, ownerUid, load) {
  if (load.kind === 'troops') api.addCityTroopKind(cityId, load.unitType, load.amount);
  else if (load.kind === 'decoys' && typeof api.ensureCityDecoyArmy === 'function') {
    api.ensureCityDecoyArmy(ownerUid, cityId, load.amount);
  } else api.addCityStock(cityId, load.kind, load.amount);
}

function reserveTransportLoads(task) {
  if (task.held) return { ok: true };
  const ready = transportAvailability(task);
  if (!ready.ok) return ready;
  ready.route.ownerUid = task.uid;
  const taken = [];
  for (const load of task.loads) {
    if (!takeTransportLoad(ready.route, load)) {
      for (const item of taken) giveTransportLoad(ready.route.sourceCity.id, task.uid, item);
      if (taken.length) {
        api.syncPlayerResources(task.uid);
        api.queueResourceFlush();
      }
      return { ok: false, text: '运输货物不足' };
    }
    taken.push({ ...load });
  }
  task.held = taken;
  api.syncPlayerResources(task.uid);
  api.queueResourceFlush();
  return { ok: true };
}

function refundTransportHeld(task) {
  if (!task || !task.held) return;
  const cityId = task.sourceCityId;
  if (cityId) {
    for (const load of task.held) giveTransportLoad(cityId, task.uid, load);
    api.syncPlayerResources(task.uid);
    api.queueResourceFlush();
  }
  task.held = null;
}

function deliverTransportHeld(task) {
  const route = transportTaskCities(task);
  if (route.error) return { ok: false, stop: true, text: route.error };
  const receiverUid = route.targetOwner && route.targetOwner.uid ? route.targetOwner.uid : task.uid;
  const sameFaction = typeof api.factionRootUid === 'function'
    && api.factionRootUid(receiverUid) === api.factionRootUid(task.uid);
  for (const load of task.held || []) {
    giveTransportLoad(route.targetCity.id, receiverUid, load);
    if (load.kind !== 'decoys' && receiverUid !== task.uid && sameFaction && typeof api.noteVassalFactionGift === 'function') {
      api.noteVassalFactionGift(task.uid, load.kind, load.amount);
    }
  }
  api.syncPlayerResources(task.uid);
  if (route.targetOwner && route.targetOwner.uid) api.syncPlayerResources(route.targetOwner.uid);
  if (receiverUid !== task.uid) {
    const from = api.participantObject(task.uid);
    sendResourceNotice(from && from.name, receiverUid, route.sourceCity.name, route.targetCity.name, task.held || []);
  }
  api.queueResourceFlush();
  const moved = (task.held || []).map((load) => `${transportLoadName(load)} ${load.amount}`).join('、');
  task.held = null;
  if (typeof api.noteGoalEvent === 'function') api.noteGoalEvent(task.uid, 'transport');
  return { ok: true, text: `已运到 ${moved}` };
}

function shipTransportTask(task) {
  const reserved = reserveTransportLoads(task);
  if (!reserved.ok) return reserved;
  return deliverTransportHeld(task);
}

function transportAvailability(task) {
  const owner = api.participantObject(task.uid);
  if (!owner) return { ok: false, stop: true, text: '任务所有者已不在本局' };
  const route = transportTaskCities(task);
  if (route.error) return { ok: false, stop: true, text: route.error };
  // 这一轮已经扣下的货物记在任务上。正常倒计时不再用扣完后的库存重判，
  // 否则刚创建成功的任务会被当成资源不足。
  if (task.held) return { ok: true, route };
  for (const load of task.loads) {
    const available = load.kind === 'decoys'
      ? (typeof api.cityDecoyCount === 'function' ? api.cityDecoyCount(task.uid, route.sourceCity.id) : 0)
      : load.kind === 'troops'
        ? Math.max(0, Math.floor(Number(api.troopCountsOfCity(route.sourceCity.id)[load.unitType]) || 0))
        : Math.max(0, Math.floor(Number(api.cityStockOf(route.sourceCity.id)[load.kind]) || 0));
    if (available < load.amount) {
      return {
        ok: false,
        text: `${route.sourceCity.name || '出发地'}的${transportLoadName(load)}不足，倒计时未开始`,
      };
    }
  }
  return { ok: true, route };
}

function holdTransportCountdown(task, now, text) {
  const cycle = Math.max(0, Number(task.cycleMs) || transportTaskCycleMs(task.periodic === true));
  task.cycleMs = cycle;
  let remain = Math.max(0, Number(task.pausedRemainingMs) || 0);
  if (task.status === 'running') remain = Math.max(0, Number(task.finishAt) - now);
  else if (task.status !== 'waiting') remain = cycle;
  const changed = task.status !== 'waiting' || task.note !== text || task.pausedRemainingMs !== remain;
  task.status = 'waiting';
  task.pausedRemainingMs = remain;
  task.startedAt = 0;
  task.finishAt = 0;
  task.note = text;
  return changed;
}

function resumeTransportCountdown(task, now) {
  const cycle = transportTaskCycleMs(task.periodic === true);
  const remain = Math.max(0, Number(task.pausedRemainingMs) || 0);
  task.cycleMs = cycle;
  task.pausedRemainingMs = 0;
  task.note = '';
  task.status = 'running';
  task.startedAt = now - Math.max(0, cycle - remain);
  task.finishAt = now + remain;
}

function finishTransportTaskCycle(task, now) {
  if (!task.held) {
    if (task.periodic) beginTransportTaskCycle(task, now);
    else state.transportTasks.delete(task.id);
    return;
  }
  const shipped = deliverTransportHeld(task);
  if (!shipped.ok) {
    refundTransportHeld(task);
    task.note = shipped.text;
    if (task.periodic) task.status = 'done';
    else state.transportTasks.delete(task.id);
    return;
  }
  task.note = shipped.text;
  if (task.periodic) beginTransportTaskCycle(task, now);
  else state.transportTasks.delete(task.id);
}

function settleTransportTasks() {
  if (state.phase !== 'playing') return;
  const now = Date.now();
  const dirty = new Set();
  for (const task of [...state.transportTasks.values()]) {
    if (!task || task.status === 'paused' || task.status === 'done') continue;
    const ready = transportAvailability(task);
    if (!ready.ok) {
      if (ready.stop) {
        refundTransportHeld(task);
        task.note = ready.text;
        if (task.periodic) task.status = 'done';
        else state.transportTasks.delete(task.id);
      } else if (holdTransportCountdown(task, now, ready.text)) {
        for (const uid of transportWatchers(task)) dirty.add(uid);
      }
      if (ready.stop) {
        for (const uid of transportWatchers(task)) dirty.add(uid);
      }
      continue;
    }
    if (task.status === 'waiting') {
      resumeTransportCountdown(task, now);
      for (const uid of transportWatchers(task)) dirty.add(uid);
    }
    if (task.status !== 'running' || now < Number(task.finishAt)) continue;
    finishTransportTaskCycle(task, now);
    for (const uid of transportWatchers(task)) dirty.add(uid);
  }
  for (const uid of dirty) sendTransportTasks(uid);
}

function tutorialSupplyTask(botUid, targetCityId) {
  return [...state.transportTasks.values()].find((task) => (
    task && Number(task.uid) === Number(botUid) && task.targetCityId === targetCityId
  )) || null;
}

/** 教学运输要留在进程里给玩家看，不能按普通冷却几十秒就运完删掉。 */
function holdTutorialSupply(task) {
  const stayMs = 10 * 60 * 1000;
  const remain = Math.max(0, Number(task.finishAt) - Date.now());
  if (task.status === 'running' && remain >= stayMs) return;
  task.status = 'running';
  task.cycleMs = stayMs;
  task.pausedRemainingMs = 0;
  task.startedAt = Date.now();
  task.finishAt = Date.now() + stayMs;
  sendTransportTaskWatchers(task);
}

function tutorialGrantSupply() {
  const room = currentRoom();
  const progress = room && room.tutorial;
  if (!progress || progress.cabinet !== true) return false;
  const bot = state.players.get(Number(progress.botUid));
  const lord = state.players.get(Number(progress.uid));
  const source = bot && api.playerCity(bot);
  const target = lord && api.playerCity(lord);
  if (!bot || !source || !target) return false;
  const destination = (typeof api.mapCities === 'function' && api.mapCities().find((city) => city && city.id === progress.cityA)) || target;
  const existing = tutorialSupplyTask(bot.uid, destination.id) || tutorialSupplyTask(bot.uid, target.id);
  if (existing) {
    existing.periodic = true;
    holdTutorialSupply(existing);
    progress.supplySent = true;
    console.log('[教学] 教习的周期性运输仍在运入');
    return true;
  }
  const foodEach = Math.max(0, Math.floor(Number(api.cfg().troopFoodPerDay) || 0));
  const price = Math.max(1, Math.floor(Number(api.cfg().recruitPrice) || 1));
  // 钱够再招 10 个兵，粮够这 10 个兵的一天粮耗。粮耗为 0 时仍运 10 粮，任务里才看得见。
  const food = Math.max(1, foodEach * 10 || 10);
  const money = price * 10;
  const silent = { readyState: 1, send() {} };
  createTransportTask({ ...bot, ws: silent }, {
    sourceCityId: source.id,
    targetCityId: destination.id,
    periodic: true,
    loads: [
      { kind: 'money', amount: money },
      { kind: 'food', amount: food },
    ],
  });
  const sent = tutorialSupplyTask(bot.uid, destination.id) || tutorialSupplyTask(bot.uid, target.id);
  if (!sent) {
    console.log('[教学] 教习没能发起运输');
    return false;
  }
  sent.periodic = true;
  holdTutorialSupply(sent);
  progress.supplySent = true;
  console.log(`[教学] 教习向玩家周期性运输 钱 ${money}、粮 ${food}`);
  return true;
}

function createTransportTask(p, msg) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return send(p.ws, { t: 'transport-task-result', ok: false, text: '当前不在对局中' });
  }
  const parsed = parseTransportLoads(msg && msg.loads);
  if (parsed.error) return send(p.ws, { t: 'transport-task-result', ok: false, text: parsed.error });
  const sourceCityId = String(msg.sourceCityId || '');
  const targetCityId = String(msg.targetCityId || '');
  const route = transportTaskRoute(p, sourceCityId, targetCityId);
  if (route.error) return send(p.ws, { t: 'transport-task-result', ok: false, text: route.error });
  const now = Date.now();
  const cycleMs = transportTaskCycleMs(msg.periodic === true);
  const task = {
    id: `T-${state.nextTransportTaskId++}`,
    uid: p.uid,
    sourceCityId: route.sourceCity.id,
    sourceCityName: route.sourceCity.name || '',
    targetCityId: route.targetCity.id,
    targetCityName: route.targetCity.name || '',
    loads: parsed.loads,
    periodic: msg.periodic === true,
    status: 'held',
    cycleMs,
    startedAt: now,
    finishAt: now,
    pausedRemainingMs: cycleMs,
    note: '',
  };
  const ready = transportAvailability(task);
  if (!ready.ok) {
    return send(p.ws, { t: 'transport-task-result', ok: false, text: ready.text });
  }
  state.transportTasks.set(task.id, task);
  const started = beginTransportTaskCycle(task, now);
  if (!started.ok || task.status === 'waiting') {
    refundTransportHeld(task);
    state.transportTasks.delete(task.id);
    return send(p.ws, { t: 'transport-task-result', ok: false, text: started.text || task.note || '运输货物不足' });
  }
  if (task.cycleMs <= 0) finishTransportTaskCycle(task, now);
  sendTransportTaskWatchers(task);
  replayNote(api.recordReplayAction, p, 'transport', {
    from: route.sourceCity.name || '出发城',
    to: route.targetCity.name || '目标城',
  });
  send(p.ws, { t: 'transport-task-result', ok: true, text: '已创建运输任务' });
}

function pauseTransportTask(p, msg) {
  const task = state.transportTasks.get(String(msg && msg.id || ''));
  if (!task || task.uid !== p.uid) return send(p.ws, { t: 'transport-task-result', ok: false, text: '找不到这个运输任务' });
  if (task.status !== 'running') return sendTransportTaskWatchers(task);
  task.pausedRemainingMs = Math.max(0, Number(task.finishAt) - Date.now());
  task.status = 'paused';
  sendTransportTaskWatchers(task);
}

function resumeTransportTask(p, msg) {
  const task = state.transportTasks.get(String(msg && msg.id || ''));
  if (!task || task.uid !== p.uid) return send(p.ws, { t: 'transport-task-result', ok: false, text: '找不到这个运输任务' });
  if (task.status !== 'paused') return sendTransportTaskWatchers(task);
  const now = Date.now();
  const ready = transportAvailability(task);
  if (!ready.ok) {
    if (ready.stop) {
      refundTransportHeld(task);
      task.note = ready.text;
      if (task.periodic) task.status = 'done';
      else state.transportTasks.delete(task.id);
    } else holdTransportCountdown(task, now, ready.text);
    sendTransportTaskWatchers(task);
    return;
  }
  const remain = Math.max(0, Number(task.pausedRemainingMs) || 0);
  task.startedAt = now - Math.max(0, Number(task.cycleMs) - remain);
  task.finishAt = now + remain;
  task.status = 'running';
  sendTransportTaskWatchers(task);
  if (remain <= 0) finishTransportTaskCycle(task, now);
  sendTransportTaskWatchers(task);
}

function cancelTransportTask(p, msg) {
  const id = String(msg && msg.id || '');
  const task = state.transportTasks.get(id);
  if (!task || task.uid !== p.uid) return send(p.ws, { t: 'transport-task-result', ok: false, text: '找不到这个运输任务' });
  refundTransportHeld(task);
  state.transportTasks.delete(id);
  sendTransportTaskWatchers(task);
}

/* BEGIN API */
Object.assign(api, {
  transportBaseMs,
  transportResourceOrder,
  transportTaskCycleMs,
  transportTaskPublic,
  sendTransportTasks,
  broadcastTransportTasks,
  beginTransportTaskCycle,
  parseTransportLoads,
  transportTaskRoute,
  shipTransportTask,
  refundTransportHeld,
  transportAvailability,
  holdTransportCountdown,
  resumeTransportCountdown,
  finishTransportTaskCycle,
  settleTransportTasks,
  createTransportTask,
  tutorialGrantSupply,
  pauseTransportTask,
  resumeTransportTask,
  cancelTransportTask,
  onTransportResource,
  onTransportTaskCreate,
  onTransportTaskPause,
  onTransportTaskResume,
  onTransportTaskCancel,
  handleHttp,
});
/* END API */

function onTransportResource(p, msg) {
  return transportResourceOrder(p, msg);
}
function onTransportTaskCreate(p, msg) {
  return createTransportTask(p, msg);
}
function onTransportTaskPause(p, msg) {
  return pauseTransportTask(p, msg);
}
function onTransportTaskResume(p, msg) {
  return resumeTransportTask(p, msg);
}
function onTransportTaskCancel(p, msg) {
  return cancelTransportTask(p, msg);
}

export const wsHandlers = {
  'transport-resource': onTransportResource,
  'transport-task-create': onTransportTaskCreate,
  'transport-task-pause': onTransportTaskPause,
  'transport-task-resume': onTransportTaskResume,
  'transport-task-cancel': onTransportTaskCancel,
};
export const httpClaims = [];
export function handleHttp(_req, _res, _url) {
  return false;
}
