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

const FACTION_COLORS = [
  { key: 'teal', name: '青', hex: '#3fe0c8' },
  { key: 'amber', name: '琥珀', hex: '#e8b45a' },
  { key: 'red', name: '赤红', hex: '#e0564f' },
  { key: 'blue', name: '蔚蓝', hex: '#4aa3e0' },
  { key: 'violet', name: '紫罗兰', hex: '#9d7ce8' },
  { key: 'green', name: '草绿', hex: '#6fbf5f' },
  { key: 'orange', name: '橙', hex: '#ef8a3a' },
  { key: 'magenta', name: '品红', hex: '#d9609f' },
  { key: 'steel', name: '银灰', hex: '#a7b3b1' },
  { key: 'indigo', name: '深蓝', hex: '#5b7ce0' },
  { key: 'gold', name: '金', hex: '#d3c04a' },
  { key: 'white', name: '白', hex: '#e8f2f0' },
];

const FACTION_BADGES = [
  { key: 'star', glyph: '★' },
  { key: 'hex', glyph: '⬢' },
  { key: 'triangle', glyph: '▲' },
  { key: 'diamond', glyph: '◆' },
  { key: 'spark', glyph: '✦' },
  { key: 'rosette', glyph: '❖' },
  { key: 'rook', glyph: '♜' },
  { key: 'cross', glyph: '✚' },
  { key: 'pentagon', glyph: '⬟' },
  { key: 'burst', glyph: '✹' },
  { key: 'circle', glyph: '◈' },
  { key: 'ring', glyph: '⬣' },
];

/** 开局随机徽章文字。同一局里尽量不重复。 */
const OPENING_BADGE_TEXTS = [
  '甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸',
  '子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉',
  '乾', '坤', '震', '巽',
];

function factionBadgeForColor(raw) {
  const canonical = api.canonicalColor(raw);
  const hex = canonical ? canonical.hex : (String(raw || '').match(/^#[0-9a-f]{6}$/i) ? String(raw) : FACTION_COLORS[0].hex);
  const index = Math.max(0, FACTION_COLORS.findIndex((item) => item.hex === hex));
  const badge = FACTION_BADGES[index % FACTION_BADGES.length];
  return { key: badge.key, glyph: badge.glyph, color: hex };
}

function vassalLordOf(uid) {
  return state.vassalInfo.get(uid)?.lordUid || '';
}

function factionRootUid(uid) {
  return factionRootFrom(uid, vassalLordOf) || uid;
}

function normalizeFactionBadgeText(raw) {
  return Array.from(String(raw || '').replace(/\s+/g, '')).slice(0, 2).join('');
}

function normalizeFactionBadgeColor(raw) {
  const text = String(raw || '').trim();
  return /^#[0-9a-f]{6}$/i.test(text) ? text.toLowerCase() : '';
}

function badgeTextColorFor(hex) {
  const color = normalizeFactionBadgeColor(hex) || FACTION_COLORS[0].hex;
  const r = parseInt(color.slice(1, 3), 16) || 0;
  const g = parseInt(color.slice(3, 5), 16) || 0;
  const b = parseInt(color.slice(5, 7), 16) || 0;
  const luma = (r * 299 + g * 587 + b * 114) / 1000;
  return luma >= 160 ? '#061312' : '#f4f7f6';
}

function shuffleCopy(list, random = Math.random) {
  const next = list.slice();
  for (let i = next.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const swap = next[i];
    next[i] = next[j];
    next[j] = swap;
  }
  return next;
}

function openingFactionBadgePlan(count, random = Math.random) {
  const size = Math.max(0, Math.floor(Number(count) || 0));
  const colors = shuffleCopy(FACTION_COLORS.map((item) => item.hex.toLowerCase()), random);
  const texts = shuffleCopy(OPENING_BADGE_TEXTS, random);
  const plan = [];
  for (let i = 0; i < size; i += 1) {
    const color = colors[i % colors.length];
    const text = texts[i % texts.length];
    plan.push({
      text,
      color,
      textColor: badgeTextColorFor(color),
    });
  }
  return plan;
}

function writeOpeningFactionBadge(player, badge) {
  if (!player || !badge) return;
  player.badgeText = badge.text;
  player.badgeColor = badge.color;
  player.badgeTextColor = badge.textColor;
  player.badgeOpenText = badge.text;
  player.badgeOpenColor = badge.color;
  player.badgeOpenTextColor = badge.textColor;
}

function clearFactionBadgeFields(player) {
  if (!player) return;
  player.badgeText = '';
  player.badgeColor = '';
  player.badgeTextColor = '';
  player.badgeOpenText = '';
  player.badgeOpenColor = '';
  player.badgeOpenTextColor = '';
}

function restoreOpeningFactionBadge(player) {
  if (!player) return false;
  const text = normalizeFactionBadgeText(player.badgeOpenText);
  const color = normalizeFactionBadgeColor(player.badgeOpenColor);
  const textColor = normalizeFactionBadgeColor(player.badgeOpenTextColor);
  if (!text && !color && !textColor) return false;
  player.badgeText = text;
  player.badgeColor = color;
  player.badgeTextColor = textColor || badgeTextColorFor(color);
  return true;
}

function assignOpeningFactionBadges(players) {
  const list = (Array.isArray(players) ? players : []).filter((player) => player && player.role === 'player');
  const pending = list.filter((player) => !normalizeFactionBadgeText(player.badgeOpenText));
  if (!pending.length) return;
  const plan = openingFactionBadgePlan(pending.length);
  pending.forEach((player, index) => writeOpeningFactionBadge(player, plan[index]));
}

function applyFactionBadgeFields(target, source) {
  if (!target || !source) return;
  target.badgeText = String(source.badgeText || '');
  target.badgeColor = String(source.badgeColor || '');
  target.badgeTextColor = String(source.badgeTextColor || '');
  target.badgeOpenText = String(source.badgeOpenText || '');
  target.badgeOpenColor = String(source.badgeOpenColor || '');
  target.badgeOpenTextColor = String(source.badgeOpenTextColor || '');
}

function effectiveFactionBadgeOf(uid) {
  const rootUid = factionRootUid(uid);
  const root = relationProfile(rootUid) || relationProfile(uid);
  const base = factionBadgeForColor(root ? root.color : '');
  const text = root ? normalizeFactionBadgeText(root.badgeText) : '';
  const color = root ? normalizeFactionBadgeColor(root.badgeColor) : '';
  const textColor = root ? normalizeFactionBadgeColor(root.badgeTextColor) : '';
  if (!text && !color && !textColor) return { ...base, textColor: '#061312' };
  return {
    key: text ? 'custom' : base.key,
    glyph: text || base.glyph,
    color: color || base.color,
    textColor: textColor || '#061312',
  };
}

function onFactionBadgeSet(p, msg) {
  if (!p) return;
  if (state.phase !== 'playing') {
    send(p.ws, { t: 'toast', text: '对局中才能设置势力徽章' });
    return;
  }
  if (factionRootUid(p.uid) !== p.uid) {
    send(p.ws, { t: 'toast', text: '只有领主，或未加入附庸和内阁的玩家，可以设置势力徽章' });
    return;
  }
  const rawText = String((msg && msg.text) || '').replace(/\s+/g, '');
  if (Array.from(rawText).length > 2) {
    send(p.ws, { t: 'toast', text: '标签文字最多两个字' });
    return;
  }
  const colorInput = String((msg && msg.color) || '').trim();
  if (colorInput && !/^#[0-9a-f]{6}$/i.test(colorInput)) {
    send(p.ws, { t: 'toast', text: '底色无效' });
    return;
  }
  const textColorInput = String((msg && msg.textColor) || '').trim();
  if (textColorInput && !/^#[0-9a-f]{6}$/i.test(textColorInput)) {
    send(p.ws, { t: 'toast', text: '文字颜色无效' });
    return;
  }
  const reset = !rawText && !colorInput && !textColorInput;
  if (reset && restoreOpeningFactionBadge(p)) {
    // 恢复开局随机到的文字和底色
  } else {
    p.badgeText = normalizeFactionBadgeText(rawText);
    p.badgeColor = normalizeFactionBadgeColor(colorInput);
    p.badgeTextColor = normalizeFactionBadgeColor(textColorInput);
  }
  const profile = relationProfile(p.uid);
  if (profile) {
    profile.badgeText = p.badgeText;
    profile.badgeColor = p.badgeColor;
    profile.badgeTextColor = p.badgeTextColor;
    profile.badgeOpenText = p.badgeOpenText || '';
    profile.badgeOpenColor = p.badgeOpenColor || '';
    profile.badgeOpenTextColor = p.badgeOpenTextColor || '';
  }
  if (typeof api.noteDirtyShell === 'function') {
    api.noteDirtyShell(p.uid);
    if (state.vassalInfo) {
      for (const vassalUid of state.vassalInfo.keys()) {
        if (factionRootUid(vassalUid) === p.uid) api.noteDirtyShell(vassalUid);
      }
    }
  }
  broadcastRelations();
  if (typeof api.saveRoundSnapshotNow === 'function') api.saveRoundSnapshotNow();
  send(p.ws, { t: 'toast', text: reset ? '势力徽章已恢复默认' : '势力徽章已更新' });
}

function detachDirectVassals(uid) {
  const direct = state.vassals && state.vassals.get(uid);
  if (!direct || !direct.size) return [];
  const detached = [...direct];
  for (const vassalUid of detached) detachVassal(vassalUid);
  return detached;
}

function checkHegemonyVictory() {
  if (state.phase !== 'playing' || api.roomMode() !== 'hegemony') return false;
  const { level, cities } = api.highestLevelCities();
  if (!cities.length) {
    if (state.settleCountdown && typeof api.cancelSettleCountdown === 'function') {
      api.cancelSettleCountdown('高级城池不再由同一势力全部占领，胜利倒计时结束');
    }
    return false;
  }
  const winnerUid = hegemonyWinnerFromOwners(
    cities.map((city) => state.cityOwners.get(city.id) || ''),
    vassalLordOf,
  );
  const winner = winnerUid && state.roundPlayers.has(winnerUid) && !state.roundLeft.has(winnerUid)
    ? relationProfile(winnerUid)
    : null;
  if (!winner) {
    if (state.settleCountdown && typeof api.cancelSettleCountdown === 'function') {
      api.cancelSettleCountdown('高级城池不再由同一势力全部占领，胜利倒计时结束');
    }
    return false;
  }
  if (state.settleCountdown) {
    if (String(state.settleCountdown.winnerUid || '') === String(winnerUid)) return true;
    if (typeof api.cancelSettleCountdown === 'function') {
      api.cancelSettleCountdown('高级城池改由其他势力全部占领，胜利倒计时结束');
    }
  }
  return api.beginSettleCountdown(
    `${winner.name} 占领全部 ${cities.length} 座 ${level} 级最高等级城池，达成争霸胜利`,
    winnerUid,
    'hegemony',
  );
}

function promptHegemonySoloIfNeeded() {
  state.hegemonySoloPromptUid = '';
  if (state.phase !== 'playing' || api.roomMode() !== 'hegemony') return '';
  const active = api.activeRoundParticipants();
  if (active.length !== 1) return '';
  state.hegemonySoloPromptUid = active[0].uid;
  return state.hegemonySoloPromptUid;
}

function sendHegemonySoloPrompt(uid) {
  if (!uid || state.hegemonySoloPromptUid !== uid) return false;
  if (state.phase !== 'playing' || api.roomMode() !== 'hegemony') return false;
  const p = state.players.get(uid);
  if (!p || !p.inGame) return false;
  send(p.ws, {
    t: 'hegemony-solo',
    text: '房间内只剩你一位玩家：选择继续争霸，继续游戏直到占领全部最高等级城池；或选择登基，立即结束本局进入结算。',
  });
  return true;
}

function enfeoffRewardOf() {
  const src = api.cfg().enfeoffReward;
  const out = { money: 0, food: 0, troops: 0, premium: 0, honor: 0 };
  if (!src || typeof src !== 'object') return out;
  for (const key of Object.keys(out)) {
    const n = Math.round(Number(src[key]));
    out[key] = Number.isFinite(n) ? Math.max(0, Math.min(9999, n)) : 0;
  }
  return out;
}

function grantEnfeoffReward(uid, reward) {
  const gained = { money: 0, food: 0, troops: 0, premium: 0, honor: 0 };
  for (const key of ['money', 'food', 'troops']) {
    const amount = Math.max(0, Math.floor(Number(reward[key]) || 0));
    if (!amount) continue;
    api.giveCityStock(uid, key, amount);
    gained[key] = amount;
  }
  const honor = Math.max(0, Math.floor(Number(reward.honor) || 0));
  if (honor) {
    const res = api.ensureRoundResources(uid);
    res.honor = (Number(res.honor) || 0) + honor;
    gained.honor = honor;
  }
  const premium = Math.max(0, Math.floor(Number(reward.premium) || 0));
  if (premium) {
    const hit = api.findUserByUid(uid);
    if (hit && hit.user) {
      hit.user.premium = api.premiumOfUser(hit.user) + premium;
      gained.premium = premium;
      api.saveAccounts();
      api.sendPremiumNow(uid);
    }
  }
  return gained;
}

function directVassalUids(uid) {
  const set = state.vassals && state.vassals.get(uid);
  if (set && set.size) return [...set];
  const rows = [];
  for (const [vassalUid, info] of state.vassalInfo || []) {
    if (info && Number(info.lordUid) === Number(uid)) rows.push(vassalUid);
  }
  return rows;
}

const DEPRIVED_BLOCKED_MESSAGES = new Set([
  'build',
  'cancel-build',
  'demolish-building',
  'enfeoff',
  'attack',
  'scheme',
  'buy',
  'recruit-troops',
  'recharge',
  'chase',
  'recall-march',
  'station-march',
  'retarget-march',
  'retarget-cell',
  'reinforce-march',
  'vassal-tax',
  'vassal-cabinet',
  'vassal-cabinet-clear',
  'vassal-gift-city',
  'kinship-propose',
  'kinship-accept',
  'kinship-reject',
  'vassal-deprive',
  'vassal-mobilize',
  'troop-conscript',
  'vassal-rebel',
  'vassal-order-reply',
  'vassal-order-cancel',
  'conscript-target-change',
  'vassal-choice',
  'trade-create',
  'trade-counter',
  'trade-accept',
  'trade-reject',
  'trade-ignore',
]);

function relationProfile(uid) {
  return api.roundProfileOf(uid);
}

function isSuzerainOf(targetUid, uid) {
  let cursor = state.vassalInfo.get(uid)?.lordUid;
  const seen = new Set();
  while (cursor && !seen.has(cursor)) {
    if (cursor === targetUid) return true;
    seen.add(cursor);
    cursor = state.vassalInfo.get(cursor)?.lordUid;
  }
  return false;
}

function vassalInfoOf(uid) {
  if (!state.vassalInfo || uid === undefined || uid === null || uid === '') return null;
  return state.vassalInfo.get(uid) || state.vassalInfo.get(Number(uid)) || state.vassalInfo.get(String(uid)) || null;
}

function isCabinetMember(vassalUid) {
  return vassalInfoOf(vassalUid)?.cabinet === true;
}

function clearCabinetForVassal(vassalUid) {
  const info = state.vassalInfo.get(vassalUid);
  if (info) info.cabinet = false;
  for (const [cityId, uid] of [...state.cityCabinet]) {
    if (uid === vassalUid) state.cityCabinet.delete(cityId);
  }
}

function adoptLegacyCityCabinet() {
  for (const vassalUid of state.cityCabinet.values()) {
    const info = state.vassalInfo.get(vassalUid);
    if (info) info.cabinet = true;
  }
  state.cityCabinet.clear();
}

function clampRecordCount(value) {
  const n = Math.round(Number(value) || 0);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, 1000000000);
}

function emptyVassalRecord(lordUid) {
  return {
    lordUid: Number(lordUid) || 0,
    reliefCount: 0,
    obeyCount: 0,
    defyCount: 0,
    obeyTroops: 0,
    reliefTroops: 0,
    assistCount: 0,
    assistLoss: 0,
    giveMoney: 0,
    giveFood: 0,
    giveTroops: 0,
    tradeMoney: 0,
    tradeFood: 0,
    tradeTroops: 0,
  };
}

function normalizeVassalRecord(raw, lordUid) {
  const base = emptyVassalRecord(lordUid);
  if (!raw || typeof raw !== 'object') return base;
  if (Number(raw.lordUid) !== Number(lordUid)) return base;
  for (const key of Object.keys(base)) {
    if (key === 'lordUid') continue;
    base[key] = clampRecordCount(raw[key]);
  }
  return base;
}

function withVassalRecord(uid, change) {
  const info = state.vassalInfo.get(uid);
  if (!info || !info.lordUid) return false;
  info.record = normalizeVassalRecord(info.record, info.lordUid);
  change(info.record);
  return true;
}

function rebelCountOf(uid) {
  if (!state.vassalRebelCounts) return 0;
  return clampRecordCount(state.vassalRebelCounts.get(Number(uid)));
}

function publicVassalRecord(uid, info) {
  const rec = normalizeVassalRecord(info && info.record, info && info.lordUid);
  return {
    reliefCount: rec.reliefCount,
    obeyCount: rec.obeyCount,
    defyCount: rec.defyCount,
    obeyTroops: rec.obeyTroops,
    reliefTroops: rec.reliefTroops,
    assistCount: rec.assistCount,
    assistLoss: rec.assistLoss,
    giveMoney: rec.giveMoney,
    giveFood: rec.giveFood,
    giveTroops: rec.giveTroops,
    tradeMoney: rec.tradeMoney,
    tradeFood: rec.tradeFood,
    tradeTroops: rec.tradeTroops,
    rebelCount: rebelCountOf(uid),
  };
}

function noteVassalRelief(uid, troops) {
  const sent = clampRecordCount(troops);
  if (sent < 1) return false;
  return withVassalRecord(uid, (rec) => {
    rec.reliefCount += 1;
    rec.reliefTroops += sent;
  });
}

function noteVassalObey(uid, troops) {
  const sent = clampRecordCount(troops);
  if (sent < 1) return false;
  return withVassalRecord(uid, (rec) => {
    rec.obeyCount += 1;
    rec.obeyTroops += sent;
  });
}

function noteVassalDefy(uid) {
  return withVassalRecord(uid, (rec) => {
    rec.defyCount += 1;
  });
}

function noteVassalRebel(uid) {
  if (!state.vassalRebelCounts) state.vassalRebelCounts = new Map();
  const key = Number(uid);
  state.vassalRebelCounts.set(key, rebelCountOf(key) + 1);
  return true;
}

function noteVassalFactionGift(uid, kind, amount) {
  const field = { money: 'giveMoney', food: 'giveFood', troops: 'giveTroops' }[kind];
  const qty = clampRecordCount(amount);
  if (!field || qty < 1) return false;
  return withVassalRecord(uid, (rec) => {
    rec[field] += qty;
  });
}

function noteVassalForeignTrade(uid, otherUid, part) {
  const kind = part && part.key;
  const field = { money: 'tradeMoney', food: 'tradeFood', troops: 'tradeTroops' }[kind];
  const qty = clampRecordCount(part && part.qty);
  if (!field || qty < 1 || !otherUid) return false;
  if (factionRootUid(uid) === factionRootUid(otherUid)) return false;
  return withVassalRecord(uid, (rec) => {
    rec[field] += qty;
  });
}

function beginVassalAssist(uid) {
  return withVassalRecord(uid, (rec) => {
    rec.assistCount += 1;
  });
}

function trackVassalAssistMarch(marchId, uid, troops) {
  const info = state.vassalInfo.get(uid);
  const sent = clampRecordCount(troops);
  if (!info || !info.lordUid || !marchId || sent < 1) return false;
  if (!state.vassalAssistPending) state.vassalAssistPending = new Map();
  state.vassalAssistPending.set(marchId, {
    uid,
    lordUid: info.lordUid,
    sent,
    refunded: 0,
  });
  return true;
}

function refundVassalAssist(marchId, troops) {
  const pending = state.vassalAssistPending;
  const row = pending && pending.get(marchId);
  if (!row) return false;
  row.refunded = Math.min(row.sent, row.refunded + clampRecordCount(troops));
  return true;
}

function sweepVassalAssist() {
  const pending = state.vassalAssistPending;
  if (!pending || !pending.size) return false;
  let changed = false;
  for (const [marchId, row] of [...pending]) {
    if (state.marches.has(marchId)) continue;
    pending.delete(marchId);
    const info = state.vassalInfo.get(row.uid);
    if (!info || Number(info.lordUid) !== Number(row.lordUid)) continue;
    const lost = Math.max(0, clampRecordCount(row.sent) - clampRecordCount(row.refunded));
    if (!lost) continue;
    withVassalRecord(row.uid, (rec) => {
      rec.assistLoss += lost;
    });
    changed = true;
  }
  if (changed) broadcastRelations();
  return changed;
}

function relationsPayload() {
  const rows = [];
  for (const [vassalUid, info] of state.vassalInfo) {
    const lordUid = info.lordUid;
    const lord = relationProfile(lordUid);
    const vassal = relationProfile(vassalUid);
    if (!lord || !vassal) continue;
    const vassalRes = api.ensureRoundResources(vassalUid);
    const out = api.dailyProductionOf(vassal);
    const rates = api.vassalTaxOf(info);
    const tribute = api.tributeRatesOf(vassalUid, info);
    const cabinet = isCabinetMember(vassalUid);
    const extort = typeof api.lordExtortView === 'function' ? api.lordExtortView(lordUid) : null;
    const showExtort = !cabinet && !!extort;
    // 卡片上的钱税、粮税只在下一轮开始到该轮结算前改成技能税率。释放当轮仍显示原税率。
    const showLevy = showExtort && extort.blink === true;
    const charge = showLevy ? { money: extort.rate, food: extort.rate } : tribute;
    const vassalCity = api.playerCity(vassal);
    const lordBadge = effectiveFactionBadgeOf(lordUid);
    rows.push({
      lordUid,
      lordId: lord.id,
      lordName: lord.name,
      lordAvatar: lord.avatar || '',
      lordBadge: lordBadge.glyph,
      lordBadgeColor: lordBadge.color,
      lordBadgeTextColor: lordBadge.textColor || '#061312',
      lordBadgeKey: lordBadge.key,
      vassalUid,
      vassalId: vassal.id,
      vassalName: vassal.name,
      vassalAvatar: vassal.avatar || '',
      taxMoneyRate: rates.money,
      taxFoodRate: rates.food,
      online: !!(state.players.get(vassalUid) && state.players.get(vassalUid).ws),
      cityId: vassalCity ? vassalCity.id : '',
      cityName: vassalCity ? vassalCity.name : '无城池',
      money: Math.max(0, Math.round(Number(vassalRes.money) || 0)),
      food: Math.max(0, Math.round(Number(vassalRes.food) || 0)),
      troops: Math.max(0, Math.round(Number(vassalRes.troops) || 0)),
      dailyMoney: Math.max(0, Math.round(Number(out.money) || 0)),
      dailyFood: Math.max(0, Math.round(Number(out.food) || 0)),
      dailyTroops: Math.max(0, Math.round(Number(out.troops) || 0)),
      taxMoney: Math.max(0, Math.floor((Number(out.money) || 0) * charge.money / 100)),
      taxFood: Math.max(0, Math.floor((Number(out.food) || 0) * charge.food / 100)),
      levyRate: showLevy ? extort.rate : null,
      levyBlink: showLevy,
      levyText: showExtort ? extort.text : '',
      cabinet,
      cabinetAt: cabinet ? Math.max(0, Math.round(Number(info.cabinetAt) || 0)) : 0,
      rebelLevel: rebelPriceOf(lordUid)[cabinet ? 'cabinet' : 'vassal'],
      rebelCost: rebelPriceLevelCost(api.cfg(), cabinet ? 'cabinet' : 'vassal', rebelPriceOf(lordUid)[cabinet ? 'cabinet' : 'vassal']),
      record: publicVassalRecord(vassalUid, info),
    });
  }
  return rows;
}

function rebelPriceOf(uid) {
  const row = state.rebelPriceLevels.get(Number(uid)) || {};
  const vassalMax = Math.max(0, Math.round(Number(api.cfg().rebelPriceMax) || 0));
  const cabinetMax = Math.max(0, Math.round(Number(api.cfg().cabinetRebelPriceMax) || 0));
  return {
    vassal: Math.max(0, Math.min(vassalMax, Math.round(Number(row.vassal) || 0))),
    cabinet: Math.max(0, Math.min(cabinetMax, Math.round(Number(row.cabinet) || 0))),
  };
}

function lordCabinetCountFor(uid) {
  const info = uid ? state.vassalInfo.get(uid) : null;
  return cabinetCountOf(info ? info.lordUid : uid);
}

function vassalCostsFor(uid) {
  return {
    ...vassalRulesPayload(),
    rebelPrice: uid ? rebelPriceOf(uid) : { vassal: 0, cabinet: 0 },
    lordCabinetCount: lordCabinetCountFor(uid),
  };
}

function cabinetMaxOf() {
  const raw = api.cfg().cabinetMax;
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return 3;
  return Math.max(0, Math.min(99, n));
}

function cabinetCountOf(lordUid) {
  let count = 0;
  for (const info of state.vassalInfo.values()) {
    if (!info || info.cabinet !== true) continue;
    if (Number(info.lordUid) !== Number(lordUid)) continue;
    count += 1;
  }
  return count;
}

function vassalRulesPayload() {
  const depriveCost = api.vassalCostOf('depriveCost');
  const defyCost = api.vassalCostOf('defyCost');
  const rebelCost = api.vassalCostOf('rebelCost');
  const taxRanges = api.vassalTaxRanges();
  return {
    cabinetMax: cabinetMaxOf(),
    depriveCost,
    defyCost,
    rebelCost,
    cabinetRebelCost: api.cabinetRebelCostOf(),
    rebelPriceMax: Math.max(0, Math.round(Number(api.cfg().rebelPriceMax) || 0)),
    cabinetRebelPriceMax: Math.max(0, Math.round(Number(api.cfg().cabinetRebelPriceMax) || 0)),
    rebelPriceLevels: Array.isArray(api.cfg().rebelPriceLevels) ? api.cfg().rebelPriceLevels : [],
    cabinetRebelPriceLevels: Array.isArray(api.cfg().cabinetRebelPriceLevels) ? api.cfg().cabinetRebelPriceLevels : [],
    taxMoneyMin: taxRanges.money.min,
    taxMoneyMax: taxRanges.money.max,
    taxFoodMin: taxRanges.food.min,
    taxFoodMax: taxRanges.food.max,
    // 旧字段兼容
    depriveCostMoney: depriveCost.money,
    defyCostMoney: defyCost.money,
    rebelCostMoney: rebelCost.money,
  };
}

function broadcastRelations() {
  const relations = relationsPayload();
  for (const player of api.roundPlayerList()) {
    send(player.ws, {
      t: 'relations',
      relations,
      vassalCosts: vassalCostsFor(player.uid),
    });
  }
  if (typeof api.pushFactionChannels === 'function') api.pushFactionChannels();
  if (typeof api.refreshMatchBotFacts === 'function') api.refreshMatchBotFacts();
}

function stashVassalRecord(vassalUid, info) {
  if (!info || !info.lordUid) return;
  if (!state.vassalRecordKeep) state.vassalRecordKeep = new Map();
  state.vassalRecordKeep.set(vassalUid, {
    lordUid: info.lordUid,
    record: normalizeVassalRecord(info.record, info.lordUid),
  });
}

function refreshCabinetMarchPace(ownerUid, lordUid) {
  if (typeof api.refreshMarchesThroughOwner === 'function') api.refreshMarchesThroughOwner(ownerUid, lordUid);
}

function detachVassal(vassalUid) {
  const info = state.vassalInfo.get(vassalUid);
  if (!info) return;
  const wasCabinet = info.cabinet === true;
  const lordUid = info.lordUid;
  stashVassalRecord(vassalUid, info);
  const set = state.vassals.get(info.lordUid);
  if (set) {
    set.delete(vassalUid);
    if (!set.size) state.vassals.delete(info.lordUid);
  }
  state.vassalInfo.delete(vassalUid);
  clearCabinetForVassal(vassalUid);
  if (state.vassalOrders) {
    for (const [id, order] of [...state.vassalOrders]) {
      if (order.vassalUid === vassalUid) dropVassalOrder(id);
    }
  }
  if (typeof api.cancelReliefForVassal === 'function') api.cancelReliefForVassal(vassalUid);
  if (wasCabinet) {
    refreshCabinetMarchPace(vassalUid, lordUid);
    if (typeof api.refreshAmbushView === 'function') api.refreshAmbushView(vassalUid);
    if (typeof api.pushLordAmbushes === 'function') api.pushLordAmbushes(lordUid);
  }
}

function vassalSecondaryText(names) {
  if (!names || !names.length) return '';
  return `，副城「${names.join('、')}」收归宗主`;
}

function attachVassal(lordUid, vassalUid, rates, options = {}) {
  if (!lordUid || !vassalUid || lordUid === vassalUid) return [];
  // 新关系只挂在最上层领主名下。被挂上的人若自己还有附庸，先把他们提到同一层，避免领主再有领主。
  const root = factionRootUid(lordUid) || lordUid;
  if (!root || root === vassalUid) return [];
  const seen = options.seen instanceof Set ? options.seen : new Set();
  if (seen.has(vassalUid)) return [];
  seen.add(vassalUid);
  for (const child of directVassalUids(vassalUid)) {
    if (child === root || child === vassalUid) continue;
    attachVassal(root, child, rates, { seen });
  }
  detachVassal(vassalUid);
  const kept = state.vassalRecordKeep && state.vassalRecordKeep.get(vassalUid);
  const record = kept && Number(kept.lordUid) === Number(root)
    ? normalizeVassalRecord(kept.record, root)
    : emptyVassalRecord(root);
  if (state.vassalRecordKeep) state.vassalRecordKeep.delete(vassalUid);
  const src = rates && typeof rates === 'object' ? rates : { money: rates, food: rates };
  state.vassalInfo.set(vassalUid, {
    lordUid: root,
    taxMoneyRate: api.clampVassalTax(src.money, 'money'),
    taxFoodRate: api.clampVassalTax(src.food, 'food'),
    record,
  });
  let set = state.vassals.get(root);
  if (!set) {
    set = new Set();
    state.vassals.set(root, set);
  }
  set.add(vassalUid);
  if (typeof api.evaluateAchievements === 'function') api.evaluateAchievements(root);
  if (typeof api.reconcileAllegianceMarches === 'function') api.reconcileAllegianceMarches(root, vassalUid);
  return [];
}

function enfeoffLandlessPlayer(p, playerId, cityId, assets = {}) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: '不在本局对局中，不能分封领地' });
  }
  if (playerHasLord(p.uid)) {
    return send(p.ws, { t: 'toast', text: '你已有领主，不能再分封附庸' });
  }
  const target = roundPlayerByPublicId(playerId);
  if (!target) return send(p.ws, { t: 'toast', text: '找不到该玩家' });
  if (target.uid === p.uid) return send(p.ws, { t: 'toast', text: '不能给自己分封领地' });
  const ownCities = api.playerCities(p);
  if (ownCities.length < 2) {
    return send(p.ws, { t: 'toast', text: '至少持有 2 座城（n+1）才能分封领地' });
  }
  if (api.playerCities(target).length) {
    return send(p.ws, { t: 'toast', text: '对方已经有城池，只有无城池玩家才能接受分封' });
  }
  const wanted = String(cityId || '');
  const mainCityId = api.designatedMainCityId(p);
  const city = wanted
    ? ownCities.find((item) => item.id === wanted)
    : ownCities.find((item) => item.id !== mainCityId) || null;
  if (!city) return send(p.ws, { t: 'toast', text: '这不是你的领地，不能分封' });
  if (city.id === mainCityId) {
    return send(p.ws, { t: 'toast', text: '主城不能分封，只能分封副城' });
  }

  // 宗主分封时可以从自己的钱粮兵里划一部分留在该城，归被分封者所有。
  // 客户端已经按当前余额限制 0..持有数，这里再做一次权威校验，避免伪造请求。
  const leave = {};
  for (const key of ['money', 'food', 'troops']) {
    const raw = assets ? assets[key] : undefined;
    // 兼容旧客户端 / 旧请求：没带这一项就按 0 处理
    const value = raw === undefined || raw === null || raw === '' ? 0 : Number(raw);
    if (!Number.isFinite(value) || value < 0) {
      return send(p.ws, { t: 'toast', text: '留在城里的钱粮兵必须是不小于 0 的整数' });
    }
    const amount = Math.floor(value);
    // 校验口径与劫掠 / 城防守军一致：只算城池库存，不含野外行军 / 驻军。
    // 若按含野外兵的总账放行，再用只扣库存的 setter 划转，会把野外兵折进库存造成兵力虚增。
    const available = key === 'troops' ? api.cityTroopsOfPlayer(p.uid) : api.playerCityStockTotal(p.uid, key);
    if (amount > available) {
      return send(p.ws, { t: 'toast', text: `留在城里的${key === 'money' ? '钱' : key === 'food' ? '粮' : '兵'}不能超过你城中现有的数量` });
    }
    leave[key] = amount;
  }
  // 划转只动城池库存：直接用资源视图赋值会把宗主自己的野外兵重复折进库存
  for (const key of ['money', 'food', 'troops']) {
    if (leave[key] > 0) api.applyCityStockDelta(p.uid, key, -leave[key]);
  }

  // 先把这座城自己的建筑从宗主名下剥离，再连同归属一起转给被分封者
  const primaryBefore = api.playerCity(p)?.id || '';
  const allBuildings = state.roundBuildings.get(p.uid) || [];
  const moved = [];
  const kept = [];
  for (const entry of allBuildings) {
    const entryCity = entry && entry.cityId ? entry.cityId : primaryBefore;
    if (entryCity === city.id) moved.push({ ...entry, cityId: city.id });
    else kept.push(entry);
  }
  state.roundBuildings.set(p.uid, kept);
  const targetBuildings = state.roundBuildings.get(target.uid) || [];
  state.roundBuildings.set(target.uid, targetBuildings.concat(moved));

  // 城池资产随城走：建筑已经迁移；钱粮兵等城池归属落定后再划转（见下）
  const cityLevel = api.cityLevelOf(city);
  // 分封后恢复该玩家的本局操作权：清掉「已被剥夺」的禁用标记
  state.roundDeprived.delete(target.uid);

  api.unbindCityFromPlayer(city.id);
  api.bindCityToPlayer(target, city.id);
  // 划转必须在 bindCityToPlayer 之后：被分封者此前没有城池，先写总账会因为
  // 「没有可落账的城」被静默丢弃；这里直接加到这座分封城的库存。
  for (const key of ['money', 'food', 'troops']) {
    if (leave[key] > 0) api.applyCityStockDelta(target.uid, key, leave[key]);
  }
  target.cityIds = [city.id];
  target.cityId = city.id;
  target.homeCityId = city.id;
  const profile = state.roundProfiles.get(target.uid);
  if (profile) {
    profile.cityId = city.id;
    profile.homeCityId = city.id;
    profile.cityIds = target.cityIds.slice();
  }
  state.cityAssignments.set(target.uid, city.id);
  const onlineOwner = state.players.get(p.uid);
  if (onlineOwner) onlineOwner.dailyOutput = api.dailyProductionOf(onlineOwner);
  const onlineTarget = state.players.get(target.uid);
  if (onlineTarget) onlineTarget.dailyOutput = api.dailyProductionOf(onlineTarget);
  // 直接分封不设定税率，默认 0%；宗主后续可在「附属」面板调整。
  attachVassal(p.uid, target.uid, 0);
  const reward = grantEnfeoffReward(p.uid, enfeoffRewardOf());
  const rewardText = api.costTextOf(reward);

  api.broadcastResources();
  broadcastRelations();
  api.broadcastLobby();

  const order = api.playerCities(target).findIndex((item) => item.id === city.id);
  const multiplier = api.cityMultiplierFor(target, city);
  const cityPayload = {
    id: city.id,
    name: city.name,
    color: city.color,
    level: cityLevel,
    x: city.x,
    y: city.y,
    order: Math.max(0, order),
    incomeMultiplier: multiplier,
    buildingCount: api.buildingsOfCity(target, city.id).length,
    daily: api.cityDailyOutputOf(target, city),
    assets: { ...leave },
  };
  const leaveText =
    [
      leave.money ? `钱 ${leave.money}` : '',
      leave.food ? `粮 ${leave.food}` : '',
      leave.troops ? `兵 ${leave.troops}` : '',
    ]
      .filter(Boolean)
      .join(' / ') || '未留钱粮兵';
  if (target.ws) {
    send(target.ws, {
      t: 'city-granted',
      city: cityPayload,
      lord: { id: p.id, name: p.name },
      text: `${p.name} 将「${city.name}」分封给你，城里有 ${leaveText}，你成为其附庸`,
    });
    send(target.ws, {
      t: 'toast',
      text: `${p.name} 将「${city.name}」分封给你，城里有 ${leaveText}，你成为其附庸`,
    });
  }
  send(p.ws, {
    t: 'toast',
    text: rewardText === '免费'
      ? `已将「${city.name}」分封给 ${target.name}，留下 ${leaveText}，对方成为你的附庸`
      : `已将「${city.name}」分封给 ${target.name}，留下 ${leaveText}，对方成为你的附庸，你获得 ${rewardText}`,
  });

  // 城池归属变化后重新判断在线玩家操作权（客户端也会按资源包中的 cities 解锁）
  if (onlineTarget && onlineTarget.ws) {
    send(onlineTarget.ws, {
      t: 'ops-unlocked',
      text: '已获得领地，游戏操作区已恢复',
    });
  }
  api.sendTo(api.roundPlayerList(), {
    t: 'city-enfeoffed',
    by: { id: p.id, name: p.name },
    to: { id: target.id, name: target.name },
    city: cityPayload,
    text: `${p.name} 将领地「${city.name}」分封给无城玩家 ${target.name}`,
  });
  api.saveRoundSnapshotNow();
  console.log(`[分封] ${p.name} 将 ${city.name} 分封给 ${target.name}${rewardText === '免费' ? '' : `，奖励 ${rewardText}`}`);
  checkHegemonyVictory();
  api.checkHonorVictory();
  return true;
}

