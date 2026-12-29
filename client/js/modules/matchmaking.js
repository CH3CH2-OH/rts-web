/** 游戏大厅里的匹配组队和排位页。 */

import { net } from '../net.js';
import { setHallHomeStage, setHallPageTitle, setPartyLordConfirmed, showHallHome, takeRoomLordBack } from './generals.js';
import { enterRoom } from './roomPicker.js';
import { listFriends, dismissHallPopups, syncChatZone } from './chat.js';
import { showGameToast, showMatchReconnectPrompt } from './modals.js';
import { avatarElement } from './avatar.js';
import { createPartyEmptySeat, createPartySeat } from './seatCard.js';
import { lobby, me } from './state.js';
import { bindPartyInviteBusy, incomingInviteBlock } from './inviteGuard.js';
import { dismissInviteKey, dropInvite, holdInvite, inviteKeys, releaseInvite, shelveInvitePrefix, unshelveInvitePrefix } from './inviteStack.js';

function el(id) {
  return document.getElementById(id);
}

let page = '';
let mode = 'match';
let rankedJoined = false;
let enteredRoom = '';
let timer = null;
let partyView = null;
let partyInviteSeat = 0;
let friendsOpen = false;
let matchStateGen = 0;
const inviteCooldown = new Map();
const matchInvitePending = new Set();
const INVITE_COOLDOWN_MS = 30000;

function setMatchNav(visible) {
  const nav = el('matchNavActions');
  if (nav) nav.hidden = !visible;
  if (!visible) setFriendPanel(false);
}

function setRankedNav() {
  const button = el('rankedTaskBtn');
  if (button) button.hidden = true;
  const nav = el('matchNavActions');
  if (nav) nav.hidden = true;
  setRankedTasks(false);
}

function setRankedTasks(open) {
  const show = !!open;
  el('rankedTaskBtn')?.classList.toggle('is-on', show);
  const panel = el('rankedTaskPanel');
  if (!panel) return;
  if (!show) {
    panel.hidden = true;
    panel.classList.remove('is-entering');
    return;
  }
  panel.hidden = false;
  panel.classList.remove('is-entering');
  void panel.offsetWidth;
  panel.classList.add('is-entering');
  panel.addEventListener('animationend', () => panel.classList.remove('is-entering'), { once: true });
}

function setFriendPanel(open) {
  friendsOpen = !!open;
  const panel = el('matchFriendPanel');
  el('matchFriendBtn')?.classList.toggle('is-on', friendsOpen);
  if (!panel) return;
  if (!friendsOpen) {
    panel.hidden = true;
    panel.classList.remove('is-entering');
    return;
  }
  panel.hidden = false;
  renderMatchFriends();
  panel.classList.remove('is-entering');
  void panel.offsetWidth;
  panel.classList.add('is-entering');
  panel.addEventListener('animationend', () => panel.classList.remove('is-entering'), { once: true });
}

function hideHallMenu() {
  setHallHomeStage(false);
  const menu = el('hallMenu');
  if (menu) menu.hidden = true;
  const top = el('hallBar');
  if (top) top.hidden = true;
  for (const id of ['shopPage', 'stargazePage', 'generalPage', 'bagPage', 'guidePage', 'settingsPage', 'workshopPage', 'rankedPage', 'matchPage']) {
    const node = el(id);
    if (node) node.hidden = true;
  }
}

async function readJson(path, options) {
  const res = await fetch(path, { cache: 'no-store', ...options });
  return res.json().catch(() => ({}));
}

function authQuery(extra = '') {
  return `token=${encodeURIComponent(net.token || '')}${extra}`;
}

async function postMatch(path, body) {
  return readJson(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: net.token, ...body }),
  });
}

function paintMatchHeading() {
  const title = el('lobbyTitle');
  if (!title) return;
  title.hidden = false;
  title.textContent = mode === 'ranked' ? '排位组队' : '匹配组队';
}

function partySelf(data = partyView) {
  const members = data && Array.isArray(data.members) ? data.members : [];
  return members.find((member) => member.self) || null;
}

function syncPartyBack() {
  const back = el('switchRoomBtn');
  if (!back) return;
  const found = !!(partyView && partyView.found && partyView.found.roomId);
  back.hidden = found;
}

function showMatchChrome() {
  document.querySelector('.lobby-card')?.classList.add('is-match-party');
  paintMatchHeading();
  setHallPageTitle('');
  syncPartyBack();
}

