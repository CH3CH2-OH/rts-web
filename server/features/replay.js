import fs from 'node:fs';
import path from 'node:path';
import { getReplayEnabled, setReplayEnabled } from '../db/index.js';
import { createReplaySession } from '../replaySession.js';
import { createShareStore, REPLAY_SHARE_MAX_BYTES } from '../replayShare.js';
import { findReplayMap } from '../replayMap.js';
import { api, readJsonBody, rooms, send, sendJson, sessions, state } from '../runtime.js';

const SHARE_DIR = path.resolve(process.cwd(), 'server', 'data', 'replays');
fs.mkdirSync(SHARE_DIR, { recursive: true });

const share = createShareStore({
  dir: SHARE_DIR,
  writeFile: (name, body) => fs.writeFileSync(name, body),
  readFile: (name) => (fs.existsSync(name) ? fs.readFileSync(name) : null),
  unlink: (name) => { if (fs.existsSync(name)) fs.unlinkSync(name); },
  readdir: () => fs.readdirSync(SHARE_DIR),
});

let session = null;
let timer = null;
let replayReleased = false;
const heldReplays = new Map();
const HELD_REPLAY_MS = 10 * 60 * 1000;

function accountOf(token) {
  return typeof api.findAccount === 'function' ? api.findAccount(token) : null;
}

function mapCandidates() {
  const list = [];
  for (const room of rooms.values()) {
    if (room && room.fixedMap) list.push(room.fixedMap);
  }
  if (Array.isArray(api.maps)) list.push(...api.maps);
  return list;
}

function stopTimer() {
  if (timer) clearInterval(timer);
  timer = null;
}

function sessionRecipientUids() {
  return session && typeof session.recipientUids === 'function' ? session.recipientUids() : [];
}

function holdReplay(uid, file, ws) {
  const id = Number(uid);
  const prev = heldReplays.get(id);
  const sameMatch = !!(prev && prev.file && prev.file.matchId === file.matchId);
  if (sameMatch && prev.file !== file) {
    if (ws && !prev.ws) prev.ws = ws;
    return;
  }
  heldReplays.set(id, {
    file,
    ws: (sameMatch && prev.ws) || ws || null,
    until: (sameMatch && prev.until) || 0,
  });
}

function heldReplay(uid, matchId) {
  const row = heldReplays.get(Number(uid));
  if (!row) return null;
  if (row.until && row.until <= Date.now()) {
    heldReplays.delete(Number(uid));
    return null;
  }
  if (matchId && row.file.matchId !== matchId) return null;
  return row.file;
}

function claimableReplay(uid, matchId) {
  if (!replayReleased) return null;
  const held = heldReplay(uid, matchId);
  if (held) return held;
  const file = session && session.claim(uid);
  if (!file || (matchId && file.matchId !== matchId)) return null;
  return file;
}

function notifyReplay(uid, matchId) {
  const id = Number(uid);
  const row = heldReplays.get(id);
  const candidates = [state.players && state.players.get(id), sessions.get(id), sessions.get(String(id))];
  const seen = new Set();
  for (const player of candidates) {
    const ws = player && player.ws;
    if (!ws || seen.has(ws) || ws.readyState !== 1) continue;
    seen.add(ws);
    send(ws, { t: 'replay-ready', matchId });
  }
  const saved = row && row.ws;
  if (saved && saved.readyState === 1 && !seen.has(saved)) {
    send(saved, { t: 'replay-ready', matchId });
  }
}

export const wsHandlers = {};
export const httpClaims = [
  { method: 'GET', pathname: '/api/replay/setting' },
  { method: 'POST', pathname: '/api/replay/setting' },
  { method: 'GET', pathname: '/api/replay/claim' },
  { method: 'POST', pathname: '/api/replay/share' },
  { method: 'GET', pathname: '/api/replay/shared' },
  { method: 'POST', pathname: '/api/replay/map' },
];

