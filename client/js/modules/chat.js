/**
 * 聊天分成两块：局外聊天区只在对局开始前出现，只有公共频道；
 * 局内聊天区只在对局开始后出现，只有房间和群组。
 * 公共频道只收玩家发言，系统频道只收非玩家（服务器/客户端）提示。
 */

import { net } from '../net.js';
import { uidFromPlayerId } from '../accountUrl.js';
import { avatarElement } from './avatar.js';
import { inGameView, lobby, me, myResources, refs, relations, roundRoster } from './state.js';
import { openTradePanel } from './trade.js';
import { openKinshipPropose } from './kinship.js';
import { showNotice } from './march.js';
import { showGameToast } from './modals.js';

const chat = {
  channel: 'public', // public | pm | group | system
  pmView: 'list', // list：房间玩家列表；chat：单人聊天
  membersOpen: false, // 局内房间频道默认只显示发言，点成员图标才展开对局人员
  groupView: 'list', // list：群组列表；chat：群聊
  publicLog: [],
  systemLog: [],
  roomLog: [],
  pmLogs: new Map(), // peerId -> [entry]
  groupLogs: new Map(), // gid -> [entry]
  pmTarget: '',
  groupId: '',
  groups: [],
};
const unread = { public: 0, system: 0, room: 0 };
const lordBubbles = new Map();
let lordBubbleSerial = 0;
const pmUnread = new Map(); // peerId -> 未读条数
const groupUnread = new Map(); // gid -> 未读条数
const friends = [];
const outgoingFriendIds = new Set();
const friendPromptIds = new Set();
let pendingGroupOpen = ''; // 同意邀请后，待 groups 推送到达再进入群聊频道

const CHAT_TAB_LABELS = { public: '公共', room: '房间', pm: '房间', group: '群组', system: '系统' };

/** 游戏大厅和房间里，系统页签改成段位排行榜。对局开始后恢复系统消息。 */
function rankTabMode() {
  return lobby.phase !== 'playing' && lobby.phase !== 'result';
}

/** 还在游戏大厅、没有进入房间时，群组页签隐藏，房间页签改称好友。 */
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
let inGamePeek = '对局里还没有消息';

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
  if (inGameView()) return channel === 'pm' || channel === 'group';
  if (channel === 'room') return !!net.roomId;
  return channel === 'public';
}

function ensureVisibleChannel() {
  if (inGameView()) {
    if (chat.channel === 'pm' || chat.channel === 'group') return;
    chat.channel = 'pm';
    chat.pmView = 'list';
    chat.pmTarget = '';
    return;
  }
  if (chat.channel === 'room' && net.roomId) return;
  if (chat.channel !== 'public') chat.channel = 'public';
}

/** cell 内的操作图标：统一使用纵向更多操作符号 */
const CELL_ACTION_ICONS = {
  player: '<path d="M8 3.7v.01M8 8v.01M8 12.3v.01" />',
  group: '<path d="M8 3.7v.01M8 8v.01M8 12.3v.01" />',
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
  if (channel === 'group') {
    let total = 0;
    for (const n of groupUnread.values()) total += n;
    return total;
  }
  return unread[channel] || 0;
}

