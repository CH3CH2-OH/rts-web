import {
  api, state, send, broadcast, inRoom, forEachRoom, currentRoom, currentRoomId,
  rooms, roomDrafts, sessions, sendJson, readJsonBody, roomContext, gate, publishBinding,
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
import { defaultDrawRates, pickWeightedId } from '../drawRates.js';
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

const storedNpcPack = unpackNpcStore(dbLoadNpcs());

const storedNpcs = normalizeNpcCatalog(storedNpcPack && storedNpcPack.npcs);

const storedList = storedNpcs.ok && storedNpcs.list.length ? storedNpcs.list : [];

let npcCatalog = adoptPortraitCatalog(storedList);

let npcRules = {
  breedDays: storedNpcPack ? storedNpcPack.breedDays : DEFAULT_BREED_DAYS,
  growthDays: storedNpcPack ? storedNpcPack.growthDays : DEFAULT_GROWTH_DAYS,
  breedLimit: storedNpcPack ? storedNpcPack.breedLimit : DEFAULT_BREED_LIMIT,
  drawCost: storedNpcPack ? storedNpcPack.drawCost : emptyActionCost(),
};

if (
  !storedNpcs.ok
  || !storedNpcs.list.length
  || Array.isArray(dbLoadNpcs())
  || npcCatalog.length !== storedList.length
  || npcCatalog.some((npc, index) => {
    const prev = storedList[index];
    return !prev || prev.id !== npc.id || prev.name !== npc.name || (prev.portrait || '') !== (npc.portrait || '');
  })
) {
  dbSaveNpcs(packNpcStore(npcCatalog, npcRules));
}

publishBinding('npcCatalog', () => npcCatalog, (value) => { npcCatalog = value; });
publishBinding('npcRules', () => npcRules, (value) => { npcRules = value; });

function copyMissingNpcProgress(target) {
  if (!target || typeof target !== 'object') return false;
  let changed = false;
  if (target.npcBreedDays === undefined) {
    target.npcBreedDays = npcRules.breedDays;
    changed = true;
  }
  if (target.npcGrowthDays === undefined) {
    target.npcGrowthDays = npcRules.growthDays;
    changed = true;
  }
  if (target.npcBreedLimit === undefined) {
    target.npcBreedLimit = npcRules.breedLimit;
    changed = true;
  }
  if (target.npcDrawCost === undefined) {
    target.npcDrawCost = clampActionCost(npcRules.drawCost);
    changed = true;
  }
  return changed;
}

function overlayLegacyNpcProgress(raw, fallbackRaw, target) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const fallback = fallbackRaw && typeof fallbackRaw === 'object' ? fallbackRaw : {};
  let changed = false;
  const take = (key, value) => {
    if (source[key] !== undefined || fallback[key] !== undefined) return;
    target[key] = value;
    changed = true;
  };
  take('npcBreedDays', npcRules.breedDays);
  take('npcGrowthDays', npcRules.growthDays);
  take('npcBreedLimit', npcRules.breedLimit);
  take('npcDrawCost', clampActionCost(npcRules.drawCost));
  return changed;
}

function rollTraitValue() {
  return Math.floor(Math.random() * 21);
}

function normalizeTraits(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const clamp = (value) => {
    const n = Math.round(Number(value));
    if (!Number.isFinite(n)) return null;
    return Math.max(0, Math.min(20, n));
  };
  const politics = clamp(raw.politics);
  const commerce = clamp(raw.commerce);
  const military = clamp(raw.military);
  if (politics === null || commerce === null || military === null) return null;
  return { politics, commerce, military };
}

function selectedLordOf(uid) {
  const id = Number(uid);
  const profile = state.roundProfiles.get(id);
  const live = state.players.get(id);
  const room = currentRoom();
  const matchRoom = room && (room.origin === 'match' || room.origin === 'ranked');
  const lordId = Number(profile && profile.lordId)
    || Number(live && live.lordId)
    || (matchRoom ? 0 : (typeof api.lordPickOf === 'function' ? api.lordPickOf(id) : 0));
  return typeof api.lordPublicOf === 'function' ? api.lordPublicOf(lordId) : null;
}

function binaryGender(raw) {
  const text = String(raw || '');
  if (text.includes('女') || text === 'female') return 'female';
  if (text.includes('男') || text === 'male') return 'male';
  return '';
}

function lordBreedGender(uid) {
  const lord = selectedLordOf(uid);
  return binaryGender(lord && lord.gender);
}

function assignPlayerTraits(uid) {
  const lord = selectedLordOf(uid);
  const traits = (lord && api.normalizeTraits(lord)) || {
    politics: rollTraitValue(),
    commerce: rollTraitValue(),
    military: rollTraitValue(),
  };
  state.playerTraits.set(uid, traits);
  return traits;
}

function applyAccountGender(uid, gender) {
  const id = Number(uid);
  const clean = gender === 'male' || gender === 'female' ? gender : '';
  const current = state.playerGender.get(id) || '';
  if (current === clean) return false;
  if (clean) state.playerGender.set(id, clean);
  else state.playerGender.delete(id);
  return true;
}

function ensurePlayerGenders() {
  // 玩家账号不再使用性别，对局不再从账号同步。
  return false;
}

function clearNpcRound() {
  state.npcCards = [];
  state.npcAvailable = [];
  state.npcPending = new Map();
  state.npcOwned = new Map();
  state.npcPosts = new Map();
  state.npcOffices = new Map();
  state.npcCaptives = new Map();
  state.npcRansoms = new Map();
  state.captiveNotices = new Map();
  state.playerGender = new Map();
  state.npcMarried = new Map();
  state.npcBreed = new Map();
  state.npcBreedCounts = new Map();
  state.offspring = new Map();
  state.kinshipOffers = new Map();
  state.kinshipLinks = [];
  state.nextKinshipId = 1;
}

const CITY_OFFICES = {
  taishou: { name: '太守', stats: ['politics', 'commerce', 'military'] },
  sinong: { name: '司农', stats: ['politics'] },
  sishang: { name: '司商', stats: ['commerce'] },
  xiaowei: { name: '校尉', stats: ['military'] },
};

function initNpcRound() {
  state.npcCards = npcCatalog.map((npc) => publicNpc(npc));
  state.npcAvailable = state.npcCards.map((npc) => npc.id);
  state.npcPending = new Map();
  state.npcOwned = new Map();
  state.npcPosts = new Map();
  state.npcOffices = new Map();
  state.npcCaptives = new Map();
  state.npcRansoms = new Map();
  state.captiveNotices = new Map();
  state.playerGender = new Map();
  state.npcMarried = new Map();
  state.npcBreed = new Map();
  state.npcBreedCounts = new Map();
  state.offspring = new Map();
  state.kinshipOffers = new Map();
  state.kinshipLinks = [];
  state.nextKinshipId = 1;
  ensurePlayerGenders();
}

function emptyNpcState() {
  return {
    t: 'npc-state',
    poolLeft: 0,
    pending: [],
    owned: [],
    children: [],
    gender: '',
    maxOwned: familyMax(),
    postLimit: npcPostLimit(),
    maxCaptives: captiveMax(),
    familyUsed: 0,
    breedDays: npcBreedDaysOf(),
    growthDays: npcGrowthDaysOf(),
    breedLimit: npcBreedLimitOf(),
    drawCost: npcDrawCostOf(),
    marryCost: api.costObjectOf(api.cfg().npcMarryCost),
    divorceCost: api.costObjectOf(api.cfg().npcDivorceCost),
    breedCost: api.costObjectOf(api.cfg().npcBreedCost),
    day: 0,
    dayStartedAt: 0,
    daySeconds: api.cfg().daySeconds,
    captives: [],
  };
}

function npcById(id) {
  return (state.npcCards || []).find((npc) => npc && npc.id === id) || null;
}

function npcListFor(uid, bag) {
  const ids = bag.get(Number(uid)) || [];
  return ids.map((id) => publicNpc(npcById(id))).filter(Boolean);
}

function familyKids(uid) {
  return state.offspring.get(Number(uid)) || [];
}

function familySize(uid) {
  const owned = (state.npcOwned.get(Number(uid)) || []).length;
  const raised = familyKids(uid).filter((child) => child.phase === 'growing' || child.phase === 'grown').length;
  return owned + raised;
}

