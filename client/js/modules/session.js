/**
 * 会话层：连接状态、登录身份、大厅/对局数据下发，以及账号相关操作
 * 网络事件在这里集中接线，业务渲染交给 lobby / chat / view。
 */

import { addChat, renderPmTargets } from './chat.js';
import { cardOf, renderLobby, roleLabel, setStatus } from './lobby.js';
import { closeCityAssignment, closeHegemonySolo, closeRoomFull, closeRoundModals, hideRoundResultPanel, showCityAssignment, showGameToast, showHegemonySolo, showIdleRoomClosed, showRoomDestroyed, showRoomFull } from './modals.js';
import { clearRoundTasks, paintOpenCityPanels, refreshTaskAlerts, renderPlayerPanel, shownCityOutput } from './playerPanel.js';
import { refreshGameNotices } from './notices.js';
import { revealGameRoom, renderMatchLordPlayers, holdMatchPartyPage, showRoomPicker } from './roomPicker.js';
import { abandonMatchPartyView, resumeMatchParty } from './matchmaking.js';
import { renderShopPanel, applyShopSettings, resolveShopPurchase, resolveRechargeOrder } from './shopPanel.js';
import { applyAvatar, avatarElement } from './avatar.js';
import { enforceNicknameLock, enforcePasswordLock } from './profilePanel.js';
import { toLayoutX, toLayoutY } from '../stageScale.js';
import { loginBasePath } from '../clientKind.js';
import { claimReplay } from './replay.js';
import { loadTerrainImages } from '../terrain.js';
import { loadMatchDecorImages } from '../decor.js';
import {
  enterGame,
  exitGame,
  hasEnteredGame,
  inGameView,
  lobby,
  marchView,
  me,
  myAmbushes,
  myBuildingCount,
  myBuildBoost,
  myRecruitBoost,
  myDecoys,
  myBuildings,
  myCities,
  myDailyOutput,
  myPremium,
  myResources,
  myShopPurchased,
  myTotalDailyOutput,
  neutralCities,
  reconnectExit,
  rejoinLoad,
  refs,
  relations,
  roundClock,
  occupationShields,
  roundRoster,
  getGameMap,
  setGameMap,
  setVassalCosts,
  tradeKinds,
} from './state.js';
import { net } from '../net.js';
import { paintResourceValues } from '../resourceKinds.js';
import { meleeStartRemainMinutes } from '../meleeStart.js';
import { schedulePaint } from './panelBus.js';
import { beginOpeningInputLock, invalidateStaticMap, playOpeningTour, pulseCity, refreshCityInfoTag } from './view.js';
import { dismissMatchLoad, isMatchLoading, startMatchLoad } from './matchLoad.js';
import { renderBuildPanel } from './buildPanel.js';
import { renderTroopPanel } from './troopPanel.js';
import { cityStockTroopSplit, cityTroopTone, fieldTroopAvailable } from './march.js';

/** 对局操作区：钱 / 粮 / 兵 + 每日总产出。荣誉和元宝在人物面板。 */
let shieldTimer = 0;
function scheduleShieldExpiry() {
  if (shieldTimer) clearTimeout(shieldTimer);
  shieldTimer = 0;
  const now = Date.now() + (Number(roundClock.serverOffsetMs) || 0);
  let wait = Infinity;
  for (const row of occupationShields.list) {
    const left = Number(row && row.until) - now;
    if (left > 0) wait = Math.min(wait, left);
  }
  if (wait === Infinity) return;
  shieldTimer = setTimeout(() => {
    shieldTimer = 0;
    window.dispatchEvent(new Event('rts:redraw'));
    window.dispatchEvent(new Event('rts:shields'));
    scheduleShieldExpiry();
  }, Math.min(wait + 80, 1000));
}

/** 目标奖励飞到总库存之前，先从显示值里扣住，落地后再放出来。 */
const rewardHold = { money: 0, food: 0, troops: 0, honor: 0, premium: 0 };
const rewardNodes = { money: 'resMoney', food: 'resFood', troops: 'resTroops', honor: 'resHonor', premium: 'shopPremium' };

function rewardShown(type, value) {
  const held = Math.max(0, Number(rewardHold[type]) || 0);
  const raw = (Number(value) || 0) - held;
  return type === 'food' || type === 'money' ? raw : Math.max(0, raw);
}

function foodUpkeepShort() {
  for (const city of myCities.list || []) {
    if (!city || !city.resources) continue;
    const upkeep = Math.round(Number(city.daily && city.daily.foodUpkeep) || 0);
    const stock = Math.round(Number(city.resources.food) || 0);
    if (upkeep > 0 && stock < upkeep) return true;
  }
  return false;
}

function renderGameResources() {
  const set = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = Number(value) || 0;
    return el;
  };
  const paint = (el, available) => {
    if (!el) return;
    el.classList.toggle('is-ready', available);
    el.classList.toggle('is-spent', !available);
  };
  const money = rewardShown('money', myResources.money);
  const food = rewardShown('food', myResources.food);
  paint(set('resMoney', money), money > 0);
  paint(set('resFood', food), food > 0 && !foodUpkeepShort());
  set('resTroops', rewardShown('troops', myResources.troops));
  paint(document.getElementById('resTroops'), cityTroopTone() === 'ready');
  set('resHonor', rewardShown('honor', myResources.honor));
  set('shopPremium', rewardShown('premium', myPremium.value));
  set('resDailyMoney', myTotalDailyOutput.money);
  set('resDailyFood', myTotalDailyOutput.food);
  paintCityCap(document.getElementById('resCityCap'));
  renderDayCountdown();
  paintStockTip();
}

/** 收益系数还大于 0 的城。和城池面板标题上的「有收益」同一口径。 */
function cityEarnsIncome(city) {
  if (!city || city.isVassal === true) return false;
  const factor = Number(city.incomeMultiplier);
  if (Number.isFinite(factor)) return factor > 0;
  const decay = city.daily && city.daily.detail ? Number(city.daily.detail.decayPercent) : NaN;
  if (Number.isFinite(decay)) return decay < 100;
  return true;
}

/** 按本局城池衰减，算出最多能有几座城的钱粮还没被衰减打成 0。不超过地图上的城池数。 */
function incomeCityCap() {
  const cfg = lobby.config || {};
  const percent = Math.max(0, Math.min(100, Math.round(Number(cfg.cityDecayPercent) || 0)));
  const rawFrom = Number(cfg.cityDecayFrom);
  const from = Math.max(2, Math.min(99, Number.isFinite(rawFrom) ? Math.floor(rawFrom) : 4));
  const map = getGameMap();
  const mapCount = map && Array.isArray(map.cities)
    ? map.cities.filter((city) => city && city.id).length
    : 0;
  if (percent <= 0) return mapCount;
  const limit = mapCount > 0 ? mapCount : 99;
  let cap = 0;
  for (let count = 1; count <= limit; count += 1) {
    const steps = Math.max(0, count - from + 1);
    const multiplier = Math.max(0, 1 - (steps * percent) / 100);
    if (multiplier <= 0) break;
    cap = count;
  }
  return cap;
}

function ownCapCities() {
  return (myCities.list || []).filter((city) => city && city.isVassal !== true);
}

function paintCityCap(el) {
  if (!el) return;
  let earn = el.querySelector('.city-cap-earn');
  let silent = el.querySelector('.city-cap-silent');
  if (!earn || !silent) {
    earn = document.createElement('span');
    earn.className = 'city-cap-earn';
    silent = document.createElement('span');
    silent.className = 'city-cap-silent';
    el.replaceChildren(earn, silent);
  }
  const cities = ownCapCities();
  const earning = cities.filter(cityEarnsIncome).length;
  const extra = cities.length - earning;
  const cap = incomeCityCap();
  const earnText = cap > 0 ? `${earning}/${cap}` : '';
  const silentText = cap > 0 ? `+${extra}` : '';
  if (earn.textContent !== earnText) earn.textContent = earnText;
  if (silent.textContent !== silentText) silent.textContent = silentText;
}

const RES_TIP_MARGIN = 8;
let paintStockTip = () => {};

