/**
 * 主公名单。后台在 /api/admin/lords 里改，这里负责读档、玩家选用，并挂到房间上下文。
 */

import { loadGeneralRecord, loadLordPicks, loadLords as dbLoadLords, saveLordPicks, saveLords as dbSaveLords } from '../db/index.js';
import { classifyLordSkill, skillGains, skillUseKind } from '../lord-skills.js';
import { defaultLordCatalog, lordAvatarUrl, lordBackgroundUrl, lordFigureUrl, lordPortraitUrl, lordSkillIconUrl, normalizeLordCatalog } from '../lords.js';
import { api, currentRoomId, inRoom, publishBinding, readJsonBody, rooms, send, sendJson, state } from '../runtime.js';

function withStoredPortraits(raw, list) {
  const defaults = new Map(defaultLordCatalog().map((row) => [row.id, row.portrait]));
  const source = Array.isArray(raw) ? raw : [];
  return list.map((row, index) => {
    const src = source[index] && typeof source[index] === 'object' ? source[index] : {};
    if (Object.prototype.hasOwnProperty.call(src, 'portrait')) return row;
    return { ...row, portrait: defaults.get(row.id) || '' };
  });
}

const rawLords = dbLoadLords();
const stored = normalizeLordCatalog(rawLords);
let lordCatalog = stored.ok && stored.list.length
  ? withStoredPortraits(rawLords, stored.list)
  : defaultLordCatalog();
if (!stored.ok || !stored.list.length || JSON.stringify(lordCatalog) !== JSON.stringify(stored.list)) {
  dbSaveLords(lordCatalog);
}

const picks = new Map();
for (const [uid, lordId] of Object.entries(loadLordPicks())) {
  const id = Number(lordId);
  if (Number.isInteger(id) && id > 0) picks.set(Number(uid), id);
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
    skillName: row.name || '',
    skillEffect: row.effect || '',
    skillType: row.type || '',
    skillCondition: row.condition || '',
    skillCooldownText: row.cooldown_text || '',
    skillCostText: skillCostText(row),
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
    skillIconUrl: lordSkillIconUrl(portrait),
    backgroundUrl: lordBackgroundUrl(portrait),
    figureUrl: lordFigureUrl(portrait),
    skillName: row.skill && row.skill.name ? row.skill.name : '',
    skillEffect: row.skill && row.skill.effect ? row.skill.effect : '',
    skillCooldownText: row.skill && row.skill.cooldown_text ? row.skill.cooldown_text : '',
    skillType: row.skill && row.skill.type ? row.skill.type : '',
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
      if (live) live.lordId = lordId;
      if (typeof api.broadcastLobby === 'function') api.broadcastLobby();
    });
  }
}

publishBinding('lordCatalog', () => lordCatalog, (value) => { lordCatalog = value; });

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
    buildUntil: 0,
    marchUntil: 0,
    bridgeCityId: '',
    bridgeUntil: 0,
    boatsUntil: 0,
    starveNext: false,
    taxNext: false,
    fireOx: false,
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

function skillReadyKey(uid) {
  return roomUidKey(uid);
}

function roundLord(uid) {
  const profile = state.roundProfiles.get(uid) || state.roundProfiles.get(Number(uid));
  const lordId = profile && profile.lordId ? profile.lordId : (picks.get(Number(uid)) || 0);
  return lordById(lordId);
}

