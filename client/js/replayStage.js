import { fitRadius, hexMetrics, hexPath } from './hex.js';
import { terrainCodeAt } from './terrain.js';

function tileCodeAt(row, x) {
  if (!Number.isInteger(x) || x < 0) return '';
  return String(row || '').slice(x * 2, x * 2 + 2);
}

function tileIndexOfCode(code) {
  if (!code || code === '..' || code === '.') return -1;
  const n = parseInt(code, 16);
  return Number.isInteger(n) && n >= 0 && n < 256 ? n : -1;
}

const TERRAIN_COLOR = {
  a: '#b7a07a',
  b: '#a89070',
  c: '#d2c48a',
  d: '#8ea4ae',
  e: '#2f6b45',
  f: '#3e6a58',
  g: '#6d915c',
  h: '#3e8b98',
  i: '#1c4d68',
  j: '#d7dee6',
  k: '#3f7d4e',
  l: '#8b9a58',
  m: '#4e7a3c',
  n: '#101816',
  o: '#4a90a0',
  p: '#8c8680',
  q: '#b09a72',
};

export function hasReplayGrid(map) {
  return !!(map && Array.isArray(map.grid) && map.width > 0 && map.height > 0);
}

export function pointAlongPath(points, t) {
  if (!points || !points.length) return null;
  if (points.length === 1 || t <= 0) return { x: points[0].x, y: points[0].y };
  if (t >= 1) return { x: points[points.length - 1].x, y: points[points.length - 1].y };
  const span = t * (points.length - 1);
  const index = Math.min(points.length - 2, Math.floor(span));
  const mix = span - index;
  const from = points[index];
  const to = points[index + 1];
  return {
    x: from.x + (to.x - from.x) * mix,
    y: from.y + (to.y - from.y) * mix,
  };
}

function cellCenter(hex, x, y) {
  return {
    x: hex.centerX(x, y),
    y: hex.centerY(y),
  };
}

export function marchPoint(hex, march, now) {
  const path = Array.isArray(march && march.path) ? march.path : [];
  const start = Number(march && march.startAt) || 0;
  const arrive = Number(march && march.arriveAt) || 0;
  if (path.length >= 2 && arrive > start) {
    const t = Math.min(1, Math.max(0, (Number(now) - start) / (arrive - start)));
    const along = pointAlongPath(path.map((cell) => cellCenter(hex, cell.x, cell.y)), t);
    if (along) return along;
  }
  if (march && Number.isFinite(Number(march.x)) && Number.isFinite(Number(march.y))) {
    return cellCenter(hex, Number(march.x), Number(march.y));
  }
  return null;
}

