/**
 * 领主驰援：领主的城池正在被攻击时，向直接附庸或内阁发起驰援。
 * 求援：附庸或内阁的城池正在被攻击时，向领主或同势力内阁发起。
 * 两边都是拒绝后冷却，同意后打开同一块驰援面板；倒计时结束则强制派出全部可出守军和驻扎部队。
 */

import { api, state, send, currentRoom, inRoom } from '../runtime.js';

function orders() {
  if (!state.reliefOrders) state.reliefOrders = new Map();
  return state.reliefOrders;
}

function reliefSeconds(key, fallback) {
  const cfg = typeof api.cfg === 'function' ? api.cfg() : null;
  const n = Math.round(Number(cfg && cfg[key]));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(600, n));
}

function tell(player, msg) {
  if (!player || !player.ws) return;
  send(player.ws, msg);
}

function clearTimer(order) {
  if (!order || !order.timer) return;
  clearTimeout(order.timer);
  order.timer = null;
}

function playerOf(uid) {
  return state.players.get(uid) || api.participantObject(uid) || null;
}

function playerByPublicId(publicId) {
  const id = String(publicId || '');
  if (!id) return null;
  return api.roundParticipantList().find((player) => player && player.id === id) || null;
}

function directVassal(lord, vassalPublicId) {
  const vassal = playerByPublicId(vassalPublicId);
  if (!vassal) return { error: '找不到该玩家' };
  const info = state.vassalInfo.get(vassal.uid);
  if (!info || info.lordUid !== lord.uid) return { error: '对方不是你的附庸或内阁' };
  return { vassal, info };
}

function lordAttackedCities(lordUid) {
  const out = [];
  for (const city of api.mapCities()) {
    const owner = api.cityOwnerOf(city.id);
    if (!owner || owner.uid !== lordUid) continue;
    const battle = api.cityBattleOf(city.id);
    if (!battle || battle.field) continue;
    out.push({ id: city.id, name: city.name || '城池' });
  }
  return out;
}

function pairOrder(lordUid, vassalUid) {
  for (const order of orders().values()) {
    if (order.lordUid === lordUid && order.vassalUid === vassalUid) return order;
  }
  return null;
}

function isAid(order) {
  return !!(order && order.kind === 'aid');
}

function endedText(order) {
  return isAid(order) ? '求援的城池已结束交战，求援取消' : '领主的城池已结束交战，驰援取消';
}

function pushStatus(order, status) {
  const requester = state.players.get(order.lordUid);
  const until = status === 'rejected' ? Number(order.rejectUntil) || 0 : status === 'aiding' ? Number(order.dispatchBy) || 0 : 0;
  if (isAid(order)) {
    tell(requester, {
      t: 'aid-status',
      orderId: order.id,
      targetId: order.vassalPublicId,
      status,
      until,
    });
    return;
  }
  tell(requester, {
    t: 'relief-status',
    orderId: order.id,
    vassalId: order.vassalPublicId,
    status,
    until,
  });
}

function sendInvite(order) {
  const helper = state.players.get(order.vassalUid);
  const attacked = playerOf(order.lordUid);
  if (isAid(order)) {
    tell(helper, {
      t: 'aid-invite',
      orderId: order.id,
      requesterName: (attacked && attacked.name) || '附庸',
      cities: order.cities || [],
    });
    return;
  }
  tell(helper, {
    t: 'relief-invite',
    orderId: order.id,
    lordName: (attacked && attacked.name) || '领主',
    cities: order.cities || [],
  });
}

function sendOpen(order) {
  const helper = state.players.get(order.vassalUid);
  const attacked = playerOf(order.lordUid);
  tell(helper, {
    t: 'relief-open',
    mode: isAid(order) ? 'aid' : 'relief',
    orderId: order.id,
    lordName: (attacked && attacked.name) || (isAid(order) ? '附庸' : '领主'),
    cities: order.cities || [],
    targetCityId: order.targetCityId || '',
    dispatchBy: Number(order.dispatchBy) || 0,
  });
}

function dropOrder(order) {
  if (!order) return;
  clearTimer(order);
  orders().delete(order.id);
}

function cancelOrder(order, text) {
  if (!order || !orders().has(order.id)) return;
  dropOrder(order);
  pushStatus(order, 'idle');
  const vassal = state.players.get(order.vassalUid);
  tell(vassal, { t: 'relief-close', orderId: order.id, text: text || '' });
  if (text) tell(state.players.get(order.lordUid), { t: 'toast', text });
}

