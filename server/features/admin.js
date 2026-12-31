import {
  api, state, send, broadcast, inRoom, forEachRoom, currentRoom, currentRoomId,
  rooms, roomDrafts, ruleSets, sessions, sendJson, readJsonBody, roomContext, gate, publishBinding,
} from '../runtime.js';
import { tutorialRuleError } from '../tutorialRules.js';
import { presetError } from '../matchmakingTable.js';
import { emptyRank, normalizeRankRewardSchemes, normalizeRankSettingSchemes, publicRank, setRankPromotion } from '../rankTable.js';
import { catalogPortrait, clampAdminAmount, generalRows, missingPortraits, pickPlayers } from '../playerAdmin.js';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { DECOR_LIST, createdLevelNumbers, ensureLevelMarkers, normalizeDecorGrid } from '../../client/js/decor.js';
import { TERRAIN_LIST, terrainReplaceTargets } from '../../client/js/terrain.js';
import { normalizeCellAttrGrid } from '../../client/js/cellAttrs.js';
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
  loadHallMall,
  saveHallMall,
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
  saveMatchSettings,
  setTutorialRuleId,
  getRoomIdleMinutes,
  saveRoomIdleMinutes,
  loadNpcs as dbLoadNpcs,
  saveNpcs as dbSaveNpcs,
  saveLords as dbSaveLords,
  saveLordSkills as dbSaveLordSkills,
  loadBehaviorNames as dbLoadBehaviorNames,
  saveBehaviorNames as dbSaveBehaviorNames,
  loadSkillIdSeq as dbLoadSkillIdSeq,
  saveSkillIdSeq as dbSaveSkillIdSeq,
  saveDrawRates as dbSaveDrawRates,
  saveBotConfig as dbSaveBotConfig,
  saveStarterGeneralId as dbSaveStarterGeneralId,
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
  loadFunloomSettings,
  saveFunloomSettings,
  loadOAuthProvider,
  saveOAuthProvider,
  revokeAdminSession,
  loadGeneralRecord,
  getPlayerRank,
  grantOwnedGeneral,
  grantOwnedGenerals,
  revokeOwnedGeneral,
  setOwnedTokenCount,
  deletePlayerRecords,
} from '../db/index.js';
import { factionRootFrom, hegemonyWinnerFromOwners } from '../hegemony.js';
import { attackFrontTouches, citiesTouch, fieldActionAllowed } from '../attackTarget.js';
import { defaultNpcCatalog, adoptPortraitCatalog, normalizeNpcCatalog, publicNpc, portraitOf, portraitChoices, assignChildPortrait, NPC_DRAW_COUNT, NPC_OWN_MAX, unpackNpcStore, packNpcStore, rollOffspring, clampProgressDays, clampBreedLimit, clampActionCost, emptyActionCost, DEFAULT_BREED_DAYS, DEFAULT_GROWTH_DAYS, DEFAULT_BREED_LIMIT } from '../npc.js';
import { acceptIncomingSkillIds, boundSkillConflicts, defaultLordCatalog, defaultLordSkillCatalog, lordPortraitChoices, lordSkillIconUrl, normalizeLordCatalog, normalizeLordSkillCatalog, readSkillIdSeq, skillIdSeqFromSkills } from '../lords.js';
import { savePortraitUpload } from '../portraitAssets.js';
import {
  listMapBackgrounds,
  normalizeBackgroundMode,
  saveSharedBackground,
  sharedBackgroundUrl,
} from '../mapBackground.js';
import { behaviorSchemas, normalizeBehaviorNames, readBehaviorNames } from '../lord-skill-behaviors.js';
import { defaultDrawRates, normalizeDrawRates } from '../drawRates.js';
import { defaultBotConfig, normalizeBotConfig } from '../botConfig.js';
import { botFactChoices, defaultBotSchemes, normalizeBotSchemeStore } from '../botScheme.js';
import { botPhaseOneActionTable } from '../botActions.js';
import { GENERALS, generalById, publicGeneral } from '../generalsTable.js';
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
  normalizeShop,
  DEFENSE_LEVEL_CAP,
  rebelPriceLevelCost,
  rebelPriceUpgradeCost,
} from '../config-defaults.js';
import { buildingProduction, cityOutputAfterDecay, scaleCountByFactor, withCityDailyFloor } from '../production.js';

function applyAdminConfig() {
  const template = api.config;
  template.applied = normalizeConfig(template.draft, template.applied);
  template.draft = api.cloneConfig(template.applied);

  api.saveConfig();
  api.writeSchemeProfile();

  // 模板只影响「以后创建的房间」；已有房间的规则/地图在创建时已固定，不重置、不回大厅
  console.log(
    `[后台] 保存房间模板（已有房间 ${rooms.size} 个不变） 座位=${template.applied.capacity} 倒计时=${template.applied.countdownSeconds} 单局=${template.applied.roundSeconds} 资源=${template.applied.startMoney}/${template.applied.startFood}/${template.applied.startTroops}/${template.applied.startHonor}`,
  );
}

function adminAnalytics() {
  const roundPlayers = api.roundPlayerList().sort((a, b) => (a.seat || 0) - (b.seat || 0));
  const resourceTotals = { money: 0, food: 0, troops: 0, honor: 0 };
  const dailyTotals = { money: 0, food: 0, troops: 0, stratagem: 0 };
  const buildingCounts = new Map(
    api.roomBuildings().map((b) => [b.id, { id: b.id, name: b.name, enabled: b.enabled, completed: 0, pending: 0 }]),
  );

  const players = roundPlayers.map((p) => {
    const resources = { ...api.resourcesOf(p) };
    const daily = p.dailyOutput || api.dailyProductionOf(p);
    const city = api.playerCity(p);
    const completed = api.buildingsOf(p);
    const pending = api.pendingBuildingsOf(p);

    for (const kind of RESOURCE_KINDS) {
      resourceTotals[kind.key] += Number(resources[kind.key]) || 0;
      dailyTotals[kind.key] += Number(daily[kind.key]) || 0;
    }
    dailyTotals.stratagem += Number(daily.stratagem) || 0;

    for (const entry of completed) {
      const id = api.buildingIdOf(entry);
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

function adminMapBrief(map) {
  if (!map) return null;
  const grid = Array.isArray(map.grid) ? map.grid : [];
  const first = grid[0];
  const cities = Array.isArray(map.cities) ? map.cities : [];
  return {
    id: map.id || '',
    name: map.name || '',
    width: map.width || 0,
    height: map.height || 0,
    gridRows: grid.length,
    gridCols: first == null ? 0 : (typeof first === 'string' ? first.length : (Array.isArray(first) ? first.length : 0)),
    cities: cities.map((city) => ({
      id: city && city.id,
      name: city && city.name,
      x: city && city.x,
      y: city && city.y,
      color: city && city.color,
    })),
  };
}

function adminState(roomId = '') {
  const room = rooms.get(String(roomId || '')) || rooms.values().next().value || null;

  const build = () => {
    // 固定配置取当前房间快照；模板草稿单独返回，用于「新建房间」模板编辑
    const fixed = { ...api.cfg() };
    const template = api.config;
    const draft = { ...template.draft };
    const dirty = Object.keys(template.applied).some((k) => template.applied[k] !== draft[k]);
    const runtime = room
      ? { scheme: room.runtime.scheme, shop: api.roomShop(room), buildings: api.roomBuildings(room) }
      : { scheme: template.applied.scheme, shop: api.publicShop(), buildings: api.roomBuildings() };
    const summary = room ? api.roomSummary(room) : null;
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
          applied: { ...api.config.applied },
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
            map: adminMapBrief(room.fixedMap),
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
      maps: api.maps.map((m) => ({
        id: m.id,
        name: m.name,
        width: m.width,
        height: m.height,
        updatedAt: m.updatedAt,
        levelOne: typeof api.mapLevelOneCount === 'function' ? api.mapLevelOneCount(m) : 0,
      })),
      buildings: runtime.buildings.map((b) => ({ ...b })),
      buildingDefaults: DEFAULT_BUILDINGS.map((b) => ({ ...b })),
      resources: RESOURCE_KINDS,
      produceKinds: PRODUCE_KINDS,
      shogunateSkills,
      room: summary,
      // 房间列表：后台「房间管理」卡片、大厅选房都用它
      rooms: [...rooms.values()].map((r) => inRoom(r, () => api.roomSummary(r))),
      // 已保存到后台、尚未创建房间的新房间；客户端完全不可见
      roomDrafts: roomDrafts.map((draft) => api.roomDraftRow(draft)),
      matchSettings: getMatchSettings(),
      roomIdleMinutes: getRoomIdleMinutes(),
      // 已保存的游戏规则：创建新房间时选择规则 + 地图，不再复制已有房间
      ruleSets: ruleSets.map((ruleSet) => api.ruleSetRow(ruleSet)),
      // 统计分析：当前选中房间的对局账本汇总，随后台 2 秒轮询一起下发
      analytics: room ? adminAnalytics() : null,
      // 地图格子编码：城下标用双位十六进制（00-ff），空地 ".."
      tileChars: { encoding: 'hex2', empty: api.EMPTY_CODE, maxCities: api.MAX_CITIES },
      // 元宝订单：概览 + 最近 50 条（后台「元宝管理」每页 10 条翻页用）
      orders: {
        stats: rechargeOrderStats(),
        list: loadRechargeOrders(50),
      },
      // 商店配置：后台「商店管理」编辑这一份，保存后写入所有房间
      shop: api.shopForAdmin(),
      shopKinds: SHOP_PRODUCT_KINDS,
      shopPayKinds: SHOP_PAY_KINDS,
    };
  };

  return room ? inRoom(room, build) : build();
}

function findMap(id) {
  return api.maps.find((m) => m.id === String(id || ''));
}

// 地图文件里的原编号。空字符串表示旧文件没有编号；null 表示编号不合法。
export function importedMapId(raw) {
  const id = String(raw ?? '').trim();
  if (!id) return '';
  return /^map-[a-z0-9]{1,40}$/.test(id) ? id : null;
}

const MAP_ASSET_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client/assets/map');

function replaceMapAsset(kind, file, dataUrl, code) {
  const list = kind === 'terrain' ? TERRAIN_LIST : kind === 'decor' ? DECOR_LIST : null;
  if (!list) return { error: '素材类型不正确' };
  const item = kind === 'terrain'
    ? list.find((row) => row.code === String(code || '').charAt(0))
    : list.find((row) => row.file === file);
  const targets = kind === 'terrain'
    ? terrainReplaceTargets(item && item.code)
    : item && /^[A-Za-z0-9._-]+\.png$/.test(item.file) ? [`decor/${item.file}`] : [];
  if (!item || !targets.length) return { error: '素材不存在' };
  const match = String(dataUrl || '').match(/^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) return { error: '请上传 PNG 图片' };
  const buf = Buffer.from(match[1].replace(/\s/g, ''), 'base64');
  if (!buf.length || buf.length > 2 * 1024 * 1024) return { error: '图片需小于 2MB' };
  if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) {
    return { error: '请上传 PNG 图片' };
  }
  const root = path.resolve(MAP_ASSET_DIR);
  const dests = targets.map((rel) => path.resolve(root, rel));
  if (dests.some((dest) => dest !== root && !dest.startsWith(root + path.sep))) {
    return { error: '素材路径不正确' };
  }
  for (const dest of dests) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buf);
  }
  return { ok: true, kind, file: targets[0], code: item.code, name: item.name };
}

const HIDDEN_ASSETS_FILE = path.join(DATA_DIR, 'hidden-map-assets.json');

function loadHiddenMapAssets() {
  try {
    const raw = JSON.parse(fs.readFileSync(HIDDEN_ASSETS_FILE, 'utf8'));
    const terrain = Array.isArray(raw.terrain) ? raw.terrain.map((code) => String(code)) : [];
    const decor = Array.isArray(raw.decor) ? raw.decor.map((code) => String(code)) : [];
    return { terrain, decor };
  } catch {
    return { terrain: [], decor: [] };
  }
}

