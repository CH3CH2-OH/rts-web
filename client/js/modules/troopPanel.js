/**
 * 己方部队的驻军、变更目标和召回，供攻打面板己方格子使用。
 * 非己方部队列表放在攻打面板的「非己方」标签。地图上点部队标记会打开攻打面板。
 */

import { net } from '../net.js';
import { attackTroopStatus, cancelAttackMode, canChaseMarch, chaseBlockText, chaseMarch, openAttackPanelTab, renderOtherAttackList, startRetargetPick, stationNameOf } from './march.js';
import { marchView, me, refs, relations } from './state.js';
import { highlightMarch } from './view.js';

const TROOP_TABS = ['self', 'cabinet', 'vassal', 'other'];
const TROOP_PAGE = 5;

let selfMarches = [];
let cabinetMarches = [];
let vassalMarches = [];
let otherMarches = [];
// 最近一次全量行军快照（march-state / game-start）。重连时这两条消息可能早于
// 登录身份（me.id / me.uid）下发，所以不能在那时就把列表切分定死：渲染时按
// 当前身份重新切分一次，避免面板一直停在「暂无出击部队」。
let lastRows = [];
let hasRows = false;
let activeTab = 'self';
const troopPage = { self: 0, cabinet: 0, vassal: 0, other: 0 };
let focusedMarchId = '';
const otherOpsIds = new Set();
let ticker = null;
const recallPending = new Set();
const recallConfirmed = new Set();
const recallTimers = new Map();
const RECALL_ACK_TIMEOUT_MS = 2000;

/**
 * 按下即触发（pointerdown），并吞掉随后的 click。
 * 面板每秒可能重建列表，如果等到 mouseup 的 click，节点已被换掉事件就丢了，
 * 表现为「点了没反应」。用 pointerdown 就没这个问题。
 */
function bindPress(btn, fn) {
  let pressed = false;
  btn.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    pressed = true;
    fn(event);
  });
  btn.addEventListener('click', (event) => {
    if (pressed) {
      pressed = false;
      return;
    }
    fn(event);
  });
}

/** 面板内容签名：数据没变化就不重建 DOM，避免把用户正在按的按钮换掉 */
let renderedSignature = '';
function marchSignature(march) {
  if (!march) return '';
  const cell = march.status === 'garrison' ? march.target || march.from || {} : march.from || {};
  return [
    march.id,
    march.status,
    march.role,
    march.troops,
    march.playerId,
    march.playerName,
    cell.x,
    cell.y,
    march.targetCityId || '',
    march.targetCityName || '',
    march.chaseTargetPlayerName || '',
    march.battleId || '',
    recallPending.has(march.id) ? 1 : 0,
    recallConfirmed.has(march.id) ? 1 : 0,
    march.recallUsed === true ? 1 : 0,
    march.forLord === true ? 1 : 0,
    march.conscripting ? 1 : 0,
    march.claimUid || '',
    march.listedForLord || '',
    // 行军/返程的行里带倒计时，按秒变化需要刷新；驻军/交战行没有倒计时
    march.status === 'marching' || march.status === 'returning'
      ? Math.floor(remainingOf(march) / 1000)
      : '',
  ].join('~');
}

function panelSignature(list, tab, page) {
  const rel = (relations.list || [])
    .map((row) => `${row && row.lordId}:${row && row.vassalId}:${row && row.cabinet ? 1 : 0}`)
    .join(',');
  return `${tab}::${page}::${focusedMarchId}::${rel}::${list.map(marchSignature).join('|')}`;
}

function troopPageOf(tab, count) {
  const pages = Math.max(1, Math.ceil(count / TROOP_PAGE));
  let page = troopPage[tab] || 0;
  if (page > pages - 1) page = pages - 1;
  if (page < 0) page = 0;
  troopPage[tab] = page;
  return page;
}

function syncTroopPager(tab, count) {
  const pager = refs.apOtherPager;
  if (!pager) return;
  const pages = Math.max(1, Math.ceil(count / TROOP_PAGE));
  const page = troopPageOf(tab, count);
  pager.classList.remove('hidden');
  const label = pager.querySelector('[data-troop-page="label"]');
  const prev = pager.querySelector('[data-troop-page="prev"]');
  const next = pager.querySelector('[data-troop-page="next"]');
  if (label) label.textContent = `${page + 1} / ${pages}`;
  if (prev) prev.disabled = page <= 0;
  if (next) next.disabled = page >= pages - 1;
}