function ruleLimit(key, fallback, min, max) {
  const room = currentRoom();
  const raw = room && room.fixed ? room.fixed[key] : undefined;
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function familyMax() {
  return ruleLimit('familyMax', NPC_OWN_MAX, 1, 99);
}

function npcPostLimit() {
  return ruleLimit('npcPostLimit', 3, 0, 99);
}

function npcPostCount(cityId, exceptId) {
  let count = 0;
  const skip = String(exceptId || '');
  for (const [cardId, posted] of state.npcPosts || []) {
    if (String(posted) !== String(cityId)) continue;
    if (skip && String(cardId) === skip) continue;
    count += 1;
  }
  return count;
}

function npcPostBlocked(cityId, exceptId) {
  return npcPostCount(cityId, exceptId) >= npcPostLimit();
}

function captiveMax() {
  return ruleLimit('captiveMax', 12, 0, 99);
}

function npcBreedDaysOf() {
  const raw = api.cfg().npcBreedDays;
  return clampProgressDays(raw === undefined || raw === null || raw === '' ? npcRules.breedDays : raw, DEFAULT_BREED_DAYS);
}

function npcGrowthDaysOf() {
  const raw = api.cfg().npcGrowthDays;
  return clampProgressDays(raw === undefined || raw === null || raw === '' ? npcRules.growthDays : raw, DEFAULT_GROWTH_DAYS);
}

function npcBreedLimitOf() {
  const raw = api.cfg().npcBreedLimit;
  return clampBreedLimit(raw === undefined || raw === null || raw === '' ? npcRules.breedLimit : raw, DEFAULT_BREED_LIMIT);
}

function npcDrawCostOf() {
  const raw = api.cfg().npcDrawCost;
  return clampActionCost(raw === undefined ? npcRules.drawCost : raw);
}

function captiveCountOf(uid) {
  let count = 0;
  if (!state.npcCaptives) return 0;
  for (const info of state.npcCaptives.values()) {
    if (info && Number(info.holderUid) === Number(uid)) count += 1;
  }
  return count;
}

function marriedBag(uid) {
  return state.npcMarried.get(Number(uid)) || {};
}

function breedBag(uid) {
  return state.npcBreed.get(Number(uid)) || {};
}

function breedCountBag(uid) {
  return (state.npcBreedCounts && state.npcBreedCounts.get(Number(uid))) || {};
}

function breedCountOf(uid, id) {
  return Math.max(0, Math.round(Number(breedCountBag(uid)[id]) || 0));
}

function addBreedCount(uid, id) {
  const next = { ...breedCountBag(uid), [id]: breedCountOf(uid, id) + 1 };
  state.npcBreedCounts.set(Number(uid), next);
}

function dropBreedCount(uid, id) {
  const next = { ...breedCountBag(uid) };
  delete next[id];
  if (Object.keys(next).length) state.npcBreedCounts.set(Number(uid), next);
  else state.npcBreedCounts.delete(Number(uid));
}

function ownedNpcView(uid) {
  const married = marriedBag(uid);
  const breed = breedBag(uid);
  return npcListFor(uid, state.npcOwned).map((npc) => ({
    ...npc,
    kind: 'npc',
    married: !!married[npc.id],
    breedStart: Number(breed[npc.id]) || 0,
    breedCount: breedCountOf(uid, npc.id),
    post: postView(uid, npc.id),
    ...allianceNote(uid, npc.id),
  }));
}

function childView(uid) {
  const married = marriedBag(uid);
  const breed = breedBag(uid);
  return familyKids(uid).map((child) => ({
    id: child.id,
    kind: 'child',
    name: child.name || '',
    gender: child.gender,
    quality: child.quality,
    politics: child.politics,
    commerce: child.commerce,
    military: child.military,
    portrait: assignChildPortrait(child),
    relation: child.relation || (child.gender === 'male' ? '儿子' : '女儿'),
    phase: child.phase,
    parentId: child.parentId || '',
    growStart: Number(child.growStart) || 0,
    married: !!married[child.id],
    breedStart: Number(breed[child.id]) || 0,
    breedCount: breedCountOf(uid, child.id),
    post: postView(uid, child.id),
    ...allianceNote(uid, child.id),
  }));
}

function familyCardOf(uid, id) {
  const owned = state.npcOwned.get(Number(uid)) || [];
  if (owned.includes(id)) {
    const npc = npcById(id);
    return npc ? { ...npc, kind: 'npc', phase: 'grown' } : null;
  }
  const child = familyKids(uid).find((item) => item.id === id);
  return child ? { ...child, kind: 'child' } : null;
}

function dropFamilyLink(uid, id) {
  const married = { ...marriedBag(uid) };
  const breed = { ...breedBag(uid) };
  delete married[id];
  delete breed[id];
  if (Object.keys(married).length) state.npcMarried.set(Number(uid), married);
  else state.npcMarried.delete(Number(uid));
  if (Object.keys(breed).length) state.npcBreed.set(Number(uid), breed);
  else state.npcBreed.delete(Number(uid));
  clearKinshipForCard(id);
}

function traitShares(stats) {
  const politics = Math.max(0, Number(stats && stats.politics) || 0);
  const commerce = Math.max(0, Number(stats && stats.commerce) || 0);
  const military = Math.max(0, Number(stats && stats.military) || 0);
  const sum = politics + commerce + military;
  if (sum <= 0) return { politics: 1 / 3, commerce: 1 / 3, military: 1 / 3 };
  return { politics: politics / sum, commerce: commerce / sum, military: military / sum };
}

function traitShareDistance(left, right) {
  const a = traitShares(left);
  const b = traitShares(right);
  return Math.abs(a.politics - b.politics) + Math.abs(a.commerce - b.commerce) + Math.abs(a.military - b.military);
}

function pruneKinshipOffers() {
  const now = Date.now();
  for (const [id, offer] of state.kinshipOffers || []) {
    if (!offer || offer.expiresAt <= now) state.kinshipOffers.delete(id);
  }
}

function kinshipOfferOfCard(cardId) {
  pruneKinshipOffers();
  for (const offer of state.kinshipOffers.values()) {
    if (offer && offer.cardId === cardId) return offer;
  }
  return null;
}

function kinshipLinkOfCard(cardId) {
  return (state.kinshipLinks || []).find((link) => link && (
    (link.a && link.a.kind === 'npc' && link.a.id === cardId)
    || (link.b && link.b.kind === 'npc' && link.b.id === cardId)
  )) || null;
}

function kinshipSideStats(side) {
  if (!side) return { politics: 10, commerce: 10, military: 10 };
  if (side.kind === 'player') return api.playerTraitsOf(side.uid);
  const owner = familyOwnerOf(side.id);
  const card = owner ? familyCardOf(owner, side.id) : null;
  if (!card) return api.playerTraitsOf(side.uid);
  return { politics: card.politics, commerce: card.commerce, military: card.military };
}

function kinshipSideGender(side) {
  if (!side) return '';
  if (side.kind === 'player') return lordBreedGender(side.uid);
  const owner = familyOwnerOf(side.id);
  const card = owner ? familyCardOf(owner, side.id) : null;
  return card && (card.gender === 'male' || card.gender === 'female') ? card.gender : '';
}

function kinshipSideLabel(side) {
  if (!side) return '对方';
  const profile = api.relationProfile(side.uid);
  const who = profile ? profile.name : '对方';
  if (side.kind === 'player') return who;
  const owner = familyOwnerOf(side.id);
  const card = owner ? familyCardOf(owner, side.id) : null;
  return `${who} 的 ${card && card.name ? card.name : 'NPC'}`;
}

function markNpcMarried(uid, cardId) {
  if (!uid || !cardId) return;
  const married = { ...marriedBag(uid), [cardId]: true };
  state.npcMarried.set(Number(uid), married);
}

function unmarkNpcMarried(uid, cardId) {
  if (!uid || !cardId) return;
  const married = { ...marriedBag(uid) };
  delete married[cardId];
  if (Object.keys(married).length) state.npcMarried.set(Number(uid), married);
  else state.npcMarried.delete(Number(uid));
}

function clearKinshipForCard(cardId) {
  const id = String(cardId || '');
  if (!id || !state.kinshipOffers) return;
  for (const [offerId, offer] of [...state.kinshipOffers]) {
    if (offer && offer.cardId === id) state.kinshipOffers.delete(offerId);
  }
  const links = state.kinshipLinks || [];
  const kept = [];
  for (const link of links) {
    const hitA = link && link.a && link.a.kind === 'npc' && link.a.id === id;
    const hitB = link && link.b && link.b.kind === 'npc' && link.b.id === id;
    if (!hitA && !hitB) {
      kept.push(link);
      continue;
    }
    const other = hitA ? link.b : link.a;
    if (other && other.kind === 'npc') unmarkNpcMarried(familyOwnerOf(other.id) || other.uid, other.id);
  }
  state.kinshipLinks = kept;
}

function allianceNote(uid, cardId) {
  const offer = kinshipOfferOfCard(cardId);
  if (offer) {
    const otherUid = Number(offer.fromUid) === Number(uid) ? offer.toUid : offer.fromUid;
    const other = api.relationProfile(otherUid);
    return { alliance: 'pending', allianceWith: other ? other.name : '对方' };
  }
  const link = kinshipLinkOfCard(cardId);
  if (!link) return { alliance: '', allianceWith: '' };
  const mine = link.a && link.a.kind === 'npc' && link.a.id === cardId ? link.a : link.b;
  const other = mine === link.a ? link.b : link.a;
  return { alliance: 'linked', allianceWith: kinshipSideLabel(other), allianceGender: kinshipSideGender(other) };
}

function incomingKinshipView(uid) {
  pruneKinshipOffers();
  for (const offer of state.kinshipOffers.values()) {
    if (!offer || Number(offer.toUid) !== Number(uid)) continue;
    const from = api.relationProfile(offer.fromUid);
    const card = familyCardOf(offer.fromUid, offer.cardId);
    if (!from || !card) continue;
    return {
      offerId: offer.id,
      fromId: from.id,
      fromName: from.name,
      npc: {
        id: card.id,
        name: card.name || 'NPC',
        gender: card.gender || '',
        quality: card.quality || '',
        politics: card.politics,
        commerce: card.commerce,
        military: card.military,
      },
    };
  }
  return null;
}

function kinshipBusyText(cardId) {
  if (kinshipOfferOfCard(cardId)) return '这名成员正在联姻，还不能派遣、放弃或结婚';
  return '';
}

function playerKinshipLink(uid) {
  return (state.kinshipLinks || []).find((link) => link && (
    (link.a && link.a.kind === 'player' && Number(link.a.uid) === Number(uid))
    || (link.b && link.b.kind === 'player' && Number(link.b.uid) === Number(uid))
  )) || null;
}

function proposeKinship(p, msg) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: '只能在对局中联姻' });
  }
  const target = api.roundPlayerByPublicId(msg.to);
  if (!target || Number(target.uid) === Number(p.uid)) {
    return send(p.ws, { t: 'toast', text: '请选择另一名玩家' });
  }
  if (!state.roundPlayers.has(target.uid)) return send(p.ws, { t: 'toast', text: '对方不在本局' });
  const id = String(msg.npcId || '');
  const card = familyCardOf(p.uid, id);
  if (!card || card.phase === 'growing' || card.phase === 'pending') {
    return send(p.ws, { t: 'toast', text: '这名家族成员现在不能联姻' });
  }
  if (card.gender !== 'male' && card.gender !== 'female') return send(p.ws, { t: 'toast', text: '这名成员没有性别' });
  if (marriedBag(p.uid)[id] || kinshipLinkOfCard(id)) return send(p.ws, { t: 'toast', text: '已经结婚或联姻' });
  const busy = kinshipBusyText(id);
  if (busy) return send(p.ws, { t: 'toast', text: '这名成员已经在联姻中' });
  const offerId = `K-${state.nextKinshipId++}`;
  const offer = {
    id: offerId,
    fromUid: p.uid,
    toUid: target.uid,
    cardId: id,
    expiresAt: Date.now() + 10 * 60 * 1000,
  };
  state.kinshipOffers.set(offerId, offer);
  const view = incomingKinshipView(target.uid);
  send(p.ws, { t: 'toast', text: `已向 ${target.name} 发起联姻，等待对方选择` });
  if (target.ws && view) send(target.ws, { t: 'kinship-offer', ...view });
  broadcastNpcState();
  api.saveRoundSnapshotNow();
}

function rejectKinship(p, msg) {
  const offer = state.kinshipOffers.get(String(msg.offerId || ''));
  if (!offer || Number(offer.toUid) !== Number(p.uid)) {
    return send(p.ws, { t: 'toast', text: '没有这条联姻' });
  }
  state.kinshipOffers.delete(offer.id);
  api.notifyUid(offer.fromUid, { t: 'toast', text: `${p.name} 拒绝了联姻` });
  broadcastNpcState();
  api.saveRoundSnapshotNow();
  send(p.ws, { t: 'toast', text: '已拒绝联姻' });
}

function acceptKinship(p, msg) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: '只能在对局中联姻' });
  }
  const offer = state.kinshipOffers.get(String(msg.offerId || ''));
  if (!offer || Number(offer.toUid) !== Number(p.uid)) {
    return send(p.ws, { t: 'toast', text: '没有这条联姻' });
  }
  const fromCard = familyCardOf(offer.fromUid, offer.cardId);
  if (!fromCard) {
    state.kinshipOffers.delete(offer.id);
    return send(p.ws, { t: 'toast', text: '对方的家族成员已经不在' });
  }
  const kind = msg.kind === 'player' ? 'player' : 'npc';
  let side = null;
  if (kind === 'player') {
    const gender = state.playerGender.get(Number(p.uid));
    if (gender !== 'male' && gender !== 'female') return send(p.ws, { t: 'toast', text: '性别尚未分配' });
    if (gender === fromCard.gender) return send(p.ws, { t: 'toast', text: '同性不能联姻' });
    if (playerKinshipLink(p.uid)) return send(p.ws, { t: 'toast', text: '你已经有联姻' });
    side = { uid: p.uid, kind: 'player', id: '' };
  } else {
    const id = String(msg.id || '');
    const card = familyCardOf(p.uid, id);
    if (!card || card.phase === 'growing' || card.phase === 'pending') {
      return send(p.ws, { t: 'toast', text: '这名家族成员现在不能联姻' });
    }
    if (card.gender !== 'male' && card.gender !== 'female') return send(p.ws, { t: 'toast', text: '这名成员没有性别' });
    if (card.gender === fromCard.gender) return send(p.ws, { t: 'toast', text: '同性不能联姻' });
    if (marriedBag(p.uid)[id] || kinshipLinkOfCard(id) || kinshipOfferOfCard(id)) {
      return send(p.ws, { t: 'toast', text: '这名成员已经结婚或正在联姻' });
    }
    side = { uid: p.uid, kind: 'npc', id };
    markNpcMarried(p.uid, id);
  }
  markNpcMarried(offer.fromUid, offer.cardId);
  state.kinshipLinks.push({
    id: offer.id,
    fromUid: offer.fromUid,
    toUid: p.uid,
    a: { uid: offer.fromUid, kind: 'npc', id: offer.cardId },
    b: side,
  });
  state.kinshipOffers.delete(offer.id);
  const from = api.relationProfile(offer.fromUid);
  send(p.ws, { t: 'toast', text: `已与 ${from ? from.name : '对方'} 结成联姻` });
  api.notifyUid(offer.fromUid, { t: 'toast', text: `${p.name} 同意联姻` });
  broadcastNpcState();
  api.saveRoundSnapshotNow();
}

function giveOffspring(uid, child) {
  const kids = familyKids(uid).slice();
  kids.push(child);
  state.offspring.set(Number(uid), kids);
}

function breedGenderToast(uid, card) {
  const mine = lordBreedGender(uid);
  if (mine !== 'male' && mine !== 'female') return '主公还没有性别';
  if (!canBreedWith(uid, card)) return '同性不能繁衍';
  return '';
}

