/**
 * 组队、邀请和匹配 / 排位队列。
 * 匹配前的队伍不是房间，不占房间号，也不进房间列表。
 * 凑满人数后才由房间模块创建正式的匹配房或排位房。
 */

import { getMatchSettings, queuePlayerCount as clampQueueCount } from '../db/index.js';
import { packParties, presetError } from '../matchmakingTable.js';
import { api, readJsonBody, sendJson } from '../runtime.js';

const HALL_MS = 15000;

const INVITE_BUSY = new Set([
  '对方正在游戏中',
  '对方正在处理断线重连',
  '对方正在匹配',
  '对方正在加载',
  '对方已经准备',
  '对方正在结算',
]);

function inviteBusyText(value) {
  const text = String(value || '');
  return INVITE_BUSY.has(text) ? text : '';
}

function matchPreset(mode) {
  const settings = getMatchSettings();
  const id = mode === 'ranked' ? settings.rankedRuleId : settings.matchRuleId;
  if (!id || typeof api.matchRuleSummary !== 'function') return null;
  const mapId = mode === 'ranked' ? settings.rankedMapId : settings.matchMapId;
  const summary = api.matchRuleSummary(id, mapId);
  if (!summary) return null;
  return {
    mode: summary.mode,
    capacity: summary.capacity,
    levelOneCities: summary.levelOneCities,
  };
}

