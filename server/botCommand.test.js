import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from './botTestEnv.js';
import { DATA_DIR } from './db/index.js';
import { botCommandCatalog } from './features/bots.js';
import { defaultBotScheme } from './botScheme.js';
import { api, createRoomState, inRoom, rooms, send } from './runtime.js';
import { botLogDir, readBotLogLines } from './botLog.js';

test('bot command tests use a temp data dir', () => {
  assert.equal(path.resolve(DATA_DIR), path.resolve(dataDir));
});

test('the command catalog lists in-match actions and skips the lobby', () => {
  const rows = botCommandCatalog();
  const names = rows.map((row) => row.name);
  assert.equal(new Set(names).size, names.length);
  for (const name of ['attack', 'transport-task-create', 'vassal-cabinet-apply', 'lord-skill-use', 'npc-draw']) {
    assert.equal(names.includes(name), true);
  }
  for (const name of ['ready', 'start-room', 'recharge', 'ping', 'tutorial-skip', 'buy', 'trade-create', 'trade-accept']) {
    assert.equal(names.includes(name), false);
  }
  assert.equal(rows.find((row) => row.name === 'attack').group, '行军');
});

test('issuing a catalog command uses the same handler as a human', () => {
  const room = { id: 'bot-command-test', origin: '', state: createRoomState() };
  rooms.set(room.id, room);
  const previous = api.wsHandlers;
  const seen = [];
  api.wsHandlers = {
    attack(player, msg) {
      seen.push({ uid: player.uid, cityId: msg.cityId });
      return { accepted: true };
    },
  };
  try {
    inRoom(room, () => {
      room.state.players.set(-3, { uid: -3, id: 'B3', role: 'player', bot: true, ws: null, windowStart: 0, windowCount: 0 });
      const issued = api.issueBotCommand(-3, 'attack', { cityId: 'near' });
      assert.equal(issued.ok, true);
      assert.deepEqual(seen, [{ uid: -3, cityId: 'near' }]);
      assert.equal(issued.result.accepted, true);
      const refused = api.issueBotCommand(-3, 'ready', {});
      assert.equal(refused.ok, false);
      assert.equal(seen.length, 1);
    });
  } finally {
    rooms.delete(room.id);
    if (previous === undefined) delete api.wsHandlers;
    else api.wsHandlers = previous;
  }
});

test('issueBotCommand records handler replies sent through runtime send', () => {
  const room = { id: 'bot-command-capture', origin: '', state: createRoomState() };
  rooms.set(room.id, room);
  const previous = api.wsHandlers;
  api.wsHandlers = {
    attack(player) {
      send(player.ws, { t: 'toast', text: '这座城打不了' });
      send(player.ws, { t: 'attack-result', ok: false, text: '这座城打不了' });
    },
  };
  try {
    inRoom(room, () => {
      room.state.players.set(-3, { uid: -3, id: 'B3', role: 'player', bot: true, ws: null, windowStart: 0, windowCount: 0 });
      const issued = api.issueBotCommand(-3, 'attack', { cityId: 'near' });
      assert.equal(issued.notes.some((note) => note.t === 'toast' && note.text === '这座城打不了'), true);
      assert.equal(issued.notes.some((note) => note.ok === false), true);
      assert.equal(room.state.players.get(-3).ws, null);
    });
  } finally {
    rooms.delete(room.id);
    if (previous === undefined) delete api.wsHandlers;
    else api.wsHandlers = previous;
  }
});

