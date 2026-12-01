import {
  api, state, send, broadcast, inRoom, forEachRoom, currentRoom, currentRoomId,
  rooms, roomDrafts, ruleSets, sessions, sendJson, readJsonBody, roomContext, gate, publishBinding,
} from '../runtime.js';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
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

function tradeKindOf(key) {
  return TRADE_KINDS.find((kind) => kind.key === key) || null;
}

function tradeAmountOf(raw) {
  const n = Math.round(Number(raw));
  return Number.isFinite(n) && n >= 1 && n <= 9999 ? n : 0;
}

function tradeBalanceOf(uid, key) {
  if (key === 'premium') return api.premiumOfUid(uid);
  const res = api.ensureRoundResources(uid);
  return Math.max(0, Math.floor(Number(res[key]) || 0));
}

function tradeSpend(uid, key, qty) {
  if (key === 'premium') {
    const hit = api.findUserByUid(uid);
    if (!hit) return false;
    if (api.premiumOfUser(hit.user) < qty) return false;
    hit.user.premium = api.premiumOfUser(hit.user) - qty;
    return true;
  }
  const res = api.ensureRoundResources(uid);
  if ((Number(res[key]) || 0) < qty) return false;
  res[key] = (Number(res[key]) || 0) - qty;
  return true;
}

function tradeGain(uid, key, qty) {
  if (key === 'premium') {
    const hit = api.findUserByUid(uid);
    if (!hit) return false;
    hit.user.premium = api.premiumOfUser(hit.user) + qty;
    return true;
  }
  const res = api.ensureRoundResources(uid);
  res[key] = (Number(res[key]) || 0) + qty;
  return true;
}

function tradeTextOf(part) {
  if (part && part.key === 'captive') return `俘虏 ${part.captiveName || tradeCaptiveName(part.captiveId)}`;
  const meta = tradeKindOf(part.key);
  return `${meta ? meta.name : part.key} ${part.qty}`;
}

function parseTradePart(raw) {
  const key = String(raw && raw.key || '');
  if (key === 'captive') {
    return { key: 'captive', captiveId: String(raw.captiveId || raw.id || '').trim(), qty: 1 };
  }
  return { key, qty: tradeAmountOf(raw && raw.qty) };
}

function tradeCaptiveName(cardId) {
  const ownerUid = api.familyOwnerOf(cardId);
  const card = ownerUid ? api.familyCardOf(ownerUid, cardId) : null;
  return card && card.name ? card.name : '俘虏';
}

function describeCaptiveHold(uid, part) {
  if (api.cfg().tradeKinds.captive === false) return '当前不允许交易俘虏';
  if (!part.captiveId) return '请选择要交易的俘虏';
  const found = api.heldCaptive(uid, part.captiveId);
  if (!found) return '这名俘虏已经不在持有者手里';
  part.captiveName = found.card.name || '俘虏';
  part.ownerUid = found.ownerUid;
  return '';
}

function receiveCaptiveError(receiverUid, part, outgoingId) {
  if (!part || part.key !== 'captive') return '';
  if (Number(part.ownerUid) === Number(receiverUid)) return '';
  if (!api.mainCityIdOf(receiverUid)) return '没有主城，不能接收俘虏';
  let count = api.captiveCountOf(receiverUid);
  if (outgoingId && api.heldCaptive(receiverUid, outgoingId)) count -= 1;
  if (count + 1 > api.captiveMax()) return `最多同时俘虏 ${api.captiveMax()} 名`;
  return '';
}

function sendTradeOffer(offer) {
  const target = state.players.get(offer.toUid);
  const from = api.relationProfile(offer.fromUid);
  if (!target || !from) return;
  send(target.ws, {
    t: 'trade-offer',
    tradeId: offer.id,
    fromId: from.id,
    fromName: from.name,
    give: { ...offer.give },
    want: { ...offer.want },
    expiresAt: offer.expiresAt,
  });
}

