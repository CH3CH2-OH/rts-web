import {
  api, state, send, broadcast, inRoom, forEachRoom, currentRoom, currentRoomId,
  rooms, roomDrafts, ruleSets, sessions, sendJson, readJsonBody, roomContext, gate, publishBinding,
} from '../runtime.js';
import { replayNote } from '../replayFormat.js';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { UNIT_LABELS, UNIT_TYPES, unitTypeOf } from '../unitTypes.js';
import { createdLevelNumbers, ensureLevelMarkers, normalizeDecorGrid } from '../../client/js/decor.js';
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
} from '../db/index.js';
import { factionRootFrom, hegemonyWinnerFromOwners } from '../hegemony.js';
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
  schemeCooldownMsOf,
  schemeDurationMsOf,
  normalizeShop,
  DEFENSE_LEVEL_CAP,
  rebelPriceLevelCost,
  rebelPriceUpgradeCost,
} from '../config-defaults.js';
import { buildingProduction, cityOutputAfterDecay, scaleCountByFactor, withCityDailyFloor } from '../production.js';

const SCHEME_CONFIG_FILE = path.join(DATA_DIR, 'shogunate-schemes.json');

const SCHEME_LABEL = Object.fromEntries(SHOGUNATE_SKILLS.map((item) => [item.key, item.name]));

const SCHEME_COOLDOWN_KEYS = ['block', 'intel', 'steal', 'incite', 'fire', 'publicity'];
const SCHEME_ACTIVE_KEYS = ['intel', 'steal', 'incite', 'fire'];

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

function writeSchemeProfile(scheme = api.config.draft.scheme) {
  try {
    fs.mkdirSync(path.dirname(SCHEME_CONFIG_FILE), { recursive: true });
    fs.writeFileSync(SCHEME_CONFIG_FILE, `${JSON.stringify(buildSchemeProfile(scheme), null, 2)}\n`, 'utf8');
    return SCHEME_CONFIG_FILE;
  } catch (err) {
    console.error('[计谋] 写入配置文件失败：', err);
    return '';
  }
}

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

function lockSchemeCooldowns(scheme, base) {
  const next = scheme && typeof scheme === 'object' ? scheme : {};
  const from = base && typeof base === 'object' ? base : {};
  for (const key of SCHEME_COOLDOWN_KEYS) {
    if (next[key] && typeof next[key] === 'object' && from[key]) {
      const src = from[key];
      if (src.cooldownMs !== undefined && src.cooldownMs !== null && src.cooldownMs !== '') {
        next[key].cooldownMs = Math.max(0, Math.round(Number(src.cooldownMs) || 0));
      } else {
        delete next[key].cooldownMs;
        next[key].cooldownDays = Math.max(0, Math.round(Number(src.cooldownDays) || 0));
      }
      if (src.durationMs !== undefined && src.durationMs !== null && src.durationMs !== '') {
        next[key].durationMs = Math.max(0, Math.round(Number(src.durationMs) || 0));
      }
    }
  }
  return next;
}

function schemeConfigOf(key) {
  const runtime = api.runtimeOf();
  const all = runtime && runtime.scheme && typeof runtime.scheme === 'object' ? runtime.scheme : {};
  const item = all[key] && typeof all[key] === 'object' ? all[key] : {};
  return item;
}

function schemeCostOf(key) {
  return api.costObjectOf(schemeConfigOf(key).cost);
}

function schemeSkillLabel(key) {
  return SCHEME_LABEL[key] || key;
}

/** 主公代放计谋时免掉计谋资源消耗。「多计并施」仍占用幕府冷却，结果和普通计谋一样立刻送达。 */
function schemeCastPlan(msg) {
  const lordFree = !!(msg && msg.lordFree);
  const followCooldown = !!(msg && msg.followCooldown);
  return {
    lordFree,
    respectCooldown: !lordFree || followCooldown,
    payCost: !lordFree,
    startCooldown: !lordFree || followCooldown,
  };
}

/** 计谋结果立刻送达。冷却结束时刻只决定何时能再次使用，不推迟结果。 */
function schemeOutcomeReadyAt(now) {
  return Number(now) || Date.now();
}

function shogunateDefinition() {
  return api.roomBuildings().find((b) => b && b.id === 'shogunate') || null;
}

function hasShogunate(p) {
  return api.buildingsOf(p).some((entry) => api.buildingIdOf(entry) === 'shogunate');
}

function schemeSkillConfigured(key) {
  const def = shogunateDefinition();
  if (!def || def.enabled === false) return false;
  return Array.isArray(def.skills) && def.skills.includes(key);
}

function cityHasShogunate(p, cityId) {
  const id = String(cityId || '');
  if (!id || !api.playerCities(p).some((city) => city && city.id === id)) return false;
  return api.buildingsOfCity(p, id).some((entry) => api.buildingIdOf(entry) === 'shogunate');
}

function schemeDenySkill(p, key, sourceCityId) {
  if (!schemeSkillConfigured(key)) {
    schemeFailToast(
      p,
      hasShogunate(p) ? `幕府未启用「${schemeSkillLabel(key)}」技能` : '尚未建造幕府，无法使用计谋',
    );
    return true;
  }
  if (!cityHasShogunate(p, sourceCityId)) {
    schemeFailToast(p, '只有建造了幕府的城池才能使用幕府技能');
    return true;
  }
  return false;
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
  if (!data.blocks || typeof data.blocks !== 'object') data.blocks = {};
  if (!data.byBuilding || typeof data.byBuilding !== 'object') data.byBuilding = {};
  if (!data.actives || typeof data.actives !== 'object') data.actives = {};
  if (!Array.isArray(data.results)) data.results = [];
  return data;
}

/** 旧的全局阻断迁到第一座幕府上，之后每座幕府各自开关 */
function ensureBlockRows(p, data) {
  if (!data.blocks || typeof data.blocks !== 'object') data.blocks = {};
  if (data.blockActive) {
    const first = playerShogunates(p)[0];
    const already = Object.values(data.blocks).some((row) => row && (row.blocking || row.active));
    if (first && !already) {
      data.blocks[first.key] = {
        active: true,
        since: Number(data.blockSince) || 0,
        paidDay: Number(data.blockPaidDay) || 0,
      };
    }
    data.blockActive = false;
    data.blockSince = 0;
    data.blockPaidDay = 0;
  }
  return data.blocks;
}

function blockRowOf(blocks, buildingKey) {
  const id = String(buildingKey || '');
  if (!id) return null;
  if (!blocks[id] || typeof blocks[id] !== 'object') {
    blocks[id] = {
      engaged: false,
      blocking: false,
      phase: 'idle',
      remainingMs: 0,
      totalMs: 0,
      runningSince: 0,
      since: 0,
      paidDay: 0,
    };
  }
  return blocks[id];
}

function blockLiveLeft(row, now = Date.now()) {
  if (!row) return 0;
  const base = Math.max(0, Number(row.remainingMs) || 0);
  if (!row.engaged || !row.runningSince || row.phase === 'hold' || row.phase === 'idle') return base;
  return Math.max(0, base - (now - Number(row.runningSince)));
}

