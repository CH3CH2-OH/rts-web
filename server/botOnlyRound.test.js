import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  contestingHumanUids,
  factionRootsOf,
  isBotOnlyTestRoom,
  pickRandomItem,
} from './botOnlyRound.js';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rts-bot-only-round-'));
process.env.RTS_DATA_DIR = dataDir;

test('后台创建的房间算测试局，玩家自建房不算', () => {
  assert.equal(isBotOnlyTestRoom({ playerCreated: false, origin: '' }), true);
  assert.equal(isBotOnlyTestRoom({ playerCreated: true, origin: '' }), false);
  assert.equal(isBotOnlyTestRoom({ playerCreated: false, origin: 'match' }), false);
  assert.equal(isBotOnlyTestRoom({ playerCreated: false, origin: 'ranked' }), false);
  assert.equal(isBotOnlyTestRoom({ playerCreated: false, origin: 'tutorial' }), true);
});

test('断线未退出的真人仍算在本局，机器人和已退出的人不算', () => {
  const humans = contestingHumanUids({
    roundPlayers: [68, -1, -2, 70],
    roundLeft: new Set([70]),
    isBot: (uid) => Number(uid) < 0,
  });
  assert.deepEqual(humans, [68]);
});

test('同一势力只保留宗主，随机胜者从剩余势力里抽', () => {
  const roots = factionRootsOf([-1, -2, -3], (uid) => (uid === -3 ? -1 : ''));
  assert.deepEqual(roots, [-1, -2]);
  assert.equal(pickRandomItem(roots, () => 0), -1);
  assert.equal(pickRandomItem(roots, () => 0.99), -2);
});

function playingRoom(id, extra = {}) {
  return {
    id,
    name: id,
    code: '10011',
    state: null,
    origin: '',
    playerCreated: true,
    systemHosted: false,
    hostUid: 68,
    hostName: '真人',
    mode: 'hegemony',
    listed: true,
    offlineSince: new Map(),
    offlineQuitTimers: new Map(),
    ...extra,
  };
}

function seat(uid, name, extra = {}) {
  return {
    uid,
    id: uid < 0 ? `B${Math.abs(uid)}` : `P${uid}`,
    name,
    role: 'player',
    seat: uid < 0 ? Math.abs(uid) + 1 : 1,
    bot: uid < 0,
    ready: true,
    inGame: true,
    ws: uid < 0 ? null : { readyState: 1, send() {} },
    ...extra,
  };
}

async function loadRooms() {
  const db = await import('./db/index.js');
  assert.equal(path.resolve(db.DATA_DIR), path.resolve(dataDir));
  await import('./features/people.js');
  await import('./features/resources.js');
  await import('./features/cities.js');
  await import('./features/buildings.js');
  await import('./features/marches.js');
  await import('./features/factions.js');
  await import('./features/rooms.js');
  const runtime = await import('./runtime.js');
  runtime.api.stopGameClock = () => {};
  runtime.api.stopMarchTimer = () => {};
  runtime.api.clearCityAssignments = () => {};
  runtime.api.clearBuildTimers = () => {};
  if (typeof runtime.api.marchTileMs !== 'function') runtime.api.marchTileMs = () => 1000;
  if (typeof runtime.api.marchInsideMs !== 'function') runtime.api.marchInsideMs = () => 500;
  if (typeof runtime.api.battleLossMsOf !== 'function') runtime.api.battleLossMsOf = () => 2000;
  if (typeof runtime.api.defenseRules !== 'function') runtime.api.defenseRules = () => ({ levels: [] });
  if (typeof runtime.api.recruitBaseMs !== 'function') runtime.api.recruitBaseMs = () => 0;
  if (typeof runtime.api.transportBaseMs !== 'function') runtime.api.transportBaseMs = () => 0;
  if (typeof runtime.api.capitalMoveBaseMs !== 'function') runtime.api.capitalMoveBaseMs = () => 0;
  if (typeof runtime.api.broadcastResources !== 'function') runtime.api.broadcastResources = () => {};
  if (typeof runtime.api.broadcastRelations !== 'function') runtime.api.broadcastRelations = () => {};
  if (typeof runtime.api.marchRow !== 'function') runtime.api.marchRow = (row) => row;
  if (typeof runtime.api.battleRow !== 'function') runtime.api.battleRow = (row) => row;
  if (typeof runtime.api.vassalTaxRanges !== 'function') runtime.api.vassalTaxRanges = () => ({ money: { min: 0, max: 100 }, food: { min: 0, max: 100 } });
  if (typeof runtime.api.traitPointPercent !== 'function') runtime.api.traitPointPercent = () => 1;
  if (typeof runtime.api.publicShop !== 'function') runtime.api.publicShop = () => ({ open: false, products: [] });
  if (typeof runtime.api.enfeoffRewardOf !== 'function') runtime.api.enfeoffRewardOf = () => ({ money: 0, food: 0, troops: 0, premium: 0, honor: 0 });
  if (typeof runtime.api.premiumOfUid !== 'function') runtime.api.premiumOfUid = () => 0;
  return runtime;
}

