import { net } from '../net.js';
import { nextSub, tutorialClicks } from '../tutorialTarget.js';
import { closePlayerPanel } from './playerPanel.js';
import { cityClientPoint, hitCityId } from './view.js';
import { showTutorialFinger } from './tutorialFinger.js';

const HINT = {
  farm: ['点击自己的城', '点击建筑', '建造 1 座田地'],
  recruit: ['点击自己的城', '点击管理', '招 1 个步兵'],
  wait: ['正在招兵，到账后继续'],
  march: ['点击中立城', '点击攻打', '选择步兵', '输入最大数量', '点击出征'],
  occupy: ['交战结束后占领这座城'],
  cabinet: ['点击势力', '点击外交', '点击教习', '邀请内阁'],
};

let progress = null;
let sub = 0;
let hintHoldText = '';
let hintHoldUntil = 0;
let marchFolding = false;
let marchFoldTimer = 0;

/** 招兵留下的城池面板、招兵弹窗，或仍开着的自己城池信息。 */
function ownCityChromeOpen() {
  const tag = document.getElementById('cityInfoTag');
  const ownTag = !!(tag && !tag.hidden && tag.classList.contains('is-own'));
  const panel = document.getElementById('playerPanel');
  const panelOpen = !!(panel && !panel.classList.contains('hidden'));
  return ownTag || panelOpen || !!document.getElementById('recruitModalMask');
}

/**
 * 招兵到账后先收起城池面板、藏起自己的城池信息，再让手指指到要攻打的城。
 * 面板和标签还在时返回 true，手指先不出现。
 */
function marchCityBlocked() {
  if (!progress || progress.step !== 'march' || target().kind !== 'city') return false;
  if (!ownCityChromeOpen()) {
    marchFolding = false;
    return false;
  }
  if (!marchFolding) {
    marchFolding = true;
    closePlayerPanel();
    document.dispatchEvent(new CustomEvent('rts-hide-city-info'));
  }
  if (!marchFoldTimer) {
    marchFoldTimer = window.setTimeout(() => {
      marchFoldTimer = 0;
      if (progress && progress.step === 'march') place();
    }, 120);
  }
  return true;
}

function tagOpen() {
  const tag = document.getElementById('cityInfoTag');
  return !!(progress && tag && tag.classList.contains('is-open') && String(tag.dataset.cityId) === String(progress.cityA));
}

function target() {
  if (!progress) return { kind: 'none' };
  return tutorialClicks(progress.step, sub, {
    cityA: progress.cityA,
    cityN: progress.cityN,
    botId: 'bot',
    tagOpen: tagOpen(),
  });
}

function showCapturePraise() {
  const intro = document.getElementById('tutorialIntro');
  const cabinet = document.getElementById('tutorialIntroCabinet');
  const vassal = document.getElementById('tutorialIntroVassal');
  if (!intro) return;
  if (cabinet) cabinet.textContent = '恭喜占领一座城池';
  if (vassal) vassal.hidden = true;
  intro.hidden = false;
}

function hideTutorial() {
  progress = null;
  sub = 0;
  hintHoldText = '';
  hintHoldUntil = 0;
  marchFolding = false;
  if (marchFoldTimer) {
    window.clearTimeout(marchFoldTimer);
    marchFoldTimer = 0;
  }
  showTutorialFinger(null);
  const mask = document.getElementById('tutorialMask');
  if (mask) mask.hidden = true;
  const intro = document.getElementById('tutorialIntro');
  if (intro) intro.hidden = true;
}

function fingerPoint(current, node) {
  if (current.kind === 'node' && node) {
    const check = node.querySelector('.ap-source-check');
    const amount = node.querySelector('.ap-source-amount');
    const aim = check || amount || node;
    const rect = aim.getBoundingClientRect();
    if (rect.width < 1 && rect.height < 1) return null;
    return { x: rect.right + 6, y: rect.bottom + 4 };
  }
  if (current.kind === 'city') {
    const point = cityClientPoint(current.cityId);
    if (!point) return null;
    return { x: point.x + 22, y: point.y + 16 };
  }
  return null;
}