function armBlockTimer(uid, buildingKey, row) {
  if (!row || !row.engaged || !row.runningSince) return;
  if (row.phase !== 'duration' && row.phase !== 'cooldown') return;
  const left = blockLiveLeft(row);
  if (left < 1) return;
  const token = (row.timerToken = (Number(row.timerToken) || 0) + 1);
  const timer = setTimeout(() => {
    state.schemeTimers.delete(timer);
    if (!row || row.timerToken !== token) return;
    syncBlockRow(uid, buildingKey, row);
    const player = state.players.get(uid);
    if (player) sendSchemeState(player);
  }, Math.ceil(left));
  state.schemeTimers.add(timer);
}

function blockCityCanAfford(p, cityId, cost) {
  const stock = api.cityStockOf(cityId);
  const honor = Math.max(0, Math.floor(Number(api.resourcesOf(p).honor) || 0));
  const premium = Math.max(0, Math.floor(Number(api.premiumOfUid(p.uid)) || 0));
  const have = {
    money: Math.max(0, Math.floor(Number(stock.money) || 0)),
    food: Math.max(0, Math.floor(Number(stock.food) || 0)),
    troops: Math.max(0, Math.floor(Number(stock.troops) || 0)),
    honor,
    premium,
  };
  for (const key of ['money', 'food', 'troops', 'honor', 'premium']) {
    if (Math.round(Number(cost[key]) || 0) > have[key]) return false;
  }
  return true;
}

function payBlockFromCity(p, cityId, cost) {
  const stock = api.cityStockOf(cityId);
  for (const key of ['money', 'food', 'troops']) {
    const need = Math.round(Number(cost[key]) || 0);
    if (need <= 0) continue;
    stock[key] = Math.max(0, Math.floor(Number(stock[key]) || 0) - need);
  }
  const honorNeed = Math.round(Number(cost.honor) || 0);
  if (honorNeed > 0) {
    const res = api.resourcesOf(p);
    res.honor = Math.max(0, Math.floor(Number(res.honor) || 0) - honorNeed);
  }
  const premiumNeed = Math.round(Number(cost.premium) || 0);
  if (premiumNeed > 0) {
    api.payCost(p.uid, { money: 0, food: 0, troops: 0, honor: 0, premium: premiumNeed });
  }
}

/** 冷却走完后若这座城付得起开启消耗，就扣费并开始下一轮持续时间；不够则暂停，等玩家补足后再手动开启。 */
function renewBlockAfterCooldown(uid, buildingKey, row, now) {
  const duration = schemeDurationMs('block');
  const cost = schemeCostOf('block');
  const p = state.players.get(uid);
  const office = p ? officeOf(p, buildingKey) : null;
  const cityId = office ? String(office.cityId || '') : '';
  const affordable = !!(p && cityId && blockCityCanAfford(p, cityId, cost));
  row.timerToken = (Number(row.timerToken) || 0) + 1;
  if (affordable) {
    payBlockFromCity(p, cityId, cost);
    row.needsPay = false;
    row.since = now;
    row.paidDay = state.day;
    row.engaged = true;
    if (duration > 0) {
      row.phase = 'duration';
      row.blocking = true;
      row.remainingMs = duration;
      row.totalMs = duration;
      row.runningSince = now;
      armBlockTimer(uid, buildingKey, row);
    } else {
      row.phase = 'hold';
      row.blocking = true;
      row.remainingMs = 0;
      row.totalMs = 0;
      row.runningSince = 0;
    }
    if (typeof api.broadcastResources === 'function') api.broadcastResources();
    const cityName = office.cityName ? `${office.cityName}的` : '这座城的';
    if (p.ws) send(p.ws, { t: 'toast', text: `冷却结束，${cityName}库存足够，阻断已再次开启` });
    console.log(`[计谋] ${p.name} 幕府 ${buildingKey} 冷却结束，自动再次开启阻断，支付 ${api.costTextOf(cost)}`);
    return row;
  }
  row.needsPay = true;
  row.engaged = false;
  row.blocking = false;
  row.runningSince = 0;
  if (duration > 0) {
    row.phase = 'duration';
    row.remainingMs = duration;
    row.totalMs = duration;
  } else {
    row.phase = 'hold';
    row.remainingMs = 0;
    row.totalMs = 0;
  }
  if (p && p.ws) send(p.ws, { t: 'toast', text: '冷却结束，这座城的库存不足，阻断已暂停' });
  return row;
}

/** 开关打开时倒计时才走。持续时间走完后进入冷却；冷却走完后按这座城的库存决定是否再开一轮。关闭时只冻结剩余时间。 */
function syncBlockRow(uid, buildingKey, row, now = Date.now()) {
  if (!row) return row;
  if (!row.phase) {
    if (row.active) {
      const until = Number(row.until) || 0;
      const left = until > now ? until - now : 0;
      if (until > 0 && left > 0) {
        row.phase = 'duration';
        row.engaged = true;
        row.blocking = true;
        row.remainingMs = left;
        row.totalMs = Number(row.durationMs) || left;
        row.runningSince = now;
      } else if (!until) {
        row.phase = 'hold';
        row.engaged = true;
        row.blocking = true;
        row.runningSince = 0;
      } else {
        row.phase = 'idle';
        row.engaged = false;
        row.blocking = false;
      }
    } else {
      row.phase = row.phase || 'idle';
      row.engaged = false;
      row.blocking = false;
    }
  }
  if (!row.engaged || row.phase === 'idle' || row.phase === 'hold') return row;
  const left = blockLiveLeft(row, now);
  if (left >= 1) {
    row.remainingMs = left;
    row.runningSince = now;
    armBlockTimer(uid, buildingKey, row);
    return row;
  }
  if (row.phase === 'duration') {
    const cool = cooldownDurationMs('block');
    if (cool > 0) {
      row.phase = 'cooldown';
      row.blocking = false;
      row.engaged = true;
      row.remainingMs = cool;
      row.totalMs = cool;
      row.runningSince = now;
      row.needsPay = false;
      armBlockTimer(uid, buildingKey, row);
      return row;
    }
  }
  if (row.phase === 'cooldown') return renewBlockAfterCooldown(uid, buildingKey, row, now);
  row.phase = 'idle';
  row.engaged = false;
  row.blocking = false;
  row.remainingMs = 0;
  row.totalMs = 0;
  row.runningSince = 0;
  return row;
}

function blockEffectOn(uid, buildingKey, row, now = Date.now()) {
  syncBlockRow(uid, buildingKey, row, now);
  if (!row || !row.engaged || !row.blocking) return false;
  if (row.phase === 'hold') return true;
  return row.phase === 'duration' && blockLiveLeft(row, now) > 0;
}

function anyBlockActive(p) {
  const data = schemeStateOf(p.uid);
  const blocks = ensureBlockRows(p, data);
  for (const [key, row] of Object.entries(blocks)) {
    if (blockEffectOn(p.uid, key, row)) return true;
  }
  return false;
}

function playerShogunates(p) {
  const list = api.buildingsOf(p);
  if (typeof api.ensureShogunateKeys === 'function') api.ensureShogunateKeys(list);
  const cities = new Map((api.playerCities(p) || []).map((city) => [city && city.id, city && city.name]));
  const offices = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object' || api.buildingIdOf(entry) !== 'shogunate') continue;
    const cityId = entry.cityId || (api.playerCity(p) && api.playerCity(p).id) || '';
    offices.push({
      key: entry.key,
      cityId,
      cityName: cities.get(cityId) || '',
      index: offices.length + 1,
    });
  }
  return offices;
}

