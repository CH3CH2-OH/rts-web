/** 局内目标面板。条件和对局奖励由管理后台配置，达成后由服务端发放。 */

import { net } from '../net.js';
import { highlightCity, panToCity, showFactionCities } from './view.js';
import { getGameMap, inGameView, lobby, me, onExitGame, relations, roundRoster } from './state.js';
import { toLayoutLength, toLayoutX, toLayoutY } from '../stageScale.js';

const STOCK = { money: 'resMoney', food: 'resFood', troops: 'resTroops', honor: 'resHonor', premium: 'shopPremium' };

let rows = [];
let collapsed = mobileMatchUi();
let primed = false;
let generation = 0;
const seen = new Set();
const celebrating = new Set();
const queue = [];
let pumping = false;
let victoryKey = '';
let openLordId = '';

function el(id) {
  return document.getElementById(id);
}

function mobileMatchUi() {
  return !!document.getElementById('mobileStage');
}

function inChatOpen() {
  const chat = document.getElementById('inChatPanel');
  return !!(chat && !chat.hidden && chat.classList.contains('is-open'));
}

function closeMobileChat() {
  if (!mobileMatchUi() || !inChatOpen()) return;
  document.dispatchEvent(new CustomEvent('rts-close-in-chat'));
}

function syncGoalCount() {
  const node = el('goalPanelCount');
  if (!node) return;
  const playable = rows.filter((row) => row && row.condition !== 'victory');
  const done = playable.filter((row) => row.done).length;
  node.textContent = playable.length ? `${done}/${playable.length}` : '';
}

function syncMobileGoalChat(chatOpenOverride) {
  if (!mobileMatchUi()) return;
  const panel = el('goalPanel');
  const chat = document.getElementById('inChatPanel');
  if (!panel || !chat) return;
  const chatOpen = typeof chatOpenOverride === 'boolean' ? chatOpenOverride : inChatOpen();
  panel.classList.toggle('is-chat-hidden', chatOpen);
  chat.classList.toggle('is-goal-hidden', !panel.hidden && !collapsed && !chatOpen);
}

