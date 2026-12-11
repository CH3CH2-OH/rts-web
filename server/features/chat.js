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

const MAX_CHAT_LEN = 120;

const PUBLIC_LOG_LIMIT = 60;
const publicLog = [];
const hallClients = new Set();

function rememberPublicChat(payload) {
  publicLog.push(payload);
  if (publicLog.length > PUBLIC_LOG_LIMIT) publicLog.shift();
}

function chatAvatar(person) {
  const url = String((person && person.avatar) || '');
  if (!url || url.startsWith('data:image/svg+xml')) return '';
  return url;
}

function publicLine(person, text) {
  return {
    t: 'chat',
    id: person.id,
    name: person.name,
    color: person.color || '',
    avatar: chatAvatar(person),
    text,
    at: Date.now(),
  };
}

function publicChatHistory() {
  return {
    t: 'public-log',
    lines: publicLog.map((line) => ({
      id: line.id,
      name: line.name,
      color: line.color || '',
      avatar: line.avatar || '',
      text: line.text,
    })),
  };
}

/** 公共频道跨房间、也覆盖还在游戏大厅的人。对局里的连接只收，不在这里决定能不能发。 */
function deliverPublicChat(payload) {
  rememberPublicChat(payload);
  forEachRoom(() => broadcast(payload));
  for (const client of hallClients) send(client.ws, payload);
}

function tokenFromReq(req) {
  try {
    return new URL(req.url || '/', 'http://localhost').searchParams.get('token') || '';
  } catch {
    return '';
  }
}

function dropHallClient(client) {
  hallClients.delete(client);
}

/** 游戏大厅没有房间，单独接一条只用于公共频道的连接，不占座位、不顶掉房间里的会话。 */
function handleHallConnection(ws, req) {
  const token = tokenFromReq(req);
  if (!api.isAccountToken(token)) {
    send(ws, { t: 'toast', text: '缺少账号凭证，请先到登录页登录' });
    try { ws.close(4000, 'missing-token'); } catch { /* ignore */ }
    return;
  }
  const acc = api.findAccount(token);
  if (!acc) {
    send(ws, { t: 'toast', text: '凭证已失效，请重新登录' });
    try { ws.close(4000, 'invalid-token'); } catch { /* ignore */ }
    return;
  }
  if (acc.loginBanned) {
    send(ws, { t: 'toast', text: '该账号已被禁止登录' });
    try { ws.close(4000, 'login-banned'); } catch { /* ignore */ }
    return;
  }
  const client = {
    ws,
    uid: acc.uid,
    id: acc.id,
    name: acc.name,
    avatar: acc.avatar || '',
    color: acc.color || '',
    windowStart: Date.now(),
    windowCount: 0,
  };
  hallClients.add(client);
  send(ws, publicChatHistory());
  if (typeof api.connectFriends === 'function') api.connectFriends(client.uid);
  ws.on('message', (raw) => {
    if (hallClients.has(client) === false) return;
    if (raw.length > 8 * 1024) {
      send(ws, { t: 'toast', text: '消息过大' });
      return;
    }
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (!msg || typeof msg.t !== 'string') return;
    if (msg.t === 'ping') {
      send(ws, { t: 'pong', at: msg.at });
      return;
    }
    if (msg.t === 'room-invite-answer') {
      if (typeof api.answerRoomInvite === 'function') api.answerRoomInvite(client, msg);
      return;
    }
    if (msg.t === 'friend-add' || msg.t === 'friend-accept' || msg.t === 'friend-reject' || msg.t === 'friend-remove') {
      const accNow = api.findAccount(token) || client;
      client.name = accNow.name || client.name;
      client.avatar = accNow.avatar || client.avatar || '';
      if (typeof api.handleFriendMessage === 'function') api.handleFriendMessage(client, msg);
      return;
    }
    if (msg.t !== 'chat') return;
    if (speechBlocked(client.uid)) {
      send(ws, { t: 'toast', text: '你已被禁止发言' });
      return;
    }
    const now = Date.now();
    if (now - client.windowStart >= 1000) {
      client.windowStart = now;
      client.windowCount = 0;
    }
    client.windowCount += 1;
    if (client.windowCount > 8) {
      send(ws, { t: 'toast', text: '发送过快，请稍候' });
      return;
    }
    const text = api.sanitizeText(msg.text, MAX_CHAT_LEN);
    if (!text) return;
    const accNow = api.findAccount(token) || client;
    deliverPublicChat(publicLine({
      id: client.id,
      name: accNow.name || client.name,
      color: accNow.color || client.color || '',
      avatar: accNow.avatar || '',
    }, text));
  });
  ws.on('close', () => {
    dropHallClient(client);
    if (typeof api.refreshFriendPresence === 'function') {
      setTimeout(() => api.refreshFriendPresence(client.uid), 0);
    }
  });
}

