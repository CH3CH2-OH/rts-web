/** 游戏大厅里的主公、观星和信物背包。 */

import { net } from '../net.js';
import { lobby, me, myPremium } from './state.js';
import { dismissHallPopups, syncChatZone } from './chat.js';
import { showGameToast } from './modals.js';
import { mountLordFigure, setLordSceneShader } from './lordShader.js';

const PAGE_TITLES = {
  shopPage: '商城',
  stargazePage: '观星',
  generalPage: '主公',
  bagPage: '背包',
  guidePage: '指引',
  profilePage: '个人信息',
  workshopPage: '创意工坊',
  rankedPage: '排位',
  matchPage: '匹配组队',
};

function el(id) {
  return document.getElementById(id);
}

function setHallHint(text) {
  const hint = el('roomPickerHint');
  if (hint) hint.textContent = text || '';
  const homeHint = el('hallHomeHint');
  if (homeHint) {
    homeHint.textContent = text || '';
    homeHint.hidden = !text;
  }
}

export function setHallHomeStage(on) {
  const stage = el('hallHomeStage');
  if (stage) stage.hidden = !on;
  const card = document.querySelector('#lobby .lobby-card');
  if (card) card.classList.toggle('is-hall-home', !!on);
  el('hallCampaignBtn')?.classList.remove('is-ready');
}

const PAGES = Object.keys(PAGE_TITLES);
const HIDE_PROFILE_PAGES = new Set(['shopPage', 'stargazePage', 'generalPage', 'bagPage', 'guidePage', 'profilePage', 'workshopPage']);

function setHallProfileHidden(hidden) {
  const profile = el('lobbyHeadProfile');
  if (!profile) return;
  const inRoom = el('lobbyBody') && !el('lobbyBody').hidden;
  profile.hidden = hidden || !!inRoom;
}

const HIDE_PROFILE_TITLES = new Set(['房间', '排位', '排位组队', '匹配组队', '选择主公']);

export function setHallPageTitle(title) {
  const bar = el('hallPageBar');
  const heading = el('hallPageTitle');
  const back = el('hallPageBackWrap');
  if (heading) heading.textContent = title || '';
  if (bar) bar.hidden = !title;
  if (back) back.hidden = !title;
  if (!title || HIDE_PROFILE_TITLES.has(title)) setHallProfileHidden(!!title && HIDE_PROFILE_TITLES.has(title));
}

export function showHallHome() {
  dismissHallPopups();
  for (const id of PAGES) {
    const page = el(id);
    if (page) page.hidden = true;
  }
  const createRoomPage = el('createRoomPage');
  if (createRoomPage) createRoomPage.hidden = true;
  setProfileTab('info');
  paintLordScene(null);
  const rankedTaskBtn = el('rankedTaskBtn');
  if (rankedTaskBtn) rankedTaskBtn.hidden = true;
  rankedTaskBtn?.classList.remove('is-on');
  const rankedTasks = el('rankedTaskPanel');
  if (rankedTasks) {
    rankedTasks.hidden = true;
    rankedTasks.classList.remove('is-entering');
  }
  const menu = el('hallMenu');
  if (menu) menu.hidden = true;
  const bar = el('hallBar');
  if (bar) bar.hidden = true;
  setHallHomeStage(true);
  setLordOwnTabsVisible(false);
  setHallPageTitle('');
  const premiumNav = el('shopPremiumNav');
  if (premiumNav) premiumNav.hidden = true;
  const workshopNav = el('workshopNav');
  if (workshopNav) workshopNav.hidden = true;
  setHallProfileHidden(false);
  const hint = el('roomPickerHint');
  if (hint) hint.hidden = false;
  syncChatZone();
}

export function setProfileTab(tab) {
  const showSettings = tab === 'settings';
  const info = el('profileInfoPane');
  const settings = el('settingsPage');
  if (info) info.hidden = showSettings;
  if (settings) settings.hidden = !showSettings;
  el('profileTabInfo')?.classList.toggle('is-on', !showSettings);
  el('hallSettingsBtn')?.classList.toggle('is-on', showSettings);
}

export function openPage(id) {
  const profileTab = id === 'settingsPage' ? 'settings' : 'info';
  if (id === 'settingsPage') id = 'profilePage';
  dismissHallPopups();
  setHallHomeStage(false);
  const menu = el('hallMenu');
  if (menu) menu.hidden = true;
  const bar = el('hallBar');
  if (bar) bar.hidden = true;
  setHallPageTitle(PAGE_TITLES[id] || '');
  const premiumNav = el('shopPremiumNav');
  if (premiumNav) premiumNav.hidden = id !== 'shopPage';
  const workshopNav = el('workshopNav');
  if (workshopNav) workshopNav.hidden = id !== 'workshopPage';
  setLordOwnTabsVisible(id === 'generalPage');
  setHallProfileHidden(HIDE_PROFILE_PAGES.has(id));
  const hint = el('roomPickerHint');
  if (hint) hint.hidden = true;
  let opened = null;
  for (const pageId of PAGES) {
    const page = el(pageId);
    if (!page) continue;
    const show = pageId === id;
    page.hidden = !show;
    if (show) opened = page;
  }
  if (id !== 'generalPage') paintLordScene(null);
  if (id === 'profilePage') setProfileTab(profileTab);
  playHallEnter(opened);
  playHallEnter(el('hallPageBar'));
  syncChatZone();
}

function playHallEnter(node) {
  if (!node) return;
  node.classList.remove('is-entering');
  void node.offsetWidth;
  node.classList.add('is-entering');
  node.addEventListener('animationend', () => node.classList.remove('is-entering'), { once: true });
}

async function loadState() {
  const res = await fetch(`/api/generals?token=${encodeURIComponent(net.token)}`, { cache: 'no-store' });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.ok) throw new Error((data && data.error) || '主公数据加载失败');
  return data;
}

function rarityNode(item) {
  const mark = document.createElement('span');
  mark.className = `general-rarity ${item.rarity || ''}`;
  mark.textContent = item.rarityLabel || '';
  return mark;
}

function emptyLine(text) {
  const li = document.createElement('li');
  li.className = 'empty';
  li.textContent = text;
  return li;
}

const GENERAL_PAGE_SIZE = 12;
let generalPageIndex = 0;
let generalPageData = null;

function isMobileHall() {
  return typeof location !== 'undefined' && String(location.pathname || '').startsWith('/m/');
}

function hallLordPageSize() {
  return isMobileHall() ? Number.POSITIVE_INFINITY : GENERAL_PAGE_SIZE;
}

export function lordBoardSwipeStep(startX, startY, endX, endY, threshold = 48) {
  const dx = endX - startX;
  const dy = endY - startY;
  if (Math.abs(dx) < threshold || Math.abs(dx) <= Math.abs(dy)) return 0;
  return dx < 0 ? 1 : -1;
}

function renderGenerals(data) {
  generalPageData = data;
  const board = el('generalBoard');
  const pager = el('generalPager');
  if (!board) return;
  board.replaceChildren();
  const owned = Array.isArray(data.generals) ? data.generals : [];
  if (!owned.length) {
    board.append(emptyLine('还没有主公，去观星获取'));
    if (pager) {
      pager.hidden = true;
      pager.replaceChildren();
    }
    return;
  }
  const pages = Math.max(1, Math.ceil(owned.length / GENERAL_PAGE_SIZE));
  if (generalPageIndex >= pages) generalPageIndex = pages - 1;
  if (generalPageIndex < 0) generalPageIndex = 0;
  const start = generalPageIndex * GENERAL_PAGE_SIZE;
  for (const general of owned.slice(start, start + GENERAL_PAGE_SIZE)) {
    const card = document.createElement('article');
    card.className = `general-hero rarity-${general.rarity || 'white'}`;
    const name = document.createElement('strong');
    name.textContent = general.name;
    card.append(rarityNode(general), name);
    if (general.active) {
      const on = document.createElement('span');
      on.className = 'general-state';
      on.textContent = '上阵中';
      card.append(on);
    } else {
      const btn = document.createElement('button');
      btn.className = 'ghost small';
      btn.type = 'button';
      btn.textContent = '上阵';
      btn.addEventListener('click', () => setActive(general.id));
      card.append(btn);
    }
    board.append(card);
  }
  if (!pager) return;
  pager.replaceChildren();
  if (pages <= 1) {
    pager.hidden = true;
    return;
  }
  pager.hidden = false;
  const prev = document.createElement('button');
  prev.className = 'ghost small';
  prev.type = 'button';
  prev.textContent = '上一页';
  prev.disabled = generalPageIndex <= 0;
  prev.addEventListener('click', () => {
    generalPageIndex -= 1;
    renderGenerals(generalPageData);
  });
  const label = document.createElement('span');
  label.textContent = `${generalPageIndex + 1} / ${pages}`;
  const next = document.createElement('button');
  next.className = 'ghost small';
  next.type = 'button';
  next.textContent = '下一页';
  next.disabled = generalPageIndex >= pages - 1;
  next.addEventListener('click', () => {
    generalPageIndex += 1;
    renderGenerals(generalPageData);
  });
  pager.append(prev, label, next);
}

const BAG_COLUMNS = 8;
const BAG_GAP = 6;
const BAG_SLOT = 72;

function bagSlotSize() {
  return isMobileHall() ? 120 : BAG_SLOT;
}

function bagGapSize() {
  return isMobileHall() ? 12 : BAG_GAP;
}

function mobileStageScale() {
  if (!isMobileHall()) return 1;
  const stage = document.getElementById('mobileStage');
  if (!stage) return 1;
  const width = stage.getBoundingClientRect().width;
  return width > 0 ? width / 1920 : 1;
}
let bagTokens = [];
let bagSelectedId = '';
let bagFitKey = '';
let bagFitObserver = null;

/** 行数和高按页眉底到窗口底来算，让网格上方空档和窗口底空档一样。物品多过格子时改回固定格并允许滚动。 */
function measureBagFit(itemCount) {
  const page = el('bagPage');
  const board = page?.querySelector('.bag-board');
  const head = document.querySelector('#lobby .lobby-head');
  const card = document.querySelector('#lobby .lobby-card');
  const slotMin = bagSlotSize();
  const gap = bagGapSize();
  const itemRows = Math.max(1, Math.ceil(itemCount / BAG_COLUMNS));
  const fallback = { rows: Math.max(6, itemRows), slot: slotMin, scroll: itemRows > 6 };
  if (!page || page.hidden || !board || !head || !card) return fallback;
  const scale = mobileStageScale();
  const boardRect = board.getBoundingClientRect();
  const headRect = head.getBoundingClientRect();
  const cardRect = card.getBoundingClientRect();
  const pageRect = page.getBoundingClientRect();
  if (pageRect.height / scale < 120) return fallback;
  const style = getComputedStyle(board);
  const chrome = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
    + parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
  const chromeX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
    + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
  const topGap = (boardRect.top - headRect.bottom) / scale;
  if (topGap < 4) return fallback;
  const boardOuter = (cardRect.bottom - boardRect.top) / scale - topGap;
  const gridHeight = boardOuter - chrome;
  const gridWidth = boardRect.width / scale - chromeX;
  if (gridHeight < slotMin) return fallback;
  let slotFloor = slotMin;
  if (isMobileHall() && gridWidth > 0) {
    slotFloor = Math.max(slotMin, (gridWidth - (BAG_COLUMNS - 1) * gap) / BAG_COLUMNS);
  }
  const rows = Math.max(1, Math.floor((gridHeight + gap) / (slotFloor + gap)));
  if (itemRows > rows) return { rows: itemRows, slot: slotFloor, scroll: true };
  const slotFromHeight = (gridHeight - (rows - 1) * gap) / rows;
  const slot = isMobileHall() ? slotFloor : slotFromHeight;
  return { rows, slot, scroll: false };
}

