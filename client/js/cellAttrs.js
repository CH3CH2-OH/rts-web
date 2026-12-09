/**
 * 格子属性。每个格子一位数字，按位叠加：
 *   1 不能行军（起点和终点除外，路线不能穿过），这一格也不能驻军
 *   2 不能放置建筑
 *   4 行军减速（离开这一格的耗时乘 SLOW_MARCH_FACTOR）
 */

export const CELL_MARCH = 1;
export const CELL_BUILD = 2;
export const CELL_SLOW = 4;
export const SLOW_MARCH_FACTOR = 2;

export function normalizeCellAttrGrid(raw, width, height) {
  const grid = [];
  const w = Math.max(0, width | 0);
  const h = Math.max(0, height | 0);
  for (let y = 0; y < h; y += 1) {
    const src = String((raw && raw[y]) || '');
    let line = '';
    for (let x = 0; x < w; x += 1) {
      const ch = src.charAt(x);
      line += ch >= '0' && ch <= '7' ? ch : '0';
    }
    grid.push(line);
  }
  return grid;
}

export function cellAttrAt(grid, x, y) {
  const row = grid && grid[y];
  if (!row || x < 0 || x >= row.length) return 0;
  const ch = row.charAt(x);
  return ch >= '0' && ch <= '7' ? Number(ch) : 0;
}

export function withCellAttr(grid, x, y, flags) {
  const row = String(grid[y] || '');
  const next = row.split('');
  next[x] = String((Number(flags) || 0) & 7);
  grid[y] = next.join('');
  return grid;
}

export function blocksMarch(flags) {
  return (Number(flags) & CELL_MARCH) !== 0;
}

export function blocksBuild(flags) {
  return (Number(flags) & CELL_BUILD) !== 0;
}

export function slowsMarch(flags) {
  return (Number(flags) & CELL_SLOW) !== 0;
}
