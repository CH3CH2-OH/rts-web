/**
 * 聊天分成两块：局外聊天区只在对局开始前出现，只有公共频道；
 * 局内聊天区只在对局开始后出现，有房间，以及按势力分开的附庸和内阁。
 * 公共频道只收玩家发言，系统频道只收非玩家（服务器/客户端）提示。
 */

import { net } from '../net.js';
import { uidFromPlayerId } from '../accountUrl.js';
import { avatarElement } from './avatar.js';
import { inGameView, lobby, me, myResources, refs, relations, roundRoster, vassalCosts } from './state.js';
import { openKinshipPropose } from './kinship.js';
import { showNotice } from './march.js';
import { showGameToast } from './modals.js';
import { holdMask } from './inviteStack.js';

const chat = {
  channel: 'public', // public | pm | vassal | cabinet | system
  pmView: 'list', // list：房间发言；chat：单人聊天
  publicLog: [],
  systemLog: [],
  roomLog: [],
  pmLogs: new Map(), // peerId -> [entry]
  pmTarget: '',
  faction: { vassal: false, cabinet: false, rootId: '', rootName: '' },
  vassalLog: [],
  cabinetLog: [],
};
const unread = { public: 0, system: 0, room: 0, vassal: 0, cabinet: 0 };
const lordBubbles = new Map();
let lordBubbleSerial = 0;
const pmUnread = new Map(); // peerId -> 未读条数
const friends = [];
const outgoingFriendIds = new Set();
const friendPromptIds = new Set();

const CHAT_TAB_LABELS = {
  public: '公共', room: '房间', pm: '房间', vassal: '附庸', cabinet: '内阁', system: '系统',
};

/** 游戏大厅和房间里，系统页签改成段位排行榜。对局开始后恢复系统消息。 */
function rankTabMode() {
  return lobby.phase !== 'playing' && lobby.phase !== 'result';
}

/** 还在游戏大厅、没有进入房间时，房间页签改称好友。 */
function inHallChat() {
  return !net.roomId && rankTabMode();
}

/** 候补玩家只能看房间玩家列表，不能进入房间私聊 */
function isOverflowPlayer() {
  return me.role === 'overflow';
}

let outOpen = false;
let inOpen = false;
let shownZone = 'out';

function chatZone() {
  return inGameView() ? 'in' : 'out';
}

function zoneOpen() {
  return chatZone() === 'in' ? inOpen : outOpen;
}

function setZoneOpen(open) {
  if (chatZone() === 'in') inOpen = open;
  else outOpen = open;
}

/** 局外和局内各有自己的记录、输入和页签，按当前是否已进入对局接到同一套逻辑上。 */
function bindZoneRefs() {
  if (chatZone() === 'in') {
    refs.chatLog = document.getElementById('inChatLog');
    refs.chatInput = document.getElementById('inChatInput');
    refs.chatInputRow = document.getElementById('inChatInputRow');
    refs.sendBtn = document.getElementById('inSendBtn');
    refs.chatTabs = document.getElementById('inChatTabs');
    return;
  }
  refs.chatLog = document.getElementById('chatLog');
  refs.chatInput = document.getElementById('chatInput');
  refs.chatInputRow = document.getElementById('chatInputRow');
  refs.sendBtn = document.getElementById('sendBtn');
  refs.chatTabs = document.getElementById('chatTabs');
}

function activePanel() {
  return document.getElementById(chatZone() === 'in' ? 'inChatPanel' : 'chatPanel');
}
function channelVisibleToMe(channel) {
  if (inGameView()) {
    if (channel === 'vassal') return chat.faction.vassal === true;
    if (channel === 'cabinet') return chat.faction.cabinet === true;
    return channel === 'pm';
  }
  return channel === 'public';
}

function ensureVisibleChannel() {
  if (inGameView()) {
    if (channelVisibleToMe(chat.channel)) return;
    chat.channel = 'pm';
    chat.pmView = 'list';
    chat.pmTarget = '';
    return;
  }
  if (chat.channel !== 'public') chat.channel = 'public';
}

/** cell 内的操作图标：统一使用纵向更多操作符号 */
const CELL_ACTION_ICONS = {
  player: '<path d="M8 3.7v.01M8 8v.01M8 12.3v.01" />',
};

function cellActionIcon(kind) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'cell-action-icon');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = CELL_ACTION_ICONS[kind] || '';
  return svg;
}

function unreadCount(channel) {
  if (channel === 'pm') {
    let total = 0;
    for (const n of pmUnread.values()) total += n;
    return total;
  }
  return unread[channel] || 0;
}

function chatKey() {
  if (chat.channel === 'pm') return chat.pmTarget;
  return '';
}

/** 还在游戏大厅选房时，房间频道不列出任何玩家 */
function inSelectedRoom() {
  return !!net.roomId;
}

/**
 * 房间频道的可选玩家：只有进入房间后，才列出这一间房间里的其他玩家。
 * 对局中取本局参与者（含离线/已退出的人）；未开局时取当前房间的入座玩家。
 * online 由大厅在线名单决定，inRoom 由是否仍在本局/是否入座决定。
 */
function pmPlayers() {
  if (!inSelectedRoom()) return [];
  const onlineById = new Map(lobby.players.filter((p) => p && p.id).map((p) => [p.id, p]));
  if (roundRoster.players.length) {
    return roundRoster.players
      .filter((p) => p && p.id && p.id !== me.id)
      .map((p) => {
        const onlineRow = onlineById.get(p.id);
        // 对局中大厅名单可能还没刷新：优先用本局快照里的 online，其次按「仍在本局」判断
        const online = onlineRow ? true : p.online === undefined ? !p.outOfRound : !!p.online;
        const inRoom = !p.outOfRound && (!onlineRow || onlineRow.inGame !== false);
        return { ...p, online, inRoom };
      });
  }
  return lobby.players
    .filter((p) => p && p.id && p.id !== me.id)
    .map((p) => {
      const inRoom = p.role === 'player' && Number(p.seat) > 0;
      return { ...p, online: true, inRoom };
    });
}

function lordNameOf(player) {
  if (!player) return '';
  if (player.lordName) return player.lordName;
  if (player.lord && player.lord.name) return player.lord.name;
  return '';
}

/** 局内房间频道：玩家名(主公名)。还没有主公时只显示玩家名。 */
function roomSpeakerLabel(player, fallbackName = '') {
  const name = (player && (player.name || player.id)) || fallbackName || '玩家';
  const lord = lordNameOf(player);
  return lord ? `${name}(${lord})` : name;
}

function playerRowById(id) {
  if (!id) return null;
  return roundRoster.players.find((player) => player && player.id === id)
    || lobby.players.find((player) => player && player.id === id)
    || null;
}

function roomChatLabel(entry) {
  const id = (entry && entry.id) || (entry && entry.mine ? me.id : '');
  const known = playerRowById(id);
  const name = (known && known.name)
    || (entry && entry.mine ? me.name : (entry && entry.name))
    || '玩家';
  return roomSpeakerLabel(known, name);
}

/** 附庸 / 内阁频道：玩家名(主公名)。还没有主公时只显示玩家名。 */
function factionSpeakerLabel(entry) {
  const id = (entry && entry.id) || (entry && entry.mine ? me.id : '');
  const known = playerRowById(id);
  const name = (known && known.name)
    || (entry && entry.mine ? me.name : (entry && entry.name))
    || '玩家';
  const lord = lordNameOf(known);
  return lord ? `${name}(${lord})` : name;
}

function pmName(id) {
  const player = pmPlayers().find((p) => p.id === id) || playerRowById(id);
  if (!player) return '';
  if (inGameView()) return roomSpeakerLabel(player);
  return player.name || player.id;
}

function roomFeedOpen() {
  return inGameView() && chat.channel === 'pm' && chat.pmView === 'list';
}

