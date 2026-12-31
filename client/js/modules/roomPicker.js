/**
 * 选房：进入大厅先判定是不是断线重连，再拉取后台创建的房间列表。
 *   - 断线重连（服务端确认这个账号还有掉线未归的对局）：弹窗问玩家是否回到那个房间
 *   - 不是断线重连：进游戏大厅（房间列表），绝不凭客户端记住的房间号直接进房
 * 未选房时不建立 WebSocket 连接；选房/确认重连后才连（连接地址带 room 参数）。
 */

import { net } from '../net.js';
import { clearSystemChannel, dismissHallPopups, listFriends, renderPmTargets, restoreLordBubbles, syncChatZone, toggleFriendRail } from './chat.js';
import { clearRoundTasks } from './playerPanel.js';
import { showGameToast, showReconnectPrompt } from './modals.js';
import { closeProfile } from './profilePanel.js';
import { fitRadius, hexMetrics, hexPath } from '../hex.js';
import { canvasPaintDpr, canvasViewWidth } from '../canvasPaintDpr.js';
import { canvasMaxSide, clampCanvasSize, IOS_CANVAS_MAX_PIXELS } from '../canvasBudget.js';
import { offerMatchReconnect } from './matchmaking.js';
import { avatarElement } from './avatar.js';
import { lobby, me, reconnectExit, rejoinLoad, tileCodeAt, tileIndexOfCode } from './state.js';
import { holdMatchLoad } from './matchLoad.js';
import { finishHallBootLoad, startHallBootLoad } from './hallBootLoad.js';
import { incomingInviteBlock } from './inviteGuard.js';
import { dropInvitesWhere, holdInvite, releaseInvite } from './inviteStack.js';
import { bindRoomLordChrome, closeRoomGeneralBoard, closeRoomLordScreen, initGenerals, openRoomLordScreen, roomLordIsOpen, roomLordOriginOf, setHallHomeStage, setHallPageTitle, showHallHome, takeRoomLordBack } from './generals.js';
import { initGuidePage } from './guidePage.js';

let keepPartyPage = false;
let timer = null;

export function holdMatchPartyPage() {
  keepPartyPage = true;
}

let notice = '';
let roomPage = 0;
let roomCatalog = [];
const ROOM_PAGE_SIZE = 15;
let pickingGeneral = false;
let gameRoomRevealed = false;
let lordRemainUntil = 0;
let lordCountdownTimer = null;
const ROOM_PICKER_TIP = '可以直接加入管理后台创建的房间；也可以自己创建房间，由你当房主选择人数、规则和地图。';

function el(id) {
  return document.getElementById(id);
}

function resetRoomGeneralPick() {
  pickingGeneral = false;
  clearMatchLordCountdown();
  const page = el('generalPage');
  if (page) {
    page.classList.remove('match-lord');
    page.classList.remove('room-lord-manual');
  }
  const players = el('matchLordPlayers');
  if (players) players.hidden = true;
  const detail = el('matchLordDetail');
  if (detail) detail.hidden = true;
  const btn = el('pickGeneralBtn');
  if (btn) {
    btn.hidden = false;
    btn.textContent = '选择主公';
  }
  const confirm = el('lordPickNav');
  if (confirm) confirm.hidden = true;
  setHallPageTitle('');
  closeRoomGeneralBoard();
}

function setLobbyBodyVisible(visible) {
  resetRoomGeneralPick();
  const body = el('lobbyBody');
  if (body) body.hidden = !visible;
  const switchBtn = el('switchRoomBtn');
  const assembly = lobby.origin === 'match' || lobby.origin === 'ranked';
  if (switchBtn) switchBtn.hidden = !visible || assembly;
  if (assembly && visible) {
    const pageBack = el('hallPageBackWrap');
    if (pageBack) pageBack.hidden = true;
  }
  const seatActions = el('roomSeatActions');
  if (seatActions) seatActions.hidden = !visible;
  const settingsBtn = el('roomSettingsBtn');
  if (settingsBtn) settingsBtn.hidden = !visible;
  document.querySelector('.lobby-card')?.classList.toggle('is-game-room', !!visible);
  if (!visible) document.querySelector('.lobby-card')?.classList.remove('is-assembly');
  if (visible) setRoomNavVisible(false);
  // 选房时不显示上一间房的人数，避免和「选择房间」区混淆
  const count = el('lobbyCount');
  if (count) count.hidden = !visible;
  // 进入房间后标题栏隐藏头像和昵称；回选房页再显示
  const profile = el('lobbyHeadProfile');
  if (profile) profile.hidden = visible;
}

function hideHallPages() {
  for (const id of ['shopPage', 'stargazePage', 'generalPage', 'bagPage', 'guidePage', 'settingsPage', 'profilePage', 'workshopPage', 'rankedPage', 'matchPage', 'createRoomPage']) {
    const node = el(id);
    if (node) node.hidden = true;
  }
}

function createRoomPageOpen() {
  const page = el('createRoomPage');
  return !!(page && !page.hidden);
}

function hidePicker() {
  setHallHomeStage(false);
  hideHallPages();
  const box = el('roomPicker');
  const leavingHall = !!(box && !box.hidden);
  if (box) box.hidden = true;
  document.querySelector('.lobby-card')?.classList.remove('is-match-party');
  setLobbyBodyVisible(!rejoinLoad.pending);
  if (rejoinLoad.pending) el('lobby')?.classList.add('hidden');
  closeProfile();
  if (leavingHall) dismissHallPopups();
  if (timer) clearInterval(timer);
  timer = null;
}

/** 登录后的判定阶段：只显示「选择房间」区，不拉列表，避免重连判定期间先闪一下房间卡片 */
function setRoomNavVisible(visible) {
  const roomNav = el('roomNavActions');
  if (roomNav) roomNav.hidden = !visible;
  const foot = el('roomCatalogFoot');
  if (foot) foot.hidden = !visible;
  const pager = el('roomCatalogPager');
  if (pager && !visible) pager.hidden = true;
  document.querySelector('.lobby-card')?.classList.toggle('is-room-catalog', !!visible);
}

function hideRoomCatalog() {
  const list = el('roomList');
  if (list) list.hidden = true;
  setRoomNavVisible(false);
  if (timer) clearInterval(timer);
  timer = null;
}

function showCampaignModes() {
  setHallHomeStage(false);
  const menu = el('hallMenu');
  if (menu) menu.hidden = false;
  const hint = el('roomPickerHint');
  if (hint) hint.hidden = true;
  setHallPageTitle('征战');
}

function showRoomCatalog() {
  closeRoomInvite();
  closeCreateRoom();
  setHallHomeStage(false);
  const menu = el('hallMenu');
  if (menu) menu.hidden = true;
  const bar = el('hallBar');
  if (bar) bar.hidden = true;
  setHallPageTitle('房间');
  roomPage = 0;
  const hint = el('roomPickerHint');
  if (hint) hint.hidden = true;
  const list = el('roomList');
  if (list) list.hidden = false;
  setRoomNavVisible(true);
  loadRooms();
  if (timer) clearInterval(timer);
  timer = setInterval(loadRooms, 3000);
}

function showChecking() {
  const box = el('roomPicker');
  if (box) box.hidden = false;
  setLobbyBodyVisible(false);
  notice = '';
  const hint = el('roomPickerHint');
  if (hint) {
    hint.textContent = '正在检查登录状态…';
    hint.hidden = !!el('hallBootLoad');
  }
  const list = el('roomList');
  if (list) {
    list.hidden = true;
    list.innerHTML = '';
  }
  if (timer) clearInterval(timer);
  timer = null;
}

/**
 * 问服务端：这个账号是不是还有掉线未归的对局。
 * 只看服务端权威数据（本局参与者表），客户端记住的房间号不作数。
 */
