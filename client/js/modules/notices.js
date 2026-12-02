/**
 * 对局通知：按战事、资源、折损、预警分栏，每栏最多 8 条。
 * 标题旁取消勾选后，这一类新通知不再进入通知栏，对应提示也不再弹出。
 */

import { net } from '../net.js';
import { notifyPanelOpen, onPanelOpen } from './panelBus.js';
import { isSlitOpen, syncSlit } from './panelMotion.js';
import { hasEnteredGame, myCities, onExitGame, refs } from './state.js';

const TABS = [
  { id: 'battle', label: '战事', empty: '暂无战事' },
  { id: 'resource', label: '资源', empty: '暂无资源' },
  { id: 'loss', label: '折损', empty: '暂无折损' },
  { id: 'warn', label: '预警', empty: '暂无预警' },
];

const KIND_TAB = {
  attack: 'battle',
  transport: 'resource',
  premium: 'resource',
  loss: 'loss',
  food: 'warn',
  warn: 'warn',
};

const FILTER_KEY = 'rts-toast-filter';
const MAX_PER_TAB = 8;

const notices = [];
const foodShort = new Set();
let unread = 0;
let nextNoticeId = 1;
let activeTab = 'battle';
let filterOpen = false;

function loadFilter() {
  const on = {};
  for (const tab of TABS) on[tab.id] = true;
  try {
    const saved = JSON.parse(localStorage.getItem(FILTER_KEY) || '{}');
    for (const tab of TABS) {
      if (typeof saved[tab.id] === 'boolean') on[tab.id] = saved[tab.id];
    }
  } catch {
    /* 坏掉的本地记录按全部接收 */
  }
  return on;
}

const toastFilter = loadFilter();

/** 没标分类的提示始终弹出。标了战事、资源、折损、预警的，只有勾选后才弹。 */
export function toastCategoryEnabled(category) {
  const known = TABS.some((tab) => tab.id === category);
  if (!category || !known) return true;
  return toastFilter[category] !== false;
}

function tabOf(kind) {
  return KIND_TAB[kind] || 'warn';
}