/** 总库存某一项的城池来源。兵把从该城派出、尚未回城的部队算回这座城，并分成还能再出的和出不了的。 */
function stockSourceRows(key) {
  const field = new Map();
  if (key === 'troops') {
    for (const march of marchView.marches || []) {
      if (!march || march.abandoned || march.isOwn !== true) continue;
      const count = Math.max(0, Math.floor(Number(march.troops) || 0));
      if (!count) continue;
      const name = String(march.homeCityName || '').trim() || '在外';
      const row = field.get(name) || { available: 0, unavailable: 0 };
      if (fieldTroopAvailable(march)) row.available += count;
      else row.unavailable += count;
      field.set(name, row);
    }
  }
  const used = new Set();
  const rows = [];
  for (const city of myCities.list || []) {
    if (!city) continue;
    const stock = city.resources && typeof city.resources === 'object' ? city.resources : {};
    const name = city.name || '城池';
    const outside = field.get(name) || { available: 0, unavailable: 0 };
    if (key === 'troops') {
      const inside = cityStockTroopSplit(city);
      used.add(name);
      rows.push({
        name,
        role: city.isMain === true ? '主城' : '副城',
        available: inside.available + outside.available,
        unavailable: inside.unavailable + outside.unavailable,
      });
      continue;
    }
    let amount = Math.floor(Number(stock[key]) || 0);
    if (field.has(name)) {
      amount += field.get(name);
      used.add(name);
    }
    rows.push({
      name,
      role: city.isMain === true ? '主城' : '副城',
      amount,
    });
  }
  for (const [name, split] of field) {
    if (used.has(name)) continue;
    rows.push({
      name: name === '在外' ? '在外部队' : name,
      role: '在外',
      available: split.available,
      unavailable: split.unavailable,
    });
  }
  return rows;
}

/** 图标说明贴着窗口边缘时改到另一侧，并收进可视范围。 */
function placeResKindTip(tip, anchor) {
  const box = anchor.getBoundingClientRect();
  const tipBox = tip.getBoundingClientRect();
  const width = tipBox.width || tip.offsetWidth;
  const height = tipBox.height || tip.offsetHeight;
  const gap = 6;
  let top = box.bottom + gap;
  if (top + height > window.innerHeight - RES_TIP_MARGIN) {
    const above = box.top - gap - height;
    top = above >= RES_TIP_MARGIN ? above : Math.max(RES_TIP_MARGIN, window.innerHeight - RES_TIP_MARGIN - height);
  }
  let left = box.left + box.width / 2 - width / 2;
  left = Math.max(RES_TIP_MARGIN, Math.min(left, window.innerWidth - RES_TIP_MARGIN - width));
  tip.style.top = `${Math.round(toLayoutY(top))}px`;
  tip.style.left = `${Math.round(toLayoutX(left))}px`;
}

function bindRewardFlight() {
  window.addEventListener('rts:troop-tone', renderGameResources);
  document.addEventListener('rts-reward-hold', (event) => {
    const type = event.detail && event.detail.type;
    const amount = Math.max(0, Math.round(Number(event.detail && event.detail.amount) || 0));
    if (!rewardNodes[type] || !amount) return;
    rewardHold[type] = (Number(rewardHold[type]) || 0) + amount;
    if (event.detail.rollback) renderGameResources();
  });
  document.addEventListener('rts-reward-release', (event) => {
    const type = event.detail && event.detail.type;
    const amount = Math.max(0, Math.round(Number(event.detail && event.detail.amount) || 0));
    if (!rewardNodes[type]) return;
    rewardHold[type] = Math.max(0, (Number(rewardHold[type]) || 0) - amount);
    renderGameResources();
    const node = document.getElementById(rewardNodes[type]);
    if (!node) return;
    node.classList.remove('res-gain');
    void node.offsetWidth;
    node.classList.add('res-gain');
  });
  document.addEventListener('rts-reward-hold-clear', () => {
    for (const key of Object.keys(rewardHold)) rewardHold[key] = 0;
    renderGameResources();
  });
}

function bindResKindTips() {
  const tip = document.createElement('div');
  tip.className = 'res-kind-tip';
  tip.hidden = true;
  document.body.append(tip);
  let current = null;
  const showLabel = (kind) => {
    const label = kind && kind.dataset ? kind.dataset.label : '';
    if (!label) return;
    current = kind;
    tip.classList.remove('is-stock');
    tip.replaceChildren();
    tip.textContent = label;
    tip.hidden = false;
    placeResKindTip(tip, kind);
  };
  const showStock = (anchor) => {
    const key = anchor && anchor.dataset ? anchor.dataset.stock : '';
    if (!key) return;
    current = anchor;
    tip.classList.add('is-stock');
    tip.replaceChildren();
    const rows = stockSourceRows(key);
    if (!rows.length) {
      tip.textContent = '暂无城池';
    } else {
      for (const row of rows) {
        const line = document.createElement('div');
        line.className = 'res-stock-row';
        const name = document.createElement('span');
        name.textContent = row.name;
        const role = document.createElement('em');
        role.textContent = row.role;
        if (key === 'troops') {
          const counts = document.createElement('span');
          counts.className = 'res-stock-counts';
          const available = document.createElement('b');
          available.textContent = `可用 ${row.available}`;
          const unavailable = document.createElement('b');
          unavailable.className = 'is-unavailable';
          unavailable.textContent = `不可用 ${row.unavailable}`;
          counts.append(available, unavailable);
          line.append(name, role, counts);
        } else {
          const amount = document.createElement('b');
          amount.textContent = String(row.amount);
          line.append(name, role, amount);
        }
        tip.append(line);
      }
    }
    tip.hidden = false;
    placeResKindTip(tip, anchor);
  };
  const showCityCap = (anchor) => {
    current = anchor;
    tip.classList.add('is-stock');
    tip.replaceChildren();
    const cities = ownCapCities();
    const groups = [
      ['有收益', cities.filter(cityEarnsIncome)],
      ['无收益', cities.filter((city) => !cityEarnsIncome(city))],
    ];
    for (const [title, rows] of groups) {
      const head = document.createElement('div');
      head.className = 'res-stock-head';
      head.textContent = title;
      tip.append(head);
      if (!rows.length) {
        const empty = document.createElement('div');
        empty.className = 'res-stock-row';
        empty.textContent = '无';
        tip.append(empty);
        continue;
      }
      for (const city of rows) {
        const line = document.createElement('div');
        line.className = 'res-stock-row';
        const name = document.createElement('span');
        name.textContent = city.name || '城池';
        const role = document.createElement('em');
        role.textContent = city.isMain === true ? '主城' : '副城';
        const factor = Number(city.incomeMultiplier);
        const amount = document.createElement('b');
        amount.textContent = Number.isFinite(factor) ? `${Math.round(factor * 100)}%` : '';
        line.append(name, role, amount);
        tip.append(line);
      }
    }
    tip.hidden = false;
    placeResKindTip(tip, anchor);
  };
  paintStockTip = () => {
    if (!current || !current.dataset) return;
    if (current.dataset.stock) showStock(current);
    else if (current.dataset.cityCap != null) showCityCap(current);
  };
  const hide = () => {
    current = null;
    tip.hidden = true;
  };
  const staysOpen = (next) => next instanceof Node && (current.contains(next) || tip.contains(next));
  document.addEventListener('pointerover', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    if (target.closest('.res-shop-plus')) {
      hide();
      return;
    }
    const kind = target.closest('.res-kind');
    if (kind) {
      showLabel(kind);
      return;
    }
    const stock = target.closest('[data-stock]');
    if (stock) {
      showStock(stock);
      return;
    }
    const cap = target.closest('[data-city-cap]');
    if (cap) {
      showCityCap(cap);
      return;
    }
    if (current && !current.contains(target) && !tip.contains(target)) hide();
  });
  document.addEventListener('pointerout', (event) => {
    if (!current) return;
    if (staysOpen(event.relatedTarget)) return;
    hide();
  });
  document.addEventListener('focusin', (event) => {
    const kind = event.target instanceof Element ? event.target.closest('.res-kind') : null;
    if (kind) showLabel(kind);
  });
  document.addEventListener('focusout', (event) => {
    const kind = event.target instanceof Element ? event.target.closest('.res-kind') : null;
    if (kind) hide();
  });
  window.addEventListener('scroll', () => {
    if (current) placeResKindTip(tip, current);
  }, true);
  window.addEventListener('resize', () => {
    if (current) placeResKindTip(tip, current);
  });
}

/** 游戏内每日倒计时：以服务端 dayStartedAt + 服务器时间为准，重连后重新校准 */
function dayRemainingSeconds() {
  const total = Number(roundClock.daySeconds) || 0;
  const startedAt = Number(roundClock.dayStartedAt) || 0;
  if (!total || !startedAt) return null;
  const serverNow = Date.now() + (Number(roundClock.serverOffsetMs) || 0);
  return Math.max(0, Math.ceil((total * 1000 - (serverNow - startedAt)) / 1000));
}

