import { hexEdgeNeighbor, hexMetrics, hexPath, strokeHexEdges, traceHex } from './hex.js';
import { colorWithAlpha, innerContours } from './cityOutline.js';
import {
  TERRAIN_EMPTY,
  TERRAIN_LIST,
  loadTerrainImages,
  normalizeTerrainGrid,
  normalizeWildTerrain,
  reloadTerrainImage,
  terrainCodeAt,
} from './terrain.js';
import {
  CELL_BUILD,
  CELL_MARCH,
  CELL_SLOW,
  cellAttrAt,
  normalizeCellAttrGrid,
  withCellAttr,
} from './cellAttrs.js';
import { drawCellAttrIcons } from './cellAttrIcons.js';
import { drawGroundBase, drawNaturalFeature } from './mapGround.js';
import {
  backgroundCoversCell,
  cellHiddenByBackground,
  mapBackgroundImage,
  mapBackgroundUrl,
  onMapBackgroundLoad,
  paintMapBackground,
  terrainHiddenByBackground,
} from './mapBackground.js';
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
} from './decor.js';

const el = (id) => document.getElementById(id);

export function missingCoreError(map) {
  const missing = (map && Array.isArray(map.cities) ? map.cities : [])
    .filter((city) => city.x === null || city.y === null);
  if (!missing.length) return '';
  const names = missing.map((city) => `「${city.name}」`).join('、');
  return `${names} 还没有设置核心点。选中该城后点「核心点」，在本城领地内点一格把它设为核心。`;
}

const host = {
  allowAssetAdmin: true,
  allowBackground: true,
  toast() {},
  toastUnlessEditExpired() {},
  async api() { return {}; },
  getSnapshot() { return null; },
  async refresh() {},
  applySnapshot() {},
  mapEditDenied() { return false; },
  async acquireEditLock() {},
  releaseEditLockQuiet() {},
  mapEditBlocked: false,
  mapLockId: '',
  mapEditSession: 0,
  activeView: 'maps',
};

const mapRefs = {
  get mapList() { return el('mapList'); },
  get mapPickerBtn() { return el('mapPickerBtn'); },
  get cityList() { return el('cityList'); },
  get cityPager() { return el('cityPager'); },
  get copyCityLayoutBtn() { return el('copyCityLayoutBtn'); },
  get inspectCityBtn() { return el('inspectCityBtn'); },
  get cityFilter() { return el('cityFilter'); },
  get cityLevelList() { return el('cityLevelList'); },
  get addCityLevelBtn() { return el('addCityLevelBtn'); },
  get brushErase() { return el('brushErase'); },
  get addCityBtn() { return el('addCityBtn'); },
  get mapCanvas() { return el('mapCanvas'); },
  get mapW() { return el('mapW'); },
  get mapH() { return el('mapH'); },
  get zoomInBtn() { return el('zoomInBtn'); },
  get zoomOutBtn() { return el('zoomOutBtn'); },
  get zoomLabel() { return el('zoomLabel'); },
  get mapStatus() { return el('mapStatus'); },
};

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
  if (levels.length >= 10) return host.toast('最多 10 级城池', 'error');
  let next = 1;
  while (levels.includes(next)) next += 1;
  markers[String(next)] = '';
  editor.map.levelMarkers = markers;
  editor.markerLevel = next;
  renderCities();
  drawMap();
}

function renderCityLevels() {
  const list = mapRefs.cityLevelList;
  if (!list) return;
  list.innerHTML = '';
  if (!editor.map) return;
  const rows = cityLevels();
  if (mapRefs.addCityLevelBtn) {
    mapRefs.addCityLevelBtn.disabled = rows.length >= 10;
    mapRefs.addCityLevelBtn.textContent = rows.length >= 10 ? '已达 10 级' : '＋ 新增等级';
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
    const list = mapRefs.cityList;
    if (!list) return;
    const next = cityRowsPerPage(list);
    if (!next || next === editor.cityPageSize) return;
    editor.cityPageSize = next;
    renderCities();
  });
}

