import { readBotStyle } from './botConfig.js';

function cleanName(value) {
  return String(value || '').trim().slice(0, 12);
}

export function normalizeBotRoster(raw) {
  const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.roster) ? raw.roster : []);
  const roster = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const parsed = readBotStyle(item.style);
    roster.push({
      name: cleanName(item.name),
      style: parsed.ok ? parsed.style : 'steady',
    });
    if (roster.length >= 12) break;
  }
  return { ok: true, roster };
}

export function rosterEntryForIndex(roster, index) {
  const row = Array.isArray(roster) ? roster[index] : null;
  return {
    name: (row && row.name) || `机器人${index + 1}`,
    style: (row && row.style) || 'steady',
  };
}
