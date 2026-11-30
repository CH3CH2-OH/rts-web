/**
 * 游戏大厅背景上的烽烟和旗帜。烟往上飘，旗杆留在原地，旗面随风摆。
 */

import { readUrlAuth } from '../accountUrl.js';
import { openPage, showHallHome } from './generals.js';

const HALL_BG_KEY = 'rts.hall.background';

/** 还没认出是哪个玩家时，开关只留在这个标签页，不写入共用的存储。 */
let pendingBackground = null;

function playerKey() {
  const uid = String(readUrlAuth().uid || '').trim();
  return uid ? `${HALL_BG_KEY}.${uid}` : '';
}

const COLUMNS = [
  { x: 0.145, y: 0.11, w: 0.095, h: 0.38, speed: 0.22 },
  { x: 0.728, y: 0.20, w: 0.078, h: 0.32, speed: 0.18 },
  { x: 0.842, y: 0.17, w: 0.085, h: 0.34, speed: 0.2 },
];

const PUFFS = 2;

const FLAGS = [
  { x: 0.016, y: 0.568, w: 0.034, h: 0.055, anchor: 'left', amp: 5, speed: 2.6, phase: 0.2 },
  { x: 0.328, y: 0.586, w: 0.03, h: 0.055, anchor: 'left', amp: 4, speed: 2.9, phase: 1.4 },
  { x: 0.878, y: 0.676, w: 0.052, h: 0.07, anchor: 'left', amp: 6, speed: 2.3, phase: 0.6 },
  { x: 0.938, y: 0.662, w: 0.05, h: 0.085, anchor: 'left', amp: 6, speed: 2.5, phase: 2.1 },
];

let smokeStarted = false;

export function initHallSmoke() {
  applyHallBackground(readHallBackground());
  const openBtn = document.getElementById('hallSettingsBtn');
  const toggle = document.getElementById('hallBgToggle');
  if (openBtn) openBtn.addEventListener('click', openHallSettings);
  if (toggle) {
    toggle.addEventListener('change', () => {
      applyHallBackground(toggle.checked);
    });
  }
  document.addEventListener('keydown', (event) => {
    const page = document.getElementById('settingsPage');
    if (event.key === 'Escape' && page && !page.hidden) showHallHome();
  });
}

/** 地址栏补上 uid 之后，改读这个玩家自己的开关。 */
export function syncHallBackground() {
  if (pendingBackground !== null && playerKey()) {
    applyHallBackground(pendingBackground);
    return;
  }
  applyHallBackground(readHallBackground());
}

function readHallBackground() {
  const key = playerKey();
  if (!key) return pendingBackground === true;
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function applyHallBackground(on) {
  const enabled = !!on;
  const key = playerKey();
  if (key) {
    pendingBackground = null;
    try { localStorage.setItem(key, enabled ? '1' : '0'); } catch { /* 隐私模式不记 */ }
  } else {
    pendingBackground = enabled;
  }
  const scene = document.querySelector('.hall-scene');
  const card = document.querySelector('.lobby-card');
  if (scene) scene.hidden = !enabled;
  if (card) card.classList.toggle('has-hall-bg', enabled);
  const toggle = document.getElementById('hallBgToggle');
  if (toggle) toggle.checked = enabled;
  if (enabled) startHallSmoke();
}

function openHallSettings() {
  const toggle = document.getElementById('hallBgToggle');
  if (toggle) toggle.checked = readHallBackground();
  openPage('settingsPage');
}

function startHallSmoke() {
  if (smokeStarted) return;
  const canvas = document.getElementById('hallSmoke');
  const lobby = document.getElementById('lobby');
  if (!canvas || !lobby) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  smokeStarted = true;

  const img = new Image();
  img.decoding = 'async';
  img.src = '/img/hall-bg-city-smoke.jpg';
  img.onload = () => start(canvas, lobby, img);
}

function start(canvas, lobby, img) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  canvas.width = w;
  canvas.height = h;

  const original = document.createElement('canvas');
  original.width = w;
  original.height = h;
  const octx = original.getContext('2d', { willReadFrequently: true });
  octx.drawImage(img, 0, 0);
  const frame = octx.getImageData(0, 0, w, h);

  const columns = COLUMNS.map((col) => cutColumn(frame, w, h, col));
  const flags = FLAGS.map((flag) => cutFlag(frame, w, h, flag));
  octx.putImageData(frame, 0, 0);

  let raf = 0;
  const draw = (now) => {
    raf = requestAnimationFrame(draw);
    if (lobby.classList.contains('hidden') || document.hidden) return;
    if (document.querySelector('.hall-scene')?.hidden) return;
    const t = now / 1000;
    ctx.drawImage(original, 0, 0);
    for (const col of columns) drawColumn(ctx, col, t);
    ctx.globalAlpha = 1;
    for (const flag of flags) drawFlag(ctx, flag, t);
  };
  raf = requestAnimationFrame(draw);
  window.addEventListener('pagehide', () => cancelAnimationFrame(raf), { once: true });
}

