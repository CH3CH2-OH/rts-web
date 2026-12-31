import {
  api, state, send, broadcast, inRoom, forEachRoom, currentRoom, currentRoomId,
  rooms, roomDrafts, ruleSets, sessions, sendJson, readJsonBody, roomContext, gate, publishBinding,
  createRoomState,
} from '../runtime.js';
import { replayBeginInput } from '../replaySession.js';
import { replayMapSnapshot } from '../replayMap.js';
import { dispatchMessage } from '../registry.js';
import { tutorialLayout, tutorialRuleError } from '../tutorialRules.js';
import { resolvePlayerRoomMap } from '../workshopMaps.js';
import { resolvePlayerRoomRule } from '../workshopRules.js';
import {
  betaAccessOf,
  playerRoomDefaultRule,
  playerRoomRuleChoices,
  resolveSettingsRuleChange,
} from '../playerRoomRules.js';
import { settlesRank } from '../matchmakingTable.js';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { createdLevelNumbers, ensureLevelMarkers, normalizeDecorGrid } from '../../client/js/decor.js';
import { normalizeCellAttrGrid } from '../../client/js/cellAttrs.js';
import { normalizeBackgroundMode, normalizeMapBackground } from '../mapBackground.js';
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
  getMatchSettings,
  getRoomIdleMinutes,
  loadNpcs as dbLoadNpcs,
  saveNpcs as dbSaveNpcs,
  storageSummary,
  verifyAdminLogin,
  createAdmin,
  changeAdminPassword,
  deleteAdmin,
  listAdmins,
  adminAllowIp,
  bindAdminAllowIp,
  createAdminSession,
  adminFromSession,
  revokeAdminSession,
  areFriends,
  equippedAvatarFrame,
} from '../db/index.js';
import { isAvatarFrame } from '../../client/js/avatarFrames.js';
import { factionRootFrom, hegemonyWinnerFromOwners, victoryCountdownClosed } from '../hegemony.js';
import {
  contestingHumanUids,
  factionRootsOf,
  isBotOnlyTestRoom,
  pickRandomItem,
} from '../botOnlyRound.js';
import { attackFrontTouches, citiesTouch, fieldActionAllowed } from '../attackTarget.js';
import { defaultNpcCatalog, adoptPortraitCatalog, normalizeNpcCatalog, publicNpc, portraitOf, portraitChoices, assignChildPortrait, NPC_DRAW_COUNT, NPC_OWN_MAX, unpackNpcStore, packNpcStore, rollOffspring, clampProgressDays, clampBreedLimit, clampActionCost, emptyActionCost, DEFAULT_BREED_DAYS, DEFAULT_GROWTH_DAYS, DEFAULT_BREED_LIMIT } from '../npc.js';
import { offerAllowsVassal, secondaryCityIds } from '../vassalCapture.js';
import { planSeizeGarrisonByMarch } from '../seizeGarrison.js';
import {
  isCommittedAttackerMarch,
  isDefenderReliefMarch,
  joinsOngoingAttack,
  lateArrivalDisposition,
  shouldRecallOnCityBreak,
  autoReinforceUids,
  canRelieveCity,
  settleBattleTroops,
  battleLossCounts,
  multiSideLossCounts,
  isCaptureReturnMarch,
  sideTroopsAfterRemoval,
  reinforceCityGarrison,
  returnSpeedMode,
  hopUsesInsideSpeed,
} from '../battleArrival.js';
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
  publicityCooldownMsOf,
  schemeCooldownMsOf,
  normalizeShop,
  DEFENSE_LEVEL_CAP,
  rebelPriceLevelCost,
  rebelPriceUpgradeCost,
} from '../config-defaults.js';
import { buildingProduction, cityOutputAfterDecay, scaleCountByFactor, withCityDailyFloor } from '../production.js';

const LEGACY_TILE_CHARS = '0123456789abcdefghijklmnopqrstuvwxyz';

const EMPTY_TILE = '.';

const EMPTY_CODE = '..';

const MAX_CITIES = 256;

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

function legacyCharIndex(ch) {
  return ch ? LEGACY_TILE_CHARS.indexOf(ch) : -1;
}

const cityChar = cityTileChar;

const cityIndex = tileIndexOfCode;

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

function cityLevelRowsFromCities(cities) {
  const levels = new Set();
  for (const city of Array.isArray(cities) ? cities : []) {
    const level = clampInt(city && city.level, 1, 10, 1);
    levels.add(level);
  }
  if (!levels.size) levels.add(1);
  return [...levels].sort((a, b) => a - b).map((level) => ({ level }));
}

function cityLevelUnits(item, level, fallbackTroops) {
  const units = { infantry: 0, archer: 0, cavalry: 0 };
  const src = item && item.units && typeof item.units === 'object' ? item.units : null;
  if (src) {
    units.infantry = clampInt(src.infantry, 0, 9999, 0);
    units.archer = clampInt(src.archer, 0, 9999, 0);
    units.cavalry = clampInt(src.cavalry, 0, 9999, 0);
    return units;
  }
  const legacy = item && item.troops != null
    ? clampInt(item.troops, 0, 9999, 0)
    : (level === 1 ? Math.max(0, Number(fallbackTroops) || 0) : 0);
  units.infantry = legacy;
  return units;
}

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
      if (!api.BUILDING_IDS.has(id) || seen.has(id)) continue;
      const count = clampInt(entry && typeof entry === 'object' ? entry.count : 1, 0, 99, 0);
      if (count <= 0) continue;
      seen.add(id);
      buildings.push({ id, count });
    }
    const hasCount = Object.prototype.hasOwnProperty.call(item, 'count');
    const units = cityLevelUnits(item, level, fallbackTroops);
    byLevel.set(level, {
      level,
      count: level > 1
        ? (hasCount ? clampInt(item.count, 0, MAX_CITIES, 0) : (fallbackCounts.get(level) || 0))
        : 0,
      troops: units.infantry + units.archer + units.cavalry,
      units,
      buildings,
    });
  }
  return [...levels].sort((a, b) => a - b).map((level) => {
    if (byLevel.has(level)) return byLevel.get(level);
    const units = cityLevelUnits(null, level, fallbackTroops);
    return {
      level,
      count: level > 1 ? (fallbackCounts.get(level) || 0) : 0,
      troops: units.infantry + units.archer + units.cavalry,
      units,
      buildings: [],
    };
  });
}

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
      color: normalizeColor(item.color, api.FACTION_COLORS[nextIndex % api.FACTION_COLORS.length].hex),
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
      const oldIndex = tileIndexOfCode(tileCodeAt(row, x));
      const next = oldIndex >= 0 ? indexMap.get(oldIndex) : undefined;
      line += next === undefined ? EMPTY_CODE : cityTileChar(next);
    }
    out.push(line);
  }

  // 核心点校验：必须落在本城领地内，且一格只能有一座城的核心
  const used = new Set();
  cities.forEach((city, index) => {
    if (city.x === null) return;
    const key = `${city.x},${city.y}`;
    if (tileCodeAt(out[city.y], city.x) !== cityTileChar(index) || used.has(key)) {
      city.x = null;
      city.y = null;
      return;
    }
    used.add(key);
  });

  return { cities, grid: out };
}

function cityAdjacencyFailures(cities, grid, width, height) {
  const linked = new Set();
  const offsetsEven = [[-1, 0], [1, 0], [-1, -1], [0, -1], [-1, 1], [0, 1]];
  const offsetsOdd = [[-1, 0], [1, 0], [0, -1], [1, -1], [0, 1], [1, 1]];
  for (let y = 0; y < height; y++) {
    const row = String((grid && grid[y]) || '');
    for (let x = 0; x < width; x++) {
      const index = tileIndexOfCode(tileCodeAt(row, x));
      if (index < 0 || index >= cities.length) continue;
      const offsets = Math.abs(y) % 2 === 1 ? offsetsOdd : offsetsEven;
      for (const [dx, dy] of offsets) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const otherRow = String((grid && grid[ny]) || '');
        const other = tileIndexOfCode(tileCodeAt(otherRow, nx));
        if (other < 0 || other >= cities.length || other === index) continue;
        linked.add(index);
        linked.add(other);
      }
    }
  }
  return cities.filter((city, index) => !linked.has(index)).map((city) => city.name);
}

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
    for (let x = 0; x < w; x++) row.push(EMPTY_CODE);
    grid.push(row.join(''));
  }
  return {
    id,
    name: sanitizeMapName(name, '未命名地图'),
    width: w,
    height: h,
    grid,
    terrain: normalizeTerrainGrid(null, w, h),
    wildTerrain: '',
    background: '',
    backgroundMode: '',
    decor: normalizeDecorGrid(null, w, h),
    cellAttrs: normalizeCellAttrGrid(null, w, h),
    levelMarkers: { 1: '' },
    cities: [],
    levels: [{ level: 1 }],
    updatedAt: Date.now(),
  };
}

function normalizeGrid(raw, width, height) {
  // 输出统一的双位编码行（每格 2 字符）；兼容旧版单字符 0-9a-z 地图。
  // 旧的草地/森林等非法字符一律当空地 ".."。
  const grid = [];
  for (let y = 0; y < height; y++) {
    const src = String((raw && raw[y]) || '');
    const legacy = src.length === width;
    const cells = [];
    for (let x = 0; x < width; x++) {
      if (legacy) {
        const i = legacyCharIndex(src[x]);
        cells.push(i >= 0 ? cityTileChar(i) : EMPTY_CODE);
      } else {
        const code = src.slice(x * 2, x * 2 + 2);
        cells.push(tileIndexOfCode(code) >= 0 ? code : EMPTY_CODE);
      }
    }
    grid.push(cells.join(''));
  }
  return grid;
}

const TERRAIN_CODES = new Set('abcdefghijklmnopq');

function normalizeWildTerrain(raw) {
  const ch = String(raw || '').charAt(0);
  return TERRAIN_CODES.has(ch) ? ch : '';
}

function normalizeTerrainGrid(raw, width, height) {
  const grid = [];
  for (let y = 0; y < height; y++) {
    const src = String((raw && raw[y]) || '');
    let line = '';
    for (let x = 0; x < width; x++) {
      const ch = src.charAt(x);
      line += TERRAIN_CODES.has(ch) ? ch : '.';
    }
    grid.push(line);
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
        terrain: normalizeTerrainGrid(m.terrain, width, height),
        wildTerrain: normalizeWildTerrain(m.wildTerrain),
        background: normalizeMapBackground(m.background, String(m.id || `map-${i + 1}`)),
        backgroundMode: normalizeBackgroundMode(m.backgroundMode),
        decor: normalizeDecorGrid(m.decor, width, height),
        cellAttrs: normalizeCellAttrGrid(m.cellAttrs, width, height),
        levelMarkers: ensureLevelMarkers(m.levelMarkers, normalized.cities),
        cities: normalized.cities,
        levels: createdLevelNumbers(ensureLevelMarkers(m.levelMarkers, normalized.cities)).map((level) => ({ level })),
        updatedAt: Number(m.updatedAt) || Date.now(),
      };
    });
  }
  return [makeMap('map-1', '默认战场', 24, 16)];
}

let maps = loadMaps();

let nextMapSeq = maps.length + 1;

function cloneConfig(value) {
  return value === undefined ? value : structuredClone(value);
}

function runtimeOf(room = currentRoom()) {
  return room && room.runtime ? room.runtime : null;
}

function roomNameOf(room) {
  return room ? room.name : cfg().roomName;
}

function snapshotRoomConfig() {
  const fixed = normalizeConfig(config.applied, configDefaults);
  const map = maps[0] || null;
  return {
    fixed,
    fixedMap: map ? cloneConfig(map) : null,
    runtime: {
      scheme: normalizeSchemeConfig(config.applied.scheme, config.applied.scheme, config.applied.daySeconds),
      shop: normalizeShop(api.shopTemplate, DEFAULT_SHOP),
      buildings: api.buildingTemplate.map((b) => api.normalizeBuilding(b, b)),
    },
  };
}

function roomCodeTaken(code) {
  for (const room of rooms.values()) {
    if (room.code === code) return true;
  }
  return false;
}

function allocateRoomCode() {
  for (let i = 0; i < 2000; i += 1) {
    const code = String(10000 + Math.floor(Math.random() * 90000));
    if (!roomCodeTaken(code)) return code;
  }
  for (let n = 10000; n <= 99999; n += 1) {
    const code = String(n);
    if (!roomCodeTaken(code)) return code;
  }
  return '10000';
}

function roomCodeOf(room) {
  return room && /^\d{5}$/.test(String(room.code || '')) ? String(room.code) : '';
}

function findRoomByCode(code) {
  for (const room of rooms.values()) {
    if (room.code === code) return room;
  }
  return null;
}

function addRoom(name, options = {}) {
  const clean = String(name ?? '').trim().slice(0, 12) || `房间 ${rooms.size + 1}`;
  let id = options.id || '';
  if (!id) {
    do {
      id = `room-${gate.nextRoomSeq++}`;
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
    buildings: api.normalizeRuleBuildings(Array.isArray(options.runtime && options.runtime.buildings)
      ? options.runtime.buildings
      : base.runtime.buildings),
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
    ruleKind: options.ruleKind || '',
    ruleSourceId: options.ruleSourceId || '',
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
    // 房主在对局中退出后置为 true：结算时交给胜利方，不再解散房间
    dissolveAfterRound: options.dissolveAfterRound === true,
    // 房主中途退出后暂时不算该账号的房间，结算接管前可以另开新房间
    systemHosted: options.systemHosted === true,
    origin: options.origin === 'ranked' ? 'ranked' : (options.origin === 'match' ? 'match' : (options.origin === 'tutorial' ? 'tutorial' : '')),
    matchRoster: Array.isArray(options.matchRoster) ? options.matchRoster : [],
    // 房主关掉的座位。只记空座编号，有人的座位不会留在这里。
    closedSeats: normalizeClosedSeats(options.closedSeats, fixed.capacity),
  };
  const requested = String(options.code || '').trim();
  room.code = /^\d{5}$/.test(requested) && !roomCodeTaken(requested) ? requested : allocateRoomCode();
  rooms.set(id, room);
  if (!gate.fallbackState) gate.fallbackState = room.state;
  return room;
}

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
      intel: schemeCooldownMsOf(fixed && fixed.scheme && fixed.scheme.intel, { cooldownMs: 0 }, fixed && fixed.daySeconds, 0),
      steal: schemeCooldownMsOf(fixed && fixed.scheme && fixed.scheme.steal, { cooldownMs: 0 }, fixed && fixed.daySeconds, 0),
      incite: schemeCooldownMsOf(fixed && fixed.scheme && fixed.scheme.incite, { cooldownMs: 0 }, fixed && fixed.daySeconds, 0),
      fire: schemeCooldownMsOf(fixed && fixed.scheme && fixed.scheme.fire, { cooldownMs: 0 }, fixed && fixed.daySeconds, 0),
      publicityMs: publicityCooldownMsOf(
        fixed && fixed.scheme && fixed.scheme.publicity,
        null,
        fixed && fixed.daySeconds,
      ),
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
    buildings: api.normalizeRuleBuildings(ruleSet.buildings),
    match: ruleSet.match && typeof ruleSet.match === 'object' ? ruleSet.match : null,
    hiddenFromPlayers: ruleSet.hiddenFromPlayers === true,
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
    match: item.match && typeof item.match === 'object' ? item.match : null,
    hiddenFromPlayers: item.hiddenFromPlayers === true,
  })));
}

function removeRuleSet(id) {
  const index = ruleSets.findIndex((item) => item.id === String(id || ''));
  if (index < 0) return null;
  const [ruleSet] = ruleSets.splice(index, 1);
  saveRuleSetsConfig();
  return ruleSet;
}

function officialMapById(mapId) {
  return maps.find((item) => item.id === String(mapId || '')) || null;
}

function tutorialSnapshot(ruleId, mapId) {
  const built = roomCreationConfig(ruleId, officialMapById(mapId || getMatchSettings().tutorialMapId));
  if (!built || !built.config) return null;
  const map = built.config.fixedMap;
  const fixed = built.config.fixed || {};
  return {
    map,
    cityIndexAt: (x, y) => tileIndexOfCode(tileCodeAt(map && map.grid && map.grid[y], x)),
    buildings: built.config.runtime && built.config.runtime.buildings,
    lords: api.lordCatalog || [],
    fixed: {
      startMoney: fixed.startMoney,
      startFood: fixed.startFood,
      recruitPayKind: fixed.recruitPayKind,
      recruitPrice: fixed.recruitPrice,
      cabinetMax: fixed.cabinetMax,
    },
  };
}

function roomCreationConfigFromRule(rule, map) {
  const base = snapshotRoomConfig();
  if (!rule || !map) return null;
  const fixed = normalizeConfig(rule.fixed, base.fixed);
  const cityLevels = normalizeCityLevelDefaults(rule.cityLevels, normalizeCityLevels(map.levels), fixed.startTroops);
  const runtime = {
    ...base.runtime,
    scheme: api.lockSchemeCooldowns(normalizeSchemeConfig(fixed.scheme, base.runtime.scheme, fixed.daySeconds), fixed.scheme),
    buildings: api.normalizeRuleBuildings(rule.buildings),
  };
  return {
    ruleId: rule.id,
    ruleLabel: rule.ruleLabel || `规则「${rule.name}」`,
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

function roomCreationConfig(ruleId, map) {
  const ruleSet = ruleId && ruleId !== 'template'
    ? ruleSets.find((item) => item.id === String(ruleId))
    : null;
  if (ruleId && ruleId !== 'template' && !ruleSet) return null;
  if (!ruleSet || !map) return null;
  return roomCreationConfigFromRule(ruleSet, map);
}

function workshopRuleSources() {
  return {
    drafts: typeof api.workshopRuleDrafts === 'function' ? api.workshopRuleDrafts() : [],
    favorites: typeof api.workshopRuleFavorites === 'function' ? api.workshopRuleFavorites() : [],
  };
}

function betaVisibleRuleSets(betaAccess) {
  if (betaAccess !== true) return [];
  return ruleSets.filter((item) => item && item.hiddenFromPlayers === true);
}

function resolvePlayerRulePick(uid, kind, id) {
  const sources = workshopRuleSources();
  const acc = (typeof api.findUserByUid === 'function' && api.findUserByUid(uid) && api.findUserByUid(uid).user) || null;
  const betaAccess = betaAccessOf(acc);
  return resolvePlayerRoomRule({
    uid,
    kind: String(kind || 'default'),
    id: String(id || ''),
    defaultRule: playerRoomDefaultRule(ruleSets, getMatchSettings().playerRoomRuleId),
    drafts: sources.drafts,
    favorites: sources.favorites,
    betaAccess,
    betaRules: betaVisibleRuleSets(betaAccess),
  });
}

function builtFromPickedRule(picked, map) {
  if (!picked || picked.error || !picked.rule) return null;
  return roomCreationConfigFromRule({
    ...picked.rule,
    id: picked.ruleId,
    name: (picked.rule && picked.rule.name) || '',
    ruleLabel: picked.ruleLabel,
  }, map);
}

function mapLevelOneCount(map) {
  const cities = map && Array.isArray(map.cities) ? map.cities : [];
  return cities.filter((city) => Math.max(1, Math.min(10, Number(city?.level) || 1)) === 1).length;
}

function roomCreationPlayerLimit(built) {
  const map = built && built.config ? built.config.fixedMap : built && built.fixedMap ? built.fixedMap : null;
  const cityLimit = mapLevelOneCount(map);
  return {
    cityLimit,
    limit: Math.max(0, Math.min(12, cityLimit)),
  };
}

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
      room.runtime.scheme = api.lockSchemeCooldowns(normalizeSchemeConfig(room.runtime.scheme, room.runtime.scheme, room.fixed.daySeconds), room.fixed.scheme);
    }
    if (pending.runtime && Array.isArray(pending.runtime.buildings)) {
      room.runtime.buildings = api.normalizeRuleBuildings(pending.runtime.buildings);
    }
  }
  room.pendingRule = null;
  api.writeRoomSchemeProfile(room);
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

function removeRoomById(id, options = {}) {
  const room = rooms.get(String(id || ''));
  if (!room) return null;
  // 管理后台允许在房间有玩家或对局中直接销毁：先按该房间上下文停掉所有计时器、清掉本局快照，
  // 避免删除后仍有定时器/结算回调引用已不存在的房间。
  inRoom(room, () => {
    stopResultTimer();
    stopCountdownTimer();
    stopRoundTimer();
    api.stopGameClock();
    if (typeof api.stopMarchTimer === 'function') api.stopMarchTimer();
    api.clearCityAssignments();
    clearRoundSnapshot(room.id);
    room.state.resultReturnAt = 0;
  });
  const closeReason = options.closeReason || 'room-removed';
  for (const p of [...room.state.players.values()]) {
    try {
      if (options.notify !== false) send(p.ws, { t: 'toast', text: '房间已解散' });
      p.ws.close(4004, closeReason);
    } catch {
      /* ignore */
    }
    if (sessions.get(p.uid)?.ws === p.ws) sessions.delete(p.uid);
  }
  clearHostOfflineTimer(room);
  clearOfflineQuitTimers(room);
  clearIdleRoomTimer(room);
  room.state.players.clear();
  rooms.delete(room.id);
  if (gate.fallbackState === room.state) gate.fallbackState = rooms.values().next().value?.state || null;
  return room;
}

