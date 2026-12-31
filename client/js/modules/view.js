/**
 * 画面渲染：大厅占位、倒计时、对局地图
 * 对局地图支持相机缩放（带缓动）与拖拽平移。画面只框住有内容的格子，四周不再铺空格子。
 */

import { fitRadius, hexAtPoint, hexEdgeNeighbor, hexMetrics, hexPath, strokeHexEdges, traceHex } from '../hex.js';
import { adaptedHexRadius, mapCityInfoBadgeFontPx, mapCityNameFontPx, mapCoreCaptionFontPx, mobileMapMinScale, mobileMapStageScale, MOBILE_MAP_DEFAULT_SCALE } from '../mobileMapView.js';
import { advanceHop, bridgeHopState, bridgeTouches, hopFromSchedule, mergeBridgeWindows } from '../bridgeMarch.js';
import { colorWithAlpha, innerContours } from '../cityOutline.js';
import { loadTerrainImages, terrainCodeAt, terrainOf } from '../terrain.js';
import { drawDecorCover, drawFeatureCover, drawGroundBase, drawNaturalFeature, paintHexBounds, releaseMatchGroundCaches } from '../mapGround.js';
import { cellHiddenByBackground, drawMapBackground, releaseBackgroundSheets, terrainHiddenByBackground } from '../mapBackground.js';
import { DECOR_EMPTY, decorCodeAt, decorImage, drawDecorSprite, drawLevelMarkerSprite, isLevelMarkerDecor, levelMarkerCodeOf } from '../decor.js';
import { fortressCellAllowed } from '../fortressPick.js';
import { collapsedSideFocus } from '../battleIconLines.js';
import { marchKindLabel } from '../unitKinds.js';
import { connectedMarkerIndexes, crispSpriteRect, garrisonIconDivisors, isTroopMarker, loadTroopMarkerImages, troopDefaultSprite, troopDotSprite, troopFacesRight, troopIconLayout, troopMarkerSprite } from '../troopMarkers.js';
import { avatarFrameImage, avatarFrameOpening, isAvatarFrame, loadAvatarFrameImages } from '../avatarFrames.js';
import { openingOwnCityToReveal, openingPointerBlocked, openingTourAcceptsPointer } from '../openingTour.js';
import { incomeCitySwitchTargets } from '../cityIncomeSwitch.js';
import { cityInfoBadgeFocusCityId } from '../cityInfoBadgeFocus.js';
import { mapClickClosesAttackPanel, mapClickHoldsInfoPanels } from '../infoPanelMapHold.js';
import { neutralCityClickClosesCityOps } from '../neutralCityOpsClose.js';
import { net } from '../net.js';
import { resourceIconHtml } from '../resourceKinds.js';
import { attackFlashCells, attackHoverKind, attackTargetPicking, beginCityMapAction, beginEstatePlunder, cityMapActionBlock, cityMapActionLabel, cityMapActionReady, closeCityAidMenu, handleAttackClick, handleReinforcePickClick, handleRetargetPickClick, previewAttackTarget, setAttackMode, showNotice, syncAttackBerserkMarks, syncAttackSlowMarks } from './march.js';
import {
  createMapTouchState,
  mapTouchPointerDown,
  mapTouchPointerMove,
  mapTouchPointerUp,
} from '../mapTouch.js';
import { badgeForPlayer, NEUTRAL_BADGE } from './factionBadge.js';
import { noteMatchFrame } from './matchHudStats.js';
import { mapLayerNeedsRedraw, troopLayerNeedsRedraw } from '../mapTroopLayers.js';
import { canvasPaintDpr, canvasViewWidth } from '../canvasPaintDpr.js';
import { canvasMaxSide, clampCanvasSize, IOS_CANVAS_MAX_PIXELS, releaseCanvas } from '../canvasBudget.js';
import { mapPanPad, mapPanCacheCanBlit, mapPanCacheBlitOrigin } from '../mapPanCache.js';
import { handleLordHexPick } from './minePanel.js';
import { avatarOf } from './avatar.js';
import {
  tileIndexOfCode,
  tileCodeAt,
  EMPTY_CODE,
  attackState,
  getGameMap,
  inGameView,
  lobby,
  daggerCityPick,
  schemeCityPick,
  lordHexPick,
  fortressPick,
  myAmbushes,
  marchServerNow,
  marchView,
  me,
  occupationShieldOf,
  refs,
  roundClock,
  reinforcePick,
  relations,
  retargetPick,
  roundRoster,
  neutralCities,
  myBuildings,
  myCities,
  onExitGame,
  territoryOutline,
} from './state.js';

loadTerrainImages().then(() => { sceneDirty = true; }).catch(() => {});
loadTroopMarkerImages().then(() => { sceneDirty = true; troopDirty = true; }).catch(() => {});
loadAvatarFrameImages().then(() => { sceneDirty = true; }).catch(() => {});
loadFortressArt().then(() => { sceneDirty = true; }).catch(() => {});

let g = null;
let gMap = null;
let gTroop = null;
let dpr = 1;
/** 回放播放器借用同一套绘制时为真。不改对局镜头，也不吃掉对局里还没画完的高亮。 */
let forceGameView = false;
let replayClock = 0;

/** 当前选中的格子（地图坐标，0 基） */
let selected = null;
let selectedMapKey = null;

/** 开局城池呼吸灯：自己分到的城池高亮金色，缓动亮起再完全淡出恢复原色 */
const CITY_PULSE_MS = 2400;
const cityPulse = { index: -1, active: false, pending: false, startedAt: 0 };

/** 部队面板点击某支部队后，对应的地图标记与路线闪烁 3 次 */
const MARCH_HIGHLIGHT_MS = 1600;
/** 行军路线箭头的不透明度。低于 1，多条路线叠在一起时仍能看见底下的地图。 */
const MARCH_ROUTE_ALPHA = 0.36;
/** 行军终点圈的不透明度，和箭头一起淡下去。 */
const MARCH_ROUTE_END_ALPHA = 0.26;
const marchHighlight = { id: '', startedAt: 0 };
const cityHighlight = { id: '', startedAt: 0, duration: MARCH_HIGHLIGHT_MS };
const cityGroupHighlight = { ids: new Set(), startedAt: 0, duration: 2000, strong: false };
const fortressHighlight = { key: '', startedAt: 0, duration: 1500 };
const giftFlash = { active: false, ids: new Set(), selectedId: '' };

/** 火烧赤壁波及的城：核心点上的火焰，到点就消失 */
const FIRE_WALL_FLASH_MS = 1500;
const fireWallFlashes = [];

export function setGiftCityFlash(ids, selectedId = '') {
  const next = new Set((Array.isArray(ids) ? ids : []).map((id) => String(id || '')).filter(Boolean));
  const picked = String(selectedId || '');
  giftFlash.ids = next;
  giftFlash.selectedId = next.has(picked) ? picked : '';
  giftFlash.active = next.size > 0;
  sceneDirty = true;
}

export function highlightMarch(id) {
  marchHighlight.id = String(id || '');
  marchHighlight.startedAt = performance.now();
  sceneDirty = true;
}

export function highlightCity(id, durationMs) {
  cityHighlight.id = String(id || '');
  cityHighlight.startedAt = performance.now();
  const duration = Math.round(Number(durationMs));
  cityHighlight.duration = Number.isFinite(duration) && duration > 0 ? duration : MARCH_HIGHLIGHT_MS;
  sceneDirty = true;
}

/** 点堡垒卡片后，地图上这座堡垒高亮闪烁 1.5 秒。 */
export function highlightFortress(x, y) {
  const col = Math.round(Number(x));
  const row = Math.round(Number(y));
  if (!Number.isInteger(col) || !Number.isInteger(row)) return;
  fortressHighlight.key = `${col},${row}`;
  fortressHighlight.startedAt = performance.now();
  fortressHighlight.duration = 1500;
  sceneDirty = true;
}

/** 同时闪烁多座城，并把镜头移到这些城的中心。缩放保持当前档。 */
export function showFactionCities(cities, durationMs) {
  const gameMap = getGameMap();
  const points = [];
  const ids = [];
  for (const city of Array.isArray(cities) ? cities : []) {
    const found = resolveFocusCity(city, gameMap);
    if (!found) continue;
    points.push(found);
    const id = String(found.id || city.id || '');
    if (id) ids.push(id);
  }
  cityGroupHighlight.ids = new Set(ids);
  cityGroupHighlight.startedAt = performance.now();
  cityGroupHighlight.strong = false;
  const duration = Math.round(Number(durationMs));
  cityGroupHighlight.duration = Number.isFinite(duration) && duration > 0 ? duration : 2000;
  sceneDirty = true;
  if (!points.length) return;
  const canvas = refs.canvas;
  if (!canvas || !gameMap) return;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (w < 2 || h < 2) return;
  const layout = mapLayout(w, h, gameMap);
  const scale = camera.scale || 1;
  let sx = 0;
  let sy = 0;
  for (const city of points) {
    sx += layout.ox + layout.hex.centerX(city.x, city.y);
    sy += layout.oy + layout.hex.centerY(city.y);
  }
  const raw = clampCamera(w / 2 - (sx / points.length) * scale, h / 2 - (sy / points.length) * scale, scale, w, h, layout);
  camera.targetScale = scale;
  camera.targetPanX = raw.panX;
  camera.targetPanY = raw.panY;
  startCameraTicker();
}

/** 教学出征：按城池 id 把镜头移过去并闪一下。id 用字符串比较，避免数字和字符串对不上。 */
export function focusTutorialCity(cityId) {
  const gameMap = getGameMap();
  const city = gameMap && Array.isArray(gameMap.cities)
    ? gameMap.cities.find((item) => item && String(item.id) === String(cityId))
    : null;
  if (!city) return false;
  panToCity(city);
  pulseCity(city);
  return true;
}

/** 保持当前缩放，把镜头移到这座城，方便看见随后的高亮。 */
export function panToCity(city) {
  const canvas = refs.canvas;
  const gameMap = getGameMap();
  if (!canvas || !gameMap) return;
  const found = resolveFocusCity(city, gameMap);
  if (!found) return;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (w < 2 || h < 2) return;
  const layout = mapLayout(w, h, gameMap);
  const scale = camera.scale || 1;
  const cx = layout.ox + layout.hex.centerX(found.x, found.y);
  const cy = layout.oy + layout.hex.centerY(found.y);
  const raw = clampCamera(w / 2 - cx * scale, h / 2 - cy * scale, scale, w, h, layout);
  camera.targetScale = scale;
  camera.targetPanX = raw.panX;
  camera.targetPanY = raw.panY;
  startCameraTicker();
}

window.addEventListener('rts:highlight-source', (event) => {
  const detail = event.detail || {};
  if (detail.marchId) highlightMarch(detail.marchId);
  else if (detail.cityId) highlightCity(detail.cityId);
});
const avatarImages = new Map();
let marchHoverId = '';
/** 攻打模式下当前悬停的地图格（只记已经画了颜色的格子） */
let attackHover = null;

function syncAttackHover(hit) {
  const prev = attackHover;
  const changed = !hit
    ? !!prev
    : !prev || prev.x !== hit.x || prev.y !== hit.y;
  if (!changed) return;
  attackHover = hit;
  previewAttackTarget(hit ? hit.x : null, hit ? hit.y : null);
  markTroopDirty();
}
/** 每次 hover 部队后，信息气泡最多展示 3 秒；移开后重新 hover 才重新计时 */
const MARCH_HOVER_MS = 3000;
let marchHoverStartedAt = 0;
let marchHoverExpired = false;
const cityCastleImage = new Image();
cityCastleImage.src = '/assets/map/castle.png';

const MIN_SCALE = 1;
const MAX_SCALE = 4;
/** 缩放只有这几档，每档放大一倍。一次滚动只进一档。 */
const ZOOM_LEVELS = [1, 2, 4];
const ZOOM_ANIM_MS = 180;
/** 一次滚动手势里的后续滚轮事件不再连跳到下一档。 */
const ZOOM_WHEEL_GAP_MS = 180;
/** 操作区按钮快捷键：数字键直接触发对应按钮 */
const OPS_SHORTCUTS = {
  2: 'attack',
  3: 'subordinate',
  4: 'tasks',
  5: 'notice',
};

/** 相机：scale 为相对「适配窗口」的倍率，pan 为画布像素偏移 */
const camera = {
  scale: 1,
  targetScale: 1,
  panX: 0,
  panY: 0,
  targetPanX: 0,
  targetPanY: 0,
};
/** 缩放缓动进行中。真正的插值在动画帧里做，避免另开一个 16ms 定时器再画一遍。 */
let cameraAnimating = false;
let cameraAnim = null;
let zoomWheelLockUntil = 0;
/** 下一帧需要把画面画出来。行军、交战、呼吸灯不靠这个标记，它们自己会持续动。 */
let sceneDirty = true;
let troopDirty = true;
let mapPanCache = null;
let mapPanCacheCanvas = null;
let lastRafAt = 0;
/** 最近一帧算好的部队标记屏幕坐标，鼠标命中直接用，不再重算路线 */
const markerHits = [];
let markerHitUsed = 0;
const battleIconHits = [];
let battleIconHitUsed = 0;
let battleHoverId = '';

function resetMarkerHits() {
  markerHitUsed = 0;
  battleIconHitUsed = 0;
}

function addMarkerHit(march, sx, sy, r = 16, stackKey = '') {
  let hit = markerHits[markerHitUsed];
  if (!hit) {
    hit = { march: null, sx: 0, sy: 0, r: 16, stackKey: '' };
    markerHits.push(hit);
  }
  hit.march = march;
  hit.sx = sx;
  hit.sy = sy;
  hit.r = r;
  hit.stackKey = stackKey || '';
  markerHitUsed += 1;
}

function addBattleIconHit(battle, sx, sy, halfW, halfH) {
  let hit = battleIconHits[battleIconHitUsed];
  if (!hit) {
    hit = { battle: null, sx: 0, sy: 0, halfW: 0, halfH: 0 };
    battleIconHits.push(hit);
  }
  hit.battle = battle;
  hit.sx = sx;
  hit.sy = sy;
  hit.halfW = halfW;
  hit.halfH = halfH;
  battleIconHitUsed += 1;
}
const marchGeomCache = new WeakMap();
const stepSumCache = new WeakMap();
const traveledScratch = [];
/** 行军采样共用的坐标和结果，画完当前部队再采下一点。 */
const marchPoint = { x: 0, y: 0 };
const marchSample = { point: marchPoint, traveled: null, index: 0, dist: 0 };
/** 窗口和地图尺寸没变时复用同一份布局，避免每帧新建六边形度量。 */
let layoutCache = null;

function hasWildTerrain(gameMap) {
  return !!terrainOf(gameMap && gameMap.wildTerrain);
}

/** 保存下来的地图格子。编辑器四周的空白不写进尺寸，开局也不要把那圈空白算进适配。 */
function mapCellBounds(gameMap) {
  return {
    minX: 0,
    minY: 0,
    maxX: Math.max(0, gameMap.width - 1),
    maxY: Math.max(0, gameMap.height - 1),
  };
}

/** 有城池、涂过的地形、装饰，或非城池区地形才算进视野。没设非城池区地形时，纯空格子不占画面。 */
function visualMapBounds(gameMap) {
  let minX = gameMap.width;
  let minY = gameMap.height;
  let maxX = -1;
  let maxY = -1;
  const terrainRows = Array.isArray(gameMap.terrain) ? gameMap.terrain : [];
  const decorRows = Array.isArray(gameMap.decor) ? gameMap.decor : [];
  for (let y = 0; y < gameMap.height; y += 1) {
    const gridRow = gameMap.grid[y] || '';
    for (let x = 0; x < gameMap.width; x += 1) {
      const owned = tileIndexOfCode(tileCodeAt(gridRow, x)) >= 0;
      const painted = terrainCodeAt(terrainRows[y] || '', x) !== '.';
      const decorated = decorCodeAt(decorRows[y] || '', x) !== DECOR_EMPTY;
      if (!owned && !painted && !decorated) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) {
    return { minX: 0, minY: 0, maxX: Math.max(0, gameMap.width - 1), maxY: Math.max(0, gameMap.height - 1) };
  }
  return { minX, minY, maxX, maxY };
}

function contentPixelBox(hex, radius, bounds) {
  let minPx = Infinity;
  let maxPx = -Infinity;
  for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
    minPx = Math.min(minPx, hex.centerX(bounds.minX, y));
    maxPx = Math.max(maxPx, hex.centerX(bounds.maxX, y));
  }
  const leftPx = minPx - hex.colStep * 0.55;
  const rightPx = maxPx + hex.colStep * 0.55;
  const topPx = hex.centerY(bounds.minY) - radius;
  const bottomPx = hex.centerY(bounds.maxY) + radius;
  return {
    leftPx,
    rightPx,
    topPx,
    bottomPx,
    contentW: Math.max(1, rightPx - leftPx),
    contentH: Math.max(1, bottomPx - topPx),
  };
}

function unionHexBounds(a, b) {
  if (!a) return b;
  if (!b) return a;
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

/** 缩小到能看见整图时，地形和非城池区铺满当前镜头。 */
function layoutPaintBounds(hex, ox, oy, viewW, viewH, boxX, boxY, boxW, boxH, mapBounds) {
  const fitScale = Math.min(viewW / Math.max(1, boxW), viewH / Math.max(1, boxH));
  const scale = mobileStageOn() ? mobileMapMinScale(fitScale) : 1;
  const panX = viewW / 2 - (boxX + boxW / 2) * scale;
  const panY = viewH / 2 - (boxY + boxH / 2) * scale;
  return unionHexBounds(mapBounds, paintHexBounds(hex, ox, oy, {
    panX,
    panY,
    scale,
    viewW,
    viewH,
  }));
}

/** 地图在画布里的基础布局（缩放前）。按地图本身适配窗口，四周留一点边。非城池区地形补在露出来的空白上，不把地图缩小。 */
function mapLayout(w, h, gameMap) {
  const mapW = gameMap.width;
  const mapH = gameMap.height;
  const viewW = Math.max(1, w);
  const wild = hasWildTerrain(gameMap);
  const base = wild ? mapCellBounds(gameMap) : visualMapBounds(gameMap);
  const spanW = base.maxX - base.minX + 1;
  const spanH = base.maxY - base.minY + 1;
  const pad = Math.max(18, Math.round(Math.min(viewW, h) * 0.04));
  const fitted = fitRadius(spanW, spanH, Math.max(1, viewW - pad * 2), Math.max(1, h - pad * 2), 3, 96);
  const stage = typeof document !== 'undefined' ? document.getElementById('mobileStage') : null;
  const radius = adaptedHexRadius(fitted, {
    mobile: Boolean(stage),
    stageScale: mobileMapStageScale(stage),
  });
  if (
    layoutCache
    && layoutCache.w === w
    && layoutCache.h === h
    && layoutCache.mapW === mapW
    && layoutCache.mapH === mapH
    && layoutCache.baseMinX === base.minX
    && layoutCache.baseMinY === base.minY
    && layoutCache.baseMaxX === base.maxX
    && layoutCache.baseMaxY === base.maxY
    && layoutCache.wild === !!wild
    && layoutCache.radius === radius
  ) return layoutCache.layout;
  const hex = hexMetrics(mapW, mapH, radius);
  const box = contentPixelBox(hex, radius, base);
  const ox = Math.round((viewW - box.contentW) / 2 - box.leftPx);
  const oy = Math.round((h - box.contentH) / 2 - box.topPx);
  const layout = {
    hex,
    radius,
    ox,
    oy,
    boxX: ox + box.leftPx,
    boxY: oy + box.topPx,
    boxW: box.contentW,
    boxH: box.contentH,
    viewLeft: 0,
    viewRight: 0,
    paintBounds: wild ? layoutPaintBounds(hex, ox, oy, viewW, h, ox + box.leftPx, oy + box.topPx, box.contentW, box.contentH, base) : null,
    lockPan: wild,
  };
  layoutCache = {
    w,
    h,
    mapW,
    mapH,
    baseMinX: base.minX,
    baseMinY: base.minY,
    baseMaxX: base.maxX,
    baseMaxY: base.maxY,
    wild: !!wild,
    radius,
    layout,
  };
  return layout;
}

function viewFrame(w, h, layout) {
  const left = layout.viewLeft || 0;
  const right = w - (layout.viewRight || 0);
  const top = 0;
  const bottom = h;
  return {
    left,
    right,
    top,
    bottom,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
  };
}

/** 把相机偏移限制在看得见的地图范围内；地图比这块窄或矮时，在这块里居中 */
function clampCamera(panX, panY, scale, w, h, layout) {
  const frame = viewFrame(w, h, layout);
  const boxX = layout.boxX ?? layout.ox;
  const boxY = layout.boxY ?? layout.oy;
  const boxW = layout.boxW ?? layout.hex.totalW;
  const boxH = layout.boxH ?? layout.hex.totalH;
  const contentW = boxW * scale;
  const contentH = boxH * scale;
  if (layout.lockPan && scale <= 1.001 && contentW <= frame.width && contentH <= frame.height) {
    return {
      panX: frame.left + (frame.width - contentW) / 2 - boxX * scale,
      panY: frame.top + (frame.height - contentH) / 2 - boxY * scale,
    };
  }

  let nextX;
  if (contentW <= frame.width) {
    nextX = frame.left + (frame.width - contentW) / 2 - boxX * scale;
  } else {
    const minX = frame.right - (boxX + boxW) * scale;
    const maxX = frame.left - boxX * scale;
    nextX = Math.min(maxX, Math.max(minX, panX));
  }

  let nextY;
  if (contentH <= frame.height) {
    nextY = frame.top + (frame.height - contentH) / 2 - boxY * scale;
  } else {
    const minY = frame.bottom - (boxY + boxH) * scale;
    const maxY = frame.top - boxY * scale;
    nextY = Math.min(maxY, Math.max(minY, panY));
  }
  return { panX: nextX, panY: nextY };
}

/** 当前位置地图是否已经超出看得见的范围、可以拖拽 */
function canPan(w, h, layout, scale = camera.scale) {
  const frame = viewFrame(w, h, layout);
  const boxW = layout.boxW ?? layout.hex.totalW;
  const boxH = layout.boxH ?? layout.hex.totalH;
  return boxW * scale > frame.width + 1 || boxH * scale > frame.height + 1;
}

function mobileStageOn() {
  return typeof document !== 'undefined' && !!document.getElementById('mobileStage');
}

function mapFitScale(w, h, layout) {
  const frame = viewFrame(w, h, layout);
  const boxW = layout.boxW ?? layout.hex.totalW;
  const boxH = layout.boxH ?? layout.hex.totalH;
  return Math.min(frame.width / Math.max(1, boxW), frame.height / Math.max(1, boxH));
}

function cameraMinScale(w, h, layout) {
  if (!mobileStageOn() || !layout) return MIN_SCALE;
  return mobileMapMinScale(mapFitScale(w, h, layout));
}

function cameraDefaultScale() {
  return mobileStageOn() ? MOBILE_MAP_DEFAULT_SCALE : 1;
}

function resetCamera() {
  const scale = cameraDefaultScale();
  camera.scale = scale;
  camera.targetScale = scale;
  camera.panX = 0;
  camera.panY = 0;
  camera.targetPanX = 0;
  camera.targetPanY = 0;
  cameraAnimating = false;
  cameraAnim = null;
}

function centerCameraOnMap(w, h, layout, scale = camera.scale) {
  const boxX = layout.boxX ?? layout.ox;
  const boxY = layout.boxY ?? layout.oy;
  const boxW = layout.boxW ?? layout.hex.totalW;
  const boxH = layout.boxH ?? layout.hex.totalH;
  const cx = boxX + boxW / 2;
  const cy = boxY + boxH / 2;
  return clampCamera(w / 2 - cx * scale, h / 2 - cy * scale, scale, w, h, layout);
}

/** 开局要聚焦的城。画布尺寸就绪后才移动镜头，避免第一帧宽高为 0。 */
let focusCityRequest = null;

/** 开局镜头：先推近自己的城，停一下，再拉回整张地图，然后闪高级城池。 */
const OPENING_ZOOM_IN_MS = 1100;
const OPENING_HOLD_MS = 900;
const OPENING_ZOOM_OUT_MS = 1500;
const OPENING_FLASH_MS = 6400;
let openingTour = null;
let highCityBannerTimer = 0;
let openingInputLock = false;
/** 这条开局提示收起后要弹出的当前玩家城池。 */
let openingOwnCityId = '';

function endOpeningInputLock() {
  if (!openingInputLock) return;
  openingInputLock = false;
  document.body.classList.remove('opening-input-lock');
}

/** 新鲜开局：胜利提醒出现前不接受鼠标。断线重连不走这里。 */
export function beginOpeningInputLock() {
  openingInputLock = true;
  document.body.classList.add('opening-input-lock');
}

function openingMotion() {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!reduce) {
    return {
      zoomIn: OPENING_ZOOM_IN_MS,
      hold: OPENING_HOLD_MS,
      zoomOut: OPENING_ZOOM_OUT_MS,
      flash: OPENING_FLASH_MS,
    };
  }
  return { zoomIn: ZOOM_ANIM_MS, hold: 200, zoomOut: ZOOM_ANIM_MS, flash: 2400 };
}

function currentPlayerCityId() {
  if (openingOwnCityId) return openingOwnCityId;
  const player = (roundRoster.players || []).find((row) => row && me.id != null && String(row.id) === String(me.id));
  const city = mainCityOf(player);
  return city && city.id ? String(city.id) : '';
}

/** 开局提示已经结束：弹出当前玩家的城池信息标签。 */
function revealOpeningOwnCity(event) {
  const id = openingOwnCityToReveal(event, currentPlayerCityId());
  if (event === 'banner-end' || event === 'no-banner' || event === 'leave') openingOwnCityId = '';
  if (!id || !inGameView()) return;
  revealCityInfoTag(id);
  window.dispatchEvent(new CustomEvent('rts:opening-city-info'));
}

function hideHighCityBanner(options) {
  const fly = !!(options && options.fly);
  const el = document.getElementById('highCityBanner');
  const visible = !!(el && !el.classList.contains('hidden'));
  if (highCityBannerTimer) clearTimeout(highCityBannerTimer);
  highCityBannerTimer = 0;
  el?.classList.add('hidden');
  if (fly && visible && inGameView()) {
    flyOpeningHighCities();
    revealOpeningOwnCity('banner-end');
  } else if (!fly) {
    clearHighCityFlies();
    revealOpeningOwnCity('leave');
  }
}

function showHighCityBanner(ms) {
  const el = document.getElementById('highCityBanner');
  endOpeningInputLock();
  if (!el) {
    revealOpeningOwnCity('no-banner');
    return;
  }
  el.classList.remove('hidden');
  if (highCityBannerTimer) clearTimeout(highCityBannerTimer);
  highCityBannerTimer = setTimeout(() => {
    hideHighCityBanner({ fly: true });
  }, ms);
}

function cancelOpeningTour() {
  if (!openingTour) return;
  if (openingTour.timer) clearTimeout(openingTour.timer);
  openingTour = null;
  focusCityRequest = null;
}

/** 开局镜头已经结束后，拖地图停在当前画面。镜头还在演时不走这里。 */
function releaseOpeningCamera() {
  cancelOpeningTour();
  if (!cameraAnimating) return;
  cameraAnimating = false;
  cameraAnim = null;
  camera.targetScale = camera.scale;
  camera.targetPanX = camera.panX;
  camera.targetPanY = camera.panY;
}

function mapCityLevel(city) {
  return Math.max(1, Math.round(Number(city && city.level) || 1));
}

function openingHighCities() {
  const gameMap = getGameMap();
  const cities = gameMap && Array.isArray(gameMap.cities) ? gameMap.cities : [];
  let top = 1;
  for (const city of cities) {
    const level = mapCityLevel(city);
    if (level > top) top = level;
  }
  if (top <= 1) return [];
  return cities.filter((city) => city && mapCityLevel(city) >= top && String(city.id || ''));
}

function cityScreenPoint(city) {
  const canvas = refs.canvas;
  const gameMap = getGameMap();
  if (!canvas || !gameMap || !city) return null;
  const found = resolveFocusCity(city, gameMap) || city;
  const core = found.core && Number.isFinite(found.core.x) && Number.isFinite(found.core.y) ? found.core : found;
  if (!Number.isFinite(core.x) || !Number.isFinite(core.y)) return null;
  const rect = canvas.getBoundingClientRect();
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (w < 2 || h < 2 || rect.width < 2 || rect.height < 2) return null;
  const layout = mapLayout(w, h, gameMap);
  const worldX = layout.ox + layout.hex.centerX(core.x, core.y);
  const worldY = layout.oy + layout.hex.centerY(core.y);
  const px = worldX * camera.scale + camera.panX;
  const py = worldY * camera.scale + camera.panY;
  return {
    x: rect.left + px * (rect.width / w),
    y: rect.top + py * (rect.height / h),
  };
}

function boxOf(node) {
  if (!node || node.hidden) return null;
  const rect = node.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return null;
  return rect;
}

function victoryCityTarget(cityId) {
  const id = String(cityId || '');
  const panel = document.getElementById('goalPanel');
  if (panel) panel.hidden = false;
  const card = document.querySelector('#goalPanelList [data-victory-city]');
  if (card) card.classList.add('is-pinned');
  if (card && id) {
    const button = [...card.querySelectorAll('.goal-victory-item button[data-city-id]')]
      .find((node) => node.dataset.cityId === id);
    if (boxOf(button)) return button;
    if (boxOf(card)) return card;
  }
  if (boxOf(panel)) return panel;
  return null;
}

function clearHighCityFlies() {
  document.querySelectorAll('.high-city-fly').forEach((node) => node.remove());
}

function placeHighCityFly(from, to, delay, duration) {
  const node = document.createElement('span');
  node.className = 'high-city-fly';
  node.style.left = '0px';
  node.style.top = '0px';
  document.body.append(node);
  const x0 = from.x;
  const y0 = from.y;
  const x1 = x0 + (to.x - x0) * 0.42;
  const y1 = y0 + (to.y - y0) * 0.18 - 42;
  const anim = node.animate([
    { transform: `translate(${x0}px, ${y0}px) translate(-50%, -50%) scale(0.4)`, opacity: 0.2 },
    { transform: `translate(${x1}px, ${y1}px) translate(-50%, -50%) scale(1)`, opacity: 1, offset: 0.42 },
    { transform: `translate(${to.x}px, ${to.y}px) translate(-50%, -50%) scale(0.35)`, opacity: 0 },
  ], {
    duration,
    delay,
    easing: 'cubic-bezier(.22,.7,.2,1)',
    fill: 'forwards',
  });
  anim.finished.catch(() => {}).finally(() => node.remove());
}

/** 提醒收起后，每座高级城池飞出金色光点，落到目标面板「取得胜利」里对应的城。 */
function flyOpeningHighCities() {
  document.dispatchEvent(new CustomEvent('rts-sync-goals', { detail: { expand: true } }));
  const cities = openingHighCities();
  if (!cities.length || !inGameView()) return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const duration = reduce ? 280 : 900;
  cityGroupHighlight.ids = new Set(cities.map((city) => String(city.id)));
  cityGroupHighlight.startedAt = performance.now();
  cityGroupHighlight.duration = duration + 180;
  cityGroupHighlight.strong = true;
  sceneDirty = true;
  window.requestAnimationFrame(() => {
    if (!inGameView()) return;
    const card = document.querySelector('#goalPanelList [data-victory-city]');
    const wasPinned = !!(card && card.classList.contains('is-pinned'));
    cities.forEach((city, cityIndex) => {
      const from = cityScreenPoint(city);
      const target = victoryCityTarget(city.id);
      if (!from || !target) return;
      const rect = target.getBoundingClientRect();
      const to = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      const dots = reduce ? 1 : 5;
      for (let i = 0; i < dots; i += 1) {
        const ox = (i - (dots - 1) / 2) * 8;
        const oy = ((i % 2) - 0.5) * 10;
        placeHighCityFly(
          { x: from.x + ox, y: from.y + oy },
          to,
          cityIndex * 36 + i * 48,
          duration,
        );
      }
      target.classList.add('is-goal-lit');
      window.setTimeout(() => target.classList.remove('is-goal-lit'), duration + 160 + cityIndex * 36);
    });
    window.setTimeout(() => {
      const current = document.querySelector('#goalPanelList [data-victory-city]');
      if (current && !wasPinned) current.classList.remove('is-pinned');
      if (inGameView()) document.dispatchEvent(new CustomEvent('rts-sync-goals'));
    }, duration + 220);
  });
}

