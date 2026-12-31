/** 外交记忆和临场倾向。只记自己看见的事，不读别人隐藏库存。 */

function asId(value) {
  return value == null ? '' : String(value);
}

function asDay(value) {
  const n = Math.floor(Number(value) || 0);
  return n > 0 ? n : 0;
}

function asCount(value) {
  return Math.max(0, Math.floor(Number(value) || 0));
}

function planDays(planConfig, key, fallback) {
  const n = Math.floor(Number(planConfig && planConfig[key]) || 0);
  return n > 0 ? n : fallback;
}

function emptyNote(day) {
  return {
    day: asDay(day),
    betrayed: false,
    attacked: false,
    tookCity: false,
    refused: false,
    accepted: false,
    schemed: false,
    lastFightDay: 0,
    lastSeenDay: asDay(day),
  };
}

function noteOf(memory, otherId, day) {
  const id = asId(otherId);
  if (!id) return null;
  const bag = memory && typeof memory === 'object' ? memory : {};
  const prev = bag[id] && typeof bag[id] === 'object' ? bag[id] : emptyNote(day);
  return { ...emptyNote(day), ...prev, lastSeenDay: asDay(day) || prev.lastSeenDay };
}

function otherSide(row, selfId) {
  if (!row || typeof row !== 'object') return '';
  const self = asId(selfId);
  const a = asId(row.a || row.lordId || row.fromId || row.from || row.left);
  const b = asId(row.b || row.vassalId || row.targetId || row.toId || row.to || row.right);
  if (a && a === self) return b;
  if (b && b === self) return a;
  if (a && b && a !== self && b !== self) return '';
  return a && a !== self ? a : (b && b !== self ? b : '');
}

function relationKind(row) {
  return String((row && (row.kind || row.status || row.type)) || '').toLowerCase();
}

function mark(memory, otherId, day, patch) {
  const note = noteOf(memory, otherId, day);
  if (!note) return;
  Object.assign(note, patch, { day: asDay(day), lastSeenDay: asDay(day) });
  memory[asId(otherId)] = note;
}

function expireMemory(memory, day, memoryDays) {
  const now = asDay(day);
  const keep = Math.max(1, memoryDays);
  for (const [id, note] of Object.entries(memory || {})) {
    if (!note || typeof note !== 'object') {
      delete memory[id];
      continue;
    }
    const age = now - asDay(note.day || note.lastSeenDay);
    if (age > keep) delete memory[id];
  }
}

export function updateBotMemory(mind, facts, selfId, day, planConfig) {
  const memory = { ...((mind && mind.memory) || {}) };
  const now = asDay(day);
  const memoryDays = planDays(planConfig, 'memoryDays', 6);
  const relations = (facts && facts.diplomacy && facts.diplomacy.relations) || [];
  for (const row of relations) {
    const otherId = otherSide(row, selfId);
    if (!otherId) continue;
    const kind = relationKind(row);
    if (kind === 'broken' || kind === 'betray' || kind === 'betrayed' || kind === 'rebel') {
      mark(memory, otherId, now, { betrayed: true });
    } else if (kind === 'refused' || kind === 'reject' || kind === 'rejected') {
      mark(memory, otherId, now, { refused: true });
    } else if (kind === 'accepted' || kind === 'ally' || kind === 'allied') {
      mark(memory, otherId, now, { accepted: true });
    } else {
      mark(memory, otherId, now, {});
    }
  }

  const requests = (facts && facts.diplomacy && facts.diplomacy.requests) || [];
  for (const row of requests) {
    const otherId = asId(row && (row.fromId || row.targetId));
    if (!otherId || otherId === asId(selfId)) continue;
    const status = String((row && row.status) || '').toLowerCase();
    if (status === 'rejected' || status === 'refused') mark(memory, otherId, now, { refused: true });
    if (status === 'accepted') mark(memory, otherId, now, { accepted: true });
  }

  const battles = (facts && facts.battles) || [];
  for (const battle of battles) {
    const otherId = asId(battle && (battle.otherId || battle.enemyId || battle.attackerId || battle.defenderId));
    if (!otherId || otherId === asId(selfId)) continue;
    mark(memory, otherId, now, { attacked: true, lastFightDay: now });
  }

  const schemes = facts && facts.schemes;
  const schemeRows = Array.isArray(schemes) ? schemes
    : (schemes && Array.isArray(schemes.events) ? schemes.events
      : (schemes && Array.isArray(schemes.logs) ? schemes.logs : []));
  for (const row of schemeRows) {
    const otherId = asId(row && (row.fromId || row.casterId || row.otherId || row.uid));
    if (!otherId || otherId === asId(selfId)) continue;
    const hitSelf = !row.targetId || asId(row.targetId) === asId(selfId) || row.hitSelf === true;
    if (hitSelf) mark(memory, otherId, now, { schemed: true });
  }

  const cities = (facts && facts.map && facts.map.cities) || (facts && facts.resources && facts.resources.self && facts.resources.self.cities) || [];
  const prevOwners = (mind && mind.memory && mind.memory.__owners) || {};
  const nextOwners = {};
  for (const city of cities) {
    if (!city || !city.id) continue;
    const owner = asId(city.ownerId || city.factionRootId);
    nextOwners[city.id] = owner;
    const prev = asId(prevOwners[city.id]);
    if (prev === asId(selfId) && owner && owner !== asId(selfId)) {
      mark(memory, owner, now, { tookCity: true, attacked: true, lastFightDay: now });
    }
  }
  if (Object.keys(nextOwners).length) memory.__owners = nextOwners;

  expireMemory(memory, now, memoryDays);
  return memory;
}