function vassalRequestCooldownMs() {
  const n = Math.round(Number(api.cfg().vassalRequestCooldownSeconds));
  if (!Number.isFinite(n)) return 30 * 1000;
  return Math.max(0, Math.min(600, n)) * 1000;
}

function vassalRequestKind(kind) {
  return kind === 'apply' ? 'apply' : 'invite';
}

function vassalRequestCooldownKey(fromUid, targetUid, kind) {
  const base = `${fromUid}:${targetUid}`;
  return vassalRequestKind(kind) === 'apply' ? `apply:${base}` : base;
}

function vassalRequestCooldownUntil(fromUid, targetUid, kind) {
  if (!state.vassalRequestCooldowns) return 0;
  return Math.max(0, Number(state.vassalRequestCooldowns.get(vassalRequestCooldownKey(fromUid, targetUid, kind))) || 0);
}

function rememberVassalRequestCooldown(fromUid, targetUid, kind) {
  const wait = vassalRequestCooldownMs();
  if (wait <= 0) return 0;
  if (!state.vassalRequestCooldowns) state.vassalRequestCooldowns = new Map();
  const until = Date.now() + wait;
  state.vassalRequestCooldowns.set(vassalRequestCooldownKey(fromUid, targetUid, kind), until);
  return until;
}

function playerHasLord(uid) {
  return !!vassalInfoOf(uid);
}

function playerIsLord(uid) {
  const direct = state.vassals.get(uid);
  if (direct && direct.size) return true;
  for (const info of state.vassalInfo.values()) {
    if (info && Number(info.lordUid) === Number(uid)) return true;
  }
  return false;
}

function flushVassalRequestCooldowns(uid) {
  const online = state.players.get(uid);
  if (!online || !online.ws || !state.vassalRequestCooldowns) return;
  const now = Date.now();
  const cooldowns = [];
  for (const [key, until] of [...state.vassalRequestCooldowns]) {
    if (Number(until) <= now) {
      state.vassalRequestCooldowns.delete(key);
      continue;
    }
    const parts = String(key).split(':');
    const apply = parts[0] === 'apply';
    const from = apply ? parts[1] : parts[0];
    const target = apply ? parts[2] : parts[1];
    if (String(from) !== String(uid)) continue;
    const profile = relationProfile(target) || relationProfile(Number(target));
    if (!profile || !profile.id) continue;
    cooldowns.push({
      targetId: profile.id,
      until: Number(until),
      kind: apply ? 'apply' : 'invite',
    });
  }
  if (cooldowns.length) send(online.ws, { t: 'vassal-request-cooldowns', cooldowns });
}

function cabinetSeatReason(lordUid) {
  const cabinetMax = cabinetMaxOf();
  if (cabinetMax <= 0) return '当前规则不允许组成内阁';
  if (cabinetCountOf(lordUid) >= cabinetMax) return `内阁人数已满，上限 ${cabinetMax} 人`;
  return '';
}

/** 玩家操作面板的邀请、申请直接结成内阁。领主是邀请方，或申请时的被申请者。 */
function appointJoinedCabinet(lordUid, vassalUid, noticeText) {
  const info = state.vassalInfo.get(vassalUid);
  if (!info || Number(info.lordUid) !== Number(lordUid)) return false;
  const lord = relationProfile(lordUid) || state.players.get(lordUid);
  state.vassalInfo.set(vassalUid, {
    ...info,
    cabinet: true,
    cabinetAt: Number(info.cabinetAt) || Date.now(),
    cabinetNotice: true,
    cabinetNoticeLordName: (lord && lord.name) || '',
    cabinetNoticeText: noticeText,
  });
  if (typeof api.reconcileAllegianceMarches === 'function') {
    api.reconcileAllegianceMarches(lordUid, vassalUid, { attacks: false });
  }
  refreshCabinetMarchPace(vassalUid, lordUid);
  if (typeof api.pushLordAmbushes === 'function') api.pushLordAmbushes(lordUid);
  return true;
}

function requestVassal(p, playerId, kind) {
  const mode = vassalRequestKind(kind);
  const verb = mode === 'apply' ? '申请内阁' : '邀请内阁';
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: `不在本局对局中，不能${verb}` });
  }
  const target = roundPlayerByPublicId(playerId);
  if (!target) return send(p.ws, { t: 'toast', text: '找不到该玩家' });
  if (target.uid === p.uid) return send(p.ws, { t: 'toast', text: `不能向自己${verb}` });
  if (mode === 'apply') {
    if (playerHasLord(p.uid)) return send(p.ws, { t: 'toast', text: '你已有领主，不能申请内阁' });
    if (playerIsLord(p.uid)) return send(p.ws, { t: 'toast', text: '你已是领主，不能申请内阁' });
    if (playerHasLord(target.uid)) {
      return send(p.ws, { t: 'toast', text: '对方已有领主，不能接受申请内阁' });
    }
    if (isSuzerainOf(p.uid, target.uid)) {
      return send(p.ws, { t: 'toast', text: '对方是你的附庸，不能申请内阁' });
    }
  } else {
    if (playerHasLord(p.uid)) {
      return send(p.ws, { t: 'toast', text: '你已有领主，不能邀请内阁' });
    }
    if (isCabinetMember(target.uid)) return send(p.ws, { t: 'toast', text: '对方已是内阁，不能接受邀请内阁' });
    if (playerHasLord(target.uid)) return send(p.ws, { t: 'toast', text: '对方已有领主，不能接受邀请内阁' });
    if (playerIsLord(target.uid)) return send(p.ws, { t: 'toast', text: '对方已是领主，不能接受邀请内阁' });
    if (isSuzerainOf(target.uid, p.uid)) {
      return send(p.ws, { t: 'toast', text: '对方是你的领主，不能邀请内阁' });
    }
  }
  const prospectLordUid = mode === 'apply' ? target.uid : p.uid;
  const seatReason = cabinetSeatReason(prospectLordUid);
  if (seatReason) return send(p.ws, { t: 'toast', text: seatReason });
  const targetOnline = state.players.get(target.uid);
  if (!canReceiveWithoutSocket(targetOnline)) {
    return send(p.ws, { t: 'toast', text: `对方当前不在线，无法接收${verb}` });
  }
  const cooldownLeft = vassalRequestCooldownUntil(p.uid, target.uid, mode) - Date.now();
  if (cooldownLeft > 0) {
    const seconds = Math.max(1, Math.ceil(cooldownLeft / 1000));
    return send(p.ws, { t: 'toast', text: `还需 ${seconds} 秒才能再次向 ${target.name} ${verb}` });
  }

  for (const [id, old] of state.vassalRequests) {
    if (old.fromUid === p.uid && old.targetUid === target.uid && vassalRequestKind(old.kind) === mode) {
      state.vassalRequests.delete(id);
    }
  }
  const requestId = `R-${state.nextVassalRequestId++}`;
  const request = {
    id: requestId,
    kind: mode,
    fromUid: p.uid,
    targetUid: target.uid,
    createdAt: Date.now(),
    expiresAt: Date.now() + 5 * 60 * 1000,
  };
  state.vassalRequests.set(requestId, request);
  if (typeof api.refreshMatchBotFacts === 'function') api.refreshMatchBotFacts();
  const until = rememberVassalRequestCooldown(p.uid, target.uid, mode);
  send(targetOnline.ws, {
    t: 'vassal-request',
    requestId,
    kind: mode,
    from: { id: p.id, name: p.name },
    expiresAt: request.expiresAt,
  });
  send(p.ws, {
    t: 'vassal-request-sent',
    kind: mode,
    targetId: target.id,
    targetName: target.name,
    until,
  });
  send(p.ws, { t: 'toast', text: `已向 ${target.name} ${verb}，等待对方同意或拒绝` });
  api.saveRoundSnapshotNow();
  console.log(`[内阁] ${p.name} 向 ${target.name} ${verb}`);
  return true;
}

function resolveVassalRequest(p, msg) {
  const requestId = String(msg.requestId || '');
  const request = state.vassalRequests.get(requestId);
  if (!request || request.targetUid !== p.uid) {
    return send(p.ws, { t: 'toast', text: '内阁请求已失效' });
  }
  state.vassalRequests.delete(requestId);
  const requester = state.players.get(request.fromUid);
  if (!requester) return send(p.ws, { t: 'toast', text: '发起方已不在本局' });
  const requesterName = requester.name || '对方';
  const mode = vassalRequestKind(request.kind);
  const verb = mode === 'apply' ? '申请内阁' : '邀请内阁';
  if (Date.now() > Number(request.expiresAt)) {
    send(p.ws, { t: 'toast', text: `${verb}已过期` });
    send(requester.ws, { t: 'toast', text: `${p.name} 未在时限内回应你的${verb}，请求已过期` });
    return true;
  }
  if (msg.accept !== true) {
    send(p.ws, { t: 'toast', text: `已拒绝 ${requesterName} 的${verb}` });
    send(requester.ws, { t: 'toast', text: `${p.name} 拒绝了你的${verb}` });
    return true;
  }
  let lordUid = request.fromUid;
  let vassalUid = p.uid;
  if (mode === 'apply') {
    if (playerHasLord(request.fromUid)) {
      const reason = '发起方已有领主';
      send(p.ws, { t: 'toast', text: `${verb}未能建立：${reason}` });
      send(requester.ws, { t: 'toast', text: `${p.name} 同意了你的${verb}，但关系未能建立：${reason}` });
      return true;
    }
    if (playerIsLord(request.fromUid)) {
      const reason = '发起方已是领主';
      send(p.ws, { t: 'toast', text: `${verb}未能建立：${reason}` });
      send(requester.ws, { t: 'toast', text: `${p.name} 同意了你的${verb}，但关系未能建立：${reason}` });
      return true;
    }
    if (playerHasLord(p.uid)) {
      const reason = '你已有领主';
      send(p.ws, { t: 'toast', text: `${verb}未能建立：${reason}` });
      send(requester.ws, { t: 'toast', text: `${p.name} 同意了你的${verb}，但关系未能建立：${reason}` });
      return true;
    }
    if (isSuzerainOf(request.fromUid, p.uid)) {
      const reason = '对方是你的上级，不能反向结成内阁';
      send(p.ws, { t: 'toast', text: reason });
      send(requester.ws, { t: 'toast', text: `${p.name} 同意了你的${verb}，但关系未能建立：${reason}` });
      return true;
    }
    lordUid = p.uid;
    vassalUid = request.fromUid;
  } else {
    if (playerHasLord(request.fromUid)) {
      const reason = '发起方已有领主';
      send(p.ws, { t: 'toast', text: `${verb}未能建立：${reason}` });
      send(requester.ws, { t: 'toast', text: `${p.name} 同意了你的${verb}，但关系未能建立：${reason}` });
      return true;
    }
    if (playerHasLord(p.uid) || playerIsLord(p.uid)) {
      const reason = playerIsLord(p.uid) && !playerHasLord(p.uid) ? '你已是领主' : '你已有领主';
      send(p.ws, { t: 'toast', text: `${verb}未能建立：${reason}` });
      send(requester.ws, { t: 'toast', text: `${p.name} 同意了你的${verb}，但关系未能建立：${reason}` });
      return true;
    }
    if (isSuzerainOf(p.uid, request.fromUid)) {
      const reason = '对方在你麾下，不能反向结成内阁';
      send(p.ws, { t: 'toast', text: reason });
      send(requester.ws, { t: 'toast', text: `${p.name} 同意了你的${verb}，但关系未能建立：${reason}` });
      return true;
    }
  }
  const seatReason = cabinetSeatReason(lordUid);
  if (seatReason) {
    send(p.ws, { t: 'toast', text: `${verb}未能建立：${seatReason}` });
    send(requester.ws, { t: 'toast', text: `${p.name} 同意了你的${verb}，但关系未能建立：${seatReason}` });
    return true;
  }
  const movedCities = attachVassal(lordUid, vassalUid, { money: 0, food: 0 });
  const movedText = vassalSecondaryText(movedCities);
  const lordName = mode === 'apply' ? (p.name || '领主') : requesterName;
  const vassalName = mode === 'apply' ? requesterName : (p.name || '内阁');
  const noticeText = `${lordName} 与你结成内阁。你已成为其内阁。税收为 0。领主获胜时你一并视为胜利。`;
  appointJoinedCabinet(lordUid, vassalUid, noticeText);
  broadcastRelations();
  api.broadcastResources();
  api.saveRoundSnapshotNow();
  if (mode === 'apply') {
    send(p.ws, { t: 'toast', text: `${requesterName} 已成为你的内阁，你成为其领主，税收为 0${movedText}` });
    send(requester.ws, { t: 'toast', text: `${p.name} 同意了你的申请内阁，你已成为其内阁，税收为 0${movedText}` });
  } else {
    send(p.ws, { t: 'toast', text: `你已成为 ${requesterName} 的内阁，税收为 0${movedText}` });
    send(requester.ws, { t: 'toast', text: `${p.name} 同意了你的邀请内阁，已成为你的内阁${movedText}` });
  }
  flushCabinetNotice(vassalUid);
  api.sendTo(api.roundPlayerList(), { t: 'sys', text: `${vassalName} 成为 ${lordName} 的内阁${movedText}` });
  console.log(`[内阁] ${p.name} 接受 ${requesterName} 的${verb}`);
  checkHegemonyVictory();
  return true;
}

