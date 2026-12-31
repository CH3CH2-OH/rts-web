/**
 * 管理后台前端
 *   - 房间数据：轮询 /api/admin/state
 *   - 游戏规则：草稿保存 → 手动应用
 *   - 地图创建：六边形格子编辑器，涂抹地形后保存
 *
 * 与游戏前端完全分离：后台只访问 /api/admin/*，不连接游戏 WebSocket。
 */

import { hexEdgeNeighbor, hexMetrics, hexPath, strokeHexEdges, traceHex } from '../js/hex.js';
import { createRuleEditor } from '../js/ruleEditorCore.js';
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
import { markGuideTerms } from '../js/guideTerms.js';
import {
  guideAdminCatLabel,
  guideAdminEntryLabel,
  nextGuideCatIndexAfterRemove,
  reorderGuideAdminList,
  searchGuideAdmin,
} from '../js/guideAdminUi.js';
import {
  applyEditorMap,
  applyHiddenAssets,
  backgroundModeOfMap,
  cityLevels,
  clearMapStatus,
  createMapEditor,
  cropToContent,
  croppedMapPayload,
  drawMap,
  editor as mapEditorState,
  fitCanvas,
  loadHiddenAssets,
  loadMap,
  mapEditorHost,
  missingCoreError,
  refreshActiveAssetPalette,
  renderCities,
  renderMapList,
  renderMapMeta,
  showMapStatus,
} from '../js/mapEditorCore.js';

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

let ruleLockId = '';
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
  mapEditorHost.mapLockId = '';
  mapEditorHost.mapEditBlocked = true;
  showMapStatus(message, 'warn', true);
  toast(message, 'error');
}

function forceLeaveMapEdit(message) {
  const id = mapEditorHost.mapLockId;
  mapEditorHost.mapEditSession += 1;
  mapEditorHost.mapLockId = '';
  mapEditorHost.mapEditBlocked = true;
  mapEditorState.map = null;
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
  const mapId = mapEditorHost.mapLockId;
  const ruleId = ruleLockId;
  mapEditorHost.mapLockId = '';
  ruleLockId = '';
  if (mapId) releaseEditLockQuiet('map', mapId);
  if (ruleId) releaseEditLockQuiet('rule', ruleId);
}