function officeOf(p, buildingKey) {
  const key = String(buildingKey || '');
  if (!key) return null;
  return playerShogunates(p).find((office) => office.key === key) || null;
}

function cooldownBucket(data, buildingKey) {
  const id = String(buildingKey || '');
  if (!data.byBuilding || typeof data.byBuilding !== 'object') data.byBuilding = {};
  if (!id) return data.cooldowns;
  if (!data.byBuilding[id] || typeof data.byBuilding[id] !== 'object') data.byBuilding[id] = {};
  return data.byBuilding[id];
}

function schemeDayMs() {
  return Math.max(1000, Number(api.cfg().daySeconds) * 1000);
}

function cooldownDurationMs(key) {
  const defaults = { block: 0, intel: 20000, steal: 20000, incite: 30000, fire: 30000, publicity: 20000 };
  return schemeCooldownMsOf(schemeConfigOf(key), null, api.cfg().daySeconds, defaults[key] || 0);
}

/** 0 表示这招计谋没有持续时间。 */
function schemeDurationMs(key) {
  return schemeDurationMsOf(schemeConfigOf(key), null, 0);
}

function activeBucket(data, buildingKey) {
  const id = String(buildingKey || '');
  if (!data.actives || typeof data.actives !== 'object') data.actives = {};
  if (!data.actives[id] || typeof data.actives[id] !== 'object') data.actives[id] = {};
  return data.actives[id];
}

function readActive(bucket, key, now = Date.now()) {
  const raw = bucket ? bucket[key] : null;
  if (!raw || typeof raw !== 'object') return null;
  const until = Number(raw.until) || 0;
  if (until <= now) return null;
  return {
    until,
    totalMs: Math.max(0, Number(raw.totalMs) || 0),
    startedAt: Number(raw.startedAt) || until,
  };
}

function rememberSchemeTimer(uid, delayMs) {
  const wait = Math.max(0, Math.round(Number(delayMs) || 0));
  const timer = setTimeout(() => {
    state.schemeTimers.delete(timer);
    const player = state.players.get(uid);
    if (player) sendSchemeState(player);
  }, wait);
  state.schemeTimers.add(timer);
}

/** 成功后进入有效状态。持续时间为 0 时不记录。 */
function startSchemeActive(uid, key, buildingKey) {
  const totalMs = schemeDurationMs(key);
  if (totalMs <= 0) return null;
  const startedAt = Date.now();
  const record = { startedAt, until: startedAt + totalMs, totalMs };
  activeBucket(schemeStateOf(uid), buildingKey)[key] = record;
  rememberSchemeTimer(uid, totalMs);
  return record;
}

/** 每座幕府、每种技能一条自己的结束时刻。旧数据只有「冷却到第几天」时，按那天换算一次 */
function readCooldown(bucket, key) {
  const raw = bucket ? bucket[key] : null;
  if (!raw) return null;
  if (typeof raw === 'object') {
    const readyAt = Number(raw.readyAt) || 0;
    const totalMs = Math.max(0, Number(raw.totalMs) || 0);
    if (readyAt <= Date.now()) return null;
    return {
      readyAt,
      totalMs: totalMs || Math.max(1, readyAt - Date.now()),
      startedAt: Number(raw.startedAt) || readyAt - totalMs,
    };
  }
  const untilDay = Number(raw) || 0;
  if (untilDay <= state.day) return null;
  const left = msUntilDayStart(untilDay);
  if (left <= 0) return null;
  const totalMs = cooldownDurationMs(key) || left;
  return { readyAt: Date.now() + left, totalMs, startedAt: Date.now() + left - totalMs };
}

function schemeCooldownMsLeft(uid, key, buildingKey) {
  const data = schemeStateOf(uid);
  const bucket = buildingKey ? cooldownBucket(data, buildingKey) : data.cooldowns;
  const record = readCooldown(bucket, key);
  if (!record) return 0;
  return Math.max(0, record.readyAt - Date.now());
}

function schemeCooldownDaysLeft(uid, key, buildingKey) {
  const left = schemeCooldownMsLeft(uid, key, buildingKey);
  if (left <= 0) return 0;
  return Math.max(1, Math.ceil(left / schemeDayMs()));
}

function schemeCooldownUntilDay(uid, key, buildingKey) {
  const leftDays = schemeCooldownDaysLeft(uid, key, buildingKey);
  return leftDays > 0 ? state.day + leftDays : 0;
}

function msUntilDayStart(targetDay) {
  const dayMs = schemeDayMs();
  const base = Number(state.dayStartedAt) || Date.now();
  return Math.max(0, base + (targetDay - state.day) * dayMs - Date.now());
}

/** 从这一次释放开始算完整冷却，不和别的幕府共用结束时刻 */
function startSchemeCooldown(uid, key, buildingKey) {
  const totalMs = cooldownDurationMs(key);
  const data = schemeStateOf(uid);
  const bucket = buildingKey ? cooldownBucket(data, buildingKey) : data.cooldowns;
  const startedAt = Date.now();
  if (totalMs <= 0) {
    bucket[key] = 0;
    return { readyAt: startedAt, totalMs: 0, startedAt };
  }
  const record = { readyAt: startedAt + totalMs, totalMs, startedAt };
  bucket[key] = record;
  return record;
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
    fireOxSpent: result.fireOxSpent === true,
    fireWallSpent: result.fireWallSpent === true,
    claimable: !!result.claimable,
    claimed: !!result.claimed,
    readyAt: Number(result.readyAt) || 0,
    buildingKey: result.buildingKey || '',
    officeLabel: result.officeLabel || '',
    replay: !!result.replay,
  };
}

