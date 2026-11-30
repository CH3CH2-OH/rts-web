/**
 * 画面渲染：大厅占位、倒计时、对局地图
 * 对局地图支持相机缩放（带缓动）与拖拽平移；地图没铺满的区域用空格子补齐。
 */

import { fitRadius, hexAtPoint, hexMetrics, hexPath } from '../hex.js';
import { chaseMarch, handleAttackClick, handleRetargetPickClick } from './march.js';
import { avatarOf } from './avatar.js';
import {
  CITY_TILE_CHARS,
  EMPTY_TILE,
  attackState,
  getGameMap,
  inGameView,
  lobby,
  marchView,
  me,
  refs,
  relations,
  roundRoster,
} from './state.js';

let g = null;
let dpr = 1;

/** 当前选中的格子（地图坐标，0 基） */
let selected = null;
let selectedMapKey = null;

/** 开局城池呼吸灯：自己分到的城池高亮金色，缓动亮起再完全淡出恢复原色 */
const CITY_PULSE_MS = 2400;
const cityPulse = { index: -1, active: false, pending: false, startedAt: 0 };

/** 部队面板点击某支部队后，对应的地图标记与路线闪烁 3 次 */
const MARCH_HIGHLIGHT_MS = 1600;
const marchHighlight = { id: '', startedAt: 0 };
const avatarImages = new Map();
let marchHoverId = '';
/** 每次 hover 部队后，信息气泡最多展示 3 秒；移开后重新 hover 才重新计时 */
const MARCH_HOVER_MS = 3000;
let marchHoverStartedAt = 0;
let marchHoverExpired = false;
const cityCastleImage = new Image();
cityCastleImage.src = '/assets/castle.png';
const troopMarkerImage = new Image();
troopMarkerImage.src = '/assets/troops.png';

export function highlightMarch(id) {
  marchHighlight.id = String(id || '');
  marchHighlight.startedAt = performance.now();
}

const MIN_SCALE = 1;
const MAX_SCALE = 4;
const ZOOM_STEP = 1.25;
/** 操作区按钮快捷键：数字键直接触发对应按钮 */
const OPS_SHORTCUTS = {
  1: 'me',
  2: 'attack',
  3: 'subordinate',
  4: 'troops',
  5: 'shop',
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
let cameraTicker = null;

/** 地图在画布里的基础布局（缩放前）：完整适配窗口，进入对局即可看到整张地图 */
function mapLayout(w, h, gameMap) {
  // 同时受宽、高约束，取能完整放下整张地图的六边形半径；多余空间居中留白。
  // 之前横向/纵向都取较大值会变成“铺满窗口”，宽屏下六边形被放大到只看得到局部。
  const radius = fitRadius(gameMap.width, gameMap.height, w, h, 3, 40);
  const hex = hexMetrics(gameMap.width, gameMap.height, radius);
  return {
    hex,
    radius,
    ox: Math.round((w - hex.totalW) / 2),
    oy: Math.round((h - hex.totalH) / 2),
  };
}

/** 把相机偏移限制在地图范围内；地图小于窗口时居中 */
function clampCamera(panX, panY, scale, w, h, layout) {
  const { hex, ox, oy } = layout;
  const contentW = hex.totalW * scale;
  const contentH = hex.totalH * scale;

  let nextX;
  if (contentW <= w) {
    nextX = (w - contentW) / 2 - ox * scale;
  } else {
    const minX = w - (ox + hex.totalW) * scale;
    const maxX = -ox * scale;
    nextX = Math.min(maxX, Math.max(minX, panX));
  }

  let nextY;
  if (contentH <= h) {
    nextY = (h - contentH) / 2 - oy * scale;
  } else {
    const minY = h - (oy + hex.totalH) * scale;
    const maxY = -oy * scale;
    nextY = Math.min(maxY, Math.max(minY, panY));
  }
  return { panX: nextX, panY: nextY };
}

/** 当前位置地图是否已经超出窗口、可以拖拽 */
function canPan(w, h, layout, scale = camera.scale) {
  return layout.hex.totalW * scale > w + 1 || layout.hex.totalH * scale > h + 1;
}

function resetCamera() {
  camera.scale = 1;
  camera.targetScale = 1;
  camera.panX = 0;
  camera.panY = 0;
  camera.targetPanX = 0;
  camera.targetPanY = 0;
  if (cameraTicker) {
    clearInterval(cameraTicker);
    cameraTicker = null;
  }
}

/** 缓动：每 16ms 向目标缩放/位移靠拢，接近后吸附并停止 */
function startCameraTicker() {
  if (cameraTicker) return;
  cameraTicker = setInterval(() => {
    const w = refs.canvas.clientWidth;
    const h = refs.canvas.clientHeight;
    const gameMap = getGameMap();
    if (!gameMap || !inGameView()) {
      clearInterval(cameraTicker);
      cameraTicker = null;
      return;
    }

    const layout = mapLayout(w, h, gameMap);
    const ease = 0.16;
    camera.scale += (camera.targetScale - camera.scale) * ease;
    camera.panX += (camera.targetPanX - camera.panX) * ease;
    camera.panY += (camera.targetPanY - camera.panY) * ease;

    const settled =
      Math.abs(camera.targetScale - camera.scale) < 0.0015 &&
      Math.abs(camera.targetPanX - camera.panX) < 0.5 &&
      Math.abs(camera.targetPanY - camera.panY) < 0.5;

    if (settled) {
      camera.scale = camera.targetScale;
      camera.panX = camera.targetPanX;
      camera.panY = camera.targetPanY;
      clearInterval(cameraTicker);
      cameraTicker = null;
    } else {
      // 变化过程中也保持地图在可视范围内
      const clamped = clampCamera(camera.panX, camera.panY, camera.scale, w, h, layout);
      camera.panX = clamped.panX;
      camera.panY = clamped.panY;
    }
    drawScene(performance.now());
  }, 16);
}

/** 以窗口中心为锚点缩放，目标状态经过边界限制 */
function zoomTo(nextScale) {
  const gameMap = getGameMap();
  if (!gameMap || !inGameView()) return;

  const w = refs.canvas.clientWidth;
  const h = refs.canvas.clientHeight;
  const layout = mapLayout(w, h, gameMap);
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, nextScale));
  if (Math.abs(scale - camera.targetScale) < 0.0001) {
    updateOps();
    return;
  }

  const ax = w / 2;
  const ay = h / 2;
  const oldScale = camera.targetScale;
  const mapX = (ax - camera.targetPanX) / oldScale;
  const mapY = (ay - camera.targetPanY) / oldScale;

  camera.targetScale = scale;
  const rawPan = clampCamera(ax - mapX * scale, ay - mapY * scale, scale, w, h, layout);
  camera.targetPanX = rawPan.panX;
  camera.targetPanY = rawPan.panY;
  startCameraTicker();
  updateOps();
}