function motionOn() {
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function wait(ms) {
  return new Promise((resolve) => { window.setTimeout(resolve, ms); });
}

function cardOf(id) {
  const list = el('goalPanelList');
  if (!list) return null;
  for (const node of list.children) {
    if (node.dataset.goalId === id) return node;
  }
  return null;
}

function pinCard(li, row) {
  li.classList.toggle('is-pinned', !!(row && row.showCollapsed));
}

function fillCard(li, row) {
  li.className = 'goal-card';
  pinCard(li, row);
  li.dataset.goalId = row.id;
  const main = document.createElement('span');
  main.className = 'goal-card-main';
  const name = document.createElement('strong');
  name.textContent = row.name || '目标';
  const cond = document.createElement('span');
  cond.className = 'goal-card-cond';
  cond.textContent = row.conditionText || '';
  const reward = document.createElement('span');
  reward.className = 'goal-card-reward';
  reward.textContent = `${row.rewardText || '荣誉点'} ${row.rewardAmount || 0}`;
  main.append(name, cond, reward);
  const progress = document.createElement('span');
  progress.className = 'goal-card-progress';
  const current = Math.max(0, Math.min(Number(row.current) || 0, Number(row.count) || 0));
  progress.textContent = `${current}/${row.count || 0}`;
  li.replaceChildren(main, progress);
}

function renderList() {
  const list = el('goalPanelList');
  if (!list) return;
  const keep = new Set();
  for (const row of rows) {
    if (!row || row.condition === 'victory' || (row.done && !celebrating.has(row.id))) continue;
    keep.add(row.id);
    let li = cardOf(row.id);
    if (!li) {
      li = document.createElement('li');
      list.append(li);
      fillCard(li, row);
    } else if (!celebrating.has(row.id)) {
      pinCard(li, row);
      const name = li.querySelector('.goal-card-main strong');
      const cond = li.querySelector('.goal-card-cond');
      const reward = li.querySelector('.goal-card-reward');
      const progress = li.querySelector('.goal-card-progress');
      if (name) name.textContent = row.name || '目标';
      if (cond) cond.textContent = row.conditionText || '';
      if (reward) reward.textContent = `${row.rewardText || '荣誉点'} ${row.rewardAmount || 0}`;
      const current = Math.max(0, Math.min(Number(row.current) || 0, Number(row.count) || 0));
      if (progress) progress.textContent = `${current}/${row.count || 0}`;
    }
    if (celebrating.has(row.id)) li.classList.add('is-complete');
  }
  for (const node of [...list.children]) {
    if (node.dataset.victoryCity) continue;
    if (!keep.has(node.dataset.goalId)) node.remove();
  }
}

function rosterPlayer(id) {
  const key = String(id || '');
  return (roundRoster.players || []).find((player) => player && String(player.id) === key) || null;
}

function relationRootId(playerId) {
  let cursor = String(playerId || '');
  const seenIds = new Set();
  while (cursor && !seenIds.has(cursor)) {
    seenIds.add(cursor);
    const rel = (relations.list || []).find((row) => row && String(row.vassalId) === cursor);
    const lordId = rel && rel.lordId ? String(rel.lordId) : '';
    if (!lordId) break;
    cursor = lordId;
  }
  return cursor;
}

/** 占领者所属势力的最上层领主。优先用玩家行里的势力根。 */
function factionRootOf(playerId) {
  const row = rosterPlayer(playerId);
  if (row && row.factionRootId !== undefined && row.factionRootId !== null && String(row.factionRootId) !== '') {
    return String(row.factionRootId);
  }
  return relationRootId(playerId);
}

function relationOfVassal(playerId) {
  const id = String(playerId || '');
  return (relations.list || []).find((row) => row && String(row.vassalId) === id) || null;
}

/** 势力根是 uid。领主本人用关系里的公开 id，或同根且没有上级的那名玩家。 */
function lordFromRootUid(rootUid) {
  const key = String(rootUid || '');
  if (!key) return null;
  const linked = (relations.list || []).find((row) => row && String(row.lordUid) === key && row.lordId);
  const linkedLord = linked ? rosterPlayer(linked.lordId) : null;
  if (linkedLord) return linkedLord;
  const same = (roundRoster.players || []).filter((player) => player && String(player.factionRootId) === key);
  return same.find((player) => !relationOfVassal(player.id)) || null;
}

function lordOfOwner(owner) {
  if (!owner) return null;
  const row = rosterPlayer(owner.id) || owner;
  const rootUid = row.factionRootId !== undefined && row.factionRootId !== null && String(row.factionRootId) !== ''
    ? String(row.factionRootId)
    : '';
  if (rootUid) {
    const lord = lordFromRootUid(rootUid);
    if (lord) return lord;
  }
  return rosterPlayer(relationRootId(owner.id)) || owner;
}

function ownerOfCity(cityId) {
  const id = String(cityId || '');
  for (const player of roundRoster.players || []) {
    if (!player || !player.id) continue;
    if (Array.isArray(player.cities) && player.cities.some((city) => city && String(city.id) === id)) return player;
    if (player.city && String(player.city.id) === id) return player;
  }
  return null;
}

function victoryCities() {
  if (!inGameView() || !lobby.config || lobby.config.roomMode !== 'hegemony') return [];
  const map = getGameMap();
  const cities = map && Array.isArray(map.cities) ? map.cities : [];
  if (!cities.length) return [];
  const level = Math.max(...cities.map((city) => Math.max(1, Math.round(Number(city && city.level) || 1))));
  return cities
    .filter((city) => city && Math.max(1, Math.round(Number(city.level) || 1)) === level)
    .slice()
    .sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id), 'zh'));
}

function victorySide(owner) {
  if (!owner) return 'none';
  return factionRootOf(owner.id) === factionRootOf(me.id) ? 'ally' : 'enemy';
}

function citiesOfLord(rootId) {
  const root = String(rootId || '');
  if (!root) return [];
  const map = getGameMap();
  const cities = map && Array.isArray(map.cities) ? map.cities : [];
  return cities
    .filter((city) => {
      const owner = ownerOfCity(city && city.id);
      const lord = lordOfOwner(owner);
      return lord && String(lord.id) === root;
    })
    .slice()
    .sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id), 'zh'));
}

