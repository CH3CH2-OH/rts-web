/**
 * 同时收到多份邀请时叠成一摞：后到的在最前，关掉后露出前一份。
 * 每一份从到达起 30 秒没有选择就自动关掉。
 */

const WAIT_MS = 30000;
const stack = [];
const settled = new Set();

function showFront() {
  for (const item of stack) item.conceal();
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    const item = stack[i];
    if (item.dismissed || item.shelved) continue;
    item.present();
    return;
  }
}

export function holdInvite(entry) {
  if (!entry || !entry.key || settled.has(entry.key)) return;
  if (stack.some((item) => item.key === entry.key)) return;
  const raw = Number(entry.waitMs);
  const wait = Number.isFinite(raw) ? Math.max(0, Math.min(WAIT_MS, raw)) : WAIT_MS;
  entry.timer = setTimeout(() => releaseInvite(entry.key, false, 'timeout'), wait);
  stack.push(entry);
  showFront();
}

export function releaseInvite(key, accept, why) {
  const index = stack.findIndex((item) => item.key === key);
  if (index < 0) return false;
  const [entry] = stack.splice(index, 1);
  clearTimeout(entry.timer);
  settled.add(key);
  entry.conceal();
  if (typeof entry.settle === 'function') entry.settle(!!accept, why || '');
  showFront();
  return true;
}

export function dropInvite(key) {
  const index = stack.findIndex((item) => item.key === key);
  if (index < 0) return;
  const [entry] = stack.splice(index, 1);
  clearTimeout(entry.timer);
  settled.add(key);
  entry.conceal();
  if (typeof entry.dispose === 'function') entry.dispose();
  showFront();
}

export function dropInvitesWhere(pred) {
  for (const item of [...stack]) {
    if (pred(item)) dropInvite(item.key);
  }
}

export function dropInvitePrefix(prefix) {
  for (const item of [...stack]) {
    if (String(item.key).startsWith(prefix)) dropInvite(item.key);
  }
}

export function inviteKeys() {
  return stack.map((item) => item.key);
}

export function dismissInviteKey(key) {
  const item = stack.find((row) => row.key === key);
  if (!item || item.dismissed) return;
  item.dismissed = true;
  item.conceal();
  showFront();
}

export function shelveInvitePrefix(prefix) {
  let changed = false;
  for (const item of stack) {
    if (!String(item.key).startsWith(prefix) || item.shelved) continue;
    item.shelved = true;
    changed = true;
  }
  if (changed) showFront();
}

export function unshelveInvitePrefix(prefix) {
  let changed = false;
  for (const item of stack) {
    if (!String(item.key).startsWith(prefix) || !item.shelved) continue;
    item.shelved = false;
    changed = true;
  }
  if (changed) showFront();
}

/** 动态创建的邀请弹窗。关掉、超时或做出选择时从页面拿掉，并露出前一份。 */
export function holdMask(key, mask, options = {}) {
  if (!key || settled.has(key) || stack.some((item) => item.key === key)) return () => {};
  mask.classList.add('hidden');
  document.body.append(mask);
  holdInvite({
    key,
    waitMs: options.waitMs,
    present() {
      mask.classList.remove('hidden');
      mask.classList.add('invite-front');
    },
    conceal() {
      mask.classList.add('hidden');
      mask.classList.remove('invite-front');
    },
    dispose() {
      mask.remove();
    },
    settle(accept, why) {
      mask.remove();
      if (typeof options.onSettle === 'function') options.onSettle(!!accept, why || '');
    },
  });
  return (accept) => releaseInvite(key, !!accept, accept ? '' : 'close');
}
