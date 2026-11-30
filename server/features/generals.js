/**
 * 主公和观星。卡池在 generalsTable.js，账号上的拥有、信物和保底记在 db。
 * 上阵只是账号选择，不改变本局战斗。
 */

import { DRAW_COST, generalById, GENERALS, PITY_MAX, publicGeneral, rollDraws } from '../generalsTable.js';
import { defaultDrawRates } from '../drawRates.js';
import {
  grantGeneralIfEmpty,
  loadGeneralRecord,
  loadStarterGeneralId,
  resetOwnedGeneralsToStarter,
  saveGeneralDraw,
  saveStarterGeneralId,
  setActiveGeneral,
} from '../db/index.js';
import { api, publishBinding, readJsonBody, send, sendJson, sessions } from '../runtime.js';

function resolveStarterId(raw) {
  const id = String(raw || '');
  if (generalById(id)) return id;
  return GENERALS[0] ? GENERALS[0].id : '';
}

let starterGeneralId = resolveStarterId(loadStarterGeneralId());
if (loadStarterGeneralId() !== starterGeneralId) saveStarterGeneralId(starterGeneralId);

publishBinding('starterGeneralId', () => starterGeneralId, (value) => {
  starterGeneralId = resolveStarterId(value);
});

function ensureStarterGeneral(uid) {
  if (!starterGeneralId) return false;
  return grantGeneralIfEmpty(uid, starterGeneralId);
}

function applyOwnedGeneralReset() {
  if (!starterGeneralId) return { applied: false, accounts: 0 };
  const result = resetOwnedGeneralsToStarter(starterGeneralId);
  if (result.applied) {
    const general = generalById(starterGeneralId);
    console.log(`[主公] 已把 ${result.accounts} 个账号的已拥有主公清成只保留${general ? general.name : starterGeneralId}`);
  }
  return result;
}

function accountOf(token) {
  const acc = api.findAccount(String(token || ''));
  return acc && acc.uid ? acc : null;
}

function viewOf(uid) {
  const rates = api.drawRates || defaultDrawRates();
  ensureStarterGeneral(uid);
  const record = loadGeneralRecord(uid);
  const ownedIds = new Set(record.owned.map((row) => row.id));
  const active = record.owned.find((row) => row.active);
  return {
    pity: record.pity,
    pityMax: rates.pityMax || PITY_MAX,
    premium: api.premiumOfUid(uid),
    activeId: active ? active.id : '',
    generals: record.owned.map((row) => {
      const general = generalById(row.id);
      return general ? publicGeneral(general, { active: row.active }) : null;
    }).filter(Boolean),
    tokens: record.tokens.map((row) => {
      const general = generalById(row.id);
      if (!general) return null;
      return publicGeneral(general, { count: row.count, tokenName: `${general.name}信物` });
    }).filter(Boolean),
    catalogSize: GENERALS.length,
    rates: { ...rates.generals },
    pool: GENERALS.map((general) => publicGeneral(general)),
    ownedIds,
    record,
  };
}

function publicState(uid) {
  const view = viewOf(uid);
  return {
    ok: true,
    pity: view.pity,
    pityMax: view.pityMax,
    premium: view.premium,
    activeId: view.activeId,
    costs: { single: DRAW_COST[1], five: DRAW_COST[5] },
    rates: view.rates,
    pool: view.pool,
    generals: view.generals,
    tokens: view.tokens,
  };
}

function pushPremium(uid, premium) {
  const online = sessions.get(Number(uid));
  if (online && online.ws) send(online.ws, { t: 'premium', premium });
}

function drawFor(acc, count) {
  const cost = DRAW_COST[count];
  if (!cost) return { ok: false, status: 400, error: '只能单抽或五连' };
  const hit = api.findUserByUid(acc.uid);
  if (!hit || !hit.user) return { ok: false, status: 401, error: '账号无效或不存在，请重新登录' };
  const balance = api.premiumOfUser(hit.user);
  if (balance < cost) return { ok: false, status: 400, error: `氪金不足：需要 ${cost}，当前 ${balance}` };

  const before = viewOf(acc.uid);
  const rates = api.drawRates || defaultDrawRates();
  const rolled = rollDraws(count, before.record.pity, Math.random, rates.generals, rates.pityMax);
  const owned = new Set(before.ownedIds);
  const newIds = [];
  const tokenCount = new Map();
  const results = [];
  for (const general of rolled.results) {
    const duplicate = owned.has(general.id);
    if (duplicate) tokenCount.set(general.id, (tokenCount.get(general.id) || 0) + 1);
    else {
      owned.add(general.id);
      newIds.push(general.id);
    }
    results.push(publicGeneral(general, {
      duplicate,
      text: duplicate ? `${general.name}转化为${general.name}信物` : `获得${general.name}`,
    }));
  }
  const activeId = before.activeId || newIds[0] || '';
  hit.user.premium = balance - cost;
  api.saveAccounts();
  saveGeneralDraw(acc.uid, {
    pity: rolled.pity,
    newIds,
    tokenAdds: [...tokenCount.entries()].map(([id, qty]) => ({ id, count: qty })),
    activeId: before.activeId ? '' : activeId,
  });
  pushPremium(acc.uid, hit.user.premium);
  return { ok: true, status: 200, body: { ...publicState(acc.uid), cost, results } };
}

/* BEGIN API */
Object.assign(api, {
  ensureStarterGeneral,
  resetOwnedGeneralsToStarter: applyOwnedGeneralReset,
});
/* END API */

export const wsHandlers = {};

export const httpClaims = [
  { method: 'GET', pathname: '/api/generals' },
  { method: 'POST', pathname: '/api/generals/draw' },
  { method: 'POST', pathname: '/api/generals/active' },
];

export function handleHttp(req, res, url) {
  if (url.pathname === '/api/generals' && req.method === 'GET') {
    const acc = accountOf(url.searchParams.get('token'));
    if (!acc) {
      sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
      return true;
    }
    sendJson(res, 200, publicState(acc.uid));
    return true;
  }

  if (url.pathname === '/api/generals/draw' && req.method === 'POST') {
    readJsonBody(req, 64 * 1024)
      .then((body) => {
        const acc = accountOf(body && body.token);
        if (!acc) {
          sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
          return;
        }
        const count = Number(body && body.count) === 5 ? 5 : Number(body && body.count) === 1 ? 1 : 0;
        const drawn = drawFor(acc, count);
        if (!drawn.ok) {
          sendJson(res, drawn.status, { ok: false, error: drawn.error });
          return;
        }
        sendJson(res, 200, drawn.body);
      })
      .catch(() => sendJson(res, 400, { ok: false, error: '抽卡参数错误' }));
    return true;
  }

  if (url.pathname === '/api/generals/active' && req.method === 'POST') {
    readJsonBody(req, 64 * 1024)
      .then((body) => {
        const acc = accountOf(body && body.token);
        if (!acc) {
          sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
          return;
        }
        if (typeof api.lordChangeBlocked === 'function' && api.lordChangeBlocked(acc.uid)) {
          sendJson(res, 400, { ok: false, error: '准备后不能更换主公' });
          return;
        }
        const general = generalById(String((body && body.generalId) || ''));
        if (!general || !setActiveGeneral(acc.uid, general.id)) {
          sendJson(res, 400, { ok: false, error: '还没有这个主公' });
          return;
        }
        sendJson(res, 200, publicState(acc.uid));
      })
      .catch(() => sendJson(res, 400, { ok: false, error: '上阵参数错误' }));
    return true;
  }

  return false;
}
