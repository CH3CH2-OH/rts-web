/**
 * 机器人实例。对局需要补空位时坐进房间，对局结束离开。
 * 入局时抄一份方案放在实例上。这一步还不走行为树。
 */

import { loadBotConfig as dbLoadBotConfig, saveBotConfig as dbSaveBotConfig } from '../db/index.js';
import { defaultBotConfig, normalizeBotConfig } from '../botConfig.js';
import { api, currentRoom, publishBinding, rooms, state } from '../runtime.js';

const stored = normalizeBotConfig(dbLoadBotConfig());
let botConfig = stored.ok ? stored.config : defaultBotConfig();
if (!stored.ok) dbSaveBotConfig(botConfig);

publishBinding('botConfig', () => botConfig, (value) => { botConfig = value; });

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

function schemeSnapshot(schemeId) {
  return {
    id: schemeId || 'default',
    config: JSON.parse(JSON.stringify(botConfig)),
  };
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
    const name = `机器人${seats.indexOf(seat) + 1}`;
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
      botScheme: schemeSnapshot(rule.schemeId),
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
  if (names.length) console.log(`[机器人] ${names.join('、')} 入座，方案 ${rule.schemeId}`);
  return names;
}

/* BEGIN API */
Object.assign(api, {
  isBot,
  matchBotSeatPlan: planForRoom,
  seatMatchBots,
  clearMatchBots,
});
/* END API */

export const wsHandlers = {};
export const httpClaims = [];
export function handleHttp() {
  return false;
}