function queueBagRefit() {
  const page = el('bagPage');
  if (!page) return;
  const run = () => {
    if (page.hidden) return;
    const fit = measureBagFit(bagTokens.length);
    const key = `${fit.rows}:${fit.slot.toFixed(2)}`;
    if (key === bagFitKey) return;
    renderBag({ tokens: bagTokens });
  };
  requestAnimationFrame(() => requestAnimationFrame(run));
  if (page.classList.contains('is-entering')) page.addEventListener('animationend', run, { once: true });
}

function watchBagFit() {
  const body = el('bagPage')?.querySelector('.bag-body');
  if (!body || bagFitObserver) return;
  bagFitObserver = new ResizeObserver(() => {
    const page = el('bagPage');
    if (!page || page.hidden) return;
    const fit = measureBagFit(bagTokens.length);
    const key = `${fit.rows}:${fit.slot.toFixed(2)}`;
    if (key === bagFitKey) return;
    renderBag({ tokens: bagTokens });
  });
  bagFitObserver.observe(body);
}

function isMapCosmetic(token) {
  return !!token && (token.kind === 'city-icon' || token.kind === 'troop-icon' || token.kind === 'avatar-frame');
}

function cosmeticImageUrl(token) {
  if (!token || !token.file) return '';
  if (token.kind === 'city-icon') return `/assets/map/decor/${token.file}`;
  if (token.kind === 'troop-icon') return `/assets/troops/${token.file}`;
  if (token.kind === 'avatar-frame') return `/assets/frames/${token.file}?v=2`;
  return '';
}

function bagIntro(token) {
  if (token.kind === 'city-icon') {
    const using = token.equipped ? '当前正在使用。取消使用后，对局主城恢复地图默认标志。' : '尚未使用。使用后，对局里所有玩家看到的你的主城会换成这个标志。';
    return `${token.name}。地图核心点标志，可作为主城图标。${using}`;
  }
  if (token.kind === 'troop-icon') {
    const using = token.equipped
      ? '当前正在使用。取消使用后，步兵、弓兵和骑兵都恢复默认标记。'
      : '尚未使用。使用后，对局里你的步兵、弓兵和骑兵都换成这个皮肤。';
    return `${token.name}。部队皮肤。${using}`;
  }
  if (token.kind === 'avatar-frame') {
    const using = token.equipped
      ? '当前正在使用。取消使用后，对局地图上的头像恢复原来的样子。'
      : '尚未使用。使用后，对局地图上你的头像换成这个头像框，其他玩家仍是原来的头像。';
    return `${token.name}。${using}`;
  }
  const name = token.tokenName || `${token.name}信物`;
  const rarity = token.rarityLabel || '未知';
  return `${name}。重复获得「${token.name}」时转化而成。品质${rarity}，当前持有 ${token.count} 个。`;
}

function paintBagDetail(token) {
  const name = el('bagDetailName');
  const text = el('bagDetailText');
  const sell = el('bagSellBtn');
  const use = el('bagUseBtn');
  const hint = el('bagActionHint');
  if (hint) hint.textContent = '';
  if (!token) {
    if (name) name.textContent = '未选择物品';
    if (text) text.textContent = bagTokens.length ? '点一件物品查看介绍。' : '背包是空的。';
    if (sell) sell.disabled = true;
    if (use) {
      use.disabled = true;
      use.textContent = '使用';
    }
    return;
  }
  if (name) {
    name.textContent = isMapCosmetic(token) ? token.name : (token.tokenName || `${token.name}信物`);
  }
  if (text) text.textContent = bagIntro(token);
  if (sell) sell.disabled = isMapCosmetic(token);
  if (use) {
    use.disabled = false;
    use.textContent = isMapCosmetic(token) ? (token.equipped ? '取消使用' : '使用') : '使用';
  }
}

function renderBag(data) {
  bagTokens = Array.isArray(data.tokens) ? data.tokens : [];
  const list = el('bagList');
  if (!list) return;
  list.replaceChildren();
  if (bagSelectedId && !bagTokens.some((row) => row.id === bagSelectedId)) bagSelectedId = '';
  const fit = measureBagFit(bagTokens.length);
  bagFitKey = `${fit.rows}:${fit.slot.toFixed(2)}`;
  list.style.setProperty('--bag-slot', `${fit.slot}px`);
  list.style.setProperty('--bag-rows', String(fit.rows));
  list.closest('.bag-board')?.classList.toggle('is-scroll', fit.scroll);
  const slots = fit.rows * BAG_COLUMNS;
  watchBagFit();
  queueBagRefit();
  for (let index = 0; index < slots; index += 1) {
    const token = bagTokens[index] || null;
    const item = document.createElement('li');
    item.className = 'bag-slot';
    if (!token) {
      list.append(item);
      continue;
    }
    const selected = token.id === bagSelectedId;
    if (selected) item.classList.add('is-on');
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `bag-card rarity-${token.rarity || 'white'}`;
    card.setAttribute('aria-pressed', selected ? 'true' : 'false');
    if (token.portraitUrl) card.style.backgroundImage = `url("${String(token.portraitUrl).replace(/"/g, '')}")`;
    const name = document.createElement('strong');
    name.textContent = token.name || token.tokenName || '信物';
    const count = document.createElement('span');
    count.className = 'bag-count';
    count.textContent = isMapCosmetic(token) ? (token.equipped ? '使用中' : '') : `×${token.count}`;
    const picture = cosmeticImageUrl(token);
    if (picture) {
      card.style.backgroundImage = `url("${picture}")`;
      if (token.kind === 'troop-icon' || token.kind === 'avatar-frame') {
        card.style.backgroundSize = 'contain';
        card.style.backgroundPosition = 'center';
        card.style.backgroundRepeat = 'no-repeat';
      }
    }
    if (!isMapCosmetic(token)) card.append(rarityNode(token));
    card.append(name, count);
    card.addEventListener('click', () => {
      bagSelectedId = token.id;
      renderBag({ tokens: bagTokens });
    });
    item.append(card);
    list.append(item);
  }
  paintBagDetail(bagTokens.find((row) => row.id === bagSelectedId) || null);
}

let stargazeData = null;

const GAZE_RARITY_ORDER = ['orange', 'purple', 'blue'];
const GAZE_RARITY_NAME = {
  orange: '五星',
  purple: '四星',
  blue: '三星',
};
const GAZE_RATE_NOTE = [
  '20抽必出橙色（5星）主公',
  '5抽必出紫色（4星）主公',
  '5星常规概率：8%；4星常规概率：30%，3星常规概率：62%',
].join('\n');

function gazeRateLines(data) {
  const note = data && typeof data.rateNote === 'string' && data.rateNote.trim()
    ? data.rateNote
    : GAZE_RATE_NOTE;
  return note.split(/\n/).map((line) => line.trim()).filter(Boolean);
}

function mountGazeSheet(mask) {
  if (mask && mask.parentElement !== document.body) document.body.append(mask);
}

function closeGazeSheet(id) {
  const mask = el(id);
  if (mask) mask.hidden = true;
}

async function ensureStargazeData() {
  if (stargazeData && Array.isArray(stargazeData.pool) && stargazeData.rates) return stargazeData;
  const data = await loadState();
  renderStargaze(data);
  return data;
}

function openGazeRates(data) {
  const mask = el('gazeRateMask');
  const list = el('gazeRateList');
  if (!mask || !list) return;
  list.replaceChildren();
  for (const text of gazeRateLines(data)) {
    const item = document.createElement('li');
    item.textContent = text;
    list.append(item);
  }
  mountGazeSheet(mask);
  mask.hidden = false;
}

function openGazePool(data) {
  const mask = el('gazePoolMask');
  const body = el('gazePoolBody');
  if (!mask || !body) return;
  body.replaceChildren();
  const pool = Array.isArray(data && data.pool) ? data.pool : [];
  const byStar = pool.some((row) => row && row.star);
  if (!pool.length) {
    const empty = document.createElement('p');
    empty.className = 'gaze-pool-empty';
    empty.textContent = '卡池是空的';
    body.append(empty);
  } else {
    const groups = byStar
      ? [5, 4, 3].map((star) => ({
        title: `${{ 5: '五星', 4: '四星', 3: '三星' }[star]}主公`,
        rows: pool.filter((row) => row && Number(row.star) === star),
      }))
      : GAZE_RARITY_ORDER.map((key) => ({
        title: `${GAZE_RARITY_NAME[key]}主公`,
        rows: pool.filter((row) => row && row.rarity === key),
      }));
    for (const item of groups) {
      if (!item.rows.length) continue;
      const group = document.createElement('section');
      group.className = 'gaze-pool-group';
      const title = document.createElement('h3');
      title.textContent = item.title;
      const row = document.createElement('div');
      row.className = 'gaze-pool-row';
      for (const general of item.rows) {
        const card = document.createElement('article');
        card.className = 'gaze-pool-card';
        if (general.portraitUrl) {
          const img = document.createElement('img');
          img.alt = '';
          img.src = general.portraitUrl;
          card.append(img);
        }
        const name = document.createElement('span');
        name.textContent = general.name || '';
        card.append(name);
        row.append(card);
      }
      group.append(title, row);
      body.append(group);
    }
  }
  mountGazeSheet(mask);
  mask.hidden = false;
}

function drawPriceNumber(value, fallback) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function drawPriceLabel(value, fallback) {
  const n = drawPriceNumber(value, fallback);
  return n > 0 ? `${n}元宝` : '免费';
}

function paintDrawOnePrice(node, disks, costs) {
  if (!node) return;
  const icon = node.querySelector('i');
  const label = node.querySelector('b');
  const have = Math.max(0, Number(disks) || 0);
  if (have >= 1) {
    if (icon) icon.className = 'gaze-disk';
    if (label) label.textContent = '1星盘';
    return;
  }
  if (icon) icon.className = 'gaze-coin';
  if (label) label.textContent = drawPriceLabel(costs && costs.single, 80);
}