function resumeEditLocks() {
  if (!adminAuthed || editPageHidden()) return;
  const epoch = editLockEpoch;
  if (activeView === 'maps' && mapEditorState.map && mapEditorState.map.id) {
    const id = mapEditorState.map.id;
    const wasBlocked = mapEditorHost.mapEditBlocked;
    acquireEditLock('map', id).then(() => {
      if (epoch !== editLockEpoch || editPageHidden() || !adminAuthed || activeView !== 'maps' || !mapEditorState.map || mapEditorState.map.id !== id) {
        releaseEditLockQuiet('map', id);
        return;
      }
      mapEditorHost.mapLockId = id;
      mapEditorHost.mapEditBlocked = false;
      if (wasBlocked) clearMapStatus();
    }).catch((err) => {
      if (err && err.code === 'edit-expired') return;
      if (epoch !== editLockEpoch || editPageHidden()) return;
      if (err && err.code === 'edit-lock') {
        loseMapLock(err.message);
        return;
      }
      if (!wasBlocked && activeView === 'maps' && mapEditorState.map && mapEditorState.map.id === id) mapEditorHost.mapLockId = id;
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
  if (activeView === 'maps' && mapEditorHost.mapLockId && !mapEditorHost.mapEditBlocked) {
    const id = mapEditorHost.mapLockId;
    acquireEditLock('map', id).then(() => {
      if (epoch !== editLockEpoch || editPageHidden() || !adminAuthed || activeView !== 'maps' || mapEditorHost.mapLockId !== id) releaseEditLockQuiet('map', id);
    }).catch((err) => {
      if (err && err.code === 'edit-expired') return;
      if (err && err.code === 'edit-lock' && mapEditorHost.mapLockId === id && epoch === editLockEpoch) loseMapLock(err.message);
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
  if (!mapEditorHost.mapEditBlocked) return false;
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
    opt.textContent = rule.name;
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
    option.textContent = rule.name;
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
  if (rankSettingMode || rankSettingsDirty) return;
  loadRankSettingSchemes(state);
  renderRankSettingScreen();
}

async function saveQueueSize(mode) {
  const ranked = mode === 'ranked';
  const input = el(ranked ? 'rankedQueueSize' : 'matchRoomCountInput');
  const status = el(ranked ? 'rankedQueueStatus' : 'serverRoomRuleStatus');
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
  fillServerRoomRuleSelect(el('playerRoomRuleSelect'), rules, settings.playerRoomRuleId || '');
  fillServerRoomRuleSelect(el('matchRoomRuleSelect'), rules, settings.matchRuleId || '');
  fillServerRoomRuleSelect(el('rankedRoomRuleSelect'), rules, settings.rankedRuleId || '');
  fillServerRoomRuleSelect(el('tutorialRuleSelect'), rules, settings.tutorialRuleId || '', tutorialRuleDirty);
  const roomMapValue = (select, saved) => (serverRoomRulesDirty && select ? select.value : saved);
  fillAdminMapSelect(el('playerRoomMapSelect'), state, roomMapValue(el('playerRoomMapSelect'), settings.playerRoomMapId || ''), '不指定默认地图');
  fillAdminMapSelect(el('matchRoomMapSelect'), state, roomMapValue(el('matchRoomMapSelect'), settings.matchMapId || ''));
  fillAdminMapSelect(el('rankedRoomMapSelect'), state, roomMapValue(el('rankedRoomMapSelect'), settings.rankedMapId || ''));
  fillAdminMapSelect(el('tutorialMapSelect'), state, el('tutorialMapSelect')?.value || settings.tutorialMapId || '');
  const fillCount = (id, value) => {
    const input = el(id);
    if (!input || serverRoomRulesDirty || document.activeElement === input) return;
    input.value = String(value);
  };
  fillCount('playerRoomCountInput', settings.playerRoomPlayerCount || 6);
  fillCount('matchRoomCountInput', settings.matchPlayerCount || 12);
  fillCount('rankedRoomCountInput', settings.rankedPlayerCount || 12);
}

let roomAdminTab = 'player';

function setRoomAdminTab(tab) {
  const next = tab === 'match' || tab === 'ranked' ? tab : 'player';
  roomAdminTab = next;
  for (const btn of document.querySelectorAll('#roomAdminTabs .admin-tab')) {
    btn.classList.toggle('active', btn.dataset.roomTab === next);
  }
  if (el('roomTabPlayer')) el('roomTabPlayer').hidden = next !== 'player';
  if (el('roomTabMatch')) el('roomTabMatch').hidden = next !== 'match';
  if (el('roomTabRanked')) el('roomTabRanked').hidden = next !== 'ranked';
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

function syncCreateRoomCapacity(map) {
  const input = refs.createRoomCapacityInput;
  if (!input) return;
  const max = Math.max(0, Math.min(12, Number(map && (map.levelOne ?? map.maxPlayers)) || 0));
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
    option.textContent = rule.name;
    refs.createRoomRuleSelect.append(option);
  }
  refs.createRoomRuleSelect.value = rules.some((rule) => rule.id === previousRule) ? previousRule : (rules[0] ? rules[0].id : '');
  fillAdminMapSelect(el('createRoomMapSelect'), state, el('createRoomMapSelect')?.value || '');
  syncCreateRoomCapacity(selectedAdminMap(state));
  return { ruleId: refs.createRoomRuleSelect.value };
}

function fillAdminMapSelect(select, state, wanted, emptyText = '请选择官方地图') {
  if (!select) return;
  const maps = stateMapEntries(state);
  const previous = wanted == null ? (select.value || '') : String(wanted || '');
  select.innerHTML = '';
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = emptyText;
  select.append(placeholder);
  for (const map of maps) {
    const option = document.createElement('option');
    option.value = map.id;
    option.textContent = mapBriefText(map);
    select.append(option);
  }
  select.value = maps.some((map) => map.id === previous) ? previous : '';
}

function selectedAdminMap(state) {
  const maps = stateMapEntries(state);
  const id = el('createRoomMapSelect')?.value || '';
  return maps.find((map) => map.id === id) || null;
}

function renderCreateRoomPreview(state) {
  if (!refs.createRoomPreview) return;
  const rules = Array.isArray(state.ruleSets) ? state.ruleSets : [];
  const rule = rules.find((item) => item.id === refs.createRoomRuleSelect?.value);
  const map = selectedAdminMap(state);
  refs.createRoomPreview.innerHTML = '';
  if (!rule) {
    refs.createRoomPreview.textContent = '先到「游戏规则」页保存一套规则。';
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
  const max = Math.max(0, Math.min(12, Number(map && map.levelOne) || 0));
  const seatText = max > 0
    ? `地图 ${map.levelOne} 座 1 级城，房间座位最多 ${max} 人`
    : '请选择有 1 级城的官方地图';
  detail.textContent = map
    ? `地图「${map.name}」 · ${seatText} · ${mode}：${modeText} · ${briefText}`
    : '请选择官方地图。';
  refs.createRoomPreview.append(title, detail);
}

let createRoomDraftId = '';

function openCreateRoom(options = {}) {
  if (!snapshot) return;
  const opts = typeof options === 'string' ? {} : options;
  const rules = Array.isArray(snapshot.ruleSets) ? snapshot.ruleSets : [];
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
  if (!el('createRoomMapSelect')?.value) {
    el('createRoomMapSelect')?.focus();
    return toast('请选择官方地图', 'error');
  }
  const editingId = createRoomDraftId;
  const mode = refs.createRoomModeSelect?.value === 'hegemony' ? 'hegemony' : 'endless';
  const data = await api(editingId ? `/room-drafts/${encodeURIComponent(editingId)}` : '/room-drafts', {
    method: editingId ? 'PUT' : 'POST',
    body: JSON.stringify({ name, rule, mode, mapId: el('createRoomMapSelect')?.value || '' }),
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
  if (!el('createRoomMapSelect')?.value) {
    el('createRoomMapSelect')?.focus();
    return toast('请选择官方地图', 'error');
  }
  const mode = refs.createRoomModeSelect?.value === 'hegemony' ? 'hegemony' : 'endless';
  const capacity = Math.round(Number(refs.createRoomCapacityInput?.value));
  if (!Number.isFinite(capacity) || capacity < 1 || capacity > 12) {
    refs.createRoomCapacityInput?.focus();
    return toast('房间座位需要填写 1–12 人', 'error');
  }
  const data = await api('/rooms', {
    method: 'POST',
    body: JSON.stringify({ name, rule, mode, capacity, mapId: el('createRoomMapSelect')?.value || '' }),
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
  const levels = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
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
  ruleLevelDraft = normalizeRuleLevelDraft(null, seeds);
  ruleMapCityCount = 0;
  if (refs.ruleCityLevelsStatus) {
    refs.ruleCityLevelsStatus.textContent = '按 1–10 级配置。开房时套到所选地图实际出现的等级。';
  }
  renderRuleCityLevels();
  renderRuleIncomeDecay();
}

function fillRuleMapConfig(state) {
  const roomConfig = state.roomConfig || {};
  const fixed = roomConfig.fixed && typeof roomConfig.fixed === 'object' ? roomConfig.fixed : {};
  if (fixed.neutralCity) {
    ruleNeutralCityDraft = normalizeNeutralCityDraft(fixed.neutralCity);
    renderRuleNeutralCity();
  }
  const decay = ruleDecayPercentOf(fixed);
  loadRuleCityLevels('', roomConfig.cityLevels || [], decay).catch((e) => {
    if (refs.ruleCityLevelsStatus) refs.ruleCityLevelsStatus.textContent = `读取城池等级失败：${e.message}`;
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

let workshopRuleViewer = null;

async function renderWorkshopRules() {
  const list = el('workshopRulesList');
  if (!list) return;
  const data = await api('/workshop-rules');
  const rules = Array.isArray(data.rules) ? data.rules : [];
  list.innerHTML = '';
  if (!rules.length) {
    const empty = document.createElement('div');
    empty.className = 'order-empty';
    empty.textContent = '还没有玩家保存的规则。';
    list.append(empty);
    return;
  }
  for (const rule of rules) {
    const card = document.createElement('div');
    card.className = 'rule-card';
    const name = document.createElement('strong');
    name.className = 'rule-card-name';
    name.textContent = rule.name || '未命名规则';
    const meta = document.createElement('p');
    meta.className = 'status-line';
    meta.textContent = `${rule.authorName || '未知作者'}${rule.listed ? ` · 已发布第 ${rule.latestVersion} 版` : ' · 未发布'}`;
    const view = document.createElement('button');
    view.className = 'btn warn small';
    view.type = 'button';
    view.textContent = '查看';
    view.addEventListener('click', () => {
      showWorkshopRuleView(rule.id).catch((err) => toast(err.message, 'error'));
    });
    card.append(name, meta, view);
    list.append(card);
  }
}

async function showWorkshopRuleView(id) {
  const data = await api(`/workshop-rules/${encodeURIComponent(id)}`);
  const mount = el('workshopRuleViewMount');
  if (!workshopRuleViewer) workshopRuleViewer = createRuleEditor({ root: mount, allowHiddenFromPlayers: false });
  await workshopRuleViewer.load(data.rule);
  workshopRuleViewer.setMode('view');
  if (el('workshopRuleViewTitle')) el('workshopRuleViewTitle').textContent = `查看玩家规则「${(data.rule && data.rule.name) || ''}」`;
  switchView('workshopRuleView');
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
    name.textContent = rule.hiddenFromPlayers ? `${rule.name}（内测可见）` : rule.name;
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
  if (refs.ruleHiddenFromPlayers) syncHiddenFromPlayersBtn();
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

function syncHiddenFromPlayersBtn() {
  const btn = refs.ruleHiddenFromPlayers;
  if (!btn) return;
  const on = btn.dataset.on === '1';
  btn.classList.toggle('is-on', on);
  btn.setAttribute('aria-checked', on ? 'true' : 'false');
}

function setHiddenFromPlayers(on) {
  const btn = refs.ruleHiddenFromPlayers;
  if (!btn) return;
  btn.dataset.on = on ? '1' : '0';
  syncHiddenFromPlayersBtn();
}

function exitRuleSetEdit() {
  releaseRuleLock();
  editingRuleId = null;
  ruleFormMode = 'create';
  if (refs.ruleSetNameInput) refs.ruleSetNameInput.value = '';
  setHiddenFromPlayers(false);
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
    setHiddenFromPlayers(rule.hiddenFromPlayers === true);
    fillRulesValues(fixed);
    renderRuleBuildings(rule.buildings && rule.buildings.length ? rule.buildings : (snapshot.buildingDefaults || []));
    loadRuleCityLevels('', rule.cityLevels || [], ruleDecayPercentOf(fixed))
      .then(() => applyRuleFormMode())
      .catch((e) => {
        if (refs.ruleCityLevelsStatus) refs.ruleCityLevelsStatus.textContent = `读取地图等级失败：${e.message}`;
      });
    renderMatchSettings(snapshot, rule.match || (snapshot && snapshot.matchSettings) || {});
  } else {
    editingRuleId = null;
    refs.ruleSetNameInput.value = '';
    setHiddenFromPlayers(false);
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
  // 标题栏与标签栏高度在表单回填后才稳定，布局、字体、下一帧各校正一次吸顶位置
  requestAnimationFrame(() => requestAnimationFrame(() => {
    syncRuleEditorSticky();
    window.dispatchEvent(new Event('resize'));
  }));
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
    cityLevels: readRuleCityLevels(),
    buildings: readRuleBuildings(),
    match: readMatchForm(),
    hiddenFromPlayers: refs.ruleHiddenFromPlayers ? refs.ruleHiddenFromPlayers.dataset.on === '1' : false,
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
      : `已保存规则「${name}」，各等级默认兵数、建筑一并写入；创建新房间时选择这套规则即可。`;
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
  const name = nextImportedRuleName(source.name);
  const saved = await api('/rule-sets', {
    method: 'POST',
    body: JSON.stringify({
      name,
      config: source.config,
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

function cityLevelBuildingDefs() {
  const source = (snapshot && (snapshot.buildings || snapshot.buildingDefaults)) || [];
  return source.filter((b) => b && b.id && b.enabled !== false);
}

/* 地图编辑器在 mapEditorCore.js */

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
  if (mapEditorState.map) renderMapMeta();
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

function playerBetaButton(player) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = player.betaAccess ? 'btn small' : 'btn danger small';
  button.textContent = player.betaAccess ? '关闭内测资格' : '开启内测资格';
  button.addEventListener('click', () => setPlayerBeta(player, !player.betaAccess));
  return button;
}

async function setPlayerBeta(player, betaAccess) {
  const text = betaAccess
    ? `给「${player.name}」开启内测资格？\n\n之后他作为房主时可以看到并改游戏规则，包括标记「对内测玩家可见」的规则。`
    : `关闭「${player.name}」的内测资格？\n\n之后他创建房间和房间设置里只能看到默认规则。`;
  if (!window.confirm(text) || playerAdminBusy) return;
  playerAdminBusy = true;
  try {
    const data = await api(`/players/${player.uid}/beta`, {
      method: 'POST',
      body: JSON.stringify({ betaAccess }),
    });
    playerAdminDetail = data.player;
    renderPlayerAdminDetail(data.player);
    const label = betaAccess ? '已开启内测资格' : '已关闭内测资格';
    playerAdminStatus(`${player.name} ${label}`, true);
    toast(`${player.name} ${label}`);
  } catch (err) {
    playerAdminStatus(err.message || '保存失败');
  } finally {
    playerAdminBusy = false;
  }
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
    playerProfileCell('内测资格', player.betaAccess ? '已开启' : '未开启'),
  );
  const actions = document.createElement('div');
  actions.className = 'player-profile-actions';
  actions.append(
    playerRestrictionButton(player, 'loginBanned', player.loginBanned ? '允许登录' : '禁止登录'),
    playerRestrictionButton(player, 'chatBanned', player.chatBanned ? '允许发言' : '禁止发言'),
    playerTutorialButton(player),
    playerBetaButton(player),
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
const BOT_ADMIN_TABS = [
  ['roster', '名单'],
  ['daily', '共用'],
  ['actions', '动作对照'],
];
const BOT_HELP = {
  page: '这一页配置之后入座的机器人。三个标签分开改名单、共用和动作说明。共用页同时改每天上限、计划层、主城破城和三档风格。改完要点保存。已经在打的局仍用入座时抄走的那一份。',
  save: '把名单、共用和风格写入后台。之后入座的机器人才会抄新配置。',
  reset: '恢复成只有默认方案，名单清空，权重回到默认。已经入座的机器人不受影响。',
  logToggle: '开启后把机器人每轮决策写入日志，供离线回放和复盘；关闭后不再落盘，已有日志保留。清理日志会删掉全部历史记录，不可恢复。',
  tabRoster: '决定开局补哪些机器人。第 1 个空位用第 1 条，最多 12 名。',
  tabDaily: '共用每天最多指令、计划层和三档风格默认值。',
  tabActions: '只说明现在会发哪些动作，不能在这里改机器人行为。',
  roster: '开局按空位顺序补人。名单缺项或没选风格时，这一名按求稳入座。',
  rosterName: '入座后显示的名字。空着就用机器人1、机器人2。最多 12 个字。',
  rosterStyle: '进取更容易出征，求稳更容易先补经济，结交更容易先处理外交。',
  rosterAdd: '在名单末尾加一名。最多 12 名。',
  rosterRemove: '去掉名单最后一名。',
  daily: '之后入座的机器人都用这一份每天上限、计划层和风格默认值。',
  maxActions: '出征、建造、招兵加在一起，同一天不超过这个数。范围 1 到 8，默认 3。',
  planSurviveFoodDays: '现存的粮养不到这么多天时，先保命再重算计划。默认 1。',
  planProbeTroops: '未知城第一次合计派出这么多兵。默认 3。',
  planProbeUnit: '未知城试探时优先使用的兵种。默认步兵。',
  planMinMarkets: '每日粮够了之后，已建成坊市少于此数就先盖坊市。默认 1。',
  planMinBarracks: '计划前几步做完后，主城步兵营少于此数且盖得起就补。默认 1。',
  planFieldKeep: '还要盖田时留下的兵。0 表示跟本局田地耗兵。默认 0。',
  planAllowChip: '已知城打不下但能削守军时，允许消耗进攻。默认开。',
  planSwitchHopeless: '当前城打不动时改去打别的邻城。默认开。',
  planWatchOtherBattles: '别人交战时，用看见的守军数更新情报。默认开。',
  planAbortMaxRatio: '自己交战时吃到本局最大伤害倍数就召回。默认开。',
  planAbortHopelessFight: '自己交战时既打不下也削不动就召回。默认开。',
  planExpeditionLine: '出征额外要求的兵力线；0 表示沿用旧门槛。默认 0。',
  planProbeStep: '未知情报试探失败后，每次在上次出兵基础上增加的固定兵数。默认 3。',
  planChipMinAttackerLeft: '磨血出兵时我方预计至少剩余的兵；0 表示不限制，沿用旧行为。默认 0。',
  planChipDefenderDrop: '磨血出兵时守军至少被削掉的数量；0 表示不限制。默认 0。',
  planRejectedTtlDays: '被拒攻城城的缓存过期天数；0 表示沿用旧的同事实内永久拉黑。默认 0。',
  planGarrisonRatioPct: '守城留兵占己方总兵数的百分比；0 表示沿用固定留兵（garrisonMin）。默认 0。',
  planFoodNetBuffer: '出征后按每日净粮收支留的安全垫天数；0 表示只按现存粮天数判断，沿用旧行为。默认 0。',
  planEnableSchemeIntel: '开启后对未知目标优先派情报计谋侦察，再决定出兵；0 关闭，仍靠出兵探路。默认 0。',
  planMaxProbeTimes: '同一座城连续试探达到这个次数后，不再派同等小股。默认 2。',
  planSwitchMargin: '邻城分数要高出当前焦点这么多，才改焦点。默认 8。',
  planMemoryDays: '外交记忆持续的天数。默认 6。',
  planMoodDays: '临场倾向持续的天数。默认 3。',
  styleAttack: '攻城、削守的倾向，0 到 100。',
  styleFarm: '补粮、补兵、运输的倾向，0 到 100。',
  styleAlly: '求盟、纳盟、回应结盟的倾向，0 到 100。',
  styleScheme: '计谋的倾向，0 到 100。',
  styleCaution: '谨慎程度，0 到 100。越高越少冒进。',
  weights: '决策模型机器人共用这一份。能做的目标里，取权重最高的一条。保命成立时先保命。',
  surviveWeight: '粮不够时这一支的分数。越高越先保命，默认 100。',
  surviveFoodDays: '现存的粮养不了这么多天时，保命才成立。默认 1。',
  stockpileWeight: '有空建筑位并且钱够盖时，这一支的分数就是这个权重。默认 40。',
  recruitWeight: '招兵能做时，和屯田、扩张一起比这个权重。默认 55。',
  recruitFoodDaysAfter: '招完兵后粮养不到这么多天，这一支就不招。默认 2。',
  expandWeight: '扩张条件够时，和屯田、招兵一起比这个权重。默认 70。',
  expandMinTroops: '可出征兵力低于这个数，扩张失败。默认 30。只在计划没有给出步骤时才用。',
  expandGarrisonMin: '出征后城里至少留这么多兵。默认 10。只在计划没有给出步骤时才用。',
  expandFoodDaysAfter: '留下守军后粮养不到这么多天，扩张失败。默认 2。',
  actions: '列出第一期已经会发的动作，以及还没接上的动作。已支持的才会在对局里发出。',
  action: {
    survive: '粮不够养计划里的保命天数时，取消持续招兵，召回在外的己方部队。已支持。',
    stockpile: '先按计划盖田，每日粮够了再按最少坊市补坊市。已支持。',
    recruit: '可出征兵力不够下一次试探或出征时招兵。已支持。',
    expand: '未知城按试探兵力和试探兵种出征。已探明后按推演决定打下或削弱。硬城可换邻城。已支持。',
    victory: '争霸局优先最高等级城。已支持。',
    seize: '城破后占领并留下守军，由共用层处理。已支持。',
    alliance: '邀请、回应结盟、申请内阁这些指令还没接上。',
    scheme: '放火、刺探、偷取、煽动、封锁这些计谋还没接上。',
    transport: '运资源和建立运输还没接上。',
    office: '任命官职还没接上。',
  },
  schemeList: '点一份方案开始编辑。名单和房间按编号选用，不按显示名称。',
  schemeName: '只改显示名称。编号不变，已经选用这份方案的房间不受影响。',
  schemeId: '房间规则和名单用这个编号选用方案。改名称不会换编号。',
  schemeCreate: '按默认方案复制出一份新方案。最多 24 份。先写新方案名称再点新建。',
  schemeDelete: '删掉当前这份方案。至少留一份。已经选它的房间，之后入座会改用默认方案。',
  schemeOutline: '点一个节点到右侧编辑。拖到别的节点上可调整位置。动作节点不能再挂子节点。',
  schemeNode: '编辑当前选中的节点。名称、类型、条件和指令都在这里改。',
  nodeTitle: '只影响树上显示的名字，不改变这个节点怎么走。',
  nodeType: '并行：下面几支各自尝试发指令。打分：条件成立的子节点里取分数最高的一条。顺序：从上到下，有一条条件不成立就整段停下。选择：从上到下，第一条能发出指令的就用。动作：发出一条指令。',
  nodeScore: '打分节点比较子节点时用这个分数，越大越优先。',
  nodeThreshold: '分数低于门槛时，这条不参加比较。空着表示不设门槛。',
  nodeWhen: '这些条件都成立，这个节点才会被考虑。没有条件就视为成立。',
  nodeCommand: '这个动作要发出的指令。选「不发指令」则这一步什么都不做。',
  nodeWhile: '指令发出后，这些条件仍成立就先保持，不重新挑选。',
  attackTarget: '这次攻打哪一座查询出来的城。出征兵力和出发城按当前局势计算。',
  attackUnit: '旧方案手填出兵时用的兵种。现在多数方案按查询自动算出征。',
  attackCount: '旧方案手填从主城出多少兵。现在多数方案按查询自动计算。',
  recruitUnit: '在主城招这种兵。弓兵和骑兵需要先盖对应兵营。',
  recruitQty: '这次招多少个。实际能不能招，还要看钱和粮。',
  vassalKind: '邀请对方做我的内阁，或申请做对方的内阁。对象是最后一座最高等级城的城主。',
  nodeAdd: '在当前节点下加一个动作子节点。动作节点不能再加子节点。',
  nodeDelete: '删掉当前节点。根节点不能删。',
  condAdd: '加一条判断。左边选看什么，中间选怎么比，右边填要比的值。',
  condRemove: '去掉这一条判断。',
  condFact: '这条判断看哪一项局势，例如粮天数、该不该扩张。',
  condOp: '怎么比较。有值表示这一项存在即可，不用填右边的值。',
  condValue: '要拿来比较的值。选了「有值」时不用填。',
};
const botAdmin = { schemes: [], commands: [], facts: [], schemeId: 'default', path: [], drag: null, weights: null, roster: [], actionTable: [], brainTab: 'roster', logEnabled: true, logBytes: 0 };

const BOT_WEIGHT_FIELDS = [
  { section: 'daily', key: 'maxActions', label: '每天最多指令', min: 1, max: 8, fallback: 3, help: 'maxActions' },
  { section: 'survive', key: 'weight', label: '保命权重', min: 0, max: 100, fallback: 100, help: 'surviveWeight' },
  { section: 'survive', key: 'foodDays', label: '粮不足天数', min: 0, max: 30, fallback: 1, help: 'surviveFoodDays' },
  { section: 'stockpile', key: 'weight', label: '屯田权重', min: 0, max: 100, fallback: 40, help: 'stockpileWeight' },
  { section: 'recruit', key: 'weight', label: '招兵权重', min: 0, max: 100, fallback: 55, help: 'recruitWeight' },
  { section: 'recruit', key: 'foodDaysAfter', label: '招完仍要养的天数', min: 0, max: 30, fallback: 2, help: 'recruitFoodDaysAfter' },
  { section: 'expand', key: 'weight', label: '扩张权重', min: 0, max: 100, fallback: 70, help: 'expandWeight' },
  { section: 'expand', key: 'minTroops', label: '最低出征兵力', min: 0, max: 99999, fallback: 30, help: 'expandMinTroops' },
  { section: 'expand', key: 'garrisonMin', label: '守军下限', min: 0, max: 99999, fallback: 10, help: 'expandGarrisonMin' },
  { section: 'expand', key: 'foodDaysAfter', label: '出征后仍要养的天数', min: 0, max: 30, fallback: 2, help: 'expandFoodDaysAfter' },
];

function botDefaultWeights() {
  return {
    daily: { maxActions: 3 },
    survive: { weight: 100, foodDays: 1 },
    stockpile: { weight: 40 },
    recruit: { weight: 55, foodDaysAfter: 2 },
    expand: { weight: 70, minTroops: 30, garrisonMin: 10, foodDaysAfter: 2 },
    plan: {
      surviveFoodDays: 1, probeTroops: 3, probeUnit: 'infantry',
      minMarkets: 1, minBarracks: 1, fieldKeep: 0,
      allowChip: 1, switchHopeless: 1, watchOtherBattles: 1,
      abortMaxRatio: 1, abortHopelessFight: 1,
      expeditionLine: 0, probeStep: 3, chipMinAttackerLeft: 0, chipDefenderDrop: 0, rejectedTtlDays: 0,
      garrisonRatioPct: 0, foodNetBuffer: 0, enableSchemeIntel: 0,
      maxProbeTimes: 2, switchMargin: 8, memoryDays: 6, moodDays: 3,
    },
    styles: {
      aggressive: { attack: 80, farm: 35, ally: 30, scheme: 45, caution: 25 },
      steady: { attack: 40, farm: 80, ally: 45, scheme: 35, caution: 75 },
      diplomatic: { attack: 45, farm: 50, ally: 85, scheme: 40, caution: 55 },
    },
    break: {
      threshold: 0, food: 40, money: 20, attack: 35, revenge: 25, raidRate: 15,
      ally: 40, caution: 20, cities: 25, hegemony: 20, oldTie: 15,
      moneyLine: 200, cityCap: 4,
    },
    late: { allowAlly: 1, allowSplit: 1, seekRate: 5 },
  };
}

const BOT_PLAN_FIELDS = [
  { key: 'surviveFoodDays', label: '保命粮不足天数', kind: 'number', min: 0, max: 30, fallback: 1, help: 'planSurviveFoodDays' },
  { key: 'probeTroops', label: '试探兵力', kind: 'number', min: 1, max: 99999, fallback: 3, help: 'planProbeTroops' },
  { key: 'probeUnit', label: '试探兵种', kind: 'unit', fallback: 'infantry', help: 'planProbeUnit' },
  { key: 'minMarkets', label: '最少坊市', kind: 'number', min: 0, max: 8, fallback: 1, help: 'planMinMarkets' },
  { key: 'minBarracks', label: '最少步兵营', kind: 'number', min: 0, max: 8, fallback: 1, help: 'planMinBarracks' },
  { key: 'fieldKeep', label: '盖田留兵', kind: 'number', min: 0, max: 99999, fallback: 0, help: 'planFieldKeep' },
  { key: 'allowChip', label: '打不下但能削守军时允许消耗进攻', kind: 'switch', fallback: 1, help: 'planAllowChip' },
  { key: 'switchHopeless', label: '硬城换邻城', kind: 'switch', fallback: 1, help: 'planSwitchHopeless' },
  { key: 'watchOtherBattles', label: '别人交战时更新守军', kind: 'switch', fallback: 1, help: 'planWatchOtherBattles' },
  { key: 'abortMaxRatio', label: '吃到最大倍数就召回', kind: 'switch', fallback: 1, help: 'planAbortMaxRatio' },
  { key: 'abortHopelessFight', label: '交战中打不下也削不动就召回', kind: 'switch', fallback: 1, help: 'planAbortHopelessFight' },
  { key: 'expeditionLine', label: '出征兵力线', kind: 'number', min: 0, max: 99999, fallback: 0, help: 'planExpeditionLine' },
  { key: 'probeStep', label: '试探加兵步长', kind: 'number', min: 1, max: 99999, fallback: 3, help: 'planProbeStep' },
  { key: 'chipMinAttackerLeft', label: '磨血最少剩余兵', kind: 'number', min: 0, max: 99999, fallback: 0, help: 'planChipMinAttackerLeft' },
  { key: 'chipDefenderDrop', label: '守军最少削损', kind: 'number', min: 0, max: 99999, fallback: 0, help: 'planChipDefenderDrop' },
  { key: 'rejectedTtlDays', label: '拒攻缓存过期天数', kind: 'number', min: 0, max: 30, fallback: 0, help: 'planRejectedTtlDays' },
  { key: 'garrisonRatioPct', label: '守城留兵占比', kind: 'number', min: 0, max: 90, fallback: 0, help: 'planGarrisonRatioPct' },
  { key: 'foodNetBuffer', label: '出征后净粮安全垫天数', kind: 'number', min: 0, max: 30, fallback: 0, help: 'planFoodNetBuffer' },
  { key: 'enableSchemeIntel', label: '情报计谋侦察未知目标', kind: 'switch', fallback: 0, help: 'planEnableSchemeIntel' },
  { key: 'maxProbeTimes', label: '连续试探上限', kind: 'number', min: 1, max: 8, fallback: 2, help: 'planMaxProbeTimes' },
  { key: 'switchMargin', label: '换向差额', kind: 'number', min: 0, max: 40, fallback: 8, help: 'planSwitchMargin' },
  { key: 'memoryDays', label: '记忆持续天数', kind: 'number', min: 1, max: 30, fallback: 6, help: 'planMemoryDays' },
  { key: 'moodDays', label: '临场持续天数', kind: 'number', min: 1, max: 10, fallback: 3, help: 'planMoodDays' },
];

const BOT_BREAK_FIELDS = [
  { key: 'threshold', label: '阈值', min: 0, max: 100, fallback: 0 },
  { key: 'food', label: '缺粮', min: 0, max: 100, fallback: 40 },
  { key: 'money', label: '缺钱', min: 0, max: 100, fallback: 20 },
  { key: 'attack', label: '进取', min: 0, max: 100, fallback: 35 },
  { key: 'revenge', label: '记仇', min: 0, max: 100, fallback: 25 },
  { key: 'raidRate', label: '劫掠比例', min: 0, max: 100, fallback: 15 },
  { key: 'ally', label: '结交', min: 0, max: 100, fallback: 40 },
  { key: 'caution', label: '谨慎', min: 0, max: 100, fallback: 20 },
  { key: 'cities', label: '对方城多', min: 0, max: 100, fallback: 25 },
  { key: 'hegemony', label: '争霸', min: 0, max: 100, fallback: 20 },
  { key: 'oldTie', label: '旧交', min: 0, max: 100, fallback: 15 },
  { key: 'moneyLine', label: '缺钱线', min: 0, max: 99999, fallback: 200 },
  { key: 'cityCap', label: '对方城数计入上限', min: 1, max: 12, fallback: 4 },
];

const BOT_STYLE_IDS = [
  ['aggressive', '进取'],
  ['steady', '求稳'],
  ['diplomatic', '结交'],
];
const BOT_STYLE_KEYS = [
  ['attack', '攻城', 'styleAttack'],
  ['farm', '经营', 'styleFarm'],
  ['ally', '结交', 'styleAlly'],
  ['scheme', '计谋', 'styleScheme'],
  ['caution', '谨慎', 'styleCaution'],
];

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
  if (!botAdmin.weights.plan || typeof botAdmin.weights.plan !== 'object') botAdmin.weights.plan = {};
  if (!botAdmin.weights.styles || typeof botAdmin.weights.styles !== 'object') {
    botAdmin.weights.styles = botDefaultWeights().styles;
  }
  for (const [id] of BOT_STYLE_IDS) {
    if (!botAdmin.weights.styles[id] || typeof botAdmin.weights.styles[id] !== 'object') {
      botAdmin.weights.styles[id] = { ...botDefaultWeights().styles[id] };
    }
    for (const [key] of BOT_STYLE_KEYS) {
      if (!Number.isFinite(Number(botAdmin.weights.styles[id][key]))) {
        botAdmin.weights.styles[id][key] = botDefaultWeights().styles[id][key];
      }
    }
  }
  for (const field of BOT_PLAN_FIELDS) {
    const value = botAdmin.weights.plan[field.key];
    if (field.kind === 'unit') {
      if (value !== 'infantry' && value !== 'archer' && value !== 'cavalry') botAdmin.weights.plan[field.key] = field.fallback;
    } else if (!Number.isFinite(Number(value))) {
      botAdmin.weights.plan[field.key] = field.fallback;
    } else {
      botAdmin.weights.plan[field.key] = Math.round(Number(value));
    }
  }
  if (!botAdmin.weights.break || typeof botAdmin.weights.break !== 'object') {
    botAdmin.weights.break = { ...botDefaultWeights().break };
  }
  for (const field of BOT_BREAK_FIELDS) {
    if (!Number.isFinite(Number(botAdmin.weights.break[field.key]))) {
      botAdmin.weights.break[field.key] = field.fallback;
    } else {
      botAdmin.weights.break[field.key] = Math.round(Number(botAdmin.weights.break[field.key]));
    }
  }
  if (!botAdmin.weights.late || typeof botAdmin.weights.late !== 'object') {
    botAdmin.weights.late = { ...botDefaultWeights().late };
  }
  if (botAdmin.weights.late.allowAlly !== 0 && botAdmin.weights.late.allowAlly !== 1) {
    botAdmin.weights.late.allowAlly = 1;
  }
  if (botAdmin.weights.late.allowSplit !== 0 && botAdmin.weights.late.allowSplit !== 1) {
    botAdmin.weights.late.allowSplit = 1;
  }
  const seekRate = Math.round(Number(botAdmin.weights.late.seekRate));
  botAdmin.weights.late.seekRate = Number.isFinite(seekRate) ? Math.max(0, Math.min(100, seekRate)) : 5;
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
    style: row && (row.style === 'aggressive' || row.style === 'diplomatic' || row.style === 'steady') ? row.style : 'steady',
  })) : [];
  botAdmin.logEnabled = data.logEnabled !== false;
  botAdmin.logBytes = Math.max(0, Math.floor(Number(data.logBytes) || 0));
  renderBotLogToggle();
  renderBotLogClear();
  botEnsureWeights();
  const wanted = schemeId || botAdmin.schemeId;
  botAdmin.schemeId = botAdmin.schemes.some((scheme) => scheme.id === wanted)
    ? wanted
    : (botAdmin.schemes[0] ? botAdmin.schemes[0].id : 'default');
  if (!botNodeAt(botAdmin.path)) botAdmin.path = [];
  renderBotAdmin();
}

function botHelpMark(text) {
  return helpMark(text, true);
}

function botTitleWithHelp(tag, text, help) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (help) node.append(botHelpMark(help));
  return node;
}

function botButtonWithHelp(button, help) {
  const wrap = document.createElement('span');
  wrap.className = 'bot-help-wrap';
  wrap.append(button, botHelpMark(help));
  return wrap;
}

function decorateBotPageHelp() {
  const view = el('view-bots');
  if (!view || view.dataset.helpReady === '1') return;
  view.dataset.helpReady = '1';
  const title = view.querySelector('.panel-head h2');
  if (title && !title.querySelector('.help-mark')) title.append(botHelpMark(BOT_HELP.page));
  const reset = el('botResetBtn');
  const save = el('botSaveBtn');
  if (reset && reset.parentElement && !reset.parentElement.classList.contains('bot-help-wrap')) {
    const wrap = document.createElement('span');
    wrap.className = 'bot-help-wrap';
    reset.replaceWith(wrap);
    wrap.append(reset, botHelpMark(BOT_HELP.reset));
  }
  if (save && save.parentElement && !save.parentElement.classList.contains('bot-help-wrap')) {
    const wrap = document.createElement('span');
    wrap.className = 'bot-help-wrap';
    save.replaceWith(wrap);
    wrap.append(save, botHelpMark(BOT_HELP.save));
  }
  const logToggle = el('botLogToggleBtn');
  const logWrap = logToggle && logToggle.closest('.bot-help-wrap');
  if (logWrap && !logWrap.querySelector('.help-mark')) {
    logWrap.append(botHelpMark(BOT_HELP.logToggle));
  }
}

function setBotBrainTab(tab) {
  botAdmin.brainTab = BOT_ADMIN_TABS.some(([value]) => value === tab) ? tab : 'roster';
  renderBotAdmin();
}

function renderBotBrainTabs() {
  const tabs = document.createElement('div');
  tabs.className = 'admin-tabs';
  tabs.id = 'botBrainTabs';
  const tabHelp = {
    roster: BOT_HELP.tabRoster,
    daily: BOT_HELP.tabDaily,
    actions: BOT_HELP.tabActions,
  };
  for (const [value, label] of BOT_ADMIN_TABS) {
    const wrap = document.createElement('span');
    wrap.className = 'bot-tab-wrap';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `admin-tab${botAdmin.brainTab === value ? ' active' : ''}`;
    button.dataset.botTab = value;
    button.textContent = label;
    button.addEventListener('click', () => setBotBrainTab(value));
    wrap.append(button, botHelpMark(tabHelp[value]));
    tabs.append(wrap);
  }
  return tabs;
}

function renderBotAdmin() {
  const root = el('botTree');
  if (!root) return;
  root.replaceChildren();
  const rosterPane = renderBotRosterPanel();
  rosterPane.hidden = botAdmin.brainTab !== 'roster';
  const dailyPane = renderBotDailyPanel();
  dailyPane.hidden = botAdmin.brainTab !== 'daily';
  const actionPane = renderBotActionTable();
  actionPane.hidden = botAdmin.brainTab !== 'actions';
  root.append(
    renderBotBrainTabs(),
    rosterPane,
    dailyPane,
    actionPane,
  );
}

function renderBotRosterPanel() {
  const panel = document.createElement('section');
  panel.className = 'bot-column bot-roster-panel';
  const title = botTitleWithHelp('h3', '名单', BOT_HELP.roster);
  const hint = document.createElement('p');
  hint.className = 'hint';
  hint.textContent = '开局按空位顺序补人。第 1 个空位用第 1 条。最多 12 名。没选风格时按求稳。';
  panel.append(title, hint);
  const table = document.createElement('div');
  table.className = 'bot-roster-table';
  const head = document.createElement('div');
  head.className = 'bot-roster-row bot-roster-head';
  head.append(
    botTitleWithHelp('span', '名字', BOT_HELP.rosterName),
    botTitleWithHelp('span', '风格', BOT_HELP.rosterStyle),
  );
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
    const style = document.createElement('select');
    for (const [value, label] of BOT_STYLE_IDS) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      style.append(option);
    }
    style.value = row.style === 'aggressive' || row.style === 'diplomatic' ? row.style : 'steady';
    style.addEventListener('change', () => {
      row.style = style.value;
      botMarkDirty();
    });
    line.append(name, style);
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
    botAdmin.roster.push({ name: '', style: 'steady' });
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
  actions.append(botButtonWithHelp(add, BOT_HELP.rosterAdd), botButtonWithHelp(remove, BOT_HELP.rosterRemove));
  panel.append(actions);
  return panel;
}

function renderBotActionTable() {
  const panel = document.createElement('section');
  panel.className = 'bot-column bot-action-panel';
  const title = botTitleWithHelp('h3', '动作对照', BOT_HELP.actions);
  const hint = document.createElement('p');
  hint.className = 'hint';
  hint.textContent = '计划层现在会做的动作，和指令表里还没接上的动作。';
  panel.append(title, hint);
  const table = document.createElement('div');
  table.className = 'bot-action-table';
  for (const row of botAdmin.actionTable) {
    const line = document.createElement('div');
    line.className = 'bot-action-row';
    const name = document.createElement('strong');
    name.append(row.title || row.id);
    if (BOT_HELP.action[row.id]) name.append(botHelpMark(BOT_HELP.action[row.id]));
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

function renderBotWeightField(field) {
  const weights = botEnsureWeights();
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
  return botLabeled(field.label, input, BOT_HELP[field.help]);
}

function renderBotDailyPanel() {
  const panel = document.createElement('section');
  panel.className = 'bot-column bot-daily-panel';
  const title = botTitleWithHelp('h3', '共用', BOT_HELP.daily);
  const hint = document.createElement('p');
  hint.className = 'hint';
  hint.textContent = '之后入座的机器人都用这个每天最多指令、计划层、主城破城、结盟开关和三档风格。';
  panel.append(title, hint);
  const fields = document.createElement('div');
  fields.className = 'bot-fields bot-weight-fields';
  const daily = BOT_WEIGHT_FIELDS.find((field) => field.section === 'daily' && field.key === 'maxActions');
  if (daily) fields.append(renderBotWeightField(daily));
  const weights = botEnsureWeights();
  for (const field of BOT_PLAN_FIELDS) fields.append(renderBotPlanField(field, weights));
  panel.append(fields);
  panel.append(renderBotLateFields(weights));
  panel.append(renderBotBreakFields(weights));
  panel.append(renderBotSeekRateField(weights));
  panel.append(renderBotStyleDefaults(weights));
  return panel;
}

function renderBotSeekRateField(weights) {
  const wrap = document.createElement('div');
  wrap.className = 'bot-style-defaults';
  const title = document.createElement('h4');
  title.textContent = '决策模型';
  wrap.append(title);
  const input = document.createElement('input');
  input.type = 'number';
  input.min = '0';
  input.max = '100';
  input.step = '1';
  input.value = String(weights.late.seekRate);
  input.addEventListener('change', () => {
    const value = Math.round(Number(input.value));
    weights.late.seekRate = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 5;
    input.value = String(weights.late.seekRate);
    botMarkDirty();
  });
  wrap.append(botLabeled('未结盟时寻求结盟概率', input));
  return wrap;
}

function renderBotLateFields(weights) {
  const wrap = document.createElement('div');
  wrap.className = 'bot-style-defaults';
  const title = document.createElement('h4');
  title.textContent = '结盟';
  wrap.append(title);
  const block = document.createElement('div');
  block.className = 'bot-fields bot-weight-fields';
  const fields = [
    ['allowAlly', '可结盟'],
    ['allowSplit', '可分工'],
  ];
  for (const [key, label] of fields) {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = Number(weights.late[key]) !== 0;
    input.addEventListener('change', () => {
      weights.late[key] = input.checked ? 1 : 0;
      botMarkDirty();
    });
    block.append(botLabeled(label, input));
  }
  wrap.append(block);
  return wrap;
}

function renderBotBreakFields(weights) {
  const wrap = document.createElement('div');
  wrap.className = 'bot-style-defaults';
  const title = document.createElement('h4');
  title.textContent = '主城破城';
  wrap.append(title);
  const block = document.createElement('div');
  block.className = 'bot-fields bot-weight-fields';
  for (const field of BOT_BREAK_FIELDS) {
    const input = document.createElement('input');
    input.type = 'number';
    input.min = String(field.min);
    input.max = String(field.max);
    input.step = '1';
    input.value = String(weights.break[field.key]);
    input.addEventListener('input', () => {
      weights.break[field.key] = Math.round(Number(input.value));
      botMarkDirty();
    });
    block.append(botLabeled(field.label, input));
  }
  wrap.append(block);
  return wrap;
}

function renderBotStyleDefaults(weights) {
  const wrap = document.createElement('div');
  wrap.className = 'bot-style-defaults';
  const title = document.createElement('h4');
  title.textContent = '三档风格默认值';
  wrap.append(title);
  for (const [id, label] of BOT_STYLE_IDS) {
    const block = document.createElement('div');
    block.className = 'bot-fields bot-weight-fields';
    const heading = document.createElement('p');
    heading.className = 'hint';
    heading.textContent = label;
    block.append(heading);
    for (const [key, fieldLabel, help] of BOT_STYLE_KEYS) {
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '0';
      input.max = '100';
      input.step = '1';
      input.value = String(weights.styles[id][key]);
      input.addEventListener('input', () => {
        weights.styles[id][key] = Math.round(Number(input.value));
        botMarkDirty();
      });
      block.append(botLabeled(fieldLabel, input, BOT_HELP[help]));
    }
    wrap.append(block);
  }
  return wrap;
}

function renderBotPlanField(field, weights) {
  if (field.kind === 'unit') {
    const select = botChoiceSelect(BOT_UNIT_LABEL, weights.plan[field.key] || field.fallback);
    select.addEventListener('change', () => {
      weights.plan[field.key] = select.value;
      botMarkDirty();
    });
    return botLabeled(field.label, select, BOT_HELP[field.help]);
  }
  if (field.kind === 'switch') {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = Number(weights.plan[field.key]) !== 0;
    input.addEventListener('change', () => {
      weights.plan[field.key] = input.checked ? 1 : 0;
      botMarkDirty();
    });
    return botLabeled(field.label, input, BOT_HELP[field.help]);
  }
  const input = document.createElement('input');
  input.type = 'number';
  input.min = String(field.min);
  input.max = String(field.max);
  input.step = '1';
  input.value = String(weights.plan[field.key]);
  input.addEventListener('input', () => {
    weights.plan[field.key] = Math.round(Number(input.value));
    botMarkDirty();
  });
  return botLabeled(field.label, input, BOT_HELP[field.help]);
}

function renderBotWeightsPanel() {
  const panel = document.createElement('section');
  panel.className = 'bot-column bot-weights-panel';
  const title = botTitleWithHelp('h3', '决策模型', BOT_HELP.weights);
  const hint = document.createElement('p');
  hint.className = 'hint';
  hint.textContent = '决策模型机器人共用这一份。方案模型的节点不在这里改。';
  panel.append(title, hint);
  const fields = document.createElement('div');
  fields.className = 'bot-fields bot-weight-fields';
  for (const field of BOT_WEIGHT_FIELDS) {
    if (field.section === 'daily' && field.key === 'maxActions') continue;
    fields.append(renderBotWeightField(field));
  }
  panel.append(fields);
  return panel;
}

function renderBotSchemeColumn() {
  const column = document.createElement('section');
  column.className = 'bot-column';
  const title = botTitleWithHelp('h3', '方案', BOT_HELP.schemeList);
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
    const input = document.createElement('input');
    input.value = scheme.name || '';
    input.maxLength = 24;
    input.addEventListener('input', () => {
      scheme.name = input.value;
      const row = column.querySelector('.bot-scheme-row.selected');
      if (row) row.textContent = input.value || scheme.id;
      botMarkDirty();
    });
    column.append(botLabeled('方案名称', input, BOT_HELP.schemeName));
    const idLine = document.createElement('p');
    idLine.className = 'hint';
    idLine.append(`编号 ${scheme.id}。房间按这个编号选用，改名称不会换编号。`, botHelpMark(BOT_HELP.schemeId));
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
  create.append(createInput, botButtonWithHelp(createBtn, BOT_HELP.schemeCreate));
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
  column.append(botButtonWithHelp(remove, BOT_HELP.schemeDelete));
  return column;
}

function renderBotOutline() {
  const column = document.createElement('section');
  column.className = 'bot-column';
  const title = botTitleWithHelp('h3', '行为树', BOT_HELP.schemeOutline);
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
  const heading = botTitleWithHelp('h3', '节点', BOT_HELP.schemeNode);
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
  }, BOT_HELP.nodeTitle));
  const typeLabel = document.createElement('label');
  const typeCaption = document.createElement('span');
  typeCaption.className = 'bot-label-row';
  typeCaption.append('类型', botHelpMark(BOT_HELP.nodeType));
  typeLabel.append(typeCaption);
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
    actions.append(botButtonWithHelp(add, BOT_HELP.nodeAdd));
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
    actions.append(botButtonWithHelp(remove, BOT_HELP.nodeDelete));
  }
  column.append(actions);
  return column;
}

function botTextField(labelText, value, onInput, help) {
  const input = document.createElement('input');
  input.value = value;
  input.addEventListener('input', () => onInput(input.value));
  return botLabeled(labelText, input, help);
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
  }, BOT_HELP.nodeScore));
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
  }, BOT_HELP.nodeThreshold));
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
  const heading = botTitleWithHelp('strong', title, key === 'while' ? BOT_HELP.nodeWhile : BOT_HELP.nodeWhen);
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
  wrap.append(botButtonWithHelp(add, BOT_HELP.condAdd));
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
  row.append(fact, botHelpMark(BOT_HELP.condFact), op, botHelpMark(BOT_HELP.condOp), value, botHelpMark(BOT_HELP.condValue), botButtonWithHelp(remove, BOT_HELP.condRemove));
  return row;
}

function botCommandField(node) {
  const label = document.createElement('label');
  const caption = document.createElement('span');
  caption.className = 'bot-label-row';
  caption.append('指令', botHelpMark(BOT_HELP.nodeCommand));
  label.append(caption);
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
  wrap.append(botLabeled('打哪座城', targetSelect, BOT_HELP.attackTarget));
  if (querySources) {
    const note = document.createElement('p');
    note.className = 'hint';
    note.textContent = '出征兵力和出发城按当前查询计算，可从多座城一起出。';
    wrap.append(note);
  } else {
    wrap.append(botLabeled('兵种', unitSelect, BOT_HELP.attackUnit), botLabeled('从主城出兵', count, BOT_HELP.attackCount));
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
  wrap.append(botLabeled('怎么做', kind, BOT_HELP.vassalKind), who);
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
  wrap.append(where, botLabeled('兵种', unit, BOT_HELP.recruitUnit), botLabeled('数量', count, BOT_HELP.recruitQty));
  return wrap;
}

function botLabeled(text, field, help) {
  const label = document.createElement('label');
  const caption = document.createElement('span');
  caption.className = 'bot-label-row';
  caption.append(text);
  if (help) caption.append(botHelpMark(help));
  label.append(caption, field);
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
    botStatus('已保存。之后入座的机器人按名单抄走名字和模型。', true);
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

function renderBotLogToggle() {
  const btn = el('botLogToggleBtn');
  if (!btn) return;
  const on = botAdmin.logEnabled;
  btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  btn.textContent = on ? '机器人日志：已开启' : '机器人日志：已关闭';
}

function formatBotLogSize(bytes) {
  const n = Math.max(0, Math.floor(Number(bytes) || 0));
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function renderBotLogClear() {
  const btn = el('botLogClearBtn');
  if (!btn) return;
  btn.textContent = `清理日志（${formatBotLogSize(botAdmin.logBytes)}）`;
}

async function toggleBotLog() {
  const enabled = !botAdmin.logEnabled;
  try {
    const data = await api('/bots/log-toggle', { method: 'POST', body: JSON.stringify({ enabled }) });
    botApplyLoaded(data, botAdmin.schemeId);
    botStatus(enabled ? '机器人日志已开启。' : '机器人日志已关闭，不再落盘。', true);
    toast(enabled ? '机器人日志已开启' : '机器人日志已关闭');
  } catch (err) {
    renderBotLogToggle();
    botStatus(err.message || '设置失败');
    toast(err.message || '设置失败', 'error');
  }
}

async function clearBotLogs() {
  if (!window.confirm('确定清空全部机器人决策日志？此操作不可恢复。')) return;
  try {
    const data = await api('/bots/logs/clear', { method: 'POST', body: '{}' });
    botAdmin.logBytes = Math.max(0, Math.floor(Number(data.logBytes) || 0));
    renderBotLogClear();
    botStatus(`已清空 ${data.removed || 0} 个日志文件。`, true);
    toast('机器人日志已清空');
  } catch (err) {
    botStatus(err.message || '清理失败');
    toast(err.message || '清理失败', 'error');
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
    const id = mapEditorHost.mapLockId;
    mapEditorHost.mapLockId = '';
    mapEditorHost.mapEditBlocked = false;
    if (id) releaseEditLockQuiet('map', id);
  }
  if (previousView === 'ruleEdit' && view !== 'ruleEdit') releaseRuleLock();
  const railView = view === 'roomDetail' || view === 'roomAnalytics' || view === 'createRoom'
    ? 'rooms'
    : view === 'ruleEdit' || view === 'workshopRuleView'
      ? 'rules'
      : view;
  for (const btn of document.querySelectorAll('.rail-btn')) {
    btn.classList.toggle('active', btn.dataset.view === railView);
  }
  for (const v of ['rooms', 'roomDetail', 'roomAnalytics', 'createRoom', 'rules', 'ruleEdit', 'workshopRuleView', 'maps', 'orders', 'shop', 'hallMall', 'npcs', 'bots', 'draws', 'achievements', 'rankedQueue', 'tutorial', 'guideConfig', 'version', 'players', 'admins', 'oauth']) {
    el(`view-${v}`).hidden = v !== view;
  }
  if (view === 'rooms' && snapshot) {
    setRoomAdminTab(roomAdminTab);
    renderRooms(snapshot);
  }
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
  if (view === 'rules' && snapshot) {
    renderRuleSets(snapshot);
    renderWorkshopRules().catch((err) => toast(err.message, 'error'));
  }
  if (view === 'maps') {
    if (!mapEditorState.map && snapshot && snapshot.maps.length) {
      loadMap(snapshot.maps[0].id).catch((err) => {
        if (err && err.code === 'edit-expired') return;
        showMapStatus(err.message, 'warn', err.code === 'edit-lock');
        toast(err.message, 'error');
      });
    } else {
      if (mapEditorState.map) {
        const id = mapEditorState.map.id;
        acquireEditLock('map', id).then(() => {
          if (activeView !== 'maps' || !mapEditorState.map || mapEditorState.map.id !== id) {
            releaseEditLockQuiet('map', id);
            return;
          }
          mapEditorHost.mapLockId = id;
          mapEditorHost.mapEditBlocked = false;
        }).catch((err) => {
          if (err && err.code === 'edit-expired') return;
          if (err && err.code === 'edit-lock') {
            mapEditorHost.mapLockId = '';
            mapEditorHost.mapEditBlocked = true;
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
  if (view === 'guideConfig') loadGuideConfigAdmin();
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
for (const id of ['playerRoomRuleSelect', 'matchRoomRuleSelect', 'rankedRoomRuleSelect', 'playerRoomMapSelect', 'matchRoomMapSelect', 'rankedRoomMapSelect', 'playerRoomCountInput', 'matchRoomCountInput', 'rankedRoomCountInput']) {
  if (!el(id)) continue;
  el(id).addEventListener('change', () => { serverRoomRulesDirty = true; });
  el(id).addEventListener('input', () => { serverRoomRulesDirty = true; });
}
for (const btn of document.querySelectorAll('#roomAdminTabs .admin-tab')) {
  btn.addEventListener('click', () => setRoomAdminTab(btn.dataset.roomTab));
}
if (el('tutorialRuleSelect')) {
  el('tutorialRuleSelect').addEventListener('change', () => { tutorialRuleDirty = true; });
}
if (el('saveClientVersionBtn')) {
  el('saveClientVersionBtn').addEventListener('click', () => saveClientVersion());
}
if (el('botSaveBtn')) el('botSaveBtn').addEventListener('click', () => saveBotAdmin());
if (el('botResetBtn')) el('botResetBtn').addEventListener('click', () => resetBotAdmin());
if (el('botLogToggleBtn')) el('botLogToggleBtn').addEventListener('click', toggleBotLog);
if (el('botLogClearBtn')) el('botLogClearBtn').addEventListener('click', clearBotLogs);
decorateBotPageHelp();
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
          mapId: el('tutorialMapSelect') ? el('tutorialMapSelect').value : '',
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
      const data = await api('/match-room-rules', {
        method: 'PUT',
        body: JSON.stringify({
          playerRoomRuleId: el('playerRoomRuleSelect') ? el('playerRoomRuleSelect').value : '',
          playerRoomMapId: el('playerRoomMapSelect') ? el('playerRoomMapSelect').value : '',
          playerRoomPlayerCount: Number(el('playerRoomCountInput') && el('playerRoomCountInput').value) || 6,
          matchRuleId: el('matchRoomRuleSelect') ? el('matchRoomRuleSelect').value : '',
          rankedRuleId: el('rankedRoomRuleSelect') ? el('rankedRoomRuleSelect').value : '',
          matchMapId: el('matchRoomMapSelect') ? el('matchRoomMapSelect').value : '',
          rankedMapId: el('rankedRoomMapSelect') ? el('rankedRoomMapSelect').value : '',
          matchPlayerCount: Number(el('matchRoomCountInput') && el('matchRoomCountInput').value) || 12,
          rankedPlayerCount: Number(el('rankedRoomCountInput') && el('rankedRoomCountInput').value) || 12,
        }),
      });
      snapshot = data;
      serverRoomRulesDirty = false;
      renderServerRoomRules(data);
      if (status) {
        status.className = 'status-line ok';
        status.textContent = '已保存。自建、匹配、排位之后使用这里的默认规则、地图和人数。';
      }
      toast('已保存默认开房设置');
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
      syncCreateRoomCapacity(selectedAdminMap(snapshot));
      renderCreateRoomPreview(snapshot);
    }
  });
}
if (refs.createRoomModeSelect) {
  refs.createRoomModeSelect.addEventListener('change', () => {
    if (snapshot) renderCreateRoomPreview(snapshot);
  });
}
if (el('createRoomMapSelect')) {
  el('createRoomMapSelect').addEventListener('change', () => {
    if (!snapshot) return;
    syncCreateRoomCapacity(selectedAdminMap(snapshot));
    renderCreateRoomPreview(snapshot);
  });
}
if (el('saveRankedQueueBtn')) {
  el('saveRankedQueueBtn').addEventListener('click', () => saveQueueSize('ranked'));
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
if (refs.ruleHiddenFromPlayers) {
  refs.ruleHiddenFromPlayers.addEventListener('click', () => {
    setHiddenFromPlayers(refs.ruleHiddenFromPlayers.dataset.on !== '1');
  });
}
if (el('workshopRuleBackBtn')) {
  el('workshopRuleBackBtn').addEventListener('click', () => switchView('rules'));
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
  // 标签栏是 sticky 吸顶元素：自身停在 top 位置后往下占满自身高度。
  // top 只给标题栏留出高度，不再叠加标签栏自身高度；标签栏底边由正常文档流紧贴表单内容顶部，
  // 吸顶后表单首行不会被标签栏压住。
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
// 进入规则编辑页时标题栏（含规则名称一行）才从 hidden 变为可见，高度此时才稳定；
// 首次计算可能读到 0，待布局与字体加载完成后再校正一次，避免条目栏定位偏高遮挡内容。
requestAnimationFrame(() => requestAnimationFrame(syncRuleEditorSticky));
window.addEventListener('load', syncRuleEditorSticky);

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
/* 地图编辑器事件在 mapEditorCore.js */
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
    if (snapshot && snapshot.maps.length && !mapEditorState.map) loadMap(snapshot.maps[0].id);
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


createMapEditor({
  allowAssetAdmin: true,
  allowBackground: true,
  toast,
  toastUnlessEditExpired,
  api,
  getSnapshot: () => snapshot,
  refresh,
  applySnapshot,
  mapEditDenied,
  acquireEditLock,
  releaseEditLockQuiet,
  getActiveView: () => activeView,
});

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

let guideCatalog = [];
let guideTerms = {};
let guideAdminTab = 'entries';
let guideAdminCatId = '';
let guideAdminOpenEntries = new Set();
let guideAdminQuery = '';

function guideField(label, control) {
  const wrap = document.createElement('label');
  wrap.append(label, control);
  return wrap;
}

function paintGuideAdminPreview(root, body) {
  if (!root) return;
  root.replaceChildren();
  const parts = markGuideTerms(body, guideTerms);
  const hits = [];
  for (const part of parts) {
    if (!part.term) {
      root.append(document.createTextNode(part.text));
      continue;
    }
    const mark = document.createElement('span');
    mark.className = 'guide-admin-term-mark';
    mark.textContent = part.text;
    mark.title = guideTerms[part.term] || '';
    root.append(mark);
    if (!hits.includes(part.term)) hits.push(part.term);
  }
  return hits;
}

function currentGuideAdminCategory() {
  if (!guideCatalog.length) {
    guideAdminCatId = '';
    return null;
  }
  const found = guideCatalog.find((category) => category.id === guideAdminCatId);
  if (found) return found;
  guideAdminCatId = guideCatalog[0].id;
  return guideCatalog[0];
}

function guideAdminEntryKey(categoryId, entryId) {
  return `${categoryId}:${entryId}`;
}

function resetGuideAdminUiState() {
  guideAdminOpenEntries = new Set();
  guideAdminQuery = '';
  const search = document.getElementById('guideAdminSearch');
  if (search) search.value = '';
}

let guideAdminDrag = null;
let guideAdminSuppressClick = false;

function bindGuideAdminDrag(el, { list, index, kind }) {
  el.draggable = true;
  el.addEventListener('dragstart', (event) => {
    guideAdminDrag = { kind, index };
    guideAdminSuppressClick = true;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', `${kind}:${index}`);
    el.classList.add('is-dragging');
  });
  el.addEventListener('dragend', () => {
    guideAdminDrag = null;
    el.classList.remove('is-dragging');
    setTimeout(() => { guideAdminSuppressClick = false; }, 0);
  });
  el.addEventListener('dragover', (event) => {
    if (!guideAdminDrag || guideAdminDrag.kind !== kind) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  });
  el.addEventListener('drop', (event) => {
    if (!guideAdminDrag || guideAdminDrag.kind !== kind) return;
    event.preventDefault();
    const from = guideAdminDrag.index;
    guideAdminDrag = null;
    if (!reorderGuideAdminList(list, from, index)) return;
    renderGuideAdmin();
  });
}

function setGuideAdminTab(tab) {
  guideAdminTab = tab === 'terms' ? 'terms' : 'entries';
  for (const btn of document.querySelectorAll('#guideConfigTabs .admin-tab')) {
    btn.classList.toggle('active', btn.dataset.guideTab === guideAdminTab);
  }
  const entries = document.getElementById('guideEntriesPane');
  const terms = document.getElementById('guideTermsPane');
  const addCategory = document.getElementById('guideAddCategoryBtn');
  const addTerm = document.getElementById('guideAddTermBtn');
  if (entries) entries.hidden = guideAdminTab !== 'entries';
  if (terms) terms.hidden = guideAdminTab !== 'terms';
  if (addCategory) addCategory.hidden = guideAdminTab !== 'entries';
  if (addTerm) addTerm.hidden = guideAdminTab !== 'terms';
}

function paintGuideAdminSearch() {
  const root = document.getElementById('guideAdminSearchResults');
  if (!root) return;
  const query = String(guideAdminQuery || '').trim();
  root.replaceChildren();
  if (!query) {
    root.hidden = true;
    return;
  }
  root.hidden = false;
  const hits = searchGuideAdmin(guideCatalog, guideTerms, query);
  const groups = [
    ['分类', hits.categories, (row) => {
      guideAdminCatId = row.id;
      setGuideAdminTab('entries');
      renderGuideAdmin();
    }, (row) => guideAdminCatLabel(row.title)],
    ['条目', hits.entries, (row) => {
      guideAdminCatId = row.categoryId;
      guideAdminOpenEntries.add(guideAdminEntryKey(row.categoryId, row.id));
      setGuideAdminTab('entries');
      renderGuideAdmin();
    }, (row) => `${guideAdminCatLabel(row.categoryTitle)} · ${guideAdminEntryLabel(row.title)}`],
    ['下划线黄字', hits.terms, (row) => {
      setGuideAdminTab('terms');
      renderGuideAdmin();
      const target = document.querySelector(`[data-guide-term="${CSS.escape(row.name)}"]`);
      if (target) target.scrollIntoView({ block: 'nearest' });
    }, (row) => row.name],
  ];
  let any = false;
  for (const [title, rows, onPick, labelOf] of groups) {
    if (!rows.length) continue;
    any = true;
    const group = document.createElement('section');
    group.className = 'guide-admin-search-group';
    const heading = document.createElement('h3');
    heading.textContent = title;
    group.append(heading);
    for (const row of rows) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'guide-admin-search-hit';
      btn.textContent = labelOf(row);
      btn.addEventListener('click', () => onPick(row));
      group.append(btn);
    }
    root.append(group);
  }
  if (!any) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = '没有找到';
    root.append(empty);
  }
}

function renderGuideAdmin() {
  const catalogRoot = document.getElementById('guideAdminCatalog');
  const termsRoot = document.getElementById('guideAdminTerms');
  const catTabs = document.getElementById('guideAdminCatTabs');
  const category = currentGuideAdminCategory();
  if (catTabs) {
    catTabs.replaceChildren();
    guideCatalog.forEach((item) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `admin-tab${item.id === guideAdminCatId ? ' active' : ''}`;
      btn.dataset.guideCat = item.id;
      btn.textContent = guideAdminCatLabel(item.title);
      const catDragIndex = guideCatalog.indexOf(item);
      bindGuideAdminDrag(btn, { list: guideCatalog, index: catDragIndex, kind: 'category' });
      btn.addEventListener('click', () => {
        if (guideAdminSuppressClick) {
          guideAdminSuppressClick = false;
          return;
        }
        guideAdminCatId = item.id;
        renderGuideAdmin();
      });
      catTabs.append(btn);
    });
  }
  if (catalogRoot) {
    catalogRoot.replaceChildren();
    if (category) {
      const catIndex = guideCatalog.findIndex((item) => item.id === category.id);
      const box = document.createElement('section');
      box.className = 'guide-admin-cat';
      const title = document.createElement('input');
      title.value = category.title || '';
      title.maxLength = 20;
      title.addEventListener('input', () => {
        category.title = title.value;
        const tab = catTabs && catTabs.querySelector(`[data-guide-cat="${category.id}"]`);
        if (tab) tab.textContent = guideAdminCatLabel(category.title);
      });
      const addEntry = document.createElement('button');
      addEntry.type = 'button';
      addEntry.className = 'btn ghost small';
      addEntry.textContent = '添加条目';
      addEntry.addEventListener('click', () => {
        category.entries = Array.isArray(category.entries) ? category.entries : [];
        const id = `entry-${Date.now()}`;
        category.entries.push({ id, title: '', image: '', video: '', body: '' });
        guideAdminOpenEntries.add(guideAdminEntryKey(category.id, id));
        renderGuideAdmin();
      });
      const removeCat = document.createElement('button');
      removeCat.type = 'button';
      removeCat.className = 'btn ghost small';
      removeCat.textContent = '删除分类';
      removeCat.addEventListener('click', () => {
        const nextIndex = nextGuideCatIndexAfterRemove(guideCatalog.length, catIndex);
        guideCatalog.splice(catIndex, 1);
        guideAdminCatId = nextIndex >= 0 && guideCatalog[nextIndex] ? guideCatalog[nextIndex].id : '';
        renderGuideAdmin();
      });
      const head = document.createElement('div');
      head.className = 'guide-admin-row';
      const actions = document.createElement('div');
      actions.className = 'guide-admin-actions';
      actions.append(addEntry, removeCat);
      head.append(guideField('分类名称', title), actions);
      box.append(head);
      (category.entries || []).forEach((entry, entryIndex) => {
        const entryKey = guideAdminEntryKey(category.id, entry.id);
        const open = guideAdminOpenEntries.has(entryKey);
        const card = document.createElement('div');
        card.className = `guide-admin-entry${open ? '' : ' is-collapsed'}`;
        card.dataset.guideEntry = entry.id;
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'guide-admin-entry-toggle';
        const toggleTitle = document.createElement('span');
        toggleTitle.className = 'guide-admin-entry-title';
        toggleTitle.textContent = guideAdminEntryLabel(entry.title);
        toggle.append(toggleTitle);
        bindGuideAdminDrag(toggle, { list: category.entries, index: entryIndex, kind: 'entry' });
        toggle.addEventListener('click', () => {
          if (guideAdminSuppressClick) {
            guideAdminSuppressClick = false;
            return;
          }
          if (guideAdminOpenEntries.has(entryKey)) guideAdminOpenEntries.delete(entryKey);
          else guideAdminOpenEntries.add(entryKey);
          renderGuideAdmin();
        });
        const removeEntry = document.createElement('button');
        removeEntry.type = 'button';
        removeEntry.className = 'btn ghost small';
        removeEntry.textContent = '删除条目';
        removeEntry.addEventListener('click', () => {
          category.entries.splice(entryIndex, 1);
          guideAdminOpenEntries.delete(entryKey);
          renderGuideAdmin();
        });
        const collapsedActions = document.createElement('div');
        collapsedActions.className = 'guide-admin-actions';
        collapsedActions.append(removeEntry);
        const top = document.createElement('div');
        top.className = 'guide-admin-row guide-admin-entry-head';
        bindGuideAdminDrag(top, { list: category.entries, index: entryIndex, kind: 'entry' });
        top.append(toggle, collapsedActions);
        const bodyWrap = document.createElement('div');
        bodyWrap.className = 'guide-admin-entry-body';
        const entryTitle = document.createElement('input');
        entryTitle.value = entry.title || '';
        entryTitle.maxLength = 40;
        entryTitle.addEventListener('input', () => {
          entry.title = entryTitle.value;
          toggleTitle.textContent = guideAdminEntryLabel(entry.title);
        });
        const preview = document.createElement('img');
        preview.className = 'guide-admin-preview';
        preview.alt = '';
        preview.hidden = !entry.image;
        if (entry.image) preview.src = entry.image;
        const file = document.createElement('input');
        file.type = 'file';
        file.accept = 'image/webp,.webp';
        const removeImage = document.createElement('button');
        removeImage.type = 'button';
        removeImage.className = 'btn ghost small';
        removeImage.textContent = '删除演示图片';
        removeImage.disabled = !entry.image;
        const videoPreview = document.createElement('video');
        videoPreview.className = 'guide-admin-preview';
        videoPreview.muted = true;
        videoPreview.playsInline = true;
        videoPreview.preload = 'metadata';
        videoPreview.controls = false;
        videoPreview.hidden = !entry.video;
        if (entry.image) videoPreview.poster = entry.image;
        if (entry.video) {
          videoPreview.src = entry.video;
          videoPreview.addEventListener('loadeddata', () => {
            videoPreview.pause();
            try { videoPreview.currentTime = 0.01; } catch { /* 首帧未就绪时保持暂停 */ }
          }, { once: true });
        }
        const paintGuideAdminImage = () => {
          preview.hidden = !entry.image;
          if (entry.image) preview.src = entry.image;
          else preview.removeAttribute('src');
          if (entry.image && entry.video) videoPreview.poster = entry.image;
          else videoPreview.removeAttribute('poster');
          removeImage.disabled = !entry.image;
        };
        file.addEventListener('change', async () => {
          const picked = file.files && file.files[0];
          if (!picked) return;
          const status = document.getElementById('guideConfigStatus');
          try {
            if (picked.type && picked.type !== 'image/webp') throw new Error('演示图片请上传 WEBP');
            if (!/\.webp$/i.test(picked.name || '')) throw new Error('演示图片请上传 WEBP');
            let dataUrl = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result || ''));
              reader.onerror = () => reject(new Error('图片读取失败'));
              reader.readAsDataURL(picked);
            });
            dataUrl = dataUrl.replace(/^data:[^;]+/, 'data:image/webp');
            const data = await api('/guide/image', {
              method: 'POST',
              body: JSON.stringify({ dataUrl }),
            });
            entry.image = data.url || '';
            paintGuideAdminImage();
            if (status) status.textContent = '图片已上传，记得保存配置';
          } catch (err) {
            if (status) status.textContent = err.message || '图片上传失败';
            toast(err.message, 'error');
          }
        });
        removeImage.addEventListener('click', () => {
          entry.image = '';
          file.value = '';
          paintGuideAdminImage();
          const status = document.getElementById('guideConfigStatus');
          if (status) status.textContent = '演示图片已删除，记得保存配置';
        });
        const videoFile = document.createElement('input');
        videoFile.type = 'file';
        videoFile.accept = 'video/mp4,.mp4';
        const removeVideo = document.createElement('button');
        removeVideo.type = 'button';
        removeVideo.className = 'btn ghost small';
        removeVideo.textContent = '删除演示视频';
        removeVideo.disabled = !entry.video;
        const paintGuideAdminVideo = () => {
          videoPreview.hidden = !entry.video;
          if (entry.video) {
            videoPreview.src = entry.video;
            videoPreview.addEventListener('loadeddata', () => {
              videoPreview.pause();
              try { videoPreview.currentTime = 0.01; } catch { /* 首帧未就绪时保持暂停 */ }
            }, { once: true });
            if (entry.image) videoPreview.poster = entry.image;
          } else {
            videoPreview.pause();
            videoPreview.removeAttribute('src');
            videoPreview.removeAttribute('poster');
            videoPreview.load();
          }
          removeVideo.disabled = !entry.video;
        };
        videoFile.addEventListener('change', async () => {
          const picked = videoFile.files && videoFile.files[0];
          if (!picked) return;
          const status = document.getElementById('guideConfigStatus');
          try {
            if (picked.type && picked.type !== 'video/mp4') throw new Error('演示视频请上传 MP4');
            if (!/\.mp4$/i.test(picked.name || '')) throw new Error('演示视频请上传 MP4');
            let dataUrl = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result || ''));
              reader.onerror = () => reject(new Error('视频读取失败'));
              reader.readAsDataURL(picked);
            });
            dataUrl = dataUrl.replace(/^data:[^;]+/, 'data:video/mp4');
            const data = await api('/guide/video', {
              method: 'POST',
              body: JSON.stringify({ dataUrl }),
            });
            entry.video = data.url || '';
            paintGuideAdminVideo();
            if (status) status.textContent = '视频已上传，记得保存配置';
          } catch (err) {
            if (status) status.textContent = err.message || '视频上传失败';
            toast(err.message, 'error');
          }
        });
        removeVideo.addEventListener('click', () => {
          entry.video = '';
          videoFile.value = '';
          paintGuideAdminVideo();
          const status = document.getElementById('guideConfigStatus');
          if (status) status.textContent = '演示视频已删除，记得保存配置';
        });
        const body = document.createElement('textarea');
        body.value = entry.body || '';
        body.maxLength = 2000;
        const previewText = document.createElement('div');
        previewText.className = 'guide-admin-body-preview';
        const previewHint = document.createElement('p');
        previewHint.className = 'guide-admin-term-hint';
        const refreshPreview = () => {
          const hits = paintGuideAdminPreview(previewText, entry.body) || [];
          previewHint.textContent = hits.length
            ? `本条下划线黄字：${hits.join('、')}`
            : '本条正文里还没有下划线黄字。到「下划线黄字」页添加后，正文出现这些词就会标黄。';
        };
        body.addEventListener('input', () => {
          entry.body = body.value;
          refreshPreview();
        });
        refreshPreview();
        const row = document.createElement('div');
        row.className = 'guide-admin-row';
        row.append(
          guideField('条目标题', entryTitle),
          preview,
          guideField('演示图片', file),
          removeImage,
          videoPreview,
          guideField('演示视频', videoFile),
          removeVideo,
        );
        bodyWrap.append(row, guideField('条目内容', body), previewHint, previewText);
        card.append(top, bodyWrap);
        box.append(card);
      });
      catalogRoot.append(box);
    }
  }
  if (termsRoot) {
    termsRoot.replaceChildren();
    Object.keys(guideTerms).forEach((name) => {
      const row = document.createElement('div');
      row.className = 'guide-admin-term';
      row.dataset.guideTerm = name;
      const term = document.createElement('input');
      term.className = 'guide-admin-term-name';
      term.value = name;
      term.maxLength = 20;
      const desc = document.createElement('input');
      desc.value = guideTerms[name] || '';
      desc.maxLength = 200;
      desc.addEventListener('input', () => { guideTerms[term.value] = desc.value; });
      term.addEventListener('change', () => {
        const next = term.value.trim();
        const text = desc.value;
        delete guideTerms[name];
        if (next) guideTerms[next] = text;
        renderGuideAdmin();
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn ghost small';
      remove.textContent = '删除黄字';
      remove.addEventListener('click', () => {
        delete guideTerms[name];
        renderGuideAdmin();
      });
      const line = document.createElement('div');
      line.className = 'guide-admin-row';
      line.append(guideField('黄字', term), guideField('解释', desc), remove);
      row.append(line);
      termsRoot.append(row);
    });
  }
  setGuideAdminTab(guideAdminTab);
  paintGuideAdminSearch();
}

async function loadGuideConfigAdmin() {
  const status = document.getElementById('guideConfigStatus');
  try {
    const data = await api('/guide');
    guideCatalog = Array.isArray(data.catalog) ? data.catalog.map((category) => ({
      ...category,
      entries: Array.isArray(category.entries) ? category.entries.map((entry) => ({ ...entry })) : [],
    })) : [];
    guideTerms = data.terms && typeof data.terms === 'object' ? { ...data.terms } : {};
    resetGuideAdminUiState();
    guideAdminCatId = guideCatalog[0] ? guideCatalog[0].id : '';
    renderGuideAdmin();
    if (status) status.textContent = `已读取 ${guideCatalog.length} 个分类`;
  } catch (err) {
    if (status) status.textContent = err.message || '读取失败';
  }
}

for (const btn of document.querySelectorAll('#guideConfigTabs .admin-tab')) {
  btn.addEventListener('click', () => setGuideAdminTab(btn.dataset.guideTab));
}
document.getElementById('guideAdminSearch')?.addEventListener('input', (event) => {
  guideAdminQuery = event.target.value || '';
  paintGuideAdminSearch();
});
document.getElementById('guideAddCategoryBtn')?.addEventListener('click', () => {
  const id = `cat-${Date.now()}`;
  guideCatalog.push({ id, title: '未命名分类', entries: [] });
  guideAdminCatId = id;
  setGuideAdminTab('entries');
  renderGuideAdmin();
});
document.getElementById('guideAddTermBtn')?.addEventListener('click', () => {
  let name = '新黄字';
  let n = 2;
  while (guideTerms[name]) {
    name = `新黄字${n}`;
    n += 1;
  }
  guideTerms[name] = '请填写解释';
  renderGuideAdmin();
});
document.getElementById('guideSaveBtn')?.addEventListener('click', async () => {
  const status = document.getElementById('guideConfigStatus');
  try {
    for (const category of guideCatalog) {
      if (!String(category.title || '').trim()) category.title = '未命名分类';
    }
    const data = await api('/guide', {
      method: 'PUT',
      body: JSON.stringify({ catalog: guideCatalog, terms: guideTerms }),
    });
    guideCatalog = Array.isArray(data.catalog) ? data.catalog : [];
    guideTerms = data.terms && typeof data.terms === 'object' ? { ...data.terms } : {};
    resetGuideAdminUiState();
    if (!guideCatalog.some((category) => category.id === guideAdminCatId)) {
      guideAdminCatId = guideCatalog[0] ? guideCatalog[0].id : '';
    }
    renderGuideAdmin();
    if (status) status.textContent = '已保存引导配置';
    toast('已保存引导配置');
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