function cabinetApplyCooldownMs() {
  const n = Math.round(Number(api.cfg().cabinetApplyCooldownSeconds));
  if (!Number.isFinite(n)) return 30 * 1000;
  return Math.max(0, Math.min(600, n)) * 1000;
}

function cabinetApplyCooldownUntil(vassalUid) {
  if (!state.cabinetApplyCooldowns) return 0;
  return Math.max(0, Number(state.cabinetApplyCooldowns.get(String(vassalUid))) || 0);
}

function rememberCabinetApplyCooldown(vassalUid) {
  const wait = cabinetApplyCooldownMs();
  if (wait <= 0) return 0;
  if (!state.cabinetApplyCooldowns) state.cabinetApplyCooldowns = new Map();
  const until = Date.now() + wait;
  state.cabinetApplyCooldowns.set(String(vassalUid), until);
  return until;
}

function dropExpiredCabinetApplies() {
  if (!state.cabinetApplyRequests) return;
  const now = Date.now();
  for (const [id, request] of [...state.cabinetApplyRequests]) {
    if (!request || now > Number(request.expiresAt)) state.cabinetApplyRequests.delete(id);
  }
}

function pendingCabinetApplyFrom(vassalUid) {
  dropExpiredCabinetApplies();
  if (!state.cabinetApplyRequests) return null;
  for (const request of state.cabinetApplyRequests.values()) {
    if (request && Number(request.fromUid) === Number(vassalUid)) return request;
  }
  return null;
}

function sendCabinetApplyState(uid) {
  const online = state.players.get(uid);
  if (!online || !online.ws) return;
  const until = cabinetApplyCooldownUntil(uid);
  const now = Date.now();
  if (until <= now && state.cabinetApplyCooldowns) state.cabinetApplyCooldowns.delete(String(uid));
  const pending = pendingCabinetApplyFrom(uid);
  send(online.ws, {
    t: 'vassal-cabinet-apply-state',
    until: until > now ? until : 0,
    pendingExpiresAt: pending ? Number(pending.expiresAt) : 0,
  });
}

function sendCabinetApplyPopup(request) {
  const lord = state.players.get(request.targetUid);
  const from = relationProfile(request.fromUid) || state.players.get(request.fromUid);
  if (!lord || !lord.ws || !from) return;
  send(lord.ws, {
    t: 'vassal-cabinet-apply',
    requestId: request.id,
    from: { id: from.id, name: from.name },
    expiresAt: request.expiresAt,
  });
}

function flushCabinetApplyState(uid) {
  sendCabinetApplyState(uid);
  if (!state.cabinetApplyRequests) return;
  dropExpiredCabinetApplies();
  for (const request of state.cabinetApplyRequests.values()) {
    if (!request || Number(request.targetUid) !== Number(uid)) continue;
    sendCabinetApplyPopup(request);
  }
}

function requestCabinetApply(p) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: '不在本局对局中，不能申请内阁' });
  }
  const info = state.vassalInfo.get(p.uid);
  if (!info) return send(p.ws, { t: 'toast', text: '你还不是附庸，不能申请内阁' });
  if (info.cabinet === true) return send(p.ws, { t: 'toast', text: '你已经是内阁' });
  if (playerIsLord(p.uid)) return send(p.ws, { t: 'toast', text: '你已是领主，不能申请内阁' });
  if (playerHasLord(info.lordUid)) return send(p.ws, { t: 'toast', text: '领主之上还有领主，不能申请内阁' });
  const lord = relationProfile(info.lordUid) || state.players.get(info.lordUid);
  if (!lord) return send(p.ws, { t: 'toast', text: '找不到领主' });
  const cabinetMax = cabinetMaxOf();
  if (cabinetMax <= 0) return send(p.ws, { t: 'toast', text: '当前规则不允许申请内阁' });
  if (cabinetCountOf(info.lordUid) >= cabinetMax) {
    return send(p.ws, { t: 'toast', text: `领主的内阁人数已满，上限 ${cabinetMax} 人` });
  }
  const lordOnline = state.players.get(info.lordUid);
  if (!canReceiveWithoutSocket(lordOnline)) {
    return send(p.ws, { t: 'toast', text: '领主当前不在线，无法接收申请' });
  }
  const cooldownLeft = cabinetApplyCooldownUntil(p.uid) - Date.now();
  if (cooldownLeft > 0) {
    const seconds = Math.max(1, Math.ceil(cooldownLeft / 1000));
    sendCabinetApplyState(p.uid);
    return send(p.ws, { t: 'toast', text: `还需 ${seconds} 秒才能再次申请内阁` });
  }
  const pending = pendingCabinetApplyFrom(p.uid);
  if (pending) {
    sendCabinetApplyState(p.uid);
    return send(p.ws, { t: 'toast', text: '已在等待领主回应' });
  }
  if (!state.cabinetApplyRequests) state.cabinetApplyRequests = new Map();
  if (!state.nextCabinetApplyId) state.nextCabinetApplyId = 1;
  const requestId = `C-${state.nextCabinetApplyId++}`;
  const request = {
    id: requestId,
    fromUid: p.uid,
    targetUid: info.lordUid,
    createdAt: Date.now(),
    expiresAt: Date.now() + 5 * 60 * 1000,
  };
  state.cabinetApplyRequests.set(requestId, request);
  if (typeof api.refreshMatchBotFacts === 'function') api.refreshMatchBotFacts();
  sendCabinetApplyPopup(request);
  sendCabinetApplyState(p.uid);
  send(p.ws, { t: 'toast', text: `已向 ${lord.name || '领主'} 申请内阁，等待对方同意或拒绝` });
  console.log(`[内阁] ${p.name} 向 ${lord.name || '领主'} 申请内阁`);
  return true;
}

function resolveCabinetApply(p, msg) {
  const requestId = String(msg.requestId || '');
  const request = state.cabinetApplyRequests && state.cabinetApplyRequests.get(requestId);
  if (!request || Number(request.targetUid) !== Number(p.uid)) {
    return send(p.ws, { t: 'toast', text: '内阁申请已失效' });
  }
  state.cabinetApplyRequests.delete(requestId);
  const applicant = state.players.get(request.fromUid) || relationProfile(request.fromUid);
  const applicantOnline = state.players.get(request.fromUid);
  const applicantName = (applicant && applicant.name) || '附庸';
  const tellApplicant = (text) => {
    if (applicantOnline && applicantOnline.ws) send(applicantOnline.ws, { t: 'toast', text });
    sendCabinetApplyState(request.fromUid);
  };
  if (Date.now() > Number(request.expiresAt)) {
    send(p.ws, { t: 'toast', text: '内阁申请已过期' });
    tellApplicant('领主未在时限内回应，可以再次申请内阁');
    return true;
  }
  if (msg.accept !== true) {
    const until = rememberCabinetApplyCooldown(request.fromUid);
    tellApplicant(`${p.name} 拒绝了你的内阁申请`);
    send(p.ws, { t: 'toast', text: `已拒绝 ${applicantName} 的内阁申请` });
    if (until) api.saveRoundSnapshotNow();
    console.log(`[内阁] ${p.name} 拒绝 ${applicantName} 的内阁申请`);
    return true;
  }
  const info = state.vassalInfo.get(request.fromUid);
  if (!info || Number(info.lordUid) !== Number(p.uid)) {
    send(p.ws, { t: 'toast', text: `${applicantName} 已不是你的附庸` });
    tellApplicant('内阁申请未能通过：你已不是该领主的附庸');
    return true;
  }
  if (info.cabinet === true) {
    send(p.ws, { t: 'toast', text: `${applicantName} 已经是内阁` });
    tellApplicant('你已经是内阁');
    return true;
  }
  if (playerIsLord(request.fromUid)) {
    send(p.ws, { t: 'toast', text: `${applicantName} 已是领主，不能成为内阁` });
    tellApplicant('你已是领主，不能申请内阁');
    return true;
  }
  if (playerHasLord(p.uid)) {
    send(p.ws, { t: 'toast', text: '你之上还有领主，不能再收内阁' });
    tellApplicant('领主之上还有领主，不能申请内阁');
    return true;
  }
  const cabinetMax = cabinetMaxOf();
  if (cabinetCountOf(p.uid) >= cabinetMax) {
    const text = cabinetMax <= 0 ? '当前规则不允许设置内阁' : `内阁人数已满，上限 ${cabinetMax} 人`;
    send(p.ws, { t: 'toast', text: text });
    tellApplicant(`${p.name} 同意了你的内阁申请，但${text}`);
    return true;
  }
  state.vassalInfo.set(request.fromUid, {
    ...info,
    cabinet: true,
    cabinetAt: Number(info.cabinetAt) || Date.now(),
    cabinetNotice: true,
    cabinetNoticeLordName: p.name,
    cabinetNoticeText: `${p.name} 同意了你的内阁申请。税收变为 0。领主获胜时你一并视为胜利。`,
  });
  api.saveRoundSnapshotNow();
  if (typeof api.reconcileAllegianceMarches === 'function') {
    api.reconcileAllegianceMarches(p.uid, request.fromUid, { attacks: false });
  }
  refreshCabinetMarchPace(request.fromUid, p.uid);
  if (typeof api.pushLordAmbushes === 'function') api.pushLordAmbushes(p.uid);
  broadcastRelations();
  send(p.ws, { t: 'toast', text: `${applicantName} 已成为内阁，税收为 0` });
  sendCabinetApplyState(request.fromUid);
  flushCabinetNotice(request.fromUid);
  console.log(`[内阁] ${p.name} 同意 ${applicantName} 的内阁申请`);
  return true;
}

function transferVassalTree(lordUid, vassalUid, rates, options = {}) {
  const descendants = [];
  const seen = new Set([vassalUid]);
  const walk = (uid) => {
    for (const child of state.vassals.get(uid) || []) {
      if (seen.has(child) || child === lordUid) continue;
      seen.add(child);
      descendants.push(child);
      walk(child);
    }
  };
  walk(vassalUid);
  const moved = [];
  for (const child of descendants) moved.push(...attachVassal(lordUid, child, rates, options));
  moved.push(...attachVassal(lordUid, vassalUid, rates, options));
  return moved;
}

function collectDailyTribute(days = 1) {
  const period = Math.max(1, Math.round(Number(days) || 1));
  const totals = { money: 0, food: 0 };
  for (const [vassalUid, info] of state.vassalInfo) {
    const vassal = relationProfile(vassalUid);
    const lord = relationProfile(info.lordUid);
    if (!vassal || !lord) continue;
    const out = api.dailyProductionOf(vassal);
    const vassalRes = api.ensureRoundResources(vassalUid);
    const lordRes = api.ensureRoundResources(info.lordUid);
    const baseRates = api.tributeRatesOf(vassalUid, info);
    const rates = typeof api.lordTributeRates === 'function'
      ? api.lordTributeRates(info.lordUid, baseRates, vassalUid)
      : baseRates;
    if (rates !== baseRates && typeof api.noteLordSkillHit === 'function') {
      const rate = Math.round(Number(rates.money) || 0);
      api.noteLordSkillHit(
        info.lordUid,
        vassalUid,
        `你的「横征暴敛」在本轮结算命中了 ${vassal.name}，税率按 ${rate}% 征收`,
        `${lord.name} 的「横征暴敛」在本轮结算命中了你，税率按 ${rate}% 征收`,
      );
    }
    const moneyRate = rates.money / 100;
    const foodRate = rates.food / 100;
    const moneyTax = Math.max(0, Math.min(Math.floor(Number(vassalRes.money) || 0), Math.floor((Number(out.money) || 0) * moneyRate * period)));
    const foodTax = Math.max(0, Math.min(Math.floor(Number(vassalRes.food) || 0), Math.floor((Number(out.food) || 0) * foodRate * period)));
    if (moneyTax > 0) {
      vassalRes.money -= moneyTax;
      lordRes.money += moneyTax;
      totals.money += moneyTax;
    }
    if (foodTax > 0) {
      vassalRes.food -= foodTax;
      lordRes.food += foodTax;
      totals.food += foodTax;
    }
  }
  if (typeof api.finishLordTribute === 'function') api.finishLordTribute();
  return totals;
}

function raidBuildingName(entry, pending) {
  const id = typeof api.buildingIdOf === 'function' ? api.buildingIdOf(entry) : (entry && entry.id);
  const catalog = typeof api.roomBuildings === 'function' ? api.roomBuildings() : [];
  const def = catalog.find((item) => item && item.id === id);
  const name = (entry && entry.name) || (def && def.name) || id || '建筑';
  return pending ? `${name}（在建）` : name;
}

function raidClearBuildTimer(pending) {
  const timer = pending && pending.key ? state.buildTimerByKey.get(pending.key) : null;
  if (!timer) return;
  clearTimeout(timer);
  state.buildTimers.delete(timer);
  state.buildTimerByKey.delete(pending.key);
}

function raidRemovedText(names, scope) {
  const label = scope === 'inner' ? '城内建筑' : scope === 'outer' ? '城外建筑' : '建筑';
  if (!names.length) return `，这座城没有${label}`;
  if (names.length <= 6) return `，拆除${names.join('、')}`;
  return `，拆除这座城的 ${names.length} 座${label}`;
}

function raidDemolishChoice() {
  const innerFn = typeof api.raidDemolishInnerBuildings === 'function';
  const outerFn = typeof api.raidDemolishOuterBuildings === 'function';
  if (innerFn || outerFn) {
    return {
      inner: innerFn && api.raidDemolishInnerBuildings() === true,
      outer: outerFn && api.raidDemolishOuterBuildings() === true,
    };
  }
  const legacy = typeof api.raidDemolishBuildings === 'function' && api.raidDemolishBuildings() === true;
  return { inner: legacy, outer: legacy };
}

function raidKeptPrefix(choice) {
  if (choice.inner && choice.outer) return '';
  if (choice.inner) return '城外建筑、';
  if (choice.outer) return '城内建筑、';
  return '建筑、';
}

function raidDefenderTail(choice, names) {
  if (choice.inner && choice.outer) return `，其余钱粮留下${raidRemovedText(names, 'all')}`;
  if (choice.inner) return `，其余钱粮和城外建筑留下${raidRemovedText(names, 'inner')}`;
  if (choice.outer) return `，其余钱粮和城内建筑留下${raidRemovedText(names, 'outer')}`;
  return '，其余钱粮和建筑保留';
}

function raidRatesFor(uid) {
  if (typeof api.lordRaidRates === 'function') return api.lordRaidRates(uid);
  const money = typeof api.raidMoneyPercent === 'function' ? api.raidMoneyPercent() : api.raidLootPercent();
  const food = typeof api.raidFoodPercent === 'function' ? api.raidFoodPercent() : money;
  return { money, food };
}

/** 按开关拆除被劫掠这座城的城内建筑、在建工程，以及城外农庄、市场、堡垒。不退费，不动城防。 */
function raidStripCityBuildings(cityId, options = {}) {
  const id = String(cityId || '');
  const names = [];
  let outdoor = 0;
  const inner = options.inner === true;
  const outer = options.outer === true;
  if (!id || (!inner && !outer)) return { names, outdoor };
  const ownerUid = state.cityOwners.get(id) || null;
  if (inner && !ownerUid) {
    const neutral = state.neutralCities.get(id);
    if (neutral && Array.isArray(neutral.buildings)) {
      for (const entry of neutral.buildings) names.push(raidBuildingName(entry));
      neutral.buildings = [];
    }
  } else if (inner) {
    const profile = relationProfile(ownerUid) || state.players.get(ownerUid);
    const primary = profile
      ? String((api.playerCity(profile) && api.playerCity(profile).id) || api.designatedMainCityId(profile) || '')
      : '';
    const all = state.roundBuildings.get(ownerUid) || [];
    const kept = [];
    const removed = [];
    for (const entry of all) {
      if (!entry) continue;
      const ownerCity = entry.cityId ? String(entry.cityId) : primary;
      if (ownerCity !== id) kept.push(entry);
      else {
        removed.push(entry);
        names.push(raidBuildingName(entry));
      }
    }
    state.roundBuildings.set(ownerUid, kept);
    const queue = state.roundBuildQueue.get(ownerUid) || [];
    const keptQueue = [];
    for (const pending of queue) {
      if (!pending) continue;
      const ownerCity = pending.cityId ? String(pending.cityId) : primary;
      if (ownerCity !== id) {
        keptQueue.push(pending);
        continue;
      }
      raidClearBuildTimer(pending);
      names.push(raidBuildingName(pending, true));
    }
    state.roundBuildQueue.set(ownerUid, keptQueue);
    for (const entry of removed) {
      if (typeof api.noteBarracksLost === 'function') {
        api.noteBarracksLost(ownerUid, id, api.buildingIdOf(entry));
      }
    }
  }
  if (outer && state.estates instanceof Map) {
    for (const [key, row] of [...state.estates]) {
      if (!row || String(row.cityId || '') !== id) continue;
      names.push(row.kind === 'market' ? '市场' : '农庄');
      state.estates.delete(key);
      outdoor += 1;
    }
  }
  if (outer && state.fortresses instanceof Map) {
    for (const [key, row] of [...state.fortresses]) {
      if (!row || String(row.cityId || '') !== id) continue;
      names.push('堡垒');
      state.fortresses.delete(key);
      outdoor += 1;
    }
  }
  return { names, outdoor };
}

function resolveVassalChoice(p, msg) {
  const offerId = String(msg.offerId || '');
  const action = String(msg.action || '');
  const dismissed = msg.dismissed === true;
  const offer = state.vassalOffers.get(offerId);
  const reject = (text) => (action === 'seize' ? replySeizeFailure(p, text) : send(p.ws, { t: 'toast', text }));
  if (!offer) {
    if (dismissed) return;
    return reject('这次战后选择已失效');
  }
  if (offer.attackerUid !== p.uid) return reject('只有攻方可以决定战后处理');
  if (Date.now() > offer.expiresAt) {
    expireVassalOffer(offerId);
    if (dismissed) return;
    return reject('战后选择已超时');
  }
  if (dismissed && action === 'vassal') {
    if (offer.canVassal === false) return;
    return applyVassalOffer(p, offer, {
      money: api.clampVassalTax(30, 'money'),
      food: api.clampVassalTax(30, 'food'),
    }, true);
  }
  if (action === 'seize') {
    performSeize(p, offer, msg);
    return;
  }
  if (action === 'vassal') {
    // 税率分「对钱」「对粮」两路；旧客户端只传单一 taxRate 时两个税种都用它
    const legacyRate = msg.taxRate !== undefined ? msg.taxRate : undefined;
    const rates = {
      money: Math.round(Number(msg.taxMoneyRate !== undefined ? msg.taxMoneyRate : legacyRate)),
      food: Math.round(Number(msg.taxFoodRate !== undefined ? msg.taxFoodRate : legacyRate)),
    };
    if (!api.isValidVassalTax(rates.money, 'money') || !api.isValidVassalTax(rates.food, 'food')) {
      return send(p.ws, {
        t: 'toast',
        text: `税率需在配置范围内：钱 ${api.vassalTaxRangeText('money')}%、粮 ${api.vassalTaxRangeText('food')}%`,
      });
    }
    return applyVassalOffer(p, offer, rates, false);
  }
  if (action === 'raid') {
    if (offer.neutral && api.cityOwnerOf(offer.cityId)) {
      return send(p.ws, { t: 'toast', text: '这座城已经有主' });
    }
    const defender = offer.neutral ? null : relationProfile(offer.defenderUid);
    if (!offer.neutral && !defender) return send(p.ws, { t: 'toast', text: '守方已不在本局' });
    const captiveIds = new Set(captivesPostedIn(offer.cityId, offer.defenderUid));
    if (captiveIds.size && !api.mainCityIdOf(p.uid)) {
      return send(p.ws, { t: 'toast', text: '没有主城，不能接收这座城的俘虏' });
    }
    // 只扣被攻打这一座城的钱、粮。副城和附庸的城不动。守城的兵不进劫掠。
    const rates = raidRatesFor(p.uid);
    const moneyRate = rates.money;
    const foodRate = rates.food;
    const lootNpcs = api.lootNpcsAt(offer.cityId, p.uid);
    const rawActions = Array.isArray(msg.npcActions) ? msg.npcActions : [];
    const decided = new Map();
    for (const row of rawActions) {
      const id = String(row && row.id || '');
      if (captiveIds.has(id)) continue;
      const act = row && row.action === 'execute' ? 'execute' : row && row.action === 'capture' ? 'capture' : '';
      if (!id || !act || decided.has(id) || !lootNpcs.some((item) => item.id === id)) {
        return send(p.ws, { t: 'toast', text: '城中 NPC 的处置名单已经变化，请重新选择' });
      }
      decided.set(id, act);
    }
    if (lootNpcs.some((item) => !decided.has(item.id))) {
      return send(p.ws, { t: 'toast', text: '请先处置这座城持有的每一名 NPC' });
    }
    if ([...decided.values()].includes('capture') && !api.mainCityIdOf(p.uid)) {
      return send(p.ws, { t: 'toast', text: '没有主城，不能俘虏 NPC' });
    }
    const captureCount = [...decided.values()].filter((act) => act === 'capture').length;
    if (captureCount && api.captiveCountOf(p.uid) + captureCount > api.captiveMax()) {
      return send(p.ws, { t: 'toast', text: `最多同时俘虏 ${api.captiveMax()} 名` });
    }
    const honorCost = typeof api.lordRaidHonorCost === 'function' ? api.lordRaidHonorCost(p.uid) : api.raidHonorCost();
    const honor = api.resourcesOf(p);
    const haveHonor = Math.max(0, Math.floor(Number(honor.honor) || 0));
    if (haveHonor < honorCost) {
      return send(p.ws, { t: 'toast', text: `劫掠需要 ${honorCost} 荣誉，当前荣誉 ${haveHonor}` });
    }
    if (honorCost > 0) honor.honor = haveHonor - honorCost;
    const takenMoney = offer.neutral
      ? api.lootNeutralStock(offer.cityId, 'money', moneyRate)
      : api.lootCityStock(offer.cityId, 'money', moneyRate);
    const takenFood = offer.neutral
      ? api.lootNeutralStock(offer.cityId, 'food', foodRate)
      : api.lootCityStock(offer.cityId, 'food', foodRate);
    const demolish = raidDemolishChoice();
    const removed = demolish.inner || demolish.outer
      ? raidStripCityBuildings(offer.cityId, demolish)
      : { names: [], outdoor: 0 };
    api.applyCityStockDelta(p.uid, 'money', takenMoney);
    api.applyCityStockDelta(p.uid, 'food', takenFood);
    const captured = [];
    const capturedByOwner = new Map();
    const executed = [];
    const mainId = api.mainCityIdOf(p.uid);
    const mainCity = api.mapCities().find((city) => city && city.id === mainId);
    const prisonName = mainCity ? mainCity.name : '主城';
    const touched = new Set([p.uid, offer.defenderUid]);
    for (const item of lootNpcs) {
      if (decided.get(item.id) === 'execute') {
        const removed = api.executePostedNpc(item.id);
        if (removed) {
          executed.push(removed.name);
          touched.add(removed.ownerUid);
          notifyUid(removed.ownerUid, { t: 'toast', text: `${p.name} 处死了你的 ${removed.name}，本局不会再出现` });
        }
        continue;
      }
      api.dropNpcRansoms(item.id);
      state.npcPosts.set(item.id, mainId);
      if (!state.npcCaptives) state.npcCaptives = new Map();
      state.npcCaptives.set(item.id, { holderUid: Number(p.uid), ownerUid: Number(item.ownerUid) });
      captured.push(item.name);
      touched.add(item.ownerUid);
      const ownerKey = Number(item.ownerUid);
      const bucket = capturedByOwner.get(ownerKey) || [];
      bucket.push({ ...item, place: prisonName });
      capturedByOwner.set(ownerKey, bucket);
    }
    if (!offer.neutral) settleNpcPostsOnCityTaken(offer.cityId, p.uid, offer.defenderUid, { relocate: true });
    dropVassalOffer(offerId);
    const npcText = [
      captured.length ? `俘虏 ${captured.join('、')}` : '',
      executed.length ? `处死 ${executed.join('、')}` : '',
    ].filter(Boolean).join('，');
    const honorText = honorCost > 0 ? `消耗 ${honorCost} 荣誉，` : '';
    const rateText = moneyRate === foodRate ? `${moneyRate}%` : `钱 ${moneyRate}%、粮 ${foodRate}%`;
    const removedScope = demolish.inner && demolish.outer ? 'all' : demolish.inner ? 'inner' : 'outer';
    const removedText = demolish.inner || demolish.outer ? raidRemovedText(removed.names, removedScope) : '';
    const keptBuildings = raidKeptPrefix(demolish);
    const neutralKept = demolish.inner && !demolish.outer ? '，城外建筑保留' : demolish.outer && !demolish.inner ? '，城内建筑保留' : '';
    const text = offer.neutral
      ? `${p.name} 劫掠无主城「${offer.cityName}」：${honorText}按 ${rateText} 夺取这座城的钱粮（钱 ${takenMoney}、粮 ${takenFood}），其余留在这座城，城仍无主${removedText}${neutralKept}${npcText ? `；${npcText}` : ''}`
      : `${p.name} 劫掠「${offer.cityName}」：${honorText}按 ${rateText} 夺取这座城的钱粮（钱 ${takenMoney}、粮 ${takenFood}），其余留在这座城${removedText}；${keptBuildings}副城和附庸的城不受影响${npcText ? `；${npcText}` : ''}`;
    api.sendTo(api.roundPlayerList(), { t: 'sys', text });
    const defenderOnline = state.players.get(offer.defenderUid);
    if (defenderOnline) {
      send(defenderOnline.ws, {
        t: 'toast',
        text: `你的城池「${offer.cityName}」被 ${p.name} 按 ${rateText} 劫掠：这座城失去钱 ${takenMoney}、粮 ${takenFood}${raidDefenderTail(demolish, removed.names)}；副城与附庸的城不受影响`,
      });
    }
    send(p.ws, { t: 'vassal-result', ok: true, action: 'raid', text });
    replayNote(api.recordReplayAction, p, 'vassal', { name: offer.defenderName || '对方', choice: '劫掠' });
    for (const uid of touched) {
      const online = state.players.get(uid);
      if (online) online.dailyOutput = api.dailyProductionOf(online);
    }
    api.broadcastResources();
    if (removed.outdoor > 0 && typeof api.broadcastMarchState === 'function') api.broadcastMarchState();
    api.broadcastNpcState();
    for (const [ownerUid, cards] of capturedByOwner) {
      api.notifyCaptiveCards(ownerUid, p.name, prisonName, cards);
    }
    api.saveRoundSnapshotNow();
    return;
  }
  return send(p.ws, { t: 'toast', text: offer.neutral || offer.canVassal === false ? '请选择劫掠或占领' : '请选择附庸或劫掠' });
}