function applyChatView() {
  bindZoneRefs();
  ensureVisibleChannel();
  if (isOverflowPlayer() && chat.channel === 'pm') {
    chat.pmView = 'list';
    chat.pmTarget = '';
  }
  const isPm = chat.channel === 'pm';
  const pmListMode = isPm && chat.pmView === 'list';
  const roomFeed = roomFeedOpen();
  const systemMode = chat.channel === 'system';
  const inPrivate = isPm && chat.pmView === 'chat';
  if (refs.pmTools) refs.pmTools.hidden = !inPrivate;
  if (refs.pmBackBtn) refs.pmBackBtn.hidden = !inPrivate;
  if (refs.chatLog) refs.chatLog.hidden = pmListMode && !roomFeed;
  // 列表态和系统频道都没有输入行：系统频道只接收，不发送。房间列表同时可以发到本房间。
  if (refs.chatInputRow) refs.chatInputRow.hidden = (pmListMode && !roomFeed) || systemMode;
  if (refs.chatInput) {
    const channel = chat.channel;
    refs.chatInput.placeholder =
      channel === 'public'
        ? '发到公共频道…（Enter 发送）'
        : channel === 'room' || roomFeed
          ? '发到房间…（Enter 发送）'
        : channel === 'pm'
          ? (chat.pmView === 'chat' && chat.pmTarget
            ? `发给 ${pmName(chat.pmTarget) || '对方'}…（Enter 发送）`
            : '选择一位房间玩家开始私聊')
          : channel === 'system'
            ? '系统频道不可发送消息'
            : channel === 'vassal'
              ? `发到${chat.faction.rootName || '本势力'}的附庸频道…（Enter 发送）`
              : channel === 'cabinet'
                ? `发到${chat.faction.rootName || '本势力'}的内阁频道…（Enter 发送）`
                : '发到房间…（Enter 发送）';
  }
}

function chatLogOf(channel, key) {
  if (channel === 'public') return chat.publicLog;
  if (channel === 'room') return chat.roomLog;
  if (channel === 'system') return chat.systemLog;
  if (channel === 'vassal') return chat.vassalLog;
  if (channel === 'cabinet') return chat.cabinetLog;
  if (!key) return [];
  if (!chat.pmLogs.has(key)) chat.pmLogs.set(key, []);
  return chat.pmLogs.get(key);
}

function updateTabs() {
  bindZoneRefs();
  ensureVisibleChannel();
  for (const tab of refs.chatTabs.querySelectorAll('.chat-tab')) {
    const ch = tab.dataset.channel;
    tab.hidden = !channelVisibleToMe(ch);
    const count = ch === 'pm' || ch === 'room' || ch === 'vassal' || ch === 'cabinet'
      ? unreadCount(ch)
      : 0;
    const label = ch === 'system' && rankTabMode()
      ? '排行榜'
      : ch === 'pm' && inHallChat()
        ? '好友'
        : CHAT_TAB_LABELS[ch];
    tab.replaceChildren(document.createTextNode(label));
    if (count > 0 && channelVisibleToMe(ch)) {
      const dot = document.createElement('span');
      dot.className = 'chat-tab-dot';
      dot.setAttribute('aria-label', `${count} 条未读`);
      tab.append(dot);
      tab.title = `${count} 条未读`;
    } else {
      tab.removeAttribute('title');
    }
    tab.classList.toggle('active', ch === chat.channel);
  }
}

function emptyHint() {
  if (chat.channel === 'public') return '公共频道：这里只显示玩家发言。';
  if (chat.channel === 'room' || roomFeedOpen()) return '房间频道：这里显示本房间的发言。';
  if (chat.channel === 'system') return '系统频道：暂无系统消息。';
  if (chat.channel === 'vassal') return '附庸频道还没有消息。';
  if (chat.channel === 'cabinet') return '内阁频道还没有消息。';
  if (chat.channel === 'pm') {
    const peer = pmName(chat.pmTarget);
    return peer ? `与 ${peer} 还没有私聊记录。` : '从对局玩家列表中选择一位开始私聊。';
  }
  return '这里还没有消息。';
}

function rankStarIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', 'rank-star');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M8 1.2 9.9 5.6l4.8.4-3.7 3.1 1.1 4.7L8 11.4 3.9 13.8 5 9.1 1.3 6l4.8-.4L8 1.2Z');
  svg.append(path);
  return svg;
}

function rankDisplayName(name) {
  const names = ['庶民', '男爵', '子爵', '伯爵', '侯爵', '公爵', '王爵', '帝皇'];
  const shorts = ['庶', '男', '子', '伯', '侯', '公', '王', '皇'];
  const text = name === '庶爵' ? '庶民' : (name || '庶民');
  if (names.includes(text)) return text;
  const index = shorts.indexOf(text);
  return index >= 0 ? names[index] : text;
}

function rankCard(player) {
  const card = document.createElement('li');
  card.className = 'rank-card';
  const no = document.createElement('span');
  no.className = 'rank-card-no';
  no.textContent = String(player.rank);
  const avatar = player.avatar ? avatarElement(player, 'rank-card-avatar') : document.createElement('span');
  if (!player.avatar) avatar.className = 'rank-card-avatar';
  const body = document.createElement('div');
  body.className = 'rank-card-body';
  const name = document.createElement('strong');
  name.className = 'rank-card-name';
  name.textContent = player.name || '玩家';
  const meta = document.createElement('div');
  meta.className = 'rank-card-meta';
  const title = document.createElement('span');
  title.className = 'rank-card-title';
  const tierName = rankDisplayName(player.tierName || '庶民');
  title.textContent = player.title ? `爵位：${tierName} · ${player.title}` : `爵位：${tierName}`;
  const stars = document.createElement('span');
  stars.className = 'rank-card-stars';
  const count = Math.max(0, Number(player.stars) || 0);
  stars.setAttribute('aria-label', `${count}星`);
  const shown = Math.min(count, 10);
  for (let i = 0; i < shown; i += 1) stars.append(rankStarIcon());
  if (count > shown) {
    const more = document.createElement('span');
    more.textContent = String(count);
    stars.append(more);
  }
  meta.append(title, stars);
  body.append(name, meta);
  card.append(no, avatar, body);
  return card;
}

let rankBoardRequest = 0;
let renderedRankTab = null;

async function renderRankBoard() {
  if (!refs.chatLog) return;
  const request = ++rankBoardRequest;
  refs.chatLog.replaceChildren();
  const loading = document.createElement('li');
  loading.className = 'empty-line';
  loading.textContent = '正在读取排行榜…';
  refs.chatLog.append(loading);
  try {
    const res = await fetch('/api/leaderboard', { cache: 'no-store' });
    const data = await res.json();
    if (request !== rankBoardRequest || chat.channel !== 'system' || !rankTabMode()) return;
    const players = Array.isArray(data.players) ? data.players.slice(0, 100) : [];
    refs.chatLog.replaceChildren();
    if (!players.length) {
      const empty = document.createElement('li');
      empty.className = 'empty-line';
      empty.textContent = '还没有段位';
      refs.chatLog.append(empty);
      return;
    }
    for (const player of players) refs.chatLog.append(rankCard(player));
  } catch (err) {
    if (request !== rankBoardRequest) return;
    refs.chatLog.replaceChildren();
    const failed = document.createElement('li');
    failed.className = 'empty-line';
    failed.textContent = '排行榜加载失败';
    refs.chatLog.append(failed);
    console.warn('[chat] 拉取排行榜失败', err);
  }
}

function latestPublicLine() {
  const log = chat.publicLog;
  for (let i = log.length - 1; i >= 0; i -= 1) {
    const entry = log[i];
    if (!entry || entry.sys) continue;
    const name = entry.mine ? '我' : (entry.name || '玩家');
    return `${name}：${entry.text || ''}`;
  }
  return '';
}

function latestRoomLine() {
  const log = chat.roomLog;
  for (let i = log.length - 1; i >= 0; i -= 1) {
    const entry = log[i];
    if (!entry || entry.sys) continue;
    return `${roomChatLabel(entry)}：${entry.text || ''}`;
  }
  return '';
}

function syncChatPeek() {
  const outText = document.getElementById('chatPeekText');
  if (outText) outText.textContent = latestPublicLine();
  const outBtn = document.getElementById('chatToggleBtn');
  if (outBtn) outBtn.classList.toggle('has-unread', !outOpen && unread.public > 0);

  const inText = document.getElementById('inChatPeekText');
  if (inText) inText.textContent = latestRoomLine();
  const inBtn = document.getElementById('inChatToggleBtn');
  const inUnread = unreadCount('pm') + (unread.vassal || 0) + (unread.cabinet || 0) + (unread.system || 0);
  if (inBtn) inBtn.classList.toggle('has-unread', !inOpen && inUnread > 0);
}

let inSheetTimer = 0;
let inSheetEnd = null;

function clearInSheetWait() {
  if (inSheetTimer) {
    window.clearTimeout(inSheetTimer);
    inSheetTimer = 0;
  }
  const sheet = document.getElementById('inChatSheet');
  if (inSheetEnd && sheet) sheet.removeEventListener('transitionend', inSheetEnd);
  inSheetEnd = null;
}