function schemeStatePayload(p) {
  const data = schemeStateOf(p.uid);
  const offices = playerShogunates(p);
  const blocks = ensureBlockRows(p, data);
  const dayMs = schemeDayMs();
  const cooldowns = {};
  const actives = {};
  const blockMap = {};
  for (const office of offices) {
    const bucket = cooldownBucket(data, office.key);
    const activeBag = activeBucket(data, office.key);
    cooldowns[office.key] = {};
    actives[office.key] = {};
    const row = blocks[office.key] || {};
    syncBlockRow(p.uid, office.key, row);
    const left = blockLiveLeft(row);
    const blocking = row.phase === 'hold'
      ? !!row.engaged && !!row.blocking
      : row.phase === 'duration' && !!row.engaged && left > 0;
    blockMap[office.key] = {
      active: blocking,
      engaged: !!row.engaged,
      blocking,
      phase: row.phase || 'idle',
      remainingMs: left,
      totalMs: Number(row.totalMs) || 0,
      running: !!row.engaged && (row.phase === 'duration' || row.phase === 'cooldown'),
      asOf: Date.now(),
      since: Number(row.since) || 0,
      paidDay: Number(row.paidDay) || 0,
      needsPay: !!row.needsPay,
    };
    for (const key of SCHEME_ACTIVE_KEYS) {
      const record = readActive(activeBag, key);
      const configuredMs = schemeDurationMs(key);
      const remainingMs = record ? Math.max(0, record.until - Date.now()) : 0;
      actives[office.key][key] = {
        durationMs: configuredMs,
        remainingMs,
        until: record ? record.until : 0,
        totalMs: record ? record.totalMs : configuredMs,
        startedAt: record ? record.startedAt : 0,
      };
    }
    for (const key of SCHEME_COOLDOWN_KEYS) {
      const record = readCooldown(bucket, key);
      const configuredMs = cooldownDurationMs(key);
      const remainingMs = record ? Math.max(0, record.readyAt - Date.now()) : 0;
      cooldowns[office.key][key] = {
        cooldownMs: configuredMs,
        remainingDays: remainingMs > 0 ? Math.max(1, Math.ceil(remainingMs / dayMs)) : 0,
        remainingMs,
        readyAt: record ? record.readyAt : 0,
        totalMs: record ? record.totalMs : configuredMs,
        startedAt: record ? record.startedAt : 0,
      };
    }
  }
  const recentIntel = data.results
    .filter((item) => item && item.kind === 'intel' && item.ok === true && item.targetCityId)
    .slice(-8)
    .map((item) => ({
      cityId: String(item.targetCityId || ''),
      intel: item.intel || null,
      at: Number(item.readyAt) || 0,
    }));
  return {
    t: 'scheme-state',
    now: Date.now(),
    day: state.day,
    config: api.cfg().scheme,
    offices,
    recentIntel,
    block: {
      active: Object.values(blockMap).some((row) => row.active),
      since: 0,
      paidDay: 0,
    },
    blocks: blockMap,
    cooldowns,
    actives,
    pendingClaims: data.results.filter((item) => item.claimable && !item.claimed).length,
    daggerCities: typeof api.lordDaggerCities === 'function' ? api.lordDaggerCities(p.uid) : [],
    daggerSuccessRate: typeof api.lordDaggerSuccessRate === 'function' ? api.lordDaggerSuccessRate(p.uid) : 50,
  };
}

function sendSchemeState(p) {
  if (p && p.bot === true && typeof api.refreshMatchBotFacts === 'function') api.refreshMatchBotFacts();
  if (p && p.ws) send(p.ws, schemeStatePayload(p));
}

function schemeFailToast(p, text) {
  if (!p || !p.ws) return false;
  send(p.ws, { t: 'scheme-fail', text });
  send(p.ws, { t: 'toast', text });
  return false;
}

function burnRandomBuilding(cityId, options = {}) {
  const id = String(cityId || '');
  const city = api.mapCities().find((item) => item && String(item.id) === id) || null;
  if (!city) return { ok: false, text: '没有这座城' };
  const ownerUid = state.cityOwners.get(id);
  const target = ownerUid ? (state.players.get(ownerUid) || api.relationProfile(ownerUid)) : null;
  const neutral = target ? null : (state.neutralCities.get(id) || null);
  if (!options.ignoreBlock && target && targetHasBlock(target)) {
    return { ok: false, text: `${city.name} 已开启阻断` };
  }
  const full = target
    ? api.buildingsOf(target)
    : (neutral && Array.isArray(neutral.buildings) ? neutral.buildings : []);
  const list = target ? api.buildingsOfCity(target, id) : full;
  if (!list.length) return { ok: false, text: `${city.name} 没有可焚毁的建筑` };
  const chosen = list[Math.floor(Math.random() * list.length)];
  const fullIndex = full.indexOf(chosen);
  if (fullIndex < 0) return { ok: false, text: `${city.name} 的建筑已不存在` };
  const [removed] = full.splice(fullIndex, 1);
  const def = api.roomBuildings().find((item) => item && item.id === api.buildingIdOf(removed));
  const name = (removed && removed.name) || (def && def.name) || '建筑';
  const owner = target ? state.players.get(target.uid) : null;
  if (owner) owner.dailyOutput = api.dailyProductionOf(owner);
  if (target) notifySchemeTarget(target, `你的城池 ${city.name} 的「${name}」被焚毁`);
  api.broadcastResources();
  return { ok: true, name, cityName: city.name || '城池' };
}

function schemeTargetByCity(p, cityId) {
  if (!cityId) return null;
  const city = api.mapCities().find((item) => item.id === cityId) || null;
  if (!city) return null;
  if (api.playerCities(p).some((item) => item.id === cityId)) return { own: true, city: null, target: p, neutral: null };
  for (const target of api.activeRoundParticipants()) {
    if (target.uid === p.uid) continue;
    const owned = api.playerCities(target).find((item) => item.id === cityId);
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
      level: api.cityLevelOf(city),
      troops: 0,
      buildings: [],
    },
  };
}

function targetHasBlock(target) {
  return !!target && anyBlockActive(target);
}

function sameActor(left, right) {
  return left !== undefined && left !== null && left !== '' && String(left) === String(right);
}

/** 图穷匕见不能打自己的领主、自己的附庸或内阁，也不能打同一领主下的内阁成员。 */
function daggerAllegianceBlock(casterUid, targetUid) {
  if (!casterUid || !targetUid || String(casterUid) === String(targetUid)) return '';
  if (typeof api.vassalLordOf !== 'function') return '';
  const casterLord = api.vassalLordOf(casterUid);
  const targetLord = api.vassalLordOf(targetUid);
  const targetCabinet = typeof api.isCabinetMember === 'function' && api.isCabinetMember(targetUid);
  if (sameActor(casterLord, targetUid)) return '不能对领主的城池使用「图穷匕见」';
  if (sameActor(targetLord, casterUid)) {
    return targetCabinet
      ? '不能对内阁成员的城池使用「图穷匕见」'
      : '不能对附庸的城池使用「图穷匕见」';
  }
  if (sameActor(casterLord, targetLord) && targetCabinet) return '不能对内阁成员的城池使用「图穷匕见」';
  return '';
}

function scheduleSchemeResult(uid, result) {
  const data = schemeStateOf(uid);
  const id = `SR-${state.nextSchemeResultId++}`;
  const fallback = cooldownDurationMs(result.kind);
  const readyAt = Number(result.readyAt) > 0 ? Number(result.readyAt) : Date.now() + fallback;
  const delayMs = Math.max(0, readyAt - Date.now());
  const entry = { ...result, id, readyAt, delivered: false, claimed: false, replay: false };
  data.results.push(entry);
  const timer = setTimeout(() => {
    state.schemeTimers.delete(timer);
    deliverSchemeResult(uid, id);
  }, delayMs);
  state.schemeTimers.add(timer);
  return entry;
}

function grantPublicityHonor(uid, result) {
  if (!result || result.kind !== 'publicity' || !result.ok || result.granted) return;
  result.granted = true;
  const amount = Math.max(0, Math.round(Number(result.honor) || 0));
  if (!amount) return;
  const p = state.players.get(uid);
  if (!p) return;
  const res = api.resourcesOf(p);
  res.honor = (Number(res.honor) || 0) + amount;
  state.roundResources.set(p.uid, res);
  api.broadcastResources();
  if (typeof api.checkHonorVictory === 'function') api.checkHonorVictory();
}