function eachOnlineClient(fn) {
  forEachRoom(() => {
    const playing = state.phase === 'playing' || state.phase === 'result';
    for (const player of state.players.values()) {
      fn({
        ws: player.ws,
        id: player.id,
        uid: player.uid,
        name: player.name,
        avatar: player.avatar || '',
        inGame: !!(playing && player.inGame),
      });
    }
  });
  for (const client of hallClients) {
    fn({
      ws: client.ws,
      id: client.id,
      uid: client.uid,
      name: client.name,
      avatar: client.avatar || '',
      inGame: false,
    });
  }
}

/* BEGIN API */
Object.assign(api, {
  onChat,
  onPm,
  pushFactionChannels,
  handleHallConnection,
  publicChatHistory,
  eachOnlineClient,
  handleHttp,
});
/* END API */

function speechBlocked(uid) {
  const hit = typeof api.findUserByUid === 'function' ? api.findUserByUid(uid) : null;
  return !!(hit && hit.user && hit.user.chatBanned);
}

function onRoomChat(p, msg) {
  if (speechBlocked(p.uid)) return send(p.ws, { t: 'toast', text: '你已被禁止发言' });
  const text = api.sanitizeText(msg.text, MAX_CHAT_LEN);
  if (!text) return;
  const payload = {
    t: 'room-chat',
    id: p.id,
    name: p.name,
    avatar: chatAvatar(p),
    text,
    at: Date.now(),
  };
  for (const player of state.players.values()) send(player.ws, payload);
}

function onChat(p, msg) {
  if (speechBlocked(p.uid)) return send(p.ws, { t: 'toast', text: '你已被禁止发言' });
  const text = api.sanitizeText(msg.text, MAX_CHAT_LEN);
  if (!text) return;
  deliverPublicChat(publicLine(p, text));
}

function onPm(p, msg) {
  if (speechBlocked(p.uid)) return send(p.ws, { t: 'toast', text: '你已被禁止发言' });
  const text = api.sanitizeText(msg.text, MAX_CHAT_LEN);
  if (!text) return;
  const target = api.allPlayers().find((x) => x.id === String(msg.to || ''));
  if (!target) return send(p.ws, { t: 'toast', text: '对方不在线' });
  if (target.uid === p.uid) return send(p.ws, { t: 'toast', text: '不能给自己发私聊' });
  const payload = {
    t: 'pm',
    from: { id: p.id, name: p.name, color: p.color || '' },
    to: { id: target.id, name: target.name },
    text,
    at: Date.now(),
  };
  send(target.ws, payload);
  send(p.ws, payload);
}

function personByUid(uid) {
  return state.players.get(uid)
    || state.players.get(Number(uid))
    || state.roundProfiles.get(uid)
    || state.roundProfiles.get(Number(uid))
    || null;
}

function memberKey(uid) {
  const person = personByUid(uid);
  if (person && person.uid !== undefined && person.uid !== null) return person.uid;
  return uid;
}

