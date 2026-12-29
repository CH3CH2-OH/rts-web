/**
 * 倒计时结束后的开局加载界面。
 * 初始化地图贴图，并按每个玩家的进度等其他人对齐，再进入对局。
 */

import { loadMatchDecorImages } from '../decor.js';
import { net } from '../net.js';
import { loadTerrainImages } from '../terrain.js';
import { avatarOf } from './avatar.js';
import { getGameMap, me, onExitGame } from './state.js';

let active = null;

function board() {
  return document.getElementById('matchLoad');
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function frameColor(color) {
  const value = String(color || '').trim();
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value) ? value : '';
}

/** 预加载卡片用后台配置的半身像。没有半身像时再用头像，最后用玩家头像。 */
function faceOf(player) {
  const lord = player && player.lord;
  const portrait = lord && (lord.portraitUrl || lord.avatarUrl);
  if (portrait) return portrait;
  return avatarOf(player);
}

function splitSides(players) {
  const list = (Array.isArray(players) ? players : []).filter((player) => player && player.id);
  list.sort((a, b) => (Number(a.seat) || 0) - (Number(b.seat) || 0));
  const count = list.length;
  if (count <= 4) return { top: list, bottom: [] };
  if (count % 2 === 0) {
    const half = count / 2;
    return { top: list.slice(0, half), bottom: list.slice(half) };
  }
  const lower = Math.floor(count / 2);
  const topCount = lower % 2 === 0 ? lower : lower + 1;
  return { top: list.slice(0, topCount), bottom: list.slice(topCount) };
}

function cardOf(player) {
  const card = document.createElement('article');
  card.className = 'match-load-card';
  if (player.id === me.id) card.classList.add('is-me');
  const color = frameColor(player.color);
  if (color) card.style.borderColor = color;
  const img = document.createElement('img');
  img.alt = '';
  img.src = faceOf(player);
  const meta = document.createElement('div');
  meta.className = 'match-load-meta';
  const lord = document.createElement('strong');
  const lordName = player.lord && player.lord.name;
  lord.textContent = lordName || player.name || '玩家';
  const who = document.createElement('span');
  who.textContent = lordName ? (player.name || '') : ((player.city && player.city.name) || '');
  meta.append(lord, who);
  const bar = document.createElement('div');
  bar.className = 'match-load-bar';
  const fill = document.createElement('i');
  bar.append(fill);
  const pct = document.createElement('em');
  pct.className = 'match-load-pct';
  pct.textContent = '0%';
  card.append(img, meta, bar, pct);
  return { card, fill, pct };
}

function paintStatus() {
  const el = document.getElementById('matchLoadStatus');
  if (!el || !active) return;
  const map = active.mapName ? ` · ${active.mapName}` : '';
  if (active.hold || active.rejoin) {
    el.textContent = `正在初始化地图${map}`;
    return;
  }
  const waiting = [...active.progress.entries()].some(([id, value]) => id !== me.id && value < 100);
  if (!active.localReady) el.textContent = `正在初始化地图${map}`;
  else if (waiting) el.textContent = '等待其他玩家';
  else el.textContent = '即将进入战场';
}

function setProgress(id, value) {
  if (!active || !id) return;
  const next = Math.max(active.progress.get(id) || 0, Math.max(0, Math.min(100, Math.round(Number(value) || 0))));
  active.progress.set(id, next);
  const view = active.cards.get(id);
  if (!view) return;
  view.fill.style.width = `${next}%`;
  view.pct.textContent = `${next}%`;
}

function render(players) {
  const top = document.getElementById('matchLoadTop');
  const bottom = document.getElementById('matchLoadBottom');
  if (!top || !bottom || !active) return;
  top.replaceChildren();
  bottom.replaceChildren();
  active.cards = new Map();
  const sides = splitSides(players);
  for (const player of sides.top) mount(top, player);
  for (const player of sides.bottom) mount(bottom, player);
}

function mount(row, player) {
  const view = cardOf(player);
  active.cards.set(player.id, view);
  active.progress.set(player.id, active.progress.get(player.id) || 0);
  const value = active.progress.get(player.id) || 0;
  view.fill.style.width = `${value}%`;
  view.pct.textContent = `${value}%`;
  row.append(view.card);
}

function dismiss(ok, hide = true) {
  const current = active;
  const root = board();
  if (hide && root) root.hidden = true;
  if (!current || current.settled) return;
  current.settled = true;
  active = null;
  if (typeof current.resolve === 'function') current.resolve(ok);
}

export function isMatchLoading() {
  return !!(active && !active.settled);
}

/** 断线重连确认后立刻盖上预加载，等进入游戏推送再真正加载。 */
export function holdMatchLoad(players = [], mapName = '') {
  const root = board();
  if (!root) return;
  if (active && !active.settled && active.hold) {
    root.hidden = false;
    return;
  }
  dismiss(false, false);
  active = {
    hold: true,
    mapName: mapName || '',
    localReady: false,
    settled: false,
    progress: new Map(),
    cards: new Map(),
    resolve: null,
  };
  render(players);
  paintStatus();
  root.hidden = false;
  const token = active;
  (async () => {
    await loadTerrainImages();
    if (active !== token) return;
    loadMatchDecorImages(getGameMap(), players);
    token.localReady = true;
    paintStatus();
  })();
}

export function dismissMatchLoad() {
  dismiss(false);
}

export function startMatchLoad(players, mapName, options = {}) {
  dismiss(false, false);
  const root = board();
  if (!root) return Promise.resolve(true);
  let resolveLoad = () => {};
  const done = new Promise((resolve) => {
    resolveLoad = resolve;
  });
  active = {
    mapName: mapName || '',
    localReady: false,
    rejoin: !!options.rejoin,
    gate: options.waitForOthers === false,
    settled: false,
    closing: false,
    shownAt: Date.now(),
    progress: new Map(),
    cards: new Map(),
    resolve: resolveLoad,
  };
  render(players);
  if (options.readyOthers) {
    for (const player of players || []) {
      if (player && player.id && player.id !== me.id) setProgress(player.id, 100);
    }
  }
  paintStatus();
  root.hidden = false;
  const token = active;
  const report = (value) => {
    if (active !== token) return;
    if (me.id) setProgress(me.id, value);
    net.send({ t: 'load-progress', progress: value });
    paintStatus();
  };
  const tryDone = async () => {
    if (active !== token || token.closing || !token.localReady || !token.gate) return;
    token.closing = true;
    if (!token.rejoin) {
      const remain = 1600 - (Date.now() - token.shownAt);
      if (remain > 0) await wait(remain);
    }
    if (active !== token) return;
    dismiss(true);
  };
  token.tryDone = tryDone;
  (async () => {
    report(8);
    if (!token.rejoin) {
      await wait(220);
      if (active !== token) return;
    }
    report(36);
    await loadTerrainImages();
    if (active !== token) return;
    report(74);
    loadMatchDecorImages(getGameMap(), players);
    token.localReady = true;
    report(100);
    tryDone();
  })();
  setTimeout(() => {
    if (active !== token) return;
    token.gate = true;
    tryDone();
  }, 10000);
  return done;
}

function applyLoadStatus(players) {
  if (!active) return;
  for (const row of players || []) {
    if (!row || !row.id) continue;
    setProgress(row.id, row.progress);
  }
  paintStatus();
}

net.on('load-status', (msg) => applyLoadStatus(msg && msg.players));
net.on('load-go', () => {
  if (!active) return;
  active.gate = true;
  if (active.tryDone) active.tryDone();
});
onExitGame(() => dismiss(false));
