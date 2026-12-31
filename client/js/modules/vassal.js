/**
 * 宗主 / 附庸交互：
 * - 「附属」面板：顶部「宗主」区块（宗主名 + 叛乱），下方列出名下附庸的产出、税率，提供调整税率 / 剥夺
 * - 战后「附庸 / 劫掠」选择与税率设置
 * - 附庸收到征调后选择领命 / 抗命
 */

import { net } from '../net.js';
import { RESOURCE_LABELS, paintResourceValues } from '../resourceKinds.js';
import { avatarElement } from './avatar.js';
import { collectMobilizeSources, openConscriptClaim, refreshAttackRoleTabs, showNotice } from './march.js';
import { notifyPanelOpen, onPanelOpen, registerFactionOpener, schedulePaint } from './panelBus.js';
import { isSlitOpen, syncSlit } from './panelMotion.js';
import { marchView, me, myCities, myDecoys, myPremium, myResources, refs, relations, roundClock, roundRoster, territoryOutline, vassalCosts, getGameMap, tileCodeAt, tileIndexOfCode } from './state.js';
import { badgeForPlayer, DEFAULT_BADGE_TEXT } from './factionBadge.js';
import { toLayoutX, toLayoutY } from '../stageScale.js';
import { invalidateStaticMap, setGiftCityFlash } from './view.js';

let mask = null;
let offer = null;
let vassalTab = 'self';
let activeModal = null; // { kind: 'tax'|'deprive'|'order'|'defy'|'offer-tax', error }
let currentOrder = null;
let panelOpen = false;
let refreshTimer = null;
let cabinetApplyUntil = 0;
let cabinetApplyPendingUntil = 0;
const cabinetApplyQueue = [];
let cabinetApplyTimer = null;
const recordView = new Set();
const recordCardHeights = new Map();
let giftPick = null;

function syncGiftFlash() {
  if (!giftPick) {
    setGiftCityFlash([]);
    if (refs.canvas) delete refs.canvas.dataset.giftPick;
    return;
  }
  if (refs.canvas) refs.canvas.dataset.giftPick = '1';
  setGiftCityFlash(lordGiftCities().map((city) => city && city.id), giftPick.cityId);
}

function clearGiftPick() {
  giftPick = null;
  setGiftCityFlash([]);
  if (refs.canvas) delete refs.canvas.dataset.giftPick;
}
let actionPanel = null;

function numberOrZero(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** 附庸税种：后台规则把税率范围拆成「对钱」「对粮」两组，各自独立 */
const TAX_KINDS = [
  { key: 'money', name: '钱', minKey: 'taxMoneyMin', maxKey: 'taxMoneyMax' },
  { key: 'food', name: '粮', minKey: 'taxFoodMin', maxKey: 'taxFoodMax' },
];

function taxSpecOf(kind) {
  return TAX_KINDS.find((item) => item.key === kind) || TAX_KINDS[0];
}

/** 某个税种的附庸税率范围：由后台游戏规则下发，最低不会高于最高 */
function taxRange(kind = 'money') {
  const spec = taxSpecOf(kind);
  const min = Math.max(0, Math.min(100, Math.round(numberOrZero(vassalCosts[spec.minKey]))));
  const max = Math.max(min, Math.min(100, Math.round(numberOrZero(vassalCosts[spec.maxKey]))));
  return { min, max };
}

function taxRangeText(kind = 'money') {
  const { min, max } = taxRange(kind);
  return `${min}–${max}`;
}

function taxInRange(rate, kind = 'money') {
  const { min, max } = taxRange(kind);
  return Number.isFinite(rate) && rate >= min && rate <= max;
}

/** 两个税种的税率文案：「钱 30% / 粮 30%」 */
function taxText(rates) {
  return TAX_KINDS.map((item) => `${item.name} ${numberOrZero(rates && rates[item.key])}%`).join(' / ');
}

/** 把后台给的初始税率压进各自区间 */
function clampRate(value, kind = 'money') {
  const { min, max } = taxRange(kind);
  return Math.min(max, Math.max(min, Math.round(numberOrZero(value))));
}

/** 读取某条关系的两路税率：新格式 taxMoneyRate / taxFoodRate；旧数据只有 taxRate 时两边都用它 */
function rowTaxRates(row) {
  const legacy = row && row.taxRate !== undefined ? numberOrZero(row.taxRate) : 0;
  const moneySrc = row && row.taxMoneyRate !== undefined ? row.taxMoneyRate : legacy;
  const foodSrc = row && row.taxFoodRate !== undefined ? row.taxFoodRate : legacy;
  return { money: clampRate(moneySrc, 'money'), food: clampRate(foodSrc, 'food') };
}

/** 横征暴敛临时税率。技能税率可以超过后台上下限，不走 clamp。 */
function levyTaxRates(row) {
  if (!row || row.cabinet === true || row.levyRate == null) return null;
  const rate = numberOrZero(row.levyRate);
  return { money: rate, food: rate, blink: row.levyBlink === true };
}

function cardTaxRates(row) {
  return levyTaxRates(row) || rowTaxRates(row);
}

/* 附庸事务消耗：五项货币（钱 / 粮 / 兵 / 元宝 / 荣誉），0 = 不消耗该项 */
const COST_NAMES = [
  ['money', '钱'],
  ['food', '粮'],
  ['troops', '兵'],
  ['premium', '元宝'],
  ['honor', '荣誉'],
];

function costParts(cost) {
  if (!cost || typeof cost !== 'object') return [];
  return COST_NAMES.filter(([key]) => numberOrZero(cost[key]) > 0).map(([key, name]) => ({
    key,
    name,
    need: Math.round(numberOrZero(cost[key])),
  }));
}

function costText(cost) {
  const parts = costParts(cost);
  return parts.length ? parts.map((p) => `${p.name} ${p.need}`).join('、') : '免费';
}

/** 动作描述里的支付短语：免费时不要写成「支付 免费」 */
function payDesc(cost) {
  return costParts(cost).length ? `支付 ${costText(cost)}` : '无需消耗资源';
}

/** 确认按钮文案：花钱时带上成本，免费时只说动作 */
function payButton(cost, action) {
  return costParts(cost).length ? `支付 ${costText(cost)} ${action}` : `确认${action}`;
}

function balanceOf(key) {
  if (key === 'premium') return numberOrZero(myPremium.value);
  return numberOrZero(myResources[key]);
}

function canAfford(cost) {
  return costParts(cost).every((p) => balanceOf(p.key) >= p.need);
}

function shortfallText(cost) {
  const lack = costParts(cost)
    .filter((p) => balanceOf(p.key) < p.need)
    .map((p) => `${p.name} 还差 ${p.need - balanceOf(p.key)}`);
  return lack.length ? `资源不足：${lack.join('、')}` : '';
}

/** 当前余额（只列这笔消耗用到的货币） */
function balanceText(cost) {
  const parts = costParts(cost);
  if (!parts.length) return '本次操作不消耗资源。';
  return `当前余额：${parts.map((p) => `${p.name} ${balanceOf(p.key)}`).join('、')}`;
}

/** 钱、粮、兵、荣誉换成图标、数值颜色和资源底。元宝没有这套图，仍写文字。 */
function appendResourceChips(parent, entries) {
  entries.forEach((entry, index) => {
    if (index > 0) parent.append(document.createTextNode('、'));
    const known = !!RESOURCE_LABELS[entry.key];
    const holder = document.createElement('span');
    paintResourceValues(holder, [{
      kind: known ? entry.key : '',
      text: known ? entry.text : `${entry.name} ${entry.text}`,
    }]);
    parent.append(holder);
  });
}

function resourceCostLine(className, lead, cost) {
  const line = document.createElement('p');
  line.className = className;
  line.append(document.createTextNode(lead));
  const parts = costParts(cost);
  if (!parts.length) line.append(document.createTextNode('免费'));
  else appendResourceChips(line, parts.map((part) => ({ key: part.key, name: part.name, text: String(part.need) })));
  return line;
}

function resourcePayHint(cost, afford, doneTail) {
  const line = document.createElement('p');
  line.className = 'attack-hint';
  const parts = costParts(cost);
  if (!parts.length) {
    line.textContent = '本次操作不消耗资源。';
    return line;
  }
  line.append(document.createTextNode('当前余额：'));
  appendResourceChips(line, parts.map((part) => ({
    key: part.key,
    name: part.name,
    text: String(balanceOf(part.key)),
  })));
  if (afford) {
    line.append(document.createTextNode(`，足够支付。${doneTail}`));
    return line;
  }
  const lack = parts.filter((part) => balanceOf(part.key) < part.need);
  line.append(document.createTextNode('；资源不足：'));
  lack.forEach((part, index) => {
    if (index > 0) line.append(document.createTextNode('、'));
    line.append(document.createTextNode('还差 '));
    appendResourceChips(line, [{
      key: part.key,
      name: part.name,
      text: String(part.need - balanceOf(part.key)),
    }]);
  });
  return line;
}

function dismissMask() {
  if (mask) mask.remove();
  mask = null;
  activeModal = null;
}

function closeModal() {
  seizeUi = null;
  stopSeizeClock();
  dismissMask();
  offer = null;
}

/** 攻方主城破提示还在时记下。窗口被拿掉且没有提交选择，就按默认税率收为附庸。 */
const attackerBreak = { id: '', sent: false, money: 30, food: 30 };
const closedDefenderBreaks = new Set();

function rememberAttackerBreak(msg) {
  if (!msg || msg.canVassal === false || msg.role === 'defender' || msg.t === 'vassal-defender-wait') {
    attackerBreak.id = '';
    attackerBreak.sent = false;
    return;
  }
  attackerBreak.id = String(msg.offerId || '');
  attackerBreak.sent = false;
  const money = Math.round(Number(msg.defaultTaxMoneyRate));
  const food = Math.round(Number(msg.defaultTaxFoodRate));
  attackerBreak.money = Number.isFinite(money) ? money : 30;
  attackerBreak.food = Number.isFinite(food) ? food : 30;
}

function markAttackerBreakSent() {
  attackerBreak.sent = true;
}

function attackerBreakRemoved() {
  if (!attackerBreak.id || attackerBreak.sent) return;
  if (document.getElementById('vassalMask')) return;
  attackerBreak.sent = true;
  net.send({
    t: 'vassal-choice',
    offerId: attackerBreak.id,
    action: 'vassal',
    dismissed: true,
    taxMoneyRate: attackerBreak.money,
    taxFoodRate: attackerBreak.food,
  });
}

const OFFER_MODAL_KINDS = new Set(['offer', 'offer-tax', 'loot-npcs', 'defender-wait']);
let offerClock = null;
let seizeClock = null;
let seizeDeadline = 0;
let seizeUi = null;

function stopSeizeClock() {
  if (seizeClock) clearInterval(seizeClock);
  seizeClock = null;
}

function serverWallNow() {
  return Date.now() + (Number(roundClock.serverOffsetMs) || 0);
}

function offerSecondsLeft(until) {
  const deadline = Number(until);
  if (!Number.isFinite(deadline) || deadline <= 0) return null;
  return Math.max(0, Math.ceil((deadline - serverWallNow()) / 1000));
}

function stopOfferClock() {
  if (offerClock) clearInterval(offerClock);
  offerClock = null;
}

/** 城破提示标题栏上的剩余秒数。到 0 关闭城破提示和设置留守兵数；占领或附庸由服务端执行。 */
function startOfferClock(msg) {
  stopOfferClock();
  if (!msg) return;
  const deadline = Number(msg.expiresAt);
  if (!Number.isFinite(deadline) || deadline <= 0) return;
  const tick = () => {
    const left = Math.max(0, Math.ceil((deadline - serverWallNow()) / 1000));
    const wait = document.querySelector('#vassalMask [data-choice-wait]');
    if (wait) wait.textContent = String(left);
    if (left <= 0) {
      stopOfferClock();
      const kind = activeModal && activeModal.kind;
      if (kind && (OFFER_MODAL_KINDS.has(kind) || kind === 'seize-garrison' || kind === 'loot-npcs')) {
        closeModal();
      }
    }
  };
  tick();
  offerClock = setInterval(tick, 250);
}

function modalHost() {
  return document.getElementById('mobileSafe') || document.body;
}

function buildMask() {
  const el = document.createElement('div');
  el.id = 'vassalMask';
  el.className = 'modal-mask';
  return el;
}

function setModalError(text) {
  if (!activeModal || !activeModal.error) return;
  activeModal.error.textContent = text || '';
  activeModal.error.classList.toggle('hidden', !text);
}

function appendModal(el, card, kind, errorEl) {
  mask = el;
  activeModal = { kind, error: errorEl || null };
}

/* ----------------------------- 附属面板 ----------------------------- */

function requestVassalRefresh() {
  if (refreshTimer) return;
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    if (panelOpen) net.send({ t: 'vassal-refresh' });
  }, 400);
}

