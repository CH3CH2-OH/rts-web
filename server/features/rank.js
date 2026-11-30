/**
 * 段位结算、称号和排位抽卡券。加减星在 rankTable.js，写入在 db。
 */

import {
  collectDeltas, decideRewardClaim, emptyRank, emptyRewardConfig, activeRankRewardItems, planStandingUpdates,
  settlementParticipants,
  publicRank, raiseRewardPeaks, rewardList, rewardPeaksFromRank, selectTitle, setRankPromotion, tierLoss,
} from '../rankTable.js';
import {
  claimRewardTickets, getLeaderboardPoints, getMatchSettings, getPlayerRank, getRewardRecord,
  grantCosmetic, grantGeneralReward, grantGeneralTokens, listRankBoard, savePlayerTitle, saveRewardRecord,
  settleMatchStanding, userExists,
} from '../db/index.js';
import { generalById } from '../generalsTable.js';
import { api, currentRoom, readJsonBody, send, sendJson, state } from '../runtime.js';

const REWARD_STATE = { ready: '可领取', claimed: '已领取', locked: '未达到' };

const loadedMatch = getMatchSettings();
setRankPromotion(loadedMatch.rankRules || loadedMatch.rankLadder);

function storedRank(uid) {
  return getPlayerRank(uid) || emptyRank();
}

function winningAwards(winnerUid) {
  if (!winnerUid || typeof api.listVictoryAwards !== 'function') return [];
  return api.listVictoryAwards(winnerUid);
}

function rewardConfigured(saved) {
  return !!(saved && (
    Array.isArray(saved.schemes)
    || Array.isArray(saved.items)
    || Array.isArray(saved.arrive)
    || Array.isArray(saved.stars)
    || saved.wangPerStar != null
    || saved.huangPerStar != null
  ));
}

function rewardConfig() {
  const settings = getMatchSettings();
  let saved = settings.rewards || {};
  if (!rewardConfigured(saved)) {
    const ruleMatch = settings.rankedRuleId && typeof api.ruleMatchOf === 'function'
      ? api.ruleMatchOf(settings.rankedRuleId)
      : null;
    if (ruleMatch && rewardConfigured(ruleMatch.rewards)) saved = ruleMatch.rewards;
  }
  if (Array.isArray(saved.schemes) || Array.isArray(saved.items)) return { items: activeRankRewardItems(saved) };
  const base = emptyRewardConfig();
  if (Array.isArray(saved.arrive)) {
    base.arrive = base.arrive.map((value, index) => Math.max(0, Math.round(Number(saved.arrive[index]) || value)));
  }
  if (Array.isArray(saved.stars)) {
    base.stars = base.stars.map((row, tier) => row.map((value, index) => {
      const source = saved.stars[tier];
      return Math.max(0, Math.round(Number(source && source[index]) || 0));
    }));
  }
  base.wangPerStar = Math.max(0, Math.round(Number(saved.wangPerStar) || 0));
  base.huangPerStar = Math.max(0, Math.round(Number(saved.huangPerStar) || 0));
  return base;
}

function ensureReward(uid) {
  const existing = getRewardRecord(uid);
  if (existing) return existing;
  const peaks = rewardPeaksFromRank(storedRank(uid));
  const record = { tierPeak: peaks.tierPeak, starPeaks: peaks.starPeaks, claimed: [], tickets: 0 };
  saveRewardRecord(uid, record);
  return record;
}

function rewardPayload(uid) {
  const record = ensureReward(uid);
  const view = publicRank(storedRank(uid));
  const points = getLeaderboardPoints(uid);
  return {
    ok: true,
    tierName: view.tierName,
    stars: view.stars,
    starCap: view.starCap,
    protect: view.protect,
    progress: view.progress,
    cost: view.cost,
    progressLine: view.progressLine,
    pointsText: typeof api.formatScore === 'function' ? api.formatScore(points) : String(points),
    tickets: record.tickets,
    rewards: rewardList(record, rewardConfig(), record.claimed).map((row) => ({
      ...row,
      state: REWARD_STATE[row.state] || row.state,
    })),
  };
}

export function settleMatchRank(winnerUid) {
  if (!winnerUid) return { awards: [], changes: [] };
  const room = currentRoom();
  const awardKey = `${room && room.id ? room.id : 'room'}:${state.round}:${winnerUid}`;
  const awards = winningAwards(winnerUid);
  const exitFaction = state.roundExitFaction instanceof Map ? state.roundExitFaction : new Map();
  const participants = settlementParticipants(
    (typeof api.roundParticipantList === 'function' ? api.roundParticipantList() : [])
      .filter((person) => person && person.uid != null)
      .map((person) => {
        const uid = Number(person.uid);
        return { uid, name: person.name || '', loss: tierLoss(storedRank(uid).tier) };
      }),
    winnerUid,
    exitFaction,
  );
  const deltas = collectDeltas({ awards, participants, userExists });
  const planned = planStandingUpdates(deltas, storedRank);
  const rewardRows = planned.changes.map((change) => {
    const before = storedRank(change.uid);
    const record = getRewardRecord(change.uid);
    const base = record
      ? { tierPeak: record.tierPeak, starPeaks: record.starPeaks }
      : rewardPeaksFromRank(before);
    const next = raiseRewardPeaks(base, change.milestones);
    return { uid: change.uid, tierPeak: next.tierPeak, starPeaks: next.starPeaks };
  });
  const saved = settleMatchStanding(awardKey, awards, planned.rankRows, rewardRows);
  if (!saved) return { awards: [], changes: [] };
  return { awards, changes: planned.changes };
}