function hideMapAsset(kind, code) {
  const hidden = loadHiddenMapAssets();
  if (kind === 'terrain') {
    const tile = TERRAIN_LIST.find((row) => row.code === String(code || '').charAt(0));
    if (!tile) return { error: '素材不存在' };
    if (!hidden.terrain.includes(tile.code)) hidden.terrain.push(tile.code);
    fs.writeFileSync(HIDDEN_ASSETS_FILE, JSON.stringify(hidden));
    return { ok: true, name: tile.name, ...hidden };
  }
  if (kind === 'decor') {
    const item = DECOR_LIST.find((row) => row.code === String(code || ''));
    if (!item) return { error: '素材不存在' };
    if (!hidden.decor.includes(item.code)) hidden.decor.push(item.code);
    fs.writeFileSync(HIDDEN_ASSETS_FILE, JSON.stringify(hidden));
    return { ok: true, name: item.name, ...hidden };
  }
  return { error: '素材类型不正确' };
}

function commitMapBody(map, body) {
  const width = clampInt(body.width, api.MIN_MAP_SIDE, api.MAX_MAP_SIDE, map.width);
  const height = clampInt(body.height, api.MIN_MAP_SIDE, api.MAX_MAP_SIDE, map.height);
  const grid = api.normalizeGrid(body.grid, width, height);
  const rawCities = body.cities === undefined ? map.cities : body.cities;
  const normalized = api.normalizeCities(rawCities, width, height, grid);
  const missing = normalized.cities.filter((c) => c.x === null || c.y === null);
  if (missing.length) {
    return { error: `${missing.map((c) => `「${c.name}」`).join('、')} 还没有设置核心点，不能保存` };
  }
  map.name = api.sanitizeMapName(body.name, map.name);
  map.width = width;
  map.height = height;
  map.grid = normalized.grid;
  map.terrain = api.normalizeTerrainGrid(
    body.terrain === undefined ? map.terrain : body.terrain,
    width,
    height,
  );
  map.wildTerrain = api.normalizeWildTerrain(
    body.wildTerrain === undefined ? map.wildTerrain : body.wildTerrain,
  );
  if (body.background !== undefined || body.backgroundMode !== undefined) {
    const requested = body.background === undefined ? map.background : body.background;
    map.background = sharedBackgroundUrl(requested);
    map.backgroundMode = normalizeBackgroundMode(
      body.backgroundMode === undefined ? map.backgroundMode : body.backgroundMode,
    );
  }
  map.decor = normalizeDecorGrid(
    body.decor === undefined ? map.decor : body.decor,
    width,
    height,
  );
  map.cellAttrs = normalizeCellAttrGrid(
    body.cellAttrs === undefined ? map.cellAttrs : body.cellAttrs,
    width,
    height,
  );
  map.levelMarkers = ensureLevelMarkers(
    body.levelMarkers === undefined ? map.levelMarkers : body.levelMarkers,
    normalized.cities,
  );
  const allowedLevels = createdLevelNumbers(map.levelMarkers);
  const allowedSet = new Set(allowedLevels);
  for (const city of normalized.cities) {
    const level = clampInt(city.level, 1, 10, allowedLevels[0]);
    city.level = allowedSet.has(level) ? level : allowedLevels[0];
  }
  map.cities = normalized.cities;
  map.levels = allowedLevels.map((level) => ({ level }));
  map.updatedAt = Date.now();
  return { map };
}

function botAdminPayload() {
  const schemes = Array.isArray(api.botSchemes) && api.botSchemes.length ? api.botSchemes : defaultBotSchemes();
  const weights = api.botWeights && typeof api.botWeights === 'object' ? api.botWeights : defaultBotConfig();
  const roster = Array.isArray(api.botRoster) ? api.botRoster : [];
  return {
    schemes,
    commands: typeof api.botCommandCatalog === 'function' ? api.botCommandCatalog() : [],
    facts: botFactChoices(),
    weights,
    roster,
    actionTable: botPhaseOneActionTable(),
    logEnabled: typeof api.botLogEnabled === 'function' ? api.botLogEnabled() : true,
    logBytes: typeof api.botLogUsage === 'function' ? Math.max(0, Math.floor(Number(api.botLogUsage().bytes) || 0)) : 0,
  };
}

function npcAdminPayload() {
  return {
    npcs: api.npcCatalog,
    portraits: portraitChoices(),
    lords: api.lordCatalog,
    skills: api.lordSkillCatalog,
  };
}

function lordAdminPayload() {
  return {
    lords: api.lordCatalog,
    portraits: lordPortraitChoices(),
    skills: api.lordSkillCatalog,
    skillIdSeq: readSkillIdSeq(dbLoadSkillIdSeq()),
  };
}

function behaviorNameMap() {
  return readBehaviorNames(dbLoadBehaviorNames());
}

function skillAdminPayload() {
  const behaviorNames = behaviorNameMap();
  return {
    skills: (api.lordSkillCatalog || []).map((row) => ({
      ...row,
      iconUrl: lordSkillIconUrl(row.icon),
    })),
    portraits: lordPortraitChoices(),
    lords: api.lordCatalog,
    behaviors: behaviorSchemas(behaviorNames),
    behaviorNames,
    skillIdSeq: readSkillIdSeq(dbLoadSkillIdSeq()),
  };
}

function resetLordsAndSkills() {
  api.lordSkillCatalog = defaultLordSkillCatalog();
  api.lordCatalog = defaultLordCatalog();
  dbSaveLordSkills(api.lordSkillCatalog);
  dbSaveLords(api.lordCatalog);
  dbSaveBehaviorNames({});
  dbSaveSkillIdSeq(skillIdSeqFromSkills(api.lordSkillCatalog));
}

function broadcastNpcRules() {
  for (const room of rooms.values()) {
    inRoom(room, () => {
      if (state.phase !== 'playing' && state.phase !== 'result') return;
      const portraits = new Map((api.npcCatalog || []).map((npc) => [npc.id, portraitOf(npc)]));
      state.npcCards = (state.npcCards || []).map((card) => {
        if (!card) return card;
        const portrait = portraits.has(card.id) ? portraits.get(card.id) : card.portrait;
        if (portrait === card.portrait) return card;
        return { ...card, portrait };
      });
      if (state.phase === 'playing') api.broadcastNpcState();
    });
  }
}

function adminTokenFrom(req) {
  const header = String(req.headers.authorization || '');
  if (/^Bearer\s+/i.test(header)) return header.replace(/^Bearer\s+/i, '').trim();
  const extra = req.headers['x-admin-token'];
  return extra ? String(extra).trim() : '';
}

const ADMIN_LOGIN_MAX_FAILS = 3;

const ADMIN_LOGIN_LOCK_MS = 60 * 60 * 1000;

const adminLoginFails = new Map();

function adminLoginBlock(ip) {
  const row = adminLoginFails.get(ip);
  if (!row || !row.lockedUntil) return '';
  const now = Date.now();
  if (row.lockedUntil <= now) {
    adminLoginFails.delete(ip);
    return '';
  }
  const minutes = Math.max(1, Math.ceil((row.lockedUntil - now) / 60000));
  return `密码错误次数过多，该 IP 1 小时内禁止登录（约 ${minutes} 分钟后可再试）`;
}

function noteAdminLoginFail(ip) {
  const now = Date.now();
  const row = adminLoginFails.get(ip) || { count: 0, lockedUntil: 0 };
  row.count += 1;
  if (row.count > ADMIN_LOGIN_MAX_FAILS) {
    row.lockedUntil = now + ADMIN_LOGIN_LOCK_MS;
    console.log(`[后台] IP ${ip || '未知'} 密码错误超过 ${ADMIN_LOGIN_MAX_FAILS} 次，锁定 1 小时`);
  }
  adminLoginFails.set(ip, row);
  return row;
}

function applyCatalogLordNames(rates) {
  const byPortrait = new Map();
  for (const lord of api.lordCatalog || []) {
    if (lord && lord.portrait && lord.name && !byPortrait.has(lord.portrait)) byPortrait.set(lord.portrait, lord.name);
  }
  const starPools = rates.starPools || {};
  for (const key of ['star5', 'star4', 'star3']) {
    for (const prize of starPools[key] || []) {
      if (!prize || (prize.type !== 'general' && prize.type !== 'token')) continue;
      const name = byPortrait.get(prize.targetId);
      if (name) prize.targetName = name;
    }
  }
  return rates;
}

function starterGeneralPayload() {
  return {
    id: api.starterGeneralId || '',
    generals: GENERALS.map((row) => {
      const pub = publicGeneral(row);
      return { id: pub.id, name: pub.name, rarityLabel: pub.rarityLabel };
    }),
  };
}

const EDIT_LOCK_MS = 45000;
const MAP_EDIT_UNSAVED_MS = 60 * 60 * 1000;
const RULE_EDIT_KICK_MS = 20000;
const editLocks = new Map();
let ruleEditorsClosedUntil = 0;

export { MAP_EDIT_UNSAVED_MS };

/** 同一人连续占用地图时，since 从进入或上次保存起算；心跳只刷新 at。超过 1 小时未保存则这次占用作废。 */
export function mapEditLockDecision(current, username, now, unsavedMs = MAP_EDIT_UNSAVED_MS) {
  const same = !!(current && current.username === username);
  const since = same ? (Number(current.since) || Number(current.at) || now) : now;
  if (same && now - since > unsavedMs) return { expired: true, since };
  return { expired: false, since };
}

function sweepEditLocks(now = Date.now()) {
  for (const [key, lock] of editLocks) {
    if (!lock || now - lock.at > EDIT_LOCK_MS) editLocks.delete(key);
  }
}

/** 强制结束所有游戏规则编辑。窗口内的占用心跳会收到 edit-lock，打开着的编辑页会退回列表。 */
export function closeRuleEditors(now = Date.now(), ms = RULE_EDIT_KICK_MS) {
  const holders = [];
  for (const [key, lock] of editLocks) {
    if (!key.startsWith('rule:') || !lock) continue;
    holders.push({ id: key.slice('rule:'.length), username: lock.username || '' });
    editLocks.delete(key);
  }
  ruleEditorsClosedUntil = now + ms;
  return { until: ruleEditorsClosedUntil, holders };
}

export function ruleEditClosed(now = Date.now(), until = ruleEditorsClosedUntil) {
  if (Number(until) > now) {
    return {
      ok: false,
      status: 409,
      code: 'edit-lock',
      error: '游戏规则编辑已被强制结束，未保存的修改已放弃，请重新进入',
    };
  }
  return { ok: true };
}

function editLockText(kind, name, holder) {
  const title = kind === 'map' ? '地图' : '游戏规则';
  return `${title}「${name || '未命名'}」正在由 ${holder} 编辑`;
}

function editLockConflict(kind, id, username, name) {
  sweepEditLocks();
  const current = editLocks.get(`${kind}:${id}`);
  if (current && current.username !== username) {
    return { ok: false, status: 409, code: 'edit-lock', error: editLockText(kind, name, current.username) };
  }
  return { ok: true };
}

function holdEditLock(kind, id, username, name) {
  if (kind === 'rule') {
    const closed = ruleEditClosed();
    if (!closed.ok) return closed;
  }
  const conflict = editLockConflict(kind, id, username, name);
  if (!conflict.ok) return conflict;
  const key = `${kind}:${id}`;
  const now = Date.now();
  if (kind === 'map') {
    const decision = mapEditLockDecision(editLocks.get(key), username, now);
    if (decision.expired) {
      editLocks.delete(key);
      console.log(`[后台] ${username} 编辑地图「${name || '未命名'}」超过 1 小时未保存，已退出`);
      return {
        ok: false,
        status: 409,
        code: 'edit-expired',
        error: `地图「${name || '未命名'}」已超过 1 小时未保存，未保存的修改已放弃，已退出编辑`,
      };
    }
    editLocks.set(key, { username, at: now, since: decision.since });
    return { ok: true };
  }
  editLocks.set(key, { username, at: now });
  return { ok: true };
}

function markMapEditSaved(id, username) {
  const current = editLocks.get(`map:${id}`);
  if (!current || current.username !== username) return;
  const now = Date.now();
  current.at = now;
  current.since = now;
}

function releaseEditLock(kind, id, username) {
  const key = `${kind}:${id}`;
  const current = editLocks.get(key);
  if (current && (!username || current.username === username)) editLocks.delete(key);
}