function skillNameOf(uid) {
  const lord = roundLord(uid);
  return lord && lord.skill && lord.skill.name ? lord.skill.name : '';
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

function resetLordSkills() {
  const prefix = `${currentRoomId() || ''}:`;
  for (const key of [...skillReady.keys()]) if (String(key).startsWith(prefix)) skillReady.delete(key);
  for (const key of [...skillRuntime.keys()]) if (String(key).startsWith(prefix)) skillRuntime.delete(key);
  for (const key of [...wallShields.keys()]) if (String(key).startsWith(prefix)) wallShields.delete(key);
  clearSkillTimers();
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

function payStock(cityId, key, amount) {
  const qty = Math.max(0, Math.round(Number(amount) || 0));
  if (!qty) return true;
  const stock = api.cityStockOf(cityId);
  const have = Math.max(0, Math.floor(Number(stock[key]) || 0));
  if (have < qty) return false;
  api.addCityStock(cityId, key, -qty);
  return true;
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
  if (typeof api.cityDefenseState !== 'function') return 3;
  const defense = api.cityDefenseState(cityId);
  return 3 + Math.max(0, Math.round(Number(defense && defense.level) || 0));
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

function lordWallShield(cityId) {
  const owner = state.cityOwners.get(String(cityId || '')) || state.cityOwners.get(cityId);
  if (!owner || skillNameOf(owner) !== '据江设防') return 0;
  const row = shieldRow(cityId, false);
  if (!row) return 0;
  return Math.max(0, Math.min(shieldCap(cityId), Math.round(Number(row.hp) || 0)));
}

function coolingText(ready) {
  if (!ready) return '';
  const day = Number(state.day) || 0;
  const now = Date.now();
  if ((Number(ready.day) || 0) > day) return `冷却到第 ${ready.day} 天`;
  if ((Number(ready.at) || 0) > now) {
    const seconds = Math.max(1, Math.ceil((ready.at - now) / 1000));
    return `冷却还剩 ${seconds} 秒`;
  }
  return '';
}

function nextReady(skill) {
  const cooldown = skill.cooldown || {};
  const days = Math.max(0, Math.round(Number(cooldown.days) || 0));
  const seconds = Math.max(0, Math.round(Number(cooldown.seconds) || 0));
  return {
    day: (Number(state.day) || 0) + days,
    at: seconds > 0 ? Date.now() + seconds * 1000 : 0,
  };
}

function simpleCast(skill) {
  const parsed = skillGains(skill.effect);
  const gains = [];
  let honor = 0;
  for (const row of parsed) {
    if (row.token === '点荣誉') {
      honor += row.amount;
      continue;
    }
    const key = STOCK_KEYS[row.token];
    if (!key) return null;
    gains.push({ key, amount: row.amount });
  }
  if (!gains.length && honor <= 0) return null;
  const cost = skill.cost && skill.cost.resource ? skill.cost : null;
  if (cost && !STOCK_KEYS[cost.resource]) return null;
  return {
    gains,
    honor,
    cost: cost ? { key: STOCK_KEYS[cost.resource], amount: Math.round(Number(cost.amount) || 0) } : null,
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
  for (const gain of plan.gains) parts.push(`获得${STOCK_LABELS[gain.key]} ${gain.amount}`);
  if (plan.honor > 0) parts.push(`获得荣誉 ${plan.honor}`);
  return { ok: true, text: `已使用「${skill.name}」：${parts.join('，')}` };
}

function replySkill(p, body) {
  const ready = skillReady.get(skillReadyKey(p.uid));
  send(p.ws, {
    t: 'lord-skill-result',
    readyDay: ready ? ready.day : 0,
    readyAt: ready ? ready.at : 0,
    ...body,
  });
}

function markReady(p, skill, extra = {}) {
  const until = extra.days || extra.seconds
    ? {
      day: (Number(state.day) || 0) + Math.max(0, Math.round(Number(extra.days) || 0)),
      at: extra.seconds > 0 ? Date.now() + extra.seconds * 1000 : 0,
    }
    : nextReady(skill);
  skillReady.set(skillReadyKey(p.uid), until);
}

function finishSkill(p, skill, text, extra) {
  markReady(p, skill, extra);
  if (typeof api.broadcastResources === 'function') api.broadcastResources();
  if (typeof api.broadcastMarchState === 'function') api.broadcastMarchState();
  return replySkill(p, { ok: true, text });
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

function canPickBridgeCity(p, cityId) {
  const owner = state.cityOwners.get(String(cityId || '')) || state.cityOwners.get(cityId);
  if (!owner || !sameFaction(owner, p.uid)) return false;
  const info = state.vassalInfo.get(p.uid);
  const cabinet = !!(info && info.cabinet);
  const isLeader = !info || !info.lordUid;
  if (!isLeader && !cabinet) return ownsCity(p.uid, cityId);
  return true;
}

function castIntel(p, skill, msg) {
  if (typeof api.hasShogunate !== 'function' || !api.hasShogunate(p)) {
    return { ok: false, text: '需要先建造谋略府' };
  }
  const office = firstOfficeKey(p);
  if (!office) return { ok: false, text: '需要先建造谋略府' };
  const cityId = String((msg && (msg.cityId || msg.targetCityId)) || '');
  if (!cityId) return { ok: false, text: '请选择一座城池' };
  const ran = api.runSchemeAction(p, 'intel', { cityId, buildingKey: office, lordFree: true });
  if (ran === false) return { ok: false, text: `「${skill.name}」没有结算成功` };
  return { ok: true, text: `已使用「${skill.name}」，情报立即结算` };
}

function castTwinSchemes(p, skill, msg) {
  if (typeof api.hasShogunate !== 'function' || !api.hasShogunate(p)) {
    return { ok: false, text: '需要先建造谋略府' };
  }
  if (schemeBusy(p.uid)) return { ok: false, text: '当前还有谋略在执行，不能使用「多计并施」' };
  const office = firstOfficeKey(p);
  const cityId = String((msg && (msg.cityId || msg.targetCityId)) || '');
  if (!office || !cityId) return { ok: false, text: '请选择一座目标城池' };
  const mainId = mainCityId(p.uid);
  if (!mainId) return { ok: false, text: '还没有主城，技能无法结算' };
  if (!payStock(mainId, 'money', 50)) return { ok: false, text: '主城钱不够，不能使用「多计并施」' };
  const kinds = SCHEME_KINDS.slice();
  for (let i = kinds.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [kinds[i], kinds[j]] = [kinds[j], kinds[i]];
  }
  const picked = kinds.slice(0, 2);
  const names = [];
  for (const kind of picked) {
    api.runSchemeAction(p, kind, { cityId, buildingKey: office, lordFree: true, lordRandomFire: true });
    names.push(typeof api.schemeSkillLabel === 'function' ? api.schemeSkillLabel(kind) : kind);
  }
  return { ok: true, text: `已使用「${skill.name}」：对目标发动${names.join('、')}` };
}

function castAssassination(p, skill, msg) {
  if (typeof api.hasShogunate !== 'function' || !api.hasShogunate(p)) {
    return { ok: false, text: '需要先建造谋略府' };
  }
  const cityId = String((msg && (msg.cityId || msg.targetCityId)) || '');
  const ref = typeof api.schemeTargetByCity === 'function' ? api.schemeTargetByCity(p, cityId) : null;
  if (!ref || !ref.city) return { ok: false, text: '请选择一座有人占领的城池' };
  if (ref.own || !ref.target) return { ok: false, text: '暗杀只能对有人占领的城池使用' };
  const mainId = mainCityId(p.uid);
  if (!mainId) return { ok: false, text: '还没有主城，技能无法结算' };
  if (!payStock(mainId, 'money', 300)) return { ok: false, text: '主城钱不够，不能使用「图穷匕见」' };
  const blocked = typeof api.targetHasBlock === 'function' && api.targetHasBlock(ref.target);
  if (blocked) {
    const city = cityById(mainId);
    api.openVassalOffer({
      neutral: false,
      cityId: mainId,
      cityName: city ? city.name : '主城',
      defender: { uid: p.uid, id: p.id, name: p.name },
      target: city ? { x: city.x, y: city.y } : null,
      garrisonMarchIds: [],
    }, ref.target.uid);
    return { ok: true, text: `暗杀被阻断，「${ref.city.name}」的城主视为攻破了你的主城`, days: 7 };
  }
  api.openVassalOffer({
    neutral: false,
    cityId: ref.city.id,
    cityName: ref.city.name,
    defender: { uid: ref.target.uid, id: ref.target.id, name: ref.target.name },
    target: { x: ref.city.x, y: ref.city.y },
    garrisonMarchIds: [],
  }, p.uid);
  return { ok: true, text: `暗杀成功，视为攻破「${ref.city.name}」`, days: 7 };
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
  if (!payStock(fromId, 'money', 100)) return { ok: false, text: '主城钱不够，不能使用「囤积居奇」' };
  api.addCityStock(toId, 'money', 100);
  if (target.ws) send(target.ws, { t: 'toast', text: `${p.name} 向你投资了 100 钱` });
  return { ok: true, text: `已使用「${skill.name}」：把 100 钱投资给 ${target.name}` };
}

function castTimed(p, skill, field, ms, text) {
  const pack = runtimeOf(p.uid);
  pack[field] = Date.now() + ms;
  armTimedBuff(ms);
  restampMarches();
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
  if (!payStock(mainId, 'money', 20)) return { ok: false, text: '主城钱不够，不能使用「北筑长城」' };
  api.writeCityDefense(mainId, cur.level, Math.min(cur.max, cur.hp + 5));
  return { ok: true, text: `已使用「${skill.name}」：主城城墙恢复 5 点耐久` };
}

function castDecoys(p, skill) {
  const pack = runtimeOf(p.uid);
  pack.decoys += 10;
  return { ok: true, text: `已使用「${skill.name}」：主城获得 10 个疑兵，出征时随军，接战后消失` };
}

function castHide(p, skill, msg) {
  const id = String((msg && (msg.marchId || msg.id)) || '');
  const march = state.marches.get(id);
  if (!march || Number(march.uid) !== Number(p.uid)) return { ok: false, text: '请选择自己的一支军队' };
  if (march.status === 'fighting') return { ok: false, text: '交战中的军队不能隐身' };
  march.hidden = true;
  if (typeof api.bumpMarchStruct === 'function') api.bumpMarchStruct(march);
  return { ok: true, text: `已使用「${skill.name}」：这支军队只对你和内阁可见，接战后显形` };
}

function castBridge(p, skill, msg) {
  const cityId = String((msg && (msg.cityId || msg.targetCityId)) || '');
  if (!cityById(cityId)) return { ok: false, text: '请选择一座城池' };
  if (!canPickBridgeCity(p, cityId)) return { ok: false, text: '只能指定自己势力下的城，附庸只能指定自己的城' };
  const pack = runtimeOf(p.uid);
  pack.bridgeCityId = cityId;
  pack.bridgeUntil = Date.now() + 60000;
  armTimedBuff(60000);
  restampMarches();
  const city = cityById(cityId);
  return { ok: true, text: `已使用「${skill.name}」：60 秒内非本势力军队在「${city ? city.name : '这座城'}」领地无法移动` };
}

function castReform(p, skill) {
  const pack = runtimeOf(p.uid);
  pack.reform = pack.reform === 'food' ? 'money' : 'food';
  const text = pack.reform === 'food'
    ? '已切换为降低 20% 钱收入、提升 30% 粮收入'
    : '已切换为降低 20% 粮收入、提升 30% 钱收入';
  return { ok: true, text: `已使用「${skill.name}」：${text}` };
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
  const mainId = mainCityId(p.uid);
  if (!mainId) return { ok: false, text: '还没有主城，技能无法结算' };
  if (!payStock(mainId, 'troops', 2)) return { ok: false, text: '主城兵不够，不能使用「愿者上钩」' };
  runtimeOf(p.uid).ambushes.push({ x, y, uid: p.uid });
  return { ok: true, text: `已使用「${skill.name}」：在 (${x}, ${y}) 设下伏兵，敌人踩上失去 4 兵` };
}

function castFlood(p, skill) {
  const map = typeof api.roomMap === 'function' ? api.roomMap() : null;
  if (!map || typeof api.cityIndexAt !== 'function' || typeof api.marchCellAt !== 'function') {
    return { ok: false, text: '当前地图不可用' };
  }
  let hit = 0;
  const now = Date.now();
  for (const march of [...state.marches.values()]) {
    if (!march || sameFaction(march.uid, p.uid)) continue;
    const cell = api.marchCellAt(march, now);
    if (!cell) continue;
    const index = api.cityIndexAt(map, cell.x, cell.y);
    const city = index >= 0 && map.cities ? map.cities[index] : null;
    if (!city) continue;
    const owner = state.cityOwners.get(String(city.id)) || state.cityOwners.get(city.id);
    if (!owner || !sameFaction(owner, p.uid)) continue;
    march.troops = Math.max(0, Math.round(Number(march.troops) || 0) - 1);
    hit += 1;
    if (march.troops <= 0) state.marches.delete(march.id);
    else if (typeof api.bumpMarchStruct === 'function') api.bumpMarchStruct(march);
  }
  return { ok: true, text: `已使用「${skill.name}」：势力领土上的非本势力军队共损失 ${hit} 兵` };
}

function castNamed(p, skill, msg) {
  const name = skill.name;
  const pack = runtimeOf(p.uid);
  if (name === '知己知彼') return castIntel(p, skill, msg);
  if (name === '囤积居奇') return castGift(p, skill, msg);
  if (name === '府兵征募') return castTimed(p, skill, 'recruitUntil', 60000, '已使用「府兵征募」：60 秒内你和内阁的招兵速度提高 20%');
  if (name === '巧匠营建') return castTimed(p, skill, 'buildUntil', 60000, '已使用「巧匠营建」：60 秒内你和内阁的建造速度提高 20%');
  if (name === '万里奔袭') return castTimed(p, skill, 'marchUntil', 60000, '已使用「万里奔袭」：60 秒内你的军队移动速度翻倍');
  if (name === '北筑长城') return castWallRepair(p, skill);
  if (name === '多计并施') return castTwinSchemes(p, skill, msg);
  if (name === '疑兵慑敌') return castDecoys(p, skill);
  if (name === '白衣渡江') return castHide(p, skill, msg);
  if (name === '横征暴敛') {
    pack.taxNext = true;
    return { ok: true, text: '已使用「横征暴敛」：下一次结算时，附庸税率按 150% 计算' };
  }
  if (name === '变法') return castReform(p, skill);
  if (name === '火牛破敌') {
    pack.fireOx = true;
    return { ok: true, text: '已使用「火牛破敌」：下一次火攻成功时，额外烧毁目标一座随机城池' };
  }
  if (name === '图穷匕见') return castAssassination(p, skill, msg);
  if (name === '水淹七军') return castFlood(p, skill);
  if (name === '据水断桥') return castBridge(p, skill, msg);
  if (name === '火烧赤壁') {
    pack.fireWall = true;
    return { ok: true, text: '已使用「火烧赤壁」：下一次火攻成功时，波及周围非己方城池，无视阻断' };
  }
  if (name === '愿者上钩') return castAmbush(p, skill, msg);
  if (name === '破釜沉舟') {
    pack.starveNext = true;
    pack.boatsUntil = Date.now() + 60000;
    armTimedBuff(60000);
    return { ok: true, text: '已使用「破釜沉舟」：下一次结算主城和直辖城粮 -100；60 秒内无增援伤害翻倍，且不能被增援' };
  }
  return null;
}

function onLordSkillUse(p, msg) {
  if (!p) return;
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return replySkill(p, { ok: false, text: '不在本局对局中，不能使用技能' });
  }
  const lord = roundLord(p.uid);
  const skill = lord && lord.skill;
  if (!lord || !skill || !skill.name) {
    return replySkill(p, { ok: false, text: '还没有可以使用的主公技能' });
  }
  const kind = skillUseKind(skill.name, skill.type);
  if (kind === 'passive') {
    return replySkill(p, { ok: false, text: `「${skill.name}」是被动技能，不能手动使用` });
  }
  const cooling = coolingText(skillReady.get(skillReadyKey(p.uid)));
  if (cooling) return replySkill(p, { ok: false, text: `「${skill.name}」${cooling}` });
  const named = classifyLordSkill(skill.name) === 'active' || skill.name === '变法'
    ? castNamed(p, skill, msg || {})
    : null;
  const result = named || (classifyLordSkill(skill.name) === 'simple' ? applySimple(p, skill) : null);
  if (!result) {
    const extra = skill.condition ? ` ${skill.condition}` : '';
    return replySkill(p, { ok: false, text: `「${skill.name}」还不能结算。${extra}`.trim() });
  }
  if (!result.ok) return replySkill(p, result);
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
  const name = skillNameOf(p.uid);
  if (name === '积谷屯粮') api.addCityStock(cityId, 'food', 20);
  if (name === '取之有道') api.addCityStock(cityId, 'money', 20);
  if (name === '揭竿而起') api.addCityStock(cityId, 'troops', 2);
  if (name === '据江设防') {
    const row = shieldRow(cityId, true);
    row.hp = shieldCap(cityId);
    row.lastDay = Number(state.day) || 0;
  }
}

function lordYieldScales(uid) {
  let money = 1;
  let food = 1;
  for (const playerUid of state.roundPlayers) {
    const name = skillNameOf(playerUid);
    if (name === '宽农安民' && coveredBy(playerUid, uid)) food *= 1.1;
    if (Number(playerUid) === Number(uid) && name === '变法') {
      const mode = runtimeOf(uid).reform;
      if (mode === 'food') {
        money *= 0.8;
        food *= 1.3;
      } else if (mode === 'money') {
        food *= 0.8;
        money *= 1.3;
      }
    }
  }
  return { money, food };
}

function timedScale(uid, skill, field) {
  for (const playerUid of state.roundPlayers) {
    if (skillNameOf(playerUid) !== skill) continue;
    if (!(runtimeOf(playerUid)[field] > Date.now())) continue;
    if (coveredBy(playerUid, uid)) return 1 / 1.2;
  }
  return 1;
}

function lordMarchHopScale(uid, cell) {
  let scale = 1;
  if (skillNameOf(uid) === '万里奔袭' && runtimeOf(uid).marchUntil > Date.now()) scale *= 0.5;
  if (!cell || typeof api.roomMap !== 'function' || typeof api.cityIndexAt !== 'function') return scale;
  const map = api.roomMap();
  if (!map) return scale;
  const index = api.cityIndexAt(map, cell.x, cell.y);
  const city = index >= 0 && map.cities ? map.cities[index] : null;
  if (!city) return scale;
  for (const playerUid of state.roundPlayers) {
    const pack = runtimeOf(playerUid);
    if (!(pack.bridgeUntil > Date.now()) || String(pack.bridgeCityId) !== String(city.id)) continue;
    if (sameFaction(uid, playerUid)) continue;
    return scale * 1e6;
  }
  return scale;
}

function lordTributeRates(lordUid, rates) {
  if (skillNameOf(lordUid) !== '横征暴敛' || !runtimeOf(lordUid).taxNext) return rates;
  return { money: 150, food: 150 };
}

function finishLordTribute() {
  for (const uid of state.roundPlayers) {
    if (skillNameOf(uid) === '横征暴敛') runtimeOf(uid).taxNext = false;
  }
}

function applyLordFoodPenalty(p) {
  if (!p || skillNameOf(p.uid) !== '破釜沉舟' || !runtimeOf(p.uid).starveNext) return;
  runtimeOf(p.uid).starveNext = false;
  for (const city of api.playerCities(p)) {
    const stock = api.cityStockOf(city.id);
    stock.food = Math.max(0, Math.floor(Number(stock.food) || 0) - 100);
  }
}

function onLordDay() {
  for (const uid of state.roundPlayers) {
    if (skillNameOf(uid) !== '据江设防') continue;
    const player = playerOf(uid);
    if (!player || typeof api.playerCities !== 'function') continue;
    for (const city of api.playerCities(player)) {
      const row = shieldRow(city.id, false);
      if (!row) continue;
      const cap = shieldCap(city.id);
      if ((Number(state.day) || 0) - (Number(row.lastDay) || 0) >= 2) {
        row.hp = Math.min(cap, Math.max(0, Math.round(Number(row.hp) || 0)) + 1);
        row.lastDay = Number(state.day) || 0;
      }
      row.hp = Math.min(cap, Math.max(0, Math.round(Number(row.hp) || 0)));
    }
  }
}

function settleLordWallShield(cityId, kept, defenseStart, left) {
  const shield = lordWallShield(cityId);
  const wall = Math.max(0, Math.round(Number(kept && kept.hp) || 0));
  const dealt = Math.max(0, Math.round(Number(defenseStart) || 0) - Math.round(Number(left) || 0));
  const shieldDmg = Math.min(shield, dealt);
  const row = shieldRow(cityId, false);
  if (row && skillNameOf(state.cityOwners.get(String(cityId)) || state.cityOwners.get(cityId)) === '据江设防') {
    row.hp = Math.max(0, shield - shieldDmg);
  }
  const wallLeft = Math.max(0, wall - Math.max(0, dealt - shieldDmg));
  api.writeCityDefense(cityId, kept ? kept.level : 0, wallLeft);
}

function attachLordDecoys(march) {
  if (!march || march.decoyTroops) return;
  const main = mainCityId(march.uid);
  if (!main || String(march.originCityId || '') !== main) return;
  const pack = runtimeOf(march.uid);
  const count = Math.max(0, Math.round(Number(pack.decoys) || 0));
  if (!count) return;
  pack.decoys = 0;
  march.decoyTroops = count;
  march.troops = Math.max(0, Math.round(Number(march.troops) || 0)) + count;
  march.initialTroops = Math.max(0, Math.round(Number(march.initialTroops) || 0)) + count;
}

function lordMarchVisible(march, viewerUid) {
  if (!march || march.hidden !== true) return true;
  if (viewerUid === null || viewerUid === undefined) return false;
  return coveredBy(march.uid, viewerUid);
}

function applyLordAmbushes(now) {
  let changed = false;
  const stamp = Number(now) || Date.now();
  if (typeof api.marchCellAt !== 'function') return false;
  for (const march of [...state.marches.values()]) {
    if (!march || march.status === 'fighting') continue;
    const cell = api.marchCellAt(march, stamp);
    if (!cell) continue;
    for (const uid of state.roundPlayers) {
      const pack = runtimeOf(uid);
      const next = [];
      for (const trap of pack.ambushes) {
        const hit = trap && trap.x === cell.x && trap.y === cell.y && !sameFaction(march.uid, trap.uid);
        if (!hit) {
          next.push(trap);
          continue;
        }
        march.troops = Math.max(0, Math.round(Number(march.troops) || 0) - 4);
        changed = true;
        if (march.troops <= 0) state.marches.delete(march.id);
      }
      pack.ambushes = next;
      if (!state.marches.has(march.id)) break;
    }
  }
  return changed;
}

function onLordFireSuccess(p, detail) {
  if (!p || !detail || !detail.city) return;
  const pack = runtimeOf(p.uid);
  if (pack.fireOx) {
    pack.fireOx = false;
    const owner = detail.target;
    const cities = owner && typeof api.playerCities === 'function' ? api.playerCities(owner) : [];
    const others = cities.filter((city) => city && String(city.id) !== String(detail.city.id));
    if (others.length && typeof api.burnRandomBuilding === 'function') {
      const pick = others[Math.floor(Math.random() * others.length)];
      const burned = api.burnRandomBuilding(pick.id, { ignoreBlock: false });
      if (burned && burned.ok) {
        api.sendTo(api.roundPlayerList(), { t: 'sys', text: `火牛破敌：额外烧毁「${burned.cityName}」的「${burned.name}」` });
      }
    }
  }
  if (!pack.fireWall || typeof api.burnRandomBuilding !== 'function' || typeof api.citiesAdjacent !== 'function') return;
  pack.fireWall = false;
  const map = api.roomMap();
  if (!map || !Array.isArray(map.cities)) return;
  for (const other of map.cities) {
    if (!other || String(other.id) === String(detail.city.id)) continue;
    if (!api.citiesAdjacent(map, detail.city, other)) continue;
    const owner = state.cityOwners.get(String(other.id)) || state.cityOwners.get(other.id);
    if (owner && sameFaction(owner, p.uid)) continue;
    const burned = api.burnRandomBuilding(other.id, { ignoreBlock: true });
    if (burned && burned.ok) {
      api.sendTo(api.roundPlayerList(), { t: 'sys', text: `火烧赤壁：波及「${burned.cityName}」，烧毁「${burned.name}」` });
    }
  }
}

function lordSkillStatus(uid) {
  const name = skillNameOf(uid);
  const pack = runtimeOf(uid);
  const parts = [];
  if (name === '变法' && pack.reform === 'food') parts.push('当前：钱 -20%，粮 +30%');
  if (name === '变法' && pack.reform === 'money') parts.push('当前：粮 -20%，钱 +30%');
  if (pack.decoys > 0) parts.push(`疑兵 ${pack.decoys}`);
  if (pack.ambushes.length) parts.push(`伏兵 ${pack.ambushes.length} 处`);
  if (pack.fireOx) parts.push('下一次火攻触发火牛');
  if (pack.fireWall) parts.push('下一次火攻触发赤壁');
  if (pack.taxNext) parts.push('下一次结算附庸税率 150%');
  if (pack.starveNext) parts.push('下一次结算粮 -100');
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
  lordPortraitUrlOf(lordId) {
    const lord = lordById(lordId);
    return lord ? lordPortraitUrl(lord.portrait) : '';
  },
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
      skillIconUrl: lordSkillIconUrl(lord.portrait),
      ...publicSkill(lord.skill),
    };
  },
  lordSkillReadyOf(uid) {
    return skillReady.get(skillReadyKey(uid)) || null;
  },
  lordSkillStatus,
  resetLordSkills,
  applyOpeningLordSkills,
  lordYieldScales,
  lordRecruitTimeScale(uid) {
    return timedScale(uid, '府兵征募', 'recruitUntil');
  },
  lordBuildTimeScale(uid) {
    return timedScale(uid, '巧匠营建', 'buildUntil');
  },
  lordMarchHopScale,
  lordRaidHonorCost(uid) {
    const base = api.raidHonorCost();
    return skillNameOf(uid) === '纵兵劫掠' ? Math.max(0, base - 1) : base;
  },
  lordRaidPercent(uid) {
    const base = api.raidLootPercent();
    return skillNameOf(uid) === '纵兵劫掠' ? Math.min(100, base * 2) : base;
  },
  lordTributeRates,
  finishLordTribute,
  applyLordFoodPenalty,
  onLordDay,
  lordWallShield,
  settleLordWallShield,
  attachLordDecoys,
  lordMarchVisible,
  applyLordAmbushes,
  onLordFireSuccess,
  lordBattleHit(uid, supported) {
    if (supported) return 1;
    if (skillNameOf(uid) !== '破釜沉舟' || !(runtimeOf(uid).boatsUntil > Date.now())) return 1;
    return 2;
  },
  lordRejectsReinforcement(uid) {
    return skillNameOf(uid) === '破釜沉舟' && runtimeOf(uid).boatsUntil > Date.now();
  },
});
/* END API */