function chatKey() {
  if (chat.channel === 'pm') return chat.pmTarget;
  if (chat.channel === 'group') return chat.groupId;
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

/** 局内房间频道：主公名（玩家名）。还没有主公时只显示玩家名。 */
function roomSpeakerLabel(player, fallbackName = '') {
  const name = (player && (player.name || player.id)) || fallbackName || '玩家';
  const lord = lordNameOf(player);
  return lord ? `${lord}（${name}）` : name;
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

function pmName(id) {
  const player = pmPlayers().find((p) => p.id === id) || playerRowById(id);
  if (!player) return '';
  if (inGameView()) return roomSpeakerLabel(player);
  return player.name || player.id;
}

/** 只显示自己是成员的群组；非成员不展示 */
function visibleGroups() {
  return chat.groups.filter((g) => Array.isArray(g.memberIds) && g.memberIds.includes(me.id));
}

function groupName(id) {
  const group = chat.groups.find((g) => g.id === id);
  return group ? group.name : '';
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
  const isGroup = chat.channel === 'group';
  const pmListMode = isPm && chat.pmView === 'list';
  const roomFeed = roomFeedOpen();
  const groupListMode = isGroup && chat.groupView === 'list';
  const systemMode = chat.channel === 'system';
  const showMembers = pmListMode && chat.membersOpen;
  if (refs.pmTools) refs.pmTools.hidden = !isPm;
  if (refs.pmListLabel) refs.pmListLabel.hidden = !pmListMode;
  if (refs.pmBackBtn) refs.pmBackBtn.hidden = !(isPm && chat.pmView === 'chat');
  if (refs.pmPlayerList) refs.pmPlayerList.hidden = !showMembers;
  if (refs.pmMembersBtn) {
    refs.pmMembersBtn.hidden = !pmListMode;
    const open = showMembers;
    refs.pmMembersBtn.classList.toggle('is-open', open);
    refs.pmMembersBtn.setAttribute('aria-pressed', open ? 'true' : 'false');
    const membersLabel = open ? '关闭成员列表' : '房间成员';
    refs.pmMembersBtn.title = membersLabel;
    refs.pmMembersBtn.setAttribute('aria-label', membersLabel);
  }
  if (refs.groupTools) refs.groupTools.hidden = !(isGroup && chat.groupView === 'chat');
  if (refs.groupList) refs.groupList.hidden = !groupListMode;
  if (refs.groupCreateBtn) refs.groupCreateBtn.hidden = !groupListMode;
  if (refs.chatLog) refs.chatLog.hidden = (pmListMode && !roomFeed) || groupListMode;
  // 列表态和系统频道都没有输入行：系统频道只接收，不发送。房间列表同时可以发到本房间。
  if (refs.chatInputRow) refs.chatInputRow.hidden = (pmListMode && !roomFeed) || groupListMode || systemMode;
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
            : chat.groupView === 'chat' && chat.groupId
              ? `发给 ${groupName(chat.groupId) || '群组'}…（Enter 发送）`
              : '选择一个群组开始聊天';
  }
}

function chatLogOf(channel, key) {
  if (channel === 'public') return chat.publicLog;
  if (channel === 'room') return chat.roomLog;
  if (channel === 'system') return chat.systemLog;
  if (!key) return [];
  const store = channel === 'pm' ? chat.pmLogs : chat.groupLogs;
  if (!store.has(key)) store.set(key, []);
  return store.get(key);
}

function updateTabs() {
  bindZoneRefs();
  ensureVisibleChannel();
  for (const tab of refs.chatTabs.querySelectorAll('.chat-tab')) {
    const ch = tab.dataset.channel;
    tab.hidden = !channelVisibleToMe(ch);
    const count = ch === 'pm' || ch === 'group' || ch === 'room' ? unreadCount(ch) : 0;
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
  if (chat.channel === 'pm') {
    const peer = pmName(chat.pmTarget);
    return peer ? `与 ${peer} 还没有私聊记录。` : '从对局玩家列表中选择一位开始私聊。';
  }
  if (chat.groupId) return '这个群组还没有消息。';
  return '创建或加入群组后，这里显示群聊记录。';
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
  const avatar = document.createElement(player.avatar ? 'img' : 'span');
  avatar.className = 'rank-card-avatar';
  if (player.avatar) {
    avatar.alt = '';
    avatar.src = player.avatar;
  }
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
  return '公共频道还没有消息';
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
  if (outText) {
    const roomLine = net.roomId && !inGameView() ? latestRoomLine() : '';
    outText.textContent = roomLine || latestPublicLine();
  }
  const outBtn = document.getElementById('chatToggleBtn');
  if (outBtn) outBtn.classList.toggle('has-unread', !outOpen && (unread.public > 0 || unread.room > 0));

  const inText = document.getElementById('inChatPeekText');
  if (inText) inText.textContent = inGamePeek;
  const inBtn = document.getElementById('inChatToggleBtn');
  const inUnread = unreadCount('pm') + unreadCount('group') + (unread.system || 0);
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

function settleInChatSheet(open, immediate) {
  const panel = document.getElementById('inChatPanel');
  const sheet = document.getElementById('inChatSheet');
  if (!panel || !sheet) return;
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
  document.getElementById('groupInviteMask')?.remove();
  for (const mask of document.querySelectorAll('[data-friend-request]')) {
    if (mask.dataset.friendRequest) friendPromptIds.delete(mask.dataset.friendRequest);
    mask.remove();
  }
  document.dispatchEvent(new CustomEvent('hall-dismiss-popups'));
}

const HALL_CHAT_HIDDEN_PAGES = ['shopPage', 'stargazePage', 'generalPage', 'bagPage', 'settingsPage', 'rankedPage'];

/** 商城、观星、主公、背包、设置、排位介绍不显示局外聊天区。大厅、房间、匹配组队、排位组队保留。 */
function hallPageHidesChat() {
  return HALL_CHAT_HIDDEN_PAGES.some((id) => {
    const node = document.getElementById(id);
    return node && !node.hidden;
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
      who.textContent = `${roomLine ? roomChatLabel(entry) : (entry.mine ? '我' : entry.name)}：`;
      // 昵称单独一行，发言内容放在昵称下一行
      const msg = document.createElement('span');
      msg.className = 'chat-msg';
      msg.textContent = entry.text;
      if (chat.channel === 'public' || chat.channel === 'room' || roomFeed) {
        li.className = 'chat-line';
        const body = document.createElement('div');
        body.className = 'chat-line-body';
        body.append(who, msg);
        const known = entry.id && lobby.players.find((player) => player && player.id === entry.id);
        const self = entry.id && entry.id === me.id;
        li.append(avatarElement({
          id: entry.id,
          name: (self && me.name) || entry.name,
          avatar: entry.avatar || (self && me.avatar) || (known && known.avatar) || '',
          color: entry.color || (self && me.color) || (known && known.color) || '',
          badgeColor: entry.color || (known && known.badgeColor) || '',
        }, 'chat-avatar'), body);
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
  if (channel !== 'public') {
    const label = entry.sys
      ? ''
      : channel === 'pm' || channel === 'room'
        ? roomChatLabel(entry)
        : (entry.mine ? '我' : (entry.name || '玩家'));
    inGamePeek = entry.sys ? (entry.text || '') : `${label}：${entry.text || ''}`;
  }
  const pmListOpen = chat.channel === 'pm' && chat.pmView === 'list' && !roomFeedOpen();
  const viewingRoom = channel === 'room' && (
    (chat.channel === 'room' && chatZone() === 'out') || roomFeedOpen()
  );
  const viewing = viewingRoom || (
    chat.channel === channel &&
    (channel === 'public' || channel === 'system' || key === chatKey()) &&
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
  } else if (channel === 'group') {
    groupUnread.set(key, (groupUnread.get(key) || 0) + 1);
  }
  updateTabs();
  syncChatPeek();
  if (channel === 'pm' && chat.channel === 'pm' && chat.pmView === 'list') renderPmTargets();
  if (channel === 'group' && chat.channel === 'group') renderGroups();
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
  unread.system = 0;
  unread.room = 0;
  lordBubbles.clear();
  if (chat.channel === 'room') chat.channel = 'public';
  if (!refs.chatTabs || !refs.chatLog) return;
  updateTabs();
  if (chat.channel === 'system' || chat.channel === 'public') renderChat();
}

export function setChannel(channel) {
  bindZoneRefs();
  if (!channelVisibleToMe(channel)) return;
  chat.channel = channel;
  if (channel === 'public' || channel === 'system' || channel === 'room') unread[channel] = 0;
  if (channel === 'pm') {
    chat.pmView = 'list';
    chat.pmTarget = '';
  }
  if (channel === 'group') {
    chat.groupView = 'list';
    chat.groupId = '';
    renderGroups();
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
  refs.chatInput.placeholder = `发给 ${pmName(id)}…（Enter 发送）`;
  applyChatView();
  renderChat();
  refs.chatInput.focus();
}

function backToPmList() {
  chat.pmView = 'list';
  chat.pmTarget = '';
  refs.chatInput.value = '';
  applyChatView();
  renderPmTargets();
}

function toggleRoomMembers() {
  chat.membersOpen = !chat.membersOpen;
  applyChatView();
  if (chat.membersOpen) renderPmTargets();
}

function selectGroup(id) {
  if (!id) return;
  chat.groupId = id;
  chat.groupView = 'chat';
  groupUnread.delete(id);
  refs.chatInput.placeholder = `发给 ${groupName(id)}…（Enter 发送）`;
  updateTabs();
  applyChatView();
  renderGroups();
  renderChat();
  refs.chatInput.focus();
}

function backToGroupList() {
  chat.groupView = 'list';
  chat.groupId = '';
  refs.chatInput.value = '';
  refs.chatInput.placeholder = '选择一个群组开始聊天';
  applyChatView();
  renderGroups();
}

function renderGroups() {
  if (!refs.groupList) return;
  const groups = visibleGroups();
  for (const gid of [...groupUnread.keys()]) {
    if (!groups.some((g) => g.id === gid)) groupUnread.delete(gid);
  }
  refs.groupList.replaceChildren();

  if (!groups.length) {
    const li = document.createElement('li');
    li.className = 'group-empty';
    li.textContent = '还没有加入任何群组';
    refs.groupList.append(li);
  }

  for (const g of groups) {
    const li = document.createElement('li');
    li.className = `group-item${g.id === chat.groupId ? ' active' : ''}`;

    const main = document.createElement('button');
    main.type = 'button';
    main.className = 'group-main';
    main.dataset.id = g.id;

    const name = document.createElement('span');
    name.className = 'group-name';
    name.textContent = g.name;

    const meta = document.createElement('small');
    meta.className = 'group-meta';
    meta.textContent = `${g.memberCount || 0} 人${g.ownerId === me.id ? ' · 群主' : ''}`;

    const unreadDot = document.createElement('span');
    unreadDot.className = 'group-unread-dot';
    unreadDot.hidden = !groupUnread.get(g.id);
    if (groupUnread.get(g.id)) unreadDot.title = `${groupUnread.get(g.id)} 条未读`;

    main.append(name, meta, unreadDot);

    const info = document.createElement('button');
    info.type = 'button';
    info.className = 'group-info';
    info.dataset.id = g.id;
    info.setAttribute('aria-label', `群组「${g.name}」操作`);
    info.append(cellActionIcon('group'));

    li.append(main, info);
    refs.groupList.append(li);
  }

  if (chat.groupView === 'chat' && chat.groupId && !groups.some((g) => g.id === chat.groupId)) {
    chat.groupView = 'list';
    chat.groupId = '';
    applyChatView();
    renderChat();
  }
  updateTabs();
}

/** 创建群组：弹出群组名称输入框 */
function openCreateGroup() {
  if (document.getElementById('createGroupMask')) return;
  const mask = document.createElement('div');
  mask.id = 'createGroupMask';
  mask.className = 'modal-mask';

  const card = document.createElement('div');
  card.className = 'modal-card chat-modal-card';
  const title = document.createElement('h2');
  title.textContent = '创建群组';
  const desc = document.createElement('p');
  desc.textContent = '给新群组取一个名称（最多 12 个字），创建后你自动成为群主。';

  const input = document.createElement('input');
  input.id = 'createGroupName';
  input.className = 'chat-modal-input';
  input.maxLength = 12;
  input.placeholder = '群组名称';
  input.autocomplete = 'off';

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'ghost';
  cancel.textContent = '取消';
  cancel.addEventListener('click', () => mask.remove());
  const create = document.createElement('button');
  create.type = 'button';
  create.className = 'primary';
  create.textContent = '创建';
  const submit = () => {
    const name = input.value.trim();
    if (!name) {
      input.focus();
      return;
    }
    net.send({ t: 'group-create', name });
    mask.remove();
  };
  create.addEventListener('click', submit);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submit();
  });
  actions.append(cancel, create);
  card.append(title, desc, input, actions);
  mask.append(card);
  mask.addEventListener('click', (e) => {
    if (e.target === mask) mask.remove();
  });
  document.body.append(mask);
  input.focus();
}

/** 群组操作面板：解散群组 */
function openGroupActions(groupId) {
  const group = visibleGroups().find((g) => g.id === groupId);
  if (!group) return;
  if (document.getElementById('groupActionMask')) document.getElementById('groupActionMask').remove();

  const mask = document.createElement('div');
  mask.id = 'groupActionMask';
  mask.className = 'modal-mask';

  const card = document.createElement('div');
  card.className = 'modal-card chat-modal-card';
  const title = document.createElement('h2');
  title.textContent = '群组操作';
  const desc = document.createElement('p');
  desc.textContent = `群组「${group.name}」 · ${group.memberCount || 0} 人`;

  const actions = document.createElement('div');
  actions.className = 'chat-ops-actions';
  const dissolve = document.createElement('button');
  dissolve.type = 'button';
  dissolve.className = 'ops-danger';
  dissolve.textContent = '解散群组';
  dissolve.disabled = group.ownerId !== me.id;
  dissolve.addEventListener('click', () => {
    if (dissolve.disabled) return;
    net.send({ t: 'group-dissolve', id: group.id });
    mask.remove();
  });

  const note = document.createElement('p');
  note.className = 'chat-ops-note';
  note.textContent = group.ownerId === me.id ? '解散后群组和聊天记录会被删除。' : '只有群主可以解散这个群组。';

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'ghost';
  close.textContent = '关闭';
  close.addEventListener('click', () => mask.remove());

  actions.append(dissolve);
  card.append(title, desc, actions, note, close);
  mask.append(card);
  mask.addEventListener('click', (e) => {
    if (e.target === mask) mask.remove();
  });
  document.body.append(mask);
}

/** 玩家操作面板：邀请附庸 / 申请附庸 / 交易 / 分封领地 / 群组邀请 */
const vassalRequestCooldowns = new Map();
let playerOpsTimer = null;

function vassalRequestKind(kind) {
  return kind === 'apply' ? 'apply' : 'invite';
}

function vassalRequestLabel(kind) {
  return vassalRequestKind(kind) === 'apply' ? '申请附庸' : '邀请附庸';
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
    if (playerHasLord(me.id)) return '你已有领主，不能申请附庸';
    if (playerIsAbove(me.id, playerId)) return '对方是你的附庸，不能申请附庸';
    if (playerHasLord(playerId) && !playerIsLord(playerId)) return '对方已有领主，且还不是领主';
    return '';
  }
  if (playerHasLord(me.id) && !playerIsLord(me.id)) return '你已有领主，且还不是领主，不能邀请附庸';
  if (playerHasLord(playerId)) return '对方已有领主';
  if (playerIsAbove(playerId, me.id)) return '对方是你的领主，不能邀请附庸';
  return '';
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
  btn.title = mode === 'apply' ? '申请成为对方的附庸' : '邀请对方成为你的附庸';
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
  const note = document.createElement('p');
  note.className = 'chat-ops-note';
  note.dataset.playerActionNote = '1';
  const ownGroups = visibleGroups().filter((g) => g.ownerId === me.id);
  const inviteGroup = ownGroups[0] || null;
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
  const cityChoices = document.createElement('div');
  cityChoices.className = 'chat-ops-grid';
  cityChoices.hidden = true;
  if (!inviteGroup) note.textContent = '还没有创建群组，群组邀请暂不可用。';
  for (const label of ['邀请附庸', '申请附庸', '交易', '联姻', '分封领地', '群组邀请']) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ghost ops-btn';
    btn.textContent = label;
    if (label === '群组邀请' && !inviteGroup) {
      btn.disabled = true;
      btn.title = '还没有创建群组';
    }
    if (label === '分封领地' && targetHasCity) {
      btn.disabled = true;
      btn.title = '对方已有城池，只有无城池玩家才能接受分封';
    }
    if (label === '分封领地' && !targetHasCity && !myEnfeoffCities.length) {
      btn.disabled = true;
      btn.title = '主城不能分封；你当前没有可分配的副城';
    }
    if (label === '交易' && me.deprived) {
      btn.disabled = true;
      btn.title = '你已被剥夺附庸身份，本局无法交易';
    }
    if (label === '邀请附庸' || label === '申请附庸') {
      const kind = label === '申请附庸' ? 'apply' : 'invite';
      btn.dataset.vassalRequest = '1';
      btn.dataset.vassalKind = kind;
      btn.dataset.targetId = String(player.id);
      paintVassalRequestButton(btn, player.id, kind);
    }
    btn.addEventListener('click', () => {
      if (label === '邀请附庸' || label === '申请附庸') {
        if (btn.disabled) return;
        net.send({
          t: 'vassal-request',
          to: player.id,
          kind: label === '申请附庸' ? 'apply' : 'invite',
        });
        return;
      }
      if (label === '交易') {
        mask.remove();
        openTradePanel(player);
        return;
      }
      if (label === '联姻') {
        mask.remove();
        openKinshipPropose(player);
        return;
      }
      if (label === '群组邀请' && inviteGroup) {
        net.send({ t: 'group-invite', groupId: inviteGroup.id, to: player.id });
        note.textContent = `已向 ${player.name || player.id} 发送「${inviteGroup.name}」群组邀请。`;
        btn.disabled = true;
        return;
      }
      if (label === '分封领地') {
        if (myOwnCities.length < 2) {
          note.textContent = '至少持有 2 座城（n+1）才能分封领地。';
          return;
        }
        if (!myEnfeoffCities.length) {
          note.textContent = '主城不能分封；你当前没有可分配的副城。';
          return;
        }
        cityChoices.replaceChildren();
        cityChoices.hidden = false;
        for (const city of myEnfeoffCities) {
          const cityBtn = document.createElement('button');
          cityBtn.type = 'button';
          cityBtn.className = 'ghost ops-btn';
          cityBtn.textContent = `分封「${city.name || city.id}」`;
          cityBtn.addEventListener('click', () => {
            showEnfeoffAssets(player, city);
            note.textContent = `设置留给「${city.name || city.id}」的钱粮兵：`;
            for (const item of cityChoices.querySelectorAll('button')) item.disabled = true;
          });
          cityChoices.append(cityBtn);
        }
        note.textContent = '选择要分封的副城：';
        return;
      }
      note.textContent = `「${label}」操作入口已就绪，等功能协议接入后即可使用。`;
    });
    grid.append(btn);
  }

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'ghost';
  close.textContent = '关闭';
  close.addEventListener('click', () => {
    stopPlayerOpsTimer();
    mask.remove();
  });

  card.append(title, desc, grid, cityChoices, note, close);
  mask.append(card);
  mask.addEventListener('click', (e) => {
    if (e.target === mask) {
      stopPlayerOpsTimer();
      mask.remove();
    }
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

/** 分封副城：先让宗主填写要留在城里的钱 / 粮 / 兵（0..城中库存） */
function enfeoffRewardText() {
  const reward = lobby.config && lobby.config.enfeoffReward;
  if (!reward || typeof reward !== 'object') return '';
  const names = { money: '钱', food: '粮', troops: '兵', premium: '氪金', honor: '荣誉' };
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

/** 被发起方：附庸请求弹窗（发起人 / 同意 / 拒绝） */
function showVassalRequest(msg) {
  if (!msg || !msg.requestId) return;
  if (document.getElementById('vassalRequestMask')) document.getElementById('vassalRequestMask').remove();

  const mask = document.createElement('div');
  mask.id = 'vassalRequestMask';
  mask.className = 'modal-mask';
  const card = document.createElement('div');
  card.className = 'modal-card chat-modal-card';
  const apply = vassalRequestKind(msg.kind) === 'apply';
  const title = document.createElement('h2');
  title.textContent = apply ? '申请附庸' : '邀请附庸';

  const fromName = (msg.from && msg.from.name) || '玩家';
  const fromLine = document.createElement('p');
  fromLine.className = 'group-invite-line';
  fromLine.textContent = `发起人：${fromName}`;
  const desc = document.createElement('p');
  desc.className = 'chat-ops-note';
  desc.textContent = apply
    ? `同意后 ${fromName} 将成为你的附庸。对方的主城和副城仍归对方。对钱 / 对粮税率默认都是 0%，你可在「附属」面板调整。拒绝则不建立任何关系。`
    : `同意后你将归入 ${fromName} 麾下，成为其附庸。你的主城和副城仍归你。对钱 / 对粮税率默认都是 0%，宗主可在「附属」面板调整。拒绝则不建立任何关系。`;

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const reject = document.createElement('button');
  reject.type = 'button';
  reject.className = 'ghost';
  reject.textContent = '拒绝';
  reject.addEventListener('click', () => {
    mask.remove();
    net.send({ t: 'vassal-response', requestId: msg.requestId, accept: false });
  });

  const accept = document.createElement('button');
  accept.type = 'button';
  accept.className = 'primary';
  accept.textContent = '同意';
  accept.addEventListener('click', () => {
    mask.remove();
    net.send({ t: 'vassal-response', requestId: msg.requestId, accept: true });
  });
  actions.append(reject, accept);

  card.append(title, fromLine, desc, actions);
  mask.append(card);
  mask.addEventListener('click', (e) => {
    if (e.target === mask) mask.remove();
  });
  document.body.append(mask);
}

/** 被邀请方：群组邀请面板（群组名 / 邀请人 / 同意 / 拒绝） */
function showGroupInvite(msg) {
  if (!msg || !msg.groupId) return;
  if (document.getElementById('groupInviteMask')) document.getElementById('groupInviteMask').remove();

  const mask = document.createElement('div');
  mask.id = 'groupInviteMask';
  mask.className = 'modal-mask';
  const card = document.createElement('div');
  card.className = 'modal-card chat-modal-card';
  const title = document.createElement('h2');
  title.textContent = '群组邀请';

  const groupLine = document.createElement('p');
  groupLine.className = 'group-invite-line';
  groupLine.textContent = `群组名：${msg.groupName || '群组'}`;
  const fromLine = document.createElement('p');
  fromLine.className = 'group-invite-line';
  fromLine.textContent = `邀请人：${(msg.from && msg.from.name) || '玩家'}`;

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const reject = document.createElement('button');
  reject.type = 'button';
  reject.className = 'ghost';
  reject.textContent = '拒绝';
  reject.addEventListener('click', () => mask.remove());

  const accept = document.createElement('button');
  accept.type = 'button';
  accept.className = 'primary';
  accept.textContent = '同意';
  accept.addEventListener('click', () => {
    mask.remove();
    pendingGroupOpen = msg.groupId;
    net.send({ t: 'group-join', id: msg.groupId });
    addChat({ sys: true, text: `已同意加入群组「${msg.groupName || '群组'}」` });
  });
  actions.append(reject, accept);

  card.append(title, groupLine, fromLine, actions);
  mask.append(card);
  mask.addEventListener('click', (e) => {
    if (e.target === mask) mask.remove();
  });
  document.body.append(mask);
}

function sendChat() {
  bindZoneRefs();
  const text = refs.chatInput.value.trim();
  if (!text || chat.channel === 'system') return;

  if (chat.channel === 'public') {
    net.send({ t: 'chat', text });
  } else if (chat.channel === 'room' || (chat.channel === 'pm' && chat.pmView === 'list' && inGameView())) {
    net.send({ t: 'room-chat', text });
  } else if (chat.channel === 'pm') {
    if (!chat.pmTarget) {
      addChat({ sys: true, text: '先在「个人」频道的玩家列表里选择私聊对象' });
      return;
    }
    net.send({ t: 'pm', to: chat.pmTarget, text });
  } else {
    if (!chat.groupId) {
      addChat({ sys: true, text: '先创建或选择一个群组' });
      return;
    }
    const group = visibleGroups().find((g) => g.id === chat.groupId);
    if (!group) {
      addChat({ sys: true, text: '你不在这个群组里，不能发言' });
      return;
    }
    net.send({ t: 'gchat', groupId: chat.groupId, text });
  }

  refs.chatInput.value = '';
}

/** 绑定聊天区的 DOM 事件与服务端消息 */
export function initChat() {
  document.addEventListener('rts-close-in-chat', () => {
    if (chatZone() !== 'in' || !inOpen) return;
    setChatOpen(false);
  });
  for (const id of ['chatPanel', 'inChatPanel']) {
    const root = document.getElementById(id);
    if (!root) continue;
    root.querySelector('.chat-toggle')?.addEventListener('click', () => setChatOpen(!zoneOpen()));
    root.querySelector('.chat-peek')?.addEventListener('click', () => setChatOpen(true));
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

  refs.pmBackBtn.addEventListener('click', backToPmList);
  refs.pmMembersBtn?.addEventListener('click', toggleRoomMembers);

  refs.groupBackBtn.addEventListener('click', backToGroupList);

  refs.groupList.addEventListener('click', (e) => {
    const info = e.target.closest('.group-info');
    if (info) {
      openGroupActions(info.dataset.id);
      return;
    }
    const main = e.target.closest('.group-main');
    if (main) selectGroup(main.dataset.id);
  });

  refs.groupCreateBtn.addEventListener('click', openCreateGroup);

  net.on('friends', applyFriends);
  net.on('friend-request', showFriendRequest);
  net.on('groups', (msg) => {
    chat.groups = msg.groups || [];
    renderGroups();
    if (chat.channel === 'group') renderChat();
    if (pendingGroupOpen) {
      const group = chat.groups.find(
        (g) => g.id === pendingGroupOpen && Array.isArray(g.memberIds) && g.memberIds.includes(me.id),
      );
      if (group) {
        const id = pendingGroupOpen;
        pendingGroupOpen = '';
        setChannel('group');
        selectGroup(id);
      } else if (!chat.groups.some((g) => g.id === pendingGroupOpen)) {
        pendingGroupOpen = '';
      }
    }
  });

  net.on('group-invite', showGroupInvite);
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
    if (text.includes('氪金') || text.includes('追击')) {
      showGameToast(text, tone, category);
      if (text.includes('追击')) pushChat('system', '', { sys: true, text });
      return;
    }
    if (tone || msg.popup || category) {
      showGameToast(text, tone, category);
      pushChat('system', '', { sys: true, text });
      return;
    }
    if (text.includes('附庸')) {
      // 附庸请求的结果（同意 / 拒绝）既要飘 toast，也留在系统频道里可回看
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

  net.on('gchat', (msg) => {
    // 被移出群组或群组解散后，不再接收该群组的消息
    const group = chat.groups.find(
      (g) => g.id === msg.groupId && Array.isArray(g.memberIds) && g.memberIds.includes(me.id),
    );
    if (!group) return;
    pushChat('group', msg.groupId, {
      mine: msg.from.id === me.id,
      name: msg.from.name,
      text: msg.text,
    });
  });

  setChannel('public');
}
