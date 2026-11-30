/**
 * 生成「世界地图（国家版）」方案文件 map-world-countries.json。
 *
 * 版图复用旧 map-world.json 中已通过服务端校验的连通六边形网格（grid 不改动），
 * 仅把城池替换为现实国家：槽位按现实大洲相对位置对应，全部为 1 级城，不设 2 级及以上。
 *
 * 生成后立即用与服务端一致的规则离线复跑校验：
 *  - 每行宽度一致；格子字符只含 0-9a-z 与 "."；城池下标不越界；
 *  - 每座城至少有一个领地格，核心点落在本城领地内且不重复；
 *  - 每座城至少与另一座城领地六边形接壤（odd-r 尖顶六边形，奇数行右移半格）；
 *  - 所有城池 level 均为 1；城数不超过 36。
 * 校验不通过时退出码非零，不写出方案文件。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = path.join(here, 'map-world.json');
const OUT = path.join(here, 'map-world-countries.json');

const CHARS = '0123456789abcdefghijklmnopqrstuvwxyz';
const EMPTY = '.';
const MAX_CITIES = CHARS.length;

// 槽位顺序必须与旧 grid 字符下标一一对应；坐标沿用旧版图核心点（grid 不变即仍在本城领地内）。
const ROSTER = [
  { name: '德国',   color: '#3fe0c8', x: 15, y: 4 }, // 0  欧洲中北
  { name: '英国',   color: '#e8b45a', x: 19, y: 6 }, // 1  西北欧海岛
  { name: '法国',   color: '#e0564f', x: 15, y: 9 }, // 2  西欧
  { name: '尼日利亚', color: '#4aa3e0', x: 19, y: 11 }, // 3  西非
  { name: '南非',   color: '#9d7ce8', x: 16, y: 14 }, // 4  南部非洲
  { name: '埃及',   color: '#6fbf5f', x: 12, y: 12 }, // 5  东北非
  { name: '墨西哥', color: '#ef8a3a', x: 11, y: 7 },  // 6  北美南部
  { name: '美国',   color: '#d9609f', x: 8,  y: 15 }, // 7  北美东部
  { name: '加拿大', color: '#a7b3b1', x: 4,  y: 17 }, // 8  北美北部
  { name: '巴西',   color: '#5b7ce0', x: 8,  y: 10 }, // 9  南美
  { name: '中国',   color: '#d3c04a', x: 16, y: 19 }, // a 东亚
  { name: '印度',   color: '#e8f2f0', x: 17, y: 24 }, // b 南亚
  { name: '沙特',   color: '#d25941', x: 12, y: 17 }, // c 西亚
  { name: '日本',   color: '#6adc9e', x: 13, y: 22 }, // d 东亚海岛
  { name: '印尼',   color: '#8bdc6a', x: 13, y: 27 }, // e 东南亚群岛
];

const source = JSON.parse(fs.readFileSync(SOURCE, 'utf8'));
const width = source.width;
const height = source.height;
const grid = source.grid.map((row) => String(row));

const errors = [];
if (ROSTER.length > MAX_CITIES) errors.push(`城池数 ${ROSTER.length} 超过上限 ${MAX_CITIES}`);

// 行宽与字符校验
for (let y = 0; y < height; y++) {
  const row = grid[y] || '';
  if (row.length !== width) errors.push(`第 ${y} 行宽度 ${row.length} ≠ ${width}`);
  for (const ch of row) {
    if (ch !== EMPTY && CHARS.indexOf(ch) < 0) errors.push(`第 ${y} 行含非法字符 "${ch}"`);
  }
}

const idx = (ch) => CHARS.indexOf(ch);
const tileCount = Array(ROSTER.length).fill(0);
const adjacency = Array.from({ length: ROSTER.length }, () => new Set());
const OFF_E = [[-1, 0], [1, 0], [-1, -1], [0, -1], [-1, 1], [0, 1]];
const OFF_O = [[-1, 0], [1, 0], [0, -1], [1, -1], [0, 1], [1, 1]];

for (let y = 0; y < height; y++) {
  for (let x = 0; x < width; x++) {
    const i = idx(grid[y][x]);
    if (i < 0) continue;
    if (i >= ROSTER.length) { errors.push(`格子下标 ${i} 超出城池数量`); continue; }
    tileCount[i]++;
    const off = Math.abs(y) % 2 === 1 ? OFF_O : OFF_E;
    for (const [dx, dy] of off) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const j = idx(grid[ny][nx]);
      if (j >= 0 && j !== i) { adjacency[i].add(j); adjacency[j].add(i); }
    }
  }
}

const usedCores = new Set();
ROSTER.forEach((c, i) => {
  const ch = CHARS[i];
  if (tileCount[i] === 0) errors.push(`「${c.name}」没有领地格`);
  if (!Number.isInteger(c.x) || !Number.isInteger(c.y) || c.x < 0 || c.y < 0 || c.x >= width || c.y >= height) {
    errors.push(`「${c.name}」核心点坐标越界 (${c.x},${c.y})`);
  } else if (grid[c.y][c.x] !== ch) {
    errors.push(`「${c.name}」核心点 (${c.x},${c.y}) 不在本城领地内（落在 "${grid[c.y][c.x]}"）`);
  } else if (usedCores.has(`${c.x},${c.y}`)) {
    errors.push(`核心点 (${c.x},${c.y}) 被多座城共用`);
  } else {
    usedCores.add(`${c.x},${c.y}`);
  }
  if (!adjacency[i].size) errors.push(`「${c.name}」没有和其他城池接壤`);
  if (c.level !== undefined && c.level !== 1) errors.push(`「${c.name}」等级不是 1`);
});

if (errors.length) {
  console.error('离线校验未通过：');
  for (const e of errors) console.error('  - ' + e);
  process.exit(1);
}

const cities = ROSTER.map((c, i) => ({
  id: `city-world-cn-${String(i + 1).padStart(2, '0')}`,
  name: c.name,
  color: c.color,
  level: 1,
  x: c.x,
  y: c.y,
}));

const map = {
  id: 'map-world-countries',
  name: '世界地图（国家）',
  width,
  height,
  grid,
  cities,
  levels: [{ level: 1 }],
  updatedAt: Date.now(),
};

fs.writeFileSync(OUT, JSON.stringify(map, null, 2) + '\n', 'utf8');

console.log(`校验通过，已写出 ${path.basename(OUT)}：${width}×${height}，城池 ${cities.length} 座（全部 1 级）。`);
cities.forEach((c, i) => {
  console.log(`  ${CHARS[i]} ${c.name}  核心=(${c.x},${c.y})  领地 ${tileCount[i]} 格  邻=[${[...adjacency[i]].map((j) => cities[j].name).join('、')}]`);
});
