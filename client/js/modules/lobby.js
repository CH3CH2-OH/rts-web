/**
 * 大厅：状态展示、座位列表、玩家头像、准备按钮
 * 不处理网络连接和登录，只负责把 state 画到页面上。
 */

import { net } from '../net.js';
import { renderPmTargets, syncChatZone } from './chat.js';
import { closeMinePanel } from './minePanel.js';
import { closePlayerPanel, closeTaskPanel } from './playerPanel.js';
import { closeShopPanel } from './shopPanel.js';
import { closeBuildPanel } from './buildPanel.js';
import { closeTroopPanel } from './troopPanel.js';
import { cancelAttackMode } from './march.js';
import { hideRoundResultPanel } from './modals.js';
import { commitViewedRoomLord, confirmRoomSeatLord, syncRoomSeatLords } from './generals.js';
import { createRoomEmptySeat, createRoomSeatCard } from './seatCard.js';
import { openRoomFriendInvite, restoreRoomLobby } from './roomPicker.js';
import { inGameView, lobby, me, refs, rejoinLoad, roundClock } from './state.js';
import { isMatchLoading } from './matchLoad.js';

export function roleLabel() {
  if (me.role === 'player') return `玩家 ${me.seat}`;
  if (me.role === 'overflow') return '候补';
  return '—';
}

export function setStatus(text, tone = 'ok') {
  if (refs.statusText) refs.statusText.textContent = text;
  if (refs.dot) refs.dot.className = `dot ${tone}`;
}

export function cardOf(id) {
  return lobby.players.find((p) => p.id === id) || null;
}

export function renderLobby() {
  const inGame = inGameView();
  if (!inGame) {
    hideRoundResultPanel();
    restoreRoomLobby();
  }
  refs.lobby.classList.toggle('hidden', inGame || rejoinLoad.pending || isMatchLoading());
  refs.gameBar?.classList.toggle('hidden', !inGame);
  refs.gameOps.classList.toggle('hidden', !inGame);
  syncChatZone();
  if (!inGame) {
    closePlayerPanel();
    closeTaskPanel();
    closeMinePanel();
    closeShopPanel();
    closeTroopPanel();
    closeBuildPanel();
    cancelAttackMode();
  }
  if (refs.playerCount) refs.playerCount.textContent = `${lobby.online.total} 人在线`;
  const seated = lobby.players.filter((p) => p.role === 'player');
  const usable = Math.max(1, lobby.capacity - (lobby.closedSeats || []).length);
  refs.lobbyCount.textContent =
    lobby.phase === 'countdown'
      ? `即将开始 · ${Math.max(1, lobby.countdown)} 秒`
      : lobby.phase === 'playing'
        ? `第 ${lobby.round} 局进行中 · 玩家 ${seated.length}/${usable}`
        : `玩家 ${seated.length}/${usable}`;

  renderPmTargets();
  paintRoomHeading();
  renderSeats();
  renderActions();
  syncRoomSeatLords();

  if (inGame) updateGamePhase();

  // 交给统一的动画帧重画，避免大厅刷新时再同步画一整张地图
  window.dispatchEvent(new Event('rts:redraw'));
}

function updateGamePhase() {
  if (!refs.gamePhase || lobby.phase !== 'playing') return;
  // 服务端统一时钟：显示第几天（客户端不自己算时间）
  const modeName = lobby.config && lobby.config.roomModeName ? ` · ${lobby.config.roomModeName}` : '';
  const day = roundClock.day > 0 ? ` · 第 ${roundClock.day} 天` : '';
  refs.gamePhase.textContent = `对局进行中${modeName}${day}`;
}

function paintRoomHeading() {
  const title = document.getElementById('lobbyTitle');
  if (!title || !lobby.roomName) return;
  const mode = lobby.config && lobby.config.roomModeName;
  title.hidden = false;
  title.textContent = mode ? `${mode} ${lobby.roomName}` : lobby.roomName;
  paintMatchLordClock();
}

function paintMatchLordClock() {
  const clock = document.getElementById('matchLordCountdown');
  if (!clock) return;
  const assembly = lobby.origin === 'match' || lobby.origin === 'ranked';
  const until = Number(lobby.matchLordUntil) || 0;
  const seconds = assembly && until ? Math.max(0, Math.ceil((until - Date.now()) / 1000)) : 0;
  if (!seconds || lobby.phase === 'playing' || lobby.phase === 'result') {
    clock.hidden = true;
    clock.textContent = '';
    return;
  }
  clock.hidden = false;
  clock.textContent = `${seconds}秒`;
}

function roomSeat(p) {
  const canKick = me.isHost && lobby.playerCreated && lobby.phase === 'lobby' && p.id !== me.id;
  return createRoomSeatCard({
    id: p.id,
    name: p.name,
    avatar: p.avatar,
    avatarFrame: p.avatarFrame || '',
    lordName: p.lordName || '',
    lordAvatar: p.lordAvatar || '',
    mine: p.id === me.id,
    isHost: !!p.isHost,
    ready: !!p.ready,
    onKick: canKick
      ? () => {
        if (!window.confirm(`确定把「${p.name || p.id}」移出房间吗？`)) return;
        net.send({ t: 'kick-player', playerId: p.id });
      }
      : null,
  });
}

