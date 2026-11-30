/** 局内目标面板。条件和对局奖励由管理后台配置，达成后由服务端发放。 */

import { net } from '../net.js';
import { inGameView, onExitGame } from './state.js';

const STOCK = { money: 'resMoney', food: 'resFood', troops: 'resTroops', honor: 'resHonor', premium: 'shopPremium' };

let rows = [];
let collapsed = false;
let primed = false;
let generation = 0;
const seen = new Set();
const celebrating = new Set();
const queue = [];
let pumping = false;

function el(id) {
  return document.getElementById(id);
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

function fillCard(li, row) {
  li.className = 'goal-card';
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
    if (!row || (row.done && !celebrating.has(row.id))) continue;
    keep.add(row.id);
    let li = cardOf(row.id);
    if (!li) {
      li = document.createElement('li');
      list.append(li);
      fillCard(li, row);
    } else if (!celebrating.has(row.id)) {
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
    if (!keep.has(node.dataset.goalId)) node.remove();
  }
}

function syncGoalPanel() {
  const node = el('goalPanel');
  if (!node) return;
  const pending = rows.some((row) => row && !row.done) || celebrating.size > 0;
  const show = inGameView() && rows.length > 0 && pending;
  node.hidden = !show;
  node.classList.toggle('is-collapsed', collapsed);
  if (show && !collapsed) document.dispatchEvent(new CustomEvent('rts-close-in-chat'));
  const toggle = el('goalPanelToggle');
  if (toggle) {
    toggle.textContent = collapsed ? '展开' : '收起';
    toggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
  }
  renderList();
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
  if (!hidden && !collapsed && reward && reward.getClientRects().length) return reward;
  const toggle = el('goalPanelToggle');
  if (!hidden && toggle) return toggle;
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
  node.style.left = `${from.left + from.width / 2}px`;
  node.style.top = `${from.top + from.height / 2}px`;
  document.body.append(node);
  const dx = (to.left + to.width / 2) - (from.left + from.width / 2);
  const dy = (to.top + to.height / 2) - (from.top + from.height / 2);
  const anim = node.animate([
    { transform: 'translate(-50%, -50%) scale(0.55)', opacity: 0 },
    { transform: 'translate(-50%, -50%) scale(1.08)', opacity: 1, offset: 0.16 },
    { transform: `translate(calc(-50% + ${dx * 0.55}px), calc(-50% + ${dy * 0.12 - 26}px)) scale(1)`, opacity: 1, offset: 0.52 },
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
  collapsed = false;
  primed = false;
  seen.clear();
  celebrating.clear();
  queue.length = 0;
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
  el('goalPanelToggle')?.addEventListener('click', () => {
    collapsed = !collapsed;
    if (!collapsed) document.dispatchEvent(new CustomEvent('rts-close-in-chat'));
    syncGoalPanel();
  });
  document.addEventListener('rts-in-chat-open', (event) => {
    if (event.detail) {
      const panel = el('goalPanel');
      if (panel && !panel.hidden) collapsed = true;
    }
    syncGoalPanel();
  });
  net.on('goals', (msg) => {
    applyGoals(msg && msg.goals, false);
  });
  net.on('game-start', () => {
    window.setTimeout(refreshGoals, 0);
  });
  onExitGame(resetGoals);
  window.setInterval(refreshGoals, 1500);
}