async function fetchReconnectInfo() {
  if (!net.token) return null;
  try {
    const res = await fetch(`/api/reconnect?token=${encodeURIComponent(net.token)}`, { cache: 'no-store' });
    if (!res.ok) return null;
    const data = await res.json();
    const info = data && data.ok ? data.reconnect : null;
    return info && info.roomId ? info : null;
  } catch (err) {
    console.warn('[rooms] 断线重连判定失败', err);
    return null;
  }
}

export function showMatchLordScreen() {
  revealGameRoom();
}

function hideMatchLordReturn() {
  const back = el('hallPageBackWrap');
  if (back) back.hidden = true;
  const switchBtn = el('switchRoomBtn');
  if (switchBtn) switchBtn.hidden = true;
  const pick = el('pickGeneralBtn');
  if (pick) pick.hidden = true;
}

function paintMatchLordReady() {
  const ready = el('readyBtn');
  const page = el('generalPage');
  const onLord = page && !page.hidden && page.classList.contains('match-lord');
  if (!onLord) return;
  hideMatchLordReturn();
  if (ready) ready.textContent = ready.dataset.readyBase || '准备';
}

export function setMatchLordCountdown(remainMs) {
  const remain = Math.max(0, Number(remainMs) || 0);
  lordRemainUntil = Date.now() + remain;
  paintMatchLordReady();
  if (lordCountdownTimer) clearInterval(lordCountdownTimer);
  lordCountdownTimer = setInterval(paintMatchLordReady, 250);
}

function clearMatchLordCountdown() {
  lordRemainUntil = 0;
  if (lordCountdownTimer) clearInterval(lordCountdownTimer);
  lordCountdownTimer = null;
}

export function renderMatchLordPlayers() {
  const list = el('matchLordPlayers');
  const page = el('generalPage');
  if (!list || !page || page.hidden || !page.classList.contains('match-lord')) return;
  const players = (lobby.players || [])
    .filter((player) => player && player.role === 'player')
    .sort((a, b) => (Number(a.seat) || 0) - (Number(b.seat) || 0));
  list.replaceChildren();
  for (const player of players) {
    const item = document.createElement('li');
    item.className = 'match-lord-player';
    item.dataset.playerId = player.id || '';
    const portrait = document.createElement('span');
    portrait.className = 'match-lord-portrait';
    const name = document.createElement('span');
    name.className = 'match-lord-name';
    name.textContent = player.name || player.id || '玩家';
    const ready = document.createElement('span');
    ready.className = `match-lord-ready${player.ready ? ' is-on' : ''}`;
    ready.textContent = player.ready ? '已准备' : '未准备';
    portrait.append(avatarElement(player, 'match-lord-avatar'), ready);
    item.append(portrait, name);
    list.append(item);
  }
  restoreLordBubbles(list);
}

function hideMatchLordScreen() {
  if (!pickingGeneral) return;
  pickingGeneral = false;
  clearMatchLordCountdown();
  const page = el('generalPage');
  if (page) {
    page.classList.remove('match-lord');
    page.classList.remove('room-lord-manual');
  }
  const players = el('matchLordPlayers');
  if (players) players.hidden = true;
  const detail = el('matchLordDetail');
  if (detail) detail.hidden = true;
  const picker = el('roomPicker');
  const body = el('lobbyBody');
  const btn = el('pickGeneralBtn');
  const seatActions = el('roomSeatActions');
  const nav = el('lordPickNav');
  if (picker) picker.hidden = true;
  if (body) body.hidden = false;
  if (seatActions) seatActions.hidden = false;
  if (nav) nav.hidden = true;
  if (btn) {
    btn.hidden = false;
    btn.textContent = '选择主公';
  }
  const back = el('switchRoomBtn');
  const assembly = lobby.origin === 'match' || lobby.origin === 'ranked';
  if (back) back.hidden = assembly;
  setHallPageTitle('');
  closeRoomGeneralBoard();
}

/** 进入某个房间（选房卡片 / 确认重连都用这里，保证路径一致） */
export function enterRoom(room) {
  closeRoomInvite();
  const id = String((room && (room.roomId || room.id)) || '');
  if (!id) return;
  const assembly = room.origin === 'match' || room.origin === 'ranked';
  const carried = room.mode === 'match' || room.mode === 'ranked';
  net.setRoom(id);
  lobby.origin = assembly ? room.origin : (carried ? room.mode : '');
  lobby.roomName = room.roomName || room.name || lobby.roomName || '';
  lobby.roomCode = room.roomCode || room.code || lobby.roomCode || '';
  if (assembly) {
    net.connect();
    return;
  }
  hidePicker();
  if (room.roomName || room.name) setCurrentRoomName(room.roomName || room.name, room.roomCode || room.code);
  const status = el('statusText') || el('connStatus');
  if (status) status.textContent = `正在进入「${room.roomName || room.name || id}」…`;
  net.connect();
}

/** 重连进对局时房间内容被藏起。预加载结束或结算回房后，仍在房间里就把房间内容露出来。 */
export function restoreRoomLobby() {
  if (!net.roomId || rejoinLoad.pending) return;
  const picker = el('roomPicker');
  if (picker && !picker.hidden) return;
  const body = el('lobbyBody');
  if (body && !body.hidden) return;
  hidePicker();
  if (lobby.roomName || lobby.roomCode) setCurrentRoomName(lobby.roomName, lobby.roomCode);
}

/** 匹配或排位已经由服务器开出正式房间。留在房间里选主公，不打开选择主公页。 */
export function revealGameRoom() {
  const lordWasOpen = roomLordIsOpen();
  if (lordWasOpen) closeRoomLordScreen();
  closeRoomGeneralBoard();
  const body = el('lobbyBody');
  const roomVisible = !!(body && !body.hidden && el('roomPicker')?.hidden);
  if (gameRoomRevealed && roomVisible && !lordWasOpen) return;
  gameRoomRevealed = true;
  hidePicker();
  if (lobby.roomName || lobby.roomCode) setCurrentRoomName(lobby.roomName, lobby.roomCode);
}

function showPicker(message) {
  closeRoomInvite();
  gameRoomRevealed = false;
  const box = el('roomPicker');
  if (box) box.hidden = false;
  setLobbyBodyVisible(false);
  setCurrentRoomName('');
  notice = message || '';
  hideRoomCatalog();
  showHallHome();
  const hint = el('roomPickerHint');
  if (hint) hint.textContent = notice;
  const homeHint = el('hallHomeHint');
  if (homeHint) {
    homeHint.textContent = notice;
    homeHint.hidden = !notice;
  }
  if (timer) clearInterval(timer);
  timer = null;
  clearSystemChannel();
  clearRoundTasks();
  renderPmTargets();
  if (!net.roomId) net.connect();
}

function roomModeLabel(room) {
  return room.modeName || (room.mode === 'hegemony' ? '争霸模式' : '无尽模式');
}

function roomPickCard(room) {
  const card = document.createElement('li');
  const seated = Number(room.seated || 0);
  const capacity = Number(room.capacity || 0);
  const full = seated + Number(room.closed || 0) >= capacity;
  const locked = room.phase === 'playing' || room.phase === 'result';
  card.className = `room-pick-card${full ? ' full' : ''}`;
  card.dataset.room = room.id;

  const name = document.createElement('strong');
  name.className = 'room-pick-name';
  name.textContent = room.name || room.id;

  const count = document.createElement('span');
  count.className = 'room-pick-count';
  count.textContent = `${seated}/${capacity}`;

  const mode = document.createElement('p');
  mode.className = 'room-pick-mode';
  mode.textContent = roomModeLabel(room);

  const code = document.createElement('span');
  code.className = 'room-pick-code';
  const roomCode = String(room.code || room.roomCode || '').trim();
  code.textContent = roomCode ? `房间号：${roomCode}` : '房间号：—';

  const go = document.createElement('button');
  go.type = 'button';
  go.className = 'room-pick-enter';
  go.textContent = full ? '已满' : locked ? '对局中' : '进入';
  go.disabled = full || locked;
  go.addEventListener('click', () => {
    if (document.getElementById('reconnectMask')) return;
    if (full || locked) {
      showGameToast(locked ? '正在对局，无法加入' : '人数已满，无法加入', 'danger');
      return;
    }
    enterRoom(room);
  });

  card.append(name, count, mode, code, go);
  return card;
}