function recordNumber(record, key) {
  const n = Math.round(Number(record && record[key]) || 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function recordCell(label, value, wide) {
  const cell = document.createElement('div');
  cell.className = wide ? 'vassal-record-cell is-wide' : 'vassal-record-cell';
  const name = document.createElement('span');
  name.textContent = label;
  const main = document.createElement('b');
  main.textContent = value;
  cell.append(name, main);
  return cell;
}

function resourceText(record, moneyKey, foodKey, troopKey) {
  return `钱 ${recordNumber(record, moneyKey)} · 粮 ${recordNumber(record, foodKey)} · 兵 ${recordNumber(record, troopKey)}`;
}

function rosterPlayer(publicId) {
  const id = String(publicId || '');
  if (!id) return null;
  return (roundRoster.players || []).find((item) => item && String(item.id) === id) || null;
}

function sovereignName(publicId) {
  const player = rosterPlayer(publicId);
  const name = player && player.lord && player.lord.name
    ? player.lord.name
    : (player && player.lordName) || '';
  return name ? `主公 · ${name}` : '主公 · 未选';
}

function personOf(publicId, fallbackName, fallbackAvatar) {
  const player = rosterPlayer(publicId);
  return {
    id: publicId,
    name: (player && player.name) || fallbackName || publicId || '玩家',
    avatar: (player && player.avatar) || fallbackAvatar || '',
    color: (player && player.color) || memberCityColor(publicId) || '',
    badgeColor: player && player.badgeColor,
  };
}

function buildIdentity(publicId, fallbackName, fallbackAvatar, titleText, online) {
  const person = personOf(publicId, fallbackName, fallbackAvatar);
  const head = document.createElement('div');
  head.className = 'vassal-identity';
  const copy = document.createElement('div');
  copy.className = 'vassal-identity-copy';
  const title = document.createElement('div');
  title.className = 'vassal-identity-title';
  const name = document.createElement('strong');
  name.className = 'vassal-identity-name';
  name.textContent = titleText || person.name;
  title.append(name);
  if (online === true || online === false) {
    const badge = document.createElement('span');
    badge.className = online ? 'vassal-status is-online' : 'vassal-status is-offline';
    badge.textContent = online ? '在线' : '离线';
    title.append(badge);
  }
  const meta = document.createElement('span');
  meta.className = 'vassal-identity-meta';
  meta.textContent = sovereignName(publicId);
  copy.append(title, meta);
  head.append(avatarElement(person, 'vassal-avatar'), copy);
  return head;
}

function infoGrid() {
  const grid = document.createElement('div');
  grid.className = 'vassal-info-grid';
  return grid;
}

function appendTaxPair(grid, row) {
  const rates = cardTaxRates(row);
  const flash = !!(levyTaxRates(row) && levyTaxRates(row).blink);
  const klass = flash ? 'is-tax is-flash' : 'is-tax';
  appendInfo(grid, '钱税', `${rates.money}%`, klass);
  appendInfo(grid, '粮税', `${rates.food}%`, klass);
}

function appendInfo(grid, label, value, className) {
  const cell = document.createElement('div');
  cell.className = className ? `vassal-info-card ${className}` : 'vassal-info-card';
  const name = document.createElement('span');
  name.textContent = label;
  const main = document.createElement('b');
  main.textContent = value;
  cell.append(name, main);
  grid.append(cell);
  return cell;
}

function buildRecordCard(row) {
  const li = document.createElement('li');
  li.className = row.cabinet ? 'vassal-card is-cabinet is-record' : 'vassal-card is-record';
  const savedHeight = recordCardHeights.get(row.vassalId);
  if (savedHeight) li.style.height = `${savedHeight}px`;
  const bar = document.createElement('div');
  bar.className = 'vassal-identity-bar';
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'vassal-record-back';
  back.textContent = '返回';
  back.addEventListener('click', () => {
    recordView.delete(row.vassalId);
    li.replaceWith(row.cabinet ? buildCabinetCard(row) : buildVassalCard(row));
  });
  bar.append(buildIdentity(row.vassalId, row.vassalName, row.vassalAvatar), back);

  const grid = document.createElement('div');
  grid.className = 'vassal-record-grid';
  const rec = row.record || {};
  grid.append(
    recordCell('驰援', `${recordNumber(rec, 'reliefCount')} 次 · 派兵 ${recordNumber(rec, 'reliefTroops')}`),
    recordCell('征召领命', `${recordNumber(rec, 'obeyCount')} 次 · 派兵 ${recordNumber(rec, 'obeyTroops')}`),
    recordCell('抗命', `${recordNumber(rec, 'defyCount')} 次`),
    recordCell('叛乱', `${recordNumber(rec, 'rebelCount')} 次`),
    recordCell('给己方势力', resourceText(rec, 'giveMoney', 'giveFood', 'giveTroops'), true),
    recordCell('非己方交易', resourceText(rec, 'tradeMoney', 'tradeFood', 'tradeTroops'), true),
  );
  li.append(bar, grid);
  return li;
}

function rosterActionButton(label, className) {
  const button = document.createElement('button');
  button.type = 'button';
  if (className) button.className = className;
  const name = document.createElement('span');
  name.textContent = label;
  button.append(name);
  return button;
}

function buildRecordButton(row, li) {
  const button = rosterActionButton('记录');
  button.addEventListener('click', () => {
    recordCardHeights.set(row.vassalId, li.offsetHeight);
    recordView.add(row.vassalId);
    li.replaceWith(buildRecordCard(row));
  });
  return button;
}

function buildRosterStats(row) {
  const cabinet = row.cabinet === true;
  const line = document.createElement('div');
  line.className = 'vassal-stat-row';
  const cell = (label, value, tax, flash, kind) => {
    const item = document.createElement('div');
    item.className = tax ? 'vassal-stat is-tax' : 'vassal-stat';
    const name = document.createElement('span');
    const main = document.createElement('b');
    if (kind && RESOURCE_LABELS[kind]) {
      name.className = `res-kind-icon ${kind}`;
      name.setAttribute('role', 'img');
      name.setAttribute('aria-label', RESOURCE_LABELS[kind]);
      main.classList.add('res-value', kind);
    } else {
      name.textContent = label;
    }
    main.textContent = value;
    if (flash) main.classList.add('is-flash');
    item.append(name, main);
    line.append(item);
  };
  const shown = cardTaxRates(row);
  const flash = !cabinet && !!(levyTaxRates(row) && levyTaxRates(row).blink);
  cell('主城', row.cityName || '无');
  cell('钱', String(numberOrZero(row.money)), false, false, 'money');
  cell('粮', String(numberOrZero(row.food)), false, false, 'food');
  cell('兵', String(numberOrZero(row.troops)), false, false, 'troops');
  cell('钱税', cabinet ? '0%' : `${shown.money}%`, true, flash);
  cell('粮税', cabinet ? '0%' : `${shown.food}%`, true, flash);
  return line;
}

function buildVassalCard(row) {
  if (actionPanel && actionPanel.key === `roster:${row.vassalId}`) return buildActionCard(row);
  if (giftPick && giftPick.key === `roster:${row.vassalId}`) return buildGiftCard('roster', row);
  if (recordView.has(row.vassalId)) return buildRecordCard(row);
  const li = document.createElement('li');
  li.className = 'vassal-card';
  paintRosterCard(li, memberCityColor(row.vassalId));

  const actions = document.createElement('div');
  actions.className = 'vassal-actions is-inline';

  const taxBtn = rosterActionButton('税率');
  if (row.cabinet) {
    taxBtn.disabled = true;
    taxBtn.title = '内阁成员税收为 0';
  }
  taxBtn.addEventListener('click', () => openActionPanel('tax', row, li.offsetHeight));

  const depriveBtn = rosterActionButton('剥夺', 'vassal-danger');
  depriveBtn.addEventListener('click', () => openActionPanel('deprive', row, li.offsetHeight));

  const cabinetBtn = rosterActionButton('内阁');
  const cabinetBlock = selfHasLord()
    ? '你已有领主，不能再设内阁'
    : playerIsLordOfOthers(row.vassalId)
      ? '对方已是领主，不能成为内阁'
      : '';
  if (cabinetBlock) {
    cabinetBtn.disabled = true;
    cabinetBtn.title = cabinetBlock;
  } else {
    cabinetBtn.addEventListener('click', () => openActionPanel('cabinet', row, li.offsetHeight));
  }

  const giftBtn = rosterActionButton('赠送');
  giftBtn.addEventListener('click', () => openGiftPick('roster', row, li.offsetHeight));

  actions.append(taxBtn, depriveBtn, cabinetBtn, giftBtn, buildRecordButton(row, li));
  li.append(buildIdentity(row.vassalId, row.vassalName, row.vassalAvatar, '', row.online), buildRosterStats(row), actions);
  return li;
}

function openActionPanel(mode, row, height) {
  clearGiftPick();
  recordView.delete(row.vassalId);
  const rates = rowTaxRates(row);
  actionPanel = {
    key: `roster:${row.vassalId}`,
    mode,
    height,
    error: '',
    money: String(rates.money),
    food: String(rates.food),
  };
  renderVassalPanel();
}

function actionBackButton() {
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'vassal-record-back';
  back.textContent = '返回';
  back.addEventListener('click', () => {
    actionPanel = null;
    renderVassalPanel();
  });
  return back;
}

function actionConfirmButton(label, onClick, danger) {
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.className = danger ? 'vassal-gift-confirm vassal-danger' : 'vassal-gift-confirm';
  confirm.textContent = label;
  confirm.addEventListener('click', () => {
    confirm.disabled = true;
    onClick();
  });
  return confirm;
}

function buildActionCard(row) {
  const li = document.createElement('li');
  li.className = row.cabinet ? 'vassal-card is-cabinet is-action' : 'vassal-card is-action';
  paintRosterCard(li, memberCityColor(row.vassalId));
  if (actionPanel && actionPanel.height) li.style.height = `${actionPanel.height}px`;

  const bar = document.createElement('div');
  bar.className = 'vassal-identity-bar';
  bar.append(buildIdentity(row.vassalId, row.vassalName, row.vassalAvatar, '', row.online), actionBackButton());

  const body = document.createElement('div');
  body.className = 'vassal-action-body';
  const mode = actionPanel && actionPanel.mode;
  if (mode === 'tax') {
    const form = document.createElement('div');
    form.className = 'vassal-action-form';
    const field = (kind, key, labelText) => {
      const label = document.createElement('label');
      label.textContent = labelText;
      const input = document.createElement('input');
      input.type = 'number';
      const range = taxRange(kind);
      input.min = String(range.min);
      input.max = String(range.max);
      input.step = '1';
      input.value = actionPanel[key];
      input.addEventListener('input', () => {
        actionPanel[key] = input.value;
      });
      label.append(input);
      form.append(label);
      return input;
    };
    const moneyInput = field('money', 'money', '钱');
    const foodInput = field('food', 'food', '粮');
    const confirm = actionConfirmButton('确定', () => {
      const moneyRate = Math.round(Number(moneyInput.value));
      const foodRate = Math.round(Number(foodInput.value));
      if (!taxInRange(moneyRate, 'money') || !taxInRange(foodRate, 'food')) {
        actionPanel.error = `税率需在钱 ${taxRangeText('money')}%、粮 ${taxRangeText('food')}%`;
        renderVassalPanel();
        return;
      }
      net.send({ t: 'vassal-tax', vassalId: row.vassalId, taxMoneyRate: moneyRate, taxFoodRate: foodRate });
    });
    body.append(form, confirm);
  } else if (mode === 'deprive') {
    const cost = vassalCosts.depriveCost;
    const afford = canAfford(cost);
    const hint = document.createElement('p');
    hint.className = 'vassal-gift-hint';
    hint.textContent = `${payDesc(cost)}。${balanceText(cost)}`;
    const confirm = actionConfirmButton('确定', () => {
      net.send({ t: 'vassal-deprive', vassalId: row.vassalId });
    }, true);
    confirm.disabled = !afford;
    body.append(hint, confirm);
  } else {
    const cabinetMax = Math.max(0, Math.round(Number(vassalCosts.cabinetMax) || 0));
    const cabinetCount = (relations.list || []).filter((item) => item && item.lordId === me.id && item.cabinet).length;
    const hint = document.createElement('p');
    hint.className = 'vassal-gift-hint';
    if (row.cabinet) {
      hint.textContent = '不能单独撤销这名内阁。到内阁页点「解散内阁」，会一次性解除全部内阁成员的关系。';
      body.append(hint);
    } else {
      hint.textContent = `设置为内阁后不能单独撤销。税收变为 0。当前 ${cabinetCount}/${cabinetMax} 人。领主可在内阁页解散全部内阁。`;
      const confirm = actionConfirmButton('确定', () => {
        net.send({ t: 'vassal-cabinet', vassalId: row.vassalId });
      });
      body.append(hint, confirm);
    }
  }
  if (actionPanel && actionPanel.error) {
    const error = document.createElement('p');
    error.className = 'vassal-gift-error';
    error.textContent = actionPanel.error;
    body.append(error);
  }
  li.append(bar, body);
  return li;
}

function cabinetPlayerCities(row) {
  const player = (roundRoster.players || []).find((item) => item && item.id === row.vassalId);
  if (player && Array.isArray(player.cities) && player.cities.length) return player.cities;
  if (player && player.city) return [player.city];
  if (row.cityName) return [{ id: row.cityId || '', name: row.cityName, color: '', isMain: true }];
  return [];
}

/** 内阁页只展示该成员自己的主城 */
function cabinetMainCity(row) {
  const owned = cabinetPlayerCities(row);
  if (!owned.length) return null;
  return owned.find((city) => city && city.isMain === true) || owned[0];
}

/** 领主可以赠出的城：自己的副城。主城留在领主名下。 */
function lordGiftCities() {
  const row = (roundRoster.players || []).find((item) => item && item.id === me.id);
  const list = Array.isArray(myCities.list) && myCities.list.length
    ? myCities.list
    : row && Array.isArray(row.cities) && row.cities.length
      ? row.cities
      : [];
  if (list.length < 2) return [];
  const main = list.find((city) => city && city.isMain === true) || list[0];
  const mainId = main && main.id;
  return list.filter((city) => city && city.id && city.id !== mainId);
}

/** 内阁页用和附庸列表相同的卡片，并列出该玩家当前城池。 */
function buildCabinetCard(row) {
  if (giftPick && giftPick.key === `roster:${row.vassalId}`) return buildGiftCard('roster', row);
  if (recordView.has(row.vassalId)) return buildRecordCard(row);
  const li = document.createElement('li');
  li.className = 'vassal-card is-cabinet';
  paintRosterCard(li, memberCityColor(row.vassalId));

  const actions = document.createElement('div');
  actions.className = 'vassal-actions is-inline';
  const gift = rosterActionButton('赠送');
  gift.addEventListener('click', () => openGiftPick('roster', row, li.offsetHeight));
  actions.append(gift, buildRecordButton(row, li));
  li.append(buildIdentity(row.vassalId, row.vassalName, row.vassalAvatar, '', row.online), buildRosterStats(row), actions);
  return li;
}

function rebelCostFor(row) {
  if (row && row.rebelCost && typeof row.rebelCost === 'object') return row.rebelCost;
  if (row && row.cabinet === true) return vassalCosts.cabinetRebelCost || vassalCosts.rebelCost;
  return vassalCosts.rebelCost;
}

function rebelPriceTable(kind) {
  const cabinet = kind === 'cabinet';
  return {
    max: cabinet ? vassalCosts.cabinetRebelPriceMax : vassalCosts.rebelPriceMax,
    level: cabinet ? vassalCosts.rebelPrice.cabinet : vassalCosts.rebelPrice.vassal,
    levels: cabinet ? vassalCosts.cabinetRebelPriceLevels : vassalCosts.rebelPriceLevels,
    base: cabinet ? vassalCosts.cabinetRebelCost : vassalCosts.rebelCost,
  };
}

function rebelPriceIndexed(table) {
  return Array.isArray(table.levels) && table.levels.length > table.max;
}

function rebelCostAt(kind, level) {
  const table = rebelPriceTable(kind);
  const lv = Math.max(0, Math.min(table.max, Math.round(Number(level) || 0)));
  const rows = Array.isArray(table.levels) ? table.levels : [];
  if (rebelPriceIndexed(table)) {
    const row = rows[lv];
    return row && row.rebel ? row.rebel : table.base;
  }
  if (lv <= 0) return table.base;
  const row = rows[lv - 1];
  return row && row.rebel ? row.rebel : table.base;
}

function nextRebelPriceRow(table) {
  const rows = Array.isArray(table.levels) ? table.levels : [];
  if (rebelPriceIndexed(table)) return rows[table.level + 1] || {};
  return rows[table.level] || {};
}

function paintMemberDock(lordRow) {
  const apply = refs.vassalApplyBtn;
  const rebel = refs.vassalRebelBtn;
  const member = !!lordRow;
  if (apply) {
    apply.hidden = !member || lordRow.cabinet === true;
    if (!apply.hidden) paintCabinetApplyButton(apply);
  }
  if (rebel) {
    rebel.hidden = !member;
    if (member) {
      const rebelLabel = lordRow.cabinet ? '内阁叛乱' : '叛乱';
      rebel.textContent = `${rebelLabel}（${costText(rebelCostFor(lordRow))}）`;
    }
  }
}

function paintRaiseButtons(memberView) {
  const vassalBtn = refs.raiseVassalRebelBtn;
  const cabinetBtn = refs.raiseCabinetRebelBtn;
  const paint = (btn, kind, visible) => {
    if (!btn) return;
    btn.hidden = !visible;
    if (!visible) return;
    const table = rebelPriceTable(kind);
    const capped = table.level >= table.max;
    btn.disabled = table.max <= 0 || capped;
    btn.title = table.max <= 0
      ? '管理后台没有开放这一级提升'
      : capped
        ? `已经是 ${table.max} 级`
        : `当前 ${table.level} 级，最高 ${table.max} 级`;
  };
  paint(vassalBtn, 'vassal', !memberView && vassalTab === 'vassals');
  paint(cabinetBtn, 'cabinet', !memberView && vassalTab === 'cabinet');
  paintDisbandCabinet(memberView);
}

function paintDisbandCabinet(memberView) {
  const btn = refs.disbandCabinetBtn;
  if (!btn) return;
  const count = (relations.list || []).filter((row) => row && row.lordId === me.id && row.cabinet === true).length;
  const visible = !memberView && vassalTab === 'cabinet';
  btn.hidden = !visible;
  if (!visible) return;
  btn.disabled = count <= 0;
  btn.title = count <= 0 ? '还没有内阁' : `解散全部 ${count} 名内阁，他们将脱离附庸关系`;
}

/** 内阁成员自己看到的卡片：当前玩家已是领主的内阁 */
function buildOwnCabinetCard(row) {
  const li = document.createElement('li');
  li.className = 'vassal-card is-cabinet is-span';
  const facts = infoGrid();
  appendInfo(facts, '领主', row.lordName || row.lordId || '宗主', 'is-span-2');
  appendInfo(facts, '税收', '0', 'is-tax');
  appendInfo(facts, '说明', '你是领主的内阁。钱和粮不再上缴，领主获胜时你一并视为胜利。可以和领主、其他内阁成员互相赠送副城。', 'is-wide is-note');
  li.append(buildIdentity(me.id, me.name, me.avatar), facts);
  return li;
}

function normalizeVassalTab(tab) {
  if (tab === 'self' || tab === 'cabinet' || tab === 'vassals' || tab === 'diplomacy' || tab === 'badge') return tab;
  return 'self';
}

function myRosterRow() {
  const players = Array.isArray(roundRoster.players) ? roundRoster.players : [];
  return players.find((row) => row && String(row.id) === String(me.id)) || null;
}

function canEditFactionBadge() {
  const row = (relations.list || []).find((item) => item && String(item.vassalId) === String(me.id));
  return !row;
}

let factionBadgeHold = null;

function cleanFactionBadgeText(raw) {
  return Array.from(String(raw || '').replace(/\s+/g, '')).slice(0, 2).join('');
}

function factionBadgeEchoed(row, current, hold) {
  if (!row || !hold) return false;
  const textOk = hold.text
    ? row.badgeKey === 'custom' && String(row.badge || '') === hold.text
    : row.badgeKey !== 'custom';
  const colorOk = !hold.color || String(current.color || '').toLowerCase() === hold.color;
  const textColorOk = String(current.textColor || '').toLowerCase() === (hold.textColor || DEFAULT_BADGE_TEXT);
  return textOk && colorOk && textColorOk;
}

function paintFactionBadgeForm() {
  const preview = document.getElementById('factionBadgePreview');
  const colorInput = document.getElementById('factionBadgeColor');
  const textInput = document.getElementById('factionBadgeText');
  const textColorInput = document.getElementById('factionBadgeTextColor');
  const save = document.getElementById('factionBadgeSave');
  const reset = document.getElementById('factionBadgeReset');
  const hint = document.getElementById('factionBadgeHint');
  if (!preview) return;
  const allowed = canEditFactionBadge();
  const row = myRosterRow();
  const current = badgeForPlayer(row || { id: me.id, color: me.color, badge: me.badge, badgeColor: me.badgeColor, badgeTextColor: me.badgeTextColor });
  if (factionBadgeHold && factionBadgeEchoed(row, current, factionBadgeHold)) factionBadgeHold = null;
  const hold = factionBadgeHold;
  const editing = document.activeElement === textInput || document.activeElement === colorInput || document.activeElement === textColorInput;
  if (!editing && !hold) {
    if (colorInput && /^#[0-9a-f]{6}$/i.test(current.color || '')) colorInput.value = current.color;
    if (textInput) textInput.value = row && row.badgeKey === 'custom' ? String(row.badge || '') : '';
    if (textColorInput) textColorInput.value = current.textColor || DEFAULT_BADGE_TEXT;
  } else if (!editing && hold) {
    if (textInput) textInput.value = hold.text;
    if (colorInput && hold.color) colorInput.value = hold.color;
    if (textColorInput) textColorInput.value = hold.textColor || DEFAULT_BADGE_TEXT;
  }
  const typed = textInput ? cleanFactionBadgeText(textInput.value) : '';
  preview.textContent = typed || current.glyph || '★';
  preview.style.setProperty('--badge-color', (colorInput && colorInput.value) || current.color || '#7f8b93');
  preview.style.setProperty('--badge-text', (textColorInput && textColorInput.value) || current.textColor || DEFAULT_BADGE_TEXT);
  preview.style.fontSize = preview.textContent.length > 1 ? '16px' : '22px';
  for (const el of [colorInput, textInput, textColorInput, save, reset]) {
    if (el) el.disabled = !allowed;
  }
  if (hint) hint.hidden = allowed;
}

function sendFactionBadge(text, color, textColor) {
  if (!canEditFactionBadge()) return;
  const clean = cleanFactionBadgeText(text);
  const hex = /^#[0-9a-f]{6}$/i.test(String(color || '').trim()) ? String(color).trim().toLowerCase() : '';
  const textHex = /^#[0-9a-f]{6}$/i.test(String(textColor || '').trim()) ? String(textColor).trim().toLowerCase() : '';
  factionBadgeHold = { text: clean, color: hex, textColor: textHex };
  net.send({ t: 'faction-badge-set', text: clean, color: hex, textColor: textHex });
  paintFactionBadgeForm();
}

function syncProfileButton() {
  const on = panelOpen && vassalTab === 'self';
  if (!refs.opsProfile) return;
  refs.opsProfile.classList.toggle('active', on);
  refs.opsProfile.setAttribute('aria-expanded', String(on));
}

/** 势力面板打开且停在附庸或内阁时，地图只留这一组玩家的城池内轮廓，并改成领主主城颜色。 */
function syncTerritoryOutline() {
  const relationTab = vassalTab === 'vassals' || vassalTab === 'cabinet';
  if (!panelOpen || !relationTab) {
    if (!territoryOutline.active) return;
    territoryOutline.active = false;
    territoryOutline.lordId = '';
    territoryOutline.memberIds = '';
    territoryOutline.unify = false;
    invalidateStaticMap();
    return;
  }
  const allRows = relations.list || [];
  const myRow = allRows.find((row) => row && row.vassalId === me.id) || null;
  const lordId = myRow ? String(myRow.lordId || '') : String(me.id || '');
  const cabinet = myRow ? myRow.cabinet === true : vassalTab === 'cabinet';
  const ids = new Set();
  if (lordId) ids.add(lordId);
  for (const row of allRows) {
    if (!row || String(row.lordId || '') !== lordId || !row.vassalId) continue;
    if (cabinet ? row.cabinet === true : row.cabinet !== true) ids.add(String(row.vassalId));
  }
  const memberIds = [...ids].sort().join(',');
  if (
    territoryOutline.active
    && territoryOutline.lordId === lordId
    && territoryOutline.memberIds === memberIds
    && territoryOutline.unify === true
  ) return;
  territoryOutline.active = true;
  territoryOutline.lordId = lordId;
  territoryOutline.memberIds = memberIds;
  territoryOutline.unify = true;
  invalidateStaticMap();
}

function showVassalTab(tab) {
  vassalTab = normalizeVassalTab(tab);
  const lordRow = (relations.list || []).find((row) => row && row.vassalId === me.id) || null;
  const memberView = !!lordRow;
  const showMembers = !!lordRow && (
    (vassalTab === 'vassals' && lordRow.cabinet !== true)
    || (vassalTab === 'cabinet' && lordRow.cabinet === true)
  );
  const buttons = [
    ['diplomacy', refs.vassalTabDiplomacyBtn],
    ['vassals', refs.vassalTabVassalsBtn],
    ['cabinet', refs.vassalTabCabinetBtn],
    ['self', refs.vassalTabSelfBtn],
    ['badge', refs.vassalTabBadgeBtn],
  ];
  for (const [name, btn] of buttons) {
    if (!btn) continue;
    const on = vassalTab === name;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-selected', String(on));
  }
  const cityPane = document.getElementById('mineCitySection');
  const mineWasHidden = !refs.minePanel || refs.minePanel.classList.contains('hidden');
  const cityWasOpen = vassalTab !== 'self'
    && cityPane
    && !cityPane.hidden
    && refs.minePanel
    && !refs.minePanel.classList.contains('hidden');
  if (cityWasOpen) document.dispatchEvent(new CustomEvent('rts-city-tab-hide'));
  if (refs.vassalTabs) refs.vassalTabs.classList.remove('hidden');
  if (refs.vassalTabDiplomacy) refs.vassalTabDiplomacy.classList.toggle('hidden', vassalTab !== 'diplomacy');
  if (refs.vassalTabVassals) refs.vassalTabVassals.classList.toggle('hidden', vassalTab !== 'vassals' || showMembers);
  if (refs.vassalTabCabinet) refs.vassalTabCabinet.classList.toggle('hidden', vassalTab !== 'cabinet' || showMembers);
  if (refs.minePanel) refs.minePanel.classList.toggle('hidden', vassalTab !== 'self');
  if (refs.vassalTabBadge) refs.vassalTabBadge.classList.toggle('hidden', vassalTab !== 'badge');
  if (vassalTab === 'badge') paintFactionBadgeForm();
  if (refs.vassalMemberSection) refs.vassalMemberSection.classList.toggle('hidden', !showMembers);
  const relationTab = vassalTab === 'vassals' || vassalTab === 'cabinet';
  if (refs.vassalCostSection) refs.vassalCostSection.classList.toggle('hidden', !memberView || !relationTab);
  if (refs.vassalDock) refs.vassalDock.classList.toggle('hidden', !memberView || vassalTab !== 'cabinet');
  paintRaiseButtons(memberView);
  syncProfileButton();
  syncTerritoryOutline();
  if (vassalTab === 'diplomacy') document.dispatchEvent(new CustomEvent('rts-diplomacy-tab'));
  if (vassalTab === 'self') {
    document.dispatchEvent(new CustomEvent('rts-self-tab'));
    if (mineWasHidden && cityPane && !cityPane.hidden) document.dispatchEvent(new CustomEvent('rts-city-tab'));
  }
}

export function renderVassalPanel() {
  if (!refs.vassalPanel) return;
  if (refs.vassalHint) {
    const vassalPrice = rebelPriceTable('vassal');
    const cabinetPrice = rebelPriceTable('cabinet');
    refs.vassalHint.textContent = `剥夺：${costText(vassalCosts.depriveCost)} · 抗命：${costText(vassalCosts.defyCost)} · 附庸叛乱：${costText(rebelCostAt('vassal', vassalPrice.level))}（${vassalPrice.level}/${vassalPrice.max}） · 内阁叛乱：${costText(rebelCostAt('cabinet', cabinetPrice.level))}（${cabinetPrice.level}/${cabinetPrice.max}）`;
  }

  const allRows = relations.list || [];
  const lordRow = allRows.find((r) => r && r.vassalId === me.id) || null;
  const memberView = !!lordRow;
  if (memberView && refs.vassalMemberList) {
    const peers = allRows.filter((row) => row && row.lordId === lordRow.lordId && !!row.cabinet === !!lordRow.cabinet);
    refs.vassalMemberList.replaceChildren(buildMemberLordCard(lordRow), ...peers.map((row) => buildPeerCard(row, row.vassalId === me.id)));
  }
  if (refs.vassalLordSection) {
    if (memberView) refs.vassalLordSection.classList.add('hidden');
  }
  if (refs.vassalLordSection && !memberView) {
    refs.vassalLordSection.classList.toggle('hidden', !lordRow);
    if (lordRow) {
      if (refs.vassalLordName) refs.vassalLordName.textContent = lordRow.lordName || lordRow.lordId || '领主';
      if (refs.vassalLordTax) {
        const shown = cardTaxRates(lordRow);
        refs.vassalLordTax.textContent = lordRow.cabinet
          ? '内阁 · 税收 0'
          : `钱税 ${shown.money}% · 粮税 ${shown.food}%`;
      }
      const payHint = document.getElementById('vassalLordPayHint');
      if (payHint) {
        payHint.textContent = lordRow.cabinet
          ? '你是领主的内阁，钱和粮都不再上缴。领主获胜时你一并视为胜利。'
          : '你每天按当日产出的税率向领主缴纳税钱与税粮。叛乱后可脱离领主，不再缴税。';
      }
    }
  }
  paintMemberDock(lordRow);

  if (!refs.vassalList) return;

  const rows = allRows
    .filter((r) => r && r.lordId === me.id)
    .sort((a, b) => String(a.vassalName || '').localeCompare(String(b.vassalName || ''), 'zh-Hans-CN'));
  const cabinetRows = rows.filter((row) => row && row.cabinet === true);
  const vassalRows = rows.filter((row) => row && row.cabinet !== true);

  refs.vassalList.replaceChildren();
  if (!vassalRows.length) {
    const empty = document.createElement('li');
    empty.id = 'vassalEmpty';
    empty.className = 'pp-empty';
    empty.textContent = cabinetRows.length
      ? '附庸都已进入内阁，到内阁页查看'
      : '暂无附庸，攻城胜利后可将守方收为附庸';
    refs.vassalList.append(empty);
  } else {
    for (const row of vassalRows) refs.vassalList.append(buildVassalCard(row));
  }

  if (refs.vassalCabinetList) {
    refs.vassalCabinetList.replaceChildren();
    const ownCabinet = lordRow && lordRow.cabinet === true ? lordRow : null;
    if (!ownCabinet && !cabinetRows.length) {
      const empty = document.createElement('li');
      empty.className = 'pp-empty';
      const cabinetMax = Math.max(0, Math.round(Number(vassalCosts.cabinetMax) || 0));
      empty.textContent = `还没有内阁。在附庸页点「设置内阁」。上限 ${cabinetMax} 人，税收为 0。`;
      refs.vassalCabinetList.append(empty);
    } else {
      if (ownCabinet) refs.vassalCabinetList.append(buildOwnCabinetCard(ownCabinet));
      for (const row of cabinetRows) refs.vassalCabinetList.append(buildCabinetCard(row));
    }
  }
  showVassalTab(vassalTab);
  refreshAttackRoleTabs();
}

function memberCityColor(publicId) {
  const players = Array.isArray(roundRoster.players) ? roundRoster.players : [];
  const row = players.find((player) => player && player.id === publicId);
  const cities = row && Array.isArray(row.cities) ? row.cities : [];
  const main = cities.find((city) => city && city.isMain === true) || cities[0];
  return (main && main.color) || (row && row.color) || (publicId === me.id ? me.color : '') || '';
}

function paintRosterCard(card, color) {
  const hex = String(color || '').trim();
  const parsed = /^#[0-9a-fA-F]{6}$/.test(hex) ? Number.parseInt(hex.slice(1), 16) : 0x1f8f78;
  const r = (parsed >> 16) & 255;
  const g = (parsed >> 8) & 255;
  const b = parsed & 255;
  card.style.setProperty('--member-accent', /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : '#1f8f78');
  card.style.borderColor = `rgba(${r}, ${g}, ${b}, 0.45)`;
  card.style.background = `linear-gradient(180deg, rgba(${r}, ${g}, ${b}, 0.46) 0%, rgba(6, 8, 10, 0.92) 100%)`;
}

function paintMemberCard(card, color) {
  const hex = String(color || '').trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return;
  const n = Number.parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  card.style.setProperty('--member-accent', hex);
  card.style.borderColor = `rgba(${r}, ${g}, ${b}, 0.55)`;
  card.style.background = `linear-gradient(180deg, rgba(${r}, ${g}, ${b}, 0.18), rgba(6, 13, 14, 0.15))`;
}

function buildMemberLordCard(row) {
  if (giftPick && giftPick.key === 'member-lord') return buildGiftCard('lord', row);
  const li = document.createElement('li');
  li.className = 'vassal-card is-member-lord';
  paintMemberCard(li, memberCityColor(row.lordId));
  const facts = infoGrid();
  appendInfo(facts, '身份', '领主');
  appendInfo(facts, '关系', row.cabinet ? '内阁' : '附庸');
  if (row.cabinet) {
    appendInfo(facts, '税收', '0', 'is-wide is-tax');
    facts.title = '钱和粮都不再上缴。领主获胜时你一并视为胜利。';
  } else {
    appendTaxPair(facts, row);
    facts.title = row.levyText || '你每天按这个税率向领主缴纳税钱与税粮。';
  }
  li.append(buildIdentity(row.lordId, row.lordName, row.lordAvatar), facts);
  const actions = document.createElement('div');
  actions.className = 'vassal-actions';
  const gift = document.createElement('button');
  gift.type = 'button';
  gift.textContent = '赠送城池';
  gift.addEventListener('click', () => openGiftPick('lord', row, li.offsetHeight));
  actions.append(gift);
  li.append(actions);
  return li;
}

function buildPeerCard(row, self) {
  if (!self && giftPick && giftPick.key === `peer:${row.vassalId}`) return buildGiftCard('peer', row);
  const li = document.createElement('li');
  li.className = self ? 'vassal-card is-member-peer is-self' : 'vassal-card is-member-peer';
  paintMemberCard(li, memberCityColor(row.vassalId));
  const title = `${row.vassalName || row.vassalId || '成员'}${self ? '（我）' : ''}`;
  const facts = infoGrid();
  appendInfo(facts, '城', row.cityName || '无');
  appendInfo(facts, '身份', row.cabinet ? '内阁' : '附庸');
  if (row.cabinet) appendInfo(facts, '税收', '0', 'is-wide is-tax');
  else appendTaxPair(facts, row);
  li.append(buildIdentity(row.vassalId, row.vassalName, row.vassalAvatar, title, row.online), facts);
  if (row.cabinet === true && !self) {
    const actions = document.createElement('div');
    actions.className = 'vassal-actions';
    const gift = document.createElement('button');
    gift.type = 'button';
    gift.textContent = '赠送城池';
    gift.addEventListener('click', () => openGiftPick('peer', row, li.offsetHeight));
    actions.append(buildAidButton(row.vassalId), gift);
    li.append(actions);
  }
  return li;
}

function cabinetApplySecondsLeft(until) {
  const end = Number(until) || 0;
  if (end <= Date.now()) return 0;
  return Math.max(1, Math.ceil((end - Date.now()) / 1000));
}

function selfIsLord() {
  return (relations.list || []).some((row) => row && String(row.lordId) === String(me.id));
}

function selfHasLord() {
  return (relations.list || []).some((row) => row && String(row.vassalId) === String(me.id));
}

function playerIsLordOfOthers(playerId) {
  return (relations.list || []).some((row) => row && String(row.lordId) === String(playerId));
}

function selfLordHasLord() {
  const mine = (relations.list || []).find((row) => row && String(row.vassalId) === String(me.id));
  if (!mine || !mine.lordId) return false;
  return (relations.list || []).some((row) => row && String(row.vassalId) === String(mine.lordId));
}

function paintCabinetApplyButton(btn) {
  if (!btn) return;
  if (selfIsLord()) {
    btn.disabled = true;
    btn.textContent = '申请内阁';
    btn.title = '你已是领主，不能申请内阁';
    return;
  }
  if (selfLordHasLord()) {
    btn.disabled = true;
    btn.textContent = '申请内阁';
    btn.title = '领主之上还有领主，不能申请内阁';
    return;
  }
  const pending = cabinetApplySecondsLeft(cabinetApplyPendingUntil);
  if (pending > 0) {
    btn.disabled = true;
    btn.textContent = '等待领主回应';
    btn.title = '领主还未同意或拒绝';
    return;
  }
  const left = cabinetApplySecondsLeft(cabinetApplyUntil);
  if (left > 0) {
    btn.disabled = true;
    btn.textContent = `申请内阁 ${left}s`;
    btn.title = `还需 ${left} 秒才能再次申请内阁`;
    return;
  }
  const cabinetMax = Math.max(0, Math.round(Number(vassalCosts.cabinetMax) || 0));
  const cabinetCount = Math.max(0, Math.round(Number(vassalCosts.lordCabinetCount) || 0));
  if (cabinetMax <= 0) {
    btn.disabled = true;
    btn.textContent = '申请内阁';
    btn.title = '当前规则不允许申请内阁';
    return;
  }
  if (cabinetCount >= cabinetMax) {
    btn.disabled = true;
    btn.textContent = '申请内阁';
    btn.title = `领主的内阁已满，上限 ${cabinetMax} 人`;
    return;
  }
  btn.disabled = false;
  btn.textContent = '申请内阁';
  btn.title = '向领主申请成为内阁';
}

function pumpCabinetApply() {
  if (document.getElementById('cabinetApplyMask')) return;
  const msg = cabinetApplyQueue.shift();
  if (!msg) return;
  openCabinetApply(msg);
}

function openCabinetApply(msg) {
  const el = document.createElement('div');
  el.id = 'cabinetApplyMask';
  el.dataset.requestId = String(msg.requestId);
  el.className = 'modal-mask';
  const card = document.createElement('div');
  card.className = 'modal-card chat-modal-card';
  const title = document.createElement('h2');
  title.textContent = '申请内阁';
  const fromName = (msg.from && msg.from.name) || '附庸';
  const fromLine = document.createElement('p');
  fromLine.className = 'group-invite-line';
  fromLine.textContent = `申请人：${fromName}`;
  const desc = document.createElement('p');
  desc.className = 'chat-ops-note';
  desc.textContent = `同意后 ${fromName} 成为你的内阁，税收为 0，你获胜时对方一并视为胜利。拒绝后对方仍是附庸，并在冷却结束后才能再次申请。`;
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const reject = document.createElement('button');
  reject.type = 'button';
  reject.className = 'ghost';
  reject.textContent = '拒绝';
  const accept = document.createElement('button');
  accept.type = 'button';
  accept.className = 'primary';
  accept.textContent = '同意';
  const reply = (ok) => {
    el.remove();
    net.send({ t: 'vassal-cabinet-apply-reply', requestId: msg.requestId, accept: ok });
    pumpCabinetApply();
  };
  reject.addEventListener('click', () => reply(false));
  accept.addEventListener('click', () => reply(true));
  actions.append(reject, accept);
  card.append(title, fromLine, desc, actions);
  el.append(card);
  modalHost().append(el);
}

function showCabinetApply(msg) {
  if (!msg || !msg.requestId) return;
  if (cabinetApplyQueue.some((item) => item && item.requestId === msg.requestId)) return;
  const open = document.getElementById('cabinetApplyMask');
  if (open && open.dataset.requestId === String(msg.requestId)) return;
  cabinetApplyQueue.push(msg);
  pumpCabinetApply();
}

function ensureCabinetApplyTimer() {
  if (cabinetApplyTimer) return;
  cabinetApplyTimer = setInterval(() => {
    const btn = document.querySelector('[data-cabinet-apply]');
    if (btn) paintCabinetApplyButton(btn);
  }, 250);
}

function setPanelOpen(open) {
  if (!refs.vassalPanel) return;
  if (open && !panelOpen) {
    vassalTab = 'self';
    document.dispatchEvent(new CustomEvent('rts-mine-roster-reset'));
  }
  if (open) notifyPanelOpen('vassal');
  panelOpen = open;
  if (!open) clearGiftPick();
  syncSlit(refs.vassalPanel, open);
  if (!open && refs.minePanel) refs.minePanel.classList.add('hidden');
  const btn = refs.gameOps && refs.gameOps.querySelector('[data-action="subordinate"]');
  if (btn) btn.classList.toggle('active', open);
  syncProfileButton();
  if (open) {
    renderVassalPanel();
    requestVassalRefresh();
  }
  syncTerritoryOutline();
  document.dispatchEvent(new CustomEvent(open ? 'rts-faction-opened' : 'rts-faction-closed'));
}

export function toggleVassalPanel() {
  if (!refs.vassalPanel) return;
  if (refs.gameOps && refs.gameOps.classList.contains('hidden')) return;
  setPanelOpen(!isSlitOpen(refs.vassalPanel));
}

/** 离开对局、右键或点地图时收回势力面板 */
export function closeVassalPanel() {
  setPanelOpen(false);
}

/* --------------------------- 战后附庸 / 劫掠 --------------------------- */

function openDefenderWait(msg) {
  if (msg && closedDefenderBreaks.has(String(msg.offerId || ''))) {
    const dom = document.getElementById('vassalMask');
    if (dom && dom.dataset.breakRole === 'defender' && String(dom.dataset.offerId || '') === String(msg.offerId || '')) {
      stopOfferClock();
      closeModal();
    }
    return;
  }
  closeModal();
  rememberAttackerBreak(null);
  offer = msg;
  const el = buildMask();
  el.dataset.offerId = String(msg.offerId || '');
  el.dataset.breakRole = 'defender';
  const card = document.createElement('div');
  card.className = 'modal-card attack-card';
  const title = document.createElement('h2');
  title.textContent = '城破提示';
  const who = document.createElement('p');
  who.className = 'attack-desc';
  who.textContent = `你的主城「${msg.cityName || '目标城池'}」被 ${msg.attackerName || '攻方'} 攻破。`;
  const clockLine = document.createElement('p');
  clockLine.className = 'conscript-clock-line';
  clockLine.append('等待处置 ');
  const clock = document.createElement('strong');
  clock.dataset.choiceWait = '1';
  const left = offerSecondsLeft(msg.expiresAt);
  clock.textContent = String(left === null ? 0 : left);
  clockLine.append(clock, ' 秒');
  card.append(title, who, clockLine);
  el.append(card);
  modalHost().append(el);
  appendModal(el, card, 'defender-wait', null);
  startOfferClock(msg);
}

function openDefenderNotice(msg) {
  if (msg && closedDefenderBreaks.has(String(msg.offerId || ''))) return;
  closeModal();
  rememberAttackerBreak(null);
  offer = msg;
  const el = buildMask();
  el.dataset.offerId = String(msg.offerId || '');
  el.dataset.breakRole = 'defender';
  const card = document.createElement('div');
  card.className = 'modal-card attack-card';
  const title = document.createElement('h2');
  title.textContent = '城破提示';
  const desc = document.createElement('p');
  desc.className = 'attack-desc';
  desc.textContent = msg.daggerSeize
    ? `你放出「图穷匕见」的「${msg.cityName || '目标城池'}」被 ${msg.attackerName || '攻方'} 阻断，视为被其攻破。`
    : `你的副城「${msg.cityName || '目标城池'}」被 ${msg.attackerName || '攻方'} 攻破。`;
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'primary';
  close.textContent = '关闭';
  close.addEventListener('click', () => {
    if (offer && offer.offerId) net.send({ t: 'vassal-notice-close', offerId: offer.offerId });
    closeModal();
  });
  actions.append(close);
  card.append(title, desc, actions);
  el.append(card);
  modalHost().append(el);
  appendModal(el, card, 'defender-notice', null);
}

function offerIsForDefender(msg) {
  if (!msg) return false;
  if (msg.role === 'defender' || msg.t === 'vassal-defender-wait') return true;
  return !!(me.id && msg.defenderId && String(msg.defenderId) === String(me.id));
}

function openChoice(msg) {
  if (offerIsForDefender(msg)) {
    if (msg.canVassal !== false) openDefenderWait(msg);
    else openDefenderNotice(msg);
    return;
  }
  closeModal();
  offer = msg;
  const el = buildMask();
  const card = document.createElement('div');
  card.className = 'modal-card attack-card';

  const titleRow = document.createElement('div');
  titleRow.className = 'choice-title-row';
  const title = document.createElement('h2');
  title.textContent = '城破提示';
  const help = document.createElement('span');
  help.className = 'pp-help';
  const helpBtn = document.createElement('button');
  helpBtn.type = 'button';
  helpBtn.className = 'pp-help-btn';
  helpBtn.setAttribute('aria-label', '城破处置说明');
  helpBtn.textContent = '?';
  const tip = document.createElement('span');
  tip.className = 'pp-help-tip';
  tip.setAttribute('role', 'tooltip');

  const desc = document.createElement('p');
  desc.className = 'attack-desc';
  desc.textContent = msg.daggerSeize
    ? `「图穷匕见」失败，你视为攻破「${msg.cityName || '目标城池'}」。需要选择劫掠或占领。倒计时结束前没有确定，默认占领这座城，不设置驻军。`
    : msg.neutral
      ? `攻下无主城「${msg.cityName || '目标城池'}」，需要选择劫掠或占领。倒计时结束前没有确定，默认占领这座城，不设置驻军。`
      : msg.canVassal === false
        ? `击败 ${msg.defenderName || '守方'}，需要选择劫掠或占领「${msg.cityName || '目标城池'}」。倒计时结束前没有确定，默认占领这座城，不设置驻军。`
        : `击败 ${msg.defenderName || '守方'}，占领「${msg.cityName || '目标城池'}」后需要选择战后处理方式。`;

  const raidShare = (value, fallback) => {
    const n = Math.max(0, Math.min(100, Math.round(Number(value))));
    return Number.isFinite(n) ? n : fallback;
  };
  const moneyRate = raidShare(msg.raidMoneyPercent ?? msg.raidPercent, 40);
  const foodRate = raidShare(msg.raidFoodPercent ?? msg.raidPercent, moneyRate);
  const legacyDemolish = msg.raidDemolishBuildings === true;
  const raidFlag = (value) => (value === undefined || value === null ? legacyDemolish : value === true);
  const demolishInner = raidFlag(msg.raidDemolishInnerBuildings);
  const demolishOuter = raidFlag(msg.raidDemolishOuterBuildings);
  const takeText = moneyRate === foodRate
    ? `只按 ${moneyRate}% 扣这座城的钱和粮`
    : `按钱 ${moneyRate}%、粮 ${foodRate}% 扣这座城的钱粮`;
  const buildingText = demolishInner && demolishOuter
    ? '并拆除这座城的全部城内建筑和城外建筑，包括在建和城外的农庄、市场、堡垒，不退还建造费用'
    : demolishInner
      ? '并拆除这座城的全部城内建筑，包括在建，不退还建造费用；城外的农庄、市场、堡垒保留'
      : demolishOuter
        ? '并拆除这座城城外的全部农庄、市场、堡垒，不退还建造费用；城内建筑保留'
        : '不拆建筑';
  const raidLine = `劫掠：${takeText}，其余留下，${buildingText}。`;
  const honorCost = Math.max(0, Math.min(9999, Math.round(Number(msg.raidHonorCost))));
  const raidHonor = Number.isFinite(honorCost) ? honorCost : 10;
  const haveHonor = Math.max(0, Math.floor(numberOrZero(myResources.honor)));
  const honorLine = raidHonor > 0
    ? `劫掠消耗 ${raidHonor} 荣誉，当前 ${haveHonor}。`
    : '';
  const canVassal = msg.canVassal !== false;
  const neutral = msg.neutral === true;
  let myLord = (relations.list || []).find((row) => row && row.vassalId === me.id && row.lordName);
  const seenLords = new Set();
  while (myLord && myLord.lordId && !seenLords.has(String(myLord.lordId))) {
    seenLords.add(String(myLord.lordId));
    const upper = (relations.list || []).find((row) => row && String(row.vassalId) === String(myLord.lordId) && row.lordName);
    if (!upper) break;
    myLord = upper;
  }
  const vassalLine = myLord
    ? `附庸：对方成为你的领主 ${myLord.lordName} 的附庸，主城和副城都仍归对方，按天向 ${myLord.lordName} 缴纳税率对应的钱粮；若对方本身是宗主，其名下附庸一并转归 ${myLord.lordName}。`
    : '附庸：对方成为你的附庸，主城和副城都仍归对方，按天缴纳税率对应的钱粮；若对方本身是宗主，其名下附庸一并转归你。';
  const explain = msg.daggerSeize
    ? `这座城按占领处理，不能收为附庸。占领：这座城归你；没有出征部队时不设置留守。${raidLine}${honorLine}城里还有其他 NPC 时，劫掠前要逐个俘虏或处死。`
    : canVassal
    ? `${vassalLine}主城战败不能占领，只能劫掠或附庸。${raidLine}${honorLine}副城和附庸的城不受影响。守城的兵不参与劫掠，对方荣誉与元宝保留。这座城原有的俘虏改由攻方持有，守方不再持有这些人。城里还有其他 NPC 时，劫掠前要逐个俘虏或处死。`
    : neutral
      ? `无主城不能附庸，只能劫掠或占领。占领：这座城归你；确定后按每支可留守部队分别设置留守兵数。留守只能从你的主城和副城出征兵力里留，转入这座城的库存，设置后剩余兵力才开始回城。占领窗口关闭前，胜利方部队不返程。还在路上的部队继续前进，不能用来留守，窗口关闭后才返程。${raidLine}城仍无主。${honorLine}城里还有其他 NPC 时，劫掠前要逐个俘虏或处死。`
      : `副城战败不能附庸，只能劫掠或占领。占领：只取得这座城，其余城池不变；确定后按每支可留守部队分别设置留守兵数。留守只能从你的主城和副城出征兵力里留，转入这座城的库存，设置后剩余兵力才开始回城。占领窗口关闭前，胜利方部队不返程。还在路上的部队继续前进，不能用来留守，窗口关闭后才返程。${raidLine}${honorLine}守城的兵不参与劫掠。城里还有其他 NPC 时，劫掠前要逐个俘虏或处死。`;
  const explainText = document.createElement('span');
  explainText.textContent = explain;
  tip.append(explainText);
  help.append(helpBtn, tip);
  const clock = document.createElement('span');
  clock.className = 'choice-title-clock';
  const clockNum = document.createElement('strong');
  clockNum.dataset.choiceWait = '1';
  const choiceLeft = offerSecondsLeft(msg.expiresAt);
  clockNum.textContent = String(choiceLeft === null ? 0 : choiceLeft);
  clock.append(clockNum, '秒');
  titleRow.append(title, clock, help);

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const raid = document.createElement('button');
  raid.type = 'button';
  raid.className = 'ghost';
  raid.textContent = `劫掠（${raidHonor}劫掠消耗）`;
  if (raidHonor > 0 && haveHonor < raidHonor) {
    raid.disabled = true;
    raid.title = `劫掠需要 ${raidHonor} 荣誉，当前 ${haveHonor}`;
  }
  const vassal = document.createElement('button');
  vassal.type = 'button';
  vassal.className = 'primary';
  vassal.textContent = canVassal ? '附庸' : '占领';
  if (!canVassal) vassal.dataset.tutorialOccupy = '';

  raid.addEventListener('click', () => {
    const npcs = Array.isArray(offer && offer.npcs) ? offer.npcs : [];
    if (!npcs.length) {
      markAttackerBreakSent();
      net.send({ t: 'vassal-choice', offerId: offer.offerId, action: 'raid', npcActions: [] });
      closeModal();
      return;
    }
    openLootNpcs(offer);
  });
  vassal.addEventListener('click', () => {
    if (canVassal && offerSecondsLeft(offer && offer.expiresAt) === 0) return;
    if (!canVassal) {
      openSeizeGarrison(offer);
      return;
    }
    openOfferTax();
  });

  actions.append(raid, vassal);
  card.append(titleRow, desc, actions);
  el.append(card);
  modalHost().append(el);
  appendModal(el, card, 'offer', null);
  rememberAttackerBreak(msg);
  startOfferClock(msg);
}

function openLootNpcs(current) {
  dismissMask();
  offer = current;
  const npcs = Array.isArray(current.npcs) ? current.npcs : [];
  const chosen = new Map();
  const el = buildMask();
  const card = document.createElement('div');
  card.className = 'modal-card attack-card npc-loot-card';
  const title = document.createElement('h2');
  title.textContent = '劫掠城中 NPC';
  const desc = document.createElement('p');
  desc.className = 'attack-desc';
  desc.textContent = `「${current.cityName || '目标城池'}」持有 ${npcs.length} 名 NPC。俘虏关进你的主城，原主可以赎回；处死后被系统回收，本局不再出现，也不能再被抽到。${(() => {
    const cost = Math.max(0, Math.min(9999, Math.round(Number(current.raidHonorCost))));
    const honorCost = Number.isFinite(cost) ? cost : 10;
    if (honorCost <= 0) return '';
    const have = Math.max(0, Math.floor(numberOrZero(myResources.honor)));
    return ` 确认劫掠将消耗 ${honorCost} 荣誉，当前 ${have}。`;
  })()}`;
  const list = document.createElement('div');
  list.className = 'npc-loot-list';
  const error = document.createElement('p');
  error.className = 'attack-error hidden';
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'ghost';
  back.textContent = '返回';
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.className = 'primary';
  confirm.textContent = '确定劫掠';
  confirm.disabled = true;

  function genderLabel(gender) {
    if (gender === 'female') return '女';
    if (gender === 'male') return '男';
    return '';
  }

  npcs.forEach((npc) => {
    const row = document.createElement('div');
    row.className = 'npc-loot-row';
    const info = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = [npc.name || 'NPC', genderLabel(npc.gender), npc.place || '未派遣', npc.ownerName ? `归属 ${npc.ownerName}` : ''].filter(Boolean).join(' · ');
    const stats = document.createElement('p');
    stats.textContent = `政 ${npc.politics ?? 0} · 商 ${npc.commerce ?? 0} · 军 ${npc.military ?? 0}`;
    info.append(name, stats);
    const capture = document.createElement('button');
    capture.type = 'button';
    capture.className = 'ghost';
    capture.textContent = '俘虏';
    const execute = document.createElement('button');
    execute.type = 'button';
    execute.className = 'ghost';
    execute.textContent = '处死';
    function pick(action) {
      chosen.set(npc.id, action);
      capture.classList.toggle('is-picked', action === 'capture');
      execute.classList.toggle('is-picked', action === 'execute');
      confirm.disabled = chosen.size !== npcs.length;
      error.classList.add('hidden');
    }
    capture.addEventListener('click', () => pick('capture'));
    execute.addEventListener('click', () => pick('execute'));
    row.append(info, capture, execute);
    list.append(row);
  });

  back.addEventListener('click', () => openChoice(current));
  confirm.addEventListener('click', () => {
    if (chosen.size !== npcs.length) {
      error.textContent = '请先对每一名 NPC 选择俘虏或处死。';
      error.classList.remove('hidden');
      return;
    }
    markAttackerBreakSent();
    net.send({
      t: 'vassal-choice',
      offerId: current.offerId,
      action: 'raid',
      npcActions: npcs.map((npc) => ({ id: npc.id, action: chosen.get(npc.id) })),
    });
  });

  actions.append(back, confirm);
  card.append(title, desc, list, error, actions);
  el.append(card);
  modalHost().append(el);
  appendModal(el, card, 'loot-npcs', error);
  rememberAttackerBreak(current);
}

/** 生成一行税率输入：标签 + 数字输入，min / max 取该税种的后台区间 */
function taxFieldRow(kind, id, labelText, initial) {
  const row = document.createElement('div');
  row.className = 'attack-field';
  const label = document.createElement('label');
  label.textContent = labelText;
  label.htmlFor = id;
  const input = document.createElement('input');
  input.id = id;
  input.type = 'number';
  const range = taxRange(kind);
  input.min = String(range.min);
  input.max = String(range.max);
  input.step = '1';
  input.value = String(clampRate(initial, kind));
  row.append(label, input);
  return { row, input };
}

function openSeizeGarrison(current) {
  if (!current) return;
  closeModal();
  offer = current;
  const marches = Array.isArray(current.garrisonMarches)
    ? current.garrisonMarches.filter((row) => row && row.marchId)
    : [];
  const el = buildMask();
  const card = document.createElement('div');
  card.className = 'modal-card attack-card seize-garrison-card';

  const titleRow = document.createElement('div');
  titleRow.className = 'choice-title-row';
  const title = document.createElement('h2');
  title.textContent = '设置留守兵数';
  const help = document.createElement('span');
  help.className = 'pp-help';
  const helpBtn = document.createElement('button');
  helpBtn.type = 'button';
  helpBtn.className = 'pp-help-btn';
  helpBtn.setAttribute('aria-label', '留守兵数说明');
  helpBtn.textContent = '?';
  const tip = document.createElement('span');
  tip.className = 'pp-help-tip';
  tip.setAttribute('role', 'tooltip');
  const explainRule = document.createElement('span');
  explainRule.textContent = '与城破提示同一倒计时，结束时关闭本窗口，默认占领且不驻军。';
  const explainHow = document.createElement('span');
  explainHow.textContent = `占领「${current.cityName || '目标城池'}」后，下面列出还能留守的部队。每支部队单独填写留下的兵力，转入这座城的库存。确定后，各部队剩下的兵力才开始回自己的出发城。占领窗口关闭前，胜利方部队不返程。还在路上的部队继续前进，不能用来留守，窗口关闭后才返程。`;
  const explainCount = document.createElement('span');
  tip.append(explainRule, explainHow, explainCount);
  help.append(helpBtn, tip);
  const clock = document.createElement('span');
  clock.className = 'choice-title-clock';
  const clockNum = document.createElement('strong');
  clockNum.dataset.choiceWait = '1';
  const garrisonLeft = offerSecondsLeft(current.expiresAt);
  clockNum.textContent = String(garrisonLeft === null ? 0 : garrisonLeft);
  clock.append('剩余 ', clockNum, ' 秒');
  titleRow.append(title, clock, help);

  const list = document.createElement('div');
  list.className = 'attack-fields';
  const fields = [];
  const SEIZE_GARRISON_PAGE = 6;
  let page = 0;
  const pager = document.createElement('div');
  pager.className = 'ap-source-pager seize-garrison-pager hidden';
  const prevPage = document.createElement('button');
  prevPage.type = 'button';
  prevPage.className = 'ap-page-btn';
  prevPage.textContent = '上一页';
  const pageLabel = document.createElement('span');
  pageLabel.textContent = '1 / 1';
  const nextPage = document.createElement('button');
  nextPage.type = 'button';
  nextPage.className = 'ap-page-btn';
  nextPage.textContent = '下一页';
  pager.append(prevPage, pageLabel, nextPage);
  const error = document.createElement('p');
  error.className = 'attack-error hidden';

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'ghost';
  back.textContent = '返回';
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.className = 'primary';
  confirm.textContent = '确定占领';
  confirm.dataset.tutorialOccupy = '';

  let seizeSent = false;
  const ui = {
    pauseAuto: false,
    applyRows() {},
    fail() {},
  };

  function pageCount() {
    return Math.max(1, Math.ceil(fields.length / SEIZE_GARRISON_PAGE));
  }

  /** 列表里只放当前页。其它页的输入框仍留在内存里，翻页时再挂回来。 */
  function showPage() {
    const pages = pageCount();
    if (page > pages - 1) page = pages - 1;
    if (page < 0) page = 0;
    const start = page * SEIZE_GARRISON_PAGE;
    const slice = fields.slice(start, start + SEIZE_GARRISON_PAGE);
    const current = [...list.children];
    const same = current.length === slice.length && slice.every((slot, index) => slot.field === current[index]);
    if (!same) {
      list.replaceChildren();
      for (const slot of slice) list.append(slot.field);
    }
    pager.classList.toggle('hidden', fields.length <= SEIZE_GARRISON_PAGE);
    pageLabel.textContent = `${page + 1} / ${pages}`;
    prevPage.disabled = page <= 0;
    nextPage.disabled = page >= pages - 1;
  }

  function revealField(slot) {
    const index = fields.indexOf(slot);
    if (index < 0) return;
    page = Math.floor(index / SEIZE_GARRISON_PAGE);
    showPage();
  }

  prevPage.addEventListener('click', () => {
    if (page <= 0) return;
    page -= 1;
    showPage();
  });
  nextPage.addEventListener('click', () => {
    if (page >= pageCount() - 1) return;
    page += 1;
    showPage();
  });

  function submit(forceZero) {
    if (seizeSent) return;
    if (!forceZero) ui.pauseAuto = false;
    const garrisons = [];
    for (const row of fields) {
      const raw = forceZero ? '0' : row.input.value.trim();
      const garrison = raw === '' ? 0 : Number(raw);
      if (!Number.isInteger(garrison) || garrison < 0 || garrison > row.have) {
        error.textContent = `「${row.cityName}」的留守兵数须为 0 到 ${row.have} 的整数。`;
        error.classList.remove('hidden');
        revealField(row);
        row.input.focus();
        row.input.select();
        return;
      }
      garrisons.push({ marchId: row.marchId, troops: garrison });
    }
    seizeSent = true;
    confirm.disabled = true;
    back.disabled = true;
    markAttackerBreakSent();
    net.send({
      t: 'vassal-choice',
      offerId: current.offerId,
      action: 'seize',
      garrisons,
    });
  }

  ui.fail = (text) => {
    seizeSent = false;
    ui.pauseAuto = true;
    confirm.disabled = false;
    back.disabled = false;
    error.textContent = text || '占领没有完成，请再确定一次';
    error.classList.remove('hidden');
  };

  ui.applyRows = (marches) => {
    const rows = Array.isArray(marches) ? marches.filter((row) => row && row.marchId) : [];
    const nameCounts = new Map();
    rows.forEach((row) => {
      const kind = row.main ? '主城' : '副城';
      const key = `${kind}:${row.cityName || '城池'}`;
      nameCounts.set(key, (nameCounts.get(key) || 0) + 1);
    });
    const nameUsed = new Map();
    const seen = new Set();
    const byId = new Map(fields.map((item) => [item.marchId, item]));
    const ordered = [];
    rows.forEach((row) => {
      const marchId = String(row.marchId);
      seen.add(marchId);
      const have = Math.max(0, Math.floor(numberOrZero(row.troops)));
      const kind = row.main ? '主城' : '副城';
      const cityName = row.cityName || '城池';
      const key = `${kind}:${cityName}`;
      const used = (nameUsed.get(key) || 0) + 1;
      nameUsed.set(key, used);
      const suffix = nameCounts.get(key) > 1 ? ` · 第${used}支` : '';
      const labelText = `${kind} · ${cityName}${suffix}（${have} 兵）`;
      let slot = byId.get(marchId);
      if (!slot) {
        const field = document.createElement('div');
        field.className = 'attack-field';
        const label = document.createElement('label');
        const inputId = `seizeGarrison-${marchId}`;
        label.htmlFor = inputId;
        label.textContent = labelText;
        const input = document.createElement('input');
        input.id = inputId;
        input.type = 'number';
        input.min = '0';
        input.max = String(have);
        input.step = '1';
        input.value = '0';
        input.readOnly = have <= 0;
        input.addEventListener('input', () => error.classList.add('hidden'));
        input.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') submit();
        });
        field.append(label, input);
        slot = { field, input, label, have, marchId, cityName };
      } else {
        slot.have = have;
        slot.cityName = cityName;
        slot.label.textContent = labelText;
        slot.input.max = String(have);
        slot.input.readOnly = have <= 0;
        const typed = Number(slot.input.value);
        if (slot.input.value.trim() !== '' && Number.isFinite(typed) && typed > have) slot.input.value = String(have);
      }
      ordered.push(slot);
    });
    for (const slot of fields) {
      if (seen.has(slot.marchId)) continue;
      slot.field.remove();
    }
    fields.length = 0;
    fields.push(...ordered);
    explainCount.textContent = rows.length
      ? `可留守部队 ${rows.length} 支，每支默认 0。倒计时结束前没有确定，按不驻军，兵力回出发城。`
      : '没有来自你主城或副城的出征兵力，留守只能为 0。';
    showPage();
  };

  back.addEventListener('click', () => {
    if (seizeSent) return;
    net.send({ t: 'vassal-garrison-cancel', offerId: current.offerId });
    const saved = current;
    closeModal();
    openChoice(saved);
  });
  confirm.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    event.stopPropagation();
    submit();
  });

  actions.append(back, confirm);
  card.append(titleRow, list, pager, error, actions);
  el.append(card);
  modalHost().append(el);
  appendModal(el, card, 'seize-garrison', error);
  seizeUi = ui;
  ui.applyRows(marches);
  net.send({ t: 'vassal-garrison-start', offerId: current.offerId });
  setTimeout(() => {
    const first = fields.find((row) => !row.input.readOnly);
    if (!first || document.activeElement !== document.body) return;
    revealField(first);
    first.input.focus();
  }, 0);
}