function moveCityAssets(fromUid, toUid, cityId, primaryBefore) {
  const allBuildings = state.roundBuildings.get(fromUid) || [];
  const moved = [];
  const kept = [];
  for (const entry of allBuildings) {
    const entryCity = entry && entry.cityId ? entry.cityId : primaryBefore;
    if (entryCity === cityId) moved.push({ ...entry, cityId });
    else kept.push(entry);
  }
  state.roundBuildings.set(fromUid, kept);
  const targetBuildings = state.roundBuildings.get(toUid) || [];
  state.roundBuildings.set(toUid, targetBuildings.concat(moved));

  const queue = state.roundBuildQueue.get(fromUid) || [];
  const keptQueue = [];
  const movedQueue = [];
  for (const pending of queue) {
    const entryCity = pending && pending.cityId ? pending.cityId : primaryBefore;
    if (entryCity === cityId) movedQueue.push(pending);
    else keptQueue.push(pending);
  }
  state.roundBuildQueue.set(fromUid, keptQueue);
  const toQueue = state.roundBuildQueue.get(toUid) || [];
  for (const pending of movedQueue) {
    const timer = pending.key ? state.buildTimerByKey.get(pending.key) : null;
    if (timer) {
      clearTimeout(timer);
      state.buildTimers.delete(timer);
      state.buildTimerByKey.delete(pending.key);
    }
    pending.cityId = cityId;
    toQueue.push(pending);
    api.scheduleBuildCompletion(toUid, pending);
  }
  state.roundBuildQueue.set(toUid, toQueue);
}

function postedWasCaptive(cardId, ownerUid, oldOwnerUid) {
  const record = state.npcCaptives && state.npcCaptives.get(cardId);
  if (record && Number(record.holderUid) && Number(record.holderUid) !== Number(ownerUid)) return true;
  if (!oldOwnerUid) return false;
  if (Number(ownerUid) === Number(oldOwnerUid)) return false;
  if (Number(vassalLordOf(oldOwnerUid)) === Number(ownerUid)) return false;
  return true;
}

function captivesPostedIn(cityId, oldOwnerUid) {
  const wanted = String(cityId || '');
  const ids = [];
  if (!wanted || !state.npcPosts) return ids;
  for (const [cardId, postedCityId] of state.npcPosts) {
    if (postedCityId !== wanted) continue;
    const ownerUid = Number(api.familyOwnerOf(cardId));
    if (!ownerUid || !postedWasCaptive(cardId, ownerUid, oldOwnerUid)) continue;
    ids.push(cardId);
  }
  return ids;
}

function dismissCityOffice(cardId) {
  if (!state.npcOffices || !state.npcOffices.has(cardId)) return false;
  state.npcOffices.delete(cardId);
  return true;
}

/** 这座城上还挂着官职、人却已经是俘虏或已经不在城里的，把官职空出来。 */
function dismissOfficesLeftBehind(cityId) {
  if (!state.npcOffices) return 0;
  const taken = String(cityId || '');
  let count = 0;
  for (const [cardId, row] of [...state.npcOffices]) {
    if (!row || String(row.cityId) !== taken) continue;
    const posted = state.npcPosts && state.npcPosts.get(cardId) || '';
    const captive = state.npcCaptives && state.npcCaptives.get(cardId);
    if (!captive && posted === taken) continue;
    state.npcOffices.delete(cardId);
    count += 1;
  }
  return count;
}

function settleNpcPostsOnCityTaken(cityId, newOwnerUid, oldOwnerUid, options = {}) {
  const relocate = !!(options && options.relocate);
  const wasSecondary = !!(options && options.wasSecondary);
  const taken = String(cityId || '');
  const holderUid = Number(newOwnerUid);
  if (!taken || !holderUid || !state.npcPosts) return { freed: [], seized: [] };
  const mainId = api.mainCityIdOf(holderUid);
  const mainCity = mainId ? api.mapCities().find((city) => city && city.id === mainId) : null;
  const city = api.mapCities().find((item) => item && item.id === taken);
  const cityName = city ? city.name : '城池';
  const holder = relationProfile(holderUid);
  const freed = [];
  const stayed = [];
  const seized = [];
  const dismissed = [];
  const freshByOwner = new Map();
  const touched = new Set([holderUid, Number(oldOwnerUid) || 0]);
  for (const [cardId, postedCityId] of [...state.npcPosts.entries()]) {
    if (postedCityId !== taken) continue;
    const ownerUid = Number(api.familyOwnerOf(cardId));
    if (!ownerUid) continue;
    const card = api.familyCardOf(ownerUid, cardId);
    if (!card) continue;
    const name = card.name || 'NPC';
    const wasCaptive = postedWasCaptive(cardId, ownerUid, oldOwnerUid);
    const defenderMember = wasSecondary && !relocate && oldOwnerUid && ownerUid === Number(oldOwnerUid) && !wasCaptive;
    if (!wasCaptive && !defenderMember) continue;
    if (ownerUid !== holderUid && relocate && !mainId) continue;
    api.dropNpcRansoms(cardId);
    touched.add(ownerUid);
    if (defenderMember) {
      if (!state.npcCaptives) state.npcCaptives = new Map();
      state.npcCaptives.set(cardId, { holderUid, ownerUid });
      if (dismissCityOffice(cardId)) dismissed.push(name);
      seized.push(name);
      const bucket = freshByOwner.get(ownerUid) || [];
      bucket.push({ ...card, place: cityName });
      freshByOwner.set(ownerUid, bucket);
      continue;
    }
    if (ownerUid === holderUid) {
      if (state.npcCaptives) state.npcCaptives.delete(cardId);
      const stayHere = wasSecondary && !relocate;
      if (!stayHere) {
        if (mainId) state.npcPosts.set(cardId, mainId);
        else state.npcPosts.delete(cardId);
        if (dismissCityOffice(cardId)) dismissed.push(name);
      }
      (stayHere ? stayed : freed).push(name);
      notifyUid(holderUid, {
        t: 'toast',
        text: stayHere
          ? `${name} 不再是俘虏，仍派遣在「${cityName}」`
          : mainCity
            ? `${name} 不再是俘虏，已回到主城「${mainCity.name}」`
            : `${name} 不再是俘虏，目前未派遣`,
        popup: true,
      });
      continue;
    }
    if (!state.npcCaptives) state.npcCaptives = new Map();
    state.npcCaptives.set(cardId, { holderUid, ownerUid });
    if (relocate) state.npcPosts.set(cardId, mainId);
    if (dismissCityOffice(cardId)) dismissed.push(name);
    seized.push(name);
    const owner = relationProfile(ownerUid);
    notifyUid(ownerUid, {
      t: 'toast',
      text: relocate
        ? `${holder ? holder.name : '攻方'} 接收了「${cityName}」的俘虏 ${name}，现关在${mainCity ? `主城「${mainCity.name}」` : '主城'}`
        : `${holder ? holder.name : '攻方'} 占领「${cityName}」后，${name} 仍是俘虏，现归 ${holder ? holder.name : '攻方'}`,
      popup: true,
    });
  }
  const sweptOffices = dismissOfficesLeftBehind(taken);
  if (freed.length || stayed.length || seized.length || dismissed.length || sweptOffices) {
    const bits = [];
    if (stayed.length) bits.push(`${stayed.join('、')} 解除俘虏，仍派遣在这座城`);
    if (freed.length) bits.push(`${freed.join('、')} 解除俘虏并回到主城`);
    if (seized.length) {
      const captor = holder ? holder.name : '攻方';
      if (relocate) {
        bits.push(`${seized.join('、')} 转归 ${captor}，关进其主城`);
        if (dismissed.length) bits.push(`${dismissed.join('、')} 解除官职`);
      } else {
        const off = new Set(dismissed);
        const names = seized.map((name) => (off.has(name) ? `${name} 解除官职` : name));
        bits.push(`${names.join('、')} 成为 ${captor} 的俘虏，仍在这座城`);
      }
    } else if (dismissed.length) {
      bits.push(`${dismissed.join('、')} 解除官职`);
    }
    if (bits.length) api.sendTo(api.roundPlayerList(), { t: 'sys', text: `占领「${cityName}」后，${bits.join('；')}` });
    api.refreshNpcEconomy(touched);
  }
  for (const [ownerUid, cards] of freshByOwner) {
    api.notifyCaptiveCards(ownerUid, holder ? holder.name : '攻方', cityName, cards);
  }
  return { freed, stayed, seized };
}

function cancelTasksOfCity(cityId, reason) {
  const id = String(cityId || '');
  if (!id) return;
  const city = api.mapCities().find((item) => item && item.id === id);
  const cityName = (city && city.name) || '城池';
  const touched = new Set();

  for (const [key, job] of [...state.recruitJobs]) {
    if (!job || job.cityId !== id) continue;
    touched.add(job.uid);
    if (job.funded) api.refundFundedSoldier(job);
    api.refundRecruitEscrow(job);
    state.recruitJobs.delete(key);
  }

  for (const [uid, queue] of [...state.roundBuildQueue]) {
    if (!Array.isArray(queue)) continue;
    const owner = state.players.get(uid) || relationProfile(uid);
    const kept = [];
    let dropped = false;
    for (const pending of queue) {
      if (!pending || String(pending.cityId || '') !== id) {
        kept.push(pending);
        continue;
      }
      dropped = true;
      const timer = pending.key ? state.buildTimerByKey.get(pending.key) : null;
      if (timer) {
        clearTimeout(timer);
        state.buildTimers.delete(timer);
        state.buildTimerByKey.delete(pending.key);
      }
      if (owner) {
        const def = api.roomBuildings().find((item) => item && item.id === pending.id);
        const loss = Math.min(100, Math.max(0, Number(pending.cancelLoss ?? (def && def.cancelLoss)) || 0));
        const cost = pending.cost || {
          money: Math.max(0, Number(def && def.costMoney) || 0),
          food: Math.max(0, Number(def && def.costFood) || 0),
          troops: Math.max(0, Number(def && def.costTroops) || 0),
          honor: Math.max(0, Number(def && def.costHonor) || 0),
        };
        api.refundBuildCost(owner, id, cost, loss);
      }
    }
    if (!dropped) continue;
    state.roundBuildQueue.set(uid, kept);
    touched.add(uid);
  }

  for (const [uid, move] of [...state.capitalMoves]) {
    if (!move || String(move.cityId || '') !== id) continue;
    state.capitalMoves.delete(uid);
    touched.add(uid);
  }

  for (const uid of touched) {
    api.sendTransportTasks(uid);
    const online = state.players.get(uid);
    if (online && online.ws) {
      send(online.ws, { t: 'toast', text: reason || `「${cityName}」被占领，该城的任务已取消` });
    }
  }
  if (touched.size) api.broadcastResources();
}

function transferSingleCity(fromUid, toUid, cityId) {
  const target = state.players.get(toUid) || state.roundProfiles.get(toUid);
  const source = relationProfile(fromUid);
  if (!target || !source || fromUid === toUid) return false;
  if (state.cityOwners.get(cityId) !== fromUid) return false;
  cancelTasksOfCity(cityId);
  const primaryBefore = api.playerCity(source)?.id || '';
  moveCityAssets(fromUid, toUid, cityId, primaryBefore);
  api.unbindCityFromPlayer(cityId);
  api.bindCityToPlayer(target, cityId);
  api.syncRoundProfileCities(fromUid);
  api.syncRoundProfileCities(toUid);
  settleNpcPostsOnCityTaken(cityId, toUid, fromUid, {
    wasSecondary: !!primaryBefore && primaryBefore !== cityId,
  });
  const onlineFrom = state.players.get(fromUid);
  if (onlineFrom) onlineFrom.dailyOutput = api.dailyProductionOf(onlineFrom);
  const onlineTo = state.players.get(toUid);
  if (onlineTo) onlineTo.dailyOutput = api.dailyProductionOf(onlineTo);
  if (typeof api.releaseFallenCityRecruits === 'function') api.releaseFallenCityRecruits(cityId);
  return true;
}

function notifyUid(uid, payload) {
  const online = state.players.get(uid);
  if (online && online.ws) send(online.ws, payload);
}

function settlePlayerCityCapture(battle, claimUid) {
  const defenderUid = battle.defender && battle.defender.uid ? battle.defender.uid : '';
  if (!defenderUid || !battle.cityId || !claimUid) return;
  openVassalOffer(battle, claimUid);
}

function captureAllowsVassal(defender, cityId) {
  if (!defender) return false;
  return offerAllowsVassal({
    capturedCityId: cityId,
    mainCityId: api.vassalMainCityId(defender),
    defenderIsVassal: !!vassalLordOf(defender.uid),
  });
}

function applyVassalOffer(p, offer, rates, auto, cause) {
  const fail = (text) => {
    if (auto) dropVassalOffer(offer.id);
    if (p && p.ws) send(p.ws, { t: 'toast', text });
  };
  const defender = relationProfile(offer.defenderUid);
  if (!defender) return fail('守方已不在本局');
  const defenderMain = api.vassalMainCityId(defender);
  if (!captureAllowsVassal(defender, offer.cityId)) {
    return fail('副城不能收为附庸，请选择劫掠或占领');
  }
  const cityStays = offer.cityId === defenderMain;
  if (cityStays && captivesPostedIn(offer.cityId, offer.defenderUid).length && !api.mainCityIdOf(p.uid)) {
    return fail('没有主城，不能接收这座城的俘虏');
  }
  const suzerainUid = factionRootUid(p.uid) || p.uid;
  const suzerain = relationProfile(suzerainUid) || p;
  const movedCities = transferVassalTree(suzerainUid, offer.defenderUid, rates, { keepSecondary: true });
  const ownerNow = api.cityOwnerOf(offer.cityId);
  if (ownerNow && Number(ownerNow.uid) === Number(offer.defenderUid)) {
    settleNpcPostsOnCityTaken(offer.cityId, p.uid, offer.defenderUid, { relocate: true });
  }
  dropVassalOffer(offer.id);
  const shieldText = shieldTextForResolve(offer);
  const lordName = suzerain.name || p.name;
  const autoText = cause === 'broken'
    ? '主城被攻破，尚未选择，'
    : (auto ? '超时未选择，' : '');
  const text = suzerainUid === p.uid
    ? `${autoText}${p.name} 收 ${defender.name} 为附庸，税率 ${api.vassalTaxText(rates)}，${defender.name} 原有的附庸一并转归 ${p.name}${vassalSecondaryText(movedCities)}${shieldText}`
    : `${autoText}${p.name} 打下主城，${defender.name} 成为 ${lordName} 的附庸，税率 ${api.vassalTaxText(rates)}，${defender.name} 原有的附庸一并转归 ${lordName}${vassalSecondaryText(movedCities)}${shieldText}`;
  api.sendTo(api.roundPlayerList(), { t: 'sys', text });
  const defenderOnline = state.players.get(offer.defenderUid);
  if (defenderOnline) {
    send(defenderOnline.ws, {
      t: 'toast',
      text: `${lordName} 成为你的宗主，每日需按 ${api.vassalTaxText(rates)} 的税率缴纳税钱与税粮`,
    });
  }
  if (p && p.ws) send(p.ws, { t: 'vassal-result', ok: true, action: 'vassal', text });
  replayNote(api.recordReplayAction, p, 'vassal', { name: defender.name, choice: '附庸' });
  broadcastRelations();
  api.broadcastResources();
  api.broadcastNpcState();
  api.saveRoundSnapshotNow();
  checkHegemonyVictory();
}

function clearVassalOfferTimer(offer) {
  if (offer && offer.timer) {
    clearTimeout(offer.timer);
    offer.timer = null;
  }
}

function seizeGarrisonSeconds() {
  const n = Math.round(Number(api.cfg().seizeGarrisonSeconds));
  if (!Number.isFinite(n)) return 30;
  return Math.max(1, Math.min(600, n));
}

function clearGarrisonTimer(offer) {
  if (offer && offer.garrisonTimer) {
    clearTimeout(offer.garrisonTimer);
    offer.garrisonTimer = null;
  }
}

function zeroSeizeMessage(offer) {
  return {
    garrisons: api.seizeGarrisonRows(offer).map((row) => ({ marchId: row.marchId, troops: 0 })),
  };
}
function dropVassalOffer(offerId) {
  const offer = state.vassalOffers.get(offerId);
  if (!offer) return;
  clearVassalOfferTimer(offer);
  clearGarrisonTimer(offer);
  api.releaseSeizeHold(offer);
  notifyDefenderOfferClosed(offer);
  if (offer.cityId && typeof api.releaseFallenCityRecruits === 'function') {
    api.releaseFallenCityRecruits(offer.cityId);
  }
  state.vassalOffers.delete(offerId);
}

function clearVassalOffers() {
  for (const offer of state.vassalOffers.values()) {
    clearVassalOfferTimer(offer);
    clearGarrisonTimer(offer);
    notifyDefenderOfferClosed(offer);
  }
  state.vassalOffers.clear();
}

function armVassalOfferDeadline(offer) {
  clearVassalOfferTimer(offer);
  const wait = Math.max(0, Number(offer.expiresAt) - Date.now());
  offer.timer = setTimeout(() => expireVassalOffer(offer.id), wait);
}

function expireSeizeGarrison(offerId) {
  const offer = state.vassalOffers.get(offerId);
  if (!offer || offer.resolved) return;
  offer.garrisonTimer = null;
  const attacker = state.players.get(offer.attackerUid) || relationProfile(offer.attackerUid);
  if (!attacker) {
    dropVassalOffer(offerId);
    return;
  }
  performSeize(attacker, offer, zeroSeizeMessage(offer), 'timeout');
}

function replySeizeFailure(p, text) {
  if (!p || !p.ws) return;
  send(p.ws, { t: 'toast', text });
  send(p.ws, { t: 'vassal-result', ok: false, action: 'seize', text });
}

function performSeize(p, offer, msg, reason) {
  if (!offer || offer.resolved || !state.vassalOffers.has(offer.id)) return false;
  const timeout = reason === 'timeout';
  if (offer.neutral) {
    if (api.cityOwnerOf(offer.cityId)) {
      if (p.ws) replySeizeFailure(p, '这座城已经有主');
      return false;
    }
    const plan = api.planOfferSeize(offer, msg);
    if (!plan.ok) {
      if (p.ws) replySeizeFailure(p, plan.error);
      return false;
    }
    offer.resolved = true;
    clearGarrisonTimer(offer);
    const stayed = api.applySeizeGarrisonSplits(offer, plan.splits, { deposit: false });
    if (stayed === null) {
      offer.resolved = false;
      if (p.ws) replySeizeFailure(p, '可留守的部队已经变化，请重新设置');
      return false;
    }
    const captured = api.captureNeutralCity(offer.cityId, p.uid, {
      garrison: stayed,
      garrisonStacks: offer.garrisonStacks,
    });
    if (!captured) {
      const stacks = Array.isArray(offer.garrisonStacks) ? offer.garrisonStacks : [];
      if (stacks.length) {
        for (const stack of stacks) api.addTroopsToPlayer(p.uid, stack.troops, stack.unitType);
      } else if (stayed > 0) api.addTroopsToPlayer(p.uid, stayed);
      if (p.ws) replySeizeFailure(p, '这座城已经不在');
      offer.resolved = false;
      return false;
    }
    api.parkSeizeRemainderAtOrigin(offer);
    dropVassalOffer(offer.id);
    const shieldText = shieldTextForResolve(offer);
    const stayText = stayed > 0 ? `，留守 ${stayed} 兵转入该城` : (timeout ? '，超时未设置，默认不驻军' : '');
    const text = `${p.name} 占领无主城「${offer.cityName || '目标城池'}」${stayText}${shieldText}`;
    if (p.ws) send(p.ws, { t: 'vassal-result', ok: true, action: 'seize', text, garrison: stayed });
    if (typeof api.tutorialNote === 'function') {
      api.tutorialNote(p.uid, { kind: 'capture', cityId: offer.cityId });
    }
    if (typeof api.tutorialOnCapture === 'function') api.tutorialOnCapture(p.uid, offer.cityId);
    api.broadcastMarchState();
    api.broadcastResources();
    return true;
  }
  const defender = relationProfile(offer.defenderUid);
  if (!defender) {
    if (p.ws) replySeizeFailure(p, '守方已不在本局');
    return false;
  }
  if (!offer.daggerSeize && captureAllowsVassal(defender, offer.cityId)) {
    if (p.ws) replySeizeFailure(p, '这是对方主城，请选择收为附庸或劫掠');
    return false;
  }
  const plan = api.planOfferSeize(offer, msg);
  if (!plan.ok) {
    if (p.ws) replySeizeFailure(p, plan.error);
    return false;
  }
  if (!transferSingleCity(offer.defenderUid, p.uid, offer.cityId)) {
    if (p.ws) replySeizeFailure(p, '这座城已经不归对方所有');
    return false;
  }
  if (typeof api.noteCityCaptured === 'function') api.noteCityCaptured(p.uid);
  offer.resolved = true;
  clearGarrisonTimer(offer);
  const stayed = api.applySeizeGarrisonSplits(offer, plan.splits);
  if (stayed === null) {
    offer.resolved = false;
    if (p.ws) replySeizeFailure(p, '可留守的部队已经变化，请重新设置');
    return false;
  }
  api.parkSeizeRemainderAtOrigin(offer);
  dropVassalOffer(offer.id);
  const shieldText = shieldTextForResolve(offer);
  const cityName = offer.cityName || '目标城池';
  const stayText = stayed > 0
    ? `，留守 ${stayed} 兵转入该城`
    : (timeout ? '，超时未设置，默认不驻军' : '，没有留下守军');
  const text = `${p.name} 占领 ${defender.name} 的「${cityName}」${stayText}${shieldText}，只取得这座城，${defender.name} 并未成为附庸`;
  api.sendTo(api.roundPlayerList(), { t: 'sys', text });
  const defenderOnline = state.players.get(offer.defenderUid);
  if (defenderOnline) {
    send(defenderOnline.ws, {
      t: 'toast',
      text: stayed > 0
        ? `「${cityName}」被 ${p.name} 占领，对方留守 ${stayed} 兵，你并未成为附庸`
        : `「${cityName}」被 ${p.name} 占领，你并未成为附庸`,
    });
  }
  if (p.ws) send(p.ws, { t: 'vassal-result', ok: true, action: 'seize', text, garrison: stayed });
  const seizedCity = api.mapCities().find((item) => item && item.id === offer.cityId);
  if (seizedCity && typeof api.announceOccupiedCity === 'function') api.announceOccupiedCity(seizedCity, p);
  api.broadcastMarchState();
  api.broadcastResources();
  api.saveRoundSnapshotNow();
  checkHegemonyVictory();
  return true;
}

function onVassalGarrisonStart(p, msg) {
  const offer = state.vassalOffers.get(String(msg.offerId || ''));
  if (!offer || offer.attackerUid !== p.uid || offer.canVassal !== false || offer.resolved) return;
  send(p.ws, {
    t: 'vassal-garrison-deadline',
    offerId: offer.id,
    garrisonExpiresAt: offer.expiresAt,
    seizeGarrisonSeconds: seizeGarrisonSeconds(),
  });
}

function onVassalGarrisonCancel(p, msg) {
  const offer = state.vassalOffers.get(String(msg.offerId || ''));
  if (!offer || offer.attackerUid !== p.uid || offer.resolved) return;
  clearGarrisonTimer(offer);
  offer.garrisonExpiresAt = 0;
}

function expireVassalOffer(offerId) {
  const offer = state.vassalOffers.get(offerId);
  if (!offer || !state.vassalOffers.has(offerId)) return;
  offer.timer = null;
  if (!offer.canVassal) {
    expireSeizeGarrison(offerId);
    return;
  }
  const attacker = state.players.get(offer.attackerUid) || relationProfile(offer.attackerUid);
  if (!attacker) {
    dropVassalOffer(offerId);
    return;
  }
  applyVassalOffer(attacker, offer, {
    money: api.clampVassalTax(30, 'money'),
    food: api.clampVassalTax(30, 'food'),
  }, true);
}

function vassalOfferPayload(offer) {
  const defender = relationProfile(offer.defenderUid);
  const taxRanges = api.vassalTaxRanges();
  return {
    t: 'vassal-offer',
    role: 'attacker',
    offerId: offer.id,
    cityId: offer.cityId,
    cityName: offer.cityName,
    defenderId: offer.defenderId || (defender && defender.id) || '',
    defenderName: offer.neutral ? '无主' : (offer.defenderName || (defender && defender.name) || '守方'),
    canVassal: offer.canVassal !== false,
    daggerSeize: offer.daggerSeize === true,
    neutral: offer.neutral === true,
    expiresAt: offer.expiresAt,
    seizeGarrisonSeconds: seizeGarrisonSeconds(),
    minTaxMoneyRate: taxRanges.money.min,
    maxTaxMoneyRate: taxRanges.money.max,
    minTaxFoodRate: taxRanges.food.min,
    maxTaxFoodRate: taxRanges.food.max,
    defaultTaxMoneyRate: api.clampVassalTax(30, 'money'),
    defaultTaxFoodRate: api.clampVassalTax(30, 'food'),
    npcs: api.publicLootNpcs(api.lootNpcsAt(offer.cityId, offer.attackerUid)),
    ...(() => {
      const rates = raidRatesFor(offer.attackerUid);
      const choice = raidDemolishChoice();
      return {
        raidPercent: rates.money,
        raidMoneyPercent: rates.money,
        raidFoodPercent: rates.food,
        raidDemolishInnerBuildings: choice.inner,
        raidDemolishOuterBuildings: choice.outer,
        raidDemolishBuildings: choice.inner && choice.outer,
      };
    })(),
    raidHonorCost: typeof api.lordRaidHonorCost === 'function' ? api.lordRaidHonorCost(offer.attackerUid) : api.raidHonorCost(),
    attackerTroops: offer.canVassal === false ? api.seizeGarrisonAvailable(offer) : 0,
    garrisonMarches: offer.canVassal === false ? api.seizeGarrisonRows(offer) : [],
    originCityName: offer.originCityName || '',
  };
}