/** 当前这一天剩余比例对应的角度（0~360）。按起止时间线性插值，不跟整秒跳。 */
function dayRemainingDegrees() {
  const total = Number(roundClock.daySeconds) || 0;
  const startedAt = Number(roundClock.dayStartedAt) || 0;
  if (!total || !startedAt) return 0;
  const serverNow = Date.now() + (Number(roundClock.serverOffsetMs) || 0);
  const elapsed = Math.max(0, Math.min(total * 1000, serverNow - startedAt));
  return Math.max(0, Math.min(360, (1 - elapsed / (total * 1000)) * 360));
}

let paintedDayDeg = null;

function paintDayCountdown(degrees) {
  const el = document.getElementById('resDayTimer');
  if (!el) return;
  const remaining = inGameView() ? dayRemainingSeconds() : null;
  if (el.dataset.remain !== String(remaining)) {
    el.dataset.remain = remaining === null ? '' : String(remaining);
    el.textContent = remaining === null ? '--' : `${remaining}s`;
    el.style.fontSize = remaining !== null && remaining >= 100 ? '8.5px' : '';
    const chip = el.closest('.res-chip');
    if (chip) chip.title = remaining === null ? '游戏内一天的倒计时' : `第 ${roundClock.day} 天 · 距下一日 ${remaining} 秒`;
  }
  const dial = document.getElementById('resDayDial');
  const rounded = Math.round(degrees);
  if (dial && paintedDayDeg !== rounded) {
    paintedDayDeg = rounded;
    dial.style.setProperty('--deg', `${rounded}deg`);
  }
}

function renderDayCountdown() {
  paintDayCountdown(inGameView() ? dayRemainingDegrees() : 0);
  paintMeleeStart();
}

/** 胜利倒计时设了定时关闭时，操作栏在延迟后面显示还剩几分钟开始鏖战。到点后收起。 */
function paintMeleeStart() {
  const el = document.getElementById('meleeStartChip');
  const text = document.getElementById('meleeStartText');
  if (!el || !text) return;
  const minutes = inGameView()
    ? meleeStartRemainMinutes(
      lobby.config && lobby.config.victoryCountdownCutoffMs,
      roundClock.roundStartedAt,
      Date.now() + (Number(roundClock.serverOffsetMs) || 0),
    )
    : null;
  if (minutes == null) {
    el.hidden = true;
    if (text.textContent) text.textContent = '';
    return;
  }
  const label = `${minutes}分后开始鏖战`;
  if (text.textContent !== label) text.textContent = label;
  el.hidden = false;
}

let dayCountdownTimer = null;

function startDayCountdown() {
  if (dayCountdownTimer) return;
  renderDayCountdown();
  dayCountdownTimer = setInterval(renderDayCountdown, 200);
}

let roundResultTimer = null;
let roundResultDeadline = 0;

function stopRoundResultCountdown() {
  if (roundResultTimer) clearInterval(roundResultTimer);
  roundResultTimer = null;
  roundResultDeadline = 0;
}

let roundReturnsToHall = false;
let roundReturnOrigin = '';

/** 结算界面的回房倒计时：时间以服务端 returnAt 为准。普通对局写在返回按钮上，教学对局写在结束引导后面。 */
function renderRoundResultCountdown() {
  const btn = document.getElementById('roundResultBack');
  const clock = document.getElementById('roundResultCountdown');
  if (!btn) return;
  const tutorial = roundReturnOrigin === 'tutorial';
  const label = tutorial
    ? '结束引导'
    : roundReturnsToHall
      ? (roundReturnOrigin === 'ranked' ? '返回排位组队' : '返回匹配组队')
      : '返回房间';
  const serverNow = Date.now() + (Number(roundClock.serverOffsetMs) || 0);
  const remain = roundResultDeadline
    ? Math.max(0, Math.ceil((roundResultDeadline - serverNow) / 1000))
    : 0;
  btn.textContent = label;
  if (tutorial) {
    if (clock) {
      clock.hidden = remain <= 0;
      clock.textContent = remain > 0 ? `${remain}s` : '';
    }
  } else {
    if (clock) clock.hidden = true;
    if (remain > 0) btn.textContent = `${label} ${remain}s`;
  }
  if (roundResultDeadline && remain <= 0) stopRoundResultCountdown();
}

function hideRoundResult() {
  stopRoundResultCountdown();
  hideSettleCountdown();
  hideRoundResultPanel();
}

let settleCountdownTimer = null;
let settleCountdownUntil = 0;
let settleCountdownShown = -1;

function hideSettleCountdown() {
  if (settleCountdownTimer) clearInterval(settleCountdownTimer);
  settleCountdownTimer = null;
  settleCountdownUntil = 0;
  settleCountdownShown = -1;
  const box = document.getElementById('settleCountdown');
  if (box) box.classList.add('hidden');
}

function renderSettleCountdown() {
  const box = document.getElementById('settleCountdown');
  const num = document.getElementById('settleCountdownNum');
  if (!box || !num) return;
  if (!settleCountdownUntil || !inGameView()) {
    box.classList.add('hidden');
    return;
  }
  const serverNow = Date.now() + (Number(roundClock.serverOffsetMs) || 0);
  const remainMs = settleCountdownUntil - serverNow;
  const seconds = remainMs > 0 ? Math.ceil(remainMs / 1000) : 0;
  if (seconds <= 0) {
    hideSettleCountdown();
    return;
  }
  box.classList.remove('hidden');
  if (seconds !== settleCountdownShown) {
    settleCountdownShown = seconds;
    num.textContent = `胜利倒计时 ${seconds} 秒`;
    num.classList.remove('is-tick');
    void num.offsetWidth;
    num.classList.add('is-tick');
  }
}

function showSettleCountdown(msg) {
  const until = Number(msg && msg.until) || 0;
  if (Number(msg && msg.serverNow)) roundClock.serverOffsetMs = Number(msg.serverNow) - Date.now();
  if (!until) {
    hideSettleCountdown();
    return;
  }
  settleCountdownUntil = until;
  settleCountdownShown = -1;
  renderSettleCountdown();
  if (settleCountdownTimer) clearInterval(settleCountdownTimer);
  settleCountdownTimer = setInterval(renderSettleCountdown, 100);
}

function resultPerson(row) {
  const known = (roundRoster.players || []).find((player) => player && player.id === row.id);
  return {
    id: row.id,
    name: row.name,
    color: (known && known.color) || row.color,
    avatar: known && known.avatar,
  };
}

function resultCrown() {
  const mark = document.createElement('span');
  mark.className = 'round-result-crown';
  mark.title = '领主';
  mark.innerHTML = '<svg viewBox="0 0 24 16" aria-hidden="true"><path d="M2 13.5 3.2 4.2 8.2 8.6 12 1.5 15.8 8.6 20.8 4.2 22 13.5Z"/></svg>';
  return mark;
}

function resultPlayerCard(row, role) {
  const card = document.createElement('article');
  card.className = `round-result-player is-${role}`;
  if (role === 'lord') card.append(resultCrown());
  const person = resultPerson(row);
  const avatar = avatarElement(person, 'round-result-avatar');
  const name = document.createElement('strong');
  name.textContent = `${row.name || '玩家'}${row.outOfRound ? '（已退出）' : ''}`;
  const tag = document.createElement('em');
  tag.textContent = role === 'lord' ? '领主' : role === 'cabinet' ? '内阁' : role === 'win' ? '胜利' : '失败';
  const city = document.createElement('span');
  city.className = 'round-result-city';
  city.textContent = row.city && row.city.name ? row.city.name : '无城池';
  const stats = document.createElement('span');
  stats.className = 'round-result-stats';
  paintResourceValues(stats, [
    { kind: 'honor', text: String(row.honor) },
    { kind: '', text: ' · ' },
    { kind: 'money', text: String(row.money) },
    { kind: '', text: ' · ' },
    { kind: 'food', text: String(row.food) },
    { kind: '', text: ' · ' },
    { kind: 'troops', text: String(row.troops) },
  ]);
  card.append(avatar, name, tag, city, stats);
  if (row.rankLine) {
    const rankLine = document.createElement('span');
    rankLine.className = 'round-result-rank';
    rankLine.textContent = row.rankLine;
    card.append(rankLine);
  }
  return card;
}

function resultRow(players, kind) {
  const row = document.createElement('div');
  row.className = `round-result-row is-${kind}${players.length === 1 && kind === 'win' ? ' is-single' : ''}`;
  row.append(...players);
  return row;
}

