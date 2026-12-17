/**
 * 主公名单。后台在 /api/admin/lords 里改，这里负责读档、玩家选用，并挂到房间上下文。
 */

import { loadGeneralRecord, loadLordPicks, loadLordSkills as dbLoadLordSkills, loadLords as dbLoadLords, loadSkillIdSeq as dbLoadSkillIdSeq, metaValue, saveLordPicks, saveLordSkills as dbSaveLordSkills, saveLords as dbSaveLords, saveSkillIdSeq as dbSaveSkillIdSeq, setMetaValue } from '../db/index.js';
import {
  behaviorIdOf,
  behaviorUseKind,
  boostMultiplier,
  cutMultiplier,
  firstSkillWithBehavior,
  foodYieldMultiplier,
  migrateLegacySkill,
  moveTimeScale,
  raidHonorCost,
  raidRate,
  skillParams,
  slowPercent as clampSlowPercent,
  speedTimeScale,
} from '../lord-skill-behaviors.js';
import { extortCollects, nextExtortStage } from '../lord-skills.js';
import { defaultLordCatalog, defaultLordSkillCatalog, fillSkillDescriptions, LORD_FADE_PX_DEFAULT, lordAvatarUrl, lordBackgroundUrl, lordCooldownMsOf, lordFigureUrl, lordPortraitUrl, lordSkillIconUrl, lordSkillReadyKey, lordSkillsOf, mergeSkillIdSeq, migrateEmbeddedLordSkills, migrateSkillIdFormat, normalizeLordCatalog, normalizeLordSkillCatalog, openingContributions, readSkillIdSeq, rebindLordSkillIds, remapLordSkillIds, skillCastCostLine, skillDisplayText, skillIdSeqFromSkills } from '../lords.js';
import { api, broadcast, currentRoomId, inRoom, publishBinding, readJsonBody, rooms, send, sendJson, state } from '../runtime.js';

function withStoredPortraits(raw, list) {
  const defaults = new Map(defaultLordCatalog().map((row) => [row.id, row.portrait]));
  const source = Array.isArray(raw) ? raw : [];
  return list.map((row, index) => {
    const src = source[index] && typeof source[index] === 'object' ? source[index] : {};
    if (Object.prototype.hasOwnProperty.call(src, 'portrait')) return row;
    return { ...row, portrait: defaults.get(row.id) || '' };
  });
}

const LORD_SHEET_FLAG = 'lords_sheet_v13_x10';

function sheetCatalog(previous) {
  const portraitByName = new Map();
  const nameById = new Map();
  for (const row of Array.isArray(previous) ? previous : []) {
    if (!row || !row.name) continue;
    nameById.set(Number(row.id), String(row.name));
    if (row.portrait && lordPortraitUrl(row.portrait)) portraitByName.set(String(row.name), String(row.portrait));
  }
  const list = defaultLordCatalog();
  for (const row of list) {
    const kept = portraitByName.get(row.name);
    if (kept) row.portrait = kept;
  }
  return { list, nameById };
}

const rawLords = dbLoadLords();
let lordCatalog;
let lordSkillCatalog = [];
let pickNames = null;

function skillIdSet() {
  return new Set(lordSkillCatalog.map((row) => Number(row.id)));
}

const AMBUSH_COST_OLD = '花费2兵，在指定格子设下一支伏兵';
const AMBUSH_COST_NEW = '花费2兵，不区分兵种，优先从主城人数最多的兵种消耗。在指定格子设下一支伏兵';

function migrateStoredSkills(raw) {
  const source = Array.isArray(raw) ? raw : [];
  let changed = false;
  const list = source.map((row) => {
    const migrated = migrateLegacySkill(row);
    if (migrated.changed) changed = true;
    const skill = migrated.skill;
    if (skill && skill.name === '愿者上钩' && String(skill.description || '').includes(AMBUSH_COST_OLD)) {
      skill.description = String(skill.description).replace(AMBUSH_COST_OLD, AMBUSH_COST_NEW);
      changed = true;
    }
    if (skill && skill.name === '愿者上钩' && String(skill.description || '').includes('触发时失去4兵')) {
      skill.description = String(skill.description).replace(
        '触发时失去4兵',
        '触发时固定失去4兵，不与步兵、弓兵、骑兵产生克制',
      );
      changed = true;
    }
    if (skill && skill.name === '愿者上钩' && String(skill.description || '').includes('设在己方城池核心时')) {
      skill.description = String(skill.description).replace(
        '设在己方城池核心时，非己方攻打该城会先触发伏兵，再按交战规则计算。',
        '设在己方城池任意格子时，非己方攻打该城会先触发伏兵，再按交战规则计算。已经开打后再到的攻城部队也会触发。',
      );
      changed = true;
    }
    if (skill && skill.name === '囤积居奇' && skill.cost && skill.cost.resource === '金币') {
      skill.cost = { ...skill.cost, resource: '钱' };
      changed = true;
    }
    return skill;
  });
  return { list, changed };
}

function installSkillSeq(seq) {
  const merged = mergeSkillIdSeq(readSkillIdSeq(dbLoadSkillIdSeq()), seq);
  dbSaveSkillIdSeq(merged);
}

function installSkills(raw) {
  const source = Array.isArray(raw) ? raw : [];
  const storedRaw = dbLoadLordSkills();
  const migratedStored = migrateStoredSkills(storedRaw);
  const renumbered = migrateSkillIdFormat(migratedStored.list);
  const stored = normalizeLordSkillCatalog(renumbered.skills);
  if (stored.ok && stored.list.length) {
    const filled = fillSkillDescriptions(stored.list);
    lordSkillCatalog = filled.skills;
    if (migratedStored.changed || renumbered.changed || filled.changed) dbSaveLordSkills(lordSkillCatalog);
    installSkillSeq(renumbered.seq);
    const rebound = rebindLordSkillIds(source, lordSkillCatalog);
    const remapped = remapLordSkillIds(rebound.lords, renumbered.idMap);
    const parsed = normalizeLordCatalog(remapped.lords, skillIdSet());
    if (parsed.ok && parsed.list.length) {
      lordCatalog = withStoredPortraits(remapped.lords, parsed.list);
      if (rebound.changed || remapped.changed || JSON.stringify(lordCatalog) !== JSON.stringify(parsed.list)) dbSaveLords(lordCatalog);
    }
    return;
  }
  const embedded = migrateEmbeddedLordSkills(source);
  const embeddedIds = migrateSkillIdFormat(embedded.skills);
  const parsedSkills = normalizeLordSkillCatalog(embeddedIds.skills);
  const filledEmbedded = fillSkillDescriptions(parsedSkills.ok && parsedSkills.list.length
    ? parsedSkills.list
    : defaultLordSkillCatalog());
  lordSkillCatalog = filledEmbedded.skills;
  const remappedLords = remapLordSkillIds(embedded.lords, embeddedIds.idMap);
  const parsedLords = normalizeLordCatalog(remappedLords.lords, skillIdSet());
  if (parsedLords.ok && parsedLords.list.length) {
    lordCatalog = withStoredPortraits(remappedLords.lords, parsedLords.list);
  }
  installSkillSeq(skillIdSeqFromSkills(lordSkillCatalog));
  dbSaveLords(lordCatalog);
  dbSaveLordSkills(lordSkillCatalog);
}

if (!metaValue(LORD_SHEET_FLAG)) {
  const installed = sheetCatalog(rawLords);
  lordCatalog = installed.list;
  pickNames = installed.nameById;
  dbSaveLords(lordCatalog);
  setMetaValue(LORD_SHEET_FLAG, String(Date.now()));
  console.log(`[主公] 已按武将表 V1.3 全量更新 ${lordCatalog.length} 名`);
  installSkills(lordCatalog);
} else {
  lordCatalog = defaultLordCatalog();
  installSkills(rawLords);
}

const picks = new Map();
for (const [uid, lordId] of Object.entries(loadLordPicks())) {
  const id = Number(lordId);
  if (Number.isInteger(id) && id > 0) picks.set(Number(uid), id);
}
if (pickNames) {
  const idByName = new Map(lordCatalog.map((row) => [row.name, row.id]));
  let changed = false;
  for (const [uid, lordId] of picks) {
    const name = pickNames.get(lordId);
    const nextId = name ? idByName.get(name) : 0;
    if (nextId && nextId !== lordId) {
      picks.set(uid, nextId);
      changed = true;
    }
  }
  if (changed) persistPicks();
}

function persistPicks() {
  const body = {};
  for (const [uid, lordId] of picks) body[String(uid)] = lordId;
  saveLordPicks(body);
}

function lordById(lordId) {
  return lordCatalog.find((row) => row.id === Number(lordId)) || null;
}

export function pickOwnedLordId(ids, random = Math.random) {
  const list = [];
  for (const raw of ids || []) {
    const id = Number(raw);
    if (id > 0 && !list.includes(id)) list.push(id);
  }
  if (!list.length) return 0;
  const index = Math.min(list.length - 1, Math.floor(Number(random()) * list.length));
  return list[index] || 0;
}

function accountOf(token) {
  const acc = api.findAccount(String(token || ''));
  return acc && acc.uid ? acc : null;
}

function skillCostText(skill) {
  if (skill.cost && skill.cost.resource) {
    const amount = skill.cost.amount;
    return amount == null || amount === '' ? String(skill.cost.resource) : `${skill.cost.resource} ${amount}`;
  }
  return skill.costText || '';
}

function publicSkill(skill) {
  const row = skill && typeof skill === 'object' ? skill : {};
  return {
    id: Number(row.id) || 0,
    name: row.name || '',
    behavior: row.behavior || '',
    effect: skillDisplayText(row),
    type: row.type || '',
    condition: '',
    cooldownMs: lordCooldownMsOf(row.cooldown, 10),
    costText: skillCostText(row),
    costLine: skillCastCostLine(row),
    iconUrl: lordSkillIconUrl(row.icon),
  };
}

const ENHANCE_TOKEN_COST = 1;

function generalRecord(uid) {
  return loadGeneralRecord(uid);
}

function ownedPortraits(uid) {
  const record = generalRecord(uid);
  return new Set((record.owned || []).map((row) => row && row.id).filter(Boolean));
}

function publicLord(row, owned, tokens) {
  const portrait = row.portrait || '';
  return {
    id: row.id,
    name: row.name,
    gender: row.gender || '',
    star: row.star,
    politics: Number(row.politics) || 0,
    commerce: Number(row.commerce) || 0,
    military: Number(row.military) || 0,
    portrait,
    portraitUrl: lordPortraitUrl(portrait),
    avatarUrl: lordAvatarUrl(portrait),
    backgroundUrl: lordBackgroundUrl(portrait),
    figureUrl: lordFigureUrl(portrait),
    fadePx: Number.isInteger(row.fadePx) ? row.fadePx : LORD_FADE_PX_DEFAULT,
    skills: lordSkillsOf(row, lordSkillCatalog).map(publicSkill),
    owned: !!(owned && owned.has(portrait)),
    tokenCount: Math.max(0, Number(tokens && tokens.get(portrait)) || 0),
    enhanceNeed: ENHANCE_TOKEN_COST,
  };
}

function matchRoomHidesAccountLord(uid) {
  const id = Number(uid);
  for (const room of rooms.values()) {
    if (!room || !room.state || !room.state.players.has(id)) continue;
    let hidden = false;
    inRoom(room, () => {
      const live = state.players.get(id);
      const choosing = state.phase === 'lobby' || state.phase === 'countdown';
      const match = room.origin === 'match' || room.origin === 'ranked';
      if (live && match && choosing && !(Number(live.lordId) > 0)) hidden = true;
    });
    if (hidden) return true;
  }
  return false;
}

function publicPayload(uid) {
  const record = generalRecord(uid);
  const owned = new Set(record.owned.map((row) => row.id));
  const tokens = new Map(record.tokens.map((row) => [row.id, Math.max(0, Number(row.count) || 0)]));
  const stored = picks.get(Number(uid)) || 0;
  return {
    ok: true,
    activeId: matchRoomHidesAccountLord(uid) ? 0 : stored,
    lords: lordCatalog.map((row) => publicLord(row, owned, tokens)),
  };
}

function pushPick(uid) {
  const lordId = picks.get(Number(uid)) || 0;
  for (const room of rooms.values()) {
    if (!room.state.players.has(uid)) continue;
    inRoom(room, () => {
      const live = state.players.get(uid);
      if (live) {
        live.lordId = lordId;
        live.lordRandom = false;
      }
      if (typeof api.broadcastLobby === 'function') api.broadcastLobby();
    });
  }
}

publishBinding('lordCatalog', () => lordCatalog, (value) => { lordCatalog = value; });
publishBinding('lordSkillCatalog', () => lordSkillCatalog, (value) => { lordSkillCatalog = value; });

const STOCK_KEYS = { 金币: 'money', 钱: 'money', 粮食: 'food', 粮: 'food', 兵: 'troops' };
const STOCK_LABELS = { money: '钱', food: '粮', troops: '兵', honor: '荣誉' };
const SCHEME_KINDS = ['intel', 'steal', 'incite', 'fire'];
const skillReady = new Map();
const skillRuntime = new Map();
const wallShields = new Map();
const skillTimers = new Set();

function roomUidKey(uid) {
  return `${currentRoomId() || ''}:${Number(uid) || 0}`;
}

function roomCityKey(cityId) {
  return `${currentRoomId() || ''}:${String(cityId || '')}`;
}

function blankRuntime() {
  return {
    recruitUntil: 0,
    recruitCovered: [],
    buildUntil: 0,
    buildCovered: [],
    marchUntil: 0,
    bridgeCityId: '',
    bridgeFrom: 0,
    bridgeUntil: 0,
    boatsUntil: 0,
    starveNext: false,
    taxNext: false,
    taxStage: '',
    fireOx: false,
    fireOxSkillId: 0,
    daggerCities: [],
    fireWall: false,
    reform: '',
    decoys: 0,
    ambushes: [],
  };
}

