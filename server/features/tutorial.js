import { api, currentRoom, send, sendJson, state } from '../runtime.js';
import { setTutorialDone } from '../db/index.js';
import { tutorialAdvance, tutorialMarchCap } from '../tutorialRules.js';

function tutorialRow(uid) {
  const room = currentRoom();
  if (!room || room.origin !== 'tutorial' || !room.tutorial) return null;
  if (Number(room.tutorial.uid) !== Number(uid)) return null;
  return { room, progress: room.tutorial };
}

function tutorialStepFields(room) {
  const progress = room && room.tutorial ? room.tutorial : {};
  return {
    step: progress.step,
    cityA: progress.cityA,
    cityN: progress.cityN,
    cityHigh: progress.cityHigh || '',
    cityHighName: progress.cityHighName || '',
    botId: 'bot',
    botName: '教习',
  };
}

function pushStep(row) {
  const player = state.players.get(Number(row.progress.uid));
  if (!player || !player.ws) return;
  send(player.ws, { t: 'tutorial-step', ...tutorialStepFields(row.room) });
}

function tutorialCityByName(name) {
  const map = typeof api.roomMap === 'function' ? api.roomMap() : null;
  const cities = map && Array.isArray(map.cities) ? map.cities : [];
  const full = String(name || '');
  const bare = full.endsWith('城') ? full.slice(0, -1) : full;
  return cities.find((city) => city && (city.name === full || city.name === bare)) || null;
}

function armTutorialBot() {
  const room = currentRoom();
  if (!room || room.origin !== 'tutorial' || !room.tutorial) return;
  const progress = room.tutorial;
  const bot = state.players.get(Number(progress.botUid));
  const city = bot && typeof api.playerCity === 'function' ? api.playerCity(bot) : null;
  if (city && typeof api.cityStockOf === 'function' && typeof api.setCityTroops === 'function') {
    const stock = api.cityStockOf(city.id);
    stock.money = 99999;
    stock.food = 99999;
    api.setCityTroops(city.id, 20);
  }
  if (city && typeof api.seatTutorialOfficial === 'function') api.seatTutorialOfficial(progress.botUid, city.id);
  const beiping = tutorialCityByName('北平城');
  const juyong = tutorialCityByName('居庸城');
  progress.cityBeiping = beiping ? beiping.id : '';
  progress.cityHigh = juyong ? juyong.id : '';
  progress.cityHighName = juyong ? (juyong.name || '居庸城') : '';
  if (bot && beiping && typeof api.tutorialDispatchAttack === 'function') {
    api.tutorialDispatchAttack(bot, beiping.id, 20);
  }
  if (typeof api.broadcastResources === 'function') api.broadcastResources();
  if (typeof api.broadcastMarchState === 'function') api.broadcastMarchState();
  if (typeof api.broadcastNpcState === 'function') api.broadcastNpcState();
  console.log(`[教学] 教习初始 20 兵、钱粮 99999，出兵 ${beiping ? beiping.name : '未找到北平城'}，高级城 ${progress.cityHighName || '未找到居庸城'}`);
}

function tutorialOnCapture() {
  if (typeof api.tutorialTryConscript === 'function') api.tutorialTryConscript();
}

function tutorialBotMayOccupy(uid, cityId) {
  const room = currentRoom();
  const progress = room && room.tutorial;
  if (!progress || !cityId) return false;
  return Number(uid) === Number(progress.botUid) && cityId === progress.cityBeiping;
}

/** 征召已经出发，但先停在路上，等玩家自己的部队也朝这座城出发。 */
function tutorialHoldConscript(lordUid, cityId) {
  const row = tutorialRow(lordUid);
  if (!row || !cityId || cityId !== row.progress.cityHigh) return;
  const now = Date.now();
  for (const march of state.marches.values()) {
    if (!march || Number(march.uid) !== Number(row.progress.botUid)) continue;
    if (march.targetCityId !== cityId || march.status !== 'marching') continue;
    const duration = Math.max(1000, Number(march.travelMs) || (Number(march.arriveAt) - Number(march.startAt)) || 1000);
    march.tutorialWaitOwn = true;
    march.tutorialTravelMs = duration;
    march.startAt = now;
    march.arriveAt = now + 60 * 60 * 1000;
  }
}

function tutorialReleaseConscript() {
  const room = currentRoom();
  const progress = room && room.tutorial;
  if (!progress) return;
  const now = Date.now();
  let changed = false;
  for (const march of state.marches.values()) {
    if (!march || !march.tutorialWaitOwn) continue;
    const duration = Math.max(1000, Number(march.tutorialTravelMs) || 1000);
    march.tutorialWaitOwn = false;
    march.startAt = now;
    march.arriveAt = now + duration;
    changed = true;
  }
  if (changed && typeof api.broadcastMarchState === 'function') api.broadcastMarchState();
}