export function showRoundResult(msg) {
  roundReturnsToHall = !!(msg && msg.hallReturn);
  roundReturnOrigin = (msg && msg.origin) || '';
  const box = document.getElementById('roundResult');
  if (!box) return;
  const title = document.getElementById('roundResultTitle');
  const reason = document.getElementById('roundResultReason');
  const board = document.getElementById('roundResultRankings');
  const winner = msg.winner || null;
  const rankings = Array.isArray(msg.rankings) ? msg.rankings : [];
  const won = (row) => row && (row.result === 'win' || (!row.result && winner && row.id === winner.id));
  const lost = (row) => row && (row.result === 'lose' || (!row.result && winner && row.id !== winner.id));
  const winRows = rankings.filter(won);
  const lord = winner && winRows.some((row) => row.id === winner.id)
    ? winRows.find((row) => row.id === winner.id)
    : null;
  const cabinet = winRows.filter((row) => !lord || row.id !== lord.id);
  const winners = lord ? [lord, ...cabinet] : winRows;
  const losers = rankings.filter(lost);
  const winnerNames = winners.length
    ? winners.map((row) => row.name)
    : (winner ? [winner.name] : []);
  if (title) {
    title.textContent = winnerNames.length
      ? `${winnerNames.join('、')} 获胜 · ${msg.modeName || '对局结束'}`
      : `对局结束 · ${msg.modeName || ''}`;
  }
  if (reason) reason.textContent = msg.reason || '';
  if (board) {
    board.replaceChildren();
    if (winners.length) {
      const cards = winners.map((row, index) => resultPlayerCard(
        row,
        cabinet.length && index === 0 ? 'lord' : cabinet.length ? 'cabinet' : 'win',
      ));
      board.append(resultRow(cards, 'win'));
    }
    if (losers.length) {
      board.append(resultRow(losers.map((row) => resultPlayerCard(row, 'lose')), 'lose'));
    }
  }
  box.dataset.tutorial = roundReturnOrigin === 'tutorial' ? '1' : '';
  const replay = document.getElementById('roundResultReplay');
  if (replay && roundReturnOrigin === 'tutorial') replay.hidden = true;
  box.classList.remove('hidden');
  box.removeAttribute('aria-hidden');
  // 结算界面带 10 秒倒计时：到点服务端结束本局、所有人回到空闲房间
  const seconds = Number(msg.autoReturnSeconds) || 10;
  stopRoundResultCountdown();
  roundResultDeadline = Number(msg.returnAt) || (Number(msg.at) || Date.now()) + seconds * 1000;
  renderRoundResultCountdown();
  roundResultTimer = setInterval(renderRoundResultCountdown, 200);
}

/** 退出本局：先确认，确定后离开；结算中则返回房间 */
function confirmLeaveMatch() {
  document.getElementById('leaveMatchMask')?.remove();
  const mask = document.createElement('div');
  mask.id = 'leaveMatchMask';
  mask.className = 'modal-mask';
  mask.setAttribute('role', 'dialog');
  const card = document.createElement('div');
  card.className = 'modal-card npc-kinship-card';
  const title = document.createElement('h2');
  title.textContent = '退出';
  const text = document.createElement('p');
  text.textContent = lobby.phase === 'result'
    ? '确定退出并返回房间？'
    : me.isHost && lobby.playerCreated
      ? '确定退出本局？房间继续，结算后由胜利方接管。多名胜方时由领主当房主。你可以创建新的房间，本局不能再进入。'
      : '确定退出本局？主动退出后不能再进入本局，只有断线重连或顶号才能进入。';
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = '取消';
  cancel.addEventListener('click', () => mask.remove());
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.className = 'primary';
  ok.textContent = '确定';
  ok.addEventListener('click', () => {
    mask.remove();
    leaveMatch();
  });
  actions.append(cancel, ok);
  card.append(title, text, actions);
  mask.append(card);
  mask.addEventListener('click', (event) => {
    if (event.target === mask) mask.remove();
  });
  (document.getElementById('mobileSafe') || document.body).append(mask);
}

function leaveMatch() {
  if (inGameView() && me.role === 'player') {
    if (lobby.phase === 'result') {
      net.send({ t: 'round-return' });
      return;
    }
    net.send({ t: 'stop' });
    return;
  }
  net.forgetToken();
  location.replace(`${loginBasePath(location.pathname)}?switch=1`);
}

/** 被宗主剥夺附庸身份 / 没有城池：本局禁用操作区里的攻打、势力、任务 */
function applyDeprivedLock() {
  const noCity = me.hasCity === false;
  const locked = Boolean(me.deprived || noCity);
  for (const btn of refs.gameOps ? refs.gameOps.querySelectorAll('.ops-actions button[data-action]') : []) {
    if (btn.dataset.action === 'notice') {
      btn.disabled = false;
      continue;
    }
    btn.disabled = locked;
    if (me.deprived) btn.title = '你已被剥夺附庸身份，本局无法操作';
    else if (noCity) btn.title = '你还没有城池，获得分封领地后恢复操作';
    else btn.removeAttribute('title');
  }
}

/** 总产出：每座城的底数加上该城建筑。服务端已按这个口径下发时直接用；旧数据是和一份底数取较大值。 */
function shownTotalDaily(mine) {
  const reported = mine.totalDaily || {};
  const cities = Array.isArray(mine.cities) ? mine.cities.filter((city) => city && city.isVassal !== true) : [];
  const legacy = cities.length > 0 && cities.every((city) => !city.daily || city.daily.systemFloor !== true);
  if (!legacy) {
    return {
      money: Number(reported.money) || 0,
      food: Number(reported.food) || 0,
    };
  }
  const floor = (lobby.config && lobby.config.minDailyOutput) || {};
  let money = 0;
  let food = 0;
  let builtMoney = 0;
  let builtFood = 0;
  for (const city of cities) {
    const out = shownCityOutput(city);
    const daily = city.daily || {};
    money += out.money;
    food += out.food;
    builtMoney += Number(daily.money) || 0;
    builtFood += Number(daily.food) || 0;
  }
  const oldOwnMoney = Math.max(builtMoney, Number(floor.money) || 0);
  const oldOwnFood = Math.max(builtFood, Number(floor.food) || 0);
  const taxMoney = Math.max(0, (Number(reported.money) || 0) - oldOwnMoney);
  const taxFood = Math.max(0, (Number(reported.food) || 0) - oldOwnFood);
  return { money: money + taxMoney, food: food + taxFood };
}

function rosterVisualKey() {
  return roundRoster.players.map((player) => {
    if (!player) return '';
    const ids = Array.isArray(player.cities) ? player.cities.map((city) => (city && city.id) || '').join(',') : '';
    const lord = player.lord || {};
    return `${player.id}:${player.avatar || ''}:${player.avatarFrame || ''}:${player.badge || ''}:${player.badgeColor || ''}:${player.badgeTextColor || ''}:${lord.avatarUrl || ''}:${lord.name || ''}:${ids}`;
  }).join('|');
}

function rosterRowFor(player, patch) {
  let row = roundRoster.players.find((entry) => entry && entry.id === player.id);
  if (!row && patch) {
    row = { id: player.id, cities: [] };
    roundRoster.players.push(row);
  }
  return row;
}

function replaceCityList(row, cities) {
  row.cities = cities;
  row.city = cities[0] || null;
}

/** 补丁只带变了的城。cityIds 是这份玩家现在的全部城，用来丢掉已经不归他的城。 */
function mergeCityPatch(row, player) {
  if (!Array.isArray(row.cities)) row.cities = [];
  if (Array.isArray(player.cityIds)) {
    const byId = new Map(row.cities.filter((city) => city && city.id).map((city) => [city.id, city]));
    row.cities = player.cityIds.map((id) => byId.get(id) || { id });
  }
  if (Array.isArray(player.cities)) {
    for (const city of player.cities) {
      if (!city || !city.id) continue;
      const index = row.cities.findIndex((item) => item && item.id === city.id);
      if (index >= 0) row.cities[index] = { ...row.cities[index], ...city };
      else row.cities.push(city);
    }
  }
  row.city = row.cities[0] || null;
}