export function createMatchmaker(deps) {
  const parties = new Map();
  const memberParty = new Map();
  const invites = new Map();
  let inviteSeq = 1;
  const INVITE_MS = 30000;
  const seen = new Map();
  const found = new Map();
  const errors = new Map();
  const toasts = new Map();
  const queues = { match: [], ranked: [] };
  let seq = 1;

  function fresh(uid) {
    const at = seen.get(Number(uid)) || 0;
    return deps.now() - at <= HALL_MS && !deps.inRoom(uid);
  }

  function partyOf(uid) {
    const id = memberParty.get(Number(uid));
    return id ? parties.get(id) : null;
  }

  function removeFromQueue(party) {
    const list = queues[party.mode] || [];
    const index = list.indexOf(party.id);
    if (index >= 0) list.splice(index, 1);
    party.queued = false;
  }

  function queuePlayerCount(mode) {
    return (queues[mode] || []).reduce((sum, id) => {
      const party = parties.get(id);
      return sum + (party ? party.members.length : 0);
    }, 0);
  }

  function maintenance() {
    for (const party of [...parties.values()]) {
      if (party.parked) continue;
      const stale = party.members.filter((member) => !fresh(member.uid));
      if (!stale.length) continue;
      if (party.queued) {
        removeFromQueue(party);
        for (const member of party.members) errors.set(member.uid, '有人离开，已取消匹配');
      }
      for (const member of stale) {
        party.members = party.members.filter((item) => item.uid !== member.uid);
        memberParty.delete(member.uid);
        invites.delete(member.uid);
      }
      if (!party.members.length || !party.members.some((member) => member.uid === party.leaderUid)) {
        for (const member of party.members) {
          memberParty.delete(member.uid);
          errors.set(member.uid, '队伍已解散');
        }
        dropPartyInvites(party.id);
        parties.delete(party.id);
      }
    }
  }

  function queueNeed(mode) {
    if (typeof deps.queueNeed === 'function') return clampQueueCount(deps.queueNeed(mode));
    const settings = getMatchSettings();
    return clampQueueCount(mode === 'ranked' ? settings.rankedPlayerCount : settings.matchPlayerCount);
  }

  function packQueues() {
    for (const origin of ['match', 'ranked']) {
      const list = queues[origin];
      const queued = list.map((id) => parties.get(id)).filter(Boolean);
      const packed = packParties(queued.map((party) => ({
        id: party.id,
        size: party.members.length,
        party,
      })), queueNeed(origin));
      for (const group of packed.matched) {
        const members = [];
        for (const item of group) {
          const party = item.party;
          const leader = party.members.find((member) => member.uid === party.leaderUid);
          if (leader) members.push(leader);
          members.push(...party.members.filter((member) => member.uid !== party.leaderUid));
        }
        let opened;
        const snapshots = group.map((item) => ({
          id: item.party.id,
          leaderUid: item.party.leaderUid,
          mode: item.party.mode,
          members: item.party.members.map((member) => ({ uid: member.uid, name: member.name })),
        }));
        try {
          opened = deps.openRoom({ origin, members, parties: snapshots });
        } catch (err) {
          for (const item of group) {
            removeFromQueue(item.party);
            for (const member of item.party.members) errors.set(member.uid, err.message || '匹配房间已不能使用');
          }
          continue;
        }
        const ids = new Set(group.map((item) => item.id));
        for (let i = list.length - 1; i >= 0; i -= 1) {
          if (ids.has(list[i])) list.splice(i, 1);
        }
        for (const item of group) {
          item.party.queued = false;
          item.party.parked = true;
          for (const member of item.party.members) {
            found.set(member.uid, {
              roomId: opened.roomId,
              roomName: opened.roomName,
              roomCode: opened.roomCode,
              origin,
              until: deps.now() + HALL_MS,
            });
          }
        }
      }
    }
  }

  function ensureParty(uid, mode) {
    const existing = partyOf(uid);
    if (existing) return existing;
    const id = Number(uid);
    const account = deps.account(id);
    const party = {
      id: `party-${seq}`,
      leaderUid: id,
      mode: mode === 'ranked' ? 'ranked' : 'match',
      members: [{ uid: id, name: account ? account.name : `玩家${id}`, seat: 0 }],
      queued: false,
    };
    seq += 1;
    parties.set(party.id, party);
    memberParty.set(id, party.id);
    return party;
  }

  function presentMember(member, uid, leaderUid, seat) {
    const account = deps.account(member.uid);
    const lordId = account ? Number(account.lordId) || 0 : 0;
    const lord = lordId && typeof deps.lordOf === 'function' ? deps.lordOf(lordId) : null;
    return {
      uid: member.uid,
      name: member.name,
      seat,
      avatar: account && account.avatar ? account.avatar : '',
      color: account && account.color ? account.color : '',
      self: Number(member.uid) === Number(uid),
      leader: Number(member.uid) === Number(leaderUid),
      ready: !!member.ready,
      lordPicked: !!member.lordPicked,
      lordName: lord && lord.name ? lord.name : '',
      lordPortrait: lord && lord.portraitUrl ? lord.portraitUrl : '',
    };
  }

  function memberSeat(member, index) {
    const seat = Number(member && member.seat);
    return Number.isInteger(seat) && seat >= 0 ? seat : index;
  }

  function partyMembers(party, uid) {
    return party.members
      .map((member, index) => presentMember(member, uid, party.leaderUid, memberSeat(member, index)))
      .sort((a, b) => a.seat - b.seat);
  }

  function seatTaken(party, seat) {
    return party.members.some((member, index) => memberSeat(member, index) === seat);
  }

  function nextFreeSeat(party) {
    const cap = partyCap();
    for (let seat = 0; seat < cap; seat += 1) {
      if (!seatTaken(party, seat)) return seat;
    }
    return -1;
  }

  function pendingList(uid) {
    const list = invites.get(Number(uid));
    return Array.isArray(list) ? list : [];
  }

  function savePending(uid, list) {
    if (list.length) invites.set(Number(uid), list);
    else invites.delete(Number(uid));
  }

  function dropPartyInvites(partyId) {
    for (const [uid, list] of [...invites]) {
      savePending(uid, (Array.isArray(list) ? list : []).filter((inv) => inv.partyId !== partyId));
    }
  }

  function expireInvites() {
    const now = deps.now();
    for (const [uid, list] of [...invites]) {
      const keep = [];
      for (const inv of Array.isArray(list) ? list : []) {
        if (inv.until && inv.until <= now) {
          const account = deps.account(Number(uid));
          const name = account && account.name ? account.name : '对方';
          if (inv.fromUid) toasts.set(inv.fromUid, `${name}没有回应邀请`);
        } else keep.push(inv);
      }
      savePending(uid, keep);
    }
  }

  function publicInvite(inv) {
    return {
      id: inv.id,
      partyId: inv.partyId,
      seat: inv.seat,
      fromUid: inv.fromUid,
      fromName: inv.fromName,
      mode: inv.mode,
      until: inv.until,
    };
  }

  function pendingSeats(party) {
    const list = [];
    for (const [target, rows] of invites) {
      for (const inv of Array.isArray(rows) ? rows : []) {
        if (!inv || inv.partyId !== party.id) continue;
        const account = deps.account(target);
        list.push({
          seat: Number(inv.seat) || 0,
          uid: Number(target),
          name: account && account.name ? account.name : '好友',
        });
      }
    }
    return list;
  }

  function view(uid) {
    const party = partyOf(uid);
    const pending = found.get(uid);
    const activeFound = pending && pending.until >= deps.now() ? pending : null;
    if (pending && !activeFound) found.delete(uid);
    const error = errors.get(uid) || '';
    errors.delete(uid);
    const toast = toasts.get(uid) || '';
    toasts.delete(uid);
    return {
      ok: true,
      queued: !!(party && party.queued),
      parked: !!(party && party.parked),
      queueSize: party ? queuePlayerCount(party.mode) : 0,
      queueNeed: queueNeed(party ? party.mode : 'match'),
      partyCap: 4,
      mode: party ? party.mode : '',
      leader: !!(party && party.leaderUid === uid),
      members: party ? partyMembers(party, uid) : [],
      pending: party ? pendingSeats(party) : [],
      invites: pendingList(uid).map(publicInvite),
      invite: pendingList(uid).length ? publicInvite(pendingList(uid).at(-1)) : null,
      found: activeFound,
      error,
      toast,
    };
  }

  function state(uid, mode, enter = false) {
    const id = Number(uid);
    seen.set(id, deps.now());
    expireInvites();
    maintenance();
    if (enter) ensureParty(id, mode);
    packQueues();
    return view(id);
  }

  function start(uid) {
    const id = Number(uid);
    const party = ensureParty(id, partyOf(id) ? partyOf(id).mode : 'match');
    if (!party || party.leaderUid !== Number(uid)) return { ok: false, error: '只有队长可以开始' };
    if (party.members.some((member) => !fresh(member.uid))) return { ok: false, error: '有人不在游戏大厅' };
    const need = queueNeed(party.mode);
    if (party.members.length > need) return { ok: false, error: `开房人数是 ${need}，队伍人太多` };
    const problem = presetError(party.mode, deps.preset(party.mode), need);
    if (problem) return { ok: false, error: problem };
    if (!party.queued) {
      party.queued = true;
      queues[party.mode].push(party.id);
    }
    packQueues();
    return { ok: true };
  }

  function partyCap() {
    return 4;
  }

  function partyInviteBlock(targetUid) {
    const party = partyOf(targetUid);
    if (!party || party.parked) return '';
    if (party.queued) return '对方正在匹配';
    const member = party.members.find((item) => item.uid === Number(targetUid));
    if (member && member.ready) return '对方已经准备';
    return '';
  }

  function invite(uid, targetUid, seat) {
    const party = ensureParty(uid, 'match');
    if (!party || party.leaderUid !== Number(uid)) return { ok: false, error: '只有队长可以开始' };
    if (party.members.length >= partyCap()) return { ok: false, error: '队伍已满' };
    if (party.queued) return { ok: false, error: '队伍已经开始匹配' };
    const target = Number(targetUid);
    const requested = Math.round(Number(seat));
    const wanted = Number.isInteger(requested) && requested >= 0 && requested < partyCap()
      ? requested
      : nextFreeSeat(party);
    if (wanted < 0) return { ok: false, error: '队伍已满' };
    const blocked = partyInviteBlock(target) || (typeof deps.inviteBlock === 'function' ? deps.inviteBlock(target) : '');
    if (blocked) return { ok: false, error: blocked };
    if (!fresh(target)) return { ok: false, error: '对方不在游戏大厅' };
    if (deps.inRoom(target)) return { ok: false, error: '对方已经在房间里' };
    if (memberParty.has(target)) return { ok: false, error: '对方已经在队伍里' };
    expireInvites();
    const next = pendingList(target).filter((inv) => inv.fromUid !== Number(uid));
    next.push({
      id: `i${inviteSeq++}`,
      partyId: party.id,
      seat: wanted,
      fromUid: Number(uid),
      fromName: (party.members.find((member) => member.uid === party.leaderUid) || {}).name || '',
      mode: party.mode === 'ranked' ? 'ranked' : 'match',
      until: deps.now() + INVITE_MS,
    });
    invites.set(target, next);
    return { ok: true };
  }

  function answer(uid, accept, busyText, inviteId, timeout) {
    const id = Number(uid);
    expireInvites();
    const list = pendingList(id);
    const wanted = inviteId ? String(inviteId) : '';
    const index = wanted ? list.findIndex((inv) => inv.id === wanted) : list.length - 1;
    const pending = index >= 0 ? list[index] : null;
    if (!pending) {
      if (!accept) return { ok: true };
      return { ok: false, error: '这个邀请已经失效' };
    }
    list.splice(index, 1);
    savePending(id, list);
    if (!accept) {
      if (pending.fromUid) {
        const busy = timeout ? '' : inviteBusyText(busyText);
        if (busy) toasts.set(pending.fromUid, busy);
        else {
          const account = deps.account(id);
          const name = account && account.name ? account.name : '对方';
          toasts.set(pending.fromUid, timeout ? `${name}没有回应邀请` : `${name}拒绝了邀请`);
        }
      }
      return { ok: true };
    }
    const party = parties.get(pending.partyId);
    if (!party) return { ok: false, error: '队伍已解散' };
    if (party.members.length >= partyCap()) return { ok: false, error: '队伍已满' };
    if (party.queued) return { ok: false, error: '队伍已经开始匹配' };
    const account = deps.account(id);
    const preferred = Number(pending.seat);
    const seat = preferred >= 0 && preferred < partyCap() && !seatTaken(party, preferred)
      ? preferred
      : nextFreeSeat(party);
    if (seat < 0) return { ok: false, error: '队伍已满' };
    party.members.push({ uid: id, name: account ? account.name : `玩家${id}`, seat });
    memberParty.set(id, party.id);
    return { ok: true };
  }

  function leave(uid) {
    const id = Number(uid);
    const party = partyOf(id);
    if (!party) return { ok: true };
    if (party.queued) {
      removeFromQueue(party);
      for (const member of party.members) {
        if (member.uid !== id) errors.set(member.uid, '有人离开，已取消匹配');
      }
    }
    if (party.leaderUid === id) {
      for (const member of party.members) {
        memberParty.delete(member.uid);
        if (member.uid !== id) errors.set(member.uid, '队伍已解散');
      }
      dropPartyInvites(party.id);
      parties.delete(party.id);
    } else {
      party.members = party.members.filter((member) => member.uid !== id);
      memberParty.delete(id);
    }
    return { ok: true };
  }

  function setReady(uid, ready) {
    const party = partyOf(uid);
    if (!party) return { ok: false, error: '不在队伍里' };
    const member = party.members.find((item) => item.uid === Number(uid));
    if (!member) return { ok: false, error: '不在队伍里' };
    if (ready && !member.lordPicked) {
      const account = deps.account(member.uid);
      if (account && Number(account.lordId)) member.lordPicked = true;
      else return { ok: false, error: '选择主公后才能准备' };
    }
    member.ready = !!ready;
    return { ok: true };
  }

  function notePartyLord(uid) {
    const party = partyOf(uid);
    if (!party || party.queued) return false;
    const member = party.members.find((item) => item.uid === Number(uid));
    if (!member || member.ready) return false;
    member.lordPicked = true;
    return true;
  }

  function lordLocked(uid) {
    const party = partyOf(uid);
    // 匹配成功后队伍只是停着，房间里的准备才决定能不能换主公。
    if (!party || party.parked) return false;
    const member = party.members.find((item) => item.uid === Number(uid));
    return !!(member && member.ready);
  }

  function cancel(uid) {
    const party = partyOf(uid);
    if (!party || party.leaderUid !== Number(uid)) return { ok: false, error: '只有队长可以开始' };
    removeFromQueue(party);
    return { ok: true };
  }

  function kick(uid, targetUid) {
    const id = Number(uid);
    const party = partyOf(id);
    if (!party || party.leaderUid !== id) return { ok: false, error: '只有队长可以踢出队员' };
    const target = Number(targetUid);
    if (!target || target === id) return { ok: false, error: '不能踢出自己' };
    if (!party.members.some((member) => member.uid === target)) return { ok: false, error: '对方不在队伍里' };
    if (party.queued) {
      removeFromQueue(party);
      for (const member of party.members) {
        if (member.uid !== id && member.uid !== target) errors.set(member.uid, '有人离开，已取消匹配');
      }
    }
    party.members = party.members.filter((member) => member.uid !== target);
    memberParty.delete(target);
    invites.delete(target);
    errors.set(target, '你已被移出队伍');
    return { ok: true };
  }

  function candidates(uid) {
    expireInvites();
    const party = partyOf(uid);
    if (!party || party.leaderUid !== Number(uid) || party.queued) return [];
    const list = [];
    for (const [target, at] of seen) {
      if (target === Number(uid) || deps.now() - at > HALL_MS) continue;
      if (partyInviteBlock(target) || (typeof deps.inviteBlock === 'function' && deps.inviteBlock(target))) continue;
      if (deps.inRoom(target) || memberParty.has(target)) continue;
      if (pendingList(target).some((inv) => inv.partyId === party.id)) continue;
      const account = deps.account(target);
      if (!account) continue;
      list.push({ uid: target, name: account.name });
    }
    return list;
  }

  function restore(snapshots) {
    const now = deps.now();
    for (const snap of Array.isArray(snapshots) ? snapshots : []) {
      const party = snap && parties.get(snap.id);
      if (!party) continue;
      party.parked = false;
      party.queued = false;
      for (const member of party.members) {
        member.ready = false;
        seen.set(Number(member.uid), now);
        found.delete(Number(member.uid));
      }
    }
  }

  function dropMember(uid) {
    const id = Number(uid);
    const party = partyOf(id);
    if (!party) return false;
    party.members = party.members.filter((member) => member.uid !== id);
    memberParty.delete(id);
    invites.delete(id);
    found.delete(id);
    if (!party.members.length) {
      removeFromQueue(party);
      dropPartyInvites(party.id);
      parties.delete(party.id);
      return true;
    }
    if (party.leaderUid === id) party.leaderUid = party.members[0].uid;
    return true;
  }

  return {
    state, candidates, invite, answer, leave, start, cancel, setReady, kick, restore, dropMember, notePartyLord, lordLocked, partyInviteBlock,
  };
}