test('a failed recruit reply is rejected and a started recruit is not', async () => {
  const { commandRejected } = await import('./features/bots.js');
  assert.equal(commandRejected({
    ok: true,
    notes: [
      { t: 'toast', text: '「虎牢城」正在招兵' },
      { t: 'recruit-result', ok: false, cityId: 'c0', text: '「虎牢城」正在招兵' },
    ],
  }), true);
  assert.equal(commandRejected({
    ok: true,
    notes: [
      { t: 'recruit-result', ok: true, cityId: 'c0', qty: 30 },
      { t: 'toast', text: '「虎牢城」开始招 30 兵' },
    ],
  }), false);
  assert.equal(commandRejected({
    ok: true,
    notes: [{ t: 'toast', text: '已从「虎牢城」出征「函谷城」：30 兵，沿 2 格路线前进，预计 8 秒' }],
  }), false);
  assert.equal(commandRejected({
    ok: true,
    notes: [{ t: 'toast', text: '已出征「朔风城」：锁阳城 30 兵，预计 4 秒抵达' }],
  }), false);
  assert.equal(commandRejected({
    ok: true,
    notes: [{ t: 'toast', text: '接壤的己方城池没有可用兵力，请先从有兵的城池运输兵力' }],
  }), true);
  assert.equal(commandRejected({
    ok: true,
    notes: [
      { t: 'building-demolished', text: '已拆除坊市，返还 钱 40 · 粮 8（折损 20%）' },
      { t: 'toast', text: '已拆除坊市，返还 钱 40 · 粮 8（折损 20%）' },
    ],
  }), false);
  assert.equal(commandRejected({
    ok: true,
    notes: [{ t: 'toast', text: '已向 机器人9 邀请内阁，等待对方同意或拒绝' }],
  }), false);
  assert.equal(commandRejected({
    ok: true,
    notes: [{ t: 'toast', text: '机器人9 已成为你的内阁，你成为其领主，税收为 0' }],
  }), false);
});

test('daily action cap drops extra commands and resets on a new day', async () => {
  const { capBotIssues } = await import('./features/bots.js');
  const mind = { day: 2, actions: 2, rejected: {} };
  const issues = [
    { command: 'recruit-troops', args: { qty: 1 } },
    { command: 'build', args: { id: 'field' } },
  ];
  const first = capBotIssues(mind, issues, { day: 2, maxActions: 3 });
  assert.equal(first.issues.length, 1);
  assert.equal(first.mind.actions, 3);
  const nextDay = capBotIssues(first.mind, issues, { day: 3, maxActions: 3 });
  assert.equal(nextDay.issues.length, 2);
  assert.equal(nextDay.mind.day, 3);
  assert.equal(nextDay.mind.actions, 2);
});

test('daily cap prefers attack and recruit over building', async () => {
  const { capBotIssues } = await import('./features/bots.js');
  const mind = { day: 2, actions: 0, rejected: {} };
  const issues = [
    { command: 'build', args: { id: 'field' } },
    { command: 'attack', args: { cityId: 'c2' } },
    { command: 'recruit-troops', args: { qty: 1 } },
  ];
  const result = capBotIssues(mind, issues, { day: 2, maxActions: 1 });
  assert.equal(result.issues.length, 1);
  assert.equal(result.issues[0].command, 'attack');
});

test('bot facts without an owned city are not ready to think', async () => {
  const { botFactsReady } = await import('./features/bots.js');
  assert.equal(botFactsReady({ resources: { self: { cities: [] } } }), false);
  assert.equal(botFactsReady({ resources: { self: { cities: [{ id: 'c0' }] } } }), false);
  assert.equal(botFactsReady({ resources: { self: { cities: [{ id: 'c0' }], resources: { money: 9999, food: 9999, troops: 20 } } } }), true);
});

test('stale bot facts are detected from collectedAt', async () => {
  const { botFactsAreStale } = await import('./features/bots.js');
  assert.equal(botFactsAreStale({ collectedAt: 1000 }, 1500, 2000), false);
  assert.equal(botFactsAreStale({ collectedAt: 1000 }, 4000, 2000), true);
  assert.equal(botFactsAreStale({}, 4000, 2000), true);
});