function startDispatchTimer(order) {
  clearTimer(order);
  const room = currentRoom();
  const delay = Math.max(0, (Number(order.dispatchBy) || 0) - Date.now());
  order.timer = setTimeout(() => {
    const run = () => forceDispatch(order.id);
    if (room) inRoom(room, run);
    else run();
  }, delay);
  if (order.timer.unref) order.timer.unref();
}

function cityById(cityId) {
  return api.mapCities().find((city) => city && city.id === cityId) || null;
}

function planCityRelief(player, origin, targetCity, dest, troops) {
  const map = api.roomMap();
  if (!origin) return { error: '城池不存在' };
  const owned = api.ownedCityIdsOf(player.uid);
  if (!owned.includes(origin.id)) return { error: `「${origin.name || '城池'}」不是你的城池` };
  if (api.cityBattleOf(origin.id)) return { error: `「${origin.name || '城池'}」正在交战，不能派出守军` };
  const from = api.cityCore(map, origin);
  if (!from) return { error: `「${origin.name || '城池'}」没有核心点` };
  const route = api.shortestPath(map, from, dest, api.marchPace(map, player.uid, origin.id, 'attack'));
  if (!route || route.length < 2) return { error: `「${origin.name || '城池'}」找不到通往「${targetCity.name}」的路线` };
  const free = api.freeTroopsOfCity(player.uid, origin.id);
  const take = Math.max(0, Math.round(Number(troops) || 0));
  if (take < 1) return { error: `「${origin.name || '城池'}」出兵数量至少为 1` };
  if (take > free) return { error: `「${origin.name || '城池'}」只有 ${free} 兵可出` };
  return { origin, route, take };
}

function launchCityRelief(player, targetCity, dest, plan) {
  const now = Date.now();
  const timing = api.marchTiming(plan.route, player.uid, api.marchTileMs(), plan.origin.id);
  const id = `M-${String(state.nextMarchId++).padStart(3, '0')}`;
  const march = {
    id,
    uid: player.uid,
    playerId: player.id,
    playerName: player.name,
    color: player.color || '#3fe0c8',
    role: 'support',
    supportSide: 'defender',
    reliefCounterattack: false,
    status: 'marching',
    targetCityId: targetCity.id,
    targetCityName: targetCity.name,
    target: dest,
    home: plan.route[0],
    homeCityName: plan.origin.name || '',
    originCityId: plan.origin.id,
    from: plan.route[0],
    path: plan.route,
    trail: [],
    speedMs: timing.speedMs,
    stepMs: timing.stepMs,
    startAt: now,
    arriveAt: now + timing.duration,
    travelMs: timing.duration,
    troops: plan.take,
    initialTroops: plan.take,
    battleId: '',
  };
  if (typeof api.stampCityArmyName === 'function') api.stampCityArmyName(march, plan.origin);
  api.bumpMarchStruct(march);
  state.marches.set(id, march);
  api.addCityStock(plan.origin.id, 'troops', -plan.take);
  return `${plan.origin.name || '城池'} ${plan.take}`;
}

function planGarrisonRelief(player, march, dest) {
  if (!march || march.uid !== player.uid) return { error: '驻扎部队不存在' };
  if (march.status !== 'garrison' || march.battleId) return { error: '这支驻扎部队当前不能出兵' };
  if (march.role !== 'attack' && march.role !== 'move' && march.role !== 'support') {
    return { error: '这支部队不能驰援' };
  }
  const troops = Math.max(0, Math.round(Number(march.troops) || 0));
  if (troops < 1) return { error: '驻扎兵力为 0，不能驰援' };
  const map = api.roomMap();
  const now = Date.now();
  const cell = api.marchCellAt(march, now) || march.from || (march.path && march.path[0]);
  if (!cell) return { error: '无法定位驻扎部队' };
  const route = api.shortestPath(map, cell, dest, api.marchPace(map, player.uid, march.originCityId || api.marchOriginCityId(march), 'attack'));
  if (!route || route.length < 2) return { error: '驻扎部队找不到通往该城的路线' };
  return { march, route, cell, troops };
}