function validateTradeParts(fromUid, toUid, give, want, { checkFrom, checkTo }) {
  if (give.key === 'captive' && want.key === 'captive' && give.captiveId && give.captiveId === want.captiveId) {
    return '不能用同一名俘虏交换自己';
  }
  if (give.key === 'captive') {
    const error = describeCaptiveHold(fromUid, give);
    if (error) return error;
  } else {
    if (!tradeKindOf(give.key) || api.cfg().tradeKinds[give.key] === false) return '该资源类型当前不允许交易';
    if (!give.qty) return '交易数量需为 1–9999 的整数';
    if (checkFrom && tradeBalanceOf(fromUid, give.key) < give.qty) {
      return `${tradeKindOf(give.key).name}不足：需要 ${give.qty}，当前 ${tradeBalanceOf(fromUid, give.key)}`;
    }
  }
  if (want.key === 'captive') {
    const error = describeCaptiveHold(toUid, want);
    if (error) return error;
  } else {
    if (!tradeKindOf(want.key) || api.cfg().tradeKinds[want.key] === false) return '该资源类型当前不允许交易';
    if (!want.qty) return '交易数量需为 1–9999 的整数';
    if (checkTo && tradeBalanceOf(toUid, want.key) < want.qty) {
      return `${tradeKindOf(want.key).name}不足：需要 ${want.qty}，当前 ${tradeBalanceOf(toUid, want.key)}`;
    }
  }
  const takeGive = receiveCaptiveError(toUid, give, want.key === 'captive' ? want.captiveId : '');
  if (takeGive) return takeGive;
  const takeWant = receiveCaptiveError(fromUid, want, give.key === 'captive' ? give.captiveId : '');
  if (takeWant) return takeWant;
  return '';
}

function clearPairTrades(fromUid, toUid) {
  for (const [id, offer] of state.tradeOffers) {
    const sameDirection = offer.fromUid === fromUid && offer.toUid === toUid;
    const reverseDirection = offer.fromUid === toUid && offer.toUid === fromUid;
    if (sameDirection || reverseDirection) state.tradeOffers.delete(id);
  }
}

function createTrade(p, msg, toPublicId) {
  if (state.phase !== 'playing') return send(p.ws, { t: 'toast', text: '对局未在进行中' });
  const target = api.roundPlayerByPublicId(toPublicId);
  if (!target) return send(p.ws, { t: 'toast', text: '找不到该玩家' });
  if (target.uid === p.uid) return send(p.ws, { t: 'toast', text: '不能和自己交易' });
  if (!state.players.get(target.uid)) return send(p.ws, { t: 'toast', text: '对方当前不在线，无法发起交易' });

  const give = parseTradePart(msg.give);
  const want = parseTradePart(msg.want);
  const error = validateTradeParts(p.uid, target.uid, give, want, { checkFrom: true, checkTo: false });
  if (error) return send(p.ws, { t: 'toast', text: error });

  clearPairTrades(p.uid, target.uid);
  const id = `T-${state.nextTradeOfferId++}`;
  const offer = {
    id,
    fromUid: p.uid,
    toUid: target.uid,
    give,
    want,
    createdAt: Date.now(),
    expiresAt: 0,
  };
  state.tradeOffers.set(id, offer);
  sendTradeOffer(offer);
  send(p.ws, {
    t: 'trade-created',
    tradeId: id,
    text: `交易请求已发送给 ${target.name}：你提供 ${tradeTextOf(give)}，希望获得 ${tradeTextOf(want)}`,
  });
  return;
}

function findTradeFor(p, tradeId) {
  const offer = state.tradeOffers.get(String(tradeId || ''));
  if (!offer) return { error: '交易请求不存在或已处理' };
  if (offer.toUid !== p.uid) return { error: '这笔交易不是发给你的' };
  return { offer };
}