function place() {
  const mask = document.getElementById('tutorialMask');
  const hint = document.getElementById('tutorialHint');
  const hole = document.getElementById('tutorialHole');
  const dim = document.getElementById('tutorialDim');
  if (!mask || !progress) return;
  mask.hidden = false;
  const lines = HINT[progress.step] || [];
  const shown = progress.step === 'recruit' && tagOpen() ? sub + 1 : sub;
  if (hintHoldText && Date.now() >= hintHoldUntil) hintHoldText = '';
  if (hint) hint.textContent = hintHoldText || lines[Math.min(shown, lines.length - 1)] || '';
  const current = target();
  if (progress.step === 'march' && current.selector && current.selector.includes('ap-stepper')) {
    const input = document.querySelector('#apSources [data-tutorial-troop="infantry"] .ap-source-amount');
    const max = input ? Math.round(Number(input.max)) : 0;
    const value = input ? Math.round(Number(input.value)) : 0;
    if (hint && max > 0) hint.textContent = `输入最大数量 ${max}`;
    if (max > 0 && value === max) {
      sub = nextSub(progress.step, sub);
      window.setTimeout(place, 0);
      return;
    }
  }
  const intro = document.getElementById('tutorialIntro');
  const node = current.kind === 'node' ? document.querySelector(current.selector) : null;
  if (current.kind === 'free') {
    showTutorialFinger(null);
    if (hole) hole.hidden = true;
    if (dim) dim.hidden = true;
    return;
  }
  if (marchCityBlocked()) {
    showTutorialFinger(null);
    if (hole) hole.hidden = true;
    if (dim) dim.hidden = false;
    return;
  }
  if (intro && !intro.hidden) showTutorialFinger(null);
  else showTutorialFinger(fingerPoint(current, node));
  if (!hole || !node) {
    if (hole) hole.hidden = true;
    if (dim) dim.hidden = false;
    return;
  }
  const rect = node.getBoundingClientRect();
  hole.hidden = false;
  if (dim) dim.hidden = true;
  hole.style.left = `${rect.left - 6}px`;
  hole.style.top = `${rect.top - 6}px`;
  hole.style.width = `${rect.width + 12}px`;
  hole.style.height = `${rect.height + 12}px`;
}

function hit(current, event) {
  if (!current || current.kind === 'none') return false;
  if (current.kind === 'city') return hitCityId(event.clientX, event.clientY) === String(current.cityId);
  return !!(current.selector && event.target.closest(current.selector));
}

function armRecruit(event) {
  const modal = event.target.closest('#recruitModalMask') || document.getElementById('recruitModalMask');
  if (!modal) return;
  const once = modal.querySelector('input[name="recruitMode"][value="once"]');
  const amount = modal.querySelector('.recruit-kind-card[data-unit="infantry"] input[type="number"]');
  if (once) once.checked = true;
  if (amount) amount.value = '1';
}

let armed = false;

function onPointer(event) {
  if (!progress) return;
  if (event.target.closest('#tutorialSkip') || event.target.closest('#tutorialIntro')) return;
  const intro = document.getElementById('tutorialIntro');
  if (intro && !intro.hidden) {
    event.preventDefault();
    event.stopPropagation();
    armed = false;
    return;
  }
  const current = target();
  if (current.kind === 'free') return;
  if (!hit(current, event)) {
    event.preventDefault();
    event.stopPropagation();
    armed = false;
    return;
  }
  if (current.selector && current.selector.includes('ap-stepper')) {
    armed = false;
    return;
  }
  if (current.selector && current.selector.includes('data-recruit-confirm')) armRecruit(event);
  if (current.selector && current.selector.includes('tutorial-troop')) {
    event.preventDefault();
    event.stopPropagation();
    armed = false;
    sub = nextSub(progress.step, sub);
    window.setTimeout(place, 0);
    return;
  }
  armed = true;
}

function onClick(event) {
  if (!progress || !armed) return;
  armed = false;
  if (event.target.closest('#tutorialSkip') || event.target.closest('#tutorialIntro')) return;
  const current = target();
  if (!hit(current, event)) return;
  if (current.kind === 'city' && progress.step === 'recruit') sub = 0;
  else sub = nextSub(progress.step, sub);
  window.setTimeout(place, 0);
}

export function initTutorial() {
  const mask = document.getElementById('tutorialMask');
  if (!mask || mask.dataset.bound === '1') return;
  mask.dataset.bound = '1';
  document.addEventListener('pointerdown', onPointer, true);
  document.addEventListener('click', onClick, true);
  document.getElementById('tutorialSkip')?.addEventListener('click', () => {
    if (!progress) return;
    if (window.confirm('跳过后不再弹出')) net.send({ t: 'tutorial-skip', confirm: true });
  });
  document.getElementById('tutorialIntroOk')?.addEventListener('click', () => {
    const intro = document.getElementById('tutorialIntro');
    if (intro) intro.hidden = true;
    net.send({ t: 'tutorial-ack' });
  });
  net.on('toast', (msg) => {
    if (!progress) return;
    const text = String(msg && msg.text || '').trim();
    if (!text) return;
    hintHoldText = text;
    hintHoldUntil = Date.now() + 4000;
    place();
  });
  net.on('tutorial-step', (msg) => {
    progress = msg || null;
    sub = 0;
    hintHoldText = '';
    hintHoldUntil = 0;
    marchFolding = false;
    const intro = document.getElementById('tutorialIntro');
    if (intro) intro.hidden = true;
    place();
    if (msg && msg.step === 'captured') showCapturePraise();
  });
  net.on('tutorial-intro', (msg) => {
    const intro = document.getElementById('tutorialIntro');
    if (!intro) return;
    const lines = (msg && msg.lines) || [];
    const cabinet = document.getElementById('tutorialIntroCabinet');
    const vassal = document.getElementById('tutorialIntroVassal');
    if (cabinet) cabinet.textContent = lines[0] || '内阁成员和你共享胜利。';
    if (vassal) {
      vassal.hidden = false;
      vassal.textContent = lines[1] || '附庸不共享胜利。';
    }
    intro.hidden = false;
  });
  net.on('hall-return', hideTutorial);
  window.setInterval(() => {
    if (progress) place();
  }, 300);
}