function launchGarrisonRelief(targetCity, dest, plan) {
  const now = Date.now();
  const march = plan.march;
  api.appendMarchTrail(march, api.traveledSegment(march, now, plan.cell));
  const speedMs = api.carriedMarchSpeed(march);
  march.role = 'support';
  march.supportSide = 'defender';
  march.reliefCounterattack = false;
  march.status = 'marching';
  march.battleId = '';
  march.from = { x: plan.cell.x, y: plan.cell.y };
  march.path = plan.route;
  march.target = { x: dest.x, y: dest.y };
  march.targetCityId = targetCity.id;
  march.targetCityName = targetCity.name;
  api.stampMarchTiming(march, plan.route, now, speedMs);
  api.bumpMarchStruct(march);
  return `驻军 ${plan.troops}`;
}

function resolveTarget(order, requestedId) {
  const attacked = lordAttackedCities(order.lordUid);
  if (!attacked.length) return { error: endedText(order), cancel: true };
  const wanted = String(requestedId || order.targetCityId || '');
  const city = attacked.find((item) => item.id === wanted) || attacked[0];
  const map = api.roomMap();
  const targetCity = cityById(city.id);
  const dest = targetCity && map ? api.cityCore(map, targetCity) : null;
  if (!targetCity || !dest) return { error: `「${city.name}」没有核心点，无法驰援` };
  return { attacked, targetCity, dest };
}

function finishDispatch(order, targetCity, parts, forced) {
  dropOrder(order);
  pushStatus(order, 'idle');
  const vassal = playerOf(order.vassalUid);
  const name = (vassal && vassal.name) || (isAid(order) ? '援军' : '附庸');
  const head = forced
    ? (isAid(order) ? '求援时限已到' : '驰援时限已到')
    : (isAid(order) ? '已出兵支援' : '已出兵驰援');
  const text = parts.length
    ? `${name} ${head}「${targetCity.name}」：${parts.join('、')}`
    : `${name} ${head}，但没有可派出的守军或驻扎部队`;
  api.sendTo(api.roundPlayerList(), { t: 'sys', text });
  tell(state.players.get(order.vassalUid), { t: 'relief-close', orderId: order.id, text });
  tell(state.players.get(order.lordUid), { t: 'toast', text });
  api.broadcastMarchState();
  api.broadcastResources();
  api.saveRoundSnapshotNow();
}

function failDispatch(order, text) {
  tell(state.players.get(order.vassalUid), { t: 'relief-error', orderId: order.id, text });
}

function dispatchChosen(order, spec) {
  if (!order || order.status !== 'aiding' || !orders().has(order.id)) return;
  const target = resolveTarget(order, spec && spec.targetCityId);
  if (target.cancel) return cancelOrder(order, target.error);
  if (target.error) return failDispatch(order, target.error);
  const player = playerOf(order.vassalUid);
  if (!player) return cancelOrder(order, '驰援玩家已不在本局');
  if (typeof api.lordRejectsReinforcement === 'function' && api.lordRejectsReinforcement(player.uid)) {
    return failDispatch(order, '破釜沉舟期间，你的部队不能作为援军');
  }
  if (state.roundLeft && state.roundLeft.has(order.vassalUid)) {
    return cancelOrder(order, '对方已退出本局，驰援取消');
  }
  const cities = Array.isArray(spec && spec.cities) ? spec.cities : [];
  const garrisons = Array.isArray(spec && spec.garrisons) ? spec.garrisons : [];
  const cityPlans = [];
  const marchPlans = [];
  const seenCity = new Set();
  for (const item of cities) {
    const cityId = String(item && item.cityId || '');
    if (!cityId || seenCity.has(cityId)) continue;
    seenCity.add(cityId);
    const plan = planCityRelief(player, cityById(cityId), target.targetCity, target.dest, item.troops);
    if (plan.error) return failDispatch(order, plan.error);
    cityPlans.push(plan);
  }
  const seenMarch = new Set();
  for (const marchId of garrisons) {
    const id = String(marchId || '');
    if (!id || seenMarch.has(id)) continue;
    seenMarch.add(id);
    const plan = planGarrisonRelief(player, state.marches.get(id), target.dest);
    if (plan.error) return failDispatch(order, plan.error);
    marchPlans.push(plan);
  }
  if (!cityPlans.length && !marchPlans.length) {
    return failDispatch(order, '请设置守军出兵数量，或勾选驻扎部队');
  }
  order.status = 'dispatching';
  clearTimer(order);
  const parts = [];
  for (const plan of cityPlans) parts.push(launchCityRelief(player, target.targetCity, target.dest, plan));
  for (const plan of marchPlans) parts.push(launchGarrisonRelief(target.targetCity, target.dest, plan));
  const sent = cityPlans.reduce((sum, plan) => sum + plan.take, 0)
    + marchPlans.reduce((sum, plan) => sum + plan.troops, 0);
  if (!isAid(order) && sent > 0 && typeof api.noteVassalRelief === 'function') api.noteVassalRelief(order.vassalUid, sent);
  finishDispatch(order, target.targetCity, parts, false);
}

