/**
 * 对局通知：按战事、资源、政务、预警分栏，每栏最多 8 条。
 * 标题旁取消勾选后，这一类新通知不再进入通知栏，对应提示也不再弹出。
 */

import { net } from '../net.js';
import { notifyPanelOpen, onPanelOpen } from './panelBus.js';
import { isSlitOpen, syncSlit } from './panelMotion.js';
import { hasEnteredGame, myCities, onExitGame, refs } from './state.js';

const TABS = [
  { id: 'battle', label: '战事', empty: '暂无战事' },
  { id: 'resource', label: '资源', empty: '暂无资源' },
  { id: 'loss', label: '政务', empty: '暂无政务' },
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
let detailOpen = false;
let detailTimer = 0;
let detailBattle = null;
let detailPage = 0;
const ignoredKeys = new Set();
const battleLogs = new Map();
const TICK_PAGE = 8;
const TICK_LOG_STORE = 'rts-battle-tick-logs';
const TICK_KIND = { infantry: '步兵', archer: '弓兵', cavalry: '骑兵' };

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

/** 没标分类的提示始终弹出。标了战事、资源、政务、预警的，只有勾选后才弹。 */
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
    const card = document.createElement('div');
    card.className = 'notice-card is-unread';
    card.dataset.noticeId = String(row.id);
    if (row.tab !== 'battle') card.classList.add('is-clickable');
    const head = document.createElement('span');
    head.className = 'notice-card-head';
    const title = document.createElement('strong');
    const tab = TABS.find((entry) => entry.id === row.tab);
    title.textContent = row.title || (tab ? tab.label : '通知');
    const mark = document.createElement('span');
    mark.className = 'notice-unread';
    mark.textContent = '未读';
    head.append(title, mark);
    const note = document.createElement('span');
    note.className = 'pp-task-note';
    note.textContent = row.subtitle || row.text;
    const meta = document.createElement('span');
    meta.className = 'pp-task-meta';
    meta.textContent = clockText(row.at);
    const main = document.createElement('div');
    main.className = 'notice-card-main';
    main.append(note, meta);
    if (row.tab === 'battle') {
      card.dataset.noticeBattle = '1';
      const actions = document.createElement('div');
      actions.className = 'notice-card-actions';
      const detail = document.createElement('button');
      detail.type = 'button';
      detail.dataset.noticeAction = 'detail';
      detail.textContent = '详细';
      const ignore = document.createElement('button');
      ignore.type = 'button';
      ignore.dataset.noticeAction = 'ignore';
      ignore.textContent = '忽略';
      actions.append(detail, ignore);
      const body = document.createElement('div');
      body.className = 'notice-card-row';
      body.append(main, actions);
      card.append(head, body);
    } else {
      card.append(head, main);
    }
    item.append(card);
    list.append(item);
  }
}

function noticeKey(row) {
  const id = String(row && row.battleId || '');
  if (id) return `b:${id}`;
  return `t:${row && row.text || ''}`;
}

function stopDetailTimer() {
  if (!detailTimer) return;
  window.clearInterval(detailTimer);
  detailTimer = 0;
}

function requestBattleDetail() {
  if (!detailOpen || !detailBattle) return;
  net.send({
    t: 'battle-detail',
    battleId: detailBattle.battleId,
    cityName: detailBattle.cityName,
  });
}

function logKey(battle) {
  const id = String(battle && (battle.battleId || battle.id) || '');
  if (id) return `b:${id}`;
  return `c:${battle && battle.cityName || ''}`;
}

function findBattleLog(battle) {
  if (!battle) return null;
  if (battle.battleId && battleLogs.has(`b:${battle.battleId}`)) return battleLogs.get(`b:${battle.battleId}`);
  const city = battle.cityName || '';
  if (city && battleLogs.has(`c:${city}`)) return battleLogs.get(`c:${city}`);
  if (!city && !battle.battleId) return null;
  for (const log of battleLogs.values()) {
    if (battle.battleId && log.id === battle.battleId) return log;
    if (city && log.cityName === city && (!battle.battleId || !log.id || log.id === battle.battleId)) return log;
  }
  return null;
}