function fillPlaying(room, humans, bots) {
  room.state.phase = 'playing';
  room.state.round = 1;
  for (const human of humans) {
    room.state.players.set(human.uid, human);
    room.state.roundPlayers.add(human.uid);
    room.state.roundProfiles.set(human.uid, {
      uid: human.uid,
      id: human.id,
      name: human.name,
      seat: human.seat,
    });
  }
  for (const bot of bots) {
    room.state.players.set(bot.uid, bot);
    room.state.roundPlayers.add(bot.uid);
    room.state.roundProfiles.set(bot.uid, {
      uid: bot.uid,
      id: bot.id,
      name: bot.name,
      seat: bot.seat,
      botBrain: 'scheme',
    });
  }
}

function clearRooms(rooms) {
  for (const room of rooms.values()) {
    if (room.state && room.state.resultTimer) clearTimeout(room.state.resultTimer);
    if (room.idleRoomTimer) clearTimeout(room.idleRoomTimer);
    if (!room.offlineQuitTimers) continue;
    for (const timer of room.offlineQuitTimers.values()) clearTimeout(timer);
    room.offlineQuitTimers.clear();
  }
  rooms.clear();
}

test('玩家房里真人真正退出后只剩机器人，立即结束并随机一方获胜', async () => {
  const { api, rooms, inRoom, createRoomState } = await loadRooms();
  const room = playingRoom('room-bot-only');
  room.state = createRoomState();
  const human = seat(68, '真人');
  fillPlaying(room, [human], [seat(-1, '机器人1'), seat(-2, '机器人2')]);
  rooms.set(room.id, room);
  try {
    inRoom(room, () => {
      api.leaveRound(human, '退出了本局');
      assert.equal(room.state.phase, 'result');
      assert.ok([-1, -2].includes(Number(room.state.roundResult && room.state.roundResult.winnerUid)));
    });
  } finally {
    clearRooms(rooms);
  }
});

test('真人只是断线、还在重连窗口内时，机器人局继续', async () => {
  const { api, rooms, inRoom, createRoomState } = await loadRooms();
  const room = playingRoom('room-bot-reconnect');
  room.state = createRoomState();
  const human = seat(68, '真人', { ws: null });
  fillPlaying(room, [human], [seat(-1, '机器人1'), seat(-2, '机器人2')]);
  rooms.set(room.id, room);
  try {
    inRoom(room, () => {
      api.sweepOfflinePlayers();
      assert.equal(room.state.phase, 'playing');
      assert.equal(room.state.roundLeft.has(68), false);
    });
  } finally {
    clearRooms(rooms);
  }
});

test('真人已退出、只剩机器人的玩家房，重启清扫时立即结束', async () => {
  const { api, rooms, inRoom, createRoomState } = await loadRooms();
  const room = playingRoom('room-bot-sweep', { systemHosted: true, hostUid: null, hostName: '系统', dissolveAfterRound: true });
  room.state = createRoomState();
  const human = seat(68, '真人', { ws: null });
  fillPlaying(room, [human], [seat(-1, '机器人1'), seat(-2, '机器人2')]);
  room.state.roundLeft.add(68);
  room.state.players.delete(68);
  rooms.set(room.id, room);
  try {
    inRoom(room, () => {
      api.sweepOfflinePlayers();
      assert.equal(room.state.phase, 'result');
      assert.ok([-1, -2].includes(Number(room.state.roundResult && room.state.roundResult.winnerUid)));
      assert.equal(room.systemHosted, true);
      assert.equal(room.dissolveAfterRound, true);
    });
  } finally {
    clearRooms(rooms);
  }
});

test('测试局即使只剩机器人也继续对局', async () => {
  const { api, rooms, inRoom, createRoomState } = await loadRooms();
  const room = playingRoom('room-bot-test', { playerCreated: false, hostUid: null, hostName: '' });
  room.state = createRoomState();
  const human = seat(68, '真人');
  fillPlaying(room, [human], [seat(-1, '机器人1'), seat(-2, '机器人2')]);
  rooms.set(room.id, room);
  try {
    inRoom(room, () => {
      api.leaveRound(human, '退出了本局');
      assert.equal(room.state.phase, 'playing');
    });
  } finally {
    clearRooms(rooms);
  }
});