function openOfferTax() {
  if (!offer) return;
  const current = offer;
  closeModal();
  offer = current;
  const el = buildMask();
  const card = document.createElement('div');
  card.className = 'modal-card attack-card';

  const title = document.createElement('h2');
  title.textContent = '设置附庸税率';

  const desc = document.createElement('p');
  desc.className = 'attack-desc';
  desc.textContent = `${current.defenderName || '守方'}将成为你的附庸：对钱税率作用于其每天的钱产出，对粮税率作用于其每天的粮产出，两者分别独立设置。`;

  // 默认值：新字段分别给，旧数据只有一个 defaultTaxRate 时两边都用它
  const legacyDefault = current.defaultTaxRate !== undefined ? numberOrZero(current.defaultTaxRate) : 30;
  const moneyDefault = current.defaultTaxMoneyRate !== undefined ? current.defaultTaxMoneyRate : legacyDefault;
  const foodDefault = current.defaultTaxFoodRate !== undefined ? current.defaultTaxFoodRate : legacyDefault;
  const moneyField = taxFieldRow('money', 'vassalTaxMoneyRate', '对钱税率（%）', moneyDefault);
  const foodField = taxFieldRow('food', 'vassalTaxFoodRate', '对粮税率（%）', foodDefault);

  const hint = document.createElement('p');
  hint.className = 'attack-hint';
  hint.textContent = `对钱税率取 ${taxRangeText('money')}%、对粮税率取 ${taxRangeText('food')}% 之间的整数，例如对钱 30 表示附庸每天钱产出的 30% 交给宗主。`;
  const error = document.createElement('p');
  error.className = 'attack-error hidden';

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'ghost';
  back.textContent = '返回';
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.className = 'primary';
  confirm.textContent = '确定';

  function submit() {
    const moneyRate = Math.round(Number(moneyField.input.value));
    const foodRate = Math.round(Number(foodField.input.value));
    if (!taxInRange(moneyRate, 'money') || !taxInRange(foodRate, 'food')) {
      error.textContent = `税率需在配置范围内：钱 ${taxRangeText('money')}%、粮 ${taxRangeText('food')}%。`;
      error.classList.remove('hidden');
      const bad = !taxInRange(moneyRate, 'money') ? moneyField.input : foodField.input;
      bad.focus();
      bad.select();
      return;
    }
    markAttackerBreakSent();
    net.send({
      t: 'vassal-choice',
      offerId: current.offerId,
      action: 'vassal',
      taxMoneyRate: moneyRate,
      taxFoodRate: foodRate,
    });
    closeModal();
  }

  back.addEventListener('click', () => {
    closeModal();
    openChoice(current);
  });
  confirm.addEventListener('click', submit);
  for (const field of [moneyField, foodField]) {
    field.input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') submit();
    });
  }

  actions.append(back, confirm);
  card.append(title, desc, moneyField.row, foodField.row, hint, error, actions);
  el.append(card);
  modalHost().append(el);
  appendModal(el, card, 'offer-tax', error);
  rememberAttackerBreak(current);
  setTimeout(() => {
    moneyField.input.focus();
    moneyField.input.select();
  }, 0);
}

