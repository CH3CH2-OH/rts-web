/**
 * 三局 × 10 人，每人一名主公，核对 30 个主公技能是否接到对局里。
 * 用法：先起隔离服，再 node scripts/lord-skill-live.mjs
 *   node server/index.js --port 3011 --data server/data-skilltest
 */
import { DatabaseSync } from 'node:sqlite';
import { WebSocket } from 'ws';
import { defaultLordCatalog } from '../server/lords.js';

const BASE = process.env.SKILL_BASE || 'http://127.0.0.1:3011';
const DB_FILE = process.env.SKILL_DB || 'server/data-skilltest/rts.db';
const lords = defaultLordCatalog();
const stamp = Date.now().toString(36);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function post(pathname, body) {
  const res = await fetch(`${BASE}${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || data.ok === false) {
    throw new Error(`${pathname} ${res.status} ${(data && data.error) || '失败'}`);
  }
  return data;
}

async function get(pathname) {
  const res = await fetch(`${BASE}${pathname}`, { cache: 'no-store' });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || data.ok === false) {
    throw new Error(`${pathname} ${res.status} ${(data && data.error) || '失败'}`);
  }
  return data;
}

function grantPortrait(uid, portrait) {
  const db = new DatabaseSync(DB_FILE);
  db.exec('PRAGMA busy_timeout = 5000');
  db.prepare('INSERT OR IGNORE INTO player_generals (uid, general_id, active) VALUES (?, ?, 0)').run(uid, portrait);
  db.prepare('UPDATE player_generals SET active = 0 WHERE uid = ?').run(uid);
  db.prepare('UPDATE player_generals SET active = 1 WHERE uid = ? AND general_id = ?').run(uid, portrait);
  db.close();
}

function connect(token, roomId) {
  const ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}/ws?token=${encodeURIComponent(token)}&room=${encodeURIComponent(roomId)}`);
  const box = {
    ws,
    inbox: [],
    waiters: [],
    closed: null,
  };
  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    box.inbox.push(msg);
    for (const waiter of box.waiters) waiter();
  });
  ws.on('close', (code, reason) => {
    box.closed = `${code} ${reason}`;
    for (const waiter of box.waiters) waiter();
  });
  box.send = (msg) => ws.send(JSON.stringify(msg));
  box.wait = (pred, ms) => new Promise((resolve) => {
    const start = Date.now();
    const tick = () => {
      const index = box.inbox.findIndex(pred);
      if (index >= 0) {
        const [msg] = box.inbox.splice(index, 1);
        box.waiters = box.waiters.filter((fn) => fn !== tick);
        resolve(msg);
        return;
      }
      if (Date.now() - start >= ms || box.closed) {
        box.waiters = box.waiters.filter((fn) => fn !== tick);
        resolve(null);
        return;
      }
    };
    box.waiters.push(tick);
    tick();
  });
  box.ready = new Promise((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  return box;
}

function mainCity(player) {
  const cities = player && Array.isArray(player.cities) ? player.cities : [];
  return cities.find((city) => city.isMain) || cities[0] || null;
}

function stockOf(player) {
  const city = mainCity(player);
  const row = (city && city.resources) || {};
  return {
    money: Math.round(Number(row.money) || 0),
    food: Math.round(Number(row.food) || 0),
    troops: Math.round(Number(row.troops) || 0),
    level: city ? city.level : 0,
    dailyFood: city && city.daily ? Math.round(Number(city.daily.food) || 0) : 0,
    dailyMoney: city && city.daily ? Math.round(Number(city.daily.money) || 0) : 0,
  };
}

const NEED_PLAYER = new Set(['囤积居奇']);
const NEED_MARCH = new Set(['白衣渡江']);
const NEED_CITY = new Set(['据水断桥', '知己知彼', '多计并施', '图穷匕见']);
const NEED_HEX = new Set(['愿者上钩']);
const NEED_OFFICE = new Set(['知己知彼', '多计并施', '图穷匕见']);

function skillBody(name, self, others, marches) {
  const body = { t: 'lord-skill-use' };
  if (NEED_PLAYER.has(name)) {
    const other = others.find((row) => row.id !== self.id);
    if (other) body.playerId = other.id;
  }
  if (NEED_CITY.has(name)) {
    const own = name === '据水断桥';
    const city = own
      ? mainCity(self)
      : (others.map(mainCity).find((city) => city && (!self || city.id !== (mainCity(self) || {}).id)) || null);
    if (city) body.cityId = city.id;
  }
  if (NEED_MARCH.has(name)) {
    const march = marches.find((row) => row && (row.id || row.marchId));
    if (march) body.marchId = march.id || march.marchId;
  }
  if (NEED_HEX.has(name)) {
    body.x = 0;
    body.y = 0;
  }
  return body;
}

async function castSkill(seat, name, others, marches) {
  seat.box.inbox.length = 0;
  seat.box.send(skillBody(name, seat.player, others, marches));
  const msg = await seat.box.wait(
    (row) => row.t === 'lord-skill-result' && seat.box.inbox.indexOf(row) >= -1,
    4000,
  );
  // wait() already removes the match; if the predicate raced, fall back to anything new
  return msg;
}

async function ensureOffice(seat) {
  const city = mainCity(seat.player);
  if (!city) return '没有主城';
  seat.box.inbox.length = 0;
  seat.box.send({ t: 'build', cityId: city.id, id: 'shogunate', qty: 1 });
  const toast = await seat.box.wait((row) => row.t === 'toast', 3000);
  if (toast && /不能|不足|没有|上限/.test(toast.text || '')) {
    return toast.text;
  }
  const done = await seat.box.wait((row) => {
    if (row.t !== 'resources') return false;
    const me = (row.players || []).find((player) => player.id === seat.player.id);
    const pending = me && me.buildings && me.buildings.pending;
    const completed = me && me.buildings && me.buildings.completed;
    const has = (list) => Array.isArray(list) && list.some((item) => item.id === 'shogunate' && (!pending || !pending.includes(item)));
    return Array.isArray(completed) && completed.some((item) => item.id === 'shogunate') && (!Array.isArray(pending) || !pending.some((item) => item.id === 'shogunate'));
  }, 25000);
  return done ? '' : '幕府未在 25 秒内建成';
}

async function tryMarch(seat, enemies) {
  let last = '没有收到出征回包';
  for (const city of enemies) {
    if (!city || city.x == null) continue;
    seat.box.inbox.length = 0;
    seat.box.send({ t: 'attack', cityId: city.id, x: city.x, y: city.y });
    const msg = await seat.box.wait((row) => row.t === 'toast' || row.t === 'marches' || row.t === 'march-state', 2000);
    if (!msg) continue;
    if (msg.t === 'toast') {
      last = msg.text || last;
      if (/接壤|不能|不足|没有|核心/.test(last)) continue;
    }
    const list = msg.t === 'marches' || msg.t === 'march-state' ? msg.marches || [] : [];
    const own = list.filter((row) => row.isOwn || row.playerId === seat.player.id || String(row.uid) === String(seat.uid));
    if (own.length) return own;
    if (list.length) return list;
  }
  seat.marchNote = last;
  return [];
}

async function playRoom(group, ruleId) {
  const host = group[0];
  const created = await post('/api/player-rooms', {
    token: host.token,
    ruleId,
    capacity: 10,
    mode: 'endless',
  });
  const seats = [];
  for (const acc of group) {
    const box = connect(acc.token, created.roomId);
    await box.ready;
    seats.push({ ...acc, box, player: null, marches: [] });
  }
  await sleep(600);
  for (const seat of seats) {
    if (seat !== seats[0]) seat.box.send({ t: 'ready', ready: true });
  }
  await sleep(400);
  seats[0].box.send({ t: 'start-room' });
  const game = await seats[0].box.wait((row) => row.t === 'game-start', 90000);
  if (!game) {
    const toast = seats[0].box.inbox.find((row) => row.t === 'toast');
    throw new Error(`房间 ${created.roomName} 没有进入对局：${(toast && toast.text) || '房主没有收到开局'}`);
  }
  for (const seat of seats) {
    seat.player = (game.players || []).find((player) => player.id === seat.id) || null;
    if (seat.player) seat.player.resourcesMessage = null;
  }
  return { room: created, seats, game };
}

function judge(name, kind, reply, extra) {
  const text = reply && (reply.text || reply.error) || '';
  if (!reply) return { name, verdict: '未接入', detail: '没有技能回包' };
  if (/还不能结算/.test(text)) return { name, verdict: '未接入', detail: text };
  if (kind === 'passive' || kind === 'opening') {
    if (extra && extra.startsWith('不符')) return { name, verdict: '未生效', detail: `${text}；${extra}` };
    return { name, verdict: extra && extra.startsWith('观察到') ? '通过' : '已接入', detail: [text, extra].filter(Boolean).join('；') };
  }
  if (reply.ok) return { name, verdict: '通过', detail: [text, extra].filter(Boolean).join('；') };
  return { name, verdict: '已接入', detail: [text, extra].filter(Boolean).join('；') };
}

async function main() {
  if (lords.length !== 30) throw new Error(`主公数量是 ${lords.length}，不是 30`);
  const accounts = [];
  for (let i = 0; i < lords.length; i += 1) {
    const lord = lords[i];
    const username = `sk${stamp}${String(i + 1).padStart(2, '0')}`.slice(0, 16);
    const created = await post('/api/register', { username, name: lord.name, password: 'test1234', password2: 'test1234' });
    grantPortrait(created.uid, lord.portrait || '');
    await post('/api/lords/active', { token: created.token, lordId: lord.id });
    accounts.push({
      username,
      token: created.token,
      uid: created.uid,
      id: created.id,
      lord,
    });
  }

  const options = await get(`/api/player-room-options?token=${encodeURIComponent(accounts[0].token)}`);
  const rule = (options.rules || [])
    .filter((row) => Number(row.capacity) >= 10)
    .sort((a, b) => Number(b.capacity) - Number(a.capacity))[0];
  if (!rule) {
    const brief = (options.rules || []).map((row) => `${row.name}:${row.capacity}`).join(', ') || '无规则';
    throw new Error(`没有能容纳 10 人的规则（${brief}）`);
  }

  const rooms = [];
  for (let i = 0; i < 3; i += 1) {
    rooms.push(await playRoom(accounts.slice(i * 10, i * 10 + 10), rule.id));
  }

  const rows = [];
  const record = (row) => {
    rows.push(row);
    console.log(`${row.verdict}\t${row.lord}\t${row.name}\t${row.detail}`);
  };
  for (const room of rooms) {
    const players = room.game.players || [];
    const byLevel = new Map();
    for (const player of players) {
      const stock = stockOf(player);
      const lordName = player.lord && player.lord.name;
      if (['枣祗', '子贡', '陈胜', '伊尹'].includes(lordName)) continue;
      const list = byLevel.get(stock.level) || [];
      list.push(stock);
      byLevel.set(stock.level, list);
    }
    const median = (list, key) => {
      const nums = list.map((row) => row[key]).sort((a, b) => a - b);
      return nums.length ? nums[Math.floor(nums.length / 2)] : null;
    };

    for (const seat of room.seats) {
      const lord = seat.lord;
      const skill = lord.skill && lord.skill.name || '';
      const type = lord.skill && lord.skill.type || '';
      const opening = { 积谷屯粮: ['food', 20], 取之有道: ['money', 20], 揭竿而起: ['troops', 2] };
      const me = seat.player;
      if (!me || !me.lord) {
        record({ room: room.room.roomName, lord: lord.name, name: skill, verdict: '未接入', detail: '进局后没有主公' });
        continue;
      }
      if (Number(me.lord.id) !== Number(lord.id)) {
        record({ room: room.room.roomName, lord: lord.name, name: skill, verdict: '未接入', detail: `进局主公是 ${me.lord.name}` });
        continue;
      }
      const stock = stockOf(me);
      const peers = byLevel.get(stock.level) || [];
      if (type === '开局被动' || opening[skill]) {
        const expect = opening[skill] || null;
        let extra = '观察到已选中该主公';
        if (expect) {
          const base = median(peers, expect[0]);
          if (base == null) extra = '同等级没有对照城，只确认主公已入局';
          else if (stock[expect[0]] === base + expect[1]) extra = `观察到${expect[0]} ${stock[expect[0]]}，对照 ${base}+${expect[1]}`;
          else extra = `不符：${expect[0]} ${stock[expect[0]]}，对照中位 ${base}，期望 +${expect[1]}`;
        }
        const reply = await castSkill(seat, skill, players, []);
        record({ room: room.room.roomName, lord: lord.name, ...judge(skill, 'opening', reply, extra) });
        continue;
      }
      if (type === '被动' && skill !== '图穷匕见') {
        let extra = '观察到已选中该主公';
        if (skill === '宽农安民') {
          const base = median(peers, 'dailyFood');
          if (base > 0 && stock.dailyFood === Math.round(base * 1.1)) extra = `观察到粮产出 ${stock.dailyFood}，约为对照 ${base} 的 1.1 倍`;
          else extra = `粮产出 ${stock.dailyFood}，对照中位 ${base}，未能按 1.1 倍对上`;
        }
        const reply = await castSkill(seat, skill, players, []);
        record({ room: room.room.roomName, lord: lord.name, ...judge(skill, 'passive', reply, extra) });
        continue;
      }

      let marches = [];
      if (NEED_MARCH.has(skill) || skill === '疑兵慑敌') {
        const enemies = players.filter((player) => player.id !== me.id).flatMap((player) => player.cities || []);
        marches = await tryMarch(seat, enemies);
        seat.marches = marches;
      }
      if (skill === '北筑长城') {
        const city = mainCity(me);
        if (city) {
          seat.box.inbox.length = 0;
          seat.box.send({ t: 'city-defense-upgrade', cityId: city.id });
          const toast = await seat.box.wait((row) => row.t === 'toast', 3000);
          seat.wallNote = toast && toast.text || '城防升级没有回包';
        }
      }
      let reply = await castSkill(seat, skill, players, marches);
      let extra = '';
      if (skill === '北筑长城' && seat.wallNote) extra = seat.wallNote;
      if (skill === '白衣渡江' && !marches.length) extra = seat.marchNote || '没有派出军队';
      if (skill === '愿者上钩') extra = `主城兵 ${stock.troops}`;
      const text = (reply && reply.text) || '';
      if (NEED_OFFICE.has(skill) && /谋略府|幕府/.test(text)) {
        extra = await ensureOffice(seat);
        if (!extra) reply = await castSkill(seat, skill, players, marches);
      }
      if (skill === '变法' && reply && reply.ok) {
        const next = await seat.box.wait((row) => row.t === 'resources', 3000);
        const mine = next && (next.players || []).find((player) => player.id === me.id);
        const city = mine && mainCity(mine);
        if (city && city.daily) extra = `切换后粮产出 ${city.daily.food}、钱产出 ${city.daily.money}`;
      }
      if (skill === '疑兵慑敌' && reply && reply.ok && marches.length) {
        extra = marches.some((row) => Number(row.decoyTroops) > 0 || Number(row.troops) > 0) ? '已派出部队' : '';
      }
      record({ room: room.room.roomName, lord: lord.name, ...judge(skill, 'active', reply, extra) });
    }
  }

  const counts = {};
  for (const row of rows) counts[row.verdict] = (counts[row.verdict] || 0) + 1;
  console.log(JSON.stringify({ rule: rule.name, rooms: rooms.map((room) => room.room.roomName), counts, rows }, null, 2));
  for (const room of rooms) {
    for (const seat of room.seats) {
      try { seat.box.ws.close(); } catch { /* ignore */ }
    }
  }
}

main().catch((err) => {
  console.error(err && err.stack || err);
  process.exit(1);
});