function paintRoomCatalog() {
  const list = el('roomList');
  if (!list) return;
  const pages = Math.max(1, Math.ceil(roomCatalog.length / ROOM_PAGE_SIZE));
  if (roomPage > pages - 1) roomPage = pages - 1;
  if (roomPage < 0) roomPage = 0;
  const start = roomPage * ROOM_PAGE_SIZE;
  const slice = roomCatalog.slice(start, start + ROOM_PAGE_SIZE);
  list.replaceChildren();
  if (!roomCatalog.length) {
    const empty = document.createElement('li');
    empty.className = 'room-pick-empty';
    empty.textContent = '还没有房间，可以点「创建房间」自己开一间';
    list.appendChild(empty);
  } else {
    for (const room of slice) list.appendChild(roomPickCard(room));
  }
  const prev = el('roomPrevBtn');
  const next = el('roomNextBtn');
  if (prev) prev.disabled = roomPage <= 0;
  if (next) next.disabled = roomPage >= pages - 1;
  const label = el('roomPageLabel');
  if (label) label.textContent = `${roomPage + 1} / ${pages}`;
  const pager = el('roomCatalogPager');
  const listVisible = !list.hidden;
  if (pager) pager.hidden = !listVisible || !(roomCatalog.length > ROOM_PAGE_SIZE);
}

async function loadRooms() {
  const list = el('roomList');
  if (!list) return;
  try {
    const res = await fetch('/api/rooms', { cache: 'no-store' });
    const data = await res.json();
    roomCatalog = Array.isArray(data.rooms) ? data.rooms : [];
    paintRoomCatalog();
  } catch (err) {
    console.warn('[rooms] 拉取房间列表失败', err);
  }
}

function setPickerChrome() {
  const title = el('roomPickerTitle');
  const tip = el('roomPickerTip');
  if (title) title.textContent = '选择房间';
  if (tip) tip.textContent = ROOM_PICKER_TIP;
}

/** 房间页眉写成「房间·房间名」，并显示 5 位房间号。游戏大厅不显示标题，改显示顶栏按钮。 */
export function setCurrentRoomName(name, code) {
  const title = el('lobbyTitle');
  const roomName = String(name || '').trim();
  if (title) {
    title.hidden = !roomName;
    const mode = lobby.config && lobby.config.roomModeName;
    title.textContent = roomName ? (mode ? `${mode} ${roomName}` : roomName) : '';
  }
  const bar = el('hallBar');
  if (bar) bar.hidden = !!roomName;
  if (roomName) setHallPageTitle('');
  const tag = el('lobbyRoomName');
  const roomCode = String(code || '').trim();
  if (tag) tag.textContent = /^\d{5}$/.test(roomCode) ? `房间号 ${roomCode}` : '';
}

/* ------------------------------------------------------------------ */
/* 玩家自建房间：人数 / 模式 / 规则（规则里带着地图）                   */
/* ------------------------------------------------------------------ */

let createRoomBusy = false;
let createRoomRules = { default: { kind: 'default', id: '', name: '默认规则' }, mine: [], favorites: [] };
let createRoomMaps = { official: [], mine: [], favorites: [] };
let createRoomDefaultMapId = '';
let createRoomDefaultPlayerCount = 6;
let createRoomOwned = null;
let createRoomBetaAccess = false;
let createRoomDefaultReady = false;
let createRoomDefaultRuleId = '';

const CREATE_ROOM_CITY_COLORS = [
  '#6e64d8', '#4b9e6b', '#c76060', '#4f91c2', '#b18a42',
  '#855fb8', '#3f8f8b', '#b76b45', '#6b8e4e', '#9b547a',
];
const CREATE_ROOM_TERRAIN_COLORS = {
  r: '#27251f',
  g: '#1c3528',
  s: '#3d3523',
  w: '#143247',
  '.': '',
};

function createRoomCapacity() {
  const capInput = el('createRoomCapacity');
  return Math.max(1, Math.min(12, Math.round(Number(capInput && capInput.value) || 6)));
}

function nudgeCreateRoomCapacity(delta) {
  const input = el('createRoomCapacity');
  if (!input) return;
  input.value = String(Math.max(1, Math.min(12, createRoomCapacity() + delta)));
  renderCreateRoomRules();
}

function createRoomMapLimit(map) {
  return Math.max(0, Math.min(12, Math.round(Number(map && map.levelOne) || 0)));
}

function selectedCreateRoomMap() {
  const sel = el('createRoomMap');
  const value = sel ? String(sel.value || '') : '';
  const split = value.indexOf(':');
  if (split < 0) return null;
  const kind = value.slice(0, split);
  const id = value.slice(split + 1);
  const group = kind === 'official' ? createRoomMaps.official : kind === 'draft' ? createRoomMaps.mine : kind === 'favorite' ? createRoomMaps.favorites : [];
  const map = (group || []).find((item) => String(item.id) === id) || null;
  return map ? { kind, id, map } : null;
}

function parseRuleChoice(value) {
  const text = String(value || '');
  const split = text.indexOf(':');
  if (split < 0) return { kind: 'default', id: '' };
  return { kind: text.slice(0, split) || 'default', id: text.slice(split + 1) };
}

function selectedCreateRoomRule() {
  const ruleSel = el('createRoomRule');
  return parseRuleChoice(ruleSel ? ruleSel.value : 'default:');
}

function fillRuleSelect(select, rules, selectedValue) {
  if (!select) return;
  const groups = rules && typeof rules === 'object' ? rules : {};
  select.innerHTML = '';
  const addGroup = (label, rows) => {
    const list = Array.isArray(rows) ? rows : (rows ? [rows] : []);
    if (!list.length) return;
    const group = document.createElement('optgroup');
    group.label = label;
    for (const rule of list) {
      const opt = document.createElement('option');
      opt.value = `${rule.kind || 'default'}:${rule.id || ''}`;
      opt.textContent = rule.name || '默认规则';
      group.appendChild(opt);
    }
    select.appendChild(group);
  };
  const defaultRow = groups.default || { kind: 'default', id: '', name: '默认规则' };
  const defaultList = Array.isArray(defaultRow.extra) && defaultRow.extra.length
    ? [defaultRow, ...defaultRow.extra]
    : [defaultRow];
  addGroup('默认规则', defaultList);
  addGroup('我的规则', groups.mine);
  addGroup('我的收藏', groups.favorites);
  if (selectedValue && [...select.options].some((option) => option.value === selectedValue)) {
    select.value = selectedValue;
  } else {
    select.value = 'default:';
  }
  select.disabled = !select.options.length;
}

