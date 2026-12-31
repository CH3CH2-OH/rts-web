/**
 * 机器人压力测试（隔离实例，多房并行堆叠）。
 *
 * 流程：
 *   1. 自起一个隔离实例（独立端口 + 干净数据目录，不碰线上 3000）；
 *   2. 后台开启空位机器人规则（fillEmpty, count=12）；
 *   3. 分档开房：每房 1 名房主真人 + 服务端自动补位机器人；
 *   4. 每档稳定后采样隔离进程 RSS / CPU 时间，折算单 bot 占用。
 *
 * 用法：
 *   node scripts/bench-bots.mjs
 *   ROOM_STEPS=1,2,3,4,6,8 node scripts/bench-bots.mjs
 *   RTS_BASE 可指向已在跑的隔离实例（跳过自起）。
 */
import WebSocket from 'ws';
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scryptSync } from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.RTS_PORT || 3111);
const BASE = process.env.RTS_BASE || `http://127.0.0.1:${PORT}`;
const WS_BASE = BASE.replace(/^http/, 'ws');
const MAP_ID = process.env.RTS_BENCH_MAP || 'map-mwcx6rm411'; // 15 城，12 座 1 级城
const CAP = Number(process.env.RTS_BENCH_CAP || 12);
const DATA_DIR = process.env.RTS_BENCH_DATA || path.join(ROOT, 'server', 'data-bench');
const SELF_HOST = !process.env.RTS_BASE; // 未指定已有实例时自起

const ROOM_STEPS = (process.env.ROOM_STEPS || '1,2,3,4,6,8').split(',').map(Number);
const SETTLE_MS = Number(process.env.RTS_BENCH_SETTLE || 8000); // 每档开局后稳定观察时长
const WINDOW_MS = Number(process.env.RTS_BENCH_WINDOW || 10000); // CPU 占用率采样固定窗口
const BOTS_PER_ROOM = CAP - 1; // 每房 1 名房主真人，其余为机器人

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function httpJson(method, url, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['x-admin-token'] = token;
  const res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { json = { raw: text }; }
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}: ${text.slice(0, 200)}`);
  return json;
}

let benchSeq = 0;
async function registerUser(i) {
  benchSeq += 1;
  const rand = Math.random().toString(36).slice(2, 8);
  const username = `b${benchSeq}${rand}`.slice(0, 16);
  const name = `压测${rand.slice(0, 4)}`.slice(0, 6);
  const j = await httpJson('POST', `${BASE}/api/register`, { username, name, password: 'test1234', password2: 'test1234' });
  return { token: j.token, uid: j.uid };
}

async function createRoom(token) {
  return httpJson('POST', `${BASE}/api/player-rooms`, {
    token, capacity: CAP, mapKind: 'official', mapId: MAP_ID,
  }, token);
}

function connectRoom(token, roomId) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_BASE}/ws?token=${encodeURIComponent(token)}&room=${encodeURIComponent(roomId)}`);
    const timer = setTimeout(() => reject(new Error('WS connect timeout')), 8000);
    ws.on('open', () => {
      ws.send(JSON.stringify({ t: 'ready', ready: true }));
      ws.send(JSON.stringify({ t: 'start-room' }));
    });
    ws.on('message', (raw) => {
      let msg; try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (msg.t === 'login' || msg.t === 'lobby' || msg.t === 'game-start') {
        clearTimeout(timer); resolve({ ws });
      }
    });
    ws.on('error', (err) => { clearTimeout(timer); reject(err); });
  });
}

async function listRooms() {
  const j = await httpJson('GET', `${BASE}/api/rooms`);
  return j.rooms || [];
}

async function waitPlaying(roomId, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const cur = (await listRooms()).find((x) => x.id === roomId);
    if (cur && cur.phase === 'playing') return cur;
    await sleep(500);
  }
  throw new Error(`房间 ${roomId} 未在超时内进入 playing`);
}

function sampleProcess(pid) {
  const ws = Number(execSync(`powershell -NoProfile -Command "(Get-Process -Id ${pid}).WorkingSet64"`, { encoding: 'utf8' }).trim());
  const cpu = Number(execSync(`powershell -NoProfile -Command "(Get-Process -Id ${pid}).CPU"`, { encoding: 'utf8' }).trim());
  return { rssMB: ws / 1024 / 1024, cpuSec: cpu };
}

let benchProc = null;

