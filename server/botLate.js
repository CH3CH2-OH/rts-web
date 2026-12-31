import { defaultBotLateConfig, readBotLateConfig } from './botConfig.js';
import { memoryScoreAdjust } from './botMind.js';

function asId(value) {
  return value == null ? '' : String(value);
}

function lateConfig(weights) {
  const parsed = readBotLateConfig(weights && weights.late);
  return parsed.ok ? parsed.config : defaultBotLateConfig();
}

function relationsOf(facts) {
  return (facts && facts.diplomacy && Array.isArray(facts.diplomacy.relations))
    ? facts.diplomacy.relations
    : [];
}

function selfIdOf(facts) {
  const self = facts && facts.resources && facts.resources.self;
  return asId(self && self.id);
}

function mainCityIdOf(facts, playerId) {
  const players = (facts && facts.resources && facts.resources.players) || [];
  const self = facts && facts.resources && facts.resources.self;
  const row = (self && asId(self.id) === asId(playerId))
    ? self
    : players.find((player) => player && asId(player.id) === asId(playerId));
  const cities = row && Array.isArray(row.cities) ? row.cities : [];
  const main = cities.find((city) => city && city.isMain) || cities[0] || null;
  return main && main.id ? String(main.id) : '';
}

export function factionRole(facts) {
  const selfId = selfIdOf(facts);
  const rows = relationsOf(facts);
  const mine = rows.find((row) => row && asId(row.vassalId) === selfId) || null;
  const lordId = mine && mine.lordId ? asId(mine.lordId) : selfId;
  const followers = rows.filter((row) => row && asId(row.lordId) === selfId);
  const cabinetMax = Math.max(0, Math.floor(Number(facts && facts.diplomacy && facts.diplomacy.costs && facts.diplomacy.costs.cabinetMax) || 0));
  const lordCabinetCount = rows.filter((row) => row && asId(row.lordId) === lordId && row.cabinet === true).length;
  const promote = followers.find((row) => row && row.cabinet !== true);
  return {
    isLord: !mine,
    lordId,
    lordMainCityId: mainCityIdOf(facts, lordId),
    hasFollowers: followers.length > 0,
    member: !!mine,
    cabinet: !!(mine && mine.cabinet === true),
    anyRelation: rows.length > 0,
    cabinetOpen: cabinetMax > 0 && lordCabinetCount < cabinetMax,
    promoteVassalId: !mine && promote && promote.vassalId ? asId(promote.vassalId) : '',
  };
}

export function seekAllyDayRoll(selfId, day) {
  const text = `${selfId || ''}:${Math.max(0, Math.floor(Number(day) || 0))}`;
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = (hash * 33 + text.charCodeAt(i)) >>> 0;
  return hash % 100;
}

export function cabinetPromoteIssue(late) {
  if (!late || !late.split || !late.isLord || late.member || !late.cabinetOpen || !late.promoteVassalId) return null;
  return {
    branch: 'alliance',
    command: 'vassal-cabinet',
    args: { vassalId: late.promoteVassalId },
    title: '设为内阁',
  };
}

export function cabinetApplyIssue(late) {
  if (!late || !late.split || !late.member || late.cabinet || !late.cabinetOpen) return null;
  return {
    branch: 'alliance',
    command: 'vassal-cabinet-apply',
    args: {},
    title: '申请转内阁',
  };
}

export function botLateState({ facts, query, weights, selfId, day } = {}) {
  const cfg = lateConfig(weights);
  const role = factionRole(facts);
  const roomMode = facts && facts.victory ? facts.victory.roomMode : '';
  const hegemony = roomMode === 'hegemony';
  const relations = relationsOf(facts);
  const anyRelation = relations.length > 0;
  const joined = !!(role.member || role.hasFollowers);
  const allowAlly = cfg.allowAlly !== 0;
  const allowSplit = cfg.allowSplit !== 0;
  const seekRate = Math.max(0, Math.min(100, Math.floor(Number(cfg.seekRate) || 0)));
  const id = selfId || selfIdOf(facts);
  const today = day != null ? day : (facts && facts.resources && facts.resources.day);
  const rolled = seekRate >= 100 || (seekRate > 0 && seekAllyDayRoll(id, today) < seekRate);
  const preferAttack = hegemony && !anyRelation && !joined && !(allowAlly && rolled);
  const seekAlly = hegemony && allowAlly && !joined && (anyRelation || (!anyRelation && rolled));
  const assault = hegemony && joined;
  return {
    hegemony,
    anyRelation,
    joined,
    preferAttack,
    seekAlly,
    assault,
    allowAlly,
    allowSplit,
    seekRate,
    ...role,
    split: allowSplit && joined,
  };
}