function clearCreateRoomMap() {
  const canvas = el('createRoomMapCanvas');
  const empty = el('createRoomMapEmpty');
  const caption = el('createRoomMapCaption');
  if (canvas) {
    const ctx = canvas.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  if (empty) empty.classList.remove('hidden');
  if (caption) caption.textContent = '';
}

/** 用规则快照里的地图网格画一张小型预览：地形 + 各城池颜色 */
function drawCreateRoomMap() {
  const canvas = el('createRoomMapCanvas');
  const empty = el('createRoomMapEmpty');
  const caption = el('createRoomMapCaption');
  if (!canvas || !empty) return;
  const picked = selectedCreateRoomMap();
  const map = picked && picked.map;
  if (!map || !Number(map.width) || !Number(map.height) || !Array.isArray(map.grid) || !map.grid.length) {
    clearCreateRoomMap();
    return;
  }
  const cssW = canvas.clientWidth || 240;
  const cssH = canvas.clientHeight || 132;
  if (cssW < 20 || cssH < 20) return;

  const rect = canvas.getBoundingClientRect();
  const dpr = canvasPaintDpr({
    devicePixelRatio: window.devicePixelRatio || 1,
    clientWidth: cssW,
    viewWidth: canvasViewWidth({
      clientWidth: cssW,
      rectWidth: rect.width || cssW,
      viewportWidth: window.innerWidth || rect.width || cssW,
      mobileStage: !!document.getElementById('mobileStage'),
    }),
  });
  const sized = clampCanvasSize(Math.round(cssW * dpr), Math.round(cssH * dpr), {
    maxSide: canvasMaxSide(),
    maxPixels: IOS_CANVAS_MAX_PIXELS,
  });
  canvas.width = sized.width;
  canvas.height = sized.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(canvas.width / cssW, 0, 0, canvas.height / cssH, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const radius = fitRadius(map.width, map.height, cssW - 6, cssH - 6, 2, 18);
  const hex = hexMetrics(map.width, map.height, radius);
  const ox = Math.round((cssW - hex.totalW) / 2);
  const oy = Math.round((cssH - hex.totalH) / 2);
  const cityAt = new Map();
  for (const city of Array.isArray(map.cities) ? map.cities : []) {
    cityAt.set(`${Number(city.x) || 0},${Number(city.y) || 0}`, city);
  }

  for (let y = 0; y < map.height; y += 1) {
    const row = String(map.grid[y] || '');
    for (let x = 0; x < map.width; x += 1) {
      const code = tileCodeAt(row, x);
      const city = cityAt.get(`${x},${y}`);
      const owned = tileIndexOfCode(code) >= 0;
      if (!city && !owned) continue;
      const terrainColor = CREATE_ROOM_TERRAIN_COLORS.g;
      const cx = ox + hex.centerX(x, y);
      const cy = oy + hex.centerY(y);
      hexPath(ctx, cx, cy, radius, 1.03);
      if (city) {
        const color = String(city.color || '');
        ctx.fillStyle = /^#[0-9a-f]{6}$/i.test(color)
          ? color
          : CREATE_ROOM_CITY_COLORS[Math.abs(Number(String(city.id || '').replace(/\D/g, '')) || 0) % CREATE_ROOM_CITY_COLORS.length];
      } else {
        ctx.fillStyle = terrainColor || '#13211f';
      }
      ctx.fill();
      ctx.lineWidth = Math.max(0.5, radius * 0.06);
      ctx.strokeStyle = 'rgba(3, 10, 9, .45)';
      ctx.stroke();
      if (city && radius >= 3) {
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(1, radius * 0.2), 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(250, 255, 253, .92)';
        ctx.fill();
      }
    }
  }

  empty.classList.add('hidden');
  if (caption) {
    const levelOne = Array.isArray(map.cities)
      ? map.cities.filter((city) => Math.max(1, Math.min(10, Number(city.level) || 1)) === 1).length
      : 0;
    caption.textContent = `${map.name || '未命名地图'} · ${map.width}×${map.height} · ${levelOne} 座 1 级城`;
  }
}

function renderCreateRoomMap() {
  // 弹窗刚显示时 canvas 还没有布局宽度，等一帧再画
  requestAnimationFrame(() => {
    const canvas = el('createRoomMapCanvas');
    if (!canvas || !canvas.clientWidth) {
      requestAnimationFrame(drawCreateRoomMap);
      return;
    }
    drawCreateRoomMap();
  });
}

function updateCreateRoomState() {
  const confirm = el('createRoomConfirm');
  const confirmCapacity = createRoomCapacity();
  const selected = selectedCreateRoomRule();
  const picked = selectedCreateRoomMap();
  const mapLimit = createRoomMapLimit(picked && picked.map);
  const note = el('createRoomRuleNote');
  if (note) note.textContent = '默认规则来自后台自建房间配置，可选用自己保存的规则和收藏的规则';
  const ruleField = el('createRoomRuleField');
  if (ruleField) ruleField.hidden = false;
  const mapNote = el('createRoomMapNote');
  if (mapNote) {
    mapNote.textContent = mapLimit
      ? `这张地图有 ${mapLimit} 座 1 级城，最多 ${mapLimit} 人`
      : '可选官方地图、自己保存的地图和收藏的地图';
  }
  if (createRoomOwned) {
    if (confirm) confirm.disabled = true;
    setCreateHint(`你已有一个未结束的房间「${createRoomOwned.name}」，请先回到该房间或等它解散`, 'down');
    return;
  }
  if (!createRoomDefaultReady) {
    if (confirm) confirm.disabled = true;
    setCreateHint('请先到管理后台指定自创房间规则', 'down');
    return;
  }
  if (!selectedCreateRoomRule()) {
    if (confirm) confirm.disabled = true;
    setCreateHint('请选择游戏规则', 'down');
    return;
  }
  if (!picked) {
    if (confirm) confirm.disabled = true;
    setCreateHint('请选择游戏地图', 'down');
    return;
  }
  if (confirmCapacity > mapLimit) {
    if (confirm) confirm.disabled = true;
    setCreateHint(`所选地图最多容纳 ${mapLimit} 人，请降低人数或换一张地图`, 'down');
    return;
  }
  if (confirm) confirm.disabled = false;
  setCreateHint('');
}

function renderCreateRoomRules() {
  const ruleSel = el('createRoomRule');
  const capInput = el('createRoomCapacity');
  if (!ruleSel) return;
  fillRuleSelect(ruleSel, createRoomRules, ruleSel.value);
  renderCreateRoomMaps();
  const picked = selectedCreateRoomMap();
  const limit = createRoomMapLimit(picked && picked.map);
  if (capInput) {
    capInput.max = String(Math.max(1, limit || 1));
    if (!capInput.value) capInput.value = String(limit || 6);
    else if (limit && Number(capInput.value) > limit) capInput.value = String(limit);
  }
  updateCreateRoomState();
  renderCreateRoomMap();
}

function renderCreateRoomMaps() {
  const mapSel = el('createRoomMap');
  if (!mapSel) return;
  const previous = mapSel.value;
  mapSel.innerHTML = '';
  const addGroup = (label, kind, rows) => {
    if (!rows.length) return;
    const group = document.createElement('optgroup');
    group.label = label;
    for (const map of rows) {
      const opt = document.createElement('option');
      opt.value = `${kind}:${map.id}`;
      opt.textContent = `${map.name || '未命名地图'} · ${map.levelOne || 0} 座 1 级城`;
      group.appendChild(opt);
    }
    mapSel.appendChild(group);
  };
  addGroup('官方地图', 'official', createRoomMaps.official || []);
  addGroup('我的地图', 'draft', createRoomMaps.mine || []);
  addGroup('我的收藏', 'favorite', createRoomMaps.favorites || []);
  const values = [...mapSel.querySelectorAll('option')].map((opt) => opt.value);
  const preferred = previous || (createRoomDefaultMapId ? `official:${createRoomDefaultMapId}` : '');
  mapSel.value = values.includes(preferred) ? preferred : (values[0] || '');
  mapSel.disabled = !values.length;
}

function closeCreateRoom() {
  const page = el('createRoomPage');
  if (page) page.hidden = true;
  const hint = el('createRoomHint');
  if (hint) hint.textContent = '';
  createRoomBusy = false;
  syncChatZone();
}

function setCreateHint(text, tone = '') {
  const hint = el('createRoomHint');
  if (!hint) return;
  hint.textContent = text || '';
  hint.style.color = tone === 'down' ? '#e08a7a' : '';
}

function fillCreateRoomOptions(data) {
  const ruleSel = el('createRoomRule');
  const capInput = el('createRoomCapacity');
  const confirm = el('createRoomConfirm');
  if (!ruleSel || !confirm) return;
  createRoomBetaAccess = data && data.betaAccess === true;
  createRoomDefaultReady = data && data.defaultRuleReady === true;
  createRoomDefaultRuleId = data && data.defaultRuleId ? String(data.defaultRuleId) : '';
  createRoomDefaultMapId = data && data.defaultMapId ? String(data.defaultMapId) : '';
  createRoomDefaultPlayerCount = Math.min(12, Math.max(1, Math.round(Number(data && data.defaultPlayerCount) || 6)));
  createRoomRules = data && data.rules && typeof data.rules === 'object' && !Array.isArray(data.rules)
    ? data.rules
    : { default: { kind: 'default', id: '', name: '默认规则' }, mine: [], favorites: [] };
  const ruleField = el('createRoomRuleField');
  if (ruleField) ruleField.hidden = false;
  createRoomMaps = data && data.maps && typeof data.maps === 'object'
    ? {
      official: Array.isArray(data.maps.official) ? data.maps.official : [],
      mine: Array.isArray(data.maps.mine) ? data.maps.mine : [],
      favorites: Array.isArray(data.maps.favorites) ? data.maps.favorites : [],
    }
    : { official: [], mine: [], favorites: [] };
  createRoomOwned = (data && data.ownedRoom) || null;

  if (capInput) capInput.value = String(createRoomDefaultPlayerCount);
  renderCreateRoomRules();
}

async function openCreateRoom() {
  const page = el('createRoomPage');
  const confirm = el('createRoomConfirm');
  const ruleSel = el('createRoomRule');
  if (!page || !confirm) return;
  createRoomRules = { default: { kind: 'default', id: '', name: '默认规则' }, mine: [], favorites: [] };
  createRoomOwned = null;
  if (ruleSel) {
    ruleSel.innerHTML = '';
    ruleSel.disabled = true;
  }
  clearCreateRoomMap();
  const ruleNote = el('createRoomRuleNote');
  if (ruleNote) ruleNote.textContent = '正在加载可选规则…';
  const ruleField = el('createRoomRuleField');
  if (ruleField) ruleField.hidden = false;
  hideRoomCatalog();
  document.querySelector('.lobby-card')?.classList.add('is-room-catalog');
  page.hidden = false;
  setHallPageTitle('创建房间');
  syncChatZone();
  confirm.disabled = true;
  setCreateHint('正在加载可选地图…');
  try {
    const res = await fetch(`/api/player-room-options?token=${encodeURIComponent(net.token)}`, { cache: 'no-store' });
    const data = await res.json().catch(() => null);
    if (res.status === 404) throw new Error('创建房间接口未启用，服务端可能尚未重启，请重启服务端后重试');
    if (!res.ok || !data || !data.ok) throw new Error((data && data.error) || '加载失败');
    fillCreateRoomOptions(data);
  } catch (err) {
    setCreateHint(err.message || '加载可选地图失败，请稍后重试', 'down');
    if (ruleNote) ruleNote.textContent = '地图加载失败';
  }
}

async function confirmCreateRoom() {
  if (createRoomBusy) return;
  const confirm = el('createRoomConfirm');
  if (!createRoomDefaultReady) {
    setCreateHint('请先到管理后台指定自创房间规则', 'down');
    return;
  }
  const rule = selectedCreateRoomRule();
  if (!rule) {
    setCreateHint('请选择游戏规则', 'down');
    return;
  }
  const picked = selectedCreateRoomMap();
  if (!picked) {
    setCreateHint('请选择游戏地图', 'down');
    return;
  }
  const capacity = createRoomCapacity();
  const limit = createRoomMapLimit(picked.map);
  if (capacity > limit) {
    setCreateHint(`所选地图最多容纳 ${limit} 人，请降低人数`, 'down');
    return;
  }
  const mode = 'hegemony';
  createRoomBusy = true;
  if (confirm) {
    confirm.disabled = true;
    confirm.textContent = '创建中…';
  }
  setCreateHint('正在创建房间…');
  try {
    const res = await fetch('/api/player-rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: net.token,
        ruleKind: rule.kind || 'default',
        ruleId: rule.id || '',
        capacity,
        mode,
        mapKind: picked.kind,
        mapId: picked.id,
      }),
    });
    const data = await res.json().catch(() => null);
    if (res.status === 404) throw new Error('创建房间接口未启用，服务端可能尚未重启，请重启服务端后重试');
    if (!res.ok || !data || !data.ok) throw new Error((data && data.error) || '创建房间失败');
    closeCreateRoom();
    enterRoom({ id: data.roomId, name: data.roomName, code: data.roomCode });
  } catch (err) {
    setCreateHint(err.message || '创建房间失败，请稍后重试', 'down');
    if (confirm) confirm.disabled = false;
  } finally {
    createRoomBusy = false;
    if (confirm) confirm.textContent = '创建并进入';
  }
}