function forceDispatch(orderId) {
  const order = orders().get(orderId);
  if (!order || order.status !== 'aiding') return;
  order.status = 'dispatching';
  clearTimer(order);
  const target = resolveTarget(order, order.targetCityId);
  if (target.cancel || target.error) {
    order.status = 'aiding';
    return cancelOrder(order, target.error || endedText(order));
  }
  const player = playerOf(order.vassalUid);
  if (!player || (state.roundLeft && state.roundLeft.has(order.vassalUid))) {
    return cancelOrder(order, '对方已退出本局，驰援取消');
  }
  const parts = [];
  const cityPlans = [];
  for (const cityId of api.ownedCityIdsOf(order.vassalUid)) {
    const free = api.freeTroopsOfCity(order.vassalUid, cityId);
    if (free < 1) continue;
    const plan = planCityRelief(player, cityById(cityId), target.targetCity, target.dest, free);
    if (plan.error) continue;
    cityPlans.push(plan);
  }
  const marchPlans = [];
  for (const march of [...state.marches.values()]) {
    if (!march || march.uid !== order.vassalUid || march.status !== 'garrison' || march.battleId) continue;
    const plan = planGarrisonRelief(player, march, target.dest);
    if (plan.error) continue;
    marchPlans.push(plan);
  }
  for (const plan of cityPlans) parts.push(launchCityRelief(player, target.targetCity, target.dest, plan));
  for (const plan of marchPlans) parts.push(launchGarrisonRelief(target.targetCity, target.dest, plan));
  const sent = cityPlans.reduce((sum, plan) => sum + plan.take, 0)
    + marchPlans.reduce((sum, plan) => sum + plan.troops, 0);
  if (!isAid(order) && sent > 0 && typeof api.noteVassalRelief === 'function') api.noteVassalRelief(order.vassalUid, sent);
  finishDispatch(order, target.targetCity, parts, true);
}

function requestRelief(p, msg) {
  if (state.phase !== 'playing') return tell(p, { t: 'toast', text: '对局未在进行中' });
  const found = directVassal(p, msg && msg.vassalId);
  if (found.error) return tell(p, { t: 'toast', text: found.error });
  if (state.roundLeft && state.roundLeft.has(found.vassal.uid)) {
    return tell(p, { t: 'toast', text: '该玩家已退出本局' });
  }
  const existing = pairOrder(p.uid, found.vassal.uid);
  if (existing && existing.status === 'pending') return tell(p, { t: 'toast', text: '正在等待对方回应' });
  if (existing && (existing.status === 'aiding' || existing.status === 'dispatching')) {
    return tell(p, { t: 'toast', text: '对方正在驰援' });
  }
  if (existing && existing.status === 'rejected' && Number(existing.rejectUntil) > Date.now()) {
    const left = Math.max(1, Math.ceil((existing.rejectUntil - Date.now()) / 1000));
    return tell(p, { t: 'toast', text: `对方已拒绝，${left} 秒后可以再次发起` });
  }
  const cities = lordAttackedCities(p.uid);
  if (!cities.length) return tell(p, { t: 'toast', text: '你的城池没有正在被攻击' });
  if (existing) dropOrder(existing);
  if (!Number.isFinite(state.nextReliefOrderId) || state.nextReliefOrderId < 1) state.nextReliefOrderId = 1;
  const order = {
    id: `R-${String(state.nextReliefOrderId++).padStart(3, '0')}`,
    lordUid: p.uid,
    vassalUid: found.vassal.uid,
    vassalPublicId: found.vassal.id,
    status: 'pending',
    cities,
    targetCityId: cities[0].id,
    createdAt: Date.now(),
    rejectUntil: 0,
    dispatchBy: 0,
    timer: null,
    kind: 'relief',
  };
  orders().set(order.id, order);
  if (typeof api.refreshMatchBotFacts === 'function') api.refreshMatchBotFacts();
  pushStatus(order, 'pending');
  sendInvite(order);
  tell(p, { t: 'toast', text: `已向 ${found.vassal.name} 发起驰援` });
}