/* BEGIN API */
Object.assign(api, {
  replayEnabled(uid) {
    return getReplayEnabled(uid);
  },
  beginReplay(input) {
    stopTimer();
    replayReleased = false;
    for (const [uid, row] of heldReplays) {
      if (!row.until) heldReplays.delete(uid);
    }
    session = createReplaySession(input);
    if (!session.recording) return;
    timer = setInterval(() => {
      if (typeof api.captureReplayWorld === 'function') {
        api.sampleReplay(api.captureReplayWorld(), Date.now());
      }
    }, 1000);
  },
  sampleReplay(world, at) {
    if (session) session.sample(world, at);
  },
  recordReplayAction(entry) {
    if (session) session.action({ ...entry, at: Date.now() });
  },
  finishReplay() {
    if (replayReleased) return;
    stopTimer();
    const file = session && session.finish();
    if (file) {
      for (const uid of sessionRecipientUids()) holdReplay(uid, file, null);
    }
    replayReleased = true;
    const until = Date.now() + HELD_REPLAY_MS;
    for (const [uid, row] of heldReplays) {
      if (row.until) continue;
      row.until = until;
      notifyReplay(uid, row.file.matchId);
    }
  },
  dropReplay() {
    stopTimer();
    if (session) session.drop();
    session = null;
  },
  cutReplay(uid) {
    if (!session || typeof session.cut !== 'function') return null;
    const removed = session.cut(uid);
    if (!removed) return null;
    if (!session.recording) stopTimer();
    return null;
  },
  replayRecipients() {
    return sessionRecipientUids();
  },
  captureReplayWorld() {
    const cities = [];
    for (const [cityId, ownerUid] of state.cityOwners || []) {
      cities.push({
        id: cityId,
        ownerUid: Number(ownerUid) || 0,
        level: Number(state.runtimeCityLevels && state.runtimeCityLevels.get(cityId)) || 1,
      });
    }
    const marches = [];
    for (const march of state.marches.values()) {
      const cell = march.target || march.from || {};
      marches.push({
        id: march.id,
        uid: Number(march.uid) || 0,
        playerName: march.playerName || '',
        status: march.status || '',
        troops: Math.max(0, Math.round(Number(march.troops) || 0)),
        x: Number(cell.x) || 0,
        y: Number(cell.y) || 0,
        path: Array.isArray(march.path) ? march.path : [],
        startAt: Number(march.startAt) || 0,
        arriveAt: Number(march.arriveAt) || 0,
        from: march.from || null,
        target: march.target || null,
      });
    }
    const battles = [...state.battles.values()].map((battle) => ({
      id: battle.id,
      cityId: battle.cityId || '',
      x: Number(battle.target && battle.target.x) || 0,
      y: Number(battle.target && battle.target.y) || 0,
    }));
    const resources = [];
    for (const [uid, row] of state.roundResources || []) {
      resources.push({
        uid: Number(uid),
        money: Math.round(Number(row.money) || 0),
        food: Math.round(Number(row.food) || 0),
        troops: Math.round(Number(row.troops) || 0),
        honor: Math.round(Number(state.roundHonor && state.roundHonor.get(uid)) || 0),
      });
    }
    return { day: state.day || 1, cities, marches, battles, resources };
  },
});
/* END API */

const LOGIN_ERROR = '账号无效或不存在，请重新登录';

export function handleHttp(req, res, url) {
  if (url.pathname === '/api/replay/setting' && req.method === 'GET') {
    const acc = accountOf(url.searchParams.get('token') || '');
    if (!acc) sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
    else sendJson(res, 200, { ok: true, enabled: getReplayEnabled(acc.uid) });
    return true;
  }
  if (url.pathname === '/api/replay/setting' && req.method === 'POST') {
    readJsonBody(req, 16 * 1024).then((body) => {
      const acc = accountOf(body && body.token);
      if (!acc) {
        sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
        return;
      }
      const enabled = !!(body && body.enabled);
      setReplayEnabled(acc.uid, enabled);
      sendJson(res, 200, { ok: true, enabled });
    }).catch(() => {
      sendJson(res, 400, { ok: false, error: '没保存成功' });
    });
    return true;
  }
  if (req.method === 'GET' && url.pathname.startsWith('/api/replay/claim/')) {
    const matchId = decodeURIComponent(url.pathname.slice('/api/replay/claim/'.length));
    const acc = accountOf(url.searchParams.get('token') || '');
    if (!acc) {
      sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
      return true;
    }
    const file = claimableReplay(acc.uid, matchId);
    if (!file) {
      sendJson(res, 404, { ok: false, error: '这场回放已经不能领取' });
      return true;
    }
    sendJson(res, 200, file);
    return true;
  }
  if (url.pathname === '/api/replay/share' && req.method === 'POST') {
    readJsonBody(req, REPLAY_SHARE_MAX_BYTES + 1024).then((body) => {
      const acc = accountOf(body && body.token);
      if (!acc) {
        sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
        return;
      }
      const file = body && body.file;
      if (!file) {
        sendJson(res, 400, { ok: false, error: '文件太大，分享失败' });
        return;
      }
      const saved = share.save(Buffer.from(JSON.stringify(file)));
      if (!saved.ok) {
        sendJson(res, 400, { ok: false, error: saved.error });
        return;
      }
      sendJson(res, 200, { ok: true, code: saved.code, expiresAt: saved.expiresAt });
    }).catch(() => {
      sendJson(res, 400, { ok: false, error: '文件太大，分享失败' });
    });
    return true;
  }
  if (url.pathname === '/api/replay/map' && req.method === 'POST') {
    readJsonBody(req, 256 * 1024).then((body) => {
      const acc = accountOf(body && body.token);
      if (!acc) {
        sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
        return;
      }
      const map = findReplayMap(mapCandidates(), body && body.cities);
      if (!map || !Array.isArray(map.grid)) {
        sendJson(res, 404, { ok: false, error: '没有找到这张地图' });
        return;
      }
      sendJson(res, 200, { ok: true, map });
    }).catch(() => {
      sendJson(res, 400, { ok: false, error: '没有找到这张地图' });
    });
    return true;
  }
  if (req.method === 'GET' && url.pathname.startsWith('/api/replay/shared/')) {
    const code = decodeURIComponent(url.pathname.slice('/api/replay/shared/'.length));
    const acc = accountOf(url.searchParams.get('token') || '');
    if (!acc) {
      sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
      return true;
    }
    const found = share.read(code);
    if (!found.ok) {
      sendJson(res, 404, { ok: false, error: '回放不存在或已超过 1 天' });
      return true;
    }
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(found.body);
    return true;
  }
  return false;
}