function runtimeOf(uid) {
  const key = roomUidKey(uid);
  let row = skillRuntime.get(key);
  if (!row) {
    row = blankRuntime();
    skillRuntime.set(key, row);
  }
  return row;
}

function roundLord(uid) {
  const profile = state.roundProfiles.get(uid) || state.roundProfiles.get(Number(uid));
  const lordId = profile && profile.lordId ? profile.lordId : (picks.get(Number(uid)) || 0);
  return lordById(lordId);
}

function skillReadyKey(uid, skillId) {
  return lordSkillReadyKey(currentRoomId(), uid, skillId);
}

function boundSkills(uid) {
  return lordSkillsOf(roundLord(uid), lordSkillCatalog);
}

function skillOf(uid, skillId) {
  return boundSkills(uid).find((row) => Number(row.id) === Number(skillId)) || null;
}

function behaviorOf(skill) {
  return behaviorIdOf(skill && skill.behavior);
}

function paramsOf(skill) {
  return skillParams(skill);
}

function firstBehavior(uid, behavior) {
  return firstSkillWithBehavior(boundSkills(uid), behavior);
}

function lordHasSkill(uid, name) {
  return !!firstBehavior(uid, name);
}

function castParams(skill) {
  return paramsOf(skill);
}

function passiveParams(uid, behavior) {
  const skill = firstBehavior(uid, behavior);
  return skill ? paramsOf(skill) : skillParams({ behavior, params: {} });
}

function skillLabelOf(skill) {
  const name = String(skill && skill.name || '').trim();
  return name || behaviorOf(skill);
}

function withCabinet(uid) {
  const ids = [Number(uid)];
  for (const [vassalUid, info] of state.vassalInfo) {
    if (!info || info.cabinet !== true) continue;
    if (Number(info.lordUid) !== Number(uid)) continue;
    ids.push(Number(vassalUid));
  }
  return ids;
}

function coveredBy(casterUid, targetUid) {
  return withCabinet(casterUid).includes(Number(targetUid));
}

/** 这一轮技能的受益人在释放时定下来。之后才从附庸补进内阁的，不吃这一轮。 */
function castAudience(uid) {
  return withCabinet(uid).map((id) => Number(id));
}

function audienceCovers(audience, casterUid, targetUid) {
  if (Array.isArray(audience) && audience.length) return audience.map(Number).includes(Number(targetUid));
  return coveredBy(casterUid, targetUid);
}

function sameFaction(left, right) {
  if (left === undefined || left === null || right === undefined || right === null) return false;
  if (typeof api.factionRootUid !== 'function') return Number(left) === Number(right);
  return api.factionRootUid(left) === api.factionRootUid(right);
}

function later(ms, fn) {
  const timer = setTimeout(() => {
    skillTimers.delete(timer);
    fn();
  }, Math.max(0, ms));
  skillTimers.add(timer);
}

function restampMarches() {
  if (typeof api.restampLiveMarches === 'function') api.restampLiveMarches();
}

function armTimedBuff(ms) {
  later(ms, () => restampMarches());
}

function clearSkillTimers() {
  for (const timer of skillTimers) clearTimeout(timer);
  skillTimers.clear();
}

function cityAtCore(x, y) {
  const map = typeof api.roomMap === 'function' ? api.roomMap() : null;
  if (!map || !Array.isArray(map.cities) || typeof api.cityCore !== 'function') return null;
  for (const city of map.cities) {
    const core = api.cityCore(map, city);
    if (core && core.x === x && core.y === y) return city;
  }
  return null;
}

function cityOwnerUid(cityId) {
  if (!cityId) return 0;
  return state.cityOwners.get(String(cityId)) || state.cityOwners.get(cityId) || 0;
}

function ambushOnCell(x, y) {
  for (const uid of state.roundPlayers) {
    const trap = runtimeOf(uid).ambushes.find((item) => item && item.x === x && item.y === y);
    if (trap) return { ...trap, uid };
  }
  return null;
}

function takeAmbushAt(x, y, accept) {
  return takeAmbushWhere((item) => item.x === x && item.y === y && (!accept || accept(item)));
}

function takeAmbushWhere(accept) {
  for (const uid of state.roundPlayers) {
    const pack = runtimeOf(uid);
    const index = pack.ambushes.findIndex((item) => item && accept(item));
    if (index < 0) continue;
    const [trap] = pack.ambushes.splice(index, 1);
    return { ...trap, uid: Number(uid) };
  }
  return null;
}

function ambushOnOwnedCity(map, cityId, trap) {
  if (!trap || !map || typeof api.cityIndexAt !== 'function') return false;
  const index = api.cityIndexAt(map, trap.x, trap.y);
  const here = index >= 0 && Array.isArray(map.cities) ? map.cities[index] : null;
  return !!(here && String(here.id) === String(cityId));
}

function ambushLoss(trap) {
  const armed = lordSkillCatalog.find((row) => Number(row.id) === Number(trap && trap.skillId));
  if (armed && behaviorOf(armed) === 'ambush') return paramsOf(armed).troopLoss;
  return skillParams({ behavior: '愿者上钩', params: {} }).troopLoss;
}

function damageMarchByAmbush(march, trap, casterText, targetText) {
  // 伏兵不看兵种，也不吃克制。触发一次就固定扣技能上的损失兵数。
  const have = Math.max(0, Math.round(Number(march.troops) || 0));
  const loss = Math.min(have, Math.max(0, Math.round(Number(ambushLoss(trap)) || 0)));
  march.troops = have - loss;
  march.initialTroops = Math.max(0, Math.round(Number(march.initialTroops) || have) - loss);
  const caster = playerOf(trap.uid);
  const target = playerOf(march.uid);
  if (caster && target) noteLordSkillHit(trap.uid, target.uid, casterText, targetText);
  if (march.troops <= 0) state.marches.delete(march.id);
  else if (typeof api.bumpMarchStruct === 'function') api.bumpMarchStruct(march);
}

/** 非己方城池核心上的伏兵：只有从这座城派出去的部队会踩中，守军不算 */
function applyOutboundCoreAmbushes() {
  const map = typeof api.roomMap === 'function' ? api.roomMap() : null;
  if (!map || typeof api.cityCore !== 'function' || !Array.isArray(map.cities)) return false;
  let changed = false;
  const spent = new Set();
  for (const march of [...state.marches.values()]) {
    if (!march || march.departAmbushChecked || march.status !== 'marching') continue;
    const originId = String(march.originCityId || '');
    const city = map.cities.find((item) => item && String(item.id) === originId);
    const core = city ? api.cityCore(map, city) : null;
    if (!core || core.x !== march.from?.x || core.y !== march.from?.y) {
      march.departAmbushChecked = true;
      continue;
    }
    if (march.targetCityId && String(march.targetCityId) === originId) {
      march.departAmbushChecked = true;
      continue;
    }
    march.departAmbushChecked = true;
    const owner = cityOwnerUid(city.id);
    const trap = takeAmbushAt(core.x, core.y, (item) => !owner || !sameFaction(item.uid, owner));
    if (!trap) continue;
    const cityName = city.name || '这座城';
    const loss = ambushLoss(trap);
    if (typeof api.sendAmbushBattleNotice === 'function') {
      api.sendAmbushBattleNotice(march, trap.uid, { x: core.x, y: core.y }, loss);
    }
    damageMarchByAmbush(
      march,
      trap,
      `你的「愿者上钩」在「${cityName}」触发，派出的部队固定失去 ${loss} 兵`,
      `「${cityName}」核心的伏兵触发，你派出的部队固定失去 ${loss} 兵`,
    );
    changed = true;
    spent.add(trap.uid);
  }
  for (const uid of spent) pushLordAmbushes(uid);
  return changed;
}

function lordAmbushSnapshot() {
  const prefix = `${currentRoomId() || ''}:`;
  const rows = [];
  for (const [key, row] of skillRuntime) {
    if (!String(key).startsWith(prefix)) continue;
    const uid = Number(String(key).slice(prefix.length));
    if (!uid || !row) continue;
    const ambushes = (row.ambushes || []).map((trap) => ({
      x: Math.round(Number(trap && trap.x)),
      y: Math.round(Number(trap && trap.y)),
      skillId: Math.round(Number(trap && trap.skillId) || 0),
      viewers: Array.isArray(trap && trap.viewers) ? trap.viewers.map(Number).filter((id) => id) : [],
    })).filter((trap) => Number.isInteger(trap.x) && Number.isInteger(trap.y));
    if (ambushes.length) rows.push([uid, ambushes]);
  }
  return rows;
}

function restoreLordAmbushes(rows) {
  const prefix = `${currentRoomId() || ''}:`;
  for (const [key, row] of skillRuntime) {
    if (String(key).startsWith(prefix) && row) row.ambushes = [];
  }
  if (!Array.isArray(rows)) return;
  for (const pair of rows) {
    const uid = Number(pair && pair[0]);
    const list = Array.isArray(pair && pair[1]) ? pair[1] : [];
    if (!uid) continue;
    runtimeOf(uid).ambushes = list.map((trap) => ({
      x: Math.round(Number(trap && trap.x)),
      y: Math.round(Number(trap && trap.y)),
      uid,
      skillId: Math.round(Number(trap && trap.skillId) || 0),
      viewers: Array.isArray(trap && trap.viewers) ? trap.viewers.map(Number).filter((id) => id) : [uid],
    })).filter((trap) => Number.isInteger(trap.x) && Number.isInteger(trap.y));
  }
}

/** 己方城池上的伏兵：非己方攻打时先结算，再进入交战。核心和城池其他格子都算。 */
function triggerCityAttackAmbush(march) {
  const map = typeof api.roomMap === 'function' ? api.roomMap() : null;
  if (!march || !map || typeof api.cityCore !== 'function' || !Array.isArray(map.cities)) return false;
  const cityId = String(march.targetCityId || '');
  const city = map.cities.find((item) => item && String(item.id) === cityId);
  const core = city ? api.cityCore(map, city) : null;
  if (!core) return false;
  const owner = cityOwnerUid(city.id);
  if (!owner || sameFaction(march.uid, owner)) return false;
  const friendly = (item) => sameFaction(item.uid, owner);
  const trap = takeAmbushAt(core.x, core.y, friendly)
    || takeAmbushWhere((item) => friendly(item) && ambushOnOwnedCity(map, city.id, item));
  if (!trap) return false;
  const cityName = (city && city.name) || march.targetCityName || '这座城';
  const loss = ambushLoss(trap);
  if (typeof api.sendAmbushBattleNotice === 'function') {
    api.sendAmbushBattleNotice(march, trap.uid, { x: core.x, y: core.y }, loss);
  }
  const spot = trap.x === core.x && trap.y === core.y ? '核心' : '城池';
  damageMarchByAmbush(
    march,
    trap,
    `你的「愿者上钩」在「${cityName}」先触发，攻方固定失去 ${loss} 兵，然后交战`,
    `「${cityName}」${spot}的伏兵先触发，你的攻城部队固定失去 ${loss} 兵`,
  );
  pushLordAmbushes(trap.uid);
  return true;
}

function ambushRows(uid) {
  const list = [];
  for (const trap of runtimeOf(uid).ambushes) {
    if (!trap) continue;
    const x = Math.round(Number(trap.x));
    const y = Math.round(Number(trap.y));
    if (!Number.isInteger(x) || !Number.isInteger(y)) continue;
    list.push({ x, y });
  }
  return list;
}

function vassalInfoOf(uid) {
  if (!state.vassalInfo || uid === undefined || uid === null || uid === '') return null;
  return state.vassalInfo.get(uid) || state.vassalInfo.get(Number(uid)) || state.vassalInfo.get(String(uid)) || null;
}

/** 领主加上他的内阁。内阁成员用的是自己领主的这一圈 */
function cabinetCircle(uid) {
  const info = vassalInfoOf(uid);
  const head = info && info.cabinet === true ? Number(info.lordUid) : Number(uid);
  return withCabinet(head);
}

function ambushOwnerUids() {
  const ids = new Set();
  for (const uid of state.roundPlayers || []) {
    const n = Number(uid);
    if (n) ids.add(n);
  }
  const prefix = `${currentRoomId() || ''}:`;
  for (const key of skillRuntime.keys()) {
    if (!String(key).startsWith(prefix)) continue;
    const uid = Number(String(key).slice(prefix.length));
    if (uid) ids.add(uid);
  }
  return ids;
}

