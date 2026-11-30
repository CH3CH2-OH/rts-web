/**
 * 这些时候不能收下邀请：游戏中、断线重连提示、匹配中、预加载、
 * 匹配或排位房间里已经准备、结算。
 */

import { isMatchLoading } from './matchLoad.js';
import { inGameView, lobby, me } from './state.js';

let partyBusy = () => '';

export function bindPartyInviteBusy(fn) {
  partyBusy = typeof fn === 'function' ? fn : () => '';
}

function covered(id) {
  const node = document.getElementById(id);
  if (!node) return false;
  return !node.hidden && !node.classList.contains('hidden');
}

export function incomingInviteBlock() {
  if (document.getElementById('reconnectMask')) return '对方正在处理断线重连';
  if (isMatchLoading()) return '对方正在加载';
  if (covered('roundResult') || covered('settleCountdown') || (inGameView() && lobby.phase === 'result')) {
    return '对方正在结算';
  }
  if (inGameView()) return '对方正在游戏中';
  const party = partyBusy();
  if (party) return party;
  if ((lobby.origin === 'match' || lobby.origin === 'ranked') && me.ready) return '对方已经准备';
  return '';
}