/** 开局提示高级城池时把镜头缩到整张地图并居中，手机默认放大时也能看见全部高级城池。 */
function fitOpeningCameraToMap() {
  const gameMap = getGameMap();
  const canvas = refs.canvas;
  const w = canvas ? canvas.clientWidth : 0;
  const h = canvas ? canvas.clientHeight : 0;
  if (!gameMap || !inGameView() || w < 2 || h < 2) return;
  const layout = mapLayout(w, h, gameMap);
  const endScale = mobileStageOn() ? cameraMinScale(w, h, layout) : cameraDefaultScale();
  const raw = centerCameraOnMap(w, h, layout, endScale);
  camera.scale = endScale;
  camera.targetScale = endScale;
  camera.panX = raw.panX;
  camera.panY = raw.panY;
  camera.targetPanX = raw.panX;
  camera.targetPanY = raw.panY;
  cameraAnimating = false;
  cameraAnim = null;
  sceneDirty = true;
}

function flashOpeningHighCities(ms) {
  const ids = openingHighCities().map((city) => String(city.id));
  if (!ids.length) {
    endOpeningInputLock();
    revealOpeningOwnCity('no-banner');
    return;
  }
  fitOpeningCameraToMap();
  cityGroupHighlight.ids = new Set(ids);
  cityGroupHighlight.startedAt = performance.now();
  cityGroupHighlight.duration = ms;
  cityGroupHighlight.strong = true;
  showHighCityBanner(ms);
  sceneDirty = true;
}

function beginOpeningZoomOut() {
  if (!openingTour || openingTour.phase === 'out') return;
  const gameMap = getGameMap();
  const canvas = refs.canvas;
  const w = canvas ? canvas.clientWidth : 0;
  const h = canvas ? canvas.clientHeight : 0;
  if (!gameMap || !inGameView() || w < 2 || h < 2) {
    openingTour.phase = 'hold';
    openingTour.timer = setTimeout(beginOpeningZoomOut, 50);
    return;
  }
  openingTour.phase = 'out';
  const layout = mapLayout(w, h, gameMap);
  // 拉回整张地图，高级城池才能落在视野里。手机默认倍率仍是放大，这里单独缩到能看全图。
  const endScale = mobileStageOn() ? cameraMinScale(w, h, layout) : cameraDefaultScale();
  const raw = centerCameraOnMap(w, h, layout, endScale);
  camera.targetScale = endScale;
  camera.targetPanX = raw.panX;
  camera.targetPanY = raw.panY;
  const flash = openingTour.flash;
  startCameraTicker(openingTour.zoomOut, () => {
    if (!openingTour || openingTour.phase !== 'out') return;
    openingTour = null;
    flashOpeningHighCities(flash);
  });
}

function onOpeningZoomedIn() {
  if (!openingTour || openingTour.phase !== 'in') return;
  openingTour.phase = 'hold';
  const hold = openingTour.hold;
  openingTour.timer = setTimeout(() => {
    if (!openingTour || openingTour.phase !== 'hold') return;
    beginOpeningZoomOut();
  }, hold);
}

/** 新开一局：镜头先放大到自己的城，再缩回整张地图，并提示占领高级城池。 */
export function playOpeningTour(city) {
  hideHighCityBanner();
  openingOwnCityId = city && city.id ? String(city.id) : '';
  beginOpeningInputLock();
  if (openingTour && openingTour.timer) clearTimeout(openingTour.timer);
  const motion = openingMotion();
  openingTour = {
    phase: 'in',
    zoomIn: motion.zoomIn,
    hold: motion.hold,
    zoomOut: motion.zoomOut,
    flash: motion.flash,
    timer: 0,
  };
  focusCityRequest = city || null;
  if (!city) {
    openingTour.phase = 'hold';
    openingTour.timer = setTimeout(beginOpeningZoomOut, motion.hold);
  }
  sceneDirty = true;
}

/** 游戏开始时把镜头移到自己的城，并放大到能看清这座城和附近格子。 */
export function focusCameraOnCity(city) {
  focusCityRequest = city || null;
  sceneDirty = true;
}

export function markReplayFrame() {
  sceneDirty = true;
}

function resolveFocusCity(city, gameMap) {
  if (!city || !gameMap || !Array.isArray(gameMap.cities)) return null;
  const found = gameMap.cities.find(
    (item) => item && ((city.id && item.id === city.id) || (item.x === city.x && item.y === city.y)),
  );
  if (found && Number.isInteger(found.x) && Number.isInteger(found.y)) return found;
  if (Number.isInteger(city.x) && Number.isInteger(city.y)) return city;
  return null;
}

function applyPendingCityFocus(w, h, layout, gameMap) {
  if (!focusCityRequest) return;
  const city = resolveFocusCity(focusCityRequest, gameMap);
  if (!city) {
    focusCityRequest = null;
    if (openingTour && openingTour.phase === 'in') onOpeningZoomedIn();
    return;
  }
  if (w < 2 || h < 2) return;
  const scale = mobileStageOn() ? MOBILE_MAP_DEFAULT_SCALE : 2;
  const core = city.core && Number.isFinite(city.core.x) && Number.isFinite(city.core.y) ? city.core : city;
  const cx = layout.ox + layout.hex.centerX(core.x, core.y);
  const cy = layout.oy + layout.hex.centerY(core.y);
  const raw = clampCamera(w / 2 - cx * scale, h / 2 - cy * scale, scale, w, h, layout);
  camera.targetScale = scale;
  camera.targetPanX = raw.panX;
  camera.targetPanY = raw.panY;
  const intro = openingTour && openingTour.phase === 'in';
  startCameraTicker(intro ? openingTour.zoomIn : ZOOM_ANIM_MS, intro ? onOpeningZoomedIn : null);
  focusCityRequest = null;
}

export function markSceneDirty() {
  sceneDirty = true;
  troopDirty = true;
}

/** 只有部队、路线或攻打闪烁变了。地图层保持上一帧。 */
export function markTroopDirty() {
  troopDirty = true;
}

/** 地形、城名、头像有变化，下一帧按当前视野重画。 */
export function invalidateStaticMap() {
  sceneDirty = true;
  troopDirty = true;
  marchView.routeVersion += 1;
}

/** 缓动放进统一的动画帧。按固定时长从当前画面过渡到目标档位。 */
function stepCamera() {
  if (!cameraAnimating || !cameraAnim) return;
  const gameMap = getGameMap();
  if (!gameMap || !inGameView()) {
    cameraAnimating = false;
    cameraAnim = null;
    return;
  }
  const w = refs.canvas.clientWidth;
  const h = refs.canvas.clientHeight;
  const layout = mapLayout(w, h, gameMap);
  const duration = cameraAnim.duration || ZOOM_ANIM_MS;
  const t = Math.min(1, (performance.now() - cameraAnim.startedAt) / duration);
  const ease = t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2;
  camera.scale = cameraAnim.fromScale + (camera.targetScale - cameraAnim.fromScale) * ease;
  camera.panX = cameraAnim.fromPanX + (camera.targetPanX - cameraAnim.fromPanX) * ease;
  camera.panY = cameraAnim.fromPanY + (camera.targetPanY - cameraAnim.fromPanY) * ease;

  const scaleChanged = camera.scale !== cameraAnim.fromScale || camera.targetScale !== cameraAnim.fromScale;
  if (t >= 1) {
    camera.scale = camera.targetScale;
    camera.panX = camera.targetPanX;
    camera.panY = camera.targetPanY;
    const done = cameraAnim.onDone;
    cameraAnimating = false;
    cameraAnim = null;
    if (typeof done === 'function') done();
    sceneDirty = true;
  } else {
    const clamped = clampCamera(camera.panX, camera.panY, camera.scale, w, h, layout);
    camera.panX = clamped.panX;
    camera.panY = clamped.panY;
    if (scaleChanged) sceneDirty = true;
  }
}

function startCameraTicker(durationMs, onDone) {
  const duration = Number(durationMs);
  cameraAnim = {
    startedAt: performance.now(),
    fromScale: camera.scale,
    fromPanX: camera.panX,
    fromPanY: camera.panY,
    duration: Number.isFinite(duration) && duration > 0 ? duration : ZOOM_ANIM_MS,
    onDone: typeof onDone === 'function' ? onDone : null,
  };
  cameraAnimating = true;
  sceneDirty = true;
}

function nearestZoomIndex(scale) {
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i < ZOOM_LEVELS.length; i += 1) {
    const dist = Math.abs(ZOOM_LEVELS[i] - scale);
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  }
  return best;
}

/** 以指定锚点缩放到指定倍率，目标状态经过边界限制。未给锚点时用窗口中心。 */
function zoomTo(nextScale, anchorX, anchorY) {
  if (!openingTourAcceptsPointer(openingTour && openingTour.phase)) return;
  cancelOpeningTour();
  const gameMap = getGameMap();
  if (!gameMap || !inGameView()) return;

  const w = refs.canvas.clientWidth;
  const h = refs.canvas.clientHeight;
  const layout = mapLayout(w, h, gameMap);
  const scale = Math.min(MAX_SCALE, Math.max(cameraMinScale(w, h, layout), nextScale));
  if (Math.abs(scale - camera.targetScale) < 0.0001 && !cameraAnimating) {
    updateOps();
    return;
  }

  const ax = Number.isFinite(anchorX) ? anchorX : w / 2;
  const ay = Number.isFinite(anchorY) ? anchorY : h / 2;
  const oldScale = camera.targetScale || 1;
  const mapX = (ax - camera.targetPanX) / oldScale;
  const mapY = (ay - camera.targetPanY) / oldScale;

  camera.targetScale = scale;
  const rawPan = clampCamera(ax - mapX * scale, ay - mapY * scale, scale, w, h, layout);
  camera.targetPanX = rawPan.panX;
  camera.targetPanY = rawPan.panY;
  startCameraTicker();
  updateOps();
}

function zoomAt(nextScale, anchorX, anchorY) {
  if (!openingTourAcceptsPointer(openingTour && openingTour.phase)) return;
  const gameMap = getGameMap();
  if (!gameMap || !inGameView()) return;
  const w = refs.canvas.clientWidth;
  const h = refs.canvas.clientHeight;
  const layout = mapLayout(w, h, gameMap);
  const scale = Math.min(MAX_SCALE, Math.max(cameraMinScale(w, h, layout), nextScale));
  const ax = Number.isFinite(anchorX) ? anchorX : w / 2;
  const ay = Number.isFinite(anchorY) ? anchorY : h / 2;
  const oldScale = camera.scale || 1;
  const mapX = (ax - camera.panX) / oldScale;
  const mapY = (ay - camera.panY) / oldScale;
  const rawPan = clampCamera(ax - mapX * scale, ay - mapY * scale, scale, w, h, layout);
  camera.scale = scale;
  camera.targetScale = scale;
  camera.panX = rawPan.panX;
  camera.panY = rawPan.panY;
  camera.targetPanX = rawPan.panX;
  camera.targetPanY = rawPan.panY;
  markSceneDirty();
}

/** 一次只进或退一个缩放档。 */
function zoomBy(direction) {
  const index = nearestZoomIndex(camera.targetScale);
  const next = index + direction;
  if (next < 0 || next >= ZOOM_LEVELS.length) return;
  zoomTo(ZOOM_LEVELS[next]);
}

function releaseOutdoorPick() {
  if (!fortressPick.active) return;
  fortressPick.active = false;
  fortressPick.cityId = '';
  fortressPick.kind = '';
  if (refs.canvas) delete refs.canvas.dataset.fortressPick;
  markSceneDirty();
  window.dispatchEvent(new Event('rts:redraw'));
}

/** 数字键 2-5 触发操作区按钮；输入框、可编辑区域、攻打面板和组合键不拦截 */
function onOpsShortcutKeydown(e) {
  if (openingInputLock) return;
  if (e.key === 'Escape' && fortressPick.active) {
    releaseOutdoorPick();
    return;
  }
  if (e.key === 'Escape' && daggerCityPick.active) {
    window.dispatchEvent(new Event('rts:dagger-city-cancel'));
    return;
  }
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  const target = e.target;
  if (
    target instanceof Element &&
    target.closest('input, textarea, select, [contenteditable="true"], #attackPanel, #chasePanel, #mobilizePanel, #reliefPanel')
  ) {
    return;
  }
  if (!inGameView() || !refs.gameOps) return;
  if (refs.gameOps.querySelector('.ops-actions')?.classList.contains('hidden')) return;
  if (e.code === 'Space' || e.key === ' ') {
    const chip = refs.gameOps.querySelector('#cityChips .city-chip:not(.empty)');
    if (!chip) return;
    e.preventDefault();
    chip.click();
    return;
  }
  const action = OPS_SHORTCUTS[e.key];
  if (!action) return;
  const btn = refs.gameOps.querySelector(`button[data-action="${action}"]`);
  if (!btn || btn.disabled) return;
  e.preventDefault();
  btn.click();
}

/** 地图区滚轮：一次滚动只切一个缩放档，档位之间有过渡。 */
function onCanvasWheel(e) {
  if (!inGameView() || !getGameMap()) return;
  e.preventDefault();
  if (!openingTourAcceptsPointer(openingTour && openingTour.phase)) return;
  if (e.deltaY === 0) return;
  const now = performance.now();
  if (now < zoomWheelLockUntil) return;
  const before = camera.targetScale;
  zoomBy(e.deltaY < 0 ? 1 : -1);
  if (camera.targetScale !== before) zoomWheelLockUntil = now + ZOOM_ANIM_MS + ZOOM_WHEEL_GAP_MS;
}

/** 操作区不再显示缩放百分比、拖拽状态、选区与攻打提示；缩放只保留滚轮 */
function updateOps() {}

function canvasSizeLimit() {
  return {
    maxSide: canvasMaxSide(),
    maxPixels: IOS_CANVAS_MAX_PIXELS,
  };
}

function sizeCanvas(canvas) {
  if (!canvas) return;
  const sized = clampCanvasSize(
    Math.floor(canvas.clientWidth * dpr),
    Math.floor(canvas.clientHeight * dpr),
    canvasSizeLimit(),
  );
  canvas.width = sized.width;
  canvas.height = sized.height;
}

function paintDprOf(canvas) {
  const clientWidth = canvas && canvas.clientWidth ? canvas.clientWidth : 1;
  const rectWidth = canvas ? canvas.getBoundingClientRect().width : clientWidth;
  const viewWidth = canvasViewWidth({
    clientWidth,
    rectWidth: rectWidth || clientWidth,
    viewportWidth: window.innerWidth || rectWidth || clientWidth,
    mobileStage: !!document.getElementById('mobileStage'),
  });
  return canvasPaintDpr({
    devicePixelRatio: window.devicePixelRatio || 1,
    clientWidth,
    viewWidth: viewWidth || clientWidth,
  });
}

function resize() {
  if (!forceGameView && !inGameView()) return;
  const c = refs.canvas;
  dpr = paintDprOf(c);
  sizeCanvas(c);
  sizeCanvas(refs.troopCanvas);

  // 窗口变化后目标位置按新尺寸重新限制
  const gameMap = getGameMap();
  if (gameMap && g) {
    const layout = mapLayout(c.clientWidth, c.clientHeight, gameMap);
    const clamped = clampCamera(camera.panX, camera.panY, camera.scale, c.clientWidth, c.clientHeight, layout);
    camera.panX = clamped.panX;
    camera.panY = clamped.panY;
    const t = clampCamera(
      camera.targetPanX,
      camera.targetPanY,
      camera.targetScale,
      c.clientWidth,
      c.clientHeight,
      layout,
    );
    camera.targetPanX = t.panX;
    camera.targetPanY = t.panY;
  }
  markSceneDirty();
}

let gridLayer = null;
let outsideHexTile = null;

/** 底色和网格不随行军变化。窗口尺寸没变时直接贴上一次的图，避免每帧重描整屏网格。 */
function drawGrid(w, h) {
  const sized = clampCanvasSize(Math.ceil(w * dpr), Math.ceil(h * dpr), canvasSizeLimit());
  const pw = sized.width;
  const ph = sized.height;
  if (!gridLayer || gridLayer.w !== pw || gridLayer.h !== ph || gridLayer.dpr !== dpr) {
    const canvas = gridLayer && gridLayer.canvas ? gridLayer.canvas : document.createElement('canvas');
    canvas.width = pw;
    canvas.height = ph;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0a1211';
    ctx.fillRect(0, 0, w, h);
    const step = 40;
    ctx.strokeStyle = 'rgba(63, 224, 200, 0.13)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = -step; x < w; x += step) {
      ctx.moveTo(Math.round(x) + 0.5, 0);
      ctx.lineTo(Math.round(x) + 0.5, h);
    }
    for (let y = -step; y < h; y += step) {
      ctx.moveTo(0, Math.round(y) + 0.5);
      ctx.lineTo(w, Math.round(y) + 0.5);
    }
    ctx.stroke();
    gridLayer = { canvas, w: pw, h: ph, dpr };
  }
  g.drawImage(gridLayer.canvas, 0, 0, w, h);
}

/** 旧的四周空格子底纹不再铺进对局画面。 */
function ensureOutsideHexTile(layout) {
  const { hex, radius } = layout;
  const cols = 12;
  const rows = 8;
  const periodX = hex.colStep * cols;
  const periodY = hex.rowStep * rows;
  const key = `${radius}|${Math.round(dpr * 100)}`;
  if (outsideHexTile && outsideHexTile.key === key) return outsideHexTile;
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
  for (let y = -2; y <= rows + 2; y += 1) {
    for (let x = -2; x <= cols + 2; x += 1) {
      traceHex(bctx, hex.centerX(x, y), hex.centerY(y), radius, 1);
    }
  }
  bctx.strokeStyle = 'rgba(63, 224, 200, 0.18)';
  bctx.lineWidth = 1;
  bctx.stroke();
  outsideHexTile = { canvas, key, periodX, periodY, pad };
  return outsideHexTile;
}

function drawOutsideHexes(layout, clip) {
  const { ox, oy } = layout;
  const tile = ensureOutsideHexTile(layout);
  const destW = tile.periodX + tile.pad * 2;
  const destH = tile.periodY + tile.pad * 2;
  const startX = Math.floor((clip.x0 - ox) / tile.periodX) * tile.periodX;
  const startY = Math.floor((clip.y0 - oy) / tile.periodY) * tile.periodY;
  for (let ly = startY; ly < clip.y1 - oy; ly += tile.periodY) {
    for (let lx = startX; lx < clip.x1 - ox; lx += tile.periodX) {
      g.drawImage(tile.canvas, ox + lx - tile.pad, oy + ly - tile.pad, destW, destH);
    }
  }
}

/** 把图片按比例缩放到最大宽高内并居中绘制；不拉伸、不超出格子 */
function drawSpriteContain(ctx, image, cx, cy, maxWidth, maxHeight) {
  const sourceWidth = image.naturalWidth || image.width;
  const sourceHeight = image.naturalHeight || image.height;
  if (!image || !sourceWidth || !sourceHeight) return false;
  const scale = Math.min(maxWidth / sourceWidth, maxHeight / sourceHeight);
  const width = sourceWidth * scale;
  const height = sourceHeight * scale;
  ctx.drawImage(image, cx - width / 2, cy - height / 2, width, height);
  return true;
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

/** 手机舞台整体缩小后，地图头像和城名按横屏放大，电脑仍用原来的像素。 */
function mobileMapUiScale() {
  return typeof document !== 'undefined' && document.getElementById('mobileStage') ? 2 : 1;
}

/** 头像在屏幕上的边长。地图缩放时保持这一像素大小。 */
function avatarLayoutSize() {
  return (42 * mobileMapUiScale()) / (camera.scale || 1);
}

/** 城池标识尺寸：选了装饰的等级按装饰高度让出名牌；否则 1 级缩小，高等级保留城堡大小 */
function equippedMainCityIcon(city) {
  const owner = ownerOfCity(city);
  const code = owner && owner.cityIcon ? String(owner.cityIcon) : '';
  if (!code || !isLevelMarkerDecor(code)) return '';
  if (!cityIsOwnersMain(city, owner)) return '';
  return code;
}

function cityMarkerCode(city, level) {
  return equippedMainCityIcon(city) || levelMarkerCodeOf(getGameMap() && getGameMap().levelMarkers, level);
}

function cityMarkerMetrics(radius, level, city) {
  const lv = Math.max(1, Math.min(10, Number(level) || 1));
  if (cityMarkerCode(city, lv)) {
    return { r: Math.max(4, radius * 0.78), half: radius * 0.92, level: lv };
  }
  const r = lv === 1 ? Math.max(3, radius * 0.30) : Math.max(4, radius * 0.78);
  return { r, half: lv === 1 ? r * 0.72 : r * 1.15, level: lv };
}

function drawChosenLevelMarker(ctx, cx, cy, radius, level, city) {
  const code = cityMarkerCode(city, level);
  const img = code ? decorImage(code) : null;
  return Boolean(img && drawLevelMarkerSprite(ctx, img, cx, cy, radius));
}

function drawCityLevelIcon(ctx, cx, cy, r, level) {
  const lv = Math.max(1, Math.min(10, Number(level) || 1));
  if (lv > 1) {
    ctx.save();
    ctx.shadowColor = 'rgba(4, 10, 11, 0.9)';
    ctx.shadowBlur = Math.max(2, r * 0.6);
    ctx.shadowOffsetY = Math.max(1, r * 0.18);
    const drawn = drawSpriteContain(ctx, cityCastleImage, cx, cy, r * 2.3, r * 2.3);
    ctx.restore();
    if (drawn) return;
  }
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

/** 开局时高亮自己的城池：按 game-start 的玩家 city 字段定位城池下标 */
export function pulseCity(city) {
  if (!city) return;
  const gameMap = getGameMap();
  if (!gameMap || !Array.isArray(gameMap.cities)) return;
  const index = gameMap.cities.findIndex(
    (c) => (city.id && c.id === city.id) || (c.x === city.x && c.y === city.y),
  );
  if (index < 0) return;
  cityPulse.index = index;
  cityPulse.active = true;
  cityPulse.pending = true;
  cityPulse.startedAt = 0;
}

function serverNow() {
  if (forceGameView && replayClock) return replayClock;
  return marchServerNow();
}

/** 用和对局相同的适配，把镜头对准一座城。 */
export function matchCameraOnCity(w, h, map, city) {
  if (!map || !city || w < 2 || h < 2) return null;
  if (!Number.isInteger(city.x) || !Number.isInteger(city.y)) return null;
  const layout = mapLayout(w, h, map);
  const scale = 2;
  const cx = layout.ox + layout.hex.centerX(city.x, city.y);
  const cy = layout.oy + layout.hex.centerY(city.y);
  const raw = clampCamera(w / 2 - cx * scale, h / 2 - cy * scale, scale, w, h, layout);
  return { panX: raw.panX, panY: raw.panY, scale };
}

/** 在另一块画布上用当前地图和部队画一帧，画完把对局镜头还回去。 */
export function paintMatchFrame(canvas, now, cam, serverNowMs) {
  if (!canvas || !cam) return;
  const live = {
    scale: camera.scale,
    targetScale: camera.targetScale,
    panX: camera.panX,
    panY: camera.panY,
    targetPanX: camera.targetPanX,
    targetPanY: camera.targetPanY,
    animating: cameraAnimating,
    anim: cameraAnim,
  };
  const prevG = g;
  const prevGMap = gMap;
  const prevGTroop = gTroop;
  const prevCanvas = refs.canvas;
  const prevDpr = dpr;
  const prevKey = selectedMapKey;
  camera.scale = cam.scale || 1;
  camera.targetScale = cam.scale || 1;
  camera.panX = cam.panX || 0;
  camera.panY = cam.panY || 0;
  camera.targetPanX = cam.panX || 0;
  camera.targetPanY = cam.panY || 0;
  cameraAnimating = false;
  cameraAnim = null;
  g = canvas.getContext('2d');
  gMap = g;
  gTroop = null;
  refs.canvas = canvas;
  dpr = paintDprOf(canvas);
  const sized = clampCanvasSize(
    Math.floor(canvas.clientWidth * dpr),
    Math.floor(canvas.clientHeight * dpr),
    canvasSizeLimit(),
  );
  const pixelW = sized.width;
  const pixelH = sized.height;
  if (canvas.width !== pixelW || canvas.height !== pixelH) {
    canvas.width = pixelW;
    canvas.height = pixelH;
  }
  replayClock = Number(serverNowMs) || 0;
  forceGameView = true;
  try {
    drawScene(now);
  } finally {
    cam.panX = camera.panX;
    cam.panY = camera.panY;
    cam.scale = camera.scale;
    camera.scale = live.scale;
    camera.targetScale = live.targetScale;
    camera.panX = live.panX;
    camera.panY = live.panY;
    camera.targetPanX = live.targetPanX;
    camera.targetPanY = live.targetPanY;
    cameraAnimating = live.animating;
    cameraAnim = live.anim;
    g = prevG;
    gMap = prevGMap;
    gTroop = prevGTroop;
    refs.canvas = prevCanvas;
    dpr = prevDpr;
    selectedMapKey = prevKey;
    forceGameView = false;
    replayClock = 0;
    if (!inGameView()) {
      releaseCanvas(refs.canvas);
      markSceneDirty();
    }
  }
}

function playerColorOf(uid) {
  const player = roundRoster.players.find((p) => p.id === uid);
  return player?.color || '#3fe0c8';
}

/** 玩家主城。城池数组第 1 座是主城，homeCity / city 是同一座的兜底。 */
function mainCityOf(player) {
  if (!player) return null;
  const cities = Array.isArray(player.cities) ? player.cities : [];
  return cities.find((city) => city && city.isMain === true) || cities[0] || player.homeCity || player.city || null;
}

/** 自己的主城头像框用金色，副城保持浅色。其他玩家的主城和副城都用该玩家主城颜色。 */
function avatarFrameColor(city, owner) {
  const fallback = '#e6e9df';
  if (!owner) return fallback;
  const main = mainCityOf(owner);
  const isMain = !!(main && city && main.id && main.id === city.id);
  if (owner.id === me.id) return isMain ? '#f3c85f' : fallback;
  return (main && main.color) || owner.color || fallback;
}

/** 行军路线和部队标志都用该玩家主城颜色，不随出兵的副城变化。 */
function marchCityColor(march) {
  const main = mainCityOf(playerById(march?.playerId));
  if (main?.color) return main.color;
  return march?.color || playerColorOf(march?.playerId);
}

/** 这支部队是从哪座城派出来的。 */
function marchSourceCityName(march) {
  if (march?.homeCityName) return march.homeCityName;
  const gameMap = getGameMap();
  const home = march?.home;
  if (gameMap && Array.isArray(gameMap.cities) && home) {
    const homeCity = gameMap.cities.find((city) => {
      const core = city && city.core && Number.isFinite(city.core.x) && Number.isFinite(city.core.y)
        ? city.core
        : city;
      return core && core.x === home.x && core.y === home.y;
    });
    if (homeCity?.name) return homeCity.name;
  }
  return '未知城池';
}

function pathPoints(path, layout) {
  if (!Array.isArray(path)) return [];
  return path.map((cell) => ({
    x: layout.ox + layout.hex.centerX(cell.x, cell.y),
    y: layout.oy + layout.hex.centerY(cell.y),
  }));
}

function pathLengths(points) {
  const lengths = [];
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    const len = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    const hop = len > 0.001 ? len : 0.001;
    lengths.push(hop);
    total += hop;
  }
  return { lengths, total };
}

function cellIsCityCore(gameMap, cell) {
  if (!gameMap || !cell) return false;
  const index = cellCityIndex(gameMap, cell.x, cell.y);
  if (index < 0 || !gameMap.cities[index]) return false;
  const city = gameMap.cities[index];
  return city.x === cell.x && city.y === cell.y;
}

export function hitCityId(clientX, clientY) {
  const gameMap = getGameMap();
  const cell = cellFromPointer(clientX, clientY);
  if (!cellIsCityCore(gameMap, cell)) return '';
  const index = cellCityIndex(gameMap, cell.x, cell.y);
  const city = gameMap.cities[index];
  return city ? String(city.id) : '';
}

export function cityClientPoint(cityId) {
  const gameMap = getGameMap();
  if (!gameMap || !Array.isArray(gameMap.cities)) return null;
  const city = gameMap.cities.find((item) => item && String(item.id) === String(cityId));
  return city ? cityScreenPoint(city) : null;
}

/** 城池建筑在屏幕上的范围，用来在新手引导遮罩上挖洞。 */
export function cityClientBox(cityId) {
  const canvas = refs.canvas;
  const gameMap = getGameMap();
  if (!canvas || !gameMap || !Array.isArray(gameMap.cities)) return null;
  const city = gameMap.cities.find((item) => item && String(item.id) === String(cityId));
  if (!city) return null;
  const rect = canvas.getBoundingClientRect();
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (w < 2 || h < 2 || rect.width < 2 || rect.height < 2) return null;
  const found = resolveFocusCity(city, gameMap) || city;
  const core = found.core && Number.isFinite(found.core.x) && Number.isFinite(found.core.y) ? found.core : found;
  if (!Number.isFinite(core.x) || !Number.isFinite(core.y)) return null;
  const layout = mapLayout(w, h, gameMap);
  const cx = layout.ox + layout.hex.centerX(core.x, core.y);
  const cy = layout.oy + layout.hex.centerY(core.y);
  const radius = layout.radius;
  const level = Math.max(1, Math.min(10, Math.round(Number(found.level) || 1)));
  let worldLeft = cx;
  let worldTop = cy;
  let worldW = radius;
  let worldH = radius;
  if (cityMarkerCode(found, level)) {
    worldW = Math.sqrt(3) * radius * 1.2;
    worldH = radius * 2.15;
    worldLeft = cx - worldW / 2;
    worldTop = cy + radius * 0.72 - worldH;
  } else {
    const marker = cityMarkerMetrics(radius, level, found);
    worldW = marker.r * 2.6;
    worldH = worldW;
    worldLeft = cx - worldW / 2;
    worldTop = cy - worldH / 2;
  }
  const scale = camera.scale || 1;
  const sx = rect.width / w;
  const sy = rect.height / h;
  const toX = (worldX) => rect.left + (worldX * scale + camera.panX) * sx;
  const toY = (worldY) => rect.top + (worldY * scale + camera.panY) * sy;
  const pad = 8;
  const left = toX(worldLeft) - pad;
  const top = toY(worldTop) - pad;
  const width = Math.max(28, toX(worldLeft + worldW) - toX(worldLeft) + pad * 2);
  const height = Math.max(28, toY(worldTop + worldH) - toY(worldTop) + pad * 2);
  return { left, top, width, height };
}

/** 自己正在走的行军路线在屏幕上的范围，用来给占领提示留出亮带。 */
export function ownMarchClientBox(cityId) {
  const canvas = refs.canvas;
  const gameMap = getGameMap();
  if (!canvas || !gameMap) return null;
  const rect = canvas.getBoundingClientRect();
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (w < 2 || h < 2 || rect.width < 2 || rect.height < 2) return null;
  const layout = mapLayout(w, h, gameMap);
  const wanted = String(cityId || '');
  const marches = Array.isArray(marchView.marches) ? marchView.marches : [];
  const geoms = [];
  for (const march of marches) {
    if (!march || Math.max(0, Number(march.troops) || 0) <= 0) continue;
    const own = march.isOwn === true || (me.id && String(march.playerId) === String(me.id));
    if (!own) continue;
    if (march.status !== 'marching' && march.status !== 'returning') continue;
    const geom = marchPathGeom(marchRoute(march), layout);
    if (!geom || !geom.points.length) continue;
    geoms.push({
      geom,
      match: !wanted || String(march.targetCityId || '') === wanted,
    });
  }
  const picked = geoms.filter((row) => row.match);
  const rows = picked.length ? picked : geoms;
  if (!rows.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const row of rows) {
    const geom = row.geom;
    if (geom.minX < minX) minX = geom.minX;
    if (geom.minY < minY) minY = geom.minY;
    if (geom.maxX > maxX) maxX = geom.maxX;
    if (geom.maxY > maxY) maxY = geom.maxY;
  }
  const padX = layout.radius * 1.35;
  const padY = layout.radius * 2.4;
  const scale = camera.scale || 1;
  const sx = rect.width / w;
  const sy = rect.height / h;
  const toX = (worldX) => rect.left + (worldX * scale + camera.panX) * sx;
  const toY = (worldY) => rect.top + (worldY * scale + camera.panY) * sy;
  const left = toX(minX - padX);
  const top = toY(minY - padY);
  const width = Math.max(28, toX(maxX + padX) - left);
  const height = Math.max(28, toY(maxY + padY) - top);
  return { left, top, width, height };
}

/** 部队不站在核心格上。核心格是城本身；城下驻军落在同一座城的领地格。 */
function troopStandCell(gameMap, path, index) {
  const cell = path[index];
  if (!cell || !cellIsCityCore(gameMap, cell)) return cell || null;
  for (let i = index + 1; i < path.length; i += 1) {
    if (path[i] && !cellIsCityCore(gameMap, path[i])) return path[i];
  }
  for (let i = index - 1; i >= 0; i -= 1) {
    if (path[i] && !cellIsCityCore(gameMap, path[i])) return path[i];
  }
  const cityIndex = cellCityIndex(gameMap, cell.x, cell.y);
  for (let edge = 0; edge < 6; edge += 1) {
    const next = hexEdgeNeighbor(cell.x, cell.y, edge);
    if (next.x < 0 || next.y < 0 || next.x >= gameMap.width || next.y >= gameMap.height) continue;
    if (cellCityIndex(gameMap, next.x, next.y) === cityIndex) return next;
  }
  for (let y = 0; y < gameMap.height; y += 1) {
    for (let x = 0; x < gameMap.width; x += 1) {
      if (x === cell.x && y === cell.y) continue;
      if (cellCityIndex(gameMap, x, y) === cityIndex) return { x, y };
    }
  }
  return null;
}

function cellScreenPoint(layout, cell) {
  if (!layout || !cell) return null;
  return {
    x: layout.ox + layout.hex.centerX(cell.x, cell.y),
    y: layout.oy + layout.hex.centerY(cell.y),
  };
}

function cellsMatch(a, b) {
  return !!(a && b && a.x === b.x && a.y === b.y);
}

function axialDistance(a, b) {
  if (!a || !b) return Infinity;
  const aq = a.x - (a.y - (a.y & 1)) / 2;
  const ar = a.y;
  const bq = b.x - (b.y - (b.y & 1)) / 2;
  const br = b.y;
  return (Math.abs(aq - bq) + Math.abs(ar - br) + Math.abs(aq + ar - bq - br)) / 2;
}

/** 路线上离当前进度最近的城池格。空地和地图外的格子不能停部队。 */
function cityCellOnPath(gameMap, path, index) {
  if (!path.length) return null;
  const onCity = (cell) => !!(cell && cellCityIndex(gameMap, cell.x, cell.y) >= 0);
  const at = Math.max(0, Math.min(path.length - 1, index || 0));
  if (onCity(path[at])) return path[at];
  for (let i = at - 1; i >= 0; i -= 1) if (onCity(path[i])) return path[i];
  for (let i = at + 1; i < path.length; i += 1) if (onCity(path[i])) return path[i];
  return null;
}

function troopMarkerPoint(layout, gameMap, path, geom, along, parked) {
  if (!geom || !path.length) return null;
  if (parked) return cellScreenPoint(layout, troopStandCell(gameMap, path, 0));
  // 行军中始终跟着路线插值走。经过城池核心时如果钉在相邻格，标记会停住，下一步再瞬移到前面。
  if (!along || !along.point) return null;
  return { x: along.point.x, y: along.point.y };
}

/** 势力根相同算同一势力；没有势力根时，同一玩家自己成一组。 */
function factionGroupKey(playerId) {
  const id = String(playerId || '');
  if (!id) return '';
  const player = playerById(id);
  if (player && player.factionRootId !== undefined && player.factionRootId !== null && String(player.factionRootId) !== '') {
    return `f:${player.factionRootId}`;
  }
  const parent = new Map();
  for (const row of relations.list || []) {
    if (row && row.vassalId && row.lordId) parent.set(String(row.vassalId), String(row.lordId));
  }
  let cursor = id;
  const seen = new Set();
  while (parent.has(cursor) && !seen.has(cursor)) {
    seen.add(cursor);
    cursor = parent.get(cursor);
  }
  return `f:${cursor}`;
}

/** 领主、内阁、附庸算同一势力，能在部队标签上看到兵种。 */
function marchSharesMyFaction(march) {
  if (!march || !me.id) return !!(march && march.isOwn === true);
  return factionGroupKey(march.playerId) === factionGroupKey(me.id);
}

/** 同一格子上的驻军支数。城池领地格上的多支也要一起缩小。 */
function emptyCellGarrisonCrowd(gameMap, marches) {
  const rows = [];
  for (const march of marches) {
    if (!march) continue;
    let stand = '';
    if (march.status === 'garrison' && Math.max(0, Number(march.troops) || 0) > 0) {
      const cell = troopStandCell(gameMap, marchRoute(march), 0);
      if (cell) stand = `${cell.x},${cell.y}`;
    }
    rows.push({
      id: march.id,
      stand,
      troops: march.troops,
    });
  }
  return garrisonIconDivisors(rows);
}

/** 同一空格上的多支驻军错开画，仍然算停在这一格。 */
function garrisonStackShift(gameMap, march, radius) {
  if (!march || march.status !== 'garrison' || !gameMap) return null;
  const route = marchRoute(march);
  const stand = troopStandCell(gameMap, route, 0);
  if (!stand) return null;
  const ids = [];
  const marches = Array.isArray(marchView.marches) ? marchView.marches : [];
  for (const other of marches) {
    if (!other || other.status !== 'garrison') continue;
    if (Math.max(0, Number(other.troops) || 0) <= 0) continue;
    const cell = troopStandCell(gameMap, marchRoute(other), 0);
    if (cell && cell.x === stand.x && cell.y === stand.y) ids.push(String(other.id));
  }
  if (ids.length <= 1) return null;
  ids.sort();
  const index = ids.indexOf(String(march.id));
  if (index < 0) return null;
  const angle = (index / ids.length) * Math.PI * 2 - Math.PI / 2;
  const dist = troopIconLayout(radius * Math.sqrt(3), ids.length).shift;
  return { dx: Math.cos(angle) * dist, dy: Math.sin(angle) * dist };
}

const UNIT_HOVER_RANK = { infantry: 0, archer: 1, cavalry: 2 };

function placeMarchMarker(layout, gameMap, march, geom, along, parked) {
  const marker = troopMarkerPoint(layout, gameMap, marchRoute(march), geom, along, parked);
  if (!marker || !parked) return marker;
  const shift = garrisonStackShift(gameMap, march, layout.radius);
  if (!shift) return marker;
  return { x: marker.x + shift.dx, y: marker.y + shift.dy };
}

/** 返程没有单独路线时，反转结果按原路径缓存，避免每帧新建数组。 */
function marchRoute(march) {
  if (!march) return [];
  if (march.status !== 'returning') return march.path;
  if (Array.isArray(march.returnPath) && march.returnPath.length) return march.returnPath;
  if (!march._revPath || march._revPath.src !== march.path) {
    march._revPath = { src: march.path, path: [...(march.path || [])].reverse() };
  }
  return march._revPath.path;
}

/** 同一条路线、同一次布局只算一次点列。行军数组换新后旧键会被回收。 */
function marchPathGeom(path, layout) {
  if (!Array.isArray(path) || !path.length) return null;
  const radius = layout.radius;
  const ox = layout.ox;
  const oy = layout.oy;
  let bucket = marchGeomCache.get(path);
  if (!bucket || bucket.radius !== radius) {
    bucket = { radius, variants: new Map() };
    marchGeomCache.set(path, bucket);
  }
  const originKey = `${ox}|${oy}`;
  const cached = bucket.variants.get(originKey);
  if (cached) return cached;
  const points = pathPoints(path, layout);
  const measured = pathLengths(points);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < points.length; i += 1) {
    const point = points[i];
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  }
  const geom = {
    radius, ox, oy, points, lengths: measured.lengths, total: measured.total, minX, minY, maxX, maxY,
  };
  bucket.variants.set(originKey, geom);
  return geom;
}