function marchAction(uid, action) {
  const act = { ...(action || {}) };
  if (act.kind !== 'march') return act;
  const counts = typeof api.troopCountsOfCity === 'function' ? (api.troopCountsOfCity(act.fromCityId) || {}) : {};
  const stock = Math.max(0, Math.floor(Number(counts[act.unitType]) || 0));
  const reserved = act.unitType === 'infantry' && typeof api.conscriptReservedTroops === 'function'
    ? Math.max(0, Math.floor(Number(api.conscriptReservedTroops(uid, act.fromCityId)) || 0))
    : 0;
  act.maxQty = tutorialMarchCap(stock, reserved, act.qty, act.departed === true);
  return act;
}

function tutorialGate(uid, action) {
  const row = tutorialRow(uid);
  if (!row) return '';
  const result = tutorialAdvance(row.progress, marchAction(uid, action));
  return result.ok ? '' : result.error;
}

function tutorialNote(uid, action) {
  const row = tutorialRow(uid);
  if (!row) return;
  const result = tutorialAdvance(row.progress, marchAction(uid, action));
  if (!result.ok) return;
  if (result.step === 'done') {
    markTutorialDone(uid);
    return;
  }
  row.progress.step = result.step;
  if (result.step === 'high') {
    if (typeof api.tutorialGrantSupply === 'function') api.tutorialGrantSupply();
    if (typeof api.tutorialTryConscript === 'function') api.tutorialTryConscript();
  }
  if (result.step === 'highOccupy') tutorialReleaseConscript();
  pushStep(row);
}

function markTutorialDone(uid) {
  const hit = typeof api.findUserByUid === 'function' ? api.findUserByUid(uid) : null;
  const user = hit && hit.user;
  if (user) user.tutorialDone = true;
  setTutorialDone(uid, true);
  if (typeof api.saveAccounts === 'function') api.saveAccounts();
  if (typeof api.dissolveTutorialFor === 'function') api.dissolveTutorialFor(uid);
  else if (typeof api.dissolveTutorialRoom === 'function') {
    const row = tutorialRow(uid);
    if (row) api.dissolveTutorialRoom(row.room);
  }
  console.log(`[教学] ${user ? user.name : uid} 跳过或完成新手引导，记为已完成`);
}

function tutorialTroop(uid, cityId, unitType, done) {
  tutorialNote(uid, { kind: 'troop', cityId, unitType, done });
}

/* BEGIN API */
Object.assign(api, {
  tutorialGate,
  tutorialNote,
  tutorialTroop,
  tutorialStepFields,
  armTutorialBot,
  tutorialOnCapture,
  tutorialBotMayOccupy,
  tutorialHoldConscript,
  markTutorialDone,
});

export const wsHandlers = {
  'tutorial-skip'(p, msg) {
    if (!msg || msg.confirm !== true) return;
    tutorialNote(p.uid, { kind: 'skip' });
  },
  'tutorial-ack'(p) {
    tutorialNote(p.uid, { kind: 'ack' });
  },
  'tutorial-saw'(p) {
    tutorialNote(p.uid, { kind: 'saw' });
  },
};

export const httpClaims = [
  { method: 'POST', pathname: '/api/tutorial/skip' },
  { method: 'POST', pathname: '/api/tutorial/start' },
];

function accountFrom(url) {
  const token = String(url.searchParams.get('token') || '');
  return typeof api.findAccount === 'function' ? api.findAccount(token) : null;
}

export function handleHttp(req, res, url) {
  if (req.method !== 'POST') return false;
  if (url.pathname === '/api/tutorial/skip') {
    const user = accountFrom(url);
    if (!user) {
      sendJson(res, 401, { ok: false, error: '账号无效或不存在' });
      return true;
    }
    markTutorialDone(user.uid);
    sendJson(res, 200, { ok: true, tutorialDone: true });
    return true;
  }
  if (url.pathname === '/api/tutorial/start') {
    const user = accountFrom(url);
    if (!user) {
      sendJson(res, 401, { ok: false, error: '账号无效或不存在' });
      return true;
    }
    if (user.tutorialDone === true) {
      sendJson(res, 200, { ok: true, tutorialRoom: null });
      return true;
    }
    const tutorialRoom = typeof api.openTutorialRoom === 'function' ? api.openTutorialRoom(user) : null;
    sendJson(res, 200, { ok: true, tutorialRoom });
    return true;
  }
  return false;
}
