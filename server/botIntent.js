/** 中长期意图。焦点城还打得动时维持，不每拍重选。 */

function asId(value) {
  return value == null ? '' : String(value);
}

function n(value) {
  return Math.max(0, Math.floor(Number(value) || 0));
}

function styleOf(style) {
  const row = style && typeof style === 'object' ? style : {};
  return {
    attack: n(row.attack) || 40,
    farm: n(row.farm) || 80,
    ally: n(row.ally) || 45,
    scheme: n(row.scheme) || 35,
    caution: n(row.caution) || 75,
  };
}

function stanceOf(style) {
  if (style.ally >= style.attack && style.ally >= style.farm) return 'ally';
  if (style.farm >= style.attack || style.caution >= 70) return 'hold';
  return 'expand';
}

function ownCityIds(facts) {
  const cities = facts && facts.resources && facts.resources.self && facts.resources.self.cities;
  return new Set((Array.isArray(cities) ? cities : []).map((city) => asId(city && city.id)).filter(Boolean));
}

function alliedIds(facts, selfId) {
  const ids = new Set();
  const self = asId(selfId);
  for (const row of (facts && facts.diplomacy && facts.diplomacy.relations) || []) {
    const a = asId(row && (row.a || row.lordId));
    const b = asId(row && (row.b || row.vassalId));
    if (a === self && b) ids.add(b);
    if (b === self && a) ids.add(a);
  }
  return ids;
}

function neighborRows(query) {
  return (query && Array.isArray(query.neighbors) ? query.neighbors : []).filter((row) => row && row.id && row.attackable);
}

function cityKnown(query, cityId) {
  const probe = query && query.probes && query.probes[cityId];
  return !!(probe && probe.known);
}

function cityScore(city, query, lastHighestId) {
  if (!city) return 0;
  let score = n(city.level) * 10;
  if (cityKnown(query, city.id)) score += 8;
  else score += 2;
  if (lastHighestId && asId(city.id) === lastHighestId) score += 20;
  return score;
}

function pickFocusCity(query, facts, style, late) {
  const lastHighest = query && query.lastHighest;
  const lastId = lastHighest && lastHighest.attackable ? asId(lastHighest.id) : '';
  const owned = ownCityIds(facts);
  const rows = neighborRows(query).filter((row) => !owned.has(asId(row.id)));
  if (!rows.length && lastId && lastHighest && !owned.has(lastId)) rows.push(lastHighest);
  rows.sort((a, b) => cityScore(b, query, lastId) - cityScore(a, query, lastId) || asId(a.id).localeCompare(asId(b.id)));
  if (late && late.assault && query.lateTarget && query.lateTarget.id) {
    const hit = rows.find((row) => asId(row.id) === asId(query.lateTarget.id));
    if (hit) return hit;
    if (query.lateTarget.attackable) return query.lateTarget;
  }
  if (style.caution >= 70 && rows.length > 1) {
    const known = rows.find((row) => cityKnown(query, row.id));
    if (known) return known;
  }
  return rows[0] || null;
}

function focusStillOpen(prev, query, facts) {
  const focusId = asId(prev && prev.focusCityId);
  if (!focusId) return false;
  if (ownCityIds(facts).has(focusId)) return false;
  const lastHighest = query && query.lastHighest;
  if (lastHighest && asId(lastHighest.id) === focusId && lastHighest.attackable) return true;
  return neighborRows(query).some((row) => asId(row.id) === focusId);
}