function canBreedWith(uid, card) {
  const mine = lordBreedGender(uid);
  if (mine !== 'male' && mine !== 'female') return false;
  if (!card || (card.gender !== 'male' && card.gender !== 'female')) return false;
  if (card.phase === 'growing' || card.phase === 'pending') return false;
  return mine !== card.gender;
}

function settleFamilyProgress() {
  const breedDays = npcBreedDaysOf();
  const growthDays = npcGrowthDaysOf();
  let changed = false;
  for (const uid of state.roundPlayers) {
    const breed = { ...breedBag(uid) };
    const kids = familyKids(uid).slice();
    for (const [cardId, start] of Object.entries(breed)) {
      if (state.day - Number(start) < breedDays) continue;
      delete breed[cardId];
      const parent = familyCardOf(uid, cardId) || captiveParentOf(uid, cardId);
      if (!parent) {
        changed = true;
        continue;
      }
      const link = kinshipLinkOfCard(cardId);
      const other = link && link.a && link.a.id === cardId ? link.b : link && link.b && link.b.id === cardId ? link.a : null;
      const otherStats = other ? kinshipSideStats(other) : api.playerTraitsOf(uid);
      const rolled = rollOffspring(parent, otherStats);
      const parentStats = { politics: parent.politics, commerce: parent.commerce, military: parent.military };
      let holderUid = Number(uid);
      if (other) {
        const parentDistance = traitShareDistance(rolled, parentStats);
        const otherDistance = traitShareDistance(rolled, otherStats);
        if (otherDistance + 1e-9 < parentDistance) holderUid = Number(other.kind === 'player' ? other.uid : (familyOwnerOf(other.id) || other.uid));
        else if (Math.abs(parentDistance - otherDistance) <= 1e-9) holderUid = Number(link.fromUid) || Number(uid);
      }
      const childId = `child-${holderUid}-${state.day}-${Math.random().toString(36).slice(2, 8)}`;
      const child = {
        id: childId,
        parentId: cardId,
        name: '',
        phase: 'pending',
        growStart: 0,
        ...rolled,
      };
      if (holderUid === Number(uid)) kids.push(child);
      else giveOffspring(holderUid, child);
      if (parent.gender === 'female' && holderUid === Number(uid)) {
        const cityId = state.npcPosts.get(cardId) || '';
        if (cityId) state.npcPosts.set(childId, cityId);
      }
      changed = true;
      const profile = state.roundProfiles.get(uid);
      const holder = api.relationProfile(holderUid);
      console.log(`[家族] ${profile && profile.name ? profile.name : uid} 与 ${parent.name || cardId} 的后代归 ${holder && holder.name ? holder.name : holderUid}`);
    }
    if (Object.keys(breed).length) state.npcBreed.set(Number(uid), breed);
    else state.npcBreed.delete(Number(uid));
    for (const child of kids) {
      if (child.phase === 'growing' && state.day - Number(child.growStart) >= growthDays) {
        child.phase = 'grown';
        changed = true;
      }
    }
    if (kids.length) state.offspring.set(Number(uid), kids);
    else state.offspring.delete(Number(uid));
  }
  return changed;
}

function familyOwnerOf(cardId) {
  const id = String(cardId || '');
  if (!id) return 0;
  for (const [uid, ids] of state.npcOwned || []) {
    if (ids.includes(id)) return uid;
  }
  for (const [uid, kids] of state.offspring || []) {
    if ((kids || []).some((child) => child && child.id === id)) return uid;
  }
  return 0;
}

function lootNpcRow(card, ownerUid) {
  const owner = api.relationProfile(ownerUid);
  const cityId = state.npcPosts && state.npcPosts.get(card.id) || '';
  const city = cityId ? api.mapCities().find((item) => item && item.id === cityId) : null;
  return {
    id: card.id,
    name: card.name || (card.phase === 'pending' ? '未命名后代' : 'NPC'),
    gender: card.gender === 'female' ? 'female' : card.gender === 'male' ? 'male' : '',
    quality: card.quality || 'N',
    politics: card.politics,
    commerce: card.commerce,
    military: card.military,
    phase: card.phase || 'grown',
    ownerUid,
    ownerName: owner ? owner.name : '',
    place: city ? city.name : '未派遣',
  };
}

function lootNpcsAt(cityId, attackerUid) {
  const wanted = String(cityId || '');
  const rows = [];
  const seen = new Set();
  if (!wanted) return rows;
  const holder = api.cityOwnerOf(wanted);
  const defenderUid = holder && holder.uid;
  const push = (card, ownerUid) => {
    if (!card || seen.has(card.id) || Number(ownerUid) === Number(attackerUid)) return;
    seen.add(card.id);
    rows.push(lootNpcRow(card, ownerUid));
  };
  if (state.npcPosts) {
    for (const [cardId, postedCity] of state.npcPosts) {
      if (postedCity !== wanted) continue;
      const ownerUid = familyOwnerOf(cardId);
      if (!ownerUid) continue;
      // 已经是俘虏的不进劫掠处置名单，战后按持有转移交给攻方
      if (defenderUid && api.postedWasCaptive(cardId, ownerUid, defenderUid)) continue;
      push(familyCardOf(ownerUid, cardId), ownerUid);
    }
  }
  if (!defenderUid || Number(defenderUid) === Number(attackerUid)) return rows;
  for (const cardId of state.npcOwned.get(Number(defenderUid)) || []) {
    if (state.npcPosts && state.npcPosts.get(cardId)) continue;
    push(familyCardOf(defenderUid, cardId), defenderUid);
  }
  for (const child of familyKids(defenderUid)) {
    if (!child || (state.npcPosts && state.npcPosts.get(child.id))) continue;
    push(child, defenderUid);
  }
  return rows;
}

function publicCaptiveCard(card) {
  return {
    id: card.id,
    name: card.name || 'NPC',
    gender: card.gender || '',
    quality: card.quality || 'N',
    politics: card.politics ?? 0,
    commerce: card.commerce ?? 0,
    military: card.military ?? 0,
    place: card.place || '',
  };
}

function captiveNoticePayload(notice) {
  return {
    t: 'npc-captive-notice',
    captorName: notice.captorName || '攻方',
    cityName: notice.cityName || '城池',
    npcs: notice.npcs || [],
  };
}

function notifyCaptiveCards(ownerUid, captorName, cityName, cards) {
  const rows = (cards || []).filter((card) => card && card.id).map(publicCaptiveCard);
  const uid = Number(ownerUid);
  if (!uid || !rows.length) return;
  if (!state.captiveNotices) state.captiveNotices = new Map();
  const label = captorName || '攻方';
  const where = cityName || '城池';
  const prev = state.captiveNotices.get(uid);
  const same = prev && prev.captorName === label && prev.cityName === where;
  const notice = same
    ? prev
    : { captorName: label, cityName: where, npcs: prev && prev.npcs ? prev.npcs.slice() : [] };
  const seen = new Set(notice.npcs.map((npc) => npc.id));
  for (const row of rows) {
    if (!seen.has(row.id)) notice.npcs.push(row);
  }
  state.captiveNotices.set(uid, notice);
  const online = state.players.get(uid);
  if (online && online.ws) send(online.ws, captiveNoticePayload(notice));
}

function flushCaptiveNotices(uid) {
  if (!state.captiveNotices) return;
  const notice = state.captiveNotices.get(Number(uid));
  if (!notice || !notice.npcs) return;
  notice.npcs = notice.npcs.filter((npc) => {
    const captive = state.npcCaptives && state.npcCaptives.get(npc.id);
    return captive && Number(captive.ownerUid) === Number(uid);
  });
  if (!notice.npcs.length) {
    state.captiveNotices.delete(Number(uid));
    return;
  }
  const online = state.players.get(uid);
  if (online && online.ws) send(online.ws, captiveNoticePayload(notice));
}

function dismissCaptiveNotice(p) {
  if (state.captiveNotices) state.captiveNotices.delete(Number(p.uid));
}

function publicLootNpcs(rows) {
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    gender: row.gender,
    quality: row.quality,
    politics: row.politics,
    commerce: row.commerce,
    military: row.military,
    phase: row.phase,
    ownerName: row.ownerName,
    place: row.place || '未派遣',
  }));
}

function executePostedNpc(cardId) {
  const ownerUid = familyOwnerOf(cardId);
  if (!ownerUid) return null;
  const card = familyCardOf(ownerUid, cardId);
  const owned = state.npcOwned.get(Number(ownerUid)) || [];
  if (owned.includes(cardId)) {
    const next = owned.filter((id) => id !== cardId);
    if (next.length) state.npcOwned.set(Number(ownerUid), next);
    else state.npcOwned.delete(Number(ownerUid));
  } else {
    const kids = familyKids(ownerUid).filter((child) => child.id !== cardId);
    if (kids.length) state.offspring.set(Number(ownerUid), kids);
    else state.offspring.delete(Number(ownerUid));
  }
  const pending = state.npcPending.get(Number(ownerUid)) || [];
  if (pending.includes(cardId)) {
    const nextPending = pending.filter((id) => id !== cardId);
    if (nextPending.length) state.npcPending.set(Number(ownerUid), nextPending);
    else state.npcPending.delete(Number(ownerUid));
  }
  state.npcAvailable = (state.npcAvailable || []).filter((id) => id !== cardId);
  state.npcCards = (state.npcCards || []).filter((card) => !card || card.id !== cardId);
  dropFamilyLink(ownerUid, cardId);
  dropBreedCount(ownerUid, cardId);
  clearNpcPost(cardId);
  return { ownerUid, name: card && card.name ? card.name : 'NPC' };
}

function dropNpcOffice(cardId) {
  if (state.npcOffices) state.npcOffices.delete(cardId);
}

function clearOfficeAt(cityId, office) {
  if (!state.npcOffices) return;
  for (const [cardId, row] of [...state.npcOffices]) {
    if (!row || row.cityId !== cityId || row.office !== office) continue;
    state.npcOffices.delete(cardId);
    if (state.npcPosts && state.npcPosts.get(cardId) === cityId && !(state.npcCaptives && state.npcCaptives.has(cardId))) {
      state.npcPosts.delete(cardId);
    }
  }
}

function immatureCard(cardId) {
  if (!state.offspring) return false;
  for (const kids of state.offspring.values()) {
    const child = (kids || []).find((item) => item && item.id === cardId);
    if (child) return child.phase === 'growing' || child.phase === 'pending';
  }
  return false;
}

/** 没有官职的成年 NPC 不留在城池里，回到玩家卡包。 */
function releaseUnofficedPosts() {
  if (!state.npcPosts || !state.npcPosts.size) return false;
  let changed = false;
  const uids = [];
  for (const [cardId, cityId] of [...state.npcPosts]) {
    const row = state.npcOffices && state.npcOffices.get(cardId);
    if (row && row.cityId === cityId && CITY_OFFICES[row.office]) continue;
    if (immatureCard(cardId) || (state.npcCaptives && state.npcCaptives.has(cardId))) continue;
    state.npcPosts.delete(cardId);
    if (row && row.cityId === cityId) state.npcOffices.delete(cardId);
    changed = true;
    const holder = cityId ? api.cityOwnerOf(cityId) : null;
    if (holder && holder.uid) uids.push(holder.uid);
  }
  if (!changed) return false;
  const seen = new Set();
  for (const uid of uids) {
    const key = Number(uid);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const online = state.players.get(key);
    if (online) online.dailyOutput = api.dailyProductionOf(online);
  }
  api.broadcastResources();
  api.saveRoundSnapshotNow();
  return true;
}

function cardOffice(cardId, cityId) {
  const row = state.npcOffices && state.npcOffices.get(cardId);
  if (!row || !CITY_OFFICES[row.office]) return '';
  if (cityId && row.cityId !== cityId) return '';
  const posted = state.npcPosts && state.npcPosts.get(cardId) || '';
  if (!posted || posted !== row.cityId) return '';
  return row.office;
}

function npcOfficeOf(cardId, cityId) {
  return cardOffice(cardId, cityId);
}

function npcOfficeName(office) {
  const spec = CITY_OFFICES[office];
  return spec ? spec.name : '';
}

