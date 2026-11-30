/**
 * 局内目标。条件、名称和荣誉奖励由管理后台配置。
 * 只在对局中结算。每个目标在每次对局里只能完成一次，完成后把奖励发给这名玩家。
 */

import { loadAchievements, saveAchievements } from '../db/index.js';
import { api, broadcast, inRoom, rooms, send, sendJson, state } from '../runtime.js';

const CONDITIONS = {
  troops: '拥有兵',
  capture: '攻下城市',
  cities: '拥有城市',
  vassals: '附庸势力',
};

const REWARDS = {
  honor: '荣誉点',
};

const DEFAULTS = [
  { id: 'troops-10', name: '小试锋芒', condition: 'troops', count: 10, rewardType: 'honor', rewardAmount: 2 },
  { id: 'capture-1', name: '攻城略地', condition: 'capture', count: 1, rewardType: 'honor', rewardAmount: 3 },
  { id: 'cities-3', name: '三城之主', condition: 'cities', count: 3, rewardType: 'honor', rewardAmount: 5 },
  { id: 'vassals-1', name: '收服一方', condition: 'vassals', count: 1, rewardType: 'honor', rewardAmount: 3 },
];

let catalog = null;
const evaluating = new Set();

function ensureLoaded() {
  if (!catalog) {
    const stored = loadAchievements();
    catalog = stored ? stored.map(normalizeAchievement).filter(Boolean) : DEFAULTS.map((row) => ({ ...row }));
    if (!stored) saveAchievements(catalog);
  }
}

function goalBoard() {
  if (!state.goalProgress) state.goalProgress = new Map();
  return state.goalProgress;
}

function progressOf(uid) {
  const board = goalBoard();
  const key = Number(uid);
  let row = board.get(key);
  if (!row) {
    row = { capture: 0, done: [] };
    board.set(key, row);
  }
  if (!Array.isArray(row.done)) row.done = [];
  row.capture = Math.max(0, Math.round(Number(row.capture) || 0));
  return row;
}

function playingRoomOf(uid) {
  const id = Number(uid);
  for (const room of rooms.values()) {
    const roomState = room && room.state;
    if (!roomState || (roomState.phase !== 'playing' && roomState.phase !== 'result') || roomState.achievementChecks === false) continue;
    if (roomState.roundPlayers && roomState.roundPlayers.has(id)) return room;
  }
  return null;
}

function normalizeAchievement(raw, index) {
  const condition = String(raw && raw.condition || '');
  const rewardType = String(raw && raw.rewardType || '');
  if (!CONDITIONS[condition] || !REWARDS[rewardType]) return null;
  const name = String(raw && raw.name || '').trim().slice(0, 16);
  if (!name) return null;
  const count = Math.max(1, Math.min(9999, Math.round(Number(raw && raw.count) || 0)));
  const rewardAmount = Math.max(1, Math.min(9999, Math.round(Number(raw && raw.rewardAmount) || 0)));
  const id = String(raw && raw.id || '').trim().slice(0, 40) || `a-${Date.now().toString(36)}-${index}`;
  return { id, name, condition, count, rewardType, rewardAmount };
}

function conditionText(row) {
  if (row.condition === 'troops') return `拥有 ${row.count} 个兵`;
  if (row.condition === 'capture') return `攻下 ${row.count} 座城市`;
  if (row.condition === 'cities') return `拥有 ${row.count} 个城市`;
  return `附庸 ${row.count} 个势力`;
}

function currentOf(row, progress, live) {
  if (row.condition === 'capture') return Math.max(0, Math.round(Number(progress && progress.capture) || 0));
  return Math.max(0, Math.round(Number(live && live[row.condition]) || 0));
}

function publicRow(row, progress, live) {
  const done = !!(progress && progress.done.includes(row.id));
  const current = currentOf(row, progress, live);
  return {
    id: row.id,
    name: row.name,
    condition: row.condition,
    conditionText: conditionText(row),
    count: row.count,
    current,
    rewardType: row.rewardType,
    rewardText: REWARDS[row.rewardType] || row.rewardType,
    rewardAmount: row.rewardAmount,
    done,
  };
}

