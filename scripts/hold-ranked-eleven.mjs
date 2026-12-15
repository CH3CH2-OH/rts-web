/**
 * 把 11 个测试账号放进排位队列并保持心跳。
 * 开房人数是 12 时他们会留在队列里，等人齐后进房并准备。
 * 用法：node scripts/hold-ranked-eleven.mjs
 */
import WebSocket from 'ws';

const BASE = process.env.RTS_BASE || 'http://127.0.0.1:3000';
const COUNT = 11;
const sockets = [];
const joined = new Set();

async function call(path, options) {
  const res = await fetch(`${BASE}${path}`, options);
  const data = await res.json().catch(() => ({}));
  return data;
}

async function post(path, body) {
  return call(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function ensureUser(name) {
  let data = await post('/api/login', { username: name, password: 'test1234' });
  if (data && data.token) return data;
  data = await post('/api/register', { username: name, name, password: 'test1234', password2: 'test1234' });
  if (!data || !data.token) throw new Error(`${name} 登录失败：${(data && data.error) || '未知错误'}`);
  return data;
}

async function state(token, enter) {
  return call(`/api/match/state?token=${encodeURIComponent(token)}&mode=ranked&enter=${enter ? '1' : '0'}`);
}

const members = [];
for (let i = 1; i <= COUNT; i += 1) {
  const name = `排位测试${String(i).padStart(2, '0')}`;
  const user = await ensureUser(name);
  members.push({ name, token: user.token, uid: user.uid });
}

const sample = await call(`/api/lords?token=${encodeURIComponent(members[0].token)}`);
const lordId = sample && Array.isArray(sample.lords) && sample.lords[0] ? sample.lords[0].id : 0;
if (!lordId) throw new Error('没有可选主公，无法开始排位');

for (const member of members) {
  const picked = await post('/api/lords/active', { token: member.token, lordId });
  if (!picked || picked.ok === false) throw new Error(`${member.name} 选主公失败：${picked && picked.error}`);
  await post('/api/leave-round', { token: member.token });
  await post('/api/match/leave', { token: member.token });
  await state(member.token, false);
}

const report = [];
for (const member of members) {
  const entered = await state(member.token, true);
  if (!entered || entered.ok === false) throw new Error(`${member.name} 建队失败：${entered && entered.error}`);
  const started = await post('/api/match/start', { token: member.token });
  const view = await state(member.token, false);
  report.push({
    name: member.name,
    uid: member.uid,
    mode: view && view.mode,
    queued: !!(view && view.queued),
    queueSize: view && view.queueSize,
    queueNeed: view && view.queueNeed,
    found: view && view.found ? view.found.roomId : '',
    error: (started && started.error) || (view && view.error) || '',
  });
}

console.log(JSON.stringify({ lordId, count: members.length, teams: report }, null, 2));

setTimeout(() => {
  Promise.all(members.map(async (member) => {
    const view = await state(member.token, false);
    return {
      name: member.name,
      queued: !!(view && view.queued),
      parked: !!(view && view.parked),
      queueSize: view && view.queueSize,
      found: view && view.found ? view.found.roomId : '',
      error: (view && view.error) || '',
    };
  })).then((rows) => {
    console.log(`HELD ${JSON.stringify(rows)}`);
  }).catch((err) => console.error(err && err.message ? err.message : err));
}, 5000);

function joinRoom(member, roomId) {
  const key = `${member.token}:${roomId}`;
  if (joined.has(key)) return;
  joined.add(key);
  const ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}/ws?token=${encodeURIComponent(member.token)}&room=${encodeURIComponent(roomId)}`);
  sockets.push(ws);
  let readied = false;
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(String(raw)); } catch { return; }
    if (!readied && (msg.t === 'login' || msg.t === 'lobby')) {
      readied = true;
      ws.send(JSON.stringify({ t: 'ready', ready: true }));
    }
    if (msg.t === 'game-start' || msg.t === 'load-status') {
      ws.send(JSON.stringify({ t: 'load-progress', progress: 100 }));
    }
  });
  ws.on('error', () => {});
  ws.on('close', () => {
    joined.delete(key);
  });
}

async function keep() {
  for (const member of members) {
    const view = await state(member.token, false);
    const roomId = view && view.found && view.found.roomId;
    if (roomId) {
      joinRoom(member, roomId);
      continue;
    }
    if (view && view.parked) continue;
    if (view && view.queued) continue;
    await state(member.token, true);
    const started = await post('/api/match/start', { token: member.token });
    if (started && started.ok === false) {
      console.error(`${member.name} 重新排位失败：${started.error || '未知错误'}`);
    }
  }
}

setInterval(() => {
  keep().catch((err) => console.error(err && err.message ? err.message : err));
}, 2000);