function npcStatActive(cardId, cityId, stat) {
  const spec = CITY_OFFICES[cardOffice(cardId, cityId)];
  return !!(spec && spec.stats.includes(stat));
}

function postedCardsAt(cityId) {
  const wanted = String(cityId || '');
  if (!wanted || !state.npcPosts) return [];
  const list = [];
  for (const [cardId, postedCity] of state.npcPosts) {
    if (postedCity !== wanted) continue;
    const captive = state.npcCaptives && state.npcCaptives.get(cardId);
    // 俘虏只有留在持有者主城时属性才生效；派到副城后不影响产出、粮耗和招兵
    if (captive) {
      const mainId = mainCityIdOf(captive.holderUid);
      if (!mainId || postedCity !== mainId) continue;
    }
    const ownerUid = familyOwnerOf(cardId);
    const card = ownerUid ? familyCardOf(ownerUid, cardId) : null;
    if (!card || card.phase === 'growing' || card.phase === 'pending') continue;
    list.push(card);
  }
  return list;
}

function npcOutputFactor(cityId, stat, percentKey) {
  let factor = 1;
  for (const card of postedCardsAt(cityId)) {
    if (!npcStatActive(card.id, cityId, stat)) continue;
    factor *= 1 + api.traitDelta(card[stat], api.traitPointPercent(percentKey));
  }
  return factor;
}

function npcUpkeepFactor(cityId) {
  let factor = 1;
  for (const card of postedCardsAt(cityId)) {
    if (!npcStatActive(card.id, cityId, 'military')) continue;
    factor *= Math.max(0, 1 - api.traitDelta(card.military, api.traitPointPercent('traitMilitaryPercent')));
  }
  return factor;
}

function postTone(ownerUid, cityId) {
  const holder = api.cityOwnerOf(cityId);
  const holderUid = holder && holder.uid;
  if (!holderUid) return { tone: 'lost', holder: null };
  if (Number(holderUid) === Number(ownerUid)) return { tone: 'own', holder };
  if (Number(api.vassalLordOf(holderUid)) === Number(ownerUid)) return { tone: 'vassal', holder };
  return { tone: 'captive', holder };
}

function postView(uid, cardId) {
  const cityId = state.npcPosts && state.npcPosts.get(cardId) || '';
  if (!cityId) return { cityId: '', label: '未派遣', tone: 'none', isMain: false };
  const city = api.mapCities().find((item) => item && item.id === cityId);
  const { tone, holder } = postTone(uid, cityId);
  const mainId = mainCityIdOf(uid);
  return {
    cityId,
    cityName: city ? city.name : '城池',
    label: city ? city.name : '城池',
    tone,
    isMain: tone === 'own' && !!mainId && cityId === mainId,
    captorId: tone === 'captive' && holder ? holder.id : '',
    captorName: tone === 'captive' && holder ? holder.name : '',
    office: cardOffice(cardId, cityId),
    officeName: npcOfficeName(cardOffice(cardId, cityId)),
  };
}

function mainCityIdOf(uid) {
  return api.designatedMainCityId(api.relationProfile(uid));
}

function vassalMainCityId(profile) {
  if (!profile || !profile.uid) return '';
  return mainCityIdOf(profile.uid);
}

function captiveViewFor(holderUid) {
  const rows = [];
  if (!state.npcCaptives) return rows;
  for (const [cardId, info] of state.npcCaptives) {
    if (!info || Number(info.holderUid) !== Number(holderUid)) continue;
    const ownerUid = Number(info.ownerUid);
    const card = familyCardOf(ownerUid, cardId);
    const cityId = state.npcPosts && state.npcPosts.get(cardId) || '';
    const holder = cityId ? api.cityOwnerOf(cityId) : null;
    if (!card || (cityId && (!holder || Number(holder.uid) !== Number(holderUid)))) {
      state.npcCaptives.delete(cardId);
      continue;
    }
    const owner = api.relationProfile(ownerUid);
    const city = cityId ? api.mapCities().find((item) => item && item.id === cityId) : null;
    rows.push({
      id: card.id,
      name: card.name || (card.phase === 'pending' ? '未命名后代' : 'NPC'),
      gender: card.gender === 'female' ? 'female' : card.gender === 'male' ? 'male' : '',
      quality: card.quality || 'N',
      politics: card.politics,
      commerce: card.commerce,
      military: card.military,
      portrait: portraitOf(card),
    ownerName: owner ? owner.name : '',
    cityId,
    cityName: city ? city.name : '未派遣',
    isMain: !!cityId && cityId === mainCityIdOf(holderUid),
    phase: card.phase || 'grown',
    married: !!marriedBag(holderUid)[cardId],
    breedStart: Number(breedBag(holderUid)[cardId]) || 0,
    breedCount: breedCountOf(holderUid, cardId),
    office: cardOffice(cardId, cityId),
    officeName: npcOfficeName(cardOffice(cardId, cityId)),
  });
  }
  return rows;
}

function captiveParentOf(holderUid, cardId) {
  const found = heldCaptive(holderUid, cardId);
  return found ? found.card : null;
}

function heldCaptive(holderUid, cardId) {
  const info = state.npcCaptives && state.npcCaptives.get(cardId);
  if (!info || Number(info.holderUid) !== Number(holderUid)) return null;
  const card = familyCardOf(info.ownerUid, cardId);
  if (!card) return null;
  const cityId = state.npcPosts && state.npcPosts.get(cardId) || '';
  if (!cityId) return { info, card, cityId: '', ownerUid: Number(info.ownerUid) };
  const holder = api.cityOwnerOf(cityId);
  if (!holder || Number(holder.uid) !== Number(holderUid)) return null;
  return { info, card, cityId, ownerUid: Number(info.ownerUid) };
}

function postedAtOwnMainCity(uid, cardId) {
  const cityId = state.npcPosts && state.npcPosts.get(cardId) || '';
  return !!cityId && cityId === mainCityIdOf(uid) && postTone(uid, cityId).tone === 'own';
}

function clearNpcPost(cardId) {
  if (state.npcPosts) state.npcPosts.delete(cardId);
  dropNpcOffice(cardId);
  if (state.npcCaptives) state.npcCaptives.delete(cardId);
  dropNpcRansoms(cardId);
}

function dropNpcRansoms(cardId) {
  if (!state.npcRansoms) return;
  for (const [id, offer] of state.npcRansoms) {
    if (offer && offer.npcId === cardId) state.npcRansoms.delete(id);
  }
}

function secondaryCitiesOf(uid) {
  const profile = api.relationProfile(uid);
  if (!profile) return [];
  const ids = secondaryCityIds(api.playerCities(profile).map((city) => city.id));
  return ids
    .map((id) => api.mapCities().find((city) => city && city.id === id))
    .filter(Boolean);
}

function secondaryStockTotal(uid, key) {
  let total = 0;
  for (const city of secondaryCitiesOf(uid)) total += api.cityStockRow(city.id)[key] || 0;
  return total;
}

function takeSecondaryStock(uid, key, amount) {
  let left = Math.max(0, Math.round(Number(amount) || 0));
  let taken = 0;
  for (const city of secondaryCitiesOf(uid)) {
    if (left <= 0) break;
    const have = api.cityStockRow(city.id)[key] || 0;
    const take = Math.min(have, left);
    if (take <= 0) continue;
    api.addCityStock(city.id, key, -take);
    taken += take;
    left -= take;
  }
  return taken;
}

function giveCityStock(uid, key, amount) {
  const profile = api.relationProfile(uid);
  const city = profile ? api.playerCity(profile) : null;
  if (!city || amount <= 0) return;
  api.addCityStock(city.id, key, amount);
}

function refreshNpcEconomy(uids) {
  const seen = new Set();
  for (const uid of uids) {
    const key = Number(uid);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const online = state.players.get(key) || state.players.get(uid);
    if (online) online.dailyOutput = api.dailyProductionOf(online);
  }
  api.broadcastResources();
  api.broadcastRelations();
  broadcastNpcState();
  api.saveRoundSnapshotNow();
}

function ransomViewFor(uid) {
  const rows = [];
  for (const offer of state.npcRansoms ? state.npcRansoms.values() : []) {
    if (!offer) continue;
    const mine = Number(uid);
    if (Number(offer.fromUid) !== mine && Number(offer.toUid) !== mine) continue;
    const from = api.relationProfile(offer.fromUid);
    const to = api.relationProfile(offer.toUid);
    const card = familyCardOf(offer.fromUid, offer.npcId);
    rows.push({
      id: offer.id,
      npcId: offer.npcId,
      npcName: card ? (card.name || 'NPC') : 'NPC',
      role: Number(offer.toUid) === mine ? 'captor' : 'owner',
      fromId: from ? from.id : '',
      fromName: from ? from.name : '玩家',
      toId: to ? to.id : '',
      toName: to ? to.name : '玩家',
      cities: (offer.cityIds || []).map((cityId) => {
        const city = api.mapCities().find((item) => item && item.id === cityId);
        return { id: cityId, name: city ? city.name : '副城' };
      }),
      money: Math.max(0, Math.round(Number(offer.money) || 0)),
      food: Math.max(0, Math.round(Number(offer.food) || 0)),
      troops: Math.max(0, Math.round(Number(offer.troops) || 0)),
      vassals: (offer.vassalUids || []).map((vassalUid) => {
        const profile = api.relationProfile(vassalUid);
        return { id: profile ? profile.id : '', name: profile ? profile.name : '附庸' };
      }),
    });
  }
  return rows;
}

function npcViewFor(uid) {
  settleFamilyProgress();
  const gender = state.playerGender.get(Number(uid)) || '';
  return {
    t: 'npc-state',
    poolLeft: (state.npcAvailable || []).length,
    pending: npcListFor(uid, state.npcPending),
    owned: ownedNpcView(uid),
    children: childView(uid),
    gender: gender === 'male' || gender === 'female' ? gender : '',
    maxOwned: familyMax(),
    postLimit: npcPostLimit(),
    maxCaptives: captiveMax(),
    familyUsed: familySize(uid),
    breedDays: npcBreedDaysOf(),
    growthDays: npcGrowthDaysOf(),
    breedLimit: npcBreedLimitOf(),
    drawCost: npcDrawCostOf(),
    marryCost: api.costObjectOf(api.cfg().npcMarryCost),
    divorceCost: api.costObjectOf(api.cfg().npcDivorceCost),
    breedCost: api.costObjectOf(api.cfg().npcBreedCost),
    day: state.day,
    dayStartedAt: state.dayStartedAt,
    daySeconds: api.cfg().daySeconds,
    ransoms: ransomViewFor(uid),
    captives: captiveViewFor(uid),
    incomingKinship: incomingKinshipView(uid),
  };
}

function broadcastNpcState() {
  releaseUnofficedPosts();
  for (const uid of state.roundPlayers) {
    const p = state.players.get(uid);
    if (p && p.ws && p.ws.readyState === 1) send(p.ws, npcViewFor(uid));
  }
}