function zoomBy(factor) {
  zoomTo(camera.targetScale * factor);
}

/** 数字键 1-7 触发操作区按钮；输入框、可编辑区域和组合键不拦截 */
function onOpsShortcutKeydown(e) {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  const target = e.target;
  if (
    target instanceof Element &&
    target.closest('input, textarea, select, [contenteditable="true"]')
  ) {
    return;
  }
  if (!inGameView() || !refs.gameOps) return;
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

/** 地图区滚轮缩放：一格滚轮 = 一次「放大/缩小」，与操作区按钮同一套缩放逻辑 */
function onCanvasWheel(e) {
  if (!inGameView() || !getGameMap()) return;
  e.preventDefault();
  if (e.deltaY === 0) return;
  zoomBy(e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP);
}

/** 操作区不再显示缩放百分比、拖拽状态、选区与攻打提示；缩放只保留滚轮 */
function updateOps() {}

function resize() {
  const c = refs.canvas;
  dpr = Math.min(2, window.devicePixelRatio || 1);
  c.width = Math.floor(c.clientWidth * dpr);
  c.height = Math.floor(c.clientHeight * dpr);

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
  drawScene(performance.now());
}

function drawGrid(w, h, now) {
  g.fillStyle = '#0a1211';
  g.fillRect(0, 0, w, h);

  const step = 40;
  const offset = ((now / 40) % step) * 0.2;
  g.strokeStyle = 'rgba(63, 224, 200, 0.13)';
  g.lineWidth = 1;
  g.beginPath();
  for (let x = -step + offset; x < w; x += step) {
    g.moveTo(Math.round(x) + 0.5, 0);
    g.lineTo(Math.round(x) + 0.5, h);
  }
  for (let y = -step + offset; y < h; y += step) {
    g.moveTo(0, Math.round(y) + 0.5);
    g.lineTo(w, Math.round(y) + 0.5);
  }
  g.stroke();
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

/** 城池标识尺寸：1 级缩小并固定在六边形中心；高等级保留城堡大小 */
function cityMarkerMetrics(radius, level) {
  const lv = Math.max(1, Math.min(10, Number(level) || 1));
  const r = lv === 1 ? Math.max(3, radius * 0.30) : Math.max(4, radius * 0.78);
  return { r, half: lv === 1 ? r * 0.72 : r * 1.15, level: lv };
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
  return Date.now() + (Number(marchView.offsetMs) || 0);
}

function playerColorOf(uid) {
  const player = roundRoster.players.find((p) => p.id === uid);
  return player?.color || '#3fe0c8';
}

function marchCityColor(march) {
  const gameMap = getGameMap();
  const home = march?.home;
  if (gameMap && Array.isArray(gameMap.cities) && home) {
    const homeCity = gameMap.cities.find((city) => {
      // 城池核心格：优先用 city.core，没有时退回 city 自身坐标（与服务端 cityCore 同口径）
      const core = city && city.core && Number.isFinite(city.core.x) && Number.isFinite(city.core.y)
        ? city.core
        : city;
      return core && core.x === home.x && core.y === home.y;
    });
    if (homeCity?.color) return homeCity.color;
  }

  const player = playerById(march?.playerId);
  if (player?.city?.color) return player.city.color;
  if (Array.isArray(player?.cities)) {
    const ownedCity = player.cities.find((city) => city?.color);
    if (ownedCity) return ownedCity.color;
  }
  return march?.color || playerColorOf(march?.playerId);
}

function pathPoints(path, layout) {
  if (!Array.isArray(path)) return [];
  return path.map((cell) => ({
    x: layout.ox + layout.hex.centerX(cell.x, cell.y),
    y: layout.oy + layout.hex.centerY(cell.y),
  }));
}

function pointAtProgress(points, t) {
  if (!points.length) return null;
  if (points.length === 1) return points[0];
  const clamped = Math.max(0, Math.min(1, t));
  const total = points.length - 1;
  const exact = clamped * total;
  const index = Math.min(total - 1, Math.floor(exact));
  const local = exact - index;
  const a = points[index];
  const b = points[index + 1];
  return { x: a.x + (b.x - a.x) * local, y: a.y + (b.y - a.y) * local };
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

/** 所有对局玩家都能看到：行军路线、移动中的部队、交战城池 */
function drawMarchLayer(layout, gameMap, now) {
  const marches = Array.isArray(marchView.marches) ? marchView.marches : [];
  const battles = Array.isArray(marchView.battles) ? marchView.battles : [];
  if (!marches.length && !battles.length) return;

  const srvNow = serverNow();
  const baseWidth = 2.4 / camera.scale;
  const dotRadius = Math.max(3.2, layout.radius * 0.16);

  for (const march of marches) {
    // 兵力为 0 的残留部队不绘制：避免地图上留下“士兵贴图在、兵力为 0”的幽灵部队
    if (Math.max(0, Number(march.troops) || 0) <= 0) continue;
    const moving = march.status === 'marching' || march.status === 'returning';
    const parked = march.status === 'garrison';
    if (!moving && !parked) continue;
    const path = march.status === 'returning'
      ? (Array.isArray(march.returnPath) && march.returnPath.length ? march.returnPath : [...(march.path || [])].reverse())
      : march.path;
    const points = pathPoints(path, layout);
    if (!points.length) continue;

    const color = marchCityColor(march);
    const dash = march.role === 'support' ? [4 / camera.scale, 5 / camera.scale] : [7 / camera.scale, 5 / camera.scale];
    const highlightAge = now - marchHighlight.startedAt;
    const highlighted =
      march.id === marchHighlight.id && highlightAge >= 0 && highlightAge < MARCH_HIGHLIGHT_MS;
    // 3 个完整闪烁周期：暗 → 亮 → 暗，再重复两次，结束时自动消失
    const blink = highlighted
      ? 0.5 - 0.5 * Math.cos((highlightAge / MARCH_HIGHLIGHT_MS) * Math.PI * 6)
      : 0;

    // 完整历史路线：中途交战 / 变更目标后续行时，已经走过的旧路线仍保留。
    // 部队已停下（驻军）时不再画历史路线，否则地图上会留下一条看起来还在走的残留虚线。
    const trail = moving ? pathPoints(Array.isArray(march.trail) ? march.trail : [], layout) : [];
    if (trail.length > 1) {
      strokePolyline(trail, 'rgba(4, 10, 11, 0.78)', baseWidth + 1.8, dash);
      strokePolyline(trail, `${color}88`, baseWidth * 0.9, dash);
      if (blink > 0.05) {
        strokePolyline(trail, `rgba(255, 214, 90, ${0.55 * blink})`, baseWidth + 2.8, dash);
      }
    }

    if (points.length > 1) {
      // 先压一层深色描边，保证路线在任何城池底色上都清楚可见
      strokePolyline(points, 'rgba(4, 10, 11, 0.9)', baseWidth + 2.6, dash);
      strokePolyline(points, `${color}cc`, baseWidth, dash);
      if (blink > 0.05) {
        strokePolyline(points, `rgba(255, 226, 120, ${0.85 * blink})`, baseWidth + 5.5, dash);
      }
    }

    const duration = Math.max(1, (Number(march.arriveAt) || 0) - (Number(march.startAt) || 0));
    const progress = Math.max(0, Math.min(1, (srvNow - (Number(march.startAt) || 0)) / duration));
    const traveled = points.slice(0, Math.max(1, Math.floor(progress * (points.length - 1)) + 1));
    const marker = parked ? points[0] : pointAtProgress(points, progress);
    if (traveled.length > 1) {
      strokePolyline(traveled, 'rgba(4, 10, 11, 0.9)', baseWidth + 2.6, dash);
      strokePolyline(traveled, color, baseWidth, dash);
    }

    // 路线终点再画一圈玩家色，明确这支部队要去哪一格（驻军不画终点圈）
    if (!parked && points.length > 1) {
      const end = points[points.length - 1];
      hexPath(g, end.x, end.y, layout.radius * 0.92, 1);
      g.strokeStyle = `${color}bb`;
      g.lineWidth = 2 / camera.scale;
      g.stroke();
    }

    if (marker) {
      // 高亮时标记外圈套一层金色光晕，与路线同步闪 3 次
      if (blink > 0.05) {
        g.beginPath();
        g.arc(marker.x, marker.y, dotRadius + 4 + 7 * blink, 0, Math.PI * 2);
        g.fillStyle = `rgba(255, 214, 90, ${0.45 * blink})`;
        g.fill();
      }
      // 部队标记：使用行军士兵图片，按格子尺寸等比缩放；图片未加载时才退回圆点。
      if (troopMarkerImage.complete && troopMarkerImage.naturalWidth) {
        g.save();
        g.shadowColor = 'rgba(4, 10, 11, 0.85)';
        g.shadowBlur = Math.max(2, layout.radius * 0.16);
        g.shadowOffsetY = Math.max(1, layout.radius * 0.08);
        const maxW = layout.radius * 1.9;
        const maxH = layout.radius * 1.55;
        const drawn = drawSpriteContain(g, troopMarkerImage, marker.x, marker.y, maxW, maxH);
        g.restore();
        if (!drawn) {
          g.beginPath();
          g.arc(marker.x, marker.y, dotRadius, 0, Math.PI * 2);
          g.fillStyle = color;
          g.fill();
        }
      } else {
        g.beginPath();
        g.arc(marker.x, marker.y, dotRadius + 1.2 / camera.scale, 0, Math.PI * 2);
        g.fillStyle = 'rgba(4, 10, 11, 0.9)';
        g.fill();
        g.beginPath();
        g.arc(marker.x, marker.y, dotRadius, 0, Math.PI * 2);
        g.fillStyle = blink > 0.05 ? `rgba(255, 230, 140, ${0.35 + 0.65 * blink})` : color;
        g.fill();
        g.lineWidth = 1.5 / camera.scale;
        g.strokeStyle = blink > 0.05 ? '#fff6cf' : '#f6fbf9';
        g.stroke();
      }
    }
  }

  for (const battle of battles) {
    if (!battle.target) continue;
    const cx = layout.ox + layout.hex.centerX(battle.target.x, battle.target.y);
    const cy = layout.oy + layout.hex.centerY(battle.target.y);
    const pulse = 0.5 + 0.5 * Math.sin(now / 260);
    hexPath(g, cx, cy, layout.radius * 1.04, 1.02);
    g.strokeStyle = `rgba(255, 104, 92, ${0.45 + 0.35 * pulse})`;
    g.lineWidth = 3 / camera.scale;
    g.stroke();

    g.textAlign = 'center';
    g.font = `${Math.max(9, 11 / camera.scale)}px "Segoe UI", "Microsoft YaHei", sans-serif`;
    g.lineWidth = 3 / camera.scale;
    g.strokeStyle = 'rgba(6, 13, 14, 0.9)';
    const label = `攻 ${battle.attackerTroops} · 守 ${battle.defenderTroops}`;
    g.strokeText(label, cx, cy - layout.radius * 0.75);
    g.fillStyle = '#ffb36b';
    g.fillText(label, cx, cy - layout.radius * 0.75);
  }
}

function playerById(id) {
  return roundRoster.players.find((p) => p && p.id === id) || null;
}

function ownerOfCity(city) {
  if (!city || !city.id) return null;
  for (const p of roundRoster.players) {
    if (!p || !p.id) continue;
    if (Array.isArray(p.cities) && p.cities.some((c) => c && c.id === city.id)) return p;
    if (p.city && p.city.id === city.id) return p;
  }
  return null;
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
      if (inGameView()) drawScene(performance.now());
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

/** 截图里的样式：方形浅色描边头像框 + 底部小尖角 */
function drawAvatarFrame(person, cx, cy, size, tailTipY = null) {
  if (!person) return;
  const half = size / 2;
  const tailLength = size * 0.17;
  if (Number.isFinite(tailTipY)) cy = tailTipY - tailLength - half;
  const x = cx - half;
  const y = cy - half;
  const img = avatarImage(avatarOf(person));

  g.save();
  g.shadowColor = 'rgba(0, 0, 0, 0.55)';
  g.shadowBlur = 8 / camera.scale;
  g.shadowOffsetY = 3 / camera.scale;
  roundedRectPath(g, x, y, size, size, size * 0.15);
  g.fillStyle = 'rgba(6, 13, 14, 0.9)';
  g.fill();
  g.restore();

  g.save();
  if (img) {
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    const side = Math.min(iw, ih);
    const sx = (iw - side) / 2;
    const sy = (ih - side) / 2;
    roundedRectPath(g, x + 1, y + 1, size - 2, size - 2, size * 0.13);
    g.clip();
    g.drawImage(img, sx, sy, side, side, x + 1, y + 1, size - 2, size - 2);
  } else {
    roundedRectPath(g, x + 1, y + 1, size - 2, size - 2, size * 0.13);
    g.fillStyle = '#1c302c';
    g.fill();
  }
  g.restore();

  roundedRectPath(g, x, y, size, size, size * 0.15);
  g.lineWidth = 1.8 / camera.scale;
  g.strokeStyle = '#e6e9df';
  g.stroke();
  roundedRectPath(g, x + 2.4 / camera.scale, y + 2.4 / camera.scale, size - 4.8 / camera.scale, size - 4.8 / camera.scale, size * 0.12);
  g.lineWidth = 1 / camera.scale;
  g.strokeStyle = 'rgba(9, 18, 17, 0.75)';
  g.stroke();

  // 底部尖角，指向核心格
  const tipY = Number.isFinite(tailTipY) ? tailTipY : y + size + tailLength;
  g.beginPath();
  g.moveTo(cx - size * 0.12, y + size - 1);
  g.lineTo(cx + size * 0.12, y + size - 1);
  g.lineTo(cx, tipY);
  g.closePath();
  g.fillStyle = '#e6e9df';
  g.fill();
  g.lineWidth = 1 / camera.scale;
  g.strokeStyle = 'rgba(9, 18, 17, 0.65)';
  g.stroke();
}

function drawCrown(cx, cy, width) {
  const w = width;
  const h = w * 0.48;
  const left = cx - w / 2;
  const top = cy - h / 2;
  g.beginPath();
  g.moveTo(left, top + h * 0.9);
  g.lineTo(left + w * 0.06, top + h * 0.22);
  g.lineTo(left + w * 0.3, top + h * 0.54);
  g.lineTo(left + w * 0.5, top + h * 0.05);
  g.lineTo(left + w * 0.7, top + h * 0.54);
  g.lineTo(left + w * 0.94, top + h * 0.22);
  g.lineTo(left + w, top + h * 0.9);
  g.closePath();
  g.fillStyle = '#f3c85f';
  g.fill();
  g.lineWidth = 1.2 / camera.scale;
  g.strokeStyle = '#5b3d0a';
  g.stroke();
}

/** 城池核心点：自己的头像；有宗主时并排显示宗主头像（带皇冠） */
function drawCityCoreAvatar(city, layout, cx, cy, marker) {
  const owner = ownerOfCity(city);
  if (!owner) return false;
  const lord = lordOf(owner);
  const hasLord = Boolean(lord && lord.id !== owner.id);
  const base = Math.max(16, Math.min(layout.radius * 2.5, 42 / camera.scale));
  const size = hasLord ? base * 0.78 : base;
  const level = Math.max(1, Math.min(10, Number(city.level) || 1));
  // 气泡尾部尖角固定在城池标识上方 5px（屏幕像素）
  const tailTipY = cy - marker.half - 5 / camera.scale;
  const tailLength = size * 0.17;
  const avatarCenterY = tailTipY - tailLength - size / 2;

  if (hasLord) {
    const lordX = cx - size * 0.52;
    const ownerX = cx + size * 0.52;
    const crownW = size * 0.52;
    drawCrown(lordX, avatarCenterY - size / 2 - crownW * 0.55, crownW);
    drawAvatarFrame(lord, lordX, avatarCenterY, size, tailTipY);
    drawAvatarFrame(owner, ownerX, avatarCenterY, size, tailTipY);
  } else {
    drawAvatarFrame(owner, cx, avatarCenterY, size, tailTipY);
  }
  // 等级标识始终压在六边形正中心
  drawCityLevelIcon(g, cx, cy, marker.r, level);
  return true;
}

function drawCityNameLabel(name, cx, topY) {
  const text = String(name || '城池');
  const fontSize = Math.max(10, 12 / camera.scale);
  g.save();
  g.font = `600 ${fontSize}px "Microsoft YaHei", "Segoe UI", sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const textWidth = g.measureText(text).width;
  const padX = 6 / camera.scale;
  const padY = 3 / camera.scale;
  const boxW = textWidth + padX * 2;
  const boxH = fontSize + padY * 2;
  const boxX = cx - boxW / 2;
  const boxY = topY;
  roundedRectPath(g, boxX, boxY, boxW, boxH, 3 / camera.scale);
  g.fillStyle = 'rgba(5, 12, 13, 0.82)';
  g.fill();
  g.lineWidth = 1 / camera.scale;
  g.strokeStyle = 'rgba(232, 180, 90, 0.28)';
  g.stroke();
  g.fillStyle = '#f4d58b';
  g.fillText(text, cx, boxY + boxH / 2);
  g.restore();
}

/** hover 命中任何行军/驻军标记（包括自己的部队） */
function marchHoverAtPointer(clientX, clientY) {
  const gameMap = getGameMap();
  if (!gameMap || !inGameView()) return null;
  const marches = Array.isArray(marchView.marches) ? marchView.marches : [];
  if (!marches.length) return null;
  const c = refs.canvas;
  const rect = c.getBoundingClientRect();
  const px = (clientX - rect.left) * (c.clientWidth / rect.width || 1);
  const py = (clientY - rect.top) * (c.clientHeight / rect.height || 1);
  const layout = mapLayout(c.clientWidth, c.clientHeight, gameMap);
  const srvNow = serverNow();
  let best = null;
  let bestDist = Infinity;
  for (const march of marches) {
    if (Math.max(0, Number(march.troops) || 0) <= 0) continue;
    if (march.status !== 'marching' && march.status !== 'returning' && march.status !== 'garrison') continue;
    const path =
      march.status === 'returning'
        ? Array.isArray(march.returnPath) && march.returnPath.length
          ? march.returnPath
          : [...(march.path || [])].reverse()
        : march.path;
    const points = pathPoints(path, layout);
    if (!points.length) continue;
    let marker;
    if (march.status === 'garrison') {
      marker = points[0];
    } else {
      const duration = Math.max(1, (Number(march.arriveAt) || 0) - (Number(march.startAt) || 0));
      const progress = Math.max(0, Math.min(1, (srvNow - (Number(march.startAt) || 0)) / duration));
      marker = pointAtProgress(points, progress);
    }
    if (!marker) continue;
    const sx = marker.x * camera.scale + camera.panX;
    const sy = marker.y * camera.scale + camera.panY;
    const dist = Math.hypot(px - sx, py - sy);
    if (dist <= 16 && dist < bestDist) {
      bestDist = dist;
      best = march;
    }
  }
  return best;
}

function drawMarchHoverOverlay(now = performance.now()) {
  if (!marchHoverId || !inGameView()) return;
  if (!marchHoverExpired && now - marchHoverStartedAt >= MARCH_HOVER_MS) {
    marchHoverExpired = true;
  }
  if (marchHoverExpired) return;
  const gameMap = getGameMap();
  if (!gameMap) return;
  const march = (Array.isArray(marchView.marches) ? marchView.marches : []).find((m) => m.id === marchHoverId);
  if (!march) {
    marchHoverId = '';
    marchHoverExpired = false;
    return;
  }
  const layout = mapLayout(refs.canvas.clientWidth, refs.canvas.clientHeight, gameMap);
  const path =
    march.status === 'returning'
      ? Array.isArray(march.returnPath) && march.returnPath.length
        ? march.returnPath
        : [...(march.path || [])].reverse()
      : march.path;
  const points = pathPoints(path, layout);
  if (!points.length) return;
  const srvNow = serverNow();
  let marker;
  if (march.status === 'garrison') {
    marker = points[0];
  } else {
    const duration = Math.max(1, (Number(march.arriveAt) || 0) - (Number(march.startAt) || 0));
    const progress = Math.max(0, Math.min(1, (srvNow - (Number(march.startAt) || 0)) / duration));
    marker = pointAtProgress(points, progress);
  }
  if (!marker) return;
  const sx = marker.x * camera.scale + camera.panX;
  const sy = marker.y * camera.scale + camera.panY;
  const troops = Math.max(0, Math.round(Number(march.troops) || 0));
  const owner =
    march.playerName ||
    (playerById(march.playerId) && playerById(march.playerId).name) ||
    march.playerId ||
    '未知部队';
  const roleText = march.role === 'support' ? ' · 援军' : march.status === 'returning' ? ' · 返程' : '';
  const line1 = `所属：${owner}${roleText}`;
  const line2 = `兵力：${troops}`;
  g.save();
  g.font = '600 12px "Microsoft YaHei", "Segoe UI", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const tw = Math.max(g.measureText(line1).width, g.measureText(line2).width);
  const bw = tw + 18;
  const bh = 40;
  const bx = Math.max(4, Math.min(refs.canvas.clientWidth - bw - 4, sx - bw / 2));
  const by = Math.max(4, sy - bh - 12);
  roundedRectPath(g, bx, by, bw, bh, 4);
  g.fillStyle = 'rgba(5, 12, 13, 0.95)';
  g.fill();
  g.lineWidth = 1;
  g.strokeStyle = 'rgba(245, 215, 133, 0.8)';
  g.stroke();
  // 用小色点标出部队所属玩家的颜色
  g.beginPath();
  g.arc(bx + 9, by + 13, 3, 0, Math.PI * 2);
  g.fillStyle = marchCityColor(march);
  g.fill();
  g.textAlign = 'left';
  g.fillStyle = '#f5d785';
  g.fillText(line1, bx + 16, by + 13);
  g.fillStyle = '#f6fbf9';
  g.fillText(line2, bx + 9, by + 29);
  g.restore();
}

function cellCityIndex(gameMap, x, y) {
  if (!gameMap || !Array.isArray(gameMap.grid)) return -1;
  const row = gameMap.grid[y];
  if (!row) return -1;
  return CITY_TILE_CHARS.indexOf(row[x] || EMPTY_TILE);
}

function drawGameMap(layout, gameMap, now) {
  const { radius, hex, ox, oy } = layout;

  const cities = Array.isArray(gameMap.cities) ? gameMap.cities : [];

  // 只画有城池归属的格子：无城池格子是空白，不显示六边形壳子
  for (let y = 0; y < gameMap.height; y++) {
    const row = gameMap.grid[y] || '';
    for (let x = 0; x < gameMap.width; x++) {
      const ch = row[x] || EMPTY_TILE;
      const index = CITY_TILE_CHARS.indexOf(ch);
      if (index < 0) continue;
      g.fillStyle = (cities[index] && cities[index].color) || '#3fe0c8';
      hexPath(g, ox + hex.centerX(x, y), oy + hex.centerY(y), radius, 1.03);
      g.fill();
    }
  }

  if (radius >= 5) {
    g.strokeStyle = 'rgba(10, 18, 17, 0.55)';
    g.lineWidth = 1 / camera.scale;
    for (let y = 0; y < gameMap.height; y++) {
      for (let x = 0; x < gameMap.width; x++) {
        if (cellCityIndex(gameMap, x, y) < 0) continue;
        hexPath(g, ox + hex.centerX(x, y), oy + hex.centerY(y), radius, 1);
        g.stroke();
      }
    }
  }

  // 自己城池的呼吸灯：整片领地闪亮金色，最后完全淡出恢复城池原色
  if (cityPulse.active) {
    const elapsed = Math.max(0, now - cityPulse.startedAt);
    if (elapsed >= CITY_PULSE_MS) {
      cityPulse.active = false;
    } else {
      const t = elapsed / CITY_PULSE_MS;
      // 三段缓动亮起 + 整体淡出，结束时 alpha=0，露出原来的城池颜色
      const pulse = 0.5 - 0.5 * Math.cos(t * Math.PI * 6);
      const alpha = Math.min(0.92, 0.12 + 0.8 * pulse) * (1 - t);
      for (let y = 0; y < gameMap.height; y++) {
        const row = gameMap.grid[y] || '';
        for (let x = 0; x < gameMap.width; x++) {
          const ch = row[x] || EMPTY_TILE;
          if (CITY_TILE_CHARS.indexOf(ch) !== cityPulse.index) continue;
          hexPath(g, ox + hex.centerX(x, y), oy + hex.centerY(y), radius, 1.03);
          g.fillStyle = `rgba(255, 210, 74, ${alpha})`;
          g.fill();
        }
      }
    }
  }

  // 核心点：玩家头像 + 城池名；中立城仍显示等级标记
  for (const city of cities) {
    if (city.x === null || city.y === null || city.x === undefined || city.y === undefined) continue;
    if (city.x < 0 || city.y < 0 || city.x >= gameMap.width || city.y >= gameMap.height) continue;
    const cx = ox + hex.centerX(city.x, city.y);
    const cy = oy + hex.centerY(city.y);
    const marker = cityMarkerMetrics(radius, city.level);
    const hasOwner = drawCityCoreAvatar(city, layout, cx, cy, marker);
    if (!hasOwner) {
      drawCityLevelIcon(g, cx, cy, marker.r, marker.level);
    }
    drawCityNameLabel(city.name || '城池', cx, cy + marker.half + 5 / camera.scale);
  }

  // 行军路线与交战标记：压在地形与核心星标之上，选中格之下
  drawMarchLayer(layout, gameMap, now);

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
}

/** 画布右上角不再显示选中格/点击提示 */

export function drawScene(now) {
  if (!g) return;
  const c = refs.canvas;
  const w = c.clientWidth;
  const h = c.clientHeight;

  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawGrid(w, h, now);
  if (!inGameView()) {
    cityPulse.active = false;
    cityPulse.pending = false;
  }

  if (inGameView()) {
    const gameMap = getGameMap();
    if (gameMap) {
      const layout = mapLayout(w, h, gameMap);

      // 呼吸灯的计时从真正画出对局地图这一帧开始
      if (cityPulse.pending) {
        cityPulse.startedAt = now;
        cityPulse.pending = false;
      }

      // 换地图 / 新一局：重置相机与选中
      const mapKey = `${gameMap.id || gameMap.name || ''}|${gameMap.width}x${gameMap.height}`;
      if (selectedMapKey !== mapKey) {
        selectedMapKey = mapKey;
        selected = null;
        resetCamera();
      }

      const clamped = clampCamera(camera.panX, camera.panY, camera.scale, w, h, layout);
      camera.panX = clamped.panX;
      camera.panY = clamped.panY;

      g.save();
      g.translate(camera.panX, camera.panY);
      g.scale(camera.scale, camera.scale);
      drawGameMap(layout, gameMap, now);
      g.restore();

      drawMarchHoverOverlay(now);
      updateOps();
      c.dataset.zoom = camera.scale.toFixed(2);
      c.dataset.pan = `${Math.round(camera.panX)},${Math.round(camera.panY)}`;
      return;
    }
    g.fillStyle = 'rgba(207, 227, 225, 0.8)';
    g.font = '600 20px "Segoe UI", "Microsoft YaHei", sans-serif';
    g.textAlign = 'center';
    g.fillText('对局进行中', w / 2, h / 2 - 8);

    g.fillStyle = 'rgba(111, 143, 140, 0.9)';
    g.font = '13px "Segoe UI", "Microsoft YaHei", sans-serif';
    g.fillText('玩法画面在这里绘制（替换 drawScene 即可）', w / 2, h / 2 + 22);
    return;
  }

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

let last = 0;
let drawErrorLogged = 0;
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  // 先排下一帧：单帧绘制报错不能把整个动画循环打断（否则画布会永远停在上一帧）
  requestAnimationFrame(frame);
  try {
    drawScene(now);
  } catch (err) {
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
function cellFromPointer(clientX, clientY) {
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
  // 无城池的空白格不显示、不可选中：点击一律视为空操作
  if (cellCityIndex(gameMap, hit.x, hit.y) < 0) return null;
  return hit;
}

let ignoreNextClick = false;
let drag = null;

/** 点中其他玩家移动中的部队标记时返回那支部队（用于追击） */
function marchMarkerAtPointer(clientX, clientY) {
  const gameMap = getGameMap();
  if (!gameMap || !inGameView()) return null;
  const marches = Array.isArray(marchView.marches) ? marchView.marches : [];
  if (!marches.length) return null;

  const c = refs.canvas;
  const rect = c.getBoundingClientRect();
  const px = (clientX - rect.left) * (c.clientWidth / rect.width || 1);
  const py = (clientY - rect.top) * (c.clientHeight / rect.height || 1);
  const layout = mapLayout(c.clientWidth, c.clientHeight, gameMap);
  const srvNow = serverNow();

  let best = null;
  let bestDist = Infinity;
  for (const march of marches) {
    if (march.playerId === me.id) continue;
    if (Math.max(0, Number(march.troops) || 0) <= 0) continue;
    if (march.status !== 'marching' && march.status !== 'returning') continue;
    const path =
      march.status === 'returning'
        ? Array.isArray(march.returnPath) && march.returnPath.length
          ? march.returnPath
          : [...(march.path || [])].reverse()
        : march.path;
    const points = pathPoints(path, layout);
    if (!points.length) continue;
    const duration = Math.max(1, (Number(march.arriveAt) || 0) - (Number(march.startAt) || 0));
    const progress = Math.max(0, Math.min(1, (srvNow - (Number(march.startAt) || 0)) / duration));
    const marker = pointAtProgress(points, progress);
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

function onCanvasClick(e) {
  if (ignoreNextClick) {
    ignoreNextClick = false;
    return;
  }
  const hit = cellFromPointer(e.clientX, e.clientY);
  // 变更驻扎点模式优先：点哪格就把部队改派到哪格
  if (handleRetargetPickClick(hit)) {
    drawScene(performance.now());
    return;
  }
  // 先判断有没有点中其他玩家的部队标记：点中就打开「设置追击兵力」
  const marker = marchMarkerAtPointer(e.clientX, e.clientY);
  if (marker) {
    chaseMarch(marker);
    return;
  }
  if (attackState.active) {
    handleAttackClick(hit);
    drawScene(performance.now());
    return;
  }
  // 再点同一格就取消选中；点图外也清空
  selected = hit && selected && hit.x === selected.x && hit.y === selected.y ? null : hit;
  refs.canvas.dataset.selected = selected ? `${selected.x + 1},${selected.y + 1}` : '';
  drawScene(performance.now());
}

function onCanvasPointerDown(e) {
  const gameMap = getGameMap();
  if (!gameMap || !inGameView()) return;
  if (attackState.active) {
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

  if (drag && drag.pointerId === e.pointerId) {
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) > 4) drag.moved = true;
    if (!drag.moved) return;

    const w = refs.canvas.clientWidth;
    const h = refs.canvas.clientHeight;
    const layout = mapLayout(w, h, gameMap);
    const clamped = clampCamera(drag.panX + dx, drag.panY + dy, camera.scale, w, h, layout);
    camera.panX = clamped.panX;
    camera.panY = clamped.panY;
    camera.targetPanX = camera.panX;
    camera.targetPanY = camera.panY;
    drawScene(performance.now());
    return;
  }

  if (!gameMap || !inGameView()) {
    refs.canvas.style.cursor = 'default';
    return;
  }
  if (attackState.active) {
    refs.canvas.style.cursor = 'crosshair';
    return;
  }
  const hovered = marchHoverAtPointer(e.clientX, e.clientY);
  const hoverId = hovered ? hovered.id : '';
  if (hoverId !== marchHoverId) {
    marchHoverId = hoverId;
    marchHoverStartedAt = performance.now();
    marchHoverExpired = false;
    drawScene(performance.now());
  } else if (hovered && !marchHoverExpired && performance.now() - marchHoverStartedAt >= MARCH_HOVER_MS) {
    // 鼠标一直停在部队上：3 秒后隐藏；移开再 hover 才会重新计时
    marchHoverExpired = true;
    drawScene(performance.now());
  }
  if (hovered) {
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
  g = refs.canvas.getContext('2d');

  refs.canvas.addEventListener('click', onCanvasClick);
  refs.canvas.addEventListener('pointerdown', onCanvasPointerDown);
  refs.canvas.addEventListener('pointermove', onCanvasPointerMove);
  refs.canvas.addEventListener('pointerup', endDrag);
  refs.canvas.addEventListener('pointercancel', endDrag);
  refs.canvas.addEventListener('pointerleave', () => {
    if (!marchHoverId) return;
    marchHoverId = '';
    marchHoverExpired = false;
    drawScene(performance.now());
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
  });

  new ResizeObserver(resize).observe(refs.canvas);
  window.addEventListener('rts:redraw', () => drawScene(performance.now()));
  // 行军标记需要持续移动；in-app 浏览器里 rAF 可能不推进，补一个低频重绘兜底
  setInterval(() => {
    if (inGameView()) drawScene(performance.now());
  }, 400);
  resize();
  requestAnimationFrame(frame);
}
