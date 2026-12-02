/**
 * 游戏大厅排行榜。结算时胜方按权重分配胜利总分，默认总分 100，盟主 1.5、成员 1。
 */

import { grantLeaderboardPoints, listLeaderboard } from '../db/index.js';
import { victoryPointRule } from '../rankTable.js';
import { api, state, currentRoom, sendJson } from '../runtime.js';

export function formatScore(hundredths) {
  const text = ((Number(hundredths) || 0) / 100).toFixed(2);
  return text.replace(/\.?0+$/, '');
}

/** 按后台的胜利积分规则分配。余数补给盟主，合计正好是胜利总分。 */
export function splitVictoryPoints(members, leaderUid, rule) {
  const people = Array.isArray(members) ? members.filter((p) => p && p.uid) : [];
  if (!people.length) return [];
  const victory = rule && typeof rule === 'object' ? rule : victoryPointRule();
  const units = Math.min(99999, Math.max(1, Math.round(Number(victory.totalPoints) || 100))) * 100;
  const leaderWeight = Math.max(1, Math.round((Number(victory.leaderWeight) || 1.5) * 10));
  const memberWeight = Math.max(1, Math.round((Number(victory.memberWeight) || 1) * 10));
  const weights = people.map((p) => (Number(p.uid) === Number(leaderUid) ? leaderWeight : memberWeight));
  const sum = weights.reduce((total, weight) => total + weight, 0);
  let used = 0;
  const awards = people.map((p, index) => {
    const points = Math.floor((units * weights[index]) / sum);
    used += points;
    return {
      uid: Number(p.uid),
      name: p.name || '',
      leader: Number(p.uid) === Number(leaderUid),
      points,
    };
  });
  const leftover = units - used;
  const leader = awards.find((row) => row.leader) || awards[0];
  if (leader && leftover > 0) leader.points += leftover;
  return awards;
}

function winningMembers(winnerUid) {
  const members = [];
  const seen = new Set();
  const consider = (p) => {
    if (!p || p.uid == null || seen.has(Number(p.uid))) return;
    if (state.roundLeft && state.roundLeft.has(Number(p.uid))) return;
    const root = Number(api.factionRootUid(p.uid) || p.uid);
    if (root !== Number(winnerUid) && Number(p.uid) !== Number(winnerUid)) return;
    seen.add(Number(p.uid));
    members.push(p);
  };
  for (const p of api.roundParticipantList()) consider(p);
  consider(api.roundProfileOf(winnerUid));
  return members;
}

function awardVictoryPoints(winnerUid) {
  if (!winnerUid) return [];
  const room = currentRoom();
  const awardKey = `${room && room.id ? room.id : 'room'}:${state.round}:${winnerUid}`;
  const awards = composeVictoryAwards(winningMembers(winnerUid), winnerUid, isWinningVassal);
  if (!awards.length) return [];
  const saved = grantLeaderboardPoints(awardKey, awards);
  if (!saved) return [];
  return awards;
}

/** 有宗主、又不是内阁的才是不计胜利分的附庸。内阁按胜方成员分积分。 */
export function scoresAsVassal(info) {
  return !!(info && info.lordUid && info.cabinet !== true);
}

function isWinningVassal(uid) {
  if (!state.vassalInfo) return false;
  const info = state.vassalInfo.get(uid) || state.vassalInfo.get(Number(uid));
  return scoresAsVassal(info);
}

/** 胜方附庸记 0 分，避免被当成失败扣分。胜方内阁和其他成员照常分胜利分。 */
export function composeVictoryAwards(members, leaderUid, isVassal, rule) {
  const people = Array.isArray(members) ? members.filter((person) => person && person.uid) : [];
  const vassal = typeof isVassal === 'function' ? isVassal : () => false;
  const scoring = people.filter((person) => !vassal(person.uid));
  const awards = splitVictoryPoints(scoring, leaderUid, rule);
  for (const person of people) {
    if (!vassal(person.uid)) continue;
    awards.push({
      uid: Number(person.uid),
      name: person.name || '',
      leader: false,
      points: 0,
    });
  }
  return awards;
}

function listVictoryAwards(winnerUid) {
  if (!winnerUid) return [];
  return composeVictoryAwards(winningMembers(winnerUid), winnerUid, isWinningVassal);
}

function leaderboardPayload() {
  if (typeof api.rankBoardRows === 'function') return api.rankBoardRows();
  return [];
}

export const wsHandlers = {};

export const httpClaims = [
  { method: 'GET', pathname: '/api/leaderboard' },
];

export function handleHttp(req, res, url) {
  if (req.method !== 'GET' || url.pathname !== '/api/leaderboard') return false;
  sendJson(res, 200, { ok: true, players: leaderboardPayload() });
  return true;
}

/* BEGIN API */
Object.assign(api, {
  awardVictoryPoints,
  formatScore,
  splitVictoryPoints,
  listVictoryAwards,
});
/* END API */