const HOST_OFFLINE_MS = 60 * 1000;
const OFFLINE_QUIT_MS = 10 * 60 * 1000;
const IDLE_ACTION_TEXT = '房间内长时间无玩家操作，房间已关闭';

function idleActionMs() {
  return getRoomIdleMinutes() * 60 * 1000;
}
const IDLE_IGNORE = new Set(['ping', 'battle-detail', 'vassal-refresh']);

function clearOfflineQuitTimers(room) {
  if (!room || !room.offlineQuitTimers) return;
  for (const timer of room.offlineQuitTimers.values()) clearTimeout(timer);
  room.offlineQuitTimers.clear();
}

function clearOfflineQuitTimer(room, uid) {
  if (!room || !room.offlineQuitTimers) return;
  const id = Number(uid);
  const timer = room.offlineQuitTimers.get(id);
  if (timer) clearTimeout(timer);
  room.offlineQuitTimers.delete(id);
}

function clearPlayerOffline(room, uid) {
  clearOfflineQuitTimer(room, uid);
  if (room && room.offlineSince) room.offlineSince.delete(Number(uid));
}

function isRoundBot(uid) {
  const id = Number(uid);
  if (id < 0) return true;
  const seated = state.players.get(id);
  if (seated && seated.bot === true) return true;
  const profile = state.roundProfiles && state.roundProfiles.get(id);
  return !!(profile && (profile.botBrain || profile.botStyle));
}

/** 玩家自建房里的真人成员：机器人（含离线席位、本局档案里带 botBrain 的）不能当房主。 */
function realHumanPlayers() {
  return allPlayers().filter((p) => p && p.role === 'player' && Number(p.uid) >= 0 && p.bot !== true);
}

function roomStillHasPeople(room) {
  if ([...state.players.values()].some((p) => p && socketOpen(p.ws))) return true;
  if (state.phase === 'lobby' || state.phase === 'countdown') {
    return [...state.players.values()].some((p) => p && p.role === 'player');
  }
  if (state.phase === 'playing' || state.phase === 'result') {
    for (const uid of state.roundPlayers) {
      if (state.roundLeft.has(uid)) continue;
      if (isRoundBot(uid)) return true;
      const since = room && room.offlineSince ? room.offlineSince.get(Number(uid)) : null;
      if (since == null || Date.now() - since < OFFLINE_QUIT_MS) return true;
    }
  }
  return false;
}

function destroyRoomIfEmpty(room) {
  if (!room || !rooms.has(room.id) || roomStillHasPeople(room)) return false;
  clearOfflineQuitTimers(room);
  if (room.playerCreated) {
    return dissolvePlayerRoom(room, '房间已经没有玩家，房间已销毁', 'empty-room', {
      notice: '房间已经没有玩家，房间已销毁',
    });
  }
  const removed = removeRoomById(room.id);
  if (!removed) return false;
  saveRoomsConfig();
  console.log(`[房间] ${removed.name}（${removed.id}）已经没有玩家，已销毁`);
  return true;
}

function expireOfflinePlayer(room, uid) {
  if (!room || !rooms.has(room.id)) return;
  const id = Number(uid);
  clearOfflineQuitTimer(room, id);
  if (isRoundBot(id)) {
    clearPlayerOffline(room, id);
    return;
  }
  const seated = state.players.get(id);
  if (seated && socketOpen(seated.ws)) {
    clearPlayerOffline(room, id);
    return;
  }
  const since = room.offlineSince && room.offlineSince.get(id);
  if (since != null && Date.now() - since < OFFLINE_QUIT_MS) {
    armOfflineQuit(room, id);
    return;
  }
  if (room.offlineSince) room.offlineSince.delete(id);
  if (state.phase === 'lobby' || state.phase === 'countdown') {
    if (seated) {
      state.players.delete(id);
      if (sessions.get(id)?.ws === seated.ws) sessions.delete(id);
      promoteOverflow();
      broadcast({ t: 'sys', text: `${seated.name}断线超过10分钟，已退出房间` });
      broadcastLobby();
      console.log(`[房间] ${seated.name} 断线超过10分钟，退出 ${room.name}`);
      if (state.phase === 'countdown' && !seatedPlayers().every((x) => x.ready)) {
        cancelCountdown('有玩家断线超时，倒计时取消');
      }
    }
    destroyRoomIfEmpty(room);
    return;
  }
  if (state.phase !== 'playing' && state.phase !== 'result') {
    destroyRoomIfEmpty(room);
    return;
  }
  if (!state.roundLeft.has(id) && state.roundPlayers.has(id)) {
    const profile = state.roundProfiles.get(id) || {};
    const name = (seated && seated.name) || profile.name || '玩家';
    console.log(`[房间] ${name} 断线超过10分钟，视为退出本局`);
    if (state.phase === 'playing') {
      const stub = seated || {
        uid: id,
        id: profile.id || '',
        name,
        ws: null,
        ready: false,
        inGame: true,
        role: 'player',
      };
      leaveRound(stub, '断线超过10分钟，视为退出本局');
    } else {
      state.roundLeft.add(id);
      if (seated) {
        seated.ready = false;
        seated.inGame = false;
      }
      saveRoundSnapshotNow();
    }
  }
  if (rooms.has(room.id)) destroyRoomIfEmpty(room);
}

function armOfflineQuit(room, uid) {
  const id = Number(uid);
  const since = room.offlineSince && room.offlineSince.get(id);
  if (since == null || !rooms.has(room.id)) return;
  clearOfflineQuitTimer(room, id);
  const wait = OFFLINE_QUIT_MS - (Date.now() - since);
  if (wait <= 0) {
    expireOfflinePlayer(room, id);
    return;
  }
  if (!room.offlineQuitTimers) room.offlineQuitTimers = new Map();
  const roomId = room.id;
  const timer = setTimeout(() => {
    const current = rooms.get(roomId);
    if (!current) return;
    inRoom(current, () => expireOfflinePlayer(current, id));
  }, wait);
  room.offlineQuitTimers.set(id, timer);
}

function notePlayerOffline(room, uid, since) {
  if (!room || uid == null) return;
  const id = Number(uid);
  if (isRoundBot(id)) {
    clearPlayerOffline(room, id);
    return;
  }
  if (!room.offlineSince) room.offlineSince = new Map();
  if (!room.offlineSince.has(id)) room.offlineSince.set(id, since == null ? Date.now() : since);
  armOfflineQuit(room, id);
}

function clearIdleRoomTimer(room) {
  if (!room || !room.idleRoomTimer) return;
  clearTimeout(room.idleRoomTimer);
  room.idleRoomTimer = null;
}

function latestActionStamp(values) {
  let latest = 0;
  for (const value of values) {
    const n = Number(value) || 0;
    if (n > latest) latest = n;
  }
  return latest;
}

/** 旧快照没有操作时间时，用开局、出征、建造、招兵、运输里最晚的一个。 */
function inferredLastPlayerAction(snap) {
  const stamps = [Number(snap && snap.roundStartedAt) || 0];
  for (const march of (snap && snap.marches) || []) {
    stamps.push(march && march.startAt, march && march.recalledAt);
  }
  for (const pair of (snap && snap.roundBuildQueue) || []) {
    const list = Array.isArray(pair) ? pair[1] : pair;
    for (const item of Array.isArray(list) ? list : []) stamps.push(item && item.startedAt);
  }
  for (const pair of (snap && snap.roundBuildings) || []) {
    const list = Array.isArray(pair) ? pair[1] : pair;
    for (const item of Array.isArray(list) ? list : []) {
      stamps.push(item && item.completedAt, item && item.builtAt, item && item.startedAt);
    }
  }
  for (const pair of (snap && snap.recruitJobs) || []) {
    const job = pair && pair[1] ? pair[1] : pair;
    stamps.push(job && job.startedAt);
  }
  for (const task of (snap && snap.transportTasks) || []) {
    stamps.push(task && task.createdAt, task && task.startedAt);
  }
  return latestActionStamp(stamps);
}

function notePlayerAction(room, at = Date.now()) {
  if (!room) return;
  room.lastPlayerActionAt = at;
  armIdleRoomEnd(room);
}

function armIdleRoomEnd(room) {
  if (!room || !rooms.has(room.id)) return;
  clearIdleRoomTimer(room);
  if (state.phase !== 'playing') return;
  const since = Number(room.lastPlayerActionAt) || 0;
  if (!since) return;
  const wait = idleActionMs() - (Date.now() - since);
  if (wait <= 0) {
    endIdleRoom(room);
    return;
  }
  const roomId = room.id;
  room.idleRoomTimer = setTimeout(() => {
    const current = rooms.get(roomId);
    if (!current) return;
    inRoom(current, () => {
      current.idleRoomTimer = null;
      if (state.phase !== 'playing') return;
      const elapsed = Date.now() - (Number(current.lastPlayerActionAt) || 0);
      if (elapsed < idleActionMs()) {
        armIdleRoomEnd(current);
        return;
      }
      endIdleRoom(current);
    });
  }, wait);
}

function endIdleRoom(room) {
  if (!room || !rooms.has(room.id) || state.phase !== 'playing') return;
  clearIdleRoomTimer(room);
  console.log(`[房间] ${room.name}（${room.id}）超过${getRoomIdleMinutes()}分钟没有任何玩家操作，对局结束`);
  if (isMatchOrigin(room)) {
    dissolveMatchRoom(room, IDLE_ACTION_TEXT);
    return;
  }
  for (const player of [...state.players.values()]) {
    if (player && player.ws && player.ws.readyState === 1) {
      send(player.ws, { t: 'hall-return', text: IDLE_ACTION_TEXT, origin: room.origin || '', resumeParty: false });
    }
  }
  removeRoomById(room.id, { notify: false, closeReason: 'idle-ended' });
  saveRoomsConfig();
}

function rearmIdleRooms() {
  for (const room of [...rooms.values()]) {
    inRoom(room, () => {
      if (state.phase === 'playing') armIdleRoomEnd(room);
    });
  }
}

function sweepOfflinePlayers() {
  const room = currentRoom();
  if (!room) return;
  // 匹配房和排位房的进房计时、选主公计时只存在内存里。进程重启后，还停在大厅或倒计时的这类房间没有玩家，也没有计时器，不能再留在房间列表里。
  if (isMatchOrigin(room) && (state.phase === 'lobby' || state.phase === 'countdown')) {
    const label = `${room.name}（${room.id}）`;
    dissolveMatchRoom(room, '服务重启，未开始的匹配已取消');
    console.log(`[房间] ${label} 重启时尚未开局，已取消`);
    return;
  }
  if (state.phase === 'playing' || state.phase === 'result') {
    for (const uid of [...state.roundPlayers]) {
      if (!rooms.has(room.id)) return;
      if (state.roundLeft.has(uid)) continue;
      const seated = state.players.get(uid);
      if (seated && socketOpen(seated.ws)) continue;
      if (isRoundBot(uid)) {
        clearPlayerOffline(room, uid);
        continue;
      }
      // 进程刚启动时房间里还没有任何连接。停机前的断线计时不接着算：
      // 否则差几秒满 10 分钟的玩家会在重连完成前被清掉全部驻军。从这次启动重新算 10 分钟。
      const since = Date.now();
      notePlayerOffline(room, uid, since);
    }
    if (state.phase === 'playing') armIdleRoomEnd(room);
    if (state.phase === 'playing') endBotOnlyRoundIfNeeded();
    if (rooms.has(room.id)) destroyRoomIfEmpty(room);
    return;
  }
  for (const p of [...state.players.values()]) {
    if (!p || socketOpen(p.ws) || p.bot === true) continue;
    notePlayerOffline(room, p.uid);
  }
  resetPlayerRoomHostIfEmpty(room);
  if (rooms.has(room.id) && room.playerCreated) destroyRoomIfEmpty(room);
}

function clearHostOfflineTimer(room) {
  if (!room) return;
  if (room.hostOfflineTimer) clearTimeout(room.hostOfflineTimer);
  room.hostOfflineTimer = null;
  room.hostOfflineSince = 0;
}

/** 房主在未开局时掉线：满 1 分钟还没回来，房主顺位交给下一位；没有其他玩家就解散。 */
function scheduleHostOffline(room, uid) {
  if (!room || !room.playerCreated || room.systemHosted) return;
  if (Number(room.hostUid) !== Number(uid)) return;
  clearHostOfflineTimer(room);
  room.hostOfflineSince = Date.now();
  const roomId = room.id;
  const hostUid = Number(uid);
  room.hostOfflineTimer = setTimeout(() => {
    const current = rooms.get(roomId);
    if (!current) return;
    inRoom(current, () => passHostAfterOffline(current, hostUid));
  }, HOST_OFFLINE_MS);
}

function passHostAfterOffline(room, hostUid) {
  room.hostOfflineTimer = null;
  room.hostOfflineSince = 0;
  if (!room.playerCreated || room.systemHosted) return;
  if (Number(room.hostUid) !== Number(hostUid)) return;
  if (state.phase !== 'lobby' && state.phase !== 'countdown') return;
  const host = state.players.get(hostUid);
  if (host && socketOpen(host.ws)) return;
  const next = [...state.players.values()]
    .filter((p) => p && p.role === 'player' && Number(p.uid) !== Number(hostUid))
    .sort((a, b) => (Number(a.seat) || 0) - (Number(b.seat) || 0))[0];
  if (!next) {
    dissolvePlayerRoom(room, '房主断线超过1分钟，房间已解散', 'host-timeout', {
      notice: '房主断线超过1分钟，房间已解散',
    });
    return;
  }
  const previousName = (host && host.name) || room.hostName || '房主';
  room.hostUid = Number(next.uid);
  room.hostName = next.name || '房主';
  placeHostOnFirstSeat();
  saveRoomsConfig();
  broadcast({ t: 'sys', text: `${previousName}掉线超过1分钟，房主变更为${room.hostName}` });
  broadcastLobby();
  console.log(`[房间] ${previousName} 掉线超过1分钟，${room.hostName} 成为 ${room.name}（${room.id}）的房主`);
  if (!socketOpen(next.ws)) scheduleHostOffline(room, next.uid);
}

function dissolvePlayerRoom(room, reason = '房主已离开，房间已解散', closeReason = 'host-dissolved', options = {}) {
  if (!room) return false;
  const exceptUid = options.exceptUid ?? null;
  const notice = options.notice || '';
  clearHostOfflineTimer(room);
  clearOfflineQuitTimers(room);
  clearIdleRoomTimer(room);
  // 解散后不会再有下一局：先停掉这个房间的倒计时/结算/对局计时器，避免定时器继续引用已删除的房间
  stopResultTimer();
  stopCountdownTimer();
  stopRoundTimer();
  api.stopGameClock();
  if (typeof api.stopMarchTimer === 'function') api.stopMarchTimer();
  api.clearCityAssignments();
  clearRoundSnapshot(room.id);
  room.state.resultReturnAt = 0;
  for (const p of [...room.state.players.values()]) {
    if (exceptUid != null && Number(p.uid) === Number(exceptUid)) {
      if (sessions.get(p.uid)?.ws === p.ws) sessions.delete(p.uid);
      continue;
    }
    try {
      if (notice) send(p.ws, { t: 'room-destroyed', text: notice });
      else send(p.ws, { t: 'toast', text: reason });
      p.ws.close(4004, closeReason);
    } catch {
      /* ignore */
    }
    if (sessions.get(p.uid)?.ws === p.ws) sessions.delete(p.uid);
  }
  room.state.players.clear();
  rooms.delete(room.id);
  if (gate.fallbackState === room.state) gate.fallbackState = rooms.values().next().value?.state || null;
  saveRoomsConfig();
  console.log(`[房间] 玩家自建房间 ${room.name}（${room.id}）已解散：${reason}`);
  return true;
}

function handPlayerRoomToSystem(room, hostName = '') {
  if (!room || !room.playerCreated || room.systemHosted) return false;
  room.systemHosted = true;
  room.dissolveAfterRound = true;
  room.hostUid = null;
  room.hostName = '系统';
  room.startManual = false;
  saveRoomsConfig();
  console.log(`[房间] ${hostName || '房主'} 中途退出，房间 ${room.name}（${room.id}）继续对局，结算后由胜利方接管`);
  return true;
}

function claimRoomForResultWinner(room) {
  if (!room || !room.playerCreated || !room.dissolveAfterRound) return null;
  const result = state.roundResult || {};
  const present = (uid) => {
    const p = state.players.get(Number(uid)) || null;
    return p && p.bot !== true && Number(p.uid) >= 0 ? p : null;
  };
  let next = present(result.winnerUid);
  if (!next && Array.isArray(result.winnerIds)) {
    for (const id of result.winnerIds) {
      let profile = null;
      for (const row of state.roundProfiles.values()) {
        if (row && row.id === id) {
          profile = row;
          break;
        }
      }
      if (!profile) continue;
      next = present(profile.uid);
      if (next) break;
    }
  }
  // 兜底也只能挑真人成员：机器人不能成为玩家自建房的户主。
  if (!next) next = realHumanPlayers()[0] || null;
  if (!next) return null;
  room.hostUid = Number(next.uid);
  room.hostName = next.name || '房主';
  placeHostOnFirstSeat();
  room.systemHosted = false;
  room.dissolveAfterRound = false;
  room.startManual = true;
  saveRoomsConfig();
  console.log(`[房间] ${next.name} 接管房间 ${room.name}（${room.id}），成为房主`);
  return next;
}

function ownedPlayerRoomOf(uid) {
  if (uid === null || uid === undefined) return null;
  for (const room of rooms.values()) {
    if (room.systemHosted) continue;
    if (room.playerCreated && Number(room.hostUid) === Number(uid)) return room;
  }
  return null;
}

/** 清理异常遗留：玩家自建房里若没有任何真人成员，不应再把机器人或空房主挂在房间名下。 */
function resetPlayerRoomHostIfEmpty(room) {
  if (!room || !room.playerCreated) return;
  const roomHasHuman = inRoom(room, () => realHumanPlayers().length > 0);
  if (roomHasHuman) return;
  inRoom(room, () => {
    const hostUid = Number(room.hostUid);
    const hadBotHost = hostUid < 0 || room.hostName === '机器人2' || room.hostName === '机器人1';
    // 原房主（真人）已经离场：房间转系统托管，不再占用该账号名下房间名额。
    room.hostUid = null;
    room.hostName = '系统';
    room.systemHosted = true;
    room.dissolveAfterRound = true;
    room.startManual = false;
    if (hadBotHost) {
      console.log(`[房间] ${room.name}（${room.id}）已无真人成员，清除机器人房主并转为系统托管`);
    }
    saveRoomsConfig();
  });
}

function saveRoomsConfig() {
  dbSaveRooms(
    [...rooms.values()].filter((r) => r.origin !== 'tutorial').map((r) => ({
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
      systemHosted: r.systemHosted === true,
      origin: r.origin === 'ranked' ? 'ranked' : (r.origin === 'match' ? 'match' : ''),
      matchRoster: Array.isArray(r.matchRoster) ? r.matchRoster : [],
      closedSeats: normalizeClosedSeats(r.closedSeats, r.fixed && r.fixed.capacity),
      code: roomCodeOf(r),
    })),
  );
}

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
    accounts: Object.keys(api.accounts.users).length,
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
    closed: closedSeatSet(room).size,
    startManual: room.startManual === true,
    systemHosted: room.systemHosted === true,
  };
}

function allPlayers() {
  return [...state.players.values()];
}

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
  const root = api.factionRootUid(uid);
  const online = state.players.get(root);
  if (online && online.name) return online.name;
  const profile = api.roundProfileOf(root);
  if (profile && profile.name) return profile.name;
  const acc = Object.values(api.accounts.users).find((u) => Number(u.uid) === Number(root));
  return (acc && acc.name) || '';
}

