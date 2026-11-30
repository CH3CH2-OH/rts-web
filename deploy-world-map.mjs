// 可选落地脚本：把 map-world.json 通过后台接口创建到运行中的服务器（内存 + 数据库同步）。
// 用法：node deploy-world-map.mjs
// 仅在确认要把世界地图写入线上房间配置时执行；不执行则只保留 map-world.json 方案文件。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = process.env.ADMIN_BASE || 'http://127.0.0.1:3000';
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.ADMIN_PASS || 'admin';
let adminToken = '';
const here = path.dirname(fileURLToPath(import.meta.url));
const map = JSON.parse(fs.readFileSync(path.join(here, 'map-world.json'), 'utf8'));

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

const login = await req('POST', '/login', { username: ADMIN_USER, password: ADMIN_PASS });
adminToken = login.token;

const created = await req('POST', '/maps', { name: map.name, width: map.width, height: map.height });
const id = created.map.id;
console.log(`已新建空地图 ${id}，开始写入领地与城池…`);

const saved = await req('PUT', `/maps/${encodeURIComponent(id)}`, {
  name: map.name,
  width: map.width,
  height: map.height,
  grid: map.grid,
  cities: map.cities,
  levels: map.levels,
});
console.log(`落地成功：${saved.map.name} ${saved.map.width}x${saved.map.height}，城池 ${saved.map.cities.length} 座。`);