function hideMatchChrome() {
  document.querySelector('.lobby-card')?.classList.remove('is-match-party');
  const back = el('switchRoomBtn');
  const inRoom = el('lobbyBody') && !el('lobbyBody').hidden;
  if (back && !inRoom) back.hidden = true;
  const title = el('lobbyTitle');
  if (title && !inRoom) title.hidden = true;
}

function showPage(next) {
  dismissHallPopups();
  page = 'match';
  hideHallMenu();
  const hint = el('roomPickerHint');
  if (hint) hint.hidden = true;
  const node = el('matchPage');
  if (node) node.hidden = false;
  showMatchChrome();
  setMatchNav(false);
  setRankedNav();
  syncChatZone();
}

const RANK_NAMES = ['庶民', '男爵', '子爵', '伯爵', '侯爵', '公爵', '王爵', '帝皇'];
const RANK_SHORT = ['庶', '男', '子', '伯', '侯', '公', '王', '皇'];
const STAR_CAPS = { 庶民: 3, 男爵: 4, 子爵: 5, 伯爵: 6, 侯爵: 6, 公爵: 7, 王爵: 50 };
const PROTECT_TIERS = new Set(['庶民', '男爵', '子爵', '伯爵']);

function starCapOf(data) {
  if (data.starCap === null) return null;
  const given = Number(data.starCap);
  if (given > 0) return given;
  const fallback = STAR_CAPS[rankTitle(data.tierName || '庶民')];
  return fallback == null ? null : fallback;
}

function protectOf(data) {
  if (typeof data.protect === 'boolean') return data.protect;
  return PROTECT_TIERS.has(rankTitle(data.tierName || '庶民'));
}

function progressRatio(data) {
  const cost = Number(data.cost);
  if (cost > 0) return Math.max(0, Math.min(1, (Number(data.progress) || 0) / cost));
  const match = /^([\d.]+)\/([\d.]+)$/.exec(String(data.progressLine || ''));
  if (!match) return 0;
  const total = Number(match[2]);
  return total > 0 ? Math.max(0, Math.min(1, Number(match[1]) / total)) : 0;
}

function rankTitle(name) {
  const text = name === '庶爵' ? '庶民' : (name || '庶民');
  const full = RANK_NAMES.indexOf(text);
  if (full >= 0) return RANK_NAMES[full];
  const short = RANK_SHORT.indexOf(text);
  if (short >= 0) return RANK_NAMES[short];
  return text;
}

function rewardTierOf(row) {
  if (Number.isInteger(row.tier)) return row.tier;
  const match = /^star:(\d+):(\d+)$/.exec(row.id || '');
  return match ? Number(match[1]) : -1;
}

function rewardStarsOf(row) {
  if (Number.isInteger(row.stars)) return row.stars;
  const match = /^star:(\d+):(\d+)$/.exec(row.id || '');
  return match ? Number(match[2]) : 0;
}

function rewardAmountOf(row) {
  if (row.amount != null) return Number(row.amount) || 0;
  return Number(row.tickets) || 0;
}

const REWARD_MARKS = { ticket: '券', disk: '盘', premium: '元', general: '主', token: '信', avatar: '像', frame: '框', skin: '肤' };
/* 元宝、星盘改用图集图标；其余奖励仍用字符标记 */
const REWARD_ICONS = {
  premium: { src: '/assets/ui/hall/hall-coin-ingot.png', alt: '元宝' },
  disk: { src: '/assets/ui/hall/hall-star-token.png', alt: '星盘' },
};
const REWARD_KINDS = { ticket: '张', disk: '个', premium: '元宝', general: '名', token: '个', avatar: '个', frame: '个', skin: '个' };