test('a pending seize offer makes the bot occupy and leave a garrison', async () => {
  const room = { id: 'bot-seize-step', origin: '', state: createRoomState() };
  rooms.set(room.id, room);
  const previous = {
    wsHandlers: api.wsHandlers,
    cfg: api.cfg,
    roomMap: api.roomMap,
    marchStatePayload: api.marchStatePayload,
    visibleResourceFacts: api.visibleResourceFacts,
    visibleAmbushRows: api.visibleAmbushRows,
    relationsPayload: api.relationsPayload,
    vassalCostsFor: api.vassalCostsFor,
    relationProfile: api.relationProfile,
    seizeGarrisonRows: api.seizeGarrisonRows,
  };
  const seen = [];
  api.wsHandlers = {
    'vassal-choice'(player, msg) {
      seen.push({ uid: player.uid, offerId: msg.offerId, action: msg.action, garrisons: msg.garrisons });
      send(player.ws, { t: 'vassal-result', ok: true, action: 'seize' });
    },
  };
  api.cfg = () => ({ troopFoodPerDay: 1, recruitPrice: 10, recruitPayKind: 'money', buildingLimit: 8, maxConcurrentBuilds: 3 });
  api.roomMap = () => ({
    id: 'm1', width: 4, height: 4, grid: [],
    cities: [{ id: 'c0', name: '主城', x: 1, y: 1, level: 1 }],
  });
  api.marchStatePayload = () => ({ marches: [], battles: [], bridges: [], fortresses: [], estates: [], serverNow: 1 });
  api.visibleResourceFacts = () => ({
    day: 2,
    players: [],
    self: {
      id: 'B2',
      factionRootId: 'B2',
      resources: { money: 200, food: 400, troops: 40, honor: 1 },
      cities: [{ id: 'c0', isMain: true, x: 1, y: 1, buildingCount: 0, resources: { money: 200, food: 400, troops: 40, infantry: 40, archer: 0, cavalry: 0 } }],
    },
  });
  api.visibleAmbushRows = () => [];
  api.relationsPayload = () => [];
  api.vassalCostsFor = () => null;
  api.relationProfile = (uid) => ({ id: `U${uid}`, name: `玩家${uid}` });
  api.seizeGarrisonRows = () => [{ marchId: 'M1', troops: 18 }, { marchId: 'M2', troops: 4 }];
  try {
    inRoom(room, () => {
      room.state.phase = 'playing';
      room.state.players.set(-2, {
        uid: -2, id: 'B2', role: 'player', bot: true, name: '机器人1', ws: null,
        windowStart: 0, windowCount: 0, botBrain: 'scheme',
        botScheme: { id: 'hold', root: { id: 'root', type: 'action', command: null } },
        botMind: { day: 0, actions: 0, rejected: {}, branches: {} },
      });
      room.state.vassalOffers.set('V-1', {
        id: 'V-1', attackerUid: -2, cityId: 'c9', expiresAt: Date.now() + 30_000,
        canVassal: false, neutral: true, resolved: false,
      });
      api.refreshMatchBotFacts();
      assert.equal(seen.length, 1);
      assert.equal(seen[0].offerId, 'V-1');
      assert.equal(seen[0].action, 'seize');
      assert.deepEqual(seen[0].garrisons, [{ marchId: 'M1', troops: 10 }, { marchId: 'M2', troops: 0 }]);
    });
  } finally {
    rooms.delete(room.id);
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete api[key];
      else api[key] = value;
    }
  }
});