function cleanBaseline() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const dbFile = path.join(DATA_DIR, 'rts.db');
  // 隔离库缺失时，从主库复制一份（保留规则/账号/主公配置），否则空库缺自建房规则
  if (!fs.existsSync(dbFile)) {
    const masterDb = path.join(ROOT, 'server', 'data', 'rts.db');
    if (fs.existsSync(masterDb)) {
      fs.copyFileSync(masterDb, dbFile);
      for (const suffix of ['-wal', '-shm']) {
        const src = masterDb + suffix;
        if (fs.existsSync(src)) fs.copyFileSync(src, dbFile + suffix);
      }
    }
  }
  if (fs.existsSync(dbFile)) {
    const db = new DatabaseSync(dbFile);
    db.prepare("DELETE FROM game_rules WHERE scope='rooms'").run();
    const salt = randomBytes(16);
    const hash = scryptSync('admin', salt, 32, { N: 16384, r: 8, p: 1 });
    const stored = `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
    db.prepare("UPDATE admins SET allow_ip='', password_hash=? WHERE username='admin'").run(stored);
    db.close();
  }
  for (const sub of ['rooms', 'bot-logs']) {
    const p = path.join(DATA_DIR, sub);
    if (fs.existsSync(p)) {
      for (const name of fs.readdirSync(p)) fs.rmSync(path.join(p, name), { recursive: true, force: true });
    }
  }
}

async function startInstance() {
  cleanBaseline();
  benchProc = spawn(process.execPath, ['server/index.js', '--port', String(PORT), '--data', DATA_DIR], {
    cwd: ROOT,
    env: { ...process.env, RTS_NO_HTTPS: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  benchProc.stdout.on('data', (d) => process.stdout.write(`[svc] ${d}`));
  benchProc.stderr.on('data', (d) => process.stderr.write(`[svc!] ${d}`));
  console.log(`[svc] 隔离实例已启动 pid=${benchProc.pid} port=${PORT} data=${DATA_DIR}`);
  // 等待 HTTP 就绪
  for (let i = 0; i < 40; i += 1) {
    try { await fetch(`${BASE}/api/rooms`); return; } catch { await sleep(500); }
  }
  throw new Error('隔离实例启动超时');
}

async function main() {
  if (SELF_HOST) await startInstance();
  const pid = SELF_HOST ? benchProc.pid : Number((await import('node:child_process')).execSync(
    `powershell -NoProfile -Command "(Get-NetTCPConnection -LocalPort ${PORT} -State Listen).OwningProcess"`,
    { encoding: 'utf8' }).trim().split(/\s+/)[0]);

  // 后台登录并开启空位机器人
  const login = await httpJson('POST', `${BASE}/api/admin/login`, { username: 'admin', password: 'admin' });
  const adminToken = login.token;
  await httpJson('PUT', `${BASE}/api/admin/config`, { bots: { fillEmpty: true, count: CAP, schemeId: 'default' } }, adminToken);
  await httpJson('POST', `${BASE}/api/admin/config/apply`, {}, adminToken);
  console.log(`[setup] 后台已开启空位机器人 count=${CAP}`);

  const base = sampleProcess(pid);
  console.log(`[baseline] pid=${pid} RSS=${base.rssMB.toFixed(1)}MB CPU=${base.cpuSec.toFixed(1)}s`);

  const results = [];
  let activeRooms = [];

  for (const step of ROOM_STEPS) {
    const newRooms = step - activeRooms.length;
    for (let i = 0; i < newRooms; i += 1) {
      const user = await registerUser(activeRooms.length + i + 1);
      const room = await createRoom(user.token);
      const { ws } = await connectRoom(user.token, room.roomId);
      await waitPlaying(room.roomId);
      activeRooms.push({ id: room.roomId, ws, token: user.token });
      console.log(`  [房 ${activeRooms.length}] ${room.roomId} 已开局`);
    }
    await sleep(SETTLE_MS);

    // 诊断：实际入座人数（确认机器人未被解散回收）
    const liveRooms = await listRooms();
    const seatedTotal = liveRooms.reduce((s, r) => s + r.seated, 0);
    console.log(`  [诊断] 活跃房间 ${liveRooms.length} 个，入座合计 ${seatedTotal}`);

    // 固定窗口采样 CPU 占用率（单核占用，0~1 即 0~100%）
    const t0 = sampleProcess(pid);
    await sleep(WINDOW_MS);
    const t1 = sampleProcess(pid);
    const windowSec = WINDOW_MS / 1000;
    const cpuWindowSec = t1.cpuSec - t0.cpuSec;
    const cpuUsage = cpuWindowSec / windowSec;
    const bots = activeRooms.length * BOTS_PER_ROOM;
    const rssDelta = t1.rssMB - base.rssMB;
    results.push({
      rooms: activeRooms.length,
      bots,
      rssMB: t1.rssMB,
      rssDeltaMB: rssDelta,
      cpuUsage,
      rssPerBotMB: bots ? rssDelta / bots : 0,
      cpuPerBot: bots ? cpuUsage / bots : 0,
    });
    console.log(`[档 ${activeRooms.length} 房 / ${bots} bot] RSS=${t1.rssMB.toFixed(1)}MB (+${rssDelta.toFixed(1)}) 窗口CPU=${(cpuUsage * 100).toFixed(1)}% 单bot RSS≈${(bots ? rssDelta / bots : 0).toFixed(2)}MB 单bot CPU≈${(bots ? cpuUsage / bots * 100 : 0).toFixed(2)}%`);
  }

  console.log('\n===== 压测结果 =====');
  console.log('房数  bot数  RSS(MB)  RSS增量(MB)  单bot RSS(MB)  窗口CPU(%)  单bot CPU(%)');
  for (const r of results) {
    console.log(`${r.rooms}\t${r.bots}\t${r.rssMB.toFixed(1)}\t${r.rssDeltaMB.toFixed(1)}\t${r.rssPerBotMB.toFixed(2)}\t${(r.cpuUsage * 100).toFixed(1)}\t${(r.cpuPerBot * 100).toFixed(2)}`);
  }

  if (SELF_HOST) {
    console.log(`\n[cleanup] 停止隔离实例 pid=${pid}`);
    benchProc.kill();
  }
}

main().catch((e) => { console.error('[bench]', e); if (benchProc) benchProc.kill(); process.exit(1); });