function transferTradedCaptive(fromUid, toUid, cardId) {
  const found = api.heldCaptive(fromUid, cardId);
  if (!found) return null;
  const name = found.card.name || '俘虏';
  const ownerUid = Number(found.ownerUid);
  api.dropNpcRansoms(cardId);
  api.dropFamilyLink(fromUid, cardId);
  api.dropBreedCount(fromUid, cardId);
  const mainId = api.mainCityIdOf(toUid);
  const mainCity = mainId ? api.mapCities().find((city) => city && city.id === mainId) : null;
  if (ownerUid === Number(toUid)) {
    if (state.npcCaptives) state.npcCaptives.delete(cardId);
    if (mainId) state.npcPosts.set(cardId, mainId);
    else if (state.npcPosts) state.npcPosts.delete(cardId);
    api.notifyUid(toUid, {
      t: 'toast',
      text: mainCity
        ? `${name} 回到你的家族，不再是俘虏，已派回主城「${mainCity.name}」`
        : `${name} 回到你的家族，不再是俘虏`,
      popup: true,
    });
    return { ownerUid, name, freed: true };
  }
  if (!state.npcCaptives) state.npcCaptives = new Map();
  state.npcCaptives.set(cardId, { holderUid: Number(toUid), ownerUid });
  if (mainId) state.npcPosts.set(cardId, mainId);
  if (ownerUid !== Number(fromUid)) {
    const from = api.relationProfile(fromUid);
    const to = api.relationProfile(toUid);
    api.notifyUid(ownerUid, {
      t: 'toast',
      text: `${from ? from.name : '玩家'} 把俘虏 ${name} 交易给了 ${to ? to.name : '玩家'}`,
      popup: true,
    });
  }
  return { ownerUid, name, freed: false };
}

function tradeDeliveryMs() {
  const raw = api.cfg().tradeDeliveryMs;
  const n = raw === undefined || raw === null || raw === '' ? DEFAULT_CONFIG.tradeDeliveryMs : Math.round(Number(raw));
  if (!Number.isFinite(n)) return DEFAULT_CONFIG.tradeDeliveryMs;
  return Math.max(0, Math.min(219000000, n));
}

function escrowResource(uid, part) {
  if (!tradeSpend(uid, part.key, part.qty)) return null;
  return { kind: 'res', key: part.key, qty: part.qty };
}

function refundResource(uid, escrow) {
  if (escrow && escrow.kind === 'res') tradeGain(uid, escrow.key, escrow.qty);
}

function escrowCaptive(uid, part) {
  const found = api.heldCaptive(uid, part.captiveId);
  if (!found) return null;
  const record = {
    kind: 'captive',
    captiveId: part.captiveId,
    fromUid: Number(uid),
    ownerUid: Number(found.ownerUid),
    name: found.card.name || part.captiveName || '俘虏',
  };
  api.dropNpcRansoms(part.captiveId);
  if (state.npcPosts) state.npcPosts.delete(part.captiveId);
  if (!state.npcCaptives) state.npcCaptives = new Map();
  state.npcCaptives.set(part.captiveId, { holderUid: 0, ownerUid: record.ownerUid, escrow: true });
  return record;
}

function restoreCaptive(record) {
  if (!record || record.kind !== 'captive') return;
  if (!state.npcCaptives) state.npcCaptives = new Map();
  state.npcCaptives.set(record.captiveId, { holderUid: record.fromUid, ownerUid: record.ownerUid });
  const mainId = api.mainCityIdOf(record.fromUid);
  if (mainId && state.npcPosts) state.npcPosts.set(record.captiveId, mainId);
}

function escrowPart(uid, part) {
  if (part && part.key === 'captive') return escrowCaptive(uid, part);
  return escrowResource(uid, part);
}

function refundPart(uid, escrow) {
  if (!escrow) return;
  if (escrow.kind === 'captive') restoreCaptive(escrow);
  else refundResource(uid, escrow);
}

function deliverCaptive(record, toUid) {
  const cardId = record.captiveId;
  const name = record.name || '俘虏';
  const ownerUid = Number(record.ownerUid);
  const mainId = api.mainCityIdOf(toUid);
  const mainCity = mainId ? api.mapCities().find((city) => city && city.id === mainId) : null;
  if (!state.npcCaptives) state.npcCaptives = new Map();
  if (ownerUid === Number(toUid)) {
    state.npcCaptives.delete(cardId);
    if (mainId) state.npcPosts.set(cardId, mainId);
    else if (state.npcPosts) state.npcPosts.delete(cardId);
    api.notifyUid(toUid, {
      t: 'toast',
      text: mainCity
        ? `${name} 回到你的家族，不再是俘虏，已派回主城「${mainCity.name}」`
        : `${name} 回到你的家族，不再是俘虏`,
      popup: true,
    });
    return;
  }
  state.npcCaptives.set(cardId, { holderUid: Number(toUid), ownerUid });
  if (mainId) state.npcPosts.set(cardId, mainId);
  if (ownerUid !== Number(record.fromUid)) {
    const from = api.relationProfile(record.fromUid);
    const to = api.relationProfile(toUid);
    api.notifyUid(ownerUid, {
      t: 'toast',
      text: `${from ? from.name : '玩家'} 把俘虏 ${name} 交易给了 ${to ? to.name : '玩家'}`,
      popup: true,
    });
  }
}