/* ----------------------------- 被剥夺通知 ----------------------------- */

function openGiftNotice(msg) {
  closeModal();
  const el = buildMask();
  el.id = 'vassalGiftMask';
  const card = document.createElement('div');
  card.className = 'modal-card attack-card';
  const title = document.createElement('h2');
  title.textContent = '获赠城池';
  const desc = document.createElement('p');
  desc.className = 'attack-desc';
  const fromName = (msg && msg.fromName) || '领主';
  const cityName = (msg && msg.cityName) || '城池';
  desc.textContent = (msg && msg.text) || `${fromName} 把副城「${cityName}」赠送给你。你的主城不变，这座城的库存和建筑一并归你。`;
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.className = 'primary';
  confirm.textContent = '确定';
  confirm.addEventListener('click', closeModal);
  actions.append(confirm);
  card.append(title, desc, actions);
  el.append(card);
  modalHost().append(el);
  appendModal(el, card, 'gift-notice', null);
  setTimeout(() => confirm.focus(), 0);
}

const cityGiftOfferQueue = [];

function pumpCityGiftOffer() {
  if (document.getElementById('vassalGiftOfferMask')) return;
  const msg = cityGiftOfferQueue.shift();
  if (!msg) return;
  openCityGiftOffer(msg);
}

function openCityGiftOffer(msg) {
  const el = document.createElement('div');
  el.id = 'vassalGiftOfferMask';
  el.dataset.requestId = String(msg.requestId || '');
  el.className = 'modal-mask';
  const card = document.createElement('div');
  card.className = 'modal-card chat-modal-card';
  const title = document.createElement('h2');
  title.textContent = '获赠城池';
  const fromName = (msg && msg.fromName) || '附庸';
  const cityName = (msg && msg.cityName) || '城池';
  const fromLine = document.createElement('p');
  fromLine.className = 'group-invite-line';
  fromLine.textContent = `赠送人：${fromName}`;
  const desc = document.createElement('p');
  desc.className = 'chat-ops-note';
  desc.textContent = (msg && msg.text) || `${fromName} 要把副城「${cityName}」赠送给你。同意后这座城的库存和建筑归你，你的主城不变。拒绝则城池仍归对方。`;
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const reject = document.createElement('button');
  reject.type = 'button';
  reject.className = 'ghost';
  reject.textContent = '拒绝';
  const accept = document.createElement('button');
  accept.type = 'button';
  accept.className = 'primary';
  accept.textContent = '同意';
  const reply = (ok) => {
    el.remove();
    net.send({ t: 'vassal-gift-reply', requestId: msg.requestId, accept: ok });
    pumpCityGiftOffer();
  };
  reject.addEventListener('click', () => reply(false));
  accept.addEventListener('click', () => reply(true));
  actions.append(reject, accept);
  card.append(title, fromLine, desc, actions);
  el.append(card);
  modalHost().append(el);
}