function paintRankedHall(data) {
  const tierName = rankTitle(data.tierName || '庶民');
  const stars = Number(data.stars) || 0;
  const seal = el('rankedSeal');
  if (seal) seal.textContent = tierName;
  if (el('rankedStanding')) el('rankedStanding').textContent = `${tierName} · ${stars}星`;
  if (el('rankedProgressText')) el('rankedProgressText').textContent = data.progressLine || '';
  const bar = el('rankedBar');
  if (bar) bar.style.width = `${Math.round(progressRatio(data) * 100)}%`;
  const starBox = el('rankedStars');
  if (starBox) {
    starBox.replaceChildren();
    const cap = starCapOf(data);
    if (cap > 0 && cap <= 12) {
      for (let i = 1; i <= cap; i += 1) {
        const star = document.createElement('span');
        star.className = i <= stars ? 'is-on' : 'is-off';
        star.textContent = '★';
        starBox.append(star);
      }
    }
    if (protectOf(data)) {
      const shield = document.createElement('span');
      shield.className = 'ranked-hall-shield';
      shield.title = '段位保护';
      shield.setAttribute('aria-label', '段位保护');
      shield.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5 5 5.2v6.1c0 4.4 2.9 7.6 7 9.2 4.1-1.6 7-4.8 7-9.2V5.2L12 2.5Z"/></svg>';
      starBox.append(shield);
    }
  }
  const rowBox = el('rankedRewardRow');
  if (!rowBox) return;
  const rewards = Array.isArray(data.rewards) ? data.rewards : [];
  const cards = rewards
    .filter((row) => rewardAmountOf(row) > 0)
    .sort((a, b) => {
      const tier = rewardTierOf(a) - rewardTierOf(b);
      if (tier) return tier;
      return rewardStarsOf(a) - rewardStarsOf(b);
    });
  const scrollLeft = rowBox.scrollLeft;
  rowBox.replaceChildren();
  for (const row of cards) {
    const card = document.createElement('article');
    card.className = 'ranked-reward';
    const name = document.createElement('strong');
    const starCount = rewardStarsOf(row);
    const title = RANK_NAMES[rewardTierOf(row)] || tierName;
    name.textContent = `${title}·${starCount}星`;
    const mark = document.createElement('span');
    mark.className = 'ranked-reward-mark';
    const markIcon = REWARD_ICONS[row.rewardType];
    if (markIcon) {
      mark.classList.add('is-icon');
      const img = document.createElement('img');
      img.className = 'ranked-reward-icon';
      img.src = markIcon.src;
      img.alt = markIcon.alt;
      mark.append(img);
    } else {
      mark.textContent = REWARD_MARKS[row.rewardType] || '券';
    }
    if (row.targetName) mark.title = row.targetName;
    const count = document.createElement('b');
    count.className = 'ranked-reward-count';
    count.textContent = `X${rewardAmountOf(row)}`;
    mark.append(count);
    const button = document.createElement('button');
    button.type = 'button';
    const ready = row.state === '可领取' && rewardAmountOf(row) > 0;
    button.textContent = row.state === '已领取' ? '已领取' : '领取';
    button.disabled = !ready;
    button.addEventListener('click', async () => {
      const result = await postMatch('/api/ranked/claim', { conditionId: row.id });
      const hint = el('rankedHallHint');
      if (hint) hint.textContent = result && result.error ? result.error : '';
      await loadRanked();
    });
    card.append(name, mark, button);
    rowBox.append(card);
  }
  rowBox.scrollLeft = scrollLeft;
}

async function loadRanked() {
  const data = await readJson(`/api/ranked?${authQuery()}`);
  if (!data || !data.ok) return;
  if (el('rankedTier')) el('rankedTier').textContent = `${rankTitle(data.tierName || '庶民')} · ${data.stars || 0}星`;
  if (el('rankedProgress')) el('rankedProgress').textContent = data.progressLine || '';
  if (el('rankedPoints')) el('rankedPoints').textContent = data.pointsText || '0';
  if (el('rankedTickets')) el('rankedTickets').textContent = String(data.tickets || 0);
  paintRankedHall(data);
  const list = el('rewardList');
  if (!list) return;
  list.innerHTML = '';
  for (const row of data.rewards || []) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    const amount = rewardAmountOf(row);
    const kind = REWARD_KINDS[row.rewardType] || '个';
    const who = row.targetName ? `${row.targetName} ` : '';
    button.textContent = `${row.label} · ${who}${amount}${kind} · ${row.state}`;
    button.disabled = row.state !== '可领取' || !amount;
    button.addEventListener('click', async () => {
      const result = await postMatch('/api/ranked/claim', { conditionId: row.id });
      if (result && result.error) button.textContent = `${row.label} · ${result.error}`;
      await loadRanked();
    });
    item.append(button);
    list.append(item);
  }
}

let rankedBoardToken = 0;

function rankTierName(name) {
  const text = name === '庶爵' ? '庶民' : (name || '庶民');
  return text;
}