function persistBattleLogs() {
  const list = [...battleLogs.entries()].slice(-20);
  try {
    sessionStorage.setItem(TICK_LOG_STORE, JSON.stringify(list));
  } catch {
    /* 记录太大时这一局只留在内存里 */
  }
}

function loadBattleLogs() {
  try {
    const list = JSON.parse(sessionStorage.getItem(TICK_LOG_STORE) || '[]');
    if (!Array.isArray(list)) return;
    for (const entry of list) {
      if (!entry || !entry[0] || !entry[1]) continue;
      battleLogs.set(entry[0], entry[1]);
    }
  } catch {
    /* 坏掉的本地记录从空日志开始 */
  }
}

function tickSignature(tick) {
  const changes = (tick && tick.changes || []).map((change) => [
    change.side || '',
    change.name || '',
    change.unitType || '',
    Number(change.from),
    Number(change.to),
  ]);
  return JSON.stringify([changes, Number(tick && tick.wallFrom), Number(tick && tick.wallTo)]);
}

function rememberBattleLog(payload) {
  const id = String(payload && payload.id || '');
  const cityName = String(payload && payload.cityName || '交战');
  const key = id ? `b:${id}` : `c:${cityName}`;
  const cityKey = `c:${cityName}`;
  const prev = battleLogs.get(key) || (cityKey !== key ? battleLogs.get(cityKey) : null) || {
    id: '',
    cityName,
    ticks: [],
    ended: false,
    omitted: 0,
    epoch: 0,
    nBase: 0,
  };
  if (cityKey !== key) battleLogs.delete(cityKey);
  const incoming = Array.isArray(payload && payload.ticks) ? payload.ticks : [];
  const before = (prev.ticks || []).length;
  const wasEnded = prev.ended === true;
  const epoch = Number(payload && payload.startedAt) || 0;
  let base = Number(prev.nBase) || 0;
  const maxShown = (prev.ticks || []).reduce((max, tick) => Math.max(max, Number(tick.n) || 0), 0);
  let restart = epoch > 0 && prev.epoch > 0 && epoch !== prev.epoch;
  if (!restart && (!epoch || !prev.epoch) && incoming.length && (prev.ticks || []).length) {
    const storedAt = new Map();
    for (const tick of prev.ticks) {
      const serverN = Number(tick.n) - base;
      if (serverN > 0) storedAt.set(serverN, tick);
    }
    restart = incoming.some((tick) => {
      const stored = storedAt.get(Number(tick && tick.n));
      return stored && tickSignature(stored) !== tickSignature(tick);
    });
  }
  if (restart) {
    base = maxShown;
    prev.nBase = base;
  }
  if (epoch) prev.epoch = epoch;
  let revised = false;
  if (incoming.length) {
    const byN = new Map((prev.ticks || []).map((tick) => [Number(tick.n), tick]));
    for (const tick of incoming) {
      const n = Number(tick && tick.n);
      if (!tick || !Number.isFinite(n)) continue;
      const shown = base + n;
      if (byN.has(shown)) {
        const stored = byN.get(shown);
        if (!stored) continue;
        // 中途有部队加入后，同一拍的兵数差和伤害加成会变。已经记下的那一拍也要换成新的。
        for (const key of ['accelPercent', 'attackMultiplier', 'defendMultiplier', 'troopRatio', 'attackTroops', 'defendTroops']) {
          if (tick[key] === undefined || stored[key] === tick[key]) continue;
          stored[key] = tick[key];
          revised = true;
        }
        if (tickSignature(stored) !== tickSignature(tick)) {
          stored.changes = tick.changes;
          stored.countered = tick.countered;
          stored.wallFrom = tick.wallFrom;
          stored.wallTo = tick.wallTo;
          revised = true;
        }
        continue;
      }
      byN.set(shown, { ...tick, n: shown });
    }
    prev.ticks = [...byN.values()].sort((a, b) => Number(b.n) - Number(a.n));
  }
  prev.revised = revised;
  prev.grew = prev.ticks.length > before;
  prev.id = id || prev.id;
  prev.cityName = cityName || prev.cityName;
  prev.omitted = Math.max(Number(prev.omitted) || 0, Number(payload && payload.omitted) || 0);
  if (payload && payload.ended) prev.ended = true;
  prev.justEnded = !wasEnded && prev.ended === true;
  battleLogs.set(key, prev);
  if (detailBattle && !detailBattle.battleId && prev.id) detailBattle.battleId = prev.id;
  persistBattleLogs();
  return prev;
}

