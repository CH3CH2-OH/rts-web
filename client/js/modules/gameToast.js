/**
 * 局内 toast：新的出现在最下面，旧的向上让。
 * 同时最多 3 条，再来一条时最上面那条变淡消失。
 */

import { onExitGame, refs } from './state.js';
import { toastCategoryEnabled } from './notices.js';

const MAX_TOASTS = 3;
const GAP = 8;
const FADE_MS = 280;
const HOLD_MS = 2600;
const DANGER_MS = 4200;

let stack = null;

function ensureStack() {
  const host = refs.gameViewport;
  if (!host) return null;
  if (stack && stack.isConnected) return stack;
  stack = document.createElement('div');
  stack.className = 'game-toast-stack';
  stack.setAttribute('aria-live', 'polite');
  host.append(stack);
  return stack;
}

function liveToasts(box) {
  return [...box.querySelectorAll('.game-toast:not(.leaving)')];
}

function place(items) {
  let y = 0;
  for (const el of items) {
    el.style.transform = `translate(-50%, ${y}px)`;
    y += (el.offsetHeight || 36) + GAP;
  }
}

function fadeOut(el) {
  if (!el || !el.isConnected || el.classList.contains('leaving')) return;
  el.classList.add('leaving');
  el.classList.remove('show');
  if (el._toastTimer) clearTimeout(el._toastTimer);
  const box = el.parentElement;
  setTimeout(() => {
    el.remove();
    if (box && box.isConnected) place(liveToasts(box));
  }, FADE_MS);
}

export function pushInGameToast(text, tone = '', category = '') {
  const message = String(text || '').trim();
  const box = ensureStack();
  if (!message || !box || !toastCategoryEnabled(category)) return;
  const el = document.createElement('div');
  el.className = 'game-toast';
  el.setAttribute('role', 'status');
  el.textContent = message;
  el.classList.toggle('danger', tone === 'danger');
  el.classList.toggle('warn', tone === 'warn');
  el.classList.toggle('good', tone === 'good');
  el.style.transform = 'translate(-50%, 8px)';
  box.append(el);
  const live = liveToasts(box);
  while (live.length > MAX_TOASTS) fadeOut(live.shift());
  requestAnimationFrame(() => {
    if (!box.isConnected) return;
    place([...box.children]);
    el.classList.add('show');
  });
  el._toastTimer = setTimeout(() => fadeOut(el), tone === 'danger' ? DANGER_MS : HOLD_MS);
}

export function clearInGameToasts() {
  if (!stack) return;
  stack.replaceChildren();
}

onExitGame(clearInGameToasts);