function replyRelief(p, msg) {
  const order = orders().get(String(msg && msg.orderId || ''));
  const aid = isAid(order);
  if (!order || order.vassalUid !== p.uid) return tell(p, { t: 'toast', text: aid ? '这份求援已经结束' : '这份驰援已经结束' });
  const action = String(msg && msg.action || '');
  if (action === 'reject') {
    if (order.status === 'rejected') {
      pushStatus(order, 'rejected');
      tell(p, { t: 'relief-close', orderId: order.id, text: '' });
      return;
    }
    if (order.status !== 'pending') return;
    clearTimer(order);
    order.status = 'rejected';
    order.rejectUntil = Date.now() + reliefSeconds(aid ? 'aidRejectSeconds' : 'reliefRejectSeconds', 30) * 1000;
    pushStatus(order, 'rejected');
    tell(p, { t: 'relief-close', orderId: order.id, text: '' });
    const requester = playerOf(order.lordUid);
    tell(state.players.get(order.lordUid), { t: 'toast', text: `${p.name} 拒绝了${aid ? '求援' : '驰援'}` });
    if (requester) {
      api.sendTo(api.roundPlayerList(), {
        t: 'sys',
        text: aid ? `${p.name} 拒绝支援 ${requester.name}` : `${p.name} 拒绝驰援 ${requester.name}`,
      });
    }
    return;
  }
  if (action !== 'accept') return;
  if (order.status === 'aiding') return sendOpen(order);
  if (order.status !== 'pending') return;
  const cities = lordAttackedCities(order.lordUid);
  if (!cities.length) return cancelOrder(order, endedText(order));
  order.cities = cities;
  order.targetCityId = cities[0].id;
  order.status = 'aiding';
  order.dispatchBy = Date.now() + reliefSeconds(aid ? 'aidDispatchSeconds' : 'reliefDispatchSeconds', 30) * 1000;
  startDispatchTimer(order);
  pushStatus(order, 'aiding');
  sendOpen(order);
}

function aidTarget(requester, targetPublicId) {
  const info = state.vassalInfo.get(requester.uid);
  if (!info || !info.lordUid) return { error: '只有附庸或内阁可以求援' };
  const target = playerByPublicId(targetPublicId);
  if (!target) return { error: '找不到该玩家' };
  if (target.uid === requester.uid) return { error: '不能向自己求援' };
  if (target.uid === info.lordUid) return { target };
  const targetInfo = state.vassalInfo.get(target.uid);
  if (targetInfo && targetInfo.lordUid === info.lordUid && targetInfo.cabinet === true) return { target };
  return { error: '只能向领主或内阁求援' };
}

function requestAid(p, msg) {
  if (state.phase !== 'playing') return tell(p, { t: 'toast', text: '对局未在进行中' });
  const found = aidTarget(p, msg && msg.targetId);
  if (found.error) return tell(p, { t: 'toast', text: found.error });
  if (state.roundLeft && state.roundLeft.has(found.target.uid)) {
    return tell(p, { t: 'toast', text: '该玩家已退出本局' });
  }
  const existing = pairOrder(p.uid, found.target.uid);
  if (existing && existing.status === 'pending') return tell(p, { t: 'toast', text: '正在等待对方回应' });
  if (existing && (existing.status === 'aiding' || existing.status === 'dispatching')) {
    return tell(p, { t: 'toast', text: '对方正在支援' });
  }
  if (existing && existing.status === 'rejected' && Number(existing.rejectUntil) > Date.now()) {
    const left = Math.max(1, Math.ceil((existing.rejectUntil - Date.now()) / 1000));
    return tell(p, { t: 'toast', text: `对方已拒绝，${left} 秒后可以再次发起` });
  }
  const cities = lordAttackedCities(p.uid);
  if (!cities.length) return tell(p, { t: 'toast', text: '你的城池没有正在被攻击' });
  if (existing) dropOrder(existing);
  if (!Number.isFinite(state.nextReliefOrderId) || state.nextReliefOrderId < 1) state.nextReliefOrderId = 1;
  const order = {
    id: `R-${String(state.nextReliefOrderId++).padStart(3, '0')}`,
    kind: 'aid',
    lordUid: p.uid,
    vassalUid: found.target.uid,
    vassalPublicId: found.target.id,
    status: 'pending',
    cities,
    targetCityId: cities[0].id,
    createdAt: Date.now(),
    rejectUntil: 0,
    dispatchBy: 0,
    timer: null,
  };
  orders().set(order.id, order);
  if (typeof api.refreshMatchBotFacts === 'function') api.refreshMatchBotFacts();
  pushStatus(order, 'pending');
  sendInvite(order);
  tell(p, { t: 'toast', text: `已向 ${found.target.name} 发起求援` });
}

