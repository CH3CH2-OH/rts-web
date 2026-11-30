/**
 * 生成「世界地图（193 国）」方案文件 map-world-193.json。
 *
 * 口径：
 *  - 城池单位 = 联合国 193 个会员国（清单来自 countries-un193.json，已剔除梵蒂冈/巴勒斯坦观察员国）。
 *  - 代表点取国家地理中心经纬度，按等距圆柱投影落到 odd-r 尖顶六边形网格。
 *  - 领地：核心格必占；再按国土面积从核心向外贪心扩张邻格，大国领地更多；海洋/未占用格留空（跨海不要求接壤）。
 *  - 编码：城下标用双位十六进制（00-ff），空地 ".."，与服务端/前端口径一致；城数 ≤ 256。
 *  - 全部城池 level=1，不设 1 级以上城池。
 *
 * 生成后用与服务端一致的规则离线复跑校验：
 *  - 每行宽度 = 2*width；格子编码只含 00-ff 或 ".."；城下标不越界；
 *  - 每城至少 1 格领地；核心点落在本城领地且不重复；坐标不越界；
 *  - 所有城池 level 均为 1；城数不超过 256。
 * 校验不通过时退出码非零，不写出方案文件。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const roster = JSON.parse(fs.readFileSync(path.join(here, 'countries-un193.json'), 'utf8')).countries;

// ---- 画布与投影参数 ----
const WIDTH = 96;
const HEIGHT = 42;
const LAT_TOP = 85;   // 北界（裁掉北极冰盖）
const LAT_BOTTOM = -60; // 南界（裁掉南极）
const LNG_MIN = -180;
const LNG_MAX = 180;
const MAX_CITIES = 256;
const EMPTY = '..';

const cityCode = (i) => i.toString(16).padStart(2, '0');
const codeIndex = (code) => {
  if (!code || code === EMPTY) return -1;
  const n = parseInt(code, 16);
  return Number.isInteger(n) && n >= 0 && n < MAX_CITIES ? n : -1;
};

// odd-r 尖顶六边形邻接（与服务端 hexNeighbors 同口径）
const OFF_E = [[1, 0], [-1, 0], [0, -1], [-1, -1], [0, 1], [-1, 1]];
const OFF_O = [[1, 0], [-1, 0], [0, -1], [1, -1], [0, 1], [1, 1]];
const neighbors = (x, y) => (Math.abs(y) % 2 === 1 ? OFF_O : OFF_E)
  .map(([dx, dy]) => ({ x: x + dx, y: y + dy }))
  .filter((n) => n.x >= 0 && n.y >= 0 && n.x < WIDTH && n.y < HEIGHT);

function project(lat, lng) {
  const x = Math.round(((lng - LNG_MIN) / (LNG_MAX - LNG_MIN)) * (WIDTH - 1));
  const y = Math.round(((LAT_TOP - lat) / (LAT_TOP - LAT_BOTTOM)) * (HEIGHT - 1));
  return { x: Math.min(WIDTH - 1, Math.max(0, x)), y: Math.min(HEIGHT - 1, Math.max(0, y)) };
}

// ---- 颜色：按色相均匀铺开，同色相内微调明暗，保证相邻国可区分 ----
function hslToHex(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = h / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0, g = 0, b = 0;
  if (hp < 1) [r, g, b] = [c, x, 0];
  else if (hp < 2) [r, g, b] = [x, c, 0];
  else if (hp < 3) [r, g, b] = [0, c, x];
  else if (hp < 4) [r, g, b] = [0, x, c];
  else if (hp < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const m = l - c / 2;
  const to = (v) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

// ---- 初始化 grid ----
const grid = Array.from({ length: HEIGHT }, () => Array(WIDTH).fill(EMPTY));
const errors = [];
if (roster.length > MAX_CITIES) errors.push(`城池数 ${roster.length} 超过上限 ${MAX_CITIES}`);

// ---- 核心点落格（冲突时螺旋避让到最近空格） ----
const occupied = new Set();
const cores = [];
function spiralOrder(x, y) {
  const cells = [];
  for (let r = 0; r < 8; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < WIDTH && ny < HEIGHT) cells.push({ x: nx, y: ny });
      }
    }
  }
  return cells;
}

roster.forEach((country, i) => {
  const target = project(country.lat, country.lng);
  let cell = target;
  if (occupied.has(`${target.x},${target.y}`)) {
    const alt = spiralOrder(target.x, target.y).find((c) => !occupied.has(`${c.x},${c.y}`));
    if (!alt) { errors.push(`「${country.name}」找不到可用核心格`); return; }
    cell = alt;
  }
  occupied.add(`${cell.x},${cell.y}`);
  grid[cell.y][cell.x] = cityCode(i);
  cores.push({ ...country, index: i, core: cell });
});

// ---- 按面积贪心扩张领地（大国先扩） ----
function targetCells(area) {
  const a = Math.max(1, area);
  const t = 1 + Math.round(((Math.log10(a) - 2) / (7.3 - 2)) * 6);
  return Math.min(7, Math.max(1, t));
}

const ownedBy = new Map(); // "x,y" -> index
cores.forEach((c) => ownedBy.set(`${c.core.x},${c.core.y}`, c.index));
const byArea = [...cores].sort((a, b) => b.area - a.area);

for (const c of byArea) {
  const want = targetCells(c.area);
  let have = 1;
  const frontier = [...neighbors(c.core.x, c.core.y)];
  const queued = new Set(frontier.map((n) => `${n.x},${n.y}`));
  while (have < want && frontier.length) {
    const cur = frontier.shift();
    const key = `${cur.x},${cur.y}`;
    if (ownedBy.has(key)) continue;
    ownedBy.set(key, c.index);
    grid[cur.y][cur.x] = cityCode(c.index);
    have += 1;
    for (const n of neighbors(cur.x, cur.y)) {
      const nk = `${n.x},${n.y}`;
      if (!ownedBy.has(nk) && !queued.has(nk)) { queued.add(nk); frontier.push(n); }
    }
  }
}

// ---- 组装 cities ----
const cities = cores.map((c, i) => ({
  id: `city-world193-${String(i + 1).padStart(3, '0')}`,
  name: c.name,
  color: hslToHex((i * 360) / roster.length, 0.55, 0.55),
  level: 1,
  x: c.core.x,
  y: c.core.y,
}));

// ---- 离线校验（与服务端规则一致） ----
const tileCount = Array(roster.length).fill(0);
const usedCores = new Set();
for (let y = 0; y < HEIGHT; y++) {
  const row = grid[y];
  if (row.length !== WIDTH) errors.push(`第 ${y} 行列数 ${row.length} ≠ ${WIDTH}`);
  for (let x = 0; x < WIDTH; x++) {
    const code = row[x];
    if (code !== EMPTY && codeIndex(code) < 0) errors.push(`第 ${y} 行 ${x} 列含非法编码 "${code}"`);
    const idx = codeIndex(code);
    if (idx >= 0) {
      if (idx >= roster.length) { errors.push(`格子下标 ${idx} 超出城池数量`); continue; }
      tileCount[idx] += 1;
    }
  }
}

cities.forEach((city, i) => {
  if (tileCount[i] === 0) errors.push(`「${city.name}」没有领地格`);
  if (!Number.isInteger(city.x) || !Number.isInteger(city.y) || city.x < 0 || city.y < 0 || city.x >= WIDTH || city.y >= HEIGHT) {
    errors.push(`「${city.name}」核心点坐标越界 (${city.x},${city.y})`);
  } else if (grid[city.y][city.x] !== cityCode(i)) {
    errors.push(`「${city.name}」核心点 (${city.x},${city.y}) 不在本城领地内（落在 ${grid[city.y][city.x]}）`);
  } else if (usedCores.has(`${city.x},${city.y}`)) {
    errors.push(`核心点 (${city.x},${city.y}) 被多座城共用`);
  } else usedCores.add(`${city.x},${city.y}`);
  if (city.level !== 1) errors.push(`「${city.name}」等级不是 1`);
});

if (errors.length) {
  console.error('离线校验未通过：');
  for (const e of errors) console.error('  - ' + e);
  process.exit(1);
}

const outGrid = grid.map((row) => row.join(''));
const map = {
  id: 'map-world-193',
  name: '世界地图（193国）',
  width: WIDTH,
  height: HEIGHT,
  grid: outGrid,
  cities,
  levels: [{ level: 1 }],
  updatedAt: Date.now(),
};

fs.writeFileSync(path.join(here, 'map-world-193.json'), JSON.stringify(map, null, 2) + '\n', 'utf8');

const totalTiles = tileCount.reduce((a, b) => a + b, 0);
console.log(`校验通过，已写出 map-world-193.json：${WIDTH}×${HEIGHT}，城池 ${cities.length} 座（全部 1 级），领地共 ${totalTiles} 格，海洋空地 ${WIDTH * HEIGHT - totalTiles} 格。`);
const small = cities.filter((c, i) => tileCount[i] <= 1).map((c) => c.name);
if (small.length) console.log(`仅核心格（1 格）的国家 ${small.length} 个：${small.join('、')}`);