function renderCityPager(pageCount, total) {
  const pager = mapRefs.cityPager;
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
  const list = mapRefs.cityList;
  if (!list) return;
  list.innerHTML = '';
  if (mapRefs.inspectCityBtn) mapRefs.inspectCityBtn.classList.toggle('primary', !!editor.cityInspect);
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
  if (mapRefs.brushErase) {
    mapRefs.brushErase.classList.toggle('active', editor.tool === 'erase');
    mapRefs.brushErase.textContent = '空地（擦除）';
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
  if (mapRefs.mapCanvas) mapRefs.mapCanvas.style.cursor = mapCursor();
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
  if (mapRefs.mapCanvas) mapRefs.mapCanvas.style.cursor = mapCursor();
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
  if (mapRefs.mapCanvas) mapRefs.mapCanvas.style.cursor = mapCursor();
  renderCities();
  drawMap();
  showMapStatus(editor.cityInspect
    ? '查看城池：在地图上点击一座城的领地，高亮它的内轮廓，列表只留下这一座。再点一次「查看城池」退出。'
    : '已退出查看城池。');
  if (editor.cityInspect) host.toast('查看城池：点击地图上的一座城');
}

function inspectCityAt(cell) {
  const map = editor.map;
  if (!map || !cell) return;
  const cityIdx = cityIndexOf(cellChar(cell.x, cell.y));
  const body = cities();
  if (cityIdx < 0 || !body[cityIdx]) {
    host.toast('这一格没有城池，请点在城池领地上', 'error');
    return;
  }
  const city = body[cityIdx];
  editor.inspectCityId = city.id;
  editor.cityId = city.id;
  editor.tool = 'city';
  editor.cityPage = 0;
  if (mapRefs.cityFilter) mapRefs.cityFilter.value = '';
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
  if (!map || !hex || !mapRefs.mapCanvas) return;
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
  const viewW = mapRefs.mapCanvas.clientWidth || 0;
  const viewH = mapRefs.mapCanvas.clientHeight || 0;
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
  mapRefs.mapCanvas.style.cursor = mapCursor();
  renderCities();
  drawMap();
  showMapStatus('复制城池：把鼠标移到地图上的某座城，左键点击复制它的领地布局；复制后右键地图粘贴。');
  host.toast('复制城池：鼠标移到地图上，左键点击要复制的城');
}

function copyCityAt(cell) {
  const map = editor.map;
  if (!map || !cell) return;
  const ch = cellChar(cell.x, cell.y);
  const cityIdx = cityIndexOf(ch);
  const body = cities();
  if (cityIdx < 0 || !body[cityIdx]) {
    host.toast('这一格没有城池，请把鼠标移到已有城池的领地上再点左键', 'error');
    return;
  }
  const cells = [];
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      if (cellChar(x, y) === ch) cells.push({ dx: x - cell.x, dy: y - cell.y });
    }
  }
  if (!cells.length) {
    host.toast('这座城还没有领地，无法复制', 'error');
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
  mapRefs.mapCanvas.style.cursor = mapCursor();
  drawMap();
  showMapStatus(`已复制「${editor.cityTemplate.sourceName}」的领地（${cells.length} 格）。把鼠标移到目标位置，绿色预览时右键粘贴；粘贴会覆盖命中的城池格子。`, 'ok');
  host.toast(`已复制「${editor.cityTemplate.sourceName}」，右键粘贴`);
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
    host.toast(`${placement.reason}，换一个位置再右键`, 'error');
    drawMap();
    return;
  }
  const { minX, minY, maxX, maxY } = placement.bounds;
  const shift = expandMapForBounds(minX, minY, maxX, maxY);
  if (!shift) {
    host.toast('粘贴范围超过编辑器上限，无法扩展地图', 'error');
    drawMap();
    return;
  }
  const placedAnchor = { x: anchor.x + shift.left, y: anchor.y + shift.top };
  placement = buildPastePlacement(placedAnchor);
  if (!placement || !placement.valid) {
    host.toast(placement ? placement.reason : '粘贴失败', 'error');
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
    host.toast(`一张地图最多 ${MAX_CITIES} 座城池，这次粘贴会超出上限`, 'err');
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
  mapRefs.mapCanvas.style.cursor = mapCursor();
  scheduleMeta();
  renderCities();
  drawMap();
  const deletedNames = [...doomed].map((i) => `「${body[i].name || `城 ${i + 1}`}」`);
  const expanded = !!(shift.left || shift.top || shift.right || shift.bottom);
  const coveredText = cutNames.length || deletedNames.length
    ? `；覆盖了 ${cutNames.length + deletedNames.length} 座城${deletedNames.length ? `，${deletedNames.join('、')} 被完全覆盖并删除` : ''}`
    : '';
  if (mapRefs.mapStatus) {
    showMapStatus(`已粘贴一座新城池「${city.name}」${coveredText}${expanded ? '，地图已自动扩展' : ''}，记得保存。`, 'ok');
  }
  host.toast(`已粘贴新城「${city.name}」${deletedNames.length ? '，完整覆盖的城已删除' : ''}`);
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
    host.toast(`一张地图最多 ${MAX_CITIES} 座城池`, 'err');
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
    host.toast(text, 'error');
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
    host.toast('请先选择一张 PNG 图片', 'error');
    return;
  }
  const asset = pendingAsset;
  const data = await host.api('/map-assets', {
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
  host.toast(reloaded ? `已更换 ${asset.name}` : text, reloaded ? 'ok' : 'error');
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
    const data = await host.api('/map-assets/hide', {
      method: 'POST',
      body: JSON.stringify({ kind, code }),
    });
    applyHiddenAssets(data);
    if (editor.map) drawMap();
    showMapStatus(`已删除素材「${name}」。再点一次「删除素材」退出。`, 'ok');
    host.toast(`已删除 ${name}`);
  } catch (err) {
    host.toast(err.message, 'error');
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
    applyHiddenAssets(await host.api('/map-assets'));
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
  if (!host.allowBackground) return;
  const data = await host.api('/map-backgrounds');
  sharedBackgrounds = Array.isArray(data.backgrounds) ? data.backgrounds : [];
  renderWildBackground();
}

function renderWildBackground() {
  if (!host.allowBackground) return;
  const preview = document.getElementById('wildBackgroundPreview');
  const hint = document.getElementById('wildBackgroundHint');
  const clearBtn = document.getElementById('clearBackgroundBtn');
  const select = document.getElementById('sharedBackgroundSelect');
  const map = editor.map;
  const mode = backgroundModeOfMap(map);
  if (!sharedBackgroundsLoaded) {
    sharedBackgroundsLoaded = true;
    loadSharedBackgrounds().catch((e) => host.toast(e.message, 'error'));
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
  if (!editor.map || host.mapEditDenied()) return null;
  const data = await host.api('/map-background', {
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
    host.toast('请上传 JPG、PNG 或 WEBP 图片', 'error');
    return;
  }
  if (file.size > 10 * 1024 * 1024) {
    host.toast('图片需小于 10MB', 'error');
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    postMapBackground({
      dataUrl: String(reader.result || ''),
      mode: backgroundModeOfMap(editor.map),
    }).catch((e) => host.toastUnlessEditExpired(e));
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
  const cw = mapRefs.mapCanvas.clientWidth || 0;
  const ch = mapRefs.mapCanvas.clientHeight || 0;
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
  const wrap = mapRefs.mapCanvas.parentElement;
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
  mapRefs.mapCanvas.style.width = `${cssW}px`;
  mapRefs.mapCanvas.style.height = `${cssH}px`;
  mapRefs.mapCanvas.width = Math.floor(cssW * dpr);
  mapRefs.mapCanvas.height = Math.floor(cssH * dpr);
  mapRefs.mapCanvas.dataset.dpr = String(dpr);

  if (!editor.viewReady && mapRefs.mapCanvas.clientWidth > 0) {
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
  if (mapRefs.zoomLabel) mapRefs.zoomLabel.textContent = `${Math.round(editor.zoom * 100)}%`;
}

/** 以画布内某点为锚点缩放：锚点下的格子保持不动 */
function zoomTo(nextZoom, pivotX, pivotY) {
  const map = editor.map;
  if (!map || !hex) return;
  const zoom = Math.max(0.3, Math.min(3, nextZoom));
  const radius = clampRadius(editor.baseRadius * zoom);
  if (radius === hex.radius) { editor.zoom = zoom; syncZoomLabel(); return; }

  const cw = mapRefs.mapCanvas.clientWidth;
  const ch = mapRefs.mapCanvas.clientHeight;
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
    && store.dpr === Number(mapRefs.mapCanvas.dataset.dpr || 1)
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
    dpr: Number(mapRefs.mapCanvas.dataset.dpr || 1),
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
  forEachMapCell(vx, vy, { cssW: mapRefs.mapCanvas.clientWidth, cssH: mapRefs.mapCanvas.clientHeight }, (x, y, cx, cy) => {
    const flags = cellAttrAt(rows, x, y);
    if (!flags) return;
    drawCellAttrIcons(ctx, cx, cy, radius, flags);
  });
  ctx.restore();
}

function drawMap() {
  const map = editor.map;
  const c = mapRefs.mapCanvas;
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
  const rect = mapRefs.mapCanvas.getBoundingClientRect();
  return pxToCell(evt.clientX - rect.left, evt.clientY - rect.top);
}

function paintAt(evt) {
  const map = editor.map;
  if (!map || !hex || host.mapEditBlocked) return;
  const rect = mapRefs.mapCanvas.getBoundingClientRect();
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
      host.toast(message, 'error');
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
  const rect = mapRefs.mapCanvas.getBoundingClientRect();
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
  const node = mapRefs.mapStatus;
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
  if (!editor.map || host.mapEditDenied()) {
    if (!editor.map) host.toast('请先选择地图', 'error');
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
  if (!editor.map || host.mapEditDenied()) {
    if (!editor.map) host.toast('请先选择地图', 'error');
    return;
  }
  const name = String(raw || '').trim().slice(0, 6);
  if (!name) {
    host.toast('请填写地图名称', 'error');
    return;
  }
  const data = await host.api(`/maps/${encodeURIComponent(editor.map.id)}/rename`, {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
  const next = data.map && data.map.name ? data.map.name : name;
  editor.map.name = next;
  if (host.getSnapshot() && Array.isArray(data.maps)) host.getSnapshot().maps = data.maps;
  else if (host.getSnapshot() && Array.isArray(host.getSnapshot().maps)) {
    const row = host.getSnapshot().maps.find((item) => item.id === editor.map.id);
    if (row) row.name = next;
  }
  renderMapList();
  closeMapRename();
  host.toast(`已重命名为 ${next}`);
}

function setMapPickerOpen(open) {
  const menu = mapRefs.mapList;
  const btn = mapRefs.mapPickerBtn;
  if (!menu || !btn) return;
  menu.hidden = !open;
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function renderMapList() {
  const menu = mapRefs.mapList;
  if (!menu) return;
  menu.innerHTML = '';
  const maps = host.getSnapshot() && Array.isArray(host.getSnapshot().maps) ? host.getSnapshot().maps : [];
  const current = editor.map ? maps.find((item) => item.id === editor.map.id) : null;
  const label = mapRefs.mapPickerBtn && mapRefs.mapPickerBtn.querySelector('.map-picker-label');
  if (label) label.textContent = current ? current.name : (maps.length ? '选择地图' : '暂无地图');
  if (mapRefs.mapPickerBtn) {
    mapRefs.mapPickerBtn.title = current ? current.name : '选择要编辑的地图';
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
      loadMap(m.id).catch((e) => host.toastUnlessEditExpired(e));
    });
    const exp = document.createElement('button');
    exp.type = 'button';
    exp.className = 'map-item-export';
    exp.textContent = '导出';
    exp.title = `导出「${m.name}」`;
    exp.addEventListener('click', (event) => {
      event.stopPropagation();
      exportMap(m.id).catch((e) => host.toast(e.message, 'error'));
    });
    item.append(open, exp);
    menu.append(item);
  }
}

async function exportMap(id) {
  let map = editor.map && editor.map.id === id ? editor.map : null;
  if (!map) {
    const data = await host.api(`/maps/${encodeURIComponent(id)}`);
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
  host.toast(`已导出 ${map.name}`);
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
  const saved = await host.api('/maps/import', {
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
  await host.refresh();
  await loadMap(id);
  const importedName = saved.map.name || '地图';
  const kept = source.id && id === String(source.id);
  const detail = kept ? `编号仍是 ${id}` : `文件里没有原编号，已新编 ${id}`;
  showMapStatus(`已导入「${importedName}」，${detail}，并已打开。`, 'ok');
  host.toast(`已导入 ${importedName}，${detail}`);
}

async function loadMap(id) {
  const shouldLock = host.activeView === 'maps';
  if (shouldLock) await host.acquireEditLock('map', id);
  const previous = shouldLock && host.mapLockId && host.mapLockId !== id ? host.mapLockId : '';
  let map;
  try {
    ({ map } = await host.api(`/maps/${encodeURIComponent(id)}`));
  } catch (err) {
    if (shouldLock && host.mapLockId !== id) host.releaseEditLockQuiet('map', id);
    throw err;
  }
  editor.map = map;
  editor.cityPage = 0;
  editor.cityFlash = null;
  editor.cityLocateId = null;
  editor.cityInspect = false;
  editor.inspectCityId = null;
  editor.cityQuery = '';
  if (mapRefs.cityFilter) mapRefs.cityFilter.value = '';
  if (mapRefs.mapCanvas) mapRefs.mapCanvas.style.cursor = '';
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
    host.mapLockId = id;
    host.mapEditBlocked = false;
    if (previous) host.releaseEditLockQuiet('map', previous);
  }
  clearMapStatus();
}

async function saveMap() {
  if (!editor.map || host.mapEditDenied()) return;
  const session = host.mapEditSession;
  const mapId = editor.map.id;
  // 保存前校验：每座城都必须有核心点
  const coreError = missingCoreError(editor.map);
  if (coreError) {
    showMapStatus(`不能保存：${coreError}`);
    host.toast('有城池没有核心点，不能保存', 'error');
    renderCities();
    return;
  }
  // 跨海世界地图允许海洋隔断：岛国/隔海国家不必与其他城池领地接壤，不再据此阻断保存。
  // 保存时按领地最外圈格子算出真实尺寸，四周空白不写进地图
  const bounds = cropToContent();
  if (!bounds) {
    showMapStatus('不能保存：地图上还没有任何城池领地。先用「增加领地」给某座城涂出至少一格，再设核心点。');
    host.toast('没有领地格子，无法计算地图尺寸', 'error');
    return;
  }
  let map;
  try {
    ({ map } = await host.api(`/maps/${encodeURIComponent(mapId)}`, {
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
  if (session !== host.mapEditSession || !editor.map || editor.map.id !== mapId) return;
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
  host.toast('地图已保存');
  await host.refresh(true);
}

/** 把当前编辑器里的地图（含未保存修改）写成一张新地图，不写回正在编辑的原地图。 */
async function saveMapAs() {
  if (!editor.map || host.mapEditDenied()) return;
  const originalName = editor.map.name;
  const list = editor.map.cities || [];
  const missing = list.filter((c) => c.x === null || c.x === undefined || c.y === null || c.y === undefined);
  if (missing.length) {
    const names = missing.map((c) => `「${c.name || '未命名城池'}」`).join('、');
    showMapStatus(`不能另存：${names} 还没有设置核心点。选中该城后点「核心点」，在本城领地内点一格把它设为核心。`);
    host.toast('有城池没有核心点，不能另存', 'error');
    renderCities();
    return;
  }
  const draft = croppedMapPayload(editor.map, '');
  if (!draft) {
    showMapStatus('不能另存：地图上还没有任何城池领地。先用「增加领地」给某座城涂出至少一格，再设核心点。');
    host.toast('没有领地格子，无法另存', 'error');
    return;
  }
  const suggested = `${(originalName || '地图').slice(0, 4)}副本`.slice(0, 6);
  const entered = window.prompt('新地图名称（最多 6 个字）', suggested);
  if (entered === null) return;
  const name = entered.trim().slice(0, 6);
  if (!name) {
    host.toast('请填写新地图名称', 'error');
    return;
  }
  const created = await host.api('/maps', {
    method: 'POST',
    body: JSON.stringify({ name, width: draft.width, height: draft.height }),
  });
  const id = created.map && created.map.id;
  if (!id) throw new Error('新建地图失败');
  try {
    await host.api(`/maps/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ ...draft, name }),
    });
  } catch (err) {
    await host.api(`/maps/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
    throw err;
  }
  await host.refresh(true);
  await loadMap(id);
  showMapStatus(`已另存为「${name}」（${draft.width}×${draft.height}）。原地图「${originalName}」未改动。`, 'ok');
  host.toast(`已另存为 ${name}`);
}

async function createMap() {
  const name = window.prompt('新地图名称', `地图 ${(host.getSnapshot() ? host.getSnapshot().maps.length : 0) + 1}`);
  if (name === null) return;
  // 编辑器是无限画布，这里只给一块初始格；最终尺寸由保存时的领地外缘决定
  const data = await host.api('/maps', {
    method: 'POST',
    body: JSON.stringify({ name, width: 96, height: 64 }),
  });
  await host.refresh(true);
  await loadMap(data.map.id);
  showMapStatus('新地图已创建，右键拖动可平移画布，先建城池、再增加领地、最后放核心点，记得保存。', 'ok');
  host.toast('已新建地图');
}

async function deleteMap() {
  if (!editor.map || host.mapEditDenied()) return;
  if (!window.confirm(`删除地图「${editor.map.name}」？`)) return;
  const deletedId = editor.map.id;
  const data = await host.api(`/maps/${encodeURIComponent(deletedId)}`, { method: 'DELETE' });
  if (host.mapLockId === deletedId) host.mapLockId = '';
  editor.map = null;
  host.applySnapshot(data);
  if (data.maps[0]) {
    await loadMap(data.maps[0].id);
  } else {
    fitCanvas();
  }
  host.toast('地图已删除');
}

function hideWorkshopLimits() {
  if (!host.allowAssetAdmin) {
    for (const id of ['replaceTerrainAssetBtn', 'replaceWildAssetBtn', 'replaceDecorAssetBtn', 'replaceMarkerAssetBtn', 'deleteAssetBtn']) {
      const node = el(id);
      if (node) node.hidden = true;
    }
  }
  if (!host.allowBackground) {
    const box = el('wildBackground');
    if (box) box.hidden = true;
  }
}

function refreshActiveAssetPalette() {
  const name = activeAssetTab();
  if (name === 'terrain') renderTerrainPalette();
  else if (name === 'wild') renderWildTerrainPalette();
  else if (name === 'decor') renderDecorPalette();
  else if (name === 'marker') renderLevelMarkerPalette();
}

let bound = false;
function bindMapEditorEvents() {
  if (bound || !mapRefs.mapCanvas) return;
  bound = true;
  el('newMapBtn')?.addEventListener('click', () => createMap().catch((e) => host.toast(e.message, 'error')));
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
  if (mapRefs.mapPickerBtn) {
    mapRefs.mapPickerBtn.addEventListener('click', () => {
      setMapPickerOpen(mapRefs.mapList.hidden);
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
    importMapFile(file).catch((e) => host.toastUnlessEditExpired(e));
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
      host.toast('请上传 PNG 图片', 'error');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      event.currentTarget.value = '';
      host.toast('图片需小于 2MB', 'error');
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
    reader.onerror = () => host.toast('图片读取失败', 'error');
    reader.readAsDataURL(file);
  });
  document.getElementById('assetUploadConfirm')?.addEventListener('click', () => {
    confirmAssetReplace().catch((e) => host.toast(e.message, 'error'));
  });
  el('saveMapBtn')?.addEventListener('click', () => saveMap().catch((e) => host.toastUnlessEditExpired(e)));
  document.getElementById('uploadBackgroundBtn')?.addEventListener('click', () => {
    if (!editor.map || host.mapEditDenied()) return;
    document.getElementById('backgroundFile')?.click();
  });
  document.getElementById('backgroundFile')?.addEventListener('change', (event) => {
    const file = event.currentTarget.files && event.currentTarget.files[0];
    event.currentTarget.value = '';
    uploadMapBackground(file);
  });
  document.getElementById('clearBackgroundBtn')?.addEventListener('click', () => {
    postMapBackground({ clear: true }).catch((e) => host.toastUnlessEditExpired(e));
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
    }).catch((e) => host.toastUnlessEditExpired(e));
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
        host.toastUnlessEditExpired(e);
      });
    });
  });
  onMapBackgroundLoad(() => {
    if (!editor.map) return;
    renderWildBackground();
    drawMap();
  });
  el('saveMapAsBtn')?.addEventListener('click', () => saveMapAs().catch((e) => host.toastUnlessEditExpired(e)));
  el('deleteMapBtn')?.addEventListener('click', () => deleteMap().catch((e) => host.toastUnlessEditExpired(e)));
  el('renameMapBtn')?.addEventListener('click', () => openMapRename());
  document.getElementById('mapRenameCancel')?.addEventListener('click', () => closeMapRename());
  document.getElementById('mapRenameModal')?.addEventListener('click', (event) => {
    if (event.target && event.target.id === 'mapRenameModal') closeMapRename();
  });
  document.getElementById('mapRenameForm')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = document.getElementById('mapRenameInput');
    renameMap(input ? input.value : '').catch((e) => host.toastUnlessEditExpired(e));
  });
  // 缩放：只影响查看比例，不动地图数据
  mapRefs.zoomInBtn?.addEventListener('click', () => zoomTo(editor.zoom * 1.2));
  mapRefs.zoomOutBtn?.addEventListener('click', () => zoomTo(editor.zoom / 1.2));
  mapRefs.mapCanvas.addEventListener(
    'wheel',
    (e) => {
      if (!editor.map) return;
      e.preventDefault();
      const rect = mapRefs.mapCanvas.getBoundingClientRect();
      zoomTo(editor.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX - rect.left, e.clientY - rect.top);
    },
    { passive: false },
  );
  
  loadTerrainImages().then(() => { spriteEpoch += 1; if (editor.map) drawMap(); });
  loadDecorImages().then(() => { spriteEpoch += 1; if (editor.map) drawMap(); });
  renderTerrainPalette();
  
  mapRefs.brushErase?.addEventListener('click', () => {
    editor.tool = 'erase';
    renderCities();
    clearMapStatus();
  });
  mapRefs.addCityBtn?.addEventListener('click', () => addCity());
  if (mapRefs.copyCityLayoutBtn) {
    mapRefs.copyCityLayoutBtn.addEventListener('click', () => beginCityLayoutCopy());
  }
  if (mapRefs.inspectCityBtn) {
    mapRefs.inspectCityBtn.addEventListener('click', () => toggleCityInspect());
  }
  if (mapRefs.cityList && typeof ResizeObserver === 'function') {
    new ResizeObserver(() => scheduleCityPageFit()).observe(mapRefs.cityList);
  }
  if (mapRefs.cityFilter) {
    mapRefs.cityFilter.addEventListener('input', () => applyCityFilter(mapRefs.cityFilter.value));
  }
  if (mapRefs.addCityLevelBtn) mapRefs.addCityLevelBtn.addEventListener('click', () => addCityLevel());
  document.getElementById('addLevelMarkerBtn')?.addEventListener('click', () => addCityLevel());
  document.getElementById('removeLevelMarkerBtn')?.addEventListener('click', () => removeMaxCityLevel());
  document.getElementById('levelMarkerSelect')?.addEventListener('change', () => {
    const select = document.getElementById('levelMarkerSelect');
    editor.markerLevel = Math.floor(Number(select && select.value) || 1);
    renderLevelMarkerPalette();
  });
  if (mapRefs.addRuleCityLevelBtn) {
    mapRefs.addRuleCityLevelBtn.addEventListener('click', () => addRuleCityLevel());
  }
  
  // 右键切换拖拽模式（不触发系统菜单）。粘贴城池时右键仍用来粘贴。拖拽模式下左键平移，否则左键落笔。
  mapRefs.mapCanvas.addEventListener('contextmenu', (e) => e.preventDefault());
  
  mapRefs.mapCanvas.addEventListener('pointerdown', (e) => {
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
      try { mapRefs.mapCanvas.setPointerCapture(e.pointerId); } catch {}
      mapRefs.mapCanvas.style.cursor = editor.layoutCopyMode === 'paste' ? 'crosshair' : 'grabbing';
      scheduleDraw();
      return;
    }
    if (e.button !== 0) return;
    if (host.mapEditBlocked) return;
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
    try { mapRefs.mapCanvas.setPointerCapture(e.pointerId); } catch {}
    paintAt(e);
  });
  mapRefs.mapCanvas.addEventListener('pointermove', (e) => {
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
  mapRefs.mapCanvas.addEventListener('pointerleave', () => {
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
        mapRefs.mapCanvas.style.cursor = mapCursor();
        drawMap();
      }
    }
    editor.painting = false;
  }
  mapRefs.mapCanvas.addEventListener('pointerup', endPointer);
  mapRefs.mapCanvas.addEventListener('pointercancel', endPointer);
  
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      fitCanvas();
      if (!document.getElementById('view-maps')?.hidden) refreshActiveAssetPalette();
    }, 150);
  });
  
  renderCities();
  loadTerrainImages().then(() => { spriteEpoch += 1; if (editor.map) drawMap(); });
  loadDecorImages().then(() => { spriteEpoch += 1; if (editor.map) drawMap(); });
  renderTerrainPalette();
  renderCities();
}

export function applyEditorMap(map) {
  editor.map = map;
  editor.cityPage = 0;
  editor.cityFlash = null;
  editor.cityLocateId = null;
  editor.cityInspect = false;
  editor.inspectCityId = null;
  editor.cityQuery = '';
  if (mapRefs.cityFilter) mapRefs.cityFilter.value = '';
  if (mapRefs.mapCanvas) mapRefs.mapCanvas.style.cursor = '';
  editor.layoutCopyMode = null;
  editor.cityTemplate = null;
  editor.panMoved = false;
  editor.hover = null;
  editor.viewReady = false;
  if (!editor.map) {
    renderCities();
    fitCanvas();
    return;
  }
  if (!Array.isArray(editor.map.cities)) editor.map.cities = [];
  editor.map.terrain = normalizeTerrainGrid(editor.map.terrain, editor.map.width, editor.map.height);
  editor.map.wildTerrain = normalizeWildTerrain(editor.map.wildTerrain);
  editor.map.background = typeof editor.map.background === 'string' ? editor.map.background : '';
  editor.map.backgroundMode = backgroundModeOfMap(editor.map);
  if (!host.allowBackground) {
    editor.map.background = '';
    editor.map.backgroundMode = '';
  }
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
  clearMapStatus();
}

export function createMapEditor(options = {}) {
  host.allowAssetAdmin = options.allowAssetAdmin !== false;
  host.allowBackground = options.allowBackground !== false;
  if (typeof options.toast === 'function') host.toast = options.toast;
  if (typeof options.toastUnlessEditExpired === 'function') host.toastUnlessEditExpired = options.toastUnlessEditExpired;
  if (typeof options.api === 'function') host.api = options.api;
  if (typeof options.getSnapshot === 'function') host.getSnapshot = options.getSnapshot;
  if (typeof options.refresh === 'function') host.refresh = options.refresh;
  if (typeof options.applySnapshot === 'function') host.applySnapshot = options.applySnapshot;
  if (typeof options.mapEditDenied === 'function') host.mapEditDenied = options.mapEditDenied;
  if (typeof options.acquireEditLock === 'function') host.acquireEditLock = options.acquireEditLock;
  if (typeof options.releaseEditLockQuiet === 'function') host.releaseEditLockQuiet = options.releaseEditLockQuiet;
  if (typeof options.getActiveView === 'function') {
    Object.defineProperty(host, 'activeView', { configurable: true, get: options.getActiveView });
  }
  hideWorkshopLimits();
  bindMapEditorEvents();
  return {
    editor,
    load(map) { applyEditorMap(map); },
    toJSON() {
      if (!editor.map) return null;
      const error = missingCoreError(editor.map);
      if (error) throw new Error(error);
      const payload = croppedMapPayload(editor.map, editor.map.name);
      if (!payload) throw new Error('地图上还没有任何城池领地');
      if (!host.allowBackground) {
        payload.background = '';
        payload.backgroundMode = '';
      }
      payload.levels = cityLevels();
      return payload;
    },
    destroy() {
      editor.map = null;
    },
  };
}

export {
  editor,
  host as mapEditorHost,
  loadMap,
  showMapStatus,
  clearMapStatus,
  fitCanvas,
  drawMap,
  renderCities,
  renderMapList,
  renderMapMeta,
  cropToContent,
  croppedMapPayload,
  cityLevels,
  backgroundModeOfMap,
  applyHiddenAssets,
  loadHiddenAssets,
  refreshActiveAssetPalette,
};