function stepTimeTotal(steps) {
  const hit = stepSumCache.get(steps);
  if (hit !== undefined) return hit;
  let sum = 0;
  for (let i = 0; i < steps.length; i += 1) sum += Math.max(1, Number(steps[i]) || 1);
  stepSumCache.set(steps, sum);
  return sum;
}

function geomHitsClip(geom, clip) {
  if (!clip) return true;
  if (!geom || !geom.points.length) return false;
  return geom.maxX >= clip.x0 && geom.minX <= clip.x1 && geom.maxY >= clip.y0 && geom.minY <= clip.y1;
}

/** 按服务器记下的这一跳画标记。没有服务器位置时才退回整段路程插值。 */
function pointAtHop(geom, hopIndex, hopLocal, traveledOut) {
  if (!geom || !geom.points.length) return null;
  const { points, lengths, total } = geom;
  if (points.length === 1 || total <= 0) return pointOnPath(points, lengths, total, 0, traveledOut);
  const index = Math.max(0, Math.min(points.length - 2, Math.round(Number(hopIndex) || 0)));
  const local = Math.max(0, Math.min(1, Number(hopLocal) || 0));
  let geo = 0;
  for (let i = 0; i < index; i += 1) geo += lengths[i] || 0;
  geo += (lengths[index] || 0) * local;
  return pointOnPath(points, lengths, total, geo / total, traveledOut);
}

function marchServerHop(march, path, now) {
  if (!march || !march.cell || !Number.isFinite(Number(march.placeAt))) return null;
  if (!Number.isInteger(march.cell.x) || !Number.isInteger(march.cell.y)) return null;
  let hopIndex = Math.max(0, Math.round(Number(march.hopIndex) || 0));
  let hopLocal = Math.max(0, Math.min(1, Number(march.hopLocal) || 0));
  const moving = march.status === 'marching' || march.status === 'returning';
  if (moving && !marchBridgeHeld(march, path)) {
    const advanced = advanceHop(hopIndex, hopLocal, march.stepMs, now - Number(march.placeAt));
    hopIndex = advanced.hopIndex;
    hopLocal = advanced.hopLocal;
  }
  return { hopIndex, hopLocal };
}

function marchBridgeHeld(march, path) {
  const windows = mergeBridgeWindows(march && march.bridgeHolds, marchView.bridges);
  if (!windows.length) return false;
  const gameMap = getGameMap();
  return bridgeTouches(
    path,
    windows,
    (cell) => mapCityIdAt(gameMap, cell),
    factionGroupKey(march && march.playerId),
  );
}

function marchMarkerAlong(march, geom, path, now, traveledOut) {
  if (!(forceGameView && replayClock) && !marchBridgeHeld(march, path)) {
    const hop = hopFromSchedule(
      march.stepMs,
      march.startAt,
      march.arriveAt,
      now + (Number(march.timeBias) || 0),
    );
    if (hop) return pointAtHop(geom, hop.hopIndex, hop.hopLocal, traveledOut);
  }
  if (!(forceGameView && replayClock)) {
    const hop = marchServerHop(march, path, now);
    if (hop) return pointAtHop(geom, hop.hopIndex, hop.hopLocal, traveledOut);
  }
  return pointAlongGeom(geom, march.stepMs, marchMoveProgress(march, path, now), traveledOut);
}

function pointAlongGeom(geom, stepMs, t, traveledOut) {
  if (!geom) return null;
  const { points, lengths, total } = geom;
  const steps = Array.isArray(stepMs) ? stepMs : null;
  if (!steps || steps.length !== Math.max(0, points.length - 1) || total <= 0) {
    return pointOnPath(points, lengths, total, t, traveledOut);
  }
  const timeTotal = stepTimeTotal(steps);
  let remain = Math.max(0, Math.min(1, t)) * timeTotal;
  let geo = 0;
  for (let i = 0; i < steps.length; i += 1) {
    const ms = Math.max(1, Number(steps[i]) || 1);
    const len = lengths[i] || 0.001;
    if (remain <= ms || i === steps.length - 1) {
      geo += len * Math.max(0, Math.min(1, remain / ms));
      break;
    }
    remain -= ms;
    geo += len;
  }
  return pointOnPath(points, lengths, total, geo / total, traveledOut);
}

function pointOnPath(points, lengths, total, t, traveledOut) {
  if (!points.length) return null;
  const writeTraveled = (endIndex, point) => {
    if (!traveledOut) return null;
    traveledOut.length = 0;
    for (let k = 0; k <= endIndex; k += 1) traveledOut.push(points[k]);
    if (point) traveledOut.push({ x: point.x, y: point.y });
    return traveledOut;
  };
  if (points.length === 1) {
    marchSample.point = points[0];
    marchSample.traveled = writeTraveled(0);
    marchSample.index = 0;
    marchSample.dist = 0;
    return marchSample;
  }
  const clamped = Math.max(0, Math.min(1, t));
  let remain = clamped * total;
  for (let i = 0; i < lengths.length; i += 1) {
    if (remain <= lengths[i] || i === lengths.length - 1) {
      const len = lengths[i] || 0.001;
      const local = Math.max(0, Math.min(1, remain / len));
      const a = points[i];
      const b = points[i + 1] || a;
      marchPoint.x = a.x + (b.x - a.x) * local;
      marchPoint.y = a.y + (b.y - a.y) * local;
      marchSample.point = marchPoint;
      marchSample.index = i;
      marchSample.dist = clamped * total - remain + local * (lengths[i] || 0);
      marchSample.traveled = writeTraveled(i, marchPoint);
      return marchSample;
    }
    remain -= lengths[i];
  }
  marchSample.point = points[points.length - 1];
  marchSample.traveled = writeTraveled(points.length - 1);
  marchSample.index = Math.max(0, points.length - 2);
  marchSample.dist = total;
  return marchSample;
}

function pointAtProgress(points, t, stepMs) {
  if (!points.length) return null;
  if (points.length === 1) return points[0];
  const along = pointAlongMarch(points, stepMs, t);
  return along ? along.point : null;
}

/** 有每步耗时时按时间走，自己城池里的格子会更快；否则沿路线匀速。 */
function pointAlongMarch(points, stepMs, t) {
  const { lengths, total } = pathLengths(points);
  const steps = Array.isArray(stepMs) ? stepMs : null;
  if (!steps || steps.length !== Math.max(0, points.length - 1) || total <= 0) {
    return pointOnPath(points, lengths, total, t);
  }
  const timeTotal = stepTimeTotal(steps);
  let remain = Math.max(0, Math.min(1, t)) * timeTotal;
  let geo = 0;
  for (let i = 0; i < steps.length; i += 1) {
    const ms = Math.max(1, Number(steps[i]) || 1);
    const len = lengths[i] || 0.001;
    if (remain <= ms || i === steps.length - 1) {
      geo += len * Math.max(0, Math.min(1, remain / ms));
      break;
    }
    remain -= ms;
    geo += len;
  }
  return pointOnPath(points, lengths, total, geo / total);
}

function cityBattleOf(city) {
  if (!city || !city.id) return null;
  const id = String(city.id);
  const battles = Array.isArray(marchView.battles) ? marchView.battles : [];
  // 堡垒交战也带着所属城池的编号，但不算这座城被攻打，核心点头像继续显示。
  return battles.find((battle) => battle
    && battle.field !== true
    && battle.fortress !== true
    && String(battle.cityId || '') === id) || null;
}

function battleSideRows(battle, side) {
  const key = side === 'defender' ? 'defenderPlayers' : 'attackerPlayers';
  let rows = [];
  if (Array.isArray(battle[key])) {
    rows = battle[key].filter((row) => row && (Number(row.troops) || 0) > 0);
  } else {
    const who = battle[side];
    const troops = Math.max(0, Number(side === 'defender' ? battle.defenderTroops : battle.attackerTroops) || 0);
    if (who && troops > 0) rows = [{ id: who.id, name: who.name, troops, berserkUntil: who.berserkUntil || 0 }];
  }
  // 城池没有守军时兵力为 0，仍要画出城主头像。无主城没有玩家头像。
  if (side === 'defender' && battle && battle.field !== true && battle.cityId) {
    const who = battle.defender;
    const id = who && who.id ? String(who.id) : '';
    if (id && id !== 'NEUTRAL' && !rows.some((row) => String(row.id) === id)) {
      rows = rows.concat([{ id: who.id, name: who.name || '守方', troops: 0, berserkUntil: who.berserkUntil || 0 }]);
    }
  }
  return rows;
}

function battlePartyRows(battle) {
  return ((battle && battle.parties) || []).filter((row) => row && (Number(row.troops) || 0) > 0);
}

function battleCountColor(row) {
  const person = playerById(row && row.id);
  const main = mainCityOf(person);
  return (main && main.color) || (person && person.color) || '#d7e2df';
}

