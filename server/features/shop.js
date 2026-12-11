import {
  api, state, send, broadcast, inRoom, forEachRoom, currentRoom, currentRoomId,
  rooms, roomDrafts, ruleSets, sessions, sendJson, readJsonBody, roomContext, gate, publishBinding,
} from '../runtime.js';
import { replayNote } from '../replayFormat.js';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { createdLevelNumbers, ensureLevelMarkers, normalizeDecorGrid } from '../../client/js/decor.js';
import {
  DATA_DIR,
  DB_FILE,
  loadAccounts as dbLoadAccounts,
  saveAccounts as dbSaveAccounts,
  loadConfig as dbLoadConfig,
  saveConfig as dbSaveConfig,
  loadMaps as dbLoadMaps,
  saveMaps as dbSaveMaps,
  loadBuildings as dbLoadBuildings,
  saveBuildings as dbSaveBuildings,
  loadRechargeOrders,
  createRechargeOrder,
  decideRechargeOrder,
  rechargeOrderStats,
  loadShop,
  saveShop,
  loadRooms as dbLoadRooms,
  saveRooms as dbSaveRooms,
  loadRoomDrafts as dbLoadRoomDrafts,
  saveRoomDrafts as dbSaveRoomDrafts,
  loadRuleSets as dbLoadRuleSets,
  saveRuleSets as dbSaveRuleSets,
  loadRoundSnapshot,
  saveRoundSnapshot,
  clearRoundSnapshot,
  loadNpcs as dbLoadNpcs,
  saveNpcs as dbSaveNpcs,
  storageSummary,
  verifyAdminLogin,
  createAdmin,
  changeAdminPassword,
  deleteAdmin,
  listAdmins,
  adminAllowIp,
  bindAdminAllowIp,
  createAdminSession,
  adminFromSession,
  revokeAdminSession,
} from '../db/index.js';
import { factionRootFrom, hegemonyWinnerFromOwners } from '../hegemony.js';
import { attackFrontTouches, citiesTouch, fieldActionAllowed } from '../attackTarget.js';
import { defaultNpcCatalog, adoptPortraitCatalog, normalizeNpcCatalog, publicNpc, portraitOf, portraitChoices, assignChildPortrait, NPC_DRAW_COUNT, NPC_OWN_MAX, unpackNpcStore, packNpcStore, rollOffspring, clampProgressDays, clampBreedLimit, clampActionCost, emptyActionCost, DEFAULT_BREED_DAYS, DEFAULT_GROWTH_DAYS, DEFAULT_BREED_LIMIT } from '../npc.js';
import { offerAllowsVassal, secondaryCityIds } from '../vassalCapture.js';
import { planSeizeGarrisonByMarch } from '../seizeGarrison.js';
import {
  isCommittedAttackerMarch,
  isDefenderReliefMarch,
  joinsOngoingAttack,
  lateArrivalDisposition,
  shouldRecallOnCityBreak,
  autoReinforceUids,
  canRelieveCity,
  settleBattleTroops,
  battleLossCounts,
  multiSideLossCounts,
  isCaptureReturnMarch,
  sideTroopsAfterRemoval,
  reinforceCityGarrison,
  returnSpeedMode,
  hopUsesInsideSpeed,
} from '../battleArrival.js';
import {
  COST_KINDS,
  DEFAULT_BUILDINGS,
  DEFAULT_CONFIG,
  DEFAULT_SHOP,
  PRODUCE_KINDS,
  RESOURCE_KINDS,
  SHOP_PAY_KINDS,
  SHOP_PRODUCT_KINDS,
  SHOGUNATE_SKILLS,
  TRADE_KINDS,
  clampInt,
  normalizeBuilding as normalizeBuildingParams,
  normalizeConfig,
  normalizeSchemeConfig,
  normalizeShop,
  DEFENSE_LEVEL_CAP,
  rebelPriceLevelCost,
  rebelPriceUpgradeCost,
} from '../config-defaults.js';
import { buildingProduction, cityOutputAfterDecay, scaleCountByFactor, withCityDailyFloor } from '../production.js';

const storedShop = loadShop();

let shopTemplate = normalizeShop(storedShop, DEFAULT_SHOP);

