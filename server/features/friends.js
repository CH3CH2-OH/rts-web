/**
 * 局外好友：添加需要对方同意，删除则双方同时解除。
 */

import {
  addFriendship,
  addFriendRequest,
  areFriends,
  findFriendRequest,
  getPlayerRank,
  listFriendUids,
  listIncomingFriendRequests,
  listOutgoingFriendRequests,
  removeFriendship,
  removeFriendRequest,
} from '../db/index.js';
import { emptyRank, publicRank } from '../rankTable.js';
import { api, send } from '../runtime.js';

function accountByPlayerId(id) {
  const want = String(id || '');
  if (!want || !api.accounts || !api.accounts.users) return null;
  for (const user of Object.values(api.accounts.users)) {
    if (user && user.id === want) return user;
  }
  return null;
}

function accountByUid(uid) {
  const hit = typeof api.findUserByUid === 'function' ? api.findUserByUid(uid) : null;
  return hit && hit.user ? hit.user : null;
}

function presenceOf(uid) {
  let found = null;
  if (typeof api.eachOnlineClient !== 'function') return null;
  api.eachOnlineClient((client) => {
    if (Number(client.uid) !== Number(uid)) return;
    if (!client.ws || client.ws.readyState !== 1) return;
    if (!found || client.inGame) {
      found = {
        name: client.name || '',
        avatar: client.avatar || '',
        inGame: !!client.inGame,
      };
    }
  });
  return found;
}

function deliver(uid, msg) {
  if (typeof api.eachOnlineClient !== 'function') return;
  api.eachOnlineClient((client) => {
    if (Number(client.uid) !== Number(uid)) return;
    send(client.ws, msg);
  });
}

function friendRows(uid) {
  return listFriendUids(uid).map((otherUid) => {
    const user = accountByUid(otherUid);
    const presence = presenceOf(otherUid);
    if (!user) return null;
    const rank = publicRank(getPlayerRank(otherUid) || emptyRank());
    return {
      id: user.id,
      uid: Number(user.uid),
      name: (presence && presence.name) || user.name || user.id,
      avatar: (presence && presence.avatar) || user.avatar || '',
      online: !!presence,
      inGame: !!(presence && presence.inGame),
      tierName: rank.tierName,
      stars: rank.stars,
    };
  }).filter(Boolean);
}

function friendsPayload(uid) {
  const outgoing = listOutgoingFriendRequests(uid).map((row) => {
    const user = accountByUid(row.toUid);
    return user ? user.id : '';
  }).filter(Boolean);
  return { t: 'friends', friends: friendRows(uid), outgoing };
}

function pushFriends(uid) {
  deliver(uid, friendsPayload(uid));
}

function requestPayload(fromUser) {
  return {
    t: 'friend-request',
    from: {
      id: fromUser.id,
      name: fromUser.name || fromUser.id,
      avatar: fromUser.avatar || '',
    },
  };
}

function pushIncoming(uid) {
  for (const row of listIncomingFriendRequests(uid)) {
    const fromUser = accountByUid(row.fromUid);
    if (fromUser) deliver(uid, requestPayload(fromUser));
  }
}

function connectFriends(uid) {
  pushFriends(uid);
  pushIncoming(uid);
}

function refreshFriendPresence(uid) {
  pushFriends(uid);
  for (const otherUid of listFriendUids(uid)) pushFriends(otherUid);
}

function actorUser(actor) {
  return accountByUid(actor && actor.uid) || null;
}

function onFriendAdd(actor, msg) {
  const me = actorUser(actor);
  const target = accountByPlayerId(msg && msg.to);
  if (!me) return;
  if (!target) return send(actor.ws, { t: 'toast', text: '找不到该玩家' });
  if (Number(target.uid) === Number(me.uid)) return send(actor.ws, { t: 'toast', text: '不能添加自己' });
  if (areFriends(me.uid, target.uid)) return send(actor.ws, { t: 'toast', text: '你们已经是好友' });
  if (findFriendRequest(target.uid, me.uid)) {
    removeFriendRequest(target.uid, me.uid);
    addFriendship(me.uid, target.uid);
    refreshFriendPresence(me.uid);
    send(actor.ws, { t: 'toast', text: `你和 ${target.name || '对方'} 已成为好友` });
    deliver(target.uid, { t: 'toast', text: `你和 ${me.name || '对方'} 已成为好友` });
    return;
  }
  addFriendRequest(me.uid, target.uid);
  deliver(target.uid, requestPayload(me));
  pushFriends(me.uid);
  send(actor.ws, { t: 'toast', text: `已向 ${target.name || '对方'} 发送好友申请` });
}

function onFriendAccept(actor, msg) {
  const me = actorUser(actor);
  const from = accountByPlayerId(msg && msg.from);
  if (!me || !from) return;
  if (!findFriendRequest(from.uid, me.uid)) return send(actor.ws, { t: 'toast', text: '这条好友申请已经失效' });
  removeFriendRequest(from.uid, me.uid);
  addFriendship(me.uid, from.uid);
  refreshFriendPresence(me.uid);
  send(actor.ws, { t: 'toast', text: `你和 ${from.name || '对方'} 已成为好友` });
  deliver(from.uid, { t: 'toast', text: `${me.name || '对方'} 同意了好友申请` });
}

function onFriendReject(actor, msg) {
  const me = actorUser(actor);
  const from = accountByPlayerId(msg && msg.from);
  if (!me || !from) return;
  removeFriendRequest(from.uid, me.uid);
  pushFriends(from.uid);
  deliver(from.uid, { t: 'toast', text: `${me.name || '对方'} 拒绝了好友申请` });
}

function onFriendRemove(actor, msg) {
  const me = actorUser(actor);
  const target = accountByPlayerId(msg && msg.to);
  if (!me) return;
  if (!target) return send(actor.ws, { t: 'toast', text: '找不到该玩家' });
  if (!areFriends(me.uid, target.uid)) return send(actor.ws, { t: 'toast', text: '你们还不是好友' });
  const mates = listFriendUids(me.uid);
  removeFriendship(me.uid, target.uid);
  pushFriends(me.uid);
  for (const otherUid of mates) pushFriends(otherUid);
  send(actor.ws, { t: 'toast', text: `已解除与 ${target.name || '对方'} 的好友关系` });
  deliver(target.uid, { t: 'toast', text: `${me.name || '对方'} 解除了好友关系` });
}

function handleFriendMessage(actor, msg) {
  if (!actor || !msg) return;
  if (msg.t === 'friend-add') onFriendAdd(actor, msg);
  else if (msg.t === 'friend-accept') onFriendAccept(actor, msg);
  else if (msg.t === 'friend-reject') onFriendReject(actor, msg);
  else if (msg.t === 'friend-remove') onFriendRemove(actor, msg);
}

/* BEGIN API */
Object.assign(api, {
  handleFriendMessage,
  connectFriends,
  refreshFriendPresence,
});
/* END API */

export const wsHandlers = {
  'friend-add': (p, msg) => handleFriendMessage(p, { ...msg, t: 'friend-add' }),
  'friend-accept': (p, msg) => handleFriendMessage(p, { ...msg, t: 'friend-accept' }),
  'friend-reject': (p, msg) => handleFriendMessage(p, { ...msg, t: 'friend-reject' }),
  'friend-remove': (p, msg) => handleFriendMessage(p, { ...msg, t: 'friend-remove' }),
};
export const httpClaims = [];
export function handleHttp() {
  return false;
}