function showCityGiftOffer(msg) {
  if (!msg || !msg.requestId) return;
  if (cityGiftOfferQueue.some((item) => item && item.requestId === msg.requestId)) return;
  const open = document.getElementById('vassalGiftOfferMask');
  if (open && open.dataset.requestId === String(msg.requestId)) return;
  cityGiftOfferQueue.push(msg);
  pumpCityGiftOffer();
}

function openCabinetNotice(text, lordName) {
  closeModal();
  const el = buildMask();
  el.id = 'vassalCabinetMask';
  const card = document.createElement('div');
  card.className = 'modal-card attack-card';
  const title = document.createElement('h2');
  title.textContent = '你已被设为内阁';
  const desc = document.createElement('p');
  desc.className = 'attack-desc';
  desc.textContent = text || `${lordName || '领主'} 把你设为内阁。税收变为 0。领主获胜时你一并视为胜利。`;
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.className = 'primary';
  confirm.textContent = '确定';
  confirm.addEventListener('click', closeModal);
  actions.append(confirm);
  card.append(title, desc, actions);
  el.append(card);
  modalHost().append(el);
  appendModal(el, card, 'cabinet-notice', null);
  setTimeout(() => confirm.focus(), 0);
}

function openDeprivedNotice(text) {
  closeModal();
  const el = buildMask();
  el.id = 'vassalDeprivedMask';
  const card = document.createElement('div');
  card.className = 'modal-card attack-card';

  const title = document.createElement('h2');
  title.textContent = '你已被剥夺附庸身份和领地';
  const desc = document.createElement('p');
  desc.className = 'attack-desc';
  desc.textContent =
    text ||
    '宗主剥夺了你的附庸身份并收走了你的全部领地。本局你无法再进行建造、攻打、计谋、附属、部队、商店与「我的」操作。';

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.className = 'primary';
  confirm.textContent = '确定';
  confirm.addEventListener('click', closeModal);
  actions.append(confirm);

  card.append(title, desc, actions);
  el.append(card);
  modalHost().append(el);
  appendModal(el, card, 'deprived', null);
  setTimeout(() => confirm.focus(), 0);
}

/* ----------------------------- 税率 / 剥夺 ----------------------------- */

/* ------------------------------- 赠送城池 ------------------------------- */

function openGiftPick(kind, row, height) {
  const key = kind === 'lord'
    ? 'member-lord'
    : kind === 'peer'
      ? `peer:${row.vassalId}`
      : `roster:${row.vassalId}`;
  const targetId = kind === 'lord' ? row.lordId : row.vassalId;
  if (kind === 'roster') recordView.delete(row.vassalId);
  actionPanel = null;
  giftPick = { key, kind, targetId, cityId: '', error: '', height: height || 0 };
  syncGiftFlash();
  renderVassalPanel();
}

function ownedCities() {
  if (Array.isArray(myCities.list) && myCities.list.length) return myCities.list.filter(Boolean);
  const row = (roundRoster.players || []).find((item) => item && item.id === me.id);
  return row && Array.isArray(row.cities) ? row.cities.filter(Boolean) : [];
}

function mapCityAt(x, y) {
  const gameMap = getGameMap();
  if (!gameMap || !Array.isArray(gameMap.grid) || !Array.isArray(gameMap.cities)) return null;
  const line = gameMap.grid[y];
  const index = tileIndexOfCode(tileCodeAt(line, x));
  if (index < 0) return null;
  return gameMap.cities[index] || null;
}

function stockNumber(city, key) {
  const stock = city && city.resources && typeof city.resources === 'object' ? city.resources : null;
  const raw = stock && stock[key] !== undefined ? stock[key] : city && city[key];
  return String(Math.max(0, Math.round(numberOrZero(raw))));
}

function defenseNumber(city) {
  const defense = city && city.defense && typeof city.defense === 'object' ? city.defense : {};
  const hp = Math.max(0, Math.round(Number(defense.hp) || 0));
  const max = Math.max(0, Math.round(Number(defense.max) || 0));
  if (max > 0) return `${hp}/${max}`;
  return String(Math.max(0, Math.round(Number(defense.level) || 0)));
}

function pickedGiftCity() {
  if (!giftPick || !giftPick.cityId) return null;
  return lordGiftCities().find((city) => city && city.id === giftPick.cityId) || null;
}

function chooseGiftCity(x, y) {
  if (!giftPick) return;
  const mapCity = mapCityAt(x, y);
  if (!mapCity || !mapCity.id) return;
  const giftable = lordGiftCities();
  const city = giftable.find((item) => item && item.id === mapCity.id);
  if (city) {
    giftPick.cityId = city.id;
    giftPick.error = '';
  } else {
    const mine = ownedCities().find((item) => item && item.id === mapCity.id);
    giftPick.cityId = '';
    giftPick.error = mine && mine.isMain === true ? '主城不能赠送' : '只能赠送自己的副城';
  }
  syncGiftFlash();
  renderVassalPanel();
}