function cityButton(city) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'ghost small';
  button.dataset.cityId = city.id;
  button.textContent = city.name || '城池';
  return button;
}

function renderVictoryTask() {
  const list = el('goalPanelList');
  const cities = victoryCities();
  if (!list) return false;
  if (!cities.length) {
    victoryKey = '';
    openLordId = '';
    for (const node of [...list.querySelectorAll('[data-victory-city]')]) node.remove();
    return false;
  }
  const level = Math.max(...cities.map((city) => Math.round(Number(city.level) || 1)));
  const factionCities = openLordId ? citiesOfLord(openLordId) : [];
  const victoryRow = rows.find((row) => row && row.condition === 'victory');
  const pinned = !!(victoryRow && victoryRow.showCollapsed);
  const victoryName = (victoryRow && victoryRow.name) || '取得胜利';
  const key = `${pinned}|${victoryName}|${level}|${openLordId}|${factionCities.map((city) => city.id).join(',')}|${cities.map((city) => {
    const owner = ownerOfCity(city.id);
    const lord = lordOfOwner(owner);
    const side = victorySide(owner);
    return `${city.id}|${city.name || ''}|${side}|${lord ? lord.id : ''}|${lord ? lord.name || lord.id : ''}`;
  }).join(';')}`;
  let li = list.querySelector('[data-victory-city]');
  for (const node of [...list.querySelectorAll('[data-victory-city]')]) {
    if (node !== li) node.remove();
  }
  if (key === victoryKey && li) return true;
  victoryKey = key;
  if (!li) li = document.createElement('li');
  li.className = 'goal-card goal-victory';
  li.classList.toggle('is-pinned', pinned);
  li.dataset.victoryCity = '1';
  const title = document.createElement('strong');
  title.className = 'goal-victory-title';
  title.textContent = victoryName;
  const wrap = document.createElement('div');
  wrap.className = 'goal-victory-cities';
  for (const city of cities) {
    const owner = ownerOfCity(city.id);
    const lord = lordOfOwner(owner);
    const side = victorySide(owner);
    const item = document.createElement('div');
    item.className = 'goal-victory-item';
    const button = cityButton(city);
    const who = document.createElement(lord ? 'button' : 'span');
    who.className = `goal-victory-owner is-${side}`;
    if (lord) {
      who.type = 'button';
      who.dataset.lordId = String(lord.id);
      who.title = '查看该势力全部城池';
      if (openLordId === String(lord.id)) who.classList.add('is-open');
      who.textContent = lord.name || '领主';
    } else {
      who.textContent = '无';
    }
    item.append(button, who);
    wrap.append(item);
  }
  const parts = [title, wrap];
  if (openLordId) {
    const faction = document.createElement('div');
    faction.className = 'goal-victory-faction';
    const label = document.createElement('span');
    label.className = 'goal-victory-faction-label';
    const lord = rosterPlayer(openLordId);
    label.textContent = `${lord ? (lord.name || '领主') : '该势力'}的城池`;
    const row = document.createElement('div');
    row.className = 'goal-victory-cities';
    if (factionCities.length) {
      for (const city of factionCities) row.append(cityButton(city));
    } else {
      const empty = document.createElement('span');
      empty.className = 'goal-victory-faction-label';
      empty.textContent = '暂无城池';
      row.append(empty);
    }
    faction.append(label, row);
    parts.push(faction);
  }
  li.replaceChildren(...parts);
  const anchor = [...list.children].find((node) => node !== li && !node.dataset.victoryCity) || null;
  list.insertBefore(li, anchor);
  return true;
}

function syncGoalPanel() {
  const node = el('goalPanel');
  if (!node) return;
  const victory = renderVictoryTask();
  renderList();
  const playable = rows.some((row) => row && row.condition !== 'victory');
  const pending = rows.some((row) => row && row.condition !== 'victory' && !row.done) || celebrating.size > 0;
  const show = inGameView() && ((playable && pending) || victory);
  node.hidden = !show;
  node.classList.toggle('is-collapsed', collapsed);
  syncGoalCount();
  document.dispatchEvent(new CustomEvent('rts-goal-layout'));
  const toggle = el('goalPanelToggle');
  if (toggle) {
    toggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    if (mobileMatchUi()) {
      toggle.setAttribute('aria-label', collapsed ? '展开对局任务' : '收起对局任务');
    } else {
      toggle.textContent = collapsed ? '展开' : '收起';
    }
  }
  syncMobileGoalChat();
}