/** 局内聊天区展开后，顶边停在屏幕中线偏下，和目标面板底边之间留出空隙。 */
function fitInChatSheet() {
  const panel = document.getElementById('inChatPanel');
  const dock = document.getElementById('inChatDock');
  if (!panel || !dock || panel.hidden) return;
  const dockRect = dock.getBoundingClientRect();
  if (!dockRect.height) return;
  const split = parseFloat(getComputedStyle(panel).getPropertyValue('--goal-chat-gap')) || 0;
  const gap = parseFloat(getComputedStyle(panel).rowGap || getComputedStyle(panel).gap) || 0;
  const stage = document.getElementById('mobileStage');
  const stageRect = stage?.getBoundingClientRect();
  const scale = stage && stage.offsetWidth && stageRect ? stageRect.width / stage.offsetWidth : 1;
  const stageTop = stageRect ? stageRect.top : 0;
  const viewH = stage ? stage.offsetHeight : window.innerHeight;
  const dockTop = (dockRect.top - stageTop) / scale;
  const goal = document.getElementById('goalPanel');
  const goalOpen = !!(goal && !goal.hidden && !goal.classList.contains('is-collapsed') && !goal.classList.contains('is-chat-hidden'));
  const top = parseFloat(getComputedStyle(panel).getPropertyValue('--chat-panel-top')) || 0;
  const limit = stage && !goalOpen ? top : viewH / 2 + split / 2;
  const max = Math.max(0, Math.floor(dockTop - gap - limit));
  panel.style.setProperty('--in-chat-sheet-max', `${max}px`);
}

function watchInChatFit() {
  const fit = () => fitInChatSheet();
  fit();
  window.addEventListener('resize', fit);
  const goal = document.getElementById('goalPanel');
  if (goal) {
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(fit).observe(goal);
    goal.addEventListener('transitionend', fit);
  }
  document.addEventListener('rts-in-chat-open', fit);
  document.addEventListener('rts-goal-layout', fit);
}

function settleInChatSheet(open, immediate) {
  const panel = document.getElementById('inChatPanel');
  const sheet = document.getElementById('inChatSheet');
  if (!panel || !sheet) return;
  fitInChatSheet();
  clearInSheetWait();
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finishClose = () => {
    if (panel.classList.contains('is-open')) return;
    sheet.hidden = true;
    document.dispatchEvent(new CustomEvent('rts-in-chat-open', { detail: false }));
  };
  if (!open && (immediate || reduce || sheet.hidden)) {
    panel.classList.remove('is-open');
    sheet.hidden = true;
    return;
  }
  if (open) {
    sheet.hidden = false;
    if (immediate || reduce || panel.classList.contains('is-open')) {
      panel.classList.add('is-open');
      return;
    }
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => panel.classList.add('is-open')));
    return;
  }
  panel.classList.remove('is-open');
  inSheetEnd = (event) => {
    if (event.target !== sheet || event.propertyName !== 'max-height') return;
    clearInSheetWait();
    finishClose();
  };
  sheet.addEventListener('transitionend', inSheetEnd);
  inSheetTimer = window.setTimeout(() => {
    clearInSheetWait();
    finishClose();
  }, 420);
}

function setChatOpen(open) {
  const wasOpen = zoneOpen();
  setZoneOpen(open);
  bindZoneRefs();
  const panel = activePanel();
  const sheet = panel?.querySelector('.chat-sheet');
  if (!panel || !sheet) return;
  if (panel.id === 'inChatPanel') settleInChatSheet(open, false);
  else {
    panel.classList.toggle('is-open', open);
    sheet.hidden = !open;
  }
  if (open && !channelVisibleToMe(chat.channel)) setChannel('public');
  else if (open) {
    ensureVisibleChannel();
    applyChatView();
    renderChat();
  }
  syncChatPeek();
  if (chatZone() === 'in' && wasOpen !== open && (open || sheet.hidden)) {
    document.dispatchEvent(new CustomEvent('rts-in-chat-open', { detail: open }));
  }
}

/** 切到别的界面时收起聊天弹窗、好友列表，并通知好友邀请面板关掉。 */
export function dismissHallPopups() {
  if (zoneOpen()) setChatOpen(false);
  const rail = document.getElementById('friendRail');
  if (rail) rail.hidden = true;
  document.getElementById('playerActionMask')?.remove();
  for (const mask of document.querySelectorAll('[data-friend-request]')) {
    if (mask.dataset.friendRequest) friendPromptIds.delete(mask.dataset.friendRequest);
    mask.remove();
  }
  document.dispatchEvent(new CustomEvent('hall-dismiss-popups'));
}

const HALL_CHAT_HIDDEN_PAGES = ['shopPage', 'stargazePage', 'generalPage', 'bagPage', 'guidePage', 'settingsPage', 'profilePage', 'workshopPage', 'rankedPage', 'createRoomPage'];

/** 商城、观星、主公、背包、设置、个人信息、排位介绍、创建房间不显示局外聊天区。大厅、房间、匹配组队、排位组队保留。 */
function hallPageHidesChat() {
  const boot = document.getElementById('hallBootLoad');
  if (boot && !boot.hidden) return true;
  return HALL_CHAT_HIDDEN_PAGES.some((id) => {
    const node = document.getElementById(id);
    if (!node || node.hidden) return false;
    if (id === 'settingsPage') {
      const profile = document.getElementById('profilePage');
      return !!(profile && !profile.hidden);
    }
    return true;
  });
}

/** 对局开始时换成局内聊天区，回到大厅或房间时换回局外聊天区。展开状态各自保留。 */
export function syncChatZone() {
  const zone = chatZone();
  const out = document.getElementById('chatPanel');
  const inn = document.getElementById('inChatPanel');
  if (out) out.hidden = zone !== 'out' || hallPageHidesChat();
  if (inn) inn.hidden = zone !== 'in';
  if (zone === shownZone) return;
  shownZone = zone;
  bindZoneRefs();
  ensureVisibleChannel();
  const panel = activePanel();
  const sheet = panel?.querySelector('.chat-sheet');
  const open = zoneOpen();
  if (panel && panel.id === 'inChatPanel') settleInChatSheet(open, true);
  else {
    if (panel) panel.classList.toggle('is-open', open);
    if (sheet) sheet.hidden = !open;
  }
  applyChatView();
  updateTabs();
  renderPmTargets();
  if (open) renderChat();
  syncChatPeek();
  if (zone === 'in') document.dispatchEvent(new CustomEvent('rts-in-chat-open', { detail: open }));
  fitInChatSheet();
}

function friendStatusOf(player) {
  if (!player || player.online === false) return { text: '离线', kind: 'off' };
  if (player.inGame) return { text: '游戏中', kind: 'play' };
  return { text: '在线', kind: 'on' };
}

function renderFriendRail() {
  const list = document.getElementById('friendRailList');
  const count = document.getElementById('friendRailCount');
  if (!list) return;
  const online = friends.filter((player) => player.online).length;
  if (count) count.textContent = `${online}/${friends.length}`;
  list.replaceChildren();
  if (!friends.length) {
    const empty = document.createElement('li');
    empty.className = 'friend-rail-empty';
    empty.textContent = '还没有好友';
    list.append(empty);
    return;
  }
  for (const player of friends) {
    const status = friendStatusOf(player);
    const li = document.createElement('li');
    li.className = `friend-rail-item${status.kind === 'off' ? ' is-off' : ''}`;
    const main = document.createElement('span');
    main.className = 'friend-rail-main';
    const name = document.createElement('strong');
    name.textContent = player.name || player.id;
    const meta = document.createElement('span');
    meta.className = `friend-rail-status is-${status.kind}`;
    meta.textContent = status.text;
    main.append(name, meta);
    li.append(avatarElement(player, 'friend-rail-avatar'), main);
    list.append(li);
  }
}

export function listFriends() {
  return friends.slice();
}

export function toggleFriendRail() {
  const rail = document.getElementById('friendRail');
  if (!rail) return;
  if (!rail.hidden) {
    rail.hidden = true;
    return;
  }
  rail.hidden = false;
  renderFriendRail();
  rail.classList.remove('is-entering');
  void rail.offsetWidth;
  rail.classList.add('is-entering');
  rail.addEventListener('animationend', () => rail.classList.remove('is-entering'), { once: true });
}

/** 附庸频道里非领主是附庸，内阁频道里非领主是内阁。领主是势力宗主。 */
function factionSpeakerRole(entry) {
  const id = (entry && entry.id) || (entry && entry.mine ? me.id : '');
  if (id && chat.faction.rootId && String(id) === String(chat.faction.rootId)) return 'lord';
  return chat.channel === 'cabinet' ? 'cabinet' : 'vassal';
}

const FACTION_ROLE_LABEL = { lord: '领主', vassal: '附庸', cabinet: '内阁' };