let shopScheduleTimer = null;

function roomShop(room = currentRoom()) {
  const runtime = api.runtimeOf(room);
  return runtime && runtime.shop ? runtime.shop : shopTemplate;
}

function saveShopConfig() {
  saveShop(shopTemplate);
}

function publicShop(shop = roomShop()) {
  return {
    open: shop.open,
    auto: shop.auto,
    openAt: shop.openAt,
    closeAt: shop.closeAt,
    products: shop.products.map((item) => ({
      id: item.id,
      name: item.name,
      // shop = 商店购买，city = 城池面板招兵，scheme = 计谋页购买荣誉
      channel: item.channel === 'city' ? 'city' : item.channel === 'scheme' ? 'scheme' : 'shop',
      // 购买类型：单一货币；price = 一份花多少该货币；amount = 一份给多少本商品资源
      payKind: item.payKind,
      price: item.price,
      amount: item.amount,
      enabled: item.enabled,
    })),
  };
}

function broadcastShopAll() {
  forEachRoom((room) => broadcast({ t: 'shop', shop: publicShop(roomShop(room)) }));
}

let shopUsesStoredGlobal = !!(
  storedShop
  && Array.isArray(storedShop.products)
  && storedShop.products.some((item) => item && item.payKind && Number(item.price) > 0)
);

function pickAdminShopRoom() {
  const list = [...rooms.values()];
  return list.find((room) => room.state && room.state.phase === 'playing')
    || list.find((room) => room.state && room.state.phase && room.state.phase !== 'result')
    || list[0]
    || null;
}

function shopForAdmin() {
  if (shopUsesStoredGlobal) return publicShop(shopTemplate);
  const source = pickAdminShopRoom();
  const shop = source && source.runtime && source.runtime.shop ? source.runtime.shop : shopTemplate;
  return publicShop(shop);
}

function syncRoomShops() {
  for (const room of rooms.values()) {
    if (!room.runtime) continue;
    room.runtime.shop = normalizeShop(shopTemplate, DEFAULT_SHOP);
  }
}

function applyShopConfig(input) {
  shopTemplate = normalizeShop(input, shopTemplate);
  shopUsesStoredGlobal = true;
  syncRoomShops();
  saveShopConfig();
  api.saveRoomsConfig();
  broadcastShopAll();
  return publicShop(shopTemplate);
}

function checkShopSchedule() {
  const now = Date.now();
  let changed = false;
  forEachRoom((room) => {
    const shop = roomShop(room);
    if (!shop.auto) return;
    const windowValid = shop.openAt > 0 && shop.closeAt > shop.openAt;
    let shouldOpen = shop.open;
    if (windowValid) {
      shouldOpen = now >= shop.openAt && now < shop.closeAt;
    } else if (shop.closeAt > 0 && now >= shop.closeAt) {
      shouldOpen = false;
    }
    if (shouldOpen === shop.open) return;
    shop.open = shouldOpen;
    if (shopUsesStoredGlobal) shopTemplate.open = shouldOpen;
    changed = true;
    broadcast({ t: 'shop', shop: publicShop(shop) });
    console.log(`[商店] ${room.name} 定时${shouldOpen ? '开启' : '关闭'}商店`);
  });
  if (!changed) return;
  if (shopUsesStoredGlobal) saveShopConfig();
  api.saveRoomsConfig();
}

function startShopScheduleTimer() {
  if (shopScheduleTimer) clearInterval(shopScheduleTimer);
  shopScheduleTimer = setInterval(checkShopSchedule, 10000);
  checkShopSchedule();
}