function deliverSchemeResult(uid, resultId, replay = false) {
  const data = schemeStateOf(uid);
  const result = data.results.find((item) => item.id === resultId);
  if (!result || result.claimed) return false;
  grantPublicityHonor(uid, result);
  const p = state.players.get(uid);
  if (!p || !p.ws) return false;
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
  const now = Date.now();
  for (const result of [...data.results]) {
    if (!result.delivered) {
      if ((Number(result.readyAt) || 0) > now) continue;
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

function schemeBlockToggle(p, msg) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return schemeFailToast(p, '不在本局对局中，不能使用计谋');
  }
  const office = officeOf(p, msg && msg.buildingKey);
  if (!office) return schemeFailToast(p, '这座幕府不存在');
  if (schemeDenySkill(p, 'block', office.cityId)) return;
  const data = schemeStateOf(p.uid);
  const row = blockRowOf(ensureBlockRows(p, data), office.key);
  syncBlockRow(p.uid, office.key, row);
  if (row.engaged) {
    const left = blockLiveLeft(row);
    row.remainingMs = row.phase === 'hold' ? 0 : left;
    row.runningSince = 0;
    row.engaged = false;
    row.blocking = false;
    row.timerToken = (Number(row.timerToken) || 0) + 1;
    sendSchemeState(p);
    const paused = row.phase === 'duration' || row.phase === 'cooldown';
    send(p.ws, { t: 'toast', text: paused ? '阻断已关闭，倒计时已暂停' : '这座幕府的阻断已关闭' });
    return;
  }
  if (row.needsPay) {
    const cost = schemeCostOf('block');
    if (!blockCityCanAfford(p, office.cityId, cost)) {
      return schemeFailToast(p, `这座城的库存不足，开启阻断需要 ${api.costTextOf(cost)}`);
    }
    payBlockFromCity(p, office.cityId, cost);
    const now = Date.now();
    row.needsPay = false;
    row.engaged = true;
    row.since = now;
    row.paidDay = state.day;
    if (row.phase !== 'duration') row.phase = 'hold';
    row.blocking = true;
    if (row.phase === 'duration') {
      row.runningSince = now;
      if ((Number(row.remainingMs) || 0) < 1) {
        const duration = schemeDurationMs('block');
        row.remainingMs = duration;
        row.totalMs = duration;
      }
      armBlockTimer(p.uid, office.key, row);
    } else {
      row.runningSince = 0;
    }
    api.broadcastResources();
    sendSchemeState(p);
    send(p.ws, { t: 'toast', text: `这座城的库存已足够，阻断已开启（支付 ${api.costTextOf(cost)}）` });
    return;
  }
  if (row.phase === 'duration' || row.phase === 'cooldown') {
    row.engaged = true;
    row.runningSince = Date.now();
    row.blocking = row.phase === 'duration';
    armBlockTimer(p.uid, office.key, row);
    sendSchemeState(p);
    send(p.ws, {
      t: 'toast',
      text: row.phase === 'duration' ? '阻断已继续，持续时间接着走' : '阻断已继续，冷却时间接着走',
    });
    return;
  }
  const cost = schemeCostOf('block');
  if (!api.canAffordCost(p.uid, cost)) {
    return schemeFailToast(p, `资源不足，开启阻断需要 ${api.costTextOf(cost)}`);
  }
  api.payCost(p.uid, cost);
  const now = Date.now();
  const duration = schemeDurationMs('block');
  const cool = cooldownDurationMs('block');
  row.since = now;
  row.paidDay = state.day;
  row.engaged = true;
  row.needsPay = false;
  if (duration > 0) {
    row.phase = 'duration';
    row.blocking = true;
    row.remainingMs = duration;
    row.totalMs = duration;
    row.runningSince = now;
    armBlockTimer(p.uid, office.key, row);
  } else if (cool > 0) {
    row.phase = 'hold';
    row.blocking = true;
    row.remainingMs = 0;
    row.totalMs = 0;
    row.runningSince = 0;
  } else {
    row.phase = 'hold';
    row.blocking = true;
    row.remainingMs = 0;
    row.totalMs = 0;
    row.runningSince = 0;
  }
  api.broadcastResources();
  sendSchemeState(p);
  const durationText = duration > 0 ? `，持续 ${duration} 毫秒` : '';
  send(p.ws, {
    t: 'toast',
    text: `这座幕府的阻断已开启${durationText}（今日已支付 ${api.costTextOf(cost)}，之后每天自动扣除）`,
  });
  console.log(`[计谋] ${p.name} 幕府 ${office.key} 开启阻断，第 ${state.day} 天支付 ${api.costTextOf(cost)}${durationText}`);
}

function settleSchemeBlockDaily(p) {
  const data = schemeStateOf(p.uid);
  const blocks = ensureBlockRows(p, data);
  const cost = schemeCostOf('block');
  let closed = false;
  let paid = false;
  for (const [key, row] of Object.entries(blocks)) {
    if (!blockEffectOn(p.uid, key, row)) continue;
    if (Number(row.paidDay) === state.day) continue;
    if (!api.canAffordCost(p.uid, cost)) {
      row.engaged = false;
      row.blocking = false;
      row.phase = 'idle';
      row.remainingMs = 0;
      row.totalMs = 0;
      row.runningSince = 0;
      row.since = 0;
      row.paidDay = 0;
      closed = true;
      continue;
    }
    api.payCost(p.uid, cost);
    row.paidDay = state.day;
    paid = true;
  }
  if (closed) return { closed: true, text: `粮草/资源不足，阻断已自动关闭（每日需要 ${api.costTextOf(cost)}）` };
  return paid ? { closed: false, text: '' } : null;
}

function intelCityRole(owner, city) {
  if (!owner || !city) return '中立';
  const mainId = api.designatedMainCityId(owner);
  return mainId && city.id === mainId ? '主城' : '副城';
}

function intelDecoyExtra(uid) {
  const known = typeof api.lordDecoyCount === 'function'
    ? Math.max(0, Math.round(Number(api.lordDecoyCount(uid)) || 0))
    : 0;
  let matched = 0;
  let missed = 0;
  for (const march of state.marches.values()) {
    if (!march || march.decoyArmy !== true || Number(march.uid) !== Number(uid)) continue;
    const troops = Math.max(0, Math.floor(Number(march.troops) || 0));
    if (march.uid === uid) matched += troops;
    else missed += troops;
  }
  return missed + Math.max(0, known - matched - missed);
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
        role: intelCityRole(null, city),
      },
      resources: {
        money: 0,
        food: 0,
        troops: Math.max(0, Number(npc.troops) || 0),
        honor: 0,
      },
      daily: { money: 0, food: 0, troops: 0 },
      buildings: (Array.isArray(npc.buildings) ? npc.buildings : []).map((entry) => ({
        id: api.buildingIdOf(entry) || '',
        name: entry.name || (api.roomBuildings().find((b) => b && b.id === api.buildingIdOf(entry)) || {}).name || '建筑',
      })),
      buildingCount: (Array.isArray(npc.buildings) ? npc.buildings : []).length,
      blockActive: false,
    };
  }
  const res = api.resourcesOf(target);
  return {
    city: {
      id: city.id,
      name: city.name,
      color: city.color || '',
      x: city.x,
      y: city.y,
      owner: target.name,
      ownerId: target.id,
      role: intelCityRole(target, city),
    },
    resources: {
      money: Math.max(0, Number(res.money) || 0),
      food: Math.max(0, Number(res.food) || 0),
      troops: Math.max(0, Number(res.troops) || 0) + intelDecoyExtra(target.uid),
      honor: Math.max(0, Number(res.honor) || 0),
      infantry: api.troopCountsOfCity(city.id).infantry,
      archer: api.troopCountsOfCity(city.id).archer,
      cavalry: api.troopCountsOfCity(city.id).cavalry,
    },
    daily: api.dailyProductionOf(target),
    buildings: api.buildingsOf(target).map((entry) => ({
      id: api.buildingIdOf(entry) || '',
      name: entry.name || (api.roomBuildings().find((b) => b && b.id === api.buildingIdOf(entry)) || {}).name || '建筑',
    })),
    buildingCount: api.buildingCountOf(target),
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

function pickInciteFromCity(cityId, want) {
  const counts = api.troopCountsOfCity(cityId);
  const candidates = UNIT_TYPES.filter((type) => (counts[type] || 0) > 0);
  if (!candidates.length || want < 1) return null;
  const unitType = candidates[Math.floor(Math.random() * candidates.length)];
  const amount = Math.min(want, counts[unitType] || 0);
  if (amount < 1) return null;
  return { unitType, amount };
}

function pickInciteNeutral(neutral, want) {
  const units = neutral && neutral.units && typeof neutral.units === 'object' ? neutral.units : null;
  if (units) {
    const candidates = UNIT_TYPES.filter((type) => Math.max(0, Math.round(Number(units[type]) || 0)) > 0);
    if (!candidates.length || want < 1) return null;
    const unitType = candidates[Math.floor(Math.random() * candidates.length)];
    const amount = Math.min(want, Math.max(0, Math.round(Number(units[unitType]) || 0)));
    if (amount < 1) return null;
    return { unitType, amount };
  }
  const available = Math.max(0, Math.round(Number(neutral && neutral.troops) || 0));
  const amount = Math.min(available, want);
  if (amount < 1) return null;
  return { unitType: 'infantry', amount };
}

function runSchemeAction(p, kind, msg) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return schemeFailToast(p, '不在本局对局中，不能使用计谋');
  }
  const requestedKey = String((msg && msg.buildingKey) || '');
  const office = requestedKey
    ? officeOf(p, requestedKey)
    : playerShogunates(p).filter((item) => item.cityId === String((msg && msg.sourceCityId) || '')).length === 1
      ? playerShogunates(p).find((item) => item.cityId === String((msg && msg.sourceCityId) || ''))
      : null;
  if (!office) {
    return schemeFailToast(p, requestedKey ? '这座幕府不存在' : '请选择一座幕府后再使用技能');
  }
  const plan = schemeCastPlan(msg);
  const lordFree = plan.lordFree;
  if (lordFree) {
    if (!hasShogunate(p)) return schemeFailToast(p, '需要先建造谋略府');
  } else if (schemeDenySkill(p, kind, office.cityId)) return false;
  if (plan.respectCooldown) {
    const leftMs = schemeCooldownMsLeft(p.uid, kind, office.key);
    if (leftMs > 0) {
      return schemeFailToast(p, `${schemeSkillLabel(kind)}冷却中，还需 ${leftMs} 毫秒`);
    }
  }
  const targetRef = schemeTargetByCity(p, String(msg.cityId || msg.targetCityId || ''));
  if (!targetRef) return schemeFailToast(p, '找不到目标城池，请重新选择');
  if (targetRef.own) return schemeFailToast(p, '计谋不能对自己的城池使用');
  const { city, target, neutral } = targetRef;
  const targetName = target ? target.name : '中立城';
  // 玩家指定建筑种类。目标城有这座就烧，没有也照常释放，只是不造成影响。
  let fireCityList = null;
  let fireFullList = null;
  let fireBuildingIndex = -1;
  let fireRequestedId = '';
  if (kind === 'fire') {
    fireFullList = target ? api.buildingsOf(target) : Array.isArray(neutral && neutral.buildings) ? neutral.buildings : [];
    fireCityList = target
      ? api.buildingsOfCity(target, city.id)
      : fireFullList;
    if (lordFree && msg.lordRandomFire) {
      if (!fireCityList.length) {
        return schemeFailToast(p, `${city.name} 没有可焚毁的建筑`);
      }
      fireBuildingIndex = Math.floor(Math.random() * fireCityList.length);
    } else if (String(msg.buildingId || '').trim()) {
      fireRequestedId = String(msg.buildingId).trim();
      fireBuildingIndex = fireCityList.findIndex((entry) => api.buildingIdOf(entry) === fireRequestedId);
    } else {
      fireBuildingIndex = Math.floor(Number(msg.buildingIndex));
      if (!fireCityList.length) {
        return schemeFailToast(p, `${city.name} 没有可焚毁的建筑`);
      }
      if (!Number.isInteger(fireBuildingIndex) || fireBuildingIndex < 0 || fireBuildingIndex >= fireCityList.length) {
        return schemeFailToast(p, '请选择要焚毁的建筑');
      }
    }
  }
  let cost = null;
  if (plan.startCooldown) {
    if (plan.payCost) {
      cost = schemeCostOf(kind);
      if (!api.canAffordCost(p.uid, cost)) {
        return schemeFailToast(p, `资源不足，${schemeSkillLabel(kind)}需要 ${api.costTextOf(cost)}`);
      }
      api.payCost(p.uid, cost);
    }
    startSchemeCooldown(p.uid, kind, office.key);
  }
  api.broadcastResources();
  sendSchemeState(p);

  const blocked = msg && msg.lordIgnoreBlock ? false : targetHasBlock(target);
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
        text: `已侦察 ${cityName}（${targetName}，${intelCityRole(target, city)}）`,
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
      const targetRes = api.ensureRoundResources(target.uid);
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
          api.broadcastResources();
          result = {
            kind,
            ok: true,
            title: '盗窃得手',
            text: `从 ${cityName} 偷到 ${stealKind === 'money' ? '钱' : '粮'} ${amount}（目标的 ${percent}%），可立即领取`,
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
      const want = Math.max(0, Math.round(Number(conf.amount) || 0));
      const picked = target ? pickInciteFromCity(city.id, want) : pickInciteNeutral(neutral, want);
      if (!picked) {
        result = failureResult(kind, target, city, `${cityName} 没有可策反的兵`);
      } else {
        const label = UNIT_LABELS[picked.unitType] || '兵';
        if (target) api.addCityTroopKind(city.id, picked.unitType, -picked.amount);
        else if (neutral.units && typeof neutral.units === 'object') {
          const type = picked.unitType;
          neutral.units[type] = Math.max(0, Math.round(Number(neutral.units[type]) || 0) - picked.amount);
          neutral.troops = UNIT_TYPES.reduce(
            (sum, key) => sum + Math.max(0, Math.round(Number(neutral.units[key]) || 0)),
            0,
          );
        } else neutral.troops = Math.max(0, Number(neutral.troops) || 0) - picked.amount;
        api.broadcastResources();
        result = {
          kind,
          ok: true,
          title: '策反成功',
          text: `从 ${cityName} 策反 ${picked.amount} 名${label}，可立即领取`,
          cityName,
          targetName,
          targetCityId: city.id,
          reward: { troops: picked.amount, unitType: picked.unitType },
          claimable: true,
        };
        notifySchemeTarget(target, `你的城池 ${cityName} 被策反，损失 ${picked.amount} 名${label}`);
      }
    }
  } else if (kind === 'fire') {
    const conf = schemeConfigOf('fire');
    const list = fireCityList || [];
    const chosen = fireBuildingIndex >= 0 ? list[fireBuildingIndex] : null;
    if (fireRequestedId && !chosen) {
      const def = api.roomBuildings().find((item) => item && item.id === fireRequestedId);
      const buildingName = (def && def.name) || '建筑';
      result = {
        kind,
        ok: false,
        title: '放火已释放',
        text: `已对 ${cityName} 释放放火，目标没有「${buildingName}」，未造成影响`,
        cityName,
        targetName,
        targetCityId: city.id,
        claimable: false,
      };
    } else {
    const success = !blocked && rollPercent(conf.successRate) && !!chosen;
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
        if (target && typeof api.noteBarracksLost === 'function') {
          api.noteBarracksLost(target.uid, city.id, api.buildingIdOf(removed));
        }
        const def = api.roomBuildings().find((b) => b && b.id === api.buildingIdOf(removed));
        const buildingName = removed.name || (def && def.name) || '建筑';
        const owner = target ? state.players.get(target.uid) : null;
        if (owner) owner.dailyOutput = api.dailyProductionOf(owner);
        api.broadcastResources();
        result = {
          kind,
          ok: true,
          title: '放火得手',
          text: `已焚毁 ${cityName} 的「${buildingName}」`,
          cityName,
          targetName,
          targetCityId: city.id,
          building: { id: api.buildingIdOf(removed) || '', name: buildingName },
          claimable: false,
        };
        notifySchemeTarget(target, `你的城池 ${cityName} 的「${buildingName}」被焚毁`);
        const extra = typeof api.onLordFireSuccess === 'function'
          ? api.onLordFireSuccess(p, { city, target, neutral })
          : null;
        if (extra && extra.burned && target && typeof api.noteBarracksLost === 'function') {
          api.noteBarracksLost(target.uid, city.id, extra.burned.id || '');
        }
        if (extra && extra.spent) {
          result.fireOxSpent = true;
          result.text = extra.burned && extra.burned.name
            ? `${result.text}，火牛破敌额外烧毁「${extra.burned.name}」`
            : `${result.text}，火牛破敌没有再找到可烧毁的建筑`;
        }
        if (extra && extra.fireWallSpent) result.fireWallSpent = true;
      }
    }
    }
  } else {
    return schemeFailToast(p, `未知计谋：${kind}`);
  }

  result.buildingKey = office.key;
  result.officeLabel = `幕府 ${office.index}`;
  result.readyAt = schemeOutcomeReadyAt(Date.now());
  if (result.ok) startSchemeActive(p.uid, kind, office.key);
  replayNote(api.recordReplayAction, p, 'scheme', { name: schemeSkillLabel(kind) });
  scheduleSchemeResult(p.uid, result);
  sendSchemeState(p);
  console.log(
    `[计谋] ${p.name} 对 ${targetName} 的 ${cityName} 使用 ${schemeSkillLabel(kind)}：${
      result.ok ? '成功' : '失败'
    }（${cost ? api.costTextOf(cost) : '主公技能'}）`,
  );
  if (!lordFree && typeof api.noteGoalEvent === 'function') api.noteGoalEvent(p.uid, 'scheme');
  return true;
}

