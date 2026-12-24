const SCHEME_ID = /^[A-Za-z0-9_-]{1,32}$/;

function cleanName(value) {
  return String(value || '').trim().slice(0, 12);
}

function cleanSchemeId(value) {
  const id = String(value || '').trim();
  return SCHEME_ID.test(id) ? id : '';
}

export function normalizeBotRoster(raw) {
  const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.roster) ? raw.roster : []);
  const roster = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const brain = item.brain === 'scheme' || item.brain === 'weights' ? item.brain : '';
    roster.push({
      name: cleanName(item.name),
      brain,
      schemeId: brain === 'scheme' ? cleanSchemeId(item.schemeId) : '',
    });
    if (roster.length >= 12) break;
  }
  return { ok: true, roster };
}

export function rosterEntryForIndex(roster, index, fallback) {
  const row = Array.isArray(roster) ? roster[index] : null;
  const schemeId = cleanSchemeId(fallback && fallback.schemeId) || 'default';
  const name = (row && row.name) || `机器人${index + 1}`;
  if (!row || (row.brain !== 'scheme' && row.brain !== 'weights')) {
    return { name, brain: 'scheme', schemeId };
  }
  if (row.brain === 'weights') return { name, brain: 'weights', schemeId: '' };
  return { name, brain: 'scheme', schemeId: row.schemeId || schemeId };
}
