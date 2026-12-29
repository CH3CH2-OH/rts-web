/**
 * 手机大厅启动：检查登录的同时预加载大厅背景和入口按钮图。
 * 电脑页没有这块界面，直接跳过。
 */

import { syncChatZone } from './chat.js';

const HALL_BOOT_ASSETS = [
  '/assets/ui/hall/hall-home-bg.jpg',
  '/assets/ui/hall/hall-tile-shop.png',
  '/assets/ui/hall/hall-tile-friend.png',
  '/assets/ui/hall/hall-tile-campaign.png',
  '/assets/ui/hall/hall-tile-lord.png',
  '/assets/ui/hall/hall-tile-gaze.png',
  '/assets/ui/hall/hall-tool-a.png',
  '/assets/ui/hall/hall-tool-b.png',
  '/assets/ui/hall/hall-avatar-frame.png',
  '/assets/ui/hall/hall-avatar-edit.png',
  '/assets/ui/hall/hall-ink-mode.png',
  '/assets/ui/hall/hall-chat-peek.png',
  '/assets/ui/nav/nav-ribbon.png',
  '/assets/ui/nav/nav-back.png',
];

let pending = null;

function board() {
  return document.getElementById('hallBootLoad');
}

function paintProgress(done, total) {
  const pct = total > 0 ? Math.round((done / total) * 90) : 90;
  const fill = document.getElementById('hallBootLoadFill');
  const label = document.getElementById('hallBootLoadPct');
  const bar = document.querySelector('#hallBootLoad .hall-boot-progress');
  if (fill) fill.style.width = `${pct}%`;
  if (label) label.textContent = `${pct}%`;
  if (bar) bar.setAttribute('aria-valuenow', String(pct));
}

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve();
    img.onerror = () => resolve();
    img.src = src;
  });
}

async function preloadHallAssets() {
  const total = HALL_BOOT_ASSETS.length;
  let done = 0;
  paintProgress(0, total);
  await Promise.all(HALL_BOOT_ASSETS.map(async (src) => {
    await loadImage(src);
    done += 1;
    paintProgress(done, total);
  }));
}

export function isHallBootLoading() {
  const root = board();
  return !!(root && !root.hidden);
}

export function startHallBootLoad() {
  const root = board();
  if (!root) return Promise.resolve();
  if (pending) return pending;
  root.hidden = false;
  const text = document.getElementById('hallBootLoadText');
  if (text) text.textContent = '正在检查登录状态…';
  syncChatZone();
  pending = preloadHallAssets();
  return pending;
}

export function finishHallBootLoad() {
  const fill = document.getElementById('hallBootLoadFill');
  const label = document.getElementById('hallBootLoadPct');
  const bar = document.querySelector('#hallBootLoad .hall-boot-progress');
  if (fill) fill.style.width = '100%';
  if (label) label.textContent = '100%';
  if (bar) bar.setAttribute('aria-valuenow', '100');
  const root = board();
  if (root) root.hidden = true;
  pending = null;
  syncChatZone();
}