function factionAvatar(person, entry) {
  const wrap = document.createElement('span');
  wrap.className = 'chat-avatar-wrap';
  const role = factionSpeakerRole(entry);
  const mark = document.createElement('span');
  mark.className = `chat-role-mark is-${role}`;
  mark.textContent = FACTION_ROLE_LABEL[role];
  wrap.append(avatarElement(person, 'chat-avatar'), mark);
  return wrap;
}

function renderChat() {
  bindZoneRefs();
  syncChatPeek();
  const ranking = chat.channel === 'system' && rankTabMode();
  renderedRankTab = ranking;
  if (ranking) {
    renderRankBoard();
    return;
  }
  const roomFeed = roomFeedOpen();
  const log = roomFeed ? chat.roomLog : chatLogOf(chat.channel, chatKey());
  refs.chatLog.replaceChildren();

  if (!log.length) {
    const li = document.createElement('li');
    li.className = 'empty-line';
    li.textContent = emptyHint();
    refs.chatLog.append(li);
    return;
  }

  for (const entry of log) {
    const li = document.createElement('li');
    if (entry.sys) {
      li.className = 'sys';
      li.textContent = entry.text;
    } else {
      const who = document.createElement('strong');
      const roomLine = roomFeed || chat.channel === 'room' || (chat.channel === 'pm' && inGameView());
      const factionLine = chat.channel === 'vassal' || chat.channel === 'cabinet';
      const speaker = factionLine
        ? factionSpeakerLabel(entry)
        : roomLine
          ? roomChatLabel(entry)
          : (entry.mine ? '我' : entry.name);
      who.textContent = `${speaker}：`;
      // 昵称单独一行，发言内容放在昵称下一行
      const msg = document.createElement('span');
      msg.className = 'chat-msg';
      msg.textContent = entry.text;
      if (chat.channel === 'public' || chat.channel === 'room' || roomFeed || factionLine) {
        li.className = 'chat-line';
        const body = document.createElement('div');
        body.className = 'chat-line-body';
        body.append(who, msg);
        const known = entry.id && lobby.players.find((player) => player && player.id === entry.id);
        const self = entry.id && entry.id === me.id;
        const person = {
          id: entry.id,
          name: (self && me.name) || entry.name,
          avatar: entry.avatar || (self && me.avatar) || (known && known.avatar) || '',
          color: entry.color || (self && me.color) || (known && known.color) || '',
          badgeColor: entry.color || (known && known.badgeColor) || '',
        };
        li.append(factionLine ? factionAvatar(person, entry) : avatarElement(person, 'chat-avatar'), body);
        const avatar = li.querySelector('.chat-avatar');
        if (chat.channel === 'public' && avatar && entry.id && entry.id !== me.id) {
          avatar.classList.add('is-action');
          avatar.tabIndex = 0;
          avatar.role = 'button';
          avatar.title = '局外玩家操作';
          avatar.addEventListener('click', () => openHallPlayerActions(entry));
          avatar.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              openHallPlayerActions(entry);
            }
          });
        }
      } else {
        li.append(who, msg);
      }
    }
    refs.chatLog.append(li);
  }
  refs.chatLog.scrollTop = refs.chatLog.scrollHeight;
}

function pushChat(channel, key, entry) {
  const log = chatLogOf(channel, key);
  log.push(entry);
  if (log.length > 60) log.shift();
  const pmListOpen = chat.channel === 'pm' && chat.pmView === 'list' && !roomFeedOpen();
  const viewingRoom = channel === 'room' && (
    (chat.channel === 'room' && chatZone() === 'out') || roomFeedOpen()
  );
  const viewing = viewingRoom || (
    chat.channel === channel &&
    (channel === 'public' || channel === 'system' || channel === 'vassal' || channel === 'cabinet' || key === chatKey()) &&
    !pmListOpen &&
    ((channel === 'public' && chatZone() === 'out') || (channel !== 'public' && chatZone() === 'in'))
  );
  if (viewing) {
    renderChat();
    return;
  }

  if (channel === 'public' || channel === 'system' || channel === 'room') {
    unread[channel] += 1;
  } else if (channel === 'pm') {
    pmUnread.set(key, (pmUnread.get(key) || 0) + 1);
  } else if (channel === 'vassal' || channel === 'cabinet') {
    unread[channel] += 1;
  }
  updateTabs();
  syncChatPeek();
  if (channel === 'pm' && chat.channel === 'pm' && chat.pmView === 'list') renderPmTargets();
}

function cssPlayerId(id) {
  const value = String(id || '');
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value);
  return value.replace(/"/g, '');
}

function paintLordSpeech(playerId) {
  const card = document.querySelector(`#matchLordPlayers .match-lord-player[data-player-id="${cssPlayerId(playerId)}"]`);
  if (!card) return;
  card.querySelector(':scope > .match-lord-bubble')?.remove();
  const current = lordBubbles.get(String(playerId));
  if (!current || current.until <= Date.now()) return;
  const bubble = document.createElement('span');
  bubble.className = 'match-lord-bubble';
  bubble.textContent = current.text;
  card.append(bubble);
}

function showLordSpeech(playerId, text) {
  const id = String(playerId || '');
  if (!id || !text) return;
  const token = ++lordBubbleSerial;
  lordBubbles.set(id, { text: String(text), until: Date.now() + 4500, token });
  paintLordSpeech(id);
  window.setTimeout(() => {
    const current = lordBubbles.get(id);
    if (!current || current.token !== token) return;
    lordBubbles.delete(id);
    paintLordSpeech(id);
  }, 4500);
}

export function restoreLordBubbles(list) {
  if (!list) return;
  const now = Date.now();
  for (const [id, current] of [...lordBubbles]) {
    if (!current || current.until <= now) lordBubbles.delete(id);
  }
  for (const card of list.querySelectorAll('.match-lord-player')) {
    const current = lordBubbles.get(card.dataset.playerId || '');
    if (!current) continue;
    const bubble = document.createElement('span');
    bubble.className = 'match-lord-bubble';
    bubble.textContent = current.text;
    card.append(bubble);
  }
}

/** 追加一条聊天/系统消息：系统提示进「系统」，玩家发言进「公共」 */
export function addChat({ sys, name, text }) {
  pushChat(sys ? 'system' : 'public', '', sys ? { sys: true, text } : { name, text });
}

/** 退出房间后系统频道和房间发言不带到下一间房 */
export function clearSystemChannel() {
  chat.systemLog.length = 0;
  chat.roomLog.length = 0;
  chat.vassalLog.length = 0;
  chat.cabinetLog.length = 0;
  chat.faction = { vassal: false, cabinet: false, rootId: '', rootName: '' };
  unread.system = 0;
  unread.room = 0;
  unread.vassal = 0;
  unread.cabinet = 0;
  lordBubbles.clear();
  if (chat.channel === 'room') chat.channel = 'public';
  syncChatPeek();
  if (!refs.chatTabs || !refs.chatLog) return;
  updateTabs();
  if (chat.channel === 'system' || chat.channel === 'public') renderChat();
}

export function setChannel(channel) {
  bindZoneRefs();
  if (!channelVisibleToMe(channel)) return;
  chat.channel = channel;
  if (channel === 'public' || channel === 'system' || channel === 'room' || channel === 'vassal' || channel === 'cabinet') {
    unread[channel] = 0;
  }
  if (channel === 'pm') {
    chat.pmView = 'list';
    chat.pmTarget = '';
  }
  updateTabs();
  renderPmTargets();
  applyChatView();
  renderChat();
}

/** 主公选择时默认看房间频道，发言出现在这里。 */
export function focusRoomChannel() {
  if (!net.roomId || inGameView() || !channelVisibleToMe('room')) return;
  setChannel('room');
}

let pmListSignature = '';

function pmPlayersSignature(players, overflow, inMatch) {
  let sig = `${overflow ? 1 : 0}\u0001${inMatch ? 1 : 0}\u0001${inHallChat() ? 1 : 0}`;
  for (let i = 0; i < players.length; i += 1) {
    const player = players[i];
    sig += `\u0002${player.id}\u0001${player.name || ''}\u0001${lordNameOf(player)}\u0001${player.online ? 1 : 0}\u0001${player.inRoom ? 1 : 0}\u0001${player.badge || ''}\u0001${player.badgeColor || ''}\u0001${player.factionName || ''}\u0001${player.avatar || ''}\u0001${pmUnread.get(player.id) || 0}`;
  }
  return sig;
}