function deliverPart(escrow, toUid, npcTouched) {
  if (!escrow) return;
  if (escrow.kind === 'res') {
    tradeGain(toUid, escrow.key, escrow.qty);
    return;
  }
  deliverCaptive(escrow, toUid);
  npcTouched.add(Number(escrow.fromUid));
  npcTouched.add(Number(toUid));
  npcTouched.add(Number(escrow.ownerUid));
}

function finishTradeBooks(task, npcTouched) {
  if (typeof api.noteVassalForeignTrade === 'function') {
    api.noteVassalForeignTrade(task.fromUid, task.toUid, task.give);
    api.noteVassalForeignTrade(task.fromUid, task.toUid, task.want);
    api.noteVassalForeignTrade(task.toUid, task.fromUid, task.want);
    api.noteVassalForeignTrade(task.toUid, task.fromUid, task.give);
  }
  const premium = (task.give && task.give.key === 'premium') || (task.want && task.want.key === 'premium');
  if (premium) api.saveAccounts();
  if (npcTouched.size) api.refreshNpcEconomy(npcTouched);
  else api.broadcastResources();
  if (premium) {
    api.sendPremiumNow(task.fromUid);
    api.sendPremiumNow(task.toUid);
  }
}

function tradeTaskPublic(task) {
  return {
    id: task.id,
    trade: true,
    status: 'running',
    periodic: false,
    fromName: task.fromName || '',
    toName: task.toName || '',
    giveText: tradeTextOf(task.give),
    wantText: tradeTextOf(task.want),
    sourceCityId: '',
    sourceCityName: '',
    targetCityId: '',
    targetCityName: '',
    loads: [],
    note: '',
    cycleMs: Math.max(0, Number(task.cycleMs) || 0),
    startedAt: Number(task.startedAt) || 0,
    finishAt: Number(task.finishAt) || 0,
    pausedRemainingMs: 0,
  };
}

function tradeTasksFor(uid) {
  const id = Number(uid);
  return [...state.tradeTasks.values()]
    .filter((task) => task && (Number(task.fromUid) === id || Number(task.toUid) === id))
    .map(tradeTaskPublic);
}

function notifyTradeLists(task) {
  if (typeof api.sendTransportTasks === 'function') {
    api.sendTransportTasks(task.fromUid);
    api.sendTransportTasks(task.toUid);
  }
}

function completeTradeTask(task) {
  const npcTouched = new Set();
  deliverPart(task.giveEscrow, task.toUid, npcTouched);
  deliverPart(task.wantEscrow, task.fromUid, npcTouched);
  if (state.tradeTasks) state.tradeTasks.delete(task.id);
  finishTradeBooks(task, npcTouched);
  const from = api.relationProfile(task.fromUid);
  const to = api.relationProfile(task.toUid);
  const fromName = from ? from.name : (task.fromName || '玩家');
  const toName = to ? to.name : (task.toName || '玩家');
  const textFrom = `交易交付完成：你给出 ${tradeTextOf(task.give)}，获得 ${tradeTextOf(task.want)}`;
  const textTo = `交易交付完成：你给出 ${tradeTextOf(task.want)}，获得 ${tradeTextOf(task.give)}`;
  const fromOnline = state.players.get(task.fromUid);
  const toOnline = state.players.get(task.toUid);
  if (fromOnline) send(fromOnline.ws, { t: 'trade-result', ok: true, action: 'deliver', text: textFrom });
  if (toOnline) send(toOnline.ws, { t: 'trade-result', ok: true, action: 'deliver', text: textTo });
  api.sendTo(api.roundPlayerList(), {
    t: 'sys',
    text: `${fromName} 与 ${toName} 的交易已交付：${tradeTextOf(task.give)} ⇄ ${tradeTextOf(task.want)}`,
  });
  notifyTradeLists(task);
  api.saveRoundSnapshotNow();
}

