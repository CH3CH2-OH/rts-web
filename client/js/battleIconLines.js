/**
 * 未悬停时，这一方只留一个图标。
 * 城防还在时先显示城防。城防为 0 后，留这一拍轮到的那支部队。
 * 攻方没有城防，直接留这一拍轮到的部队。还没标出这一拍时，留第一支还有兵的部队。
 */
export function collapsedSideFocus(rows, { defense = 0 } = {}) {
  const shield = Math.max(0, Math.round(Number(defense) || 0));
  if (shield > 0) return { kind: 'defense', value: shield };
  let fallback = null;
  for (const row of Array.isArray(rows) ? rows : []) {
    const armies = Array.isArray(row && row.armies) ? row.armies : [];
    for (const army of armies) {
      const troops = Math.max(0, Math.round(Number(army && army.troops) || 0));
      if (!army || troops <= 0) continue;
      const picked = {
        kind: 'army',
        id: row.id,
        unitType: army.unitType || 'infantry',
        troops,
      };
      if (army.current) return picked;
      if (!fallback) fallback = picked;
    }
  }
  return fallback;
}