/** 玩家列表变化后刷新房间频道的玩家列表 */
export function renderPmTargets() {
  if (refs.pmPlayerList) {
    const players = pmPlayers();
    const overflow = isOverflowPlayer();
    const inMatch = lobby.phase === 'playing' || lobby.phase === 'result';
    const signature = pmPlayersSignature(players, overflow, inMatch);
    if (signature === pmListSignature && refs.pmPlayerList.childElementCount) {
      if (chat.pmTarget && !players.some((player) => player.id === chat.pmTarget)) {
        chat.pmTarget = '';
        if (chat.channel === 'pm' && chat.pmView === 'chat') {
          chat.pmView = 'list';
          applyChatView();
        }
      }
      return;
    }
    pmListSignature = signature;
    if (!inMatch) document.getElementById('playerActionMask')?.remove();
    refs.pmPlayerList.replaceChildren();
    if (refs.pmListLabel) {
      refs.pmListLabel.textContent = inHallChat()
        ? '好友'
        : inSelectedRoom()
          ? `房间玩家 · ${players.length} 人`
          : '房间玩家';
    }

    if (overflow) {
      const note = document.createElement('li');
      note.className = 'pm-player-note';
      note.textContent = '候补玩家只能查看玩家列表，补位后才能进入房间私聊。';
      refs.pmPlayerList.append(note);
    }

    if (!players.length) {
      const li = document.createElement('li');
      li.className = 'pm-player-empty';
      li.textContent = inHallChat()
        ? '还没有好友'
        : inSelectedRoom()
          ? '当前房间里没有其他玩家'
          : '进入房间后显示该房间的玩家';
      refs.pmPlayerList.append(li);
    } else {
      for (const p of players) {
        const li = document.createElement('li');
        li.className = 'pm-player-item';
        const muted = !p.online || !p.inRoom;
        if (muted) li.classList.add('is-muted');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pm-player-btn';
        btn.dataset.id = p.id;
        if (overflow) btn.title = '候补玩家暂不能进入房间私聊';

        const main = document.createElement('span');
        main.className = 'pm-player-main';
        const name = document.createElement('strong');
        const inRoomChat = inGameView();
        name.textContent = inRoomChat ? roomSpeakerLabel(p) : (p.name || p.id);
        const meta = document.createElement('small');
        meta.className = 'pm-player-sub';
        const faction = document.createElement('span');
        faction.className = 'pm-player-faction';
        if (p.badge) {
          const glyph = document.createElement('i');
          glyph.style.color = p.badgeColor || 'inherit';
          glyph.textContent = p.badge;
          faction.append(glyph);
        }
        faction.append(document.createTextNode(`势力 ${p.factionName || p.name || p.id}`));
        const status = document.createElement('span');
        const quit = !!p.outOfRound;
        status.className = `pm-player-status${quit || !p.online ? ' is-offline' : ' is-online'}`;
        status.textContent = quit ? '退出' : !p.online ? '离线' : p.inRoom ? '在线' : '不在房间';
        meta.append(faction, status);
        main.append(name, meta);

        const unreadDot = document.createElement('span');
        unreadDot.className = 'pm-unread-dot';
        unreadDot.hidden = !pmUnread.get(p.id) || overflow;
        if (pmUnread.get(p.id) && !overflow) unreadDot.title = `${pmUnread.get(p.id)} 条未读`;

        if (inRoomChat) btn.append(main, unreadDot);
        else btn.append(avatarElement(p, 'pm-player-avatar'), main, unreadDot);

        li.append(btn);
        if (inMatch) {
          const info = document.createElement('button');
          info.type = 'button';
          info.className = 'pm-player-info';
          info.dataset.id = p.id;
          info.disabled = overflow;
          info.setAttribute('aria-label', `${p.name || p.id} 的玩家操作`);
          info.title = overflow ? '候补玩家暂不可操作' : '';
          info.append(cellActionIcon('player'));
          li.append(info);
        }
        refs.pmPlayerList.append(li);
      }
    }
  }

  if (chat.pmTarget && !pmPlayers().some((p) => p.id === chat.pmTarget)) {
    chat.pmTarget = '';
    if (chat.channel === 'pm' && chat.pmView === 'chat') {
      chat.pmView = 'list';
      applyChatView();
    }
  }

  // 候补 ↔ 正式玩家切换后，立即刷新页签可见性与当前频道
  const before = chat.channel;
  updateTabs();
  applyChatView();
  const ranking = chat.channel === 'system' && rankTabMode();
  if (before !== chat.channel || renderedRankTab !== ranking) renderChat();
  if (!document.getElementById('friendRail')?.hidden) renderFriendRail();
}

function openPmChat(id) {
  if (!id || isOverflowPlayer()) return;
  chat.pmTarget = id;
  chat.pmView = 'chat';
  pmUnread.delete(id);
  updateTabs();
  if (inGameView() && !zoneOpen()) setChatOpen(true);
  applyChatView();
  if (refs.chatInput) refs.chatInput.placeholder = `发给 ${pmName(id)}…（Enter 发送）`;
  renderChat();
  refs.chatInput?.focus();
}

function backToPmList() {
  chat.pmView = 'list';
  chat.pmTarget = '';
  refs.chatInput.value = '';
  applyChatView();
  renderPmTargets();
}



/** 玩家操作面板：邀请内阁 / 申请内阁 / 联姻 / 分封领地 */
const vassalRequestCooldowns = new Map();
let playerOpsTimer = null;

function vassalRequestKind(kind) {
  return kind === 'apply' ? 'apply' : 'invite';
}

function vassalRequestLabel(kind) {
  return vassalRequestKind(kind) === 'apply' ? '申请内阁' : '邀请内阁';
}

function cabinetCountOf(playerId) {
  let count = 0;
  for (const row of relations.list || []) {
    if (row && row.cabinet === true && samePlayerId(row.lordId, playerId)) count += 1;
  }
  return count;
}

function cabinetSeatBlock(lordId) {
  const max = Math.max(0, Math.round(Number(vassalCosts.cabinetMax) || 0));
  if (max <= 0) return '当前规则不允许组成内阁';
  if (cabinetCountOf(lordId) >= max) return `内阁人数已满，上限 ${max} 人`;
  return '';
}

function vassalCooldownKey(kind, playerId) {
  return `${vassalRequestKind(kind)}:${playerId}`;
}

function stopPlayerOpsTimer() {
  if (playerOpsTimer) clearInterval(playerOpsTimer);
  playerOpsTimer = null;
}

function vassalRequestCooldownLeft(kind, playerId) {
  const key = vassalCooldownKey(kind, playerId);
  const until = Number(vassalRequestCooldowns.get(key) || 0);
  if (until <= Date.now()) {
    vassalRequestCooldowns.delete(key);
    return 0;
  }
  return Math.max(1, Math.ceil((until - Date.now()) / 1000));
}

function samePlayerId(a, b) {
  return String(a || '') !== '' && String(a) === String(b || '');
}

function relationByVassal(playerId) {
  return (relations.list || []).find((row) => row && samePlayerId(row.vassalId, playerId)) || null;
}

function playerHasLord(playerId) {
  return !!relationByVassal(playerId);
}

function playerIsLord(playerId) {
  return (relations.list || []).some((row) => row && samePlayerId(row.lordId, playerId));
}

function playerIsAbove(ancestorId, playerId) {
  const seen = new Set();
  let cursor = String(playerId || '');
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const row = relationByVassal(cursor);
    if (!row || !row.lordId) return false;
    if (samePlayerId(row.lordId, ancestorId)) return true;
    cursor = String(row.lordId);
  }
  return false;
}

function vassalRequestBlock(kind, playerId) {
  if (vassalRequestKind(kind) === 'apply') {
    if (playerHasLord(me.id)) return '你已有领主，不能申请内阁';
    if (playerIsLord(me.id)) return '你已是领主，不能申请内阁';
    if (playerIsAbove(me.id, playerId)) return '对方是你的附庸，不能申请内阁';
    if (playerHasLord(playerId)) return '对方已有领主，不能接受申请内阁';
    return cabinetSeatBlock(playerId);
  }
  if (playerHasLord(me.id)) return '你已有领主，不能邀请内阁';
  const targetRel = relationByVassal(playerId);
  if (targetRel && targetRel.cabinet === true) return '对方已是内阁，不能邀请内阁';
  if (playerHasLord(playerId)) return '对方已有领主，不能邀请内阁';
  if (playerIsLord(playerId)) return '对方已是领主，不能邀请内阁';
  if (playerIsAbove(playerId, me.id)) return '对方是你的领主，不能邀请内阁';
  return cabinetSeatBlock(me.id);
}