function defenderBreakPayload(offer) {
  const attacker = relationProfile(offer.attackerUid);
  return {
    t: 'vassal-defender-wait',
    offerId: offer.id,
    cityId: offer.cityId,
    cityName: offer.cityName,
    attackerName: offer.attackerName || (attacker && attacker.name) || '攻方',
    canVassal: offer.canVassal !== false,
    daggerSeize: offer.daggerSeize === true,
    expiresAt: offer.expiresAt,
  };
}

/** 城破提示弹出时已经开始的保护，结算时不再重开。旧存档没有这标记时，仍在结算时补上。 */
function shieldTextForResolve(offer) {
  if (offer && offer.shieldFromBreak) return '';
  const shieldUntil = api.armOccupationShield(offer.cityId);
  return shieldUntil ? `，占领保护 ${api.occupationShieldDays()} 天` : '';
}

function notifyDefenderOffer(offer) {
  const defender = state.players.get(offer.defenderUid);
  if (defender && defender.ws) send(defender.ws, defenderBreakPayload(offer));
}

function notifyDefenderOfferClosed(offer) {
  if (!offer || !offer.canVassal) return;
  const defender = state.players.get(offer.defenderUid);
  if (defender && defender.ws) send(defender.ws, { t: 'vassal-offer-close', offerId: offer.id });
}

function dismissDefenderBreakNotice(p, msg) {
  const offer = state.vassalOffers.get(String(msg.offerId || ''));
  if (!offer || Number(offer.defenderUid) !== Number(p.uid) || offer.canVassal) return;
  offer.defenderClosed = true;
}

function flushVassalOffers(uid) {
  const online = state.players.get(uid);
  if (!online || !online.ws) return;
  for (const offer of [...state.vassalOffers.values()]) {
    const isAttacker = Number(offer.attackerUid) === Number(uid);
    const isDefender = Number(offer.defenderUid) === Number(uid);
    if (!isAttacker && !isDefender) continue;
    if (Date.now() > Number(offer.expiresAt)) {
      if (isAttacker) expireVassalOffer(offer.id);
      continue;
    }
    if (isAttacker) send(online.ws, vassalOfferPayload(offer));
    if (isDefender && (offer.canVassal || !offer.defenderClosed)) send(online.ws, defenderBreakPayload(offer));
  }
}

function holdInboundOwnCitiesForSeize() {
  // 还在路上的部队不拉到城下。占领窗口关闭前继续前进，窗口关闭后才返程。
  return 0;
}

function recallNonGarrisonInbound(cityId, cityName, attackerUid, now, reason) {
  if (!cityId || !attackerUid) return 0;
  let turned = 0;
  for (const march of [...state.marches.values()]) {
    if (!march || String(march.targetCityId || '') !== String(cityId)) continue;
    if (!shouldRecallOnCityBreak(march, attackerUid)) continue;
    if (march.seizeHold) continue;
    api.beginReturn(march, march.troops, now, 'capture');
    turned += 1;
  }
  if (turned > 0) {
    api.sendTo(api.roundPlayerList(), {
      t: 'sys',
      text: reason === 'close'
        ? `「${cityName || '目标城池'}」占领窗口已关闭，尚未抵达的部队开始返程`
        : `「${cityName || '目标城池'}」城破选择已弹出，尚未抵达的部队沿原路返回`,
    });
  }
  return turned;
}

function attachMarchToSeizeOffer(offer, march, cell) {
  if (!offer || !march || offer.canVassal !== false) return false;
  if (!api.marchFromOwnCity(march, offer.attackerUid)) return false;
  api.holdAttackerForSeize(march, march.troops, cell || march.target);
  march.seizeOfferId = offer.id;
  if (!offer.garrisonMarchIds.includes(march.id)) offer.garrisonMarchIds.push(march.id);
  const name = march.homeCityName || '';
  const names = String(offer.originCityName || '').split('、').filter(Boolean);
  if (name && !names.includes(name)) names.push(name);
  offer.originCityName = names.join('、');
  if (!offer.attackerMarchId) offer.attackerMarchId = march.id;
  if (!offer.originCityId) offer.originCityId = api.marchOriginCityId(march);
  const online = state.players.get(offer.attackerUid);
  if (online && online.ws) send(online.ws, vassalOfferPayload(offer));
  return true;
}

function pendingCityBreakOffer(cityId, attackerUid) {
  for (const offer of state.vassalOffers.values()) {
    if (!offer || String(offer.cityId) !== String(cityId)) continue;
    if (Number(offer.attackerUid) !== Number(attackerUid)) continue;
    return offer;
  }
  return null;
}

/** 守方自己的主城即将弹出附庸提示时，先把守方还没处置的主城城破收成附庸。 */
function settleAttackerVassalOffers(uid) {
  const attacker = state.players.get(uid) || relationProfile(uid);
  if (!attacker) return;
  const rates = {
    money: api.clampVassalTax(30, 'money'),
    food: api.clampVassalTax(30, 'food'),
  };
  for (const offer of [...state.vassalOffers.values()]) {
    if (!offer || offer.canVassal === false) continue;
    if (Number(offer.attackerUid) !== Number(uid)) continue;
    applyVassalOffer(attacker, offer, rates, true, 'broken');
  }
}

function openVassalOffer(battle, attackerUid) {
  const neutral = !!(battle && battle.neutral);
  const defender = battle.defender && battle.defender.uid ? battle.defender : null;
  if ((!defender && !neutral) || !battle.cityId || !attackerUid) return false;
  const attacker = state.players.get(attackerUid) || relationProfile(attackerUid);
  if (!attacker) return false;
  for (const [id, old] of [...state.vassalOffers]) {
    if (old.attackerUid === attackerUid && old.cityId === battle.cityId) dropVassalOffer(id);
  }
  const offerId = `V-${state.nextVassalOfferId++}`;
  const defenderProfile = defender ? relationProfile(defender.uid) : null;
  const daggerSeize = !!(battle && battle.daggerSeize);
  const canVassal = neutral || daggerSeize ? false : captureAllowsVassal(defenderProfile, battle.cityId);
  if (canVassal && defender) settleAttackerVassalOffers(defender.uid);
  const offer = {
    id: offerId,
    neutral,
    attackerUid,
    defenderUid: defender ? defender.uid : 0,
    defenderId: defender ? defender.id || '' : '',
    defenderName: neutral ? '无主' : (defender.name || '守方'),
    attackerName: attacker.name || '攻方',
    cityId: battle.cityId,
    cityName: battle.cityName || '目标城池',
    expiresAt: canVassal
      ? Date.now() + 5 * 60 * 1000
      : Date.now() + seizeGarrisonSeconds() * 1000,
    canVassal,
    attackerMarchId: '',
    garrisonMarchIds: [],
    returnedTroops: 0,
    returnCityId: '',
    originCityId: '',
    originCityName: '',
    daggerSeize,
    timer: null,
  };
  if (!canVassal) {
    const ids = Array.isArray(battle.garrisonMarchIds) ? battle.garrisonMarchIds : [];
    const names = [];
    for (const id of ids) {
      const march = state.marches.get(id);
      if (!march || !march.seizeHold) continue;
      march.seizeOfferId = offer.id;
      offer.garrisonMarchIds.push(id);
      const name = march.homeCityName || '';
      if (name && !names.includes(name)) names.push(name);
    }
    offer.attackerMarchId = offer.garrisonMarchIds[0] || '';
    const first = offer.attackerMarchId ? state.marches.get(offer.attackerMarchId) : null;
    offer.originCityId = first ? api.marchOriginCityId(first) : '';
    offer.originCityName = names.join('、');
    holdInboundOwnCitiesForSeize(battle.cityId, attackerUid, battle.target, offer.garrisonMarchIds);
    for (const id of offer.garrisonMarchIds) {
      const march = state.marches.get(id);
      if (!march || !march.seizeHold) continue;
      if (march.seizeOfferId === offer.id) continue;
      march.seizeOfferId = offer.id;
      const name = march.homeCityName || '';
      if (name && !names.includes(name)) names.push(name);
    }
    offer.originCityName = names.join('、');
    if (!offer.attackerMarchId) offer.attackerMarchId = offer.garrisonMarchIds[0] || '';
    if (!offer.originCityId) {
      const held = offer.attackerMarchId ? state.marches.get(offer.attackerMarchId) : null;
      offer.originCityId = held ? api.marchOriginCityId(held) : '';
    }
    offer.waitingReturnMarchIds = [];
    for (const id of battle.waitingReturnMarchIds || []) {
      const march = state.marches.get(id);
      if (!march || !march.seizeHold) continue;
      march.seizeOfferId = offer.id;
      offer.waitingReturnMarchIds.push(id);
    }
  }
  state.vassalOffers.set(offerId, offer);
  offer.shieldFromBreak = true;
  const shieldUntil = api.armOccupationShield(offer.cityId);
  if (shieldUntil) {
    api.sendTo(api.roundPlayerList(), {
      t: 'sys',
      text: `「${offer.cityName || '城池'}」城破提示已弹出，占领保护 ${api.occupationShieldDays()} 天`,
    });
  }
  armVassalOfferDeadline(offer);
  if (offer.canVassal !== false) {
    recallNonGarrisonInbound(offer.cityId, offer.cityName, attackerUid, Date.now());
  }
  const online = state.players.get(attackerUid);
  if (online && online.ws) {
    let payload;
    try {
      payload = vassalOfferPayload(offer);
    } catch (err) {
      console.error(`[城破] 「${offer.cityName || offer.cityId}」提示内容生成失败：${err.message}`);
      payload = {
        t: 'vassal-offer',
        role: 'attacker',
        offerId: offer.id,
        cityId: offer.cityId,
        cityName: offer.cityName,
        defenderId: '',
        defenderName: offer.neutral ? '无主' : (offer.defenderName || '守方'),
        canVassal: offer.canVassal !== false,
        daggerSeize: offer.daggerSeize === true,
        neutral: offer.neutral === true,
        expiresAt: offer.expiresAt,
        npcs: [],
        raidPercent: 40,
        raidMoneyPercent: 40,
        raidFoodPercent: 40,
        raidDemolishInnerBuildings: false,
        raidDemolishOuterBuildings: false,
        raidDemolishBuildings: false,
        raidHonorCost: 10,
        attackerTroops: 0,
        garrisonMarches: [],
        originCityName: offer.originCityName || '',
      };
    }
    send(online.ws, payload);
  }
  if (!neutral) notifyDefenderOffer(offer);
  return true;
}

function canReceiveWithoutSocket(player) {
  return !!(player && (player.ws || player.bot === true));
}

function roundPlayerByPublicId(publicId) {
  const id = String(publicId || '');
  if (!id) return null;
  return api.roundParticipantList().find((p) => p.id === id) || null;
}

function directVassalOf(p, vassalPublicId) {
  const vassal = roundPlayerByPublicId(vassalPublicId);
  if (!vassal) return { error: '找不到该玩家' };
  const info = state.vassalInfo.get(vassal.uid);
  if (!info || info.lordUid !== p.uid) return { error: '对方不是你的附庸' };
  return { vassal, info };
}

function setVassalCabinet(p, msg) {
  if (state.phase !== 'playing') return send(p.ws, { t: 'toast', text: '对局未在进行中' });
  const found = directVassalOf(p, msg.vassalId);
  if (found.error) return send(p.ws, { t: 'vassal-action-result', ok: false, action: 'cabinet', text: found.error });
  if (found.info.cabinet === true) {
    return send(p.ws, { t: 'vassal-action-result', ok: false, action: 'cabinet', text: `${found.vassal.name} 已经是内阁` });
  }
  if (playerHasLord(p.uid)) {
    return send(p.ws, { t: 'vassal-action-result', ok: false, action: 'cabinet', text: '你已有领主，不能再设内阁' });
  }
  if (playerIsLord(found.vassal.uid)) {
    return send(p.ws, { t: 'vassal-action-result', ok: false, action: 'cabinet', text: `${found.vassal.name} 已是领主，不能成为内阁` });
  }
  const cabinetMax = cabinetMaxOf();
  if (cabinetCountOf(p.uid) >= cabinetMax) {
    const text = cabinetMax <= 0
      ? '当前规则不允许设置内阁'
      : `内阁人数已满，上限 ${cabinetMax} 人`;
    return send(p.ws, { t: 'vassal-action-result', ok: false, action: 'cabinet', text });
  }
  state.vassalInfo.set(found.vassal.uid, {
    ...found.info,
    cabinet: true,
    cabinetAt: Number(found.info.cabinetAt) || Date.now(),
    cabinetNotice: true,
    cabinetNoticeLordName: p.name,
  });
  api.saveRoundSnapshotNow();
  if (typeof api.reconcileAllegianceMarches === 'function') {
    api.reconcileAllegianceMarches(p.uid, found.vassal.uid, { attacks: false });
  }
  refreshCabinetMarchPace(found.vassal.uid, p.uid);
  if (typeof api.pushLordAmbushes === 'function') api.pushLordAmbushes(p.uid);
  broadcastRelations();
  const text = `${found.vassal.name} 已成为内阁，税收为 0`;
  send(p.ws, { t: 'vassal-action-result', ok: true, action: 'cabinet', text });
  flushCabinetNotice(found.vassal.uid);
}

function clearVassalCabinet(p) {
  if (state.phase !== 'playing') return send(p.ws, { t: 'toast', text: '对局未在进行中' });
  if (!state.roundPlayers.has(p.uid) || state.roundLeft.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: '你不在本局' });
  }
  if (state.roundDeprived.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: '你已被剥夺附庸身份，本局无法操作' });
  }
  const members = [];
  for (const [vassalUid, info] of [...state.vassalInfo]) {
    if (!info || info.cabinet !== true || Number(info.lordUid) !== Number(p.uid)) continue;
    members.push(vassalUid);
  }
  if (!members.length) {
    return send(p.ws, { t: 'vassal-action-result', ok: false, action: 'cabinet-disband', text: '还没有内阁' });
  }
  const names = [];
  for (const uid of members) {
    const profile = relationProfile(uid) || state.players.get(uid);
    names.push((profile && profile.name) || '内阁');
    detachVassal(uid);
    if (typeof api.turnDefectedReliefIntoAttack === 'function') api.turnDefectedReliefIntoAttack(uid);
    const online = state.players.get(uid);
    if (online && online.ws) {
      send(online.ws, {
        t: 'toast',
        text: `${p.name} 解散了内阁，你已脱离内阁，不再是附庸`,
      });
    }
  }
  const text = `${p.name} 解散内阁，${names.join('、')} 脱离内阁和附庸关系`;
  api.sendTo(api.roundPlayerList(), { t: 'sys', text });
  send(p.ws, { t: 'vassal-action-result', ok: true, action: 'cabinet-disband', text });
  broadcastRelations();
  api.broadcastResources();
  if (typeof api.broadcastMarchState === 'function') api.broadcastMarchState();
  api.saveRoundSnapshotNow();
  checkHegemonyVictory();
}

function parkLordPostsOffCity(uid, cityId) {
  const mainId = api.mainCityIdOf(uid);
  if (!mainId || mainId === cityId || !state.npcPosts) return false;
  let moved = false;
  for (const [cardId, postedCityId] of [...state.npcPosts.entries()]) {
    if (postedCityId !== cityId) continue;
    const ownerUid = Number(api.familyOwnerOf(cardId));
    const captive = state.npcCaptives && state.npcCaptives.get(cardId);
    const heldByLord = captive && Number(captive.holderUid) === Number(uid);
    if (ownerUid !== Number(uid) && !heldByLord) continue;
    state.npcPosts.set(cardId, mainId);
    moved = true;
  }
  return moved;
}

function rememberPlayerCities(uid) {
  const person = state.players.get(uid) || state.roundProfiles.get(uid);
  if (!person) return;
  const ids = api.playerCities(person).map((city) => city.id);
  const profile = state.roundProfiles.get(uid);
  if (profile) {
    profile.cityIds = ids.slice();
    profile.cityId = api.designatedMainCityId(profile);
    profile.homeCityId = profile.cityId;
  }
  const online = state.players.get(uid);
  if (online) {
    online.cityIds = ids.slice();
    online.cityId = api.designatedMainCityId(online);
    if (!online.cityId) online.homeCityId = '';
    online.dailyOutput = api.dailyProductionOf(online);
  }
}

function cabinetGiftTarget(p, publicId) {
  const target = roundPlayerByPublicId(publicId);
  if (!target) return { error: '找不到该玩家' };
  if (target.uid === p.uid) return { error: '不能把城池赠送给自己' };
  const mine = state.vassalInfo.get(p.uid);
  const theirs = state.vassalInfo.get(target.uid);
  const lordGivesMember = theirs && Number(theirs.lordUid) === Number(p.uid);
  const memberGivesLord = !!(mine && Number(mine.lordUid) === Number(target.uid));
  const membersShareLord = mine && theirs
    && mine.cabinet === true
    && theirs.cabinet === true
    && Number(mine.lordUid) === Number(theirs.lordUid);
  if (!lordGivesMember && !memberGivesLord && !membersShareLord) {
    if (mine && mine.cabinet !== true) return { error: '附庸之间不能赠送城池' };
    return { error: '只能把副城赠给自己的附庸或内阁' };
  }
  return { target, askLord: memberGivesLord && !lordGivesMember };
}

function ensureCityGiftOffers() {
  if (!state.cityGiftOffers) state.cityGiftOffers = new Map();
  if (!state.nextCityGiftId) state.nextCityGiftId = 1;
}

function tellGiftGiver(offer, text, popup = false) {
  const online = offer && state.players.get(offer.fromUid);
  if (!online || !online.ws) return;
  send(online.ws, popup ? { t: 'toast', text, popup: true } : { t: 'toast', text });
}

function dropExpiredCityGifts() {
  ensureCityGiftOffers();
  const now = Date.now();
  for (const [id, offer] of [...state.cityGiftOffers]) {
    if (offer && now <= Number(offer.expiresAt)) continue;
    state.cityGiftOffers.delete(id);
    if (offer) tellGiftGiver(offer, `领主未回应，副城「${offer.cityName || '城池'}」仍归你`);
  }
}

function pendingCityGiftFrom(uid) {
  dropExpiredCityGifts();
  for (const offer of state.cityGiftOffers.values()) {
    if (offer && Number(offer.fromUid) === Number(uid)) return offer;
  }
  return null;
}

function sendCityGiftPopup(offer) {
  const lord = state.players.get(offer.targetUid);
  if (!lord || !lord.ws) return;
  const fromName = offer.fromName || '附庸';
  const cityName = offer.cityName || '城池';
  send(lord.ws, {
    t: 'vassal-gift-offer',
    requestId: offer.id,
    fromName,
    cityName,
    text: `${fromName} 要把副城「${cityName}」赠送给你。同意后这座城的库存和建筑归你，你的主城不变。拒绝则城池仍归对方。`,
  });
}

function flushCityGiftOffers(uid) {
  dropExpiredCityGifts();
  for (const offer of state.cityGiftOffers.values()) {
    if (!offer || Number(offer.targetUid) !== Number(uid)) continue;
    sendCityGiftPopup(offer);
  }
}

function giftableCityOf(person) {
  const own = api.playerCities(person);
  const mainId = api.designatedMainCityId(person);
  return { own, mainId };
}

function finishCityGift(fromUid, recipientUid, city, primaryBefore) {
  const recipient = state.players.get(recipientUid) || state.roundProfiles.get(recipientUid);
  const from = state.players.get(fromUid) || state.roundProfiles.get(fromUid);
  if (!recipient || !from) return false;
  moveCityAssets(fromUid, recipientUid, city.id, primaryBefore);
  api.unbindCityFromPlayer(city.id);
  api.bindCityToPlayer(recipient, city.id);
  const postsMoved = parkLordPostsOffCity(fromUid, city.id);
  rememberPlayerCities(fromUid);
  rememberPlayerCities(recipientUid);
  api.sendTo(api.roundPlayerList(), {
    t: 'sys',
    text: `${from.name || '玩家'} 将副城「${city.name}」赠送给 ${recipient.name}`,
  });
  api.broadcastResources();
  broadcastRelations();
  if (postsMoved) api.broadcastNpcState();
  api.saveRoundSnapshotNow();
  checkHegemonyVictory();
  return true;
}

function proposeCityGift(p, recipient, city) {
  const lordOnline = state.players.get(recipient.uid);
  if (!lordOnline || !lordOnline.ws) {
    return send(p.ws, { t: 'vassal-action-result', ok: false, action: 'gift', text: '领主当前不在线，无法赠送' });
  }
  if (pendingCityGiftFrom(p.uid)) {
    return send(p.ws, { t: 'vassal-action-result', ok: false, action: 'gift', text: '已在等待领主回应' });
  }
  ensureCityGiftOffers();
  const offer = {
    id: `G-${state.nextCityGiftId++}`,
    fromUid: p.uid,
    targetUid: recipient.uid,
    cityId: city.id,
    cityName: city.name || '城池',
    fromName: p.name || '附庸',
    createdAt: Date.now(),
    expiresAt: Date.now() + 5 * 60 * 1000,
  };
  state.cityGiftOffers.set(offer.id, offer);
  sendCityGiftPopup(offer);
  send(p.ws, {
    t: 'vassal-action-result',
    ok: true,
    action: 'gift',
    text: `已向 ${recipient.name || '领主'} 提出赠送「${city.name}」，等待对方同意或拒绝`,
  });
}

function resolveCityGift(p, msg) {
  const requestId = String(msg.requestId || '');
  dropExpiredCityGifts();
  const offer = state.cityGiftOffers && state.cityGiftOffers.get(requestId);
  if (!offer || Number(offer.targetUid) !== Number(p.uid)) {
    return send(p.ws, { t: 'toast', text: '赠送已失效' });
  }
  state.cityGiftOffers.delete(requestId);
  if (msg.accept !== true) {
    tellGiftGiver(offer, `领主拒绝了「${offer.cityName}」的赠送`, true);
    return send(p.ws, { t: 'toast', text: `已拒绝接收「${offer.cityName}」` });
  }
  const from = state.players.get(offer.fromUid) || state.roundProfiles.get(offer.fromUid);
  const { own, mainId } = from ? giftableCityOf(from) : { own: [], mainId: '' };
  const city = own.find((item) => item && item.id === offer.cityId);
  if (!from || !city || state.cityOwners.get(city.id) !== offer.fromUid || (mainId && city.id === mainId) || own.length < 2) {
    tellGiftGiver(offer, '领主同意了，但这座城已经不能赠送');
    return send(p.ws, { t: 'toast', text: '这座城已经不能赠送' });
  }
  if (!finishCityGift(offer.fromUid, p.uid, city, mainId)) {
    tellGiftGiver(offer, '领主同意了，但这座城已经不能赠送');
    return send(p.ws, { t: 'toast', text: '这座城已经不能赠送' });
  }
  tellGiftGiver(offer, `领主接受了「${city.name}」的赠送`, true);
  send(p.ws, { t: 'toast', text: `已接收「${city.name}」` });
}

function giftCityToCabinet(p, msg) {
  if (state.phase !== 'playing') return send(p.ws, { t: 'toast', text: '对局未在进行中' });
  const found = cabinetGiftTarget(p, msg.vassalId || msg.playerId);
  if (found.error) return send(p.ws, { t: 'vassal-action-result', ok: false, action: 'gift', text: found.error });
  const cityId = String(msg.cityId || '');
  const { own, mainId } = giftableCityOf(p);
  const city = own.find((item) => item && item.id === cityId);
  if (!city || state.cityOwners.get(city.id) !== p.uid) {
    return send(p.ws, { t: 'vassal-action-result', ok: false, action: 'gift', text: '这不是你的城池，不能赠送' });
  }
  if ((mainId && city.id === mainId) || own.length < 2) {
    return send(p.ws, { t: 'vassal-action-result', ok: false, action: 'gift', text: '主城不能赠送，只能赠送副城' });
  }
  const recipient = found.target;
  const target = state.players.get(recipient.uid) || state.roundProfiles.get(recipient.uid);
  if (!target) {
    return send(p.ws, { t: 'vassal-action-result', ok: false, action: 'gift', text: '找不到赠送对象' });
  }
  if (found.askLord) return proposeCityGift(p, recipient, city);
  if (!finishCityGift(p.uid, recipient.uid, city, mainId)) {
    return send(p.ws, { t: 'vassal-action-result', ok: false, action: 'gift', text: '找不到赠送对象' });
  }
  const online = state.players.get(recipient.uid);
  if (online && online.ws) {
    send(online.ws, {
      t: 'vassal-gift-notice',
      fromName: p.name || '领主',
      cityName: city.name || '城池',
      text: `${p.name} 把副城「${city.name}」赠送给你。你的主城不变，这座城的库存和建筑一并归你。`,
    });
  }
  send(p.ws, { t: 'vassal-action-result', ok: true, action: 'gift', text: `已将「${city.name}」赠送给 ${recipient.name}` });
}

