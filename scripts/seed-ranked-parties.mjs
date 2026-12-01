/**
 * 保留四支正在排位的临时队伍：4 人、3 人、2 人、1 人。
 * 排位凑满后进入房间并准备。没进房的账号每 2 秒刷新大厅心跳。
 */
import WebSocket from 'ws';

const BASE = process.env.RTS_BASE || 'http://127.0.0.1:3000';
const TEAMS = [
  { index: 4, size: 4 },
  { index: 3, size: 3 },
  { index: 2, size: 2 },
  { index: 1, size: 1 },
];
const PREVIOUS = [
  { index: 5, size: 5 },
  { index: 6, size: 6 },
];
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

for (const team of PREVIOUS) {
  for (let i = 0; i < team.size; i += 1) {
    const user = await ensureUser(`测试${team.index}-${i + 1}`);
    await post('/api/match/leave', { token: user.token });
  }
}

const slots = [];
for (const team of TEAMS) {
  const members = [];
  for (let i = 0; i < team.size; i += 1) {
    const name = `测试${team.index}-${i + 1}`;
    const user = await ensureUser(name);
    members.push({ name, token: user.token, uid: user.uid });
  }
  slots.push({ index: team.index, size: team.size, members });
}

const sample = await call(`/api/lords?token=${encodeURIComponent(slots[0].members[0].token)}`);
const lordId = sample && Array.isArray(sample.lords) && sample.lords[0] ? sample.lords[0].id : 0;
if (!lordId) throw new Error('没有可选主公，无法开始排位');
for (const team of slots) {
  for (const member of team.members) {
    const picked = await post('/api/lords/active', { token: member.token, lordId });
    if (!picked || picked.ok === false) throw new Error(`${member.name} 选主公失败：${picked && picked.error}`);
  }
}

for (const team of slots) {
  for (const member of team.members) {
    await post('/api/leave-round', { token: member.token });
    await post('/api/match/leave', { token: member.token });
    await state(member.token, false);
  }
}

const report = [];
for (const team of slots) {
  const [leader, ...rest] = team.members;
  const entered = await state(leader.token, true);
  if (!entered || entered.ok === false) throw new Error(`${leader.name} 建队失败`);
  for (const member of rest) {
    await state(member.token, false);
    const invited = await post('/api/match/invite', { token: leader.token, targetUid: member.uid });
    if (!invited || invited.ok === false) throw new Error(`${leader.name} 邀请 ${member.name} 失败：${invited && invited.error}`);
    const answered = await post('/api/match/answer', { token: member.token, accept: true });
    if (!answered || answered.ok === false) throw new Error(`${member.name} 同意失败：${answered && answered.error}`);
  }
  const started = await post('/api/match/start', { token: leader.token });
  const view = await state(leader.token, false);
  report.push({
    leader: leader.name,
    size: team.size,
    mode: view && view.mode,
    queued: !!(view && view.queued),
    members: view && Array.isArray(view.members) ? view.members.length : 0,
    queueSize: view && view.queueSize,
    found: view && view.found ? view.found.roomId : '',
    error: (started && started.error) || (view && view.error) || '',
  });
}

console.log(JSON.stringify({ lordId, teams: report }, null, 2));

function joinRoom(member, roomId) {
  if (joined.has(member.token)) return;
  joined.add(member.token);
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
    joined.delete(member.token);
  });
}

async function pullFound() {
  for (const team of slots) {
    for (const member of team.members) {
      const view = await state(member.token, false);
      const roomId = view && view.found && view.found.roomId;
      if (roomId) joinRoom(member, roomId);
    }
  }
}

await pullFound();

setInterval(() => {
  pullFound().catch(() => {});
}, 2000);