function settleTradeTasks() {
  if (state.phase !== 'playing' || !state.tradeTasks) return;
  const now = Date.now();
  for (const task of [...state.tradeTasks.values()]) {
    if (!task || now < Number(task.finishAt)) continue;
    completeTradeTask(task);
  }
}
function acceptTrade(p, msg) {
  const found = findTradeFor(p, msg.tradeId);
  if (found.error) return send(p.ws, { t: 'trade-result', ok: false, action: 'accept', text: found.error });
  const offer = found.offer;
  const fromOnline = state.players.get(offer.fromUid);
  if (!fromOnline) return send(p.ws, { t: 'trade-result', ok: false, action: 'accept', text: '发起方当前不在线，无法完成交易' });
  const error = validateTradeParts(offer.fromUid, offer.toUid, offer.give, offer.want, { checkFrom: true, checkTo: true });
  if (error) return send(p.ws, { t: 'trade-result', ok: false, action: 'accept', text: error });

  const giveEscrow = escrowPart(offer.fromUid, offer.give);
  if (!giveEscrow) return send(p.ws, { t: 'trade-result', ok: false, action: 'accept', text: '发起方的提供物已经不够' });
  const wantEscrow = escrowPart(offer.toUid, offer.want);
  if (!wantEscrow) {
    refundPart(offer.fromUid, giveEscrow);
    return send(p.ws, { t: 'trade-result', ok: false, action: 'accept', text: '你的提供物已经不够' });
  }
  state.tradeOffers.delete(offer.id);
  for (const escrow of [giveEscrow, wantEscrow]) {
    if (escrow && escrow.kind === 'captive') {
      api.dropFamilyLink(escrow.fromUid, escrow.captiveId);
      api.dropBreedCount(escrow.fromUid, escrow.captiveId);
    }
  }
  const from = api.relationProfile(offer.fromUid);
  const to = api.relationProfile(offer.toUid);
  const task = {
    id: `TR-${state.nextTradeTaskId++}`,
    fromUid: offer.fromUid,
    toUid: offer.toUid,
    fromName: from ? from.name : '玩家',
    toName: to ? to.name : '玩家',
    give: offer.give,
    want: offer.want,
    giveEscrow,
    wantEscrow,
  };
  const ms = tradeDeliveryMs();
  if (ms <= 0) {
    completeTradeTask(task);
    return;
  }
  const now = Date.now();
  task.cycleMs = ms;
  task.startedAt = now;
  task.finishAt = now + ms;
  state.tradeTasks.set(task.id, task);
  const seconds = Math.max(1, Math.ceil(ms / 1000));
  const held = `交易已达成。服务器已收下双方提供物，${seconds} 秒后交给对方，双方不能取消`;
  send(fromOnline.ws, { t: 'trade-result', ok: true, action: 'accept', text: held });
  send(p.ws, { t: 'trade-result', ok: true, action: 'accept', text: held });
  api.sendTo(api.roundPlayerList(), {
    t: 'sys',
    text: `${task.fromName} 与 ${task.toName} 达成交易：${tradeTextOf(offer.give)} ⇄ ${tradeTextOf(offer.want)}，${seconds} 秒后交付`,
  });
  if (offer.give.key === 'premium' || offer.want.key === 'premium') {
    api.saveAccounts();
    api.sendPremiumNow(offer.fromUid);
    api.sendPremiumNow(offer.toUid);
  }
  if (offer.give.key === 'captive' || offer.want.key === 'captive') {
    api.refreshNpcEconomy(new Set([offer.fromUid, offer.toUid]));
  } else api.broadcastResources();
  notifyTradeLists(task);
  api.saveRoundSnapshotNow();
}

function rejectTrade(p, msg) {
  const found = findTradeFor(p, msg.tradeId);
  if (found.error) return send(p.ws, { t: 'trade-result', ok: false, action: 'reject', text: found.error });
  const offer = found.offer;
  state.tradeOffers.delete(offer.id);
  const from = api.relationProfile(offer.fromUid);
  const fromOnline = state.players.get(offer.fromUid);
  if (fromOnline) send(fromOnline.ws, { t: 'toast', text: `${p.name} 拒绝了你的交易请求` });
  send(p.ws, { t: 'trade-result', ok: true, action: 'reject', text: '已拒绝该交易' });
  return;
}

