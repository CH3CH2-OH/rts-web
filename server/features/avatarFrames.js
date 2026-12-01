/**
 * 商城头像框：货品是五张头像框立绘。
 * 购买后放进背包。使用后，替换这名玩家在对局地图和房间座位卡片上的头像。
 * 价格和限时沿用商城里「头像框」这一条，也可以按框单独设置。
 */

import { avatarFrameCatalog, isAvatarFrame } from '../../client/js/avatarFrames.js';
import {
  equippedAvatarFrame,
  grantCosmetic,
  hallMallListed,
  hasCosmetic,
  listCosmetics,
  loadHallMall,
  setEquippedAvatarFrame,
} from '../db/index.js';
import { api, forEachRoom, readJsonBody, sendJson } from '../runtime.js';

const KIND = 'avatar-frame';

function frameGoods() {
  return loadHallMall().find((row) => row.link === 'avatar-frame' && row.category === 'skin') || null;
}

function frameSale(code, now = Date.now()) {
  const parent = frameGoods();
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

function ownedRows(user) {
  const view = publicFrames(user);
  return (view.frames || [])
    .filter((item) => item.owned)
    .map((item) => ({
      ...item,
      equipped: item.code === view.equipped,
    }));
}

function refreshMatchFrames(uid) {
  const id = Number(uid);
  forEachRoom((room) => {
    if (!room.state.players || !room.state.players.has(id)) return;
    if (typeof api.broadcastLobby === 'function') api.broadcastLobby();
    const playing = room.state.phase === 'playing' || room.state.phase === 'result';
    if (!playing || !room.state.roundPlayers || !room.state.roundPlayers.has(id)) return;
    if (typeof api.broadcastResources === 'function') api.broadcastResources();
  });
}

function publicFrames(user) {
  const owned = new Set(listCosmetics(user.uid, KIND).map((row) => row.code));
  const equipped = owned.has(equippedAvatarFrame(user.uid)) ? equippedAvatarFrame(user.uid) : '';
  if (equippedAvatarFrame(user.uid) && !equipped) setEquippedAvatarFrame(user.uid, '');
  const row = frameGoods();
  return {
    ok: true,
    price: row ? row.price : 0,
    listed: !!(row && hallMallListed(row)),
    timed: !!(row && row.timed),
    offAt: row ? row.offAt : 0,
    premium: typeof api.premiumOfUser === 'function' ? api.premiumOfUser(user) : (Number(user.premium) || 0),
    equipped,
    frames: avatarFrameCatalog().map((item) => {
      const sale = frameSale(item.code) || { price: 0, timed: false, offAt: 0, listed: false };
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

export const wsHandlers = {};

export const httpClaims = [
  { method: 'GET', pathname: '/api/avatar-frames' },
  { method: 'POST', pathname: '/api/avatar-frames/buy' },
  { method: 'POST', pathname: '/api/avatar-frames/equip' },
];

export function handleHttp(req, res, url) {
  if (url.pathname === '/api/avatar-frames' && req.method === 'GET') {
    const user = accountOf(url.searchParams.get('token') || '');
    if (!user) {
      sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
      return true;
    }
    sendJson(res, 200, publicFrames(user));
    return true;
  }

  if (url.pathname === '/api/avatar-frames/buy' && req.method === 'POST') {
    readJsonBody(req, 8 * 1024)
      .then((body) => {
        const user = accountOf(body && body.token);
        if (!user) {
          sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
          return;
        }
        const code = String((body && body.code) || '');
        const item = avatarFrameCatalog().find((row) => row.code === code);
        if (!item || !isAvatarFrame(code)) {
          sendJson(res, 400, { ok: false, error: '没有这个头像框' });
          return;
        }
        const offer = frameSale(code);
        if (!offer || !offer.listed) {
          sendJson(res, 400, { ok: false, error: '这个头像框已下架' });
          return;
        }
        if (hasCosmetic(user.uid, KIND, code)) {
          sendJson(res, 400, { ok: false, error: '已经拥有这个头像框' });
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
        sendJson(res, 200, publicFrames(user));
      })
      .catch(() => sendJson(res, 400, { ok: false, error: '购买参数错误' }));
    return true;
  }

  if (url.pathname === '/api/avatar-frames/equip' && req.method === 'POST') {
    readJsonBody(req, 8 * 1024)
      .then((body) => {
        const user = accountOf(body && body.token);
        if (!user) {
          sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
          return;
        }
        const code = String((body && body.code) || '');
        if (!code) {
          setEquippedAvatarFrame(user.uid, '');
          refreshMatchFrames(user.uid);
          sendJson(res, 200, { ok: true, equipped: '', owned: ownedRows(user) });
          return;
        }
        if (!isAvatarFrame(code) || !hasCosmetic(user.uid, KIND, code)) {
          sendJson(res, 400, { ok: false, error: '还没有这个头像框' });
          return;
        }
        setEquippedAvatarFrame(user.uid, code);
        refreshMatchFrames(user.uid);
        sendJson(res, 200, { ok: true, equipped: code, owned: ownedRows(user) });
      })
      .catch(() => sendJson(res, 400, { ok: false, error: '使用参数错误' }));
    return true;
  }

  return false;
}