test('main city break issues vassal or raid instead of seize', () => {
  const room = { id: 'bot-command-break', origin: '', state: createRoomState() };
  rooms.set(room.id, room);
  const previous = {
    wsHandlers: api.wsHandlers,
    cfg: api.cfg,
    roomMap: api.roomMap,
    marchStatePayload: api.marchStatePayload,
    visibleResourceFacts: api.visibleResourceFacts,
    visibleAmbushRows: api.visibleAmbushRows,
    relationsPayload: api.relationsPayload,
    vassalCostsFor: api.vassalCostsFor,
    relationProfile: api.relationProfile,
    seizeGarrisonRows: api.seizeGarrisonRows,
    lootNpcsAt: api.lootNpcsAt,
    publicLootNpcs: api.publicLootNpcs,
    raidHonorCost: api.raidHonorCost,
    clampVassalTax: api.clampVassalTax,
  };
  const seen = [];
  api.wsHandlers = {
    'vassal-choice'(player, msg) {
      seen.push({ action: msg.action, offerId: msg.offerId, taxMoneyRate: msg.taxMoneyRate, npcActions: msg.npcActions });
      send(player.ws, { t: 'vassal-result', ok: true, action: msg.action });
    },
  };
  api.cfg = () => ({ troopFoodPerDay: 1, recruitPrice: 10, recruitPayKind: 'money', buildingLimit: 8, maxConcurrentBuilds: 3, victoryMode: 'honor' });
  api.roomMap = () => ({
    id: 'm1', width: 4, height: 4, grid: [],
    cities: [{ id: 'c0', name: '主城', x: 1, y: 1, level: 1 }, { id: 'c9', name: '辽宁', x: 2, y: 1, level: 1 }],
  });
  api.marchStatePayload = () => ({ marches: [], battles: [], bridges: [], fortresses: [], estates: [], serverNow: 1 });
  api.visibleResourceFacts = () => ({
    day: 2,
    players: [{ id: 'P9', cities: [{ id: 'c9' }] }],
    self: {
      id: 'B2',
      factionRootId: 'B2',
      resources: { money: 200, food: 400, troops: 12, honor: 1 },
      cities: [{ id: 'c0', isMain: true, x: 1, y: 1, buildingCount: 0, resources: { money: 200, food: 400, troops: 12, infantry: 12, archer: 0, cavalry: 0 } }],
    },
  });
  api.visibleAmbushRows = () => [];
  api.relationsPayload = () => [];
  api.vassalCostsFor = () => null;
  api.relationProfile = (uid) => ({ id: uid === 9 ? 'P9' : `U${uid}`, name: `玩家${uid}` });
  api.seizeGarrisonRows = () => [];
  api.lootNpcsAt = () => [];
  api.publicLootNpcs = (rows) => rows;
  api.raidHonorCost = () => 10;
  api.clampVassalTax = (value) => value;
  try {
    inRoom(room, () => {
      room.state.phase = 'playing';
      room.state.players.set(-2, {
        uid: -2, id: 'B2', role: 'player', bot: true, name: '机器人1', ws: null,
        windowStart: 0, windowCount: 0, botStyle: 'aggressive',
        botMind: { day: 0, actions: 0, rejected: {}, branches: {}, memory: {} },
      });
      room.state.vassalOffers.set('V-9', {
        id: 'V-9', attackerUid: -2, defenderUid: 9, defenderId: 'P9', defenderName: '守方',
        cityId: 'c9', cityName: '辽宁', expiresAt: Date.now() + 30_000,
        canVassal: true, neutral: false, resolved: false,
      });
      api.refreshMatchBotFacts();
      assert.equal(seen.length, 1);
      assert.equal(seen[0].offerId, 'V-9');
      assert.equal(seen[0].action, 'vassal');
    });
  } finally {
    rooms.delete(room.id);
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete api[key];
      else api[key] = value;
    }
  }
});