function revealHallAfterExit(text) {
  reconnectExit.active = false;
  const lobbyEl = el('lobby');
  if (lobbyEl) lobbyEl.classList.remove('hidden');
  el('gameOps')?.classList.add('hidden');
  net.leaveRoom();
  showPicker(text || '你已退出本局。主动退出后不能再进入本局');
}

/** 服务端还没有退出接口时，连进房间发「退出本局」，收到回执再回游戏大厅 */
function exitReconnectOverSocket(info) {
  const roomId = String((info && (info.roomId || info.id)) || '');
  if (!roomId) return Promise.resolve('没有可退出的房间');
  return new Promise((resolve) => {
    let settled = false;
    const offs = [];
    const finish = (ok, message) => {
      if (settled) return;
      settled = true;
      for (const off of offs) off();
      clearTimeout(timer);
      reconnectExit.active = false;
      if (ok) {
        revealHallAfterExit(message);
        resolve(true);
        return;
      }
      net.leaveRoom();
      resolve(message || '退出本局失败，请再试一次');
    };
    reconnectExit.active = true;
    offs.push(net.on('round-exit', (msg) => finish(true, msg && msg.text)));
    offs.push(net.on('login', () => net.send({ t: 'leave-round' })));
    offs.push(net.on('roomlocked', (msg) => finish(false, (msg && msg.text) || '无法退出本局')));
    offs.push(net.on('roomgone', (msg) => finish(false, (msg && msg.text) || '房间已不存在，无法退出本局')));
    offs.push(net.on('authfail', () => finish(false, '登录已失效，请重新登录')));
    const timer = setTimeout(() => finish(false, '退出本局没有得到服务器回应'), 8000);
    net.setRoom(roomId);
    net.connect();
  });
}

/** 断线重连弹窗的「退出本局」：先让服务端放弃席位，成功后才回到游戏大厅 */
async function exitReconnectRound(info) {
  if (!net.token) return '登录已失效，请重新登录';
  try {
    const res = await fetch('/api/leave-round', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: net.token }),
    });
    if (res.status !== 404) {
      const data = await res.json().catch(() => null);
      if (res.ok && data && data.ok) {
        revealHallAfterExit(data.text);
        return true;
      }
      if (res.status === 409) {
        revealHallAfterExit((data && data.error) || '没有可退出的对局');
        return true;
      }
      if (res.status !== 500 && res.status !== 400) {
        return (data && data.error) || '退出本局失败，请再试一次';
      }
    }
  } catch (err) {
    console.warn('[rooms] 退出接口不可用，改走房间连接退出', err);
  }
  return exitReconnectOverSocket(info);
}

/** 房间里的返回只回到房间大厅。 */
async function backToRoomCatalog() {
  closeRoomInvite();
  closeCreateRoom();
  closeRoomLordScreen();
  if (net.token && (lobby.phase === 'lobby' || lobby.phase === 'countdown')) {
    try {
      await fetch('/api/leave-round', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: net.token }),
      });
    } catch (err) {
      console.warn('[rooms] 离开房间失败', err);
    }
  }
  net.leaveRoom();
  setCurrentRoomName('');
  const box = el('roomPicker');
  if (box) box.hidden = false;
  setLobbyBodyVisible(false);
  showRoomCatalog();
}

/** 退出房间/退出本局后回到最外层游戏大厅（房间选择页） */
export async function goToHall(reason = '') {
  closeRoomInvite();
  closeCreateRoom();
  // 未开局时点「返回」才交出座位。刷新页面不会走到这里，座位留给断线重连。
  if (net.token && (lobby.phase === 'lobby' || lobby.phase === 'countdown')) {
    try {
      await fetch('/api/leave-round', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: net.token }),
      });
    } catch (err) {
      console.warn('[rooms] 离开房间失败', err);
    }
  }
  net.leaveRoom();
  setCurrentRoomName('');
  showPicker(reason || '已返回游戏大厅');
}