/** 设伏者本人、他的领主，以及同一内阁的成员，能看到这些伏兵 */
function visibleAmbushRows(viewerUid) {
  const viewer = Number(viewerUid);
  const list = [];
  const seen = new Set();
  for (const ownerUid of ambushOwnerUids()) {
    for (const row of ambushRows(ownerUid)) {
      const viewers = Array.isArray(row.viewers) && row.viewers.length
        ? row.viewers.map(Number)
        : cabinetCircle(ownerUid);
      if (!viewers.includes(viewer)) continue;
      const key = `${row.x},${row.y}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(row);
    }
  }
  return list;
}

function ambushSkillCopy(viewerUid) {
  const viewer = Number(viewerUid);
  const prefer = cabinetCircle(viewer).filter((uid) => uid === viewer || cabinetCircle(uid).includes(viewer));
  for (const uid of prefer) {
    const skill = firstBehavior(uid, 'ambush');
    if (skill) return skill;
  }
  return null;
}

function sendAmbushView(viewerUid) {
  const player = playerOf(viewerUid);
  if (!player || !player.ws) return;
  const skill = ambushSkillCopy(viewerUid);
  send(player.ws, {
    t: 'lord-ambushes',
    ambushes: visibleAmbushRows(viewerUid),
    name: skill ? skill.name : '愿者上钩',
    effect: skill ? skillDisplayText(skill) : '',
  });
}

function pushLordAmbushes(uid) {
  for (const viewer of cabinetCircle(uid)) sendAmbushView(viewer);
  if (typeof api.refreshMatchBotFacts === 'function') api.refreshMatchBotFacts();
}

function resetLordSkills() {
  const prefix = `${currentRoomId() || ''}:`;
  const uids = [];
  for (const key of skillRuntime.keys()) {
    if (!String(key).startsWith(prefix)) continue;
    const uid = Number(String(key).slice(prefix.length));
    if (uid) uids.push(uid);
  }
  for (const key of [...skillReady.keys()]) if (String(key).startsWith(prefix)) skillReady.delete(key);
  for (const key of [...skillRuntime.keys()]) if (String(key).startsWith(prefix)) skillRuntime.delete(key);
  for (const key of [...wallShields.keys()]) if (String(key).startsWith(prefix)) wallShields.delete(key);
  const viewers = new Set();
  for (const uid of uids) for (const viewer of cabinetCircle(uid)) viewers.add(Number(viewer));
  clearSkillTimers();
  for (const viewer of viewers) sendAmbushView(viewer);
  if (typeof api.refreshMatchBotFacts === 'function') api.refreshMatchBotFacts();
}

function playerOf(ref) {
  const text = String(ref || '');
  if (!text) return null;
  for (const player of state.players.values()) {
    if (String(player.uid) === text || String(player.id) === text) return player;
  }
  for (const player of state.roundProfiles.values()) {
    if (String(player.uid) === text || String(player.id) === text) return player;
  }
  return null;
}

function mainCityId(uid) {
  if (typeof api.mainCityIdOf === 'function') {
    const id = api.mainCityIdOf(uid);
    if (id) return String(id);
  }
  return typeof api.designatedMainCityId === 'function' ? String(api.designatedMainCityId(playerOf(uid)) || '') : '';
}

const MONEY_RESOURCES = new Set(['钱', '金币']);

function paidAmount(skill, resources, fallback) {
  const cost = skill && skill.cost;
  if (!cost || !resources.has(cost.resource)) return fallback;
  const amount = Math.round(Number(cost.amount) || 0);
  return amount > 0 ? amount : fallback;
}

function boatsFoodLoss(uid) {
  return passiveParams(uid, '破釜沉舟').foodLoss;
}

function payStock(cityId, key, amount) {
  const qty = Math.max(0, Math.round(Number(amount) || 0));
  if (!qty) return true;
  const stock = api.cityStockOf(cityId);
  const have = Math.max(0, Math.floor(Number(stock[key]) || 0));
  if (have < qty) return false;
  api.addCityStock(cityId, key, -qty);
  return true;
}

/** 不区分兵种。人数多的先扣，人数相同则步兵、弓兵、骑兵。 */
function payAnyTroops(cityId, amount) {
  const qty = Math.max(0, Math.round(Number(amount) || 0));
  if (!qty) return true;
  const counts = typeof api.troopCountsOfCity === 'function' ? api.troopCountsOfCity(cityId) : null;
  if (!counts) return false;
  const order = ['infantry', 'archer', 'cavalry'];
  const haveOf = (type) => Math.max(0, Math.floor(Number(counts[type]) || 0));
  if (order.reduce((sum, type) => sum + haveOf(type), 0) < qty) return false;
  let need = qty;
  const types = [...order].sort((a, b) => haveOf(b) - haveOf(a) || order.indexOf(a) - order.indexOf(b));
  for (const type of types) {
    if (need <= 0) break;
    const take = Math.min(haveOf(type), need);
    if (take <= 0) continue;
    api.addCityTroopKind(cityId, type, -take);
    need -= take;
  }
  return need <= 0;
}

function firstOfficeKey(p) {
  const list = typeof api.buildingsOf === 'function' ? api.buildingsOf(p) : [];
  const hit = list.find((entry) => api.buildingIdOf(entry) === 'shogunate');
  if (!hit) return '';
  if (!hit.key) hit.key = 'sg1';
  return hit.key;
}

function schemeBusy(uid) {
  if (typeof api.schemeStateOf !== 'function') return false;
  const data = api.schemeStateOf(uid);
  return Array.isArray(data && data.results) && data.results.some((item) => item && !item.delivered);
}

function shieldCap(cityId) {
  const owner = state.cityOwners.get(String(cityId || '')) || state.cityOwners.get(cityId);
  const base = owner ? passiveParams(owner, '据江设防').baseHp : 3;
  if (typeof api.cityDefenseState !== 'function') return base;
  const defense = api.cityDefenseState(cityId);
  return base + Math.max(0, Math.round(Number(defense && defense.level) || 0));
}

function shieldRow(cityId, create) {
  const key = roomCityKey(cityId);
  let row = wallShields.get(key);
  if (!row && create) {
    row = { hp: 0, lastDay: Number(state.day) || 0 };
    wallShields.set(key, row);
  }
  return row || null;
}

function cityHasWallShield(cityId) {
  const owner = state.cityOwners.get(String(cityId || '')) || state.cityOwners.get(cityId);
  return !!(owner && lordHasSkill(owner, '据江设防'));
}

function lordWallShieldCap(cityId) {
  if (!cityHasWallShield(cityId)) return 0;
  return shieldCap(cityId);
}

function lordWallShield(cityId) {
  if (!cityHasWallShield(cityId)) return 0;
  const row = shieldRow(cityId, false);
  if (!row) return 0;
  return Math.max(0, Math.min(shieldCap(cityId), Math.round(Number(row.hp) || 0)));
}

function grantLordWallShield(cityId) {
  if (!cityHasWallShield(cityId) || shieldRow(cityId, false)) return;
  const row = shieldRow(cityId, true);
  row.hp = shieldCap(cityId);
  row.lastDay = Number(state.day) || 0;
}

function clearLordWallShield(cityId) {
  wallShields.delete(roomCityKey(cityId));
}

function lordWallShieldSnapshot() {
  const prefix = `${currentRoomId() || ''}:`;
  const rows = [];
  for (const [key, row] of wallShields) {
    if (!String(key).startsWith(prefix)) continue;
    rows.push([String(key).slice(prefix.length), {
      hp: Math.max(0, Math.round(Number(row && row.hp) || 0)),
      lastDay: Math.max(0, Math.round(Number(row && row.lastDay) || 0)),
    }]);
  }
  return rows;
}

function restoreLordWallShields(rows) {
  if (!Array.isArray(rows)) return;
  const prefix = `${currentRoomId() || ''}:`;
  for (const key of [...wallShields.keys()]) {
    if (String(key).startsWith(prefix)) wallShields.delete(key);
  }
  for (const pair of rows) {
    const cityId = String(pair && pair[0] || '');
    const row = pair && pair[1] && typeof pair[1] === 'object' ? pair[1] : null;
    if (!cityId || !row) continue;
    wallShields.set(`${prefix}${cityId}`, {
      hp: Math.max(0, Math.round(Number(row.hp) || 0)),
      lastDay: Math.max(0, Math.round(Number(row.lastDay) || 0)),
    });
  }
}

/** 主公技能冷却和主公界面同一口径：一天固定 10 秒，不跟房间规则里的一天长度走。 */
function daySecondsNow() {
  return 10;
}

function dayLengthMs() {
  return Math.max(1000, daySecondsNow() * 1000);
}

/** 把真实毫秒折成游戏天。不足 0.1 天但仍在冷却时显示 0.1 天，避免写成 0 天。 */
function formatCooldownDays(ms) {
  const days = Math.max(0, Number(ms) || 0) / dayLengthMs();
  if (days <= 0) return '0天';
  const rounded = Math.round(days * 10) / 10;
  const shown = rounded > 0 ? rounded : 0.1;
  const text = Number.isInteger(shown) ? String(shown) : shown.toFixed(1);
  return `${text}天`;
}

function readyLeftMs(ready) {
  if (!ready) return 0;
  const now = Date.now();
  const at = Number(ready.at) || 0;
  if (at > now) return at - now;
  const readyDay = Number(ready.day) || 0;
  const day = Number(state.day) || 0;
  if (readyDay > day) {
    const dayMs = dayLengthMs();
    const started = Number(state.dayStartedAt) || 0;
    const into = started > 0 ? Math.max(0, Math.min(dayMs - 1, now - started)) : 0;
    return Math.max(0, (readyDay - day) * dayMs - into);
  }
  return 0;
}

function coolingText(ready) {
  const left = readyLeftMs(ready);
  if (left <= 0) return '';
  return `冷却还剩 ${formatCooldownDays(left)}`;
}

const SIMPLE_GAINS = {
  'yellow-heaven': [['troops', '兵']],
  farm: [['food', '粮']],
  treasure: [['money', '钱']],
  'farm-guard': [['money', '钱'], ['food', '粮']],
  'cheap-grain': [['food', '粮']],
  'han-kin': [['honor', '荣誉']],
};

function simpleCast(skill) {
  const rows = SIMPLE_GAINS[behaviorOf(skill)];
  if (!rows) return null;
  const params = castParams(skill);
  const gains = [];
  let honor = 0;
  for (const [key, label] of rows) {
    const amount = Math.round(Number(params[key]) || 0);
    if (key === 'honor') honor += amount;
    else {
      const stock = key === 'money' ? 'money' : key === 'food' ? 'food' : 'troops';
      gains.push({ key: stock, label, amount });
    }
  }
  const cost = skill && skill.cost;
  if (cost && cost.resource && !STOCK_KEYS[cost.resource]) return null;
  return {
    gains,
    honor,
    cost: cost && cost.resource ? { key: STOCK_KEYS[cost.resource], amount: Math.round(Number(cost.amount) || 0) } : null,
  };
}

function applySimple(p, skill) {
  const plan = simpleCast(skill);
  if (!plan) return null;
  const mainId = mainCityId(p.uid);
  const needsCity = (plan.cost && plan.cost.amount > 0) || plan.gains.length > 0;
  if (needsCity && !mainId) return { ok: false, text: '还没有主城，技能无法结算' };
  if (plan.cost && plan.cost.amount > 0 && !payStock(mainId, plan.cost.key, plan.cost.amount)) {
    return { ok: false, text: `主城${STOCK_LABELS[plan.cost.key] || '资源'}不够，不能使用「${skill.name}」` };
  }
  for (const gain of plan.gains) api.addCityStock(mainId, gain.key, gain.amount);
  if (plan.honor > 0) {
    const res = api.ensureRoundResources(p.uid);
    res.honor = (Number(res.honor) || 0) + plan.honor;
    api.noteDirtyShell(p.uid);
  }
  const parts = [];
  if (plan.cost && plan.cost.amount > 0) parts.push(`消耗${STOCK_LABELS[plan.cost.key]} ${plan.cost.amount}`);
  for (const gain of plan.gains) parts.push(`获得${gain.label} ${gain.amount}`);
  if (plan.honor > 0) parts.push(`获得荣誉 ${plan.honor}`);
  return { ok: true, text: `已使用「${skill.name}」：${parts.join('，')}` };
}

/** 技能效果落到领主和内阁时，受益的人各收一条提示和一条通知。施放者已有技能回执提示，这里只补通知。 */
function noteSharedSkill(caster, uids, skillName, benefit, kind) {
  const circle = [];
  const seen = new Set();
  for (const uid of uids) {
    const id = Number(uid);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    circle.push(id);
  }
  const others = circle.filter((uid) => uid !== Number(caster.uid));
  if (!others.length) return;
  const noticeKind = kind === 'battle' ? 'attack' : 'transport';
  const category = kind === 'battle' ? 'battle' : 'resource';
  const tell = (uid, toast) => {
    const player = state.players.get(uid) || state.players.get(Number(uid));
    if (!player || !player.ws) return;
    const text = Number(uid) === Number(caster.uid)
      ? `你使用了「${skillName}」：${benefit}`
      : `${caster.name} 使用了「${skillName}」：${benefit}`;
    if (toast) send(player.ws, { t: 'toast', tone: 'good', category, text });
    send(player.ws, { t: 'player-notice', kind: noticeKind, at: Date.now(), text });
  };
  tell(caster.uid, false);
  for (const uid of others) tell(uid, true);
}

function noteLordSkillHit(fromUid, toUid, casterText, targetText) {
  if (!toUid || Number(fromUid) === Number(toUid)) return;
  const tell = (uid, text) => {
    const player = playerOf(uid);
    if (!player || !player.ws || !text) return;
    send(player.ws, { t: 'toast', tone: 'warn', category: 'warn', text });
    send(player.ws, { t: 'player-notice', kind: 'warn', at: Date.now(), text });
  };
  tell(fromUid, casterText);
  tell(toUid, targetText);
}

function replySkill(p, skillId, body) {
  const ready = skillReady.get(skillReadyKey(p.uid, skillId));
  const skill = skillOf(p.uid, skillId);
  send(p.ws, {
    t: 'lord-skill-result',
    skillId: Number(skillId) || 0,
    readyDay: ready && ready.day ? ready.day : 0,
    readyAt: ready && ready.at ? ready.at : 0,
    cooldownTotalMs: ready && ready.totalMs ? ready.totalMs : 0,
    status: skill ? lordSkillStatus(p.uid, behaviorOf(skill)) : '',
    fireOx: runtimeOf(p.uid).fireOx === true,
    fireWall: runtimeOf(p.uid).fireWall === true,
    daggerCities: lordDaggerCities(p.uid),
    ...body,
  });
}

function markReady(p, skill, extra = {}) {
  const now = Date.now();
  let ms = 0;
  if (extra.ms != null && extra.ms !== '') {
    ms = Math.max(0, Math.round(Number(extra.ms) || 0));
  } else if (extra.days || extra.seconds) {
    ms = lordCooldownMsOf({ days: extra.days, seconds: extra.seconds }, daySecondsNow());
  } else {
    ms = lordCooldownMsOf(skill && skill.cooldown, daySecondsNow());
  }
  const until = ms > 0
    ? { at: now + ms, totalMs: ms, startedAt: now }
    : { at: 0, totalMs: 0, startedAt: now };
  skillReady.set(skillReadyKey(p.uid, skill && skill.id), until);
}

function finishSkill(p, skill, text, extra) {
  markReady(p, skill, extra);
  if (typeof api.noteGoalEvent === 'function') api.noteGoalEvent(p.uid, 'lordSkill');
  if (typeof api.broadcastResources === 'function') api.broadcastResources();
  if (typeof api.broadcastMarchState === 'function') api.broadcastMarchState();
  return replySkill(p, skill && skill.id, { ok: true, text });
}

function cityById(cityId) {
  const map = typeof api.roomMap === 'function' ? api.roomMap() : null;
  if (!map || !Array.isArray(map.cities)) return null;
  return map.cities.find((city) => city && String(city.id) === String(cityId)) || null;
}

function ownsCity(uid, cityId) {
  const owner = state.cityOwners.get(String(cityId || '')) || state.cityOwners.get(cityId);
  return !!owner && Number(owner) === Number(uid);
}

/** 附庸只选自己的主城和副城。内阁选领主和全体内阁的主城、副城。领主再加全体附庸的主城、副城。 */
function bridgePickOwners(uid) {
  const info = vassalInfoOf(uid);
  const cabinet = !!(info && info.cabinet);
  const isLeader = !info || !Number(info.lordUid);
  const owners = new Set();
  if (!isLeader && !cabinet) {
    owners.add(Number(uid));
    return owners;
  }
  const lordUid = isLeader ? Number(uid) : Number(info.lordUid);
  owners.add(lordUid);
  for (const [vassalUid, row] of state.vassalInfo) {
    if (!row || Number(row.lordUid) !== lordUid) continue;
    if (!isLeader && row.cabinet !== true) continue;
    owners.add(Number(vassalUid));
  }
  return owners;
}

function canPickBridgeCity(p, cityId) {
  const owner = state.cityOwners.get(String(cityId || '')) || state.cityOwners.get(cityId);
  if (!owner) return false;
  return bridgePickOwners(p.uid).has(Number(owner));
}

function bridgeSlowPercent(uid) {
  return clampSlowPercent(passiveParams(uid, '据水断桥').slowPercent);
}

function bridgeWindowOf(uid, pack) {
  const until = Number(pack && pack.bridgeUntil) || 0;
  const storedFrom = Number(pack && pack.bridgeFrom) || 0;
  const from = storedFrom > 0 ? storedFrom : Math.max(0, until - passiveParams(uid, '据水断桥').durationMs);
  const root = typeof api.factionRootUid === 'function' ? api.factionRootUid(uid) : Number(uid);
  return {
    cityId: String(pack.bridgeCityId),
    from,
    until,
    factionRootId: root,
    factionKey: `f:${root}`,
    slowPercent: bridgeSlowPercent(uid),
  };
}

function lordBridgeWindows() {
  const rows = [];
  for (const uid of state.roundPlayers) {
    const pack = runtimeOf(uid);
    if (!pack.bridgeCityId || !(Number(pack.bridgeUntil) > 0)) continue;
    const row = bridgeWindowOf(uid, pack);
    if (row.until > row.from) rows.push(row);
  }
  return rows;
}

/** 到点的据水断桥从运行时拿走。行军模块把它记到还在走的部队上，路线仍然不动。 */
function takeExpiredLordBridges(now) {
  const expired = [];
  for (const uid of state.roundPlayers) {
    const pack = runtimeOf(uid);
    if (!pack.bridgeCityId || !(Number(pack.bridgeUntil) > 0) || Number(pack.bridgeUntil) > now) continue;
    const row = bridgeWindowOf(uid, pack);
    pack.bridgeCityId = '';
    pack.bridgeFrom = 0;
    pack.bridgeUntil = 0;
    if (row.until > row.from) expired.push(row);
  }
  return expired;
}

function castIntel(p, skill, msg) {
  if (castParams(skill).requireOffice && (typeof api.hasShogunate !== 'function' || !api.hasShogunate(p))) {
    return { ok: false, text: '需要先建造谋略府' };
  }
  const office = firstOfficeKey(p);
  if (castParams(skill).requireOffice && !office) return { ok: false, text: '需要先建造谋略府' };
  const cityId = String((msg && (msg.cityId || msg.targetCityId)) || '');
  if (!cityId) return { ok: false, text: '请选择一座城池' };
  const ran = api.runSchemeAction(p, 'intel', { cityId, buildingKey: office, lordFree: true });
  if (ran === false) return { ok: false, text: `「${skill.name}」没有结算成功` };
  const owner = state.cityOwners.get(cityId) || state.cityOwners.get(Number(cityId));
  const target = owner ? playerOf(owner) : null;
  if (target) {
    noteLordSkillHit(
      p.uid,
      target.uid,
      `你的「${skill.name}」命中了 ${target.name}`,
      `${p.name} 的「${skill.name}」侦察了你的城池`,
    );
  }
  return { ok: true, text: `已使用「${skill.name}」，情报立即结算` };
}

function shuffleKinds(list) {
  const kinds = list.slice();
  for (let i = kinds.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [kinds[i], kinds[j]] = [kinds[j], kinds[i]];
  }
  return kinds;
}

function fireBuildingCount(ref) {
  if (!ref || !ref.city) return 0;
  if (ref.target && typeof api.buildingsOfCity === 'function') {
    const list = api.buildingsOfCity(ref.target, ref.city.id);
    return Array.isArray(list) ? list.length : 0;
  }
  const list = ref.neutral && Array.isArray(ref.neutral.buildings) ? ref.neutral.buildings : [];
  return list.length;
}

/** 从当前这座幕府里挑两个能放的谋略。冷却中、未启用、目标没有可烧建筑的都不算。 */
function twinSchemePick(p, cityId, officeKey, count) {
  const ref = typeof api.schemeTargetByCity === 'function' ? api.schemeTargetByCity(p, cityId) : null;
  if (!ref || !ref.city) return { ok: false, text: '请选择一座目标城池' };
  if (ref.own) return { ok: false, text: '计谋不能对自己的城池使用' };
  const ready = [];
  for (const kind of SCHEME_KINDS) {
    if (typeof api.schemeSkillConfigured === 'function' && !api.schemeSkillConfigured(kind)) continue;
    const left = typeof api.schemeCooldownMsLeft === 'function'
      ? api.schemeCooldownMsLeft(p.uid, kind, officeKey)
      : 0;
    if (left > 0) continue;
    if (kind === 'fire' && fireBuildingCount(ref) <= 0) continue;
    ready.push(kind);
  }
  if (ready.length < count) return { ok: false, text: '可用谋略不足，不能使用「多计并施」' };
  return { ok: true, kinds: shuffleKinds(ready).slice(0, count) };
}

function castTwinSchemes(p, skill, msg) {
  const params = castParams(skill);
  if (params.requireOffice && (typeof api.hasShogunate !== 'function' || !api.hasShogunate(p))) {
    return { ok: false, text: '需要先建造谋略府' };
  }
  if (params.blockWhileScheme && schemeBusy(p.uid)) return { ok: false, text: '当前还有谋略在执行，不能使用「多计并施」' };
  const office = firstOfficeKey(p);
  const cityId = String((msg && (msg.cityId || msg.targetCityId)) || '');
  if (!office || !cityId) return { ok: false, text: '请选择一座目标城池' };
  const mainId = mainCityId(p.uid);
  if (!mainId) return { ok: false, text: '还没有主城，技能无法结算' };
  const picked = twinSchemePick(p, cityId, office, params.schemeCount);
  if (!picked.ok) return picked;
  const cost = paidAmount(skill, MONEY_RESOURCES, 500);
  if (!payStock(mainId, 'money', cost)) return { ok: false, text: '主城钱不够，不能使用「多计并施」' };
  const names = [];
  for (const kind of picked.kinds) {
    const ran = api.runSchemeAction(p, kind, {
      cityId,
      buildingKey: office,
      lordFree: true,
      followCooldown: true,
      lordRandomFire: true,
    });
    if (ran === false) continue;
    names.push(typeof api.schemeSkillLabel === 'function' ? api.schemeSkillLabel(kind) : kind);
  }
  if (names.length < params.schemeCount) {
    return { ok: false, text: names.length ? `「多计并施」只放出了${names.join('、')}` : '「多计并施」没有放出谋略' };
  }
  const owner = state.cityOwners.get(cityId) || state.cityOwners.get(Number(cityId));
  const target = owner ? playerOf(owner) : null;
  if (target) {
    noteLordSkillHit(
      p.uid,
      target.uid,
      `你的「${skill.name}」命中了 ${target.name}，对其发动${names.join('、')}`,
      `${p.name} 的「${skill.name}」命中了你，发动了${names.join('、')}`,
    );
  }
  return { ok: true, text: `已使用「${skill.name}」：对目标发动${names.join('、')}，计谋结果立即结算` };
}

function assassinationCooldownMs(skill) {
  const configured = lordCooldownMsOf(skill && skill.cooldown, daySecondsNow());
  if (configured > 0) return configured;
  return 7 * dayLengthMs();
}

function lordDaggerCities(uid) {
  const list = runtimeOf(uid).daggerCities;
  return Array.isArray(list) ? list.map((id) => String(id)).filter(Boolean) : [];
}

function castAssassination(p, skill) {
  if (castParams(skill).requireOffice && (typeof api.hasShogunate !== 'function' || !api.hasShogunate(p))) {
    return { ok: false, text: '需要先建造谋略府' };
  }
  const offices = typeof api.playerShogunates === 'function' ? api.playerShogunates(p) : [];
  const cities = [...new Set(offices.map((office) => String(office.cityId || '')).filter(Boolean))];
  if (castParams(skill).requireOffice && !cities.length) return { ok: false, text: '需要先建造谋略府' };
  const mainId = mainCityId(p.uid);
  if (!mainId) return { ok: false, text: '还没有主城，技能无法结算' };
  const cost = paidAmount(skill, MONEY_RESOURCES, 3000);
  if (!payStock(mainId, 'money', cost)) return { ok: false, text: '主城钱不够，不能使用「图穷匕见」' };
  runtimeOf(p.uid).daggerCities = cities;
  if (typeof api.sendSchemeState === 'function') api.sendSchemeState(p);
  return {
    ok: true,
    text: '已使用「图穷匕见」：主城和副城已建成的幕府获得计谋「图穷匕见」',
    ms: assassinationCooldownMs(skill),
  };
}

function castGift(p, skill, msg) {
  const target = playerOf(msg && (msg.playerId || msg.uid || msg.targetUid));
  if (!target || Number(target.uid) === Number(p.uid)) return { ok: false, text: '请选择一名其他玩家' };
  if (!state.roundPlayers.has(target.uid) && !state.roundPlayers.has(Number(target.uid))) {
    return { ok: false, text: '对方不在本局' };
  }
  const fromId = mainCityId(p.uid);
  const toId = mainCityId(target.uid);
  if (!fromId || !toId) return { ok: false, text: '双方都要有主城，才能完成投资' };
  const amount = paidAmount(skill, MONEY_RESOURCES, 1000);
  if (!payStock(fromId, 'money', amount)) return { ok: false, text: '主城钱不够，不能使用「囤积居奇」' };
  api.addCityStock(toId, 'money', amount);
  noteLordSkillHit(
    p.uid,
    target.uid,
    `你的「${skill.name}」已把 ${amount} 钱投资给 ${target.name}`,
    `${p.name} 的「${skill.name}」命中了你，向你投资了 ${amount} 钱`,
  );
  return { ok: true, text: `已使用「${skill.name}」：把 ${amount} 钱投资给 ${target.name}` };
}

function pushRecruitBoost(casterUid) {
  if (typeof api.sendTo !== 'function') return;
  const targets = [];
  for (const uid of castAudience(casterUid).filter((id) => audienceCovers(runtimeOf(casterUid).recruitCovered, casterUid, id))) {
    if (typeof api.noteDirtyShell === 'function') api.noteDirtyShell(uid);
    const player = state.players.get(uid) || state.players.get(Number(uid));
    if (!player || !player.ws) continue;
    const until = lordRecruitBoostUntil(uid);
    targets.push({ player, until });
  }
  for (const row of targets) {
    api.sendTo([row.player], {
      t: 'recruit-boost',
      until: row.until,
      percent: row.until > Date.now() ? passiveParams(casterUid, '府兵征募').speedPercent : 0,
    });
  }
  if (typeof api.queueResourceFlush === 'function') api.queueResourceFlush();
}

function pushBuildBoost(casterUid) {
  if (typeof api.sendTo !== 'function') return;
  const until = Number(runtimeOf(casterUid).buildUntil) || 0;
  const targets = [];
  for (const uid of castAudience(casterUid).filter((id) => audienceCovers(runtimeOf(casterUid).buildCovered, casterUid, id))) {
    const player = state.players.get(uid) || state.players.get(Number(uid));
    if (player && player.ws) targets.push(player);
  }
  if (targets.length) api.sendTo(targets, { t: 'build-boost', until });
}

function castTimed(p, skill, field, ms, text) {
  const pack = runtimeOf(p.uid);
  pack[field] = Date.now() + ms;
  armTimedBuff(ms);
  restampMarches();
  if (field === 'marchUntil') {
    const publish = () => {
      if (typeof api.broadcastMarchState === 'function') api.broadcastMarchState();
    };
    publish();
    later(ms, publish);
  }
  if (field === 'recruitUntil') {
    pack.recruitCovered = castAudience(p.uid);
    noteSharedSkill(p, pack.recruitCovered, skill.name, text, 'resource');
    if (typeof api.restampRecruitJobs === 'function') api.restampRecruitJobs();
    pushRecruitBoost(p.uid);
    const casterUid = p.uid;
    later(ms, () => {
      if (typeof api.restampRecruitJobs === 'function') api.restampRecruitJobs();
      pushRecruitBoost(casterUid);
    });
  }
  if (field === 'buildUntil') {
    pack.buildCovered = castAudience(p.uid);
    pushBuildBoost(p.uid);
    noteSharedSkill(p, pack.buildCovered, skill.name, text, 'resource');
  }
  return { ok: true, text };
}

function castWallRepair(p, skill) {
  const mainId = mainCityId(p.uid);
  if (!mainId) return { ok: false, text: '还没有主城，技能无法结算' };
  const cur = api.cityDefenseState(mainId);
  if (!cur || cur.max <= 0) return { ok: false, text: '主城还没有城墙' };
  if (typeof api.cityInCombat === 'function' && api.cityInCombat(mainId)) {
    return { ok: false, text: '交战中不能修复城防' };
  }
  if (cur.hp >= cur.max) return { ok: false, text: '主城城墙耐久已满' };
  const cost = paidAmount(skill, MONEY_RESOURCES, 200);
  if (!payStock(mainId, 'money', cost)) return { ok: false, text: '主城钱不够，不能使用「北筑长城」' };
  const repair = castParams(skill).repairHp;
  api.writeCityDefense(mainId, cur.level, Math.min(cur.max, cur.hp + repair));
  return { ok: true, text: `已使用「${skill.name}」：主城城墙恢复 ${repair} 点耐久` };
}

function castDecoys(p, skill) {
  if (!mainCityId(p.uid)) return { ok: false, text: '还没有主城，技能无法结算' };
  if (mainCityUnderAttack(p.uid)) return { ok: false, text: '主城正在交战，不能生成疑军' };
  const gain = castParams(skill).decoys;
  const march = ensureHomeDecoyArmy(p.uid, gain);
  if (!march) return { ok: false, text: '主城没有核心点，不能生成疑军' };
  const next = Math.max(0, Math.round(Number(march.decoyTroops) || Number(march.troops) || 0));
  return { ok: true, text: `已使用「${skill.name}」：主城部队「${march.name}」+${gain}，现有 ${next} 个疑兵。疑兵可以累积，不并入守军，不耗粮，接战后消失` };
}

/**
 * 隐身部队当前谁能看见。按现在的从属关系算，不看施放时的名单。
 * 领主和内阁：领主本人加上全体内阁。普通附庸：只有本人和直属领主。
 * 叛乱脱离后，原来的领主和内阁不再在这名单里。
 */
function hideAudience(uid) {
  const self = Number(uid);
  const info = vassalInfoOf(uid);
  const lordUid = info && Number(info.lordUid) ? Number(info.lordUid) : 0;
  if (lordUid && info.cabinet !== true) return [self, lordUid];
  if (lordUid && info.cabinet === true) return withCabinet(lordUid).map(Number);
  return withCabinet(self).map(Number);
}

function marchStand(march) {
  if (!march) return null;
  if (march.status === 'garrison') return march.target || march.from || null;
  return march.from || march.target || null;
}

/** 还停在城池核心上的驻军是守军，不是外派。 */
function isCityGarrisonMarch(march) {
  if (!march || march.status !== 'garrison') return false;
  const cell = marchStand(march);
  if (!cell) return true;
  return !!cityAtCore(Math.round(Number(cell.x)), Math.round(Number(cell.y)));
}

function ownedFieldMarch(march, uid) {
  if (!march || Number(march.uid) !== Number(uid) || march.abandoned === true) return false;
  if ((Number(march.troops) || 0) <= 0) return false;
  if (isCityGarrisonMarch(march)) return false;
  return march.status === 'marching'
    || march.status === 'returning'
    || march.status === 'garrison'
    || march.status === 'fighting';
}

function castHide(p, skill, msg) {
  const id = String((msg && (msg.marchId || msg.id)) || '');
  const march = state.marches.get(id);
  if (!march || Number(march.uid) !== Number(p.uid)) return { ok: false, text: '请选择自己派出的一支军队' };
  if (!ownedFieldMarch(march, p.uid)) return { ok: false, text: '只能指定自己派出的部队，守军不能隐身' };
  if (march.hidden === true) return { ok: false, text: '这支部队已经隐身' };
  if (march.status === 'fighting' || march.battleId) return { ok: false, text: '交战中的军队不能隐身' };
  const viewers = hideAudience(p.uid);
  march.hidden = true;
  march.hiddenViewers = viewers;
  if (typeof api.bumpMarchStruct === 'function') api.bumpMarchStruct(march);
  const info = vassalInfoOf(p.uid);
  const vassalOnly = !!(info && info.cabinet !== true && Number(info.lordUid));
  const benefit = vassalOnly
    ? '这支外派部队只对你和领主可见，接战后显形'
    : '这支外派部队只对你、领主和内阁可见，附庸看不见，接战后显形';
  noteSharedSkill(p, viewers, skill.name, benefit, 'battle');
  const name = String(march.name || '').trim() || '这支军队';
  return { ok: true, text: `已使用「${skill.name}」：「${name}」${benefit}` };
}

function castBridge(p, skill, msg) {
  const cityId = String((msg && (msg.cityId || msg.targetCityId)) || '');
  if (!cityById(cityId)) return { ok: false, text: '请选择一座城池' };
  if (!canPickBridgeCity(p, cityId)) return { ok: false, text: '附庸只能指定自己的主城和副城；内阁只能指定领主和内阁的主城、副城；领主可以指定附庸、内阁和自己的主城、副城' };
  const pack = runtimeOf(p.uid);
  const now = Date.now();
  const duration = passiveParams(p.uid, '据水断桥').durationMs;
  pack.bridgeCityId = cityId;
  pack.bridgeFrom = now;
  pack.bridgeUntil = now + duration;
  // 不重算已有路线，也不把这座城写进寻路代价。部队走到城池格上时才把行军时间停住。
  const city = cityById(cityId);
  const map = typeof api.roomMap === 'function' ? api.roomMap() : null;
  if (map && typeof api.marchCellAt === 'function' && typeof api.cityIndexAt === 'function') {
    const seen = new Set();
    for (const march of state.marches.values()) {
      if (!march || sameFaction(march.uid, p.uid) || seen.has(Number(march.uid))) continue;
      const cell = api.marchCellAt(march, now);
      if (!cell) continue;
      const index = api.cityIndexAt(map, cell.x, cell.y);
      const here = index >= 0 && map.cities ? map.cities[index] : null;
      if (!here || String(here.id) !== String(cityId)) continue;
      seen.add(Number(march.uid));
      const target = playerOf(march.uid);
      if (!target) continue;
      noteLordSkillHit(
        p.uid,
        target.uid,
        `你的「${skill.name}」命中了 ${target.name}，对方军队在「${city ? city.name : '这座城'}」无法移动`,
        `${p.name} 的「${skill.name}」命中了你，军队在「${city ? city.name : '这座城'}」无法移动`,
      );
    }
  }
  const bridgeText = `${secondsLabel(duration)} 秒内非本势力军队在「${city ? city.name : '这座城'}」领地无法移动`;
  noteSharedSkill(p, cabinetCircle(p.uid), skill.name, bridgeText, 'battle');
  return { ok: true, text: `已使用「${skill.name}」：${bridgeText}` };
}

function castReform(p, skill, msg) {
  const mode = String((msg && (msg.reform || msg.mode)) || '');
  const pack = runtimeOf(p.uid);
  const current = pack.reform === 'food' || pack.reform === 'money' ? pack.reform : '';
  if (mode === 'clear') {
    if (!current) return { ok: false, text: '当前没有变法方案，不能取消' };
    pack.reform = '';
    return { ok: true, text: `已使用「${skill.name}」：已取消当前方案` };
  }
  if (mode !== 'food' && mode !== 'money') return { ok: false, text: '请选择变法方案' };
  if (mode === current) return { ok: false, text: '同一个变法方案不能连续执行' };
  pack.reform = mode;
  const params = passiveParams(p.uid, '变法');
  const text = mode === 'food'
    ? `降低${params.cutPercent}%钱收入以提升${params.boostPercent}%粮收入`
    : `降低${params.cutPercent}%粮收入以提升${params.boostPercent}%钱收入`;
  return { ok: true, text: `已使用「${skill.name}」：${text}。只影响主城` };
}

function castAmbush(p, skill, msg) {
  const x = Math.round(Number(msg && msg.x));
  const y = Math.round(Number(msg && msg.y));
  const map = typeof api.roomMap === 'function' ? api.roomMap() : null;
  const height = map && Array.isArray(map.grid) ? map.grid.length : 0;
  const width = map && map.grid && map.grid[0] ? map.grid[0].length : 0;
  if (!map || !Number.isInteger(x) || !Number.isInteger(y) || y < 0 || x < 0 || y >= height || x >= width) {
    return { ok: false, text: '请在地图上选择一个格子' };
  }
  if (ambushOnCell(x, y)) return { ok: false, text: '这个格子已经有伏兵，不能再放一支' };
  const mainId = mainCityId(p.uid);
  if (!mainId) return { ok: false, text: '还没有主城，技能无法结算' };
  if (!payAnyTroops(mainId, paidAmount(skill, new Set(['兵']), 2))) {
    return { ok: false, text: '主城兵不够，不能使用「愿者上钩」' };
  }
  runtimeOf(p.uid).ambushes.push({ x, y, uid: p.uid, skillId: Number(skill.id) || 0, viewers: castAudience(p.uid) });
  pushLordAmbushes(p.uid);
  noteSharedSkill(p, cabinetCircle(p.uid), skill.name, `在 (${x}, ${y}) 设下伏兵，你和内阁都能看到`, 'battle');
  return { ok: true, text: `已使用「${skill.name}」：在 (${x}, ${y}) 设下伏兵` };
}

function marchOnFactionLand(march, uid, map, now) {
  const cell = api.marchCellAt(march, now);
  if (!cell) return false;
  const index = api.cityIndexAt(map, cell.x, cell.y);
  const city = index >= 0 && map.cities ? map.cities[index] : null;
  if (!city) return false;
  const owner = cityOwnerUid(city.id);
  return !!(owner && sameFaction(owner, uid));
}

function floodEffectCity(march, uid, map, now) {
  if (!marchOnFactionLand(march, uid, map, now)) return null;
  const cell = api.marchCellAt(march, now);
  const index = cell ? api.cityIndexAt(map, cell.x, cell.y) : -1;
  return index >= 0 && map.cities ? map.cities[index] : null;
}

function sendLossNotice(player, text) {
  if (!player || !player.ws || !text) return;
  send(player.ws, { t: 'toast', tone: 'danger', category: 'loss', text });
  send(player.ws, { t: 'player-notice', kind: 'loss', at: Date.now(), text });
}

function castFlood(p, skill) {
  const map = typeof api.roomMap === 'function' ? api.roomMap() : null;
  if (!map || typeof api.cityIndexAt !== 'function' || typeof api.marchCellAt !== 'function') {
    return { ok: false, text: '当前地图不可用' };
  }
  let hit = 0;
  const now = Date.now();
  const summary = '己方势力城池范围内的非本势力军队';
  const byCity = new Map();
  for (const march of [...state.marches.values()]) {
    if (!march || sameFaction(march.uid, p.uid)) continue;
    const city = floodEffectCity(march, p.uid, map, now);
    if (!city) continue;
    const before = typeof api.aliveTroopsOfMarch === 'function'
      ? api.aliveTroopsOfMarch(march, now)
      : Math.max(0, Math.round(Number(march.troops) || 0));
    const loss = castParams(skill).troopLoss;
    const next = Math.max(0, before - loss);
    const inBattle = march.battleId && state.battles.has(march.battleId);
    if (inBattle && typeof api.applyFoodLossToMarch === 'function') {
      api.applyFoodLossToMarch(march, next, now);
    } else {
      march.troops = next;
      if (march.troops <= 0) state.marches.delete(march.id);
      else if (typeof api.bumpMarchStruct === 'function') api.bumpMarchStruct(march);
    }
    hit += 1;
    const cityId = String(city.id);
    const bucket = byCity.get(cityId) || {
      name: city.name || '城池',
      ownerUid: cityOwnerUid(city.id),
      troops: new Map(),
      total: 0,
    };
    bucket.total += loss;
    const troopUid = Number(march.uid);
    bucket.troops.set(troopUid, (bucket.troops.get(troopUid) || 0) + 1);
    byCity.set(cityId, bucket);
  }
  for (const bucket of byCity.values()) {
    const owner = playerOf(bucket.ownerUid);
    sendLossNotice(owner, `${p.name} 的「${skill.name}」在「${bucket.name}」造成战损，非本势力军队损失 ${bucket.total} 兵`);
    for (const [uid, count] of bucket.troops) {
      const target = playerOf(uid);
      sendLossNotice(target, `${p.name} 的「${skill.name}」命中了你在「${bucket.name}」的军队，损失 ${count} 兵`);
    }
  }
  noteSharedSkill(p, cabinetCircle(p.uid), skill.name, `${summary}共损失 ${hit} 兵`, 'battle');
  return { ok: true, text: `已使用「${skill.name}」：${summary}共损失 ${hit} 兵` };
}

function secondsLabel(ms) {
  const rounded = Math.round((Number(ms) || 0) / 100) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function castNamed(p, skill, msg) {
  const name = behaviorOf(skill);
  const pack = runtimeOf(p.uid);
  const label = skillLabelOf(skill);
  if (name === 'intel') return castIntel(p, skill, msg);
  if (name === 'invest') return castGift(p, skill, msg);
  if (name === 'recruit' || name === 'build' || name === 'march') {
    const params = passiveParams(p.uid, name);
    const seconds = secondsLabel(params.durationMs);
    const field = name === 'recruit' ? 'recruitUntil' : name === 'build' ? 'buildUntil' : 'marchUntil';
    const text = name === 'recruit'
      ? `已使用「${label}」：${seconds} 秒内你和内阁的招兵速度提高 ${params.speedPercent}%`
      : name === 'build'
        ? `已使用「${label}」：${seconds} 秒内你和内阁的建造速度提高 ${params.speedPercent}%`
        : `已使用「${label}」：${seconds} 秒内你的军队移动速度×${params.speedMultiplier}`;
    return castTimed(p, skill, field, params.durationMs, text);
  }
  if (name === 'wall-repair') return castWallRepair(p, skill);
  if (name === 'twin-scheme') return castTwinSchemes(p, skill, msg);
  if (name === 'decoy') return castDecoys(p, skill);
  if (name === 'hide-march') return castHide(p, skill, msg);
  if (name === 'extort') {
    const rate = extortPercent(p.uid);
    pack.taxStage = 'shown';
    pack.taxNext = true;
    warnExtortVassals(p, rate);
    if (typeof api.broadcastRelations === 'function') api.broadcastRelations();
    return { ok: true, text: `已使用「${label}」：下一轮结算时，附庸钱税、粮税按 ${rate}% 计算` };
  }
  if (name === 'reform') return castReform(p, skill, msg);
  if (name === 'fire-ox') {
    pack.fireOx = true;
    pack.fireOxSkillId = Number(skill.id) || 0;
    const count = castParams(skill).buildings;
    return { ok: true, text: `已使用「${label}」：下一次放火成功时，额外烧毁目标城池的 ${count} 座建筑` };
  }
  if (name === 'dagger') return castAssassination(p, skill, msg);
  if (name === 'flood') return castFlood(p, skill);
  if (name === 'bridge') return castBridge(p, skill, msg);
  if (name === 'fire-wall') {
    pack.fireWall = true;
    return { ok: true, text: `已使用「${label}」：下一次火攻成功时，波及周围非己方城池，无视阻断` };
  }
  if (name === 'ambush') return castAmbush(p, skill, msg);
  if (name === 'boats') {
    const params = passiveParams(p.uid, '破釜沉舟');
    pack.starveNext = true;
    pack.boatsUntil = Date.now() + params.durationMs;
    armTimedBuff(params.durationMs);
    const seconds = secondsLabel(params.durationMs);
    return { ok: true, text: `已使用「${label}」：下一次结算主城和直辖城粮 -${params.foodLoss}，粮可以扣成负数；${seconds} 秒内无增援伤害×${params.damageMultiplier}，不能被增援，你的部队不能作为援军或进入混战` };
  }
  return null;
}

function onLordSkillUse(p, msg) {
  if (!p) return;
  const skillId = msg && msg.skillId;
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return replySkill(p, skillId, { ok: false, text: '不在本局对局中，不能使用技能' });
  }
  const skill = skillOf(p.uid, skillId);
  if (!skill || !behaviorOf(skill)) {
    return replySkill(p, skillId, { ok: false, text: '还没有可以使用的主公技能' });
  }
  const kind = behaviorUseKind(behaviorOf(skill));
  if (kind === 'passive' || kind === 'opening') {
    return replySkill(p, skill.id, { ok: false, text: `「${skillLabelOf(skill)}」是被动技能，不能手动使用` });
  }
  const cooling = coolingText(skillReady.get(skillReadyKey(p.uid, skill.id)));
  if (cooling) return replySkill(p, skill.id, { ok: false, text: `「${skillLabelOf(skill)}」${cooling}` });
  const named = kind === 'active' || kind === 'toggle' ? castNamed(p, skill, msg || {}) : null;
  const result = named || applySimple(p, skill);
  if (!result) {
    return replySkill(p, skill.id, { ok: false, text: `「${skillLabelOf(skill)}」还不能结算` });
  }
  if (!result.ok) return replySkill(p, skill.id, result);
  return finishSkill(p, skill, result.text, result);
}

export const wsHandlers = {
  'lord-skill-use': onLordSkillUse,
};

export const httpClaims = [
  { method: 'GET', pathname: '/api/lords' },
  { method: 'POST', pathname: '/api/lords/active' },
];

export function handleHttp(req, res, url) {
  if (url.pathname === '/api/lords' && req.method === 'GET') {
    const acc = accountOf(url.searchParams.get('token'));
    if (!acc) {
      sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
      return true;
    }
    sendJson(res, 200, publicPayload(acc.uid));
    return true;
  }

  if (url.pathname === '/api/lords/active' && req.method === 'POST') {
    readJsonBody(req, 64 * 1024)
      .then((body) => {
        const acc = accountOf(body && body.token);
        if (!acc) {
          sendJson(res, 401, { ok: false, error: '账号无效或不存在，请重新登录' });
          return;
        }
        if (body && body.random === true) {
          if (typeof api.lordChangeBlocked === 'function' && api.lordChangeBlocked(acc.uid)) {
            sendJson(res, 400, { ok: false, error: '准备后不能更换主公' });
            return;
          }
          if (typeof api.markRoomLordRandom !== 'function' || !api.markRoomLordRandom(acc.uid)) {
            sendJson(res, 400, { ok: false, error: '当前不在可以选择主公的房间里' });
            return;
          }
          sendJson(res, 200, publicPayload(acc.uid));
          return;
        }
        const lord = lordById(body && body.lordId);
        if (!lord) {
          sendJson(res, 400, { ok: false, error: '没有这个主公' });
          return;
        }
        if (!ownedPortraits(acc.uid).has(lord.portrait || '')) {
          sendJson(res, 400, { ok: false, error: '还没有这个主公' });
          return;
        }
        if (typeof api.lordChangeBlocked === 'function' && api.lordChangeBlocked(acc.uid)) {
          sendJson(res, 400, { ok: false, error: '准备后不能更换主公' });
          return;
        }
        picks.set(Number(acc.uid), lord.id);
        persistPicks();
        pushPick(Number(acc.uid));
        if (typeof api.notePartyLord === 'function') api.notePartyLord(acc.uid);
        sendJson(res, 200, publicPayload(acc.uid));
      })
      .catch(() => sendJson(res, 400, { ok: false, error: '选择主公参数错误' }));
    return true;
  }

  return false;
}

function applyOpeningLordSkills(p, cityId) {
  if (!p || !cityId) return;
  const opening = openingContributions(boundSkills(p.uid));
  for (const row of opening.gains) {
    const key = STOCK_KEYS[row.token];
    if (key) api.addCityStock(cityId, key, row.amount);
  }
  if (opening.shield) {
    const shield = shieldRow(cityId, true);
    shield.hp = shieldCap(cityId);
    shield.lastDay = Number(state.day) || 0;
  }
}

function lordYieldScales(uid, scope) {
  let money = 1;
  let food = 1;
  let reform = '';
  const mainCity = !!(scope && scope.mainCity);
  for (const playerUid of state.roundPlayers) {
    if (lordHasSkill(playerUid, '宽农安民') && coveredBy(playerUid, uid)) {
      food *= foodYieldMultiplier(passiveParams(playerUid, '宽农安民').foodPercent);
    }
    if (mainCity && Number(playerUid) === Number(uid) && lordHasSkill(uid, '变法')) {
      const mode = runtimeOf(uid).reform;
      const params = passiveParams(uid, '变法');
      if (mode === 'food') {
        reform = mode;
        money *= cutMultiplier(params.cutPercent);
        food *= boostMultiplier(params.boostPercent);
      } else if (mode === 'money') {
        reform = mode;
        food *= cutMultiplier(params.cutPercent);
        money *= boostMultiplier(params.boostPercent);
      }
    }
  }
  return { money, food, reform };
}

function timedScale(uid, skill, field) {
  const coveredField = field === 'recruitUntil' ? 'recruitCovered' : field === 'buildUntil' ? 'buildCovered' : '';
  for (const playerUid of state.roundPlayers) {
    if (!lordHasSkill(playerUid, skill)) continue;
    const pack = runtimeOf(playerUid);
    if (!(pack[field] > Date.now())) continue;
    if (audienceCovers(coveredField ? pack[coveredField] : null, playerUid, uid)) {
      return speedTimeScale(passiveParams(playerUid, skill).speedPercent);
    }
  }
  return 1;
}

/** 府兵征募还在生效时，领主和内阁共用这段结束时刻。 */
function lordRecruitBoostUntil(uid) {
  const now = Date.now();
  let until = 0;
  for (const playerUid of state.roundPlayers) {
    if (!lordHasSkill(playerUid, '府兵征募')) continue;
    const end = Number(runtimeOf(playerUid).recruitUntil) || 0;
    if (end <= now || !audienceCovers(runtimeOf(playerUid).recruitCovered, playerUid, uid)) continue;
    if (end > until) until = end;
  }
  return until;
}

/** 巧匠营建还在生效时，覆盖到的主公和内阁成员共用这段结束时刻。 */
function lordBuildBoostUntil(uid) {
  const now = Date.now();
  let until = 0;
  for (const playerUid of state.roundPlayers) {
    if (!lordHasSkill(playerUid, '巧匠营建')) continue;
    const end = Number(runtimeOf(playerUid).buildUntil) || 0;
    if (end <= now || !audienceCovers(runtimeOf(playerUid).buildCovered, playerUid, uid)) continue;
    if (end > until) until = end;
  }
  return until;
}

/** 万里奔袭只把基础耗时缩成一半。作用期内再次释放只顺延结束时间，不会再乘一次。 */
function lordMarchTimeScale(uid) {
  if (!lordHasSkill(uid, '万里奔袭')) return 1;
  if (!(Number(runtimeOf(uid).marchUntil) > Date.now())) return 1;
  return moveTimeScale(passiveParams(uid, '万里奔袭').speedMultiplier);
}

function lordMarchBoostUntil(uid) {
  if (!lordHasSkill(uid, '万里奔袭')) return 0;
  const end = Number(runtimeOf(uid).marchUntil) || 0;
  return end > Date.now() ? end : 0;
}

/** 寻路和出发时的每格耗时只看万里奔袭。据水断桥不进这条，也不改已经走出的路线。 */
function lordMarchHopScale(uid) {
  return lordMarchTimeScale(uid);
}

function extortPercent(uid) {
  return passiveParams(uid, '横征暴敛').taxPercent;
}

/** 旧存档只有 taxNext 时，按已经进入下一轮、下次结算就征收来处理。 */
function extortStageOf(uid) {
  const pack = runtimeOf(uid);
  if (pack.taxStage === 'shown' || pack.taxStage === 'live') return pack.taxStage;
  return pack.taxNext ? 'live' : '';
}

function lordExtortView(lordUid) {
  if (!lordHasSkill(lordUid, '横征暴敛')) return null;
  const stage = extortStageOf(lordUid);
  if (!stage) return null;
  const rate = extortPercent(lordUid);
  const live = stage === 'live';
  return {
    rate,
    blink: live,
    text: live
      ? `「横征暴敛」：本轮结算前，钱税、粮税按 ${rate}% 征收`
      : `「横征暴敛」：下一轮开始到结算前，钱税、粮税按 ${rate}% 征收`,
  };
}

function warnExtortVassals(lord, rate) {
  if (!state.vassalInfo) return;
  for (const [vassalUid, info] of state.vassalInfo) {
    if (!info || Number(info.lordUid) !== Number(lord.uid)) continue;
    if (typeof api.isCabinetMember === 'function' && api.isCabinetMember(vassalUid)) continue;
    const vassal = playerOf(vassalUid);
    if (!vassal || !vassal.ws) continue;
    const text = `${lord.name} 发动了「横征暴敛」，下一轮结算前你的钱税、粮税按 ${rate}% 征收`;
    send(vassal.ws, { t: 'toast', tone: 'warn', category: 'warn', text });
    send(vassal.ws, { t: 'player-notice', kind: 'warn', at: Date.now(), text });
  }
}

function lordTributeRates(lordUid, rates, vassalUid) {
  if (!lordHasSkill(lordUid, '横征暴敛') || !extortCollects(extortStageOf(lordUid))) return rates;
  if (vassalUid != null && typeof api.isCabinetMember === 'function' && api.isCabinetMember(vassalUid)) return rates;
  const rate = extortPercent(lordUid);
  return { money: rate, food: rate };
}

function finishLordTribute() {
  let changed = false;
  for (const uid of state.roundPlayers) {
    if (!lordHasSkill(uid, '横征暴敛')) continue;
    const stage = extortStageOf(uid);
    if (!stage) continue;
    const pack = runtimeOf(uid);
    pack.taxStage = nextExtortStage(stage);
    pack.taxNext = pack.taxStage === 'shown' || pack.taxStage === 'live';
    changed = true;
  }
  if (changed && typeof api.broadcastRelations === 'function') api.broadcastRelations();
}

function applyLordFoodPenalty(p) {
  if (!p || !lordHasSkill(p.uid, '破釜沉舟') || !runtimeOf(p.uid).starveNext) return;
  runtimeOf(p.uid).starveNext = false;
  const loss = boatsFoodLoss(p.uid);
  for (const city of api.playerCities(p)) {
    const stock = api.cityStockOf(city.id);
    stock.food = Math.floor(Number(stock.food) || 0) - loss;
  }
}

function onLordDay() {
  let battleChanged = false;
  const day = Number(state.day) || 0;
  for (const uid of state.roundPlayers) {
    if (!lordHasSkill(uid, '据江设防')) continue;
    const player = playerOf(uid);
    if (!player || typeof api.playerCities !== 'function') continue;
    for (const city of api.playerCities(player)) {
      let row = shieldRow(city.id, false);
      if (!row) {
        row = shieldRow(city.id, true);
        row.hp = shieldCap(city.id);
        row.lastDay = day;
        if (typeof api.writeBattleExtraDefense === 'function' && api.writeBattleExtraDefense(city.id, row.hp)) {
          battleChanged = true;
        }
        continue;
      }
      const live = typeof api.readBattleExtraDefense === 'function' ? api.readBattleExtraDefense(city.id) : null;
      if (live !== null && live !== undefined) row.hp = Math.max(0, Math.round(Number(live) || 0));
      const cap = shieldCap(city.id);
      const stored = Math.max(0, Math.round(Number(row.hp) || 0));
      const before = Math.min(cap, stored);
      const shieldParams = passiveParams(uid, '据江设防');
      if (day - (Number(row.lastDay) || 0) >= shieldParams.recoverDays) {
        row.hp = Math.min(cap, before + (before < cap ? shieldParams.recoverHp : 0));
        row.lastDay = day;
      } else {
        row.hp = before;
      }
      if (row.hp !== stored && typeof api.writeBattleExtraDefense === 'function' && api.writeBattleExtraDefense(city.id, row.hp)) {
        battleChanged = true;
      }
    }
  }
  if (battleChanged && typeof api.broadcastMarchState === 'function') api.broadcastMarchState();
}

function settleLordWallShield(cityId, kept, defenseStart, left, split) {
  const hasSplit = split && split.extraLeft !== undefined && split.wallLeft !== undefined;
  if (hasSplit) {
    const wallLeft = Math.max(0, Math.round(Number(split.wallLeft) || 0));
    api.writeCityDefense(cityId, kept ? kept.level : 0, wallLeft);
    if (cityHasWallShield(cityId)) {
      const row = shieldRow(cityId, true);
      row.hp = Math.max(0, Math.min(shieldCap(cityId), Math.round(Number(split.extraLeft) || 0)));
    }
    return;
  }
  const shield = lordWallShield(cityId);
  const wall = Math.max(0, Math.round(Number(kept && kept.hp) || 0));
  const dealt = Math.max(0, Math.round(Number(defenseStart) || 0) - Math.round(Number(left) || 0));
  const shieldDmg = Math.min(shield, dealt);
  const row = shieldRow(cityId, false);
  if (row && cityHasWallShield(cityId)) row.hp = Math.max(0, shield - shieldDmg);
  const wallLeft = Math.max(0, wall - Math.max(0, dealt - shieldDmg));
  api.writeCityDefense(cityId, kept ? kept.level : 0, wallLeft);
}

function decoyArmyTitle(city) {
  const text = String((city && city.name) || '主城').trim() || '主城';
  const titled = text.endsWith('城') ? text : `${text}城`;
  return `${titled}-疑军`;
}

function findCityDecoyArmy(uid, cityId) {
  const id = String(cityId || '');
  if (!id) return null;
  for (const march of state.marches.values()) {
    if (!march || march.decoyArmy !== true) continue;
    if (Number(march.uid) !== Number(uid)) continue;
    if (march.status !== 'garrison' || march.battleId) continue;
    if (String(march.originCityId || '') !== id) continue;
    if (String(march.targetCityId || '') !== id) continue;
    return march;
  }
  return null;
}

function findHomeDecoyArmy(uid) {
  const main = mainCityId(uid);
  if (!main) return null;
  return findCityDecoyArmy(uid, main);
}

function cityDecoyCount(uid, cityId) {
  const army = findCityDecoyArmy(uid, cityId);
  return Math.max(0, Math.round(Number(army && army.troops) || 0));
}

function ensureCityDecoyArmy(uid, cityId, add) {
  const gain = Math.max(0, Math.round(Number(add) || 0));
  if (gain < 1) return findCityDecoyArmy(uid, cityId);
  if (!ownsCity(uid, cityId)) return null;
  const map = typeof api.roomMap === 'function' ? api.roomMap() : null;
  const city = cityById(cityId);
  const core = map && city && typeof api.cityCore === 'function' ? api.cityCore(map, city) : null;
  if (!city || !core) return null;
  let march = findCityDecoyArmy(uid, cityId);
  if (march) {
    march.troops = Math.max(0, Math.round(Number(march.troops) || 0)) + gain;
    march.initialTroops = Math.max(0, Math.round(Number(march.initialTroops) || 0)) + gain;
    march.decoyTroops = Math.max(0, Math.round(Number(march.decoyTroops) || 0)) + gain;
    march.name = decoyArmyTitle(city);
    if (typeof api.bumpMarchStruct === 'function') api.bumpMarchStruct(march);
    return march;
  }
  const player = playerOf(uid) || {};
  const now = Date.now();
  const id = `M-${String(state.nextMarchId++).padStart(3, '0')}`;
  const cell = { x: core.x, y: core.y };
  march = {
    id,
    uid: Number(uid),
    playerId: player.id || '',
    playerName: player.name || '',
    color: player.color || '#3fe0c8',
    role: 'move',
    status: 'garrison',
    decoyArmy: true,
    name: decoyArmyTitle(city),
    targetCityId: city.id,
    targetCityName: city.name || '',
    target: cell,
    home: cell,
    homeCityName: city.name || '',
    originCityId: city.id,
    from: cell,
    path: [cell],
    trail: [],
    speedMs: 0,
    stepMs: [],
    startAt: now,
    arriveAt: now,
    travelMs: 0,
    troops: gain,
    initialTroops: gain,
    decoyTroops: gain,
    battleId: '',
  };
  state.marches.set(id, march);
  if (typeof api.bumpMarchStruct === 'function') api.bumpMarchStruct(march);
  return march;
}

function peelCityDecoys(uid, cityId, amount) {
  const take = Math.max(0, Math.round(Number(amount) || 0));
  const march = findCityDecoyArmy(uid, cityId);
  const have = Math.max(0, Math.round(Number(march && march.troops) || 0));
  if (!march || take < 1 || have < take) return { error: `疑军只有 ${have}` };
  march.troops = have - take;
  march.decoyTroops = Math.max(0, Math.round(Number(march.decoyTroops) || 0) - take);
  march.initialTroops = Math.max(march.troops, Math.round(Number(march.initialTroops) || 0) - take);
  if (march.troops < 1) state.marches.delete(march.id);
  else if (typeof api.bumpMarchStruct === 'function') api.bumpMarchStruct(march);
  return { ok: true, taken: take };
}

function transferCityDecoys(fromUid, fromCityId, toUid, toCityId, amount) {
  const take = Math.max(0, Math.round(Number(amount) || 0));
  if (take < 1) return { error: '疑军数量至少为 1' };
  if (!ownsCity(fromUid, fromCityId)) return { error: '出发地不是你的城池' };
  if (!ownsCity(toUid, toCityId)) return { error: '目的地城池没有可接收的玩家' };
  if (typeof api.cityInCombat === 'function' && api.cityInCombat(fromCityId)) {
    return { error: '出发地正在交战，不能运出疑军' };
  }
  if (typeof api.cityInCombat === 'function' && api.cityInCombat(toCityId)) {
    return { error: '目的地正在交战，不能接收疑军' };
  }
  const have = cityDecoyCount(fromUid, fromCityId);
  if (have < take) return { error: `疑军只有 ${have}，还可动用 ${have}` };
  const peeled = peelCityDecoys(fromUid, fromCityId, take);
  if (peeled.error) return peeled;
  const march = ensureCityDecoyArmy(toUid, toCityId, take);
  if (!march) {
    ensureCityDecoyArmy(fromUid, fromCityId, take);
    return { error: '目的地现在不能接收疑军' };
  }
  if (typeof api.broadcastMarchState === 'function') api.broadcastMarchState();
  if (typeof api.broadcastResources === 'function') api.broadcastResources();
  return { ok: true, moved: take };
}

function ensureHomeDecoyArmy(uid, add) {
  const gain = Math.max(0, Math.round(Number(add) || 0));
  const pack = runtimeOf(uid);
  const pooled = Math.max(0, Math.round(Number(pack.decoys) || 0));
  const totalAdd = gain + pooled;
  const main = mainCityId(uid);
  if (!main || mainCityUnderAttack(uid)) {
    pack.decoys = 0;
    return null;
  }
  const map = typeof api.roomMap === 'function' ? api.roomMap() : null;
  const city = cityById(main);
  const core = map && city && typeof api.cityCore === 'function' ? api.cityCore(map, city) : null;
  if (!city || !core || !totalAdd) return findHomeDecoyArmy(uid);
  pack.decoys = 0;
  let march = findHomeDecoyArmy(uid);
  if (march) {
    march.troops = Math.max(0, Math.round(Number(march.troops) || 0)) + totalAdd;
    march.initialTroops = Math.max(0, Math.round(Number(march.initialTroops) || 0)) + totalAdd;
    march.decoyTroops = Math.max(0, Math.round(Number(march.decoyTroops) || 0)) + totalAdd;
    march.name = decoyArmyTitle(city);
    if (typeof api.bumpMarchStruct === 'function') api.bumpMarchStruct(march);
  } else {
    const player = playerOf(uid) || {};
    const now = Date.now();
    const id = `M-${String(state.nextMarchId++).padStart(3, '0')}`;
    const cell = { x: core.x, y: core.y };
    march = {
      id,
      uid: Number(uid),
      playerId: player.id || '',
      playerName: player.name || '',
      color: player.color || '#3fe0c8',
      role: 'move',
      status: 'garrison',
      decoyArmy: true,
      name: decoyArmyTitle(city),
      targetCityId: city.id,
      targetCityName: city.name || '',
      target: cell,
      home: cell,
      homeCityName: city.name || '',
      originCityId: city.id,
      from: cell,
      path: [cell],
      trail: [],
      speedMs: 0,
      stepMs: [],
      startAt: now,
      arriveAt: now,
      travelMs: 0,
      troops: totalAdd,
      initialTroops: totalAdd,
      decoyTroops: totalAdd,
      battleId: '',
    };
    state.marches.set(id, march);
    if (typeof api.bumpMarchStruct === 'function') api.bumpMarchStruct(march);
  }
  if (typeof api.broadcastMarchState === 'function') api.broadcastMarchState();
  if (typeof api.broadcastResources === 'function') api.broadcastResources();
  return march;
}

function lordDecoyCount(uid) {
  const army = findHomeDecoyArmy(uid);
  if (army) return Math.max(0, Math.round(Number(army.decoyTroops) || Number(army.troops) || 0));
  return Math.max(0, Math.round(Number(runtimeOf(uid).decoys) || 0));
}

function mainCityUnderAttack(uid) {
  const main = mainCityId(uid);
  if (!main) return false;
  for (const battle of state.battles ? state.battles.values() : []) {
    if (!battle || String(battle.cityId) !== String(main)) continue;
    if (battle.defender && Number(battle.defender.uid) === Number(uid)) return true;
  }
  return false;
}

function attachLordDecoys(march, include) {
  if (!include || !march || march.decoyArmy === true || march.decoyTroops) return 0;
  const main = mainCityId(march.uid);
  if (!main || String(march.originCityId || '') !== String(main)) return 0;
  const pack = runtimeOf(march.uid);
  const army = findHomeDecoyArmy(march.uid);
  let count = Math.max(0, Math.round(Number(pack.decoys) || 0));
  pack.decoys = 0;
  if (army && army.id !== march.id) {
    const have = Math.max(0, Math.round(Number(army.troops) || 0));
    const decoys = Math.min(have, Math.max(0, Math.round(Number(army.decoyTroops) || 0)));
    count += decoys;
    state.marches.delete(army.id);
  }
  if (!count) return 0;
  march.decoyTroops = count;
  march.troops = Math.max(0, Math.round(Number(march.troops) || 0)) + count;
  march.initialTroops = Math.max(0, Math.round(Number(march.initialTroops) || 0)) + count;
  if (typeof api.broadcastResources === 'function') api.broadcastResources();
  if (typeof api.broadcastMarchState === 'function') api.broadcastMarchState();
  return count;
}

function restoreLordDecoys(uid, count) {
  const back = Math.max(0, Math.round(Number(count) || 0));
  if (!back) return 0;
  if (mainCityUnderAttack(uid)) return 0;
  return ensureHomeDecoyArmy(uid, back) ? back : 0;
}

function discardMainCityDecoys(cityId) {
  const ownerUid = state.cityOwners.get(String(cityId)) || state.cityOwners.get(cityId) || 0;
  if (!ownerUid) return 0;
  const main = mainCityId(ownerUid);
  const isMain = !!(main && String(main) === String(cityId));
  let count = isMain ? lordDecoyCount(ownerUid) : 0;
  if (isMain && count) runtimeOf(ownerUid).decoys = 0;
  let moved = false;
  for (const march of state.marches.values()) {
    if (!march || Number(march.uid) !== Number(ownerUid) || march.status !== 'garrison') continue;
    if (String(march.targetCityId || '') !== String(cityId)) continue;
    const have = Math.max(0, Math.round(Number(march.troops) || 0));
    const decoy = Math.min(have, Math.max(0, Math.round(Number(march.decoyTroops) || 0)));
    if (!decoy) continue;
    count += decoy;
    moved = true;
    march.decoyTroops = 0;
    march.troops = have - decoy;
    march.initialTroops = Math.max(0, Math.round(Number(march.initialTroops) || 0) - decoy);
    if (march.troops < 1) state.marches.delete(march.id);
  }
  if (!count) return 0;
  const player = playerOf(ownerUid);
  const city = cityById(cityId);
  const where = isMain ? '主城' : `「${(city && city.name) || '城池'}」`;
  if (player && player.ws) send(player.ws, { t: 'toast', text: `${where}遭到攻打，${count} 个疑兵消失，不参与交战` });
  if (typeof api.broadcastResources === 'function') api.broadcastResources();
  if (moved && typeof api.broadcastMarchState === 'function') api.broadcastMarchState();
  return count;
}

function lordMarchVisible(march, viewerUid) {
  if (!march || march.hidden !== true) return true;
  if (viewerUid === null || viewerUid === undefined || viewerUid === '') return false;
  return hideAudience(march.uid).includes(Number(viewerUid));
}

function applyLordAmbushes(now) {
  let changed = applyOutboundCoreAmbushes();
  const spent = new Set();
  const stamp = Number(now) || Date.now();
  if (typeof api.marchCellAt !== 'function') return changed;
  for (const march of [...state.marches.values()]) {
    if (!march || march.status === 'fighting') continue;
    const cell = api.marchCellAt(march, stamp);
    if (!cell || cityAtCore(cell.x, cell.y)) continue;
    for (const uid of state.roundPlayers) {
      const pack = runtimeOf(uid);
      const next = [];
      let removed = false;
      for (const trap of pack.ambushes) {
        const hit = trap && trap.x === cell.x && trap.y === cell.y && !sameFaction(march.uid, trap.uid);
        if (!hit) {
          next.push(trap);
          continue;
        }
        removed = true;
        const target = playerOf(march.uid);
        const caster = playerOf(uid);
        const loss = ambushLoss(trap);
        if (typeof api.sendAmbushBattleNotice === 'function') api.sendAmbushBattleNotice(march, uid, cell, loss);
        damageMarchByAmbush(
          march,
          { ...trap, uid: Number(uid) },
          `你的「愿者上钩」命中了 ${target ? target.name : '对方'}，对方固定失去 ${loss} 兵`,
          `${caster ? caster.name : '对方'} 的「愿者上钩」命中了你，军队固定失去 ${loss} 兵`,
        );
        changed = true;
      }
      if (removed) {
        pack.ambushes = next;
        spent.add(Number(uid));
      }
      if (!state.marches.has(march.id)) break;
    }
  }
  for (const uid of spent) pushLordAmbushes(uid);
  return changed;
}

function onLordFireSuccess(p, detail) {
  const outcome = { spent: false, burned: null, fireWallSpent: false };
  if (!p || !detail || !detail.city) return outcome;
  const pack = runtimeOf(p.uid);
  if (pack.fireOx) {
    const armed = lordSkillCatalog.find((row) => Number(row.id) === Number(pack.fireOxSkillId));
    const count = armed && behaviorOf(armed) === 'fire-ox'
      ? paramsOf(armed).buildings
      : skillParams({ behavior: '火牛破敌', params: {} }).buildings;
    pack.fireOx = false;
    pack.fireOxSkillId = 0;
    outcome.spent = true;
    if (typeof api.burnRandomBuilding === 'function') {
      for (let i = 0; i < count; i += 1) {
        const burned = api.burnRandomBuilding(detail.city.id, { ignoreBlock: true });
        if (!burned || !burned.ok) break;
        outcome.burned = burned;
        api.sendTo(api.roundPlayerList(), { t: 'sys', text: `火牛破敌：额外烧毁「${burned.cityName}」的「${burned.name}」` });
        const owner = detail.target;
        if (owner && owner.uid) {
          noteLordSkillHit(
            p.uid,
            owner.uid,
            `你的「火牛破敌」命中了 ${owner.name}，额外烧毁「${burned.cityName}」的「${burned.name}」`,
            `${p.name} 的「火牛破敌」命中了你，烧毁「${burned.cityName}」的「${burned.name}」`,
          );
        }
      }
    }
  }
  if (!pack.fireWall || typeof api.burnRandomBuilding !== 'function' || typeof api.citiesAdjacent !== 'function') return outcome;
  pack.fireWall = false;
  outcome.fireWallSpent = true;
  const map = api.roomMap();
  if (!map || !Array.isArray(map.cities)) return outcome;
  const flashed = [];
  for (const other of map.cities) {
    if (!other || String(other.id) === String(detail.city.id)) continue;
    if (!api.citiesAdjacent(map, detail.city, other)) continue;
    const owner = state.cityOwners.get(String(other.id)) || state.cityOwners.get(other.id);
    if (owner && sameFaction(owner, p.uid)) continue;
    flashed.push(String(other.id));
    const cityName = other.name || '城池';
    const burned = api.burnRandomBuilding(other.id, { ignoreBlock: true });
    const target = owner ? playerOf(owner) : null;
    if (burned && burned.ok) {
      api.sendTo(api.roundPlayerList(), { t: 'sys', text: `火烧赤壁：波及「${burned.cityName}」，烧毁「${burned.name}」` });
      if (target) {
        noteLordSkillHit(
          p.uid,
          target.uid,
          `你的「火烧赤壁」命中了 ${target.name}，烧毁「${burned.cityName}」的「${burned.name}」`,
          `${p.name} 的「火烧赤壁」命中了你，烧毁「${burned.cityName}」的「${burned.name}」`,
        );
      }
    } else if (target) {
      noteLordSkillHit(
        p.uid,
        target.uid,
        `你的「火烧赤壁」波及了 ${target.name} 的「${cityName}」，没有可烧毁的建筑`,
        `${p.name} 的「火烧赤壁」波及了你的「${cityName}」，没有可烧毁的建筑`,
      );
    }
  }
  if (flashed.length) broadcast({ t: 'fire-wall-flash', cityIds: flashed, ms: 1500 });
  return outcome;
}

function lordSkillFacts(uid) {
  return boundSkills(uid).map((skill) => {
    const ready = skillReady.get(skillReadyKey(uid, skill.id));
    const readyAt = ready && ready.at ? Number(ready.at) || 0 : 0;
    const left = readyLeftMs(ready);
    return {
      id: Number(skill.id) || 0,
      name: skill.name || '',
      behavior: behaviorOf(skill),
      type: skill.type || '',
      cooldownMs: lordCooldownMsOf(skill.cooldown, 10),
      readyAt,
      readyDay: ready && ready.day ? Number(ready.day) || 0 : 0,
      remainingMs: left,
      ready: left <= 0,
      status: lordSkillStatus(uid, behaviorOf(skill)),
    };
  });
}

function lordSkillStatus(uid, name) {
  const pack = runtimeOf(uid);
  const parts = [];
  const reformParams = passiveParams(uid, '变法');
  if (name === 'reform' && pack.reform === 'food') parts.push(`降低${reformParams.cutPercent}%钱收入以提升${reformParams.boostPercent}%粮收入`);
  if (name === 'reform' && pack.reform === 'money') parts.push(`降低${reformParams.cutPercent}%粮收入以提升${reformParams.boostPercent}%钱收入`);
  if (name === 'decoy' && lordDecoyCount(uid) > 0) parts.push(`疑兵 ${lordDecoyCount(uid)}`);
  if (name === 'ambush' && pack.ambushes.length) parts.push(`伏兵 ${pack.ambushes.length} 处`);
  if (name === 'fire-ox' && pack.fireOx) {
    const armed = lordSkillCatalog.find((row) => Number(row.id) === Number(pack.fireOxSkillId));
    const count = armed && behaviorOf(armed) === 'fire-ox'
      ? paramsOf(armed).buildings
      : skillParams({ behavior: '火牛破敌', params: {} }).buildings;
    parts.push(`下一次放火额外烧毁目标城池 ${count} 座建筑`);
  }
  if (name === 'dagger' && lordDaggerCities(uid).length) parts.push('幕府中有计谋「图穷匕见」');
  if (name === 'fire-wall' && pack.fireWall) parts.push('下一次火攻触发赤壁');
  if (name === 'extort' && extortStageOf(uid)) {
    const view = lordExtortView(uid);
    parts.push(view && view.blink ? `本轮结算前附庸税率 ${view.rate}%` : `下一轮结算附庸税率 ${view ? view.rate : extortPercent(uid)}%`);
  }
  if (name === 'boats' && pack.starveNext) {
    parts.push(`下一次结算粮 -${boatsFoodLoss(uid)}，可以扣成负数`);
  }
  if (name === 'boats' && pack.boatsUntil > Date.now()) {
    parts.push('狂暴中：不能被增援，也不能作为援军或进入混战');
  }
  return parts.join('；');
}

/* BEGIN API */
Object.assign(api, {
  lordPickOf(uid) {
    return picks.get(Number(uid)) || 0;
  },
  randomOwnedLordId(uid, random = Math.random) {
    if (typeof api.ensureStarterGeneral === 'function') api.ensureStarterGeneral(uid);
    const record = generalRecord(uid);
    const ids = [];
    for (const row of record.owned || []) {
      const lord = lordCatalog.find((item) => item.portrait === row.id);
      if (lord) ids.push(lord.id);
    }
    return pickOwnedLordId(ids, random);
  },
  assignLordPick(uid, lordId) {
    const lord = lordById(lordId);
    if (!lord) return false;
    picks.set(Number(uid), lord.id);
    persistPicks();
    pushPick(Number(uid));
    return true;
  },
  forgetLordPick(uid) {
    const id = Number(uid);
    if (!picks.has(id)) return false;
    picks.delete(id);
    persistPicks();
    return true;
  },
  lordPortraitUrlOf(lordId) {
    const lord = lordById(lordId);
    return lord ? lordPortraitUrl(lord.portrait) : '';
  },
  lordSkillFacts,
  lordPublicOf(lordId) {
    const lord = lordById(lordId);
    if (!lord) return null;
    return {
      id: lord.id,
      name: lord.name,
      gender: lord.gender || '',
      politics: lord.politics,
      commerce: lord.commerce,
      military: lord.military,
      portraitUrl: lordPortraitUrl(lord.portrait),
      avatarUrl: lordAvatarUrl(lord.portrait),
      skills: lordSkillsOf(lord, lordSkillCatalog).map(publicSkill),
    };
  },
  lordSkillReadyOf(uid, skillId) {
    return skillReady.get(skillReadyKey(uid, skillId)) || null;
  },
  lordSkillStatus,
  lordFireOxArmed(uid) {
    return runtimeOf(uid).fireOx === true;
  },
  lordFireWallArmed(uid) {
    return runtimeOf(uid).fireWall === true;
  },
  lordDaggerCities,
  lordDaggerArmed(uid) {
    return lordDaggerCities(uid).length > 0;
  },
  lordDaggerOnCity(uid, cityId) {
    return lordDaggerCities(uid).includes(String(cityId || ''));
  },
  lordDaggerSuccessRate(uid) {
    return passiveParams(uid, '图穷匕见').successRate;
  },
  spendLordDagger(uid) {
    runtimeOf(uid).daggerCities = [];
  },
  resetLordSkills,
  applyOpeningLordSkills,
  lordYieldScales,
  lordRecruitTimeScale(uid) {
    return timedScale(uid, '府兵征募', 'recruitUntil');
  },
  lordRecruitBoostUntil,
  lordBuildTimeScale(uid) {
    return timedScale(uid, '巧匠营建', 'buildUntil');
  },
  lordBuildBoostUntil,
  lordMarchHopScale,
  lordBridgeWindows,
  takeExpiredLordBridges,
  lordMarchBoostUntil,
  lordRaidHonorCost(uid) {
    const base = api.raidHonorCost();
    return lordHasSkill(uid, '纵兵劫掠') ? raidHonorCost(base, passiveParams(uid, '纵兵劫掠').honorReduction) : base;
  },
  lordRaidRates(uid) {
    const money = typeof api.raidMoneyPercent === 'function' ? api.raidMoneyPercent() : api.raidLootPercent();
    const food = typeof api.raidFoodPercent === 'function' ? api.raidFoodPercent() : money;
    if (!lordHasSkill(uid, '纵兵劫掠')) return { money, food };
    const mult = passiveParams(uid, '纵兵劫掠').rateMultiplier;
    return { money: raidRate(money, mult), food: raidRate(food, mult) };
  },
  lordRaidPercent(uid) {
    const base = typeof api.raidMoneyPercent === 'function' ? api.raidMoneyPercent() : api.raidLootPercent();
    return lordHasSkill(uid, '纵兵劫掠') ? raidRate(base, passiveParams(uid, '纵兵劫掠').rateMultiplier) : base;
  },
  lordTributeRates,
  lordExtortView,
  finishLordTribute,
  applyLordFoodPenalty,
  onLordDay,
  lordWallShield,
  lordWallShieldCap,
  cityHasWallShield,
  grantLordWallShield,
  clearLordWallShield,
  lordWallShieldSnapshot,
  restoreLordWallShields,
  lordAmbushSnapshot,
  restoreLordAmbushes,
  settleLordWallShield,
  attachLordDecoys,
  lordDecoyCount,
  cityDecoyCount,
  transferCityDecoys,
  peelCityDecoys,
  ensureCityDecoyArmy,
  restoreLordDecoys,
  discardMainCityDecoys,
  lordMarchVisible,
  visibleAmbushRows,
  applyLordAmbushes,
  triggerCityAttackAmbush,
  pushLordAmbushes,
  refreshAmbushView: sendAmbushView,
  noteLordSkillHit,
  onLordFireSuccess,
  lordBattleHit(uid, supported, kind) {
    if (supported || kind === 'garrison') return 1;
    if (!lordHasSkill(uid, '破釜沉舟') || !(runtimeOf(uid).boatsUntil > Date.now())) return 1;
    return passiveParams(uid, '破釜沉舟').damageMultiplier;
  },
  lordRejectsReinforcement(uid) {
    return lordHasSkill(uid, '破釜沉舟') && runtimeOf(uid).boatsUntil > Date.now();
  },
  lordBoatsUntil(uid) {
    if (!lordHasSkill(uid, '破釜沉舟')) return 0;
    const end = Number(runtimeOf(uid).boatsUntil) || 0;
    return end > Date.now() ? end : 0;
  },
});
/* END API */