function paintVassalRequestButton(btn, playerId, kind) {
  if (!btn) return;
  const mode = vassalRequestKind(kind || btn.dataset.vassalKind);
  const label = vassalRequestLabel(mode);
  const blocked = vassalRequestBlock(mode, playerId);
  if (blocked) {
    btn.disabled = true;
    btn.textContent = label;
    btn.title = blocked;
    return;
  }
  const left = vassalRequestCooldownLeft(mode, playerId);
  if (left > 0) {
    btn.disabled = true;
    btn.textContent = `${label} ${left}s`;
    btn.title = `还需 ${left} 秒才能再次向该玩家${label}`;
    return;
  }
  btn.disabled = false;
  btn.textContent = label;
  btn.title = mode === 'apply'
    ? '申请成为对方的内阁。对方成为领主，税收为 0'
    : '邀请对方直接成为你的内阁，税收为 0';
}

function isFriend(id) {
  return friends.some((player) => player && player.id === id);
}

function paintHallFriendButton(btn, playerId) {
  if (!btn) return;
  if (isFriend(playerId)) {
    btn.disabled = false;
    btn.textContent = '删除好友';
    btn.title = '双方同时解除好友关系';
    return;
  }
  if (outgoingFriendIds.has(playerId)) {
    btn.disabled = true;
    btn.textContent = '已申请';
    btn.title = '等待对方同意';
    return;
  }
  btn.disabled = false;
  btn.textContent = '添加好友';
  btn.title = '向对方发送好友申请';
}

function openHallPlayerActions(entry) {
  if (!entry || !entry.id || entry.id === me.id) return;
  const old = document.getElementById('hallPlayerActionMask');
  if (old) old.remove();
  const mask = document.createElement('div');
  mask.id = 'hallPlayerActionMask';
  mask.className = 'modal-mask';
  const card = document.createElement('div');
  card.className = 'modal-card chat-modal-card';
  const title = document.createElement('h2');
  title.textContent = '局外玩家操作';
  const desc = document.createElement('p');
  desc.textContent = `目标：${entry.name || entry.id}`;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'ghost ops-btn';
  btn.dataset.hallFriend = '1';
  btn.dataset.targetId = entry.id;
  paintHallFriendButton(btn, entry.id);
  btn.addEventListener('click', () => {
    if (btn.disabled) return;
    if (isFriend(entry.id)) {
      net.send({ t: 'friend-remove', to: entry.id });
      return;
    }
    net.send({ t: 'friend-add', to: entry.id });
    outgoingFriendIds.add(entry.id);
    paintHallFriendButton(btn, entry.id);
  });
  const invite = document.createElement('button');
  invite.type = 'button';
  invite.className = 'ghost ops-btn';
  invite.textContent = '邀请组队';
  const note = document.createElement('p');
  note.className = 'chat-ops-note';
  invite.addEventListener('click', async () => {
    if (invite.disabled) return;
    const uid = uidFromPlayerId(entry.id);
    if (!uid) {
      note.textContent = '找不到这位玩家';
      return;
    }
    invite.disabled = true;
    const { invitePartyMember } = await import('./matchmaking.js');
    const result = await invitePartyMember(uid);
    note.textContent = result && result.ok
      ? `已邀请${entry.name || '玩家'}`
      : ((result && result.error) || '邀请失败');
    if (!result || !result.ok) invite.disabled = false;
  });
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'ghost';
  close.textContent = '关闭';
  close.addEventListener('click', () => mask.remove());
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  actions.append(btn, invite, close);
  card.append(title, desc, note, actions);
  mask.append(card);
  mask.addEventListener('click', (event) => {
    if (event.target === mask) mask.remove();
  });
  document.body.append(mask);
}

function showFriendRequest(msg) {
  const from = msg && msg.from;
  if (!from || !from.id || from.id === me.id) return;
  if (friendPromptIds.has(from.id) || document.querySelector(`[data-friend-request="${from.id}"]`)) return;
  friendPromptIds.add(from.id);
  const mask = document.createElement('div');
  mask.className = 'modal-mask';
  mask.dataset.friendRequest = from.id;
  const card = document.createElement('div');
  card.className = 'modal-card chat-modal-card';
  const title = document.createElement('h2');
  title.textContent = '添加好友';
  const desc = document.createElement('p');
  desc.textContent = `${from.name || from.id} 请求添加你为好友`;
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const reject = document.createElement('button');
  reject.type = 'button';
  reject.className = 'ghost';
  reject.textContent = '拒绝';
  const closePrompt = () => {
    friendPromptIds.delete(from.id);
    mask.remove();
  };
  reject.addEventListener('click', () => {
    net.send({ t: 'friend-reject', from: from.id });
    closePrompt();
  });
  const accept = document.createElement('button');
  accept.type = 'button';
  accept.textContent = '同意';
  accept.addEventListener('click', () => {
    net.send({ t: 'friend-accept', from: from.id });
    closePrompt();
  });
  actions.append(reject, accept);
  card.append(title, desc, actions);
  mask.append(card);
  mask.addEventListener('click', (event) => {
    if (event.target === mask) closePrompt();
  });
  document.body.append(mask);
}

function applyFriends(msg) {
  friends.splice(0, friends.length, ...((msg && msg.friends) || []).filter((player) => player && player.id && player.id !== me.id));
  outgoingFriendIds.clear();
  for (const id of (msg && msg.outgoing) || []) {
    if (id) outgoingFriendIds.add(id);
  }
  for (const id of [...friendPromptIds]) {
    if (isFriend(id)) friendPromptIds.delete(id);
  }
  renderFriendRail();
  const btn = document.querySelector('#hallPlayerActionMask [data-hall-friend]');
  if (btn) paintHallFriendButton(btn, btn.dataset.targetId);
}

function openPlayerActions(playerId) {
  if (isOverflowPlayer()) return;
  if (lobby.phase !== 'playing' && lobby.phase !== 'result') return;
  const player = pmPlayers().find((p) => p.id === playerId);
  if (!player) return;
  if (document.getElementById('playerActionMask')) document.getElementById('playerActionMask').remove();
  stopPlayerOpsTimer();

  const mask = document.createElement('div');
  mask.id = 'playerActionMask';
  mask.className = 'modal-mask';

  const card = document.createElement('div');
  card.className = 'modal-card chat-modal-card';
  const title = document.createElement('h2');
  title.textContent = '玩家操作';
  const desc = document.createElement('p');
  desc.textContent = `目标：${player.name || player.id}`;

  const grid = document.createElement('div');
  grid.className = 'chat-ops-grid';
  const targetHasCity = Boolean(
    player.city || (Array.isArray(player.cities) && player.cities.length),
  );
  const ownRow = roundRoster.players.find((p) => p && p.id === me.id);
  const myOwnCities = Array.isArray(ownRow && ownRow.cities)
    ? ownRow.cities
    : ownRow && ownRow.city
      ? [ownRow.city]
      : [];
  const myMainCityId = ownRow?.city?.id || myOwnCities[0]?.id || '';
  // 主城不可分封：只允许把副城封给无城玩家
  const myEnfeoffCities = myOwnCities.filter((city) => city && city.id !== myMainCityId);
  const inviteLabel = vassalRequestLabel('invite');
  const applyLabel = vassalRequestLabel('apply');
  for (const label of [inviteLabel, applyLabel, '联姻', '分封领地']) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ghost ops-btn';
    btn.textContent = label;
    if (label === '分封领地' && playerHasLord(me.id)) {
      btn.disabled = true;
      btn.title = '你已有领主，不能再分封附庸';
    }
    if (label === '分封领地' && targetHasCity) {
      btn.disabled = true;
      btn.title = '对方已有城池，只有无城池玩家才能接受分封';
    }
    if (label === '分封领地' && !targetHasCity && !myEnfeoffCities.length) {
      btn.disabled = true;
      btn.title = '主城不能分封；你当前没有可分配的副城';
    }
    if (label === inviteLabel || label === applyLabel) {
      const kind = label === applyLabel ? 'apply' : 'invite';
      btn.dataset.vassalRequest = '1';
      btn.dataset.vassalKind = kind;
      btn.dataset.targetId = String(player.id);
      paintVassalRequestButton(btn, player.id, kind);
    }
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      if (label === inviteLabel || label === applyLabel) {
        net.send({
          t: 'vassal-request',
          to: player.id,
          kind: label === applyLabel ? 'apply' : 'invite',
        });
        closePlayerActions();
        return;
      }
      if (label === '联姻') {
        closePlayerActions();
        openKinshipPropose(player);
        return;
      }
      if (label === '分封领地') {
        if (playerHasLord(me.id)) {
          showNotice('你已有领主，不能再分封附庸。');
          closePlayerActions();
          return;
        }
        if (myOwnCities.length < 2) {
          showNotice('至少持有 2 座城（n+1）才能分封领地。');
          closePlayerActions();
          return;
        }
        if (!myEnfeoffCities.length) {
          showNotice('主城不能分封；你当前没有可分配的副城。');
          closePlayerActions();
          return;
        }
        closePlayerActions();
        if (myEnfeoffCities.length === 1) showEnfeoffAssets(player, myEnfeoffCities[0]);
        else showEnfeoffCityChoices(player, myEnfeoffCities);
      }
    });
    grid.append(btn);
  }

  const closePlayerActions = () => {
    stopPlayerOpsTimer();
    mask.remove();
  };
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'ghost';
  close.textContent = '关闭';
  close.addEventListener('click', closePlayerActions);

  card.append(title, desc, grid, close);
  mask.append(card);
  mask.addEventListener('click', (e) => {
    if (e.target === mask) closePlayerActions();
  });
  document.body.append(mask);
  playerOpsTimer = setInterval(() => {
    const buttons = [...mask.querySelectorAll('[data-vassal-request]')];
    if (!buttons.length || !mask.isConnected) {
      stopPlayerOpsTimer();
      return;
    }
    for (const btn of buttons) paintVassalRequestButton(btn, btn.dataset.targetId, btn.dataset.vassalKind);
  }, 250);
}