function applyMyResources(players, patch = false) {
  if (!Array.isArray(players)) return;
  const visualBefore = rosterVisualKey();
  const mine = players.find((p) => p.id === me.id) || null;
  // 城池归属可能因分封变化：同步本局玩家列表与自己的城池数组
  for (const p of players) {
    if (!p || !p.id) continue;
    const row = rosterRowFor(p, patch);
    if (!row) continue;
    if (Array.isArray(p.cities) || (patch && Array.isArray(p.cityIds))) {
      if (patch) mergeCityPatch(row, p);
      else replaceCityList(row, p.cities);
    }
    if (p.avatar) row.avatar = p.avatar;
    if ('cityIcon' in p) row.cityIcon = p.cityIcon || '';
    if ('troopIcon' in p) row.troopIcon = typeof p.troopIcon === 'string' ? p.troopIcon : '';
    if ('avatarFrame' in p) row.avatarFrame = p.avatarFrame || '';
    if (p.name) row.name = p.name;
    if (p.color) row.color = p.color;
    if ('badge' in p) row.badge = p.badge || '';
    if ('badgeColor' in p) row.badgeColor = p.badgeColor || '';
    if ('badgeTextColor' in p) row.badgeTextColor = p.badgeTextColor || '';
    if ('badgeKey' in p) row.badgeKey = p.badgeKey || '';
    if (typeof p.online === 'boolean') row.online = p.online;
    if (typeof p.outOfRound === 'boolean') row.outOfRound = p.outOfRound;
    if (p.factionName) row.factionName = p.factionName;
    if (p.factionRootId !== undefined) row.factionRootId = p.factionRootId;
    if (typeof p.deprived === 'boolean') row.deprived = p.deprived;
    // 所有玩家的建筑明细：放火目标弹窗按城筛选可焚毁建筑
    if (p.buildings && typeof p.buildings === 'object') {
      if (patch) {
        row.buildings = row.buildings || { completed: [], pending: [] };
        if (Array.isArray(p.buildings.completed)) row.buildings.completed = p.buildings.completed;
        if (Array.isArray(p.buildings.pending)) row.buildings.pending = p.buildings.pending;
      } else {
        row.buildings = p.buildings;
      }
    }
    if (p.traits && typeof p.traits === 'object') row.traits = p.traits;
    if (p.lord && typeof p.lord === 'object') row.lord = p.lord;
    if (p.resources && typeof p.resources === 'object') {
      row.resources = { ...(row.resources || {}), ...p.resources };
    }
  }
  const mineRow = mine && roundRoster.players.find((entry) => entry && entry.id === mine.id);
  if (!mine) {
    if (rosterVisualKey() !== visualBefore) invalidateStaticMap();
    return;
  }
  if (mineRow && Array.isArray(mineRow.cities)) {
    myCities.list = mineRow.cities;
    me.hasCity = mineRow.cities.length > 0;
  } else if (!patch) {
    const fallback = mineRow && mineRow.city ? [mineRow.city] : [];
    myCities.list = fallback;
    me.hasCity = fallback.length > 0;
  }
  const res = mine.resources;
  if (res) {
    myResources.money = Number(res.money) || 0;
    myResources.food = Number(res.food) || 0;
    myResources.troops = Number(res.troops) || 0;
    myResources.honor = Number(res.honor) || 0;
    if (Number.isFinite(Number(res.premium))) myPremium.value = Math.max(0, Number(res.premium) || 0);
  }
  if (typeof mine.deprived === 'boolean') me.deprived = mine.deprived;
  if (!patch) {
    me.capitalMove = mine.capitalMove && mine.capitalMove.cityId ? mine.capitalMove : null;
  }
  applyDeprivedLock();
  const daily = mine.daily;
  if (daily) {
    myDailyOutput.money = Number(daily.money) || 0;
    myDailyOutput.food = Number(daily.food) || 0;
    myDailyOutput.troops = Number(daily.troops) || 0;
    myDailyOutput.stratagem = Number(daily.stratagem) || 0;
  }
  if (mine.totalDaily) {
    const shown = shownTotalDaily(mine);
    myTotalDailyOutput.money = shown.money;
    myTotalDailyOutput.food = shown.food;
  }
  if (Number.isFinite(Number(mine.buildingCount))) myBuildingCount.value = Number(mine.buildingCount);
  if ('buildBoostUntil' in mine) myBuildBoost.until = Number(mine.buildBoostUntil) || 0;
  if ('recruitBoostUntil' in mine) {
    myRecruitBoost.until = Number(mine.recruitBoostUntil) || 0;
    myRecruitBoost.percent = myRecruitBoost.until > Date.now() + (Number(roundClock.serverOffsetMs) || 0) ? 20 : 0;
  }
  if ('decoys' in mine) myDecoys.count = Math.max(0, Math.round(Number(mine.decoys) || 0));
  if (!patch) {
    // 本局已购数量：商店用它算「购买上限」的剩余额度
    for (const key of Object.keys(myShopPurchased)) delete myShopPurchased[key];
    if (mine.shopPurchased && typeof mine.shopPurchased === 'object') {
      for (const [id, n] of Object.entries(mine.shopPurchased)) myShopPurchased[id] = Number(n) || 0;
    }
    const buildings = mine.buildings || {};
    myBuildings.completed = Array.isArray(buildings.completed) ? buildings.completed : [];
    myBuildings.pending = Array.isArray(buildings.pending) ? buildings.pending : [];
  } else if (mine.buildings && Array.isArray(mine.buildings.completed)) {
    myBuildings.completed = mine.buildings.completed;
  }
  if (rosterVisualKey() !== visualBefore) invalidateStaticMap();
}

/** 商店、建造队列、迁都和元宝只出现在本人的补丁里。 */
function applySelfResources(self) {
  if (!self || typeof self !== 'object') return;
  if (Number.isFinite(Number(self.premium))) myPremium.value = Math.max(0, Number(self.premium) || 0);
  if (self.shopPurchased && typeof self.shopPurchased === 'object') {
    for (const key of Object.keys(myShopPurchased)) delete myShopPurchased[key];
    for (const [id, n] of Object.entries(self.shopPurchased)) myShopPurchased[id] = Number(n) || 0;
  }
  if (self.buildings && typeof self.buildings === 'object') {
    myBuildings.completed = Array.isArray(self.buildings.completed) ? self.buildings.completed : [];
    myBuildings.pending = Array.isArray(self.buildings.pending) ? self.buildings.pending : [];
    const row = roundRoster.players.find((entry) => entry && entry.id === me.id);
    if (row) row.buildings = self.buildings;
  }
  if ('capitalMove' in self) {
    me.capitalMove = self.capitalMove && self.capitalMove.cityId ? self.capitalMove : null;
  }
  if (self.daily) {
    myDailyOutput.money = Number(self.daily.money) || 0;
    myDailyOutput.food = Number(self.daily.food) || 0;
    myDailyOutput.troops = Number(self.daily.troops) || 0;
    myDailyOutput.stratagem = Number(self.daily.stratagem) || 0;
  }
  if (self.totalDaily) {
    const shown = shownTotalDaily({ totalDaily: self.totalDaily, cities: myCities.list });
    myTotalDailyOutput.money = shown.money;
    myTotalDailyOutput.food = shown.food;
  }
  if (Number.isFinite(Number(self.buildingCount))) myBuildingCount.value = Number(self.buildingCount);
  if ('buildBoostUntil' in self) myBuildBoost.until = Number(self.buildBoostUntil) || 0;
  if ('recruitBoostUntil' in self) {
    myRecruitBoost.until = Number(self.recruitBoostUntil) || 0;
    myRecruitBoost.percent = myRecruitBoost.until > Date.now() + (Number(roundClock.serverOffsetMs) || 0) ? 20 : 0;
  }
  if ('decoys' in self) myDecoys.count = Math.max(0, Math.round(Number(self.decoys) || 0));
}

function paintResourceNumbers() {
  renderGameResources();
}

function paintResourceChrome() {
  paintResourceNumbers();
  renderPmTargets();
  if (!inGameView()) renderLobby();
  else if (refs.gamePhase && lobby.phase === 'playing') {
    const modeName = lobby.config && lobby.config.roomModeName ? ` · ${lobby.config.roomModeName}` : '';
    const day = roundClock.day > 0 ? ` · 第 ${roundClock.day} 天` : '';
    refs.gamePhase.textContent = `对局进行中${modeName}${day}`;
  }
}

function applyTroopPatch(msg) {
  const players = Array.isArray(msg && msg.players) ? msg.players : [];
  const mine = players.find((player) => player && player.id === me.id);
  if (mine && Number.isFinite(Number(mine.troops))) myResources.troops = Math.max(0, Number(mine.troops) || 0);
  const cities = Array.isArray(msg && msg.cities) ? msg.cities : [];
  const byId = new Map(cities.map((city) => [city && city.id, city]));
  const touch = (list) => {
    if (!Array.isArray(list)) return;
    for (const city of list) {
      const row = city && byId.get(city.id);
      if (!row) continue;
      if (!city.resources || typeof city.resources !== 'object') city.resources = {};
      city.resources.troops = Math.max(0, Number(row.troops) || 0);
      if (row.infantry !== undefined) city.resources.infantry = Math.max(0, Number(row.infantry) || 0);
      if (row.archer !== undefined) city.resources.archer = Math.max(0, Number(row.archer) || 0);
      if (row.cavalry !== undefined) city.resources.cavalry = Math.max(0, Number(row.cavalry) || 0);
      city.cardTroops = Math.max(0, Number(row.cardTroops) || 0);
      if (row.outsideTroops && typeof row.outsideTroops === 'object') city.outsideTroops = row.outsideTroops;
    }
  };
  touch(myCities.list);
  for (const player of roundRoster.players) touch(player && player.cities);
  schedulePaint(paintResourceNumbers);
  schedulePaint(paintOpenCityPanels);
  schedulePaint(renderTroopPanel);
}

