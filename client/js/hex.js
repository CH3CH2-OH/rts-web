/**
 * 六边形网格几何（后台地图编辑器 + 游戏前端共用）
 *
 * 布局：尖顶六边形（pointy-top）+ 奇数行右移半格（odd-r）
 *   - 每个六边形的外接圆半径记为 radius
 *   - 横向列距 colStep = √3 · radius，纵向行距 rowStep = 1.5 · radius
 *   - 奇数行整体右移 colStep / 2，形成蜂窝拼接
 *
 * 地图数据结构不变：仍是 width 列 × height 行，每行一个字符串，第 x 个字符就是第 x 列。
 * 也就是说 (x, y) 唯一对应一个六边形，和四边形时代的格子索引完全一致。
 */

export const SQRT3 = Math.sqrt(3);

export function hexMetrics(width, height, radius) {
  const hexW = SQRT3 * radius;
  const hexH = 2 * radius;
  const colStep = hexW;
  const rowStep = 1.5 * radius;

  return {
    width,
    height,
    radius,
    hexW,
    hexH,
    colStep,
    rowStep,
    totalW: hexW * (width + 0.5),
    totalH: rowStep * (height - 1) + hexH,
    centerX: (col, row) => colStep * col + colStep / 2 + (row % 2 ? colStep / 2 : 0),
    centerY: (row) => radius + rowStep * row,
  };
}

/**
 * 在 maxW × maxH 的可用区域内，求能放下 width × height 个六边形的最大半径。
 */
export function fitRadius(width, height, maxW, maxH, min = 3, max = 40) {
  const r = Math.floor(
    Math.min(maxW / (SQRT3 * (width + 0.5)), maxH / (1.5 * (height - 1) + 2)),
  );
  return Math.max(min, Math.min(max, r));
}

/**
 * 画出单个六边形的路径（尖顶朝上）。scale 用来做微小外扩，避免相邻格子之间出现缝隙。
 */
/** 把一个六边形追加到当前路径，不调用 beginPath。 */
export function traceHex(ctx, cx, cy, radius, scale = 1) {
  const r = radius * scale;
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (60 * i - 90);
    const px = cx + r * Math.cos(angle);
    const py = cy + r * Math.sin(angle);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

export function hexPath(ctx, cx, cy, radius, scale = 1) {
  ctx.beginPath();
  traceHex(ctx, cx, cy, radius, scale);
}

const HEX_EDGE_EVEN = [[0, -1], [1, 0], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
const HEX_EDGE_ODD = [[1, -1], [1, 0], [1, 1], [0, 1], [-1, 0], [0, -1]];

/** 尖顶六边形第 edge 条边（从正上方顺时针）外侧的邻居格子。 */
export function hexEdgeNeighbor(x, y, edge) {
  const dirs = Math.abs(y) % 2 === 1 ? HEX_EDGE_ODD : HEX_EDGE_EVEN;
  const [dx, dy] = dirs[edge];
  return { x: x + dx, y: y + dy };
}

/** 只描没有被 skipEdge 标掉的边。skipEdge(i) 为真则第 i 条边不画。 */
export function strokeHexEdges(ctx, cx, cy, radius, skipEdge) {
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (60 * i - 90);
    pts.push([cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)]);
  }
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    if (skipEdge && skipEdge(i)) continue;
    const next = (i + 1) % 6;
    ctx.moveTo(pts[i][0], pts[i][1]);
    ctx.lineTo(pts[next][0], pts[next][1]);
  }
  ctx.stroke();
}

/**
 * 命中测试：把画布内的坐标换算成最近的六边形 (x, y)。
 * px / py 是相对地图左上角的坐标。找不到（落在图外）返回 null。
 */
export function hexAtPoint(metrics, px, py, slack = 1.05) {
  const { width, height, radius, colStep, rowStep } = metrics;
  const approxRow = Math.round((py - radius) / rowStep);
  let best = null;
  let bestDist = Infinity;

  for (let y = Math.max(0, approxRow - 1); y <= Math.min(height - 1, approxRow + 1); y++) {
    const cy = metrics.centerY(y);
    const approxCol = Math.round((px - colStep / 2 - (y % 2 ? colStep / 2 : 0)) / colStep);
    for (let x = Math.max(0, approxCol - 1); x <= Math.min(width - 1, approxCol + 1); x++) {
      const cx = metrics.centerX(x, y);
      const dist = Math.hypot(px - cx, py - cy);
      if (dist < bestDist) {
        bestDist = dist;
        best = { x, y };
      }
    }
  }

  return best && bestDist <= radius * slack ? best : null;
}