function setVassalTax(p, msg) {
  if (state.phase !== 'playing') return send(p.ws, { t: 'toast', text: '对局未在进行中' });
  const found = directVassalOf(p, msg.vassalId);
  if (found.error) return send(p.ws, { t: 'vassal-action-result', ok: false, action: 'tax', text: found.error });
  if (found.info.cabinet === true) {
    return send(p.ws, { t: 'vassal-action-result', ok: false, action: 'tax', text: '内阁成员税收为 0，不能调整税率' });
  }
  const legacyRate = msg.taxRate !== undefined ? msg.taxRate : undefined;
  const rates = {
    money: Math.round(Number(msg.taxMoneyRate !== undefined ? msg.taxMoneyRate : legacyRate)),
    food: Math.round(Number(msg.taxFoodRate !== undefined ? msg.taxFoodRate : legacyRate)),
  };
  if (!api.isValidVassalTax(rates.money, 'money') || !api.isValidVassalTax(rates.food, 'food')) {
    return send(p.ws, {
      t: 'vassal-action-result',
      ok: false,
      action: 'tax',
      text: `税率需在配置范围内：钱 ${api.vassalTaxRangeText('money')}%、粮 ${api.vassalTaxRangeText('food')}%`,
    });
  }
  const current = api.vassalTaxOf(found.info);
  state.vassalInfo.set(found.vassal.uid, {
    ...found.info,
    taxMoneyRate: rates.money,
    taxFoodRate: rates.food,
  });
  const online = state.players.get(found.vassal.uid);
  if (online) {
    const changed = [];
    if (rates.money !== current.money) changed.push(`对钱税率 ${rates.money}%`);
    if (rates.food !== current.food) changed.push(`对粮税率 ${rates.food}%`);
    send(online.ws, {
      t: 'toast',
      text: `宗主 ${p.name} 将你的附庸税率调整为 ${changed.length ? changed.join('、') : api.vassalTaxText(rates)}`,
    });
  }
  send(p.ws, {
    t: 'vassal-action-result',
    ok: true,
    action: 'tax',
    text: `已将 ${found.vassal.name} 的税率调整为 ${api.vassalTaxText(rates)}`,
  });
  replayNote(api.recordReplayAction, p, 'tax', {
    name: found.vassal.name,
    money: rates.money,
    food: rates.food,
  });
  broadcastRelations();
  api.saveRoundSnapshotNow();
}

function transferAllCities(fromUid, toUid) {
  const target = state.players.get(toUid) || state.roundProfiles.get(toUid);
  if (!target || fromUid === toUid) return { count: 0, names: [], seized: { money: 0, food: 0, troops: 0 } };
  const cityIds = api.ownedCityIdsOf(fromUid);
  const cities = cityIds.map((cityId) => api.mapCities().find((city) => city.id === cityId)).filter(Boolean);
  if (!cities.length) return { count: 0, names: [], seized: { money: 0, food: 0, troops: 0 } };
  // 钱粮兵已经记在每座城自己的库存里，随城池归属一起转移；这里只汇总用于提示。
  const seized = { money: 0, food: 0, troops: 0 };
  for (const city of cities) {
    const stock = api.cityStockOf(city.id);
    for (const key of ['money', 'food', 'troops']) seized[key] += Math.max(0, Number(stock[key]) || 0);
  }

  // 建筑整体随领地转移；被剥夺者失去全部城池后，建筑不应继续留在其名下。
  const fromBuildings = state.roundBuildings.get(fromUid) || [];
  const toBuildings = state.roundBuildings.get(toUid) || [];
  state.roundBuildings.set(toUid, toBuildings.concat(fromBuildings));
  state.roundBuildings.set(fromUid, []);

  const fromQueue = state.roundBuildQueue.get(fromUid) || [];
  const toQueue = state.roundBuildQueue.get(toUid) || [];
  state.roundBuildQueue.set(fromUid, []);
  for (const pending of fromQueue) {
    const timer = state.buildTimerByKey.get(pending.key);
    if (timer) {
      clearTimeout(timer);
      state.buildTimers.delete(timer);
      state.buildTimerByKey.delete(pending.key);
    }
    toQueue.push(pending);
    api.scheduleBuildCompletion(toUid, pending);
  }
  state.roundBuildQueue.set(toUid, toQueue);

  for (const city of cities) {
    api.unbindCityFromPlayer(city.id);
    api.bindCityToPlayer(target, city.id);
  }

  const vassalProfile = state.roundProfiles.get(fromUid);
  if (vassalProfile) {
    vassalProfile.cityId = '';
    vassalProfile.homeCityId = '';
    vassalProfile.cityIds = [];
  }
  const onlineVassal = state.players.get(fromUid);
  if (onlineVassal) {
    onlineVassal.cityId = '';
    onlineVassal.homeCityId = '';
    onlineVassal.cityIds = [];
  }
  const lordProfile = state.roundProfiles.get(toUid);
  if (lordProfile) {
    lordProfile.cityId = api.playerCity(target)?.id || '';
    lordProfile.cityIds = api.playerCities(target).map((city) => city.id);
  }

  const onlineLord = state.players.get(toUid);
  if (onlineLord) onlineLord.dailyOutput = api.dailyProductionOf(onlineLord);
  if (onlineVassal) onlineVassal.dailyOutput = api.dailyProductionOf(onlineVassal);

  return { count: cities.length, names: cities.map((city) => city.name), seized };
}

function zeroPlayerStockResources(uid) {
  if (uid === undefined || uid === null || uid === '') return;
  for (const cityId of api.ownedCityIdsOf(uid)) {
    const stock = api.cityStockOf(cityId);
    stock.money = 0;
    stock.food = 0;
    stock.troops = 0;
  }
  state.roundResources.set(uid, api.createPlayerResourceView(uid));
}

function storedCityStockTotal(uid) {
  const seized = { money: 0, food: 0, troops: 0 };
  for (const cityId of api.ownedCityIdsOf(uid)) {
    const stock = api.cityStockOf(cityId);
    for (const key of ['money', 'food', 'troops']) seized[key] += Math.max(0, Number(stock[key]) || 0);
  }
  return seized;
}

function marchOwnedBy(march, uid) {
  return !!(march && march.uid !== undefined && march.uid !== null && String(march.uid) === String(uid));
}

function detachMarchChases(march) {
  if (!march) return;
  if (march.chaseTargetId) {
    const target = state.marches.get(march.chaseTargetId);
    if (target && Array.isArray(target.chasedBy)) {
      target.chasedBy = target.chasedBy.filter((id) => id !== march.id);
    }
  }
  for (const id of march.chasedBy || []) {
    const chaser = state.marches.get(id);
    if (chaser && chaser.chaseTargetId === march.id) chaser.chaseTargetId = '';
  }
}

function supportInitialOf(ids, uid, exceptId) {
  let total = 0;
  for (const id of ids || []) {
    if (exceptId && id === exceptId) continue;
    const march = state.marches.get(id);
    if (!marchOwnedBy(march, uid)) continue;
    total += Math.max(0, Math.round(Number(march.initialTroops) || Number(march.troops) || 0));
  }
  return total;
}

function clearDeprivedFieldTroops(uid) {
  const now = Date.now();
  const owned = [...state.marches.values()].filter((march) => marchOwnedBy(march, uid));
  const ownedIds = new Set(owned.map((march) => march.id));
  let touched = owned.length > 0;

  for (const battle of [...state.battles.values()]) {
    if (!state.battles.has(battle.id)) continue;
    if (removeDeprivedTroopsFromBattle(battle, uid, ownedIds, now)) touched = true;
  }

  for (const march of owned) {
    if (!state.marches.has(march.id)) continue;
    detachMarchChases(march);
    march.troops = 0;
    state.marches.delete(march.id);
  }
  return touched;
}

function removeDeprivedTroopsFromBattle(battle, uid, ownedIds, now) {
  const counts = api.battleCountsAt(battle, now);
  const attackerMarch = state.marches.get(battle.attackerMarchId);
  const defenderMarch = battle.defenderMarchId ? state.marches.get(battle.defenderMarchId) : null;
  const removeAttackerOwn = marchOwnedBy(attackerMarch, uid);
  const removeDefenderOwn = marchOwnedBy(defenderMarch, uid)
    || (!battle.field && battle.defender && String(battle.defender.uid) === String(uid));
  const attackerSupportIds = Array.isArray(battle.attackerSupportMarchIds) ? battle.attackerSupportMarchIds : [];
  const defenderSupportIds = Array.isArray(battle.supportMarchIds) ? battle.supportMarchIds : [];
  const removeAttackerSupport = supportInitialOf(attackerSupportIds, uid, battle.attackerMarchId);
  const removeDefenderSupport = supportInitialOf(defenderSupportIds, uid, battle.defenderMarchId);
  if (!removeAttackerOwn && !removeDefenderOwn && !removeAttackerSupport && !removeDefenderSupport) return false;

  const attackerBase = Math.max(
    0,
    Number(battle.attackerSplitBase) || Number(battle.attackerOwnInitial) || (removeAttackerOwn ? counts.attacker : 0),
  );
  const defenderBase = Math.max(0, Number(battle.supportBase) || (removeDefenderOwn ? counts.defender : 0));
  const attacker = sideTroopsAfterRemoval(
    counts.attacker,
    attackerBase,
    battle.attackerSupportTotal,
    removeAttackerOwn,
    removeAttackerSupport,
  );
  const defender = sideTroopsAfterRemoval(
    counts.defender,
    defenderBase,
    battle.supportTotal,
    removeDefenderOwn,
    removeDefenderSupport,
  );

  battle.attackerSupportMarchIds = attackerSupportIds.filter((id) => !ownedIds.has(id));
  battle.supportMarchIds = defenderSupportIds.filter((id) => !ownedIds.has(id));
  if (removeAttackerSupport) {
    battle.attackerSupportTotal = Math.max(0, (Number(battle.attackerSupportTotal) || 0) - removeAttackerSupport);
  }
  if (removeDefenderSupport) {
    battle.supportTotal = Math.max(0, (Number(battle.supportTotal) || 0) - removeDefenderSupport);
  }
  if (removeAttackerOwn) {
    battle.attackerOwnInitial = 0;
    battle.attackerSplitBase = 0;
    battle.attackerSupportTotal = attacker;
  }
  if (removeDefenderOwn) {
    battle.supportBase = 0;
    battle.supportTotal = defender;
    if (!battle.field && battle.cityId) api.setCityTroops(battle.cityId, 0);
  }

  if (attacker <= 0 || defender <= 0) {
    api.finishBattle(battle, attacker, defender, now, { skipCapture: true });
    return true;
  }

  battle.initialAttacker = attacker;
  battle.initialDefender = defender;
  battle.attackerTroops = attacker;
  battle.defenderTroops = defender;
  battle.startedAt = now;
  battle.lossIntervalMs = api.battleLossIntervalMs();
  battle.lossTiers = api.battleLossTiersOf();
  battle.damageLevels = typeof api.battleDamageLevelsOf === 'function' ? api.battleDamageLevelsOf() : [];
  if (removeAttackerOwn) {
    const replacement = battle.attackerSupportMarchIds.map((id) => state.marches.get(id)).find(Boolean);
    battle.attackerMarchId = replacement ? replacement.id : '';
    if (replacement) replacement.troops = attacker;
  } else if (attackerMarch && !marchOwnedBy(attackerMarch, uid)) {
    attackerMarch.troops = attacker;
  }
  if (removeDefenderOwn) battle.defenderMarchId = '';
  return true;
}

function depriveVassal(p, msg) {
  if (state.phase !== 'playing') return send(p.ws, { t: 'toast', text: '对局未在进行中' });
  const found = directVassalOf(p, msg.vassalId);
  if (found.error) return send(p.ws, { t: 'vassal-action-result', ok: false, action: 'deprive', text: found.error });
  if (found.info.cabinet === true) {
    return send(p.ws, {
      t: 'vassal-action-result',
      ok: false,
      action: 'deprive',
      text: '内阁不能由主公解除。只有该玩家主动叛乱后，才会解除主公与内阁的关系',
    });
  }
  const cost = api.vassalCostOf('depriveCost');
  const costLabel = api.costTextOf(cost);
  if (!api.canAffordCost(p.uid, cost)) {
    return send(p.ws, {
      t: 'vassal-action-result',
      ok: false,
      action: 'deprive',
      text: `剥夺需要支付 ${costLabel}，当前资源不足，无法剥夺`,
      cost,
    });
  }
  api.payCost(p.uid, cost);
  const vassalName = found.vassal.name;
  const clearedForces = clearDeprivedFieldTroops(found.vassal.uid);
  const moved = transferAllCities(found.vassal.uid, p.uid);
  // 领地正常会带走全部城池库存；仍显式把被剥夺者剩余的钱粮兵清零
  zeroPlayerStockResources(found.vassal.uid);
  const seized = moved.seized || { money: 0, food: 0, troops: 0 };
  detachVassal(found.vassal.uid);
  state.roundDeprived.add(found.vassal.uid);
  const parts = [];
  if (moved.count) parts.push(`${moved.count} 座城池（${moved.names.join('、')}）`);
  const lootParts = [];
  if (seized.money) lootParts.push(`钱 ${seized.money}`);
  if (seized.food) lootParts.push(`粮 ${seized.food}`);
  if (seized.troops) lootParts.push(`兵 ${seized.troops}`);
  if (lootParts.length) parts.push(lootParts.join('、'));
  const seizedText = parts.length ? `，收走其 ${parts.join('，以及')}，全部转归你名下` : '，对方当前没有城池和钱粮兵';
  const troopText = clearedForces ? '，其行军、驻军与交战中的兵力已清零' : '';
  const text = `${p.name} ${api.payPhrase(cost)}，剥夺了 ${vassalName} 的附庸身份${seizedText}${troopText}`;
  api.sendTo(api.roundPlayerList(), { t: 'sys', text });
  const online = state.players.get(found.vassal.uid);
  if (online) {
    send(online.ws, {
      t: 'vassal-deprived',
      text: `宗主 ${p.name} ${api.payPhrase(cost)}，剥夺了你的附庸身份，并收走了你的 ${parts.length ? parts.join('、') : '全部领地与钱粮兵'}。行军、驻军和交战中的兵力已清零。本局你无法再进行建造、攻打、计谋、附属、部队、商店与「我的」操作。`,
    });
  }
  send(p.ws, { t: 'vassal-action-result', ok: true, action: 'deprive', text, cost, cities: moved.names, cityCount: moved.count, loot: seized });
  broadcastRelations();
  api.broadcastResources();
  api.broadcastMarchState();
  api.saveRoundSnapshotNow();
  checkHegemonyVictory();
}

function raiseRebelPrice(p, msg) {
  const kind = msg && msg.kind === 'cabinet' ? 'cabinet' : 'vassal';
  const action = kind === 'cabinet' ? 'raise-cabinet' : 'raise-vassal';
  const label = kind === 'cabinet' ? '内阁叛乱代价' : '附庸叛乱代价';
  const fail = (text) => send(p.ws, { t: 'vassal-action-result', ok: false, action, text });
  if (state.phase !== 'playing') return send(p.ws, { t: 'toast', text: '对局未在进行中' });
  if (!state.roundPlayers.has(p.uid) || state.roundLeft.has(p.uid)) return fail('你不在本局');
  if (state.roundDeprived.has(p.uid)) return fail('你已被剥夺附庸身份，本局无法操作');
  if (state.vassalInfo.has(p.uid)) return fail('附庸不能提升叛乱代价');
  const current = rebelPriceOf(p.uid);
  const max = kind === 'cabinet' ? Math.round(Number(api.cfg().cabinetRebelPriceMax) || 0) : Math.round(Number(api.cfg().rebelPriceMax) || 0);
  const level = current[kind];
  if (level >= max) return fail(max <= 0 ? `${label}没有可提升的等级` : `${label}已经是 ${max} 级，不能再提升`);
  const next = level + 1;
  const cost = rebelPriceUpgradeCost(api.cfg(), kind, next);
  const costLabel = api.costTextOf(cost);
  if (!api.canAffordCost(p.uid, cost)) {
    return send(p.ws, {
      t: 'vassal-action-result',
      ok: false,
      action,
      text: `提升到 ${next} 级需要支付 ${costLabel}，当前资源不足`,
      cost,
    });
  }
  api.payCost(p.uid, cost);
  state.rebelPriceLevels.set(Number(p.uid), { vassal: current.vassal, cabinet: current.cabinet, [kind]: next });
  const text = `${p.name} ${api.payPhrase(cost)}，把${label}提升到 ${next} 级`;
  api.sendTo(api.roundPlayerList(), { t: 'sys', text });
  send(p.ws, { t: 'vassal-action-result', ok: true, action, text, cost, level: next });
  broadcastRelations();
  api.broadcastResources();
  api.saveRoundSnapshotNow();
}

function rebelAgainstLord(p) {
  if (state.phase !== 'playing') return send(p.ws, { t: 'toast', text: '对局未在进行中' });
  const info = state.vassalInfo.get(p.uid);
  if (!info) {
    return send(p.ws, { t: 'vassal-rebel-result', ok: false, text: '你当前不是任何人的附庸' });
  }
  const lord = relationProfile(info.lordUid);
  if (!lord) {
    return send(p.ws, { t: 'vassal-rebel-result', ok: false, text: '宗主已不在本局' });
  }
  const cabinet = isCabinetMember(p.uid);
  const cost = rebelPriceLevelCost(
    api.cfg(),
    cabinet ? 'cabinet' : 'vassal',
    rebelPriceOf(info.lordUid)[cabinet ? 'cabinet' : 'vassal'],
  );
  const costLabel = api.costTextOf(cost);
  const kind = cabinet ? '内阁叛乱' : '附庸叛乱';
  if (!api.canAffordCost(p.uid, cost)) {
    return send(p.ws, {
      t: 'vassal-rebel-result',
      ok: false,
      text: `${kind}需要支付 ${costLabel}，当前资源不足，无法叛乱`,
      cost,
    });
  }
  api.payCost(p.uid, cost);
  // 叛乱次数按玩家累加，换领主后仍保留。其余附庸统计随关系清掉
  noteVassalRebel(p.uid);
  // 叛乱的附庸自己名下的附庸保持不变；只切断与宗主这一层关系
  detachVassal(p.uid);
  if (typeof api.turnDefectedReliefIntoAttack === 'function') api.turnDefectedReliefIntoAttack(p.uid);
  if (typeof api.broadcastMarchState === 'function') api.broadcastMarchState();
  const text = `${p.name} ${api.payPhrase(cost)}发动${kind}，脱离宗主 ${lord.name}`;
  api.sendTo(api.roundPlayerList(), { t: 'sys', text });
  const lordOnline = state.players.get(info.lordUid);
  if (lordOnline && lordOnline.ws) {
    const warnText = `${p.name} ${api.payPhrase(cost)}发动${kind}，已脱离你的附庸关系`;
    send(lordOnline.ws, { t: 'toast', category: 'warn', text: warnText });
    send(lordOnline.ws, {
      t: 'player-notice',
      kind: 'warn',
      at: Date.now(),
      text: warnText,
    });
  }
  send(p.ws, {
    t: 'vassal-rebel-result',
    ok: true,
    text,
    cost,
    money: Math.max(0, Math.floor(Number(api.ensureRoundResources(p.uid).money) || 0)),
  });
  broadcastRelations();
  api.broadcastResources();
  api.saveRoundSnapshotNow();
}

function sendVassalOrder(order) {
  if (!order || !state.vassalOrders.has(order.id)) return false;
  if (Date.now() > (Number(order.expiresAt) || 0)) {
    dropVassalOrder(order.id);
    return false;
  }
  const vassal = state.players.get(order.vassalUid);
  if (!vassal || !vassal.ws) return false;
  const lord = relationProfile(order.lordUid);
  if (!lord) {
    dropVassalOrder(order.id);
    return false;
  }
  send(vassal.ws, {
    t: 'vassal-order',
    orderId: order.id,
    lordId: lord.id,
    lordName: lord.name,
    cityId: order.cityId,
    cityName: order.cityName,
    targetCityId: order.cityId,
    targetCityName: order.cityName,
    x: order.target ? order.target.x : -1,
    y: order.target ? order.target.y : -1,
    troops: Math.max(0, Math.round(api.cityTroopsOfPlayer(order.vassalUid))),
    defyCost: api.vassalCostOf('defyCost'),
    defyCostMoney: api.vassalCostOf('defyCost').money,
    decideBy: Number(order.decideBy) || 0,
    expiresAt: order.expiresAt,
  });
  return true;
}

function flushVassalOrders(uid) {
  for (const order of state.vassalOrders.values()) {
    if (order.vassalUid === uid) sendVassalOrder(order);
  }
}

function flushCabinetNotice(uid) {
  const info = state.vassalInfo.get(uid);
  if (!info || info.cabinetNotice !== true) return;
  const online = state.players.get(uid);
  if (!online || !online.ws) return;
  const lordName = info.cabinetNoticeLordName || (relationProfile(info.lordUid) || {}).name || '领主';
  send(online.ws, {
    t: 'vassal-cabinet-notice',
    lordName,
    text: info.cabinetNoticeText || `${lordName} 把你设为内阁。税收变为 0。领主获胜时你一并视为胜利。`,
  });
  state.vassalInfo.set(uid, { ...info, cabinetNotice: false, cabinetNoticeLordName: '', cabinetNoticeText: '' });
  api.saveRoundSnapshotNow();
}

function vassalDecisionMs() {
  return api.clampDecisionSeconds(api.cfg().vassalDecisionSeconds) * 1000;
}

function clearVassalOrderTimer(order) {
  if (order && order.timer) {
    clearTimeout(order.timer);
    order.timer = null;
  }
}

function dropVassalOrder(orderId) {
  const order = state.vassalOrders.get(orderId) || null;
  if (!order) return null;
  if (typeof api.releaseConscriptHold === 'function') api.releaseConscriptHold(order);
  clearVassalOrderTimer(order);
  if (order.marchTimer) {
    clearTimeout(order.marchTimer);
    order.marchTimer = null;
  }
  state.vassalOrders.delete(orderId);
  if (typeof api.broadcastMarchState === 'function') api.broadcastMarchState();
  return order;
}

function conscriptMarchMs() {
  const n = Math.round(Number(api.cfg().conscriptMarchSeconds));
  if (!Number.isFinite(n)) return 60 * 1000;
  return Math.max(1, Math.min(600, n)) * 1000;
}

function conscriptCooldownMs() {
  const n = Math.round(Number(api.cfg().conscriptCooldownSeconds));
  if (!Number.isFinite(n)) return 30 * 1000;
  return Math.max(0, Math.min(600, n)) * 1000;
}

function conscriptCooldownKey(lordUid, vassalUid) {
  return `${lordUid}:${vassalUid}`;
}

function conscriptCooldownUntil(lordUid, vassalUid) {
  if (!state.conscriptCooldowns) return 0;
  return Math.max(0, Number(state.conscriptCooldowns.get(conscriptCooldownKey(lordUid, vassalUid))) || 0);
}

function armConscriptMarchDeadline(order) {
  if (!order) return;
  if (order.marchTimer) clearTimeout(order.marchTimer);
  order.marchBy = Date.now() + conscriptMarchMs();
  order.marchTimer = setTimeout(() => expireConscriptMarch(order.id), Math.max(0, order.marchBy - Date.now()));
  if (order.marchTimer.unref) order.marchTimer.unref();
}

function expireConscriptMarch(orderId) {
  const order = state.vassalOrders.get(orderId);
  if (!order || order.status !== 'ready') return;
  const until = Date.now() + conscriptCooldownMs();
  if (conscriptCooldownMs() > 0) {
    if (!state.conscriptCooldowns) state.conscriptCooldowns = new Map();
    state.conscriptCooldowns.set(conscriptCooldownKey(order.lordUid, order.vassalUid), until);
  }
  order.cooldownUntil = until;
  order.status = 'cooldown';
  const vassal = relationProfile(order.vassalUid);
  const lord = relationProfile(order.lordUid);
  if (typeof api.releaseConscriptHold === 'function') api.releaseConscriptHold(order);
  notifyVassalOrderStatus(order, 'cooldown');
  dropVassalOrder(order.id);
  notifyConscriptReserve(order.vassalUid);
  const seconds = Math.max(1, Math.round(conscriptMarchMs() / 1000));
  const cool = Math.max(0, Math.round(conscriptCooldownMs() / 1000));
  const text = cool > 0
    ? `${lord ? lord.name : '宗主'} 在 ${seconds} 秒内没有出征，「${order.cityName}」的已就绪征召已取消，${cool} 秒后才能再次征召 ${vassal ? vassal.name : '该附庸'}`
    : `${lord ? lord.name : '宗主'} 在 ${seconds} 秒内没有出征，「${order.cityName}」的已就绪征召已取消`;
  api.sendTo(api.roundPlayerList(), { t: 'sys', text });
  const lordOnline = state.players.get(order.lordUid);
  if (lordOnline) send(lordOnline.ws, { t: 'toast', text });
  const vassalOnline = state.players.get(order.vassalUid);
  if (vassalOnline) send(vassalOnline.ws, { t: 'toast', text: `征召已取消：宗主没有在时限内出征` });
  api.saveRoundSnapshotNow();
}

function orderPledgeTroops(order) {
  return (order && order.sources || []).reduce(
    (sum, src) => sum + Math.max(0, Math.round(Number(src && src.troops) || 0)),
    0,
  );
}

function orderSideLabel(order) {
  return isCabinetMember(order && order.vassalUid) ? '内阁' : '附庸';
}

function vassalHasOpenConscript(uid) {
  for (const order of state.vassalOrders.values()) {
    if (!order || Number(order.vassalUid) !== Number(uid)) continue;
    if (order.status === 'pending' || order.status === 'preparing' || order.status === 'ready' || order.status === 'obeyed') return true;
  }
  return false;
}