function mapCityById(cityId) {
  const id = String(cityId || '');
  if (!id || typeof api.mapCities !== 'function') return null;
  return api.mapCities().find((item) => item && String(item.id) === id) || null;
}

/** 主公技能放进幕府的一次性计谋。按技能库成功率命中则攻破目标；未命中或被阻断时，放出计谋的这座城被目标攻破。 */
function runDaggerScheme(p, msg) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return schemeFailToast(p, '不在本局对局中，不能使用计谋');
  }
  if (typeof api.lordDaggerArmed !== 'function' || !api.lordDaggerArmed(p.uid)) {
    return schemeFailToast(p, '幕府里还没有「图穷匕见」');
  }
  const requestedKey = String((msg && msg.buildingKey) || '');
  const office = requestedKey
    ? officeOf(p, requestedKey)
    : playerShogunates(p).filter((item) => item.cityId === String((msg && msg.sourceCityId) || '')).length === 1
      ? playerShogunates(p).find((item) => item.cityId === String((msg && msg.sourceCityId) || ''))
      : null;
  if (!office) return schemeFailToast(p, requestedKey ? '这座幕府不存在' : '请选择一座幕府后再使用技能');
  if (!cityHasShogunate(p, office.cityId)) return schemeFailToast(p, '只有建造了幕府的城池才能使用幕府技能');
  if (typeof api.lordDaggerOnCity !== 'function' || !api.lordDaggerOnCity(p.uid, office.cityId)) {
    return schemeFailToast(p, '这座城的幕府没有「图穷匕见」');
  }
  const targetRef = schemeTargetByCity(p, String((msg && (msg.cityId || msg.targetCityId)) || ''));
  if (!targetRef || !targetRef.city) return schemeFailToast(p, '找不到目标城池，请重新选择');
  if (targetRef.own || !targetRef.target) return schemeFailToast(p, '图穷匕见只能对有人占领的城池使用');
  const shielded = typeof api.occupationShieldUntil === 'function'
    ? api.occupationShieldUntil(targetRef.city.id)
    : (typeof api.occupationShieldBlock === 'function' && api.occupationShieldBlock(targetRef.city.id));
  if (shielded) {
    return schemeFailToast(p, `「${targetRef.city.name || '这座城'}」处于占领保护，不能使用「图穷匕见」`);
  }
  const allegianceBlock = daggerAllegianceBlock(p.uid, targetRef.target.uid);
  if (allegianceBlock) return schemeFailToast(p, allegianceBlock);
  const source = mapCityById(office.cityId);
  const sourceName = office.cityName || (source && source.name) || '城池';
  const blocked = targetHasBlock(targetRef.target);
  const rate = typeof api.lordDaggerSuccessRate === 'function' ? api.lordDaggerSuccessRate(p.uid) : 50;
  const missed = !blocked && !rollPercent(rate);
  const failed = blocked || missed;
  const mainId = typeof api.mainCityIdOf === 'function' ? api.mainCityIdOf(p.uid) : '';
  const sourceIsMain = !!mainId && String(mainId) === String(office.cityId);
  if (typeof api.openVassalOffer !== 'function') return schemeFailToast(p, '破城结算还没准备好');
  const opened = failed
    ? api.openVassalOffer({
      neutral: false,
      cityId: office.cityId,
      cityName: sourceName,
      defender: { uid: p.uid, id: p.id, name: p.name },
      target: source ? { x: source.x, y: source.y } : null,
      garrisonMarchIds: [],
      daggerSeize: !sourceIsMain,
    }, targetRef.target.uid)
    : api.openVassalOffer({
      neutral: false,
      cityId: targetRef.city.id,
      cityName: targetRef.city.name,
      defender: { uid: targetRef.target.uid, id: targetRef.target.id, name: targetRef.target.name },
      target: { x: targetRef.city.x, y: targetRef.city.y },
      garrisonMarchIds: [],
    }, p.uid);
  if (!opened) return schemeFailToast(p, '破城提示没有弹出');
  if (failed) {
    if (typeof api.noteLordSkillHit === 'function') {
      api.noteLordSkillHit(
        p.uid,
        targetRef.target.uid,
        blocked
          ? `你的「图穷匕见」被 ${targetRef.target.name} 阻断，「${sourceName}」视为被其攻破`
          : `你的「图穷匕见」没有命中 ${targetRef.target.name}，「${sourceName}」视为被其攻破`,
        blocked
          ? `你阻断了 ${p.name} 的「图穷匕见」，视为攻破「${sourceName}」`
          : `${p.name} 的「图穷匕见」没有命中，视为攻破「${sourceName}」`,
      );
    }
  } else {
    if (typeof api.noteLordSkillHit === 'function') {
      api.noteLordSkillHit(
        p.uid,
        targetRef.target.uid,
        `你的「图穷匕见」命中了 ${targetRef.target.name}，视为攻破「${targetRef.city.name}」`,
        `${p.name} 的「图穷匕见」命中了你，视为攻破「${targetRef.city.name}」`,
      );
    }
  }
  if (typeof api.spendLordDagger === 'function') api.spendLordDagger(p.uid);
  if (typeof api.broadcastResources === 'function') api.broadcastResources();
  sendSchemeState(p);
  console.log(
    `[计谋] ${p.name} 从 ${sourceName} 对 ${targetRef.target.name} 的 ${targetRef.city.name} 使用图穷匕见：${
      failed ? (blocked ? '失败，被阻断，放出城池视为被攻破' : `失败，未命中（成功率 ${rate}%），放出城池视为被攻破`) : '成功'
    }`,
  );
  if (typeof api.noteGoalEvent === 'function') api.noteGoalEvent(p.uid, 'scheme');
  replayNote(api.recordReplayAction, p, 'scheme', { name: '图穷匕见' });
  return true;
}

