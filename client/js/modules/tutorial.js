import { net } from '../net.js';
import { nextSub, tutorialClicks } from '../tutorialTarget.js';
import { isMatchLoading } from './matchLoad.js';
import { closePlayerPanel } from './playerPanel.js';
import { cityClientBox, cityClientPoint, focusTutorialCity, hitCityId, ownMarchClientBox } from './view.js';
import { showTutorialFinger } from './tutorialFinger.js';
import { toLayoutLength, toLayoutX, toLayoutY } from '../stageScale.js';

const HINT = {
  farm: ['点击自己的城', '点击建筑', '建造 1 座田地'],
  recruit: ['点击自己的城', '点击管理', '招 1 个步兵'],
  wait: ['正在招兵，到账后继续'],
  march: ['点击要攻打的城', '点击攻打', '选择步兵', '输入最大数量', '点击出征'],
  occupy: ['交战结束后占领这座城'],
  cabinet: ['点击势力', '点击外交', '点击教习', '邀请内阁'],
  high: ['点击高级城池', '点击攻打', '点击内阁', '点击出征'],
  own: ['点击高级城池', '点击攻打', '点击己方', '选择步兵', '输入最大数量', '点击出征'],
  highOccupy: ['交战结束后占领这座城'],
};

let progress = null;
let sub = 0;
let hintHoldText = '';
let hintHoldUntil = 0;
let marchAimedCity = '';
let explaining = false;
let guideFinished = false;

/** 招兵留下的城池面板和自己的城池信息先收起来，避免挡住要攻打的城。 */
function foldOwnCityForMarch() {
  const tag = document.getElementById('cityInfoTag');
  if (tag && !tag.hidden && tag.classList.contains('is-open') && tag.classList.contains('is-own')) {
    document.dispatchEvent(new CustomEvent('rts-hide-city-info'));
  }
  const panel = document.getElementById('playerPanel');
  if (panel && !panel.classList.contains('hidden')) closePlayerPanel();
}

function cityInView(point) {
  const canvas = document.getElementById('game');
  if (!canvas || !point) return false;
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return false;
  return point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom;
}

/**
 * 招兵到账后，手指要落在要攻打的城上。
 * 这座城不在画面里时先把镜头移过去，移到了再出手。
 */
function marchCityFinger(cityId) {
  const point = cityClientPoint(cityId);
  if (cityInView(point)) return { x: point.x + 22, y: point.y + 16 };
  if (marchAimedCity !== String(cityId) && focusTutorialCity(cityId)) marchAimedCity = String(cityId);
  return null;
}

function tagOpen() {
  const tag = document.getElementById('cityInfoTag');
  return !!(progress && tag && tag.classList.contains('is-open') && String(tag.dataset.cityId) === String(progress.cityA));
}

function occupyGuide() {
  return progress && (progress.step === 'occupy' || progress.step === 'highOccupy');
}

function ownAttackReady() {
  if (!progress || progress.step !== 'own') return false;
  const panel = document.getElementById('attackPanel');
  if (!panel || panel.hidden || panel.classList.contains('hidden')) return false;
  const name = document.getElementById('apTargetName');
  const wanted = progress.cityHighName || '';
  return !!(wanted && name && name.textContent.includes(wanted));
}

/** 城破提示上的占领。按钮文字为准，避免只靠属性时蒙版把点击吃掉。 */
function occupyButton() {
  const root = document.getElementById('vassalMask');
  if (!root) return null;
  for (const button of root.querySelectorAll('button')) {
    const text = button.textContent.replace(/\s+/g, '');
    if (text !== '占领' && text !== '确定占领') continue;
    const rect = button.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1 || button.disabled) continue;
    button.dataset.tutorialOccupy = '';
    return button;
  }
  return null;
}

function underTutorial(event) {
  const node = event.target instanceof Element ? event.target : null;
  if (!node || !node.closest('#tutorialMask')) return node;
  const stack = document.elementsFromPoint(event.clientX, event.clientY);
  for (const item of stack) {
    if (!(item instanceof Element) || item.closest('#tutorialMask')) continue;
    return item;
  }
  return node;
}

function target() {
  if (!progress) return { kind: 'none' };
  const current = tutorialClicks(progress.step, sub, {
    cityA: progress.cityA,
    cityN: progress.cityN,
    cityHigh: progress.cityHigh,
    botId: 'bot',
    tagOpen: tagOpen(),
  });
  if (!occupyGuide()) return current;
  if (!occupyButton()) return current;
  return { kind: 'node', selector: '#vassalMask [data-tutorial-occupy]' };
}