function renderHeadProfile() {
  if (refs.lobbyHeadAvatar) applyAvatar(refs.lobbyHeadAvatar, me);
  if (refs.lobbyHeadName) refs.lobbyHeadName.textContent = me.name || me.id || '—';
}

/** 这次连接是回到已经开始的对局。随后的 game-start 只 toast，不弹城池分配窗。 */
let rejoinIntoRound = false;

function applyLogin(msg) {
  const roleChanged = me.role !== null && me.role !== msg.role;
  rejoinIntoRound = msg.phase === 'playing' && msg.role === 'player' && msg.inGame !== false;
  me.id = msg.id;
  me.uid = msg.uid ?? me.uid;
  me.name = msg.name;
  me.username = msg.username || '';
  me.avatar = msg.avatar || '';
  enforceNicknameLock();
  me.role = msg.role;
  me.seat = msg.seat;
  me.color = msg.color || '';
  me.inGame = msg.role === 'player' && msg.inGame !== false;
  me.isHost = !!msg.isHost;
  lobby.origin = msg.origin || '';
  lobby.roomName = msg.roomName || '';
  lobby.roomCode = msg.roomCode || '';
  renderHeadProfile();
  if (Number.isFinite(Number(msg.premium))) myPremium.value = Math.max(0, Number(msg.premium) || 0);
  if (msg.shop) applyShopSettings(msg.shop);
  if (msg.tradeKinds && typeof msg.tradeKinds === 'object') {
    for (const key of Object.keys(tradeKinds)) tradeKinds[key] = msg.tradeKinds[key] !== false;
  }
  // 进不进对局只认 game-start 推送；不在本局（或房间已回大厅）的身份变更就退回大厅
  if (msg.phase !== 'playing' && msg.phase !== 'result') {
    hideRoundResult();
    closeRoundModals();
    exitGame();
  }
  if (me.inGame === false) {
    hideRoundResult();
    closeRoundModals();
    exitGame();
  }
  renderGameResources();
  if (roleChanged) addChat({ sys: true, text: `身份已变更：${roleLabel()}` });
  if (msg.replaced) addChat({ sys: true, text: '账号已在其他窗口登录，旧会话已断开' });
  if (msg.role === 'player') {
    // 从候补补位成正式玩家：关掉之前的「房间已满」提示，状态回到已连接
    closeRoomFull();
    setStatus('已连接', 'ok');
  }
  syncMatchRoom(msg.phase);
  renderLobby();
  renderMatchLordPlayers();
  renderShopPanel();
}

function applyLobby(msg) {
  lobby.phase = msg.phase;
  lobby.countdown = msg.countdown;
  lobby.round = msg.round;
  lobby.capacity = msg.capacity;
  lobby.config = msg.config || lobby.config;
  if (msg.config && msg.config.shop) applyShopSettings(msg.config.shop);
  lobby.palette = msg.palette || lobby.palette;
  lobby.players = msg.players;
  lobby.online = msg.online;
  lobby.playerCreated = !!msg.playerCreated;
  lobby.hostId = msg.hostId || null;
  lobby.hostName = msg.hostName || '';
  lobby.closedSeats = Array.isArray(msg.closedSeats) ? msg.closedSeats.map((seat) => Number(seat)) : [];
  lobby.pendingInvites = Array.isArray(msg.pendingInvites) ? msg.pendingInvites : [];
  lobby.startManual = !!msg.startManual;
  lobby.roomSettings = msg.roomSettings || null;
  lobby.betaAccess = msg.betaAccess === true;
  lobby.origin = msg.origin || '';
  if (msg.roomCode) lobby.roomCode = msg.roomCode;
  const lordRemain = Math.max(0, Number(msg.matchLordRemainMs) || 0);
  lobby.matchLordUntil = (lobby.origin === 'match' || lobby.origin === 'ranked') && lordRemain
    ? Date.now() + lordRemain
    : 0;

  const mine = cardOf(msg.you);
  if (mine) {
    me.ready = !!mine.ready;
    me.seat = mine.seat;
    me.role = mine.role;
    me.color = mine.color || '';
    me.inGame = mine.role === 'player' && mine.inGame !== false;
    me.isHost = !!mine.isHost;
  }

  // 对局中登录/重连：进不进对局只看有没有收到 game-start 推送；
  // 没收到的人（候补、没准备、对局中才登录）留在大厅，不拿 lobby 里的快照硬进
  if (msg.phase !== 'playing' && msg.phase !== 'result') {
    hideRoundResult();
    closeRoundModals();
    exitGame();
  } else if (!hasEnteredGame() && !isMatchLoading()) {
    setGameMap(null);
  }

  syncMatchRoom(msg.phase);
  renderLobby();
  renderMatchLordPlayers();
}

function syncMatchRoom() {
  if (lobby.origin !== 'match' && lobby.origin !== 'ranked') return;
  revealGameRoom();
}

/** 操作区延迟：沿用 net 已有的 ping/pong，不另发探测。绿 <100ms，黄 <200ms，红为更高或断开。 */
function paintLatency(ms) {
  const el = refs.latencyText;
  if (!el) return;
  const chip = el.closest('.latency-chip');
  if (ms == null || !Number.isFinite(ms)) {
    el.textContent = '--';
    if (chip) delete chip.dataset.tone;
    return;
  }
  el.textContent = `${ms} ms`;
  if (chip) chip.dataset.tone = ms < 100 ? 'ok' : ms < 200 ? 'mid' : 'bad';
}

