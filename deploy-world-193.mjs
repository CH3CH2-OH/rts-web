// 落地脚本：把 map-world-193.json 通过后台接口创建到运行中的服务器（内存 + 数据库同步）。
// 用法：node deploy-world-193.mjs
// 幂等：后台已存在同名地图时直接更新该图，否则先 POST 新建空地图，再 PUT 写入领地、城池与等级。
// 服务端默认运行在 127.0.0.1:3000，可用环境变量 ADMIN_BASE 覆盖。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = process.env.ADMIN_BASE || 'http://127.0.0.1:3000';
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.ADMIN_PASS || 'admin';
let adminToken = '';
const here = path.dirname(fileURLToPath(import.meta.url));
const map = JSON.parse(fs.readFileSync(path.join(here, 'map-world-193.json'), 'utf8'));

async function req(method, p, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (adminToken) headers.Authorization = `Bearer ${adminToken}`;
  const res = await fetch(`${BASE}/api/admin${p}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = { raw: text }; }
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${json.error || text}`);
  return json;
}

// 1. 查同名地图（幂等：有则更新，无则新建）
const login = await req('POST', '/login', { username: ADMIN_USER, password: ADMIN_PASS });
adminToken = login.token;

const list = await req('GET', '/maps');
const existing = (list.maps || []).find((m) => m.name === map.name);

let id;
if (existing) {
  id = existing.id;
  console.log(`已存在同名地图 ${id}，直接更新…`);
} else {
  const created = await req('POST', '/maps', { name: map.name, width: map.width, height: map.height });
  id = created.map.id;
  console.log(`已新建空地图 ${id}，开始写入领地与城池…`);
}

const saved = await req('PUT', `/maps/${encodeURIComponent(id)}`, {
  name: map.name,
  width: map.width,
  height: map.height,
  grid: map.grid,
  cities: map.cities,
  levels: map.levels,
});

const sm = saved.map;
const levels = [...new Set((sm.cities || []).map((c) => c.level))].sort((a, b) => a - b);
console.log(`落地成功：${sm.name} ${sm.width}×${sm.height}，城池 ${sm.cities.length} 座，等级档：${levels.join('、') || '无'} 级。`);

// 复核回读结果
const verify = await req('GET', `/maps/${encodeURIComponent(id)}`);
const vm = verify.map;
const codeOf = (i) => i.toString(16).padStart(2, '0');
let badCore = 0, badTile = 0;
for (let y = 0; y < vm.height; y++) {
  const row = vm.grid[y] || '';
  if (row.length !== vm.width * 2) { badTile++; continue; }
  for (let x = 0; x < vm.width; x++) {
    const c = row.slice(x * 2, x * 2 + 2);
    if (c !== '..' && Number.isNaN(parseInt(c, 16))) badTile++;
  }
}
vm.cities.forEach((c, i) => {
  const code = (vm.grid[c.y] || '').slice(c.x * 2, c.x * 2 + 2);
  if (code !== codeOf(i)) badCore++;
});
console.log(`回读复核：城池 ${vm.cities.length}，非法格 ${badTile}，核心错位 ${badCore}。`);
if (vm.cities.length !== 193 || badCore || badTile) {
  console.error('复核未通过');
  process.exit(1);
}