test('resource refresh occupies a city but daily tick issues the next command', async () => {
  const room = { id: 'bot-daily-tick', origin: '', state: createRoomState() };
  rooms.set(room.id, room);
  const previous = {
    wsHandlers: api.wsHandlers,
    cfg: api.cfg,
    roomMap: api.roomMap,
    marchStatePayload: api.marchStatePayload,
    visibleResourceFacts: api.visibleResourceFacts,
    visibleAmbushRows: api.visibleAmbushRows,
    relationsPayload: api.relationsPayload,
    vassalCostsFor: api.vassalCostsFor,
    relationProfile: api.relationProfile,
    seizeGarrisonRows: api.seizeGarrisonRows,
  };
  const seen = [];
  api.wsHandlers = {
    'recruit-troops'(player, msg) {
      seen.push({ command: 'recruit-troops', qty: msg.qty });
      send(player.ws, { t: 'recruit-result', ok: true, cityId: msg.cityId, qty: msg.qty });
    },
    'vassal-choice'(player, msg) {
      seen.push({ command: 'vassal-choice', offerId: msg.offerId });
      send(player.ws, { t: 'vassal-result', ok: true, action: 'seize' });
    },
  };
  api.cfg = () => ({ troopFoodPerDay: 1, recruitPrice: 10, recruitPayKind: 'money', buildingLimit: 8, maxConcurrentBuilds: 3 });
  api.roomMap = () => ({
    id: 'm1', width: 4, height: 4, grid: [],
    cities: [{ id: 'c0', name: '主城', x: 1, y: 1, level: 1 }],
  });
  api.marchStatePayload = () => ({ marches: [], battles: [], bridges: [], fortresses: [], estates: [], serverNow: 1 });
  api.visibleResourceFacts = () => ({
    day: 2,
    players: [],
    self: {
      id: 'B2',
      factionRootId: 'B2',
      resources: { money: 200, food: 400, troops: 12, honor: 1 },
      cities: [{ id: 'c0', isMain: true, x: 1, y: 1, buildingCount: 0, resources: { money: 200, food: 400, troops: 12, infantry: 12, archer: 0, cavalry: 0 } }],
    },
  });
  api.visibleAmbushRows = () => [];
  api.relationsPayload = () => [];
  api.vassalCostsFor = () => null;
  api.relationProfile = (uid) => ({ id: `U${uid}`, name: `玩家${uid}` });
  api.seizeGarrisonRows = () => [{ marchId: 'M1', troops: 18 }];
  try {
    inRoom(room, () => {
      room.state.phase = 'playing';
      room.state.players.set(-2, {
        uid: -2, id: 'B2', role: 'player', bot: true, name: '机器人1', ws: null,
        windowStart: 0, windowCount: 0, botBrain: 'scheme',
        botScheme: defaultBotScheme(),
        botMind: { day: 0, actions: 0, rejected: {}, branches: {} },
      });
      room.state.vassalOffers.set('V-1', {
        id: 'V-1', attackerUid: -2, cityId: 'c9', expiresAt: Date.now() + 30_000,
        canVassal: false, neutral: true, resolved: false,
      });
      api.refreshMatchBotFacts();
      assert.equal(seen.some((row) => row.command === 'vassal-choice'), true);
      assert.equal(seen.filter((row) => row.command === 'recruit-troops').length, 1);
      api.refreshMatchBotFacts();
      assert.equal(seen.filter((row) => row.command === 'recruit-troops').length, 1);
      room.state.players.get(-2).botFacts.resources.day = 3;
      api.visibleResourceFacts = () => ({
        day: 3,
        players: [],
        self: {
          id: 'B2',
          factionRootId: 'B2',
          resources: { money: 200, food: 400, troops: 12, honor: 1 },
          cities: [{ id: 'c0', isMain: true, x: 1, y: 1, buildingCount: 0, resources: { money: 200, food: 400, troops: 12, infantry: 12, archer: 0, cavalry: 0 } }],
        },
      });
      api.tickMatchBotsDaily();
      assert.equal(seen.filter((row) => row.command === 'recruit-troops').length, 2);
    });
  } finally {
    rooms.delete(room.id);
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete api[key];
      else api[key] = value;
    }
  }
});

