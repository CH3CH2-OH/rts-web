/**
 * 管理后台前端
 *   - 房间数据：轮询 /api/admin/state
 *   - 游戏规则：草稿保存 → 手动应用
 *   - 地图创建：六边形格子编辑器，涂抹地形后保存
 *
 * 与游戏前端完全分离：后台只访问 /api/admin/*，不连接游戏 WebSocket。
 */

import { hexEdgeNeighbor, hexMetrics, hexPath, strokeHexEdges, traceHex } from '../js/hex.js';
import { colorWithAlpha, innerContours } from '../js/cityOutline.js';
import {
  TERRAIN_EMPTY,
  TERRAIN_LIST,
  loadTerrainImages,
  normalizeTerrainGrid,
  normalizeWildTerrain,
  reloadTerrainImage,
  terrainCodeAt,
} from '../js/terrain.js';
import {
  CELL_BUILD,
  CELL_MARCH,
  CELL_SLOW,
  cellAttrAt,
  normalizeCellAttrGrid,
  withCellAttr,
} from '../js/cellAttrs.js';
import { drawCellAttrIcons } from '../js/cellAttrIcons.js';
import { drawGroundBase, drawNaturalFeature } from '../js/mapGround.js';
import {
  backgroundCoversCell,
  cellHiddenByBackground,
  mapBackgroundImage,
  mapBackgroundUrl,
  onMapBackgroundLoad,
  paintMapBackground,
  terrainHiddenByBackground,
} from '../js/mapBackground.js';
import {
  DECOR_EMPTY,
  DECOR_LIST,
  decorCodeAt,
  decorImage,
  decorOf,
  drawDecorSprite,
  drawLevelMarkerSprite,
  LEVEL_MARKER_GROUPS,
  createdLevelNumbers,
  ensureLevelMarkers,
  levelMarkerCatalog,
  levelMarkerCodeOf,
  loadDecorImages,
  normalizeDecorGrid,
  reloadDecorImage,
} from '../js/decor.js';
import { troopMarkerCatalog } from '../js/troopMarkers.js';
import { avatarFrameCatalog } from '../js/avatarFrames.js';

// 地图格子只分两种：某座城的领地格 / 空地。城下标用双位十六进制编码（00-ff），空地 ".."
// 每座城的颜色由后台调色板自选（不限数量、不预设 12 色），每城只能有一个核心点（画实心五角星）
const EMPTY_TILE = '.';
const EMPTY_CODE = '..';
const MAX_CITIES = 256;

// 新增城池时的默认配色轮换，之后可用取色器任意改
const CITY_DEFAULT_COLORS = [
  '#3fe0c8', '#e8b45a', '#e0564f', '#4aa3e0', '#9d7ce8', '#6fbf5f',
  '#ef8a3a', '#d9609f', '#a7b3b1', '#5b7ce0', '#d3c04a', '#e8f2f0',
];

function cityTileChar(index) {
  if (!Number.isInteger(index) || index < 0 || index >= MAX_CITIES) return '';
  return index.toString(16).padStart(2, '0');
}

function tileIndexOfCode(code) {
  if (!code || code === EMPTY_CODE || code === EMPTY_TILE) return -1;
  const n = parseInt(code, 16);
  return Number.isInteger(n) && n >= 0 && n < MAX_CITIES ? n : -1;
}

function tileCodeAt(row, x) {
  return String(row || '').slice(x * 2, x * 2 + 2);
}

/** 把一行拆成每格编码数组（越界/非法回落空地） */
function rowCodes(row, width) {
  const out = [];
  for (let x = 0; x < width; x++) out.push(tileCodeAt(row, x) || EMPTY_CODE);
  return out;
}

// 兼容旧调用名
const cityChar = cityTileChar;
const cityIndexOf = tileIndexOfCode;
const el = (id) => document.getElementById(id);

/** 只读字段的轻量标记：黄色圆圈感叹号，悬停才显示锁定原因 */
function fixedMark(tip = '创建房间时固定') {
  const mark = document.createElement('span');
  mark.className = 'fixed-mark';
  mark.dataset.tip = tip;
  mark.title = tip;
  mark.setAttribute('aria-label', tip);
  mark.setAttribute('role', 'img');
  mark.textContent = '!';
  return mark;
}

/** 给带 data-fixed-tip 的字段追加标记；字段本身仍可正常渲染、禁用 */
function decorateFixedMarks(root = document) {
  for (const node of root.querySelectorAll('[data-fixed-tip]')) {
    if (node.tagName === 'LABEL') {
      if (!node.querySelector(':scope > .fixed-mark')) {
        node.append(fixedMark(node.dataset.fixedTip || '创建房间时固定'));
      }
      continue;
    }
    const next = node.nextElementSibling;
    if (!next || !next.classList.contains('fixed-mark')) {
      node.after(fixedMark(node.dataset.fixedTip || '创建房间时固定'));
    }
  }
}

/** 字段说明：收起正文，右上角绿色问号，悬停显示说明 */
let helpTipEl = null;

function getHelpTipEl() {
  if (helpTipEl) return helpTipEl;
  helpTipEl = document.createElement('div');
  helpTipEl.id = 'adminHelpTip';
  helpTipEl.className = 'admin-help-tip';
  helpTipEl.setAttribute('role', 'tooltip');
  helpTipEl.hidden = true;
  document.body.appendChild(helpTipEl);
  return helpTipEl;
}

function showHelpTip(anchor, text) {
  const tip = getHelpTipEl();
  tip.textContent = text;
  tip.hidden = false;

  const rect = anchor.getBoundingClientRect();
  const gap = 8;
  const tipRect = tip.getBoundingClientRect();
  let left = rect.right - tipRect.width;
  if (left < gap) left = gap;
  if (left + tipRect.width > window.innerWidth - gap) {
    left = window.innerWidth - gap - tipRect.width;
  }
  let top = rect.bottom + gap;
  if (top + tipRect.height > window.innerHeight - gap) {
    top = rect.top - tipRect.height - gap;
  }
  tip.style.left = `${Math.max(gap, left)}px`;
  tip.style.top = `${Math.max(gap, top)}px`;
}

function hideHelpTip() {
  if (helpTipEl) helpTipEl.hidden = true;
}

function helpMark(text, inline = false) {
  const mark = document.createElement('span');
  mark.className = inline ? 'help-mark inline' : 'help-mark';
  mark.tabIndex = 0;
  mark.textContent = '?';
  mark.setAttribute('role', 'img');
  mark.setAttribute('aria-label', text);
  mark.addEventListener('mouseenter', () => showHelpTip(mark, text));
  mark.addEventListener('mouseleave', hideHelpTip);
  mark.addEventListener('focus', () => showHelpTip(mark, text));
  mark.addEventListener('blur', hideHelpTip);
  return mark;
}

function decorateFieldTips(root = document) {
  for (const tip of root.querySelectorAll('.field-tip')) {
    if (tip.dataset.helpMarked === '1') continue;
    const text = tip.textContent.replace(/\s+/g, ' ').trim();
    if (!text) continue;

    const field = tip.closest('.field');
    if (field) {
      if (field.querySelector('.help-mark')) continue;
      tip.dataset.helpMarked = '1';
      const subhead = field.querySelector(':scope > label')
        ? null
        : field.querySelector(':scope > .battle-loss-head .field-subhead');
      if (subhead) subhead.after(helpMark(text, true));
      else field.append(helpMark(text));
      continue;
    }

    const speedCard = tip.closest('.battle-speed-card');
    if (speedCard) {
      const title = speedCard.querySelector('.battle-damage-title');
      if (!title || speedCard.querySelector('.help-mark')) continue;
      tip.dataset.helpMarked = '1';
      title.after(helpMark(text, true));
      continue;
    }

    const sub = tip.closest('.rule-sub-section');
    if (sub && !field) {
      if (sub.querySelector('.help-mark')) continue;
      tip.dataset.helpMarked = '1';
      sub.prepend(helpMark(text, true));
      continue;
    }

    const card = tip.closest('.scheme-admin-card');
    if (card) {
      if (card.querySelector('.scheme-admin-head .help-mark')) continue;
      tip.dataset.helpMarked = '1';
      const head = card.querySelector('.scheme-admin-head');
      (head || card).append(helpMark(text, true));
    }
  }
  for (const hint of root.querySelectorAll('.rule-sub-head .hint')) {
    if (hint.dataset.helpMarked === '1') continue;
    const text = hint.textContent.replace(/\s+/g, ' ').trim();
    if (text.length < 90) continue;
    const title = hint.parentElement && hint.parentElement.querySelector('h3');
    if (!title || title.querySelector('.help-mark')) continue;
    hint.dataset.helpMarked = '1';
    title.append(helpMark(text, true));
  }
}

const refs = {
  liveDot: el('liveDot'),
  liveText: el('liveText'),
  configRoomPicker: el('configRoomPicker'),
  configRoomSelect: el('configRoomSelect'),
  dirtyPill: el('dirtyPill'),
  roomStats: el('roomStats'),
  roomSeats: el('roomSeats'),
  roomConfig: el('roomConfig'),
  roomRuleSource: el('roomRuleSource'),
  roomMapConfig: el('roomMapConfig'),
  roomMapCities: el('roomMapCities'),
  roomStatus: el('roomStatus'),
  analyticsStats: el('analyticsStats'),
  analyticsPlayers: el('analyticsPlayers'),
  analyticsResources: el('analyticsResources'),
  analyticsBuildings: el('analyticsBuildings'),
  analyticsTrend: el('analyticsTrend'),
  analyticsStatus: el('analyticsStatus'),
  rulesForm: el('rulesForm'),
  fCountdown: el('fCountdown'),
  fMoney: el('fMoney'),
  fFood: el('fFood'),
  fTroops: el('fTroops'),
  fHonor: el('fHonor'),
  fDay: el('fDay'),
  fMinMoney: el('fMinMoney'),
  fMinFood: el('fMinFood'),
  fTroopFood: el('fTroopFood'),
  fTraitPolitics: el('fTraitPolitics'),
  fTraitCommerce: el('fTraitCommerce'),
  fTraitMilitary: el('fTraitMilitary'),
  fRecruitPayKind: el('fRecruitPayKind'),
  fRecruitPrice: el('fRecruitPrice'),
  fRecruitCooldown: el('fRecruitCooldown'),
  fTransportCooldown: el('fTransportCooldown'),
  fCapitalMoveCooldown: el('fCapitalMoveCooldown'),
  fBuildingLimit: el('fBuildingLimit'),
  fFamilyMax: el('fFamilyMax'),
  fCaptiveMax: el('fCaptiveMax'),
  fMaxBuilds: el('fMaxBuilds'),
  fMarchSeconds: el('fMarchSeconds'),
  fMarchInsideMs: el('fMarchInsideMs'),
  fBattleSeconds: el('fBattleSeconds'),
  fFortressBuildMoney: el('fFortressBuildMoney'),
  fFarmBuildMoney: el('fFarmBuildMoney'),
  fFarmDefense: el('fFarmDefense'),
  fFarmFoodBonus: el('fFarmFoodBonus'),
  fFarmRepairMoney: el('fFarmRepairMoney'),
  fFarmPlunderFood: el('fFarmPlunderFood'),
  fFarmRepairCooldown: el('fFarmRepairCooldown'),
  fMarketBuildMoney: el('fMarketBuildMoney'),
  fMarketDefense: el('fMarketDefense'),
  fMarketMoneyBonus: el('fMarketMoneyBonus'),
  fMarketRepairMoney: el('fMarketRepairMoney'),
  fMarketPlunderMoney: el('fMarketPlunderMoney'),
  fMarketRepairCooldown: el('fMarketRepairCooldown'),
  fFortressAbsorb: el('fFortressAbsorb'),
  fFortressRepairMoney: el('fFortressRepairMoney'),
  fFortressRepairCooldown: el('fFortressRepairCooldown'),
  fPublicityPayKind: el('fPublicityPayKind'),
  fPublicityCostAmount: el('fPublicityCostAmount'),
  fCooldownPublicity: el('fCooldownPublicity'),
  fPublicityHonor: el('fPublicityHonor'),
  fDepriveCost: {
    money: el('fDepriveCostMoney'),
    food: el('fDepriveCostFood'),
    troops: el('fDepriveCostTroops'),
    premium: el('fDepriveCostPremium'),
    honor: el('fDepriveCostHonor'),
  },
  fDefyCost: {
    money: el('fDefyCostMoney'),
    food: el('fDefyCostFood'),
    troops: el('fDefyCostTroops'),
    premium: el('fDefyCostPremium'),
    honor: el('fDefyCostHonor'),
  },
  fEnfeoffReward: {
    money: el('fEnfeoffRewardMoney'),
    food: el('fEnfeoffRewardFood'),
    troops: el('fEnfeoffRewardTroops'),
    premium: el('fEnfeoffRewardPremium'),
    honor: el('fEnfeoffRewardHonor'),
  },
  fNpcMarryCost: {
    money: el('fNpcMarryCostMoney'),
    food: el('fNpcMarryCostFood'),
    troops: el('fNpcMarryCostTroops'),
    premium: el('fNpcMarryCostPremium'),
    honor: el('fNpcMarryCostHonor'),
  },
  fNpcDivorceCost: {
    money: el('fNpcDivorceCostMoney'),
    food: el('fNpcDivorceCostFood'),
    troops: el('fNpcDivorceCostTroops'),
    premium: el('fNpcDivorceCostPremium'),
    honor: el('fNpcDivorceCostHonor'),
  },
  fNpcBreedCost: {
    money: el('fNpcBreedCostMoney'),
    food: el('fNpcBreedCostFood'),
    troops: el('fNpcBreedCostTroops'),
    premium: el('fNpcBreedCostPremium'),
    honor: el('fNpcBreedCostHonor'),
  },
  fRaidMoneyPercent: el('fRaidMoneyPercent'),
  fRaidFoodPercent: el('fRaidFoodPercent'),
  fRaidDemolishInnerBuildings: el('fRaidDemolishInnerBuildings'),
  fRaidDemolishOuterBuildings: el('fRaidDemolishOuterBuildings'),
  fRaidHonorCost: el('fRaidHonorCost'),
  fSeizeGarrisonSeconds: el('fSeizeGarrisonSeconds'),
  fOccupationShieldDays: el('fOccupationShieldDays'),
  fSettleCountdownMs: el('fSettleCountdownMs'),
  fVictoryCountdownCutoffMs: el('fVictoryCountdownCutoffMs'),
  fCabinetMax: el('fCabinetMax'),
  fCabinetApplyCooldownSeconds: el('fCabinetApplyCooldownSeconds'),
  fVassalDecisionSeconds: el('fVassalDecisionSeconds'),
  fConscriptMarchSeconds: el('fConscriptMarchSeconds'),
  fConscriptCooldownSeconds: el('fConscriptCooldownSeconds'),
  fReliefRejectSeconds: el('fReliefRejectSeconds'),
  fReliefDispatchSeconds: el('fReliefDispatchSeconds'),
  fAidRejectSeconds: el('fAidRejectSeconds'),
  fAidDispatchSeconds: el('fAidDispatchSeconds'),
  fVassalRequestCooldownSeconds: el('fVassalRequestCooldownSeconds'),
  fNpcBreedDays: el('fNpcBreedDays'),
  fNpcGrowthDays: el('fNpcGrowthDays'),
  fNpcBreedLimit: el('fNpcBreedLimit'),
  fNpcDrawCost: {
    money: el('fNpcDrawCostMoney'),
    food: el('fNpcDrawCostFood'),
    troops: el('fNpcDrawCostTroops'),
    premium: el('fNpcDrawCostPremium'),
    honor: el('fNpcDrawCostHonor'),
  },
  fVassalTaxMoneyMin: el('fVassalTaxMoneyMin'),
  fVassalTaxMoneyMax: el('fVassalTaxMoneyMax'),
  fVassalTaxFoodMin: el('fVassalTaxFoodMin'),
  fVassalTaxFoodMax: el('fVassalTaxFoodMax'),
  rulesStatus: el('rulesStatus'),
  ruleSchemeFields: el('ruleSchemeFields'),
  ruleBuildingGrid: el('ruleBuildingGrid'),
  mapList: el('mapList'),
  mapPickerBtn: el('mapPickerBtn'),
  cityList: el('cityList'),
  cityPager: el('cityPager'),
  copyCityLayoutBtn: el('copyCityLayoutBtn'),
  inspectCityBtn: el('inspectCityBtn'),
  cityFilter: el('cityFilter'),
  cityLevelList: el('cityLevelList'),
  addCityLevelBtn: el('addCityLevelBtn'),
  brushErase: el('brushErase'),
  addCityBtn: el('addCityBtn'),
  mapCanvas: el('mapCanvas'),
  mapW: el('mapW'),
  mapH: el('mapH'),
  zoomInBtn: el('zoomInBtn'),
  zoomOutBtn: el('zoomOutBtn'),
  zoomLabel: el('zoomLabel'),
  mapStatus: el('mapStatus'),
  railOrders: el('railOrders'),
  orderFilter: el('orderFilter'),
  orderStats: el('orderStats'),
  orderTable: el('orderTable'),
  orderPager: el('orderPager'),
  orderPrevBtn: el('orderPrevBtn'),
  orderNextBtn: el('orderNextBtn'),
  orderPageLabel: el('orderPageLabel'),
  orderStatus: el('orderStatus'),
  saveShopBtn: el('saveShopBtn'),
  shopOpen: el('shopOpen'),
  shopAuto: el('shopAuto'),
  shopOpenAt: el('shopOpenAt'),
  shopCloseAt: el('shopCloseAt'),
  shopAdminGrid: el('shopAdminGrid'),
  shopStatus: el('shopStatus'),
  roomsStats: el('roomsStats'),
  roomsPlayers: el('roomsPlayers'),
  roomsStatus: el('roomsStatus'),
  roomStatus: el('roomStatus'),
  roomsGrid: el('roomsGrid'),
  roomDraftsList: el('roomDraftsList'),
  ruleSetsList: el('ruleSetsList'),
  ruleSetNameInput: el('ruleSetNameInput'),
  ruleHiddenFromPlayers: el('ruleHiddenFromPlayers'),
  saveRuleSetBtn: el('saveRuleSetBtn'),
  cancelRuleSetBtn: el('cancelRuleSetBtn'),
  createRuleSetBtn: el('createRuleSetBtn'),
  importRuleSetBtn: el('importRuleSetBtn'),
  importRuleSetFile: el('importRuleSetFile'),
  ruleBackBtn: el('ruleBackBtn'),
  rulesForm: el('rulesForm'),
  ruleViewPanel: el('ruleViewPanel'),
  ruleViewBody: el('ruleViewBody'),
  ruleEditTitle: el('ruleEditTitle'),
  ruleEditHint: el('ruleEditHint'),
  ruleEditHelp: el('ruleEditHelp'),
  roomDetailId: el('roomDetailId'),
  roomRuleSelect: el('roomRuleSelect'),
  roomRuleUpdateBtn: el('roomRuleUpdateBtn'),
  roomRulePending: el('roomRulePending'),
  roomDetailName: el('roomDetailName'),
  roomBackBtn: el('roomBackBtn'),
  createRoomBtn: el('createRoomBtn'),
  createRoomBackBtn: el('createRoomBackBtn'),
  createRoomNameInput: el('createRoomNameInput'),
  createRoomRuleSelect: el('createRoomRuleSelect'),
  createRoomCapacityInput: el('createRoomCapacityInput'),
  createRoomModeSelect: el('createRoomModeSelect'),
  createRoomPreview: el('createRoomPreview'),
  ruleMapSelect: el('ruleMapSelect'),
  ruleCityLevels: el('ruleCityLevels'),
  ruleNeutralCity: el('ruleNeutralCity'),
  addRuleCityLevelBtn: el('addRuleCityLevelBtn'),
  ruleCityLevelsStatus: el('ruleCityLevelsStatus'),
  ruleIncomeDecayStatus: el('ruleIncomeDecayStatus'),
  fCityDecay: el('fCityDecay'),
  fCityDecayFrom: el('fCityDecayFrom'),
  createRoomStatus: el('createRoomStatus'),
  saveRoomDraftBtn: el('saveRoomDraftBtn'),
  applyRoomConfigBtn: el('applyRoomConfigBtn'),
  deleteRoomBtn: el('deleteRoomBtn'),
  toast: el('toast'),
};

let snapshot = null;
let activeView = 'rooms';
let roomSettingsInited = false;
let detailRoom = null;
let formInited = false;
let configRoomId = '';
// 正在编辑的已保存规则 id；null 表示表单处于「新建规则」状态
let editingRuleId = null;
// 游戏规则页视图：list 规则卡片列表 / edit 规则编辑表单
let rulesViewMode = 'list';
// 规则表单模式：create 新建 / edit 编辑 / view 只读查看
let ruleFormMode = 'create';
const RUNTIME_VIEWS = new Set();
const analyticsSamples = [];
const MAX_ANALYTICS_SAMPLES = 40;
// 趋势采样只属于「当前正在查看的房间数据页」；换房间就清空，避免两局的采样混在一起
let analyticsRoomId = '';

const PHASE_LABEL = { lobby: '大厅', countdown: '倒计时', playing: '对局中', result: '结算中' };

/* ------------------------------------------------------------------ */
/* 工具                                                                */
/* ------------------------------------------------------------------ */

function toastUnlessEditExpired(err) {
  if (err && err.code === 'edit-expired') return;
  toast(err && err.message ? err.message : '请求失败', 'error');
}

function toast(text, kind = 'ok') {
  refs.toast.textContent = text;
  refs.toast.className = `toast${kind === 'ok' ? '' : ` ${kind}`}`;
  refs.toast.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => {
    refs.toast.hidden = true;
  }, 2800);
}

const ADMIN_TOKEN_KEY = 'rts-admin-token';
let adminToken = localStorage.getItem(ADMIN_TOKEN_KEY) || '';
let adminName = '';
let adminAuthed = false;

function showAdminLogin(message = '') {
  adminAuthed = false;
  document.body.classList.add('admin-locked');
  const layout = el('adminLayout');
  if (layout) layout.hidden = true;
  const who = el('adminWho');
  const logout = el('adminLogoutBtn');
  if (who) who.hidden = true;
  if (logout) logout.hidden = true;
  const status = el('adminLoginStatus');
  if (status) status.textContent = message;
}

function showAdminApp(name) {
  adminAuthed = true;
  adminName = name || adminName;
  document.body.classList.remove('admin-locked');
  const layout = el('adminLayout');
  if (layout) layout.hidden = false;
  const who = el('adminWho');
  const logout = el('adminLogoutBtn');
  if (who) {
    who.hidden = false;
    who.textContent = adminName;
  }
  if (logout) logout.hidden = false;
  const topbar = document.querySelector('.topbar');
  if (topbar) {
    const applyTopbarHeight = () => {
      const height = Math.round(topbar.getBoundingClientRect().height);
      if (height > 0) document.documentElement.style.setProperty('--admin-topbar-h', `${height}px`);
    };
    applyTopbarHeight();
    requestAnimationFrame(applyTopbarHeight);
  }
}

async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (adminToken) headers.Authorization = `Bearer ${adminToken}`;
  const res = await fetch(`/api/admin${path}`, {
    ...options,
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (data.code === 'admin-ip' && path !== '/login') {
    showAdminLogin(data.error || 'admin 账号只能从已绑定的 IP 使用');
  } else if (res.status === 401 && path !== '/login') {
    adminToken = '';
    localStorage.removeItem(ADMIN_TOKEN_KEY);
    showAdminLogin(data.error || '请先登录管理后台');
  }
  if (!res.ok) {
    const error = new Error(data.error || `请求失败（${res.status}）`);
    error.code = data.code || '';
    if (error.code === 'edit-expired') forceLeaveMapEdit(error.message);
    throw error;
  }
  return data;
}

let mapLockId = '';
let ruleLockId = '';
let mapEditBlocked = false;
let mapEditSession = 0;
let editLockEpoch = 0;

function editLockPath(kind, id, action) {
  const base = kind === 'map' ? 'maps' : 'rule-sets';
  return `/${base}/${encodeURIComponent(id)}/${action}`;
}

function acquireEditLock(kind, id) {
  return api(editLockPath(kind, id, 'lock'), { method: 'POST', body: '{}' });
}

function releaseEditLockQuiet(kind, id) {
  if (!id || !adminToken) return;
  fetch(`/api/admin${editLockPath(kind, id, 'unlock')}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: '{}',
    keepalive: true,
  }).catch(() => {});
}

function loseMapLock(message) {
  mapLockId = '';
  mapEditBlocked = true;
  showMapStatus(message, 'warn', true);
  toast(message, 'error');
}

function forceLeaveMapEdit(message) {
  const id = mapLockId;
  mapEditSession += 1;
  mapLockId = '';
  mapEditBlocked = true;
  editor.map = null;
  if (id) releaseEditLockQuiet('map', id);
  if (activeView === 'maps') switchView('rooms');
  toast(message || '地图已超过 1 小时未保存，未保存的修改已放弃，已退出编辑', 'error');
}

function loseRuleLock(message) {
  ruleLockId = '';
  toast(message, 'error');
  showRuleList();
  if (refs.rulesStatus) {
    refs.rulesStatus.className = 'status-line warn';
    refs.rulesStatus.textContent = message;
  }
}

function editPageHidden() {
  return document.visibilityState === 'hidden';
}

function pauseEditLocks() {
  editLockEpoch += 1;
  const mapId = mapLockId;
  const ruleId = ruleLockId;
  mapLockId = '';
  ruleLockId = '';
  if (mapId) releaseEditLockQuiet('map', mapId);
  if (ruleId) releaseEditLockQuiet('rule', ruleId);
}

function resumeEditLocks() {
  if (!adminAuthed || editPageHidden()) return;
  const epoch = editLockEpoch;
  if (activeView === 'maps' && editor.map && editor.map.id) {
    const id = editor.map.id;
    const wasBlocked = mapEditBlocked;
    acquireEditLock('map', id).then(() => {
      if (epoch !== editLockEpoch || editPageHidden() || !adminAuthed || activeView !== 'maps' || !editor.map || editor.map.id !== id) {
        releaseEditLockQuiet('map', id);
        return;
      }
      mapLockId = id;
      mapEditBlocked = false;
      if (wasBlocked) clearMapStatus();
    }).catch((err) => {
      if (err && err.code === 'edit-expired') return;
      if (epoch !== editLockEpoch || editPageHidden()) return;
      if (err && err.code === 'edit-lock') {
        loseMapLock(err.message);
        return;
      }
      if (!wasBlocked && activeView === 'maps' && editor.map && editor.map.id === id) mapLockId = id;
    });
  }
  if (activeView === 'ruleEdit' && ruleFormMode === 'edit' && editingRuleId) {
    const id = editingRuleId;
    acquireEditLock('rule', id).then(() => {
      if (epoch !== editLockEpoch || editPageHidden() || !adminAuthed || activeView !== 'ruleEdit' || editingRuleId !== id) {
        releaseEditLockQuiet('rule', id);
        return;
      }
      ruleLockId = id;
    }).catch((err) => {
      if (epoch !== editLockEpoch || editPageHidden()) return;
      if (err && err.code === 'edit-lock') {
        loseRuleLock(err.message);
        return;
      }
      if (activeView === 'ruleEdit' && editingRuleId === id) ruleLockId = id;
    });
  }
}

function keepEditLocks() {
  if (!adminAuthed || editPageHidden()) return;
  const epoch = editLockEpoch;
  if (activeView === 'maps' && mapLockId && !mapEditBlocked) {
    const id = mapLockId;
    acquireEditLock('map', id).then(() => {
      if (epoch !== editLockEpoch || editPageHidden() || !adminAuthed || activeView !== 'maps' || mapLockId !== id) releaseEditLockQuiet('map', id);
    }).catch((err) => {
      if (err && err.code === 'edit-expired') return;
      if (err && err.code === 'edit-lock' && mapLockId === id && epoch === editLockEpoch) loseMapLock(err.message);
    });
  }
  if (activeView === 'ruleEdit' && ruleFormMode === 'edit' && ruleLockId) {
    const id = ruleLockId;
    acquireEditLock('rule', id).then(() => {
      if (epoch !== editLockEpoch || editPageHidden() || !adminAuthed || activeView !== 'ruleEdit' || ruleLockId !== id) releaseEditLockQuiet('rule', id);
    }).catch((err) => {
      if (err && err.code === 'edit-lock' && ruleLockId === id && epoch === editLockEpoch) loseRuleLock(err.message);
    });
  }
}

function mapEditDenied() {
  if (!mapEditBlocked) return false;
  const message = (refs.mapStatus && refs.mapStatus.textContent) || '这张地图正由其他账号编辑';
  toast(message, 'error');
  return true;
}

function setLive(ok, text) {
  refs.liveDot.className = `dot ${ok ? 'ok' : 'down'}`;
  refs.liveText.textContent = text;
}

/* ------------------------------------------------------------------ */
/* 房间数据                                                            */
/* ------------------------------------------------------------------ */

function renderRoom(state) {
  const r = state.room;
  if (!r) {
    if (refs.roomDetailId) refs.roomDetailId.textContent = '—';
    if (refs.roomStats) refs.roomStats.innerHTML = '';
    if (refs.roomSeats) refs.roomSeats.innerHTML = '';
    if (refs.roomConfig) refs.roomConfig.innerHTML = '';
    return;
  }
  if (refs.roomDetailId) refs.roomDetailId.textContent = r.id || '—';
  const roomCfg = state.roomConfig || {};
  const fixed = roomCfg.fixed || state.config.applied;
  const applied = fixed;
  const sourceRule = roomCfg.sourceRule || {};
  const roomMap = roomCfg.map || null;

  refs.roomStats.innerHTML = '';
  const stats = [
    ['在线人数', r.online, '人'],
    ['座位占用', `${r.players.length}/${r.capacity || applied.capacity}`, '席'],
    ['房间阶段', PHASE_LABEL[r.phase] || r.phase, ''],
    ['当前局', r.round || '—', ''],
    ['账号总数', r.accounts, '个'],
    ['运行时长', `${Math.floor(r.uptime / 60)}m${r.uptime % 60}s`, ''],
  ];
  for (const [label, value, unit] of stats) {
    const box = document.createElement('div');
    box.className = 'stat';
    const l = document.createElement('div');
    l.className = 'label';
    l.textContent = label;
    const v = document.createElement('div');
    v.className = 'value';
    v.textContent = String(value);
    if (unit) {
      const small = document.createElement('small');
      small.textContent = unit;
      v.append(small);
    }
    box.append(l, v);
    refs.roomStats.append(box);
  }

  if (refs.roomSeats) {
    refs.roomSeats.innerHTML = '';
    const seated = new Map(r.players.map((p) => [p.seat, p]));
    for (let seat = 1; seat <= applied.capacity; seat++) {
      const p = seated.get(seat);
      const item = document.createElement('div');
      item.className = `seat${p ? '' : ' free'}`;
      const no = document.createElement('span');
      no.className = 'no';
      no.textContent = `#${seat}`;
      item.append(no);

      const nm = document.createElement('span');
      nm.className = 'nm';
      nm.textContent = p ? `${p.name} · ${p.id}` : '空位';
      item.append(nm);

      if (p) {
        const tag = document.createElement('span');
        tag.className = `tag${p.ready ? ' ready' : ''}`;
        tag.textContent = p.ready ? '已准备' : '未准备';
        item.append(tag);
      }
      refs.roomSeats.append(item);
    }
  }

  const kv = [
    ['房间来源', r.playerCreated ? (r.systemHosted ? '系统托管' : `玩家自建 · 房主 ${r.hostName || '玩家'}`) : '后台创建'],
    ['房间模式', r.modeName || (r.mode === 'hegemony' ? '争霸模式' : '无尽模式')],
    ['座位上限', `${applied.capacity} 人`],
    ['开局倒计时', `${applied.countdownSeconds} 秒`],
    ['单局时长', applied.roundSeconds > 0 ? `${applied.roundSeconds} 秒` : '不限时'],
    ['产出周期', `${applied.daySeconds} 秒 / 天`],
    ['每日最低系统产出', `钱 ${applied.minDailyMoney ?? 0} / 粮 ${applied.minDailyFood ?? 0}`],
    ['每兵每日粮耗', applied.troopFoodPerDay > 0 ? `${applied.troopFoodPerDay} 粮 / 兵 / 天` : '不消耗'],
    ['人物属性每点', `政治 ${applied.traitPoliticsPercent ?? 1}% · 商业 ${applied.traitCommercePercent ?? 1}% · 军事 ${applied.traitMilitaryPercent ?? 1}%`],
    ['初始资源', `钱 ${applied.startMoney} / 粮 ${applied.startFood} / 兵 ${applied.startTroops} / 荣誉 ${applied.startHonor}`],
    ['建筑上限', applied.buildingLimit > 0 ? `${applied.buildingLimit} 座/人` : '不限'],
    ['家族上限', `${applied.familyMax ?? 12} 人`],
    ['俘虏上限', Number(applied.captiveMax) > 0 ? `${applied.captiveMax} 人` : (applied.captiveMax === 0 ? '不能俘虏' : '12 人')],
    ['最大施工量', `${applied.maxConcurrentBuilds} 座/人`],
    ['移动速度', `城外 ${marchMsShown(applied)} / 城内 ${marchInsideMsShown(applied)} 毫秒/格`],
    ['折损速度', battleLossSpeedText(applied)],
    ['伤害配置', battleDamageText(applied)],
    ['计谋冷却', `情报 ${schemeCooldownMsShown(applied.scheme?.intel, applied.daySeconds, 20000)} / 盗窃 ${schemeCooldownMsShown(applied.scheme?.steal, applied.daySeconds, 20000)} / 策反 ${schemeCooldownMsShown(applied.scheme?.incite, applied.daySeconds, 30000)} / 放火 ${schemeCooldownMsShown(applied.scheme?.fire, applied.daySeconds, 30000)} 毫秒`],
    ['宣传', publicityRuleText(applied.scheme, applied.daySeconds)],
    ['内阁人数上限', `${applied.cabinetMax ?? 3} 人`],
    ['申请内阁冷却', `${applied.cabinetApplyCooldownSeconds ?? 30} 秒`],
    ['征召倒计时', `${applied.vassalDecisionSeconds ?? 15} 秒`],
    ['征召出征时限', `${applied.conscriptMarchSeconds ?? 60} 秒`],
    ['再次征召冷却', `${applied.conscriptCooldownSeconds ?? 30} 秒`],
    ['驰援拒绝冷却', `${applied.reliefRejectSeconds ?? 30} 秒`],
    ['驰援出兵时限', `${applied.reliefDispatchSeconds ?? 30} 秒`],
    ['求援拒绝冷却', `${applied.aidRejectSeconds ?? 30} 秒`],
    ['求援出兵时限', `${applied.aidDispatchSeconds ?? 30} 秒`],
    ['邀请内阁冷却', `${applied.vassalRequestCooldownSeconds ?? 30} 秒`],
    ['剥夺附庸消耗', costSummary(applied.depriveCost)],
    ['抗命消耗', costSummary(applied.defyCost)],
    ['附庸叛乱代价', rebelPriceRuleSummary(applied.rebelPriceMax, applied.rebelPriceLevels, applied.rebelCost)],
    ['内阁叛乱代价', rebelPriceRuleSummary(applied.cabinetRebelPriceMax, applied.cabinetRebelPriceLevels, applied.cabinetRebelCost)],
    ['分封领地奖励', costSummary(applied.enfeoffReward)],
    ['劫掠', raidRuleSummary(applied)],
    ['劫掠荣誉消耗', `${applied.raidHonorCost ?? 10}`],
    ['设置驻军倒计时', `${applied.seizeGarrisonSeconds ?? 30} 秒`],
    ['占领保护', `${applied.occupationShieldDays ?? 1} 天`],
    ['胜利倒计时', `${applied.settleCountdownMs ?? 30000} 毫秒`],
    ['定时关闭', victoryCountdownCutoffText(applied.victoryCountdownCutoffMs)],
    ['结婚消耗', costSummary(applied.npcMarryCost)],
    ['离婚消耗', costSummary(applied.npcDivorceCost)],
    ['繁衍消耗', costSummary(applied.npcBreedCost)],
    ['繁衍天数', `${applied.npcBreedDays ?? 3} 天`],
    ['繁衍次数', `${applied.npcBreedLimit ?? 1} 次`],
    ['成长天数', `${applied.npcGrowthDays ?? 5} 天`],
    ['抽卡消耗', costSummary(applied.npcDrawCost)],
    ['交易类型', Object.entries(applied.tradeKinds || {}).filter(([, on]) => on).map(([key]) => ({ money: '钱', food: '粮', troops: '兵', honor: '荣誉', premium: '元宝', captive: '俘虏' }[key] || key)).join(' / ') || '全部关闭'],
    ['胜利条件', victoryText(applied)],
    ['规则来源', sourceRule.name || r.ruleLabel || '未记录'],
    ['说明', '当前对局使用创建房间时的快照；如需更换规则，在右上「选择规则 → 更新规则」排程，下一局开局生效'],
  ];
  refs.roomRuleSource.textContent = `引用规则：${sourceRule.name || r.ruleLabel || '未记录'}${sourceRule.id ? `（${sourceRule.id}）` : ''} · 当前对局保持该快照，可在右上「更新规则」排程下一局规则`;
  renderRoomRulePicker(state, r, sourceRule);
  refs.roomConfig.innerHTML = '';
  for (const [k, v] of kv) {
    const row = document.createElement('div');
    const a = document.createElement('span');
    a.textContent = k;
    const b = document.createElement('span');
    b.textContent = v;
    row.append(a, b);
    refs.roomConfig.append(row);
  }

  if (refs.roomMapConfig) {
    const mapKv = roomMap
      ? [
          ['地图名称', roomMap.name || '—'],
          ['地图 ID', roomMap.id || '—'],
          ['地图尺寸', `${roomMap.width || 0} × ${roomMap.height || 0}`],
          ['城池数量', `${Array.isArray(roomMap.cities) ? roomMap.cities.length : 0} 座`],
          ['地图格数', `${roomMap.gridRows ?? (Array.isArray(roomMap.grid) ? roomMap.grid.length : 0)} 行 × ${roomMap.gridCols ?? (Array.isArray(roomMap.grid) && roomMap.grid[0] ? roomMap.grid[0].length : 0)} 列`],
          ['说明', '地图为创建房间时的快照，之后修改地图模板不会影响本房间'],
        ]
      : [['地图', '未记录（旧房间）']];
    refs.roomMapConfig.innerHTML = '';
    for (const [k, v] of mapKv) {
      const row = document.createElement('div');
      const a = document.createElement('span');
      a.textContent = k;
      const b = document.createElement('span');
      b.textContent = v;
      row.append(a, b);
      refs.roomMapConfig.append(row);
    }
  }
  if (refs.roomMapCities) {
    const cities = roomMap && Array.isArray(roomMap.cities) ? roomMap.cities : [];
    refs.roomMapCities.textContent = cities.length
      ? `城池：${cities.map((c) => `${c.name || c.id || '未命名'}（核心 ${c.x},${c.y}，${c.color || '无颜色'}）`).join('、')}`
      : '该房间没有记录地图城池数据。';
  }
}

/* ------------------------------------------------------------------ */
/* 房间：更新规则（下一局生效）                                          */
/* ------------------------------------------------------------------ */

function renderRoomRulePicker(state, r, sourceRule) {
  const select = refs.roomRuleSelect;
  if (!select) return;
  const rules = Array.isArray(state.ruleSets) ? state.ruleSets : [];
  const prev = select.value || '';
  select.innerHTML = '';
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = '请选择规则';
  select.append(placeholder);
  for (const rule of rules) {
    const opt = document.createElement('option');
    opt.value = rule.id;
    opt.textContent = rule.mapId ? `${rule.name} · ${rule.mapLabel}` : rule.name;
    select.append(opt);
  }
  const busy = r.phase === 'playing' || r.phase === 'countdown' || r.phase === 'result';
  select.disabled = busy;
  if (refs.roomRuleUpdateBtn) refs.roomRuleUpdateBtn.disabled = busy;

  const pending = r.pendingRule || null;
  const current = sourceRule.name || r.ruleLabel || '未记录';
  if (pending && rules.some((x) => x.id === pending.id)) {
    select.value = pending.id;
  } else if (prev && rules.some((x) => x.id === prev)) {
    select.value = prev;
  } else {
    select.value = '';
  }

  if (refs.roomRulePending) {
    if (busy) {
      refs.roomRulePending.className = 'status-line warn';
      const busyText = r.phase === 'countdown'
        ? '开局倒计时中：需等待回到空闲大厅后才能更新规则。'
        : r.phase === 'result'
          ? '对局结算中：需等待本局结算完成、房间回到空闲大厅后才能更新规则。'
          : '对局进行中：需等待本局结束、房间回到空闲大厅后才能更新规则。';
      refs.roomRulePending.textContent = busyText;
    } else if (pending) {
      refs.roomRulePending.className = 'status-line warn';
      refs.roomRulePending.textContent = `已排程：下一局将使用 ${pending.name}${pending.mapLabel ? `（${pending.mapLabel}）` : ''}；当前房间仍为 ${current}。`;
    } else {
      refs.roomRulePending.className = 'status-line';
      refs.roomRulePending.textContent = `当前规则：${current}。提交更新后排程，下一局开局生效，不影响当前对局。`;
    }
  }
}

async function updateRoomRule() {
  if (!detailRoom) return;
  const ruleId = refs.roomRuleSelect?.value || '';
  if (!ruleId) return toast('请先选择要更新的游戏规则', 'error');
  const rule = (snapshot && snapshot.ruleSets || []).find((x) => x.id === ruleId);
  const ok = window.confirm(
    `把房间「${detailRoom.name}」的规则更新为「${rule ? rule.name : ruleId}」？\n\n新规则将在下一局开局时套用，当前对局不受影响；房间需处于空闲大厅。`,
  );
  if (!ok) return;
  try {
    const data = await api(`/rooms/${encodeURIComponent(detailRoom.id)}/rule`, {
      method: 'POST',
      body: JSON.stringify({ ruleId }),
    });
    applySnapshot(data);
    const updated = (data.rooms || []).find((x) => x.id === detailRoom.id);
    if (updated) detailRoom = updated;
    if (refs.roomStatus) {
      refs.roomStatus.className = 'status-line ok';
      refs.roomStatus.textContent = '规则已排程，下一局开局生效。';
    }
    toast('规则已排程，下一局生效');
  } catch (err) {
    if (refs.roomStatus) {
      refs.roomStatus.className = 'status-line warn';
      refs.roomStatus.textContent = err.message;
    }
    toast(err.message, 'error');
  }
}

/* ------------------------------------------------------------------ */
/* 统计分析                                                            */
/* ------------------------------------------------------------------ */

function anNum(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function formatClock(ms) {
  return new Date(ms).toLocaleTimeString('zh-CN', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function pushAnalyticsSample(state) {
  const analytics = state.analytics;
  if (!analytics) return;
  const roomId = (state.room && state.room.id) || '';
  if (roomId !== analyticsRoomId) {
    analyticsSamples.length = 0;
    analyticsRoomId = roomId;
  }
  const point = {
    at: Date.now(),
    online: anNum(state.room.online),
    inGame: anNum(analytics.players && analytics.players.length),
  };
  const last = analyticsSamples[analyticsSamples.length - 1];
  if (last && point.at - last.at < 800) {
    analyticsSamples[analyticsSamples.length - 1] = point;
  } else {
    analyticsSamples.push(point);
  }
  while (analyticsSamples.length > MAX_ANALYTICS_SAMPLES) analyticsSamples.shift();
}

function renderAnalyticsTrend() {
  const box = refs.analyticsTrend;
  if (!box) return;
  box.innerHTML = '';
  if (analyticsSamples.length < 2) {
    const empty = document.createElement('p');
    empty.className = 'an-empty';
    empty.textContent = '等待下一次刷新后绘制趋势（至少需要 2 个采样点）。';
    box.append(empty);
    return;
  }

  const svgNs = 'http://www.w3.org/2000/svg';
  const width = 900;
  const height = 180;
  const pad = { left: 34, right: 14, top: 14, bottom: 24 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const maxValue = Math.max(1, ...analyticsSamples.flatMap((s) => [s.online, s.inGame]));
  const xAt = (i) => pad.left + (i / (analyticsSamples.length - 1)) * plotW;
  const yAt = (value) => pad.top + (1 - value / maxValue) * plotH;
  const svg = document.createElementNS(svgNs, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('preserveAspectRatio', 'none');

  for (let i = 0; i <= 4; i++) {
    const y = pad.top + (i / 4) * plotH;
    const line = document.createElementNS(svgNs, 'line');
    line.setAttribute('x1', String(pad.left));
    line.setAttribute('x2', String(width - pad.right));
    line.setAttribute('y1', String(y));
    line.setAttribute('y2', String(y));
    line.setAttribute('stroke', 'rgba(111, 143, 140, 0.16)');
    line.setAttribute('stroke-width', '1');
    svg.append(line);
  }

  for (const [value, y] of [
    [maxValue, pad.top],
    [0, pad.top + plotH],
  ]) {
    const label = document.createElementNS(svgNs, 'text');
    label.setAttribute('x', '4');
    label.setAttribute('y', String(y + 4));
    label.setAttribute('fill', 'rgba(111, 143, 140, 0.8)');
    label.setAttribute('font-size', '10');
    label.textContent = String(Math.round(value));
    svg.append(label);
  }

  const timeStart = document.createElementNS(svgNs, 'text');
  timeStart.setAttribute('x', String(pad.left));
  timeStart.setAttribute('y', String(height - 5));
  timeStart.setAttribute('fill', 'rgba(111, 143, 140, 0.8)');
  timeStart.setAttribute('font-size', '10');
  timeStart.textContent = formatClock(analyticsSamples[0].at);
  svg.append(timeStart);

  const timeEnd = document.createElementNS(svgNs, 'text');
  timeEnd.setAttribute('x', String(width - pad.right));
  timeEnd.setAttribute('y', String(height - 5));
  timeEnd.setAttribute('text-anchor', 'end');
  timeEnd.setAttribute('fill', 'rgba(111, 143, 140, 0.8)');
  timeEnd.setAttribute('font-size', '10');
  timeEnd.textContent = formatClock(analyticsSamples[analyticsSamples.length - 1].at);
  svg.append(timeEnd);

  let onlinePoly = null;

  const lineFor = (key, color) => {
    const points = analyticsSamples.map((s, i) => `${xAt(i)},${yAt(s[key])}`).join(' ');
    const poly = document.createElementNS(svgNs, 'polyline');
    poly.setAttribute('points', points);
    poly.setAttribute('fill', 'none');
    poly.setAttribute('stroke', color);
    poly.setAttribute('stroke-width', '2');
    poly.setAttribute('stroke-linejoin', 'round');
    svg.append(poly);
    if (key === 'online') onlinePoly = poly;

    const lastSample = analyticsSamples[analyticsSamples.length - 1];
    const dot = document.createElementNS(svgNs, 'circle');
    dot.setAttribute('cx', String(xAt(analyticsSamples.length - 1)));
    dot.setAttribute('cy', String(yAt(lastSample[key])));
    dot.setAttribute('r', '3');
    dot.setAttribute('fill', color);
    svg.append(dot);
  };

  lineFor('inGame', '#e8b45a');
  lineFor('online', '#3fe0c8');
  if (onlinePoly) onlinePoly.setAttribute('stroke-dasharray', '6 4');
  box.append(svg);
}

function renderAnalyticsResources(state, analytics) {
  const box = refs.analyticsResources;
  if (!box) return;
  box.innerHTML = '';
  const kinds = Array.isArray(state.resources)
    ? state.resources
    : [
        { key: 'money', name: '钱' },
        { key: 'food', name: '粮' },
        { key: 'troops', name: '兵' },
        { key: 'honor', name: '荣誉' },
      ];
  const totals = analytics.resourceTotals || {};
  const maxValue = Math.max(1, ...kinds.map((kind) => anNum(totals[kind.key])));

  for (const kind of kinds) {
    const value = anNum(totals[kind.key]);
    const row = document.createElement('div');
    row.className = 'an-bar-row';
    const head = document.createElement('div');
    head.className = 'an-bar-head';
    const label = document.createElement('span');
    label.textContent = kind.name;
    const amount = document.createElement('strong');
    amount.textContent = String(value);
    head.append(label, amount);
    const track = document.createElement('div');
    track.className = 'an-bar-track';
    const fill = document.createElement('div');
    fill.className = `an-bar-fill res-${kind.key}`;
    fill.style.width = `${Math.max(0, (value / maxValue) * 100)}%`;
    track.append(fill);
    row.append(head, track);
    box.append(row);
  }

  const daily = analytics.dailyTotals || {};
  const tip = document.createElement('p');
  tip.className = 'hint';
  tip.textContent = `本房间每日产出合计：钱 ${anNum(daily.money)} · 粮 ${anNum(daily.food)} · 兵 ${anNum(daily.troops)} · 计谋 ${anNum(daily.stratagem)}`;
  box.append(tip);
}

function renderAnalyticsBuildings(analytics) {
  const box = refs.analyticsBuildings;
  if (!box) return;
  box.innerHTML = '';
  const list = Array.isArray(analytics.buildings) ? analytics.buildings : [];
  if (list.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'an-empty';
    empty.textContent = '暂无建筑配置。';
    box.append(empty);
    return;
  }
  const maxValue = Math.max(1, ...list.map((b) => anNum(b.completed) + anNum(b.pending)));

  for (const building of list) {
    const completed = anNum(building.completed);
    const pending = anNum(building.pending);
    const row = document.createElement('div');
    row.className = 'an-bar-row';
    const head = document.createElement('div');
    head.className = 'an-bar-head';
    const label = document.createElement('span');
    label.textContent = building.enabled === false ? `${building.name}（未开放）` : building.name;
    const amount = document.createElement('strong');
    amount.textContent = `完成 ${completed} · 在建 ${pending}`;
    head.append(label, amount);
    const track = document.createElement('div');
    track.className = 'an-bar-track';
    const doneFill = document.createElement('div');
    doneFill.className = 'an-bar-fill completed';
    doneFill.style.width = `${Math.max(0, (completed / maxValue) * 100)}%`;
    const pendingFill = document.createElement('div');
    pendingFill.className = 'an-bar-fill pending';
    pendingFill.style.width = `${Math.max(0, (pending / maxValue) * 100)}%`;
    track.append(doneFill, pendingFill);
    row.append(head, track);
    box.append(row);
  }
}

function renderAnalytics(state) {
  if (!state || !state.analytics) return;
  const analytics = state.analytics;
  const room = state.room;
  const applied = state.config.applied;
  const pendingOrders = Number(state.orders && state.orders.stats && state.orders.stats.pending) || 0;

  const nameHint = el('analyticsRoomName');
  if (nameHint) {
    nameHint.textContent = `当前房间：${room.name || '未命名房间'} · 只统计本房间：从本房间的对局账本实时汇总，每 2 秒随后台快照刷新；趋势图只记录本次后台会话对该房间的采样，刷新页面后重新开始。`;
  }

  if (refs.analyticsStats) {
    refs.analyticsStats.innerHTML = '';
    const stats = [
      ['在线人数', anNum(room.online), '人'],
      ['座位占用', `${anNum(room.players && room.players.length)}/${anNum(applied.capacity)}`, '席'],
      ['局内玩家', anNum(analytics.roundPlayers), '人'],
      ['当前进度', anNum(room.round), `局 · 第 ${anNum(room.day)} 天`],
      ['已完成建筑', anNum(analytics.totalCompleted), '座'],
      ['在建建筑', anNum(analytics.totalPending), '座'],
      ['账号总数', anNum(room.accounts), '个'],
      ['待审订单', pendingOrders, '单'],
    ];
    for (const [label, value, unit] of stats) {
      const box = document.createElement('div');
      box.className = 'stat';
      const l = document.createElement('div');
      l.className = 'label';
      l.textContent = label;
      const v = document.createElement('div');
      v.className = 'value';
      v.textContent = String(value);
      if (unit) {
        const small = document.createElement('small');
        small.textContent = unit;
        v.append(small);
      }
      box.append(l, v);
      refs.analyticsStats.append(box);
    }
  }

  if (refs.analyticsPlayers) {
    refs.analyticsPlayers.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'an-row an-head';
    for (const text of ['玩家', '城池', '钱', '粮', '兵', '荣誉', '每日产出', '完成 / 在建', '建筑数']) {
      const cell = document.createElement('span');
      cell.textContent = text;
      head.append(cell);
    }
    refs.analyticsPlayers.append(head);

    const players = Array.isArray(analytics.players) ? analytics.players : [];
    if (players.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'an-empty';
      empty.textContent = '当前没有对局玩家；开局后这里会显示每位玩家的资源、产出与建筑。';
      refs.analyticsPlayers.append(empty);
    } else {
      for (const player of players) {
        const row = document.createElement('div');
        row.className = 'an-row';

        const nameCell = document.createElement('div');
        nameCell.className = 'an-name';
        const dot = document.createElement('span');
        dot.className = 'an-dot';
        if (player.color) dot.style.backgroundColor = player.color;
        const name = document.createElement('strong');
        name.textContent = player.name || '—';
        const seat = document.createElement('small');
        seat.textContent = `#${anNum(player.seat)}`;
        nameCell.append(dot, name, seat);

        const cityCell = document.createElement('span');
        cityCell.className = 'an-city';
        if (player.city) {
          const cityDot = document.createElement('span');
          cityDot.className = 'an-dot';
          if (player.city.color) cityDot.style.backgroundColor = player.city.color;
          cityCell.append(cityDot, document.createTextNode(player.city.name || '—'));
        } else {
          cityCell.textContent = '—';
        }

        const resourceCells = ['money', 'food', 'troops', 'honor'].map((key) => {
          const cell = document.createElement('span');
          cell.className = 'an-num';
          cell.textContent = String(anNum(player.resources && player.resources[key]));
          return cell;
        });

        const dailyCell = document.createElement('span');
        dailyCell.className = 'an-daily';
        const daily = player.daily || {};
        dailyCell.textContent = `钱 ${anNum(daily.money)} · 粮 ${anNum(daily.food)} · 兵 ${anNum(daily.troops)} · 计 ${anNum(daily.stratagem)}`;

        const buildCell = document.createElement('span');
        buildCell.className = 'an-build';
        buildCell.textContent = `${anNum(player.completed)} / ${anNum(player.pending)}`;

        const countCell = document.createElement('span');
        countCell.className = 'an-num';
        countCell.textContent = String(anNum(player.buildingCount));

        row.append(nameCell, cityCell, ...resourceCells, dailyCell, buildCell, countCell);
        refs.analyticsPlayers.append(row);
      }
    }
  }

  renderAnalyticsResources(state, analytics);
  renderAnalyticsBuildings(analytics);
  renderAnalyticsTrend();

  if (refs.analyticsStatus) {
    const latest = analyticsSamples[analyticsSamples.length - 1];
    refs.analyticsStatus.className = 'status-line';
    refs.analyticsStatus.textContent = latest
      ? `已采样 ${analyticsSamples.length} 次 · 最新 ${formatClock(latest.at)} · 阶段 ${PHASE_LABEL[room.phase] || room.phase} · 局内玩家 ${anNum(analytics.roundPlayers)} 人`
      : '等待采样…';
  }
}

/* ------------------------------------------------------------------ */
/* 房间：重置                                                          */
/* ------------------------------------------------------------------ */

async function resetRoom() {
  const ok = window.confirm(
    '重置当前房间？\n\n会立即结束本局与倒计时，房间回到空闲大厅并清空本局运行时数据（城池归属、资源账本、部队、交战、建造、计谋、交易、附庸等），对局中的玩家会被送回房间大厅并取消准备。\n\n房间本身、座位和账号不会丢失；本局快照会被清除，无法再恢复。',
  );
  if (!ok) return;

  if (!detailRoom) return;
  const state = await api(`/rooms/${encodeURIComponent(detailRoom.id)}/reset`, { method: 'POST', body: '{}' });
  applySnapshot(state);
  refs.roomStatus.className = 'status-line ok';
  refs.roomStatus.textContent = `已重置房间：本局已结束，${state.room.online} 名在线玩家回到房间大厅，运行时数据已清空。`;
  if (refs.roomsStatus) {
    refs.roomsStatus.className = 'status-line ok';
    refs.roomsStatus.textContent = `已重置房间：本局已结束，${state.room.online} 名在线玩家回到房间大厅，运行时数据已清空。`;
  }
  toast('房间已重置');
}

/* ------------------------------------------------------------------ */
/* 房间管理                                                            */
/* ------------------------------------------------------------------ */

const RANK_REWARD_NAMES = ['庶民', '男爵', '子爵', '伯爵', '侯爵', '公爵', '王爵', '帝皇'];
const RANK_PROMOTION_DEFAULTS = [
  { starCap: 3, costPoints: 20, lossPoints: 0 },
  { starCap: 4, costPoints: 50, lossPoints: 5 },
  { starCap: 5, costPoints: 100, lossPoints: 10 },
  { starCap: 6, costPoints: 300, lossPoints: 15 },
  { starCap: 6, costPoints: 600, lossPoints: 20 },
  { starCap: 7, costPoints: 1000, lossPoints: 25 },
  { starCap: 50, costPoints: 1500, lossPoints: 30 },
  { starCap: null, costPoints: 9000, lossPoints: 40 },
];
let rankStarMax = RANK_PROMOTION_DEFAULTS.map((row) => (row.starCap == null ? 99 : row.starCap));
const RANK_REWARD_TYPES = [
  { id: 'ticket', label: '抽卡券' },
  { id: 'disk', label: '星盘' },
  { id: 'premium', label: '元宝' },
  { id: 'general', label: '主公' },
  { id: 'token', label: '主公信物' },
  { id: 'avatar', label: '头像' },
  { id: 'frame', label: '背景框' },
  { id: 'skin', label: '皮肤' },
];
let rankSchemes = [];
let rankActiveId = '';
let rankSchemeId = '';
let rankSchemeMode = '';
let rankRewardRows = [];
let rankRewardTab = 0;
let rankGeneralOptions = [];

function renderMatchSettings(state, settings) {
  settings = settings || (state && state.matchSettings) || {};
  const matchSeconds = el('matchLordSeconds');
  const rankedSeconds = el('rankedLordSeconds');
  if (matchSeconds) matchSeconds.value = String(settings.matchLordSeconds || 30);
  if (rankedSeconds) rankedSeconds.value = String(settings.rankedLordSeconds || 30);
}

function rankRewardsConfigured(saved) {
  return !!(saved && (
    Array.isArray(saved.schemes)
    || Array.isArray(saved.items)
    || Array.isArray(saved.arrive)
    || Array.isArray(saved.stars)
    || saved.wangPerStar != null
    || saved.huangPerStar != null
  ));
}

function rankRewardsSource(state) {
  const settings = (state && state.matchSettings) || {};
  const saved = settings.rewards || {};
  if (rankRewardsConfigured(saved)) return saved;
  const rules = Array.isArray(state && state.ruleSets) ? state.ruleSets : [];
  const rule = rules.find((item) => item.id === settings.rankedRuleId);
  const fromRule = rule && rule.match && rule.match.rewards;
  return fromRule || {};
}

function newRankRewardId() {
  return `reward-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function legacyRankRewardItems(saved) {
  const items = [];
  const push = (tier, stars, amount) => {
    const count = Math.max(0, Math.round(Number(amount) || 0));
    if (count <= 0) return;
    items.push({ id: newRankRewardId(), tier, stars, rewardType: 'ticket', amount: count });
  };
  for (let tier = 0; tier < 8; tier += 1) push(tier, 0, saved.arrive && saved.arrive[tier]);
  for (let tier = 0; tier < 6; tier += 1) {
    const row = saved.stars && saved.stars[tier];
    const cap = rankStarMax[tier];
    for (let star = 1; star <= cap; star += 1) push(tier, star, row && row[star - 1]);
  }
  return items;
}

function mapRankReward(item) {
  const rewardType = RANK_REWARD_TYPES.some((kind) => kind.id === item.rewardType) ? item.rewardType : 'ticket';
  return {
    id: String(item.id || newRankRewardId()),
    tier: Math.max(0, Math.min(7, Number(item.tier) || 0)),
    stars: Math.max(0, Number(item.stars) || 0),
    rewardType,
    amount: Math.max(1, Math.round(Number(item.amount) || 1)),
    targetId: String(item.targetId || ''),
    targetName: String(item.targetName || ''),
  };
}

function loadRankSchemes(state) {
  const saved = rankRewardsSource(state);
  let source = [];
  if (Array.isArray(saved.schemes)) source = saved.schemes;
  else if (rankRewardsConfigured(saved)) {
    const items = Array.isArray(saved.items) ? saved.items : legacyRankRewardItems(saved);
    source = [{ id: 'scheme-default', name: '默认方案', items }];
  }
  rankSchemes = source.map((raw, index) => ({
    id: /^scheme-[A-Za-z0-9-]+$/.test(String(raw && raw.id || '')) ? String(raw.id) : `scheme-${index + 1}`,
    name: String(raw && raw.name || '').trim() || `方案${index + 1}`,
    items: (raw && Array.isArray(raw.items) ? raw.items : []).map(mapRankReward),
  }));
  rankActiveId = rankSchemes.some((row) => row.id === saved.activeId) ? saved.activeId : (rankSchemes[0] ? rankSchemes[0].id : '');
  rankSchemeMode = '';
  rankSchemeId = '';
  rankRewardRows = [];
}

function rankRewardField(label, node) {
  const wrap = document.createElement('label');
  wrap.append(document.createTextNode(label), node);
  return wrap;
}

function rankRewardLocked() {
  return rankSchemeMode !== 'edit';
}

function currentRankScheme() {
  return rankSchemes.find((row) => row.id === rankSchemeId) || null;
}

function addRankScheme() {
  const scheme = {
    id: `scheme-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: `方案${rankSchemes.length + 1}`,
    items: [],
  };
  rankSchemes.push(scheme);
  if (!rankActiveId) rankActiveId = scheme.id;
  renderRankSchemeList();
}

function renderRankSchemeList() {
  const list = el('rankSchemeList');
  if (!list) return;
  list.replaceChildren();
  if (!rankSchemes.length) {
    const empty = document.createElement('p');
    empty.className = 'rank-reward-empty';
    empty.textContent = '还没有奖励方案。点「增加方案」添加。';
    list.append(empty);
    return;
  }
  for (const scheme of rankSchemes) {
    const cell = document.createElement('div');
    cell.className = `rank-scheme-cell${scheme.id === rankActiveId ? ' is-active' : ''}`;
    const checkWrap = document.createElement('label');
    checkWrap.className = 'rank-scheme-check';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = scheme.id === rankActiveId;
    box.setAttribute('aria-label', `使用${scheme.name || '这个方案'}`);
    box.addEventListener('change', () => {
      rankActiveId = box.checked ? scheme.id : '';
      renderRankSchemeList();
    });
    checkWrap.append(box);
    const name = document.createElement('span');
    name.className = 'rank-scheme-name';
    name.textContent = scheme.name || '未命名方案';
    const count = document.createElement('span');
    count.className = 'rank-scheme-count';
    count.textContent = `${scheme.items.length} 条奖励`;
    const view = document.createElement('button');
    view.type = 'button';
    view.className = 'btn ghost small';
    view.textContent = '查看';
    view.addEventListener('click', () => openRankScheme(scheme.id, 'view'));
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'btn ghost small';
    edit.textContent = '编辑';
    edit.addEventListener('click', () => openRankScheme(scheme.id, 'edit'));
    const exp = document.createElement('button');
    exp.type = 'button';
    exp.className = 'btn ghost small';
    exp.textContent = '导出';
    exp.addEventListener('click', () => exportRankReward(scheme));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn ghost small';
    remove.textContent = '删除';
    remove.addEventListener('click', () => {
      rankSchemes = rankSchemes.filter((row) => row.id !== scheme.id);
      if (rankActiveId === scheme.id) rankActiveId = rankSchemes[0] ? rankSchemes[0].id : '';
      renderRankSchemeList();
    });
    cell.append(checkWrap, name, count, view, edit, exp, remove);
    list.append(cell);
  }
}

function renderRankSchemeEditorHead() {
  const head = el('rankSchemeHead');
  const scheme = currentRankScheme();
  if (!head || !scheme) return;
  head.replaceChildren();
  const note = document.createElement('p');
  note.className = 'rank-scheme-note';
  note.textContent = rankRewardLocked() ? '正在查看这个方案，不能修改已有奖励。' : '正在编辑这个方案。点段位后面的「增加」添加奖励。';
  const name = document.createElement('input');
  name.type = 'text';
  name.maxLength = 24;
  name.value = scheme.name;
  name.disabled = rankRewardLocked();
  name.addEventListener('input', () => { scheme.name = name.value.slice(0, 24); });
  head.append(note, rankRewardField('方案名称', name));
}

function renderRankSchemeScreen() {
  const editing = rankSchemeMode === 'view' || rankSchemeMode === 'edit';
  const list = el('rankSchemeList');
  const editor = el('rankSchemeEditor');
  const addBtn = el('addRankSchemeBtn');
  const backBtn = el('backRankSchemeBtn');
  if (list) list.hidden = editing;
  if (editor) editor.hidden = !editing;
  if (addBtn) addBtn.hidden = editing;
  if (backBtn) backBtn.hidden = !editing;
  if (!editing) renderRankSchemeList();
  else {
    renderRankSchemeEditorHead();
    renderRankRewardTabs();
    renderRankRewardRows();
  }
}

async function openRankScheme(id, mode) {
  rankSchemeId = id;
  rankSchemeMode = mode;
  rankRewardTab = 0;
  const scheme = currentRankScheme();
  rankRewardRows = scheme ? scheme.items : [];
  renderRankSchemeScreen();
  if (rankGeneralOptions.length) return;
  try {
    const starter = await api('/starter-general');
    rankGeneralOptions = Array.isArray(starter.generals) ? starter.generals : [];
    if (rankSchemeId === id) renderRankRewardRows();
  } catch {
    rankGeneralOptions = [];
  }
}

function addRankReward(tier) {
  if (rankRewardLocked()) return;
  rankRewardTab = tier;
  const row = {
    id: newRankRewardId(),
    tier,
    stars: 1,
    rewardType: 'ticket',
    amount: 1,
    targetId: '',
    targetName: '',
  };
  rankRewardRows.push(row);
  renderRankRewardTabs();
  renderRankRewardRows();
}

function renderRankRewardTabs() {
  const tabs = el('rankRewardTabs');
  if (!tabs) return;
  tabs.replaceChildren();
  RANK_REWARD_NAMES.forEach((name, tier) => {
    const pair = document.createElement('div');
    pair.className = 'rank-reward-tab-pair';
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = `rank-reward-tab${tier === rankRewardTab ? ' active' : ''}`;
    tab.textContent = name;
    tab.addEventListener('click', () => {
      rankRewardTab = tier;
      renderRankRewardTabs();
      renderRankRewardRows();
    });
    pair.append(tab);
    if (!rankRewardLocked()) {
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'rank-reward-add';
      add.textContent = '增加';
      add.setAttribute('aria-label', `增加${name}奖励`);
      add.addEventListener('click', () => addRankReward(tier));
      pair.append(add);
    }
    tabs.append(pair);
  });
}

function applyRankRewardType(row, rewardType) {
  row.rewardType = rewardType;
  if (rewardType === 'general' || rewardType === 'token') {
    const first = rankGeneralOptions[0];
    if (!row.targetId && first) {
      row.targetId = first.id;
      row.targetName = first.name;
    }
    return;
  }
  if (rewardType === 'avatar' || rewardType === 'frame' || rewardType === 'skin') {
    const label = RANK_REWARD_TYPES.find((item) => item.id === rewardType);
    if (!row.targetName) row.targetName = label ? label.label : '';
    row.targetId = '';
    return;
  }
  row.targetId = '';
  row.targetName = '';
}

function rankRewardTargetField(row) {
  const locked = rankRewardLocked();
  if (row.rewardType === 'general' || row.rewardType === 'token') {
    const select = document.createElement('select');
    const empty = document.createElement('option');
    empty.value = '';
    empty.textContent = rankGeneralOptions.length ? '选择主公' : '主公名单未读取';
    select.append(empty);
    for (const general of rankGeneralOptions) {
      const option = document.createElement('option');
      option.value = general.id;
      option.textContent = general.rarityLabel ? `${general.name}（${general.rarityLabel}）` : general.name;
      select.append(option);
    }
    if (row.targetId && !rankGeneralOptions.some((item) => item.id === row.targetId)) {
      const option = document.createElement('option');
      option.value = row.targetId;
      option.textContent = row.targetName || row.targetId;
      select.append(option);
    }
    select.value = row.targetId;
    select.disabled = locked;
    if (!locked) {
      select.addEventListener('change', () => {
        row.targetId = select.value;
        const hit = rankGeneralOptions.find((item) => item.id === row.targetId);
        row.targetName = hit ? hit.name : '';
      });
    }
    return rankRewardField(row.rewardType === 'token' ? '主公信物' : '主公', select);
  }
  if (row.rewardType === 'avatar' || row.rewardType === 'frame' || row.rewardType === 'skin') {
    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 24;
    input.value = row.targetName;
    input.disabled = locked;
    if (!locked) input.addEventListener('input', () => { row.targetName = input.value.trim().slice(0, 24); });
    const label = RANK_REWARD_TYPES.find((item) => item.id === row.rewardType);
    return rankRewardField(label ? label.label : '名称', input);
  }
  return rankRewardField('奖励对象', document.createElement('span'));
}

function renderRankRewardRows() {
  const list = el('rankRewardList');
  if (!list) return;
  list.replaceChildren();
  const locked = rankRewardLocked();
  const rows = rankRewardRows
    .map((row, index) => ({ row, index }))
    .filter((item) => item.row.tier === rankRewardTab);
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'rank-reward-empty';
    empty.textContent = locked
      ? `${RANK_REWARD_NAMES[rankRewardTab]}还没有奖励。`
      : `${RANK_REWARD_NAMES[rankRewardTab]}还没有奖励。点这个段位后面的「增加」添加。`;
    list.append(empty);
    return;
  }
  for (const item of rows) {
    const row = item.row;
    const line = document.createElement('div');
    line.className = 'rank-reward-row';
    const stars = document.createElement('input');
    stars.type = 'number';
    stars.min = '0';
    stars.max = String(rankStarMax[row.tier]);
    stars.value = String(row.stars);
    stars.disabled = locked;
    if (!locked) {
      stars.addEventListener('input', () => {
        row.stars = Math.max(0, Math.min(rankStarMax[row.tier], Math.round(Number(stars.value) || 0)));
      });
    }
    const type = document.createElement('select');
    for (const kind of RANK_REWARD_TYPES) {
      const option = document.createElement('option');
      option.value = kind.id;
      option.textContent = kind.label;
      type.append(option);
    }
    type.value = row.rewardType;
    type.disabled = locked;
    if (!locked) {
      type.addEventListener('change', () => {
        applyRankRewardType(row, RANK_REWARD_TYPES.some((kind) => kind.id === type.value) ? type.value : 'ticket');
        renderRankRewardRows();
      });
    }
    const amount = document.createElement('input');
    amount.type = 'number';
    amount.min = '1';
    amount.max = '9999';
    amount.value = String(row.amount);
    amount.disabled = locked;
    if (!locked) {
      amount.addEventListener('input', () => {
        row.amount = Math.max(1, Math.round(Number(amount.value) || 1));
      });
    }
    const fields = [
      rankRewardField('星数', stars),
      rankRewardField('奖励类型', type),
      rankRewardTargetField(row),
      rankRewardField('奖励数量', amount),
    ];
    if (!locked) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn ghost small';
      remove.textContent = '删除';
      remove.addEventListener('click', () => {
        rankRewardRows.splice(item.index, 1);
        renderRankRewardRows();
      });
      fields.push(remove);
    }
    line.append(...fields);
    list.append(line);
  }
}

function renderRankRewards(state) {
  loadRankSchemes(state);
  renderRankSchemeScreen();
}

function readRankRewards() {
  const schemes = rankSchemes.map((scheme) => ({
    id: scheme.id,
    name: scheme.name.trim() || '方案',
    items: scheme.items.map((row) => ({
      id: row.id,
      tier: row.tier,
      stars: row.stars,
      rewardType: row.rewardType,
      amount: row.amount,
      targetId: row.targetId,
      targetName: row.targetName,
    })),
  }));
  const active = schemes.find((row) => row.id === rankActiveId);
  return { activeId: rankActiveId, schemes, items: active ? active.items : [] };
}

async function saveRankRewards() {
  const data = await api('/rank-rewards', {
    method: 'PUT',
    body: JSON.stringify({ rewards: readRankRewards() }),
  });
  snapshot = data;
  renderRankRewards(data);
  const status = el('rankRewardsStatus');
  if (status) {
    status.className = 'status-line ok';
    status.textContent = '已保存段位奖励，排位大厅立即按新数量显示。';
  }
  toast('已保存段位奖励');
}

function readMatchForm() {
  return {
    matchLordSeconds: Number(el('matchLordSeconds') && el('matchLordSeconds').value) || 30,
    rankedLordSeconds: Number(el('rankedLordSeconds') && el('rankedLordSeconds').value) || 30,
  };
}

let serverRoomRulesDirty = false;
let tutorialRuleDirty = false;
let roomIdleDirty = false;

function fillServerRoomRuleSelect(select, rules, selected, dirty = serverRoomRulesDirty) {
  if (!select) return;
  const keep = dirty ? select.value : selected;
  select.innerHTML = '';
  const empty = document.createElement('option');
  empty.value = '';
  empty.textContent = rules.length ? '请选择游戏规则' : '还没有保存的游戏规则';
  select.append(empty);
  for (const rule of rules) {
    const option = document.createElement('option');
    option.value = rule.id;
    const cities = Number(rule.maxPlayers) || 0;
    option.textContent = rule.mapId
      ? `${rule.name} · ${rule.mapLabel || '已选地图'} · ${cities} 座 1 级城`
      : `${rule.name}（未选择地图）`;
    select.append(option);
  }
  select.value = rules.some((rule) => rule.id === keep) ? keep : '';
}

function clampPromotionPoints(value, fallback) {
  const points = Number(value);
  const next = Number.isFinite(points) && points > 0 ? points : fallback;
  return Math.min(99999, Math.max(1, Math.round(next)));
}

function clampLossPoints(value, fallback) {
  const points = Number(value);
  const next = Number.isFinite(points) ? points : fallback;
  return Math.min(99999, Math.max(0, Math.round(next)));
}

function clampRankWeight(value, fallback) {
  const weight = Number(value);
  const next = Number.isFinite(weight) ? weight : fallback;
  return Math.min(100, Math.max(0.1, Math.round(next * 10) / 10));
}

function promotionRows(settings) {
  const saved = Array.isArray(settings && settings.rankLadder) ? settings.rankLadder : [];
  return RANK_PROMOTION_DEFAULTS.map((item, index) => {
    const row = saved[index] && typeof saved[index] === 'object' ? saved[index] : {};
    const starCap = item.starCap == null ? null : Math.min(99, Math.max(1, Math.round(Number(row.starCap) || item.starCap)));
    const fallback = item.costPoints;
    const incoming = Array.isArray(row.starCosts) ? row.starCosts : [];
    const single = clampPromotionPoints(row.costPoints, fallback);
    const count = starCap == null ? 1 : starCap;
    const starCosts = [];
    for (let star = 0; star < count; star += 1) {
      const given = Number(incoming[star]);
      starCosts.push(Number.isFinite(given) && given > 0 ? clampPromotionPoints(given, single) : single);
    }
    const lossPoints = clampLossPoints(row.lossPoints, item.lossPoints);
    return { name: RANK_REWARD_NAMES[index], starCap, costPoints: starCosts[0], starCosts, lossPoints };
  });
}

function fillStarCostFields(box, costs) {
  box.replaceChildren();
  costs.forEach((points, index) => {
    const label = document.createElement('label');
    label.className = 'rank-promotion-cost';
    const text = document.createElement('span');
    text.textContent = costs.length === 1 && box.dataset.emperor === '1' ? '每星所需积分' : `第${index}星`;
    const input = document.createElement('input');
    input.type = 'number';
    input.className = 'rank-promotion-points';
    input.min = '1';
    input.max = '99999';
    input.step = '1';
    input.value = String(points);
    label.append(text, input);
    box.append(label);
  });
}

function renderRankPromotion(state) {
  const list = el('rankPromotionList');
  if (!list) return;
  const rows = promotionRows((state && state.matchSettings) || {});
  rankStarMax = rows.map((row) => (row.starCap == null ? 99 : row.starCap));
  if (list.contains(document.activeElement)) return;
  list.replaceChildren();
  const head = document.createElement('div');
  head.className = 'rank-promotion-row rank-promotion-head';
  for (const text of ['段位', '晋级星级', '失败扣除']) {
    const cell = document.createElement('span');
    cell.textContent = text;
    head.append(cell);
  }
  list.append(head);
  rows.forEach((row) => {
    const tier = document.createElement('div');
    tier.className = 'rank-promotion-tier';
    const line = document.createElement('div');
    line.className = 'rank-promotion-row';
    const name = document.createElement('strong');
    name.textContent = row.name;
    const stars = document.createElement('input');
    stars.type = 'number';
    stars.className = 'rank-promotion-stars';
    stars.min = '1';
    stars.max = '99';
    stars.step = '1';
    const costs = document.createElement('div');
    costs.className = 'rank-promotion-costs';
    if (row.starCap == null) {
      stars.value = '';
      stars.disabled = true;
      stars.placeholder = '不再晋级';
      costs.dataset.emperor = '1';
    } else {
      stars.value = String(row.starCap);
      stars.addEventListener('input', () => {
        const cap = Math.min(99, Math.max(1, Math.round(Number(stars.value) || row.starCap)));
        const current = Array.from(costs.querySelectorAll('.rank-promotion-points')).map((input) => input.value);
        const next = [];
        for (let index = 0; index < cap; index += 1) {
          next.push(clampPromotionPoints(current[index], row.costPoints));
        }
        fillStarCostFields(costs, next);
      });
    }
    const loss = document.createElement('input');
    loss.type = 'number';
    loss.className = 'rank-promotion-loss';
    loss.min = '0';
    loss.max = '99999';
    loss.step = '1';
    loss.value = String(row.lossPoints);
    fillStarCostFields(costs, row.starCosts);
    line.append(name, stars, loss);
    tier.append(line, costs);
    list.append(tier);
  });
}

function readRankLadder() {
  const tiers = document.querySelectorAll('#rankPromotionList .rank-promotion-tier');
  return Array.from(tiers).map((tier, index) => {
    const fallback = RANK_PROMOTION_DEFAULTS[index];
    const stars = tier.querySelector('.rank-promotion-stars');
    const starCosts = Array.from(tier.querySelectorAll('.rank-promotion-points')).map((input) => (
      clampPromotionPoints(input.value, fallback.costPoints)
    ));
    const lossInput = tier.querySelector('.rank-promotion-loss');
    const lossPoints = clampLossPoints(lossInput && lossInput.value, fallback.lossPoints);
    if (!fallback || fallback.starCap == null) {
      const costPoints = starCosts[0] || fallback.costPoints;
      return { starCap: null, costPoints, starCosts: [costPoints], lossPoints };
    }
    const starCap = Math.min(99, Math.max(1, Math.round(Number(stars && stars.value) || fallback.starCap)));
    const costs = [];
    for (let star = 0; star < starCap; star += 1) {
      costs.push(starCosts[star] || costs[costs.length - 1] || fallback.costPoints);
    }
    return { starCap, costPoints: costs[0], starCosts: costs, lossPoints };
  });
}

function readRankRules() {
  const protect = el('rankProtectTier');
  const given = Math.round(Number(protect && protect.value));
  return {
    ladder: readRankLadder(),
    protectThrough: Number.isFinite(given) ? Math.min(7, Math.max(0, given)) : 3,
    victory: {
      totalPoints: clampPromotionPoints(el('rankVictoryTotal') && el('rankVictoryTotal').value, 100),
      leaderWeight: clampRankWeight(el('rankLeaderWeight') && el('rankLeaderWeight').value, 1.5),
      memberWeight: clampRankWeight(el('rankMemberWeight') && el('rankMemberWeight').value, 1),
    },
  };
}

function renderRankRules(state) {
  const rules = (state && state.matchSettings && state.matchSettings.rankRules) || {};
  const protect = el('rankProtectTier');
  if (protect && document.activeElement !== protect) {
    const value = Number(rules.protectThrough);
    protect.value = String(Number.isFinite(value) ? Math.min(7, Math.max(0, Math.round(value))) : 3);
  }
  const victory = rules.victory || {};
  const total = el('rankVictoryTotal');
  if (total && document.activeElement !== total) total.value = String(victory.totalPoints || 100);
  const leader = el('rankLeaderWeight');
  if (leader && document.activeElement !== leader) leader.value = String(victory.leaderWeight || 1.5);
  const member = el('rankMemberWeight');
  if (member && document.activeElement !== member) member.value = String(victory.memberWeight || 1);
}

let rankSettingSchemes = [];
let rankSettingActiveId = '';
let rankSettingId = '';
let rankSettingMode = '';
let rankSettingsDirty = false;

function blankRankSetting() {
  const rows = promotionRows({});
  return {
    id: `scheme-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: `方案${rankSettingSchemes.length + 1}`,
    playerCount: 12,
    protectThrough: 3,
    victory: { totalPoints: 100, leaderWeight: 1.5, memberWeight: 1 },
    ladder: rows.map((row) => ({
      starCap: row.starCap,
      costPoints: row.costPoints,
      starCosts: row.starCosts.slice(),
      lossPoints: row.lossPoints,
    })),
  };
}

function loadRankSettingSchemes(state) {
  const settings = (state && state.matchSettings) || {};
  const rules = settings.rankRules && typeof settings.rankRules === 'object' ? settings.rankRules : {};
  const source = Array.isArray(rules.schemes)
    ? rules.schemes
    : [{
      id: 'scheme-default',
      name: '方案1',
      playerCount: settings.rankedPlayerCount || 12,
      protectThrough: rules.protectThrough,
      victory: rules.victory,
      ladder: Array.isArray(settings.rankLadder) ? settings.rankLadder : rules.tiers,
    }];
  rankSettingSchemes = source.map((raw, index) => {
    const id = /^scheme-[A-Za-z0-9-]+$/.test(String(raw && raw.id || '')) ? String(raw.id) : `scheme-${index + 1}`;
    const rows = promotionRows({ rankLadder: raw && (raw.ladder || raw.tiers) });
    const victory = raw && raw.victory && typeof raw.victory === 'object' ? raw.victory : {};
    return {
      id,
      name: String(raw && raw.name || '').trim() || `方案${index + 1}`,
      playerCount: Math.min(12, Math.max(1, Math.round(Number(raw && raw.playerCount) || settings.rankedPlayerCount || 12))),
      protectThrough: Number.isFinite(Number(raw && raw.protectThrough))
        ? Math.min(7, Math.max(0, Math.round(Number(raw.protectThrough))))
        : 3,
      victory: {
        totalPoints: clampPromotionPoints(victory.totalPoints, 100),
        leaderWeight: clampRankWeight(victory.leaderWeight, 1.5),
        memberWeight: clampRankWeight(victory.memberWeight, 1),
      },
      ladder: rows.map((row) => ({
        starCap: row.starCap,
        costPoints: row.costPoints,
        starCosts: row.starCosts.slice(),
        lossPoints: row.lossPoints,
      })),
    };
  });
  rankSettingActiveId = rankSettingSchemes.some((row) => row.id === rules.activeId)
    ? rules.activeId
    : (rankSettingSchemes[0] ? rankSettingSchemes[0].id : '');
  rankSettingMode = '';
  rankSettingId = '';
}

function currentRankSetting() {
  return rankSettingSchemes.find((row) => row.id === rankSettingId) || null;
}

function flushRankSettingForm() {
  const scheme = currentRankSetting();
  if (!scheme || rankSettingMode !== 'edit') return;
  const rules = readRankRules();
  const count = Math.round(Number(el('rankedQueueSize') && el('rankedQueueSize').value));
  scheme.playerCount = Number.isFinite(count) ? Math.min(12, Math.max(1, count)) : scheme.playerCount;
  scheme.protectThrough = rules.protectThrough;
  scheme.victory = rules.victory;
  scheme.ladder = rules.ladder;
}

function renderRankSettingList() {
  const list = el('rankSettingList');
  if (!list) return;
  list.replaceChildren();
  if (!rankSettingSchemes.length) {
    const empty = document.createElement('p');
    empty.className = 'rank-reward-empty';
    empty.textContent = '还没有排位方案。点「增加方案」添加。';
    list.append(empty);
    return;
  }
  for (const scheme of rankSettingSchemes) {
    const cell = document.createElement('div');
    cell.className = `rank-scheme-cell${scheme.id === rankSettingActiveId ? ' is-active' : ''}`;
    const checkWrap = document.createElement('label');
    checkWrap.className = 'rank-scheme-check';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = scheme.id === rankSettingActiveId;
    box.setAttribute('aria-label', `使用${scheme.name || '这个方案'}`);
    box.addEventListener('change', () => {
      rankSettingActiveId = box.checked ? scheme.id : '';
      rankSettingsDirty = true;
      renderRankSettingList();
    });
    checkWrap.append(box);
    const name = document.createElement('span');
    name.className = 'rank-scheme-name';
    name.textContent = scheme.name || '未命名方案';
    const count = document.createElement('span');
    count.className = 'rank-scheme-count';
    count.textContent = `开房 ${scheme.playerCount} 人`;
    const view = document.createElement('button');
    view.type = 'button';
    view.className = 'btn ghost small';
    view.textContent = '查看';
    view.addEventListener('click', () => openRankSetting(scheme.id, 'view'));
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'btn ghost small';
    edit.textContent = '编辑';
    edit.addEventListener('click', () => openRankSetting(scheme.id, 'edit'));
    const exp = document.createElement('button');
    exp.type = 'button';
    exp.className = 'btn ghost small';
    exp.textContent = '导出';
    exp.addEventListener('click', () => exportRankSetting(scheme));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn ghost small';
    remove.textContent = '删除';
    remove.addEventListener('click', () => {
      rankSettingSchemes = rankSettingSchemes.filter((row) => row.id !== scheme.id);
      if (rankSettingActiveId === scheme.id) rankSettingActiveId = rankSettingSchemes[0] ? rankSettingSchemes[0].id : '';
      rankSettingsDirty = true;
      renderRankSettingList();
    });
    cell.append(checkWrap, name, count, view, edit, exp, remove);
    list.append(cell);
  }
}

function renderRankSettingHead() {
  const head = el('rankSettingHead');
  const scheme = currentRankSetting();
  if (!head || !scheme) return;
  head.replaceChildren();
  const locked = rankSettingMode !== 'edit';
  const note = document.createElement('p');
  note.className = 'rank-scheme-note';
  note.textContent = locked ? '正在查看这个方案，不能修改。' : '正在编辑这个方案。改完后点「保存设置」。';
  const name = document.createElement('input');
  name.type = 'text';
  name.maxLength = 24;
  name.value = scheme.name;
  name.disabled = locked;
  name.addEventListener('input', () => {
    scheme.name = name.value.slice(0, 24);
    rankSettingsDirty = true;
  });
  head.append(note, rankRewardField('方案名称', name));
}

function applyRankSettingForm(scheme) {
  const locked = rankSettingMode !== 'edit';
  const state = {
    matchSettings: {
      rankedPlayerCount: scheme.playerCount,
      rankLadder: scheme.ladder,
      rankRules: {
        tiers: scheme.ladder,
        protectThrough: scheme.protectThrough,
        victory: scheme.victory,
      },
    },
  };
  const input = el('rankedQueueSize');
  if (input) input.value = String(scheme.playerCount);
  renderRankPromotion(state);
  renderRankRules(state);
  const editor = el('rankSettingEditor');
  if (!editor) return;
  for (const node of editor.querySelectorAll('input, select, textarea')) node.disabled = locked;
  const emperor = editor.querySelector('.rank-promotion-stars[disabled], .rank-promotion-stars[placeholder="不再晋级"]');
  if (!locked && emperor) emperor.disabled = true;
}

function renderRankSettingScreen() {
  const editing = rankSettingMode === 'view' || rankSettingMode === 'edit';
  const list = el('rankSettingList');
  const editor = el('rankSettingEditor');
  const addBtn = el('addRankSettingBtn');
  const backBtn = el('backRankSettingBtn');
  if (list) list.hidden = editing;
  if (editor) editor.hidden = !editing;
  if (addBtn) addBtn.hidden = editing;
  if (backBtn) backBtn.hidden = !editing;
  if (!editing) renderRankSettingList();
  else {
    renderRankSettingHead();
    const scheme = currentRankSetting();
    if (scheme) applyRankSettingForm(scheme);
  }
}

function openRankSetting(id, mode) {
  rankSettingId = id;
  rankSettingMode = mode;
  rankSettingsDirty = true;
  renderRankSettingScreen();
}

function addRankSetting() {
  const scheme = blankRankSetting();
  rankSettingSchemes.push(scheme);
  if (!rankSettingActiveId) rankSettingActiveId = scheme.id;
  openRankSetting(scheme.id, 'edit');
}

function uniqueSchemeName(schemes, raw, fallback) {
  const taken = new Set(schemes.map((row) => String(row && row.name || '').trim()));
  const base = String(raw || '').trim().slice(0, 24) || fallback;
  if (!taken.has(base)) return base;
  const suffixes = ['副本'];
  for (let n = 2; n <= 99; n += 1) suffixes.push(`副本${n}`);
  for (const suffix of suffixes) {
    if (suffix.length >= 24) continue;
    const candidate = `${base.slice(0, 24 - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
  throw new Error('已有方案太多，无法再生成不重复的名称');
}

function downloadSchemeFile(name, payload) {
  const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  const safeName = String(name || '方案').replace(/[\\/:*?"<>|]/g, '_');
  link.href = url;
  link.download = `${safeName}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

function exportRankSetting(scheme) {
  if (!scheme) return;
  if (scheme.id === rankSettingId && rankSettingMode === 'edit') flushRankSettingForm();
  downloadSchemeFile(scheme.name, {
    kind: 'rts-rank-setting',
    name: scheme.name || '',
    playerCount: scheme.playerCount,
    protectThrough: scheme.protectThrough,
    victory: scheme.victory,
    ladder: scheme.ladder,
  });
  toast(`已导出设置方案：${scheme.name || '方案'}`);
}

function exportRankReward(scheme) {
  if (!scheme) return;
  downloadSchemeFile(scheme.name, {
    kind: 'rts-rank-reward',
    name: scheme.name || '',
    items: (scheme.items || []).map((row) => ({
      tier: row.tier,
      stars: row.stars,
      rewardType: row.rewardType,
      amount: row.amount,
      targetId: row.targetId,
      targetName: row.targetName,
    })),
  });
  toast(`已导出奖励方案：${scheme.name || '方案'}`);
}

function schemeFileSource(data) {
  if (data && data.scheme && typeof data.scheme === 'object' && !Array.isArray(data.scheme)) return data.scheme;
  return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
}

function rankSettingFromFile(source) {
  const rows = promotionRows({ rankLadder: source.ladder || source.tiers });
  const victory = source.victory && typeof source.victory === 'object' ? source.victory : {};
  const count = Math.round(Number(source.playerCount));
  const protect = Math.round(Number(source.protectThrough));
  return {
    id: `scheme-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: uniqueSchemeName(rankSettingSchemes, source.name, '导入方案'),
    playerCount: Number.isFinite(count) ? Math.min(12, Math.max(1, count)) : 12,
    protectThrough: Number.isFinite(protect) ? Math.min(7, Math.max(0, protect)) : 3,
    victory: {
      totalPoints: clampPromotionPoints(victory.totalPoints, 100),
      leaderWeight: clampRankWeight(victory.leaderWeight, 1.5),
      memberWeight: clampRankWeight(victory.memberWeight, 1),
    },
    ladder: rows.map((row) => ({
      starCap: row.starCap,
      costPoints: row.costPoints,
      starCosts: row.starCosts.slice(),
      lossPoints: row.lossPoints,
    })),
  };
}

function rankRewardFromFile(source) {
  const items = Array.isArray(source.items) ? source.items : [];
  return {
    id: `scheme-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: uniqueSchemeName(rankSchemes, source.name, '导入方案'),
    items: items.map((item) => mapRankReward({ ...item, id: newRankRewardId() })),
  };
}

async function readSchemeFile(file) {
  try {
    return schemeFileSource(JSON.parse(await file.text()));
  } catch {
    throw new Error('方案文件不是合法 JSON');
  }
}

async function importRankSettingFile(file) {
  if (!file) return;
  const source = await readSchemeFile(file);
  if (!source || source.kind !== 'rts-rank-setting') throw new Error('这不是排位设置方案');
  const scheme = rankSettingFromFile(source);
  rankSettingSchemes.push(scheme);
  if (!rankSettingActiveId) rankSettingActiveId = scheme.id;
  const data = await api('/queue-size', {
    method: 'PUT',
    body: JSON.stringify({ mode: 'ranked', ...readRankSettingPayload() }),
  });
  snapshot = data;
  rankSettingsDirty = false;
  rankSettingMode = '';
  rankSettingId = '';
  renderQueueSizes(data);
  const renamed = scheme.name !== String(source.name || '').trim().slice(0, 24);
  const status = el('rankedQueueStatus');
  if (status) {
    status.className = 'status-line ok';
    status.textContent = renamed
      ? `已导入设置方案「${scheme.name}」。原名称已存在，已改名。`
      : `已导入设置方案「${scheme.name}」。`;
  }
  toast(renamed ? `已导入设置方案：${scheme.name}（原名称已存在，已改名）` : `已导入设置方案：${scheme.name}`);
}

async function importRankRewardFile(file) {
  if (!file) return;
  const source = await readSchemeFile(file);
  if (!source || source.kind !== 'rts-rank-reward') throw new Error('这不是排位奖励方案');
  const scheme = rankRewardFromFile(source);
  rankSchemes.push(scheme);
  if (!rankActiveId) rankActiveId = scheme.id;
  const data = await api('/rank-rewards', {
    method: 'PUT',
    body: JSON.stringify({ rewards: readRankRewards() }),
  });
  snapshot = data;
  renderRankRewards(data);
  const renamed = scheme.name !== String(source.name || '').trim().slice(0, 24);
  const status = el('rankRewardsStatus');
  if (status) {
    status.className = 'status-line ok';
    status.textContent = renamed
      ? `已导入奖励方案「${scheme.name}」。原名称已存在，已改名。`
      : `已导入奖励方案「${scheme.name}」。`;
  }
  toast(renamed ? `已导入奖励方案：${scheme.name}（原名称已存在，已改名）` : `已导入奖励方案：${scheme.name}`);
}

function readRankSettingPayload() {
  if (rankSettingMode === 'edit') flushRankSettingForm();
  return {
    activeId: rankSettingActiveId,
    schemes: rankSettingSchemes.map((scheme) => ({
      id: scheme.id,
      name: scheme.name.trim() || '方案',
      playerCount: scheme.playerCount,
      protectThrough: scheme.protectThrough,
      victory: scheme.victory,
      ladder: scheme.ladder,
    })),
  };
}

function renderQueueSizes(state) {
  const settings = (state && state.matchSettings) || {};
  const matchInput = el('matchQueueSize');
  if (matchInput && document.activeElement !== matchInput) {
    matchInput.value = String(settings.matchPlayerCount || 12);
  }
  if (rankSettingMode || rankSettingsDirty) return;
  loadRankSettingSchemes(state);
  renderRankSettingScreen();
}

async function saveQueueSize(mode) {
  const ranked = mode === 'ranked';
  const input = el(ranked ? 'rankedQueueSize' : 'matchQueueSize');
  const status = el(ranked ? 'rankedQueueStatus' : 'matchQueueStatus');
  const count = Math.round(Number(input && input.value));
  try {
    const body = ranked
      ? { mode: 'ranked', ...readRankSettingPayload() }
      : { mode: 'match', count };
    const data = await api('/queue-size', {
      method: 'PUT',
      body: JSON.stringify(body),
    });
    snapshot = data;
    if (ranked) {
      rankSettingsDirty = false;
      rankSettingMode = '';
      rankSettingId = '';
    }
    renderQueueSizes(data);
    if (status) {
      status.className = 'status-line ok';
      const active = rankSettingSchemes.find((row) => row.id === rankSettingActiveId);
      const rankedCount = active ? active.playerCount : count;
      status.textContent = ranked
        ? `已保存。排位队列凑满 ${rankedCount} 人后才创建房间，段位按正在使用的方案计算。`
        : `已保存。匹配队列凑满 ${count} 人后才创建房间。`;
    }
    toast(ranked ? '已保存排位设置' : '已保存匹配开房人数');
  } catch (err) {
    if (status) {
      status.className = 'status-line';
      status.textContent = err.message || '保存失败';
    }
    toast(err.message || '保存失败', 'error');
  }
}

function renderServerRoomRules(state) {
  const rules = Array.isArray(state && state.ruleSets) ? state.ruleSets : [];
  const settings = (state && state.matchSettings) || {};
  fillServerRoomRuleSelect(el('matchRoomRuleSelect'), rules, settings.matchRuleId || '');
  fillServerRoomRuleSelect(el('rankedRoomRuleSelect'), rules, settings.rankedRuleId || '');
  fillServerRoomRuleSelect(el('tutorialRuleSelect'), rules, settings.tutorialRuleId || '', tutorialRuleDirty);
}

function renderRoomIdle(state) {
  const input = el('roomIdleMinutesInput');
  if (!input || roomIdleDirty) return;
  const minutes = Number(state && state.roomIdleMinutes) || 15;
  input.value = String(minutes);
}

function renderRooms(state) {
  renderServerRoomRules(state);
  renderRoomIdle(state);
  const applied = state.config.applied || {};
  const rooms = Array.isArray(state.rooms) ? state.rooms : [];

  if (!refs.roomsGrid) return;
  refs.roomsGrid.innerHTML = '';
  if (!rooms.length) {
    const empty = document.createElement('div');
    empty.className = 'order-empty';
    empty.textContent = '还没有房间。玩家可以在游戏大厅创建，也可以在这里创建空房间。';
    refs.roomsGrid.append(empty);
    return;
  }
  for (const room of rooms) {
    const card = document.createElement('div');
    card.className = 'room-card';
    card.dataset.roomId = room.id;

    const head = document.createElement('div');
    head.className = 'room-card-head';
    const name = document.createElement('strong');
    name.textContent = room.name || '未命名房间';
    const phase = document.createElement('span');
    const phaseKey = room.phase || 'lobby';
    phase.className = `room-card-phase${phaseKey === 'lobby' ? ' lobby' : phaseKey === 'playing' ? ' playing' : ''}`;
    phase.textContent = PHASE_LABEL[phaseKey] || phaseKey;
    head.append(name, phase);

    const meta = document.createElement('div');
    meta.className = 'room-card-meta';
    const pieces = [
      room.playerCreated
        ? (room.systemHosted ? '系统托管' : `房主 ${room.hostName || '玩家'}`)
        : '后台房间',
      room.modeName || (room.mode === 'hegemony' ? '争霸模式' : '无尽模式'),
      `局面 ${room.round || '—'}`,
      `座位 ${room.players ? room.players.length : 0}/${room.capacity || applied.capacity || '—'}`,
      `在线 ${room.online || 0}`,
      room.listed === false ? '已下架' : '大厅可见',
    ];
    for (const text of pieces) {
      const span = document.createElement('span');
      span.textContent = text;
      meta.append(span);
    }

    const foot = document.createElement('div');
    foot.className = 'room-card-foot';
    foot.textContent = room.uptime ? `运行 ${Math.floor(room.uptime / 60)}m${room.uptime % 60}s · 点击查看房间数据 →` : '点击查看房间数据 →';

    card.append(head, meta, foot);
    card.addEventListener('click', () => openRoomDetail(room));
    refs.roomsGrid.append(card);
  }
}

function configBriefText(brief) {
  if (!brief) return '配置信息不可用';
  const bits = [
    `座位 ${brief.capacity || '—'}`,
    `一天 ${brief.daySeconds || '—'} 秒`,
    `地图 ${brief.mapName || '—'}`,
    `初始 钱${brief.startMoney} / 粮${brief.startFood} / 兵${brief.startTroops}`,
    `计谋 ${brief.skills && brief.skills.length ? brief.skills.join('、') : '全部关闭'}`,
    `商店 ${brief.shopOpen ? '营业' : '关闭'}`,
    `建筑 ${brief.buildingCount || 0} 种`,
  ];
  return bits.join(' · ');
}

function ruleBriefFromFixed(fixed) {
  const d = fixed || {};
  return {
    daySeconds: d.daySeconds,
    startMoney: d.startMoney,
    startFood: d.startFood,
    startTroops: d.startTroops,
    startHonor: d.startHonor,
    victoryMode: d.victoryMode,
    victoryHonor: d.victoryHonor,
    buildingLimit: d.buildingLimit,
  };
}

function ruleBriefText(brief) {
  if (!brief) return '规则信息不可用';
  const victory = brief.victoryMode === 'honor'
    ? `荣誉达标 ${brief.victoryHonor}`
    : brief.victoryMode === 'survival'
      ? '一方独存'
      : brief.victoryMode === 'timeout'
        ? '时间结算'
        : '血战到底';
  const cooldowns = brief.cooldowns && typeof brief.cooldowns === 'object'
    ? `冷却 情报${brief.cooldowns.intel}毫秒 / 盗窃${brief.cooldowns.steal}毫秒 / 策反${brief.cooldowns.incite}毫秒 / 放火${brief.cooldowns.fire}毫秒 / 宣传${brief.cooldowns.publicityMs || 0}毫秒`
    : '';
  return [
    `一天 ${brief.daySeconds || '—'} 秒`,
    `初始 钱${brief.startMoney} / 粮${brief.startFood} / 兵${brief.startTroops} / 荣誉${brief.startHonor}`,
    `建筑上限 ${brief.buildingLimit || '不限'}`,
    `胜利 ${victory}`,
    cooldowns,
  ].filter(Boolean).join(' · ');
}

function mapBriefText(map) {
  if (!map) return '地图信息不可用';
  return `${map.name}（${map.width}×${map.height}）`;
}

function ruleEntries(state) {
  const saved = Array.isArray(state.ruleSets) ? state.ruleSets : [];
  return [
    {
      id: 'template',
      name: '当前规则模板',
      brief: ruleBriefFromFixed(state.config?.draft || state.config?.applied),
      saved: false,
    },
    ...saved.map((item) => ({ ...item, saved: true })),
  ];
}

function stateMapEntries(state) {
  return Array.isArray(state.maps) ? state.maps : [];
}

function renderRoomDrafts(state) {
  if (!refs.roomDraftsList) return;
  refs.roomDraftsList.innerHTML = '';
  const drafts = Array.isArray(state.roomDrafts) ? state.roomDrafts : [];
  if (!drafts.length) {
    const empty = document.createElement('div');
    empty.className = 'order-empty';
    empty.textContent = '还没有保存的新房间。点右上角「创建房间」选择规则和地图后保存。';
    refs.roomDraftsList.append(empty);
    return;
  }
  for (const draft of drafts) {
    const row = document.createElement('div');
    row.className = 'order-row';

    const main = document.createElement('div');
    main.className = 'order-main';
    const name = document.createElement('strong');
    name.textContent = draft.name;
    const id = document.createElement('span');
    id.className = 'order-amount';
    const publishState = draft.published
      ? (draft.listed ? '已发布 · 客户端可见' : '已下架 · 客户端不可见')
      : '未发布';
    id.textContent = `${draft.modeName || (draft.mode === 'hegemony' ? '争霸模式' : '无尽模式')} · ${draft.sourceLabel || '已保存规则 + 地图'} · ${publishState}`;
    main.append(name, id);

    const meta = document.createElement('div');
    meta.className = 'order-meta';
    meta.textContent = configBriefText(draft.brief);

    const actions = document.createElement('div');
    actions.className = 'order-actions';
    const edit = document.createElement('button');
    edit.className = 'btn small';
    edit.type = 'button';
    edit.textContent = '编辑';
    edit.addEventListener('click', () => openCreateRoom({ draftId: draft.id, editing: true }));
    const publish = document.createElement('button');
    publish.className = draft.published && draft.listed ? 'btn ghost small' : 'btn small';
    publish.type = 'button';
    publish.textContent = draft.published && draft.listed ? '下架' : '发布';
    publish.addEventListener('click', () => {
      const task = draft.published && draft.listed ? unpublishRoomDraft(draft) : publishRoomDraft(draft);
      task.catch((e) => toast(e.message, 'error'));
    });
    const del = document.createElement('button');
    del.className = 'btn danger small';
    del.type = 'button';
    del.textContent = '删除';
    del.addEventListener('click', () => deleteRoomDraft(draft));
    actions.append(edit, publish, del);

    row.append(main, meta, actions);
    refs.roomDraftsList.append(row);
  }
}

function syncCreateRoomCapacity(rule) {
  const input = refs.createRoomCapacityInput;
  if (!input) return;
  const max = Math.max(0, Math.min(12, Number(rule && rule.maxPlayers) || 0));
  input.max = max > 0 ? String(max) : '1';
  input.disabled = max < 1;
  const current = Math.round(Number(input.value) || 0);
  if (max < 1) {
    input.value = '';
  } else if (current < 1 || current > max) {
    input.value = String(max);
  }
}

function renderCreateRoomSources(state, selectedRule = '') {
  if (!refs.createRoomRuleSelect) return { ruleId: '' };
  const rules = (Array.isArray(state.ruleSets) ? state.ruleSets : [])
    .filter((item) => item.mapId)
    .map((item) => ({ ...item, saved: true }));
  const previousRule = selectedRule || refs.createRoomRuleSelect.value || '';
  refs.createRoomRuleSelect.innerHTML = '';
  if (!rules.length) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = '还没有保存的游戏规则';
    refs.createRoomRuleSelect.append(option);
  }
  for (const rule of rules) {
    const option = document.createElement('option');
    option.value = rule.id;
    const max = Number(rule.maxPlayers) || 0;
    const maxText = max > 0 ? `最多 ${max} 人` : '没有 1 级城';
    option.textContent = rule.mapId ? `${rule.name} · ${rule.mapLabel} · ${maxText}` : `${rule.name}（未选择地图）`;
    refs.createRoomRuleSelect.append(option);
  }
  refs.createRoomRuleSelect.value = rules.some((rule) => rule.id === previousRule) ? previousRule : (rules[0] ? rules[0].id : '');
  syncCreateRoomCapacity(rules.find((rule) => rule.id === refs.createRoomRuleSelect.value));
  return { ruleId: refs.createRoomRuleSelect.value };
}

function renderCreateRoomPreview(state) {
  if (!refs.createRoomPreview) return;
  const rules = (Array.isArray(state.ruleSets) ? state.ruleSets : []).filter((item) => item.mapId);
  const rule = rules.find((item) => item.id === refs.createRoomRuleSelect?.value);
  refs.createRoomPreview.innerHTML = '';
  if (!rule) {
    refs.createRoomPreview.textContent = '先到「游戏规则」页保存一套规则，规则里会带上地图与城池等级配置。';
    return;
  }
  const title = document.createElement('strong');
  title.textContent = `规则「${rule.name}」`;
  const detail = document.createElement('span');
  const mode = refs.createRoomModeSelect?.value === 'hegemony' ? '争霸模式' : '无尽模式';
  const modeText = mode === '争霸模式'
    ? '占领全部最高等级城池即获胜；退出时按附庸 / 宗主 / 独立势力结算城池与钱粮兵。'
    : '持续游戏，暂不设置胜负与退出结算规则。';
  const briefText = mode === '争霸模式'
    ? ruleBriefText(rule.brief).replace(/ · 胜利 [^·]+/g, '')
    : ruleBriefText(rule.brief);
  const max = Number(rule.maxPlayers) || 0;
  const seatText = max > 0
    ? `地图 ${rule.cityLimit} 座 1 级城，房间座位最多 ${max} 人`
    : '地图没有 1 级城，不能创建房间';
  detail.textContent = rule.mapId
    ? `${rule.mapLabel} · ${seatText} · ${mode}：${modeText} · ${briefText}`
    : '这套规则还没有选择地图，创建房间前请到游戏规则页选择并重新保存。';
  refs.createRoomPreview.append(title, detail);
}

let createRoomDraftId = '';

function openCreateRoom(options = {}) {
  if (!snapshot) return;
  const opts = typeof options === 'string' ? {} : options;
  const rules = (Array.isArray(snapshot.ruleSets) ? snapshot.ruleSets : []).filter((item) => item.mapId);
  const selectedRule = opts.ruleId || (rules[0] && rules[0].id) || '';
  const presetName = opts.name || '';
  const presetMode = opts.mode === 'hegemony' ? 'hegemony' : 'endless';
  createRoomDraftId = '';
  switchView('createRoom');
  if (refs.createRoomNameInput) refs.createRoomNameInput.value = presetName;
  if (refs.createRoomCapacityInput) refs.createRoomCapacityInput.value = '6';
  if (refs.createRoomModeSelect) refs.createRoomModeSelect.value = presetMode;
  renderCreateRoomSources(snapshot, selectedRule);
  renderCreateRoomPreview(snapshot);
  if (refs.createRoomStatus) {
    refs.createRoomStatus.className = 'status-line';
    refs.createRoomStatus.textContent = '创建的是空房间，立即在玩家大厅可见；必须坐满且所有在座玩家准备后才会自动开始倒计时。';
  }
}

async function publishRoomDraft(draft) {
  const data = await api(`/room-drafts/${encodeURIComponent(draft.id)}/publish`, { method: 'POST' });
  snapshot = data;
  renderRooms(data);
  renderRoomDrafts(data);
  toast(`已发布新房间：${draft.name}`);
  if (refs.roomsStatus) {
    refs.roomsStatus.className = 'status-line ok';
    refs.roomsStatus.textContent = `已发布「${draft.name}」，客户端大厅现在可以看到它。`;
  }
}

async function unpublishRoomDraft(draft) {
  const data = await api(`/room-drafts/${encodeURIComponent(draft.id)}/unpublish`, { method: 'POST' });
  snapshot = data;
  renderRooms(data);
  renderRoomDrafts(data);
  toast(`已下架房间：${draft.name}`);
  if (refs.roomsStatus) {
    refs.roomsStatus.className = 'status-line ok';
    refs.roomsStatus.textContent = `已下架「${draft.name}」，客户端大厅不再显示该房间。`;
  }
}

async function saveRoomDraft() {
  const name = String(refs.createRoomNameInput?.value || '').trim();
  if (!name) {
    refs.createRoomNameInput?.focus();
    return toast('请先填写房间名称', 'error');
  }
  const rule = refs.createRoomRuleSelect?.value || '';
  if (!rule) {
    refs.createRoomRuleSelect?.focus();
    return toast('请先在「游戏规则」页保存一套规则', 'error');
  }
  const editingId = createRoomDraftId;
  const mode = refs.createRoomModeSelect?.value === 'hegemony' ? 'hegemony' : 'endless';
  const data = await api(editingId ? `/room-drafts/${encodeURIComponent(editingId)}` : '/room-drafts', {
    method: editingId ? 'PUT' : 'POST',
    body: JSON.stringify({ name, rule, mode }),
  });
  snapshot = data;
  renderRooms(data);
  renderRoomDrafts(data);
  renderCreateRoomSources(data, rule);
  renderCreateRoomPreview(data);
  if (refs.createRoomStatus) {
    refs.createRoomStatus.className = 'status-line ok';
    refs.createRoomStatus.textContent = editingId
      ? `已保存「${name}」的修改；已发布房间需要下架后重新发布，配置才会更新到该房间。`
      : `已保存新房间「${name}」；客户端不可见，还没有创建房间。可在房间管理页的「已保存的新房间」中查看。`;
  }
  toast(editingId ? `已保存修改：${name}` : `已保存新房间：${name}`);
}

async function applyRoomConfig() {
  const name = String(refs.createRoomNameInput?.value || '').trim();
  if (!name) {
    refs.createRoomNameInput?.focus();
    return toast('请先填写房间名称', 'error');
  }
  const rule = refs.createRoomRuleSelect?.value || '';
  if (!rule) {
    refs.createRoomRuleSelect?.focus();
    return toast('请先在「游戏规则」页保存一套规则', 'error');
  }
  const mode = refs.createRoomModeSelect?.value === 'hegemony' ? 'hegemony' : 'endless';
  const capacity = Math.round(Number(refs.createRoomCapacityInput?.value));
  if (!Number.isFinite(capacity) || capacity < 1 || capacity > 12) {
    refs.createRoomCapacityInput?.focus();
    return toast('房间座位需要填写 1–12 人', 'error');
  }
  const data = await api('/rooms', {
    method: 'POST',
    body: JSON.stringify({ name, rule, mode, capacity }),
  });
  snapshot = data;
  createRoomDraftId = '';
  renderRooms(data);
  switchView('rooms');
  if (refs.roomsStatus) {
    refs.roomsStatus.className = 'status-line ok';
    refs.roomsStatus.textContent = `已创建空房间「${name}」，共 ${capacity} 个座位；坐满且所有在座玩家准备后自动开始倒计时。`;
  }
  toast(`已创建空房间：${name}`);
}

async function deleteRoomDraft(draft) {
  const detail = draft.published
    ? `\n\n该新房间已经发布为房间「${draft.publishedRoomName || draft.name}」，删除会同时删除那个房间；房间内有在线玩家时不能删除。`
    : '\n\n只删除后台保存记录，还没有创建房间。';
  const ok = window.confirm(`删除已保存的新房间「${draft.name}」？${detail}`);
  if (!ok) return;
  const data = await api(`/room-drafts/${encodeURIComponent(draft.id)}`, { method: 'DELETE' });
  snapshot = data;
  renderRooms(data);
  renderRoomDrafts(data);
  renderCreateRoomSources(data, refs.createRoomRuleSelect?.value || '');
  renderCreateRoomPreview(data);
  toast(`已删除新房间：${draft.name}`);
}

function openRoomDetail(room) {
  detailRoom = room;
  configRoomId = room.id;
  if (refs.roomDetailName) refs.roomDetailName.textContent = '房间数据';
  if (refs.roomDetailId) refs.roomDetailId.textContent = room.id || '—';
  switchView('roomDetail');
  refresh(true);
}

function renderRoomPlayers(state) {
  if (!refs.roomsPlayers) return;
  const r = state.room;
  refs.roomsPlayers.innerHTML = '';
  if (!r) {
    const empty = document.createElement('div');
    empty.className = 'order-empty';
    empty.textContent = '还没有房间。';
    refs.roomsPlayers.append(empty);
    return;
  }
  const players = [...r.players].sort((a, b) => (a.seat || 0) - (b.seat || 0));
  if (!players.length) {
    const empty = document.createElement('div');
    empty.className = 'order-empty';
    empty.textContent = '当前房间里没有在线玩家。';
    refs.roomsPlayers.append(empty);
    return;
  }

  const rows = players.map((p) => ({ ...p, roleLabel: p.seat ? `${p.seat} 号座` : '无座' }));

  for (const p of rows) {
    const row = document.createElement('div');
    row.className = 'order-row';

    const main = document.createElement('div');
    main.className = 'order-main';
    const name = document.createElement('strong');
    name.textContent = p.name;
    const id = document.createElement('span');
    id.className = 'order-amount';
    id.textContent = p.id;
    main.append(name, id);

    const meta = document.createElement('div');
    meta.className = 'order-meta';
    meta.textContent = [
      p.roleLabel,
      p.ready ? '已准备' : '未准备',
      p.inGame ? '本局参与者' : '在大厅等下一局',
      p.color ? `色 ${p.color}` : '',
    ]
      .filter(Boolean)
      .join(' · ');

    const actions = document.createElement('div');
    actions.className = 'order-actions';
    const kick = document.createElement('button');
    kick.className = 'btn danger small';
    kick.type = 'button';
    kick.textContent = '踢出';
    kick.addEventListener('click', () => kickPlayer(p));
    actions.append(kick);

    row.append(main, meta, actions);
    refs.roomsPlayers.append(row);
  }
}

async function deleteRoom() {
  if (!detailRoom) return;
  const ok = window.confirm(`解散房间「${detailRoom.name}」？\n\n房间内所有玩家（无论已准备还是未准备）都会收到「房间已解散」提示并返回大厅；正在进行的对局也会立即中断。`);
  if (!ok) return;
  const data = await api(`/rooms/${encodeURIComponent(detailRoom.id)}`, { method: 'DELETE', body: '{}' });
  detailRoom = null;
  applySnapshot(data);
  switchView('rooms');
  toast('房间已解散');
}

async function kickPlayer(p) {
  if (!detailRoom) return;
  const ok = window.confirm(`把「${p.name}」踢出房间？\n\n会断开他的连接并让出座位；他需要刷新页面才能重新进入。`);
  if (!ok) return;
  try {
    const data = await api(`/rooms/${encodeURIComponent(detailRoom.id)}/kick`, {
      method: 'POST',
      body: JSON.stringify({ uid: p.id }),
    });
    if (data.state) applySnapshot(data.state);
    if (refs.roomStatus) {
      refs.roomStatus.className = 'status-line ok';
      refs.roomStatus.textContent = `已踢出「${p.name}」，座位已释放。`;
    }
    toast(`已踢出 ${p.name}`);
  } catch (err) {
    if (refs.roomStatus) {
      refs.roomStatus.className = 'status-line warn';
      refs.roomStatus.textContent = err.message;
    }
    toast(err.message, 'error');
  }
}

/* ------------------------------------------------------------------ */
/* 游戏规则                                                            */
/* ------------------------------------------------------------------ */

/* 五项消耗（钱 / 粮 / 兵 / 元宝 / 荣誉）：填写与读取都按对象处理，0 = 不消耗 */
const COST_KEYS = [
  ['money', '钱'],
  ['food', '粮'],
  ['troops', '兵'],
  ['premium', '元宝'],
  ['honor', '荣誉'],
];

function fillCost(box, value, legacyMoney) {
  if (!box) return;
  const src = value && typeof value === 'object' ? value : { money: legacyMoney };
  for (const [key] of COST_KEYS) {
    if (box[key]) box[key].value = Number(src[key]) || 0;
  }
}

function readCost(box) {
  const out = {};
  for (const [key] of COST_KEYS) out[key] = Number(box?.[key]?.value) || 0;
  return out;
}

function rebelPriceMaxOf(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(10, n));
}

function rebelPriceInputs(row, part) {
  const box = {};
  for (const [key] of COST_KEYS) box[key] = row.querySelector(`[data-part="${part}"][data-key="${key}"]`);
  return box;
}

function rebelPricePayload(root, costKey, levelsKey) {
  const rows = readRebelPriceLevels(root).map(({ rebel, upgrade }) => ({ rebel, upgrade }));
  return {
    [costKey]: rows[0] ? rows[0].rebel : undefined,
    [levelsKey]: rows.slice(1),
  };
}

function readRebelPriceLevels(root) {
  if (!root) return [];
  return [...root.querySelectorAll('[data-level]')].map((row) => ({
    level: Number(row.dataset.level),
    rebel: readCost(rebelPriceInputs(row, 'rebel')),
    upgrade: readCost(rebelPriceInputs(row, 'upgrade')),
  }));
}

function rebelPriceSavedRow(rows, level, max, legacyBase) {
  const tagged = rows.find((row) => row && Number(row.level) === level);
  if (tagged) return tagged;
  const hasTags = rows.some((row) => row && row.level !== undefined && row.level !== null && row.level !== '');
  if (hasTags) return {};
  if (rows.length === max + 1) return rows[level] && typeof rows[level] === 'object' ? rows[level] : {};
  if (rows.length === max) {
    if (level === 0) return { rebel: legacyBase && typeof legacyBase === 'object' ? legacyBase : {} };
    return rows[level - 1] && typeof rows[level - 1] === 'object' ? rows[level - 1] : {};
  }
  return rows[level] && typeof rows[level] === 'object' ? rows[level] : {};
}

function paintLevelPager(pager, page, count, title) {
  if (!pager) return;
  pager.replaceChildren();
  if (count <= 0) {
    pager.hidden = true;
    return;
  }
  pager.hidden = false;
  const prev = document.createElement('button');
  prev.type = 'button';
  prev.className = 'btn ghost small';
  prev.textContent = '上一页';
  prev.dataset.pageStep = '-1';
  prev.disabled = page <= 0;
  const label = document.createElement('span');
  label.className = 'level-pager-label';
  label.textContent = `第 ${page + 1} / ${count} 页 · ${title}`;
  const next = document.createElement('button');
  next.type = 'button';
  next.className = 'btn ghost small';
  next.textContent = '下一页';
  next.dataset.pageStep = '1';
  next.disabled = page >= count - 1;
  pager.append(prev, label, next);
}

function bindLevelPager(pager, current, apply) {
  if (!pager || pager.dataset.bound === '1') return;
  pager.dataset.bound = '1';
  pager.addEventListener('click', (event) => {
    const button = event.target.closest('[data-page-step]');
    if (!button || button.disabled) return;
    apply(current() + Number(button.dataset.pageStep));
  });
}

const DEFENSE_LEVEL_CAP = 10;
const DEFENSE_PAGE_SIZE = 8;
let defensePage = 0;

function showDefensePage(page) {
  const rows = [...document.querySelectorAll('#fDefenseLevels > [data-defense-page]')];
  const pages = Math.max(1, Math.ceil(rows.length / DEFENSE_PAGE_SIZE));
  defensePage = rows.length ? Math.max(0, Math.min(pages - 1, page)) : 0;
  rows.forEach((row, index) => {
    row.classList.toggle('is-off-page', Math.floor(index / DEFENSE_PAGE_SIZE) !== defensePage);
  });
  const pager = el('defensePager');
  if (pager) {
    if (pages <= 1) {
      pager.hidden = true;
      pager.replaceChildren();
    } else {
      pager.hidden = false;
      paintLevelPager(pager, defensePage, pages, '城防');
    }
  }
  syncLevelButtons('defenseAddLevel', 'defenseRemoveLevel', rows.length, DEFENSE_LEVEL_CAP);
}

function showDefenseLevel(index) {
  showDefensePage(Math.floor(Math.max(0, index) / DEFENSE_PAGE_SIZE));
}

const REBEL_PRICE_PAGE_SIZE = 8;

function showRebelPricePage(root, page) {
  if (!root) return;
  const rows = [...root.querySelectorAll(':scope > [data-level]')];
  const pages = Math.max(1, Math.ceil(rows.length / REBEL_PRICE_PAGE_SIZE));
  const index = rows.length ? Math.max(0, Math.min(pages - 1, page)) : 0;
  root.dataset.page = String(index);
  rows.forEach((row, rowIndex) => {
    row.classList.toggle('is-off-page', Math.floor(rowIndex / REBEL_PRICE_PAGE_SIZE) !== index);
  });
  const pager = el(root.dataset.pager);
  if (pager) {
    if (pages <= 1) {
      pager.hidden = true;
      pager.replaceChildren();
    } else {
      pager.hidden = false;
      const title = root.id === 'fCabinetRebelPriceLevels' ? '内阁叛乱' : '附庸叛乱';
      paintLevelPager(pager, index, pages, title);
    }
  }
  syncLevelButtons(root.dataset.add, root.dataset.remove, rows.length, 11);
}

function syncLevelButtons(addId, removeId, count, cap) {
  const add = el(addId);
  const remove = el(removeId);
  if (add) {
    add.disabled = count >= cap;
    add.title = count >= cap ? `最多 ${cap === 11 ? 10 : cap} 级` : '在最高一级后面再加一级';
  }
  if (remove) {
    remove.disabled = count <= 1;
    remove.title = count <= 1 ? '至少保留 1 级' : '删除最高一级';
  }
}

function rebelPriceField(part, key, name, value) {
  const line = document.createElement('label');
  line.className = 'battle-damage-field';
  const label = document.createElement('span');
  label.textContent = name;
  const input = document.createElement('input');
  input.type = 'number';
  input.min = '0';
  input.max = '9999';
  input.step = '1';
  input.dataset.part = part;
  input.dataset.key = key;
  input.value = String(Math.max(0, Math.round(Number(value) || 0)));
  line.append(label, input);
  return line;
}

function fillRebelPriceEditor(root, max, levels, legacyBase) {
  if (!root) return;
  const rows = Array.isArray(levels) ? levels : [];
  const keepPage = Number(root.dataset.page);
  root.replaceChildren();
  for (let level = 0; level <= max; level += 1) {
    const saved = rebelPriceSavedRow(rows, level, max, legacyBase);
    const block = document.createElement('div');
    block.className = 'battle-loss-tier rebel-price-level';
    block.dataset.level = String(level);
    const title = document.createElement('strong');
    title.className = 'battle-damage-title';
    title.textContent = `第${level}级`;
    block.append(title);
    const rebel = saved.rebel && typeof saved.rebel === 'object' ? saved.rebel : {};
    for (const [key, name] of COST_KEYS) block.append(rebelPriceField('rebel', key, name, rebel[key]));
    if (level > 0) {
      const upgrade = saved.upgrade && typeof saved.upgrade === 'object' ? saved.upgrade : {};
      for (const [key, name] of COST_KEYS) block.append(rebelPriceField('upgrade', key, `升级${name}`, upgrade[key]));
    }
    root.append(block);
  }
  showRebelPricePage(root, Number.isFinite(keepPage) ? keepPage : 0);
}

function addRebelPriceLevel(root) {
  if (!root) return;
  const rows = readRebelPriceLevels(root);
  if (rows.length >= 11) return;
  root.dataset.page = String(Math.floor(rows.length / REBEL_PRICE_PAGE_SIZE));
  fillRebelPriceEditor(root, rows.length, rows);
  markRuleDirty();
}

function removeRebelPriceLevel(root) {
  if (!root) return;
  const rows = readRebelPriceLevels(root);
  if (rows.length <= 1) return;
  rows.pop();
  const pages = Math.max(1, Math.ceil(rows.length / REBEL_PRICE_PAGE_SIZE));
  root.dataset.page = String(Math.min(Number(root.dataset.page) || 0, pages - 1));
  fillRebelPriceEditor(root, rows.length - 1, rows);
  markRuleDirty();
}

function victoryCountdownCutoffText(ms) {
  const n = Math.round(Number(ms));
  if (!Number.isFinite(n) || n <= 0) return '不关闭';
  return `${Math.round(n / 60000)} 分钟`;
}

function raidDemolishFlags(source) {
  const rule = source && typeof source === 'object' ? source : {};
  const legacy = rule.raidDemolishBuildings === true;
  const known = (key) => rule[key] !== undefined && rule[key] !== null;
  const split = known('raidDemolishInnerBuildings') || known('raidDemolishOuterBuildings');
  return {
    inner: known('raidDemolishInnerBuildings') ? rule.raidDemolishInnerBuildings === true : !split && legacy,
    outer: known('raidDemolishOuterBuildings') ? rule.raidDemolishOuterBuildings === true : !split && legacy,
  };
}

function raidRuleSummary(rule) {
  const source = rule && typeof rule === 'object' ? rule : {};
  const money = source.raidMoneyPercent ?? source.raidPercent ?? 40;
  const food = source.raidFoodPercent ?? source.raidPercent ?? 40;
  const flags = raidDemolishFlags(source);
  const demolish = flags.inner && flags.outer
    ? '，拆除全部城内和城外建筑'
    : flags.inner
      ? '，拆除全部城内建筑'
      : flags.outer
        ? '，拆除全部城外建筑'
        : '';
  return `钱 ${money}%、粮 ${food}%${demolish}`;
}

function costSummary(cost) {
  if (!cost || typeof cost !== 'object') return '免费';
  const parts = COST_KEYS.filter(([key]) => Number(cost[key]) > 0).map(([key, name]) => `${name} ${Number(cost[key])}`);
  return parts.length ? parts.join(' / ') : '免费';
}

const PUBLICITY_PAY_KINDS = ['money', 'food', 'troops', 'honor', 'premium'];

/** 宣传只扣一种资源。旧规则若写了多项，打开时取第一项有数量的。 */
function publicityPayOf(cost) {
  const src = cost && typeof cost === 'object' ? cost : {};
  for (const key of PUBLICITY_PAY_KINDS) {
    const amount = Math.round(Number(src[key]) || 0);
    if (amount > 0) return { kind: key, amount: Math.max(0, Math.min(9999, amount)) };
  }
  return { kind: 'money', amount: 0 };
}

function publicityCostOf(kind, amount) {
  const pay = PUBLICITY_PAY_KINDS.includes(kind) ? kind : 'money';
  const cost = {};
  for (const key of PUBLICITY_PAY_KINDS) cost[key] = 0;
  cost[pay] = Math.max(0, Math.min(9999, Math.round(Number(amount) || 0)));
  return cost;
}

function schemeCooldownMsShown(row, daySeconds, fallbackMs) {
  const src = row && typeof row === 'object' ? row : {};
  if (src.cooldownMs !== undefined && src.cooldownMs !== null && src.cooldownMs !== '') {
    return Math.max(0, Math.min(219000000, Math.round(Number(src.cooldownMs) || 0)));
  }
  const dayMs = Math.max(1, Number(daySeconds) || 10) * 1000;
  if (src.cooldownDays !== undefined && src.cooldownDays !== null && src.cooldownDays !== '') {
    return Math.max(0, Math.min(219000000, Math.round(Number(src.cooldownDays) * dayMs)));
  }
  if (src.cooldownSeconds !== undefined && src.cooldownSeconds !== null && src.cooldownSeconds !== '') {
    return Math.max(0, Math.min(219000000, Math.round(Number(src.cooldownSeconds) * 1000)));
  }
  return Math.max(0, Math.min(219000000, Math.round(Number(fallbackMs) || 0)));
}

function publicityCooldownMsShown(scheme, daySeconds) {
  const row = scheme && scheme.publicity && typeof scheme.publicity === 'object' ? scheme.publicity : {};
  return schemeCooldownMsShown(row, daySeconds, 20000);
}

function publicityRuleText(scheme, daySeconds) {
  const row = scheme && scheme.publicity && typeof scheme.publicity === 'object' ? scheme.publicity : {};
  const pay = publicityPayOf(row.cost);
  const label = COST_KEYS.find(([key]) => key === pay.kind)?.[1] || '钱';
  const honor = row.honor !== undefined && row.honor !== null ? row.honor : 5;
  return `消耗 ${pay.amount > 0 ? `${label} ${pay.amount}` : '免费'}，冷却 ${publicityCooldownMsShown(scheme, daySeconds)} 毫秒，获得荣誉 ${honor}`;
}

function rebelPriceRuleSummary(max, levels, legacy) {
  const cap = Math.max(0, Math.round(Number(max) || 0));
  const rows = Array.isArray(levels) ? levels : [];
  const start = rows.length === cap + 1 && rows[0] && rows[0].rebel ? rows[0].rebel : legacy;
  return `最高 ${cap} 级，未提升 ${costSummary(start)}`;
}

/* 幕府计谋：后台五技能参数卡片（阻断 / 情报 / 盗窃 / 策反 / 放火） */
const SCHEME_ADMIN_SPEC = [
  {
    key: 'block',
    name: '阻断',
    badge: '每日消耗',
    note: '开启时支付一次，之后每进入新的一天再支付一次；资源不足自动关闭。冷却结束前不能再次开启。持续时间大于 0 时到点自动关闭；填 0 则没有持续时间，一直有效直到手动关闭或资源不足。',
    cooldownMs: 0,
    durationMs: 0,
  },
  {
    key: 'intel',
    name: '情报',
    badge: '侦查情报',
    note: '侦查目标城池；目标开启阻断则失败。结果立即弹出。冷却结束前不能再次使用。持续时间大于 0 时，成功后的这段时间情报保持生效；填 0 则没有持续时间。',
    cooldownMs: 20000,
    durationMs: 0,
  },
  {
    key: 'steal',
    name: '盗窃',
    badge: '按比例偷取',
    note: '按配置比例偷取目标城池当前钱或粮的一种；目标开启阻断则失败。成功后在结果弹窗中领取。',
    rate: true,
    percent: true,
    kinds: true,
    cooldownMs: 20000,
    durationMs: 0,
  },
  {
    key: 'incite',
    name: '策反',
    badge: '按配置数量',
    note: '成功后从目标城池转移兵力到自己；目标开启阻断则失败。成功或失败都会立即弹出结果，冷却结束前不能再次使用。',
    rate: true,
    amount: true,
    cooldownMs: 30000,
    durationMs: 0,
  },
  {
    key: 'fire',
    name: '放火',
    badge: '指定焚毁',
    note: '按玩家指定焚毁目标城池的一座已建成建筑；目标开启阻断则失败。结果立即弹出。冷却结束前不能再次使用。持续时间大于 0 时，成功后的这段时间放火保持生效；填 0 则没有持续时间。',
    rate: true,
    cooldownMs: 30000,
    durationMs: 0,
  },
];

function ruleSchemeBox() {
  return refs.ruleSchemeFields || null;
}

function ruleDayMilliseconds() {
  const seconds = refs.fDay ? Number(refs.fDay.value) : 0;
  return (Number.isFinite(seconds) && seconds > 0 ? seconds : 10) * 1000;
}

function formatRuleGameDays(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n < 0) return '';
  const days = n / ruleDayMilliseconds();
  if (days === 0) return '≈ 0 天';
  const rounded = Math.round(days * 100) / 100;
  const text = rounded.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  return `≈ ${text} 天`;
}

function msUnitNode(input) {
  let node = input.nextSibling;
  while (node) {
    if (node.nodeType === 1 && node.classList.contains('ms-day-hint')) {
      node = node.nextSibling;
      continue;
    }
    const text = node.textContent ? node.textContent.trim() : '';
    if (text) return /毫秒/.test(text) ? node : null;
    node = node.nextSibling;
  }
  return null;
}

function paintMsDayHint(input) {
  const unit = msUnitNode(input);
  if (!unit || !unit.parentNode) return;
  let hint = unit.nextSibling;
  while (hint && hint.nodeType === 3 && !hint.textContent.trim()) hint = hint.nextSibling;
  if (!hint || hint.nodeType !== 1 || !hint.classList.contains('ms-day-hint')) {
    hint = document.createElement('span');
    hint.className = 'ms-day-hint';
    unit.parentNode.insertBefore(hint, unit.nextSibling);
  }
  const raw = String(input.value ?? '').trim();
  hint.textContent = raw === '' ? '' : formatRuleGameDays(raw);
  input.dataset.msDaysBound = '1';
}

function paintMsDayHints(root) {
  const scope = root || document.getElementById('rulesForm');
  if (!scope) return;
  for (const input of scope.querySelectorAll('input[type="number"]')) {
    if (msUnitNode(input)) paintMsDayHint(input);
  }
}

function initSchemeConfigForm() {
  const box = ruleSchemeBox();
  if (!box || box.dataset.ready === '1') return;
  const publicity = box.querySelector('[data-scheme-card="publicity"]');
  box.innerHTML = SCHEME_ADMIN_SPEC.map((item) => {
    const costCells = COST_KEYS.map(
      ([key, label]) =>
        `<span class="cost-cell"><em>${label}</em><input type="number" min="0" max="9999" step="1" data-scheme="${item.key}" data-field="cost" data-cost="${key}" /></span>`,
    ).join('');
    const stats = [];
    if (item.cooldownMs != null) {
      stats.push(
        `<label class="scheme-admin-stat">冷却 <input type="number" min="0" max="219000000" step="1" data-scheme="${item.key}" data-field="cooldownMs" /> 毫秒</label>`,
      );
    }
    if (item.durationMs != null) {
      stats.push(
        `<label class="scheme-admin-stat">持续时间 <input type="number" min="0" max="219000000" step="1" value="0" data-scheme="${item.key}" data-field="durationMs" /> 毫秒</label>`,
      );
    }
    if (item.rate) {
      stats.push(
        `<label class="scheme-admin-stat">成功率 <input type="number" min="0" max="100" step="1" data-scheme="${item.key}" data-field="successRate" /> %</label>`,
      );
    }
    if (item.amount) {
      stats.push(
        `<label class="scheme-admin-stat">${item.key === 'incite' ? '策反兵数' : '偷取数量'} <input type="number" min="0" max="9999" step="1" data-scheme="${item.key}" data-field="amount" /></label>`,
      );
    }
    if (item.percent) {
      stats.push(
        `<label class="scheme-admin-stat">偷取比例 <input type="number" min="0" max="100" step="1" data-scheme="${item.key}" data-field="percent" /> %</label>`,
      );
    }
    const kinds = item.kinds
      ? `<div class="scheme-admin-kinds"><span>可偷种类</span><label><input type="checkbox" data-scheme="${item.key}" data-field="kinds" data-kind="money" /> 钱</label><label><input type="checkbox" data-scheme="${item.key}" data-field="kinds" data-kind="food" /> 粮</label></div>`
      : '';
    return `<div class="scheme-admin-card" data-scheme-card="${item.key}">
      <div class="scheme-admin-head"><strong>${item.name}</strong><span>${item.badge || ''}</span></div>
      <div class="cost-grid">${costCells}</div>
      ${stats.length ? `<div class="scheme-admin-stats">${stats.join('')}</div>` : ''}
      ${kinds}
      <p class="field-tip">${item.note}</p>
    </div>`;
  }).join('');
  if (publicity) box.appendChild(publicity);
  box.dataset.ready = '1';
  paintMsDayHints(box);
  paintSchemePager();
}

const SCHEME_PAGE_SIZE = 8;
let schemePage = 0;

function paintSchemePager() {
  const box = ruleSchemeBox();
  const pager = document.getElementById('ruleSchemePager');
  if (!box || !pager) return;
  const cards = [...box.querySelectorAll(':scope > .scheme-admin-card')];
  const pages = Math.max(1, Math.ceil(cards.length / SCHEME_PAGE_SIZE));
  if (schemePage < 0) schemePage = 0;
  if (schemePage > pages - 1) schemePage = pages - 1;
  cards.forEach((card, index) => {
    card.hidden = Math.floor(index / SCHEME_PAGE_SIZE) !== schemePage;
  });
  if (pages <= 1) {
    pager.hidden = true;
    pager.replaceChildren();
    return;
  }
  paintLevelPager(pager, schemePage, pages, '计谋');
}

bindLevelPager(document.getElementById('ruleSchemePager'), () => schemePage, (page) => {
  schemePage = page;
  paintSchemePager();
});

function fillSchemeConfig(scheme, daySeconds) {
  const src = scheme && typeof scheme === 'object' ? scheme : {};
  // 旧规则可能只存了冷却：成本 / 成功率等缺失项用规则模板的默认值兜底
  const fallback = (snapshot && snapshot.config && snapshot.config.draft && snapshot.config.draft.scheme) || {};
  const box = ruleSchemeBox();
  if (!box) return;
  for (const item of SCHEME_ADMIN_SPEC) {
    const card = box.querySelector(`[data-scheme-card="${item.key}"]`);
    if (!card) continue;
    const base = fallback[item.key] && typeof fallback[item.key] === 'object' ? fallback[item.key] : {};
    const conf = { ...base, ...(src[item.key] && typeof src[item.key] === 'object' ? src[item.key] : {}) };
    const baseCost = base.cost && typeof base.cost === 'object' ? base.cost : {};
    const cost = { ...baseCost, ...(conf.cost && typeof conf.cost === 'object' ? conf.cost : {}) };
    for (const [key] of COST_KEYS) {
      const input = card.querySelector(`[data-field="cost"][data-cost="${key}"]`);
      if (input) input.value = Number(cost[key]) || 0;
    }
    if (item.cooldownMs != null) {
      const input = card.querySelector('[data-field="cooldownMs"]');
      if (input) input.value = schemeCooldownMsShown(conf, daySeconds, item.cooldownMs);
    }
    if (item.durationMs != null) {
      const input = card.querySelector('[data-field="durationMs"]');
      const raw = conf.durationMs;
      const ms = raw === undefined || raw === null || raw === '' ? item.durationMs : Number(raw);
      if (input) input.value = Math.max(0, Math.min(219000000, Math.round(Number.isFinite(ms) ? ms : 0)));
    }
    if (item.rate) {
      const input = card.querySelector('[data-field="successRate"]');
      if (input) input.value = Number(conf.successRate) || 0;
    }
    if (item.amount) {
      const input = card.querySelector('[data-field="amount"]');
      if (input) input.value = Number(conf.amount) || 0;
    }
    if (item.percent) {
      const input = card.querySelector('[data-field="percent"]');
      if (input) input.value = Number(conf.percent) || 0;
    }
    if (item.kinds) {
      const allowed = Array.isArray(conf.kinds) ? conf.kinds : ['money', 'food'];
      for (const kind of ['money', 'food']) {
        const input = card.querySelector(`[data-field="kinds"][data-kind="${kind}"]`);
        if (input) input.checked = allowed.includes(kind);
      }
    }
  }
}

function readSchemeConfig() {
  const out = {};
  const box = ruleSchemeBox();
  for (const item of SCHEME_ADMIN_SPEC) {
    const card = box ? box.querySelector(`[data-scheme-card="${item.key}"]`) : null;
    const conf = {};
    const cost = {};
    if (card) {
      for (const [key] of COST_KEYS) {
        const input = card.querySelector(`[data-field="cost"][data-cost="${key}"]`);
        cost[key] = Number(input && input.value) || 0;
      }
      if (item.cooldownMs != null) {
        const input = card.querySelector('[data-field="cooldownMs"]');
        conf.cooldownMs = Math.max(0, Math.min(219000000, Math.round(Number(input && input.value) || 0)));
      }
      if (item.durationMs != null) {
        const input = card.querySelector('[data-field="durationMs"]');
        conf.durationMs = Math.max(0, Math.min(219000000, Math.round(Number(input && input.value) || 0)));
      }
      if (item.rate) {
        const input = card.querySelector('[data-field="successRate"]');
        conf.successRate = Number(input && input.value) || 0;
      }
      if (item.amount) {
        const input = card.querySelector('[data-field="amount"]');
        conf.amount = Number(input && input.value) || 0;
      }
      if (item.percent) {
        const input = card.querySelector('[data-field="percent"]');
        conf.percent = Number(input && input.value) || 0;
      }
      if (item.kinds) {
        conf.kinds = ['money', 'food'].filter((kind) => {
          const input = card.querySelector(`[data-field="kinds"][data-kind="${kind}"]`);
          return !!input && input.checked;
        });
      }
    }
    out[item.key] = { cost, ...conf };
  }
  return out;
}

initSchemeConfigForm();

/** 行军速度按毫秒显示。旧规则只有秒数时乘 1000。 */
function marchMsShown(rule) {
  const row = rule && typeof rule === 'object' ? rule : {};
  if (row.marchMsPerTile !== undefined && row.marchMsPerTile !== null && row.marchMsPerTile !== '') {
    return Math.max(1, Math.min(60000, Math.round(Number(row.marchMsPerTile) || 1000)));
  }
  if (row.marchSecondsPerTile !== undefined && row.marchSecondsPerTile !== null && row.marchSecondsPerTile !== '') {
    return Math.max(1, Math.min(60000, Math.round(Number(row.marchSecondsPerTile) * 1000)));
  }
  return 1000;
}

/** 城内速度。旧规则只有加成百分比时，按城外速度折成毫秒。 */
function marchInsideMsShown(rule) {
  const row = rule && typeof rule === 'object' ? rule : {};
  if (row.marchInsideMsPerTile !== undefined && row.marchInsideMsPerTile !== null && row.marchInsideMsPerTile !== '') {
    return Math.max(1, Math.min(60000, Math.round(Number(row.marchInsideMsPerTile) || 1000)));
  }
  const outside = marchMsShown(row);
  const bonus = Math.max(0, Math.min(300, Math.round(Number(row.ownCityMarchBonusPercent) || 0)));
  if (bonus > 0) return Math.max(1, Math.round(outside / (1 + bonus / 100)));
  return outside;
}

/** 折损速度按毫秒显示。旧规则只有秒数时乘 1000，避免把 1 秒填成 1 毫秒。 */
function battleLossMsShown(rule) {
  const row = rule && typeof rule === 'object' ? rule : {};
  if (row.battleLossMs !== undefined && row.battleLossMs !== null && row.battleLossMs !== '') {
    return Math.max(1, Math.min(60000, Math.round(Number(row.battleLossMs) || 1000)));
  }
  if (row.battleLossSeconds !== undefined && row.battleLossSeconds !== null && row.battleLossSeconds !== '') {
    return Math.max(1, Math.min(60000, Math.round(Number(row.battleLossSeconds) * 1000)));
  }
  return 1000;
}

const BATTLE_LOSS_TIER_CAP = 8;
const BATTLE_LOSS_PAGE_SIZE = 8;
let battleLossTierPage = 0;

function showBattleLossTierPage(page) {
  const rows = [...document.querySelectorAll('#battleLossTiers .battle-loss-tier')];
  const pages = Math.max(1, Math.ceil(rows.length / BATTLE_LOSS_PAGE_SIZE));
  battleLossTierPage = rows.length ? Math.max(0, Math.min(pages - 1, page)) : 0;
  rows.forEach((row, index) => {
    row.classList.toggle('is-off-page', Math.floor(index / BATTLE_LOSS_PAGE_SIZE) !== battleLossTierPage);
  });
  const pager = document.getElementById('battleLossTierPager');
  if (!pager) return;
  if (pages <= 1) {
    pager.hidden = true;
    pager.replaceChildren();
  } else {
    paintLevelPager(pager, battleLossTierPage, pages, '梯度');
  }
  const removeBtn = document.getElementById('battleLossTierRemove');
  if (removeBtn) removeBtn.hidden = rows.length <= 0;
}

function showBattleLossTier(index) {
  showBattleLossTierPage(Math.floor(Math.max(0, index) / BATTLE_LOSS_PAGE_SIZE));
}

function battleLossTiersOf(rule) {
  const list = Array.isArray(rule && rule.battleLossTiers) ? rule.battleLossTiers : [];
  const out = [];
  for (const row of list) {
    if (!row || typeof row !== 'object') continue;
    const troops = Math.max(0, Math.min(999999, Math.round(Number(row.troops) || 0)));
    const percent = Math.max(0, Math.min(900, Math.round(Number(row.percent) || 0)));
    const same = out.findIndex((item) => item.troops === troops);
    const next = { troops, percent };
    if (same >= 0) out[same] = next;
    else if (out.length < BATTLE_LOSS_TIER_CAP) out.push(next);
  }
  out.sort((a, b) => a.troops - b.troops);
  return out;
}

function battleLossSpeedText(rule) {
  const base = `${battleLossMsShown(rule)} 毫秒/人`;
  const tiers = battleLossTiersOf(rule);
  if (!tiers.length) return base;
  const extra = tiers.map((tier) => (
    `人数较多的一方超过 ${tier.troops} 人加速 ${tier.percent}%`
  )).join('，');
  return `${base}；${extra}`;
}

function renderBattleLossTiers(tiers, page) {
  const box = document.getElementById('battleLossTiers');
  if (!box) return;
  const list = Array.isArray(tiers) ? tiers : [];
  box.innerHTML = '';
  if (!list.length) {
    const empty = document.createElement('p');
    empty.className = 'battle-loss-empty';
    empty.textContent = '还没有梯度。';
    box.appendChild(empty);
    showBattleLossTierPage(0);
    return;
  }
  for (const [index, tier] of list.entries()) {
    const row = document.createElement('div');
    row.className = 'battle-loss-tier';
    row.dataset.tierIndex = String(index);
    const title = document.createElement('strong');
    title.className = 'battle-damage-title';
    title.textContent = `第${index + 1}梯度`;
    const fieldLine = (label, control, unitText) => {
      const line = document.createElement('label');
      line.className = 'battle-damage-field';
      const name = document.createElement('span');
      name.textContent = label;
      const unit = document.createElement('span');
      unit.className = 'unit';
      unit.textContent = unitText;
      line.append(name, control, unit);
      return line;
    };
    const troopsInput = document.createElement('input');
    troopsInput.type = 'number';
    troopsInput.min = '0';
    troopsInput.max = '999999';
    troopsInput.step = '1';
    troopsInput.value = tier.troops === undefined || tier.troops === null ? '' : String(tier.troops);
    troopsInput.dataset.tierField = 'troops';
    const percentInput = document.createElement('input');
    percentInput.type = 'number';
    percentInput.min = '0';
    percentInput.max = '900';
    percentInput.step = '1';
    percentInput.value = tier.percent === undefined || tier.percent === null ? '' : String(tier.percent);
    percentInput.dataset.tierField = 'percent';
    row.append(title, fieldLine('超过人数', troopsInput, '人'), fieldLine('加速', percentInput, '%'));
    box.appendChild(row);
  }
  showBattleLossTier(page === undefined ? battleLossTierPage * BATTLE_LOSS_PAGE_SIZE : page);
}

function readBattleLossTierInputs() {
  const box = document.getElementById('battleLossTiers');
  if (!box) return [];
  return [...box.querySelectorAll('.battle-loss-tier')].map((row) => ({
    troops: row.querySelector('[data-tier-field="troops"]')?.value ?? '',
    percent: row.querySelector('[data-tier-field="percent"]')?.value ?? '',
  }));
}

function readBattleLossTiers() {
  return battleLossTiersOf({ battleLossTiers: readBattleLossTierInputs() });
}

function addBattleLossTier() {
  const tiers = readBattleLossTierInputs();
  if (tiers.length >= BATTLE_LOSS_TIER_CAP) return;
  const lastTroops = Number(tiers.length ? tiers[tiers.length - 1].troops : NaN);
  tiers.push({
    troops: Number.isFinite(lastTroops) ? String(lastTroops + 10) : '10',
    percent: '20',
  });
  renderBattleLossTiers(tiers, tiers.length - 1);
  markRuleDirty();
}

function removeBattleLossTier(index) {
  const tiers = readBattleLossTierInputs();
  tiers.splice(index, 1);
  renderBattleLossTiers(tiers, Math.min(index, Math.max(0, tiers.length - 1)));
  markRuleDirty();
}

const BATTLE_DAMAGE_LEVEL_CAP = 8;
const BATTLE_DAMAGE_PAGE_SIZE = 8;
let battleDamageLevelPage = 0;

function showBattleDamageLevelPage(page) {
  const rows = [...document.querySelectorAll('#battleDamageLevels .battle-damage-level')];
  const pages = Math.max(1, Math.ceil(rows.length / BATTLE_DAMAGE_PAGE_SIZE));
  battleDamageLevelPage = rows.length ? Math.max(0, Math.min(pages - 1, page)) : 0;
  rows.forEach((row, index) => {
    row.classList.toggle('is-off-page', Math.floor(index / BATTLE_DAMAGE_PAGE_SIZE) !== battleDamageLevelPage);
  });
  const pager = document.getElementById('battleDamageLevelPager');
  if (!pager) return;
  if (pages <= 1) {
    pager.hidden = true;
    pager.replaceChildren();
  } else {
    paintLevelPager(pager, battleDamageLevelPage, pages, '梯度');
  }
  const removeBtn = document.getElementById('battleDamageLevelRemove');
  if (removeBtn) removeBtn.hidden = rows.length <= 0;
}

function showBattleDamageLevel(index) {
  showBattleDamageLevelPage(Math.floor(Math.max(0, index) / BATTLE_DAMAGE_PAGE_SIZE));
}

function damageLevelDecimal(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const rounded = Math.round(n * 100) / 100;
  if (rounded < min || rounded > max) return null;
  return rounded;
}

function battleDamageLevelsOf(rule) {
  const list = Array.isArray(rule && rule.battleDamageLevels) ? rule.battleDamageLevels : [];
  const out = [];
  for (const row of list) {
    if (!row || typeof row !== 'object') continue;
    const times = damageLevelDecimal(row.times, 0.01, 99);
    if (times === null) continue;
    const missing = row.multiplier === undefined || row.multiplier === null;
    const multiplier = missing ? times : (damageLevelDecimal(row.multiplier, 0, 99) ?? 0);
    if (out.length < BATTLE_DAMAGE_LEVEL_CAP) out.push({ times, multiplier });
  }
  return out;
}

function ratioToPercent(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  return String(Math.round(n * 100));
}

function percentToRatio(value) {
  if (value === '' || value === undefined || value === null) return value;
  const n = Number(value);
  if (!Number.isFinite(n)) return value;
  return Math.round(n) / 100;
}

function formatDamagePercent(ratio) {
  const n = Number(ratio);
  if (!Number.isFinite(n)) return '';
  return `${Math.round(n * 100)}%`;
}

function battleDamageText(rule) {
  const levels = battleDamageLevelsOf(rule);
  if (!levels.length) return '不加倍';
  return levels.map((level) => {
    const damage = level.multiplier > 0 ? `${formatDamagePercent(level.multiplier)} 伤害` : '不加倍';
    return `超过 ${formatDamagePercent(level.times)} 时，兵多的一方造成 ${damage}`;
  }).join('，');
}

function renderBattleDamageLevels(levels, page) {
  const box = document.getElementById('battleDamageLevels');
  if (!box) return;
  const list = Array.isArray(levels) ? levels : [];
  box.innerHTML = '';
  if (!list.length) {
    const empty = document.createElement('p');
    empty.className = 'battle-loss-empty';
    empty.textContent = '还没有伤害配置。';
    box.appendChild(empty);
    showBattleDamageLevelPage(0);
    return;
  }
  for (const [index, level] of list.entries()) {
    const row = document.createElement('div');
    row.className = 'battle-damage-level';
    row.dataset.damageIndex = String(index);
    const title = document.createElement('strong');
    title.className = 'battle-damage-title';
    title.textContent = `第${index + 1}梯度`;
    const fieldLine = (label, control) => {
      const line = document.createElement('label');
      line.className = 'battle-damage-field';
      const name = document.createElement('span');
      name.textContent = label;
      const unit = document.createElement('span');
      unit.className = 'unit';
      unit.textContent = '%';
      line.append(name, control, unit);
      return line;
    };
    const input = document.createElement('input');
    input.type = 'number';
    input.min = '1';
    input.max = '9900';
    input.step = '1';
    input.value = level.times === undefined || level.times === null ? '' : String(level.times);
    input.dataset.damageField = 'times';
    input.autocomplete = 'off';
    const damageInput = document.createElement('input');
    damageInput.type = 'number';
    damageInput.min = '0';
    damageInput.max = '9900';
    damageInput.step = '100';
    const damageValue = level.multiplier === undefined || level.multiplier === null ? level.times : level.multiplier;
    damageInput.value = damageValue === undefined || damageValue === null ? '' : String(damageValue);
    damageInput.dataset.damageField = 'multiplier';
    damageInput.autocomplete = 'off';
    row.append(title, fieldLine('超过倍数', input), fieldLine('伤害倍数', damageInput));
    box.appendChild(row);
  }
  showBattleDamageLevel(page === undefined ? battleDamageLevelPage * BATTLE_DAMAGE_PAGE_SIZE : page);
}

function readBattleDamageLevelInputs() {
  const box = document.getElementById('battleDamageLevels');
  if (!box) return [];
  return [...box.querySelectorAll('.battle-damage-level')].map((row) => ({
    times: row.querySelector('[data-damage-field="times"]')?.value ?? '',
    multiplier: row.querySelector('[data-damage-field="multiplier"]')?.value ?? '',
  }));
}

function damageMultiplierIssue() {
  const rows = readBattleDamageLevelInputs();
  for (let index = 0; index < rows.length; index += 1) {
    const raw = String(rows[index].multiplier ?? '').trim();
    if (!raw) continue;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || n > 9900 || Math.round(n) !== n || n % 100 !== 0) return index;
  }
  return -1;
}

function readBattleDamageLevels() {
  return battleDamageLevelsOf({
    battleDamageLevels: readBattleDamageLevelInputs().map((row) => ({
      times: percentToRatio(row.times),
      multiplier: percentToRatio(row.multiplier),
    })),
  });
}

function addBattleDamageLevel() {
  const levels = readBattleDamageLevelInputs();
  if (levels.length >= BATTLE_DAMAGE_LEVEL_CAP) return;
  const last = Number(levels.length ? levels[levels.length - 1].times : NaN);
  const times = Number.isFinite(last) ? last + 100 : 200;
  levels.push({ times: String(times), multiplier: '200' });
  renderBattleDamageLevels(levels, levels.length - 1);
  markRuleDirty();
}

function removeBattleDamageLevel(index) {
  const levels = readBattleDamageLevelInputs();
  if (!levels.length) return;
  const at = Number.isInteger(index) ? index : battleDamageLevelPage;
  if (at < 0 || at >= levels.length) return;
  levels.splice(at, 1);
  renderBattleDamageLevels(levels, Math.min(at, Math.max(0, levels.length - 1)));
  markRuleDirty();
}

const RECRUIT_PAY_UNIT = { money: '钱', food: '粮', troops: '兵', premium: '元宝', honor: '荣誉' };

/** 每人价格。旧规则还存着单位数量时，按价格 ÷ 数量折成每人价格。 */
function recruitPricePerPersonShown(rule) {
  const row = rule && typeof rule === 'object' ? rule : {};
  const price = row.recruitPrice === undefined || row.recruitPrice === null ? 1 : Number(row.recruitPrice);
  const stored = row.recruitAmount;
  if (stored === undefined || stored === null || stored === '') return Math.max(1, Math.round(price) || 1);
  const unit = Math.max(1, Math.round(Number(stored) || 1));
  return Math.max(1, Math.round(price / unit) || 1);
}

function paintRecruitPriceUnit() {
  const select = document.getElementById('fRecruitPayKind');
  const unit = document.getElementById('fRecruitPriceUnit');
  if (!select || !unit) return;
  unit.textContent = `${RECRUIT_PAY_UNIT[select.value] || '钱'}/人`;
}

/** 招兵时间按毫秒显示。旧规则只有游戏天数时，按这一天多少秒换算，避免把 1 天填成 1 毫秒。 */
function recruitCooldownMsOf(rule, dayLen) {
  const row = rule && typeof rule === 'object' ? rule : {};
  if (row.recruitCooldownMs !== undefined && row.recruitCooldownMs !== null && row.recruitCooldownMs !== '') {
    return Math.max(0, Math.min(219000000, Math.round(Number(row.recruitCooldownMs) || 0)));
  }
  const dayMs = Math.max(1, Number(dayLen) || 10) * 1000;
  if (row.recruitCooldownDays !== undefined && row.recruitCooldownDays !== null && row.recruitCooldownDays !== '') {
    return Math.max(0, Math.round(Number(row.recruitCooldownDays) * dayMs));
  }
  if (row.recruitCooldownSeconds !== undefined && row.recruitCooldownSeconds !== null && row.recruitCooldownSeconds !== '') {
    return Math.max(0, Math.round(Number(row.recruitCooldownSeconds) * 1000));
  }
  return 10000;
}

/** 运输冷却按毫秒显示。旧规则只有游戏天数时，按这一天多少秒换算，避免把 1 天填成 1 毫秒。 */
function transportCooldownMsShown(rule, dayLen) {
  const row = rule && typeof rule === 'object' ? rule : {};
  if (row.transportCooldownMs !== undefined && row.transportCooldownMs !== null && row.transportCooldownMs !== '') {
    return Math.max(0, Math.min(219000000, Math.round(Number(row.transportCooldownMs) || 0)));
  }
  const dayMs = Math.max(1, Number(dayLen) || 10) * 1000;
  if (row.transportCooldownDays !== undefined && row.transportCooldownDays !== null && row.transportCooldownDays !== '') {
    return Math.max(0, Math.round(Number(row.transportCooldownDays) * dayMs));
  }
  if (row.transportCooldownSeconds !== undefined && row.transportCooldownSeconds !== null && row.transportCooldownSeconds !== '') {
    return Math.max(0, Math.round(Number(row.transportCooldownSeconds) * 1000));
  }
  return 10000;
}

/** 规则表单的任意输入有变化：提示未保存，点「保存规则」写入这套规则 */
function markRuleDirty() {
  if (!refs.rulesStatus) return;
  refs.rulesStatus.className = 'status-line warn';
  refs.rulesStatus.textContent = '有未保存的修改，点「保存规则」写入这套规则。';
}

function defensePartTitle(title, note) {
  const row = document.createElement('p');
  row.className = 'defense-part-title';
  row.textContent = title;
  row.append(helpMark(note, true));
  return row;
}

function defenseField(label, key, max, value) {
  const line = document.createElement('label');
  line.className = 'battle-damage-field';
  const name = document.createElement('span');
  name.textContent = label;
  const input = document.createElement('input');
  input.type = 'number';
  input.min = '0';
  input.max = String(max);
  input.step = '1';
  input.dataset.key = key;
  input.value = String(Math.max(0, Math.round(Number(value) || 0)));
  line.append(name, input);
  return line;
}

function readDefenseLevels() {
  const root = el('fDefenseLevels');
  if (!root) return [];
  return [...root.querySelectorAll(':scope > [data-defense-page]')].map((row) => ({
    absorb: Math.max(0, Math.min(9999, readDefenseNumber(row.querySelector('[data-key="absorb"]')))),
    money: readDefenseNumber(row.querySelector('[data-key="money"]')),
    food: readDefenseNumber(row.querySelector('[data-key="food"]')),
    troops: readDefenseNumber(row.querySelector('[data-key="troops"]')),
    repairMoney: readDefenseNumber(row.querySelector('[data-key="repairMoney"]')),
    repairFood: readDefenseNumber(row.querySelector('[data-key="repairFood"]')),
    repairTroops: readDefenseNumber(row.querySelector('[data-key="repairTroops"]')),
  }));
}

function renderDefenseLevels(levels, page) {
  const root = el('fDefenseLevels');
  if (!root) return;
  const rows = (Array.isArray(levels) && levels.length ? levels : [{ absorb: 5, money: 100, food: 0, troops: 0 }]).slice(0, DEFENSE_LEVEL_CAP);
  root.replaceChildren();
  rows.forEach((row, index) => {
    const block = document.createElement('div');
    block.className = 'battle-loss-tier defense-level';
    block.dataset.defensePage = String(index + 1);
    const title = document.createElement('strong');
    title.className = 'battle-damage-title';
    title.textContent = `第${index + 1}级`;
    block.append(
      title,
      defenseField('防御力', 'absorb', 9999, row.absorb),
      defenseField('升级钱', 'money', 99999, row.money),
      defenseField('升级粮', 'food', 99999, row.food),
      defenseField('升级兵', 'troops', 99999, row.troops),
      defenseField('修复钱', 'repairMoney', 99999, row.repairMoney),
      defenseField('修复粮', 'repairFood', 99999, row.repairFood),
      defenseField('修复兵', 'repairTroops', 99999, row.repairTroops),
    );
    root.append(block);
  });
  showDefenseLevel(page == null ? 0 : page);
}

function addDefenseLevel() {
  const rows = readDefenseLevels();
  if (rows.length >= 10) return;
  rows.push({ absorb: 0, money: 0, food: 0, troops: 0, repairMoney: 0, repairFood: 0, repairTroops: 0 });
  renderDefenseLevels(rows, rows.length - 1);
  markRuleDirty();
}

function removeDefenseLevel() {
  const rows = readDefenseLevels();
  if (rows.length <= 1) return;
  rows.pop();
  renderDefenseLevels(rows, defensePage * DEFENSE_PAGE_SIZE);
  markRuleDirty();
}

function defenseRepairOf(row, shared) {
  const own = row && row.repairCost && typeof row.repairCost === 'object' ? row.repairCost : null;
  const repair = own || (shared && typeof shared === 'object' ? shared : null);
  if (!repair) return { repairMoney: 50, repairFood: 0, repairTroops: 0 };
  return {
    repairMoney: Math.max(0, Math.round(Number(repair.money) || 0)),
    repairFood: Math.max(0, Math.round(Number(repair.food) || 0)),
    repairTroops: Math.max(0, Math.round(Number(repair.troops) || 0)),
  };
}

function fillCityDefense(config) {
  const source = config && Array.isArray(config.levels) ? config.levels : [];
  const shared = config && config.repairCost && typeof config.repairCost === 'object' ? config.repairCost : null;
  const rows = source.length
    ? source.slice(0, 10).map((row) => {
      const cost = row && row.cost && typeof row.cost === 'object' ? row.cost : {};
      return {
        absorb: Math.max(0, Math.round(Number(row && row.absorb) || 0)),
        money: Math.max(0, Math.round(Number(cost.money) || 0)),
        food: Math.max(0, Math.round(Number(cost.food) || 0)),
        troops: Math.max(0, Math.round(Number(cost.troops) || 0)),
        ...defenseRepairOf(row, shared),
      };
    })
    : [{ absorb: 5, money: 100, food: 0, troops: 0, repairMoney: 50, repairFood: 0, repairTroops: 0 }];
  renderDefenseLevels(rows, 0);
}

function fillEstate(prefix, config, bonusKey, bonusFallback) {
  const row = config && typeof config === 'object' ? config : {};
  const plunder = row.plunder && typeof row.plunder === 'object' ? row.plunder : {};
  const money = prefix === 'fFarm' ? refs.fFarmBuildMoney : refs.fMarketBuildMoney;
  const defense = prefix === 'fFarm' ? refs.fFarmDefense : refs.fMarketDefense;
  const bonus = prefix === 'fFarm' ? refs.fFarmFoodBonus : refs.fMarketMoneyBonus;
  const repair = prefix === 'fFarm' ? refs.fFarmRepairMoney : refs.fMarketRepairMoney;
  const cooldown = prefix === 'fFarm' ? refs.fFarmRepairCooldown : refs.fMarketRepairCooldown;
  const plunderInput = prefix === 'fFarm' ? refs.fFarmPlunderFood : refs.fMarketPlunderMoney;
  money.value = row.buildMoney === undefined ? 100 : Math.max(0, Math.round(Number(row.buildMoney) || 0));
  defense.value = row.defense === undefined ? 10 : Math.max(0, Math.round(Number(row.defense) || 0));
  bonus.value = row[bonusKey] === undefined ? bonusFallback : Math.max(0, Math.round(Number(row[bonusKey]) || 0));
  repair.value = row.repairMoney === undefined ? 50 : Math.max(0, Math.round(Number(row.repairMoney) || 0));
  const wait = row.repairCooldownMs;
  cooldown.value = wait === undefined || wait === null ? 0 : Math.max(0, Math.round(Number(wait) || 0));
  const defaults = prefix === 'fFarm' ? 20 : 20;
  const stored = prefix === 'fFarm' ? plunder.food : plunder.money;
  plunderInput.value = stored === undefined ? defaults : Math.max(0, Math.round(Number(stored) || 0));
}

function readEstate(prefix, bonusKey) {
  const farm = prefix === 'fFarm';
  return {
    buildMoney: readDefenseNumber(farm ? refs.fFarmBuildMoney : refs.fMarketBuildMoney),
    defense: Math.max(0, Math.min(9999, readDefenseNumber(farm ? refs.fFarmDefense : refs.fMarketDefense))),
    [bonusKey]: Math.max(0, Math.min(500, Math.round(Number((farm ? refs.fFarmFoodBonus : refs.fMarketMoneyBonus).value) || 0))),
    repairMoney: readDefenseNumber(farm ? refs.fFarmRepairMoney : refs.fMarketRepairMoney),
    repairCooldownMs: Math.max(0, Math.min(219000000, Math.round(Number((farm ? refs.fFarmRepairCooldown : refs.fMarketRepairCooldown).value) || 0))),
    plunder: farm
      ? { money: 0, food: readDefenseNumber(refs.fFarmPlunderFood) }
      : { money: readDefenseNumber(refs.fMarketPlunderMoney), food: 0 },
  };
}

function fillFortress(config) {
  const fortress = config && typeof config === 'object' ? config : {};
  refs.fFortressBuildMoney.value = fortress.buildMoney === undefined ? 100 : Math.max(0, Math.round(Number(fortress.buildMoney) || 0));
  refs.fFortressAbsorb.value = fortress.absorb === undefined ? 10 : Math.max(0, Math.round(Number(fortress.absorb) || 0));
  refs.fFortressRepairMoney.value = fortress.repairMoney === undefined ? 50 : Math.max(0, Math.round(Number(fortress.repairMoney) || 0));
  const cooldown = fortress.repairCooldownMs;
  refs.fFortressRepairCooldown.value = cooldown === undefined || cooldown === null
    ? 6000
    : Math.max(0, Math.round(Number(cooldown) || 0));
}

function readDefenseNumber(input) {
  return Math.max(0, Math.min(99999, Math.round(Number(input && input.value) || 0)));
}

function defenseCostOf(money, food, troops) {
  return {
    money,
    food,
    troops,
    honor: 0,
    premium: 0,
  };
}

function readCityDefense() {
  const levels = readDefenseLevels().map((row, index) => ({
    level: index + 1,
    absorb: row.absorb,
    cost: defenseCostOf(row.money, row.food, row.troops),
    repairCost: defenseCostOf(row.repairMoney, row.repairFood, row.repairTroops),
  }));
  const fallback = {
    level: 1,
    absorb: 5,
    cost: defenseCostOf(100, 0, 0),
    repairCost: defenseCostOf(50, 0, 0),
  };
  const saved = levels.length ? levels : [fallback];
  return {
    levels: saved,
    repairCost: { ...saved[0].repairCost },
  };
}

function fillRulesValues(d) {
  refs.fCountdown.value = d.countdownSeconds;
  ruleRoundSeconds = Math.max(0, Number(d.roundSeconds) || 0);
  refs.fMoney.value = d.startMoney;
  refs.fFood.value = d.startFood;
  refs.fTroops.value = d.startTroops;
  refs.fHonor.value = d.startHonor;
  refs.fDay.value = d.daySeconds;
  refs.fMinMoney.value = d.minDailyMoney;
  refs.fMinFood.value = d.minDailyFood;
  refs.fTroopFood.value = d.troopFoodPerDay;
  const traitPercent = (value) => {
    if (value === undefined || value === null || value === '') return 1;
    const n = Math.round(Number(value));
    return Math.max(0, Math.min(100, Number.isFinite(n) ? n : 1));
  };
  refs.fTraitPolitics.value = traitPercent(d.traitPoliticsPercent);
  refs.fTraitCommerce.value = traitPercent(d.traitCommercePercent);
  refs.fTraitMilitary.value = traitPercent(d.traitMilitaryPercent);
  // 招兵配置：每人价格。旧规则若还存着单位数量，按价格 ÷ 数量折成每人价格。
  const recruitPayKind = ['money', 'food', 'troops', 'premium', 'honor'].includes(d.recruitPayKind)
    ? d.recruitPayKind
    : 'money';
  refs.fRecruitPayKind.value = recruitPayKind;
  refs.fRecruitPrice.value = recruitPricePerPersonShown(d);
  paintRecruitPriceUnit();
  const dayLen = Math.max(1, Number(d.daySeconds) || 10);
  refs.fRecruitCooldown.value = recruitCooldownMsOf(d, dayLen);
  refs.fTransportCooldown.value = transportCooldownMsShown(d, dayLen);
  refs.fCapitalMoveCooldown.value = Math.max(0, Math.min(219000000, Math.round(Number(d.capitalMoveCooldownMs ?? 10000) || 0)));
  refs.fBuildingLimit.value = d.buildingLimit;
  refs.fFamilyMax.value = d.familyMax === undefined || d.familyMax === null ? 12 : d.familyMax;
  refs.fCaptiveMax.value = d.captiveMax === undefined || d.captiveMax === null ? 12 : d.captiveMax;
  refs.fMaxBuilds.value = d.maxConcurrentBuilds;
  refs.fMarchSeconds.value = marchMsShown(d);
  refs.fMarchInsideMs.value = marchInsideMsShown(d);
  refs.fBattleSeconds.value = battleLossMsShown(d);
  renderBattleLossTiers(d.battleLossTiers);
  renderBattleDamageLevels((Array.isArray(d.battleDamageLevels) ? d.battleDamageLevels : []).map((level) => ({
    times: ratioToPercent(level && level.times),
    multiplier: !level || level.multiplier === undefined || level.multiplier === null
      ? undefined
      : ratioToPercent(level.multiplier),
  })));
  fillCityDefense(d.cityDefense);
  fillFortress(d.fortress);
  fillEstate('fFarm', d.farm, 'foodBonusPercent', 10);
  fillEstate('fMarket', d.market, 'moneyBonusPercent', 10);
  const scheme = d.scheme && typeof d.scheme === 'object' ? d.scheme : {};
  const publicityPay = publicityPayOf(scheme.publicity && scheme.publicity.cost);
  refs.fPublicityPayKind.value = publicityPay.kind;
  refs.fPublicityCostAmount.value = publicityPay.amount;
  refs.fCooldownPublicity.value = publicityCooldownMsShown(scheme, dayLen);
  refs.fPublicityHonor.value = scheme.publicity && scheme.publicity.honor !== undefined ? scheme.publicity.honor : 5;
  fillSchemeConfig(scheme, dayLen);
  fillCost(refs.fDepriveCost, d.depriveCost, d.depriveCostMoney);
  fillCost(refs.fDefyCost, d.defyCost, d.defyCostMoney);
  fillRebelPriceEditor(el('fRebelPriceLevels'), rebelPriceMaxOf(d.rebelPriceMax ?? 0), d.rebelPriceLevels, d.rebelCost);
  fillRebelPriceEditor(el('fCabinetRebelPriceLevels'), rebelPriceMaxOf(d.cabinetRebelPriceMax ?? 0), d.cabinetRebelPriceLevels, d.cabinetRebelCost || d.rebelCost);
  fillCost(refs.fEnfeoffReward, d.enfeoffReward);
  const raidMoney = d.raidMoneyPercent ?? d.raidPercent;
  const raidFood = d.raidFoodPercent ?? d.raidPercent;
  refs.fRaidMoneyPercent.value = raidMoney === undefined || raidMoney === null ? 40 : raidMoney;
  refs.fRaidFoodPercent.value = raidFood === undefined || raidFood === null ? 40 : raidFood;
  const raidDemolish = raidDemolishFlags(d);
  refs.fRaidDemolishInnerBuildings.checked = raidDemolish.inner;
  refs.fRaidDemolishOuterBuildings.checked = raidDemolish.outer;
  refs.fRaidHonorCost.value = d.raidHonorCost === undefined || d.raidHonorCost === null ? 10 : d.raidHonorCost;
  refs.fSeizeGarrisonSeconds.value = d.seizeGarrisonSeconds === undefined || d.seizeGarrisonSeconds === null ? 30 : d.seizeGarrisonSeconds;
  refs.fOccupationShieldDays.value = d.occupationShieldDays === undefined || d.occupationShieldDays === null ? 1 : d.occupationShieldDays;
  refs.fSettleCountdownMs.value = d.settleCountdownMs === undefined || d.settleCountdownMs === null ? 30000 : d.settleCountdownMs;
  refs.fVictoryCountdownCutoffMs.value = d.victoryCountdownCutoffMs === undefined || d.victoryCountdownCutoffMs === null
    ? 0
    : Math.max(0, Math.round(Number(d.victoryCountdownCutoffMs) / 60000));
  refs.fCabinetMax.value = d.cabinetMax === undefined || d.cabinetMax === null ? 3 : d.cabinetMax;
  refs.fCabinetApplyCooldownSeconds.value = d.cabinetApplyCooldownSeconds === undefined || d.cabinetApplyCooldownSeconds === null
    ? 30
    : d.cabinetApplyCooldownSeconds;
  refs.fVassalDecisionSeconds.value = d.vassalDecisionSeconds === undefined || d.vassalDecisionSeconds === null
    ? 15
    : d.vassalDecisionSeconds;
  refs.fConscriptMarchSeconds.value = d.conscriptMarchSeconds === undefined || d.conscriptMarchSeconds === null
    ? 60
    : d.conscriptMarchSeconds;
  refs.fConscriptCooldownSeconds.value = d.conscriptCooldownSeconds === undefined || d.conscriptCooldownSeconds === null
    ? 30
    : d.conscriptCooldownSeconds;
  refs.fReliefRejectSeconds.value = d.reliefRejectSeconds === undefined || d.reliefRejectSeconds === null
    ? 30
    : d.reliefRejectSeconds;
  refs.fReliefDispatchSeconds.value = d.reliefDispatchSeconds === undefined || d.reliefDispatchSeconds === null
    ? 30
    : d.reliefDispatchSeconds;
  refs.fAidRejectSeconds.value = d.aidRejectSeconds === undefined || d.aidRejectSeconds === null
    ? 30
    : d.aidRejectSeconds;
  refs.fAidDispatchSeconds.value = d.aidDispatchSeconds === undefined || d.aidDispatchSeconds === null
    ? 30
    : d.aidDispatchSeconds;
  refs.fVassalRequestCooldownSeconds.value = d.vassalRequestCooldownSeconds === undefined || d.vassalRequestCooldownSeconds === null
    ? 30
    : d.vassalRequestCooldownSeconds;
  fillCost(refs.fNpcMarryCost, d.npcMarryCost);
  fillCost(refs.fNpcDivorceCost, d.npcDivorceCost);
  fillCost(refs.fNpcBreedCost, d.npcBreedCost);
  refs.fNpcBreedDays.value = d.npcBreedDays === undefined || d.npcBreedDays === null ? 3 : d.npcBreedDays;
  refs.fNpcGrowthDays.value = d.npcGrowthDays === undefined || d.npcGrowthDays === null ? 5 : d.npcGrowthDays;
  refs.fNpcBreedLimit.value = d.npcBreedLimit === undefined || d.npcBreedLimit === null ? 1 : d.npcBreedLimit;
  fillCost(refs.fNpcDrawCost, d.npcDrawCost);
  rememberRuleTrade(d);
  ruleVictoryMode = d.victoryMode || 'honor';
  ruleVictoryHonor = Math.max(1, Number(d.victoryHonor) || 100);
  // 附庸税率范围：钱 / 粮 两个税种各自回填；旧规则只有单一区间时两边都用它
  const legacyMin = d.vassalTaxMin;
  const legacyMax = d.vassalTaxMax;
  const taxRange = (minSrc, maxSrc) => {
    const min = Math.max(0, Math.min(100, Number(minSrc) || 0));
    const maxRaw = Number(maxSrc);
    return { min, max: Math.max(min, Math.min(100, Number.isFinite(maxRaw) ? maxRaw : 100)) };
  };
  const moneyTax = taxRange(d.vassalTaxMoneyMin ?? legacyMin, d.vassalTaxMoneyMax ?? legacyMax);
  const foodTax = taxRange(d.vassalTaxFoodMin ?? legacyMin, d.vassalTaxFoodMax ?? legacyMax);
  refs.fVassalTaxMoneyMin.value = moneyTax.min;
  refs.fVassalTaxMoneyMax.value = moneyTax.max;
  refs.fVassalTaxFoodMin.value = foodTax.min;
  refs.fVassalTaxFoodMax.value = foodTax.max;
  ruleNeutralCityDraft = normalizeNeutralCityDraft(d.neutralCity);
  renderRuleNeutralCity();
  ruleIncomeDecayPercent = ruleDecayPercentOf(d);
  ruleIncomeDecayFrom = ruleDecayFromOf(d);
  renderRuleIncomeDecay();
  const bots = d.bots && typeof d.bots === 'object' ? d.bots : {};
  if (el('ruleBotFillEmpty')) el('ruleBotFillEmpty').checked = bots.fillEmpty === true;
  if (el('ruleBotCount')) {
    el('ruleBotCount').value = String(Math.max(0, Math.min(12, Math.round(Number(bots.count) || 0))));
  }
  fillRuleBotSchemeOptions(bots.schemeId || 'default');
  paintMsDayHints();
}

let ruleBotSchemeToken = 0;

function syncRuleBotFields() {
  const on = el('ruleBotFillEmpty')?.checked === true;
  const readonly = ruleFormMode === 'view';
  const count = el('ruleBotCount');
  const scheme = el('ruleBotScheme');
  if (count) count.disabled = readonly || !on;
  if (scheme) scheme.disabled = readonly || !on;
}

async function fillRuleBotSchemeOptions(selected) {
  const select = el('ruleBotScheme');
  if (!select) return;
  const token = ++ruleBotSchemeToken;
  let schemes = [{ id: 'default', name: '默认方案' }];
  try {
    const data = await api('/bots');
    if (Array.isArray(data.schemes) && data.schemes.length) schemes = data.schemes;
  } catch {
    schemes = [{ id: 'default', name: '默认方案' }];
  }
  if (token !== ruleBotSchemeToken) return;
  const id = String(selected || 'default');
  select.replaceChildren();
  const known = new Set();
  for (const scheme of schemes) {
    if (!scheme || !scheme.id || known.has(scheme.id)) continue;
    const option = document.createElement('option');
    option.value = scheme.id;
    option.textContent = scheme.name || scheme.id;
    select.append(option);
    known.add(scheme.id);
  }
  if (!known.has(id)) {
    const option = document.createElement('option');
    option.value = id;
    option.textContent = `方案 ${id}`;
    select.append(option);
  }
  select.value = id;
  syncRuleBotFields();
}

function fillRulesForm(state) {
  const d = state.config.draft;
  fillRulesValues(d);
  fillRuleMapConfig(state);
  renderRuleBuildings(state.buildingDefaults || state.buildings || []);
  formInited = true;
}

/* 游戏规则里的地图与城池等级默认值：地图决定等级，规则决定每级兵数和建筑 */
let ruleLevelMapId = '';
let ruleLevelDraft = [];
let ruleIncomeDecayPercent = 0;
let ruleIncomeDecayFrom = 4;
let ruleMapCityCount = 0;
let ruleNeutralCityDraft = { plans: [] };
let neutralPlanEditingId = '';
let neutralPlanSeq = 0;
let neutralPlanPage = 0;
const NEUTRAL_PLAN_PAGE_SIZE = 3;
const NEUTRAL_TROOP_TYPES = [
  ['infantry', '步兵'],
  ['archer', '弓兵'],
  ['cavalry', '骑兵'],
];
// 「单局时长 / 胜利条件 / 荣誉目标」已从规则表单移除，保存规则时沿用草稿里的原值，避免提交 undefined
let ruleRoundSeconds = 0;
let ruleVictoryMode = 'honor';
let ruleVictoryHonor = 100;
// 客户端已不打开交易。表单不再编辑交易类型和交付时长，保存时沿用读入的原值。
const RULE_TRADE_KIND_KEYS = ['money', 'food', 'troops', 'honor', 'premium', 'captive'];
let ruleTradeKinds = { money: true, food: true, troops: true, honor: true, premium: true, captive: true };
let ruleTradeDeliveryMs = 10000;

function rememberRuleTrade(d) {
  const src = d && typeof d === 'object' ? d : {};
  const trade = src.tradeKinds && typeof src.tradeKinds === 'object' ? src.tradeKinds : {};
  const next = {};
  for (const key of RULE_TRADE_KIND_KEYS) next[key] = trade[key] !== false;
  ruleTradeKinds = next;
  const raw = src.tradeDeliveryMs;
  const ms = raw === undefined || raw === null || raw === '' ? 10000 : Math.round(Number(raw));
  ruleTradeDeliveryMs = Number.isFinite(ms) ? Math.max(0, Math.min(219000000, ms)) : 10000;
}

/** 读取规则里的每档衰减百分比；旧规则的逐档数组取第一档作为每档百分比 */
function ruleDecayPercentOf(fixed) {
  const src = fixed && typeof fixed === 'object' ? fixed : {};
  const legacy = Array.isArray(src.cityIncomeDecay) ? src.cityIncomeDecay[0] : undefined;
  const value = Number(src.cityDecayPercent ?? legacy);
  return Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
}

/** 从第几座城开始衰减。旧规则没有这项时默认第 4 座：主城和前两座副城不衰减 */
function ruleDecayFromOf(fixed) {
  const src = fixed && typeof fixed === 'object' ? fixed : {};
  const value = Number(src.cityDecayFrom);
  if (!Number.isFinite(value)) return 4;
  return Math.max(2, Math.min(99, Math.floor(value)));
}

// 副城收益系数预览：起点之前的城始终 100%，起点及之后的城共用一档，每多一座再加一档
function ruleDecayPreviewText() {
  const percent = ruleIncomeDecayPercent;
  const from = ruleIncomeDecayFrom;
  const freeVassals = Math.max(0, from - 2);
  const exempt = freeVassals
    ? `主城和前 ${freeVassals} 座副城始终 100%`
    : '主城始终 100%';
  if (!percent) {
    const maxCities = ruleMapCityCount ? `（地图共 ${ruleMapCityCount} 座城）` : '';
    return `不衰减：所有城池都按 100% 产出${maxCities}。衰减起点为第 ${from} 座。`;
  }
  const last = ruleMapCityCount ? Math.min(ruleMapCityCount, from + 2) : from + 2;
  const rows = [];
  for (let total = from; total <= Math.max(from, last); total += 1) {
    const steps = Math.max(0, total - from + 1);
    const decay = Math.min(100, steps * percent);
    rows.push(`持有 ${total} 座时第 ${from} 座起衰减 ${decay}%`);
  }
  const tail = ruleMapCityCount && ruleMapCityCount > last ? ` …（地图共 ${ruleMapCityCount} 座）` : '';
  return `从第 ${from} 座城开始衰减，${exempt}。每多 1 座再 +${percent}%。${rows.join('，')}${tail}`;
}

/** 卡片里的输入框是固定 DOM，这里只同步数值和下面的预览文案 */
function renderRuleIncomeDecay() {
  if (refs.fCityDecay) {
    refs.fCityDecay.value = String(Math.max(0, Math.min(100, Number(ruleIncomeDecayPercent) || 0)));
  }
  if (refs.fCityDecayFrom) {
    refs.fCityDecayFrom.value = String(Math.max(2, Math.min(99, Math.floor(Number(ruleIncomeDecayFrom) || 4))));
  }
  if (refs.ruleIncomeDecayStatus) refs.ruleIncomeDecayStatus.textContent = ruleDecayPreviewText();
}

function readRuleIncomeDecay() {
  if (!refs.fCityDecay) return ruleIncomeDecayPercent;
  return Math.max(0, Math.min(100, Number(refs.fCityDecay.value) || 0));
}

function readRuleDecayFrom() {
  if (!refs.fCityDecayFrom) return ruleIncomeDecayFrom;
  const raw = refs.fCityDecayFrom.value;
  if (raw === '' || raw === null || raw === undefined) return 4;
  const value = Math.floor(Number(raw));
  if (!Number.isFinite(value)) return 4;
  return Math.max(2, Math.min(99, value));
}

function syncRuleIncomeDecayPreview() {
  ruleIncomeDecayPercent = readRuleIncomeDecay();
  ruleIncomeDecayFrom = readRuleDecayFrom();
  if (refs.ruleIncomeDecayStatus) refs.ruleIncomeDecayStatus.textContent = ruleDecayPreviewText();
}

if (refs.fCityDecay) refs.fCityDecay.addEventListener('input', syncRuleIncomeDecayPreview);
if (refs.fCityDecayFrom) refs.fCityDecayFrom.addEventListener('input', syncRuleIncomeDecayPreview);

function normalizeNeutralBuildingsDraft(list) {
  const buildings = [];
  for (const entry of Array.isArray(list) ? list : []) {
    const id = String(entry && typeof entry === 'object' ? entry.id : entry || '');
    if (!id || buildings.some((row) => row.id === id)) continue;
    const count = Math.max(1, Math.min(99, Math.floor(Number(entry && entry.count) || 1)));
    buildings.push({ id, count });
  }
  return buildings;
}

function emptyNeutralUnits() {
  return { infantry: 0, archer: 0, cavalry: 0 };
}

function normalizeNeutralUnitsDraft(row) {
  const src = row && typeof row === 'object' ? row : {};
  const units = emptyNeutralUnits();
  if (src.units && typeof src.units === 'object') {
    for (const [id] of NEUTRAL_TROOP_TYPES) {
      units[id] = Math.max(0, Math.min(9999, Math.floor(Number(src.units[id]) || 0)));
    }
    return units;
  }
  const type = NEUTRAL_TROOP_TYPES.some(([id]) => id === src.troopType) ? src.troopType : 'infantry';
  units[type] = Math.max(0, Math.min(9999, Math.floor(Number(src.troops) || 0)));
  return units;
}

function legacyNeutralPlansDraft(src) {
  const troopIds = new Set(NEUTRAL_TROOP_TYPES.map(([id]) => id));
  if (src.mode === 'random') {
    const type = Array.isArray(src.randomTroopTypes)
      ? src.randomTroopTypes.find((id) => troopIds.has(id))
      : '';
    const units = emptyNeutralUnits();
    units[type || 'infantry'] = Math.max(0, Math.min(9999, Math.floor(Number(src.randomTroopCount) || 0)));
    return [{
      buildings: (Array.isArray(src.randomBuildings) ? src.randomBuildings : [])
        .map((id) => ({ id: String(id || ''), count: 1 })),
      units,
    }];
  }
  if (src.troops != null || Array.isArray(src.buildings) || src.mode === 'fixed') {
    const units = emptyNeutralUnits();
    units.infantry = Math.max(0, Math.min(9999, Math.floor(Number(src.troops) || 0)));
    return [{ buildings: src.buildings, units }];
  }
  return null;
}

function nextNeutralPlanId() {
  neutralPlanSeq += 1;
  return `plan-${Date.now().toString(36)}-${neutralPlanSeq}`;
}

function normalizeNeutralCityDraft(seed) {
  const src = seed && typeof seed === 'object' ? seed : {};
  const raw = Array.isArray(src.plans) ? src.plans : (legacyNeutralPlansDraft(src) || []);
  const used = new Set();
  const plans = [];
  for (const entry of raw.slice(0, 20)) {
    const row = entry && typeof entry === 'object' ? entry : {};
    let id = String(row.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
    if (!id || used.has(id)) id = nextNeutralPlanId();
    used.add(id);
    plans.push({
      id,
      buildings: normalizeNeutralBuildingsDraft(row.buildings),
      units: normalizeNeutralUnitsDraft(row),
    });
  }
  return { plans };
}

function neutralPlanSummary(plan, defs) {
  const units = plan.units || emptyNeutralUnits();
  const troops = NEUTRAL_TROOP_TYPES
    .filter(([id]) => Number(units[id]) > 0)
    .map(([id, name]) => `${name} ${units[id]}`);
  const names = (plan.buildings || []).map((row) => {
    const def = defs.find((item) => item.id === row.id);
    const name = def ? def.name : row.id;
    return `${name}×${row.count}`;
  });
  const troopText = troops.length ? troops.join('、') : '无守军';
  const buildings = names.length ? names.join('、') : '无建筑';
  return `${troopText} · ${buildings}`;
}

function readRuleNeutralCity() {
  return normalizeNeutralCityDraft(ruleNeutralCityDraft);
}

function renderRuleNeutralCity() {
  const list = refs.ruleNeutralCity;
  if (!list) return;
  list.innerHTML = '';
  const defs = cityLevelBuildingDefs();
  const rowData = normalizeNeutralCityDraft(ruleNeutralCityDraft);
  ruleNeutralCityDraft = rowData;
  if (!rowData.plans.some((plan) => plan.id === neutralPlanEditingId)) neutralPlanEditingId = '';

  const card = document.createElement('div');
  card.className = 'level-card level-neutral';
  const head = document.createElement('div');
  head.className = 'level-card-head';
  const title = document.createElement('strong');
  title.textContent = '无主 1 级城';
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'btn ghost small';
  add.textContent = '增加方案';
  add.addEventListener('click', () => {
    const plan = {
      id: nextNeutralPlanId(),
      buildings: [],
      units: emptyNeutralUnits(),
    };
    rowData.plans.push(plan);
    neutralPlanEditingId = plan.id;
    neutralPlanPage = Math.floor((rowData.plans.length - 1) / NEUTRAL_PLAN_PAGE_SIZE);
    ruleNeutralCityDraft = rowData;
    renderRuleNeutralCity();
  });
  head.append(title, add);
  card.append(head);

  const planPages = Math.max(1, Math.ceil(rowData.plans.length / NEUTRAL_PLAN_PAGE_SIZE));
  if (neutralPlanPage > planPages - 1) neutralPlanPage = planPages - 1;
  if (neutralPlanPage < 0) neutralPlanPage = 0;
  const planStart = neutralPlanPage * NEUTRAL_PLAN_PAGE_SIZE;
  const visiblePlans = rowData.plans.slice(planStart, planStart + NEUTRAL_PLAN_PAGE_SIZE);

  const plans = document.createElement('div');
  plans.className = 'neutral-plan-list';
  visiblePlans.forEach((plan, offset) => {
    const index = planStart + offset;
    const cell = document.createElement('div');
    cell.className = `neutral-plan-cell${plan.id === neutralPlanEditingId ? ' is-editing' : ''}`;
    const label = document.createElement('span');
    label.className = 'neutral-plan-name';
    label.textContent = `方案 ${index + 1} · ${neutralPlanSummary(plan, defs)}`;
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'btn ghost small';
    edit.textContent = plan.id === neutralPlanEditingId ? '收起' : '编辑';
    edit.addEventListener('click', () => {
      neutralPlanEditingId = neutralPlanEditingId === plan.id ? '' : plan.id;
      renderRuleNeutralCity();
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn ghost small';
    remove.textContent = '删除';
    remove.addEventListener('click', () => {
      rowData.plans = rowData.plans.filter((row) => row.id !== plan.id);
      if (neutralPlanEditingId === plan.id) neutralPlanEditingId = '';
      ruleNeutralCityDraft = rowData;
      renderRuleNeutralCity();
    });
    cell.append(label, edit, remove);
    plans.append(cell);
  });
  card.append(plans);

  const editing = visiblePlans.find((plan) => plan.id === neutralPlanEditingId);
  if (editing) appendNeutralPlanEditor(card, editing, defs);

  const pager = document.createElement('div');
  pager.className = 'neutral-plan-pager';
  if (rowData.plans.length > NEUTRAL_PLAN_PAGE_SIZE) {
    paintLevelPager(pager, neutralPlanPage, planPages, '方案');
    pager.addEventListener('click', (event) => {
      const button = event.target.closest('[data-page-step]');
      if (!button || button.disabled) return;
      const nextPage = neutralPlanPage + Number(button.dataset.pageStep);
      neutralPlanPage = Math.max(0, Math.min(planPages - 1, nextPage));
      const shown = rowData.plans.slice(
        neutralPlanPage * NEUTRAL_PLAN_PAGE_SIZE,
        neutralPlanPage * NEUTRAL_PLAN_PAGE_SIZE + NEUTRAL_PLAN_PAGE_SIZE,
      );
      if (!shown.some((plan) => plan.id === neutralPlanEditingId)) neutralPlanEditingId = '';
      renderRuleNeutralCity();
    });
  } else {
    pager.hidden = true;
  }
  card.append(pager);

  list.append(card);
  paintMapLevelPager();
}

/** 标题在上、数量在下。填 0 表示不选。 */
function appendCountCards(list, rows) {
  list.classList.add('level-pick-grid');
  for (const row of rows) {
    const max = row.max;
    const card = document.createElement('label');
    card.className = 'level-pick-card';
    const title = document.createElement('strong');
    title.textContent = row.title;
    const input = document.createElement('input');
    input.type = 'number';
    input.min = '0';
    input.max = String(max);
    input.step = '1';
    input.value = String(Math.max(0, Math.min(max, Math.floor(Number(row.value) || 0))));
    input.setAttribute('aria-label', row.title);
    const paint = () => {
      const value = Math.max(0, Math.min(max, Math.floor(Number(input.value) || 0)));
      card.classList.toggle('is-on', value > 0);
      row.onInput(value);
    };
    input.addEventListener('input', paint);
    paint();
    card.append(title, input);
    list.append(card);
  }
}

function appendNeutralPlanEditor(card, plan, defs) {
  const editor = document.createElement('div');
  editor.className = 'neutral-plan-editor';

  const troopHead = document.createElement('div');
  troopHead.className = 'level-buildings-title';
  troopHead.textContent = '部队兵种';
  editor.append(troopHead);
  const troopList = document.createElement('div');
  troopList.className = 'level-buildings';
  appendCountCards(troopList, NEUTRAL_TROOP_TYPES.map(([id, name]) => ({
    title: name,
    value: plan.units[id],
    max: 9999,
    onInput(value) {
      plan.units[id] = value;
    },
  })));
  editor.append(troopList);

  const buildingHead = document.createElement('div');
  buildingHead.className = 'level-buildings-title';
  buildingHead.textContent = '初始建筑';
  editor.append(buildingHead);

  const buildingList = document.createElement('div');
  buildingList.className = 'level-buildings';
  appendCountCards(buildingList, defs.map((def) => {
    const existing = plan.buildings.find((row) => row.id === def.id) || null;
    return {
      title: def.name || def.id,
      value: existing ? existing.count : 0,
      max: 99,
      onInput(value) {
        if (value <= 0) {
          plan.buildings = plan.buildings.filter((row) => row.id !== def.id);
          return;
        }
        const entry = plan.buildings.find((row) => row.id === def.id);
        if (entry) entry.count = value;
        else plan.buildings.push({ id: def.id, count: value });
      },
    };
  }));
  if (!defs.length) {
    const empty = document.createElement('span');
    empty.className = 'level-empty';
    empty.textContent = '建筑配置暂不可用';
    buildingList.append(empty);
  }
  editor.append(buildingList);
  card.append(editor);
}

function normalizeRuleLevelDraft(map, seeds) {
  const seedRows = Array.isArray(seeds) ? seeds : [];
  const cities = Array.isArray(map && map.cities) ? map.cities : [];
  // 规则只配置地图上实际出现的固定等级；不再从地图 levels 数量或规则数量生成等级。
  let levels = [...new Set(cities.map((city) => Math.max(1, Math.min(10, Number(city && city.level) || 1))))]
    .sort((a, b) => a - b);
  if (!levels.length) {
    levels = [...new Set((Array.isArray(map && map.levels) ? map.levels : [])
      .map((item) => Number(item && item.level) || 0)
      .filter((level) => level >= 1 && level <= 10))]
      .sort((a, b) => a - b);
  }
  if (!levels.length) levels = [1];
  return levels.map((level) => {
    const seed = seedRows.find((item) => Number(item.level) === level);
    const units = levelUnitsDraft(seed, level);
    return {
      level,
      units,
      troops: units.infantry + units.archer + units.cavalry,
      buildings: seed
        ? (Array.isArray(seed.buildings) ? seed.buildings : [])
          .filter((b) => b && b.id && Number(b.count) > 0)
          .map((b) => ({ id: String(b.id), count: Math.max(1, Number(b.count) || 1) }))
        : [],
    };
  });
}

function levelUnitsDraft(seed, level) {
  const units = { infantry: 0, archer: 0, cavalry: 0 };
  if (seed && seed.units && typeof seed.units === 'object') {
    for (const [id] of NEUTRAL_TROOP_TYPES) {
      units[id] = Math.max(0, Math.min(9999, Math.floor(Number(seed.units[id]) || 0)));
    }
    return units;
  }
  const troops = seed
    ? Math.max(0, Math.min(9999, Number(seed.troops) || 0))
    : (level === 1 ? Math.max(0, Number(refs.fTroops?.value) || 0) : 0);
  units.infantry = troops;
  return units;
}

function renderRuleMapOptions(state, mapId) {
  const el = refs.ruleMapSelect;
  if (!el) return;
  const maps = stateMapEntries(state);
  el.innerHTML = '';
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = '请选择地图';
  el.append(placeholder);
  for (const map of maps) {
    const option = document.createElement('option');
    option.value = map.id;
    option.textContent = mapBriefText(map);
    el.append(option);
  }
  const wanted = mapId || el.value || '';
  el.value = maps.some((map) => map.id === wanted) ? wanted : '';
}

function readRuleCityLevels() {
  return ruleLevelDraft.map((row) => {
    const units = levelUnitsDraft(row, row.level);
    return {
      level: row.level,
      units,
      troops: units.infantry + units.archer + units.cavalry,
      buildings: row.buildings.map((b) => ({ id: b.id, count: Math.max(1, Math.min(99, Math.floor(Number(b.count) || 1))) })),
    };
  });
}

function removeRuleCityLevel(level) {
  if (level <= 1) return;
  ruleLevelDraft = ruleLevelDraft.filter((row) => row.level !== level);
  renderRuleCityLevels();
}

function addRuleCityLevel() {
  if (ruleLevelDraft.length >= 10) return toast('最多 10 级城池', 'error');
  let next = 1;
  while (ruleLevelDraft.some((row) => row.level === next)) next += 1;
  if (next > 10) return toast('最多 10 级城池', 'error');
  ruleLevelDraft.push({ level: next, count: 0, units: { infantry: 0, archer: 0, cavalry: 0 }, troops: 0, buildings: [] });
  ruleLevelDraft.sort((a, b) => a.level - b.level);
  renderRuleCityLevels();
}

function renderRuleCityLevels() {
  const list = refs.ruleCityLevels;
  if (!list) return;
  list.innerHTML = '';
  if (!ruleLevelMapId) {
    const empty = document.createElement('p');
    empty.className = 'level-empty';
    empty.textContent = '先选择地图；等级卡会按地图上实际设置的城池等级生成。';
    list.append(empty);
    paintMapLevelPager();
    return;
  }
  if (!ruleLevelDraft.length) {
    const empty = document.createElement('p');
    empty.className = 'level-empty';
    empty.textContent = '当前地图还没有设置任何城池等级，请先到「地图创建」页给城池设置等级。';
    list.append(empty);
    paintMapLevelPager();
    return;
  }
  const defs = cityLevelBuildingDefs();
  for (const rowData of ruleLevelDraft) {
    const card = document.createElement('div');
    card.className = `level-card${rowData.level === 1 ? ' level-one' : ''}`;

    const head = document.createElement('div');
    head.className = 'level-card-head';
    const title = document.createElement('strong');
    title.textContent = `${rowData.level} 级`;
    const badge = document.createElement('span');
    badge.className = `level-badge${rowData.level === 1 ? ' assignable' : ''}`;
    badge.textContent = rowData.level === 1 ? '参与玩家分配' : '固定中立城';
    head.append(title, badge);
    card.append(head);

    if (!rowData.units) rowData.units = levelUnitsDraft(rowData, rowData.level);
    const troopList = document.createElement('div');
    troopList.className = 'level-buildings';
    appendCountCards(troopList, NEUTRAL_TROOP_TYPES.map(([id, name]) => ({
      title: name,
      value: rowData.units[id],
      max: 9999,
      onInput(value) {
        rowData.units[id] = value;
        rowData.troops = NEUTRAL_TROOP_TYPES.reduce((sum, [type]) => sum + (Number(rowData.units[type]) || 0), 0);
      },
    })));
    card.append(troopList);

    const buildingHead = document.createElement('div');
    buildingHead.className = 'level-buildings-title';
    buildingHead.textContent = '可持有建筑';
    card.append(buildingHead);

    const buildingList = document.createElement('div');
    buildingList.className = 'level-buildings';
    appendCountCards(buildingList, defs.map((def) => {
      const existing = rowData.buildings.find((b) => b.id === def.id) || null;
      return {
        title: def.name || def.id,
        value: existing ? existing.count : 0,
        max: 99,
        onInput(value) {
          if (value <= 0) {
            rowData.buildings = rowData.buildings.filter((b) => b.id !== def.id);
            return;
          }
          const entry = rowData.buildings.find((b) => b.id === def.id);
          if (entry) entry.count = value;
          else rowData.buildings.push({ id: def.id, count: value });
        },
      };
    }));
    if (!defs.length) {
      const empty = document.createElement('span');
      empty.className = 'level-empty';
      empty.textContent = '建筑配置暂不可用';
      buildingList.append(empty);
    }
    card.append(buildingList);
    list.append(card);
  }
  if (refs.ruleCityLevelsStatus && ruleMapCityCount) {
    const levelsText = ruleLevelDraft.map((row) => `${row.level}级`).join('、');
    refs.ruleCityLevelsStatus.textContent =
      `地图共 ${ruleMapCityCount} 座城，实际等级：${levelsText || '无'}；每座城的等级和位置在地图中固定，本局只随机分配 1 级城。`;
  }
  paintMapLevelPager();
}

const MAP_LEVEL_PAGE_SIZE = 8;
let mapLevelPage = 0;

function paintMapLevelPager() {
  const pager = document.getElementById('ruleMapPager');
  if (!pager) return;
  const cards = [
    ...document.querySelectorAll('#ruleCityLevels > .level-card'),
    ...document.querySelectorAll('#ruleNeutralCity > .level-card'),
  ];
  const pages = Math.max(1, Math.ceil(cards.length / MAP_LEVEL_PAGE_SIZE));
  if (mapLevelPage < 0) mapLevelPage = 0;
  if (mapLevelPage > pages - 1) mapLevelPage = pages - 1;
  cards.forEach((card, index) => {
    card.hidden = Math.floor(index / MAP_LEVEL_PAGE_SIZE) !== mapLevelPage;
  });
  if (pages <= 1) {
    pager.hidden = true;
    pager.replaceChildren();
    return;
  }
  paintLevelPager(pager, mapLevelPage, pages, '城池');
}

bindLevelPager(document.getElementById('ruleMapPager'), () => mapLevelPage, (page) => {
  mapLevelPage = page;
  paintMapLevelPager();
});

async function loadRuleCityLevels(mapId, seeds = [], decay = null) {
  if (decay !== null && decay !== undefined) {
    const value = Number(decay);
    ruleIncomeDecayPercent = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  }
  ruleLevelMapId = String(mapId || '');
  if (!ruleLevelMapId) {
    ruleLevelDraft = [];
    ruleMapCityCount = 0;
    renderRuleCityLevels();
    renderRuleIncomeDecay();
    return;
  }
  if (refs.ruleCityLevelsStatus) refs.ruleCityLevelsStatus.textContent = '正在读取地图城池等级…';
  const data = await api(`/maps/${encodeURIComponent(ruleLevelMapId)}`);
  const map = data.map || data;
  ruleLevelDraft = normalizeRuleLevelDraft(map, seeds);
  ruleMapCityCount = Array.isArray(map.cities) ? map.cities.length : 0;
  renderRuleCityLevels();
  renderRuleIncomeDecay();
}

function fillRuleMapConfig(state) {
  const roomConfig = state.roomConfig || {};
  const mapId = roomConfig.mapId || '';
  renderRuleMapOptions(state, mapId);
  const fixed = roomConfig.fixed && typeof roomConfig.fixed === 'object' ? roomConfig.fixed : {};
  if (fixed.neutralCity) {
    ruleNeutralCityDraft = normalizeNeutralCityDraft(fixed.neutralCity);
    renderRuleNeutralCity();
  }
  const decay = ruleDecayPercentOf(fixed);
  loadRuleCityLevels(mapId, roomConfig.cityLevels || [], decay).catch((e) => {
    if (refs.ruleCityLevelsStatus) refs.ruleCityLevelsStatus.textContent = `读取地图等级失败：${e.message}`;
  });
}

/* 「单局时长 / 胜利条件 / 荣誉目标」已从规则表单移除，仍保留在规则数据里并由服务端使用 */
function victoryText(cfgView) {
  const mode = cfgView.victoryMode;
  if (mode === 'survival') return '一方独存（消灭其他势力）';
  if (mode === 'timeout') return `时间结算（${cfgView.roundSeconds > 0 ? `${cfgView.roundSeconds} 秒后` : '单局时长未设，暂不生效'}荣誉最高者胜）`;
  if (mode === 'blood') return '血战到底（不自动结束，房主或后台重置房间）';
  return `荣誉达标（先到 ${cfgView.victoryHonor}）`;
}

function readRulesForm() {
  const taxRange = (minInput, maxInput) => {
    const min = Math.max(0, Math.min(100, Number(minInput.value) || 0));
    const maxRaw = Number(maxInput.value);
    return { min, max: Math.max(min, Math.min(100, Number.isFinite(maxRaw) ? maxRaw : 100)) };
  };
  const moneyTax = taxRange(refs.fVassalTaxMoneyMin, refs.fVassalTaxMoneyMax);
  const foodTax = taxRange(refs.fVassalTaxFoodMin, refs.fVassalTaxFoodMax);
  const marchMs = Math.max(1, Math.min(60000, Math.round(Number(refs.fMarchSeconds.value) || 1000)));
  const marchInsideMs = Math.max(1, Math.min(60000, Math.round(Number(refs.fMarchInsideMs.value) || marchMs)));
  const scheme = readSchemeConfig();
  if (!scheme.publicity || typeof scheme.publicity !== 'object') scheme.publicity = {};
  scheme.publicity.cost = publicityCostOf(refs.fPublicityPayKind && refs.fPublicityPayKind.value, refs.fPublicityCostAmount && refs.fPublicityCostAmount.value);
  scheme.publicity.cooldownMs = Math.max(0, Math.min(219000000, Math.round(Number(refs.fCooldownPublicity && refs.fCooldownPublicity.value) || 0)));
  scheme.publicity.honor = Math.max(0, Math.min(9999, Math.round(Number(refs.fPublicityHonor && refs.fPublicityHonor.value) || 0)));
  return {
    countdownSeconds: Number(refs.fCountdown.value),
    roundSeconds: ruleRoundSeconds,
    startMoney: Number(refs.fMoney.value),
    startFood: Number(refs.fFood.value),
    startTroops: Number(refs.fTroops.value),
    startHonor: Number(refs.fHonor.value),
    daySeconds: Number(refs.fDay.value),
    minDailyMoney: Number(refs.fMinMoney.value),
    minDailyFood: Number(refs.fMinFood.value),
    troopFoodPerDay: Number(refs.fTroopFood.value),
    traitPoliticsPercent: Math.max(0, Math.min(100, Math.round(Number(refs.fTraitPolitics.value) || 0))),
    traitCommercePercent: Math.max(0, Math.min(100, Math.round(Number(refs.fTraitCommerce.value) || 0))),
    traitMilitaryPercent: Math.max(0, Math.min(100, Math.round(Number(refs.fTraitMilitary.value) || 0))),
    recruitPayKind: refs.fRecruitPayKind.value,
    recruitPrice: Math.max(1, Math.round(Number(refs.fRecruitPrice.value) || 1)),
    recruitCooldownMs: Math.max(0, Math.min(219000000, Math.round(Number(refs.fRecruitCooldown.value) || 0))),
    transportCooldownMs: Math.max(0, Math.min(219000000, Math.round(Number(refs.fTransportCooldown.value) || 0))),
    capitalMoveCooldownMs: Math.max(0, Math.min(219000000, Math.round(Number(refs.fCapitalMoveCooldown.value) || 0))),
    tradeDeliveryMs: ruleTradeDeliveryMs,
    buildingLimit: Number(refs.fBuildingLimit.value),
    familyMax: Math.max(1, Math.min(99, Math.round(Number(refs.fFamilyMax.value) || 12))),
    captiveMax: Math.max(0, Math.min(99, Math.round(Number(refs.fCaptiveMax.value) || 0))),
    maxConcurrentBuilds: Number(refs.fMaxBuilds.value),
    marchMsPerTile: marchMs,
    marchInsideMsPerTile: marchInsideMs,
    ownCityMarchBonusPercent: 0,
    battleLossMs: Math.max(1, Math.min(60000, Math.round(Number(refs.fBattleSeconds.value) || 1000))),
    battleLossTiers: readBattleLossTiers(),
    battleDamageLevels: readBattleDamageLevels(),
    cityDefense: readCityDefense(),
    fortress: {
      buildMoney: readDefenseNumber(refs.fFortressBuildMoney),
      absorb: Math.max(0, Math.min(9999, readDefenseNumber(refs.fFortressAbsorb))),
      repairMoney: readDefenseNumber(refs.fFortressRepairMoney),
      repairCooldownMs: Math.max(0, Math.min(219000000, Math.round(Number(refs.fFortressRepairCooldown && refs.fFortressRepairCooldown.value) || 0))),
    },
    farm: readEstate('fFarm', 'foodBonusPercent'),
    market: readEstate('fMarket', 'moneyBonusPercent'),
    scheme,
    depriveCost: readCost(refs.fDepriveCost),
    defyCost: readCost(refs.fDefyCost),
    rebelPriceMax: Math.max(0, readRebelPriceLevels(el('fRebelPriceLevels')).length - 1),
    cabinetRebelPriceMax: Math.max(0, readRebelPriceLevels(el('fCabinetRebelPriceLevels')).length - 1),
    ...rebelPricePayload(el('fRebelPriceLevels'), 'rebelCost', 'rebelPriceLevels'),
    ...rebelPricePayload(el('fCabinetRebelPriceLevels'), 'cabinetRebelCost', 'cabinetRebelPriceLevels'),
    enfeoffReward: readCost(refs.fEnfeoffReward),
    raidMoneyPercent: Math.max(0, Math.min(100, Math.round(Number(refs.fRaidMoneyPercent.value) || 0))),
    raidFoodPercent: Math.max(0, Math.min(100, Math.round(Number(refs.fRaidFoodPercent.value) || 0))),
    raidPercent: Math.max(0, Math.min(100, Math.round(Number(refs.fRaidMoneyPercent.value) || 0))),
    raidDemolishInnerBuildings: refs.fRaidDemolishInnerBuildings.checked === true,
    raidDemolishOuterBuildings: refs.fRaidDemolishOuterBuildings.checked === true,
    raidDemolishBuildings: refs.fRaidDemolishInnerBuildings.checked === true
      && refs.fRaidDemolishOuterBuildings.checked === true,
    raidHonorCost: Math.max(0, Math.min(9999, Math.round(Number(refs.fRaidHonorCost.value) || 0))),
    seizeGarrisonSeconds: Math.max(1, Math.min(600, Math.round(Number(refs.fSeizeGarrisonSeconds.value) || 30))),
    occupationShieldDays: Math.max(0, Math.min(30, Math.round(Number(refs.fOccupationShieldDays.value) || 0))),
    bots: {
      fillEmpty: el('ruleBotFillEmpty') ? el('ruleBotFillEmpty').checked === true : false,
      count: Math.max(0, Math.min(12, Math.round(Number(el('ruleBotCount') && el('ruleBotCount').value) || 0))),
      schemeId: String((el('ruleBotScheme') && el('ruleBotScheme').value) || 'default'),
    },
    settleCountdownMs: (() => {
      const raw = refs.fSettleCountdownMs.value;
      if (raw === '' || raw === null || raw === undefined) return 30000;
      const n = Math.round(Number(raw));
      if (!Number.isFinite(n)) return 30000;
      return Math.max(0, Math.min(600000, n));
    })(),
    victoryCountdownCutoffMs: (() => {
      const raw = refs.fVictoryCountdownCutoffMs.value;
      if (raw === '' || raw === null || raw === undefined) return 0;
      const minutes = Math.round(Number(raw));
      if (!Number.isFinite(minutes)) return 0;
      return Math.max(0, Math.min(604800000, minutes * 60000));
    })(),
    cabinetMax: Math.max(0, Math.min(99, Math.round(Number(refs.fCabinetMax.value) || 0))),
    cabinetApplyCooldownSeconds: Math.max(0, Math.min(600, Math.round(Number(refs.fCabinetApplyCooldownSeconds.value) || 0))),
    vassalDecisionSeconds: Math.max(1, Math.min(600, Math.round(Number(refs.fVassalDecisionSeconds.value) || 15))),
    conscriptMarchSeconds: Math.max(1, Math.min(600, Math.round(Number(refs.fConscriptMarchSeconds.value) || 60))),
    conscriptCooldownSeconds: Math.max(0, Math.min(600, Math.round(Number(refs.fConscriptCooldownSeconds.value) || 0))),
    reliefRejectSeconds: Math.max(1, Math.min(600, Math.round(Number(refs.fReliefRejectSeconds.value) || 30))),
    reliefDispatchSeconds: Math.max(1, Math.min(600, Math.round(Number(refs.fReliefDispatchSeconds.value) || 30))),
    aidRejectSeconds: Math.max(1, Math.min(600, Math.round(Number(refs.fAidRejectSeconds.value) || 30))),
    aidDispatchSeconds: Math.max(1, Math.min(600, Math.round(Number(refs.fAidDispatchSeconds.value) || 30))),
    vassalRequestCooldownSeconds: Math.max(0, Math.min(600, Math.round(Number(refs.fVassalRequestCooldownSeconds.value) || 0))),
    npcMarryCost: readCost(refs.fNpcMarryCost),
    npcDivorceCost: readCost(refs.fNpcDivorceCost),
    npcBreedCost: readCost(refs.fNpcBreedCost),
    npcBreedDays: Math.max(1, Math.min(30, Math.round(Number(refs.fNpcBreedDays.value) || 3))),
    npcGrowthDays: Math.max(1, Math.min(30, Math.round(Number(refs.fNpcGrowthDays.value) || 5))),
    npcBreedLimit: Math.max(0, Math.min(99, Math.round(Number(refs.fNpcBreedLimit.value) || 0))),
    npcDrawCost: readCost(refs.fNpcDrawCost),
    tradeKinds: { ...ruleTradeKinds },
    victoryMode: ruleVictoryMode,
    victoryHonor: ruleVictoryHonor,
    vassalTaxMoneyMin: moneyTax.min,
    vassalTaxMoneyMax: moneyTax.max,
    vassalTaxFoodMin: foodTax.min,
    vassalTaxFoodMax: foodTax.max,
    neutralCity: readRuleNeutralCity(),
    cityDecayPercent: readRuleIncomeDecay(),
    cityDecayFrom: readRuleDecayFrom(),
  };
}

function setDirtyFlag(dirty) {
  if (refs.dirtyPill) refs.dirtyPill.hidden = ruleFormMode === 'view' ? true : !dirty;
}

function renderRuleSets(state) {
  if (!refs.ruleSetsList) return;
  refs.ruleSetsList.innerHTML = '';
  const rules = Array.isArray(state.ruleSets) ? state.ruleSets : [];
  if (!rules.length) {
    const empty = document.createElement('div');
    empty.className = 'order-empty';
    empty.textContent = '还没有已保存的规则配置。点「创建新规则」开始配置。';
    refs.ruleSetsList.append(empty);
    return;
  }
  for (const rule of rules) {
    const card = document.createElement('div');
    card.className = `rule-card${rule.id === editingRuleId ? ' editing' : ''}`;
    const name = document.createElement('strong');
    name.className = 'rule-card-name';
    name.textContent = rule.hiddenFromPlayers ? `${rule.name}（对玩家不可见）` : rule.name;
    const actions = document.createElement('div');
    actions.className = 'order-actions';
    const view = document.createElement('button');
    view.className = 'btn warn small';
    view.type = 'button';
    view.textContent = '查看';
    view.addEventListener('click', () => showRuleView(rule));
    const edit = document.createElement('button');
    edit.className = 'btn small';
    edit.type = 'button';
    edit.textContent = '编辑';
    edit.addEventListener('click', () => {
      showRuleEdit(rule).catch((err) => {
        if (refs.rulesStatus) {
          refs.rulesStatus.className = 'status-line warn';
          refs.rulesStatus.textContent = err.message;
        }
        toast(err.message, 'error');
      });
    });
    const copy = document.createElement('button');
    copy.className = 'btn ghost small';
    copy.type = 'button';
    copy.textContent = '复制';
    copy.addEventListener('click', () => copyRuleSet(rule).catch((e) => toast(e.message, 'error')));
    const exp = document.createElement('button');
    exp.className = 'btn ghost small';
    exp.type = 'button';
    exp.textContent = '导出规则';
    exp.addEventListener('click', () => exportRuleSet(rule));
    const del = document.createElement('button');
    del.className = 'btn danger small';
    del.type = 'button';
    del.textContent = '删除';
    del.addEventListener('click', () => deleteRuleSet(rule));
    actions.append(view, edit, copy, exp, del);
    card.append(name, actions);
    refs.ruleSetsList.append(card);
  }
  // 名称一行放不下（换行）时，缩小字号
  requestAnimationFrame(() => {
    for (const el of refs.ruleSetsList.querySelectorAll('.rule-card-name')) {
      el.classList.toggle('long', el.scrollHeight > 21);
    }
  });
}

function setRuleSetEditUI() {
  if (!refs.saveRuleSetBtn) return;
  const editing = !!editingRuleId;
  const readonly = ruleFormMode === 'view';
  refs.saveRuleSetBtn.textContent = editing ? '保存修改' : '保存规则';
  refs.saveRuleSetBtn.hidden = readonly;
  if (refs.cancelRuleSetBtn) refs.cancelRuleSetBtn.hidden = readonly || !editing;
  if (refs.ruleEditTitle) {
    refs.ruleEditTitle.textContent = readonly ? '查看规则' : editing ? '编辑规则' : '创建新规则';
  }
}

/** 按表单模式切换只读列表 / 编辑表单；view 模式下全部只读，不显示保存与模板操作 */
function applyRuleFormMode() {
  const readonly = ruleFormMode === 'view';
  if (refs.ruleViewPanel) refs.ruleViewPanel.hidden = !readonly;
  if (refs.rulesForm) refs.rulesForm.hidden = readonly;
  const ruleEntryNavEl = document.getElementById('ruleEntryNav');
  if (ruleEntryNavEl) ruleEntryNavEl.hidden = readonly;
  if (refs.rulesForm) {
    refs.rulesForm.querySelectorAll('input, select, textarea').forEach((c) => { c.disabled = readonly; });
  }
  syncRuleBotFields();
  if (refs.ruleHiddenFromPlayers) refs.ruleHiddenFromPlayers.disabled = readonly;
  if (refs.dirtyPill) refs.dirtyPill.hidden = readonly;
  if (refs.ruleEditHint) {
    refs.ruleEditHint.textContent = readonly
      ? '只读展示该规则的各项配置，不能修改；如需调整请返回列表点「编辑」。'
      : ruleFormMode === 'edit'
        ? '修改后点「保存修改」覆盖原规则；已有房间使用创建时的快照，不受后续修改影响。'
        : '配置完成后保存，生成一份独立规则；已有房间使用创建时的快照，不受后续修改影响。';
    if (refs.ruleEditHelp) refs.ruleEditHelp.setAttribute('aria-label', refs.ruleEditHint.textContent);
  }
  setRuleSetEditUI();
}

function releaseRuleLock() {
  const id = ruleLockId;
  ruleLockId = '';
  if (id) releaseEditLockQuiet('rule', id);
}

function exitRuleSetEdit() {
  releaseRuleLock();
  editingRuleId = null;
  ruleFormMode = 'create';
  if (refs.ruleSetNameInput) refs.ruleSetNameInput.value = '';
  if (refs.ruleHiddenFromPlayers) refs.ruleHiddenFromPlayers.checked = false;
  setRuleSetEditUI();
}

function showRuleList() {
  rulesViewMode = 'list';
  switchView('rules');
  exitRuleSetEdit();
  if (snapshot) renderRuleSets(snapshot);
}

function loadRuleSetForm(rule) {
  // rule 为已保存规则则回填编辑；为 null 时按模板草稿新建
  if (rule) {
    editingRuleId = rule.id;
    const fixed = rule.fixed && typeof rule.fixed === 'object' ? rule.fixed : {};
    refs.ruleSetNameInput.value = rule.name || '';
    if (refs.ruleHiddenFromPlayers) refs.ruleHiddenFromPlayers.checked = rule.hiddenFromPlayers === true;
    fillRulesValues(fixed);
    renderRuleBuildings(rule.buildings && rule.buildings.length ? rule.buildings : (snapshot.buildingDefaults || []));
    renderRuleMapOptions(snapshot, rule.mapId || '');
    loadRuleCityLevels(rule.mapId || '', rule.cityLevels || [], ruleDecayPercentOf(fixed))
      .then(() => applyRuleFormMode())
      .catch((e) => {
        if (refs.ruleCityLevelsStatus) refs.ruleCityLevelsStatus.textContent = `读取地图等级失败：${e.message}`;
      });
    renderMatchSettings(snapshot, rule.match || (snapshot && snapshot.matchSettings) || {});
  } else {
    editingRuleId = null;
    refs.ruleSetNameInput.value = '';
    if (refs.ruleHiddenFromPlayers) refs.ruleHiddenFromPlayers.checked = false;
    if (snapshot) {
      fillRulesForm(snapshot);
      renderMatchSettings(snapshot, snapshot.matchSettings || {});
    }
    // 创建新规则不沿用当前草稿里的结算货币，招兵配置默认用钱
    if (refs.fRecruitPayKind) refs.fRecruitPayKind.value = 'money';
  }
  setRuleSetEditUI();
}

async function showRuleEdit(rule) {
  if (rule && rule.id) {
    await acquireEditLock('rule', rule.id);
    if (ruleLockId && ruleLockId !== rule.id) releaseEditLockQuiet('rule', ruleLockId);
    ruleLockId = rule.id;
  } else {
    releaseRuleLock();
  }
  ruleFormMode = rule ? 'edit' : 'create';
  rulesViewMode = 'edit';
  switchView('ruleEdit');
  showRuleEntry('map');
  loadRuleSetForm(rule || null);
  applyRuleFormMode();
  if (refs.rulesStatus) {
    refs.rulesStatus.className = 'status-line';
    refs.rulesStatus.textContent = rule
      ? `正在编辑规则「${rule.name}」：修改后点「保存修改」覆盖原规则；已创建的房间仍使用创建时的快照，不受影响。`
      : '新建规则：配置完成后点「保存规则」生成新规则。';
  }
}

function showRuleView(rule) {
  releaseRuleLock();
  ruleFormMode = 'view';
  rulesViewMode = 'view';
  editingRuleId = null;
  switchView('ruleEdit');
  renderRuleView(rule);
  applyRuleFormMode();
  if (refs.rulesStatus) {
    refs.rulesStatus.className = 'status-line';
    refs.rulesStatus.textContent = `查看规则「${rule.name}」：只读展示各项配置，不能修改。`;
  }
}

function isUnitBarracks(id) {
  return id === 'barracks' || id === 'archerBarracks' || id === 'cavalryBarracks';
}

function renderRuleView(rule) {
  const body = refs.ruleViewBody;
  if (!body) return;
  body.innerHTML = '';
  const d = rule.fixed && typeof rule.fixed === 'object' ? rule.fixed : {};
  const scheme = d.scheme && typeof d.scheme === 'object' ? d.scheme : {};
  const maps = Array.isArray(snapshot && snapshot.maps) ? snapshot.maps : [];
  const map = maps.find((m) => m.id === rule.mapId) || null;
  const levelDefs = cityLevelBuildingDefs();
  const match = rule.match && typeof rule.match === 'object' ? rule.match : {};

  const sections = [];
  const sec = (title, rows) => { if (rows.length) sections.push({ title, rows }); };
  const buildingText = (buildings) => (buildings || [])
    .map((b) => {
      const def = levelDefs.find((x) => x.id === b.id);
      return `${def ? def.name : b.id}×${b.count}`;
    })
    .filter(Boolean)
    .join('、');

  sec('基础设置', [
    ['规则名称', rule.name || '—'],
    ['游戏地图', rule.mapLabel || (map ? mapBriefText(map) : '未选择')],
    ['开局倒计时', `${d.countdownSeconds ?? '—'} 秒`],
    ['单局时长', Number(d.roundSeconds) > 0 ? `${d.roundSeconds} 秒` : '不限时'],
  ]);

  sec('初始资源', [
    ['开局资源', `钱 ${d.startMoney ?? 0} / 粮 ${d.startFood ?? 0} / 兵 ${d.startTroops ?? 0} / 荣誉 ${d.startHonor ?? 0}`],
    ['产出周期', `${d.daySeconds ?? '—'} 秒 / 天`],
    ['每日最低系统产出', `钱 ${d.minDailyMoney ?? 0} / 粮 ${d.minDailyFood ?? 0}`],
    ['每兵每日粮耗', Number(d.troopFoodPerDay) > 0 ? `${d.troopFoodPerDay} 粮 / 兵 / 天` : '不消耗'],
    ['人物属性每点', `政治 ${d.traitPoliticsPercent ?? 1}% · 商业 ${d.traitCommercePercent ?? 1}% · 军事 ${d.traitMilitaryPercent ?? 1}%`],
  ]);

  sec('建筑与行军', [
    ['建筑上限', Number(d.buildingLimit) > 0 ? `${d.buildingLimit} 座/人` : '不限'],
    ['家族上限', `${d.familyMax ?? 12} 人`],
    ['俘虏上限', Number(d.captiveMax) > 0 ? `${d.captiveMax} 人` : (d.captiveMax === 0 ? '不能俘虏' : '12 人')],
    ['最大施工量', `${d.maxConcurrentBuilds ?? '—'} 座/人`],
    ['移动速度', `城外 ${marchMsShown(d)} / 城内 ${marchInsideMsShown(d)} 毫秒/格`],
    ['折损速度', battleLossSpeedText(d)],
    ['伤害配置', battleDamageText(d)],
  ]);

  const defense = d.cityDefense && typeof d.cityDefense === 'object' ? d.cityDefense : {};
  const defenseLevels = Array.isArray(defense.levels) ? defense.levels : [];
  const sharedRepair = defense.repairCost && typeof defense.repairCost === 'object' ? defense.repairCost : {};
  sec('城防', defenseLevels.map((row) => {
    const cost = row && row.cost && typeof row.cost === 'object' ? row.cost : {};
    const repair = row && row.repairCost && typeof row.repairCost === 'object' ? row.repairCost : sharedRepair;
    return [`${row.level || 1} 级`, `防御力 ${row.absorb ?? 0} · 升级 ${costSummary(cost)} · 修复 ${costSummary(repair)}`];
  }));

  // 建筑配置：随规则固定的四种建筑参数
  const buildingRows = (rule.buildings || []).map((b) => {
    const cost = costSummary({ money: b.costMoney, food: b.costFood, troops: b.costTroops, honor: b.costHonor });
    const parts = [
      `${b.enabled ? '开放' : '关闭'}`,
      `建造消耗 ${cost}`,
      `建造耗时 ${b.buildSeconds ?? 0} 秒`,
      `取消折损 ${b.cancelLoss ?? 0}%`,
      `每方上限 ${b.maxCount ?? 0} 座`,
    ];
    if (!isUnitBarracks(b.id)) {
      const produceName = (snapshot && snapshot.produceKinds || []).find((k) => k.key === b.produce);
      parts.push(`${produceName ? produceName.name : b.produce} 产出 ${b.output ?? 0} / 游戏日`);
    } else {
      parts.push(`粮耗减免 ${b.upkeepReduce ?? 0}%`);
      parts.push(`移动加速 ${b.marchSpeedBonus ?? 0}%`);
      parts.push(`招兵时间 -${b.recruitTimeBonus ?? 0}%`);
    }
    if (b.id === 'shogunate') {
      const names = (b.skills || []).map((key) => {
        const hit = RULE_BUILDING_SKILLS.find((s) => s.key === key);
        return hit ? hit.name : key;
      });
      parts.push(`幕府技能 ${names.length ? names.join(' / ') : '无'}`);
    }
    return [b.name || b.id, parts.join(' · ')];
  });
  sec('城内建筑配置', buildingRows);

  // 计谋参数：消耗 / 冷却 / 成功率等，全部随规则固定
  const schemeRows = SCHEME_ADMIN_SPEC.map((item) => {
    const conf = scheme[item.key] && typeof scheme[item.key] === 'object' ? scheme[item.key] : {};
    const parts = [`消耗 ${costSummary(conf.cost)}`];
    if (item.cooldownMs != null) {
      parts.push(`冷却 ${schemeCooldownMsShown(conf, d.daySeconds, item.cooldownMs)} 毫秒`);
    }
    if (item.durationMs != null) {
      const duration = Math.max(0, Math.round(Number(conf.durationMs) || 0));
      parts.push(duration > 0 ? `持续时间 ${duration} 毫秒` : '持续时间 无');
    }
    if (item.rate) parts.push(`成功率 ${Number(conf.successRate) || 0}%`);
    if (item.amount) parts.push(`${item.key === 'incite' ? '策反兵数' : '偷取数量'} ${Number(conf.amount) || 0}`);
    if (item.percent) parts.push(`偷取比例 ${Number(conf.percent) || 0}%`);
    if (item.kinds) {
      const kinds = Array.isArray(conf.kinds) ? conf.kinds : [];
      parts.push(`可偷 ${kinds.map((k) => (k === 'money' ? '钱' : '粮')).join(' / ') || '无'}`);
    }
    return [item.name, parts.join(' · ')];
  });
  schemeRows.push(['宣传', publicityRuleText(scheme, d.daySeconds)]);
  sec('计谋参数', schemeRows);

  sec('操作消耗', [
    ['内阁人数上限', `${d.cabinetMax ?? 3} 人`],
    ['申请内阁冷却', `${d.cabinetApplyCooldownSeconds ?? 30} 秒`],
    ['征召倒计时', `${d.vassalDecisionSeconds ?? 15} 秒`],
    ['征召出征时限', `${d.conscriptMarchSeconds ?? 60} 秒`],
    ['再次征召冷却', `${d.conscriptCooldownSeconds ?? 30} 秒`],
    ['驰援拒绝冷却', `${d.reliefRejectSeconds ?? 30} 秒`],
    ['驰援出兵时限', `${d.reliefDispatchSeconds ?? 30} 秒`],
    ['求援拒绝冷却', `${d.aidRejectSeconds ?? 30} 秒`],
    ['求援出兵时限', `${d.aidDispatchSeconds ?? 30} 秒`],
    ['邀请内阁冷却', `${d.vassalRequestCooldownSeconds ?? 30} 秒`],
    ['附庸税率范围（对钱）', `${d.vassalTaxMoneyMin ?? d.vassalTaxMin ?? 0}% – ${d.vassalTaxMoneyMax ?? d.vassalTaxMax ?? 100}%`],
    ['附庸税率范围（对粮）', `${d.vassalTaxFoodMin ?? d.vassalTaxMin ?? 0}% – ${d.vassalTaxFoodMax ?? d.vassalTaxMax ?? 100}%`],
    ['剥夺附庸消耗', costSummary(d.depriveCost)],
    ['抗命消耗', costSummary(d.defyCost)],
    ['附庸叛乱代价', rebelPriceRuleSummary(d.rebelPriceMax, d.rebelPriceLevels, d.rebelCost)],
    ['内阁叛乱代价', rebelPriceRuleSummary(d.cabinetRebelPriceMax, d.cabinetRebelPriceLevels, d.cabinetRebelCost)],
    ['分封领地奖励', costSummary(d.enfeoffReward)],
    ['劫掠', raidRuleSummary(d)],
    ['劫掠荣誉消耗', `${d.raidHonorCost ?? 10}`],
    ['设置驻军倒计时', `${d.seizeGarrisonSeconds ?? 30} 秒`],
    ['占领保护', `${d.occupationShieldDays ?? 1} 天`],
    ['胜利倒计时', `${d.settleCountdownMs ?? 30000} 毫秒`],
    ['定时关闭', victoryCountdownCutoffText(d.victoryCountdownCutoffMs)],
    ['结婚消耗', costSummary(d.npcMarryCost)],
    ['离婚消耗', costSummary(d.npcDivorceCost)],
    ['繁衍消耗', costSummary(d.npcBreedCost)],
    ['繁衍天数', `${d.npcBreedDays ?? 3} 天`],
    ['繁衍次数', `${d.npcBreedLimit ?? 1} 次`],
    ['成长天数', `${d.npcGrowthDays ?? 5} 天`],
    ['抽卡消耗', costSummary(d.npcDrawCost)],
  ]);

  sec('胜利', [
    ['胜利条件', victoryText(d)],
  ]);

  const levelRows = (rule.cityLevels || []).map((row) => {
    const blds = buildingText(row.buildings);
    const units = row.units && typeof row.units === 'object' ? row.units : null;
    const troopText = units
      ? (NEUTRAL_TROOP_TYPES
        .filter(([id]) => Number(units[id]) > 0)
        .map(([id, name]) => `${name} ${units[id]}`)
        .join('、') || '无守军')
      : `守军 ${row.troops ?? 0} 兵`;
    return [`${row.level} 级城`, `${troopText}${blds ? ` · 建筑 ${blds}` : ''}`];
  });
  const neutral = d.neutralCity || {};
  const neutralPlans = Array.isArray(neutral.plans) ? neutral.plans : [];
  const neutralText = !neutralPlans.length
    ? '空城，没有建筑和兵'
    : neutralPlans.length === 1
      ? `固定方案 · ${neutralPlanSummary(neutralPlans[0], levelDefs)}`
      : neutralPlans.map((plan, index) => `方案 ${index + 1} ${neutralPlanSummary(plan, levelDefs)}`).join('；');
  levelRows.push(['无主 1 级城', neutralText]);
  sec('城池配置', levelRows);
  sec('匹配', [
    ['匹配主公倒计时', `${match.matchLordSeconds || 30} 秒`],
    ['排位主公倒计时', `${match.rankedLordSeconds || 30} 秒`],
  ]);
  const bots = d.bots && typeof d.bots === 'object' ? d.bots : {};
  sec('机器人', [
    ['使用机器人方案', bots.fillEmpty === true ? '使用' : '不使用'],
    ['机器人数量', `${Math.max(0, Math.min(12, Math.round(Number(bots.count) || 0)))} 名`],
    ['回退方案', bots.schemeId || 'default'],
  ]);

  const decayPercent = ruleDecayPercentOf(d);
  const decayFrom = ruleDecayFromOf(d);
  const freeVassals = Math.max(0, decayFrom - 2);
  const exemptText = freeVassals ? `主城和前 ${freeVassals} 座副城` : '主城';
  sec('副城收益衰减', [
    ['从第几座开始', `第 ${decayFrom} 座`],
    ['每多 1 座', decayPercent
      ? `从第 ${decayFrom} 座起统一衰减：持有 ${decayFrom} 座时衰减 ${decayPercent}%，持有 ${decayFrom + 1} 座时都衰减 ${Math.min(100, decayPercent * 2)}%，持有 ${decayFrom + 2} 座时都衰减 ${Math.min(100, decayPercent * 3)}%（每多 1 座再加 ${decayPercent}%）。${exemptText}不衰减；城池减少时自动回落`
      : `不衰减（所有城池均按 100% 产出）。衰减起点为第 ${decayFrom} 座，${exemptText}始终不衰减`],
  ]);

  for (const section of sections) {
    const h = document.createElement('h3');
    h.className = 'rule-view-section';
    h.textContent = section.title;
    body.append(h);
    for (const [label, value] of section.rows) {
      const row = document.createElement('div');
      row.className = 'rule-view-row';
      const l = document.createElement('span');
      l.className = 'rule-view-label';
      l.textContent = label;
      const v = document.createElement('span');
      v.className = 'rule-view-value';
      v.textContent = value;
      row.append(l, v);
      body.append(row);
    }
  }
}

function cancelEditRuleSet() {
  showRuleList();
  if (refs.rulesStatus) {
    refs.rulesStatus.className = 'status-line';
    refs.rulesStatus.textContent = '已取消，返回规则列表。';
  }
}

async function saveRuleSet() {
  const name = String(refs.ruleSetNameInput?.value || '').trim();
  if (!name) {
    refs.ruleSetNameInput?.focus();
    return toast('请先填写规则名称', 'error');
  }
  const mapId = refs.ruleMapSelect?.value || '';
  if (!mapId) {
    refs.ruleMapSelect?.focus();
    return toast('请先选择这套规则使用的游戏地图', 'error');
  }
  const badDamage = damageMultiplierIssue();
  if (badDamage >= 0) {
    showRuleEntry('battle-damage');
    showBattleDamageLevel(badDamage);
    const input = [...document.querySelectorAll('#battleDamageLevels [data-damage-field="multiplier"]')][badDamage];
    input?.focus();
    return toast(`伤害配置第 ${badDamage + 1} 档的伤害倍数只能填 100% 的整数倍。原伤害是 1 个兵，150% 会变成 1.5 个兵，不能保存。`, 'error');
  }
  const payload = {
    name,
    config: readRulesForm(),
    mapId,
    cityLevels: readRuleCityLevels(),
    buildings: readRuleBuildings(),
    match: readMatchForm(),
    hiddenFromPlayers: refs.ruleHiddenFromPlayers ? refs.ruleHiddenFromPlayers.checked === true : false,
  };
  const wasEditing = !!editingRuleId;
  const data = editingRuleId
    ? await api(`/rule-sets/${encodeURIComponent(editingRuleId)}`, { method: 'PUT', body: JSON.stringify(payload) })
    : await api('/rule-sets', { method: 'POST', body: JSON.stringify(payload) });
  snapshot = data;
  showRuleList();
  if (refs.rulesStatus) {
    refs.rulesStatus.className = 'status-line ok';
    refs.rulesStatus.textContent = wasEditing
      ? `已保存对规则「${name}」的修改；创建新房间时使用最新配置，已有房间仍保持创建时的快照。`
      : `已保存规则「${name}」，地图与各等级默认兵数、建筑一并写入；创建新房间时选择这套规则即可。`;
  }
  toast(wasEditing ? `已更新规则：${name}` : `已保存规则：${name}`);
}

let copyingRuleId = '';

async function copyRuleSet(rule) {
  if (!rule || copyingRuleId) return;
  copyingRuleId = rule.id;
  try {
    const data = await api(`/rule-sets/${encodeURIComponent(rule.id)}/copy`, { method: 'POST', body: '{}' });
    snapshot = data;
    renderRuleSets(data);
    const created = Array.isArray(data.ruleSets)
      ? data.ruleSets.find((item) => item.id === data.ruleSetId)
      : null;
    toast(`已复制规则：${created ? created.name : rule.name}`);
  } finally {
    copyingRuleId = '';
  }
}

function ruleMapName(rule) {
  const maps = Array.isArray(snapshot && snapshot.maps) ? snapshot.maps : [];
  const found = maps.find((item) => item && item.id === (rule && rule.mapId));
  if (found && found.name) return String(found.name);
  const label = String(rule && rule.mapLabel || '');
  const matched = label.match(/^地图「(.+)」$/);
  return matched ? matched[1] : '';
}

function exportRuleSet(rule) {
  if (!rule) return;
  const payload = {
    kind: 'rts-rule-set',
    name: rule.name || '',
    mapId: rule.mapId || '',
    mapName: ruleMapName(rule),
    config: rule.fixed && typeof rule.fixed === 'object' ? rule.fixed : {},
    cityLevels: rule.cityLevels || [],
    buildings: rule.buildings || [],
    match: rule.match && typeof rule.match === 'object' ? rule.match : null,
    hiddenFromPlayers: rule.hiddenFromPlayers === true,
  };
  const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  const safeName = String(rule.name || '规则').replace(/[\\/:*?"<>|]/g, '_');
  link.href = url;
  link.download = `${safeName}.json`;
  link.click();
  URL.revokeObjectURL(url);
  toast(`已导出规则：${rule.name || safeName}`);
}

function importedRuleSource(data) {
  const source = data && data.rule && typeof data.rule === 'object' && !Array.isArray(data.rule) ? data.rule : data;
  if (!source || typeof source !== 'object' || Array.isArray(source)) return null;
  const config = source.config && typeof source.config === 'object' && !Array.isArray(source.config)
    ? source.config
    : (source.fixed && typeof source.fixed === 'object' && !Array.isArray(source.fixed) ? source.fixed : null);
  if (!config) return null;
  return {
    name: source.name,
    mapId: String(source.mapId || ''),
    mapName: String(source.mapName || '').trim(),
    config,
    cityLevels: source.cityLevels || [],
    buildings: source.buildings || [],
    match: source.match && typeof source.match === 'object' ? source.match : null,
    hiddenFromPlayers: source.hiddenFromPlayers === true,
  };
}

function resolveImportedMap(source) {
  const maps = (Array.isArray(snapshot && snapshot.maps) ? snapshot.maps : []).filter((item) => item && item.id);
  const byId = maps.find((item) => item.id === source.mapId);
  if (byId) return byId;
  const label = source.mapName ? `「${source.mapName}」（${source.mapId}）` : `「${source.mapId}」`;
  throw new Error(`这台服务器没有规则绑定的地图${label}。请先导入这张地图，再导入规则`);
}

function nextImportedRuleName(raw) {
  const taken = new Set((Array.isArray(snapshot && snapshot.ruleSets) ? snapshot.ruleSets : []).map((item) => item.name));
  const base = String(raw || '').trim().slice(0, 12) || '导入规则';
  if (!taken.has(base)) return base;
  const suffixes = ['副本'];
  for (let n = 2; n <= 99; n += 1) suffixes.push(`副本${n}`);
  for (const suffix of suffixes) {
    if (suffix.length >= 12) continue;
    const candidate = `${base.slice(0, 12 - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
  throw new Error('已有规则太多，无法再生成不重复的名称');
}

async function importRuleFile(file) {
  if (!file) return;
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw new Error('规则文件不是合法 JSON');
  }
  const source = importedRuleSource(data);
  if (!source) throw new Error('这不是可导入的规则文件');
  if (!source.mapId) throw new Error('规则文件里没有地图编号，无法导入');
  const map = resolveImportedMap(source);
  const name = nextImportedRuleName(source.name);
  const saved = await api('/rule-sets', {
    method: 'POST',
    body: JSON.stringify({
      name,
      config: source.config,
      mapId: map.id,
      cityLevels: source.cityLevels,
      buildings: source.buildings,
      match: source.match,
      hiddenFromPlayers: source.hiddenFromPlayers === true,
    }),
  });
  snapshot = saved;
  renderRuleSets(saved);
  const renamed = name !== String(source.name || '').trim().slice(0, 12);
  toast(renamed ? `已导入规则：${name}（原名称已存在，已改名）` : `已导入规则：${name}`);
}

async function deleteRuleSet(rule) {
  const ok = window.confirm(`删除已保存的规则「${rule.name}」？\n\n不会影响已经创建的房间。`);
  if (!ok) return;
  try {
    if (editingRuleId === rule.id) exitRuleSetEdit();
    const data = await api(`/rule-sets/${encodeURIComponent(rule.id)}`, { method: 'DELETE' });
    snapshot = data;
    renderRuleSets(data);
    toast(`已删除规则：${rule.name}`);
  } catch (err) {
    toast(err.message, 'error');
  }
}

/* ------------------------------------------------------------------ */
/* 地图                                                               */
/* ------------------------------------------------------------------ */

const editor = {
  map: null,
  tool: 'city',
  terrainCode: 'b',
  decorCode: DECOR_LIST[0] ? DECOR_LIST[0].code : DECOR_EMPTY,
  decorGroup: '',
  markerGroup: '',
  assetDelete: false,
  assetPage: { terrain: 0, wild: 0, decor: 0, marker: 0 },
  hiddenTerrain: new Set(),
  hiddenDecor: new Set(),
  markerLevel: 1,
  cityId: null,
  painting: false,
  panning: false,
  dragOnly: false,
  hideTerrainLayer: false,
  hideDecorLayer: false,
  showWildLayer: false,
  attrMarksHidden: false,
  hover: null,
  // 无限画布：view 是视口左上角对应的画布坐标（像素），右键拖动改它
  view: { x: 0, y: 0 },
  viewReady: false,
  panFrom: null,
  // 缩放只影响查看比例（六边形半径），不改地图数据
  zoom: 1,
  baseRadius: 14,
  cityPage: 0,
  cityPageSize: 5,
  cityInspect: false,
  inspectCityId: null,
  cityQuery: '',
  layoutCopyMode: null,
  cityTemplate: null,
  panMoved: false,
  cityFlash: null,
  cityLocateId: null,
  flashRaf: 0,
};
// 编辑时单边格子数硬上限，只用于防内存爆掉（正常手拖远远到不了）
const MAX_EDIT_SPAN = 1000;
const EDITOR_MARGIN = 16;
let hex = null;

function cities() {
  if (!editor.map) return [];
  if (!Array.isArray(editor.map.cities)) editor.map.cities = [];
  return editor.map.cities;
}

/** 找出没有和任何其他城池领地相邻的城（六边形 6 邻格） */
function cityAdjacencyFailures() {
  const map = editor.map;
  if (!map) return [];
  const body = cities();
  const linked = new Set();
  const offsetsEven = [[-1, 0], [1, 0], [-1, -1], [0, -1], [-1, 1], [0, 1]];
  const offsetsOdd = [[-1, 0], [1, 0], [0, -1], [1, -1], [0, 1], [1, 1]];
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const index = cityIndexOf(cellChar(x, y));
      if (index < 0 || index >= body.length) continue;
      const offsets = Math.abs(y) % 2 === 1 ? offsetsOdd : offsetsEven;
      for (const [dx, dy] of offsets) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= map.width || ny >= map.height) continue;
        const other = cityIndexOf(cellChar(nx, ny));
        if (other < 0 || other >= body.length || other === index) continue;
        linked.add(index);
        linked.add(other);
      }
    }
  }
  return body
    .map((city, index) => ({ city, index }))
    .filter(({ index }) => !linked.has(index))
    .map(({ city, index }) => city.name || `城 ${index + 1}`);
}

function cityLevels() {
  if (!editor.map) return [];
  // 等级由地图创建里显式建好；城池只能选用这些等级，核心点画该等级的标志。
  editor.map.levelMarkers = ensureLevelMarkers(editor.map.levelMarkers, cities());
  const levels = createdLevelNumbers(editor.map.levelMarkers);
  editor.map.levels = levels.map((level) => ({ level }));
  return editor.map.levels;
}

function cityLevelBuildingDefs() {
  const source = (snapshot && (snapshot.buildings || snapshot.buildingDefaults)) || [];
  return source.filter((b) => b && b.id && b.enabled !== false);
}

function removeCityLevel(level) {
  if (level <= 1 || !editor.map) return;
  const markers = ensureLevelMarkers(editor.map.levelMarkers, cities());
  delete markers[String(level)];
  editor.map.levelMarkers = markers;
  for (const city of cities()) {
    if (Math.floor(Number(city.level) || 1) === level) city.level = 1;
  }
  if (editor.markerLevel === level) editor.markerLevel = 1;
  renderCities();
  drawMap();
}

function addCityLevel() {
  if (!editor.map) return;
  const markers = ensureLevelMarkers(editor.map.levelMarkers, cities());
  const levels = createdLevelNumbers(markers);
  if (levels.length >= 10) return toast('最多 10 级城池', 'error');
  let next = 1;
  while (levels.includes(next)) next += 1;
  markers[String(next)] = '';
  editor.map.levelMarkers = markers;
  editor.markerLevel = next;
  renderCities();
  drawMap();
}

function renderCityLevels() {
  const list = refs.cityLevelList;
  if (!list) return;
  list.innerHTML = '';
  if (!editor.map) return;
  const rows = cityLevels();
  if (refs.addCityLevelBtn) {
    refs.addCityLevelBtn.disabled = rows.length >= 10;
    refs.addCityLevelBtn.textContent = rows.length >= 10 ? '已达 10 级' : '＋ 新增等级';
  }

  for (const rowData of rows) {
    const card = document.createElement('div');
    card.className = `level-card${rowData.level === 1 ? ' level-one' : ''}`;

    const head = document.createElement('div');
    head.className = 'level-card-head';
    const title = document.createElement('strong');
    title.textContent = `${rowData.level} 级`;
    const badge = document.createElement('span');
    badge.className = `level-badge${rowData.level === 1 ? ' assignable' : ''}`;
    badge.textContent = rowData.level === 1 ? '玩家城' : '随机中立城';
    head.append(title, badge);
    if (rowData.level > 1) {
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn tiny danger';
      del.textContent = '删除';
      del.addEventListener('click', () => removeCityLevel(rowData.level));
      head.append(del);
    }
    card.append(head);

    const countRow = document.createElement('div');
    countRow.className = 'level-count';
    if (rowData.level === 1) {
      const hint = document.createElement('span');
      hint.textContent = '数量由本局玩家人数决定，不在地图里固定';
      countRow.append(hint);
    } else {
      const label = document.createElement('span');
      label.textContent = '数量';
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '0';
      input.max = String(MAX_CITIES);
      input.step = '1';
      input.value = String(Math.max(0, Number(rowData.count) || 0));
      input.setAttribute('aria-label', `${rowData.level} 级城池数量`);
      input.addEventListener('input', () => {
        rowData.count = Math.max(0, Math.min(MAX_CITIES, Math.round(Number(input.value) || 0)));
      });
      input.addEventListener('change', () => {
        input.value = String(rowData.count);
      });
      const unit = document.createElement('span');
      unit.textContent = '座';
      countRow.append(label, input, unit);
    }
    card.append(countRow);
    list.append(card);
  }
}

function selectedCity() {
  return cities().find((c) => c.id === editor.cityId) || null;
}

function cityColorOf(ch) {
  const index = cityIndexOf(ch);
  if (index < 0) return '#101b19';
  return (cities()[index] && cities()[index].color) || '#3fe0c8';
}

/** 城池等级标记：1 级圆点、2 级月亮、3 级太阳、4 级皇冠、5–10 级数字徽章 */
function cityLevelIconPath(ctx, cx, cy, r, level) {
  if (level === 2) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, Math.PI * 0.34, Math.PI * 1.66, false);
    ctx.arc(cx + r * 0.46, cy, r * 0.82, Math.PI * 1.52, Math.PI * 0.48, true);
    ctx.closePath();
    return;
  }
  if (level === 3) {
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.48, 0, Math.PI * 2);
    return;
  }
  if (level === 4) {
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.9, cy + r * 0.55);
    ctx.lineTo(cx - r * 0.9, cy - r * 0.15);
    ctx.lineTo(cx - r * 0.45, cy + r * 0.05);
    ctx.lineTo(cx, cy - r * 0.65);
    ctx.lineTo(cx + r * 0.45, cy + r * 0.05);
    ctx.lineTo(cx + r * 0.9, cy - r * 0.15);
    ctx.lineTo(cx + r * 0.9, cy + r * 0.55);
    ctx.closePath();
    return;
  }
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.72, 0, Math.PI * 2);
}

function drawCityLevelIcon(ctx, cx, cy, r, level) {
  const lv = Math.max(1, Math.min(10, Number(level) || 1));
  ctx.save();
  cityLevelIconPath(ctx, cx + 1, cy + 1, r, lv);
  if (lv === 3) {
    ctx.lineWidth = Math.max(1, r * 0.26);
    ctx.strokeStyle = '#0b1413';
    for (let i = 0; i < 8; i += 1) {
      const angle = (i * Math.PI) / 4;
      ctx.beginPath();
      ctx.moveTo(cx + 1 + Math.cos(angle) * r * 0.58, cy + 1 + Math.sin(angle) * r * 0.58);
      ctx.lineTo(cx + 1 + Math.cos(angle) * r * 1.02, cy + 1 + Math.sin(angle) * r * 1.02);
      ctx.stroke();
    }
  } else {
    ctx.fillStyle = '#0b1413';
    ctx.fill();
  }
  ctx.restore();

  if (lv === 1) {
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.72, 0, Math.PI * 2);
    ctx.fillStyle = '#f6fbf9';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.3, 0, Math.PI * 2);
    ctx.fillStyle = '#0b1413';
    ctx.fill();
    return;
  }
  if (lv === 3) {
    ctx.lineWidth = Math.max(1, r * 0.22);
    ctx.strokeStyle = '#f6fbf9';
    for (let i = 0; i < 8; i += 1) {
      const angle = (i * Math.PI) / 4;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(angle) * r * 0.58, cy + Math.sin(angle) * r * 0.58);
      ctx.lineTo(cx + Math.cos(angle) * r * 1.02, cy + Math.sin(angle) * r * 1.02);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.48, 0, Math.PI * 2);
    ctx.fillStyle = '#f6fbf9';
    ctx.fill();
    return;
  }
  cityLevelIconPath(ctx, cx, cy, r, lv);
  ctx.fillStyle = '#f6fbf9';
  ctx.fill();
  if (lv > 4) {
    ctx.fillStyle = '#0b1413';
    ctx.font = `bold ${Math.max(8, Math.round(r * 1.1))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(lv), cx, cy + 0.5);
  }
}

/* ---------------- 城池面板 ---------------- */

/** 按城池列表当前高度计算一页能放下的行数。容器高度不随条数变化。 */
function cityRowsPerPage(list) {
  const row = list.querySelector('.city-row');
  if (!row) return 0;
  const rowHeight = row.getBoundingClientRect().height;
  const available = list.clientHeight;
  if (rowHeight < 1 || available < 1) return 0;
  const gap = parseFloat(getComputedStyle(list).rowGap) || 0;
  let count = 0;
  let used = 0;
  while (count < 200) {
    const next = used + (count ? gap : 0) + rowHeight;
    if (next > available + 0.5) break;
    used = next;
    count += 1;
  }
  return Math.max(1, count);
}

let cityPageFitQueued = false;
function scheduleCityPageFit() {
  if (cityPageFitQueued) return;
  cityPageFitQueued = true;
  requestAnimationFrame(() => {
    cityPageFitQueued = false;
    const list = refs.cityList;
    if (!list) return;
    const next = cityRowsPerPage(list);
    if (!next || next === editor.cityPageSize) return;
    editor.cityPageSize = next;
    renderCities();
  });
}

function renderCityPager(pageCount, total) {
  const pager = refs.cityPager;
  if (!pager) return;
  pager.innerHTML = '';
  if (pageCount <= 1) {
    pager.hidden = true;
    return;
  }
  pager.hidden = false;
  const prev = document.createElement('button');
  prev.type = 'button';
  prev.className = 'btn ghost small';
  prev.textContent = '上一页';
  prev.disabled = editor.cityPage <= 0;
  prev.addEventListener('click', () => {
    editor.cityPage = Math.max(0, editor.cityPage - 1);
    renderCities();
  });
  const label = document.createElement('span');
  label.className = 'city-pager-label';
  label.textContent = `第 ${editor.cityPage + 1} / ${pageCount} 页 · 共 ${total} 座`;
  const next = document.createElement('button');
  next.type = 'button';
  next.className = 'btn ghost small';
  next.textContent = '下一页';
  next.disabled = editor.cityPage >= pageCount - 1;
  next.addEventListener('click', () => {
    editor.cityPage = Math.min(pageCount - 1, editor.cityPage + 1);
    renderCities();
  });
  pager.append(prev, label, next);
}

function renderLevelMarkers() {
  const select = document.getElementById('levelMarkerSelect');
  const addBtn = document.getElementById('addLevelMarkerBtn');
  const removeBtn = document.getElementById('removeLevelMarkerBtn');
  if (!editor.map) {
    if (select) {
      select.textContent = '';
      select.disabled = true;
    }
    if (addBtn) addBtn.disabled = true;
    if (removeBtn) removeBtn.disabled = true;
    renderLevelMarkerPalette();
    return;
  }
  editor.map.levelMarkers = ensureLevelMarkers(editor.map.levelMarkers, cities());
  const levels = createdLevelNumbers(editor.map.levelMarkers);
  if (!levels.includes(editor.markerLevel)) editor.markerLevel = levels[0] || 1;
  if (addBtn) addBtn.disabled = levels.length >= 10;
  if (removeBtn) removeBtn.disabled = levels.length <= 1;
  if (select) {
    select.disabled = false;
    if (document.activeElement !== select) {
      const value = String(editor.markerLevel);
      select.textContent = '';
      for (const level of levels) {
        const code = levelMarkerCodeOf(editor.map.levelMarkers, level);
        const item = code ? decorOf(code) : null;
        const option = document.createElement('option');
        option.value = String(level);
        option.textContent = item ? `${level}级 ${item.name}` : `${level}级`;
        select.append(option);
      }
      select.value = levels.map(String).includes(value) ? value : String(levels[0]);
    }
  }
  renderLevelMarkerPalette();
}

function removeMaxCityLevel() {
  if (!editor.map) return;
  const levels = createdLevelNumbers(ensureLevelMarkers(editor.map.levelMarkers, cities()));
  const max = levels[levels.length - 1];
  if (!max || max <= 1) return;
  removeCityLevel(max);
}

function syncCityLevelSelects() {
  if (!editor.map) return;
  const levels = createdLevelNumbers(editor.map.levelMarkers);
  for (const select of document.querySelectorAll('.city-level-select')) {
    const current = select.value;
    select.textContent = '';
    for (const level of levels) {
      const option = document.createElement('option');
      option.value = String(level);
      const code = levelMarkerCodeOf(editor.map.levelMarkers, level);
      const item = code ? decorOf(code) : null;
      option.textContent = item ? `${level}级 ${item.name}` : `${level}级`;
      select.append(option);
    }
    select.value = levels.map(String).includes(current) ? current : String(levels[0]);
  }
}

function renderLevelMarkerPalette() {
  const palette = document.getElementById('levelMarkerPalette');
  if (!palette) return;
  palette.textContent = '';
  const group = currentMarkerGroup();
  const current = editor.map ? levelMarkerCodeOf(editor.map.levelMarkers, editor.markerLevel) : '';
  const items = visibleDecorItems(group);
  const windowed = assetPageWindow('marker', items.length);
  const grid = document.createElement('div');
  grid.className = 'decor-grid';
  for (const item of items.slice(windowed.start, windowed.start + windowed.size)) {
    const sw = document.createElement('button');
    sw.type = 'button';
    sw.className = `decor-swatch${current === item.code ? ' active' : ''}`;
    sw.title = `${item.name}（${item.id}）`;
    const img = document.createElement('img');
    img.src = decorAssetSrc(item.file);
    img.alt = item.name;
    sw.append(img);
    sw.addEventListener('click', () => {
      if (editor.assetDelete) {
        removeShownAsset('decor', item.code, item.name);
        return;
      }
      if (!editor.map) return;
      const markers = ensureLevelMarkers(editor.map.levelMarkers, cities());
      markers[String(editor.markerLevel)] = item.code;
      editor.map.levelMarkers = markers;
      renderLevelMarkers();
      syncCityLevelSelects();
      drawMap();
      clearMapStatus();
    });
    grid.append(sw);
  }
  palette.append(grid);
  renderAssetPager('marker', items.length, renderLevelMarkerPalette);
  renderAssetGroupSelects();
}

function cityDisplayName(city, index) {
  const name = String(city && city.name || '').trim();
  return name || `城 ${index + 1}`;
}

/** 查看城池或搜索生效时，返回要高亮、并出现在列表里的城下标。都没启用时返回 null。 */
function focusedCityIndexes() {
  const body = cities();
  const query = String(editor.cityQuery || '').trim();
  const selectedId = editor.cityInspect && editor.inspectCityId ? editor.inspectCityId : '';
  if (!query && !selectedId) return null;
  const indexes = [];
  for (let i = 0; i < body.length; i++) {
    if (selectedId && body[i].id !== selectedId) continue;
    if (query && !cityDisplayName(body[i], i).includes(query)) continue;
    indexes.push(i);
  }
  return indexes;
}

function renderCities() {
  renderTerrainPalette();
  renderDecorPalette();
  renderLevelMarkers();
  const list = refs.cityList;
  if (!list) return;
  list.innerHTML = '';
  if (refs.inspectCityBtn) refs.inspectCityBtn.classList.toggle('primary', !!editor.cityInspect);
  if (!editor.map) return;

  const body = cities();
  if (editor.inspectCityId && !body.some((city) => city.id === editor.inspectCityId)) {
    editor.inspectCityId = null;
  }
  const focus = focusedCityIndexes();
  const matched = focus
    ? focus.map((index) => ({ city: body[index], index }))
    : body.map((city, index) => ({ city, index }));
  const pageSize = Math.max(1, Number(editor.cityPageSize) || 5);
  const pageCount = Math.max(1, Math.ceil(matched.length / pageSize));
  editor.cityPage = Math.max(0, Math.min(pageCount - 1, Number(editor.cityPage) || 0));
  const start = editor.cityPage * pageSize;
  const pageBody = matched.slice(start, start + pageSize);

  for (let i = 0; i < pageBody.length; i++) {
    const city = pageBody[i].city;
    const realIndex = pageBody[i].index;
    const row = document.createElement('li');
    row.className = 'city-row';
    if (editor.tool === 'city' && editor.cityId === city.id) row.classList.add('active');
    if (editor.cityFlash && editor.cityFlash.cityId === city.id && performance.now() < editor.cityFlash.until) {
      row.classList.add('city-flash');
      setTimeout(() => row.classList.remove('city-flash'), 2400);
    }

    const main = document.createElement('div');
    main.className = 'city-row-main';

    const sw = document.createElement('input');
    sw.type = 'color';
    sw.className = 'city-color';
    sw.value = city.color || '#3fe0c8';
    sw.title = '城池颜色（可自选）';
    sw.addEventListener('focus', () => {
      editor.cityId = city.id;
      editor.tool = 'city';
      for (const node of list.querySelectorAll('.city-row')) node.classList.toggle('active', node === row);
      renderTerrainPalette();
      renderDecorPalette();
      drawMap();
    });
    sw.addEventListener('input', () => {
      city.color = sw.value;
      drawMap();
    });
    sw.addEventListener('change', () => {
      drawMap();
    });

    const created = createdLevelNumbers(editor.map.levelMarkers);
    let cityLevel = Math.floor(Number(city.level) || 1);
    if (!created.includes(cityLevel)) {
      cityLevel = created[0] || 1;
      city.level = cityLevel;
    }
    const levelInput = document.createElement('select');
    levelInput.className = 'city-level-select';
    levelInput.title = '城池等级，只能选已创建的等级；核心点显示该等级的标志';
    levelInput.setAttribute('aria-label', '城池等级');
    for (const level of created) {
      const option = document.createElement('option');
      option.value = String(level);
      const code = levelMarkerCodeOf(editor.map.levelMarkers, level);
      const item = code ? decorOf(code) : null;
      option.textContent = item ? `${level}级 ${item.name}` : `${level}级`;
      levelInput.append(option);
    }
    levelInput.value = String(cityLevel);
    levelInput.addEventListener('focus', () => {
      editor.cityId = city.id;
      editor.tool = 'city';
      for (const node of list.querySelectorAll('.city-row')) node.classList.toggle('active', node === row);
      renderTerrainPalette();
      renderDecorPalette();
      drawMap();
    });
    levelInput.addEventListener('change', () => {
      const next = Math.floor(Number(levelInput.value) || 1);
      city.level = createdLevelNumbers(editor.map.levelMarkers).includes(next) ? next : 1;
      levelInput.value = String(city.level);
      drawMap();
    });

    const name = document.createElement('input');
    name.type = 'text';
    name.className = 'city-name';
    name.maxLength = 12;
    name.value = city.name || `城 ${realIndex + 1}`;
    name.title = '城池名称';
    name.addEventListener('focus', () => {
      editor.cityId = city.id;
      editor.tool = 'city';
      for (const node of list.querySelectorAll('.city-row')) node.classList.toggle('active', node === row);
      renderTerrainPalette();
      renderDecorPalette();
      drawMap();
    });
    name.addEventListener('input', () => {
      city.name = name.value.slice(0, 12);
    });

    const findBtn = document.createElement('button');
    findBtn.type = 'button';
    findBtn.className = 'city-find';
    findBtn.title = '查找';
    findBtn.setAttribute('aria-label', '查找');
    const locating = editor.cityLocateId === city.id;
    findBtn.setAttribute('aria-pressed', locating ? 'true' : 'false');
    findBtn.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.2" fill="none" stroke="currentColor" stroke-width="1.6"></circle><path d="M10.2 10.2 L13.2 13.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"></path></svg>';
    findBtn.addEventListener('click', () => toggleCityLocate(city.id));
    if (locating) row.classList.add('city-locate');

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'btn tiny danger city-del';
    del.textContent = '删除城池';
    del.addEventListener('click', () => removeCity(city.id));

    main.append(sw, levelInput, name, findBtn);

    const actions = document.createElement('div');
    actions.className = 'city-row-actions';

    const paintBtn = document.createElement('button');
    paintBtn.type = 'button';
    paintBtn.className = `btn tiny${editor.tool === 'city' && editor.cityId === city.id ? ' primary' : ''}`;
    paintBtn.textContent = '增加领地';
    paintBtn.addEventListener('click', () => selectCity(city.id, 'city'));

    const shrinkBtn = document.createElement('button');
    shrinkBtn.type = 'button';
    shrinkBtn.className = `btn tiny${editor.tool === 'shrink' && editor.cityId === city.id ? ' primary' : ''}`;
    shrinkBtn.textContent = '减少领地';
    shrinkBtn.addEventListener('click', () => selectCity(city.id, 'shrink'));

    const coreBtn = document.createElement('button');
    coreBtn.type = 'button';
    coreBtn.className = `btn tiny${editor.tool === 'core' && editor.cityId === city.id ? ' primary' : ''}`;
    coreBtn.textContent = city.x === null || city.x === undefined ? '核心点' : '核心点 ✓';
    coreBtn.addEventListener('click', () => selectCity(city.id, 'core'));

    actions.append(paintBtn, shrinkBtn, coreBtn, del);
    row.append(main, actions);
    list.append(row);
  }

  // 空地笔
  if (refs.brushErase) {
    refs.brushErase.classList.toggle('active', editor.tool === 'erase');
    refs.brushErase.textContent = '空地（擦除）';
  }
  if (!body.length) {
    const empty = document.createElement('li');
    empty.className = 'city-empty';
    empty.textContent = '还没有城池：点「＋ 新增城池」建一座，颜色可自选。';
    list.append(empty);
  } else if (!matched.length) {
    const empty = document.createElement('li');
    empty.className = 'city-empty';
    const query = String(editor.cityQuery || '').trim();
    empty.textContent = query ? `没有名称包含「${query}」的城池。` : '没有可显示的城池。';
    list.append(empty);
  }
  renderCityPager(matched.length ? pageCount : 1, matched.length);
  scheduleCityPageFit();
}

function toggleCityLocate(id) {
  const index = cities().findIndex((city) => city.id === id);
  if (index < 0) return;
  if (editor.cityLocateId === id) {
    editor.cityLocateId = null;
  } else {
    editor.cityLocateId = id;
    revealCityIndex(index);
  }
  renderCities();
  drawMap();
}

function selectCity(id, tool) {
  editor.cityId = id;
  editor.tool = tool;
  editor.painting = false;
  editor.panning = false;
  editor.panFrom = null;
  editor.layoutCopyMode = null;
  editor.cityTemplate = null;
  if (editor.cityInspect) {
    editor.cityInspect = false;
    editor.inspectCityId = null;
  }
  if (editor.dragOnly) {
    editor.dragOnly = false;
    syncDragMode();
  }
  if (tool === 'core') {
    editor.cityFlash = { cityId: id, until: performance.now() + 2400 };
  }
  if (refs.mapCanvas) refs.mapCanvas.style.cursor = mapCursor();
  renderCities();
  drawMap();
  clearMapStatus();
}

function mapCursor() {
  if (editor.dragOnly) return 'grab';
  if (editor.layoutCopyMode === 'pick') return 'copy';
  if (editor.layoutCopyMode === 'paste') return 'crosshair';
  if (editor.cityInspect) return 'pointer';
  return '';
}

function syncLayerToggles() {
  const terrainBtn = document.getElementById('toggleTerrainBtn');
  const decorBtn = document.getElementById('toggleDecorBtn');
  if (terrainBtn) {
    terrainBtn.textContent = editor.hideTerrainLayer ? '显示地形' : '隐藏地形';
    terrainBtn.setAttribute('aria-pressed', editor.hideTerrainLayer ? 'true' : 'false');
  }
  if (decorBtn) {
    decorBtn.textContent = editor.hideDecorLayer ? '显示装饰' : '隐藏装饰';
    decorBtn.setAttribute('aria-pressed', editor.hideDecorLayer ? 'true' : 'false');
  }
}

function toggleTerrainLayer() {
  editor.hideTerrainLayer = !editor.hideTerrainLayer;
  syncLayerToggles();
  if (editor.map) drawMap();
}

function toggleDecorLayer() {
  editor.hideDecorLayer = !editor.hideDecorLayer;
  syncLayerToggles();
  if (editor.map) drawMap();
}

function syncDragMode() {
  const btn = document.getElementById('mapDragBtn');
  if (btn) {
    btn.classList.toggle('primary', editor.dragOnly);
    btn.setAttribute('aria-pressed', editor.dragOnly ? 'true' : 'false');
  }
  const hint = document.getElementById('mapDragHint');
  if (hint) hint.hidden = !editor.dragOnly;
  if (refs.mapCanvas) refs.mapCanvas.style.cursor = mapCursor();
}

function toggleDragMode() {
  editor.dragOnly = !editor.dragOnly;
  editor.painting = false;
  if (!editor.dragOnly) {
    editor.panning = false;
    editor.panFrom = null;
  }
  syncDragMode();
}

function toggleCityInspect() {
  if (!editor.map) return;
  editor.cityInspect = !editor.cityInspect;
  editor.inspectCityId = null;
  editor.painting = false;
  editor.panning = false;
  if (editor.cityInspect) {
    editor.layoutCopyMode = null;
    editor.cityTemplate = null;
  }
  if (refs.mapCanvas) refs.mapCanvas.style.cursor = mapCursor();
  renderCities();
  drawMap();
  showMapStatus(editor.cityInspect
    ? '查看城池：在地图上点击一座城的领地，高亮它的内轮廓，列表只留下这一座。再点一次「查看城池」退出。'
    : '已退出查看城池。');
  if (editor.cityInspect) toast('查看城池：点击地图上的一座城');
}

function inspectCityAt(cell) {
  const map = editor.map;
  if (!map || !cell) return;
  const cityIdx = cityIndexOf(cellChar(cell.x, cell.y));
  const body = cities();
  if (cityIdx < 0 || !body[cityIdx]) {
    toast('这一格没有城池，请点在城池领地上', 'error');
    return;
  }
  const city = body[cityIdx];
  editor.inspectCityId = city.id;
  editor.cityId = city.id;
  editor.tool = 'city';
  editor.cityPage = 0;
  if (refs.cityFilter) refs.cityFilter.value = '';
  editor.cityQuery = '';
  renderCities();
  drawMap();
  const name = cityDisplayName(city, cityIdx);
  showMapStatus(`正在查看「${name}」。再点「查看城池」退出。`, 'ok');
}

function applyCityFilter(value) {
  editor.cityQuery = String(value || '');
  editor.inspectCityId = null;
  editor.cityPage = 0;
  const focus = focusedCityIndexes();
  if (focus && focus.length === 1) revealCityIndex(focus[0]);
  renderCities();
  drawMap();
}

function revealCityIndex(index) {
  const map = editor.map;
  if (!map || !hex || !refs.mapCanvas) return;
  const city = cities()[index];
  let x = city ? city.x : null;
  let y = city ? city.y : null;
  if (x === null || x === undefined || y === null || y === undefined) {
    const code = cityChar(index);
    let sumX = 0;
    let sumY = 0;
    let count = 0;
    for (let row = 0; row < map.height; row++) {
      for (let col = 0; col < map.width; col++) {
        if (cellChar(col, row) !== code) continue;
        sumX += col;
        sumY += row;
        count += 1;
      }
    }
    if (!count) return;
    x = sumX / count;
    y = sumY / count;
  }
  const cx = hex.centerX(x, y);
  const cy = hex.centerY(y);
  const viewW = refs.mapCanvas.clientWidth || 0;
  const viewH = refs.mapCanvas.clientHeight || 0;
  const margin = hex.radius * 3;
  const inside = cx >= editor.view.x + margin
    && cx <= editor.view.x + viewW - margin
    && cy >= editor.view.y + margin
    && cy <= editor.view.y + viewH - margin;
  if (inside) return;
  editor.view.x = Math.round(cx - viewW / 2);
  editor.view.y = Math.round(cy - viewH / 2);
}

function beginCityLayoutCopy() {
  if (!editor.map) return;
  editor.cityInspect = false;
  editor.inspectCityId = null;
  editor.layoutCopyMode = 'pick';
  editor.cityTemplate = null;
  editor.cityFlash = null;
  editor.cityLocateId = null;
  editor.painting = false;
  editor.panning = false;
  refs.mapCanvas.style.cursor = mapCursor();
  renderCities();
  drawMap();
  showMapStatus('复制城池：把鼠标移到地图上的某座城，左键点击复制它的领地布局；复制后右键地图粘贴。');
  toast('复制城池：鼠标移到地图上，左键点击要复制的城');
}

function copyCityAt(cell) {
  const map = editor.map;
  if (!map || !cell) return;
  const ch = cellChar(cell.x, cell.y);
  const cityIdx = cityIndexOf(ch);
  const body = cities();
  if (cityIdx < 0 || !body[cityIdx]) {
    toast('这一格没有城池，请把鼠标移到已有城池的领地上再点左键', 'error');
    return;
  }
  const cells = [];
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      if (cellChar(x, y) === ch) cells.push({ dx: x - cell.x, dy: y - cell.y });
    }
  }
  if (!cells.length) {
    toast('这座城还没有领地，无法复制', 'error');
    return;
  }
  const city = body[cityIdx];
  const core = city.x === null || city.x === undefined
    ? null
    : { dx: Number(city.x) - cell.x, dy: Number(city.y) - cell.y };
  editor.cityTemplate = {
    cells,
    core,
    sourceName: city.name || `城 ${cityIdx + 1}`,
  };
  editor.layoutCopyMode = 'paste';
  editor.hover = cell;
  refs.mapCanvas.style.cursor = mapCursor();
  drawMap();
  showMapStatus(`已复制「${editor.cityTemplate.sourceName}」的领地（${cells.length} 格）。把鼠标移到目标位置，绿色预览时右键粘贴；粘贴会覆盖命中的城池格子。`, 'ok');
  toast(`已复制「${editor.cityTemplate.sourceName}」，右键粘贴`);
}

function expandMapForBounds(minX, minY, maxX, maxY) {
  const map = editor.map;
  if (!map || !hex) return null;
  const left = Math.max(0, -minX);
  const top = Math.max(0, -minY);
  const right = Math.max(0, maxX - map.width + 1);
  const bottom = Math.max(0, maxY - map.height + 1);
  const nextW = map.width + left + right;
  const nextH = map.height + top + bottom;
  if (nextW > MAX_EDIT_SPAN || nextH > MAX_EDIT_SPAN) return null;
  if (!left && !top && !right && !bottom) return { left: 0, top: 0, right: 0, bottom: 0 };

  const fullRow = EMPTY_CODE.repeat(nextW);
  const grid = [];
  for (let i = 0; i < top; i++) grid.push(fullRow);
  for (let y = 0; y < map.height; y++) {
    const codes = rowCodes(map.grid[y], map.width);
    grid.push(EMPTY_CODE.repeat(left) + codes.join('') + EMPTY_CODE.repeat(right));
  }
  for (let i = 0; i < bottom; i++) grid.push(fullRow);

  expandTerrain(map, left, top, right, bottom);
  expandDecor(map, left, top, right, bottom);
  expandCellAttrs(map, left, top, right, bottom);
  map.grid = grid;
  map.width = nextW;
  map.height = nextH;
  for (const city of cities()) {
    if (city.x !== null && city.x !== undefined) city.x += left;
    if (city.y !== null && city.y !== undefined) city.y += top;
  }
  // 视口跟着平移，保证已有画面不动
  editor.view.x += left * hex.colStep;
  editor.view.y += top * hex.rowStep;
  hex = hexMetrics(map.width, map.height, hex.radius);
  editor.hover = null;
  return { left, top, right, bottom };
}

function buildPastePlacement(anchor) {
  const tpl = editor.cityTemplate;
  const map = editor.map;
  if (!tpl || !map || !anchor) return null;
  const cells = tpl.cells.map((item) => ({ x: anchor.x + item.dx, y: anchor.y + item.dy }));
  const core = tpl.core ? { x: anchor.x + tpl.core.dx, y: anchor.y + tpl.core.dy } : null;
  const points = core ? [...cells, core] : cells;
  const minX = Math.min(...points.map((item) => item.x));
  const minY = Math.min(...points.map((item) => item.y));
  const maxX = Math.max(...points.map((item) => item.x));
  const maxY = Math.max(...points.map((item) => item.y));
  const left = Math.max(0, -minX);
  const top = Math.max(0, -minY);
  const right = Math.max(0, maxX - map.width + 1);
  const bottom = Math.max(0, maxY - map.height + 1);
  const nextW = map.width + left + right;
  const nextH = map.height + top + bottom;
  let valid = true;
  let reason = '';
  if (nextW > MAX_EDIT_SPAN || nextH > MAX_EDIT_SPAN) {
    valid = false;
    reason = '粘贴范围超过编辑器上限';
  }
  return { cells, core, valid, reason, bounds: { minX, minY, maxX, maxY } };
}

function pasteCityAt(anchor) {
  const map = editor.map;
  if (!map || editor.layoutCopyMode !== 'paste' || !editor.cityTemplate) return;
  let placement = buildPastePlacement(anchor);
  if (!placement) return;
  if (!placement.valid) {
    toast(`${placement.reason}，换一个位置再右键`, 'error');
    drawMap();
    return;
  }
  const { minX, minY, maxX, maxY } = placement.bounds;
  const shift = expandMapForBounds(minX, minY, maxX, maxY);
  if (!shift) {
    toast('粘贴范围超过编辑器上限，无法扩展地图', 'error');
    drawMap();
    return;
  }
  const placedAnchor = { x: anchor.x + shift.left, y: anchor.y + shift.top };
  placement = buildPastePlacement(placedAnchor);
  if (!placement || !placement.valid) {
    toast(placement ? placement.reason : '粘贴失败', 'error');
    drawMap();
    return;
  }

  const targetKeys = new Set(placement.cells.map((item) => `${item.x},${item.y}`));
  const body = cities();
  const counts = new Array(body.length).fill(0);
  const covered = new Array(body.length).fill(0);
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const idx = cityIndexOf(cellChar(x, y));
      if (idx < 0 || idx >= body.length) continue;
      counts[idx] += 1;
      if (targetKeys.has(`${x},${y}`)) covered[idx] += 1;
    }
  }
  const doomed = new Set();
  const cutNames = [];
  for (let i = 0; i < body.length; i++) {
    if (covered[i] > 0 && counts[i] > 0 && covered[i] >= counts[i]) doomed.add(i);
    else if (covered[i] > 0) cutNames.push(body[i].name || `城 ${i + 1}`);
  }
  const survivors = body.filter((_, index) => !doomed.has(index));
  if (survivors.length >= MAX_CITIES) {
    toast(`一张地图最多 ${MAX_CITIES} 座城池，这次粘贴会超出上限`, 'err');
    return;
  }
  const remap = new Map();
  let nextIndex = 0;
  for (let i = 0; i < body.length; i++) {
    if (!doomed.has(i)) remap.set(i, nextIndex++);
  }
  map.grid = map.grid.map((row) => {
    const codes = rowCodes(row, map.width).map((code) => {
      const oldIndex = cityIndexOf(code);
      const mapped = oldIndex >= 0 ? remap.get(oldIndex) : undefined;
      return mapped === undefined ? EMPTY_CODE : cityChar(mapped);
    });
    return codes.join('');
  });
  // 被覆盖到的核心点要清空，否则会残留在别城领地里
  for (const city of survivors) {
    if (city.x === null || city.y === null || city.x === undefined || city.y === undefined) continue;
    if (targetKeys.has(`${city.x},${city.y}`)) {
      city.x = null;
      city.y = null;
    }
  }

  const index = survivors.length;
  const cityId = `city-${Date.now().toString(36)}${index}`;
  const city = {
    id: cityId,
    name: nextCityDefaultName(survivors),
    color: CITY_DEFAULT_COLORS[index % CITY_DEFAULT_COLORS.length],
    level: 1,
    x: placement.core ? placement.core.x : null,
    y: placement.core ? placement.core.y : null,
  };
  const code = cityChar(index);
  for (const item of placement.cells) {
    const codes = rowCodes(map.grid[item.y], map.width);
    codes[item.x] = code;
    map.grid[item.y] = codes.join('');
  }
  map.cities = survivors;
  map.cities.push(city);
  editor.layoutCopyMode = null;
  editor.cityTemplate = null;
  editor.cityId = cityId;
  editor.cityPage = Math.floor(index / (Number(editor.cityPageSize) || 5));
  editor.cityFlash = { cityId, until: performance.now() + 2400 };
  editor.hover = { x: placedAnchor.x, y: placedAnchor.y };
  refs.mapCanvas.style.cursor = mapCursor();
  scheduleMeta();
  renderCities();
  drawMap();
  const deletedNames = [...doomed].map((i) => `「${body[i].name || `城 ${i + 1}`}」`);
  const expanded = !!(shift.left || shift.top || shift.right || shift.bottom);
  const coveredText = cutNames.length || deletedNames.length
    ? `；覆盖了 ${cutNames.length + deletedNames.length} 座城${deletedNames.length ? `，${deletedNames.join('、')} 被完全覆盖并删除` : ''}`
    : '';
  if (refs.mapStatus) {
    showMapStatus(`已粘贴一座新城池「${city.name}」${coveredText}${expanded ? '，地图已自动扩展' : ''}，记得保存。`, 'ok');
  }
  toast(`已粘贴新城「${city.name}」${deletedNames.length ? '，完整覆盖的城已删除' : ''}`);
}

const CITY_DEFAULT_NAMES = [
  '雁归城', '铁壁城', '锁阳城', '朔风城', '贺兰城', '云中城', '灵武城', '凉州城', '幽州城', '云州城',
  '龙城', '凤凰城', '虎牢城', '剑阁城', '玉门城', '居庸城', '北平城', '江南城', '锦城', '江城',
];

/** 新建城池默认名：优先从 20 个城名里随机取未重复的；用完后改为「随机名+数字递增」 */
function nextCityDefaultName(list) {
  const used = new Set((Array.isArray(list) ? list : []).map((city) => String(city && city.name || '').trim()));
  const available = CITY_DEFAULT_NAMES.filter((name) => !used.has(name));
  if (available.length) return available[Math.floor(Math.random() * available.length)];
  const base = CITY_DEFAULT_NAMES[Math.floor(Math.random() * CITY_DEFAULT_NAMES.length)];
  let sequence = 2;
  while (used.has(`${base}${sequence}`)) sequence += 1;
  return `${base}${sequence}`;
}

function addCity() {
  if (!editor.map) return;
  const body = cities();
  if (body.length >= MAX_CITIES) {
    toast(`一张地图最多 ${MAX_CITIES} 座城池`, 'err');
    return;
  }
  const index = body.length;
  const city = {
    id: `city-${Date.now().toString(36)}${index}`,
    name: nextCityDefaultName(body),
    color: CITY_DEFAULT_COLORS[index % CITY_DEFAULT_COLORS.length],
    level: 1,
    x: null,
    y: null,
  };
  body.push(city);
  editor.cityId = city.id;
  editor.tool = 'city';
  editor.cityPage = Math.floor((body.length - 1) / (Number(editor.cityPageSize) || 5));
  renderCities();
  drawMap();
  showMapStatus(`已新增「${city.name}」，颜色可点色块换，记得保存。`);
}

function removeCity(id) {
  const body = cities();
  const index = body.findIndex((c) => c.id === id);
  if (index < 0) return;
  const name = body[index].name || `城 ${index + 1}`;
  if (!window.confirm(`删除城池「${name}」？它的领地会变回空地，核心点一并清除。`)) return;

  // 重映射网格编码：该城变空地，后面的城下标整体前移
  editor.map.grid = editor.map.grid.map((row) =>
    rowCodes(row, editor.map.width)
      .map((code) => {
        const i = cityIndexOf(code);
        if (i < 0) return EMPTY_CODE;
        if (i === index) return EMPTY_CODE;
        return cityChar(i > index ? i - 1 : i);
      })
      .join(''),
  );
  body.splice(index, 1);
  if (editor.cityLocateId === id) editor.cityLocateId = null;
  if (editor.cityFlash && editor.cityFlash.cityId === id) editor.cityFlash = null;
  if (editor.cityId === id) {
    editor.cityId = body[0] ? body[0].id : null;
    editor.tool = body.length ? 'city' : 'erase';
  }
  renderCities();
  drawMap();
  showMapStatus(`已删除「${name}」（未保存）。`);
}

/* ---------------- 画布（无限网格 + 右键拖动） ---------------- */

/** 读某格字符；超出当前网格一律当空地（无限画布只在落笔时才真正补格子） */
function cellChar(x, y) {
  const map = editor.map;
  if (!map) return EMPTY_CODE;
  if (x < 0 || y < 0 || y >= map.height) return EMPTY_CODE;
  const row = map.grid[y] || '';
  return tileCodeAt(row, x) || EMPTY_CODE;
}

function terrainRows(map) {
  const target = map || editor.map;
  if (!target) return [];
  const grid = target.terrain;
  if (Array.isArray(grid) && grid._normW === target.width && grid._normH === target.height) return grid;
  const next = normalizeTerrainGrid(grid, target.width, target.height);
  next._normW = target.width;
  next._normH = target.height;
  target.terrain = next;
  return next;
}

function terrainAt(x, y) {
  const map = editor.map;
  if (!map || x < 0 || y < 0 || y >= map.height || x >= map.width) return TERRAIN_EMPTY;
  return terrainCodeAt(terrainRows(map)[y], x);
}

function cellIsCity(x, y) {
  return cityIndexOf(cellChar(x, y)) >= 0;
}

function backgroundModeOfMap(map) {
  const mode = map && map.backgroundMode;
  return mode === 'wild' || mode === 'full' ? mode : '';
}

function mapBackgroundKey(map) {
  if (!map || !map.background) return '';
  const img = mapBackgroundImage(map);
  const ready = img ? `${img.naturalWidth}x${img.naturalHeight}` : 'loading';
  return `${map.background}|${backgroundModeOfMap(map)}|${map.backgroundStamp || map.updatedAt || ''}|${ready}`;
}

function readyMapBackground(map) {
  return map && map.background ? mapBackgroundImage(map) : null;
}

/** 编辑器预览用：单格涂色优先。非城池区地形只在打开该标签时铺到城池外没涂过的格子上。背景图选择非城池区去地形时，城外不再画地形。 */
function shownTerrainAt(x, y) {
  const map = editor.map;
  if (map && terrainHiddenByBackground(map, x, y, cellIsCity)) return TERRAIN_EMPTY;
  const painted = terrainAt(x, y);
  if (painted !== TERRAIN_EMPTY) return painted;
  if (!map || x < 0 || y < 0 || x >= map.width || y >= map.height) return TERRAIN_EMPTY;
  if (!editor.showWildLayer || cellIsCity(x, y)) return TERRAIN_EMPTY;
  return normalizeWildTerrain(map.wildTerrain) || TERRAIN_EMPTY;
}

function setTerrainAt(x, y, code) {
  const map = editor.map;
  if (!map || y < 0 || y >= map.height) return;
  const rows = terrainRows(map);
  const row = rows[y].split('');
  row[x] = code && code !== TERRAIN_EMPTY ? code : TERRAIN_EMPTY;
  rows[y] = row.join('');
}

function expandTerrain(map, left, top, right, bottom) {
  const src = normalizeTerrainGrid(map.terrain, map.width, map.height);
  const nextW = map.width + left + right;
  const blank = TERRAIN_EMPTY.repeat(nextW);
  const grid = [];
  for (let i = 0; i < top; i++) grid.push(blank);
  for (const row of src) grid.push(TERRAIN_EMPTY.repeat(left) + row + TERRAIN_EMPTY.repeat(right));
  for (let i = 0; i < bottom; i++) grid.push(blank);
  map.terrain = grid;
}

function decorRows(map) {
  const target = map || editor.map;
  if (!target) return [];
  const grid = target.decor;
  if (Array.isArray(grid) && grid._normW === target.width && grid._normH === target.height) return grid;
  const next = normalizeDecorGrid(grid, target.width, target.height);
  next._normW = target.width;
  next._normH = target.height;
  target.decor = next;
  return next;
}

function decorAt(x, y) {
  const map = editor.map;
  if (!map || x < 0 || y < 0 || y >= map.height || x >= map.width) return DECOR_EMPTY;
  return decorCodeAt(decorRows(map)[y], x);
}

function setDecorAt(x, y, code) {
  const map = editor.map;
  if (!map || x < 0 || y < 0 || y >= map.height || x >= map.width) return;
  const rows = decorRows(map);
  const next = decorOf(code) ? code : DECOR_EMPTY;
  rows[y] = rows[y].slice(0, x * 2) + next + rows[y].slice(x * 2 + 2);
}

function expandDecor(map, left, top, right, bottom) {
  const src = normalizeDecorGrid(map.decor, map.width, map.height);
  const nextW = map.width + left + right;
  const blank = DECOR_EMPTY.repeat(nextW);
  const grid = [];
  for (let i = 0; i < top; i++) grid.push(blank);
  for (const row of src) grid.push(DECOR_EMPTY.repeat(left) + row + DECOR_EMPTY.repeat(right));
  for (let i = 0; i < bottom; i++) grid.push(blank);
  map.decor = grid;
}

function cellAttrRows(map) {
  const target = map || editor.map;
  if (!target) return [];
  const grid = target.cellAttrs;
  if (Array.isArray(grid) && grid._normW === target.width && grid._normH === target.height) return grid;
  const next = normalizeCellAttrGrid(grid, target.width, target.height);
  next._normW = target.width;
  next._normH = target.height;
  target.cellAttrs = next;
  return next;
}

function expandCellAttrs(map, left, top, right, bottom) {
  const src = normalizeCellAttrGrid(map.cellAttrs, map.width, map.height);
  const nextW = map.width + left + right;
  const blank = '0'.repeat(nextW);
  const grid = [];
  for (let i = 0; i < top; i++) grid.push(blank);
  for (const row of src) grid.push('0'.repeat(left) + row + '0'.repeat(right));
  for (let i = 0; i < bottom; i++) grid.push(blank);
  map.cellAttrs = grid;
}

function sliceCellAttrs(map, left, top, width, height) {
  const src = normalizeCellAttrGrid(map.cellAttrs, map.width, map.height);
  const grid = [];
  for (let y = top; y < top + height; y++) {
    const row = y >= 0 && y < src.length ? src[y] : '';
    let line = '';
    for (let x = left; x < left + width; x++) {
      const ch = x >= 0 && x < row.length ? row.charAt(x) : '0';
      line += ch >= '0' && ch <= '7' ? ch : '0';
    }
    grid.push(line);
  }
  return grid;
}

function expandEditorCanvas(map) {
  if (!map) return;
  const left = EDITOR_MARGIN;
  const top = EDITOR_MARGIN;
  const right = EDITOR_MARGIN;
  const bottom = EDITOR_MARGIN;
  const nextW = map.width + left + right;
  const nextH = map.height + top + bottom;
  if (nextW > MAX_EDIT_SPAN || nextH > MAX_EDIT_SPAN) return;
  const fullRow = EMPTY_CODE.repeat(nextW);
  const grid = [];
  for (let i = 0; i < top; i++) grid.push(fullRow);
  for (let y = 0; y < map.height; y++) {
    const codes = rowCodes(map.grid[y], map.width);
    grid.push(EMPTY_CODE.repeat(left) + codes.join('') + EMPTY_CODE.repeat(right));
  }
  for (let i = 0; i < bottom; i++) grid.push(fullRow);
  expandTerrain(map, left, top, right, bottom);
  expandDecor(map, left, top, right, bottom);
  expandCellAttrs(map, left, top, right, bottom);
  map.grid = grid;
  map.width = nextW;
  map.height = nextH;
  for (const city of map.cities || []) {
    if (city.x !== null && city.x !== undefined) city.x += left;
    if (city.y !== null && city.y !== undefined) city.y += top;
  }
}

function sliceDecor(map, left, top, width, height) {
  const src = normalizeDecorGrid(map.decor, map.width, map.height);
  const grid = [];
  for (let y = top; y < top + height; y++) {
    const row = y >= 0 && y < src.length ? src[y] : '';
    let line = '';
    for (let x = left; x < left + width; x++) line += decorCodeAt(row, x);
    grid.push(line);
  }
  return grid;
}

let assetStamp = Date.now();
let pendingAsset = null;
let pendingAssetData = '';

function terrainAssetSrc(code) {
  return `/assets/map/terrain-civ6/thumbs/${code}.png?v=${assetStamp}`;
}

function decorAssetSrc(file) {
  return `/assets/map/decor/${file}?v=${assetStamp}`;
}

function selectedTerrainTile() {
  if (editor.tool !== 'terrain') return null;
  return TERRAIN_LIST.find((tile) => tile.code === editor.terrainCode) || null;
}

function selectedWildTile() {
  const code = normalizeWildTerrain(editor.map && editor.map.wildTerrain);
  return TERRAIN_LIST.find((tile) => tile.code === code) || null;
}

function selectedDecorItem() {
  if (editor.tool !== 'decor') return null;
  return DECOR_LIST.find((item) => item.code === editor.decorCode) || null;
}

function selectedMarkerItem() {
  if (!editor.map) return null;
  const code = levelMarkerCodeOf(editor.map.levelMarkers, editor.markerLevel);
  return DECOR_LIST.find((item) => item.code === code) || null;
}

function closeAssetModal() {
  const modal = document.getElementById('assetUploadModal');
  if (modal) modal.hidden = true;
  pendingAsset = null;
  pendingAssetData = '';
  const file = document.getElementById('assetUploadFile');
  if (file) file.value = '';
}

function openAssetModal(asset) {
  pendingAsset = asset;
  pendingAssetData = '';
  const modal = document.getElementById('assetUploadModal');
  const title = document.getElementById('assetUploadTitle');
  const hint = document.getElementById('assetUploadHint');
  const current = document.getElementById('assetUploadCurrent');
  const next = document.getElementById('assetUploadNext');
  const nextLabel = document.getElementById('assetUploadNextLabel');
  const file = document.getElementById('assetUploadFile');
  if (!modal || !current) return;
  if (title) title.textContent = `更换${asset.label}`;
  if (hint) hint.textContent = `将替换「${asset.name}」的素材图片。上传 PNG 后，地图编辑和之后打开的对局都会用新图。`;
  current.src = asset.kind === 'terrain' ? terrainAssetSrc(asset.code) : decorAssetSrc(asset.file);
  current.alt = asset.name;
  if (next) {
    next.hidden = true;
    next.removeAttribute('src');
  }
  if (nextLabel) nextLabel.textContent = '尚未选择新图片';
  if (file) file.value = '';
  modal.hidden = false;
}

function requestAssetReplace(section) {
  const picked = section === 'terrain'
    ? selectedTerrainTile()
    : section === 'wild'
      ? selectedWildTile()
      : section === 'decor'
        ? selectedDecorItem()
        : selectedMarkerItem();
  if (!picked) {
    const text = section === 'terrain'
      ? '请先在地形里点选一张要更换的图片。'
      : section === 'wild'
        ? '请先选中一种非城池区地形，再更换它的图片。'
        : section === 'decor'
          ? '请先在装饰里点选一张要更换的图片。'
          : '请先给当前等级选好核心点标志，再更换它的图片。';
    showMapStatus(text);
    toast(text, 'error');
    return;
  }
  openAssetModal({
    kind: section === 'terrain' || section === 'wild' ? 'terrain' : 'decor',
    file: picked.file,
    code: picked.code,
    name: picked.name,
    label: section === 'terrain' ? '地形' : section === 'wild' ? '非城池区地形' : section === 'decor' ? '装饰' : '核心点标志',
  });
}

async function confirmAssetReplace() {
  if (!pendingAsset || !pendingAssetData) {
    toast('请先选择一张 PNG 图片', 'error');
    return;
  }
  const asset = pendingAsset;
  const data = await api('/map-assets', {
    method: 'POST',
    body: JSON.stringify({ kind: asset.kind, file: asset.file, code: asset.code, dataUrl: pendingAssetData }),
  });
  assetStamp = Date.now();
  const reloaded = asset.kind === 'terrain'
    ? await reloadTerrainImage(data.code || asset.code)
    : await reloadDecorImage(data.code || asset.code);
  spriteEpoch += 1;
  renderTerrainPalette();
  renderDecorPalette();
  renderLevelMarkers();
  if (editor.map) drawMap();
  closeAssetModal();
  const text = reloaded ? `已更换「${asset.name}」的素材图片。` : `「${asset.name}」已写入，预览没能马上刷新，请重新打开页面。`;
  showMapStatus(text, reloaded ? 'ok' : 'warn');
  toast(reloaded ? `已更换 ${asset.name}` : text, reloaded ? 'ok' : 'error');
}

function assetPageSize(key) {
  const stage = document.querySelector('.map-asset-stage');
  const width = stage && stage.clientWidth > 0 ? stage.clientWidth : 832;
  const tile = key === 'decor' || key === 'marker' ? 84 : 112;
  const gap = 8;
  const cols = Math.max(4, Math.floor((width + gap) / (tile + gap)));
  return cols * 2;
}

function visibleTerrainTiles() {
  return TERRAIN_LIST.filter((tile) => !editor.hiddenTerrain.has(tile.code));
}

function visibleDecorItems(group) {
  return DECOR_LIST.filter((item) => (!group || item.group === group) && !editor.hiddenDecor.has(item.code));
}

function assetPageWindow(key, total) {
  const size = assetPageSize(key);
  const pages = Math.max(1, Math.ceil(total / size));
  let page = editor.assetPage[key] || 0;
  if (page >= pages) page = pages - 1;
  if (page < 0) page = 0;
  editor.assetPage[key] = page;
  return { page, pages, start: page * size, size };
}

function renderAssetPager(key, total, rerender) {
  if (activeAssetTab() !== key) return;
  const pager = document.getElementById('assetPager');
  if (!pager) return;
  const { page, pages } = assetPageWindow(key, total);
  pager.textContent = '';
  pager.classList.toggle('is-idle', pages <= 1);
  const prev = document.createElement('button');
  prev.type = 'button';
  prev.className = 'btn ghost small';
  prev.textContent = '上一页';
  prev.disabled = page <= 0;
  prev.addEventListener('click', () => {
    editor.assetPage[key] = page - 1;
    rerender();
  });
  const label = document.createElement('span');
  label.className = 'asset-pager-label';
  label.textContent = `第 ${page + 1} / ${pages} 页`;
  const next = document.createElement('button');
  next.type = 'button';
  next.className = 'btn ghost small';
  next.textContent = '下一页';
  next.disabled = page >= pages - 1;
  next.addEventListener('click', () => {
    editor.assetPage[key] = page + 1;
    rerender();
  });
  pager.append(prev, label, next);
}

function syncAssetDeleteMode() {
  const btn = document.getElementById('deleteAssetBtn');
  if (btn) btn.classList.toggle('active', !!editor.assetDelete);
  const panel = document.querySelector('#view-maps .map-assets');
  if (panel) panel.classList.toggle('asset-deleting', !!editor.assetDelete);
}

let assetDeleteBusy = false;
async function removeShownAsset(kind, code, name) {
  if (assetDeleteBusy) return;
  assetDeleteBusy = true;
  try {
    const data = await api('/map-assets/hide', {
      method: 'POST',
      body: JSON.stringify({ kind, code }),
    });
    applyHiddenAssets(data);
    if (editor.map) drawMap();
    showMapStatus(`已删除素材「${name}」。再点一次「删除素材」退出。`, 'ok');
    toast(`已删除 ${name}`);
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    assetDeleteBusy = false;
  }
}

function applyHiddenAssets(data) {
  editor.hiddenTerrain = new Set(Array.isArray(data && data.terrain) ? data.terrain : []);
  editor.hiddenDecor = new Set(Array.isArray(data && data.decor) ? data.decor : []);
  if (editor.hiddenTerrain.has(editor.terrainCode)) {
    const next = visibleTerrainTiles()[0];
    editor.terrainCode = next ? next.code : TERRAIN_EMPTY;
  }
  if (editor.map && editor.hiddenTerrain.has(normalizeWildTerrain(editor.map.wildTerrain))) {
    editor.map.wildTerrain = '';
  }
  if (editor.hiddenDecor.has(editor.decorCode)) editor.decorCode = DECOR_EMPTY;
  if (editor.map) {
    const markers = ensureLevelMarkers(editor.map.levelMarkers, cities());
    let changed = false;
    for (const level of Object.keys(markers)) {
      if (editor.hiddenDecor.has(markers[level])) {
        markers[level] = '';
        changed = true;
      }
    }
    if (changed) {
      editor.map.levelMarkers = markers;
      syncCityLevelSelects();
    }
  }
  renderTerrainPalette();
  renderDecorPalette();
  renderLevelMarkers();
}

async function loadHiddenAssets() {
  try {
    applyHiddenAssets(await api('/map-assets'));
  } catch {
    /* 未登录时素材列表保持完整 */
  }
}

function decorGroupNames() {
  const names = [];
  for (const item of visibleDecorItems()) {
    if (!names.includes(item.group)) names.push(item.group);
  }
  return names;
}

function currentDecorGroup() {
  const groups = decorGroupNames();
  if (!groups.includes(editor.decorGroup)) {
    const selected = decorOf(editor.decorCode);
    editor.decorGroup = selected && groups.includes(selected.group) ? selected.group : (groups[0] || '');
  }
  return editor.decorGroup;
}

function currentMarkerGroup() {
  const groups = LEVEL_MARKER_GROUPS.filter((group) => visibleDecorItems(group).length);
  if (!groups.includes(editor.markerGroup)) editor.markerGroup = groups[0] || '';
  return editor.markerGroup;
}

function activeAssetTab() {
  return document.querySelector('.map-asset-tab.active')?.dataset.assetTab || 'terrain';
}

function fillAssetGroupSelect(select, groups, current) {
  if (!select || document.activeElement === select) return;
  const value = groups.includes(current) ? current : (groups[0] || '');
  const same = select.options.length === groups.length && groups.every((name, index) => select.options[index].value === name);
  if (!same) {
    select.textContent = '';
    for (const name of groups) {
      const option = document.createElement('option');
      option.value = name;
      option.textContent = name;
      select.append(option);
    }
  }
  if (select.value !== value) select.value = value;
}

function renderAssetGroupSelects() {
  const tab = activeAssetTab();
  const decorGroups = decorGroupNames();
  const markerGroups = LEVEL_MARKER_GROUPS.filter((group) => visibleDecorItems(group).length);
  const decorSelect = document.getElementById('decorGroupSelect');
  const markerSelect = document.getElementById('markerGroupSelect');
  fillAssetGroupSelect(decorSelect, decorGroups, currentDecorGroup());
  fillAssetGroupSelect(markerSelect, markerGroups, currentMarkerGroup());
  if (decorSelect) decorSelect.hidden = tab !== 'decor' || decorGroups.length < 2;
  if (markerSelect) markerSelect.hidden = tab !== 'marker' || markerGroups.length < 2;
}

function renderDecorPalette() {
  const box = document.getElementById('decorPalette');
  if (!box) return;
  box.textContent = '';
  syncAssetDeleteMode();
  const eraseBtn = document.getElementById('eraseDecorBtn');
  if (eraseBtn) eraseBtn.classList.toggle('active', editor.tool === 'decor' && editor.decorCode === DECOR_EMPTY);

  const group = currentDecorGroup();
  const items = visibleDecorItems(group);
  const windowed = assetPageWindow('decor', items.length);
  const grid = document.createElement('div');
  grid.className = 'decor-grid';
  for (const item of items.slice(windowed.start, windowed.start + windowed.size)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `decor-swatch${editor.tool === 'decor' && editor.decorCode === item.code ? ' active' : ''}`;
    btn.title = `${item.name}（${item.id}）`;
    btn.setAttribute('aria-label', item.name);
    const img = document.createElement('img');
    img.alt = item.name;
    img.src = decorAssetSrc(item.file);
    btn.append(img);
    btn.addEventListener('click', () => {
      if (editor.assetDelete) {
        removeShownAsset('decor', item.code, item.name);
        return;
      }
      editor.decorCode = item.code;
      editor.tool = 'decor';
      renderTerrainPalette();
      renderCities();
      clearMapStatus();
    });
    grid.append(btn);
  }
  box.append(grid);
  renderAssetPager('decor', items.length, renderDecorPalette);
  renderAssetGroupSelects();
}

function sliceTerrain(map, left, top, width, height) {
  const src = normalizeTerrainGrid(map.terrain, map.width, map.height);
  const grid = [];
  for (let y = top; y < top + height; y++) {
    const row = y >= 0 && y < src.length ? src[y] : '';
    let line = '';
    for (let x = left; x < left + width; x++) {
      line += terrainCodeAt(row, x);
    }
    grid.push(line);
  }
  return grid;
}

function renderTerrainPalette() {
  const box = document.getElementById('terrainPalette');
  if (!box) return;
  box.textContent = '';
  syncAssetDeleteMode();
  const tiles = visibleTerrainTiles();
  const windowed = assetPageWindow('terrain', tiles.length);
  for (const tile of tiles.slice(windowed.start, windowed.start + windowed.size)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `terrain-swatch${editor.tool === 'terrain' && editor.terrainCode === tile.code ? ' active' : ''}`;
    btn.title = tile.name;
    btn.setAttribute('aria-label', tile.name);
    const img = document.createElement('img');
    img.alt = tile.name;
    img.src = `/assets/map/terrain-civ6/thumbs/${tile.code}.png?v=${assetStamp}`;
    const name = document.createElement('span');
    name.className = 'terrain-name';
    name.textContent = tile.name;
    btn.append(img, name);
    btn.addEventListener('click', () => {
      if (editor.assetDelete) {
        removeShownAsset('terrain', tile.code, tile.name);
        return;
      }
      editor.terrainCode = tile.code;
      editor.tool = 'terrain';
      renderTerrainPalette();
      renderCities();
      clearMapStatus();
    });
    box.append(btn);
  }
  renderAssetPager('terrain', tiles.length, renderTerrainPalette);
  const eraseBtn = document.getElementById('eraseTerrainBtn');
  if (eraseBtn) eraseBtn.classList.toggle('active', editor.tool === 'terrain' && editor.terrainCode === TERRAIN_EMPTY);
  renderWildTerrainPalette();
}

function renderWildTerrainPalette() {
  const box = document.getElementById('wildTerrainPalette');
  if (!box) return;
  box.textContent = '';
  const current = normalizeWildTerrain(editor.map && editor.map.wildTerrain);
  const none = document.createElement('button');
  none.type = 'button';
  none.className = `terrain-swatch erase${!current ? ' active' : ''}`;
  none.textContent = '无';
  none.title = '城池外不铺默认地形';
  none.addEventListener('click', () => {
    if (editor.assetDelete || !editor.map) return;
    editor.map.wildTerrain = '';
    renderWildTerrainPalette();
    drawMap();
    clearMapStatus();
  });
  const tiles = visibleTerrainTiles();
  const entries = [{ none: true }, ...tiles];
  const windowed = assetPageWindow('wild', entries.length);
  const pageEntries = entries.slice(windowed.start, windowed.start + windowed.size);
  if (pageEntries.some((entry) => entry.none)) box.append(none);
  for (const tile of pageEntries) {
    if (tile.none) continue;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `terrain-swatch${current === tile.code ? ' active' : ''}`;
    btn.title = tile.name;
    btn.setAttribute('aria-label', `非城池区${tile.name}`);
    const img = document.createElement('img');
    img.alt = tile.name;
    img.src = `/assets/map/terrain-civ6/thumbs/${tile.code}.png?v=${assetStamp}`;
    const name = document.createElement('span');
    name.className = 'terrain-name';
    name.textContent = tile.name;
    btn.append(img, name);
    btn.addEventListener('click', () => {
      if (editor.assetDelete) {
        removeShownAsset('terrain', tile.code, tile.name);
        return;
      }
      if (!editor.map) return;
      editor.map.wildTerrain = tile.code;
      renderWildTerrainPalette();
      drawMap();
      clearMapStatus();
    });
    box.append(btn);
  }
  renderAssetPager('wild', entries.length, renderWildTerrainPalette);
  renderWildBackground();
}

const BACKGROUND_HINTS = {
  '': '背景图所有地图共用。选一张或再上传，然后选择用法。不使用时，地图仍按地形绘制。',
  wild: '背景图只铺在城池以外的格子里，这些格子不再画地形。这张图其他地图也能选用。',
  full: '整张图作为地图背景，城池以外的格子全部隐藏，只留下城池。这张图其他地图也能选用。',
};

let sharedBackgrounds = [];
let sharedBackgroundsLoaded = false;

function sharedBackgroundLabel(_url, index) {
  return `共用背景 ${index + 1}`;
}

async function loadSharedBackgrounds() {
  const data = await api('/map-backgrounds');
  sharedBackgrounds = Array.isArray(data.backgrounds) ? data.backgrounds : [];
  renderWildBackground();
}

function renderWildBackground() {
  const preview = document.getElementById('wildBackgroundPreview');
  const hint = document.getElementById('wildBackgroundHint');
  const clearBtn = document.getElementById('clearBackgroundBtn');
  const select = document.getElementById('sharedBackgroundSelect');
  const map = editor.map;
  const mode = backgroundModeOfMap(map);
  if (!sharedBackgroundsLoaded) {
    sharedBackgroundsLoaded = true;
    loadSharedBackgrounds().catch((e) => toast(e.message, 'error'));
  }
  if (map && map.background) mapBackgroundImage(map);
  if (preview) {
    const url = map && map.background ? mapBackgroundUrl(map) : '';
    preview.style.backgroundImage = url ? `url("${url}")` : '';
  }
  if (hint) hint.textContent = map && map.background ? BACKGROUND_HINTS[mode] : '背景图所有地图共用。从列表里选一张，或再上传一张。';
  if (clearBtn) clearBtn.disabled = !map || !map.background;
  if (select) {
    const current = map && map.background ? map.background : '';
    const urls = sharedBackgrounds.map((row) => row.url).filter(Boolean);
    if (current && !urls.includes(current)) urls.unshift(current);
    select.replaceChildren();
    const empty = document.createElement('option');
    empty.value = '';
    empty.textContent = '选择共用背景图';
    select.append(empty);
    urls.forEach((url, index) => {
      const option = document.createElement('option');
      option.value = url;
      option.textContent = sharedBackgroundLabel(url, index);
      select.append(option);
    });
    select.value = current;
    select.disabled = !map;
  }
  for (const input of document.querySelectorAll('input[name="backgroundMode"]')) {
    input.checked = input.value === mode;
    input.disabled = !map;
  }
}

async function postMapBackground(body) {
  if (!editor.map || mapEditDenied()) return null;
  const data = await api('/map-background', {
    method: 'POST',
    body: JSON.stringify({ id: editor.map.id, ...body }),
  });
  editor.map.background = data.background || '';
  editor.map.backgroundMode = backgroundModeOfMap(data);
  editor.map.updatedAt = data.updatedAt || Date.now();
  editor.map.backgroundStamp = editor.map.updatedAt;
  if (editor.map.background && !sharedBackgrounds.some((row) => row.url === editor.map.background)) {
    sharedBackgrounds.unshift({ url: editor.map.background, updatedAt: editor.map.updatedAt });
  }
  renderWildBackground();
  drawMap();
  return data;
}

function uploadMapBackground(file) {
  if (!file || !editor.map) return;
  const okType = file.type === 'image/png' || file.type === 'image/jpeg' || file.type === 'image/webp';
  if (!okType) {
    toast('请上传 JPG、PNG 或 WEBP 图片', 'error');
    return;
  }
  if (file.size > 10 * 1024 * 1024) {
    toast('图片需小于 10MB', 'error');
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    postMapBackground({
      dataUrl: String(reader.result || ''),
      mode: backgroundModeOfMap(editor.map),
    }).catch((e) => toastUnlessEditExpired(e));
  };
  reader.readAsDataURL(file);
}

/** 画布坐标 → 六边形格子（不夹在当前 map 尺寸内，负下标也照算） */
/** 画布内坐标 → 格子坐标：先叠加视口偏移换算成“世界坐标”，再找最近的中心点 */
function pxToCell(px, py) {
  if (!hex) return null;
  px += editor.view.x;
  py += editor.view.y;
  const { radius, colStep, rowStep } = hex;
  const approxRow = Math.round((py - radius) / rowStep);
  let best = null;
  let bestDist = Infinity;
  for (let y = approxRow - 1; y <= approxRow + 1; y++) {
    const cy = hex.centerY(y);
    const shift = Math.abs(y) % 2 === 1 ? colStep / 2 : 0;
    const approxCol = Math.round((px - colStep / 2 - shift) / colStep);
    for (let x = approxCol - 1; x <= approxCol + 1; x++) {
      const cx = hex.centerX(x, y);
      const dist = Math.hypot(px - cx, py - cy);
      if (dist < bestDist) {
        bestDist = dist;
        best = { x, y };
      }
    }
  }
  return best && bestDist <= radius * 1.05 ? best : null;
}

/** 把地图内容摆到视口中央：优先对准已有领地（就是客户端会画出来的那块），没领地就对准整张网格 */
function centerView() {
  const map = editor.map;
  if (!map || !hex) return;
  const cw = refs.mapCanvas.clientWidth || 0;
  const ch = refs.mapCanvas.clientHeight || 0;
  const bounds = contentBounds();
  if (bounds) {
    const midCol = (bounds.minX + bounds.maxX + 1) / 2;
    const midRow = (bounds.minY + bounds.maxY + 1) / 2;
    editor.view.x = Math.round(hex.colStep * midCol + hex.colStep / 2 - cw / 2);
    editor.view.y = Math.round(hex.radius + hex.rowStep * midRow - ch / 2);
  } else {
    editor.view.x = Math.round(hex.totalW / 2 - cw / 2);
    editor.view.y = Math.round(hex.totalH / 2 - ch / 2);
  }
}

function fitCanvas() {
  const map = editor.map;
  if (!map) return;
  const wrap = refs.mapCanvas.parentElement;
  const cssW = Math.max(320, wrap ? wrap.clientWidth : 720);
  const assets = wrap && wrap.closest('.map-main') ? wrap.closest('.map-main').querySelector('.map-assets') : null;
  const top = wrap ? wrap.getBoundingClientRect().top : 160;
  const below = (assets ? assets.offsetHeight : 120) + 20;
  const cssH = Math.max(520, Math.min(1400, Math.floor(window.innerHeight - top - below)));
  // 六边形基础尺寸（只随面板宽度微调），实际半径再乘缩放比例
  editor.baseRadius = Math.max(9, Math.min(20, Math.floor(cssW / 30)));
  const radius = clampRadius(editor.baseRadius * editor.zoom);
  hex = hexMetrics(map.width, map.height, radius);

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  refs.mapCanvas.style.width = `${cssW}px`;
  refs.mapCanvas.style.height = `${cssH}px`;
  refs.mapCanvas.width = Math.floor(cssW * dpr);
  refs.mapCanvas.height = Math.floor(cssH * dpr);
  refs.mapCanvas.dataset.dpr = String(dpr);

  if (!editor.viewReady && refs.mapCanvas.clientWidth > 0) {
    centerView();
    editor.viewReady = true;
  }
  syncZoomLabel();
  drawMap();
}

function clampRadius(radius) {
  return Math.max(6, Math.min(40, Math.round(radius)));
}

function syncZoomLabel() {
  if (refs.zoomLabel) refs.zoomLabel.textContent = `${Math.round(editor.zoom * 100)}%`;
}

/** 以画布内某点为锚点缩放：锚点下的格子保持不动 */
function zoomTo(nextZoom, pivotX, pivotY) {
  const map = editor.map;
  if (!map || !hex) return;
  const zoom = Math.max(0.3, Math.min(3, nextZoom));
  const radius = clampRadius(editor.baseRadius * zoom);
  if (radius === hex.radius) { editor.zoom = zoom; syncZoomLabel(); return; }

  const cw = refs.mapCanvas.clientWidth;
  const ch = refs.mapCanvas.clientHeight;
  const px = pivotX === undefined ? cw / 2 : pivotX;
  const py = pivotY === undefined ? ch / 2 : pivotY;

  const old = hex;
  const rowF = (py + editor.view.y - old.radius) / old.rowStep;
  const rowRound = Math.round(rowF);
  const shiftOld = Math.abs(rowRound) % 2 ? old.colStep / 2 : 0;
  const colF = (px + editor.view.x - old.colStep / 2 - shiftOld) / old.colStep;

  editor.zoom = zoom;
  hex = hexMetrics(map.width, map.height, radius);
  const shiftNew = Math.abs(rowRound) % 2 ? hex.colStep / 2 : 0;
  editor.view.x = Math.round(hex.colStep * colF + hex.colStep / 2 + shiftNew - px);
  editor.view.y = Math.round(hex.radius + hex.rowStep * rowF - py);
  editor.hover = null;
  syncZoomLabel();
  noteZoom();
  scheduleDraw();
}

let zoomTimer = 0;

/** 缩放过程中先拉伸已有地块，停稳后再按新比例重画。 */
function noteZoom() {
  if (zoomTimer) clearTimeout(zoomTimer);
  zoomTimer = setTimeout(() => {
    zoomTimer = 0;
    scheduleDraw();
  }, 140);
}

// 地图按小块缓存。平移只贴已经画好的块；涂地形只重画笔下那几格，不再整图重建地面。
const TILE_COLS = 16;
const TILE_ROWS = 12;
const TILE_PAD_CELLS = 3;
let mapTiles = null;
let scaledTiles = null;
let pendingCells = [];
let gridTile = null;
let spriteEpoch = 0;
let mapDrawQueued = 0;

function scheduleDraw() {
  if (mapDrawQueued) return;
  mapDrawQueued = requestAnimationFrame(() => {
    mapDrawQueued = 0;
    drawMap();
  });
}

function mixTileKey(hash, text) {
  const value = String(text ?? '');
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash, 33) ^ value.charCodeAt(i);
  return hash;
}

/** 城池颜色变了，地块里的填色要整块重画。等级标志和核心位置每帧单独画。 */
function cityStyleKey(map) {
  let hash = 2166136261;
  const body = map.cities || [];
  hash = Math.imul(hash, 33) ^ body.length;
  for (let i = 0; i < body.length; i++) hash = mixTileKey(hash, body[i].color || '');
  return hash;
}

function forEachMapCell(vx, vy, view, fn) {
  const map = editor.map;
  const { radius } = hex;
  let rowFrom = 0;
  let rowTo = map.height - 1;
  let colFrom = 0;
  let colTo = map.width - 1;
  if (view) {
    rowFrom = Math.max(0, Math.floor((vy - radius) / hex.rowStep) - 1);
    rowTo = Math.min(map.height - 1, Math.ceil((vy + view.cssH) / hex.rowStep) + 1);
    colFrom = Math.max(0, Math.floor(vx / hex.colStep) - 2);
    colTo = Math.min(map.width - 1, Math.ceil((vx + view.cssW) / hex.colStep) + 1);
  }
  for (let y = rowFrom; y <= rowTo; y++) {
    for (let x = colFrom; x <= colTo; x++) {
      fn(x, y, hex.centerX(x, y) - vx, hex.centerY(y) - vy);
    }
  }
}

let outlineEpoch = 0;
let outlineLoops = null;

/** 领地变化后内轮廓要重算。涂地形、装饰不改轮廓。 */
function bumpOutlines() {
  outlineEpoch += 1;
  outlineLoops = null;
}

/** 每座城沿领地内侧的白线，世界坐标缓存。半径或领地变了才重算。 */
function ensureOutlineLoops() {
  const map = editor.map;
  if (!map || !hex || hex.radius < 2) return [];
  if (outlineLoops && outlineLoops.epoch === outlineEpoch && outlineLoops.radius === hex.radius && outlineLoops.map === map) {
    return outlineLoops.entries;
  }
  const body = cities();
  const entries = [];
  if (!body.length) {
    outlineLoops = { epoch: outlineEpoch, radius: hex.radius, map, entries };
    return entries;
  }
  const { radius } = hex;
  const groups = [];
  for (let y = 0; y < map.height; y++) {
    const row = map.grid[y] || '';
    for (let x = 0; x < map.width; x++) {
      const index = cityIndexOf(tileCodeAt(row, x));
      if (index < 0 || index >= body.length) continue;
      let bucket = groups[index];
      if (!bucket) {
        bucket = [];
        groups[index] = bucket;
      }
      bucket.push({ x, y });
    }
  }
  const lineWidth = radius * 0.22;
  const inset = lineWidth * 0.5 + radius * 0.06;
  for (let index = 0; index < groups.length; index++) {
    const cells = groups[index];
    if (!cells || !cells.length) continue;
    const same = (x, y) => {
      if (x < 0 || y < 0 || x >= map.width || y >= map.height) return false;
      return cityIndexOf(tileCodeAt(map.grid[y] || '', x)) === index;
    };
    const rings = innerContours(
      cells,
      radius,
      (x, y) => ({ cx: hex.centerX(x, y), cy: hex.centerY(y) }),
      same,
      inset,
    );
    if (rings.length) entries.push({ cells, rings });
  }
  outlineLoops = { epoch: outlineEpoch, radius: hex.radius, map, entries };
  return entries;
}

/** 把内轮廓画进已经按世界坐标摆好的 ctx。只描和这块范围相交的城。 */
function strokeOutlineRange(ctx, minX, minY, maxX, maxY) {
  const map = editor.map;
  if (!map || !hex || hex.radius < 2) return;
  const entries = ensureOutlineLoops();
  if (!entries.length) return;
  const { radius } = hex;
  const lineWidth = radius * 0.22;
  const stroke = colorWithAlpha('#ffffff', 0.72);
  for (const entry of entries) {
    let hit = false;
    for (const cell of entry.cells) {
      if (cell.x >= minX && cell.x <= maxX && cell.y >= minY && cell.y <= maxY) {
        hit = true;
        break;
      }
    }
    if (!hit) continue;
    ctx.save();
    ctx.beginPath();
    for (const cell of entry.cells) {
      if (cell.x < minX - 1 || cell.x > maxX + 1 || cell.y < minY - 1 || cell.y > maxY + 1) continue;
      traceHex(ctx, hex.centerX(cell.x, cell.y), hex.centerY(cell.y), radius, 1);
    }
    ctx.clip();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const loop of entry.rings) {
      ctx.beginPath();
      ctx.moveTo(loop[0].x, loop[0].y);
      for (let i = 1; i < loop.length; i++) ctx.lineTo(loop[i].x, loop[i].y);
      ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();
  }
}

let focusOutlineCache = { key: '', entries: [] };

/** 把指定城池的内轮廓再描亮一圈。几何按整张地图缓存，平移时只改偏移。 */
function strokeFocusedCityOutlines(ctx, vx, vy, indexes, bakeKey) {
  const map = editor.map;
  if (!map || !hex || hex.radius < 2 || !indexes.length) return;
  const { radius } = hex;
  const key = `${bakeKey}|${indexes.join(',')}`;
  let entries = focusOutlineCache.key === key ? focusOutlineCache.entries : null;
  if (!entries) {
    const body = cities();
    const groups = [];
    const wanted = new Set(indexes);
    for (let y = 0; y < map.height; y++) {
      const row = map.grid[y] || '';
      for (let x = 0; x < map.width; x++) {
        const index = cityIndexOf(tileCodeAt(row, x));
        if (!wanted.has(index) || index < 0 || index >= body.length) continue;
        let bucket = groups[index];
        if (!bucket) {
          bucket = [];
          groups[index] = bucket;
        }
        bucket.push({ x, y });
      }
    }
    const lineWidth = radius * 0.22;
    const inset = lineWidth * 0.5 + radius * 0.06;
    entries = [];
    for (const index of indexes) {
      const cells = groups[index];
      if (!cells || !cells.length) continue;
      const same = (x, y) => {
        if (x < 0 || y < 0 || x >= map.width || y >= map.height) return false;
        return cityIndexOf(tileCodeAt(map.grid[y] || '', x)) === index;
      };
      const rings = innerContours(
        cells,
        radius,
        (x, y) => ({ cx: hex.centerX(x, y), cy: hex.centerY(y) }),
        same,
        inset,
      );
      if (rings.length) entries.push({ cells, rings });
    }
    focusOutlineCache = { key, entries };
  }
  const lineWidth = radius * 0.22 * 1.65;
  for (const item of entries) {
    ctx.save();
    ctx.beginPath();
    for (const cell of item.cells) {
      traceHex(ctx, hex.centerX(cell.x, cell.y) - vx, hex.centerY(cell.y) - vy, radius, 1);
    }
    ctx.clip();
    ctx.strokeStyle = '#fff4c2';
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const loop of item.rings) {
      ctx.beginPath();
      ctx.moveTo(loop[0].x - vx, loop[0].y - vy);
      for (let i = 1; i < loop.length; i++) ctx.lineTo(loop[i].x - vx, loop[i].y - vy);
      ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();
  }
}

function terrainBoundsToken(minX, minY, maxX, maxY) {
  const map = editor.map;
  let hash = editor.hideTerrainLayer ? 1 : 2;
  hash = mixTileKey(hash, map && map.wildTerrain);
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const code = shownTerrainAt(x, y);
      hash = Math.imul(hash, 33) ^ (code ? code.charCodeAt(0) : 0);
    }
  }
  return hash;
}

/** 山、树和装饰会高出格子，清一块时按这个范围，避免留下半截旧图。 */
function cellCoverBox(x, y) {
  const r = hex.radius;
  const cx = hex.centerX(x, y);
  const cy = hex.centerY(y);
  const side = r * 1.8;
  const top = r * 2.8;
  const bottom = r * 1.5;
  return { x: cx - side, y: cy - top, w: side * 2, h: top + bottom };
}

/** 把若干格的地面、城色、地形、装饰和核心标志画进世界坐标系的 ctx。 */
function paintCells(ctx, cells, clip) {
  const map = editor.map;
  if (!map || !hex || !cells.length) return;
  const { radius } = hex;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const cell of cells) {
    if (cell.x < minX) minX = cell.x;
    if (cell.y < minY) minY = cell.y;
    if (cell.x > maxX) maxX = cell.x;
    if (cell.y > maxY) maxY = cell.y;
  }
  ctx.save();
  if (clip) {
    ctx.beginPath();
    ctx.rect(clip.x, clip.y, clip.w, clip.h);
    ctx.clip();
  }
  const backgroundImage = readyMapBackground(map);
  const fullBackground = backgroundModeOfMap(map) === 'full' && !!map.background;
  if (backgroundImage && !fullBackground) {
    paintMapBackground(ctx, map, hex, radius, backgroundImage, cells, cellIsCity);
  }
  if (!editor.hideTerrainLayer) {
    drawGroundBase(ctx, map, {
      radius,
      hex,
      ox: 0,
      oy: 0,
      cacheToken: terrainBoundsToken(minX, minY, maxX, maxY),
      alignWorldPattern: true,
    }, (x, y) => shownTerrainAt(x, y), { minX, minY, maxX, maxY });
  }
  const terrainVisible = (x, y) => (editor.hideTerrainLayer ? TERRAIN_EMPTY : shownTerrainAt(x, y));
  const decorVisible = (x, y) => (editor.hideDecorLayer ? DECOR_EMPTY : decorAt(x, y));
  for (const cell of cells) {
    const shown = terrainVisible(cell.x, cell.y);
    const decor = decorVisible(cell.x, cell.y);
    const cx = hex.centerX(cell.x, cell.y);
    const cy = hex.centerY(cell.y);
    const cityIndex = cityIndexOf(cellChar(cell.x, cell.y));
    if (fullBackground && cityIndex < 0) continue;
    const photoGround = backgroundImage && backgroundCoversCell(map, cell.x, cell.y, cellIsCity) && cityIndex < 0;
    if (shown === TERRAIN_EMPTY && !photoGround) {
      hexPath(ctx, cx, cy, radius, 1.03);
      ctx.fillStyle = cityColorOf(cellChar(cell.x, cell.y));
      ctx.fill();
    }
    if (shown === TERRAIN_EMPTY && decor === DECOR_EMPTY) {
      ctx.strokeStyle = 'rgba(6, 16, 15, 0.62)';
      ctx.lineWidth = 1;
      strokeHexEdges(ctx, cx, cy, radius, (edge) => {
        const n = hexEdgeNeighbor(cell.x, cell.y, edge);
        if (n.x < 0 || n.y < 0 || n.x >= map.width || n.y >= map.height) return false;
        return terrainVisible(n.x, n.y) !== TERRAIN_EMPTY || decorVisible(n.x, n.y) !== DECOR_EMPTY;
      });
    }
  }
  const ordered = cells.slice().sort((a, b) => (a.y - b.y) || (a.x - b.x));
  for (const cell of ordered) {
    if (cellHiddenByBackground(map, cell.x, cell.y, cellIsCity)) continue;
    const cx = hex.centerX(cell.x, cell.y);
    const cy = hex.centerY(cell.y);
    if (!editor.hideTerrainLayer) drawNaturalFeature(ctx, shownTerrainAt(cell.x, cell.y), cx, cy, radius, cell.x, cell.y);
    if (!editor.hideDecorLayer) {
      const decorCodeValue = decorAt(cell.x, cell.y);
      const img = decorImage(decorCodeValue);
      if (img) drawDecorSprite(ctx, img, cx, cy, radius, decorCodeValue);
    }
    const owner = cityIndexOf(cellChar(cell.x, cell.y));
    const covered = (shownTerrainAt(cell.x, cell.y) !== TERRAIN_EMPTY && !editor.hideTerrainLayer)
      || (decorAt(cell.x, cell.y) !== DECOR_EMPTY && !editor.hideDecorLayer);
    if (owner >= 0 && covered) {
      hexPath(ctx, cx, cy, radius, 1.02);
      ctx.fillStyle = colorWithAlpha(cityColorOf(cellChar(cell.x, cell.y)), 0.42);
      ctx.fill();
    }
  }
  ctx.restore();
}

/** 核心标志盖在内轮廓上，城的数量很少，每帧直接画，不放进地形块。 */
function paintLevelMarkers(ctx, vx, vy, cssW, cssH) {
  const map = editor.map;
  if (!map || !hex) return;
  const { radius } = hex;
  for (const city of cities()) {
    if (city.x === null || city.y === null || city.x === undefined || city.y === undefined) continue;
    const cx = hex.centerX(city.x, city.y) - vx;
    const cy = hex.centerY(city.y) - vy;
    if (cx < -radius * 3 || cx > cssW + radius * 3 || cy < -radius * 4 || cy > cssH + radius * 3) continue;
    const level = Math.max(1, Math.min(10, Number(city.level) || 1));
    const code = levelMarkerCodeOf(map.levelMarkers, level);
    const markerImg = code ? decorImage(code) : null;
    if (!drawLevelMarkerSprite(ctx, markerImg, cx, cy, radius)) {
      drawCityLevelIcon(ctx, cx, cy, Math.max(3, radius * 0.62), level);
    }
  }
}

function tileFrame(tx, ty) {
  const map = editor.map;
  const x0 = tx * TILE_COLS;
  const y0 = ty * TILE_ROWS;
  const x1 = Math.min(map.width - 1, x0 + TILE_COLS - 1);
  const y1 = Math.min(map.height - 1, y0 + TILE_ROWS - 1);
  const dx0 = Math.max(0, x0 - TILE_PAD_CELLS);
  const dy0 = Math.max(0, y0 - TILE_PAD_CELLS);
  const dx1 = Math.min(map.width - 1, x1 + TILE_PAD_CELLS);
  const dy1 = Math.min(map.height - 1, y1 + TILE_PAD_CELLS);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let y = dy0; y <= dy1; y++) {
    for (let x = dx0; x <= dx1; x++) {
      const box = cellCoverBox(x, y);
      if (box.x < minX) minX = box.x;
      if (box.y < minY) minY = box.y;
      if (box.x + box.w > maxX) maxX = box.x + box.w;
      if (box.y + box.h > maxY) maxY = box.y + box.h;
    }
  }
  return {
    x0, y0, x1, y1, dx0, dy0, dx1, dy1,
    originX: minX,
    originY: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

function tileWorldMatrix(tile, dpr) {
  const frame = tile.frame;
  return [dpr, 0, 0, dpr, -frame.originX * dpr, -frame.originY * dpr];
}

function cellsInRect(x0, y0, x1, y1) {
  const map = editor.map;
  const cells = [];
  const left = Math.max(0, x0);
  const top = Math.max(0, y0);
  const right = Math.min(map.width - 1, x1);
  const bottom = Math.min(map.height - 1, y1);
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) cells.push({ x, y });
  }
  return cells;
}

function paintTileCanvas(tile, canvas, kind) {
  const dpr = tile.dpr;
  const frame = tile.frame;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(...tileWorldMatrix(tile, dpr));
  if (kind === 'outline') {
    strokeOutlineRange(ctx, frame.x0, frame.y0, frame.x1, frame.y1);
  } else {
    paintCells(ctx, cellsInRect(frame.dx0, frame.dy0, frame.dx1, frame.dy1), null);
  }
  return ctx;
}

function makeTileCanvas(store, tx, ty) {
  const frame = tileFrame(tx, ty);
  const dpr = store.dpr;
  const pw = Math.max(1, Math.ceil(frame.width * dpr));
  const ph = Math.max(1, Math.ceil(frame.height * dpr));
  const canvas = document.createElement('canvas');
  canvas.width = pw;
  canvas.height = ph;
  const outline = document.createElement('canvas');
  outline.width = pw;
  outline.height = ph;
  const tile = { tx, ty, frame, dpr, canvas, outline, outlineEpoch: -1 };
  paintTileCanvas(tile, canvas, 'content');
  return tile;
}

function sameTileContent(store) {
  const map = editor.map;
  if (!store || !map) return false;
  return store.map === map
    && store.width === map.width
    && store.height === map.height
    && store.dpr === Number(refs.mapCanvas.dataset.dpr || 1)
    && store.epoch === spriteEpoch
    && store.hideT === !!editor.hideTerrainLayer
    && store.hideD === !!editor.hideDecorLayer
    && store.showWild === !!editor.showWildLayer
    && store.wild === (map.wildTerrain || '')
    && store.background === mapBackgroundKey(map)
    && store.style === cityStyleKey(map);
}

function freshTileStore() {
  const map = editor.map;
  return {
    map,
    width: map.width,
    height: map.height,
    radius: hex.radius,
    dpr: Number(refs.mapCanvas.dataset.dpr || 1),
    epoch: spriteEpoch,
    hideT: !!editor.hideTerrainLayer,
    hideD: !!editor.hideDecorLayer,
    showWild: !!editor.showWildLayer,
    wild: map.wildTerrain || '',
    background: mapBackgroundKey(map),
    style: cityStyleKey(map),
    tiles: new Map(),
  };
}

function ensureTileStore() {
  if (sameTileContent(mapTiles) && mapTiles.radius === hex.radius) return mapTiles;
  if (sameTileContent(mapTiles) && mapTiles.tiles.size) scaledTiles = mapTiles;
  else if (!sameTileContent(scaledTiles)) scaledTiles = null;
  mapTiles = freshTileStore();
  return mapTiles;
}

function zoomPreviewStore() {
  if (sameTileContent(mapTiles) && mapTiles.radius !== hex.radius && mapTiles.tiles.size) return mapTiles;
  if (sameTileContent(scaledTiles) && scaledTiles.radius !== hex.radius && scaledTiles.tiles.size) return scaledTiles;
  return null;
}

function tileKeyOf(tx, ty) {
  return `${tx}:${ty}`;
}

function tilesForCell(x, y) {
  const map = editor.map;
  const out = [];
  const tx0 = Math.floor((x - TILE_PAD_CELLS) / TILE_COLS);
  const tx1 = Math.floor((x + TILE_PAD_CELLS) / TILE_COLS);
  const ty0 = Math.floor((y - TILE_PAD_CELLS) / TILE_ROWS);
  const ty1 = Math.floor((y + TILE_PAD_CELLS) / TILE_ROWS);
  const maxTx = Math.floor((map.width - 1) / TILE_COLS);
  const maxTy = Math.floor((map.height - 1) / TILE_ROWS);
  for (let ty = ty0; ty <= ty1; ty++) {
    if (ty < 0 || ty > maxTy) continue;
    for (let tx = tx0; tx <= tx1; tx++) {
      if (tx < 0 || tx > maxTx) continue;
      out.push({ tx, ty });
    }
  }
  return out;
}

function ensureTile(store, tx, ty) {
  const key = tileKeyOf(tx, ty);
  let tile = store.tiles.get(key);
  if (tile) return tile;
  tile = makeTileCanvas(store, tx, ty);
  store.tiles.set(key, tile);
  return tile;
}

function ensureTileOutline(tile) {
  if (tile.outlineEpoch === outlineEpoch) return;
  paintTileCanvas(tile, tile.outline, 'outline');
  tile.outlineEpoch = outlineEpoch;
}

function patchTile(tile, seeds) {
  const map = editor.map;
  const seen = new Set();
  const cells = [];
  let clip = null;
  for (const seed of seeds) {
    const box = cellCoverBox(seed.x, seed.y);
    const right = box.x + box.w;
    const bottom = box.y + box.h;
    clip = clip
      ? {
        x: Math.min(clip.x, box.x),
        y: Math.min(clip.y, box.y),
        r: Math.max(clip.r, right),
        b: Math.max(clip.b, bottom),
      }
      : { x: box.x, y: box.y, r: right, b: bottom };
    for (let y = seed.y - TILE_PAD_CELLS; y <= seed.y + TILE_PAD_CELLS; y++) {
      for (let x = seed.x - TILE_PAD_CELLS; x <= seed.x + TILE_PAD_CELLS; x++) {
        if (x < 0 || y < 0 || x >= map.width || y >= map.height) continue;
        const id = `${x},${y}`;
        if (seen.has(id)) continue;
        seen.add(id);
        cells.push({ x, y });
      }
    }
  }
  clip.w = clip.r - clip.x;
  clip.h = clip.b - clip.y;
  const ctx = tile.canvas.getContext('2d');
  ctx.setTransform(...tileWorldMatrix(tile, tile.dpr));
  ctx.clearRect(clip.x, clip.y, clip.w, clip.h);
  paintCells(ctx, cells, clip);
}

function queueCellRefresh(x, y, outline) {
  pendingCells.push({ x, y, outline: !!outline });
  scheduleDraw();
}

function flushPendingPaints() {
  if (!pendingCells.length || !editor.map || !hex) return;
  const batch = pendingCells;
  pendingCells = [];
  let outlines = false;
  const store = ensureTileStore();
  const groups = new Map();
  for (const item of batch) {
    if (item.outline) outlines = true;
    for (const pos of tilesForCell(item.x, item.y)) {
      const key = tileKeyOf(pos.tx, pos.ty);
      let group = groups.get(key);
      if (!group) {
        group = { tx: pos.tx, ty: pos.ty, cells: [] };
        groups.set(key, group);
      }
      group.cells.push(item);
    }
  }
  for (const group of groups.values()) {
    const key = tileKeyOf(group.tx, group.ty);
    const existed = store.tiles.has(key);
    if (!existed) ensureTile(store, group.tx, group.ty);
    else patchTile(store.tiles.get(key), group.cells);
  }
  if (outlines) bumpOutlines();
}

let tileClipCache = null;

function tileCorePath(tx, ty) {
  const map = editor.map;
  if (!tileClipCache || tileClipCache.radius !== hex.radius || tileClipCache.map !== map) {
    tileClipCache = { radius: hex.radius, map, paths: new Map() };
  }
  const key = tileKeyOf(tx, ty);
  let path = tileClipCache.paths.get(key);
  if (path) return path;
  path = new Path2D();
  const x0 = tx * TILE_COLS;
  const y0 = ty * TILE_ROWS;
  const x1 = Math.min(map.width - 1, x0 + TILE_COLS - 1);
  const y1 = Math.min(map.height - 1, y0 + TILE_ROWS - 1);
  const { radius } = hex;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) traceHex(path, hex.centerX(x, y), hex.centerY(y), radius, 1.02);
  }
  tileClipCache.paths.set(key, path);
  return path;
}

function blitTile(ctx, tile, vx, vy, scale, withOutline) {
  const frame = tile.frame;
  const s = scale || 1;
  ctx.save();
  ctx.translate(-vx, -vy);
  ctx.clip(tileCorePath(tile.tx, tile.ty));
  ctx.translate(vx, vy);
  ctx.drawImage(
    tile.canvas,
    frame.originX * s - vx,
    frame.originY * s - vy,
    frame.width * s,
    frame.height * s,
  );
  if (s === 1 && withOutline) ensureTileOutline(tile);
  if (tile.outline.width && tile.outlineEpoch === outlineEpoch) {
    ctx.drawImage(
      tile.outline,
      frame.originX * s - vx,
      frame.originY * s - vy,
      frame.width * s,
      frame.height * s,
    );
  }
  ctx.restore();
}

function visibleTileRange(vx, vy, cssW, cssH) {
  const map = editor.map;
  const rowFrom = Math.max(0, Math.floor((vy - hex.radius) / hex.rowStep) - 1);
  const rowTo = Math.min(map.height - 1, Math.ceil((vy + cssH) / hex.rowStep) + 1);
  const colFrom = Math.max(0, Math.floor(vx / hex.colStep) - 2);
  const colTo = Math.min(map.width - 1, Math.ceil((vx + cssW) / hex.colStep) + 2);
  return {
    tx0: Math.floor(colFrom / TILE_COLS),
    tx1: Math.floor(Math.max(colFrom, colTo) / TILE_COLS),
    ty0: Math.floor(rowFrom / TILE_ROWS),
    ty1: Math.floor(Math.max(rowFrom, rowTo) / TILE_ROWS),
  };
}

function drawVisibleTiles(ctx, vx, vy, cssW, cssH) {
  const range = visibleTileRange(vx, vy, cssW, cssH);
  const preview = zoomPreviewStore();
  if (zoomTimer && preview) {
    const scale = hex.radius / preview.radius;
    for (let ty = range.ty0; ty <= range.ty1; ty++) {
      for (let tx = range.tx0; tx <= range.tx1; tx++) {
        const tile = preview.tiles.get(tileKeyOf(tx, ty));
        if (tile) blitTile(ctx, tile, vx, vy, scale, false);
      }
    }
    return;
  }
  const store = ensureTileStore();
  const fallback = scaledTiles && scaledTiles.radius !== hex.radius && sameTileContent(scaledTiles) ? scaledTiles : null;
  const fallbackScale = fallback ? hex.radius / fallback.radius : 1;
  const holes = [];
  const stale = [];
  const rowStart = fallback ? range.ty1 : range.ty0;
  const rowEnd = fallback ? range.ty0 - 1 : range.ty1 + 1;
  const rowStep = fallback ? -1 : 1;
  for (let ty = rowStart; ty !== rowEnd; ty += rowStep) {
    for (let tx = range.tx0; tx <= range.tx1; tx++) {
      const key = tileKeyOf(tx, ty);
      if (store.tiles.has(key)) continue;
      const old = fallback && fallback.tiles.get(key);
      if (old) stale.push({ tx, ty });
      else holes.push({ tx, ty });
    }
  }
  const started = performance.now();
  const slice = 14;
  let index = 0;
  while (index < holes.length && (index === 0 || performance.now() - started < slice)) {
    ensureTile(store, holes[index].tx, holes[index].ty);
    index += 1;
  }
  const holesLeft = index < holes.length;
  if (!holesLeft) {
    let sharpened = 0;
    while (sharpened < stale.length && (sharpened === 0 || performance.now() - started < slice)) {
      ensureTile(store, stale[sharpened].tx, stale[sharpened].ty);
      sharpened += 1;
    }
  }
  let outlineLeft = false;
  const paintOutline = !holesLeft && stale.every((item) => store.tiles.has(tileKeyOf(item.tx, item.ty)));
  for (let ty = range.ty0; ty <= range.ty1; ty++) {
    for (let tx = range.tx0; tx <= range.tx1; tx++) {
      const key = tileKeyOf(tx, ty);
      const tile = store.tiles.get(key);
      if (tile) {
        const wantOutline = paintOutline && tile.outlineEpoch !== outlineEpoch && performance.now() - started < slice;
        if (paintOutline && tile.outlineEpoch !== outlineEpoch && !wantOutline) outlineLeft = true;
        if (wantOutline) ensureTileOutline(tile);
        blitTile(ctx, tile, vx, vy, 1, false);
      } else if (fallback) {
        const old = fallback.tiles.get(key);
        if (old) blitTile(ctx, old, vx, vy, fallbackScale, false);
      }
    }
  }
  const staleLeft = stale.some((item) => !store.tiles.has(tileKeyOf(item.tx, item.ty)));
  if (holesLeft || staleLeft || outlineLeft) scheduleDraw();
}

function ensureGridTile(dpr) {
  const radius = hex.radius;
  const cols = 12;
  const rows = 8;
  const periodX = hex.colStep * cols;
  const periodY = hex.rowStep * rows;
  const key = `${radius}|${Math.round(dpr * 100)}`;
  if (gridTile && gridTile.key === key) return gridTile;
  const pad = radius * 2;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil((periodX + pad * 2) * dpr));
  canvas.height = Math.max(1, Math.ceil((periodY + pad * 2) * dpr));
  const bctx = canvas.getContext('2d');
  bctx.setTransform(dpr, 0, 0, dpr, pad * dpr, pad * dpr);
  bctx.beginPath();
  bctx.rect(0, 0, periodX, periodY);
  bctx.clip();
  bctx.beginPath();
  for (let y = -2; y <= rows + 2; y++) {
    for (let x = -2; x <= cols + 2; x++) traceHex(bctx, hex.centerX(x, y), hex.centerY(y), radius, 1);
  }
  bctx.strokeStyle = 'rgba(63, 224, 200, 0.07)';
  bctx.lineWidth = 1;
  bctx.stroke();
  gridTile = { canvas, key, periodX, periodY, pad };
  return gridTile;
}

function strokeOutsideGrid(ctx, cssW, cssH, dpr) {
  const tile = ensureGridTile(dpr);
  const vx = editor.view.x;
  const vy = editor.view.y;
  const destW = tile.periodX + tile.pad * 2;
  const destH = tile.periodY + tile.pad * 2;
  const startX = Math.floor(vx / tile.periodX) * tile.periodX;
  const startY = Math.floor(vy / tile.periodY) * tile.periodY;
  for (let wy = startY; wy < vy + cssH; wy += tile.periodY) {
    for (let wx = startX; wx < vx + cssW; wx += tile.periodX) {
      ctx.drawImage(tile.canvas, wx - vx - tile.pad, wy - vy - tile.pad, destW, destH);
    }
  }
}

function syncAttrMarks() {
  const btn = document.getElementById('toggleAttrMarksBtn');
  if (!btn) return;
  btn.textContent = editor.attrMarksHidden ? '显示属性' : '隐藏属性';
  btn.setAttribute('aria-pressed', editor.attrMarksHidden ? 'true' : 'false');
}

function paintCellAttrs(ctx, vx, vy) {
  const map = editor.map;
  if (!map || !hex || editor.attrMarksHidden) return;
  const rows = cellAttrRows(map);
  const { radius } = hex;
  ctx.save();
  forEachMapCell(vx, vy, { cssW: refs.mapCanvas.clientWidth, cssH: refs.mapCanvas.clientHeight }, (x, y, cx, cy) => {
    const flags = cellAttrAt(rows, x, y);
    if (!flags) return;
    drawCellAttrIcons(ctx, cx, cy, radius, flags);
  });
  ctx.restore();
}

function drawMap() {
  const map = editor.map;
  const c = refs.mapCanvas;
  if (!c) return;
  const ctx = c.getContext('2d');
  const dpr = Number(c.dataset.dpr || 1);
  const cssW = c.clientWidth;
  const cssH = c.clientHeight;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#06100f';
  ctx.fillRect(0, 0, cssW, cssH);
  if (!map || !hex) return;

  const { radius } = hex;
  const vx = editor.view.x;
  const vy = editor.view.y;
  const view = { cssW, cssH };
  flushPendingPaints();
  strokeOutsideGrid(ctx, cssW, cssH, dpr);
  const fullImage = backgroundModeOfMap(map) === 'full' ? readyMapBackground(map) : null;
  if (fullImage) {
    ctx.save();
    ctx.translate(-vx, -vy);
    paintMapBackground(ctx, map, hex, radius, fullImage, null, cellIsCity);
    ctx.restore();
  }
  drawVisibleTiles(ctx, vx, vy, cssW, cssH);
  paintLevelMarkers(ctx, vx, vy, cssW, cssH);
  paintCellAttrs(ctx, vx, vy);

  const flashNow = performance.now();
  const locateCity = editor.cityLocateId
    ? cities().find((city) => city.id === editor.cityLocateId)
    : null;
  if (editor.cityLocateId && !locateCity) editor.cityLocateId = null;
  const flashCity = locateCity || (editor.cityFlash && flashNow < editor.cityFlash.until
    ? cities().find((city) => city.id === editor.cityFlash.cityId)
    : null);
  const flashChar = flashCity ? cityChar(cities().indexOf(flashCity)) : '';
  const flashAlpha = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(flashNow / 90));
  const copyPickIdx = editor.layoutCopyMode === 'pick' && editor.hover
    ? cityIndexOf(cellChar(editor.hover.x, editor.hover.y))
    : -1;
  const copyPickChar = copyPickIdx >= 0 ? cityChar(copyPickIdx) : '';
  const pastePreview = editor.layoutCopyMode === 'paste' && editor.hover
    ? buildPastePlacement(editor.hover)
    : null;

  if (copyPickChar || flashChar) {
    forEachMapCell(vx, vy, view, (x, y, cx, cy) => {
      if (cx < -radius * 3 || cx > cssW + radius * 3 || cy < -radius * 3 || cy > cssH + radius * 3) return;
      const ch = cellChar(x, y);
      if (copyPickChar && ch === copyPickChar) {
        hexPath(ctx, cx, cy, radius, 1.01);
        ctx.fillStyle = 'rgba(255, 236, 150, 0.18)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 236, 150, 0.95)';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }
      if (flashChar && ch === flashChar) {
        hexPath(ctx, cx, cy, radius, 1.01);
        ctx.strokeStyle = `rgba(255, 236, 150, ${flashAlpha})`;
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }
    });
  }

  if (flashCity) {
    const cx = hex.centerX(flashCity.x, flashCity.y) - vx;
    const cy = hex.centerY(flashCity.y) - vy;
    if (flashCity.x !== null && flashCity.x !== undefined && flashCity.y !== null && flashCity.y !== undefined) {
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(3, radius * 0.62) + 5, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255, 236, 150, ${flashAlpha})`;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  if (pastePreview) {
    const previewFill = pastePreview.valid ? 'rgba(124, 242, 192, 0.20)' : 'rgba(239, 107, 107, 0.22)';
    const previewStroke = pastePreview.valid ? 'rgba(124, 242, 192, 0.95)' : 'rgba(239, 107, 107, 0.95)';
    for (const item of pastePreview.cells) {
      const cx = hex.centerX(item.x, item.y) - vx;
      const cy = hex.centerY(item.y) - vy;
      if (cx < -radius * 3 || cx > cssW + radius * 3) continue;
      if (cy < -radius * 3 || cy > cssH + radius * 3) continue;
      hexPath(ctx, cx, cy, radius, 1.01);
      ctx.fillStyle = previewFill;
      ctx.fill();
      ctx.strokeStyle = previewStroke;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    if (pastePreview.core) {
      const cx = hex.centerX(pastePreview.core.x, pastePreview.core.y) - vx;
      const cy = hex.centerY(pastePreview.core.y) - vy;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(3, radius * 0.62), 0, Math.PI * 2);
      ctx.fillStyle = previewStroke;
      ctx.fill();
    }
  }

  const focusIndexes = focusedCityIndexes();
  if (focusIndexes && focusIndexes.length) {
    strokeFocusedCityOutlines(ctx, vx, vy, focusIndexes, `${radius}|${outlineEpoch}|${spriteEpoch}`);
  }

  if (editor.hover) {
    const { x, y } = editor.hover;
    const cx = hex.centerX(x, y) - vx;
    const cy = hex.centerY(y) - vy;
    hexPath(ctx, cx, cy, radius, 1);
    ctx.strokeStyle = 'rgba(63, 224, 200, 0.95)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  const keepFlashing = !!editor.cityLocateId || !!(editor.cityFlash && performance.now() < editor.cityFlash.until);
  if (keepFlashing) {
    if (!editor.flashRaf) {
      editor.flashRaf = requestAnimationFrame(() => {
        editor.flashRaf = 0;
        drawMap();
      });
    }
  } else if (editor.cityFlash && performance.now() >= editor.cityFlash.until) {
    editor.cityFlash = null;
    drawMap();
  }
}

/** 落笔到当前网格之外的格子时，四边补格子（坐标整体平移，画面不跳）。
 *  返回本次补格造成的坐标位移 {left, top}，调用方要把手里的 cell 同步挪过去；失败返回 null。 */
function ensureCell(x, y) {
  const map = editor.map;
  if (!map || !hex) return null;
  let left = 0;
  let top = 0;
  let right = 0;
  let bottom = 0;
  if (x < 0) left = -x;
  if (y < 0) top = -y;
  if (x >= map.width) right = x - map.width + 1;
  if (y >= map.height) bottom = y - map.height + 1;
  if (!left && !top && !right && !bottom) return { left: 0, top: 0 };

  const nextW = map.width + left + right;
  const nextH = map.height + top + bottom;
  if (nextW > MAX_EDIT_SPAN || nextH > MAX_EDIT_SPAN) return null;

  const fullRow = EMPTY_CODE.repeat(nextW);
  const grid = [];
  for (let i = 0; i < top; i++) grid.push(fullRow);
  for (let yy = 0; yy < map.height; yy++) {
    const codes = rowCodes(map.grid[yy], map.width);
    grid.push(EMPTY_CODE.repeat(left) + codes.join('') + EMPTY_CODE.repeat(right));
  }
  for (let i = 0; i < bottom; i++) grid.push(fullRow);

  expandTerrain(map, left, top, right, bottom);
  expandDecor(map, left, top, right, bottom);
  expandCellAttrs(map, left, top, right, bottom);
  map.grid = grid;
  map.width = nextW;
  map.height = nextH;
  for (const city of cities()) {
    if (city.x !== null && city.x !== undefined) city.x += left;
    if (city.y !== null && city.y !== undefined) city.y += top;
  }
  // 视口跟着平移，保证已有画面不动
  editor.view.x += left * hex.colStep;
  editor.view.y += top * hex.rowStep;
  hex = hexMetrics(map.width, map.height, hex.radius);
  editor.hover = null;
  return { left, top };
}

/** 保存范围：城池领地，加上城外单独涂上的地形、装饰和格子属性。 */
function contentBoundsOf(map) {
  if (!map) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const consider = (x, y) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  for (let y = 0; y < map.height; y++) {
    const row = map.grid[y] || '';
    for (let x = 0; x < map.width; x++) {
      const code = tileCodeAt(row, x);
      if (!code || code === EMPTY_CODE) continue;
      consider(x, y);
    }
  }
  const terrain = terrainRows(map);
  const decor = decorRows(map);
  const attrs = cellAttrRows(map);
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      if (terrainCodeAt(terrain[y], x) === TERRAIN_EMPTY
        && decorCodeAt(decor[y], x) === DECOR_EMPTY
        && !cellAttrAt(attrs, x, y)) continue;
      consider(x, y);
    }
  }
  if (minX === Infinity) return null;
  return { minX, minY, maxX, maxY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

function contentBounds() {
  return contentBoundsOf(editor.map);
}

/** 按当前编辑内容算出可保存的裁切结果，不改编辑器里的原地图。 */
function croppedMapPayload(map, name) {
  const bounds = contentBoundsOf(map);
  if (!bounds) return null;
  const PAD = 2;
  const left = bounds.minX - PAD;
  const top = bounds.minY - PAD;
  const right = bounds.maxX + PAD;
  const bottom = bounds.maxY + PAD;
  const width = right - left + 1;
  const height = bottom - top + 1;
  const grid = [];
  for (let y = top; y <= bottom; y++) {
    const codes = y < 0 || y >= map.height ? [] : rowCodes(map.grid[y], map.width);
    const seg = [];
    for (let x = left; x <= right; x++) {
      seg.push(x < 0 || x >= map.width ? EMPTY_CODE : codes[x] || EMPTY_CODE);
    }
    grid.push(seg.join(''));
  }
  const cities = (map.cities || []).map((city) => {
    const copy = { ...city };
    if (copy.x !== null && copy.x !== undefined) copy.x -= left;
    if (copy.y !== null && copy.y !== undefined) copy.y -= top;
    return copy;
  });
  const levelMarkers = ensureLevelMarkers(map.levelMarkers, cities);
  return {
    name,
    width,
    height,
    grid,
    terrain: sliceTerrain(map, left, top, width, height),
    wildTerrain: normalizeWildTerrain(map.wildTerrain),
    background: map.background || '',
    backgroundMode: backgroundModeOfMap(map),
    decor: sliceDecor(map, left, top, width, height),
    cellAttrs: sliceCellAttrs(map, left, top, width, height),
    levelMarkers,
    cities,
    levels: createdLevelNumbers(levelMarkers).map((level) => ({ level })),
    padded: PAD,
  };
}

/** 按领地和城外涂抹的外缘裁掉四周空地，尺寸/坐标一起更新 */
function cropToContent() {
  const map = editor.map;
  const bounds = contentBounds();
  if (!map || !bounds) return null;
  // 最外圈领地之外再留两排（两列）空地当边缘，客户端看到的是完整可走的地图范围
  const PAD = 2;
  const left = bounds.minX - PAD;
  const top = bounds.minY - PAD;
  const right = bounds.maxX + PAD;
  const bottom = bounds.maxY + PAD;
  const nextW = right - left + 1;
  const nextH = bottom - top + 1;
  const grid = [];
  for (let y = top; y <= bottom; y++) {
    const codes = y < 0 || y >= map.height ? [] : rowCodes(map.grid[y], map.width);
    const seg = [];
    for (let x = left; x <= right; x++) {
      seg.push(x < 0 || x >= map.width ? EMPTY_CODE : codes[x] || EMPTY_CODE);
    }
    grid.push(seg.join(''));
  }
  map.terrain = sliceTerrain(map, left, top, nextW, nextH);
  map.decor = sliceDecor(map, left, top, nextW, nextH);
  map.cellAttrs = sliceCellAttrs(map, left, top, nextW, nextH);
  map.grid = grid;
  map.width = nextW;
  map.height = nextH;
  for (const city of cities()) {
    if (city.x !== null && city.x !== undefined) city.x -= left;
    if (city.y !== null && city.y !== undefined) city.y -= top;
  }
  hex = hexMetrics(map.width, map.height, hex.radius);
  editor.viewReady = false;
  fitCanvas();
  return { width: nextW, height: nextH, padded: PAD };
}

function eventCell(evt) {
  if (!editor.map || !hex || !evt) return null;
  const rect = refs.mapCanvas.getBoundingClientRect();
  return pxToCell(evt.clientX - rect.left, evt.clientY - rect.top);
}

function paintAt(evt) {
  const map = editor.map;
  if (!map || !hex || mapEditBlocked) return;
  const rect = refs.mapCanvas.getBoundingClientRect();
  const cell = pxToCell(evt.clientX - rect.left, evt.clientY - rect.top);
  if (!cell) return;

  const before = cellChar(cell.x, cell.y);
  const index = cityIndexOf(before);
  const body = cities();

  if (editor.tool === 'decor') {
    if (cell.x < 0 || cell.y < 0 || cell.x >= map.width || cell.y >= map.height) return;
    const code = editor.decorCode || DECOR_EMPTY;
    if (decorAt(cell.x, cell.y) === code) return;
    setDecorAt(cell.x, cell.y, code);
    scheduleMeta();
  } else if (editor.tool === 'terrain') {
    // 地形只是贴图，不能把画布外的空位补成新格子
    if (cell.x < 0 || cell.y < 0 || cell.x >= map.width || cell.y >= map.height) return;
    const code = editor.terrainCode || TERRAIN_EMPTY;
    if (terrainAt(cell.x, cell.y) === code) return;
    setTerrainAt(cell.x, cell.y, code);
    scheduleMeta();
  } else if (editor.tool === 'erase') {
    if (before === EMPTY_CODE || before === EMPTY_TILE) return;
    const codes = rowCodes(map.grid[cell.y], map.width);
    codes[cell.x] = EMPTY_CODE;
    map.grid[cell.y] = codes.join('');
    // 被擦掉的格子如果正是某城核心点，核心一并清除
    for (const city of body) {
      if (city.x === cell.x && city.y === cell.y) {
        city.x = null;
        city.y = null;
      }
    }
    scheduleMeta();
  } else if (editor.tool === 'attr') {
    const shift = ensureCell(cell.x, cell.y);
    if (!shift) return;
    cell.x += shift.left;
    cell.y += shift.top;
    const rows = cellAttrRows(editor.map);
    let flags = editor.attrBrush === 'clear' ? 0 : cellAttrAt(rows, cell.x, cell.y);
    if (editor.attrBrush === 'march') flags |= CELL_MARCH;
    else if (editor.attrBrush === 'build') flags |= CELL_BUILD;
    else if (editor.attrBrush === 'slow') flags |= CELL_SLOW;
    withCellAttr(rows, cell.x, cell.y, flags);
    scheduleMeta();
  } else if (editor.tool === 'shrink') {
    const cityIdx = body.findIndex((c) => c.id === editor.cityId);
    if (cityIdx < 0) return;
    if (cell.x < 0 || cell.y < 0 || cell.y >= map.height || cell.x >= map.width) return;
    if (index !== cityIdx) return;
    const codes = rowCodes(map.grid[cell.y], map.width);
    codes[cell.x] = EMPTY_CODE;
    map.grid[cell.y] = codes.join('');
    const city = body[cityIdx];
    if (city && city.x === cell.x && city.y === cell.y) {
      city.x = null;
      city.y = null;
      renderCities();
    }
    scheduleMeta();
  } else if (editor.tool === 'city') {
    const cityIdx = body.findIndex((c) => c.id === editor.cityId);
    if (cityIdx < 0) return;
    const ch = cityChar(cityIdx);
    // 覆盖别的城核心格时，先清掉那座城的核心（一城只能一个核心，且核心必须在本城领地）
    if (index >= 0 && index !== cityIdx) {
      const other = body[index];
      if (other && other.x === cell.x && other.y === cell.y) {
        other.x = null;
        other.y = null;
      }
    }
    if (before === ch) return;
    const shift = ensureCell(cell.x, cell.y);
    if (!shift) return;
    // 补格会让所有坐标整体平移，手里的 cell 必须跟着挪，否则会涂到隔壁格
    cell.x += shift.left;
    cell.y += shift.top;
    const codes = rowCodes(map.grid[cell.y], map.width);
    codes[cell.x] = ch;
    map.grid[cell.y] = codes.join('');
    scheduleMeta();
  } else if (editor.tool === 'core') {
    const city = selectedCity();
    if (!city) return;
    const cityIdx = body.indexOf(city);
    if (index !== cityIdx) {
      const message = '核心点必须落在该城的领地内：先用「增加领地」把这一格涂成它的颜色';
      showMapStatus(message);
      toast(message, 'error');
      return;
    }
    if (city.x === cell.x && city.y === cell.y) return;
    city.x = cell.x;
    city.y = cell.y;
    renderCities();
    scheduleDraw();
    return;
  }

  const touchOutline = editor.tool === 'erase' || editor.tool === 'shrink' || editor.tool === 'city';
  if (editor.tool === 'attr') scheduleDraw();
  else queueCellRefresh(cell.x, cell.y, touchOutline);
}

function updateHover(evt) {
  if (!editor.map || !hex || editor.panning) return;
  const rect = refs.mapCanvas.getBoundingClientRect();
  const cell = pxToCell(evt.clientX - rect.left, evt.clientY - rect.top);
  const same =
    (!cell && !editor.hover) ||
    (cell && editor.hover && cell.x === editor.hover.x && cell.y === editor.hover.y);
  if (same) return;
  editor.hover = cell;
  scheduleDraw();
}
let metaTimer = null;
function scheduleMeta() {
  if (metaTimer) return;
  metaTimer = setTimeout(() => {
    metaTimer = null;
    renderMapMeta();
  }, 120);
}

function renderMapMeta() {
  if (!editor.map) return;
}

let mapStatusTimer = null;
function showMapStatus(text, kind = 'warn', persist = false) {
  const node = refs.mapStatus;
  if (!node) return;
  if (mapStatusTimer) {
    clearTimeout(mapStatusTimer);
    mapStatusTimer = null;
  }
  const message = String(text || '').trim();
  node.className = `map-head-status${message ? (kind === 'ok' ? ' ok' : ' warn') : ''}`;
  node.textContent = message;
  node.hidden = !message;
  if (!message || persist) return;
  mapStatusTimer = setTimeout(() => {
    mapStatusTimer = null;
    node.textContent = '';
    node.hidden = true;
  }, 3000);
}

function clearMapStatus() {
  showMapStatus('');
}

function closeMapRename() {
  const modal = document.getElementById('mapRenameModal');
  if (modal) modal.hidden = true;
}

function openMapRename() {
  if (!editor.map || mapEditDenied()) {
    if (!editor.map) toast('请先选择地图', 'error');
    return;
  }
  const modal = document.getElementById('mapRenameModal');
  const input = document.getElementById('mapRenameInput');
  if (!modal || !input) return;
  input.value = editor.map.name || '';
  modal.hidden = false;
  input.focus();
  input.select();
}

async function renameMap(raw) {
  if (!editor.map || mapEditDenied()) {
    if (!editor.map) toast('请先选择地图', 'error');
    return;
  }
  const name = String(raw || '').trim().slice(0, 6);
  if (!name) {
    toast('请填写地图名称', 'error');
    return;
  }
  const data = await api(`/maps/${encodeURIComponent(editor.map.id)}/rename`, {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
  const next = data.map && data.map.name ? data.map.name : name;
  editor.map.name = next;
  if (snapshot && Array.isArray(data.maps)) snapshot.maps = data.maps;
  else if (snapshot && Array.isArray(snapshot.maps)) {
    const row = snapshot.maps.find((item) => item.id === editor.map.id);
    if (row) row.name = next;
  }
  renderMapList();
  closeMapRename();
  toast(`已重命名为 ${next}`);
}

function setMapPickerOpen(open) {
  const menu = refs.mapList;
  const btn = refs.mapPickerBtn;
  if (!menu || !btn) return;
  menu.hidden = !open;
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function renderMapList() {
  const menu = refs.mapList;
  if (!menu) return;
  menu.innerHTML = '';
  const maps = snapshot && Array.isArray(snapshot.maps) ? snapshot.maps : [];
  const current = editor.map ? maps.find((item) => item.id === editor.map.id) : null;
  const label = refs.mapPickerBtn && refs.mapPickerBtn.querySelector('.map-picker-label');
  if (label) label.textContent = current ? current.name : (maps.length ? '选择地图' : '暂无地图');
  if (refs.mapPickerBtn) {
    refs.mapPickerBtn.title = current ? current.name : '选择要编辑的地图';
  }
  if (!maps.length) {
    const empty = document.createElement('li');
    empty.className = 'map-picker-empty';
    empty.textContent = '还没有地图';
    menu.append(empty);
    return;
  }
  for (const m of maps) {
    const item = document.createElement('li');
    item.className = `map-item${editor.map && editor.map.id === m.id ? ' active' : ''}`;
    item.setAttribute('role', 'option');
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'map-item-open';
    const name = document.createElement('span');
    name.textContent = m.name;
    const meta = document.createElement('small');
    meta.textContent = `${m.width}×${m.height}`;
    open.append(name, meta);
    open.addEventListener('click', () => {
      setMapPickerOpen(false);
      if (editor.map && editor.map.id === m.id) return;
      loadMap(m.id).catch((e) => toastUnlessEditExpired(e));
    });
    const exp = document.createElement('button');
    exp.type = 'button';
    exp.className = 'map-item-export';
    exp.textContent = '导出';
    exp.title = `导出「${m.name}」`;
    exp.addEventListener('click', (event) => {
      event.stopPropagation();
      exportMap(m.id).catch((e) => toast(e.message, 'error'));
    });
    item.append(open, exp);
    menu.append(item);
  }
}

async function exportMap(id) {
  let map = editor.map && editor.map.id === id ? editor.map : null;
  if (!map) {
    const data = await api(`/maps/${encodeURIComponent(id)}`);
    map = data.map;
  }
  const payload = {
    id: map.id,
    name: map.name,
    width: map.width,
    height: map.height,
    grid: map.grid,
    terrain: map.terrain || [],
    wildTerrain: map.wildTerrain || '',
    background: map.background || '',
    backgroundMode: backgroundModeOfMap(map),
    decor: map.decor || [],
    cellAttrs: map.cellAttrs || [],
    levelMarkers: map.levelMarkers || {},
    cities: map.cities || [],
    levels: map.levels || [],
  };
  const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  const safeName = String(map.name || '地图').replace(/[\\/:*?"<>|]/g, '_');
  link.href = url;
  link.download = `${safeName}.json`;
  link.click();
  URL.revokeObjectURL(url);
  toast(`已导出 ${map.name}`);
}

async function importMapFile(file) {
  if (!file) return;
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw new Error('地图文件不是合法 JSON');
  }
  const source = data && data.map && typeof data.map === 'object' && !Array.isArray(data.map) ? data.map : data;
  if (!source || typeof source !== 'object' || !Array.isArray(source.grid)) {
    throw new Error('这不是可导入的地图文件');
  }
  const saved = await api('/maps/import', {
    method: 'POST',
    body: JSON.stringify({
      id: source.id || '',
      name: source.name,
      width: source.width,
      height: source.height,
      grid: source.grid,
      terrain: source.terrain || [],
      wildTerrain: source.wildTerrain || '',
      background: source.background || '',
      backgroundMode: source.backgroundMode || '',
      decor: source.decor || [],
      cellAttrs: source.cellAttrs || [],
      levelMarkers: source.levelMarkers || {},
      cities: source.cities || [],
      levels: source.levels || [],
    }),
  });
  const id = saved.map && saved.map.id;
  if (!id) throw new Error('导入失败');
  await refresh();
  await loadMap(id);
  const importedName = saved.map.name || '地图';
  const kept = source.id && id === String(source.id);
  const detail = kept ? `编号仍是 ${id}` : `文件里没有原编号，已新编 ${id}`;
  showMapStatus(`已导入「${importedName}」，${detail}，并已打开。`, 'ok');
  toast(`已导入 ${importedName}，${detail}`);
}

async function loadMap(id) {
  const shouldLock = activeView === 'maps';
  if (shouldLock) await acquireEditLock('map', id);
  const previous = shouldLock && mapLockId && mapLockId !== id ? mapLockId : '';
  let map;
  try {
    ({ map } = await api(`/maps/${encodeURIComponent(id)}`));
  } catch (err) {
    if (shouldLock && mapLockId !== id) releaseEditLockQuiet('map', id);
    throw err;
  }
  editor.map = map;
  editor.cityPage = 0;
  editor.cityFlash = null;
  editor.cityLocateId = null;
  editor.cityInspect = false;
  editor.inspectCityId = null;
  editor.cityQuery = '';
  if (refs.cityFilter) refs.cityFilter.value = '';
  if (refs.mapCanvas) refs.mapCanvas.style.cursor = '';
  editor.layoutCopyMode = null;
  editor.cityTemplate = null;
  editor.panMoved = false;
  editor.hover = null;
  editor.viewReady = false;
  if (!Array.isArray(editor.map.cities)) editor.map.cities = [];
  editor.map.terrain = normalizeTerrainGrid(editor.map.terrain, editor.map.width, editor.map.height);
  editor.map.wildTerrain = normalizeWildTerrain(editor.map.wildTerrain);
  editor.map.background = typeof editor.map.background === 'string' ? editor.map.background : '';
  editor.map.backgroundMode = backgroundModeOfMap(editor.map);
  editor.map.decor = normalizeDecorGrid(editor.map.decor, editor.map.width, editor.map.height);
  editor.map.cellAttrs = normalizeCellAttrGrid(editor.map.cellAttrs, editor.map.width, editor.map.height);
  expandEditorCanvas(editor.map);
  editor.map.levelMarkers = ensureLevelMarkers(editor.map.levelMarkers, editor.map.cities);
  editor.cityId = editor.map.cities.length ? editor.map.cities[0].id : null;
  editor.tool = editor.map.cities.length ? 'city' : 'erase';
  renderTerrainPalette();
  renderMapList();
  renderMapMeta();
  renderCities();
  renderCityLevels();
  fitCanvas();
  if (shouldLock) {
    mapLockId = id;
    mapEditBlocked = false;
    if (previous) releaseEditLockQuiet('map', previous);
  }
  clearMapStatus();
}

async function saveMap() {
  if (!editor.map || mapEditDenied()) return;
  const session = mapEditSession;
  const mapId = editor.map.id;
  // 保存前校验：每座城都必须有核心点
  const list = editor.map.cities || [];
  const missing = list.filter((c) => c.x === null || c.x === undefined || c.y === null || c.y === undefined);
  if (missing.length) {
    const names = missing.map((c) => `「${c.name || '未命名城池'}」`).join('、');
    showMapStatus(`不能保存：${names} 还没有设置核心点。选中该城后点「核心点」，在本城领地内点一格把它设为核心。`);
    toast('有城池没有核心点，不能保存', 'error');
    renderCities();
    return;
  }
  // 跨海世界地图允许海洋隔断：岛国/隔海国家不必与其他城池领地接壤，不再据此阻断保存。
  // 保存时按领地最外圈格子算出真实尺寸，四周空白不写进地图
  const bounds = cropToContent();
  if (!bounds) {
    showMapStatus('不能保存：地图上还没有任何城池领地。先用「增加领地」给某座城涂出至少一格，再设核心点。');
    toast('没有领地格子，无法计算地图尺寸', 'error');
    return;
  }
  let map;
  try {
    ({ map } = await api(`/maps/${encodeURIComponent(mapId)}`, {
      method: 'PUT',
      body: JSON.stringify({
        name: editor.map.name,
        width: editor.map.width,
        height: editor.map.height,
        grid: editor.map.grid,
        terrain: editor.map.terrain || [],
        wildTerrain: normalizeWildTerrain(editor.map.wildTerrain),
        background: editor.map.background || '',
        backgroundMode: backgroundModeOfMap(editor.map),
        decor: editor.map.decor || [],
        cellAttrs: editor.map.cellAttrs || [],
        levelMarkers: ensureLevelMarkers(editor.map.levelMarkers, editor.map.cities),
        cities: editor.map.cities || [],
        levels: cityLevels(),
      }),
    }));
  } catch (err) {
    if (err && err.code === 'edit-expired') return;
    throw err;
  }
  if (session !== mapEditSession || !editor.map || editor.map.id !== mapId) return;
  editor.map = map;
  const savedW = map.width;
  const savedH = map.height;
  expandEditorCanvas(editor.map);
  editor.viewReady = false;
  renderMapMeta();
  renderCities();
  renderCityLevels();
  fitCanvas();
  showMapStatus(`已保存 ${map.name}（${savedW}×${savedH}，领地外缘各留 ${bounds.padded} 排格子作为边缘）。`, 'ok');
  toast('地图已保存');
  await refresh(true);
}

/** 把当前编辑器里的地图（含未保存修改）写成一张新地图，不写回正在编辑的原地图。 */
async function saveMapAs() {
  if (!editor.map || mapEditDenied()) return;
  const originalName = editor.map.name;
  const list = editor.map.cities || [];
  const missing = list.filter((c) => c.x === null || c.x === undefined || c.y === null || c.y === undefined);
  if (missing.length) {
    const names = missing.map((c) => `「${c.name || '未命名城池'}」`).join('、');
    showMapStatus(`不能另存：${names} 还没有设置核心点。选中该城后点「核心点」，在本城领地内点一格把它设为核心。`);
    toast('有城池没有核心点，不能另存', 'error');
    renderCities();
    return;
  }
  const draft = croppedMapPayload(editor.map, '');
  if (!draft) {
    showMapStatus('不能另存：地图上还没有任何城池领地。先用「增加领地」给某座城涂出至少一格，再设核心点。');
    toast('没有领地格子，无法另存', 'error');
    return;
  }
  const suggested = `${(originalName || '地图').slice(0, 4)}副本`.slice(0, 6);
  const entered = window.prompt('新地图名称（最多 6 个字）', suggested);
  if (entered === null) return;
  const name = entered.trim().slice(0, 6);
  if (!name) {
    toast('请填写新地图名称', 'error');
    return;
  }
  const created = await api('/maps', {
    method: 'POST',
    body: JSON.stringify({ name, width: draft.width, height: draft.height }),
  });
  const id = created.map && created.map.id;
  if (!id) throw new Error('新建地图失败');
  try {
    await api(`/maps/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ ...draft, name }),
    });
  } catch (err) {
    await api(`/maps/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
    throw err;
  }
  await refresh(true);
  await loadMap(id);
  showMapStatus(`已另存为「${name}」（${draft.width}×${draft.height}）。原地图「${originalName}」未改动。`, 'ok');
  toast(`已另存为 ${name}`);
}

async function createMap() {
  const name = window.prompt('新地图名称', `地图 ${(snapshot ? snapshot.maps.length : 0) + 1}`);
  if (name === null) return;
  // 编辑器是无限画布，这里只给一块初始格；最终尺寸由保存时的领地外缘决定
  const data = await api('/maps', {
    method: 'POST',
    body: JSON.stringify({ name, width: 96, height: 64 }),
  });
  await refresh(true);
  await loadMap(data.map.id);
  showMapStatus('新地图已创建，右键拖动可平移画布，先建城池、再增加领地、最后放核心点，记得保存。', 'ok');
  toast('已新建地图');
}

async function deleteMap() {
  if (!editor.map || mapEditDenied()) return;
  if (!window.confirm(`删除地图「${editor.map.name}」？`)) return;
  const deletedId = editor.map.id;
  const data = await api(`/maps/${encodeURIComponent(deletedId)}`, { method: 'DELETE' });
  if (mapLockId === deletedId) mapLockId = '';
  editor.map = null;
  applySnapshot(data);
  if (data.maps[0]) {
    await loadMap(data.maps[0].id);
  } else {
    fitCanvas();
  }
  toast('地图已删除');
}

/* ------------------------------------------------------------------ */
/* 建筑配置（属于游戏规则，在规则表单「建筑」页签内编辑）               */
/* ------------------------------------------------------------------ */

let buildingDraft = null;

// 幕府技能固定为五种；勾选结果随规则保存，下发到「计谋」面板
const RULE_BUILDING_SKILLS = [
  { key: 'fire', name: '放火' },
  { key: 'incite', name: '策反' },
  { key: 'steal', name: '盗窃' },
  { key: 'intel', name: '情报' },
  { key: 'block', name: '阻断' },
  { key: 'publicity', name: '宣传' },
];

function markBuildingsDirty() {
  markRuleDirty();
}

function renderRuleBuildings(list) {
  buildingDraft = (Array.isArray(list) ? list : []).map((b) => ({
    ...b,
    skills: Array.isArray(b.skills) ? [...b.skills] : [],
  }));
  if (!refs.ruleBuildingGrid) return;
  refs.ruleBuildingGrid.innerHTML = '';


  for (const b of buildingDraft) {
    const card = document.createElement('div');
    card.className = `building-card${b.enabled ? '' : ' off'}`;

    // 头部：名称 + 内部 id + 开放开关
    const head = document.createElement('div');
    head.className = 'b-card-head';

    const name = document.createElement('input');
    name.className = 'b-name';
    name.maxLength = 12;
    name.value = b.name;
    name.title = '建筑显示名，最多 12 字';
    name.addEventListener('input', () => {
      b.name = name.value;
      markBuildingsDirty();
    });

    const idTag = document.createElement('span');
    idTag.className = 'b-id';
    idTag.textContent = b.id;

    const openLabel = document.createElement('label');
    openLabel.className = 'b-open';
    const openChk = document.createElement('input');
    openChk.type = 'checkbox';
    openChk.checked = b.enabled;
    openChk.addEventListener('change', () => {
      b.enabled = openChk.checked;
      card.classList.toggle('off', !b.enabled);
      markBuildingsDirty();
    });
    openLabel.append(openChk, document.createTextNode('开放'));

    head.append(name, idTag, openLabel);

    const numRow = (labelText, key, unit, min, max, tip) => {
      const row = document.createElement('div');
      row.className = 'b-row';
      const lab = document.createElement('label');
      lab.textContent = labelText;
      if (tip) lab.title = tip;

      const tail = document.createElement('span');
      tail.className = 'tail';
      const input = document.createElement('input');
      input.type = 'number';
      input.min = String(min);
      input.max = String(max);
      input.step = '1';
      input.value = String(b[key]);
      input.addEventListener('input', () => {
        const n = Number(input.value);
        if (Number.isFinite(n)) b[key] = n;
        markBuildingsDirty();
      });
      const unitEl = document.createElement('span');
      unitEl.className = 'unit';
      unitEl.textContent = unit;
      tail.append(input, unitEl);
      row.append(lab, tail);
      return row;
    };

    // 建造消耗：钱 / 粮 / 兵 / 荣誉 四项，0 表示该项不消耗
    const COST_ROWS = [
      ['costMoney', '钱'],
      ['costFood', '粮'],
      ['costTroops', '兵'],
      ['costHonor', '荣誉'],
    ];

    const costRow = () => {
      const block = document.createElement('div');
      block.className = 'b-cost';
      const lab = document.createElement('label');
      lab.textContent = '建造消耗';
      lab.title = '建这座建筑时要扣掉的资源，0 表示不消耗该项';

      const grid = document.createElement('div');
      grid.className = 'cost-grid';
      for (const [key, label] of COST_ROWS) {
        const cell = document.createElement('span');
        cell.className = 'cost-cell';
        const em = document.createElement('em');
        em.textContent = label;
        const input = document.createElement('input');
        input.type = 'number';
        input.min = '0';
        input.max = '9999';
        input.step = '1';
        input.value = String(b[key] ?? 0);
        input.title = `建造消耗：${label}`;
        input.addEventListener('input', () => {
          const n = Number(input.value);
          if (Number.isFinite(n)) b[key] = n;
          markBuildingsDirty();
        });
        cell.append(em, input);
        grid.append(cell);
      }
      block.append(lab, grid);
      return block;
    };

    // 每游戏日产出一行：产出类型（钱 / 粮 / 兵 / 计谋）+ 每游戏日数量
    const produceRow = () => {
      const row = document.createElement('div');
      row.className = 'b-row';
      const lab = document.createElement('label');
      lab.textContent = '每游戏日产出';
      lab.style.flex = '0 0 auto';

      const tail = document.createElement('span');
      tail.className = 'tail';
      const sel = document.createElement('select');
      sel.className = 'b-produce';
      const kinds = (snapshot && snapshot.produceKinds) || [
        { key: 'money', name: '钱' },
        { key: 'food', name: '粮' },
        { key: 'troops', name: '兵' },
        { key: 'stratagem', name: '计谋' },
        { key: 'none', name: '无产出' },
      ];
      for (const k of kinds) {
        const opt = document.createElement('option');
        opt.value = k.key;
        opt.textContent = k.name;
        if (k.key === b.produce) opt.selected = true;
        sel.append(opt);
      }
      sel.addEventListener('change', () => {
        b.produce = sel.value;
        markBuildingsDirty();
      });

      const out = document.createElement('input');
      out.type = 'number';
      out.min = '0';
      out.max = '999';
      out.step = '1';
      out.value = String(b.output);
      out.addEventListener('input', () => {
        const n = Number(out.value);
        if (Number.isFinite(n)) b.output = n;
        markBuildingsDirty();
      });

      tail.append(sel, out);
      row.append(lab, tail);
      return row;
    };

    // 幕府技能：随本套规则勾选；创建房间时随规则快照下发到「计谋」面板
    const skillRow = () => {
      const block = document.createElement('div');
      block.className = 'b-skills';
      const lab = document.createElement('label');
      lab.textContent = '幕府技能（随本套规则启用）';
      lab.title = '勾选后才会出现在对局的「计谋」面板；随规则保存，创建房间时写入快照；全部不勾选则没有可用计谋';
      const grid = document.createElement('div');
      grid.className = 'b-skill-grid';
      const skillDefs = RULE_BUILDING_SKILLS;
      if (!skillDefs.length) {
        const empty = document.createElement('p');
        empty.className = 'field-tip';
        empty.textContent = '暂无可勾选的幕府技能。';
        block.append(lab, empty);
        return block;
      }
      const validKeys = new Set(skillDefs.map((skill) => skill.key));
      if (Array.isArray(b.skills)) b.skills = b.skills.filter((key) => validKeys.has(key));
      for (const skill of skillDefs) {
        const option = document.createElement('label');
        option.className = 'b-skill-option';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.value = skill.key;
        input.checked = Array.isArray(b.skills) && b.skills.includes(skill.key);
        input.addEventListener('change', () => {
          if (!Array.isArray(b.skills)) b.skills = [];
          if (input.checked) {
            if (!b.skills.includes(skill.key)) b.skills.push(skill.key);
          } else {
            b.skills = b.skills.filter((key) => key !== skill.key);
          }
          markBuildingsDirty();
        });
        option.append(input, document.createTextNode(skill.name));
        grid.append(option);
      }
      block.append(lab, grid);
      return block;
    };

    card.append(
      head,
      costRow(),
      numRow('建造耗时', 'buildSeconds', '秒', 0, 600),
      numRow('取消折损', 'cancelLoss', '%', 0, 100, '取消建造时按这个百分比折损已投入的资源，返还剩余部分'),
    );
    if (!isUnitBarracks(b.id)) card.append(produceRow());
    card.append(numRow('每方上限', 'maxCount', '座', 0, 20));
    if (b.id === 'shogunate') card.append(skillRow());
    if (isUnitBarracks(b.id)) {
      if (!Number.isFinite(Number(b.marchSpeedBonus))) b.marchSpeedBonus = 0;
      if (!Number.isFinite(Number(b.recruitTimeBonus))) b.recruitTimeBonus = 0;
      card.append(numRow('粮耗减免', 'upkeepReduce', '%', 0, 100, '每座已建成的这种营降低这座城对应兵种每日粮耗的比例；多座叠加，最高 100%'));
      card.append(numRow('移动加速', 'marchSpeedBonus', '%', 0, 100, '每座已建成的这种营给这座城对应兵种移动速度的百分比加成。多座叠加。10 表示同样的路耗时约为原来的 1/1.1'));
      card.append(numRow('招兵时间', 'recruitTimeBonus', '%', 0, 100, '每座已建成的这种营按这个百分比缩短这座城招对应兵种的时间，多座叠加。10 表示默认时间变为原来的 1/1.1。军事和这座城的 NPC 仍会在这之后缩短或拉长'));
    }

    const note = document.createElement('input');
    note.className = 'b-note';
    note.maxLength = 60;
    note.value = b.note;
    note.title = '写给自己看的效果说明，不参与计算';
    note.addEventListener('input', () => {
      b.note = note.value;
      markBuildingsDirty();
    });
    card.append(note);

    refs.ruleBuildingGrid.append(card);
  }
}

/** 读取规则表单中的建筑配置，随规则一起保存 */
function readRuleBuildings() {
  if (!buildingDraft) {
    const fallback = (snapshot && (snapshot.buildingDefaults || snapshot.buildings)) || [];
    return fallback.map((b) => ({ ...b, skills: Array.isArray(b.skills) ? [...b.skills] : [] }));
  }
  return buildingDraft.map((b) => ({ ...b, skills: Array.isArray(b.skills) ? [...b.skills] : [] }));
}

/* ------------------------------------------------------------------ */
/* 状态同步                                                            */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* 元宝管理                                                            */
/* ------------------------------------------------------------------ */

const ORDER_STATUS = { pending: '待确认', approved: '已通过', rejected: '已拒绝' };
const ORDER_PAGE_SIZE = 10;
let orderPage = 1;

function orderTime(ms) {
  const n = Number(ms) || 0;
  if (!n) return '—';
  return new Date(n).toLocaleString('zh-CN', { hour12: false });
}

function renderOrders(state) {
  if (!refs.orderTable) return;
  const data = (state && state.orders) || { stats: {}, list: [] };
  const stats = data.stats || {};
  const pending = Number(stats.pending) || 0;
  if (refs.railOrders) refs.railOrders.hidden = pending === 0;
  if (refs.railOrders) refs.railOrders.textContent = pending ? String(pending) : '';

  if (refs.orderStats) {
    refs.orderStats.innerHTML = '';
    for (const [label, value] of [
      ['待确认', pending],
      ['已通过', Number(stats.approved) || 0],
      ['已拒绝', Number(stats.rejected) || 0],
      ['订单总数', Number(stats.total) || 0],
    ]) {
      const box = document.createElement('div');
      box.className = 'stat';
      const l = document.createElement('div');
      l.className = 'label';
      l.textContent = label;
      const v = document.createElement('div');
      v.className = 'value';
      v.textContent = String(value);
      box.append(l, v);
      refs.orderStats.append(box);
    }
  }

  const filter = refs.orderFilter ? refs.orderFilter.value : 'pending';
  const list = Array.isArray(data.list) ? data.list : [];
  const rows = filter ? list.filter((o) => o.status === filter) : list;

  // 每页最多 10 条；订单增删导致总页数变化时把页码夹回有效范围
  const pageCount = Math.max(1, Math.ceil(rows.length / ORDER_PAGE_SIZE));
  if (orderPage > pageCount) orderPage = pageCount;
  if (orderPage < 1) orderPage = 1;
  const start = (orderPage - 1) * ORDER_PAGE_SIZE;
  const pageRows = rows.slice(start, start + ORDER_PAGE_SIZE);

  refs.orderTable.innerHTML = '';
  if (rows.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'order-empty';
    empty.textContent = filter === 'pending' ? '暂无待确认的元宝订单' : '暂无订单';
    refs.orderTable.append(empty);
  } else {
    for (const order of pageRows) {
      const row = document.createElement('div');
      row.className = `order-row status-${order.status || 'pending'}`;

      const main = document.createElement('div');
      main.className = 'order-main';
      const name = document.createElement('strong');
      name.textContent = `${order.playerName || '未知玩家'} · ${order.playerId || order.uid}`;
      const amount = document.createElement('span');
      amount.className = 'order-amount';
      amount.textContent = `购买 ${order.amount} 元宝`;
      main.append(name, amount);

      const meta = document.createElement('div');
      meta.className = 'order-meta';
      const st = document.createElement('span');
      st.className = 'order-status';
      st.textContent = ORDER_STATUS[order.status] || order.status;
      meta.append(st);
      const times = document.createElement('span');
      times.textContent = `单号 ${order.id} · 提交 ${orderTime(order.createdAt)}${
        order.decidedAt ? ` · 处理 ${orderTime(order.decidedAt)}` : ''
      }`;
      meta.append(times);

      const actions = document.createElement('div');
      actions.className = 'order-actions';
      if (order.status === 'pending') {
        const ok = document.createElement('button');
        ok.className = 'btn primary small';
        ok.type = 'button';
        ok.textContent = '同意';
        ok.addEventListener('click', () => decideOrder(order.id, 'approve', ok));
        const no = document.createElement('button');
        no.className = 'btn danger small';
        no.type = 'button';
        no.textContent = '拒绝';
        no.addEventListener('click', () => decideOrder(order.id, 'reject', no));
        actions.append(ok, no);
      }

      row.append(main, meta, actions);
      refs.orderTable.append(row);
    }
  }
  if (refs.orderPager) {
    refs.orderPager.hidden = pageCount <= 1;
    if (refs.orderPageLabel) refs.orderPageLabel.textContent = `第 ${orderPage} / ${pageCount} 页`;
    if (refs.orderPrevBtn) refs.orderPrevBtn.disabled = orderPage <= 1;
    if (refs.orderNextBtn) refs.orderNextBtn.disabled = orderPage >= pageCount;
  }
  if (refs.orderStatus) {
    refs.orderStatus.textContent = `当前显示 ${pageRows.length} 条（第 ${orderPage} / ${pageCount} 页）${
      filter ? `（${ORDER_STATUS[filter] || filter}）` : ''
    }，共 ${list.length} 条记录，每页最多 ${ORDER_PAGE_SIZE} 条`;
  }
}

async function decideOrder(id, action, btn) {
  const label = action === 'approve' ? '同意该元宝订单并发放元宝？' : '拒绝该元宝订单？';
  if (!window.confirm(label)) return;
  if (btn) btn.disabled = true;
  try {
    const data = await api(`/orders/${encodeURIComponent(id)}/${action}`, { method: 'POST' });
    if (data.state) applySnapshot(data.state);
    const order = data.order || {};
    if (action === 'approve') {
      toast(data.premium !== undefined ? `已通过，玩家当前元宝 ${data.premium}` : '已通过');
    } else {
      toast('已拒绝该订单');
    }
    if (order.status) renderOrders(snapshot);
  } catch (err) {
    toast(err.message, 'error');
    if (btn) btn.disabled = false;
  }
}

/* ------------------------------------------------------------------ */
/* 商店管理                                                            */
/* ------------------------------------------------------------------ */

let shopFormInited = false;
let shopFormDirty = false;
// 购买类型选项：钱 / 粮 / 兵 / 元宝 / 荣誉（服务端 adminState().shopPayKinds 下发，兜底用这份）
let shopPayKinds = [
  { id: 'money', name: '钱' },
  { id: 'food', name: '粮' },
  { id: 'troops', name: '兵' },
  { id: 'honor', name: '荣誉' },
  { id: 'premium', name: '元宝' },
];
// 后台下拉希望按「钱、粮、兵、荣誉、元宝」这个顺序展示
const SHOP_PAY_ORDER = ['money', 'food', 'troops', 'honor', 'premium'];

function orderedShopPayKinds() {
  const byId = new Map(shopPayKinds.map((k) => [k.id, k]));
  const ordered = [];
  for (const id of SHOP_PAY_ORDER) {
    const item = byId.get(id);
    if (item) ordered.push(item);
  }
  for (const item of shopPayKinds) {
    if (!SHOP_PAY_ORDER.includes(item.id)) ordered.push(item);
  }
  return ordered;
}

function toLocalInput(ms) {
  const n = Number(ms) || 0;
  if (!n) return '';
  const d = new Date(n);
  const p = (v) => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(
    d.getSeconds(),
  )}`;
}

function fromLocalInput(value) {
  if (!value) return 0;
  const t = new Date(value).getTime();
  return Number.isFinite(t) && t > 0 ? t : 0;
}

function renderShopProductInputs(products) {
  if (!refs.shopAdminGrid) return;
  refs.shopAdminGrid.innerHTML = '';
  const kinds = orderedShopPayKinds();
  for (const item of Array.isArray(products) ? products : []) {
    const row = document.createElement('div');
    row.className = 'shop-admin-row';
    row.dataset.id = item.id;

    const name = document.createElement('div');
    name.className = 'shop-admin-name';
    name.textContent = item.name || item.id;
    row.append(name);

    // 购买类型：下拉单选一种货币
    const payField = document.createElement('label');
    payField.className = 'shop-admin-field';
    payField.textContent = '购买类型';
    const paySelect = document.createElement('select');
    paySelect.dataset.field = 'payKind';
    paySelect.title = '这件商品用哪种货币结算';
    for (const kind of kinds) {
      const option = document.createElement('option');
      option.value = kind.id;
      option.textContent = kind.name;
      if ((item.payKind || 'premium') === kind.id) option.selected = true;
      paySelect.append(option);
    }
    payField.append(paySelect);
    row.append(payField);

    // 单位价格：买一份要花多少该货币
    const priceField = document.createElement('label');
    priceField.className = 'shop-admin-field';
    priceField.textContent = '单位价格';
    const priceInput = document.createElement('input');
    priceInput.type = 'number';
    priceInput.min = '1';
    priceInput.max = '99999';
    priceInput.step = '1';
    priceInput.title = '买一份要花多少「购买类型」货币（例：单位价格 10、数量 100，就是 10 元宝换 100 钱）';
    priceInput.value = String(Math.max(1, Number(item.price) || 1));
    priceInput.dataset.field = 'price';
    priceField.append(priceInput);
    row.append(priceField);

    // 单位数量：一份给多少资源
    const amountField = document.createElement('label');
    amountField.className = 'shop-admin-field';
    amountField.textContent = '单位数量';
    const amountInput = document.createElement('input');
    amountInput.type = 'number';
    amountInput.min = '1';
    amountInput.max = '99999';
    amountInput.step = '1';
    amountInput.title = '一份商品给多少资源（例：单位价格 10、单位数量 100，就是 10 元宝换 100 钱）';
    amountInput.value = String(Math.max(1, Number(item.amount) || 1));
    amountInput.dataset.field = 'amount';
    amountField.append(amountInput);
    row.append(amountField);

    const listed = document.createElement('label');
    listed.className = 'check-line';
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = item.enabled !== false;
    check.dataset.field = 'enabled';
    listed.append(check, document.createTextNode(' 上架'));
    row.append(listed);

    refs.shopAdminGrid.append(row);
  }
}

function markShopDirty() {
  shopFormDirty = true;
  if (refs.shopStatus) refs.shopStatus.textContent = '有未保存的修改，点「保存商店配置」立即生效';
}

function fillShopForm(shopData) {
  if (!shopData) return;
  if (refs.shopOpen) refs.shopOpen.checked = !!shopData.open;
  if (refs.shopAuto) refs.shopAuto.checked = !!shopData.auto;
  if (refs.shopOpenAt) refs.shopOpenAt.value = toLocalInput(shopData.openAt);
  if (refs.shopCloseAt) refs.shopCloseAt.value = toLocalInput(shopData.closeAt);
  renderShopProductInputs(shopData.products);
  shopFormInited = true;
  shopFormDirty = false;
  if (refs.shopStatus) {
    const openText = shopData.open ? '营业中' : '已关闭';
    const autoText = shopData.auto ? '，定时开关已启用' : '';
    refs.shopStatus.textContent = `当前状态：${openText}${autoText}`;
  }
}

function readShopForm() {
  const products = [];
  for (const row of refs.shopAdminGrid ? refs.shopAdminGrid.querySelectorAll('.shop-admin-row') : []) {
    const id = row.dataset.id;
    const paySelect = row.querySelector('[data-field="payKind"]');
    const priceInput = row.querySelector('[data-field="price"]');
    const amountInput = row.querySelector('[data-field="amount"]');
    const enabled = row.querySelector('[data-field="enabled"]');
    products.push({
      id,
      payKind: paySelect ? paySelect.value : 'premium',
      price: Math.max(1, Math.round(Number(priceInput && priceInput.value) || 1)),
      amount: Math.max(1, Math.round(Number(amountInput && amountInput.value) || 1)),
      enabled: !!(enabled && enabled.checked),
    });
  }
  return {
    open: !!(refs.shopOpen && refs.shopOpen.checked),
    auto: !!(refs.shopAuto && refs.shopAuto.checked),
    openAt: fromLocalInput(refs.shopOpenAt ? refs.shopOpenAt.value : ''),
    closeAt: fromLocalInput(refs.shopCloseAt ? refs.shopCloseAt.value : ''),
    products,
  };
}

async function saveShop() {
  const data = await api('/shop', { method: 'PUT', body: JSON.stringify({ shop: readShopForm() }) });
  if (data.state) applySnapshot(data.state);
  fillShopForm(data.shop);
  toast('商店配置已保存，所有房间立即生效');
}

function configRoomQuery() {
  if (activeView === 'roomDetail' || RUNTIME_VIEWS.has(activeView)) {
    if (!configRoomId && snapshot?.rooms) configRoomId = defaultConfigRoomId(snapshot.rooms);
    if (configRoomId) return `?room=${encodeURIComponent(configRoomId)}`;
  }
  return '';
}

function defaultConfigRoomId(rooms) {
  const list = Array.isArray(rooms) ? rooms : [];
  const picked = list.find((room) => room.phase === 'playing')
    || list.find((room) => room.phase && room.phase !== 'result')
    || list[0];
  return picked?.id || '';
}

function syncConfigRoomPicker(state) {
  const picker = refs.configRoomPicker;
  const select = refs.configRoomSelect;
  if (!picker || !select) return;
  const visible = RUNTIME_VIEWS.has(activeView);
  picker.hidden = !visible;
  if (!visible) return;

  const rooms = Array.isArray(state.rooms) ? state.rooms : [];
  if (!rooms.length) return;
  if (!configRoomId || !rooms.some((room) => room.id === configRoomId)) {
    configRoomId = defaultConfigRoomId(rooms);
  }

  select.innerHTML = '';
  for (const room of rooms) {
    const option = document.createElement('option');
    option.value = room.id;
    const phase = PHASE_LABEL[room.phase] || room.phase || '大厅';
    option.textContent = `${room.name || room.id} · ${phase}`;
    option.selected = room.id === configRoomId;
    select.append(option);
  }
}

function applySnapshot(state) {
  snapshot = state;
  syncConfigRoomPicker(state);
  renderRoom(state);
  renderRooms(state);
  renderRoomDrafts(state);
  renderRuleSets(state);
  renderRoomPlayers(state);
  renderMapList();
  if (activeView === 'createRoom') {
    renderCreateRoomSources(state, refs.createRoomRuleSelect?.value || '');
    renderCreateRoomPreview(state);
  }
  setDirtyFlag(state.config.dirty);
  if (!formInited) fillRulesForm(state);
  if (state.orders) renderOrders(state);
  if (state.shopPayKinds) shopPayKinds = state.shopPayKinds;
  if (state.shop && !shopFormDirty) fillShopForm(state.shop);
  renderQueueSizes(state);
  if (state.analytics) {
    // 统计分析独立成页，只统计当前打开的这个房间
    if (activeView === 'roomAnalytics') {
      pushAnalyticsSample(state);
      renderAnalytics(state);
    }
  }
  if (editor.map) renderMapMeta();
  keepEditLocks();
}

async function refresh(force = false) {
  if (!adminAuthed) return;
  try {
    const query = configRoomQuery();
    const state = await api(`/state${query}`);
    applySnapshot(state);
    const phase = state.room ? (PHASE_LABEL[state.room.phase] || state.room.phase) : '没有房间';
    setLive(true, `已连接 · ${phase}`);
  } catch (err) {
    setLive(false, '后台接口不可用');
    if (force) toast(err.message, 'error');
  }
}

/* ------------------------------------------------------------------ */
/* 视图切换                                                            */
/* ------------------------------------------------------------------ */

function setRankedAdminTab(tab) {
  const next = tab === 'rewards' ? 'rewards' : 'settings';
  for (const btn of document.querySelectorAll('#rankedAdminTabs .admin-tab')) {
    btn.classList.toggle('active', btn.dataset.rankedTab === next);
  }
  const settings = next === 'settings';
  if (el('rankedSettingsPane')) el('rankedSettingsPane').hidden = !settings;
  if (el('rankedRewardsPane')) el('rankedRewardsPane').hidden = settings;
  if (el('rankedSettingsActions')) el('rankedSettingsActions').hidden = !settings;
  if (el('rankedRewardsActions')) el('rankedRewardsActions').hidden = settings;
  if (el('rankedSettingsHint')) el('rankedSettingsHint').hidden = !settings;
  if (el('rankedRewardsHint')) el('rankedRewardsHint').hidden = settings;
}

const HALL_MALL_TABS = [
  { id: 'item', label: '道具' },
  { id: 'lord', label: '主公' },
  { id: 'skin', label: '皮肤' },
];
let hallMallGoods = [];
let hallMallTab = 'item';
let hallMallLoaded = false;

function hallMallLocalInput(ms) {
  if (!ms) return '';
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function hallMallOffAt(value) {
  if (!value) return 0;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function readHallMallForm() {
  const rows = el('hallMallList') ? el('hallMallList').querySelectorAll('[data-mall-id]') : [];
  const edited = new Map();
  for (const row of rows) {
    edited.set(row.dataset.mallId, {
      name: row.querySelector('[data-mall-name]')?.value || '',
      price: Number(row.querySelector('[data-mall-price]')?.value) || 0,
      timed: !!row.querySelector('[data-mall-timed]')?.checked,
      offAt: hallMallOffAt(row.querySelector('[data-mall-off]')?.value || ''),
    });
  }
  const iconEdits = readMallIconEdits('[data-city-code]', 'cityCode');
  const troopEdits = readMallIconEdits('[data-troop-code]', 'troopCode');
  const frameEdits = readMallIconEdits('[data-frame-code]', 'frameCode');
  return hallMallGoods.map((item) => {
    const next = edited.get(item.id);
    const merged = next ? { ...item, ...next } : { ...item };
    if (item.link === 'city-icon' && iconEdits.rows.length) merged.icons = keptIconEdits(iconEdits, 'cityCode');
    if (item.link === 'troop-icon' && troopEdits.rows.length) merged.icons = keptIconEdits(troopEdits, 'troopCode');
    if (item.link === 'avatar-frame' && frameEdits.rows.length) merged.icons = keptIconEdits(frameEdits, 'frameCode');
    return merged;
  });
}

function readMallIconEdits(selector, codeKey) {
  const rows = el('hallMallList') ? [...el('hallMallList').querySelectorAll(selector)] : [];
  const edits = rows.map((row) => ({
    code: row.dataset[codeKey],
    price: Number(row.querySelector('[data-mall-price]')?.value) || 0,
    timed: !!row.querySelector('[data-mall-timed]')?.checked,
    offAt: hallMallOffAt(row.querySelector('[data-mall-off]')?.value || ''),
  }));
  return { rows, edits };
}

function keptIconEdits(bundle, codeKey) {
  const attr = codeKey === 'troopCode'
    ? 'data-troop-code'
    : (codeKey === 'frameCode' ? 'data-frame-code' : 'data-city-code');
  return bundle.edits.filter((row) => {
    const node = el('hallMallList').querySelector(`[${attr}="${row.code}"]`);
    return node && node.dataset.inherit !== '1';
  });
}

function renderHallMall() {
  const list = el('hallMallList');
  if (!list) return;
  const rows = hallMallGoods.filter((item) => item.category === hallMallTab);
  list.replaceChildren();
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = '这个分类还没有商品。';
    list.append(empty);
    return;
  }
  for (const item of rows) {
    const row = document.createElement('div');
    row.className = 'shop-admin-row';
    row.dataset.mallId = item.id;
    const name = document.createElement('label');
    name.className = 'shop-admin-field';
    name.append('名称');
    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.maxLength = 24;
    nameInput.dataset.mallName = '1';
    nameInput.value = item.name;
    name.append(nameInput);
    const price = document.createElement('label');
    price.className = 'shop-admin-field';
    price.append('价格');
    const priceInput = document.createElement('input');
    priceInput.type = 'number';
    priceInput.min = '0';
    priceInput.max = '999999';
    priceInput.step = '1';
    priceInput.dataset.mallPrice = '1';
    priceInput.value = String(item.price || 0);
    price.append(priceInput);
    const timed = document.createElement('label');
    timed.className = 'shop-admin-field';
    const timedInput = document.createElement('input');
    timedInput.type = 'checkbox';
    timedInput.dataset.mallTimed = '1';
    timedInput.checked = !!item.timed;
    timed.append(timedInput, '限时销售');
    const off = document.createElement('label');
    off.className = 'shop-admin-field';
    off.append('下架时间');
    const offInput = document.createElement('input');
    offInput.type = 'datetime-local';
    offInput.dataset.mallOff = '1';
    offInput.disabled = !item.timed;
    offInput.value = hallMallLocalInput(item.offAt);
    timedInput.addEventListener('change', () => {
      offInput.disabled = !timedInput.checked;
    });
    off.append(offInput);
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'btn ghost small';
    del.textContent = '删除';
    del.addEventListener('click', () => {
      hallMallGoods = readHallMallForm().filter((row) => row.id !== item.id);
      renderHallMall();
    });
    const note = document.createElement('span');
    note.className = 'hint';
    const expired = item.timed && item.offAt > 0 && item.offAt <= Date.now();
    note.textContent = expired
      ? '已到下架时间，玩家不能购买'
      : (item.link === 'city-icon' || item.link === 'troop-icon' || item.link === 'avatar-frame' ? '未单独设置的图标沿用这里的价格和限时' : '');
    row.append(name, price, timed, off, del, note);
    list.append(row);
    if (item.link === 'city-icon' || item.link === 'troop-icon' || item.link === 'avatar-frame') {
      const icons = item.link === 'troop-icon'
        ? renderHallTroopIcons(item)
        : (item.link === 'avatar-frame' ? renderHallAvatarFrames(item) : renderHallCityIcons(item));
      list.append(icons);
      const syncInherited = () => {
        for (const iconRow of icons.querySelectorAll('[data-inherit="1"]')) {
          iconRow.querySelector('[data-mall-price]').value = priceInput.value;
          const box = iconRow.querySelector('[data-mall-timed]');
          box.checked = timedInput.checked;
          const iconOff = iconRow.querySelector('[data-mall-off]');
          iconOff.disabled = !timedInput.checked;
          iconOff.value = offInput.value;
        }
      };
      priceInput.addEventListener('input', syncInherited);
      timedInput.addEventListener('change', syncInherited);
      offInput.addEventListener('input', syncInherited);
    }
  }
}

function cityIconSaleOf(parent, code) {
  const saved = Array.isArray(parent.icons) ? parent.icons.find((row) => row.code === code) : null;
  return saved || { price: parent.price, timed: !!parent.timed, offAt: parent.offAt || 0 };
}

function renderHallAvatarFrames(parent) {
  const wrap = document.createElement('div');
  wrap.className = 'hall-city-icons';
  const catalog = avatarFrameCatalog();
  const title = document.createElement('h3');
  title.textContent = `现有头像框 ${catalog.length}`;
  wrap.append(title);
  for (const icon of catalog) {
    wrap.append(mallIconSaleRow(parent, icon, 'frameCode'));
  }
  return wrap;
}

function renderHallTroopIcons(parent) {
  const wrap = document.createElement('div');
  wrap.className = 'hall-city-icons';
  const catalog = troopMarkerCatalog();
  const title = document.createElement('h3');
  title.textContent = `现有部队图标 ${catalog.length}`;
  wrap.append(title);
  for (const icon of catalog) {
    wrap.append(mallIconSaleRow(parent, icon, 'troopCode'));
  }
  return wrap;
}

function mallIconSaleRow(parent, icon, codeKey) {
  const saved = Array.isArray(parent.icons) && parent.icons.some((row) => row.code === icon.code);
  const sale = cityIconSaleOf(parent, icon.code);
  const row = document.createElement('div');
  row.className = 'shop-admin-row';
  row.dataset[codeKey] = icon.code;
  row.dataset.inherit = saved ? '0' : '1';
  const name = document.createElement('strong');
  name.className = 'shop-admin-name';
  name.textContent = icon.name;
  const price = document.createElement('label');
  price.className = 'shop-admin-field';
  price.append('价格');
  const priceInput = document.createElement('input');
  priceInput.type = 'number';
  priceInput.min = '0';
  priceInput.max = '999999';
  priceInput.step = '1';
  priceInput.dataset.mallPrice = '1';
  priceInput.value = String(sale.price || 0);
  price.append(priceInput);
  const timed = document.createElement('label');
  timed.className = 'shop-admin-field';
  const timedInput = document.createElement('input');
  timedInput.type = 'checkbox';
  timedInput.dataset.mallTimed = '1';
  timedInput.checked = !!sale.timed;
  timed.append(timedInput, '限时销售');
  const off = document.createElement('label');
  off.className = 'shop-admin-field';
  off.append('下架时间');
  const offInput = document.createElement('input');
  offInput.type = 'datetime-local';
  offInput.dataset.mallOff = '1';
  offInput.disabled = !sale.timed;
  offInput.value = hallMallLocalInput(sale.offAt);
  const markOwn = () => { row.dataset.inherit = '0'; };
  priceInput.addEventListener('input', markOwn);
  timedInput.addEventListener('change', () => {
    markOwn();
    offInput.disabled = !timedInput.checked;
  });
  offInput.addEventListener('input', markOwn);
  off.append(offInput);
  const expired = sale.timed && sale.offAt > 0 && sale.offAt <= Date.now();
  const note = document.createElement('span');
  note.className = 'hint';
  note.textContent = expired ? '已到下架时间，玩家不能购买' : '';
  row.append(name, price, timed, off, note);
  return row;
}

function renderHallCityIcons(parent) {
  const wrap = document.createElement('div');
  wrap.className = 'hall-city-icons';
  const catalog = levelMarkerCatalog();
  const title = document.createElement('h3');
  title.textContent = `现有主城图标 ${catalog.length}`;
  wrap.append(title);
  let group = '';
  for (const icon of catalog) {
    if (icon.group !== group) {
      group = icon.group;
      const head = document.createElement('h4');
      head.textContent = group;
      wrap.append(head);
    }
    const saved = Array.isArray(parent.icons) && parent.icons.some((row) => row.code === icon.code);
    const sale = cityIconSaleOf(parent, icon.code);
    const row = document.createElement('div');
    row.className = 'shop-admin-row';
    row.dataset.cityCode = icon.code;
    row.dataset.inherit = saved ? '0' : '1';
    const name = document.createElement('strong');
    name.className = 'shop-admin-name';
    name.textContent = `${icon.name} ${icon.code}`;
    const price = document.createElement('label');
    price.className = 'shop-admin-field';
    price.append('价格');
    const priceInput = document.createElement('input');
    priceInput.type = 'number';
    priceInput.min = '0';
    priceInput.max = '999999';
    priceInput.step = '1';
    priceInput.dataset.mallPrice = '1';
    priceInput.value = String(sale.price || 0);
    price.append(priceInput);
    const timed = document.createElement('label');
    timed.className = 'shop-admin-field';
    const timedInput = document.createElement('input');
    timedInput.type = 'checkbox';
    timedInput.dataset.mallTimed = '1';
    timedInput.checked = !!sale.timed;
    timed.append(timedInput, '限时销售');
    const off = document.createElement('label');
    off.className = 'shop-admin-field';
    off.append('下架时间');
    const offInput = document.createElement('input');
    offInput.type = 'datetime-local';
    offInput.dataset.mallOff = '1';
    offInput.disabled = !sale.timed;
    offInput.value = hallMallLocalInput(sale.offAt);
    const markOwn = () => { row.dataset.inherit = '0'; };
    priceInput.addEventListener('input', markOwn);
    timedInput.addEventListener('change', () => {
      markOwn();
      offInput.disabled = !timedInput.checked;
    });
    offInput.addEventListener('input', markOwn);
    off.append(offInput);
    const expired = sale.timed && sale.offAt > 0 && sale.offAt <= Date.now();
    const note = document.createElement('span');
    note.className = 'hint';
    note.textContent = expired ? '已到下架时间，玩家不能购买' : '';
    row.append(name, price, timed, off, note);
    wrap.append(row);
  }
  return wrap;
}

function setHallMallTab(tab) {
  hallMallGoods = readHallMallForm();
  hallMallTab = HALL_MALL_TABS.some((item) => item.id === tab) ? tab : 'item';
  for (const btn of document.querySelectorAll('#hallMallTabs .admin-tab')) {
    btn.classList.toggle('active', btn.dataset.mallTab === hallMallTab);
  }
  renderHallMall();
}

async function loadHallMallAdmin() {
  if (hallMallLoaded) {
    renderHallMall();
    return;
  }
  try {
    const data = await api('/hall-mall');
    hallMallGoods = Array.isArray(data.goods) ? data.goods : [];
    hallMallLoaded = true;
    renderHallMall();
    if (el('hallMallStatus')) el('hallMallStatus').textContent = '';
  } catch (err) {
    if (el('hallMallStatus')) el('hallMallStatus').textContent = err.message || '商城加载失败';
  }
}

let playerAdminQuery = '';
let playerAdminUid = 0;
let playerAdminDetail = null;
let playerAdminBusy = false;
let playerAdminPlayers = [];
let playerAdminPage = 0;
const PLAYER_ADMIN_PAGE = 10;

function formatPlayerSeen(ms) {
  const n = Number(ms) || 0;
  if (!n) return '没有记录';
  const d = new Date(n);
  const pad = (value) => String(value).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function playerAdminStatus(text, ok) {
  const status = el('playerAdminStatus');
  if (!status) return;
  status.className = ok ? 'status-line ok' : 'status-line';
  status.textContent = text || '';
}

function markPlayerAdminSelection() {
  const box = el('playerAdminList');
  if (!box) return;
  for (const row of box.querySelectorAll('.player-admin-pick')) {
    row.classList.toggle('is-selected', Number(row.dataset.uid) === playerAdminUid);
  }
}

async function searchPlayers(query, announce) {
  playerAdminQuery = String(query || '');
  try {
    const data = await api(`/players?q=${encodeURIComponent(playerAdminQuery)}`);
    playerAdminPlayers = data.players || [];
    if (announce) playerAdminPage = 0;
    renderPlayerAdminList();
    if (announce) {
      const count = playerAdminPlayers.length;
      playerAdminStatus(count ? `找到 ${count} 名玩家` : '没有匹配的玩家', !!count);
    }
  } catch (err) {
    playerAdminStatus(err.message || '查询失败');
  }
}

function renderPlayerAdminList() {
  const box = el('playerAdminList');
  if (!box) return;
  box.replaceChildren();
  const total = playerAdminPlayers.length;
  if (!total) {
    const empty = document.createElement('div');
    empty.className = 'order-empty';
    empty.textContent = '没有匹配的玩家。';
    box.append(empty);
    return;
  }
  const pages = Math.ceil(total / PLAYER_ADMIN_PAGE);
  if (playerAdminPage >= pages) playerAdminPage = pages - 1;
  if (playerAdminPage < 0) playerAdminPage = 0;
  const start = playerAdminPage * PLAYER_ADMIN_PAGE;
  for (const player of playerAdminPlayers.slice(start, start + PLAYER_ADMIN_PAGE)) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'player-admin-pick';
    row.dataset.uid = String(player.uid);
    const name = document.createElement('strong');
    name.textContent = player.name || '未命名';
    const meta = document.createElement('span');
    meta.textContent = `${player.id || player.uid} · ${player.username || '无账号名'} · ${player.tutorialDone ? '引导已完成' : '引导未完成'}${player.roomName ? ` · ${player.roomName}` : ''}`;
    row.append(name, meta);
    row.addEventListener('click', () => openPlayerAdmin(player.uid));
    box.append(row);
  }
  if (pages > 1) {
    const pager = document.createElement('div');
    pager.className = 'player-admin-pager';
    const prev = document.createElement('button');
    prev.type = 'button';
    prev.className = 'btn ghost small';
    prev.textContent = '上一页';
    prev.disabled = playerAdminPage <= 0;
    prev.addEventListener('click', () => {
      playerAdminPage -= 1;
      renderPlayerAdminList();
    });
    const label = document.createElement('span');
    label.textContent = `${playerAdminPage + 1} / ${pages}`;
    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'btn ghost small';
    next.textContent = '下一页';
    next.disabled = playerAdminPage >= pages - 1;
    next.addEventListener('click', () => {
      playerAdminPage += 1;
      renderPlayerAdminList();
    });
    pager.append(prev, label, next);
    box.append(pager);
  }
  markPlayerAdminSelection();
}

async function openPlayerAdmin(uid) {
  playerAdminUid = Number(uid) || 0;
  markPlayerAdminSelection();
  try {
    const data = await api(`/players/${playerAdminUid}`);
    playerAdminDetail = data.player || null;
    renderPlayerAdminDetail(playerAdminDetail);
    playerAdminStatus('', true);
  } catch (err) {
    playerAdminStatus(err.message || '读取玩家失败');
  }
}

function playerProfileCell(label, value) {
  const cell = document.createElement('div');
  cell.className = 'player-profile-cell';
  const key = document.createElement('span');
  key.textContent = label;
  const text = document.createElement('b');
  text.textContent = value;
  cell.append(key, text);
  return cell;
}

function playerDeleteButton(player) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn danger small';
  button.textContent = '删除账号';
  button.addEventListener('click', () => deletePlayerAccount(player));
  return button;
}

async function deletePlayerAccount(player) {
  const ok = window.confirm(`删除账号「${player.name}」？\n\n会立刻下线，并清掉登录、元宝、主公、信物、段位和好友。不能恢复。正在进行的对局不会回滚。`);
  if (!ok || playerAdminBusy) return;
  playerAdminBusy = true;
  try {
    await api(`/players/${player.uid}/delete`, { method: 'POST', body: '{}' });
    playerAdminPlayers = playerAdminPlayers.filter((row) => Number(row.uid) !== Number(player.uid));
    if (playerAdminUid === Number(player.uid)) {
      playerAdminUid = 0;
      playerAdminDetail = null;
      renderPlayerAdminDetail(null);
    }
    renderPlayerAdminList();
    playerAdminStatus(`已删除 ${player.name}`, true);
    toast(`已删除 ${player.name}`);
  } catch (err) {
    playerAdminStatus(err.message || '删除失败');
  } finally {
    playerAdminBusy = false;
  }
}

function playerRestrictionButton(player, field, label) {
  const banned = field === 'loginBanned' ? player.loginBanned : player.chatBanned;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = banned ? 'btn small' : 'btn danger small';
  button.textContent = label;
  button.addEventListener('click', () => setPlayerRestriction(player, field, !banned));
  return button;
}

function playerTutorialButton(player) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = player.tutorialDone ? 'btn small' : 'btn danger small';
  button.textContent = player.tutorialDone ? '改为未完成' : '改为已完成';
  button.addEventListener('click', () => setPlayerTutorial(player, !player.tutorialDone));
  return button;
}

async function setPlayerTutorial(player, done) {
  const text = done
    ? `把「${player.name}」标为已完成引导？\n\n之后登录不会再自动进入教学对局。`
    : `把「${player.name}」标为未完成引导？\n\n下次登录会再进入教学对局。`;
  if (!window.confirm(text) || playerAdminBusy) return;
  playerAdminBusy = true;
  try {
    const data = await api(`/players/${player.uid}/tutorial`, {
      method: 'POST',
      body: JSON.stringify({ tutorialDone: done }),
    });
    playerAdminDetail = data.player;
    renderPlayerAdminDetail(data.player);
    const label = done ? '已完成引导' : '未完成引导';
    playerAdminStatus(`${player.name} ${label}`, true);
    toast(`${player.name} ${label}`);
  } catch (err) {
    playerAdminStatus(err.message || '保存失败');
  } finally {
    playerAdminBusy = false;
  }
}

async function setPlayerRestriction(player, field, value) {
  const login = field === 'loginBanned';
  const text = value
    ? (login
      ? `禁止「${player.name}」登录？\n\n他会立刻下线，并且不能再登录。`
      : `禁止「${player.name}」发言？\n\n公共、房间、私聊和势力频道都会拦住。`)
    : (login ? `允许「${player.name}」登录？` : `允许「${player.name}」发言？`);
  if (!window.confirm(text) || playerAdminBusy) return;
  playerAdminBusy = true;
  try {
    const data = await api(`/players/${player.uid}/restrictions`, {
      method: 'POST',
      body: JSON.stringify({ [field]: value }),
    });
    playerAdminDetail = data.player;
    renderPlayerAdminDetail(data.player);
    const done = value
      ? (login ? '已禁止登录' : '已禁止发言')
      : (login ? '已允许登录' : '已允许发言');
    playerAdminStatus(`${player.name} ${done}`, true);
    toast(`${player.name} ${done}`);
  } catch (err) {
    playerAdminStatus(err.message || '保存失败');
  } finally {
    playerAdminBusy = false;
  }
}

function renderPlayerAdminDetail(player) {
  const box = el('playerAdminDetail');
  if (!box) return;
  box.replaceChildren();
  if (!player) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const profile = document.createElement('div');
  profile.className = 'player-profile';
  const head = document.createElement('div');
  head.className = 'player-profile-head';
  const who = document.createElement('div');
  const name = document.createElement('div');
  name.className = 'player-profile-name';
  name.textContent = player.name || '未命名';
  const id = document.createElement('div');
  id.className = 'player-profile-id';
  id.textContent = player.id || String(player.uid);
  who.append(name, id);
  const room = document.createElement('span');
  room.className = player.roomName ? 'player-profile-room is-in' : 'player-profile-room';
  room.textContent = player.roomName || '未进房';
  head.append(who, room);
  const grid = document.createElement('div');
  grid.className = 'player-profile-grid';
  grid.append(
    playerProfileCell('编号', String(player.uid)),
    playerProfileCell('账号', player.username || '无账号名'),
    playerProfileCell('段位', player.rankLine || '庶民 · 0星'),
    playerProfileCell('星盘', String(player.starDisks || 0)),
    playerProfileCell('最后上线', formatPlayerSeen(player.lastSeen)),
    playerProfileCell('最后 IP', player.lastIp || '没有记录'),
    playerProfileCell('是否完成引导', player.tutorialDone ? '已完成' : '未完成'),
  );
  const actions = document.createElement('div');
  actions.className = 'player-profile-actions';
  actions.append(
    playerRestrictionButton(player, 'loginBanned', player.loginBanned ? '允许登录' : '禁止登录'),
    playerRestrictionButton(player, 'chatBanned', player.chatBanned ? '允许发言' : '禁止发言'),
    playerTutorialButton(player),
    playerDeleteButton(player),
  );
  profile.append(head, grid, actions);

  const premiumForm = document.createElement('form');
  premiumForm.className = 'player-premium';
  const premiumLabel = document.createElement('label');
  premiumLabel.textContent = '元宝';
  const premiumInput = document.createElement('input');
  premiumInput.type = 'number';
  premiumInput.min = '0';
  premiumInput.max = '1000000000';
  premiumInput.step = '1';
  premiumInput.value = String(player.premium || 0);
  premiumLabel.append(premiumInput);
  const premiumBtn = document.createElement('button');
  premiumBtn.className = 'btn primary small';
  premiumBtn.type = 'submit';
  premiumBtn.textContent = '保存元宝';
  premiumForm.append(premiumLabel, premiumBtn);
  premiumForm.addEventListener('submit', (event) => {
    event.preventDefault();
    savePlayerPremium(player, premiumInput.value);
  });

  const generalHead = document.createElement('div');
  generalHead.className = 'player-general-head';
  const generalTitle = document.createElement('h3');
  generalTitle.textContent = '主公与信物';
  const unlockAll = document.createElement('button');
  unlockAll.type = 'button';
  unlockAll.className = 'btn small';
  unlockAll.textContent = '解锁全部';
  const missing = (player.generals || []).filter((general) => !general.owned).length;
  unlockAll.disabled = missing === 0;
  unlockAll.addEventListener('click', () => unlockAllPlayerGenerals(player, missing));
  generalHead.append(generalTitle, unlockAll);
  const generals = document.createElement('div');
  generals.className = 'player-generals';
  for (const general of player.generals || []) {
    generals.append(renderPlayerGeneral(player, general));
  }

  box.append(profile, premiumForm, generalHead, generals);
}

function renderPlayerGeneral(player, general) {
  const row = document.createElement('div');
  row.className = 'player-general-card';
  if (general.owned) row.classList.add('is-owned');
  if (general.active) row.classList.add('is-active');
  const name = document.createElement('div');
  name.className = 'player-general-name';
  const title = document.createElement('strong');
  title.textContent = general.name;
  const note = document.createElement('span');
  const marks = [`${general.star}星`, general.owned ? '已拥有' : '未拥有'];
  if (general.active) marks.push('上阵');
  note.textContent = marks.join(' · ');
  name.append(title, note);

  const tokenLabel = document.createElement('label');
  tokenLabel.textContent = '信物';
  const tokenInput = document.createElement('input');
  tokenInput.type = 'number';
  tokenInput.min = '0';
  tokenInput.max = '9999';
  tokenInput.step = '1';
  tokenInput.value = String(general.tokens || 0);
  tokenLabel.append(tokenInput);

  const actions = document.createElement('div');
  actions.className = 'player-general-actions';
  const ownBtn = document.createElement('button');
  ownBtn.type = 'button';
  ownBtn.className = general.owned ? 'btn danger small' : 'btn small';
  ownBtn.textContent = general.owned ? '收回' : '解锁';
  ownBtn.addEventListener('click', () => changePlayerGeneral(player, general, general.owned ? 'revoke' : 'unlock'));
  const tokenBtn = document.createElement('button');
  tokenBtn.type = 'button';
  tokenBtn.className = 'btn ghost small';
  tokenBtn.textContent = '保存信物';
  tokenBtn.addEventListener('click', () => savePlayerTokens(player, general, tokenInput.value));
  actions.append(ownBtn, tokenBtn);
  row.append(name, tokenLabel, actions);
  return row;
}

async function savePlayerPremium(player, raw) {
  const premium = Math.round(Number(raw));
  if (!Number.isInteger(premium) || premium < 0 || premium > 1000000000) {
    playerAdminStatus('元宝需要是 0 到 1000000000 的整数');
    return;
  }
  if (premium === Number(player.premium)) return;
  const ok = window.confirm(`把「${player.name}」的元宝从 ${player.premium} 改为 ${premium}？`);
  if (!ok || playerAdminBusy) return;
  playerAdminBusy = true;
  try {
    const data = await api(`/players/${player.uid}/premium`, {
      method: 'POST',
      body: JSON.stringify({ premium }),
    });
    playerAdminDetail = data.player;
    renderPlayerAdminDetail(data.player);
    playerAdminStatus(`已把元宝改为 ${data.player.premium}`, true);
    toast(`已把 ${player.name} 的元宝改为 ${data.player.premium}`);
    await searchPlayers(playerAdminQuery, false);
  } catch (err) {
    playerAdminStatus(err.message || '保存元宝失败');
  } finally {
    playerAdminBusy = false;
  }
}

async function changePlayerGeneral(player, general, op) {
  const verb = op === 'revoke' ? '收回' : '解锁';
  const extra = op === 'revoke' && general.active ? '收回后上阵会改到另一名已拥有的主公。' : '';
  const ok = window.confirm(`${verb}「${player.name}」的主公「${general.name}」？${extra ? `\n\n${extra}` : ''}`);
  if (!ok || playerAdminBusy) return;
  playerAdminBusy = true;
  try {
    const data = await api(`/players/${player.uid}/generals`, {
      method: 'POST',
      body: JSON.stringify({ portrait: general.portrait, op }),
    });
    playerAdminDetail = data.player;
    renderPlayerAdminDetail(data.player);
    playerAdminStatus(`已${verb} ${general.name}`, true);
    toast(`已${verb} ${player.name} 的主公 ${general.name}`);
  } catch (err) {
    playerAdminStatus(err.message || `${verb}失败`);
  } finally {
    playerAdminBusy = false;
  }
}

async function unlockAllPlayerGenerals(player, missing) {
  if (!missing) {
    playerAdminStatus('这名玩家已经拥有全部主公');
    return;
  }
  const ok = window.confirm(`为「${player.name}」解锁全部主公？\n\n还有 ${missing} 名未拥有，信物数量不变。`);
  if (!ok || playerAdminBusy) return;
  playerAdminBusy = true;
  try {
    const data = await api(`/players/${player.uid}/generals`, {
      method: 'POST',
      body: JSON.stringify({ op: 'unlock-all' }),
    });
    playerAdminDetail = data.player;
    renderPlayerAdminDetail(data.player);
    playerAdminStatus(`已解锁 ${data.unlocked} 名主公`, true);
    toast(`已为 ${player.name} 解锁 ${data.unlocked} 名主公`);
  } catch (err) {
    playerAdminStatus(err.message || '解锁全部失败');
  } finally {
    playerAdminBusy = false;
  }
}

async function savePlayerTokens(player, general, raw) {
  const count = Math.round(Number(raw));
  if (!Number.isInteger(count) || count < 0 || count > 9999) {
    playerAdminStatus('信物需要是 0 到 9999 的整数');
    return;
  }
  if (count === Number(general.tokens)) return;
  const ok = window.confirm(`把「${player.name}」的${general.name}信物从 ${general.tokens} 改为 ${count}？`);
  if (!ok || playerAdminBusy) return;
  playerAdminBusy = true;
  try {
    const data = await api(`/players/${player.uid}/tokens`, {
      method: 'POST',
      body: JSON.stringify({ portrait: general.portrait, count }),
    });
    playerAdminDetail = data.player;
    renderPlayerAdminDetail(data.player);
    playerAdminStatus(`已把${general.name}信物改为 ${count}`, true);
    toast(`已把 ${player.name} 的${general.name}信物改为 ${count}`);
  } catch (err) {
    playerAdminStatus(err.message || '保存信物失败');
  } finally {
    playerAdminBusy = false;
  }
}

const BOT_TYPE_LABEL = { parallel: '并行', score: '打分', sequence: '顺序', selector: '选择', action: '动作' };
const BOT_COMMAND_LABEL = {
  attack: '攻打城池', 'march-to': '行军', 'estate-plunder': '掠夺封地', 'recall-march': '召回部队',
  'return-conscript': '领主召回征调', 'station-march': '就地驻扎', 'retarget-march': '改打别的城',
  'retarget-cell': '改去别的格子', 'reinforce-march': '增援', chase: '追击', 'battle-detail': '查看战斗',
  'battle-dismiss': '关掉战斗', 'abandon-city': '放弃城池', 'city-defense-upgrade': '升级城防',
  'city-defense-repair': '修复城防', 'move-capital': '迁都', 'recruit-troops': '招兵', 'cancel-recruit': '取消招兵',
  build: '建造', 'cancel-build': '取消建造', 'demolish-building': '拆除建筑', 'fortress-build': '建造要塞',
  'fortress-repair': '修复要塞', 'fortress-demolish': '拆除要塞', 'estate-build': '建造封地',
  'estate-repair': '修复封地', 'estate-demolish': '拆除封地', 'transport-resource': '运送一批资源',
  'transport-task-create': '建立运输', 'transport-task-pause': '暂停运输', 'transport-task-resume': '继续运输',
  'transport-task-cancel': '取消运输', 'scheme-block': '封锁', 'scheme-intel': '刺探', 'scheme-steal': '偷取',
  'scheme-incite': '煽动', 'scheme-fire': '放火', 'scheme-dagger': '行刺', 'scheme-publicity': '宣传',
  'scheme-claim': '领取计谋', 'lord-skill-use': '使用主公技能', 'hegemony-choice': '争霸抉择', enfeoff: '分封',
  'vassal-request': '邀请或申请内阁', 'vassal-response': '回应结盟', 'vassal-choice': '选择势力关系',
  'vassal-garrison-start': '开始驻防', 'vassal-garrison-cancel': '取消驻防', 'vassal-notice-close': '关闭势力通知',
  'vassal-refresh': '刷新势力', 'vassal-tax': '收税', 'vassal-cabinet': '把附庸设为内阁',
  'vassal-cabinet-apply': '向领主申请内阁', 'vassal-cabinet-apply-reply': '回复内阁申请',
  'vassal-cabinet-clear': '取消内阁', 'vassal-gift-city': '把城赠给内阁', 'vassal-gift-reply': '回复赠城',
  'vassal-deprive': '剥夺附庸', 'vassal-rebel': '叛乱', 'raise-rebel-price': '提高叛乱代价',
  'vassal-mobilize': '动员附庸', 'troop-conscript': '征调附庸的兵', 'vassal-order-reply': '回复征调',
  'vassal-order-cancel': '取消征调', 'conscript-target-change': '更改征调目标', 'faction-badge-set': '设置势力徽章',
  'relief-request': '请求驰援', 'aid-request': '向领主求援', 'aid-cancel': '取消求援', 'relief-reply': '回复驰援',
  'relief-dispatch': '派出驰援', 'npc-draw': '招募家人', 'npc-abandon': '放弃家人', 'npc-acquire': '获得家人',
  'gender-set': '设置性别', 'kinship-propose': '提亲', 'kinship-reject': '拒绝结亲', 'kinship-accept': '答应结亲',
  'npc-marry': '结婚', 'npc-divorce': '离婚', 'npc-breed': '生育', 'npc-captive-execute': '处决俘虏',
  'npc-captive-notify': '通知俘虏', 'npc-captive-marry': '俘虏成婚', 'npc-captive-station': '俘虏驻守',
  'npc-captive-recall': '召回俘虏', 'npc-captive-breed': '俘虏生育', 'npc-station': '家人驻守',
  'npc-office-set': '任命官职', 'npc-city-dismiss': '解除城务', 'npc-recall': '召回家人',
  'npc-ransom-offer': '提出赎金', 'npc-captive-notice-close': '关闭俘虏通知', 'npc-ransom-reply': '回复赎金',
  'npc-release': '释放俘虏', 'npc-child-abandon': '放弃孩子', 'npc-child-raise': '抚养孩子',
  chat: '公共聊天', 'room-chat': '房间聊天', pm: '私聊', 'faction-chat': '势力聊天',
  'leave-round': '离开本局', stop: '停止操作', 'round-return': '返回本局',
};
const BOT_FACT_VALUES = {
  'victory.roomMode': [['hegemony', '争霸'], ['endless', '无尽']],
  'victory.victoryMode': [['honor', '荣誉达标'], ['survival', '一方独存'], ['timeout', '时间结算'], ['blood', '血战到底']],
};
const BOT_ATTACK_TARGETS = [
  ['lastHighest', '最后一座最高等级城'],
  ['leaderCity', '领先者旁边能打的城'],
  ['expandTarget', '扩张目标'],
  ['followTarget', '跟着赢的目标'],
];
const BOT_UNIT_LABEL = [['infantry', '步兵'], ['archer', '弓兵'], ['cavalry', '骑兵']];
const BOT_OPS = [
  ['eq', '等于'], ['neq', '不等于'], ['gt', '大于'], ['gte', '大于等于'],
  ['lt', '小于'], ['lte', '小于等于'], ['exists', '有值'],
];
const botAdmin = { schemes: [], commands: [], facts: [], schemeId: 'default', path: [], drag: null, weights: null, roster: [], actionTable: [] };

const BOT_WEIGHT_FIELDS = [
  { section: 'daily', key: 'maxActions', label: '每天最多指令', min: 1, max: 8, fallback: 3 },
  { section: 'survive', key: 'weight', label: '保命权重', min: 0, max: 100, fallback: 100 },
  { section: 'survive', key: 'foodDays', label: '粮不足天数', min: 0, max: 30, fallback: 1 },
  { section: 'stockpile', key: 'weight', label: '屯田权重', min: 0, max: 100, fallback: 40 },
  { section: 'recruit', key: 'weight', label: '招兵权重', min: 0, max: 100, fallback: 55 },
  { section: 'recruit', key: 'foodDaysAfter', label: '招完仍要养的天数', min: 0, max: 30, fallback: 2 },
  { section: 'expand', key: 'weight', label: '扩张权重', min: 0, max: 100, fallback: 70 },
  { section: 'expand', key: 'minTroops', label: '最低出征兵力', min: 0, max: 99999, fallback: 30 },
  { section: 'expand', key: 'garrisonMin', label: '守军下限', min: 0, max: 99999, fallback: 10 },
  { section: 'expand', key: 'foodDaysAfter', label: '出征后仍要养的天数', min: 0, max: 30, fallback: 2 },
];

function botDefaultWeights() {
  return {
    daily: { maxActions: 3 },
    survive: { weight: 100, foodDays: 1 },
    stockpile: { weight: 40 },
    recruit: { weight: 55, foodDaysAfter: 2 },
    expand: { weight: 70, minTroops: 30, garrisonMin: 10, foodDaysAfter: 2 },
  };
}

function botWeightValue(section, key, fallback) {
  const row = botAdmin.weights && botAdmin.weights[section];
  const value = row && row[key];
  return Number.isFinite(Number(value)) ? Number(value) : fallback;
}

function botEnsureWeights() {
  if (!botAdmin.weights || typeof botAdmin.weights !== 'object') botAdmin.weights = botDefaultWeights();
  for (const field of BOT_WEIGHT_FIELDS) {
    if (!botAdmin.weights[field.section] || typeof botAdmin.weights[field.section] !== 'object') {
      botAdmin.weights[field.section] = {};
    }
    if (!Number.isFinite(Number(botAdmin.weights[field.section][field.key]))) {
      botAdmin.weights[field.section][field.key] = field.fallback;
    }
  }
  return botAdmin.weights;
}

function botStatus(text, ok = false) {
  const status = el('botStatus');
  if (!status) return;
  status.textContent = text || '';
  status.className = ok ? 'status-line ok' : 'status-line';
}

function botCurrentScheme() {
  return botAdmin.schemes.find((scheme) => scheme.id === botAdmin.schemeId) || botAdmin.schemes[0] || null;
}

function botNodeAt(path) {
  const scheme = botCurrentScheme();
  if (!scheme || !scheme.root) return null;
  let node = scheme.root;
  for (const index of path) {
    if (!node || !Array.isArray(node.children) || !node.children[index]) return null;
    node = node.children[index];
  }
  return node;
}

function botParentAt(path) {
  if (!path.length) return null;
  return botNodeAt(path.slice(0, -1));
}

function botMarkDirty() {
  botStatus('还有未保存的修改。保存后，之后入座的机器人才会抄新名单、权重和方案。');
}

function botNewId() {
  return `n${Math.random().toString(36).slice(2, 7)}`;
}

function botApplyLoaded(data, schemeId) {
  botAdmin.schemes = Array.isArray(data.schemes) ? data.schemes : [];
  botAdmin.commands = Array.isArray(data.commands) ? data.commands : [];
  botAdmin.facts = Array.isArray(data.facts) ? data.facts : [];
  botAdmin.weights = data.weights && typeof data.weights === 'object' ? data.weights : botDefaultWeights();
  botAdmin.actionTable = Array.isArray(data.actionTable) ? data.actionTable : [];
  botAdmin.roster = Array.isArray(data.roster) ? data.roster.map((row) => ({
    name: row && row.name ? String(row.name) : '',
    brain: row && (row.brain === 'scheme' || row.brain === 'weights') ? row.brain : '',
    schemeId: row && row.schemeId ? String(row.schemeId) : 'default',
  })) : [];
  botEnsureWeights();
  const wanted = schemeId || botAdmin.schemeId;
  botAdmin.schemeId = botAdmin.schemes.some((scheme) => scheme.id === wanted)
    ? wanted
    : (botAdmin.schemes[0] ? botAdmin.schemes[0].id : 'default');
  if (!botNodeAt(botAdmin.path)) botAdmin.path = [];
  renderBotAdmin();
}

function renderBotAdmin() {
  const root = el('botTree');
  if (!root) return;
  root.replaceChildren();
  const tree = document.createElement('div');
  tree.className = 'bot-admin-tree';
  tree.append(renderBotSchemeColumn(), renderBotOutline(), renderBotInspector());
  root.append(renderBotRosterPanel(), renderBotWeightsPanel(), renderBotActionTable(), tree);
}

function renderBotRosterPanel() {
  const panel = document.createElement('section');
  panel.className = 'bot-column bot-roster-panel';
  const title = document.createElement('h3');
  title.textContent = '名单';
  const hint = document.createElement('p');
  hint.className = 'hint';
  hint.textContent = '开局按空位顺序补人。第 1 个空位用第 1 条。最多 12 名。大脑为权重决策时不选方案。';
  panel.append(title, hint);
  const table = document.createElement('div');
  table.className = 'bot-roster-table';
  const head = document.createElement('div');
  head.className = 'bot-roster-row bot-roster-head';
  head.append('名字', '大脑', '方案');
  table.append(head);
  botAdmin.roster.forEach((row, index) => {
    const line = document.createElement('div');
    line.className = 'bot-roster-row';
    const name = document.createElement('input');
    name.value = row.name || '';
    name.maxLength = 12;
    name.placeholder = `机器人${index + 1}`;
    name.addEventListener('input', () => {
      row.name = name.value;
      botMarkDirty();
    });
    const brain = document.createElement('select');
    for (const [value, label] of [['', '未写，回退方案树'], ['scheme', '方案树'], ['weights', '权重决策']]) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      brain.append(option);
    }
    brain.value = row.brain || '';
    const scheme = document.createElement('select');
    for (const item of botAdmin.schemes) {
      const option = document.createElement('option');
      option.value = item.id;
      option.textContent = item.name || item.id;
      scheme.append(option);
    }
    scheme.value = botAdmin.schemes.some((item) => item.id === row.schemeId) ? row.schemeId : (botAdmin.schemes[0] ? botAdmin.schemes[0].id : 'default');
    scheme.disabled = row.brain === 'weights';
    brain.addEventListener('change', () => {
      row.brain = brain.value;
      scheme.disabled = row.brain === 'weights';
      botMarkDirty();
    });
    scheme.addEventListener('change', () => {
      row.schemeId = scheme.value;
      botMarkDirty();
    });
    line.append(name, brain, scheme);
    table.append(line);
  });
  panel.append(table);
  const actions = document.createElement('div');
  actions.className = 'bot-node-actions';
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'bot-inline-btn';
  add.textContent = '增加一名';
  add.disabled = botAdmin.roster.length >= 12;
  add.addEventListener('click', () => {
    if (botAdmin.roster.length >= 12) return;
    botAdmin.roster.push({ name: '', brain: 'scheme', schemeId: botAdmin.schemeId || 'default' });
    renderBotAdmin();
    botMarkDirty();
  });
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'bot-inline-btn';
  remove.textContent = '删除最后一名';
  remove.disabled = botAdmin.roster.length < 1;
  remove.addEventListener('click', () => {
    if (!botAdmin.roster.length) return;
    botAdmin.roster.pop();
    renderBotAdmin();
    botMarkDirty();
  });
  actions.append(add, remove);
  panel.append(actions);
  return panel;
}

function renderBotActionTable() {
  const panel = document.createElement('section');
  panel.className = 'bot-column bot-action-panel';
  const title = document.createElement('h3');
  title.textContent = '动作对照';
  const hint = document.createElement('p');
  hint.className = 'hint';
  hint.textContent = '第一期已经会发的动作，和指令表里还没接上的动作。';
  panel.append(title, hint);
  const table = document.createElement('div');
  table.className = 'bot-action-table';
  for (const row of botAdmin.actionTable) {
    const line = document.createElement('div');
    line.className = 'bot-action-row';
    const name = document.createElement('strong');
    name.textContent = row.title || row.id;
    const state = document.createElement('span');
    state.textContent = row.supported ? '已支持' : '未支持';
    const commands = document.createElement('span');
    commands.textContent = Array.isArray(row.commands) ? row.commands.join('、') : '';
    line.append(name, state, commands);
    table.append(line);
  }
  panel.append(table);
  return panel;
}

function renderBotWeightsPanel() {
  const panel = document.createElement('section');
  panel.className = 'bot-column bot-weights-panel';
  const title = document.createElement('h3');
  title.textContent = '权重';
  const hint = document.createElement('p');
  hint.className = 'hint';
  hint.textContent = '权重决策机器人共用这一份。方案树机器人也用这里的每天最多指令。';
  panel.append(title, hint);
  const fields = document.createElement('div');
  fields.className = 'bot-fields bot-weight-fields';
  const weights = botEnsureWeights();
  for (const field of BOT_WEIGHT_FIELDS) {
    const input = document.createElement('input');
    input.type = 'number';
    input.min = String(field.min);
    input.max = String(field.max);
    input.step = '1';
    input.value = String(botWeightValue(field.section, field.key, field.fallback));
    input.addEventListener('input', () => {
      weights[field.section][field.key] = Math.round(Number(input.value));
      botMarkDirty();
    });
    fields.append(botLabeled(field.label, input));
  }
  panel.append(fields);
  return panel;
}

function renderBotSchemeColumn() {
  const column = document.createElement('section');
  column.className = 'bot-column';
  const title = document.createElement('h3');
  title.textContent = '方案';
  column.append(title);
  for (const scheme of botAdmin.schemes) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `bot-scheme-row${scheme.id === botAdmin.schemeId ? ' selected' : ''}`;
    button.textContent = scheme.name || scheme.id;
    button.addEventListener('click', () => {
      botAdmin.schemeId = scheme.id;
      botAdmin.path = [];
      renderBotAdmin();
    });
    column.append(button);
  }
  const scheme = botCurrentScheme();
  if (scheme) {
    const name = document.createElement('label');
    name.textContent = '方案名称';
    const input = document.createElement('input');
    input.value = scheme.name || '';
    input.maxLength = 24;
    input.addEventListener('input', () => {
      scheme.name = input.value;
      const row = column.querySelector('.bot-scheme-row.selected');
      if (row) row.textContent = input.value || scheme.id;
      botMarkDirty();
    });
    name.append(input);
    column.append(name);
    const idLine = document.createElement('p');
    idLine.className = 'hint';
    idLine.textContent = `编号 ${scheme.id}。房间按这个编号选用，改名称不会换编号。`;
    column.append(idLine);
  }
  const create = document.createElement('div');
  create.className = 'bot-create';
  const createInput = document.createElement('input');
  createInput.placeholder = '新方案名称';
  createInput.maxLength = 24;
  const createBtn = document.createElement('button');
  createBtn.type = 'button';
  createBtn.className = 'bot-inline-btn';
  createBtn.textContent = '新建';
  createBtn.addEventListener('click', () => {
    const name = createInput.value.trim();
    if (!name) {
      botStatus('先写新方案的名称。');
      return;
    }
    if (botAdmin.schemes.length >= 24) {
      botStatus('最多 24 份方案。');
      return;
    }
    const source = botAdmin.schemes.find((item) => item.id === 'default') || botCurrentScheme();
    const id = `s${Date.now().toString(36)}`.slice(0, 32);
    botAdmin.schemes.push({
      id,
      name,
      root: source && source.root ? JSON.parse(JSON.stringify(source.root)) : { id: 'root', type: 'parallel', title: '并行', children: [] },
    });
    botAdmin.schemeId = id;
    botAdmin.path = [];
    createInput.value = '';
    renderBotAdmin();
    botMarkDirty();
  });
  create.append(createInput, createBtn);
  column.append(create);
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'bot-inline-btn';
  remove.textContent = '删除这份方案';
  remove.disabled = botAdmin.schemes.length < 2;
  remove.addEventListener('click', () => {
    const current = botCurrentScheme();
    if (!current || botAdmin.schemes.length < 2) return;
    if (!window.confirm(`删除方案「${current.name || current.id}」？已经选它的房间，之后入座会改用默认方案。`)) return;
    botAdmin.schemes = botAdmin.schemes.filter((item) => item.id !== current.id);
    botAdmin.schemeId = botAdmin.schemes[0] ? botAdmin.schemes[0].id : 'default';
    botAdmin.path = [];
    renderBotAdmin();
    botMarkDirty();
  });
  column.append(remove);
  return column;
}

function renderBotOutline() {
  const column = document.createElement('section');
  column.className = 'bot-column';
  const title = document.createElement('h3');
  title.textContent = '行为树';
  column.append(title);
  const scheme = botCurrentScheme();
  if (!scheme || !scheme.root) {
    column.append('还没有方案');
    return column;
  }
  column.append(renderBotOutlineNode(scheme.root, [], 0));
  return column;
}

function renderBotOutlineNode(node, path, depth) {
  const wrap = document.createElement('div');
  const row = document.createElement('div');
  row.className = `bot-node-row${sameBotPath(path, botAdmin.path) ? ' selected' : ''}`;
  row.style.marginLeft = `${depth * 14}px`;
  row.draggable = path.length > 0;
  row.addEventListener('click', () => {
    botAdmin.path = path.slice();
    renderBotAdmin();
  });
  row.addEventListener('dragstart', (event) => {
    botAdmin.drag = path.slice();
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', path.join('/'));
    event.stopPropagation();
  });
  row.addEventListener('dragover', (event) => {
    if (!botAdmin.drag) return;
    event.preventDefault();
    clearBotDropMarks();
    const place = botDropPlace(row, event, node);
    row.classList.add(`drop-${place}`);
    row.dataset.dropPlace = place;
  });
  row.addEventListener('dragleave', () => row.classList.remove('drop-before', 'drop-after', 'drop-inside'));
  row.addEventListener('drop', (event) => {
    event.preventDefault();
    event.stopPropagation();
    const place = row.dataset.dropPlace || 'inside';
    clearBotDropMarks();
    moveBotNode(botAdmin.drag, path, place);
    botAdmin.drag = null;
  });
  const kind = document.createElement('span');
  kind.className = 'bot-type';
  kind.textContent = BOT_TYPE_LABEL[node.type] || node.type;
  const label = document.createElement('span');
  label.className = 'bot-row-title';
  label.textContent = node.title || BOT_TYPE_LABEL[node.type] || node.type;
  row.append(kind, label);
  wrap.append(row);
  for (let index = 0; index < (node.children || []).length; index += 1) {
    wrap.append(renderBotOutlineNode(node.children[index], path.concat(index), depth + 1));
  }
  return wrap;
}

function sameBotPath(left, right) {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

function clearBotDropMarks() {
  for (const row of document.querySelectorAll('.bot-node-row')) {
    row.classList.remove('drop-before', 'drop-after', 'drop-inside');
  }
}

function botDropPlace(row, event, node) {
  const rect = row.getBoundingClientRect();
  const y = event.clientY - rect.top;
  if (y < rect.height * 0.28) return 'before';
  if (y > rect.height * 0.72) return 'after';
  return node.type === 'action' ? 'after' : 'inside';
}

function botPathInside(path, ancestor) {
  return path.length > ancestor.length && ancestor.every((item, index) => item === path[index]);
}

function moveBotNode(from, to, place) {
  if (!from || !from.length || sameBotPath(from, to) || botPathInside(to, from)) return;
  const scheme = botCurrentScheme();
  if (!scheme) return;
  const sourceParent = botParentAt(from);
  if (!sourceParent || !Array.isArray(sourceParent.children)) return;
  const moving = sourceParent.children[from[from.length - 1]];
  if (!moving) return;
  sourceParent.children.splice(from[from.length - 1], 1);
  let dest = to.slice();
  if (dest.length && sameBotPath(dest.slice(0, -1), from.slice(0, -1)) && dest[dest.length - 1] > from[from.length - 1]) {
    dest[dest.length - 1] -= 1;
  }
  if (!dest.length && place !== 'inside') {
    sourceParent.children.splice(from[from.length - 1], 0, moving);
    return;
  }
  if (place === 'inside') {
    const parent = botNodeAt(dest);
    if (!parent || parent.type === 'action') {
      sourceParent.children.splice(from[from.length - 1], 0, moving);
      return;
    }
    if (!Array.isArray(parent.children)) parent.children = [];
    parent.children.push(moving);
    botAdmin.path = dest.concat(parent.children.length - 1);
  } else {
    const parent = botParentAt(dest) || scheme.root;
    if (!parent || parent.type === 'action' || !Array.isArray(parent.children)) {
      sourceParent.children.splice(from[from.length - 1], 0, moving);
      return;
    }
    let index = dest[dest.length - 1] + (place === 'after' ? 1 : 0);
    if (sameBotPath(dest.slice(0, -1), from.slice(0, -1)) && from[from.length - 1] < dest[dest.length - 1] + (place === 'after' ? 1 : 0)) {
      index = Math.max(0, index);
    }
    parent.children.splice(index, 0, moving);
    botAdmin.path = dest.slice(0, -1).concat(index);
  }
  renderBotAdmin();
  botMarkDirty();
}

function renderBotInspector() {
  const column = document.createElement('section');
  column.className = 'bot-column';
  const heading = document.createElement('h3');
  heading.textContent = '节点';
  column.append(heading);
  const node = botNodeAt(botAdmin.path);
  if (!node) {
    column.append('选中间的一个节点。');
    return column;
  }
  const fields = document.createElement('div');
  fields.className = 'bot-fields';
  fields.append(botTextField('名称', node.title || '', (value) => {
    node.title = value.slice(0, 24);
    const selected = document.querySelector('.bot-node-row.selected .bot-row-title');
    if (selected) selected.textContent = node.title || BOT_TYPE_LABEL[node.type];
    botMarkDirty();
  }));
  const typeLabel = document.createElement('label');
  typeLabel.textContent = '类型';
  const type = document.createElement('select');
  for (const [value, label] of Object.entries(BOT_TYPE_LABEL)) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    type.append(option);
  }
  type.value = node.type;
  type.addEventListener('change', () => {
    if (type.value === node.type) return;
    if (type.value === 'action' && node.children && node.children.length && !window.confirm('改成动作后，它下面的节点会去掉。')) {
      type.value = node.type;
      return;
    }
    node.type = type.value;
    if (node.type === 'action') {
      delete node.children;
      if (node.command === undefined) node.command = null;
      if (!node.args) node.args = {};
    } else {
      delete node.command;
      delete node.args;
      delete node.while;
      if (!Array.isArray(node.children)) node.children = [];
    }
    renderBotAdmin();
    botMarkDirty();
  });
  typeLabel.append(type);
  fields.append(typeLabel);
  const parent = botParentAt(botAdmin.path);
  if (parent && parent.type === 'score') fields.append(botScoreFields(node));
  fields.append(botConditionEditor('条件', node, 'when'));
  if (node.type === 'action') {
    fields.append(botCommandField(node));
    fields.append(botArgsEditor(node));
    fields.append(botConditionEditor('维持条件', node, 'while'));
  }
  column.append(fields);
  const actions = document.createElement('div');
  actions.className = 'bot-node-actions';
  if (node.type !== 'action') {
    const add = document.createElement('button');
    add.type = 'button';
    add.textContent = '添加子节点';
    add.addEventListener('click', () => {
      if (!Array.isArray(node.children)) node.children = [];
      node.children.push({ id: botNewId(), type: 'action', title: '新动作', command: null, args: {} });
      botAdmin.path = botAdmin.path.concat(node.children.length - 1);
      renderBotAdmin();
      botMarkDirty();
    });
    actions.append(add);
  }
  if (botAdmin.path.length) {
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '删除节点';
    remove.addEventListener('click', () => {
      const owner = botParentAt(botAdmin.path);
      if (!owner || !owner.children) return;
      owner.children.splice(botAdmin.path[botAdmin.path.length - 1], 1);
      botAdmin.path = botAdmin.path.slice(0, -1);
      renderBotAdmin();
      botMarkDirty();
    });
    actions.append(remove);
  }
  column.append(actions);
  return column;
}

function botTextField(labelText, value, onInput) {
  const label = document.createElement('label');
  label.textContent = labelText;
  const input = document.createElement('input');
  input.value = value;
  input.addEventListener('input', () => onInput(input.value));
  label.append(input);
  return label;
}

function botScoreFields(node) {
  const wrap = document.createElement('div');
  wrap.className = 'bot-fields';
  const spec = node.score && typeof node.score === 'object' ? node.score : { base: node.score };
  wrap.append(botTextField('分数', spec.base ?? node.score ?? 0, (value) => {
    const base = Math.round(Number(value) || 0);
    const prev = node.score && typeof node.score === 'object' ? { ...node.score, base } : { base };
    node.score = prev.threshold == null && !(prev.add && prev.add.length) && !(prev.sub && prev.sub.length) ? base : prev;
    botMarkDirty();
  }));
  wrap.append(botTextField('门槛', spec.threshold ?? '', (value) => {
    const base = typeof node.score === 'object' ? (Number(node.score.base) || 0) : (Number(node.score) || 0);
    const prev = node.score && typeof node.score === 'object' ? { ...node.score } : {};
    if (value === '') {
      delete prev.threshold;
      node.score = prev.add || prev.sub ? { ...prev, base } : base;
    } else {
      node.score = { ...prev, base, threshold: Math.round(Number(value) || 0) };
    }
    botMarkDirty();
  }));
  return wrap;
}

function botConditionList(node, key) {
  if (key === 'while') {
    if (!node.while) return [];
    return Array.isArray(node.while) ? node.while : [node.while];
  }
  return Array.isArray(node.when) ? node.when : [];
}

function botWriteConditions(node, key, list) {
  if (key === 'while') {
    if (!list.length) delete node.while;
    else node.while = list.length === 1 ? list[0] : list;
    return;
  }
  if (!list.length) delete node.when;
  else node.when = list;
}

function botConditionEditor(title, node, key) {
  const wrap = document.createElement('div');
  const heading = document.createElement('strong');
  heading.textContent = title;
  wrap.append(heading);
  const list = botConditionList(node, key).map((item) => ({ ...item }));
  list.forEach((item, index) => wrap.append(botConditionRow(node, key, list, item, index)));
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'bot-inline-btn';
  add.textContent = '加条件';
  add.addEventListener('click', () => {
    const next = botConditionList(node, key).slice();
    next.push({ op: 'eq', fact: (botAdmin.facts[0] && botAdmin.facts[0].path) || 'query.marchTroops', value: '' });
    botWriteConditions(node, key, next);
    renderBotAdmin();
    botMarkDirty();
  });
  wrap.append(add);
  return wrap;
}

function botConditionRow(node, key, list, item, index) {
  const row = document.createElement('div');
  row.className = 'bot-condition';
  const fact = document.createElement('select');
  const paths = new Set(botAdmin.facts.map((entry) => entry.path));
  if (item.fact && !paths.has(item.fact)) {
    const extra = document.createElement('option');
    extra.value = item.fact;
    extra.textContent = item.fact;
    fact.append(extra);
  }
  for (const entry of botAdmin.facts.filter((item) => item && !/\.(x|y)$/.test(item.path))) {
    const option = document.createElement('option');
    option.value = entry.path;
    option.textContent = entry.label;
    fact.append(option);
  }
  fact.value = item.fact || '';
  const op = document.createElement('select');
  for (const [value, label] of BOT_OPS) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    op.append(option);
  }
  op.value = item.op || 'eq';
  const value = botConditionValue(item.fact, item.value, op.value);
  const write = () => {
    const next = botConditionList(node, key).slice();
    let raw = op.value === 'exists' ? undefined : value.value;
    if (fact.value !== item.fact) {
      const choices = BOT_FACT_VALUES[fact.value];
      raw = op.value === 'exists' ? undefined : (choices ? choices[0][0] : 0);
    }
    const rowValue = raw == null || raw === '' ? '' : (/^-?\d+(\.\d+)?$/.test(String(raw)) ? Number(raw) : raw);
    next[index] = { op: op.value, fact: fact.value, ...(raw == null ? {} : { value: rowValue }) };
    botWriteConditions(node, key, next);
    botMarkDirty();
    if (fact.value !== item.fact || (op.value === 'exists') !== (item.op === 'exists')) renderBotAdmin();
  };
  fact.addEventListener('change', write);
  op.addEventListener('change', write);
  value.addEventListener('input', write);
  value.addEventListener('change', write);
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'bot-inline-btn';
  remove.textContent = '去掉';
  remove.addEventListener('click', () => {
    const next = botConditionList(node, key).slice();
    next.splice(index, 1);
    botWriteConditions(node, key, next);
    renderBotAdmin();
    botMarkDirty();
  });
  row.append(fact, op, value, remove);
  return row;
}

function botCommandField(node) {
  const label = document.createElement('label');
  label.textContent = '指令';
  const select = document.createElement('select');
  const none = document.createElement('option');
  none.value = '';
  none.textContent = '不发指令';
  select.append(none);
  const groups = new Map();
  for (const command of botAdmin.commands) {
    if (!groups.has(command.group)) groups.set(command.group, []);
    groups.get(command.group).push(command);
  }
  for (const [group, commands] of groups) {
    const box = document.createElement('optgroup');
    box.label = group;
    for (const command of commands) {
      const option = document.createElement('option');
      option.value = command.name;
      option.textContent = BOT_COMMAND_LABEL[command.name] || command.group;
      box.append(option);
    }
    select.append(box);
  }
  if (node.command && ![...groups.values()].some((list) => list.some((command) => command.name === node.command))) {
    const option = document.createElement('option');
    option.value = node.command;
    option.textContent = BOT_COMMAND_LABEL[node.command] || '当前操作';
    select.append(option);
  }
  select.value = node.command || '';
  select.addEventListener('change', () => {
    node.command = select.value || null;
    if (node.command === 'attack') {
      node.args = {
        cityId: '$query.lastHighest.id',
        x: '$query.lastHighest.x',
        y: '$query.lastHighest.y',
        sources: [{ type: 'city', cityId: '$query.mainCity.id', unitType: 'infantry', troops: 30 }],
      };
    } else if (node.command === 'vassal-request') {
      node.args = { playerId: '$query.lastHighest.ownerId', kind: 'invite' };
    } else if (node.command === 'recruit-troops') {
      node.args = { cityId: '$query.mainCity.id', unitType: 'infantry', qty: 10 };
    } else {
      node.args = {};
    }
    renderBotAdmin();
    botMarkDirty();
  });
  label.append(select);
  return label;
}

function botConditionValue(fact, current, op) {
  if (op === 'exists') {
    const hidden = document.createElement('input');
    hidden.hidden = true;
    return hidden;
  }
  const choices = BOT_FACT_VALUES[fact];
  if (choices) {
    const select = document.createElement('select');
    for (const [value, label] of choices) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      select.append(option);
    }
    select.value = choices.some(([value]) => value === current) ? current : choices[0][0];
    return select;
  }
  const input = document.createElement('input');
  input.type = 'number';
  input.value = current == null ? '' : String(current);
  return input;
}

function botChoiceSelect(choices, current) {
  const select = document.createElement('select');
  for (const [value, label] of choices) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    select.append(option);
  }
  select.value = choices.some(([value]) => value === current) ? current : choices[0][0];
  return select;
}

function botArgsEditor(node) {
  const wrap = document.createElement('div');
  wrap.className = 'bot-fields';
  if (!node.command) return wrap;
  if (node.command === 'attack') return botAttackFields(node, wrap);
  if (node.command === 'vassal-request') return botVassalFields(node, wrap);
  if (node.command === 'recruit-troops') return botRecruitFields(node, wrap);
  const note = document.createElement('p');
  note.className = 'hint';
  note.textContent = '这项操作不用再填内容。';
  wrap.append(note);
  return wrap;
}

function botAttackTargetKey(cityId) {
  const text = String(cityId || '');
  if (text.includes('leaderCity')) return 'leaderCity';
  if (text.includes('expandTarget')) return 'expandTarget';
  if (text.includes('followTarget')) return 'followTarget';
  return 'lastHighest';
}

function botAttackSourceQuery(target) {
  if (target === 'expandTarget') return '$query.expandSources';
  if (target === 'followTarget') return '$query.followSources';
  return '$query.victorySources';
}

function botAttackFields(node, wrap) {
  const args = node.args || {};
  const querySources = typeof args.sources === 'string' && args.sources.startsWith('$query.');
  const source = Array.isArray(args.sources) ? args.sources[0] || {} : {};
  const target = botAttackTargetKey(args.cityId);
  const targetSelect = botChoiceSelect(BOT_ATTACK_TARGETS, target);
  const unitSelect = botChoiceSelect(BOT_UNIT_LABEL, source.unitType || 'infantry');
  const count = document.createElement('input');
  count.type = 'number';
  count.min = '1';
  count.value = source.troops == null ? '30' : String(source.troops);
  const write = () => {
    const picked = BOT_ATTACK_TARGETS.some(([value]) => value === targetSelect.value) ? targetSelect.value : 'lastHighest';
    const city = `$query.${picked}`;
    node.args = {
      cityId: `${city}.id`,
      x: `${city}.x`,
      y: `${city}.y`,
      sources: botAttackSourceQuery(picked),
    };
    botMarkDirty();
  };
  targetSelect.addEventListener('change', write);
  if (!querySources) {
    unitSelect.addEventListener('change', write);
    count.addEventListener('input', write);
  }
  wrap.append(botLabeled('打哪座城', targetSelect));
  if (querySources) {
    const note = document.createElement('p');
    note.className = 'hint';
    note.textContent = '出征兵力和出发城按当前查询计算，可从多座城一起出。';
    wrap.append(note);
  } else {
    wrap.append(botLabeled('兵种', unitSelect), botLabeled('从主城出兵', count));
  }
  return wrap;
}

function botVassalFields(node, wrap) {
  const args = node.args || {};
  const kind = botChoiceSelect([['invite', '邀请对方做我的内阁'], ['apply', '申请做对方的内阁']], args.kind === 'apply' ? 'apply' : 'invite');
  const who = document.createElement('p');
  who.className = 'hint';
  who.textContent = '对象是最后一座最高等级城的城主。';
  const write = () => {
    node.args = { playerId: '$query.lastHighest.ownerId', kind: kind.value };
    botMarkDirty();
  };
  kind.addEventListener('change', write);
  wrap.append(botLabeled('怎么做', kind), who);
  return wrap;
}

function botRecruitFields(node, wrap) {
  const args = node.args || {};
  const unit = botChoiceSelect(BOT_UNIT_LABEL, args.unitType || 'infantry');
  const count = document.createElement('input');
  count.type = 'number';
  count.min = '1';
  count.value = args.qty == null ? '10' : String(args.qty);
  const where = document.createElement('p');
  where.className = 'hint';
  where.textContent = '在主城招兵。';
  const write = () => {
    node.args = {
      cityId: '$query.mainCity.id',
      unitType: unit.value,
      qty: Math.max(1, Math.round(Number(count.value) || 1)),
    };
    botMarkDirty();
  };
  unit.addEventListener('change', write);
  count.addEventListener('input', write);
  wrap.append(where, botLabeled('兵种', unit), botLabeled('数量', count));
  return wrap;
}

function botLabeled(text, field) {
  const label = document.createElement('label');
  label.textContent = text;
  label.append(field);
  return label;
}

async function loadBotAdmin() {
  const data = await api('/bots');
  botApplyLoaded(data);
  botStatus('');
}

async function saveBotAdmin() {
  try {
    const data = await api('/bots', {
      method: 'PUT',
      body: JSON.stringify({ schemes: botAdmin.schemes, weights: botEnsureWeights(), roster: botAdmin.roster }),
    });
    botApplyLoaded(data, botAdmin.schemeId);
    botStatus('已保存。之后入座的机器人按名单抄走名字和大脑。', true);
    toast('机器人方案已保存');
  } catch (err) {
    botStatus(err.message || '保存失败');
    toast(err.message || '保存失败', 'error');
  }
}

async function resetBotAdmin() {
  if (!window.confirm('恢复成只有默认方案？其它方案会删掉，名单清空，权重回到默认。已经入座的机器人不受影响。')) return;
  try {
    const data = await api('/bots/reset', { method: 'POST', body: '{}' });
    botApplyLoaded(data, 'default');
    botStatus('已恢复默认方案。', true);
    toast('机器人方案已恢复默认');
  } catch (err) {
    botStatus(err.message || '恢复失败');
    toast(err.message || '恢复失败', 'error');
  }
}

async function loadClientVersion() {
  const data = await api('/version');
  const input = el('clientVersionInput');
  if (input && document.activeElement !== input) input.value = data.version || '';
}

async function saveClientVersion() {
  const input = el('clientVersionInput');
  const version = String(input && input.value || '').trim();
  const status = el('clientVersionStatus');
  try {
    const data = await api('/version', { method: 'PUT', body: JSON.stringify({ version }) });
    if (input) input.value = data.version || version;
    if (status) {
      status.className = 'status-line ok';
      status.textContent = `已保存。登录页将显示 version: ${data.version || version}`;
    }
    toast(`已保存版本号：${data.version || version}`);
  } catch (err) {
    if (status) {
      status.className = 'status-line';
      status.textContent = err.message || '保存失败';
    }
    toast(err.message || '保存失败', 'error');
  }
}

async function loadPlayerAdmin() {
  const input = el('playerSearchInput');
  if (input && input.value !== playerAdminQuery) input.value = playerAdminQuery;
  await searchPlayers(playerAdminQuery, false);
  if (playerAdminUid) await openPlayerAdmin(playerAdminUid);
}

function switchView(view) {
  if (view === 'rankRewards') {
    view = 'rankedQueue';
    setRankedAdminTab('rewards');
  }
  const previousView = activeView;
  activeView = view;
  if (previousView === 'maps' && view !== 'maps') {
    const id = mapLockId;
    mapLockId = '';
    mapEditBlocked = false;
    if (id) releaseEditLockQuiet('map', id);
  }
  if (previousView === 'ruleEdit' && view !== 'ruleEdit') releaseRuleLock();
  const railView = view === 'roomDetail' || view === 'roomAnalytics' || view === 'createRoom'
    ? 'rooms'
    : view === 'ruleEdit'
      ? 'rules'
      : view;
  for (const btn of document.querySelectorAll('.rail-btn')) {
    btn.classList.toggle('active', btn.dataset.view === railView);
  }
  for (const v of ['rooms', 'roomDetail', 'roomAnalytics', 'createRoom', 'rules', 'ruleEdit', 'maps', 'orders', 'shop', 'hallMall', 'npcs', 'bots', 'draws', 'achievements', 'rankedQueue', 'matchQueue', 'tutorial', 'version', 'players', 'admins', 'oauth']) {
    el(`view-${v}`).hidden = v !== view;
  }
  if (view === 'rooms' && snapshot) renderRooms(snapshot);
  if (view === 'tutorial' && snapshot) renderServerRoomRules(snapshot);
  if (view === 'roomDetail' && snapshot) renderRoom(snapshot);
  if (view === 'roomAnalytics' && snapshot) {
    if (snapshot.analytics) {
      pushAnalyticsSample(snapshot);
      renderAnalytics(snapshot);
    }
  }
  if (view === 'createRoom' && snapshot) {
    renderCreateRoomSources(snapshot, refs.createRoomRuleSelect?.value || '');
    renderCreateRoomPreview(snapshot);
  }
  if (view === 'rules' && snapshot) renderRuleSets(snapshot);
  if (view === 'maps') {
    if (!editor.map && snapshot && snapshot.maps.length) {
      loadMap(snapshot.maps[0].id).catch((err) => {
        if (err && err.code === 'edit-expired') return;
        showMapStatus(err.message, 'warn', err.code === 'edit-lock');
        toast(err.message, 'error');
      });
    } else {
      if (editor.map) {
        const id = editor.map.id;
        acquireEditLock('map', id).then(() => {
          if (activeView !== 'maps' || !editor.map || editor.map.id !== id) {
            releaseEditLockQuiet('map', id);
            return;
          }
          mapLockId = id;
          mapEditBlocked = false;
        }).catch((err) => {
          if (err && err.code === 'edit-expired') return;
          if (err && err.code === 'edit-lock') {
            mapLockId = '';
            mapEditBlocked = true;
            showMapStatus(err.message, 'warn', true);
            toast(err.message, 'error');
          }
        });
      }
      fitCanvas();
    }
    refreshActiveAssetPalette();
  }
  if (view === 'orders' && snapshot) renderOrders(snapshot);
  if (view === 'shop' && snapshot && snapshot.shop && !shopFormDirty) fillShopForm(snapshot.shop);
  if (view === 'hallMall') loadHallMallAdmin();
  if (view === 'npcs') setNpcAdminTab(npcAdminTab);
  if (view === 'draws') loadDrawAdmin();
  if (view === 'bots') loadBotAdmin().catch((err) => toast(err.message, 'error'));
  if (view === 'achievements') loadAchievementAdmin();
  if (view === 'rankedQueue') {
    if (snapshot) {
      renderQueueSizes(snapshot);
      renderRankRewards(snapshot);
    } else {
      rankSchemes = [];
      rankActiveId = '';
      rankSchemeMode = '';
      renderRankSchemeScreen();
    }
  }
  if (view === 'version') loadClientVersion().catch((err) => toast(err.message, 'error'));
  if (view === 'players') loadPlayerAdmin();
  if (view === 'admins') loadAdminAccounts();
  if (view === 'oauth') loadFunloomOauth();
  if (snapshot) syncConfigRoomPicker(snapshot);
  if (RUNTIME_VIEWS.has(view)) refresh(true);
}

/* ------------------------------------------------------------------ */
/* 事件                                                                */
/* ------------------------------------------------------------------ */

for (const btn of document.querySelectorAll('.rail-btn')) {
  btn.addEventListener('click', () => switchView(btn.dataset.view));
}

const playerSearchForm = el('playerSearchForm');
if (playerSearchForm) {
  playerSearchForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = el('playerSearchInput');
    searchPlayers(input ? input.value : '', true);
  });
}

for (const btn of document.querySelectorAll('#hallMallTabs .admin-tab')) {
  btn.addEventListener('click', () => setHallMallTab(btn.dataset.mallTab));
}

el('addHallMallBtn')?.addEventListener('click', () => {
  hallMallGoods = readHallMallForm();
  hallMallGoods.push({
    id: `goods-${Date.now().toString(36)}`,
    category: hallMallTab,
    name: '新商品',
    price: 0,
    offAt: 0,
    timed: false,
    link: '',
  });
  renderHallMall();
});

el('saveHallMallBtn')?.addEventListener('click', async () => {
  const button = el('saveHallMallBtn');
  button.disabled = true;
  try {
    const data = await api('/hall-mall', {
      method: 'PUT',
      body: JSON.stringify({ goods: readHallMallForm() }),
    });
    hallMallGoods = Array.isArray(data.goods) ? data.goods : [];
    hallMallLoaded = true;
    renderHallMall();
    if (el('hallMallStatus')) el('hallMallStatus').textContent = '商品已保存';
    toast('商城商品已保存');
  } catch (err) {
    if (el('hallMallStatus')) el('hallMallStatus').textContent = err.message || '保存失败';
  } finally {
    button.disabled = false;
  }
});

for (const btn of document.querySelectorAll('#rankedAdminTabs .admin-tab')) {
  btn.addEventListener('click', () => {
    setRankedAdminTab(btn.dataset.rankedTab);
    if (btn.dataset.rankedTab === 'rewards' && snapshot) renderRankRewards(snapshot);
  });
}

// 房间数据页内的标签页：玩家 / 规则 / 地图
for (const btn of document.querySelectorAll('#roomTabs .room-tab')) {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.roomTab;
    for (const b of document.querySelectorAll('#roomTabs .room-tab')) b.classList.toggle('active', b === btn);
    for (const panel of document.querySelectorAll('.room-tab-panel')) {
      panel.hidden = panel.id !== `roomTab-${tab}`;
    }
  });
}

if (refs.configRoomSelect) {
  refs.configRoomSelect.addEventListener('change', () => {
    configRoomId = refs.configRoomSelect.value;
    refresh(true).catch((err) => toast(err.message, 'error'));
  });
}

el('refreshBtn').addEventListener('click', async () => {
  await refresh(true);
  toast('已刷新');
});

if (el('refreshAnalyticsBtn')) {
  el('refreshAnalyticsBtn').addEventListener('click', async () => {
    await refresh(true);
    toast('统计已刷新');
  });
}

// 房间数据 → 统计分析（统计当前打开的这个房间）
if (el('roomAnalyticsBtn')) {
  el('roomAnalyticsBtn').addEventListener('click', async () => {
    switchView('roomAnalytics');
    await refresh(true).catch((err) => toast(err.message, 'error'));
  });
}

if (el('roomAnalyticsBackBtn')) {
  el('roomAnalyticsBackBtn').addEventListener('click', () => switchView('roomDetail'));
}

el('dissolveBtn').addEventListener('click', () => resetRoom().catch((e) => toast(e.message, 'error')));

if (el('refreshRoomsBtn')) {
  el('refreshRoomsBtn').addEventListener('click', async () => {
    await refresh(true);
    toast('已刷新房间管理');
  });
}
for (const id of ['matchRoomRuleSelect', 'rankedRoomRuleSelect']) {
  if (!el(id)) continue;
  el(id).addEventListener('change', () => { serverRoomRulesDirty = true; });
}
if (el('tutorialRuleSelect')) {
  el('tutorialRuleSelect').addEventListener('change', () => { tutorialRuleDirty = true; });
}
if (el('saveClientVersionBtn')) {
  el('saveClientVersionBtn').addEventListener('click', () => saveClientVersion());
}
if (el('botSaveBtn')) el('botSaveBtn').addEventListener('click', () => saveBotAdmin());
if (el('botResetBtn')) el('botResetBtn').addEventListener('click', () => resetBotAdmin());
if (el('saveRankedQueueBtn')) {
  el('saveRankedQueueBtn').addEventListener('click', () => saveQueueSize('ranked'));
}
if (el('addRankSettingBtn')) {
  el('addRankSettingBtn').addEventListener('click', () => addRankSetting());
}
if (el('importRankSettingBtn') && el('importRankSettingFile')) {
  el('importRankSettingBtn').addEventListener('click', () => el('importRankSettingFile').click());
  el('importRankSettingFile').addEventListener('change', (event) => {
    const input = event.currentTarget;
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    importRankSettingFile(file).catch((err) => toast(err.message, 'error'));
  });
}
if (el('importRankRewardBtn') && el('importRankRewardFile')) {
  el('importRankRewardBtn').addEventListener('click', () => el('importRankRewardFile').click());
  el('importRankRewardFile').addEventListener('change', (event) => {
    const input = event.currentTarget;
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    importRankRewardFile(file).catch((err) => toast(err.message, 'error'));
  });
}
if (el('backRankSettingBtn')) {
  el('backRankSettingBtn').addEventListener('click', () => {
    if (rankSettingMode === 'edit') flushRankSettingForm();
    rankSettingMode = '';
    rankSettingId = '';
    renderRankSettingScreen();
  });
}
if (el('rankSettingEditor')) {
  el('rankSettingEditor').addEventListener('input', () => {
    if (rankSettingMode !== 'edit') return;
    flushRankSettingForm();
    rankSettingsDirty = true;
  });
  el('rankSettingEditor').addEventListener('change', () => {
    if (rankSettingMode !== 'edit') return;
    flushRankSettingForm();
    rankSettingsDirty = true;
  });
}
if (el('saveMatchQueueBtn')) {
  el('saveMatchQueueBtn').addEventListener('click', () => saveQueueSize('match'));
}
if (el('roomIdleMinutesInput')) {
  el('roomIdleMinutesInput').addEventListener('input', () => { roomIdleDirty = true; });
}
if (el('saveRoomIdleBtn')) {
  el('saveRoomIdleBtn').addEventListener('click', async () => {
    const status = el('roomIdleStatus');
    const minutes = Math.round(Number(el('roomIdleMinutesInput') && el('roomIdleMinutesInput').value));
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 180) {
      if (status) {
        status.className = 'status-line';
        status.textContent = '无操作解散时间请填写 1 到 180 的整数分钟';
      }
      toast('无操作解散时间请填写 1 到 180 的整数分钟', 'error');
      return;
    }
    try {
      const data = await api('/room-idle-minutes', {
        method: 'PUT',
        body: JSON.stringify({ minutes }),
      });
      roomIdleDirty = false;
      renderRoomIdle(data);
      if (status) {
        status.className = 'status-line ok';
        status.textContent = `已保存。对局超过 ${minutes} 分钟没有任何玩家操作，房间解散。`;
      }
      toast('已保存无操作时间');
    } catch (err) {
      if (status) {
        status.className = 'status-line';
        status.textContent = err.message || '保存失败';
      }
      toast(err.message || '保存失败', 'error');
    }
  });
}
if (el('saveTutorialRuleBtn')) {
  el('saveTutorialRuleBtn').addEventListener('click', async () => {
    const status = el('tutorialRuleStatus');
    try {
      const data = await api('/tutorial-rule', {
        method: 'PUT',
        body: JSON.stringify({
          ruleId: el('tutorialRuleSelect') ? el('tutorialRuleSelect').value : '',
        }),
      });
      snapshot = data;
      tutorialRuleDirty = false;
      renderServerRoomRules(data);
      const savedRuleId = data && data.matchSettings ? String(data.matchSettings.tutorialRuleId || '') : '';
      if (status) {
        status.className = 'status-line ok';
        status.textContent = savedRuleId
          ? '已保存。新的未完成账号下次登录进入教学对局。'
          : '已保存。新手引导当前不启用。';
      }
      toast('已保存新手引导');
    } catch (err) {
      if (status) {
        status.className = 'status-line';
        status.textContent = err.message || '保存失败';
      }
      toast(err.message || '保存失败', 'error');
    }
  });
}
if (el('saveServerRoomRulesBtn')) {
  el('saveServerRoomRulesBtn').addEventListener('click', async () => {
    const status = el('serverRoomRuleStatus');
    try {
      await api('/match-room-rules', {
        method: 'PUT',
        body: JSON.stringify({
          matchRuleId: el('matchRoomRuleSelect') ? el('matchRoomRuleSelect').value : '',
          rankedRuleId: el('rankedRoomRuleSelect') ? el('rankedRoomRuleSelect').value : '',
        }),
      });
      serverRoomRulesDirty = false;
      if (status) {
        status.className = 'status-line ok';
        status.textContent = '已保存。之后服务器创建的匹配房间和排位房间使用这两套游戏规则。';
      }
      toast('已保存服务器房间规则');
    } catch (err) {
      if (status) {
        status.className = 'status-line';
        status.textContent = err.message || '保存失败';
      }
      toast(err.message || '保存失败', 'error');
    }
  });
}
if (el('roomsDissolveBtn')) {
  el('roomsDissolveBtn').addEventListener('click', () => resetRoom().catch((e) => toast(e.message, 'error')));
}
if (refs.roomBackBtn) {
  refs.roomBackBtn.addEventListener('click', () => {
    detailRoom = null;
    switchView('rooms');
  });
}
if (refs.createRoomBtn) {
  refs.createRoomBtn.addEventListener('click', () => {
    if (snapshot) openCreateRoom();
    else refresh(true).then(() => openCreateRoom()).catch((e) => toast(e.message, 'error'));
  });
}
if (refs.createRoomBackBtn) {
  refs.createRoomBackBtn.addEventListener('click', () => switchView('rooms'));
}
if (refs.createRoomRuleSelect) {
  refs.createRoomRuleSelect.addEventListener('change', () => {
    createRoomDraftId = '';
    if (snapshot) {
      const rules = (Array.isArray(snapshot.ruleSets) ? snapshot.ruleSets : []).filter((item) => item.mapId);
      syncCreateRoomCapacity(rules.find((rule) => rule.id === refs.createRoomRuleSelect.value));
      renderCreateRoomPreview(snapshot);
    }
  });
}
if (refs.createRoomModeSelect) {
  refs.createRoomModeSelect.addEventListener('change', () => {
    if (snapshot) renderCreateRoomPreview(snapshot);
  });
}
if (refs.ruleMapSelect) {
  refs.ruleMapSelect.addEventListener('change', () => {
    loadRuleCityLevels(refs.ruleMapSelect.value, ruleLevelDraft).catch((e) => {
      if (refs.ruleCityLevelsStatus) refs.ruleCityLevelsStatus.textContent = `读取地图等级失败：${e.message}`;
    });
  });
}
if (refs.saveRuleSetBtn) {
  refs.saveRuleSetBtn.addEventListener('click', () => saveRuleSet().catch((e) => toast(e.message, 'error')));
}
if (refs.cancelRuleSetBtn) {
  refs.cancelRuleSetBtn.addEventListener('click', () => cancelEditRuleSet());
}
if (refs.createRuleSetBtn) {
  refs.createRuleSetBtn.addEventListener('click', () => showRuleEdit(null));
}
if (refs.importRuleSetBtn && refs.importRuleSetFile) {
  refs.importRuleSetBtn.addEventListener('click', () => refs.importRuleSetFile.click());
  refs.importRuleSetFile.addEventListener('change', (event) => {
    const input = event.currentTarget;
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    importRuleFile(file).catch((e) => toast(e.message, 'error'));
  });
}
if (refs.ruleBackBtn) {
  refs.ruleBackBtn.addEventListener('click', () => cancelEditRuleSet());
}
if (refs.saveRoomDraftBtn) {
  refs.saveRoomDraftBtn.addEventListener('click', () => saveRoomDraft().catch((e) => toast(e.message, 'error')));
}
if (refs.applyRoomConfigBtn) {
  refs.applyRoomConfigBtn.addEventListener('click', () => applyRoomConfig().catch((e) => toast(e.message, 'error')));
}
if (refs.roomRuleUpdateBtn) {
  refs.roomRuleUpdateBtn.addEventListener('click', () => updateRoomRule().catch((e) => toast(e.message, 'error')));
}
if (refs.deleteRoomBtn) {
  refs.deleteRoomBtn.addEventListener('click', () => deleteRoom().catch((e) => toast(e.message, 'error')));
}

if (refs.refreshOrdersBtn) {
  refs.refreshOrdersBtn.addEventListener('click', () => {
    refresh(true).then(() => {
      if (snapshot) renderOrders(snapshot);
      toast('已刷新订单');
    });
  });
}
if (refs.orderFilter) {
  refs.orderFilter.addEventListener('change', () => {
    orderPage = 1;
    if (snapshot) renderOrders(snapshot);
  });
}
if (refs.orderPrevBtn) {
  refs.orderPrevBtn.addEventListener('click', () => {
    if (orderPage > 1) orderPage -= 1;
    if (snapshot) renderOrders(snapshot);
  });
}
if (refs.orderNextBtn) {
  refs.orderNextBtn.addEventListener('click', () => {
    orderPage += 1;
    if (snapshot) renderOrders(snapshot);
  });
}

if (refs.saveShopBtn) {
  refs.saveShopBtn.addEventListener('click', () => saveShop().catch((e) => toast(e.message, 'error')));
}

const saveRankRewardsBtn = el('saveRankRewardsBtn');
if (saveRankRewardsBtn) {
  saveRankRewardsBtn.addEventListener('click', () => saveRankRewards().catch((e) => toast(e.message, 'error')));
}
const addRankSchemeBtn = el('addRankSchemeBtn');
if (addRankSchemeBtn) addRankSchemeBtn.addEventListener('click', () => addRankScheme());
const backRankSchemeBtn = el('backRankSchemeBtn');
if (backRankSchemeBtn) {
  backRankSchemeBtn.addEventListener('click', () => {
    rankSchemeMode = '';
    rankSchemeId = '';
    rankRewardRows = [];
    renderRankSchemeScreen();
  });
}
for (const node of [refs.shopOpen, refs.shopAuto, refs.shopOpenAt, refs.shopCloseAt]) {
  if (!node) continue;
  node.addEventListener('input', markShopDirty);
  node.addEventListener('change', markShopDirty);
}
if (refs.shopAdminGrid) {
  refs.shopAdminGrid.addEventListener('input', markShopDirty);
  refs.shopAdminGrid.addEventListener('change', markShopDirty);
}

/* 规则配置：左侧条目，右侧只编辑当前这一条 */
const ruleTabPanes = Array.from(document.querySelectorAll('.rule-tab-pane'));

function syncRuleEditorSticky() {
  const head = document.querySelector('#view-ruleEdit .panel-head');
  const topbar = document.querySelector('.topbar');
  const topbarH = topbar && getComputedStyle(topbar).display !== 'none' ? topbar.offsetHeight : 0;
  const headH = head ? head.offsetHeight : 0;
  document.documentElement.style.setProperty('--rule-editor-sticky-top', `${Math.ceil(topbarH + headH + 8)}px`);
}

function showRuleEntry(id) {
  const entries = [...document.querySelectorAll('#rulesForm [data-rule-entry]')];
  const current = entries.find((el) => el.dataset.ruleEntry === id);
  if (!current) return;
  const pane = current.classList.contains('rule-tab-pane') ? current : current.closest('.rule-tab-pane');
  for (const item of ruleTabPanes) item.hidden = item !== pane;
  const blocks = [...pane.querySelectorAll(':scope > [data-rule-entry]')];
  if (current === pane) {
    for (const block of blocks) block.hidden = false;
  } else {
    for (const block of blocks) block.hidden = block !== current;
  }
  for (const btn of document.querySelectorAll('#ruleEntryNav [data-rule-entry]')) {
    const active = btn.dataset.ruleEntry === id;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  }
  const currentBtn = document.querySelector(`#ruleEntryNav [data-rule-entry="${id}"]`);
  const group = currentBtn?.closest('.rule-entry-group') || null;
  for (const item of document.querySelectorAll('#ruleEntryNav .rule-entry-group')) {
    item.hidden = item !== group;
  }
  for (const cat of document.querySelectorAll('#ruleEntryNav .rule-entry-cat')) {
    const on = cat.dataset.ruleEntry === id || (!!group && cat.dataset.ruleCat === group.dataset.ruleGroup);
    cat.classList.toggle('is-active', on);
    cat.setAttribute('aria-selected', on ? 'true' : 'false');
  }
  const crumb = document.getElementById('ruleEntryCrumb');
  if (crumb && currentBtn) {
    const cat = group
      ? document.querySelector(`#ruleEntryNav .rule-entry-cat[data-rule-cat="${group.dataset.ruleGroup}"]`)
      : currentBtn;
    const catName = cat ? cat.textContent.trim() : '';
    const itemName = group ? currentBtn.textContent.trim() : '';
    crumb.textContent = itemName ? `${catName} / ${itemName}` : catName;
    crumb.hidden = true;
  }
  hideHelpTip();
  syncRuleEditorSticky();
}

const ruleBotFillEmpty = el('ruleBotFillEmpty');
if (ruleBotFillEmpty) ruleBotFillEmpty.addEventListener('change', syncRuleBotFields);

const ruleEntryNav = document.getElementById('ruleEntryNav');
if (ruleEntryNav) {
  ruleEntryNav.addEventListener('click', (event) => {
    const cat = event.target.closest('.rule-entry-cat');
    if (cat && ruleEntryNav.contains(cat)) {
      if (cat.dataset.ruleEntry) showRuleEntry(cat.dataset.ruleEntry);
      else if (cat.dataset.ruleCat) {
        const group = ruleEntryNav.querySelector(`.rule-entry-group[data-rule-group="${cat.dataset.ruleCat}"]`);
        const keep = group?.querySelector('.rule-entry-btn.is-active') || group?.querySelector('[data-rule-entry]');
        if (keep) showRuleEntry(keep.dataset.ruleEntry);
      }
      requestAnimationFrame(() => window.scrollTo(0, 0));
      return;
    }
    const btn = event.target.closest('[data-rule-entry]');
    if (!btn || !ruleEntryNav.contains(btn)) return;
    showRuleEntry(btn.dataset.ruleEntry);
    requestAnimationFrame(() => window.scrollTo(0, 0));
  });
}
syncRuleEditorSticky();
window.addEventListener('resize', syncRuleEditorSticky);

refs.rulesForm.addEventListener('submit', (e) => e.preventDefault());
refs.rulesForm.addEventListener('input', (event) => {
  const target = event.target;
  if (!target || target.tagName !== 'INPUT') return;
  if (target.id === 'fDay') paintMsDayHints();
  else if (target.type === 'number') paintMsDayHint(target);
});

/* 规则页标题旁的绿色问号：悬停 / 聚焦时显示当前模式的说明文字 */
if (refs.ruleEditHelp) {
  const showRuleEditHelp = () => {
    const text = refs.ruleEditHint ? refs.ruleEditHint.textContent.trim() : '';
    if (text) showHelpTip(refs.ruleEditHelp, text);
  };
  refs.ruleEditHelp.addEventListener('mouseenter', showRuleEditHelp);
  refs.ruleEditHelp.addEventListener('focus', showRuleEditHelp);
  refs.ruleEditHelp.addEventListener('mouseleave', hideHelpTip);
  refs.ruleEditHelp.addEventListener('blur', hideHelpTip);
}
for (const id of [
  'fCountdown',
  'fMoney',
  'fFood',
  'fTroops',
  'fHonor',
  'fDay',
  'fMinMoney',
  'fMinFood',
  'fTroopFood',
  'fTraitPolitics',
  'fTraitCommerce',
  'fTraitMilitary',
  'fRecruitPayKind',
  'fRecruitPrice',
  'fRecruitCooldown',
  'fTransportCooldown',
  'fCapitalMoveCooldown',
  'fBuildingLimit',
  'fFamilyMax',
  'fCaptiveMax',
  'fNpcBreedDays',
  'fNpcGrowthDays',
  'fNpcBreedLimit',
  'fMaxBuilds',
  'fMarchSeconds',
  'fMarchInsideMs',
  'fBattleSeconds',
  'fFortressBuildMoney',
  'fFarmBuildMoney',
  'fFarmDefense',
  'fFarmFoodBonus',
  'fFarmRepairMoney',
  'fFarmPlunderFood',
  'fFarmRepairCooldown',
  'fMarketBuildMoney',
  'fMarketDefense',
  'fMarketMoneyBonus',
  'fMarketRepairMoney',
  'fMarketPlunderMoney',
  'fMarketRepairCooldown',
  'fFortressAbsorb',
  'fFortressRepairMoney',
  'fFortressRepairCooldown',
  'fRaidMoneyPercent',
  'fRaidFoodPercent',
  'fRaidHonorCost',
  'fSeizeGarrisonSeconds',
  'fOccupationShieldDays',
  'fSettleCountdownMs',
  'fVictoryCountdownCutoffMs',
  'fVassalDecisionSeconds',
  'fConscriptMarchSeconds',
  'fConscriptCooldownSeconds',
  'fReliefRejectSeconds',
  'fReliefDispatchSeconds',
  'fAidRejectSeconds',
  'fAidDispatchSeconds',
  'fVassalRequestCooldownSeconds',
  'fCabinetMax',
  'fCabinetApplyCooldownSeconds',
]) {
  el(id).addEventListener('input', markRuleDirty);
}
el('fRecruitPayKind').addEventListener('change', paintRecruitPriceUnit);
el('fRaidDemolishInnerBuildings').addEventListener('change', markRuleDirty);
el('fRaidDemolishOuterBuildings').addEventListener('change', markRuleDirty);
for (const id of ['fPublicityPayKind', 'fPublicityCostAmount', 'fCooldownPublicity', 'fPublicityHonor']) {
  el(id).addEventListener('input', markRuleDirty);
  el(id).addEventListener('change', markRuleDirty);
}
el('fDefenseLevels').addEventListener('input', markRuleDirty);
el('fRebelPriceLevels').addEventListener('input', markRuleDirty);
el('fCabinetRebelPriceLevels').addEventListener('input', markRuleDirty);
bindLevelPager(el('defensePager'), () => defensePage, showDefensePage);
renderDefenseLevels([{ absorb: 5, money: 100, food: 0, troops: 0, repairMoney: 50, repairFood: 0, repairTroops: 0 }], 0);
for (const title of document.querySelectorAll('[data-defense-help]')) {
  if (!title.querySelector('.help-mark')) title.append(helpMark(title.dataset.defenseHelp, true));
}
el('defenseAddLevel').addEventListener('click', addDefenseLevel);
document.getElementById('battleLossTierAdd')?.addEventListener('click', addBattleLossTier);
document.getElementById('battleLossTierRemove')?.addEventListener('click', () => {
  const rows = [...document.querySelectorAll('#battleLossTiers .battle-loss-tier')];
  const visible = rows.filter((row) => !row.classList.contains('is-off-page'));
  const last = visible.length ? Number(visible[visible.length - 1].dataset.tierIndex) : rows.length - 1;
  removeBattleLossTier(last);
});
document.getElementById('battleLossTiers')?.addEventListener('input', () => {
  markRuleDirty();
  showBattleLossTierPage(battleLossTierPage);
});
bindLevelPager(
  document.getElementById('battleLossTierPager'),
  () => battleLossTierPage,
  showBattleLossTierPage,
);
document.getElementById('battleDamageLevelAdd')?.addEventListener('click', addBattleDamageLevel);
document.getElementById('battleDamageLevelRemove')?.addEventListener('click', () => {
  const rows = [...document.querySelectorAll('#battleDamageLevels .battle-damage-level')];
  const visible = rows.filter((row) => !row.classList.contains('is-off-page'));
  const last = visible.length ? Number(visible[visible.length - 1].dataset.damageIndex) : rows.length - 1;
  removeBattleDamageLevel(last);
});
document.getElementById('battleDamageLevels')?.addEventListener('input', () => {
  markRuleDirty();
});
bindLevelPager(
  document.getElementById('battleDamageLevelPager'),
  () => battleDamageLevelPage,
  showBattleDamageLevelPage,
);
el('defenseRemoveLevel').addEventListener('click', removeDefenseLevel);
bindLevelPager(
  el('fRebelPricePager'),
  () => Number(el('fRebelPriceLevels').dataset.page) || 0,
  (page) => showRebelPricePage(el('fRebelPriceLevels'), page),
);
bindLevelPager(
  el('fCabinetRebelPricePager'),
  () => Number(el('fCabinetRebelPriceLevels').dataset.page) || 0,
  (page) => showRebelPricePage(el('fCabinetRebelPriceLevels'), page),
);
fillRebelPriceEditor(el('fRebelPriceLevels'), 0, null, { money: 150 });
fillRebelPriceEditor(el('fCabinetRebelPriceLevels'), 0, null, { money: 150 });
el('rebelPriceAdd').addEventListener('click', () => addRebelPriceLevel(el('fRebelPriceLevels')));
el('rebelPriceRemove').addEventListener('click', () => removeRebelPriceLevel(el('fRebelPriceLevels')));
el('cabinetRebelPriceAdd').addEventListener('click', () => addRebelPriceLevel(el('fCabinetRebelPriceLevels')));
el('cabinetRebelPriceRemove').addEventListener('click', () => removeRebelPriceLevel(el('fCabinetRebelPriceLevels')));
for (const input of Object.values(refs.fNpcDrawCost)) {
  input?.addEventListener('input', markRuleDirty);
}
for (const input of Object.values(refs.fEnfeoffReward)) {
  input?.addEventListener('input', markRuleDirty);
}

const schemeConfigBox = refs.ruleSchemeFields;
if (schemeConfigBox) {
  schemeConfigBox.addEventListener('input', markRuleDirty);
  schemeConfigBox.addEventListener('change', markRuleDirty);
}
if (refs.ruleBuildingGrid) {
  refs.ruleBuildingGrid.addEventListener('input', markRuleDirty);
  refs.ruleBuildingGrid.addEventListener('change', markRuleDirty);
}
el('newMapBtn').addEventListener('click', () => createMap().catch((e) => toast(e.message, 'error')));
document.querySelectorAll('.map-asset-tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    const name = btn.dataset.assetTab;
    document.querySelectorAll('.map-asset-tab').forEach((tab) => {
      const on = tab.dataset.assetTab === name;
      tab.classList.toggle('active', on);
      tab.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    document.querySelectorAll('.map-asset-pane').forEach((pane) => {
      pane.hidden = pane.dataset.assetPane !== name;
    });
    document.querySelectorAll('[data-asset-tool]').forEach((tool) => {
      tool.hidden = tool.dataset.assetTool !== name;
    });
    if (name === 'attr') {
      editor.tool = 'attr';
      if (!editor.attrBrush) editor.attrBrush = 'march';
      syncAttrBrush();
    }
    const showWild = name === 'wild';
    if (editor.showWildLayer !== showWild) {
      editor.showWildLayer = showWild;
      if (editor.map) drawMap();
    }
    if (name === 'terrain') renderTerrainPalette();
    else if (name === 'wild') renderWildTerrainPalette();
    else if (name === 'decor') renderDecorPalette();
    else if (name === 'marker') renderLevelMarkers();
    else {
      const pager = document.getElementById('assetPager');
      if (pager) {
        pager.textContent = '';
        pager.classList.add('is-idle');
      }
    }
    renderAssetGroupSelects();
  });
});
document.getElementById('decorGroupSelect')?.addEventListener('change', (event) => {
  editor.decorGroup = event.currentTarget.value;
  editor.assetPage.decor = 0;
  renderDecorPalette();
});
document.getElementById('markerGroupSelect')?.addEventListener('change', (event) => {
  editor.markerGroup = event.currentTarget.value;
  editor.assetPage.marker = 0;
  renderLevelMarkerPalette();
});
document.getElementById('mapDragBtn')?.addEventListener('click', () => toggleDragMode());
document.getElementById('toggleTerrainBtn')?.addEventListener('click', () => toggleTerrainLayer());
document.getElementById('toggleDecorBtn')?.addEventListener('click', () => toggleDecorLayer());
document.getElementById('toggleAttrMarksBtn')?.addEventListener('click', () => {
  editor.attrMarksHidden = !editor.attrMarksHidden;
  syncAttrMarks();
  if (editor.map) drawMap();
});
document.getElementById('eraseTerrainBtn')?.addEventListener('click', () => {
  editor.terrainCode = TERRAIN_EMPTY;
  editor.tool = 'terrain';
  renderTerrainPalette();
  renderCities();
  clearMapStatus();
});
document.getElementById('eraseDecorBtn')?.addEventListener('click', () => {
  editor.decorCode = DECOR_EMPTY;
  editor.tool = 'decor';
  renderTerrainPalette();
  renderCities();
  clearMapStatus();
});
function syncAttrBrush() {
  const brush = editor.attrBrush || 'march';
  for (const [id, name] of [['attrMarchBtn', 'march'], ['attrBuildBtn', 'build'], ['attrSlowBtn', 'slow'], ['attrClearBtn', 'clear']]) {
    const node = document.getElementById(id);
    if (node) node.classList.toggle('active', editor.tool === 'attr' && brush === name);
  }
}
for (const [id, name] of [['attrMarchBtn', 'march'], ['attrBuildBtn', 'build'], ['attrSlowBtn', 'slow'], ['attrClearBtn', 'clear']]) {
  document.getElementById(id)?.addEventListener('click', () => {
    editor.attrBrush = name;
    editor.tool = 'attr';
    syncAttrBrush();
    clearMapStatus();
  });
}
document.getElementById('deleteAssetBtn')?.addEventListener('click', () => {
  editor.assetDelete = !editor.assetDelete;
  syncAssetDeleteMode();
  showMapStatus(editor.assetDelete
    ? '删除素材：在当前标签页点一张素材，把它从列表里去掉。再点一次「删除素材」退出。'
    : '已退出删除素材。', editor.assetDelete ? 'warn' : 'ok');
});
if (refs.mapPickerBtn) {
  refs.mapPickerBtn.addEventListener('click', () => {
    setMapPickerOpen(refs.mapList.hidden);
  });
}
document.addEventListener('click', (event) => {
  const picker = document.getElementById('mapPicker');
  if (!picker || picker.contains(event.target)) return;
  setMapPickerOpen(false);
});
document.getElementById('importMapBtn')?.addEventListener('click', () => {
  document.getElementById('importMapFile')?.click();
});
document.getElementById('importMapFile')?.addEventListener('change', (event) => {
  const input = event.currentTarget;
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  importMapFile(file).catch((e) => toastUnlessEditExpired(e));
});
document.getElementById('replaceTerrainAssetBtn')?.addEventListener('click', () => requestAssetReplace('terrain'));
document.getElementById('replaceWildAssetBtn')?.addEventListener('click', () => requestAssetReplace('wild'));
document.getElementById('replaceDecorAssetBtn')?.addEventListener('click', () => requestAssetReplace('decor'));
document.getElementById('replaceMarkerAssetBtn')?.addEventListener('click', () => requestAssetReplace('marker'));
document.getElementById('assetUploadCancel')?.addEventListener('click', () => closeAssetModal());
document.getElementById('assetUploadModal')?.addEventListener('click', (event) => {
  if (event.target && event.target.id === 'assetUploadModal') closeAssetModal();
});
document.getElementById('assetUploadFile')?.addEventListener('change', (event) => {
  const file = event.currentTarget.files && event.currentTarget.files[0];
  pendingAssetData = '';
  const next = document.getElementById('assetUploadNext');
  const nextLabel = document.getElementById('assetUploadNextLabel');
  if (!file) {
    if (next) next.hidden = true;
    if (nextLabel) nextLabel.textContent = '尚未选择新图片';
    return;
  }
  if (file.type !== 'image/png' && !/\.png$/i.test(file.name)) {
    event.currentTarget.value = '';
    toast('请上传 PNG 图片', 'error');
    return;
  }
  if (file.size > 2 * 1024 * 1024) {
    event.currentTarget.value = '';
    toast('图片需小于 2MB', 'error');
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    pendingAssetData = String(reader.result || '');
    if (next) {
      next.hidden = false;
      next.src = pendingAssetData;
    }
    if (nextLabel) nextLabel.textContent = file.name;
  };
  reader.onerror = () => toast('图片读取失败', 'error');
  reader.readAsDataURL(file);
});
document.getElementById('assetUploadConfirm')?.addEventListener('click', () => {
  confirmAssetReplace().catch((e) => toast(e.message, 'error'));
});
el('saveMapBtn').addEventListener('click', () => saveMap().catch((e) => toastUnlessEditExpired(e)));
document.getElementById('uploadBackgroundBtn')?.addEventListener('click', () => {
  if (!editor.map || mapEditDenied()) return;
  document.getElementById('backgroundFile')?.click();
});
document.getElementById('backgroundFile')?.addEventListener('change', (event) => {
  const file = event.currentTarget.files && event.currentTarget.files[0];
  event.currentTarget.value = '';
  uploadMapBackground(file);
});
document.getElementById('clearBackgroundBtn')?.addEventListener('click', () => {
  postMapBackground({ clear: true }).catch((e) => toastUnlessEditExpired(e));
});
document.getElementById('sharedBackgroundSelect')?.addEventListener('change', (event) => {
  const url = event.currentTarget.value;
  if (!editor.map || !url || url === editor.map.background) {
    renderWildBackground();
    return;
  }
  postMapBackground({
    background: url,
    mode: backgroundModeOfMap(editor.map),
  }).catch((e) => toastUnlessEditExpired(e));
});
document.querySelectorAll('input[name="backgroundMode"]').forEach((input) => {
  input.addEventListener('change', () => {
    if (!input.checked || !editor.map) return;
    const previous = backgroundModeOfMap(editor.map);
    postMapBackground({ mode: input.value }).then((data) => {
      if (!data && editor.map) {
        editor.map.backgroundMode = previous;
        renderWildBackground();
      }
    }).catch((e) => {
      if (editor.map) editor.map.backgroundMode = previous;
      renderWildBackground();
      toastUnlessEditExpired(e);
    });
  });
});
onMapBackgroundLoad(() => {
  if (!editor.map) return;
  renderWildBackground();
  drawMap();
});
el('saveMapAsBtn').addEventListener('click', () => saveMapAs().catch((e) => toastUnlessEditExpired(e)));
el('deleteMapBtn').addEventListener('click', () => deleteMap().catch((e) => toastUnlessEditExpired(e)));
el('renameMapBtn').addEventListener('click', () => openMapRename());
document.getElementById('mapRenameCancel')?.addEventListener('click', () => closeMapRename());
document.getElementById('mapRenameModal')?.addEventListener('click', (event) => {
  if (event.target && event.target.id === 'mapRenameModal') closeMapRename();
});
document.getElementById('mapRenameForm')?.addEventListener('submit', (event) => {
  event.preventDefault();
  const input = document.getElementById('mapRenameInput');
  renameMap(input ? input.value : '').catch((e) => toastUnlessEditExpired(e));
});

// 缩放：只影响查看比例，不动地图数据
refs.zoomInBtn.addEventListener('click', () => zoomTo(editor.zoom * 1.2));
refs.zoomOutBtn.addEventListener('click', () => zoomTo(editor.zoom / 1.2));
refs.mapCanvas.addEventListener(
  'wheel',
  (e) => {
    if (!editor.map) return;
    e.preventDefault();
    const rect = refs.mapCanvas.getBoundingClientRect();
    zoomTo(editor.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX - rect.left, e.clientY - rect.top);
  },
  { passive: false },
);

loadTerrainImages().then(() => { spriteEpoch += 1; if (editor.map) drawMap(); });
loadDecorImages().then(() => { spriteEpoch += 1; if (editor.map) drawMap(); });
renderTerrainPalette();

refs.brushErase.addEventListener('click', () => {
  editor.tool = 'erase';
  renderCities();
  clearMapStatus();
});
refs.addCityBtn.addEventListener('click', () => addCity());
if (refs.copyCityLayoutBtn) {
  refs.copyCityLayoutBtn.addEventListener('click', () => beginCityLayoutCopy());
}
if (refs.inspectCityBtn) {
  refs.inspectCityBtn.addEventListener('click', () => toggleCityInspect());
}
if (refs.cityList && typeof ResizeObserver === 'function') {
  new ResizeObserver(() => scheduleCityPageFit()).observe(refs.cityList);
}
if (refs.cityFilter) {
  refs.cityFilter.addEventListener('input', () => applyCityFilter(refs.cityFilter.value));
}
if (refs.addCityLevelBtn) refs.addCityLevelBtn.addEventListener('click', () => addCityLevel());
document.getElementById('addLevelMarkerBtn')?.addEventListener('click', () => addCityLevel());
document.getElementById('removeLevelMarkerBtn')?.addEventListener('click', () => removeMaxCityLevel());
document.getElementById('levelMarkerSelect')?.addEventListener('change', () => {
  const select = document.getElementById('levelMarkerSelect');
  editor.markerLevel = Math.floor(Number(select && select.value) || 1);
  renderLevelMarkerPalette();
});
if (refs.addRuleCityLevelBtn) {
  refs.addRuleCityLevelBtn.addEventListener('click', () => addRuleCityLevel());
}

// 右键切换拖拽模式（不触发系统菜单）。粘贴城池时右键仍用来粘贴。拖拽模式下左键平移，否则左键落笔。
refs.mapCanvas.addEventListener('contextmenu', (e) => e.preventDefault());

refs.mapCanvas.addEventListener('pointerdown', (e) => {
  if (e.button === 2 && editor.layoutCopyMode !== 'paste') {
    e.preventDefault();
    toggleDragMode();
    return;
  }
  if (e.button === 2 || (editor.dragOnly && e.button === 0)) {
    editor.panning = true;
    editor.painting = false;
    editor.panMoved = false;
    editor.panFrom = { mx: e.clientX, my: e.clientY, vx: editor.view.x, vy: editor.view.y };
    const cell = eventCell(e);
    if (cell) editor.hover = cell;
    try { refs.mapCanvas.setPointerCapture(e.pointerId); } catch {}
    refs.mapCanvas.style.cursor = editor.layoutCopyMode === 'paste' ? 'crosshair' : 'grabbing';
    scheduleDraw();
    return;
  }
  if (e.button !== 0) return;
  if (mapEditBlocked) return;
  if (editor.layoutCopyMode === 'pick') {
    editor.painting = false;
    const cell = eventCell(e);
    if (cell) copyCityAt(cell);
    return;
  }
  if (editor.layoutCopyMode === 'paste') return;
  if (editor.cityInspect) {
    editor.painting = false;
    const cell = eventCell(e);
    if (cell) inspectCityAt(cell);
    return;
  }
  editor.painting = true;
  try { refs.mapCanvas.setPointerCapture(e.pointerId); } catch {}
  paintAt(e);
});
refs.mapCanvas.addEventListener('pointermove', (e) => {
  if (editor.panning && editor.panFrom) {
    const dx = e.clientX - editor.panFrom.mx;
    const dy = e.clientY - editor.panFrom.my;
    if (!editor.panMoved && Math.hypot(dx, dy) < 4) return;
    editor.panMoved = true;
    editor.view.x = editor.panFrom.vx - dx;
    editor.view.y = editor.panFrom.vy - dy;
    scheduleDraw();
    return;
  }
  updateHover(e);
  if (editor.painting && !editor.layoutCopyMode && !editor.cityInspect) paintAt(e);
});
refs.mapCanvas.addEventListener('pointerleave', () => {
  if (editor.panning) endPointer();
  if (!editor.hover) return;
  editor.hover = null;
  scheduleDraw();
});
function endPointer(e) {
  if (editor.panning) {
    const pasteNow = e
      && e.type === 'pointerup'
      && e.button === 2
      && !editor.panMoved
      && editor.layoutCopyMode === 'paste';
    const cell = e ? eventCell(e) : editor.hover;
    editor.panning = false;
    editor.panFrom = null;
    editor.panMoved = false;
    if (pasteNow) {
      if (cell) pasteCityAt(cell);
    } else {
      refs.mapCanvas.style.cursor = mapCursor();
      drawMap();
    }
  }
  editor.painting = false;
}
refs.mapCanvas.addEventListener('pointerup', endPointer);
refs.mapCanvas.addEventListener('pointercancel', endPointer);

let resizeTimer = null;
function refreshActiveAssetPalette() {
  const name = activeAssetTab();
  if (name === 'terrain') renderTerrainPalette();
  else if (name === 'wild') renderWildTerrainPalette();
  else if (name === 'decor') renderDecorPalette();
  else if (name === 'marker') renderLevelMarkerPalette();
}

window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    fitCanvas();
    if (!document.getElementById('view-maps')?.hidden) refreshActiveAssetPalette();
  }, 150);
});

renderCities();
decorateFixedMarks();
/* 顶栏实际高度写入 CSS 变量：规则编辑页的标题栏靠它紧贴顶栏固定 */
const adminTopbar = document.querySelector('.topbar');
if (adminTopbar) {
  const syncTopbarHeight = () => {
    const height = Math.round(adminTopbar.getBoundingClientRect().height);
    if (height > 0) document.documentElement.style.setProperty('--admin-topbar-h', `${height}px`);
  };
  syncTopbarHeight();
  window.addEventListener('resize', syncTopbarHeight);
}

decorateFieldTips();
new MutationObserver(() => decorateFieldTips()).observe(document.body, { childList: true, subtree: true });
window.addEventListener('scroll', hideHelpTip, true);
window.addEventListener('resize', hideHelpTip);
function renderAdminAccounts(data) {
  const root = el('adminAccountList');
  const status = el('adminsStatus');
  if (!root) return;
  const admins = Array.isArray(data.admins) ? data.admins : [];
  if (status) status.textContent = `共 ${admins.length} 个管理员`;
  root.replaceChildren();
  for (const admin of admins) {
    const row = document.createElement('div');
    row.className = 'admin-account-row';
    const label = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = admin.username;
    label.append(name);
    if (admin.username === data.me) {
      const me = document.createElement('span');
      me.textContent = '当前登录';
      label.append(me);
    }
    if (admin.username === 'admin') {
      const bound = document.createElement('span');
      bound.textContent = admin.allowIp ? `仅限 ${admin.allowIp}` : '首次登录后绑定当前 IP';
      label.append(bound);
    }
    row.append(label);
    if (admin.username !== data.me) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn danger small';
      remove.textContent = '删除';
      remove.addEventListener('click', async () => {
        if (!window.confirm(`删除管理员 ${admin.username}？`)) return;
        try {
          const next = await api(`/admins/${encodeURIComponent(admin.username)}`, { method: 'DELETE' });
          renderAdminAccounts(next);
          toast(`已删除 ${admin.username}`);
        } catch (err) {
          toast(err.message, 'error');
        }
      });
      row.append(remove);
    }
    root.append(row);
  }
}

async function loadAdminAccounts() {
  const status = el('adminsStatus');
  try {
    renderAdminAccounts(await api('/admins'));
  } catch (err) {
    if (status) status.textContent = err.message;
  }
}

el('adminLoginForm')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const status = el('adminLoginStatus');
  const username = el('adminLoginUser').value.trim();
  const password = el('adminLoginPass').value;
  if (status) status.textContent = '正在登录…';
  try {
    const data = await api('/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    adminToken = data.token;
    localStorage.setItem(ADMIN_TOKEN_KEY, adminToken);
    el('adminLoginPass').value = '';
    if (status) status.textContent = '';
    showAdminApp(data.username);
    await refresh(true);
    if (snapshot && snapshot.maps.length && !editor.map) loadMap(snapshot.maps[0].id);
  } catch (err) {
    if (status) status.textContent = err.message;
  }
});

el('adminLogoutBtn')?.addEventListener('click', async () => {
  try {
    await api('/logout', { method: 'POST', body: '{}' });
  } catch {
    /* 凭证失效时直接回到登录页 */
  }
  adminToken = '';
  localStorage.removeItem(ADMIN_TOKEN_KEY);
  showAdminLogin('已退出');
});

async function loadOauthProviderForm(path, fields) {
  const data = await api(path);
  el(fields.id).value = data.clientId || '';
  el(fields.secret).value = data.clientSecret || '';
  el(fields.redirect).value = data.redirectUri || '';
  el(fields.enabled).checked = !!data.enabled;
  return data;
}

async function saveOauthProviderForm(path, label, fields) {
  const status = el('oauthStatus');
  if (status) status.textContent = `正在保存 ${label}…`;
  const data = await api(path, {
    method: 'PUT',
    body: JSON.stringify({
      clientId: el(fields.id).value.trim(),
      clientSecret: el(fields.secret).value,
      redirectUri: el(fields.redirect).value.trim(),
      enabled: el(fields.enabled).checked,
    }),
  });
  el(fields.id).value = data.clientId || '';
  el(fields.secret).value = data.clientSecret || '';
  el(fields.redirect).value = data.redirectUri || '';
  el(fields.enabled).checked = !!data.enabled;
  if (status) status.textContent = data.configured ? `${label} 登录参数已保存。` : `${label} 登录参数已清空。`;
  toast(`已保存 ${label} 登录配置`);
}

const OAUTH_PROVIDER_FORMS = [
  ['/oauth/google', 'Google', { id: 'googleClientId', secret: 'googleClientSecret', redirect: 'googleRedirectUri', enabled: 'googleEnabled' }, 'googleOauthForm'],
  ['/oauth/wechat', '微信', { id: 'wechatAppId', secret: 'wechatAppSecret', redirect: 'wechatRedirectUri', enabled: 'wechatEnabled' }, 'wechatOauthForm'],
  ['/oauth/douyin', '抖音', { id: 'douyinClientKey', secret: 'douyinClientSecret', redirect: 'douyinRedirectUri', enabled: 'douyinEnabled' }, 'douyinOauthForm'],
];

async function loadFunloomOauth() {
  const status = el('oauthStatus');
  if (status) status.textContent = '正在读取…';
  try {
    const data = await api('/oauth/funloom');
    el('funloomAppId').value = data.appId || '';
    el('funloomApiBaseUrl').value = data.apiBaseUrl || '';
    el('funloomFrontendBaseUrl').value = data.frontendBaseUrl || '';
    el('funloomAppSecret').value = data.appSecret || '';
    el('funloomEnabled').checked = !!data.enabled;
    const hint = el('funloomSecretHint');
    if (hint) hint.textContent = data.appSecret
      ? '这里显示已保存的应用密钥，只有登录管理后台才能看到。游戏登录页不会收到它。'
      : '还没有应用密钥。请填写后保存。';
    await Promise.all(OAUTH_PROVIDER_FORMS.map(([path, , fields]) => loadOauthProviderForm(path, fields)));
    if (status) status.textContent = data.configured ? 'Funloom 登录已配置。' : 'Funloom 还有参数没填，玩家暂时不能使用 Funloom 登录。';
  } catch (err) {
    if (status) status.textContent = err.message || '读取失败';
  }
}

for (const [path, label, fields, formId] of OAUTH_PROVIDER_FORMS) {
  el(formId)?.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      await saveOauthProviderForm(path, label, fields);
    } catch (err) {
      const status = el('oauthStatus');
      if (status) status.textContent = err.message || '保存失败';
      toast(err.message || '保存失败', 'error');
    }
  });
}

el('funloomOauthForm')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const status = el('oauthStatus');
  if (status) status.textContent = '正在保存…';
  try {
    const data = await api('/oauth/funloom', {
      method: 'PUT',
      body: JSON.stringify({
        appId: el('funloomAppId').value.trim(),
        apiBaseUrl: el('funloomApiBaseUrl').value.trim(),
        frontendBaseUrl: el('funloomFrontendBaseUrl').value.trim(),
        appSecret: el('funloomAppSecret').value,
        enabled: el('funloomEnabled').checked,
      }),
    });
    el('funloomAppSecret').value = data.appSecret || el('funloomAppSecret').value;
    const hint = el('funloomSecretHint');
    if (hint) hint.textContent = '这里显示已保存的应用密钥，只有登录管理后台才能看到。游戏登录页不会收到它。';
    if (status) status.textContent = '已保存。玩家下次点击 Funloom 登录会使用这份配置。';
    toast('已保存 Funloom 登录配置');
    return data;
  } catch (err) {
    if (status) status.textContent = err.message || '保存失败';
    toast(err.message || '保存失败', 'error');
  }
});

el('adminPasswordForm')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const next = el('adminNewPassword').value;
  const again = el('adminNewPassword2').value;
  if (next !== again) {
    toast('两次输入的新密码不一致', 'error');
    return;
  }
  try {
    await api('/password', {
      method: 'POST',
      body: JSON.stringify({ oldPassword: el('adminOldPassword').value, newPassword: next }),
    });
    adminToken = '';
    localStorage.removeItem(ADMIN_TOKEN_KEY);
    el('adminPasswordForm').reset();
    showAdminLogin('密码已修改，请用新密码重新登录');
  } catch (err) {
    toast(err.message, 'error');
  }
});

el('adminCreateForm')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const data = await api('/admins', {
      method: 'POST',
      body: JSON.stringify({
        username: el('adminNewName').value.trim(),
        password: el('adminNewPass').value,
      }),
    });
    el('adminCreateForm').reset();
    renderAdminAccounts(data);
    toast(`已添加管理员 ${data.admins[data.admins.length - 1]?.username || ''}`.trim());
  } catch (err) {
    toast(err.message, 'error');
  }
});

async function bootAdmin() {
  if (!adminToken) {
    showAdminLogin('');
    return;
  }
  try {
    const me = await api('/me');
    showAdminApp(me.username);
    await refresh(true);
    await loadHiddenAssets();
    if (snapshot && snapshot.maps.length) loadMap(snapshot.maps[0].id);
  } catch {
    showAdminLogin('请重新登录');
  }
}

bootAdmin();
setInterval(() => refresh(false), 2000);
window.addEventListener('pagehide', () => pauseEditLocks());
document.addEventListener('visibilitychange', () => {
  if (editPageHidden()) pauseEditLocks();
  else resumeEditLocks();
});

/* ------------------------------------------------------------------ */
/* NPC 管理                                                            */
/* ------------------------------------------------------------------ */

let npcDraft = [];
let npcPortraits = [];
let npcLoaded = false;

function freshAssetUrl(url) {
  const base = String(url || '').split('?')[0];
  return base ? `${base}?v=${Date.now()}` : '';
}

const PORTRAIT_ACCEPT = 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp';
const PORTRAIT_TYPE_ERROR = '请上传 JPG、PNG 或 WEBP 图片';

function readImageFile(accept, typeError) {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.addEventListener('change', () => {
      const file = input.files && input.files[0];
      if (!file) return resolve('');
      const okType = accept.split(',').some((part) => {
        const token = part.trim().toLowerCase();
        if (token.startsWith('.')) return file.name.toLowerCase().endsWith(token);
        return file.type === token;
      });
      if (!okType) return reject(new Error(typeError));
      if (file.size > 10 * 1024 * 1024) return reject(new Error('图片需小于 10MB'));
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('图片读取失败'));
      reader.readAsDataURL(file);
    });
    input.click();
  });
}

async function uploadPortraitAsset(group, id, slot, accept, typeError) {
  const dataUrl = await readImageFile(accept, typeError);
  if (!dataUrl) return null;
  return api('/portrait-assets', {
    method: 'POST',
    body: JSON.stringify({ group, id, slot, dataUrl }),
  });
}

function portraitUploadButton(label, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn ghost small';
  button.textContent = label;
  button.addEventListener('click', () => {
    onClick(button).catch((error) => toast(error.message || '上传失败', 'error'));
  });
  return button;
}

function npcPortraitSlug(src) {
  const match = String(src || '').match(/^\/assets\/npc\/([a-z0-9-]+)\.(?:png|jpg|webp)$/);
  return match ? match[1] : '';
}

function npcPortraitField(npc) {
  const wrap = document.createElement('div');
  wrap.className = 'npc-admin-portrait';
  const img = document.createElement('img');
  img.alt = '立绘';
  const avatarImg = document.createElement('img');
  avatarImg.alt = '头像';
  avatarImg.addEventListener('error', () => avatarImg.classList.add('is-empty'));
  const select = document.createElement('select');
  select.setAttribute('aria-label', `${npc.name || 'NPC'}的立绘`);
  const none = document.createElement('option');
  none.value = '';
  none.textContent = '不使用立绘';
  select.append(none);
  for (const item of npcPortraits) {
    const option = document.createElement('option');
    option.value = item.src;
    option.textContent = item.name;
    select.append(option);
  }
  const current = String(npc.portrait || '');
  const currentSlug = npcPortraitSlug(current);
  const matched = [...select.options].find((option) => option.value === current || (currentSlug && npcPortraitSlug(option.value) === currentSlug));
  select.value = matched ? matched.value : '';
  const uploads = document.createElement('div');
  uploads.className = 'npc-admin-uploads';
  const paint = () => {
    const slug = npcPortraitSlug(select.value);
    const item = npcPortraits.find((row) => row.id === slug || row.src === select.value);
    const figureSrc = (item && item.src) || select.value;
    img.src = figureSrc ? (item && item.figureStamp ? `${String(figureSrc).split('?')[0]}?v=${item.figureStamp}` : figureSrc) : '';
    img.classList.toggle('is-empty', !select.value);
    avatarImg.classList.remove('is-empty');
    if (item && item.avatar) avatarImg.src = item.avatarStamp ? `${item.avatar}?v=${item.avatarStamp}` : item.avatar;
    else {
      avatarImg.classList.add('is-empty');
      avatarImg.removeAttribute('src');
    }
    for (const button of uploads.querySelectorAll('button')) button.disabled = !slug;
  };
  const uploadNpc = async (slot) => {
    const slug = npcPortraitSlug(select.value);
    if (!slug) {
      toast('先选择立绘', 'error');
      return;
    }
    const data = await uploadPortraitAsset('npc', slug, slot, PORTRAIT_ACCEPT, PORTRAIT_TYPE_ERROR);
    if (!data) return;
    const item = npcPortraits.find((row) => row.id === slug);
    if (slot === 'avatar' && item) {
      item.avatar = data.url;
      item.avatarStamp = Date.now();
    }
    if (slot === 'figure' && item) {
      item.src = data.url;
      item.figureStamp = Date.now();
      for (const option of select.options) {
        if (npcPortraitSlug(option.value) === slug) option.value = data.url;
      }
      select.value = data.url;
      npc.portrait = data.url;
    }
    paint();
    toast(slot === 'avatar' ? 'NPC头像已上传' : 'NPC立绘已上传');
  };
  uploads.append(
    portraitUploadButton('上传头像', () => uploadNpc('avatar')),
    portraitUploadButton('上传立绘', () => uploadNpc('figure')),
  );
  select.addEventListener('change', () => {
    npc.portrait = select.value;
    paint();
  });
  paint();
  wrap.append(avatarImg, img, select, uploads);
  return wrap;
}

function npcField(tag, value, attrs) {
  const el = document.createElement(tag);
  if (tag === 'input') el.value = value;
  Object.entries(attrs || {}).forEach(([key, val]) => el.setAttribute(key, val));
  return el;
}

function renderNpcAdmin() {
  const root = document.getElementById('npcAdminList');
  const status = document.getElementById('npcStatus');
  if (!root) return;
  if (status) status.textContent = `共 ${npcDraft.length} 个 NPC`;
  root.replaceChildren();
  const head = document.createElement('div');
  head.className = 'npc-admin-row npc-admin-head';
  ['立绘', '名字', '性别', '品质', '政治', '商业', '军事', ''].forEach((text) => {
    const span = document.createElement('span');
    span.textContent = text;
    head.append(span);
  });
  root.append(head);
  npcDraft.forEach((npc, index) => {
    const row = document.createElement('div');
    row.className = 'npc-admin-row';
    const name = npcField('input', npc.name, { maxlength: '8' });
    name.addEventListener('input', () => { npc.name = name.value; });
    const gender = document.createElement('select');
    [['male', '男'], ['female', '女']].forEach(([value, label]) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      if (npc.gender === value) option.selected = true;
      gender.append(option);
    });
    gender.addEventListener('change', () => { npc.gender = gender.value; });
    const quality = document.createElement('select');
    ['N', 'R', 'SR', 'SSR'].forEach((value) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = value;
      if (npc.quality === value) option.selected = true;
      quality.append(option);
    });
    quality.addEventListener('change', () => { npc.quality = quality.value; });
    const statInput = (key) => {
      const input = npcField('input', String(npc[key]), { type: 'number', min: '0', max: '20', step: '1' });
      input.addEventListener('input', () => { npc[key] = input.value; });
      return input;
    };
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn ghost small';
    remove.textContent = '删除';
    remove.addEventListener('click', () => {
      npcDraft.splice(index, 1);
      renderNpcAdmin();
    });
    row.append(
      npcPortraitField(npc),
      name,
      gender,
      quality,
      statInput('politics'),
      statInput('commerce'),
      statInput('military'),
      remove,
    );
    root.append(row);
  });
}

async function loadNpcAdmin() {
  if (npcLoaded) {
    renderNpcAdmin();
    return;
  }
  const data = await api('/npcs');
  npcDraft = Array.isArray(data.npcs) ? data.npcs.map((npc) => ({ ...npc })) : [];
  npcPortraits = Array.isArray(data.portraits) ? data.portraits : [];
  npcLoaded = true;
  renderNpcAdmin();
}

document.getElementById('npcAddBtn')?.addEventListener('click', () => {
  npcDraft.push({
    id: `npc-${Date.now().toString(36)}`,
    name: '新 NPC',
    gender: 'male',
    quality: 'N',
    politics: 10,
    commerce: 10,
    military: 10,
    portrait: '',
  });
  renderNpcAdmin();
});

function npcCatalogRows(list) {
  return (Array.isArray(list) ? list : []).map((npc) => {
    const gender = npc && (npc.gender === '女' || npc.gender === 'female')
      ? 'female'
      : npc && (npc.gender === '男' || npc.gender === 'male')
        ? 'male'
        : npc && npc.gender;
    return {
      id: npc && npc.id,
      name: npc && npc.name,
      gender,
      quality: npc && npc.quality,
      politics: npc && npc.politics,
      commerce: npc && npc.commerce,
      military: npc && npc.military,
      portrait: (npc && npc.portrait) || '',
    };
  });
}

async function saveNpcDraft(list) {
  const data = await api('/npcs', {
    method: 'PUT',
    body: JSON.stringify({ npcs: list }),
  });
  npcDraft = Array.isArray(data.npcs) ? data.npcs.map((npc) => ({ ...npc })) : [];
  npcPortraits = Array.isArray(data.portraits) ? data.portraits : npcPortraits;
  npcLoaded = true;
  renderNpcAdmin();
  return npcDraft.length;
}

function exportNpcCatalog() {
  downloadSchemeFile('NPC配置', {
    kind: 'rts-npc-catalog',
    npcs: npcCatalogRows(npcDraft),
  });
  toast(`已导出 ${npcDraft.length} 个 NPC`);
}

function npcListFromFile(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  if (data.kind && data.kind !== 'rts-npc-catalog') return null;
  return Array.isArray(data.npcs) ? data.npcs : null;
}

async function importNpcCatalogFile(file) {
  if (!file) return;
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw new Error('NPC 配置不是合法 JSON');
  }
  const list = npcListFromFile(data);
  if (!list) throw new Error('这不是 NPC 配置');
  if (!list.length) throw new Error('配置里没有 NPC');
  if (!window.confirm(`导入 ${list.length} 个 NPC，并覆盖当前名单？导入后会立即保存。`)) return;
  const count = await saveNpcDraft(npcCatalogRows(list));
  toast(`已导入并保存 ${count} 个 NPC`);
}

document.getElementById('npcExportBtn')?.addEventListener('click', async () => {
  try {
    if (!npcLoaded) await loadNpcAdmin();
    if (!npcDraft.length) {
      toast('还没有可导出的 NPC', 'error');
      return;
    }
    exportNpcCatalog();
  } catch (err) {
    toast(err.message, 'error');
  }
});

if (document.getElementById('npcImportBtn') && document.getElementById('npcImportFile')) {
  document.getElementById('npcImportBtn').addEventListener('click', () => {
    document.getElementById('npcImportFile').click();
  });
  document.getElementById('npcImportFile').addEventListener('change', (event) => {
    const input = event.currentTarget;
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    importNpcCatalogFile(file).catch((err) => toast(err.message, 'error'));
  });
}

document.getElementById('npcSaveBtn')?.addEventListener('click', async () => {
  try {
    const count = await saveNpcDraft(npcDraft);
    toast(`已保存 ${count} 个 NPC`);
  } catch (err) {
    toast(err.message, 'error');
  }
});

document.getElementById('npcResetBtn')?.addEventListener('click', async () => {
  if (!window.confirm('恢复为默认 NPC 名单？当前名单会被覆盖。')) return;
  try {
    const data = await api('/npcs/reset', { method: 'POST', body: '{}' });
    npcDraft = Array.isArray(data.npcs) ? data.npcs.map((npc) => ({ ...npc })) : [];
    npcPortraits = Array.isArray(data.portraits) ? data.portraits : npcPortraits;
    npcLoaded = true;
    renderNpcAdmin();
    toast(`已恢复默认 ${npcDraft.length} 个 NPC`);
  } catch (err) {
    toast(err.message, 'error');
  }
});

/* ------------------------------------------------------------------ */
/* 主公名单                                                            */
/* ------------------------------------------------------------------ */

let npcAdminTab = 'lords';
let lordDraft = [];
let lordPortraits = [];
let lordLoaded = false;
const LORD_ADMIN_PAGE = 12;
let lordAdminPage = 0;
let lordAdminIndex = 0;
let skillDraft = [];
let skillPortraits = [];
let skillBehaviors = [];
let skillBehaviorNames = {};
let skillLoaded = false;
let skillAdminIndex = 0;
let skillIdSeq = { active: 0, passive: 0 };
let skillAdminPage = 0;
let skillSearchText = '';
let skillPageSize = 9;
let skillPageMeasurePending = false;

function blankLord(id) {
  return {
    id,
    name: '新主公',
    gender: '男',
    politics: 10,
    commerce: 10,
    military: 10,
    star: 3,
    note: '',
    skillIds: [],
    portrait: '',
    fadePx: 40,
  };
}

function lordCooldownMsFromStored(cooldown) {
  if (!cooldown || typeof cooldown !== 'object') return '';
  if (cooldown.ms !== undefined && cooldown.ms !== null && cooldown.ms !== '') {
    const ms = Math.round(Number(cooldown.ms) || 0);
    return ms > 0 ? Math.min(219000000, ms) : '';
  }
  const days = cooldown.days === '' || cooldown.days == null ? 0 : Math.round(Number(cooldown.days) || 0);
  const seconds = cooldown.seconds === '' || cooldown.seconds == null ? 0 : Math.round(Number(cooldown.seconds) || 0);
  const ms = days > 0 ? days * 10 * 1000 : seconds * 1000;
  return ms > 0 ? Math.min(219000000, ms) : '';
}

function flattenLord(lord) {
  return {
    id: lord.id,
    name: lord.name ?? '',
    gender: lord.gender ?? '',
    politics: lord.politics ?? '',
    commerce: lord.commerce ?? '',
    military: lord.military ?? '',
    star: lord.star ?? '',
    note: lord.note ?? '',
    skillIds: Array.isArray(lord.skillIds) ? lord.skillIds.map((id) => Number(id)) : [],
    portrait: lord.portrait ?? '',
    fadePx: lord.fadePx == null || lord.fadePx === '' ? 40 : lord.fadePx,
  };
}

function packLord(row) {
  return {
    id: row.id,
    name: row.name,
    gender: row.gender,
    politics: row.politics,
    commerce: row.commerce,
    military: row.military,
    star: row.star,
    portrait: row.portrait || '',
    note: row.note,
    fadePx: row.fadePx,
    skillIds: Array.isArray(row.skillIds) ? row.skillIds : [],
  };
}

function lordControl(tag, value, attrs) {
  const el = document.createElement(tag);
  el.value = value == null ? '' : String(value);
  Object.entries(attrs || {}).forEach(([key, val]) => el.setAttribute(key, val));
  return el;
}

function lordField(label, control, span) {
  const wrap = document.createElement('label');
  if (span) wrap.classList.add(`span-${span}`);
  const title = document.createElement('span');
  title.textContent = label;
  wrap.append(title, control);
  return wrap;
}

function bindLordInput(row, key, control, index) {
  control.addEventListener('input', () => {
    row[key] = control.value;
    if (key === 'name' || key === 'id' || key === 'gender' || key === 'star') syncLordAdminFace(index);
  });
  return control;
}

function lordPortraitUrl(id) {
  const chosen = lordPortraits.find((portrait) => portrait.id === id);
  return chosen ? chosen.url : '';
}

function lordAdminLabel(row, index) {
  return row.name ? String(row.name) : `主公 ${index + 1}`;
}

function lordAdminMeta(row) {
  const bits = [`#${row.id ?? ''}`];
  if (row.gender) bits.push(String(row.gender));
  if (row.star !== '' && row.star != null) bits.push(`${row.star}星`);
  return bits.join(' · ');
}

function syncLordAdminFace(index) {
  const row = lordDraft[index];
  if (!row) return;
  const card = document.querySelector(`#lordAdminList .lord-admin-card[data-lord-index="${index}"]`);
  if (card) {
    const name = card.querySelector('strong');
    if (name) name.textContent = lordAdminLabel(row, index);
    const meta = card.querySelector('.lord-admin-card-meta');
    if (meta) meta.textContent = lordAdminMeta(row);
    const img = card.querySelector('img');
    const url = lordPortraitUrl(row.portrait);
    if (img) {
      img.classList.toggle('is-empty', !url);
      if (url) img.src = url;
      else img.removeAttribute('src');
      img.alt = url ? lordAdminLabel(row, index) : '';
    }
  }
  if (index === lordAdminIndex) {
    const title = document.querySelector('#lordAdminEditor .lord-admin-editor-title');
    if (title) title.textContent = lordAdminLabel(row, index);
  }
}

function lordAdminCard(row, index) {
  const card = document.createElement('article');
  card.className = 'lord-admin-card';
  card.dataset.lordIndex = String(index);
  if (index === lordAdminIndex) card.classList.add('is-selected');
  const portrait = document.createElement('img');
  const url = lordPortraitUrl(row.portrait);
  portrait.alt = url ? lordAdminLabel(row, index) : '';
  portrait.classList.toggle('is-empty', !url);
  if (url) portrait.src = url;
  const name = document.createElement('strong');
  name.textContent = lordAdminLabel(row, index);
  const meta = document.createElement('span');
  meta.className = 'lord-admin-card-meta';
  meta.textContent = lordAdminMeta(row);
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'btn ghost small lord-admin-remove';
  remove.textContent = '删除';
  remove.addEventListener('click', (event) => {
    event.stopPropagation();
    lordDraft.splice(index, 1);
    if (lordAdminIndex > index) lordAdminIndex -= 1;
    else if (lordAdminIndex >= lordDraft.length) lordAdminIndex = Math.max(0, lordDraft.length - 1);
    renderLordAdmin();
  });
  card.addEventListener('click', () => {
    if (lordAdminIndex === index) return;
    lordAdminIndex = index;
    renderLordAdmin();
  });
  card.append(portrait, name, meta, remove);
  return card;
}

function paintLordAdminPager(pager, pages) {
  if (!pager) return;
  pager.replaceChildren();
  if (lordDraft.length <= LORD_ADMIN_PAGE) {
    pager.hidden = true;
    return;
  }
  pager.hidden = false;
  const prev = document.createElement('button');
  prev.type = 'button';
  prev.className = 'btn ghost small';
  prev.textContent = '上一页';
  prev.disabled = lordAdminPage <= 0;
  prev.addEventListener('click', () => {
    lordAdminPage -= 1;
    renderLordAdmin();
  });
  const label = document.createElement('span');
  label.className = 'lord-admin-page';
  label.textContent = `第 ${lordAdminPage + 1} / ${pages} 页`;
  const next = document.createElement('button');
  next.type = 'button';
  next.className = 'btn ghost small';
  next.textContent = '下一页';
  next.disabled = lordAdminPage >= pages - 1;
  next.addEventListener('click', () => {
    lordAdminPage += 1;
    renderLordAdmin();
  });
  pager.append(prev, label, next);
}

function renderLordEditor(editor, row, index) {
  if (!editor) return;
  editor.replaceChildren();
  if (!row) {
    editor.hidden = true;
    return;
  }
  editor.hidden = false;
  const title = document.createElement('h3');
  title.className = 'lord-admin-editor-title';
  title.textContent = lordAdminLabel(row, index);
  const grid = document.createElement('div');
  grid.className = 'lord-admin-grid';
  const num = (key, label, min, max) => lordField(
    label,
    bindLordInput(row, key, lordControl('input', row[key], { type: 'number', min: String(min), max: String(max), step: '1' }), index),
  );
  const text = (key, label, maxLength, span) => lordField(
    label,
    bindLordInput(row, key, lordControl('input', row[key], { maxlength: String(maxLength) }), index),
    span,
  );
  const area = (key, label, maxLength) => lordField(
    label,
    bindLordInput(row, key, lordControl('textarea', row[key], { maxlength: String(maxLength), rows: '2' }), index),
    6,
  );
  const portraitWrap = document.createElement('label');
  portraitWrap.classList.add('span-6', 'lord-portrait-field');
  const portraitTitle = document.createElement('span');
  portraitTitle.textContent = '立绘';
  const portraitRow = document.createElement('div');
  portraitRow.className = 'lord-portrait-row';
  const preview = document.createElement('img');
  preview.alt = '半身像';
  const avatarPreview = document.createElement('img');
  avatarPreview.className = 'lord-avatar-preview';
  avatarPreview.alt = '头像';
  const figurePreview = document.createElement('img');
  figurePreview.className = 'lord-figure-preview';
  figurePreview.alt = '立绘';
  const select = document.createElement('select');
  const emptyPortrait = document.createElement('option');
  emptyPortrait.value = '';
  emptyPortrait.textContent = '不使用立绘';
  select.append(emptyPortrait);
  for (const portrait of lordPortraits) {
    const option = document.createElement('option');
    option.value = portrait.id;
    option.textContent = portrait.name;
    select.append(option);
  }
  select.value = lordPortraits.some((portrait) => portrait.id === row.portrait) ? row.portrait : '';
  const actions = document.createElement('div');
  actions.className = 'lord-portrait-actions';
  const paintPortrait = () => {
    const chosen = lordPortraits.find((portrait) => portrait.id === select.value);
    preview.hidden = !chosen;
    preview.src = chosen ? chosen.url : '';
    preview.alt = chosen ? `${chosen.name}半身像` : '';
    avatarPreview.hidden = !chosen || !chosen.avatarUrl;
    avatarPreview.src = chosen && chosen.avatarUrl ? chosen.avatarUrl : '';
    avatarPreview.alt = chosen ? `${chosen.name}头像` : '';
    figurePreview.hidden = !chosen || !chosen.figureUrl;
    figurePreview.src = chosen && chosen.figureUrl ? chosen.figureUrl : '';
    figurePreview.alt = chosen ? `${chosen.name}立绘` : '';
    row.portrait = select.value;
    for (const button of actions.querySelectorAll('button')) button.disabled = !chosen;
    syncLordAdminFace(index);
  };
  const uploadLord = (slot, field) => async () => {
    if (!select.value) {
      toast('先选择立绘', 'error');
      return;
    }
    const data = await uploadPortraitAsset('lord', select.value, slot, PORTRAIT_ACCEPT, PORTRAIT_TYPE_ERROR);
    if (!data) return;
    const chosen = lordPortraits.find((portrait) => portrait.id === select.value);
    if (chosen) chosen[field] = freshAssetUrl(data.url);
    paintPortrait();
    toast(slot === 'bust' ? '半身像已上传' : slot === 'avatar' ? '头像已上传' : '立绘已上传');
  };
  actions.append(
    portraitUploadButton('上传半身像', uploadLord('bust', 'url')),
    portraitUploadButton('上传头像', uploadLord('avatar', 'avatarUrl')),
    portraitUploadButton('上传立绘', uploadLord('figure', 'figureUrl')),
  );
  select.addEventListener('change', paintPortrait);
  paintPortrait();
  portraitRow.append(preview, avatarPreview, figurePreview, select, actions);
  portraitWrap.append(portraitTitle, portraitRow);
  grid.append(
    portraitWrap,
    num('id', '编号', 1, 9999),
    text('name', '名字', 16),
    text('gender', '性别', 4),
    num('star', '星级', 0, 9),
    num('politics', '政治', 0, 99),
    num('commerce', '商业', 0, 99),
    num('military', '军事', 0, 99),
    lordField(
      '渐隐宽度',
      bindLordInput(row, 'fadePx', lordControl('input', row.fadePx ?? 40, { type: 'number', min: '0', max: '400', step: '1' }), index),
      2,
    ),
    area('note', '备注', 120),
  );
  appendLordSkillBinds(grid, row);
  editor.append(title, grid);
}

function skillOptionLabel(id) {
  const skill = skillDraft.find((row) => Number(row.id) === Number(id));
  if (!skill) return `#${id} 不在技能库`;
  return `#${skill.id} ${skill.name || '未命名'} · ${skill.type || ''}`;
}

function appendLordSkillBinds(grid, row) {
  const wrap = document.createElement('div');
  wrap.className = 'span-6';
  const title = document.createElement('span');
  title.textContent = '技能';
  const list = document.createElement('div');
  list.className = 'skill-bind-list';
  row.skillIds = Array.isArray(row.skillIds) ? row.skillIds.map((id) => Number(id)) : [];
  if (!skillDraft.length) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = '技能库还没有技能';
    list.append(empty);
  } else {
    row.skillIds.forEach((skillId, bindIndex) => {
      const line = document.createElement('div');
      line.className = 'skill-bind-row';
      const select = document.createElement('select');
      for (const skill of skillDraft) {
        const option = document.createElement('option');
        option.value = String(skill.id);
        option.textContent = skillOptionLabel(skill.id);
        select.append(option);
      }
      if (!skillDraft.some((skill) => Number(skill.id) === Number(skillId))) {
        const missing = document.createElement('option');
        missing.value = String(skillId);
        missing.textContent = skillOptionLabel(skillId);
        select.append(missing);
      }
      select.value = String(skillId);
      select.addEventListener('change', () => {
        const next = Number(select.value);
        if (row.skillIds.some((id, i) => i !== bindIndex && Number(id) === next)) {
          select.value = String(skillId);
          return;
        }
        row.skillIds[bindIndex] = next;
        renderLordEditor(document.getElementById('lordAdminEditor'), row, lordAdminIndex);
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn ghost small';
      remove.textContent = '移除';
      remove.addEventListener('click', () => {
        row.skillIds.splice(bindIndex, 1);
        renderLordEditor(document.getElementById('lordAdminEditor'), row, lordAdminIndex);
      });
      line.append(select, remove);
      list.append(line);
    });
    const unused = skillDraft.find((skill) => !row.skillIds.includes(Number(skill.id)));
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'btn ghost small';
    add.textContent = '添加技能';
    add.disabled = row.skillIds.length >= 8 || !unused;
    add.addEventListener('click', () => {
      if (!unused || row.skillIds.length >= 8) return;
      row.skillIds.push(Number(unused.id));
      renderLordEditor(document.getElementById('lordAdminEditor'), row, lordAdminIndex);
    });
    list.append(add);
  }
  wrap.append(title, list);
  grid.append(wrap);
}

function skillAdminDayMs() {
  const config = snapshot && snapshot.config ? Number(snapshot.config.daySeconds) : 0;
  const form = refs.fDay ? Number(refs.fDay.value) : 0;
  const seconds = config > 0 ? config : form > 0 ? form : 10;
  return Math.max(1000, seconds * 1000);
}

function formatGameDays(days) {
  if (!Number.isFinite(days) || days < 0) return '';
  if (days === 0) return '0天';
  const rounded = Math.round(days * 10) / 10;
  const shown = rounded > 0 ? rounded : 0.1;
  return `${Number.isInteger(shown) ? shown : shown.toFixed(1)}天`;
}

function gameTimeLabel(value, unit) {
  const raw = String(value ?? '').trim();
  if (raw === '') return '';
  const n = Number(raw);
  if (!Number.isFinite(n)) return '';
  if (unit === 'day') return formatGameDays(n);
  if (unit === 'ms') return formatGameDays(n / skillAdminDayMs());
  return '';
}

function skillFieldTimeUnit(field) {
  const key = String(field && field.key || '');
  const label = String(field && field.label || '');
  if (/Ms$/.test(key) || label.includes('毫秒')) return 'ms';
  if (/Days$/.test(key) || label.includes('天')) return 'day';
  return '';
}

function paintGameTimeTitle(title, base, value, unit) {
  title.replaceChildren(document.createTextNode(base));
  const text = gameTimeLabel(value, unit);
  if (!text) return;
  title.append(document.createTextNode(' '));
  const mark = document.createElement('em');
  mark.className = 'skill-time-days';
  mark.textContent = text;
  title.append(mark);
}

function lordCooldownField(row, index) {
  const input = bindLordInput(row, 'cooldownMs', lordControl('input', row.cooldownMs, {
    type: 'number',
    min: '0',
    max: '219000000',
    step: '1',
  }), index);
  const unit = document.createElement('span');
  unit.className = 'lord-cooldown-unit';
  unit.textContent = '毫秒';
  const line = document.createElement('span');
  line.className = 'lord-cooldown-line';
  line.append(input, unit);
  const field = lordField('冷却时间', line);
  const title = field.querySelector(':scope > span');
  const paint = () => paintGameTimeTitle(title, '冷却时间', input.value, 'ms');
  input.addEventListener('input', paint);
  paint();
  return field;
}

function renderLordAdmin() {
  const root = document.getElementById('lordAdminList');
  const status = document.getElementById('lordStatus');
  const pager = document.getElementById('lordAdminPager');
  const editor = document.getElementById('lordAdminEditor');
  if (!root) return;
  const total = lordDraft.length;
  const pages = Math.max(1, Math.ceil(total / LORD_ADMIN_PAGE) || 1);
  if (lordAdminPage >= pages) lordAdminPage = pages - 1;
  if (lordAdminPage < 0) lordAdminPage = 0;
  if (!total) lordAdminIndex = 0;
  else if (lordAdminIndex >= total) lordAdminIndex = total - 1;
  else if (lordAdminIndex < 0) lordAdminIndex = 0;
  if (status) status.textContent = `共 ${total} 名主公`;
  root.replaceChildren();
  if (!total) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = '还没有主公。点「添加」新建一名。';
    root.append(empty);
  } else {
    const start = lordAdminPage * LORD_ADMIN_PAGE;
    lordDraft.slice(start, start + LORD_ADMIN_PAGE).forEach((row, offset) => {
      root.append(lordAdminCard(row, start + offset));
    });
  }
  paintLordAdminPager(pager, pages);
  renderLordEditor(editor, total ? lordDraft[lordAdminIndex] : null, lordAdminIndex);
}

function setNpcAdminTab(tab) {
  npcAdminTab = tab === 'npcs' || tab === 'skills' ? tab : 'lords';
  for (const btn of document.querySelectorAll('[data-npc-tab]')) {
    btn.classList.toggle('active', btn.dataset.npcTab === npcAdminTab);
  }
  const lordsOn = npcAdminTab === 'lords';
  const npcsOn = npcAdminTab === 'npcs';
  const skillsOn = npcAdminTab === 'skills';
  const lordPane = document.getElementById('lordAdminPane');
  const npcPane = document.getElementById('npcAdminPane');
  const skillPane = document.getElementById('skillAdminPane');
  const lordActions = document.getElementById('lordHeadActions');
  const npcActions = document.getElementById('npcHeadActions');
  const skillActions = document.getElementById('skillHeadActions');
  const lordHint = document.getElementById('lordAdminHint');
  const npcHint = document.getElementById('npcAdminHint');
  const skillHint = document.getElementById('skillAdminHint');
  if (lordPane) lordPane.hidden = !lordsOn;
  if (npcPane) npcPane.hidden = !npcsOn;
  if (skillPane) skillPane.hidden = !skillsOn;
  if (lordActions) lordActions.hidden = !lordsOn;
  if (npcActions) npcActions.hidden = !npcsOn;
  if (skillActions) skillActions.hidden = !skillsOn;
  if (lordHint) lordHint.hidden = !lordsOn;
  if (npcHint) npcHint.hidden = !npcsOn;
  if (skillHint) skillHint.hidden = !skillsOn;
  if (lordsOn) loadLordAdmin();
  else if (npcsOn) loadNpcAdmin();
  else loadSkillAdmin();
}

async function loadLordAdmin() {
  if (lordLoaded) {
    renderLordAdmin();
    return;
  }
  const data = await api('/lords');
  lordPortraits = Array.isArray(data.portraits) ? data.portraits : [];
  lordDraft = Array.isArray(data.lords) ? data.lords.map(flattenLord) : [];
  if (Array.isArray(data.skills)) {
    skillDraft = data.skills.map(flattenSkill);
    skillLoaded = true;
    rememberSkillIdSeq(data.skillIdSeq);
  }
  if (Array.isArray(data.portraits) && data.portraits.length) skillPortraits = data.portraits;
  lordLoaded = true;
  renderLordAdmin();
}

for (const btn of document.querySelectorAll('[data-npc-tab]')) {
  btn.addEventListener('click', () => setNpcAdminTab(btn.dataset.npcTab));
}

document.getElementById('lordAddBtn')?.addEventListener('click', () => {
  const nextId = lordDraft.reduce((max, row) => Math.max(max, Number(row.id) || 0), 0) + 1;
  lordDraft.push(blankLord(nextId));
  lordAdminIndex = lordDraft.length - 1;
  lordAdminPage = Math.floor(lordAdminIndex / LORD_ADMIN_PAGE);
  renderLordAdmin();
});

document.getElementById('lordSaveBtn')?.addEventListener('click', async () => {
  try {
    const data = await api('/lords', {
      method: 'PUT',
      body: JSON.stringify({ lords: lordDraft.map(packLord) }),
    });
    lordPortraits = Array.isArray(data.portraits) ? data.portraits : lordPortraits;
    lordDraft = Array.isArray(data.lords) ? data.lords.map(flattenLord) : [];
    lordLoaded = true;
    renderLordAdmin();
    toast(`已保存 ${lordDraft.length} 名主公`);
  } catch (err) {
    toast(err.message, 'error');
  }
});

document.getElementById('lordResetBtn')?.addEventListener('click', async () => {
  if (!window.confirm('恢复为默认主公名单和技能库？当前两份都会被覆盖。')) return;
  try {
    const data = await api('/lords/reset', { method: 'POST', body: '{}' });
    lordPortraits = Array.isArray(data.portraits) ? data.portraits : lordPortraits;
    lordDraft = Array.isArray(data.lords) ? data.lords.map(flattenLord) : [];
    if (Array.isArray(data.skills)) {
      skillDraft = data.skills.map(flattenSkill);
      skillLoaded = true;
      rememberSkillIdSeq(data.skillIdSeq);
    }
    lordLoaded = true;
    renderLordAdmin();
    toast(`已恢复默认 ${lordDraft.length} 名主公`);
  } catch (err) {
    toast(err.message, 'error');
  }
});

function rememberSkillIdSeq(seq) {
  const row = seq && typeof seq === 'object' ? seq : {};
  skillIdSeq = {
    active: Math.max(0, Math.round(Number(row.active) || 0)),
    passive: Math.max(0, Math.round(Number(row.passive) || 0)),
  };
}

function takeDraftSkillId(type) {
  const passive = type === '被动';
  const series = passive ? 'passive' : 'active';
  const base = passive ? 1100000 : 1000000;
  let maxId = base + skillIdSeq[series];
  for (const row of skillDraft) {
    const id = Math.round(Number(row.id) || 0);
    const inSeries = passive ? id >= 1100001 && id <= 1199999 : id >= 1000001 && id <= 1099999;
    if (inSeries && id > maxId) maxId = id;
  }
  const id = maxId + 1;
  skillIdSeq[series] = id - base;
  return id;
}

function openSkillIconPicker(portraits, currentId, onPick) {
  const modal = document.createElement('div');
  modal.className = 'asset-modal skill-icon-modal';
  const card = document.createElement('div');
  card.className = 'asset-modal-card skill-icon-card';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', '选择技能图');
  const title = document.createElement('h3');
  title.textContent = '选择技能图';
  const grid = document.createElement('div');
  grid.className = 'skill-icon-grid';
  const close = () => {
    modal.remove();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (event) => {
    if (event.key === 'Escape') close();
  };
  const choose = (id) => {
    onPick(id);
    close();
  };
  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'skill-icon-choice';
  if (!currentId) clearBtn.classList.add('is-selected');
  const clearLabel = document.createElement('span');
  clearLabel.textContent = '不选';
  clearBtn.append(clearLabel);
  clearBtn.addEventListener('click', () => choose(''));
  grid.append(clearBtn);
  for (const portrait of portraits) {
    const choice = document.createElement('button');
    choice.type = 'button';
    choice.className = 'skill-icon-choice';
    if (portrait.id === currentId) choice.classList.add('is-selected');
    const img = document.createElement('img');
    img.src = portrait.skillIconUrl || '';
    img.alt = portrait.name ? `${portrait.name}技能` : '';
    const caption = document.createElement('span');
    caption.textContent = portrait.name || portrait.id;
    choice.append(img, caption);
    choice.addEventListener('click', () => choose(portrait.id));
    grid.append(choice);
  }
  const actions = document.createElement('div');
  actions.className = 'asset-modal-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'btn ghost small';
  cancel.textContent = '取消';
  cancel.addEventListener('click', close);
  actions.append(cancel);
  card.append(title, grid, actions);
  modal.append(card);
  modal.addEventListener('click', (event) => {
    if (event.target === modal) close();
  });
  document.addEventListener('keydown', onKey);
  document.body.append(modal);
}

function blankSkill(id) {
  return {
    id,
    name: '新技能',
    type: '主动',
    behavior: '',
    params: {},
    description: '',
    costResource: '',
    costAmount: '',
    costText: '',
    cooldownMs: '',
    icon: '',
  };
}

function flattenSkill(skill) {
  const cost = skill.cost;
  return {
    id: skill.id,
    name: skill.name ?? '',
    type: skill.type ?? '',
    behavior: skill.behavior || '',
    params: skill.params && typeof skill.params === 'object' ? { ...skill.params } : {},
    description: skill.description || '',
    costResource: cost && cost.resource ? cost.resource : '',
    costAmount: cost && cost.amount != null ? cost.amount : '',
    costText: skill.costText ?? '',
    cooldownMs: lordCooldownMsFromStored(skill.cooldown),
    icon: skill.icon ?? '',
    iconUrl: skill.iconUrl || '',
  };
}

function packSkill(row) {
  const costResource = String(row.costResource || '').trim();
  const ms = Math.round(Number(row.cooldownMs) || 0);
  return {
    id: row.id,
    name: row.name,
    type: skillBehaviors.length ? skillDisplayType(row.behavior) : (row.type === '被动' ? '被动' : '主动'),
    behavior: row.behavior || '',
    params: row.params && typeof row.params === 'object' ? { ...row.params } : {},
    description: String(row.description || '').trim(),
    costText: row.costText,
    icon: row.icon || '',
    cost: costResource || row.costAmount !== '' ? {
      resource: costResource,
      amount: row.costAmount === '' ? '' : row.costAmount,
    } : null,
    cooldown: ms > 0 ? { ms: Math.min(219000000, ms) } : null,
  };
}

function skillLabel(row, index) {
  return row.name ? String(row.name) : `技能 ${index + 1}`;
}

function skillBehaviorDef(behavior) {
  return skillBehaviors.find((item) => item.behavior === behavior) || null;
}

function behaviorTitle(behavior) {
  const custom = String(skillBehaviorNames[behavior] || '').trim();
  if (custom) return custom;
  const def = skillBehaviorDef(behavior);
  return def && def.name ? def.name : '';
}

function skillDisplayType(behavior) {
  const kind = (skillBehaviorDef(behavior) || {}).useKind || '';
  return kind === 'passive' || kind === 'opening' ? '被动' : '主动';
}

function skillCanCast(behavior) {
  const kind = (skillBehaviorDef(behavior) || {}).useKind || '';
  return kind === 'active' || kind === 'toggle';
}

function skillDetailBlock(title) {
  const block = document.createElement('section');
  block.className = 'skill-detail-block';
  const head = document.createElement('h4');
  head.textContent = title;
  const grid = document.createElement('div');
  grid.className = 'lord-admin-grid skill-detail-grid';
  block.append(head, grid);
  return { block, grid };
}

function renderSkillEditor(editor, row, index) {
  if (!editor) return;
  editor.replaceChildren();
  if (!row) {
    editor.hidden = true;
    return;
  }
  editor.hidden = false;
  const title = document.createElement('h3');
  title.className = 'lord-admin-editor-title';
  title.textContent = skillLabel(row, index);
  const num = (key, label, min, max) => lordField(
    label,
    bindLordInput(row, key, lordControl('input', row[key], { type: 'number', min: String(min), max: String(max), step: '1' }), index),
  );
  const text = (key, label, maxLength, span) => lordField(
    label,
    bindLordInput(row, key, lordControl('input', row[key], { maxlength: String(maxLength) }), index),
    span,
  );
  const portraits = skillPortraits.length ? skillPortraits : lordPortraits;
  const iconButton = document.createElement('button');
  iconButton.type = 'button';
  iconButton.className = 'skill-icon-button';
  const iconPreview = document.createElement('img');
  iconPreview.alt = '';
  const iconEmpty = document.createElement('span');
  iconEmpty.textContent = '选择技能图';
  const paintIcon = () => {
    const chosen = portraits.find((portrait) => portrait.id === row.icon);
    const uploaded = /^s\d{7}$/.test(String(row.icon || ''));
    const src = row.iconPreview || (chosen && chosen.skillIconUrl) || row.iconUrl || '';
    const hasIcon = Boolean(src);
    iconPreview.hidden = !hasIcon;
    iconPreview.src = src;
    iconPreview.alt = uploaded ? '已上传的技能图标' : (chosen ? `${chosen.name}技能` : '');
    iconEmpty.hidden = hasIcon;
    iconButton.title = uploaded ? '已上传本技能的图标' : (chosen ? `更换技能图，当前是${chosen.name}` : '选择技能图');
  };
  iconButton.addEventListener('click', () => {
    openSkillIconPicker(portraits, row.icon, (id) => {
      row.icon = id;
      row.iconPreview = '';
      paintIcon();
    });
  });
  const uploadIcon = portraitUploadButton('上传图标', async () => {
    if (!row.id) {
      toast('技能还没有编号', 'error');
      return;
    }
    const data = await uploadPortraitAsset('skill', String(row.id), 'icon', PORTRAIT_ACCEPT, PORTRAIT_TYPE_ERROR);
    if (!data) return;
    row.icon = data.icon;
    row.iconUrl = data.url;
    row.iconPreview = freshAssetUrl(data.url);
    paintIcon();
    toast(data.saved ? '技能图标已上传' : '图标已上传，保存技能库后对局才会使用');
  });
  paintIcon();
  iconButton.append(iconPreview, iconEmpty);
  const nameInput = bindLordInput(row, 'name', lordControl('input', row.name, { maxlength: '16' }), index);
  const typeInput = lordControl('input', skillDisplayType(row.behavior), { readonly: 'readonly' });
  row.type = typeInput.value;
  const behaviorKnown = skillBehaviors.some((item) => item.behavior === row.behavior);
  let behaviorControl;
  if (behaviorKnown) {
    behaviorControl = lordControl('input', row.behavior, { readonly: 'readonly' });
  } else {
    behaviorControl = document.createElement('select');
    const emptyBehavior = document.createElement('option');
    emptyBehavior.value = '';
    emptyBehavior.textContent = '选择服务端行为';
    behaviorControl.append(emptyBehavior);
    for (const item of skillBehaviors) {
      const option = document.createElement('option');
      option.value = item.behavior;
      option.textContent = behaviorTitle(item.behavior) || item.behavior;
      behaviorControl.append(option);
    }
    behaviorControl.value = '';
    behaviorControl.addEventListener('change', () => {
      row.behavior = behaviorControl.value;
      row.type = skillDisplayType(row.behavior);
      const next = skillBehaviors.find((item) => item.behavior === row.behavior);
      row.params = {};
      for (const field of (next && next.fields) || []) row.params[field.key] = field.default;
      if (!skillCanCast(row.behavior)) {
        row.costResource = '';
        row.costAmount = '';
        row.costText = '';
      }
      renderSkillEditor(editor, row, index);
    });
  }
  const behaviorNameInput = lordControl('input', behaviorTitle(row.behavior), { maxlength: '16' });
  behaviorNameInput.disabled = !behaviorKnown;
  behaviorNameInput.addEventListener('input', () => {
    const text = behaviorNameInput.value.trim();
    if (!text || !behaviorKnown) return;
    skillBehaviorNames[row.behavior] = text;
    const def = skillBehaviorDef(row.behavior);
    if (def) def.name = text;
    const meta = document.querySelector('#skillAdminList .is-selected .lord-admin-card-meta');
    if (meta) meta.textContent = `${row.type || ''} · ${text}`;
  });
  const behaviorNote = document.createElement('p');
  behaviorNote.className = 'lord-admin-note hint';
  behaviorNote.textContent = behaviorKnown
    ? '技能绑定行为编号。编号不能改。名称可以改，结算仍按编号。'
    : '从服务端已有的行为里选一个编号。选定之后编号不能改，名称可以改。';
  const show = skillDetailBlock('展示');
  show.grid.append(
    lordField('编号', lordControl('input', row.id, { readonly: 'readonly' })),
    lordField('名称', nameInput),
    lordField('类型', typeInput),
    lordCooldownField(row, index),
  );
  const behavior = skillDetailBlock('行为');
  behavior.grid.append(
    lordField('行为编号', behaviorControl),
    lordField('行为名称', behaviorNameInput),
    behaviorNote,
  );
  const numbers = skillDetailBlock('数值');
  const fields = [];
  const def = skillBehaviors.find((item) => item.behavior === row.behavior);
  for (const field of (def && def.fields) || []) {
    if (field.kind === 'bool') {
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = row.params[field.key] === true;
      box.addEventListener('change', () => {
        row.params[field.key] = box.checked;
        renderSkillEditor(editor, row, index);
      });
      fields.push(lordField(field.label, box));
      continue;
    }
    const input = document.createElement('input');
    input.type = 'number';
    input.min = String(field.min);
    input.max = String(field.max);
    input.step = '1';
    input.value = row.params[field.key] == null ? '' : String(row.params[field.key]);
    input.addEventListener('input', () => {
      row.params[field.key] = Math.round(Number(input.value));
    });
    const wrap = lordField(field.label, input);
    const timeUnit = skillFieldTimeUnit(field);
    if (timeUnit) {
      const title = wrap.querySelector(':scope > span');
      const paint = () => paintGameTimeTitle(title, field.label, input.value, timeUnit);
      input.addEventListener('input', paint);
      paint();
    }
    fields.push(wrap);
  }
  if (behaviorKnown && !(def && def.fields && def.fields.length)) {
    const emptyNumbers = document.createElement('p');
    emptyNumbers.className = 'lord-admin-note hint';
    emptyNumbers.textContent = '这个行为没有可配置的数值。';
    fields.push(emptyNumbers);
  }
  numbers.grid.append(...fields);
  let cast = null;
  if (skillCanCast(row.behavior)) {
    cast = skillDetailBlock('释放');
    cast.grid.append(
      text('costResource', '消耗资源', 8),
      num('costAmount', '消耗数量', 0, 1000000),
      text('costText', '消耗说明', 16, 2),
    );
  }
  const descriptionBox = document.createElement('textarea');
  descriptionBox.maxLength = 400;
  descriptionBox.rows = 2;
  descriptionBox.dataset.skillDescription = '1';
  descriptionBox.value = String(row.description || '');
  descriptionBox.addEventListener('input', () => {
    row.description = descriptionBox.value.trim();
  });
  const descriptionNote = document.createElement('p');
  descriptionNote.className = 'lord-admin-note hint';
  descriptionNote.textContent = '这段文字会原样显示在主公界面和大厅。留空则不显示技能描述。';
  show.grid.append(lordField('技能描述', descriptionBox, 2), descriptionNote);
  const head = document.createElement('div');
  head.className = 'skill-detail-head';
  const headText = document.createElement('div');
  headText.className = 'skill-detail-head-text';
  const headMeta = document.createElement('p');
  headMeta.className = 'skill-detail-kicker';
  headMeta.textContent = `#${row.id ?? ''} · ${row.type || ''} · 点图标选择，或上传图片`;
  headText.append(title, headMeta);
  head.append(iconButton, uploadIcon, headText);
  editor.append(head, show.block, behavior.block);
  if (fields.length) editor.append(numbers.block);
  if (cast) editor.append(cast.block);
}

function skillSearchQuery() {
  return skillSearchText.trim().toLowerCase();
}

function skillMatchesSearch(row) {
  const query = skillSearchQuery();
  if (!query) return true;
  const behavior = behaviorTitle(row.behavior) || row.behavior || '';
  const haystack = [
    row.name,
    row.id,
    row.type,
    row.behavior,
    behavior,
  ].join(' ').toLowerCase();
  return haystack.includes(query);
}

function skillMatchedIndexes() {
  const indexes = [];
  skillDraft.forEach((row, index) => {
    if (skillMatchesSearch(row)) indexes.push(index);
  });
  return indexes;
}

function paintSkillAdminPager(pages) {
  const pager = document.getElementById('skillAdminPager');
  if (!pager) return;
  pager.replaceChildren();
  if (pages <= 1) {
    pager.hidden = true;
    return;
  }
  pager.hidden = false;
  const prev = document.createElement('button');
  prev.type = 'button';
  prev.className = 'btn ghost small';
  prev.textContent = '上一页';
  prev.disabled = skillAdminPage <= 0;
  prev.addEventListener('click', () => {
    skillAdminPage -= 1;
    renderSkillAdmin();
  });
  const label = document.createElement('span');
  label.className = 'lord-admin-page';
  label.textContent = `第 ${skillAdminPage + 1} / ${pages} 页`;
  const next = document.createElement('button');
  next.type = 'button';
  next.className = 'btn ghost small';
  next.textContent = '下一页';
  next.disabled = skillAdminPage >= pages - 1;
  next.addEventListener('click', () => {
    skillAdminPage += 1;
    renderSkillAdmin();
  });
  pager.append(prev, label, next);
}

function measureSkillPageSize(matchedCount) {
  const list = document.getElementById('skillAdminList');
  const frame = list?.closest('.skill-admin-list-frame');
  const card = list?.querySelector('.lord-admin-card');
  if (!list || !frame || !card || !matchedCount) return 0;
  const listStyle = getComputedStyle(list);
  const frameStyle = getComputedStyle(frame);
  const gap = parseFloat(listStyle.rowGap) || 10;
  const cols = Math.max(1, listStyle.gridTemplateColumns.split(' ').filter((part) => part && part !== 'none').length);
  const cardH = card.getBoundingClientRect().height;
  const pad = (parseFloat(frameStyle.paddingTop) || 0) + (parseFloat(frameStyle.paddingBottom) || 0);
  const rowsFor = (available) => Math.max(1, Math.floor((available + gap) / (cardH + gap)));
  const open = frame.clientHeight - pad;
  const withoutPager = rowsFor(open) * cols;
  if (matchedCount <= withoutPager) return withoutPager;
  const withPager = rowsFor(open - 42) * cols;
  return Math.max(cols, withPager);
}

function scheduleSkillPageMeasure(matchedCount) {
  if (skillPageMeasurePending) return;
  skillPageMeasurePending = true;
  requestAnimationFrame(() => {
    skillPageMeasurePending = false;
    const next = measureSkillPageSize(matchedCount);
    if (!next || next === skillPageSize) return;
    skillPageSize = next;
    renderSkillAdmin();
  });
}

function renderSkillAdmin() {
  const root = document.getElementById('skillAdminList');
  const status = document.getElementById('skillStatus');
  const editor = document.getElementById('skillAdminEditor');
  if (!root) return;
  if (skillAdminIndex >= skillDraft.length) skillAdminIndex = Math.max(0, skillDraft.length - 1);
  if (skillAdminIndex < 0) skillAdminIndex = 0;
  if (skillBehaviors.length) {
    for (const row of skillDraft) row.type = skillDisplayType(row.behavior);
  }
  const matched = skillMatchedIndexes();
  const pageSize = Math.max(1, skillPageSize);
  const pages = Math.max(1, Math.ceil(matched.length / pageSize));
  if (skillAdminPage >= pages) skillAdminPage = pages - 1;
  if (skillAdminPage < 0) skillAdminPage = 0;
  const visible = matched.slice(skillAdminPage * pageSize, skillAdminPage * pageSize + pageSize);
  if (status) {
    const query = skillSearchQuery();
    status.textContent = query
      ? `共 ${skillDraft.length} 条技能，搜索到 ${matched.length} 条`
      : `共 ${skillDraft.length} 条技能`;
  }
  root.replaceChildren();
  if (!skillDraft.length) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = '还没有技能。点「添加」新建一条。';
    root.append(empty);
  } else if (!matched.length) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = '没有符合搜索的技能。';
    root.append(empty);
  } else {
    for (const index of visible) {
      const row = skillDraft[index];
      const card = document.createElement('article');
      card.className = 'lord-admin-card';
      if (index === skillAdminIndex) card.classList.add('is-selected');
      const name = document.createElement('strong');
      name.textContent = `#${row.id ?? ''} ${skillLabel(row, index)}`;
      const meta = document.createElement('span');
      meta.className = 'lord-admin-card-meta';
      meta.textContent = row.behavior ? `${row.type || ''} · ${behaviorTitle(row.behavior) || row.behavior}` : (row.type || '');
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn ghost small lord-admin-remove';
      remove.textContent = '删除';
      remove.addEventListener('click', (event) => {
        event.stopPropagation();
        skillDraft.splice(index, 1);
        if (skillAdminIndex > index) skillAdminIndex -= 1;
        else if (skillAdminIndex >= skillDraft.length) skillAdminIndex = Math.max(0, skillDraft.length - 1);
        renderSkillAdmin();
      });
      card.addEventListener('click', () => {
        if (skillAdminIndex === index) return;
        skillAdminIndex = index;
        renderSkillAdmin();
      });
      card.append(name, meta, remove);
      root.append(card);
    }
  }
  paintSkillAdminPager(matched.length ? pages : 0);
  renderSkillEditor(editor, skillDraft.length ? skillDraft[skillAdminIndex] : null, skillAdminIndex);
  scheduleSkillPageMeasure(matched.length);
}

async function loadSkillAdmin() {
  if (skillLoaded && skillBehaviors.length) {
    renderSkillAdmin();
    return;
  }
  const data = await api('/skills');
  skillPortraits = Array.isArray(data.portraits) ? data.portraits : [];
  skillBehaviors = Array.isArray(data.behaviors) ? data.behaviors : [];
  skillBehaviorNames = data.behaviorNames && typeof data.behaviorNames === 'object' ? { ...data.behaviorNames } : {};
  skillDraft = Array.isArray(data.skills) ? data.skills.map(flattenSkill) : [];
  rememberSkillIdSeq(data.skillIdSeq);
  if (Array.isArray(data.lords)) {
    lordDraft = data.lords.map(flattenLord);
    lordLoaded = true;
  }
  skillLoaded = true;
  renderSkillAdmin();
}

document.getElementById('skillAddBtn')?.addEventListener('click', () => {
  skillDraft.push(blankSkill(takeDraftSkillId('主动')));
  skillAdminIndex = skillDraft.length - 1;
  skillSearchText = '';
  const search = document.getElementById('skillSearchInput');
  if (search) search.value = '';
  skillAdminPage = Number.MAX_SAFE_INTEGER;
  renderSkillAdmin();
});

document.getElementById('skillSearchInput')?.addEventListener('input', (event) => {
  skillSearchText = event.target.value;
  skillAdminPage = 0;
  renderSkillAdmin();
});

window.addEventListener('resize', () => {
  if (document.getElementById('skillAdminPane')?.hidden) return;
  scheduleSkillPageMeasure(skillMatchedIndexes().length);
});

document.getElementById('skillSaveBtn')?.addEventListener('click', async () => {
  try {
    const data = await api('/skills', {
      method: 'PUT',
      body: JSON.stringify({ skills: skillDraft.map(packSkill), behaviorNames: skillBehaviorNames }),
    });
    skillPortraits = Array.isArray(data.portraits) ? data.portraits : skillPortraits;
    skillBehaviors = Array.isArray(data.behaviors) ? data.behaviors : skillBehaviors;
    skillBehaviorNames = data.behaviorNames && typeof data.behaviorNames === 'object' ? { ...data.behaviorNames } : {};
    skillDraft = Array.isArray(data.skills) ? data.skills.map(flattenSkill) : [];
    rememberSkillIdSeq(data.skillIdSeq);
    skillLoaded = true;
    renderSkillAdmin();
    toast(`已保存 ${skillDraft.length} 条技能`);
  } catch (err) {
    toast(err.message, 'error');
  }
});

document.getElementById('skillResetBtn')?.addEventListener('click', async () => {
  if (!window.confirm('恢复为默认技能库和主公名单？当前两份都会被覆盖。')) return;
  try {
    const data = await api('/skills/reset', { method: 'POST', body: '{}' });
    skillPortraits = Array.isArray(data.portraits) ? data.portraits : skillPortraits;
    skillBehaviors = Array.isArray(data.behaviors) ? data.behaviors : skillBehaviors;
    skillBehaviorNames = data.behaviorNames && typeof data.behaviorNames === 'object' ? { ...data.behaviorNames } : {};
    skillDraft = Array.isArray(data.skills) ? data.skills.map(flattenSkill) : [];
    rememberSkillIdSeq(data.skillIdSeq);
    if (Array.isArray(data.lords)) lordDraft = data.lords.map(flattenLord);
    skillLoaded = true;
    lordLoaded = true;
    renderSkillAdmin();
    toast(`已恢复默认 ${skillDraft.length} 条技能`);
  } catch (err) {
    toast(err.message, 'error');
  }
});

/* ------------------------------------------------------------------ */
/* 抽卡概率                                                            */
/* ------------------------------------------------------------------ */

const DRAW_NPC_FIELDS = [['N', 'N'], ['R', 'R'], ['SR', 'SR'], ['SSR', 'SSR']];
const DRAW_STAR_FIELDS = [['star3', 'drawStar3', '三星'], ['star4', 'drawStar4', '四星'], ['star5', 'drawStar5', '五星']];

let drawRates = null;
let drawAdminTab = 'npc';
let drawLoaded = false;
let starterGeneralId = '';
let starterGeneralOptions = [];
let poolLordOptions = [];

function drawPercent(weights) {
  const total = Object.values(weights).reduce((sum, n) => sum + (Number(n) || 0), 0);
  if (!total) return '权重合计为 0';
  return Object.entries(weights)
    .map(([key, value]) => `${key} ${((Number(value) || 0) / total * 100).toFixed(1)}%`)
    .join(' · ');
}

function readDrawNumber(id) {
  const input = document.getElementById(id);
  return input ? input.value : '';
}

function paintDrawRates() {
  if (!drawRates) return;
  for (const [key] of DRAW_NPC_FIELDS) {
    const input = document.getElementById(`drawNpc-${key}`);
    if (input && document.activeElement !== input) input.value = drawRates.npc[key];
  }
  const starRates = drawRates.starRates || { star3: 62, star4: 30, star5: 8 };
  for (const [key, id] of DRAW_STAR_FIELDS) {
    const input = document.getElementById(id);
    if (input && document.activeElement !== input) input.value = starRates[key];
  }
  const pity = document.getElementById('drawPityMax');
  if (pity && document.activeElement !== pity) pity.value = drawRates.pityMax;
  const pityStar4 = document.getElementById('drawPityStar4');
  if (pityStar4 && document.activeElement !== pityStar4) pityStar4.value = drawRates.pityStar4 ?? 5;
  const note = document.getElementById('drawRateNote');
  if (note && document.activeElement !== note) note.value = drawRates.rateNote || '';
  const costs = drawRates.costs || { single: 80, five: 390 };
  const single = document.getElementById('drawCostSingle');
  const five = document.getElementById('drawCostFive');
  if (single && document.activeElement !== single) single.value = costs.single;
  if (five && document.activeElement !== five) five.value = costs.five;
  const starter = document.getElementById('starterGeneral');
  if (starter && document.activeElement !== starter && starterGeneralId) starter.value = starterGeneralId;
  const npcPreview = document.getElementById('drawNpcPreview');
  const generalPreview = document.getElementById('drawGeneralPreview');
  if (npcPreview) npcPreview.textContent = `当前品质概率：${drawPercent(drawRates.npc)}`;
  if (generalPreview) generalPreview.textContent = generalPreviewText();
  paintStarPools();
}

function generalPreviewText() {
  const price = drawRates.costs || { single: 80, five: 390 };
  const starRates = drawRates.starRates || { star3: 62, star4: 30, star5: 8 };
  const named = Object.fromEntries(DRAW_STAR_FIELDS.map(([key, , label]) => [label, starRates[key]]));
  const pools = drawRates.starPools || {};
    const pieces = (key) => (pools[key] || []).length;
    const counts = `五星 ${pieces('star5')} 件，四星 ${pieces('star4')} 件，三星 ${pieces('star3')} 件`;
  return `当前星级概率：${drawPercent(named)}。${counts}。四星保底 ${drawRates.pityStar4 ?? 5} 抽，五星保底 ${drawRates.pityMax} 抽。观星一次 ${price.single} 元宝，观星五次 ${price.five} 元宝。`;
}

function refreshPoolPreview() {
  const generalPreview = document.getElementById('drawGeneralPreview');
  if (generalPreview && drawRates) generalPreview.textContent = generalPreviewText();
}

function renderDrawInputs() {
  const npcGrid = document.getElementById('drawNpcGrid');
  if (npcGrid && !npcGrid.childElementCount) {
    for (const [key, label] of DRAW_NPC_FIELDS) {
      const wrap = document.createElement('label');
      wrap.textContent = label;
      const input = document.createElement('input');
      input.id = `drawNpc-${key}`;
      input.type = 'number';
      input.min = '0';
      input.max = '10000';
      input.step = '1';
      input.addEventListener('input', () => {
        drawRates.npc[key] = input.value;
        paintDrawRates();
      });
      wrap.append(input);
      npcGrid.append(wrap);
    }
  }
}

function setDrawAdminTab(tab) {
  drawAdminTab = tab === 'generals' ? 'generals' : 'npc';
  for (const btn of document.querySelectorAll('[data-draw-tab]')) {
    btn.classList.toggle('active', btn.dataset.drawTab === drawAdminTab);
  }
  const npcOn = drawAdminTab === 'npc';
  const npcPane = document.getElementById('drawNpcPane');
  const generalPane = document.getElementById('drawGeneralPane');
  const npcHint = document.getElementById('drawNpcHint');
  const generalHint = document.getElementById('drawGeneralHint');
  if (npcPane) npcPane.hidden = !npcOn;
  if (generalPane) generalPane.hidden = npcOn;
  if (npcHint) npcHint.hidden = !npcOn;
  if (generalHint) generalHint.hidden = npcOn;
}

function collectDrawRates() {
  const npc = {};
  const starRates = {};
  for (const [key] of DRAW_NPC_FIELDS) npc[key] = readDrawNumber(`drawNpc-${key}`);
  for (const [key, id] of DRAW_STAR_FIELDS) starRates[key] = readDrawNumber(id);
  return {
    npc,
    starRates,
    pityMax: readDrawNumber('drawPityMax'),
    pityStar4: readDrawNumber('drawPityStar4'),
    rateNote: document.getElementById('drawRateNote') ? document.getElementById('drawRateNote').value : '',
    costs: {
      single: readDrawNumber('drawCostSingle'),
      five: readDrawNumber('drawCostFive'),
    },
    starPools: collectStarPools(),
  };
}

const POOL_REWARD_TYPES = [
  { id: 'general', label: '主公' },
  { id: 'token', label: '主公信物' },
  { id: 'voucher', label: '代金券' },
  { id: 'premium', label: '元宝' },
  { id: 'skin', label: '皮肤' },
  { id: 'frame', label: '头像框' },
  { id: 'disk', label: '星盘' },
];
let poolAddTier = '';
let poolAddType = 'general';
let poolAddId = '';
let poolAddName = '';
let poolAddCount = '1';

function emptyStarPools() {
  return { star5: [], star4: [], star3: [] };
}

function poolPrize(raw) {
  if (typeof raw === 'string') {
    const general = starterGeneralOptions.find((row) => row.id === raw);
    return { type: 'general', targetId: raw, targetName: general ? general.name : raw, amount: 1 };
  }
  if (!raw || typeof raw !== 'object') return null;
  const type = POOL_REWARD_TYPES.some((row) => row.id === raw.type) ? raw.type : 'general';
  const amount = Math.max(1, Math.min(999999, Math.round(Number(raw.amount || raw.count) || 1)));
  const targetId = String(raw.targetId || (type === 'general' || type === 'token' ? raw.id || '' : raw.targetName || ''));
  const named = poolLordChoices().find((row) => row.id === targetId) || starterGeneralOptions.find((row) => row.id === targetId);
  const targetName = type === 'general' || type === 'token'
    ? (named ? named.name : String(raw.targetName || targetId))
    : String(raw.targetName || '');
  return { type, targetId, targetName, amount };
}

function poolEntries(list) {
  const entries = [];
  const index = new Map();
  for (const raw of list || []) {
    const prize = poolPrize(raw);
    if (!prize) continue;
    const key = `${prize.type}\n${prize.targetId}\n${prize.targetName}`;
    if (index.has(key)) entries[index.get(key)].amount += prize.amount;
    else {
      index.set(key, entries.length);
      entries.push(prize);
    }
  }
  return entries;
}

function currentStarPools() {
  const pools = (drawRates && drawRates.starPools) || emptyStarPools();
  return {
    star5: Array.isArray(pools.star5) ? pools.star5.slice() : [],
    star4: Array.isArray(pools.star4) ? pools.star4.slice() : [],
    star3: Array.isArray(pools.star3) ? pools.star3.slice() : [],
  };
}

function generalInPool(id) {
  return Boolean(prizeTier('general', id));
}

function poolLordChoices() {
  return poolLordOptions.length ? poolLordOptions : starterGeneralOptions;
}

const POOL_TIER_LABEL = { star5: '一等好礼', star4: '二等好礼', star3: '三等好礼' };

function prizeTier(type, id) {
  const pools = currentStarPools();
  for (const key of ['star5', 'star4', 'star3']) {
    if (poolEntries(pools[key]).some((row) => row.type === type && row.targetId === id)) return key;
  }
  return '';
}

function lordsFromCatalog(lords) {
  const byId = new Map();
  for (const row of lords || []) {
    const id = String(row && row.portrait || '').trim();
    const name = String(row && row.name || '').trim();
    if (!id || !name || byId.has(id)) continue;
    byId.set(id, { id, name });
  }
  return [...byId.values()];
}

function writeStarPools(next) {
  if (!drawRates) return;
  drawRates.starPools = next;
}

function prizeKey(row) {
  return [row.type, row.targetId, row.targetName].join('|');
}

function setPoolPrize(tier, prize, count) {
  const pools = currentStarPools();
  const entries = poolEntries(pools[tier]);
  const key = prizeKey(prize);
  const at = entries.findIndex((row) => prizeKey(row) === key);
  const n = Math.round(Number(count) || 0);
  if (n > 0) {
    const next = { ...prize, amount: Math.min(999999, n) };
    if (at >= 0) entries[at] = next;
    else entries.push(next);
  } else if (at >= 0) {
    entries.splice(at, 1);
  }
  pools[tier] = entries;
  writeStarPools(pools);
}

function collectStarPools() {
  const section = document.querySelector('#drawStarPools .draw-pool-section');
  if (!section) return currentStarPools();
  const starPools = emptyStarPools();
  for (const input of section.querySelectorAll('[data-pool-count]')) {
    const tier = input.dataset.poolTier;
    if (!starPools[tier]) continue;
    const type = input.dataset.poolType || 'general';
    const prize = poolPrize({
      type,
      targetId: input.dataset.poolTarget || '',
      targetName: input.dataset.poolName || '',
      amount: input.value,
    });
    if (prize) starPools[tier].push(prize);
  }
  return starPools;
}

function renderStarPools() {
  const box = document.getElementById('drawStarPools');
  if (!box || !poolLordChoices().length) return;
  const activeCount = document.activeElement && document.activeElement.dataset
    ? document.activeElement.dataset.poolCount
    : '';
  box.replaceChildren();
  const section = document.createElement('section');
  section.className = 'draw-pool-section';
  const title = document.createElement('h3');
  title.textContent = '卡池';
  const grid = document.createElement('div');
  grid.className = 'draw-pool-tiers';
  const pools = currentStarPools();
  const columns = [['star5', '一等好礼'], ['star4', '二等好礼'], ['star3', '三等好礼'], ['', '不进卡池']];
  for (const [value, label] of columns) {
    const column = document.createElement('div');
    column.className = 'draw-pool-tier';
    const head = document.createElement('div');
    head.className = 'draw-pool-tier-head';
    const heading = document.createElement('h4');
    heading.textContent = label;
    head.append(heading);
    if (value) {
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'btn ghost small draw-pool-add';
      add.textContent = '+';
      add.title = '增加奖池物品';
      add.addEventListener('click', () => {
        poolAddTier = poolAddTier === value ? '' : value;
        poolAddType = 'general';
        poolAddId = '';
        poolAddName = '';
        poolAddCount = '1';
        renderStarPools();
      });
      head.append(add);
    }
    const list = document.createElement('div');
    list.className = 'draw-pool-tier-list';
    if (value && poolAddTier === value) list.append(poolAddForm(value));
    if (value) {
      const entries = poolEntries(pools[value]);
      if (!entries.length) {
        const empty = document.createElement('p');
        empty.className = 'draw-pool-empty';
        empty.textContent = '还没有物品';
        list.append(empty);
      }
      for (const entry of entries) list.append(poolItemRow(value, entry));
    } else {
      const outside = poolLordChoices().filter((row) => !generalInPool(row.id));
      if (!outside.length) {
        const empty = document.createElement('p');
        empty.className = 'draw-pool-empty';
        empty.textContent = '都已进卡池';
        list.append(empty);
      }
      for (const general of outside) {
        const name = document.createElement('span');
        name.className = 'draw-pool-name';
        name.textContent = general.name;
        list.append(name);
      }
    }
    column.append(head, list);
    grid.append(column);
  }
  section.append(title, grid);
  box.append(section);
  if (activeCount) {
    const next = box.querySelector(`[data-pool-count="${CSS.escape(activeCount)}"]`);
    if (next) next.focus();
  }
}

function poolEntryLabel(entry) {
  const kind = POOL_REWARD_TYPES.find((row) => row.id === entry.type);
  const typeName = kind ? kind.label : entry.type;
  if (entry.type === 'general' || entry.type === 'token' || entry.type === 'skin' || entry.type === 'frame') {
    return `${typeName}·${entry.targetName || entry.targetId}`;
  }
  return typeName;
}

function poolItemRow(tier, entry) {
  const row = document.createElement('div');
  row.className = 'draw-pool-item';
  const name = document.createElement('span');
  name.className = 'draw-pool-name';
  name.textContent = poolEntryLabel(entry);
  const countLabel = document.createElement('label');
  countLabel.textContent = '数量';
  const count = document.createElement('input');
  count.type = 'number';
  count.min = '1';
  count.max = '999999';
  count.step = '1';
  count.value = String(entry.amount);
  count.dataset.poolCount = prizeKey(entry);
  count.dataset.poolTier = tier;
  count.dataset.poolType = entry.type;
  count.dataset.poolTarget = entry.targetId;
  count.dataset.poolName = entry.targetName;
  count.addEventListener('input', () => {
    const n = Math.round(Number(count.value));
    if (!Number.isFinite(n) || n < 1 || n > 999999) return;
    setPoolPrize(tier, entry, n);
    refreshPoolPreview();
  });
  countLabel.append(count);
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'btn ghost small';
  remove.textContent = '移出';
  remove.addEventListener('click', () => {
    setPoolPrize(tier, entry, 0);
    paintDrawRates();
  });
  row.append(name, countLabel, remove);
  return row;
}

function poolAddForm(tier) {
  const form = document.createElement('div');
  form.className = 'draw-pool-add-form';
  const typeLabel = document.createElement('label');
  typeLabel.textContent = '类型';
  const type = document.createElement('select');
  for (const kind of POOL_REWARD_TYPES) {
    const option = document.createElement('option');
    option.value = kind.id;
    option.textContent = kind.label;
    type.append(option);
  }
  type.value = POOL_REWARD_TYPES.some((kind) => kind.id === poolAddType) ? poolAddType : 'general';
  type.addEventListener('change', () => {
    poolAddType = type.value;
    poolAddId = '';
    poolAddName = '';
    renderStarPools();
  });
  typeLabel.append(type);
  form.append(typeLabel);
  const needsGeneral = poolAddType === 'general' || poolAddType === 'token';
  const needsName = poolAddType === 'skin' || poolAddType === 'frame';
  if (needsGeneral) {
    const targetLabel = document.createElement('label');
    targetLabel.textContent = '主公';
    const target = document.createElement('select');
    const available = poolLordChoices();
    const blank = document.createElement('option');
    blank.value = '';
    blank.textContent = available.length ? '选择主公' : '没有可加入的主公';
    target.append(blank);
    for (const general of available) {
      const option = document.createElement('option');
      option.value = general.id;
      option.textContent = general.name;
      target.append(option);
    }
    target.value = available.some((row) => row.id === poolAddId) ? poolAddId : '';
    target.addEventListener('change', () => { poolAddId = target.value; });
    targetLabel.append(target);
    form.append(targetLabel);
  }
  if (needsName) {
    const nameLabel = document.createElement('label');
    nameLabel.textContent = '名称';
    const name = document.createElement('input');
    name.type = 'text';
    name.maxLength = 24;
    name.value = poolAddName;
    name.placeholder = poolAddType === 'skin' ? '皮肤名称' : '头像框名称';
    name.addEventListener('input', () => { poolAddName = name.value.trim().slice(0, 24); });
    nameLabel.append(name);
    form.append(nameLabel);
  }
  const countLabel = document.createElement('label');
  countLabel.textContent = '数量';
  const count = document.createElement('input');
  count.type = 'number';
  count.min = '1';
  count.max = '999999';
  count.step = '1';
  count.value = poolAddCount;
  count.addEventListener('input', () => { poolAddCount = count.value; });
  countLabel.append(count);
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.className = 'btn primary small';
  ok.textContent = '加入';
  ok.addEventListener('click', () => {
    const n = Math.min(999999, Math.max(1, Math.round(Number(poolAddCount) || 1)));
    let prize = null;
    if (needsGeneral) {
      const general = poolLordChoices().find((row) => row.id === poolAddId);
      if (!general) return;
      const placed = prizeTier(poolAddType, general.id);
      if (placed && placed !== tier) {
        toast(`这名主公已经在${POOL_TIER_LABEL[placed] || '其他档位'}`);
        return;
      }
      const existing = poolEntries(currentStarPools()[tier]).find((row) => row.type === poolAddType && row.targetId === general.id);
      const amount = existing ? Math.min(999999, existing.amount + n) : n;
      prize = { type: poolAddType, targetId: general.id, targetName: existing ? existing.targetName : general.name, amount };
    } else if (needsName) {
      const targetName = poolAddName.trim().slice(0, 24);
      if (!targetName) return;
      prize = { type: poolAddType, targetId: targetName, targetName, amount: n };
    } else {
      prize = { type: poolAddType, targetId: '', targetName: '', amount: n };
    }
    setPoolPrize(tier, prize, prize.amount || n);
    poolAddTier = '';
    poolAddType = 'general';
    poolAddId = '';
    poolAddName = '';
    poolAddCount = '1';
    paintDrawRates();
  });
  form.append(countLabel, ok);
  return form;
}

function paintStarPools() {
  renderStarPools();
}

function renderStarterGeneral() {
  const select = document.getElementById('starterGeneral');
  if (!select || select.childElementCount) return;
  for (const row of starterGeneralOptions) {
    const option = document.createElement('option');
    option.value = row.id;
    option.textContent = row.rarityLabel ? `${row.name}（${row.rarityLabel}）` : row.name;
    select.append(option);
  }
  if (starterGeneralId) select.value = starterGeneralId;
  select.addEventListener('change', () => {
    starterGeneralId = select.value;
  });
}

async function loadDrawAdmin() {
  setDrawAdminTab(drawAdminTab);
  if (!drawLoaded) {
    const [data, starter, lords] = await Promise.all([api('/draw-rates'), api('/starter-general'), api('/lords')]);
    drawRates = data.rates;
    starterGeneralId = starter.id || '';
    starterGeneralOptions = Array.isArray(starter.generals) ? starter.generals : [];
    poolLordOptions = lordsFromCatalog(lords.lords);
    drawLoaded = true;
  } else {
    const lords = await api('/lords');
    poolLordOptions = lordsFromCatalog(lords.lords);
  }
  renderDrawInputs();
  renderStarterGeneral();
  renderStarPools();
  paintDrawRates();
  const status = document.getElementById('drawStatus');
  if (status) status.textContent = '权重已读取';
}

for (const btn of document.querySelectorAll('[data-draw-tab]')) {
  btn.addEventListener('click', () => setDrawAdminTab(btn.dataset.drawTab));
}

document.getElementById('drawPityMax')?.addEventListener('input', (event) => {
  if (!drawRates) return;
  drawRates.pityMax = event.target.value;
  paintDrawRates();
});

document.getElementById('drawPityStar4')?.addEventListener('input', (event) => {
  if (!drawRates) return;
  drawRates.pityStar4 = event.target.value;
  paintDrawRates();
});

document.getElementById('drawRateNote')?.addEventListener('input', (event) => {
  if (!drawRates) return;
  drawRates.rateNote = event.target.value;
});

for (const [key, id] of DRAW_STAR_FIELDS) {
  document.getElementById(id)?.addEventListener('input', (event) => {
    if (!drawRates) return;
    if (!drawRates.starRates) drawRates.starRates = { star5: 8, star4: 30, star3: 62 };
    drawRates.starRates[key] = event.target.value;
    paintDrawRates();
  });
}

for (const [id, key] of [['drawCostSingle', 'single'], ['drawCostFive', 'five']]) {
  document.getElementById(id)?.addEventListener('input', (event) => {
    if (!drawRates) return;
    if (!drawRates.costs) drawRates.costs = { single: 80, five: 390 };
    drawRates.costs[key] = event.target.value;
    paintDrawRates();
  });
}

document.getElementById('drawSaveBtn')?.addEventListener('click', async () => {
  try {
    const data = await api('/draw-rates', {
      method: 'PUT',
      body: JSON.stringify({ rates: collectDrawRates() }),
    });
    drawRates = data.rates;
    drawLoaded = true;
    const starter = document.getElementById('starterGeneral');
    if (starter && starter.value) {
      const saved = await api('/starter-general', {
        method: 'PUT',
        body: JSON.stringify({ id: starter.value }),
      });
      starterGeneralId = saved.id || starter.value;
    }
    paintDrawRates();
    toast('已保存抽卡设置');
  } catch (err) {
    toast(err.message, 'error');
  }
});

let achievementRows = [];
let achievementMeta = {
  conditions: [
    { id: 'troops', label: '拥有兵' },
    { id: 'capture', label: '攻下城市' },
    { id: 'cities', label: '拥有城市' },
    { id: 'vassals', label: '附庸势力' },
    { id: 'recruitNpc', label: '招募一个NPC' },
    { id: 'appointOfficial', label: '在城池任命一个官员' },
    { id: 'lordSkill', label: '使用一次主公技能' },
    { id: 'transport', label: '完成一次物资运输' },
    { id: 'buildWall', label: '修建城墙' },
    { id: 'scheme', label: '使用一次计谋' },
  ],
  rewards: [{ id: 'honor', label: '荣誉点' }],
};

function achievementField(label, node) {
  const wrap = document.createElement('label');
  wrap.append(document.createTextNode(label), node);
  return wrap;
}

function renderAchievementAdmin() {
  const list = document.getElementById('achievementAdminList');
  if (!list) return;
  list.replaceChildren();
  const ordered = achievementRows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => Number(b.row.condition === 'victory') - Number(a.row.condition === 'victory'));
  ordered.forEach(({ row, index }) => {
    const victory = row.condition === 'victory';
    const line = document.createElement('div');
    line.className = victory ? 'achievement-admin-row is-victory' : 'achievement-admin-row';
    const name = document.createElement('input');
    name.value = row.name || '';
    name.maxLength = 16;
    name.addEventListener('input', () => { row.name = name.value; });
    const condition = document.createElement('select');
    const conditions = victory
      ? [{ id: 'victory', label: '取得胜利' }]
      : achievementMeta.conditions;
    for (const item of conditions) {
      const option = document.createElement('option');
      option.value = item.id;
      option.textContent = item.label;
      condition.append(option);
    }
    condition.value = row.condition || 'troops';
    condition.disabled = victory;
    condition.title = victory ? '对局里的胜利目标，由最高级城池决定' : '';
    condition.addEventListener('change', () => { row.condition = condition.value; });
    const count = document.createElement('input');
    count.type = 'number';
    count.min = '1';
    count.max = '9999';
    count.value = String(row.count || 1);
    count.addEventListener('input', () => { row.count = count.value; });
    const reward = document.createElement('select');
    for (const item of achievementMeta.rewards) {
      const option = document.createElement('option');
      option.value = item.id;
      option.textContent = item.label;
      reward.append(option);
    }
    reward.value = row.rewardType || 'honor';
    reward.addEventListener('change', () => { row.rewardType = reward.value; });
    const amount = document.createElement('input');
    amount.type = 'number';
    amount.min = '1';
    amount.max = '9999';
    amount.value = String(row.rewardAmount || 1);
    amount.addEventListener('input', () => { row.rewardAmount = amount.value; });
    const pin = document.createElement('input');
    pin.type = 'checkbox';
    pin.checked = !!row.showCollapsed;
    pin.addEventListener('change', () => { row.showCollapsed = pin.checked; });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn ghost small';
    remove.textContent = '删除';
    remove.addEventListener('click', () => {
      achievementRows.splice(index, 1);
      renderAchievementAdmin();
    });
    const fields = [
      achievementField('目标名称', name),
      achievementField('目标条件', condition),
    ];
    if (!victory) {
      fields.push(
        achievementField('数量', count),
        achievementField('奖励类型', reward),
        achievementField('奖励数量', amount),
      );
    }
    fields.push(achievementField('折叠显示', pin));
    if (!victory) fields.push(remove);
    line.append(...fields);
    list.append(line);
  });
}

async function loadAchievementAdmin() {
  const status = document.getElementById('achievementStatus');
  try {
    const data = await api('/achievements');
    achievementRows = Array.isArray(data.achievements) ? data.achievements.map((row) => ({ ...row })) : [];
    if (Array.isArray(data.conditions) && data.conditions.length) achievementMeta.conditions = data.conditions;
    if (Array.isArray(data.rewards) && data.rewards.length) achievementMeta.rewards = data.rewards;
    renderAchievementAdmin();
    if (status) status.textContent = `已读取 ${achievementRows.length} 条目标`;
  } catch (err) {
    if (status) status.textContent = err.message || '读取失败';
  }
}

document.getElementById('achievementAddBtn')?.addEventListener('click', () => {
  achievementRows.push({ name: '', condition: 'troops', count: 1, rewardType: 'honor', rewardAmount: 1, showCollapsed: false });
  renderAchievementAdmin();
});

document.getElementById('achievementSaveBtn')?.addEventListener('click', async () => {
  const status = document.getElementById('achievementStatus');
  try {
    const data = await api('/achievements', {
      method: 'PUT',
      body: JSON.stringify({ achievements: achievementRows }),
    });
    achievementRows = Array.isArray(data.achievements) ? data.achievements.map((row) => ({ ...row })) : [];
    renderAchievementAdmin();
    if (status) status.textContent = `已保存 ${achievementRows.length} 条目标`;
    toast('已保存目标');
  } catch (err) {
    if (status) status.textContent = err.message || '保存失败';
    toast(err.message, 'error');
  }
});

document.getElementById('drawResetBtn')?.addEventListener('click', async () => {
  if (!window.confirm('恢复默认抽卡概率？当前权重会被覆盖。')) return;
  try {
    const data = await api('/draw-rates/reset', { method: 'POST', body: '{}' });
    drawRates = data.rates;
    drawLoaded = true;
    paintDrawRates();
    toast('已恢复默认抽卡概率');
  } catch (err) {
    toast(err.message, 'error');
  }
});