function paintShopPremium(value) {
  const amount = Math.max(0, Number(value) || 0);
  myPremium.value = amount;
  const node = el('shopNavPremium');
  if (node) node.textContent = String(amount);
  const panel = el('shopPremium');
  if (panel) panel.textContent = String(amount);
}

function renderStargaze(data, results) {
  stargazeData = data;
  const premium = el('stargazePremium');
  const disks = el('stargazeDisks');
  const pity = el('stargazePity');
  if (premium) premium.textContent = String(data.premium ?? 0);
  if (disks) disks.textContent = String(data.starDisks ?? 0);
  paintShopPremium(data.premium);
  const pityMax = Math.max(1, Number(data.pityMax) || 20);
  const remain = Math.max(1, pityMax - (Number(data.pity) || 0));
  if (pity) pity.textContent = String(remain);
  paintDrawOnePrice(el('drawOnePrice'), data.starDisks, data.costs);
  const fivePrice = el('drawFivePrice');
  if (fivePrice) fivePrice.querySelector('b').textContent = drawPriceLabel(data.costs && data.costs.five, 390);
  const list = el('drawResult');
  if (!list || !results) return;
  list.replaceChildren();
  for (const row of results) {
    const card = document.createElement('li');
    card.className = 'general-card';
    if (row.portraitUrl) {
      const portrait = document.createElement('img');
      portrait.className = 'general-portrait';
      portrait.alt = '';
      portrait.src = row.portraitUrl;
      card.append(portrait);
    }
    const name = document.createElement('strong');
    name.textContent = row.text || row.name;
    card.append(rarityNode(row), name);
    list.append(card);
  }
}

const PREMIUM_PACKS = [
  { amount: 60, name: '60元宝' },
  { amount: 300, name: '300元宝' },
  { amount: 680, name: '680元宝' },
  { amount: 1280, name: '1280元宝' },
];

const SHOP_TABS = ['ingot', 'item', 'lord', 'frame', 'city', 'troop'];
const SHOP_KIND = { item: '道具', lord: '主公', frame: '头像框', skin: '皮肤' };
const SHOP_GOODS = {
  item: [{ id: 'enhance-card', name: '强化卡', price: 50, link: '' }],
  lord: [{ id: 'lord', name: '主公', price: 100, link: '' }],
  skin: [
    { id: 'avatar-frame', name: '头像框', price: 80, link: 'avatar-frame' },
    { id: 'city-icon', name: '主城图标', price: 100, link: 'city-icon' },
    { id: 'troop-icon', name: '部队图标', price: 80, link: 'troop-icon' },
  ],
};

let shopCityIcons = null;
let hallMallGoods = null;
let shopMainTab = 'ingot';
let shopRenderGen = 0;

function premiumPackCard(pack) {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'shop-hall-card';
  card.dataset.premiumAmount = String(pack.amount);
  const mark = document.createElement('span');
  mark.className = 'shop-hall-mark shop-hall-mark-premium';
  mark.title = '元宝';
  const name = document.createElement('strong');
  name.textContent = pack.name;
  const kind = document.createElement('span');
  kind.textContent = '元宝';
  const price = document.createElement('em');
  price.textContent = '提交后等待审核到账';
  card.append(mark, name, kind, price);
  return card;
}

function mallOnSale(item, now = Date.now()) {
  if (!item || !item.timed) return true;
  return !(item.offAt > 0 && item.offAt <= now);
}

function mallPriceLabel(price) {
  return Number(price) > 0 ? `${Number(price)} 元宝` : '免费';
}

function mallLimitLabel(item, now = Date.now()) {
  if (!item || !item.timed || !(item.offAt > 0) || item.offAt <= now) return '';
  const days = Math.max(1, Math.ceil((item.offAt - now) / 86400000));
  return `限时 剩余${days}天`;
}

function shopGoods(tab) {
  return hallMallGoods
    ? hallMallGoods.filter((row) => row.category === tab)
    : (SHOP_GOODS[tab] || []);
}

function appendMallCard(board, item, tab) {
  const onSale = mallOnSale(item);
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'shop-hall-card';
  card.dataset.goods = item.id;
  if (!onSale) card.disabled = true;
  const mark = document.createElement('span');
  mark.className = 'shop-hall-mark';
  mark.textContent = String(item.name || '商').slice(0, 1);
  const name = document.createElement('strong');
  name.textContent = item.name;
  const kind = document.createElement('span');
  kind.textContent = SHOP_KIND[tab] || '';
  const price = document.createElement('em');
  price.textContent = onSale ? mallPriceLabel(item.price) : '已下架';
  card.append(mark, name, kind, price);
  const limit = mallLimitLabel(item);
  if (limit) {
    const left = document.createElement('em');
    left.textContent = limit;
    card.append(left);
  }
  board.append(card);
}

function renderShopGoods(tab) {
  const board = el('shopHallGoods');
  if (!board) return;
  shopCityIcons = null;
  shopRenderGen += 1;
  const gen = shopRenderGen;
  board.replaceChildren();
  if (tab === 'ingot') {
    for (const pack of PREMIUM_PACKS) board.append(premiumPackCard(pack));
    return;
  }
  if (tab === 'city' || tab === 'troop') {
    const load = tab === 'city' ? loadCityIcons : loadTroopIcons;
    const paint = tab === 'city' ? appendCityIconCards : appendTroopIconCards;
    const fail = tab === 'city' ? '主城图标加载失败' : '部队图标加载失败';
    const empty = tab === 'city' ? '还没有主城图标' : '还没有部队图标';
    load().then((data) => {
      if (gen !== shopRenderGen || !board) return;
      if (tab === 'city') shopCityIcons = data;
      paint(board, data);
      if (!board.querySelector('.shop-hall-card')) board.append(emptyLine(empty));
    }).catch((err) => {
      if (gen !== shopRenderGen || !board) return;
      board.textContent = err.message || fail;
    });
    return;
  }
  if (tab === 'frame') {
    loadAvatarFrames().then((data) => {
      if (gen !== shopRenderGen || !board) return;
      appendAvatarFrameCards(board, data);
      if (!board.querySelector('.shop-hall-card')) board.append(emptyLine('还没有头像框'));
    }).catch((err) => {
      if (gen !== shopRenderGen || !board) return;
      board.textContent = err.message || '头像框加载失败';
    });
    return;
  }
  const goods = shopGoods(tab);
  if (!goods.length) {
    const empty = tab === 'lord' ? '还没有主公商品' : (tab === 'frame' ? '还没有头像框' : '这个分类还没有商品');
    board.append(emptyLine(empty));
    return;
  }
  for (const item of goods) appendMallCard(board, item, tab === 'frame' ? 'frame' : tab);
}

async function loadHallMall() {
  const res = await fetch('/api/hall-mall', { cache: 'no-store' });
  const data = await res.json().catch(() => null);
  if (res.ok && data && Array.isArray(data.goods)) hallMallGoods = data.goods;
}

async function loadCityIcons() {
  const res = await fetch(`/api/city-icons?token=${encodeURIComponent(net.token)}`, { cache: 'no-store' });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.ok) throw new Error((data && data.error) || '主城图标加载失败');
  return data;
}

function appendCityIconCards(board, data) {
  for (const item of data.icons || []) {
    const card = document.createElement('article');
    card.className = 'shop-hall-card';
    const img = document.createElement('img');
    img.className = 'shop-hall-icon';
    img.alt = '';
    img.src = `/assets/map/decor/${item.file}`;
    const name = document.createElement('strong');
    name.textContent = item.name;
    const kind = document.createElement('span');
    const onSale = item.listed !== false && mallOnSale(item);
    kind.textContent = item.owned ? '已拥有' : (onSale ? mallPriceLabel(item.price) : '已下架');
    const buy = document.createElement('button');
    buy.type = 'button';
    buy.className = 'hall-menu-btn';
    buy.dataset.cityBuy = item.code;
    buy.textContent = item.owned ? '已拥有' : (onSale ? '购买' : '已下架');
    buy.disabled = !!item.owned || !onSale;
    card.append(img, name, kind, buy);
    const limit = onSale ? mallLimitLabel(item) : '';
    if (limit) {
      const left = document.createElement('em');
      left.textContent = limit;
      card.append(left);
    }
    board.append(card);
  }
}

function renderCityIconShop(data) {
  const board = el('shopHallGoods');
  if (!board) return;
  shopCityIcons = data;
  board.replaceChildren();
  appendCityIconCards(board, data);
}

async function openCityIconShop() {
  const board = el('shopHallGoods');
  if (board) board.replaceChildren();
  try {
    renderCityIconShop(await loadCityIcons());
  } catch (err) {
    if (board) board.textContent = err.message || '主城图标加载失败';
  }
}

async function buyCityIcon(code) {
  const res = await fetch('/api/city-icons/buy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: net.token, code }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.ok) throw new Error((data && data.error) || '购买失败');
  return data;
}

async function loadAvatarFrames() {
  const res = await fetch(`/api/avatar-frames?token=${encodeURIComponent(net.token)}`, { cache: 'no-store' });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.ok) throw new Error((data && data.error) || '头像框加载失败');
  return data;
}

function appendAvatarFrameCards(board, data) {
  for (const item of data.frames || []) {
    const card = document.createElement('article');
    card.className = 'shop-hall-card';
    const img = document.createElement('img');
    img.className = 'shop-hall-icon is-frame';
    img.alt = '';
    img.src = `/assets/frames/${item.file}?v=2`;
    const name = document.createElement('strong');
    name.textContent = item.name;
    const kind = document.createElement('span');
    const onSale = item.listed !== false && mallOnSale(item);
    kind.textContent = item.owned ? '已拥有' : (onSale ? mallPriceLabel(item.price) : '已下架');
    const buy = document.createElement('button');
    buy.type = 'button';
    buy.className = 'hall-menu-btn';
    buy.dataset.frameBuy = item.code;
    buy.textContent = item.owned ? '已拥有' : (onSale ? '购买' : '已下架');
    buy.disabled = !!item.owned || !onSale;
    card.append(img, name, kind, buy);
    const limit = onSale ? mallLimitLabel(item) : '';
    if (limit) {
      const left = document.createElement('em');
      left.textContent = limit;
      card.append(left);
    }
    board.append(card);
  }
}

async function buyAvatarFrame(code) {
  const res = await fetch('/api/avatar-frames/buy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: net.token, code }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.ok) throw new Error((data && data.error) || '购买失败');
  return data;
}

async function loadTroopIcons() {
  const res = await fetch(`/api/troop-icons?token=${encodeURIComponent(net.token)}`, { cache: 'no-store' });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.ok) throw new Error((data && data.error) || '部队图标加载失败');
  return data;
}