function setRankedBoard(open, immediate) {
  const panel = el('rankedBoard');
  if (!panel) return;
  if (panel._boardTimer) {
    clearTimeout(panel._boardTimer);
    panel._boardTimer = 0;
  }
  if (!open) {
    panel.classList.remove('is-open');
    const hide = () => {
      if (!panel.classList.contains('is-open')) panel.hidden = true;
    };
    if (immediate) hide();
    else panel._boardTimer = setTimeout(hide, 280);
    return;
  }
  panel.hidden = false;
  requestAnimationFrame(() => {
    requestAnimationFrame(() => panel.classList.add('is-open'));
  });
  loadRankedBoard();
}

function rankedBoardRow(player) {
  const row = document.createElement('li');
  row.className = 'ranked-board-row';
  const left = document.createElement('div');
  left.className = 'ranked-board-left';
  const no = document.createElement('span');
  no.className = 'ranked-board-rank';
  no.textContent = String(player.rank);
  const name = document.createElement('span');
  name.className = 'ranked-board-name';
  name.textContent = player.name || '玩家';
  left.append(no, avatarElement(player, 'ranked-board-avatar'), name);
  const standing = document.createElement('span');
  standing.className = 'ranked-board-standing';
  const stars = Math.max(0, Number(player.stars) || 0);
  standing.textContent = `${rankTierName(player.tierName)}·${stars}星`;
  row.append(left, standing);
  return row;
}

async function loadRankedBoard() {
  const list = el('rankedBoardList');
  if (!list) return;
  const token = ++rankedBoardToken;
  list.replaceChildren();
  const loading = document.createElement('li');
  loading.className = 'ranked-board-empty';
  loading.textContent = '正在读取排行榜…';
  list.append(loading);
  try {
    const res = await fetch('/api/leaderboard', { cache: 'no-store' });
    const data = await res.json();
    if (token !== rankedBoardToken) return;
    const players = Array.isArray(data.players) ? data.players.slice(0, 100) : [];
    list.replaceChildren();
    if (!players.length) {
      const empty = document.createElement('li');
      empty.className = 'ranked-board-empty';
      empty.textContent = '还没有段位';
      list.append(empty);
      return;
    }
    for (const player of players) list.append(rankedBoardRow(player));
  } catch (err) {
    if (token !== rankedBoardToken) return;
    list.replaceChildren();
    const failed = document.createElement('li');
    failed.className = 'ranked-board-empty';
    failed.textContent = '排行榜加载失败';
    list.append(failed);
    console.warn('[match] 拉取排行榜失败', err);
  }
}

function openRankedHall() {
  rankedJoined = false;
  partyView = null;
  setRankedBoard(false, true);
  page = '';
  mode = 'ranked';
  dismissHallPopups();
  hideHallMenu();
  const hint = el('roomPickerHint');
  if (hint) hint.hidden = true;
  const node = el('rankedPage');
  if (node) node.hidden = false;
  setHallPageTitle('');
  setMatchNav(false);
  setRankedNav(false);
  const hallHint = el('rankedHallHint');
  if (hallHint) hallHint.textContent = '';
  syncChatZone();
  loadRanked();
  // 只在排位大厅看榜时也登记在线，队伍和房间才能邀请到这里的玩家。
  const gen = ++matchStateGen;
  readJson(`/api/match/state?${authQuery('&mode=ranked&enter=0')}`).then((data) => {
    if (gen !== matchStateGen) return;
    syncMatchInvites(data);
    unshelveInvitePrefix('match:');
  }).catch(() => {});
}

async function beginRanked() {
  const hint = el('rankedHallHint');
  if (hint) hint.textContent = '';
  mode = 'ranked';
  await readJson(`/api/match/state?${authQuery('&mode=ranked&enter=1')}`);
  rankedJoined = true;
  openMatch('ranked');
}

function matchSeat(member, canKick) {
  return createPartySeat({
    id: member.uid,
    name: member.name || '玩家',
    avatar: member.avatar,
    color: member.color,
    mine: !!member.self,
    isHost: !!member.leader,
    ready: !!member.ready,
    onKick: canKick && !member.self
      ? () => {
        if (!window.confirm(`确定把「${member.name || '玩家'}」移出队伍吗？`)) return;
        postMatch('/api/match/kick', { targetUid: member.uid }).then(refresh);
      }
      : null,
  });
}