function holdReward(row, rollback) {
  document.dispatchEvent(new CustomEvent('rts-reward-hold', {
    detail: {
      type: row.rewardType || 'honor',
      amount: Math.max(0, Math.round(Number(row.rewardAmount) || 0)),
      rollback: !!rollback,
    },
  }));
}

function releaseReward(row) {
  document.dispatchEvent(new CustomEvent('rts-reward-release', {
    detail: {
      type: row.rewardType || 'honor',
      amount: Math.max(0, Math.round(Number(row.rewardAmount) || 0)),
    },
  }));
}

function flyOrigin(id) {
  const panel = el('goalPanel');
  const hidden = !panel || panel.hidden;
  const card = cardOf(id);
  const reward = card?.querySelector('.goal-card-reward');
  if (!hidden && reward && reward.getClientRects().length && (!collapsed || card.classList.contains('is-pinned'))) return reward;
  const toggle = el('goalPanelToggle');
  if (!hidden && toggle && toggle.getClientRects().length) return toggle;
  const head = panel?.querySelector('.goal-panel-head');
  if (!hidden && head) return head;
  return el('inChatToggleBtn') || panel;
}

function flyReward(row) {
  const origin = flyOrigin(row.id);
  const target = document.getElementById(STOCK[row.rewardType] || STOCK.honor);
  if (!origin || !target || !motionOn()) return Promise.resolve();
  const from = origin.getBoundingClientRect();
  const to = target.getBoundingClientRect();
  if (!from.width && !from.height) return Promise.resolve();
  const node = document.createElement('div');
  node.className = 'goal-reward-fly';
  node.textContent = `+${Math.max(0, Math.round(Number(row.rewardAmount) || 0))}`;
  node.style.left = `${toLayoutX(from.left + from.width / 2)}px`;
  node.style.top = `${toLayoutY(from.top + from.height / 2)}px`;
  document.body.append(node);
  const dx = toLayoutLength((to.left + to.width / 2) - (from.left + from.width / 2));
  const dy = toLayoutLength((to.top + to.height / 2) - (from.top + from.height / 2));
  const lift = toLayoutLength(26);
  const anim = node.animate([
    { transform: 'translate(-50%, -50%) scale(0.55)', opacity: 0 },
    { transform: 'translate(-50%, -50%) scale(1.08)', opacity: 1, offset: 0.16 },
    { transform: `translate(calc(-50% + ${dx * 0.55}px), calc(-50% + ${dy * 0.12 - lift}px)) scale(1)`, opacity: 1, offset: 0.52 },
    { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(0.42)`, opacity: 0.15 },
  ], { duration: 680, easing: 'cubic-bezier(.22,.8,.2,1)', fill: 'forwards' });
  return anim.finished.catch(() => {}).finally(() => node.remove());
}

async function playJob(job) {
  const token = job.token;
  syncGoalPanel();
  const panel = el('goalPanel');
  const card = cardOf(job.row.id);
  card?.classList.add('is-complete');
  panel?.classList.add('is-celebrating');
  if (motionOn()) await wait(collapsed || panel?.hidden ? 280 : 520);
  if (token !== generation) return;
  await flyReward(job.row);
  if (token !== generation) return;
  releaseReward(job.row);
  celebrating.delete(job.row.id);
  panel?.classList.remove('is-celebrating');
  const doneCard = cardOf(job.row.id);
  doneCard?.classList.add('is-leaving');
  if (motionOn()) await wait(220);
  if (token !== generation) return;
  syncGoalPanel();
}

async function pump() {
  if (pumping) return;
  pumping = true;
  while (queue.length) {
    const job = queue.shift();
    if (job.token !== generation) continue;
    await playJob(job);
  }
  pumping = false;
}

function enqueue(fresh, rollback) {
  for (const row of fresh) {
    if (!row || seen.has(row.id)) continue;
    seen.add(row.id);
    celebrating.add(row.id);
    holdReward(row, rollback);
    queue.push({ row, token: generation });
  }
  pump();
}

function applyGoals(list, rollback) {
  const next = Array.isArray(list) ? list : [];
  if (!primed) {
    primed = true;
    rows = next;
    for (const row of rows) {
      if (row && row.done) seen.add(row.id);
    }
    syncGoalPanel();
    return;
  }
  const prev = new Map(rows.map((row) => [row && row.id, row]));
  const fresh = [];
  for (const row of next) {
    const old = prev.get(row && row.id);
    if (row && row.done && old && !old.done) fresh.push(row);
    else if (row && row.done) seen.add(row.id);
  }
  rows = next;
  enqueue(fresh, rollback);
  syncGoalPanel();
}

function resetGoals() {
  generation += 1;
  rows = [];
  collapsed = mobileMatchUi();
  primed = false;
  seen.clear();
  celebrating.clear();
  queue.length = 0;
  victoryKey = '';
  openLordId = '';
  document.querySelectorAll('.goal-reward-fly').forEach((node) => node.remove());
  document.dispatchEvent(new CustomEvent('rts-reward-hold-clear'));
  syncGoalPanel();
}

async function refreshGoals() {
  if (!net.token || !inGameView()) {
    syncGoalPanel();
    return;
  }
  try {
    const res = await fetch(`/api/achievements?token=${encodeURIComponent(net.token)}`, { cache: 'no-store' });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !data.ok) return;
    applyGoals(data.achievements, true);
  } catch {
    syncGoalPanel();
  }
}

export function initAchievements() {
  document.addEventListener('rts-sync-goals', (event) => {
    if (!inGameView()) return;
    if (event.detail && event.detail.expand) {
      collapsed = false;
      closeMobileChat();
    }
    syncGoalPanel();
  });
  el('goalPanelList')?.addEventListener('click', (event) => {
    const lordBtn = event.target.closest('button[data-lord-id]');
    if (lordBtn && lordBtn.closest('[data-victory-city]')) {
      const id = String(lordBtn.dataset.lordId || '');
      if (!id) return;
      if (openLordId === id) openLordId = '';
      else {
        openLordId = id;
        showFactionCities(citiesOfLord(id), 2000);
      }
      syncGoalPanel();
      return;
    }
    const button = event.target.closest('button[data-city-id]');
    if (!button || !button.closest('[data-victory-city]')) return;
    highlightCity(button.dataset.cityId, 2000);
    panToCity({ id: button.dataset.cityId });
  });
  const toggleGoalPanel = () => {
    collapsed = !collapsed;
    if (!collapsed) closeMobileChat();
    syncGoalPanel();
  };
  el('goalPanelToggle')?.addEventListener('click', toggleGoalPanel);
  el('goalPanel')?.querySelector('.goal-panel-head')?.addEventListener('click', () => {
    if (!mobileMatchUi()) return;
    toggleGoalPanel();
  });
  document.addEventListener('rts-in-chat-open', (event) => {
    if (!mobileMatchUi()) return;
    if (event.detail) collapsed = true;
    syncGoalPanel();
    // 直接按本次打开意图同步，避免等到 is-open 动画类落位后才隐藏任务面板，造成叠层残留。
    syncMobileGoalChat(!!event.detail);
  });
  document.addEventListener('rts-collapse-goal', () => {
    const panel = el('goalPanel');
    if (!panel || panel.hidden || collapsed) return;
    collapsed = true;
    syncGoalPanel();
  });
  net.on('goals', (msg) => {
    applyGoals(msg && msg.goals, false);
  });
  net.on('game-start', () => {
    window.setTimeout(refreshGoals, 0);
  });
  net.on('resources', () => { if (inGameView()) syncGoalPanel(); });
  net.on('relations', () => { if (inGameView()) syncGoalPanel(); });
  document.addEventListener('rts-enter-game', () => syncGoalPanel());
  onExitGame(resetGoals);
  window.setInterval(refreshGoals, 1500);
}