function appendTroopIconCards(board, data) {
  for (const item of data.icons || []) {
    const card = document.createElement('article');
    card.className = 'shop-hall-card';
    const img = document.createElement('img');
    img.className = 'shop-hall-icon';
    img.alt = '';
    img.src = `/assets/troops/${item.file}`;
    const name = document.createElement('strong');
    name.textContent = item.name;
    const kind = document.createElement('span');
    const onSale = item.listed !== false && mallOnSale(item);
    kind.textContent = item.owned ? '已拥有' : (onSale ? mallPriceLabel(item.price) : '已下架');
    const buy = document.createElement('button');
    buy.type = 'button';
    buy.className = 'hall-menu-btn';
    buy.dataset.troopBuy = item.code;
    buy.textContent = item.owned ? '已拥有' : (onSale ? '购买' : '已下架');
    buy.disabled = !!item.owned || !onSale;
    card.append(img, name, kind, buy);
    const limit = onSale ? mallLimitLabel(item) : '';
    if (limit) {
      const left = document.createElement('em');
      left.textContent = limit;
      card.append(left);
    }
    board.append(card);
  }
}

function renderTroopIconShop(data) {
  const board = el('shopHallGoods');
  if (!board) return;
  board.replaceChildren();
  appendTroopIconCards(board, data);
}

async function openTroopIconShop() {
  const board = el('shopHallGoods');
  if (board) board.replaceChildren();
  try {
    renderTroopIconShop(await loadTroopIcons());
  } catch (err) {
    if (board) board.textContent = err.message || '部队图标加载失败';
  }
}

async function buyTroopIcon(code) {
  const res = await fetch('/api/troop-icons/buy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: net.token, code }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.ok) throw new Error((data && data.error) || '购买失败');
  return data;
}

function setShopTab(tab) {
  shopMainTab = SHOP_TABS.includes(tab) ? tab : 'ingot';
  const bar = el('shopHallTabs');
  if (bar) {
    for (const btn of bar.querySelectorAll('[data-shop-tab]')) {
      const on = btn.dataset.shopTab === shopMainTab;
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    }
  }
  renderShopGoods(shopMainTab);
}

function openShop() {
  loadHallMall().finally(() => {
    setShopTab('ingot');
    openPage('shopPage');
    loadState().then((data) => paintShopPremium(data.premium)).catch(() => {});
  });
}

let lordBoardPaged = false;
let lordFocusId = 0;
let lordOwnFilter = 'all';

function setLordOwnTabsVisible(visible) {
  const bar = el('generalOwnTabs');
  if (bar) bar.hidden = !visible;
}

function paintLordOwnTabs() {
  const bar = el('generalOwnTabs');
  const page = el('generalPage');
  if (!bar) return;
  if (page && page.classList.contains('match-lord')) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  for (const btn of bar.querySelectorAll('[data-own]')) {
    btn.classList.toggle('is-on', btn.dataset.own === lordOwnFilter);
  }
}

function lordsForOwnFilter(lords) {
  if (lordOwnFilter === 'unowned') return lords.filter((row) => !row.owned);
  if (lordOwnFilter === 'all') return lords;
  return lords.filter((row) => row.owned);
}

function starMarks(count) {
  const n = Math.max(0, Math.min(5, Number(count) || 0));
  return `${'★'.repeat(n)}${'☆'.repeat(5 - n)}`;
}

function lordNameTone(star) {
  const n = Number(star) || 0;
  if (n >= 5) return 'tone-orange';
  if (n >= 4) return 'tone-purple';
  return 'tone-blue';
}

function genderMark(gender) {
  const text = String(gender || '');
  if (text.includes('女')) return '♀';
  if (text.includes('男')) return '♂';
  return text;
}

function lordCard(lord, activeId) {
  if (!onRoomLordPick()) return hallLordCard(lord, activeId);
  const card = document.createElement('article');
  card.className = 'general-hero lord-pick';
  card.dataset.lordId = String(lord.id);
  if (!lord.owned) card.classList.add('is-unowned');
  if (Number(lordFocusId) === Number(lord.id) || (!lordFocusId && Number(activeId) === Number(lord.id))) {
    card.classList.add('is-focus');
  }
  if (lord.portraitUrl) card.style.backgroundImage = `url("${lord.portraitUrl}")`;
  const foot = document.createElement('div');
  foot.className = 'seat-foot';
  const name = document.createElement('strong');
  name.textContent = lord.name || '主公';
  foot.append(name);
  if (lord.owned) {
    const use = document.createElement('button');
    use.type = 'button';
    use.className = 'ghost small';
    const active = Number(activeId) === Number(lord.id);
    use.textContent = active ? '使用中' : '使用';
    use.disabled = active;
    use.addEventListener('click', () => chooseRoomLord(lord.id));
    foot.append(use);
  }
  card.addEventListener('click', (event) => {
    if (event.target.closest('button')) return;
    lordFocusId = Number(lord.id) || 0;
    paintLordDetail(generalPageData);
  });
  card.append(foot);
  return card;
}

function hallLordCard(lord, activeId) {
  const card = document.createElement('article');
  card.className = 'general-hero lord-pick lord-sheet';
  card.dataset.lordId = String(lord.id);
  if (!lord.owned) card.classList.add('is-unowned');
  if (Number(lordFocusId) === Number(lord.id) || (!lordFocusId && Number(activeId) === Number(lord.id))) {
    card.classList.add('is-focus');
  }
  const stars = document.createElement('div');
  stars.className = `lord-sheet-stars ${lordNameTone(lord.star)}`;
  stars.textContent = starMarks(lord.star);
  const art = lord.portraitUrl || lord.avatarUrl;
  if (art) card.style.backgroundImage = `url("${art}")`;
  const name = document.createElement('strong');
  name.className = `lord-sheet-name ${lordNameTone(lord.star)}`;
  name.textContent = lord.name || '主公';
  card.addEventListener('click', () => {
    lordFocusId = Number(lord.id) || 0;
    paintLordDetail(generalPageData);
  });
  card.append(stars, name);
  return card;
}

/** 技能库冷却是真实毫秒。主公界面和创建房间选主公都按默认一天 10 秒折成天，不跟当前房间规则里的一天长度走。 */
const SKILL_CATALOG_DAY_MS = 10 * 1000;

function skillCooldownLabel(skill) {
  const cooldownMs = Number(skill && skill.cooldownMs) || 0;
  if (cooldownMs <= 0) return '';
  const days = cooldownMs / SKILL_CATALOG_DAY_MS;
  const rounded = Math.round(days * 10) / 10;
  const shown = rounded > 0 ? rounded : 0.1;
  return `${Number.isInteger(shown) ? shown : shown.toFixed(1)}天`;
}

function lordSkillList(lord) {
  const skills = lord && Array.isArray(lord.skills) ? lord.skills : [];
  return skills.length ? skills : [{ name: '', effect: '', iconUrl: '', cooldownMs: 0, cooldownText: '' }];
}

/** 有消耗时用服务端文案。没有消耗时仍占同一行，写成「消耗：无」。 */
function shownSkillCost(skill) {
  const line = String(skill && skill.costLine || '').trim();
  if (line) return line;
  const named = String(skill && (skill.name || skill.effect) || '').trim();
  return named ? '消耗：无' : '';
}

function paintHallLordDetail(box, lord) {
  const wrap = document.createElement('div');
  wrap.className = 'lord-sheet-detail';
  const top = document.createElement('div');
  top.className = 'lord-sheet-top';
  const main = document.createElement('div');
  main.className = 'lord-sheet-main';
  const portrait = document.createElement('div');
  portrait.className = 'lord-sheet-portrait';
  const figure = lord.figureUrl || lord.portraitUrl;
  if (figure && !mountLordFigure(portrait, figure, lord.name || '主公', lord.fadePx)) {
    const img = document.createElement('img');
    img.className = 'lord-sheet-figure';
    img.src = figure;
    img.alt = lord.name || '主公';
    portrait.append(img);
  }
  const stats = document.createElement('div');
  stats.className = 'lord-sheet-stats';
  for (const [label, value] of [['政治', lord.politics], ['商业', lord.commerce], ['军事', lord.military]]) {
    const cell = document.createElement('span');
    cell.className = 'lord-sheet-stat';
    const name = document.createElement('em');
    name.textContent = label;
    const num = document.createElement('b');
    num.textContent = String(value ?? 0);
    cell.append(name, num);
    stats.append(cell);
  }
  for (const skill of lordSkillList(lord)) {
    const skillName = document.createElement('span');
    skillName.className = 'lord-sheet-skill';
    if (skill.iconUrl) {
      const icon = document.createElement('img');
      icon.className = 'lord-sheet-skill-icon';
      icon.src = skill.iconUrl;
      icon.alt = '';
      skillName.append(icon);
    }
    skillName.append(document.createTextNode(skill.name || '技能'));
    stats.append(skillName);
  }
  main.append(portrait, stats);
  const idCol = document.createElement('div');
  idCol.className = 'lord-sheet-id';
  const vstars = document.createElement('div');
  vstars.className = `lord-sheet-vstars ${lordNameTone(lord.star)}`;
  vstars.textContent = starMarks(lord.star);
  const nameCol = document.createElement('div');
  nameCol.className = 'lord-sheet-namecol';
  const vname = document.createElement('div');
  vname.className = 'lord-sheet-vname';
  vname.textContent = lord.name || '主公名称';
  const gender = document.createElement('div');
  gender.className = 'lord-sheet-gender';
  const genderText = String(lord.gender || '');
  if (genderText.includes('女')) gender.classList.add('is-female');
  else if (genderText.includes('男')) gender.classList.add('is-male');
  gender.textContent = genderMark(lord.gender);
  nameCol.append(vname, gender);
  idCol.append(vstars, nameCol);
  const cd = document.createElement('span');
  cd.className = 'lord-sheet-cd';
  const skills = lordSkillList(lord);
  const cooldown = skillCooldownLabel(skills[0]);
  cd.textContent = cooldown ? `CD ${cooldown}` : 'CD 无';
  top.append(main, idCol, cd);
  const effects = document.createElement('div');
  for (const skill of skills) {
    const text = String(skill.effect || '').trim();
    const costLine = shownSkillCost(skill);
    if (!text && !costLine) continue;
    const effect = document.createElement('p');
    effect.className = 'lord-sheet-effect';
    if (costLine) {
      const cost = document.createElement('span');
      cost.className = 'lord-sheet-cost';
      cost.textContent = costLine;
      effect.append(cost);
    }
    if (text) effect.append(document.createTextNode(text));
    effects.append(effect);
  }
  wrap.append(top, effects);
  box.append(wrap);
}

function paintLordDetail(data) {
  const box = el('matchLordDetail');
  const page = el('generalPage');
  const on = !!(page && !page.hidden);
  if (!box) return;
  if (!on) {
    box.hidden = true;
    box.replaceChildren();
    if (!el('roomLordPage') || el('roomLordPage').hidden) paintLordScene(null);
    return;
  }
  box.hidden = false;
  const lords = Array.isArray(data && data.lords) ? data.lords : [];
  const activeId = Number(data && data.activeId) || 0;
  if (!lordFocusId || !lords.some((row) => Number(row.id) === Number(lordFocusId))) lordFocusId = activeId;
  const lord = lords.find((row) => Number(row.id) === Number(lordFocusId)) || null;
  const board = el('generalBoard');
  if (board) {
    for (const card of board.querySelectorAll('.lord-pick')) {
      card.classList.toggle('is-focus', !!(lord && card.dataset.lordId === String(lord.id)));
    }
  }
  box.replaceChildren();
  if (!lord) {
    const empty = document.createElement('p');
    empty.className = 'match-lord-detail-empty';
    empty.textContent = '选择一位主公后，这里显示主公信息。';
    box.append(empty);
    paintLordScene(null);
    return;
  }
  if (!onRoomLordPick()) {
    paintHallLordDetail(box, lord);
    paintLordScene(lord);
    return;
  }
  paintLordScene(null);
  if (lord.portraitUrl) {
    const portrait = document.createElement('img');
    portrait.src = lord.portraitUrl;
    portrait.alt = lord.name || '主公';
    box.append(portrait);
  }
  const title = document.createElement('h3');
  title.textContent = lord.name || '主公';
  const meta = document.createElement('p');
  meta.className = 'match-lord-detail-meta';
  const bits = [];
  if (lord.gender) bits.push(lord.gender);
  if (lord.star) bits.push(`${lord.star}星`);
  if (Number(data.activeId) === Number(lord.id)) bits.push('使用中');
  meta.textContent = bits.join(' · ');
  const stats = document.createElement('div');
  stats.className = 'match-lord-stats';
  for (const [label, value] of [['政治', lord.politics], ['商业', lord.commerce], ['军事', lord.military]]) {
    const cell = document.createElement('span');
    cell.textContent = `${label} ${value ?? 0}`;
    stats.append(cell);
  }
  const skills = document.createElement('div');
  for (const row of lordSkillList(lord)) {
    const skill = document.createElement('div');
    skill.className = 'match-lord-skill';
    if (row.iconUrl) {
      const icon = document.createElement('img');
      icon.src = row.iconUrl;
      icon.alt = '';
      skill.classList.add('has-icon');
      skill.append(icon);
    }
    const skillName = document.createElement('strong');
    skillName.textContent = row.name || '技能';
    const skillText = document.createElement('p');
    const costLine = shownSkillCost(row);
    if (costLine) {
      const cost = document.createElement('span');
      cost.className = 'lord-sheet-cost';
      cost.textContent = costLine;
      skillText.append(cost);
    }
    if (row.effect) skillText.append(document.createTextNode(row.effect));
    skill.append(skillName, skillText);
    skills.append(skill);
  }
  const enhance = document.createElement('div');
  enhance.className = 'match-lord-enhance';
  const cost = document.createElement('p');
  cost.className = 'match-lord-enhance-cost';
  const ownedTokens = Math.max(0, Number(lord.tokenCount) || 0);
  const needTokens = Math.max(1, Number(lord.enhanceNeed) || 1);
  cost.textContent = `信物 ${ownedTokens}/${needTokens}`;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'primary';
  button.textContent = '强化';
  button.disabled = !lord.owned || ownedTokens < needTokens;
  enhance.append(cost, button);
  box.append(title, meta, stats, skills, enhance);
}

function hideLordPageNav() {
  const nav = el('lordPickNav');
  if (nav) nav.hidden = true;
}

function onRoomLordPick() {
  const page = el('generalPage');
  return !!(page && !page.hidden && page.classList.contains('match-lord'));
}

function paintLordPager(pages) {
  const pager = el('generalPager');
  if (onRoomLordPick()) {
    if (pager) {
      pager.hidden = true;
      pager.replaceChildren();
    }
    const nav = el('lordPickNav');
    if (nav) nav.hidden = false;
    const prev = el('lordPrevBtn');
    const next = el('lordNextBtn');
    if (prev) prev.disabled = generalPageIndex <= 0 || pages <= 1;
    if (next) next.disabled = generalPageIndex >= pages - 1 || pages <= 1;
    return;
  }
  hideLordPageNav();
  if (!pager) return;
  pager.replaceChildren();
  if (!lordBoardPaged || pages <= 1) {
    pager.hidden = true;
    return;
  }
  pager.hidden = false;
  if (isMobileHall()) {
    pager.hidden = true;
    pager.replaceChildren();
    return;
  }
  const prev = document.createElement('button');
  prev.className = 'ghost small';
  prev.type = 'button';
  prev.textContent = '上一页';
  prev.disabled = generalPageIndex <= 0;
  prev.addEventListener('click', () => {
    generalPageIndex -= 1;
    renderLordBoard(generalPageData);
  });
  const label = document.createElement('span');
  label.textContent = `${generalPageIndex + 1} / ${pages}`;
  const next = document.createElement('button');
  next.className = 'ghost small';
  next.type = 'button';
  next.textContent = '下一页';
  next.disabled = generalPageIndex >= pages - 1;
  next.addEventListener('click', () => {
    generalPageIndex += 1;
    renderLordBoard(generalPageData);
  });
  pager.append(prev, label, next);
}

let lordBoardSwipeBound = false;
let lordSwipeStart = null;
let lordSwipeConsumed = false;
let lordBoardSlide = 0;

function playLordBoardSlide(board) {
  if (!board || !isMobileHall() || !lordBoardSlide) return;
  board.classList.remove('is-page-next', 'is-page-prev');
  void board.offsetWidth;
  board.classList.add(lordBoardSlide > 0 ? 'is-page-next' : 'is-page-prev');
  lordBoardSlide = 0;
}

function turnHallLordPage(step) {
  if (!step || !generalPageData || !lordBoardPaged) return;
  const lords = lordsForOwnFilter(Array.isArray(generalPageData.lords) ? generalPageData.lords : []);
  const pages = Math.max(1, Math.ceil(lords.length / hallLordPageSize()));
  const next = generalPageIndex + step;
  if (next < 0 || next >= pages) return;
  lordBoardSlide = step;
  generalPageIndex = next;
  renderLordBoard(generalPageData);
}

function bindLordBoardSwipe() {
  const board = el('generalBoard');
  if (!board || lordBoardSwipeBound || !isMobileHall()) return;
  lordBoardSwipeBound = true;
  board.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    lordSwipeStart = { id: event.pointerId, x: event.clientX, y: event.clientY };
    lordSwipeConsumed = false;
  });
  board.addEventListener('pointerup', (event) => {
    if (!lordSwipeStart || event.pointerId !== lordSwipeStart.id) return;
    const step = lordBoardSwipeStep(lordSwipeStart.x, lordSwipeStart.y, event.clientX, event.clientY);
    lordSwipeStart = null;
    if (!step) return;
    lordSwipeConsumed = true;
    turnHallLordPage(step);
  });
  board.addEventListener('pointercancel', () => {
    lordSwipeStart = null;
  });
  board.addEventListener('click', (event) => {
    if (!lordSwipeConsumed) return;
    event.preventDefault();
    event.stopPropagation();
    lordSwipeConsumed = false;
  }, true);
}

