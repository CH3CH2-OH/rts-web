/**
 * 房间广播条：贴在操作栏下沿，从中间展开，停三秒后向中间收起。
 */

import { net } from '../net.js';
import { inGameView, onExitGame, refs } from './state.js';

const HOLD_MS = 3000;
const LEAVE_MS = 320;

const queue = [];
let busy = false;
let timer = 0;

function bar() {
  return document.getElementById('roomBroadcast');
}

function setOpen(open) {
  const host = refs.gameViewport;
  if (host) host.classList.toggle('room-broadcast-on', open);
}

function hideBar() {
  const el = bar();
  if (!el) return;
  el.hidden = true;
  el.classList.remove('is-on', 'is-leave', 'is-danger');
  setOpen(false);
}

function finishCurrent() {
  const el = bar();
  if (!el) {
    busy = false;
    pump();
    return;
  }
  el.classList.remove('is-on');
  el.classList.add('is-leave');
  timer = window.setTimeout(() => {
    hideBar();
    busy = false;
    pump();
  }, LEAVE_MS);
}

function show(item) {
  const el = bar();
  const label = document.getElementById('roomBroadcastText');
  if (!el || !label) return;
  label.textContent = item.text;
  el.hidden = false;
  el.classList.remove('is-leave', 'is-danger');
  el.classList.toggle('is-danger', item.tone === 'danger');
  setOpen(true);
  void el.offsetWidth;
  el.classList.add('is-on');
  busy = true;
  timer = window.setTimeout(finishCurrent, HOLD_MS);
}

function pump() {
  if (busy || !queue.length) return;
  if (!inGameView()) {
    queue.length = 0;
    hideBar();
    return;
  }
  show(queue.shift());
}

export function pushRoomBroadcast(text, tone = '') {
  const message = String(text || '').trim();
  if (!message || !inGameView()) return;
  queue.push({ text: message, tone: tone === 'danger' ? 'danger' : '' });
  if (!busy) pump();
}

function clearRoomBroadcast() {
  queue.length = 0;
  busy = false;
  if (timer) window.clearTimeout(timer);
  timer = 0;
  hideBar();
}

export function initRoomBroadcast() {
  net.on('room-broadcast', (msg) => pushRoomBroadcast(msg && msg.text, msg && msg.tone));
  onExitGame(clearRoomBroadcast);
}