function highestHeld(map, playerId) {
  const cities = (map && map.cities) || [];
  let maxLevel = 0;
  for (const city of cities) maxLevel = Math.max(maxLevel, Number(city && city.level) || 0);
  return cities.filter((city) => city && (Number(city.level) || 0) === maxLevel && asId(city.ownerId) === asId(playerId)).length;
}

function borders(map, selfId, otherId) {
  const cities = (map && map.cities) || [];
  const own = new Set(cities.filter((city) => city && asId(city.ownerId) === asId(selfId)).map((city) => city.id));
  return cities.some((city) => city && asId(city.ownerId) === asId(otherId)
    && (city.neighborIds || []).some((id) => own.has(id)));
}

export function pickLateAllyTarget(facts, map, selfId, mind) {
  const self = asId(selfId);
  const role = factionRole(facts);
  if (role.member) return null;
  const players = (facts && facts.resources && facts.resources.players) || [];
  const ownCities = ((players.find((row) => row && asId(row.id) === self) || {}).cities || []).length;
  const memory = mind && mind.memory;
  const day = Math.max(0, Math.floor(Number(facts && facts.resources && facts.resources.day) || 0));
  const joinedIds = new Set();
  for (const row of relationsOf(facts)) {
    if (row && row.lordId) joinedIds.add(asId(row.lordId));
    if (row && row.vassalId) joinedIds.add(asId(row.vassalId));
  }
  const ranked = players
    .filter((row) => row && row.id && asId(row.id) !== self && !joinedIds.has(asId(row.id)))
    .map((row) => ({
      id: asId(row.id),
      cities: Array.isArray(row.cities) ? row.cities.length : 0,
      highest: highestHeld(map, row.id),
      border: borders(map, self, row.id) ? 1 : 0,
    }))
    .filter((row) => row.highest > 0 || row.border)
    .sort((a, b) => b.highest - a.highest || b.border - a.border || b.cities - a.cities || a.id.localeCompare(b.id));
  const pick = ranked.find((row) => memoryScoreAdjust(memory, row.id, day) >= 0);
  if (!pick) return null;
  return { id: pick.id, kind: pick.cities > ownCities ? 'apply' : 'invite' };
}

function hopsTo(map, fromId, goalId) {
  const cities = (map && map.cities) || [];
  const byId = new Map(cities.filter((city) => city && city.id).map((city) => [String(city.id), city]));
  const seen = new Set([String(fromId)]);
  const queue = [{ id: String(fromId), hops: 0 }];
  while (queue.length) {
    const cur = queue.shift();
    if (cur.id === String(goalId)) return cur.hops;
    const city = byId.get(cur.id);
    for (const next of (city && city.neighborIds) || []) {
      if (seen.has(String(next))) continue;
      seen.add(String(next));
      queue.push({ id: String(next), hops: cur.hops + 1 });
    }
  }
  return 99;
}

export function lateAttackTarget(query, map) {
  const highest = query && query.lastHighest;
  if (highest && highest.id && highest.attackable) return highest;
  const goalId = highest && highest.id ? String(highest.id) : '';
  const neighbors = ((query && query.neighbors) || []).filter((row) => row && row.id && row.attackable);
  if (!goalId || !neighbors.length) return neighbors[0] || null;
  return [...neighbors].sort((a, b) => (
    hopsTo(map, a.id, goalId) - hopsTo(map, b.id, goalId)
    || (Number(b.level) || 0) - (Number(a.level) || 0)
    || String(a.id).localeCompare(String(b.id))
  ))[0] || null;
}

function cityAmount(city, kind) {
  if (!city) return 0;
  if (city[kind] != null) return Math.max(0, Math.floor(Number(city[kind]) || 0));
  const bag = city.resources || {};
  return Math.max(0, Math.floor(Number(bag[kind]) || 0));
}

function haulBusy(facts, sourceCityId, targetCityId, kind) {
  const tasks = facts && facts.transports && Array.isArray(facts.transports.tasks) ? facts.transports.tasks : [];
  return tasks.some((task) => (
    task
    && String(task.sourceCityId) === String(sourceCityId)
    && String(task.targetCityId) === String(targetCityId)
    && task.status !== 'done'
    && (!kind || (Array.isArray(task.loads) && task.loads.some((load) => load && load.kind === kind)))
  ));
}