function renderLordBoard(data) {
  generalPageData = data;
  const board = el('generalBoard');
  if (!board) return;
  board.classList.toggle('lord-board', lordBoardPaged);
  board.replaceChildren();
  const catalog = Array.isArray(data.lords) ? data.lords : [];
  const lords = lordsForOwnFilter(catalog);
  paintLordOwnTabs();
  if (!catalog.some((row) => Number(row.id) === Number(lordFocusId))) lordFocusId = Number(data.activeId) || 0;
  if (lords.length && !lords.some((row) => Number(row.id) === Number(lordFocusId))) {
    lordFocusId = Number(lords[0].id) || 0;
  }
  if (!lords.length) {
    const emptyText = lordOwnFilter === 'unowned'
      ? '没有未拥有的主公'
      : lordOwnFilter === 'all'
        ? '还没有可选择的主公'
        : '还没有已拥有的主公';
    board.append(emptyLine(emptyText));
    paintLordPager(1);
    paintLordDetail(data);
    return;
  }
  const pageSize = hallLordPageSize();
  const mobileScroll = isMobileHall() && lordBoardPaged;
  const pages = lordBoardPaged && !mobileScroll ? Math.max(1, Math.ceil(lords.length / pageSize)) : 1;
  if (generalPageIndex >= pages) generalPageIndex = pages - 1;
  if (generalPageIndex < 0) generalPageIndex = 0;
  const start = lordBoardPaged && !mobileScroll ? generalPageIndex * pageSize : 0;
  const slice = lordBoardPaged && !mobileScroll ? lords.slice(start, start + pageSize) : lords;
  for (const lord of slice) board.append(lordCard(lord, data.activeId));
  playLordBoardSlide(board);
  paintLordPager(pages);
  paintLordDetail(data);
}

async function showGeneralBoard() {
  lordBoardPaged = true;
  lordOwnFilter = 'all';
  generalPageIndex = 0;
  const board = el('generalBoard');
  if (board) board.replaceChildren(emptyLine('正在读取主公…'));
  try {
    renderLordBoard(await loadRoomLords());
  } catch (err) {
    const next = el('generalBoard');
    if (next) next.replaceChildren(emptyLine(err.message || '主公数据加载失败'));
  }
}

async function openGenerals() {
  openPage('generalPage');
  await showGeneralBoard();
}

function showRoomLordPage() {
  setHallHomeStage(false);
  setLordOwnTabsVisible(false);
  const menu = el('hallMenu');
  if (menu) menu.hidden = true;
  const hint = el('roomPickerHint');
  if (hint) hint.hidden = true;
  const list = el('roomList');
  if (list) list.hidden = true;
  const pager = el('generalPager');
  if (pager) {
    pager.hidden = true;
    pager.replaceChildren();
  }
  for (const pageId of PAGES) {
    const page = el(pageId);
    if (page) page.hidden = pageId !== 'generalPage';
  }
  syncChatZone();
}

function renderRoomLords(data) {
  lordBoardPaged = true;
  lordOwnFilter = 'all';
  generalPageIndex = 0;
  renderLordBoard(data);
}

async function loadRoomLords() {
  const res = await fetch(`/api/lords?token=${encodeURIComponent(net.token)}`, { cache: 'no-store' });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.ok) throw new Error((data && data.error) || '主公数据加载失败');
  return data;
}

async function chooseRoomLord(lordId) {
  const board = el('generalBoard');
  try {
    const res = await fetch('/api/lords/active', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: net.token, lordId }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !data.ok) throw new Error((data && data.error) || '选择主公失败');
    lordFocusId = Number(lordId) || 0;
    renderLordBoard(data);
  } catch (err) {
    if (board) board.prepend(emptyLine(err.message || '选择主公失败'));
  }
}

