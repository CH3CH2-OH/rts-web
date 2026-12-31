/** 真人真正退出后，只剩机器人的对局要立刻收束。后台创建的房间算测试局，可以继续打。 */

import { factionRootFrom } from './hegemony.js';

export function isBotOnlyTestRoom(room) {
  if (!room) return false;
  const origin = String(room.origin || '');
  if (origin === 'tutorial') return true;
  if (origin === 'match' || origin === 'ranked') return false;
  return room.playerCreated !== true;
}

export function contestingHumanUids({ roundPlayers, roundLeft, isBot } = {}) {
  const left = roundLeft instanceof Set ? roundLeft : new Set(roundLeft || []);
  const humans = [];
  for (const uid of roundPlayers || []) {
    if (left.has(uid)) continue;
    if (typeof isBot === 'function' && isBot(uid)) continue;
    humans.push(uid);
  }
  return humans;
}

export function factionRootsOf(uids, lordOf) {
  const roots = [];
  const seen = new Set();
  for (const uid of uids || []) {
    const root = factionRootFrom(uid, lordOf) || uid;
    if (seen.has(root)) continue;
    seen.add(root);
    roots.push(root);
  }
  return roots;
}

export function pickRandomItem(list, random = Math.random) {
  const rows = Array.isArray(list) ? list : [];
  if (!rows.length) return '';
  const roll = typeof random === 'function' ? Number(random()) : Math.random();
  const index = Math.min(rows.length - 1, Math.max(0, Math.floor((Number.isFinite(roll) ? roll : 0) * rows.length)));
  return rows[index];
}