function rankBoardRows() {
  return listRankBoard().slice(0, 100).map((row, index) => {
    const view = publicRank(row);
    return {
      rank: index + 1,
      uid: row.uid,
      name: row.name || `玩家${row.uid}`,
      avatar: row.avatar || '',
      tierName: view.tierName,
      stars: view.stars,
      title: view.title,
      label: view.title || view.tierName,
      standing: view.standing,
    };
  });
}

function accountRank(uid) {
  return publicRank(storedRank(uid));
}

function chooseRankTitle(uid, titleId, titleText) {
  const current = storedRank(uid);
  const picked = selectTitle(current, titleId, titleText);
  if (!picked.ok) return picked;
  if (!getPlayerRank(uid)) return { ok: false, error: '这个称号还没解锁' };
  savePlayerTitle(uid, picked.titleId, picked.titleText);
  return picked;
}

function accountFrom(token) {
  return typeof api.findAccount === 'function' ? api.findAccount(String(token || '')) : null;
}

export const wsHandlers = {};
export const httpClaims = [
  { method: 'GET', pathname: '/api/ranked' },
  { method: 'POST', pathname: '/api/ranked/claim' },
];

export function handleHttp(req, res, url) {
  if (url.pathname === '/api/ranked' && req.method === 'GET') {
    const acc = accountFrom(url.searchParams.get('token') || '');
    if (!acc) sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
    else sendJson(res, 200, rewardPayload(acc.uid));
    return true;
  }
  if (url.pathname === '/api/ranked/claim' && req.method === 'POST') {
    readJsonBody(req, 16 * 1024).then((body) => {
      const acc = accountFrom(body && body.token);
      if (!acc) {
        sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
        return;
      }
      const record = ensureReward(acc.uid);
      const decision = decideRewardClaim(record, record.claimed, rewardConfig(), body && body.conditionId);
      if (!decision.ok) {
        sendJson(res, 400, decision);
        return;
      }
      if ((decision.rewardType === 'general' || decision.rewardType === 'token') && !generalById(decision.targetId)) {
        sendJson(res, 400, { ok: false, error: '这个主公不存在' });
        return;
      }
      const tickets = claimRewardTickets(acc.uid, body.conditionId, decision.rewardType === 'ticket' ? decision.tickets : 0);
      if (tickets == null) {
        sendJson(res, 400, { ok: false, error: '已经领过' });
        return;
      }
      let premium = null;
      let starDisks = null;
      if (decision.rewardType === 'disk' && typeof api.findUserByUid === 'function') {
        const hit = api.findUserByUid(acc.uid);
        if (hit) {
          const owned = typeof api.starDisksOfUser === 'function' ? api.starDisksOfUser(hit.user) : 0;
          hit.user.starDisks = owned + decision.amount;
          if (typeof api.saveAccounts === 'function') api.saveAccounts();
          starDisks = hit.user.starDisks;
        }
      }
      if (decision.rewardType === 'premium' && typeof api.findUserByUid === 'function') {
        const hit = api.findUserByUid(acc.uid);
        if (hit) {
          hit.user.premium = (typeof api.premiumOfUser === 'function' ? api.premiumOfUser(hit.user) : 0) + decision.amount;
          if (typeof api.saveAccounts === 'function') api.saveAccounts();
          premium = hit.user.premium;
          const online = state.players && state.players.get(acc.uid);
          if (online) send(online.ws, { t: 'premium', premium });
        }
      }
      if (decision.rewardType === 'general') grantGeneralReward(acc.uid, decision.targetId, decision.amount);
      if (decision.rewardType === 'token') grantGeneralTokens(acc.uid, decision.targetId, decision.amount);
      if (decision.rewardType === 'avatar' || decision.rewardType === 'frame' || decision.rewardType === 'skin') {
        grantCosmetic(acc.uid, decision.rewardType, decision.targetId || decision.targetName, decision.targetName, decision.amount);
      }
      sendJson(res, 200, { ok: true, tickets, rewardType: decision.rewardType || 'ticket', amount: decision.amount || decision.tickets, premium, starDisks });
    }).catch(() => {
      sendJson(res, 400, { ok: false, error: '还没达到' });
    });
    return true;
  }
  return false;
}

/* BEGIN API */
Object.assign(api, {
  settleMatchRank,
  rankBoardRows,
  accountRank,
  chooseRankTitle,
});
/* END API */