test('daily think cancels a long infantry job after barracks unlock other units', async () => {
  const room = { id: 'bot-recruit-switch', origin: '', state: createRoomState() };
  rooms.set(room.id, room);
  const previous = {
    wsHandlers: api.wsHandlers,
    cfg: api.cfg,
    roomMap: api.roomMap,
    marchStatePayload: api.marchStatePayload,
    visibleResourceFacts: api.visibleResourceFacts,
    visibleAmbushRows: api.visibleAmbushRows,
    relationsPayload: api.relationsPayload,
    vassalCostsFor: api.vassalCostsFor,
    relationProfile: api.relationProfile,
    seizeGarrisonRows: api.seizeGarrisonRows,
  };
  const seen = [];
  api.wsHandlers = {
    'cancel-recruit'(player, msg) {
      seen.push({ command: 'cancel-recruit', cityId: msg.cityId, unitType: msg.unitType });
      send(player.ws, { t: 'recruit-result', ok: true, cityId: msg.cityId });
    },
  };
  api.cfg = () => ({ troopFoodPerDay: 1, recruitPrice: 10, recruitPayKind: 'money', buildingLimit: 8, maxConcurrentBuilds: 3 });
  api.roomMap = () => ({
    id: 'm1', width: 4, height: 4, grid: [],
    cities: [{ id: 'c0', name: '主城', x: 1, y: 1, level: 1 }],
  });
  api.marchStatePayload = () => ({ marches: [], battles: [], bridges: [], fortresses: [], estates: [], serverNow: 1 });
  api.visibleResourceFacts = () => ({
    day: 6,
    players: [],
    self: {
      id: 'B2',
      factionRootId: 'B2',
      resources: { money: 200, food: 400, troops: 40, honor: 1 },
      cities: [{
        id: 'c0', isMain: true, x: 1, y: 1, buildingCount: 3,
        resources: { money: 200, food: 400, troops: 40, infantry: 40, archer: 0, cavalry: 0 },
        recruit: { unitType: 'infantry' },
      }],
      buildings: {
        completed: [
          { id: 'barracks', cityId: 'c0' },
          { id: 'archerBarracks', cityId: 'c0' },
          { id: 'cavalryBarracks', cityId: 'c0' },
        ],
        pending: [],
      },
    },
  });
  api.visibleAmbushRows = () => [];
  api.relationsPayload = () => [];
  api.vassalCostsFor = () => null;
  api.relationProfile = (uid) => ({ id: `U${uid}`, name: `玩家${uid}` });
  api.seizeGarrisonRows = () => [];
  try {
    inRoom(room, () => {
      room.state.phase = 'playing';
      room.state.players.set(-2, {
        uid: -2, id: 'B2', role: 'player', bot: true, name: '机器人1', ws: null,
        windowStart: 0, windowCount: 0, botBrain: 'scheme',
        botScheme: defaultBotScheme(),
        botMind: { day: 5, actions: 0, thoughtDay: 5, rejected: {}, branches: {} },
      });
      api.tickMatchBotsDaily();
      assert.equal(seen.some((row) => row.command === 'cancel-recruit' && row.unitType === 'infantry'), true);
    });
  } finally {
    rooms.delete(room.id);
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete api[key];
      else api[key] = value;
    }
  }
});

test('a weights bot thinks with runBotWeights', async () => {
  const { thinkBot } = await import('./features/bots.js');
  const player = {
    id: 'B1',
    botBrain: 'weights',
    botWeightConfig: { daily: { maxActions: 3 } },
    botScheme: { id: 'default', root: { id: 'root', type: 'action', command: null } },
    botFacts: {
      rules: { troopFoodPerDay: 1, recruitPrice: 10, recruitPayKind: 'money', buildingLimit: 8, maxConcurrentBuilds: 3, buildings: [] },
      victory: { roomMode: 'hegemony', victoryMode: 'city' },
      resources: {
        day: 1,
        self: {
          id: 'B1',
          factionRootId: 'B1',
          resources: { money: 200, food: 400, troops: 12, honor: 1 },
          cities: [{ id: 'c0', isMain: true, x: 1, y: 1, buildingCount: 0, resources: { money: 200, food: 400, troops: 12, infantry: 12, archer: 0, cavalry: 0 } }],
        },
        players: [],
        neutralCities: [{ cityId: 'c2', troops: 6, infantry: 6 }],
      },
      marches: [],
      seizeOffers: [],
    },
    botMap: {
      cities: [
        { id: 'c0', x: 1, y: 1, level: 1, factionRootId: 'B1', ownerId: 'B1', attackable: false, neighborIds: ['c2'] },
        { id: 'c2', x: 2, y: 1, level: 1, factionRootId: '', ownerId: '', attackable: true, neighborIds: ['c0'] },
      ],
    },
    botMind: { day: 0, actions: 0, goal: '', rejected: {} },
  };
  const result = thinkBot(player);
  assert.equal(result.issues.some((issue) => issue.command === 'attack'), true);
});

