/**
 * 局域网 Web 游戏 · 服务端骨架（多房间 · 账号化登录 · 玩家自建房）
 *
 * 一个 Node.js 进程同时做两件事：
 *   1) HTTP 静态托管 client/ 目录（浏览器直接访问 http://<局域网IP>:3000）
 *   2) 在同一个端口上挂 WebSocket，玩家之间/玩家与服务端实时通信
 *
 * 身份规则（账号化）：
 *   - 登录页把账号名/昵称换成一张一次性凭证（token），存在 localStorage，连接时带上
 *   - 服务端把 token 绑定到固定账号（ID、昵称），账号存盘在 SQLite
 *   - 同一个账号只保留最新一个会话：新登录/新连接会顶掉旧连接，并作废旧 token（close code 4001）
 *   - 不与 IP 关联：同一台设备/同一个网络可以登录多个账号，各占一个座位
 *
 * 房间规则：
 *   - 管理后台创建的房间：固定座位数，坐满且全部准备 → 自动倒计时开局，没有房主
 *   - 玩家自建房：1–12 人，创建者为房主；房主可踢人，并可在「当前在座玩家全部准备」后手动开始
 *   - 房主在大厅/倒计时阶段离开 → 房间立即解散；在对局中退出 → 保留到本局结算后解散
 *   - 同一账号同时只能有一间未结束的自建房
 *   - 坐满后拒绝新连接：close code 4002，不设候补队列
 *
 * 玩法本身（对局内的规则与状态广播）在 [扩展点] 处继续写。
 *
 * 启动：npm start
 * 参数：--port 3000  --host 0.0.0.0
 */

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import {
  DATA_DIR,
  DB_FILE,
  loadAccounts as dbLoadAccounts,
  saveAccounts as dbSaveAccounts,
  loadConfig as dbLoadConfig,
  saveConfig as dbSaveConfig,
  loadMaps as dbLoadMaps,
  saveMaps as dbSaveMaps,
  loadBuildings as dbLoadBuildings,
  saveBuildings as dbSaveBuildings,
  loadRechargeOrders,
  createRechargeOrder,
  decideRechargeOrder,
  rechargeOrderStats,
  loadShop,
  saveShop,
  loadRooms as dbLoadRooms,
  saveRooms as dbSaveRooms,
  loadRoomDrafts as dbLoadRoomDrafts,
  saveRoomDrafts as dbSaveRoomDrafts,
  loadRuleSets as dbLoadRuleSets,
  saveRuleSets as dbSaveRuleSets,
  loadRoundSnapshot,
  saveRoundSnapshot,
  clearRoundSnapshot,
  storageSummary,
} from './db/index.js';
import {
  COST_KINDS,
  DEFAULT_BUILDINGS,
  DEFAULT_CONFIG,
  DEFAULT_SHOP,
  PRODUCE_KINDS,
  RESOURCE_KINDS,
  SHOP_PAY_KINDS,
  SHOP_PRODUCT_KINDS,
  SHOGUNATE_SKILLS,
  TRADE_KINDS,
  clampInt,
  normalizeBuilding as normalizeBuildingParams,
  normalizeConfig,
  normalizeSchemeConfig,
  normalizeShop,
} from './config-defaults.js';
import { dailyProduction, buildingProduction } from './production.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIR = path.resolve(__dirname, '..', 'client');

/* ------------------------------------------------------------------ */
/* 配置                                                                */
/* ------------------------------------------------------------------ */

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        out[key] = next;
        i++;
      } else {
        out[key] = true;
      }
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const PORT = Number(args.port || process.env.PORT || 3000);
const HOST = args.host || process.env.HOST || '0.0.0.0';

const MAX_MESSAGE_BYTES = 8 * 1024;
const MAX_MESSAGE_RATE = 80;
const MAX_NAME_LEN = 14;
const MAX_CHAT_LEN = 120;
const MAX_AVATAR_LEN = 64 * 1024;
const AVATAR_DATA_RE = /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/;
const TOKEN_PATTERN = /^[a-zA-Z0-9_-]{16,64}$/;

// 势力颜色：座位上每个玩家选一个，同一房间内不允许重复
const FACTION_COLORS = [
  { key: 'teal', name: '青', hex: '#3fe0c8' },
  { key: 'amber', name: '琥珀', hex: '#e8b45a' },
  { key: 'red', name: '赤红', hex: '#e0564f' },
  { key: 'blue', name: '蔚蓝', hex: '#4aa3e0' },
  { key: 'violet', name: '紫罗兰', hex: '#9d7ce8' },
  { key: 'green', name: '草绿', hex: '#6fbf5f' },
  { key: 'orange', name: '橙', hex: '#ef8a3a' },
  { key: 'magenta', name: '品红', hex: '#d9609f' },
  { key: 'steel', name: '银灰', hex: '#a7b3b1' },
  { key: 'indigo', name: '深蓝', hex: '#5b7ce0' },
  { key: 'gold', name: '金', hex: '#d3c04a' },
  { key: 'white', name: '白', hex: '#e8f2f0' },
];

// 每种势力颜色配一个固定徽章符号：颜色不重复，徽章也就不重复。
// 附庸显示宗主这一套「颜色 + 符号」，解除关系后重新按自己的颜色取回默认徽章。
const FACTION_BADGES = [
  { key: 'star', glyph: '★' },
  { key: 'hex', glyph: '⬢' },
  { key: 'triangle', glyph: '▲' },
  { key: 'diamond', glyph: '◆' },
  { key: 'spark', glyph: '✦' },
  { key: 'rosette', glyph: '❖' },
  { key: 'rook', glyph: '♜' },
  { key: 'cross', glyph: '✚' },
  { key: 'pentagon', glyph: '⬟' },
  { key: 'burst', glyph: '✹' },
  { key: 'circle', glyph: '◈' },
  { key: 'ring', glyph: '⬣' },
];

function factionBadgeForColor(raw) {
  const canonical = canonicalColor(raw);
  const hex = canonical ? canonical.hex : (String(raw || '').match(/^#[0-9a-f]{6}$/i) ? String(raw) : FACTION_COLORS[0].hex);
  const index = Math.max(0, FACTION_COLORS.findIndex((item) => item.hex === hex));
  const badge = FACTION_BADGES[index % FACTION_BADGES.length];
  return { key: badge.key, glyph: badge.glyph, color: hex };
}

/** 沿宗主链找到最上层的势力，附庸和宗主共用同一个徽章 */
function factionRootUid(uid) {
  let cursor = uid;
  const seen = new Set();
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const info = state.vassalInfo.get(cursor);
    if (!info || !info.lordUid) break;
    cursor = info.lordUid;
  }
  return cursor || uid;
}

function effectiveFactionBadgeOf(uid) {
  const rootUid = factionRootUid(uid);
  const root = relationProfile(rootUid) || relationProfile(uid);
  return factionBadgeForColor(root ? root.color : '');
}

/* ------------------------------------------------------------------ */
/* 后台配置与地图                                                      */
/* ------------------------------------------------------------------ */

// 地图格子：每格只属于一座城（或空地）。字符表 0-9a-z 是城池下标（对应 map.cities 的顺序），"." 表示空地
// 一格 = 一个六边形（尖顶 / 奇数行右移半格），几何在 client/js/hex.js，服务端只负责存取
// 不再有草地/森林/沙地/水域/岩石地形
const CITY_TILE_CHARS = '0123456789abcdefghijklmnopqrstuvwxyz';
const EMPTY_TILE = '.';
const MAX_CITIES = CITY_TILE_CHARS.length; // 一张地图最多 36 座城（颜色后台自选调色板，不预设）

function cityChar(index) {
  return CITY_TILE_CHARS[index] || '';
}

function cityIndex(ch) {
  return ch ? CITY_TILE_CHARS.indexOf(ch) : -1;
}

function normalizeColor(raw, fallback) {
  const s = String(raw || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toLowerCase() : fallback;
}

function sanitizeCityName(raw, fallback) {
  const name = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 12);
  return name || fallback;
}

const BUILDING_IDS = new Set(DEFAULT_BUILDINGS.map((b) => b.id));

/**
 * 兼容旧数据的等级列表归一化：只保留合法等级。
 * 新规则下等级固定在地图城池上，count 字段仅用于读取旧规则，不再参与分配。
 */
function normalizeCityLevels(raw) {
  const source = Array.isArray(raw) ? raw : [];
  const byLevel = new Map();
  for (const item of source) {
    const level = clampInt(item && typeof item === 'object' ? item.level : item, 1, 10, 0);
    if (!level) continue;
    if (!byLevel.has(level)) byLevel.set(level, { level });
    if (item && typeof item === 'object' && Object.prototype.hasOwnProperty.call(item, 'count')) {
      byLevel.get(level).count = clampInt(item.count, 0, MAX_CITIES, 0);
    }
  }
  if (!byLevel.has(1)) byLevel.set(1, { level: 1 });
  return [...byLevel.values()].sort((a, b) => a.level - b.level);
}

/** 地图实际出现的固定等级（不再由规则随机分配） */
function cityLevelRowsFromCities(cities) {
  const levels = new Set();
  for (const city of Array.isArray(cities) ? cities : []) {
    const level = clampInt(city && city.level, 1, 10, 1);
    levels.add(level);
  }
  if (!levels.size) levels.add(1);
  return [...levels].sort((a, b) => a - b).map((level) => ({ level }));
}

/**
 * 游戏规则里的城池等级默认值：{ level, troops, buildings:[{id,count}] }。
 * 等级由地图上的每座城固定决定，这里只配置该等级城池开局给多少兵、带哪些建筑。
 * count 字段仅保留给旧规则兼容，不再参与分配。
 */
function normalizeCityLevelDefaults(raw, allowedLevels, fallbackTroops = DEFAULT_CONFIG.startTroops) {
  const fallbackCounts = new Map();
  for (const item of Array.isArray(allowedLevels) ? allowedLevels : []) {
    const level = clampInt(item && typeof item === 'object' ? item.level : item, 1, 10, 0);
    if (!level || fallbackCounts.has(level)) continue;
    fallbackCounts.set(level, clampInt(item && typeof item === 'object' ? item.count : 0, 0, MAX_CITIES, 0));
  }

  const source = Array.isArray(raw) ? raw : [];
  const levels = new Set();
  for (const item of source) {
    const level = clampInt(item && typeof item === 'object' ? item.level : item, 1, 10, 0);
    if (level) levels.add(level);
  }
  // 地图固定的每个等级都必须出现在规则里：旧规则漏配时补默认值，
  // 避免地图新增等级后该级城池没有兵数/建筑配置。
  for (const level of fallbackCounts.keys()) levels.add(level);
  if (!levels.size) levels.add(1);

  const byLevel = new Map();
  for (const item of source) {
    if (!item || typeof item !== 'object') continue;
    const level = clampInt(item.level, 1, 10, 0);
    if (!level || !levels.has(level) || byLevel.has(level)) continue;
    const buildings = [];
    const seen = new Set();
    for (const entry of Array.isArray(item.buildings) ? item.buildings : []) {
      const id = String(entry && typeof entry === 'object' ? entry.id : entry || '');
      if (!BUILDING_IDS.has(id) || seen.has(id)) continue;
      const count = clampInt(entry && typeof entry === 'object' ? entry.count : 1, 0, 99, 0);
      if (count <= 0) continue;
      seen.add(id);
      buildings.push({ id, count });
    }
    const hasCount = Object.prototype.hasOwnProperty.call(item, 'count');
    byLevel.set(level, {
      level,
      count: level > 1
        ? (hasCount ? clampInt(item.count, 0, MAX_CITIES, 0) : (fallbackCounts.get(level) || 0))
        : 0,
      troops: clampInt(item.troops, 0, 9999, 0),
      buildings,
    });
  }
  return [...levels].sort((a, b) => a - b).map((level) => {
    return byLevel.get(level) || {
      level,
      count: level > 1 ? (fallbackCounts.get(level) || 0) : 0,
      troops: level === 1 ? Math.max(0, Number(fallbackTroops) || 0) : 0,
      buildings: [],
    };
  });
}

/**
 * 归一化城池：每座城最多一个核心点，且核心点必须落在自己城池的领地里。
 * 同时按城池新下标重写 grid（被丢弃的城池，其格子回落成空地）。
 */
function normalizeCities(raw, width, height, grid) {
  const source = Array.isArray(raw) ? raw : [];
  const cities = [];
  const seenIds = new Set();
  const indexMap = new Map(); // 源下标 → 新下标

  for (let srcIndex = 0; srcIndex < source.length && cities.length < MAX_CITIES; srcIndex++) {
    const item = source[srcIndex];
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id || `city-${srcIndex + 1}`).slice(0, 24);
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    const nextIndex = cities.length;
    indexMap.set(srcIndex, nextIndex);
    // 注意：null/undefined/'' 都算“没设核心点”，不能当成 0
    const hasX = item.x !== null && item.x !== undefined && item.x !== '';
    const hasY = item.y !== null && item.y !== undefined && item.y !== '';
    const x = hasX ? Number(item.x) : NaN;
    const y = hasY ? Number(item.y) : NaN;
    const placed =
      Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < width && y < height;

    const rawLevel = clampInt(item.level, 1, 10, 1);
    cities.push({
      id,
      name: sanitizeCityName(item.name, `城 ${nextIndex + 1}`),
      color: normalizeColor(item.color, FACTION_COLORS[nextIndex % FACTION_COLORS.length].hex),
      level: rawLevel,
      x: placed ? x : null,
      y: placed ? y : null,
    });
  }

  const out = [];
  for (let y = 0; y < height; y++) {
    const row = String((grid && grid[y]) || '');
    let line = '';
    for (let x = 0; x < width; x++) {
      const oldIndex = cityIndex(row[x]);
      const next = oldIndex >= 0 ? indexMap.get(oldIndex) : undefined;
      line += next === undefined ? EMPTY_TILE : cityChar(next);
    }
    out.push(line);
  }

  // 核心点校验：必须落在本城领地内，且一格只能有一座城的核心
  const used = new Set();
  cities.forEach((city, index) => {
    if (city.x === null) return;
    const key = `${city.x},${city.y}`;
    if (out[city.y][city.x] !== cityChar(index) || used.has(key)) {
      city.x = null;
      city.y = null;
      return;
    }
    used.add(key);
  });

  return { cities, grid: out };
}

/** 每座城至少有一个领地格与另一座城的领地相邻（六边形 6 邻格） */
function cityAdjacencyFailures(cities, grid, width, height) {
  const linked = new Set();
  const offsetsEven = [[-1, 0], [1, 0], [-1, -1], [0, -1], [-1, 1], [0, 1]];
  const offsetsOdd = [[-1, 0], [1, 0], [0, -1], [1, -1], [0, 1], [1, 1]];
  for (let y = 0; y < height; y++) {
    const row = String((grid && grid[y]) || '');
    for (let x = 0; x < width; x++) {
      const index = cityIndex(row[x]);
      if (index < 0 || index >= cities.length) continue;
      const offsets = Math.abs(y) % 2 === 1 ? offsetsOdd : offsetsEven;
      for (const [dx, dy] of offsets) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const otherRow = String((grid && grid[ny]) || '');
        const other = cityIndex(otherRow[nx]);
        if (other < 0 || other >= cities.length || other === index) continue;
        linked.add(index);
        linked.add(other);
      }
    }
  }
  return cities.filter((city, index) => !linked.has(index)).map((city) => city.name);
}
// 地图尺寸不再设下限上限约束（编辑器是无限画布，保存时按领地外缘裁切）；这里只留一个防呆上限
const MIN_MAP_SIDE = 1;
const MAX_MAP_SIDE = 400;

function sanitizeMapName(raw, fallback) {
  const name = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 24);
  return name || fallback;
}

function makeMap(id, name, width, height) {
  const w = clampInt(width, MIN_MAP_SIDE, MAX_MAP_SIDE, 24);
  const h = clampInt(height, MIN_MAP_SIDE, MAX_MAP_SIDE, 16);
  const grid = [];
  for (let y = 0; y < h; y++) {
    const row = [];
    for (let x = 0; x < w; x++) row.push(EMPTY_TILE);
    grid.push(row.join(''));
  }
  return {
    id,
    name: sanitizeMapName(name, '未命名地图'),
    width: w,
    height: h,
    grid,
    cities: [],
    levels: [{ level: 1 }],
    updatedAt: Date.now(),
  };
}

function normalizeGrid(raw, width, height) {
  // 只认城池字（0-9a-z）与空地 "."；旧的草地/森林等字符一律当空地
  const grid = [];
  for (let y = 0; y < height; y++) {
    const src = String((raw && raw[y]) || '');
    let row = '';
    for (let x = 0; x < width; x++) {
      const ch = src[x];
      row += cityIndex(ch) >= 0 ? ch : EMPTY_TILE;
    }
    grid.push(row);
  }
  return grid;
}
function loadMaps() {
  const stored = dbLoadMaps();
  if (Array.isArray(stored) && stored.length) {
    return stored.map((m, i) => {
      const width = clampInt(m.width, MIN_MAP_SIDE, MAX_MAP_SIDE, 24);
      const height = clampInt(m.height, MIN_MAP_SIDE, MAX_MAP_SIDE, 16);
      const grid = normalizeGrid(m.grid, width, height);
      const normalized = normalizeCities(m.cities, width, height, grid);
      return {
        id: String(m.id || `map-${i + 1}`),
        name: sanitizeMapName(m.name, `地图 ${i + 1}`),
        width,
        height,
        grid: normalized.grid,
        cities: normalized.cities,
        levels: cityLevelRowsFromCities(normalized.cities),
        updatedAt: Number(m.updatedAt) || Date.now(),
      };
    });
  }
  return [makeMap('map-1', '默认战场', 24, 16)];
}

let maps = loadMaps();
let nextMapSeq = maps.length + 1;

/* ------------------------------------------------------------------ */
/* 建筑（管理后台可改的参数：田地 / 坊市 / 兵营 / 幕府）                */
/* ------------------------------------------------------------------ */

// 老 id 迁移：细作 → 幕府
const BUILDING_ID_ALIAS = { spy: 'shogunate' };

// 建筑参数的默认值在 config-defaults.js（只读）；这里只做读库与归一化
function normalizeBuilding(input, base) {
  return normalizeBuildingParams(input, base, sanitizeText);
}

/** 规则里的建筑配置：固定四种建筑；缺省项沿用当前模板 / 默认值 */
function normalizeRuleBuildings(input) {
  const list = Array.isArray(input) ? input : [];
  return DEFAULT_BUILDINGS.map((d) => {
    const base = buildingTemplate.find((b) => b && b.id === d.id) || d;
    const incoming = list.find((b) => b && b.id === d.id);
    return normalizeBuilding(incoming || {}, base);
  });
}


function loadBuildings() {
  const stored = dbLoadBuildings() || [];
  return DEFAULT_BUILDINGS.map((d) => {
    const hit = stored.find((s) => s && (s.id === d.id || BUILDING_ID_ALIAS[s.id] === d.id));
    return normalizeBuilding(hit || {}, d);
  });
}

function saveBuildings() {
  dbSaveBuildings(buildingTemplate);
}

function cloneConfig(value) {
  return value === undefined ? value : structuredClone(value);
}

/** 当前房间的运行时配置；没有房间上下文时退回模板 */
function runtimeOf(room = currentRoom()) {
  return room && room.runtime ? room.runtime : null;
}

/** 当前房间的建筑参数；每个房间创建时从模板复制，之后互不影响 */
function roomBuildings(room = currentRoom()) {
  const runtime = runtimeOf(room);
  return runtime && Array.isArray(runtime.buildings) ? runtime.buildings : buildingTemplate;
}

function produceName(key) {
  return (PRODUCE_KINDS.find((k) => k.key === key) || PRODUCE_KINDS[0]).name;
}

// 下发给客户端的建筑表：只带已开放的建筑
function publicBuildings() {
  return roomBuildings()
    .filter((b) => b.enabled)
    .map((b) => ({
      id: b.id,
      name: b.name,
      cost: { money: b.costMoney, food: b.costFood, troops: b.costTroops, honor: b.costHonor },
      buildSeconds: b.buildSeconds,
      produce: b.produce,
      produceName: produceName(b.produce),
      output: b.output,
      maxCount: b.maxCount,
      // 兵营：每座已建成兵营降低的每日每兵粮耗百分比（多座叠加）
      upkeepReduce: Math.max(0, Math.min(100, Number(b.upkeepReduce) || 0)),
      // 取消建造时的折损百分比：0 = 全额返还，100 = 不返还
      cancelLoss: b.cancelLoss,
      // 幕府技能：只下发后台勾选的技能 key，客户端「计谋」面板据此渲染
      skills: Array.isArray(b.skills) ? b.skills.slice() : [],
      note: b.note,
    }));
}

let buildingTemplate = loadBuildings();

const storedConfig = dbLoadConfig() || null;
// 默认值只读；地图不进入规则配置，房间创建时必须显式选择地图
const configDefaults = DEFAULT_CONFIG;
let config = {
  applied: normalizeConfig(storedConfig && storedConfig.applied, configDefaults),
  draft: normalizeConfig(storedConfig && storedConfig.draft, (storedConfig && storedConfig.applied) || configDefaults),
};

function cfg() {
  const room = currentRoom();
  return room && room.fixed ? room.fixed : config.applied;
}

function saveConfig() {
  dbSaveConfig(config);
}

/* 计谋：把计谋参数写成服务器上的引用清单，供幕府技能核对 */
const SCHEME_CONFIG_FILE = path.join(DATA_DIR, 'shogunate-schemes.json');

function buildSchemeProfile(scheme) {
  const source = scheme && typeof scheme === 'object' ? scheme : {};
  const schemes = SHOGUNATE_SKILLS.filter((item) => source[item.key]).map((item) => ({
    key: item.key,
    name: item.name,
    ...source[item.key],
  }));
  return {
    version: 1,
    source: 'scheme-management',
    generatedAt: new Date().toISOString(),
    shogunateSkills: schemes.map((item) => ({ key: item.key, name: item.name })),
    schemes,
  };
}

function writeSchemeProfile(scheme = config.draft.scheme) {
  try {
    fs.mkdirSync(path.dirname(SCHEME_CONFIG_FILE), { recursive: true });
    fs.writeFileSync(SCHEME_CONFIG_FILE, `${JSON.stringify(buildSchemeProfile(scheme), null, 2)}\n`, 'utf8');
    return SCHEME_CONFIG_FILE;
  } catch (err) {
    console.error('[计谋] 写入配置文件失败：', err);
    return '';
  }
}

/** 每个房间的计谋引用清单：server/data/rooms/<房间 id>/shogunate-schemes.json */
function writeRoomSchemeProfile(room) {
  try {
    if (!room || !room.runtime) return '';
    const dir = path.join(DATA_DIR, 'rooms', String(room.id || '').replace(/[^\w.-]/g, '_'));
    const file = path.join(dir, 'shogunate-schemes.json');
    fs.mkdirSync(dir, { recursive: true });
    const profile = {
      version: 1,
      roomId: room.id,
      roomName: room.name,
      source: 'room-runtime',
      generatedAt: new Date().toISOString(),
      ...buildSchemeProfile(room.runtime.scheme),
    };
    fs.writeFileSync(file, `${JSON.stringify(profile, null, 2)}\n`, 'utf8');
    return file;
  } catch (err) {
    console.error('[计谋] 写入房间配置文件失败：', err);
    return '';
  }
}

writeSchemeProfile();

/* ------------------------------------------------------------------ */
/* 商店（独立运行时配置：价格/上限/上架/开关，改动即时生效不用重启）      */
/* ------------------------------------------------------------------ */

const storedShop = loadShop();
// 模板商店：只在新建房间时复制，已有房间各有自己的 runtime.shop
let shopTemplate = normalizeShop(storedShop, DEFAULT_SHOP);
let shopScheduleTimer = null;

// 全服广播（跨房间）：账号氪金到账这类全局消息用
function broadcastAllRooms(msg) {
  const data = JSON.stringify(msg);
  for (const s of sessions.values()) {
    if (s.ws && s.ws.readyState === 1) s.ws.send(data);
  }
}

/** 当前房间的商店配置；没有房间上下文时退回模板 */
function roomShop(room = currentRoom()) {
  const runtime = runtimeOf(room);
  return runtime && runtime.shop ? runtime.shop : shopTemplate;
}

function saveShopConfig() {
  saveShop(shopTemplate);
}

function publicShop() {
  const shop = roomShop();
  return {
    open: shop.open,
    auto: shop.auto,
    openAt: shop.openAt,
    closeAt: shop.closeAt,
    products: shop.products.map((item) => ({
      id: item.id,
      name: item.name,
      // shop = 商店购买，city = 城池面板招兵（客户端按它决定卡片出现在哪个面板）
      channel: item.channel === 'city' ? 'city' : 'shop',
      // 购买类型：单一货币；price = 一份花多少该货币；amount = 一份给多少本商品资源
      payKind: item.payKind,
      price: item.price,
      amount: item.amount,
      enabled: item.enabled,
    })),
  };
}

function broadcastShop() {
  // 房间级配置只广播给当前房间，不能影响其他房间
  broadcast({ t: 'shop', shop: publicShop() });
}

// 后台改了某个房间的商店配置：替换该房间运行时值 → 落库 → 只广播这个房间
function applyShopConfig(input, room = currentRoom()) {
  if (!room || !room.runtime) throw new Error('房间不存在');
  room.runtime.shop = normalizeShop(input, room.runtime.shop || shopTemplate);
  saveRoomsConfig();
  inRoom(room, () => broadcastShop());
  return publicShop();
}

// 定时开关：每 10 秒检查一次，每个房间按自己的 openAt / closeAt 独立切换
function checkShopSchedule() {
  const now = Date.now();
  let changed = false;
  forEachRoom((room) => {
    const shop = roomShop(room);
    if (!shop.auto) return;
    const windowValid = shop.openAt > 0 && shop.closeAt > shop.openAt;
    let shouldOpen = shop.open;
    if (windowValid) {
      shouldOpen = now >= shop.openAt && now < shop.closeAt;
    } else if (shop.closeAt > 0 && now >= shop.closeAt) {
      shouldOpen = false;
    }
    if (shouldOpen === shop.open) return;
    shop.open = shouldOpen;
    changed = true;
    inRoom(room, () => broadcastShop());
    console.log(`[商店] ${room.name} 定时${shouldOpen ? '开启' : '关闭'}商店`);
  });
  if (changed) saveRoomsConfig();
}

function startShopScheduleTimer() {
  if (shopScheduleTimer) clearInterval(shopScheduleTimer);
  shopScheduleTimer = setInterval(checkShopSchedule, 10000);
  checkShopSchedule();
}

function roomMap() {
  const room = currentRoom();
  if (room && room.fixedMap) return room.fixedMap;
  return maps[0] || null;
}


/* ------------------------------------------------------------------ */
/* 账号持久化                                                          */
/* ------------------------------------------------------------------ */

const USERNAME_PATTERN = /^[\u4e00-\u9fa5A-Za-z0-9_-]{2,16}$/;

function usernameKey(raw) {
  return String(raw || '').trim().toLowerCase();
}

function loadAccounts() {
  try {
    return dbLoadAccounts();
  } catch (err) {
    console.warn(`[账号] 读库失败：${err.message}`);
    return { nextUid: 1, users: {}, tokens: {} };
  }
}

const accounts = loadAccounts();
let saveTimer = null;

// 写库沿用原来的 300ms 防抖：登录/连接/选色这类高频改动合并成一次事务
function saveAccounts() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      dbSaveAccounts(accounts);
    } catch (err) {
      console.warn(`[账号] 写库失败：${err.message}`);
    }
  }, 300);
}

function playerId(uid) {
  return `P-${String(uid).padStart(3, '0')}`;
}

/* ------------------------------------------------------------------ */
/* 氪金（账号级余额，跨对局保留）                                        */
/* ------------------------------------------------------------------ */

function premiumOfUser(user) {
  return Math.max(0, Math.ceil(Number(user && user.premium) || 0));
}

function findUserByUid(uid) {
  for (const [key, user] of Object.entries(accounts.users)) {
    if (Number(user.uid) === Number(uid)) return { key, user };
  }
  return null;
}

function premiumOfUid(uid) {
  const hit = findUserByUid(uid);
  return hit ? premiumOfUser(hit.user) : 0;
}

function defaultName(uid) {
  return `玩家${String(uid).padStart(2, '0')}`;
}

function findAccount(token) {
  if (!token || !TOKEN_PATTERN.test(token)) return null;
  const key = accounts.tokens[token];
  return (key && accounts.users[key]) || null;
}

// 账号名 → { key, user }；账号名大小写不敏感
function findUserByUsername(username) {
  const key = usernameKey(username);
  if (!key) return null;
  const user = accounts.users[key];
  return user ? { key, user } : null;
}

// 登录标识可以是账号名，也可以是昵称：先按账号名找，找不到再按昵称找
function resolveAccount(login) {
  const raw = String(login || '').trim();
  if (!raw) return { error: '请填账号名或昵称' };

  const byUsername = findUserByUsername(raw);
  if (byUsername) return byUsername;

  const wanted = raw.toLowerCase();
  const hits = Object.entries(accounts.users).filter(
    ([, user]) => String(user.name || '').trim().toLowerCase() === wanted,
  );
  if (hits.length === 1) return { key: hits[0][0], user: hits[0][1] };
  if (hits.length > 1) {
    return {
      error: `有 ${hits.length} 个账号的昵称都叫「${raw}」，请改用账号名登录`,
      reason: 'ambiguous',
    };
  }
  return { error: '没有这个账号或昵称，请先注册', reason: 'no-user' };
}

// 给账号发一张新凭证（调用前先 revokeTokensOfUser，保证一个账号只有一张有效凭证）
function issueToken(key) {
  const token = randomBytes(16).toString('hex'); // 32 位 hex，符合 TOKEN_PATTERN
  accounts.tokens[token] = key;
  return token;
}

function revokeTokensOfUser(key, keepToken = '') {
  let count = 0;
  for (const [token, k] of Object.entries(accounts.tokens)) {
    if (k !== key || token === keepToken) continue;
    delete accounts.tokens[token];
    count += 1;
  }
  return count;
}

function createUser(username, name, avatar = '', avatarDefault = false) {
  const key = usernameKey(username);
  const uid = accounts.nextUid++;
  const user = {
    uid,
    id: playerId(uid),
    name,
    username,
    color: '',
    createdAt: Date.now(),
    lastSeen: Date.now(),
    lastIp: '',
    premium: 0,
    avatar: String(avatar || ''),
    avatarDefault: !!avatarDefault,
  };
  accounts.users[key] = user;
  saveAccounts();
  console.log(`[账号] 注册新账号 ${user.id}「${username}」（昵称 ${name}）`);
  return user;
}

/* ------------------------------------------------------------------ */
/* 运行状态（多房间）                                                   */
/* ------------------------------------------------------------------ */

// 每个房间一份独立的对局状态；具体实现见 createRoomState()
function createRoomState() {
  return {
    startedAt: Date.now(),
    players: new Map(), // uid -> { uid, id, name, role, seat, ready, ip, ws, joinedAt, seq }
    phase: 'lobby', // lobby | countdown | playing
    // 本局参与者（开局那一刻在场的玩家 uid）；对局中途登录/补位的人不在里面，只留在大厅等下一局
    roundPlayers: new Set(),
    // 本局玩家快照（uid -> {id,name,seat,color,cityId}）：玩家离线/退出后仍保留，用于重连和挂机产出
    roundProfiles: new Map(),
    // 本局主动「退出本局」的玩家；荣誉/血战模式下房间不结束，玩家可重新回到房间继续
    roundLeft: new Set(),
    // 争霸模式只剩一名活跃玩家时，等待他选择「继续争霸 / 登基」；存 uid 以便重连补弹
    hegemonySoloPromptUid: '',
    // 结算状态：{ winnerUid, mode, label, reason, at, returnAt }
    roundResult: null,
    // 结算界面 10 秒倒计时：到点自动结束本局、房间回到空闲（玩家仍留在房间里）
    resultTimer: null,
    resultReturnAt: 0,
    roundSnapshotSavedAt: 0,
    countdown: 0,
    countdownTimer: null,
    round: 0,
    roundTimer: null,
    roundStartedAt: 0,
    groups: new Map(), // gid -> { id, name, ownerId, members:Set<uid>, createdAt }
    nextGroupId: 1,
    // 出征部队：mid -> { id, uid, playerId, playerName, role, targetCityId, targetCityName,
    //   target, from, path, speedMs, startAt, arriveAt, troops, initialTroops, status, battleId }
    marches: new Map(),
    nextMarchId: 1,
    // 正在进行的城池交战：bid -> { id, cityId, cityName, target, attacker..., defender..., startedAt, durationMs, ... }
    battles: new Map(),
    nextBattleId: 1,
    marchTimer: null,
    nextSeq: 1, // 在线玩家的进场序号：大厅列表、重新排座、候补补位都按它排序
    cityAssignments: new Map(), // 本局主城：uid -> city.id（兼容旧逻辑；完整归属看 cityOwners / player.cityIds）
    cityOwners: new Map(), // 城池归属：cityId -> uid（一人可持多城，攻占/分封都改这里）
    // 本局随机出来的城池等级：cityId -> level。地图只保存各等级数量，开局再随机落位
    runtimeCityLevels: new Map(),
    // 2 级以上中立城运行态：cityId -> { cityId, level, troops, buildings:[{id,name}] }
    neutralCities: new Map(),
    // 服务端统一对局时钟：day 从 1 开始，dayStartedAt 是「这一天」的开始时刻（毫秒）
    day: 0,
    dayStartedAt: 0,
    dayTimer: null,
    // 本局资源账本（uid -> {money, food, troops, honor}）：存在服务端，重连的玩家也按它恢复
    // 钱粮兵现在以每座城自己的库存为准，这里的对象是各城库存的聚合视图；荣誉仍按玩家记账。
    roundResources: new Map(),
    // 每座城池自己的钱粮兵库存：cityId -> {money, food, troops}
    cityResources: new Map(),
    // 荣誉按玩家记账（不随城池走）
    roundHonor: new Map(),
    // 幕府计谋运行态：uid -> { blockActive, blockSince, blockPaidDay, cooldowns:{...}, results:[...] }
    schemeState: new Map(),
    // 计谋冷却结束的结果定时器；一局结束/解散时统一清掉
    schemeTimers: new Set(),
    nextSchemeResultId: 1,
    // 本局商店购买计数（uid -> {商品id: 已购数量}）：用于「购买上限」按单个玩家累计
    shopPurchases: new Map(),
    // 招兵冷却：cityId -> 冷却结束的游戏内天数（同一座城两次招兵的最小间隔）
    recruitCooldowns: new Map(),
    // 运输冷却：源城 cityId -> 冷却结束的游戏内天数（同一座城两次运输的最小间隔）
    transportCooldowns: new Map(),
    // 本局玩家已完成的建筑（uid -> [{id, name, completedAt}]）：每日产出只按这里算
    roundBuildings: new Map(),
    // 本局正在建造的建筑（uid -> [{key, id, name, startedAt, finishAt}]）
    roundBuildQueue: new Map(),
    // 建造完成定时器；一局结束/解散时统一清掉
    buildTimers: new Set(),
    // 本局建造 key -> 定时器，取消建造时按 key 精确停表
    buildTimerByKey: new Map(),
    nextBuildKey: 1,
    // 宗主 / 附庸关系：vassalUid -> { lordUid, taxMoneyRate, taxFoodRate }（每局重来，随快照保存）
    vassalInfo: new Map(),
    // lordUid -> Set<vassalUid>，便于快速找某位宗主名下的附庸
    vassals: new Map(),
    // 刚打赢城池战后待攻方选择的「附庸 / 劫掠」机会：offerId -> {...}
    vassalOffers: new Map(),
    nextVassalOfferId: 1,
    // 玩家主动发起的附庸请求：requestId -> {id, fromUid, targetUid, createdAt, expiresAt}
    vassalRequests: new Map(),
    nextVassalRequestId: 1,
    // 宗主征调：orderId -> {id, lordUid, vassalUid, cityId, cityName, createdAt, expiresAt}
    vassalOrders: new Map(),
    nextVassalOrderId: 1,
    // 被宗主剥夺过附庸身份的玩家：本局内禁用建造 / 攻打 / 附属 / 部队 / 商店 / 我的等操作
    roundDeprived: new Set(),
    // 交易请求：tradeId -> {id, fromUid, toUid, give:{key,qty}, want:{key,qty}, createdAt, expiresAt}
    tradeOffers: new Map(),
    nextTradeOfferId: 1,
  };
}

// 房间表：id -> { id, name, createdAt, state }
const rooms = new Map();
const roomDrafts = [];
let nextRoomDraftSeq = 1;
const ruleSets = [];
let nextRuleSetSeq = 1;
let fallbackState = null; // 没有房间上下文时（如 /api/health）用的兜底
let nextRoomSeq = 1;

// 用 AsyncLocalStorage 记录「当前正在处理哪个房间」：所有 set/interval 回调会继承创建时的上下文，
// 因此下面这个 state 代理能在各房间之间自动切换，而不用把 380+ 处 state.xxx 改成传参。
const roomContext = new AsyncLocalStorage();

const state = new Proxy(
  {},
  {
    get(_target, key) {
      const s = roomContext.getStore() || fallbackState;
      return s ? s[key] : undefined;
    },
    set(_target, key, value) {
      const s = roomContext.getStore() || fallbackState;
      if (s) s[key] = value;
      return true;
    },
  },
);

function currentRoom() {
  const s = roomContext.getStore() || fallbackState;
  for (const room of rooms.values()) if (room.state === s) return room;
  return null;
}

function currentRoomId() {
  const room = currentRoom();
  return room ? room.id : '';
}

/** 在指定房间里同步执行 fn（供后台聚合、跨房间操作使用） */
function inRoom(room, fn) {
  if (!room) return fn();
  return roomContext.run(room.state, fn);
}

/** 对所有房间各执行一次 fn(room) */
function forEachRoom(fn) {
  for (const room of [...rooms.values()]) inRoom(room, () => fn(room));
}

function roomNameOf(room) {
  return room ? room.name : cfg().roomName;
}

/** 计谋冷却在创建房间时固定：运行时更新只保留原值 */
function lockSchemeCooldowns(scheme, base) {
  const next = scheme && typeof scheme === 'object' ? scheme : {};
  const from = base && typeof base === 'object' ? base : {};
  for (const key of SCHEME_COOLDOWN_KEYS) {
    if (next[key] && typeof next[key] === 'object' && from[key]) {
      next[key].cooldownDays = Math.max(0, Math.round(Number(from[key].cooldownDays) || 0));
    }
  }
  return next;
}

function snapshotRoomConfig() {
  const fixed = normalizeConfig(config.applied, configDefaults);
  const map = maps[0] || null;
  return {
    fixed,
    fixedMap: map ? cloneConfig(map) : null,
    runtime: {
      scheme: normalizeSchemeConfig(config.applied.scheme, config.applied.scheme, config.applied.daySeconds),
      shop: normalizeShop(shopTemplate, DEFAULT_SHOP),
      buildings: buildingTemplate.map((b) => normalizeBuilding(b, b)),
    },
  };
}

/** 创建（或找回）房间；持久化在 SQLite 的 rooms scope */
function addRoom(name, options = {}) {
  const clean = String(name ?? '').trim().slice(0, 12) || `房间 ${rooms.size + 1}`;
  let id = options.id || '';
  if (!id) {
    do {
      id = `room-${nextRoomSeq++}`;
    } while (rooms.has(id));
  }

  const base = snapshotRoomConfig();
  const fixed = normalizeConfig(options.fixed, base.fixed);
  const fixedMap = options.fixedMap
    ? cloneConfig(options.fixedMap)
    : base.fixedMap || maps[0] || null;
  const cityLevels = normalizeCityLevelDefaults(options.cityLevels, normalizeCityLevels(fixedMap && fixedMap.levels), fixed.startTroops);
  const runtime = {
    scheme: normalizeSchemeConfig(options.runtime && options.runtime.scheme, base.runtime.scheme, fixed.daySeconds),
    shop: normalizeShop(options.runtime && options.runtime.shop, base.runtime.shop),
    buildings: (Array.isArray(options.runtime && options.runtime.buildings)
      ? options.runtime.buildings
      : base.runtime.buildings
    ).map((b) => {
      const fallback = buildingTemplate.find((x) => x.id === b.id) || DEFAULT_BUILDINGS.find((x) => x.id === b.id) || b;
      return normalizeBuilding(b, fallback);
    }),
  };

  const room = {
    id,
    name: clean,
    createdAt: options.createdAt || Date.now(),
    state: createRoomState(),
    // 固定配置：创建后只读；运行时配置：可在房间内修改并立即生效
    fixed,
    fixedMap,
    cityLevels,
    runtime,
    // 这间房引用的规则来源（便于后台「房间数据」展示）；旧房间默认按模板记录
    ruleId: options.ruleId || 'template',
    ruleLabel: options.ruleLabel || '当前规则模板',
    // 后台「更新规则」后排程的新规则：房间空闲时才能提交，下一局开局（进入倒计时）时套用
    pendingRule: options.pendingRule || null,
    // 房间模式：无尽模式持续游戏 / 争霸模式按最高等级城池判定胜负
    mode: normalizeRoomMode(options.mode),
    // 是否在大厅/客户端房间列表中可见；下架只隐藏，不删除房间
    listed: options.listed !== false,
    // 玩家自建房间：创建账号为房主；管理后台创建的房间没有房主
    playerCreated: options.playerCreated === true,
    hostUid: options.hostUid ?? null,
    hostName: options.hostName || '',
    // 玩家自建房间由房主点「开始」进入倒计时；后台房间仍按满员全准备自动开局
    startManual: options.playerCreated === true,
    // 房主在对局中退出后置为 true：等结算倒计时结束再解散房间
    dissolveAfterRound: options.dissolveAfterRound === true,
  };
  rooms.set(id, room);
  if (!fallbackState) fallbackState = room.state;
  return room;
}

/** 配置摘要：后台「选择配置」列表和预览用 */
function configBrief(fixed, fixedMap, runtime) {
  const scheme = (runtime && runtime.scheme) || {};
  return {
    capacity: fixed ? fixed.capacity : 0,
    daySeconds: fixed ? fixed.daySeconds : 0,
    startMoney: fixed ? fixed.startMoney : 0,
    startFood: fixed ? fixed.startFood : 0,
    startTroops: fixed ? fixed.startTroops : 0,
    mapName: (fixedMap && fixedMap.name) || '',
    skills: SHOGUNATE_SKILLS.filter((item) => scheme[item.key]).map((item) => item.name),
    shopOpen: !!(runtime && runtime.shop && runtime.shop.open),
    buildingCount: runtime && Array.isArray(runtime.buildings) ? runtime.buildings.length : 0,
  };
}

function roomDraftConfig(draft) {
  if (!draft) return null;
  return {
    fixed: cloneConfig(draft.fixed),
    fixedMap: cloneConfig(draft.fixedMap),
    cityLevels: cloneConfig(draft.cityLevels),
    runtime: cloneConfig(draft.runtime),
  };
}

function ruleFixedBrief(fixed, mapName = '') {
  return {
    daySeconds: fixed ? fixed.daySeconds : 0,
    startMoney: fixed ? fixed.startMoney : 0,
    startFood: fixed ? fixed.startFood : 0,
    startTroops: fixed ? fixed.startTroops : 0,
    startHonor: fixed ? fixed.startHonor : 0,
    victoryMode: fixed ? fixed.victoryMode : '',
    victoryHonor: fixed ? fixed.victoryHonor : 0,
    buildingLimit: fixed ? fixed.buildingLimit : 0,
    cooldowns: {
      intel: Number(fixed && fixed.scheme && fixed.scheme.intel && fixed.scheme.intel.cooldownDays) || 0,
      steal: Number(fixed && fixed.scheme && fixed.scheme.steal && fixed.scheme.steal.cooldownDays) || 0,
      incite: Number(fixed && fixed.scheme && fixed.scheme.incite && fixed.scheme.incite.cooldownDays) || 0,
      fire: Number(fixed && fixed.scheme && fixed.scheme.fire && fixed.scheme.fire.cooldownDays) || 0,
    },
    mapName: mapName || '',
  };
}

function ruleSetRow(ruleSet) {
  const map = maps.find((item) => item.id === String(ruleSet.mapId || '')) || null;
  return {
    id: ruleSet.id,
    name: ruleSet.name,
    createdAt: ruleSet.createdAt,
    mapId: map ? map.id : '',
    mapLabel: map ? `地图「${map.name}」` : '',
    maxPlayers: map ? Math.max(0, Math.min(12, mapLevelOneCount(map))) : 0,
    cityLimit: map ? mapLevelOneCount(map) : 0,
    cityLevels: ruleSet.cityLevels || [],
    // 完整固定配置：后台「编辑规则」时回填表单用；房间快照不直接引用它
    fixed: ruleSet.fixed ? cloneConfig(ruleSet.fixed) : null,
    // 建筑配置随规则保存，创建房间时写进房间快照
    buildings: normalizeRuleBuildings(ruleSet.buildings),
    brief: ruleFixedBrief(ruleSet.fixed, map ? map.name : ''),
  };
}

function saveRuleSetsConfig() {
  dbSaveRuleSets(ruleSets.map((item) => ({
    id: item.id,
    name: item.name,
    createdAt: item.createdAt,
    fixed: item.fixed,
    mapId: item.mapId || '',
    cityLevels: item.cityLevels || [],
    buildings: item.buildings || [],
  })));
}

function removeRuleSet(id) {
  const index = ruleSets.findIndex((item) => item.id === String(id || ''));
  if (index < 0) return null;
  const [ruleSet] = ruleSets.splice(index, 1);
  saveRuleSetsConfig();
  return ruleSet;
}

/** 用「游戏规则」拼出创建房间的完整快照；地图与等级默认值都随规则一起固定。运行时配置沿用当前模板 */
function roomCreationConfig(ruleId) {
  const base = snapshotRoomConfig();
  const ruleSet = ruleId && ruleId !== 'template'
    ? ruleSets.find((item) => item.id === String(ruleId))
    : null;
  if (ruleId && ruleId !== 'template' && !ruleSet) return null;
  const fixed = ruleSet
    ? normalizeConfig(ruleSet.fixed, base.fixed)
    : normalizeConfig(config.applied, base.fixed);
  // 地图不再是创建房间时的独立选择，而是规则的一部分
  const mapId = ruleSet ? String(ruleSet.mapId || '') : '';
  const map = mapId ? maps.find((m) => m.id === mapId) : null;
  if (!map) return null;
  const cityLevels = normalizeCityLevelDefaults(ruleSet.cityLevels, normalizeCityLevels(map.levels), fixed.startTroops);
  const runtime = {
    ...base.runtime,
    // 计谋参数与建筑配置都来自当前选中的游戏规则，创建房间时固定
    scheme: lockSchemeCooldowns(normalizeSchemeConfig(fixed.scheme, base.runtime.scheme, fixed.daySeconds), fixed.scheme),
    buildings: normalizeRuleBuildings(ruleSet.buildings),
  };
  return {
    ruleId: ruleSet.id,
    ruleLabel: `规则「${ruleSet.name}」`,
    mapId: map.id,
    mapLabel: `地图「${map.name}」`,
    cityLevels,
    config: {
      fixed,
      fixedMap: cloneConfig(map),
      runtime,
    },
  };
}

/** 地图可作为开局主城的 1 级城数量：玩家/后台建房的人数上限只看它，规则不再保存座位数 */
function mapLevelOneCount(map) {
  const cities = map && Array.isArray(map.cities) ? map.cities : [];
  return cities.filter((city) => Math.max(1, Math.min(10, Number(city?.level) || 1)) === 1).length;
}

/** 这套规则最多能坐多少人：只看地图 1 级城数量，最终不超过 12 个房间座位 */
function roomCreationPlayerLimit(built) {
  const map = built && built.config ? built.config.fixedMap : built && built.fixedMap ? built.fixedMap : null;
  const cityLimit = mapLevelOneCount(map);
  return {
    cityLimit,
    limit: Math.max(0, Math.min(12, cityLimit)),
  };
}

/** 把后台排程的新规则套用到房间：进入倒计时/开局前调用；只替换固定快照，不动在线玩家 */
function applyPendingRule(room) {
  const pending = room && room.pendingRule;
  if (!pending) return false;
  room.fixed = cloneConfig(pending.fixed);
  room.fixedMap = cloneConfig(pending.fixedMap);
  room.cityLevels = cloneConfig(pending.cityLevels);
  room.ruleId = pending.ruleId;
  room.ruleLabel = pending.ruleLabel;
  // 计谋参数与建筑配置随新规则固定；创建房间后不再单独按房间调整
  if (room.runtime) {
    if (pending.runtime && pending.runtime.scheme) {
      room.runtime.scheme = normalizeSchemeConfig(pending.runtime.scheme, room.runtime.scheme, room.fixed.daySeconds);
    } else {
      room.runtime.scheme = lockSchemeCooldowns(normalizeSchemeConfig(room.runtime.scheme, room.runtime.scheme, room.fixed.daySeconds), room.fixed.scheme);
    }
    if (pending.runtime && Array.isArray(pending.runtime.buildings)) {
      room.runtime.buildings = normalizeRuleBuildings(pending.runtime.buildings);
    }
  }
  room.pendingRule = null;
  writeRoomSchemeProfile(room);
  saveRoomsConfig();
  console.log(`[房间] ${room.name} 已套用排程规则「${room.ruleLabel}」（${room.ruleId}）`);
  return true;
}

function roomDraftRow(draft) {
  const linkedRoom = draft.publishedRoomId ? rooms.get(draft.publishedRoomId) : null;
  return {
    id: draft.id,
    name: draft.name,
    createdAt: draft.createdAt,
    sourceLabel: draft.ruleLabel
      ? `${draft.ruleLabel}${draft.mapLabel ? ` + ${draft.mapLabel}` : ''}`
      : (draft.sourceLabel || '当前规则模板'),
    ruleId: draft.ruleId || 'template',
    ruleLabel: draft.ruleLabel || '当前规则模板',
    mapId: draft.mapId || '',
    mapLabel: draft.mapLabel || '',
    cityLevels: draft.cityLevels || [],
    mode: normalizeRoomMode(draft.mode),
    modeName: roomModeName(normalizeRoomMode(draft.mode)),
    publishedRoomId: linkedRoom ? linkedRoom.id : '',
    publishedRoomName: linkedRoom ? linkedRoom.name : '',
    published: !!linkedRoom,
    listed: !!(linkedRoom && linkedRoom.listed !== false),
    brief: configBrief(draft.fixed, draft.fixedMap, draft.runtime),
  };
}

function saveRoomDraftsConfig() {
  dbSaveRoomDrafts(roomDrafts.map((d) => ({
    id: d.id,
    name: d.name,
    createdAt: d.createdAt,
    sourceLabel: d.sourceLabel,
    ruleId: d.ruleId,
    ruleLabel: d.ruleLabel,
    mapId: d.mapId,
    mapLabel: d.mapLabel,
    mode: normalizeRoomMode(d.mode),
    publishedRoomId: d.publishedRoomId || '',
    fixed: d.fixed,
    fixedMap: d.fixedMap,
    cityLevels: d.cityLevels,
    runtime: d.runtime,
  })));
}

function removeRoomDraft(id) {
  const index = roomDrafts.findIndex((d) => d.id === String(id || ''));
  if (index < 0) return null;
  const [draft] = roomDrafts.splice(index, 1);
  saveRoomDraftsConfig();
  return draft;
}

function removeRoomById(id) {
  const room = rooms.get(String(id || ''));
  if (!room) return null;
  // 管理后台允许在房间有玩家或对局中直接销毁：先按该房间上下文停掉所有计时器、清掉本局快照，
  // 避免删除后仍有定时器/结算回调引用已不存在的房间。
  inRoom(room, () => {
    stopResultTimer();
    stopCountdownTimer();
    stopRoundTimer();
    stopGameClock();
    clearCityAssignments();
    clearRoundSnapshot(room.id);
    room.state.resultReturnAt = 0;
  });
  for (const p of [...room.state.players.values()]) {
    try {
      send(p.ws, { t: 'toast', text: '房间已解散' });
      p.ws.close(4004, 'room-removed');
    } catch {
      /* ignore */
    }
    if (sessions.get(p.uid)?.ws === p.ws) sessions.delete(p.uid);
  }
  room.state.players.clear();
  rooms.delete(room.id);
  if (fallbackState === room.state) fallbackState = rooms.values().next().value?.state || null;
  return room;
}

/**
 * 解散玩家自建房间：所有在房间里的玩家都收到提示并回到大厅选房。
 * 关闭码 4004 会让客户端停止重连并重新选择房间；reason 用来区分“房主离开”与“房间不存在”。
 */
function dissolvePlayerRoom(room, reason = '房主已离开，房间已解散') {
  if (!room) return false;
  // 解散后不会再有下一局：先停掉这个房间的倒计时/结算/对局计时器，避免定时器继续引用已删除的房间
  stopResultTimer();
  stopCountdownTimer();
  stopRoundTimer();
  stopGameClock();
  clearCityAssignments();
  clearRoundSnapshot(room.id);
  room.state.resultReturnAt = 0;
  for (const p of [...room.state.players.values()]) {
    try {
      send(p.ws, { t: 'toast', text: reason });
      p.ws.close(4004, 'host-dissolved');
    } catch {
      /* ignore */
    }
    if (sessions.get(p.uid)?.ws === p.ws) sessions.delete(p.uid);
  }
  room.state.players.clear();
  rooms.delete(room.id);
  if (fallbackState === room.state) fallbackState = rooms.values().next().value?.state || null;
  saveRoomsConfig();
  console.log(`[房间] 玩家自建房间 ${room.name}（${room.id}）已解散：${reason}`);
  return true;
}

/** 找出该账号尚未结束的自建房间（同一账号同时只能拥有一个） */
function ownedPlayerRoomOf(uid) {
  if (uid === null || uid === undefined) return null;
  for (const room of rooms.values()) {
    if (room.playerCreated && Number(room.hostUid) === Number(uid)) return room;
  }
  return null;
}

/** 房间列表持久化（静态信息 + 固定快照 + 运行时配置；对局状态仍不入库） */
function saveRoomsConfig() {
  dbSaveRooms(
    [...rooms.values()].map((r) => ({
      id: r.id,
      name: r.name,
      createdAt: r.createdAt,
      fixed: r.fixed,
      fixedMap: r.fixedMap,
      cityLevels: r.cityLevels,
      runtime: r.runtime,
      ruleId: r.ruleId,
      ruleLabel: r.ruleLabel,
      pendingRule: r.pendingRule || null,
      mode: normalizeRoomMode(r.mode),
      listed: r.listed !== false,
      playerCreated: r.playerCreated === true,
      hostUid: r.hostUid ?? null,
      hostName: r.hostName || '',
      startManual: r.startManual === true,
      dissolveAfterRound: r.dissolveAfterRound === true,
    })),
  );
}

/** 把房间当前状态压成后台用的一行摘要（必须在房间上下文里调用） */
function roomSummary(room) {
  return {
    id: room.id,
    name: room.name,
    createdAt: room.createdAt,
    phase: state.phase,
    round: state.round,
    countdown: state.countdown,
    day: state.day,
    dayStartedAt: state.dayStartedAt,
    daySeconds: cfg().daySeconds,
    accounts: Object.keys(accounts.users).length,
    online: state.players.size,
    capacity: cfg().capacity,
    players: seatedPlayers().map(playerRow),
    uptime: Math.round((Date.now() - state.startedAt) / 1000),
    ruleId: room.ruleId || 'template',
    ruleLabel: room.ruleLabel || '当前规则模板',
    pendingRule: room.pendingRule
      ? {
          id: room.pendingRule.ruleId,
          name: room.pendingRule.ruleLabel || '已保存规则',
          mapLabel: room.pendingRule.mapLabel || '',
        }
      : null,
    mode: normalizeRoomMode(room.mode),
    modeName: roomModeName(normalizeRoomMode(room.mode)),
    mapId: room.fixedMap ? room.fixedMap.id : '',
    mapLabel: room.fixedMap ? `地图「${room.fixedMap.name}」` : '',
    cityLevels: room.cityLevels || [],
    listed: room.listed !== false,
    playerCreated: room.playerCreated === true,
    hostUid: room.hostUid ?? null,
    hostName: room.hostName || '',
    startManual: room.startManual === true,
  };
}

// 启动时恢复房间列表；一个都没有就创建一个默认房间
{
  const stored = dbLoadRooms();
  if (Array.isArray(stored) && stored.length) {
    for (const item of stored) {
      if (!item || !item.id) continue;
      addRoom(item.name || config.applied.roomName, {
        id: item.id,
        createdAt: item.createdAt,
        fixed: item.fixed,
        fixedMap: item.fixedMap,
        cityLevels: item.cityLevels,
        runtime: item.runtime,
        ruleId: item.ruleId,
        ruleLabel: item.ruleLabel,
        pendingRule: item.pendingRule || null,
        mode: item.mode,
        listed: item.listed,
        playerCreated: item.playerCreated === true,
        hostUid: item.hostUid ?? null,
        hostName: item.hostName || '',
        startManual: item.startManual === true,
        dissolveAfterRound: item.dissolveAfterRound === true,
      });
      const room = rooms.get(item.id);
      if (room) room.name = String(item.name || config.applied.roomName).trim().slice(0, 12) || room.name;
    }
    // 让 nextRoomSeq 跳过已用编号
    for (const id of rooms.keys()) {
      const m = /^room-(\d+)$/.exec(id);
      if (m) nextRoomSeq = Math.max(nextRoomSeq, Number(m[1]) + 1);
    }
    saveRoomsConfig();
  } else {
    addRoom(config.applied.roomName || '默认房间', { id: 'room-1' });
    saveRoomsConfig();
    nextRoomSeq = 2;
  }
  for (const room of rooms.values()) writeRoomSchemeProfile(room);
  fallbackState = rooms.values().next().value.state;
}

// 启动时恢复「已保存的房间配置」草稿；它们只存在后台，不生成房间
{
  const stored = dbLoadRoomDrafts();
  roomDrafts.length = 0;
  if (Array.isArray(stored)) {
    for (const item of stored) {
      if (!item || !item.id || !item.name) continue;
      roomDrafts.push({
        id: String(item.id),
        name: String(item.name).trim().slice(0, 12),
        createdAt: Number(item.createdAt) || Date.now(),
        sourceLabel: String(item.sourceLabel || '当前规则模板'),
        ruleId: String(item.ruleId || 'template'),
        ruleLabel: String(item.ruleLabel || '当前规则模板'),
        mapId: String(item.mapId || ''),
        mapLabel: String(item.mapLabel || ''),
        publishedRoomId: String(item.publishedRoomId || ''),
        fixed: item.fixed,
        fixedMap: item.fixedMap,
        cityLevels: item.cityLevels,
        runtime: item.runtime,
      });
      const m = /^room-draft-(\d+)$/.exec(item.id);
      if (m) nextRoomDraftSeq = Math.max(nextRoomDraftSeq, Number(m[1]) + 1);
    }
  }

  // 旧数据兼容：已保存房间没有发布关联时，按同名房间找回；同时补房间的规则来源
  let draftsChanged = false;
  let roomsChanged = false;
  for (const draft of roomDrafts) {
    let linked = draft.publishedRoomId ? rooms.get(draft.publishedRoomId) : null;
    if (!linked) {
      linked = [...rooms.values()].find((room) => room.name === draft.name) || null;
      if (linked) {
        draft.publishedRoomId = linked.id;
        draftsChanged = true;
      }
    }
    if (linked) {
      if (!linked.ruleId || linked.ruleId === 'template') {
        linked.ruleId = draft.ruleId || 'template';
        linked.ruleLabel = draft.ruleLabel || '当前规则模板';
        roomsChanged = true;
      }
    }
  }
  if (draftsChanged) saveRoomDraftsConfig();
  if (roomsChanged) saveRoomsConfig();
}

// 启动时恢复「已保存的游戏规则」；创建房间时按规则 + 地图生成房间配置
{
  const stored = dbLoadRuleSets();
  ruleSets.length = 0;
  let migrated = false;
  if (Array.isArray(stored)) {
    for (const item of stored) {
      if (!item || !item.id || !item.name) continue;
      // 旧规则没有地图：迁移到当前第一张地图，保持这些规则仍可用于创建房间
      const legacyMap = maps[0] || null;
      const mapId = String(item.mapId || (legacyMap ? legacyMap.id : ''));
      const map = maps.find((m) => m.id === mapId) || legacyMap;
      if (!item.mapId && legacyMap) migrated = true;
      const fixed = item.fixed;
      ruleSets.push({
        id: String(item.id),
        name: String(item.name).trim().slice(0, 12),
        createdAt: Number(item.createdAt) || Date.now(),
        fixed,
        mapId: map ? map.id : '',
        cityLevels: normalizeCityLevelDefaults(
          Array.isArray(item.cityLevels) ? item.cityLevels : [],
          normalizeCityLevels(map && map.levels),
          fixed && fixed.startTroops,
        ),
        // 旧规则没有建筑配置：按当前建筑模板补齐，保持原有创建房间的行为
        buildings: normalizeRuleBuildings(item.buildings),
      });
      const m = /^rule-set-(\d+)$/.exec(item.id);
      if (m) nextRuleSetSeq = Math.max(nextRuleSetSeq, Number(m[1]) + 1);
    }
  }
  if (migrated) {
    saveRuleSetsConfig();
    console.log(`[后台] 已把未绑定地图的旧游戏规则迁移到地图「${maps[0].name}」`);
  }
}

function allPlayers() {
  return [...state.players.values()];
}

// 大厅玩家列表的先后顺序：有座位的按座位号，候补的按进场顺序排在后面
function orderedPlayers() {
  const seated = allPlayers()
    .filter((p) => p.role === 'player')
    .sort((a, b) => a.seat - b.seat);
  const waiting = allPlayers()
    .filter((p) => p.role !== 'player')
    .sort((a, b) => a.seq - b.seq);
  return seated.concat(waiting);
}

function seatedPlayers() {
  return allPlayers().filter((p) => p.role === 'player');
}

function factionRootNameOf(uid) {
  const root = factionRootUid(uid);
  const online = state.players.get(root);
  if (online && online.name) return online.name;
  const profile = roundProfileOf(root);
  if (profile && profile.name) return profile.name;
  const acc = Object.values(accounts.users).find((u) => Number(u.uid) === Number(root));
  return (acc && acc.name) || '';
}

function playerRow(p) {
  const badge = effectiveFactionBadgeOf(p.uid);
  return {
    id: p.id,
    name: p.name,
    role: p.role,
    seat: p.seat,
    ready: p.ready,
    color: p.color || '',
    avatar: p.avatar || '',
    badge: badge.glyph,
    badgeColor: badge.color,
    badgeKey: badge.key,
    factionName: factionRootNameOf(p.uid),
    online: true,
    // 是否属于「正在进行中的这一局」：对局中途登录的人是 false，客户端据此留在大厅而不是冲进对局画面
    inGame:
      state.phase !== 'lobby' &&
      state.phase !== 'countdown' &&
      state.roundPlayers.has(p.uid) &&
      !state.roundLeft.has(p.uid),
    outOfRound: state.roundLeft.has(p.uid),
    // 玩家自建房间的创建者：客户端据此显示“房主”标记、开始与踢人按钮
    isHost: !!currentRoom()?.playerCreated && Number(currentRoom()?.hostUid) === Number(p.uid),
  };
}

function onlineCount() {
  return {
    total: state.players.size,
    players: seatedPlayers().length,
    capacity: cfg().capacity,
  };
}

const VICTORY_LABELS = { honor: '荣誉达标', survival: '一方独存', timeout: '时间结算', blood: '血战到底', hegemony: '占领全部最高等级城池' };
const ROOM_MODE_LABELS = { endless: '无尽模式', hegemony: '争霸模式' };

function normalizeRoomMode(value) {
  return String(value || '') === 'hegemony' ? 'hegemony' : 'endless';
}

function roomMode(mode) {
  const value = mode || (currentRoom() && currentRoom().mode);
  return normalizeRoomMode(value);
}

function roomModeName(mode) {
  return ROOM_MODE_LABELS[roomMode(mode)];
}

function victoryLabel(mode) {
  return VICTORY_LABELS[mode] || VICTORY_LABELS.honor;
}

function publicConfig() {
  const m = roomMap();
  return {
    capacity: cfg().capacity,
    roomMode: roomMode(),
    roomModeName: roomModeName(),
    countdownSeconds: cfg().countdownSeconds,
    roundSeconds: cfg().roundSeconds,
    // 开局给每位玩家的四种资源
    resources: {
      money: cfg().startMoney,
      food: cfg().startFood,
      troops: cfg().startTroops,
      honor: cfg().startHonor,
    },
    buildingLimit: cfg().buildingLimit,
    // 最大建造力：每位玩家最多同时施工的建筑数量
    maxConcurrentBuilds: cfg().maxConcurrentBuilds,
    // 出征规则：行军速度（秒/格）与交战时长（秒）
    marchSecondsPerTile: cfg().marchSecondsPerTile,
    battleSeconds: cfg().battleSeconds,
    // 产出周期：游戏内一天等于多少秒（服务端对局时钟按它推进）
    daySeconds: cfg().daySeconds,
    // 招兵（游戏规则里配置）：开放、结算货币、单位价格 / 单位数量、按城冷却
    recruitEnabled: cfg().recruitEnabled !== false,
    recruitPayKind: cfg().recruitPayKind || DEFAULT_CONFIG.recruitPayKind,
    recruitPrice: cfg().recruitPrice ?? DEFAULT_CONFIG.recruitPrice,
    recruitAmount: cfg().recruitAmount ?? DEFAULT_CONFIG.recruitAmount,
    // 招兵冷却：同一座城两次招兵之间的最小间隔（游戏内天数，0 = 不冷却）；城池面板按它显示剩余天数
    recruitCooldownDays: cfg().recruitCooldownDays ?? DEFAULT_CONFIG.recruitCooldownDays,
    // 运输冷却：同一座源城两次运输之间的最小间隔（游戏内天数，0 = 不冷却）
    transportCooldownDays: cfg().transportCooldownDays ?? DEFAULT_CONFIG.transportCooldownDays,
    // 每日最低系统产出（保底收入）：玩家当天实际产出不足这个值时，系统补到该值
    minDailyOutput: {
      money: cfg().minDailyMoney,
      food: cfg().minDailyFood,
    },
    // 副城收益衰减：每多一座副城，所有副城的衰减再加这个百分比（起始城始终 100%）
    cityDecayPercent: cityDecayPercent(),
    // 附庸税率范围：钱 / 粮两个税种各自的允许区间
    vassalTax: vassalTaxRanges(),
    // 每日兵粮消耗：每名兵每天消耗多少粮；粮不足时按剩余粮裁减兵员
    troopFoodPerDay: cfg().troopFoodPerDay,
    // 胜利条件（规则层只有配置，判定逻辑预留给玩法循环）
    victory: {
      mode: cfg().victoryMode,
      modeName: victoryLabel(cfg().victoryMode),
      honor: cfg().victoryHonor,
    },
    // 幕府五技能：成本 / 冷却 / 成功率 / 数量 / 盗窃种类；客户端计谋面板直接读取
    scheme: runtimeOf() ? runtimeOf().scheme : cfg().scheme,
    mapId: m ? m.id : '',
    mapName: m ? m.name : '',
    // 商店运行时配置（价格/单次上限/上架/开关），随房间配置一起下发
    shop: publicShop(),
  };
}

function gamePayload() {
  const map = roomMap();
  return {
    round: state.round,
    startedAt: state.roundStartedAt,
    seconds: cfg().roundSeconds,
    // 服务端统一时钟：第几天、这一天开始的时刻、一天多少秒
    day: state.day,
    dayStartedAt: state.dayStartedAt,
    daySeconds: cfg().daySeconds,
    config: publicConfig(),
    map: publicMapPayload(map),
    buildings: publicBuildings(),
  };
}

function lobbyPayload(p) {
  // 倒计时只算「本局要参与的人」：有座位且已准备。候补、没准备的人看不到倒计时
  const isParticipant = p.role === 'player' && p.ready;
  const showCountdown = state.phase === 'countdown' && isParticipant;
  const phase = state.phase === 'countdown' && !showCountdown ? 'lobby' : state.phase;
  return {
    t: 'lobby',
    phase,
    countdown: showCountdown ? state.countdown : 0,
    round: state.round,
    capacity: cfg().capacity,
    config: publicConfig(),
    palette: FACTION_COLORS,
    // 对局快照只给真正在局里的人，候补/大厅里的人拿不到
    game: state.phase === 'playing' && state.roundPlayers.has(p.uid) ? gamePayload() : null,
    players: orderedPlayers().map(playerRow),
    you: p.id,
    premium: premiumOfUid(p.uid),
    online: onlineCount(),
    // 自建房信息：客户端据此显示房主开始按钮（后台房间仍自动开局）
    playerCreated: !!roomPlayerCreated(),
    hostId: hostIdOfRoom(),
    hostName: hostNameOfRoom(),
    startManual: !!currentRoom()?.startManual,
  };
}

function roomPlayerCreated() {
  return !!currentRoom()?.playerCreated;
}

function hostIdOfRoom() {
  const room = currentRoom();
  if (!room || !room.playerCreated) return null;
  const host = [...room.state.players.values()].find((p) => Number(p.uid) === Number(room.hostUid));
  return host ? host.id : null;
}

function hostNameOfRoom() {
  return currentRoom()?.hostName || '';
}

// 「进入游戏」推送：只发给本局玩家（开局时已准备、非候补的人），客户端收到这条才进对局
function gameStartPayload() {
  const map = roomMap();
  const participants = roundParticipantList();
  return {
    t: 'game-start',
    phase: 'playing',
    round: state.round,
    startedAt: state.roundStartedAt,
    day: state.day,
    dayStartedAt: state.dayStartedAt,
    daySeconds: cfg().daySeconds,
    // 本局玩家基础信息（含各自分到的城池与当前资源），整包广播给每位局内玩家
    players: participants.map(playerInfoRow),
    relations: relationsPayload(),
    vassalCosts: vassalRulesPayload(),
    tradeKinds: { ...cfg().tradeKinds },
    config: publicConfig(),
    map: publicMapPayload(map),
    buildings: publicBuildings(),
    neutralCities: neutralCitiesPayload(),
    serverNow: Date.now(),
    marches: [...state.marches.values()].map(marchRow),
    battles: [...state.battles.values()].map(battleRow),
  };
}

function send(ws, msg) {
  if (ws.readyState === 1) ws.send(JSON.stringify(msg));
}

function broadcast(msg, exceptUid = null) {
  const data = JSON.stringify(msg);
  for (const p of state.players.values()) {
    if (p.uid === exceptUid) continue;
    if (p.ws.readyState === 1) p.ws.send(data);
  }
}

function broadcastLobby() {
  for (const p of state.players.values()) send(p.ws, lobbyPayload(p));
}

// 已准备的本局候选人：有座位 + 已准备（候补不在其中）
function readyPlayers() {
  return seatedPlayers().filter((p) => p.ready);
}

// 开始标准：座位全部坐满，且所有在座玩家都已准备（等价于已准备人数 = 座位数）
function canStartGame() {
  const seated = seatedPlayers();
  return seated.length >= cfg().capacity && seated.every((p) => p.ready);
}

/* ------------------------------------------------------------------ */
/* 城池分配（进入倒计时时随机发牌：一人一座，互不重复）                  */
/* ------------------------------------------------------------------ */

function mapCities() {
  const map = roomMap();
  return map && Array.isArray(map.cities) ? map.cities.filter((c) => c && c.id) : [];
}

// 1 级城参与倒计时分配；2 级以上为默认中立空城，不进入分配池
function assignableCities() {
  return mapCities().filter((city) => cityLevelOf(city) === 1);
}

function cityLevelOf(city) {
  if (!city || !city.id) return 1;
  const runtime = state.runtimeCityLevels.get(city.id);
  if (runtime) return clampInt(runtime, 1, 10, 1);
  return clampInt(city.level, 1, 10, 1);
}

function publicCityRow(city) {
  if (!city) return city;
  return { ...city, level: cityLevelOf(city) };
}

function publicMapPayload(map) {
  if (!map) return null;
  return {
    id: map.id,
    name: map.name,
    width: map.width,
    height: map.height,
    grid: map.grid,
    cities: map.cities.map(publicCityRow),
    levels: map.levels || [],
    neutralCities: neutralCitiesPayload(),
  };
}

function cityLevelProfile(level) {
  const room = currentRoom();
  const map = roomMap();
  const fixedMapLevels = cityLevelRowsFromCities(mapCities());
  const allowed = fixedMapLevels.length ? fixedMapLevels : normalizeCityLevels(map && map.levels);
  const ruleRows = room && Array.isArray(room.cityLevels) && room.cityLevels.length
    ? room.cityLevels
    : (map && map.levels);
  const rows = normalizeCityLevelDefaults(ruleRows, allowed, cfg().startTroops);
  return rows.find((item) => item.level === level) || { level, troops: 0, buildings: [] };
}

/** 未被玩家分配的 1 级城：使用规则里独立的「无主城池」配置 */
function neutralCityProfile() {
  const neutral = cfg().neutralCity || {};
  return {
    level: 1,
    troops: Math.max(0, Math.floor(Number(neutral.troops) || 0)),
    buildings: Array.isArray(neutral.buildings) ? neutral.buildings : [],
  };
}

function expandLevelBuildings(profile) {
  const defs = roomBuildings();
  const out = [];
  for (const entry of Array.isArray(profile && profile.buildings) ? profile.buildings : []) {
    const def = defs.find((b) => b && b.id === entry.id) || DEFAULT_BUILDINGS.find((b) => b.id === entry.id);
    if (!def) continue;
    for (let i = 0; i < entry.count; i += 1) {
      out.push({ id: def.id, name: def.name, fromCityLevel: true });
    }
  }
  return out;
}

// 每局开始时按地图固定等级初始化：玩家占有的 1 级城保留；
// 所有没有玩家归属的城都是中立城，其中 1 级城使用「无主城池」配置，2 级以上使用对应等级配置。
function initializeCityLevels() {
  state.neutralCities.clear();
  const map = roomMap();
  for (const city of mapCities()) {
    if (state.cityOwners.has(city.id)) continue;
    const level = cityLevelOf(city);
    const profile = level === 1 ? neutralCityProfile() : cityLevelProfile(level);
    state.neutralCities.set(city.id, {
      cityId: city.id,
      name: city.name,
      level,
      troops: Math.max(0, Number(profile.troops) || 0),
      money: 0,
      food: 0,
      buildings: expandLevelBuildings(profile),
    });
  }
  if (state.neutralCities.size) {
    const rows = [...state.neutralCities.values()].map(
      (item) => `${item.name}(${item.level}级 兵${item.troops} 建筑${item.buildings.length})`,
    );
    console.log(`[城池等级] 中立城初始化：${rows.join('，')}`);
  }
  return state.neutralCities;
}

function neutralCitiesPayload() {
  return [...state.neutralCities.values()].map((item) => ({
    cityId: item.cityId,
    name: item.name,
    level: item.level,
    troops: item.troops,
    money: Math.max(0, Number(item.money) || 0),
    food: Math.max(0, Number(item.food) || 0),
    buildings: (Array.isArray(item.buildings) ? item.buildings : []).map((b, index) => ({
      index,
      id: b.id,
      name: b.name,
    })),
  }));
}

function neutralCityTroops(cityId) {
  const neutral = state.neutralCities.get(String(cityId || ''));
  return neutral ? Math.max(0, Math.floor(Number(neutral.troops) || 0)) : 0;
}

/** 攻下无主城：归属转到攻方，守军建筑一并转成本城建筑，新城的收益按副城统一衰减重新计算 */
function captureNeutralCity(cityId, attackerUid) {
  const city = mapCities().find((item) => item.id === cityId);
  const p = state.players.get(attackerUid) || roundProfileOf(attackerUid);
  const online = state.players.get(attackerUid);
  if (!city || !p) return null;
  const neutral = state.neutralCities.get(cityId) || null;
  const seized = { money: 0, food: 0 };
  // 空城里的钱粮随城被占领，留在该城自己的库存里；守军已在交战/抵达时被消耗
  const capturedStock = { money: 0, food: 0, troops: 0 };
  if (neutral) {
    for (const key of ['money', 'food']) {
      capturedStock[key] = Math.max(0, Math.floor(Number(neutral[key]) || 0));
      seized[key] = capturedStock[key];
    }
    capturedStock.troops = Math.max(0, Math.floor(Number(neutral.troops) || 0));
  }
  if (neutral && Array.isArray(neutral.buildings)) {
    const list = state.roundBuildings.get(attackerUid) || [];
    for (const entry of neutral.buildings) {
      if (!entry || !entry.id) continue;
      list.push({ id: entry.id, name: entry.name || entry.id, cityId: city.id, fromNeutral: true });
    }
    state.roundBuildings.set(attackerUid, list);
  }
  state.neutralCities.delete(cityId);
  bindCityToPlayer(p, city.id);
  state.cityResources.set(city.id, capturedStock);
  syncPlayerResources(p.uid);
  if (online) online.dailyOutput = dailyProductionOf(online);
  const order = playerCities(p).findIndex((item) => item.id === city.id);
  const multiplier = cityMultiplierFor(p, city);
  const decayText = Math.round((1 - multiplier) * 100);
  const payload = {
    cityId: city.id,
    name: city.name,
    color: city.color,
    x: city.x,
    y: city.y,
    level: cityLevelOf(city),
    order,
    incomeMultiplier: multiplier,
  };
  const lootText =
    [
      seized.money ? `钱 ${seized.money}` : '',
      seized.food ? `粮 ${seized.food}` : '',
    ]
      .filter(Boolean)
      .join('、') || '没有留下钱粮';
  sendTo(roundPlayerList(), {
    t: 'city-captured',
    by: { id: p.id, name: p.name },
    city: payload,
    text: `${p.name} 占领「${city.name}」，这是其第 ${order + 1} 座城（第 ${order} 座副城），本城收益系数 ${Math.round(multiplier * 100)}%（所有副城统一衰减 ${decayText}%，每多一座副城衰减再加 ${cityDecayPercent()}%），城里留下 ${lootText}`,
  });
  saveRoundSnapshotNow();
  checkHegemonyVictory();
  return payload;
}

/** 把本局玩家资料里的城池列表与当前归属同步 */
function syncRoundProfileCities(uid, cityIds) {
  const ids = Array.isArray(cityIds) ? cityIds.slice() : ownedCityIdsOf(uid);
  const profile = state.roundProfiles.get(uid);
  if (profile) {
    profile.cityIds = ids.slice();
    profile.cityId = ids[0] || '';
  }
  const online = state.players.get(uid);
  if (online) {
    online.cityIds = ids.slice();
    online.cityId = ids[0] || '';
    online.dailyOutput = dailyProductionOf(online);
  }
}

/** 解除某人的全部直接附庸；附庸保留自己的城池，成为独立势力（下级附庸仍挂在附庸名下） */
function detachDirectVassals(uid) {
  const direct = state.vassals && state.vassals.get(uid);
  if (!direct || !direct.size) return [];
  const detached = [...direct];
  for (const vassalUid of detached) detachVassal(vassalUid);
  return detached;
}

/** 地图上的最高等级与全部最高等级城；争霸胜负只看这些城是否被同一人占完 */
function highestLevelCities() {
  const cities = mapCities();
  if (!cities.length) return { level: 0, cities: [] };
  const level = Math.max(...cities.map((city) => cityLevelOf(city)));
  return { level, cities: cities.filter((city) => cityLevelOf(city) === level) };
}

/** 争霸模式胜利判定：同一名未退出的玩家占完所有最高等级城池 */
function checkHegemonyVictory() {
  if (state.phase !== 'playing' || roomMode() !== 'hegemony') return false;
  const { level, cities } = highestLevelCities();
  if (!cities.length) return false;
  const owners = cities.map((city) => state.cityOwners.get(city.id) || '');
  const winnerUid = owners[0];
  if (!winnerUid || owners.some((uid) => uid !== winnerUid)) return false;
  if (!state.roundPlayers.has(winnerUid) || state.roundLeft.has(winnerUid)) return false;
  const winner = relationProfile(winnerUid);
  if (!winner) return false;
  endRound(
    `${winner.name} 占领全部 ${cities.length} 座 ${level} 级最高等级城池，达成争霸胜利`,
    winnerUid,
    'hegemony',
  );
  return true;
}

/** 退出时把玩家账面上的钱粮兵按城池数量均分；除不尽的零头留给主城 */
function distributePlayerLedgerToCities(uid, cityIds) {
  const shares = new Map();
  const ids = Array.isArray(cityIds) ? cityIds : [];
  if (!ids.length) return shares;
  const res = resourcesOf(relationProfile(uid) || { uid });
  const totals = {};
  for (const key of ['money', 'food', 'troops']) {
    totals[key] = Math.max(0, Math.floor(Number(res[key]) || 0));
    res[key] = 0;
  }
  state.roundResources.set(uid, res);
  const base = {};
  for (const key of ['money', 'food', 'troops']) base[key] = Math.floor(totals[key] / ids.length);
  const remainder = {};
  for (const key of ['money', 'food', 'troops']) remainder[key] = totals[key] - base[key] * ids.length;
  ids.forEach((cityId, index) => {
    const extra = index === 0 ? 1 : 0;
    shares.set(cityId, {
      money: base.money + remainder.money * extra,
      food: base.food + remainder.food * extra,
      troops: base.troops + remainder.troops * extra,
    });
  });
  return shares;
}

/**
 * 争霸模式只剩一名活跃玩家时弹「继续争霸 / 登基」。
 * 只有玩家主动退出导致人数降到 1 时才设置标记，避免开局单人房立刻弹窗。
 */
function promptHegemonySoloIfNeeded() {
  state.hegemonySoloPromptUid = '';
  if (state.phase !== 'playing' || roomMode() !== 'hegemony') return '';
  const active = activeRoundParticipants();
  if (active.length !== 1) return '';
  state.hegemonySoloPromptUid = active[0].uid;
  return state.hegemonySoloPromptUid;
}

function sendHegemonySoloPrompt(uid) {
  if (!uid || state.hegemonySoloPromptUid !== uid) return false;
  if (state.phase !== 'playing' || roomMode() !== 'hegemony') return false;
  const p = state.players.get(uid);
  if (!p || !p.inGame) return false;
  send(p.ws, {
    t: 'hegemony-solo',
    text: '房间内只剩你一位玩家：选择继续争霸，继续游戏直到占领全部最高等级城池；或选择登基，立即结束本局进入结算。',
  });
  return true;
}

/** 退出争霸后无主化：城池归属解除，已完成建筑、钱粮兵留在城里。
 * 建筑进入 neutralCities.buildings，之后被攻下时随城转给攻方。
 */
function abandonPlayerCitiesToNeutral(uid) {
  const p = relationProfile(uid);
  if (!p) return { count: 0, names: [] };
  const cities = playerCities(p);
  if (!cities.length) {
    syncRoundProfileCities(uid, []);
    return { count: 0, names: [] };
  }
  const ids = cities.map((city) => city.id);
  const primary = p.cityId || ids[0];
  const allBuildings = state.roundBuildings.get(uid) || [];
  const keptBuildings = [];
  const movedByCity = new Map(ids.map((cityId) => [cityId, []]));
  for (const entry of allBuildings) {
    if (!entry || !entry.id) continue;
    const cityId = entry.cityId || primary;
    if (movedByCity.has(cityId)) movedByCity.get(cityId).push({ id: entry.id, name: entry.name || entry.id });
    else keptBuildings.push(entry);
  }
  state.roundBuildings.set(uid, keptBuildings);

  // 在建工程无法随无主城保留；取消该城的施工计时，避免退出后继续完成
  const queue = state.roundBuildQueue.get(uid) || [];
  const keptQueue = [];
  for (const pending of queue) {
    const cityId = pending.cityId || primary;
    if (movedByCity.has(cityId)) {
      const timer = pending.key ? state.buildTimerByKey.get(pending.key) : null;
      if (timer) {
        clearTimeout(timer);
        state.buildTimers.delete(timer);
        state.buildTimerByKey.delete(pending.key);
      }
      continue;
    }
    keptQueue.push(pending);
  }
  state.roundBuildQueue.set(uid, keptQueue);

  for (const city of cities) {
    const stock = cityStockOf(city.id);
    unbindCityFromPlayer(city.id);
    state.neutralCities.set(city.id, {
      cityId: city.id,
      name: city.name,
      level: cityLevelOf(city),
      troops: stock.troops,
      money: stock.money,
      food: stock.food,
      buildings: movedByCity.get(city.id) || [],
    });
  }
  state.roundResources.delete(uid);
  syncRoundProfileCities(uid, []);
  return { count: cities.length, names: cities.map((city) => city.name) };
}

function clearCityAssignments() {  state.cityAssignments.clear();
  state.cityOwners.clear();
  for (const p of allPlayers()) {
    p.cityId = '';
    p.cityIds = [];
  }
}

// Fisher-Yates 洗牌，保证随机且不重复发同一座城
function shuffleList(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// 把一座城挂到玩家名下；主城只在玩家还没有主城时才设置
function bindCityToPlayer(p, cityId) {
  if (!p || !cityId) return;
  if (!Array.isArray(p.cityIds)) p.cityIds = [];
  if (p.cityId && !p.cityIds.includes(p.cityId)) p.cityIds.unshift(p.cityId);
  state.cityOwners.set(cityId, p.uid);
  if (!state.cityResources.has(cityId)) {
    state.cityResources.set(cityId, { money: 0, food: 0, troops: 0 });
  }
  if (!p.cityIds.includes(cityId)) p.cityIds.push(cityId);
  if (!p.cityId) p.cityId = cityId;
  // 开局主城只记第一次：之后占领的城池是副城，主城被占后也不能改指副城
  if (!p.homeCityId) p.homeCityId = cityId;
  if (!state.cityAssignments.has(p.uid)) state.cityAssignments.set(p.uid, p.cityId);
}

function unbindCityFromPlayer(cityId) {
  const oldUid = state.cityOwners.get(cityId);
  if (!oldUid) return null;
  state.cityOwners.delete(cityId);
  const p = state.players.get(oldUid) || state.roundProfiles.get(oldUid);
  if (p) {
    const ids = Array.isArray(p.cityIds) ? p.cityIds : [];
    p.cityIds = ids.filter((id) => id !== cityId);
    if (p.cityId === cityId) p.cityId = p.cityIds[0] || '';
  }
  if (state.cityAssignments.get(oldUid) === cityId) {
    const remaining = state.players.get(oldUid)?.cityId || state.roundProfiles.get(oldUid)?.cityId || '';
    if (remaining) state.cityAssignments.set(oldUid, remaining);
    else state.cityAssignments.delete(oldUid);
  }
  return p || { uid: oldUid };
}

// 倒计时开始时调用：只有地图上固定的 1 级城进入分配池，随机分给「已准备的本局玩家」。
// 2 级以上的城位置和等级都固定，不参与随机分配；未分到玩家的 1 级城按无主城池处理。
function assignCities() {
  const participants = readyPlayers();
  const cities = assignableCities();
  clearCityAssignments();

  const pool = shuffleList(cities.slice());
  const pairs = [];
  for (const p of participants) {
    const city = pool.pop() || null;
    if (city) {
      bindCityToPlayer(p, city.id);
      pairs.push(`${p.name}→${city.name}`);
    }
  }
  if (participants.length > cities.length) {
    console.warn(
      `[房间] 1级城池不够分：${participants.length} 名玩家 / ${cities.length} 座1级城，多出的玩家没有城池（高等级城为中立城，不参与分配）`,
    );
  }
  console.log(`[房间] 城池分配（随机）：${pairs.join('，') || '无可分配城池'}`);
  return { assigned: state.cityAssignments.size, cities: cities.length };
}

// 开局前补齐：倒计时期间玩家若有进出，缺城的人从还没分出去的1级城里补一座
function ensureCityAssignments() {
  const cities = assignableCities();
  const taken = new Set(state.cityOwners.keys());
  for (const p of readyPlayers()) {
    if (playerCities(p).length) continue;
    const city = cities.find((c) => !taken.has(c.id)) || null;
    if (city) {
      bindCityToPlayer(p, city.id);
      taken.add(city.id);
    }
  }
}

function playerCity(p) {
  return playerCities(p)[0] || null;
}

// 按权威归属表反查某个玩家拥有的城池；重连/快照恢复时即使玩家对象上的
// cityId/cityIds 丢失，也能从 cityOwners 找回，避免“进房间后城池全丢”。
function ownedCityIdsOf(uid) {
  if (uid === undefined || uid === null || uid === '') return [];
  const ids = [];
  for (const [cityId, ownerUid] of state.cityOwners) {
    if (ownerUid === uid) ids.push(cityId);
  }
  return ids;
}

/* ------------------------ 每城钱粮兵库存 ------------------------ */

/** 某座城的库存账本；不存在时补一个全 0 账本 */
function cityStockOf(cityId) {
  const id = String(cityId || '');
  if (!id) return { money: 0, food: 0, troops: 0 };
  let stock = state.cityResources.get(id);
  if (!stock) {
    stock = { money: 0, food: 0, troops: 0 };
    state.cityResources.set(id, stock);
  }
  return stock;
}

/** 下发给客户端的单城库存（避免把内部对象引用直接暴露出去） */
function cityStockRow(cityId) {
  const stock = state.cityResources.get(String(cityId || '')) || { money: 0, food: 0, troops: 0 };
  return {
    money: Math.max(0, Math.floor(Number(stock.money) || 0)),
    food: Math.max(0, Math.floor(Number(stock.food) || 0)),
    troops: Math.max(0, Math.floor(Number(stock.troops) || 0)),
  };
}

/** 某座城当前可用于出征/运输的兵力 */
function troopsOfCity(cityId) {
  return cityStockRow(cityId).troops;
}

/** 某座城招兵冷却的结束天数（已过期或没在冷却时返回 0） */
function recruitCooldownUntilDayOf(cityId) {
  const until = Math.max(0, Number(state.recruitCooldowns.get(String(cityId || '')) || 0));
  return until > state.day ? until : 0;
}

/** 某座源城运输冷却的结束天数（已过期或没在冷却时返回 0） */
function transportCooldownUntilDayOf(cityId) {
  const until = Math.max(0, Number(state.transportCooldowns.get(String(cityId || '')) || 0));
  return until > state.day ? until : 0;
}

/**
 * 恢复冷却表（cityId -> 结束天数）。
 * 旧快照里存的是毫秒时间戳（约 1.7e12），按量级识别后换算成「剩余天数 + 当前天」；
 * 新口径直接存天数，只保留还没到期的项。
 */
function restoreDayCooldowns(entries) {
  const out = new Map();
  const dayMs = Math.max(1000, Number(cfg().daySeconds) * 1000);
  for (const [cityId, raw] of entries || []) {
    const value = Number(raw);
    if (!cityId || !Number.isFinite(value) || value <= 0) continue;
    if (value > 10000000) {
      // 旧毫秒时间戳：换算成剩余天数，避免被当成「第 17 亿天」永久冷却
      const remainMs = value - Date.now();
      if (remainMs <= 0) continue;
      out.set(String(cityId), state.day + Math.max(1, Math.ceil(remainMs / dayMs)));
    } else if (value > state.day) {
      out.set(String(cityId), value);
    }
  }
  return out;
}

/** 直接增减某座城的库存；负值不会把库存减到 0 以下 */
function addCityStock(cityId, key, delta) {
  if (!cityId || !['money', 'food', 'troops'].includes(key)) return 0;
  const stock = cityStockOf(cityId);
  const before = Math.max(0, Math.floor(Number(stock[key]) || 0));
  const after = Math.max(0, before + Math.round(Number(delta) || 0));
  stock[key] = after;
  return after - before;
}

/** 玩家当前所有城池的库存合计（玩家总资源 = 各城库存之和） */
function playerCityStockTotal(uid, key) {
  let total = 0;
  for (const cityId of ownedCityIdsOf(uid)) {
    const stock = state.cityResources.get(String(cityId));
    if (stock) total += Math.max(0, Number(stock[key]) || 0);
  }
  return Math.floor(total);
}

/** 玩家当前所有行军/驻军部队：兵力只是离开城池，不应从玩家总兵力中消失 */
function playerMarchTroops(uid) {
  let total = 0;
  for (const march of state.marches.values()) {
    if (march && march.uid === uid) total += Math.max(0, Math.floor(Number(march.troops) || 0));
  }
  return total;
}

/** 正在交战中的部队 id：交战期间兵力由战斗结算接管，清扫时要跳过 */
function activeBattleMarchIds() {
  const ids = new Set();
  for (const battle of state.battles.values()) {
    if (!battle) continue;
    if (battle.attackerMarchId) ids.add(battle.attackerMarchId);
    if (battle.defenderMarchId) ids.add(battle.defenderMarchId);
    for (const id of battle.supportMarchIds || []) ids.add(id);
    for (const id of battle.attackerSupportMarchIds || []) ids.add(id);
  }
  return ids;
}

/**
 * 兜底清扫兵力为 0 的残留部队。
 * 粮耗裁兵、快照恢复等路径可能只把兵力置 0 而留下部队记录，这些记录会继续被画到地图上
 * （“士兵贴图仍在、兵力为 0”）。交战中部队跳过，交给 finishBattle / beginReturn 处理。
 */
function pruneEmptyMarches(reason = '') {
  const busy = activeBattleMarchIds();
  let removed = 0;
  for (const [id, march] of state.marches) {
    if (!march || busy.has(id)) continue;
    if (Math.max(0, Math.floor(Number(march.troops) || 0)) > 0) continue;
    state.marches.delete(id);
    removed += 1;
  }
  if (removed > 0) {
    console.log(`[部队] 清扫兵力为 0 的残留部队 ${removed} 支${reason ? `（${reason}）` : ''}`);
  }
  return removed;
}

/** 玩家城池的库存分配顺序：主城优先，其余按取得顺序 */
function playerCityStockOrder(uid) {
  const ids = ownedCityIdsOf(uid);
  const p = state.players.get(uid) || state.roundProfiles.get(uid);
  const primary = p && p.cityId ? p.cityId : '';
  if (primary && ids.includes(primary)) return [primary, ...ids.filter((id) => id !== primary)];
  return ids;
}

/**
 * 给玩家总账增减某项资源。钱粮兵会落到具体城池库存上：
 * - 增加时优先进入主城；
 * - 扣减时按主城、副城顺序依次扣，扣不出的部分按 0 处理（调用方应先校验余额）。
 */
function applyCityStockDelta(uid, key, delta) {
  if (!['money', 'food', 'troops'].includes(key)) return 0;
  let remaining = Math.round(Number(delta) || 0);
  if (!remaining) return 0;
  const order = playerCityStockOrder(uid);
  if (!order.length) return 0;
  if (remaining > 0) {
    const primary = cityStockOf(order[0]);
    primary[key] = Math.max(0, Math.floor(Number(primary[key]) || 0)) + remaining;
    return remaining;
  }
  let need = -remaining;
  let moved = 0;
  for (const cityId of order) {
    if (need <= 0) break;
    const stock = cityStockOf(cityId);
    const available = Math.max(0, Math.floor(Number(stock[key]) || 0));
    const take = Math.min(available, need);
    if (take <= 0) continue;
    stock[key] = available - take;
    moved += take;
    need -= take;
  }
  return -moved;
}

/** 直接把某项玩家总资源设成目标值（内部转成对城池库存的增减） */
function setPlayerCityStockTotal(uid, key, value) {
  const target = Math.max(0, Math.floor(Number(value) || 0));
  const current = playerCityStockTotal(uid, key);
  applyCityStockDelta(uid, key, target - current);
}

/** 玩家资源对象：money/food/troops 映射到各城库存总和，honor 仍按玩家记 */
function createPlayerResourceView(uid) {
  const view = {};
  for (const key of ['money', 'food', 'troops']) {
    Object.defineProperty(view, key, {
      enumerable: true,
      configurable: true,
      get() {
        const cityTotal = playerCityStockTotal(uid, key);
        return key === 'troops' ? cityTotal + playerMarchTroops(uid) : cityTotal;
      },
      set(value) {
        setPlayerCityStockTotal(uid, key, value);
      },
    });
  }
  Object.defineProperty(view, 'honor', {
    enumerable: true,
    configurable: true,
    get() {
      return Math.max(0, Math.floor(Number(state.roundHonor.get(uid)) || 0));
    },
    set(value) {
      state.roundHonor.set(uid, Math.max(0, Math.floor(Number(value) || 0)));
    },
  });
  return view;
}

/** 把玩家各城库存合计同步到界面/旧逻辑使用的总账对象 */
function syncPlayerResources(uid) {
  const p = state.players.get(uid) || state.roundProfiles.get(uid);
  if (!p) return null;
  let view = state.roundResources.get(uid);
  const desc = view ? Object.getOwnPropertyDescriptor(view, 'money') : null;
  if (!desc || typeof desc.get !== 'function') {
    view = createPlayerResourceView(uid);
    state.roundResources.set(uid, view);
  }
  return view;
}


// 玩家当前拥有的城池列表；顺序就是取得顺序，收益系数按这个顺序算第几座城
function playerCities(p) {
  if (!p) return [];
  // 城池归属以权威归属表 cityOwners 为准；在线/快照对象上的 cityIds 只是冗余缓存，
  // 仅在归属表为空时兜底。避免缓存陈旧（漏记/多记一座城）导致副城数量算错，
  // 进而把副城收益衰减档位算成 0%。
  let ids = ownedCityIdsOf(p.uid);
  if (!ids.length) {
    ids = Array.isArray(p.cityIds) && p.cityIds.length ? p.cityIds : [p.cityId].filter(Boolean);
  }
  const owned = ids.filter((id) => state.cityOwners.get(id) === p.uid);
  // 起始城（主城）固定排在首位，保证主城豁免衰减、库存扣减顺序口径一致。
  const primary = p.cityId || p.homeCityId || '';
  const ordered = primary && owned.includes(primary)
    ? [primary, ...owned.filter((id) => id !== primary)]
    : owned;
  return ordered
    .map((id) => mapCities().find((c) => c.id === id))
    .filter(Boolean);
}

// 本局玩家的基础信息：id / 昵称 / 颜色 / 座位 / 城池 / 当前资源（服务端权威）
function playerInfoRow(p) {
  const city = playerCity(p);
  const homeCity = mapCities().find((c) => c.id === (p.homeCityId || p.cityId)) || city;
  const res = resourcesOf(p);
  const badge = effectiveFactionBadgeOf(p.uid);
  return {
    id: p.id,
    name: p.name,
    seat: p.seat,
    color: p.color || '',
    avatar: p.avatar || '',
    badge: badge.glyph,
    badgeColor: badge.color,
    badgeKey: badge.key,
    factionName: factionRootNameOf(p.uid),
    online: true,
    city: city ? { id: city.id, name: city.name, color: city.color, level: city.level, x: city.x, y: city.y } : null,
    // 开局分配的主城：城池分配弹窗只显示这一座，副城不参与
    homeCity: homeCity ? { id: homeCity.id, name: homeCity.name, color: homeCity.color, level: homeCity.level, x: homeCity.x, y: homeCity.y } : null,
    cities: playerCities(p).map((c, index) => ({
      id: c.id,
      name: c.name,
      color: c.color,
      level: c.level,
      x: c.x,
      y: c.y,
      isMain: index === 0,
      buildingCount: buildingsOfCity(p, c.id).length,
      incomeMultiplier: cityMultiplierFor(p, c),
      daily: cityDailyOutputOf(p, c),
      // 该城自己的钱粮兵库存：出兵弹窗按城选择兵力时要用
      resources: cityStockRow(c.id),
      // 该城招兵冷却结束的游戏内天数（0 = 不在冷却）
      recruitCooldownUntilDay: recruitCooldownUntilDayOf(c.id),
      // 该城作为运输源城时的冷却结束天数（0 = 不在冷却）
      transportCooldownUntilDay: transportCooldownUntilDayOf(c.id),
    })),
    resources: {
      money: res.money,
      food: res.food,
      troops: res.troops,
      honor: res.honor,
      premium: premiumOfUid(p.uid),
    },
    daily: (() => {
      const out = dailyProductionOf(p);
      return { money: out.money, food: out.food, troops: out.troops, stratagem: out.stratagem };
    })(),
    totalDaily: totalDailyOutputOf(p),
    outOfRound: state.roundLeft.has(p.uid),
    deprived: state.roundDeprived.has(p.uid),
  };
}

/** 本局参与者的资料（玩家离线/退出后仍能从 roundProfiles 取到） */
function roundProfileOf(uid) {
  const online = state.players.get(uid);
  const saved = state.roundProfiles.get(uid) || null;
  if (online) {
    const row = {
      uid,
      id: online.id,
      name: online.name,
      seat: online.seat,
      color: online.color || '',
      avatar: online.avatar || '',
      online: true,
      cityId: playerCity(online)?.id || state.cityAssignments.get(uid) || online.cityId || '',
      homeCityId: online.homeCityId || state.cityAssignments.get(uid) || '',
      cityIds: playerCities(online).map((city) => city.id),
    };
    state.roundProfiles.set(uid, row);
    return row;
  }
  return saved;
}

/** 本局参与者对象：在线给真实玩家对象，离线给快照对象（产出/资源/城池都按 uid 取） */
function participantObject(uid) {
  const online = state.players.get(uid);
  if (online) return online;
  const profile = roundProfileOf(uid);
  if (!profile) return null;
  return {
    uid,
    id: profile.id,
    name: profile.name,
    seat: profile.seat,
    color: profile.color || '',
    avatar: profile.avatar || '',
    cityId: profile.cityId || '',
    homeCityId: profile.homeCityId || '',
    cityIds: Array.isArray(profile.cityIds) ? profile.cityIds : [profile.cityId].filter(Boolean),
    ws: null,
    dailyOutput: null,
  };
}

/** 本局所有参与者（含离线/已退出但房间仍在的人） */
function roundParticipantList() {
  return [...state.roundPlayers].map(participantObject).filter(Boolean);
}

/** 仍在局内的参与者（主动退出本局的人不算，用于「一方独存」判定） */
function activeRoundParticipants() {
  return roundParticipantList().filter((p) => !state.roundLeft.has(p.uid));
}

/* ------------------------------------------------------------------ */
/* 群组（聊天用，内存态，服务重启后清空）                               */
/* ------------------------------------------------------------------ */

function groupRow(g) {
  return {
    id: g.id,
    name: g.name,
    ownerId: g.ownerId,
    memberCount: g.members.size,
    memberIds: [...g.members].map((uid) => state.players.get(uid)?.id).filter(Boolean),
  };
}

function groupsPayload(uid) {
  return {
    t: 'groups',
    groups: [...state.groups.values()]
      .filter((g) => g.members.has(uid))
      .map(groupRow),
  };
}

function broadcastGroups() {
  for (const p of state.players.values()) {
    send(p.ws, groupsPayload(p.uid));
  }
}

/* ------------------------------------------------------------------ */
/* 座位                                                                */
/* ------------------------------------------------------------------ */

function nextSeat() {
  const used = new Set(seatedPlayers().map((p) => p.seat));
  for (let s = 1; s <= cfg().capacity; s++) {
    if (!used.has(s)) return s;
  }
  return 0;
}

// 空出座位后，按进场顺序把「候补」玩家补成正式玩家
function promoteOverflow() {
  const promoted = [];
  let seat = nextSeat();
  if (!seat) return promoted;
  const waiting = allPlayers()
    .filter((p) => p.role === 'overflow')
    .sort((a, b) => a.seq - b.seq);

  for (const p of waiting) {
    if (!seat) break;
    p.role = 'player';
    p.seat = seat;
    p.ready = false;
    promoted.push(p);
    send(p.ws, {
      t: 'login',
      uid: p.uid,
      id: p.id,
      name: p.name,
      role: p.role,
      seat: p.seat,
      color: p.color,
      replaced: false,
    });
    send(p.ws, { t: 'toast', text: `有空位了，你已补位到 ${seat} 号座位` });
    console.log(`[房间] ${p.name}（${p.id}）从候补补位到座位 ${seat}`);
    seat = nextSeat();
  }
  return promoted;
}

function freeColor(exceptId = '') {
  const used = new Set(seatedPlayers().filter((p) => p.id !== exceptId && p.color).map((p) => p.color));
  const free = FACTION_COLORS.find((c) => !used.has(c.hex));
  return free ? free.hex : '';
}

function canonicalColor(raw) {
  const v = String(raw || '').toLowerCase();
  return FACTION_COLORS.find((c) => c.hex.toLowerCase() === v) || null;
}

// 优先沿用自己的历史颜色；被别人占了就重新分配一个空闲色
function preferredColor(acc, exceptId = '') {
  const saved = canonicalColor(acc.color);
  if (saved && !seatedPlayers().some((p) => p.id !== exceptId && p.color === saved.hex)) return saved.hex;
  return freeColor(exceptId);
}

// 倒计时开始时由服务器统一分配颜色：按座位顺序取调色板，一人一色；未准备的人不分配
function assignPlayerColors() {
  const participants = seatedPlayers()
    .filter((p) => p.ready)
    .sort((a, b) => a.seat - b.seat);
  participants.forEach((p, index) => {
    const picked = FACTION_COLORS[index % FACTION_COLORS.length];
    p.color = picked ? picked.hex : '';
    const acc = findAccount(p.token);
    if (acc) acc.color = p.color;
  });
  for (const p of seatedPlayers()) {
    if (!p.ready) p.color = '';
  }
  saveAccounts();
}

/* ------------------------------------------------------------------ */
/* 大厅流程                                                            */
/* ------------------------------------------------------------------ */

function stopCountdownTimer() {
  if (state.countdownTimer) clearInterval(state.countdownTimer);
  state.countdownTimer = null;
}

function stopRoundTimer() {
  if (state.roundTimer) clearTimeout(state.roundTimer);
  state.roundTimer = null;
  state.roundStartedAt = 0;
}

function sendTo(list, msg) {
  const data = JSON.stringify(msg);
  for (const p of list) if (p.ws.readyState === 1) p.ws.send(data);
}

function beginGame() {
  // 兜底：若跳过倒计时直接开局，开局前套用排程规则
  applyPendingRule(currentRoom());
  stopCountdownTimer();
  stopRoundTimer();
  state.phase = 'playing';
  state.countdown = 0;
  state.round += 1;
  state.roundStartedAt = Date.now();
  // 本局玩家 = 开局这一刻「有座位且已准备」的人；候补、没准备的人不参与
  const participants = readyPlayers();
  state.roundPlayers = new Set(participants.map((p) => p.uid));
  // 固化本局玩家快照：之后即使离线/退出，房间仍按这些资料继续存在
  state.roundProfiles.clear();
  state.roundLeft.clear();
  state.roundResult = null;
  state.hegemonySoloPromptUid = '';
  for (const p of participants) {
    state.roundProfiles.set(p.uid, {
      uid: p.uid,
      id: p.id,
      name: p.name,
      seat: p.seat,
      color: p.color || '',
      avatar: p.avatar || '',
      cityId: playerCity(p)?.id || state.cityAssignments.get(p.uid) || '',
      homeCityId: p.homeCityId || state.cityAssignments.get(p.uid) || '',
      cityIds: playerCities(p).map((city) => city.id),
    });
  }
  // 城池在倒计时阶段已随机分配；这里清掉不在本局的人，并给新进局的人补一座
  for (const uid of [...state.cityAssignments.keys()]) {
    if (!state.roundPlayers.has(uid)) state.cityAssignments.delete(uid);
  }
  ensureCityAssignments();
  const map = roomMap();

  // 服务端统一时钟从第 1 天开始；资源按配置初始化，随后整包广播给每位局内玩家
  resetRoundResources();
  startGameClock();
  startMarchTimer();

  // 只给本局玩家推「进入游戏」；没收到这条的人留在大厅等下一局
  sendTo(participants, gameStartPayload());
  broadcastMarchState();
  broadcastResources();
  for (const p of participants) sendSchemeState(p);
  // 对局提示也只发给局内玩家，候补/大厅玩家不收到任何对局指令
  sendTo(participants, {
    t: 'sys',
    text: `第 ${state.round} 局开始：${participants.length} 名玩家进入对局`,
  });
  broadcastLobby();

  // 单局时长按「本局开始时刻」算，后台改了 roundSeconds 也能立刻按新值重排
  scheduleRoundTimer();
  saveRoundSnapshotNow();

  console.log(`[房间] 第 ${state.round} 局开始，玩家 ${participants.length} 人，地图 ${map ? map.name : '无'}`);
}

// 按当前 cfg().roundSeconds 排本局结束定时器；0 = 不限时。改配置后调用即可动态生效
function scheduleRoundTimer() {
  if (state.roundTimer) clearTimeout(state.roundTimer);
  state.roundTimer = null;
  if (state.phase !== 'playing') return;
  // 血战到底：不按单局时长自动结束，房间一直保留到房主/后台解散
  if (cfg().victoryMode === 'blood') return;
  const seconds = cfg().roundSeconds;
  if (seconds <= 0) return;
  const elapsed = state.roundStartedAt ? Date.now() - state.roundStartedAt : 0;
  const remainMs = Math.max(500, seconds * 1000 - elapsed);
  state.roundTimer = setTimeout(() => {
    state.roundTimer = null;
    if (cfg().victoryMode === 'timeout') {
      const rankings = roundRankings();
      const winnerRow = rankings[0] || null;
      const winnerUid = winnerRow
        ? [...state.roundPlayers].find((uid) => {
            const profile = roundProfileOf(uid);
            return profile && profile.id === winnerRow.id;
          })
        : '';
      endRound(
        `本局时间到（${cfg().roundSeconds} 秒），${winnerRow ? `${winnerRow.name} 荣誉最高` : '无人参与'}`,
        winnerUid || '',
      );
      return;
    }
    broadcast({ t: 'sys', text: `本局时间到（${cfg().roundSeconds} 秒），返回大厅` });
    backToLobby();
  }, remainMs);
}

/* ------------------------------------------------------------------ */
/* 对局统一时钟（服务端权威） + 每日系统产出                            */
/* ------------------------------------------------------------------ */

// 本局玩家（roundPlayers 里、当前还在线的人）
function roundPlayerList() {
  return [...state.roundPlayers].map((uid) => state.players.get(uid)).filter(Boolean);
}

function stopDayTimer() {
  if (state.dayTimer) clearInterval(state.dayTimer);
  state.dayTimer = null;
}

// 某位玩家本局已有的建筑列表（只含已完成的建筑，产出按这里算）
function buildingsOf(p) {
  const list = state.roundBuildings.get(p.uid);
  if (Array.isArray(list)) return list;
  if (Array.isArray(p.buildings)) return p.buildings;
  return [];
}

// 某座城自己的建筑；旧数据没有 cityId 时统一视为玩家主城
function buildingsOfCity(p, cityId) {
  const primaryId = playerCity(p)?.id || '';
  return buildingsOf(p).filter((entry) => {
    const ownerCity = entry && entry.cityId ? entry.cityId : primaryId;
    return ownerCity === cityId;
  });
}

// 统一的副城衰减百分比：每多一座副城，所有副城的衰减就在上一档基础上再加一个该百分比。
// 旧房间快照只有逐档数组 cityIncomeDecay，取其第一档作为每档百分比。
function cityDecayPercent() {
  const conf = cfg();
  const value = Number(conf.cityDecayPercent);
  if (Number.isFinite(value)) return Math.max(0, Math.min(100, value));
  const legacy = Array.isArray(conf.cityIncomeDecay) ? Number(conf.cityIncomeDecay[0]) : 0;
  return Number.isFinite(legacy) ? Math.max(0, Math.min(100, legacy)) : 0;
}

// 玩家持有 count 座城（count-1 座副城）时的收益系数：
// 第 1 座副城不衰减（100%）；从第 2 座副城起，所有副城统一按 (副城数 - 1) × 每档百分比衰减。
// 例：每档 10% → 1 座副城 100%，2 座副城都 90%，3 座副城都 80%；副城减少时衰减自动回落。
// 起始城（第 1 座）始终 100%，不参与衰减。
function cityIncomeMultiplierForCount(count) {
  const subCount = Math.max(0, Math.floor(Number(count) || 0) - 1);
  if (subCount <= 1) return 1;
  const percent = cityDecayPercent();
  if (percent <= 0) return 1;
  return Math.max(0, 1 - ((subCount - 1) * percent) / 100);
}

// 某座城的收益系数：主城（玩家城池列表的第 1 座）始终 100%，不受副城收益衰减影响；
// 其余副城统一使用「当前副城数量」对应的同一个衰减。
function cityMultiplierFor(p, city) {
  const cities = playerCities(p);
  if (city && cities.length && city.id === cities[0].id) return 1;
  return cityIncomeMultiplierForCount(cities.length);
}

// 单座城的产出：只按该城自己的已完成建筑计算，并按该城收益系数折算。
// resources 和 game-start 两个资源快照共用，保证切城时产出显示口径一致。
function cityDailyOutputOf(p, city) {
  const multiplier = cityMultiplierFor(p, city);
  const raw = buildingProduction(roomBuildings(), buildingsOfCity(p, city.id));
  return {
    money: Math.floor((Number(raw.money) || 0) * multiplier),
    food: Math.floor((Number(raw.food) || 0) * multiplier),
    troops: Math.floor((Number(raw.troops) || 0) * multiplier),
    stratagem: Math.floor((Number(raw.stratagem) || 0) * multiplier),
  };
}

// 某位玩家正在建造的建筑
function pendingBuildingsOf(p) {
  const list = state.roundBuildQueue.get(p.uid);
  return Array.isArray(list) ? list : [];
}

// 某位玩家当前拥有的建筑总数 = 已完成 + 在建（用于后台/统计展示）
function buildingCountOf(p) {
  return buildingsOf(p).length + pendingBuildingsOf(p).length;
}

// 某座城自己的在建建筑；建造上限按城池分别计算
function pendingBuildingsOfCity(p, cityId) {
  const wanted = String(cityId || '');
  return pendingBuildingsOf(p).filter((entry) => entry && String(entry.cityId || '') === wanted);
}

// 某座城当前拥有的建筑总数 = 该城已完成 + 该城在建
function buildingCountOfCity(p, cityId) {
  return buildingsOfCity(p, cityId).length + pendingBuildingsOfCity(p, cityId).length;
}

function buildingIdOf(entry) {
  return typeof entry === 'string' ? entry : entry && entry.id;
}

// 某位玩家已经拥有（含在建）的指定建筑数量，用于全局统计
function buildingTypeCountOf(p, id) {
  const completed = buildingsOf(p).filter((entry) => buildingIdOf(entry) === id).length;
  const pending = pendingBuildingsOf(p).filter((entry) => entry.id === id).length;
  return completed + pending;
}

// 某座城已经拥有（含在建）的指定建筑数量；单种上限也按城池分别计算
function buildingTypeCountOfCity(p, id, cityId) {
  const wanted = String(cityId || '');
  const completed = buildingsOfCity(p, cityId).filter((entry) => buildingIdOf(entry) === id).length;
  const pending = pendingBuildingsOfCity(p, cityId)
    .filter((entry) => entry && String(entry.cityId || '') === wanted && entry.id === id)
    .length;
  return completed + pending;
}

function clearBuildTimers() {
  for (const timer of state.buildTimers) clearTimeout(timer);
  state.buildTimers.clear();
  state.buildTimerByKey.clear();
}

/** 劫掠：清空某位玩家全部建筑（含在建），并停掉对应建造计时器 */
function razePlayerBuildings(uid) {
  const queue = state.roundBuildQueue.get(uid);
  if (Array.isArray(queue)) {
    for (const entry of queue) {
      const timer = state.buildTimerByKey.get(entry.key);
      if (timer) {
        clearTimeout(timer);
        state.buildTimers.delete(timer);
        state.buildTimerByKey.delete(entry.key);
      }
    }
  }
  // 显式设为空数组（而不是 delete），避免回落到旧字段 p.buildings
  state.roundBuildings.set(uid, []);
  state.roundBuildQueue.set(uid, []);
  const p = state.players.get(uid);
  if (p) p.dailyOutput = dailyProductionOf(p);
}

// 建造完成：从在建队列移入已完成列表，重算当天产出，并广播资源
function completeBuild(uid, key) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(uid)) return;
  const queue = state.roundBuildQueue.get(uid);
  if (!Array.isArray(queue)) return;
  const index = queue.findIndex((entry) => entry.key === key);
  if (index < 0) return;
  state.buildTimerByKey.delete(key);
  const [pending] = queue.splice(index, 1);

  const completed = state.roundBuildings.get(uid);
  if (Array.isArray(completed)) {
    completed.push({
      id: pending.id,
      name: pending.name,
      cityId: pending.cityId || '',
      completedAt: Date.now(),
      // 保存建造时的成本与折损，拆除时和「建造中途取消」使用同一口径
      cost: pending.cost ? { ...pending.cost } : null,
      cancelLoss: pending.cancelLoss,
    });
  }

  const p = state.players.get(uid);
  if (p) {
    // 建造完成后重新计算日产出（已完成建筑才计入产出）
    p.dailyOutput = dailyProductionOf(p);
    const daily = p.dailyOutput || {};
    send(p.ws, {
      t: 'build-complete',
      building: { id: pending.id, name: pending.name },
      text: `${pending.name}建造完成，日产出已重新计算`,
      daily: { money: daily.money, food: daily.food, troops: daily.troops, stratagem: daily.stratagem },
    });
  }
  broadcastResources();
  saveRoundSnapshotNow();
  console.log(`[建造] ${p ? p.name : uid} 的 ${pending.name} 建造完成`);
}

function scheduleBuildCompletion(uid, pending) {
  const delay = Math.max(0, pending.finishAt - Date.now());
  const timer = setTimeout(() => {
    state.buildTimers.delete(timer);
    state.buildTimerByKey.delete(pending.key);
    completeBuild(uid, pending.key);
  }, delay);
  state.buildTimers.add(timer);
  state.buildTimerByKey.set(pending.key, timer);
}

function refundSummary(refund) {
  const parts = RESOURCE_KINDS.filter((kind) => Number(refund[kind.key]) > 0).map(
    (kind) => `${kind.name} ${refund[kind.key]}`,
  );
  return parts.length ? parts.join(' · ') : '无';
}

// 取消建造：停掉对应定时器、从在建队列移除，按建筑配置的取消折损返还资源
function cancelBuild(p, key) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: '不在本局对局中，不能取消建造' });
  }
  const queue = state.roundBuildQueue.get(p.uid);
  if (!Array.isArray(queue)) return send(p.ws, { t: 'toast', text: '施工列表里没有这座建筑' });
  const index = queue.findIndex((entry) => entry.key === key);
  if (index < 0) return send(p.ws, { t: 'toast', text: '这座建筑已经完工或不存在' });
  const [pending] = queue.splice(index, 1);

  const timer = state.buildTimerByKey.get(key);
  if (timer) {
    clearTimeout(timer);
    state.buildTimers.delete(timer);
    state.buildTimerByKey.delete(key);
  }

  const def = roomBuildings().find((b) => b && b.id === pending.id);
  const loss = Math.min(100, Math.max(0, Number(pending.cancelLoss ?? (def && def.cancelLoss)) || 0));
  const cost = pending.cost || {
    money: Math.max(0, Number(def && def.costMoney) || 0),
    food: Math.max(0, Number(def && def.costFood) || 0),
    troops: Math.max(0, Number(def && def.costTroops) || 0),
    honor: Math.max(0, Number(def && def.costHonor) || 0),
  };
  const res = resourcesOf(p);
  const refund = {};
  for (const kind of RESOURCE_KINDS) {
    const back = Math.floor((Math.max(0, Number(cost[kind.key]) || 0) * (100 - loss)) / 100);
    refund[kind.key] = back;
    res[kind.key] = (Number(res[kind.key]) || 0) + back;
  }

  p.dailyOutput = dailyProductionOf(p);
  broadcastResources();
  send(p.ws, {
    t: 'build-cancelled',
    key,
    building: { id: pending.id, name: pending.name },
    refund,
    loss,
    text: `已取消${pending.name}建造，返还 ${refundSummary(refund)}${
      loss > 0 ? `（折损 ${loss}%）` : ''
    }`,
  });
  console.log(
    `[建造] ${p.name} 取消 ${pending.name}，折损 ${loss}% ，返还 ${refundSummary(refund)}`,
  );
}

// 拆除已建成建筑：只移除这一座实例（同类建筑的其他实例保留），
// 返还口径与建造中途取消一致：建造时成本 ×（100 - 折损）/ 100。
function demolishBuilding(p, buildingId, cityId = '') {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: '不在本局对局中，不能拆除建筑' });
  }
  const list = buildingsOf(p);
  if (!Array.isArray(list) || list.length === 0) {
    return send(p.ws, { t: 'toast', text: '你还没有已建成的建筑' });
  }
  // 同名建筑可能分布在多座城：优先按客户端选中的城池定位，避免拆错城
  const targetCityId = String(cityId || '');
  const primaryCityId = playerCity(p)?.id || '';
  const index = list.findIndex(
    (entry) =>
      buildingIdOf(entry) === buildingId &&
      (!targetCityId || (entry.cityId || primaryCityId) === targetCityId),
  );
  if (index < 0) return send(p.ws, { t: 'toast', text: '找不到这座建筑' });
  const [removed] = list.splice(index, 1);
  const def = roomBuildings().find((b) => b && b.id === buildingIdOf(removed));
  const loss = Math.min(
    100,
    Math.max(0, Number(removed.cancelLoss ?? (def && def.cancelLoss)) || 0),
  );
  const cost = removed.cost || {
    money: Math.max(0, Number(def && def.costMoney) || 0),
    food: Math.max(0, Number(def && def.costFood) || 0),
    troops: Math.max(0, Number(def && def.costTroops) || 0),
    honor: Math.max(0, Number(def && def.costHonor) || 0),
  };
  const res = resourcesOf(p);
  const refund = {};
  for (const kind of RESOURCE_KINDS) {
    const back = Math.floor((Math.max(0, Number(cost[kind.key]) || 0) * (100 - loss)) / 100);
    refund[kind.key] = back;
    res[kind.key] = (Number(res[kind.key]) || 0) + back;
  }

  p.dailyOutput = dailyProductionOf(p);
  broadcastResources();
  send(p.ws, {
    t: 'building-demolished',
    building: { id: buildingIdOf(removed), name: removed.name || (def && def.name) || '建筑' },
    refund,
    loss,
    text: `已拆除${removed.name || (def && def.name) || '建筑'}，返还 ${refundSummary(refund)}${
      loss > 0 ? `（折损 ${loss}%）` : ''
    }`,
  });
  send(p.ws, {
    t: 'toast',
    text: `已拆除${removed.name || (def && def.name) || '建筑'}，返还 ${refundSummary(refund)}${
      loss > 0 ? `（折损 ${loss}%）` : ''
    }`,
  });
  console.log(
    `[建造] ${p.name} 拆除 ${removed.name || buildingId}，折损 ${loss}% ，返还 ${refundSummary(refund)}`,
  );
}

// 玩家发起建造：服务端做权威校验，扣资源、入在建队列、开始计时；完成后重算产出
function startBuild(p, buildingId, cityId) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: '不在本局对局中，不能建造' });
  }
  const def = roomBuildings().find((b) => b && b.enabled && b.id === buildingId);
  if (!def) return send(p.ws, { t: 'toast', text: '没有这个建筑' });
  const targetCityId = String(cityId || '');
  const city = targetCityId
    ? playerCities(p).find((item) => item.id === targetCityId)
    : playerCity(p);
  if (!city) return send(p.ws, { t: 'toast', text: '你还没有这座城池，不能建造' });

  const limit = cfg().buildingLimit;
  if (limit > 0 && buildingCountOfCity(p, city.id) >= limit) {
    return send(p.ws, { t: 'toast', text: `「${city.name || '本城'}」建筑数量已达上限（${limit} 座）` });
  }
  const maxBuilds = cfg().maxConcurrentBuilds;
  if (maxBuilds > 0 && pendingBuildingsOf(p).length >= maxBuilds) {
    return send(p.ws, { t: 'toast', text: `施工量已满（最多同时施工 ${maxBuilds} 座）` });
  }
  if (def.maxCount > 0 && buildingTypeCountOfCity(p, def.id, city.id) >= def.maxCount) {
    return send(p.ws, { t: 'toast', text: `「${city.name || '本城'}」的${def.name}已达单种建造上限（${def.maxCount} 座）` });
  }

  const cost = {
    money: Math.max(0, Number(def.costMoney) || 0),
    food: Math.max(0, Number(def.costFood) || 0),
    troops: Math.max(0, Number(def.costTroops) || 0),
    honor: Math.max(0, Number(def.costHonor) || 0),
  };
  const res = resourcesOf(p);
  for (const kind of RESOURCE_KINDS) {
    const key = kind.key;
    if ((Number(res[key]) || 0) < cost[key]) {
      return send(p.ws, { t: 'toast', text: `资源不足：建造${def.name}需要 ${cost[key]} ${kind.name}` });
    }
  }
  for (const kind of RESOURCE_KINDS) {
    const key = kind.key;
    res[key] = (Number(res[key]) || 0) - cost[key];
  }

  const now = Date.now();
  const pending = {
    key: `b${state.nextBuildKey++}`,
    id: def.id,
    name: def.name,
    cityId: city.id,
    startedAt: now,
    finishAt: now + Math.max(0, Number(def.buildSeconds) || 0) * 1000,
    // 记录建造时的消耗与折损，避免中途改配置后取消退款口径变化
    cost: { ...cost },
    cancelLoss: Math.min(100, Math.max(0, Number(def.cancelLoss) || 0)),
  };
  let queue = state.roundBuildQueue.get(p.uid);
  if (!Array.isArray(queue)) {
    queue = [];
    state.roundBuildQueue.set(p.uid, queue);
  }
  queue.push(pending);
  p.dailyOutput = dailyProductionOf(p);
  scheduleBuildCompletion(p.uid, pending);
  broadcastResources();
  send(p.ws, {
    t: 'build-started',
    building: { id: def.id, name: def.name, startedAt: pending.startedAt, finishAt: pending.finishAt },
    text: `${def.name}开始建造`,
  });
  console.log(`[建造] ${p.name} 开始建造 ${def.name}（${def.buildSeconds} 秒）`);
}

// 某位玩家当天的最终产出：按每座城自己的建筑分别算产出，再按该城收益系数折算；
// 钱粮取「折算后建筑产出」与后台「每日最低系统产出」的较大者，兵只来自建筑。
function dailyProductionOf(p) {
  const built = { money: 0, food: 0, troops: 0, stratagem: 0 };
  const cities = playerCities(p);
  if (cities.length) {
    cities.forEach((city) => {
      const raw = buildingProduction(roomBuildings(), buildingsOfCity(p, city.id));
      const multiplier = cityMultiplierFor(p, city);
      for (const key of Object.keys(built)) {
        built[key] += (Number(raw[key]) || 0) * multiplier;
      }
    });
  } else {
    const raw = buildingProduction(roomBuildings(), buildingsOf(p));
    for (const key of Object.keys(built)) built[key] = raw[key];
  }
  const floorMoney = Math.max(0, Number(cfg().minDailyMoney) || 0);
  const floorFood = Math.max(0, Number(cfg().minDailyFood) || 0);
  return {
    money: Math.max(Math.floor(built.money), floorMoney),
    food: Math.max(Math.floor(built.food), floorFood),
    troops: Math.floor(built.troops),
    stratagem: Math.floor(built.stratagem),
  };
}

/**
 * 每日产出入账：每座城按自己的建筑产出进入该城库存；
 * 钱粮不足后台保底时，差额补到主城；兵只来自建筑。
 */
function creditCityDailyProduction(p) {
  const cities = playerCities(p);
  const totals = { money: 0, food: 0, troops: 0, stratagem: 0 };
  cities.forEach((city) => {
    const out = cityDailyOutputOf(p, city);
    const stock = cityStockOf(city.id);
    stock.money = Math.max(0, Math.floor(Number(stock.money) || 0)) + Math.max(0, Math.floor(Number(out.money) || 0));
    stock.food = Math.max(0, Math.floor(Number(stock.food) || 0)) + Math.max(0, Math.floor(Number(out.food) || 0));
    stock.troops = Math.max(0, Math.floor(Number(stock.troops) || 0)) + Math.max(0, Math.floor(Number(out.troops) || 0));
    totals.money += Math.max(0, Math.floor(Number(out.money) || 0));
    totals.food += Math.max(0, Math.floor(Number(out.food) || 0));
    totals.troops += Math.max(0, Math.floor(Number(out.troops) || 0));
    totals.stratagem += Math.max(0, Math.floor(Number(out.stratagem) || 0));
  });
  const floorMoney = Math.max(0, Number(cfg().minDailyMoney) || 0);
  const floorFood = Math.max(0, Number(cfg().minDailyFood) || 0);
  const shortMoney = Math.max(0, floorMoney - totals.money);
  const shortFood = Math.max(0, floorFood - totals.food);
  if (cities.length && (shortMoney > 0 || shortFood > 0)) {
    const primary = cityStockOf(cities[0].id);
    primary.money = Math.max(0, Math.floor(Number(primary.money) || 0)) + shortMoney;
    primary.food = Math.max(0, Math.floor(Number(primary.food) || 0)) + shortFood;
  }
  const daily = {
    money: Math.max(totals.money, floorMoney),
    food: Math.max(totals.food, floorFood),
    troops: totals.troops,
    stratagem: totals.stratagem,
  };
  p.dailyOutput = daily;
  return daily;
}

// 每日总产出：自己所有城池建筑产出 + 每日保底 + 名下附庸按税率上缴的钱粮
function totalDailyOutputOf(p) {
  const own = dailyProductionOf(p);
  let taxMoney = 0;
  let taxFood = 0;
  for (const [vassalUid, info] of state.vassalInfo) {
    if (Number(info.lordUid) !== Number(p.uid)) continue;
    const vassal = participantObject(vassalUid);
    if (!vassal) continue;
    const out = dailyProductionOf(vassal);
    const rates = vassalTaxOf(info);
    taxMoney += Math.floor((Number(out.money) || 0) * rates.money / 100);
    taxFood += Math.floor((Number(out.food) || 0) * rates.food / 100);
  }
  return {
    money: Math.max(0, Math.floor(own.money + taxMoney)),
    food: Math.max(0, Math.floor(own.food + taxFood)),
  };
}

// 开局时给每位本局玩家按配置初始化资源（之后的产出都在这个账本上累加）
function resetRoundResources() {
  clearSchemeRuntime();
  state.roundResources.clear();
  state.cityResources.clear();
  state.roundHonor.clear();
  state.neutralCities.clear();
  state.shopPurchases.clear();
  state.roundBuildings.clear();
  state.roundBuildQueue.clear();
  state.marches.clear();
  state.battles.clear();
  state.vassalInfo.clear();
  state.vassals.clear();
  state.vassalOffers.clear();
  state.vassalRequests.clear();
  state.vassalOrders.clear();
  state.roundDeprived.clear();
  state.tradeOffers.clear();
  state.shopPurchases.clear(); // 每位玩家的商店购买计数按局清零
  state.recruitCooldowns.clear(); // 招兵冷却按局清零
  state.transportCooldowns.clear(); // 运输冷却按局清零
  stopMarchTimer();
  clearBuildTimers();
  for (const p of roundPlayerList()) {
    const city = playerCity(p);
    const profile = city ? cityLevelProfile(cityLevelOf(city)) : null;
    const seededBuildings = profile
      ? expandLevelBuildings(profile).map((entry) => ({ ...entry, cityId: city ? city.id : '' }))
      : [];
    const startStock = {
      money: Math.max(0, Math.floor(Number(cfg().startMoney) || 0)),
      food: Math.max(0, Math.floor(Number(cfg().startFood) || 0)),
      troops: profile ? Math.max(0, Number(profile.troops) || 0) : Math.max(0, Number(cfg().startTroops) || 0),
    };
    // 开局时每位玩家只有主城；初始钱粮兵全部放在主城，之后由每城产出/运输/战利品分别记账。
    if (city) {
      state.cityResources.set(city.id, startStock);
    }
    state.roundHonor.set(p.uid, Math.max(0, Number(cfg().startHonor) || 0));
    state.roundResources.set(p.uid, createPlayerResourceView(p.uid));
    state.roundBuildings.set(p.uid, seededBuildings);
    state.roundBuildQueue.set(p.uid, []);
    p.dailyOutput = dailyProductionOf(p); // 当天产出（建筑来自城池等级初始化）
    if (city && profile) {
      console.log(
        `[城池等级] ${p.name} 分配到 ${city.name}（${profile.level}级）：兵 ${profile.troops}，建筑 ${seededBuildings.length} 座`,
      );
    }
  }
  initializeCityLevels();
}

// 取某位局内玩家的当前资源（账本里没有就退回开局配置）
function resourcesOf(p) {
  if (!p) return { money: 0, food: 0, troops: 0, honor: 0 };
  return ensureRoundResources(p.uid);
}

// 对局玩家的资源快照（整包发给每位局内玩家）
function resourcesPayload() {
  return {
    t: 'resources',
    round: state.round,
    day: state.day,
    dayStartedAt: state.dayStartedAt,
    daySeconds: cfg().daySeconds,
    serverNow: Date.now(),
    tradeKinds: { ...cfg().tradeKinds },
    // 中立城建筑清单（放火需要按目标城选择具体建筑）
    neutralCities: neutralCitiesPayload(),
    players: roundParticipantList().map((p) => {
      const daily = p.dailyOutput || dailyProductionOf(p);
      const factionBadge = effectiveFactionBadgeOf(p.uid);
      const primaryCityId = playerCity(p)?.id || '';
      const completed = buildingsOf(p).map((entry) => ({
        id: buildingIdOf(entry) || '',
        name: (buildingIdOf(entry) && (roomBuildings().find((b) => b.id === buildingIdOf(entry)) || {}).name) || '',
        cityId: entry && entry.cityId ? entry.cityId : primaryCityId,
      }));
      const pending = pendingBuildingsOf(p).map((entry) => ({
        key: entry.key,
        id: entry.id,
        name: entry.name,
        cityId: entry.cityId || primaryCityId,
        startedAt: entry.startedAt,
        finishAt: entry.finishAt,
        cancelLoss: entry.cancelLoss,
      }));
      return {
        id: p.id,
        name: p.name,
        color: p.color || '',
        avatar: p.avatar || '',
        badge: factionBadge.glyph,
        badgeColor: factionBadge.color,
        badgeKey: factionBadge.key,
        factionName: factionRootNameOf(p.uid),
        // 己方势力根 uid：客户端据此聚合“同势力所有城池”，用于运输目的地
        factionRootId: factionRootUid(p.uid),
        online: state.players.has(p.uid),
        deprived: state.roundDeprived.has(p.uid),
        resources: { ...resourcesOf(p), premium: premiumOfUid(p.uid) },
        // 当前拥有的城池：城池面板按数组渲染；数组顺序即城序（起始城在第 1 位）
        cities: playerCities(p).map((c, index) => ({
          id: c.id,
          name: c.name,
          color: c.color,
          level: c.level,
          x: c.x,
          y: c.y,
          isMain: index === 0,
          buildingCount: buildingsOfCity(p, c.id).length,
          incomeMultiplier: cityMultiplierFor(p, c),
          // 该城自己的钱粮兵库存（运输按此扣减/增加）
          resources: cityStockRow(c.id),
          // 该城招兵冷却结束的游戏内天数（0 = 不在冷却），客户端按它显示剩余天数
          recruitCooldownUntilDay: recruitCooldownUntilDayOf(c.id),
          // 该城作为运输源城时的冷却结束天数（0 = 不在冷却）
          transportCooldownUntilDay: transportCooldownUntilDayOf(c.id),
          // 该城自己的产出（已按收益系数折算），供城池详情在切换城池时同步
          daily: cityDailyOutputOf(p, c),
        })),
        // 当天产出（钱/粮/兵/计谋），面板「产出数量」按它显示
        daily: { money: daily.money, food: daily.food, troops: daily.troops, stratagem: daily.stratagem },
        // 每日总产出：所有城池建筑 + 每日保底 + 名下附庸税款，操作区右侧展示
        totalDaily: totalDailyOutputOf(p),
        // 本局商店已购数量（商品 id -> 已购数）：客户端按它算「购买上限」剩余
        shopPurchased: { ...(state.shopPurchases.get(p.uid) || {}) },
        // 建筑数量 = 已完成 + 在建；同时带两份明细，供「我的 / 建造」面板显示
        buildingCount: buildingCountOf(p),
        buildings: { completed, pending },
      };
    }),
  };
}

function broadcastResources() {
  sendTo(roundPlayerList(), resourcesPayload());
}

/** 玩家自己的出征部队（只下发给本人） */
function marchRow(march) {
  const startAt = Number(march.startAt) || 0;
  const arriveAt = Number(march.arriveAt) || 0;
  return {
    id: march.id,
    uid: march.uid,
    playerId: march.playerId || '',
    playerName: march.playerName || '',
    color: march.color || '#e8b45a',
    role: march.role || 'attack',
    status: march.status || 'marching',
    targetCityId: march.targetCityId || '',
    targetCityName: march.targetCityName || '未知城池',
    target: march.target || null,
    home: march.home || null,
    homeCityName: march.homeCityName || '',
    from: march.from || null,
    path: Array.isArray(march.path) ? march.path : [],
    // 完整历史路线：中途交战/变更目标后仍保留已经走过的路段
    trail: Array.isArray(march.trail) ? march.trail : [],
    returnPath: Array.isArray(march.returnPath) ? march.returnPath : [],
    speedMs: Number(march.speedMs) || 0,
    startAt,
    arriveAt,
    travelMs: Math.max(0, arriveAt - startAt),
    troops: Math.max(0, Number(march.troops) || 0),
    initialTroops: Math.max(0, Number(march.initialTroops ?? march.troops) || 0),
    recallUsed: march.recallUsed === true,
    recalledAt: Number(march.recalledAt) || 0,
    battleId: march.battleId || '',
    supportSide: march.supportSide || '',
    // 追击关系：chaseTargetId 是被追击部队；chasedBy 是正在追它的部队 id 列表
    chaseTargetId: march.chaseTargetId || '',
    chaseTargetPlayerName: march.chaseTargetPlayerName || '',
    chasedBy: Array.isArray(march.chasedBy) ? march.chasedBy : [],
  };
}

function battleRow(battle) {
  return {
    id: battle.id,
    cityId: battle.cityId || '',
    cityName: battle.cityName || '未知城池',
    target: battle.target || null,
    attacker: battle.attacker || null,
    defender: battle.defender || null,
    attackerMarchId: battle.attackerMarchId || '',
    defenderMarchId: battle.defenderMarchId || '',
    field: battle.field === true,
    encounter: battle.encounter === true,
    attackerTroops: Math.max(0, Number(battle.attackerTroops) || 0),
    defenderTroops: Math.max(0, Number(battle.defenderTroops) || 0),
    initialAttacker: Math.max(0, Number(battle.initialAttacker) || 0),
    initialDefender: Math.max(0, Number(battle.initialDefender) || 0),
    startedAt: Number(battle.startedAt) || 0,
    durationMs: Number(battle.durationMs) || 0,
    supportMarchIds: Array.isArray(battle.supportMarchIds) ? battle.supportMarchIds : [],
  };
}

function marchesPayload(uid) {
  return {
    t: 'marches',
    marches: [...state.marches.values()]
      .filter((m) => m.uid !== null && m.uid !== undefined && String(m.uid) === String(uid))
      .map((m) => ({ ...marchRow(m), isOwn: true })),
  };
}

/**
 * 所有玩家可见的行军路线与交战快照。
 * 传入 viewerUid 时给每支行军带上「是否本人」的权威标记，客户端不再依赖
 * 公开玩家 ID 自行推断归属；非核心格驻扎/交战中/返程中的部队同样包含在内。
 */
function marchStatePayload(viewerUid = null) {
  const own = viewerUid === null || viewerUid === undefined ? null : String(viewerUid);
  return {
    t: 'march-state',
    serverNow: Date.now(),
    marches: [...state.marches.values()].map((m) => ({
      ...marchRow(m),
      isOwn: own !== null && String(m.uid) === own,
    })),
    battles: [...state.battles.values()].map(battleRow),
  };
}

function sendMarches(uid) {
  const player = state.players.get(uid);
  if (player) send(player.ws, marchesPayload(uid));
}

function broadcastMarchState() {
  for (const p of roundPlayerList()) {
    send(p.ws, marchStatePayload(p.uid));
    send(p.ws, marchesPayload(p.uid));
  }
}

function stopMarchTimer() {
  if (state.marchTimer) clearInterval(state.marchTimer);
  state.marchTimer = null;
}

function startMarchTimer() {
  stopMarchTimer();
  state.marchTimer = setInterval(tickMarchEngine, 1000);
}

/* ------------------------ 六边形最短路径 ------------------------ */

function hexNeighbors(x, y, width, height) {
  const even = y % 2 === 0;
  const dirs = even
    ? [[1, 0], [-1, 0], [0, -1], [-1, -1], [0, 1], [-1, 1]]
    : [[1, 0], [-1, 0], [0, -1], [1, -1], [0, 1], [1, 1]];
  const out = [];
  for (const [dx, dy] of dirs) {
    const nx = x + dx;
    const ny = y + dy;
    if (nx >= 0 && ny >= 0 && nx < width && ny < height) out.push({ x: nx, y: ny });
  }
  return out;
}

/**
 * 两座城的领地是否接壤：遍历 A 城所有格子，只要有一个六边形邻居属于 B 城就算接壤。
 * 地图 grid 用 CITY_TILE_CHARS 的字符表示城池归属，城市数组下标与字符下标一致。
 */
function citiesAdjacent(map, cityA, cityB) {
  if (!map || !cityA || !cityB || cityA.id === cityB.id) return false;
  const indexA = map.cities.findIndex((c) => c && c.id === cityA.id);
  const indexB = map.cities.findIndex((c) => c && c.id === cityB.id);
  if (indexA < 0 || indexB < 0) return false;
  const charA = cityChar(indexA);
  const charB = cityChar(indexB);
  if (!charA || !charB) return false;
  const { width, height, grid } = map;
  for (let y = 0; y < height; y += 1) {
    const row = grid[y];
    if (!row) continue;
    for (let x = 0; x < width; x += 1) {
      if (row[x] !== charA) continue;
      for (const n of hexNeighbors(x, y, width, height)) {
        const nRow = grid[n.y];
        if (nRow && nRow[n.x] === charB) return true;
      }
    }
  }
  return false;
}

/** BFS 最短路径：只允许经过有城池归属的格子，无城池空格不能成为行军路径；返回含起点和终点的坐标数组 */
function shortestPath(map, start, goal) {  if (!map || !start || !goal) return null;
  const { width, height } = map;
  if (start.x < 0 || start.y < 0 || goal.x < 0 || goal.y < 0) return null;
  if (start.x >= width || goal.x >= width || start.y >= height || goal.y >= height) return null;
  if (cityIndexAt(map, start.x, start.y) < 0 || cityIndexAt(map, goal.x, goal.y) < 0) return null;

  const total = width * height;
  const from = new Int32Array(total).fill(-1);
  const sIdx = start.y * width + start.x;
  const gIdx = goal.y * width + goal.x;
  if (sIdx === gIdx) return [{ x: start.x, y: start.y }];

  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  queue[tail++] = sIdx;
  from[sIdx] = sIdx;

  while (head < tail) {
    const cur = queue[head++];
    const cx = cur % width;
    const cy = Math.floor(cur / width);
    if (cur === gIdx) break;
    for (const n of hexNeighbors(cx, cy, width, height)) {
      if (cityIndexAt(map, n.x, n.y) < 0) continue;
      const nIdx = n.y * width + n.x;
      if (from[nIdx] !== -1) continue;
      from[nIdx] = cur;
      queue[tail++] = nIdx;
    }
  }

  if (from[gIdx] === -1) return null;
  const path = [];
  let cur = gIdx;
  while (cur !== sIdx) {
    path.push({ x: cur % width, y: Math.floor(cur / width) });
    cur = from[cur];
    if (cur === -1) return null;
  }
  path.push({ x: start.x, y: start.y });
  return path.reverse();
}

function cityIndexAt(map, x, y) {
  if (!map || !Array.isArray(map.grid)) return -1;
  const row = map.grid[y];
  if (!row) return -1;
  return CITY_TILE_CHARS.indexOf(row[x] || EMPTY_TILE);
}

function cityOwnerOf(cityId) {
  if (!cityId) return null;
  const uid = state.cityOwners.get(cityId);
  if (!uid) return null;
  return roundPlayerList().find((p) => p.uid === uid) || participantObject(uid);
}

function cityCore(map, city) {
  if (!city) return null;
  if (Number.isInteger(city.x) && Number.isInteger(city.y)) return { x: city.x, y: city.y };
  for (let y = 0; y < map.height; y++) {
    const row = map.grid[y] || '';
    for (let x = 0; x < map.width; x++) {
      if (row[x] === cityChar(map.cities.findIndex((c) => c.id === city.id))) return { x, y };
    }
  }
  return null;
}

/* ------------------------ 追击：位置与距离 ------------------------ */

// 追击部队明显快于普通行军（约 4 倍），才能在目标换格子重算路线的情况下仍逐步缩短距离
const CHASE_SPEED_FACTOR = 0.25;
// 同一格或相邻格即视为「追上」（贴到目标所在格交战）
const CHASE_CONTACT_DISTANCE = 1;

function pathOfMarch(march) {
  if (march.status === 'returning') {
    if (Array.isArray(march.returnPath) && march.returnPath.length) return march.returnPath;
    return Array.isArray(march.path) ? [...march.path].reverse() : [];
  }
  return Array.isArray(march.path) ? march.path : [];
}

/** 按服务器时间推算部队当前所在格子（与客户端绘制用的进度算法一致） */
function marchCellAt(march, now) {
  const path = pathOfMarch(march);
  if (!path.length) return march.from || null;
  if (path.length === 1) return path[0];
  const startAt = Number(march.startAt) || 0;
  const arriveAt = Number(march.arriveAt) || startAt;
  const steps = path.length - 1;
  const progress = Math.max(0, Math.min(1, (now - startAt) / Math.max(1, arriveAt - startAt)));
  const index = Math.min(steps, Math.max(0, Math.floor(progress * steps)));
  return path[index] || path[0];
}

function hexDistance(a, b) {
  if (!a || !b) return Infinity;
  const aq = a.x - (a.y - (a.y & 1)) / 2;
  const ar = a.y;
  const as = -aq - ar;
  const bq = b.x - (b.y - (b.y & 1)) / 2;
  const br = b.y;
  const bs = -bq - br;
  return Math.max(Math.abs(aq - bq), Math.abs(ar - br), Math.abs(as - bs));
}

/* ------------------------ 资源 / 部队 ------------------------ */


/** 玩家城池内当前可再次派出的兵力，不包含已在行军/驻扎的部队 */
function cityTroopsOfPlayer(uid) {
  return playerCityStockTotal(uid, 'troops');
}

function addTroopsToPlayer(uid, amount) {
  const delta = Math.round(Number(amount) || 0);
  if (!delta) return;
  // 直接调整城池库存；玩家总兵力另会汇总行军/驻军，避免通过资源视图重复计算。
  applyCityStockDelta(uid, 'troops', delta);
}

function setDefenderTroops(uid, amount) {
  const value = Math.max(0, Math.round(Number(amount) || 0));
  setPlayerCityStockTotal(uid, 'troops', value);
}

/** 运输资源的资源键与中文名 */
const TRANSPORT_KINDS = {
  money: '钱',
  food: '粮',
  troops: '兵',
};

/**
 * 城池之间运输钱 / 粮 / 兵。
 * 源城必须是当前玩家自己的城；目的地必须是同一势力（自己 / 宗主链 / 附庸树）的城。
 * 运达是即时结算：扣源城库存、加目的城库存，并刷新双方玩家的总资源视图。
 */
function transportResourceOrder(p, msg) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return send(p.ws, { t: 'transport-result', ok: false, text: '当前不在对局中' });
  }
  const kind = String(msg.kind || msg.resource || '');
  if (!TRANSPORT_KINDS[kind]) {
    return send(p.ws, { t: 'transport-result', ok: false, text: '只能运输钱、粮、兵' });
  }
  const sourceCityId = String(msg.sourceCityId || msg.fromCityId || '');
  const targetCityId = String(msg.targetCityId || msg.toCityId || '');
  if (!sourceCityId || !targetCityId) {
    return send(p.ws, { t: 'transport-result', ok: false, text: '请选择源城和目的地' });
  }
  if (sourceCityId === targetCityId) {
    return send(p.ws, { t: 'transport-result', ok: false, text: '目的地不能是当前查看的城池' });
  }
  const sourceCity = playerCities(p).find((city) => city.id === sourceCityId);
  if (!sourceCity) {
    return send(p.ws, { t: 'transport-result', ok: false, text: '源城不是你的城池' });
  }
  // 运输冷却按源城、按游戏内天数：同一座城两次运输之间至少间隔 transportCooldownDays
  const cooldownDays = Math.max(
    0,
    Math.round(Number(cfg().transportCooldownDays ?? DEFAULT_CONFIG.transportCooldownDays) || 0),
  );
  const coolingUntilDay = transportCooldownUntilDayOf(sourceCity.id);
  if (cooldownDays > 0 && coolingUntilDay > 0) {
    const remain = Math.max(1, coolingUntilDay - state.day);
    return send(p.ws, {
      t: 'transport-result',
      ok: false,
      kind,
      sourceCityId: sourceCity.id,
      cooldownUntilDay: coolingUntilDay,
      cooldownDays,
      text: `「${sourceCity.name || '源城'}」运输冷却中，还需 ${remain} 天`,
    });
  }
  const targetCity = mapCities().find((city) => city && city.id === targetCityId);
  if (!targetCity) {
    return send(p.ws, { t: 'transport-result', ok: false, text: '目的地城池不存在' });
  }
  const targetOwner = cityOwnerOf(targetCity.id);
  if (!targetOwner) {
    return send(p.ws, { t: 'transport-result', ok: false, text: '目的地不是己方势力城池' });
  }
  if (factionRootUid(targetOwner.uid) !== factionRootUid(p.uid)) {
    return send(p.ws, { t: 'transport-result', ok: false, text: '只能运输到己方势力的城池' });
  }
  const amount = Math.floor(Number(msg.amount));
  if (!Number.isFinite(amount) || amount < 1) {
    return send(p.ws, { t: 'transport-result', ok: false, text: '运输数量至少为 1' });
  }
  const sourceStock = cityStockOf(sourceCity.id);
  const available = Math.max(0, Math.floor(Number(sourceStock[kind]) || 0));
  if (available < amount) {
    return send(p.ws, {
      t: 'transport-result',
      ok: false,
      text: `${sourceCity.name || '源城'}的${TRANSPORT_KINDS[kind]}不足：当前 ${available}`,
    });
  }
  addCityStock(sourceCity.id, kind, -amount);
  addCityStock(targetCity.id, kind, amount);
  // 成功运输后记下源城的运输冷却（按游戏内天数）
  const cooldownUntilDay = cooldownDays > 0 ? state.day + cooldownDays : 0;
  if (cooldownUntilDay > 0) state.transportCooldowns.set(sourceCity.id, cooldownUntilDay);
  else state.transportCooldowns.delete(sourceCity.id);
  syncPlayerResources(p.uid);
  syncPlayerResources(targetOwner.uid);
  broadcastResources();
  const text = `已从「${sourceCity.name || '源城'}」运输${TRANSPORT_KINDS[kind]} ${amount} 到「${targetCity.name || '目的地'}」`;
  send(p.ws, {
    t: 'transport-result',
    ok: true,
    kind,
    amount,
    sourceCityId: sourceCity.id,
    sourceCityName: sourceCity.name || '',
    targetCityId: targetCity.id,
    targetCityName: targetCity.name || '',
    cooldownDays,
    cooldownUntilDay,
    text,
  });
  const targetOnline = state.players.get(targetOwner.uid);
  if (targetOnline && targetOwner.uid !== p.uid) {
    send(targetOnline.ws, { t: 'toast', text: `${p.name} 从「${sourceCity.name || '源城'}」向你运输${TRANSPORT_KINDS[kind]} ${amount}` });
  }
}

/**
 * 城池面板招兵：按「单位价格 + 单位数量」结算，count = 招几份
 * → 扣 count×单位价格 的该货币，得 count×单位数量 的兵。
 * 开放 / 结算货币 / 单位价格 / 单位数量 / 冷却都来自本局游戏规则（cfg()），不再是商店商品；
 * 招到的兵**直接进入这座城自己的库存账本**（不落到主城，也不进玩家总账虚拟值）；
 * 用钱 / 粮 / 兵结算时从同一座城的库存里扣，氪金仍走账号余额。
 */
function recruitTroopsOrder(p, msg) {
  const cityId = String(msg.cityId || '');
  const fail = (text, extra = null) => {
    send(p.ws, { t: 'toast', text });
    send(p.ws, { t: 'recruit-result', ok: false, cityId, text, ...(extra || {}) });
  };
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return fail('只能在对局中招兵');
  }
  const city = playerCities(p).find((item) => item && item.id === cityId);
  if (!city) return fail('只能在本方城池招兵');

  // 招兵配置在「游戏规则」里（不是商店商品）：开放、结算货币、单位价格、单位数量
  const rules = cfg();
  if (rules.recruitEnabled === false) return fail('本局招兵暂未开放');

  // 冷却按城、按游戏内天数计算：同一座城两次招兵之间至少间隔 cooldownDays（后台「游戏规则」里配）
  const cooldownDays = Math.max(
    0,
    Math.round(Number(cfg().recruitCooldownDays ?? DEFAULT_CONFIG.recruitCooldownDays) || 0),
  );
  const coolingUntilDay = recruitCooldownUntilDayOf(city.id);
  if (cooldownDays > 0 && coolingUntilDay > 0) {
    const remain = Math.max(1, coolingUntilDay - state.day);
    return fail(`「${city.name || '本城'}」招兵冷却中，还需 ${remain} 天`, {
      cooldownUntilDay: coolingUntilDay,
      cooldownDays,
    });
  }

  const count = Math.round(Number(msg.qty));
  if (!Number.isFinite(count) || count < 1) return fail('请填写有效的招兵份数');

  const price = Math.max(1, Math.round(Number(rules.recruitPrice ?? DEFAULT_CONFIG.recruitPrice) || 1));
  const amount = Math.max(1, Math.round(Number(rules.recruitAmount ?? DEFAULT_CONFIG.recruitAmount) || 1));
  const need = count * price;
  const gain = count * amount;
  const payKindId = rules.recruitPayKind || DEFAULT_CONFIG.recruitPayKind;
  const payKind = SHOP_PAY_KINDS.find((k) => k.id === payKindId) || SHOP_PAY_KINDS.find((k) => k.id === 'premium');

  let premiumAfter = null;
  if (payKind.id === 'premium') {
    const hit = findUserByUid(p.uid);
    if (!hit || !hit.user) return fail('账号状态异常，无法招兵');
    const balance = premiumOfUser(hit.user);
    if (balance < need) return fail(`氪金不足：需要 ${need}，当前 ${balance}`);
    hit.user.premium = balance - need;
    premiumAfter = hit.user.premium;
    saveAccounts();
  } else {
    const stock = cityStockOf(city.id);
    const balance = Math.max(0, Math.floor(Number(stock[payKind.id]) || 0));
    if (balance < need) {
      return fail(`「${city.name || '本城'}」的${payKind.name}不足：需要 ${need}，当前 ${balance}`);
    }
    addCityStock(city.id, payKind.id, -need);
  }

  // 兵只写这一座城的账本
  addCityStock(city.id, 'troops', gain);
  syncPlayerResources(p.uid);

  // 记下这座城的招兵冷却：客户端显示剩余天数和服端校验都以它为准（刷新 / 重开面板也绕不过）
  const cooldownUntilDay = cooldownDays > 0 ? state.day + cooldownDays : 0;
  if (cooldownUntilDay > 0) state.recruitCooldowns.set(city.id, cooldownUntilDay);
  else state.recruitCooldowns.delete(city.id);

  const boughtMap = state.shopPurchases.get(p.uid) || {};
  boughtMap.troops = (Number(boughtMap.troops) || 0) + count;
  state.shopPurchases.set(p.uid, boughtMap);

  if (premiumAfter !== null) {
    send(p.ws, { t: 'premium', premium: premiumAfter, order: null });
  }
  const perTroop = Math.round((price / amount) * 1000) / 1000;
  const text = `「${city.name || '本城'}」招兵 +${gain} 兵，花费 ${need} ${payKind.name}（1 兵 / ${perTroop} ${payKind.name}）`;
  send(p.ws, {
    t: 'recruit-result',
    ok: true,
    cityId: city.id,
    cityName: city.name || '',
    qty: count,
    gain,
    price,
    amount,
    payKind: payKind.id,
    stock: cityStockRow(city.id),
    purchased: boughtMap.troops,
    cooldownDays,
    cooldownUntilDay,
    text,
  });
  send(p.ws, { t: 'toast', text });
  broadcastResources();
  saveRoundSnapshotNow();
  checkHonorVictory();
  console.log(`[招兵] ${p.name} 在「${city.name}」招兵 +${gain}，花费 ${need} ${payKind.name}`);
}

/** 把一支部队改为返程状态：沿原路返回出生核心格 */
function beginReturn(march, troops, now) {  const count = Math.max(0, Math.round(Number(troops) || 0));
  if (!count) {
    state.marches.delete(march.id);
    return;
  }
  const speedMs = Math.max(1, Number(march.speedMs) || cfg().marchSecondsPerTile * 1000);
  const path = Array.isArray(march.path) ? march.path : [];
  // 返程从「当前所在格子」走最短路径回出生核心格（追击路线会随时间重算，不能直接反转整条 path）
  const current = marchCellAt(march, now) || march.from || path[0];
  const home = march.home || path[0];
  const map = roomMap();
  let returnPath = map && current && home ? shortestPath(map, current, home) : null;
  if (!returnPath || !returnPath.length) {
    returnPath = path.slice(0, Math.max(1, path.length)).reverse();
  }
  const steps = Math.max(0, returnPath.length - 1);
  march.returnPath = returnPath;
  march.returnSteps = steps;
  march.troops = count;
  march.status = 'returning';
  march.battleId = '';
  march.chaseTargetId = '';
  march.startAt = now;
  march.arriveAt = now + steps * speedMs;
  march.travelMs = steps * speedMs;
}

/* ------------------------ 交战结算 ------------------------ */

function battleCountsAt(battle, now) {
  const duration = Math.max(1, Number(battle.durationMs) || cfg().battleSeconds * 1000);
  const elapsed = Math.max(0, now - (Number(battle.startedAt) || now));
  // 双方同时开始递减，每次递减固定 1 兵：交战每过 1 秒（主循环 tick），攻守双方各 -1。
  // 谁先归零谁输；到交战时长仍未归零时，剩余兵多的一方获胜（见 finishBattle）。
  const attacker0 = Math.max(0, Number(battle.initialAttacker) || 0);
  const defender0 = Math.max(0, Number(battle.initialDefender) || 0);
  // 递减次数按「已交战秒数」算，单场最多减 battleSeconds 次（tick 抖动不会多扣）
  const ticks = Math.min(Math.floor(elapsed / 1000), Math.floor(duration / 1000));
  return {
    attacker: Math.max(0, attacker0 - ticks),
    defender: Math.max(0, defender0 - ticks),
  };
}

function sameCell(a, b) {
  return !!a && !!b && Number(a.x) === Number(b.x) && Number(a.y) === Number(b.y);
}

/** 把一段实际走过的路线并入历史路线，自动去掉与上一段末尾重复的起点 */
function appendMarchTrail(march, segment) {
  const base = Array.isArray(march.trail) ? march.trail.slice() : [];
  const next = Array.isArray(segment) ? segment : [];
  if (!next.length) {
    march.trail = base;
    return;
  }
  if (!base.length) {
    march.trail = next.slice();
    return;
  }
  const last = base[base.length - 1];
  const joinIndex = next.findIndex((cell) => sameCell(cell, last));
  march.trail = joinIndex >= 0 ? base.concat(next.slice(joinIndex + 1)) : base.concat(next);
}

/** 部队当前已走过的这一段路线（用于战斗中断/变更目标时保留路线历史） */
function traveledSegment(march, now, stopCell) {
  const path = pathOfMarch(march);
  if (!path.length) return [];
  if (stopCell) {
    const index = path.findIndex((cell) => sameCell(cell, stopCell));
    if (index >= 0) return path.slice(0, index + 1);
  }
  const duration = Math.max(1, (Number(march.arriveAt) || 0) - (Number(march.startAt) || 0));
  const progress = Math.max(0, Math.min(1, (now - (Number(march.startAt) || now)) / duration));
  const index = Math.max(0, Math.min(path.length - 1, Math.floor(progress * (path.length - 1))));
  return path.slice(0, index + 1);
}

/**
 * 野外遭遇战后：被追击部队若还有剩余兵力，从相遇格继续向原目标城池行军。
 * 找不到目标城池 / 路线时才退回。返回是否成功继续行军。
 */
function resumeMarchTowardCity(march, troops, now, cell) {
  const map = roomMap();
  if (!map || !cell || !march.targetCityId) return false;
  const city = mapCities().find((c) => c.id === march.targetCityId) || null;
  const dest = city ? cityCore(map, city) : null;
  if (!city || !dest) return false;
  const path = shortestPath(map, cell, dest);
  if (!path || path.length < 2) return false;

  // 先保存交战前已经走过的路线，避免续行后旧路线被新 path 覆盖
  appendMarchTrail(march, traveledSegment(march, now, cell));

  const speedMs = Math.max(200, Number(march.speedMs) || cfg().marchSecondsPerTile * 1000);
  const duration = (path.length - 1) * speedMs;
  march.status = 'marching';
  march.battleId = '';
  march.from = { x: cell.x, y: cell.y };
  march.path = path;
  march.speedMs = speedMs;
  march.startAt = now;
  march.arriveAt = now + duration;
  march.travelMs = duration;
  march.troops = troops;
  march.initialTroops = troops;
  march.target = dest;
  march.targetCityId = city.id;
  march.targetCityName = city.name;
  return true;
}

/* ------------------------ 宗主 / 附庸 ------------------------ */

function ensureRoundResources(uid) {
  let res = state.roundResources.get(uid);
  const desc = res ? Object.getOwnPropertyDescriptor(res, 'money') : null;
  if (!res || !desc || typeof desc.get !== 'function') {
    res = createPlayerResourceView(uid);
    state.roundResources.set(uid, res);
  }
  return res;
}

/** 把后台配置的消耗对象补齐成五货币结构（缺省 = 0） */
function costObjectOf(value, legacyMoney) {
  const src = value && typeof value === 'object' ? value : {};
  const out = {};
  for (const kind of COST_KINDS) {
    const raw = src[kind.key];
    const legacy = kind.key === 'money' ? legacyMoney : undefined;
    out[kind.key] = Math.max(0, Math.round(Number(raw !== undefined ? raw : legacy) || 0));
  }
  return out;
}

/** 某项附庸事务的消耗（cfg 里存的是对象） */
function vassalCostOf(key) {
  return costObjectOf(cfg()[key], cfg()[`${key}Money`]);
}

/** 附庸税种：税分「对钱」「对粮」两路，各自的区间与税率都独立 */
const VASSAL_TAX_KINDS = [
  { key: 'money', name: '钱', minField: 'vassalTaxMoneyMin', maxField: 'vassalTaxMoneyMax' },
  { key: 'food', name: '粮', minField: 'vassalTaxFoodMin', maxField: 'vassalTaxFoodMax' },
];

function vassalTaxSpec(kind) {
  return VASSAL_TAX_KINDS.find((item) => item.key === kind) || VASSAL_TAX_KINDS[0];
}

/** 某个税种的附庸税率范围：后台「游戏规则」配置，0–100，下限不会高于上限 */
function vassalTaxRange(kind = 'money') {
  const spec = vassalTaxSpec(kind);
  const min = Math.max(0, Math.min(100, Math.round(Number(cfg()[spec.minField]) || 0)));
  const maxRaw = Math.round(Number(cfg()[spec.maxField]));
  const max = Math.max(min, Math.min(100, Number.isFinite(maxRaw) ? maxRaw : 100));
  return { min, max };
}

/** 两个税种的税率范围：{ money: {min,max}, food: {min,max} } */
function vassalTaxRanges() {
  return { money: vassalTaxRange('money'), food: vassalTaxRange('food') };
}

/** 把税率压到当前配置范围内（用于默认值 / 展示） */
function clampVassalTax(value, kind = 'money') {
  const { min, max } = vassalTaxRange(kind);
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

/** 校验税率是否落在配置范围内（用于玩家提交） */
function isValidVassalTax(value, kind = 'money') {
  const { min, max } = vassalTaxRange(kind);
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= min && n <= max;
}

function vassalTaxRangeText(kind = 'money') {
  const { min, max } = vassalTaxRange(kind);
  return `${min}–${max}`;
}

/** 税率文案：「钱 30% / 粮 30%」 */
function vassalTaxText(rates) {
  return VASSAL_TAX_KINDS.map((item) => `${item.name} ${Math.round(Number(rates && rates[item.key]) || 0)}%`).join(' / ');
}

/**
 * 读取附庸税率：新格式 taxMoneyRate / taxFoodRate 各自独立；
 * 旧快照 / 旧关系里只有单一 taxRate 时，两个税种都按它换算。
 */
function vassalTaxOf(info) {
  const legacy = info && info.taxRate !== undefined ? info.taxRate : undefined;
  const moneyRaw = info && info.taxMoneyRate !== undefined ? info.taxMoneyRate : legacy;
  const foodRaw = info && info.taxFoodRate !== undefined ? info.taxFoodRate : legacy;
  return {
    money: clampVassalTax(moneyRaw === undefined ? 0 : moneyRaw, 'money'),
    food: clampVassalTax(foodRaw === undefined ? 0 : foodRaw, 'food'),
  };
}

/** 消耗文案：「钱 100、粮 20」；全 0 返回「免费」 */
function costTextOf(cost) {
  const parts = COST_KINDS.filter((kind) => (Number(cost[kind.key]) || 0) > 0).map(
    (kind) => `${kind.name} ${Math.round(Number(cost[kind.key]) || 0)}`,
  );
  return parts.length ? parts.join('、') : '免费';
}

/** 动作描述里的支付短语：免费时不要写成「支付 免费」 */
function payPhrase(cost) {
  const text = costTextOf(cost);
  return text === '免费' ? '未消耗资源' : `支付 ${text}`;
}

/** 当前玩家是否付得起这笔消耗（氪金看账号余额） */
function canAffordCost(uid, cost) {
  const res = ensureRoundResources(uid);
  for (const kind of COST_KINDS) {
    const need = Math.round(Number(cost[kind.key]) || 0);
    if (need <= 0) continue;
    const have = kind.key === 'premium' ? premiumOfUid(uid) : Math.max(0, Number(res[kind.key]) || 0);
    if (have < need) return false;
  }
  return true;
}

/** 扣掉一笔消耗；调用前请先用 canAffordCost 校验 */
function payCost(uid, cost) {
  const res = ensureRoundResources(uid);
  let premiumSpent = 0;
  for (const kind of COST_KINDS) {
    const need = Math.round(Number(cost[kind.key]) || 0);
    if (need <= 0) continue;
    if (kind.key === 'premium') {
      const hit = findUserByUid(uid);
      if (!hit) continue;
      hit.user.premium = Math.max(0, premiumOfUser(hit.user) - need);
      premiumSpent += need;
    } else {
      res[kind.key] = Math.max(0, (Number(res[kind.key]) || 0) - need);
    }
  }
  if (premiumSpent > 0) saveAccounts();
  if (premiumSpent > 0) sendPremiumNow(uid);
  return true;
}

/* ------------------------------------------------------------------ */
/* 幕府计谋：阻断 / 情报 / 盗窃 / 策反 / 放火                            */
/* ------------------------------------------------------------------ */

const SCHEME_LABEL = Object.fromEntries(SHOGUNATE_SKILLS.map((item) => [item.key, item.name]));
const SCHEME_COOLDOWN_KEYS = ['intel', 'steal', 'incite', 'fire'];

function schemeConfigOf(key) {
  const runtime = runtimeOf();
  const all = runtime && runtime.scheme && typeof runtime.scheme === 'object' ? runtime.scheme : {};
  const item = all[key] && typeof all[key] === 'object' ? all[key] : {};
  return item;
}

function schemeCostOf(key) {
  return costObjectOf(schemeConfigOf(key).cost);
}

function schemeSkillLabel(key) {
  return SCHEME_LABEL[key] || key;
}

function shogunateDefinition() {
  return roomBuildings().find((b) => b && b.id === 'shogunate') || null;
}

function hasShogunate(p) {
  return buildingsOf(p).some((entry) => buildingIdOf(entry) === 'shogunate');
}

function schemeSkillEnabled(p, key) {
  const def = shogunateDefinition();
  if (!def || def.enabled === false) return false;
  if (!hasShogunate(p)) return false;
  return Array.isArray(def.skills) && def.skills.includes(key);
}

function schemeStateOf(uid) {
  let data = state.schemeState.get(uid);
  if (!data) {
    data = {
      blockActive: false,
      blockSince: 0,
      blockPaidDay: 0,
      cooldowns: {},
      results: [],
    };
    state.schemeState.set(uid, data);
  }
  if (!data.cooldowns || typeof data.cooldowns !== 'object') data.cooldowns = {};
  if (!Array.isArray(data.results)) data.results = [];
  return data;
}

function schemeCooldownUntilDay(uid, key) {
  const data = schemeStateOf(uid);
  return Math.max(0, Number(data.cooldowns[key]) || 0);
}

function schemeCooldownDaysLeft(uid, key) {
  return Math.max(0, schemeCooldownUntilDay(uid, key) - state.day);
}

/** 距离某个游戏内天数开始还有多少毫秒（用于把计谋结果安排在冷却结束的那一天送达） */
function msUntilDayStart(targetDay) {
  const dayMs = Math.max(1000, Number(cfg().daySeconds) * 1000);
  const base = Number(state.dayStartedAt) || Date.now();
  return Math.max(0, base + (targetDay - state.day) * dayMs - Date.now());
}

function startSchemeCooldown(uid, key) {
  const days = Math.max(0, Math.round(Number(schemeConfigOf(key).cooldownDays) || 0));
  const data = schemeStateOf(uid);
  data.cooldowns[key] = days > 0 ? state.day + days : 0;
}

function schemeResultPublic(result) {
  return {
    id: result.id,
    kind: result.kind,
    ok: !!result.ok,
    title: result.title || '',
    text: result.text || '',
    cityName: result.cityName || '',
    targetName: result.targetName || '',
    targetCityId: result.targetCityId || '',
    reward: result.reward ? { ...result.reward } : null,
    intel: result.intel || null,
    building: result.building || null,
    claimable: !!result.claimable,
    claimed: !!result.claimed,
    readyAt: Number(result.readyAt) || 0,
    replay: !!result.replay,
  };
}

function schemeStatePayload(p) {
  const data = schemeStateOf(p.uid);
  const cooldowns = {};
  for (const key of SCHEME_COOLDOWN_KEYS) {
    const untilDay = Number(data.cooldowns[key]) || 0;
    cooldowns[key] = {
      untilDay,
      cooldownDays: Math.max(0, Math.round(Number(schemeConfigOf(key).cooldownDays) || 0)),
      remainingDays: Math.max(0, untilDay - state.day),
    };
  }
  return {
    t: 'scheme-state',
    now: Date.now(),
    day: state.day,
    config: cfg().scheme,
    block: {
      active: !!data.blockActive,
      since: Number(data.blockSince) || 0,
      paidDay: Number(data.blockPaidDay) || 0,
    },
    cooldowns,
    pendingClaims: data.results.filter((item) => item.claimable && !item.claimed).length,
  };
}

function sendSchemeState(p) {
  if (p && p.ws) send(p.ws, schemeStatePayload(p));
}

function schemeFailToast(p, text) {
  if (!p || !p.ws) return;
  send(p.ws, { t: 'scheme-fail', text });
  send(p.ws, { t: 'toast', text });
}

function schemeTargetByCity(p, cityId) {
  if (!cityId) return null;
  const city = mapCities().find((item) => item.id === cityId) || null;
  if (!city) return null;
  if (playerCities(p).some((item) => item.id === cityId)) return { own: true, city: null, target: p, neutral: null };
  for (const target of activeRoundParticipants()) {
    if (target.uid === p.uid) continue;
    const owned = playerCities(target).find((item) => item.id === cityId);
    if (owned) return { own: false, city: owned, target, neutral: null };
  }
  const neutral = state.neutralCities.get(cityId) || null;
  return {
    own: false,
    city,
    target: null,
    neutral: neutral || {
      cityId,
      name: city.name,
      level: cityLevelOf(city),
      troops: 0,
      buildings: [],
    },
  };
}

function targetHasBlock(target) {
  return !!target && !!schemeStateOf(target.uid).blockActive;
}

function scheduleSchemeResult(uid, result) {
  const data = schemeStateOf(uid);
  const id = `SR-${state.nextSchemeResultId++}`;
  const cooldownDays = Math.max(0, Math.round(Number(schemeConfigOf(result.kind).cooldownDays) || 0));
  const delayMs = cooldownDays > 0 ? msUntilDayStart(state.day + cooldownDays) : 0;
  const readyAt = Date.now() + delayMs;
  const entry = { ...result, id, readyAt, delivered: false, claimed: false, replay: false };
  data.results.push(entry);
  const timer = setTimeout(() => {
    state.schemeTimers.delete(timer);
    deliverSchemeResult(uid, id);
  }, delayMs);
  state.schemeTimers.add(timer);
  return entry;
}

function deliverSchemeResult(uid, resultId, replay = false) {
  const p = state.players.get(uid);
  if (!p || !p.ws) return false;
  const data = schemeStateOf(uid);
  const result = data.results.find((item) => item.id === resultId);
  if (!result || result.claimed) return false;
  if (!replay) result.delivered = true;
  send(p.ws, {
    t: 'scheme-result',
    ...schemeResultPublic(result),
    replay: replay || result.replay,
  });
  if (!result.claimable) {
    const index = data.results.indexOf(result);
    if (index >= 0) data.results.splice(index, 1);
  }
  return true;
}

function flushSchemeResults(p) {
  if (!p || !p.ws) return;
  const data = schemeStateOf(p.uid);
  for (const result of [...data.results]) {
    if (!result.delivered) {
      deliverSchemeResult(p.uid, result.id);
    } else if (result.claimable && !result.claimed && !result.replay) {
      // 断线重连后把还没领取的结果再弹一次，避免玩家错过领取
      result.replay = true;
      send(p.ws, { t: 'scheme-result', ...schemeResultPublic(result), replay: true });
    }
  }
}

function clearSchemeRuntime() {
  for (const timer of state.schemeTimers) clearTimeout(timer);
  state.schemeTimers.clear();
  state.schemeState.clear();
}

function notifySchemeTarget(target, text) {
  if (!target || !target.ws) return;
  send(target.ws, { t: 'scheme-alert', text });
  send(target.ws, { t: 'toast', text });
}

function schemeBlockToggle(p) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return schemeFailToast(p, '不在本局对局中，不能使用计谋');
  }
  if (!schemeSkillEnabled(p, 'block')) {
    return schemeFailToast(p, hasShogunate(p) ? '幕府未启用「阻断」技能' : '尚未建造幕府，无法使用计谋');
  }
  const data = schemeStateOf(p.uid);
  if (data.blockActive) {
    data.blockActive = false;
    data.blockSince = 0;
    data.blockPaidDay = 0;
    sendSchemeState(p);
    send(p.ws, { t: 'toast', text: '阻断已关闭' });
    return;
  }
  const cost = schemeCostOf('block');
  if (!canAffordCost(p.uid, cost)) {
    return schemeFailToast(p, `资源不足，开启阻断需要 ${costTextOf(cost)}`);
  }
  payCost(p.uid, cost);
  data.blockActive = true;
  data.blockSince = Date.now();
  data.blockPaidDay = state.day;
  broadcastResources();
  sendSchemeState(p);
  send(p.ws, {
    t: 'toast',
    text: `阻断已开启（今日已支付 ${costTextOf(cost)}，之后每天自动扣除）`,
  });
  console.log(`[计谋] ${p.name} 开启阻断，第 ${state.day} 天支付 ${costTextOf(cost)}`);
}

function settleSchemeBlockDaily(p) {
  const data = schemeStateOf(p.uid);
  if (!data.blockActive) return null;
  if (Number(data.blockPaidDay) === state.day) return null;
  const cost = schemeCostOf('block');
  if (!canAffordCost(p.uid, cost)) {
    data.blockActive = false;
    data.blockSince = 0;
    data.blockPaidDay = 0;
    return { closed: true, text: `粮草/资源不足，阻断已自动关闭（每日需要 ${costTextOf(cost)}）` };
  }
  payCost(p.uid, cost);
  data.blockPaidDay = state.day;
  return { closed: false, text: '' };
}

function schemeIntelInfo(target, city, neutral = null) {
  if (!target) {
    const npc = neutral || {};
    return {
      city: {
        id: city.id,
        name: city.name,
        color: city.color || '',
        x: city.x,
        y: city.y,
        owner: '中立城',
        ownerId: '',
      },
      resources: {
        money: 0,
        food: 0,
        troops: Math.max(0, Number(npc.troops) || 0),
        honor: 0,
      },
      daily: { money: 0, food: 0, troops: 0 },
      buildings: (Array.isArray(npc.buildings) ? npc.buildings : []).map((entry) => ({
        id: buildingIdOf(entry) || '',
        name: entry.name || (roomBuildings().find((b) => b && b.id === buildingIdOf(entry)) || {}).name || '建筑',
      })),
      buildingCount: (Array.isArray(npc.buildings) ? npc.buildings : []).length,
      blockActive: false,
    };
  }
  const res = resourcesOf(target);
  return {
    city: {
      id: city.id,
      name: city.name,
      color: city.color || '',
      x: city.x,
      y: city.y,
      owner: target.name,
      ownerId: target.id,
    },
    resources: {
      money: Math.max(0, Number(res.money) || 0),
      food: Math.max(0, Number(res.food) || 0),
      troops: Math.max(0, Number(res.troops) || 0),
      honor: Math.max(0, Number(res.honor) || 0),
    },
    daily: dailyProductionOf(target),
    buildings: buildingsOf(target).map((entry) => ({
      id: buildingIdOf(entry) || '',
      name: entry.name || (roomBuildings().find((b) => b && b.id === buildingIdOf(entry)) || {}).name || '建筑',
    })),
    buildingCount: buildingCountOf(target),
    blockActive: targetHasBlock(target),
  };
}

function rollPercent(rate) {
  const pct = Math.max(0, Math.min(100, Math.round(Number(rate) || 0)));
  return Math.random() * 100 < pct;
}

function randomOf(list) {
  return list.length ? list[Math.floor(Math.random() * list.length)] : null;
}

function failureResult(kind, target, city, text) {
  return {
    kind,
    ok: false,
    title: `${schemeSkillLabel(kind)}失败`,
    text,
    cityName: city ? city.name : '',
    targetName: target ? target.name : '中立城',
    targetCityId: city ? city.id : '',
    claimable: false,
  };
}

function runSchemeAction(p, kind, msg) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return schemeFailToast(p, '不在本局对局中，不能使用计谋');
  }
  if (!schemeSkillEnabled(p, kind)) {
    return schemeFailToast(p, hasShogunate(p) ? `幕府未启用「${schemeSkillLabel(kind)}」技能` : '尚未建造幕府，无法使用计谋');
  }
  const leftDays = schemeCooldownDaysLeft(p.uid, kind);
  if (leftDays > 0) {
    return schemeFailToast(p, `${schemeSkillLabel(kind)}冷却中，还需 ${leftDays} 天`);
  }
  const targetRef = schemeTargetByCity(p, String(msg.cityId || msg.targetCityId || ''));
  if (!targetRef) return schemeFailToast(p, '找不到目标城池，请重新选择');
  if (targetRef.own) return schemeFailToast(p, '计谋不能对自己的城池使用');
  const { city, target, neutral } = targetRef;
  const targetName = target ? target.name : '中立城';
  // 放火必须指定目标城中的一座建筑；先校验，避免无效请求白扣资源与冷却
  let fireCityList = null;
  let fireFullList = null;
  let fireBuildingIndex = -1;
  if (kind === 'fire') {
    fireFullList = target ? buildingsOf(target) : Array.isArray(neutral && neutral.buildings) ? neutral.buildings : [];
    fireCityList = target
      ? buildingsOfCity(target, city.id)
      : fireFullList;
    fireBuildingIndex = Math.floor(Number(msg.buildingIndex));
    if (!fireCityList.length) {
      return schemeFailToast(p, `${city.name} 没有可焚毁的建筑`);
    }
    if (!Number.isInteger(fireBuildingIndex) || fireBuildingIndex < 0 || fireBuildingIndex >= fireCityList.length) {
      return schemeFailToast(p, '请选择要焚毁的建筑');
    }
  }
  const cost = schemeCostOf(kind);
  if (!canAffordCost(p.uid, cost)) {
    return schemeFailToast(p, `资源不足，${schemeSkillLabel(kind)}需要 ${costTextOf(cost)}`);
  }
  payCost(p.uid, cost);
  startSchemeCooldown(p.uid, kind);
  broadcastResources();
  sendSchemeState(p);

  const blocked = targetHasBlock(target);
  const cityName = city.name;
  let result;

  if (kind === 'intel') {
    if (blocked) {
      result = failureResult(kind, target, city, `${cityName} 已开启阻断，情报侦查失败`);
    } else {
      result = {
        kind,
        ok: true,
        title: '情报侦查完成',
        text: `已侦察 ${cityName}（${targetName}）`,
        cityName,
        targetName,
        targetCityId: city.id,
        intel: schemeIntelInfo(target, city, neutral),
        claimable: false,
      };
    }
  } else if (kind === 'steal') {
    const conf = schemeConfigOf('steal');
    if (!target) {
      result = failureResult(kind, target, city, `${cityName} 是中立城，没有可偷取的钱粮`);
    } else {
      const targetRes = ensureRoundResources(target.uid);
      const kinds = (Array.isArray(conf.kinds) ? conf.kinds : []).filter((key) => key === 'money' || key === 'food');
      const success = !blocked && rollPercent(conf.successRate) && kinds.length > 0;
      if (!success) {
        result = failureResult(
          kind,
          target,
          city,
          blocked ? `${cityName} 已开启阻断，盗窃失败` : `${cityName} 防守严密，盗窃失败`,
        );
      } else {
        const stealKind = randomOf(kinds);
        const available = Math.max(0, Number(targetRes[stealKind]) || 0);
        const percent = Math.max(0, Math.min(100, Math.round(Number(conf.percent) || 0)));
        const amount = Math.min(available, Math.floor((available * percent) / 100));
        if (amount <= 0) {
          result = failureResult(kind, target, city, `${cityName} 没有可偷取的${stealKind === 'money' ? '钱' : '粮'}`);
        } else {
          targetRes[stealKind] = available - amount;
          broadcastResources();
          result = {
            kind,
            ok: true,
            title: '盗窃得手',
            text: `从 ${cityName} 偷到 ${stealKind === 'money' ? '钱' : '粮'} ${amount}（目标的 ${percent}%），冷却结束后可领取`,
            cityName,
            targetName,
            targetCityId: city.id,
            reward: { [stealKind]: amount },
            claimable: true,
          };
          notifySchemeTarget(target, `你的城池 ${cityName} 被盗窃，损失 ${stealKind === 'money' ? '钱' : '粮'} ${amount}（${percent}%）`);
        }
      }
    }
  } else if (kind === 'incite') {
    const conf = schemeConfigOf('incite');
    const success = !blocked && rollPercent(conf.successRate);
    if (!success) {
      result = failureResult(
        kind,
        target,
        city,
        blocked ? `${cityName} 已开启阻断，策反失败` : `${cityName} 军心稳固，策反失败`,
      );
    } else {
      // 策反针对的是这座城的守军，口径与 cityTroopsOfPlayer 一致：只取城池库存兵，
      // 不含目标野外行军 / 驻军；扣减也只动城池库存，避免把野外兵折进库存导致兵力虚增。
      const available = target ? cityTroopsOfPlayer(target.uid) : Math.max(0, Number(neutral.troops) || 0);
      const want = Math.max(0, Math.round(Number(conf.amount) || 0));
      const amount = Math.min(available, want);
      if (amount <= 0) {
        result = failureResult(kind, target, city, `${cityName} 没有可策反的兵`);
      } else {
        if (target) applyCityStockDelta(target.uid, 'troops', -amount);
        else neutral.troops = available - amount;
        broadcastResources();
        result = {
          kind,
          ok: true,
          title: '策反成功',
          text: `从 ${cityName} 策反 ${amount} 名兵，冷却结束后可领取`,
          cityName,
          targetName,
          targetCityId: city.id,
          reward: { troops: amount },
          claimable: true,
        };
        notifySchemeTarget(target, `你的城池 ${cityName} 被策反，损失 ${amount} 名兵`);
      }
    }
  } else if (kind === 'fire') {
    const conf = schemeConfigOf('fire');
    const list = fireCityList || [];
    const success = !blocked && rollPercent(conf.successRate) && list.length > 0;
    if (!success) {
      result = failureResult(
        kind,
        target,
        city,
        blocked
          ? `${cityName} 已开启阻断，放火失败`
          : list.length === 0
            ? `${cityName} 没有可焚毁的建筑`
            : `${cityName} 火势被扑灭，放火失败`,
      );
    } else {
      // 只焚毁玩家指定的那一座建筑；从完整列表按对象引用移除，保证多城玩家只影响目标城
      const chosen = list[fireBuildingIndex];
      const fullIndex = Array.isArray(fireFullList) ? fireFullList.indexOf(chosen) : -1;
      if (fullIndex < 0) {
        result = failureResult(kind, target, city, `${cityName} 的目标建筑已不存在，放火失败`);
      } else {
        const [removed] = fireFullList.splice(fullIndex, 1);
        const def = roomBuildings().find((b) => b && b.id === buildingIdOf(removed));
        const buildingName = removed.name || (def && def.name) || '建筑';
        const owner = target ? state.players.get(target.uid) : null;
        if (owner) owner.dailyOutput = dailyProductionOf(owner);
        broadcastResources();
        result = {
          kind,
          ok: true,
          title: '放火得手',
          text: `已焚毁 ${cityName} 的「${buildingName}」`,
          cityName,
          targetName,
          targetCityId: city.id,
          building: { id: buildingIdOf(removed) || '', name: buildingName },
          claimable: false,
        };
        notifySchemeTarget(target, `你的城池 ${cityName} 的「${buildingName}」被焚毁`);
      }
    }
  } else {
    return schemeFailToast(p, `未知计谋：${kind}`);
  }

  scheduleSchemeResult(p.uid, result);
  sendSchemeState(p);
  console.log(
    `[计谋] ${p.name} 对 ${targetName} 的 ${cityName} 使用 ${schemeSkillLabel(kind)}：${
      result.ok ? '成功' : '失败'
    }（${costTextOf(cost)}）`,
  );
}

function claimSchemeResult(p, msg) {
  const resultId = String(msg.resultId || msg.id || '');
  const data = schemeStateOf(p.uid);
  const result = data.results.find((item) => item.id === resultId && item.claimable && !item.claimed);
  if (!result) return schemeFailToast(p, '这条计谋结果已经领取或不存在');
  result.claimed = true;
  const res = ensureRoundResources(p.uid);
  const reward = result.reward || {};
  for (const kind of RESOURCE_KINDS) {
    const add = Math.max(0, Math.round(Number(reward[kind.key]) || 0));
    if (add <= 0) continue;
    // 兵力奖励直接入城池库存：资源视图的 troops getter 含野外部队，
    // 用「getter + add = getter」的写法会把领取者自己的野外兵重复塞进城池。
    if (kind.key === 'troops') addTroopsToPlayer(p.uid, add);
    else res[kind.key] = (Number(res[kind.key]) || 0) + add;
  }
  const index = data.results.indexOf(result);
  if (index >= 0) data.results.splice(index, 1);
  broadcastResources();
  sendSchemeState(p);
  send(p.ws, {
    t: 'scheme-claimed',
    resultId,
    reward,
    text: result.rewardText || `已领取计谋所得`,
  });
  send(p.ws, { t: 'toast', text: `已领取${costTextOf(reward)}` });
  console.log(`[计谋] ${p.name} 领取 ${result.kind} 结果：${costTextOf(reward)}`);
}

function relationProfile(uid) {
  return roundProfileOf(uid);
}

/** targetUid 是否（直接或间接）是 uid 的宗主 */
function isSuzerainOf(targetUid, uid) {
  let cursor = state.vassalInfo.get(uid)?.lordUid;
  const seen = new Set();
  while (cursor && !seen.has(cursor)) {
    if (cursor === targetUid) return true;
    seen.add(cursor);
    cursor = state.vassalInfo.get(cursor)?.lordUid;
  }
  return false;
}

function relationsPayload() {
  const rows = [];
  for (const [vassalUid, info] of state.vassalInfo) {
    const lordUid = info.lordUid;
    const lord = relationProfile(lordUid);
    const vassal = relationProfile(vassalUid);
    if (!lord || !vassal) continue;
    const vassalRes = ensureRoundResources(vassalUid);
    const out = dailyProductionOf(vassal);
    const rates = vassalTaxOf(info);
    const vassalCity = playerCity(vassal);
    const lordBadge = effectiveFactionBadgeOf(lordUid);
    rows.push({
      lordUid,
      lordId: lord.id,
      lordName: lord.name,
      lordAvatar: lord.avatar || '',
      lordBadge: lordBadge.glyph,
      lordBadgeColor: lordBadge.color,
      lordBadgeKey: lordBadge.key,
      vassalUid,
      vassalId: vassal.id,
      vassalName: vassal.name,
      vassalAvatar: vassal.avatar || '',
      taxMoneyRate: rates.money,
      taxFoodRate: rates.food,
      online: !!(state.players.get(vassalUid) && state.players.get(vassalUid).ws),
      cityId: vassalCity ? vassalCity.id : '',
      cityName: vassalCity ? vassalCity.name : '无城池',
      money: Math.max(0, Math.round(Number(vassalRes.money) || 0)),
      food: Math.max(0, Math.round(Number(vassalRes.food) || 0)),
      troops: Math.max(0, Math.round(Number(vassalRes.troops) || 0)),
      dailyMoney: Math.max(0, Math.round(Number(out.money) || 0)),
      dailyFood: Math.max(0, Math.round(Number(out.food) || 0)),
      dailyTroops: Math.max(0, Math.round(Number(out.troops) || 0)),
      taxMoney: Math.max(0, Math.floor((Number(out.money) || 0) * rates.money / 100)),
      taxFood: Math.max(0, Math.floor((Number(out.food) || 0) * rates.food / 100)),
    });
  }
  return rows;
}

function vassalRulesPayload() {
  const depriveCost = vassalCostOf('depriveCost');
  const defyCost = vassalCostOf('defyCost');
  const rebelCost = vassalCostOf('rebelCost');
  const taxRanges = vassalTaxRanges();
  return {
    depriveCost,
    defyCost,
    rebelCost,
    taxMoneyMin: taxRanges.money.min,
    taxMoneyMax: taxRanges.money.max,
    taxFoodMin: taxRanges.food.min,
    taxFoodMax: taxRanges.food.max,
    // 旧字段兼容
    depriveCostMoney: depriveCost.money,
    defyCostMoney: defyCost.money,
    rebelCostMoney: rebelCost.money,
  };
}

function broadcastRelations() {
  sendTo(roundPlayerList(), {
    t: 'relations',
    relations: relationsPayload(),
    vassalCosts: vassalRulesPayload(),
  });
}

function detachVassal(vassalUid) {
  const info = state.vassalInfo.get(vassalUid);
  if (!info) return;
  const set = state.vassals.get(info.lordUid);
  if (set) {
    set.delete(vassalUid);
    if (!set.size) state.vassals.delete(info.lordUid);
  }
  state.vassalInfo.delete(vassalUid);
  if (state.vassalOrders) {
    for (const [id, order] of [...state.vassalOrders]) {
      if (order.vassalUid === vassalUid) dropVassalOrder(id);
    }
  }
}

/** 建立宗主 / 附庸关系：rates 为 {money, food} 两个税率（旧调用只传数字时两个税种都按它） */
function attachVassal(lordUid, vassalUid, rates) {
  if (!lordUid || !vassalUid || lordUid === vassalUid) return;
  detachVassal(vassalUid);
  const src = rates && typeof rates === 'object' ? rates : { money: rates, food: rates };
  state.vassalInfo.set(vassalUid, {
    lordUid,
    taxMoneyRate: clampVassalTax(src.money, 'money'),
    taxFoodRate: clampVassalTax(src.food, 'food'),
  });
  let set = state.vassals.get(lordUid);
  if (!set) {
    set = new Set();
    state.vassals.set(lordUid, set);
  }
  set.add(vassalUid);
}

/**
 * 分封领地：宗主把一座尚未分配的城池封给当前无城池的玩家。
 * 被分封者获得城池后操作区恢复；同时建立「分封者宗主 / 被分封者附庸」关系。
 */
function enfeoffLandlessPlayer(p, playerId, cityId, assets = {}) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: '不在本局对局中，不能分封领地' });
  }
  const target = roundPlayerByPublicId(playerId);
  if (!target) return send(p.ws, { t: 'toast', text: '找不到该玩家' });
  if (target.uid === p.uid) return send(p.ws, { t: 'toast', text: '不能给自己分封领地' });
  const ownCities = playerCities(p);
  if (ownCities.length < 2) {
    return send(p.ws, { t: 'toast', text: '至少持有 2 座城（n+1）才能分封领地' });
  }
  if (playerCities(target).length) {
    return send(p.ws, { t: 'toast', text: '对方已经有城池，只有无城池玩家才能接受分封' });
  }
  const wanted = String(cityId || '');
  const mainCityId = playerCity(p)?.id || '';
  const city = wanted
    ? ownCities.find((item) => item.id === wanted)
    : ownCities.find((item) => item.id !== mainCityId) || null;
  if (!city) return send(p.ws, { t: 'toast', text: '这不是你的领地，不能分封' });
  if (city.id === mainCityId) {
    return send(p.ws, { t: 'toast', text: '主城不能分封，只能分封副城' });
  }

  // 宗主分封时可以从自己的钱粮兵里划一部分留在该城，归被分封者所有。
  // 客户端已经按当前余额限制 0..持有数，这里再做一次权威校验，避免伪造请求。
  const leave = {};
  for (const key of ['money', 'food', 'troops']) {
    const raw = assets ? assets[key] : undefined;
    // 兼容旧客户端 / 旧请求：没带这一项就按 0 处理
    const value = raw === undefined || raw === null || raw === '' ? 0 : Number(raw);
    if (!Number.isFinite(value) || value < 0) {
      return send(p.ws, { t: 'toast', text: '留在城里的钱粮兵必须是不小于 0 的整数' });
    }
    const amount = Math.floor(value);
    // 校验口径与劫掠 / 城防守军一致：只算城池库存，不含野外行军 / 驻军。
    // 若按含野外兵的总账放行，再用只扣库存的 setter 划转，会把野外兵折进库存造成兵力虚增。
    const available = key === 'troops' ? cityTroopsOfPlayer(p.uid) : playerCityStockTotal(p.uid, key);
    if (amount > available) {
      return send(p.ws, { t: 'toast', text: `留在城里的${key === 'money' ? '钱' : key === 'food' ? '粮' : '兵'}不能超过你城中现有的数量` });
    }
    leave[key] = amount;
  }
  // 划转只动城池库存：直接用资源视图赋值会把宗主自己的野外兵重复折进库存
  for (const key of ['money', 'food', 'troops']) {
    if (leave[key] > 0) applyCityStockDelta(p.uid, key, -leave[key]);
  }

  // 先把这座城自己的建筑从宗主名下剥离，再连同归属一起转给被分封者
  const primaryBefore = playerCity(p)?.id || '';
  const allBuildings = state.roundBuildings.get(p.uid) || [];
  const moved = [];
  const kept = [];
  for (const entry of allBuildings) {
    const entryCity = entry && entry.cityId ? entry.cityId : primaryBefore;
    if (entryCity === city.id) moved.push({ ...entry, cityId: city.id });
    else kept.push(entry);
  }
  state.roundBuildings.set(p.uid, kept);
  const targetBuildings = state.roundBuildings.get(target.uid) || [];
  state.roundBuildings.set(target.uid, targetBuildings.concat(moved));

  // 城池资产随城走：建筑已经迁移；钱粮兵等城池归属落定后再划转（见下）
  const cityLevel = cityLevelOf(city);
  // 分封后恢复该玩家的本局操作权：清掉「已被剥夺」的禁用标记
  state.roundDeprived.delete(target.uid);

  unbindCityFromPlayer(city.id);
  bindCityToPlayer(target, city.id);
  // 划转必须在 bindCityToPlayer 之后：被分封者此前没有城池，先写总账会因为
  // 「没有可落账的城」被静默丢弃；这里直接加到这座分封城的库存。
  for (const key of ['money', 'food', 'troops']) {
    if (leave[key] > 0) applyCityStockDelta(target.uid, key, leave[key]);
  }
  target.cityIds = Array.isArray(target.cityIds) ? target.cityIds : [city.id];
  target.cityId = target.cityId || city.id;
  const profile = state.roundProfiles.get(target.uid);
  if (profile) {
    profile.cityId = target.cityId || city.id;
    profile.cityIds = target.cityIds.slice();
  }
  const onlineOwner = state.players.get(p.uid);
  if (onlineOwner) onlineOwner.dailyOutput = dailyProductionOf(onlineOwner);
  const onlineTarget = state.players.get(target.uid);
  if (onlineTarget) onlineTarget.dailyOutput = dailyProductionOf(onlineTarget);
  // 直接分封不设定税率，默认 0%；宗主后续可在「附属」面板调整。
  attachVassal(p.uid, target.uid, 0);

  broadcastResources();
  broadcastRelations();
  broadcastLobby();

  const order = playerCities(target).findIndex((item) => item.id === city.id);
  const multiplier = cityMultiplierFor(target, city);
  const cityPayload = {
    id: city.id,
    name: city.name,
    color: city.color,
    level: cityLevel,
    x: city.x,
    y: city.y,
    order: Math.max(0, order),
    incomeMultiplier: multiplier,
    buildingCount: buildingsOfCity(target, city.id).length,
    daily: cityDailyOutputOf(target, city),
    assets: { ...leave },
  };
  const leaveText =
    [
      leave.money ? `钱 ${leave.money}` : '',
      leave.food ? `粮 ${leave.food}` : '',
      leave.troops ? `兵 ${leave.troops}` : '',
    ]
      .filter(Boolean)
      .join(' / ') || '未留钱粮兵';
  if (target.ws) {
    send(target.ws, {
      t: 'city-granted',
      city: cityPayload,
      lord: { id: p.id, name: p.name },
      text: `${p.name} 将「${city.name}」分封给你，城里有 ${leaveText}，你成为其附庸`,
    });
    send(target.ws, {
      t: 'toast',
      text: `${p.name} 将「${city.name}」分封给你，城里有 ${leaveText}，你成为其附庸`,
    });
  }
  send(p.ws, {
    t: 'toast',
    text: `已将「${city.name}」分封给 ${target.name}，留下 ${leaveText}，对方成为你的附庸`,
  });

  // 城池归属变化后重新判断在线玩家操作权（客户端也会按资源包中的 cities 解锁）
  if (onlineTarget && onlineTarget.ws) {
    send(onlineTarget.ws, {
      t: 'ops-unlocked',
      text: '已获得领地，游戏操作区已恢复',
    });
  }
  sendTo(roundPlayerList(), {
    t: 'city-enfeoffed',
    by: { id: p.id, name: p.name },
    to: { id: target.id, name: target.name },
    city: cityPayload,
    text: `${p.name} 将领地「${city.name}」分封给无城玩家 ${target.name}`,
  });
  saveRoundSnapshotNow();
  console.log(`[分封] ${p.name} 将 ${city.name} 分封给 ${target.name}`);
  checkHegemonyVictory();
  return true;
}

/**
 * 发起附庸：向另一位玩家发出附庸请求，不受城池等级 / 关系限制。
 * 只保留必要的完整性校验（不能向自己、不能反向形成互为宗主、对方需在线）。
 */
function requestVassal(p, playerId) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: '不在本局对局中，不能发起附庸' });
  }
  const target = roundPlayerByPublicId(playerId);
  if (!target) return send(p.ws, { t: 'toast', text: '找不到该玩家' });
  if (target.uid === p.uid) return send(p.ws, { t: 'toast', text: '不能向自己发起附庸' });
  // 对方是自己的宗主（或其上级宗主）时不能发起，否则会形成互相为宗主的环
  if (isSuzerainOf(target.uid, p.uid)) {
    return send(p.ws, { t: 'toast', text: '对方是你的宗主，不能向其发起附庸' });
  }
  const targetOnline = state.players.get(target.uid);
  if (!targetOnline || !targetOnline.ws) {
    return send(p.ws, { t: 'toast', text: '对方当前不在线，无法接收附庸请求' });
  }

  // 同一对玩家重复发起时覆盖旧请求
  for (const [id, old] of state.vassalRequests) {
    if (old.fromUid === p.uid && old.targetUid === target.uid) state.vassalRequests.delete(id);
  }
  const requestId = `R-${state.nextVassalRequestId++}`;
  const request = {
    id: requestId,
    fromUid: p.uid,
    targetUid: target.uid,
    createdAt: Date.now(),
    expiresAt: Date.now() + 5 * 60 * 1000,
  };
  state.vassalRequests.set(requestId, request);
  send(targetOnline.ws, {
    t: 'vassal-request',
    requestId,
    from: { id: p.id, name: p.name },
    expiresAt: request.expiresAt,
  });
  send(p.ws, { t: 'toast', text: `已向 ${target.name} 发起附庸，等待对方同意或拒绝` });
  console.log(`[附庸] ${p.name} 向 ${target.name} 发起附庸`);
  return true;
}

/** 被发起方回应附庸请求：同意即成为发起方的附庸（原宗主关系解除），拒绝则什么都不发生 */
function resolveVassalRequest(p, msg) {
  const requestId = String(msg.requestId || '');
  const request = state.vassalRequests.get(requestId);
  if (!request || request.targetUid !== p.uid) {
    return send(p.ws, { t: 'toast', text: '附庸请求已失效' });
  }
  state.vassalRequests.delete(requestId);
  const requester = state.players.get(request.fromUid);
  if (!requester) return send(p.ws, { t: 'toast', text: '发起方已不在本局' });
  const requesterName = requester.name || '对方';
  if (Date.now() > Number(request.expiresAt)) {
    send(p.ws, { t: 'toast', text: '附庸请求已过期' });
    send(requester.ws, { t: 'toast', text: `${p.name} 未在时限内回应你的附庸请求，请求已过期` });
    return true;
  }
  if (msg.accept !== true) {
    send(p.ws, { t: 'toast', text: `已拒绝 ${requesterName} 的附庸请求` });
    send(requester.ws, { t: 'toast', text: `${p.name} 拒绝了你的附庸请求` });
    return true;
  }
  if (isSuzerainOf(p.uid, request.fromUid)) {
    const reason = '对方在你麾下，不能反向结成附庸';
    send(p.ws, { t: 'toast', text: reason });
    send(requester.ws, { t: 'toast', text: `${p.name} 同意了你的附庸请求，但关系未能建立：${reason}` });
    return true;
  }
  // 直接附庸不设定税率，取后台两路区间的下限（默认 0%，下限被调高时按调高后的值）；宗主后续可在「附属」面板调整
  attachVassal(request.fromUid, p.uid, { money: 0, food: 0 });
  const defaultRates = vassalTaxOf(state.vassalInfo.get(p.uid));
  broadcastRelations();
  saveRoundSnapshotNow();
  send(p.ws, { t: 'toast', text: `你已成为 ${requesterName} 的附庸，默认税率 ${vassalTaxText(defaultRates)}` });
  send(requester.ws, { t: 'toast', text: `${p.name} 同意了你的附庸请求，已成为你的附庸` });
  sendTo(roundPlayerList(), { t: 'sys', text: `${p.name} 成为 ${requesterName} 的附庸` });
  console.log(`[附庸] ${p.name} 接受 ${requesterName} 的附庸请求`);
  return true;
}

/** 把 vassalUid 及其全部下级附庸改挂到新宗主名下（守方原本的附庸全部转给攻方） */
function transferVassalTree(lordUid, vassalUid, rates) {
  const descendants = [];
  const seen = new Set([vassalUid]);
  const walk = (uid) => {
    for (const child of state.vassals.get(uid) || []) {
      if (seen.has(child) || child === lordUid) continue;
      seen.add(child);
      descendants.push(child);
      walk(child);
    }
  };
  walk(vassalUid);
  for (const child of descendants) attachVassal(lordUid, child, rates);
  attachVassal(lordUid, vassalUid, rates);
}

/** 每日按税率向附庸收钱粮，直接转入宗主账本；返回本日实际征收汇总 */
function collectDailyTribute(days = 1) {
  const period = Math.max(1, Math.round(Number(days) || 1));
  const totals = { money: 0, food: 0 };
  for (const [vassalUid, info] of state.vassalInfo) {
    const vassal = relationProfile(vassalUid);
    const lord = relationProfile(info.lordUid);
    if (!vassal || !lord) continue;
    const out = dailyProductionOf(vassal);
    const vassalRes = ensureRoundResources(vassalUid);
    const lordRes = ensureRoundResources(info.lordUid);
    const rates = vassalTaxOf(info);
    const moneyRate = rates.money / 100;
    const foodRate = rates.food / 100;
    const moneyTax = Math.max(0, Math.min(Math.floor(Number(vassalRes.money) || 0), Math.floor((Number(out.money) || 0) * moneyRate * period)));
    const foodTax = Math.max(0, Math.min(Math.floor(Number(vassalRes.food) || 0), Math.floor((Number(out.food) || 0) * foodRate * period)));
    if (moneyTax > 0) {
      vassalRes.money -= moneyTax;
      lordRes.money += moneyTax;
      totals.money += moneyTax;
    }
    if (foodTax > 0) {
      vassalRes.food -= foodTax;
      lordRes.food += foodTax;
      totals.food += foodTax;
    }
  }
  return totals;
}

/** 战败城破：攻方选择「附庸」或「劫掠」后结算 */
function resolveVassalChoice(p, msg) {
  const offerId = String(msg.offerId || '');
  const offer = state.vassalOffers.get(offerId);
  if (!offer) return send(p.ws, { t: 'toast', text: '这次战后选择已失效' });
  if (offer.attackerUid !== p.uid) return send(p.ws, { t: 'toast', text: '只有攻方可以决定战后处理' });
  if (Date.now() > offer.expiresAt) {
    state.vassalOffers.delete(offerId);
    return send(p.ws, { t: 'toast', text: '战后选择已超时' });
  }
  const action = String(msg.action || '');
  if (action === 'vassal') {
    // 税率分「对钱」「对粮」两路；旧客户端只传单一 taxRate 时两个税种都用它
    const legacyRate = msg.taxRate !== undefined ? msg.taxRate : undefined;
    const rates = {
      money: Math.round(Number(msg.taxMoneyRate !== undefined ? msg.taxMoneyRate : legacyRate)),
      food: Math.round(Number(msg.taxFoodRate !== undefined ? msg.taxFoodRate : legacyRate)),
    };
    if (!isValidVassalTax(rates.money, 'money') || !isValidVassalTax(rates.food, 'food')) {
      return send(p.ws, {
        t: 'toast',
        text: `税率需在配置范围内：钱 ${vassalTaxRangeText('money')}%、粮 ${vassalTaxRangeText('food')}%`,
      });
    }
    const defender = relationProfile(offer.defenderUid);
    if (!defender) return send(p.ws, { t: 'toast', text: '守方已不在本局' });
    transferVassalTree(p.uid, offer.defenderUid, rates);
    state.vassalOffers.delete(offerId);
    const text = `${p.name} 收 ${defender.name} 为附庸，税率 ${vassalTaxText(rates)}，${defender.name} 原有的附庸一并转归 ${p.name}`;
    sendTo(roundPlayerList(), { t: 'sys', text });
    const defenderOnline = state.players.get(offer.defenderUid);
    if (defenderOnline) send(defenderOnline.ws, { t: 'toast', text: `${p.name} 成为你的宗主，需按每日产出缴纳 ${vassalTaxText(rates)} 的钱粮` });
    send(p.ws, { t: 'vassal-result', ok: true, action: 'vassal', text });
    broadcastRelations();
    broadcastResources();
    saveRoundSnapshotNow();
    return;
  }
  if (action === 'raid') {
    const defender = relationProfile(offer.defenderUid);
    if (!defender) return send(p.ws, { t: 'toast', text: '守方已不在本局' });
    // 劫掠口径与城防守军（cityTroopsOfPlayer）、剥夺（storedCityStockTotal）保持一致：
    // 只结算守方城池库存里的钱粮兵。野外行军 / 驻军部队仍归守方，否则同一批野外兵会
    // 既被加进攻方城池库存、又留在守方地图上，造成全局兵力重复挂账。
    const money = playerCityStockTotal(offer.defenderUid, 'money');
    const food = playerCityStockTotal(offer.defenderUid, 'food');
    const troops = cityTroopsOfPlayer(offer.defenderUid);
    zeroPlayerStockResources(offer.defenderUid);
    // 攻方入库也按城池库存直接记账：资源视图的 troops getter 含野外部队，
    // 用总账赋值会把攻方自己的野外兵重复塞进城池库存。
    applyCityStockDelta(p.uid, 'money', money);
    applyCityStockDelta(p.uid, 'food', food);
    addTroopsToPlayer(p.uid, troops);
    razePlayerBuildings(offer.defenderUid);
    state.vassalOffers.delete(offerId);
    const text = `${p.name} 劫掠「${offer.cityName}」：夺取守方城中全部钱粮兵（钱 ${money}、粮 ${food}、兵 ${troops}），守方建筑全部被毁`;
    sendTo(roundPlayerList(), { t: 'sys', text });
    const defenderOnline = state.players.get(offer.defenderUid);
    if (defenderOnline) {
      send(defenderOnline.ws, {
        t: 'toast',
        text: `你的城池「${offer.cityName}」被 ${p.name} 劫掠：城中钱粮兵清零，建筑全部被毁；荣誉与氪金保留，野外部队不受影响`,
      });
    }
    send(p.ws, { t: 'vassal-result', ok: true, action: 'raid', text });
    broadcastResources();
    saveRoundSnapshotNow();
    return;
  }
  return send(p.ws, { t: 'toast', text: '请选择附庸或劫掠' });
}

/** 城池战胜利后给攻方一个限时选择；守方必须是玩家，无主城不弹 */
function openVassalOffer(battle, attackerUid) {
  const defender = battle.defender && battle.defender.uid ? battle.defender : null;
  if (!defender || !battle.cityId) return;
  const attackerOnline = state.players.get(attackerUid);
  if (!attackerOnline) return;
  for (const [id, old] of state.vassalOffers) {
    if (old.attackerUid === attackerUid && old.cityId === battle.cityId) state.vassalOffers.delete(id);
  }
  const offerId = `V-${state.nextVassalOfferId++}`;
  const offer = {
    id: offerId,
    attackerUid,
    defenderUid: defender.uid,
    cityId: battle.cityId,
    cityName: battle.cityName || '目标城池',
    expiresAt: Date.now() + 5 * 60 * 1000,
  };
  state.vassalOffers.set(offerId, offer);
  const taxRanges = vassalTaxRanges();
  send(attackerOnline.ws, {
    t: 'vassal-offer',
    offerId,
    cityId: offer.cityId,
    cityName: offer.cityName,
    defenderId: defender.id,
    defenderName: defender.name,
    expiresAt: offer.expiresAt,
    minTaxMoneyRate: taxRanges.money.min,
    maxTaxMoneyRate: taxRanges.money.max,
    minTaxFoodRate: taxRanges.food.min,
    maxTaxFoodRate: taxRanges.food.max,
    defaultTaxMoneyRate: clampVassalTax(30, 'money'),
    defaultTaxFoodRate: clampVassalTax(30, 'food'),
  });
}

/** 用公开玩家 id（P-xxx）在本局参与者里找人 */
function roundPlayerByPublicId(publicId) {
  const id = String(publicId || '');
  if (!id) return null;
  return roundParticipantList().find((p) => p.id === id) || null;
}

/** 校验 p 是不是 vassal 的直接宗主，返回附庸参与者资料 */
function directVassalOf(p, vassalPublicId) {
  const vassal = roundPlayerByPublicId(vassalPublicId);
  if (!vassal) return { error: '找不到该玩家' };
  const info = state.vassalInfo.get(vassal.uid);
  if (!info || info.lordUid !== p.uid) return { error: '对方不是你的附庸' };
  return { vassal, info };
}

/** 宗主调整某位附庸的税率（钱 / 粮 两个税种一起改） */
function setVassalTax(p, msg) {
  if (state.phase !== 'playing') return send(p.ws, { t: 'toast', text: '对局未在进行中' });
  const found = directVassalOf(p, msg.vassalId);
  if (found.error) return send(p.ws, { t: 'vassal-action-result', ok: false, action: 'tax', text: found.error });
  const legacyRate = msg.taxRate !== undefined ? msg.taxRate : undefined;
  const rates = {
    money: Math.round(Number(msg.taxMoneyRate !== undefined ? msg.taxMoneyRate : legacyRate)),
    food: Math.round(Number(msg.taxFoodRate !== undefined ? msg.taxFoodRate : legacyRate)),
  };
  if (!isValidVassalTax(rates.money, 'money') || !isValidVassalTax(rates.food, 'food')) {
    return send(p.ws, {
      t: 'vassal-action-result',
      ok: false,
      action: 'tax',
      text: `税率需在配置范围内：钱 ${vassalTaxRangeText('money')}%、粮 ${vassalTaxRangeText('food')}%`,
    });
  }
  const current = vassalTaxOf(found.info);
  state.vassalInfo.set(found.vassal.uid, {
    lordUid: found.info.lordUid,
    taxMoneyRate: rates.money,
    taxFoodRate: rates.food,
  });
  const online = state.players.get(found.vassal.uid);
  if (online) {
    const changed = [];
    if (rates.money !== current.money) changed.push(`对钱税率 ${rates.money}%`);
    if (rates.food !== current.food) changed.push(`对粮税率 ${rates.food}%`);
    send(online.ws, {
      t: 'toast',
      text: `宗主 ${p.name} 将你的附庸税率调整为 ${changed.length ? changed.join('、') : vassalTaxText(rates)}`,
    });
  }
  send(p.ws, {
    t: 'vassal-action-result',
    ok: true,
    action: 'tax',
    text: `已将 ${found.vassal.name} 的税率调整为 ${vassalTaxText(rates)}`,
  });
  broadcastRelations();
  saveRoundSnapshotNow();
}

/**
 * 剥夺领地：把 fromUid 名下全部城池、城池建筑和在建工程转给 toUid。
 * 复制分封的反向操作，保证宗主城池数与收益系数（按统一副城衰减重新计算）和在建工程都同步变化。
 */
function transferAllCities(fromUid, toUid) {
  const target = state.players.get(toUid) || state.roundProfiles.get(toUid);
  if (!target || fromUid === toUid) return { count: 0, names: [], seized: { money: 0, food: 0, troops: 0 } };
  const cityIds = ownedCityIdsOf(fromUid);
  const cities = cityIds.map((cityId) => mapCities().find((city) => city.id === cityId)).filter(Boolean);
  if (!cities.length) return { count: 0, names: [], seized: { money: 0, food: 0, troops: 0 } };
  // 钱粮兵已经记在每座城自己的库存里，随城池归属一起转移；这里只汇总用于提示。
  const seized = { money: 0, food: 0, troops: 0 };
  for (const city of cities) {
    const stock = cityStockOf(city.id);
    for (const key of ['money', 'food', 'troops']) seized[key] += Math.max(0, Number(stock[key]) || 0);
  }

  // 建筑整体随领地转移；被剥夺者失去全部城池后，建筑不应继续留在其名下。
  const fromBuildings = state.roundBuildings.get(fromUid) || [];
  const toBuildings = state.roundBuildings.get(toUid) || [];
  state.roundBuildings.set(toUid, toBuildings.concat(fromBuildings));
  state.roundBuildings.set(fromUid, []);

  const fromQueue = state.roundBuildQueue.get(fromUid) || [];
  const toQueue = state.roundBuildQueue.get(toUid) || [];
  state.roundBuildQueue.set(fromUid, []);
  for (const pending of fromQueue) {
    const timer = state.buildTimerByKey.get(pending.key);
    if (timer) {
      clearTimeout(timer);
      state.buildTimers.delete(timer);
      state.buildTimerByKey.delete(pending.key);
    }
    toQueue.push(pending);
    scheduleBuildCompletion(toUid, pending);
  }
  state.roundBuildQueue.set(toUid, toQueue);

  for (const city of cities) {
    unbindCityFromPlayer(city.id);
    bindCityToPlayer(target, city.id);
  }

  const vassalProfile = state.roundProfiles.get(fromUid);
  if (vassalProfile) {
    vassalProfile.cityId = '';
    vassalProfile.cityIds = [];
  }
  const lordProfile = state.roundProfiles.get(toUid);
  if (lordProfile) {
    lordProfile.cityId = playerCity(target)?.id || '';
    lordProfile.cityIds = playerCities(target).map((city) => city.id);
  }

  const onlineLord = state.players.get(toUid);
  if (onlineLord) onlineLord.dailyOutput = dailyProductionOf(onlineLord);
  const onlineVassal = state.players.get(fromUid);
  if (onlineVassal) onlineVassal.dailyOutput = dailyProductionOf(onlineVassal);

  return { count: cities.length, names: cities.map((city) => city.name), seized };
}

/**
 * 被剥夺后把当事人剩余的钱粮兵显式清零。
 * 城池库存正常会随领地转移给宗主；这里兜底处理转移失败或仍有残留城池的情况，
 * 同时重建玩家资源视图，保证下发的总资源立即为 0。
 */
function zeroPlayerStockResources(uid) {
  if (uid === undefined || uid === null || uid === '') return;
  for (const cityId of ownedCityIdsOf(uid)) {
    const stock = cityStockOf(cityId);
    stock.money = 0;
    stock.food = 0;
    stock.troops = 0;
  }
  state.roundResources.set(uid, createPlayerResourceView(uid));
}

/**
 * 剥夺 / 退出时统计附庸各城库存合计（钱粮兵已随城转移，不再二次搬账）。
 * 荣誉与账号氪金余额不参与转移。
 */
function storedCityStockTotal(uid) {
  const seized = { money: 0, food: 0, troops: 0 };
  for (const cityId of ownedCityIdsOf(uid)) {
    const stock = cityStockOf(cityId);
    for (const key of ['money', 'food', 'troops']) seized[key] += Math.max(0, Number(stock[key]) || 0);
  }
  return seized;
}

/** 宗主支付配置费用后剥夺附庸身份，并把其领地与钱粮兵收归宗主 */
function depriveVassal(p, msg) {
  if (state.phase !== 'playing') return send(p.ws, { t: 'toast', text: '对局未在进行中' });
  const found = directVassalOf(p, msg.vassalId);
  if (found.error) return send(p.ws, { t: 'vassal-action-result', ok: false, action: 'deprive', text: found.error });
  const cost = vassalCostOf('depriveCost');
  const costLabel = costTextOf(cost);
  if (!canAffordCost(p.uid, cost)) {
    return send(p.ws, {
      t: 'vassal-action-result',
      ok: false,
      action: 'deprive',
      text: `剥夺需要支付 ${costLabel}，当前资源不足，无法剥夺`,
      cost,
    });
  }
  payCost(p.uid, cost);
  const vassalName = found.vassal.name;
  const moved = transferAllCities(found.vassal.uid, p.uid);
  // 领地正常会带走全部城池库存；仍显式把被剥夺者剩余的钱粮兵清零
  zeroPlayerStockResources(found.vassal.uid);
  const seized = moved.seized || { money: 0, food: 0, troops: 0 };
  detachVassal(found.vassal.uid);
  state.roundDeprived.add(found.vassal.uid);
  const parts = [];
  if (moved.count) parts.push(`${moved.count} 座城池（${moved.names.join('、')}）`);
  const lootParts = [];
  if (seized.money) lootParts.push(`钱 ${seized.money}`);
  if (seized.food) lootParts.push(`粮 ${seized.food}`);
  if (seized.troops) lootParts.push(`兵 ${seized.troops}`);
  if (lootParts.length) parts.push(lootParts.join('、'));
  const seizedText = parts.length ? `，收走其 ${parts.join('，以及')}，全部转归你名下` : '，对方当前没有城池和钱粮兵';
  const text = `${p.name} ${payPhrase(cost)}，剥夺了 ${vassalName} 的附庸身份${seizedText}`;
  sendTo(roundPlayerList(), { t: 'sys', text });
  const online = state.players.get(found.vassal.uid);
  if (online) {
    send(online.ws, {
      t: 'vassal-deprived',
      text: `宗主 ${p.name} ${payPhrase(cost)}，剥夺了你的附庸身份，并收走了你的 ${parts.length ? parts.join('、') : '全部领地与钱粮兵'}。本局你无法再进行建造、攻打、计谋、附属、部队、商店与「我的」操作。`,
    });
  }
  send(p.ws, { t: 'vassal-action-result', ok: true, action: 'deprive', text, cost, cities: moved.names, cityCount: moved.count, loot: seized });
  broadcastRelations();
  broadcastResources();
  saveRoundSnapshotNow();
  checkHegemonyVictory();
}

/** 附庸支付配置费用后主动叛乱，解除自己的附庸身份 */
function rebelAgainstLord(p) {
  if (state.phase !== 'playing') return send(p.ws, { t: 'toast', text: '对局未在进行中' });
  const info = state.vassalInfo.get(p.uid);
  if (!info) {
    return send(p.ws, { t: 'vassal-rebel-result', ok: false, text: '你当前不是任何人的附庸' });
  }
  const lord = relationProfile(info.lordUid);
  if (!lord) {
    return send(p.ws, { t: 'vassal-rebel-result', ok: false, text: '宗主已不在本局' });
  }
  const cost = vassalCostOf('rebelCost');
  const costLabel = costTextOf(cost);
  if (!canAffordCost(p.uid, cost)) {
    return send(p.ws, {
      t: 'vassal-rebel-result',
      ok: false,
      text: `叛乱需要支付 ${costLabel}，当前资源不足，无法叛乱`,
      cost,
    });
  }
  payCost(p.uid, cost);
  // 叛乱的附庸自己名下的附庸保持不变；只切断与宗主这一层关系
  detachVassal(p.uid);
  const text = `${p.name} ${payPhrase(cost)}发动叛乱，脱离宗主 ${lord.name}，不再向其缴税`;
  sendTo(roundPlayerList(), { t: 'sys', text });
  const lordOnline = state.players.get(info.lordUid);
  if (lordOnline) {
    send(lordOnline.ws, {
      t: 'toast',
      text: `${p.name} ${payPhrase(cost)}发动叛乱，已脱离你的附庸关系`,
    });
  }
  send(p.ws, {
    t: 'vassal-rebel-result',
    ok: true,
    text,
    cost,
    money: Math.max(0, Math.floor(Number(ensureRoundResources(p.uid).money) || 0)),
  });
  broadcastRelations();
  broadcastResources();
  saveRoundSnapshotNow();
}

/** 把待处理的征调推给附庸（在线才发） */
function sendVassalOrder(order) {
  if (!order || !state.vassalOrders.has(order.id)) return false;
  if (Date.now() > (Number(order.expiresAt) || 0)) {
    dropVassalOrder(order.id);
    return false;
  }
  const vassal = state.players.get(order.vassalUid);
  if (!vassal || !vassal.ws) return false;
  const lord = relationProfile(order.lordUid);
  if (!lord) {
    dropVassalOrder(order.id);
    return false;
  }
  send(vassal.ws, {
    t: 'vassal-order',
    orderId: order.id,
    lordId: lord.id,
    lordName: lord.name,
    cityId: order.cityId,
    cityName: order.cityName,
    targetCityId: order.cityId,
    targetCityName: order.cityName,
    x: order.target ? order.target.x : -1,
    y: order.target ? order.target.y : -1,
    troops: Math.max(0, Math.round(cityTroopsOfPlayer(order.vassalUid))),
    defyCost: vassalCostOf('defyCost'),
    defyCostMoney: vassalCostOf('defyCost').money,
    decideBy: Number(order.decideBy) || 0,
    expiresAt: order.expiresAt,
  });
  return true;
}

/** 附庸重连/进局时补发未处理的征调 */
function flushVassalOrders(uid) {
  for (const order of state.vassalOrders.values()) {
    if (order.vassalUid === uid) sendVassalOrder(order);
  }
}

/* ------------------------------------------------------------------ */
/* 征调决策窗口：附庸必须在 N 秒内领命 / 抗命，超时按全量领命处理        */
/* ------------------------------------------------------------------ */

function vassalDecisionMs() {
  const secs = Number(cfg().vassalDecisionSeconds);
  return (Number.isFinite(secs) && secs > 0 ? secs : 15) * 1000;
}

function clearVassalOrderTimer(order) {
  if (order && order.timer) {
    clearTimeout(order.timer);
    order.timer = null;
  }
}

function dropVassalOrder(orderId) {
  const order = state.vassalOrders.get(orderId) || null;
  if (!order) return null;
  clearVassalOrderTimer(order);
  state.vassalOrders.delete(orderId);
  return order;
}

/** 征调状态回执给宗主：pending / obeyed / defied / dispatched，客户端据此把按钮显示成「待回应 / 领命 / 抗命」 */
function notifyVassalOrderStatus(order, status) {
  if (!order) return;
  const lord = state.players.get(order.lordUid);
  if (!lord) return;
  const vassal = relationProfile(order.vassalUid) || {};
  send(lord.ws, {
    t: 'vassal-order-status',
    orderId: order.id,
    vassalId: vassal.id || '',
    vassalUid: order.vassalUid,
    status,
    targetCityId: order.cityId,
    targetCityName: order.cityName,
  });
}

/** 超时未决策：视为全量领命（所有有兵的城池按满兵登记），等宗主出征时随军出发 */
function autoVassalOrderTimeout(orderId) {
  const order = state.vassalOrders.get(orderId);
  if (!order || order.status !== 'pending') return;
  const vassal = relationProfile(order.vassalUid);
  if (!vassal) {
    dropVassalOrder(orderId);
    return;
  }
  const sources = [];
  for (const cityId of ownedCityIdsOf(order.vassalUid)) {
    const troops = troopsOfCity(cityId);
    if (troops > 0) sources.push({ type: 'city', cityId, troops });
  }
  order.status = sources.length ? 'obeyed' : 'defied';
  order.sources = sources;
  order.autoObey = true;
  order.decidedAt = Date.now();
  clearVassalOrderTimer(order);
  order.expiresAt = Date.now() + 10 * 60 * 1000;
  notifyVassalOrderStatus(order, order.status);
  const lordName = (relationProfile(order.lordUid) || {}).name || '宗主';
  const text = sources.length
    ? `${vassal.name} 15 秒内没有回应，已按全量领命：${sources.length} 座城池的兵待宗主 ${lordName} 出征「${order.cityName}」时随军出发`
    : `${vassal.name} 15 秒内没有回应，且没有可出兵的城池`;
  const online = state.players.get(order.vassalUid);
  if (online) send(online.ws, { t: 'vassal-order-result', ok: true, action: 'obey', auto: true, text });
  sendTo(roundPlayerList(), { t: 'sys', text });
  saveRoundSnapshotNow();
}

function startVassalOrderTimer(order) {
  clearVassalOrderTimer(order);
  const decisionMs = vassalDecisionMs();
  order.decideBy = order.createdAt + decisionMs;
  const delay = Math.max(0, order.decideBy - Date.now());
  order.timer = setTimeout(() => autoVassalOrderTimeout(order.id), delay);
  if (order.timer && order.timer.unref) order.timer.unref();
}

/**
 * 宗主征调附庸：由宗主指定这次要攻打的城池，附庸在自己的征调面板里选择出兵城池与数量。
 * 附庸没有兵力时直接告知无需征调。
 */
function requestVassalSupport(p, msg) {
  if (state.phase !== 'playing') return send(p.ws, { t: 'toast', text: '对局未在进行中' });
  const found = directVassalOf(p, msg.vassalId);
  if (found.error) return send(p.ws, { t: 'vassal-action-result', ok: false, action: 'mobilize', text: found.error });
  if (state.roundLeft.has(found.vassal.uid)) {
    return send(p.ws, { t: 'vassal-action-result', ok: false, action: 'mobilize', text: '该附庸已退出本局' });
  }
  const map = roomMap();
  if (!map) return send(p.ws, { t: 'vassal-action-result', ok: false, action: 'mobilize', text: '当前地图不可用' });
  const targetCityId = String(msg.targetCityId || msg.cityId || '');
  const targetCity = map.cities.find((item) => item && item.id === targetCityId) || null;
  if (!targetCity) {
    return send(p.ws, {
      t: 'vassal-action-result',
      ok: false,
      action: 'mobilize',
      text: '请先在攻打面板里点选要攻打的城池，再征调附庸',
    });
  }
  const target = cityCore(map, targetCity);
  if (!target) {
    return send(p.ws, { t: 'vassal-action-result', ok: false, action: 'mobilize', text: `「${targetCity.name}」没有核心点，无法征调` });
  }
  const owner = cityOwnerOf(targetCity.id);
  if (owner && owner.uid && factionRootUid(owner.uid) === factionRootUid(p.uid)) {
    return send(p.ws, {
      t: 'vassal-action-result',
      ok: false,
      action: 'mobilize',
      text: `「${targetCity.name}」属于本方势力，不能征调附庸来攻打`,
    });
  }
  if ([...state.battles.values()].some((b) => b && b.cityId === targetCity.id)) {
    return send(p.ws, {
      t: 'vassal-action-result',
      ok: false,
      action: 'mobilize',
      text: `「${targetCity.name}」正在交战中，暂时不能征调`,
    });
  }
  const troops = Math.max(0, Math.round(cityTroopsOfPlayer(found.vassal.uid)));
  if (troops <= 0) {
    return send(p.ws, {
      t: 'vassal-action-result',
      ok: false,
      action: 'mobilize',
      text: `${found.vassal.name} 当前没有兵力，无需征调`,
    });
  }
  // 同一附庸已有待处理的征调：目标没变就重新下发一次，目标变了就用新目标替换旧征调，
  // 避免宗主改了攻打目标后附庸面板还停在旧城池上。
  let superseded = null;
  for (const order of state.vassalOrders.values()) {
    if (order.vassalUid !== found.vassal.uid) continue;
    if (order.cityId === targetCity.id) {
      if (order.status === 'obeyed') {
        return send(p.ws, {
          t: 'vassal-action-result',
          ok: true,
          action: 'mobilize',
          orderId: order.id,
          text: `${found.vassal.name} 已领命：你出征「${order.cityName}」时其部队会随军出发`,
        });
      }
      order.createdAt = Date.now();
      order.status = 'pending';
      order.expiresAt = Date.now() + 10 * 60 * 1000;
      startVassalOrderTimer(order);
      const delivered = sendVassalOrder(order);
      notifyVassalOrderStatus(order, 'pending');
      send(p.ws, {
        t: 'vassal-action-result',
        ok: true,
        action: 'mobilize',
        orderId: order.id,
        text: delivered
          ? `已重新向 ${found.vassal.name} 下发征调（目标仍是「${order.cityName}」），等待其选择领命或抗命`
          : `已保留对 ${found.vassal.name} 的征调（进攻「${order.cityName}」），对方上线后会收到通知`,
      });
      return;
    }
    superseded = order;
    break;
  }
  if (superseded) {
    // 换了目标且之前已有领命 / 抗命记录：把旧承诺作废，并提示附庸重新选择出兵城池
    const supersededOnline = state.players.get(superseded.vassalUid);
    if (supersededOnline && (superseded.status === 'obeyed' || superseded.status === 'defied')) {
      send(supersededOnline.ws, {
        t: 'toast',
        text: `宗主改为攻打「${targetCity.name}」，之前对「${superseded.cityName}」的${superseded.status === 'obeyed' ? '领命' : '抗命'}记录已重置，请重新选择要出兵的城池`,
      });
    }
    dropVassalOrder(superseded.id);
  }
  const orderId = `VO-${state.nextVassalOrderId++}`;
  const order = {
    id: orderId,
    lordUid: p.uid,
    vassalUid: found.vassal.uid,
    cityId: targetCity.id,
    cityName: targetCity.name || '目标城池',
    target,
    status: 'pending',
    sources: [],
    decidedAt: 0,
    createdAt: Date.now(),
    expiresAt: Date.now() + 10 * 60 * 1000,
  };
  state.vassalOrders.set(orderId, order);
  startVassalOrderTimer(order);
  const delivered = sendVassalOrder(order);
  notifyVassalOrderStatus(order, 'pending');
  send(p.ws, {
    t: 'vassal-action-result',
    ok: true,
    action: 'mobilize',
    orderId,
    text: delivered
      ? superseded
        ? `已把对 ${found.vassal.name} 的征调目标改为「${order.cityName}」，等待其选择领命或抗命`
        : `已向 ${found.vassal.name} 发出征调，让其进攻「${order.cityName}」，等待其选择领命或抗命`
      : `已记录对 ${found.vassal.name} 的征调（进攻「${order.cityName}」），对方上线后会收到通知`,
  });
  const online = state.players.get(found.vassal.uid);
  if (online) send(online.ws, { t: 'toast', text: `${p.name} 征调你出兵进攻「${order.cityName}」` });
}

/** 附庸回应征调：领命出兵 / 支付抗命费用后拒绝 */
function resolveVassalOrder(p, msg) {
  const orderId = String(msg.orderId || '');
  const order = state.vassalOrders.get(orderId);
  if (!order) return send(p.ws, { t: 'vassal-order-result', ok: false, action: '', text: '这次征调已失效' });
  if (order.vassalUid !== p.uid) return send(p.ws, { t: 'vassal-order-result', ok: false, action: '', text: '只有被征调的附庸可以回应' });
  if (Date.now() > (Number(order.expiresAt) || 0)) {
    dropVassalOrder(orderId);
    return send(p.ws, { t: 'vassal-order-result', ok: false, action: '', text: '征调已超时' });
  }
  const action = String(msg.action || '');
  const lord = relationProfile(order.lordUid);
  const lordOnline = state.players.get(order.lordUid);
  if (!lord) {
    dropVassalOrder(orderId);
    return send(p.ws, { t: 'vassal-order-result', ok: false, action, text: '宗主已不在本局' });
  }

  if (action === 'obey') {
    const map = roomMap();
    if (!map) return send(p.ws, { t: 'vassal-order-result', ok: false, action: 'obey', text: '当前地图不可用' });
    const targetCity = map.cities.find((item) => item && item.id === order.cityId) || null;
    const target = targetCity ? (cityCore(map, targetCity) || order.target || null) : null;
    if (!targetCity || !target) {
      dropVassalOrder(orderId);
      return send(p.ws, { t: 'vassal-order-result', ok: false, action: 'obey', text: '征调的目标城池已不可用' });
    }
    const targetOwner = cityOwnerOf(targetCity.id);
    if (targetOwner && targetOwner.uid && factionRootUid(targetOwner.uid) === factionRootUid(p.uid)) {
      return send(p.ws, {
        t: 'vassal-order-result',
        ok: false,
        action: 'obey',
        text: `「${targetCity.name}」属于本方势力，不能进攻`,
      });
    }
    if ([...state.battles.values()].some((b) => b && b.cityId === targetCity.id)) {
      return send(p.ws, {
        t: 'vassal-order-result',
        ok: false,
        action: 'obey',
        text: `「${targetCity.name}」正在交战中，暂时不能出兵`,
      });
    }

    // 附庸在自己面板里勾选的出兵城池：先整体校验，任何一项不合法都不发兵
    const sources = normalizeAttackSources(msg.sources);
    if (!sources.length) {
      return send(p.ws, {
        t: 'vassal-order-result',
        ok: false,
        action: 'obey',
        text: '请勾选要出兵的城池并填写数量',
      });
    }
    const owned = ownedCityIdsOf(p.uid);
    const occupiedCityIds = new Set([...state.battles.values()].map((b) => b.cityId));
    const plans = [];
    const seenCity = new Set();
    for (const src of sources) {
      if (src.type !== 'city') {
        return send(p.ws, { t: 'vassal-order-result', ok: false, action: 'obey', text: '征调只能从自己的城池出兵' });
      }
      if (seenCity.has(src.cityId)) {
        return send(p.ws, { t: 'vassal-order-result', ok: false, action: 'obey', text: '同一座城池只能选择一次' });
      }
      seenCity.add(src.cityId);
      const origin = map.cities.find((item) => item && item.id === src.cityId);
      if (!origin) {
        return send(p.ws, { t: 'vassal-order-result', ok: false, action: 'obey', text: '选择的城池不存在' });
      }
      if (!owned.includes(src.cityId)) {
        return send(p.ws, {
          t: 'vassal-order-result',
          ok: false,
          action: 'obey',
          text: `「${origin.name}」不是你的城池，不能从这里出兵`,
        });
      }
      if (occupiedCityIds.has(src.cityId)) {
        return send(p.ws, {
          t: 'vassal-order-result',
          ok: false,
          action: 'obey',
          text: `「${origin.name}」正在交战，暂时不能出兵`,
        });
      }
      const from = cityCore(map, origin);
      if (!from) {
        return send(p.ws, { t: 'vassal-order-result', ok: false, action: 'obey', text: `「${origin.name}」没有设置核心点` });
      }
      const route = shortestPath(map, from, target);
      if (!route || route.length < 2) {
        return send(p.ws, {
          t: 'vassal-order-result',
          ok: false,
          action: 'obey',
          text: `「${origin.name}」找不到通往「${targetCity.name}」的行军路线`,
        });
      }
      const stock = troopsOfCity(src.cityId);
      if (src.troops > stock) {
        return send(p.ws, {
          t: 'vassal-order-result',
          ok: false,
          action: 'obey',
          text: `「${origin.name}」只有 ${stock} 兵，不能超出城池兵力出兵`,
        });
      }
      plans.push({ city: origin, route, troops: src.troops });
    }

    // 领命只是登记承诺：等宗主真正发起出征时，这些城池才出兵随军进攻
    order.status = 'obeyed';
    order.sources = plans.map((plan) => ({ type: 'city', cityId: plan.city.id, troops: plan.troops }));
    order.decidedAt = Date.now();
    clearVassalOrderTimer(order);
    order.expiresAt = Date.now() + 10 * 60 * 1000;
    notifyVassalOrderStatus(order, 'obeyed');
    const dispatched = plans.map((plan) => `「${plan.city.name}」${plan.troops}`);
    const text = `${p.name} 领命：从 ${dispatched.join('、')} 兵待宗主 ${lord.name} 出征「${targetCity.name}」时随军进攻；攻下的城池归宗主 ${lord.name}`;
    sendTo(roundPlayerList(), { t: 'sys', text });
    send(p.ws, { t: 'vassal-order-result', ok: true, action: 'obey', text });
    if (lordOnline) send(lordOnline.ws, { t: 'vassal-order-result', ok: true, action: 'obey', text });
    broadcastRelations();
    saveRoundSnapshotNow();
    return;
  }

  if (action === 'defy') {
    const cost = vassalCostOf('defyCost');
    const costLabel = costTextOf(cost);
    if (!canAffordCost(p.uid, cost)) {
      return send(p.ws, {
        t: 'vassal-order-result',
        ok: false,
        action: 'defy',
        text: `抗命需要支付 ${costLabel}，当前资源不足，无法抗命`,
        cost,
      });
    }
    payCost(p.uid, cost);
    notifyVassalOrderStatus(order, 'defied');
    dropVassalOrder(orderId);
    const text = `${p.name} ${payPhrase(cost)}抗命，未派兵驰援 ${lord.name}`;
    sendTo(roundPlayerList(), { t: 'sys', text });
    send(p.ws, { t: 'vassal-order-result', ok: true, action: 'defy', text });
    if (lordOnline) send(lordOnline.ws, { t: 'vassal-order-result', ok: true, action: 'defy', text });
    broadcastResources();
    broadcastRelations();
    saveRoundSnapshotNow();
    return;
  }

  return send(p.ws, { t: 'vassal-order-result', ok: false, action, text: '请选择领命或抗命' });
}

function finishBattle(battle, attackerTroops, defenderTroops, now, timedOut = false) {
  if (!state.battles.has(battle.id)) return;
  state.battles.delete(battle.id);

  const attackerMarch = state.marches.get(battle.attackerMarchId);
  const defenderMarch = battle.defenderMarchId ? state.marches.get(battle.defenderMarchId) : null;
  const defender = battle.defender || {};
  // 胜负只看交战结束时的剩余兵力：一方归零则另一方胜；交战时长到点双方都还有兵时，
  // 剩余多的一方获胜（相等判守方守住）。归零的战败方本来就没有残兵；到点未决出归零时，
  // 攻方带残兵撤退，保证「损失 = 每秒递减的兵」不会凭空多损失。
  const attackerWon = attackerTroops > defenderTroops;
  if (attackerWon) defenderTroops = 0;
  else if (!timedOut) attackerTroops = 0;

  // 攻方剩余兵力：原始攻方与攻方援军按投入比例分兵。
  // 即使原始攻方兵已归零、只剩援军，战果仍归发起进攻者，援军不能占城。
  let attackerShare = Math.max(0, attackerTroops);
  let attackerSupportShare = 0;
  const attackerSupportTotal = Math.max(0, Number(battle.attackerSupportTotal) || 0);
  if (attackerSupportTotal > 0 && attackerTroops > 0) {
    const base = Math.max(1, Number(battle.attackerSplitBase) || Number(battle.attackerOwnInitial) || 1);
    attackerShare = Math.min(
      attackerTroops,
      Math.floor((attackerTroops * base) / (base + attackerSupportTotal)),
    );
    attackerSupportShare = Math.max(0, attackerTroops - attackerShare);
  }

  // 守方剩余兵力：支援部队按加入前的守军/援军比例分兵，援军带自己的那份返程
  let defenderShare = Math.max(0, defenderTroops);
  let supportShare = 0;
  if (battle.supportTotal > 0 && defenderTroops > 0) {
    const base = Math.max(1, Number(battle.supportBase) || 1);
    const totalSupport = Math.max(1, Number(battle.supportTotal) || 1);
    defenderShare = Math.min(defenderTroops, Math.floor((defenderTroops * base) / (base + totalSupport)));
    supportShare = Math.max(0, defenderTroops - defenderShare);
  }

  let defenderContinues = false;
  if (defenderMarch) {
    // 野外遭遇：被追击方若还有剩余兵力，继续奔向原目标城池；
    // 城池战中的守军/援军则按原规则返程
    if (battle.field) {
      if (battle.encounter) {
        // 非核心格遭遇战：胜方留在原地驻守，不继续攻城/返程
        if (defenderShare > 0) {
          garrisonMarchAtCell(defenderMarch, battle.target, defenderShare, now);
        } else {
          state.marches.delete(defenderMarch.id);
        }
      } else if (defenderShare > 0) {
        defenderContinues = resumeMarchTowardCity(defenderMarch, defenderShare, now, battle.target);
        if (!defenderContinues) beginReturn(defenderMarch, defenderShare, now);
      } else {
        state.marches.delete(defenderMarch.id);
      }
    } else if (defenderShare > 0) {
      beginReturn(defenderMarch, defenderShare, now);
    } else {
      state.marches.delete(defenderMarch.id);
    }
  } else if (defender.uid) {
    setDefenderTroops(defender.uid, defenderShare);
  } else if (battle.neutral) {
    // 无主城的守军是城池自带的兵：战败后要把剩余守军写回城里，不能永远保持满兵
    const neutral = state.neutralCities.get(battle.cityId);
    if (neutral) neutral.troops = Math.max(0, defenderShare);
  }

  if (attackerMarch && state.marches.has(attackerMarch.id)) {
    if (attackerWon && attackerShare > 0) {
      if (battle.encounter) garrisonMarchAtCell(attackerMarch, battle.target, attackerShare, now);
      else beginReturn(attackerMarch, attackerShare, now);
    } else if (timedOut && attackerTroops > 0) {
      // 到点未分出归零：攻方带残兵撤退，损失只剩每秒递减掉的兵
      beginReturn(attackerMarch, attackerTroops, now);
    } else state.marches.delete(attackerMarch.id);
  }

  // 守方援军：按各自投入占比分返程兵力；守方输了就全部损失
  const supportIds = Array.isArray(battle.supportMarchIds) ? battle.supportMarchIds : [];
  const supportMarches = supportIds.map((id) => state.marches.get(id)).filter(Boolean);
  const supportTotal = supportMarches.reduce((sum, m) => sum + Math.max(0, Number(m.initialTroops) || 0), 0);
  for (const march of supportMarches) {
    if (supportShare <= 0 || supportTotal <= 0) {
      state.marches.delete(march.id);
      continue;
    }
    const share = Math.max(0, Math.floor((supportShare * Math.max(0, Number(march.initialTroops) || 0)) / supportTotal));
    beginReturn(march, share, now);
  }

  // 攻方援军：只带回自己那份残兵；战果和城池归属仍记给 battle.attacker
  const attackerSupportIds = Array.isArray(battle.attackerSupportMarchIds) ? battle.attackerSupportMarchIds : [];
  const attackerSupportMarches = attackerSupportIds.map((id) => state.marches.get(id)).filter(Boolean);
  const attackerSupportActual = attackerSupportMarches.reduce(
    (sum, m) => sum + Math.max(0, Number(m.initialTroops) || 0),
    0,
  );
  for (const march of attackerSupportMarches) {
    if ((!attackerWon && !timedOut) || attackerSupportShare <= 0 || attackerSupportActual <= 0) {
      state.marches.delete(march.id);
      continue;
    }
    const share = Math.max(
      0,
      Math.floor((attackerSupportShare * Math.max(0, Number(march.initialTroops) || 0)) / attackerSupportActual),
    );
    beginReturn(march, share, now);
  }

  const winner = attackerWon ? battle.attacker?.name || '攻方' : battle.defender?.name || '守方';
  const attackerRetreat = !attackerWon && timedOut && attackerTroops > 0
    ? `，攻方残兵 ${attackerTroops} 撤退`
    : '';
  let text;
  if (battle.encounter) {
    const place = battle.target ? `(${battle.target.x}, ${battle.target.y})` : '野外';
    const survivor = attackerWon ? attackerShare : defenderShare;
    text = `野外遭遇战结束：${winner}在${place}获胜，剩余 ${survivor} 兵驻守该格${attackerRetreat}`;
  } else if (attackerWon) {
    text =
      attackerSupportTotal > 0
        ? `「${battle.cityName}」交战结束：${winner}攻下守军，剩余 ${attackerTroops} 兵返程（攻方 ${attackerShare}、援军 ${attackerSupportShare}）`
        : `「${battle.cityName}」交战结束：${winner}攻下守军，剩余 ${attackerTroops} 兵返程`;
  } else if (battle.field && defenderContinues) {
    text = `野外遭遇战结束：${winner}剩余 ${defenderShare} 兵，继续向「${defenderMarch.targetCityName}」行军${attackerRetreat}`;
  } else {
    text = `「${battle.cityName}」交战结束：${winner}守住了城池，守军剩余 ${defenderShare} 兵${attackerRetreat}`;
  }
  sendTo(roundPlayerList(), { t: 'sys', text });
  if (attackerWon && !battle.field) {
    // 征调部队替宗主出战：占城归属按 claimUid 记给宗主，而不是实际带兵的附庸
    const claimUid = (attackerMarch && attackerMarch.claimUid) || battle.attacker?.uid || '';
    if (battle.neutral) captureNeutralCity(battle.cityId, claimUid);
    else openVassalOffer(battle, claimUid);
  }
  broadcastResources();
  broadcastMarchState();
}

function spawnSupportForBattle(battle, defenderUid, now) {
  // 附属关系还没有正式协议，这里先保留服务器自动派援军的入口；
  // 关系数据接入后，按关系把对应城池的援军沿最短路径发往 battle.target 即可。
  if (!defenderUid) return;
  const relations = new Set();
  const vassals = state.vassals && state.vassals.get ? state.vassals.get(defenderUid) : null;
  if (vassals) for (const uid of vassals) relations.add(uid);
  if (state.vassals) {
    for (const [lordUid, set] of state.vassals) {
      if (set && set.has && set.has(defenderUid)) relations.add(lordUid);
    }
  }
  if (!relations.size) return;

  const map = roomMap();
  if (!map) return;
  for (const uid of relations) {
    const p = state.players.get(uid);
    if (!p || uid === battle.attacker?.uid) continue;
    const city = playerCity(p);
    const from = cityCore(map, city);
    if (!from) continue;
    const available = cityTroopsOfPlayer(uid);
    const sendCount = Math.max(1, Math.floor(available * 0.5));
    if (sendCount <= 0 || sendCount > available) continue;
    const path = shortestPath(map, from, battle.target);
    if (!path) continue;
    const speedMs = cfg().marchSecondsPerTile * 1000;
    const duration = Math.max(1, path.length - 1) * speedMs;
    const id = `M-${String(state.nextMarchId++).padStart(3, '0')}`;
    const march = {
      id,
      uid,
      playerId: p.id,
      playerName: p.name,
      color: p.color || '#3fe0c8',
      role: 'support',
      supportSide: 'defender',
      status: 'marching',
      targetCityId: battle.cityId,
      targetCityName: battle.cityName,
      target: battle.target,
      home: from,
      homeCityName: city.name || '',
      from,
      path,
      speedMs,
      startAt: now,
      arriveAt: now + duration,
      travelMs: duration,
      troops: sendCount,
      initialTroops: sendCount,
      battleId: '',
    };
    addTroopsToPlayer(uid, -sendCount);
    state.marches.set(id, march);
    send(p.ws, { t: 'toast', text: `「${battle.cityName}」遭到攻击，你的城池已派出 ${sendCount} 兵支援` });
  }
}

/**
 * 攻方驰援：宗主发起进攻时，名下附庸自动派出一半兵力加入攻方。
 * 战果始终归属发起进攻者，援军只带回自己那份残兵，不能占城。
 */
function spawnAttackerSupportForBattle(battle, attackerUid, now) {
  const vassals = state.vassals.get(attackerUid);
  if (!vassals || !vassals.size) return;
  const map = roomMap();
  if (!map || !battle.target) return;
  for (const uid of vassals) {
    const p = state.players.get(uid);
    if (!p || !p.ws || uid === battle.defender?.uid) continue;
    const city = playerCity(p);
    const from = cityCore(map, city);
    if (!from) continue;
    const available = cityTroopsOfPlayer(uid);
    const sendCount = Math.max(1, Math.floor(available * 0.5));
    if (sendCount <= 0 || sendCount > available) continue;
    const path = shortestPath(map, from, battle.target);
    if (!path) continue;
    const speedMs = cfg().marchSecondsPerTile * 1000;
    const duration = Math.max(1, path.length - 1) * speedMs;
    const id = `M-${String(state.nextMarchId++).padStart(3, '0')}`;
    const march = {
      id,
      uid,
      playerId: p.id,
      playerName: p.name,
      color: p.color || '#3fe0c8',
      role: 'support',
      supportSide: 'attacker',
      status: 'marching',
      targetCityId: battle.cityId,
      targetCityName: battle.cityName,
      target: battle.target,
      home: from,
      homeCityName: city.name || '',
      from,
      path,
      speedMs,
      startAt: now,
      arriveAt: now + duration,
      travelMs: duration,
      troops: sendCount,
      initialTroops: sendCount,
      battleId: '',
    };
    addTroopsToPlayer(uid, -sendCount);
    state.marches.set(id, march);
    send(p.ws, { t: 'toast', text: `宗主进攻「${battle.cityName}」，你已派出 ${sendCount} 兵驰援` });
  }
}

/** 把一支部队并入守方（城池援军或野外遭遇的援军），交战按新兵力重新计时 */
function addSupportToBattle(march, battle, now) {
  const counts = battleCountsAt(battle, now);
  battle.attackerTroops = counts.attacker;
  battle.defenderTroops = counts.defender;
  if (counts.attacker <= 0 || counts.defender <= 0) {
    finishBattle(battle, counts.attacker, counts.defender, now);
    beginReturn(march, march.troops, now);
    return;
  }

  const defenderBefore = counts.defender;
  battle.supportBase = defenderBefore;
  battle.supportTotal = (Number(battle.supportTotal) || 0) + march.troops;
  battle.initialAttacker = counts.attacker;
  battle.initialDefender = defenderBefore + march.troops;
  battle.attackerTroops = counts.attacker;
  battle.defenderTroops = defenderBefore + march.troops;
  battle.startedAt = now;
  battle.durationMs = cfg().battleSeconds * 1000;
  battle.supportMarchIds.push(march.id);
  march.status = 'fighting';
  march.battleId = battle.id;
  march.chaseTargetId = '';
  const where = battle.field ? `「野战」(${battle.target?.x},${battle.target?.y})` : `「${battle.cityName}」`;
  sendTo(roundPlayerList(), {
    t: 'sys',
    text: `援军抵达${where}，${march.playerName} 的 ${march.troops} 兵加入守军，交战重新计算`,
  });
  broadcastMarchState();
}

/** 把攻方援军并入攻方，交战按新兵力重新计时；战果仍记给原始发起进攻者 */
function addAttackerSupportToBattle(march, battle, now) {
  const counts = battleCountsAt(battle, now);
  battle.attackerTroops = counts.attacker;
  battle.defenderTroops = counts.defender;
  if (counts.attacker <= 0 || counts.defender <= 0) {
    finishBattle(battle, counts.attacker, counts.defender, now);
    beginReturn(march, march.troops, now);
    return;
  }

  const attackerBefore = counts.attacker;
  if (!Number(battle.attackerSplitBase)) battle.attackerSplitBase = attackerBefore;
  battle.attackerSupportTotal = (Number(battle.attackerSupportTotal) || 0) + march.troops;
  battle.initialAttacker = attackerBefore + march.troops;
  battle.initialDefender = counts.defender;
  battle.attackerTroops = attackerBefore;
  battle.defenderTroops = counts.defender;
  battle.startedAt = now;
  battle.durationMs = cfg().battleSeconds * 1000;
  battle.attackerSupportMarchIds.push(march.id);
  march.status = 'fighting';
  march.battleId = battle.id;
  march.chaseTargetId = '';
  sendTo(roundPlayerList(), {
    t: 'sys',
    text: `攻方援军抵达「${battle.cityName}」，${march.playerName} 的 ${march.troops} 兵加入进攻，交战重新计算`,
  });
  broadcastMarchState();
}

function joinBattleWithAttackerSupport(march, now) {
  const battle =
    [...state.battles.values()].find((b) => b.cityId === march.targetCityId && b.target && march.target) || null;
  if (!battle) {
    beginReturn(march, march.troops, now);
    return;
  }
  addAttackerSupportToBattle(march, battle, now);
}

function joinBattleWithSupport(march, now) {
  const battle =
    [...state.battles.values()].find((b) => b.cityId === march.targetCityId && b.target && march.target) || null;
  if (!battle) {
    beginReturn(march, march.troops, now);
    return;
  }
  addSupportToBattle(march, battle, now);
}

function startBattle(march, now) {
  const map = roomMap();
  if (!map) {
    beginReturn(march, march.troops, now);
    return;
  }
  // 双城出征时两路部队到达时间可能不同：后到的一路并入已开启的攻方战斗。
  const existingBattle = [...state.battles.values()].find(
    (b) => b.cityId === march.targetCityId && b.target && march.target,
  );
  if (existingBattle) {
    if (existingBattle.attacker && existingBattle.attacker.uid === march.uid) {
      addAttackerSupportToBattle(march, existingBattle, now);
    } else {
      beginReturn(march, march.troops, now);
    }
    return;
  }
  // 先到的一路可能已经攻下该城；后到的一路不再攻打自己的新领地。
  const currentOwner = cityOwnerOf(march.targetCityId);
  if (currentOwner && factionRootUid(currentOwner.uid) === factionRootUid(march.uid)) {
    beginReturn(march, march.troops, now);
    return;
  }
  const defender = cityOwnerOf(march.targetCityId);
  const neutral = !defender ? state.neutralCities.get(march.targetCityId) || null : null;
  const defenderTroops = defender ? cityTroopsOfPlayer(defender.uid) : neutralCityTroops(march.targetCityId);
  if (!defender && defenderTroops <= 0) {
    // 征调部队替宗主攻城：无守军也按 claimUid 归属，城池只归宗主
    const claimUid = march.claimUid || march.uid;
    const claimer = state.players.get(claimUid) || roundProfileOf(claimUid);
    const captured = captureNeutralCity(march.targetCityId, claimUid);
    const claimerName = (claimer && claimer.name) || '';
    sendTo(roundPlayerList(), {
      t: 'sys',
      text: captured
        ? claimUid !== march.uid && claimerName
          ? `「${march.targetCityName}」无守军，${march.playerName} 替宗主 ${claimerName} 将其纳入宗主领地`
          : `「${march.targetCityName}」无守军，${march.playerName} 直接将其纳入领地`
        : `「${march.targetCityName}」没有守军，${march.playerName} 的部队抵达后未遇抵抗，开始返程`,
    });
    beginReturn(march, march.troops, now);
    broadcastResources();
    return;
  }

  const id = `B-${String(state.nextBattleId++).padStart(3, '0')}`;
  const battle = {
    id,
    cityId: march.targetCityId,
    cityName: march.targetCityName,
    target: march.target,
    attacker: { uid: march.uid, id: march.playerId, name: march.playerName },
    defender: defender
      ? { uid: defender.uid, id: defender.id, name: defender.name }
      : { uid: null, id: 'NEUTRAL', name: neutral ? `${neutral.name}中立守军` : '中立守军' },
    neutral: !defender,
    attackerMarchId: march.id,
    attackerTroops: march.troops,
    defenderTroops,
    initialAttacker: march.troops,
    initialDefender: defenderTroops,
    attackerOwnInitial: march.troops,
    attackerSupportMarchIds: [],
    attackerSupportTotal: 0,
    attackerSplitBase: 0,
    startedAt: now,
    durationMs: cfg().battleSeconds * 1000,
    supportMarchIds: [],
    supportBase: 0,
    supportTotal: 0,
  };
  state.battles.set(id, battle);
  march.status = 'fighting';
  march.battleId = id;
  if (defender) setDefenderTroops(defender.uid, defenderTroops);
  if (defenderTroops <= 0) {
    // 玩家城 0 兵：不等交战计时，直接判攻方获胜并进入劫掠/附庸选择
    finishBattle(battle, march.troops, 0, now);
    return;
  }
  sendTo(roundPlayerList(), {
    t: 'sys',
    text: `「${march.targetCityName}」交战开始：${march.playerName} ${march.troops} 兵 对阵 ${
      defender ? defender.name : battle.defender.name
    } ${defenderTroops} 兵`,
  });
  if (defender) spawnSupportForBattle(battle, defender.uid, now);
  spawnAttackerSupportForBattle(battle, march.uid, now);
  broadcastMarchState();
  broadcastResources();
}

/* ------------------------ 追击：每帧跟踪目标 ------------------------ */

function retargetChase(chase, cell, now, changedFlag) {
  const map = roomMap();
  const own = marchCellAt(chase, now) || chase.from;
  if (!map || !own || !cell) {
    beginReturn(chase, chase.troops, now);
    if (changedFlag) changedFlag.value = true;
    return false;
  }
  const path = shortestPath(map, own, cell);
  if (!path || path.length < 1) {
    beginReturn(chase, chase.troops, now);
    if (changedFlag) changedFlag.value = true;
    return false;
  }
  chase.from = own;
  chase.path = path;
  chase.target = { x: cell.x, y: cell.y };
  chase.startAt = now;
  const steps = Math.max(0, path.length - 1);
  chase.arriveAt = now + steps * Math.max(200, Number(chase.speedMs) || 1000);
  chase.travelMs = steps * Math.max(200, Number(chase.speedMs) || 1000);
  if (changedFlag) changedFlag.value = true;
  return true;
}

function tickChases(now, changed) {
  for (const chase of [...state.marches.values()]) {
    if (!state.marches.has(chase.id)) continue;
    if (chase.role !== 'chase' || chase.status !== 'marching') continue;

    const target = chase.chaseTargetId ? state.marches.get(chase.chaseTargetId) : null;
    if (!target) {
      // 目标已被消灭 / 已回城：追击部队回撤（规则 6）
      chase.chaseTargetId = '';
      beginReturn(chase, chase.troops, now);
      changed.value = true;
      continue;
    }

    const ownCell = marchCellAt(chase, now);

    // 目标正在交战：赶到的追击部队加入守方（规则 4）；没到就继续赶路
    if (target.status === 'fighting') {
      const battle = target.battleId ? state.battles.get(target.battleId) : null;
      if (!battle) {
        chase.chaseTargetId = '';
        beginReturn(chase, chase.troops, now);
        changed.value = true;
        continue;
      }
      if (ownCell && hexDistance(ownCell, battle.target) <= CHASE_CONTACT_DISTANCE) {
        addSupportToBattle(chase, battle, now);
        changed.value = true;
        continue;
      }
      if (!chase.target || chase.target.x !== battle.target.x || chase.target.y !== battle.target.y) {
        retargetChase(chase, battle.target, now, changed);
      }
      continue;
    }

    if (target.status !== 'marching' && target.status !== 'returning') {
      chase.chaseTargetId = '';
      beginReturn(chase, chase.troops, now);
      changed.value = true;
      continue;
    }

    // 规则 6：目标被召回并即将抵达出发点。若两者同时到达，就在出发点交战
    if (target.status === 'returning' && now >= (Number(target.arriveAt) || 0) - 1000) {
      const targetPath = pathOfMarch(target);
      const targetDest = targetPath[targetPath.length - 1];
      const chasePath = pathOfMarch(chase);
      const chaseDest = chasePath[chasePath.length - 1];
      const sameDest =
        targetDest && chaseDest && targetDest.x === chaseDest.x && targetDest.y === chaseDest.y;
      if (
        sameDest &&
        Math.abs((Number(chase.arriveAt) || 0) - (Number(target.arriveAt) || 0)) <= 1000
      ) {
        startFieldBattle(chase, target, targetDest, now);
        changed.value = true;
        continue;
      }
    }

    const targetCell = marchCellAt(target, now);
    if (!targetCell) continue;

    // 同格 / 相邻格 = 追上（规则 3、5）：被追击部队停下，就地交战
    if (ownCell && hexDistance(ownCell, targetCell) <= CHASE_CONTACT_DISTANCE) {
      startFieldBattle(chase, target, targetCell, now);
      changed.value = true;
      continue;
    }

    // 目标换格子就重算途径格子，并广播新的追击路线
    if (!chase.target || chase.target.x !== targetCell.x || chase.target.y !== targetCell.y) {
      retargetChase(chase, targetCell, now, changed);
    }
  }
}

/* ------------------------ 行军 / 战斗主循环 ------------------------ */

/** 行军途中经过同一非核心格：不同势力部队也立即开战 */
function tickNonCoreEncounters(now) {
  const map = roomMap();
  if (!map) return false;
  const marches = [...state.marches.values()].filter(
    (m) =>
      m
      && !m.battleId
      && m.status !== 'fighting'
      && (m.status === 'marching' || m.status === 'garrison')
      && m.role !== 'support'
      && m.role !== 'chase',
  );
  for (let i = 0; i < marches.length; i++) {
    const a = marches[i];
    if (!state.marches.has(a.id) || a.battleId) continue;
    const cellA = marchCellAt(a, now);
    if (!cellA || isCityCoreCell(map, cellA)) continue;
    for (let j = i + 1; j < marches.length; j++) {
      const b = marches[j];
      if (!state.marches.has(b.id) || b.battleId) continue;
      if (b.uid === a.uid || factionRootUid(b.uid) === factionRootUid(a.uid)) continue;
      const cellB = marchCellAt(b, now);
      if (!sameCell(cellA, cellB)) continue;
      startFieldBattle(a, b, cellA, now, true);
      return true;
    }
  }
  return false;
}

function tickMarchEngine() {
  if (state.phase !== 'playing') {
    stopMarchTimer();
    return;
  }
  const now = Date.now();
  const changedFlag = { value: false };

  // 0) 追击：跟踪目标位置、重算路线、追上就开战（必须在到达结算之前）
  tickChases(now, changedFlag);
  let changed = changedFlag.value;

  // 1) 到达目的地的部队：攻方进入交战，援军加入守方

  for (const march of [...state.marches.values()]) {
    if (!state.marches.has(march.id)) continue;
    if (march.status === 'marching' && now >= (march.arriveAt || 0)) {
      if (march.role === 'move') arriveMarchAtTile(march, now);
      else if (march.role === 'support' && march.supportSide === 'attacker') joinBattleWithAttackerSupport(march, now);
      else if (march.role === 'support') joinBattleWithSupport(march, now);
      else startBattle(march, now);
      changed = true;
    } else if (march.status === 'returning' && now >= (march.arriveAt || 0)) {
      addTroopsToPlayer(march.uid, march.troops);
      state.marches.delete(march.id);
      changed = true;
    }
  }

  // 2) 非同势力部队同处一个非核心格：行军路过或抵达后都触发遭遇战
  if (tickNonCoreEncounters(now)) changed = true;

  // 3) 交战计时：双方同时递减，每过 1 秒攻守各 -1（见 battleCountsAt）
  for (const battle of [...state.battles.values()]) {
    if (!state.battles.has(battle.id)) continue;
    const counts = battleCountsAt(battle, now);
    battle.attackerTroops = counts.attacker;
    battle.defenderTroops = counts.defender;
    const attackerMarchNow = state.marches.get(battle.attackerMarchId);
    if (attackerMarchNow) attackerMarchNow.troops = counts.attacker;
    const defenderMarchNow = battle.defenderMarchId ? state.marches.get(battle.defenderMarchId) : null;
    if (defenderMarchNow) defenderMarchNow.troops = counts.defender;
    else if (battle.defender && battle.defender.uid) setDefenderTroops(battle.defender.uid, counts.defender);
    const ended = counts.attacker <= 0 || counts.defender <= 0 || now >= battle.startedAt + battle.durationMs;
    // 交战时长到点、双方都还有兵：按剩余兵力分胜负，攻方带残兵撤退（不算被歼灭）
    const timedOut = now >= battle.startedAt + battle.durationMs && counts.attacker > 0 && counts.defender > 0;
    if (ended) finishBattle(battle, counts.attacker, counts.defender, now, timedOut);
    changed = true;
  }

  // 4) 兜底清扫：粮耗裁兵、快照导入等路径留下的零兵部队，每秒扫一次出征队列，
  //    命中即移除并广播，避免“士兵贴图仍在、兵力为 0”的幽灵部队长期挂在地图上。
  if (pruneEmptyMarches('主循环') > 0) changed = true;

  if (changed) {
    broadcastResources();
    broadcastMarchState();
  }
}

/* ------------------------ 追击：下达命令 ------------------------ */

function chaseOrder(p, msg) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: '当前不在对局中' });
  }
  const map = roomMap();
  if (!map) return send(p.ws, { t: 'toast', text: '当前地图不可用' });

  const targetId = String(msg.targetId || msg.id || '');
  const target = state.marches.get(targetId);
  if (!target || target.uid === p.uid) {
    return send(p.ws, { t: 'toast', text: '这支部队不在可追击列表中' });
  }
  if (target.status === 'fighting') return send(p.ws, { t: 'toast', text: '该部队正在交战，无法追击' });
  if (target.status !== 'marching' && target.status !== 'returning') {
    return send(p.ws, { t: 'toast', text: '该部队当前状态无法追击' });
  }
  if ([...state.marches.values()].some((m) => m.uid === p.uid && m.chaseTargetId === target.id)) {
    return send(p.ws, { t: 'toast', text: '你已经派出部队追击这支部队了' });
  }

  const ownCity = playerCity(p);
  if (!ownCity) return send(p.ws, { t: 'toast', text: '你还没有城池，不能追击' });
  if ([...state.battles.values()].some((b) => b.cityId === ownCity.id)) {
    return send(p.ws, { t: 'toast', text: '你的城池正在交战，不能追击' });
  }
  const from = cityCore(map, ownCity);
  if (!from) return send(p.ws, { t: 'toast', text: '你的城池没有设置核心点' });

  const now = Date.now();
  const targetCell = marchCellAt(target, now);
  if (!targetCell) return send(p.ws, { t: 'toast', text: '无法定位被追击部队' });
  const path = shortestPath(map, from, targetCell);
  if (!path || path.length < 2) return send(p.ws, { t: 'toast', text: '找不到追击路线' });

  const want = Math.round(Number(msg.troops));
  const available = cityTroopsOfPlayer(p.uid);
  if (!Number.isFinite(want) || want < 1) return send(p.ws, { t: 'toast', text: '追击兵力至少为 1' });
  if (want > available) return send(p.ws, { t: 'toast', text: `追击兵力不能超过当前兵力 ${available}` });

  const baseSpeed = cfg().marchSecondsPerTile * 1000;
  const speedMs = Math.max(200, Math.round(baseSpeed * CHASE_SPEED_FACTOR));
  const duration = Math.max(1, path.length - 1) * speedMs;
  const id = `M-${String(state.nextMarchId++).padStart(3, '0')}`;
  const chase = {
    id,
    uid: p.uid,
    playerId: p.id,
    playerName: p.name,
    color: p.color || '#3fe0c8',
    role: 'chase',
    status: 'marching',
    targetCityId: target.targetCityId || '',
    targetCityName: target.targetCityName || '追击目标',
    target: targetCell,
    chaseTargetId: target.id,
    chaseTargetPlayerName: target.playerName || '',
    chasedBy: [],
    home: from,
    homeCityName: ownCity.name || '',
    from,
    path,
    speedMs,
    startAt: now,
    arriveAt: now + duration,
    travelMs: duration,
    troops: want,
    initialTroops: want,
    battleId: '',
  };
  target.chasedBy = Array.isArray(target.chasedBy) ? target.chasedBy : [];
  target.chasedBy.push(id);
  addTroopsToPlayer(p.uid, -want);
  state.marches.set(id, chase);
  send(p.ws, {
    t: 'toast',
    text: `已追击 ${target.playerName || '对方'} 的部队：${want} 兵，从「${ownCity.name || '本方城池'}」出发`,
  });
  sendTo(roundPlayerList(), {
    t: 'sys',
    text: `${p.name} 派出 ${want} 兵追击 ${target.playerName || '对方'} 的部队`,
  });
  broadcastMarchState();
  broadcastResources();
}

/** 野外遭遇：同格部队就地交战；追击追上时也复用这套结算 */
function startFieldBattle(chase, target, cell, now, encounter = false) {
  const id = `B-${String(state.nextBattleId++).padStart(3, '0')}`;
  const battle = {
    id,
    cityId: '',
    cityName: '野外',
    field: true,
    encounter: encounter === true,
    target: { x: cell.x, y: cell.y },
    attacker: { uid: chase.uid, id: chase.playerId, name: chase.playerName },
    defender: { uid: target.uid, id: target.playerId, name: target.playerName },
    attackerMarchId: chase.id,
    defenderMarchId: target.id,
    attackerTroops: chase.troops,
    defenderTroops: target.troops,
    initialAttacker: chase.troops,
    initialDefender: target.troops,
    startedAt: now,
    durationMs: cfg().battleSeconds * 1000,
    supportMarchIds: [],
    supportBase: 0,
    supportTotal: 0,
  };
  state.battles.set(id, battle);
  chase.status = 'fighting';
  chase.battleId = id;
  chase.chaseTargetId = '';
  // 这次追击已经转化为交战，从目标的追击者列表中移除
  target.chasedBy = Array.isArray(target.chasedBy)
    ? target.chasedBy.filter((id) => id !== chase.id)
    : [];
  target.status = 'fighting';
  target.battleId = id;
  target.recallUsed = target.recallUsed === true; // 保留召回状态，仅用于 UI 展示

  sendTo(roundPlayerList(), {
    t: 'sys',
    text: encounter
      ? `在 (${cell.x}, ${cell.y}) 非核心格遭遇：${chase.playerName} ${chase.troops} 兵 对阵 ${target.playerName} ${target.troops} 兵，交战开始`
      : `在 (${cell.x}, ${cell.y}) 追上 ${target.playerName} 的部队：${chase.playerName} ${chase.troops} 兵 对阵 ${target.playerName} ${target.troops} 兵，交战开始`,
  });
  broadcastMarchState();
  broadcastResources();
}



function garrisonAttackCandidates(p, map, target) {
  const list = [];
  for (const march of state.marches.values()) {
    if (!march || march.uid !== p.uid || march.status !== 'garrison' || march.battleId) continue;
    const cell = march.target || march.from;
    if (!cell || isCityCoreCell(map, cell)) continue;
    const route = shortestPath(map, cell, target);
    if (!route || route.length < 2) continue;
    list.push({ garrison: march, path: route });
  }
  return list;
}

function createGarrisonAttackOrder(p, city, target, source, route, want, speedMs, now) {
  const garrison = source.garrison;
  const count = Math.round(Number(want));
  if (!Number.isFinite(count) || count < 1) {
    return { error: '出兵数量至少为 1' };
  }
  if (count > Math.max(0, Number(garrison.troops) || 0)) {
    return { error: `当前驻军只有 ${garrison.troops} 兵，不能超出驻军数量出兵` };
  }

  const origin = route[0];
  const duration = Math.max(1, route.length - 1) * speedMs;
  const remainder = Math.max(0, Number(garrison.troops) || 0) - count;
  if (remainder > 0) {
    garrison.troops = remainder;
  } else {
    state.marches.delete(garrison.id);
  }

  const id = `M-${String(state.nextMarchId++).padStart(3, '0')}`;
  const march = {
    id,
    uid: p.uid,
    playerId: p.id,
    playerName: p.name,
    color: p.color || '#3fe0c8',
    role: 'attack',
    status: 'marching',
    targetCityId: city.id,
    targetCityName: city.name,
    target,
    // 保留原主城作为战后/召回的 home；当前行军的实际起点单独记录在 from/path
    home: garrison.home || origin,
    homeCityName: garrison.homeCityName || '',
    from: origin,
    path: route,
    trail: [],
    speedMs,
    startAt: now,
    arriveAt: now + duration,
    travelMs: duration,
    troops: count,
    initialTroops: count,
    battleId: '',
  };
  state.marches.set(id, march);
  return { march, duration };
}

function dispatchAttackFromGarrison(p, city, target, source, route, want, speedMs, now) {
  const result = createGarrisonAttackOrder(p, city, target, source, route, want, speedMs, now);
  if (result.error) {
    return send(p.ws, { t: 'toast', text: result.error });
  }
  state.marches.set(result.march.id, result.march);
  send(p.ws, {
    t: 'toast',
    text: `已从非核心格驻军出征「${city.name}」：${want} 兵，沿 ${route.length} 格路线前进，预计 ${Math.round(result.duration / 1000)} 秒抵达`,
  });
  broadcastMarchState();
  broadcastResources();
  dispatchPledgedVassalOrders(p, city, target, roomMap());
}

/* ------------------------ 指定来源出兵（弹窗选择城池） ------------------------ */

/** 客户端「设置出兵数量」弹窗提交的来源列表：城池或野外驻军，每条自带数量 */
function normalizeAttackSources(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const troops = Math.round(Number(item.troops));
    if (!Number.isFinite(troops) || troops < 1) continue;
    if (String(item.type || '') === 'garrison') {
      const marchId = String(item.marchId || item.id || '');
      if (marchId) out.push({ type: 'garrison', marchId, troops });
    } else {
      const cityId = String(item.cityId || '');
      if (cityId) out.push({ type: 'city', cityId, troops });
    }
  }
  return out;
}

/** 从指定城池派出一支攻城部队，并扣该城库存 */
function createCityAttackMarch(p, city, target, origin, route, troops, speedMs, now) {
  const duration = Math.max(1, route.length - 1) * speedMs;
  const id = `M-${String(state.nextMarchId++).padStart(3, '0')}`;
  const march = {
    id,
    uid: p.uid,
    playerId: p.id,
    playerName: p.name,
    color: p.color || '#3fe0c8',
    role: 'attack',
    status: 'marching',
    targetCityId: city.id,
    targetCityName: city.name,
    target,
    home: route[0],
    homeCityName: origin.name || '',
    from: route[0],
    path: route,
    trail: [],
    speedMs,
    startAt: now,
    arriveAt: now + duration,
    travelMs: duration,
    troops,
    initialTroops: troops,
    battleId: '',
  };
  state.marches.set(id, march);
  return { march, duration };
}

/**
 * 玩家在弹窗里明确选了出兵来源（哪几座城 / 哪支野外驻军、各出多少兵）时走这里。
 * 先把所有条目校验完再执行，任何一项不合法都不会只派出部分部队。
 */
function dispatchAttackFromSources(p, ctx) {
  const { map, city, target, sources, myLordUid, occupiedCityIds, factionTouchesTarget } = ctx;
  const speedMs = cfg().marchSecondsPerTile * 1000;
  const now = Date.now();
  const ownIds = ownedCityIdsOf(p.uid);
  const plans = [];
  const seenCity = new Set();
  const seenMarch = new Set();

  for (const src of sources) {
    if (src.type === 'garrison') {
      if (seenMarch.has(src.marchId)) return send(p.ws, { t: 'toast', text: '同一支野外驻军只能选择一次' });
      seenMarch.add(src.marchId);
      const garrison = state.marches.get(src.marchId);
      if (!garrison || garrison.uid !== p.uid) {
        return send(p.ws, { t: 'toast', text: '选择的野外驻军不存在或不属于你' });
      }
      if (garrison.status !== 'garrison' || garrison.battleId) {
        return send(p.ws, { t: 'toast', text: '该野外驻军当前无法出征' });
      }
      const cell = garrison.target || garrison.from;
      if (!cell || isCityCoreCell(map, cell)) {
        return send(p.ws, { t: 'toast', text: '该野外驻军的位置不能作为出兵起点' });
      }
      const route = shortestPath(map, cell, target);
      if (!route || route.length < 2) {
        return send(p.ws, { t: 'toast', text: '野外驻军找不到进攻路线' });
      }
      const stock = Math.max(0, Math.round(Number(garrison.troops) || 0));
      if (src.troops > stock) {
        return send(p.ws, { t: 'toast', text: `野外驻军只有 ${stock} 兵，不能超出驻军数量出兵` });
      }
      plans.push({ type: 'garrison', garrison, route, troops: src.troops });
      continue;
    }

    if (seenCity.has(src.cityId)) return send(p.ws, { t: 'toast', text: '同一座城池只能选择一次' });
    seenCity.add(src.cityId);
    const origin = map.cities.find((item) => item && item.id === src.cityId);
    if (!origin) return send(p.ws, { t: 'toast', text: '选择的城池不存在' });
    if (!ownIds.includes(src.cityId)) {
      return send(p.ws, { t: 'toast', text: `「${origin.name}」不是你的城池，不能从这里出兵` });
    }
    if (occupiedCityIds.has(src.cityId)) {
      return send(p.ws, { t: 'toast', text: `「${origin.name}」正在交战，暂时不能出兵` });
    }
    if (myLordUid && !citiesAdjacent(map, origin, city)) {
      return send(p.ws, {
        t: 'toast',
        text: `「${origin.name}」与「${city.name}」不接壤：附庸只能从接壤的城池出兵`,
      });
    }
    if (!myLordUid && !factionTouchesTarget) {
      return send(p.ws, { t: 'toast', text: `「${city.name}」与你的势力都不接壤，无法进攻` });
    }
    const from = cityCore(map, origin);
    if (!from) return send(p.ws, { t: 'toast', text: `「${origin.name}」没有设置核心点` });
    const route = shortestPath(map, from, target);
    if (!route || route.length < 2) {
      return send(p.ws, { t: 'toast', text: `「${origin.name}」找不到通往「${city.name}」的行军路线` });
    }
    const stock = troopsOfCity(src.cityId);
    if (src.troops > stock) {
      return send(p.ws, { t: 'toast', text: `「${origin.name}」只有 ${stock} 兵，不能超出城池兵力出兵` });
    }
    plans.push({ type: 'city', city: origin, route, troops: src.troops });
  }
  if (!plans.length) return send(p.ws, { t: 'toast', text: '请先选择出兵城池并填写数量' });

  let longestDuration = 0;
  const dispatched = [];
  for (const plan of plans) {
    if (plan.type === 'garrison') {
      const result = createGarrisonAttackOrder(
        p,
        city,
        target,
        { garrison: plan.garrison, path: plan.route },
        plan.route,
        plan.troops,
        speedMs,
        now,
      );
      if (result.error) return send(p.ws, { t: 'toast', text: result.error });
      longestDuration = Math.max(longestDuration, result.duration);
      dispatched.push(`野外驻军 ${plan.troops}`);
      continue;
    }
    const result = createCityAttackMarch(p, city, target, plan.city, plan.route, plan.troops, speedMs, now);
    addCityStock(plan.city.id, 'troops', -plan.troops);
    longestDuration = Math.max(longestDuration, result.duration);
    dispatched.push(`${plan.city.name} ${plan.troops}`);
  }

  send(p.ws, {
    t: 'toast',
    text: `已出征「${city.name}」：${dispatched.join('、')} 兵，预计 ${Math.round(longestDuration / 1000)} 秒抵达`,
  });
  broadcastMarchState();
  broadcastResources();
  dispatchPledgedVassalOrders(p, city, target, ctx.map);
}

/**
 * 宗主真正发起出征时，把之前已「领命」（含 15 秒超时自动领命）的附庸承诺转化为行军。
 * 这些行军的 claimUid 仍是宗主，攻下的城池只归宗主。
 */
function dispatchPledgedVassalOrders(p, city, target, map) {
  const pledged = [...state.vassalOrders.values()].filter(
    (order) => order && order.status === 'obeyed' && order.lordUid === p.uid && order.cityId === city.id,
  );
  if (!pledged.length) return;
  const speedMs = cfg().marchSecondsPerTile * 1000;
  const now = Date.now();
  let any = false;
  for (const order of pledged) {
    const vassal = state.players.get(order.vassalUid) || relationProfile(order.vassalUid);
    if (!vassal) {
      dropVassalOrder(order.id);
      continue;
    }
    const owned = ownedCityIdsOf(order.vassalUid);
    const occupied = new Set([...state.battles.values()].map((b) => b.cityId));
    const parts = [];
    for (const src of order.sources || []) {
      if (!owned.includes(src.cityId)) continue;
      if (occupied.has(src.cityId)) continue;
      const origin = map.cities.find((item) => item && item.id === src.cityId);
      if (!origin) continue;
      const from = cityCore(map, origin);
      if (!from) continue;
      const route = shortestPath(map, from, target);
      if (!route || route.length < 2) continue;
      const take = Math.min(Math.max(0, Math.round(Number(src.troops) || 0)), troopsOfCity(src.cityId));
      if (take < 1) continue;
      const result = createCityAttackMarch(vassal, city, target, origin, route, take, speedMs, now);
      result.march.claimUid = order.lordUid;
      result.march.vassalOrderId = order.id;
      result.march.forLord = true;
      addCityStock(src.cityId, 'troops', -take);
      parts.push(`「${origin.name}」${take}`);
      any = true;
    }
    dropVassalOrder(order.id);
    notifyVassalOrderStatus(order, 'dispatched');
    const online = state.players.get(order.vassalUid);
    if (!parts.length) {
      if (online) send(online.ws, { t: 'toast', text: `宗主出征「${city.name}」时，你的城池没有可出兵的兵力` });
      continue;
    }
    sendTo(roundPlayerList(), {
      t: 'sys',
      text: `${vassal.name} 领命出兵：从 ${parts.join('、')} 兵随宗主 ${p.name} 进攻「${city.name}」，攻下的城池归宗主 ${p.name}`,
    });
    if (online) {
      send(online.ws, {
        t: 'vassal-order-result',
        ok: true,
        action: 'obey',
        text: `你的部队已随宗主出征「${city.name}」`,
      });
    }
  }
  if (any) {
    broadcastMarchState();
    broadcastResources();
    saveRoundSnapshotNow();
  }
}

function attackOrder(p, msg) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: '当前不在对局中' });
  }
  const map = roomMap();
  if (!map) return send(p.ws, { t: 'toast', text: '当前地图不可用' });

  const tx = Number(msg.x);
  const ty = Number(msg.y);
  const targetCityId = String(msg.cityId || '');
  const targetIndex = cityIndexAt(map, tx, ty);
  if (!Number.isInteger(tx) || !Number.isInteger(ty) || targetIndex < 0) {
    return send(p.ws, { t: 'toast', text: '只能攻打城池核心格子' });
  }
  const city = map.cities[targetIndex];
  if (!city || city.id !== targetCityId) {
    return send(p.ws, { t: 'toast', text: '目标城池不匹配' });
  }
  const core = cityCore(map, city);
  if (!core || core.x !== tx || core.y !== ty) {
    return send(p.ws, { t: 'toast', text: '这里不是城池核心格；攻打核心才能发起进攻，领地空格只能行军驻扎' });
  }
  const defender = cityOwnerOf(city.id);
  const attackerRootUid = factionRootUid(p.uid);
  if (defender && factionRootUid(defender.uid) === attackerRootUid) {
    return send(p.ws, {
      t: 'toast',
      text: defender.uid === p.uid ? '不能攻打自己的城池' : '不能攻打同一势力的城池',
    });
  }
  if ([...state.battles.values()].some((b) => b.cityId === city.id)) {
    return send(p.ws, { t: 'toast', text: '该城正在交战中，暂时不能再次出兵' });
  }
  // 实际扣兵城池只能是发起玩家自己的城池，不能扣领主或附庸的兵力。
  const myLordUid = state.vassalInfo.get(p.uid)?.lordUid;
  const ownCityIds = [];
  const factionCityIds = [];
  for (const [cityId, ownerUid] of state.cityOwners) {
    if (!ownerUid) continue;
    if (ownerUid === p.uid) ownCityIds.push(cityId);
    if (factionRootUid(ownerUid) === attackerRootUid) factionCityIds.push(cityId);
  }
  if (!ownCityIds.length) return send(p.ws, { t: 'toast', text: '你还没有城池，不能出征' });

  const occupiedCityIds = new Set([...state.battles.values()].map((b) => b.cityId));
  const target = { x: tx, y: ty };
  const mainCity = playerCity(p);
  const mainFrom = mainCity ? cityCore(map, mainCity) : null;

  // 附庸：目标必须与自己的城池直接接壤，不能借领主领地出兵。
  // 势力根玩家：目标与本势力任一城池接壤即可，自己的部队可沿连续的同势力领地行军到前线。
  const factionTouchesTarget = factionCityIds.some((cityId) => {
    const front = map.cities.find((item) => item && item.id === cityId);
    return front && citiesAdjacent(map, front, city);
  });
  const candidates = [];
  for (const cityId of ownCityIds) {
    if (occupiedCityIds.has(cityId)) continue;
    const origin = map.cities.find((item) => item && item.id === cityId);
    if (!origin) continue;
    const from = cityCore(map, origin);
    if (!from) continue;
    if (myLordUid && !citiesAdjacent(map, origin, city)) continue;
    if (!myLordUid && !factionTouchesTarget) continue;
    const candidatePath = shortestPath(map, from, target);
    if (!candidatePath || candidatePath.length < 2) continue;
    candidates.push({ city: origin, path: candidatePath });
  }
  const fieldCandidates = garrisonAttackCandidates(p, map, target);
  // 客户端明确选了出兵城池 / 野外驻军时按选择执行，不再自动分配两路发兵
  const sources = normalizeAttackSources(msg.sources);
  if (sources.length) {
    return dispatchAttackFromSources(p, {
      map,
      city,
      target,
      sources,
      myLordUid,
      occupiedCityIds,
      factionTouchesTarget,
    });
  }
  if (!candidates.length && !fieldCandidates.length) {
    const text = myLordUid
      ? `「${city.name}」与你的城池或野外驻军都不接壤，无法进攻`
      : `「${city.name}」与你的势力或野外驻军都不接壤，无法进攻`;
    return send(p.ws, { t: 'toast', text });
  }
  fieldCandidates.sort((a, b) => a.path.length - b.path.length);
  const fieldCandidate = fieldCandidates[0] || null;

  // 有已占领的前线城市接壤时，优先从该城出兵；只有主城接壤时才单独从主城出兵。
  // 每城独立库存：无兵的城池不能作为出兵起点，直接跳过，不影响有兵城池正常出征。
  candidates.sort((a, b) => a.path.length - b.path.length);
  const forwardCandidate =
    candidates.find((item) => troopsOfCity(item.city.id) > 0 && (!mainCity || item.city.id !== mainCity.id))
    || candidates.find((item) => troopsOfCity(item.city.id) > 0)
    || null;
  if (!forwardCandidate) {
    if (!fieldCandidate) {
      return send(p.ws, { t: 'toast', text: '接壤的己方城池没有可用兵力，请先从有兵的城池运输兵力' });
    }
    return dispatchAttackFromGarrison(
      p,
      city,
      target,
      fieldCandidate,
      fieldCandidate.path,
      Number(msg.troops),
      cfg().marchSecondsPerTile * 1000,
      Date.now(),
    );
  }
  const originCity = forwardCandidate.city;
  const path = forwardCandidate.path;
  const forwardStock = troopsOfCity(originCity.id);
  let twoOriginAttack = false;
  let mainPath = null;
  if (mainCity && mainCity.id !== originCity.id && mainFrom) {
    mainPath = shortestPath(map, mainFrom, target);
    // 主城这一路走不通、或主城没有兵时不强行分兵，仍从前线城市正常出征
    if (mainPath && mainPath.length >= 2 && (!myLordUid || citiesAdjacent(map, mainCity, city)) && troopsOfCity(mainCity.id) > 0) {
      twoOriginAttack = true;
    } else {
      mainPath = null;
    }
  }
  // 不能攻打自己的宗主（含上级宗主），避免附庸关系反向成环
  if (defender && (defender.uid === myLordUid || isSuzerainOf(defender.uid, p.uid))) {
    return send(p.ws, { t: 'toast', text: '不能攻打自己的宗主' });
  }

  const want = Math.round(Number(msg.troops));
  const cityAvailable = cityTroopsOfPlayer(p.uid);
  const fieldAvailable = fieldCandidate
    ? Math.max(0, Number(fieldCandidate.garrison.troops) || 0)
    : 0;
  if (!Number.isFinite(want) || want < 1) return send(p.ws, { t: 'toast', text: '出兵数量至少为 1' });
  if (want > cityAvailable + fieldAvailable) {
    return send(p.ws, {
      t: 'toast',
      text: `出兵数量不能超过当前兵力 ${cityAvailable + fieldAvailable}`,
    });
  }

  const mainStock = twoOriginAttack ? troopsOfCity(mainCity.id) : 0;
  const sourceAvailable = forwardStock + mainStock;
  if (want > sourceAvailable && !fieldCandidate) {
    return send(p.ws, {
      t: 'toast',
      text: `接壤城池当前可出兵 ${sourceAvailable}（${originCity.name} ${forwardStock}${twoOriginAttack ? `、${mainCity.name} ${mainStock}` : ''}），请先运输兵力`,
    });
  }

  const speedMs = cfg().marchSecondsPerTile * 1000;
  const now = Date.now();
  const cityWant = Math.min(want, sourceAvailable);
  // 两路都只从各自库存出兵；一路库存不足时由另一路补足，仍然不足则不生成 0 兵部队
  let forwardTroops = cityWant;
  let mainTroops = 0;
  if (twoOriginAttack && cityWant >= 2) {
    forwardTroops = Math.min(forwardStock, Math.ceil(cityWant / 2));
    mainTroops = Math.min(mainStock, cityWant - forwardTroops);
    let rest = cityWant - forwardTroops - mainTroops;
    if (rest > 0) {
      const extraForward = Math.min(forwardStock - forwardTroops, rest);
      forwardTroops += extraForward;
      rest -= extraForward;
      mainTroops += Math.min(mainStock - mainTroops, rest);
    }
  }
  const dispatches = [];
  if (forwardTroops > 0) dispatches.push({ city: originCity, path, troops: forwardTroops });
  if (twoOriginAttack && mainTroops > 0) dispatches.push({ city: mainCity, path: mainPath, troops: mainTroops });
  const dispatchedTotal = dispatches.reduce((sum, item) => sum + item.troops, 0);
  const fieldWant = want - dispatchedTotal;
  if (fieldWant > 0 && fieldWant > fieldAvailable) {
    return send(p.ws, {
      t: 'toast',
      text: `接壤城池可出兵 ${sourceAvailable}、野外驻军可出兵 ${fieldAvailable}，当前总可用 ${sourceAvailable + fieldAvailable}`,
    });
  }

  let longestDuration = 0;
  for (const dispatch of dispatches) {
    const route = dispatch.path;
    const duration = Math.max(1, route.length - 1) * speedMs;
    longestDuration = Math.max(longestDuration, duration);
    const id = `M-${String(state.nextMarchId++).padStart(3, '0')}`;
    const march = {
      id,
      uid: p.uid,
      playerId: p.id,
      playerName: p.name,
      color: p.color || '#3fe0c8',
      role: 'attack',
      status: 'marching',
      targetCityId: city.id,
      targetCityName: city.name,
      target,
      home: route[0],
      homeCityName: dispatch.city.name || '',
      from: route[0],
      path: route,
      trail: [],
      speedMs,
      startAt: now,
      arriveAt: now + duration,
      travelMs: duration,
      troops: dispatch.troops,
      initialTroops: dispatch.troops,
      battleId: '',
    };
    state.marches.set(id, march);
  }
  // 每城独立库存：从实际出兵的城池扣兵，不能再用玩家总账按主城优先分摊
  for (const dispatch of dispatches) {
    addCityStock(dispatch.city.id, 'troops', -dispatch.troops);
  }

  let fieldResult = null;
  if (fieldWant > 0) {
    fieldResult = createGarrisonAttackOrder(
      p,
      city,
      target,
      fieldCandidate,
      fieldCandidate.path,
      fieldWant,
      speedMs,
      now,
    );
    if (fieldResult.error) {
      return send(p.ws, { t: 'toast', text: fieldResult.error });
    }
    longestDuration = Math.max(longestDuration, fieldResult.duration);
  }

  if (fieldResult) {
    const cityText = dispatches.map((item) => `${item.city.name} ${item.troops}`).join('、');
    send(p.ws, {
      t: 'toast',
      text: `已从城池兵（${cityText}）和野外驻军 ${fieldWant} 出征「${city.name}」，预计 ${Math.round(longestDuration / 1000)} 秒抵达`,
    });
  } else if (dispatches.length > 1) {
    send(p.ws, {
      t: 'toast',
      text: `已从「${originCity.name}」和主城「${mainCity.name}」两路出征「${city.name}」：${forwardTroops} + ${mainTroops} 兵，预计 ${Math.round(longestDuration / 1000)} 秒抵达`,
    });
  } else {
    send(p.ws, {
      t: 'toast',
      text: `已从「${dispatches[0].city.name}」出征「${city.name}」：${dispatchedTotal} 兵，沿 ${path.length} 格路线前进，预计 ${Math.round(longestDuration / 1000)} 秒`,
    });
  }
  broadcastMarchState();
  broadcastResources();
  dispatchPledgedVassalOrders(p, city, target, map);
}

/**
 * 玩家在弹窗里指定了出兵城池的行军驻扎：按选择逐城发兵，先整体校验再执行。
 */
function marchToTileFromSources(p, map, city, target, sources) {
  const speedMs = cfg().marchSecondsPerTile * 1000;
  const now = Date.now();
  const ownIds = ownedCityIdsOf(p.uid);
  const occupied = new Set([...state.battles.values()].map((b) => b.cityId));
  const plans = [];
  const seen = new Set();

  for (const src of sources) {
    if (seen.has(src.cityId)) return send(p.ws, { t: 'toast', text: '同一座城池只能选择一次' });
    seen.add(src.cityId);
    if (!ownIds.includes(src.cityId)) return send(p.ws, { t: 'toast', text: '只能从自己的城池出兵' });
    const origin = map.cities.find((item) => item && item.id === src.cityId);
    if (!origin) return send(p.ws, { t: 'toast', text: '选择的城池不存在' });
    if (occupied.has(src.cityId)) return send(p.ws, { t: 'toast', text: `「${origin.name}」正在交战，暂时不能出征` });
    const from = cityCore(map, origin);
    if (!from) return send(p.ws, { t: 'toast', text: `「${origin.name}」没有设置核心点` });
    const route = shortestPath(map, from, target);
    if (!route || route.length < 2) return send(p.ws, { t: 'toast', text: `「${origin.name}」找不到通往目标的行军路线` });
    const stock = troopsOfCity(src.cityId);
    if (src.troops > stock) {
      return send(p.ws, { t: 'toast', text: `「${origin.name}」只有 ${stock} 兵，不能超出城池兵力出兵` });
    }
    plans.push({ city: origin, route, troops: src.troops });
  }
  if (!plans.length) return send(p.ws, { t: 'toast', text: '请先选择出兵城池并填写数量' });

  let longest = 0;
  const dispatched = [];
  for (const plan of plans) {
    const duration = Math.max(1, plan.route.length - 1) * speedMs;
    longest = Math.max(longest, duration);
    const id = `M-${String(state.nextMarchId++).padStart(3, '0')}`;
    const march = {
      id,
      uid: p.uid,
      playerId: p.id,
      playerName: p.name,
      color: p.color || '#3fe0c8',
      role: 'move',
      status: 'marching',
      targetCityId: city.id,
      targetCityName: `${city.name} 领地`,
      target,
      home: plan.route[0],
      homeCityName: plan.city.name || '',
      from: plan.route[0],
      path: plan.route,
      trail: [],
      speedMs,
      startAt: now,
      arriveAt: now + duration,
      travelMs: duration,
      troops: plan.troops,
      initialTroops: plan.troops,
      battleId: '',
    };
    state.marches.set(id, march);
    addCityStock(plan.city.id, 'troops', -plan.troops);
    dispatched.push(`${plan.city.name} ${plan.troops}`);
  }

  send(p.ws, {
    t: 'toast',
    text: `已向「${city.name}」领地行军：${dispatched.join('、')} 兵，预计 ${Math.round(longest / 1000)} 秒抵达后驻扎`,
  });
  broadcastMarchState();
  broadcastResources();
}

/**
 * 行军到城池领地内的空格子：只移动并驻扎，不触发攻城。
 * 接壤与否都允许行军；核心格必须走 attackOrder。
 */
function marchToTileOrder(p, msg) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: '当前不在对局中' });
  }
  const map = roomMap();
  if (!map) return send(p.ws, { t: 'toast', text: '当前地图不可用' });

  const tx = Number(msg.x);
  const ty = Number(msg.y);
  if (!Number.isInteger(tx) || !Number.isInteger(ty) || tx < 0 || ty < 0 || tx >= map.width || ty >= map.height) {
    return send(p.ws, { t: 'toast', text: '目标格不在地图范围内' });
  }
  const targetIndex = cityIndexAt(map, tx, ty);
  if (targetIndex < 0) {
    return send(p.ws, { t: 'toast', text: '只能行军到城池领地内的格子' });
  }
  const city = map.cities[targetIndex];
  if (!city) return send(p.ws, { t: 'toast', text: '目标领地不存在' });
  const core = cityCore(map, city);
  if (core && core.x === tx && core.y === ty) {
    return send(p.ws, { t: 'toast', text: '城池核心格请使用「攻打」' });
  }
  const defender = cityOwnerOf(city.id);
  if (defender && defender.uid === p.uid) {
    return send(p.ws, { t: 'toast', text: '这是你自己的城池领地，不需要行军驻扎' });
  }
  // 客户端明确选了出兵城池时按选择发兵，不再固定从主城出发
  const sources = normalizeAttackSources(msg.sources).filter((item) => item.type === 'city');
  if (sources.length) {
    return marchToTileFromSources(p, map, city, { x: tx, y: ty }, sources);
  }
  const ownCity = playerCity(p);
  if (!ownCity) return send(p.ws, { t: 'toast', text: '你还没有城池，不能出征' });
  if ([...state.battles.values()].some((b) => b.cityId === ownCity.id)) {
    return send(p.ws, { t: 'toast', text: '你的城池正在交战，不能出征' });
  }
  const from = cityCore(map, ownCity);
  if (!from) return send(p.ws, { t: 'toast', text: '你的城池没有设置核心点' });

  const target = { x: tx, y: ty };
  const path = shortestPath(map, from, target);
  if (!path || path.length < 2) return send(p.ws, { t: 'toast', text: '找不到通往目标的行军路线' });

  const want = Math.round(Number(msg.troops));
  const available = cityTroopsOfPlayer(p.uid);
  if (!Number.isFinite(want) || want < 1) return send(p.ws, { t: 'toast', text: '出兵数量至少为 1' });
  if (want > available) return send(p.ws, { t: 'toast', text: `出兵数量不能超过当前兵力 ${available}` });

  const speedMs = cfg().marchSecondsPerTile * 1000;
  const duration = Math.max(1, path.length - 1) * speedMs;
  const now = Date.now();
  const id = `M-${String(state.nextMarchId++).padStart(3, '0')}`;
  const march = {
    id,
    uid: p.uid,
    playerId: p.id,
    playerName: p.name,
    color: p.color || '#3fe0c8',
    role: 'move',
    status: 'marching',
    targetCityId: city.id,
    targetCityName: `${city.name} 领地`,
    target,
    home: from,
    homeCityName: ownCity.name || '',
    from,
    path,
    trail: [],
    speedMs,
    startAt: now,
    arriveAt: now + duration,
    travelMs: duration,
    troops: want,
    initialTroops: want,
    battleId: '',
  };
  addTroopsToPlayer(p.uid, -want);
  state.marches.set(id, march);
  send(p.ws, {
    t: 'toast',
    text: `已向「${city.name}」领地行军：${want} 兵，目标 (${tx}, ${ty})，预计 ${Math.round(duration / 1000)} 秒抵达后驻扎`,
  });
  broadcastMarchState();
  broadcastResources();
}

/** 该格是否为某座城的核心格；非核心格才允许野外遭遇战 */
function isCityCoreCell(map, cell) {
  if (!map || !cell) return false;
  const index = cityIndexAt(map, cell.x, cell.y);
  if (index < 0) return false;
  const core = cityCore(map, map.cities[index]);
  return !!core && sameCell(core, cell);
}

/** 让一支部队留在指定格驻守；遭遇战胜利方也用它接管同一格 */
function garrisonMarchAtCell(march, cell, troops, now, cityName = '驻守点') {
  if (!march || !cell) return;
  march.status = 'garrison';
  march.path = [{ x: cell.x, y: cell.y }];
  march.from = { x: cell.x, y: cell.y };
  march.target = { x: cell.x, y: cell.y };
  march.targetCityName = cityName;
  march.startAt = now;
  march.arriveAt = now;
  march.travelMs = 0;
  march.battleId = '';
  march.troops = Math.max(0, Math.round(Number(troops) || 0));
}

/** 同一非核心格上是否有敌对势力的部队；有则返回其中一支部队 */
function findEnemyMarchOnCell(march, cell, now) {
  if (!march || !cell) return null;
  const myRoot = factionRootUid(march.uid);
  for (const other of state.marches.values()) {
    if (!other || other.id === march.id) continue;
    if (other.uid === march.uid) continue;
    if (other.role === 'support' || other.role === 'chase') continue;
    if (other.battleId) continue;
    if (other.status !== 'marching' && other.status !== 'garrison' && other.status !== 'returning') continue;
    if (factionRootUid(other.uid) === myRoot) continue;
    const otherCell = marchCellAt(other, now);
    if (sameCell(otherCell, cell)) return other;
  }
  return null;
}

/** 抵达 / 驻军 / 行军途中同格时，非同势力部队立即在非核心格开战 */
function startNonCoreEncounter(march, opponent, cell, now) {
  const map = roomMap();
  if (!map || !march || !opponent || !cell || isCityCoreCell(map, cell)) return false;
  startFieldBattle(march, opponent, cell, now, true);
  return true;
}

/** 驻军部队抵达领地空格：直接驻扎；若同格已有敌对部队，则改为野外遭遇战 */
function arriveMarchAtTile(march, now) {
  const cell = march.target || march.from;
  const map = roomMap();
  const targetIndex = cityIndexAt(map, cell.x, cell.y);
  const city = targetIndex >= 0 ? map.cities[targetIndex] : null;
  march.status = 'garrison';
  march.path = [{ x: cell.x, y: cell.y }];
  march.from = { x: cell.x, y: cell.y };
  march.target = { x: cell.x, y: cell.y };
  march.targetCityName = city ? `${city.name} 领地` : '驻扎点';
  march.startAt = now;
  march.arriveAt = now;
  march.travelMs = 0;
  march.battleId = '';
  // 非核心格上已有敌对部队：不再驻扎，直接就地遭遇战
  const opponent = findEnemyMarchOnCell(march, cell, now);
  if (startNonCoreEncounter(march, opponent, cell, now)) return;
  const ws = sessions.get(String(march.uid))?.ws;
  if (ws && ws.readyState === 1) {
    send(ws, { t: 'toast', text: `部队已抵达「${march.targetCityName}」(${cell.x}, ${cell.y}) 并驻扎：${march.troops} 兵` });
  }
  sendTo(roundPlayerList(), {
    t: 'sys',
    text: `${march.playerName} 的 ${march.troops} 兵抵达「${march.targetCityName}」(${cell.x}, ${cell.y}) 驻扎`,
  });
}

/** 驻军：部队立即停在当前格驻守，之后仍可召回 */
function stationMarch(p, id) {
  const march = state.marches.get(String(id || ''));
  if (!march || march.uid !== p.uid) {
    send(p.ws, { t: 'toast', text: '这支部队已不在你的出征队列中' });
    return sendMarches(p.uid);
  }
  if (march.status !== 'marching') {
    send(p.ws, { t: 'toast', text: '只有行军中的部队可以驻军' });
    return sendMarches(p.uid);
  }
  if (Number(march.troops) <= 0) {
    send(p.ws, { t: 'toast', text: '兵力为 0 的部队不能驻军' });
    return sendMarches(p.uid);
  }
  const now = Date.now();
  const cell = marchCellAt(march, now) || march.from;
  if (!cell) {
    send(p.ws, { t: 'toast', text: '无法定位部队当前位置' });
    return;
  }
  appendMarchTrail(march, traveledSegment(march, now, cell));
  march.status = 'garrison';
  march.path = [{ x: cell.x, y: cell.y }];
  march.from = { x: cell.x, y: cell.y };
  march.target = { x: cell.x, y: cell.y };
  march.targetCityName = '驻军点';
  march.startAt = now;
  march.arriveAt = now;
  march.travelMs = 0;
  march.battleId = '';
  if (march.chaseTargetId) {
    const oldTarget = state.marches.get(march.chaseTargetId);
    if (oldTarget && Array.isArray(oldTarget.chasedBy)) {
      oldTarget.chasedBy = oldTarget.chasedBy.filter((mid) => mid !== march.id);
    }
    march.chaseTargetId = '';
  }
  // 驻军点同格有敌对部队时，立刻转为非核心格遭遇战
  const opponent = findEnemyMarchOnCell(march, cell, now);
  if (startNonCoreEncounter(march, opponent, cell, now)) return;
  send(p.ws, { t: 'toast', text: `部队已在 (${cell.x}, ${cell.y}) 驻军：${march.troops} 兵` });
  sendTo(roundPlayerList(), {
    t: 'sys',
    text: `${march.playerName} 的 ${march.troops} 兵在 (${cell.x}, ${cell.y}) 驻军`,
  });
  broadcastMarchState();
}

/** 变更目标：从当前位置重新计算到新城池的最短路线，保留已经走过的历史路线 */
function changeMarchTarget(p, msg) {
  const march = state.marches.get(String(msg.id || ''));
  if (!march || march.uid !== p.uid) {
    send(p.ws, { t: 'toast', text: '这支部队已不在你的出征队列中' });
    return sendMarches(p.uid);
  }
  // 出征部队（attack）与野外驻军（move）都可以变更目标；驻军改打城池时下面会转成攻城部队
  if (march.role !== 'attack' && march.role !== 'move') {
    send(p.ws, { t: 'toast', text: '只有出征部队可以变更目标' });
    return;
  }
  if (march.status !== 'marching' && march.status !== 'garrison') {
    send(p.ws, { t: 'toast', text: '当前状态不能变更目标' });
    return;
  }
  if (Number(march.troops) <= 0) {
    send(p.ws, { t: 'toast', text: '兵力为 0 的部队不能变更目标' });
    return;
  }
  const map = roomMap();
  if (!map) return send(p.ws, { t: 'toast', text: '当前地图不可用' });
  const cityId = String(msg.cityId || '');
  const city = mapCities().find((c) => c.id === cityId) || null;
  if (!city) return send(p.ws, { t: 'toast', text: '目标城池不存在' });
  const ownCity = playerCity(p);
  if (ownCity && ownCity.id === city.id) {
    return send(p.ws, { t: 'toast', text: '不能把己方城池设为新目标' });
  }
  const dest = cityCore(map, city);
  if (!dest) return send(p.ws, { t: 'toast', text: '目标城池没有核心点' });
  const now = Date.now();
  const cell = marchCellAt(march, now) || march.from || (march.path && march.path[0]);
  if (!cell) return send(p.ws, { t: 'toast', text: '无法定位部队当前位置' });
  const path = shortestPath(map, cell, dest);
  if (!path || path.length < 2) return send(p.ws, { t: 'toast', text: '找不到通往新目标的行军路线' });

  appendMarchTrail(march, traveledSegment(march, now, cell));
  const speedMs = Math.max(200, Number(march.speedMs) || cfg().marchSecondsPerTile * 1000);
  const duration = (path.length - 1) * speedMs;
  // 野外驻军（role=move）改为攻打城池：转成攻城部队，抵达后按攻方进入交战
  if (march.role === 'move') {
    march.role = 'attack';
    march.initialTroops = Math.max(0, Math.round(Number(march.troops) || 0));
  }
  march.status = 'marching';
  march.battleId = '';
  march.from = { x: cell.x, y: cell.y };
  march.path = path;
  march.target = dest;
  march.targetCityId = city.id;
  march.targetCityName = city.name;
  march.speedMs = speedMs;
  march.startAt = now;
  march.arriveAt = now + duration;
  march.travelMs = duration;
  send(p.ws, {
    t: 'toast',
    text: `部队已变更目标为「${city.name}」：从当前格沿 ${path.length} 格路线前进，预计 ${Math.round(duration / 1000)} 秒`,
  });
  broadcastMarchState();
}

/**
 * 变更驻扎点：把已在野外的部队改派到地图上某个非核心格（城池领地内的空格）驻扎。
 * 与 changeMarchTarget 的区别是目标是一个格子而不是城池核心；部队转为 role='move'。
 */
function changeMarchCellTarget(p, msg) {
  const march = state.marches.get(String(msg.id || ''));
  if (!march || march.uid !== p.uid) {
    send(p.ws, { t: 'toast', text: '这支部队已不在你的出征队列中' });
    return sendMarches(p.uid);
  }
  if (march.role !== 'attack' && march.role !== 'move') {
    send(p.ws, { t: 'toast', text: '只有出征部队可以变更驻扎点' });
    return;
  }
  if (march.status !== 'marching' && march.status !== 'garrison') {
    send(p.ws, { t: 'toast', text: '当前状态不能变更驻扎点' });
    return;
  }
  if (Number(march.troops) <= 0) {
    send(p.ws, { t: 'toast', text: '兵力为 0 的部队不能变更驻扎点' });
    return;
  }
  const map = roomMap();
  if (!map) return send(p.ws, { t: 'toast', text: '当前地图不可用' });

  const tx = Number(msg.x);
  const ty = Number(msg.y);
  if (!Number.isInteger(tx) || !Number.isInteger(ty) || tx < 0 || ty < 0 || tx >= map.width || ty >= map.height) {
    return send(p.ws, { t: 'toast', text: '目标格不在地图范围内' });
  }
  const cityIndex = cityIndexAt(map, tx, ty);
  if (cityIndex < 0) return send(p.ws, { t: 'toast', text: '只能改派到城池领地内的格子' });
  const city = map.cities[cityIndex];
  if (!city) return send(p.ws, { t: 'toast', text: '目标领地不存在' });
  const core = cityCore(map, city);
  if (core && core.x === tx && core.y === ty) {
    return send(p.ws, { t: 'toast', text: '城池核心格请直接选择该城池（按攻城处理）' });
  }

  const now = Date.now();
  const cell = marchCellAt(march, now) || march.from || (march.path && march.path[0]);
  if (!cell) return send(p.ws, { t: 'toast', text: '无法定位部队当前位置' });
  const dest = { x: tx, y: ty };
  const path = shortestPath(map, cell, dest);
  if (!path || path.length < 2) return send(p.ws, { t: 'toast', text: '找不到通往该格的行军路线' });

  appendMarchTrail(march, traveledSegment(march, now, cell));
  const speedMs = Math.max(200, Number(march.speedMs) || cfg().marchSecondsPerTile * 1000);
  const duration = (path.length - 1) * speedMs;
  march.role = 'move';
  march.status = 'marching';
  march.battleId = '';
  march.from = { x: cell.x, y: cell.y };
  march.path = path;
  march.target = dest;
  march.targetCityId = city.id;
  march.targetCityName = `${city.name} 领地`;
  march.speedMs = speedMs;
  march.startAt = now;
  march.arriveAt = now + duration;
  march.travelMs = duration;
  send(p.ws, {
    t: 'toast',
    text: `驻扎点已改为 (${tx}, ${ty})「${city.name}」领地：沿 ${path.length} 格路线前进，预计 ${Math.round(duration / 1000)} 秒抵达`,
  });
  broadcastMarchState();
}

function recallMarch(p, id) {
  const march = state.marches.get(String(id || ''));
  if (!march || march.uid !== p.uid) {
    send(p.ws, { t: 'toast', text: '这支部队已不在你的出征队列中' });
    return sendMarches(p.uid);
  }

  // 连续点击 / 已经下令召回：每支部队只允许召回一次
  if (march.recallUsed || march.status === 'returning') {
    send(p.ws, {
      t: 'march-recall-denied',
      id: march.id,
      reason: '这支部队已经召回，不能再次召回',
      status: march.status,
      recallUsed: true,
      arriveAt: march.arriveAt,
    });
    send(p.ws, { t: 'toast', text: '这支部队已经召回，不能再次召回' });
    return sendMarches(p.uid);
  }
  if (march.status === 'fighting') {
    send(p.ws, {
      t: 'march-recall-denied',
      id: march.id,
      reason: '交战中不能召回部队',
      status: march.status,
      recallUsed: false,
    });
    send(p.ws, { t: 'toast', text: '交战中不能召回部队' });
    return;
  }
  if (march.status !== 'marching' && march.status !== 'garrison') {
    send(p.ws, { t: 'toast', text: '当前部队不能召回' });
    return sendMarches(p.uid);
  }
  if (Number(march.troops) <= 0) {
    send(p.ws, { t: 'toast', text: '兵力为 0 的部队不能召回' });
    return sendMarches(p.uid);
  }

  const now = Date.now();
  if (march.status === 'garrison') {
    // 驻军状态没有行军路线，直接从驻军格走最短路径回城
    beginReturn(march, march.troops, now);
    march.recallUsed = true;
    march.recalledAt = now;
    send(p.ws, {
      t: 'march-recalled',
      id: march.id,
      status: march.status,
      troops: march.troops,
      arriveAt: march.arriveAt,
    });
    send(p.ws, { t: 'toast', text: '驻军部队已开始返程' });
    broadcastMarchState();
    broadcastResources();
    return;
  }
  const path = Array.isArray(march.path) ? march.path : [];
  const steps = Math.max(0, path.length - 1);
  const speedMs = Math.max(1, Number(march.speedMs) || cfg().marchSecondsPerTile * 1000);
  const startAt = Number(march.startAt) || now;
  const arriveAt = Number(march.arriveAt) || startAt;
  const progress = Math.max(0, Math.min(1, (now - startAt) / Math.max(1, arriveAt - startAt)));
  const currentIndex = Math.min(steps, Math.max(0, Math.floor(progress * steps)));
  // 从当前所在格子掉头，沿攻打路线原路返回己方核心格
  const returnPath = path.slice(0, currentIndex + 1).reverse();
  const returnSteps = Math.max(0, returnPath.length - 1);

  march.returnPath = returnPath;
  march.returnSteps = returnSteps;
  march.status = 'returning';
  march.recallUsed = true;
  march.recalledAt = now;
  march.battleId = '';
  // 召回后不再追击目标，并从目标的 chasedBy 里移除自己
  if (march.chaseTargetId) {
    const oldTarget = state.marches.get(march.chaseTargetId);
    if (oldTarget && Array.isArray(oldTarget.chasedBy)) {
      oldTarget.chasedBy = oldTarget.chasedBy.filter((mid) => mid !== march.id);
    }
    march.chaseTargetId = '';
  }
  march.startAt = now;
  march.arriveAt = now + returnSteps * speedMs;
  march.travelMs = returnSteps * speedMs;

  send(p.ws, {
    t: 'march-recalled',
    id: march.id,
    status: 'returning',
    recallUsed: true,
    arriveAt: march.arriveAt,
    returnPath,
  });
  send(p.ws, {
    t: 'toast',
    text: `已下令召回：部队从当前格子沿原路返回「${march.homeCityName || '本方城池'}」`,
  });
  broadcastMarchState();
}


/** 每座已建成兵营降低的每日每兵粮耗百分比；多座兵营相加，最多 100% */
function troopUpkeepReductionOf(p) {
  let total = 0;
  for (const entry of buildingsOf(p)) {
    if (buildingIdOf(entry) !== 'barracks') continue;
    const def = roomBuildings().find((b) => b && b.id === 'barracks');
    total += Math.max(0, Math.min(100, Number(def && def.upkeepReduce) || 0));
  }
  return Math.min(100, total);
}

/** 行军/驻军的粮耗归属城池：从部队发兵城池的核心格反查 cityId */
function marchHomeCityId(map, p, march) {
  const fallback = playerCity(p)?.id || '';
  const home = march.home || march.from;
  if (!home) return fallback;
  const index = cityIndexAt(map, home.x, home.y);
  return index >= 0 ? map.cities[index].id : fallback;
}

/** 粮草不足时优先削减野外驻扎/行军部队，尽量保留城池内兵力 */
function applyTroopGroupShares(group, survivors) {
  const cityTroops = Math.max(0, Number(group.cityTroops) || 0);
  const marchSources = group.marches.map((march) => ({
    march,
    troops: Math.max(0, Number(march.troops) || 0),
  }));
  const before = cityTroops + marchSources.reduce((sum, item) => sum + item.troops, 0);
  if (!before || survivors >= before) return;

  const cityShare = Math.min(cityTroops, survivors);
  let remaining = survivors - cityShare;
  addCityStock(group.cityId, 'troops', cityShare - cityTroops);

  for (const item of marchSources) {
    const share = Math.min(item.troops, remaining);
    item.march.troops = share;
    remaining -= share;
  }
  // 裁到 0 的野外部队直接从出征队列移除，否则会在驻军状态下长期残留在地图上
  pruneEmptyMarches('粮耗裁兵');
}

/** 每日兵粮结算：城池兵和从该城派出的驻军，都从该城库存扣粮 */
function settleTroopFood(p) {
  const perTroop = Math.max(0, Math.floor(Number(cfg().troopFoodPerDay) || 0));
  if (perTroop <= 0) return null;
  const reductionPercent = troopUpkeepReductionOf(p);
  const factor = 1 - reductionPercent / 100;
  if (factor <= 0) return null;

  const map = roomMap();
  const groups = new Map();
  for (const city of playerCities(p)) {
    groups.set(city.id, {
      cityId: city.id,
      cityTroops: troopsOfCity(city.id),
      marches: [],
    });
  }
  for (const march of state.marches.values()) {
    if (!march || march.uid !== p.uid) continue;
    const homeCityId = marchHomeCityId(map, p, march);
    let group = groups.get(homeCityId);
    if (!group) {
      const fallback = playerCity(p);
      if (!fallback) continue;
      if (!groups.has(fallback.id)) {
        groups.set(fallback.id, { cityId: fallback.id, cityTroops: troopsOfCity(fallback.id), marches: [] });
      }
      group = groups.get(fallback.id);
    }
    group.marches.push(march);
  }

  const rate = perTroop * factor;
  let beforeTotal = 0;
  let afterTotal = 0;
  let foodBeforeTotal = 0;
  let foodUsedTotal = 0;

  for (const group of groups.values()) {
    const stock = cityStockOf(group.cityId);
    const marchTroops = group.marches.reduce(
      (sum, march) => sum + Math.max(0, Math.floor(Number(march.troops) || 0)),
      0,
    );
    const before = group.cityTroops + marchTroops;
    const foodBefore = Math.max(0, Math.floor(Number(stock.food) || 0));
    const need = Math.ceil(before * rate);
    let after = before;
    let foodUsed = need;

    beforeTotal += before;
    foodBeforeTotal += foodBefore;

    if (foodBefore >= need) {
      stock.food = foodBefore - need;
    } else {
      after = rate > 0 ? Math.max(0, Math.min(before, Math.floor(foodBefore / rate))) : before;
      foodUsed = Math.min(foodBefore, Math.ceil(after * rate));
      stock.food = foodBefore - foodUsed;
      applyTroopGroupShares(group, after);
    }

    afterTotal += after;
    foodUsedTotal += foodUsed;
  }

  if (!beforeTotal) return null;
  return {
    deducted: beforeTotal - afterTotal,
    before: beforeTotal,
    after: afterTotal,
    foodUsed: foodUsedTotal,
    perTroop,
    reductionPercent,
    foodBefore: foodBeforeTotal,
    foodAfter: foodBeforeTotal - foodUsedTotal,
  };
}

/** 把裁兵结果发给该玩家，客户端用游戏内 toast 弹出 */
function sendTroopUpkeepNotice(p, upkeep) {
  if (!upkeep || upkeep.deducted <= 0 || !p.ws) return;
  send(p.ws, {
    t: 'troop-upkeep',
    before: upkeep.before,
    after: upkeep.after,
    deducted: upkeep.deducted,
    foodPerTroop: upkeep.perTroop,
    food: upkeep.foodAfter,
    text: `粮草不足，今日军粮无法供给 ${upkeep.deducted} 名士兵，兵员 ${upkeep.before} → ${upkeep.after}`,
  });
}

// 切换一天：服务端改统一时钟，按每位玩家的建筑数量重算当天产出（不到保底补到保底），然后广播资源
function advanceDay() {
  if (state.phase !== 'playing') return;
  state.day += 1;
  state.dayStartedAt = Date.now();
  const players = roundParticipantList();
  const upkeepNotices = [];
  const blockNotices = [];
  for (const p of players) {
    // 每座城按自己的建筑产出入该城库存；钱粮不足后台保底时补到主城
    const out = creditCityDailyProduction(p);
    // 先让部队吃粮，再向宗主缴税；粮不够时裁减到剩余粮能供养的兵数
    const upkeep = settleTroopFood(p);
    if (upkeep && upkeep.deducted > 0) upkeepNotices.push({ p, upkeep });
    const blockNotice = settleSchemeBlockDaily(p);
    if (blockNotice) blockNotices.push({ p, notice: blockNotice });
  }
  collectDailyTribute(1);
  broadcastResources();
  for (const item of upkeepNotices) sendTroopUpkeepNotice(item.p, item.upkeep);
  for (const item of blockNotices) {
    if (item.notice.closed && item.notice.text) send(item.p.ws, { t: 'toast', text: item.notice.text });
    sendSchemeState(item.p);
  }
  saveRoundSnapshotNow();
  checkHonorVictory();
  const first = players[0]?.dailyOutput;
  console.log(
    `[对局] 第 ${state.day} 天：${players.length} 名玩家结算，每人 钱+${first ? first.money : 0} 粮+${first ? first.food : 0} 兵+${first ? first.troops : 0}（含每日保底 钱${cfg().minDailyMoney}/粮${cfg().minDailyFood}，兵粮消耗 ${cfg().troopFoodPerDay}/兵）`,
  );
  if (upkeepNotices.length) {
    console.log(
      `[兵粮] 第 ${state.day} 天裁兵：${upkeepNotices.map(({ p, upkeep }) => `${p.name} ${upkeep.before}→${upkeep.after}（-${upkeep.deducted}）`).join('，')}`,
    );
  }
}

// 开局启动对局时钟：day=1，之后每「产出周期」（后台配置的 daySeconds）秒推进一天
function startGameClock() {
  stopDayTimer();
  state.day = 1;
  state.dayStartedAt = Date.now();
  state.dayTimer = setInterval(advanceDay, cfg().daySeconds * 1000);
}

// 从快照恢复时按当天已过去的进度对齐下一次推进，避免重启后倒计时先归零、服务器却还没结算
function alignGameClock() {
  stopDayTimer();
  const dayMs = Math.max(1000, (Number(cfg().daySeconds) || 10) * 1000);
  const now = Date.now();
  const elapsed = Math.max(0, now - (Number(state.dayStartedAt) || now));
  const wait = Math.max(0, dayMs - (elapsed % dayMs));
  state.dayTimer = setTimeout(() => {
    advanceDay();
    state.dayTimer = setInterval(advanceDay, dayMs);
  }, wait);
}

// 对局结束/重置：停表、清掉本局资源账本，下一局重新按配置初始化
function stopGameClock() {
  stopResultTimer();
  state.resultReturnAt = 0;
  stopDayTimer();
  stopMarchTimer();
  clearBuildTimers();
  clearSchemeRuntime();
  state.day = 0;
  state.dayStartedAt = 0;
  state.roundResources.clear();
  state.cityResources.clear();
  state.roundHonor.clear();
  state.shopPurchases.clear();
  state.roundBuildings.clear();
  state.roundBuildQueue.clear();
  state.marches.clear();
  state.battles.clear();
  state.vassalInfo.clear();
  state.vassals.clear();
  state.vassalOffers.clear();
  state.vassalRequests.clear();
  state.vassalOrders.clear();
  state.roundDeprived.clear();
  state.tradeOffers.clear();
  state.recruitCooldowns.clear();
  state.transportCooldowns.clear();
  for (const p of allPlayers()) {
    p.resources = null;
    p.dailyOutput = null;
  }
}

/* ------------------------------------------------------------------ */
/* 对局结算 / 玩家退出 / 房间快照                                      */
/* ------------------------------------------------------------------ */

function roundRankings() {
  return roundParticipantList()
    .map((p) => {
      const res = resourcesOf(p);
      return {
        id: p.id,
        name: p.name,
        seat: p.seat,
        color: p.color || '',
        city: playerCity(p) ? { id: playerCity(p).id, name: playerCity(p).name } : null,
        honor: Number(res.honor) || 0,
        money: Number(res.money) || 0,
        food: Number(res.food) || 0,
        troops: Number(res.troops) || 0,
        outOfRound: state.roundLeft.has(p.uid),
      };
    })
    .sort((a, b) => b.honor - a.honor || b.money - a.money);
}

function roundEndPayload() {
  const result = state.roundResult || {};
  const winnerUid = result.winnerUid || '';
  const winner = winnerUid
    ? roundRankings().find((p) => p.id === (state.roundProfiles.get(winnerUid)?.id || '')) || null
    : null;
  return {
    t: 'round-end',
    round: state.round,
    mode: result.mode || cfg().victoryMode,
    modeName: result.label || victoryLabel(result.mode || cfg().victoryMode),
    reason: result.reason || '本局结束',
    winner,
    rankings: roundRankings(),
    at: result.at || Date.now(),
    returnAt: Number(result.returnAt) || 0,
    autoReturnSeconds: RESULT_AUTO_RETURN_SECONDS,
    canReturn: true,
  };
}

/** 结算界面自动回房倒计时（秒）：到点结束本局、房间回到空闲，玩家仍留在房间里 */
const RESULT_AUTO_RETURN_SECONDS = 10;

function stopResultTimer() {
  if (state.resultTimer) clearTimeout(state.resultTimer);
  state.resultTimer = null;
}

function scheduleResultTimer() {
  stopResultTimer();
  if (state.phase !== 'result') return;
  const result = state.roundResult || {};
  // 旧快照没有 returnAt：按结算时刻 + 10 秒补算
  const returnAt = Number(state.resultReturnAt)
    || Number(result.returnAt)
    || (Number(result.at) || Date.now()) + RESULT_AUTO_RETURN_SECONDS * 1000;
  state.resultTimer = setTimeout(() => {
    state.resultTimer = null;
    finishResultToIdle();
  }, Math.max(0, returnAt - Date.now()));
}

function sendRoundEndToOnline() {
  const online = roundPlayerList();
  const payload = roundEndPayload();
  for (const p of online) send(p.ws, payload);
}

/** 结束本局并进入结算：停止时钟/部队，弹出结算界面；10 秒倒计时后自动结束本局回到空闲房间 */
function endRound(reason, winnerUid = '', resultMode = '', resultLabel = '') {
  if (state.phase !== 'playing') return;
  stopRoundTimer();
  stopDayTimer();
  stopMarchTimer();
  clearBuildTimers();
  state.phase = 'result';
  const at = Date.now();
  state.resultReturnAt = at + RESULT_AUTO_RETURN_SECONDS * 1000;
  state.roundResult = {
    winnerUid: winnerUid || '',
    mode: resultMode || cfg().victoryMode,
    label: resultLabel || '',
    reason,
    at,
    returnAt: state.resultReturnAt,
  };
  sendRoundEndToOnline();
  scheduleResultTimer();
  broadcastLobby();
  saveRoundSnapshotNow();
  const winner = winnerUid ? roundProfileOf(winnerUid) : null;
  console.log(
    `[对局] 结算：${reason}${winner ? `，胜者 ${winner.name}` : ''}（${victoryLabel(state.roundResult.mode)}），${RESULT_AUTO_RETURN_SECONDS} 秒后回房`,
  );
}

/** 荣誉达标检查：任意参与者荣誉达到目标即立刻结算 */
function checkHonorVictory() {
  if (state.phase !== 'playing') return;
  if (roomMode() !== 'endless') return;
  if (cfg().victoryMode !== 'honor') return;
  const target = Math.max(1, Number(cfg().victoryHonor) || 1);
  let winner = null;
  for (const p of roundParticipantList()) {
    const res = resourcesOf(p);
    if ((Number(res.honor) || 0) >= target && (!winner || res.honor > (resourcesOf(winner).honor || 0))) {
      winner = p;
    }
  }
  if (!winner) return;
  endRound(`${winner.name} 荣誉达到 ${target}，达成胜利条件`, winner.uid);
}

/** 清理某位玩家在本局的部队/交战引用（退出本局时用） */
function clearPlayerRoundForces(uid) {
  for (const [mid, march] of state.marches) {
    if (march.uid === uid) state.marches.delete(mid);
  }
  for (const [bid, battle] of state.battles) {
    if (battle.attackerMarchId && !state.marches.has(battle.attackerMarchId)) {
      state.battles.delete(bid);
      continue;
    }
    if (Array.isArray(battle.supportMarchIds)) {
      battle.supportMarchIds = battle.supportMarchIds.filter((mid) => state.marches.has(mid));
    }
    if (Array.isArray(battle.defenderSupportIds)) {
      battle.defenderSupportIds = battle.defenderSupportIds.filter((mid) => state.marches.has(mid));
    }
  }
}

/**
 * 争霸模式退出结算：
 * - 附庸：全部领地与账本钱粮兵转给宗主，收益按宗主当前副城数量重新套用统一衰减；
 * - 宗主：直接附庸全部解除关系并独立，自己的城池变为无主城；
 * - 独立势力：城池变为无主城。
 * 无主城保留已完成建筑与分到该城的钱粮兵。
 */
function settleHegemonyExit(p) {
  const lordInfo = state.vassalInfo.get(p.uid) || null;
  const hadVassals = !!(state.vassals.get(p.uid) && state.vassals.get(p.uid).size);
  const detached = [];

  if (lordInfo) {
    detachDirectVassals(p.uid);
    const lord = relationProfile(lordInfo.lordUid);
    if (lord) {
      const moved = transferAllCities(p.uid, lord.uid);
      const seized = moved.seized || { money: 0, food: 0, troops: 0 };
      detachVassal(p.uid);
      syncRoundProfileCities(p.uid, []);
      syncRoundProfileCities(lord.uid, playerCities(lord).map((city) => city.id));
      return { type: 'vassal', lord, moved, seized, detached };
    }
  }

  if (hadVassals) {
    detached.push(...detachDirectVassals(p.uid));
  }
  const abandoned = abandonPlayerCitiesToNeutral(p.uid);
  return { type: hadVassals ? 'lord' : 'independent', abandoned, detached };
}

/** 玩家主动「退出本局」：不立即解散房间，按胜利条件决定结算或保留快照 */
function leaveRound(p, source = '退出本局') {
  if (state.phase !== 'playing') return;
  if (!state.roundPlayers.has(p.uid)) return;
  if (state.roundLeft.has(p.uid)) return;
  const room = currentRoom();
  // 房主主动退出本局：对局继续，等结算倒计时结束再解散房间（不是立即解散）
  if (room && room.playerCreated && Number(room.hostUid) === Number(p.uid)) {
    room.dissolveAfterRound = true;
    saveRoomsConfig();
  }
  const mode = roomMode();
  const settlement = mode === 'hegemony' ? settleHegemonyExit(p) : null;
  state.roundLeft.add(p.uid);
  p.ready = false;
  p.inGame = false;
  clearPlayerRoundForces(p.uid);
  const allLeft = activeRoundParticipants().length === 0;
  send(p.ws, {
    t: 'round-exit',
    text: allLeft
      ? `你已${source}；所有玩家都已退出本局，房间已清空并恢复空闲`
      : mode === 'hegemony'
        ? `你已${source}；争霸模式已结算你的领地，房间会保留本局`
        : `你已${source}；房间会按胜利条件保留，重新登录可以回到本局`,
  });
  if (allLeft) {
    // 房主已退出且没有其他活跃玩家：没有结算界面可等，直接解散并让大家回大厅
    if (room && room.playerCreated && room.dissolveAfterRound) {
      dissolvePlayerRoom(room, '房主已退出对局，房间已解散');
      return;
    }
    resetRoomToIdle(`${p.name}${source}，所有玩家都已退出本局，房间已清空并恢复空闲`);
    return;
  }
  let sysText = `${p.name}${source}，房间继续保留`;
  if (mode === 'hegemony' && settlement) {
    if (settlement.type === 'vassal') {
      sysText = `${p.name}${source}，其领地「${settlement.moved.names.join('、') || '无'}」与钱粮兵转归宗主 ${settlement.lord.name}，收益按统一副城衰减重新计算`;
    } else if (settlement.type === 'lord') {
      sysText = `${p.name}${source}，${settlement.detached.length} 名附庸解除关系成为独立势力，其 ${settlement.abandoned.count} 座城池变为无主城`;
    } else {
      sysText = `${p.name}${source}，其 ${settlement.abandoned.count} 座城池变为无主城，建筑与钱粮兵保留`;
    }
  }
  broadcast({ t: 'sys', text: sysText }, p.uid);
  broadcastLobby();
  broadcastResources();
  if (settlement && (settlement.type === 'vassal' || settlement.type === 'lord')) broadcastRelations();
  saveRoundSnapshotNow();

  if (mode === 'hegemony') {
    if (!checkHegemonyVictory()) {
      const soloUid = promptHegemonySoloIfNeeded();
      if (soloUid) {
        const lone = state.players.get(soloUid);
        saveRoundSnapshotNow();
        sendHegemonySoloPrompt(soloUid);
        if (lone) {
          broadcast({ t: 'sys', text: `房间只剩 ${lone.name} 一位玩家，等待其选择继续争霸或登基` });
        }
        console.log(`[对局] ${p.name} 退出后房间只剩 ${lone ? lone.name : soloUid}，等待选择继续争霸/登基`);
      } else {
        console.log(`[对局] ${p.name} 退出本局（争霸模式），剩余活跃 ${activeRoundParticipants().length} 人`);
      }
    }
    return;
  }

  const victory = cfg().victoryMode;
  if (victory === 'survival') {
    const active = activeRoundParticipants();
    if (active.length <= 1) {
      const winner = active[0] || null;
      endRound(
        winner ? `其他玩家已退出，${winner.name} 成为唯一存活势力` : '所有玩家都已退出本局',
        winner ? winner.uid : '',
      );
    }
  } else if (victory === 'honor') {
    checkHonorVictory();
  }
  console.log(`[对局] ${p.name} 退出本局，房间继续（${victoryLabel(victory)}），剩余活跃 ${activeRoundParticipants().length} 人`);
}

/**
 * 结算结束（10 秒倒计时到点，或玩家提前点「返回」）：
 * 结束本局、清空本局运行态，玩家回到房间大厅，房间回到空闲状态，可直接准备下一局。
 */
function finishResultToIdle(source = '结算倒计时结束') {
  if (state.phase !== 'result') return;
  const room = currentRoom();
  // 房主在对局中途退出：房间保留到结算倒计时结束，此时才解散并把所有玩家送回大厅
  if (room && room.playerCreated && room.dissolveAfterRound) {
    dissolvePlayerRoom(room, '房主已退出对局，结算结束，房间已解散');
    return;
  }
  const result = state.roundResult || {};
  const winner = result.winnerUid ? roundProfileOf(result.winnerUid) : null;
  state.resultReturnAt = 0;
  resetRoomToIdle(
    `${source}${winner ? `，${winner.name} 获胜` : ''}：本局已结束，房间恢复空闲，可重新准备下一局`,
    { keepRound: true },
  );
}

/* ------------------------------------------------------------------ */
/* 房间快照：全部离线 / 服务重启后仍保留本局，并补算离线期间产出        */
/* ------------------------------------------------------------------ */

function buildRoundSnapshot() {
  return {
    version: 1,
    savedAt: Date.now(),
    phase: state.phase,
    round: state.round,
    roundStartedAt: state.roundStartedAt,
    day: state.day,
    dayStartedAt: state.dayStartedAt,
    profiles: [...state.roundProfiles.values()],
    roundPlayers: [...state.roundPlayers],
    roundLeft: [...state.roundLeft],
    hegemonySoloPromptUid: state.hegemonySoloPromptUid || '',
    cityAssignments: [...state.cityAssignments.entries()],
    cityOwners: [...state.cityOwners.entries()],
    runtimeCityLevels: [...state.runtimeCityLevels.entries()],
    neutralCities: [...state.neutralCities.entries()],
    resources: [...state.roundResources.entries()],
    cityResources: [...state.cityResources.entries()],
    roundHonor: [...state.roundHonor.entries()],
    shopPurchases: [...state.shopPurchases.entries()],
    recruitCooldowns: [...state.recruitCooldowns.entries()],
    transportCooldowns: [...state.transportCooldowns.entries()],
    roundBuildings: [...state.roundBuildings.entries()],
    roundBuildQueue: [...state.roundBuildQueue.entries()],
    marches: [...state.marches.values()],
    battles: [...state.battles.values()],
    vassalInfo: [...state.vassalInfo.entries()],
    deprived: [...state.roundDeprived],
    roundResult: state.roundResult,
  };
}

function saveRoundSnapshotNow() {
  if (state.phase !== 'playing' && state.phase !== 'result') return false;
  if (!state.roundPlayers.size) return false;
  const ok = saveRoundSnapshot(buildRoundSnapshot(), currentRoomId());
  if (ok) state.roundSnapshotSavedAt = Date.now();
  return ok;
}

/** 按「玩家缺席期间」补算若干天产出；返回补算的天数 */
function catchUpDays(now = Date.now()) {
  if (state.phase !== 'playing') return 0;
  const dayMs = Math.max(1000, (Number(cfg().daySeconds) || 10) * 1000);
  const last = Number(state.dayStartedAt) || now;
  const elapsed = Math.max(0, now - last);
  const days = Math.floor(elapsed / dayMs);
  if (days <= 0) return 0;
  const players = roundParticipantList();
  // 逐日补算：先产出、再兵粮消耗、再收税，避免多天合并后兵粮消耗算错
  const upkeepTotals = [];
  for (let i = 0; i < days; i += 1) {
    for (const p of players) {
      creditCityDailyProduction(p);
      const upkeep = settleTroopFood(p);
      if (upkeep && upkeep.deducted > 0) {
        const total = upkeepTotals.find((item) => item.p.uid === p.uid);
        if (total) total.deducted += upkeep.deducted;
        else upkeepTotals.push({ p, deducted: upkeep.deducted });
      }
    }
    collectDailyTribute(1);
  }
  if (upkeepTotals.length) {
    console.log(
      `[兵粮] 离线补算 ${days} 天裁兵：${upkeepTotals.map(({ p, deducted }) => `${p.name} -${deducted}`).join('，')}`,
    );
  }
  state.day += days;
  state.dayStartedAt = last + days * dayMs;
  return days;
}

function restoreRoundSnapshotFromDisk() {
  const snap = loadRoundSnapshot(currentRoomId());
  if (!snap || !snap.profiles || !snap.profiles.length) return false;
  if (snap.phase !== 'playing' && snap.phase !== 'result') return false;
  try {
    state.round = Number(snap.round) || 1;
    state.roundStartedAt = Number(snap.roundStartedAt) || Date.now();
    state.day = Number(snap.day) || 1;
    state.dayStartedAt = Number(snap.dayStartedAt) || Date.now();
    state.roundPlayers = new Set(snap.roundPlayers || snap.profiles.map((p) => p.uid));
    state.roundProfiles = new Map((snap.profiles || []).map((p) => [p.uid, p]));
    state.roundLeft = new Set(snap.roundLeft || []);
    state.hegemonySoloPromptUid = String(snap.hegemonySoloPromptUid || '');
    state.cityAssignments = new Map(snap.cityAssignments || []);
    state.cityOwners = new Map(snap.cityOwners || []);
    if (!state.cityOwners.size) {
      for (const profile of snap.profiles || []) {
        const ids = Array.isArray(profile.cityIds) ? profile.cityIds : [profile.cityId].filter(Boolean);
        for (const cityId of ids) state.cityOwners.set(cityId, profile.uid);
      }
    }
    // 把权威归属表回填到快照档案：旧快照可能只有一座主城的 cityId、
    // cityIds 为空，不能继续把空数组写回档案。
    for (const [uid, profile] of state.roundProfiles) {
      const owned = ownedCityIdsOf(uid);
      if (!owned.length) continue;
      profile.cityIds = owned;
      if (!owned.includes(profile.cityId)) profile.cityId = owned[0];
    }
    state.runtimeCityLevels = new Map(snap.runtimeCityLevels || []);
    initializeCityLevels();
    if (Array.isArray(snap.neutralCities)) {
      state.neutralCities = new Map(snap.neutralCities);
    }
    // 资源恢复：新快照直接恢复每城库存；旧快照只有玩家总账，按当时城池均分迁成每城库存。
    state.cityResources = new Map(snap.cityResources || []);
    state.roundHonor = new Map(snap.roundHonor || []);
    state.roundResources = new Map();
    if (!state.cityResources.size) {
      for (const [uid, row] of new Map(snap.resources || [])) {
        const ids = ownedCityIdsOf(uid);
        const src = row && typeof row === 'object' ? row : {};
        for (const key of ['money', 'food', 'troops']) {
          const total = Math.max(0, Math.floor(Number(src[key]) || 0));
          if (!ids.length) {
            if (key === 'money' && total > 0) {
              // 没有城池的旧玩家资源暂记在玩家荣誉账本旁边没有意义，保留为 0；
            }
            continue;
          }
          const base = Math.floor(total / ids.length);
          const remainder = total - base * ids.length;
          ids.forEach((cityId, index) => {
            const stock = cityStockOf(cityId);
            stock[key] = base + (index === 0 ? remainder : 0);
          });
        }
        if (src.honor !== undefined) state.roundHonor.set(uid, Math.max(0, Math.floor(Number(src.honor) || 0)));
      }
    } else {
      for (const [uid, row] of new Map(snap.resources || [])) {
        if (row && row.honor !== undefined && !state.roundHonor.has(uid)) {
          state.roundHonor.set(uid, Math.max(0, Math.floor(Number(row.honor) || 0)));
        }
      }
    }
    for (const uid of state.roundPlayers) state.roundResources.set(uid, createPlayerResourceView(uid));
    for (const [uid] of state.roundProfiles) {
      if (!state.roundResources.has(uid)) state.roundResources.set(uid, createPlayerResourceView(uid));
    }
    state.shopPurchases = new Map(snap.shopPurchases || []);
    // 招兵 / 运输冷却随快照恢复：按游戏内天数保存，旧毫秒时间戳自动换算
    state.recruitCooldowns = restoreDayCooldowns(snap.recruitCooldowns);
    state.transportCooldowns = restoreDayCooldowns(snap.transportCooldowns);
    state.roundBuildings = new Map(snap.roundBuildings || []);
    state.roundBuildQueue = new Map(snap.roundBuildQueue || []);
    state.marches = new Map((snap.marches || []).map((m) => [m.id, m]));
    state.battles = new Map((snap.battles || []).map((b) => [b.id, b]));
    // 旧快照里可能残留兵力为 0 的部队：恢复时先按交战关系过滤，避免重启后把它们重新画到地图上
    pruneEmptyMarches('快照恢复');
    // 旧快照的附庸关系只有单一 taxRate：恢复时拆成「对钱 / 对粮」两个税率
    state.vassalInfo = new Map((snap.vassalInfo || []).map(([uid, info]) => {
      if (!info || !info.lordUid) return [uid, info];
      const legacy = info.taxRate !== undefined ? info.taxRate : 0;
      return [uid, {
        lordUid: info.lordUid,
        taxMoneyRate: info.taxMoneyRate !== undefined ? info.taxMoneyRate : legacy,
        taxFoodRate: info.taxFoodRate !== undefined ? info.taxFoodRate : legacy,
      }];
    }));
    state.roundDeprived = new Set(snap.deprived || []);
    state.vassals = new Map();
    for (const [vassalUid, info] of state.vassalInfo) {
      if (!info || !info.lordUid) continue;
      let set = state.vassals.get(info.lordUid);
      if (!set) {
        set = new Set();
        state.vassals.set(info.lordUid, set);
      }
      set.add(vassalUid);
    }
    state.vassalOffers = new Map();
    state.roundResult = snap.roundResult || null;
    state.nextMarchId = Math.max(1, ...(snap.marches || []).map((m) => (Number(String(m.id).replace(/^M-/, '')) || 0) + 1));
    state.nextBattleId = Math.max(1, ...(snap.battles || []).map((b) => (Number(String(b.id).replace(/^B-/, '')) || 0) + 1));
    state.phase = snap.phase === 'result' ? 'result' : 'playing';
    // 结算中恢复：按快照里的 returnAt 续上 10 秒回房倒计时（已过期就立刻回房）
    state.resultReturnAt = Number(state.roundResult && state.roundResult.returnAt) || 0;
    // 快照期间已经到期的建造先结算，再按离线天数补算产出
    for (const [uid, queue] of state.roundBuildQueue) {
      const done = (queue || []).filter((p) => Number(p.finishAt) <= Date.now());
      if (!done.length) continue;
      const completed = state.roundBuildings.get(uid) || [];
      for (const p of done) completed.push({ id: p.id, name: p.name, cityId: p.cityId || '', completedAt: Number(p.finishAt) || Date.now() });
      state.roundBuildings.set(uid, completed);
      state.roundBuildQueue.set(
        uid,
        (queue || []).filter((p) => Number(p.finishAt) > Date.now()),
      );
    }
    // 先把快照里的时间轴对齐到现在：离线期间的天数按每日产出补算
    const days = catchUpDays(Date.now());
    if (state.phase === 'playing') {
      for (const [uid, queue] of state.roundBuildQueue) {
        for (const pending of queue || []) scheduleBuildCompletion(uid, pending);
      }
      startMarchTimer();
      alignGameClock();
      scheduleRoundTimer();
    }
    if (state.phase === 'result') scheduleResultTimer();
    console.log(
      `[快照] 已恢复第 ${state.round} 局（${snap.phase}），参与者 ${state.roundPlayers.size} 人，离线补算 ${days} 天`,
    );
    return true;
  } catch (err) {
    console.warn(`[快照] 恢复失败：${err.message}`);
    return false;
  }
}


function startCountdown() {
  if (state.phase !== 'lobby') return;
  // 进入倒计时前套用后台排程的新规则：城池分配、资源初始化都按新规则走
  applyPendingRule(currentRoom());
  state.phase = 'countdown';
  state.countdown = cfg().countdownSeconds;

  // 倒计时指令只广播给已准备的玩家；候补、没准备的人收不到
  const participants = readyPlayers();
  // 颜色在倒计时开始时由服务器统一分配，并随 lobby 推送刷新玩家列表
  assignPlayerColors();
  // 进入倒计时时就把地图上的城池随机分好：一人一座，不重复
  assignCities();
  sendTo(participants, { t: 'countdown', seconds: state.countdown });
  sendTo(participants, { t: 'sys', text: `全员已准备，${state.countdown} 秒后开始对局` });
  broadcastLobby();
  console.log(`[房间] 开始倒计时，本局玩家 ${participants.length} 人`);
  runCountdownTimer();
}

// 倒计时每 1 秒递减；tick 只发已准备玩家（后台改倒计时秒数时也用这里重排）
function runCountdownTimer() {
  stopCountdownTimer();
  state.countdownTimer = setInterval(() => {
    state.countdown -= 1;
    if (state.countdown <= 0) {
      beginGame();
      return;
    }
    sendTo(readyPlayers(), { t: 'tick', countdown: state.countdown });
    broadcastLobby();
  }, 1000);
}

function cancelCountdown(reason) {
  if (state.phase !== 'countdown') return;
  stopCountdownTimer();
  clearCityAssignments();
  for (const p of seatedPlayers()) p.color = '';
  state.phase = 'lobby';
  state.countdown = 0;
  broadcastLobby();
  broadcast({ t: 'sys', text: reason || '倒计时已取消' });
}

function backToLobby() {
  stopCountdownTimer();
  stopRoundTimer();
  stopGameClock();
  clearCityAssignments();
  state.phase = 'lobby';
  state.countdown = 0;
  state.roundPlayers.clear();
  state.roundProfiles.clear();
  state.roundLeft.clear();
  state.roundResult = null;
  state.hegemonySoloPromptUid = '';
  clearRoundSnapshot(currentRoomId());
  for (const p of seatedPlayers()) {
    p.ready = false;
    p.color = '';
  }
  broadcastLobby();
}

/**
 * 所有本局玩家都退出后（或结算结束）：把房间彻底恢复为空闲状态。
 * 清除本局全部运行态（城池/资源/部队/交战/建筑/计谋/关系/交易/快照），
 * 保留在线大厅玩家和座位，但取消准备与对局身份。
 * keepRound=true 时保留局数，结算回房后下一局接着计数；默认归零。
 */
function resetRoomToIdle(message = '本局已结束，房间恢复空闲', options = {}) {
  stopResultTimer();
  state.resultReturnAt = 0;
  stopCountdownTimer();
  stopRoundTimer();
  // stopGameClock 会停掉行军/建造/计谋计时器并清空资源、建筑、部队、交战、关系、交易等
  stopGameClock();
  clearCityAssignments();
  state.phase = 'lobby';
  state.countdown = 0;
  if (!options.keepRound) state.round = 0;
  state.roundStartedAt = 0;
  state.roundPlayers.clear();
  state.roundProfiles.clear();
  state.roundLeft.clear();
  state.roundResult = null;
  state.hegemonySoloPromptUid = '';
  state.roundSnapshotSavedAt = 0;
  state.runtimeCityLevels.clear();
  state.neutralCities.clear();
  clearRoundSnapshot(currentRoomId());
  for (const p of allPlayers()) {
    p.ready = false;
    p.inGame = false;
    p.color = '';
    p.resources = null;
    p.dailyOutput = null;
  }
  broadcast({ t: 'sys', text: message });
  broadcastLobby();
  console.log(`[对局] 房间 ${currentRoomId()} 已清空并恢复空闲：${message}`);
}

// 后台「解散房间」：结束当前对局/倒计时，所有玩家回到大厅列表并取消准备（座位保留，回合数归零）
function dissolveRoom(actor = '管理员', options = {}) {
  stopCountdownTimer();
  stopRoundTimer();
  stopGameClock();
  clearCityAssignments();
  state.phase = 'lobby';
  state.countdown = 0;
  state.round = 0;
  state.roundStartedAt = 0;
  state.roundPlayers.clear();
  state.roundProfiles.clear();
  state.roundLeft.clear();
  state.roundResult = null;
  state.hegemonySoloPromptUid = '';
  if (!options.skipSnapshot) clearRoundSnapshot(currentRoomId());
  for (const p of allPlayers()) {
    p.ready = false;
    p.color = '';
    p.inGame = false;
  }

  broadcast({
    t: 'sys',
    text: options.message || `房间已被${actor}解散，所有玩家回到大厅，请重新准备`,
  });
  broadcastLobby();
  console.log(`[后台] 解散房间：${state.players.size} 名玩家回到大厅，准备状态已清除`);
  return { players: state.players.size };
}

/* ------------------------------------------------------------------ */
/* 后台：重置房间                                                      */
/* ------------------------------------------------------------------ */

// 「重置房间」：结束当前对局 → 房间回到空闲大厅 → 清空该房间全部运行时数据 → 玩家回到房间大厅。
// 保留项只有在线连接（players）、进场顺序（nextSeq）、房间创建时间（startedAt）和座位号：
// 这些都是「房间大厅」层面的东西，重置的是本局运行态，不是把人赶出房间。
const RESET_KEEP_KEYS = new Set(['players', 'nextSeq', 'startedAt']);

function resetRoom(actor = '管理员', options = {}) {
  const s = roomContext.getStore() || fallbackState;
  if (!s) return { players: 0 };

  // 1) 先停掉所有本局定时器：它们的回调闭包还指着旧的账本、出征部队、建造队列
  stopCountdownTimer();
  stopRoundTimer();
  stopGameClock(); // 含 day / march / build / scheme 计时器与资源账本
  clearCityAssignments();

  // 2) 运行时数据整体归零：容器就地 clear（不换对象引用，避免异步回调拿到旧容器）
  const fresh = createRoomState();
  for (const key of Object.keys(s)) {
    if (RESET_KEEP_KEYS.has(key)) continue;
    const cur = s[key];
    if (cur instanceof Map || cur instanceof Set) cur.clear();
    else if (Array.isArray(cur)) cur.length = 0;
    else s[key] = fresh[key];
  }

  // 3) 玩家：清掉本局身份、颜色、准备状态、账本与城池归属，停在房间大厅
  for (const p of allPlayers()) {
    p.ready = false;
    p.color = '';
    p.inGame = false;
    p.resources = null;
    p.dailyOutput = null;
    p.buildings = [];
    p.cityId = '';
    p.cityIds = [];
  }

  // 4) 本局快照直接作废，重进也不该看到重置前的地图
  if (!options.skipSnapshot) clearRoundSnapshot(currentRoomId());

  // 5) 逐个下发大厅身份（phase=lobby / inGame=false），客户端据此退出对局画面回到大厅
  for (const p of allPlayers()) {
    send(p.ws, {
      t: 'login',
      uid: p.uid,
      id: p.id,
      name: p.name,
      role: p.role,
      seat: p.seat,
      color: p.color,
      replaced: false,
      inGame: false,
      phase: 'lobby',
    });
  }

  broadcast({
    t: 'sys',
    text: options.message || `房间已被${actor}重置：本局已结束，房间回到空闲大厅，请重新准备`,
  });
  broadcastLobby();
  console.log(`[后台] 重置房间：${allPlayers().length} 名玩家回到大厅，运行时数据已清空`);
  return { players: allPlayers().length };
}

function maybeAutoStart() {
  if (state.phase !== 'lobby') return;
  // 玩家自建房间由房主手动点「开始」；后台创建的房间必须坐满且全员准备才自动倒计时
  if (currentRoom()?.playerCreated) return;
  if (canStartGame()) startCountdown();
}

/* ------------------------------------------------------------------ */
/* 后台：应用配置                                                      */
/* ------------------------------------------------------------------ */

// 后台「应用配置」后重置整个房间：正在进行的对局立即结束、所有人回大厅并取消准备，
// 再按进场顺序（seq）重新排座：前 capacity 人坐 1..capacity 号座，其余按顺序进候补队列
function reseatAll(reason) {
  stopCountdownTimer();
  stopRoundTimer();
  stopGameClock();
  clearCityAssignments();
  state.phase = 'lobby';
  state.countdown = 0;
  state.roundPlayers.clear();
  state.roundProfiles.clear();
  state.roundLeft.clear();
  state.roundResult = null;
  state.hegemonySoloPromptUid = '';
  clearRoundSnapshot(currentRoomId());

  const cap = cfg().capacity;
  const ordered = allPlayers().sort((a, b) => a.seq - b.seq);
  for (const p of ordered) {
    p.role = 'overflow';
    p.seat = 0;
    p.ready = false;
  }
  let seat = 1;
  for (const p of ordered) {
    if (seat > cap) break;
    p.role = 'player';
    p.seat = seat;
    seat += 1;
  }

  // 逐人下发新的身份/座位（带 phase / inGame=false，客户端据此退出对局画面回大厅）
  for (let i = 0; i < ordered.length; i++) {
    const p = ordered[i];
    send(p.ws, {
      t: 'login',
      uid: p.uid,
      id: p.id,
      name: p.name,
      role: p.role,
      seat: p.seat,
      color: p.color,
      replaced: false,
      inGame: false,
      phase: 'lobby',
    });
    if (p.role === 'overflow') {
      send(p.ws, {
        t: 'toast',
        text: `配置已更新（座位上限 ${cap}），你在候补队列第 ${i - cap + 1} 位，有人退出会自动补位`,
      });
    }
  }

  broadcast({ t: 'sys', text: reason });
  broadcastLobby();
  const seatedCount = Math.min(ordered.length, cap);
  console.log(`[后台] 配置更新：重置大厅，${seatedCount} 人占座，${ordered.length - seatedCount} 人候补`);
  return { seated: seatedCount, overflow: ordered.length - seatedCount };
}

function applyAdminConfig() {
  config.applied = normalizeConfig(config.draft, config.applied);
  config.draft = cloneConfig(config.applied);

  saveConfig();
  writeSchemeProfile();

  // 模板只影响「以后创建的房间」；已有房间的规则/地图在创建时已固定，不重置、不回大厅
  console.log(
    `[后台] 保存房间模板（已有房间 ${rooms.size} 个不变） 座位=${config.applied.capacity} 倒计时=${config.applied.countdownSeconds} 单局=${config.applied.roundSeconds} 资源=${config.applied.startMoney}/${config.applied.startFood}/${config.applied.startTroops}/${config.applied.startHonor}`,
  );
}

/* ------------------------------------------------------------------ */
/* 静态资源                                                            */
/* ------------------------------------------------------------------ */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

function serveStatic(req, res) {
  let pathname = '/';
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Bad Request');
    return;
  }
  // 入口：/ 直接进大厅（没登录过的浏览器会被大厅页自己送回 /login）
  if (pathname === '/') {
    res.writeHead(302, { Location: '/hall' });
    res.end();
    return;
  }
  if (pathname === '/login' || pathname === '/login/') pathname = '/login.html';
  if (pathname === '/hall' || pathname === '/hall/') pathname = '/hall.html';
  // 管理后台单独入口：/admin 与 /admin/ 都指向后台首页
  if (pathname === '/admin' || pathname === '/admin/') pathname = '/admin/index.html';

  const filePath = path.resolve(CLIENT_DIR, '.' + pathname);
  if (!filePath.startsWith(CLIENT_DIR + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Forbidden');
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404 Not Found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(data);
  });
}

/* ------------------------------------------------------------------ */
/* 玩家间交易                                                          */
/* ------------------------------------------------------------------ */

function tradeKindOf(key) {
  return TRADE_KINDS.find((kind) => kind.key === key) || null;
}

function tradeAmountOf(raw) {
  const n = Math.round(Number(raw));
  return Number.isFinite(n) && n >= 1 && n <= 9999 ? n : 0;
}

/** 读取某位玩家在某种交易资源上的可用余额 */
function tradeBalanceOf(uid, key) {
  if (key === 'premium') return premiumOfUid(uid);
  const res = ensureRoundResources(uid);
  return Math.max(0, Math.floor(Number(res[key]) || 0));
}

function tradeSpend(uid, key, qty) {
  if (key === 'premium') {
    const hit = findUserByUid(uid);
    if (!hit) return false;
    if (premiumOfUser(hit.user) < qty) return false;
    hit.user.premium = premiumOfUser(hit.user) - qty;
    return true;
  }
  const res = ensureRoundResources(uid);
  if ((Number(res[key]) || 0) < qty) return false;
  res[key] = (Number(res[key]) || 0) - qty;
  return true;
}

function tradeGain(uid, key, qty) {
  if (key === 'premium') {
    const hit = findUserByUid(uid);
    if (!hit) return false;
    hit.user.premium = premiumOfUser(hit.user) + qty;
    return true;
  }
  const res = ensureRoundResources(uid);
  res[key] = (Number(res[key]) || 0) + qty;
  return true;
}

function tradeTextOf(part) {
  const meta = tradeKindOf(part.key);
  return `${meta ? meta.name : part.key} ${part.qty}`;
}

function sendPremiumNow(uid) {
  const online = state.players.get(uid);
  if (online) send(online.ws, { t: 'premium', premium: premiumOfUid(uid) });
}

function sendTradeOffer(offer) {
  const target = state.players.get(offer.toUid);
  const from = relationProfile(offer.fromUid);
  if (!target || !from) return;
  send(target.ws, {
    t: 'trade-offer',
    tradeId: offer.id,
    fromId: from.id,
    fromName: from.name,
    give: { ...offer.give },
    want: { ...offer.want },
    expiresAt: offer.expiresAt,
  });
}

/** 校验一笔交易里的资源项是否合法、指定的一方余额是否足够 */
function validateTradeParts(fromUid, toUid, give, want, { checkFrom, checkTo }) {
  if (!tradeKindOf(give.key) || !tradeKindOf(want.key)) return '交易资源类型无效';
  if (!cfg().tradeKinds[give.key] || !cfg().tradeKinds[want.key]) return '该资源类型当前不允许交易';
  if (!give.qty || !want.qty) return '交易数量需为 1–9999 的整数';
  if (checkFrom && tradeBalanceOf(fromUid, give.key) < give.qty) {
    return `${TRADE_KINDS.find((k) => k.key === give.key).name}不足：需要 ${give.qty}，当前 ${tradeBalanceOf(fromUid, give.key)}`;
  }
  if (checkTo && tradeBalanceOf(toUid, want.key) < want.qty) {
    return `${TRADE_KINDS.find((k) => k.key === want.key).name}不足：需要 ${want.qty}，当前 ${tradeBalanceOf(toUid, want.key)}`;
  }
  return '';
}

/** 删除同一对玩家之间尚未处理的旧交易，避免同时挂多单 */
function clearPairTrades(fromUid, toUid) {
  for (const [id, offer] of state.tradeOffers) {
    const sameDirection = offer.fromUid === fromUid && offer.toUid === toUid;
    const reverseDirection = offer.fromUid === toUid && offer.toUid === fromUid;
    if (sameDirection || reverseDirection) state.tradeOffers.delete(id);
  }
}

function createTrade(p, msg, toPublicId) {
  if (state.phase !== 'playing') return send(p.ws, { t: 'toast', text: '对局未在进行中' });
  const target = roundPlayerByPublicId(toPublicId);
  if (!target) return send(p.ws, { t: 'toast', text: '找不到该玩家' });
  if (target.uid === p.uid) return send(p.ws, { t: 'toast', text: '不能和自己交易' });
  if (!state.players.get(target.uid)) return send(p.ws, { t: 'toast', text: '对方当前不在线，无法发起交易' });

  const give = { key: String(msg.give && msg.give.key || ''), qty: tradeAmountOf(msg.give && msg.give.qty) };
  const want = { key: String(msg.want && msg.want.key || ''), qty: tradeAmountOf(msg.want && msg.want.qty) };
  const error = validateTradeParts(p.uid, target.uid, give, want, { checkFrom: true, checkTo: false });
  if (error) return send(p.ws, { t: 'toast', text: error });

  clearPairTrades(p.uid, target.uid);
  const id = `T-${state.nextTradeOfferId++}`;
  const offer = {
    id,
    fromUid: p.uid,
    toUid: target.uid,
    give,
    want,
    createdAt: Date.now(),
    expiresAt: Date.now() + 5 * 60 * 1000,
  };
  state.tradeOffers.set(id, offer);
  sendTradeOffer(offer);
  send(p.ws, {
    t: 'trade-created',
    tradeId: id,
    text: `交易请求已发送给 ${target.name}：你提供 ${tradeTextOf(give)}，希望获得 ${tradeTextOf(want)}`,
  });
  return;
}

function findTradeFor(p, tradeId) {
  const offer = state.tradeOffers.get(String(tradeId || ''));
  if (!offer) return { error: '交易请求不存在或已处理' };
  if (offer.toUid !== p.uid) return { error: '这笔交易不是发给你的' };
  if (Date.now() > offer.expiresAt) {
    state.tradeOffers.delete(offer.id);
    return { error: '交易请求已过期' };
  }
  return { offer };
}

function acceptTrade(p, msg) {
  const found = findTradeFor(p, msg.tradeId);
  if (found.error) return send(p.ws, { t: 'trade-result', ok: false, action: 'accept', text: found.error });
  const offer = found.offer;
  const fromOnline = state.players.get(offer.fromUid);
  if (!fromOnline) return send(p.ws, { t: 'trade-result', ok: false, action: 'accept', text: '发起方当前不在线，无法完成交易' });
  const error = validateTradeParts(offer.fromUid, offer.toUid, offer.give, offer.want, { checkFrom: true, checkTo: true });
  if (error) return send(p.ws, { t: 'trade-result', ok: false, action: 'accept', text: error });

  // 先扣双方的付出，再发双方的所得；所有余额已在上面校验过
  tradeSpend(offer.fromUid, offer.give.key, offer.give.qty);
  tradeSpend(offer.toUid, offer.want.key, offer.want.qty);
  tradeGain(offer.fromUid, offer.want.key, offer.want.qty);
  tradeGain(offer.toUid, offer.give.key, offer.give.qty);
  state.tradeOffers.delete(offer.id);

  if (offer.give.key === 'premium' || offer.want.key === 'premium') saveAccounts();
  broadcastResources();
  if (offer.give.key === 'premium' || offer.want.key === 'premium') {
    sendPremiumNow(offer.fromUid);
    sendPremiumNow(offer.toUid);
  }

  const from = relationProfile(offer.fromUid);
  const to = relationProfile(offer.toUid);
  const textFrom = `交易完成：${to ? to.name : '对方'} 接受了你的请求，你给出 ${tradeTextOf(offer.give)}，获得 ${tradeTextOf(offer.want)}`;
  const textTo = `交易完成：你给出 ${tradeTextOf(offer.want)}，获得 ${tradeTextOf(offer.give)}`;
  send(fromOnline.ws, { t: 'trade-result', ok: true, action: 'accept', text: textFrom });
  send(p.ws, { t: 'trade-result', ok: true, action: 'accept', text: textTo });
  sendTo(roundPlayerList(), {
    t: 'sys',
    text: `${from ? from.name : '玩家'} 与 ${to ? to.name : '玩家'} 完成交易：${tradeTextOf(offer.give)} ⇄ ${tradeTextOf(offer.want)}`,
  });
  saveRoundSnapshotNow();
}

function rejectTrade(p, msg) {
  const found = findTradeFor(p, msg.tradeId);
  if (found.error) return send(p.ws, { t: 'trade-result', ok: false, action: 'reject', text: found.error });
  const offer = found.offer;
  state.tradeOffers.delete(offer.id);
  const from = relationProfile(offer.fromUid);
  const fromOnline = state.players.get(offer.fromUid);
  if (fromOnline) send(fromOnline.ws, { t: 'toast', text: `${p.name} 拒绝了你的交易请求` });
  send(p.ws, { t: 'trade-result', ok: true, action: 'reject', text: '已拒绝该交易' });
  return;
}

function ignoreTrade(p, msg) {
  const found = findTradeFor(p, msg.tradeId);
  if (found.error) return send(p.ws, { t: 'trade-result', ok: false, action: 'ignore', text: found.error });
  // 忽略是静默取消：只清掉请求，不通知发起方
  state.tradeOffers.delete(found.offer.id);
  send(p.ws, { t: 'trade-result', ok: true, action: 'ignore', text: '已忽略该交易' });
}

function counterTrade(p, msg) {
  const found = findTradeFor(p, msg.tradeId);
  if (found.error) return send(p.ws, { t: 'trade-result', ok: false, action: 'counter', text: found.error });
  const old = found.offer;
  const give = { key: String(msg.give && msg.give.key || ''), qty: tradeAmountOf(msg.give && msg.give.qty) };
  const want = { key: String(msg.want && msg.want.key || ''), qty: tradeAmountOf(msg.want && msg.want.qty) };
  const error = validateTradeParts(p.uid, old.fromUid, give, want, { checkFrom: true, checkTo: false });
  if (error) return send(p.ws, { t: 'trade-result', ok: false, action: 'counter', text: error });

  const target = state.players.get(old.fromUid);
  if (!target) return send(p.ws, { t: 'trade-result', ok: false, action: 'counter', text: '对方当前不在线，无法还价' });
  state.tradeOffers.delete(old.id);
  const id = `T-${state.nextTradeOfferId++}`;
  const offer = {
    id,
    fromUid: p.uid,
    toUid: old.fromUid,
    give,
    want,
    createdAt: Date.now(),
    expiresAt: Date.now() + 5 * 60 * 1000,
  };
  state.tradeOffers.set(id, offer);
  sendTradeOffer(offer);
  send(p.ws, {
    t: 'trade-result',
    ok: true,
    action: 'counter',
    text: `已还价：你提供 ${tradeTextOf(give)}，希望获得 ${tradeTextOf(want)}，等待对方回应`,
  });
}

/* ------------------------------------------------------------------ */
/* 消息协议                                                            */
/* ------------------------------------------------------------------ */

function sanitizeText(raw, maxLen) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, maxLen);
}

/** 注册头像：只接受客户端压缩后的方形 data URL，限制体积与图片 MIME */
function sanitizeAvatar(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  if (value.length > MAX_AVATAR_LEN) throw new Error('avatar-too-large');
  if (!AVATAR_DATA_RE.test(value)) throw new Error('avatar-format');
  return value;
}

function escapeXmlText(value) {
  return String(value ?? '').replace(/[<>&"']/g, (ch) => {
    if (ch === '<') return '&lt;';
    if (ch === '>') return '&gt;';
    if (ch === '&') return '&amp;';
    if (ch === '"') return '&quot;';
    return '&apos;';
  });
}

/** 未上传头像时生成持久化默认头像：昵称首字 + 按昵称固定的底色 */
function defaultAvatarForName(name) {
  const initial = Array.from(String(name || '玩家').trim())[0] || '玩';
  const palette = ['#3fe0c8', '#59a7ff', '#ff9f43', '#b78cff', '#ff6b9a', '#8ed05b'];
  let hash = 0;
  for (const ch of String(name || '')) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  const bg = palette[hash % palette.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <rect width="100" height="100" fill="${bg}"/>
  <circle cx="50" cy="42" r="24" fill="rgba(8,18,18,.45)"/>
  <path d="M16 100c4-24 17-37 34-37s30 13 34 37z" fill="rgba(8,18,18,.45)"/>
  <text x="50" y="57" text-anchor="middle" font-family="Microsoft YaHei, sans-serif"
    font-size="38" font-weight="700" fill="#eaf7f4">${escapeXmlText(initial)}</text>
</svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

/** 被剥夺附庸身份后，本局不允许再发起的操作消息（退局 / 聊天不受影响） */
const DEPRIVED_BLOCKED_MESSAGES = new Set([
  'build',
  'cancel-build',
  'demolish-building',
  'enfeoff',
  'attack',
  'scheme',
  'buy',
  'recruit-troops',
  'recharge',
  'chase',
  'recall-march',
  'station-march',
  'retarget-march',
  'retarget-cell',
  'vassal-tax',
  'vassal-deprive',
  'vassal-mobilize',
  'vassal-rebel',
  'vassal-order-reply',
  'vassal-choice',
  'trade-create',
  'trade-counter',
  'trade-accept',
  'trade-reject',
  'trade-ignore',
]);

function handleMessage(client, msg) {
  const p = state.players.get(client.uid);
  if (!p) return;
  if (state.roundDeprived.has(p.uid) && DEPRIVED_BLOCKED_MESSAGES.has(msg.t)) {
    return send(p.ws, { t: 'toast', text: '你已被剥夺附庸身份，本局无法进行这项操作' });
  }

  switch (msg.t) {
    case 'name': {
      // 目前昵称不可更改：注册时定下的昵称就是显示名
      return send(p.ws, { t: 'toast', text: '昵称暂时不能修改' });
    }

    case 'color': {
      // 颜色不再由玩家自选：倒计时开始时服务器统一分配并推送
      return send(p.ws, { t: 'toast', text: '势力颜色由服务器在倒计时开始时统一分配' });
    }

    case 'ready': {
      if (p.role !== 'player') return send(p.ws, { t: 'toast', text: '房间已满，你在候补队列，暂时不能准备' });
      if (state.phase === 'playing') return send(p.ws, { t: 'toast', text: '对局进行中' });
      // 倒计时开始后锁定准备状态：客户端按钮已禁用，服务端也拒绝取消
      if (state.phase === 'countdown') return send(p.ws, { t: 'toast', text: '倒计时已开始，不能取消准备' });
      p.ready = !!msg.ready;
      broadcastLobby();
      maybeAutoStart();
      return;
    }

    // 玩家自建房间：房主在所有在座玩家准备后手动开始
    case 'start-room': {
      const room = currentRoom();
      if (!room || !room.playerCreated) {
        return send(p.ws, { t: 'toast', text: '只有玩家创建的房间才能由房主开始' });
      }
      if (Number(room.hostUid) !== Number(p.uid)) {
        return send(p.ws, { t: 'toast', text: '只有房主可以开始对局' });
      }
      if (state.phase !== 'lobby') {
        return send(p.ws, { t: 'toast', text: state.phase === 'countdown' ? '倒计时已经开始了' : '当前阶段不能开始对局' });
      }
      const seated = seatedPlayers();
      if (!seated.length) return send(p.ws, { t: 'toast', text: '房间里还没有玩家' });
      if (!seated.every((x) => x.ready)) {
        return send(p.ws, { t: 'toast', text: '所有在座玩家准备后才能开始' });
      }
      startCountdown();
      return;
    }

    // 玩家自建房间：房主踢人（只在大厅阶段，被踢玩家回大厅选房）
    case 'kick-player': {
      const room = currentRoom();
      if (!room || !room.playerCreated) {
        return send(p.ws, { t: 'toast', text: '只有玩家创建的房间才有房主权限' });
      }
      if (Number(room.hostUid) !== Number(p.uid)) {
        return send(p.ws, { t: 'toast', text: '只有房主可以踢出玩家' });
      }
      if (state.phase !== 'lobby') {
        return send(p.ws, { t: 'toast', text: '对局开始后不能踢人' });
      }
      const key = String(msg.playerId ?? msg.uid ?? msg.id ?? '').trim();
      if (!key) return send(p.ws, { t: 'toast', text: '缺少要踢出的玩家' });
      const who = allPlayers().find((x) => String(x.id) === key || String(x.uid) === key);
      if (!who) return send(p.ws, { t: 'toast', text: '该玩家不在房间里' });
      if (Number(who.uid) === Number(room.hostUid)) {
        return send(p.ws, { t: 'toast', text: '房主不能踢出自己' });
      }
      try {
        send(who.ws, { t: 'toast', text: '你已被房主移出房间' });
        who.ws.close(4003, 'host-kick');
      } catch {
        /* ignore */
      }
      state.players.delete(who.uid);
      if (sessions.get(who.uid)?.ws === who.ws) sessions.delete(who.uid);
      promoteOverflow();
      broadcast({ t: 'sys', text: `${who.name} 被房主移出房间` }, who.uid);
      broadcastLobby();
      console.log(`[房间] 房主 ${p.name} 踢出 ${room.name} 的 ${who.name}（${who.id}）`);
      return;
    }

    case 'hegemony-choice': {
      if (state.phase !== 'playing' || roomMode() !== 'hegemony') return;
      if (!state.roundPlayers.has(p.uid) || state.roundLeft.has(p.uid)) return;
      const active = activeRoundParticipants();
      if (active.length !== 1 || active[0].uid !== p.uid) {
        return send(p.ws, { t: 'toast', text: '当前不是只剩你一人的争霸局面' });
      }
      const choice = String(msg.choice || '');
      if (choice === 'enthrone') {
        state.hegemonySoloPromptUid = '';
        endRound(`${p.name} 选择登基，成为本局最后的势力`, p.uid, 'hegemony', '登基');
        return;
      }
      if (choice === 'continue') {
        state.hegemonySoloPromptUid = '';
        saveRoundSnapshotNow();
        send(p.ws, { t: 'toast', text: '你选择继续争霸，直到占领全部最高等级城池' });
        broadcast({ t: 'sys', text: `${p.name} 选择继续争霸` });
        return;
      }
      return send(p.ws, { t: 'toast', text: '无效的选择' });
    }

    case 'leave-round':
    case 'stop': {
      if (state.phase !== 'playing') return;
      if (p.role !== 'player') return send(p.ws, { t: 'toast', text: '候补状态不能结束对局' });
      leaveRound(p, '退出了本局');
      return;
    }

    case 'round-return': {
      if (state.phase !== 'result') return;
      return finishResultToIdle(`${p.name} 确认结算`);
    }

    case 'build': {
      return startBuild(p, String(msg.id || msg.buildingId || ''), String(msg.cityId || ''));
    }

    case 'cancel-build': {
      return cancelBuild(p, String(msg.key || msg.buildKey || ''));
    }

    case 'demolish-building': {
      return demolishBuilding(p, String(msg.id || msg.buildingId || ''), String(msg.cityId || ''));
    }

    case 'scheme-block': {
      return schemeBlockToggle(p);
    }

    case 'scheme-intel':
    case 'scheme-steal':
    case 'scheme-incite':
    case 'scheme-fire': {
      return runSchemeAction(p, msg.t.slice('scheme-'.length), msg);
    }

    case 'scheme-claim': {
      return claimSchemeResult(p, msg);
    }

    case 'enfeoff': {
      return enfeoffLandlessPlayer(
        p,
        String(msg.playerId || msg.to || ''),
        String(msg.cityId || ''),
        { money: msg.money, food: msg.food, troops: msg.troops },
      );
    }

    case 'vassal-request': {
      return requestVassal(p, String(msg.to || msg.playerId || ''));
    }

    case 'vassal-response': {
      return resolveVassalRequest(p, msg);
    }

    case 'attack': {
      return attackOrder(p, msg);
    }

    case 'march-to': {
      return marchToTileOrder(p, msg);
    }

    case 'transport-resource': {
      return transportResourceOrder(p, msg);
    }

    case 'recruit-troops': {
      return recruitTroopsOrder(p, msg);
    }

    case 'vassal-choice': {
      return resolveVassalChoice(p, msg);
    }

    case 'vassal-refresh': {
      return send(p.ws, {
        t: 'relations',
        relations: relationsPayload(),
        vassalCosts: vassalRulesPayload(),
      });
    }

    case 'vassal-tax': {
      return setVassalTax(p, msg);
    }

    case 'vassal-deprive': {
      return depriveVassal(p, msg);
    }

    case 'vassal-rebel': {
      return rebelAgainstLord(p);
    }

    case 'vassal-mobilize': {
      return requestVassalSupport(p, msg);
    }

    case 'vassal-order-reply': {
      return resolveVassalOrder(p, msg);
    }

    case 'trade-create': {
      return createTrade(p, msg, msg.toId);
    }

    case 'trade-accept': {
      return acceptTrade(p, msg);
    }

    case 'trade-reject': {
      return rejectTrade(p, msg);
    }

    case 'trade-ignore': {
      return ignoreTrade(p, msg);
    }

    case 'trade-counter': {
      return counterTrade(p, msg);
    }

    case 'recall-march': {
      return recallMarch(p, String(msg.id || ''));
    }

    case 'station-march': {
      return stationMarch(p, String(msg.id || ''));
    }

    case 'retarget-march': {
      return changeMarchTarget(p, msg);
    }

    case 'retarget-cell': {
      return changeMarchCellTarget(p, msg);
    }

    case 'chase': {
      return chaseOrder(p, msg);
    }

    case 'chat': {
      const text = sanitizeText(msg.text, MAX_CHAT_LEN);
      if (!text) return;
      broadcast({ t: 'chat', id: p.id, name: p.name, color: p.color || '', text, at: Date.now() });
      return;
    }

    case 'pm': {
      const text = sanitizeText(msg.text, MAX_CHAT_LEN);
      if (!text) return;
      const target = allPlayers().find((x) => x.id === String(msg.to || ''));
      if (!target) return send(p.ws, { t: 'toast', text: '对方不在线' });
      if (target.uid === p.uid) return send(p.ws, { t: 'toast', text: '不能给自己发私聊' });
      const payload = {
        t: 'pm',
        from: { id: p.id, name: p.name, color: p.color || '' },
        to: { id: target.id, name: target.name },
        text,
        at: Date.now(),
      };
      send(target.ws, payload);
      send(p.ws, payload);
      return;
    }

    case 'group-create': {
      const name = sanitizeText(msg.name, 12);
      if (!name) return send(p.ws, { t: 'toast', text: '群组名称不能为空' });
      if (state.groups.size >= 20) return send(p.ws, { t: 'toast', text: '群组数量已达上限' });
      const id = `G-${String(state.nextGroupId++).padStart(2, '0')}`;
      state.groups.set(id, {
        id,
        name,
        ownerId: p.id,
        members: new Set([p.uid]),
        createdAt: Date.now(),
      });
      broadcastGroups();
      send(p.ws, { t: 'toast', text: `已创建群组「${name}」` });
      return;
    }

    case 'group-invite': {
      const g = state.groups.get(String(msg.groupId || msg.id || ''));
      if (!g) return send(p.ws, { t: 'toast', text: '群组不存在' });
      if (g.ownerId !== p.id) return send(p.ws, { t: 'toast', text: '只有群主可以发起群组邀请' });
      const target = allPlayers().find((x) => x.id === String(msg.to || msg.playerId || ''));
      if (!target) return send(p.ws, { t: 'toast', text: '对方不在线' });
      if (target.uid === p.uid) return send(p.ws, { t: 'toast', text: '不能邀请自己' });
      if (g.members.has(target.uid)) return send(p.ws, { t: 'toast', text: '对方已在该群组中' });
      send(target.ws, {
        t: 'group-invite',
        groupId: g.id,
        groupName: g.name,
        from: { id: p.id, name: p.name },
        at: Date.now(),
      });
      send(p.ws, { t: 'toast', text: `已向 ${target.name} 发送「${g.name}」群组邀请` });
      return;
    }

    case 'group-join': {
      const g = state.groups.get(String(msg.id || ''));
      if (!g) return send(p.ws, { t: 'toast', text: '群组不存在' });
      g.members.add(p.uid);
      broadcastGroups();
      return;
    }

    case 'group-leave': {
      const g = state.groups.get(String(msg.id || ''));
      if (!g) return;
      g.members.delete(p.uid);
      if (g.members.size === 0) state.groups.delete(g.id);
      broadcastGroups();
      return;
    }

    case 'group-dissolve': {
      const g = state.groups.get(String(msg.id || ''));
      if (!g) return send(p.ws, { t: 'toast', text: '群组不存在' });
      if (g.ownerId !== p.id) return send(p.ws, { t: 'toast', text: '只有群主可以解散群组' });
      const members = [...g.members];
      const name = g.name;
      state.groups.delete(g.id);
      for (const uid of members) {
        const member = state.players.get(uid);
        if (member) send(member.ws, { t: 'sys', text: `群组「${name}」已被群主解散` });
      }
      broadcastGroups();
      return;
    }

    case 'gchat': {
      const g = state.groups.get(String(msg.groupId || ''));
      if (!g) return send(p.ws, { t: 'toast', text: '群组不存在' });
      if (!g.members.has(p.uid)) return send(p.ws, { t: 'toast', text: '你还没有加入这个群组' });
      const text = sanitizeText(msg.text, MAX_CHAT_LEN);
      if (!text) return;
      const payload = {
        t: 'gchat',
        groupId: g.id,
        groupName: g.name,
        from: { id: p.id, name: p.name, color: p.color || '' },
        text,
        at: Date.now(),
      };
      for (const member of state.players.values()) {
        if (g.members.has(member.uid)) send(member.ws, payload);
      }
      return;
    }

    case 'recharge': {
      // 玩家提交氪金订单：服务端建单、落库，等后台确认；通过后才加氪金
      const amount = Math.round(Number(msg.amount));
      if (!Number.isFinite(amount) || amount < 1) {
        return send(p.ws, { t: 'toast', text: '请填写有效的氪金数量（1-999999）' });
      }
      const finalAmount = Math.min(999999, amount);
      const hit = findUserByUid(p.uid);
      const order = createRechargeOrder({
        id: `R-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`,
        uid: p.uid,
        usernameKey: hit ? hit.key : '',
        playerId: p.id,
        playerName: p.name,
        amount: finalAmount,
        createdAt: Date.now(),
      });
      send(p.ws, { t: 'recharge-order-created', order });
      send(p.ws, { t: 'toast', text: `氪金订单已提交：${finalAmount}，等待管理员确认后到账` });
      console.log(`[氪金] ${p.name}（${p.id}）提交订单 ${order.id}：${finalAmount}`);
      return;
    }

    case 'buy': {
      // 商店购买：按「单位价格 + 数量」结算，count = 买几份 → 扣 count×单位价格，得 count×数量 资源，无购买上限
      const productId = String(msg.id || '');
      const fail = (text) => {
        send(p.ws, { t: 'toast', text });
        send(p.ws, { t: 'shop-buy-result', ok: false, id: productId });
      };
      const shop = roomShop();
      if (!shop.open) return fail('商店当前未开启');
      if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
        return fail('只能在对局中购买商品');
      }
      const product = shop.products.find((item) => item.id === productId);
      if (!product) return fail('没有这个商品');
      // 「兵」已改到城池面板按城招兵：商店不再接受兵商品购买，避免兵落到主城账本
      if (product.channel === 'city') {
        return fail('兵请在「城池」面板对本城招兵');
      }
      if (!product.enabled) return fail(`${product.name}暂未上架`);

      // 购买份数：每份花「单位价格」该货币，换到「数量」本商品资源
      const count = Math.round(Number(msg.qty));
      if (!Number.isFinite(count) || count < 1) {
        return fail('请填写有效的购买份数');
      }
      const price = Math.max(1, Number(product.price) || 1);
      const amount = Math.max(1, Number(product.amount) || 1);
      const need = count * price;
      const gain = count * amount;
      const payKind = SHOP_PAY_KINDS.find((k) => k.id === product.payKind);
      if (!payKind) return fail('商品支付类型配置有误');

      const hit = findUserByUid(p.uid);
      if (!hit || !hit.user) return fail('账号状态异常，无法购买');

      const res = resourcesOf(p);
      const balance = payKind.id === 'premium' ? premiumOfUser(hit.user) : Number(res[payKind.id]) || 0;
      if (balance < need) {
        return fail(`${payKind.name}不足：需要 ${need}，当前 ${balance}`);
      }

      let premiumAfter = null;
      if (payKind.id === 'premium') {
        hit.user.premium = premiumOfUser(hit.user) - need;
        premiumAfter = hit.user.premium;
        saveAccounts();
      } else {
        res[payKind.id] = (Number(res[payKind.id]) || 0) - need;
      }

      // 商品本身是资源：直接把换到的数量加进去（若支付货币与商品相同，则为净增减）
      res[product.id] = (Number(res[product.id]) || 0) + gain;
      state.roundResources.set(p.uid, res);

      const boughtMap = state.shopPurchases.get(p.uid) || {};
      boughtMap[product.id] = (Number(boughtMap[product.id]) || 0) + count;
      state.shopPurchases.set(p.uid, boughtMap);

      if (premiumAfter !== null) {
        send(p.ws, {
          t: 'premium',
          premium: premiumAfter,
          order: null,
          purchase: { id: product.id, qty: count, gain },
          text: `购买${product.name} ×${gain} 成功`,
        });
      }
      send(p.ws, {
        t: 'shop-buy-result',
        ok: true,
        id: product.id,
        qty: count,
        gain,
        price,
        amount,
        payKind: payKind.id,
        purchased: boughtMap[product.id],
      });
      const priceText = `花费 ${need} ${payKind.name}`;
      send(p.ws, {
        t: 'toast',
        text: `购买成功：${product.name} +${gain}，${priceText}（${price} ${payKind.name} = ${amount} ${product.name}）`,
      });
      broadcastResources();
      saveRoundSnapshotNow();
      checkHonorVictory();
      console.log(`[商店] ${p.name} 购买 ${product.name} +${gain}，${priceText}`);
      return;
    }

    case 'ping':
      send(p.ws, { t: 'pong', at: msg.at });
      return;

    /* [扩展点] 对局内的玩法消息：操作指令、回合提交、状态同步等
     * case 'input': ...
     */

    default:
      send(p.ws, { t: 'toast', text: `未知消息类型：${msg.t}` });
  }
}

function normalizeIp(req) {
  const raw = req.socket.remoteAddress || '';
  return raw.startsWith('::ffff:') ? raw.slice(7) : raw;
}

function parseToken(req) {
  try {
    const token = new URL(req.url, 'http://localhost').searchParams.get('token') || '';
    return TOKEN_PATTERN.test(token) ? token : null;
  } catch {
    return null;
  }
}

// 全局会话表：uid -> { ws, roomId }。同一账号全服只保留一个会话（跨房间也算）
const sessions = new Map();

function handleConnection(ws, req) {
  const url = new URL(req.url || '/ws', 'http://localhost');
  const roomId = url.searchParams.get('room') || '';
  const room = roomId ? rooms.get(roomId) : null;
  if (!room) {
    send(ws, { t: 'toast', text: '房间不存在或已关闭，请返回大厅重新选择房间' });
    ws.close(4004, 'no-room');
    return;
  }
  // 关键：整条连接（含它注册的 message/close 回调与后续 setTimeout）都跑在房间上下文里，
  // 这样下面的 state 代理自动指向这个房间的状态。
  roomContext.run(room.state, () => handleRoomConnection(ws, req));
}

function handleRoomConnection(ws, req) {
  const room = currentRoom();
  const token = parseToken(req);
  if (!token) {
    send(ws, { t: 'toast', text: '缺少账号凭证，请先到登录页登录' });
    ws.close(4000, 'missing-token');
    return;
  }

  const acc = findAccount(token);
  if (!acc) {
    send(ws, { t: 'toast', text: '凭证已失效（该账号已在别处重新登录），请重新登录' });
    ws.close(4000, 'invalid-token');
    return;
  }
  acc.lastSeen = Date.now();
  const ip = normalizeIp(req);
  acc.lastIp = ip;
  saveAccounts();

  // 对局开始后锁房：只有本局仍在局内的玩家可以重连；中途退出的玩家、其他玩家一律拒绝。
  if (state.phase === 'playing' || state.phase === 'result') {
    if (state.roundLeft.has(acc.uid)) {
      send(ws, { t: 'toast', text: '你已在本局中途退出，不能再次进入，请选择其他房间' });
      try {
        ws.close(4006, 'round-exited');
      } catch {
        /* ignore */
      }
      return;
    }
    if (!state.roundPlayers.has(acc.uid)) {
      send(ws, { t: 'toast', text: '本局已经开始，不能中途进入；请等待本局结束或选择其他房间' });
      try {
        ws.close(4005, 'round-locked');
      } catch {
        /* ignore */
      }
      return;
    }
  }

  // 同一账号重复连接（可能在另一个房间）：顶掉旧连接，并作废旧凭证，只给当前会话发一张新凭证。
  const previous = sessions.get(acc.uid);
  let sessionToken = token;
  let replaced = false;
  if (previous && previous.ws !== ws) {
    replaced = true;
    const accountKey = accounts.tokens[token];
    sessionToken = issueToken(accountKey);
    revokeTokensOfUser(accountKey, sessionToken);
    acc.token = sessionToken;
    saveAccounts();
    // 旧连接可能在别的房间：到那个房间的上下文里把它摘掉，让候补补位
    const prevRoom = rooms.get(previous.roomId);
    if (prevRoom) {
      inRoom(prevRoom, () => {
        const p = state.players.get(acc.uid);
        if (p && p.ws === previous.ws) {
          state.players.delete(acc.uid);
          promoteOverflow();
          broadcastLobby();
        }
      });
    }
    send(previous.ws, { t: 'toast', text: '该账号已在其他窗口登录，当前连接被替换，旧凭证已作废' });
    try {
      previous.ws.close(4001, 'replaced');
    } catch {
      /* ignore */
    }
  }
  // 只有本局玩家（已准备且进局的人）重连才补发进入游戏；其余人留在大厅
  const inGame =
    (state.phase === 'playing' || state.phase === 'result') &&
    state.roundPlayers.has(acc.uid) &&
    !state.roundLeft.has(acc.uid);
  const profile = inGame ? roundProfileOf(acc.uid) : null;
  // 断线重连必须从权威归属表恢复城池；只靠 profile 时，旧快照的
  // cityIds 可能为空，会让玩家进房后看不到任何城池。
  const restoredCityIds =
    inGame || (state.phase === 'countdown' && state.cityAssignments.has(acc.uid))
      ? ownedCityIdsOf(acc.uid)
      : [];
  const restoredMainCityId =
    profile && profile.cityId && restoredCityIds.includes(profile.cityId)
      ? profile.cityId
      : restoredCityIds[0] || '';
  const profileSeatFree =
    profile &&
    profile.seat &&
    !allPlayers().some((other) => other.uid !== acc.uid && other.seat === profile.seat);
  const seat = profileSeatFree ? profile.seat : nextSeat();
  if (!seat) {
    send(ws, {
      t: 'roomfull',
      overflow: false,
      text: `房间已满（${cfg().capacity}/${cfg().capacity}），本房间没有候补队列，请选择其他房间`,
    });
    try {
      ws.close(4002, 'room-full');
    } catch {
      /* ignore */
    }
    return;
  }
  // 大厅里不预分配颜色：只有已进入本局（或倒计时中已分到城池）的玩家才带颜色重连
  const hasRoundColor = inGame || (state.phase === 'countdown' && state.cityAssignments.has(acc.uid));
  const color = hasRoundColor ? preferredColor(acc, acc.id) : '';
  if (hasRoundColor && color && acc.color !== color) {
    acc.color = color;
    saveAccounts();
  }

  const client = {
    uid: acc.uid,
    id: acc.id,
    name: acc.name,
    avatar: acc.avatar || '',
    role: 'player',
    seat,
    color,
    badge: factionBadgeForColor(color).glyph,
    badgeColor: factionBadgeForColor(color).color,
    badgeKey: factionBadgeForColor(color).key,
    ready: false,
    ip,
    ws,
    token: sessionToken,
    inGame,
    cityId: restoredMainCityId,
    homeCityId: profile?.homeCityId || state.cityAssignments.get(acc.uid) || restoredMainCityId,
    cityIds: restoredCityIds.slice(),
    joinedAt: Date.now(),
    seq: state.nextSeq++,
    windowStart: Date.now(),
    windowCount: 0,
  };
  state.players.set(acc.uid, client);
  sessions.set(acc.uid, { ws, roomId: currentRoomId() });

  send(ws, {
    t: 'login',
    uid: client.uid,
    id: client.id,
    name: client.name,
    username: acc.username,
    avatar: client.avatar || '',
    role: client.role,
    seat: client.seat,
    color: client.color,
    badge: client.badge,
    badgeColor: client.badgeColor,
    badgeKey: client.badgeKey,
    token: sessionToken,
    replaced: replaced,
    roomId: currentRoomId(),
    roomName: currentRoom()?.name || '',
    playerCreated: !!currentRoom()?.playerCreated,
    isHost: !!currentRoom()?.playerCreated && Number(currentRoom()?.hostUid) === Number(acc.uid),
    hostName: currentRoom()?.hostName || '',
    inGame: client.inGame,
    phase: state.phase,
    premium: premiumOfUser(acc),
    shop: publicShop(),
    tradeKinds: { ...cfg().tradeKinds },
  });
  send(ws, { t: 'hello', protocol: 'lan-web-game', player: { id: client.id, role: client.role } });
  // 本局玩家的断线重连：补发一次「进入游戏」推送，客户端凭这条回到对局画面
  if (state.phase === 'playing' && client.inGame) send(ws, gameStartPayload());
  if (state.phase === 'playing' && client.inGame) sendHegemonySoloPrompt(client.uid);
  if (state.phase === 'playing' && client.inGame) {
    const p = state.players.get(client.uid);
    if (p) {
      sendSchemeState(p);
      flushSchemeResults(p);
    }
  }
  if (state.phase === 'playing' && client.inGame) flushVassalOrders(client.uid);
  // 结算中的房间：重连直接收到结算结果
  if (state.phase === 'result' && client.inGame) send(ws, roundEndPayload());
  if (inGame && state.phase === 'playing') {
    // 回到房间时把缺席期间的资源与部队状态补一遍
    send(ws, resourcesPayload());
    send(ws, marchesPayload(client.uid));
    send(ws, marchStatePayload(client.uid));
  }
  send(ws, groupsPayload(client.uid));
  send(ws, marchesPayload(client.uid));
  send(ws, marchStatePayload(client.uid));

  broadcast({
    t: 'sys',
    text: !client.inGame
      ? `${client.name}入场（第 ${state.round} 局进行中，在大厅等待下一局），座位 ${client.seat}`
      : `${client.name}入场，座位 ${client.seat}`,
  }, client.uid);
  broadcastLobby();
  console.log(
    `[房间] ${client.name}（${client.id}）坐入 ${client.seat} ip=${ip} 在线 ${state.players.size}`,
  );

  ws.on('message', (raw) => {
    if (raw.length > MAX_MESSAGE_BYTES) {
      send(ws, { t: 'toast', text: '消息过大' });
      return;
    }

    const now = Date.now();
    if (now - client.windowStart >= 1000) {
      client.windowStart = now;
      client.windowCount = 0;
    }
    client.windowCount++;
    if (client.windowCount > MAX_MESSAGE_RATE) {
      send(ws, { t: 'toast', text: '操作过快，请稍候' });
      return;
    }

    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      send(ws, { t: 'toast', text: '消息格式错误' });
      return;
    }
    if (!msg || typeof msg.t !== 'string') return;
    inRoom(room, () => handleMessage(client, msg));
  });

  ws.on('close', () => {
    // 关闭事件的回调不一定继承连接建立时的 ALS 上下文，这里显式切回本房间
    inRoom(room, () => {
      if (state.players.get(client.uid) !== client) return; // 已被新会话替换
      // 房主在大厅/倒计时阶段离开：房间立即解散，所有人回大厅选房
      if (
        room.playerCreated &&
        Number(room.hostUid) === Number(client.uid) &&
        (state.phase === 'lobby' || state.phase === 'countdown')
      ) {
        dissolvePlayerRoom(room, '房主已离开，房间已解散');
        return;
      }
      state.players.delete(client.uid);
      if (sessions.get(client.uid)?.ws === ws) sessions.delete(client.uid);
      promoteOverflow();
      broadcast({ t: 'sys', text: `${client.name}离开了` });
      broadcastLobby();

      if (state.phase === 'countdown' && !seatedPlayers().every((x) => x.ready)) {
        cancelCountdown('有玩家离开，倒计时取消');
      }
      // 对局中离线不结束房间：保存快照，荣誉/血战/一方独存都等玩家回来或由房主/后台解散
      if ((state.phase === 'playing' || state.phase === 'result') && state.players.size === 0) {
        saveRoundSnapshotNow();
        console.log('[对局] 所有玩家离线，房间按快照保留');
      }
      // 对局中有人掉线时刷新资源/玩家包，让房间频道立即显示“离线”
      if (state.phase === 'playing' || state.phase === 'result') broadcastResources();

      console.log(`[房间] ${client.name}（${client.id}）离开，在线 ${state.players.size}`);

      /* [扩展点] 掉线：如果他是当前行动方，在这里做托管或判负 */
    });
  });

  ws.on('error', (err) => {
    console.warn(`[ws] 连接异常：${err.message}`);
  });
}

/* ------------------------------------------------------------------ */
/* 后台 API（/api/admin/*，仅本进程、无鉴权，面向局域网内网使用）      */
/* ------------------------------------------------------------------ */

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('too-large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('bad-json'));
      }
    });
    req.on('error', reject);
  });
}

function adminAnalytics() {
  const roundPlayers = roundPlayerList().sort((a, b) => (a.seat || 0) - (b.seat || 0));
  const resourceTotals = { money: 0, food: 0, troops: 0, honor: 0 };
  const dailyTotals = { money: 0, food: 0, troops: 0, stratagem: 0 };
  const buildingCounts = new Map(
    roomBuildings().map((b) => [b.id, { id: b.id, name: b.name, enabled: b.enabled, completed: 0, pending: 0 }]),
  );

  const players = roundPlayers.map((p) => {
    const resources = { ...resourcesOf(p) };
    const daily = p.dailyOutput || dailyProductionOf(p);
    const city = playerCity(p);
    const completed = buildingsOf(p);
    const pending = pendingBuildingsOf(p);

    for (const kind of RESOURCE_KINDS) {
      resourceTotals[kind.key] += Number(resources[kind.key]) || 0;
      dailyTotals[kind.key] += Number(daily[kind.key]) || 0;
    }
    dailyTotals.stratagem += Number(daily.stratagem) || 0;

    for (const entry of completed) {
      const id = buildingIdOf(entry);
      if (buildingCounts.has(id)) buildingCounts.get(id).completed += 1;
    }
    for (const entry of pending) {
      if (buildingCounts.has(entry.id)) buildingCounts.get(entry.id).pending += 1;
    }

    return {
      name: p.name,
      seat: p.seat,
      color: p.color || '',
      city: city ? { id: city.id, name: city.name, color: city.color || '' } : null,
      resources,
      daily: {
        money: Number(daily.money) || 0,
        food: Number(daily.food) || 0,
        troops: Number(daily.troops) || 0,
        stratagem: Number(daily.stratagem) || 0,
      },
      completed: completed.length,
      pending: pending.length,
      buildingCount: completed.length + pending.length,
    };
  });

  const buildingList = [...buildingCounts.values()];
  const totalCompleted = buildingList.reduce((sum, b) => sum + b.completed, 0);
  const totalPending = buildingList.reduce((sum, b) => sum + b.pending, 0);

  return {
    generatedAt: Date.now(),
    players,
    resourceTotals,
    dailyTotals,
    buildings: buildingList,
    totalCompleted,
    totalPending,
    roundPlayers: players.length,
  };
}

function adminState(roomId = '') {
  const room = rooms.get(String(roomId || '')) || rooms.values().next().value || null;

  const build = () => {
    // 固定配置取当前房间快照；模板草稿单独返回，用于「新建房间」模板编辑
    const fixed = { ...cfg() };
    const draft = { ...config.draft };
    const dirty = Object.keys(config.applied).some((k) => config.applied[k] !== draft[k]);
    const runtime = room
      ? { scheme: room.runtime.scheme, shop: roomShop(room), buildings: roomBuildings(room) }
      : { scheme: config.applied.scheme, shop: publicShop(), buildings: roomBuildings() };
    const summary = room ? roomSummary(room) : null;
    // 建筑管理里的「幕府技能」引用当前房间的计谋运行时配置
    const runtimeScheme = runtime.scheme && typeof runtime.scheme === 'object' ? runtime.scheme : {};
    const shogunateSkills = SHOGUNATE_SKILLS.filter((item) => runtimeScheme[item.key]).map((item) => ({
      key: item.key,
      name: item.name,
      desc: item.desc || '',
    }));

    return {
      config: {
        applied: fixed,
        draft,
        dirty,
        // 「重置为默认」用的基准值：默认值只读
        defaults: { ...DEFAULT_CONFIG },
        // 模板是「以后创建房间」的配置来源，已有房间不会被模板改动影响
        template: {
          applied: { ...config.applied },
          draft,
          dirty,
        },
      },
      // 当前配置房间的只读固定配置和运行时可编辑配置
      roomConfig: room
        ? {
            id: room.id,
            name: room.name,
            fixed,
            sourceRule: {
              id: room.ruleId || 'template',
              name: room.ruleLabel || '当前规则模板',
            },
            map: room.fixedMap ? cloneConfig(room.fixedMap) : null,
            mapId: room.fixedMap ? room.fixedMap.id : '',
            cityLevels: room.cityLevels || [],
            listed: room.listed !== false,
            runtime: {
              scheme: runtime.scheme,
              shop: runtime.shop,
              buildings: runtime.buildings,
            },
          }
        : null,
      runtime,
      maps: maps.map((m) => ({
        id: m.id,
        name: m.name,
        width: m.width,
        height: m.height,
        updatedAt: m.updatedAt,
      })),
      buildings: runtime.buildings.map((b) => ({ ...b })),
      buildingDefaults: DEFAULT_BUILDINGS.map((b) => ({ ...b })),
      resources: RESOURCE_KINDS,
      produceKinds: PRODUCE_KINDS,
      shogunateSkills,
      room: summary,
      // 房间列表：后台「房间管理」卡片、大厅选房都用它
      rooms: [...rooms.values()].map((r) => inRoom(r, () => roomSummary(r))),
      // 已保存到后台、尚未创建房间的新房间；客户端完全不可见
      roomDrafts: roomDrafts.map(roomDraftRow),
      // 已保存的游戏规则：创建新房间时选择规则 + 地图，不再复制已有房间
      ruleSets: ruleSets.map(ruleSetRow),
      // 统计分析：当前选中房间的对局账本汇总，随后台 2 秒轮询一起下发
      analytics: room ? adminAnalytics() : null,
      // 地图格子字符表：城池下标 0-9a-z，"." 为空地
      tileChars: { city: CITY_TILE_CHARS, empty: EMPTY_TILE, maxCities: MAX_CITIES },
      // 氪金订单：概览 + 最近 50 条（后台「氪金管理」每页 10 条翻页用）
      orders: {
        stats: rechargeOrderStats(),
        list: loadRechargeOrders(50),
      },
      // 商店配置：当前房间的运行时配置，后台「商店管理」用
      shop: publicShop(),
      shopKinds: SHOP_PRODUCT_KINDS,
      shopPayKinds: SHOP_PAY_KINDS,
    };
  };

  return room ? inRoom(room, build) : build();
}

function findMap(id) {
  return maps.find((m) => m.id === String(id || ''));
}

/* ------------------------------------------------------------------ */
/* 后台：氪金订单审核                                                   */
/* ------------------------------------------------------------------ */

// 同意订单：改订单状态 → 给账号加氪金 → 落库；玩家在线则实时推送到账
function approveRechargeOrder(orderId, actor = '管理员') {
  const { order, changed } = decideRechargeOrder(orderId, 'approved', actor);
  if (!order) return { error: '订单不存在', status: 404 };
  if (!changed) return { order, changed: false, note: '订单已处理过，未重复发放' };

  const hit = order.usernameKey
    ? { key: order.usernameKey, user: accounts.users[order.usernameKey] }
    : findUserByUid(order.uid);
  if (!hit || !hit.user) {
    return { order, changed: true, error: '订单对应的账号已不存在，氪金未发放', status: 200 };
  }

  hit.user.premium = premiumOfUser(hit.user) + order.amount;
  saveAccounts();

  const online = sessions.get(String(order.uid))?.ws;
  if (online) {
    send(online.ws, {
      t: 'premium',
      premium: hit.user.premium,
      order: { id: order.id, amount: order.amount },
    });
    send(online.ws, {
      t: 'toast',
      text: `氪金订单 ${order.id} 已通过，到账 ${order.amount}，当前氪金 ${hit.user.premium}`,
    });
  }
  console.log(
    `[氪金] 订单 ${order.id} 通过（${actor}）：${order.playerName} +${order.amount}，余额 ${hit.user.premium}`,
  );
  return { order, changed: true, premium: hit.user.premium };
}

function rejectRechargeOrder(orderId, actor = '管理员') {
  const { order, changed } = decideRechargeOrder(orderId, 'rejected', actor);
  if (!order) return { error: '订单不存在', status: 404 };
  const online = sessions.get(String(order.uid))?.ws;
  if (changed && online) {
    send(online, { t: 'toast', text: `氪金订单 ${order.id} 未通过审核，未发放氪金` });
  }
  if (changed) console.log(`[氪金] 订单 ${order.id} 拒绝（${actor}）：${order.playerName}`);
  return { order, changed };
}

async function handleAdminApi(req, res, url) {
  const p = url.pathname.replace(/^\/api\/admin/, '') || '/';
  const method = req.method || 'GET';

  try {
    if (method === 'GET' && p === '/state') return sendJson(res, 200, adminState(url.searchParams.get('room') || ''));

    if (method === 'PUT' && p === '/config') {
      const body = await readJsonBody(req);
      config.draft = normalizeConfig(body, config.draft);
      saveConfig();
      writeSchemeProfile();
      return sendJson(res, 200, adminState());
    }

    if (method === 'POST' && p === '/config/apply') {
      applyAdminConfig();
      return sendJson(res, 200, adminState());
    }

    if (method === 'POST' && p === '/config/reset') {
      config.draft = cloneConfig(config.applied);
      saveConfig();
      writeSchemeProfile();
      return sendJson(res, 200, adminState());
    }

    // ---- 房间级运行时配置（计谋 / 商店 / 建筑）----
    const runtimeRoom = () => {
      const id = url.searchParams.get('room') || '';
      return rooms.get(id) || rooms.values().next().value || null;
    };

    if (method === 'GET' && p === '/runtime') {
      const target = runtimeRoom();
      if (!target) return sendJson(res, 404, { error: '没有房间' });
      return sendJson(res, 200, adminState(target.id));
    }

    if (method === 'PUT' && p === '/runtime/scheme') {
      if (!url.searchParams.get('room')) return sendJson(res, 400, { error: '缺少 room 参数，未明确要保存的房间' });
      const target = runtimeRoom();
      if (!target) return sendJson(res, 404, { error: '没有房间' });
      const body = await readJsonBody(req);
      target.runtime.scheme = lockSchemeCooldowns(
        normalizeSchemeConfig(body.scheme ?? body, target.runtime.scheme, target.fixed.daySeconds),
        target.runtime.scheme,
      );
      saveRoomsConfig();
      writeRoomSchemeProfile(target);
      inRoom(target, () => broadcast({ t: 'scheme-config', scheme: publicConfig().scheme }));
      console.log(`[后台] ${target.name} 计谋配置已更新（房间级运行时）`);
      return sendJson(res, 200, adminState(target.id));
    }

    if (method === 'POST' && p === '/runtime/scheme/reset') {
      const target = runtimeRoom();
      if (!target) return sendJson(res, 404, { error: '没有房间' });
      target.runtime.scheme = lockSchemeCooldowns(
        normalizeSchemeConfig(config.applied.scheme, target.runtime.scheme, config.applied.daySeconds),
        target.runtime.scheme,
      );
      saveRoomsConfig();
      writeRoomSchemeProfile(target);
      inRoom(target, () => broadcast({ t: 'scheme-config', scheme: publicConfig().scheme }));
      return sendJson(res, 200, adminState(target.id));
    }

    // ---- 已保存的游戏规则：编辑一套就另存一份，创建新房间时选用 ----
    if (method === 'POST' && p === '/rule-sets') {
      const body = await readJsonBody(req, 128 * 1024);
      const name = String(body.name ?? '').trim().slice(0, 12);
      if (!name) return sendJson(res, 400, { error: '请填写规则名称' });
      if (ruleSets.some((item) => item.name === name)) return sendJson(res, 409, { error: '已有同名规则配置' });
      const fixed = normalizeConfig(body.config || body, config.applied);
      const mapId = String(body.mapId || '');
      const map = maps.find((item) => item.id === mapId) || null;
      if (!map) return sendJson(res, 400, { error: '请选择这套规则使用的游戏地图' });
      const cityLevels = normalizeCityLevelDefaults(body.cityLevels, normalizeCityLevels(map.levels), fixed.startTroops);
      const ruleSet = {
        id: `rule-set-${nextRuleSetSeq++}`,
        name,
        createdAt: Date.now(),
        fixed,
        mapId: map.id,
        cityLevels,
        buildings: normalizeRuleBuildings(body.buildings),
      };
      ruleSets.push(ruleSet);
      saveRuleSetsConfig();
      console.log(`[后台] 已保存游戏规则「${ruleSet.name}」（${ruleSet.id}）`);
      return sendJson(res, 200, { ...adminState(), ruleSetId: ruleSet.id });
    }

    const ruleSetMatch = p.match(/^\/rule-sets\/([^/]+)$/);
    if (ruleSetMatch && method === 'PUT') {
      const ruleSet = ruleSets.find((item) => item.id === decodeURIComponent(ruleSetMatch[1]));
      if (!ruleSet) return sendJson(res, 404, { error: '规则配置不存在' });
      const body = await readJsonBody(req, 128 * 1024);
      const name = String(body.name ?? '').trim().slice(0, 12);
      if (!name) return sendJson(res, 400, { error: '请填写规则名称' });
      if (ruleSets.some((item) => item.id !== ruleSet.id && item.name === name)) {
        return sendJson(res, 409, { error: '已有同名规则配置' });
      }
      const fixed = normalizeConfig(body.config || body, config.applied);
      const mapId = String(body.mapId || '');
      const map = maps.find((item) => item.id === mapId) || null;
      if (!map) return sendJson(res, 400, { error: '请选择这套规则使用的游戏地图' });
      const cityLevels = normalizeCityLevelDefaults(body.cityLevels, normalizeCityLevels(map.levels), fixed.startTroops);
      ruleSet.name = name;
      ruleSet.fixed = fixed;
      ruleSet.mapId = map.id;
      ruleSet.cityLevels = cityLevels;
      if (body.buildings !== undefined) ruleSet.buildings = normalizeRuleBuildings(body.buildings);
      saveRuleSetsConfig();
      console.log(`[后台] 已更新游戏规则「${ruleSet.name}」（${ruleSet.id}）`);
      return sendJson(res, 200, { ...adminState(), ruleSetId: ruleSet.id });
    }

    if (ruleSetMatch && method === 'DELETE') {
      const removed = removeRuleSet(decodeURIComponent(ruleSetMatch[1]));
      if (!removed) return sendJson(res, 404, { error: '规则配置不存在' });
      console.log(`[后台] 已删除游戏规则「${removed.name}」（${removed.id}）`);
      return sendJson(res, 200, adminState());
    }

    // ---- 已保存的新房间（只在后台可见，发布后才创建房间）----
    if (method === 'POST' && p === '/room-drafts') {
      const body = await readJsonBody(req, 64 * 1024);
      const name = String(body.name ?? '').trim().slice(0, 12);
      if (!name) return sendJson(res, 400, { error: '请填写房间名称' });
      if (roomDrafts.some((d) => d.name === name)) return sendJson(res, 409, { error: '已有同名已保存房间' });
      if ([...rooms.values()].some((r) => r.name === name)) {
        return sendJson(res, 409, { error: '已有同名房间，换一个房间名称' });
      }
      const built = roomCreationConfig(body.rule);
      if (!built) return sendJson(res, 400, { error: '选择的游戏规则不存在，或该规则还没有选择地图' });
      const draft = {
        id: `room-draft-${nextRoomDraftSeq++}`,
        name,
        createdAt: Date.now(),
        ruleId: built.ruleId,
        ruleLabel: built.ruleLabel,
        mapId: built.mapId,
        mapLabel: built.mapLabel,
        mode: normalizeRoomMode(body.mode),
        cityLevels: built.cityLevels,
        sourceLabel: `${built.ruleLabel} + ${built.mapLabel}`,
        publishedRoomId: '',
        ...roomDraftConfig({ ...built.config, cityLevels: built.cityLevels }),
      };
      roomDrafts.push(draft);
      saveRoomDraftsConfig();
      console.log(`[后台] 已保存新房间「${draft.name}」（${draft.id}，${draft.sourceLabel}），未创建房间`);
      return sendJson(res, 200, { ...adminState(), draftId: draft.id });
    }

    const draftMatch = p.match(/^\/room-drafts\/([^/]+)$/);
    if (draftMatch && method === 'PUT') {
      const body = await readJsonBody(req, 64 * 1024);
      const draft = roomDrafts.find((d) => d.id === decodeURIComponent(draftMatch[1]));
      if (!draft) return sendJson(res, 404, { error: '已保存的新房间不存在' });
      const name = String(body.name ?? '').trim().slice(0, 12);
      if (!name) return sendJson(res, 400, { error: '请填写房间名称' });
      const linked = draft.publishedRoomId ? rooms.get(draft.publishedRoomId) || null : null;
      if (roomDrafts.some((d) => d.id !== draft.id && d.name === name)) {
        return sendJson(res, 409, { error: '已有同名已保存房间' });
      }
      if ([...rooms.values()].some((r) => r.id !== (linked && linked.id) && r.name === name)) {
        return sendJson(res, 409, { error: '已有同名房间，换一个房间名称' });
      }
      const built = roomCreationConfig(body.rule);
      if (!built) return sendJson(res, 400, { error: '选择的游戏规则不存在，或该规则还没有选择地图' });
      draft.name = name;
      draft.ruleId = built.ruleId;
      draft.ruleLabel = built.ruleLabel;
      draft.mapId = built.mapId;
      draft.mapLabel = built.mapLabel;
      draft.mode = normalizeRoomMode(body.mode);
      draft.cityLevels = built.cityLevels;
      draft.sourceLabel = `${built.ruleLabel} + ${built.mapLabel}`;
      Object.assign(draft, roomDraftConfig({ ...built.config, cityLevels: built.cityLevels }));
      saveRoomDraftsConfig();
      console.log(`[后台] 已修改新房间「${draft.name}」（${draft.id}，${draft.sourceLabel}）`);
      return sendJson(res, 200, { ...adminState(), draftId: draft.id });
    }

    const draftActionMatch = p.match(/^\/room-drafts\/([^/]+)\/(publish|unpublish)$/);
    if (draftActionMatch) {
      const draft = roomDrafts.find((d) => d.id === decodeURIComponent(draftActionMatch[1]));
      if (!draft) return sendJson(res, 404, { error: '已保存的新房间不存在' });
      const action = draftActionMatch[2];
      let room = draft.publishedRoomId ? rooms.get(draft.publishedRoomId) || null : null;

      if (action === 'publish') {
        if ([...rooms.values()].some((r) => r.name === draft.name && (!room || r.id !== room.id))) {
          return sendJson(res, 409, { error: '已有同名房间，先修改保存的新房间名称' });
        }
      }

      if (action === 'unpublish') {
        if (!room) return sendJson(res, 400, { error: '该新房间还没有发布' });
        room.listed = false;
        saveRoomsConfig();
        console.log(`[后台] 已下架房间「${room.name}」（${room.id}），客户端大厅不再展示`);
        return sendJson(res, 200, adminState(room.id));
      }

      if (room) {
        if (room.listed !== false) return sendJson(res, 409, { error: '该新房间已发布，请先下架' });
        if (room.state.players.size > 0 || room.state.phase !== 'lobby') {
          return sendJson(res, 409, { error: '房间还有玩家或正在对局，暂时不能重新发布' });
        }
        const config = roomDraftConfig(draft);
        if (!config.fixedMap) return sendJson(res, 400, { error: '请选择地图' });
        room.name = draft.name;
        room.fixed = config.fixed;
        room.fixedMap = config.fixedMap;
        room.cityLevels = config.cityLevels;
        room.runtime = config.runtime;
        room.ruleId = draft.ruleId || 'template';
        room.ruleLabel = draft.ruleLabel || '当前规则模板';
        room.mode = normalizeRoomMode(draft.mode);
        room.listed = true;
        saveRoomsConfig();
        writeRoomSchemeProfile(room);
        console.log(`[后台] 已重新发布房间「${room.name}」（${room.id}）`);
        return sendJson(res, 200, adminState(room.id));
      }

      const config = roomDraftConfig(draft);
      if (!config.fixedMap) return sendJson(res, 400, { error: '请选择地图' });
      room = addRoom(draft.name, {
        ...config,
        ruleId: draft.ruleId || 'template',
        ruleLabel: draft.ruleLabel || '当前规则模板',
        mode: draft.mode,
        listed: true,
      });
      draft.publishedRoomId = room.id;
      saveRoomDraftsConfig();
      saveRoomsConfig();
      writeRoomSchemeProfile(room);
      console.log(`[后台] 已发布新房间「${room.name}」（${room.id}）`);
      return sendJson(res, 200, adminState(room.id));
    }

    if (draftMatch && method === 'DELETE') {
      const draft = roomDrafts.find((d) => d.id === decodeURIComponent(draftMatch[1]));
      if (!draft) return sendJson(res, 404, { error: '已保存的新房间不存在' });
      const linked = draft.publishedRoomId ? rooms.get(draft.publishedRoomId) || null : null;
      if (linked) {
        removeRoomById(linked.id);
        saveRoomsConfig();
      }
      removeRoomDraft(draft.id);
      console.log(`[后台] 已删除新房间「${draft.name}」（${draft.id}${linked ? `，同时删除房间 ${linked.id}` : ''}）`);
      return sendJson(res, 200, adminState());
    }

    // ---- 多房间 ----
    if (method === 'GET' && p === '/rooms') return sendJson(res, 200, adminState().rooms);

    if (method === 'POST' && p === '/rooms') {
      const body = await readJsonBody(req, 64 * 1024);
      const name = String(body.name ?? '').trim().slice(0, 12);
      if (!name) return sendJson(res, 400, { error: '请填写房间名称' });
      let draft = null;
      let publishedRoom = null;
      if (body.draftId) {
        draft = roomDrafts.find((d) => d.id === String(body.draftId)) || null;
        if (!draft) return sendJson(res, 400, { error: '已保存的新房间不存在' });
        publishedRoom = draft.publishedRoomId ? rooms.get(draft.publishedRoomId) || null : null;
      }
      if ([...rooms.values()].some((r) => r.name === name && (!publishedRoom || r.id !== publishedRoom.id))) {
        return sendJson(res, 409, { error: '已有同名房间，换一个名字' });
      }
      let built = null;
      if (draft) {
        const config = roomDraftConfig(draft);
        if (!config.fixedMap) return sendJson(res, 400, { error: '该新房间引用的规则还没有选择地图' });
        built = {
          ruleId: draft.ruleId || 'template',
          ruleLabel: draft.ruleLabel || '已保存规则',
          mapId: config.fixedMap.id,
          mapLabel: `地图「${config.fixedMap.name}」`,
          cityLevels: config.cityLevels,
          mode: normalizeRoomMode(draft.mode),
          config,
        };
      } else {
        built = roomCreationConfig(body.rule);
        if (built) built.mode = normalizeRoomMode(body.mode);
      }
      if (!built || !built.config) return sendJson(res, 400, { error: '选择的游戏规则不存在，或该规则还没有选择地图' });

      // 座位是「创建房间」时的参数，不再属于游戏规则；上限受所选地图 1 级城数量约束
      const capacity = Math.max(1, Math.min(12, Math.round(Number(body.capacity) || 6)));
      const playerLimit = roomCreationPlayerLimit(built);
      if (capacity > playerLimit.limit) {
        return sendJson(res, 400, {
          error: `所选规则的地图只有 ${playerLimit.cityLimit} 座 1 级城可分配，房间座位最多 ${playerLimit.limit} 人`,
        });
      }
      built.config.fixed.capacity = capacity;

      // 已保存的新房间已经发布过：重新发布只更新配置并恢复上架，不重复创建房间
      if (publishedRoom) {
        if (publishedRoom.listed !== false) {
          return sendJson(res, 409, { error: '该新房间已发布，请先下架再重新发布' });
        }
        if (publishedRoom.state.players.size > 0 || publishedRoom.state.phase !== 'lobby') {
          return sendJson(res, 409, { error: '房间还有玩家或正在对局，暂时不能重新发布' });
        }
        publishedRoom.name = name;
        publishedRoom.fixed = cloneConfig(built.config.fixed);
        publishedRoom.fixedMap = cloneConfig(built.config.fixedMap);
        publishedRoom.cityLevels = cloneConfig(built.cityLevels);
        publishedRoom.runtime = cloneConfig(built.config.runtime);
        publishedRoom.ruleId = built.ruleId || 'template';
        publishedRoom.ruleLabel = built.ruleLabel || '当前规则模板';
        publishedRoom.mode = normalizeRoomMode(built.mode);
        publishedRoom.listed = true;
        saveRoomsConfig();
        writeRoomSchemeProfile(publishedRoom);
        console.log(`[后台] 重新发布新房间 ${publishedRoom.name}（${publishedRoom.id}），${built.ruleLabel} + ${built.mapLabel}`);
        return sendJson(res, 200, adminState(publishedRoom.id));
      }

      const room = addRoom(name, {
        ...built.config,
        cityLevels: built.cityLevels,
        ruleId: built.ruleId,
        ruleLabel: built.ruleLabel,
        mode: built.mode,
        listed: true,
      });
      if (draft) {
        draft.publishedRoomId = room.id;
        saveRoomDraftsConfig();
      }
      saveRoomsConfig();
      writeRoomSchemeProfile(room);
      console.log(`[后台] 创建房间 ${room.name}（${room.id}），${built.ruleLabel} + ${built.mapLabel}，共 ${rooms.size} 个`);
      return sendJson(res, 200, adminState(room.id));
    }

    const roomMatch = p.match(/^\/rooms\/([^/]+)(\/settings|\/reset|\/dissolve|\/kick|\/rule)?$/);
    if (roomMatch) {
      const target = rooms.get(decodeURIComponent(roomMatch[1]));
      if (!target) return sendJson(res, 404, { error: '房间不存在' });
      const action = roomMatch[2] || '';

      if (action === '/settings' && method === 'POST') {
        const body = await readJsonBody(req, 64 * 1024);
        const name = String(body.name ?? body.roomName ?? '').trim().slice(0, 12);
        if (!name) return sendJson(res, 400, { error: '房间名称不能为空' });
        if ([...rooms.values()].some((r) => r !== target && r.name === name)) {
          return sendJson(res, 409, { error: '已有同名房间，换一个名字' });
        }
        target.name = name;
        saveRoomsConfig();
        return sendJson(res, 200, adminState(target.id));
      }

      if (action === '/reset' && method === 'POST') {
        inRoom(target, () => resetRoom('管理员'));
        return sendJson(res, 200, adminState(target.id));
      }

      if (action === '/dissolve' && method === 'POST') {
        inRoom(target, () => dissolveRoom('管理员'));
        return sendJson(res, 200, adminState(target.id));
      }

      if (action === '/rule' && method === 'POST') {
        const body = await readJsonBody(req, 64 * 1024);
        const ruleId = String(body.ruleId ?? body.rule ?? '').trim();
        if (!ruleId) return sendJson(res, 400, { error: '请选择要更新到房间的游戏规则' });
        // 空闲校验：对局中 / 倒计时中 / 结算中都不允许更新，必须等本局结束、房间回到大厅空闲状态
        if (target.state.phase !== 'lobby') {
          const busyLabel = target.state.phase === 'countdown'
            ? '正在开局倒计时'
            : target.state.phase === 'result'
              ? '对局结算中'
              : '对局进行中';
          return sendJson(res, 409, { error: `房间${busyLabel}，需等待本局结束、房间回到空闲大厅后才能更新规则` });
        }
        const built = roomCreationConfig(ruleId);
        if (!built || !built.config) {
          return sendJson(res, 400, { error: '选择的游戏规则不存在，或该规则还没有选择地图' });
        }
        target.pendingRule = {
          ruleId: built.ruleId,
          ruleLabel: built.ruleLabel,
          mapId: built.mapId,
          mapLabel: built.mapLabel,
          fixed: cloneConfig(built.config.fixed),
          fixedMap: cloneConfig(built.config.fixedMap),
          cityLevels: cloneConfig(built.cityLevels),
          // 计谋 / 建筑参数也随新规则在下一局生效
          runtime: {
            scheme: cloneConfig(built.config.runtime.scheme),
            buildings: cloneConfig(built.config.runtime.buildings),
          },
          createdAt: Date.now(),
        };
        saveRoomsConfig();
        console.log(`[后台] 房间 ${target.name} 已排程更新规则：${built.ruleLabel} + ${built.mapLabel}，下一局开局生效`);
        return sendJson(res, 200, adminState(target.id));
      }

      if (action === '/kick' && method === 'POST') {
        const body = await readJsonBody(req, 64 * 1024);
        const key = String(body.uid ?? body.id ?? '').trim();
        if (!key) return sendJson(res, 400, { error: '缺少要踢出的玩家标识' });
        return inRoom(target, () => {
          const who = allPlayers().find((x) => x.uid === key || x.id === key);
          if (!who) return sendJson(res, 404, { error: '该玩家不在房间里（可能已离线）' });
          try {
            send(who.ws, { t: 'toast', text: '你已被管理员移出房间' });
            who.ws.close(4003, 'kicked');
          } catch {
            /* ignore */
          }
          state.players.delete(who.uid);
          if (sessions.get(who.uid)?.ws === who.ws) sessions.delete(who.uid);
          promoteOverflow();
          broadcast({ t: 'sys', text: `${who.name} 被管理员移出房间` }, who.uid);
          broadcastLobby();
          if (state.phase === 'countdown' && !seatedPlayers().every((x) => x.ready)) {
            cancelCountdown('有玩家被移出，倒计时取消');
          }
          if (state.phase === 'playing' && state.players.size === 0) backToLobby();
          console.log(`[后台] 踢出 ${target.name} 的玩家 ${who.name}（${who.id}），在线 ${state.players.size}`);
          return sendJson(res, 200, { ok: true, uid: who.uid, state: adminState(target.id) });
        });
      }

      if (!action && method === 'DELETE') {
        removeRoomById(target.id);
        saveRoomsConfig();
        console.log(`[后台] 删除房间 ${target.name}（${target.id}），剩 ${rooms.size} 个`);
        return sendJson(res, 200, adminState());
      }

      if (!action && method === 'GET') {
        return sendJson(res, 200, { room: inRoom(target, () => roomSummary(target)) });
      }
    }

    // 兼容旧接口：不带房间参数时作用在第一个房间
    if (method === 'POST' && p === '/room/dissolve') {
      const first = rooms.values().next().value;
      if (!first) return sendJson(res, 404, { error: '没有房间' });
      inRoom(first, () => dissolveRoom('管理员'));
      return sendJson(res, 200, adminState(first.id));
    }

    if (method === 'POST' && p === '/room/settings') {
      const body = await readJsonBody(req, 64 * 1024);
      const first = rooms.values().next().value;
      if (!first) return sendJson(res, 404, { error: '没有房间' });
      const name = String(body.name ?? body.roomName ?? '').trim().slice(0, 12);
      if (name) {
        first.name = name;
        saveRoomsConfig();
      }
      return sendJson(res, 200, adminState(first.id));
    }

    if (method === 'POST' && p === '/room/kick') {
      const body = await readJsonBody(req, 64 * 1024);
      const first = rooms.values().next().value;
      if (!first) return sendJson(res, 404, { error: '没有房间' });
      return inRoom(first, () => {
        const key = String(body.uid ?? body.id ?? '').trim();
        const who = allPlayers().find((x) => x.uid === key || x.id === key);
        if (!who) return sendJson(res, 404, { error: '该玩家不在房间里（可能已离线）' });
        try {
          send(who.ws, { t: 'toast', text: '你已被管理员移出房间' });
          who.ws.close(4003, 'kicked');
        } catch {
          /* ignore */
        }
        state.players.delete(who.uid);
        promoteOverflow();
        broadcastLobby();
        return sendJson(res, 200, { ok: true, state: adminState(first.id) });
      });
    }

    if (method === 'GET' && p === '/orders') {
      const status = url.searchParams.get('status') || '';
      return sendJson(res, 200, {
        stats: rechargeOrderStats(),
        orders: loadRechargeOrders(200, status),
      });
    }

    if (method === 'GET' && p === '/shop') {
      const target = runtimeRoom();
      return sendJson(res, 200, {
        shop: target ? inRoom(target, () => publicShop()) : publicShop(),
        kinds: SHOP_PRODUCT_KINDS,
        payKinds: SHOP_PAY_KINDS,
        state: adminState(target ? target.id : ''),
      });
    }

    if (method === 'PUT' && p === '/shop') {
      if (!url.searchParams.get('room')) return sendJson(res, 400, { error: '缺少 room 参数，未明确要保存的房间' });
      const target = runtimeRoom();
      if (!target) return sendJson(res, 404, { error: '没有房间' });
      const body = await readJsonBody(req);
      const next = inRoom(target, () => applyShopConfig(body.shop ?? body, target));
      console.log(`[后台] ${target.name} 商店配置已更新：${next.open ? '开启' : '关闭'}，${next.products.filter((x) => x.enabled).length} 项上架`);
      return sendJson(res, 200, { shop: next, state: adminState(target.id) });
    }

    const orderMatch = p.match(/^\/orders\/([^/]+)\/(approve|reject)$/);
    if (orderMatch && method === 'POST') {
      const id = decodeURIComponent(orderMatch[1]);
      const result =
        orderMatch[2] === 'approve' ? approveRechargeOrder(id, '管理员') : rejectRechargeOrder(id, '管理员');
      if (result.error && result.status === 404) return sendJson(res, 404, { error: result.error });
      return sendJson(res, 200, { ...result, state: adminState() });
    }

    if (method === 'GET' && p === '/buildings') {
      const target = runtimeRoom();
      return sendJson(res, 200, {
        buildings: adminState(target ? target.id : '').buildings,
        defaults: DEFAULT_BUILDINGS.map((b) => ({ ...b })),
      });
    }

    if (method === 'PUT' && p === '/buildings') {
      if (!url.searchParams.get('room')) return sendJson(res, 400, { error: '缺少 room 参数，未明确要保存的房间' });
      const target = runtimeRoom();
      if (!target) return sendJson(res, 404, { error: '没有房间' });
      const body = await readJsonBody(req);
      const list = Array.isArray(body.buildings) ? body.buildings : [];
      target.runtime.buildings = target.runtime.buildings.map((b) => {
        const incoming = list.find((x) => x && x.id === b.id);
        return incoming ? normalizeBuilding(incoming, b) : b;
      });
      saveRoomsConfig();
      inRoom(target, () => broadcast({ t: 'buildings', buildings: publicBuildings() }));
      console.log(`[后台] ${target.name} 建筑配置已更新（房间级运行时）`);
      return sendJson(res, 200, adminState(target.id));
    }

    if (method === 'POST' && p === '/buildings/reset') {
      const target = runtimeRoom();
      if (!target) return sendJson(res, 404, { error: '没有房间' });
      target.runtime.buildings = DEFAULT_BUILDINGS.map((b) => normalizeBuilding({}, b));
      saveRoomsConfig();
      inRoom(target, () => broadcast({ t: 'buildings', buildings: publicBuildings() }));
      return sendJson(res, 200, adminState(target.id));
    }

    if (method === 'GET' && p === '/maps') return sendJson(res, 200, { maps: adminState().maps });

    if (method === 'POST' && p === '/maps') {
      const body = await readJsonBody(req);
      const width = clampInt(body.width, MIN_MAP_SIDE, MAX_MAP_SIDE, 24);
      const height = clampInt(body.height, MIN_MAP_SIDE, MAX_MAP_SIDE, 16);
      const id = `map-${Date.now().toString(36)}${nextMapSeq++}`;
      const map = makeMap(id, body.name, width, height);
      maps.push(map);
      dbSaveMaps(maps);
      console.log(`[后台] 新建地图 ${map.name} ${map.width}x${map.height}`);
      return sendJson(res, 200, { maps: adminState().maps, map });
    }

    const mapMatch = p.match(/^\/maps\/([^/]+)$/);
    if (mapMatch) {
      const map = findMap(decodeURIComponent(mapMatch[1]));
      if (!map) return sendJson(res, 404, { error: '地图不存在' });

      if (method === 'GET') {
        return sendJson(res, 200, { map });
      }

      if (method === 'PUT') {
        const body = await readJsonBody(req);
        const width = clampInt(body.width, MIN_MAP_SIDE, MAX_MAP_SIDE, map.width);
        const height = clampInt(body.height, MIN_MAP_SIDE, MAX_MAP_SIDE, map.height);
        const grid = normalizeGrid(body.grid, width, height);
        const rawCities = body.cities === undefined ? map.cities : body.cities;
        const normalized = normalizeCities(rawCities, width, height, grid);

        // 保存前校验：每座城都必须有核心点（核心是否在本城领地，归一化时已校验）
        const missing = normalized.cities.filter((c) => c.x === null || c.y === null);
        if (missing.length) {
          return sendJson(res, 400, {
            error: `${missing.map((c) => `「${c.name}」`).join('、')} 还没有设置核心点，不能保存`,
          });
        }
        const isolated = cityAdjacencyFailures(normalized.cities, normalized.grid, width, height);
        if (isolated.length) {
          return sendJson(res, 400, {
            error: `${isolated.map((name) => `「${name}」`).join('、')} 没有和其他城池接壤，不能保存`,
          });
        }

        map.name = sanitizeMapName(body.name, map.name);
        map.width = width;
        map.height = height;
        map.grid = normalized.grid;
        map.cities = normalized.cities;
        map.levels = cityLevelRowsFromCities(normalized.cities);
        map.updatedAt = Date.now();
        dbSaveMaps(maps);
        return sendJson(res, 200, { map, maps: adminState().maps });
      }

      if (method === 'DELETE') {
        if (maps.length <= 1) return sendJson(res, 400, { error: '至少保留一张地图' });
        maps = maps.filter((m) => m.id !== map.id);
        dbSaveMaps(maps);
        broadcastLobby();
        return sendJson(res, 200, adminState());
      }
    }

    return sendJson(res, 404, { error: '未知接口' });
  } catch (err) {
    const code = err.message === 'too-large' ? 413 : 400;
    return sendJson(res, code, { error: err.message === 'bad-json' ? '请求体不是合法 JSON' : '请求处理失败' });
  }
}

/* ------------------------------------------------------------------ */
/* 登录 API（/api/login、/api/account）                                */
/* ------------------------------------------------------------------ */

// 注册/登录频率限制：只按进程整体计数，不按 IP 判断（同一网络下多人登录互不影响）
const LOGIN_RATE_LIMIT = 120; // 每分钟最多这么多次注册/登录请求
const loginWindow = { start: 0, count: 0 };

function allowLogin() {
  const now = Date.now();
  if (now - loginWindow.start > 60 * 1000) {
    loginWindow.start = now;
    loginWindow.count = 1;
    return true;
  }
  loginWindow.count += 1;
  return loginWindow.count <= LOGIN_RATE_LIMIT;
}

/** 账号资料（昵称/头像）改动后，同步到所有房间里该账号的在线对象与对局档案 */
function refreshAccountProfile(user) {
  if (!user) return;
  for (const room of rooms.values()) {
    const hasLive = room.state.players.has(user.uid);
    const hasProfile = room.state.roundProfiles.has(user.uid);
    if (!hasLive && !hasProfile) continue;
    inRoom(room, () => {
      const live = state.players.get(user.uid);
      if (live) {
        live.name = user.name;
        live.avatar = user.avatar || '';
      }
      const profile = state.roundProfiles.get(user.uid);
      if (profile) {
        profile.name = user.name;
        profile.avatar = user.avatar || '';
      }
      broadcastLobby();
      if (state.phase === 'playing' || state.phase === 'result') {
        broadcastResources();
        broadcastRelations();
      }
    });
  }
}

async function handleLoginApi(req, res, url) {
  const ip = normalizeIp(req);

  if (url.pathname === '/api/account' && req.method === 'GET') {
    const token = url.searchParams.get('token') || '';
    const acc = findAccount(token);
    if (!acc) return sendJson(res, 401, { ok: false, error: '账号无效或不存在' });
    return sendJson(res, 200, {
      ok: true,
      id: acc.id,
      name: acc.name,
      username: acc.username,
      avatar: acc.avatar || '',
    });
  }

  // 修改账号资料：昵称 / 头像。头像不传就保留原头像。
  if (url.pathname === '/api/account' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req, 96 * 1024);
      const token = String(body.token || url.searchParams.get('token') || '').trim();
      const acc = findAccount(token);
      if (!acc) return sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
      const key = usernameKey(acc.username);
      const name = sanitizeText(body.name, MAX_NAME_LEN);
      if (!name) return sendJson(res, 400, { ok: false, error: '昵称不能为空（1–14 个字）' });
      if (name.length > MAX_NAME_LEN) return sendJson(res, 400, { ok: false, error: '昵称最多 14 个字' });
      const duplicate = Object.entries(accounts.users).find(
        ([otherKey, other]) =>
          otherKey !== key && String(other.name || '').trim().toLowerCase() === name.toLowerCase(),
      );
      if (duplicate) return sendJson(res, 409, { ok: false, error: '这个昵称已经有人用了，换一个' });
      let avatar = acc.avatar || '';
      let avatarDefault = !!acc.avatarDefault || avatar.startsWith('data:image/svg+xml');
      if (Object.prototype.hasOwnProperty.call(body, 'avatar')) {
        const clean = sanitizeAvatar(body.avatar);
        if (!clean) return sendJson(res, 400, { ok: false, error: '请先上传一张头像图片' });
        avatar = clean;
        avatarDefault = false;
      } else if (name !== acc.name && (avatarDefault || !avatar)) {
        // 默认头像跟随昵称首字：只改昵称时重新生成，不影响用户自己上传的头像。
        avatar = defaultAvatarForName(name);
        avatarDefault = true;
      }
      acc.name = name;
      acc.avatar = avatar;
      acc.avatarDefault = avatarDefault;
      acc.lastSeen = Date.now();
      acc.lastIp = ip;
      saveAccounts();
      refreshAccountProfile(acc);
      console.log(`[账号] ${acc.id}「${acc.username}」更新资料`);
      return sendJson(res, 200, {
        ok: true,
        id: acc.id,
        username: acc.username,
        name: acc.name,
        avatar: acc.avatar || '',
      });
    } catch (err) {
      if (err.message === 'avatar-too-large') {
        return sendJson(res, 413, { ok: false, error: '头像图片太大了，请换一张小一点的' });
      }
      if (err.message === 'avatar-format') {
        return sendJson(res, 400, { ok: false, error: '头像格式不支持，请上传 PNG / JPG / WebP' });
      }
      const code = err.message === 'too-large' ? 413 : 400;
      return sendJson(res, code, { ok: false, error: err.message === 'bad-json' ? '请求体不是合法 JSON' : '保存失败' });
    }
  }

  // 注册：只需要账号名 + 昵称（不要密码）
  if (url.pathname === '/api/register' && req.method === 'POST') {
    if (!allowLogin()) return sendJson(res, 429, { ok: false, error: '操作过于频繁，请稍后再试' });
    try {
      const body = await readJsonBody(req, 96 * 1024);
      const username = String(body.username ?? '').trim();
      const name = sanitizeText(body.name, MAX_NAME_LEN);
      const avatar = sanitizeAvatar(body.avatar);
      if (!USERNAME_PATTERN.test(username)) {
        return sendJson(res, 400, { ok: false, error: '账号名需要 2–16 位中文、字母、数字、下划线或短横线' });
      }
      if (!name) {
        return sendJson(res, 400, { ok: false, error: '昵称不能为空（1–14 个字）' });
      }
      if (findUserByUsername(username)) {
        return sendJson(res, 409, { ok: false, error: '这个账号名已经有人用了，换一个' });
      }
      const generatedAvatar = avatar ? '' : defaultAvatarForName(name);
      const user = createUser(username, name, avatar || generatedAvatar, !avatar);
      user.lastIp = ip;
      const token = issueToken(usernameKey(username));
      saveAccounts();
      return sendJson(res, 200, {
        ok: true,
        token,
        id: user.id,
        username: user.username,
        name: user.name,
        avatar: user.avatar,
      });
    } catch (err) {
      if (err.message === 'avatar-too-large') {
        return sendJson(res, 413, { ok: false, error: '头像图片太大了，请换一张小一点的' });
      }
      if (err.message === 'avatar-format') {
        return sendJson(res, 400, { ok: false, error: '头像格式不支持，请上传 PNG / JPG / WebP' });
      }
      const code = err.message === 'too-large' ? 413 : 400;
      return sendJson(res, code, { ok: false, error: err.message === 'bad-json' ? '请求体不是合法 JSON' : '注册失败' });
    }
  }

  // 登录：账号名或昵称都能登录（不需要密码）；成功后作废该账号此前所有凭证，
  // 并踢掉在线旧会话 —— 一个账号只保留最新一个会话（后登录顶掉前一个）
  if (url.pathname === '/api/login' && req.method === 'POST') {
    if (!allowLogin()) return sendJson(res, 429, { ok: false, error: '操作过于频繁，请稍后再试' });

    try {
      const body = await readJsonBody(req, 64 * 1024);
      const account = String(body.account ?? body.username ?? body.name ?? '').trim();
      if (!account) return sendJson(res, 400, { ok: false, error: '请填账号名或昵称' });

      const found = resolveAccount(account);
      if (!found.key) {
        return sendJson(res, found.reason === 'ambiguous' ? 409 : 404, {
          ok: false,
          error: found.error,
          reason: found.reason || 'no-user',
        });
      }
      const { key, user } = found;

      user.lastSeen = Date.now();
      user.lastIp = ip;

      // 后登录顶掉前一个：先断掉在线旧会话，再把该账号所有旧 token 作废，最后发新凭证
      const online = state.players.get(user.uid);
      if (online) {
        send(online.ws, { t: 'toast', text: '该账号已在其他窗口登录，当前连接被替换' });
        try {
          online.ws.close(4001, 'replaced');
        } catch {
          /* ignore */
        }
        state.players.delete(user.uid);
      }
      const revoked = revokeTokensOfUser(key);
      const token = issueToken(key);
      saveAccounts();
      console.log(`[账号] ${user.id}「${user.username}」登录成功${revoked ? `，作废旧凭证 ${revoked} 张` : ''}`);

      return sendJson(res, 200, {
        ok: true,
        token,
        id: user.id,
        username: user.username,
        name: user.name,
        avatar: user.avatar || '',
      });
    } catch (err) {
      const code = err.message === 'too-large' ? 413 : 400;
      return sendJson(res, code, { ok: false, error: err.message === 'bad-json' ? '请求体不是合法 JSON' : '登录失败' });
    }
  }

  return sendJson(res, 404, { ok: false, error: '未知接口' });
}

/**
 * 断线重连判定：这个账号还有没有一局没打完、掉线后仍保留席位的对局。
 * 只认服务端权威的本局参与者表（roundPlayers / roundLeft），不看客户端记住的房间；
 * 有就返回那一局的房间信息，没有返回 null，客户端据此进游戏大厅（而不是直接进房间）。
 */
function reconnectInfoOf(uid) {
  if (!uid) return null;
  for (const room of rooms.values()) {
    if (!room || !room.state) continue;
    const info = inRoom(room, () => {
      if (state.phase !== 'playing' && state.phase !== 'result') return null;
      if (!state.roundPlayers.has(uid) || state.roundLeft.has(uid)) return null;
      const profile = state.roundProfiles.get(uid) || null;
      const mode = normalizeRoomMode(room.mode);
      return {
        roomId: room.id,
        roomName: room.name || '',
        mode,
        modeName: roomModeName(mode),
        phase: state.phase,
        round: Number(state.round) || 0,
        seat: Number(profile && profile.seat) || 0,
        inGame: true,
      };
    });
    if (info) return info;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* HTTP + WebSocket                                                    */
/* ------------------------------------------------------------------ */

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');

  if (url.pathname === '/api/login' || url.pathname === '/api/register' || url.pathname === '/api/account') {
    handleLoginApi(req, res, url);
    return;
  }

  // 大厅选房用：公开的房间列表（不需要登录，只给少量汇总信息）
  if (url.pathname === '/api/rooms') {
    const list = [...rooms.values()]
      .filter((room) => room.listed !== false)
      .map((room) =>
        inRoom(room, () => ({
          id: room.id,
          name: room.name,
          phase: state.phase,
          round: state.round,
          countdown: state.countdown,
          mode: normalizeRoomMode(room.mode),
          modeName: roomModeName(normalizeRoomMode(room.mode)),
          capacity: cfg().capacity,
          online: state.players.size,
          seated: seatedPlayers().length,
          playerCreated: room.playerCreated === true,
          hostName: room.hostName || '',
        })),
      );
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ rooms: list, generatedAt: Date.now() }));
    return;
  }

  // 玩家创建房间：可选人数 / 模式 / 已保存的游戏规则（规则里固定了地图）
  if (url.pathname === '/api/player-room-options' && req.method === 'GET') {
    const token = url.searchParams.get('token') || '';
    const acc = findAccount(token);
    if (!acc) {
      sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
      return;
    }
    const owned = ownedPlayerRoomOf(acc.uid);
    const rules = ruleSets
      .map((rs) => {
        const built = roomCreationConfig(rs.id);
        if (!built) return null;
        const limit = roomCreationPlayerLimit(built);
        // 没有 1 级城的规则无法给玩家分起始城，不进入大厅建房候选
        if (limit.limit < 1) return null;
        const map = built.config.fixedMap;
        const grid = Array.isArray(map && map.grid)
          ? map.grid
          : Array.isArray(map && map.tiles)
            ? map.tiles
            : [];
        const cities = (map && Array.isArray(map.cities) ? map.cities : []).map((city) => ({
          id: city.id,
          name: city.name || '',
          x: Number(city.x) || 0,
          y: Number(city.y) || 0,
          level: Math.max(1, Math.min(10, Number(city.level) || 1)),
          color: city.color || '',
        }));
        return {
          id: built.ruleId,
          name: String(rs.name || '未命名规则').slice(0, 24),
          mapName: map ? map.name : '',
          capacity: limit.limit,
          cityLimit: limit.cityLimit,
          countdownSeconds: built.config.fixed.countdownSeconds,
          map: map
            ? {
                name: map.name || '',
                width: Number(map.width) || 0,
                height: Number(map.height) || 0,
                grid,
                cities,
              }
            : null,
        };
      })
      .filter(Boolean);
    sendJson(res, 200, {
      ok: true,
      rules,
      modes: Object.entries(ROOM_MODE_LABELS).map(([id, name]) => ({ id, name })),
      ownedRoom: owned
        ? { id: owned.id, name: owned.name, phase: owned.state.phase, capacity: owned.fixed.capacity }
        : null,
    });
    return;
  }

  if (url.pathname === '/api/player-rooms' && req.method === 'POST') {
    readJsonBody(req, 64 * 1024)
      .then((body) => {
        const acc = findAccount(String(body.token || ''));
        if (!acc) {
          sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
          return;
        }
        const owned = ownedPlayerRoomOf(acc.uid);
        if (owned) {
          sendJson(res, 409, {
            ok: false,
            error: `你已有一个未结束的房间「${owned.name}」，请先回到该房间或等它解散`,
            roomId: owned.id,
          });
          return;
        }
        if (sessions.get(acc.uid)) {
          sendJson(res, 409, { ok: false, error: '你还在其他房间中，请先返回大厅再创建房间' });
          return;
        }
        const ruleId = String(body.ruleId || '').trim();
        const built = ruleId ? roomCreationConfig(ruleId) : null;
        if (!built) {
          sendJson(res, 400, { ok: false, error: '该游戏规则不存在或没有配置地图，无法创建房间' });
          return;
        }
        const capacity = Math.max(1, Math.min(12, Math.round(Number(body.capacity) || 6)));
        const playerLimit = roomCreationPlayerLimit(built);
        if (capacity > playerLimit.limit) {
          sendJson(res, 400, {
            ok: false,
            error: `所选规则的地图只有 ${playerLimit.cityLimit} 座 1 级城可分配，最多容纳 ${playerLimit.limit} 人，请降低人数或换一套规则`,
          });
          return;
        }
        const mode = normalizeRoomMode(body.mode);
        const baseName = String(acc.name || '玩家').trim().slice(0, 9) || '玩家';
        const roomName = `${baseName}的房间`.slice(0, 12);
        // 人数/模式是房主本次的选择，其余参数（地图、城池等级、经济、计谋、建筑）沿用规则快照
        built.config.fixed.capacity = capacity;
        built.config.fixed.roomName = roomName;
        const room = addRoom(roomName, {
          fixed: built.config.fixed,
          fixedMap: built.config.fixedMap,
          cityLevels: built.cityLevels,
          runtime: built.config.runtime,
          ruleId: built.ruleId,
          ruleLabel: built.ruleLabel,
          mode,
          listed: true,
          playerCreated: true,
          hostUid: acc.uid,
          hostName: acc.name,
          dissolveAfterRound: false,
        });
        room.name = roomName;
        saveRoomsConfig();
        writeRoomSchemeProfile(room);
        console.log(
          `[大厅] ${acc.name} 创建房间 ${room.name}（${room.id}）：${built.ruleLabel} + ${built.mapLabel}，${capacity} 人，${roomModeName(mode)}`,
        );
        sendJson(res, 200, {
          ok: true,
          roomId: room.id,
          roomName: room.name,
          capacity,
          mode,
          modeName: roomModeName(mode),
          ruleName: built.ruleLabel,
          mapName: built.mapLabel,
        });
      })
      .catch(() => {
        sendJson(res, 400, { ok: false, error: '创建房间参数错误' });
      });
    return;
  }

  // 登录后先判定是不是断线重连：账号还有掉线未归的对局就返回对应房间，否则 reconnect 为 null
  if (url.pathname === '/api/reconnect') {
    const token = url.searchParams.get('token') || '';
    const acc = findAccount(token);
    if (!acc) {
      sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
      return;
    }
    sendJson(res, 200, { ok: true, reconnect: reconnectInfoOf(acc.uid) });
    return;
  }

  if (url.pathname === '/api/health') {
    const first = rooms.values().next().value;
    const payload = first ? inRoom(first, () => ({
      ok: true,
      phase: state.phase,
      round: state.round,
      day: state.day,
      dayStartedAt: state.dayStartedAt,
      daySeconds: cfg().daySeconds,
      capacity: cfg().capacity,
      config: publicConfig(),
      accounts: Object.keys(accounts.users).length,
      players: seatedPlayers().map((p) => ({
        id: p.id,
        name: p.name,
        seat: p.seat,
        ready: p.ready,
      })),
      rooms: rooms.size,
      uptime: Math.round((Date.now() - state.startedAt) / 1000),
    })) : { ok: true, rooms: 0, players: [] };
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(payload));
    return;
  }

  if (url.pathname.startsWith('/api/admin')) {
    handleAdminApi(req, res, url);
    return;
  }

  serveStatic(req, res);
});

const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', handleConnection);

server.listen(PORT, HOST, () => {
  startShopScheduleTimer();
  // 服务重启后按房间恢复未结束的对局快照，并把停机期间的每日产出补上
  for (const room of rooms.values()) inRoom(room, () => restoreRoundSnapshotFromDisk());
  const lan = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const it of list || []) {
      if (it.family === 'IPv4' && !it.internal) lan.push(it.address);
    }
  }

  console.log('');
  console.log('  局域网 Web 游戏 · 服务端已启动');
  console.log(`  本机访问:   http://localhost:${PORT}`);
  for (const ip of lan) console.log(`  局域网访问: http://${ip}:${PORT}`);
  console.log(`  WebSocket:  ws://<同一地址>:${PORT}/ws`);
  console.log(`  管理后台:   http://localhost:${PORT}/admin  （局域网同地址 /admin）`);
  console.log(`  座位：${cfg().capacity} 名玩家（无房主），满员且全员准备后开始；地图 ${roomMap()?.name || '无'}`);
  const summary = storageSummary();
  console.log(
    `  存储：SQLite ${path.relative(process.cwd(), summary.file)}（账号 ${summary.users} / 凭证 ${summary.tokens} / 地图 ` +
      `${summary.maps} / 建筑 ${summary.buildings}）；JSON 仅作迁移备份，不再写入`,
  );
  console.log(`  账号：账号名 + 昵称（免密码），同一账号只保留最新一张凭证（后登录顶掉前一个）`);
  console.log(`  规则：座位/倒计时/单局时长/初始资源/计谋冷却，存于 game_rules 表`);
  console.log('');
});

/* [扩展点] 玩法循环：例如固定步长的游戏 tick、房间状态广播
 * setInterval(() => { ... }, 1000 / 30);
 */
