import fs from 'node:fs';
import path from 'node:path';
import { getReplayEnabled, setReplayEnabled } from '../db/index.js';
import { createReplaySession } from '../replaySession.js';
import { createShareStore, REPLAY_SHARE_MAX_BYTES } from '../replayShare.js';
import { api, readJsonBody, send, sendJson, state } from '../runtime.js';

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

function accountOf(token) {
  return typeof api.findAccount === 'function' ? api.findAccount(token) : null;
}

function stopTimer() {
  if (timer) clearInterval(timer);
  timer = null;
}

function sessionRecipientUids() {
  return session && typeof session.recipientUids === 'function' ? session.recipientUids() : [];
}

export const wsHandlers = {};
export const httpClaims = [
  { method: 'GET', pathname: '/api/replay/setting' },
  { method: 'POST', pathname: '/api/replay/setting' },
  { method: 'GET', pathname: '/api/replay/claim' },
  { method: 'POST', pathname: '/api/replay/share' },
  { method: 'GET', pathname: '/api/replay/shared' },
];

/* BEGIN API */
Object.assign(api, {
  replayEnabled(uid) {
    return getReplayEnabled(uid);
  },
  beginReplay(input) {
    stopTimer();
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
    stopTimer();
    if (!session) return;
    const file = session.finish();
    if (!file) return;
    for (const uid of sessionRecipientUids()) {
      const player = state.players.get(Number(uid));
      if (player && player.ws && player.ws.readyState === 1) {
        send(player.ws, { t: 'replay-ready', matchId: file.matchId });
      }
    }
  },
  dropReplay() {
    stopTimer();
    if (session) session.drop();
    session = null;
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
    const file = session && session.claim(acc.uid);
    if (!file || file.matchId !== matchId) {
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
