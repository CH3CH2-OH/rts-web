/**
 * 用 12 个账号走排位：组队、开始、进房、自动准备并进入倒计时。
 * 用法：node scripts/sim-ranked.mjs
 * 地址：RTS_BASE=http://127.0.0.1:3011
 */
import WebSocket from 'ws';

const base = process.env.RTS_BASE || 'http://127.0.0.1:3011';
const wsBase = base.replace(/^http/, 'ws');

async function post(path, body) {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function get(path) {
  const res = await fetch(`${base}${path}`, { cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function account(index) {
  const username = `rank${String(index).padStart(2, '0')}`;
  const name = `排位${String(index).padStart(2, '0')}`;
  const created = await post('/api/register', { username, name, password: 'test1234', password2: 'test1234' });
  if (created.data.ok) return { username, name, token: created.data.token, uid: created.data.uid };
  const signed = await post('/api/login', { account: username, password: 'test1234' });
  if (!signed.data.ok) throw new Error(`${username} 登录失败：${signed.data.error || signed.status}`);
  return { username, name: signed.data.name || name, token: signed.data.token, uid: signed.data.uid };
}

function connect(player, roomId) {
  const messages = [];
  const ws = new WebSocket(`${wsBase}/ws?token=${encodeURIComponent(player.token)}&room=${encodeURIComponent(roomId)}`);
  const done = new Promise((resolve) => {
    const timer = setTimeout(() => resolve(messages), 8000);
    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      if (['login', 'lobby', 'countdown', 'toast', 'hall-return', 'roomfull'].includes(msg.t)) {
        messages.push(msg);
      }
      if (msg.t === 'countdown' || msg.t === 'hall-return' || msg.t === 'roomfull') {
        clearTimeout(timer);
        resolve(messages);
      }
    });
    ws.on('error', (err) => {
      messages.push({ t: 'socket-error', text: err.message });
      clearTimeout(timer);
      resolve(messages);
    });
  });
  return { ws, done };
}

const players = [];
for (let i = 1; i <= 12; i += 1) players.push(await account(i));

const lords = await get(`/api/lords?token=${encodeURIComponent(players[0].token)}`);
const lordId = lords.data && lords.data.lords && lords.data.lords[0] && lords.data.lords[0].id;
if (!lordId) throw new Error('没有可选主公');
for (const player of players) {
  const picked = await post('/api/lords/active', { token: player.token, lordId });
  if (!picked.data.ok) throw new Error(`${player.name} 选主公失败：${picked.data.error || picked.status}`);
}

for (const player of players) {
  const state = await get(`/api/match/state?token=${encodeURIComponent(player.token)}&mode=ranked&enter=1`);
  if (!state.data.ok) throw new Error(`${player.name} 进队失败：${state.data.error || state.status}`);
}

const starts = [];
for (const player of players) {
  const started = await post('/api/match/start', { token: player.token });
  starts.push({ name: player.name, ...started.data });
  if (!started.data.ok) throw new Error(`${player.name} 开始排位失败：${started.data.error || started.status}`);
}

let found = null;
for (let attempt = 0; attempt < 5 && !found; attempt += 1) {
  const views = [];
  for (const player of players) {
    const state = await get(`/api/match/state?token=${encodeURIComponent(player.token)}&mode=ranked&enter=0`);
    views.push({ name: player.name, ...state.data });
  }
  const hit = views.find((view) => view.found && view.found.roomId);
  const problem = views.find((view) => view.error);
  if (problem && problem.error) throw new Error(`${problem.name}：${problem.error}`);
  if (hit) found = { room: hit.found, views };
}

if (!found) throw new Error('12 人已经开始，但没有开出排位房间');

const sockets = players.map((player) => connect(player, found.room.roomId));
const results = await Promise.all(sockets.map((item) => item.done));
for (const item of sockets) {
  try { item.ws.close(); } catch { /* 已经断开 */ }
}

const lobby = results
  .map((messages) => [...messages].reverse().find((msg) => msg.t === 'lobby'))
  .sort((a, b) => ((b && b.players) || []).filter((player) => player.ready).length - ((a && a.players) || []).filter((player) => player.ready).length)[0];
const countdown = results.flat().find((msg) => msg.t === 'countdown');
const returned = results.flat().find((msg) => msg.t === 'hall-return' || msg.t === 'toast' || msg.t === 'roomfull');
const readyCount = lobby ? lobby.players.filter((player) => player.ready).length : 0;
const report = {
  room: found.room,
  origin: lobby ? lobby.origin : '',
  phase: lobby ? lobby.phase : '',
  capacity: lobby ? lobby.capacity : 0,
  seats: lobby ? lobby.players.map((player) => `${player.seat}:${player.name}${player.ready ? '' : '未准备'}`).join(' ') : '',
  readyCount,
  countdown: countdown ? countdown.seconds : 0,
  problem: returned ? `${returned.t} ${returned.text || ''}` : '',
};
console.log(JSON.stringify(report, null, 2));
if (!lobby || lobby.origin !== 'ranked' || readyCount !== 12 || !countdown) process.exit(1);