export function updateBotMood(mind, facts, selfId, day, planConfig) {
  const now = asDay(day);
  const moodDays = planDays(planConfig, 'moodDays', 3);
  const prev = (mind && mind.mood) || {};
  const self = facts && facts.resources && facts.resources.self;
  const cities = Array.isArray(self && self.cities) ? self.cities.length : asCount(prev.cities);
  const troops = asCount(self && self.resources && self.resources.troops);
  const prevCities = prev.cities == null ? cities : asCount(prev.cities);
  const prevTroops = prev.troops == null ? troops : asCount(prev.troops);

  let pressure = asCount(prev.pressure);
  let momentum = asCount(prev.momentum);
  let grudgeId = asId(prev.grudgeId);
  let untilDay = asDay(prev.untilDay);

  if (untilDay && now > untilDay) {
    pressure = 0;
    momentum = 0;
    grudgeId = '';
    untilDay = 0;
  }

  if (cities < prevCities || troops < prevTroops) {
    pressure = Math.min(100, pressure + (prevCities - cities) * 25 + (troops < prevTroops ? 15 : 0));
    momentum = Math.max(0, momentum - 10);
    untilDay = now + moodDays;
  }
  if (cities > prevCities) {
    momentum = Math.min(100, momentum + (cities - prevCities) * 20);
    pressure = Math.max(0, pressure - 10);
    untilDay = now + moodDays;
  }

  const owners = (mind && mind.memory && mind.memory.__owners) || {};
  const mapCities = (facts && facts.map && facts.map.cities) || [];
  for (const city of mapCities) {
    if (!city || !city.id) continue;
    const prevOwner = asId(owners[city.id]);
    const owner = asId(city.ownerId || city.factionRootId);
    if (prevOwner === asId(selfId) && owner && owner !== asId(selfId)) {
      grudgeId = owner;
      pressure = Math.min(100, pressure + 20);
      untilDay = now + moodDays;
    }
  }

  return {
    pressure,
    momentum,
    grudgeId,
    untilDay,
    cities,
    troops,
  };
}

export function memoryScoreAdjust(memory, otherId, day) {
  const note = memory && memory[asId(otherId)];
  if (!note || typeof note !== 'object') return 0;
  const now = asDay(day);
  const age = now - asDay(note.day || note.lastSeenDay);
  const fade = age > 0 ? Math.max(0.5, 1 - age / 12) : 1;
  let score = 0;
  if (note.betrayed) score -= 40;
  if (note.tookCity) score -= 25;
  if (note.schemed) score -= 20;
  if (note.attacked) score -= 15;
  if (note.refused) score -= 10;
  if (note.accepted) score += 8;
  const lastFight = asDay(note.lastFightDay);
  if (!note.attacked && !note.tookCity && (!lastFight || now - lastFight >= 3)) score += 12;
  return Math.round(score * fade);
}