function playerRow(p) {
  const badge = api.effectiveFactionBadgeOf(p.uid);
  const lord = typeof api.lordPublicOf === 'function' ? api.lordPublicOf(p.lordId) : null;
  return {
    id: p.id,
    name: p.name,
    role: p.role,
    seat: p.seat,
    ready: p.ready,
    color: p.color || '',
    avatar: p.avatar || '',
    avatarFrame: (() => {
      const code = equippedAvatarFrame(p.uid);
      return isAvatarFrame(code) ? code : '';
    })(),
    lordId: lord ? Number(p.lordId) || 0 : 0,
    lordPortrait: typeof api.lordPortraitUrlOf === 'function' ? api.lordPortraitUrlOf(p.lordId) : '',
    lordName: !lord && p.lordRandom ? '随机' : (lord && lord.name ? lord.name : ''),
    lordAvatar: !lord && p.lordRandom ? '' : (lord && lord.avatarUrl ? lord.avatarUrl : ''),
    lordRandom: !lord && !!p.lordRandom,
    badge: badge.glyph,
    badgeColor: badge.color,
    badgeTextColor: badge.textColor || '#061312',
    badgeKey: badge.key,
    factionName: factionRootNameOf(p.uid),
    online: socketOpen(p.ws),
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

function socketOpen(ws) {
  return !!(ws && ws.readyState === 1);
}

function onlineCount() {
  return {
    total: allPlayers().filter((p) => socketOpen(p.ws)).length,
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
  const m = api.roomMap();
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
    // 出征规则：行军速度（毫秒/格）与交战折损速度（毫秒/人）
    marchMsPerTile: api.marchTileMs(),
    marchInsideMsPerTile: api.marchInsideMs(),
    battleLossMs: api.battleLossMsOf(cfg()),
    cityDefense: api.defenseRules(),
    fortress: typeof api.fortressRules === 'function'
      ? api.fortressRules()
      : { buildMoney: 100, absorb: 10, repairMoney: 50, repairCooldownMs: 6000 },
    // 农庄、市场的造价和加成随本局规则下发。缺了这两项时，客户端会按默认 100 钱显示。
    farm: typeof api.estateRules === 'function'
      ? api.estateRules('farm')
      : { buildMoney: 100, defense: 10, foodBonusPercent: 10, repairMoney: 50, repairCooldownMs: 0 },
    market: typeof api.estateRules === 'function'
      ? api.estateRules('market')
      : { buildMoney: 100, defense: 10, moneyBonusPercent: 10, repairMoney: 50, repairCooldownMs: 0 },
    // 产出周期：游戏内一天等于多少秒（服务端对局时钟按它推进）
    daySeconds: cfg().daySeconds,
    // 招兵（游戏规则里配置）：结算货币、每人价格、招兵时长
    recruitPayKind: cfg().recruitPayKind || DEFAULT_CONFIG.recruitPayKind,
    recruitPrice: cfg().recruitPrice ?? DEFAULT_CONFIG.recruitPrice,
    // 每个兵的倒计时毫秒（0 = 马上入账）。旧房间快照只有游戏天数时，按这一天多少秒换算
    recruitCooldownMs: api.recruitBaseMs(),
    // 运输冷却：同一座源城两次运输之间的最小间隔（真实毫秒，0 = 不冷却）
    transportCooldownMs: api.transportBaseMs(),
    // 迁都耗时（真实毫秒，0 = 马上完成）
    capitalMoveCooldownMs: api.capitalMoveBaseMs(),
    // 每日最低系统产出：每座城每天的钱粮底数，没有建筑也发，建筑产出另加
    minDailyOutput: {
      money: cfg().minDailyMoney,
      food: cfg().minDailyFood,
    },
    // 副城收益衰减：从第 cityDecayFrom 座城开始，这些城统一衰减；每多一座再加 cityDecayPercent
    cityDecayPercent: api.cityDecayPercent(),
    cityDecayFrom: api.cityDecayFrom(),
    enfeoffReward: api.enfeoffRewardOf(),
    // 附庸税率范围：钱 / 粮两个税种各自的允许区间
    vassalTax: api.vassalTaxRanges(),
    // 每日兵粮消耗：每名兵每天消耗多少粮；粮不足时按剩余粮裁减兵员
    troopFoodPerDay: cfg().troopFoodPerDay,
    // 人物属性每点影响（百分比）。旧房间没存这项时按每点 1%
    traitPoliticsPercent: api.traitPointPercent('traitPoliticsPercent'),
    traitCommercePercent: api.traitPointPercent('traitCommercePercent'),
    traitMilitaryPercent: api.traitPointPercent('traitMilitaryPercent'),
    // 胜利条件（规则层只有配置，判定逻辑预留给玩法循环）
    victory: {
      mode: cfg().victoryMode,
      modeName: victoryLabel(cfg().victoryMode),
      honor: cfg().victoryHonor,
    },
    // 从本局开局起的真实时间。到点后不再开胜利倒计时。0 表示不显示鏖战倒计时
    victoryCountdownCutoffMs: victoryCountdownCutoffMs(),
    // 幕府五技能：成本 / 冷却 / 成功率 / 数量 / 盗窃种类；客户端计谋面板直接读取
    scheme: runtimeOf() ? runtimeOf().scheme : cfg().scheme,
    mapId: m ? m.id : '',
    mapName: m ? m.name : '',
    // 商店运行时配置（价格/单次上限/上架/开关），随房间配置一起下发
    shop: api.publicShop(),
  };
}

function gamePayload() {
  const map = api.roomMap();
  return {
    round: state.round,
    startedAt: state.roundStartedAt,
    seconds: cfg().roundSeconds,
    // 服务端统一时钟：第几天、这一天开始的时刻、一天多少秒
    day: state.day,
    dayStartedAt: state.dayStartedAt,
    daySeconds: cfg().daySeconds,
    config: publicConfig(),
    map: api.publicMapPayload(map),
    buildings: api.publicBuildings(),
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
    palette: api.FACTION_COLORS,
    // 对局快照只给真正在局里的人，候补/大厅里的人拿不到
    game: state.phase === 'playing' && state.roundPlayers.has(p.uid) ? gamePayload() : null,
    players: orderedPlayers().map(playerRow),
    you: p.id,
    premium: api.premiumOfUid(p.uid),
    betaAccess: betaAccessOf(
      (p.token && api.findAccount(p.token))
      || (typeof api.findUserByUid === 'function' && api.findUserByUid(p.uid) && api.findUserByUid(p.uid).user)
      || null,
    ),
    online: onlineCount(),
    // 自建房信息：客户端据此显示房主开始按钮（后台房间仍自动开局）
    playerCreated: !!roomPlayerCreated(),
    hostId: hostIdOfRoom(),
    hostName: hostNameOfRoom(),
    closedSeats: [...closedSeatSet(currentRoom())],
    pendingInvites: pendingInvitesPayload(),
    startManual: !!currentRoom()?.startManual,
    roomCode: roomCodeOf(currentRoom()),
    origin: currentRoom()?.origin || '',
    matchLordRemainMs: matchLordRemainMs(currentRoom()),
    roomSettings: {
      capacity: cfg().capacity,
      mode: roomMode(),
      modeName: roomModeName(),
      ruleId: currentRoom()?.ruleId || '',
      ruleLabel: currentRoom()?.ruleLabel || '',
      ruleKind: currentRoom()?.ruleKind || 'default',
      ruleSourceId: currentRoom()?.ruleSourceId || '',
      mapName: (currentRoom()?.fixedMap && currentRoom().fixedMap.name) || '',
    },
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

function gameStartPayload(extra = {}) {
  const map = api.roomMap();
  const participants = api.roundParticipantList();
  return {
    t: 'game-start',
    rejoin: !!extra.rejoin,
    phase: 'playing',
    round: state.round,
    startedAt: state.roundStartedAt,
    day: state.day,
    dayStartedAt: state.dayStartedAt,
    daySeconds: cfg().daySeconds,
    // 本局玩家基础信息（含各自分到的城池与当前资源），整包广播给每位局内玩家
    players: participants.map(api.playerInfoRow),
    relations: api.relationsPayload(),
    vassalCosts: api.vassalCostsFor(extra.uid),
    tradeKinds: { ...cfg().tradeKinds },
    config: publicConfig(),
    map: api.publicMapPayload(map),
    gender: extra.gender === 'female' ? 'female' : extra.gender === 'male' ? 'male' : '',
    buildings: api.publicBuildings(),
    neutralCities: api.neutralCitiesPayload(),
    serverNow: Date.now(),
    loading: !state.loadGoSent,
    marches: [...state.marches.values()].map(api.marchRow),
    battles: [...state.battles.values()].map(api.battleRow),
    bridges: typeof api.lordBridgeWindows === 'function' ? api.lordBridgeWindows() : [],
  };
}

function broadcastLobby() {
  for (const p of seatedPlayers()) {
    if (p.ready && !hasLordChoice(p)) p.ready = false;
  }
  for (const p of state.players.values()) send(p.ws, lobbyPayload(p));
}

function readyPlayers() {
  return seatedPlayers().filter((p) => p.ready);
}

function chosenLordId(p) {
  const direct = Number(p && p.lordId) || 0;
  if (direct && (typeof api.lordPublicOf !== 'function' || api.lordPublicOf(direct))) return direct;
  // 房间里默认「随机」：还没点成某一位主公之前，不沿用账号上的主公。
  if (p && p.lordRandom) return 0;
  const room = currentRoom();
  // 自建房、匹配房、排位房都不沿用账号上的主公。没在这个房间里点过选择，就不算已选。
  const choosing = state.phase === 'lobby' || state.phase === 'countdown';
  if (room && choosing && (room.playerCreated || isMatchOrigin(room))) return 0;
  const picked = typeof api.lordPickOf === 'function' ? Number(api.lordPickOf(p && p.uid)) || 0 : 0;
  if (picked && (typeof api.lordPublicOf !== 'function' || api.lordPublicOf(picked))) return picked;
  return 0;
}

function hasLordChoice(p) {
  if (chosenLordId(p)) return true;
  return !!(p && p.lordRandom);
}

function playersMissingLord(list) {
  return (list || []).filter((p) => !hasLordChoice(p));
}

/** 倒计时结束、真正开局前，把还停在「随机」上的人落成一位已拥有的主公。 */
function resolveRandomLords(list) {
  for (const p of list || []) {
    if (!p || chosenLordId(p) || !p.lordRandom) continue;
    const lordId = typeof api.randomOwnedLordId === 'function' ? api.randomOwnedLordId(p.uid) : 0;
    if (!lordId) continue;
    p.lordRandom = false;
    if (typeof api.assignLordPick === 'function') api.assignLordPick(p.uid, lordId);
    else p.lordId = lordId;
  }
}

function lordStartBlockText(missing) {
  const names = missing.map((p) => p.name || p.id || '玩家').join('、');
  return `${names}还没有选择主公，不能开始对局`;
}

function canStartGame() {
  const seated = seatedPlayers();
  return seated.length >= cfg().capacity
    && seated.every((p) => p.ready)
    && playersMissingLord(seated).length === 0;
}

function hostSeatLocked() {
  const room = currentRoom();
  if (!room || !room.playerCreated || room.systemHosted || !room.hostUid) return false;
  if (state.phase !== 'lobby' && state.phase !== 'countdown') return false;
  return true;
}

function hostIsSeated() {
  const room = currentRoom();
  if (!room || !room.hostUid) return false;
  return [...state.players.values()].some((p) => p && p.role === 'player' && Number(p.uid) === Number(room.hostUid));
}

/** 玩家自建房：第一座留给房主。房主在其他座位时和第一座对调。 */
function placeHostOnFirstSeat() {
  if (!hostSeatLocked()) return;
  const room = currentRoom();
  const host = [...state.players.values()].find((p) => p && p.role === 'player' && Number(p.uid) === Number(room.hostUid));
  if (!host) return;
  const occupant = [...state.players.values()].find((p) => p && p !== host && p.role === 'player' && p.seat === 1);
  if (host.seat === 1 && !occupant) return;
  const previous = host.seat;
  host.seat = 1;
  if (occupant) occupant.seat = previous > 1 ? previous : nextSeat();
}

function normalizeClosedSeats(raw, capacity) {
  const cap = Math.max(1, Math.min(12, Math.round(Number(capacity) || 12)));
  const seats = new Set();
  for (const item of Array.isArray(raw) ? raw : []) {
    const seat = Math.round(Number(item));
    if (seat >= 1 && seat <= cap) seats.add(seat);
  }
  return [...seats].sort((a, b) => a - b);
}

/** 当前房间里仍空着、且被房主关掉的座位。有人的座位不算禁用。 */
function closedSeatSet(room = currentRoom()) {
  const cap = cfg().capacity;
  const used = new Set(seatedPlayers().map((p) => p.seat));
  const seats = new Set();
  for (const seat of normalizeClosedSeats(room && room.closedSeats, cap)) {
    if (seat === 1 && hostSeatLocked()) continue;
    if (!used.has(seat)) seats.add(seat);
  }
  return seats;
}

function nextSeat() {
  const used = new Set(seatedPlayers().map((p) => p.seat));
  const closed = closedSeatSet();
  const start = hostSeatLocked() && !hostIsSeated() ? 2 : 1;
  for (let s = start; s <= cfg().capacity; s++) {
    if (!used.has(s) && !closed.has(s)) return s;
  }
  return 0;
}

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
  placeHostOnFirstSeat();
  return promoted;
}

function freeColor(exceptId = '') {
  const used = new Set(seatedPlayers().filter((p) => p.id !== exceptId && p.color).map((p) => p.color));
  const free = api.FACTION_COLORS.find((c) => !used.has(c.hex));
  return free ? free.hex : '';
}

function canonicalColor(raw) {
  const v = String(raw || '').toLowerCase();
  return api.FACTION_COLORS.find((c) => c.hex.toLowerCase() === v) || null;
}

function preferredColor(acc, exceptId = '') {
  const saved = canonicalColor(acc.color);
  if (saved && !seatedPlayers().some((p) => p.id !== exceptId && p.color === saved.hex)) return saved.hex;
  return freeColor(exceptId);
}

function assignPlayerColors() {
  const participants = seatedPlayers()
    .filter((p) => p.ready)
    .sort((a, b) => a.seat - b.seat);
  participants.forEach((p, index) => {
    const picked = api.FACTION_COLORS[index % api.FACTION_COLORS.length];
    p.color = picked ? picked.hex : '';
    const acc = api.findAccount(p.token);
    if (acc) acc.color = p.color;
  });
  for (const p of seatedPlayers()) {
    if (!p.ready) p.color = '';
  }
  api.saveAccounts();
}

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
  for (const p of list) if (p && p.ws && p.ws.readyState === 1) p.ws.send(data);
}

function beginGame() {
  resolveRandomLords(readyPlayers());
  // 开局分配城池时先不结算目标，等本局荣誉账本写好再判。本局进度从零开始。
  state.achievementChecks = false;
  state.goalProgress = new Map();
  // 兜底：若跳过倒计时直接开局，开局前套用排程规则
  applyPendingRule(currentRoom());
  stopCountdownTimer();
  stopRoundTimer();
  state.phase = 'playing';
  state.countdown = 0;
  state.loadReady = new Map();
  state.loadGoSent = false;
  if (state.loadTimer) clearTimeout(state.loadTimer);
  state.loadTimer = setTimeout(() => releaseLoadGate(), 10000);
  state.round += 1;
  state.roundStartedAt = Date.now();
  const participants = readyPlayers();
  if (typeof api.assignOpeningFactionBadges === 'function') api.assignOpeningFactionBadges(participants);
  if (typeof api.beginReplay === 'function') {
    const map = typeof api.roomMap === 'function' ? api.roomMap() : null;
    const input = replayBeginInput(
      currentRoom() || { id: currentRoomId(), name: '' },
      participants,
      (uid) => api.replayEnabled(uid),
      replayMapSnapshot(map),
      state.roundStartedAt,
    );
    api.beginReplay(input);
    if (typeof api.captureReplayWorld === 'function') api.sampleReplay(api.captureReplayWorld(), state.roundStartedAt);
  }
  state.roundPlayers = new Set(participants.map((p) => p.uid));
  for (const p of participants) p.inGame = true;
  // 固化本局玩家快照：之后即使离线/退出，房间仍按这些资料继续存在
  state.roundProfiles.clear();
  state.playerTraits.clear();
  clearRoundDeparture();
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
      badgeText: String(p.badgeText || ''),
      badgeColor: String(p.badgeColor || ''),
      badgeTextColor: String(p.badgeTextColor || ''),
      badgeOpenText: String(p.badgeOpenText || ''),
      badgeOpenColor: String(p.badgeOpenColor || ''),
      badgeOpenTextColor: String(p.badgeOpenTextColor || ''),
      lordId: Number(p.lordId) || (isMatchOrigin(currentRoom()) ? 0 : (typeof api.lordPickOf === 'function' ? api.lordPickOf(p.uid) : 0)),
      cityId: api.playerCity(p)?.id || state.cityAssignments.get(p.uid) || '',
      homeCityId: p.homeCityId || state.cityAssignments.get(p.uid) || '',
      cityIds: api.playerCities(p).map((city) => city.id),
      botBrain: p.bot === true ? (p.botBrain === 'weights' ? 'weights' : 'scheme') : '',
      botStyle: p.bot === true ? (p.botStyle === 'aggressive' || p.botStyle === 'diplomatic' ? p.botStyle : 'steady') : '',
      botSchemeId: p.bot === true && p.botScheme && p.botScheme.id ? String(p.botScheme.id) : '',
    });
  }
  state.playerTraits.clear();
  for (const p of participants) {
    const traits = api.assignPlayerTraits(p.uid);
    console.log(`[人物] ${p.name} 政治 ${traits.politics} · 商业 ${traits.commerce} · 军事 ${traits.military}`);
  }
  // 城池在倒计时阶段已随机分配；这里清掉不在本局的人，并给新进局的人补一座
  for (const uid of [...state.cityAssignments.keys()]) {
    if (!state.roundPlayers.has(uid)) state.cityAssignments.delete(uid);
  }
  api.ensureCityAssignments();
  const map = api.roomMap();

  // 服务端统一时钟从第 1 天开始；资源按配置初始化，随后整包广播给每位局内玩家
  api.resetRoundResources();
  api.initNpcRound();
  api.startGameClock();
  api.startMarchTimer();
  api.broadcastTransportTasks();

  // 只给本局玩家推「进入游戏」；没收到这条的人留在大厅等下一局
  for (const p of participants) {
    send(p.ws, gameStartPayload({ gender: state.playerGender.get(Number(p.uid)) || '', uid: p.uid }));
  }
  api.broadcastMarchState();
  api.broadcastResources();
  api.broadcastNpcState();
  for (const p of participants) api.sendSchemeState(p);
  // 对局提示也只发给局内玩家，候补/大厅玩家不收到任何对局指令
  sendTo(participants, {
    t: 'sys',
    text: `第 ${state.round} 局开始：${participants.length} 名玩家进入对局`,
  });
  broadcastLobby();

  // 单局时长按「本局开始时刻」算，后台改了 roundSeconds 也能立刻按新值重排
  scheduleRoundTimer();
  notePlayerAction(currentRoom());
  saveRoundSnapshotNow();

  if (typeof api.armTutorialBot === 'function') api.armTutorialBot();
  console.log(`[房间] 第 ${state.round} 局开始，玩家 ${participants.length} 人，地图 ${map ? map.name : '无'}`);
}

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
            const profile = api.roundProfileOf(uid);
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

function roundPlayerList() {
  return [...state.roundPlayers].map((uid) => state.players.get(uid)).filter(Boolean);
}

function stopDayTimer() {
  if (state.dayTimer) clearInterval(state.dayTimer);
  state.dayTimer = null;
}

function roundRankings() {
  return api.roundParticipantList()
    .map((p) => {
      const res = api.resourcesOf(p);
      return {
        id: p.id,
        name: p.name,
        seat: p.seat,
        color: p.color || '',
        city: api.playerCity(p) ? { id: api.playerCity(p).id, name: api.playerCity(p).name } : null,
        honor: Number(res.honor) || 0,
        money: Number(res.money) || 0,
        food: Number(res.food) || 0,
        troops: Number(res.troops) || 0,
        outOfRound: state.roundLeft.has(p.uid),
      };
    })
    .sort((a, b) => b.honor - a.honor || b.money - a.money);
}

function cabinetWinnerIds(winnerUid) {
  if (!winnerUid) return [];
  const ids = [];
  const seen = new Set();
  for (const [vassalUid, info] of state.vassalInfo) {
    if (!info || info.cabinet !== true || Number(info.lordUid) !== Number(winnerUid)) continue;
    if (Number(vassalUid) === Number(winnerUid)) continue;
    const profile = api.roundProfileOf(vassalUid);
    if (!profile || !profile.id || seen.has(profile.id)) continue;
    seen.add(profile.id);
    ids.push(profile.id);
  }
  return ids;
}

function roundEndPayload() {
  const result = state.roundResult || {};
  const winnerUid = result.winnerUid || '';
  const rankings = roundRankings();
  const winner = winnerUid
    ? rankings.find((p) => p.id === (state.roundProfiles.get(winnerUid)?.id || '')) || null
    : null;
  const winnerIds = Array.isArray(result.winnerIds) && result.winnerIds.length
    ? result.winnerIds
    : (winner ? [winner.id] : []);
  const winSet = new Set(winnerIds);
  const marked = rankings.map((row) => ({
    ...row,
    result: winSet.size ? (winSet.has(row.id) ? 'win' : 'lose') : '',
    rankLine: (result.rankById && result.rankById[row.id]) || '',
  }));
  return {
    t: 'round-end',
    round: state.round,
    mode: result.mode || cfg().victoryMode,
    modeName: result.label || victoryLabel(result.mode || cfg().victoryMode),
    reason: result.reason || '本局结束',
    winner,
    winners: marked.filter((row) => row.result === 'win'),
    rankings: marked,
    at: result.at || Date.now(),
    returnAt: Number(result.returnAt) || 0,
    autoReturnSeconds: RESULT_AUTO_RETURN_SECONDS,
    canReturn: true,
    origin: currentRoom()?.origin || '',
    hallReturn: currentRoom()?.origin === 'match' || currentRoom()?.origin === 'ranked' || currentRoom()?.origin === 'tutorial',
  };
}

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

function settleCountdownMs() {
  const n = Math.round(Number(cfg().settleCountdownMs));
  if (!Number.isFinite(n)) return 30000;
  return Math.max(0, Math.min(600000, n));
}

function victoryCountdownCutoffMs() {
  const n = Math.round(Number(cfg().victoryCountdownCutoffMs));
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(604800000, n));
}

function settleCountdownPayload() {
  const pending = state.settleCountdown;
  if (!pending) return null;
  const winner = pending.winnerUid ? api.roundProfileOf(pending.winnerUid) : null;
  return {
    t: 'settle-countdown',
    until: Number(pending.until) || 0,
    durationMs: Number(pending.durationMs) || 0,
    serverNow: Date.now(),
    reason: pending.reason || '',
    winnerName: winner ? winner.name : '',
  };
}

function broadcastSettleCountdown() {
  const payload = settleCountdownPayload();
  if (payload) broadcast(payload);
}