function setHallHint(text, tone = '') {
  const hint = el('roomPickerHint');
  if (!hint) return;
  hint.textContent = text || '';
  hint.style.color = tone === 'down' ? '#e08a7a' : '';
}

async function quickJoinRoom() {
  try {
    const res = await fetch('/api/rooms', { cache: 'no-store' });
    const data = await res.json().catch(() => null);
    const rooms = Array.isArray(data && data.rooms) ? data.rooms : [];
    const open = rooms.filter((room) => {
      const full = Number(room.seated || 0) + Number(room.closed || 0) >= Number(room.capacity || 0);
      const locked = room.phase === 'playing' || room.phase === 'result';
      return room.id && room.id !== net.roomId && !full && !locked;
    });
    if (!open.length) {
      showGameToast('没有空座房间', 'danger');
      return;
    }
    if (net.token && (lobby.phase === 'lobby' || lobby.phase === 'countdown')) {
      try {
        await fetch('/api/leave-round', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: net.token }),
        });
      } catch (err) {
        console.warn('[rooms] 离开当前房间失败', err);
      }
    }
    enterRoom(open[0]);
  } catch (err) {
    showGameToast('快速加入失败，请稍后重试', 'danger');
    console.warn('[rooms] 快速加入失败', err);
  }
}

function openFindRoom() {
  const modal = el('findRoomModal');
  const input = el('findRoomCode');
  const hint = el('findRoomHint');
  if (!modal) return;
  if (input) input.value = '';
  if (hint) hint.textContent = '';
  modal.classList.remove('hidden');
  input?.focus();
}

function closeFindRoom() {
  el('findRoomModal')?.classList.add('hidden');
}

/** 点征战后立刻显示房间、匹配、排位。再点征战或点到外面就收回。 */
function bindCampaignPanel() {
  const panel = el('hallCampaignBtn');
  if (!panel) return;
  panel.addEventListener('click', (event) => {
    if (event.target.closest('.hall-campaign-mode')) return;
    event.stopPropagation();
    panel.classList.toggle('is-ready');
  });
  document.addEventListener('click', (event) => {
    if (panel.contains(event.target)) return;
    panel.classList.remove('is-ready');
  });
}

function setFindHint(text, tone = '') {
  const hint = el('findRoomHint');
  if (!hint) return;
  hint.textContent = text || '';
  hint.style.color = tone === 'down' ? '#e08a7a' : '';
}

async function confirmFindRoom() {
  const input = el('findRoomCode');
  const code = String((input && input.value) || '').trim();
  if (!/^\d{5}$/.test(code)) {
    setFindHint('房间号不正确', 'down');
    return;
  }
  setFindHint('正在查找房间…');
  try {
    const res = await fetch(`/api/room-lookup?code=${encodeURIComponent(code)}`, { cache: 'no-store' });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !data.ok) {
      setFindHint((data && data.error) || (res.status === 404 ? '房间不存在' : '房间号不正确'), 'down');
      return;
    }
    closeFindRoom();
    enterRoom({ id: data.roomId, name: data.roomName, code: data.roomCode || code });
  } catch (err) {
    setFindHint('查找房间失败，请稍后重试', 'down');
    console.warn('[rooms] 查找房间失败', err);
  }
}

let inviteSeat = 0;
const roomInviteCooldown = new Map();
const roomInvitePending = new Set();
let roomInviteTick = 0;

function roomInviteWait(uid) {
  const until = roomInviteCooldown.get(Number(uid)) || 0;
  const left = until - Date.now();
  if (left <= 0) {
    if (until) roomInviteCooldown.delete(Number(uid));
    return 0;
  }
  return Math.ceil(left / 1000);
}

function ensureRoomInviteTick() {
  if (roomInviteTick) return;
  roomInviteTick = setInterval(() => {
    const modal = el('roomInviteModal');
    const open = modal && !modal.hidden;
    if (!open) {
      clearInterval(roomInviteTick);
      roomInviteTick = 0;
      return;
    }
    paintRoomInviteList();
  }, 250);
}

function paintRoomInviteList() {
  const list = el('roomInviteList');
  const modal = el('roomInviteModal');
  if (!list || !modal || modal.hidden) return;
  list.replaceChildren();
  const people = listFriends();
  if (!people.length) {
    const empty = document.createElement('li');
    empty.textContent = '还没有好友';
    list.append(empty);
    return;
  }
  for (const person of people) {
    const item = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = person.name || '好友';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'hall-menu-btn';
    const uid = Number(person.uid);
    const seatedHere = (lobby.players || []).some((row) => row.role === 'player' && Number(row.id || row.uid) === uid);
    if (seatedHere) roomInvitePending.delete(uid);
    const wait = roomInviteWait(uid);
    const pending = roomInvitePending.has(uid);
    if (seatedHere) {
      button.textContent = '已在房间';
      button.disabled = true;
    } else if (person.online === false) {
      button.textContent = '离线';
      button.disabled = true;
    } else if (pending) {
      button.textContent = '已邀请';
      button.disabled = true;
    } else if (wait > 0) {
      button.textContent = `${wait}秒`;
      button.disabled = true;
      button.title = `${wait}秒后可以再次邀请`;
    } else {
      button.textContent = '邀请';
      button.disabled = !uid;
    }
    button.addEventListener('click', () => {
      if (button.disabled) return;
      roomInvitePending.add(uid);
      net.send({ t: 'room-invite', targetUid: uid, targetName: person.name || '', seat: inviteSeat });
      paintRoomInviteList();
      ensureRoomInviteTick();
    });
    item.append(avatarElement(person, 'room-invite-avatar'), name, button);
    list.append(item);
  }
}

export function openRoomFriendInvite(seat) {
  inviteSeat = Number(seat) || 0;
  const modal = el('roomInviteModal');
  if (!modal) return;
  modal.hidden = false;
  modal.classList.remove('hidden');
  modal.classList.remove('is-open');
  void modal.offsetWidth;
  modal.classList.add('is-open');
  paintRoomInviteList();
  ensureRoomInviteTick();
}

function closeRoomInvite() {
  const modal = el('roomInviteModal');
  if (!modal) return;
  modal.classList.remove('is-open');
  modal.hidden = true;
  modal.classList.add('hidden');
}

function roomInviteKey(msg) {
  return `room:${(msg && msg.id) || `${msg && msg.roomId}:${msg && msg.fromUid}`}`;
}

function presentRoomInvite(msg, key) {
  const text = el('roomInvitePromptText');
  if (text) {
    const mode = msg.modeName ? `${msg.modeName} ` : '';
    text.textContent = `${msg.fromName || '好友'} 邀请你加入 ${mode}${msg.roomName || '房间'}`;
  }
  const modal = el('roomInvitePrompt');
  if (!modal) return;
  modal.dataset.inviteKey = key;
  modal.classList.add('invite-front');
  modal.classList.remove('hidden');
}

function concealRoomInvite(key) {
  const modal = el('roomInvitePrompt');
  if (!modal || modal.dataset.inviteKey !== key) return;
  modal.classList.add('hidden');
  modal.classList.remove('invite-front');
  modal.dataset.inviteKey = '';
}

function answerRoomInvite(accept) {
  const key = el('roomInvitePrompt')?.dataset.inviteKey;
  if (key) releaseInvite(key, !!accept);
}

