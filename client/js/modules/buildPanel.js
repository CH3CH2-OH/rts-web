/**
 * 建筑子视图（城池面板内）
 * 「城内建造」是开工列表，「城内已建」是这座城已落成和正在施工的城内建筑。
 * 子标签只有一层：城内建造、城外建造、城内已建、城外已建、城防。
 * 面板本身由 playerPanel 统一控制显隐，这里只负责渲染。
 */

import { lobby, myBuildBoost, myBuildings, myCities, myResources, refs, roundClock } from './state.js';
import { bindCardBonusTip, buildingInstanceName, cityOpsOpen, registerCityView, releaseCardBonusTips, selectedCity, selectedCityForBuild, showCityView } from './playerPanel.js';
import { manageModalNote, setManageModalNote } from './modals.js';
import { net } from '../net.js';

const KIND_LABELS = { money: '钱', food: '粮', troops: '兵', honor: '荣誉' };
const RESOURCE_KINDS = ['money', 'food', 'troops', 'honor'];
let worksiteTimer = null;
const cancelingKeys = new Set();

function numberOrZero(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** 建造视图是否真的可见：城池面板和建造子视图都没被收起 */
function viewVisible() {
  return Boolean(
    refs.buildPanel &&
      !refs.buildPanel.classList.contains('hidden') &&
      cityOpsOpen(),
  );
}

function costOf(building) {
  return {
    money: Math.max(0, numberOrZero(building.cost && building.cost.money)),
    food: Math.max(0, numberOrZero(building.cost && building.cost.food)),
    troops: Math.max(0, numberOrZero(building.cost && building.cost.troops)),
    honor: Math.max(0, numberOrZero(building.cost && building.cost.honor)),
  };
}

const RESOURCE_ICON_SVG = {
  money: '<svg class="res-kind-icon money" viewBox="0 0 24 24" role="img" aria-label="钱"><circle cx="12" cy="12" r="9"/><path d="M9 8.5h6M8.5 12h7M12 8.5v8"/></svg>',
  food: '<svg class="res-kind-icon food" viewBox="0 0 24 24" role="img" aria-label="粮"><path d="M12 21V9"/><path d="M12 9c0-3 2-5 5-5 0 3-2 5-5 5Z"/><path d="M12 9c0-3-2-5-5-5 0 3 2 5 5 5Z"/><path d="M12 14c0-2 1.5-3.5 4-3.5 0 2-1.5 3.5-4 3.5Z"/><path d="M12 14c0-2-1.5-3.5-4-3.5 0 2 1.5 3.5 4 3.5Z"/></svg>',
  troops: '<svg class="res-kind-icon troops" viewBox="0 0 24 24" role="img" aria-label="兵"><path d="M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6l7-3Z"/><path d="M12 7v10M8.5 10.5h7"/></svg>',
};

function resourceItem(kind, text) {
  return { kind: RESOURCE_ICON_SVG[kind] ? kind : '', text: kind === 'honor' ? `荣誉 ${text}` : text };
}

function itemLabel(item) {
  return item.kind ? `${KIND_LABELS[item.kind]} ${item.text}` : item.text;
}

/** 开工要花的资源，不含建造时长。 */
const BARRACKS_UNIT = {
  barracks: '步兵',
  archerBarracks: '弓兵',
  cavalryBarracks: '骑兵',
};
const PRODUCE_LABEL = { money: '钱', food: '粮', troops: '兵', stratagem: '计谋' };

function buildingDefOf(id) {
  const list = Array.isArray(lobby.buildings) ? lobby.buildings : [];
  return list.find((item) => item && item.id === id) || null;
}

/** 一座建筑对这座城的加成。建造格和已建造卡片共用。 */
export function buildingCityBonusText(idOrDef) {
  const def = idOrDef && typeof idOrDef === 'object' ? idOrDef : buildingDefOf(idOrDef);
  if (!def) return '没有城池加成';
  const bits = [];
  const output = Math.max(0, Math.round(Number(def.output) || 0));
  const produce = PRODUCE_LABEL[def.produce];
  if (produce && output > 0) bits.push(`每日${produce} +${output}`);
  const unit = BARRACKS_UNIT[def.id];
  if (unit) {
    const upkeep = Math.max(0, Math.round(Number(def.upkeepReduce) || 0));
    const speed = Math.max(0, Math.round(Number(def.marchSpeedBonus) || 0));
    const recruit = Math.max(0, Math.round(Number(def.recruitTimeBonus) || 0));
    if (upkeep > 0) bits.push(`${unit}粮耗 -${upkeep}%`);
    if (speed > 0) bits.push(`${unit}移动 +${speed}%`);
    if (recruit > 0) bits.push(`${unit}招兵时间 -${recruit}%`);
  }
  if (!bits.length) {
    const note = String(def.note || '').trim();
    return note || '没有城池加成';
  }
  return unit
    ? `这座城${bits.join(' · ')}。多座叠加，单项最高 100%`
    : `这座城${bits.join(' · ')}`;
}

function costItems(building) {
  const cost = costOf(building);
  const items = RESOURCE_KINDS.filter((kind) => cost[kind] > 0).map((kind) => resourceItem(kind, String(cost[kind])));
  return items.length ? items : [{ kind: '', text: '免费' }];
}

const LINE_LABELS = { cost: '消耗', time: '耗时' };

const BUILDING_ICON_SVG = {
  field: '<path d="M4 8h16M4 13h16M4 18h16M9 5v16M15 5v16"/><path d="M4 5h16v16H4z"/>',
  market: '<path d="M4 10l2-5h12l2 5"/><path d="M4 10c1.2 1.5 2.8 2.2 4 2.2S10.8 11.5 12 10c1.2 1.5 2.8 2.2 4 2.2S18.8 11.5 20 10"/><path d="M6 12.2V20h12v-7.8"/><path d="M10 20v-4h4v4"/>',
  barracks: '<path d="M4 20V9l8-5 8 5v11"/><path d="M4 12h16"/><path d="M10 20v-5h4v5"/><path d="M12 4v3"/><path d="M12 5h4l-1 1.2L16 7.5h-4"/>',
  shogunate: '<path d="M3 9h18"/><path d="M5 9l2-4h10l2 4"/><path d="M7 9v11M17 9v11"/><path d="M7 20h10"/><path d="M10 20v-5h4v5"/>',
};

function buildingIconKey(building) {
  if (building && BUILDING_ICON_SVG[building.id]) return building.id;
  const name = building && building.name;
  if (name === '田地') return 'field';
  if (name === '坊市') return 'market';
  if (name === '兵营') return 'barracks';
  if (name === '幕府') return 'shogunate';
  return 'field';
}

function buildingIcon(building) {
  const holder = document.createElement('span');
  holder.innerHTML = `<svg class="build-type-icon" viewBox="0 0 24 24" role="img" aria-hidden="true">${BUILDING_ICON_SVG[buildingIconKey(building)]}</svg>`;
  return holder.firstChild;
}

function labeledLine(kind, items) {
  const line = document.createElement('p');
  line.className = `build-card-line is-${kind}`;
  const label = document.createElement('em');
  label.textContent = LINE_LABELS[kind] || '';
  const values = document.createElement('span');
  values.className = 'build-card-values';
  for (const item of items) {
    const bit = document.createElement('b');
    if (item.kind && RESOURCE_ICON_SVG[item.kind]) {
      const holder = document.createElement('span');
      holder.innerHTML = RESOURCE_ICON_SVG[item.kind];
      if (holder.firstChild) bit.append(holder.firstChild);
    }
    bit.append(document.createTextNode(item.text));
    values.append(bit);
  }
  line.append(label, values);
  return line;
}

function formatDuration(seconds) {
  const s = Math.max(0, numberOrZero(seconds));
  if (s < 60) return `${s} 秒`;
  const minutes = Math.floor(s / 60);
  const rest = s % 60;
  return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分`;
}

function serverNowMs() {
  return Date.now() + (Number(roundClock.serverOffsetMs) || 0);
}

/** 主公或内阁正处在「巧匠营建」的加速时间内。 */
function buildBoostActive() {
  return numberOrZero(myBuildBoost.until) > serverNowMs();
}

function boostIcon() {
  const icon = document.createElement('span');
  icon.className = 'build-boost-icon';
  icon.hidden = true;
  icon.title = '巧匠营建：建造加速';
  icon.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6.5 11 12 3 17.5V6.5Z"/><path d="M12 6.5 20 12 12 17.5V6.5Z"/></svg>';
  return icon;
}

/** 在建倒计时。加速期间文字变绿，并在后面露出加速图标。 */
function paintRemain(time, remainMs) {
  if (!time) return;
  let label = time.querySelector('[data-remain]');
  let icon = time.querySelector('.build-boost-icon');
  if (!label || !icon) {
    time.replaceChildren();
    label = document.createElement('span');
    label.dataset.remain = '1';
    icon = boostIcon();
    time.append(label, icon);
  }
  const text = remainMs > 0 ? `剩余 ${formatDuration(Math.ceil(remainMs / 1000))}` : '即将完成';
  if (label.textContent !== text) label.textContent = text;
  const boost = remainMs > 0 && buildBoostActive();
  time.classList.toggle('is-boosted', boost);
  icon.hidden = !boost;
}

/** 最大施工量：每位玩家最多同时施工的建筑数量 */
function maxConcurrentBuilds() {
  const raw = lobby.config && lobby.config.maxConcurrentBuilds;
  return raw === undefined ? 2 : numberOrZero(raw);
}

function cityIdOf(entry) {
  if (entry && entry.cityId) return String(entry.cityId);
  return String((myCities.list[0] && myCities.list[0].id) || '');
}

function countInCity(list, cityId, buildingId) {
  return (Array.isArray(list) ? list : []).filter((entry) => {
    if (!entry || String(entry.cityId || cityIdOf(entry)) !== cityId) return false;
    return !buildingId || entry.id === buildingId;
  }).length;
}

/** 这种建筑在这座城还剩几座 / 单种上限。上限没配时显示不限。已建成和正在施工的都占名额。 */
function typeQuota(city, building) {
  const total = Math.max(0, Math.round(numberOrZero(building && building.maxCount)));
  const owned = city
    ? countInCity(myBuildings.completed, city.id, building.id)
      + countInCity(myBuildings.pending, city.id, building.id)
    : 0;
  if (total <= 0) return { text: '不限', empty: false };
  const left = Math.max(0, total - owned);
  return { text: `${left}/${total}`, empty: left <= 0 };
}

function paintTypeQuota(node, city, building) {
  if (!node) return;
  const quota = typeQuota(city, building);
  if (node.textContent !== quota.text) node.textContent = quota.text;
  node.classList.toggle('is-empty', quota.empty);
}

/** 这座城已建成数量 / 建筑上限。上限没配时总数显示为不限。 */
function cityBuildCountText(city) {
  const built = city ? countInCity(myBuildings.completed, city.id) : 0;
  const limit = Number(lobby.config && lobby.config.buildingLimit);
  const total = Number.isFinite(limit) && limit > 0 ? String(Math.round(limit)) : '不限';
  return `${built}/${total}`;
}

function paintBuildCount(city) {
  const node = document.querySelector('#ppBuildConstructPane .build-modal-count');
  if (node) node.textContent = cityBuildCountText(city);
}

/** 这座城现在还能新开工多少座：同时施工空位、城池上限、单种上限里最紧的那个。 */
function buildSlots(city) {
  const maxBuilds = maxConcurrentBuilds();
  const pending = pendingBuildings().length;
  const concurrentLeft = maxBuilds > 0 ? Math.max(0, maxBuilds - pending) : 99;
  const limit = Number(lobby.config && lobby.config.buildingLimit);
  const cityUsed = city ? countInCity(myBuildings.completed, city.id) + countInCity(myBuildings.pending, city.id) : 0;
  const cityLeft = Number.isFinite(limit) && limit > 0 ? Math.max(0, limit - cityUsed) : 99;
  return {
    maxBuilds,
    pending,
    left: Math.max(0, Math.min(99, concurrentLeft, cityLeft)),
    concurrentLeft,
  };
}

/** 当前一座都开不了工时，给出标题栏上的原因；能造则返回空。 */
function buildBlockedText(city, catalog, slots, pool) {
  if (!catalog.length) return '本局没有可建造的建筑';
  const limit = Number(lobby.config && lobby.config.buildingLimit);
  const used = city
    ? countInCity(myBuildings.completed, city.id) + countInCity(myBuildings.pending, city.id)
    : 0;
  if (Number.isFinite(limit) && limit > 0 && used >= limit) {
    return `「${(city && city.name) || '本城'}」建筑数量已达上限（${limit} 座）`;
  }
  if (slots.maxBuilds > 0 && slots.concurrentLeft <= 0) {
    return `施工量已满（最多同时施工 ${slots.maxBuilds} 座）`;
  }
  let typeOpen = false;
  let affordable = false;
  for (const building of catalog) {
    const typeMax = Math.max(0, numberOrZero(building.maxCount));
    const owned = countInCity(myBuildings.completed, city.id, building.id)
      + countInCity(myBuildings.pending, city.id, building.id);
    if (typeMax > 0 && owned >= typeMax) continue;
    typeOpen = true;
    const cost = costOf(building);
    if (RESOURCE_KINDS.every((kind) => pool[kind] >= cost[kind])) affordable = true;
  }
  if (!typeOpen) return '这座城的建筑都已达到单种建造上限';
  if (!affordable) return '资源不足，当前不能建造';
  return '';
}

function pendingBuildings() {
  return Array.isArray(myBuildings.pending) ? myBuildings.pending : [];
}

function cancelLossOf(item) {
  if (item && item.cancelLoss !== undefined) {
    return Math.min(100, Math.max(0, numberOrZero(item.cancelLoss)));
  }
  const def = (Array.isArray(lobby.buildings) ? lobby.buildings : []).find(
    (building) => building && building.id === (item && item.id),
  );
  return def ? Math.min(100, Math.max(0, numberOrZero(def.cancelLoss))) : 0;
}

let buildModalMask = null;

let buildNoteHoldTimer = 0;
let buildNoteFadeTimer = 0;

function clearBuildNoteTimers() {
  window.clearTimeout(buildNoteHoldTimer);
  window.clearTimeout(buildNoteFadeTimer);
  buildNoteHoldTimer = 0;
  buildNoteFadeTimer = 0;
}

/** 成功提示先停 1.5 秒，再淡出。失败提示留着，直到下一次结果盖掉。 */
function showBuildSuccessNote() {
  setManageModalNote(buildModalMask, '已成功创建建造', true);
  const note = buildModalMask && buildModalMask.querySelector('[data-manage-note]');
  if (!note) return;
  note.classList.remove('is-fading');
  clearBuildNoteTimers();
  buildNoteHoldTimer = window.setTimeout(() => {
    if (!note.isConnected) return;
    note.classList.add('is-fading');
    buildNoteFadeTimer = window.setTimeout(() => {
      if (!note.isConnected || note.classList.contains('is-fail')) return;
      note.classList.remove('is-fading');
      note.hidden = true;
      note.textContent = '';
    }, 400);
  }, 1500);
}

export function closeBuildModal() {
  clearBuildNoteTimers();
  if (buildModalMask) buildModalMask.remove();
  buildModalMask = null;
}

let buildSubTab = 'construct';
let buildSubTabListener = null;

const BUILD_SUB_TABS = [
  ['construct', 'ppBuildTabConstruct', 'ppBuildConstructPane'],
  ['outdoor', 'ppOutdoorTabBuild', 'ppOutdoorBuildPane'],
  ['built', 'ppBuildTabBuilt', 'ppBuildBuiltPane'],
  ['outdoorBuilt', 'ppBuildTabOutdoorBuilt', 'ppBuildOutdoorBuiltPane'],
  ['defense', 'ppOpenDefenseBtn', 'ppBuildDefensePane'],
];

export function currentBuildSubTab() {
  return buildSubTab;
}

export function onBuildSubTabChange(fn) {
  buildSubTabListener = fn;
}

export function setBuildSubTab(tab) {
  if (!BUILD_SUB_TABS.some(([id]) => id === tab)) return;
  if (buildSubTab === tab) {
    syncBuildSubTab();
    return;
  }
  buildSubTab = tab;
  syncBuildSubTab();
  if (buildSubTabListener) buildSubTabListener(tab);
  if (!viewVisible()) return;
  if (tab === 'construct') ensureConstructForm();
  paintBuildCount(selectedCity());
  renderWorksites();
}

function catalogStamp() {
  return (Array.isArray(lobby.buildings) ? lobby.buildings : [])
    .filter((item) => item && item.enabled !== false)
    .map((item) => String(item.id || item.name || ''))
    .join(',');
}

function syncBuildSubTab() {
  for (const [id, buttonId, paneId] of BUILD_SUB_TABS) {
    const on = buildSubTab === id;
    const button = document.getElementById(buttonId);
    const pane = document.getElementById(paneId);
    if (button) {
      button.classList.toggle('is-active', on);
      button.setAttribute('aria-selected', on ? 'true' : 'false');
    }
    if (pane) pane.classList.toggle('hidden', !on);
  }
}

/** 幕府页「在本城建造幕府」直接落到建筑页的城内建造。 */
export function focusBuildConstruct() {
  setBuildSubTab('construct');
  showCityView('build');
}

function presentBuildForm(mask) {
  const pane = document.getElementById('ppBuildConstructPane');
  if (!pane) return;
  mask.classList.add('pp-manage-embedded');
  mask.addEventListener('click', (event) => {
    if (event.target === mask) event.stopPropagation();
  }, true);
  const actions = mask.querySelector('.modal-actions');
  if (actions) {
    for (const button of [...actions.querySelectorAll('button')]) {
      const label = button.textContent.trim();
      if (label === '关闭' || label === '取消') button.remove();
    }
  }
  pane.replaceChildren(mask);
}

function ensureConstructForm() {
  const current = selectedCity();
  if (!current || current.isVassal) {
    closeBuildModal();
    return;
  }
  const stamp = `${current.id}|${catalogStamp()}`;
  if (buildModalMask && buildModalMask.isConnected && buildModalMask.dataset.stamp === stamp) {
    if (typeof buildModalMask.refreshConstruct === 'function') buildModalMask.refreshConstruct();
    return;
  }
  openBuildModal();
}

/** 建筑页的建造标签：列出本局可建造建筑，数量是这座城同时开工的座数。 */
export function openBuildModal() {
  const current = selectedCity();
  if (!current || current.isVassal) return;
  closeBuildModal();
  const catalog = (Array.isArray(lobby.buildings) ? lobby.buildings : []).filter((item) => item && item.enabled !== false);
  const mask = document.createElement('div');
  mask.id = 'buildModalMask';
  mask.dataset.stamp = `${current.id}|${catalogStamp()}`;
  mask.className = 'modal-mask map-modal-mask';
  mask.setAttribute('role', 'dialog');
  const card = document.createElement('form');
  card.className = 'modal-card transport-task-form build-modal manage-action-modal';
  card.addEventListener('submit', (event) => event.preventDefault());
  const slots = buildSlots(current);
  const hintText = slots.maxBuilds > 0
    ? slots.concurrentLeft > 0
      ? `数量是同时开工的座数。当前还可建造 ${slots.left} 座，最多同时施工 ${slots.maxBuilds} 座。`
      : `数量是同时开工的座数。已达最多同时施工 ${slots.maxBuilds} 座，不能再增加。`
    : `数量是同时开工的座数。当前还可建造 ${slots.left} 座。`;
  const head = document.createElement('div');
  head.className = 'build-modal-head';
  const titleBox = document.createElement('div');
  titleBox.className = 'build-modal-title';
  const titleLine = document.createElement('div');
  titleLine.className = 'build-modal-title-line';
  const title = document.createElement('h3');
  title.textContent = `在「${current.name || '城池'}」建造`;
  const count = document.createElement('span');
  count.className = 'build-modal-count';
  count.textContent = cityBuildCountText(current);
  titleLine.append(title, count);
  const block = document.createElement('p');
  block.className = 'build-modal-block';
  const help = document.createElement('span');
  help.className = 'pp-help';
  const helpBtn = document.createElement('button');
  helpBtn.type = 'button';
  helpBtn.className = 'pp-help-btn';
  helpBtn.setAttribute('aria-label', '建造说明');
  helpBtn.textContent = '?';
  const tip = document.createElement('span');
  tip.className = 'pp-help-tip';
  tip.setAttribute('role', 'tooltip');
  const hintLine = document.createElement('span');
  hintLine.textContent = hintText;
  tip.append(hintLine);
  for (const building of catalog) {
    const name = document.createElement('b');
    name.textContent = building.name || '建筑';
    const detail = document.createElement('span');
    detail.textContent = `消耗 ${costItems(building).map(itemLabel).join(' · ')}；耗时 ${formatDuration(building.buildSeconds)}`;
    tip.append(name, detail);
  }
  help.append(helpBtn, tip);
  titleBox.append(titleLine, block);
  head.append(titleBox, help, manageModalNote());
  const list = document.createElement('div');
  list.className = 'build-modal-list manage-modal-body';
  const inputs = [];
  if (!catalog.length) {
    const empty = document.createElement('p');
    empty.className = 'pp-empty';
    empty.textContent = '本局没有可建造的建筑';
    list.append(empty);
  }
  const stock = (current.resources) || {};
  let poolBase = {
    money: Math.max(0, Math.floor(numberOrZero(stock.money))),
    food: Math.max(0, Math.floor(numberOrZero(stock.food))),
    troops: Math.max(0, Math.floor(numberOrZero(stock.troops))),
    honor: Math.max(0, Math.floor(numberOrZero(myResources.honor))),
  };
  const qtyOf = (input) => {
    const n = Math.floor(Number(input.value));
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  const rowCap = (index) => {
    let others = 0;
    inputs.forEach((row, i) => {
      if (i !== index) others += qtyOf(row.amount);
    });
    const room = Math.max(0, slots.left - others);
    const building = inputs[index].building;
    const typeMax = Math.max(0, numberOrZero(building.maxCount));
    const owned = countInCity(myBuildings.completed, current.id, building.id)
      + countInCity(myBuildings.pending, current.id, building.id);
    const typeLeft = typeMax > 0 ? Math.max(0, typeMax - owned) : 99;
    const pool = { ...poolBase };
    inputs.forEach((row, i) => {
      if (i === index) return;
      const cost = costOf(row.building);
      const n = qtyOf(row.amount);
      for (const kind of RESOURCE_KINDS) pool[kind] -= cost[kind] * n;
    });
    let afford = 99;
    const cost = costOf(building);
    for (const kind of RESOURCE_KINDS) {
      if (cost[kind] <= 0) continue;
      afford = pool[kind] <= 0 ? 0 : Math.min(afford, Math.floor(pool[kind] / cost[kind]));
    }
    return Math.max(0, Math.min(99, room, typeLeft, afford));
  };
  const syncQtyControls = () => {
    for (let i = 0; i < inputs.length; i += 1) {
      const row = inputs[i];
      const cap = rowCap(i);
      const qty = Math.min(qtyOf(row.amount), cap);
      row.amount.value = String(qty);
      const locked = cap <= 0;
      row.amount.disabled = locked;
      row.minus.disabled = locked || qty <= 0;
      row.plus.disabled = locked || qty >= cap;
    }
  };
  for (const building of catalog) {
    const row = document.createElement('div');
    row.className = 'build-modal-row';
    const title = document.createElement('div');
    title.className = 'build-card-title';
    const icon = buildingIcon(building);
    const name = document.createElement('strong');
    name.textContent = building.name || '建筑';
    if (icon) title.append(icon);
    title.append(name);
    const quota = document.createElement('span');
    quota.className = 'build-type-quota';
    paintTypeQuota(quota, current, building);
    title.append(quota);
    const stepper = document.createElement('div');
    stepper.className = 'build-qty';
    const minus = document.createElement('button');
    minus.type = 'button';
    minus.className = 'build-qty-step';
    minus.textContent = '−';
    minus.setAttribute('aria-label', `减少${building.name || '建筑'}`);
    const amount = document.createElement('input');
    amount.type = 'text';
    amount.inputMode = 'numeric';
    amount.value = '0';
    amount.autocomplete = 'off';
    amount.setAttribute('aria-label', `${building.name || '建筑'}同时建造数量`);
    const plus = document.createElement('button');
    plus.type = 'button';
    plus.className = 'build-qty-step';
    plus.textContent = '+';
    plus.setAttribute('aria-label', `增加${building.name || '建筑'}`);
    const entry = { building, amount, minus, plus, quota };
    minus.addEventListener('click', () => {
      amount.value = String(Math.max(0, qtyOf(amount) - 1));
      syncQtyControls();
    });
    plus.addEventListener('click', () => {
      const cap = rowCap(inputs.indexOf(entry));
      amount.value = String(Math.min(cap, qtyOf(amount) + 1));
      syncQtyControls();
    });
    amount.addEventListener('input', () => {
      amount.value = amount.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
      syncQtyControls();
    });
    inputs.push(entry);
    stepper.append(minus, amount, plus);
    row.append(
      title,
      labeledLine('cost', costItems(building)),
      labeledLine('time', [{ kind: '', text: formatDuration(building.buildSeconds) }]),
      stepper,
    );
    bindCardBonusTip(row, buildingCityBonusText(building));
    list.append(row);
  }
  syncQtyControls();
  const blocked = buildBlockedText(current, catalog, slots, poolBase);
  block.textContent = blocked;
  const constructHint = () => (
    slots.maxBuilds > 0
      ? slots.concurrentLeft > 0
        ? `数量是同时开工的座数。当前还可建造 ${slots.left} 座，最多同时施工 ${slots.maxBuilds} 座。`
        : `数量是同时开工的座数。已达最多同时施工 ${slots.maxBuilds} 座，不能再增加。`
      : `数量是同时开工的座数。当前还可建造 ${slots.left} 座。`
  );
  mask.refreshConstruct = () => {
    const city = selectedCity();
    if (!city || city.id !== current.id) return;
    const nextStock = city.resources || {};
    poolBase = {
      money: Math.max(0, Math.floor(numberOrZero(nextStock.money))),
      food: Math.max(0, Math.floor(numberOrZero(nextStock.food))),
      troops: Math.max(0, Math.floor(numberOrZero(nextStock.troops))),
      honor: Math.max(0, Math.floor(numberOrZero(myResources.honor))),
    };
    const next = buildSlots(city);
    slots.maxBuilds = next.maxBuilds;
    slots.pending = next.pending;
    slots.left = next.left;
    slots.concurrentLeft = next.concurrentLeft;
    hintLine.textContent = constructHint();
    count.textContent = cityBuildCountText(city);
    for (const row of inputs) paintTypeQuota(row.quota, city, row.building);
    const nextBlocked = buildBlockedText(city, catalog, slots, poolBase);
    block.textContent = nextBlocked;
    syncQtyControls();
    if (ok.dataset.submitting === '1') return;
    ok.disabled = !!nextBlocked;
  };
  const error = document.createElement('p');
  error.className = 'transport-task-error';
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = '关闭';
  cancel.addEventListener('click', closeBuildModal);
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.dataset.buildOk = '1';
  ok.textContent = '确定';
  ok.disabled = !!blocked;
  ok.addEventListener('click', () => {
    const orders = [];
    for (const row of inputs) {
      const qty = Math.floor(Number(row.amount.value));
      if (!Number.isFinite(qty) || qty < 1) continue;
      if (qty > 99) {
        setManageModalNote(mask, `${row.building.name || '建筑'}的同时建造数量不能超过 99。`, false);
        return;
      }
      orders.push({ id: row.building.id, qty });
    }
    if (!orders.length) {
      setManageModalNote(mask, '请至少填写一种建筑的建造数量。', false);
      return;
    }
    error.textContent = '';
    setManageModalNote(mask, '', true);
    ok.dataset.submitting = '1';
    ok.disabled = true;
    net.send({ t: 'build', cityId: current.id, orders });
    setTimeout(() => {
      if (!buildModalMask) return;
      delete ok.dataset.submitting;
      if (typeof buildModalMask.refreshConstruct === 'function') buildModalMask.refreshConstruct();
    }, 4000);
  });
  actions.append(cancel, ok);
  card.append(head, list, error, actions);
  mask.append(card);
  mask.addEventListener('click', (event) => {
    if (event.target === mask) closeBuildModal();
  });
  presentBuildForm(mask);
  buildModalMask = mask;
}

const BUILD_PAGE_SIZE = 8;
let queuePage = 0;
let queuePageCityId = '';

function bindPager(pager, prev, next, page, pages, onStep) {
  if (!pager) return;
  pager.classList.toggle('hidden', pages <= 1);
  if (prev) {
    prev.disabled = page <= 0;
    prev.onclick = () => {
      if (page <= 0) return;
      onStep(page - 1);
    };
  }
  if (next) {
    next.disabled = page >= pages - 1;
    next.onclick = () => {
      if (page >= pages - 1) return;
      onStep(page + 1);
    };
  }
}

/** 正在建造：一行两列，最多四行，超出后用标题旁的三角翻页 */
function renderWorksites() {
  if (!refs.buildQueue) return;
  const cityId = selectedCityForBuild();
  const allPending = pendingBuildings();
  const pending = allPending.filter((item) => item && String(item.cityId || '') === cityId);
  for (const key of [...cancelingKeys]) {
    if (!pending.some((item) => item && item.key === key)) cancelingKeys.delete(key);
  }
  if (queuePageCityId !== cityId) {
    queuePageCityId = cityId;
    queuePage = 0;
  }
  if (refs.buildQueueSection) refs.buildQueueSection.classList.toggle('hidden', pending.length === 0);
  if (!pending.length) {
    releaseCardBonusTips(refs.buildQueue);
    refs.buildQueue.replaceChildren();
    return;
  }
  const pages = Math.max(1, Math.ceil(pending.length / BUILD_PAGE_SIZE));
  queuePage = Math.min(Math.max(0, queuePage), pages - 1);
  bindPager(refs.queuePager, refs.queuePrev, refs.queueNext, queuePage, pending.length ? pages : 1, (nextPage) => {
    queuePage = nextPage;
    renderWorksites();
  });
  const pageItems = pending.slice(queuePage * BUILD_PAGE_SIZE, queuePage * BUILD_PAGE_SIZE + BUILD_PAGE_SIZE);
  const keys = pageItems.map((item) => String(item.key || ''));
  const cards = [...refs.buildQueue.querySelectorAll('.build-card')];
  if (
    cards.length === keys.length
    && cards.every((card, index) => card.dataset.key === keys[index] && card.dataset.bonusTip === '1')
  ) {
    cards.forEach((card, index) => {
      const item = pageItems[index];
      const startedAt = numberOrZero(item.startedAt);
      const finishAt = numberOrZero(item.finishAt);
      const remainMs = finishAt > 0 ? Math.max(0, finishAt - Date.now()) : 0;
      const time = card.querySelector('.build-card-cost');
      paintRemain(time, remainMs);
    });
    return;
  }
  releaseCardBonusTips(refs.buildQueue);
  refs.buildQueue.replaceChildren();
  const now = Date.now();
  for (const item of pageItems) {
    const startedAt = numberOrZero(item.startedAt);
    const finishAt = numberOrZero(item.finishAt);
    const remainMs = finishAt > 0 ? Math.max(0, finishAt - now) : 0;
    const li = document.createElement('li');
    li.className = 'build-card';
    li.dataset.key = String(item.key || '');
    const name = document.createElement('strong');
    name.className = 'build-card-name';
    name.textContent = buildingInstanceName(cityId, item);
    const time = document.createElement('span');
    time.className = 'build-card-cost';
    paintRemain(time, remainMs);
    const loss = cancelLossOf(item);
    const cancel = document.createElement('button');
    cancel.className = 'ghost small';
    cancel.type = 'button';
    cancel.textContent = '取消';
    cancel.title = `取消建造${loss > 0 ? `（折损 ${loss}%）` : ''}`;
    if (cancelingKeys.has(item.key)) {
      cancel.disabled = true;
      cancel.textContent = '取消中…';
    }
    cancel.addEventListener('click', (event) => {
      event.stopPropagation();
      if (cancelingKeys.has(item.key)) return;
      cancelingKeys.add(item.key);
      cancel.disabled = true;
      cancel.textContent = '取消中…';
      net.send({ t: 'cancel-build', key: item.key });
      setTimeout(() => {
        if (!cancelingKeys.has(item.key)) return;
        cancelingKeys.delete(item.key);
        if (viewVisible()) renderWorksites();
      }, 2200);
    });
    li.append(name, time, cancel);
    bindCardBonusTip(li, buildingCityBonusText(item.id));
    refs.buildQueue.append(li);
  }
}

export function renderBuildPanel() {
  if (!refs.buildPanel) return;
  const cityName = (selectedCity() && selectedCity().name) || '本城';
  if (refs.builtCityName) refs.builtCityName.textContent = cityName;
  if (refs.queueCityName) refs.queueCityName.textContent = cityName;
  syncBuildSubTab();
  if (buildSubTab === 'construct') ensureConstructForm();
  paintBuildCount(selectedCity());
  renderWorksites();
}

/** 离开对局时由城池面板统一收起，这里只需要让视图回到不可见 */
export function closeBuildPanel() {
  if (refs.buildPanel) refs.buildPanel.classList.add('hidden');
}

/** 建造视图可见时按真实时间刷新施工进度（不依赖 rAF） */
function startWorksiteTicker() {
  if (worksiteTimer) return;
  worksiteTimer = setInterval(() => {
    if (!viewVisible()) return;
    if (!pendingBuildings().length) return;
    renderWorksites();
  }, 250);
}

export function initBuildPanel() {
  startWorksiteTicker();
  registerCityView('build', renderBuildPanel);
  for (const [id, buttonId] of BUILD_SUB_TABS) {
    const button = document.getElementById(buttonId);
    if (!button || button.dataset.bound === '1') continue;
    button.dataset.bound = '1';
    button.addEventListener('click', () => setBuildSubTab(id));
  }
  net.on('build-boost', (msg) => {
    myBuildBoost.until = Number(msg && msg.until) || 0;
    if (viewVisible()) renderWorksites();
  });
  net.on('buildings', (msg) => {
    if (!msg || !Array.isArray(msg.buildings)) return;
    lobby.buildings = msg.buildings;
    if (viewVisible()) renderBuildPanel();
  });
  net.on('build-started', () => {
    showBuildSuccessNote();
    const button = buildModalMask && buildModalMask.querySelector('[data-build-ok]');
    if (button) button.disabled = false;
  });
  net.on('build-result', (msg) => {
    if (msg && msg.ok !== false) return;
    clearBuildNoteTimers();
    const note = buildModalMask && buildModalMask.querySelector('[data-manage-note]');
    if (note) note.classList.remove('is-fading');
    setManageModalNote(buildModalMask, (msg && msg.text) || '建造没有开始', false);
    const button = buildModalMask && buildModalMask.querySelector('[data-build-ok]');
    if (button) button.disabled = false;
  });
}