function clearSettleCountdown() {
  if (state.settleTimer) clearTimeout(state.settleTimer);
  state.settleTimer = null;
  state.settleCountdown = null;
}

/** 最高等级城不再由同一势力全部占领时停掉倒计时。对局继续，之后重新凑齐会再开一轮。 */
function cancelSettleCountdown(text) {
  if (!state.settleCountdown || state.phase !== 'playing') return false;
  clearSettleCountdown();
  broadcast({ t: 'settle-countdown', until: 0, serverNow: Date.now() });
  if (text) broadcast({ t: 'sys', text });
  saveRoundSnapshotNow();
  console.log(`[对局] 胜利倒计时取消：${text || '条件不再满足'}`);
  return true;
}

function finishSettleCountdown() {
  const pending = state.settleCountdown;
  state.settleTimer = null;
  state.settleCountdown = null;
  if (!pending || state.phase !== 'playing') return;
  endRound(pending.reason, pending.winnerUid, pending.mode, pending.label);
}

/** 占领全部最高等级城池后先倒计时，结束再进入结算。倒计时期间对局和玩家操作都继续。 */
function beginSettleCountdown(reason, winnerUid = '', resultMode = '', resultLabel = '') {
  if (state.phase !== 'playing') return false;
  if (state.settleCountdown) return true;
  if (victoryCountdownClosed(victoryCountdownCutoffMs(), state.roundStartedAt, Date.now())) {
    console.log(`[对局] 已过关闭胜利倒计时的时限，直接结算：${reason}`);
    endRound(reason, winnerUid, resultMode, resultLabel);
    return true;
  }
  const durationMs = settleCountdownMs();
  if (durationMs <= 0) {
    endRound(reason, winnerUid, resultMode, resultLabel);
    return true;
  }
  state.settleCountdown = {
    until: Date.now() + durationMs,
    durationMs,
    reason,
    winnerUid: winnerUid || '',
    mode: resultMode || '',
    label: resultLabel || '',
  };
  state.settleTimer = setTimeout(() => finishSettleCountdown(), durationMs);
  broadcastSettleCountdown();
  saveRoundSnapshotNow();
  const winner = winnerUid ? api.roundProfileOf(winnerUid) : null;
  const seconds = Math.max(1, Math.ceil(durationMs / 1000));
  broadcast({
    t: 'sys',
    text: `${winner ? winner.name : '一方'} 达成争霸胜利，${seconds} 秒后进入结算`,
  });
  console.log(`[对局] 胜利倒计时 ${durationMs} 毫秒：${reason}${winner ? `，胜者 ${winner.name}` : ''}`);
  return true;
}

function endRound(reason, winnerUid = '', resultMode = '', resultLabel = '') {
  if (state.phase !== 'playing') return;
  stopLoadGate();
  clearSettleCountdown();
  stopRoundTimer();
  stopDayTimer();
  api.stopMarchTimer();
  api.clearBuildTimers();
  state.phase = 'result';
  if (typeof api.finishReplay === 'function') api.finishReplay();
  const at = Date.now();
  state.resultReturnAt = at + RESULT_AUTO_RETURN_SECONDS * 1000;
  const winner = winnerUid ? api.roundProfileOf(winnerUid) : null;
  const cabinetIds = cabinetWinnerIds(winnerUid);
  const winnerIds = winner ? [winner.id, ...cabinetIds.filter((id) => id !== winner.id)] : [];
  state.roundResult = {
    winnerUid: winnerUid || '',
    winnerIds,
    mode: resultMode || cfg().victoryMode,
    label: resultLabel || '',
    reason,
    at,
    returnAt: state.resultReturnAt,
    rankById: {},
  };
  const settled = winnerUid && settlesRank(currentRoom()?.origin) && typeof api.settleMatchRank === 'function'
    ? api.settleMatchRank(winnerUid)
    : { awards: [], changes: [] };
  const awards = settled.awards || [];
  const rankById = {};
  for (const change of settled.changes || []) {
    const profile = api.roundProfileOf(change.uid);
    if (profile && profile.id) rankById[profile.id] = change.line;
  }
  state.roundResult.rankById = rankById;
  sendRoundEndToOnline();
  scheduleResultTimer();
  const room = currentRoom();
  const newHost = room ? claimRoomForResultWinner(room) : null;
  if (newHost) broadcast({ t: 'sys', text: `${newHost.name} 接管房间，成为房主` });
  broadcastLobby();
  saveRoundSnapshotNow();
  const cabinetNames = cabinetIds
    .map((id) => api.roundParticipantList().find((p) => p.id === id))
    .filter(Boolean)
    .map((p) => p.name);
  console.log(
    `[对局] 结算：${reason}${winner ? `，胜者 ${winner.name}` : ''}${cabinetNames.length ? `，内阁同胜 ${cabinetNames.join('、')}` : ''}${
      awards.length
        ? `，积分 ${awards.map((row) => `${row.name}${row.leader ? '(盟主)' : ''} ${api.formatScore(row.points)}`).join('、')}`
        : ''
    }（${victoryLabel(state.roundResult.mode)}），${RESULT_AUTO_RETURN_SECONDS} 秒后回房`,
  );
}

/** 真人已真正退出、只剩机器人时立刻结算。断线重连窗口内的真人仍算在局。后台测试局除外。 */
function endBotOnlyRoundIfNeeded() {
  const room = currentRoom();
  if (!room || state.phase !== 'playing') return false;
  if (isBotOnlyTestRoom(room)) return false;
  const humans = contestingHumanUids({
    roundPlayers: state.roundPlayers,
    roundLeft: state.roundLeft,
    isBot: isRoundBot,
  });
  if (humans.length) return false;
  const active = typeof api.activeRoundParticipants === 'function' ? api.activeRoundParticipants() : [];
  const botUids = active.map((row) => row && row.uid).filter((uid) => isRoundBot(uid));
  if (!botUids.length) return false;
  const lordOf = (uid) => (typeof api.vassalLordOf === 'function' ? api.vassalLordOf(uid) : '');
  const winnerUid = pickRandomItem(factionRootsOf(botUids, lordOf));
  if (winnerUid === '' || winnerUid == null) return false;
  const winner = typeof api.roundProfileOf === 'function' ? api.roundProfileOf(winnerUid) : null;
  const winnerName = (winner && winner.name) || '一方势力';
  const mode = roomMode();
  console.log(`[对局] 真人已真正退出，房间只剩机器人，随机判定 ${winnerName} 获胜`);
  endRound(
    `真人已退出，房间只剩机器人，随机判定 ${winnerName} 获胜`,
    winnerUid,
    mode === 'hegemony' ? 'hegemony' : '',
    '随机',
  );
  return true;
}

function checkHonorVictory() {
  if (state.phase !== 'playing') return;
  if (roomMode() !== 'endless') return;
  if (cfg().victoryMode !== 'honor') return;
  const target = Math.max(1, Number(cfg().victoryHonor) || 1);
  let winner = null;
  for (const p of api.roundParticipantList()) {
    const res = api.resourcesOf(p);
    if ((Number(res.honor) || 0) >= target && (!winner || res.honor > (api.resourcesOf(winner).honor || 0))) {
      winner = p;
    }
  }
  if (!winner) return;
  endRound(`${winner.name} 荣誉达到 ${target}，达成胜利条件`, winner.uid);
}