function restoreNpcRound(snap) {
  const parsed = normalizeNpcCatalog(snap && snap.npcCards);
  if (!parsed.ok || !parsed.list.length) {
    initNpcRound();
    return;
  }
  const known = new Set(parsed.list.map((npc) => npc.id));
  const used = new Set();
  const take = (rows) => {
    const bag = new Map();
    for (const pair of rows || []) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const uid = Number(pair[0]);
      if (!Number.isFinite(uid)) continue;
      const ids = [];
      for (const raw of Array.isArray(pair[1]) ? pair[1] : []) {
        const id = String(raw || '');
        if (!known.has(id) || used.has(id) || ids.includes(id)) continue;
        ids.push(id);
        used.add(id);
      }
      if (ids.length) bag.set(uid, ids);
    }
    return bag;
  };
  state.npcCards = parsed.list;
  state.npcOwned = take(snap.npcOwned);
  for (const [uid, ids] of state.npcOwned) {
    const ownedCap = Math.max(familyMax(), NPC_OWN_MAX);
    if (ids.length > ownedCap) state.npcOwned.set(uid, ids.slice(0, ownedCap));
  }
  state.npcPending = take(snap.npcPending);
  for (const [uid, ids] of state.npcPending) {
    if (ids.length > NPC_DRAW_COUNT) state.npcPending.set(uid, ids.slice(0, NPC_DRAW_COUNT));
  }
  const saved = Array.isArray(snap.npcAvailable) ? snap.npcAvailable : null;
  state.npcAvailable = (saved || parsed.list.map((npc) => npc.id))
    .map((id) => String(id || ''))
    .filter((id) => known.has(id) && !used.has(id));
  state.playerGender = new Map();
  for (const pair of snap.playerGender || []) {
    if (!Array.isArray(pair)) continue;
    const uid = Number(pair[0]);
    const gender = pair[1] === 'female' ? 'female' : pair[1] === 'male' ? 'male' : '';
    if (Number.isFinite(uid) && gender) state.playerGender.set(uid, gender);
  }
  const keepBag = (rows, allow) => {
    const bag = new Map();
    for (const pair of rows || []) {
      if (!Array.isArray(pair)) continue;
      const uid = Number(pair[0]);
      if (!Number.isFinite(uid) || !pair[1] || typeof pair[1] !== 'object') continue;
      const next = {};
      for (const [key, value] of Object.entries(pair[1])) {
        if (allow(uid, String(key || ''), value)) next[String(key)] = value;
      }
      if (Object.keys(next).length) bag.set(uid, next);
    }
    return bag;
  };
  const holds = (uid, id) => {
    const owned = state.npcOwned.get(uid) || [];
    if (owned.includes(id)) return true;
    return familyKids(uid).some((child) => child.id === id && child.phase !== 'pending');
  };
  state.offspring = new Map();
  for (const pair of snap.offspring || []) {
    if (!Array.isArray(pair)) continue;
    const uid = Number(pair[0]);
    if (!Number.isFinite(uid)) continue;
    const list = [];
    for (const raw of Array.isArray(pair[1]) ? pair[1] : []) {
      if (!raw || typeof raw !== 'object') continue;
      const gender = raw.gender === 'female' ? 'female' : raw.gender === 'male' ? 'male' : '';
      const phase = raw.phase === 'pending' || raw.phase === 'growing' || raw.phase === 'grown' ? raw.phase : '';
      if (!gender || !phase) continue;
      const id = String(raw.id || '');
      if (!id || list.some((child) => child.id === id)) continue;
      list.push({
        id,
        parentId: String(raw.parentId || ''),
        name: String(raw.name || '').slice(0, 8),
        gender,
        quality: ['N', 'R', 'SR', 'SSR'].includes(raw.quality) ? raw.quality : 'N',
        politics: Math.max(0, Math.min(20, Math.round(Number(raw.politics) || 0))),
        commerce: Math.max(0, Math.min(20, Math.round(Number(raw.commerce) || 0))),
        military: Math.max(0, Math.min(20, Math.round(Number(raw.military) || 0))),
        relation: gender === 'male' ? '儿子' : '女儿',
        phase,
        growStart: Math.max(0, Math.round(Number(raw.growStart) || 0)),
      });
    }
    if (list.length) state.offspring.set(uid, list);
  }
  state.npcMarried = keepBag(snap.npcMarried, (uid, id, value) => value === true && holds(uid, id));
  state.kinshipOffers = new Map();
  state.kinshipLinks = [];
  let nextKinship = 1;
  for (const raw of Array.isArray(snap.kinshipOffers) ? snap.kinshipOffers : []) {
    if (!raw || !raw.id || !raw.cardId) continue;
    if (familyOwnerOf(raw.cardId) !== Number(raw.fromUid)) continue;
    const seq = Number(String(raw.id).replace(/\D/g, '')) || 0;
    if (seq >= nextKinship) nextKinship = seq + 1;
    state.kinshipOffers.set(String(raw.id), {
      id: String(raw.id),
      fromUid: Number(raw.fromUid),
      toUid: Number(raw.toUid),
      cardId: String(raw.cardId),
      expiresAt: Number(raw.expiresAt) || 0,
    });
  }
  for (const raw of Array.isArray(snap.kinshipLinks) ? snap.kinshipLinks : []) {
    if (!raw || !raw.a || raw.a.kind !== 'npc') continue;
    if (familyOwnerOf(raw.a.id) !== Number(raw.a.uid)) continue;
    if (raw.b && raw.b.kind === 'npc' && familyOwnerOf(raw.b.id) !== Number(raw.b.uid)) continue;
    const seq = Number(String(raw.id || '').replace(/\D/g, '')) || 0;
    if (seq >= nextKinship) nextKinship = seq + 1;
    state.kinshipLinks.push({
      id: String(raw.id || `K-${nextKinship++}`),
      fromUid: Number(raw.fromUid),
      toUid: Number(raw.toUid),
      a: { uid: Number(raw.a.uid), kind: 'npc', id: String(raw.a.id) },
      b: raw.b && raw.b.kind === 'player'
        ? { uid: Number(raw.b.uid), kind: 'player', id: '' }
        : { uid: Number(raw.b && raw.b.uid), kind: 'npc', id: String(raw.b && raw.b.id || '') },
    });
  }
  state.nextKinshipId = nextKinship;
  state.npcBreed = keepBag(snap.npcBreed, (uid, id, value) => Number(value) > 0 && holds(uid, id));
  state.npcBreedCounts = keepBag(snap.npcBreedCounts, (uid, id, value) => {
    const count = Math.round(Number(value) || 0);
    return count > 0 && count <= 99 && holds(uid, id);
  });
  for (const [uid, bag] of state.npcBreedCounts) {
    const next = {};
    for (const [id, value] of Object.entries(bag)) next[id] = Math.round(Number(value) || 0);
    state.npcBreedCounts.set(uid, next);
  }
  state.npcPosts = new Map();
  for (const pair of snap.npcPosts || []) {
    if (!Array.isArray(pair)) continue;
    const cardId = String(pair[0] || '');
    const cityId = String(pair[1] || '');
    if (!cardId || !cityId || !familyOwnerOf(cardId)) continue;
    state.npcPosts.set(cardId, cityId);
  }
  state.npcOffices = new Map();
  for (const pair of snap.npcOffices || []) {
    if (!Array.isArray(pair)) continue;
    const cardId = String(pair[0] || '');
    const row = pair[1];
    const cityId = String(row && row.cityId || '');
    const office = String(row && row.office || '');
    if (!cardId || !cityId || !CITY_OFFICES[office] || !familyOwnerOf(cardId)) continue;
    if ((state.npcPosts.get(cardId) || '') !== cityId) continue;
    state.npcOffices.set(cardId, { cityId, office });
  }
  state.npcCaptives = new Map();
  for (const pair of snap.npcCaptives || []) {
    if (!Array.isArray(pair)) continue;
    const cardId = String(pair[0] || '');
    const info = pair[1];
    const holderUid = Number(info && info.holderUid);
    const ownerUid = Number(info && info.ownerUid);
    if (!cardId || !Number.isFinite(holderUid) || !Number.isFinite(ownerUid)) continue;
    if (familyOwnerOf(cardId) !== ownerUid) continue;
    if ((state.npcPosts.get(cardId) || '') === '') continue;
    state.npcCaptives.set(cardId, { holderUid, ownerUid });
  }
  state.npcRansoms = new Map();
  for (const raw of snap.npcRansoms || []) {
    if (!raw || typeof raw !== 'object') continue;
    const npcId = String(raw.npcId || '');
    const fromUid = Number(raw.fromUid);
    const toUid = Number(raw.toUid);
    if (!npcId || !Number.isFinite(fromUid) || !Number.isFinite(toUid)) continue;
    if (familyOwnerOf(npcId) !== fromUid) continue;
    if (state.npcPosts.get(npcId) !== String(raw.cityId || '')) continue;
    const id = String(raw.id || '');
    if (!id) continue;
    state.npcRansoms.set(id, {
      id,
      npcId,
      fromUid,
      toUid,
      cityId: String(raw.cityId || ''),
      cityIds: Array.isArray(raw.cityIds) ? raw.cityIds.map((item) => String(item || '')).filter(Boolean) : [],
      money: Math.max(0, Math.round(Number(raw.money) || 0)),
      food: Math.max(0, Math.round(Number(raw.food) || 0)),
      troops: Math.max(0, Math.round(Number(raw.troops) || 0)),
      vassalUids: Array.isArray(raw.vassalUids) ? raw.vassalUids.map((item) => Number(item)).filter((item) => Number.isFinite(item)) : [],
    });
  }
}

function kinshipCost(_card, kind) {
  return api.costObjectOf(api.cfg()[kind === 'divorce' ? 'npcDivorceCost' : 'npcMarryCost']);
}

function breedCostOf() {
  return api.costObjectOf(api.cfg().npcBreedCost);
}

function payKinship(p, card, kind, verb) {
  const cost = kinshipCost(card, kind);
  if (!api.canAffordCost(p.uid, cost)) {
    send(p.ws, { t: 'toast', text: `资源不足：${verb}需要 ${api.costTextOf(cost)}` });
    return false;
  }
  api.payCost(p.uid, cost);
  return true;
}

function announceKinship(p, card, verb) {
  const text = `${p.name}与${card.name || 'NPC'} ${verb}`;
  api.sendTo(api.roundPlayerList(), { t: 'toast', text, popup: true });
  console.log(`[家族] ${text}`);
}

function announceBirth(p, child, name) {
  const honor = child && child.gender === 'female' ? '千金' : '贵子';
  const text = `${p.name}喜得${honor} ${name}`;
  broadcast({ t: 'toast', text, popup: true });
  console.log(`[家族] ${text}`);
}

function playerTraitsOf(uid) {
  return api.normalizeTraits(state.playerTraits.get(uid)) || { politics: 10, commerce: 10, military: 10 };
}

function traitPointPercent(key) {
  const fallback = DEFAULT_CONFIG[key] ?? 1;
  const raw = api.cfg()[key];
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Math.round(Number(raw));
  return Math.max(0, Math.min(100, Number.isFinite(n) ? n : fallback));
}

function traitDelta(stat, percent) {
  const n = Math.max(0, Math.min(20, Math.round(Number(stat) || 0)));
  const pct = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
  return (n - 10) * pct / 100;
}

function militaryTimeFactor(military) {
  return Math.max(0, 1 - traitDelta(military, traitPointPercent('traitMilitaryPercent')));
}

/* BEGIN API */
Object.assign(api, {
  copyMissingNpcProgress,
  overlayLegacyNpcProgress,
  rollTraitValue,
  normalizeTraits,
  assignPlayerTraits,
  ensurePlayerGenders,
  applyAccountGender,
  clearNpcRound,
  initNpcRound,
  emptyNpcState,
  npcById,
  npcListFor,
  familyKids,
  familySize,
  ruleLimit,
  familyMax,
  captiveMax,
  npcBreedDaysOf,
  npcGrowthDaysOf,
  npcBreedLimitOf,
  npcDrawCostOf,
  captiveCountOf,
  marriedBag,
  breedBag,
  breedCountBag,
  breedCountOf,
  addBreedCount,
  dropBreedCount,
  ownedNpcView,
  childView,
  familyCardOf,
  dropFamilyLink,
  traitShares,
  traitShareDistance,
  pruneKinshipOffers,
  kinshipOfferOfCard,
  kinshipLinkOfCard,
  kinshipSideStats,
  kinshipSideGender,
  kinshipSideLabel,
  markNpcMarried,
  unmarkNpcMarried,
  clearKinshipForCard,
  allianceNote,
  incomingKinshipView,
  kinshipBusyText,
  playerKinshipLink,
  proposeKinship,
  rejectKinship,
  acceptKinship,
  giveOffspring,
  canBreedWith,
  settleFamilyProgress,
  familyOwnerOf,
  lootNpcRow,
  lootNpcsAt,
  publicCaptiveCard,
  captiveNoticePayload,
  notifyCaptiveCards,
  flushCaptiveNotices,
  dismissCaptiveNotice,
  publicLootNpcs,
  executePostedNpc,
  postedCardsAt,
  npcOutputFactor,
  npcUpkeepFactor,
  npcOfficeOf,
  npcOfficeName,
  npcStatActive,
  postTone,
  postView,
  mainCityIdOf,
  vassalMainCityId,
  captiveViewFor,
  captiveParentOf,
  heldCaptive,
  postedAtOwnMainCity,
  clearNpcPost,
  dropNpcRansoms,
  secondaryCitiesOf,
  secondaryStockTotal,
  takeSecondaryStock,
  giveCityStock,
  refreshNpcEconomy,
  ransomViewFor,
  npcViewFor,
  broadcastNpcState,
  restoreNpcRound,
  kinshipCost,
  breedCostOf,
  payKinship,
  announceKinship,
  announceBirth,
  playerTraitsOf,
  traitPointPercent,
  traitDelta,
  militaryTimeFactor,
  onNpcDraw,
  onNpcAbandon,
  onNpcAcquire,
  onGenderSet,
  onKinshipPropose,
  onKinshipReject,
  onKinshipAccept,
  onNpcMarry,
  onNpcDivorce,
  onNpcBreed,
  onNpcCaptiveExecute,
  onNpcCaptiveNotify,
  onNpcCaptiveMarry,
  onNpcCaptiveStation,
  onNpcCaptiveRecall,
  onNpcCaptiveBreed,
  onNpcStation,
  onNpcCityDismiss,
  onNpcRecall,
  onNpcRansomOffer,
  onNpcCaptiveNoticeClose,
  onNpcRansomReply,
  onNpcRelease,
  onNpcChildAbandon,
  onNpcChildRaise,
  handleHttp,
});
/* END API */