function showExplain(cabinetText, vassalText, finished) {
  explaining = true;
  guideFinished = !!finished;
  const intro = document.getElementById('tutorialIntro');
  const cabinet = document.getElementById('tutorialIntroCabinet');
  const vassal = document.getElementById('tutorialIntroVassal');
  const hint = document.getElementById('tutorialHintText');
  const ok = document.getElementById('tutorialIntroOk');
  const skip = document.getElementById('tutorialSkip');
  if (cabinet) {
    cabinet.hidden = false;
    cabinet.textContent = cabinetText;
  }
  if (vassal) {
    vassal.hidden = !vassalText;
    if (vassalText) vassal.textContent = vassalText;
  }
  if (hint) hint.hidden = true;
  if (ok) {
    ok.hidden = !!finished;
    ok.textContent = '知道了';
  }
  if (skip) skip.hidden = !finished;
  if (intro) intro.hidden = false;
}

function closeExplain() {
  explaining = false;
  guideFinished = false;
  const cabinet = document.getElementById('tutorialIntroCabinet');
  const vassal = document.getElementById('tutorialIntroVassal');
  const ok = document.getElementById('tutorialIntroOk');
  const skip = document.getElementById('tutorialSkip');
  if (cabinet) cabinet.hidden = true;
  if (vassal) vassal.hidden = true;
  if (ok) {
    ok.hidden = true;
    ok.textContent = '知道了';
  }
  if (skip) skip.hidden = true;
}

function showCapturePraise() {
  showExplain('恭喜占领一座城池', '');
}

function hideTutorial() {
  progress = null;
  sub = 0;
  hintHoldText = '';
  hintHoldUntil = 0;
  marchAimedCity = '';
  explaining = false;
  showTutorialFinger(null);
  const mask = document.getElementById('tutorialMask');
  if (mask) {
    mask.hidden = true;
    mask.classList.remove('is-over-dialog');
  }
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
    if (aim.id === 'cityInfoAction') {
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
    if (aim.id === 'apActionBtn') {
      // 手指图案在锚点右方约 23px。锚点左移这段，指尖才落在按钮水平中心，高度仍用原来的底边。
      const fingerOffsetX = 27.72 * (260 / 318);
      return { x: rect.left + rect.width / 2 - fingerOffsetX, y: rect.bottom + 4 };
    }
    if (aim.closest('[data-tutorial-occupy]')) {
      // 手指图案在锚点右方约 23px，指尖在图案上方。锚点用按钮底边，指尖才落在占领上。
      const fingerOffsetX = 27.72 * (260 / 318);
      return { x: rect.left + rect.width / 2 - fingerOffsetX, y: rect.bottom + 4 };
    }
    return { x: rect.right + 6, y: rect.bottom + 4 };
  }
  if (current.kind === 'city') {
    const point = cityClientPoint(current.cityId);
    if (!point) return null;
    return { x: point.x + 22, y: point.y + 16 };
  }
  return null;
}

/** 遮罩挖开一块，洞里保持原来的颜色，洞外压暗。 */
function openHole(hole, dim, box) {
  if (!hole || !box) {
    if (hole) hole.hidden = true;
    if (dim) dim.hidden = false;
    return;
  }
  if (dim) dim.hidden = true;
  hole.hidden = false;
  hole.style.left = `${toLayoutX(box.left)}px`;
  hole.style.top = `${toLayoutY(box.top)}px`;
  hole.style.width = `${toLayoutLength(box.width)}px`;
  hole.style.height = `${toLayoutLength(box.height)}px`;
}

/** 遮罩在城池建筑上挖开，这座城保持原来的颜色。 */
function openCityHole(hole, dim, cityId) {
  openHole(hole, dim, cityClientBox(cityId));
}

/** 招兵等待时挖开进度条，避免被整屏蒙版压暗。 */
function recruitProgressBox() {
  const box = document.querySelector('#recruitModalMask [data-recruit-progress="infantry"]');
  if (!box || box.hidden) return null;
  const rect = box.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return null;
  return {
    left: rect.left - 6,
    top: rect.top - 6,
    width: rect.width + 12,
    height: rect.height + 12,
  };
}

function writeHint(text) {
  const intro = document.getElementById('tutorialIntro');
  const node = document.getElementById('tutorialHintText');
  if (explaining) {
    if (intro) intro.hidden = false;
    if (node) node.hidden = true;
    return;
  }
  if (!node) return;
  const value = text || '';
  node.textContent = value;
  node.hidden = !value;
  if (intro) intro.hidden = !value;
}

