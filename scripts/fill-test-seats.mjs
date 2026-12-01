/**
 * 测试陪玩：进房、准备，开局后自己招兵、建造、攻城、交易、附属和人物操作。
 * 用法：node scripts/fill-test-seats.mjs [roomId] [count]
 */
import WebSocket from 'ws';

const base = process.env.RTS_BASE || 'http://127.0.0.1:3000';
const roomId = process.argv[2] || 'room-4';
const count = Math.max(1, Math.min(12, Number(process.argv[3]) || 10));

function n(value) {
  const num = Math.floor(Number(value) || 0);
  return Number.isFinite(num) ? Math.max(0, num) : 0;
}

function afford(cost, bag) {
  if (!cost || typeof cost !== 'object') return true;
  for (const key of Object.keys(cost)) {
    if (n(bag[key]) < n(cost[key])) return false;
  }
  return true;
}

function dist(a, b) {
  if (!a || !b) return 999;
  const dx = (Number(a.x) || 0) - (Number(b.x) || 0);
  const dy = (Number(a.y) || 0) - (Number(b.y) || 0);
  return Math.abs(dx) + Math.abs(dy);
}

async function account(i) {
  const username = `seat${String(i).padStart(2, '0')}`;
  const name = `陪玩${String(i).padStart(2, '0')}`;
  const reg = await fetch(`${base}/api/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, name, password: 'test1234', password2: 'test1234' }),
  });
  const created = await reg.json();
  if (created.ok) return { username, name, token: created.token };
  const login = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ account: username, password: 'test1234' }),
  });
  const signed = await login.json();
  if (!signed.ok) throw new Error(`${username} 登录失败：${signed.error || login.status}`);
  return { username, name: signed.name || name, token: signed.token };
}

function createBot(player, index) {
  const bot = {
    player,
    index,
    token: player.token,
    ws: null,
    myId: '',
    phase: 'lobby',
    config: {},
    shop: null,
    buildings: [],
    map: null,
    mapCities: new Map(),
    neutrals: new Map(),
    players: new Map(),
    marches: [],
    npc: null,
    scheme: null,
    claims: [],
    ready: false,
    step: index,
    lastAttack: '',
    blocked: new Map(),
    vassalRequest: null,
    tradeOffer: null,
    vassalOrder: null,
    kinship: null,
  };

  function send(msg) {
    if (bot.ws && bot.ws.readyState === WebSocket.OPEN) {
      bot.ws.send(JSON.stringify(msg));
    }
  }

  function log(text) {
    console.log(`[${player.name}] ${text}`);
  }

  function me() {
    return bot.players.get(bot.myId) || null;
  }

  function bag() {
    const row = me();
    return (row && row.resources) || {};
  }

  function myCities() {
    const row = me();
    return row && Array.isArray(row.cities) ? row.cities : [];
  }

  function ownerOf(cityId) {
    for (const row of bot.players.values()) {
      if ((row.cities || []).some((city) => city && city.id === cityId)) return row;
    }
    return null;
  }

  function rememberPlayers(list, patch) {
    if (!Array.isArray(list)) return;
    for (const row of list) {
      if (!row || !row.id) continue;
      const prev = bot.players.get(row.id) || {};
      const cities = Array.isArray(row.cities) && row.cities.length ? row.cities : prev.cities || [];
      bot.players.set(row.id, {
        ...prev,
        ...row,
        cities,
        resources: { ...(prev.resources || {}), ...(row.resources || {}) },
      });
    }
    if (!patch && list.length) {
      const ids = new Set(list.map((row) => row && row.id).filter(Boolean));
      for (const id of [...bot.players.keys()]) {
        if (!ids.has(id)) bot.players.delete(id);
      }
    }
  }

  function cityIndexAt(x, y) {
    const map = bot.map;
    if (!map || !Array.isArray(map.grid)) return -1;
    const row = map.grid[y];
    if (!row) return -1;
    const code = String(row).slice(x * 2, x * 2 + 2);
    if (!code || code === '..' || code === '  ') return -1;
    const index = parseInt(code, 16);
    return Number.isInteger(index) && index >= 0 && index < map.cities.length ? index : -1;
  }

  function citiesTouch(cityA, cityB) {
    const map = bot.map;
    if (!map || !cityA || !cityB || cityA.id === cityB.id) return false;
    const indexA = map.cities.findIndex((city) => city && city.id === cityA.id);
    const indexB = map.cities.findIndex((city) => city && city.id === cityB.id);
    if (indexA < 0 || indexB < 0) return false;
    const width = n(map.width);
    const height = n(map.height);
    const dxs = [
      [1, -1, 0, -1, 0, -1],
      [1, -1, 0, 1, 0, 1],
    ];
    const dys = [
      [0, 0, -1, -1, 1, 1],
      [0, 0, -1, -1, 1, 1],
    ];
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (cityIndexAt(x, y) !== indexA) continue;
        const parity = y & 1;
        for (let i = 0; i < 6; i += 1) {
          const nx = x + dxs[parity][i];
          const ny = y + dys[parity][i];
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          if (cityIndexAt(nx, ny) === indexB) return true;
        }
      }
    }
    return false;
  }

  function rememberMap(map) {
    if (!map || !Array.isArray(map.cities)) return;
    bot.map = map;
    for (const city of map.cities) {
      if (city && city.id) bot.mapCities.set(city.id, city);
    }
    if (Array.isArray(map.neutralCities)) {
      for (const item of map.neutralCities) {
        if (item && item.cityId) bot.neutrals.set(item.cityId, item);
      }
    }
  }

  function apply(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'login') {
      bot.myId = msg.id || bot.myId;
      bot.phase = msg.phase || bot.phase;
      if (msg.token) bot.token = msg.token;
      if (msg.shop) bot.shop = msg.shop;
      log(`座位 ${msg.seat}，阶段 ${bot.phase}`);
      if (bot.phase === 'lobby') markReady();
    } else if (msg.t === 'lobby') {
      bot.phase = msg.phase || bot.phase;
      if (msg.config) bot.config = msg.config;
      if (msg.game) {
        if (msg.game.buildings) bot.buildings = msg.game.buildings;
        rememberMap(msg.game.map);
      }
      if (bot.phase === 'lobby') markReady();
    } else if (msg.t === 'game-start') {
      bot.phase = 'playing';
      if (msg.config) bot.config = msg.config;
      if (Array.isArray(msg.buildings)) bot.buildings = msg.buildings;
      rememberMap(msg.map);
      rememberPlayers(msg.players, false);
      if (Array.isArray(msg.neutralCities)) {
        for (const item of msg.neutralCities) {
          if (item && item.cityId) bot.neutrals.set(item.cityId, item);
        }
      }
      if (Array.isArray(msg.marches)) bot.marches = msg.marches;
      log(`第 ${msg.round} 局开始，开始操作`);
    } else if (msg.t === 'resources') {
      rememberPlayers(msg.players, msg.patch === true);
      if (msg.self && msg.self.id) rememberPlayers([msg.self], true);
      if (Array.isArray(msg.neutralCities)) {
        bot.neutrals = new Map();
        for (const item of msg.neutralCities) {
          if (item && item.cityId) bot.neutrals.set(item.cityId, item);
        }
      }
    } else if (msg.t === 'map') {
      rememberMap(msg.map);
    } else if (msg.t === 'shop' && msg.shop) {
      bot.shop = msg.shop;
    } else if (msg.t === 'marches' || msg.t === 'march-state') {
      if (Array.isArray(msg.marches)) bot.marches = msg.marches;
    } else if (msg.t === 'npc-state') {
      bot.npc = msg;
      if (msg.incomingKinship) bot.kinship = msg.incomingKinship;
    } else if (msg.t === 'scheme-state') {
      bot.scheme = msg;
    } else if (msg.t === 'scheme-result' && msg.id && msg.claimable && !msg.claimed) {
      bot.claims.push(msg);
    } else if (msg.t === 'vassal-request') {
      bot.vassalRequest = msg;
    } else if (msg.t === 'trade-offer') {
      bot.tradeOffer = msg;
    } else if (msg.t === 'vassal-order') {
      bot.vassalOrder = msg;
    } else if (msg.t === 'hegemony-solo') {
      send({ t: 'hegemony-choice', choice: 'continue' });
      log('选择继续争霸');
    } else if (msg.t === 'toast') {
      const text = String(msg.text || '');
      if (text && !/成功|开始|已向|已接受|建造完成/.test(text)) log(`被拒绝：${text}`);
      if (bot.lastAttack && text.includes('不接壤')) {
        bot.blocked.set(bot.lastAttack, Date.now() + 90_000);
        bot.lastAttack = '';
      }
    } else if (msg.t === 'round-end' || msg.t === 'round-exit') {
      bot.phase = 'result';
    }
  }

  function respond() {
    if (bot.phase !== 'playing') return false;
    if (bot.vassalOrder) {
      const order = bot.vassalOrder;
      bot.vassalOrder = null;
      const city = myCities().find((item) => n(item.resources && item.resources.troops) > 0);
      const troops = city ? Math.max(1, Math.floor(n(city.resources.troops) * 0.5)) : 0;
      if (city && troops > 0 && bot.index % 3 !== 0) {
        send({
          t: 'vassal-order-reply',
          orderId: order.orderId,
          action: 'ready',
          sources: [{ type: 'city', cityId: city.id, troops }],
          troops,
        });
        log(`响应 ${order.lordName || '宗主'} 的征调，从 ${city.name || city.id} 出兵 ${troops}`);
      } else {
        send({ t: 'vassal-order-reply', orderId: order.orderId, action: 'defy' });
        log(`拒绝 ${order.lordName || '宗主'} 的征调`);
      }
      return true;
    }
    if (bot.vassalRequest) {
      const req = bot.vassalRequest;
      bot.vassalRequest = null;
      const accept = bot.index % 2 === 0;
      send({ t: 'vassal-response', requestId: req.requestId, accept });
      log(`${accept ? '同意' : '拒绝'} ${req.from && req.from.name ? req.from.name : '对方'} 的附属请求`);
      return true;
    }
    if (bot.tradeOffer) {
      const offer = bot.tradeOffer;
      bot.tradeOffer = null;
      const want = offer.want || {};
      const accept = want.key !== 'captive' && n(bag()[want.key]) >= n(want.qty);
      send({ t: accept ? 'trade-accept' : 'trade-reject', tradeId: offer.tradeId });
      log(`${accept ? '接受' : '拒绝'} ${offer.fromName || '对方'} 的交易`);
      return true;
    }
    if (bot.kinship && bot.kinship.offerId) {
      const offer = bot.kinship;
      bot.kinship = null;
      const npcGender = offer.npc && offer.npc.gender;
      const mineGender = bot.npc && bot.npc.gender;
      if (mineGender && npcGender && mineGender !== npcGender) {
        send({ t: 'kinship-accept', offerId: offer.offerId, kind: 'player', id: '' });
        log(`接受 ${offer.fromName || '对方'} 的联姻`);
      } else {
        send({ t: 'kinship-reject', offerId: offer.offerId });
        log(`拒绝 ${offer.fromName || '对方'} 的联姻`);
      }
      return true;
    }
    if (bot.claims.length) {
      const result = bot.claims.shift();
      send({ t: 'scheme-claim', resultId: result.id });
      log(`领取计谋结果 ${result.title || result.kind || ''}`);
      return true;
    }
    const pending = bot.npc && Array.isArray(bot.npc.pending) ? bot.npc.pending : [];
    if (pending.length) {
      const card = pending[0];
      const id = card && (card.id || card);
      if (id) {
        send({ t: 'npc-acquire', id });
        log(`收下人物 ${card.name || id}`);
        return true;
      }
    }
    const kids = bot.npc && Array.isArray(bot.npc.children) ? bot.npc.children : [];
    const baby = kids.find((child) => child && child.phase === 'pending');
    if (baby) {
      send({ t: 'npc-child-raise', id: baby.id, name: baby.name || `${player.name}之子` });
      log(`抚养后代 ${baby.name || baby.id}`);
      return true;
    }
    return false;
  }

  function tryRecruit() {
    const rules = bot.config || {};
    if (rules.recruitEnabled === false) return false;
    const kind = rules.recruitPayKind || 'money';
    const price = Math.max(1, n(rules.recruitPrice) || 1);
    const amount = Math.max(1, n(rules.recruitAmount) || 1);
    const city = myCities().find((item) => !item.recruit);
    if (!city) return false;
    const batches = Math.floor(n(bag()[kind]) / price);
    if (batches < 1) return false;
    const qty = Math.min(30, batches * amount);
    send({ t: 'recruit-troops', cityId: city.id, qty });
    log(`在 ${city.name || city.id} 招兵 ${qty}`);
    return true;
  }

  function tryBuild() {
    const cities = myCities();
    if (!cities.length || !bot.buildings.length) return false;
    const pending = ((me() || {}).buildings && me().buildings.pending) || [];
    if (pending.length >= 2) return false;
    const ranked = [...bot.buildings].sort((a, b) => {
      const score = (item) => (item.id === 'shogunate' ? -1 : 0) + n(item.cost && item.cost.money) + n(item.cost && item.cost.food);
      return score(a) - score(b);
    });
    for (const city of cities) {
      const stock = city.resources || {};
      const def = ranked.find((item) => afford(item.cost, { ...bag(), ...stock, honor: bag().honor }));
      if (!def) continue;
      send({ t: 'build', cityId: city.id, orders: [{ id: def.id, qty: 1 }] });
      log(`在 ${city.name || city.id} 建造 ${def.name}`);
      return true;
    }
    return false;
  }

  function tryAttack() {
    const busy = bot.marches.some((march) => march && (march.status === 'marching' || march.status === 'battling'));
    if (busy) return false;
    const cities = myCities();
    const origin = [...cities].sort((a, b) => n(b.resources && b.resources.troops) - n(a.resources && a.resources.troops))[0];
    const troops = origin ? n(origin.resources && origin.resources.troops) : 0;
    if (!origin || troops < 2) return false;
    const self = me();
    const now = Date.now();
    const targets = [];
    for (const city of bot.mapCities.values()) {
      if (!city || !city.id) continue;
      if ((bot.blocked.get(city.id) || 0) > now) continue;
      const owner = ownerOf(city.id);
      if (owner && owner.id === bot.myId) continue;
      if (owner && self && owner.factionRootId && owner.factionRootId === self.factionRootId) continue;
      if (!citiesTouch(origin, city)) continue;
      const neutral = bot.neutrals.get(city.id);
      const guard = owner
        ? n((owner.cities.find((item) => item.id === city.id) || {}).resources && (owner.cities.find((item) => item.id === city.id) || {}).resources.troops)
        : n(neutral && neutral.troops);
      targets.push({ city, guard, neutral: !owner, far: dist(origin, city) });
    }
    targets.sort((a, b) => Number(b.neutral) - Number(a.neutral) || a.guard - b.guard || a.far - b.far);
    const pick = targets[bot.step % Math.max(1, Math.min(3, targets.length))] || targets[0];
    if (!pick) return false;
    const sendTroops = Math.max(1, Math.min(troops - 1, Math.ceil(troops * 0.6)));
    bot.lastAttack = pick.city.id;
    send({
      t: 'attack',
      x: pick.city.x,
      y: pick.city.y,
      cityId: pick.city.id,
      troops: sendTroops,
      sources: [{ type: 'city', cityId: origin.id, troops: sendTroops }],
    });
    log(`从 ${origin.name || origin.id} 出兵 ${sendTroops} 攻打 ${pick.city.name || pick.city.id}`);
    return true;
  }

  function tryShop() {
    const shop = bot.shop;
    if (!shop || shop.open === false || !Array.isArray(shop.products)) return false;
    const product = shop.products.find((item) => item && item.enabled !== false && item.channel !== 'city' && n(bag()[item.payKind]) >= n(item.price));
    if (!product) return false;
    send({ t: 'buy', id: product.id, qty: 1 });
    log(`商店购买 ${product.name}`);
    return true;
  }

  function tryNpc() {
    const state = bot.npc;
    if (!state) {
      send({ t: 'gender-set', gender: bot.index % 2 ? 'female' : 'male' });
      return true;
    }
    const owned = Array.isArray(state.owned) ? state.owned : [];
    const home = myCities().find((city) => city.isMain) || myCities()[0];
    const loose = owned.find((card) => card && !(card.post && card.post.cityId));
    if (loose && home) {
      send({ t: 'npc-station', id: loose.id, cityId: home.id });
      log(`把 ${loose.name || loose.id} 派到 ${home.name || home.id}`);
      return true;
    }
    const single = owned.find((card) => card && card.post && card.post.isMain && !card.married && card.phase !== 'growing' && card.phase !== 'pending');
    if (single && afford(state.marryCost, bag())) {
      send({ t: 'npc-marry', id: single.id });
      log(`与 ${single.name || single.id} 结婚`);
      return true;
    }
    const spouse = owned.find((card) => card && card.married && !card.breedStart);
    if (spouse && afford(state.breedCost, bag())) {
      send({ t: 'npc-breed', id: spouse.id });
      log(`与 ${spouse.name || spouse.id} 生育`);
      return true;
    }
    if ((state.familyUsed || 0) < (state.maxOwned || 1) && afford(state.drawCost, bag()) && !(state.pending || []).length) {
      send({ t: 'npc-draw' });
      log('抽取人物');
      return true;
    }
    const envoy = owned.find((card) => card && !card.married);
    const others = [...bot.players.values()].filter((row) => row.id !== bot.myId);
    if (envoy && others.length && bot.step % 4 === 0) {
      const target = others[bot.index % others.length];
      send({ t: 'kinship-propose', to: target.id, npcId: envoy.id });
      log(`向 ${target.name} 提亲`);
      return true;
    }
    return false;
  }

  function tryTrade() {
    const others = [...bot.players.values()].filter((row) => row.id !== bot.myId);
    if (!others.length || n(bag().food) < 20 || n(bag().money) < 10) return false;
    const target = others[(bot.index + bot.step) % others.length];
    send({
      t: 'trade-create',
      toId: target.id,
      give: { key: 'food', qty: 10 },
      want: { key: 'money', qty: 8 },
    });
    log(`向 ${target.name} 提出用 10 粮换 8 钱`);
    return true;
  }

  function tryVassal() {
    const others = [...bot.players.values()].filter((row) => row.id !== bot.myId);
    if (!others.length) return false;
    const target = others[(bot.step + bot.index) % others.length];
    send({ t: 'vassal-request', to: target.id });
    log(`向 ${target.name} 发起附属`);
    return true;
  }

  function tryDefense() {
    const city = myCities()[0];
    if (!city || n(bag().money) < 10) return false;
    send({ t: 'city-defense-upgrade', cityId: city.id });
    log(`升级 ${city.name || city.id} 的城防`);
    return true;
  }

  function tryTransport() {
    const cities = [...myCities()].sort((a, b) => n(b.resources && b.resources.money) - n(a.resources && a.resources.money));
    if (cities.length < 2) return false;
    const from = cities[0];
    const to = cities[cities.length - 1];
    const money = n(from.resources && from.resources.money);
    if (money < 40) return false;
    const qty = Math.floor(money / 3);
    send({ t: 'transport-resource', kind: 'money', sourceCityId: from.id, targetCityId: to.id, qty });
    log(`从 ${from.name || from.id} 运 ${qty} 钱到 ${to.name || to.id}`);
    return true;
  }

  function tryScheme() {
    const home = myCities().find((city) => {
      const done = ((me() || {}).buildings && me().buildings.completed) || [];
      return done.some((item) => item && item.cityId === city.id && (item.id === 'shogunate' || item.name === '幕府'));
    });
    if (!home) return false;
    const target = [...bot.mapCities.values()].find((city) => {
      const owner = ownerOf(city.id);
      return city && (!owner || owner.id !== bot.myId);
    });
    if (!target) return false;
    send({ t: 'scheme-intel', sourceCityId: home.id, cityId: target.id });
    log(`对 ${target.name || target.id} 使用刺探`);
    return true;
  }

  function markReady() {
    if (bot.ready || bot.phase !== 'lobby') return;
    bot.ready = true;
    send({ t: 'ready', ready: true });
  }

  function act() {
    if (bot.phase === 'lobby') {
      markReady();
      return;
    }
    if (bot.phase !== 'playing') return;
    if (!bot.genderSent) {
      bot.genderSent = true;
      send({ t: 'gender-set', gender: bot.index % 2 ? 'female' : 'male' });
    }
    if (respond()) return;
    const order = ['recruit', 'attack', 'build', 'npc', 'shop', 'defense', 'trade', 'vassal', 'transport', 'scheme'];
    for (let i = 0; i < order.length; i += 1) {
      const name = order[(bot.step + i) % order.length];
      const ran = {
        recruit: tryRecruit,
        attack: tryAttack,
        build: tryBuild,
        npc: tryNpc,
        shop: tryShop,
        defense: tryDefense,
        trade: tryTrade,
        vassal: tryVassal,
        transport: tryTransport,
        scheme: tryScheme,
      }[name]();
      if (ran) break;
    }
    bot.step += 1;
  }

  function connect() {
    const url = `${base.replace(/^http/, 'ws')}/ws?token=${encodeURIComponent(bot.token)}&room=${encodeURIComponent(roomId)}`;
    const ws = new WebSocket(url);
    bot.ws = ws;
    ws.on('message', (raw) => {
      try {
        apply(JSON.parse(String(raw)));
      } catch {
        /* 忽略无法解析的消息 */
      }
    });
    ws.on('error', () => {
      log('连接失败，稍后重试');
    });
    ws.on('close', (code) => {
      log(`连接断开 code=${code}`);
      if (code === 4001 || code === 4003 || code === 4004) return;
      setTimeout(connect, 2000);
    });
    const ping = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) send({ t: 'ping', at: Date.now() });
    }, 15000);
    ws.on('close', () => clearInterval(ping));
  }

  connect();
  setInterval(act, 8000 + index * 600);
  return bot;
}

const players = [];
for (let i = 1; i <= count; i += 1) players.push(await account(i));
console.log(`${players.length} 个陪玩进入 ${roomId}，开局后会自己操作`);
players.forEach((player, index) => createBot(player, index));
setInterval(() => {}, 60_000);