/** 房间玩家页里选主公：只打开主公卡片，不改房间页眉。 */
export async function openRoomGeneralBoard() {
  showRoomLordPage();
  const board = el('generalBoard');
  if (board) board.replaceChildren(emptyLine('正在读取主公…'));
  try {
    renderRoomLords(await loadRoomLords());
  } catch (err) {
    if (board) board.replaceChildren(emptyLine(err.message || '主公数据加载失败'));
  }
}

export function closeRoomGeneralBoard() {
  const page = el('generalPage');
  if (page) page.hidden = true;
  paintLordScene(null);
  setLordOwnTabsVisible(false);
  hideLordPageNav();
  syncChatZone();
}

function lordSheetPageOpen() {
  const general = el('generalPage');
  const room = el('roomLordPage');
  return !!((general && !general.hidden && !general.classList.contains('match-lord')) || (room && !room.hidden));
}

function paintLordScene(lord) {
  const img = el('lordSceneBg');
  const card = document.querySelector('#lobby .lobby-card');
  const show = !!(lordSheetPageOpen() && lord && lord.backgroundUrl);
  if (card) card.classList.toggle('has-lord-scene', show);
  if (setLordSceneShader(show ? lord.backgroundUrl : '')) {
    if (img) img.hidden = true;
    return;
  }
  const gl = el('lordSceneGl');
  if (gl) gl.hidden = true;
  if (!img) return;
  if (!show) {
    img.hidden = true;
    return;
  }
  if (img.getAttribute('src') !== lord.backgroundUrl) img.src = lord.backgroundUrl;
  img.hidden = false;
}

let roomLordOpen = false;
let roomLordOrigin = 'room';
let roomLordBackLatch = false;
let roomLordData = null;
let roomLordFocusId = 0;
let roomLordPageIndex = 0;
let roomLordOwnFilter = 'all';
let roomLordOnOpen = null;
let roomLordOnClose = null;

export function bindRoomLordChrome(handlers = {}) {
  roomLordOnOpen = handlers.onOpen || null;
  roomLordOnClose = handlers.onClose || null;
}

export function roomLordIsOpen() {
  return roomLordOpen;
}

export function roomLordOriginOf() {
  return roomLordOrigin;
}

export function takeRoomLordBack() {
  if (roomLordOpen) {
    closeRoomLordScreen();
    roomLordBackLatch = true;
    queueMicrotask(() => { roomLordBackLatch = false; });
    return true;
  }
  return roomLordBackLatch;
}

function roomSeatLordId() {
  const mine = (lobby.players || []).find((player) => player && player.id === me.id);
  return Number(mine && mine.lordId) || 0;
}

let partyLordConfirmed = false;

export function setPartyLordConfirmed(on) {
  partyLordConfirmed = !!on;
}

function displayedLordId(data) {
  if (roomLordOrigin === 'room') return roomSeatLordId();
  if (roomLordOrigin === 'match' && !partyLordConfirmed) return 0;
  return Number(data && data.activeId) || 0;
}

function roomLordsForFilter(lords) {
  if (roomLordOwnFilter === 'unowned') return lords.filter((row) => !row.owned);
  if (roomLordOwnFilter === 'all') return lords;
  return lords.filter((row) => row.owned);
}

function paintRoomLordOwnTabs() {
  const bar = el('generalOwnTabs');
  if (!bar) return;
  bar.hidden = false;
  for (const btn of bar.querySelectorAll('[data-own]')) {
    btn.classList.toggle('is-on', btn.dataset.own === roomLordOwnFilter);
  }
}

function renderRoomLordBoard() {
  const data = roomLordData;
  const board = el('roomLordBoard');
  const pager = el('roomLordPager');
  const box = el('roomLordDetail');
  if (!board || !data) return;
  board.classList.add('lord-board');
  board.replaceChildren();
  paintRoomLordOwnTabs();
  const catalog = Array.isArray(data.lords) ? data.lords : [];
  const lords = roomLordsForFilter(catalog);
  const activeId = displayedLordId(data);
  const focusInView = lords.some((row) => Number(row.id) === Number(roomLordFocusId));
  if (!focusInView) {
    roomLordFocusId = lords.some((row) => Number(row.id) === Number(activeId)) ? activeId : 0;
  }
  const pages = Math.max(1, Math.ceil(lords.length / GENERAL_PAGE_SIZE));
  if (roomLordPageIndex >= pages) roomLordPageIndex = pages - 1;
  if (roomLordPageIndex < 0) roomLordPageIndex = 0;
  if (!lords.length) {
    const emptyText = roomLordOwnFilter === 'unowned'
      ? '没有未拥有的主公'
      : roomLordOwnFilter === 'all'
        ? '还没有可选择的主公'
        : '还没有已拥有的主公';
    board.append(emptyLine(emptyText));
  } else {
    const slice = lords.slice(roomLordPageIndex * GENERAL_PAGE_SIZE, (roomLordPageIndex + 1) * GENERAL_PAGE_SIZE);
    for (const lord of slice) board.append(roomLordCard(lord, activeId));
  }
  if (pager) {
    pager.replaceChildren();
    if (pages > 1) {
      const prev = document.createElement('button');
      prev.type = 'button';
      prev.textContent = '上一页';
      prev.disabled = roomLordPageIndex <= 0;
      prev.addEventListener('click', () => {
        roomLordPageIndex -= 1;
        renderRoomLordBoard();
      });
      const label = document.createElement('span');
      label.textContent = `${roomLordPageIndex + 1} / ${pages}`;
      const next = document.createElement('button');
      next.type = 'button';
      next.textContent = '下一页';
      next.disabled = roomLordPageIndex >= pages - 1;
      next.addEventListener('click', () => {
        roomLordPageIndex += 1;
        renderRoomLordBoard();
      });
      pager.append(prev, label, next);
    }
  }
  if (!box) return;
  box.hidden = false;
  box.replaceChildren();
  const lord = lords.find((row) => Number(row.id) === Number(roomLordFocusId)) || null;
  if (!lord) {
    const empty = document.createElement('p');
    empty.className = 'match-lord-detail-empty';
    empty.textContent = '选择一位主公后，这里显示主公信息。';
    box.append(empty);
    paintLordScene(null);
    return;
  }
  paintHallLordDetail(box, lord);
  paintLordScene(lord);
}

function roomLordCard(lord, activeId) {
  const card = document.createElement('article');
  card.className = 'general-hero lord-pick lord-sheet';
  card.dataset.lordId = String(lord.id);
  if (!lord.owned) card.classList.add('is-unowned');
  if (Number(roomLordFocusId) === Number(lord.id) || (!roomLordFocusId && Number(activeId) === Number(lord.id))) {
    card.classList.add('is-focus');
  }
  const stars = document.createElement('div');
  stars.className = `lord-sheet-stars ${lordNameTone(lord.star)}`;
  stars.textContent = starMarks(lord.star);
  const art = lord.portraitUrl || lord.avatarUrl;
  if (art) card.style.backgroundImage = `url("${art}")`;
  const name = document.createElement('strong');
  name.className = `lord-sheet-name ${lordNameTone(lord.star)}`;
  name.textContent = lord.name || '主公';
  card.addEventListener('click', () => {
    roomLordFocusId = Number(lord.id) || 0;
    if (lord.owned) {
      confirmRoomLord(lord.id);
      return;
    }
    renderRoomLordBoard();
  });
  card.append(stars, name);
  return card;
}

async function confirmRoomLord(lordId) {
  try {
    const res = await fetch('/api/lords/active', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: net.token, lordId }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !data.ok) throw new Error((data && data.error) || '选择主公失败');
    roomLordData = data;
    roomLordFocusId = Number(lordId) || 0;
    closeRoomLordScreen();
  } catch (err) {
    showGameToast(err.message || '选择主公失败', 'danger');
  }
}

export function closeRoomLordScreen() {
  if (!roomLordOpen) return;
  roomLordOpen = false;
  const page = el('roomLordPage');
  if (page) page.hidden = true;
  paintLordDetail(generalPageData);
  setLordOwnTabsVisible(false);
  if (roomLordOnClose) roomLordOnClose();
  syncChatZone();
}

export async function openRoomLordScreen(origin) {
  if (lobby.origin === 'match' || lobby.origin === 'ranked') return;
  roomLordOrigin = origin === 'match' ? 'match' : 'room';
  roomLordOpen = true;
  roomLordOwnFilter = 'all';
  roomLordPageIndex = 0;
  roomLordFocusId = 0;
  if (roomLordOnOpen) roomLordOnOpen();
  const board = el('roomLordBoard');
  if (board) board.replaceChildren(emptyLine('正在读取主公…'));
  try {
    roomLordData = await loadRoomLords();
    roomLordFocusId = displayedLordId(roomLordData);
    renderRoomLordBoard();
  } catch (err) {
    if (board) board.replaceChildren(emptyLine(err.message || '主公数据加载失败'));
  }
}

function cityIconBagRows(data) {
  return (Array.isArray(data && data.owned) ? data.owned : (data && data.icons) || [])
    .filter((item) => item && item.owned !== false && item.code)
    .map((item) => ({
      id: `city:${item.code}`,
      kind: 'city-icon',
      code: item.code,
      name: item.name,
      file: item.file,
      equipped: !!(data.equipped ? item.code === data.equipped : item.equipped),
    }));
}

function troopIconIsEquipped(equipped, item) {
  if (!item || !item.code) return false;
  return String(equipped || '') === item.code;
}

function troopIconBagRows(data) {
  return (Array.isArray(data && data.owned) ? data.owned : (data && data.icons) || [])
    .filter((item) => item && item.owned !== false && item.code)
    .map((item) => ({
      id: `troop:${item.code}`,
      kind: 'troop-icon',
      code: item.code,
      name: item.name,
      file: item.file,
      equipped: troopIconIsEquipped(data.equipped, item) || item.equipped === true,
    }));
}

function avatarFrameBagRows(data) {
  return (data.frames || [])
    .filter((item) => item && item.owned && item.code)
    .map((item) => ({
      id: `frame:${item.code}`,
      kind: 'avatar-frame',
      code: item.code,
      name: item.name,
      file: item.file,
      equipped: item.code === data.equipped,
    }));
}

async function loadBagTokens() {
  const [state, icons, troops, frames] = await Promise.all([loadState(), loadCityIcons(), loadTroopIcons(), loadAvatarFrames()]);
  const cityOwned = (icons.icons || []).filter((item) => item.owned).map((item) => ({ ...item, equipped: item.code === icons.equipped }));
  const troopOwned = (troops.icons || []).filter((item) => item.owned).map((item) => ({
    ...item,
    equipped: troopIconIsEquipped(troops.equipped, item),
  }));
  return [
    ...(state.tokens || []),
    ...cityIconBagRows({ owned: cityOwned, equipped: icons.equipped }),
    ...troopIconBagRows({ owned: troopOwned, equipped: troops.equipped }),
    ...avatarFrameBagRows(frames),
  ];
}