test('released held attack logs recall-march in the think row', () => {
  const room = { id: 'bot-release-log', origin: '', state: createRoomState() };
  rooms.set(room.id, room);
  room.state.roundStartedAt = 2_000;
  room.state.round = 1;
  const previous = {
    wsHandlers: api.wsHandlers,
    cfg: api.cfg,
    roomMap: api.roomMap,
    marchStatePayload: api.marchStatePayload,
    visibleResourceFacts: api.visibleResourceFacts,
    visibleAmbushRows: api.visibleAmbushRows,
    relationsPayload: api.relationsPayload,
    vassalCostsFor: api.vassalCostsFor,
    relationProfile: api.relationProfile,
    seizeGarrisonRows: api.seizeGarrisonRows,
  };
  const seen = [];
  api.wsHandlers = {
    'recall-march'(player, msg) {
      seen.push({ command: 'recall-march', id: msg.id });
      send(player.ws, { t: 'march-recalled', ok: true, id: msg.id });
    },
  };
  api.cfg = () => ({ troopFoodPerDay: 1, recruitPrice: 10, recruitPayKind: 'money', buildingLimit: 8, maxConcurrentBuilds: 3 });
  api.roomMap = () => ({
    id: 'm1',
    name: '15城',
    width: 4,
    height: 4,
    grid: [],
    cities: [
      { id: 'c0', name: '主城', x: 1, y: 1, level: 1, neighborIds: ['c2'] },
      { id: 'c2', name: '邻城', x: 2, y: 1, level: 2, neighborIds: ['c0'] },
    ],
  });
  api.marchStatePayload = () => ({
    marches: [{ id: 'M1', uid: -2, isOwn: true, status: 'garrison', targetCityId: 'c2', troops: 8, decoyTroops: 0 }],
    battles: [],
    bridges: [],
    fortresses: [],
    estates: [],
    serverNow: 1,
  });
  api.visibleResourceFacts = () => ({
    day: 4,
    players: [{ id: 'B2', factionRootId: 'B2', resources: { money: 200, food: 400, troops: 40, honor: 1 }, cities: [{ id: 'c0' }, { id: 'c2' }] }],
    self: {
      id: 'B2',
      factionRootId: 'B2',
      resources: { money: 200, food: 400, troops: 40, honor: 1 },
      cities: [
        { id: 'c0', isMain: true, x: 1, y: 1, buildingCount: 0, resources: { money: 200, food: 400, troops: 40, infantry: 40, archer: 0, cavalry: 0 } },
        { id: 'c2', isMain: false, x: 2, y: 1, buildingCount: 0, resources: { money: 10, food: 10, troops: 1, infantry: 1, archer: 0, cavalry: 0 } },
      ],
    },
  });
  api.visibleAmbushRows = () => [];
  api.relationsPayload = () => [];
  api.vassalCostsFor = () => null;
  api.relationProfile = (uid) => ({ id: `U${uid}`, name: `玩家${uid}` });
  api.seizeGarrisonRows = () => [];
  try {
    inRoom(room, () => {
      room.state.phase = 'playing';
      room.state.players.set(-2, {
        uid: -2, id: 'B2', role: 'player', bot: true, name: '机器人1', ws: null,
        windowStart: 0, windowCount: 0, botBrain: 'scheme',
        botScheme: defaultBotScheme(),
        botMind: {
          day: 3,
          actions: 0,
          thoughtDay: 3,
          rejected: {},
          branches: {
            victory: {
              command: 'attack',
              args: { cityId: 'c2' },
              while: { op: 'eq', fact: 'query.highestCitiesLeft', value: 1 },
            },
          },
        },
      });
      api.tickMatchBotsDaily();
      assert.equal(seen.some((row) => row.command === 'recall-march' && row.id === 'M1'), true);
      const files = fs.readdirSync(botLogDir(dataDir)).filter((name) => name.startsWith('bot-release-log-'));
      assert.equal(files.length, 1);
      const rows = readBotLogLines(path.join(botLogDir(dataDir), files[0]));
      const think = rows.find((row) => row.t === 'think');
      assert.equal(!!think, true);
      assert.equal(think.issues.some((issue) => issue.command === 'recall-march' && issue.args.id === 'M1'), true);
    });
  } finally {
    rooms.delete(room.id);
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete api[key];
      else api[key] = value;
    }
  }
});