function sideLabel(side) {
  if (side === 'attacker') return '攻';
  if (side === 'defender') return '守';
  return '三';
}

const TICK_COUNTER = { archer: 'infantry', cavalry: 'archer', infantry: 'cavalry' };

function counterSideName(side) {
  if (side === 'attacker') return '攻方';
  if (side === 'defender') return '守方';
  return '第三方';
}

function tickCounterMarks(tick) {
  if (Array.isArray(tick && tick.countered) && tick.countered.length) return tick.countered;
  const changes = (tick && tick.changes || []).filter((change) => change && change.side && change.side !== 'wall');
  const marks = [];
  const seen = new Set();
  for (const hit of changes) {
    for (const other of changes) {
      if (other === hit || other.side === hit.side) continue;
      if (hit.unitType === 'ambush' || other.unitType === 'ambush') continue;
      if (TICK_COUNTER[other.unitType] !== hit.unitType) continue;
      const key = `${hit.side}:${hit.unitType}:${hit.name || ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      marks.push({
        side: hit.side === 'attacker' || hit.side === 'defender' ? hit.side : 'party',
        unitType: hit.unitType,
        name: hit.name || '',
      });
    }
  }
  return marks;
}

function formatMultiplier(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '100%';
  return `${Math.round(n * 100)}%`;
}

function troopRatioText(tick) {
  const ratio = Number(tick && tick.troopRatio);
  if (!Number.isFinite(ratio) || ratio <= 0) return '兵数差 —';
  return `兵数差 ${Math.round(ratio * 100)}%`;
}

function tickPaceLabel(tick) {
  if (!tick || tick.accelPercent === undefined || tick.accelPercent === null || tick.accelPercent === '') return '';
  const percent = Math.max(0, Math.round(Number(tick.accelPercent) || 0));
  const attack = formatMultiplier(tick.attackMultiplier);
  const defend = formatMultiplier(tick.defendMultiplier);
  const damage = attack === defend ? `伤害加成 ${attack}` : `伤害加成 攻 ${attack} · 守 ${defend}`;
  return `加速 ${percent}% · ${troopRatioText(tick)} · ${damage}`;
}

function counterHeadline(marks) {
  const sides = [];
  for (const mark of marks) {
    const name = counterSideName(mark.side);
    if (!sides.includes(name)) sides.push(name);
  }
  return sides.length ? `${sides.join('、')}被克制` : '';
}

function renderBattleLog(log) {
  const body = document.getElementById('noticeBattleBody');
  if (!body) return;
  body.replaceChildren();
  const block = document.createElement('section');
  block.className = 'notice-battle-block';
  const head = document.createElement('div');
  head.className = 'notice-tick-head';
  const title = document.createElement('h3');
  title.textContent = (log && log.cityName) || '交战';
  const status = document.createElement('span');
  status.className = `notice-tick-status ${log && log.ended ? 'is-ended' : 'is-live'}`;
  status.textContent = log && log.ended ? '已结束' : '交战中';
  head.append(title, status);
  block.append(head);
  const ticks = log && Array.isArray(log.ticks) ? log.ticks : [];
  if (!ticks.length) {
    const wait = document.createElement('p');
    wait.className = 'pp-empty';
    wait.textContent = log && log.ended ? '这场交战已经结束，没有留下逐拍记录' : '正在记录每一拍';
    block.append(wait);
    body.append(block);
    return;
  }
  const pages = Math.max(1, Math.ceil(ticks.length / TICK_PAGE));
  if (detailPage > pages - 1) detailPage = pages - 1;
  if (detailPage < 0) detailPage = 0;
  const slice = ticks.slice(detailPage * TICK_PAGE, detailPage * TICK_PAGE + TICK_PAGE);
  const summary = document.createElement('p');
  summary.className = 'notice-tick-summary';
  summary.textContent = `共 ${ticks.length} 拍，最新在上`;
  block.append(summary);
  const list = document.createElement('ul');
  list.className = 'notice-tick-list pp-task-list';
  slice.forEach((tick, index) => {
    const item = document.createElement('li');
    const card = document.createElement('article');
    card.className = 'notice-card notice-tick-card';
    if (detailPage === 0 && index === 0) card.classList.add('is-latest');
    const marks = tickCounterMarks(tick);
    const no = document.createElement('div');
    no.className = 'notice-tick-no';
    const noText = document.createElement('span');
    noText.textContent = `第 ${tick.n} 拍`;
    no.append(noText);
    const headline = counterHeadline(marks);
    if (headline) {
      const tag = document.createElement('span');
      tag.className = 'notice-tick-counter';
      tag.textContent = headline;
      no.append(tag);
    }
    const pace = tickPaceLabel(tick);
    if (pace) {
      const paceNode = document.createElement('span');
      paceNode.className = 'notice-tick-pace';
      paceNode.textContent = pace;
      no.append(paceNode);
    }
    card.append(no);
    for (const change of tick.changes || []) {
      card.append(tickChangeRow(change, marks));
    }
    for (const mark of marks) {
      const shown = (tick.changes || []).some((change) => (
        change.side === mark.side
        && change.unitType === mark.unitType
        && (change.name || '') === (mark.name || '')
      ));
      if (shown) continue;
      const note = document.createElement('div');
      note.className = 'notice-tick-line';
      const who = document.createElement('span');
      who.className = 'notice-tick-who';
      const kind = TICK_KIND[mark.unitType] || '步兵';
      who.textContent = mark.name ? `${mark.name} ${kind}` : kind;
      const tag = document.createElement('span');
      tag.className = 'notice-tick-counter';
      tag.textContent = '被克制';
      note.append(who, tag);
      card.append(note);
    }
    if (Number(tick.wallFrom) !== Number(tick.wallTo)) {
      card.append(tickChangeRow({
        side: 'wall',
        name: '',
        unitType: '',
        from: tick.wallFrom,
        to: tick.wallTo,
      }));
    }
    item.append(card);
    list.append(item);
  });
  block.append(list);
  if (log.omitted > 0 && detailPage === pages - 1) {
    const note = document.createElement('p');
    note.className = 'pp-task-note';
    note.textContent = `更早的 ${log.omitted} 拍未保存`;
    block.append(note);
  }
  if (pages > 1) {
    const pager = document.createElement('div');
    pager.className = 'notice-tick-pager';
    const prev = document.createElement('button');
    prev.type = 'button';
    prev.dataset.tickPage = 'prev';
    prev.textContent = '上一页';
    prev.disabled = detailPage <= 0;
    const mark = document.createElement('span');
    mark.textContent = `${detailPage + 1} / ${pages}`;
    const next = document.createElement('button');
    next.type = 'button';
    next.dataset.tickPage = 'next';
    next.textContent = '下一页';
    next.disabled = detailPage >= pages - 1;
    pager.append(prev, mark, next);
    block.append(pager);
  }
  body.append(block);
}

function rowWasCountered(change, marks) {
  if (change.countered === true) return true;
  if (change.countered === false) return false;
  return (marks || []).some((mark) => (
    mark.side === change.side
    && mark.unitType === change.unitType
    && (mark.name || '') === (change.name || '')
  ));
}

function tickChangeRow(change, marks) {
  const row = document.createElement('div');
  const wall = change.side === 'wall';
  const countered = !wall && rowWasCountered(change, marks);
  row.className = `notice-tick-line${wall ? ' is-wall' : ''}${countered ? ' is-countered' : ''}`;
  const side = document.createElement('span');
  side.className = `notice-tick-side is-${wall ? 'wall' : change.side || 'party'}`;
  side.textContent = wall ? '防' : sideLabel(change.side);
  const who = document.createElement('span');
  who.className = 'notice-tick-who';
  const kind = wall ? '城防' : (TICK_KIND[change.unitType] || '步兵');
  who.textContent = change.name ? `${change.name} ${kind}` : kind;
  const flow = document.createElement('span');
  flow.className = 'notice-tick-flow';
  flow.textContent = `${change.from} → ${change.to}`;
  const delta = document.createElement('span');
  delta.className = 'notice-tick-delta';
  delta.textContent = `-${Math.max(0, Number(change.from) - Number(change.to))}`;
  row.append(side, who, flow, delta);
  if (countered) {
    const tag = document.createElement('span');
    tag.className = 'notice-tick-counter';
    tag.textContent = '被克制';
    row.append(tag);
  }
  return row;
}

function setBattleDetail(open, battle) {
  detailOpen = open;
  const view = document.getElementById('noticeBattleDetailView');
  if (!open) {
    detailBattle = null;
    stopDetailTimer();
    if (view) view.hidden = true;
    if (refs.noticeList) refs.noticeList.hidden = false;
    return;
  }
  const next = battle || detailBattle;
  const previous = findBattleLog(detailBattle);
  const nextLog = findBattleLog(next);
  if (!previous || !nextLog || previous !== nextLog) detailPage = 0;
  detailBattle = next;
  if (view) view.hidden = false;
  if (refs.noticeList) refs.noticeList.hidden = true;
  const saved = findBattleLog(detailBattle);
  if (saved) renderBattleLog(saved);
  else {
    const body = document.getElementById('noticeBattleBody');
    if (body) {
      body.replaceChildren();
      const wait = document.createElement('p');
      wait.className = 'pp-empty';
      wait.textContent = '正在记录每一拍';
      body.append(wait);
    }
  }
  if (saved && saved.ended && (saved.ticks || []).length) return;
  requestBattleDetail();
  stopDetailTimer();
  detailTimer = window.setInterval(requestBattleDetail, 1000);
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
  if (ignoredKeys.has(noticeKey(row))) return;
  notices.unshift({
    id: nextNoticeId++,
    kind: row.kind,
    tab,
    text: row.text,
    title: row.title || '',
    subtitle: row.subtitle || '',
    battleId: row.battleId || '',
    cityName: row.cityName || '',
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
  if (!open) {
    stopDetailTimer();
    return;
  }
  if (detailOpen) {
    requestBattleDetail();
    if (!detailTimer) detailTimer = window.setInterval(requestBattleDetail, 1000);
    return;
  }
  renderNoticeList();
}

function toggleNoticePanel() {
  if (!refs.noticePanel) return;
  if (refs.gameOps && refs.gameOps.classList.contains('hidden')) return;
  setNoticePanelOpen(!isSlitOpen(refs.noticePanel));
}

/** 离开对局、右键或点地图时收回通知面板 */
export function closeNoticePanel() {
  setNoticePanelOpen(false);
}

function selectTab(tab) {
  if (!TABS.some((item) => item.id === tab)) return;
  if (detailOpen) setBattleDetail(false);
  activeTab = tab;
  paintTabs();
  renderNoticeList();
}

function cityFromNotice(text) {
  const match = String(text || '').match(/「([^」]+)」/);
  return match ? match[1] : '';
}

function openBattleDetail(id) {
  const row = notices.find((item) => String(item.id) === String(id));
  if (!row) return;
  activeTab = 'battle';
  paintTabs();
  setBattleDetail(true, {
    battleId: row.battleId || '',
    cityName: row.cityName || cityFromNotice(row.text),
  });
}

function forgetBattleLog(battleId) {
  const id = String(battleId || '');
  if (!id) return;
  battleLogs.delete(`b:${id}`);
  for (const [key, log] of [...battleLogs.entries()]) {
    if (log && String(log.id) === id) battleLogs.delete(key);
  }
  persistBattleLogs();
  if (detailOpen && detailBattle && String(detailBattle.battleId) === id) setBattleDetail(false);
}

function ignoreNotice(id) {
  const row = notices.find((item) => String(item.id) === String(id));
  if (!row) return;
  const key = noticeKey(row);
  if (key !== 't:') ignoredKeys.add(key);
  if (row.battleId) {
    net.send({ t: 'battle-dismiss', battleId: row.battleId });
    forgetBattleLog(row.battleId);
  }
  for (let i = notices.length - 1; i >= 0; i -= 1) {
    if (noticeKey(notices[i]) !== key) continue;
    if (!notices[i].read) unread = Math.max(0, unread - 1);
    notices.splice(i, 1);
  }
  paintBadge();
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
  ignoredKeys.clear();
  battleLogs.clear();
  try { sessionStorage.removeItem(TICK_LOG_STORE); } catch { /* 清不掉也不影响退出 */ }
  activeTab = 'battle';
  setBattleDetail(false);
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
      const pageBtn = event.target.closest('[data-tick-page]');
      if (pageBtn && !pageBtn.disabled) {
        event.stopPropagation();
        const saved = findBattleLog(detailBattle);
        const pages = saved ? Math.ceil((saved.ticks || []).length / TICK_PAGE) : 1;
        if (pageBtn.dataset.tickPage === 'prev') detailPage = Math.max(0, detailPage - 1);
        else detailPage = Math.min(pages - 1, detailPage + 1);
        if (saved) renderBattleLog(saved);
        return;
      }
      const tab = event.target.closest('[data-notice-tab]');
      if (tab) {
        selectTab(tab.dataset.noticeTab);
        return;
      }
      const action = event.target.closest('[data-notice-action]');
      if (action) {
        event.stopPropagation();
        const card = action.closest('[data-notice-id]');
        if (!card) return;
        if (action.dataset.noticeAction === 'detail') openBattleDetail(card.dataset.noticeId);
        else ignoreNotice(card.dataset.noticeId);
        return;
      }
      const card = event.target.closest('[data-notice-id]');
      if (card && card.dataset.noticeBattle !== '1') markNoticeRead(card.dataset.noticeId);
    });
  }
  const backBtn = document.getElementById('noticeBattleBack');
  if (backBtn && backBtn.dataset.bound !== '1') {
    backBtn.dataset.bound = '1';
    backBtn.addEventListener('click', () => setBattleDetail(false));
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
  loadBattleLogs();
  paintFilter();
  paintTabs();
  onPanelOpen((source) => {
    if (source !== 'notice') setNoticePanelOpen(false);
  });
  net.on('battle-detail', (msg) => {
    if (!detailOpen) return;
    const rows = msg && Array.isArray(msg.battles) ? msg.battles : [];
    const payload = rows[0] || {
      id: detailBattle && detailBattle.battleId || '',
      cityName: detailBattle && detailBattle.cityName || '交战',
      ended: true,
      ticks: [],
    };
    const log = rememberBattleLog(payload);
    if (log.ended) stopDetailTimer();
    if (log.grew || log.revised || log.justEnded || !document.querySelector('#noticeBattleBody .notice-tick-card')) renderBattleLog(log);
  });
  net.on('player-notice', (msg) => {
    if (!msg || !msg.text) return;
    const kind = ['transport', 'attack', 'food', 'loss', 'premium', 'warn'].includes(msg.kind) ? msg.kind : 'transport';
    pushNotice({
      kind,
      text: String(msg.text),
      title: msg.title || '',
      subtitle: msg.subtitle || '',
      battleId: msg.battleId || '',
      cityName: msg.cityName || '',
    });
  });
  net.on('resources', () => {
    syncFood();
  });
  onExitGame(clearNotices);
  paintBadge();
}