function clockText(at) {
  const date = new Date(Number(at) || Date.now());
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function noticeButton() {
  return refs.gameOps && refs.gameOps.querySelector('[data-action="notice"]');
}

function paintBadge() {
  const button = noticeButton();
  if (!button) return;
  const badge = button.querySelector('.ops-task-badge');
  if (!badge) return;
  const count = unread;
  badge.hidden = count <= 0;
  badge.textContent = count > 99 ? '99+' : String(count);
  if (count > 0) button.setAttribute('aria-description', `${count} 条新通知`);
  else button.removeAttribute('aria-description');
}

function unreadOn(tab) {
  return notices.some((row) => row.tab === tab && !row.read);
}

function dropReadNotices() {
  for (let i = notices.length - 1; i >= 0; i -= 1) {
    if (notices[i] && notices[i].read) notices.splice(i, 1);
  }
}

function renderNoticeList() {
  const list = refs.noticeList;
  if (!list) return;
  dropReadNotices();
  list.replaceChildren();
  const rows = notices.filter((row) => row.tab === activeTab && !row.read);
  if (!rows.length) {
    const empty = document.createElement('li');
    empty.className = 'pp-empty';
    const tab = TABS.find((item) => item.id === activeTab);
    empty.textContent = tab ? tab.empty : '暂无通知';
    list.append(empty);
    return;
  }
  for (const row of rows) {
    const item = document.createElement('li');
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'notice-card is-unread';
    card.dataset.noticeId = String(row.id);
    const head = document.createElement('span');
    head.className = 'notice-card-head';
    const title = document.createElement('strong');
    const tab = TABS.find((entry) => entry.id === row.tab);
    title.textContent = tab ? tab.label : '通知';
    const mark = document.createElement('span');
    mark.className = 'notice-unread';
    mark.textContent = '未读';
    head.append(title, mark);
    const note = document.createElement('span');
    note.className = 'pp-task-note';
    note.textContent = row.text;
    const meta = document.createElement('span');
    meta.className = 'pp-task-meta';
    meta.textContent = clockText(row.at);
    card.append(head, note, meta);
    item.append(card);
    list.append(item);
  }
}

function paintTabs() {
  const root = refs.noticePanel;
  if (!root) return;
  for (const button of root.querySelectorAll('[data-notice-tab]')) {
    const tab = button.dataset.noticeTab;
    const on = tab === activeTab;
    const fresh = unreadOn(tab);
    button.classList.toggle('active', on);
    button.setAttribute('aria-selected', on ? 'true' : 'false');
    let dot = button.querySelector('.notice-tab-dot');
    if (fresh) {
      if (!dot) {
        dot = document.createElement('span');
        dot.className = 'notice-tab-dot';
        dot.setAttribute('aria-hidden', 'true');
        button.append(dot);
      }
      button.setAttribute('aria-description', '有未读');
    } else {
      if (dot) dot.remove();
      button.removeAttribute('aria-description');
    }
  }
}

function panelOpen() {
  return !!(refs.noticePanel && isSlitOpen(refs.noticePanel));
}

function markNoticeRead(id) {
  const index = notices.findIndex((item) => String(item.id) === String(id));
  if (index < 0) return;
  if (!notices[index].read) unread = Math.max(0, unread - 1);
  notices.splice(index, 1);
  paintBadge();
  paintTabs();
  const list = refs.noticeList;
  const card = list && list.querySelector(`[data-notice-id="${String(id)}"]`);
  const item = card && card.closest('li');
  if (!item || item.classList.contains('is-leaving')) {
    renderNoticeList();
    return;
  }
  dismissNoticeCell(item);
}

/** 已读格子先滑出并收起，动画结束后再从列表拿掉。最后一条收完再补空状态。 */
function dismissNoticeCell(item) {
  const list = item.parentElement;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finish = () => {
    if (!item.isConnected) return;
    item.remove();
    if (list && !list.querySelector('.notice-card')) renderNoticeList();
  };
  if (reduce) {
    finish();
    return;
  }
  item.classList.add('is-leaving');
  item.style.overflow = 'hidden';
  item.style.maxHeight = `${item.offsetHeight}px`;
  const card = item.querySelector('.notice-card');
  if (card) {
    card.style.opacity = '0';
    card.style.transform = 'translateX(14px)';
  }
  requestAnimationFrame(() => {
    item.style.maxHeight = '0px';
    item.style.marginBottom = '-8px';
  });
  let settled = false;
  const done = (event) => {
    if (event && event.target !== item) return;
    if (settled) return;
    settled = true;
    item.removeEventListener('transitionend', done);
    finish();
  };
  item.addEventListener('transitionend', done);
  window.setTimeout(done, 320);
}

function trimTab(tab) {
  const rows = notices.filter((row) => row.tab === tab);
  while (rows.length > MAX_PER_TAB) {
    const oldest = rows.pop();
    const index = notices.indexOf(oldest);
    if (index < 0) break;
    if (!notices[index].read) unread = Math.max(0, unread - 1);
    notices.splice(index, 1);
  }
}

function pushNotice(row) {
  const tab = tabOf(row.kind);
  if (!toastCategoryEnabled(tab)) return;
  notices.unshift({
    id: nextNoticeId++,
    kind: row.kind,
    tab,
    text: row.text,
    at: Date.now(),
    read: false,
  });
  trimTab(tab);
  if (notices[0] && notices[0].tab === tab && !notices[0].read) unread += 1;
  paintBadge();
  paintTabs();
  if (panelOpen()) renderNoticeList();
}

function syncFood() {
  if (!hasEnteredGame()) return;
  const now = new Set();
  for (const city of myCities.list || []) {
    if (!city || !city.id || !city.resources) continue;
    const upkeep = Math.round(Number(city.daily && city.daily.foodUpkeep) || 0);
    const stock = Math.round(Number(city.resources.food) || 0);
    if (!(upkeep > 0 && stock < upkeep)) continue;
    const key = String(city.id);
    now.add(key);
    if (!foodShort.has(key)) {
      pushNotice({
        kind: 'food',
        text: `「${city.name || '城池'}」粮耗不足：存粮 ${stock}，每日粮耗 ${upkeep}`,
      });
    }
  }
  foodShort.clear();
  for (const key of now) foodShort.add(key);
}

export function refreshGameNotices() {
  syncFood();
}

function setNoticePanelOpen(open) {
  if (!refs.noticePanel) return;
  if (open) {
    notifyPanelOpen('notice');
  } else {
    setFilterOpen(false);
  }
  syncSlit(refs.noticePanel, open);
  const button = noticeButton();
  if (button) button.classList.toggle('active', open);
  if (open) renderNoticeList();
}

function toggleNoticePanel() {
  if (!refs.noticePanel) return;
  if (refs.gameOps && refs.gameOps.classList.contains('hidden')) return;
  setNoticePanelOpen(!isSlitOpen(refs.noticePanel));
}

function selectTab(tab) {
  if (!TABS.some((item) => item.id === tab)) return;
  activeTab = tab;
  paintTabs();
  renderNoticeList();
}

function paintFilter() {
  const menu = document.getElementById('noticeFilterMenu');
  if (!menu) return;
  for (const input of menu.querySelectorAll('[data-toast-kind]')) {
    input.checked = toastFilter[input.dataset.toastKind] !== false;
  }
}

function setFilterOpen(open) {
  filterOpen = open;
  const menu = document.getElementById('noticeFilterMenu');
  const button = document.getElementById('noticeFilterBtn');
  if (menu) menu.hidden = !open;
  if (button) button.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function saveFilter() {
  localStorage.setItem(FILTER_KEY, JSON.stringify(toastFilter));
}

function clearNotices() {
  notices.length = 0;
  unread = 0;
  foodShort.clear();
  activeTab = 'battle';
  paintTabs();
  paintBadge();
  renderNoticeList();
  setNoticePanelOpen(false);
}

export function initNotices() {
  const button = noticeButton();
  if (button && button.dataset.bound !== '1') {
    button.dataset.bound = '1';
    button.addEventListener('click', toggleNoticePanel);
  }
  const root = refs.noticePanel;
  if (root && root.dataset.bound !== '1') {
    root.dataset.bound = '1';
    root.addEventListener('click', (event) => {
      const tab = event.target.closest('[data-notice-tab]');
      if (tab) {
        selectTab(tab.dataset.noticeTab);
        return;
      }
      const card = event.target.closest('[data-notice-id]');
      if (card) markNoticeRead(card.dataset.noticeId);
    });
  }
  const filterBtn = document.getElementById('noticeFilterBtn');
  if (filterBtn && filterBtn.dataset.bound !== '1') {
    filterBtn.dataset.bound = '1';
    filterBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      setFilterOpen(!filterOpen);
    });
  }
  const menu = document.getElementById('noticeFilterMenu');
  if (menu && menu.dataset.bound !== '1') {
    menu.dataset.bound = '1';
    menu.addEventListener('change', (event) => {
      const input = event.target.closest('[data-toast-kind]');
      if (!input) return;
      toastFilter[input.dataset.toastKind] = input.checked;
      saveFilter();
    });
    menu.addEventListener('click', (event) => event.stopPropagation());
  }
  if (!document.documentElement.dataset.noticeFilterBound) {
    document.documentElement.dataset.noticeFilterBound = '1';
    document.addEventListener('click', () => {
      if (filterOpen) setFilterOpen(false);
    });
  }
  paintFilter();
  paintTabs();
  onPanelOpen((source) => {
    if (source !== 'notice') setNoticePanelOpen(false);
  });
  net.on('player-notice', (msg) => {
    if (!msg || !msg.text) return;
    const kind = ['transport', 'attack', 'food', 'loss', 'premium', 'warn'].includes(msg.kind) ? msg.kind : 'transport';
    pushNotice({ kind, text: String(msg.text) });
  });
  net.on('resources', () => {
    syncFood();
  });
  onExitGame(clearNotices);
  paintBadge();
}