function boundsOf(map) {
  if (hasReplayGrid(map)) {
    return { minX: 0, minY: 0, maxX: map.width - 1, maxY: map.height - 1, width: map.width, height: map.height };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const city of (map && map.cities) || []) {
    if (!Number.isInteger(city.x) || !Number.isInteger(city.y)) continue;
    minX = Math.min(minX, city.x);
    minY = Math.min(minY, city.y);
    maxX = Math.max(maxX, city.x);
    maxY = Math.max(maxY, city.y);
  }
  if (maxX < 0) return null;
  const pad = 2;
  minX = Math.max(0, minX - pad);
  minY = Math.max(0, minY - pad);
  maxX += pad;
  maxY += pad;
  return { minX, minY, maxX, maxY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

export function replayLayout(cssW, cssH, map) {
  const bounds = boundsOf(map);
  if (!bounds || cssW < 2 || cssH < 2) return null;
  const radius = fitRadius(bounds.width, bounds.height, Math.max(1, cssW - 28), Math.max(1, cssH - 28), 6, 42);
  const hex = hexMetrics(bounds.width, bounds.height, radius);
  return {
    bounds,
    radius,
    hex,
    ox: Math.round((cssW - hex.totalW) / 2),
    oy: Math.round((cssH - hex.totalH) / 2),
  };
}

export function aimReplayCamera(cssW, cssH, map, point) {
  const layout = replayLayout(cssW, cssH, map);
  const scale = 1.6;
  if (!layout || !point || !Number.isInteger(point.x) || !Number.isInteger(point.y)) {
    return { panX: 0, panY: 0, scale: 1 };
  }
  const localX = point.x - layout.bounds.minX;
  const localY = point.y - layout.bounds.minY;
  const cx = layout.ox + layout.hex.centerX(localX, localY);
  const cy = layout.oy + layout.hex.centerY(localY);
  return {
    panX: cssW / 2 - cx * scale,
    panY: cssH / 2 - cy * scale,
    scale,
  };
}

function ownerColor(city, world, players) {
  const row = (world && world.cities || []).find((item) => item && city && item.id === city.id);
  const uid = row && Number(row.ownerUid);
  if (uid) {
    const player = (players || []).find((item) => Number(item.uid) === uid);
    if (player && player.color) return player.color;
  }
  return (city && city.color) || '#8d9390';
}

function terrainFill(map, x, y) {
  const rows = Array.isArray(map.terrain) ? map.terrain : [];
  const painted = terrainCodeAt(rows[y] || '', x);
  if (painted !== '.') return TERRAIN_COLOR[painted] || '#14211f';
  const wild = terrainCodeAt(map.wildTerrain || '', 0);
  if (wild !== '.') return TERRAIN_COLOR[wild] || '#14211f';
  return '#14211f';
}

function fillHex(ctx, cx, cy, radius, color) {
  hexPath(ctx, cx, cy, radius, 1.03);
  ctx.fillStyle = color;
  ctx.fill();
}

export function paintReplayFrame(ctx, cssW, cssH, dpr, scene) {
  const map = scene && scene.map;
  const camera = (scene && scene.camera) || { panX: 0, panY: 0, scale: 1 };
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  ctx.fillStyle = '#07110f';
  ctx.fillRect(0, 0, cssW, cssH);
  const layout = replayLayout(cssW, cssH, map);
  if (!layout) {
    ctx.fillStyle = '#9eb0ad';
    ctx.font = '14px "Microsoft YaHei", "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('这份回放没有地图', cssW / 2, cssH / 2);
    return;
  }
  const { hex, radius, bounds } = layout;
  ctx.save();
  ctx.translate(camera.panX, camera.panY);
  ctx.scale(camera.scale, camera.scale);
  const grid = hasReplayGrid(map);
  for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
    for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
      const localX = x - bounds.minX;
      const localY = y - bounds.minY;
      const cx = layout.ox + hex.centerX(localX, localY);
      const cy = layout.oy + hex.centerY(localY);
      let color = '#14211f';
      if (grid && x >= 0 && y >= 0 && x < map.width && y < map.height) {
        const index = tileIndexOfCode(tileCodeAt(map.grid[y] || '', x));
        if (index >= 0) color = ownerColor(map.cities[index], scene.world, scene.players);
        else color = terrainFill(map, x, y);
      }
      fillHex(ctx, cx, cy, radius, color);
    }
  }
  ctx.fillStyle = '#f6fbf9';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${Math.max(10, radius * 0.42)}px "Microsoft YaHei", "Segoe UI", sans-serif`;
  for (const city of (map && map.cities) || []) {
    if (!Number.isInteger(city.x) || !Number.isInteger(city.y)) continue;
    if (city.x < bounds.minX || city.y < bounds.minY || city.x > bounds.maxX || city.y > bounds.maxY) continue;
    const cx = layout.ox + hex.centerX(city.x - bounds.minX, city.y - bounds.minY);
    const cy = layout.oy + hex.centerY(city.y - bounds.minY);
    if (!grid) fillHex(ctx, cx, cy, radius, ownerColor(city, scene.world, scene.players));
    if (radius >= 8 && city.name) ctx.fillText(city.name, cx, cy);
  }
  const now = scene && scene.now;
  for (const march of (scene && scene.world && scene.world.marches) || []) {
    if (!march || Math.max(0, Number(march.troops) || 0) <= 0) continue;
    const at = marchPoint(hex, {
      ...march,
      x: Number(march.x) - bounds.minX,
      y: Number(march.y) - bounds.minY,
      path: (march.path || []).map((cell) => ({
        x: Number(cell.x) - bounds.minX,
        y: Number(cell.y) - bounds.minY,
      })),
    }, now);
    if (!at) continue;
    const player = (scene.players || []).find((item) => Number(item.uid) === Number(march.uid));
    ctx.beginPath();
    ctx.arc(layout.ox + at.x, layout.oy + at.y, Math.max(4, radius * 0.28), 0, Math.PI * 2);
    ctx.fillStyle = (player && player.color) || '#f5d785';
    ctx.fill();
  }
  for (const battle of (scene && scene.world && scene.world.battles) || []) {
    if (!battle || !Number.isFinite(Number(battle.x)) || !Number.isFinite(Number(battle.y))) continue;
    const at = cellCenter(hex, Number(battle.x) - bounds.minX, Number(battle.y) - bounds.minY);
    ctx.beginPath();
    ctx.arc(layout.ox + at.x, layout.oy + at.y, Math.max(6, radius * 0.55), 0, Math.PI * 2);
    ctx.strokeStyle = '#ffb36b';
    ctx.lineWidth = 2 / camera.scale;
    ctx.stroke();
  }
  ctx.restore();
}