const maker = createMatchmaker({
  now: () => Date.now(),
  account: (uid) => (typeof api.accountBrief === 'function' ? api.accountBrief(uid) : null),
  inRoom: (uid) => (typeof api.accountInRoom === 'function' ? api.accountInRoom(uid) : false),
  inviteBlock: (uid) => (typeof api.inviteeBlock === 'function' ? api.inviteeBlock(uid) : ''),
  preset: (mode) => matchPreset(mode),
  lordOf: (lordId) => (typeof api.lordPublicOf === 'function' ? api.lordPublicOf(lordId) : null),
  openRoom: (request) => {
    if (typeof api.openMatchRoom !== 'function') {
      throw new Error(request.origin === 'ranked' ? '排位房间已不能使用' : '匹配房间已不能使用');
    }
    return api.openMatchRoom(request);
  },
});

function accountOf(token) {
  return typeof api.findAccount === 'function' ? api.findAccount(String(token || '')) : null;
}

export const wsHandlers = {};
export const httpClaims = [
  { method: 'GET', pathname: '/api/match/state' },
  { method: 'GET', pathname: '/api/match/candidates' },
  { method: 'POST', pathname: '/api/match/invite' },
  { method: 'POST', pathname: '/api/match/answer' },
  { method: 'POST', pathname: '/api/match/leave' },
  { method: 'POST', pathname: '/api/match/start' },
  { method: 'POST', pathname: '/api/match/cancel' },
  { method: 'POST', pathname: '/api/match/ready' },
  { method: 'POST', pathname: '/api/match/kick' },
];