function loadScreenUp() {
  const board = document.getElementById('matchLoad');
  return isMatchLoading() || !!(board && !board.hidden);
}

/** 地图还被开局加载、城池分配或开局提示挡住时，引导先不指、不提示。 */
function guideHeld() {
  if (loadScreenUp()) return true;
  if (document.getElementById('cityAssignmentMask')) return true;
  if (document.body.classList.contains('opening-input-lock')) return true;
  const banner = document.getElementById('highCityBanner');
  return !!(banner && !banner.classList.contains('hidden'));
}

function place() {
  const mask = document.getElementById('tutorialMask');
  const hole = document.getElementById('tutorialHole');
  const dim = document.getElementById('tutorialDim');
  if (!mask || !progress) return;
  if (guideHeld()) {
    mask.hidden = true;
    showTutorialFinger(null);
    writeHint('');
    const skip = document.getElementById('tutorialSkip');
    if (skip) skip.hidden = true;
    if (hole) hole.hidden = true;
    if (dim) dim.hidden = true;
    return;
  }
  mask.hidden = false;
  const skip = document.getElementById('tutorialSkip');
  if (skip && !explaining) skip.hidden = true;
  if (progress.step === 'own' && sub < 2 && ownAttackReady()) sub = 2;
  if (progress.step === 'farm' && sub < 1 && tagOpen()) sub = 1;
  const lines = HINT[progress.step] || [];
  const shown = progress.step === 'recruit' && tagOpen() ? sub + 1 : sub;
  if (hintHoldText && Date.now() >= hintHoldUntil) hintHoldText = '';
  writeHint(hintHoldText || lines[Math.min(shown, lines.length - 1)] || '');
  const current = target();
  if ((progress.step === 'march' || progress.step === 'own') && current.selector && current.selector.includes('ap-stepper')) {
    const input = document.querySelector('#apSources [data-tutorial-troop="infantry"] .ap-source-amount');
    const max = input ? Math.round(Number(input.max)) : 0;
    const value = input ? Math.round(Number(input.value)) : 0;
    if (max > 0) writeHint(`输入最大数量 ${max}`);
    if (max > 0 && value === max) {
      sub = nextSub(progress.step, sub);
      window.setTimeout(place, 0);
      return;
    }
  }
  const node = current.kind === 'node' ? document.querySelector(current.selector) : null;
  const selector = current.selector ? String(current.selector) : '';
  const coverDialog = !explaining && (selector.includes('#playerActionMask') || selector.includes('#vassalMask'));
  mask.classList.toggle('is-over-dialog', coverDialog);
  if (selector.includes('[data-tutorial-occupy]')) writeHint('交战结束后占领这座城');
  if ((progress.step === 'occupy' || progress.step === 'highOccupy') && current.kind !== 'node') {
    showTutorialFinger(null);
    openHole(hole, dim, ownMarchClientBox(progress.step === 'highOccupy' ? progress.cityHigh : progress.cityN));
    return;
  }
  if (current.kind === 'free') {
    showTutorialFinger(null);
    if (hole) hole.hidden = true;
    if (dim) dim.hidden = true;
    return;
  }
  if (progress.step === 'wait') {
    showTutorialFinger(null);
    openHole(hole, dim, recruitProgressBox());
    return;
  }
  if ((progress.step === 'march' || progress.step === 'high' || progress.step === 'own') && current.kind === 'city') {
    foldOwnCityForMarch();
    writeHint(progress.step === 'march'
      ? (lines[0] || '点击要攻打的城')
      : `点击${progress.cityHighName || '居庸城'}`);
    const aim = marchCityFinger(current.cityId);
    if (explaining) showTutorialFinger(null);
    else showTutorialFinger(aim);
    if (aim && !explaining) openCityHole(hole, dim, current.cityId);
    else {
      if (hole) hole.hidden = true;
      if (dim) dim.hidden = false;
    }
    return;
  }
  if (current.kind === 'city') {
    const aim = fingerPoint(current, null);
    if (explaining) showTutorialFinger(null);
    else showTutorialFinger(aim);
    if (aim && !explaining) openCityHole(hole, dim, current.cityId);
    else {
      if (hole) hole.hidden = true;
      if (dim) dim.hidden = false;
    }
    return;
  }
  if (explaining) showTutorialFinger(null);
  else showTutorialFinger(fingerPoint(current, node));
  if (!hole || !node) {
    if (hole) hole.hidden = true;
    if (dim) dim.hidden = false;
    return;
  }
  const rect = node.getBoundingClientRect();
  hole.hidden = false;
  if (dim) dim.hidden = true;
  hole.style.left = `${toLayoutX(rect.left - 6)}px`;
  hole.style.top = `${toLayoutY(rect.top - 6)}px`;
  hole.style.width = `${toLayoutLength(rect.width + 12)}px`;
  hole.style.height = `${toLayoutLength(rect.height + 12)}px`;
}