/** 自己各城库存合计（不含野外行军 / 驻军），与服务端 cityTroopsOfPlayer 同口径 */
function ownCityStockTotal(key) {
  const ownRow = roundRoster.players.find((p) => p && p.id === me.id);
  const cities = Array.isArray(ownRow && ownRow.cities) ? ownRow.cities : [];
  if (!cities.length) return Math.max(0, Math.floor(Number(myResources[key]) || 0));
  let total = 0;
  for (const city of cities) {
    const stock = city && city.resources && typeof city.resources === 'object' ? city.resources : null;
    const raw = stock ? stock[key] : city ? city[key] : 0;
    total += Math.max(0, Math.floor(Number(raw) || 0));
  }
  return total;
}

/** 多座副城时，先选一座再填写留下的钱粮兵。玩家操作面板此时已经关掉。 */
function showEnfeoffCityChoices(player, cities) {
  if (document.getElementById('enfeoffCityMask')) document.getElementById('enfeoffCityMask').remove();
  const mask = document.createElement('div');
  mask.id = 'enfeoffCityMask';
  mask.className = 'modal-mask';
  const card = document.createElement('div');
  card.className = 'modal-card chat-modal-card';
  const title = document.createElement('h2');
  title.textContent = '分封领地';
  const desc = document.createElement('p');
  desc.textContent = `选择要分封给 ${player.name || player.id} 的副城：`;
  const grid = document.createElement('div');
  grid.className = 'chat-ops-grid';
  for (const city of cities) {
    const cityBtn = document.createElement('button');
    cityBtn.type = 'button';
    cityBtn.className = 'ghost ops-btn';
    cityBtn.textContent = `分封「${city.name || city.id}」`;
    cityBtn.addEventListener('click', () => {
      mask.remove();
      showEnfeoffAssets(player, city);
    });
    grid.append(cityBtn);
  }
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'ghost';
  cancel.textContent = '取消';
  cancel.addEventListener('click', () => mask.remove());
  card.append(title, desc, grid, cancel);
  mask.append(card);
  mask.addEventListener('click', (event) => {
    if (event.target === mask) mask.remove();
  });
  document.body.append(mask);
}

/** 分封副城：先让宗主填写要留在城里的钱 / 粮 / 兵（0..城中库存） */
function enfeoffRewardText() {
  const reward = lobby.config && lobby.config.enfeoffReward;
  if (!reward || typeof reward !== 'object') return '';
  const names = { money: '钱', food: '粮', troops: '兵', premium: '元宝', honor: '荣誉' };
  const parts = Object.entries(names)
    .filter(([key]) => Math.floor(Number(reward[key]) || 0) > 0)
    .map(([key, name]) => `${name} ${Math.floor(Number(reward[key]) || 0)}`);
  return parts.length ? `分封成功后你将获得 ${parts.join('、')}。` : '';
}

function showEnfeoffAssets(player, city) {
  if (document.getElementById('enfeoffAssetsMask')) document.getElementById('enfeoffAssetsMask').remove();
  const mask = document.createElement('div');
  mask.id = 'enfeoffAssetsMask';
  mask.className = 'modal-mask';

  const card = document.createElement('div');
  card.className = 'modal-card chat-modal-card';
  const title = document.createElement('h2');
  title.textContent = `分封「${city.name || city.id}」`;
  const desc = document.createElement('p');
  desc.textContent = `留给 ${player.name || player.id} 的钱粮兵会从你的城池库存中扣除（野外部队不参与），城池建筑随城一并转移。${enfeoffRewardText()}`;

  const form = document.createElement('div');
  form.className = 'trade-form';
  const fields = {};
  const specs = [
    { key: 'money', label: '留下钱', max: ownCityStockTotal('money') },
    { key: 'food', label: '留下粮', max: ownCityStockTotal('food') },
    { key: 'troops', label: '留下兵', max: ownCityStockTotal('troops') },
  ];
  for (const spec of specs) {
    const field = document.createElement('div');
    field.className = 'trade-field';
    const label = document.createElement('label');
    label.textContent = `${spec.label}（0–${Math.max(0, Math.floor(spec.max))}）`;
    const input = document.createElement('input');
    input.type = 'number';
    input.min = '0';
    input.max = String(Math.max(0, Math.floor(spec.max)));
    input.step = '1';
    input.value = '0';
    input.inputMode = 'numeric';
    field.append(label, input);
    form.append(field);
    fields[spec.key] = { input, max: Math.max(0, Math.floor(spec.max)) };
  }

  const note = document.createElement('p');
  note.className = 'chat-ops-note';
  note.textContent = `你城中现有：钱 ${ownCityStockTotal('money')} / 粮 ${ownCityStockTotal('food')} / 兵 ${ownCityStockTotal('troops')}（野外部队不计）`;

  const actions = document.createElement('div');
  actions.className = 'chat-ops-actions';
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.className = 'ghost ops-btn';
  confirm.textContent = '确认分封';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'ghost';
  cancel.textContent = '取消';
  cancel.addEventListener('click', () => mask.remove());

  confirm.addEventListener('click', () => {
    const amounts = {};
    for (const spec of specs) {
      const { input, max } = fields[spec.key];
      const value = Number(input.value);
      if (!Number.isInteger(value) || value < 0 || value > max) {
        note.textContent = `${spec.label.replace('留下', '')}必须是 0–${max} 的整数；城中库存不足时不能分封这么多。`;
        input.focus();
        return;
      }
      amounts[spec.key] = value;
    }
    net.send({
      t: 'enfeoff',
      playerId: player.id,
      cityId: city.id,
      money: amounts.money,
      food: amounts.food,
      troops: amounts.troops,
    });
    confirm.disabled = true;
    note.textContent = `已发送分封「${city.name || city.id}」：留下钱 ${amounts.money} / 粮 ${amounts.food} / 兵 ${amounts.troops}。`;
  });

  actions.append(confirm, cancel);
  card.append(title, desc, form, note, actions);
  mask.append(card);
  mask.addEventListener('click', (e) => {
    if (e.target === mask) mask.remove();
  });
  document.body.append(mask);
}

/** 被发起方：内阁请求弹窗（发起人 / 同意 / 拒绝） */
function showVassalRequest(msg) {
  if (!msg || !msg.requestId) return;
  const mask = document.createElement('div');
  mask.className = 'modal-mask';
  const card = document.createElement('div');
  card.className = 'modal-card chat-modal-card';
  const apply = vassalRequestKind(msg.kind) === 'apply';
  const title = document.createElement('h2');
  title.textContent = apply ? '申请内阁' : '邀请内阁';

  const fromName = (msg.from && msg.from.name) || '玩家';
  const fromLine = document.createElement('p');
  fromLine.className = 'group-invite-line';
  fromLine.textContent = `发起人：${fromName}`;
  const desc = document.createElement('p');
  desc.className = 'chat-ops-note';
  desc.textContent = apply
    ? `同意后 ${fromName} 将成为你的内阁，你成为其领主。税收为 0，领主获胜时内阁一并视为胜利。对方的主城和副城仍归对方。拒绝则不建立任何关系。`
    : `同意后你将直接成为 ${fromName} 的内阁。税收为 0，领主获胜时你一并视为胜利。你的主城和副城仍归你。拒绝则不建立任何关系。`;

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const reject = document.createElement('button');
  reject.type = 'button';
  reject.className = 'ghost';
  reject.textContent = '拒绝';
  const accept = document.createElement('button');
  accept.type = 'button';
  accept.className = 'primary';
  accept.textContent = '同意';
  const finish = holdMask(`vassal:${msg.requestId}`, mask, {
    onSettle(agreed) {
      net.send({ t: 'vassal-response', requestId: msg.requestId, accept: agreed });
    },
  });
  reject.addEventListener('click', () => finish(false));
  accept.addEventListener('click', () => finish(true));
  actions.append(reject, accept);

  card.append(title, fromLine, desc, actions);
  mask.append(card);
  mask.addEventListener('click', (e) => {
    if (e.target === mask) finish(false);
  });
}