function buildGiftCard(kind, row) {
  const li = document.createElement('li');
  const cabinet = kind !== 'lord' && row.cabinet === true;
  li.className = cabinet ? 'vassal-card is-cabinet is-gift' : 'vassal-card is-gift';
  if (kind === 'lord') li.classList.add('is-member-lord');
  if (kind === 'peer') li.classList.add('is-member-peer');
  const paintId = kind === 'lord' ? row.lordId : row.vassalId;
  if (kind === 'roster') paintRosterCard(li, memberCityColor(paintId));
  else paintMemberCard(li, memberCityColor(paintId));
  if (giftPick && giftPick.height) li.style.height = `${giftPick.height}px`;

  const bar = document.createElement('div');
  bar.className = 'vassal-identity-bar';
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'vassal-record-back';
  back.textContent = '返回';
  back.addEventListener('click', () => {
    clearGiftPick();
    renderVassalPanel();
  });
  const identity = kind === 'lord'
    ? buildIdentity(row.lordId, row.lordName, row.lordAvatar)
    : buildIdentity(row.vassalId, row.vassalName, row.vassalAvatar, '', row.online);
  bar.append(identity, back);
  if (giftPick && giftPick.error) {
    const error = document.createElement('span');
    error.className = 'vassal-gift-error';
    error.textContent = giftPick.error;
    bar.insertBefore(error, back);
  }

  li.append(bar);
  const city = pickedGiftCity();
  if (!city) {
    const hint = document.createElement('p');
    hint.className = 'vassal-gift-hint';
    hint.textContent = '在地图上选择要赠送的城池';
    li.append(hint);
  } else {
    const facts = document.createElement('div');
    facts.className = 'vassal-stat-row is-gift';
    const cell = (label, value, kind) => {
      const item = document.createElement('div');
      item.className = 'vassal-stat';
      const title = document.createElement('span');
      const main = document.createElement('b');
      if (kind && RESOURCE_LABELS[kind]) {
        title.className = `res-kind-icon ${kind}`;
        title.setAttribute('role', 'img');
        title.setAttribute('aria-label', RESOURCE_LABELS[kind]);
        main.classList.add('res-value', kind);
      } else {
        title.textContent = label;
      }
      main.textContent = value;
      item.append(title, main);
      facts.append(item);
    };
    cell('城池', city.name || '城池');
    cell('钱', stockNumber(city, 'money'), 'money');
    cell('粮', stockNumber(city, 'food'), 'food');
    cell('兵', stockNumber(city, 'troops'), 'troops');
    cell('城防', defenseNumber(city));
    const confirm = document.createElement('button');
    confirm.type = 'button';
    confirm.className = 'vassal-gift-confirm';
    confirm.textContent = '确定';
    confirm.addEventListener('click', () => {
      confirm.disabled = true;
      setGiftCityFlash([]);
      net.send({ t: 'vassal-gift-city', vassalId: giftPick.targetId, cityId: city.id });
    });
    li.append(facts, confirm);
  }
  return li;
}

function openDisbandCabinet() {
  const names = (relations.list || [])
    .filter((row) => row && row.lordId === me.id && row.cabinet === true)
    .map((row) => row.vassalName || row.vassalId || '内阁');
  if (!names.length) return;
  closeModal();
  const el = buildMask();
  const card = document.createElement('div');
  card.className = 'modal-card attack-card';
  const title = document.createElement('h2');
  title.textContent = '解散内阁';
  const desc = document.createElement('p');
  desc.className = 'attack-desc';
  desc.textContent = `解散后，${names.join('、')} 都不再是内阁，也不再是你的附庸。他们自己的附庸不受影响。`;
  const error = document.createElement('p');
  error.className = 'attack-error hidden';
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'ghost';
  cancel.textContent = '取消';
  cancel.addEventListener('click', closeModal);
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.className = 'primary';
  confirm.textContent = '解散内阁';
  confirm.addEventListener('click', () => {
    confirm.disabled = true;
    cancel.disabled = true;
    net.send({ t: 'vassal-cabinet-clear' });
  });
  actions.append(cancel, confirm);
  card.append(title, desc, error, actions);
  el.append(card);
  modalHost().append(el);
  appendModal(el, card, 'cabinet-disband', error);
}

/* ------------------------------- 叛乱 ------------------------------- */

function openRebel(row) {
  closeModal();
  const el = buildMask();
  const card = document.createElement('div');
  card.className = 'modal-card attack-card';

  const cabinet = row && row.cabinet === true;
  const cost = rebelCostFor(row);
  const afford = canAfford(cost);
  const title = document.createElement('h2');
  title.textContent = cabinet ? '内阁叛乱' : '附庸叛乱';
  const desc = document.createElement('p');
  desc.className = 'attack-desc';
  desc.textContent = cabinet
    ? `主动叛乱后脱离领主 ${row.lordName || '宗主'}。领主也可以在内阁页解散全部内阁。`
    : `脱离领主 ${row.lordName || '宗主'}。同意后解除附庸关系，之后不再向其缴纳税钱与税粮。`;
  const pay = resourceCostLine('attack-desc', '本次支付：', cost);
  const hint = resourcePayHint(cost, afford, '取消则不叛乱。');
  const error = document.createElement('p');
  error.className = 'attack-error hidden';

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'ghost';
  cancel.textContent = '取消';
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.className = 'vassal-danger';
  confirm.textContent = '同意叛乱';
  confirm.disabled = !afford;

  cancel.addEventListener('click', closeModal);
  confirm.addEventListener('click', () => {
    confirm.disabled = true;
    net.send({ t: 'vassal-rebel' });
  });
  actions.append(cancel, confirm);
  card.append(title, desc, pay, hint, error, actions);
  el.append(card);
  modalHost().append(el);
  appendModal(el, card, 'rebel', error);
}

function openRaiseRebelPrice(kind) {
  const cabinet = kind === 'cabinet';
  const table = rebelPriceTable(cabinet ? 'cabinet' : 'vassal');
  if (table.max <= 0 || table.level >= table.max) return;
  closeModal();
  const next = table.level + 1;
  const nextRow = nextRebelPriceRow(table);
  const upgrade = nextRow.upgrade || {};
  const afford = canAfford(upgrade);
  const el = buildMask();
  const card = document.createElement('div');
  card.className = 'modal-card attack-card';
  const title = document.createElement('h2');
  title.textContent = cabinet ? '提升内阁叛乱代价' : '提升附庸叛乱代价';
  const desc = document.createElement('p');
  desc.className = 'attack-desc';
  desc.textContent = cabinet
    ? `把内阁叛乱代价从 ${table.level} 级提升到 ${next} 级。提升后，你的内阁成员叛乱需要支付更多资源。`
    : `把附庸叛乱代价从 ${table.level} 级提升到 ${next} 级。提升后，你的附庸叛乱需要支付更多资源。`;
  const now = resourceCostLine('attack-desc', '当前叛乱消耗：', rebelCostAt(cabinet ? 'cabinet' : 'vassal', table.level));
  const after = resourceCostLine('attack-desc', '提升后叛乱消耗：', nextRow.rebel || table.base);
  const pay = resourceCostLine('attack-desc', '本次支付：', upgrade);
  const hint = resourcePayHint(upgrade, afford, '取消则不提升。');
  const error = document.createElement('p');
  error.className = 'attack-error hidden';
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'ghost';
  cancel.textContent = '取消';
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.dataset.raiseConfirm = '1';
  confirm.textContent = '确定提升';
  confirm.disabled = !afford;
  cancel.addEventListener('click', closeModal);
  confirm.addEventListener('click', () => {
    confirm.disabled = true;
    net.send({ t: 'raise-rebel-price', kind: cabinet ? 'cabinet' : 'vassal' });
  });
  actions.append(cancel, confirm);
  card.append(title, desc, now, after, pay, hint, error, actions);
  el.append(card);
  modalHost().append(el);
  appendModal(el, card, cabinet ? 'raise-cabinet' : 'raise-vassal', error);
}

/* ------------------------------- 征调 ------------------------------- */
/**
 * 宗主征调后，附庸在自己这一侧弹出「征调面板」（与攻打 / 城池面板同尺寸，不再是弹窗）：
 * - 上半部是宗主指定的攻打目标城池
 * - 下半部列出自己能出兵的城池，勾选并逐项填数量
 * - 抗命：支付配置的资源后不出兵；领命：所选城池直接进攻目标城池，攻下的城池归宗主
 */

let mobilizeOpen = false;
let mobilizeRows = []; // [{ src, checkbox, input, row }]
let mobilizeBusy = false;
let mobilizeSubmitted = false;
let mobilizeClock = null;

function setMobilizeError(text) {
  if (!refs.moError) return;
  refs.moError.textContent = text || '';
  refs.moError.classList.toggle('hidden', !text);
}

function stopMobilizeClock() {
  if (mobilizeClock) {
    clearInterval(mobilizeClock);
    mobilizeClock = null;
  }
}

function orderSecondsLeft(order) {
  const decideBy = Number(order && order.decideBy) || 0;
  if (!decideBy) return 0;
  return Math.max(0, Math.ceil((decideBy - Date.now()) / 1000));
}

/** 出兵面板底部的剩余时间。到 0 时关闭面板，未点就绪则由服务端按留下 1 兵自动领命。 */
function renderMobilizeClock() {
  if (!mobilizeOpen) return;
  const order = currentOrder;
  if (!order) return;
  const left = orderSecondsLeft(order);
  if (refs.moClockValue) refs.moClockValue.textContent = String(left);
  if (left > 0 || mobilizeSubmitted || mobilizeBusy) return;
  closeMobilizePanel();
}

let conscriptPopup = null;

function closeConscriptPopup() {
  if (conscriptPopup) conscriptPopup.remove();
  conscriptPopup = null;
  if (!mobilizeOpen) stopMobilizeClock();
}

function setConscriptError(text) {
  if (!conscriptPopup) return;
  const error = conscriptPopup.querySelector('[data-conscript-error]');
  if (!error) return;
  error.textContent = text || '';
  error.classList.toggle('hidden', !text);
}

function renderConscriptClock() {
  if (!conscriptPopup) return;
  const order = currentOrder;
  const clock = conscriptPopup.querySelector('[data-conscript-clock]');
  if (!order || !clock) return;
  const left = orderSecondsLeft(order);
  clock.textContent = String(left);
  if (left <= 0) {
    closeConscriptPopup();
    if (mobilizeOpen) closeMobilizePanel();
  }
}

function renderConscriptActions() {
  if (!conscriptPopup || !currentOrder) return;
  const cost = currentOrder.defyCost || vassalCosts.defyCost;
  const afford = canAfford(cost);
  const defy = conscriptPopup.querySelector('[data-conscript-defy]');
  const hint = conscriptPopup.querySelector('[data-conscript-defy-hint]');
  if (hint) {
    hint.textContent = afford
      ? `抗命：${payDesc(cost)}即可不出兵。${balanceText(cost)}`
      : `抗命：${payDesc(cost)}即可不出兵。${balanceText(cost)}；${shortfallText(cost)}`;
  }
  if (defy) {
    defy.textContent = payButton(cost, '抗命');
    defy.disabled = !afford || mobilizeBusy;
  }
  const obey = conscriptPopup.querySelector('[data-conscript-obey]');
  if (obey) obey.disabled = mobilizeBusy;
}

function submitConscriptDefy() {
  const order = currentOrder;
  if (!order || mobilizeBusy) return;
  const cost = order.defyCost || vassalCosts.defyCost;
  if (!canAfford(cost)) {
    setConscriptError(shortfallText(cost) || '资源不足，无法抗命。');
    return;
  }
  setConscriptError('');
  mobilizeBusy = true;
  renderConscriptActions();
  net.send({ t: 'vassal-order-reply', orderId: order.orderId, action: 'defy' });
}

function acceptConscript() {
  const order = currentOrder;
  if (!order || mobilizeBusy) return;
  closeConscriptPopup();
  net.send({ t: 'vassal-order-reply', orderId: order.orderId, action: 'prepare' });
  openConscriptClaim(order);
}

/** 被征召后先弹出征召窗：抗命或领命，倒计时在弹窗上，超时关闭。 */
function openConscriptPopup(order) {
  if (!order) return;
  closeConscriptPopup();
  currentOrder = order;
  mobilizeBusy = false;
  const cityName = order.targetCityName || order.cityName || '目标城池';
  const lordName = order.lordName || '宗主';
  const el = document.createElement('div');
  el.id = 'conscriptMask';
  el.className = 'modal-mask';
  const card = document.createElement('div');
  card.className = 'modal-card';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', '征召');

  const title = document.createElement('h2');
  title.textContent = '征召';
  const desc = document.createElement('p');
  desc.textContent = `${lordName} 征召你进攻「${cityName}」。领命后在攻打面板的己方页选择要交出的守军或驻军。`;
  const clockLine = document.createElement('p');
  clockLine.className = 'conscript-clock-line';
  clockLine.append('剩余 ');
  const clock = document.createElement('strong');
  clock.dataset.conscriptClock = '1';
  clock.textContent = String(orderSecondsLeft(order));
  clockLine.append(clock, ' 秒。超时未就绪，则把你的全部守军和驻军设为征调部队。');
  const hint = document.createElement('p');
  hint.className = 'attack-hint';
  hint.dataset.conscriptDefyHint = '1';
  const error = document.createElement('p');
  error.className = 'attack-error hidden';
  error.dataset.conscriptError = '1';
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const defy = document.createElement('button');
  defy.type = 'button';
  defy.className = 'ghost';
  defy.dataset.conscriptDefy = '1';
  defy.textContent = '抗命';
  const obey = document.createElement('button');
  obey.type = 'button';
  obey.className = 'primary';
  obey.dataset.conscriptObey = '1';
  obey.textContent = '领命';
  defy.addEventListener('click', submitConscriptDefy);
  obey.addEventListener('click', acceptConscript);
  actions.append(defy, obey);
  card.append(title, desc, clockLine, hint, error, actions);
  el.append(card);
  modalHost().append(el);
  conscriptPopup = el;
  renderConscriptActions();
  renderConscriptClock();
  stopMobilizeClock();
  mobilizeClock = setInterval(() => {
    renderConscriptClock();
    if (mobilizeOpen) renderMobilizeClock();
  }, 250);
}

function closeMobilizePanel() {
  if (!refs.mobilizePanel) return;
  stopMobilizeClock();
  refs.mobilizePanel.classList.add('hidden');
  refs.mobilizePanel.setAttribute('aria-hidden', 'true');
  mobilizeOpen = false;
  mobilizeBusy = false;
  mobilizeSubmitted = false;
  currentOrder = null;
  mobilizeRows = [];
  setMobilizeError('');
}

function orderTargetCity(order) {
  const id = String(order.targetCityId || order.cityId || '');
  return {
    id,
    name: order.targetCityName || order.cityName || '目标城池',
    x: Number(order.x),
    y: Number(order.y),
  };
}

function renderMobilizeTarget() {
  const order = currentOrder;
  if (!order) return;
  const city = orderTargetCity(order);
  if (refs.moTargetName) {
    const hasCore = Number.isInteger(city.x) && Number.isInteger(city.y) && city.x >= 0 && city.y >= 0;
    refs.moTargetName.textContent = hasCore ? `「${city.name}」核心 (${city.x}, ${city.y})` : `「${city.name}」`;
  }
  if (refs.moTargetMeta) {
    const owner = (roundRoster.players || []).find((player) => {
      if (!player) return false;
      const cities = Array.isArray(player.cities) && player.cities.length
        ? player.cities
        : player.city
          ? [player.city]
          : [];
      return cities.some((item) => item && item.id === city.id);
    });
    refs.moTargetMeta.textContent = owner ? `守军 ${owner.name}` : '无守军 · 中立城池';
  }
}

function mobilizeTotal() {
  let selected = 0;
  let available = 0;
  for (const row of mobilizeRows) {
    available += row.src.troops;
    if (row.checkbox.checked) selected += Math.max(0, Math.round(numberOrZero(row.input.value)));
  }
  return { selected, available };
}

function updateMobilizeTotal() {
  const { selected, available } = mobilizeTotal();
  if (refs.moSourceTotal) refs.moSourceTotal.textContent = `已选 ${selected} / 可用 ${available}`;
}

function renderMobilizeSources() {
  if (!refs.moSources) return;
  const order = currentOrder;
  mobilizeRows = [];
  refs.moSources.textContent = '';
  if (!order) return;

  const sources = collectMobilizeSources(orderTargetCity(order));
  if (!sources.length) {
    const li = document.createElement('li');
    li.className = 'pp-empty';
    li.textContent = '你名下没有能出兵的城池：城池需要有兵、未在交战中，并且能走到目标城池。';
    refs.moSources.append(li);
    updateMobilizeTotal();
    return;
  }

  for (const src of sources) {
    const row = document.createElement('li');
    row.className = 'ap-source-row';

    const line = document.createElement('div');
    line.className = 'ap-source-line';

    const label = document.createElement('label');
    label.className = 'ap-source-main';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'ap-source-check';
    const name = document.createElement('span');
    name.className = 'ap-source-name';
    name.textContent = src.name;
    label.append(checkbox, name);

    const amount = document.createElement('input');
    amount.type = 'number';
    amount.className = 'ap-source-amount';
    const maxSend = src.troops - 1;
    const decoyHome = src.isMain === true && myDecoys.count > 0;
    const canSend = maxSend >= 1 || decoyHome;
    amount.min = decoyHome ? '0' : '1';
    amount.max = String(Math.max(decoyHome ? 0 : 1, maxSend));
    amount.step = '1';
    amount.value = maxSend >= 1 ? String(maxSend) : '0';
    amount.disabled = !canSend;
    checkbox.checked = canSend;
    checkbox.disabled = !canSend;

    line.append(label, amount);

    const meta = document.createElement('span');
    meta.className = 'ap-source-meta';
    meta.textContent = maxSend >= 1
      ? `可出 1–${maxSend} · 城内 ${src.troops} · ${src.steps} 格${src.ms ? ` ≈ ${src.ms} 毫秒` : ''}`
      : (decoyHome
        ? `城内 ${src.troops}，须留下至少 1 兵。可以只带疑兵 ${myDecoys.count}`
        : `城内 ${src.troops}，须留下至少 1 兵，不能出兵`);

    let decoy = null;
    row.append(line, meta);
    if (decoyHome) {
      const decoyLabel = document.createElement('label');
      decoyLabel.className = 'ap-decoy-toggle';
      decoy = document.createElement('input');
      decoy.type = 'checkbox';
      decoy.className = 'ap-decoy-check';
      const decoyText = document.createElement('span');
      decoyText.textContent = `一并加入疑兵 ${myDecoys.count}`;
      decoyLabel.append(decoy, decoyText);
      decoyLabel.addEventListener('click', (event) => event.stopPropagation());
      decoy.addEventListener('change', updateMobilizeTotal);
      row.classList.add('has-decoy');
      row.append(decoyLabel);
    }
    refs.moSources.append(row);
    mobilizeRows.push({ src, checkbox, input: amount, decoy, row });

    checkbox.addEventListener('change', () => {
      amount.disabled = !checkbox.checked;
      row.classList.toggle('off', !checkbox.checked);
      updateMobilizeTotal();
    });
    amount.addEventListener('input', updateMobilizeTotal);
  }
  updateMobilizeTotal();
}

