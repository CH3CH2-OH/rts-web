import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rts-bot-offline-'));
process.env.RTS_DATA_DIR = dataDir;

function playingRoom(id) {
  return {
    id,
    name: id,
    code: '10002',
    state: null,
    origin: '',
    playerCreated: false,
    systemHosted: false,
    mode: 'hegemony',
    listed: true,
    offlineSince: new Map(),
    offlineQuitTimers: new Map(),
  };
}

function botPlayer(uid, name) {
  return {
    uid,
    id: `B${Math.abs(uid)}`,
    name,
    role: 'player',
    seat: Math.abs(uid) + 1,
    bot: true,
    ready: true,
    inGame: true,
    ws: null,
  };
}

test('重启清扫不会把对局里的机器人当成断线玩家', async () => {
  const db = await import('./db/index.js');
  assert.equal(path.resolve(db.DATA_DIR), path.resolve(dataDir));
  await import('./features/people.js');
  await import('./features/rooms.js');
  const { api, rooms, inRoom, createRoomState } = await import('./runtime.js');
  api.stopGameClock = () => {};
  api.clearCityAssignments = () => {};

  const room = playingRoom('room-bot-offline');
  room.state = createRoomState();
  room.state.phase = 'playing';
  room.state.roundPlayers.add(-1);
  room.state.roundPlayers.add(68);
  room.state.roundProfiles.set(-1, { uid: -1, id: 'B1', name: '机器人1', botBrain: 'scheme' });
  room.state.roundProfiles.set(68, { uid: 68, id: 'P68', name: '真人' });
  room.state.players.set(-1, botPlayer(-1, '机器人1'));
  rooms.set(room.id, room);

  try {
    inRoom(room, () => api.sweepOfflinePlayers());
    assert.equal(room.offlineSince.has(-1), false);
    assert.equal(room.offlineSince.has(68), true);
    assert.equal(room.state.roundLeft.has(-1), false);
    assert.equal(room.state.players.has(-1), true);
  } finally {
    for (const current of rooms.values()) {
      if (!current.offlineQuitTimers) continue;
      for (const timer of current.offlineQuitTimers.values()) clearTimeout(timer);
      current.offlineQuitTimers.clear();
    }
    rooms.clear();
  }
});

test('快照里已记下的机器人断线超时也不会被踢出本局', async () => {
  await import('./features/rooms.js');
  const { api, rooms, inRoom, createRoomState } = await import('./runtime.js');
  api.stopGameClock = () => {};
  api.clearCityAssignments = () => {};

  const room = playingRoom('room-bot-offline-expire');
  room.state = createRoomState();
  room.state.phase = 'playing';
  room.state.roundPlayers.add(-2);
  room.state.roundProfiles.set(-2, { uid: -2, id: 'B2', name: '机器人2', botBrain: 'scheme' });
  room.state.players.set(-2, botPlayer(-2, '机器人2'));
  room.offlineSince.set(-2, Date.now() - 11 * 60 * 1000);
  rooms.set(room.id, room);

  try {
    inRoom(room, () => api.sweepOfflinePlayers());
    assert.equal(room.state.roundLeft.has(-2), false);
    assert.equal(room.state.players.has(-2), true);
    assert.equal(rooms.has(room.id), true);
  } finally {
    for (const current of rooms.values()) {
      if (!current.offlineQuitTimers) continue;
      for (const timer of current.offlineQuitTimers.values()) clearTimeout(timer);
      current.offlineQuitTimers.clear();
    }
    rooms.clear();
  }
});