async function openRoomSettings() {
  const modal = el('roomSettingsModal');
  if (!modal) return;
  const settings = lobby.roomSettings || {};
  const host = !!(me.isHost && lobby.playerCreated && lobby.phase === 'lobby');
  const showRule = !!host;
  const capacity = el('roomSettingsCapacity');
  const mode = el('roomSettingsMode');
  const rule = el('roomSettingsRule');
  const ruleField = el('roomSettingsRuleField');
  const save = el('roomSettingsSave');
  const hint = el('roomSettingsHint');
  if (ruleField) ruleField.hidden = !showRule;
  if (capacity) {
    capacity.value = String(settings.capacity || lobby.capacity || 6);
    capacity.disabled = !host;
  }
  if (mode) {
    mode.value = settings.mode || (lobby.config && lobby.config.roomMode) || 'endless';
    mode.disabled = !host;
  }
  if (rule) {
    rule.disabled = !host;
    const selected = `${settings.ruleKind || 'default'}:${settings.ruleSourceId || ''}`;
    fillRuleSelect(rule, { default: { kind: 'default', id: '', name: '默认规则' }, mine: [], favorites: [] }, selected);
    if (showRule && net.token) {
      try {
        const res = await fetch(`/api/player-room-options?token=${encodeURIComponent(net.token)}`, { cache: 'no-store' });
        const data = await res.json();
        fillRuleSelect(rule, data.rules, selected);
        if (selected && ![...rule.options].some((option) => option.value === selected)) {
          const kept = document.createElement('option');
          kept.value = selected;
          kept.textContent = settings.ruleLabel || '当前规则';
          rule.prepend(kept);
          rule.value = selected;
        }
      } catch (err) {
        console.warn('[rooms] 读取房间规则失败', err);
      }
    }
  }
  if (save) save.hidden = !host;
  if (hint) hint.textContent = host ? '' : '只有房主可以修改';
  modal.classList.remove('hidden');
}

function closeRoomSettings() {
  el('roomSettingsModal')?.classList.add('hidden');
}

function saveRoomSettings() {
  const settings = lobby.roomSettings || {};
  const host = !!(me.isHost && lobby.playerCreated && lobby.phase === 'lobby');
  net.send({
    t: 'room-settings',
    capacity: Number(el('roomSettingsCapacity')?.value) || lobby.capacity,
    mode: el('roomSettingsMode')?.value || '',
    ruleKind: host ? parseRuleChoice(el('roomSettingsRule')?.value).kind : (settings.ruleKind || 'default'),
    ruleId: host ? parseRuleChoice(el('roomSettingsRule')?.value).id : (settings.ruleSourceId || ''),
  });
  closeRoomSettings();
}

export function initRoomPicker() {
  initGenerals();
  initGuidePage();
  el('hallFindBtn')?.addEventListener('click', openFindRoom);
  el('quickJoinBtn')?.addEventListener('click', quickJoinRoom);
  el('hallFriendBtn')?.addEventListener('click', () => toggleFriendRail());
  el('findRoomCancel')?.addEventListener('click', closeFindRoom);
  el('findRoomConfirm')?.addEventListener('click', confirmFindRoom);
  el('findRoomCode')?.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') confirmFindRoom();
  });
  el('findRoomModal')?.addEventListener('click', (ev) => {
    if (ev.target && ev.target.id === 'findRoomModal') closeFindRoom();
  });

  const createBtn = el('createRoomBtn');
  if (createBtn) createBtn.addEventListener('click', openCreateRoom);
  bindCampaignPanel();
  el('hallRoomsBtn')?.addEventListener('click', showRoomCatalog);
  el('roomPrevBtn')?.addEventListener('click', () => {
    if (roomPage <= 0) return;
    roomPage -= 1;
    paintRoomCatalog();
  });
  el('roomNextBtn')?.addEventListener('click', () => {
    const pages = Math.max(1, Math.ceil(roomCatalog.length / ROOM_PAGE_SIZE));
    if (roomPage >= pages - 1) return;
    roomPage += 1;
    paintRoomCatalog();
  });
  el('hallPageBack')?.addEventListener('click', (event) => {
    if (createRoomPageOpen()) {
      event.stopImmediatePropagation();
      closeCreateRoom();
      showRoomCatalog();
      return;
    }
    if (takeRoomLordBack()) return;
    hideRoomCatalog();
  }, true);
  el('pickGeneralBtn')?.addEventListener('click', () => {
    if (lobby.origin === 'match' || lobby.origin === 'ranked') return;
    if (me.ready) {
      showGameToast('取消准备后才能更换主公', 'danger');
      return;
    }
    openRoomLordScreen();
  });
  el('lordConfirmBtn')?.addEventListener('click', () => {
    if (pickingGeneral) hideMatchLordScreen();
  });
  const confirm = el('createRoomConfirm');
  if (confirm) confirm.addEventListener('click', confirmCreateRoom);
  el('createRoomCapacity')?.addEventListener('input', () => {
    renderCreateRoomRules();
  });
  el('createRoomCapMinus')?.addEventListener('click', () => nudgeCreateRoomCapacity(-1));
  el('createRoomCapPlus')?.addEventListener('click', () => nudgeCreateRoomCapacity(1));
  el('createRoomCapacity')?.addEventListener('change', () => {
    const input = el('createRoomCapacity');
    const capacity = createRoomCapacity();
    if (input && String(capacity) !== input.value) {
      input.value = String(capacity);
      renderCreateRoomRules();
    }
  });
  el('createRoomRule')?.addEventListener('change', () => {
    updateCreateRoomState();
    renderCreateRoomMap();
  });
  el('createRoomMap')?.addEventListener('change', () => {
    renderCreateRoomRules();
  });

  el('roomSettingsBtn')?.addEventListener('click', () => openRoomSettings());
  el('roomSettingsCancel')?.addEventListener('click', closeRoomSettings);
  el('roomSettingsSave')?.addEventListener('click', saveRoomSettings);
  el('roomSettingsModal')?.addEventListener('click', (ev) => {
    if (ev.target && ev.target.id === 'roomSettingsModal') closeRoomSettings();
  });
  document.addEventListener('hall-dismiss-popups', closeRoomInvite);
  el('roomInviteClose')?.addEventListener('click', closeRoomInvite);
  el('roomInviteModal')?.addEventListener('click', (ev) => {
    if (ev.target && ev.target.id === 'roomInviteModal') closeRoomInvite();
  });
  el('roomInviteAccept')?.addEventListener('click', () => answerRoomInvite(true));
  el('roomInviteDecline')?.addEventListener('click', () => answerRoomInvite(false));
  net.on('room-invite', (msg) => {
    const invite = msg || {};
    const blocked = incomingInviteBlock();
    const hard = blocked === '对方正在游戏中'
      || blocked === '对方正在处理断线重连'
      || blocked === '对方正在加载'
      || blocked === '对方正在结算';
    if (hard) {
      net.send({ t: 'room-invite-answer', accept: false, busy: blocked, inviteId: invite.id });
      return;
    }
    const key = roomInviteKey(invite);
    dropInvitesWhere((item) => item.key.startsWith('room:')
      && Number(item.fromUid) === Number(invite.fromUid)
      && String(item.roomId) === String(invite.roomId)
      && item.key !== key);
    const waitMs = Number(invite.until) ? invite.until - Date.now() : 30000;
    holdInvite({
      key,
      waitMs,
      fromUid: invite.fromUid,
      roomId: invite.roomId,
      present() { presentRoomInvite(invite, key); },
      conceal() { concealRoomInvite(key); },
      settle(accept, why) {
        net.send({
          t: 'room-invite-answer',
          accept: !!accept,
          inviteId: invite.id,
          timeout: why === 'timeout',
        });
      },
    });
  });
  net.on('room-invite-result', (msg) => {
    const uid = Number(msg && msg.targetUid);
    if (uid && msg && msg.ok) roomInvitePending.add(uid);
    else if (uid) roomInvitePending.delete(uid);
    const ms = Number(msg && msg.cooldownMs) || 0;
    if (uid && ms > 0) roomInviteCooldown.set(uid, Date.now() + ms);
    else if (uid && msg && msg.declined) roomInviteCooldown.set(uid, Date.now() + 30000);
    if (msg && msg.text) showGameToast(msg.text, msg.declined || msg.ok === false ? 'danger' : '');
    paintRoomInviteList();
    ensureRoomInviteTick();
  });
  net.on('room-invite-join', (msg) => {
    if (!msg || !msg.roomId) return;
    enterRoom({ id: msg.roomId, name: msg.roomName, code: msg.roomCode });
  });

  bindRoomLordChrome({
    onOpen: () => {
      dismissHallPopups();
      setLobbyBodyVisible(false);
      const picker = el('roomPicker');
      if (picker) picker.hidden = false;
      const menu = el('hallMenu');
      if (menu) menu.hidden = true;
      const list = el('roomList');
      if (list) list.hidden = true;
      setRoomNavVisible(false);
      for (const id of ['shopPage', 'stargazePage', 'generalPage', 'bagPage', 'guidePage', 'settingsPage', 'profilePage', 'workshopPage', 'rankedPage', 'matchPage', 'createRoomPage']) {
        const node = el(id);
        if (node) node.hidden = true;
      }
      const page = el('roomLordPage');
      if (page) page.hidden = false;
      const card = document.querySelector('.lobby-card');
      card?.classList.remove('is-match-party');
      card?.classList.remove('is-game-room');
      card?.classList.add('is-room-lord');
      const back = el('switchRoomBtn');
      if (back) back.hidden = true;
      setHallPageTitle('选择主公');
    },
    onClose: () => {
      const page = el('roomLordPage');
      if (page) page.hidden = true;
      const card = document.querySelector('.lobby-card');
      card?.classList.remove('is-room-lord');
      if (roomLordOriginOf() === 'match') {
        const picker = el('roomPicker');
        if (picker) picker.hidden = false;
        const match = el('matchPage');
        if (match) match.hidden = false;
        card?.classList.add('is-match-party');
        const back = el('switchRoomBtn');
        if (back) back.hidden = false;
        setHallPageTitle('');
        document.dispatchEvent(new CustomEvent('room-lord-closed'));
        return;
      }
      const picker = el('roomPicker');
      if (picker) picker.hidden = true;
      setLobbyBodyVisible(true);
      setCurrentRoomName(lobby.roomName, lobby.roomCode);
    },
  });

  const switchBtn = el('switchRoomBtn');
  if (switchBtn) {
    switchBtn.addEventListener('click', () => {
      const onParty = el('matchPage') && !el('matchPage').hidden;
      if (!onParty && me.ready && me.role === 'player' && !(me.isHost && lobby.playerCreated)) return;
      if (takeRoomLordBack()) return;
      const event = new CustomEvent('match-party-back', { cancelable: true });
      if (!document.dispatchEvent(event)) return;
      backToRoomCatalog();
    });
  }

  net.on('roomlocked', (msg) => {
    goToHall((msg && msg.text) || '本局已经开始，无法中途进入，请选择其他房间');
  });

  net.on('match-flow', () => {
    revealGameRoom();
  });
  net.on('game-start', () => {
    hideMatchLordScreen();
    closeRoomLordScreen();
  });

  net.on('login', (msg) => {
    closeCreateRoom();
    const partyOpen = el('matchPage') && !el('matchPage').hidden;
    if ((keepPartyPage || partyOpen) && !(msg && msg.roomId)) {
      keepPartyPage = false;
    } else {
      keepPartyPage = false;
      hidePicker();
    }
    if (msg && msg.roomName) setCurrentRoomName(msg.roomName, msg.roomCode);
  });

  return { showPicker, hidePicker };
}

