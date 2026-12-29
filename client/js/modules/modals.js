/**
 * 弹窗：房间已满提示
 * 单独成文件，后续其它提示类弹窗也放这里。
 */

import { hasEnteredGame } from './state.js';
import { pushInGameToast } from './gameToast.js';

/** 对局里的操作弹窗只盖在地图上，让开顶部游戏操作区和右侧已经打开的面板。 */
export function mountMapModal(mask) {
  if (!mask) return;
  mask.classList.add('map-modal-mask');
  const viewport = document.querySelector('.game-viewport');
  const panel = viewport
    ? [...viewport.querySelectorAll('.player-panel')].find((el) => !el.classList.contains('hidden'))
    : null;
  mask.style.right = panel ? `${panel.offsetWidth}px` : '';
  (viewport || document.body).append(mask);
}

/** 房间已满的提示弹窗：确认后由调用方决定回到选房页 */
/** 结算界面：回到房间前先从画面上拿掉，避免盖住房间。 */
export function hideRoundResultPanel() {
  const box = document.getElementById('roundResult');
  if (!box) return;
  box.classList.add('hidden');
  box.setAttribute('aria-hidden', 'true');
}

/** 离开对局时清理只属于上一局的弹窗，避免遮住房间大厅。 */
export function closeRoundModals() {
  hideRoundResultPanel();
  closeCityAssignment();
  document.getElementById('vassalMask')?.remove();
  document.getElementById('genderChoiceMask')?.remove();
  const child = document.getElementById('npcChildStage');
  if (child) {
    child.classList.add('hidden');
    child.setAttribute('aria-hidden', 'true');
  }
}

let roomFullAction = null;

/** 城池分配弹窗自动关闭前留给玩家看主城的秒数。 */
const CITY_ASSIGNMENT_COUNTDOWN_SECONDS = 5;
let cityAssignmentTimer = null;

function stopCityAssignmentCountdown() {
  if (cityAssignmentTimer) clearInterval(cityAssignmentTimer);
  cityAssignmentTimer = null;
}

/**
 * 进入对局后的城池分配提示：只展示开局分配的主城；副城是后续占领的城池，不在此弹窗列出。
 * 按钮为「确定」加倒计时，到点自动关闭；点按钮也会立刻关掉。
 */
export function closeCityAssignment() {
  stopCityAssignmentCountdown();
  const mask = document.getElementById('cityAssignmentMask');
  if (!mask) return;
  mask.remove();
  document.dispatchEvent(new CustomEvent('rts-city-assignment-closed'));
}

export function showCityAssignment(cities = []) {
  closeCityAssignment();
  const list = Array.isArray(cities) ? cities : [];
  if (!list.length) return;

  const mask = document.createElement('div');
  mask.id = 'cityAssignmentMask';
  mask.className = 'modal-mask';

  const card = document.createElement('div');
  card.className = 'modal-card city-assignment-card';

  const title = document.createElement('h2');
  title.textContent = '城池分配';

  const desc = document.createElement('p');
  desc.textContent = '你已进入对局，以下是你开局分配的主城。';

  const rows = document.createElement('div');
  rows.className = 'city-assignment-list';
  list.forEach((city, index) => {
    const row = document.createElement('div');
    row.className = 'city-assignment-row';

    const swatch = document.createElement('span');
    swatch.className = 'city-assignment-color';
    swatch.style.background = city.color || 'transparent';

    const info = document.createElement('span');
    info.className = 'city-assignment-info';

    const name = document.createElement('strong');
    name.textContent = city.name || city.id || '未命名城池';

    const meta = document.createElement('span');
    meta.textContent = `${index === 0 ? '主城' : '领地'} · ${Number(city.level) || 1} 级`;

    info.append(name, meta);
    row.append(swatch, info);
    rows.append(row);
  });

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.className = 'primary';
  const deadline = Date.now() + CITY_ASSIGNMENT_COUNTDOWN_SECONDS * 1000;
  const paintCountdown = () => {
    const remain = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    ok.textContent = remain > 0 ? `确定 ${remain}s` : '确定';
    if (remain <= 0) closeCityAssignment();
  };
  paintCountdown();
  ok.addEventListener('click', () => {
    closeCityAssignment();
  });
  actions.append(ok);

  card.append(title, desc);
  if (list.length) card.append(rows);
  card.append(actions);
  mask.append(card);
  (document.getElementById('mobileSafe') || document.body).append(mask);
  cityAssignmentTimer = setInterval(() => {
    if (!document.getElementById('cityAssignmentMask')) {
      stopCityAssignmentCountdown();
      return;
    }
    paintCountdown();
  }, 200);
}

let roomDestroyedAction = null;

