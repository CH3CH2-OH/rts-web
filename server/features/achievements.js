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
  recruitNpc: '招募一个NPC',
  appointOfficial: '在城池任命一个官员',
  lordSkill: '使用一次主公技能',
  transport: '完成一次物资运输',
  buildWall: '修建城墙',
  scheme: '使用一次计谋',
};

const REWARDS = {
  honor: '荣誉点',
};

const COUNT_KEYS = ['recruitNpc', 'appointOfficial', 'lordSkill', 'transport', 'buildWall', 'scheme'];

const VICTORY_GOAL = {
  id: 'victory',
  name: '取得胜利',
  condition: 'victory',
  count: 1,
  rewardType: 'honor',
  rewardAmount: 1,
  showCollapsed: false,
};

const DEFAULTS = [
  { id: 'troops-10', name: '小试锋芒', condition: 'troops', count: 10, rewardType: 'honor', rewardAmount: 2 },
  { id: 'capture-1', name: '攻城略地', condition: 'capture', count: 1, rewardType: 'honor', rewardAmount: 3 },
  { id: 'cities-3', name: '三城之主', condition: 'cities', count: 3, rewardType: 'honor', rewardAmount: 5 },
  { id: 'vassals-1', name: '收服一方', condition: 'vassals', count: 1, rewardType: 'honor', rewardAmount: 3 },
];

const ACTION_GOALS = [
  { id: 'recruit-npc-1', name: '招募一个NPC', condition: 'recruitNpc', count: 1, rewardType: 'honor', rewardAmount: 5 },
  { id: 'appoint-official-1', name: '在城池任命一个官员', condition: 'appointOfficial', count: 1, rewardType: 'honor', rewardAmount: 5 },
  { id: 'lord-skill-1', name: '使用一次主公技能', condition: 'lordSkill', count: 1, rewardType: 'honor', rewardAmount: 5 },
  { id: 'transport-1', name: '完成一次物资运输', condition: 'transport', count: 1, rewardType: 'honor', rewardAmount: 5 },
  { id: 'build-wall-1', name: '修建城墙', condition: 'buildWall', count: 1, rewardType: 'honor', rewardAmount: 5 },
  { id: 'scheme-1', name: '使用一次计谋', condition: 'scheme', count: 1, rewardType: 'honor', rewardAmount: 5 },
];

let catalog = null;
const evaluating = new Set();

function emptyCounts() {
  const counts = {};
  for (const key of COUNT_KEYS) counts[key] = 0;
  return counts;
}

function normalizeCounts(raw) {
  const counts = emptyCounts();
  const src = raw && typeof raw === 'object' ? raw : {};
  for (const key of COUNT_KEYS) counts[key] = Math.max(0, Math.round(Number(src[key]) || 0));
  return counts;
}

function seedActionGoals(rows) {
  if (rows.some((row) => COUNT_KEYS.includes(row.condition))) return rows;
  const next = rows.slice();
  for (const row of ACTION_GOALS) {
    if (next.length >= 40) break;
    if (next.some((item) => item.id === row.id)) continue;
    next.push({ ...row });
  }
  return next;
}

function showCollapsedOf(raw) {
  return !!(raw && (raw.showCollapsed === true || raw.showCollapsed === 1 || raw.showCollapsed === '1' || raw.showCollapsed === 'true'));
}

/** 取得胜利由对局最高级城池决定，目录里只保留名称和折叠显示。 */
function withVictory(rows) {
  const found = rows.find((row) => row && (row.condition === 'victory' || row.id === 'victory'));
  const rest = rows.filter((row) => row && row !== found && row.condition !== 'victory' && row.id !== 'victory');
  const name = String(found && found.name || VICTORY_GOAL.name).trim().slice(0, 16) || VICTORY_GOAL.name;
  return [{
    ...VICTORY_GOAL,
    name,
    showCollapsed: showCollapsedOf(found),
  }, ...rest];
}

function ensureLoaded() {
  if (catalog) return;
  const stored = loadAchievements();
  const base = stored ? stored.map(normalizeAchievement).filter(Boolean) : DEFAULTS.map((row) => ({ ...row }));
  const next = withVictory(seedActionGoals(base));
  catalog = next;
  const changed = !stored
    || next.length !== base.length
    || next.some((row, index) => !base[index] || base[index].id !== row.id || !!base[index].showCollapsed !== !!row.showCollapsed);
  if (changed) saveAchievements(catalog);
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
    row = { capture: 0, done: [], counts: emptyCounts() };
    board.set(key, row);
  }
  if (!Array.isArray(row.done)) row.done = [];
  row.capture = Math.max(0, Math.round(Number(row.capture) || 0));
  row.counts = normalizeCounts(row.counts);
  return row;
}