function splitRows(rows) {
  const live = (Array.isArray(rows) ? rows : []).filter((row) => row && numberOrZero(row.troops) > 0);
  selfMarches = [];
  cabinetMarches = [];
  vassalMarches = [];
  otherMarches = [];
  for (const march of live) {
    const tab = tabOf(march);
    if (tab === 'self') selfMarches.push(march);
    else if (tab === 'cabinet') cabinetMarches.push(march);
    else if (tab === 'vassal') vassalMarches.push(march);
    else otherMarches.push(march);
  }
  reconcileRecallState([...selfMarches, ...cabinetMarches, ...vassalMarches]);
}

function syncOwnLists() {
  // marchView 是地图与面板共用的唯一行军快照（march.js 已按当前身份补好 isOwn），
  // 优先用它；还没收到过快照时退回本地保存的行，保证首帧也有内容。
  const rows = marchView && marchView.receivedAt
    ? (Array.isArray(marchView.marches) ? marchView.marches : [])
    : lastRows;
  if (!rows.length && !hasRows && !(marchView && marchView.receivedAt)) return;
  splitRows(rows);
}

/** 兵力为 0 的残留部队不进列表：与服务端清扫、地图绘制过滤保持同一口径 */
function liveRows(rows) {
  return (Array.isArray(rows) ? rows : []).filter((row) => row && numberOrZero(row.troops) > 0);
}

function replaceRows(rows) {
  lastRows = liveRows(rows);
  hasRows = true;
  syncOwnLists();
}

function clearRows() {
  lastRows = [];
  hasRows = false;
  selfMarches = [];
  cabinetMarches = [];
  vassalMarches = [];
  otherMarches = [];
}

/**
 * 判断行军是否属于本人。
 * 优先使用服务端下发的权威标记 isOwn；旧消息没有标记时再退回 uid / 公开玩家 ID。
 * 非核心格驻扎、交战中、返程中的部队都应被视为己方部队，不能因公开 ID 差异被过滤掉。
 */
function isOwnMarch(march) {
  if (!march || march.abandoned) return false;
  if (march.isOwn === true || march.isOwn === false) return march.isOwn;
  if (me.uid !== null && me.uid !== undefined && march.uid !== null && march.uid !== undefined) {
    return String(march.uid) === String(me.uid);
  }
  return me.id ? String(march.playerId) === String(me.id) : false;
}

function isConscripted(march) {
  if (!march) return false;
  if (march.forLord === true) return true;
  return march.claimUid !== undefined && march.claimUid !== null && march.claimUid !== ''
    && String(march.claimUid) !== String(march.uid);
}

function relationOfOwner(march) {
  if (!march) return null;
  const ownerId = String(march.playerId || '');
  const ownerUid = march.uid;
  return (relations.list || []).find((row) => {
    if (!row) return false;
    const mine = (me.id && String(row.lordId) === String(me.id))
      || (me.uid !== null && me.uid !== undefined && String(row.lordUid) === String(me.uid));
    if (!mine) return false;
    if (ownerUid !== undefined && ownerUid !== null && ownerUid !== '' && String(row.vassalUid) === String(ownerUid)) return true;
    return ownerId !== '' && String(row.vassalId) === ownerId;
  }) || null;
}

function myLordRelation() {
  return (relations.list || []).find((row) => row && String(row.vassalId) === String(me.id)) || null;
}

function memberAttackView() {
  const lord = myLordRelation();
  if (!lord) return false;
  return !(relations.list || []).some((row) => row && String(row.lordId) === String(me.id));
}

/** 自己的部队进「自己」。领主看附庸和内阁。附庸和内阁看领主、其他成员。其余进「非己方」。 */
function tabOf(march) {
  if (isOwnMarch(march)) return 'self';
  const rel = relationOfOwner(march);
  if (rel) return rel.cabinet === true ? 'cabinet' : 'vassal';
  const lord = myLordRelation();
  if (!lord || !memberAttackView()) return 'other';
  const ownerId = String(march.playerId || '');
  if (ownerId && ownerId === String(lord.lordId)) return 'vassal';
  const peer = (relations.list || []).some((row) => row
    && String(row.lordId) === String(lord.lordId)
    && String(row.vassalId) === ownerId
    && ownerId !== String(me.id));
  return peer ? 'cabinet' : 'other';
}

function activeList() {
  if (activeTab === 'cabinet') return cabinetMarches;
  if (activeTab === 'vassal') return vassalMarches;
  if (activeTab === 'other') return otherMarches;
  return selfMarches;
}

function setActiveTab(tab) {
  activeTab = TROOP_TABS.includes(tab) ? tab : 'self';
  if (refs.troopTabs) {
    for (const btn of refs.troopTabs.querySelectorAll('[data-troop-tab]')) {
      const on = btn.dataset.troopTab === activeTab;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', String(on));
    }
  }
  renderTroopPanel();
}

