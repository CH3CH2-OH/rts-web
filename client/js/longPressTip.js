/** 触屏上悬停提示改为长按显示，松手收起。鼠标仍走原来的悬停。 */

export const LONG_PRESS_MS = 480;
export const LONG_PRESS_SLOP = 10;

export const TIP_HOST_SELECTOR = [
  '.pp-help',
  '.pp-tip-host',
  '.city-info-tip-host',
  '.pp-office-stat',
  '.ap-stealth-icon',
  '.ap-slow-icon',
  '.ap-berserk-icon',
  '.profile-rank-help-wrap',
  '.scheme-skill-card',
  '[data-bonus-tip]',
  '.defense-fort-card',
  '.build-card',
  '.build-modal-row',
  '.mine-trait',
].join(', ');

const TIP_CHILD = [
  '.pp-help-tip',
  '.pp-office-tip',
  '.city-info-output-tip',
  '.city-info-troop-tip',
  '.defense-fort-tip',
  '.ap-stealth-tip',
  '.ap-slow-tip',
  '.ap-berserk-tip',
  '.profile-rank-help-pop',
  '.mine-trait-effect',
].join(', ');

const EDITABLE = 'input, textarea, select, [contenteditable="true"]';

export function coarsePointer() {
  return typeof matchMedia === 'function'
    && matchMedia('(hover: none), (pointer: coarse)').matches;
}

/** 粗指针上忽略悬停和点击聚焦，只认长按加上的标记。 */
export function acceptHoverTip(host, coarse = coarsePointer()) {
  if (!coarse) return true;
  return !!(host && host.classList && host.classList.contains('is-long-tip'));
}

export function hostHasTip(node) {
  if (!node) return false;
  if (typeof node.matches === 'function' && node.matches('.scheme-skill-card, .pp-tip-host, [data-bonus-tip]')) {
    if (node.matches('.scheme-skill-card')) return !!(node.dataset && node.dataset.desc);
    return true;
  }
  return typeof node.querySelector === 'function' && !!node.querySelector(TIP_CHILD);
}

export function resolveTipHost(target, selector = TIP_HOST_SELECTOR) {
  if (!target || typeof target.closest !== 'function') return null;
  if (target.closest(EDITABLE)) return null;
  const host = target.closest(selector);
  return hostHasTip(host) ? host : null;
}

function shouldArm(event) {
  if (event.pointerType === 'touch' || event.pointerType === 'pen') return true;
  return !!event.coarse && event.pointerType !== 'mouse';
}

export function createLongPressSession({ schedule, clear }) {
  let timer = null;
  let active = null;

  function cancelTimer() {
    if (timer != null) clear(timer);
    timer = null;
  }

  function finish(openedHost) {
    cancelTimer();
    active = null;
    if (!openedHost) return false;
    openedHost.classList.remove('is-long-tip');
    openedHost.dispatchEvent(new Event('mouseleave'));
    openedHost.dispatchEvent(new Event('pointerleave'));
    return true;
  }

  return {
    down(host, event) {
      if (active) finish(active.opened ? active.host : null);
      if (!host || !shouldArm(event)) return;
      active = {
        host,
        x: event.clientX,
        y: event.clientY,
        pointerId: event.pointerId,
        opened: false,
      };
      timer = schedule(() => {
        timer = null;
        if (!active || active.host !== host) return;
        active.opened = true;
        host.classList.add('is-long-tip');
        host.dispatchEvent(new Event('mouseenter'));
        host.dispatchEvent(new Event('pointerenter'));
      }, LONG_PRESS_MS);
    },
    move(event) {
      if (!active || event.pointerId !== active.pointerId || active.opened) return;
      const dx = event.clientX - active.x;
      const dy = event.clientY - active.y;
      if (Math.hypot(dx, dy) > LONG_PRESS_SLOP) {
        active = null;
        cancelTimer();
      }
    },
    up(event) {
      if (!active || event.pointerId !== active.pointerId) return false;
      const openedHost = active.opened ? active.host : null;
      return finish(openedHost);
    },
  };
}

export function installLongPressTips(root = document) {
  const session = createLongPressSession({
    schedule: (fn, ms) => setTimeout(fn, ms),
    clear: (id) => clearTimeout(id),
  });
  let pressedHost = null;
  let swallowHost = null;
  let swallowTimer = 0;

  root.addEventListener('pointerdown', (event) => {
    if (event.button != null && event.button !== 0) return;
    pressedHost = resolveTipHost(event.target);
    session.down(pressedHost, {
      pointerType: event.pointerType,
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      coarse: coarsePointer(),
    });
  }, true);

  root.addEventListener('pointermove', (event) => {
    session.move(event);
  }, true);

  root.addEventListener('pointerup', (event) => {
    if (!session.up(event)) return;
    swallowHost = pressedHost;
    clearTimeout(swallowTimer);
    swallowTimer = setTimeout(() => {
      swallowHost = null;
    }, 700);
  }, true);

  root.addEventListener('pointercancel', (event) => {
    session.up(event);
  }, true);

  root.addEventListener('click', (event) => {
    const host = swallowHost;
    if (!host) return;
    swallowHost = null;
    clearTimeout(swallowTimer);
    if (host !== event.target && !(host.contains && host.contains(event.target))) return;
    event.preventDefault();
    event.stopPropagation();
  }, true);

  root.addEventListener('contextmenu', (event) => {
    if (!coarsePointer() && event.pointerType !== 'touch' && event.pointerType !== 'pen') return;
    if (!resolveTipHost(event.target)) return;
    event.preventDefault();
  }, true);
}
