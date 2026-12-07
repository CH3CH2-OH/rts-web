/**
 * 商城部队图标：货品是对局地图上的部队标记。
 * 购买后放进背包。每种兵可以同时使用一件皮肤，只替换对应兵种的标记。
 */

import { isTroopMarker, troopMarkerCatalog, troopMarkerUnitType } from '../../client/js/troopMarkers.js';
import {
  equippedTroopIcons,
  grantCosmetic,
  hallMallListed,
  hasCosmetic,
  listCosmetics,
  loadHallMall,
  setEquippedTroopIcon,
} from '../db/index.js';
import { api, forEachRoom, readJsonBody, sendJson } from '../runtime.js';

const KIND = 'troop-icon';

function troopIconGoods() {
  return loadHallMall().find((row) => row.link === 'troop-icon' && row.category === 'skin') || null;
}

function troopIconSale(code, now = Date.now()) {
  const parent = troopIconGoods();
  if (!parent) return null;
  const saved = (parent.icons || []).find((row) => row.code === code);
  const sale = saved || { price: parent.price, timed: !!parent.timed, offAt: parent.offAt || 0 };
  const listed = hallMallListed(parent, now) && hallMallListed(sale, now);
  return {
    price: sale.price,
    timed: !!sale.timed,
    offAt: sale.offAt || 0,
    listed,
  };
}

function accountOf(token) {
  if (typeof api.findAccount !== 'function') return null;
  return api.findAccount(String(token || '')) || null;
}

function equippedOf(user) {
  const owned = new Set(listCosmetics(user.uid, KIND).map((row) => row.code));
  const current = equippedTroopIcons(user.uid);
  const equipped = { infantry: '', archer: '', cavalry: '' };
  for (const type of Object.keys(equipped)) {
    const code = current[type];
    if (code && owned.has(code) && troopMarkerUnitType(code) === type) equipped[type] = code;
    else if (code) setEquippedTroopIcon(user.uid, type, '');
  }
  return equipped;
}

function refreshMatchTroops(uid) {
  const id = Number(uid);
  forEachRoom((room) => {
    if (!room.state.players || !room.state.players.has(id)) return;
    if (typeof api.broadcastLobby === 'function') api.broadcastLobby();
    const playing = room.state.phase === 'playing' || room.state.phase === 'result';
    if (!playing || !room.state.roundPlayers || !room.state.roundPlayers.has(id)) return;
    if (typeof api.broadcastResources === 'function') api.broadcastResources();
  });
}

function publicIcons(user) {
  const owned = new Set(listCosmetics(user.uid, KIND).map((row) => row.code));
  const equipped = equippedOf(user);
  const row = troopIconGoods();
  return {
    ok: true,
    price: row ? row.price : 0,
    listed: !!(row && hallMallListed(row)),
    timed: !!(row && row.timed),
    offAt: row ? row.offAt : 0,
    premium: typeof api.premiumOfUser === 'function' ? api.premiumOfUser(user) : (Number(user.premium) || 0),
    equipped,
    icons: troopMarkerCatalog().map((item) => {
      const sale = troopIconSale(item.code) || { price: 0, timed: false, offAt: 0, listed: false };
      return {
        ...item,
        owned: owned.has(item.code),
        price: sale.price,
        timed: sale.timed,
        offAt: sale.offAt,
        listed: sale.listed,
      };
    }),
  };
}

function ownedRows(user) {
  const view = publicIcons(user);
  const byCode = new Map(view.icons.map((item) => [item.code, item]));
  return listCosmetics(user.uid, KIND)
    .map((row) => byCode.get(row.code))
    .filter(Boolean)
    .map((item) => ({
      ...item,
      equipped: item.code === equipped[item.unitType],
    }));
}

export const wsHandlers = {};

export const httpClaims = [
  { method: 'GET', pathname: '/api/troop-icons' },
  { method: 'POST', pathname: '/api/troop-icons/buy' },
  { method: 'POST', pathname: '/api/troop-icons/equip' },
];

export function handleHttp(req, res, url) {
  if (url.pathname === '/api/troop-icons' && req.method === 'GET') {
    const user = accountOf(url.searchParams.get('token') || '');
    if (!user) {
      sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
      return true;
    }
    sendJson(res, 200, publicIcons(user));
    return true;
  }

  if (url.pathname === '/api/troop-icons/buy' && req.method === 'POST') {
    readJsonBody(req, 8 * 1024)
      .then((body) => {
        const user = accountOf(body && body.token);
        if (!user) {
          sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
          return;
        }
        const code = String((body && body.code) || '');
        const item = troopMarkerCatalog().find((row) => row.code === code);
        if (!item || !isTroopMarker(code)) {
          sendJson(res, 400, { ok: false, error: '没有这个部队图标' });
          return;
        }
        const offer = troopIconSale(code);
        if (!offer || !offer.listed) {
          sendJson(res, 400, { ok: false, error: '这个部队图标已下架' });
          return;
        }
        if (hasCosmetic(user.uid, KIND, code)) {
          sendJson(res, 400, { ok: false, error: '已经拥有这个部队图标' });
          return;
        }
        const balance = typeof api.premiumOfUser === 'function' ? api.premiumOfUser(user) : (Number(user.premium) || 0);
        if (balance < offer.price) {
          sendJson(res, 400, { ok: false, error: `元宝不足：需要 ${offer.price}，当前 ${balance}` });
          return;
        }
        user.premium = balance - offer.price;
        if (typeof api.saveAccounts === 'function') api.saveAccounts();
        grantCosmetic(user.uid, KIND, code, item.name, 1);
        sendJson(res, 200, publicIcons(user));
      })
      .catch(() => sendJson(res, 400, { ok: false, error: '购买参数错误' }));
    return true;
  }

  if (url.pathname === '/api/troop-icons/equip' && req.method === 'POST') {
    readJsonBody(req, 8 * 1024)
      .then((body) => {
        const user = accountOf(body && body.token);
        if (!user) {
          sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
          return;
        }
        const code = String((body && body.code) || '');
        if (!code) {
          const requested = String((body && body.unitType) || '');
          if (!['infantry', 'archer', 'cavalry'].includes(requested)) {
            sendJson(res, 400, { ok: false, error: '请指定要取消的兵种' });
            return;
          }
          setEquippedTroopIcon(user.uid, requested, '');
          refreshMatchTroops(user.uid);
          sendJson(res, 200, { ok: true, equipped: equippedOf(user), owned: ownedRows(user) });
          return;
        }
        if (!isTroopMarker(code) || !hasCosmetic(user.uid, KIND, code)) {
          sendJson(res, 400, { ok: false, error: '还没有这个部队图标' });
          return;
        }
        const type = troopMarkerUnitType(code);
        setEquippedTroopIcon(user.uid, type, code);
        refreshMatchTroops(user.uid);
        sendJson(res, 200, { ok: true, equipped: equippedOf(user), owned: ownedRows(user) });
      })
      .catch(() => sendJson(res, 400, { ok: false, error: '使用参数错误' }));
    return true;
  }

  return false;
}