/**
 * 管理后台删除房间：房间与对局被立即销毁，玩家点「确定」后再回大厅重新选房。
 * 保留当前画面并盖一层提示，避免玩家还没看清就被直接切走。
 */
export function showRoomDestroyed(onClose = null, message = '') {
  closeRoundModals();
  closeRoomFull();
  closeHegemonySolo();
  closeReconnectPrompt();
  document.getElementById('roomDestroyedMask')?.remove();
  roomDestroyedAction = onClose || null;

  const mask = document.createElement('div');
  mask.id = 'roomDestroyedMask';
  mask.className = 'modal-mask';
  mask.setAttribute('role', 'dialog');
  mask.setAttribute('aria-modal', 'true');

  const card = document.createElement('div');
  card.className = 'modal-card';

  const title = document.createElement('h2');
  title.textContent = '房间已解散';

  const desc = document.createElement('p');
  desc.textContent = message || '该房间已被管理员删除解散，房间内玩家均已退出；如正在对局，本局也已结束。点击「确定」返回游戏大厅重新选择房间。';

  const actions = document.createElement('div');
  actions.className = 'modal-actions';

  const ok = document.createElement('button');
  ok.type = 'button';
  ok.className = 'primary';
  ok.textContent = '确定';
  ok.addEventListener('click', () => {
    const action = roomDestroyedAction;
    roomDestroyedAction = null;
    mask.remove();
    if (action) action();
  });

  actions.append(ok);
  card.append(title, desc, actions);
  mask.append(card);
  document.body.append(mask);
  ok.focus();
}

export function closeRoomDestroyed() {
  document.getElementById('roomDestroyedMask')?.remove();
  roomDestroyedAction = null;
}

const IDLE_ROOM_CLOSED_TEXT = '房间内长时间无玩家操作，房间已关闭';

/** 长时间无操作被送回游戏大厅时，用弹窗把原因留在画面上，点确定后才收起。 */
export function showIdleRoomClosed(message = '') {
  document.getElementById('idleRoomClosedMask')?.remove();
  const mask = document.createElement('div');
  mask.id = 'idleRoomClosedMask';
  mask.className = 'modal-mask';
  mask.setAttribute('role', 'dialog');
  mask.setAttribute('aria-modal', 'true');
  mask.setAttribute('aria-labelledby', 'idleRoomClosedTitle');

  const card = document.createElement('div');
  card.className = 'modal-card';

  const title = document.createElement('h2');
  title.id = 'idleRoomClosedTitle';
  title.textContent = '房间已关闭';

  const desc = document.createElement('p');
  desc.textContent = message || IDLE_ROOM_CLOSED_TEXT;

  const actions = document.createElement('div');
  actions.className = 'modal-actions';

  const ok = document.createElement('button');
  ok.type = 'button';
  ok.className = 'primary';
  ok.textContent = '确定';
  ok.addEventListener('click', () => mask.remove());

  actions.append(ok);
  card.append(title, desc, actions);
  mask.append(card);
  document.body.append(mask);
  ok.focus();
}

document.addEventListener('hall-dismiss-popups', () => {
  document.getElementById('idleRoomClosedMask')?.remove();
});

export function showRoomFull(overflow = false, onClose = null) {
  if (onClose) roomFullAction = onClose;
  const existing = document.getElementById('roomFullMask');
  if (existing) return;

  const mask = document.createElement('div');
  mask.id = 'roomFullMask';
  mask.className = 'modal-mask room-modal-mask';

  const card = document.createElement('div');
  card.className = 'modal-card';

  const title = document.createElement('h2');
  title.textContent = overflow ? '已进入候补' : '房间已满';

  const desc = document.createElement('p');
  desc.textContent = overflow
    ? '座位已经坐满，你已经排进候补名单。'
    : '房间座位已满，本房间没有候补队列，请选择其他房间进入。';

  const actions = document.createElement('div');
  actions.className = 'modal-actions';

  const ok = document.createElement('button');
  ok.type = 'button';
  ok.className = 'primary';
  ok.textContent = '确定';
  ok.addEventListener('click', () => {
    mask.remove();
    const action = roomFullAction;
    roomFullAction = null;
    if (action) action();
  });

  actions.append(ok);
  card.append(title, desc, actions);
  mask.append(card);
  // 只覆盖右侧房间内容区，不压住左侧聊天栏
  const host = document.querySelector('.game-col') || document.body;
  host.append(mask);
}

/** 补位成为正式玩家后，关掉可能还开着的满员提示 */
export function closeRoomFull() {
  document.getElementById('roomFullMask')?.remove();
}

let hegemonySoloActions = null;