function lordMembers(facts, lordId) {
  const cabinets = [];
  const vassals = [];
  for (const row of relationsOf(facts)) {
    if (!row || asId(row.lordId) !== asId(lordId) || !row.vassalId) continue;
    if (row.cabinet === true) cabinets.push(row);
    else vassals.push(row);
  }
  cabinets.sort((a, b) => (Number(a.cabinetAt) || 0) - (Number(b.cabinetAt) || 0));
  return [...cabinets, ...vassals];
}

export function memberHaulKind(facts, selfId) {
  const id = asId(selfId || selfIdOf(facts));
  const mine = relationsOf(facts).find((row) => row && asId(row.vassalId) === id) || null;
  if (!mine || !mine.lordId) return '';
  const ordered = lordMembers(facts, mine.lordId);
  const index = ordered.findIndex((row) => asId(row.vassalId) === id);
  if (index < 0) return '';
  return index % 3 === 2 ? 'money' : 'food';
}

function tileCodeAt(row, x) {
  return String(row || '').slice(x * 2, x * 2 + 2);
}

function tileIndexOfCode(code) {
  if (!code || code === '..' || code === '.') return -1;
  const n = Number.parseInt(code, 16);
  return Number.isInteger(n) && n >= 0 ? n : -1;
}

function cityIndexAt(map, x, y) {
  if (!map || !Array.isArray(map.grid) || y < 0 || x < 0 || y >= map.height || x >= map.width) return -1;
  return tileIndexOfCode(tileCodeAt(map.grid[y], x));
}

function occupiedCell(facts, x, y) {
  const estates = facts && Array.isArray(facts.estates) ? facts.estates : [];
  if (estates.some((row) => row && Number(row.x) === x && Number(row.y) === y)) return true;
  const forts = facts && Array.isArray(facts.fortresses) ? facts.fortresses : [];
  return forts.some((row) => row && Number(row.x) === x && Number(row.y) === y);
}

function ownCities(facts) {
  const cities = (facts && facts.resources && facts.resources.self && facts.resources.self.cities) || [];
  return [...cities].filter((city) => city && city.id)
    .sort((a, b) => Number(b.isMain === true) - Number(a.isMain === true) || String(a.id).localeCompare(String(b.id)));
}

function cityBuiltCount(facts, cityId, buildingId) {
  const self = facts && facts.resources && facts.resources.self;
  const completed = self && self.buildings && Array.isArray(self.buildings.completed) ? self.buildings.completed : [];
  const pending = self && self.buildings && Array.isArray(self.buildings.pending) ? self.buildings.pending : [];
  return [...completed, ...pending].filter((row) => row && row.id === buildingId && String(row.cityId || cityId) === String(cityId)).length;
}

function cityFreeSlots(city, facts) {
  const limit = Math.max(0, Math.floor(Number(facts && facts.rules && facts.rules.buildingLimit) || 0));
  if (!city || limit <= 0) return 0;
  return Math.max(0, limit - Math.max(0, Math.floor(Number(city.buildingCount) || 0)));
}

function canPayCity(city, def) {
  if (!city || !def) return false;
  return cityAmount(city, 'money') >= Math.max(0, Math.floor(Number(def.costMoney) || 0))
    && cityAmount(city, 'food') >= Math.max(0, Math.floor(Number(def.costFood) || 0));
}

function innerProduceIssue(facts, kind) {
  const buildingId = kind === 'money' ? 'market' : 'field';
  const def = buildingDef(facts, buildingId);
  if (!def) return null;
  const maxCount = Math.max(0, Math.floor(Number(def.maxCount) || 0));
  for (const city of ownCities(facts)) {
    if (cityFreeSlots(city, facts) <= 0) continue;
    if (maxCount > 0 && cityBuiltCount(facts, city.id, buildingId) >= maxCount) continue;
    if (!canPayCity(city, def)) continue;
    return {
      branch: 'build',
      command: 'build',
      args: { cityId: city.id, id: buildingId, qty: 1 },
      title: kind === 'money' ? '加钱收入' : '加粮收入',
    };
  }
  return null;
}