function renderMobilizePanel() {
  const order = currentOrder;
  if (!order || !refs.mobilizePanel) return;
  setMobilizeError('');
  renderMobilizeTarget();
  renderMobilizeSources();
  renderMobilizeClock();
  if (refs.moReadyBtn) refs.moReadyBtn.disabled = false;
  stopMobilizeClock();
  mobilizeClock = setInterval(renderMobilizeClock, 250);
}

function openMobilizePanel(order) {
  if (!order || !refs.mobilizePanel) return;
  const same = mobilizeOpen && currentOrder && currentOrder.orderId === order.orderId;
  currentOrder = order;
  if (!same) {
    mobilizeRows = [];
    mobilizeBusy = false;
    mobilizeSubmitted = false;
  }
  mobilizeOpen = true;
  refs.mobilizePanel.classList.remove('hidden');
  refs.mobilizePanel.setAttribute('aria-hidden', 'false');
  notifyPanelOpen('mobilize');
  renderMobilizePanel();
}

function submitMobilize() {
  const order = currentOrder;
  if (!order || mobilizeBusy) return false;
  const chosen = [];
  let total = 0;
  const checkedRows = mobilizeRows.filter((row) => row.checkbox.checked);
  if (!checkedRows.length) {
    setMobilizeError('请至少勾选一座要出兵的城池。');
    return false;
  }
  for (const row of checkedRows) {
    const value = Math.round(numberOrZero(row.input.value));
    const stock = row.src.troops;
    const withDecoys = !!(row.decoy && row.decoy.checked);
    if (withDecoys && value === 0) {
      chosen.push({ type: 'city', cityId: row.src.cityId, troops: 0, decoys: true });
      total += myDecoys.count;
      continue;
    }
    if (!Number.isFinite(value) || value <= 0 || value >= stock) {
      setMobilizeError(`「${row.src.name}」出兵数量须大于 0 且小于该城兵力 ${stock}。`);
      row.input.focus();
      row.input.select();
      return false;
    }
    chosen.push({ type: 'city', cityId: row.src.cityId, troops: value, decoys: withDecoys });
    total += value + (withDecoys ? myDecoys.count : 0);
  }
  setMobilizeError('');
  mobilizeBusy = true;
  mobilizeSubmitted = true;
  if (refs.moReadyBtn) refs.moReadyBtn.disabled = true;
  net.send({ t: 'vassal-order-reply', orderId: order.orderId, action: 'ready', sources: chosen, troops: total });
  return true;
}

export function showVassalOrder(order) {
  if (!order) return;
  if (orderSecondsLeft(order) <= 0) {
    closeConscriptPopup();
    if (mobilizeOpen) closeMobilizePanel();
    return;
  }
  if (mobilizeOpen) closeMobilizePanel();
  openConscriptPopup(order);
}

/* ------------------------------- 驰援 ------------------------------- */

const reliefByVassal = new Map();
const aidByTarget = new Map();
let reliefOrder = null;
let reliefOpen = false;
let reliefRows = [];
let reliefBusy = false;
let reliefButtonClock = null;
let reliefInviteEl = null;
let aidInviteEl = null;

function reliefSecondsLeft(until) {
  return Math.max(0, Math.ceil((Number(until) - Date.now()) / 1000));
}

function lordCityUnderAttack() {
  const ids = new Set();
  const self = (roundRoster.players || []).find((player) => player && player.id === me.id);
  const owned = [];
  if (self && Array.isArray(self.cities)) owned.push(...self.cities);
  else if (self && self.city) owned.push(self.city);
  if (Array.isArray(myCities.list)) owned.push(...myCities.list);
  for (const city of owned) {
    if (city && city.id) ids.add(String(city.id));
  }
  return (marchView.battles || []).some((battle) => battle && battle.field !== true && ids.has(String(battle.cityId || '')));
}

function paintReliefButton(btn, vassalId) {
  const id = String(vassalId || '');
  const row = reliefByVassal.get(id) || null;
  btn.classList.remove('is-relief-rejected', 'is-relief-aiding');
  if (!row || row.status === 'idle') {
    const attacked = lordCityUnderAttack();
    btn.textContent = '驰援';
    btn.disabled = !attacked;
    btn.title = attacked ? '向这名玩家请求驰援' : '你的主城或副城没有正在被攻击';
    return;
  }
  if (row.status === 'pending') {
    btn.textContent = '等待';
    btn.disabled = true;
    return;
  }
  if (row.status === 'rejected') {
    const left = reliefSecondsLeft(row.until);
    if (left <= 0) {
      reliefByVassal.delete(id);
      const attacked = lordCityUnderAttack();
      btn.textContent = '驰援';
      btn.disabled = !attacked;
      btn.title = attacked ? '向这名玩家请求驰援' : '你的主城或副城没有正在被攻击';
      return;
    }
    btn.textContent = `拒绝 ${left}s`;
    btn.disabled = true;
    btn.classList.add('is-relief-rejected');
    return;
  }
  btn.textContent = '驰援中';
  btn.disabled = true;
  btn.classList.add('is-relief-aiding');
}

export function createReliefButton(row) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'ap-vassal-relief';
  btn.dataset.reliefBtn = row.vassalId || '';
  btn.addEventListener('click', () => {
    if (btn.disabled) return;
    net.send({ t: 'relief-request', vassalId: row.vassalId });
  });
  paintReliefButton(btn, row.vassalId);
  return btn;
}

function paintAidButton(btn, targetId) {
  const id = String(targetId || '');
  const row = aidByTarget.get(id) || null;
  btn.classList.remove('is-relief-rejected', 'is-relief-aiding');
  if (id && String(id) === String(me.id)) {
    btn.textContent = '求援';
    btn.disabled = true;
    btn.title = '不能向自己求援';
    return;
  }
  if (!row || row.status === 'idle') {
    const attacked = lordCityUnderAttack();
    btn.textContent = '求援';
    btn.disabled = !attacked;
    btn.title = attacked ? '向这名玩家求援' : '你的城池没有正在被攻击';
    return;
  }
  if (row.status === 'pending') {
    btn.textContent = '等待';
    btn.disabled = true;
    btn.title = '正在等待对方回应';
    return;
  }
  if (row.status === 'rejected') {
    const left = reliefSecondsLeft(row.until);
    if (left <= 0) {
      aidByTarget.delete(id);
      const attacked = lordCityUnderAttack();
      btn.textContent = '求援';
      btn.disabled = !attacked;
      btn.title = attacked ? '向这名玩家求援' : '你的城池没有正在被攻击';
      return;
    }
    btn.textContent = `拒绝 ${left}s`;
    btn.disabled = true;
    btn.classList.add('is-relief-rejected');
    btn.title = `${left} 秒后可以再次求援`;
    return;
  }
  btn.textContent = '求援中';
  btn.disabled = true;
  btn.classList.add('is-relief-aiding');
  btn.title = '对方正在出兵';
}

export function buildAidButton(targetId) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.dataset.aidBtn = targetId || '';
  btn.addEventListener('click', () => {
    if (btn.disabled) return;
    net.send({ t: 'aid-request', targetId });
  });
  paintAidButton(btn, targetId);
  return btn;
}