function takeNpcByRate(available) {
  const rates = (api.drawRates && api.drawRates.npc) || defaultDrawRates().npc;
  const groups = new Map();
  for (const id of available) {
    const npc = npcById(id);
    const quality = npc && Object.prototype.hasOwnProperty.call(rates, npc.quality) ? npc.quality : 'N';
    if (!groups.has(quality)) groups.set(quality, []);
    groups.get(quality).push(id);
  }
  const entries = [...groups.entries()]
    .map(([quality, ids]) => ({ id: quality, weight: Number(rates[quality]) || 0, ids }))
    .filter((row) => row.ids.length && row.weight > 0);
  const quality = pickWeightedId(entries);
  const ids = quality ? entries.find((row) => row.id === quality).ids : available;
  const chosen = ids[Math.floor(Math.random() * ids.length)];
  const index = available.indexOf(chosen);
  return available.splice(index >= 0 ? index : 0, 1)[0];
}

function onNpcDraw(p, msg) {
      if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
        return send(p.ws, { t: 'toast', text: '只能在对局中抽卡', topic: 'npc-draw' });
      }
      const pending = state.npcPending.get(Number(p.uid)) || [];
      if (pending.length) {
        for (const id of pending) {
          if (!state.npcAvailable.includes(id)) state.npcAvailable.push(id);
        }
        state.npcPending.delete(Number(p.uid));
      }
      if (familySize(p.uid) >= familyMax()) {
        return send(p.ws, { t: 'toast', text: `最多持有 ${familyMax()} 个家族成员`, topic: 'npc-draw' });
      }
      if (!state.npcAvailable.length) {
        return send(p.ws, { t: 'toast', text: '卡池已空', topic: 'npc-draw' });
      }
      const drawCost = npcDrawCostOf();
      if (!api.canAffordCost(p.uid, drawCost)) {
        return send(p.ws, { t: 'toast', text: `资源不足：抽卡需要 ${api.costTextOf(drawCost)}`, topic: 'npc-draw' });
      }
      api.payCost(p.uid, drawCost);
      const picked = [];
      const count = Math.min(NPC_DRAW_COUNT, state.npcAvailable.length);
      for (let i = 0; i < count; i += 1) {
        picked.push(takeNpcByRate(state.npcAvailable));
      }
      state.npcPending.set(Number(p.uid), picked);
      broadcastNpcState();
      api.broadcastResources();
      api.saveRoundSnapshotNow();
      console.log(`[NPC] ${p.name} 抽出 ${picked.join('、')}，${api.payPhrase(drawCost)}`);
      return;
}

function onNpcAbandon(p, msg) {
      if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
        return send(p.ws, { t: 'toast', text: '只能在对局中放弃 NPC' });
      }
      const id = String(msg.id || '');
      const pending = state.npcPending.get(Number(p.uid)) || [];
      if (!pending.includes(id)) return send(p.ws, { t: 'toast', text: '这张卡不在本次抽取里' });
      const next = pending.filter((item) => item !== id);
      if (next.length) state.npcPending.set(Number(p.uid), next);
      else state.npcPending.delete(Number(p.uid));
      if (!state.npcAvailable.includes(id)) state.npcAvailable.push(id);
      broadcastNpcState();
      api.saveRoundSnapshotNow();
      return;
}

function onNpcAcquire(p, msg) {
      if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
        return send(p.ws, { t: 'toast', text: '只能在对局中获取 NPC' });
      }
      const id = String(msg.id || '');
      const pending = state.npcPending.get(Number(p.uid)) || [];
      if (!pending.includes(id)) return send(p.ws, { t: 'toast', text: '这张卡不在本次抽取里' });
      if (familySize(p.uid) >= familyMax()) {
        return send(p.ws, { t: 'toast', text: `最多持有 ${familyMax()} 个家族成员` });
      }
      const owned = state.npcOwned.get(Number(p.uid)) || [];
      const nextPending = pending.filter((item) => item !== id);
      if (nextPending.length) state.npcPending.set(Number(p.uid), nextPending);
      else state.npcPending.delete(Number(p.uid));
      state.npcOwned.set(Number(p.uid), [...owned, id]);
      broadcastNpcState();
      api.saveRoundSnapshotNow();
      if (typeof api.noteGoalEvent === 'function') api.noteGoalEvent(p.uid, 'recruitNpc');
      const npc = npcById(id);
      console.log(`[NPC] ${p.name} 获取 ${npc ? npc.name : id}`);
      return;
}

function onGenderSet(p, msg) {
      if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
        return send(p.ws, { t: 'toast', text: '只能在对局中确定性别' });
      }
      if (ensurePlayerGenders()) api.saveRoundSnapshotNow();
      send(p.ws, npcViewFor(p.uid));
      return;
}

function onKinshipPropose(p, msg) {
      return proposeKinship(p, msg);
}

function onKinshipReject(p, msg) {
      return rejectKinship(p, msg);
}

function onKinshipAccept(p, msg) {
      return acceptKinship(p, msg);
}

function onNpcMarry(p, msg) {
      if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
        return send(p.ws, { t: 'toast', text: '只能在对局中结婚' });
      }
      const id = String(msg.id || '');
      const card = familyCardOf(p.uid, id);
      if (!card || card.phase === 'growing' || card.phase === 'pending') {
        return send(p.ws, { t: 'toast', text: '这名人才现在不能结婚' });
      }
      const married = { ...marriedBag(p.uid) };
      if (married[id]) return send(p.ws, { t: 'toast', text: '已经结婚' });
      const busy = kinshipBusyText(id);
      if (busy) return send(p.ws, { t: 'toast', text: busy });
      if (!payKinship(p, card, 'marry', '结婚')) return;
      married[id] = true;
      state.npcMarried.set(Number(p.uid), married);
      send(p.ws, npcViewFor(p.uid));
      api.broadcastResources();
      api.saveRoundSnapshotNow();
      announceKinship(p, card, '结婚');
      return;
}

function onNpcDivorce(p, msg) {
      if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
        return send(p.ws, { t: 'toast', text: '只能在对局中离婚' });
      }
      const id = String(msg.id || '');
      const card = familyCardOf(p.uid, id);
      if (!card || card.phase === 'growing' || card.phase === 'pending') {
        return send(p.ws, { t: 'toast', text: '这名家族成员现在不能离婚' });
      }
      if (!marriedBag(p.uid)[id]) return send(p.ws, { t: 'toast', text: '还没有结婚' });
      if (!payKinship(p, card, 'divorce', '离婚')) return;
      dropFamilyLink(p.uid, id);
      send(p.ws, npcViewFor(p.uid));
      broadcastNpcState();
      api.broadcastResources();
      api.saveRoundSnapshotNow();
      announceKinship(p, card, '离婚');
      return;
}

function onNpcBreed(p, msg) {
      if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
        return send(p.ws, { t: 'toast', text: '只能在对局中繁衍' });
      }
      const id = String(msg.id || '');
      const card = familyCardOf(p.uid, id);
      if (!card || !marriedBag(p.uid)[id]) return send(p.ws, { t: 'toast', text: '结婚后才能繁衍' });
      const alliance = kinshipLinkOfCard(id);
      const allianceOther = alliance && alliance.a && alliance.a.id === id ? alliance.b : alliance && alliance.b && alliance.b.id === id ? alliance.a : null;
      if (!postedAtOwnMainCity(p.uid, id)) {
        return send(p.ws, { t: 'toast', text: '需要把这名 NPC 派在自己的主城' });
      }
      if (allianceOther) {
        const otherGender = kinshipSideGender(allianceOther);
        if (!otherGender) {
          const missing = allianceOther.kind === 'player' ? '联姻对象的主公还没有性别' : '联姻对象没有性别';
          return send(p.ws, { t: 'toast', text: missing });
        }
        if (otherGender === card.gender) return send(p.ws, { t: 'toast', text: '同性不能繁衍' });
      } else {
        const blocked = breedGenderToast(p.uid, card);
        if (blocked) return send(p.ws, { t: 'toast', text: blocked });
      }
      const breed = { ...breedBag(p.uid) };
      if (breed[id]) return send(p.ws, { t: 'toast', text: '繁衍还在进行' });
      if (breedCountOf(p.uid, id) >= npcBreedLimitOf()) {
        return send(p.ws, { t: 'toast', text: `繁衍次数已用完（${npcBreedLimitOf()} 次）` });
      }
      const breedPay = breedCostOf(card);
      if (!api.canAffordCost(p.uid, breedPay)) {
        return send(p.ws, { t: 'toast', text: `资源不足：繁衍需要 ${api.costTextOf(breedPay)}` });
      }
      api.payCost(p.uid, breedPay);
      breed[id] = state.day;
      state.npcBreed.set(Number(p.uid), breed);
      addBreedCount(p.uid, id);
      send(p.ws, npcViewFor(p.uid));
      api.broadcastResources();
      api.saveRoundSnapshotNow();
      console.log(`[家族] ${p.name} 与 ${card.name || id} 开始繁衍，${npcBreedDaysOf()} 天，${api.payPhrase(breedPay)}`);
      return;
}

function onNpcCaptiveExecute(p, msg) {
      if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
        return send(p.ws, { t: 'toast', text: '只能在对局中处死俘虏' });
      }
      const id = String(msg.id || '');
      const found = heldCaptive(p.uid, id);
      if (!found) return send(p.ws, { t: 'toast', text: '这名俘虏不在你手里' });
      const removed = executePostedNpc(id);
      dropFamilyLink(p.uid, id);
      dropBreedCount(p.uid, id);
      const owner = api.relationProfile(found.ownerUid);
      if (removed) api.notifyUid(removed.ownerUid, { t: 'toast', text: `${p.name} 处死了你的 ${removed.name}，本局不会再出现`, popup: true });
      broadcastNpcState();
      api.broadcastResources();
      api.saveRoundSnapshotNow();
      send(p.ws, { t: 'toast', text: `已处死 ${found.card.name || 'NPC'}` });
      console.log(`[俘虏] ${p.name} 处死 ${found.card.name || id}，原主 ${owner ? owner.name : found.ownerUid}`);
      return;
}

function onNpcCaptiveNotify(p, msg) {
      if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
        return send(p.ws, { t: 'toast', text: '只能在对局中通知' });
      }
      const id = String(msg.id || '');
      const found = heldCaptive(p.uid, id);
      if (!found) return send(p.ws, { t: 'toast', text: '这名俘虏不在你手里' });
      const owner = api.relationProfile(found.ownerUid);
      const city = api.mapCities().find((item) => item && item.id === found.cityId);
      const name = found.card.name || 'NPC';
      api.notifyUid(found.ownerUid, {
        t: 'toast',
        text: `${p.name} 通知你，${name} 被关在${city ? city.name : '城池'}`,
        popup: true,
      });
      send(p.ws, { t: 'toast', text: `已通知 ${owner ? owner.name : '原主'}` });
      return;
}