function sendChat() {
  bindZoneRefs();
  const text = refs.chatInput.value.trim();
  if (!text || chat.channel === 'system') return;

  if (chat.channel === 'public') {
    net.send({ t: 'chat', text });
  } else if (chat.channel === 'room' || (chat.channel === 'pm' && chat.pmView === 'list' && inGameView())) {
    net.send({ t: 'room-chat', text });
  } else if (chat.channel === 'vassal' || chat.channel === 'cabinet') {
    net.send({ t: 'faction-chat', kind: chat.channel, text });
  } else if (chat.channel === 'pm') {
    if (!chat.pmTarget) {
      addChat({ sys: true, text: '先在势力面板的外交页选择私聊对象' });
      return;
    }
    net.send({ t: 'pm', to: chat.pmTarget, text });
  }

  refs.chatInput.value = '';
}

/** 绑定聊天区的 DOM 事件与服务端消息 */
export function initChat() {
  watchInChatFit();
  document.addEventListener('rts-close-in-chat', () => {
    if (chatZone() !== 'in' || !inOpen) return;
    setChatOpen(false);
  });
  for (const id of ['chatPanel', 'inChatPanel']) {
    const root = document.getElementById(id);
    if (!root) continue;
    root.querySelector('.chat-toggle')?.addEventListener('click', () => setChatOpen(!zoneOpen()));
    root.querySelector('.chat-peek')?.addEventListener('click', () => {
      if (document.getElementById('mobileStage') && root.id === 'inChatPanel') setChatOpen(!zoneOpen());
      else setChatOpen(true);
    });
    root.querySelector('.chat-tabs')?.addEventListener('click', (e) => {
      const tab = e.target.closest('.chat-tab');
      if (!tab) return;
      setChannel(tab.dataset.channel);
    });
    root.querySelector('.chat-input-row button')?.addEventListener('click', sendChat);
    root.querySelector('.chat-input-row input')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') sendChat();
    });
  }
  document.getElementById('friendRailClose')?.addEventListener('click', () => {
    const rail = document.getElementById('friendRail');
    if (rail) rail.hidden = true;
  });

  refs.pmPlayerList.addEventListener('click', (e) => {
    const info = e.target.closest('.pm-player-info');
    if (info) {
      openPlayerActions(info.dataset.id);
      return;
    }
    const btn = e.target.closest('.pm-player-btn');
    if (btn) openPmChat(btn.dataset.id);
  });

  refs.pmBackBtn?.addEventListener('click', backToPmList);
  document.addEventListener('rts-diplomacy-tab', () => renderPmTargets());

  net.on('friends', applyFriends);
  net.on('friend-request', showFriendRequest);
  net.on('vassal-request', showVassalRequest);
  net.on('vassal-request-sent', (msg) => {
    if (!msg || !msg.targetId) return;
    const kind = vassalRequestKind(msg.kind);
    if (Number(msg.until) > Date.now()) vassalRequestCooldowns.set(vassalCooldownKey(kind, msg.targetId), Number(msg.until));
    const mask = document.getElementById('playerActionMask');
    if (!mask) return;
    const note = mask.querySelector('[data-player-action-note]');
    const label = vassalRequestLabel(kind);
    if (note) note.textContent = `已向 ${msg.targetName || msg.targetId} ${label}，等待对方同意或拒绝。`;
    const btn = mask.querySelector(`[data-vassal-request][data-vassal-kind="${kind}"]`);
    if (btn) paintVassalRequestButton(btn, msg.targetId, kind);
  });
  net.on('vassal-request-cooldowns', (msg) => {
    for (const row of (msg && msg.cooldowns) || []) {
      if (!row || !row.targetId || !(Number(row.until) > Date.now())) continue;
      vassalRequestCooldowns.set(vassalCooldownKey(row.kind, row.targetId), Number(row.until));
    }
    const mask = document.getElementById('playerActionMask');
    if (!mask) return;
    for (const btn of mask.querySelectorAll('[data-vassal-request]')) {
      paintVassalRequestButton(btn, btn.dataset.targetId, btn.dataset.vassalKind);
    }
  });

  net.on('public-log', (msg) => {
    chat.publicLog.length = 0;
    for (const line of (msg && msg.lines) || []) {
      if (!line || !line.text) continue;
      chat.publicLog.push({
        id: line.id || '',
        name: line.name,
        color: line.color || '',
        avatar: line.avatar || '',
        text: line.text,
      });
    }
    if (chat.publicLog.length > 60) chat.publicLog.splice(0, chat.publicLog.length - 60);
    if (chat.channel === 'public') renderChat();
    else syncChatPeek();
  });
  net.on('chat', (msg) => pushChat('public', '', {
    id: msg.id || '',
    name: msg.name,
    color: msg.color || '',
    avatar: msg.avatar || '',
    text: msg.text,
  }));
  net.on('room-chat', (msg) => {
    pushChat('room', '', {
      id: msg.id || '',
      name: msg.name,
      avatar: msg.avatar || '',
      text: msg.text,
      mine: !!(msg.id && msg.id === me.id),
    });
    showLordSpeech(msg.id, msg.text);
  });
  net.on('sys', (msg) => pushChat('system', '', { sys: true, text: msg.text }));
  net.on('toast', (msg) => {
    const text = String(msg.text || '');
    const tone = msg && ['danger', 'warn', 'good'].includes(msg.tone) ? msg.tone : '';
    const category = msg && ['battle', 'resource', 'loss', 'warn'].includes(msg.category) ? msg.category : '';
    if (text.includes('元宝') || text.includes('追击')) {
      showGameToast(text, tone, category);
      if (text.includes('追击')) pushChat('system', '', { sys: true, text });
      return;
    }
    if (tone || msg.popup || category) {
      showGameToast(text, tone, category);
      pushChat('system', '', { sys: true, text });
      return;
    }
    if (text.includes('附庸') || text.includes('的内阁')) {
      // 附庸请求、结成内阁的结果既要飘 toast，也留在系统频道里可回看
      showGameToast(text);
      pushChat('system', '', { sys: true, text });
    } else {
      pushChat('system', '', { sys: true, text });
    }
  });
  net.on('troop-upkeep', (msg) => {
    const text = msg.text || `粮草不足，已裁减 ${Number(msg.deducted) || 0} 名士兵`;
    showNotice(text);
    pushChat('system', '', { sys: true, text });
  });

  net.on('pm', (msg) => {
    const mine = msg.from.id === me.id;
    const peer = mine ? msg.to.id : msg.from.id;
    pushChat('pm', peer, { mine, id: msg.from.id, name: msg.from.name, text: msg.text });
  });

  net.on('faction-channels', (msg) => {
    const next = {
      vassal: msg.vassal === true,
      cabinet: msg.cabinet === true,
      rootId: String(msg.rootId || ''),
      rootName: String(msg.rootName || ''),
    };
    if (next.rootId !== chat.faction.rootId) {
      chat.vassalLog.length = 0;
      chat.cabinetLog.length = 0;
      unread.vassal = 0;
      unread.cabinet = 0;
    }
    if (!next.vassal) unread.vassal = 0;
    if (!next.cabinet) unread.cabinet = 0;
    chat.faction = next;
    if ((chat.channel === 'vassal' && !next.vassal) || (chat.channel === 'cabinet' && !next.cabinet)) {
      setChannel(inGameView() ? 'pm' : 'public');
      return;
    }
    updateTabs();
    applyChatView();
    if (chat.channel === 'vassal' || chat.channel === 'cabinet') renderChat();
  });
  net.on('faction-chat', (msg) => {
    const kind = msg.kind === 'cabinet' ? 'cabinet' : 'vassal';
    if (kind === 'cabinet' ? !chat.faction.cabinet : !chat.faction.vassal) return;
    if (msg.rootId && chat.faction.rootId && String(msg.rootId) !== chat.faction.rootId) return;
    pushChat(kind, chat.faction.rootId, {
      mine: !!(msg.id && msg.id === me.id),
      id: msg.id || '',
      name: msg.name,
      avatar: msg.avatar || '',
      text: msg.text,
    });
  });
  setChannel('public');
}
