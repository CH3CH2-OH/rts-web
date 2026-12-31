/**
 * 把主公立绘 / 头像 / 技能图标 / 背景、以及地图背景批量压缩成 WebP。
 * 寻址逻辑（assetFile.js）会按 webp -> png -> jpg 优先匹配实际文件，
 * 产出同名 .webp 后前端自动引用，无需改代码。
 *
 * 用法：
 *   node scripts/compress-images.mjs --dry-run   # 只统计样例，不写盘
 *   node scripts/compress-images.mjs            # 批量写出 .webp（原图保留在原地）
 *
 * 可调：
 *   --max-figure-px 1000   立绘长边上限
 *   --max-avatar-px 256    头像长边上限
 *   --max-skill-px 256     技能图标长边上限
 *   --max-lord-bg-px 1280  主公背景长边上限
 *   --max-map-bg-px 1920   地图背景长边上限
 *   --quality 80           WebP 质量
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from '../node_modules/sharp/dist/index.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LORDS = path.join(root, 'client/assets/lords');
const MAP_BG = path.join(root, 'client/assets/map/backgrounds');

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
function numFlag(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && Number(args[i + 1]) ? Number(args[i + 1]) : fallback;
}
const quality = numFlag('--quality', 80);

const M_LORDS = path.join(root, 'client/m/assets/lords');
const TARGETS = [
  { dir: path.join(LORDS, 'figures'), label: '立绘', maxPx: numFlag('--max-figure-px', 1000) },
  { dir: path.join(LORDS, 'avatars'), label: '头像', maxPx: numFlag('--max-avatar-px', 256) },
  { dir: path.join(LORDS, 'skills'), label: '技能图标', maxPx: numFlag('--max-skill-px', 256) },
  { dir: path.join(LORDS, 'backgrounds'), label: '主公背景', maxPx: numFlag('--max-lord-bg-px', 1280) },
  { dir: MAP_BG, label: '地图背景', maxPx: numFlag('--max-map-bg-px', 1920) },
  // 大厅“橙色主公”等直放图（HTML 直接引用 /assets/lords/<slug>.png）
  { dir: LORDS, label: '大厅立绘(根目录)', maxPx: numFlag('--max-hall-px', 600) },
  // 移动端：后端按 webp 优先返回地址，mobileAssets.js 会把 /assets/ 改写到 /m/assets/，
  // 因此移动端这几个目录也必须生成同名 .webp，否则立绘、背景、头像、技能图标在手机上 404。
  { dir: path.join(M_LORDS, 'figures'), label: '移动端立绘', maxPx: numFlag('--max-figure-px', 1000) },
  { dir: path.join(M_LORDS, 'avatars'), label: '移动端头像', maxPx: numFlag('--max-avatar-px', 256) },
  { dir: path.join(M_LORDS, 'skills'), label: '移动端技能图标', maxPx: numFlag('--max-skill-px', 256) },
  { dir: path.join(M_LORDS, 'backgrounds'), label: '移动端主公背景', maxPx: numFlag('--max-lord-bg-px', 1280) },
  { dir: M_LORDS, label: '移动端大厅立绘', maxPx: numFlag('--max-hall-px', 600) },
];

function listImages(dir) {
  return fs.readdirSync(dir).filter((f) => /\.(png|jpe?g)$/i.test(f))
    .map((f) => path.join(dir, f));
}

async function compressOne(src, maxPx, label) {
  const before = fs.statSync(src).size;
  const image = sharp(src);
  const meta = await image.metadata();
  const scale = Math.min(1, maxPx / Math.max(meta.width, meta.height));
  const resized = scale < 1
    ? image.resize({ width: Math.round(meta.width * scale), height: Math.round(meta.height * scale), fit: 'inside', withoutEnlargement: true })
    : image;
  const webpBuf = await resized
    .webp({ quality, alphaQuality: 100, effort: 6, nearLossless: false })
    .toBuffer();
  const out = src.replace(/\.(png|jpe?g)$/i, '.webp');
  const after = webpBuf.length;
  if (!dryRun) fs.writeFileSync(out, webpBuf);
  return {
    file: path.basename(src),
    label,
    from: `${meta.width}x${meta.height}`,
    to: `${Math.round(meta.width * scale)}x${Math.round(meta.height * scale)}`,
    before,
    after,
    ratio: before > 0 ? (after / before) * 100 : 0,
    written: dryRun ? '(dry-run)' : path.basename(out),
  };
}

async function main() {
  const rows = [];
  for (const t of TARGETS) {
    if (!fs.existsSync(t.dir)) continue;
    const files = listImages(t.dir);
    const sample = dryRun ? files.slice(0, 2) : files;
    for (const f of sample) rows.push(await compressOne(f, t.maxPx, t.label));
  }

  let sumBefore = 0;
  let sumAfter = 0;
  for (const r of rows) {
    sumBefore += r.before;
    sumAfter += r.after;
    console.log(
      `[${r.label}] ${r.file}\n  ${r.from} -> ${r.to}  ${(r.before / 1024).toFixed(0)}KB -> ${(r.after / 1024).toFixed(0)}KB (${r.ratio.toFixed(1)}%)  -> ${r.written}`,
    );
  }
  console.log(`\n合计（本次 ${rows.length} 张）：${(sumBefore / 1024 / 1024).toFixed(2)}MB -> ${(sumAfter / 1024 / 1024).toFixed(2)}MB`);
  if (dryRun) console.log('\n--dry-run 模式：未写盘、未删原图。');
}

main().catch((err) => { console.error(err); process.exit(1); });