function ignoreTrade(p, msg) {
  const found = findTradeFor(p, msg.tradeId);
  if (found.error) return send(p.ws, { t: 'trade-result', ok: false, action: 'ignore', text: found.error });
  // 忽略是静默取消：只清掉请求，不通知发起方
  state.tradeOffers.delete(found.offer.id);
  send(p.ws, { t: 'trade-result', ok: true, action: 'ignore', text: '已忽略该交易' });
}

function counterTrade(p, msg) {
  const found = findTradeFor(p, msg.tradeId);
  if (found.error) return send(p.ws, { t: 'trade-result', ok: false, action: 'counter', text: found.error });
  const old = found.offer;
  const give = parseTradePart(msg.give);
  const want = parseTradePart(msg.want);
  const error = validateTradeParts(p.uid, old.fromUid, give, want, { checkFrom: true, checkTo: false });
  if (error) return send(p.ws, { t: 'trade-result', ok: false, action: 'counter', text: error });

  const target = state.players.get(old.fromUid);
  if (!target) return send(p.ws, { t: 'trade-result', ok: false, action: 'counter', text: '对方当前不在线，无法还价' });
  state.tradeOffers.delete(old.id);
  const id = `T-${state.nextTradeOfferId++}`;
  const offer = {
    id,
    fromUid: p.uid,
    toUid: old.fromUid,
    give,
    want,
    createdAt: Date.now(),
    expiresAt: 0,
  };
  state.tradeOffers.set(id, offer);
  sendTradeOffer(offer);
  send(p.ws, {
    t: 'trade-result',
    ok: true,
    action: 'counter',
    text: `已还价：你提供 ${tradeTextOf(give)}，希望获得 ${tradeTextOf(want)}，等待对方回应`,
  });
}

/* BEGIN API */
Object.assign(api, {
  tradeKindOf,
  tradeAmountOf,
  tradeBalanceOf,
  tradeSpend,
  tradeGain,
  tradeTextOf,
  parseTradePart,
  tradeCaptiveName,
  describeCaptiveHold,
  receiveCaptiveError,
  sendTradeOffer,
  validateTradeParts,
  clearPairTrades,
  createTrade,
  findTradeFor,
  transferTradedCaptive,
  tradeTasksFor,
  settleTradeTasks,
  acceptTrade,
  rejectTrade,
  ignoreTrade,
  counterTrade,
  onTradeCreate,
  onTradeCaptives,
  onTradeAccept,
  onTradeReject,
  onTradeIgnore,
  onTradeCounter,
  handleHttp,
});
/* END API */

function onTradeCreate(p, msg) {
  return createTrade(p, msg, msg.toId);
}

function onTradeCaptives(p, msg) {
  const target = api.roundPlayerByPublicId(String(msg.toId || ''));
  const captives = target && target.uid !== p.uid
    ? api.captiveViewFor(target.uid).map((row) => ({
      id: row.id,
      name: row.name,
      ownerName: row.ownerName,
      gender: row.gender,
      politics: row.politics,
      commerce: row.commerce,
      military: row.military,
    }))
    : [];
  return send(p.ws, { t: 'trade-captives', toId: target ? target.id : String(msg.toId || ''), captives });
}

function onTradeAccept(p, msg) {
  return acceptTrade(p, msg);
}

function onTradeReject(p, msg) {
  return rejectTrade(p, msg);
}

function onTradeIgnore(p, msg) {
  return ignoreTrade(p, msg);
}

function onTradeCounter(p, msg) {
  return counterTrade(p, msg);
}

export const wsHandlers = {
  'trade-create': onTradeCreate,
  'trade-captives': onTradeCaptives,
  'trade-accept': onTradeAccept,
  'trade-reject': onTradeReject,
  'trade-ignore': onTradeIgnore,
  'trade-counter': onTradeCounter,
};
export const httpClaims = [];
export function handleHttp(_req, _res, _url) {
  return false;
}