function approveRechargeOrder(orderId, actor = '管理员') {
  const { order, changed } = decideRechargeOrder(orderId, 'approved', actor);
  if (!order) return { error: '订单不存在', status: 404 };
  if (!changed) return { order, changed: false, note: '订单已处理过，未重复发放' };

  const hit = order.usernameKey
    ? { key: order.usernameKey, user: api.accounts.users[order.usernameKey] }
    : api.findUserByUid(order.uid);
  if (!hit || !hit.user) {
    return { order, changed: true, error: '订单对应的账号已不存在，元宝未发放', status: 200 };
  }

  hit.user.premium = api.premiumOfUser(hit.user) + order.amount;
  api.saveAccounts();

  const online = sessions.get(String(order.uid))?.ws;
  if (online) {
    const arrived = `元宝到账 ${order.amount}，当前元宝 ${hit.user.premium}`;
    send(online.ws, {
      t: 'premium',
      premium: hit.user.premium,
      order: { id: order.id, amount: order.amount },
    });
    send(online.ws, {
      t: 'toast',
      category: 'resource',
      text: `元宝订单 ${order.id} 已通过，到账 ${order.amount}，当前元宝 ${hit.user.premium}`,
    });
    send(online.ws, {
      t: 'player-notice',
      kind: 'premium',
      text: arrived,
    });
  }
  console.log(
    `[元宝] 订单 ${order.id} 通过（${actor}）：${order.playerName} +${order.amount}，余额 ${hit.user.premium}`,
  );
  return { order, changed: true, premium: hit.user.premium };
}

function rejectRechargeOrder(orderId, actor = '管理员') {
  const { order, changed } = decideRechargeOrder(orderId, 'rejected', actor);
  if (!order) return { error: '订单不存在', status: 404 };
  const online = sessions.get(String(order.uid))?.ws;
  if (changed && online) {
    send(online, { t: 'toast', text: `元宝订单 ${order.id} 未通过审核，未发放元宝` });
  }
  if (changed) console.log(`[元宝] 订单 ${order.id} 拒绝（${actor}）：${order.playerName}`);
  return { order, changed };
}

publishBinding('shopTemplate', () => shopTemplate, (value) => { shopTemplate = value; });
publishBinding('shopScheduleTimer', () => shopScheduleTimer, (value) => { shopScheduleTimer = value; });
publishBinding('shopUsesStoredGlobal', () => shopUsesStoredGlobal, (value) => { shopUsesStoredGlobal = value; });

function onRecharge(p, msg) {
  const amount = Math.round(Number(msg.amount));
  if (!Number.isFinite(amount) || amount < 1) {
    return send(p.ws, { t: 'toast', text: '请填写有效的元宝数量（1-999999）' });
  }
  const finalAmount = Math.min(999999, amount);
  const hit = api.findUserByUid(p.uid);
  const order = createRechargeOrder({
    id: `R-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`,
    uid: p.uid,
    usernameKey: hit ? hit.key : '',
    playerId: p.id,
    playerName: p.name,
    amount: finalAmount,
    createdAt: Date.now(),
  });
  send(p.ws, { t: 'recharge-order-created', order });
  send(p.ws, { t: 'toast', text: `元宝订单已提交：${finalAmount}，等待管理员确认后到账` });
  console.log(`[元宝] ${p.name}（${p.id}）提交订单 ${order.id}：${finalAmount}`);
}

