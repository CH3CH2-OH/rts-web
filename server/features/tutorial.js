import { api, currentRoom, send, sendJson, state } from '../runtime.js';
import { setTutorialDone } from '../db/index.js';
import { tutorialAdvance, tutorialMarchCap } from '../tutorialRules.js';

function tutorialRow(uid) {
  const room = currentRoom();
  if (!room || room.origin !== 'tutorial' || !room.tutorial) return null;
  if (Number(room.tutorial.uid) !== Number(uid)) return null;
  return { room, progress: room.tutorial };
}

function pushStep(row) {
  const player = state.players.get(Number(row.progress.uid));
  if (!player || !player.ws) return;
  send(player.ws, {
    t: 'tutorial-step',
    step: row.progress.step,
    cityA: row.progress.cityA,
    cityN: row.progress.cityN,
    botId: 'bot',
    botName: '教习',
  });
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
});

export const wsHandlers = {
  'tutorial-skip'(p, msg) {
    if (!msg || msg.confirm !== true) return;
    tutorialNote(p.uid, { kind: 'skip' });
  },
  'tutorial-ack'(p) {
    tutorialNote(p.uid, { kind: 'ack' });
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
