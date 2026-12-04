import { CELL_BUILD, CELL_MARCH, CELL_SLOW } from './cellAttrs.js';

function disc(ctx, x, y, radius) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(6, 14, 14, 0.78)';
  ctx.fill();
}

function banSlash(ctx, x, y, radius, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.5, radius * 0.16);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(x, y, radius * 0.72, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x - radius * 0.5, y - radius * 0.5);
  ctx.lineTo(x + radius * 0.5, y + radius * 0.5);
  ctx.stroke();
  ctx.restore();
}

function drawMarchBan(ctx, x, y, radius) {
  disc(ctx, x, y, radius);
  ctx.save();
  ctx.strokeStyle = '#f4f7f6';
  ctx.fillStyle = '#f4f7f6';
  ctx.lineWidth = Math.max(1.2, radius * 0.14);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(x - radius * 0.42, y);
  ctx.lineTo(x + radius * 0.05, y);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + radius * 0.46, y);
  ctx.lineTo(x + radius * 0.02, y - radius * 0.22);
  ctx.lineTo(x + radius * 0.02, y + radius * 0.22);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  banSlash(ctx, x, y, radius, '#e24b4b');
}

function drawBuildBan(ctx, x, y, radius) {
  disc(ctx, x, y, radius);
  ctx.save();
  ctx.fillStyle = '#f0ba48';
  ctx.beginPath();
  ctx.moveTo(x, y - radius * 0.46);
  ctx.lineTo(x + radius * 0.42, y - radius * 0.08);
  ctx.lineTo(x - radius * 0.42, y - radius * 0.08);
  ctx.closePath();
  ctx.fill();
  ctx.fillRect(x - radius * 0.28, y - radius * 0.08, radius * 0.56, radius * 0.46);
  ctx.fillStyle = 'rgba(6, 14, 14, 0.78)';
  ctx.fillRect(x - radius * 0.08, y + radius * 0.08, radius * 0.16, radius * 0.3);
  ctx.restore();
  banSlash(ctx, x, y, radius, '#e24b4b');
}

function drawSlow(ctx, x, y, radius) {
  disc(ctx, x, y, radius);
  ctx.save();
  ctx.strokeStyle = '#6eb6f5';
  ctx.fillStyle = '#6eb6f5';
  ctx.lineWidth = Math.max(1.2, radius * 0.12);
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(x - radius * 0.36, y - radius * 0.42);
  ctx.lineTo(x + radius * 0.36, y - radius * 0.42);
  ctx.lineTo(x - radius * 0.36, y + radius * 0.42);
  ctx.lineTo(x + radius * 0.36, y + radius * 0.42);
  ctx.closePath();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x - radius * 0.28, y - radius * 0.32);
  ctx.lineTo(x + radius * 0.28, y - radius * 0.32);
  ctx.lineTo(x, y + radius * 0.02);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

const DRAW = {
  march: drawMarchBan,
  build: drawBuildBan,
  slow: drawSlow,
};

/** 在格子中心画禁行军、禁建筑、减速图标。多种属性并排，不再铺纯色。 */
export function drawCellAttrIcons(ctx, cx, cy, radius, flags) {
  const kinds = [];
  if (flags & CELL_MARCH) kinds.push('march');
  if (flags & CELL_BUILD) kinds.push('build');
  if (flags & CELL_SLOW) kinds.push('slow');
  if (!kinds.length) return;
  const icon = radius * (kinds.length === 1 ? 0.62 : kinds.length === 2 ? 0.46 : 0.36);
  const gap = icon * 0.28;
  let x = cx - ((kinds.length - 1) * (icon * 2 + gap)) / 2;
  ctx.save();
  for (const kind of kinds) {
    DRAW[kind](ctx, x, cy, icon);
    x += icon * 2 + gap;
  }
  ctx.restore();
}