/**
 * 争霸模式只剩一人：弹出「继续争霸 / 登基」选择。
 * 两个按钮都必须给服务端回包：继续争霸继续游戏，登基直接进入结算。
 */
export function showHegemonySolo(actions = {}) {
  closeHegemonySolo();
  hegemonySoloActions = actions;
  const mask = document.createElement('div');
  mask.id = 'hegemonySoloMask';
  mask.className = 'modal-mask room-modal-mask';

  const card = document.createElement('div');
  card.className = 'modal-card';

  const title = document.createElement('h2');
  title.textContent = '只剩你一位玩家';

  const desc = document.createElement('p');
  desc.textContent =
    '房间内其他玩家已退出。你可以继续争霸，继续游戏直到占领全部最高等级城池；也可以选择登基，立即结束本局并进入结算。';

  const actionsRow = document.createElement('div');
  actionsRow.className = 'modal-actions';

  const continueBtn = document.createElement('button');
  continueBtn.type = 'button';
  continueBtn.className = 'ghost';
  continueBtn.textContent = '继续争霸';
  continueBtn.addEventListener('click', () => {
    const act = hegemonySoloActions;
    mask.remove();
    hegemonySoloActions = null;
    if (act && act.onContinue) act.onContinue();
  });

  const enthroneBtn = document.createElement('button');
  enthroneBtn.type = 'button';
  enthroneBtn.className = 'primary';
  enthroneBtn.textContent = '登基';
  enthroneBtn.addEventListener('click', () => {
    const act = hegemonySoloActions;
    mask.remove();
    hegemonySoloActions = null;
    if (act && act.onEnthrone) act.onEnthrone();
  });

  actionsRow.append(continueBtn, enthroneBtn);
  card.append(title, desc, actionsRow);
  mask.append(card);
  const host = document.querySelector('.game-col') || document.body;
  host.append(mask);
}

export function closeHegemonySolo() {
  document.getElementById('hegemonySoloMask')?.remove();
  hegemonySoloActions = null;
}

let reconnectActions = null;

/**
 * 登录后检测到「掉线未归」的对局。
 * 只能二选一：进入房间（回到对局），或退出本局（放弃席位后才回到游戏大厅）。
 * 不能点外面或按 Esc 关掉弹窗留在大厅。
 */