function drawBattleRoleBadge(cx, cy, size, text) {
  const badge = Math.max(9 / camera.scale, size * 0.34);
  const x = cx - size / 2 + badge * 0.58;
  const y = cy - size / 2 + badge * 0.58;
  g.save();
  g.beginPath();
  g.arc(x, y, badge / 2, 0, Math.PI * 2);
  g.fillStyle = text === '守' ? '#1d6b62' : text === '战' ? '#5b3d8a' : '#9a3412';
  g.fill();
  g.lineWidth = 1 / camera.scale;
  g.strokeStyle = 'rgba(255, 248, 230, 0.85)';
  g.stroke();
  g.fillStyle = '#fff8e6';
  g.font = `700 ${Math.max(7 / camera.scale, badge * 0.62)}px "Microsoft YaHei", "Segoe UI", sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, x, y + badge * 0.02);
  g.restore();
}

const battleLossFlash = new Map();

/** 这一拍刚扣过兵的头像，兵数闪一小会儿。没扣的保持原样。 */
function battleTroopFlashing(battle, row, side) {
  const id = String((row && (row.id || row.name)) || '');
  const key = `${battle && battle.id}|${side}|${id}`;
  const troops = Math.max(0, Math.round(Number(row && row.troops) || 0));
  const now = performance.now();
  const prev = battleLossFlash.get(key);
  if (!prev) {
    battleLossFlash.set(key, { troops, until: 0 });
    return false;
  }
  if (troops < prev.troops) prev.until = now + 680;
  prev.troops = troops;
  return prev.until > now;
}

function pruneBattleLossFlash() {
  const live = new Set();
  for (const battle of marchView.battles || []) {
    if (battle && battle.id) live.add(String(battle.id));
  }
  for (const key of battleLossFlash.keys()) {
    if (!live.has(key.slice(0, key.indexOf('|')))) battleLossFlash.delete(key);
  }
}

function drawBattleTroopCount(cx, cy, size, troops, color, flashing, shiftX = 0, unitType = '', labelText = '', labelColor = '') {
  const text = String(Math.max(0, Math.round(Number(troops) || 0)));
  const fontSize = Math.max(8 / camera.scale, Math.min(size * 0.34, size * 0.72 / Math.max(1, text.length * 0.45)));
  const y = cy + size * 0.24;
  cx += shiftX;
  const blink = flashing ? 0.5 + 0.5 * Math.sin(performance.now() / 70) : 1;
  const label = labelText || (unitType ? marchKindLabel(unitType) : '');
  g.save();
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.globalAlpha = flashing ? 0.35 + 0.65 * blink : 1;
  g.lineWidth = 3 / camera.scale;
  g.strokeStyle = 'rgba(6, 13, 14, 0.92)';
  if (label) {
    const labelSize = Math.max(12 / camera.scale, Math.min(size * 0.36, fontSize * 1.2));
    g.font = `700 ${labelSize}px "Microsoft YaHei", "Segoe UI", sans-serif`;
    const labelY = y - (fontSize + labelSize) * 0.52;
    g.strokeText(label, cx, labelY);
    g.fillStyle = labelColor || '#fff6d8';
    g.fillText(label, cx, labelY);
  }
  g.font = `700 ${fontSize}px "Segoe UI", "Microsoft YaHei", sans-serif`;
  g.strokeText(text, cx, y);
  g.fillStyle = flashing && blink > 0.65 ? '#fff4b0' : color;
  g.fillText(text, cx, y);
  g.restore();
}

function battleKindLines(row) {
  const kinds = Array.isArray(row && row.kinds) ? row.kinds.filter((item) => item && Number(item.troops) > 0) : [];
  if (kinds.length) return kinds;
  const troops = Math.max(0, Math.round(Number(row && row.troops) || 0));
  if (troops <= 0) return [];
  return [{ unitType: (row && row.unitType) || 'infantry', troops }];
}

function battleArmyLines(row) {
  if (Array.isArray(row && row.armies) && row.armies.length) {
    return row.armies.filter((item) => item && Number(item.troops) > 0);
  }
  return battleKindLines(row).map((item) => ({ ...item, current: false }));
}

function drawBattleUnitCounts(cx, cy, size, row, color, flashing, shiftX = 0, labelColor = '') {
  const lines = battleArmyLines(row);
  const one = lines.length === 1 ? lines[0] : null;
  if (!one) return;
  drawBattleTroopCount(cx, cy, size, one.troops, color, flashing, shiftX, one.unitType || '', '', labelColor);
}

/** 城防画在城主头像上。无主城没有城主时，落在这一方的第一个头像上。 */
function cityDefenseOwner(battle, row) {
  if (!battle || battle.field === true || !battle.cityId || !row) return false;
  const ownerId = battle.defender && battle.defender.id != null ? String(battle.defender.id) : '';
  return ownerId !== '' && ownerId !== 'NEUTRAL' && String(row.id || '') === ownerId;
}

function defenseStatOf(battle) {
  if (!battle || battle.field === true || !battle.cityId) return null;
  const usesExtra = battle.defenseExtraLeft !== undefined && battle.defenseExtraLeft !== null
    && battle.defenseWallLeft !== undefined && battle.defenseWallLeft !== null;
  if (usesExtra) {
    const extra = Math.max(0, Math.round(Number(battle.defenseExtraLeft) || 0));
    const wall = Math.max(0, Math.round(Number(battle.defenseWallLeft) || 0));
    if (extra + wall > 0) return { kind: 'defense', value: extra + wall, extra, wall, extraMode: true };
    return null;
  }
  const defense = Math.max(0, Math.round(Number(battle.defenseLeft) || 0));
  if (defense > 0) return { kind: 'defense', value: defense, extra: 0, wall: defense, extraMode: false };
  return null;
}

function defenseIconRow(battle, rows) {
  const list = Array.isArray(rows) ? rows : [];
  return list.find((row) => cityDefenseOwner(battle, row))
    || list[0]
    || (battle && battle.defender ? {
      id: battle.defender.id,
      name: battle.defender.name || '守方',
      troops: 0,
      berserkUntil: battle.defender.berserkUntil || 0,
    } : null);
}

function drawBattlePlayerAvatar(row, cx, cy, size, role, tailTipY = null, flashing = false, stat = null) {
  const person = playerById(row.id) || {
    id: row.id,
    name: row.name || role,
    avatar: '',
    color: '',
  };
  const color = battleCountColor(row);
  const showTail = Number.isFinite(tailTipY);
  const centerY = showTail ? tailTipY - size * 0.17 - size / 2 : cy;
  const kindColor = role === '攻' ? '#ff4b4b' : role === '守' ? '#4aa3ff' : '#fff6d8';
  drawAvatarFrame(coreFaceOf(person), cx, centerY, size, showTail ? tailTipY : null, color, showTail);
  if (role === '守') drawBattleRoleBadge(cx, centerY, size, role);
  if (stat && stat.kind === 'defense') {
    drawBattleTroopCount(cx, centerY, size, stat.value, color, flashing, 0, '', '城防', kindColor);
  } else {
    drawBattleUnitCounts(cx, centerY, size, row, color, flashing, 0, kindColor);
  }
  if (berserkActive(row.berserkUntil)) drawBerserkBadge(cx + size * 0.36, centerY - size * 0.36, size * 0.42, true);
}

function armyEntry(row, army, index) {
  return {
    row: {
      ...row,
      troops: army.troops,
      unitType: army.unitType,
      armies: [army],
    },
    stat: null,
    flashId: `${row.id}:${army.unitType}:${index}`,
  };
}

function collapsedSideEntries(battle, rows, role) {
  const defense = role === '守' ? defenseStatOf(battle) : null;
  const focus = collapsedSideFocus(rows.map((row) => ({
    id: row.id,
    armies: battleArmyLines(row),
  })), { defense: defense ? defense.value : 0 });
  if (!focus) return [];
  if (focus.kind === 'defense') {
    const owner = defenseIconRow(battle, rows);
    if (!owner) return [];
    return [{ row: owner, stat: defense, flashId: `${owner.id}:defense` }];
  }
  const row = rows.find((item) => String(item && item.id) === String(focus.id));
  if (!row) return [];
  const lines = battleArmyLines(row);
  const sameArmy = (item) => (item.unitType || 'infantry') === focus.unitType
    && Math.max(0, Math.round(Number(item.troops) || 0)) === focus.troops;
  const army = lines.find((item) => item.current && sameArmy(item))
    || lines.find(sameArmy)
    || lines[0];
  if (!army) return [];
  return [armyEntry(row, army, 'current')];
}

/** 未悬停时攻方、守方各只留一个。悬停后每一支部队各画一个；城防还在时城主头像仍写城防。 */
function battleAvatarEntries(battle, rows, role, expanded) {
  if (!expanded && role !== '战') return collapsedSideEntries(battle, rows, role);
  const entries = [];
  const defense = role === '守' ? defenseStatOf(battle) : null;
  if (defense) {
    const owner = defenseIconRow(battle, rows);
    if (owner) entries.push({ row: owner, stat: defense, flashId: `${owner.id}:defense` });
  }
  rows.forEach((row) => {
    battleArmyLines(row).forEach((army, index) => {
      entries.push(armyEntry(row, army, index));
    });
  });
  return entries;
}

/** 交战用头像。悬停展开后，任何玩家都能看到双方每一支部队的兵种和人数。城池交战指向城主标记，空地交战指向这一格。 */
function drawBattleAvatars(battle, cx, cy, radius, gameMap, now) {
  if (!battle) return false;
  const field = battle.field === true;
  if (!field && !battle.cityId) return false;
  const attackers = battleSideRows(battle, 'attacker');
  const defenders = battleSideRows(battle, 'defender');
  const parties = battlePartyRows(battle);
  pruneBattleLossFlash();
  const expanded = battleHoverId === battle.id;
  const attackEntries = battleAvatarEntries(battle, attackers, '攻', expanded);
  const partyEntries = battleAvatarEntries(battle, parties, '战', expanded);
  const defenseEntries = battleAvatarEntries(battle, defenders, '守', expanded);
  defenseEntries.sort((a, b) => {
    const aWall = a.stat && a.stat.kind === 'defense' ? 0 : 1;
    const bWall = b.stat && b.stat.kind === 'defense' ? 0 : 1;
    return aWall - bWall;
  });
  const entries = attackEntries.concat(partyEntries, defenseEntries);
  const count = entries.length;
  if (!count) return true;
  const base = avatarLayoutSize() * 1.18;
  const size = count > 2 ? base * 0.7 : count > 1 ? base * 0.78 : base;
  let tailTipY = cy;
  if (!field) {
    const cities = gameMap && Array.isArray(gameMap.cities) ? gameMap.cities : [];
    const city = cities.find((item) => item && String(item.id) === String(battle.cityId));
    const marker = cityMarkerMetrics(radius, city && city.level, city);
    tailTipY = cy - marker.half - 5 / camera.scale;
  }
  const gap = size * 0.18;
  const total = count * size + (count - 1) * gap;
  let x = cx - total / 2 + size / 2;
  const paint = (list, role, side) => {
    for (const entry of list) {
      const flashing = battleTroopFlashing(
        battle,
        { ...entry.row, id: entry.flashId, troops: entry.stat ? entry.stat.value : entry.row.troops },
        side,
      );
      drawBattlePlayerAvatar(entry.row, x, 0, size, role, tailTipY, flashing, entry.stat);
      x += size + gap;
    }
  };
  paint(attackEntries, '攻', 'attacker');
  paint(partyEntries, '战', 'party');
  paint(defenseEntries, '守', 'defender');
  const avatarY = tailTipY - size * 0.17 - size / 2;
  const pad = 8;
  addBattleIconHit(
    battle,
    cx * camera.scale + camera.panX,
    avatarY * camera.scale + camera.panY,
    (total / 2) * camera.scale + pad,
    (size / 2) * camera.scale + pad,
  );
  return true;
}

function battleLabel(battle) {
  const attacker = battle.attackerTroops | 0;
  const defender = battle.defenderTroops | 0;
  const parties = battle.parties || [];
  const cachedTroops = battle._labelParties;
  let same = battle._label
    && battle._labelAttacker === attacker
    && battle._labelDefender === defender
    && cachedTroops
    && cachedTroops.length === parties.length;
  if (same) {
    for (let i = 0; i < parties.length; i += 1) {
      const troops = Number(parties[i] && parties[i].troops) || 0;
      if (cachedTroops[i] !== troops) {
        same = false;
        break;
      }
    }
  }
  if (same) return battle._label;
  const parts = [`攻 ${attacker}`, `守 ${defender}`];
  const partyTroops = cachedTroops || [];
  partyTroops.length = parties.length;
  for (let i = 0; i < parties.length; i += 1) {
    const party = parties[i];
    const troops = Number(party && party.troops) || 0;
    partyTroops[i] = troops;
    if (party && troops > 0) parts.push(`${party.name || '第三方'} ${troops}`);
  }
  battle._labelParties = partyTroops;
  battle._labelAttacker = attacker;
  battle._labelDefender = defender;
  battle._label = parts.join(' · ');
  return battle._label;
}

let battleFontKey = -1;
let battleFont = '';

function battleTextFont(scale) {
  const key = Math.round(scale * 100);
  if (key !== battleFontKey) {
    battleFontKey = key;
    battleFont = `${Math.max(9, 11 / scale)}px "Segoe UI", "Microsoft YaHei", sans-serif`;
  }
  return battleFont;
}

function strokePolyline(points, color, width, dash) {
  if (points.length < 2) return;
  g.save();
  g.strokeStyle = color;
  g.lineWidth = width;
  if (dash) g.setLineDash(dash);
  g.beginPath();
  g.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) g.lineTo(points[i].x, points[i].y);
  g.stroke();
  g.restore();
}

function routeCellExists(map, cell) {
  if (!map || !cell || !Number.isInteger(cell.x) || !Number.isInteger(cell.y)) return false;
  if (cell.x < 0 || cell.y < 0 || cell.x >= map.width || cell.y >= map.height) return false;
  const row = map.grid && map.grid[cell.y];
  if (typeof row !== 'string' || cell.x * 2 + 2 > row.length) return false;
  const code = tileCodeAt(row, cell.x);
  return code === EMPTY_CODE || code === '.' || tileIndexOfCode(code) >= 0;
}

/** 同一颜色、同一格子顺序是同一条路线。方向相反或颜色不同仍各算一条。 */
function routeUseKey(path, color) {
  const cells = Array.isArray(path) ? path : [];
  let key = `${color}|${cells.length}`;
  for (let i = 0; i < cells.length; i += 1) {
    const cell = cells[i];
    key += cell ? `|${cell.x},${cell.y}` : '|';
  }
  return key;
}

/** 按相邻格子拆路线。不存在的格子断开，空地和城池格都保留。 */
function eachRouteRun(path, points, draw) {
  if (!path || !points || points.length < 2) return;
  const map = getGameMap();
  let run = [];
  const flush = () => {
    if (run.length > 1) draw(run);
    run = [];
  };
  for (let i = 0; i < points.length; i += 1) {
    const cell = path[i];
    const prev = i > 0 ? path[i - 1] : null;
    const exists = routeCellExists(map, cell);
    const linked = !prev || axialDistance(prev, cell) <= 1;
    if (!exists || !linked) {
      flush();
      if (exists) run.push(points[i]);
      continue;
    }
    run.push(points[i]);
  }
  flush();
}

function drawArrowRun(points, color, alpha) {
  const scale = camera.scale || 1;
  const spacing = 18 / scale;
  const len = 13 / scale;
  const halfW = 5.2 / scale;
  g.save();
  g.globalAlpha *= alpha;
  g.setLineDash([]);
  g.beginPath();
  let count = 0;
  let cursor = spacing * 0.55;
  for (let i = 1; i < points.length; i += 1) {
    const ax = points[i - 1].x;
    const ay = points[i - 1].y;
    const dx = points[i].x - ax;
    const dy = points[i].y - ay;
    const seg = Math.hypot(dx, dy);
    if (seg < 0.001) continue;
    const ux = dx / seg;
    const uy = dy / seg;
    const px = -uy;
    const py = ux;
    while (cursor <= seg) {
      const x = ax + ux * cursor;
      const y = ay + uy * cursor;
      cursor += spacing;
      const tipX = x + ux * len * 0.62;
      const tipY = y + uy * len * 0.62;
      const bx = x - ux * len * 0.38;
      const by = y - uy * len * 0.38;
      g.moveTo(tipX, tipY);
      g.lineTo(bx + px * halfW, by + py * halfW);
      g.lineTo(bx - px * halfW, by - py * halfW);
      g.closePath();
      count += 1;
    }
    cursor -= seg;
  }
  if (count) {
    g.fillStyle = color;
    g.fill();
    g.lineJoin = 'round';
    g.lineWidth = 1.6 / scale;
    g.strokeStyle = 'rgba(4, 10, 11, 0.92)';
    g.stroke();
  }
  g.restore();
}

/** 该玩家正在使用的部队皮肤。空字符串表示画默认方阵，白色换成该玩家颜色。步兵、弓兵、骑兵用同一张。 */
function troopIconOf(march) {
  const player = playerById(march && march.playerId);
  const code = player && player.troopIcon ? String(player.troopIcon) : '';
  return isTroopMarker(code) ? code : '';
}

/** 标记中心对齐到设备像素。城池是纯色底，亚像素圆边和兵种标会隔帧发虚，看起来在闪。 */
function snapMarkerWorld(x, y) {
  if (!g) return { x, y };
  const t = g.getTransform();
  const devX = t.a * x + t.c * y + t.e;
  const devY = t.b * x + t.d * y + t.f;
  const sx = Math.round(devX);
  const sy = Math.round(devY);
  const det = t.a * t.d - t.b * t.c;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-6) return { x, y };
  return {
    x: (t.d * (sx - t.e) - t.c * (sy - t.f)) / det,
    y: (t.a * (sy - t.f) - t.b * (sx - t.e)) / det,
  };
}

function blitMarkerSprite(sprite, worldX, worldY, glide) {
  const t = g.getTransform();
  const rect = crispSpriteRect(
    t.a * worldX + t.c * worldY + t.e,
    t.b * worldX + t.d * worldY + t.f,
    sprite.width,
    sprite.height,
    !glide,
  );
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = 1;
  g.shadowColor = 'transparent';
  g.shadowBlur = 0;
  // 行军按 1:1 贴在亚像素上并打开平滑，只混边缘，不缩放立绘。驻军仍关平滑，避免城池底上发虚。
  g.imageSmoothingEnabled = glide;
  g.drawImage(sprite, rect.x, rect.y);
  g.restore();
}

function drawTroopMarker(item, layout, dotRadius) {
  const glide = item.moving === true;
  if (!glide) {
    const snapped = snapMarkerWorld(item.x, item.y);
    item = { ...item, x: snapped.x, y: snapped.y };
  }
  const cellWidth = layout.radius * Math.sqrt(3);
  const fitted = troopIconLayout(cellWidth, item.crowd);
  const iconSize = fitted.size;
  const crowdScale = cellWidth > 0 ? fitted.size / (cellWidth / 2) : 1;
  const markerRadius = dotRadius * crowdScale;
  const pixelSize = iconSize * (camera.scale || 1) * (dpr || 1);
  const minSprite = item.crowd > 1 ? 4 : 24;
  const sprite = item.iconCode
    ? troopMarkerSprite(item.iconCode, pixelSize, minSprite, item.faceRight)
    : troopDefaultSprite(item.color, pixelSize, minSprite);
  if (item.blink > 0.05) {
    g.beginPath();
    g.arc(item.x, item.y, (sprite ? iconSize * 0.55 : markerRadius) + (4 + 7 * item.blink) * crowdScale, 0, Math.PI * 2);
    g.fillStyle = `rgba(255, 214, 90, ${0.45 * item.blink})`;
    g.fill();
  }
  if (sprite) {
    blitMarkerSprite(sprite, item.x, item.y, glide);
  } else {
    const dot = troopDotSprite(item.color, markerRadius * 2 * (camera.scale || 1) * (dpr || 1) + 4);
    if (dot) {
      blitMarkerSprite(dot, item.x, item.y, glide);
    } else {
      g.beginPath();
      g.arc(item.x, item.y, markerRadius + 1.2 / camera.scale * crowdScale, 0, Math.PI * 2);
      g.fillStyle = 'rgba(4, 10, 11, 0.9)';
      g.fill();
      g.beginPath();
      g.arc(item.x, item.y, markerRadius, 0, Math.PI * 2);
      g.fillStyle = item.blink > 0.05 ? `rgba(255, 230, 140, ${0.35 + 0.65 * item.blink})` : item.color;
      g.fill();
      g.lineWidth = 1.5 / camera.scale;
      g.strokeStyle = item.blink > 0.05 ? '#fff6cf' : '#f6fbf9';
      g.stroke();
    }
  }
  const hitRadius = sprite ? sprite.width / (2 * (dpr || 1)) : 16 * crowdScale;
  addMarkerHit(
    item.march,
    item.x * camera.scale + camera.panX,
    item.y * camera.scale + camera.panY,
    hitRadius,
    item.stackKey || '',
  );
  const badgeRadius = sprite ? iconSize * 0.5 : markerRadius;
  const showKind = marchSharesMyFaction(item.march);
  if (showKind) drawUnitKindBadge(item.x, item.y, badgeRadius, item.march && item.march.unitType);
  if (item.hidden) drawStealthBadge(item.x, item.y, badgeRadius);
  if (item.rush) drawRushBadge(item.x, item.y, badgeRadius, showKind);
  if (item.slow) drawSlowBadge(item.x, item.y, badgeRadius);
  if (item.berserk) drawBerserkBadge(item.x, item.y, badgeRadius);
}

const UNIT_KIND_MARK = { infantry: '步', archer: '弓', cavalry: '骑' };

/** 部队标记右上角的兵种字。有加速标志时，加速标志让到它左边。 */
function drawUnitKindBadge(x, y, radius, unitType) {
  const mark = UNIT_KIND_MARK[unitType] || UNIT_KIND_MARK.infantry;
  const badge = Math.max(8 / camera.scale, radius * 0.72);
  const bx = x + radius * 0.7;
  const by = y - radius * 0.7;
  g.save();
  g.beginPath();
  g.arc(bx, by, badge * 0.58, 0, Math.PI * 2);
  g.fillStyle = unitType === 'archer' ? '#14532d' : unitType === 'cavalry' ? '#a16207' : '#1e3a5f';
  g.fill();
  g.lineWidth = 1 / camera.scale;
  g.strokeStyle = '#f4fff8';
  g.stroke();
  g.fillStyle = '#f4fff8';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `700 ${Math.max(7 / camera.scale, badge * 0.62)}px "Microsoft YaHei", "Segoe UI", sans-serif`;
  g.fillText(mark, bx, by);
  g.restore();
}

/** 隐身部队标记左上角的闭眼标志。只有能看到这支部队的人会画到。 */
function drawStealthBadge(x, y, radius) {
  const badge = Math.max(8 / camera.scale, radius * 0.72);
  const bx = x - radius * 0.72;
  const by = y - radius * 0.72;
  const s = badge * 0.28;
  g.save();
  g.beginPath();
  g.arc(bx, by, badge * 0.58, 0, Math.PI * 2);
  g.fillStyle = '#312e81';
  g.fill();
  g.lineWidth = 1.15 / camera.scale;
  g.strokeStyle = '#e9d5ff';
  g.stroke();
  g.beginPath();
  g.ellipse(bx, by, s * 1.15, s * 0.68, 0, 0, Math.PI * 2);
  g.moveTo(bx - s * 1.25, by + s * 0.9);
  g.lineTo(bx + s * 1.25, by - s * 0.9);
  g.stroke();
  g.restore();
}

/** 万里奔袭作用期内的双箭加速标志。兵种字占着右上角时，加速标志排在它左边。 */
function drawRushBadge(x, y, radius, besideKind = false) {
  const badge = Math.max(8 / camera.scale, radius * 0.72);
  const bx = x + radius * 0.7 - (besideKind ? badge * 1.25 : 0);
  const by = y - radius * 0.7;
  g.save();
  g.beginPath();
  g.arc(bx, by, badge * 0.58, 0, Math.PI * 2);
  g.fillStyle = '#9a3412';
  g.fill();
  g.lineWidth = 1 / camera.scale;
  g.strokeStyle = '#fff4d2';
  g.stroke();
  g.fillStyle = '#fff4d2';
  const s = badge * 0.32;
  const chevron = (offset) => {
    g.beginPath();
    g.moveTo(bx + offset - s * 0.45, by - s);
    g.lineTo(bx + offset + s * 0.55, by);
    g.lineTo(bx + offset - s * 0.45, by + s);
    g.closePath();
    g.fill();
  };
  chevron(-s * 0.42);
  chevron(s * 0.42);
  g.restore();
}

function marchRushActive(march) {
  return (Number(march && march.rushUntil) || 0) > serverNow();
}

function marchBerserkActive(march) {
  return berserkActive(march && march.berserkUntil);
}

function berserkActive(until) {
  return (Number(until) || 0) > serverNow();
}

function battleBerserkUntil(battle) {
  let until = 0;
  const take = (row) => {
    const next = Number(row && row.berserkUntil) || 0;
    if (next > until) until = next;
  };
  if (!battle) return 0;
  take(battle.attacker);
  take(battle.defender);
  for (const row of battle.attackerPlayers || []) take(row);
  for (const row of battle.defenderPlayers || []) take(row);
  for (const row of battle.parties || []) take(row);
  return until;
}

/** 破釜沉舟作用期内的狂暴标志。部队标记放在左下角；交战图标把圆心直接传进来。 */
function drawBerserkBadge(x, y, radius, atPoint = false) {
  const badge = Math.max(8 / camera.scale, radius * 0.72);
  const bx = atPoint ? x : x - radius * 0.7;
  const by = atPoint ? y : y + radius * 0.7;
  const s = badge * 0.34;
  g.save();
  g.beginPath();
  g.arc(bx, by, badge * 0.58, 0, Math.PI * 2);
  g.fillStyle = '#9f1239';
  g.fill();
  g.lineWidth = 1 / camera.scale;
  g.strokeStyle = '#ffe4e6';
  g.stroke();
  g.fillStyle = '#ffe4e6';
  g.beginPath();
  g.moveTo(bx, by - s * 1.25);
  g.quadraticCurveTo(bx + s * 0.85, by - s * 0.15, bx + s * 0.45, by + s * 0.15);
  g.quadraticCurveTo(bx + s * 0.95, by + s * 0.55, bx + s * 0.2, by + s * 1.15);
  g.lineTo(bx - s * 0.2, by + s * 1.15);
  g.quadraticCurveTo(bx - s * 0.95, by + s * 0.55, bx - s * 0.45, by + s * 0.15);
  g.quadraticCurveTo(bx - s * 0.85, by - s * 0.15, bx, by - s * 1.25);
  g.closePath();
  g.fill();
  g.restore();
}

/** 据水断桥减速：向下的双箭头，画在部队标记右下角。 */
function drawSlowBadge(x, y, radius) {
  const badge = Math.max(8 / camera.scale, radius * 0.72);
  const bx = x + radius * 0.7;
  const by = y + radius * 0.7;
  g.save();
  g.beginPath();
  g.arc(bx, by, badge * 0.58, 0, Math.PI * 2);
  g.fillStyle = '#0f3a66';
  g.fill();
  g.lineWidth = 1 / camera.scale;
  g.strokeStyle = '#d7ecff';
  g.stroke();
  g.fillStyle = '#d7ecff';
  const s = badge * 0.3;
  const chevron = (offsetY) => {
    g.beginPath();
    g.moveTo(bx - s, by + offsetY - s * 0.45);
    g.lineTo(bx, by + offsetY + s * 0.55);
    g.lineTo(bx + s, by + offsetY - s * 0.45);
    g.closePath();
    g.fill();
  };
  chevron(-s * 0.55);
  chevron(s * 0.35);
  g.restore();
}

function mapCityIdAt(gameMap, cell) {
  if (!gameMap || !cell) return '';
  const index = cellCityIndex(gameMap, cell.x, cell.y);
  const city = index >= 0 && gameMap.cities ? gameMap.cities[index] : null;
  return city && city.id ? String(city.id) : '';
}

function markerCellAt(layout, gameMap, x, y) {
  const hit = hexAtPoint(layout.hex, x - layout.ox, y - layout.oy);
  if (!hit || hit.x < 0 || hit.y < 0 || hit.x >= gameMap.width || hit.y >= gameMap.height) return null;
  return hit;
}

/** 标记落在仍生效的据水断桥城池里，并且不是释放者本势力。 */
function markerSlowed(march, layout, gameMap, x, y) {
  const cell = markerCellAt(layout, gameMap, x, y);
  const cityId = mapCityIdAt(gameMap, cell);
  if (!cityId) return false;
  const now = serverNow();
  const faction = factionGroupKey(march && march.playerId);
  for (const row of marchView.bridges || []) {
    if (!row || String(row.cityId) !== cityId) continue;
    const from = Number(row.from) || 0;
    const until = Number(row.until) || 0;
    if (now < from || now >= until) continue;
    const key = row.factionKey || (row.factionRootId !== undefined && row.factionRootId !== null ? `f:${row.factionRootId}` : '');
    if (key && key === faction) continue;
    return true;
  }
  return false;
}

function marchMoveProgress(march, path, now) {
  const startAt = Number(march && march.startAt) || 0;
  const arriveAt = Number(march && march.arriveAt) || startAt;
  const duration = Math.max(1, arriveAt - startAt);
  const plain = Math.max(0, Math.min(1, (now - startAt) / duration));
  const windows = mergeBridgeWindows(march && march.bridgeHolds, marchView.bridges);
  const gameMap = getGameMap();
  const cityOf = (cell) => mapCityIdAt(gameMap, cell);
  const faction = factionGroupKey(march && march.playerId);
  if (!windows.length || !bridgeTouches(path, windows, cityOf, faction)) return plain;
  return bridgeHopState(path, march.stepMs, startAt, now, windows, cityOf, faction).progress;
}

/**
 * 行军路线单独一层：箭头、选中高亮和终点圈。不画部队标志。
 * 调用处放在部队标志之前，箭头留在标志下面。
 * 格子顺序和颜色都相同的路线只画一次。至少还有一支行军或返程部队走这条路时保留，最后一支离开后不再画。
 */
function drawMarchRouteLayer(layout, gameMap, now) {
  const marches = Array.isArray(marchView.marches) ? marchView.marches : [];
  if (!marches.length) return;
  const baseWidth = 2.4 / camera.scale;
  const drawnEnds = new Set();
  const routes = new Map();
  for (const march of marches) {
    if (!march || Math.max(0, Number(march.troops) || 0) <= 0) continue;
    if (decoyArmyHeldInCity(march, gameMap)) continue;
    const moving = march.status === 'marching' || march.status === 'returning';
    if (!moving) continue;
    const path = marchRoute(march);
    const movingGeom = marchPathGeom(path, layout);
    const points = movingGeom ? movingGeom.points : [];
    if (points.length < 2) continue;
    const color = marchCityColor(march);
    const highlightAge = now - marchHighlight.startedAt;
    const highlighted = march.id === marchHighlight.id && highlightAge >= 0 && highlightAge < MARCH_HIGHLIGHT_MS;
    const blink = highlighted
      ? 0.5 - 0.5 * Math.cos((highlightAge / MARCH_HIGHLIGHT_MS) * Math.PI * 6)
      : 0;
    const key = routeUseKey(path, color);
    const existing = routes.get(key);
    if (existing) {
      if (blink > existing.blink) existing.blink = blink;
      continue;
    }
    routes.set(key, {
      path,
      points,
      color,
      blink,
      endCell: path[path.length - 1],
    });
  }
  for (const row of routes.values()) {
    eachRouteRun(row.path, row.points, (run) => drawArrowRun(run, row.color, MARCH_ROUTE_ALPHA));
    if (row.blink > 0.05) {
      eachRouteRun(row.path, row.points, (run) => {
        strokePolyline(run, `rgba(255, 226, 120, ${0.85 * row.blink})`, baseWidth + 5.5, null);
      });
    }
    const endCell = row.endCell;
    const endKey = `${row.color}|${endCell ? endCell.x : ''},${endCell ? endCell.y : ''}`;
    if (drawnEnds.has(endKey)) continue;
    drawnEnds.add(endKey);
    const end = row.points[row.points.length - 1];
    hexPath(g, end.x, end.y, layout.radius * 0.92, 1);
    g.strokeStyle = colorWithAlpha(row.color, MARCH_ROUTE_END_ALPHA);
    g.lineWidth = 2 / camera.scale;
    g.stroke();
  }
}

/** 部队标志和交战。路线在上一层已经画完，这里不再画箭头。 */
function drawMarchLayer(layout, gameMap, now, clip = null) {
  resetMarkerHits();
  const marches = Array.isArray(marchView.marches) ? marchView.marches : [];
  const battles = Array.isArray(marchView.battles) ? marchView.battles : [];
  if (!marches.length && !battles.length) return;

  const srvNow = serverNow();
  const dotRadius = Math.max(3.2, layout.radius * 0.16);
  const pendingMarkers = [];
  const crowdOf = emptyCellGarrisonCrowd(gameMap, marches);

  for (const march of marches) {
    // 兵力为 0 的残留部队不绘制，避免地图上留下空标记
    if (Math.max(0, Number(march.troops) || 0) <= 0) continue;
    // 还没派出主城的疑军和守军一样，不在地图上放标记
    if (decoyArmyHeldInCity(march, gameMap)) continue;
    const moving = march.status === 'marching' || march.status === 'returning';
    const parked = march.status === 'garrison';
    if (!moving && !parked) continue;
    const path = marchRoute(march);
    const movingGeom = marchPathGeom(path, layout);
    const points = movingGeom ? movingGeom.points : [];
    if (!points.length) continue;

    const color = marchCityColor(march);
    const highlightAge = now - marchHighlight.startedAt;
    const highlighted =
      march.id === marchHighlight.id && highlightAge >= 0 && highlightAge < MARCH_HIGHLIGHT_MS;
    // 3 个完整闪烁周期：暗 → 亮 → 暗，再重复两次，结束时自动消失
    const blink = highlighted
      ? 0.5 - 0.5 * Math.cos((highlightAge / MARCH_HIGHLIGHT_MS) * Math.PI * 6)
      : 0;

    if (clip && !geomHitsClip(movingGeom, clip)) continue;

    const along = parked ? null : marchMarkerAlong(march, movingGeom, path, srvNow, traveledScratch);
    const marker = placeMarchMarker(layout, getGameMap(), march, movingGeom, along, parked);
    if (marker && !(parked && march.battleId && battles.some((battle) => battle && battle.id === march.battleId))) {
      pendingMarkers.push({
        march,
        x: marker.x,
        y: marker.y,
        blink,
        color,
        iconCode: troopIconOf(march),
        faceRight: !parked && troopFacesRight(points, along && along.index),
        moving,
        crowd: crowdOf ? crowdOf.get(String(march.id)) || 1 : 1,
        rush: marchRushActive(march),
        berserk: marchBerserkActive(march),
        slow: markerSlowed(march, layout, gameMap, marker.x, marker.y),
        hidden: march.hidden === true,
      });
    }
  }

  for (const item of pendingMarkers) {
    drawTroopMarker(item, layout, dotRadius);
  }

  for (const battle of battles) {
    if (!battle.target) continue;
    const cx = layout.ox + layout.hex.centerX(battle.target.x, battle.target.y);
    const cy = layout.oy + layout.hex.centerY(battle.target.y);
    if (clip && (cx + layout.radius < clip.x0 || cx - layout.radius > clip.x1 || cy + layout.radius < clip.y0 || cy - layout.radius > clip.y1)) continue;
    const pulse = 0.5 + 0.5 * Math.sin(now / 260);
    hexPath(g, cx, cy, layout.radius * 1.04, 1.02);
    g.save();
    g.globalAlpha = 0.45 + 0.35 * pulse;
    g.strokeStyle = '#ff685c';
    g.lineWidth = 3 / camera.scale;
    g.stroke();
    g.restore();

    if (drawBattleAvatars(battle, cx, cy, layout.radius, gameMap, now)) continue;

    g.textAlign = 'center';
    g.font = battleTextFont(camera.scale);
    g.lineWidth = 3 / camera.scale;
    g.strokeStyle = 'rgba(6, 13, 14, 0.9)';
    const label = battleLabel(battle);
    g.strokeText(label, cx, cy - layout.radius * 0.75);
    g.fillStyle = '#ffb36b';
    g.fillText(label, cx, cy - layout.radius * 0.75);
  }
}

function playerById(id) {
  return roundRoster.players.find((p) => p && p.id === id) || null;
}

function samePlayer(player) {
  if (!player) return false;
  if (me.id != null && player.id != null && String(player.id) === String(me.id)) return true;
  if (me.uid != null && player.uid != null && String(player.uid) === String(me.uid)) return true;
  const name = String(me.name || '').trim();
  return name.length > 0 && String(player.name || '').trim() === name;
}

function playerHoldsCity(player, cityId) {
  const id = String(cityId || '');
  if (!player || !id) return false;
  if (Array.isArray(player.cities) && player.cities.some((item) => item && String(item.id) === id)) return true;
  return !!(player.city && String(player.city.id) === id);
}

function ownerOfCity(city) {
  if (!city || city.id == null || city.id === '') return null;
  const players = roundRoster.players || [];
  const self = players.find((player) => samePlayer(player) && playerHoldsCity(player, city.id));
  if (self) return self;
  return players.find((player) => playerHoldsCity(player, city.id)) || null;
}

/** 主城、副城、自己占领的高级城池都算自己的城。名册里自己排在别人前面，避免旧归属把城算到别人头上。 */
function cityHeldByMe(city) {
  if (!city || city.id == null || city.id === '') return false;
  const id = String(city.id);
  if ((myCities.list || []).some((item) => item && String(item.id) === id && item.isVassal !== true)) return true;
  return (roundRoster.players || []).some((player) => samePlayer(player) && playerHoldsCity(player, id));
}

function lordOf(player) {
  if (!player) return null;
  const rel = (Array.isArray(relations.list) ? relations.list : []).find(
    (row) => row && row.vassalId === player.id,
  );
  if (!rel) return null;
    return (
    playerById(rel.lordId) || {
      id: rel.lordId,
      name: rel.lordName || '宗主',
      avatar: rel.lordAvatar || '',
      color: rel.lordBadgeColor || '',
      badge: rel.lordBadge || '',
      badgeColor: rel.lordBadgeColor || '',
      badgeTextColor: rel.lordBadgeTextColor || '',
      badgeKey: rel.lordBadgeKey || '',
    }
  );
}

function avatarImage(url) {
  const key = String(url || '');
  if (!key) return null;
  let img = avatarImages.get(key);
  if (!img) {
    img = new Image();
    img.onload = () => {
      if (inGameView()) invalidateStaticMap();
    };
    img.onerror = () => avatarImages.delete(key);
    img.src = key;
    avatarImages.set(key, img);
  }
  return img.complete && img.naturalWidth ? img : null;
}

function roundedRectPath(ctx, x, y, w, h, r) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawCoverImage(img, x, y, w, h) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  const side = Math.min(iw, ih);
  const sx = (iw - side) / 2;
  const sy = (ih - side) / 2;
  g.drawImage(img, sx, sy, side, side, x, y, w, h);
}

/** 方形头像。戴上头像框时，外框保持这个尺寸，头像画在框中间的透明窗里。 */
function drawAvatarFrame(person, cx, cy, size, tailTipY = null, frameColor = '#e6e9df', showTail = true, paintPortrait = null) {
  if (!person) return;
  const frameArt = isAvatarFrame(person.avatarFrame) ? avatarFrameImage(person.avatarFrame) : null;
  const portrait = avatarImage(avatarOf(person));
  if (frameArt) {
    const opening = avatarFrameOpening(person.avatarFrame);
    const frameSize = size;
    const x = cx - frameSize / 2;
    const y = cy - frameSize / 2;
    const bleed = frameSize * 0.02;
    const ox = x + frameSize * opening.x - bleed;
    const oy = y + frameSize * opening.y - bleed;
    const ow = frameSize * opening.w + bleed * 2;
    const oh = frameSize * opening.h + bleed * 2;
    g.save();
    g.beginPath();
    g.rect(ox, oy, ow, oh);
    g.clip();
    if (paintPortrait) {
      g.fillStyle = '#1c302c';
      g.fillRect(ox, oy, ow, oh);
      paintPortrait(ox, oy, ow, oh);
    } else if (portrait) drawCoverImage(portrait, ox, oy, ow, oh);
    else {
      g.fillStyle = '#1c302c';
      g.fillRect(ox, oy, ow, oh);
    }
    g.restore();
    g.save();
    g.shadowColor = 'rgba(0, 0, 0, 0.45)';
    g.shadowBlur = 6 / camera.scale;
    g.shadowOffsetY = 2 / camera.scale;
    g.drawImage(frameArt, x, y, frameSize, frameSize);
    g.restore();
    if (!showTail) return;
    const tailLength = size * 0.17;
    const tipY = Number.isFinite(tailTipY) ? tailTipY : y + frameSize + tailLength;
    const stroke = frameColor || '#e6e9df';
    g.beginPath();
    g.moveTo(cx - size * 0.12, oy + oh - 1);
    g.lineTo(cx + size * 0.12, oy + oh - 1);
    g.lineTo(cx, tipY);
    g.closePath();
    g.fillStyle = stroke;
    g.fill();
    return;
  }
  const half = size / 2;
  const x = cx - half;
  const y = cy - half;
  const img = portrait;
  const stroke = frameColor || '#e6e9df';

  g.save();
  g.shadowColor = 'rgba(0, 0, 0, 0.55)';
  g.shadowBlur = 8 / camera.scale;
  g.shadowOffsetY = 3 / camera.scale;
  roundedRectPath(g, x, y, size, size, size * 0.15);
  g.fillStyle = 'rgba(6, 13, 14, 0.9)';
  g.fill();
  g.restore();

  g.save();
  roundedRectPath(g, x + 1, y + 1, size - 2, size - 2, size * 0.13);
  g.clip();
  if (paintPortrait) {
    g.fillStyle = '#1c302c';
    g.fillRect(x + 1, y + 1, size - 2, size - 2);
    paintPortrait(x + 1, y + 1, size - 2, size - 2);
  } else if (img) {
    drawCoverImage(img, x + 1, y + 1, size - 2, size - 2);
  } else {
    g.fillStyle = '#1c302c';
    g.fillRect(x + 1, y + 1, size - 2, size - 2);
  }
  g.restore();

  roundedRectPath(g, x, y, size, size, size * 0.15);
  g.lineWidth = 1.8 / camera.scale;
  g.strokeStyle = stroke;
  g.stroke();
  roundedRectPath(g, x + 2.4 / camera.scale, y + 2.4 / camera.scale, size - 4.8 / camera.scale, size - 4.8 / camera.scale, size * 0.12);
  g.lineWidth = 1 / camera.scale;
  g.strokeStyle = 'rgba(9, 18, 17, 0.75)';
  g.stroke();

  if (!showTail) return;

  // 底部尖角，指向核心格
  const tailLength = size * 0.17;
  const tipY = Number.isFinite(tailTipY) ? tailTipY : y + size + tailLength;
  g.beginPath();
  g.moveTo(cx - size * 0.12, y + size - 1);
  g.lineTo(cx + size * 0.12, y + size - 1);
  g.lineTo(cx, tipY);
  g.closePath();
  g.fillStyle = stroke;
  g.fill();
  g.lineWidth = 1 / camera.scale;
  g.strokeStyle = 'rgba(9, 18, 17, 0.65)';
  g.stroke();
}

function drawMainCityBadge(frameCx, frameCy, size) {
  const badge = Math.max(11 / camera.scale, size * 0.42);
  const x = frameCx + size * 0.34;
  const y = frameCy - size * 0.34;
  g.save();
  g.beginPath();
  g.arc(x, y, badge / 2, 0, Math.PI * 2);
  g.fillStyle = '#f3c85f';
  g.fill();
  g.lineWidth = 1.2 / camera.scale;
  g.strokeStyle = '#5b3d0a';
  g.stroke();
  g.fillStyle = '#5b3d0a';
  g.font = `700 ${Math.max(8 / camera.scale, badge * 0.62)}px "Microsoft YaHei", "Segoe UI", sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('主', x, y + badge * 0.02);
  g.restore();
}

function cityIsOwnersMain(city, owner) {
  const main = mainCityOf(owner);
  return Boolean(main && city && main.id && city.id && main.id === city.id);
}

/** 宗主链顶端相同即同一势力：自己、宗主、各级附庸和平级附庸。 */
function ownerInMyFaction(owner) {
  if (!owner || !owner.id || !me.id) return false;
  if (owner.id === me.id) return true;
  const parent = new Map();
  for (const row of relations.list || []) {
    if (row && row.vassalId && row.lordId) parent.set(row.vassalId, row.lordId);
  }
  const rootOf = (id) => {
    let cursor = id;
    const seen = new Set();
    while (cursor && parent.has(cursor) && !seen.has(cursor)) {
      seen.add(cursor);
      cursor = parent.get(cursor);
    }
    return cursor;
  };
  return rootOf(owner.id) === rootOf(me.id);
}