function claimSchemeResult(p, msg) {
  const resultId = String(msg.resultId || msg.id || '');
  const data = schemeStateOf(p.uid);
  const result = data.results.find((item) => item.id === resultId && item.claimable && !item.claimed);
  if (!result) return schemeFailToast(p, '这条计谋结果已经领取或不存在');
  result.claimed = true;
  const res = api.ensureRoundResources(p.uid);
  const reward = result.reward || {};
  for (const kind of RESOURCE_KINDS) {
    const add = Math.max(0, Math.round(Number(reward[kind.key]) || 0));
    if (add <= 0) continue;
    // 兵力奖励直接入城池库存：资源视图的 troops getter 含野外部队，
    // 用「getter + add = getter」的写法会把领取者自己的野外兵重复塞进城池。
    if (kind.key === 'troops') {
      const type = unitTypeOf(reward.unitType) || 'infantry';
      const home = typeof api.playerCity === 'function' ? api.playerCity(p) : null;
      if (home && home.id) api.addCityTroopKind(home.id, type, add);
      else api.addTroopsToPlayer(p.uid, add);
    } else res[kind.key] = (Number(res[kind.key]) || 0) + add;
  }
  const index = data.results.indexOf(result);
  if (index >= 0) data.results.splice(index, 1);
  api.broadcastResources();
  sendSchemeState(p);
  send(p.ws, {
    t: 'scheme-claimed',
    resultId,
    reward,
    text: result.rewardText || `已领取计谋所得`,
  });
  send(p.ws, { t: 'toast', text: `已领取${api.costTextOf(reward)}` });
  console.log(`[计谋] ${p.name} 领取 ${result.kind} 结果：${api.costTextOf(reward)}`);
}