function renderParty(data) {
  partyView = data;
  const slots = el('matchSlots');
  const hint = el('matchHint');
  const invites = el('matchInviteActions');
  const members = data && Array.isArray(data.members) ? data.members : [];
  if (hint) {
    if (data && data.error) {
      hint.textContent = data.error;
      delete hint.dataset.sticky;
    } else if (data && data.queued) {
      const need = Number(data.queueNeed) || 0;
      hint.textContent = need ? `匹配中 · 队列 ${data.queueSize || 0}/${need} 人` : `匹配中 · 队列 ${data.queueSize || 0} 人`;
      delete hint.dataset.sticky;
    } else if (hint.dataset.sticky !== '1') {
      hint.textContent = '';
    }
  }
  const ready = el('matchReadyBtn');
  const self = members.find((member) => member.self);
  const leader = !!(data && data.leader);
  const lordPicked = !!(self && (self.lordPicked || self.lordName));
  setPartyLordConfirmed(!!(self && self.lordPicked));
  if (ready) {
    const on = !!(self && self.ready);
    ready.hidden = leader;
    ready.textContent = on ? '取消准备' : '准备';
    ready.dataset.action = 'ready';
    ready.dataset.ready = on ? '1' : '0';
    ready.disabled = !self || !lordPicked;
    ready.title = lordPicked ? '' : '选择主公后才能准备';
  }
  const start = el('matchStartBtn');
  if (start) {
    start.hidden = !leader;
    if (leader && data.queued) {
      start.disabled = false;
      start.dataset.action = 'cancel';
      start.textContent = '取消匹配';
      start.title = '';
    } else if (leader) {
      const need = Number(data && data.queueNeed) || 12;
      const othersReady = members.filter((member) => !member.leader).every((member) => member.ready);
      const tooBig = members.length > need;
      start.disabled = !othersReady || tooBig;
      start.dataset.action = 'start';
      start.textContent = '开始';
      start.title = tooBig ? `开房人数是 ${need}，队伍人太多` : (othersReady ? '' : '全员准备后才能开始');
    }
  }
  syncPartyBack();
  if (invites) invites.replaceChildren();
  if (!slots) return;
  slots.replaceChildren();
  const canKick = !!(data && data.leader);
  // 点开始后进入队列，空座上的邀请好友仍显示，但置灰。取消匹配后恢复。匹配模式里自己已准备、还没开始时不显示。
  const queued = !!(data && data.queued);
  const hideInvites = !queued && mode === 'match' && !!(self && self.ready);
  const canInvite = !!(data && data.leader) && !queued && !hideInvites;
  const inviteReason = queued ? '匹配中不能邀请' : '只有队长可以邀请';
  const candidates = el('matchCandidates');
  if (candidates) candidates.replaceChildren();
  const cap = 4;
  const bySeat = new Map(members.map((member, index) => [Number.isInteger(member.seat) ? member.seat : index, member]));
  for (let seat = 0; seat < cap; seat += 1) {
    const member = bySeat.get(seat);
    if (member) {
      slots.append(matchSeat(member, canKick));
      continue;
    }
    slots.append(createPartyEmptySeat({
      canInvite,
      showInvite: !hideInvites,
      reason: inviteReason,
      onInvite: () => {
        partyInviteSeat = seat;
        setRankedTasks(false);
        setFriendPanel(true);
      },
    }));
  }
  if (data && data.found && data.found.roomId) {
    if (hint) hint.textContent = '匹配成功，正在进入服务器房间';
    if (data.found.roomId !== enteredRoom) {
      enteredRoom = data.found.roomId;
      enterRoom({
        id: data.found.roomId,
        name: data.found.roomName,
        code: data.found.roomCode,
        origin: data.found.origin,
      });
    }
  }
  renderMatchFriends();
}

export function holdMatchAssembly(origin) {
  mode = origin === 'ranked' ? 'ranked' : 'match';
  showPage('match');
  const hint = el('matchHint');
  if (hint && !hint.textContent) hint.textContent = '匹配成功，正在进入服务器房间';
  const back = el('switchRoomBtn');
  if (back) back.hidden = true;
}