function releaseEditLocksFor(username) {
  for (const [key, lock] of editLocks) {
    if (lock && lock.username === username) editLocks.delete(key);
  }
}

function rejectEditLock(res, result) {
  return sendJson(res, result.status || 409, { error: result.error, code: result.code || 'edit-lock' });
}

const ADMIN_PREMIUM_MAX = 1000000000;
const ADMIN_TOKEN_MAX = 9999;

function playerRoomName(uid) {
  const id = Number(uid);
  for (const room of rooms.values()) {
    const live = room && room.state && room.state.players && room.state.players.get(id);
    if (live && live.ws && live.ws.readyState === 1) return room.name || room.id || '';
  }
  return '';
}

function playerSummary(user) {
  return {
    uid: Number(user.uid),
    id: user.id || '',
    username: user.username || '',
    name: user.name || '',
    premium: api.premiumOfUser(user),
    lastSeen: Number(user.lastSeen) || 0,
    roomName: playerRoomName(user.uid),
    tutorialDone: user.tutorialDone === true,
  };
}

function playerDossier(user) {
  const rank = publicRank(getPlayerRank(user.uid) || emptyRank());
  return {
    ...playerSummary(user),
    starDisks: api.starDisksOfUser(user),
    lastIp: user.lastIp || '',
    rankLine: rank.line,
    loginBanned: !!user.loginBanned,
    chatBanned: !!user.chatBanned,
    tutorialDone: user.tutorialDone === true,
    betaAccess: user.betaAccess === true,
    generals: generalRows(api.lordCatalog, loadGeneralRecord(user.uid)),
  };
}

function dropBannedSessions(uid) {
  if (typeof api.eachOnlineClient !== 'function') return;
  const seen = new Set();
  api.eachOnlineClient((client) => {
    if (Number(client.uid) !== Number(uid) || !client.ws || seen.has(client.ws)) return;
    seen.add(client.ws);
    try {
      send(client.ws, { t: 'toast', text: '该账号已被禁止登录' });
      client.ws.close(4000, 'login-banned');
    } catch {
      /* 连接已经断开 */
    }
  });
}

function playerByUid(uid) {
  const hit = typeof api.findUserByUid === 'function' ? api.findUserByUid(uid) : null;
  return hit && hit.user ? hit.user : null;
}