/** 领主头像正上方的圆形势力标记。颜色和文字用势力标签，底边贴在头像顶上留一条缝。 */
function drawLordFactionMark(cx, avatarTop, diameter, badge) {
  const r = diameter / 2;
  const gap = 2 / (camera.scale || 1);
  const color = (badge && badge.color) || '#3fe0c8';
  const glyph = String((badge && badge.glyph) || '');
  const cy = avatarTop - gap - r;
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fillStyle = color;
  g.fill();
  g.lineWidth = 1.4 / (camera.scale || 1);
  g.strokeStyle = 'rgba(6, 13, 14, 0.92)';
  g.stroke();
  if (!glyph) return;
  g.fillStyle = (badge && badge.textColor) || '#061312';
  const fontSize = glyph.length > 1 ? r * 0.95 : r * 1.25;
  g.font = `700 ${fontSize}px "Microsoft YaHei", "Segoe UI", sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(glyph, cx, cy + fontSize * 0.04);
}

/** 玩家本局选择的主公。头像优先用主公头像，没有时退回立绘。 */
function chosenLordFace(player) {
  const lord = player && player.lord;
  const url = lord && (lord.avatarUrl || lord.portraitUrl);
  if (!url) return null;
  return {
    avatar: url,
    name: lord.name || '',
    color: player.color || player.badgeColor || '',
  };
}

/** 核心点上画的脸：有主公就画主公，否则画玩家头像。 */
function coreFaceOf(player) {
  const face = chosenLordFace(player);
  if (!face) return player;
  if (player && player.avatarFrame) face.avatarFrame = player.avatarFrame;
  return face;
}

/** 名牌字号跟屏幕走，放大地图时不再被最小字号撑大。电脑和手机各用各的像素。 */
function coreCaptionFontSize() {
  return mapCoreCaptionFontPx(mobileStageOn()) / (camera.scale || 1);
}

function coreCaptionBoxHeight() {
  return coreCaptionFontSize() + 3 / (camera.scale || 1);
}

/** 主公头像下的名牌。【玩家昵称】用金色，后面接主公名。还没选主公时只写昵称。 */
function drawCoreCaption(owner, cx, topY) {
  const playerName = String((owner && (owner.name || owner.id)) || '');
  const lordName = owner && owner.lord && owner.lord.name ? String(owner.lord.name) : '';
  if (!playerName && !lordName) return 0;
  const head = lordName ? `【${playerName}】` : playerName;
  const tail = lordName;
  const fontSize = coreCaptionFontSize();
  const scale = camera.scale || 1;
  g.save();
  g.font = `600 ${fontSize}px "Microsoft YaHei", "Segoe UI", sans-serif`;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  const headW = g.measureText(head).width;
  const tailW = tail ? g.measureText(tail).width : 0;
  const padX = 4 / scale;
  const boxW = headW + tailW + padX * 2;
  const boxH = coreCaptionBoxHeight();
  const boxX = cx - boxW / 2;
  const textY = topY + boxH / 2;
  roundedRectPath(g, boxX, topY, boxW, boxH, 2 / scale);
  g.fillStyle = 'rgba(5, 12, 13, 0.82)';
  g.fill();
  g.lineWidth = 2 / scale;
  g.strokeStyle = 'rgba(6, 13, 14, 0.9)';
  let x = boxX + padX;
  g.strokeText(head, x, textY);
  g.fillStyle = '#f3c85f';
  g.fillText(head, x, textY);
  if (tail) {
    x += headW;
    g.strokeText(tail, x, textY);
    g.fillStyle = '#f6f1e4';
    g.fillText(tail, x, textY);
  }
  g.restore();
  return boxH;
}

function drawAvatarTail(cx, fromY, tipY, frameColor) {
  const stroke = frameColor || '#e6e9df';
  g.beginPath();
  g.moveTo(cx - 5 / camera.scale, fromY);
  g.lineTo(cx + 5 / camera.scale, fromY);
  g.lineTo(cx, tipY);
  g.closePath();
  g.fillStyle = stroke;
  g.fill();
}

/** 城池核心点：城主所选主公的头像，下方写「【玩家昵称】主公名」。领主自己的头像上方也画势力标签；有宗主时标签画在并排的领主头像上。「主」标只出现在己方势力的主城上。 */
function drawCityCoreAvatar(city, layout, cx, cy, marker) {
  if (cityBattleOf(city)) return false;
  const owner = ownerOfCity(city);
  if (!owner) return false;
  const suzerain = lordOf(owner);
  const hasSuzerain = Boolean(suzerain && suzerain.id !== owner.id);
  const base = avatarLayoutSize();
  const size = hasSuzerain ? base * 0.78 : base;
  const tailTipY = cy - marker.half - 5 / camera.scale;
  const tailLength = size * 0.17;
  const gap = 3 / camera.scale;
  const captionH = coreCaptionBoxHeight();
  const captionTop = tailTipY - tailLength - gap - captionH;
  const avatarBottom = captionTop - gap;
  const avatarCenterY = avatarBottom - size / 2;
  const showMainBadge = cityIsOwnersMain(city, owner) && ownerInMyFaction(owner);
  const frame = avatarFrameColor(city, owner);
  const ownerFace = coreFaceOf(owner);

  if (hasSuzerain) {
    const lordX = cx - size * 0.52;
    const ownerX = cx + size * 0.52;
    drawLordFactionMark(lordX, avatarCenterY - size / 2, size * 0.56, badgeForPlayer(suzerain));
    drawAvatarFrame(coreFaceOf(suzerain), lordX, avatarCenterY, size, null, frame, false);
    drawAvatarFrame(ownerFace, ownerX, avatarCenterY, size, null, frame, false);
    if (showMainBadge) drawMainCityBadge(ownerX, avatarCenterY, size);
  } else {
    drawLordFactionMark(cx, avatarCenterY - size / 2, size * 0.56, badgeForPlayer(owner));
    drawAvatarFrame(ownerFace, cx, avatarCenterY, size, null, frame, false);
    if (showMainBadge) drawMainCityBadge(cx, avatarCenterY, size);
  }
  drawCoreCaption(owner, cx, captionTop);
  drawAvatarTail(cx, captionTop + captionH, tailTipY, frame);
  return true;
}

function drawCityNameLabel(name, cx, topY) {
  const text = String(name || '城池');
  const scale = camera.scale || 1;
  const fontSize = mapCityNameFontPx(mobileStageOn()) / scale;
  const padY = 3 / scale;
  g.save();
  g.font = `600 ${fontSize}px "Microsoft YaHei", "Segoe UI", sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const y = topY + fontSize / 2 + padY;
  g.lineWidth = 3 / scale;
  g.strokeStyle = 'rgba(6, 13, 14, 0.92)';
  g.strokeText(text, cx, y);
  g.fillStyle = '#f4d58b';
  g.fillText(text, cx, y);
  g.restore();
}

const ambushHits = [];
let ambushHoverKey = '';
const fortressHits = [];
let fortressHoverKey = '';

function clearAmbushHover() {
  if (!ambushHoverKey) return;
  ambushHoverKey = '';
  markSceneDirty();
}

function drawAmbushMarkers(layout, gameMap) {
  ambushHits.length = 0;
  const traps = myAmbushes.list;
  if (!inGameView() || !layout || !gameMap || !traps.length) return;
  const hex = layout.hex;
  const iconSize = Math.max(22, layout.radius * 1.15);
  const pixelSize = iconSize * (camera.scale || 1) * (dpr || 1);
  const sprite = troopMarkerSprite('ambush', pixelSize, 24);
  for (const trap of traps) {
    const x = Math.round(Number(trap.x));
    const y = Math.round(Number(trap.y));
    if (!Number.isInteger(x) || !Number.isInteger(y)) continue;
    if (x < 0 || y < 0 || x >= gameMap.width || y >= gameMap.height) continue;
    const cx = layout.ox + hex.centerX(x, y);
    const cy = layout.oy + hex.centerY(y);
    if (sprite) {
      const t = g.getTransform();
      const rect = crispSpriteRect(
        t.a * cx + t.c * cy + t.e,
        t.b * cx + t.d * cy + t.f,
        sprite.width,
        sprite.height,
      );
      g.save();
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1;
      g.imageSmoothingEnabled = false;
      g.drawImage(sprite, rect.x, rect.y);
      g.restore();
    } else {
      const r = iconSize * 0.28;
      g.save();
      g.beginPath();
      g.moveTo(cx, cy - r);
      g.lineTo(cx + r, cy);
      g.lineTo(cx, cy + r);
      g.lineTo(cx - r, cy);
      g.closePath();
      g.fillStyle = '#f5d785';
      g.fill();
      g.lineWidth = 1.5 / camera.scale;
      g.strokeStyle = '#1a1206';
      g.stroke();
      g.restore();
    }
    const sx = cx * camera.scale + camera.panX;
    const sy = cy * camera.scale + camera.panY;
    const reach = sprite ? Math.max(14, sprite.width / (2 * (dpr || 1))) : 16;
    ambushHits.push({ key: `${x},${y}`, sx, sy, r: reach });
  }
}

function ambushAtPointer(clientX, clientY) {
  if (!ambushHits.length || !inGameView()) return null;
  const { px, py } = pointerOnCanvas(clientX, clientY);
  let best = null;
  let bestDist = Infinity;
  for (const hit of ambushHits) {
    const dist = Math.hypot(px - hit.sx, py - hit.sy);
    if (dist <= hit.r && dist < bestDist) {
      bestDist = dist;
      best = hit;
    }
  }
  return best;
}