function normalizeGoalRow(raw) {
  const row = raw && typeof raw === 'object' ? raw : {};
  return {
    capture: Math.max(0, Math.round(Number(row.capture) || 0)),
    done: Array.isArray(row.done) ? row.done.map((id) => String(id)) : [],
    counts: normalizeCounts(row.counts),
  };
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
  const showCollapsed = showCollapsedOf(raw);
  if (condition === 'victory' || String(raw && raw.id || '') === 'victory') {
    const name = String(raw && raw.name || VICTORY_GOAL.name).trim().slice(0, 16) || VICTORY_GOAL.name;
    return { ...VICTORY_GOAL, name, showCollapsed };
  }
  if (!CONDITIONS[condition] || !REWARDS[rewardType]) return null;
  const name = String(raw && raw.name || '').trim().slice(0, 16);
  if (!name) return null;
  const count = Math.max(1, Math.min(9999, Math.round(Number(raw && raw.count) || 0)));
  const rewardAmount = Math.max(1, Math.min(9999, Math.round(Number(raw && raw.rewardAmount) || 0)));
  const id = String(raw && raw.id || '').trim().slice(0, 40) || `a-${Date.now().toString(36)}-${index}`;
  return { id, name, condition, count, rewardType, rewardAmount, showCollapsed };
}

function conditionText(row) {
  const n = row.count;
  if (row.condition === 'victory') return '占领本图全部最高级城池';
  if (row.condition === 'troops') return `拥有 ${n} 个兵`;
  if (row.condition === 'capture') return `攻下 ${n} 座城市`;
  if (row.condition === 'cities') return `拥有 ${n} 个城市`;
  if (row.condition === 'vassals') return `附庸 ${n} 个势力`;
  if (row.condition === 'recruitNpc') return `招募 ${n} 个 NPC`;
  if (row.condition === 'appointOfficial') return `在城池任命 ${n} 个官员`;
  if (row.condition === 'lordSkill') return `使用 ${n} 次主公技能`;
  if (row.condition === 'transport') return `完成 ${n} 次物资运输`;
  if (row.condition === 'buildWall') return `修建 ${n} 次城墙`;
  return `使用 ${n} 次计谋`;
}

function currentOf(row, progress, live) {
  if (row.condition === 'capture') return Math.max(0, Math.round(Number(progress && progress.capture) || 0));
  if (COUNT_KEYS.includes(row.condition)) {
    return Math.max(0, Math.round(Number(progress && progress.counts && progress.counts[row.condition]) || 0));
  }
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
    showCollapsed: !!row.showCollapsed,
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
  const incoming = Array.isArray(list) ? list : [];
  for (let i = 0; i < incoming.length; i += 1) {
    const row = normalizeAchievement(incoming[i], i);
    if (!row || seen.has(row.id)) continue;
    if (row.condition !== 'victory' && next.filter((item) => item.condition !== 'victory').length >= 40) continue;
    seen.add(row.id);
    next.push(row);
  }
  const playable = next.filter((row) => row.condition !== 'victory');
  if (!playable.length) return { error: '至少留一条目标' };
  catalog = withVictory(next);
  saveAchievements(catalog);
  return { achievements: achievementList() };
}

function playerView(uid) {
  ensureLoaded();
  const room = playingRoomOf(uid);
  if (!room) {
    return catalog.map((row) => publicRow(row, { capture: 0, done: [], counts: emptyCounts() }, { troops: 0, cities: 0, vassals: 0 }));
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

function noteGoalEvent(uid, key) {
  if (!COUNT_KEYS.includes(key)) return;
  if (uid === undefined || uid === null || uid === '') return;
  if (state.phase !== 'playing' || state.achievementChecks === false) return;
  const row = progressOf(uid);
  row.counts[key] += 1;
  evaluateAchievements(uid);
}

function achievementFormMeta() {
  return {
    conditions: Object.entries(CONDITIONS).map(([id, label]) => ({ id, label })),
    rewards: Object.entries(REWARDS).map(([id, label]) => ({ id, label })),
  };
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
      if (item.condition === 'victory') continue;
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
  noteGoalEvent,
  normalizeGoalRow,
  achievementFormMeta,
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