async function openBag() {
  openPage('bagPage');
  bagSelectedId = '';
  renderBag({ tokens: [] });
  const text = el('bagDetailText');
  if (text) text.textContent = '正在读取背包…';
  try {
    renderBag({ tokens: await loadBagTokens() });
  } catch (err) {
    renderBag({ tokens: [] });
    if (text) text.textContent = err.message || '背包加载失败';
  }
}

async function openStargaze() {
  openPage('stargazePage');
  const hint = el('stargazeHint');
  if (hint) hint.textContent = '';
  const list = el('drawResult');
  if (list) list.replaceChildren();
  try {
    renderStargaze(await loadState());
  } catch (err) {
    if (hint) hint.textContent = err.message || '观星加载失败';
  }
}

async function setActive(generalId) {
  try {
    const res = await fetch('/api/generals/active', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: net.token, generalId }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !data.ok) throw new Error((data && data.error) || '上阵失败');
    renderGenerals(data);
  } catch (err) {
    const board = el('generalBoard');
    if (board) board.prepend(emptyLine(err.message || '上阵失败'));
  }
}

let drawing = false;
let gazeSkip = false;
let gazeWake = null;

function motionDelay(ms) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 30;
  return ms;
}

function pause(ms) {
  if (gazeSkip) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, motionDelay(ms));
    gazeWake = () => {
      clearTimeout(timer);
      resolve();
    };
  });
}

function setDrawBusy(busy) {
  for (const id of ['drawOneBtn', 'drawFiveBtn']) {
    const btn = el(id);
    if (btn) btn.disabled = busy;
  }
}

function gazeCaption(text) {
  const node = el('gazeCaption');
  if (node) node.textContent = text;
}

function openGaze(text) {
  gazeSkip = false;
  const stage = el('gazeStage');
  const board = el('gazeBoard');
  const skip = el('gazeSkip');
  const done = el('gazeDone');
  if (board) board.replaceChildren();
  if (skip) skip.hidden = false;
  if (done) done.hidden = true;
  if (stage) {
    if (stage.parentElement !== document.body) document.body.append(stage);
    stage.hidden = false;
    stage.classList.add('is-charge');
    stage.classList.remove('is-orange');
  }
  gazeCaption(text);
}

function closeGaze() {
  const stage = el('gazeStage');
  if (stage) {
    stage.hidden = true;
    stage.classList.remove('is-charge', 'is-orange');
  }
}

function gazeCard(row) {
  const card = document.createElement('article');
  card.className = `gaze-card rarity-${row.rarity || 'white'}`;
  const inner = document.createElement('div');
  inner.className = 'gaze-inner';
  const back = document.createElement('div');
  back.className = 'gaze-back';
  back.textContent = '星';
  const front = document.createElement('div');
  front.className = 'gaze-front';
  if (row.portraitUrl) {
    front.classList.add('has-portrait');
    front.style.backgroundImage = `url("${row.portraitUrl}")`;
  }
  const rarity = document.createElement('span');
  rarity.className = 'gaze-rarity';
  rarity.textContent = row.rarityLabel || '';
  const name = document.createElement('strong');
  name.textContent = row.name || '';
  const token = document.createElement('em');
  token.textContent = row.duplicate ? `${row.name}信物` : '';
  front.append(rarity, name, token);
  inner.append(back, front);
  card.append(inner);
  return card;
}

function showGazeDone(results) {
  const stage = el('gazeStage');
  const orange = results.some((row) => row.rarity === 'orange');
  if (stage) {
    stage.classList.remove('is-charge');
    stage.classList.toggle('is-orange', orange);
  }
  gazeCaption(orange ? '橙色主公' : '观星完成');
  const skip = el('gazeSkip');
  const done = el('gazeDone');
  if (skip) skip.hidden = true;
  if (done) done.hidden = false;
}

function finishGaze(results) {
  const board = el('gazeBoard');
  if (board) {
    board.replaceChildren();
    for (const row of results) {
      const card = gazeCard(row);
      card.classList.add('is-open');
      if (row.duplicate) card.classList.add('is-token');
      board.append(card);
    }
  }
  showGazeDone(results);
}

async function playGaze(results) {
  const board = el('gazeBoard');
  const stage = el('gazeStage');
  if (!board || !stage) return;
  stage.classList.remove('is-charge');
  gazeCaption('星象落下');
  await pause(420);
  if (gazeSkip) {
    finishGaze(results);
    return;
  }
  for (const row of results) {
    if (gazeSkip) {
      finishGaze(results);
      return;
    }
    const card = gazeCard(row);
    board.append(card);
    card.classList.add('is-in');
    gazeCaption('揭晓');
    await pause(280);
    if (gazeSkip) {
      finishGaze(results);
      return;
    }
    card.classList.add('is-open', 'is-burst');
    if (row.rarity === 'orange') {
      stage.classList.add('is-orange');
      gazeCaption('橙色主公');
    } else {
      stage.classList.remove('is-orange');
      gazeCaption(row.rarityLabel ? `${row.rarityLabel}色主公` : row.name);
    }
    await pause(row.rarity === 'orange' ? 720 : 460);
    if (gazeSkip) {
      finishGaze(results);
      return;
    }
    if (row.duplicate) {
      card.classList.add('is-token');
      gazeCaption(`${row.name}化为信物`);
      await pause(520);
    }
  }
  showGazeDone(results);
}

function waitGazeDone() {
  return new Promise((resolve) => {
    const done = el('gazeDone');
    if (!done) {
      resolve();
      return;
    }
    done.addEventListener('click', () => resolve(), { once: true });
  });
}

async function draw(count) {
  if (drawing) return;
  drawing = true;
  setDrawBusy(true);
  const hint = el('stargazeHint');
  if (hint) hint.textContent = '';
  const list = el('drawResult');
  if (list) list.replaceChildren();
  openGaze('星光汇聚');
  if (el('gazeFast')?.checked) gazeSkip = true;
  try {
    const res = await fetch('/api/generals/draw', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: net.token, count }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !data.ok) throw new Error((data && data.error) || '抽卡失败');
    const results = Array.isArray(data.results) ? data.results : [];
    await playGaze(results);
    await waitGazeDone();
    closeGaze();
    renderStargaze(data, results);
  } catch (err) {
    closeGaze();
    if (hint) hint.textContent = err.message || '抽卡失败';
  } finally {
    drawing = false;
    setDrawBusy(false);
  }
}

let roomSeatLordData = null;
let roomSeatLordLoad = null;
let roomSeatLordsShown = false;
let roomSeatFocus = 'random';
let roomSeatFocusDirty = false;
let roomSeatAck = '';
let roomSeatConfirmChain = Promise.resolve();

function roomSeatServerChoice() {
  const mine = (lobby.players || []).find((player) => player && player.id === me.id);
  if (!mine || mine.lordRandom || mine.lordName === '随机' || !(Number(mine.lordId) > 0)) return 'random';
  return String(mine.lordId);
}

function roomSeatChoiceKey() {
  const server = roomSeatServerChoice();
  if (roomSeatAck && server === roomSeatAck) roomSeatAck = '';
  return roomSeatAck || server;
}

function rememberRoomSeatChoice(focus) {
  roomSeatAck = String(focus);
  const mine = (lobby.players || []).find((player) => player && player.id === me.id);
  if (mine) {
    if (roomSeatAck === 'random') {
      mine.lordId = 0;
      mine.lordName = '随机';
      mine.lordRandom = true;
      mine.lordAvatar = '';
      mine.lordPortrait = '';
    } else {
      const lord = ((roomSeatLordData && roomSeatLordData.lords) || []).find((row) => String(row.id) === roomSeatAck);
      if (lord) {
        mine.lordId = Number(lord.id) || 0;
        mine.lordName = lord.name || '';
        mine.lordRandom = false;
        mine.lordAvatar = lord.avatarUrl || lord.portraitUrl || '';
        mine.lordPortrait = lord.portraitUrl || '';
      }
    }
  }
  document.dispatchEvent(new CustomEvent('room-lord-local'));
}

function roomSeatLocked() {
  return !!(me.ready || lobby.phase === 'countdown' || lobby.phase === 'playing' || lobby.phase === 'result');
}

function focusRoomSeatLord(id) {
  if (roomSeatLocked()) return;
  roomSeatFocus = id;
  roomSeatFocusDirty = true;
  paintRoomSeatLords();
}

function roomLordTile({ id, name, art, focus, onClick }) {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = `room-lord-tile${id === 'random' ? ' is-random' : ''}${focus ? ' is-focus' : ''}`;
  card.dataset.lordId = id;
  if (art) {
    const img = document.createElement('img');
    img.src = art;
    img.alt = '';
    img.draggable = false;
    card.append(img);
  } else {
    const mark = document.createElement('span');
    mark.className = 'room-lord-random-mark';
    mark.textContent = '?';
    card.append(mark);
  }
  const label = document.createElement('strong');
  label.textContent = name;
  card.append(label);
  card.addEventListener('click', onClick);
  return card;
}

function paintRandomLordDetail(box) {
  const wrap = document.createElement('div');
  wrap.className = 'lord-sheet-detail room-random-detail';
  const mark = document.createElement('div');
  mark.className = 'room-random-mark';
  mark.textContent = '?';
  const name = document.createElement('div');
  name.className = 'lord-sheet-vname';
  name.textContent = '随机';
  const note = document.createElement('p');
  note.className = 'room-random-note';
  note.textContent = '开局时从已拥有的主公中随机一位';
  wrap.append(mark, name, note);
  box.append(wrap);
}

function paintRoomSeatSelect(confirmed) {
  const button = el('roomLordSelectBtn');
  if (!button) return;
  const same = String(roomSeatFocus) === String(confirmed);
  button.textContent = same ? '已选择' : '选择';
  button.disabled = roomSeatLocked() || same;
}

function paintRoomSeatLordDetail(owned) {
  const box = el('roomSeatLordDetail');
  if (!box) return;
  box.replaceChildren();
  if (String(roomSeatFocus) === 'random') {
    paintRandomLordDetail(box);
    return;
  }
  const lord = owned.find((row) => String(row.id) === String(roomSeatFocus));
  if (!lord) return;
  paintHallLordDetail(box, lord);
}