function wrapCanvasLine(text, maxWidth) {
  const source = String(text || '');
  const lines = [];
  let line = '';
  for (const ch of source) {
    const next = line + ch;
    if (line && g.measureText(next).width > maxWidth) {
      lines.push(line);
      line = ch;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

function drawAmbushHoverOverlay() {
  if (!ambushHoverKey || !inGameView()) return;
  const hit = ambushHits.find((item) => item.key === ambushHoverKey);
  if (!hit) {
    ambushHoverKey = '';
    return;
  }
  const name = myAmbushes.name || '愿者上钩';
  const effect = myAmbushes.effect || '敌人走到该格子时固定失去 4 兵，不与兵种克制';
  g.save();
  g.font = '600 12px "Microsoft YaHei", "Segoe UI", sans-serif';
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  const maxText = 220;
  const effectLines = wrapCanvasLine(`技能作用：${effect}`, maxText);
  const titleWidth = g.measureText(name).width;
  const bodyWidth = Math.max(...effectLines.map((line) => g.measureText(line).width));
  const bw = Math.max(titleWidth, bodyWidth) + 18;
  const lineH = 16;
  const bh = 14 + lineH + effectLines.length * lineH;
  const bx = Math.max(4, Math.min(refs.canvas.clientWidth - bw - 4, hit.sx - bw / 2));
  const by = Math.max(4, hit.sy - bh - 12);
  roundedRectPath(g, bx, by, bw, bh, 4);
  g.fillStyle = 'rgba(5, 12, 13, 0.95)';
  g.fill();
  g.lineWidth = 1;
  g.strokeStyle = 'rgba(245, 215, 133, 0.8)';
  g.stroke();
  g.fillStyle = '#f5d785';
  g.fillText(name, bx + 9, by + 14);
  g.fillStyle = '#f6fbf9';
  effectLines.forEach((line, index) => {
    g.fillText(line, bx + 9, by + 14 + lineH * (index + 1));
  });
  g.restore();
}

function fortressRows() {
  return (Array.isArray(marchView.fortresses) ? marchView.fortresses : []).map((row) => {
    if (!row) return row;
    const battle = (marchView.battles || []).find((item) => item && item.fortress && item.fortressKey === `${row.x},${row.y}`);
    if (!battle) return row;
    return {
      ...row,
      absorbLeft: battle.defenseLeft != null ? battle.defenseLeft : row.absorbLeft,
      inBattle: true,
    };
  });
}

function fortressCity(gameMap, cityId) {
  return (gameMap && gameMap.cities || []).find((city) => city && String(city.id) === String(cityId)) || null;
}

function handleFortressPickClick(cell) {
  const gameMap = getGameMap();
  const city = fortressCity(gameMap, fortressPick.cityId);
  const targetIndex = city && gameMap ? gameMap.cities.indexOf(city) : -1;
  const occupied = !!(cell && (
    fortressRows().some((row) => row && row.x === cell.x && row.y === cell.y)
    || estateRows().some((row) => row && row.x === cell.x && row.y === cell.y)
    || (Array.isArray(fortressPick.pending) && fortressPick.pending.includes(`${cell.x},${cell.y}`))
  ));
  const buildingLabel = fortressPick.kind === 'market' ? '市场' : (fortressPick.kind === 'farm' ? '农庄' : '堡垒');
  const allowed = fortressCellAllowed({
    cityIndex: cell ? cellCityIndex(gameMap, cell.x, cell.y) : -1,
    targetIndex,
    core: cell ? cellIsCityCore(gameMap, cell) : false,
    occupied,
  });
  if (!allowed) {
    if (cell && cellIsCityCore(gameMap, cell) && cellCityIndex(gameMap, cell.x, cell.y) === targetIndex) showNotice(`核心格不能建造${buildingLabel}`);
    else if (occupied && cell && cellCityIndex(gameMap, cell.x, cell.y) === targetIndex) showNotice('这一格已经有建筑');
    else showNotice(`请点这座城还没有${buildingLabel}的领地格`);
    return;
  }
  if (!Array.isArray(fortressPick.pending)) fortressPick.pending = [];
  fortressPick.pending.push(`${cell.x},${cell.y}`);
  if (fortressPick.kind === 'farm' || fortressPick.kind === 'market') {
    net.send({ t: 'estate-build', kind: fortressPick.kind, cityId: fortressPick.cityId, x: cell.x, y: cell.y });
  } else {
    net.send({ t: 'fortress-build', cityId: fortressPick.cityId, x: cell.x, y: cell.y });
  }
  if (outdoorPlotsLeft(fortressPick.cityId) <= 0) releaseOutdoorPick();
}

function estateRows() {
  return Array.isArray(marchView.estates) ? marchView.estates : [];
}

function estateAtCell(cell) {
  if (!cell) return null;
  return estateRows().find((row) => row && row.x === cell.x && row.y === cell.y) || null;
}

/** 这座城外建筑属于当前玩家时，点它只当普通格子，不弹劫掠。 */
function estateHeldByMe(row) {
  if (!row || me.id == null) return false;
  const city = fortressCity(getGameMap(), row.cityId);
  const owner = ownerOfCity(city);
  return !!(owner && String(owner.id) === String(me.id));
}

/** 这座城还能放城外建筑的空地数量。核心格、已有建筑和刚点下还没回包的格子都不算。 */
export function outdoorPlotsLeft(cityId) {
  const gameMap = getGameMap();
  if (!gameMap || cityId === undefined || cityId === null || cityId === '') return 0;
  const city = fortressCity(gameMap, cityId);
  const targetIndex = city ? gameMap.cities.indexOf(city) : -1;
  if (targetIndex < 0) return 0;
  let left = 0;
  for (let y = 0; y < gameMap.height; y += 1) {
    for (let x = 0; x < gameMap.width; x += 1) {
      const occupied = fortressRows().some((row) => row && row.x === x && row.y === y)
        || estateRows().some((row) => row && row.x === x && row.y === y)
        || (Array.isArray(fortressPick.pending) && fortressPick.pending.includes(`${x},${y}`));
      if (fortressCellAllowed({
        cityIndex: cellCityIndex(gameMap, x, y),
        targetIndex,
        core: cellIsCityCore(gameMap, { x, y }),
        occupied,
      })) left += 1;
    }
  }
  return left;
}

function hideEstatePlunderTag() {
  const tag = document.getElementById('estatePlunderTag');
  if (tag) tag.hidden = true;
}

function hideCityInfoTag() {
  const tag = document.getElementById('cityInfoTag');
  if (!tag || tag.hidden) return;
  closeCityAidMenu();
  syncCityInfoSwitch(null, false);
  window.dispatchEvent(new CustomEvent('rts:city-info-hidden'));
  tag.classList.remove('is-open');
  const finish = () => {
    if (!tag || tag.classList.contains('is-open')) return;
    tag.hidden = true;
  };
  const onEnd = (event) => {
    if (event.target !== tag || event.propertyName !== 'transform') return;
    tag.removeEventListener('transitionend', onEnd);
    finish();
  };
  tag.addEventListener('transitionend', onEnd);
  window.setTimeout(finish, 280);
}

function rosterCityRecord(cityId) {
  const id = String(cityId || '');
  if (!id) return null;
  for (const player of roundRoster.players || []) {
    const found = (player && player.cities || []).find((city) => city && String(city.id) === id);
    if (found) return found;
  }
  return null;
}

function cityInfoDefenseNow(city) {
  const owned = rosterCityRecord(city && city.id);
  const neutral = (neutralCities.list || []).find((row) => row && String(row.cityId) === String(city && city.id));
  const defense = (owned && owned.defense) || (neutral && neutral.defense) || {};
  const level = Math.max(0, Math.round(Number(defense.level) || 0));
  const max = Math.max(0, Math.round(Number(defense.max) || 0));
  const battle = (marchView.battles || []).find((row) => row
    && !row.field
    && String(row.cityId || '') === String(city && city.id));
  let hp = Math.max(0, Math.round(Number(defense.hp) || 0));
  if (battle) {
    if (battle.defenseWallLeft !== undefined && battle.defenseWallLeft !== null) {
      hp = Math.max(0, Math.round(Number(battle.defenseWallLeft) || 0));
    } else if (battle.defenseExtraLeft == null && battle.defenseLeft !== undefined && battle.defenseLeft !== null) {
      hp = Math.max(0, Math.round(Number(battle.defenseLeft) || 0));
    }
  }
  if (max > 0) hp = Math.min(max, hp);
  return { level, hp, max };
}

function cityInfoTopLevel() {
  const gameMap = getGameMap();
  const cities = gameMap && Array.isArray(gameMap.cities) ? gameMap.cities : [];
  let top = 1;
  for (const city of cities) {
    const level = Math.max(1, Math.round(Number(city && city.level) || 1));
    if (level > top) top = level;
  }
  return top;
}

function cityInfoRole(mapCity, roster) {
  if (roster && roster.isVassal === true) return '附庸';
  if (roster && roster.isMain === true) return '主城';
  const level = Math.max(1, Math.round(Number((roster && roster.level) || (mapCity && mapCity.level)) || 1));
  if (cityInfoTopLevel() > 1 && level >= cityInfoTopLevel()) return '高级城池';
  return roster ? '副城' : '无主';
}

function cityInfoEarns(roster) {
  if (!roster) return true;
  const factor = Number(roster.incomeMultiplier);
  if (Number.isFinite(factor)) return factor > 0;
  const decay = roster.daily && roster.daily.detail ? Number(roster.daily.detail.decayPercent) : NaN;
  if (Number.isFinite(decay)) return decay < 100;
  return true;
}

function ownCitiesForSwitch() {
  return (myCities.list || []).filter((city) => city && city.isVassal !== true);
}

function syncCityInfoSwitch(city, own) {
  const box = document.getElementById('cityInfoSwitch');
  if (!box) return;
  const targets = own && city && !forceGameView
    ? incomeCitySwitchTargets(ownCitiesForSwitch(), city.id, cityInfoEarns, 2)
    : [];
  box.hidden = targets.length === 0;
  const stamp = targets.map((item) => `${item.id}:${item.name || ''}`).join('|');
  if (box.dataset.stamp === stamp) return;
  box.dataset.stamp = stamp;
  box.replaceChildren();
  for (const target of targets) {
    const button = document.createElement('button');
    const name = target.name || '城池';
    button.type = 'button';
    button.dataset.citySwitch = String(target.id);
    button.textContent = name;
    button.title = `切换到「${name}」`;
    button.setAttribute('aria-label', `切换到${name}`);
    box.append(button);
  }
}

function ownMainCity() {
  const list = myCities.list || [];
  const main = list.find((city) => city && city.isMain === true && city.isVassal !== true);
  const fallback = main || list.find((city) => city && city.isVassal !== true) || null;
  return fallback ? mapCityForSwitch(fallback.id) : null;
}

function cityInfoShownCity() {
  const tag = document.getElementById('cityInfoTag');
  if (!tag || tag.hidden) return null;
  return cityFromMapId(tag.dataset.cityId);
}

function focusCityFromInfoBadge() {
  if (!inGameView()) return;
  const shown = cityInfoShownCity();
  const ownMain = ownMainCity();
  const focusId = cityInfoBadgeFocusCityId(
    shown && shown.id,
    shown ? cityInfoIsOwn(shown) : true,
    ownMain && ownMain.id,
  );
  const city = (shown && String(shown.id) === focusId)
    ? shown
    : (ownMain && String(ownMain.id) === focusId ? ownMain : cityFromMapId(focusId));
  if (!city) {
    showNotice(shown && !cityInfoIsOwn(shown) ? '找不到这座城' : '还没有主城');
    return;
  }
  panToCity(city);
  pulseCity(city);
  markSceneDirty();
}

function openOwnCapitalFromMobileButton(options = {}) {
  if (!inGameView()) return;
  const city = ownMainCity();
  if (!city) {
    showNotice('还没有主城');
    return;
  }
  if (attackState.active) setAttackMode(false);
  window.dispatchEvent(new Event('rts:dismiss-info-panels'));
  showCityInfoTag(city);
  selectCityCore(city);
  if (options.pan) panToCity(city);
  pulseCity(city);
  markSceneDirty();
}

const MOBILE_CITY_LONG_PRESS_MS = 480;
const MOBILE_CITY_LONG_PRESS_SLOP = 10;

function bindMobileCityButton(button) {
  let timer = 0;
  let longPressed = false;
  let startX = 0;
  let startY = 0;
  const clearTimer = () => {
    if (!timer) return;
    window.clearTimeout(timer);
    timer = 0;
  };
  button.addEventListener('pointerdown', (event) => {
    if (event.button && event.button !== 0) return;
    event.stopPropagation();
    longPressed = false;
    startX = event.clientX;
    startY = event.clientY;
    clearTimer();
    try {
      if (typeof button.setPointerCapture === 'function') button.setPointerCapture(event.pointerId);
    } catch {
      // 合成指针没有活动 pointer 时捕获失败，长按计时仍要继续
    }
    timer = window.setTimeout(() => {
      timer = 0;
      longPressed = true;
      openOwnCapitalFromMobileButton({ pan: true });
    }, MOBILE_CITY_LONG_PRESS_MS);
  });
  button.addEventListener('pointermove', (event) => {
    if (!timer) return;
    if (Math.hypot(event.clientX - startX, event.clientY - startY) > MOBILE_CITY_LONG_PRESS_SLOP) clearTimer();
  });
  button.addEventListener('pointerup', (event) => {
    event.stopPropagation();
    const held = longPressed;
    clearTimer();
    longPressed = false;
    if (!held) openOwnCapitalFromMobileButton({ pan: false });
  });
  button.addEventListener('pointercancel', () => {
    clearTimer();
    longPressed = false;
  });
  button.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  button.addEventListener('contextmenu', (event) => {
    event.preventDefault();
  });
}

let citySwitchLockUntil = 0;
const CITY_SWITCH_LOCK_MS = 450;

function switchOwnIncomeCity(cityId) {
  const now = Date.now();
  if (now < citySwitchLockUntil) return;
  const city = mapCityForSwitch(cityId);
  if (!city) return;
  const own = cityInfoIsOwn(city)
    || (myCities.list || []).some((item) => item && String(item.id) === String(city.id) && item.isVassal !== true);
  if (!own) return;
  citySwitchLockUntil = Date.now() + CITY_SWITCH_LOCK_MS;
  showCityInfoTag(city);
  selectCityCore(city);
  panToCity(city);
  pulseCity(city);
  markSceneDirty();
  window.dispatchEvent(new CustomEvent('rts:focus-city', {
    detail: { cityId: city.id, x: city.x, y: city.y },
  }));
  if (cityOpsMirror.open) {
    window.dispatchEvent(new CustomEvent('rts:open-city-ops', {
      detail: { cityId: city.id, view: cityOpsMirror.view || 'detail' },
    }));
  }
}

const CITY_INFO_FOOD_TYPES = ['infantry', 'archer', 'cavalry'];
const CITY_INFO_BARRACKS = { infantry: 'barracks', archer: 'archerBarracks', cavalry: 'cavalryBarracks' };

function cityInfoMilitaryFactor(roster, owner) {
  if (!roster || roster.isMain !== true) return 1;
  const military = Math.round(Number(owner && owner.lord && owner.lord.military));
  if (!Number.isFinite(military)) return 1;
  const raw = lobby.config && lobby.config.traitMilitaryPercent;
  const pct = Math.max(0, Math.min(100, Math.round(Number(raw === undefined || raw === null || raw === '' ? 1 : raw) || 0)));
  return Math.max(0, 1 - ((military - 10) * pct) / 100);
}

function cityInfoUpkeepReduce(cityId, type) {
  const buildingId = CITY_INFO_BARRACKS[type];
  const defs = Array.isArray(lobby.buildings) ? lobby.buildings : [];
  const def = defs.find((item) => item && item.id === buildingId);
  const each = Math.max(0, Math.min(100, Math.round(Number(def && def.upkeepReduce) || 0)));
  if (!each || !cityId) return 0;
  const wanted = String(cityId);
  let count = 0;
  for (const entry of myBuildings.completed || []) {
    if (!entry || entry.id !== buildingId || String(entry.cityId || '') !== wanted) continue;
    count += 1;
  }
  return Math.min(100, each * count);
}

function splitFoodByWeight(total, weights) {
  const out = { infantry: 0, archer: 0, cavalry: 0 };
  const sum = CITY_INFO_FOOD_TYPES.reduce((n, type) => n + Math.max(0, Number(weights[type]) || 0), 0);
  if (total <= 0 || sum <= 0) return out;
  const parts = CITY_INFO_FOOD_TYPES.map((type) => {
    const exact = (total * Math.max(0, Number(weights[type]) || 0)) / sum;
    const base = Math.floor(exact);
    out[type] = base;
    return { type, frac: exact - base };
  });
  let left = total - CITY_INFO_FOOD_TYPES.reduce((n, type) => n + out[type], 0);
  parts.sort((a, b) => b.frac - a.frac);
  for (const part of parts) {
    if (left <= 0) break;
    out[part.type] += 1;
    left -= 1;
  }
  return out;
}

function cityInfoFoodByType(roster, owner) {
  const daily = (roster && roster.daily) || {};
  const sent = daily.foodByType;
  if (sent && typeof sent === 'object') {
    return {
      infantry: Math.max(0, Math.round(Number(sent.infantry) || 0)),
      archer: Math.max(0, Math.round(Number(sent.archer) || 0)),
      cavalry: Math.max(0, Math.round(Number(sent.cavalry) || 0)),
    };
  }
  const inside = cityInfoTroops(roster);
  const outside = (roster && roster.outsideTroops) || {};
  const counts = {};
  for (const type of CITY_INFO_FOOD_TYPES) {
    counts[type] = inside[type] + Math.max(0, Math.floor(Number(outside[type]) || 0));
  }
  const perTroop = Math.max(0, Math.floor(Number(lobby.config && lobby.config.troopFoodPerDay) || 0));
  const military = cityInfoMilitaryFactor(roster, owner);
  const weights = { infantry: 0, archer: 0, cavalry: 0 };
  for (const type of CITY_INFO_FOOD_TYPES) {
    const rate = perTroop * (1 - cityInfoUpkeepReduce(roster && roster.id, type) / 100) * military;
    weights[type] = counts[type] > 0 && rate > 0 ? Math.ceil(counts[type] * rate) : 0;
  }
  const total = Math.max(0, Math.round(Number(daily.foodUpkeep) || 0));
  const estimated = weights.infantry + weights.archer + weights.cavalry;
  if (estimated === total) return weights;
  return splitFoodByWeight(total, estimated > 0 ? weights : counts);
}

function neutralInfoTroops(city) {
  const neutral = (neutralCities.list || []).find((row) => row && String(row.cityId) === String(city && city.id));
  if (!neutral) return { infantry: 0, archer: 0, cavalry: 0 };
  const typed = neutral.infantry !== undefined || neutral.archer !== undefined || neutral.cavalry !== undefined;
  if (typed) {
    return {
      infantry: Math.max(0, Math.floor(Number(neutral.infantry) || 0)),
      archer: Math.max(0, Math.floor(Number(neutral.archer) || 0)),
      cavalry: Math.max(0, Math.floor(Number(neutral.cavalry) || 0)),
    };
  }
  return {
    infantry: Math.max(0, Math.floor(Number(neutral.troops) || 0)),
    archer: 0,
    cavalry: 0,
  };
}

function cityInfoTroops(roster) {
  const resources = (roster && roster.resources) || {};
  const typed = resources.infantry !== undefined || resources.archer !== undefined || resources.cavalry !== undefined;
  if (typed) {
    return {
      infantry: Math.max(0, Math.floor(Number(resources.infantry) || 0)),
      archer: Math.max(0, Math.floor(Number(resources.archer) || 0)),
      cavalry: Math.max(0, Math.floor(Number(resources.cavalry) || 0)),
    };
  }
  return {
    infantry: Math.max(0, Math.floor(Number(resources.troops) || 0)),
    archer: 0,
    cavalry: 0,
  };
}

function cityFromMapId(cityId) {
  const gameMap = getGameMap();
  const id = String(cityId || '');
  if (!gameMap || !id) return null;
  return (gameMap.cities || []).find((city) => city && String(city.id) === id) || null;
}

/** 切换按钮上的城：先对地图 id，对不上再用自己名册里的坐标找回地图上的城。 */
function mapCityForSwitch(cityId) {
  const id = String(cityId || '');
  if (!id) return null;
  const fromMap = cityFromMapId(id);
  if (fromMap) return fromMap;
  const roster = (myCities.list || []).find((city) => city && String(city.id) === id) || null;
  if (!roster) return null;
  const gameMap = getGameMap();
  const bySpot = gameMap && Array.isArray(gameMap.cities)
    ? gameMap.cities.find((city) => city && Number(city.x) === Number(roster.x) && Number(city.y) === Number(roster.y))
    : null;
  return bySpot || roster;
}

function selectCityCore(city) {
  if (!city || !Number.isInteger(Number(city.x)) || !Number.isInteger(Number(city.y))) return;
  const x = Number(city.x);
  const y = Number(city.y);
  selected = { x, y };
  if (refs.canvas) refs.canvas.dataset.selected = `${x + 1},${y + 1}`;
}

let cityOpsMirror = { open: false, view: '', cityId: '' };
const cityInfoPaintHooks = [];

/** 城池信息标签刷完后通知。产出说明由城池面板模块填，避免画面模块反向引用。 */
export function onCityInfoPaint(fn) {
  if (typeof fn === 'function') cityInfoPaintHooks.push(fn);
}

/** 从非己方城池信息的攻打打开军事面板后，非己方城池信息保持隐藏。关掉面板也不再打开。 */
let attackCityInfoHold = false;

function cityInfoIsOwn(city) {
  const owner = ownerOfCity(city);
  return cityHeldByMe(city) || !!(owner && me.id != null && String(owner.id) === String(me.id));
}

/** 无主，或城主不在本势力，都算非己方势力。 */
function cityInfoIsForeignFaction(city) {
  if (!city || cityInfoIsOwn(city)) return false;
  const owner = ownerOfCity(city);
  if (!owner || owner.id == null || owner.id === '') return true;
  return factionGroupKey(owner.id) !== factionGroupKey(me.id);
}

function coreCityAt(hit) {
  const gameMap = getGameMap();
  if (!cellIsCityCore(gameMap, hit)) return null;
  const index = cellCityIndex(gameMap, hit.x, hit.y);
  return gameMap && gameMap.cities ? gameMap.cities[index] || null : null;
}

function fitCityInfoBadge() {
  const badge = document.getElementById('cityInfoBadge');
  if (!badge) return;
  const size = 56 * mobileMapUiScale();
  const text = badge.textContent || '';
  badge.style.width = `${size}px`;
  badge.style.height = `${size}px`;
  badge.style.flexBasis = `${size}px`;
  badge.style.alignSelf = 'center';
  badge.style.fontSize = `${mapCityInfoBadgeFontPx(mobileStageOn(), text.length)}px`;
}

function syncCityInfoTools() {
  const tag = document.getElementById('cityInfoTag');
  const tools = document.getElementById('cityInfoTools');
  if (!tools) return;
  const active = cityOpsMirror.open && String(cityOpsMirror.cityId) === String(tag && tag.dataset.cityId || '')
    ? cityOpsMirror.view
    : '';
  for (const button of tools.querySelectorAll('[data-city-view]')) {
    const on = button.dataset.cityView === active;
    button.classList.toggle('is-active', on);
    button.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}

function paintCityInfoDaily(id, value, silent) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove('is-up', 'is-down', 'is-silent');
  if (silent) {
    el.textContent = '无收益';
    el.classList.add('is-silent');
    return;
  }
  const n = Math.round(Number(value) || 0);
  el.textContent = `${n > 0 ? '+' : ''}${n}/天`;
  el.classList.toggle('is-up', n > 0);
  el.classList.toggle('is-down', n < 0);
}

function paintCityInfoFoodCost(id, amount) {
  const el = document.getElementById(id);
  if (!el) return;
  const text = `-${Math.max(0, Math.round(Number(amount) || 0))}`;
  if (el.dataset.resStamp === text && el.querySelector('.res-kind-icon')) return;
  el.dataset.resStamp = text;
  el.classList.add('res-value', 'food');
  el.innerHTML = `${resourceIconHtml('food')}${text}`;
}

function showCityInfoTag(city) {
  const tag = document.getElementById('cityInfoTag');
  if (!tag || !city) return;
  const roster = rosterCityRecord(city.id);
  const owner = ownerOfCity(city);
  const own = cityInfoIsOwn(city);
  if (attackCityInfoHold && attackState.active && !own) {
    hideCityInfoTag();
    return;
  }
  const badge = owner ? badgeForPlayer(owner) : NEUTRAL_BADGE;
  const defense = cityInfoDefenseNow(city);
  const daily = (roster && roster.daily) || {};
  const resources = (roster && roster.resources) || {};
  const troops = roster ? cityInfoTroops(roster) : neutralInfoTroops(city);
  const foodByType = cityInfoFoodByType(roster, owner);
  const setText = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  tag.classList.toggle('is-own', own);
  const badgeEl = document.getElementById('cityInfoBadge');
  if (badgeEl) {
    badgeEl.style.setProperty('--badge-color', badge.color || NEUTRAL_BADGE.color);
    badgeEl.style.setProperty('--badge-text', badge.textColor || NEUTRAL_BADGE.textColor);
    badgeEl.textContent = badge.glyph || NEUTRAL_BADGE.glyph;
    badgeEl.setAttribute('aria-label', own ? '聚焦主城' : '聚焦该城');
  }
  const role = cityInfoRole(city, roster);
  setText('cityInfoRole', role);
  const name = document.getElementById('cityInfoName');
  if (name) {
    name.textContent = (roster && roster.name) || city.name || '城池';
    name.classList.toggle('is-high', role === '高级城池');
    name.classList.toggle('is-own', role !== '高级城池' && own);
    name.classList.toggle('is-other', role !== '高级城池' && !own);
  }
  const lord = document.getElementById('cityInfoLord');
  if (lord) {
    lord.hidden = own;
    lord.textContent = own ? '' : `城主：${owner && owner.name ? owner.name : '无主'}`;
  }
  setText('cityInfoDefense', `${defense.level}级城防：${defense.hp}/${defense.max}`);
  setText('cityInfoMoney', String(Math.max(0, Math.round(Number(resources.money) || 0))));
  setText('cityInfoFood', String(Math.max(0, Math.round(Number(resources.food) || 0))));
  const foodUpkeep = foodByType.infantry + foodByType.archer + foodByType.cavalry;
  const noIncome = own && !cityInfoEarns(roster);
  paintCityInfoDaily('cityInfoMoneyDaily', Math.round(Number(daily.money) || 0), noIncome);
  paintCityInfoDaily('cityInfoFoodDaily', Math.round(Number(daily.food) || 0) - foodUpkeep, noIncome);
  setText('cityInfoInfantry', String(troops.infantry));
  setText('cityInfoArcher', String(troops.archer));
  setText('cityInfoCavalry', String(troops.cavalry));
  paintCityInfoFoodCost('cityInfoInfantryFood', foodByType.infantry);
  paintCityInfoFoodCost('cityInfoArcherFood', foodByType.archer);
  paintCityInfoFoodCost('cityInfoCavalryFood', foodByType.cavalry);
  setText('cityInfoInfantryTip', `步兵数量:${troops.infantry}，每日粮耗${foodByType.infantry}`);
  setText('cityInfoArcherTip', `弓兵数量:${troops.archer}，每日粮耗${foodByType.archer}`);
  setText('cityInfoCavalryTip', `骑兵数量:${troops.cavalry}，每日粮耗${foodByType.cavalry}`);
  for (const fn of cityInfoPaintHooks) fn(roster);
  const label = cityMapActionLabel(city);
  const button = document.getElementById('cityInfoAction');
  if (button) {
    const attackLabel = label === '攻打' || label === '助战' || label === '驰援';
    const ready = attackLabel && cityMapActionReady(city);
    button.hidden = !label;
    button.textContent = label || '攻打';
    button.disabled = attackLabel && !ready;
    button.classList.toggle('is-ready', ready);
    button.title = button.disabled ? (cityMapActionBlock(city) || '无法攻打') : '';
    delete button.dataset.cityAction;
    closeCityAidMenu();
  }
  const head = document.getElementById('cityInfoHead');
  const tools = document.getElementById('cityInfoTools');
  // 自己的城，包括占领来的高级城池，卡片下方都留建筑、管理、运输、计谋。
  if (tools) tools.hidden = !own;
  if (head) head.hidden = !own && !label;
  tag.classList.toggle('has-ops', own);
  tag.dataset.cityId = String(city.id || '');
  syncCityInfoSwitch(city, own);
  const opening = tag.hidden || !tag.classList.contains('is-open');
  tag.hidden = false;
  if (opening) {
    tag.classList.remove('is-open');
    void tag.offsetWidth;
  }
  tag.classList.add('is-open');
  syncCityInfoTools();
  fitCityInfoBadge();
}

/** 打开这座城的城池信息标签。已经开着同一座城时不再重播弹出。 */
export function revealCityInfoTag(cityId) {
  const id = String(cityId || '');
  if (!id) return;
  const tag = document.getElementById('cityInfoTag');
  if (tag && !tag.hidden && tag.classList.contains('is-open') && String(tag.dataset.cityId) === id) return;
  const city = cityFromMapId(id);
  if (!city) return;
  showCityInfoTag(city);
}

export function refreshCityInfoTag() {
  const tag = document.getElementById('cityInfoTag');
  if (!tag || tag.hidden || !tag.classList.contains('is-open')) return;
  if (!inGameView()) {
    hideCityInfoTag();
    return;
  }
  const city = cityFromMapId(tag.dataset.cityId);
  if (!city) {
    hideCityInfoTag();
    return;
  }
  showCityInfoTag(city);
}

function showCityInfoForHit(hit, attackHandled = false) {
  const gameMap = getGameMap();
  if (!cellIsCityCore(gameMap, hit)) {
    hideCityInfoTag();
    return;
  }
  const index = cellCityIndex(gameMap, hit.x, hit.y);
  const city = gameMap && gameMap.cities ? gameMap.cities[index] : null;
  if (!city) {
    hideCityInfoTag();
    return;
  }
  const tag = document.getElementById('cityInfoTag');
  if (tag && !tag.hidden && String(tag.dataset.cityId) === String(city.id)) {
    hideCityInfoTag();
    return;
  }
  showCityInfoTag(city);
  const owner = ownerOfCity(city);
  const closeCityOps = neutralCityClickClosesCityOps({
    cityOpsOpen: true,
    neutral: !owner,
    mapHold: mapClickHoldsInfoPanels(currentMapClickHoldFlags()),
  });
  window.dispatchEvent(new CustomEvent('rts:focus-city', {
    detail: {
      cityId: city.id,
      x: hit.x,
      y: hit.y,
      attackHandled: attackHandled === true,
      closeCityOps,
    },
  }));
}

function showEstatePlunderTag(row, event) {
  const tag = document.getElementById('estatePlunderTag');
  const viewport = refs.canvas && refs.canvas.closest('.game-viewport');
  if (!tag || !viewport || !row) return;
  const label = row.kind === 'market' ? '市场' : '农庄';
  const title = document.getElementById('estatePlunderTitle');
  const meta = document.getElementById('estatePlunderMeta');
  const button = document.getElementById('estatePlunderBtn');
  if (title) title.textContent = row.name || label;
  const left = Math.max(0, Math.round(Number(row.defenseLeft) || 0));
  const max = Math.max(0, Math.round(Number(row.defenseMax) || 0));
  if (meta) meta.textContent = `防御 ${left}/${max}`;
  if (button) {
    button.disabled = left <= 0;
    button.dataset.kind = row.kind || 'farm';
  }
  tag.dataset.x = String(row.x);
  tag.dataset.y = String(row.y);
  tag.hidden = false;
  const rect = viewport.getBoundingClientRect();
  const width = tag.offsetWidth || 160;
  const sx = viewport.clientWidth / (rect.width || viewport.clientWidth);
  const sy = viewport.clientHeight / (rect.height || viewport.clientHeight);
  const leftPx = Math.max(8, Math.min(viewport.clientWidth - width - 8, (event.clientX - rect.left) * sx - width / 2));
  const topPx = Math.max(8, (event.clientY - rect.top) * sy - 44);
  tag.style.left = `${leftPx}px`;
  tag.style.top = `${topPx}px`;
}

function drawEstateMarkers(layout, gameMap) {
  const rows = estateRows();
  if (!inGameView() || !layout || !gameMap || !rows.length) return;
  const hex = layout.hex;
  for (const row of rows) {
    const x = Math.round(Number(row.x));
    const y = Math.round(Number(row.y));
    if (!Number.isInteger(x) || !Number.isInteger(y)) continue;
    const cx = layout.ox + hex.centerX(x, y);
    const cy = layout.oy + hex.centerY(y);
    const broken = Math.round(Number(row.defenseLeft) || 0) <= 0;
    const code = row.kind === 'market' ? '3t' : '12';
    const icon = decorImage(code);
    g.save();
    if (broken) {
      g.filter = 'grayscale(1)';
      g.globalAlpha = 0.7;
    }
    if (icon) drawDecorSprite(g, icon, cx, cy, layout.radius, code);
    else {
      const size = Math.max(8, layout.radius * 0.36);
      g.fillStyle = broken ? '#8d9390' : (row.kind === 'market' ? '#d4a24a' : '#7dbe6a');
      g.beginPath();
      g.arc(cx, cy, size / 2, 0, Math.PI * 2);
      g.fill();
    }
    g.filter = 'none';
    g.restore();
  }
}

const fortressArt = { base: null, flag: null, tinted: new Map() };

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function loadFortressArt() {
  return Promise.all([
    loadImage(`/assets/map/decor/fortress.png?v=${Date.now()}`),
    loadImage(`/assets/map/decor/fortress-flag.png?v=${Date.now()}`),
  ]).then(([base, flag]) => {
    fortressArt.base = base;
    fortressArt.flag = flag;
  });
}

function fortressFlagColor(city) {
  const owner = ownerOfCity(city);
  const cities = (getGameMap() && getGameMap().cities) || [];
  return (owner && (mainOutlineColor(owner, cities) || owner.color)) || (city && city.color) || '#c8a15a';
}

function fortressFlagSprite(color) {
  const src = fortressArt.flag;
  if (!src) return null;
  const key = color || '#c8a15a';
  const cached = fortressArt.tinted.get(key);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = src.width;
  canvas.height = src.height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = key;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(src, 0, 0);
  fortressArt.tinted.set(key, canvas);
  return canvas;
}

function drawFortressIcon(img, cx, cy, radius) {
  const maxW = Math.sqrt(3) * radius * 0.72;
  const maxH = radius * 1.15;
  const scale = Math.min(maxW / img.width, maxH / img.height);
  const dw = img.width * scale;
  const dh = img.height * scale;
  g.drawImage(img, cx - dw / 2, cy + radius * 0.55 - dh, dw, dh);
}

function drawFortressMarkers(layout, gameMap) {
  fortressHits.length = 0;
  const rows = fortressRows();
  if (!inGameView() || !layout || !gameMap || !rows.length) return;
  const hex = layout.hex;
  const icon = decorImage('0c');
  for (const row of rows) {
    const x = Math.round(Number(row.x));
    const y = Math.round(Number(row.y));
    if (!Number.isInteger(x) || !Number.isInteger(y)) continue;
    const cx = layout.ox + hex.centerX(x, y);
    const cy = layout.oy + hex.centerY(y);
    const city = fortressCity(gameMap, row.cityId);
    const broken = Math.round(Number(row.absorbLeft) || 0) <= 0;
    const base = fortressArt.base;
    const flag = base && fortressFlagSprite(fortressFlagColor(city));
    g.save();
    if (broken) {
      g.filter = 'grayscale(1)';
      g.globalAlpha = 0.7;
    }
    if (base) {
      drawFortressIcon(base, cx, cy, layout.radius);
      if (flag) drawFortressIcon(flag, cx, cy, layout.radius);
    } else if (icon) drawDecorSprite(g, icon, cx, cy, layout.radius, '0c');
    else {
      const size = Math.max(8, layout.radius * 0.36);
      g.fillStyle = broken ? '#8d9390' : ((city && city.color) || '#c8a15a');
      g.fillRect(cx - size / 2, cy - size / 2, size, size);
    }
    g.filter = 'none';
    g.restore();
    fortressHits.push({
      key: `${x},${y}`,
      sx: cx * camera.scale + camera.panX,
      sy: cy * camera.scale + camera.panY,
      r: Math.max(18, layout.radius * 0.85),
      row,
      city,
    });
  }
}

function drawFortressHighlight(layout, gameMap, now) {
  if (!fortressHighlight.key || !layout || !gameMap) return;
  const age = now - fortressHighlight.startedAt;
  const duration = fortressHighlight.duration || 1500;
  if (age < 0 || age >= duration) return;
  const [xs, ys] = fortressHighlight.key.split(',');
  const x = Number(xs);
  const y = Number(ys);
  if (!Number.isInteger(x) || !Number.isInteger(y)) return;
  if (x < 0 || y < 0 || x >= gameMap.width || y >= gameMap.height) return;
  const blink = 0.5 - 0.5 * Math.cos((age / duration) * Math.PI * 6);
  const fillAlpha = 0.16 + 0.5 * blink;
  const strokeAlpha = 0.35 + 0.65 * blink;
  const cx = layout.ox + layout.hex.centerX(x, y);
  const cy = layout.oy + layout.hex.centerY(y);
  hexPath(g, cx, cy, layout.radius, 1.04);
  g.fillStyle = `rgba(255, 214, 90, ${fillAlpha})`;
  g.fill();
  hexPath(g, cx, cy, layout.radius, 1.05);
  g.strokeStyle = `rgba(255, 244, 190, ${strokeAlpha})`;
  g.lineWidth = (2.2 + 1.6 * blink) / camera.scale;
  g.stroke();
}

function drawFortressPickHighlight(layout, gameMap, now) {
  if (!fortressPick.active || !layout || !gameMap) return;
  const city = fortressCity(gameMap, fortressPick.cityId);
  const targetIndex = city ? gameMap.cities.indexOf(city) : -1;
  if (targetIndex < 0) return;
  const hex = layout.hex;
  const blink = 0.5 - 0.5 * Math.cos(now / 160);
  const cells = [];
  const occupiedAt = (x, y) => fortressRows().some((row) => row && row.x === x && row.y === y)
    || estateRows().some((row) => row && row.x === x && row.y === y)
    || (Array.isArray(fortressPick.pending) && fortressPick.pending.includes(`${x},${y}`));
  for (let y = 0; y < gameMap.height; y += 1) {
    for (let x = 0; x < gameMap.width; x += 1) {
      if (cellCityIndex(gameMap, x, y) !== targetIndex) continue;
      cells.push({ x, y });
      if (!fortressCellAllowed({
        cityIndex: targetIndex,
        targetIndex,
        core: cellIsCityCore(gameMap, { x, y }),
        occupied: occupiedAt(x, y),
      })) continue;
      const cx = layout.ox + hex.centerX(x, y);
      const cy = layout.oy + hex.centerY(y);
      hexPath(g, cx, cy, layout.radius, 0.92);
      g.fillStyle = `rgba(255, 214, 90, ${0.14 + 0.46 * blink})`;
      g.fill();
      hexPath(g, cx, cy, layout.radius, 0.96);
      g.strokeStyle = `rgba(255, 244, 190, ${0.28 + 0.72 * blink})`;
      g.lineWidth = (1.2 + 1.4 * blink) / camera.scale;
      g.stroke();
    }
  }
  strokeCityInnerOutline(cells, layout.radius, hex, layout.ox, layout.oy, targetIndex, gameMap, '#fff4c2', 0.22 + 0.78 * blink);
}

function fortressAtPointer(clientX, clientY) {
  if (!fortressHits.length || !inGameView()) return null;
  const { px, py } = pointerOnCanvas(clientX, clientY);
  let best = null;
  let bestDist = Infinity;
  for (const hit of fortressHits) {
    const dist = Math.hypot(px - hit.sx, py - hit.sy);
    if (dist <= hit.r && dist < bestDist) {
      bestDist = dist;
      best = hit;
    }
  }
  return best;
}

function drawFortressHoverOverlay() {
  if (!fortressHoverKey || !inGameView()) return;
  const hit = fortressHits.find((item) => item.key === fortressHoverKey);
  if (!hit) {
    fortressHoverKey = '';
    return;
  }
  const left = Math.max(0, Math.round(Number(hit.row.absorbLeft) || 0));
  const max = Math.max(0, Math.round(Number(hit.row.absorbMax) || 0));
  const cityName = (hit.city && hit.city.name) || '城池';
  const title = `${hit.row.name || '堡垒'} ${cityName} ${left}/${max}`;
  const extra = left <= 0 ? '需要修复' : '';
  g.save();
  g.font = '600 12px "Microsoft YaHei", "Segoe UI", sans-serif';
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  const bw = Math.max(g.measureText(title).width, extra ? g.measureText(extra).width : 0) + 18;
  const bh = extra ? 40 : 24;
  const bx = Math.max(4, Math.min(refs.canvas.clientWidth - bw - 4, hit.sx - bw / 2));
  const by = Math.max(4, hit.sy - bh - 12);
  roundedRectPath(g, bx, by, bw, bh, 4);
  g.fillStyle = 'rgba(5, 12, 13, 0.95)';
  g.fill();
  g.strokeStyle = 'rgba(200, 161, 90, 0.8)';
  g.stroke();
  g.fillStyle = '#f5d785';
  g.fillText(title, bx + 9, by + 12);
  if (extra) {
    g.fillStyle = '#f6fbf9';
    g.fillText(extra, bx + 9, by + 28);
  }
  g.restore();
}

/** hover 命中任何行军/驻军标记（包括自己的部队） */
function pointerOnCanvas(clientX, clientY) {
  const c = refs.canvas;
  const rect = c.getBoundingClientRect();
  return {
    px: (clientX - rect.left) * (c.clientWidth / rect.width || 1),
    py: (clientY - rect.top) * (c.clientHeight / rect.height || 1),
  };
}

function hitMarchAt(px, py, maxDist, predicate) {
  let best = null;
  let bestDist = Infinity;
  for (let i = 0; i < markerHitUsed; i += 1) {
    const hit = markerHits[i];
    if (!hit || !hit.march) continue;
    if (predicate && !predicate(hit.march)) continue;
    const dist = Math.hypot(px - hit.sx, py - hit.sy);
    const reach = Math.max(maxDist, Number(hit.r) || 0);
    if (dist <= reach && dist < bestDist) {
      bestDist = dist;
      best = hit.march;
    }
  }
  return best;
}

/** 悬停从最近的标记出发，把图标挨在一起的部队并成一张标签。同一路线上隔开的仍分开。 */
function connectedMarches(hits, startIndex, predicate) {
  const indexes = connectedMarkerIndexes(hits, startIndex);
  const marches = [];
  for (let i = 0; i < indexes.length; i += 1) {
    const hit = hits[indexes[i]];
    if (!hit || !hit.march) continue;
    if (predicate && !predicate(hit.march)) continue;
    marches.push(hit.march);
  }
  return marches;
}

function hitMarchStack(px, py, maxDist, predicate) {
  let best = -1;
  let bestDist = Infinity;
  const hits = [];
  for (let i = 0; i < markerHitUsed; i += 1) {
    const hit = markerHits[i];
    if (!hit || !hit.march) continue;
    if (predicate && !predicate(hit.march)) continue;
    const radius = Math.max(1, Number(hit.r) || maxDist);
    const index = hits.length;
    hits.push({ march: hit.march, x: hit.sx, y: hit.sy, r: radius });
    const dist = Math.hypot(px - hit.sx, py - hit.sy);
    if (dist <= Math.max(maxDist, radius) && dist < bestDist) {
      bestDist = dist;
      best = index;
    }
  }
  if (best < 0) return [];
  return connectedMarches(hits, best, predicate);
}

function marchHoverAtPointer(clientX, clientY) {
  const gameMap = getGameMap();
  if (!gameMap || !inGameView()) return [];
  const marches = Array.isArray(marchView.marches) ? marchView.marches : [];
  if (!marches.length) return [];
  const { px, py } = pointerOnCanvas(clientX, clientY);
  if (markerHitUsed) return hitMarchStack(px, py, 16, null);
  const layout = mapLayout(refs.canvas.clientWidth, refs.canvas.clientHeight, gameMap);
  const srvNow = serverNow();
  const hits = [];
  let best = -1;
  let bestDist = Infinity;
  for (const march of marches) {
    if (Math.max(0, Number(march.troops) || 0) <= 0) continue;
    if (march.status !== 'marching' && march.status !== 'returning' && march.status !== 'garrison') continue;
    const geom = marchPathGeom(marchRoute(march), layout);
    const points = geom ? geom.points : [];
    if (!points.length) continue;
    let marker;
    if (march.status === 'garrison') {
      marker = placeMarchMarker(layout, gameMap, march, geom, null, true);
    } else {
      const along = marchMarkerAlong(march, geom, marchRoute(march), srvNow);
      marker = troopMarkerPoint(layout, gameMap, marchRoute(march), geom, along, false);
    }
    if (!marker) continue;
    const sx = marker.x * camera.scale + camera.panX;
    const sy = marker.y * camera.scale + camera.panY;
    const index = hits.length;
    hits.push({ march, x: sx, y: sy, r: 16 });
    const dist = Math.hypot(px - sx, py - sy);
    if (dist <= 16 && dist < bestDist) {
      bestDist = dist;
      best = index;
    }
  }
  if (best < 0) return [];
  return connectedMarches(hits, best, null);
}

function marchHoverLines(marches) {
  const first = marches[0];
  const owner =
    first.playerName ||
    (playerById(first.playerId) && playerById(first.playerId).name) ||
    first.playerId ||
    '未知部队';
  const roleText = first.role === 'support' ? ' · 援军' : first.status === 'returning' ? ' · 返程' : '';
  const lines = [`所属：${owner}${roleText}`];
  const sourceNames = marches.map((march) => marchSourceCityName(march));
  const sameSource = sourceNames.every((name) => name === sourceNames[0]);
  if (sameSource) lines.push(`来自：${sourceNames[0]}`);
  const sorted = [...marches].sort((a, b) => {
    const rankA = UNIT_HOVER_RANK[a.unitType] ?? 9;
    const rankB = UNIT_HOVER_RANK[b.unitType] ?? 9;
    if (rankA !== rankB) return rankA - rankB;
    return String(a.id).localeCompare(String(b.id));
  });
  const friendly = marches.every((march) => marchSharesMyFaction(march));
  if (!friendly) {
    const names = [];
    let total = 0;
    for (const march of sorted) {
      const troops = Math.max(0, Math.round(Number(march.troops) || 0));
      total += troops;
      const name = String(march.name || '').trim();
      if (name && !names.includes(name)) names.push(name);
    }
    return [names.join('、') || '部队', `兵力：${total}`];
  }
  for (const march of sorted) {
    const troops = Math.max(0, Math.round(Number(march.troops) || 0));
    const decoys = Math.min(troops, Math.max(0, Math.round(Number(march.decoyTroops) || 0)));
    const ownMarch = march.isOwn === true || (me.id && march.playerId === me.id);
    const kind = marchKindLabel(march.unitType);
    const name = String(march.name || '').trim() || '部队';
    let text = ownMarch && decoys > 0
      ? `${name}：${troops - decoys} ${kind} · 疑兵：${decoys}`
      : `${name}：${troops} ${kind}`;
    if (!sameSource) text += ` · ${marchSourceCityName(march)}`;
    lines.push(text);
  }
  return lines;
}

function drawMarchHoverOverlay(now = performance.now()) {
  if (!marchHoverId || !inGameView()) return;
  if (!marchHoverExpired && now - marchHoverStartedAt >= MARCH_HOVER_MS) {
    marchHoverExpired = true;
  }
  if (marchHoverExpired) return;
  const gameMap = getGameMap();
  if (!gameMap) return;
  const ids = String(marchHoverId).split('|').filter(Boolean);
  const listed = Array.isArray(marchView.marches) ? marchView.marches : [];
  const marches = ids.map((id) => listed.find((m) => m.id === id)).filter(Boolean);
  if (!marches.length) {
    marchHoverId = '';
    marchHoverExpired = false;
    return;
  }
  const march = marches[0];
  const layout = mapLayout(refs.canvas.clientWidth, refs.canvas.clientHeight, gameMap);
  const geom = marchPathGeom(marchRoute(march), layout);
  const points = geom ? geom.points : [];
  if (!points.length) return;
  const srvNow = serverNow();
  let marker;
  const route = marchRoute(march);
  if (march.status === 'garrison') {
    marker = placeMarchMarker(layout, gameMap, march, geom, null, true);
  } else {
    const along = marchMarkerAlong(march, geom, route, srvNow);
    marker = troopMarkerPoint(layout, gameMap, route, geom, along, false);
  }
  if (!marker) return;
  const sx = marker.x * camera.scale + camera.panX;
  const sy = marker.y * camera.scale + camera.panY;
  const lines = marchHoverLines(marches);
  g.save();
  g.font = '600 12px "Microsoft YaHei", "Segoe UI", sans-serif';
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  let tw = 0;
  for (const line of lines) tw = Math.max(tw, g.measureText(line).width);
  const bw = tw + 24;
  const bh = 12 + lines.length * 16;
  const bx = Math.max(4, Math.min(refs.canvas.clientWidth - bw - 4, sx - bw / 2));
  const by = Math.max(4, sy - bh - 12);
  roundedRectPath(g, bx, by, bw, bh, 4);
  g.fillStyle = 'rgba(5, 12, 13, 0.95)';
  g.fill();
  g.lineWidth = 1;
  g.strokeStyle = 'rgba(245, 215, 133, 0.8)';
  g.stroke();
  // 用小色点标出这支部队的主城颜色
  g.beginPath();
  g.arc(bx + 9, by + 13, 3, 0, Math.PI * 2);
  g.fillStyle = marchCityColor(march);
  g.fill();
  g.fillStyle = '#f5d785';
  g.fillText(lines[0], bx + 16, by + 13);
  g.fillStyle = '#f6fbf9';
  for (let i = 1; i < lines.length; i += 1) {
    g.fillText(lines[i], bx + 9, by + 13 + i * 16);
  }
  g.restore();
}

function battleIconAtPointer(clientX, clientY) {
  if (!battleIconHitUsed || !inGameView()) return null;
  const { px, py } = pointerOnCanvas(clientX, clientY);
  let best = null;
  let bestDist = Infinity;
  for (let i = 0; i < battleIconHitUsed; i += 1) {
    const hit = battleIconHits[i];
    const dx = Math.abs(px - hit.sx);
    const dy = Math.abs(py - hit.sy);
    if (dx <= hit.halfW && dy <= hit.halfH && dx + dy < bestDist) {
      bestDist = dx + dy;
      best = hit.battle;
    }
  }
  return best;
}

/** 格子实际要画的地形：单格涂色优先；城池外没涂过的格子用地图的非城池区地形。背景图若是非城池区去地形，城外格子不画地形。 */
function terrainCodeForCell(gameMap, x, y) {
  const isCity = (cx, cy) => cellCityIndex(gameMap, cx, cy) >= 0;
  if (!gameMap || x < 0 || y < 0 || x >= gameMap.width || y >= gameMap.height) {
    if (terrainHiddenByBackground(gameMap, x, y, isCity)) return '.';
    const outside = terrainOf(gameMap && gameMap.wildTerrain);
    return outside ? outside.code : '.';
  }
  const terrainRows = Array.isArray(gameMap.terrain) ? gameMap.terrain : [];
  const painted = terrainCodeAt(terrainRows[y] || '', x);
  if (terrainHiddenByBackground(gameMap, x, y, isCity)) return '.';
  if (painted !== '.') return painted;
  if (cellCityIndex(gameMap, x, y) >= 0) return '.';
  const wild = terrainOf(gameMap.wildTerrain);
  return wild ? wild.code : '.';
}

function cellHasCover(gameMap, x, y) {
  const decorRows = Array.isArray(gameMap.decor) ? gameMap.decor : [];
  return terrainCodeForCell(gameMap, x, y) !== '.' || decorCodeAt(decorRows[y] || '', x) !== DECOR_EMPTY;
}

function decoyArmyHeldInCity(march, gameMap) {
  if (!march || march.status !== 'garrison') return false;
  const decoy = march.decoyArmy === true || /-疑军$/.test(String(march.name || ''));
  if (!decoy) return false;
  const cell = march.target || march.from;
  if (!cell) return true;
  return cellCityIndex(gameMap, Number(cell.x), Number(cell.y)) >= 0;
}

function cellCityIndex(gameMap, x, y) {
  if (!gameMap || !Array.isArray(gameMap.grid)) return -1;
  const row = gameMap.grid[y];
  if (!row) return -1;
  return tileIndexOfCode(tileCodeAt(row, x));
}

function cellVisible(cx, cy, radius, clip) {
  if (!clip) return true;
  return cx + radius >= clip.x0 && cx - radius <= clip.x1 && cy + radius * 2.4 >= clip.y0 && cy - radius <= clip.y1;
}

function shieldRemainLabel(until) {
  const now = Date.now() + (Number(roundClock.serverOffsetMs) || 0);
  const left = Math.max(0, Number(until) - now);
  const dayMs = Math.max(1000, (Number(roundClock.daySeconds) || 10) * 1000);
  const days = Math.floor(left / dayMs);
  const rest = left - days * dayMs;
  if (days >= 1) return `${days}天`;
  const sec = Math.max(0, Math.ceil(rest / 1000));
  const minutes = Math.floor(sec / 60);
  const seconds = sec % 60;
  if (minutes > 0) return `${minutes}:${String(seconds).padStart(2, '0')}`;
  return `${seconds}秒`;
}

function drawCellShield(ctx, cx, cy, radius, label) {
  const w = Math.sqrt(3) * radius * 0.46;
  const h = radius * 2 * 0.46;
  const left = cx - w / 2;
  const right = cx + w / 2;
  const top = cy - h / 2;
  const bottom = cy + h / 2;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(left, top + h * 0.22);
  ctx.quadraticCurveTo(cx, top + h * 0.04, right, top + h * 0.22);
  ctx.lineTo(right, top + h * 0.58);
  ctx.quadraticCurveTo(right - w * 0.08, bottom - h * 0.08, cx, bottom - h * 0.02);
  ctx.quadraticCurveTo(left + w * 0.06, bottom - h * 0.02, left, top + h * 0.58);
  ctx.closePath();
  ctx.fillStyle = 'rgba(47, 214, 122, 0.42)';
  ctx.fill();
  ctx.lineWidth = Math.max(1 / camera.scale, radius * 0.045);
  ctx.strokeStyle = '#3dff9a';
  ctx.stroke();
  if (label) {
    ctx.fillStyle = '#f4fff8';
    ctx.font = `700 ${Math.max(radius * 0.2, 1)}px "Microsoft YaHei", "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, cx, cy + h * 0.04);
  }
  ctx.restore();
}

function drawOccupationShields(gameMap, radius, hex, ox, oy) {
  const cities = Array.isArray(gameMap.cities) ? gameMap.cities : [];
  for (const city of cities) {
    const shield = city && occupationShieldOf(city.id);
    if (!shield) continue;
    if (!Number.isInteger(city.x) || !Number.isInteger(city.y)) continue;
    drawCellShield(
      g,
      ox + hex.centerX(city.x, city.y),
      oy + hex.centerY(city.y),
      radius,
      shieldRemainLabel(shield.until),
    );
  }
}

function cityMarkerSpots(gameMap, cities, radius, hex, ox, oy) {
  const spots = [];
  for (const city of cities) {
    if (city.x === null || city.y === null || city.x === undefined || city.y === undefined) continue;
    if (city.x < 0 || city.y < 0 || city.x >= gameMap.width || city.y >= gameMap.height) continue;
    const cx = ox + hex.centerX(city.x, city.y);
    const cy = oy + hex.centerY(city.y);
    const marker = cityMarkerMetrics(radius, city.level, city);
    spots.push({ city, cx, cy, marker });
  }
  return spots;
}

function drawCityBuildings(spots, radius) {
  for (const spot of spots) {
    if (!drawChosenLevelMarker(g, spot.cx, spot.cy, radius, spot.marker.level, spot.city)) {
      drawCityLevelIcon(g, spot.cx, spot.cy, spot.marker.r, spot.marker.level);
    }
  }
}

function drawCityFaces(layout, gameMap, spots, radius, hex, ox, oy) {
  // 盾画在核心点上。头像和城名仍用原来的位置，画在盾和建筑后面。
  drawOccupationShields(gameMap, radius, hex, ox, oy);
  for (const spot of spots) {
    drawCityCoreAvatar(spot.city, layout, spot.cx, spot.cy, spot.marker);
    drawCityNameLabel(spot.city.name || '城池', spot.cx, spot.cy + spot.marker.half + 5 / camera.scale);
  }
}

const OUTLINE_ALPHA = 0.72;
const EMPTY_OUTLINE_ALPHA = 0.5;

function territoryOutlineKey() {
  if (!territoryOutline.active) return 'off';
  return `on|${territoryOutline.lordId}|${territoryOutline.unify ? 1 : 0}|${territoryOutline.memberIds}`;
}

function lordOutlineColor(lordId) {
  const main = mainCityOf(playerById(lordId));
  return (main && main.color) || playerColorOf(lordId) || '';
}

/** 玩家主城在地图上的颜色。副城内轮廓跟这座主城走。 */
function mainOutlineColor(owner, cities) {
  const main = mainCityOf(owner);
  const onMap = main && cities.find((item) => item && main.id && item.id === main.id);
  return (onMap && onMap.color) || (main && main.color) || '';
}

/** 每座城沿领地内侧描一圈半透明线。有主的城用该玩家主城颜色，无人城池用更淡的白色。附属面板打开时只画这一组，并改用领主主城颜色。 */
function drawTerritoryOutlines(gameMap, radius, hex, ox, oy) {
  const cities = Array.isArray(gameMap.cities) ? gameMap.cities : [];
  if (!cities.length || radius < 2) return;
  const groups = [];
  for (let y = 0; y < gameMap.height; y += 1) {
    for (let x = 0; x < gameMap.width; x += 1) {
      const index = cellCityIndex(gameMap, x, y);
      if (index < 0 || !cities[index]) continue;
      let bucket = groups[index];
      if (!bucket) {
        bucket = [];
        groups[index] = bucket;
      }
      bucket.push({ x, y });
    }
  }
  const focus = territoryOutline.active
    ? new Set(String(territoryOutline.memberIds || '').split(',').filter(Boolean))
    : null;
  const lordId = focus ? String(territoryOutline.lordId || '') : '';
  const unified = focus && territoryOutline.unify ? lordOutlineColor(lordId) : '';
  for (let index = 0; index < groups.length; index += 1) {
    const cells = groups[index];
    if (!cells || !cells.length) continue;
    const city = cities[index];
    const owner = ownerOfCity(city);
    const ownerId = owner && owner.id ? String(owner.id) : '';
    if (focus && !focus.has(ownerId)) continue;
    const color = owner
      ? (unified || mainOutlineColor(owner, cities) || (city && city.color) || owner.color || '#3fe0c8')
      : '#ffffff';
    strokeCityInnerOutline(cells, radius, hex, ox, oy, index, gameMap, color, owner ? OUTLINE_ALPHA : EMPTY_OUTLINE_ALPHA);
  }
}

/** 据水断桥持续期间，被选中的城池内轮廓闪烁。所有玩家都画。 */
function drawBridgeOutlines(gameMap, radius, hex, ox, oy, now) {
  const cities = Array.isArray(gameMap.cities) ? gameMap.cities : [];
  const clock = serverNow();
  const wanted = new Set();
  for (const row of marchView.bridges || []) {
    if (!row || row.cityId === undefined || row.cityId === null) continue;
    const from = Number(row.from) || 0;
    const until = Number(row.until) || 0;
    if (clock < from || clock >= until) continue;
    wanted.add(String(row.cityId));
  }
  if (!wanted.size || radius < 2) return;
  const groups = [];
  for (let y = 0; y < gameMap.height; y += 1) {
    for (let x = 0; x < gameMap.width; x += 1) {
      const index = cellCityIndex(gameMap, x, y);
      if (index < 0 || !cities[index] || !wanted.has(String(cities[index].id))) continue;
      let bucket = groups[index];
      if (!bucket) {
        bucket = [];
        groups[index] = bucket;
      }
      bucket.push({ x, y });
    }
  }
  const blink = 0.35 + 0.65 * (0.5 - 0.5 * Math.cos(now / 140));
  for (let index = 0; index < groups.length; index += 1) {
    const cells = groups[index];
    if (!cells || !cells.length) continue;
    strokeCityInnerOutline(cells, radius, hex, ox, oy, index, gameMap, '#fff4c2', 0.25 + 0.75 * blink);
  }
}

function strokeCityInnerOutline(cells, radius, hex, ox, oy, cityIndex, gameMap, color, alpha) {
  const width = radius * 0.22;
  const inset = width * 0.5 + radius * 0.06;
  const same = (x, y) => {
    if (x < 0 || y < 0 || x >= gameMap.width || y >= gameMap.height) return false;
    return cellCityIndex(gameMap, x, y) === cityIndex;
  };
  const loops = innerContours(
    cells,
    radius,
    (x, y) => ({ cx: ox + hex.centerX(x, y), cy: oy + hex.centerY(y) }),
    same,
    inset,
  );
  if (!loops.length) return;
  g.save();
  g.beginPath();
  for (const cell of cells) {
    traceHex(g, ox + hex.centerX(cell.x, cell.y), oy + hex.centerY(cell.y), radius, 1);
  }
  g.clip();
  g.strokeStyle = colorWithAlpha(color, alpha);
  g.lineWidth = width;
  g.lineJoin = 'round';
  g.lineCap = 'round';
  for (const loop of loops) {
    g.beginPath();
    g.moveTo(loop[0].x, loop[0].y);
    for (let i = 1; i < loop.length; i += 1) g.lineTo(loop[i].x, loop[i].y);
    g.closePath();
    g.stroke();
  }
  g.restore();
}

/** clip 有值时跳过视口外的格子。地形、城池、装饰、行军和选中都画在当前画布上。 */
function terrainViewSettled() {
  if (cameraAnimating) return false;
  if (drag && drag.moved) return false;
  return mapTouchState.mode !== 'drag' && mapTouchState.mode !== 'pinch';
}

function drawGameMap(layout, gameMap, now, mode = {}) {
  const { radius, hex, ox, oy } = layout;
  const clip = mode.clip || null;
  const canvas = refs.canvas;
  layout.terrainView = {
    scale: camera.scale || 1,
    dpr,
    panX: camera.panX,
    panY: camera.panY,
    viewW: mode.viewW || (canvas ? canvas.clientWidth : 0),
    viewH: mode.viewH || (canvas ? canvas.clientHeight : 0),
    settled: terrainViewSettled(),
  };

  const cities = Array.isArray(gameMap.cities) ? gameMap.cities : [];

  // 地面层：同材质格子合并后连续平铺，不再逐格贴六边形底图
  const wildBounds = layout.paintBounds;
  drawMapBackground(g, gameMap, layout, (x, y) => cellCityIndex(gameMap, x, y) >= 0, {
    scale: camera.scale || 1,
    panX: camera.panX,
    panY: camera.panY,
    dpr,
  });
  drawGroundBase(g, gameMap, layout, (x, y) => terrainCodeForCell(gameMap, x, y), wildBounds);

  // 没涂地形的城池格子才铺城池颜色。涂了地形的格子只显示贴图。
  const terrainRows = Array.isArray(gameMap.terrain) ? gameMap.terrain : [];
  for (let y = 0; y < gameMap.height; y++) {
    const row = gameMap.grid[y] || '';
    const terrainRow = terrainRows[y] || '';
    for (let x = 0; x < gameMap.width; x++) {
      const cx = ox + hex.centerX(x, y);
      const cy = oy + hex.centerY(y);
      if (!cellVisible(cx, cy, radius, clip)) continue;
      const index = tileIndexOfCode(tileCodeAt(row, x));
      if (index < 0 || terrainCodeAt(terrainRow, x) !== '.') continue;
      g.fillStyle = (cities[index] && cities[index].color) || '#3fe0c8';
      hexPath(g, cx, cy, radius, 1.03);
      g.fill();
    }
  }

  if (radius >= 5) {
    g.strokeStyle = 'rgba(10, 18, 17, 0.55)';
    g.lineWidth = 1 / camera.scale;
    for (let y = 0; y < gameMap.height; y++) {
      for (let x = 0; x < gameMap.width; x++) {
        const cx = ox + hex.centerX(x, y);
        const cy = oy + hex.centerY(y);
        if (!cellVisible(cx, cy, radius, clip)) continue;
        if (cellCityIndex(gameMap, x, y) < 0) continue;
        if (cellHasCover(gameMap, x, y)) continue;
        strokeHexEdges(
          g,
          cx,
          cy,
          radius,
          (edge) => {
            const n = hexEdgeNeighbor(x, y, edge);
            if (n.x < 0 || n.y < 0 || n.x >= gameMap.width || n.y >= gameMap.height) return false;
            return cellHasCover(gameMap, n.x, n.y);
          },
        );
      }
    }
  }

  const feature = wildBounds || { minX: 0, minY: 0, maxX: gameMap.width - 1, maxY: gameMap.height - 1 };
  if (!drawFeatureCover(g, gameMap, layout, (x, y) => terrainCodeForCell(gameMap, x, y), feature)) {
    for (let y = feature.minY; y <= feature.maxY; y++) {
      for (let x = feature.minX; x <= feature.maxX; x++) {
        const cx = ox + hex.centerX(x, y);
        const cy = oy + hex.centerY(y);
        if (!cellVisible(cx, cy, radius, clip)) continue;
        drawNaturalFeature(g, terrainCodeForCell(gameMap, x, y), cx, cy, radius, x, y);
      }
    }
  }

  // 内轮廓贴在地形上，格子建筑、城池建筑和头像都盖住它。
  drawTerritoryOutlines(gameMap, radius, hex, ox, oy);
  drawBridgeOutlines(gameMap, radius, hex, ox, oy, now);

  const decorKeep = (x, y) => !cellHiddenByBackground(gameMap, x, y, (cx, cy) => cellCityIndex(gameMap, cx, cy) >= 0);
  if (!drawDecorCover(g, gameMap, layout, feature, decorKeep)) {
    const decorRows = Array.isArray(gameMap.decor) ? gameMap.decor : [];
    for (let y = feature.minY; y <= feature.maxY; y++) {
      const decorRow = y >= 0 && y < gameMap.height ? (decorRows[y] || '') : '';
      for (let x = feature.minX; x <= feature.maxX; x++) {
        if (x < 0 || y < 0 || x >= gameMap.width || y >= gameMap.height) continue;
        if (!decorKeep(x, y)) continue;
        const cx = ox + hex.centerX(x, y);
        const cy = oy + hex.centerY(y);
        if (!cellVisible(cx, cy, radius, clip)) continue;
        const decorCode = decorCodeAt(decorRow, x);
        const img = decorImage(decorCode);
        if (!img) continue;
        drawDecorSprite(g, img, cx, cy, radius, decorCode);
      }
    }
  }

  // 城池领地闪烁。地形贴图和装饰都画完后再盖一层金色，涂了地形的格子也能看见。
  if (cityPulse.active) {
    const elapsed = Math.max(0, now - cityPulse.startedAt);
    if (elapsed >= CITY_PULSE_MS) {
      cityPulse.active = false;
    } else {
      const t = elapsed / CITY_PULSE_MS;
      const pulse = 0.5 - 0.5 * Math.cos(t * Math.PI * 6);
      const alpha = Math.min(0.92, 0.12 + 0.8 * pulse) * (1 - t);
      for (let y = 0; y < gameMap.height; y++) {
        const row = gameMap.grid[y] || '';
        for (let x = 0; x < gameMap.width; x++) {
          if (tileIndexOfCode(tileCodeAt(row, x)) !== cityPulse.index) continue;
          hexPath(g, ox + hex.centerX(x, y), oy + hex.centerY(y), radius, 1.03);
          g.fillStyle = `rgba(255, 210, 74, ${alpha})`;
          g.fill();
        }
      }
    }
  }

  const citySpots = cityMarkerSpots(gameMap, cities, radius, hex, ox, oy);
  drawCityBuildings(citySpots, radius);

  drawFireWallFlames(gameMap, radius, hex, ox, oy, now);
  drawFortressPickHighlight(layout, gameMap, now);

  drawCityHighlight(gameMap, radius, ox, oy, hex, now);
  drawCityGroupHighlight(gameMap, radius, ox, oy, hex, now);
  drawGiftCityFlash(gameMap, radius, ox, oy, hex, now);
  drawSchemeCityFlash(gameMap, radius, ox, oy, hex, now);

  // 选中的格子：只有城池格可选中；半透明琥珀填充 + 亮边，压在地形之上、不遮住城池星标
  if (
    selected
    && selected.x >= 0
    && selected.y >= 0
    && selected.x < gameMap.width
    && selected.y < gameMap.height
    && cellCityIndex(gameMap, selected.x, selected.y) >= 0
  ) {
    const cx = ox + hex.centerX(selected.x, selected.y);
    const cy = oy + hex.centerY(selected.y);

    hexPath(g, cx, cy, radius, 1.03);
    g.fillStyle = 'rgba(232, 180, 90, 0.22)';
    g.fill();

    hexPath(g, cx, cy, radius, 1.04);
    g.strokeStyle = 'rgba(232, 180, 90, 0.35)';
    g.lineWidth = 5 / camera.scale;
    g.stroke();

    hexPath(g, cx, cy, radius, 1.01);
    g.strokeStyle = '#ffd27a';
    g.lineWidth = 2 / camera.scale;
    g.stroke();
  }

  // 城池建筑、堡垒、农庄和市场先画完。玩家头像和交战图标盖在这些建筑上面。
  drawFortressMarkers(layout, gameMap);
  drawEstateMarkers(layout, gameMap);
  drawFortressHighlight(layout, gameMap, now);
  drawAmbushMarkers(layout, gameMap);
  drawCityFaces(layout, gameMap, citySpots, radius, hex, ox, oy);
}

function drawTroopMarks(layout, gameMap, now, clip = null) {
  const { hex, radius, ox, oy } = layout;
  drawAttackHover(gameMap, radius, ox, oy, hex);
  drawAttackCellFlash(gameMap, radius, ox, oy, hex, now);
  drawMarchRouteLayer(layout, gameMap, now);
  drawMarchLayer(layout, gameMap, now, clip);
}

const ATTACK_HOVER_COLOR = {
  core: 'rgba(61, 214, 110, 0.62)',
  empty: 'rgba(255, 204, 64, 0.62)',
  own: 'rgba(255, 92, 82, 0.66)',
  relief: 'rgba(80, 190, 255, 0.62)',
  assist: 'rgba(255, 166, 61, 0.62)',
  far: 'rgba(140, 148, 160, 0.5)',
  shield: 'rgba(90, 150, 130, 0.42)',
};
const ATTACK_HOVER_STROKE = {
  core: '#3dd66e',
  empty: '#ffcc40',
  own: '#ff5c52',
  relief: '#50beff',
  assist: '#ffa63d',
  far: '#8c94a0',
  shield: '#5a9682',
};

function drawGiftCityFlash(gameMap, radius, ox, oy, hex, now) {
  if (!giftFlash.active || !giftFlash.ids.size) return;
  const cities = Array.isArray(gameMap.cities) ? gameMap.cities : [];
  const blink = 0.5 - 0.5 * Math.cos(now / 260);
  cities.forEach((city) => {
    if (!city || !giftFlash.ids.has(String(city.id))) return;
    const core = city.core && Number.isFinite(city.core.x) && Number.isFinite(city.core.y)
      ? city.core
      : city;
    if (!Number.isFinite(core.x) || !Number.isFinite(core.y)) return;
    if (core.x < 0 || core.y < 0 || core.x >= gameMap.width || core.y >= gameMap.height) return;
    const selected = giftFlash.selectedId && String(city.id) === giftFlash.selectedId;
    const cx = ox + hex.centerX(core.x, core.y);
    const cy = oy + hex.centerY(core.y);
    hexPath(g, cx, cy, radius, 1.04);
    g.fillStyle = selected
      ? `rgba(255, 214, 90, ${0.16 + 0.48 * blink})`
      : 'rgba(61, 214, 110, 0.42)';
    g.fill();
    hexPath(g, cx, cy, radius, 1.05);
    g.strokeStyle = selected
      ? `rgba(255, 244, 190, ${0.35 + 0.65 * blink})`
      : 'rgba(180, 255, 196, 0.9)';
    g.lineWidth = (selected ? 2.2 + 1.6 * blink : 2.4) / camera.scale;
    g.stroke();
  });
}

/** 计谋选城：非己方城池核心绿色闪烁，结束后由 schemeCityPick 清空。 */
function drawSchemeCityFlash(gameMap, radius, ox, oy, hex, now) {
  if (!schemeCityPick.active || !schemeCityPick.ids.size) return;
  const cities = Array.isArray(gameMap.cities) ? gameMap.cities : [];
  const blink = 0.5 - 0.5 * Math.cos(now / 220);
  cities.forEach((city) => {
    if (!city || !schemeCityPick.ids.has(String(city.id))) return;
    const core = city.core && Number.isFinite(city.core.x) && Number.isFinite(city.core.y)
      ? city.core
      : city;
    if (!Number.isFinite(core.x) || !Number.isFinite(core.y)) return;
    if (core.x < 0 || core.y < 0 || core.x >= gameMap.width || core.y >= gameMap.height) return;
    const cx = ox + hex.centerX(core.x, core.y);
    const cy = oy + hex.centerY(core.y);
    hexPath(g, cx, cy, radius, 1.04);
    g.fillStyle = `rgba(61, 214, 110, ${0.16 + 0.42 * blink})`;
    g.fill();
    hexPath(g, cx, cy, radius, 1.05);
    g.strokeStyle = `rgba(186, 255, 198, ${0.4 + 0.6 * blink})`;
    g.lineWidth = (2.2 + 1.4 * blink) / camera.scale;
    g.stroke();
  });
}

function drawFlameIcon(cx, cy, radius, now) {
  if (Math.floor(now / 150) % 2 === 1) return;
  const h = radius * 1.45;
  const w = h * 0.46;
  g.save();
  g.translate(cx, cy - radius * 0.28);
  g.lineJoin = 'round';
  g.lineWidth = Math.max(2.4 / camera.scale, radius * 0.07);
  g.beginPath();
  g.moveTo(0, h * 0.48);
  g.bezierCurveTo(-w * 1.15, h * 0.05, -w * 0.95, -h * 0.28, -w * 0.18, -h * 0.52);
  g.quadraticCurveTo(0, -h * 0.28, w * 0.16, -h * 0.46);
  g.bezierCurveTo(w * 0.95, -h * 0.12, w * 1.2, h * 0.12, 0, h * 0.48);
  g.closePath();
  g.fillStyle = '#ff4a00';
  g.strokeStyle = '#2a0c00';
  g.fill();
  g.stroke();
  g.beginPath();
  g.moveTo(0, h * 0.32);
  g.bezierCurveTo(-w * 0.48, h * 0.04, -w * 0.34, -h * 0.16, 0, -h * 0.24);
  g.bezierCurveTo(w * 0.28, -h * 0.08, w * 0.46, h * 0.08, 0, h * 0.32);
  g.closePath();
  g.fillStyle = '#ffe27a';
  g.strokeStyle = '#ff8a1e';
  g.lineWidth = Math.max(1.2 / camera.scale, radius * 0.035);
  g.fill();
  g.stroke();
  g.restore();
}

function drawFireWallFlames(gameMap, radius, hex, ox, oy, now) {
  if (!fireWallFlashes.length) return;
  const cities = Array.isArray(gameMap.cities) ? gameMap.cities : [];
  for (const row of fireWallFlashes) {
    if (!row || row.until <= now) continue;
    const city = cities.find((item) => item && String(item.id) === row.id);
    const core = city && Number.isFinite(city.x) && Number.isFinite(city.y)
      ? city
      : (city && city.core && Number.isFinite(city.core.x) && Number.isFinite(city.core.y) ? city.core : null);
    if (!core || !Number.isFinite(core.x) || !Number.isFinite(core.y)) continue;
    if (core.x < 0 || core.y < 0 || core.x >= gameMap.width || core.y >= gameMap.height) continue;
    drawFlameIcon(ox + hex.centerX(core.x, core.y), oy + hex.centerY(core.y), radius, now);
  }
}

function fireWallFlashLive(now) {
  let live = false;
  for (let i = fireWallFlashes.length - 1; i >= 0; i -= 1) {
    if (fireWallFlashes[i].until <= now) {
      fireWallFlashes.splice(i, 1);
      sceneDirty = true;
    } else {
      live = true;
    }
  }
  return live;
}

function flashFireWallCities(cityIds, ms) {
  const until = performance.now() + (Number(ms) > 0 ? Number(ms) : FIRE_WALL_FLASH_MS);
  for (const id of Array.isArray(cityIds) ? cityIds : []) {
    const key = String(id || '');
    if (!key) continue;
    const row = fireWallFlashes.find((item) => item.id === key);
    if (row) row.until = until;
    else fireWallFlashes.push({ id: key, until });
  }
  if (fireWallFlashes.length) sceneDirty = true;
}

net.on('fire-wall-flash', (msg) => {
  flashFireWallCities(msg && msg.cityIds, msg && msg.ms);
});

function drawCityGroupHighlight(gameMap, radius, ox, oy, hex, now) {
  if (!cityGroupHighlight.ids.size) return;
  const age = now - cityGroupHighlight.startedAt;
  const duration = cityGroupHighlight.duration || 2000;
  if (age < 0 || age >= duration) return;
  const cities = Array.isArray(gameMap.cities) ? gameMap.cities : [];
  const cycles = cityGroupHighlight.strong ? 10 : 6;
  const blink = 0.5 - 0.5 * Math.cos((age / duration) * Math.PI * cycles);
  const fillAlpha = (cityGroupHighlight.strong ? 0.28 : 0.16) + 0.55 * blink;
  const strokeAlpha = 0.45 + 0.55 * blink;
  for (const city of cities) {
    if (!city || !cityGroupHighlight.ids.has(String(city.id))) continue;
    const core = city.core && Number.isFinite(city.core.x) && Number.isFinite(city.core.y) ? city.core : city;
    if (!core || !Number.isFinite(core.x) || !Number.isFinite(core.y)) continue;
    if (core.x < 0 || core.y < 0 || core.x >= gameMap.width || core.y >= gameMap.height) continue;
    const cx = ox + hex.centerX(core.x, core.y);
    const cy = oy + hex.centerY(core.y);
    hexPath(g, cx, cy, radius, 1.04);
    g.fillStyle = `rgba(255, 214, 90, ${fillAlpha})`;
    g.fill();
    hexPath(g, cx, cy, radius, cityGroupHighlight.strong ? 1.35 : 1.05);
    g.strokeStyle = `rgba(255, 244, 190, ${strokeAlpha})`;
    g.lineWidth = ((cityGroupHighlight.strong ? 3.4 : 2.2) + 2.2 * blink) / camera.scale;
    g.stroke();
    if (!cityGroupHighlight.strong) continue;
    hexPath(g, cx, cy, radius, 1.85);
    g.strokeStyle = `rgba(255, 186, 48, ${0.25 + 0.6 * blink})`;
    g.lineWidth = (2.4 + 1.8 * blink) / camera.scale;
    g.stroke();
  }
}

function drawCityHighlight(gameMap, radius, ox, oy, hex, now) {
  if (!cityHighlight.id) return;
  const age = now - cityHighlight.startedAt;
  const duration = cityHighlight.duration || MARCH_HIGHLIGHT_MS;
  if (age < 0 || age >= duration) return;
  const cities = Array.isArray(gameMap.cities) ? gameMap.cities : [];
  const city = cities.find((item) => item && String(item.id) === cityHighlight.id);
  const core = city && city.core && Number.isFinite(city.core.x) && Number.isFinite(city.core.y)
    ? city.core
    : city;
  if (!core || !Number.isFinite(core.x) || !Number.isFinite(core.y)) return;
  if (core.x < 0 || core.y < 0 || core.x >= gameMap.width || core.y >= gameMap.height) return;
  const blink = 0.5 - 0.5 * Math.cos((age / duration) * Math.PI * 6);
  const fillAlpha = 0.16 + 0.5 * blink;
  const strokeAlpha = 0.35 + 0.65 * blink;
  const cx = ox + hex.centerX(core.x, core.y);
  const cy = oy + hex.centerY(core.y);
  hexPath(g, cx, cy, radius, 1.04);
  g.fillStyle = `rgba(255, 214, 90, ${fillAlpha})`;
  g.fill();
  hexPath(g, cx, cy, radius, 1.05);
  g.strokeStyle = `rgba(255, 244, 190, ${strokeAlpha})`;
  g.lineWidth = (2.2 + 1.6 * blink) / camera.scale;
  g.stroke();
}

/**
 * 左键选中的攻打格：高亮并持续闪烁。
 * 取消攻打后不再画；出征后的格子由 attackFlashCells 保留到交战结束。
 */
function drawAttackCellFlash(gameMap, radius, ox, oy, hex, now) {
  const cells = attackFlashCells();
  if (!cells.length) return;
  const blink = 0.5 + 0.5 * Math.sin(now / 120);
  const fillAlpha = 0.16 + 0.5 * blink;
  const strokeAlpha = 0.35 + 0.65 * blink;
  for (const cell of cells) {
    if (cell.x < 0 || cell.y < 0 || cell.x >= gameMap.width || cell.y >= gameMap.height) continue;
    const cx = ox + hex.centerX(cell.x, cell.y);
    const cy = oy + hex.centerY(cell.y);
    hexPath(g, cx, cy, radius, 1.04);
    g.fillStyle = `rgba(255, 214, 90, ${fillAlpha})`;
    g.fill();
    hexPath(g, cx, cy, radius, 1.05);
    g.strokeStyle = `rgba(255, 244, 190, ${strokeAlpha})`;
    g.lineWidth = (2.2 + 1.6 * blink) / camera.scale;
    g.stroke();
  }
}

/** 攻打模式：悬停格按核心 / 空格 / 己方核心着色 */
function drawAttackHover(gameMap, radius, ox, oy, hex) {
  if (!attackState.active || !attackHover) return;
  const { x, y } = attackHover;
  if (x < 0 || y < 0 || x >= gameMap.width || y >= gameMap.height) return;
  const kind = attackHoverKind(x, y);
  if (kind === 'off') return;
  const cx = ox + hex.centerX(x, y);
  const cy = oy + hex.centerY(y);
  hexPath(g, cx, cy, radius, 1.03);
  g.fillStyle = ATTACK_HOVER_COLOR[kind] || ATTACK_HOVER_COLOR.empty;
  g.fill();
  hexPath(g, cx, cy, radius, 1.02);
  g.strokeStyle = ATTACK_HOVER_STROKE[kind] || ATTACK_HOVER_STROKE.empty;
  g.lineWidth = 2 / camera.scale;
  g.stroke();
}

/** 画布右上角不再显示选中格/点击提示 */

const sceneMode = { clip: null };
const clipBox = { x0: 0, y0: 0, x1: 0, y1: 0 };

function layoutClip(w, h, layout) {
  const pad = layout.radius * 4;
  const scale = camera.scale || 1;
  clipBox.x0 = (0 - camera.panX) / scale - pad;
  clipBox.y0 = (0 - camera.panY) / scale - pad;
  clipBox.x1 = (w - camera.panX) / scale + pad;
  clipBox.y1 = (h - camera.panY) / scale + pad;
  return clipBox;
}

function layeredTroops() {
  return !forceGameView && !!gTroop && !!refs.troopCanvas;
}

function clearTroopCanvas() {
  if (!gTroop || !refs.troopCanvas) return;
  const prev = g;
  g = gTroop;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, refs.troopCanvas.width, refs.troopCanvas.height);
  g = prev;
}

function prepareMatchView(now) {
  const c = refs.canvas;
  const w = c.clientWidth;
  const h = c.clientHeight;
  const gameMap = getGameMap();
  if (!gameMap) return null;
  const layout = mapLayout(w, h, gameMap);

  if (!forceGameView && cityPulse.pending) {
    cityPulse.startedAt = now;
    cityPulse.pending = false;
  }

  const mapKey = `${gameMap.id || gameMap.name || ''}|${gameMap.width}x${gameMap.height}`;
  if (!forceGameView && selectedMapKey !== mapKey) {
    selectedMapKey = mapKey;
    selected = null;
    resetCamera();
    if (mobileStageOn() && w >= 2 && h >= 2) {
      const centered = centerCameraOnMap(w, h, layout, camera.scale);
      camera.panX = centered.panX;
      camera.panY = centered.panY;
      camera.targetPanX = centered.panX;
      camera.targetPanY = centered.panY;
    }
  }
  if (!forceGameView) applyPendingCityFocus(w, h, layout, gameMap);

  const clamped = clampCamera(camera.panX, camera.panY, camera.scale, w, h, layout);
  camera.panX = clamped.panX;
  camera.panY = clamped.panY;
  sceneMode.clip = layoutClip(w, h, layout);
  return { gameMap, layout, w, h };
}

function writeMapCameraDataset(canvas) {
  if (!canvas) return;
  const zoomText = camera.scale.toFixed(2);
  const panText = `${Math.round(camera.panX)},${Math.round(camera.panY)}`;
  if (canvas.dataset.zoom !== zoomText) canvas.dataset.zoom = zoomText;
  if (canvas.dataset.pan !== panText) canvas.dataset.pan = panText;
}

function paintMatchMap(ctx, viewW, viewH, panX, panY, now, layout, gameMap) {
  const prevPanX = camera.panX;
  const prevPanY = camera.panY;
  const prevG = g;
  camera.panX = panX;
  camera.panY = panY;
  g = ctx;
  try {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0a1211';
    ctx.fillRect(0, 0, viewW, viewH);
    sceneMode.clip = layoutClip(viewW, viewH, layout);
    sceneMode.viewW = viewW;
    sceneMode.viewH = viewH;
    ctx.save();
    ctx.translate(panX, panY);
    ctx.scale(camera.scale, camera.scale);
    drawGameMap(layout, gameMap, now, sceneMode);
    if (!layeredTroops()) drawTroopMarks(layout, gameMap, now, sceneMode.clip);
    ctx.restore();
  } finally {
    camera.panX = prevPanX;
    camera.panY = prevPanY;
    g = prevG;
    sceneMode.viewW = 0;
    sceneMode.viewH = 0;
  }
}

function ensureMapPanCacheCanvas(cssW, cssH) {
  if (!mapPanCacheCanvas) mapPanCacheCanvas = document.createElement('canvas');
  const sized = clampCanvasSize(Math.floor(cssW * dpr), Math.floor(cssH * dpr), canvasSizeLimit());
  const pixelW = sized.width;
  const pixelH = sized.height;
  if (mapPanCacheCanvas.width !== pixelW) mapPanCacheCanvas.width = pixelW;
  if (mapPanCacheCanvas.height !== pixelH) mapPanCacheCanvas.height = pixelH;
  return mapPanCacheCanvas;
}

function rebuildMapPanCache(now, layout, gameMap, w, h) {
  const pad = mapPanPad(w, h);
  const cacheW = w + pad * 2;
  const cacheH = h + pad * 2;
  const canvas = ensureMapPanCacheCanvas(cacheW, cacheH);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  paintMatchMap(ctx, cacheW, cacheH, camera.panX + pad, camera.panY + pad, now, layout, gameMap);
  mapPanCache = {
    canvas,
    panX: camera.panX,
    panY: camera.panY,
    scale: camera.scale,
    dpr,
    width: w,
    height: h,
    pad,
  };
  return mapPanCache;
}

function blitMapPanCache() {
  const c = refs.canvas;
  if (!c || !mapPanCache || !mapPanCache.canvas || !g) return false;
  const origin = mapPanCacheBlitOrigin(mapPanCache, camera.panX, camera.panY);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, c.width, c.height);
  g.drawImage(
    mapPanCache.canvas,
    Math.round(origin.x * dpr),
    Math.round(origin.y * dpr),
    c.width,
    c.height,
    0,
    0,
    c.width,
    c.height,
  );
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  writeMapCameraDataset(c);
  return true;
}

function drawMapLayer(now, contentDirty = false) {
  if (!gMap && !g) return;
  const c = refs.canvas;
  const w = c.clientWidth;
  const h = c.clientHeight;
  g = forceGameView ? g : (gMap || g);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const showMatch = forceGameView || inGameView();
  if (!showMatch) {
    cityPulse.active = false;
    cityPulse.pending = false;
    cancelOpeningTour();
    hideHighCityBanner();
    endOpeningInputLock();
    mapPanCache = null;
    drawGrid(w, h);
    clearTroopCanvas();
  }

  if (showMatch) {
    const view = prepareMatchView(now);
    if (view) {
      const { gameMap, layout } = view;
      const panView = {
        panX: camera.panX,
        panY: camera.panY,
        scale: camera.scale,
        dpr,
        width: w,
        height: h,
        mapDirty: !!contentDirty,
        contentAnimating: mapContentAnimating(now),
      };
      if (!forceGameView && cameraMoving() && !contentDirty && !mapContentAnimating(now)) {
        if (!mapPanCacheCanBlit(mapPanCache, panView)) rebuildMapPanCache(now, layout, gameMap, w, h);
        if (mapPanCacheCanBlit(mapPanCache, panView) && blitMapPanCache()) return;
      }
      g.fillStyle = '#0a1211';
      g.fillRect(0, 0, w, h);
      g.save();
      g.translate(camera.panX, camera.panY);
      g.scale(camera.scale, camera.scale);
      drawGameMap(layout, gameMap, now, sceneMode);
      if (!layeredTroops()) drawTroopMarks(layout, gameMap, now, sceneMode.clip);
      g.restore();

      if (!forceGameView && !layeredTroops()) {
        drawMarchHoverOverlay(now);
        drawAmbushHoverOverlay();
        drawFortressHoverOverlay();
        updateOps();
      }
      writeMapCameraDataset(c);
      if (!cameraMoving()) mapPanCache = null;
      return;
    }
    drawGrid(w, h);
    g.fillStyle = 'rgba(207, 227, 225, 0.8)';
    g.font = '600 20px "Segoe UI", "Microsoft YaHei", sans-serif';
    g.textAlign = 'center';
    g.fillText('对局进行中', w / 2, h / 2 - 8);

    g.fillStyle = 'rgba(111, 143, 140, 0.9)';
    g.font = '13px "Segoe UI", "Microsoft YaHei", sans-serif';
    g.fillText('玩法画面在这里绘制（替换 drawScene 即可）', w / 2, h / 2 + 22);
    return;
  }

  drawLobbyOverlay(now, w, h);
}

function drawTroopLayer(now) {
  if (!layeredTroops() || !inGameView()) return;
  const view = prepareMatchView(now);
  const prev = g;
  g = gTroop;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, refs.troopCanvas.width, refs.troopCanvas.height);
  if (!view) {
    g = prev;
    return;
  }
  const { gameMap, layout } = view;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.save();
  g.translate(camera.panX, camera.panY);
  g.scale(camera.scale, camera.scale);
  drawTroopMarks(layout, gameMap, now, sceneMode.clip);
  g.restore();
  drawMarchHoverOverlay(now);
  drawAmbushHoverOverlay();
  drawFortressHoverOverlay();
  updateOps();
  g = prev;
}

function drawLobbyOverlay(now, w, h) {
  if (lobby.phase === 'countdown') {
    g.fillStyle = 'rgba(232, 180, 90, 0.9)';
    g.font = '700 56px "Segoe UI", "Microsoft YaHei", sans-serif';
    g.textAlign = 'center';
    g.fillText(String(Math.max(0, lobby.countdown)), w / 2, h / 2 + 18);
    return;
  }

  const pulse = 0.5 + 0.5 * Math.sin(now / 900);
  g.strokeStyle = `rgba(63, 224, 200, ${0.25 + pulse * 0.2})`;
  g.lineWidth = 1.5;
  g.beginPath();
  g.arc(w / 2, h / 2, 34, 0, Math.PI * 2);
  g.stroke();

  g.fillStyle = `rgba(63, 224, 200, ${0.35 + pulse * 0.3})`;
  g.beginPath();
  g.arc(w / 2, h / 2, 7, 0, Math.PI * 2);
  g.fill();

  g.fillStyle = 'rgba(111, 143, 140, 0.85)';
  g.font = '12px "Segoe UI", "Microsoft YaHei", sans-serif';
  g.textAlign = 'center';
  g.fillText(lobby.phase === 'playing' ? '本局进行中 · 在大厅等待下一局' : '等待对局开始', w / 2, h / 2 + 62);
}

export function drawScene(now) {
  if (!g && !gMap) return;
  drawMapLayer(now);
  drawTroopLayer(now);
}

let rushBadgeLive = false;

/** 加速标志还在，或刚到期需要再画一帧把它去掉。 */
function rushBadgeAnimating() {
  const clock = serverNow();
  let live = false;
  const marches = Array.isArray(marchView.marches) ? marchView.marches : [];
  for (let i = 0; i < marches.length; i += 1) {
    if ((Number(marches[i] && marches[i].rushUntil) || 0) > clock) {
      live = true;
      break;
    }
  }
  const linger = rushBadgeLive && !live;
  rushBadgeLive = live;
  return live || linger;
}

let berserkBadgeLive = false;

/** 狂暴标志还在，或刚到期需要再画一帧把它去掉。交战图标和部队标记共用这段时间。 */
function berserkBadgeAnimating() {
  const clock = serverNow();
  let live = false;
  const marches = Array.isArray(marchView.marches) ? marchView.marches : [];
  for (let i = 0; i < marches.length; i += 1) {
    if ((Number(marches[i] && marches[i].berserkUntil) || 0) > clock) {
      live = true;
      break;
    }
  }
  if (!live) {
    const battles = Array.isArray(marchView.battles) ? marchView.battles : [];
    for (let i = 0; i < battles.length; i += 1) {
      if ((battleBerserkUntil(battles[i]) || 0) > clock) {
        live = true;
        break;
      }
    }
  }
  const linger = berserkBadgeLive && !live;
  berserkBadgeLive = live;
  return live || linger;
}

let bridgeVisualLive = false;

/** 城池轮廓还在闪，或减速标记刚到期，需要再画一帧清掉。 */
function bridgeVisualAnimating() {
  const clock = serverNow();
  let live = false;
  for (const row of marchView.bridges || []) {
    if (row && (Number(row.until) || 0) > clock && (Number(row.from) || 0) <= clock) {
      live = true;
      break;
    }
  }
  const linger = bridgeVisualLive && !live;
  bridgeVisualLive = live;
  return live || linger;
}

function cameraMoving() {
  if (cameraAnimating || drag) return true;
  return mapTouchState.mode === 'drag' || mapTouchState.mode === 'pinch';
}

function mapContentAnimating(now) {
  const bridge = bridgeVisualAnimating();
  if (!inGameView()) return true;
  if (cityPulse.active || cityPulse.pending) return true;
  if (cityHighlight.id && now - cityHighlight.startedAt < (cityHighlight.duration || MARCH_HIGHLIGHT_MS)) return true;
  if (cityGroupHighlight.ids.size && now - cityGroupHighlight.startedAt < (cityGroupHighlight.duration || 2000)) return true;
  if (fortressPick.active) return true;
  if (fortressHighlight.key && now - fortressHighlight.startedAt < (fortressHighlight.duration || 1500)) return true;
  if (fireWallFlashLive(now)) return true;
  if (giftFlash.active && giftFlash.selectedId) return true;
  if (schemeCityPick.active) return true;
  return bridge;
}

function mapSceneAnimating(now) {
  if (!inGameView()) return true;
  if (cameraMoving()) return true;
  return mapContentAnimating(now);
}

function troopSceneAnimating(now) {
  const rush = rushBadgeAnimating();
  const berserk = berserkBadgeAnimating();
  if (!inGameView()) return false;
  if (marchHighlight.id && now - marchHighlight.startedAt < MARCH_HIGHLIGHT_MS) return true;
  const marches = Array.isArray(marchView.marches) ? marchView.marches : [];
  for (let i = 0; i < marches.length; i += 1) {
    const march = marches[i];
    if (!march) continue;
    if ((march.status === 'marching' || march.status === 'returning') && Math.max(0, Number(march.troops) || 0) > 0) {
      return true;
    }
  }
  if (Array.isArray(marchView.battles) && marchView.battles.length > 0) return true;
  if (attackFlashCells().length) return true;
  return rush || berserk;
}

let last = 0;
let drawErrorLogged = 0;
function frame(now) {
  noteMatchFrame(now);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  // 先排下一帧：单帧绘制报错不能把整个动画循环打断（否则画布会永远停在上一帧）
  requestAnimationFrame(frame);
  lastRafAt = performance.now();
  stepCamera();
  if (inGameView()) syncAttackSlowMarks();
  if (inGameView()) syncAttackBerserkMarks();
  const inGame = forceGameView || inGameView();
  const movingCamera = cameraMoving();
  const mapAnimating = mapSceneAnimating(now);
  const troopsMoving = troopSceneAnimating(now);
  const contentDirty = sceneDirty;
  const drawMap = mapLayerNeedsRedraw({
    inGame,
    mapDirty: sceneDirty,
    cameraMoving: movingCamera,
    mapAnimating,
  });
  const drawTroops = troopLayerNeedsRedraw({
    inGame,
    troopDirty,
    cameraMoving: movingCamera,
    troopsMoving,
    mapRedrawn: drawMap,
  });
  if (!drawMap && !drawTroops) return;
  if (drawMap) sceneDirty = false;
  if (drawTroops) troopDirty = false;
  try {
    if (drawMap) drawMapLayer(now, contentDirty);
    if (drawTroops) drawTroopLayer(now);
  } catch (err) {
    sceneDirty = true;
    troopDirty = true;
    // 同一类错误只记一次，避免 60fps 刷屏；修好问题后计数重置
    if (drawErrorLogged < 3) {
      drawErrorLogged += 1;
      console.error('drawScene 绘制失败', err);
    }
  }
  // [扩展点] 在这里根据服务端消息更新并绘制真正的游戏内容
  void dt;
}

/** 把鼠标位置换算成地图格子；只返回服务器地图范围内的格子，界外空格一律视为无效 */
function cellFromPointer(clientX, clientY, allowEmpty = false) {
  const gameMap = getGameMap();
  if (!gameMap || !inGameView()) return null;

  const c = refs.canvas;
  const rect = c.getBoundingClientRect();
  const px = (clientX - rect.left) * (c.clientWidth / rect.width || 1);
  const py = (clientY - rect.top) * (c.clientHeight / rect.height || 1);
  const layout = mapLayout(c.clientWidth, c.clientHeight, gameMap);
  const worldX = (px - camera.panX) / camera.scale;
  const worldY = (py - camera.panY) / camera.scale;
  const hit = hexAtPoint(layout.hex, worldX - layout.ox, worldY - layout.oy);

  // 客户端为铺满视口补出来的空格没有服务端数据，不能作为指令目标
  if (!hit || hit.x < 0 || hit.y < 0 || hit.x >= gameMap.width || hit.y >= gameMap.height) {
    return null;
  }
  // 无城池的空白格平时不可选中；攻打悬停仍要标出黄色
  if (!allowEmpty && cellCityIndex(gameMap, hit.x, hit.y) < 0) return null;
  return hit;
}

let ignoreNextClick = false;
let drag = null;
let mapTouchState = createMapTouchState();

function mobileMapTouch() {
  return typeof location !== 'undefined' && location.pathname.startsWith('/m/');
}

function canvasPointer(e) {
  const c = refs.canvas;
  const rect = c.getBoundingClientRect();
  return {
    id: e.pointerId,
    x: (e.clientX - rect.left) * (c.clientWidth / rect.width || 1),
    y: (e.clientY - rect.top) * (c.clientHeight / rect.height || 1),
    t: performance.now(),
  };
}

/** 点中地图上任意一支还有兵的部队标记 */
function marchMarkerAtPointer(clientX, clientY) {
  const gameMap = getGameMap();
  if (!gameMap || !inGameView()) return null;
  const marches = Array.isArray(marchView.marches) ? marchView.marches : [];
  if (!marches.length) return null;

  const { px, py } = pointerOnCanvas(clientX, clientY);
  const layout = mapLayout(refs.canvas.clientWidth, refs.canvas.clientHeight, gameMap);
  const hasTroops = (march) => Math.max(0, Number(march && march.troops) || 0) > 0;
  if (markerHitUsed) {
    return hitMarchAt(px, py, Math.max(18, layout.radius * 0.75), hasTroops);
  }
  const srvNow = serverNow();

  let best = null;
  let bestDist = Infinity;
  for (const march of marches) {
    if (!hasTroops(march)) continue;
    const route = marchRoute(march);
    const geom = marchPathGeom(route, layout);
    const points = geom ? geom.points : [];
    if (!points.length) continue;
    const along = marchMarkerAlong(march, geom, route, srvNow);
    const marker = placeMarchMarker(layout, gameMap, march, geom, along, march.status === 'garrison');
    if (!marker) continue;
    const sx = marker.x * camera.scale + camera.panX;
    const sy = marker.y * camera.scale + camera.panY;
    const dist = Math.hypot(px - sx, py - sy);
    if (dist <= Math.max(18, layout.radius * 0.75) && dist < bestDist) {
      bestDist = dist;
      best = march;
    }
  }
  return best;
}

function currentMapClickHoldFlags() {
  return {
    attackTargetPicking: attackTargetPicking(),
    schemeCityPick: schemeCityPick.active === true,
    daggerCityPick: daggerCityPick.active === true,
    fortressPick: fortressPick.active === true,
    reinforcePick: reinforcePick.active === true,
    retargetPick: retargetPick.active === true,
    lordHexPick: lordHexPick.active === true,
    transportPick: !!(refs.canvas && refs.canvas.dataset.transportPick === '1'),
    giftPick: !!(refs.canvas && refs.canvas.dataset.giftPick === '1'),
  };
}

/** 普通点地图时收起势力、进程、通知。选攻打目标或其它要点地图的操作进行中则留下。 */
function dismissInfoPanelsFromMapClick() {
  if (!inGameView()) return;
  if (mapClickHoldsInfoPanels(currentMapClickHoldFlags())) return;
  window.dispatchEvent(new Event('rts:dismiss-info-panels'));
}

function onCanvasClick(e) {
  if (!openingTourAcceptsPointer(openingTour && openingTour.phase)) {
    ignoreNextClick = false;
    return;
  }
  if (ignoreNextClick) {
    ignoreNextClick = false;
    return;
  }
  if (mapClickClosesAttackPanel(mobileMapTouch()) && attackState.active) {
    setAttackMode(false);
  }
  dismissInfoPanelsFromMapClick();
  if (schemeCityPick.active) {
    const picked = cellFromPointer(e.clientX, e.clientY, true);
    window.dispatchEvent(new CustomEvent('rts:scheme-city', {
      detail: picked ? { x: picked.x, y: picked.y } : { missing: true },
    }));
    markSceneDirty();
    return;
  }
  if (daggerCityPick.active) {
    const picked = cellFromPointer(e.clientX, e.clientY, true);
    window.dispatchEvent(new CustomEvent('rts:dagger-city', {
      detail: picked ? { x: picked.x, y: picked.y } : { missing: true },
    }));
    markSceneDirty();
    return;
  }
  const pickingDest = !!(refs.canvas && refs.canvas.dataset.transportPick === '1');
  const pickingFortress = fortressPick.active === true;
  const hit = cellFromPointer(e.clientX, e.clientY, attackState.active || lordHexPick.active || pickingDest || pickingFortress);
  if (pickingFortress) {
    handleFortressPickClick(hit);
    markSceneDirty();
    return;
  }
  // 变更驻扎点模式优先：点哪格就把部队改派到哪格
  if (handleReinforcePickClick(hit)) {
    markSceneDirty();
    return;
  }
  if (handleRetargetPickClick(hit)) {
    markSceneDirty();
    return;
  }
  if (handleLordHexPick(hit)) {
    markSceneDirty();
    return;
  }
  // 攻打模式下点城池核心要选攻打目标。正在攻城的部队标记压在核心上，不能把这次点击吃掉。
  const gameMap = getGameMap();
  const attackCore = attackState.active && cellIsCityCore(gameMap, hit);
  const destCore = pickingDest && cellIsCityCore(gameMap, hit);
  const marker = attackCore || destCore ? null : marchMarkerAtPointer(e.clientX, e.clientY);
  if (marker) {
    window.dispatchEvent(new CustomEvent('rts:focus-troop', { detail: { id: marker.id } }));
    return;
  }
  if (attackTargetPicking()) {
    handleAttackClick(hit);
    if (attackCityInfoHold) {
      const city = coreCityAt(hit);
      if (city && cityInfoIsOwn(city)) {
        attackCityInfoHold = false;
        setAttackMode(false);
        showCityInfoTag(city);
      }
    } else {
      showCityInfoForHit(hit, true);
    }
    markSceneDirty();
    return;
  }
  if (pickingDest && !attackState.active) {
    const empty = !!(hit && cellCityIndex(gameMap, hit.x, hit.y) < 0);
    window.dispatchEvent(new CustomEvent('rts:map-city', {
      detail: {
        x: hit ? hit.x : -1,
        y: hit ? hit.y : -1,
        missing: !hit,
        empty,
        core: !!(hit && cellIsCityCore(gameMap, hit)),
      },
    }));
    markSceneDirty();
    return;
  }
  const estate = !attackTargetPicking() && !pickingDest ? estateAtCell(hit) : null;
  if (estate && !estateHeldByMe(estate)) {
    hideCityInfoTag();
    showEstatePlunderTag(estate, e);
    selected = hit;
    refs.canvas.dataset.selected = `${hit.x + 1},${hit.y + 1}`;
    markSceneDirty();
    return;
  }
  hideEstatePlunderTag();
  if (hit && !attackTargetPicking()) {
    window.dispatchEvent(new CustomEvent('rts:map-city', { detail: { x: hit.x, y: hit.y } }));
  }
  if (!pickingDest) showCityInfoForHit(hit);
  // 再点同一格就取消选中；点图外也清空
  selected = hit && selected && hit.x === selected.x && hit.y === selected.y ? null : hit;
  refs.canvas.dataset.selected = selected ? `${selected.x + 1},${selected.y + 1}` : '';
  markSceneDirty();
}

function onMobileCanvasPointerDown(e) {
  const gameMap = getGameMap();
  if (!gameMap || !inGameView()) return;
  if (!openingTourAcceptsPointer(openingTour && openingTour.phase)) return;
  mapTouchState = mapTouchPointerDown(mapTouchState, canvasPointer(e));
  try {
    refs.canvas.setPointerCapture?.(e.pointerId);
  } catch {
    // 合成事件没有活动指针时，捕获失败不影响触摸逻辑
  }
  e.preventDefault();
}

function onMobileCanvasPointerMove(e) {
  if (!inGameView()) return;
  const moved = mapTouchPointerMove(mapTouchState, canvasPointer(e));
  mapTouchState = moved.state;
  if (moved.pinchScale) {
    zoomAt(camera.scale * moved.pinchScale, moved.pinchCenter.x, moved.pinchCenter.y);
    const pts = Object.values(mapTouchState.pointers);
    if (pts.length >= 2) {
      mapTouchState.pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
    }
    return;
  }
  if (!moved.panDx && !moved.panDy) return;
  const w = refs.canvas.clientWidth;
  const h = refs.canvas.clientHeight;
  const layout = mapLayout(w, h, getGameMap());
  const clamped = clampCamera(camera.panX + moved.panDx, camera.panY + moved.panDy, camera.scale, w, h, layout);
  camera.panX = clamped.panX;
  camera.panY = clamped.panY;
  camera.targetPanX = camera.panX;
  camera.targetPanY = camera.panY;
}

function onMobileCanvasPointerUp(e) {
  const up = mapTouchPointerUp(mapTouchState, canvasPointer(e));
  mapTouchState = up.state;
  if (up.tap) onCanvasClick(e);
}

function onCanvasPointerDown(e) {
  const gameMap = getGameMap();
  if (!gameMap || !inGameView()) return;
  if (!openingTourAcceptsPointer(openingTour && openingTour.phase)) return;
  if (e.button === 2) {
    releaseOutdoorPick();
    if (schemeCityPick.active) window.dispatchEvent(new Event('rts:scheme-city-cancel'));
    if (daggerCityPick.active) window.dispatchEvent(new Event('rts:dagger-city-cancel'));
    if (inGameView()) window.dispatchEvent(new Event('rts:dismiss-info-panels'));
    return;
  }
  if (attackTargetPicking() || daggerCityPick.active || schemeCityPick.active) {
    refs.canvas.style.cursor = 'crosshair';
    return;
  }

  const w = refs.canvas.clientWidth;
  const h = refs.canvas.clientHeight;
  const layout = mapLayout(w, h, gameMap);
  if (!canPan(w, h, layout)) return;

  drag = {
    pointerId: e.pointerId,
    startX: e.clientX,
    startY: e.clientY,
    panX: camera.panX,
    panY: camera.panY,
    moved: false,
  };
  try {
    refs.canvas.setPointerCapture?.(e.pointerId);
  } catch {
    // 合成事件（测试 / 部分浏览器）没有活动指针，捕获失败不影响拖拽逻辑
  }
  refs.canvas.style.cursor = 'grabbing';
  e.preventDefault();
}

function onCanvasPointerMove(e) {
  const gameMap = getGameMap();
  if (openingInputLock) {
    drag = null;
    refs.canvas.style.cursor = 'default';
    return;
  }

  if (drag && drag.pointerId === e.pointerId) {
    if (!openingTourAcceptsPointer(openingTour && openingTour.phase)) {
      drag = null;
    } else {
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) > 4) {
        drag.moved = true;
        releaseOpeningCamera();
      }
      if (!drag.moved) return;

      const w = refs.canvas.clientWidth;
      const h = refs.canvas.clientHeight;
      const layout = mapLayout(w, h, gameMap);
      const clamped = clampCamera(drag.panX + dx, drag.panY + dy, camera.scale, w, h, layout);
      camera.panX = clamped.panX;
      camera.panY = clamped.panY;
      camera.targetPanX = camera.panX;
      camera.targetPanY = camera.panY;
      return;
    }
  }

  if (!gameMap || !inGameView()) {
    refs.canvas.style.cursor = 'default';
    return;
  }
  if (daggerCityPick.active || schemeCityPick.active) {
    clearAmbushHover();
    refs.canvas.style.cursor = 'crosshair';
    return;
  }
  if (attackTargetPicking()) {
    clearAmbushHover();
    refs.canvas.style.cursor = 'crosshair';
    syncAttackHover(cellFromPointer(e.clientX, e.clientY, true));
    return;
  }
  if (reinforcePick.active || retargetPick.active || lordHexPick.active || fortressPick.active) {
    clearAmbushHover();
    refs.canvas.style.cursor = 'crosshair';
    return;
  }
  if (attackHover) {
    attackHover = null;
    previewAttackTarget(null, null);
    markSceneDirty();
  }
  const battleHit = battleIconAtPointer(e.clientX, e.clientY);
  const nextBattleHover = battleHit && battleHit.id ? battleHit.id : '';
  if (nextBattleHover !== battleHoverId) {
    battleHoverId = nextBattleHover;
    markSceneDirty();
  }
  if (battleHit) {
    clearAmbushHover();
    if (marchHoverId) {
      marchHoverId = '';
      markSceneDirty();
    }
    refs.canvas.style.cursor = 'pointer';
    return;
  }
  const ambushHit = ambushAtPointer(e.clientX, e.clientY);
  const fortressHit = ambushHit ? null : fortressAtPointer(e.clientX, e.clientY);
  if (fortressHit) {
    if (fortressHoverKey !== fortressHit.key) {
      fortressHoverKey = fortressHit.key;
      markSceneDirty();
    }
    if (marchHoverId) {
      marchHoverId = '';
      markSceneDirty();
    }
    refs.canvas.style.cursor = 'pointer';
    return;
  }
  if (fortressHoverKey) {
    fortressHoverKey = '';
    markSceneDirty();
  }
  if (ambushHit) {
    if (ambushHoverKey !== ambushHit.key) {
      ambushHoverKey = ambushHit.key;
      markSceneDirty();
    }
    if (marchHoverId) {
      marchHoverId = '';
      markSceneDirty();
    }
    refs.canvas.style.cursor = 'pointer';
    return;
  }
  clearAmbushHover();
  const hovered = marchHoverAtPointer(e.clientX, e.clientY);
  const hoverId = hovered.map((march) => march.id).sort().join('|');
  if (hoverId !== marchHoverId) {
    marchHoverId = hoverId;
    marchHoverStartedAt = performance.now();
    marchHoverExpired = false;
    markSceneDirty();
  } else if (hovered && !marchHoverExpired && performance.now() - marchHoverStartedAt >= MARCH_HOVER_MS) {
    // 鼠标一直停在部队上：3 秒后隐藏；移开再 hover 才会重新计时
    marchHoverExpired = true;
    markSceneDirty();
  }
  if (hovered.length) {
    refs.canvas.style.cursor = 'pointer';
    return;
  }
  const w = refs.canvas.clientWidth;
  const h = refs.canvas.clientHeight;
  const layout = mapLayout(w, h, gameMap);
  if (canPan(w, h, layout)) {
    refs.canvas.style.cursor = 'grab';
    return;
  }
  refs.canvas.style.cursor = cellFromPointer(e.clientX, e.clientY) ? 'pointer' : 'default';
}

function endDrag(e) {
  if (!drag) return;
  if (drag.pointerId === e.pointerId) {
    if (drag.moved) ignoreNextClick = true;
    drag = null;
    refs.canvas.style.cursor = 'grab';
  }
}

/** 启动画面：右键拦截、缩放按钮、拖拽、尺寸监听、首帧与动画循环 */
export function initView() {
  gMap = refs.canvas.getContext('2d');
  g = gMap;
  refs.troopCanvas = refs.troopCanvas || document.getElementById('gameTroops');
  gTroop = refs.troopCanvas ? refs.troopCanvas.getContext('2d') : null;

  if (!mobileMapTouch()) refs.canvas.addEventListener('click', onCanvasClick);
  const mobileCityBtn = document.getElementById('mobileCityBtn');
  if (mobileCityBtn && mobileCityBtn.dataset.bound !== '1') {
    mobileCityBtn.dataset.bound = '1';
    bindMobileCityButton(mobileCityBtn);
  }
  if (document.body.dataset.openingInputLock !== '1') {
    document.body.dataset.openingInputLock = '1';
    const swallowOpeningPointer = (event) => {
      if (!openingPointerBlocked(openingInputLock, event.target)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    for (const type of ['pointerdown', 'pointerup', 'pointermove', 'click', 'dblclick', 'contextmenu', 'wheel', 'mousedown', 'mouseup', 'touchstart']) {
      window.addEventListener(type, swallowOpeningPointer, true);
    }
  }
  const highCityBanner = document.getElementById('highCityBanner');
  if (highCityBanner && highCityBanner.dataset.bound !== '1') {
    highCityBanner.dataset.bound = '1';
    const dismissHighCityBanner = (event) => {
      event.preventDefault();
      event.stopPropagation();
      hideHighCityBanner({ fly: true });
    };
    highCityBanner.addEventListener('click', dismissHighCityBanner);
    highCityBanner.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      dismissHighCityBanner(event);
    });
  }
  const cityInfoCard = document.querySelector('#cityInfoTag .city-info-card');
  if (cityInfoCard && cityInfoCard.dataset.badgeWatch !== '1' && typeof ResizeObserver === 'function') {
    cityInfoCard.dataset.badgeWatch = '1';
    const badgeObserver = new ResizeObserver(() => fitCityInfoBadge());
    badgeObserver.observe(cityInfoCard);
  }
  document.addEventListener('rts-hide-city-info', () => hideCityInfoTag());
  window.addEventListener('rts:city-ops-state', (event) => {
    const detail = event.detail || {};
    cityOpsMirror = {
      open: !!detail.open,
      view: detail.view || '',
      cityId: detail.cityId || '',
    };
    syncCityInfoTools();
  });
  const cityInfoTag = document.getElementById('cityInfoTag');
  const cityInfoBadge = document.getElementById('cityInfoBadge');
  if (cityInfoBadge && cityInfoBadge.dataset.bound !== '1') {
    cityInfoBadge.dataset.bound = '1';
    cityInfoBadge.addEventListener('pointerdown', (event) => {
      event.stopPropagation();
    });
    cityInfoBadge.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      focusCityFromInfoBadge();
    });
    cityInfoBadge.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      event.stopPropagation();
      focusCityFromInfoBadge();
    });
  }
  const cityInfoSwitch = document.getElementById('cityInfoSwitch');
  if (cityInfoSwitch && cityInfoSwitch.dataset.bound !== '1') {
    cityInfoSwitch.dataset.bound = '1';
    cityInfoSwitch.addEventListener('pointerdown', (event) => {
      event.stopPropagation();
    });
    cityInfoSwitch.addEventListener('click', (event) => {
      const button = event.target instanceof Element ? event.target.closest('button[data-city-switch]') : null;
      if (!button || !cityInfoSwitch.contains(button)) return;
      event.preventDefault();
      event.stopPropagation();
      switchOwnIncomeCity(button.dataset.citySwitch);
    });
  }
  if (cityInfoTag && cityInfoTag.dataset.bound !== '1') {
    cityInfoTag.dataset.bound = '1';
    cityInfoTag.addEventListener('click', (event) => {
      const button = event.target instanceof Element ? event.target.closest('button') : null;
      if (!button || !cityInfoTag.contains(button)) return;
      event.stopPropagation();
      if (button.dataset.citySwitch) {
        switchOwnIncomeCity(button.dataset.citySwitch);
        return;
      }
      if (button.id === 'cityInfoAction') {
        const city = cityFromMapId(cityInfoTag.dataset.cityId);
        if (!city) return;
        beginCityMapAction(city);
        if (cityInfoIsForeignFaction(city) && attackState.active) {
          attackCityInfoHold = true;
          hideCityInfoTag();
        }
        return;
      }
      const view = button.dataset.cityView;
      if (!view) return;
      window.dispatchEvent(new CustomEvent('rts:open-city-ops', {
        detail: { cityId: cityInfoTag.dataset.cityId, view },
      }));
    });
  }
  const plunderBtn = document.getElementById('estatePlunderBtn');
  if (plunderBtn && plunderBtn.dataset.bound !== '1') {
    plunderBtn.dataset.bound = '1';
    plunderBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      const tag = document.getElementById('estatePlunderTag');
      const x = Number(tag && tag.dataset.x);
      const y = Number(tag && tag.dataset.y);
      const row = estateRows().find((item) => item && item.x === x && item.y === y);
      hideEstatePlunderTag();
      if (row) beginEstatePlunder(row);
    });
  }
  if (mobileMapTouch()) {
    refs.canvas.addEventListener('pointerdown', onMobileCanvasPointerDown);
    refs.canvas.addEventListener('pointermove', onMobileCanvasPointerMove);
    refs.canvas.addEventListener('pointerup', onMobileCanvasPointerUp);
    refs.canvas.addEventListener('pointercancel', onMobileCanvasPointerUp);
  } else {
    refs.canvas.addEventListener('pointerdown', onCanvasPointerDown);
    refs.canvas.addEventListener('pointermove', onCanvasPointerMove);
    refs.canvas.addEventListener('pointerup', endDrag);
    refs.canvas.addEventListener('pointercancel', endDrag);
  }
  refs.canvas.addEventListener('pointerleave', () => {
    const hadHover = !!marchHoverId || !!attackHover || !!battleHoverId;
    marchHoverId = '';
    marchHoverExpired = false;
    battleHoverId = '';
    attackHover = null;
    if (hadHover) {
      previewAttackTarget(null, null);
      markSceneDirty();
    }
  });
  // 地图区滚轮缩放：向上放大、向下缩小；不在对局中时不拦截页面滚动
  refs.canvas.addEventListener('wheel', onCanvasWheel, { passive: false });
  // 对局中数字键 1-7 直接触发操作区按钮
  window.addEventListener('keydown', onOpsShortcutKeydown);

  // 画面里右键不弹浏览器菜单（否则会出现「保存图片」之类），避免打断操作
  // 盖着大厅 / 对局浮层时右键会落在浮层上，所以整块游戏区域一起拦
  refs.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  const gameCol = document.querySelector('.game-col');
  if (gameCol) gameCol.addEventListener('contextmenu', (e) => e.preventDefault());

  // 整个游戏窗口再兜一层：输入框 / 可编辑区域保留系统菜单（粘贴、复制要用），其余一律不弹
  window.addEventListener('contextmenu', (e) => {
    const target = e.target;
    if (target instanceof Element && target.closest('input, textarea, [contenteditable="true"]')) return;
    e.preventDefault();
    releaseOutdoorPick();
  });

  document.addEventListener('rts-enter-game', () => {
    resize();
    markSceneDirty();
  });
  onExitGame(() => {
    releaseMatchGroundCaches();
    releaseBackgroundSheets();
    mapPanCache = null;
    releaseCanvas(mapPanCacheCanvas);
    if (gridLayer && gridLayer.canvas) releaseCanvas(gridLayer.canvas);
    gridLayer = null;
    if (outsideHexTile && outsideHexTile.canvas) releaseCanvas(outsideHexTile.canvas);
    outsideHexTile = null;
    releaseCanvas(refs.canvas);
    releaseCanvas(refs.troopCanvas);
    markSceneDirty();
  });
  new ResizeObserver(resize).observe(refs.canvas);
  window.addEventListener('rts:redraw', (event) => {
    if (event.detail && event.detail.troopsOnly) markTroopDirty();
    else markSceneDirty();
    if (!attackState.active) attackCityInfoHold = false;
    refreshCityInfoTag();
  });
  // 内嵌浏览器里动画帧可能停住。只有停住时才由定时器补画，避免平时多画一整帧。
  setInterval(() => {
    if (!inGameView()) return;
    if (performance.now() - lastRafAt < 500) return;
    drawScene(performance.now());
  }, 400);
  resize();
  requestAnimationFrame(frame);
}