export function handleHttp(req, res, url) {
  const claim = httpClaims.find((item) => item.pathname === url.pathname && item.method === req.method);
  if (!claim) return false;
  if (req.method === 'GET') {
    const acc = accountOf(url.searchParams.get('token') || '');
    if (!acc) {
      sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
      return true;
    }
    const mode = url.searchParams.get('mode') === 'ranked' ? 'ranked' : 'match';
    if (url.pathname === '/api/match/candidates') sendJson(res, 200, { ok: true, candidates: maker.candidates(acc.uid) });
    else sendJson(res, 200, maker.state(acc.uid, mode, url.searchParams.get('enter') === '1'));
    return true;
  }
  readJsonBody(req, 16 * 1024).then((body) => {
    const acc = accountOf(body && body.token);
    if (!acc) {
      sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
      return;
    }
    if (url.pathname === '/api/match/invite') sendJson(res, 200, maker.invite(acc.uid, body.targetUid, body.seat));
    else if (url.pathname === '/api/match/answer') {
      sendJson(res, 200, maker.answer(acc.uid, body.accept === true, body.busy, body.inviteId, body.timeout === true));
    }
    else if (url.pathname === '/api/match/leave') sendJson(res, 200, maker.leave(acc.uid));
    else if (url.pathname === '/api/match/start') sendJson(res, 200, maker.start(acc.uid));
    else if (url.pathname === '/api/match/cancel') sendJson(res, 200, maker.cancel(acc.uid));
    else if (url.pathname === '/api/match/ready') sendJson(res, 200, maker.setReady(acc.uid, body.ready === true));
    else if (url.pathname === '/api/match/kick') sendJson(res, 200, maker.kick(acc.uid, body.targetUid));
  }).catch(() => sendJson(res, 400, { ok: false, error: '有人不在游戏大厅' }));
  return true;
}

/* BEGIN API */
const priorLordBlock = api.lordChangeBlocked;
Object.assign(api, {
  notePartyLord(uid) {
    maker.notePartyLord(uid);
  },
  lordChangeBlocked(uid) {
    if (typeof priorLordBlock === 'function' && priorLordBlock(uid)) return true;
    return maker.lordLocked(uid);
  },
  matchPreset,
  partyInviteBlock(uid) {
    return maker.partyInviteBlock(uid);
  },
  restoreMatchParties(snapshots) {
    maker.restore(snapshots);
  },
  dropMatchPartyMember(uid) {
    return maker.dropMember(uid);
  },
});
/* END API */