function numberOrZero(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function clearRecallTimer(id) {
  const timer = recallTimers.get(id);
  if (timer) clearTimeout(timer);
  recallTimers.delete(id);
}

function clearRecallState() {
  for (const timer of recallTimers.values()) clearTimeout(timer);
  recallTimers.clear();
  recallPending.clear();
  recallConfirmed.clear();
}

/** 服务端已确认召回：清掉 2 秒兜底计时，并永久置灰这支部队 */
function markRecallConfirmed(id) {
  clearRecallTimer(id);
  recallPending.delete(id);
  recallConfirmed.add(id);
}

function reconcileRecallState(list) {
  const ids = new Set(list.map((march) => march.id));
  for (const id of [...recallPending]) {
    if (!ids.has(id)) {
      clearRecallTimer(id);
      recallPending.delete(id);
    }
  }
  for (const id of [...recallConfirmed]) {
    if (!ids.has(id)) recallConfirmed.delete(id);
  }
  for (const march of list) {
    if (march.recallUsed === true || march.status === 'returning') markRecallConfirmed(march.id);
  }
}

function formatDuration(ms) {
  const total = Math.max(0, Math.floor(numberOrZero(ms) / 1000));
  if (total <= 0) return '已到达';
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h} 时 ${m} 分`;
  if (m > 0) return `${m} 分 ${s} 秒`;
  return `${s} 秒`;
}

function remainingOf(march) {
  if (march.arriveAt) return Math.max(0, numberOrZero(march.arriveAt) - Date.now());
  return Math.max(0, numberOrZero(march.remainingMs));
}

function statusLabel(march) {
  if (march && march.conscripting) return '征调';
  if (march.status === 'fighting') return '交战中';
  if (march.status === 'returning') return '返程中';
  if (march.status === 'garrison') return '驻军中';
  if (march.role === 'chase') return '追击中';
  if (march.role === 'support' && march.supportSide !== 'attacker') return '驰援中';
  return '行军中';
}

function troopPlace(march, tab) {
  const foreign = tab === 'other' || tab === 'cabinet' || tab === 'vassal';
  if (march.status === 'returning') return march.homeCityName || (foreign ? '对方城池' : '本方城池');
  if (march.role === 'chase') {
    return march.chaseTargetPlayerName ? `${march.chaseTargetPlayerName} 的部队` : '追击目标';
  }
  if (march.status !== 'garrison' && march.targetCityName) return march.targetCityName;
  return '—';
}

function troopTitle(march, tab) {
  const named = String(march.name || '').trim();
  if (named) return named;
  if (march.status === 'garrison') return '驻军';
  return troopPlace(march, tab);
}

function troopKind(march) {
  if (march.role === 'chase') return '追击';
  if (march.role === 'support' && march.supportSide !== 'attacker') return '驰援';
  if (march.role === 'support') return '援军';
  if (march.role === 'attack') return '攻城';
  return '驻军';
}

function troopRoute(march) {
  if (march.status === 'marching' || march.status === 'returning') return formatDuration(remainingOf(march));
  return '—';
}

function troopStatCard(label, value, valueClass) {
  const card = document.createElement('span');
  card.className = 'ap-source-card';
  const title = document.createElement('em');
  title.textContent = label;
  const num = document.createElement('b');
  num.className = 'ap-source-num';
  if (valueClass) num.classList.add(valueClass);
  if (label === '驻地') num.classList.add('is-wrap');
  num.textContent = value;
  card.append(title, num);
  return card;
}

function fitTroopStation(el) {
  if (!el || el.clientWidth <= 0) return;
  const sizes = [13, 11, 10, 9];
  for (let i = 0; i < sizes.length; i += 1) {
    el.style.fontSize = `${sizes[i]}px`;
    el.style.whiteSpace = i === 0 ? 'nowrap' : 'normal';
    if (el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1) return;
  }
}

function statNumber(stock, label) {
  for (const card of stock.querySelectorAll(':scope > .ap-source-card')) {
    const title = card.querySelector('em');
    if (title && title.textContent === label) return card.querySelector('b');
  }
  return null;
}

/** 格子还在时只改状态、数量、路程、驻地，不拆掉整格。 */
function patchTroopStats(stock, march, troopsText, station) {
  const status = attackTroopStatus(march);
  const tone = status.tone === 'ready' ? 'is-ready' : 'is-spent';
  const fields = [
    ['状态', status.text, tone],
    ['数量', troopsText, ''],
    ['路程', troopRoute(march), ''],
    ['驻地', station || '—', ''],
  ];
  let stationChanged = false;
  for (const [label, value, valueClass] of fields) {
    const num = statNumber(stock, label);
    if (!num) return false;
    const text = String(value);
    if (label === '驻地' && num.textContent !== text) stationChanged = true;
    if (num.textContent !== text) num.textContent = text;
    num.classList.toggle('is-ready', valueClass === 'is-ready');
    num.classList.toggle('is-spent', valueClass === 'is-spent');
  }
  if (stationChanged) {
    const stationNum = statNumber(stock, '驻地');
    if (stationNum) requestAnimationFrame(() => fitTroopStation(stationNum));
  }
  return true;
}

function fitTroopStations() {
  const list = refs.apOtherList;
  if (!list) return;
  for (const el of list.querySelectorAll('.ap-source-num.is-wrap')) fitTroopStation(el);
}

/** 自己派出的部队能否驻军、变更目标、召回。攻打面板己方格子用同一套判断。 */
export function ownMarchCommandState(march) {
  if (march && march.status === 'returning') {
    const title = '返程中的部队不能操作';
    return {
      station: { disabled: true, label: '驻军', title },
      retarget: { disabled: true, label: '变更目标', title },
      recall: { disabled: true, label: '返程中', title },
    };
  }
  const blocked = isConscripted(march);
  const troops = numberOrZero(march && march.troops);
  const stationDisabled = !march || blocked || march.status !== 'marching' || troops <= 0;
  const canRetarget = !!march
    && !blocked
    && (march.role === 'attack' || march.role === 'move')
    && (march.status === 'marching' || march.status === 'garrison')
    && troops > 0;
  const confirmed = !!march && (recallConfirmed.has(march.id) || march.recallUsed === true || march.status === 'returning');
  const pending = !!march && recallPending.has(march.id);
  const canRecall = !!march
    && !blocked
    && (march.status === 'marching' || march.status === 'garrison' || march.status === 'fighting')
    && troops > 0
    && !confirmed
    && !pending;
  let recallLabel = '召回';
  if (march && !blocked) {
    if (confirmed) recallLabel = march.recallUsed === true ? '已召回' : statusLabel(march);
    else if (pending) recallLabel = '召回中…';
    else if (!canRecall) recallLabel = statusLabel(march);
  }
  return {
    station: {
      disabled: stationDisabled,
      label: '驻军',
      title: blocked ? '被征召部队不能驻军，只有自己主动派出的部队可以驻军' : '部队停在当前位置驻守，之后仍可召回',
    },
    retarget: {
      disabled: !canRetarget,
      label: '变更目标',
      title: blocked
        ? '被征召部队不能变更目标，只有自己主动派出的部队可以变更目标'
        : '点击地图，选一个新的驻扎点（空格驻扎，核心格＝攻打该城）',
    },
    recall: {
      disabled: !canRecall,
      label: recallLabel,
      title: blocked
        ? '被征召部队不能召回，只有自己主动派出的部队可以召回'
        : (march && march.status === 'fighting' && canRecall ? '撤回当前交战剩余兵力' : ''),
    },
  };
}

export function applyOwnMarchCommands(buttons, march) {
  const state = march ? ownMarchCommandState(march) : {
    station: { disabled: true, label: '驻军', title: '城池守军留在城内，不能在这里驻军' },
    retarget: { disabled: true, label: '变更目标', title: '城池守军不能变更目标' },
    recall: { disabled: true, label: '召回', title: '城池守军不能召回' },
  };
  for (const key of ['station', 'retarget', 'recall']) {
    const btn = buttons && buttons[key];
    if (!btn) continue;
    btn.disabled = state[key].disabled;
    btn.textContent = state[key].label;
    btn.title = state[key].title;
  }
}

export function runOwnMarchCommand(kind, march, btn) {
  if (!march) return;
  if (kind === 'station') stationMarch(march, btn);
  else if (kind === 'retarget') beginRetarget(march);
  else if (kind === 'recall') recallMarch(march, btn);
}

function otherOpButton(label) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'ap-source-op';
  button.textContent = label;
  return button;
}

function paintOtherCards(stock, march, station) {
  stock.replaceChildren();
  const operate = otherOpButton('操作');
  operate.title = '打开追击';
  operate.addEventListener('click', (event) => {
    event.stopPropagation();
    event.preventDefault();
    otherOpsIds.add(String(march.id));
    paintOtherOps(stock, march);
  });
  const otherStatus = attackTroopStatus(march);
  stock.append(
    troopStatCard('状态', otherStatus.text, otherStatus.tone === 'ready' ? 'is-ready' : 'is-spent'),
    troopStatCard('数量', `${Math.max(0, Math.round(numberOrZero(march.troops)))}兵`),
    troopStatCard('路程', troopRoute(march)),
    troopStatCard('驻地', station || '—'),
    operate,
  );
}

function paintOtherOps(stock, march) {
  stock.replaceChildren();
  const chase = otherOpButton('追击');
  const back = otherOpButton('返回');
  const chaseable = canChaseMarch(march);
  chase.disabled = !chaseable;
  chase.title = chaseable ? '把这支部队设为已选目标' : chaseBlockText(march);
  if (chaseable) {
    bindPress(chase, (event) => {
      event.stopPropagation();
      event.preventDefault();
      chaseMarch(march);
    });
  }
  back.addEventListener('click', (event) => {
    event.stopPropagation();
    event.preventDefault();
    otherOpsIds.delete(String(march.id));
    paintOtherCards(stock, march, stationNameOf(march, march.homeCityName));
  });
  stock.append(chase, back);
}

function troopRow(march, tab) {
  const isOther = tab === 'other';
  const isCommand = tab === 'cabinet' || tab === 'vassal';
  const conscripted = isConscripted(march);
  const li = document.createElement('li');
  li.className = 'troop-item';
  li.dataset.marchId = String(march.id);
  if (String(march.id) === focusedMarchId) li.classList.add('is-focused');

  const titleRow = document.createElement('div');
  titleRow.className = 'ap-source-title';
  const name = document.createElement('span');
  name.className = 'ap-source-name';
  name.textContent = troopTitle(march, tab);
  titleRow.append(name);
  if (isOther || isCommand) {
    const owner = document.createElement('span');
    owner.className = 'troop-card-owner';
    owner.textContent = march.playerName || march.playerId || '其他玩家';
    titleRow.append(owner);
  } else if (conscripted) {
    const tag = document.createElement('span');
    tag.className = 'troop-conscript';
    tag.textContent = '被征召';
    titleRow.append(tag);
  }

  const stock = document.createElement('span');
  stock.className = 'ap-source-stock';
  const station = stationNameOf(march, march.homeCityName);
  if (isOther) {
    if (otherOpsIds.has(String(march.id))) paintOtherOps(stock, march);
    else paintOtherCards(stock, march, station);
  } else {
    const rowStatus = attackTroopStatus(march);
    stock.append(
      troopStatCard('状态', rowStatus.text, rowStatus.tone === 'ready' ? 'is-ready' : 'is-spent'),
      troopStatCard('数量', `${Math.max(0, Math.round(numberOrZero(march.troops)))}兵`),
      troopStatCard('路程', troopRoute(march)),
      troopStatCard('驻地', station || '—'),
      troopStatCard('类型', troopKind(march)),
    );
  }
  const copy = document.createElement('div');
  copy.className = 'ap-source-copy';
  copy.append(titleRow, stock);

  if (!isOther) {
  const actions = document.createElement('div');
  actions.className = 'ap-source-side troop-actions';
  titleRow.append(actions);
  if (isCommand) {
    if (conscripted) actions.append(returnButton(march));
  } else {
    const station = document.createElement('button');
    station.type = 'button';
    station.className = 'ghost small troop-recall';
    const retarget = document.createElement('button');
    retarget.type = 'button';
    retarget.className = 'ghost small troop-recall';
    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'ghost small troop-recall';
    applyOwnMarchCommands({ station, retarget, recall: action }, march);
    if (!station.disabled) station.addEventListener('click', () => stationMarch(march, station));
    if (!retarget.disabled) {
      bindPress(retarget, (event) => {
        event.stopPropagation();
        event.preventDefault();
        beginRetarget(march);
      });
    }
    if (!action.disabled) action.addEventListener('click', () => recallMarch(march, action));
    actions.append(station, retarget, action);
  }
  }

  li.append(copy);
  if (isOther) {
    li.classList.add('troop-item-other');
    li.title = '点击高亮地图上的这支部队';
    li.addEventListener('click', (event) => {
      if (event.target instanceof Element && event.target.closest('button')) return;
      focusedMarchId = String(march.id);
      const list = refs.apOtherList;
      if (list) {
        for (const item of list.querySelectorAll('.troop-item')) {
          item.classList.toggle('is-focused', item === li);
        }
      }
      highlightMarch(march.id);
    });
  } else if (!isCommand) {
    li.classList.add('troop-item-own');
    li.title = '点击高亮地图上的这支部队';
    li.addEventListener('click', (event) => {
      if (event.target instanceof Element && event.target.closest('button')) return;
      highlightMarch(march.id);
    });
  }
  return li;
}

function returnButton(march) {
  const action = document.createElement('button');
  action.type = 'button';
  action.className = 'ghost small troop-recall';
  const confirmed = recallConfirmed.has(march.id) || march.recallUsed === true || march.status === 'returning';
  const pending = recallPending.has(march.id);
  const canReturn =
    (march.status === 'marching' || march.status === 'garrison' || march.status === 'fighting') &&
    numberOrZero(march.troops) > 0 &&
    !confirmed &&
    !pending;
  if (confirmed) action.textContent = march.status === 'returning' ? '返程中' : '已返程';
  else if (pending) action.textContent = '返程中…';
  else action.textContent = '返程';
  action.title = canReturn
    ? '让这支被征召的部队返回出发城'
    : '这支被征召部队当前不能返程';
  if (march.status === 'fighting' && canReturn) action.title = '带回当前交战剩余兵力并离开交战';
  action.disabled = !canReturn;
  if (canReturn) action.addEventListener('click', () => returnConscript(march, action));
  return action;
}

export function renderTroopPanel() {
  if (!refs.apOtherList) return;
  syncOwnLists();
  if (!refs.apOtherPane || refs.apOtherPane.classList.contains('hidden')) return;
  renderOtherAttackList();
}

function emptyText(tab) {
  if (tab === 'cabinet') return '暂无内阁部队';
  if (tab === 'vassal') return '暂无附庸部队';
  if (tab === 'other') return '暂无其他玩家部队';
  return '暂无部队';
}

function hintText(list, tab) {
  const pending = list.find((march) => recallPending.has(march.id));
  const returning = list.filter((march) => recallConfirmed.has(march.id) || march.recallUsed === true || march.status === 'returning');
  if (tab === 'other') {
    return list.length
      ? `共 ${list.length} 支其他玩家部队；行军中、交战中与返程中都会实时刷新。`
      : '其他玩家出征后，他们的部队会显示在这里。';
  }
  if (tab === 'cabinet' || tab === 'vassal') {
    const who = tab === 'cabinet' ? '内阁' : '附庸';
    if (pending) return `正在让被征召部队返程… 2 秒内没有收到服务端确认会恢复返程按钮。`;
    if (returning.length) return `已让 ${returning.length} 支${who}征召部队返程，抵达出发城后兵力返还。`;
    return list.length
      ? `共 ${list.length} 支${who}部队。被征召的可以返程。`
      : `${who}的部队会显示在这里。`;
  }
  const conscripted = list.filter(isConscripted).length;
  if (pending) {
    return `正在召回前往「${pending.targetCityName || '未知城池'}」的部队… 2 秒内没有收到服务端确认会恢复召回按钮。`;
  }
  if (returning.length && conscripted !== list.length) {
    return `已召回 ${returning.length} 支部队，正在沿原路返回；抵达核心格后自动返还兵力并移出列表。`;
  }
  if (conscripted) {
    return `共 ${list.length} 支部队，其中 ${conscripted} 支是被征召部队。被征召部队不能召回、变更目标或驻军。`;
  }
  return list.length
    ? `共 ${list.length} 支部队；自己主动派出的部队可以召回、变更目标或驻军。`
    : '出征后部队会显示在这里；召回会沿原路返回并返还兵力。';
}

function returnConscript(march, btn) {
  if (
    recallPending.has(march.id) ||
    recallConfirmed.has(march.id) ||
    (march.status !== 'marching' && march.status !== 'garrison' && march.status !== 'fighting') ||
    march.recallUsed === true
  ) return;
  recallPending.add(march.id);
  clearRecallTimer(march.id);
  btn.disabled = true;
  btn.textContent = '返程中…';
  if (refs.troopHint) refs.troopHint.textContent = `正在让「${march.playerName || '附庸'}」被征召的部队返程…`;
  net.send({ t: 'return-conscript', id: march.id });
  const timer = setTimeout(() => {
    if (!recallPending.has(march.id)) return;
    recallPending.delete(march.id);
    recallTimers.delete(march.id);
    renderTroopPanel();
  }, RECALL_ACK_TIMEOUT_MS);
  recallTimers.set(march.id, timer);
}

function recallMarch(march, btn) {
  if (isConscripted(march)) return;
  if (
    recallPending.has(march.id) ||
    recallConfirmed.has(march.id) ||
    (march.status !== 'marching' && march.status !== 'garrison' && march.status !== 'fighting') ||
    march.recallUsed === true
  )
    return;
  recallPending.add(march.id);
  clearRecallTimer(march.id);
  btn.disabled = true;
  btn.textContent = '召回中…';
  if (refs.troopHint) refs.troopHint.textContent = `正在召回前往「${march.targetCityName || '未知城池'}」的部队…`;
  net.send({ t: 'recall-march', id: march.id });
  // 服务端确认前先乐观置灰；2 秒没有收到确认就恢复可点
  const timer = setTimeout(() => {
    if (!recallPending.has(march.id)) return;
    recallPending.delete(march.id);
    recallTimers.delete(march.id);
    renderTroopPanel();
  }, RECALL_ACK_TIMEOUT_MS);
  recallTimers.set(march.id, timer);
}

function stationMarch(march, btn) {
  if (isConscripted(march) || march.status !== 'marching') return;
  btn.disabled = true;
  btn.textContent = '驻军中…';
  net.send({ t: 'station-march', id: march.id });
  setTimeout(() => renderTroopPanel(), 800);
}

/**
 * 变更目标：不弹选城弹窗，直接进入「在地图上点驻扎点」模式。
 * 点领地空格 = 改派过去驻扎；点城池核心格 = 把该城设为攻打目标（转为攻城）。
 */
function beginRetarget(march) {
  if (isConscripted(march)) return;
  document.getElementById('retargetMask')?.remove();
  // 退出「攻打」点选模式，避免两种点选模式叠在一起
  cancelAttackMode();
  startRetargetPick(march);
  setTimeout(() => renderTroopPanel(), 300);
}

function startTicker() {
  stopTicker();
  ticker = setInterval(() => {
    renderTroopPanel();
  }, 1000);
}

function stopTicker() {
  if (ticker) clearInterval(ticker);
  ticker = null;
}

let inspectOpsId = '';

function paintInspectCards(stock, march) {
  stock.replaceChildren();
  stock.dataset.mode = '';
  const operate = otherOpButton('操作');
  operate.title = '打开操作';
  operate.addEventListener('click', (event) => {
    event.stopPropagation();
    event.preventDefault();
    inspectOpsId = String(march.id);
    paintInspectOps(stock, march);
  });
  const viewStatus = attackTroopStatus(march);
  const cards = [
    troopStatCard('状态', viewStatus.text, viewStatus.tone === 'ready' ? 'is-ready' : 'is-spent'),
    troopStatCard('数量', String(numberOrZero(march.troops))),
    troopStatCard('路程', troopRoute(march)),
    troopStatCard('驻地', stationNameOf(march)),
  ];
  if (!march.cityStock) cards.push(operate);
  stock.append(...cards);
  const value = stock.querySelector('.ap-source-card b.is-wrap');
  if (value) requestAnimationFrame(() => fitTroopStation(value));
}

function paintInspectOps(stock, march) {
  stock.replaceChildren();
  stock.dataset.mode = 'ops';
  const back = otherOpButton('返程');
  const owned = isConscripted(march);
  back.disabled = !owned || march.recallUsed === true || recallPending.has(march.id);
  back.title = owned ? '让这支被征召的部队返程' : '这支部队还没有被征召';
  back.addEventListener('click', (event) => {
    event.stopPropagation();
    event.preventDefault();
    if (back.disabled) return;
    returnConscript(march, back);
  });
  const ret = otherOpButton('返回');
  ret.addEventListener('click', (event) => {
    event.stopPropagation();
    event.preventDefault();
    inspectOpsId = '';
    paintInspectCards(stock, march);
  });
  stock.append(back, ret);
}

/** 已有的查看格只刷新文字。操作面板开着时不动，避免把按钮换掉。 */
export function syncInspectCell(li, march, mode = '') {
  if (!li || !march) return;
  const stock = li.querySelector('.ap-source-stock');
  if (!stock || stock.dataset.mode === 'ops') return;
  const chase = mode === 'chase' && !march.cityStock;
  if (chase && otherOpsIds.has(String(march.id))) return;
  if (!chase && inspectOpsId === String(march.id)) return;
  const name = li.querySelector('.ap-source-name');
  const title = troopTitle(march, 'self');
  if (name && name.textContent !== title) name.textContent = title;
  const station = chase
    ? (stationNameOf(march, march.homeCityName) || '—')
    : (stationNameOf(march) || '—');
  const troopsText = chase
    ? `${Math.max(0, Math.round(numberOrZero(march.troops)))}兵`
    : String(numberOrZero(march.troops));
  if (patchTroopStats(stock, march, troopsText, station)) return;
  if (chase) paintOtherCards(stock, march, station);
  else paintInspectCards(stock, march);
}

/** 附庸、内阁、非己方查看区：和己方来源格同一套标题和卡片。chase 时操作为追击。 */
export function createInspectCell(march, mode = '') {
  const li = document.createElement('li');
  li.className = 'ap-source-row';
  li.dataset.marchId = String(march.id || '');
  const copy = document.createElement('div');
  copy.className = 'ap-source-copy';
  const titleRow = document.createElement('div');
  titleRow.className = 'ap-source-title';
  const name = document.createElement('strong');
  name.className = 'ap-source-name';
  name.textContent = troopTitle(march, 'self');
  titleRow.append(name);
  const stock = document.createElement('span');
  stock.className = 'ap-source-stock';
  copy.append(titleRow, stock);
  li.append(copy);
  const chase = mode === 'chase' && !march.cityStock;
  if (chase) {
    if (otherOpsIds.has(String(march.id))) paintOtherOps(stock, march);
    else paintOtherCards(stock, march, stationNameOf(march, march.homeCityName));
  } else if (inspectOpsId === String(march.id)) paintInspectOps(stock, march);
  else paintInspectCards(stock, march);
  return li;
}

function focusTroopById(id) {
  const wanted = String(id || '');
  if (!wanted) return;
  syncOwnLists();
  const rows = marchView && marchView.receivedAt
    ? (Array.isArray(marchView.marches) ? marchView.marches : [])
    : lastRows;
  const march = rows.find((row) => row && String(row.id) === wanted && numberOrZero(row.troops) > 0);
  if (!march) return;
  focusedMarchId = wanted;
  renderedSignature = '';
  const tab = tabOf(march);
  if (tab === 'other') {
    const index = otherMarches.findIndex((row) => row && String(row.id) === wanted);
    if (index >= 0) troopPage.other = Math.floor(index / TROOP_PAGE);
  }
  const attackTab = tab === 'other' ? 'other' : tab === 'cabinet' ? 'cabinet' : tab === 'vassal' ? 'vassal' : 'own';
  if (attackTab === 'own') openAttackPanelTab('own', { marchId: wanted });
  else openAttackPanelTab(attackTab, { viewMarch: march });
  if (tab === 'other') {
    const row = refs.apOtherView && refs.apOtherView.querySelector(`[data-march-id="${CSS.escape(wanted)}"]`);
    scrollTroopRow(row, refs.apOtherView);
  }
  highlightMarch(wanted);
}

function scrollTroopRow(row, list = refs.apOtherList) {
  if (!row || !list || !list.contains(row)) return;
  const top = row.offsetTop;
  const bottom = top + row.offsetHeight;
  if (top < list.scrollTop) list.scrollTop = top;
  else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
}

/** 离开对局时不再保留单独的部队面板。 */
export function closeTroopPanel() {}

export function initTroopPanel() {
  startTicker();

  net.on('marches', (msg) => {
    // 只发给本人的出征列表：直接并入全量快照里的对应行，避免与 march-state 打架
    const rows = liveRows(msg && msg.marches);
    if (hasRows) {
      const ids = new Set(rows.map((row) => row && row.id));
      lastRows = lastRows.filter((row) => !row || !ids.has(row.id)).concat(rows);
    } else {
      lastRows = rows;
      hasRows = true;
    }
    syncOwnLists();
    renderTroopPanel();
  });

  net.on('relations', () => {
    syncOwnLists();
    renderTroopPanel();
  });

  net.on('march-state', (msg) => {
    // 以服务端全量快照为准：非核心格驻扎、交战中、返程中等状态都能立即反映在部队面板。
    replaceRows(Array.isArray(msg && msg.marches) ? msg.marches : []);
    renderTroopPanel();
  });

  // march.js 后注册，全量快照会先改地图上的行军再通知重画。面板跟着这拍刷新减员和移除。
  window.addEventListener('rts:focus-troop', (event) => {
    const id = event && event.detail && event.detail.id;
    focusTroopById(id);
  });

  window.addEventListener('rts:redraw', () => {
    renderTroopPanel();
  });

  net.on('march-recalled', (msg) => {
    if (!msg || !msg.id) return;
    markRecallConfirmed(String(msg.id));
    renderTroopPanel();
  });

  net.on('march-recall-denied', (msg) => {
    if (!msg || !msg.id) return;
    const id = String(msg.id);
    clearRecallTimer(id);
    if (msg.recallUsed === true || msg.status === 'returning') markRecallConfirmed(id);
    else recallPending.delete(id);
    renderTroopPanel();
  });

  net.on('game-start', (msg) => {
    clearRecallState();
    activeTab = 'self';
    if (msg && Array.isArray(msg.marches)) {
      replaceRows(msg.marches);
    } else {
      clearRows();
    }
  });

  net.on('lobby', () => {
    clearRows();
    clearRecallState();
    activeTab = 'self';
    renderedSignature = '';
  });
}