function notifyVassalOrderStatus(order, status) {
  if (!order) return;
  const lord = state.players.get(order.lordUid);
  const vassal = relationProfile(order.vassalUid) || {};
  if (lord && lord.ws) send(lord.ws, {
    t: 'vassal-order-status',
    orderId: order.id,
    vassalId: vassal.id || '',
    vassalUid: order.vassalUid,
    status,
    targetCityId: order.cityId,
    targetCityName: order.cityName,
    decideSeconds: Math.max(1, Math.round(vassalDecisionMs() / 1000)),
    decideBy: Number(order.decideBy) || 0,
    troops: orderPledgeTroops(order),
    marchBy: Number(order.marchBy) || 0,
    cooldownUntil: Number(order.cooldownUntil) || 0,
    cabinet: api.isCabinetMember(order.vassalUid),
  });
  const vassalOnline = state.players.get(order.vassalUid);
  if (vassalOnline && vassalOnline.ws) {
    send(vassalOnline.ws, { t: 'conscript-phase', active: vassalHasOpenConscript(order.vassalUid), status });
  }
  if (typeof api.broadcastMarchState === 'function') api.broadcastMarchState();
}

function notifyConscriptReserve(uid) {
  const online = state.players.get(uid);
  if (!online || !online.ws) return;
  const byCity = new Map();
  for (const order of state.vassalOrders.values()) {
    if (!order || order.vassalUid !== uid) continue;
    if (order.status !== 'ready' && order.status !== 'obeyed') continue;
    for (const src of order.sources || []) {
      const cityId = String(src.cityId || '');
      if (!cityId) continue;
      byCity.set(cityId, (byCity.get(cityId) || 0) + Math.max(0, Math.round(Number(src.troops) || 0)));
    }
  }
  send(online.ws, {
    t: 'conscript-reserve',
    cities: [...byCity.entries()].map(([cityId, troops]) => ({ cityId, troops })),
  });
}

/** 倒计时结束仍未就绪：把对方当前全部守军和驻军收为征调部队。 */
function collectTimeoutConscriptSources(order) {
  const sources = [];
  const uid = order.vassalUid;
  for (const cityId of api.ownedCityIdsOf(uid)) {
    const troops = Math.max(0, Math.floor(Number(api.troopsOfCity(cityId)) || 0));
    if (troops > 0) sources.push({ type: 'city', cityId, troops });
  }
  for (const march of state.marches.values()) {
    if (!march || Number(march.uid) !== Number(uid)) continue;
    if (march.status !== 'garrison' || march.battleId || march.status === 'fighting' || march.seizeHold) continue;
    if (march.vassalOrderId && march.vassalOrderId !== order.id) {
      const other = state.vassalOrders.get(march.vassalOrderId);
      const live = other && (other.status === 'pending' || other.status === 'preparing' || other.status === 'ready' || other.status === 'obeyed');
      if (live) continue;
    }
    const troops = Math.max(0, Math.floor(Number(march.troops) || 0));
    if (troops < 1) continue;
    sources.push({ type: 'garrison', marchId: march.id, troops });
  }
  return sources;
}

function forceReadyAllTroops(order) {
  const vassal = relationProfile(order.vassalUid);
  const preparing = order.status === 'preparing';
  const sources = collectTimeoutConscriptSources(order);
  clearVassalOrderTimer(order);
  if (!sources.length) {
    order.status = 'defied';
    order.sources = [];
    notifyVassalOrderStatus(order, 'defied');
    dropVassalOrder(order.id);
    const text = `${vassal ? vassal.name : '附庸'} 倒计时结束，没有可征调的守军或驻军`;
    api.sendTo(api.roundPlayerList(), { t: 'sys', text });
    const online = state.players.get(order.vassalUid);
    if (online) send(online.ws, { t: 'vassal-order-result', ok: true, action: 'obey', auto: true, orderId: order.id, text });
    api.saveRoundSnapshotNow();
    return;
  }
  order.status = 'ready';
  order.sources = sources;
  if (preparing && typeof api.liftConscriptCityStock === 'function') {
    order.sources = api.liftConscriptCityStock(order);
  }
  order.autoObey = true;
  order.decidedAt = Date.now();
  order.expiresAt = Date.now() + 10 * 60 * 1000;
  for (const src of sources) {
    if (src.type !== 'garrison') continue;
    const march = state.marches.get(src.marchId);
    if (march) march.vassalOrderId = order.id;
  }
  noteVassalObey(order.vassalUid, sources.reduce((sum, src) => sum + src.troops, 0));
  armConscriptMarchDeadline(order);
  notifyVassalOrderStatus(order, 'ready');
  notifyConscriptReserve(order.vassalUid);
  const names = sources.map((src) => {
    if (src.type !== 'garrison') return '';
    const march = state.marches.get(src.marchId);
    return String(march && march.name || '').trim();
  }).filter(Boolean);
  const cityCount = sources.filter((src) => src.type === 'city').length;
  const parts = [];
  if (cityCount) parts.push(`${cityCount} 座城的守军`);
  if (names.length) parts.push(names.join('、'));
  const text = `${vassal ? vassal.name : '附庸'} 超时未就绪，全部部队已设为征调：${parts.join('、') || '部队'}。请在${orderSideLabel(order)}标签页的出征倒计时内出征「${order.cityName}」`;
  api.sendTo(api.roundPlayerList(), { t: 'sys', text });
  const lordOnline = state.players.get(order.lordUid);
  const vassalOnline = state.players.get(order.vassalUid);
  if (lordOnline) send(lordOnline.ws, { t: 'toast', text });
  if (vassalOnline) {
    if (preparing) {
      send(vassalOnline.ws, { t: 'toast', tone: 'danger', text: '征调筹备超时，征调所有部队' });
    }
    send(vassalOnline.ws, {
      t: 'vassal-order-result',
      ok: true,
      action: 'ready',
      auto: true,
      orderId: order.id,
      text: preparing ? '' : '倒计时结束，你的全部守军和驻军已设为征调部队',
    });
  }
  api.saveRoundSnapshotNow();
}

function autoVassalOrderTimeout(orderId) {
  const order = state.vassalOrders.get(orderId);
  if (!order || (order.status !== 'pending' && order.status !== 'preparing')) return;
  if (!relationProfile(order.vassalUid)) {
    dropVassalOrder(orderId);
    return;
  }
  forceReadyAllTroops(order);
}

/** 领命后还没点就绪，到时把全部守军和驻军设为征调部队。 */
function expirePreparingSelection(orderId) {
  const order = state.vassalOrders.get(orderId);
  if (!order || order.status !== 'preparing') return;
  forceReadyAllTroops(order);
}

function expireConscriptClaim(orderId) {
  const order = state.vassalOrders.get(orderId);
  if (!order || !order.claimMode || order.status !== 'choosing') return;
  const vassal = relationProfile(order.vassalUid);
  const lord = relationProfile(order.lordUid);
  dropVassalOrder(order.id);
  const text = `${lord ? lord.name : '宗主'} 征召 ${vassal ? vassal.name : '附庸'} 已超时，没有交出部队`;
  const lordOnline = state.players.get(order.lordUid);
  if (lordOnline) send(lordOnline.ws, { t: 'toast', text });
  const vassalOnline = state.players.get(order.vassalUid);
  if (vassalOnline) send(vassalOnline.ws, { t: 'toast', text: '征召已超时，没有交出部队' });
}

function startConscriptClaimTimer(order) {
  clearVassalOrderTimer(order);
  const decisionMs = vassalDecisionMs();
  order.decideBy = order.createdAt + decisionMs;
  order.expiresAt = order.decideBy;
  order.timer = setTimeout(() => expireConscriptClaim(order.id), Math.max(0, order.decideBy - Date.now()));
  if (order.timer && order.timer.unref) order.timer.unref();
}

function requestTroopConscript(p, msg) {
  if (state.phase !== 'playing') return send(p.ws, { t: 'toast', text: '对局未在进行中' });
  const found = directVassalOf(p, msg.vassalId);
  if (found.error) return send(p.ws, { t: 'toast', text: found.error });
  if (state.roundLeft.has(found.vassal.uid)) return send(p.ws, { t: 'toast', text: '该玩家已退出本局' });
  const online = state.players.get(found.vassal.uid);
  if (!online || !online.ws) return send(p.ws, { t: 'toast', text: `${found.vassal.name} 不在线，不能征召` });
  const openOrders = [...state.vassalOrders.values()].filter((order) =>
    order && order.vassalUid === found.vassal.uid && order.lordUid === p.uid);
  if (openOrders.some((order) => !order.claimMode && (order.status === 'pending' || order.status === 'preparing' || order.status === 'ready' || order.status === 'obeyed'))) {
    return send(p.ws, { t: 'toast', text: `${found.vassal.name} 已有进行中的征召` });
  }
  for (const order of openOrders) {
    if (order.claimMode && order.status === 'choosing') dropVassalOrder(order.id);
  }
  const now = Date.now();
  const orderId = `VO-${state.nextVassalOrderId++}`;
  const order = {
    id: orderId,
    lordUid: p.uid,
    vassalUid: found.vassal.uid,
    cityId: '',
    cityName: '',
    target: null,
    status: 'choosing',
    sources: [],
    claimMode: true,
    decidedAt: 0,
    createdAt: now,
    expiresAt: now,
  };
  state.vassalOrders.set(orderId, order);
  startConscriptClaimTimer(order);
  if (typeof api.refreshMatchBotFacts === 'function') api.refreshMatchBotFacts();
  send(online.ws, {
    t: 'conscript-setup',
    orderId,
    lordId: p.id,
    lordName: p.name,
    decideBy: order.decideBy,
    expiresAt: order.expiresAt,
    claimMode: true,
  });
  send(p.ws, { t: 'toast', text: `已让 ${found.vassal.name} 选择要征召的部队` });
}

function startVassalOrderTimer(order) {
  clearVassalOrderTimer(order);
  const decisionMs = vassalDecisionMs();
  order.decideBy = order.createdAt + decisionMs;
  const delay = Math.max(0, order.decideBy - Date.now());
  order.timer = setTimeout(() => autoVassalOrderTimeout(order.id), delay);
  if (order.timer && order.timer.unref) order.timer.unref();
}

function requestVassalSupport(p, msg) {
  if (state.phase !== 'playing') return send(p.ws, { t: 'toast', text: '对局未在进行中' });
  const found = directVassalOf(p, msg.vassalId);
  if (found.error) return send(p.ws, { t: 'vassal-action-result', ok: false, action: 'mobilize', text: found.error });
  if (state.roundLeft.has(found.vassal.uid)) {
    return send(p.ws, { t: 'vassal-action-result', ok: false, action: 'mobilize', text: '该附庸已退出本局' });
  }
  const cooldownLeft = conscriptCooldownUntil(p.uid, found.vassal.uid) - Date.now();
  if (cooldownLeft > 0) {
    return send(p.ws, {
      t: 'vassal-action-result',
      ok: false,
      action: 'mobilize',
      text: `征召冷却中，还需 ${Math.ceil(cooldownLeft / 1000)} 秒才能再次征召 ${found.vassal.name}`,
    });
  }
  const map = api.roomMap();
  if (!map) return send(p.ws, { t: 'vassal-action-result', ok: false, action: 'mobilize', text: '当前地图不可用' });
  const targetCityId = String(msg.targetCityId || msg.cityId || '');
  const targetCity = map.cities.find((item) => item && item.id === targetCityId) || null;
  if (!targetCity) {
    return send(p.ws, {
      t: 'vassal-action-result',
      ok: false,
      action: 'mobilize',
      text: '请先在攻打面板里点选要攻打的城池，再征调附庸',
    });
  }
  const target = api.cityCore(map, targetCity);
  if (!target) {
    return send(p.ws, { t: 'vassal-action-result', ok: false, action: 'mobilize', text: `「${targetCity.name}」没有核心点，无法征调` });
  }
  const owner = api.cityOwnerOf(targetCity.id);
  if (owner && owner.uid && factionRootUid(owner.uid) === factionRootUid(p.uid)) {
    return send(p.ws, {
      t: 'vassal-action-result',
      ok: false,
      action: 'mobilize',
      text: `「${targetCity.name}」属于本方势力，不能征调附庸来攻打`,
    });
  }
  const mobilizeFrontIds = [];
  const mobilizeRoot = factionRootUid(p.uid);
  for (const [cityId, ownerUid] of state.cityOwners) {
    if (ownerUid && factionRootUid(ownerUid) === mobilizeRoot) mobilizeFrontIds.push(cityId);
  }
  if (!api.attackCitiesTouch(map, mobilizeFrontIds, targetCity)) {
    return send(p.ws, {
      t: 'vassal-action-result',
      ok: false,
      action: 'mobilize',
      text: `「${targetCity.name}」与你的势力都不接壤，不能征调`,
    });
  }
  const troops = Math.max(0, Math.round(api.conscriptableTroopsOf(found.vassal.uid)));
  if (troops <= 0) {
    return send(p.ws, {
      t: 'vassal-action-result',
      ok: false,
      action: 'mobilize',
      text: `${found.vassal.name} 当前没有兵力，无需征调`,
    });
  }
  // 同一附庸已有待处理的征调：目标没变就重新下发一次，目标变了就用新目标替换旧征调，
  // 避免宗主改了攻打目标后附庸面板还停在旧城池上。
  let superseded = null;
  for (const order of state.vassalOrders.values()) {
    if (order.vassalUid !== found.vassal.uid) continue;
    if (order.cityId === targetCity.id) {
      if (order.status === 'obeyed' || order.status === 'ready') {
        const label = order.status === 'ready' ? '已就绪' : '已领命';
        return send(p.ws, {
          t: 'vassal-action-result',
          ok: true,
          action: 'mobilize',
          orderId: order.id,
          text: `${found.vassal.name} ${label}：在${isCabinetMember(found.vassal.uid) ? '内阁' : '附庸'}标签页出征「${order.cityName}」时其部队会随军出发`,
        });
      }
      order.createdAt = Date.now();
      order.status = 'pending';
      order.expiresAt = Date.now() + 10 * 60 * 1000;
      startVassalOrderTimer(order);
      const delivered = sendVassalOrder(order);
      notifyVassalOrderStatus(order, 'pending');
      send(p.ws, {
        t: 'vassal-action-result',
        ok: true,
        action: 'mobilize',
        orderId: order.id,
        text: delivered
          ? `已重新向 ${found.vassal.name} 下发征调（目标仍是「${order.cityName}」），等待其选择领命或抗命`
          : `已保留对 ${found.vassal.name} 的征调（进攻「${order.cityName}」），对方上线后会收到通知`,
      });
      return;
    }
    superseded = order;
    break;
  }
  if (superseded) {
    // 换了目标且之前已有领命 / 抗命记录：把旧承诺作废，并提示附庸重新选择出兵城池
    const supersededOnline = state.players.get(superseded.vassalUid);
    if (supersededOnline && (superseded.status === 'obeyed' || superseded.status === 'ready' || superseded.status === 'preparing' || superseded.status === 'defied')) {
      const prior = superseded.status === 'defied'
        ? '抗命'
        : superseded.status === 'ready'
          ? '就绪'
          : '领命';
      send(supersededOnline.ws, {
        t: 'toast',
        text: `宗主改为攻打「${targetCity.name}」，之前对「${superseded.cityName}」的${prior}记录已重置，请重新选择要出兵的城池`,
      });
    }
    dropVassalOrder(superseded.id);
    notifyConscriptReserve(superseded.vassalUid);
  }
  const orderId = `VO-${state.nextVassalOrderId++}`;
  const order = {
    id: orderId,
    lordUid: p.uid,
    vassalUid: found.vassal.uid,
    cityId: targetCity.id,
    cityName: targetCity.name || '目标城池',
    target,
    status: 'pending',
    sources: [],
    decidedAt: 0,
    createdAt: Date.now(),
    expiresAt: Date.now() + 10 * 60 * 1000,
  };
  state.vassalOrders.set(orderId, order);
  startVassalOrderTimer(order);
  if (typeof api.refreshMatchBotFacts === 'function') api.refreshMatchBotFacts();
  const delivered = sendVassalOrder(order);
  notifyVassalOrderStatus(order, 'pending');
  send(p.ws, {
    t: 'vassal-action-result',
    ok: true,
    action: 'mobilize',
    orderId,
    text: delivered
      ? superseded
        ? `已把对 ${found.vassal.name} 的征调目标改为「${order.cityName}」，等待其选择领命或抗命`
        : `已向 ${found.vassal.name} 发出征调，让其进攻「${order.cityName}」，等待其选择领命或抗命`
      : `已记录对 ${found.vassal.name} 的征调（进攻「${order.cityName}」），对方上线后会收到通知`,
  });
  const online = state.players.get(found.vassal.uid);
  if (online) send(online.ws, { t: 'toast', text: `${p.name} 征调你出兵进攻「${order.cityName}」` });
}

function resolveVassalOrder(p, msg) {
  const orderId = String(msg.orderId || '');
  const order = state.vassalOrders.get(orderId);
  if (!order) return send(p.ws, { t: 'vassal-order-result', ok: false, action: '', text: '这次征调已失效' });
  if (order.vassalUid !== p.uid) return send(p.ws, { t: 'vassal-order-result', ok: false, action: '', text: '只有被征调的附庸可以回应' });
  if (Date.now() > (Number(order.expiresAt) || 0)) {
    dropVassalOrder(orderId);
    return send(p.ws, { t: 'vassal-order-result', ok: false, action: '', text: '征调已超时' });
  }
  const action = String(msg.action || '');
  const lord = relationProfile(order.lordUid);
  const lordOnline = state.players.get(order.lordUid);
  if (!lord) {
    dropVassalOrder(orderId);
    return send(p.ws, { t: 'vassal-order-result', ok: false, action, text: '宗主已不在本局' });
  }

  if (action === 'claim') {
    const choosing = order.claimMode && order.status === 'choosing';
    const accepted = order.status === 'pending' || order.status === 'preparing';
    if (!choosing && !accepted) {
      return send(p.ws, { t: 'vassal-order-result', ok: false, action: 'claim', orderId, text: '这次征召已失效' });
    }
    if (Date.now() > (Number(order.decideBy) || 0)) {
      dropVassalOrder(orderId);
      return send(p.ws, { t: 'vassal-order-result', ok: false, action: 'claim', orderId, text: '征召已超时' });
    }
    const claimed = api.claimTroopsForLord(p.uid, order.lordUid, msg.sources);
    if (!claimed || claimed.error) {
      return send(p.ws, {
        t: 'vassal-order-result',
        ok: false,
        action: 'claim',
        orderId,
        text: (claimed && claimed.error) || '征召没有完成',
      });
    }
    dropVassalOrder(orderId);
    const names = claimed.names || [];
    const text = names.length ? `已把 ${names.join('、')} 交给 ${lord.name} 指挥` : `已把部队交给 ${lord.name} 指挥`;
    if (lordOnline) send(lordOnline.ws, { t: 'toast', text: `${p.name} 已就绪：${names.join('、') || '部队'} 由你指挥` });
    api.sendTo(api.roundPlayerList(), { t: 'sys', text: `${p.name} 响应 ${lord.name} 的征召，${names.join('、') || '部队'} 改由 ${lord.name} 指挥` });
    return send(p.ws, { t: 'vassal-order-result', ok: true, action: 'claim', orderId, text });
  }

  if (action === 'prepare') {
    if (order.status === 'ready' || order.status === 'obeyed') {
      return send(p.ws, { t: 'vassal-order-result', ok: true, action: 'prepare', text: '' });
    }
    order.status = 'preparing';
    clearVassalOrderTimer(order);
    const delay = Math.max(0, (Number(order.decideBy) || 0) - Date.now());
    order.timer = setTimeout(() => expirePreparingSelection(order.id), delay);
    if (order.timer && order.timer.unref) order.timer.unref();
    notifyVassalOrderStatus(order, 'preparing');
    api.saveRoundSnapshotNow();
    return send(p.ws, { t: 'vassal-order-result', ok: true, action: 'prepare', text: '' });
  }

  if (action === 'obey' || action === 'ready') {
    const map = api.roomMap();
    if (!map) return send(p.ws, { t: 'vassal-order-result', ok: false, action: 'obey', text: '当前地图不可用' });
    const targetCity = map.cities.find((item) => item && item.id === order.cityId) || null;
    const target = targetCity ? (api.cityCore(map, targetCity) || order.target || null) : null;
    if (!targetCity || !target) {
      dropVassalOrder(orderId);
      return send(p.ws, { t: 'vassal-order-result', ok: false, action: 'obey', text: '征调的目标城池已不可用' });
    }
    const targetOwner = api.cityOwnerOf(targetCity.id);
    if (targetOwner && targetOwner.uid && factionRootUid(targetOwner.uid) === factionRootUid(p.uid)) {
      return send(p.ws, {
        t: 'vassal-order-result',
        ok: false,
        action: 'obey',
        text: `「${targetCity.name}」属于本方势力，不能进攻`,
      });
    }
    // 附庸在自己面板里勾选的出兵城池：先整体校验，任何一项不合法都不发兵
    const sources = api.normalizeAttackSources(msg.sources);
    if (!sources.length) {
      return send(p.ws, {
        t: 'vassal-order-result',
        ok: false,
        action: 'obey',
        text: '请勾选要征召的守军或驻军',
      });
    }
    const owned = api.ownedCityIdsOf(p.uid);
    const occupiedCityIds = new Set([...state.battles.values()].map((b) => b.cityId));
    const plans = [];
    const seenCity = new Set();
    const seenMarch = new Set();
    for (const src of sources) {
      if (src.type === 'garrison') {
        if (seenMarch.has(src.marchId)) {
          return send(p.ws, { t: 'vassal-order-result', ok: false, action: 'obey', text: '同一支部队只能选择一次' });
        }
        seenMarch.add(src.marchId);
        const march = state.marches.get(src.marchId);
        if (!march || Number(march.uid) !== Number(p.uid)) {
          return send(p.ws, { t: 'vassal-order-result', ok: false, action: 'obey', text: '这支部队已经变化' });
        }
        if (march.battleId || march.status === 'fighting' || march.seizeHold) {
          return send(p.ws, { t: 'vassal-order-result', ok: false, action: 'obey', text: '交战中的部队不能征召' });
        }
        if (march.status !== 'garrison') {
          return send(p.ws, { t: 'vassal-order-result', ok: false, action: 'obey', text: '只能征召守军或驻军' });
        }
        if (march.forLord === true || (march.vassalOrderId && march.vassalOrderId !== order.id)) {
          return send(p.ws, { t: 'vassal-order-result', ok: false, action: 'obey', text: '这支部队已经是征召部队' });
        }
        const troops = Math.max(0, Math.floor(Number(march.troops) || 0));
        if (troops < 1) {
          return send(p.ws, { t: 'vassal-order-result', ok: false, action: 'obey', text: '这支驻军已经没有兵力' });
        }
        plans.push({ type: 'garrison', march, troops, label: String(march.name || '').trim() || '驻军' });
        continue;
      }
      if (!src.unitType) {
        return send(p.ws, { t: 'vassal-order-result', ok: false, action: 'obey', text: '请选择兵种' });
      }
      const cityKind = `${src.cityId}:${src.unitType}`;
      if (seenCity.has(cityKind)) {
        return send(p.ws, { t: 'vassal-order-result', ok: false, action: 'obey', text: '同一座城池的同一兵种只能选择一次' });
      }
      seenCity.add(cityKind);
      const origin = map.cities.find((item) => item && item.id === src.cityId);
      if (!origin) {
        return send(p.ws, { t: 'vassal-order-result', ok: false, action: 'obey', text: '选择的城池不存在' });
      }
      if (!owned.includes(src.cityId)) {
        return send(p.ws, {
          t: 'vassal-order-result',
          ok: false,
          action: 'obey',
          text: `「${origin.name}」不是你的城池，不能从这里出兵`,
        });
      }
      if (occupiedCityIds.has(src.cityId)) {
        return send(p.ws, {
          t: 'vassal-order-result',
          ok: false,
          action: 'obey',
          text: `「${origin.name}」正在交战，不能派出守军`,
        });
      }
      const from = api.cityCore(map, origin);
      if (!from) {
        return send(p.ws, { t: 'vassal-order-result', ok: false, action: 'obey', text: `「${origin.name}」没有设置核心点` });
      }
      const route = api.shortestPath(map, from, target, api.marchPace(map, p.uid, origin.id, 'attack'));
      if (!route || route.length < 2) {
        return send(p.ws, {
          t: 'vassal-order-result',
          ok: false,
          action: 'obey',
          text: `「${origin.name}」找不到通往「${targetCity.name}」的行军路线`,
        });
      }
      const stock = api.troopCountsOfCity(src.cityId)[src.unitType] || 0;
      const decoyCount = Math.max(0, Math.round(Number(src.decoyCount) || 0));
      const sendsDecoys = decoyCount > 0 || src.decoys === true;
      if (src.troops > stock || (src.troops < 1 && !sendsDecoys)) {
        return send(p.ws, {
          t: 'vassal-order-result',
          ok: false,
          action: 'obey',
          text: `「${origin.name}」出兵数量须大于 0 且不超过该城兵力 ${stock}`,
        });
      }
      if (decoyCount > 0 && typeof api.bindRequestedDecoys === 'function') {
        const decoyError = api.bindRequestedDecoys(p.uid, {}, decoyCount, origin.id);
        if (decoyError) {
          return send(p.ws, {
            t: 'vassal-order-result',
            ok: false,
            action: 'obey',
            text: decoyError,
          });
        }
      }
      plans.push({
        type: 'city',
        city: origin,
        route,
        troops: src.troops,
        unitType: src.unitType,
        decoys: src.decoys === true && decoyCount < 1,
        decoyCount,
        label: `「${origin.name}」${src.troops + decoyCount}`,
      });
    }

    // 就绪只登记承诺。填写的守军数量抽成停在城池核心的征调部队，剩下的守军留在城里。
    const ready = action === 'ready';
    const firstPledge = order.status === 'pending' || order.status === 'preparing';
    order.status = ready ? 'ready' : 'obeyed';
    order.sources = plans.map((plan) => (
      plan.type === 'garrison'
        ? { type: 'garrison', marchId: plan.march.id, troops: plan.troops }
        : { type: 'city', cityId: plan.city.id, unitType: plan.unitType, troops: plan.troops, decoys: plan.decoys === true, decoyCount: plan.decoyCount || 0 }
    ));
    for (const plan of plans) {
      if (plan.type !== 'garrison') continue;
      plan.march.vassalOrderId = order.id;
    }
    if (typeof api.liftConscriptCityStock === 'function') {
      order.sources = api.liftConscriptCityStock(order);
    }
    order.decidedAt = Date.now();
    clearVassalOrderTimer(order);
    order.expiresAt = Date.now() + 10 * 60 * 1000;
    if (ready) armConscriptMarchDeadline(order);
    notifyVassalOrderStatus(order, order.status);
    const dispatched = order.sources.map((src) => {
      if (src && src.type === 'garrison') {
        const march = state.marches.get(String(src.marchId || ''));
        const name = String(march && march.name || '').trim() || '驻军';
        return `${name} ${src.troops}`;
      }
      return src.decoyCount > 0 ? `守军 ${src.troops}、疑军 ${src.decoyCount}` : `守军 ${src.troops}`;
    });
    if (firstPledge) {
      noteVassalObey(p.uid, plans.reduce((sum, plan) => sum + plan.troops + (plan.decoyCount || 0), 0));
    }
    const text = `${p.name} 领命：从 ${dispatched.join('、')} 兵待宗主在${orderSideLabel(order)}标签页出征「${targetCity.name}」时随军进攻；攻下的城池归宗主 ${lord.name}`;
    api.sendTo(api.roundPlayerList(), { t: 'sys', text });
    send(p.ws, { t: 'vassal-order-result', ok: true, action: ready ? 'ready' : 'obey', orderId, text });
    if (lordOnline) send(lordOnline.ws, { t: 'vassal-order-result', ok: true, action: ready ? 'ready' : 'obey', orderId, text });
    if (plans.some((plan) => plan.type === 'garrison')) api.broadcastMarchState();
    broadcastRelations();
    notifyConscriptReserve(p.uid);
    api.saveRoundSnapshotNow();
    return;
  }

  if (action === 'defy') {
    const cost = api.vassalCostOf('defyCost');
    const costLabel = api.costTextOf(cost);
    if (!api.canAffordCost(p.uid, cost)) {
      return send(p.ws, {
        t: 'vassal-order-result',
        ok: false,
        action: 'defy',
        text: `抗命需要支付 ${costLabel}，当前资源不足，无法抗命`,
        cost,
      });
    }
    api.payCost(p.uid, cost);
    noteVassalDefy(p.uid);
    notifyVassalOrderStatus(order, 'defied');
    dropVassalOrder(orderId);
    const text = `${p.name} ${api.payPhrase(cost)}抗命，未派兵驰援 ${lord.name}`;
    api.sendTo(api.roundPlayerList(), { t: 'sys', text });
    send(p.ws, { t: 'vassal-order-result', ok: true, action: 'defy', text });
    if (lordOnline) send(lordOnline.ws, { t: 'vassal-order-result', ok: true, action: 'defy', text });
    api.broadcastResources();
    broadcastRelations();
    api.saveRoundSnapshotNow();
    return;
  }

  return send(p.ws, { t: 'vassal-order-result', ok: false, action, text: '请选择领命或抗命' });
}