function paintRoomSeatLords() {
  const board = el('roomSeatLordBoard');
  const data = roomSeatLordData;
  if (!board || !data) return;
  const owned = (Array.isArray(data.lords) ? data.lords : []).filter((row) => row && row.owned);
  const confirmed = roomSeatChoiceKey();
  if (!roomSeatFocusDirty) roomSeatFocus = confirmed;
  else if (String(roomSeatFocus) === String(confirmed)) roomSeatFocusDirty = false;
  if (roomSeatFocus !== 'random' && !owned.some((row) => String(row.id) === String(roomSeatFocus))) {
    roomSeatFocus = 'random';
  }
  const scroll = board.scrollTop;
  board.replaceChildren(roomLordTile({
    id: 'random',
    name: '随机',
    focus: String(roomSeatFocus) === 'random',
    onClick: () => focusRoomSeatLord('random'),
  }));
  for (const lord of owned) {
    board.append(roomLordTile({
      id: String(lord.id),
      name: lord.name || '主公',
      art: lord.avatarUrl || lord.portraitUrl,
      focus: String(roomSeatFocus) === String(lord.id),
      onClick: () => {
        focusRoomSeatLord(String(lord.id));
        void confirmRoomSeatLord();
      },
    }));
  }
  board.scrollTop = scroll;
  paintRoomSeatLordDetail(owned);
  paintRoomSeatSelect(confirmed);
}

/** 房间里中间一排已拥有的主公。离开房间后再进来会重新读一次。 */
export function syncRoomSeatLords() {
  const body = el('lobbyBody');
  const board = el('roomSeatLordBoard');
  if (!body || body.hidden || !board) {
    roomSeatLordsShown = false;
    roomSeatAck = '';
    return;
  }
  if (!roomSeatLordsShown) {
    roomSeatLordsShown = true;
    roomSeatLordData = null;
    roomSeatFocusDirty = false;
    roomSeatAck = '';
    roomSeatFocus = roomSeatChoiceKey();
  }
  if (!roomSeatLordData) {
    if (!roomSeatLordLoad) {
      board.replaceChildren(emptyLine('正在读取主公…'));
      roomSeatLordLoad = loadRoomLords()
        .then((data) => {
          roomSeatLordData = data;
          roomSeatLordLoad = null;
          paintRoomSeatLords();
        })
        .catch((err) => {
          roomSeatLordLoad = null;
          board.replaceChildren(emptyLine(err.message || '主公数据加载失败'));
        });
    }
    return;
  }
  paintRoomSeatLords();
}

function enqueueRoomSeat(task) {
  const run = roomSeatConfirmChain.then(task, task);
  roomSeatConfirmChain = run.then(() => {}, () => {});
  return run;
}

async function confirmRoomSeatLordNow() {
  if (roomSeatLocked()) return false;
  const focus = String(roomSeatFocus);
  if (focus === String(roomSeatChoiceKey())) return true;
  const button = el('roomLordSelectBtn');
  if (button) button.disabled = true;
  try {
    const body = focus === 'random'
      ? { token: net.token, random: true }
      : { token: net.token, lordId: Number(focus) };
    const res = await fetch('/api/lords/active', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !data.ok) throw new Error((data && data.error) || '选择主公失败');
    if (focus !== 'random') roomSeatLordData = data;
    roomSeatFocus = focus;
    roomSeatFocusDirty = true;
    rememberRoomSeatChoice(focus);
    paintRoomSeatLords();
    return true;
  } catch (err) {
    showGameToast(err.message || '选择主公失败', 'danger');
    paintRoomSeatLords();
    return false;
  }
}

/** 点已拥有的主公，或按底部「选择」，都会提交当前看着的主公。 */
export function confirmRoomSeatLord() {
  return enqueueRoomSeat(() => confirmRoomSeatLordNow());
}

/** 准备或开始前，把正在看的具体主公交出去。看着「随机」时不改已选定的主公。 */
export function commitViewedRoomLord() {
  return enqueueRoomSeat(async () => {
    if (String(roomSeatFocus) === 'random') return true;
    return confirmRoomSeatLordNow();
  });
}

export function initGenerals() {
  el('generalOwnTabs')?.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-own]');
    if (!btn) return;
    const next = btn.dataset.own;
    if (next !== 'owned' && next !== 'unowned' && next !== 'all') return;
    if (roomLordOpen) {
      if (next === roomLordOwnFilter) return;
      roomLordOwnFilter = next;
      roomLordPageIndex = 0;
      renderRoomLordBoard();
      return;
    }
    if (!generalPageData) return;
    if (next === lordOwnFilter) return;
    lordOwnFilter = next;
    generalPageIndex = 0;
    renderLordBoard(generalPageData);
  });
  el('lordPrevBtn')?.addEventListener('click', () => {
    if (!generalPageData || generalPageIndex <= 0) return;
    generalPageIndex -= 1;
    renderLordBoard(generalPageData);
  });
  el('lordNextBtn')?.addEventListener('click', () => {
    if (!generalPageData) return;
    const lords = lordsForOwnFilter(Array.isArray(generalPageData.lords) ? generalPageData.lords : []);
    const pages = Math.max(1, Math.ceil(lords.length / GENERAL_PAGE_SIZE));
    if (generalPageIndex >= pages - 1) return;
    generalPageIndex += 1;
    renderLordBoard(generalPageData);
  });
  el('shopHallTabs')?.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-shop-tab]');
    if (!btn) return;
    const next = btn.dataset.shopTab;
    if (!SHOP_TABS.includes(next)) return;
    setShopTab(next);
  });
  el('shopPremiumPlus')?.addEventListener('click', () => {
    setShopTab('ingot');
  });
  el('shopHallGoods')?.addEventListener('click', async (event) => {
    const premiumBuy = event.target.closest('[data-premium-amount]');
    if (premiumBuy) {
      premiumBuy.disabled = true;
      try {
        const res = await fetch('/api/recharge', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: net.token, amount: Number(premiumBuy.dataset.premiumAmount) }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || !data.ok) throw new Error((data && data.error) || '提交失败');
        showGameToast(`元宝订单已提交：${premiumBuy.dataset.premiumAmount}，等待管理员确认后到账`);
      } catch (err) {
        showGameToast(err.message || '提交失败', 'danger');
      } finally {
        premiumBuy.disabled = false;
      }
      return;
    }
    const back = event.target.closest('[data-shop-back]');
    if (back) {
      setShopTab('frame');
      return;
    }
    const open = event.target.closest('[data-shop-open]');
    if (open && open.dataset.shopOpen === 'city-icon') {
      await openCityIconShop();
      return;
    }
    if (open && open.dataset.shopOpen === 'troop-icon') {
      await openTroopIconShop();
      return;
    }
    const troopBuy = event.target.closest('[data-troop-buy]');
    if (troopBuy) {
      if (troopBuy.disabled) return;
      troopBuy.disabled = true;
      try {
        await buyTroopIcon(troopBuy.dataset.troopBuy);
        renderShopGoods('troop');
        showGameToast('已购买部队图标');
      } catch (err) {
        troopBuy.disabled = false;
        showGameToast(err.message || '购买失败', 'danger');
      }
      return;
    }
    const frameBuy = event.target.closest('[data-frame-buy]');
    if (frameBuy) {
      if (frameBuy.disabled) return;
      frameBuy.disabled = true;
      try {
        await buyAvatarFrame(frameBuy.dataset.frameBuy);
        renderShopGoods('frame');
        showGameToast('已购买头像框');
      } catch (err) {
        frameBuy.disabled = false;
        showGameToast(err.message || '购买失败', 'danger');
      }
      return;
    }
    const buy = event.target.closest('[data-city-buy]');
    if (!buy || buy.disabled) return;
    buy.disabled = true;
    try {
      await buyCityIcon(buy.dataset.cityBuy);
      renderShopGoods('city');
      showGameToast('已购买主城图标');
    } catch (err) {
      buy.disabled = false;
      showGameToast(err.message || '购买失败', 'danger');
    }
  });
  el('hallShopBtn')?.addEventListener('click', openShop);
  el('hallGeneralBtn')?.addEventListener('click', openGenerals);
  el('hallStargazeBtn')?.addEventListener('click', openStargaze);
  el('hallBagBtn')?.addEventListener('click', openBag);
  el('profileTabInfo')?.addEventListener('click', () => setProfileTab('info'));
  const bagClosed = () => {
    const hint = el('bagActionHint');
    if (hint) hint.textContent = '还没开放';
  };
  el('bagSellBtn')?.addEventListener('click', bagClosed);
  el('bagUseBtn')?.addEventListener('click', async () => {
    const token = bagTokens.find((row) => row.id === bagSelectedId);
    const hint = el('bagActionHint');
    if (!isMapCosmetic(token)) {
      bagClosed();
      return;
    }
    const equipUrl = token.kind === 'troop-icon'
      ? '/api/troop-icons/equip'
      : (token.kind === 'avatar-frame' ? '/api/avatar-frames/equip' : '/api/city-icons/equip');
    const wasEquipped = !!token.equipped;
    try {
      const res = await fetch(equipUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: net.token,
          code: wasEquipped ? '' : token.code,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || !data.ok) throw new Error((data && data.error) || '使用失败');
      bagSelectedId = token.id;
      renderBag({ tokens: await loadBagTokens() });
      if (hint) {
        if (token.kind === 'avatar-frame') hint.textContent = wasEquipped ? '已恢复原来的头像' : '已使用这个头像框';
        else if (token.kind === 'troop-icon') hint.textContent = wasEquipped ? '已恢复默认部队标记' : '已使用这个部队皮肤';
        else hint.textContent = wasEquipped ? '已恢复默认主城图标' : '已使用这个主城图标';
      }
    } catch (err) {
      if (hint) hint.textContent = err.message || '使用失败';
    }
  });
  el('hallPageBack')?.addEventListener('click', (event) => {
    if (takeRoomLordBack()) {
      event.stopImmediatePropagation();
      return;
    }
    showHallHome();
    setHallHint('');
  });
  el('drawOneBtn')?.addEventListener('click', () => draw(1));
  el('drawFiveBtn')?.addEventListener('click', () => draw(5));
  el('gazeBack')?.addEventListener('click', () => el('hallPageBack')?.click());
  el('gazePoolBtn')?.addEventListener('click', async () => {
    const hint = el('stargazeHint');
    try {
      openGazePool(await ensureStargazeData());
    } catch (err) {
      if (hint) hint.textContent = err.message || '卡池加载失败';
    }
  });
  el('gazeRateBtn')?.addEventListener('click', async () => {
    const hint = el('stargazeHint');
    try {
      openGazeRates(await ensureStargazeData());
    } catch (err) {
      if (hint) hint.textContent = err.message || '概率加载失败';
    }
  });
  for (const [maskId, closeId] of [['gazeRateMask', 'gazeRateClose'], ['gazePoolMask', 'gazePoolClose']]) {
    el(closeId)?.addEventListener('click', () => closeGazeSheet(maskId));
    el(maskId)?.addEventListener('click', (event) => {
      if (event.target === el(maskId)) closeGazeSheet(maskId);
    });
  }
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (el('gazeRateMask') && !el('gazeRateMask').hidden) closeGazeSheet('gazeRateMask');
    if (el('gazePoolMask') && !el('gazePoolMask').hidden) closeGazeSheet('gazePoolMask');
  });
  el('gazeSkip')?.addEventListener('click', () => {
    gazeSkip = true;
    if (gazeWake) gazeWake();
  });
}