/* BEGIN API */
Object.assign(api, {
  buildSchemeProfile,
  writeSchemeProfile,
  writeRoomSchemeProfile,
  lockSchemeCooldowns,
  schemeConfigOf,
  schemeCostOf,
  schemeSkillLabel,
  schemeCastPlan,
  schemeOutcomeReadyAt,
  schemeCooldownMsLeft,
  shogunateDefinition,
  hasShogunate,
  schemeSkillConfigured,
  cityHasShogunate,
  schemeDenySkill,
  schemeStateOf,
  schemeCooldownUntilDay,
  schemeCooldownDaysLeft,
  msUntilDayStart,
  startSchemeCooldown,
  schemeResultPublic,
  schemeStatePayload,
  sendSchemeState,
  schemeFailToast,
  playerShogunates,
  schemeTargetByCity,
  targetHasBlock,
  scheduleSchemeResult,
  deliverSchemeResult,
  flushSchemeResults,
  clearSchemeRuntime,
  notifySchemeTarget,
  schemeBlockToggle,
  settleSchemeBlockDaily,
  intelCityRole,
  schemeIntelInfo,
  rollPercent,
  randomOf,
  failureResult,
  runSchemeAction,
  runDaggerScheme,
  burnRandomBuilding,
  claimSchemeResult,
  onSchemeBlock,
  onSchemeAction,
  onSchemeClaim,
  handleHttp,
});
/* END API */

function onSchemeBlock(p, msg) {
  return schemeBlockToggle(p, msg);
}

function runPublicity(p, msg) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return schemeFailToast(p, '不在本局对局中，不能使用计谋');
  }
  const office = officeOf(p, msg && msg.buildingKey);
  if (!office) return schemeFailToast(p, '这座幕府不存在');
  const leftMs = schemeCooldownMsLeft(p.uid, 'publicity', office.key);
  if (leftMs > 0) return schemeFailToast(p, `宣传冷却中，还需 ${leftMs} 毫秒`);
  const cost = schemeCostOf('publicity');
  if (!api.canAffordCost(p.uid, cost)) {
    return schemeFailToast(p, `资源不足，宣传需要 ${api.costTextOf(cost)}`);
  }
  api.payCost(p.uid, cost);
  startSchemeCooldown(p.uid, 'publicity', office.key);
  const honor = Math.max(0, Math.round(Number(schemeConfigOf('publicity').honor) || 0));
  scheduleSchemeResult(p.uid, {
    kind: 'publicity',
    ok: true,
    title: '宣传完成',
    text: honor > 0 ? `宣传完成，获得荣誉 ${honor}` : '宣传完成',
    honor,
    claimable: false,
    buildingKey: office.key,
    officeLabel: `幕府 ${office.index}`,
    readyAt: schemeOutcomeReadyAt(Date.now()),
  });
  api.broadcastResources();
  sendSchemeState(p);
  if (typeof api.noteGoalEvent === 'function') api.noteGoalEvent(p.uid, 'scheme');
  send(p.ws, { t: 'toast', text: honor > 0 ? `宣传完成，获得荣誉 ${honor}` : '宣传完成' });
  replayNote(api.recordReplayAction, p, 'scheme', { name: '宣传' });
}

function onSchemeAction(p, msg) {
  const kind = String(msg.t || '').slice('scheme-'.length);
  if (kind === 'publicity') return runPublicity(p, msg);
  if (kind === 'dagger') return runDaggerScheme(p, msg);
  return runSchemeAction(p, kind, msg);
}

function onSchemeClaim(p, msg) {
  return claimSchemeResult(p, msg);
}

export const wsHandlers = {
  'scheme-block': onSchemeBlock,
  'scheme-intel': onSchemeAction,
  'scheme-steal': onSchemeAction,
  'scheme-incite': onSchemeAction,
  'scheme-fire': onSchemeAction,
  'scheme-dagger': onSchemeAction,
  'scheme-publicity': onSchemeAction,
  'scheme-claim': onSchemeClaim,
};
export const httpClaims = [];
export function handleHttp(_req, _res, _url) {
  return false;
}