function sameUid(a, b) {
  return Number(a) === Number(b);
}

function factionRootUidOf(uid) {
  if (typeof api.factionRootUid === 'function') return api.factionRootUid(uid);
  return uid;
}

/** 附庸频道是势力里的非内阁附庸；内阁频道是势力里的内阁。领主两边有人时都在。 */
function factionChannelAccess(uid) {
  const root = factionRootUidOf(uid);
  let hasVassal = false;
  let hasCabinet = false;
  if (state.vassalInfo) {
    for (const [vassalUid, info] of state.vassalInfo) {
      if (!info || !sameUid(factionRootUidOf(vassalUid), root)) continue;
      if (info.cabinet === true) hasCabinet = true;
      else hasVassal = true;
    }
  }
  const info = state.vassalInfo && (state.vassalInfo.get(uid) || state.vassalInfo.get(Number(uid)));
  if (sameUid(root, uid)) return { root, vassal: hasVassal, cabinet: hasCabinet };
  if (info && info.cabinet === true) return { root, vassal: false, cabinet: true };
  if (info) return { root, vassal: true, cabinet: false };
  return { root, vassal: false, cabinet: false };
}

function factionChannelPayload(uid) {
  const access = factionChannelAccess(uid);
  const root = personByUid(access.root);
  return {
    t: 'faction-channels',
    vassal: access.vassal === true,
    cabinet: access.cabinet === true,
    rootId: root && root.id ? root.id : '',
    rootName: root && root.name ? root.name : '',
  };
}

function factionChannelMemberUids(rootUid, kind) {
  const members = new Set();
  if (!state.vassalInfo) return members;
  for (const [vassalUid, info] of state.vassalInfo) {
    if (!info || !sameUid(factionRootUidOf(vassalUid), rootUid)) continue;
    const cabinet = info.cabinet === true;
    if (kind === 'cabinet' ? cabinet : !cabinet) members.add(memberKey(vassalUid));
  }
  if (members.size) members.add(memberKey(rootUid));
  return members;
}

function pushFactionChannels(onlyUid) {
  const players = onlyUid !== undefined && onlyUid !== null && onlyUid !== ''
    ? [personByUid(onlyUid)].filter((player) => player && player.ws)
    : (typeof api.roundPlayerList === 'function' ? api.roundPlayerList() : [...state.players.values()]);
  for (const player of players) {
    if (!player || !player.ws) continue;
    send(player.ws, factionChannelPayload(player.uid));
  }
}

function onFactionChat(p, msg) {
  if (speechBlocked(p.uid)) return send(p.ws, { t: 'toast', text: '你已被禁止发言' });
  const kind = msg.kind === 'cabinet' ? 'cabinet' : msg.kind === 'vassal' ? 'vassal' : '';
  if (!kind) return;
  const text = api.sanitizeText(msg.text, MAX_CHAT_LEN);
  if (!text) return;
  const access = factionChannelAccess(p.uid);
  if (kind === 'cabinet' ? !access.cabinet : !access.vassal) {
    return send(p.ws, { t: 'toast', text: kind === 'cabinet' ? '你不在内阁频道' : '你不在附庸频道' });
  }
  const root = personByUid(access.root);
  const payload = {
    t: 'faction-chat',
    kind,
    rootId: root && root.id ? root.id : '',
    id: p.id,
    name: p.name,
    avatar: chatAvatar(p),
    text,
    at: Date.now(),
  };
  for (const uid of factionChannelMemberUids(access.root, kind)) {
    const member = personByUid(uid);
    if (member && member.ws) send(member.ws, payload);
  }
}

export const wsHandlers = {
  chat: onChat,
  'room-chat': onRoomChat,
  pm: onPm,
  'faction-chat': onFactionChat,
};
export const httpClaims = [];
export function handleHttp(_req, _res, _url) {
  return false;
}