function renderSeats() {
  refs.playerList.replaceChildren();
  const closed = new Set((lobby.closedSeats || []).map((seat) => Number(seat)));
  const assembly = lobby.origin === 'match' || lobby.origin === 'ranked';
  document.querySelector('.lobby-card')?.classList.toggle('is-assembly', assembly);
  const canInvite = !assembly && me.role === 'player' && (lobby.phase === 'lobby' || lobby.phase === 'countdown');
  if (typeof location !== 'undefined' && String(location.pathname || '').startsWith('/m/')) {
    refs.playerList.dataset.seatRows = String(Math.max(1, Math.ceil((lobby.capacity || 1) / 2)));
  }
  for (let seat = 1; seat <= lobby.capacity; seat++) {
    const p = lobby.players.find((x) => x.role === 'player' && Number(x.seat) === seat);
    if (p) {
      refs.playerList.append(roomSeat(p));
      continue;
    }
    refs.playerList.append(createRoomEmptySeat({
      index: seat,
      onInvite: closed.has(seat) || !canInvite ? null : (index) => openRoomFriendInvite(index),
    }));
  }
}

function renderActions() {
  const isPlayer = me.role === 'player';
  const isHost = isPlayer && me.isHost && lobby.playerCreated;
  const assembly = lobby.origin === 'match' || lobby.origin === 'ranked';
  const settingsBtn = document.getElementById('roomSettingsBtn');
  if (settingsBtn && assembly) settingsBtn.hidden = true;
  // 玩家自建房：房主只看开始，准备只给其他玩家。匹配和排位房间全员在房间里选主公，再点准备。
  refs.readyBtn.classList.toggle('hidden', !isPlayer || (!assembly && isHost));
  refs.startGameBtn?.classList.toggle('hidden', assembly || !isHost);

  if (isHost && refs.startGameBtn) {
    const seated = lobby.players.filter((p) => p.role === 'player');
    const others = seated.filter((p) => !p.isHost);
    const othersReady = others.every((p) => p.ready);
    const mineCard = seated.find((p) => p.id === me.id);
    const hostHasLord = !!(mineCard && mineCard.lordName);
    const missingLord = seated.filter((p) => !p.lordName);
    const counting = lobby.phase === 'countdown';
    const playing = lobby.phase === 'playing' || lobby.phase === 'result';
    const canStart = othersReady && hostHasLord && missingLord.length === 0;
    refs.startGameBtn.textContent = playing
      ? '本局进行中'
      : counting
        ? `倒计时 ${Math.max(1, lobby.countdown)} 秒`
        : '开始对局';
    refs.startGameBtn.disabled = playing || counting || !canStart;
    refs.startGameBtn.title = playing
      ? '本局结束回到大厅后可以再开一局'
      : counting
        ? '倒计时已经开始了'
        : !othersReady
          ? '其他在座玩家准备后才能开始'
          : !hostHasLord || missingLord.length
            ? `${(missingLord.length ? missingLord : [mineCard]).map((p) => p.name || p.id).join('、')}还没有选择主公，不能开始对局`
            : '在座玩家都已准备，点击开始倒计时';
  }

  if (!isPlayer) return;
  const mineCard = lobby.players.find((p) => p.id === me.id);
  const noLord = !(mineCard && mineCard.lordName);
  // 对局进行中登录进来的玩家：这一局不参与，等回到大厅再准备
  const waitingNext = lobby.phase === 'playing';
  // 倒计时期间锁定准备：按钮变成倒计时且不可点击
  const counting = lobby.phase === 'countdown';
  const readyBase = waitingNext
    ? '本局进行中'
    : counting
      ? `倒计时 ${Math.max(1, lobby.countdown)} 秒`
      : me.ready
        ? (assembly ? '已准备' : '取消准备')
        : '准备';
  refs.readyBtn.dataset.readyBase = readyBase;
  refs.readyBtn.textContent = readyBase;
  refs.readyBtn.title = noLord && !waitingNext && !counting
    ? '选择主公后才能准备'
    : waitingNext
      ? '这一局已经开始了，回到大厅后可以准备下一局'
      : counting
        ? '倒计时期间不能取消准备'
        : assembly && me.ready
          ? '已准备后不能取消'
          : '';
  refs.readyBtn.disabled = waitingNext || counting || (assembly && me.ready) || (noLord && !me.ready);
  const back = document.getElementById('switchRoomBtn');
  const inRoom = document.getElementById('lobbyBody') && !document.getElementById('lobbyBody').hidden;
  if (back && inRoom) {
    back.hidden = assembly || (!isHost && !!me.ready && (lobby.phase === 'lobby' || counting));
  }
  if (assembly && inRoom) {
    const pageBack = document.getElementById('hallPageBackWrap');
    if (pageBack) pageBack.hidden = true;
  }
}

document.addEventListener('room-lord-local', () => renderLobby());

/** 房间里选好主公后可以准备，准备后可以取消。房主点开始时才锁定自己的主公。 */
export function initLobbyActions() {
  setInterval(paintMatchLordClock, 250);
  let readyLock = false;
  refs.readyBtn.addEventListener('click', async () => {
    if (lobby.phase === 'countdown' || lobby.phase === 'playing' || lobby.phase === 'result') return;
    if (me.ready) {
      if (lobby.origin === 'match' || lobby.origin === 'ranked') return;
      net.send({ t: 'ready', ready: false });
      return;
    }
    if (readyLock) return;
    readyLock = true;
    try {
      const ok = await commitViewedRoomLord();
      if (!ok) return;
      const mineCard = lobby.players.find((p) => p.id === me.id);
      if (!(mineCard && mineCard.lordName)) return;
      net.send({ t: 'ready', ready: true });
    } finally {
      readyLock = false;
    }
  });
  let startLock = false;
  refs.startGameBtn?.addEventListener('click', async () => {
    if (startLock) return;
    startLock = true;
    try {
      const ok = await commitViewedRoomLord();
      if (!ok) return;
      net.send({ t: 'start-room' });
    } finally {
      startLock = false;
    }
  });
  document.getElementById('roomLordSelectBtn')?.addEventListener('click', () => {
    confirmRoomSeatLord();
  });
}