function renderMatchFriends() {
  const list = el('matchFriendList');
  if (!list || !friendsOpen) return;
  const data = partyView;
  const members = new Set(((data && data.members) || []).map((member) => Number(member.uid)));
  const invited = new Set(((data && data.pending) || []).map((row) => Number(row.uid)));
  for (const uid of matchInvitePending) invited.add(uid);
  const canInvite = !!(data && data.leader) && !(data && data.queued);
  list.replaceChildren();
  const people = listFriends();
  if (!people.length) {
    const empty = document.createElement('li');
    empty.className = 'match-friend-empty';
    empty.textContent = '还没有好友';
    list.append(empty);
    return;
  }
  for (const person of people) {
    const item = document.createElement('li');
    item.className = 'match-friend-cell';
    const name = document.createElement('span');
    name.className = 'match-friend-name';
    name.textContent = person.name || '玩家';
    const rank = document.createElement('span');
    rank.className = 'match-friend-rank';
    const tier = document.createElement('span');
    tier.className = 'match-friend-tier';
    tier.textContent = rankTitle(person.tierName || '庶民');
    const stars = document.createElement('span');
    stars.className = 'match-friend-stars';
    const star = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    star.setAttribute('viewBox', '0 0 24 24');
    star.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M12 3.2 14.7 9l6.3.6-4.8 4.1 1.5 6.1L12 16.8 6.3 19.8l1.5-6.1L3 9.6 9.3 9z');
    star.append(path);
    const count = document.createElement('span');
    count.textContent = `×${Number(person.stars) || 0}`;
    stars.append(star, count);
    rank.append(tier, stars);
    const button = document.createElement('button');
    button.type = 'button';
    const uid = Number(person.uid);
    const joined = members.has(uid);
    const waiting = invited.has(uid);
    const wait = inviteWait(uid);
    button.textContent = joined ? '已入队' : (waiting ? '已邀请' : (wait ? `${wait}秒` : '邀请'));
    button.disabled = !canInvite || joined || waiting || wait > 0 || !uid || person.online === false || person.inGame;
    if (wait) button.title = `${wait}秒后可以再次邀请`;
    else if (!data || !data.leader) button.title = '只有队长可以邀请';
    else if (data.queued) button.title = '匹配中不能邀请';
    else if (person.inGame) button.title = '对方正在游戏中';
    else if (person.online === false) button.title = '对方不在线';
    button.addEventListener('click', async () => {
      button.disabled = true;
      const result = await postMatch('/api/match/invite', { targetUid: person.uid, seat: partyInviteSeat });
      const hint = el('matchHint');
      if (hint) {
        hint.textContent = result && result.error ? result.error : `已邀请${person.name || '好友'}`;
        hint.dataset.sticky = '1';
      }
      if (result && result.ok) matchInvitePending.add(Number(person.uid));
      renderMatchFriends();
      refresh();
    });
    item.append(avatarElement(person, 'match-friend-avatar'), name, rank, button);
    list.append(item);
  }
}

export async function invitePartyMember(targetUid) {
  const uid = Number(targetUid);
  if (!uid) return { ok: false, error: '找不到这位玩家' };
  const wait = inviteWait(uid);
  if (wait > 0) return { ok: false, error: `${wait}秒后可以再次邀请` };
  const result = await postMatch('/api/match/invite', { targetUid: uid });
  if (result && result.ok) matchInvitePending.add(uid);
  if (page === 'match') refresh();
  return result && typeof result === 'object' ? result : { ok: false, error: '邀请失败' };
}

bindPartyInviteBusy(() => {
  if (!partyView || partyView.parked) return '';
  if (partyView.queued) return '对方正在匹配';
  const self = partySelf();
  if (self && self.ready) return '对方已经准备';
  return '';
});

function settleMatchInvites(previous, data) {
  const pending = new Set(((data && data.pending) || []).map((row) => Number(row.uid)));
  const members = new Set(((data && data.members) || []).map((member) => Number(member.uid)));
  const refused = !!(data && typeof data.toast === 'string' && data.toast.includes('拒绝了邀请'));
  for (const uid of previous) {
    if (!uid || pending.has(uid) || members.has(uid)) continue;
    matchInvitePending.delete(uid);
    if (refused) inviteCooldown.set(uid, Date.now() + INVITE_COOLDOWN_MS);
  }
  for (const uid of matchInvitePending) {
    if (members.has(uid)) matchInvitePending.delete(uid);
    else if (pending.has(uid)) matchInvitePending.delete(uid);
  }
  if (refused) ensureInviteTick();
}

function inviteWait(uid) {
  const until = inviteCooldown.get(Number(uid)) || 0;
  const left = until - Date.now();
  if (left <= 0) {
    if (until) inviteCooldown.delete(Number(uid));
    return 0;
  }
  return Math.ceil(left / 1000);
}

let inviteTick = 0;

function ensureInviteTick() {
  if (inviteTick) return;
  inviteTick = setInterval(() => {
    renderMatchFriends();
    if (![...inviteCooldown.values()].some((until) => until > Date.now())) {
      clearInterval(inviteTick);
      inviteTick = 0;
      renderMatchFriends();
    }
  }, 250);
}