function onNpcCaptiveMarry(p, msg) {
      if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
        return send(p.ws, { t: 'toast', text: '只能在对局中结婚' });
      }
      const id = String(msg.id || '');
      const found = heldCaptive(p.uid, id);
      if (!found) return send(p.ws, { t: 'toast', text: '这名俘虏不在你手里' });
      if (found.card.phase === 'growing' || found.card.phase === 'pending') {
        return send(p.ws, { t: 'toast', text: '这名俘虏现在不能结婚' });
      }
      if (marriedBag(p.uid)[id]) return send(p.ws, { t: 'toast', text: '已经结婚' });
      if (!postedAtOwnMainCity(p.uid, id)) return send(p.ws, { t: 'toast', text: '只能和主城的俘虏结婚' });
      if (!payKinship(p, found.card, 'marry', '结婚')) return;
      const married = { ...marriedBag(p.uid), [id]: true };
      state.npcMarried.set(Number(p.uid), married);
      send(p.ws, npcViewFor(p.uid));
      api.broadcastResources();
      api.saveRoundSnapshotNow();
      announceKinship(p, found.card, '结婚');
      return;
}

function onNpcCaptiveStation(p, msg) {
      if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
        return send(p.ws, { t: 'toast', text: '只能在对局中派遣' });
      }
      const id = String(msg.id || '');
      const cityId = String(msg.cityId || '');
      const found = heldCaptive(p.uid, id);
      if (!found) return send(p.ws, { t: 'toast', text: '这名俘虏不在你手里' });
      if (found.card.phase === 'growing' || found.card.phase === 'pending') {
        return send(p.ws, { t: 'toast', text: '这名俘虏现在不能派遣' });
      }
      const city = api.playerCities(p).find((item) => item && item.id === cityId);
      if (!city) return send(p.ws, { t: 'toast', text: '只能派遣到自己的主城或副城' });
      if (found.cityId !== cityId && npcPostBlocked(cityId, id)) {
        return send(p.ws, { t: 'toast', text: `${city.name || '这座城'}最多派遣 ${npcPostLimit()} 名 NPC` });
      }
      const previous = api.cityOwnerOf(found.cityId);
      if ((state.npcPosts.get(id) || '') !== cityId) dropNpcOffice(id);
      state.npcPosts.set(id, cityId);
      refreshNpcEconomy([p.uid, found.ownerUid, previous && previous.uid]);
      console.log(`[俘虏] ${p.name} 把俘虏 ${found.card.name || id} 派遣到 ${city.name}`);
      return;
}

function onNpcCaptiveRecall(p, msg) {
      if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
        return send(p.ws, { t: 'toast', text: '只能在对局中召回' });
      }
      const id = String(msg.id || '');
      const found = heldCaptive(p.uid, id);
      if (!found) return send(p.ws, { t: 'toast', text: '这名俘虏不在你手里' });
      const mainId = mainCityIdOf(p.uid);
      if (!mainId) return send(p.ws, { t: 'toast', text: '没有主城，不能召回' });
      if (found.cityId === mainId) return send(p.ws, { t: 'toast', text: '已经在主城' });
      const mainCity = api.mapCities().find((item) => item && item.id === mainId);
      if (npcPostBlocked(mainId, id)) {
        return send(p.ws, { t: 'toast', text: `${mainCity ? mainCity.name : '主城'}最多派遣 ${npcPostLimit()} 名 NPC` });
      }
      const previous = api.cityOwnerOf(found.cityId);
      if ((state.npcPosts.get(id) || '') !== mainId) dropNpcOffice(id);
      state.npcPosts.set(id, mainId);
      refreshNpcEconomy([p.uid, found.ownerUid, previous && previous.uid]);
      const city = api.mapCities().find((item) => item && item.id === mainId);
      send(p.ws, { t: 'toast', text: `已把 ${found.card.name || 'NPC'} 召回${city ? city.name : '主城'}` });
      console.log(`[俘虏] ${p.name} 召回俘虏 ${found.card.name || id}`);
      return;
}

function onNpcCaptiveBreed(p, msg) {
      if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
        return send(p.ws, { t: 'toast', text: '只能在对局中繁衍' });
      }
      const id = String(msg.id || '');
      const found = heldCaptive(p.uid, id);
      if (!found || !marriedBag(p.uid)[id]) return send(p.ws, { t: 'toast', text: '结婚后才能繁衍' });
      if (!postedAtOwnMainCity(p.uid, id)) {
        return send(p.ws, { t: 'toast', text: '需要把这名俘虏派在自己的主城' });
      }
      const captiveBlocked = breedGenderToast(p.uid, found.card);
      if (captiveBlocked) return send(p.ws, { t: 'toast', text: captiveBlocked });
      const breed = { ...breedBag(p.uid) };
      if (breed[id]) return send(p.ws, { t: 'toast', text: '繁衍还在进行' });
      if (breedCountOf(p.uid, id) >= npcBreedLimitOf()) {
        return send(p.ws, { t: 'toast', text: `繁衍次数已用完（${npcBreedLimitOf()} 次）` });
      }
      const captiveBreedPay = breedCostOf(found.card);
      if (!api.canAffordCost(p.uid, captiveBreedPay)) {
        return send(p.ws, { t: 'toast', text: `资源不足：繁衍需要 ${api.costTextOf(captiveBreedPay)}` });
      }
      api.payCost(p.uid, captiveBreedPay);
      breed[id] = state.day;
      state.npcBreed.set(Number(p.uid), breed);
      addBreedCount(p.uid, id);
      send(p.ws, npcViewFor(p.uid));
      api.broadcastResources();
      api.saveRoundSnapshotNow();
      console.log(`[俘虏] ${p.name} 与俘虏 ${found.card.name || id} 开始繁衍，${npcBreedDaysOf()} 天，${api.payPhrase(captiveBreedPay)}`);
      return;
}

function onNpcStation(p, msg) {
      if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
        return send(p.ws, { t: 'toast', text: '只能在对局中派遣' });
      }
      const id = String(msg.id || '');
      const cityId = String(msg.cityId || '');
      const card = familyCardOf(p.uid, id);
      if (!card || card.phase === 'growing' || card.phase === 'pending') {
        return send(p.ws, { t: 'toast', text: '这名家族成员现在不能派遣' });
      }
      const stationBusy = kinshipBusyText(id);
      if (stationBusy) return send(p.ws, { t: 'toast', text: stationBusy });
      const city = api.playerCities(p).find((item) => item && item.id === cityId);
      if (!city) return send(p.ws, { t: 'toast', text: '只能派遣到自己的主城或副城' });
      const currentCity = state.npcPosts.get(id) || '';
      if (currentCity && postTone(p.uid, currentCity).tone === 'captive') {
        return send(p.ws, { t: 'toast', text: '这名成员被俘虏了，要先赎回' });
      }
      if (currentCity !== cityId && npcPostBlocked(cityId, id)) {
        return send(p.ws, { t: 'toast', text: `${city.name || '这座城'}最多派遣 ${npcPostLimit()} 名 NPC` });
      }
      const previousHolder = currentCity ? api.cityOwnerOf(currentCity) : null;
      dropNpcRansoms(id);
      if (currentCity !== cityId) dropNpcOffice(id);
      state.npcPosts.set(id, cityId);
      refreshNpcEconomy([p.uid, previousHolder && previousHolder.uid, api.cityOwnerOf(cityId) && api.cityOwnerOf(cityId).uid]);
      console.log(`[NPC] ${p.name} 把 ${card.name || id} 派遣到 ${city.name}`);
      return;
}

function appointableCard(uid, id) {
  const family = familyCardOf(uid, id);
  if (family) {
    if (family.phase === 'growing' || family.phase === 'pending') return { error: '这名家族成员现在不能任职' };
    const currentCity = state.npcPosts.get(id) || '';
    if (currentCity && postTone(uid, currentCity).tone === 'captive') return { error: '这名成员被俘虏了，要先赎回' };
    return { card: family, kind: 'family' };
  }
  const captive = heldCaptive(uid, id);
  if (captive) {
    if (captive.card.phase === 'growing' || captive.card.phase === 'pending') return { error: '这名俘虏现在不能任职' };
    return { card: captive.card, kind: 'captive' };
  }
  return { error: '不能任免这名 NPC' };
}

function onNpcOfficeSet(p, msg) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: '只能在对局中任免' });
  }
  const cityId = String(msg.cityId || '');
  const office = String(msg.office || '');
  const spec = CITY_OFFICES[office];
  if (!spec) return send(p.ws, { t: 'toast', text: '没有这个官职' });
  const city = api.playerCities(p).find((item) => item && item.id === cityId);
  if (!city) return send(p.ws, { t: 'toast', text: '只能在自己的城池任免' });
  const id = String(msg.id || '');
  if (!state.npcOffices) state.npcOffices = new Map();
  if (!id) {
    clearOfficeAt(cityId, office);
    refreshNpcEconomy([p.uid]);
    send(p.ws, { t: 'toast', text: `已免去${city.name || '这座城'}的${spec.name}` });
    return;
  }
  const found = appointableCard(p.uid, id);
  if (found.error) return send(p.ws, { t: 'toast', text: found.error });
  if (found.kind === 'family') {
    const busy = kinshipBusyText(id);
    if (busy) return send(p.ws, { t: 'toast', text: busy });
  }
  const currentCity = state.npcPosts.get(id) || '';
  const previousHolder = currentCity && currentCity !== cityId ? api.cityOwnerOf(currentCity) : null;
  clearOfficeAt(cityId, office);
  dropNpcOffice(id);
  if (currentCity !== cityId) {
    dropNpcRansoms(id);
    state.npcPosts.set(id, cityId);
  }
  state.npcOffices.set(id, { cityId, office });
  refreshNpcEconomy([p.uid, previousHolder && previousHolder.uid]);
  if (typeof api.noteGoalEvent === 'function') api.noteGoalEvent(p.uid, 'appointOfficial');
  send(p.ws, { t: 'toast', text: `已任命 ${found.card.name || 'NPC'} 为${spec.name}` });
  console.log(`[官员] ${p.name} 任命 ${found.card.name || id} 为 ${city.name} ${spec.name}`);
}

function onNpcCityDismiss(p, msg) {
      if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
        return send(p.ws, { t: 'toast', text: '只能在对局中遣回' });
      }
      const id = String(msg.id || '');
      const cityId = String(msg.cityId || '');
      const posted = state.npcPosts.get(id) || '';
      if (!posted || (cityId && posted !== cityId)) {
        return send(p.ws, { t: 'toast', text: '这名 NPC 不在这座城' });
      }
      const family = familyCardOf(p.uid, id);
      if (family) {
        const placed = postTone(p.uid, posted);
        if (placed.tone === 'captive') return send(p.ws, { t: 'toast', text: '被俘虏的成员不能遣回' });
        state.npcPosts.delete(id);
        dropNpcOffice(id);
        if (state.npcCaptives) state.npcCaptives.delete(id);
        dropNpcRansoms(id);
        refreshNpcEconomy([p.uid, placed.holder && placed.holder.uid]);
        send(p.ws, { t: 'toast', text: `${family.name || 'NPC'} 已遣回，位置变为未派遣` });
        return;
      }
      const captive = state.npcCaptives && state.npcCaptives.get(id);
      if (!captive || Number(captive.holderUid) !== Number(p.uid)) {
        return send(p.ws, { t: 'toast', text: '不能遣回这名 NPC' });
      }
      const card = familyCardOf(captive.ownerUid, id);
      state.npcPosts.delete(id);
      dropNpcOffice(id);
      refreshNpcEconomy([p.uid, captive.ownerUid]);
      send(p.ws, { t: 'toast', text: `${card && card.name ? card.name : 'NPC'} 已遣回，位置变为未派遣` });
      return;
}