function hit(current, event) {
  if (!current || current.kind === 'none') return false;
  const node = underTutorial(event);
  if (current.kind === 'city') {
    return hitCityId(event.clientX, event.clientY) === String(current.cityId);
  }
  if (occupyGuide() && node && node.closest('#vassalMask [data-tutorial-occupy]')) return true;
  return !!(current.selector && node && node.closest(current.selector));
}

function pressOccupy(button) {
  const text = button.textContent.replace(/\s+/g, '');
  if (text === '确定占领') {
    button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
    return;
  }
  button.click();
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
  if (guideHeld()) return;
  if (event.target.closest('#tutorialSkip') || event.target.closest('#tutorialIntroOk')) return;
  if (explaining) {
    event.preventDefault();
    event.stopPropagation();
    armed = false;
    return;
  }
  const current = target();
  if (current.kind === 'free') return;
  if (occupyGuide() && event.type === 'pointerdown') {
    const button = occupyButton();
    const node = underTutorial(event);
    if (button && node && (node === button || button.contains(node))) {
      if (!(event.target instanceof Element) || !button.contains(event.target)) {
        event.preventDefault();
        event.stopPropagation();
        pressOccupy(button);
      }
      armed = true;
      return;
    }
  }
  if (event.type === 'pointerdown' && current.selector === '#apActionBtn') {
    const button = document.getElementById('apActionBtn');
    const node = underTutorial(event);
    const rect = button ? button.getBoundingClientRect() : null;
    const inside = !!(rect && event.clientX >= rect.left && event.clientX <= rect.right
      && event.clientY >= rect.top && event.clientY <= rect.bottom);
    const aimed = !!(button && ((node && (node === button || button.contains(node))) || inside));
    if (aimed && !button.disabled) {
      // 手指画在按钮上时，点下去的目标可能不是按钮本身。占领按钮已经这么补过一次。
      const direct = event.target instanceof Element && button.contains(event.target);
      armed = true;
      if (!direct) {
        event.preventDefault();
        event.stopPropagation();
        button.click();
      }
      return;
    }
  }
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
  if (!progress) return;
  if (guideHeld()) return;
  if (event.target.closest('#tutorialSkip') || event.target.closest('#tutorialIntroOk')) return;
  if (explaining) {
    event.preventDefault();
    event.stopPropagation();
    armed = false;
    return;
  }
  const current = target();
  if (current.kind !== 'free' && !hit(current, event)) {
    event.preventDefault();
    event.stopPropagation();
    armed = false;
    return;
  }
  if (!armed) return;
  armed = false;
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
  document.addEventListener('pointerup', onPointer, true);
  document.addEventListener('click', onClick, true);
  document.getElementById('tutorialSkip')?.addEventListener('click', () => {
    if (!progress) return;
    if (guideFinished) {
      closeExplain();
      place();
      net.send({ t: 'tutorial-ack' });
      return;
    }
    if (window.confirm('结束引导后不再弹出')) net.send({ t: 'tutorial-skip', confirm: true });
  });
  document.getElementById('tutorialIntroOk')?.addEventListener('click', () => {
    closeExplain();
    place();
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
    if (msg && msg.step === 'transport') {
      net.send({ t: 'tutorial-saw' });
      return;
    }
    progress = msg || null;
    sub = 0;
    hintHoldText = '';
    hintHoldUntil = 0;
    marchAimedCity = '';
    closeExplain();
    place();
    if (msg && msg.step === 'captured') showCapturePraise();
    if (msg && msg.step === 'finish') hideTutorial();
  });
  net.on('round-end', (msg) => {
    if (msg && msg.origin === 'tutorial') hideTutorial();
  });
  net.on('tutorial-intro', (msg) => {
    const lines = (msg && msg.lines) || [];
    showExplain(lines[0] || '内阁成员和你共享胜利。', lines[1] || '附庸不共享胜利。', msg && msg.finished === true);
    showTutorialFinger(null);
  });
  net.on('hall-return', hideTutorial);
  window.addEventListener('rts:opening-city-info', () => {
    if (progress) place();
  });
  window.setInterval(() => {
    if (progress) place();
  }, 300);
}