async function handleAdminApi(req, res, url) {
  const p = url.pathname.replace(/^\/api\/admin/, '') || '/';
  const method = req.method || 'GET';

  try {
    if (method === 'POST' && p === '/login') {
      const body = await readJsonBody(req, 8 * 1024);
      const username = String(body.username || '').trim();
      const password = String(body.password ?? '');
      const ip = api.normalizeIp(req);
      const builtinAdmin = username.toLowerCase() === 'admin';
      if (builtinAdmin) {
        const allowIp = adminAllowIp();
        if (allowIp && allowIp !== ip) {
          return sendJson(res, 403, { error: 'admin 账号只能从已绑定的 IP 登录', code: 'admin-ip' });
        }
      } else {
        const blocked = adminLoginBlock(ip);
        if (blocked) return sendJson(res, 429, { error: blocked });
      }
      const admin = verifyAdminLogin(username, password);
      if (!admin) {
        if (!builtinAdmin) {
          const row = noteAdminLoginFail(ip);
          if (row.lockedUntil > Date.now()) {
            return sendJson(res, 429, { error: '密码错误次数过多，该 IP 1 小时内禁止登录' });
          }
        }
        return sendJson(res, 401, { error: '账号或密码不正确' });
      }
      if (admin.username === 'admin') {
        const allowIp = adminAllowIp();
        if (allowIp && allowIp !== ip) {
          return sendJson(res, 403, { error: 'admin 账号只能从已绑定的 IP 登录', code: 'admin-ip' });
        }
        if (!allowIp) {
          bindAdminAllowIp(ip);
          console.log(`[后台] admin 账号已绑定 IP ${ip}`);
        }
      } else {
        adminLoginFails.delete(ip);
      }
      const token = createAdminSession(admin.username);
      console.log(`[后台] ${admin.username} 登录`);
      return sendJson(res, 200, { ok: true, token, username: admin.username });
    }

    const token = adminTokenFrom(req);
    const session = token ? adminFromSession(token) : null;
    if (!session) return sendJson(res, 401, { error: '请先登录管理后台' });
    const adminUser = session.username;
    if (adminUser === 'admin') {
      const ip = api.normalizeIp(req);
      const allowIp = adminAllowIp();
      if (!allowIp) {
        bindAdminAllowIp(ip);
        console.log(`[后台] admin 账号已绑定 IP ${ip}`);
      } else if (allowIp !== ip) {
        return sendJson(res, 403, { error: 'admin 账号只能从已绑定的 IP 使用', code: 'admin-ip' });
      }
    }

    if (method === 'GET' && p === '/me') {
      return sendJson(res, 200, { ok: true, username: adminUser });
    }

    if (method === 'GET' && p === '/workshop-rules') {
      const drafts = typeof api.workshopRuleDrafts === 'function' ? api.workshopRuleDrafts() : [];
      return sendJson(res, 200, {
        ok: true,
        rules: drafts.map((row) => {
          const hit = typeof api.findUserByUid === 'function' ? api.findUserByUid(row.ownerUid) : null;
          return {
            id: row.id,
            ownerUid: row.ownerUid,
            authorName: hit && hit.user && hit.user.name ? String(hit.user.name) : '',
            name: row.name,
            listed: row.listed === true,
            latestVersion: Number(row.latestVersion) || 0,
            updatedAt: Number(row.updatedAt) || 0,
          };
        }),
      });
    }

    const workshopRuleOne = p.match(/^\/workshop-rules\/([^/]+)$/);
    if (method === 'GET' && workshopRuleOne) {
      const drafts = typeof api.workshopRuleDrafts === 'function' ? api.workshopRuleDrafts() : [];
      const draft = drafts.find((row) => String(row.id) === decodeURIComponent(workshopRuleOne[1]));
      if (!draft) return sendJson(res, 404, { error: '规则不存在' });
      return sendJson(res, 200, { ok: true, rule: draft });
    }

    if (p === '/version' && (method === 'GET' || method === 'PUT')) {
      if (method === 'GET') return sendJson(res, 200, { version: api.clientVersion() });
      const saved = await api.saveVersionBody(req);
      if (saved.error) return sendJson(res, 400, { error: saved.error });
      console.log(`[后台] ${adminUser} 把登录页版本号改为 ${saved.version}`);
      return sendJson(res, 200, { ok: true, version: saved.version });
    }

    if (p === '/oauth/funloom' && (method === 'GET' || method === 'PUT')) {
      if (method === 'GET') {
        const stored = loadFunloomSettings();
        return sendJson(res, 200, {
          ok: true,
          appId: stored.appId,
          apiBaseUrl: stored.apiBaseUrl,
          frontendBaseUrl: stored.frontendBaseUrl,
          appSecret: stored.appSecret,
          secretSet: !!stored.appSecret,
          enabled: !!stored.enabled,
          configured: !!(stored.appId && stored.appSecret && stored.apiBaseUrl && stored.frontendBaseUrl),
        });
      }
      const body = await readJsonBody(req, 16 * 1024);
      const appId = String(body.appId || '').trim();
      const apiBaseUrl = String(body.apiBaseUrl || '').trim();
      const frontendBaseUrl = String(body.frontendBaseUrl || '').trim();
      const appSecret = String(body.appSecret || '').trim();
      if (!appId || appId.length > 80) return sendJson(res, 400, { error: '请填写应用 ID' });
      if (!/^https?:\/\//i.test(apiBaseUrl)) return sendJson(res, 400, { error: '接口地址需要以 http:// 或 https:// 开头' });
      if (!/^https?:\/\//i.test(frontendBaseUrl)) return sendJson(res, 400, { error: '授权页地址需要以 http:// 或 https:// 开头' });
      if (appSecret.length > 200) return sendJson(res, 400, { error: '应用密钥过长' });
      if (!appSecret && !loadFunloomSettings().appSecret) return sendJson(res, 400, { error: '请填写应用密钥' });
      const saved = saveFunloomSettings({
        appId,
        apiBaseUrl,
        frontendBaseUrl,
        appSecret,
        enabled: !!body.enabled,
      });
      const stored = loadFunloomSettings();
      console.log(`[后台] ${adminUser} 更新了 Funloom 登录配置`);
      return sendJson(res, 200, {
        ok: true,
        appId: saved.appId,
        apiBaseUrl: saved.apiBaseUrl,
        frontendBaseUrl: saved.frontendBaseUrl,
        appSecret: stored.appSecret,
        secretSet: !!stored.appSecret,
        enabled: !!stored.enabled,
        configured: !!(stored.appId && stored.appSecret && stored.apiBaseUrl && stored.frontendBaseUrl),
      });
    }

    const oauthProvider = p.match(/^\/oauth\/(google|wechat|douyin)$/);
    if (oauthProvider && (method === 'GET' || method === 'PUT')) {
      const provider = oauthProvider[1];
      const label = provider === 'google' ? 'Google' : provider === 'wechat' ? '微信' : '抖音';
      if (method === 'GET') {
        const stored = loadOAuthProvider(provider);
        return sendJson(res, 200, {
          ok: true,
          ...stored,
          configured: !!(stored.clientId && stored.clientSecret),
        });
      }
      const body = await readJsonBody(req, 16 * 1024);
      const clientId = String(body.clientId || '').trim();
      const clientSecret = String(body.clientSecret || '').trim();
      const redirectUri = String(body.redirectUri || '').trim();
      if (clientId.length > 200) return sendJson(res, 400, { error: `${label} 应用编号过长` });
      if (clientSecret.length > 200) return sendJson(res, 400, { error: `${label} 应用密钥过长` });
      if (redirectUri && !/^https?:\/\//i.test(redirectUri)) {
        return sendJson(res, 400, { error: `${label} 回调地址需要以 http:// 或 https:// 开头` });
      }
      if ((clientId || clientSecret || redirectUri) && (!clientId || !clientSecret)) {
        return sendJson(res, 400, { error: `请同时填写 ${label} 的应用编号和应用密钥` });
      }
      const saved = saveOAuthProvider(provider, {
        clientId,
        clientSecret,
        redirectUri,
        enabled: !!body.enabled,
      });
      console.log(`[后台] ${adminUser} 更新了 ${label} 登录配置`);
      return sendJson(res, 200, { ok: true, ...saved });
    }

    function normalizeRuleMatch(raw) {
      const source = raw && typeof raw === 'object' ? raw : {};
      const saved = source.rewards && typeof source.rewards === 'object' ? source.rewards : {};
      const nonNegative = (value) => Math.max(0, Math.round(Number(value) || 0));
      const seconds = (value) => {
        const n = Math.round(Number(value));
        if (!Number.isFinite(n)) return 30;
        return Math.min(180, Math.max(5, n));
      };
      return {
        matchDraftId: String(source.matchDraftId || ''),
        rankedDraftId: String(source.rankedDraftId || ''),
        matchLordSeconds: seconds(source.matchLordSeconds),
        rankedLordSeconds: seconds(source.rankedLordSeconds),
        rewards: {
          arrive: Array.from({ length: 8 }, (_, index) => nonNegative(saved.arrive && saved.arrive[index])),
          stars: Array.from({ length: 6 }, (_, tier) => {
            const row = saved.stars && saved.stars[tier];
            const caps = [3, 4, 5, 6, 6, 7];
            return Array.from({ length: caps[tier] }, (_, star) => nonNegative(row && row[star]));
          }),
          wangPerStar: nonNegative(saved.wangPerStar),
          huangPerStar: nonNegative(saved.huangPerStar),
        },
      };
    }

    function storeRuleMatch(raw) {
      return normalizeRuleMatch(raw);
    }

    if (method === 'PUT' && p === '/queue-size') {
      const body = await readJsonBody(req, 64 * 1024);
      const ranked = body && body.mode === 'ranked';
      const current = getMatchSettings();
      const pack = ranked && Array.isArray(body && body.schemes)
        ? normalizeRankSettingSchemes({ activeId: body.activeId, schemes: body.schemes }, current.rankedPlayerCount)
        : null;
      const count = pack
        ? pack.playerCount
        : Math.min(12, Math.max(1, Math.round(Number(body && body.count) || 12)));
      const ruleId = ranked ? current.rankedRuleId : current.matchRuleId;
      const mapId = ranked ? current.rankedMapId : current.matchMapId;
      const summary = ruleId && typeof api.matchRuleSummary === 'function' ? api.matchRuleSummary(ruleId, mapId) : null;
      if (summary && summary.levelOneCities < count) {
        return sendJson(res, 400, { error: `这张地图只有 ${summary.levelOneCities} 座 1 级城，开房人数不能超过 ${summary.levelOneCities}` });
      }
      const next = {
        ...current,
        matchPlayerCount: ranked ? current.matchPlayerCount : count,
        rankedPlayerCount: ranked ? count : current.rankedPlayerCount,
      };
      if (pack) {
        next.rankRules = pack;
        next.rankLadder = pack.tiers;
        setRankPromotion(pack);
      }
      saveMatchSettings(next);
      console.log(`[后台] ${ranked ? '排位' : '匹配'}开房人数改为 ${count}`);
      return sendJson(res, 200, adminState());
    }

    if (method === 'PUT' && p === '/match-room-rules') {
      const body = await readJsonBody(req, 16 * 1024);
      const current = getMatchSettings();
      const check = (ruleId, mapId, label, need) => {
        const id = String(ruleId || '');
        if (!id) return `请选择${label}使用的游戏规则`;
        if (!api.maps.find((item) => item.id === String(mapId || ''))) return `请选择${label}使用的官方地图`;
        const summary = typeof api.matchRuleSummary === 'function' ? api.matchRuleSummary(id, mapId) : null;
        if (!summary) return `${label}的游戏规则不存在，或官方地图不可用`;
        if (summary.levelOneCities < need) {
          return `${label}的地图只有 ${summary.levelOneCities} 座 1 级城，开房人数是 ${need}`;
        }
        return '';
      };
      const matchMapId = String((body && body.matchMapId) || current.matchMapId || '');
      const rankedMapId = String((body && body.rankedMapId) || current.rankedMapId || '');
      const matchPlayerCount = body && body.matchPlayerCount != null
        ? Math.min(12, Math.max(1, Math.round(Number(body.matchPlayerCount) || current.matchPlayerCount)))
        : current.matchPlayerCount;
      const rankedPlayerCount = body && body.rankedPlayerCount != null
        ? Math.min(12, Math.max(1, Math.round(Number(body.rankedPlayerCount) || current.rankedPlayerCount)))
        : current.rankedPlayerCount;
      const playerRoomPlayerCount = body && body.playerRoomPlayerCount != null
        ? Math.min(12, Math.max(1, Math.round(Number(body.playerRoomPlayerCount) || current.playerRoomPlayerCount || 6)))
        : (current.playerRoomPlayerCount || 6);
      const matchError = check(body && body.matchRuleId, matchMapId, '匹配房间', matchPlayerCount);
      if (matchError) return sendJson(res, 400, { error: matchError });
      const rankedError = check(body && body.rankedRuleId, rankedMapId, '排位房间', rankedPlayerCount);
      if (rankedError) return sendJson(res, 400, { error: rankedError });
      const playerRoomRuleId = String((body && body.playerRoomRuleId) || current.playerRoomRuleId || '');
      if (!playerRoomRuleId) return sendJson(res, 400, { error: '请选择自创房间使用的游戏规则' });
      if (!ruleSets.find((item) => item.id === playerRoomRuleId)) {
        return sendJson(res, 400, { error: '自创房间的游戏规则不存在' });
      }
      const playerRoomMapId = body && Object.prototype.hasOwnProperty.call(body, 'playerRoomMapId')
        ? String(body.playerRoomMapId || '')
        : String(current.playerRoomMapId || '');
      if (playerRoomMapId && !api.maps.find((item) => item.id === playerRoomMapId)) {
        return sendJson(res, 400, { error: '请选择自创房间使用的官方地图' });
      }
      if (playerRoomMapId) {
        const playerSummary = typeof api.matchRuleSummary === 'function' ? api.matchRuleSummary(playerRoomRuleId, playerRoomMapId) : null;
        if (playerSummary && playerSummary.levelOneCities < playerRoomPlayerCount) {
          return sendJson(res, 400, { error: `自创房间的地图只有 ${playerSummary.levelOneCities} 座 1 级城，默认人数不能超过 ${playerSummary.levelOneCities}` });
        }
      }
      const rankRules = current.rankRules && Array.isArray(current.rankRules.schemes)
        ? {
          ...current.rankRules,
          schemes: current.rankRules.schemes.map((scheme) => (
            scheme.id === current.rankRules.activeId ? { ...scheme, playerCount: rankedPlayerCount } : scheme
          )),
        }
        : current.rankRules;
      saveMatchSettings({
        ...current,
        matchRuleId: String(body.matchRuleId),
        rankedRuleId: String(body.rankedRuleId),
        matchMapId,
        rankedMapId,
        playerRoomRuleId,
        playerRoomMapId,
        playerRoomPlayerCount,
        matchPlayerCount,
        rankedPlayerCount,
        rankRules,
      });
      console.log(`[后台] 匹配房间使用规则 ${body.matchRuleId} 地图 ${matchMapId} 人数 ${matchPlayerCount}，排位房间使用规则 ${body.rankedRuleId} 地图 ${rankedMapId} 人数 ${rankedPlayerCount}，自创房间使用规则 ${playerRoomRuleId} 地图 ${playerRoomMapId || '未指定'} 人数 ${playerRoomPlayerCount}`);
      return sendJson(res, 200, adminState());
    }

    if (method === 'PUT' && p === '/tutorial-rule') {
      const body = await readJsonBody(req, 16 * 1024);
      const ruleId = String((body && body.ruleId) || '');
      if (!ruleId) {
        setTutorialRuleId('');
        console.log('[后台] 已关闭新手引导');
        return sendJson(res, 200, adminState());
      }
      const mapId = String((body && body.mapId) || '');
      if (!api.maps.find((item) => item.id === mapId)) return sendJson(res, 400, { error: '请选择新手引导使用的官方地图' });
      const snapshot = typeof api.tutorialSnapshot === 'function' ? api.tutorialSnapshot(ruleId, mapId) : null;
      if (!snapshot) return sendJson(res, 400, { error: '这套游戏规则不存在，或官方地图不可用' });
      const error = tutorialRuleError(snapshot);
      if (error) return sendJson(res, 400, { error });
      saveMatchSettings({ ...getMatchSettings(), tutorialMapId: mapId });
      setTutorialRuleId(ruleId);
      console.log(`[后台] 新手引导使用规则 ${ruleId} 地图 ${mapId}`);
      return sendJson(res, 200, adminState());
    }

    if (method === 'PUT' && p === '/room-idle-minutes') {
      const body = await readJsonBody(req, 16 * 1024);
      const minutes = Math.round(Number(body && body.minutes));
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 180) {
        return sendJson(res, 400, { error: '无操作解散时间请填写 1 到 180 的整数分钟' });
      }
      let saved = minutes;
      try {
        saved = saveRoomIdleMinutes(minutes);
      } catch (err) {
        return sendJson(res, 400, { error: err.message || '保存失败' });
      }
      if (typeof api.rearmIdleRooms === 'function') api.rearmIdleRooms();
      console.log(`[后台] 对局无操作解散时间改为 ${saved} 分钟`);
      return sendJson(res, 200, adminState());
    }

    if (method === 'PUT' && p === '/match-settings') {
      const body = await readJsonBody(req, 64 * 1024);
      const matchDraft = roomDrafts.find((item) => item.id === String((body && body.matchDraftId) || '')) || null;
      const rankedDraft = roomDrafts.find((item) => item.id === String((body && body.rankedDraftId) || '')) || null;
      const draftSummary = (draft) => {
        if (!draft) return null;
        const cities = draft.fixedMap && Array.isArray(draft.fixedMap.cities) ? draft.fixedMap.cities : [];
        return {
          mode: draft.mode,
          capacity: Number(draft.fixed && draft.fixed.capacity) || 0,
          levelOneCities: cities.filter((city) => Math.max(1, Math.min(10, Number(city && city.level) || 1)) === 1).length,
        };
      };
      const matchError = presetError('match', draftSummary(matchDraft));
      if (matchError) return sendJson(res, 400, { error: matchError });
      const rankedError = presetError('ranked', draftSummary(rankedDraft));
      if (rankedError) return sendJson(res, 400, { error: rankedError });
      const saved = body && body.rewards && typeof body.rewards === 'object' ? body.rewards : {};
      const nonNegative = (value) => Math.max(0, Math.round(Number(value) || 0));
      saveMatchSettings({
        matchDraftId: matchDraft.id,
        rankedDraftId: rankedDraft.id,
        matchLordSeconds: body && body.matchLordSeconds,
        rankedLordSeconds: body && body.rankedLordSeconds,
        rewards: {
          arrive: Array.from({ length: 8 }, (_, index) => nonNegative(saved.arrive && saved.arrive[index])),
          stars: Array.from({ length: 6 }, (_, tier) => {
            const row = saved.stars && saved.stars[tier];
            const caps = [3, 4, 5, 6, 6, 7];
            return Array.from({ length: caps[tier] }, (_, star) => nonNegative(row && row[star]));
          }),
          wangPerStar: nonNegative(saved.wangPerStar),
          huangPerStar: nonNegative(saved.huangPerStar),
        },
      });
      return sendJson(res, 200, adminState());
    }

    if (method === 'PUT' && p === '/rank-rewards') {
      const body = await readJsonBody(req, 64 * 1024);
      const current = getMatchSettings();
      const saved = body && body.rewards && typeof body.rewards === 'object' ? body.rewards : {};
      const pack = normalizeRankRewardSchemes(saved);
      const active = pack.schemes.find((row) => row.id === pack.activeId);
      saveMatchSettings({
        ...current,
        rewards: {
          activeId: pack.activeId,
          schemes: pack.schemes,
          items: active ? active.items : [],
        },
      });
      console.log('[后台] 已更新段位奖励');
      return sendJson(res, 200, adminState());
    }

    if (method === 'POST' && p === '/logout') {
      releaseEditLocksFor(adminUser);
      revokeAdminSession(token);
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'POST' && p === '/password') {
      const body = await readJsonBody(req, 8 * 1024);
      const result = changeAdminPassword(adminUser, body.oldPassword, body.newPassword);
      if (!result.ok) return sendJson(res, result.status || 400, { error: result.error });
      console.log(`[后台] ${adminUser} 修改了密码`);
      return sendJson(res, 200, { ok: true, relogin: true });
    }

    if (method === 'GET' && p === '/admins') {
      return sendJson(res, 200, { admins: listAdmins(), me: adminUser });
    }

    if (method === 'POST' && p === '/admins') {
      const body = await readJsonBody(req, 8 * 1024);
      const result = createAdmin(body.username, body.password);
      if (!result.ok) return sendJson(res, result.status || 400, { error: result.error });
      console.log(`[后台] ${adminUser} 添加管理员 ${result.username}`);
      return sendJson(res, 200, { ok: true, admins: listAdmins(), me: adminUser });
    }

    if (method === 'DELETE' && p.startsWith('/admins/')) {
      const name = decodeURIComponent(p.slice('/admins/'.length)).trim().toLowerCase();
      if (name === adminUser) return sendJson(res, 400, { error: '不能删除当前登录的管理员' });
      const result = deleteAdmin(name);
      if (!result.ok) return sendJson(res, result.status || 400, { error: result.error });
      console.log(`[后台] ${adminUser} 删除管理员 ${name}`);
      return sendJson(res, 200, { ok: true, admins: listAdmins(), me: adminUser });
    }

    if (method === 'GET' && p === '/state') return sendJson(res, 200, adminState(url.searchParams.get('room') || ''));

    if (method === 'PUT' && p === '/config') {
      const body = await readJsonBody(req);
      api.config.draft = normalizeConfig(body, api.config.draft);
      api.saveConfig();
      api.writeSchemeProfile();
      return sendJson(res, 200, adminState());
    }

    if (method === 'POST' && p === '/config/apply') {
      applyAdminConfig();
      return sendJson(res, 200, adminState());
    }

    if (method === 'POST' && p === '/config/reset') {
      api.config.draft = api.cloneConfig(api.config.applied);
      api.saveConfig();
      api.writeSchemeProfile();
      return sendJson(res, 200, adminState());
    }

    // ---- 房间级运行时配置（计谋 / 建筑）；商店是全服一份，不走这里 ----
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
      target.runtime.scheme = api.lockSchemeCooldowns(
        normalizeSchemeConfig(body.scheme ?? body, target.runtime.scheme, target.fixed.daySeconds),
        target.runtime.scheme,
      );
      api.saveRoomsConfig();
      api.writeRoomSchemeProfile(target);
      inRoom(target, () => broadcast({ t: 'scheme-config', scheme: api.publicConfig().scheme }));
      console.log(`[后台] ${target.name} 计谋配置已更新（房间级运行时）`);
      return sendJson(res, 200, adminState(target.id));
    }

    if (method === 'POST' && p === '/runtime/scheme/reset') {
      const target = runtimeRoom();
      if (!target) return sendJson(res, 404, { error: '没有房间' });
      target.runtime.scheme = api.lockSchemeCooldowns(
        normalizeSchemeConfig(api.config.applied.scheme, target.runtime.scheme, api.config.applied.daySeconds),
        target.runtime.scheme,
      );
      api.saveRoomsConfig();
      api.writeRoomSchemeProfile(target);
      inRoom(target, () => broadcast({ t: 'scheme-config', scheme: api.publicConfig().scheme }));
      return sendJson(res, 200, adminState(target.id));
    }

    // ---- 已保存的游戏规则：编辑一套就另存一份，创建新房间时选用 ----
    if (method === 'POST' && p === '/rule-sets') {
      const body = await readJsonBody(req, 128 * 1024);
      const name = String(body.name ?? '').trim().slice(0, 12);
      if (!name) return sendJson(res, 400, { error: '请填写规则名称' });
      if (ruleSets.some((item) => item.name === name)) return sendJson(res, 409, { error: '已有同名规则配置' });
      const fixed = normalizeConfig(body.config || body, api.config.applied);
      const allLevels = Array.from({ length: 10 }, (_, i) => ({ level: i + 1 }));
      const cityLevels = api.normalizeCityLevelDefaults(body.cityLevels, allLevels, fixed.startTroops);
      const ruleSet = {
        id: `rule-set-${gate.nextRuleSetSeq++}`,
        name,
        createdAt: Date.now(),
        fixed,
        mapId: String(body.mapId || ''),
        cityLevels,
        buildings: api.normalizeRuleBuildings(body.buildings),
        match: storeRuleMatch(body.match),
        hiddenFromPlayers: body.hiddenFromPlayers === true,
      };
      ruleSets.push(ruleSet);
      api.saveRuleSetsConfig();
      console.log(`[后台] 已保存游戏规则「${ruleSet.name}」（${ruleSet.id}）`);
      return sendJson(res, 200, { ...adminState(), ruleSetId: ruleSet.id });
    }

    const ruleSetCopy = p.match(/^\/rule-sets\/([^/]+)\/copy$/);
    if (ruleSetCopy && method === 'POST') {
      const source = ruleSets.find((item) => item.id === decodeURIComponent(ruleSetCopy[1]));
      if (!source) return sendJson(res, 404, { error: '规则配置不存在' });
      const taken = new Set(ruleSets.map((item) => item.name));
      const base = String(source.name || '').trim() || '规则';
      const suffixes = ['副本'];
      for (let n = 2; n <= 99; n += 1) suffixes.push(`副本${n}`);
      let name = '';
      for (const suffix of suffixes) {
        if (suffix.length >= 12) continue;
        const candidate = `${base.slice(0, 12 - suffix.length)}${suffix}`;
        if (!taken.has(candidate)) {
          name = candidate;
          break;
        }
      }
      if (!name) return sendJson(res, 409, { error: '已有规则太多，无法再生成不重复的名称' });
      const ruleSet = {
        id: `rule-set-${gate.nextRuleSetSeq++}`,
        name,
        createdAt: Date.now(),
        fixed: source.fixed ? api.cloneConfig(source.fixed) : null,
        mapId: source.mapId || '',
        cityLevels: api.cloneConfig(source.cityLevels || []),
        buildings: api.cloneConfig(source.buildings || []),
        match: source.match ? api.cloneConfig(source.match) : null,
        hiddenFromPlayers: source.hiddenFromPlayers === true,
      };
      ruleSets.push(ruleSet);
      api.saveRuleSetsConfig();
      console.log(`[后台] 已复制游戏规则「${source.name}」为「${ruleSet.name}」（${ruleSet.id}）`);
      return sendJson(res, 200, { ...adminState(), ruleSetId: ruleSet.id });
    }

    if (method === 'POST' && p === '/rule-sets/close-editors') {
      const closed = closeRuleEditors();
      const who = closed.holders.map((item) => `${item.username || '未知'}（${item.id}）`).join('、');
      console.log(`[后台] ${adminUser} 强制结束了所有游戏规则编辑${who ? `，当时占用：${who}` : ''}`);
      return sendJson(res, 200, { ok: true, until: closed.until, holders: closed.holders });
    }

    const ruleLock = p.match(/^\/rule-sets\/([^/]+)\/(lock|unlock)$/);
    if (ruleLock && method === 'POST') {
      const ruleSet = ruleSets.find((item) => item.id === decodeURIComponent(ruleLock[1]));
      if (!ruleSet) return sendJson(res, 404, { error: '规则配置不存在' });
      if (ruleLock[2] === 'unlock') {
        releaseEditLock('rule', ruleSet.id, adminUser);
        return sendJson(res, 200, { ok: true });
      }
      const held = holdEditLock('rule', ruleSet.id, adminUser, ruleSet.name);
      if (!held.ok) return rejectEditLock(res, held);
      return sendJson(res, 200, { ok: true });
    }

    const ruleSetMatch = p.match(/^\/rule-sets\/([^/]+)$/);
    if (ruleSetMatch && method === 'PUT') {
      const ruleSet = ruleSets.find((item) => item.id === decodeURIComponent(ruleSetMatch[1]));
      if (!ruleSet) return sendJson(res, 404, { error: '规则配置不存在' });
      const held = holdEditLock('rule', ruleSet.id, adminUser, ruleSet.name);
      if (!held.ok) return rejectEditLock(res, held);
      const body = await readJsonBody(req, 128 * 1024);
      const name = String(body.name ?? '').trim().slice(0, 12);
      if (!name) return sendJson(res, 400, { error: '请填写规则名称' });
      if (ruleSets.some((item) => item.id !== ruleSet.id && item.name === name)) {
        return sendJson(res, 409, { error: '已有同名规则配置' });
      }
      const fixed = normalizeConfig(body.config || body, api.config.applied);
      const allLevels = Array.from({ length: 10 }, (_, i) => ({ level: i + 1 }));
      const cityLevels = api.normalizeCityLevelDefaults(body.cityLevels, allLevels, fixed.startTroops);
      ruleSet.name = name;
      ruleSet.fixed = fixed;
      ruleSet.cityLevels = cityLevels;
      if (body.buildings !== undefined) ruleSet.buildings = api.normalizeRuleBuildings(body.buildings);
      if (body.match !== undefined) {
        const nextMatch = storeRuleMatch(body.match);
        if ((body.match == null || body.match.rewards == null) && ruleSet.match && ruleSet.match.rewards) {
          nextMatch.rewards = ruleSet.match.rewards;
        }
        ruleSet.match = nextMatch;
      }
      if (body.hiddenFromPlayers !== undefined) ruleSet.hiddenFromPlayers = body.hiddenFromPlayers === true;
      api.saveRuleSetsConfig();
      console.log(`[后台] 已更新游戏规则「${ruleSet.name}」（${ruleSet.id}）`);
      return sendJson(res, 200, { ...adminState(), ruleSetId: ruleSet.id });
    }

    if (ruleSetMatch && method === 'DELETE') {
      const ruleId = decodeURIComponent(ruleSetMatch[1]);
      const existing = ruleSets.find((item) => item.id === ruleId);
      if (!existing) return sendJson(res, 404, { error: '规则配置不存在' });
      const conflict = editLockConflict('rule', existing.id, adminUser, existing.name);
      if (!conflict.ok) return rejectEditLock(res, conflict);
      releaseEditLock('rule', existing.id, adminUser);
      const removed = api.removeRuleSet(ruleId);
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
      const map = api.maps.find((item) => item.id === String(body.mapId || '')) || null;
      if (!map) return sendJson(res, 400, { error: '请选择官方地图' });
      const built = api.roomCreationConfig(body.rule, map);
      if (!built) return sendJson(res, 400, { error: '选择的游戏规则不存在' });
      const draft = {
        id: `room-draft-${gate.nextRoomDraftSeq++}`,
        name,
        createdAt: Date.now(),
        ruleId: built.ruleId,
        ruleLabel: built.ruleLabel,
        mapId: built.mapId,
        mapLabel: built.mapLabel,
        mode: api.normalizeRoomMode(body.mode),
        cityLevels: built.cityLevels,
        sourceLabel: `${built.ruleLabel} + ${built.mapLabel}`,
        publishedRoomId: '',
        ...api.roomDraftConfig({ ...built.config, cityLevels: built.cityLevels }),
      };
      roomDrafts.push(draft);
      api.saveRoomDraftsConfig();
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
      const map = api.maps.find((item) => item.id === String(body.mapId || draft.mapId || '')) || null;
      if (!map) return sendJson(res, 400, { error: '请选择官方地图' });
      const built = api.roomCreationConfig(body.rule, map);
      if (!built) return sendJson(res, 400, { error: '选择的游戏规则不存在' });
      draft.name = name;
      draft.ruleId = built.ruleId;
      draft.ruleLabel = built.ruleLabel;
      draft.mapId = built.mapId;
      draft.mapLabel = built.mapLabel;
      draft.mode = api.normalizeRoomMode(body.mode);
      draft.cityLevels = built.cityLevels;
      draft.sourceLabel = `${built.ruleLabel} + ${built.mapLabel}`;
      Object.assign(draft, api.roomDraftConfig({ ...built.config, cityLevels: built.cityLevels }));
      api.saveRoomDraftsConfig();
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
        api.saveRoomsConfig();
        console.log(`[后台] 已下架房间「${room.name}」（${room.id}），客户端大厅不再展示`);
        return sendJson(res, 200, adminState(room.id));
      }

      if (room) {
        if (room.listed !== false) return sendJson(res, 409, { error: '该新房间已发布，请先下架' });
        if (room.state.players.size > 0 || room.state.phase !== 'lobby') {
          return sendJson(res, 409, { error: '房间还有玩家或正在对局，暂时不能重新发布' });
        }
        const config = api.roomDraftConfig(draft);
        if (!config.fixedMap) return sendJson(res, 400, { error: '请选择地图' });
        room.name = draft.name;
        room.fixed = config.fixed;
        room.fixedMap = config.fixedMap;
        room.cityLevels = config.cityLevels;
        room.runtime = config.runtime;
        room.ruleId = draft.ruleId || 'template';
        room.ruleLabel = draft.ruleLabel || '当前规则模板';
        room.mode = api.normalizeRoomMode(draft.mode);
        room.listed = true;
        api.saveRoomsConfig();
        api.writeRoomSchemeProfile(room);
        console.log(`[后台] 已重新发布房间「${room.name}」（${room.id}）`);
        return sendJson(res, 200, adminState(room.id));
      }

      const config = api.roomDraftConfig(draft);
      if (!config.fixedMap) return sendJson(res, 400, { error: '请选择地图' });
      room = api.addRoom(draft.name, {
        ...config,
        ruleId: draft.ruleId || 'template',
        ruleLabel: draft.ruleLabel || '当前规则模板',
        mode: draft.mode,
        listed: true,
      });
      draft.publishedRoomId = room.id;
      api.saveRoomDraftsConfig();
      api.saveRoomsConfig();
      api.writeRoomSchemeProfile(room);
      console.log(`[后台] 已发布新房间「${room.name}」（${room.id}）`);
      return sendJson(res, 200, adminState(room.id));
    }

    if (draftMatch && method === 'DELETE') {
      const draft = roomDrafts.find((d) => d.id === decodeURIComponent(draftMatch[1]));
      if (!draft) return sendJson(res, 404, { error: '已保存的新房间不存在' });
      const linked = draft.publishedRoomId ? rooms.get(draft.publishedRoomId) || null : null;
      if (linked) {
        api.removeRoomById(linked.id);
        api.saveRoomsConfig();
      }
      api.removeRoomDraft(draft.id);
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
        const config = api.roomDraftConfig(draft);
        if (!config.fixedMap) return sendJson(res, 400, { error: '该新房间引用的规则还没有选择地图' });
        built = {
          ruleId: draft.ruleId || 'template',
          ruleLabel: draft.ruleLabel || '已保存规则',
          mapId: config.fixedMap.id,
          mapLabel: `地图「${config.fixedMap.name}」`,
          cityLevels: config.cityLevels,
          mode: api.normalizeRoomMode(draft.mode),
          config,
        };
      } else {
        const map = api.maps.find((item) => item.id === String(body.mapId || '')) || null;
        if (!map) return sendJson(res, 400, { error: '请选择官方地图' });
        built = api.roomCreationConfig(body.rule, map);
        if (built) built.mode = api.normalizeRoomMode(body.mode);
      }
      if (!built || !built.config) return sendJson(res, 400, { error: '选择的游戏规则不存在，或官方地图不可用' });

      // 座位是「创建房间」时的参数，不再属于游戏规则；上限受所选地图 1 级城数量约束
      const capacity = Math.max(1, Math.min(12, Math.round(Number(body.capacity) || 6)));
      const playerLimit = api.roomCreationPlayerLimit(built);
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
        publishedRoom.fixed = api.cloneConfig(built.config.fixed);
        publishedRoom.fixedMap = api.cloneConfig(built.config.fixedMap);
        publishedRoom.cityLevels = api.cloneConfig(built.cityLevels);
        publishedRoom.runtime = api.cloneConfig(built.config.runtime);
        publishedRoom.ruleId = built.ruleId || 'template';
        publishedRoom.ruleLabel = built.ruleLabel || '当前规则模板';
        publishedRoom.mode = api.normalizeRoomMode(built.mode);
        publishedRoom.listed = true;
        api.saveRoomsConfig();
        api.writeRoomSchemeProfile(publishedRoom);
        console.log(`[后台] 重新发布新房间 ${publishedRoom.name}（${publishedRoom.id}），${built.ruleLabel} + ${built.mapLabel}`);
        return sendJson(res, 200, adminState(publishedRoom.id));
      }

      const room = api.addRoom(name, {
        ...built.config,
        cityLevels: built.cityLevels,
        ruleId: built.ruleId,
        ruleLabel: built.ruleLabel,
        mode: built.mode,
        listed: true,
      });
      if (draft) {
        draft.publishedRoomId = room.id;
        api.saveRoomDraftsConfig();
      }
      api.saveRoomsConfig();
      api.writeRoomSchemeProfile(room);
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
        api.saveRoomsConfig();
        return sendJson(res, 200, adminState(target.id));
      }

      if (action === '/reset' && method === 'POST') {
        inRoom(target, () => api.resetRoom('管理员'));
        return sendJson(res, 200, adminState(target.id));
      }

      if (action === '/dissolve' && method === 'POST') {
        inRoom(target, () => api.dissolveRoom('管理员'));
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
        const built = api.roomCreationConfig(ruleId, target.fixedMap);
        if (!built || !built.config) {
          return sendJson(res, 400, { error: '选择的游戏规则不存在' });
        }
        target.pendingRule = {
          ruleId: built.ruleId,
          ruleLabel: built.ruleLabel,
          mapId: built.mapId,
          mapLabel: built.mapLabel,
          fixed: api.cloneConfig(built.config.fixed),
          fixedMap: api.cloneConfig(built.config.fixedMap),
          cityLevels: api.cloneConfig(built.cityLevels),
          // 计谋 / 建筑参数也随新规则在下一局生效
          runtime: {
            scheme: api.cloneConfig(built.config.runtime.scheme),
            buildings: api.cloneConfig(built.config.runtime.buildings),
          },
          createdAt: Date.now(),
        };
        api.saveRoomsConfig();
        console.log(`[后台] 房间 ${target.name} 已排程更新规则：${built.ruleLabel} + ${built.mapLabel}，下一局开局生效`);
        return sendJson(res, 200, adminState(target.id));
      }

      if (action === '/kick' && method === 'POST') {
        const body = await readJsonBody(req, 64 * 1024);
        const key = String(body.uid ?? body.id ?? '').trim();
        if (!key) return sendJson(res, 400, { error: '缺少要踢出的玩家标识' });
        return inRoom(target, () => {
          const who = api.allPlayers().find((x) => x.uid === key || x.id === key);
          if (!who) return sendJson(res, 404, { error: '该玩家不在房间里（可能已离线）' });
          try {
            send(who.ws, { t: 'toast', text: '你已被管理员移出房间' });
            who.ws.close(4003, 'kicked');
          } catch {
            /* ignore */
          }
          state.players.delete(who.uid);
          if (sessions.get(who.uid)?.ws === who.ws) sessions.delete(who.uid);
          api.promoteOverflow();
          broadcast({ t: 'sys', text: `${who.name} 被管理员移出房间` }, who.uid);
          api.broadcastLobby();
          if (state.phase === 'countdown' && !api.seatedPlayers().every((x) => x.ready)) {
            api.cancelCountdown('有玩家被移出，倒计时取消');
          }
          if (state.phase === 'playing' && state.players.size === 0) api.backToLobby();
          console.log(`[后台] 踢出 ${target.name} 的玩家 ${who.name}（${who.id}），在线 ${state.players.size}`);
          return sendJson(res, 200, { ok: true, uid: who.uid, state: adminState(target.id) });
        });
      }

      if (!action && method === 'DELETE') {
        api.removeRoomById(target.id);
        api.saveRoomsConfig();
        console.log(`[后台] 删除房间 ${target.name}（${target.id}），剩 ${rooms.size} 个`);
        return sendJson(res, 200, adminState());
      }

      if (!action && method === 'GET') {
        return sendJson(res, 200, { room: inRoom(target, () => api.roomSummary(target)) });
      }
    }

    // 兼容旧接口：不带房间参数时作用在第一个房间
    if (method === 'POST' && p === '/room/dissolve') {
      const first = rooms.values().next().value;
      if (!first) return sendJson(res, 404, { error: '没有房间' });
      inRoom(first, () => api.dissolveRoom('管理员'));
      return sendJson(res, 200, adminState(first.id));
    }

    if (method === 'POST' && p === '/room/settings') {
      const body = await readJsonBody(req, 64 * 1024);
      const first = rooms.values().next().value;
      if (!first) return sendJson(res, 404, { error: '没有房间' });
      const name = String(body.name ?? body.roomName ?? '').trim().slice(0, 12);
      if (name) {
        first.name = name;
        api.saveRoomsConfig();
      }
      return sendJson(res, 200, adminState(first.id));
    }

    if (method === 'POST' && p === '/room/kick') {
      const body = await readJsonBody(req, 64 * 1024);
      const first = rooms.values().next().value;
      if (!first) return sendJson(res, 404, { error: '没有房间' });
      return inRoom(first, () => {
        const key = String(body.uid ?? body.id ?? '').trim();
        const who = api.allPlayers().find((x) => x.uid === key || x.id === key);
        if (!who) return sendJson(res, 404, { error: '该玩家不在房间里（可能已离线）' });
        try {
          send(who.ws, { t: 'toast', text: '你已被管理员移出房间' });
          who.ws.close(4003, 'kicked');
        } catch {
          /* ignore */
        }
        state.players.delete(who.uid);
        api.promoteOverflow();
        api.broadcastLobby();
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

    if (method === 'GET' && p === '/achievements') {
      const meta = typeof api.achievementFormMeta === 'function'
        ? api.achievementFormMeta()
        : { conditions: [], rewards: [{ id: 'honor', label: '荣誉点' }] };
      return sendJson(res, 200, {
        achievements: api.achievementCatalog(),
        conditions: meta.conditions,
        rewards: meta.rewards,
      });
    }

    if (method === 'PUT' && p === '/achievements') {
      const body = await readJsonBody(req);
      const result = api.replaceAchievements(body.achievements || body);
      if (result.error) return sendJson(res, 400, { error: result.error });
      return sendJson(res, 200, result);
    }

    if (method === 'GET' && p === '/guide') {
      const config = typeof api.guideConfig === 'function' ? api.guideConfig() : { catalog: [], terms: {} };
      return sendJson(res, 200, { ok: true, ...config });
    }

    if (method === 'PUT' && p === '/guide') {
      const body = await readJsonBody(req, 256 * 1024);
      const result = typeof api.replaceGuideConfig === 'function'
        ? api.replaceGuideConfig(body)
        : { error: '引导配置不可用' };
      if (result.error) return sendJson(res, 400, { error: result.error });
      return sendJson(res, 200, result);
    }

    if (method === 'POST' && p === '/guide/image') {
      const body = await readJsonBody(req, 3 * 1024 * 1024);
      const result = typeof api.saveGuideImage === 'function'
        ? api.saveGuideImage(body.dataUrl || body.image)
        : { error: '引导图片不可用' };
      if (result.error) return sendJson(res, 400, { error: result.error });
      return sendJson(res, 200, result);
    }

    if (method === 'POST' && p === '/guide/video') {
      const body = await readJsonBody(req, 30 * 1024 * 1024);
      const result = typeof api.saveGuideVideo === 'function'
        ? api.saveGuideVideo(body.dataUrl || body.video)
        : { error: '引导视频不可用' };
      if (result.error) return sendJson(res, 400, { error: result.error });
      return sendJson(res, 200, result);
    }

    if (method === 'GET' && p === '/hall-mall') {
      return sendJson(res, 200, { goods: loadHallMall() });
    }

    if (method === 'PUT' && p === '/hall-mall') {
      const body = await readJsonBody(req, 64 * 1024);
      const goods = saveHallMall(body && body.goods);
      console.log(`[后台] 商城商品已保存，共 ${goods.length} 件`);
      return sendJson(res, 200, { goods });
    }

    if (method === 'GET' && p === '/shop') {
      return sendJson(res, 200, {
        shop: api.shopForAdmin(),
        kinds: SHOP_PRODUCT_KINDS,
        payKinds: SHOP_PAY_KINDS,
        state: adminState(),
      });
    }

    if (method === 'PUT' && p === '/shop') {
      const body = await readJsonBody(req);
      const next = api.applyShopConfig(body.shop ?? body);
      console.log(`[后台] 商店配置已更新（全部房间）：${next.open ? '开启' : '关闭'}，${next.products.filter((x) => x.enabled).length} 项上架`);
      return sendJson(res, 200, { shop: next, state: adminState() });
    }

    const orderMatch = p.match(/^\/orders\/([^/]+)\/(approve|reject)$/);
    if (orderMatch && method === 'POST') {
      const id = decodeURIComponent(orderMatch[1]);
      const result =
        orderMatch[2] === 'approve' ? api.approveRechargeOrder(id, '管理员') : api.rejectRechargeOrder(id, '管理员');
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
        return incoming ? api.normalizeBuilding(incoming, b) : b;
      });
      api.saveRoomsConfig();
      inRoom(target, () => broadcast({ t: 'buildings', buildings: api.publicBuildings() }));
      console.log(`[后台] ${target.name} 建筑配置已更新（房间级运行时）`);
      return sendJson(res, 200, adminState(target.id));
    }

    if (method === 'POST' && p === '/buildings/reset') {
      const target = runtimeRoom();
      if (!target) return sendJson(res, 404, { error: '没有房间' });
      target.runtime.buildings = DEFAULT_BUILDINGS.map((b) => api.normalizeBuilding({}, b));
      api.saveRoomsConfig();
      inRoom(target, () => broadcast({ t: 'buildings', buildings: api.publicBuildings() }));
      return sendJson(res, 200, adminState(target.id));
    }

    if (method === 'GET' && p === '/map-assets') {
      return sendJson(res, 200, loadHiddenMapAssets());
    }

    if (method === 'POST' && p === '/map-assets/hide') {
      const body = await readJsonBody(req);
      const result = hideMapAsset(body && body.kind, body && body.code);
      if (result.error) return sendJson(res, 400, { error: result.error });
      console.log(`[后台] 已从素材列表移除${body.kind === 'terrain' ? '地形' : '装饰'}「${result.name}」`);
      return sendJson(res, 200, result);
    }

    if (method === 'POST' && p === '/map-assets') {
      const body = await readJsonBody(req, 4 * 1024 * 1024);
      const result = replaceMapAsset(body && body.kind, body && body.file, body && body.dataUrl, body && body.code);
      if (result.error) return sendJson(res, 400, { error: result.error });
      console.log(`[后台] 已更换${result.kind === 'terrain' ? '地形' : '装饰'}素材 ${result.name}`);
      return sendJson(res, 200, result);
    }

    if (method === 'POST' && p === '/portrait-assets') {
      const body = await readJsonBody(req, 15 * 1024 * 1024);
      const result = savePortraitUpload(body);
      if (result.error) return sendJson(res, 400, { error: result.error });
      let saved = false;
      if (result.group === 'skill') {
        const skill = (api.lordSkillCatalog || []).find((row) => Number(row.id) === result.skillId);
        if (skill) {
          skill.icon = result.icon;
          dbSaveLordSkills(api.lordSkillCatalog);
          saved = true;
        }
      }
      console.log(`[后台] 已上传${result.label} ${result.fileId}`);
      return sendJson(res, 200, { ...result, saved });
    }

    if (method === 'GET' && p === '/map-backgrounds') {
      return sendJson(res, 200, { backgrounds: listMapBackgrounds() });
    }

    if (method === 'POST' && p === '/map-background') {
      const body = await readJsonBody(req, 15 * 1024 * 1024);
      const map = findMap(String(body && body.id || ''));
      if (!map) return sendJson(res, 404, { error: '地图不存在' });
      const held = holdEditLock('map', map.id, adminUser, map.name);
      if (!held.ok) return rejectEditLock(res, held);
      if (body.clear) {
        map.background = '';
        map.backgroundMode = '';
      } else if (body.dataUrl) {
        const saved = saveSharedBackground(body.dataUrl);
        if (saved.error) return sendJson(res, 400, { error: saved.error });
        map.background = saved.background;
        if (body.mode !== undefined) map.backgroundMode = normalizeBackgroundMode(body.mode);
      } else if (body.background !== undefined) {
        const url = sharedBackgroundUrl(body.background);
        if (!url) return sendJson(res, 400, { error: '这张背景图不存在' });
        map.background = url;
        if (body.mode !== undefined) map.backgroundMode = normalizeBackgroundMode(body.mode);
      } else if (body.mode !== undefined) {
        map.backgroundMode = normalizeBackgroundMode(body.mode);
      } else {
        return sendJson(res, 400, { error: '请上传背景图或选择用法' });
      }
      map.updatedAt = Date.now();
      markMapEditSaved(map.id, adminUser);
      dbSaveMaps(api.maps);
      api.pushMapToRooms(map);
      const label = map.backgroundMode === 'wild' ? '非城池区去地形' : map.backgroundMode === 'full' ? '整张图作为地图背景' : '不使用';
      console.log(`[后台] ${map.name} 背景图已更新（${label}）`);
      return sendJson(res, 200, {
        background: map.background,
        backgroundMode: map.backgroundMode,
        updatedAt: map.updatedAt,
      });
    }

    if (method === 'GET' && p === '/maps') return sendJson(res, 200, { maps: adminState().maps });

    if (method === 'POST' && (p === '/map-import' || p === '/maps/import')) {
      const body = await readJsonBody(req, 8 * 1024 * 1024);
      const source = body && body.map && typeof body.map === 'object' && !Array.isArray(body.map) ? body.map : body;
      if (!source || typeof source !== 'object' || Array.isArray(source) || !Array.isArray(source.grid)) {
        return sendJson(res, 400, { error: '这不是可导入的地图文件' });
      }
      const requested = importedMapId(source.id);
      if (requested === null) return sendJson(res, 400, { error: '地图编号无效，无法按原编号导入' });
      const id = requested || `map-${Date.now().toString(36)}${api.nextMapSeq++}`;
      const existing = findMap(id);
      if (existing) {
        const held = holdEditLock('map', existing.id, adminUser, existing.name);
        if (!held.ok) return rejectEditLock(res, held);
        const written = commitMapBody(existing, source);
        if (written.error) return sendJson(res, 400, { error: written.error });
        markMapEditSaved(existing.id, adminUser);
        dbSaveMaps(api.maps);
        api.pushMapToRooms(existing);
        console.log(`[后台] 按原编号更新地图 ${existing.id} ${existing.name} ${existing.width}x${existing.height}`);
        return sendJson(res, 200, { map: existing, maps: adminState().maps, keptId: true, replaced: true });
      }
      const map = api.makeMap(id, source.name, source.width, source.height);
      const written = commitMapBody(map, source);
      if (written.error) return sendJson(res, 400, { error: written.error });
      api.maps.push(map);
      dbSaveMaps(api.maps);
      holdEditLock('map', map.id, adminUser, map.name);
      console.log(`[后台] 导入地图 ${map.id} ${map.name} ${map.width}x${map.height}`);
      return sendJson(res, 200, { map, maps: adminState().maps, keptId: Boolean(requested), replaced: false });
    }

    if (method === 'POST' && p === '/maps') {
      const body = await readJsonBody(req);
      const width = clampInt(body.width, api.MIN_MAP_SIDE, api.MAX_MAP_SIDE, 24);
      const height = clampInt(body.height, api.MIN_MAP_SIDE, api.MAX_MAP_SIDE, 16);
      const id = `map-${Date.now().toString(36)}${api.nextMapSeq++}`;
      const map = api.makeMap(id, body.name, width, height);
      api.maps.push(map);
      dbSaveMaps(api.maps);
      holdEditLock('map', map.id, adminUser, map.name);
      console.log(`[后台] 新建地图 ${map.name} ${map.width}x${map.height}`);
      return sendJson(res, 200, { maps: adminState().maps, map });
    }

    const mapLock = p.match(/^\/maps\/([^/]+)\/(lock|unlock)$/);
    if (mapLock && method === 'POST') {
      const map = findMap(decodeURIComponent(mapLock[1]));
      if (!map) return sendJson(res, 404, { error: '地图不存在' });
      if (mapLock[2] === 'unlock') {
        releaseEditLock('map', map.id, adminUser);
        return sendJson(res, 200, { ok: true });
      }
      const held = holdEditLock('map', map.id, adminUser, map.name);
      if (!held.ok) return rejectEditLock(res, held);
      return sendJson(res, 200, { ok: true });
    }

    const renameMatch = p.match(/^\/maps\/([^/]+)\/rename$/);
    if (renameMatch && method === 'POST') {
      const map = findMap(decodeURIComponent(renameMatch[1]));
      if (!map) return sendJson(res, 404, { error: '地图不存在' });
      const held = holdEditLock('map', map.id, adminUser, map.name);
      if (!held.ok) return rejectEditLock(res, held);
      const body = await readJsonBody(req);
      const name = api.sanitizeMapName(body && body.name, '').slice(0, 6);
      if (!name) return sendJson(res, 400, { error: '请填写地图名称' });
      map.name = name;
      map.updatedAt = Date.now();
      dbSaveMaps(api.maps);
      console.log(`[后台] 地图已重命名 ${map.id} → ${map.name}`);
      return sendJson(res, 200, { map, maps: adminState().maps });
    }

    const mapMatch = p.match(/^\/maps\/([^/]+)$/);
    if (mapMatch) {
      const map = findMap(decodeURIComponent(mapMatch[1]));
      if (!map) return sendJson(res, 404, { error: '地图不存在' });

      if (method === 'GET') {
        return sendJson(res, 200, { map });
      }

      if (method === 'PUT') {
        const held = holdEditLock('map', map.id, adminUser, map.name);
        if (!held.ok) return rejectEditLock(res, held);
        const body = await readJsonBody(req, 8 * 1024 * 1024);
        // 保存前校验：每座城都必须有核心点（核心是否在本城领地，归一化时已校验）。
        // 跨海世界地图允许海洋隔断：不再强制每城与他城领地接壤，隔海国家可独立成块。
        const written = commitMapBody(map, body);
        if (written.error) return sendJson(res, 400, { error: written.error });
        markMapEditSaved(map.id, adminUser);
        dbSaveMaps(api.maps);
        api.pushMapToRooms(map);
        return sendJson(res, 200, { map, maps: adminState().maps });
      }

      if (method === 'DELETE') {
        const conflict = editLockConflict('map', map.id, adminUser, map.name);
        if (!conflict.ok) return rejectEditLock(res, conflict);
        if (api.maps.length <= 1) return sendJson(res, 400, { error: '至少保留一张地图' });
        releaseEditLock('map', map.id, adminUser);
        api.maps = api.maps.filter((m) => m.id !== map.id);
        dbSaveMaps(api.maps);
        api.broadcastLobby();
        return sendJson(res, 200, adminState());
      }
    }

    if (method === 'GET' && p === '/npcs') {
      return sendJson(res, 200, npcAdminPayload());
    }

    if (method === 'PUT' && p === '/npcs') {
      const body = await readJsonBody(req, 256 * 1024);
      const parsed = normalizeNpcCatalog(body.npcs ?? body);
      if (!parsed.ok) return sendJson(res, 400, { error: parsed.error });
      if (!parsed.list.length) return sendJson(res, 400, { error: '至少保留 1 个 NPC' });
      api.npcCatalog = parsed.list;
      dbSaveNpcs(packNpcStore(api.npcCatalog, api.npcRules));
      broadcastNpcRules();
      console.log(`[后台] NPC 目录已保存，共 ${api.npcCatalog.length} 个`);
      return sendJson(res, 200, npcAdminPayload());
    }

    if (method === 'POST' && p === '/npcs/reset') {
      api.npcCatalog = defaultNpcCatalog();
      dbSaveNpcs(packNpcStore(api.npcCatalog, api.npcRules));
      broadcastNpcRules();
      console.log(`[后台] NPC 目录已恢复为默认 ${defaultNpcCatalog().length} 人`);
      return sendJson(res, 200, npcAdminPayload());
    }

    if (method === 'GET' && p === '/lords') {
      return sendJson(res, 200, lordAdminPayload());
    }

    if (method === 'PUT' && p === '/lords') {
      const body = await readJsonBody(req, 256 * 1024);
      const known = new Set((api.lordSkillCatalog || []).map((row) => Number(row.id)));
      const parsed = normalizeLordCatalog(body.lords ?? body, known);
      if (!parsed.ok) return sendJson(res, 400, { error: parsed.error });
      if (!parsed.list.length) return sendJson(res, 400, { error: '至少保留 1 名主公' });
      api.lordCatalog = parsed.list;
      dbSaveLords(api.lordCatalog);
      console.log(`[后台] 主公名单已保存，共 ${api.lordCatalog.length} 名`);
      return sendJson(res, 200, lordAdminPayload());
    }

    if (method === 'POST' && p === '/lords/reset') {
      resetLordsAndSkills();
      console.log(`[后台] 主公名单已恢复为默认 ${api.lordCatalog.length} 名`);
      return sendJson(res, 200, lordAdminPayload());
    }

    if (method === 'GET' && p === '/skills') {
      return sendJson(res, 200, skillAdminPayload());
    }

    if (method === 'PUT' && p === '/skills') {
      const body = await readJsonBody(req, 256 * 1024);
      const parsed = normalizeLordSkillCatalog(body.skills ?? body);
      if (!parsed.ok) return sendJson(res, 400, { error: parsed.error });
      let behaviorNames = null;
      if (body.behaviorNames !== undefined) {
        const names = normalizeBehaviorNames(body.behaviorNames);
        if (!names.ok) return sendJson(res, 400, { error: names.error });
        behaviorNames = names.names;
      }
      const previousIds = new Set((api.lordSkillCatalog || []).map((row) => Number(row.id)));
      const issued = acceptIncomingSkillIds(parsed.list, previousIds, readSkillIdSeq(dbLoadSkillIdSeq()));
      if (!issued.ok) return sendJson(res, 400, { error: issued.error });
      const nextIds = new Set(parsed.list.map((row) => row.id));
      const blocked = boundSkillConflicts(api.lordCatalog, [...nextIds]);
      if (blocked.length) {
        const text = blocked.map((row) => `${row.name}（${row.ids.join('、')}）`).join('，');
        return sendJson(res, 400, { error: `这些技能仍被主公占用：${text}` });
      }
      api.lordSkillCatalog = parsed.list;
      dbSaveLordSkills(api.lordSkillCatalog);
      dbSaveSkillIdSeq(issued.seq);
      if (behaviorNames) dbSaveBehaviorNames(behaviorNames);
      console.log(`[后台] 技能库已保存，共 ${api.lordSkillCatalog.length} 条`);
      return sendJson(res, 200, skillAdminPayload());
    }

    if (method === 'POST' && p === '/skills/reset') {
      resetLordsAndSkills();
      console.log(`[后台] 技能库和主公名单已恢复为默认 ${api.lordSkillCatalog.length} 条`);
      return sendJson(res, 200, skillAdminPayload());
    }

    if (method === 'GET' && p === '/draw-rates') {
      return sendJson(res, 200, { rates: api.drawRates });
    }

    if (method === 'PUT' && p === '/draw-rates') {
      const body = await readJsonBody(req, 64 * 1024);
      const parsed = normalizeDrawRates(body.rates ?? body);
      if (!parsed.ok) return sendJson(res, 400, { error: parsed.error });
      api.drawRates = applyCatalogLordNames(parsed.rates);
      dbSaveDrawRates(api.drawRates);
      console.log('[后台] 抽卡概率已保存');
      return sendJson(res, 200, { rates: api.drawRates });
    }

    if (method === 'POST' && p === '/draw-rates/reset') {
      api.drawRates = defaultDrawRates();
      dbSaveDrawRates(api.drawRates);
      console.log('[后台] 抽卡概率已恢复默认');
      return sendJson(res, 200, { rates: api.drawRates });
    }

    if (method === 'GET' && p === '/bots') {
      return sendJson(res, 200, botAdminPayload());
    }

    if (method === 'PUT' && p === '/bots') {
      const body = await readJsonBody(req, 256 * 1024);
      const parsed = normalizeBotSchemeStore(body);
      if (!parsed.ok) return sendJson(res, 400, { error: parsed.error });
      api.botSchemes = parsed.schemes;
      if (body.weights !== undefined) {
        const parsedWeights = normalizeBotConfig(body.weights);
        if (!parsedWeights.ok) return sendJson(res, 400, { error: parsedWeights.error });
        api.botWeights = parsedWeights.config;
      }
      if (body.roster !== undefined) api.botRoster = body.roster;
      dbSaveBotConfig({ schemes: api.botSchemes, weights: api.botWeights, roster: api.botRoster });
      console.log(`[后台] 机器人方案已保存，共 ${parsed.schemes.length} 份`);
      return sendJson(res, 200, botAdminPayload());
    }

    if (method === 'POST' && p === '/bots/reset') {
      const schemes = defaultBotSchemes();
      api.botSchemes = schemes;
      api.botWeights = defaultBotConfig();
      api.botRoster = [];
      dbSaveBotConfig({ schemes, weights: api.botWeights, roster: [] });
      console.log('[后台] 机器人方案已恢复默认');
      return sendJson(res, 200, botAdminPayload());
    }

    if (method === 'POST' && p === '/bots/log-toggle') {
      const body = await readJsonBody(req, 8 * 1024);
      const enabled = typeof api.setBotLogEnabled === 'function' ? api.setBotLogEnabled(body.enabled !== false) : true;
      console.log(`[后台] 机器人日志${enabled ? '已开启' : '已关闭'}`);
      return sendJson(res, 200, botAdminPayload());
    }

    if (method === 'POST' && p === '/bots/logs/clear') {
      const result = typeof api.clearBotLogs === 'function' ? api.clearBotLogs() : { ok: true, removed: 0 };
      const usage = typeof api.botLogUsage === 'function' ? api.botLogUsage() : { bytes: 0, files: 0 };
      console.log(`[后台] 机器人日志已清空，共 ${result.removed} 个文件`);
      return sendJson(res, 200, { ok: true, removed: result.removed, logBytes: Math.max(0, Math.floor(Number(usage.bytes) || 0)) });
    }

    if (method === 'GET' && p === '/players') {
      const users = api.accounts && api.accounts.users;
      const players = pickPlayers(users, url.searchParams.get('q') || '', 500).map(playerSummary);
      return sendJson(res, 200, { players });
    }

    const playerRoute = p.match(/^\/players\/(\d+)(?:\/(premium|generals|tokens|restrictions|tutorial|delete|beta))?$/);
    if (playerRoute) {
      const uid = Number(playerRoute[1]);
      const user = playerByUid(uid);
      if (!user) return sendJson(res, 404, { error: '没有这个玩家' });
      const action = playerRoute[2] || '';
      if (!action && method === 'GET') return sendJson(res, 200, { player: playerDossier(user) });
      if (method !== 'POST' || !action) return sendJson(res, 404, { error: '未知接口' });
      const body = await readJsonBody(req, 8 * 1024);
      if (action === 'delete') {
        const hit = api.findUserByUid(uid);
        if (!hit) return sendJson(res, 404, { error: '没有这个玩家' });
        dropBannedSessions(uid);
        if (typeof api.revokeTokensOfUser === 'function') api.revokeTokensOfUser(hit.key);
        delete api.accounts.users[hit.key];
        api.saveAccounts();
        deletePlayerRecords(uid);
        if (typeof api.forgetLordPick === 'function') api.forgetLordPick(uid);
        console.log(`[后台] ${adminUser} 删除了账号 ${user.name}(${uid})`);
        return sendJson(res, 200, { ok: true });
      }
      if (action === 'restrictions') {
        const loginBanned = body && typeof body.loginBanned === 'boolean' ? body.loginBanned : null;
        const chatBanned = body && typeof body.chatBanned === 'boolean' ? body.chatBanned : null;
        if (loginBanned == null && chatBanned == null) {
          return sendJson(res, 400, { error: '请选择禁止登录或禁止发言' });
        }
        if (loginBanned != null) user.loginBanned = loginBanned;
        if (chatBanned != null) user.chatBanned = chatBanned;
        if (user.loginBanned) {
          const hit = api.findUserByUid(uid);
          if (hit && typeof api.revokeTokensOfUser === 'function') api.revokeTokensOfUser(hit.key);
          dropBannedSessions(uid);
        }
        api.saveAccounts();
        const parts = [];
        if (loginBanned != null) parts.push(loginBanned ? '禁止登录' : '允许登录');
        if (chatBanned != null) parts.push(chatBanned ? '禁止发言' : '允许发言');
        console.log(`[后台] ${adminUser} 对 ${user.name}(${uid}) ${parts.join('、')}`);
        return sendJson(res, 200, { player: playerDossier(user) });
      }
      if (action === 'tutorial') {
        if (!body || typeof body.tutorialDone !== 'boolean') {
          return sendJson(res, 400, { error: '请选择是否完成引导' });
        }
        user.tutorialDone = body.tutorialDone;
        api.saveAccounts();
        console.log(`[后台] ${adminUser} 把 ${user.name}(${uid}) 的引导状态改为${body.tutorialDone ? '已完成' : '未完成'}`);
        return sendJson(res, 200, { player: playerDossier(user) });
      }
      if (action === 'beta') {
        if (!body || typeof body.betaAccess !== 'boolean') {
          return sendJson(res, 400, { error: '请选择是否开启内测资格' });
        }
        user.betaAccess = body.betaAccess;
        api.saveAccounts();
        console.log(`[后台] ${adminUser} 把 ${user.name}(${uid}) 的内测资格改为${body.betaAccess ? '开启' : '关闭'}`);
        return sendJson(res, 200, { player: playerDossier(user) });
      }
      if (action === 'premium') {
        const premium = clampAdminAmount(body && body.premium, ADMIN_PREMIUM_MAX);
        if (premium == null) return sendJson(res, 400, { error: '元宝需要是 0 到 1000000000 的整数' });
        user.premium = premium;
        api.saveAccounts();
        if (typeof api.sendPremiumNow === 'function') api.sendPremiumNow(uid);
        console.log(`[后台] ${adminUser} 把 ${user.name}(${uid}) 的元宝改为 ${premium}`);
        return sendJson(res, 200, { player: playerDossier(user) });
      }
      if (action === 'generals' && body && body.op === 'unlock-all') {
        const portraits = missingPortraits(api.lordCatalog, loadGeneralRecord(uid));
        const added = grantOwnedGenerals(uid, portraits);
        if (!added) return sendJson(res, 400, { error: '这名玩家已经拥有全部主公' });
        console.log(`[后台] ${adminUser} 为 ${user.name}(${uid}) 解锁了 ${added} 名主公`);
        return sendJson(res, 200, { player: playerDossier(user), unlocked: added });
      }
      const lord = catalogPortrait(api.lordCatalog, body && body.portrait);
      if (!lord) return sendJson(res, 400, { error: '主公名单里没有这一位' });
      if (action === 'generals') {
        const op = body.op === 'revoke' ? 'revoke' : body.op === 'unlock' ? 'unlock' : '';
        if (!op) return sendJson(res, 400, { error: '请选择解锁或收回' });
        const changed = op === 'unlock'
          ? grantOwnedGeneral(uid, lord.portrait)
          : revokeOwnedGeneral(uid, lord.portrait);
        if (!changed) {
          return sendJson(res, 400, {
            error: op === 'unlock' ? '这名玩家已经拥有该主公' : '这名玩家没有该主公',
          });
        }
        console.log(`[后台] ${adminUser} ${op === 'unlock' ? '解锁' : '收回'}了 ${user.name}(${uid}) 的主公 ${lord.name}`);
        return sendJson(res, 200, { player: playerDossier(user) });
      }
      const count = clampAdminAmount(body && body.count, ADMIN_TOKEN_MAX);
      if (count == null) return sendJson(res, 400, { error: '信物需要是 0 到 9999 的整数' });
      setOwnedTokenCount(uid, lord.portrait, count);
      console.log(`[后台] ${adminUser} 把 ${user.name}(${uid}) 的${lord.name}信物改为 ${count}`);
      return sendJson(res, 200, { player: playerDossier(user) });
    }

    if (method === 'GET' && p === '/starter-general') {
      return sendJson(res, 200, starterGeneralPayload());
    }

    if (method === 'PUT' && p === '/starter-general') {
      const body = await readJsonBody(req, 64 * 1024);
      const id = String((body && body.id) || '');
      if (!generalById(id)) return sendJson(res, 400, { error: '请从主公名单里选择赠送的主公' });
      api.starterGeneralId = id;
      dbSaveStarterGeneralId(id);
      const general = generalById(id);
      console.log(`[后台] 新用户赠送主公已设为${general.name}`);
      return sendJson(res, 200, starterGeneralPayload());
    }

    return sendJson(res, 404, { error: '未知接口' });
  } catch (err) {
    const code = err.message === 'too-large' ? 413 : 400;
    const error = err.message === 'bad-json'
      ? '请求体不是合法 JSON'
      : err.message === 'too-large'
        ? '文件过大'
        : '请求处理失败';
    return sendJson(res, code, { error });
  }
}

/* BEGIN API */
Object.assign(api, {
  applyAdminConfig,
  adminAnalytics,
  adminState,
  findMap,
  npcAdminPayload,
  broadcastNpcRules,
  adminTokenFrom,
  adminLoginBlock,
  noteAdminLoginFail,
  handleAdminApi,
  handleHttp,
  hiddenMapAssets() {
    return loadHiddenMapAssets();
  },
});
/* END API */

export const wsHandlers = {};
export const httpClaims = [{ method: '*', pathname: '/api/admin', prefix: true }];
export function handleHttp(req, res, url) {
  if (!url.pathname.startsWith('/api/admin')) return false;
  handleAdminApi(req, res, url);
  return true;
}
