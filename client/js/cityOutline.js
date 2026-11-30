/**
 * 城池领地的内轮廓：沿领地外沿收进一圈，描边落在城池格子内侧。
 */

import { hexEdgeNeighbor } from './hex.js';

const VERTEX_KEY = 100;

function vertexKey(x, y) {
  return `${Math.round(x * VERTEX_KEY)},${Math.round(y * VERTEX_KEY)}`;
}

function hexPoint(cx, cy, radius, index) {
  const angle = (Math.PI / 180) * (60 * index - 90);
  return {
    x: cx + radius * Math.cos(angle),
    y: cy + radius * Math.sin(angle),
  };
}

function lineHit(ax, ay, dx, dy, bx, by, ex, ey) {
  const cross = dx * ey - dy * ex;
  if (Math.abs(cross) < 1e-6) return null;
  const ox = bx - ax;
  const oy = by - ay;
  const t = (ox * ey - oy * ex) / cross;
  return { x: ax + dx * t, y: ay + dy * t };
}

/** 把同一座城的边界边收成闭合环，再沿格子中心方向收进 dist。 */
export function innerContours(cells, radius, centerOf, isSame, dist) {
  const segments = [];
  for (const cell of cells) {
    const center = centerOf(cell.x, cell.y);
    if (!center) continue;
    for (let edge = 0; edge < 6; edge += 1) {
      const next = hexEdgeNeighbor(cell.x, cell.y, edge);
      if (isSame(next.x, next.y)) continue;
      const start = hexPoint(center.cx, center.cy, radius, edge);
      const end = hexPoint(center.cx, center.cy, radius, (edge + 1) % 6);
      segments.push({
        ax: start.x,
        ay: start.y,
        bx: end.x,
        by: end.y,
        cx: center.cx,
        cy: center.cy,
      });
    }
  }
  if (!segments.length) return [];

  const byStart = new Map();
  for (let i = 0; i < segments.length; i += 1) {
    const key = vertexKey(segments[i].ax, segments[i].ay);
    const list = byStart.get(key);
    if (list) list.push(i);
    else byStart.set(key, [i]);
  }

  const used = new Uint8Array(segments.length);
  const loops = [];
  for (let i = 0; i < segments.length; i += 1) {
    if (used[i]) continue;
    const loop = [];
    let cursor = i;
    while (cursor >= 0 && !used[cursor]) {
      used[cursor] = 1;
      loop.push(segments[cursor]);
      const nexts = byStart.get(vertexKey(segments[cursor].bx, segments[cursor].by)) || [];
      let found = -1;
      for (const index of nexts) {
        if (!used[index]) {
          found = index;
          break;
        }
      }
      cursor = found;
    }
    if (loop.length >= 3) loops.push(insetLoop(loop, dist));
  }
  return loops.filter((loop) => loop.length >= 3);
}

function insetLoop(loop, dist) {
  const offset = loop.map((seg) => {
    const dx = seg.bx - seg.ax;
    const dy = seg.by - seg.ay;
    const len = Math.hypot(dx, dy) || 1;
    let nx = -dy / len;
    let ny = dx / len;
    const mx = (seg.ax + seg.bx) / 2;
    const my = (seg.ay + seg.by) / 2;
    if (nx * (seg.cx - mx) + ny * (seg.cy - my) < 0) {
      nx = -nx;
      ny = -ny;
    }
    return {
      ax: seg.ax + nx * dist,
      ay: seg.ay + ny * dist,
      bx: seg.bx + nx * dist,
      by: seg.by + ny * dist,
    };
  });
  const points = [];
  for (let i = 0; i < offset.length; i += 1) {
    const prev = offset[(i + offset.length - 1) % offset.length];
    const cur = offset[i];
    const hit = lineHit(
      prev.ax,
      prev.ay,
      prev.bx - prev.ax,
      prev.by - prev.ay,
      cur.ax,
      cur.ay,
      cur.bx - cur.ax,
      cur.by - cur.ay,
    );
    const anchor = { x: cur.ax, y: cur.ay };
    if (!hit || Math.hypot(hit.x - anchor.x, hit.y - anchor.y) > dist * 4) points.push(anchor);
    else points.push(hit);
  }
  return points;
}

/** #rgb / #rrggbb 转成带透明度的颜色。认不出时沿用原色。 */
export function colorWithAlpha(color, alpha) {
  const hex = String(color || '').trim();
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex);
  if (!match) return hex || `rgba(63, 224, 200, ${alpha})`;
  let body = match[1];
  if (body.length === 3) body = body.split('').map((ch) => ch + ch).join('');
  const value = Number.parseInt(body, 16);
  const red = (value >> 16) & 255;
  const green = (value >> 8) & 255;
  const blue = value & 255;
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}