function closeInviteDialog() {
  shelveInvitePrefix('match:');
}

function matchInviteKey(invite) {
  return `match:${invite.id || `${invite.fromUid}:${invite.partyId}:${invite.mode}`}`;
}

function presentMatchInvite(invite, key) {
  const modal = el('matchInviteModal');
  if (!modal) return;
  if (el('matchInviteMode')) el('matchInviteMode').textContent = invite.mode === 'ranked' ? '排位' : '匹配';
  if (el('matchInviteFrom')) el('matchInviteFrom').textContent = invite.fromName || '玩家';
  modal.dataset.inviteKey = key;
  modal.classList.add('invite-front');
  modal.classList.remove('hidden');
}

function concealMatchInvite(key) {
  const modal = el('matchInviteModal');
  if (!modal || modal.dataset.inviteKey !== key) return;
  modal.classList.add('hidden');
  modal.classList.remove('invite-front');
  modal.dataset.inviteKey = '';
}

const declinedBusy = new Set();

function showInviteDialog(invite) {
  if (!invite) return;
  const key = matchInviteKey(invite);
  const blocked = incomingInviteBlock();
  if (blocked) {
    dropInvite(key);
    if (!declinedBusy.has(key)) {
      declinedBusy.add(key);
      postMatch('/api/match/answer', { accept: false, busy: blocked, inviteId: invite.id });
    }
    return;
  }
  const waitMs = Number(invite.until) ? invite.until - Date.now() : 30000;
  holdInvite({
    key,
    waitMs,
    present() { presentMatchInvite(invite, key); },
    conceal() { concealMatchInvite(key); },
    settle(accept, why) {
      postMatch('/api/match/answer', { accept, inviteId: invite.id, timeout: why === 'timeout' }).then((result) => {
        if (result && result.error) showGameToast(result.error, 'danger');
        if (accept && result && result.ok) openMatch(invite.mode === 'ranked' ? 'ranked' : 'match');
        else if (why !== 'timeout') refresh();
      });
    },
  });
}

function syncMatchInvites(data) {
  const list = Array.isArray(data && data.invites)
    ? data.invites
    : (data && data.invite ? [data.invite] : []);
  const live = new Set(list.map(matchInviteKey));
  for (const key of inviteKeys()) {
    if (key.startsWith('match:') && !live.has(key)) dropInvite(key);
  }
  for (const invite of list) showInviteDialog(invite);
}

function answerInvite(accept) {
  const key = el('matchInviteModal')?.dataset.inviteKey;
  if (key) releaseInvite(key, !!accept);
}

async function refresh() {
  const picker = el('roomPicker');
  if (!net.token || !picker || picker.hidden) {
    closeInviteDialog();
    return;
  }
  const matchOpen = page === 'match' && el('matchPage') && !el('matchPage').hidden;
  const enter = matchOpen ? '1' : '0';
  const previous = new Set(((partyView && partyView.pending) || []).map((row) => Number(row.uid)));
  for (const uid of matchInvitePending) previous.add(uid);
  const gen = ++matchStateGen;
  const data = await readJson(`/api/match/state?${authQuery(`&mode=${mode}&enter=${enter}`)}`);
  if (gen !== matchStateGen) return;
  settleMatchInvites(previous, data);
  if (data && data.toast) showGameToast(data.toast);
  if (data && data.mode) mode = data.mode;
  syncMatchInvites(data);
  unshelveInvitePrefix('match:');
  if (page === 'match') {
    paintMatchHeading();
    setRankedNav();
    renderParty(data);
  }
}

function openMatch(nextMode) {
  mode = nextMode;
  showPage('match');
  refresh();
}

export function abandonMatchPartyView() {
  page = '';
  rankedJoined = false;
  partyView = null;
  hideMatchChrome();
  const node = el('matchPage');
  if (node) node.hidden = true;
}

export function exitPartyRoom() {
  const ranked = mode === 'ranked' || (partyView && partyView.mode === 'ranked');
  postMatch('/api/match/leave', {});
  rankedJoined = false;
  page = '';
  partyView = null;
  setMatchNav(false);
  setRankedNav(false);
  setFriendPanel(false);
  hideMatchChrome();
  if (ranked) openRankedHall();
  else showHallHome();
}