function clearPlayerRoundForces(uid) {
  const gone = [];
  for (const [mid, march] of state.marches) {
    if (march.uid === uid) {
      gone.push(`${mid}:${march.status}/${march.troops}`);
      state.marches.delete(mid);
    }
  }
  if (gone.length) console.log(`[部队] 玩家 ${uid} 退出本局，移除 ${gone.join(' ')}`);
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

function settleHegemonyExit(p) {
  const lordInfo = state.vassalInfo.get(p.uid) || null;
  const hadVassals = !!(state.vassals.get(p.uid) && state.vassals.get(p.uid).size);
  const detached = [];

  if (lordInfo) {
    api.detachDirectVassals(p.uid);
    const lord = api.relationProfile(lordInfo.lordUid);
    if (lord) {
      const moved = api.transferAllCities(p.uid, lord.uid);
      const seized = moved.seized || { money: 0, food: 0, troops: 0 };
      api.detachVassal(p.uid);
      api.syncRoundProfileCities(p.uid, []);
      api.syncRoundProfileCities(lord.uid, api.playerCities(lord).map((city) => city.id));
      return { type: 'vassal', lord, moved, seized, detached };
    }
  }

  if (hadVassals) {
    detached.push(...api.detachDirectVassals(p.uid));
  }
  const abandoned = api.abandonPlayerCitiesToNeutral(p.uid);
  return { type: hadVassals ? 'lord' : 'independent', abandoned, detached };
}

function rememberExitFaction(uid) {
  if (!(state.roundExitFaction instanceof Map)) state.roundExitFaction = new Map();
  const root = typeof api.factionRootUid === 'function' ? Number(api.factionRootUid(uid) || uid) : Number(uid);
  state.roundExitFaction.set(Number(uid), root);
}

function clearRoundDeparture() {
  state.roundLeft.clear();
  if (state.roundExitFaction instanceof Map) state.roundExitFaction.clear();
  else state.roundExitFaction = new Map();
}

/** 中途退出的玩家不再占房间座位。对局资料仍留在本局快照里，直到这局结束。 */
function releaseRoundLeaver(p) {
  const uid = Number(p && p.uid);
  if (!uid) return;
  const live = state.players.get(uid) || null;
  if (!live) return;
  state.players.delete(uid);
  if (sessions.get(uid)?.ws === live.ws) sessions.delete(uid);
  clearPlayerOffline(currentRoom(), uid);
}

function releaseRoundLeavers() {
  const gone = [...state.players.values()].filter((p) => p && state.roundLeft.has(p.uid));
  for (const p of gone) releaseRoundLeaver(p);
}

function leaveRound(p, source = '退出本局', options = {}) {
  if (state.phase !== 'playing') return '';
  if (!state.roundPlayers.has(p.uid)) return '';
  if (state.roundLeft.has(p.uid)) return '';
  let replayMatchId = '';
  if (options.cutReplay && typeof api.cutReplay === 'function') {
    const cut = api.cutReplay(p.uid);
    replayMatchId = (cut && cut.matchId) || '';
  }
  rememberExitFaction(p.uid);
  const room = currentRoom();
  // 房主主动退出本局：对局继续，结算时由胜利方接管房间。原房主可以另开新房间。
  const handedToSystem = !!(
    room &&
    room.playerCreated &&
    !room.systemHosted &&
    Number(room.hostUid) === Number(p.uid) &&
    handPlayerRoomToSystem(room, p.name)
  );
  const mode = roomMode();
  const settlement = mode === 'hegemony' ? settleHegemonyExit(p) : null;
  state.roundLeft.add(p.uid);
  if (room && (room.origin === 'match' || room.origin === 'ranked') && typeof api.dropMatchPartyMember === 'function') {
    api.dropMatchPartyMember(p.uid);
  }
  p.ready = false;
  p.inGame = false;
  clearPlayerRoundForces(p.uid);
  releaseRoundLeaver(p);
  const allLeft = api.activeRoundParticipants().length === 0;
  const roomDissolves = !!(room && room.playerCreated && room.dissolveAfterRound);
  if (p.ws) send(p.ws, {
    t: 'round-exit',
    text: allLeft
      ? roomDissolves
        ? `你已${source}；房间已解散。你可以创建新的房间`
        : `你已${source}；所有玩家都已退出本局，房间已清空并恢复空闲`
      : handedToSystem
        ? `你已${source}；房间继续，结算后由胜利方接管。你可以创建新的房间`
        : mode === 'hegemony'
          ? `你已${source}；争霸模式已结算你的领地，房间会保留本局`
          : `你已${source}；主动退出后不能再进入本局，只有断线重连或顶号才能进入`,
  });
  if (allLeft) {
    // 房主已退出且没有其他活跃玩家：没有结算界面可等，直接解散并让大家回大厅
    if (room && room.playerCreated && room.dissolveAfterRound) {
      dissolvePlayerRoom(room, '房主已退出对局，房间已解散');
      return replayMatchId;
    }
    if (room && !roomStillHasPeople(room)) {
      destroyRoomIfEmpty(room);
      return replayMatchId;
    }
    resetRoomToIdle(`${p.name}${source}，所有玩家都已退出本局，房间已清空并恢复空闲`);
    return replayMatchId;
  }
  if (room && room.origin === 'tutorial' && room.tutorial && Number(room.tutorial.uid) === Number(p.uid)) {
    dissolveTutorialRoom(room);
    console.log(`[教学] ${p.name} 中途退出，教学对局已结束，下次登录重新开始`);
    return replayMatchId;
  }
  if (endBotOnlyRoundIfNeeded()) return replayMatchId;
  let sysText = handedToSystem
    ? `${p.name}${source}，房间继续，结算后由胜利方接管`
    : `${p.name}${source}，房间继续保留`;
  if (mode === 'hegemony' && settlement) {
    if (settlement.type === 'vassal') {
      const movedNames = settlement.moved && Array.isArray(settlement.moved.names) ? settlement.moved.names : [];
      sysText = `${p.name}${source}，其领地「${movedNames.join('、') || '无'}」与钱粮兵转归宗主 ${settlement.lord.name}，收益按统一副城衰减重新计算`;
    } else if (settlement.type === 'lord') {
      sysText = `${p.name}${source}，${settlement.detached.length} 名附庸解除关系成为独立势力，其 ${settlement.abandoned.count} 座城池变为无主城`;
    } else {
      sysText = `${p.name}${source}，其 ${settlement.abandoned.count} 座城池变为无主城，建筑与钱粮兵保留`;
    }
    if (handedToSystem) sysText += '。房间继续，结算后由胜利方接管';
  }
  broadcast({ t: 'sys', text: sysText }, p.uid);
  broadcastLobby();
  api.broadcastResources();
  if (settlement && (settlement.type === 'vassal' || settlement.type === 'lord')) api.broadcastRelations();
  saveRoundSnapshotNow();

  if (mode === 'hegemony') {
    if (!api.checkHegemonyVictory()) {
      const soloUid = api.promptHegemonySoloIfNeeded();
      if (soloUid) {
        const lone = state.players.get(soloUid);
        saveRoundSnapshotNow();
        api.sendHegemonySoloPrompt(soloUid);
        if (lone) {
          broadcast({ t: 'sys', text: `房间只剩 ${lone.name} 一位玩家，等待其选择继续争霸或登基` });
        }
        console.log(`[对局] ${p.name} 退出后房间只剩 ${lone ? lone.name : soloUid}，等待选择继续争霸/登基`);
      } else {
        console.log(`[对局] ${p.name} 退出本局（争霸模式），剩余活跃 ${api.activeRoundParticipants().length} 人`);
      }
    }
    return replayMatchId;
  }

  const victory = cfg().victoryMode;
  if (victory === 'survival') {
    const active = api.activeRoundParticipants();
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
  console.log(
    `[对局] ${p.name} 退出本局，${handedToSystem ? '结算后由胜利方接管房间' : '房间继续'}（${victoryLabel(victory)}），剩余活跃 ${api.activeRoundParticipants().length} 人`,
  );
  return replayMatchId;
}

function finishResultToIdle(source = '结算倒计时结束') {
  if (state.phase !== 'result') return;
  if (typeof api.dropReplay === 'function') api.dropReplay();
  const room = currentRoom();
  if (room && (room.origin === 'match' || room.origin === 'ranked')) {
    dissolveMatchRoom(room, '本局已结束');
    return;
  }
  if (room && room.origin === 'tutorial') {
    const uid = room.tutorial && room.tutorial.uid;
    if (typeof api.markTutorialDone === 'function') api.markTutorialDone(uid);
    else dissolveTutorialRoom(room);
    return;
  }
  // 房主中途退出后，结算时若还没交接，倒计时结束前先交给胜利方，再回到房间。
  if (room && room.playerCreated && room.dissolveAfterRound) {
    const next = claimRoomForResultWinner(room);
    if (!next) {
      dissolvePlayerRoom(room, '本局结算结束，房间里没有可接管的玩家', 'round-settled');
      return;
    }
    broadcast({ t: 'sys', text: `${next.name} 接管房间，成为房主` });
  }
  const result = state.roundResult || {};
  const winner = result.winnerUid ? api.roundProfileOf(result.winnerUid) : null;
  state.resultReturnAt = 0;
  resetRoomToIdle(
    `${source}${winner ? `，${winner.name} 获胜` : ''}：本局已结束，房间恢复空闲，可重新准备下一局`,
    { keepRound: true },
  );
}

function buildRoundSnapshot() {
  return {
    version: 1,
    savedAt: Date.now(),
    lastPlayerActionAt: Number(currentRoom() && currentRoom().lastPlayerActionAt) || 0,
    offlineSince: [...((currentRoom() && currentRoom().offlineSince) || [])],
    phase: state.phase,
    round: state.round,
    roundStartedAt: state.roundStartedAt,
    day: state.day,
    dayStartedAt: state.dayStartedAt,
    profiles: [...state.roundProfiles.values()],
    playerTraits: [...state.playerTraits.entries()],
    roundPlayers: [...state.roundPlayers],
    roundLeft: [...state.roundLeft],
    roundExitFaction: [...(state.roundExitFaction instanceof Map ? state.roundExitFaction.entries() : [])],
    hegemonySoloPromptUid: state.hegemonySoloPromptUid || '',
    settleCountdown: state.settleCountdown
      ? {
        until: Number(state.settleCountdown.until) || 0,
        durationMs: Number(state.settleCountdown.durationMs) || 0,
        reason: state.settleCountdown.reason || '',
        winnerUid: state.settleCountdown.winnerUid || '',
        mode: state.settleCountdown.mode || '',
        label: state.settleCountdown.label || '',
      }
      : null,
    cityAssignments: [...state.cityAssignments.entries()],
    cityOwners: [...state.cityOwners.entries()],
    runtimeCityLevels: [...state.runtimeCityLevels.entries()],
    cityDefense: [...state.cityDefense.entries()],
    fortresses: typeof api.fortressSnapshot === 'function' ? api.fortressSnapshot() : [],
    estates: typeof api.estateSnapshot === 'function' ? api.estateSnapshot() : [],
    wallShields: typeof api.lordWallShieldSnapshot === 'function' ? api.lordWallShieldSnapshot() : [],
    ambushes: typeof api.lordAmbushSnapshot === 'function' ? api.lordAmbushSnapshot() : [],
    neutralCities: [...state.neutralCities.entries()],
    resources: [...state.roundResources.entries()],
    cityResources: [...state.cityResources.entries()],
    roundHonor: [...state.roundHonor.entries()],
    shopPurchases: [...state.shopPurchases.entries()],
    recruitCooldowns: [...state.recruitCooldowns.entries()],
    recruitJobs: [...state.recruitJobs.entries()],
    fallenCityRecruits: state.fallenCityRecruits ? [...state.fallenCityRecruits.entries()] : [],
    recruitAccrual: [...state.recruitAccrual.entries()],
    transportCooldowns: [...state.transportCooldowns.entries()],
    transportTasks: [...state.transportTasks.values()],
    nextTransportTaskId: state.nextTransportTaskId,
    tradeTasks: [...state.tradeTasks.values()],
    nextTradeTaskId: state.nextTradeTaskId,
    capitalMoves: [...state.capitalMoves.entries()],
    occupationShields: [...state.occupationShields.entries()],
    vassalRequestCooldowns: [...state.vassalRequestCooldowns.entries()],
    cabinetApplyCooldowns: [...(state.cabinetApplyCooldowns ? state.cabinetApplyCooldowns.entries() : [])],
    roundBuildings: [...state.roundBuildings.entries()],
    roundBuildQueue: [...state.roundBuildQueue.entries()],
    marches: [...state.marches.values()],
    battles: [...state.battles.values()],
    vassalInfo: [...state.vassalInfo.entries()],
    vassalRebelCounts: [...(state.vassalRebelCounts ? state.vassalRebelCounts.entries() : [])],
    vassalRecordKeep: [...(state.vassalRecordKeep ? state.vassalRecordKeep.entries() : [])],
    vassalAssistPending: [...(state.vassalAssistPending ? state.vassalAssistPending.entries() : [])],
    rebelPriceLevels: [...state.rebelPriceLevels.entries()],
    cityCabinet: [...state.cityCabinet.entries()],
    deprived: [...state.roundDeprived],
    roundResult: state.roundResult,
    npcCards: state.npcCards || [],
    npcAvailable: state.npcAvailable || [],
    npcPending: [...(state.npcPending || [])],
    npcOwned: [...(state.npcOwned || [])],
    playerGender: [...(state.playerGender || [])],
    npcMarried: [...(state.npcMarried || [])],
    kinshipOffers: [...(state.kinshipOffers || []).values()],
    kinshipLinks: state.kinshipLinks || [],
    npcBreed: [...(state.npcBreed || [])],
    npcBreedCounts: [...(state.npcBreedCounts || [])],
    offspring: [...(state.offspring || [])],
    npcPosts: [...(state.npcPosts || [])],
    npcOffices: [...(state.npcOffices || [])],
    npcCaptives: [...(state.npcCaptives || [])],
    npcRansoms: [...(state.npcRansoms || []).values()],
    goalProgress: [...(state.goalProgress ? state.goalProgress.entries() : [])],
  };
}

function saveRoundSnapshotNow() {
  if (state.phase !== 'playing' && state.phase !== 'result') return false;
  if (!state.roundPlayers.size) return false;
  const ok = saveRoundSnapshot(buildRoundSnapshot(), currentRoomId());
  if (ok) state.roundSnapshotSavedAt = Date.now();
  return ok;
}

function restoreRoundSnapshotFromDisk() {
  const snap = loadRoundSnapshot(currentRoomId());
  if (!snap || !snap.profiles || !snap.profiles.length) return false;
  if (snap.phase !== 'playing' && snap.phase !== 'result') return false;
  try {
    state.offlineSinceKnown = Array.isArray(snap.offlineSince);
    if (state.offlineSinceKnown) {
      const room = currentRoom();
      if (room) {
        room.offlineSince = new Map(
          snap.offlineSince
            .filter((pair) => pair && pair.length >= 2)
            .map((pair) => [Number(pair[0]), Number(pair[1]) || 0]),
        );
      }
    }
    state.round = Number(snap.round) || 1;
    state.roundStartedAt = Number(snap.roundStartedAt) || Date.now();
    state.day = Number(snap.day) || 1;
    state.dayStartedAt = Number(snap.dayStartedAt) || Date.now();
    state.roundPlayers = new Set(snap.roundPlayers || snap.profiles.map((p) => p.uid));
    state.roundProfiles = new Map((snap.profiles || []).map((p) => [p.uid, p]));
    if (typeof api.applyFactionBadgeFields === 'function') {
      for (const [uid, profile] of state.roundProfiles) {
        const online = state.players.get(uid);
        if (online) api.applyFactionBadgeFields(online, profile);
      }
    }
    state.playerTraits = new Map();
    let assignedTraits = false;
    for (const [uid, raw] of snap.playerTraits || []) {
      const traits = api.normalizeTraits(raw);
      if (traits) state.playerTraits.set(uid, traits);
    }
    for (const uid of state.roundPlayers) {
      if (!api.normalizeTraits(state.playerTraits.get(uid))) {
        const traits = api.assignPlayerTraits(uid);
        assignedTraits = true;
        const profile = state.roundProfiles.get(uid);
        console.log(
          `[人物] ${profile && profile.name ? profile.name : uid} 补分配 政治 ${traits.politics} · 商业 ${traits.commerce} · 军事 ${traits.military}`,
        );
      }
    }
    state.roundLeft = new Set(snap.roundLeft || []);
    state.roundExitFaction = new Map(
      (snap.roundExitFaction || []).map(([uid, root]) => [Number(uid), Number(root)]),
    );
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
      const owned = api.ownedCityIdsOf(uid);
      if (!owned.length) continue;
      profile.cityIds = owned;
      const homeOwned = !!(profile.homeCityId && owned.includes(profile.homeCityId));
      if (!homeOwned) {
        profile.homeCityId = profile.cityId && owned.includes(profile.cityId) ? profile.cityId : '';
      }
      if (!profile.cityId || !owned.includes(profile.cityId)) profile.cityId = profile.homeCityId || '';
      if (profile.homeCityId) state.cityAssignments.set(uid, profile.homeCityId);
    }
    state.runtimeCityLevels = new Map(snap.runtimeCityLevels || []);
    state.cityDefense = new Map(snap.cityDefense || []);
    if (typeof api.restoreFortresses === 'function') api.restoreFortresses(snap.fortresses);
    if (typeof api.restoreEstates === 'function') api.restoreEstates(snap.estates);
    if (typeof api.restoreLordWallShields === 'function') api.restoreLordWallShields(snap.wallShields);
    if (Array.isArray(snap.ambushes) && typeof api.restoreLordAmbushes === 'function') api.restoreLordAmbushes(snap.ambushes);
    api.initializeCityLevels();
    if (Array.isArray(snap.neutralCities)) {
      state.neutralCities = new Map(snap.neutralCities);
    }
    // 资源恢复：新快照直接恢复每城库存；旧快照只有玩家总账，按当时城池均分迁成每城库存。
    state.cityResources = new Map(snap.cityResources || []);
    state.roundHonor = new Map(snap.roundHonor || []);
    state.goalProgress = new Map((Array.isArray(snap.goalProgress) ? snap.goalProgress : []).map((pair) => {
      const uid = Number(pair && pair[0]);
      const row = pair && pair[1] && typeof pair[1] === 'object' ? pair[1] : {};
      return [uid, typeof api.normalizeGoalRow === 'function' ? api.normalizeGoalRow(row) : {
        capture: Math.max(0, Math.round(Number(row.capture) || 0)),
        done: Array.isArray(row.done) ? row.done.map((id) => String(id)) : [],
      }];
    }));
    state.roundResources = new Map();
    if (!state.cityResources.size) {
      for (const [uid, row] of new Map(snap.resources || [])) {
        const ids = api.ownedCityIdsOf(uid);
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
            const stock = api.cityStockOf(cityId);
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
    for (const uid of state.roundPlayers) state.roundResources.set(uid, api.createPlayerResourceView(uid));
    for (const [uid] of state.roundProfiles) {
      if (!state.roundResources.has(uid)) state.roundResources.set(uid, api.createPlayerResourceView(uid));
    }
    state.shopPurchases = new Map(snap.shopPurchases || []);
    // 招兵冷却按游戏内天数恢复；运输冷却按毫秒时间戳恢复，旧的结束天数换算成剩余毫秒
    state.recruitCooldowns = api.restoreDayCooldowns(snap.recruitCooldowns);
    state.recruitJobs = new Map(Array.isArray(snap.recruitJobs) ? snap.recruitJobs : []);
    state.fallenCityRecruits = new Map(Array.isArray(snap.fallenCityRecruits) ? snap.fallenCityRecruits : []);
    state.recruitAccrual = new Map(Array.isArray(snap.recruitAccrual) ? snap.recruitAccrual : []);
    state.transportCooldowns = api.restoreTransportCooldowns(snap.transportCooldowns);
    state.transportTasks = new Map(
      (Array.isArray(snap.transportTasks) ? snap.transportTasks : [])
        .filter((task) => task && task.id)
        .map((task) => [task.id, task]),
    );
    state.nextTransportTaskId = Math.max(
      1,
      Number(snap.nextTransportTaskId) || 1,
      ...[...state.transportTasks.keys()].map((id) => Number(String(id).replace(/\D/g, '')) || 0),
    );
    state.tradeTasks = new Map(
      (Array.isArray(snap.tradeTasks) ? snap.tradeTasks : [])
        .filter((task) => task && task.id)
        .map((task) => [task.id, task]),
    );
    state.nextTradeTaskId = Math.max(
      1,
      Number(snap.nextTradeTaskId) || 1,
      ...[...state.tradeTasks.keys()].map((id) => Number(String(id).replace(/\D/g, '')) || 0),
    );
    state.capitalMoves = new Map(
      (Array.isArray(snap.capitalMoves) ? snap.capitalMoves : []).filter((row) => row && row[1] && row[1].cityId),
    );
    state.occupationShields = new Map(
      (Array.isArray(snap.occupationShields) ? snap.occupationShields : [])
        .filter((row) => row && row[0] && Number(row[1]) > Date.now()),
    );
    state.vassalRequestCooldowns = new Map(
      (Array.isArray(snap.vassalRequestCooldowns) ? snap.vassalRequestCooldowns : [])
        .filter((row) => row && row[0] && Number(row[1]) > Date.now()),
    );
    state.cabinetApplyCooldowns = new Map(
      (Array.isArray(snap.cabinetApplyCooldowns) ? snap.cabinetApplyCooldowns : [])
        .filter((row) => row && row[0] && Number(row[1]) > Date.now()),
    );
    state.cabinetApplyRequests = new Map();
    state.nextCabinetApplyId = 1;
    state.cityGiftOffers = new Map();
    state.nextCityGiftId = 1;
    state.roundBuildings = new Map(snap.roundBuildings || []);
    state.roundBuildQueue = new Map(snap.roundBuildQueue || []);
    state.marches = new Map((snap.marches || []).map((m) => [m.id, m]));
    state.battles = new Map((snap.battles || []).map((b) => [b.id, b]));
    // 旧快照里可能残留兵力为 0 的部队：恢复时先按交战关系过滤，避免重启后把它们重新画到地图上
    api.pruneEmptyMarches('快照恢复');
    // 旧快照的附庸关系只有单一 taxRate：恢复时拆成「对钱 / 对粮」两个税率
    state.rebelPriceLevels = new Map((snap.rebelPriceLevels || []).map(([uid, row]) => [Number(uid), {
      vassal: Math.max(0, Math.round(Number(row && row.vassal) || 0)),
      cabinet: Math.max(0, Math.round(Number(row && row.cabinet) || 0)),
    }]));
    state.vassalRebelCounts = new Map((snap.vassalRebelCounts || []).map(([uid, count]) => [
      Number(uid),
      Math.max(0, Math.round(Number(count) || 0)),
    ]));
    state.vassalRecordKeep = new Map((snap.vassalRecordKeep || []).filter((row) => row && row[0] && row[1]));
    state.vassalAssistPending = new Map((snap.vassalAssistPending || []).filter((row) => row && row[0] && row[1]));
    state.vassalInfo = new Map((snap.vassalInfo || []).map(([uid, info]) => {
      if (!info || !info.lordUid) return [uid, info];
      const legacy = info.taxRate !== undefined ? info.taxRate : 0;
      return [uid, {
        lordUid: info.lordUid,
        taxMoneyRate: info.taxMoneyRate !== undefined ? info.taxMoneyRate : legacy,
        taxFoodRate: info.taxFoodRate !== undefined ? info.taxFoodRate : legacy,
        cabinet: info.cabinet === true,
        cabinetAt: info.cabinet === true ? Math.max(0, Math.round(Number(info.cabinetAt) || 0)) : 0,
        record: info.record && typeof info.record === 'object' ? info.record : undefined,
      }];
    }));
    state.cityCabinet = new Map(Array.isArray(snap.cityCabinet) ? snap.cityCabinet : []);
    api.adoptLegacyCityCabinet();
    state.roundDeprived = new Set(snap.deprived || []);
    api.restoreNpcRound(snap);
    const assignedGenders = api.ensurePlayerGenders();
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
    state.settleCountdown = snap.settleCountdown && Number(snap.settleCountdown.until) > 0
      ? {
        until: Number(snap.settleCountdown.until) || 0,
        durationMs: Number(snap.settleCountdown.durationMs) || 0,
        reason: snap.settleCountdown.reason || '',
        winnerUid: snap.settleCountdown.winnerUid || '',
        mode: snap.settleCountdown.mode || '',
        label: snap.settleCountdown.label || '',
      }
      : null;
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
    // 先把快照里的时间轴对齐到现在：离线期间的天数按每日产出补算。
    // 胜利倒计时已经到期就直接结算，不再补算。还没到期时对局照常恢复，倒计时接着走。
    const settleWait = state.settleCountdown ? Number(state.settleCountdown.until) - Date.now() : 0;
    const settleDue = state.phase === 'playing' && state.settleCountdown && settleWait <= 0;
    const days = state.phase === 'playing' && !settleDue ? api.catchUpDays(Date.now()) : 0;
    if (settleDue) finishSettleCountdown();
    else if (state.phase === 'playing') {
      for (const [uid, queue] of state.roundBuildQueue) {
        for (const pending of queue || []) api.scheduleBuildCompletion(uid, pending);
      }
      api.startMarchTimer();
      if (typeof api.restoreMatchBots === 'function') api.restoreMatchBots();
      api.alignGameClock();
      scheduleRoundTimer();
      if (state.settleCountdown && settleWait > 0) {
        state.settleTimer = setTimeout(() => finishSettleCountdown(), settleWait);
      }
    }
    if (state.phase === 'result') scheduleResultTimer();
    console.log(
      `[快照] 已恢复第 ${state.round} 局（${snap.phase}），参与者 ${state.roundPlayers.size} 人，离线补算 ${days} 天`,
    );
    if (assignedTraits || assignedGenders || days > 0) saveRoundSnapshotNow();
    const restoredRoom = currentRoom();
    if (restoredRoom && state.phase === 'playing') {
      const savedAction = Number(snap.lastPlayerActionAt) || 0;
      restoredRoom.lastPlayerActionAt = savedAction > 0 ? savedAction : inferredLastPlayerAction(snap);
    }
    return true;
  } catch (err) {
    console.warn(`[快照] 恢复失败：${err.message}`);
    return false;
  }
}

function startCountdown() {
  if (state.phase !== 'lobby') return;
  const missingLord = playersMissingLord(readyPlayers());
  if (missingLord.length) {
    sendTo(seatedPlayers(), { t: 'toast', text: lordStartBlockText(missingLord) });
    return;
  }
  // 进入倒计时前套用后台排程的新规则：城池分配、资源初始化都按新规则走
  applyPendingRule(currentRoom());
  const botNames = typeof api.seatMatchBots === 'function' ? api.seatMatchBots() : [];
  state.phase = 'countdown';
  state.countdown = cfg().countdownSeconds;

  // 倒计时指令只广播给已准备的玩家；候补、没准备的人收不到
  const participants = readyPlayers();
  // 颜色在倒计时开始时由服务器统一分配，并随 lobby 推送刷新玩家列表
  assignPlayerColors();
  if (typeof api.assignOpeningFactionBadges === 'function') api.assignOpeningFactionBadges(participants);
  // 进入倒计时时分城：优先互不相邻，凑不齐再随机。一人一座，不重复
  api.assignCities();
  sendTo(participants, { t: 'countdown', seconds: state.countdown });
  sendTo(participants, {
    t: 'sys',
    text: botNames.length
      ? `${botNames.join('、')} 入座。全员已准备，${state.countdown} 秒后开始对局`
      : `全员已准备，${state.countdown} 秒后开始对局`,
  });
  broadcastLobby();
  console.log(`[房间] 开始倒计时，本局玩家 ${participants.length} 人`);
  runCountdownTimer();
}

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
  const room = currentRoom();
  if (room && (room.origin === 'match' || room.origin === 'ranked')) {
    dissolveMatchRoom(room, '有人离开，已取消匹配');
    return;
  }
  if (state.phase !== 'countdown') return;
  stopCountdownTimer();
  if (typeof api.clearMatchBots === 'function') api.clearMatchBots();
  api.clearCityAssignments();
  for (const p of seatedPlayers()) {
    p.color = '';
    if (typeof api.clearFactionBadgeFields === 'function') api.clearFactionBadgeFields(p);
  }
  state.phase = 'lobby';
  state.countdown = 0;
  broadcastLobby();
  broadcast({ t: 'sys', text: reason || '倒计时已取消' });
}

function releasePlayerRoomLords() {
  const room = currentRoom();
  if (!room || room.playerCreated !== true) return;
  for (const p of allPlayers()) {
    p.lordId = 0;
    p.lordRandom = true;
  }
}

function backToLobby() {
  stopLoadGate();
  stopCountdownTimer();
  stopRoundTimer();
  api.stopGameClock();
  api.clearCityAssignments();
  if (typeof api.clearMatchBots === 'function') api.clearMatchBots();
  state.phase = 'lobby';
  state.countdown = 0;
  state.roundPlayers.clear();
  state.roundProfiles.clear();
  state.playerTraits.clear();
  api.clearNpcRound();
  broadcast(api.emptyNpcState());
  clearRoundDeparture();
  state.roundResult = null;
  state.hegemonySoloPromptUid = '';
  clearRoundSnapshot(currentRoomId());
  releasePlayerRoomLords();
  for (const p of seatedPlayers()) {
    p.ready = false;
    p.color = '';
    if (typeof api.clearFactionBadgeFields === 'function') api.clearFactionBadgeFields(p);
  }
  resetPlayerRoomHostIfEmpty(currentRoom());
  broadcastLobby();
}

function resetRoomToIdle(message = '本局已结束，房间恢复空闲', options = {}) {
  if (typeof api.finishReplay === 'function') api.finishReplay();
  if (typeof api.dropReplay === 'function') api.dropReplay();
  releaseRoundLeavers();
  stopLoadGate();
  stopResultTimer();
  clearSettleCountdown();
  state.resultReturnAt = 0;
  stopCountdownTimer();
  stopRoundTimer();
  // stopGameClock 会停掉行军/建造/计谋计时器并清空资源、建筑、部队、交战、关系、交易等
  api.stopGameClock();
  api.clearCityAssignments();
  if (typeof api.clearMatchBots === 'function') api.clearMatchBots();
  state.phase = 'lobby';
  state.countdown = 0;
  if (!options.keepRound) state.round = 0;
  state.roundStartedAt = 0;
  state.roundPlayers.clear();
  state.roundProfiles.clear();
  state.playerTraits.clear();
  api.clearNpcRound();
  broadcast(api.emptyNpcState());
  clearRoundDeparture();
  state.roundResult = null;
  state.hegemonySoloPromptUid = '';
  state.roundSnapshotSavedAt = 0;
  state.runtimeCityLevels.clear();
  state.cityDefense.clear();
  state.neutralCities.clear();
  clearRoundSnapshot(currentRoomId());
  releasePlayerRoomLords();
  for (const p of allPlayers()) {
    p.ready = false;
    p.inGame = false;
    p.color = '';
    if (typeof api.clearFactionBadgeFields === 'function') api.clearFactionBadgeFields(p);
    p.resources = null;
    p.dailyOutput = null;
  }
  promoteOverflow();
  resetPlayerRoomHostIfEmpty(currentRoom());
  broadcast({ t: 'sys', text: message });
  broadcastLobby();
  console.log(`[对局] 房间 ${currentRoomId()} 已清空并恢复空闲：${message}`);
}

function dissolveRoom(actor = '管理员', options = {}) {
  stopCountdownTimer();
  stopRoundTimer();
  api.stopGameClock();
  api.clearCityAssignments();
  state.phase = 'lobby';
  state.countdown = 0;
  state.round = 0;
  state.roundStartedAt = 0;
  state.roundPlayers.clear();
  state.roundProfiles.clear();
  state.playerTraits.clear();
  api.clearNpcRound();
  broadcast(api.emptyNpcState());
  clearRoundDeparture();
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

const RESET_KEEP_KEYS = new Set(['players', 'nextSeq', 'startedAt']);

function resetRoom(actor = '管理员', options = {}) {
  const s = roomContext.getStore() || gate.fallbackState;
  if (!s) return { players: 0 };

  // 1) 先停掉所有本局定时器：它们的回调闭包还指着旧的账本、出征部队、建造队列
  stopCountdownTimer();
  stopRoundTimer();
  api.stopGameClock(); // 含 day / march / build / scheme 计时器与资源账本
  api.clearCityAssignments();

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
    if (typeof api.clearFactionBadgeFields === 'function') api.clearFactionBadgeFields(p);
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
  if (isMatchOrigin(currentRoom())) return;
  // 玩家自建房间由房主手动点「开始」。后台创建的房间要真人全员准备，空位按规则用机器人补满后才自动倒计时
  if (currentRoom()?.playerCreated) return;
  const humans = seatedPlayers().filter((p) => !p.bot);
  if (!humans.length || humans.some((p) => !p.ready)) return;
  const extra = typeof api.matchBotSeatPlan === 'function' ? api.matchBotSeatPlan().length : 0;
  if (humans.length + extra < cfg().capacity) return;
  const missing = playersMissingLord(humans);
  if (missing.length) {
    broadcast({ t: 'toast', text: lordStartBlockText(missing) });
    return;
  }
  startCountdown();
}

function reseatAll(reason) {
  stopCountdownTimer();
  stopRoundTimer();
  api.stopGameClock();
  api.clearCityAssignments();
  state.phase = 'lobby';
  state.countdown = 0;
  state.roundPlayers.clear();
  state.roundProfiles.clear();
  state.playerTraits.clear();
  api.clearNpcRound();
  broadcast(api.emptyNpcState());
  clearRoundDeparture();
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
  placeHostOnFirstSeat();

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

const MAX_MESSAGE_BYTES = 8 * 1024;

const MAX_MESSAGE_RATE = 80;

function reconnectInfoOf(uid) {
  if (!uid) return null;
  for (const room of rooms.values()) {
    if (!room || !room.state) continue;
    const info = inRoom(room, () => {
      // 对局还没开始时刷新、关页、掉线：座位还在，也算断线重连
      if (state.phase === 'lobby' || state.phase === 'countdown') {
        const seated = state.players.get(uid);
        if (!seated || seated.role !== 'player' || socketOpen(seated.ws)) return null;
        const mode = normalizeRoomMode(room.mode);
        return {
          roomId: room.id,
          roomName: room.name || '',
          roomCode: roomCodeOf(room),
          mode,
          modeName: roomModeName(mode),
          phase: state.phase,
          round: Number(state.round) || 0,
          seat: Number(seated.seat) || 0,
          inGame: false,
        };
      }
      if (state.phase !== 'playing' && state.phase !== 'result') return null;
      if (!state.roundPlayers.has(uid) || state.roundLeft.has(uid)) return null;
      const profile = state.roundProfiles.get(uid) || null;
      const mode = normalizeRoomMode(room.mode);
      const map = api.roomMap();
      return {
        roomId: room.id,
        roomName: room.name || '',
        roomCode: roomCodeOf(room),
        mode,
        modeName: roomModeName(mode),
        phase: state.phase,
        round: Number(state.round) || 0,
        seat: Number(profile && profile.seat) || 0,
        inGame: true,
        mapName: map && map.name ? map.name : '',
        players: api.roundParticipantList().map(api.playerInfoRow),
      };
    });
    if (info) return info;
  }
  return null;
}

/** 进了另一间房时，丢掉其他未开局房间里的离线席位。自己那间房主房间一并解散。 */
function dropOfflineLobbySeats(uid, keepRoomId) {
  for (const other of [...rooms.values()]) {
    if (!other || other.id === keepRoomId) continue;
    inRoom(other, () => {
      if (state.phase !== 'lobby' && state.phase !== 'countdown') return;
      const seated = state.players.get(uid);
      if (!seated || socketOpen(seated.ws)) return;
      if (other.playerCreated && Number(other.hostUid) === Number(uid)) {
        dissolvePlayerRoom(other, '房主退出房间，房间已被销毁', 'host-quit', {
          exceptUid: uid,
          notice: '房主退出房间，房间已被销毁',
        });
        return;
      }
      state.players.delete(uid);
      if (sessions.get(uid)?.ws === seated.ws) sessions.delete(uid);
      promoteOverflow();
      resetPlayerRoomHostIfEmpty(other);
      broadcast({ t: 'sys', text: `${seated.name}离开了` });
      broadcastLobby();
    });
  }
}

/** 主动离开还没开局的房间。房主离开会解散；其他人只让出席位。刷新页面不会走这里。 */
function releaseLobbySeat(uid) {
  for (const room of rooms.values()) {
    if (!room || !room.state) continue;
    const result = inRoom(room, () => {
      if (state.phase !== 'lobby' && state.phase !== 'countdown') return null;
      const seated = state.players.get(uid);
      if (!seated) return null;
      if (room.playerCreated && Number(room.hostUid) === Number(uid)) {
        dissolvePlayerRoom(room, '房主退出房间，房间已被销毁', 'host-quit', {
          exceptUid: uid,
          notice: '房主退出房间，房间已被销毁',
        });
        return { ok: true, text: '你已离开房间，房间已解散' };
      }
      state.players.delete(uid);
      if (sessions.get(uid)?.ws === seated.ws) sessions.delete(uid);
      promoteOverflow();
      resetPlayerRoomHostIfEmpty(room);
      broadcast({ t: 'sys', text: `${seated.name}离开了` });
      broadcastLobby();
      if (state.phase === 'countdown' && !seatedPlayers().every((x) => x.ready)) {
        cancelCountdown('有玩家离开，倒计时取消');
      }
      console.log(`[房间] ${seated.name}（${seated.id}）主动离开 ${room.name}，在线 ${onlineCount().total}`);
      return { ok: true, text: '你已离开房间' };
    });
    if (result) return result;
  }
  return null;
}

function abandonReconnectSeat(uid) {
  for (const room of rooms.values()) {
    if (!room || !room.state) continue;
    const result = inRoom(room, () => {
      if (state.phase !== 'playing' && state.phase !== 'result') return null;
      if (!state.roundPlayers.has(uid) || state.roundLeft.has(uid)) return null;
      const online = state.players.get(uid) || null;
      const profile = state.roundProfiles.get(uid) || {};
      if (state.phase === 'result') {
        state.roundLeft.add(uid);
        if (online) {
          online.ready = false;
          online.inGame = false;
          if (online.ws) send(online.ws, { t: 'round-exit', text: '你已退出本局，不再回到这一局' });
        }
        saveRoundSnapshotNow();
        return { ok: true, text: '你已退出本局，不再回到这一局' };
      }
      const p = online || {
        uid,
        id: profile.id || '',
        name: profile.name || api.defaultName(uid),
        ws: null,
        ready: false,
        inGame: true,
        role: 'player',
      };
      try {
        const matchId = leaveRound(p, '退出了本局', { cutReplay: true });
        return { ok: true, text: '你已退出本局。主动退出后不能再进入本局', matchId: matchId || '' };
      } catch (err) {
        console.error('[对局] 断线退出本局失败', err);
        if (!state.roundLeft.has(uid)) throw err;
      }
      return { ok: true, text: '你已退出本局。主动退出后不能再进入本局' };
    });
    if (result) return result;
  }
  return null;
}

function normalizeIp(req) {
  const raw = req.socket.remoteAddress || '';
  return raw.startsWith('::ffff:') ? raw.slice(7) : raw;
}

function parseToken(req) {
  let token = '';
  try {
    token = new URL(req.url || '/', 'http://localhost').searchParams.get('token') || '';
  } catch {
    return null;
  }
  return api.isAccountToken(token) ? token : null;
}

function handleConnection(ws, req) {
  const url = new URL(req.url || '/ws', 'http://localhost');
  const roomId = url.searchParams.get('room') || '';
  if (!roomId && url.searchParams.get('hall') === '1') {
    api.handleHallConnection(ws, req);
    return;
  }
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

  const acc = api.findAccount(token);
  if (!acc) {
    send(ws, { t: 'toast', text: '凭证已失效（该账号已在别处重新登录），请重新登录' });
    ws.close(4000, 'invalid-token');
    return;
  }
  if (acc.loginBanned) {
    send(ws, { t: 'toast', text: '该账号已被禁止登录' });
    ws.close(4000, 'login-banned');
    return;
  }
  acc.lastSeen = Date.now();
  dropOfflineLobbySeats(acc.uid, room.id);
  const ip = normalizeIp(req);
  acc.lastIp = ip;
  api.saveAccounts();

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

  // 大厅掉线后席位还在。重连沿用原座位和准备状态，不把这次刷新当成顶号。
  const parked = state.players.get(acc.uid);
  const parkedOffline = parked && parked.role === 'player' && !socketOpen(parked.ws) ? parked : null;
  // 同一账号重复连接（可能在另一个房间）：顶掉旧连接，并作废旧凭证，只给当前会话发一张新凭证。
  const previous = sessions.get(acc.uid);
  let sessionToken = token;
  let replaced = false;
  if (previous && previous.ws !== ws && socketOpen(previous.ws)) {
    replaced = true;
    const accountKey = api.accounts.tokens[token];
    sessionToken = api.issueToken(accountKey);
    api.revokeTokensOfUser(accountKey, sessionToken);
    acc.token = sessionToken;
    api.saveAccounts();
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
  const profile = inGame ? api.roundProfileOf(acc.uid) : null;
  // 断线重连必须从权威归属表恢复城池；只靠 profile 时，旧快照的
  // cityIds 可能为空，会让玩家进房后看不到任何城池。
  const restoredCityIds =
    inGame || (state.phase === 'countdown' && state.cityAssignments.has(acc.uid))
      ? api.ownedCityIdsOf(acc.uid)
      : [];
  const restoredMainCityId =
    profile && profile.cityId && restoredCityIds.includes(profile.cityId)
      ? profile.cityId
      : restoredCityIds[0] || '';
  const profileSeatFree =
    profile &&
    profile.seat &&
    !allPlayers().some((other) => other.uid !== acc.uid && other.seat === profile.seat);
  const roster = Array.isArray(room.matchRoster) ? room.matchRoster : [];
  const reservedSeat = roster.find((item) => Number(item.uid) === Number(acc.uid));
  if ((room.origin === 'match' || room.origin === 'ranked' || room.origin === 'tutorial') && !reservedSeat) {
    send(ws, { t: 'toast', text: '不能进入这间房间' });
    try {
      ws.close(4004, 'not-roster');
    } catch {
      /* ignore */
    }
    return;
  }
  const joiningHost = hostSeatLocked() && Number(room.hostUid) === Number(acc.uid);
  const heldSeat = takeRoomInviteSeat(room.id, acc.uid);
  const reserved = reservedSeatSet(room.id);
  const heldOpen = heldSeat && heldSeat >= 1 && heldSeat <= cfg().capacity
    && !closedSeatSet(room).has(heldSeat)
    && !reserved.has(heldSeat)
    && !allPlayers().some((other) => other.uid !== acc.uid && other.seat === heldSeat);
  const fallbackSeat = firstOpenSeat(reserved);
  const seat = reservedSeat
    ? reservedSeat.seat
    : joiningHost
      ? 1
      : ((parkedOffline && parkedOffline.seat) || (profileSeatFree ? profile.seat : (heldOpen ? heldSeat : fallbackSeat)));
  if (!seat) {
    send(ws, {
      t: 'roomfull',
      overflow: false,
      text: closedSeatSet().size
        ? '房间没有空位，请选择其他房间'
        : `房间已满（${cfg().capacity}/${cfg().capacity}），本房间没有候补队列，请选择其他房间`,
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
    api.saveAccounts();
  }

  const roomChoosing = (room.playerCreated || isMatchOrigin(room))
    && (state.phase === 'lobby' || state.phase === 'countdown')
    && !inGame;
  const roomLordId = roomChoosing
    ? (parkedOffline ? Number(parkedOffline.lordId) || 0 : 0)
    : (typeof api.lordPickOf === 'function' ? api.lordPickOf(acc.uid) : 0);
  const client = {
    uid: acc.uid,
    id: acc.id,
    name: acc.name,
    avatar: acc.avatar || '',
    lordId: roomLordId,
    lordRandom: roomChoosing && !roomLordId,
    role: 'player',
    seat,
    color,
    badge: api.factionBadgeForColor(color).glyph,
    badgeColor: api.factionBadgeForColor(color).color,
    badgeKey: api.factionBadgeForColor(color).key,
    badgeText: '',
    badgeTextColor: '',
    badgeOpenText: '',
    badgeOpenColor: '',
    badgeOpenTextColor: '',
    ready: reservedSeat
      ? state.phase !== 'lobby'
      : (parkedOffline ? !!parkedOffline.ready : false),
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
  if (profile && typeof api.applyFactionBadgeFields === 'function') api.applyFactionBadgeFields(client, profile);
  state.players.set(acc.uid, client);
  if (room.origin === 'tutorial' && room.tutorial && Number(room.tutorial.uid) === Number(acc.uid)) {
    sendTutorialStep(ws, room);
  }
  placeHostOnFirstSeat();
  sessions.set(acc.uid, { ws, roomId: currentRoomId() });
  clearPlayerOffline(room, acc.uid);
  if (reservedSeat) {
    const arrived = [...state.players.values()].filter((p) => p && p.role === 'player' && p.ws && p.ws.readyState === 1).length;
    if (arrived >= roster.length) clearMatchJoinTimer(room);
    tryMatchEarlyStart();
  }
  if (room.playerCreated && Number(room.hostUid) === Number(acc.uid)) clearHostOfflineTimer(room);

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
    roomCode: roomCodeOf(currentRoom()),
    origin: currentRoom()?.origin || '',
    playerCreated: !!currentRoom()?.playerCreated,
    isHost: !!currentRoom()?.playerCreated && Number(currentRoom()?.hostUid) === Number(acc.uid),
    hostName: currentRoom()?.hostName || '',
    inGame: client.inGame,
    phase: state.phase,
    premium: api.premiumOfUser(acc),
    shop: api.publicShop(),
    tradeKinds: { ...cfg().tradeKinds },
  });
  send(ws, { t: 'hello', protocol: 'lan-web-game', player: { id: client.id, role: client.role } });
  if (typeof api.publicChatHistory === 'function') send(ws, api.publicChatHistory());
  if (typeof api.connectFriends === 'function') api.connectFriends(client.uid);
  // 本局玩家的断线重连：补发一次「进入游戏」推送，客户端凭这条回到对局画面
  if (state.phase === 'playing' && client.inGame) {
    send(ws, gameStartPayload({
      rejoin: true,
      gender: state.playerGender.get(Number(client.uid)) || '',
      uid: client.uid,
    }));
  }
  if (state.phase === 'playing' && client.inGame && state.settleCountdown) {
    const payload = settleCountdownPayload();
    if (payload) send(ws, payload);
  }
  if (state.phase === 'playing' && client.inGame) api.sendHegemonySoloPrompt(client.uid);
  if (state.phase === 'playing' && client.inGame) {
    const p = state.players.get(client.uid);
    if (p) {
      api.sendSchemeState(p);
      api.flushSchemeResults(p);
    }
  }
  if (state.phase === 'playing' && client.inGame) {
    api.flushVassalOrders(client.uid);
    if (typeof api.flushRelief === 'function') api.flushRelief(client.uid);
    api.flushCabinetNotice(client.uid);
    api.notifyConscriptReserve(client.uid);
    api.flushVassalOffers(client.uid);
    api.flushVassalRequestCooldowns(client.uid);
    api.flushCabinetApplyState(client.uid);
    if (typeof api.flushCityGiftOffers === 'function') api.flushCityGiftOffers(client.uid);
    api.flushCaptiveNotices(client.uid);
    api.sendTransportTasks(client.uid);
  }
  // 结算中的房间：重连直接收到结算结果
  if (state.phase === 'result' && client.inGame) send(ws, roundEndPayload());
  if ((state.phase === 'playing' || state.phase === 'result') && client.inGame && typeof api.pushPlayerGoals === 'function') {
    api.pushPlayerGoals(client.uid);
  }
  if (inGame && state.phase === 'playing') {
    // 回到房间时把缺席期间的资源与部队状态补一遍
    const resources = api.resourcesPayload();
    resources.players = (resources.players || []).map((row) => (
      row && row.id === client.id ? { ...row, decoys: typeof api.lordDecoyCount === 'function' ? api.lordDecoyCount(client.uid) : 0 } : row
    ));
    send(ws, resources);
    if (typeof api.pushLordAmbushes === 'function') api.pushLordAmbushes(client.uid);
    send(ws, api.marchesPayload(client.uid));
    send(ws, api.marchStatePayload(client.uid));
    send(ws, api.npcViewFor(client.uid));
  }
  if (typeof api.pushFactionChannels === 'function') api.pushFactionChannels(client.uid);
  send(ws, api.marchesPayload(client.uid));
  send(ws, api.marchStatePayload(client.uid));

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
    inRoom(room, () => {
      if (state.phase === 'playing' && !IDLE_IGNORE.has(msg.t)) notePlayerAction(room);
      dispatchMessage(api.wsHandlers, client, msg, {
        state,
        send,
        operationBlocked: api.operationBlocked,
      });
    });
  });

  ws.on('close', () => {
    if (typeof api.refreshFriendPresence === 'function') {
      const uid = client.uid;
      setTimeout(() => api.refreshFriendPresence(uid), 0);
    }
    // 关闭事件的回调不一定继承连接建立时的 ALS 上下文，这里显式切回本房间
    inRoom(room, () => {
      if (state.players.get(client.uid) !== client) return; // 已被新会话替换
      // 对局还没开始：刷新、关页、掉线都先留座位。主动点「返回」才离开或解散。
      if (state.phase === 'lobby' || state.phase === 'countdown') {
        if (sessions.get(client.uid)?.ws === ws) sessions.delete(client.uid);
        broadcastLobby();
        if (room.playerCreated && !room.systemHosted && Number(room.hostUid) === Number(client.uid)) {
          scheduleHostOffline(room, client.uid);
        }
        notePlayerOffline(room, client.uid);
        console.log(`[房间] ${client.name}（${client.id}）掉线，座位 ${client.seat} 保留，${room.name} 未开局`);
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
      // 对局中先留 10 分钟重连窗口。窗口内的人仍算房间成员；超时视为退出，没人时销毁房间。
      if (state.phase === 'playing' || state.phase === 'result') {
        notePlayerOffline(room, client.uid);
        if (state.players.size === 0) saveRoundSnapshotNow();
      }
      // 对局中有人掉线时刷新资源/玩家包，让房间频道立即显示“离线”
      if (state.phase === 'playing' || state.phase === 'result') api.broadcastResources();

      console.log(`[房间] ${client.name}（${client.id}）离开，在线 ${state.players.size}`);

      /* [扩展点] 掉线：如果他是当前行动方，在这里做托管或判负 */
    });
  });

  ws.on('error', (err) => {
    console.warn(`[ws] 连接异常：${err.message}`);
  });
}

function cfg() {
  const room = currentRoom();
  return room && room.fixed ? room.fixed : config.applied;
}

function saveConfig() {
  dbSaveConfig(config);
}

const storedConfig = dbLoadConfig() || null;

const configDefaults = DEFAULT_CONFIG;

let config = {
  applied: normalizeConfig(storedConfig && storedConfig.applied, configDefaults),
  draft: normalizeConfig(storedConfig && storedConfig.draft, (storedConfig && storedConfig.applied) || configDefaults),
};

{
  const appliedRaw = storedConfig && storedConfig.applied;
  const draftRaw = storedConfig && storedConfig.draft;
  const appliedChanged = api.overlayLegacyNpcProgress(appliedRaw, null, config.applied);
  const draftChanged = api.overlayLegacyNpcProgress(draftRaw, appliedRaw, config.draft);
  const changed = appliedChanged || draftChanged;
  if (changed) {
    saveConfig();
    console.log(`[后台] 已把 NPC 名单里的抽卡消耗、繁衍天数、繁衍次数、成长天数写入游戏规则`);
  }
}

publishBinding('config', () => config, (value) => { config = value; });
publishBinding('maps', () => maps, (value) => { maps = value; });
publishBinding('nextMapSeq', () => nextMapSeq, (value) => { nextMapSeq = value; });

function onName(p) {
  return send(p.ws, { t: 'toast', text: '昵称暂时不能修改' });
}

function onColor(p) {
  return send(p.ws, { t: 'toast', text: '势力颜色由服务器在倒计时开始时统一分配' });
}

function onReady(p, msg) {
  if (p.role !== 'player') return send(p.ws, { t: 'toast', text: '房间已满，你在候补队列，暂时不能准备' });
  if (state.phase === 'playing') return send(p.ws, { t: 'toast', text: '对局进行中' });
  if (state.phase === 'countdown') return send(p.ws, { t: 'toast', text: '倒计时已开始，不能取消准备' });
  if (!msg.ready) {
    if (isMatchOrigin(currentRoom())) {
      return send(p.ws, { t: 'toast', text: '已准备后不能取消' });
    }
    if (!p.ready) return;
    p.ready = false;
    broadcastLobby();
    return;
  }
  if (isMatchOrigin(currentRoom()) && p.ready) return;
  if (!hasLordChoice(p)) {
    p.ready = false;
    broadcastLobby();
    return send(p.ws, { t: 'toast', text: '选择主公后才能准备' });
  }
  p.ready = true;
  broadcastLobby();
  if (!tryMatchEarlyStart()) maybeAutoStart();
}

function onStartRoom(p) {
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
  const waiting = seated.filter((x) => Number(x.uid) !== Number(room.hostUid));
  if (waiting.some((x) => !x.ready)) {
    return send(p.ws, { t: 'toast', text: '其他在座玩家准备后才能开始' });
  }
  if (!hasLordChoice(p)) {
    return send(p.ws, { t: 'toast', text: '选择主公后才能开始' });
  }
  const missing = playersMissingLord(seated);
  if (missing.length) return send(p.ws, { t: 'toast', text: lordStartBlockText(missing) });
  // 房主没有准备按钮，点开始就进入本局
  p.ready = true;
  startCountdown();
}

function onKickPlayer(p, msg) {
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
}

function onToggleSeat(p, msg) {
  const room = currentRoom();
  if (!room || !room.playerCreated || room.systemHosted) {
    return send(p.ws, { t: 'toast', text: '只有自己创建的房间可以调整座位' });
  }
  if (Number(room.hostUid) !== Number(p.uid)) {
    return send(p.ws, { t: 'toast', text: '只有房主可以调整座位' });
  }
  if (state.phase !== 'lobby') {
    return send(p.ws, { t: 'toast', text: '只有在房间等待时才能调整座位' });
  }
  const seat = Math.round(Number(msg && msg.seat));
  const cap = cfg().capacity;
  if (seat < 1 || seat > cap) return send(p.ws, { t: 'toast', text: '没有这个座位' });
  if (seat === 1 && hostSeatLocked()) return send(p.ws, { t: 'toast', text: '房主的座位不能禁用' });
  if (seatedPlayers().some((row) => row.seat === seat)) {
    return send(p.ws, { t: 'toast', text: '这个座位已经有人' });
  }
  const closed = closedSeatSet(room);
  if (closed.has(seat)) closed.delete(seat);
  else closed.add(seat);
  room.closedSeats = [...closed].sort((a, b) => a - b);
  saveRoomsConfig();
  broadcastLobby();
}

function onLeaveRound(p) {
  if (state.phase !== 'playing') return;
  if (p.role !== 'player') return send(p.ws, { t: 'toast', text: '候补状态不能结束对局' });
  leaveRound(p, '退出了本局', { cutReplay: true });
}

function onRoundReturn(p) {
  if (state.phase !== 'result') return;
  return finishResultToIdle(`${p.name} 确认结算`);
}

function onPing(p, msg) {
  send(p.ws, { t: 'pong', at: msg.at });
}

function stopLoadGate() {
  if (state.loadTimer) clearTimeout(state.loadTimer);
  state.loadTimer = null;
  state.loadGoSent = true;
}

function loadStatusPayload() {
  const players = [];
  for (const uid of state.roundPlayers) {
    const live = state.players.get(uid);
    const profile = state.roundProfiles.get(uid);
    const id = (live && live.id) || (profile && profile.id);
    if (!id) continue;
    players.push({ id, progress: state.loadReady.get(uid) || 0 });
  }
  return { t: 'load-status', players };
}

function loadGateReady() {
  const online = roundPlayerList().filter((pl) => pl.ws && pl.ws.readyState === 1 && !state.roundLeft.has(pl.uid));
  return online.length > 0 && online.every((pl) => (state.loadReady.get(pl.uid) || 0) >= 100);
}

function releaseLoadGate() {
  if (state.loadGoSent || state.phase !== 'playing') return;
  state.loadGoSent = true;
  if (state.loadTimer) clearTimeout(state.loadTimer);
  state.loadTimer = null;
  sendTo(roundPlayerList(), { t: 'load-go' });
}

function onLoadProgress(p, msg) {
  if (state.phase !== 'playing' || state.loadGoSent) return;
  if (!state.roundPlayers.has(p.uid) || state.roundLeft.has(p.uid)) return;
  if (!state.loadReady) state.loadReady = new Map();
  const n = Math.max(0, Math.min(100, Math.round(Number(msg && msg.progress) || 0)));
  const prev = state.loadReady.get(p.uid) || 0;
  if (n <= prev) return;
  state.loadReady.set(p.uid, n);
  sendTo(roundPlayerList(), loadStatusPayload());
  if (loadGateReady()) releaseLoadGate();
}

function broadcastAllRooms(msg) {
  const data = JSON.stringify(msg);
  for (const s of sessions.values()) {
    if (s.ws && s.ws.readyState === 1) s.ws.send(data);
  }
}

function accountInRoom(uid) {
  const id = Number(uid);
  for (const room of rooms.values()) {
    if (room.state && room.state.players && room.state.players.has(id)) return true;
  }
  return false;
}

function isMatchOrigin(room) {
  return !!room && (room.origin === 'match' || room.origin === 'ranked');
}

function clearMatchJoinTimer(room) {
  if (room && room.matchJoinTimer) {
    clearTimeout(room.matchJoinTimer);
    room.matchJoinTimer = null;
  }
}

function clearMatchFlow(room) {
  if (!room) return;
  if (room.matchLordTimer) clearTimeout(room.matchLordTimer);
  if (room.matchStartTimer) clearTimeout(room.matchStartTimer);
  room.matchLordTimer = null;
  room.matchStartTimer = null;
}

function matchLordSecondsOf(room) {
  const settings = getMatchSettings();
  return room && room.origin === 'ranked' ? settings.rankedLordSeconds : settings.matchLordSeconds;
}

function matchLordRemainMs(room) {
  if (!isMatchOrigin(room) || state.phase !== 'lobby' || room.matchFlowPhase === 'started') return 0;
  const until = Number(room.matchLordUntil) || 0;
  return Math.max(0, until - Date.now());
}

function scheduleMatchFlow(room) {
  clearMatchFlow(room);
  room.matchFlowPhase = 'seats';
  room.matchFlowAt = Date.now();
  const seconds = matchLordSecondsOf(room);
  room.matchLordUntil = Date.now() + seconds * 1000;
  room.matchLordTimer = setTimeout(() => finishMatchLordWait(room), seconds * 1000);
}

function finishMatchLordWait(room) {
  if (!room || !rooms.has(room.id)) return;
  inRoom(room, () => {
    if (state.phase !== 'lobby' || room.matchFlowPhase === 'started' || room.matchFlowPhase === 'starting') return;
    const roster = Array.isArray(room.matchRoster) ? room.matchRoster : [];
    for (const item of roster) {
      const player = state.players.get(Number(item.uid));
      if (!player || player.role !== 'player') continue;
      if (!chosenLordId(player)) {
        const lordId = typeof api.randomOwnedLordId === 'function' ? api.randomOwnedLordId(player.uid) : 0;
        if (lordId && typeof api.assignLordPick === 'function') api.assignLordPick(player.uid, lordId);
        else if (lordId) player.lordId = lordId;
      }
      if (chosenLordId(player)) player.ready = true;
    }
    forceMatchPreload(room, { requireSocket: false });
  });
}

function tryMatchEarlyStart() {
  const room = currentRoom();
  if (!isMatchOrigin(room) || state.phase !== 'lobby' || room.matchFlowPhase === 'started') return false;
  const roster = Array.isArray(room.matchRoster) ? room.matchRoster : [];
  if (!roster.length) return false;
  const ready = roster.every((item) => {
    const player = state.players.get(Number(item.uid));
    return player && player.role === 'player' && socketOpen(player.ws) && player.ready && hasLordChoice(player);
  });
  if (!ready) return false;
  forceMatchPreload(room);
  return true;
}

function forceMatchPreload(room, options = {}) {
  if (!isMatchOrigin(room) || !rooms.has(room.id) || state.phase !== 'lobby') return;
  if (room.matchFlowPhase === 'started' || room.matchFlowPhase === 'starting') return;
  const requireSocket = options.requireSocket !== false;
  const roster = Array.isArray(room.matchRoster) ? room.matchRoster : [];
  const ready = roster.length > 0 && roster.every((item) => {
    const player = state.players.get(Number(item.uid));
    if (!player || player.role !== 'player') return false;
    if (requireSocket && !socketOpen(player.ws)) return false;
    return player.ready && hasLordChoice(player);
  });
  if (!ready) return;
  room.matchFlowPhase = 'starting';
  clearMatchFlow(room);
  clearMatchJoinTimer(room);
  assignPlayerColors();
  if (typeof api.assignOpeningFactionBadges === 'function') api.assignOpeningFactionBadges(readyPlayers());
  api.assignCities();
  beginGame();
  room.matchFlowPhase = 'started';
}

function dissolveMatchRoom(room, text) {
  if (!room || !rooms.has(room.id)) return;
  clearMatchFlow(room);
  clearMatchJoinTimer(room);
  const resumeParty = room.origin === 'match' || room.origin === 'ranked';
  const left = new Set();
  inRoom(room, () => {
    for (const uid of state.roundLeft || []) left.add(Number(uid));
  });
  if (resumeParty && typeof api.dropMatchPartyMember === 'function') {
    for (const uid of left) api.dropMatchPartyMember(uid);
  }
  if (resumeParty && Array.isArray(room.matchParties) && room.matchParties.length && typeof api.restoreMatchParties === 'function') {
    api.restoreMatchParties(room.matchParties);
  }
  inRoom(room, () => {
    for (const p of [...state.players.values()]) {
      if (p && p.ws && p.ws.readyState === 1) {
        const backToParty = resumeParty && !left.has(Number(p.uid));
        send(p.ws, { t: 'hall-return', text, origin: room.origin || '', resumeParty: backToParty });
      }
    }
  });
  removeRoomById(room.id, { notify: false, closeReason: 'match-cancelled' });
  saveRoomsConfig();
}

function matchRuleSummary(ruleId, mapId) {
  const built = roomCreationConfig(ruleId, officialMapById(mapId));
  if (!built) return null;
  return {
    ruleId: built.ruleId,
    ruleLabel: built.ruleLabel,
    mode: 'hegemony',
    capacity: 12,
    levelOneCities: mapLevelOneCount(built.config.fixedMap),
    built,
  };
}

function tutorialCityPlan() {
  const room = currentRoom();
  if (!room || room.origin !== 'tutorial' || !room.tutorial) return null;
  return room.tutorial;
}

function nextTutorialBotUid() {
  let uid = -1;
  for (const room of rooms.values()) {
    const bot = room && room.tutorial ? Number(room.tutorial.botUid) : 0;
    if (bot && bot <= uid) uid = bot - 1;
  }
  return uid;
}

function seatTutorialPlayer(user, seat, lordId) {
  const badge = typeof api.factionBadgeForColor === 'function'
    ? api.factionBadgeForColor('')
    : { glyph: '', color: '', key: '' };
  const player = {
    uid: Number(user.uid),
    id: user.id,
    name: user.name,
    avatar: user.avatar || '',
    lordId: Number(lordId) || 0,
    lordRandom: false,
    role: 'player',
    seat,
    color: '',
    badge: badge.glyph || '',
    badgeColor: badge.color || '',
    badgeKey: badge.key || '',
    ready: true,
    ip: '',
    ws: null,
    token: '',
    inGame: false,
    cityId: '',
    homeCityId: '',
    cityIds: [],
    joinedAt: Date.now(),
    seq: state.nextSeq++,
    windowStart: Date.now(),
    windowCount: 0,
  };
  state.players.set(player.uid, player);
  if (typeof api.assignLordPick === 'function') api.assignLordPick(player.uid, player.lordId);
  return player;
}

function sendTutorialStep(ws, room) {
  if (!ws || !room || !room.tutorial) return;
  const fields = typeof api.tutorialStepFields === 'function'
    ? api.tutorialStepFields(room)
    : {
      step: room.tutorial.step,
      cityA: room.tutorial.cityA,
      cityN: room.tutorial.cityN,
      botId: 'bot',
      botName: '教习',
    };
  if (room.tutorial.step === 'transport') room.tutorial.step = 'high';
  if (room.tutorial.step === 'high') {
    if (typeof api.tutorialGrantSupply === 'function') api.tutorialGrantSupply();
    if (typeof api.tutorialTryConscript === 'function') api.tutorialTryConscript();
  }
  send(ws, { t: 'tutorial-step', ...fields });
}

function dissolveTutorialFor(uid) {
  for (const room of [...rooms.values()]) {
    if (!room || room.origin !== 'tutorial' || !room.tutorial) continue;
    if (Number(room.tutorial.uid) !== Number(uid)) continue;
    dissolveTutorialRoom(room);
  }
}

function dissolveTutorialRoom(room) {
  if (!room || !rooms.has(room.id)) return;
  inRoom(room, () => {
    for (const p of [...state.players.values()]) {
      if (p && p.ws && p.ws.readyState === 1) send(p.ws, { t: 'hall-return', text: '', origin: 'tutorial' });
    }
  });
  removeRoomById(room.id, { notify: false, closeReason: 'tutorial-done' });
}

function tutorialRoomJoinable(room) {
  const uid = Number(room && room.tutorial && room.tutorial.uid);
  if (!uid) return false;
  let joinable = false;
  inRoom(room, () => {
    if (state.roundLeft.has(uid)) return;
    if (state.phase === 'playing' || state.phase === 'result') {
      joinable = state.roundPlayers.has(uid);
      return;
    }
    joinable = true;
  });
  return joinable;
}

function tutorialReady(user) {
  if (!user || user.tutorialDone === true) return false;
  const settings = getMatchSettings();
  const snapshot = tutorialSnapshot(settings.tutorialRuleId);
  if (!snapshot || tutorialRuleError(snapshot)) return false;
  return !!tutorialLayout(snapshot);
}

function openTutorialRoom(user) {
  if (!user || user.tutorialDone === true) return null;
  for (const room of [...rooms.values()]) {
    if (!room || room.origin !== 'tutorial' || !room.tutorial || Number(room.tutorial.uid) !== Number(user.uid)) continue;
    if (tutorialRoomJoinable(room)) {
      return { roomId: room.id, roomName: room.name, roomCode: room.code };
    }
    dissolveTutorialRoom(room);
    console.log(`[教学] ${user.name} 的上一局教学已经不能继续，下次登录重新开始`);
  }
  const settings = getMatchSettings();
  const snapshot = tutorialSnapshot(settings.tutorialRuleId);
  if (!snapshot || tutorialRuleError(snapshot)) return null;
  const layout = tutorialLayout(snapshot);
  const built = roomCreationConfig(settings.tutorialRuleId, officialMapById(settings.tutorialMapId));
  const lords = snapshot.lords || [];
  if (!layout || !built || lords.length < 2) return null;
  built.config.fixed.capacity = 2;
  const botUid = nextTutorialBotUid();
  const room = addRoom('教学', {
    fixed: built.config.fixed,
    fixedMap: built.config.fixedMap,
    cityLevels: built.cityLevels,
    runtime: built.config.runtime,
    ruleId: built.ruleId,
    ruleLabel: built.ruleLabel,
    mode: 'hegemony',
    listed: false,
    playerCreated: false,
    systemHosted: true,
    origin: 'tutorial',
    matchRoster: [
      { uid: Number(user.uid), seat: 1 },
      { uid: botUid, seat: 2 },
    ],
  });
  room.name = `教学${room.code}`.slice(0, 12);
  room.tutorial = {
    uid: Number(user.uid),
    botUid,
    step: 'farm',
    cityA: layout.cityA,
    cityB: layout.cityB,
    cityN: layout.cityN,
  };
  inRoom(room, () => {
    seatTutorialPlayer(user, 1, lords[0].id);
    seatTutorialPlayer({ uid: botUid, id: 'bot', name: '教习', avatar: '' }, 2, lords[1].id);
    api.assignCities();
    beginGame();
  });
  return { roomId: room.id, roomName: room.name, roomCode: room.code };
}

function openMatchRoom({ origin, members, parties }) {
  const mode = origin === 'ranked' ? 'ranked' : 'match';
  const settings = getMatchSettings();
  const ruleId = mode === 'ranked' ? settings.rankedRuleId : settings.matchRuleId;
  const summary = matchRuleSummary(ruleId, mode === 'ranked' ? settings.rankedMapId : settings.matchMapId);
  const need = mode === 'ranked' ? settings.rankedPlayerCount : settings.matchPlayerCount;
  const problem = presetError(mode, summary, need);
  if (problem) throw new Error(problem);
  const built = summary.built;
  built.config.fixed.capacity = need;
  const room = addRoom(mode === 'ranked' ? '排位' : '匹配', {
    fixed: built.config.fixed,
    fixedMap: built.config.fixedMap,
    cityLevels: built.cityLevels,
    runtime: built.config.runtime,
    ruleId: built.ruleId,
    ruleLabel: built.ruleLabel,
    mode: 'hegemony',
    listed: false,
    playerCreated: false,
    systemHosted: true,
    origin: mode,
  });
  room.name = `${mode === 'ranked' ? '排位' : '匹配'}${room.code}`.slice(0, 12);
  room.matchRoster = (members || []).map((member, index) => ({
    uid: Number(member.uid),
    seat: index + 1,
  }));
  room.matchParties = Array.isArray(parties) ? parties : [];
  scheduleMatchFlow(room);
  room.matchJoinTimer = setTimeout(() => {
    if (!rooms.has(room.id)) return;
    inRoom(room, () => {
      const seated = [...state.players.values()].filter((p) => p && p.role === 'player' && p.ws && p.ws.readyState === 1).length;
      if (seated >= room.matchRoster.length) return;
      dissolveMatchRoom(room, '有人没有进入房间，匹配已取消');
    });
  }, 15000);
  saveRoomsConfig();
  return { roomId: room.id, roomName: room.name, roomCode: room.code };
}

function inviteBusyText(value) {
  const text = String(value || '');
  return text === '对方正在游戏中'
    || text === '对方正在处理断线重连'
    || text === '对方正在匹配'
    || text === '对方正在加载'
    || text === '对方已经准备'
    || text === '对方正在结算'
    ? text
    : '';
}

function inviteeBlock(uid) {
  const id = Number(uid);
  if (!id) return '';
  let reason = '';
  for (const room of rooms.values()) {
    if (!room || reason) continue;
    inRoom(room, () => {
      if (reason) return;
      const seated = state.players.get(id);
      const connected = !!(seated && seated.role === 'player' && socketOpen(seated.ws));
      const inRound = state.roundPlayers.has(id) && !state.roundLeft.has(id);
      if (inRound && (state.phase === 'playing' || state.phase === 'result')) {
        if (!connected) {
          reason = '对方正在处理断线重连';
          return;
        }
        if (state.phase === 'result') {
          reason = '对方正在结算';
          return;
        }
        if (!state.loadGoSent) {
          reason = '对方正在加载';
          return;
        }
        reason = '对方正在游戏中';
        return;
      }
      if (
        isMatchOrigin(room)
        && seated
        && seated.role === 'player'
        && seated.ready
        && (state.phase === 'lobby' || state.phase === 'countdown')
      ) {
        reason = '对方已经准备';
      }
    });
  }
  return reason;
}

function roomMap() {
  const room = currentRoom();
  if (room && room.fixedMap) return room.fixedMap;
  return api.maps[0] || null;
}

/* BEGIN API */
Object.assign(api, {
  accountInRoom,
  inviteeBlock,
  openMatchRoom,
  openTutorialRoom,
  tutorialReady,
  dissolveTutorialRoom,
  dissolveTutorialFor,
  tutorialCityPlan,
  matchRuleSummary,
  ruleMatchOf: (ruleId) => {
    const rule = ruleSets.find((item) => item.id === String(ruleId || ''));
    return rule && rule.match && typeof rule.match === 'object' ? rule.match : null;
  },
  cityTileChar,
  tileIndexOfCode,
  tileCodeAt,
  legacyCharIndex,
  normalizeColor,
  sanitizeCityName,
  normalizeCityLevels,
  cityLevelRowsFromCities,
  normalizeCityLevelDefaults,
  normalizeCities,
  cityAdjacencyFailures,
  sanitizeMapName,
  makeMap,
  normalizeGrid,
  normalizeWildTerrain,
  normalizeTerrainGrid,
  loadMaps,
  cloneConfig,
  runtimeOf,
  roomNameOf,
  snapshotRoomConfig,
  addRoom,
  configBrief,
  roomDraftConfig,
  ruleFixedBrief,
  ruleSetRow,
  saveRuleSetsConfig,
  removeRuleSet,
  roomCreationConfig,
  roomCreationConfigFromRule,
  playerRoomDefaultRuleSet() {
    return playerRoomDefaultRule(ruleSets, getMatchSettings().playerRoomRuleId);
  },
  tutorialSnapshot,
  mapLevelOneCount,
  roomCreationPlayerLimit,
  applyPendingRule,
  roomDraftRow,
  saveRoomDraftsConfig,
  removeRoomDraft,
  removeRoomById,
  dissolvePlayerRoom,
  sweepOfflinePlayers,
  notePlayerAction,
  armIdleRoomEnd,
  rearmIdleRooms,
  handPlayerRoomToSystem,
  claimRoomForResultWinner,
  resetPlayerRoomHostIfEmpty,
  ownedPlayerRoomOf,
  saveRoomsConfig,
  roomSummary,
  allPlayers,
  orderedPlayers,
  seatedPlayers,
  factionRootNameOf,
  playerRow,
  onlineCount,
  normalizeRoomMode,
  roomMode,
  roomModeName,
  victoryLabel,
  publicConfig,
  gamePayload,
  lobbyPayload,
  roomPlayerCreated,
  hostIdOfRoom,
  hostNameOfRoom,
  gameStartPayload,
  broadcastLobby,
  readyPlayers,
  canStartGame,
  nextSeat,
  answerRoomInvite: (client, msg) => onRoomInviteAnswer(client, msg),
  lordChangeBlocked,
  markRoomLordRandom,
  promoteOverflow,
  freeColor,
  canonicalColor,
  preferredColor,
  assignPlayerColors,
  stopCountdownTimer,
  stopRoundTimer,
  sendTo,
  beginGame,
  scheduleRoundTimer,
  roundPlayerList,
  stopDayTimer,
  roundRankings,
  cabinetWinnerIds,
  roundEndPayload,
  stopResultTimer,
  scheduleResultTimer,
  sendRoundEndToOnline,
  endRound,
  beginSettleCountdown,
  cancelSettleCountdown,
  checkHonorVictory,
  clearPlayerRoundForces,
  settleHegemonyExit,
  leaveRound,
  endBotOnlyRoundIfNeeded,
  finishResultToIdle,
  buildRoundSnapshot,
  saveRoundSnapshotNow,
  restoreRoundSnapshotFromDisk,
  startCountdown,
  runCountdownTimer,
  cancelCountdown,
  backToLobby,
  resetRoomToIdle,
  dissolveRoom,
  resetRoom,
  maybeAutoStart,
  reseatAll,
  reconnectInfoOf,
  abandonReconnectSeat,
  normalizeIp,
  parseToken,
  handleConnection,
  handleRoomConnection,
  cfg,
  saveConfig,
  onName,
  onColor,
  onReady,
  onStartRoom,
  onKickPlayer,
  onLeaveRound,
  onRoundReturn,
  onPing,
  broadcastAllRooms,
  roomMap,
  handleRoomRoutes,
  handleHttp,
  EMPTY_CODE,
  MAX_CITIES,
  MIN_MAP_SIDE,
  MAX_MAP_SIDE,
});
/* END API */

const roomInvites = new Map();
const roomInviteTimers = new Map();
const roomInviteCooldown = new Map();
const ROOM_INVITE_COOLDOWN_MS = 30000;
const ROOM_INVITE_WAIT_MS = 30000;
const roomInviteSeats = new Map();
let roomInviteSeq = 1;

function inviteSeatKey(roomId, uid) {
  return `${roomId}:${Number(uid)}`;
}

function takeRoomInviteSeat(roomId, uid) {
  const key = inviteSeatKey(roomId, uid);
  const seat = Number(roomInviteSeats.get(key)) || 0;
  roomInviteSeats.delete(key);
  return seat;
}

function deliverToUid(uid, msg) {
  if (typeof api.eachOnlineClient !== 'function') return false;
  let sent = false;
  api.eachOnlineClient((client) => {
    if (Number(client.uid) !== Number(uid) || !client.ws || client.ws.readyState !== 1) return;
    send(client.ws, msg);
    sent = true;
  });
  return sent;
}

function roomInviteCooldownKey(fromUid, targetUid) {
  return `${Number(fromUid)}:${Number(targetUid)}`;
}

function roomInviteCooldownLeft(fromUid, targetUid) {
  const until = roomInviteCooldown.get(roomInviteCooldownKey(fromUid, targetUid)) || 0;
  const left = until - Date.now();
  if (left <= 0) {
    if (until) roomInviteCooldown.delete(roomInviteCooldownKey(fromUid, targetUid));
    return 0;
  }
  return Math.ceil(left / 1000);
}

function playerSeatedInRoom(room, uid) {
  if (!room) return false;
  return inRoom(room, () => {
    const seated = state.players.get(Number(uid));
    return !!(seated && seated.role === 'player');
  });
}

function roomInviteRows(uid) {
  const list = roomInvites.get(Number(uid));
  return Array.isArray(list) ? list : [];
}

function saveRoomInvites(uid, list) {
  if (list.length) roomInvites.set(Number(uid), list);
  else roomInvites.delete(Number(uid));
}

function clearRoomInviteTimer(id) {
  const timer = roomInviteTimers.get(id);
  if (timer) clearTimeout(timer);
  roomInviteTimers.delete(id);
}

function takeRoomInvite(uid, inviteId) {
  const list = roomInviteRows(uid);
  const wanted = inviteId ? String(inviteId) : '';
  const index = wanted ? list.findIndex((item) => item.id === wanted) : list.length - 1;
  if (index < 0) return null;
  const [pending] = list.splice(index, 1);
  saveRoomInvites(uid, list);
  clearRoomInviteTimer(pending.id);
  return pending;
}

function roomInviteName(uid) {
  if (typeof api.accountBrief === 'function') {
    const account = api.accountBrief(uid);
    if (account && account.name) return account.name;
  }
  return '好友';
}

function notifyRoomInviteClosed(pending, targetUid, text, options = {}) {
  const cooldown = !!options.cooldown;
  const declined = options.declined !== false;
  if (cooldown && pending.fromUid) {
    roomInviteCooldown.set(roomInviteCooldownKey(pending.fromUid, targetUid), Date.now() + ROOM_INVITE_COOLDOWN_MS);
  }
  deliverToUid(pending.fromUid, {
    t: 'room-invite-result',
    ok: false,
    declined,
    targetUid: Number(targetUid),
    cooldownMs: cooldown ? ROOM_INVITE_COOLDOWN_MS : 0,
    text,
  });
  const room = rooms.get(pending.roomId);
  if (room) inRoom(room, () => broadcastLobby());
}

function expireRoomInvite(targetUid, inviteId) {
  const pending = takeRoomInvite(targetUid, inviteId);
  if (!pending) return;
  notifyRoomInviteClosed(pending, targetUid, `${roomInviteName(targetUid)}没有回应房间邀请`, { cooldown: true });
}

function replyRoomInvite(p, payload) {
  send(p.ws, { t: 'room-invite-result', ...payload });
}

function onRoomInvite(p, msg) {
  if (p.role !== 'player') return send(p.ws, { t: 'toast', text: '进入房间后才能邀请好友' });
  const room = currentRoom();
  if (!room) return;
  if (state.phase !== 'lobby' && state.phase !== 'countdown') {
    return send(p.ws, { t: 'toast', text: '对局开始后不能邀请' });
  }
  const target = Number(msg && msg.targetUid);
  if (!target || target === Number(p.uid)) return send(p.ws, { t: 'toast', text: '请选择一位好友' });
  const fail = (text, extra = {}) => replyRoomInvite(p, { ok: false, targetUid: target, text, ...extra });
  if (!areFriends(p.uid, target)) return fail('只能邀请自己的好友');
  if (playerSeatedInRoom(room, target)) return fail('对方已经在这个房间里');
  const cooldown = roomInviteCooldownLeft(p.uid, target);
  if (cooldown > 0) {
    return fail(`${cooldown}秒后可以再次邀请`, { cooldownMs: cooldown * 1000 });
  }
  const blocked = inviteeBlock(target) || (typeof api.partyInviteBlock === 'function' ? api.partyInviteBlock(target) : '');
  if (blocked) return fail(blocked);
  const cap = cfg().capacity;
  const requested = Math.round(Number(msg && msg.seat)) || 0;
  const seat = requested >= 1 && requested <= cap ? requested : 0;
  const previous = roomInviteRows(target).filter((item) => item.fromUid === Number(p.uid));
  const kept = roomInviteRows(target).filter((item) => item.fromUid !== Number(p.uid));
  const invite = {
    id: `r${roomInviteSeq++}`,
    roomId: room.id,
    seat,
    targetName: String((msg && msg.targetName) || '').slice(0, 24),
    fromUid: Number(p.uid),
    fromName: p.name || '好友',
    roomName: room.name || '',
    modeName: roomModeName(room.mode),
    until: Date.now() + ROOM_INVITE_WAIT_MS,
  };
  const sent = deliverToUid(target, { t: 'room-invite', ...invite });
  if (!sent) return fail('对方不在线');
  for (const item of previous) clearRoomInviteTimer(item.id);
  kept.push(invite);
  roomInvites.set(target, kept);
  roomInviteTimers.set(invite.id, setTimeout(() => expireRoomInvite(target, invite.id), ROOM_INVITE_WAIT_MS));
  broadcastLobby();
  replyRoomInvite(p, { ok: true, targetUid: target, text: '邀请已送出' });
}

function reservedSeatSet(roomId, exceptUid = 0) {
  const seats = new Set();
  const prefix = `${roomId}:`;
  for (const [key, seat] of roomInviteSeats) {
    if (!String(key).startsWith(prefix)) continue;
    const uid = Number(String(key).slice(prefix.length));
    if (exceptUid && uid === Number(exceptUid)) continue;
    const n = Number(seat);
    if (n > 0) seats.add(n);
  }
  return seats;
}

function firstOpenSeat(extraUsed) {
  const used = new Set(seatedPlayers().map((p) => Number(p.seat)));
  for (const seat of extraUsed || []) used.add(Number(seat));
  const closed = closedSeatSet();
  const start = hostSeatLocked() && !hostIsSeated() ? 2 : 1;
  for (let seat = start; seat <= cfg().capacity; seat += 1) {
    if (!used.has(seat) && !closed.has(seat)) return seat;
  }
  return 0;
}

function assignInviteSeat(room, preferred) {
  return inRoom(room, () => {
    const reserved = reservedSeatSet(room.id);
    const preferredSeat = Number(preferred) || 0;
    const cap = cfg().capacity;
    const used = new Set(seatedPlayers().map((row) => Number(row.seat)));
    for (const seat of reserved) used.add(seat);
    const closed = closedSeatSet(room);
    if (preferredSeat >= 1 && preferredSeat <= cap && !used.has(preferredSeat) && !closed.has(preferredSeat)) {
      return preferredSeat;
    }
    return firstOpenSeat(reserved);
  });
}

function pendingInvitesPayload() {
  const room = currentRoom();
  if (!room) return [];
  const rows = [];
  for (const list of roomInvites.values()) {
    for (const inv of Array.isArray(list) ? list : []) {
      if (!inv || inv.roomId !== room.id || !inv.seat) continue;
      rows.push({ seat: inv.seat, name: inv.targetName || '好友' });
    }
  }
  return rows;
}

function onRoomInviteAnswer(p, msg) {
  const pending = takeRoomInvite(p.uid, msg && msg.inviteId);
  if (!pending) {
    if (msg && msg.accept) send(p.ws, { t: 'toast', text: '这个邀请已经失效' });
    return;
  }
  if (!msg || !msg.accept) {
    const busy = inviteBusyText(msg && msg.busy);
    const timedOut = !!(msg && msg.timeout);
    const text = busy || (timedOut ? `${p.name || '好友'}没有回应房间邀请` : `${p.name || '好友'}拒绝了房间邀请`);
    notifyRoomInviteClosed(pending, p.uid, text, { cooldown: !busy, declined: !busy });
    return;
  }
  const room = rooms.get(pending.roomId);
  if (!room) return send(p.ws, { t: 'toast', text: '房间已经不存在' });
  if (playerSeatedInRoom(room, p.uid)) return send(p.ws, { t: 'toast', text: '你已经在这个房间里' });
  const open = assignInviteSeat(room, pending.seat);
  if (!open) {
    deliverToUid(pending.fromUid, {
      t: 'room-invite-result',
      ok: false,
      targetUid: Number(p.uid),
      text: '房间已满，对方无法进入',
    });
    return send(p.ws, { t: 'toast', text: '房间已满，无法进入' });
  }
  roomInviteSeats.set(inviteSeatKey(room.id, p.uid), open);
  inRoom(room, () => broadcastLobby());
  send(p.ws, {
    t: 'room-invite-join',
    roomId: room.id,
    roomName: room.name || '',
    roomCode: roomCodeOf(room),
  });
}

function onRoomSettings(p, msg) {
  const room = currentRoom();
  if (!room || !room.playerCreated) return send(p.ws, { t: 'toast', text: '这个房间不能修改设置' });
  if (Number(room.hostUid) !== Number(p.uid)) return send(p.ws, { t: 'toast', text: '只有房主可以修改房间设置' });
  if (state.phase !== 'lobby') return send(p.ws, { t: 'toast', text: '对局开始后不能修改房间设置' });
  const change = resolveSettingsRuleChange({
    isHost: Number(room.hostUid) === Number(p.uid),
    requestedKind: String((msg && msg.ruleKind) || room.ruleKind || 'default'),
    requestedId: String((msg && msg.ruleId) || room.ruleSourceId || ''),
    currentKind: room.ruleKind || 'default',
    currentId: room.ruleSourceId || '',
  });
  let built = null;
  let pickedRule = null;
  if (change.change) {
    pickedRule = resolvePlayerRulePick(p.uid, msg && msg.ruleKind, msg && msg.ruleId);
    if (pickedRule.error) return send(p.ws, { t: 'toast', text: pickedRule.error });
    built = builtFromPickedRule(pickedRule, room.fixedMap);
    if (!built) return send(p.ws, { t: 'toast', text: '这套规则不能用' });
  }
  const limitSource = built || { config: { fixedMap: room.fixedMap } };
  const limit = roomCreationPlayerLimit(limitSource);
  const capacity = Math.max(1, Math.min(12, Math.round(Number(msg && msg.capacity) || cfg().capacity)));
  if (limit.limit && capacity > limit.limit) {
    return send(p.ws, { t: 'toast', text: `这套规则最多容纳 ${limit.limit} 人` });
  }
  const highest = seatedPlayers().reduce((max, row) => Math.max(max, Number(row.seat) || 0), 0);
  if (capacity < seatedPlayers().length || capacity < highest) {
    return send(p.ws, { t: 'toast', text: '人数不能少于当前在座玩家' });
  }
  if (built) {
    room.fixed = built.config.fixed;
    room.cityLevels = built.cityLevels;
    room.runtime = built.config.runtime;
    room.ruleId = built.ruleId;
    room.ruleLabel = built.ruleLabel;
    room.ruleKind = pickedRule.kind;
    room.ruleSourceId = pickedRule.kind === 'default' ? '' : pickedRule.ruleId;
  }
  room.fixed.capacity = capacity;
  room.mode = normalizeRoomMode(msg && msg.mode);
  room.closedSeats = normalizeClosedSeats(room.closedSeats, capacity).filter((seat) => seat <= capacity);
  saveRoomsConfig();
  broadcastLobby();
  send(p.ws, { t: 'toast', text: '房间设置已更新' });
}

function markRoomLordRandom(uid) {
  let found = false;
  forEachRoom(() => {
    const live = state.players.get(Number(uid));
    if (!live || live.role !== 'player' || state.phase !== 'lobby') return;
    live.lordId = 0;
    live.lordRandom = true;
    found = true;
    broadcastLobby();
  });
  return found;
}

function lordChangeBlocked(uid) {
  let blocked = false;
  forEachRoom(() => {
    if (blocked) return;
    const player = state.players.get(Number(uid));
    if (!player || player.role !== 'player' || !player.ready) return;
    if (state.phase === 'lobby' || state.phase === 'countdown') blocked = true;
  });
  return blocked;
}

export const wsHandlers = {
  name: onName,
  color: onColor,
  ready: onReady,
  'start-room': onStartRoom,
  'kick-player': onKickPlayer,
  'toggle-seat': onToggleSeat,
  'room-invite': onRoomInvite,
  'room-invite-answer': onRoomInviteAnswer,
  'room-settings': onRoomSettings,
  'leave-round': onLeaveRound,
  stop: onLeaveRound,
  'round-return': onRoundReturn,
  ping: onPing,
  'load-progress': onLoadProgress,
};
export const httpClaims = [
  { method: 'GET', pathname: '/api/rooms' },
  { method: 'GET', pathname: '/api/room-lookup' },
  { method: 'GET', pathname: '/api/player-room-options' },
  { method: 'POST', pathname: '/api/player-rooms' },
  { method: 'POST', pathname: '/api/leave-round' },
  { method: 'GET', pathname: '/api/reconnect' },
];

function handleRoomRoutes(req, res, url) {
  // 大厅选房用：公开的房间列表（不需要登录，只给少量汇总信息）
  if (url.pathname === '/api/room-lookup' && req.method === 'GET') {
    const code = String(url.searchParams.get('code') || '').trim();
    if (!/^\d{5}$/.test(code)) {
      sendJson(res, 400, { ok: false, error: '房间号不正确' });
      return;
    }
    const found = findRoomByCode(code);
    if (!found || found.origin === 'match' || found.origin === 'ranked' || found.origin === 'tutorial') {
      sendJson(res, 404, { ok: false, error: '房间不存在' });
      return;
    }
    sendJson(res, 200, {
      ok: true,
      roomId: found.id,
      roomName: found.name || '',
      roomCode: found.code,
    });
    return;
  }

  if (url.pathname === '/api/rooms') {
    const list = [...rooms.values()]
      .filter((room) => room.listed !== false && room.origin !== 'match' && room.origin !== 'ranked' && room.origin !== 'tutorial')
      .map((room) =>
        inRoom(room, () => ({
          id: room.id,
          name: room.name,
          phase: state.phase,
          round: state.round,
          countdown: state.countdown,
          mode: normalizeRoomMode(room.mode),
          modeName: roomModeName(normalizeRoomMode(room.mode)),
          code: roomCodeOf(room),
          capacity: cfg().capacity,
          closed: closedSeatSet(room).size,
          online: [...state.players.values()].filter((p) => socketOpen(p.ws)).length,
          seated: seatedPlayers().length,
          playerCreated: room.playerCreated === true,
          hostName: room.hostName || '',
          systemHosted: room.systemHosted === true,
        })),
      );
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ rooms: list, generatedAt: Date.now() }));
    return;
  }

  // 玩家创建房间：可选人数 / 模式 / 已保存的游戏规则（规则里固定了地图）
  if (url.pathname === '/api/player-room-options' && req.method === 'GET') {
    const token = url.searchParams.get('token') || '';
    const acc = api.findAccount(token);
    if (!acc) {
      sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
      return;
    }
    const owned = ownedPlayerRoomOf(acc.uid);
    const previewMap = (map) => {
      if (!map) return null;
      const grid = Array.isArray(map.grid) ? map.grid : Array.isArray(map.tiles) ? map.tiles : [];
      const cities = (Array.isArray(map.cities) ? map.cities : []).map((city) => ({
        id: city.id,
        name: city.name || '',
        x: Number(city.x) || 0,
        y: Number(city.y) || 0,
        level: Math.max(1, Math.min(10, Number(city.level) || 1)),
        color: city.color || '',
      }));
      return {
        id: map.id || '',
        name: map.name || '',
        width: Number(map.width) || 0,
        height: Number(map.height) || 0,
        grid,
        cities,
        levelOne: mapLevelOneCount(map),
      };
    };
    const betaAccess = betaAccessOf(acc);
    const matchSettings = getMatchSettings();
    const defaultRuleId = String(matchSettings.playerRoomRuleId || '');
    const defaultRule = playerRoomDefaultRule(ruleSets, defaultRuleId);
    const defaultMapId = String(matchSettings.playerRoomMapId || '');
    const defaultPlayerCount = Math.min(12, Math.max(1, Math.round(Number(matchSettings.playerRoomPlayerCount) || 6)));
    const ruleSources = workshopRuleSources();
    const choices = playerRoomRuleChoices({
      defaultRule,
      uid: acc.uid,
      drafts: ruleSources.drafts,
      favorites: ruleSources.favorites,
      betaAccess,
      betaRules: betaVisibleRuleSets(betaAccess),
    });
    const drafts = typeof api.workshopDrafts === 'function' ? api.workshopDrafts() : [];
    const favorites = typeof api.workshopFavorites === 'function' ? api.workshopFavorites() : [];
    sendJson(res, 200, {
      ok: true,
      betaAccess,
      defaultRuleReady: choices.defaultRuleReady,
      defaultRuleId: '',
      defaultMapId: maps.some((map) => map.id === defaultMapId) ? defaultMapId : '',
      defaultPlayerCount,
      rules: choices.rules,
      maps: {
        official: maps.map((map) => previewMap(map)).filter((map) => map && map.levelOne >= 1),
        mine: drafts.filter((row) => Number(row.ownerUid) === Number(acc.uid)).map((row) => previewMap({ ...row.map, id: row.id, name: row.name })).filter(Boolean),
        favorites: favorites.filter((row) => Number(row.ownerUid) === Number(acc.uid)).map((row) => previewMap({ ...row.map, id: row.id, name: row.name })).filter(Boolean),
      },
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
        const acc = api.findAccount(String(body.token || ''));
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
        const pickedRule = resolvePlayerRulePick(acc.uid, body.ruleKind, body.ruleId);
        if (pickedRule.error) {
          sendJson(res, 400, { ok: false, error: pickedRule.error });
          return;
        }
        const picked = resolvePlayerRoomMap({
          uid: acc.uid,
          kind: String(body.mapKind || ''),
          id: String(body.mapId || ''),
          officialMaps: maps,
          drafts: typeof api.workshopDrafts === 'function' ? api.workshopDrafts() : [],
          favorites: typeof api.workshopFavorites === 'function' ? api.workshopFavorites() : [],
        });
        if (picked.error) {
          sendJson(res, 400, { ok: false, error: picked.error });
          return;
        }
        const built = builtFromPickedRule(pickedRule, picked.map);
        if (!built) {
          sendJson(res, 400, { ok: false, error: '该游戏规则不存在，无法创建房间' });
          return;
        }
        const capacity = Math.max(1, Math.min(12, Math.round(Number(body.capacity) || 6)));
        const playerLimit = roomCreationPlayerLimit(built);
        if (capacity > playerLimit.limit) {
          sendJson(res, 400, {
            ok: false,
            error: `所选地图只有 ${playerLimit.cityLimit} 座 1 级城可分配，最多容纳 ${playerLimit.limit} 人，请降低人数或换一张地图`,
          });
          return;
        }
        // 玩家创建房间固定争霸模式，弹窗不再提供模式选择
        const mode = 'hegemony';
        const baseName = String(acc.name || '玩家').trim().slice(0, 9) || '玩家';
        const roomName = `${baseName}的房间`.slice(0, 12);
        // 人数是房主本次的选择，模式固定争霸；其余参数（地图、城池等级、经济、计谋、建筑）沿用规则快照
        built.config.fixed.capacity = capacity;
        built.config.fixed.roomName = roomName;
        const room = addRoom(roomName, {
          fixed: built.config.fixed,
          fixedMap: built.config.fixedMap,
          cityLevels: built.cityLevels,
          runtime: built.config.runtime,
          ruleId: built.ruleId,
          ruleLabel: built.ruleLabel,
          ruleKind: pickedRule.kind,
          ruleSourceId: pickedRule.kind === 'default' ? '' : pickedRule.ruleId,
          mode,
          listed: true,
          playerCreated: true,
          hostUid: acc.uid,
          hostName: acc.name,
          dissolveAfterRound: false,
        });
        room.name = roomName;
        saveRoomsConfig();
        api.writeRoomSchemeProfile(room);
        console.log(
          `[大厅] ${acc.name} 创建房间 ${room.name}（${room.id}）：${built.ruleLabel} + ${built.mapLabel}，${capacity} 人，${roomModeName(mode)}`,
        );
        sendJson(res, 200, {
          ok: true,
          roomId: room.id,
          roomName: room.name,
          roomCode: room.code,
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

  // 断线重连弹窗的「退出本局」：不必先连进房间。退出后不再保留席位。
  if (url.pathname === '/api/leave-round' && req.method === 'POST') {
    readJsonBody(req, 64 * 1024)
      .then((body) => {
        const acc = api.findAccount(String((body && body.token) || ''));
        if (!acc) {
          sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
          return;
        }
        const result = abandonReconnectSeat(acc.uid) || releaseLobbySeat(acc.uid);
        if (!result) {
          sendJson(res, 409, { ok: false, error: '没有可退出的对局' });
          return;
        }
        sendJson(res, 200, result);
      })
      .catch(() => {
        sendJson(res, 400, { ok: false, error: '退出本局失败' });
      });
    return;
  }

  // 登录后先判定是不是断线重连：账号还有掉线未归的对局就返回对应房间，否则 reconnect 为 null
  if (url.pathname === '/api/reconnect') {
    const token = url.searchParams.get('token') || '';
    const acc = api.findAccount(token);
    if (!acc) {
      sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
      return;
    }
    sendJson(res, 200, { ok: true, reconnect: reconnectInfoOf(acc.uid) });
    return;
  }
}

export function handleHttp(req, res, url) {
  const path = url.pathname;
  const claimed = path === '/api/rooms'
    || (path === '/api/room-lookup' && req.method === 'GET')
    || (path === '/api/player-room-options' && req.method === 'GET')
    || (path === '/api/player-rooms' && req.method === 'POST')
    || (path === '/api/leave-round' && req.method === 'POST')
    || path === '/api/reconnect';
  if (!claimed) return false;
  handleRoomRoutes(req, res, url);
  return true;
}