publishBinding('FACTION_COLORS', () => FACTION_COLORS, () => { throw new Error('FACTION_COLORS is not reassigned'); });
publishBinding('FACTION_BADGES', () => FACTION_BADGES, () => { throw new Error('FACTION_BADGES is not reassigned'); });

function operationBlocked(p, type) {
  return state.roundDeprived.has(p.uid) && DEPRIVED_BLOCKED_MESSAGES.has(type);
}

const VASSAL_TAX_KINDS = [
  { key: 'money', name: '钱', minField: 'vassalTaxMoneyMin', maxField: 'vassalTaxMoneyMax' },
  { key: 'food', name: '粮', minField: 'vassalTaxFoodMin', maxField: 'vassalTaxFoodMax' },
];

function vassalCostOf(key) {
  return api.costObjectOf(api.cfg()[key], api.cfg()[`${key}Money`]);
}

function cabinetRebelCostOf() {
  const conf = api.cfg();
  if (conf.cabinetRebelCost && typeof conf.cabinetRebelCost === 'object') {
    return api.costObjectOf(conf.cabinetRebelCost, conf.cabinetRebelCostMoney);
  }
  return vassalCostOf('rebelCost');
}

function clampDecisionSeconds(seconds) {
  const n = Math.round(Number(seconds));
  if (!Number.isFinite(n)) return 15;
  return Math.max(1, Math.min(600, n));
}

function vassalTaxSpec(kind) {
  return VASSAL_TAX_KINDS.find((item) => item.key === kind) || VASSAL_TAX_KINDS[0];
}

function vassalTaxRange(kind = 'money') {
  const spec = vassalTaxSpec(kind);
  const min = Math.max(0, Math.min(100, Math.round(Number(api.cfg()[spec.minField]) || 0)));
  const maxRaw = Math.round(Number(api.cfg()[spec.maxField]));
  const max = Math.max(min, Math.min(100, Number.isFinite(maxRaw) ? maxRaw : 100));
  return { min, max };
}

function vassalTaxRanges() {
  return { money: vassalTaxRange('money'), food: vassalTaxRange('food') };
}

function clampVassalTax(value, kind = 'money') {
  const { min, max } = vassalTaxRange(kind);
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function isValidVassalTax(value, kind = 'money') {
  const { min, max } = vassalTaxRange(kind);
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= min && n <= max;
}

function vassalTaxRangeText(kind = 'money') {
  const { min, max } = vassalTaxRange(kind);
  return `${min}–${max}`;
}

function vassalTaxText(rates) {
  return VASSAL_TAX_KINDS.map((item) => `${item.name} ${Math.round(Number(rates && rates[item.key]) || 0)}%`).join(' / ');
}

function tributeRatesOf(vassalUid, info) {
  if (api.isCabinetMember(vassalUid)) return { money: 0, food: 0 };
  return vassalTaxOf(info);
}

function vassalTaxOf(info) {
  const legacy = info && info.taxRate !== undefined ? info.taxRate : undefined;
  const moneyRaw = info && info.taxMoneyRate !== undefined ? info.taxMoneyRate : legacy;
  const foodRaw = info && info.taxFoodRate !== undefined ? info.taxFoodRate : legacy;
  return {
    money: clampVassalTax(moneyRaw === undefined ? 0 : moneyRaw, 'money'),
    food: clampVassalTax(foodRaw === undefined ? 0 : foodRaw, 'food'),
  };
}

/* BEGIN API */
Object.assign(api, {
  factionBadgeForColor,
  vassalLordOf,
  factionRootUid,
  effectiveFactionBadgeOf,
  assignOpeningFactionBadges,
  clearFactionBadgeFields,
  applyFactionBadgeFields,
  openingFactionBadgePlan,
  detachDirectVassals,
  checkHegemonyVictory,
  promptHegemonySoloIfNeeded,
  sendHegemonySoloPrompt,
  enfeoffRewardOf,
  grantEnfeoffReward,
  directVassalUids,
  relationProfile,
  isSuzerainOf,
  isCabinetMember,
  clearCabinetForVassal,
  adoptLegacyCityCabinet,
  relationsPayload,
  rebelPriceOf,
  vassalCostsFor,
  cabinetMaxOf,
  cabinetCountOf,
  vassalRulesPayload,
  broadcastRelations,
  detachVassal,
  vassalSecondaryText,
  attachVassal,
  noteVassalRelief,
  noteVassalObey,
  noteVassalDefy,
  noteVassalRebel,
  noteVassalFactionGift,
  noteVassalForeignTrade,
  beginVassalAssist,
  trackVassalAssistMarch,
  refundVassalAssist,
  sweepVassalAssist,
  enfeoffLandlessPlayer,
  requestVassal,
  resolveVassalRequest,
  transferVassalTree,
  collectDailyTribute,
  resolveVassalChoice,
  moveCityAssets,
  postedWasCaptive,
  captivesPostedIn,
  settleNpcPostsOnCityTaken,
  cancelTasksOfCity,
  transferSingleCity,
  notifyUid,
  settlePlayerCityCapture,
  captureAllowsVassal,
  applyVassalOffer,
  clearVassalOfferTimer,
  dropVassalOffer,
  clearVassalOffers,
  armVassalOfferDeadline,
  expireVassalOffer,
  vassalOfferPayload,
  defenderBreakPayload,
  notifyDefenderOffer,
  notifyDefenderOfferClosed,
  dismissDefenderBreakNotice,
  flushVassalOffers,
  flushVassalRequestCooldowns,
  flushCabinetApplyState,
  flushCityGiftOffers,
  holdInboundOwnCitiesForSeize,
  recallNonGarrisonInbound,
  attachMarchToSeizeOffer,
  pendingCityBreakOffer,
  openVassalOffer,
  roundPlayerByPublicId,
  directVassalOf,
  setVassalCabinet,
  clearVassalCabinet,
  parkLordPostsOffCity,
  rememberPlayerCities,
  cabinetGiftTarget,
  giftCityToCabinet,
  setVassalTax,
  transferAllCities,
  zeroPlayerStockResources,
  storedCityStockTotal,
  marchOwnedBy,
  detachMarchChases,
  supportInitialOf,
  clearDeprivedFieldTroops,
  removeDeprivedTroopsFromBattle,
  depriveVassal,
  raiseRebelPrice,
  rebelAgainstLord,
  sendVassalOrder,
  flushVassalOrders,
  flushCabinetNotice,
  vassalDecisionMs,
  clearVassalOrderTimer,
  dropVassalOrder,
  conscriptMarchMs,
  conscriptCooldownMs,
  conscriptCooldownKey,
  conscriptCooldownUntil,
  armConscriptMarchDeadline,
  expireConscriptMarch,
  orderPledgeTroops,
  notifyVassalOrderStatus,
  notifyConscriptReserve,
  autoVassalOrderTimeout,
  startVassalOrderTimer,
  requestVassalSupport,
  resolveVassalOrder,
  operationBlocked,
  vassalCostOf,
  cabinetRebelCostOf,
  clampDecisionSeconds,
  vassalTaxSpec,
  vassalTaxRange,
  vassalTaxRanges,
  clampVassalTax,
  isValidVassalTax,
  vassalTaxRangeText,
  vassalTaxText,
  tributeRatesOf,
  vassalTaxOf,
  onHegemonyChoice,
  onEnfeoff,
  onVassalRequest,
  formTutorialCabinet,
  tutorialTryConscript,
  tutorialPulse,
  onVassalResponse,
  onVassalChoice,
  onVassalNoticeClose,
  onVassalRefresh,
  onVassalTax,
  onVassalCabinet,
  onVassalCabinetClear,
  onVassalGiftCity,
  onVassalDeprive,
  onVassalRebel,
  onRaiseRebelPrice,
  onVassalMobilize,
  onVassalOrderReply,
  handleHttp,
});
/* END API */

function onHegemonyChoice(p, msg) {
      if (state.phase !== 'playing' || api.roomMode() !== 'hegemony') return;
      if (!state.roundPlayers.has(p.uid) || state.roundLeft.has(p.uid)) return;
      const active = api.activeRoundParticipants();
      if (active.length !== 1 || active[0].uid !== p.uid) {
        return send(p.ws, { t: 'toast', text: '当前不是只剩你一人的争霸局面' });
      }
      const choice = String(msg.choice || '');
      if (choice === 'enthrone') {
        state.hegemonySoloPromptUid = '';
        api.endRound(`${p.name} 选择登基，成为本局最后的势力`, p.uid, 'hegemony', '登基');
        return;
      }
      if (choice === 'continue') {
        state.hegemonySoloPromptUid = '';
        api.saveRoundSnapshotNow();
        send(p.ws, { t: 'toast', text: '你选择继续争霸，直到占领全部最高等级城池' });
        broadcast({ t: 'sys', text: `${p.name} 选择继续争霸` });
        return;
      }
      return send(p.ws, { t: 'toast', text: '无效的选择' });
}

function onEnfeoff(p, msg) {
      return enfeoffLandlessPlayer(
        p,
        String(msg.playerId || msg.to || ''),
        String(msg.cityId || ''),
        { money: msg.money, food: msg.food, troops: msg.troops },
      );
}

function formTutorialCabinet(lordUid, vassalUid) {
  attachVassal(lordUid, vassalUid, { money: 0, food: 0 });
  const joined = appointJoinedCabinet(lordUid, vassalUid, '新手引导结成内阁');
  const room = currentRoom();
  if (room && room.tutorial) room.tutorial.cabinet = joined === true;
  broadcastRelations();
  if (typeof api.broadcastResources === 'function') api.broadcastResources();
  return joined;
}

function tutorialConscriptSource(bot, city) {
  const map = api.roomMap();
  const target = map && api.cityCore(map, city);
  if (!map || !target || !bot) return null;
  const occupied = new Set([...state.battles.values()].map((battle) => battle.cityId));
  let best = null;
  for (const cityId of api.ownedCityIdsOf(bot.uid)) {
    if (occupied.has(cityId)) continue;
    const count = api.troopCountsOfCity(cityId).infantry || 0;
    if (count < 1) continue;
    const origin = map.cities.find((item) => item && item.id === cityId);
    const from = origin && api.cityCore(map, origin);
    const route = from && api.shortestPath(map, from, target, api.marchPace(map, bot.uid, origin.id, 'attack'));
    if (!route || route.length < 2) continue;
    if (!best || count > best.troops) best = { cityId, troops: count };
  }
  return best;
}

function tutorialLiveConscript(bot, city) {
  if (!bot || !city) return null;
  for (const item of state.vassalOrders.values()) {
    if (!item || item.vassalUid !== bot.uid || item.cityId !== city.id) continue;
    if (item.status === 'obeyed' || item.status === 'ready') return item;
  }
  return null;
}

/** 开局那 20 兵已经派去北平时，主城是空的，内阁出征按钮会一直不能点。补上能走到目标的步兵。 */
function tutorialGrantMarchTroops(bot, city) {
  const map = api.roomMap();
  const target = map && api.cityCore(map, city);
  if (!map || !target || !bot || typeof api.setCityTroops !== 'function') return null;
  const occupied = new Set([...state.battles.values()].map((battle) => battle.cityId));
  const ids = [];
  const home = typeof api.playerCity === 'function' ? api.playerCity(bot) : null;
  if (home && home.id) ids.push(home.id);
  for (const cityId of api.ownedCityIdsOf(bot.uid)) {
    if (!ids.includes(cityId)) ids.push(cityId);
  }
  for (const cityId of ids) {
    if (occupied.has(cityId)) continue;
    const origin = map.cities.find((item) => item && item.id === cityId);
    const from = origin && api.cityCore(map, origin);
    const route = from && api.shortestPath(map, from, target, api.marchPace(map, bot.uid, origin.id, 'attack'));
    if (!route || route.length < 2) continue;
    const have = Math.max(0, Math.floor(Number(api.troopCountsOfCity(cityId).infantry) || 0));
    const troops = have >= 1 ? have : 20;
    if (have < 1) {
      api.setCityTroops(cityId, troops);
      if (typeof api.broadcastResources === 'function') api.broadcastResources();
      console.log(`[教学] 教习「${origin.name || cityId}」没有可征召的步兵，补了 ${troops} 兵`);
    }
    return { cityId, troops };
  }
  return null;
}

function tutorialTryConscript() {
  const room = currentRoom();
  const progress = room && room.tutorial;
  if (!progress || progress.cabinet !== true) return false;
  const lord = state.players.get(Number(progress.uid));
  const bot = state.players.get(Number(progress.botUid));
  const map = api.roomMap();
  const city = map && map.cities.find((item) => item && item.id === progress.cityHigh);
  if (!lord || !bot || !map || !city) return false;
  const existing = tutorialLiveConscript(bot, city);
  if (existing) {
    notifyVassalOrderStatus(existing, existing.status);
    progress.conscriptArmed = true;
    return true;
  }
  progress.conscriptArmed = false;
  const frontIds = [];
  for (const [cityId, ownerUid] of state.cityOwners) {
    if (ownerUid && factionRootUid(ownerUid) === factionRootUid(lord.uid)) frontIds.push(cityId);
  }
  if (!api.attackCitiesTouch(map, frontIds, city)) return false;
  const source = tutorialConscriptSource(bot, city) || tutorialGrantMarchTroops(bot, city);
  if (!source) {
    if (!progress.conscriptGapLogged) {
      progress.conscriptGapLogged = true;
      console.log(`[教学] 教习还没有能开往 ${city.name} 的兵力，出征按钮先不能点`);
    }
    return false;
  }
  progress.conscriptGapLogged = false;
  let order = null;
  for (const item of state.vassalOrders.values()) {
    if (!item || item.vassalUid !== bot.uid || item.cityId !== city.id) continue;
    if (item.status === 'pending' || item.status === 'preparing') order = item;
  }
  if (!order) {
    if (state.conscriptCooldowns) state.conscriptCooldowns.delete(conscriptCooldownKey(lord.uid, bot.uid));
    requestVassalSupport(lord, { vassalId: bot.id, targetCityId: city.id });
    for (const item of state.vassalOrders.values()) {
      if (!item || item.vassalUid !== bot.uid || item.cityId !== city.id) continue;
      if (item.status === 'obeyed' || item.status === 'ready') {
        notifyVassalOrderStatus(item, item.status);
        progress.conscriptArmed = true;
        return true;
      }
      if (item.status === 'pending' || item.status === 'preparing') order = item;
    }
  }
  if (!order) return false;
  const silent = { readyState: 1, send() {} };
  resolveVassalOrder({ ...bot, ws: bot.ws || silent }, {
    orderId: order.id,
    action: 'obey',
    sources: [{ type: 'city', cityId: source.cityId, unitType: 'infantry', troops: source.troops }],
  });
  const live = state.vassalOrders.get(order.id);
  if (!live || (live.status !== 'obeyed' && live.status !== 'ready')) return false;
  progress.conscriptArmed = true;
  console.log(`[教学] 已征召教习一起攻打 ${city.name}`);
  return true;
}

/** 高级城这一步里，征召还没就绪就继续试。已经就绪时再告诉客户端一次，避免刷新后按钮仍是灰的。 */
function tutorialPulse() {
  const room = currentRoom();
  const progress = room && room.tutorial;
  if (!progress || progress.step !== 'high') return;
  const now = Date.now();
  if (now - (Number(progress.conscriptTryAt) || 0) < 2000) return;
  progress.conscriptTryAt = now;
  tutorialTryConscript();
}

function onVassalRequest(p, msg) {
  const room = currentRoom();
  if (room && room.origin === 'tutorial' && room.tutorial && room.tutorial.step === 'cabinet' && Number(room.tutorial.uid) === Number(p.uid)) {
    formTutorialCabinet(p.uid, Number(room.tutorial.botUid));
    tutorialTryConscript();
    send(p.ws, {
      t: 'tutorial-intro',
      lines: ['内阁成员和你共享胜利。', '附庸不共享胜利。'],
      finished: false,
    });
    return;
  }
  if (typeof api.tutorialGate === 'function') {
    const blocked = api.tutorialGate(p.uid, { kind: 'vassal-request' });
    if (blocked) return send(p.ws, { t: 'toast', text: blocked });
  }
  return requestVassal(p, String(msg.to || msg.playerId || ''), msg && msg.kind);
}

function onVassalResponse(p, msg) {
      return resolveVassalRequest(p, msg);
}

function onVassalChoice(p, msg) {
      return resolveVassalChoice(p, msg);
}

function onVassalNoticeClose(p, msg) {
      return dismissDefenderBreakNotice(p, msg);
}

function onVassalRefresh(p, msg) {
      return send(p.ws, {
        t: 'relations',
        relations: relationsPayload(),
        vassalCosts: vassalCostsFor(p.uid),
      });
}

function onVassalTax(p, msg) {
      return setVassalTax(p, msg);
}

function onVassalCabinet(p, msg) {
      return setVassalCabinet(p, msg);
}

function onVassalCabinetApply(p) {
      return requestCabinetApply(p);
}

function onVassalCabinetApplyReply(p, msg) {
      return resolveCabinetApply(p, msg);
}

function onVassalCabinetClear(p, msg) {
      return clearVassalCabinet(p, msg);
}

function onVassalGiftCity(p, msg) {
      return giftCityToCabinet(p, msg);
}

function onVassalGiftReply(p, msg) {
      return resolveCityGift(p, msg);
}

function onVassalDeprive(p, msg) {
      return depriveVassal(p, msg);
}

function onVassalRebel(p, msg) {
      return rebelAgainstLord(p);
}

function onRaiseRebelPrice(p, msg) {
      return raiseRebelPrice(p, msg);
}

function onVassalMobilize(p, msg) {
      return requestVassalSupport(p, msg);
}

function onTroopConscript(p, msg) {
      return requestTroopConscript(p, msg);
}

function cancelReadyConscript(p, msg) {
  if (state.phase !== 'playing') return send(p.ws, { t: 'toast', text: '对局未在进行中' });
  const found = directVassalOf(p, msg.vassalId);
  if (found.error) return send(p.ws, { t: 'toast', text: found.error });
  let order = null;
  for (const item of state.vassalOrders.values()) {
    if (!item || item.lordUid !== p.uid || item.vassalUid !== found.vassal.uid) continue;
    if (item.status !== 'ready' && item.status !== 'obeyed') continue;
    order = item;
    break;
  }
  if (!order) return send(p.ws, { t: 'toast', text: `${found.vassal.name} 当前没有可取消的征召` });
  const cityName = order.cityName || '目标城池';
  order.status = 'cancelled';
  if (typeof api.releaseConscriptHold === 'function') api.releaseConscriptHold(order);
  notifyVassalOrderStatus(order, 'cancelled');
  dropVassalOrder(order.id);
  notifyConscriptReserve(found.vassal.uid);
  const text = `${p.name} 取消了对 ${found.vassal.name} 进攻「${cityName}」的征召`;
  api.sendTo(api.roundPlayerList(), { t: 'sys', text });
  send(p.ws, { t: 'toast', text: `已取消对 ${found.vassal.name} 的征召` });
  const vassalOnline = state.players.get(found.vassal.uid);
  if (vassalOnline) send(vassalOnline.ws, { t: 'toast', text: `${p.name} 取消了这次征召` });
  api.saveRoundSnapshotNow();
}

function onVassalOrderReply(p, msg) {
      return resolveVassalOrder(p, msg);
}

function onVassalOrderCancel(p, msg) {
      return cancelReadyConscript(p, msg);
}

/** 征调方改了攻打目标：还没出征的征调全部取消，对方部队恢复可用。 */
function onConscriptTargetChange(p, msg) {
  if (state.phase !== 'playing') return;
  const nextId = String(msg.cityId || '');
  const open = [];
  for (const order of state.vassalOrders.values()) {
    if (!order || order.lordUid !== p.uid) continue;
    if (order.status !== 'pending' && order.status !== 'preparing' && order.status !== 'ready' && order.status !== 'obeyed') continue;
    if (nextId && String(order.cityId) === nextId) continue;
    open.push(order);
  }
  if (!open.length) return;
  for (const order of open) {
    const vassal = relationProfile(order.vassalUid);
    const vassalOnline = state.players.get(order.vassalUid);
    order.status = 'cancelled';
    if (typeof api.releaseConscriptHold === 'function') api.releaseConscriptHold(order);
    notifyVassalOrderStatus(order, 'cancelled');
    dropVassalOrder(order.id);
    notifyConscriptReserve(order.vassalUid);
    const text = `攻打目标已变更，对${vassal ? vassal.name : '附庸'}进攻「${order.cityName}」的征调已取消，需要重新征调`;
    send(p.ws, { t: 'toast', text });
    if (vassalOnline) {
      send(vassalOnline.ws, {
        t: 'vassal-order-result',
        ok: true,
        action: 'cancel',
        orderId: order.id,
        text: `${p.name} 改了攻打目标，这次征调已取消`,
      });
    }
  }
  api.saveRoundSnapshotNow();
}

export const wsHandlers = {
  'hegemony-choice': onHegemonyChoice,
  'enfeoff': onEnfeoff,
  'vassal-request': onVassalRequest,
  'vassal-response': onVassalResponse,
  'vassal-choice': onVassalChoice,
  'vassal-garrison-start': onVassalGarrisonStart,
  'vassal-garrison-cancel': onVassalGarrisonCancel,
  'vassal-notice-close': onVassalNoticeClose,
  'vassal-refresh': onVassalRefresh,
  'vassal-tax': onVassalTax,
  'vassal-cabinet': onVassalCabinet,
  'vassal-cabinet-apply': onVassalCabinetApply,
  'vassal-cabinet-apply-reply': onVassalCabinetApplyReply,
  'vassal-cabinet-clear': onVassalCabinetClear,
  'vassal-gift-city': onVassalGiftCity,
  'vassal-gift-reply': onVassalGiftReply,
  'vassal-deprive': onVassalDeprive,
  'vassal-rebel': onVassalRebel,
  'raise-rebel-price': onRaiseRebelPrice,
  'vassal-mobilize': onVassalMobilize,
  'troop-conscript': onTroopConscript,
  'vassal-order-reply': onVassalOrderReply,
  'vassal-order-cancel': onVassalOrderCancel,
  'conscript-target-change': onConscriptTargetChange,
  'faction-badge-set': onFactionBadgeSet,
};
export const httpClaims = [];
export function handleHttp(_req, _res, _url) {
  return false;
}