function onNpcRecall(p, msg) {
      if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
        return send(p.ws, { t: 'toast', text: '只能在对局中召回' });
      }
      const id = String(msg.id || '');
      const card = familyCardOf(p.uid, id);
      const cityId = state.npcPosts.get(id) || '';
      if (!card || !cityId) return send(p.ws, { t: 'toast', text: '这名成员没有派遣' });
      const placed = postTone(p.uid, cityId);
      if (placed.tone === 'captive') return send(p.ws, { t: 'toast', text: '被俘虏的成员不能召回' });
      state.npcPosts.delete(id);
      dropNpcOffice(id);
      if (state.npcCaptives) state.npcCaptives.delete(id);
      dropNpcRansoms(id);
      refreshNpcEconomy([p.uid, placed.holder && placed.holder.uid]);
      console.log(`[NPC] ${p.name} 召回 ${card.name || id}`);
      return;
}

function onNpcRansomOffer(p, msg) {
      if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
        return send(p.ws, { t: 'toast', text: '只能在对局中赎回' });
      }
      const id = String(msg.id || '');
      const card = familyCardOf(p.uid, id);
      if (!card || card.phase === 'growing' || card.phase === 'pending') {
        return send(p.ws, { t: 'toast', text: '这名家族成员现在不能赎回' });
      }
      const cityId = state.npcPosts.get(id) || '';
      const placed = cityId ? postTone(p.uid, cityId) : null;
      if (!placed || placed.tone !== 'captive' || !placed.holder) {
        return send(p.ws, { t: 'toast', text: '这名成员没有被俘虏' });
      }
      if ([...state.npcRansoms.values()].some((offer) => offer && offer.npcId === id)) {
        return send(p.ws, { t: 'toast', text: '已经提出赎回，等待对方回应' });
      }
      const cityIds = [...new Set((Array.isArray(msg.cityIds) ? msg.cityIds : []).map((item) => String(item || '')).filter(Boolean))];
      const money = Math.max(0, Math.round(Number(msg.money) || 0));
      const food = Math.max(0, Math.round(Number(msg.food) || 0));
      const troops = Math.max(0, Math.round(Number(msg.troops) || 0));
      const secondary = new Set(secondaryCitiesOf(p.uid).map((city) => city.id));
      if (cityIds.some((item) => !secondary.has(item))) {
        return send(p.ws, { t: 'toast', text: '只能拿副城赎回，主城不能交出去' });
      }
      if (money > secondaryStockTotal(p.uid, 'money') || food > secondaryStockTotal(p.uid, 'food') || troops > secondaryStockTotal(p.uid, 'troops')) {
        return send(p.ws, { t: 'toast', text: '副城上的钱、粮或兵不够' });
      }
      const direct = new Set(api.directVassalUids(p.uid).map((item) => Number(item)));
      const vassalUids = [];
      for (const publicId of [...new Set((Array.isArray(msg.vassalIds) ? msg.vassalIds : []).map((item) => String(item || '')).filter(Boolean))]) {
        const target = api.roundPlayerByPublicId(publicId);
        if (!target || !direct.has(Number(target.uid))) continue;
        vassalUids.push(Number(target.uid));
      }
      if (!cityIds.length && !money && !food && !troops && !vassalUids.length) {
        return send(p.ws, { t: 'toast', text: '请至少选一项赎回条件' });
      }
      const offerId = `ransom-${p.uid}-${Date.now().toString(36)}`;
      state.npcRansoms.set(offerId, {
        id: offerId,
        npcId: id,
        fromUid: Number(p.uid),
        toUid: Number(placed.holder.uid),
        cityId,
        cityIds,
        money,
        food,
        troops,
        vassalUids,
      });
      broadcastNpcState();
      api.saveRoundSnapshotNow();
      api.notifyUid(placed.holder.uid, { t: 'toast', text: `${p.name} 请求赎回 ${card.name || 'NPC'}` });
      send(p.ws, { t: 'toast', text: '已提出赎回，等待对方同意' });
      console.log(`[NPC] ${p.name} 向 ${placed.holder.name} 赎回 ${card.name || id}`);
      return;
}

function onNpcCaptiveNoticeClose(p, msg) {
      dismissCaptiveNotice(p);
      return;
}

function onNpcRansomReply(p, msg) {
      if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
        return send(p.ws, { t: 'toast', text: '只能在对局中处理赎回' });
      }
      const offer = state.npcRansoms.get(String(msg.id || ''));
      if (!offer || Number(offer.toUid) !== Number(p.uid)) {
        return send(p.ws, { t: 'toast', text: '没有这笔赎回请求' });
      }
      const from = api.relationProfile(offer.fromUid);
      const card = familyCardOf(offer.fromUid, offer.npcId);
      if (msg.accept !== true) {
        state.npcRansoms.delete(offer.id);
        broadcastNpcState();
        api.saveRoundSnapshotNow();
        api.notifyUid(offer.fromUid, { t: 'toast', text: `${p.name} 拒绝了赎回` });
        return;
      }
      const placed = postTone(offer.fromUid, state.npcPosts.get(offer.npcId) || '');
      const secondary = new Set(secondaryCitiesOf(offer.fromUid).map((city) => city.id));
      const direct = new Set(api.directVassalUids(offer.fromUid).map((item) => Number(item)));
      const stillCaptive = placed.tone === 'captive' && placed.holder && Number(placed.holder.uid) === Number(p.uid);
      const citiesOk = offer.cityIds.every((cityId) => secondary.has(cityId));
      const stockOk = offer.money <= secondaryStockTotal(offer.fromUid, 'money')
        && offer.food <= secondaryStockTotal(offer.fromUid, 'food')
        && offer.troops <= secondaryStockTotal(offer.fromUid, 'troops');
      const vassalsOk = offer.vassalUids.every((uid) => direct.has(Number(uid)));
      if (!card || !stillCaptive || !citiesOk || !stockOk || !vassalsOk) {
        state.npcRansoms.delete(offer.id);
        broadcastNpcState();
        api.saveRoundSnapshotNow();
        return send(p.ws, { t: 'toast', text: '赎回条件已经变化，这笔请求作废' });
      }
      if (offer.vassalUids.length && api.vassalLordOf(p.uid)) {
        state.npcRansoms.delete(offer.id);
        broadcastNpcState();
        api.saveRoundSnapshotNow();
        api.notifyUid(offer.fromUid, { t: 'toast', text: `${p.name} 已有领主，不能接收附庸，赎回作废` });
        return send(p.ws, { t: 'toast', text: '你已有领主，不能接收附庸，这笔赎回作废' });
      }
      for (const cityId of offer.cityIds) api.transferSingleCity(offer.fromUid, p.uid, cityId);
      for (const key of ['money', 'food', 'troops']) {
        if (!offer[key]) continue;
        giveCityStock(p.uid, key, takeSecondaryStock(offer.fromUid, key, offer[key]));
      }
      for (const vassalUid of offer.vassalUids) api.attachVassal(p.uid, vassalUid);
      state.npcPosts.delete(offer.npcId);
      if (state.npcCaptives) state.npcCaptives.delete(offer.npcId);
      state.npcRansoms.delete(offer.id);
      refreshNpcEconomy([offer.fromUid, p.uid, ...offer.vassalUids]);
      const who = from ? from.name : '对方';
      send(p.ws, { t: 'toast', text: `已同意赎回，${card.name || 'NPC'} 回到 ${who} 名下，位置变为未派遣` });
      api.notifyUid(offer.fromUid, { t: 'toast', text: `${p.name} 同意赎回，${card.name || 'NPC'} 已变为未派遣` });
      console.log(`[NPC] ${p.name} 同意 ${who} 赎回 ${card.name || offer.npcId}`);
      return;
}

function onNpcRelease(p, msg) {
      if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
        return send(p.ws, { t: 'toast', text: '只能在对局中放弃' });
      }
      const id = String(msg.id || '');
      const releaseBusy = kinshipBusyText(id);
      if (releaseBusy) return send(p.ws, { t: 'toast', text: releaseBusy });
      const owned = state.npcOwned.get(Number(p.uid)) || [];
      if (owned.includes(id)) {
        const next = owned.filter((item) => item !== id);
        if (next.length) state.npcOwned.set(Number(p.uid), next);
        else state.npcOwned.delete(Number(p.uid));
        if (!state.npcAvailable.includes(id)) state.npcAvailable.push(id);
        dropFamilyLink(p.uid, id);
        dropBreedCount(p.uid, id);
        clearNpcPost(id);
        broadcastNpcState();
        api.saveRoundSnapshotNow();
        return;
      }
      const kids = familyKids(p.uid);
      const child = kids.find((item) => item.id === id);
      if (!child || child.phase === 'growing' || child.phase === 'pending') {
        return send(p.ws, { t: 'toast', text: '这名家族成员不能放弃' });
      }
      const nextKids = kids.filter((item) => item.id !== id);
      if (nextKids.length) state.offspring.set(Number(p.uid), nextKids);
      else state.offspring.delete(Number(p.uid));
      dropFamilyLink(p.uid, id);
      dropBreedCount(p.uid, id);
      clearNpcPost(id);
      send(p.ws, npcViewFor(p.uid));
      api.saveRoundSnapshotNow();
      return;
}

function onNpcChildAbandon(p, msg) {
      if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
        return send(p.ws, { t: 'toast', text: '只能在对局中放弃后代' });
      }
      const id = String(msg.id || '');
      const kids = familyKids(p.uid);
      const child = kids.find((item) => item.id === id && item.phase === 'pending');
      if (!child) return send(p.ws, { t: 'toast', text: '没有待抚养的后代' });
      const nextKids = kids.filter((item) => item.id !== id);
      if (nextKids.length) state.offspring.set(Number(p.uid), nextKids);
      else state.offspring.delete(Number(p.uid));
      send(p.ws, npcViewFor(p.uid));
      api.saveRoundSnapshotNow();
      return;
}

function onNpcChildRaise(p, msg) {
      if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
        return send(p.ws, { t: 'toast', text: '只能在对局中抚养后代' });
      }
      const id = String(msg.id || '');
      const name = String(msg.name || '').trim();
      if (!name || [...name].length > 8) return send(p.ws, { t: 'toast', text: '请先给后代起一个 1–8 个字的名字' });
      if (familySize(p.uid) >= familyMax()) {
        return send(p.ws, { t: 'toast', text: 'NPC数量已超限额，需要先放弃一个NPC' });
      }
      const kids = familyKids(p.uid);
      const child = kids.find((item) => item.id === id && item.phase === 'pending');
      if (!child) return send(p.ws, { t: 'toast', text: '没有待抚养的后代' });
      child.name = name;
      child.phase = 'growing';
      child.growStart = state.day;
      state.offspring.set(Number(p.uid), kids);
      send(p.ws, npcViewFor(p.uid));
      api.saveRoundSnapshotNow();
      announceBirth(p, child, name);
      return;
}

export const wsHandlers = {
  'npc-draw': onNpcDraw,
  'npc-abandon': onNpcAbandon,
  'npc-acquire': onNpcAcquire,
  'gender-set': onGenderSet,
  'kinship-propose': onKinshipPropose,
  'kinship-reject': onKinshipReject,
  'kinship-accept': onKinshipAccept,
  'npc-marry': onNpcMarry,
  'npc-divorce': onNpcDivorce,
  'npc-breed': onNpcBreed,
  'npc-captive-execute': onNpcCaptiveExecute,
  'npc-captive-notify': onNpcCaptiveNotify,
  'npc-captive-marry': onNpcCaptiveMarry,
  'npc-captive-station': onNpcCaptiveStation,
  'npc-captive-recall': onNpcCaptiveRecall,
  'npc-captive-breed': onNpcCaptiveBreed,
  'npc-station': onNpcStation,
  'npc-office-set': onNpcOfficeSet,
  'npc-city-dismiss': onNpcCityDismiss,
  'npc-recall': onNpcRecall,
  'npc-ransom-offer': onNpcRansomOffer,
  'npc-captive-notice-close': onNpcCaptiveNoticeClose,
  'npc-ransom-reply': onNpcRansomReply,
  'npc-release': onNpcRelease,
  'npc-child-abandon': onNpcChildAbandon,
  'npc-child-raise': onNpcChildRaise,
};
export const httpClaims = [];
export function handleHttp(_req, _res, _url) {
  return false;
}