/** 接线网络事件与账号按钮 */
export function initSession() {
  bindResKindTips();
  bindRewardFlight();
  startDayCountdown();
  net.on('open', () => setStatus('已连接', 'ok'));
  net.on('close', () => {
    setStatus('连接断开，重连中…', 'down');
    if (refs.playerCount) refs.playerCount.textContent = '0 人在线';
    paintLatency(null);
  });
  net.on('error', () => setStatus('连接异常', 'down'));
  net.on('latency', paintLatency);

  // 被顶号：旧凭证已被服务端作废，清掉本机这张后回登录页，重新登录即可把对方顶下线
  net.on('replaced', () => {
    setStatus('账号已在其他窗口登录', 'down');
    refs.readyBtn.disabled = true;
    net.forgetToken();
    location.replace(`${loginBasePath(location.pathname)}?revoked=1`);
  });

  // 被管理员或房主移出房间：停止重连，清空对局画面并回到大厅选房
  net.on('kicked', (msg) => {
    const byHost = !!(msg && msg.reason === 'host-kick');
    setStatus(byHost ? '已被房主移出房间' : '已被移出房间', 'down');
    refs.readyBtn.disabled = true;
    hideRoundResult();
    exitGame();
    renderLobby();
    showRoomPicker(byHost ? '你已被房主移出房间，请重新选择房间' : '你已被管理员移出房间，请重新选择房间');
  });

  let hostRoomNotice = false;

  function showHostRoomNotice(text) {
    if (hostRoomNotice) return;
    hostRoomNotice = true;
    const notice = text || '房主退出房间，房间已被销毁';
    setStatus('房间已解散', 'down');
    refs.readyBtn.disabled = true;
    showRoomDestroyed(() => {
      hostRoomNotice = false;
      hideRoundResult();
      exitGame();
      renderLobby();
      showRoomPicker(notice);
    }, notice);
  }

  // 房主主动退出：留在当前画面，弹出通知，点确定后再回大厅
  net.on('room-destroyed', (msg) => {
    showHostRoomNotice(msg && msg.text);
  });

  // 房间被删除 / 房主离开导致解散：先停在当前画面；管理员销毁时等玩家点「确定」再回大厅
  net.on('roomgone', (msg) => {
    const hostQuit = !!(msg && (msg.reason === 'host-quit' || msg.reason === 'host-timeout'));
    if (hostQuit) {
      showHostRoomNotice(msg.reason === 'host-timeout' ? '房主断线超过1分钟，房间已解散' : '房主退出房间，房间已被销毁');
      return;
    }
    const destroyed = !!(msg && msg.reason === 'room-removed');
    const byHost = !!(msg && msg.reason === 'host-dissolved');
    const settled = !!(msg && msg.reason === 'round-settled');
    setStatus(destroyed ? '房间已被管理员解散' : settled ? '本局结算结束，房间已解散' : '房间已解散', 'down');
    refs.readyBtn.disabled = true;
    if (destroyed) {
      showRoomDestroyed(() => {
        hideRoundResult();
        exitGame();
        renderLobby();
        showRoomPicker('房间已被管理员解散，请重新选择房间');
      });
      return;
    }
    hideRoundResult();
    exitGame();
    renderLobby();
    showRoomPicker(
      settled
        ? '本局结算结束，房间已解散，请重新选择'
        : byHost
          ? '房主已离开，房间已解散，请重新选择'
          : '该房间不存在或已被删除，请重新选择',
    );
  });

  // 房间满员：不再进入候补，直接拒绝并回到选房界面
  net.on('roomfull', (msg) => {
    const overflow = !!(msg && msg.overflow);
    setStatus(overflow ? '已进入候补' : '房间已满', overflow ? 'ok' : 'down');
    addChat({
      sys: true,
      text: overflow ? '座位已满，已进入候补队列。' : '房间已满，本房间没有候补队列，请选择其他房间。',
    });
    showRoomFull(overflow, overflow ? null : () => showRoomPicker('房间已满，请选择其他房间进入'));
  });

  // token 失效（已被顶号换发新凭证）：清掉本机这张，回登录页重新换一个
  net.on('authfail', () => {
    net.forgetToken();
    location.replace(loginBasePath(location.pathname));
  });

  net.on('login', applyLogin);
  net.on('lobby', applyLobby);

  // 后台改了商店价格 / 上架 / 开关：服务端直接推送，运行时生效（对局中也能改）
  net.on('shop', (msg) => {
    if (msg && msg.shop) applyShopSettings(msg.shop);
  });

  // 倒计时指令只发给已准备的玩家：收到就把大厅切成倒计时视图
  net.on('countdown', (msg) => {
    lobby.phase = 'countdown';
    lobby.countdown = Number(msg.seconds) || lobby.countdown;
    renderLobby();
  });

  net.on('tick', (msg) => {
    if (lobby.phase !== 'countdown') return;
    lobby.countdown = Number(msg.countdown) || 0;
    renderLobby();
  });

  // 收到服务端的「进入游戏」推送才进对局（本局玩家开局的广播 / 断线重连的补发）
  net.on('map', (msg) => {
    if (msg && msg.map) {
      setGameMap(msg.map);
      loadTerrainImages();
      loadMatchDecorImages(msg.map, roundRoster.players);
    }
  });
  net.on('game-start', (msg) => {
    if (reconnectExit.active) {
      rejoinIntoRound = false;
      rejoinLoad.pending = false;
      dismissMatchLoad();
      net.send({ t: 'leave-round' });
      return;
    }
    const rejoining = !!msg.rejoin || rejoinIntoRound;
    const continueLoad = rejoinLoad.pending;
    rejoinLoad.pending = false;
    const showLoad = continueLoad || (msg.loading != null ? !!msg.loading : !rejoining);
    clearRoundTasks();
    closeHegemonySolo();
    lobby.phase = msg.phase || 'playing';
    // 本局玩家基础信息（含城池分配）整包收下，聊天区里把分城结果提示一遍
    roundRoster.players = Array.isArray(msg.players) ? msg.players : [];
    myAmbushes.list = [];
    myAmbushes.name = '';
    myAmbushes.effect = '';
    neutralCities.list = Array.isArray(msg.neutralCities) ? msg.neutralCities : [];
    relations.list = Array.isArray(msg.relations) ? msg.relations : [];
    if (msg.vassalCosts) setVassalCosts(msg.vassalCosts);
    if (msg.tradeKinds && typeof msg.tradeKinds === 'object') {
      for (const key of Object.keys(tradeKinds)) tradeKinds[key] = msg.tradeKinds[key] !== false;
    }
    roundClock.day = Number(msg.day) || 1;
    roundClock.dayStartedAt = Number(msg.dayStartedAt) || Date.now();
    roundClock.daySeconds = Number(msg.daySeconds) || 0;
    roundClock.roundStartedAt = Number(msg.startedAt) || 0;
    roundClock.serverOffsetMs = Number(msg.serverNow)
      ? Number(msg.serverNow) - Date.now()
      : 0;
    if (msg.config) lobby.config = msg.config;
    // 当天产出以服务端按城算好的 daily 为准：每座城的底数加建筑产出，再汇总到玩家
    myBuildingCount.value = 0;
    myBuildings.completed = [];
    myBuildings.pending = [];
    myBuildBoost.until = 0;
    myRecruitBoost.until = 0;
    myRecruitBoost.percent = 0;
    myDecoys.count = 0;
    lobby.buildings = Array.isArray(msg.buildings) ? msg.buildings : [];
    if (msg.config && msg.config.shop) applyShopSettings(msg.config.shop);
    applyMyResources(msg.players);
    setGameMap(msg.map || null);
    const reveal = () => {
      loadTerrainImages();
      loadMatchDecorImages(getGameMap(), roundRoster.players);
      enterGame();
      refreshTaskAlerts();
      refreshGameNotices();
      // 分配弹窗只展示开局主城；副城是后续占领的城池，断线重连时也不在弹窗里列出
      const assignedCity = msg.players.find((p) => p && p.id === me.id && (p.homeCity || p.city))?.homeCity
        || msg.players.find((p) => p && p.id === me.id && p.city)?.city
        || myCities.list[0]
        || null;
      rejoinIntoRound = false;
      const myCity = roundRoster.players.find((p) => p.id === me.id && p.city)?.city || null;
      if (rejoining) {
        closeCityAssignment();
        const cityName = assignedCity && (assignedCity.name || assignedCity.id);
        showGameToast(cityName ? `已回到对局，你的主城是「${cityName}」` : '已回到对局');
        pulseCity(myCity);
      } else {
        beginOpeningInputLock();
        showCityAssignment(assignedCity ? [assignedCity] : []);
        // 分配弹窗盖住地图。关掉之后再推近自己的城、拉回全图，并闪高级城池。
        const startTour = () => {
          pulseCity(myCity);
          playOpeningTour(myCity);
        };
        if (document.getElementById('cityAssignmentMask')) {
          const onClosed = () => {
            document.removeEventListener('rts-city-assignment-closed', onClosed);
            if (!inGameView()) return;
            startTour();
          };
          document.addEventListener('rts-city-assignment-closed', onClosed);
        } else {
          startTour();
        }
      }
      const map = msg.map;
      addChat({ sys: true, text: `对局开始${map ? ` · 地图 ${map.name}` : ''}` });
      const pairs = roundRoster.players.filter((p) => p.city).map((p) => `${p.name}→${p.city.name}`);
      if (pairs.length) addChat({ sys: true, text: `城池分配：${pairs.join('，')}` });
      renderLobby();
      renderGameResources();
      renderPlayerPanel();
      renderBuildPanel();
    };
    if (!showLoad) {
      reveal();
      return;
    }
    const mapName = msg.map && msg.map.name ? msg.map.name : '';
    startMatchLoad(roundRoster.players, mapName, {
      waitForOthers: continueLoad ? false : msg.loading !== false,
      readyOthers: continueLoad && msg.loading === false,
      rejoin: continueLoad,
    }).then((ok) => {
      if (ok) reveal();
    });
  });

  // 战后附庸关系变化：更新「我的」面板里的宗主 / 附属列表
  net.on('relations', (msg) => {
    relations.list = Array.isArray(msg && msg.relations) ? msg.relations : [];
    if (msg && msg.vassalCosts) setVassalCosts(msg.vassalCosts);
    renderPlayerPanel();
    if (inGameView()) {
      invalidateStaticMap();
      refreshCityInfoTag();
    }
  });

  // 争霸模式只剩一人：选择继续争霸或登基
  net.on('hegemony-solo', (msg) => {
    if (reconnectExit.active) return;
    showHegemonySolo({
      onContinue: () => net.send({ t: 'hegemony-choice', choice: 'continue' }),
      onEnthrone: () => net.send({ t: 'hegemony-choice', choice: 'enthrone' }),
    });
    if (msg && msg.text) addChat({ sys: true, text: msg.text });
  });

  // 被宗主剥夺：标记本局禁用操作区按钮，并立即把己方钱粮兵显示归 0
  net.on('vassal-deprived', () => {
    me.deprived = true;
    myResources.money = 0;
    myResources.food = 0;
    myResources.troops = 0;
    myCities.list = [];
    me.hasCity = false;
    applyDeprivedLock();
    renderGameResources();
    renderPlayerPanel();
  });

  // 被分封城池：立即恢复操作区，不等下一包 resources 也能看到新城
  net.on('city-granted', (msg) => {
    const city = msg && msg.city;
    if (city && city.id && !myCities.list.some((item) => item && item.id === city.id)) {
      myCities.list = myCities.list.concat([city]);
    }
    me.hasCity = Boolean(myCities.list.length);
    me.deprived = false;
    applyDeprivedLock();
    const row = roundRoster.players.find((item) => item && item.id === me.id);
    if (row) {
      row.cities = myCities.list;
      row.city = myCities.list[0] || null;
    }
    if (inGameView()) renderLobby();
    renderGameResources();
    renderPlayerPanel();
    renderBuildPanel();
  });

  // 服务端确认操作权恢复（分封 / 解除剥夺）
  net.on('ops-unlocked', () => {
    me.deprived = false;
    me.hasCity = Boolean(myCities.list.length) || me.hasCity !== false;
    applyDeprivedLock();
    renderGameResources();
    renderPlayerPanel();
  });

  // 服务端每天结算一次资源，整包广播给局内玩家；这里只认自己的那一份
  net.on('resources', (msg) => {
    roundClock.day = Number(msg.day) || roundClock.day;
    roundClock.dayStartedAt = Number(msg.dayStartedAt) || roundClock.dayStartedAt;
    roundClock.daySeconds = Number(msg.daySeconds) || roundClock.daySeconds;
    // 每次每日结算都按服务端时钟校正，避免断线期间客户端计时漂移
    if (Number(msg.serverNow)) roundClock.serverOffsetMs = Number(msg.serverNow) - Date.now();
    if (Array.isArray(msg.cityShields)) {
      occupationShields.list = msg.cityShields.filter((row) => row && row.cityId);
      scheduleShieldExpiry();
      window.dispatchEvent(new Event('rts:redraw'));
    }
    if (msg.tradeKinds && typeof msg.tradeKinds === 'object') {
      for (const key of Object.keys(tradeKinds)) tradeKinds[key] = msg.tradeKinds[key] !== false;
    }
    if (Array.isArray(msg.removed)) {
      const gone = new Set(msg.removed);
      roundRoster.players = roundRoster.players.filter((player) => player && !gone.has(player.id));
    }
    applyMyResources(msg.players, msg.patch === true);
    if (msg.patch === true && msg.self) applySelfResources(msg.self);
    if (Array.isArray(msg.neutralCities)) neutralCities.list = msg.neutralCities;
    refreshCityInfoTag();
    schedulePaint(paintResourceChrome);
    schedulePaint(paintOpenCityPanels);
  });

  net.on('march-troops', applyTroopPatch);

  net.on('lord-ambushes', (msg) => {
    const rows = Array.isArray(msg && msg.ambushes) ? msg.ambushes : [];
    myAmbushes.list = rows
      .filter((row) => row && Number.isFinite(Number(row.x)) && Number.isFinite(Number(row.y)))
      .map((row) => ({ x: Math.round(Number(row.x)), y: Math.round(Number(row.y)) }));
    myAmbushes.name = msg && msg.name ? String(msg.name) : '愿者上钩';
    myAmbushes.effect = msg && msg.effect ? String(msg.effect) : '';
    window.dispatchEvent(new Event('rts:redraw'));
  });

  // 服务端确认建造开始 / 完成
  net.on('build-started', (msg) => {
    if (msg.text) addChat({ sys: true, text: msg.text });
    renderBuildPanel();
  });
  net.on('build-complete', (msg) => {
    if (msg.text) addChat({ sys: true, text: msg.text });
    renderBuildPanel();
  });
  net.on('build-cancelled', (msg) => {
    if (msg.text) addChat({ sys: true, text: msg.text });
    renderBuildPanel();
  });

  // 元宝：订单提交回执（等服务端落库后返回订单信息）
  net.on('recharge-order-created', (msg) => {
    const order = msg.order || {};
    resolveRechargeOrder();
    if (refs.shopRechargeHint) {
      refs.shopRechargeHint.textContent = `订单 ${order.id || ''} 已提交（${order.amount || 0}），等待管理员确认`;
    }
  });

  // 商品购买：只有服务端确认成功（或明确失败）后才恢复按钮
  net.on('shop-buy-result', (msg) => {
    // 成功时把本局已购数记下来，卡片上的「本局已购 / 购买上限」立即刷新
    if (msg.ok !== false && msg.id && Number.isFinite(Number(msg.purchased))) {
      myShopPurchased[msg.id] = Number(msg.purchased);
      renderShopPanel();
    }
    resolveShopPurchase(msg.id, msg.ok !== false);
  });

  // 元宝：后台通过订单后，服务端把新的余额推给本人；购买商品成功也会推一次余额
  net.on('premium', (msg) => {
    myPremium.value = Math.max(0, Number(msg.premium) || 0);
    if (msg.order && msg.order.amount) addChat({ sys: true, text: `元宝到账 ${msg.order.amount}，当前元宝 ${myPremium.value}` });
    if (msg.text) addChat({ sys: true, text: `${msg.text}，当前元宝 ${myPremium.value}` });
    if (refs.shopRechargeHint) {
      refs.shopRechargeHint.textContent = msg.order && msg.order.amount
        ? `订单 ${msg.order.id || ''} 已通过，到账 ${msg.order.amount}，当前元宝 ${myPremium.value}`
        : `当前元宝 ${myPremium.value}`;
    }
    renderShopPanel();
    renderPlayerPanel();
    renderGameResources();
  });

  // 占领全部最高等级城池后，先在地图顶部正中显示胜利倒计时，结束才进入结算
  net.on('settle-countdown', (msg) => {
    showSettleCountdown(msg || {});
  });

  // 结算：一方独存 / 荣誉达标等胜利条件达成后弹出结算界面，10 秒倒计时后自动结束本局回房
  net.on('round-end', (msg) => {
    closeHegemonySolo();
    hideSettleCountdown();
    rejoinLoad.pending = false;
    dismissMatchLoad();
    showRoundResult(msg || {});
  });

  net.on('replay-ready', (msg) => {
    claimReplay(msg && msg.matchId);
  });

  net.on('hall-return', (msg) => {
    closeHegemonySolo();
    hideSettleCountdown();
    hideRoundResult();
    closeRoundModals();
    exitGame();
    renderLobby();
    if (msg && msg.text) addChat({ sys: true, text: msg.text });
    const idleClosed = !!(msg && msg.text === '房间内长时间无玩家操作，房间已关闭');
    if (msg && msg.resumeParty) {
      holdMatchPartyPage();
      net.leaveRoom();
      lobby.origin = '';
      resumeMatchParty(msg.origin);
      if (idleClosed) showIdleRoomClosed(msg.text);
      return;
    }
    showRoomPicker((msg && msg.text) || '已回到游戏大厅');
    if (idleClosed) showIdleRoomClosed(msg.text);
  });

  // 主动退出本局：房间按胜利条件保留，客户端直接回到最外层游戏大厅
  net.on('round-exit', (msg) => {
    closeHegemonySolo();
    hideSettleCountdown();
    hideRoundResult();
    closeRoundModals();
    exitGame();
    renderLobby();
    abandonMatchPartyView();
    if (msg && msg.text) addChat({ sys: true, text: msg.text });
    showRoomPicker((msg && msg.text) || '已退出本局，已返回游戏大厅');
  });

  const backBtn = document.getElementById('roundResultBack');
  if (backBtn) {
    backBtn.addEventListener('click', () => {
      hideRoundResult();
      net.send({ t: 'round-return' });
    });
  }

  const dayExit = document.getElementById('resDayExit');
  if (dayExit) {
    dayExit.addEventListener('click', () => {
      if (inGameView() && me.role === 'player') confirmLeaveMatch();
      else leaveMatch();
    });
  }
  loadHeadAccount();
}

/** 选房层还没连 WS：先用 token 补一下大厅标题栏的昵称/头像 */
async function loadHeadAccount() {
  if (!net.token) return;
  try {
    const res = await fetch(`/api/account?token=${encodeURIComponent(net.token)}`);
    if (!res.ok) return;
    const data = await res.json();
    if (!data || !data.ok) return;
    me.id = data.id || me.id;
    me.name = data.name || me.name;
    me.avatar = data.avatar || me.avatar;
    renderHeadProfile();
    enforceNicknameLock();
    enforcePasswordLock(data.passwordSet);
  } catch {
    /* 离线/网络异常时保持默认头像 */
  }
}