function onReliefDispatch(p, msg) {
  const order = orders().get(String(msg && msg.orderId || ''));
  if (!order || order.vassalUid !== p.uid) {
    return tell(p, { t: 'toast', text: isAid(order) ? '这份求援已经结束' : '这份驰援已经结束' });
  }
  if (order.status !== 'aiding') return tell(p, { t: 'toast', text: '现在不能出兵' });
  dispatchChosen(order, msg || {});
}

function noteReliefBattleEnded(cityId) {
  const id = String(cityId || '');
  if (!id) return;
  for (const order of [...orders().values()]) {
    if (order.status !== 'pending' && order.status !== 'aiding') continue;
    const listed = (order.cities || []).some((city) => city && city.id === id) || order.targetCityId === id;
    if (!listed) continue;
    const left = lordAttackedCities(order.lordUid);
    if (!left.length) {
      cancelOrder(order, endedText(order));
      continue;
    }
    order.cities = left;
    if (!left.some((city) => city.id === order.targetCityId)) order.targetCityId = left[0].id;
    if (order.status === 'pending') sendInvite(order);
    if (order.status === 'aiding') sendOpen(order);
  }
}

function cancelReliefForVassal(vassalUid) {
  for (const order of [...orders().values()]) {
    if (order.vassalUid === vassalUid || order.lordUid === vassalUid) {
      cancelOrder(order, isAid(order) ? '附属关系已解除，求援取消' : '附属关系已解除，驰援取消');
    }
  }
}

function clearReliefOrders() {
  for (const order of orders().values()) clearTimer(order);
  orders().clear();
  if (state.nextReliefOrderId) state.nextReliefOrderId = 1;
}

function flushRelief(uid) {
  for (const order of orders().values()) {
    if (order.vassalUid === uid) {
      if (order.status === 'pending') sendInvite(order);
      if (order.status === 'aiding') sendOpen(order);
    }
    if (order.lordUid === uid && (order.status === 'pending' || order.status === 'aiding' || order.status === 'rejected')) {
      if (order.status === 'rejected' && Number(order.rejectUntil) <= Date.now()) {
        dropOrder(order);
        pushStatus(order, 'idle');
        continue;
      }
      pushStatus(order, order.status);
    }
  }
}

function onReliefRequest(p, msg) {
  return requestRelief(p, msg);
}

function onAidRequest(p, msg) {
  return requestAid(p, msg);
}

function onAidCancel(p, msg) {
  if (state.phase !== 'playing') return tell(p, { t: 'toast', text: '对局未在进行中' });
  const target = playerByPublicId(msg && msg.targetId);
  if (!target) return tell(p, { t: 'toast', text: '找不到该玩家' });
  const order = pairOrder(p.uid, target.uid);
  if (!order || !isAid(order) || order.lordUid !== p.uid) {
    return tell(p, { t: 'toast', text: '没有进行中的求援' });
  }
  if (order.status !== 'pending' && order.status !== 'aiding') {
    return tell(p, { t: 'toast', text: '现在不能取消求援' });
  }
  cancelOrder(order, '求援已取消');
}

function onReliefReply(p, msg) {
  return replyRelief(p, msg);
}

/* BEGIN API */
Object.assign(api, {
  noteReliefBattleEnded,
  cancelReliefForVassal,
  clearReliefOrders,
  flushRelief,
});
/* END API */

export const wsHandlers = {
  'relief-request': onReliefRequest,
  'aid-request': onAidRequest,
  'aid-cancel': onAidCancel,
  'relief-reply': onReliefReply,
  'relief-dispatch': onReliefDispatch,
};

export const httpClaims = [];

export function handleHttp() {
  return false;
}