function shouldRebuild(prev, query, facts, mind) {
  if (!prev || !prev.focusCityId) return true;
  if (!focusStillOpen(prev, query, facts)) return true;
  const self = facts && facts.resources && facts.resources.self;
  const cities = Array.isArray(self && self.cities) ? self.cities.length : null;
  const troops = self && self.resources ? n(self.resources.troops) : null;
  const mood = mind && mind.mood;
  if (mood && cities != null && mood.cities != null && cities < n(mood.cities)) return true;
  if (mood && troops != null && mood.troops != null && troops + 8 < n(mood.troops)) return true;
  const victory = facts && facts.victory;
  if (prev.victoryMode && victory && victory.victoryMode && prev.victoryMode !== victory.victoryMode) return true;
  const selfId = asId(self && self.id);
  const focusPlayer = asId(prev.focusPlayerId);
  if (focusPlayer && alliedIds(facts, selfId).has(focusPlayer)) return true;
  const day = n(facts && facts.resources && facts.resources.day);
  const since = n(prev.sinceDay);
  if (since && day - since >= 4 && prev.progressed !== true) return true;
  return false;
}

function maybeSwitch(prev, query, facts, planConfig, late) {
  if (late && late.assault && query && query.lateTarget && query.lateTarget.id) {
    const lateId = asId(query.lateTarget.id);
    const hit = neighborRows(query).find((row) => asId(row.id) === lateId)
      || (query.lastHighest && asId(query.lastHighest.id) === lateId ? query.lastHighest : null)
      || (query.lateTarget.attackable ? query.lateTarget : null);
    if (hit) return hit;
  }
  const margin = n(planConfig && planConfig.switchMargin) || 8;
  const lastHighest = query && query.lastHighest;
  const lastId = lastHighest && lastHighest.attackable ? asId(lastHighest.id) : '';
  const current = neighborRows(query).find((row) => asId(row.id) === asId(prev.focusCityId))
    || (lastHighest && asId(lastHighest.id) === asId(prev.focusCityId) ? lastHighest : null);
  if (!current) return null;
  const currentKnown = cityKnown(query, current.id);
  const currentScore = cityScore(current, query, lastId);
  let best = current;
  let bestScore = currentScore;
  for (const row of neighborRows(query)) {
    if (asId(row.id) === asId(current.id)) continue;
    if (currentKnown && !cityKnown(query, row.id) && asId(row.id) !== lastId) continue;
    const score = cityScore(row, query, lastId);
    if (score >= bestScore + margin) {
      best = row;
      bestScore = score;
    }
  }
  return best;
}

export function planBotIntent({ facts, query, mind, style, planConfig, late } = {}) {
  const tilts = styleOf(style);
  const prev = mind && mind.intent;
  const selfId = asId(facts && facts.resources && facts.resources.self && facts.resources.self.id);
  const day = n(facts && facts.resources && facts.resources.day);
  const rebuild = shouldRebuild(prev, query, facts, mind);
  if (!rebuild && prev) {
    const switched = maybeSwitch(prev, query, facts, planConfig, late);
    const focusCityId = switched ? asId(switched.id) : asId(prev.focusCityId);
    const keep = focusCityId === asId(prev.focusCityId);
    return {
      stance: prev.stance || stanceOf(tilts),
      focusPlayerId: asId((switched && switched.ownerId) || prev.focusPlayerId),
      focusCityId,
      flank: asId(prev.flank) || focusCityId,
      keep,
      reason: keep ? '焦点城仍可打' : '邻城分数超过换向差额',
      sinceDay: keep ? n(prev.sinceDay) || day : day,
      victoryMode: facts && facts.victory ? facts.victory.victoryMode || '' : '',
      progressed: prev.progressed === true,
    };
  }

  const focus = pickFocusCity(query, facts, tilts, late);
  const focusCityId = focus ? asId(focus.id) : '';
  const lastHighest = query && query.lastHighest;
  const focusPlayerId = asId((focus && focus.ownerId) || (lastHighest && lastHighest.ownerId) || '');
  return {
    stance: stanceOf(tilts),
    focusPlayerId: focusPlayerId === selfId ? '' : focusPlayerId,
    focusCityId,
    flank: focusCityId,
    keep: false,
    reason: prev && prev.focusCityId ? '焦点城已拿下或意图失效' : '新定意图',
    sinceDay: day,
    victoryMode: facts && facts.victory ? facts.victory.victoryMode || '' : '',
    progressed: false,
  };
}
