/** 城池详情和人物操作界面用中缝展开。操作区面板用右侧抽屉滑入滑出。 */

const ENTER_FRAMES = [
  { opacity: 0, transform: 'translateY(22px) scale(0.92)', filter: 'brightness(2.1) saturate(1.6)', clipPath: 'inset(48% 18% 48% 18% round 10px)', boxShadow: '0 0 0 0 rgba(63, 224, 200, 0)' },
  { opacity: 1, transform: 'translateY(-6px) scale(1.025)', filter: 'brightness(1.28) saturate(1.25)', clipPath: 'inset(0% 0% 0% 0% round 4px)', boxShadow: '0 0 28px 2px rgba(63, 224, 200, 0.45)', offset: 0.58 },
  { opacity: 1, transform: 'none', filter: 'none', clipPath: 'inset(0% 0% 0% 0% round 0px)', boxShadow: '0 0 0 0 rgba(63, 224, 200, 0)' },
];
const LEAVE_FRAMES = [
  { opacity: 1, transform: 'none', filter: 'none', clipPath: 'inset(0% 0% 0% 0% round 0px)', boxShadow: '0 0 0 0 rgba(63, 224, 200, 0)' },
  { opacity: 0, transform: 'translateY(16px) scale(0.94)', filter: 'brightness(1.8) saturate(1.4)', clipPath: 'inset(46% 14% 46% 14% round 10px)', boxShadow: '0 0 22px 1px rgba(63, 224, 200, 0.35)' },
];

const DRAWER_ENTER = [
  { opacity: 0, transform: 'translateX(100%)' },
  { opacity: 1, transform: 'translateX(0)' },
];
const DRAWER_LEAVE = [
  { opacity: 1, transform: 'translateX(0)' },
  { opacity: 0, transform: 'translateX(100%)' },
];

const anims = new WeakMap();

export function motionReduced() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function isSlitOpen(el) {
  return !!(el && el.dataset.slitShown === '1');
}

export function cancelSlit(el) {
  const anim = el && anims.get(el);
  if (anim) anim.cancel();
  if (el) {
    anims.delete(el);
    el.classList.remove('is-city-enter', 'is-city-leave');
  }
}

/** 播放中缝动画。结束时去掉动画类，再调用 onDone。 */
export function runSlit(el, mode, onDone) {
  if (!el) return;
  cancelSlit(el);
  if (motionReduced()) {
    if (onDone) onDone();
    return;
  }
  const enter = mode === 'enter';
  el.classList.add(enter ? 'is-city-enter' : 'is-city-leave');
  const anim = el.animate(enter ? ENTER_FRAMES : LEAVE_FRAMES, {
    duration: enter ? 460 : 320,
    easing: enter ? 'cubic-bezier(0.16, 1, 0.3, 1)' : 'cubic-bezier(0.4, 0, 0.2, 1)',
    fill: 'both',
  });
  anims.set(el, anim);
  let done = false;
  const finish = () => {
    if (done || anims.get(el) !== anim || anim.playState === 'paused') return;
    done = true;
    anim.cancel();
    anims.delete(el);
    el.classList.remove('is-city-enter', 'is-city-leave');
    if (onDone) onDone();
  };
  anim.onfinish = finish;
  window.setTimeout(finish, enter ? 520 : 380);
}

/** 操作区面板从右侧滑入，收回时滑出右侧。重复切到同一状态不重播。 */
function runDrawer(el, mode, onDone) {
  cancelSlit(el);
  if (motionReduced()) {
    if (onDone) onDone();
    return;
  }
  const enter = mode === 'enter';
  const anim = el.animate(enter ? DRAWER_ENTER : DRAWER_LEAVE, {
    duration: enter ? 340 : 240,
    easing: enter ? 'cubic-bezier(0.22, 1, 0.36, 1)' : 'cubic-bezier(0.4, 0, 1, 1)',
    fill: 'both',
  });
  anims.set(el, anim);
  let done = false;
  const finish = () => {
    if (done || anims.get(el) !== anim || anim.playState === 'paused') return;
    done = true;
    anim.cancel();
    anims.delete(el);
    if (onDone) onDone();
  };
  anim.onfinish = finish;
  window.setTimeout(finish, enter ? 400 : 300);
}

export function syncSlit(el, open, onHidden) {
  if (!el) return;
  const shown = el.dataset.slitShown === '1';
  if (open && shown) return;
  if (!open && !shown) {
    el.classList.add('hidden');
    el.setAttribute('aria-hidden', 'true');
    return;
  }
  el.dataset.slitShown = open ? '1' : '0';
  if (open) {
    el.classList.remove('hidden');
    el.setAttribute('aria-hidden', 'false');
    el.style.zIndex = '6';
    runDrawer(el, 'enter', () => {
      if (el.dataset.slitShown === '1') el.style.zIndex = '';
    });
    return;
  }
  el.setAttribute('aria-hidden', 'true');
  if (el.classList.contains('hidden')) {
    if (onHidden) onHidden();
    return;
  }
  runDrawer(el, 'leave', () => {
    if (el.dataset.slitShown === '1') return;
    el.classList.add('hidden');
    if (onHidden) onHidden();
  });
}