function liveStats(uid) {
  const player = state.players.get(uid) || (typeof api.roundProfileOf === 'function' ? api.roundProfileOf(uid) : null);
  const troops = player && typeof api.resourcesOf === 'function'
    ? Math.max(0, Math.floor(Number(api.resourcesOf(player).troops) || 0))
    : 0;
  const cities = typeof api.ownedCityIdsOf === 'function' ? api.ownedCityIdsOf(uid).length : 0;
  const vassals = state.vassals && typeof state.vassals.get === 'function' && state.vassals.get(uid)
    ? state.vassals.get(uid).size
    : 0;
  return { troops, cities, vassals };
}

function achievementList() {
  ensureLoaded();
  return catalog.map((row) => ({ ...row }));
}

function replaceAchievements(list) {
  const next = [];
  const seen = new Set();
  for (let i = 0; i < (Array.isArray(list) ? list : []).length && next.length < 40; i += 1) {
    const row = normalizeAchievement(list[i], i);
    if (!row || seen.has(row.id)) continue;
    seen.add(row.id);
    next.push(row);
  }
  if (!next.length) return { error: '至少留一条目标' };
  catalog = next;
  saveAchievements(catalog);
  return { achievements: achievementList() };
}

function playerView(uid) {
  ensureLoaded();
  const room = playingRoomOf(uid);
  if (!room) {
    return catalog.map((row) => publicRow(row, { capture: 0, done: [] }, { troops: 0, cities: 0, vassals: 0 }));
  }
  return inRoom(room, () => {
    const progress = progressOf(uid);
    const live = liveStats(uid);
    return catalog.map((row) => publicRow(row, progress, live));
  });
}

function noteCityCaptured(uid) {
  if (uid === undefined || uid === null || uid === '') return;
  if (state.phase !== 'playing') return;
  const row = progressOf(uid);
  row.capture += 1;
  evaluateAchievements(uid);
}

function evaluateAchievements(uid) {
  if (uid === undefined || uid === null || uid === '') return;
  if (state.phase !== 'playing' || state.achievementChecks === false) return;
  if (evaluating.has(uid)) return;
  evaluating.add(uid);
  let pushed = false;
  try {
    ensureLoaded();
    const row = progressOf(uid);
    const live = liveStats(uid);
    const player = state.players.get(uid) || (typeof api.roundProfileOf === 'function' ? api.roundProfileOf(uid) : null);
    const fresh = [];
    for (const item of catalog) {
      if (row.done.includes(item.id)) continue;
      if (currentOf(item, row, live) < item.count) continue;
      if (item.rewardType === 'honor' && player && typeof api.resourcesOf === 'function') {
        const resources = api.resourcesOf(player);
        resources.honor = (Number(resources.honor) || 0) + item.rewardAmount;
      }
      row.done.push(item.id);
      fresh.push(item);
    }
    for (const item of fresh) {
      const text = `目标「${item.name}」达成，获得${REWARDS[item.rewardType] || '奖励'} ${item.rewardAmount}`;
      const online = state.players.get(uid);
      if (online && online.ws) send(online.ws, { t: 'toast', text });
      broadcast({ t: 'sys', text: `${(player && player.name) || '玩家'} ${text}` });
    }
    pushPlayerGoals(uid);
    pushed = true;
    if (fresh.length && typeof api.broadcastResources === 'function') api.broadcastResources();
    if (fresh.length && typeof api.saveRoundSnapshotNow === 'function') api.saveRoundSnapshotNow();
  } finally {
    evaluating.delete(uid);
    if (!pushed) pushPlayerGoals(uid);
  }
}

function pushPlayerGoals(uid) {
  const id = Number(uid);
  const online = state.players.get(id);
  if (!online || !online.ws) return;
  send(online.ws, { t: 'goals', goals: playerView(id) });
}

/* BEGIN API */
Object.assign(api, {
  achievementCatalog: achievementList,
  replaceAchievements,
  playerAchievements: playerView,
  noteCityCaptured,
  evaluateAchievements,
  pushPlayerGoals,
});
/* END API */

export const wsHandlers = {};
export const httpClaims = [
  { method: 'GET', pathname: '/api/achievements' },
];

export function handleHttp(req, res, url) {
  if (url.pathname !== '/api/achievements' || req.method !== 'GET') return false;
  const acc = api.findAccount(String(url.searchParams.get('token') || ''));
  if (!acc || !acc.uid) {
    sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
    return true;
  }
  sendJson(res, 200, { ok: true, achievements: playerView(acc.uid) });
  return true;
}
