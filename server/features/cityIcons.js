/**
 * 商城主城图标：货品就是地图创建里的核心点标志。
 * 购买后放进背包，使用后对局里该玩家的主城改画这个标志。
 */

import { isLevelMarkerDecor, levelMarkerCatalog } from '../../client/js/decor.js';
import {
  equippedCityIcon,
  grantCosmetic,
  hallMallListed,
  hasCosmetic,
  listCosmetics,
  loadHallMall,
  setEquippedCityIcon,
} from '../db/index.js';
import { api, readJsonBody, sendJson } from '../runtime.js';

const KIND = 'city-icon';

function cityIconGoods() {
  return loadHallMall().find((row) => row.link === 'city-icon' && row.category === 'skin') || null;
}

function cityIconSale(code, now = Date.now()) {
  const parent = cityIconGoods();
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

function publicIcons(user) {
  const owned = new Set(listCosmetics(user.uid, KIND).map((row) => row.code));
  const equipped = owned.has(equippedCityIcon(user.uid)) ? equippedCityIcon(user.uid) : '';
  if (equippedCityIcon(user.uid) && !equipped) setEquippedCityIcon(user.uid, '');
  const row = cityIconGoods();
  return {
    ok: true,
    price: row ? row.price : 0,
    listed: !!(row && hallMallListed(row)),
    timed: !!(row && row.timed),
    offAt: row ? row.offAt : 0,
    premium: typeof api.premiumOfUser === 'function' ? api.premiumOfUser(user) : (Number(user.premium) || 0),
    equipped,
    icons: levelMarkerCatalog().map((item) => {
      const sale = cityIconSale(item.code) || { price: 0, timed: false, offAt: 0, listed: false };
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
      equipped: item.code === view.equipped,
    }));
}

export const wsHandlers = {};

export const httpClaims = [
  { method: 'GET', pathname: '/api/hall-mall' },
  { method: 'GET', pathname: '/api/city-icons' },
  { method: 'POST', pathname: '/api/city-icons/buy' },
  { method: 'POST', pathname: '/api/city-icons/equip' },
];

export function handleHttp(req, res, url) {
  if (url.pathname === '/api/hall-mall' && req.method === 'GET') {
    sendJson(res, 200, { ok: true, goods: loadHallMall(), now: Date.now() });
    return true;
  }
  if (url.pathname === '/api/city-icons' && req.method === 'GET') {
    const user = accountOf(url.searchParams.get('token') || '');
    if (!user) {
      sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
      return true;
    }
    sendJson(res, 200, publicIcons(user));
    return true;
  }

  if (url.pathname === '/api/city-icons/buy' && req.method === 'POST') {
    readJsonBody(req, 8 * 1024)
      .then((body) => {
        const user = accountOf(body && body.token);
        if (!user) {
          sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
          return;
        }
        const code = String((body && body.code) || '');
        const item = levelMarkerCatalog().find((row) => row.code === code);
        if (!item || !isLevelMarkerDecor(code)) {
          sendJson(res, 400, { ok: false, error: '没有这个主城图标' });
          return;
        }
        const offer = cityIconSale(code);
        if (!offer || !offer.listed) {
          sendJson(res, 400, { ok: false, error: '这个主城图标已下架' });
          return;
        }
        if (hasCosmetic(user.uid, KIND, code)) {
          sendJson(res, 400, { ok: false, error: '已经拥有这个主城图标' });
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

  if (url.pathname === '/api/city-icons/equip' && req.method === 'POST') {
    readJsonBody(req, 8 * 1024)
      .then((body) => {
        const user = accountOf(body && body.token);
        if (!user) {
          sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
          return;
        }
        const code = String((body && body.code) || '');
        if (!code) {
          setEquippedCityIcon(user.uid, '');
          sendJson(res, 200, { ok: true, equipped: '', owned: ownedRows(user) });
          return;
        }
        if (!isLevelMarkerDecor(code) || !hasCosmetic(user.uid, KIND, code)) {
          sendJson(res, 400, { ok: false, error: '还没有这个主城图标' });
          return;
        }
        setEquippedCityIcon(user.uid, code);
        sendJson(res, 200, { ok: true, equipped: code, owned: ownedRows(user) });
      })
      .catch(() => sendJson(res, 400, { ok: false, error: '使用参数错误' }));
    return true;
  }

  return false;
}