/** 被踢 / 房间失效后：断开当前房间并回到大厅选房界面 */
export function showRoomPicker(message) {
  goToHall(message || '请重新选择房间');
}

export function hasRoom() {
  return !!net.roomId;
}

function tutorialFromQuery() {
  const params = new URLSearchParams(location.search);
  const tutorialRoom = params.get('tutorialRoom');
  const tutorialName = params.get('tutorialName');
  const tutorialCode = params.get('tutorialCode');
  if (!tutorialRoom || !tutorialName || !tutorialCode) return null;
  return { id: tutorialRoom, name: tutorialName, code: tutorialCode };
}

function clearTutorialQuery() {
  const url = new URL(location.href);
  url.searchParams.delete('tutorialOffer');
  url.searchParams.delete('tutorialRoom');
  url.searchParams.delete('tutorialName');
  url.searchParams.delete('tutorialCode');
  history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
}

function rememberTutorialRoom(room) {
  const url = new URL(location.href);
  url.searchParams.delete('tutorialOffer');
  url.searchParams.set('tutorialRoom', String(room.roomId));
  url.searchParams.set('tutorialName', String(room.roomName || ''));
  url.searchParams.set('tutorialCode', String(room.roomCode || ''));
  history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
}

function offerTutorial() {
  const picker = el('roomPicker');
  if (picker) picker.hidden = true;
  const modal = el('tutorialOffer');
  const skip = el('tutorialOfferSkip');
  const go = el('tutorialOfferGo');
  if (!modal || !skip || !go) return;
  modal.classList.remove('hidden');
  if (modal.dataset.bound === '1') return;
  modal.dataset.bound = '1';
  go.addEventListener('click', async () => {
    if (go.disabled) return;
    go.disabled = true;
    try {
      const res = await fetch(`/api/tutorial/start?token=${encodeURIComponent(net.token)}`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      const room = data && data.tutorialRoom;
      if (!res.ok || !data.ok || !room || !room.roomId) throw new Error((data && data.error) || '新手引导暂时不能开始');
      modal.classList.add('hidden');
      rememberTutorialRoom(room);
      enterRoom({ id: room.roomId, name: room.roomName, code: room.roomCode });
    } catch (err) {
      go.disabled = false;
      const hint = el('tutorialOfferHint');
      if (hint) hint.textContent = (err && err.message) || '新手引导暂时不能开始';
    }
  });
  skip.addEventListener('click', async () => {
    if (skip.disabled) return;
    skip.disabled = true;
    try {
      const res = await fetch(`/api/tutorial/skip?token=${encodeURIComponent(net.token)}`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error((data && data.error) || '跳过失败');
      modal.classList.add('hidden');
      clearTutorialQuery();
      start();
    } catch (err) {
      skip.disabled = false;
      const hint = el('tutorialOfferHint');
      if (hint) hint.textContent = (err && err.message) || '跳过失败';
    }
  });
}

export function offerTutorialIfPending(pending) {
  if (!pending || tutorialFromQuery()) return;
  const url = new URL(location.href);
  if (url.searchParams.get('tutorialOffer') !== '1') {
    url.searchParams.set('tutorialOffer', '1');
    history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }
  offerTutorial();
}

export function start() {
  if (new URLSearchParams(location.search).get('tutorialOffer') === '1') {
    finishHallBootLoad();
    offerTutorial();
    return;
  }
  const tutorialRoom = tutorialFromQuery();
  if (tutorialRoom) {
    finishHallBootLoad();
    const picker = el('roomPicker');
    if (picker) picker.hidden = true;
    enterRoom(tutorialRoom);
    return;
  }
  // 登录成功后先判定是不是断线重连。未开局直接回到原来的房间；对局中才弹窗确认。
  showChecking();
  startHallBootLoad();
  fetchReconnectInfo()
    .then(async (info) => {
      if (!info) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        info = await fetchReconnectInfo();
      }
      await startHallBootLoad();
      finishHallBootLoad();
      if (!info) {
        showPicker();
        await offerMatchReconnect();
        return;
      }
      if (info.phase === 'lobby' || info.phase === 'countdown') {
        enterRoom(info);
        return;
      }
      const hint = el('roomPickerHint');
      if (hint) hint.textContent = '请进入房间继续，或退出本局';
      showReconnectPrompt(info, {
        onEnter: () => {
          if (info.phase === 'playing' || info.phase === 'result') {
            rejoinLoad.pending = true;
            holdMatchLoad(info.players, info.mapName);
          }
          enterRoom(info);
        },
        onExit: (room) => exitReconnectRound(room),
      });
    })
    .catch(async () => {
      await startHallBootLoad();
      finishHallBootLoad();
      showPicker();
    });
}