export function showReconnectPrompt(info = {}, actions = {}) {
  closeReconnectPrompt();
  reconnectActions = actions || {};
  const room = info || {};
  const roomName = room.roomName || room.roomId || '原房间';
  const round = Number(room.round) || 0;
  const seat = Number(room.seat) || 0;

  const mask = document.createElement('div');
  mask.id = 'reconnectMask';
  mask.className = 'modal-mask room-modal-mask';
  mask.setAttribute('role', 'dialog');
  mask.setAttribute('aria-modal', 'true');

  const card = document.createElement('div');
  card.className = 'modal-card';

  const title = document.createElement('h2');
  title.textContent = '检测到断线重连';

  const desc = document.createElement('p');
  const waiting = room.phase === 'lobby' || room.phase === 'countdown';
  const state = room.phase === 'result' ? '这一局已结算' : room.phase === 'countdown' ? '倒计时还在进行' : '这一局仍在进行';
  desc.textContent = waiting
    ? `你在房间「${roomName}」中刷新或掉线${seat ? `，座位 #${seat} 仍为你保留` : ''}。对局还没开始。请进入房间继续，或离开房间。`
    : `你在房间「${roomName}」${round ? `第 ${round} 局` : '的对局'}中掉线${
      seat ? `，座位 #${seat} 仍为你保留` : '，席位仍为你保留'
    }。${state}。请进入房间继续，或退出本局。退出后不能再进入这一局。`;

  const status = document.createElement('p');
  status.className = 'reconnect-status';
  status.hidden = true;

  const actionsRow = document.createElement('div');
  actionsRow.className = 'modal-actions reconnect-actions';

  const closePrompt = () => {
    mask.remove();
    reconnectActions = null;
  };

  const enterBtn = document.createElement('button');
  enterBtn.type = 'button';
  enterBtn.className = 'primary';
  enterBtn.dataset.reconnect = 'enter';
  enterBtn.textContent = '进入房间';

  const exitBtn = document.createElement('button');
  exitBtn.type = 'button';
  exitBtn.className = 'ghost';
  exitBtn.dataset.reconnect = 'exit';
  const exitLabel = waiting ? '离开房间' : '退出本局';
  exitBtn.textContent = exitLabel;
  exitBtn.addEventListener('click', async () => {
    if (exitBtn.disabled) return;
    const act = reconnectActions;
    exitBtn.disabled = true;
    enterBtn.disabled = true;
    exitBtn.textContent = '退出中…';
    status.hidden = false;
    status.textContent = waiting ? '正在离开房间…' : '正在退出本局…';
    let result = false;
    try {
      result = act && act.onExit ? await act.onExit(room) : '退出本局没有接上';
    } catch (err) {
      result = (err && err.message) || '退出本局失败';
    }
    if (!document.body.contains(mask)) return;
    if (result === true) {
      closePrompt();
      return;
    }
    exitBtn.disabled = false;
    enterBtn.disabled = false;
    exitBtn.textContent = exitLabel;
    status.hidden = false;
    status.textContent = typeof result === 'string' && result ? result : '退出本局失败，请再试一次';
  });

  enterBtn.addEventListener('click', () => {
    if (enterBtn.disabled) return;
    const act = reconnectActions;
    closePrompt();
    if (act && act.onEnter) act.onEnter(room);
  });

  actionsRow.append(exitBtn, enterBtn);
  card.append(title, desc, status, actionsRow);
  mask.append(card);
  // 只覆盖右侧房间内容区，不压住左侧聊天栏（与满员提示一致）
  const host = document.querySelector('.game-col') || document.body;
  host.append(mask);
  enterBtn.focus();
}

export function closeReconnectPrompt() {
  document.getElementById('reconnectMask')?.remove();
  reconnectActions = null;
}

/** 匹配组队页掉线后：只能进入组队，或退出匹配。 */
export function showMatchReconnectPrompt(info = {}, actions = {}) {
  closeReconnectPrompt();
  const ranked = info.mode === 'ranked';
  const mask = document.createElement('div');
  mask.id = 'reconnectMask';
  mask.className = 'modal-mask room-modal-mask';
  mask.setAttribute('role', 'dialog');
  mask.setAttribute('aria-modal', 'true');
  const card = document.createElement('div');
  card.className = 'modal-card';
  const title = document.createElement('h2');
  title.textContent = ranked ? '排位组队' : '匹配组队';
  const desc = document.createElement('p');
  desc.textContent = ranked
    ? '你正在排位组队中掉线。可以进入排位组队，或退出排位。'
    : '你正在匹配组队中掉线。可以进入匹配组队，或退出匹配。';
  const actionsRow = document.createElement('div');
  actionsRow.className = 'modal-actions reconnect-actions';
  const exitBtn = document.createElement('button');
  exitBtn.type = 'button';
  exitBtn.className = 'ghost';
  exitBtn.textContent = ranked ? '退出排位' : '退出匹配';
  const enterBtn = document.createElement('button');
  enterBtn.type = 'button';
  enterBtn.className = 'primary';
  enterBtn.textContent = ranked ? '进入排位组队' : '进入匹配组队';
  exitBtn.addEventListener('click', async () => {
    exitBtn.disabled = true;
    enterBtn.disabled = true;
    if (actions.onExit) await actions.onExit();
    mask.remove();
  });
  enterBtn.addEventListener('click', () => {
    mask.remove();
    if (actions.onEnter) actions.onEnter();
  });
  actionsRow.append(exitBtn, enterBtn);
  card.append(title, desc, actionsRow);
  mask.append(card);
  const host = document.querySelector('.game-col') || document.body;
  host.append(mask);
  enterBtn.focus();
}

let gameToastTimer = null;

/** 管理弹窗表头右侧的结果提示。成功为绿色，失败为红色。 */
export function manageModalNote() {
  const note = document.createElement('span');
  note.className = 'manage-modal-note';
  note.dataset.manageNote = '';
  note.hidden = true;
  return note;
}

export function setManageModalNote(root, text, ok = true) {
  const note = root && root.querySelector('[data-manage-note]');
  if (!note) return;
  const value = String(text || '');
  note.textContent = value;
  note.hidden = !value;
  note.classList.toggle('is-fail', !!value && ok === false);
  note.classList.toggle('is-ok', !!value && ok !== false);
}

/** 游戏内轻提示。对局中新的从下面出现，旧的向上让，最多同时 3 条。 */
export function showGameToast(text, tone = '', category = '') {
  if (hasEnteredGame()) {
    pushInGameToast(text, tone, category);
    return;
  }
  let el = document.getElementById('gameToast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'gameToast';
    el.className = 'game-toast';
    el.setAttribute('role', 'status');
    document.body.append(el);
  }
  el.textContent = String(text || '');
  el.classList.toggle('danger', tone === 'danger');
  el.classList.toggle('warn', tone === 'warn');
  el.classList.toggle('good', tone === 'good');
  el.classList.add('show');
  clearTimeout(gameToastTimer);
  gameToastTimer = setTimeout(() => el.classList.remove('show'), tone === 'danger' ? 4200 : 2600);
}