function estateProduceIssue(facts, map, kind) {
  const estateKind = kind === 'money' ? 'market' : 'farm';
  const rules = facts && facts.rules && facts.rules[estateKind] ? facts.rules[estateKind] : null;
  const defense = Math.max(0, Math.floor(Number(rules && rules.defense) || 0));
  const cost = Math.max(0, Math.floor(Number(rules && rules.buildMoney) || 0));
  if (!map || defense <= 0) return null;
  const cities = ownCities(facts);
  for (const city of cities) {
    if (cityAmount(city, 'money') < cost) continue;
    const index = (map.cities || []).findIndex((row) => row && String(row.id) === String(city.id));
    if (index < 0) continue;
    const coreX = Number.isInteger(city.x) ? city.x : (map.cities[index] && map.cities[index].x);
    const coreY = Number.isInteger(city.y) ? city.y : (map.cities[index] && map.cities[index].y);
    for (let y = 0; y < map.height; y += 1) {
      for (let x = 0; x < map.width; x += 1) {
        if (cityIndexAt(map, x, y) !== index) continue;
        if (x === coreX && y === coreY) continue;
        if (occupiedCell(facts, x, y)) continue;
        return {
          branch: 'build',
          command: 'estate-build',
          args: { kind: estateKind, cityId: city.id, x, y },
          title: kind === 'money' ? '加钱收入' : '加粮收入',
        };
      }
    }
  }
  return null;
}

export function memberProduceIssue(facts, map, late) {
  if (!late || !late.member || !late.split) return null;
  const kind = memberHaulKind(facts, selfIdOf(facts));
  if (kind !== 'money' && kind !== 'food') return null;
  return innerProduceIssue(facts, kind) || estateProduceIssue(facts, map, kind);
}

export function lordHaulIssue(facts, late) {
  if (!late || !late.member || !late.split || !late.lordMainCityId) return null;
  const kind = memberHaulKind(facts, selfIdOf(facts));
  if (kind !== 'money' && kind !== 'food') return null;
  const price = Math.max(1, Math.floor(Number(facts && facts.rules && facts.rules.recruitPrice) || 1));
  const payKind = facts && facts.rules && facts.rules.recruitPayKind === 'food' ? 'food' : 'money';
  const reserve = price * 3;
  const cities = (facts && facts.resources && facts.resources.self && facts.resources.self.cities) || [];
  for (const city of cities) {
    if (!city || !city.id) continue;
    const have = cityAmount(city, kind);
    const keep = kind === payKind ? reserve : 0;
    const amount = have - keep;
    if (amount < 1) continue;
    if (haulBusy(facts, city.id, late.lordMainCityId, kind)) continue;
    return {
      branch: 'transport',
      command: 'transport-resource',
      args: {
        kind,
        sourceCityId: city.id,
        targetCityId: late.lordMainCityId,
        amount,
      },
      title: '运给领主',
    };
  }
  return null;
}

const BARRACKS = ['barracks', 'archerBarracks', 'cavalryBarracks'];

function buildingDef(facts, id) {
  return ((facts && facts.rules && facts.rules.buildings) || []).find((row) => row && row.id === id && row.enabled !== false) || null;
}

function completedOf(facts, cityId) {
  const rows = facts && facts.resources && facts.resources.self && facts.resources.self.buildings
    && facts.resources.self.buildings.completed;
  return (Array.isArray(rows) ? rows : []).filter((row) => row && String(row.cityId || cityId) === String(cityId));
}

export function lordBarracksIssue(facts, late) {
  if (!late || !late.joined || !late.split || !late.isLord || !late.hasFollowers || late.member) return null;
  const cities = (facts && facts.resources && facts.resources.self && facts.resources.self.cities) || [];
  const city = cities.find((row) => row && row.isMain) || cities[0];
  if (!city || !city.id) return null;
  const built = completedOf(facts, city.id);
  const victim = built.find((row) => row && row.id && !BARRACKS.includes(row.id));
  if (victim) {
    return {
      branch: 'build',
      command: 'demolish-building',
      args: { id: victim.id, cityId: city.id },
      title: '拆除改建',
    };
  }
  const limit = Math.max(0, Math.floor(Number(facts && facts.rules && facts.rules.buildingLimit) || 0));
  const used = Math.max(built.length, Math.floor(Number(city.buildingCount) || 0));
  if (limit > 0 && used >= limit) return null;
  const money = cityAmount(city, 'money');
  const food = cityAmount(city, 'food');
  const missing = BARRACKS
    .map((id) => ({ id, count: built.filter((row) => row.id === id).length, def: buildingDef(facts, id) }))
    .filter((row) => row.def && (row.def.maxCount <= 0 || row.count < row.def.maxCount))
    .sort((a, b) => a.count - b.count || BARRACKS.indexOf(a.id) - BARRACKS.indexOf(b.id));
  const next = missing[0];
  if (!next) return null;
  if (money < next.def.costMoney || food < next.def.costFood) return null;
  return {
    branch: 'build',
    command: 'build',
    args: { cityId: city.id, id: next.id, qty: 1 },
    title: '改建兵营',
  };
}