export function resumeMatchParty(origin) {
  me.ready = false;
  const rankedPage = el('rankedPage');
  if (rankedPage) rankedPage.hidden = true;
  const picker = el('roomPicker');
  if (picker) picker.hidden = false;
  const body = el('lobbyBody');
  if (body) body.hidden = true;
  openMatch(origin === 'ranked' ? 'ranked' : 'match');
}

export async function offerMatchReconnect() {
  if (!net.token) return false;
  const data = await readJson(`/api/match/state?${authQuery('&mode=match&enter=0')}`);
  if (!data || data.parked || !Array.isArray(data.members) || !data.members.length) return false;
  showMatchReconnectPrompt(data, {
    onEnter: () => openMatch(data.mode === 'ranked' ? 'ranked' : 'match'),
    onExit: () => postMatch('/api/match/leave', {}),
  });
  return true;
}

export function initMatchmaking() {
  document.addEventListener('hall-dismiss-popups', () => {
    setFriendPanel(false);
    setRankedTasks(false);
    const key = el('matchInviteModal')?.dataset.inviteKey;
    if (key) dismissInviteKey(key);
  });
  el('hallMatchBtn')?.addEventListener('click', () => openMatch('match'));
  el('hallRankModeBtn')?.addEventListener('click', () => openRankedHall());
  el('rankedHallBack')?.addEventListener('click', async () => {
    setRankedBoard(false, true);
    if (page === 'match' || rankedJoined) await postMatch('/api/match/leave', {});
    rankedJoined = false;
    page = '';
    setMatchNav(false);
    setRankedNav(false);
    hideMatchChrome();
    showHallHome();
  });
  el('rankedRewardRow')?.addEventListener('wheel', (event) => {
    const row = event.currentTarget;
    if (row.scrollWidth <= row.clientWidth) return;
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    row.scrollLeft += event.deltaY;
    event.preventDefault();
  }, { passive: false });
  el('rankedBoardBtn')?.addEventListener('click', () => {
    const panel = el('rankedBoard');
    setRankedBoard(!(panel && !panel.hidden && panel.classList.contains('is-open')));
  });
  el('rankedBoardClose')?.addEventListener('click', () => setRankedBoard(false));
  el('rankedStartBtn')?.addEventListener('click', () => beginRanked());
  el('rankedTaskBtn')?.addEventListener('click', async () => {
    if (page !== 'match' || mode !== 'ranked') return;
    const panel = el('rankedTaskPanel');
    if (panel && !panel.hidden) {
      setRankedTasks(false);
      return;
    }
    setFriendPanel(false);
    setRankedTasks(true);
    await loadRanked();
  });
  el('rankedTaskClose')?.addEventListener('click', () => setRankedTasks(false));
  el('matchFriendClose')?.addEventListener('click', () => setFriendPanel(false));
  el('matchInviteDecline')?.addEventListener('click', () => answerInvite(false));
  el('matchInviteAccept')?.addEventListener('click', () => answerInvite(true));
  el('matchStartBtn')?.addEventListener('click', () => {
    if (page !== 'match') return;
    const button = el('matchStartBtn');
    const path = button?.dataset.action === 'cancel' ? '/api/match/cancel' : '/api/match/start';
    postMatch(path, {}).then((result) => {
      const hint = el('matchHint');
      if (hint && result && result.error) {
        hint.textContent = result.error;
        hint.dataset.sticky = '1';
      }
      refresh();
    });
  });
  el('matchReadyBtn')?.addEventListener('click', async () => {
    const button = el('matchReadyBtn');
    const ready = button?.dataset.ready !== '1';
    const result = await postMatch('/api/match/ready', { ready });
    const hint = el('matchHint');
    if (hint && result && result.error) {
      hint.textContent = result.error;
      hint.dataset.sticky = '1';
    }
    refresh();
  });
  document.addEventListener('match-party-back', (event) => {
    const onParty = page === 'match' || (el('matchPage') && !el('matchPage').hidden);
    if (!onParty) return;
    event.preventDefault();
    exitPartyRoom();
  });
  el('hallPageBack')?.addEventListener('click', () => {
    if (takeRoomLordBack()) return;
    if (page === 'match') return;
    setMatchNav(false);
    setRankedNav(false);
    if (rankedJoined) postMatch('/api/match/leave', {});
    rankedJoined = false;
    if ((lobby.origin === 'match' || lobby.origin === 'ranked') && net.roomId) {
      net.leaveRoom();
      lobby.origin = '';
      enteredRoom = '';
    }
    showHallHome();
  });
  if (timer) clearInterval(timer);
  timer = setInterval(refresh, 1000);
}
