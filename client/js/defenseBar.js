/**
 * 城防条：总长度固定，按当前城防点数均分。
 * 城防为 0 时没有条。点数从 5 变成 4 时少一块，外沿长度不变。
 */
export function defenseBarBlocks(defense, totalWidth, gap) {
  const n = Math.max(0, Math.round(Number(defense) || 0));
  const width = Number(totalWidth);
  if (n <= 0 || !(width > 0)) return [];
  const requested = Math.max(0, Number(gap) || 0);
  const gapPx = n <= 1 ? 0 : Math.min(requested, width / (n * 3));
  const blockW = (width - gapPx * (n - 1)) / n;
  if (!(blockW > 0)) return [];
  const blocks = [];
  for (let i = 0; i < n; i += 1) {
    blocks.push({ x: i * (blockW + gapPx), w: blockW });
  }
  return blocks;
}