function cutColumn(frame, width, height, col) {
  const x = clamp(Math.round(col.x * width), 2, width - 4);
  const y = clamp(Math.round(col.y * height), 0, height - 4);
  const cw = clamp(Math.round(col.w * width), 4, width - x - 2);
  const ch = clamp(Math.round(col.h * height), 4, height - y);
  const flame = Math.round(ch * 0.2);
  const smokeH = ch - flame;
  const data = frame.data;
  const sprite = new ImageData(cw, smokeH);

  for (let row = 0; row < smokeH; row++) {
    const yy = y + row;
    const left = (yy * width + (x - 2)) * 4;
    const right = (yy * width + (x + cw + 1)) * 4;
      const head = row / smokeH;
      const vert = head < 0.2 ? head / 0.2 : head > 0.82 ? (1 - head) / 0.18 : 1;
      for (let colx = 0; colx < cw; colx++) {
        const side = colx / (cw - 1);
        const edge = Math.min(1, Math.min(colx, cw - 1 - colx) / (cw * 0.18));
        const si = (yy * width + x + colx) * 4;
        const di = (row * cw + colx) * 4;
        const sr = data[left] * (1 - side) + data[right] * side;
        const sg = data[left + 1] * (1 - side) + data[right + 1] * side;
        const sb = data[left + 2] * (1 - side) + data[right + 2] * side;
        const lum = data[si] * 0.3 + data[si + 1] * 0.59 + data[si + 2] * 0.11;
        const sky = sr * 0.3 + sg * 0.59 + sb * 0.11;
        const lift = Math.max(0, Math.min(1, (lum - sky - 8) / 28));
        sprite.data[di] = data[si];
        sprite.data[di + 1] = data[si + 1];
        sprite.data[di + 2] = data[si + 2];
        sprite.data[di + 3] = Math.round(255 * edge * vert * lift);
        data[si] = data[si] * (1 - lift) + sr * lift;
        data[si + 1] = data[si + 1] * (1 - lift) + sg * lift;
        data[si + 2] = data[si + 2] * (1 - lift) + sb * lift;
      }
  }

  const smoke = document.createElement('canvas');
  smoke.width = cw;
  smoke.height = smokeH;
  smoke.getContext('2d').putImageData(sprite, 0, 0);
  return { x, y, w: cw, h: smokeH, speed: col.speed, smoke };
}

function drawColumn(ctx, col, t) {
  const sway = Math.sin(t * 0.7 + col.x) * col.w * 0.06;
  ctx.save();
  ctx.beginPath();
  ctx.rect(col.x - col.w * 0.2, col.y, col.w * 1.4, col.h);
  ctx.clip();
  for (let i = 0; i < PUFFS; i++) {
    const u = (t * col.speed + i / PUFFS) % 1;
    const fade = u < 0.12 ? u / 0.12 : u > 0.78 ? (1 - u) / 0.22 : 1;
    ctx.globalAlpha = fade;
    ctx.drawImage(col.smoke, col.x + sway * u, col.y - u * col.h);
  }
  ctx.restore();
}

function cutFlag(frame, width, height, flag) {
  const x = clamp(Math.round(flag.x * width), 2, width - 4);
  const y = clamp(Math.round(flag.y * height), 2, height - 4);
  const fw = clamp(Math.round(flag.w * width), 4, width - x - 2);
  const fh = clamp(Math.round(flag.h * height), 4, height - y - 2);
  const data = frame.data;
  const sprite = new ImageData(fw, fh);
  for (let row = 0; row < fh; row++) {
    const yy = y + row;
    const left = (yy * width + (x - 2)) * 4;
    const right = (yy * width + (x + fw + 1)) * 4;
    for (let colx = 0; colx < fw; colx++) {
      const side = colx / (fw - 1);
      const si = (yy * width + x + colx) * 4;
      const di = (row * fw + colx) * 4;
      const sr = data[left] * (1 - side) + data[right] * side;
      const sg = data[left + 1] * (1 - side) + data[right + 1] * side;
      const sb = data[left + 2] * (1 - side) + data[right + 2] * side;
      const lum = data[si] * 0.3 + data[si + 1] * 0.59 + data[si + 2] * 0.11;
      const sky = sr * 0.3 + sg * 0.59 + sb * 0.11;
      const cloth = Math.max(0, Math.min(1, (sky - lum - 6) / 32));
      const hoist = flag.anchor === 'left' ? colx / fw : (fw - 1 - colx) / fw;
      sprite.data[di] = data[si];
      sprite.data[di + 1] = data[si + 1];
      sprite.data[di + 2] = data[si + 2];
      sprite.data[di + 3] = Math.round(255 * cloth * (0.45 + hoist * 0.55));
      const keep = 1 - cloth * 0.92;
      data[si] = data[si] * keep + sr * (1 - keep);
      data[si + 1] = data[si + 1] * keep + sg * (1 - keep);
      data[si + 2] = data[si + 2] * keep + sb * (1 - keep);
    }
  }
  const cloth = document.createElement('canvas');
  cloth.width = fw;
  cloth.height = fh;
  cloth.getContext('2d').putImageData(sprite, 0, 0);
  return { x, y, w: fw, h: fh, anchor: flag.anchor, amp: flag.amp, speed: flag.speed, phase: flag.phase, cloth };
}

function drawFlag(ctx, flag, t) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(flag.x - 4, flag.y - flag.amp - 2, flag.w + 8, flag.h + flag.amp * 2 + 4);
  ctx.clip();
  for (let i = 0; i < flag.w; i++) {
    const dist = flag.anchor === 'left' ? i / flag.w : (flag.w - 1 - i) / flag.w;
    const wave = Math.sin(t * flag.speed + flag.phase + dist * 6) * flag.amp * dist;
    const bow = Math.sin(t * flag.speed * 0.6 + flag.phase) * dist * 2;
    ctx.drawImage(flag.cloth, i, 0, 1, flag.h, flag.x + i + bow, flag.y + wave, 1, flag.h);
  }
  ctx.restore();
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}
