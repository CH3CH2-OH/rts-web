/**
 * 主公和观星。卡池在 generalsTable.js，账号上的拥有、信物和保底记在 db。
 * 上阵只是账号选择，不改变本局战斗。
 */

import { generalById, GENERALS, PITY_MAX, publicGeneral, rollDraws } from '../generalsTable.js';
import { defaultDrawRates } from '../drawRates.js';
import {
  grantCosmetic,
  grantGeneralIfEmpty,
  grantGeneralTokens,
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

function catalogGeneral(id) {
  const general = generalById(id);
  if (!general) return null;
  const list = api.lordCatalog;
  if (!Array.isArray(list)) return general;
  const lord = list.find((row) => row && row.portrait === general.id && row.name);
  return lord ? { ...general, name: lord.name } : general;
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
    pityStar4: record.pityStar4 || 0,
    pityStar4Max: rates.pityStar4 || 5,
    rateNote: rates.rateNote || defaultDrawRates().rateNote,
    premium: api.premiumOfUid(uid),
    starDisks: typeof api.starDisksOfUid === 'function' ? api.starDisksOfUid(uid) : 0,
    activeId: active ? active.id : '',
    generals: record.owned.map((row) => {
      const general = catalogGeneral(row.id);
      return general ? publicGeneral(general, { active: row.active }) : null;
    }).filter(Boolean),
    tokens: record.tokens.map((row) => {
      const general = catalogGeneral(row.id);
      if (!general) return null;
      return publicGeneral(general, { count: row.count, tokenName: `${general.name}信物` });
    }).filter(Boolean),
    catalogSize: GENERALS.length,
    rates: { ...rates.generals },
    pool: previewPool(rates),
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
    rateNote: view.rateNote,
    premium: view.premium,
    starDisks: view.starDisks,
    activeId: view.activeId,
    costs: configuredDrawCosts(),
    rates: view.rates,
    starRates: (api.drawRates && api.drawRates.starRates) || defaultDrawRates().starRates,
    pool: view.pool,
    generals: view.generals,
    tokens: view.tokens,
  };
}

function pushPremium(uid, premium) {
  const online = sessions.get(Number(uid));
  if (online && online.ws) send(online.ws, { t: 'premium', premium });
}

function configuredStarPools(rates) {
  const raw = (rates && rates.starPools) || defaultDrawRates().starPools;
  return {
    star5: Array.isArray(raw.star5) ? raw.star5 : [],
    star4: Array.isArray(raw.star4) ? raw.star4 : [],
    star3: Array.isArray(raw.star3) ? raw.star3 : [],
  };
}

const PRIZE_NAMES = { voucher: '代金券', premium: '元宝', disk: '星盘' };

function prizeAmount(entry) {
  return Math.max(1, Math.round(Number(entry && entry.amount) || 1));
}

function rollEntry(entry, rarity) {
  if (entry == null) return null;
  if (typeof entry === 'string' || !entry.type || entry.type === 'general') {
    const general = catalogGeneral(typeof entry === 'string' ? entry : (entry.targetId || entry.id));
    return general ? { ...general, rarity, type: 'general', amount: prizeAmount(entry) } : null;
  }
  const amount = prizeAmount(entry);
  if (entry.type === 'token') {
    const general = catalogGeneral(entry.targetId);
    if (!general) return null;
    return { type: 'token', targetId: general.id, targetName: general.name, amount, rarity, id: general.id, name: `${general.name}信物` };
  }
  if (entry.type === 'skin' || entry.type === 'frame') {
    const targetName = String(entry.targetName || '').trim();
    if (!targetName) return null;
    return {
      type: entry.type,
      targetId: String(entry.targetId || targetName),
      targetName,
      amount,
      rarity,
      id: String(entry.targetId || targetName),
      name: targetName,
    };
  }
  return {
    type: entry.type,
    targetId: '',
    targetName: '',
    amount,
    rarity,
    id: entry.type,
    name: PRIZE_NAMES[entry.type] || entry.type,
  };
}

function membersOf(list, rarity) {
  return (Array.isArray(list) ? list : []).map((entry) => rollEntry(entry, rarity)).filter(Boolean);
}

function rollPoolsOf(rates) {
  const pools = configuredStarPools(rates);
  return {
    orange: membersOf(pools.star5, 'orange'),
    purple: membersOf(pools.star4, 'purple'),
    blue: membersOf(pools.star3, 'blue'),
    green: [],
    white: [],
  };
}