function onBuy(p, msg) {
  const productId = String(msg.id || '');
  const fail = (text) => {
    send(p.ws, { t: 'toast', text });
    send(p.ws, { t: 'shop-buy-result', ok: false, id: productId });
  };
  const shop = roomShop();
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return fail('只能在对局中购买商品');
  }
  const product = shop.products.find((item) => item.id === productId);
  if (!product) return fail('没有这个商品');
  if (product.channel === 'city') {
    return fail('兵请在「城池」面板对本城招兵');
  }
  const schemeBuy = product.channel === 'scheme';
  if (!schemeBuy && !shop.open) return fail('商店当前未开启');
  if (schemeBuy) {
    const cityId = String(msg.cityId || '');
    const owns = (api.playerCities(p) || []).some((city) => city && city.id === cityId);
    const built = owns && (api.buildingsOfCity(p, cityId) || []).some((entry) => api.buildingIdOf(entry) === 'shogunate');
    if (!built) return fail('建成幕府后才能购买荣誉');
  }
  if (!product.enabled) return fail(`${product.name}暂未上架`);

  const count = Math.round(Number(msg.qty));
  if (!Number.isFinite(count) || count < 1) {
    return fail('请填写有效的购买份数');
  }
  const price = Math.max(1, Number(product.price) || 1);
  const amount = Math.max(1, Number(product.amount) || 1);
  const need = count * price;
  const gain = count * amount;
  const payKind = SHOP_PAY_KINDS.find((k) => k.id === product.payKind);
  if (!payKind) return fail('商品支付类型配置有误');

  const hit = api.findUserByUid(p.uid);
  if (!hit || !hit.user) return fail('账号状态异常，无法购买');

  const res = api.resourcesOf(p);
  const balance = payKind.id === 'premium' ? api.premiumOfUser(hit.user) : Number(res[payKind.id]) || 0;
  if (balance < need) {
    return fail(`${payKind.name}不足：需要 ${need}，当前 ${balance}`);
  }

  let premiumAfter = null;
  if (payKind.id === 'premium') {
    hit.user.premium = api.premiumOfUser(hit.user) - need;
    premiumAfter = hit.user.premium;
    api.saveAccounts();
  } else {
    res[payKind.id] = (Number(res[payKind.id]) || 0) - need;
  }

  res[product.id] = (Number(res[product.id]) || 0) + gain;
  state.roundResources.set(p.uid, res);

  const boughtMap = state.shopPurchases.get(p.uid) || {};
  boughtMap[product.id] = (Number(boughtMap[product.id]) || 0) + count;
  state.shopPurchases.set(p.uid, boughtMap);

  if (premiumAfter !== null) {
    send(p.ws, {
      t: 'premium',
      premium: premiumAfter,
      order: null,
      purchase: { id: product.id, qty: count, gain },
      text: `购买${product.name} ×${gain} 成功`,
    });
  }
  replayNote(api.recordReplayAction, p, 'buy', { name: product.name, qty: count });
  send(p.ws, {
    t: 'shop-buy-result',
    ok: true,
    id: product.id,
    qty: count,
    gain,
    price,
    amount,
    payKind: payKind.id,
    purchased: boughtMap[product.id],
  });
  const priceText = `花费 ${need} ${payKind.name}`;
  send(p.ws, {
    t: 'toast',
    text: `购买成功：${product.name} +${gain}，${priceText}（${price} ${payKind.name} = ${amount} ${product.name}）`,
  });
  send(p.ws, {
    t: 'player-notice',
    kind: 'transport',
    at: Date.now(),
    text: schemeBuy
      ? `从幕府购得${product.name} ${gain}，花费 ${need} ${payKind.name}`
      : `从商店购得${product.name} ${gain}，花费 ${need} ${payKind.name}`,
  });
  api.broadcastResources();
  api.saveRoundSnapshotNow();
  api.checkHonorVictory();
  console.log(`[商店] ${p.name} 购买 ${product.name} +${gain}，${priceText}`);
}

/* BEGIN API */
Object.assign(api, {
  roomShop,
  saveShopConfig,
  publicShop,
  broadcastShopAll,
  pickAdminShopRoom,
  shopForAdmin,
  syncRoomShops,
  applyShopConfig,
  checkShopSchedule,
  startShopScheduleTimer,
  approveRechargeOrder,
  rejectRechargeOrder,
  onRecharge,
  onBuy,
  handleHttp,
});
/* END API */

export const wsHandlers = {
  recharge: onRecharge,
  buy: onBuy,
};
const PREMIUM_PACKS = new Set([60, 300, 680, 1280]);

export const httpClaims = [
  { method: 'POST', pathname: '/api/recharge' },
];

export function handleHttp(req, res, url) {
  if (url.pathname !== '/api/recharge' || req.method !== 'POST') return false;
  readJsonBody(req, 64 * 1024)
    .then((body) => {
      const acc = api.findAccount(body && body.token);
      if (!acc) {
        sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
        return;
      }
      const amount = Math.round(Number(body && body.amount));
      if (!PREMIUM_PACKS.has(amount)) {
        sendJson(res, 400, { ok: false, error: '没有这个元宝商品' });
        return;
      }
      const hit = api.findUserByUid(acc.uid);
      const order = createRechargeOrder({
        id: `R-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`,
        uid: acc.uid,
        usernameKey: hit ? hit.key : '',
        playerId: acc.id,
        playerName: acc.name,
        amount,
        createdAt: Date.now(),
      });
      sendJson(res, 200, { ok: true, order });
    })
    .catch(() => {
      sendJson(res, 400, { ok: false, error: '请求无效' });
    });
  return true;
}