/** 求援对象：自己的领主，以及同一领主下的内阁。 */
function aidRequestTargets() {
  const mine = (relations.list || []).find((row) => row && String(row.vassalId) === String(me.id));
  if (!mine || !mine.lordId) return [];
  const targets = [{ id: String(mine.lordId), name: mine.lordName || '领主', role: '领主' }];
  const seen = new Set([String(mine.lordId), String(me.id)]);
  for (const row of relations.list || []) {
    if (!row || row.cabinet !== true || String(row.lordId) !== String(mine.lordId)) continue;
    const id = String(row.vassalId || '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    targets.push({ id, name: row.vassalName || '内阁', role: '内阁' });
  }
  return targets;
}

let cityAidMenuCloser = null;

export function closeCityAidMenu() {
  const menu = document.getElementById('cityInfoAidMenu');
  if (cityAidMenuCloser) {
    document.removeEventListener('click', cityAidMenuCloser);
    cityAidMenuCloser = null;
  }
  if (menu) menu.remove();
}

function openCityAidMenu(anchor, targets) {
  closeCityAidMenu();
  const menu = document.createElement('div');
  menu.id = 'cityInfoAidMenu';
  menu.className = 'city-info-aid-menu';
  for (const target of targets) {
    const row = document.createElement('div');
    row.className = 'city-info-aid-row';
    const name = document.createElement('span');
    name.textContent = `${target.role} · ${target.name}`;
    row.append(name, buildAidButton(target.id));
    menu.append(row);
  }
  document.body.append(menu);
  const rect = anchor.getBoundingClientRect();
  menu.style.left = `${toLayoutX(Math.max(8, rect.left))}px`;
  menu.style.top = `${toLayoutY(rect.bottom + 4)}px`;
  cityAidMenuCloser = (event) => {
    if (event.target instanceof Element && event.target.closest('#cityInfoAidMenu, #cityInfoAction')) return;
    closeCityAidMenu();
  };
  setTimeout(() => document.addEventListener('click', cityAidMenuCloser), 0);
}

/** 自己的城被攻打时，从城池信息标签发起求援。只有领主就直接发，还有内阁时先选人。 */
export function beginCityAid(anchor) {
  const targets = aidRequestTargets();
  if (!targets.length) {
    showNotice('只有附庸或内阁可以向领主或内阁求援');
    return;
  }
  if (targets.length === 1) {
    closeCityAidMenu();
    net.send({ t: 'aid-request', targetId: targets[0].id });
    return;
  }
  openCityAidMenu(anchor, targets);
}

function paintAidCancelButton(btn, targetId) {
  const row = aidByTarget.get(String(targetId || '')) || null;
  const active = !!(row && (row.status === 'pending' || row.status === 'aiding'));
  btn.disabled = !active;
  btn.title = active ? '取消这次求援' : '还没有进行中的求援';
}

export function prepareAidCancelButton(btn, targetId) {
  btn.dataset.aidCancel = String(targetId || '');
  paintAidCancelButton(btn, targetId);
}

function tickReliefUi() {
  for (const btn of document.querySelectorAll('[data-relief-btn]')) paintReliefButton(btn, btn.dataset.reliefBtn);
  for (const btn of document.querySelectorAll('[data-aid-btn]')) paintAidButton(btn, btn.dataset.aidBtn);
  for (const btn of document.querySelectorAll('[data-aid-cancel]')) paintAidCancelButton(btn, btn.dataset.aidCancel);
  if (reliefOpen) renderReliefClock();
}

function setReliefError(text) {
  if (!refs.rfError) return;
  refs.rfError.textContent = text || '';
  refs.rfError.classList.toggle('hidden', !text);
}

function closeReliefInvite() {
  if (reliefInviteEl) reliefInviteEl.remove();
  reliefInviteEl = null;
}

function closeAidInvite() {
  if (aidInviteEl) aidInviteEl.remove();
  aidInviteEl = null;
}

function paintReliefChrome() {
  const aid = reliefOrder && reliefOrder.mode === 'aid';
  const title = document.getElementById('rfTitle');
  if (title) title.textContent = aid ? '求援目标' : '驰援目标';
  if (refs.reliefPanel) refs.reliefPanel.setAttribute('aria-label', aid ? '求援' : '驰援');
  if (refs.rfDispatchBtn && !reliefBusy) refs.rfDispatchBtn.textContent = aid ? '支援出兵' : '出兵';
}

function closeReliefPanel() {
  reliefOpen = false;
  reliefBusy = false;
  reliefOrder = null;
  reliefRows = [];
  if (!refs.reliefPanel) return;
  refs.reliefPanel.classList.add('hidden');
  refs.reliefPanel.setAttribute('aria-hidden', 'true');
  paintReliefChrome();
  setReliefError('');
}

function cityStockTroops(city) {
  const stock = city && city.resources && typeof city.resources === 'object' ? city.resources : null;
  const raw = stock ? stock.troops : city && city.troops;
  return Math.max(0, Math.floor(numberOrZero(raw)));
}

function reliefOwnCities() {
  if (Array.isArray(myCities.list) && myCities.list.length) return myCities.list.filter(Boolean);
  const self = (roundRoster.players || []).find((player) => player && player.id === me.id);
  return self && Array.isArray(self.cities) ? self.cities.filter(Boolean) : [];
}

function cityIsInBattle(cityId) {
  return (marchView.battles || []).some((battle) => battle && !battle.field && String(battle.cityId || '') === String(cityId || ''));
}

function renderReliefClock() {
  if (!reliefOpen || !reliefOrder) return;
  const left = reliefSecondsLeft(reliefOrder.dispatchBy);
  if (refs.rfClockValue) refs.rfClockValue.textContent = String(left);
  if (left <= 0 && refs.rfDispatchBtn) refs.rfDispatchBtn.disabled = true;
}

function renderReliefTargets() {
  if (!refs.rfTargets || !reliefOrder) return;
  const cities = Array.isArray(reliefOrder.cities) ? reliefOrder.cities : [];
  const selected = reliefOrder.targetCityId || (cities[0] && cities[0].id) || '';
  refs.rfTargets.replaceChildren();
  if (refs.rfLordName) refs.rfLordName.textContent = `${reliefOrder.lordName || '领主'} 的城池正在被攻击`;
  if (!cities.length) {
    const empty = document.createElement('span');
    empty.textContent = '交战已经结束';
    refs.rfTargets.append(empty);
    return;
  }
  for (const city of cities) {
    const label = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'relief-target';
    radio.value = city.id || '';
    radio.checked = city.id === selected;
    radio.addEventListener('change', () => {
      if (reliefOrder) reliefOrder.targetCityId = city.id;
    });
    const text = document.createElement('span');
    text.textContent = city.name || '城池';
    label.append(radio, text);
    refs.rfTargets.append(label);
  }
  if (reliefOrder && !reliefOrder.targetCityId && cities[0]) reliefOrder.targetCityId = cities[0].id;
}

function renderReliefSources() {
  if (!reliefOpen || !refs.rfSources || !reliefOrder) return;
  const active = document.activeElement;
  const activeKey = active instanceof HTMLInputElement ? active.dataset.reliefKey || '' : '';
  const kept = new Map();
  for (const row of reliefRows) {
    kept.set(row.key, {
      checked: row.checkbox ? row.checkbox.checked : false,
      value: row.input ? row.input.value : '',
    });
  }
  reliefRows = [];
  refs.rfSources.replaceChildren();
  const cities = reliefOwnCities().filter((city) => city && city.id && !cityIsInBattle(city.id) && cityStockTroops(city) > 0);
  const garrisons = (marchView.marches || []).filter((march) => march && march.isOwn === true && march.status === 'garrison' && !march.battleId && numberOrZero(march.troops) > 0);
  if (!cities.length && !garrisons.length) {
    const empty = document.createElement('li');
    empty.className = 'pp-empty';
    empty.textContent = '没有可出的城池守军或驻扎部队。倒计时结束时，服务端会再检查一次。';
    refs.rfSources.append(empty);
    return;
  }
  for (const city of cities) {
    const troops = cityStockTroops(city);
    const key = `city:${city.id}`;
    const previous = kept.get(key);
    const row = document.createElement('li');
    row.className = 'ap-source-row';
    const line = document.createElement('div');
    line.className = 'ap-source-line';
    const name = document.createElement('span');
    name.className = 'ap-source-name';
    name.textContent = `${city.name || '城池'}${city.isMain ? ' · 主城' : ''}`;
    const amount = document.createElement('input');
    amount.type = 'number';
    amount.className = 'ap-source-amount';
    amount.min = '0';
    amount.max = String(troops);
    amount.step = '1';
    amount.dataset.reliefKey = key;
    amount.value = previous ? previous.value : String(troops);
    line.append(name, amount);
    const meta = document.createElement('span');
    meta.className = 'ap-source-meta';
    meta.textContent = `守军 ${troops}，可出 0–${troops}`;
    row.append(line, meta);
    refs.rfSources.append(row);
    reliefRows.push({ key, kind: 'city', id: city.id, troops, input: amount });
  }
  for (const march of garrisons) {
    const troops = Math.max(0, Math.floor(numberOrZero(march.troops)));
    const key = `garrison:${march.id}`;
    const previous = kept.get(key);
    const cell = march.target || march.from || {};
    const where = Number.isInteger(Number(cell.x)) && Number.isInteger(Number(cell.y)) ? ` (${cell.x}, ${cell.y})` : '';
    const row = document.createElement('li');
    row.className = 'ap-source-row';
    const line = document.createElement('div');
    line.className = 'ap-source-line';
    const label = document.createElement('label');
    label.className = 'ap-source-main';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'ap-source-check';
    checkbox.checked = previous ? previous.checked : true;
    const name = document.createElement('span');
    name.className = 'ap-source-name';
    name.textContent = `驻扎部队${where}`;
    label.append(checkbox, name);
    line.append(label);
    const meta = document.createElement('span');
    meta.className = 'ap-source-meta';
    meta.textContent = `全部 ${troops} 兵，不可拆分`;
    row.append(line, meta);
    refs.rfSources.append(row);
    reliefRows.push({ key, kind: 'garrison', id: march.id, troops, checkbox });
  }
  if (activeKey) {
    const next = refs.rfSources.querySelector(`[data-relief-key="${CSS.escape(activeKey)}"]`);
    if (next instanceof HTMLElement) next.focus();
  }
}

function openReliefPanel(order) {
  if (!order || !refs.reliefPanel) return;
  closeReliefInvite();
  closeAidInvite();
  const previous = reliefOrder;
  const same = reliefOpen && previous && previous.orderId === order.orderId;
  reliefOrder = {
    orderId: order.orderId,
    mode: order.mode === 'aid' ? 'aid' : 'relief',
    lordName: order.lordName || (previous && previous.lordName) || '领主',
    cities: Array.isArray(order.cities) ? order.cities : [],
    targetCityId: (same && previous.targetCityId) || order.targetCityId || '',
    dispatchBy: Number(order.dispatchBy) || (previous && previous.dispatchBy) || 0,
  };
  if (!same) {
    reliefRows = [];
    reliefBusy = false;
  }
  reliefOpen = true;
  refs.reliefPanel.classList.remove('hidden');
  refs.reliefPanel.setAttribute('aria-hidden', 'false');
  notifyPanelOpen('relief');
  setReliefError('');
  paintReliefChrome();
  renderReliefTargets();
  renderReliefSources();
  renderReliefClock();
  if (refs.rfDispatchBtn) refs.rfDispatchBtn.disabled = reliefSecondsLeft(reliefOrder.dispatchBy) <= 0;
}

function openReliefInvite(order) {
  if (!order) return;
  closeReliefInvite();
  if (reliefOpen) closeReliefPanel();
  const cities = Array.isArray(order.cities) ? order.cities : [];
  const names = cities.map((city) => `「${city.name || '城池'}」`).join('、') || '城池';
  const el = document.createElement('div');
  el.className = 'modal-mask';
  const card = document.createElement('div');
  card.className = 'modal-card';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', '驰援');
  const title = document.createElement('h2');
  title.textContent = '驰援';
  const desc = document.createElement('p');
  desc.textContent = `${order.lordName || '领主'} 的${names}正在被攻击，请求你驰援。`;
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const reject = document.createElement('button');
  reject.type = 'button';
  reject.className = 'ghost';
  reject.textContent = '拒绝';
  const accept = document.createElement('button');
  accept.type = 'button';
  accept.textContent = '同意';
  reject.addEventListener('click', () => {
    net.send({ t: 'relief-reply', orderId: order.orderId, action: 'reject' });
    closeReliefInvite();
  });
  accept.addEventListener('click', () => {
    accept.disabled = true;
    reject.disabled = true;
    net.send({ t: 'relief-reply', orderId: order.orderId, action: 'accept' });
  });
  actions.append(reject, accept);
  card.append(title, desc, actions);
  el.append(card);
  modalHost().append(el);
  reliefInviteEl = el;
}

function openAidInvite(order) {
  if (!order) return;
  closeAidInvite();
  if (reliefOpen) closeReliefPanel();
  const cities = Array.isArray(order.cities) ? order.cities : [];
  const names = cities.map((city) => `「${city.name || '城池'}」`).join('、') || '城池';
  const el = document.createElement('div');
  el.className = 'modal-mask';
  const card = document.createElement('div');
  card.className = 'modal-card';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', '求援');
  const title = document.createElement('h2');
  title.textContent = '求援';
  const desc = document.createElement('p');
  desc.textContent = `${order.requesterName || '附庸'} 的${names}正在被攻击，请求你支援。同意后在驰援面板里出兵。`;
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const reject = document.createElement('button');
  reject.type = 'button';
  reject.className = 'ghost';
  reject.textContent = '拒绝';
  const accept = document.createElement('button');
  accept.type = 'button';
  accept.textContent = '同意';
  reject.addEventListener('click', () => {
    net.send({ t: 'relief-reply', orderId: order.orderId, action: 'reject' });
    closeAidInvite();
  });
  accept.addEventListener('click', () => {
    accept.disabled = true;
    reject.disabled = true;
    net.send({ t: 'relief-reply', orderId: order.orderId, action: 'accept' });
  });
  actions.append(reject, accept);
  card.append(title, desc, actions);
  el.append(card);
  modalHost().append(el);
  aidInviteEl = el;
}

function applyAidStatus(msg) {
  const id = String(msg && msg.targetId || '');
  if (!id) return;
  if (!msg.status || msg.status === 'idle') aidByTarget.delete(id);
  else aidByTarget.set(id, { status: msg.status, until: Number(msg.until) || 0, orderId: msg.orderId || '' });
  for (const btn of document.querySelectorAll(`[data-aid-btn="${CSS.escape(id)}"]`)) paintAidButton(btn, id);
  for (const btn of document.querySelectorAll(`[data-aid-cancel="${CSS.escape(id)}"]`)) paintAidCancelButton(btn, id);
}

function submitRelief() {
  if (!reliefOrder || reliefBusy || !reliefOpen) return;
  if (reliefSecondsLeft(reliefOrder.dispatchBy) <= 0) return;
  const chosen = refs.rfTargets && refs.rfTargets.querySelector('input[name="relief-target"]:checked');
  const targetCityId = chosen ? chosen.value : reliefOrder.targetCityId;
  const cities = [];
  const garrisons = [];
  for (const row of reliefRows) {
    if (row.kind === 'garrison') {
      if (row.checkbox && row.checkbox.checked) garrisons.push(row.id);
      continue;
    }
    const value = Math.round(numberOrZero(row.input && row.input.value));
    if (value <= 0) continue;
    if (value > row.troops) {
      setReliefError(`「出兵数量」不能超过守军 ${row.troops}`);
      if (row.input) row.input.focus();
      return;
    }
    cities.push({ cityId: row.id, troops: value });
  }
  if (!cities.length && !garrisons.length) {
    setReliefError('请填写守军出兵数量，或勾选驻扎部队。');
    return;
  }
  setReliefError('');
  reliefBusy = true;
  if (refs.rfDispatchBtn) refs.rfDispatchBtn.disabled = true;
  net.send({
    t: 'relief-dispatch',
    orderId: reliefOrder.orderId,
    targetCityId,
    cities,
    garrisons,
  });
}

function applyReliefStatus(msg) {
  const id = String(msg && msg.vassalId || '');
  if (!id) return;
  if (!msg.status || msg.status === 'idle') reliefByVassal.delete(id);
  else reliefByVassal.set(id, { status: msg.status, until: Number(msg.until) || 0, orderId: msg.orderId || '' });
  const btn = document.querySelector(`[data-relief-btn="${CSS.escape(id)}"]`);
  if (btn) paintReliefButton(btn, id);
}

/* ------------------------------- 接线 ------------------------------- */

export function initVassal() {
  ensureCabinetApplyTimer();
  if (!attackerBreak.watching && document.body) {
    attackerBreak.watching = true;
    const observer = new MutationObserver(() => {
      queueMicrotask(attackerBreakRemoved);
    });
    observer.observe(document.body, { childList: true });
  }
  const subordinateBtn = refs.gameOps && refs.gameOps.querySelector('[data-action="subordinate"]');
  if (refs.raiseVassalRebelBtn && refs.raiseVassalRebelBtn.dataset.bound !== '1') {
    refs.raiseVassalRebelBtn.dataset.bound = '1';
    refs.raiseVassalRebelBtn.addEventListener('click', () => openRaiseRebelPrice('vassal'));
  }
  if (refs.raiseCabinetRebelBtn && refs.raiseCabinetRebelBtn.dataset.bound !== '1') {
    refs.raiseCabinetRebelBtn.dataset.bound = '1';
    refs.raiseCabinetRebelBtn.addEventListener('click', () => openRaiseRebelPrice('cabinet'));
  }
  if (refs.disbandCabinetBtn && refs.disbandCabinetBtn.dataset.bound !== '1') {
    refs.disbandCabinetBtn.dataset.bound = '1';
    refs.disbandCabinetBtn.addEventListener('click', () => {
      if (refs.disbandCabinetBtn.disabled) return;
      openDisbandCabinet();
    });
  }

  if (subordinateBtn && subordinateBtn.dataset.vassalPanelBound !== '1') {
    subordinateBtn.dataset.vassalPanelBound = '1';
    subordinateBtn.addEventListener('click', toggleVassalPanel);
  }
  if (refs.moReadyBtn && refs.moReadyBtn.dataset.bound !== '1') {
    refs.moReadyBtn.dataset.bound = '1';
    refs.moReadyBtn.addEventListener('click', () => submitMobilize());
  }
  if (refs.rfDispatchBtn && refs.rfDispatchBtn.dataset.bound !== '1') {
    refs.rfDispatchBtn.dataset.bound = '1';
    refs.rfDispatchBtn.addEventListener('click', () => submitRelief());
  }
  if (!reliefButtonClock) reliefButtonClock = setInterval(tickReliefUi, 250);
  for (const btn of [refs.vassalTabDiplomacyBtn, refs.vassalTabVassalsBtn, refs.vassalTabCabinetBtn, refs.vassalTabSelfBtn, refs.vassalTabBadgeBtn]) {
    if (!btn || btn.dataset.bound === '1') continue;
    btn.dataset.bound = '1';
    btn.addEventListener('click', () => {
      showVassalTab(btn.dataset.vassalTab);
    });
  }
  const badgeColor = document.getElementById('factionBadgeColor');
  const badgeText = document.getElementById('factionBadgeText');
  const badgeTextColor = document.getElementById('factionBadgeTextColor');
  const badgeSave = document.getElementById('factionBadgeSave');
  const badgeReset = document.getElementById('factionBadgeReset');
  if (badgeColor && badgeColor.dataset.bound !== '1') {
    badgeColor.dataset.bound = '1';
    badgeColor.addEventListener('input', paintFactionBadgeForm);
  }
  if (badgeText && badgeText.dataset.bound !== '1') {
    badgeText.dataset.bound = '1';
    badgeText.addEventListener('input', paintFactionBadgeForm);
  }
  if (badgeTextColor && badgeTextColor.dataset.bound !== '1') {
    badgeTextColor.dataset.bound = '1';
    badgeTextColor.addEventListener('input', paintFactionBadgeForm);
  }
  if (badgeSave && badgeSave.dataset.bound !== '1') {
    badgeSave.dataset.bound = '1';
    badgeSave.addEventListener('click', () => {
      if (badgeSave.disabled) return;
      sendFactionBadge(
        badgeText ? badgeText.value : '',
        badgeColor ? badgeColor.value : '',
        badgeTextColor ? badgeTextColor.value : '',
      );
    });
  }
  if (badgeReset && badgeReset.dataset.bound !== '1') {
    badgeReset.dataset.bound = '1';
    badgeReset.addEventListener('click', () => {
      if (badgeReset.disabled) return;
      if (badgeText) badgeText.value = '';
      if (badgeTextColor) badgeTextColor.value = DEFAULT_BADGE_TEXT;
      sendFactionBadge('', '', '');
    });
  }
  registerFactionOpener((tab) => {
    if (!tab) {
      setPanelOpen(false);
      return;
    }
    vassalTab = normalizeVassalTab(tab);
    setPanelOpen(true);
  });
  if (refs.vassalApplyBtn && refs.vassalApplyBtn.dataset.bound !== '1') {
    refs.vassalApplyBtn.dataset.bound = '1';
    refs.vassalApplyBtn.addEventListener('click', () => {
      if (refs.vassalApplyBtn.disabled) return;
      net.send({ t: 'vassal-cabinet-apply' });
    });
  }
  if (refs.vassalRebelBtn && refs.vassalRebelBtn.dataset.vassalRebelBound !== '1') {
    refs.vassalRebelBtn.dataset.vassalRebelBound = '1';
    refs.vassalRebelBtn.addEventListener('click', () => {
      const lordRow = (relations.list || []).find((r) => r && r.vassalId === me.id);
      if (lordRow) openRebel(lordRow);
    });
  }

  onPanelOpen((source) => {
    if (source !== 'vassal') setPanelOpen(false);
  });

  net.on('vassal-garrison-deadline', (msg) => {
    if (!msg || !offer || String(offer.offerId) !== String(msg.offerId)) return;
    if (!activeModal || activeModal.kind !== 'seize-garrison') return;
    const until = Number(msg.garrisonExpiresAt);
    if (Number.isFinite(until) && until > serverWallNow()) seizeDeadline = until;
  });
  net.on('vassal-offer', (msg) => {
    if (
      msg
      && offer
      && seizeUi
      && String(msg.offerId) === String(offer.offerId)
      && mask
      && activeModal
      && activeModal.kind === 'seize-garrison'
    ) {
      offer = Object.assign(offer, msg);
      seizeUi.applyRows(msg.garrisonMarches);
      return;
    }
    openChoice(msg);
  });
  net.on('vassal-defender-wait', (msg) => {
    if (!msg) return;
    if (msg.canVassal !== false) openDefenderWait(msg);
    else openDefenderNotice(msg);
  });
  net.on('vassal-order', showVassalOrder);
  net.on('relief-status', applyReliefStatus);
  net.on('aid-status', applyAidStatus);
  net.on('relief-invite', openReliefInvite);
  net.on('aid-invite', openAidInvite);
  net.on('relief-open', openReliefPanel);
  net.on('relief-close', (msg) => {
    const orderId = msg && msg.orderId;
    if (!orderId || (reliefOrder && reliefOrder.orderId === orderId)) closeReliefPanel();
    closeReliefInvite();
    closeAidInvite();
    if (msg && msg.text) showNotice(msg.text);
  });
  net.on('relief-error', (msg) => {
    reliefBusy = false;
    if (refs.rfDispatchBtn) refs.rfDispatchBtn.disabled = reliefOrder ? reliefSecondsLeft(reliefOrder.dispatchBy) <= 0 : false;
    setReliefError((msg && msg.text) || '出兵失败');
    if (msg && msg.text) showNotice(msg.text);
  });
  net.on('march-state', () => {
    if (reliefOpen) schedulePaint(renderReliefSources);
  });
  window.addEventListener('rts:map-city', (event) => {
    const detail = event.detail || {};
    chooseGiftCity(detail.x, detail.y);
  });

  net.on('vassal-deprived', (msg) => openDeprivedNotice(msg && msg.text));
  net.on('vassal-cabinet-notice', (msg) => openCabinetNotice(msg && msg.text, msg && msg.lordName));
  net.on('vassal-gift-notice', openGiftNotice);
  net.on('vassal-gift-offer', showCityGiftOffer);
  net.on('vassal-cabinet-apply', showCabinetApply);
  net.on('vassal-cabinet-apply-state', (msg) => {
    cabinetApplyUntil = Number(msg && msg.until) || 0;
    cabinetApplyPendingUntil = Number(msg && msg.pendingExpiresAt) || 0;
    const btn = document.querySelector('[data-cabinet-apply]');
    if (btn) paintCabinetApplyButton(btn);
  });

  net.on('relations', () => {
    if (panelOpen) setTimeout(renderVassalPanel, 0);
    if (vassalTab === 'badge') paintFactionBadgeForm();
    syncTerritoryOutline();
  });
  net.on('resources', () => {
    requestVassalRefresh();
    if (vassalTab === 'badge') paintFactionBadgeForm();
    if (conscriptPopup) schedulePaint(renderConscriptActions);
    if (reliefOpen) schedulePaint(renderReliefSources);
  });

  net.on('vassal-action-result', (msg) => {
    if (!msg) return;
    if (mask && activeModal && msg.action === activeModal.kind) {
      if (!msg.ok) {
        setModalError(msg.text || '操作失败');
        const confirm = mask.querySelector('[data-raise-confirm]');
        if (confirm) confirm.disabled = false;
        return;
      }
      closeModal();
    }
    if (msg.action === 'gift' && giftPick) {
      if (msg.ok) clearGiftPick();
      else giftPick.error = msg.text || '赠送失败';
      renderVassalPanel();
    }
    if (actionPanel && (msg.action === 'tax' || msg.action === 'deprive' || msg.action === 'cabinet')) {
      if (msg.ok) actionPanel = null;
      else actionPanel.error = msg.text || '操作失败';
      renderVassalPanel();
    }
    if (msg.text) showNotice(msg.text);
    // 征调失败时把原因留在攻打面板上，避免只闪一条轻提示看不到
    if (msg.action === 'mobilize' && refs.apError) {
      refs.apError.textContent = msg.ok ? '' : msg.text || '征调失败';
      refs.apError.classList.toggle('hidden', !!msg.ok);
    }
  });

  net.on('vassal-rebel-result', (msg) => {
    if (!msg) return;
    if (mask && activeModal && activeModal.kind === 'rebel') {
      if (!msg.ok) {
        setModalError(msg.text || '叛乱失败');
        return;
      }
      closeModal();
    } else if (msg.ok && (mobilizeOpen || conscriptPopup)) {
      // 叛乱成功时原宗主此前的征调已被服务端取消
      closeConscriptPopup();
      closeMobilizePanel();
    }
    if (msg.text) showNotice(msg.text);
  });

  net.on('vassal-order-result', (msg) => {
    if (!msg) return;
    if (msg.action === 'prepare') {
      mobilizeBusy = false;
      if (!msg.ok && mobilizeOpen) setMobilizeError(msg.text || '领命状态同步失败');
      return;
    }
    if (!msg.action || msg.ok) {
      const text = msg.text || '';
      closeConscriptPopup();
      if (mobilizeOpen) closeMobilizePanel();
      if (text) showNotice(text);
      return;
    }
    mobilizeBusy = false;
    mobilizeSubmitted = false;
    if (conscriptPopup) {
      setConscriptError(msg.text || '操作失败');
      renderConscriptActions();
      return;
    }
    if (mobilizeOpen) {
      setMobilizeError(msg.text || '操作失败');
      if (refs.moReadyBtn) refs.moReadyBtn.disabled = false;
      if (!currentOrder || orderSecondsLeft(currentOrder) <= 0) closeMobilizePanel();
      return;
    }
    if (msg.text) showNotice(msg.text);
  });

  net.on('vassal-offer-close', (msg) => {
    const id = String(msg && msg.offerId || '');
    if (id) closedDefenderBreaks.add(id);
    const dom = document.getElementById('vassalMask');
    const domId = dom && dom.dataset.breakRole === 'defender' ? String(dom.dataset.offerId || '') : '';
    const kind = activeModal && activeModal.kind;
    const defenderModal = kind === 'defender-wait' || kind === 'defender-notice' || !!domId;
    if (!defenderModal) return;
    if (id && domId && domId !== id) return;
    if (id && !domId && offer && offer.offerId && String(offer.offerId) !== id) return;
    stopOfferClock();
    closeModal();
    if (dom && dom.isConnected) dom.remove();
  });
  net.on('vassal-result', (msg) => {
    if (!msg) return;
    if (msg.ok === true) markAttackerBreakSent();
    if (msg.ok !== true) {
      if (msg.action === 'seize' && seizeUi) seizeUi.fail(msg.text);
      return;
    }
    stopOfferClock();
    closeModal();
    if (msg.text) showNotice(msg.text);
  });
  net.on('close', () => {
    attackerBreak.id = '';
    attackerBreak.sent = true;
    stopOfferClock();
    closeModal();
    closeConscriptPopup();
    closeMobilizePanel();
    setPanelOpen(false);
  });
}