function previewPool(rates) {
  const pools = configuredStarPools(rates);
  const rows = [];
  const add = (list, rarity, star) => {
    for (const prize of membersOf(list, rarity)) {
      if (prize.type === 'general') {
        const shown = prize.amount > 1 ? `${prize.name}×${prize.amount}` : prize.name;
        rows.push(publicGeneral(prize, { star, amount: prize.amount, rewardType: 'general', name: shown }));
      } else {
        rows.push({
          id: prize.id,
          name: prize.amount > 1 ? `${prize.name}×${prize.amount}` : prize.name,
          rarity: prize.rarity,
          star,
          amount: prize.amount,
          rewardType: prize.type,
        });
      }
    }
  };
  add(pools.star5, 'orange', 5);
  add(pools.star4, 'purple', 4);
  add(pools.star3, 'blue', 3);
  return rows;
}

function configuredDrawCosts() {
  const rates = api.drawRates || defaultDrawRates();
  const costs = (rates && rates.costs) || defaultDrawRates().costs;
  return {
    single: Math.max(0, Math.round(Number(costs.single) || 0)),
    five: Math.max(0, Math.round(Number(costs.five) || 0)),
  };
}

function drawPayment(count, disks, costs) {
  const table = costs || configuredDrawCosts();
  if (count === 5) return { use: 0, premium: table.five };
  const have = Math.max(0, Math.round(Number(disks) || 0));
  if (have >= 1) return { use: 1, premium: 0 };
  return { use: 0, premium: table.single };
}

function drawFor(acc, count) {
  if (count !== 1 && count !== 5) return { ok: false, status: 400, error: '只能单抽或五连' };
  const costs = configuredDrawCosts();
  const hit = api.findUserByUid(acc.uid);
  if (!hit || !hit.user) return { ok: false, status: 401, error: '账号无效或不存在，请重新登录' };
  const disks = typeof api.starDisksOfUser === 'function' ? api.starDisksOfUser(hit.user) : 0;
  const pay = drawPayment(count, disks, costs);
  const balance = api.premiumOfUser(hit.user);
  if (balance < pay.premium) {
    return { ok: false, status: 400, error: `元宝不足：还需要 ${pay.premium}，当前 ${balance}` };
  }

  const before = viewOf(acc.uid);
  const rates = api.drawRates || defaultDrawRates();
  const rolled = rollDraws(
    count,
    before.record.pity,
    Math.random,
    rates.generals,
    rates.pityMax,
    before.record.pityStar4,
    rates.pityStar4,
    rollPoolsOf(rates),
  );
  const owned = new Set(before.ownedIds);
  const newIds = [];
  const tokenCount = new Map();
  const results = [];
  let gainedPremium = 0;
  let gainedDisks = 0;
  for (const prize of rolled.results) {
    const amount = prizeAmount(prize);
    if (!prize.type || prize.type === 'general') {
      const general = catalogGeneral(prize.id);
      if (!general) continue;
      let duplicate = owned.has(general.id);
      for (let i = 0; i < amount; i += 1) {
        if (duplicate) tokenCount.set(general.id, (tokenCount.get(general.id) || 0) + 1);
        else {
          owned.add(general.id);
          newIds.push(general.id);
          duplicate = true;
        }
      }
      const text = amount > 1
        ? `获得${general.name}×${amount}`
        : (owned.has(general.id) && !newIds.includes(general.id) ? `${general.name}转化为${general.name}信物` : `获得${general.name}`);
      results.push(publicGeneral(general, { duplicate: !newIds.includes(general.id), amount, text }));
      continue;
    }
    if (prize.type === 'token') grantGeneralTokens(acc.uid, prize.id, amount);
    else if (prize.type === 'premium') gainedPremium += amount;
    else if (prize.type === 'disk') gainedDisks += amount;
    else if (prize.type === 'voucher') grantCosmetic(acc.uid, 'voucher', 'cash-voucher', '代金券', amount);
    else if (prize.type === 'skin' || prize.type === 'frame') {
      grantCosmetic(acc.uid, prize.type, prize.targetId || prize.name, prize.name, amount);
    }
    const label = prize.name || PRIZE_NAMES[prize.type] || '奖品';
    results.push({
      id: prize.id,
      name: label,
      rarity: prize.rarity,
      rarityLabel: prize.rarity === 'orange' ? '橙' : prize.rarity === 'purple' ? '紫' : '蓝',
      amount,
      rewardType: prize.type,
      text: `获得${label}×${amount}`,
    });
  }
  const activeId = before.activeId || newIds[0] || '';
  hit.user.starDisks = disks - pay.use + gainedDisks;
  hit.user.premium = balance - pay.premium + gainedPremium;
  api.saveAccounts();
  saveGeneralDraw(acc.uid, {
    pity: rolled.pity,
    pityStar4: rolled.pityStar4,
    newIds,
    tokenAdds: [...tokenCount.entries()].map(([id, qty]) => ({ id, count: qty })),
    activeId: before.activeId ? '' : activeId,
  });
  pushPremium(acc.uid, hit.user.premium);
  return { ok: true, status: 200, body: { ...publicState(acc.uid), cost: pay.premium, starDisksSpent: pay.use, results } };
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
        const general = catalogGeneral(String((body && body.generalId) || ''));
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
