const KINDS = [
  ['infantry', '步兵'],
  ['archer', '弓兵'],
  ['cavalry', '骑兵'],
];

function count(value) {
  return Math.max(0, Math.floor(Number(value) || 0));
}

export function cityTroopLines({ inside = {}, outside = {} } = {}) {
  const lines = [];
  for (const [key, label] of KINDS) lines.push({ label: `城内${label}`, value: count(inside[key]) });
  for (const [key, label] of KINDS) lines.push({ label: `城外${label}`, value: count(outside[key]) });
  return lines;
}

export function garrisonSendRows(counts = {}) {
  return KINDS.map(([unitType, label]) => ({
    unitType,
    label,
    troops: count(counts[unitType]),
  }));
}

const STRUCTURE_LABELS = { farm: '农庄', market: '市场' };

export function marchKindLabel(unitType) {
  if (STRUCTURE_LABELS[unitType]) return STRUCTURE_LABELS[unitType];
  const found = KINDS.find(([key]) => key === unitType);
  return found ? found[1] : '步兵';
}
