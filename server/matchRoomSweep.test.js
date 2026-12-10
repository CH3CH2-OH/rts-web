import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rts-match-sweep-'));
process.env.RTS_DATA_DIR = dataDir;

function rankedRoom(id, phase) {
  return {
    id,
    name: id,
    code: '23320',
    state: null,
    origin: 'ranked',
    playerCreated: false,
    systemHosted: true,
    mode: 'hegemony',
    listed: false,
    matchRoster: [{ uid: 68, seat: 1 }, { uid: 57, seat: 2 }],
    matchParties: [],
    offlineSince: new Map(),
    offlineQuitTimers: new Map(),
    phase,
  };
}

test('重启清扫会取消未开局的排位房，并保留进行中的对局', async () => {
  const db = await import('./db/index.js');
  assert.equal(path.resolve(db.DATA_DIR), path.resolve(dataDir));
  await import('./features/people.js');
  await import('./features/rooms.js');
  const { api, rooms, inRoom, createRoomState } = await import('./runtime.js');
  api.stopGameClock = () => {};
  api.clearCityAssignments = () => {};

  const lobby = rankedRoom('room-57', 'lobby');
  lobby.state = createRoomState();
  lobby.state.phase = 'lobby';
  const playing = rankedRoom('room-58', 'playing');
  playing.state = createRoomState();
  playing.state.phase = 'playing';
  playing.state.roundPlayers.add(68);
  const admin = {
    id: 'room-9',
    name: '后台房',
    code: '10001',
    state: createRoomState(),
    origin: '',
    playerCreated: false,
    systemHosted: false,
    mode: 'endless',
    listed: true,
    offlineSince: new Map(),
    offlineQuitTimers: new Map(),
  };
  admin.state.phase = 'lobby';
  rooms.set(lobby.id, lobby);
  rooms.set(playing.id, playing);
  rooms.set(admin.id, admin);

  try {
    inRoom(lobby, () => api.sweepOfflinePlayers());
    inRoom(playing, () => api.sweepOfflinePlayers());
    inRoom(admin, () => api.sweepOfflinePlayers());
    assert.equal(rooms.has('room-57'), false);
    assert.equal(rooms.has('room-58'), true);
    assert.equal(rooms.has('room-9'), true);
    assert.equal(playing.state.phase, 'playing');
  } finally {
    for (const room of rooms.values()) {
      if (!room.offlineQuitTimers) continue;
      for (const timer of room.offlineQuitTimers.values()) clearTimeout(timer);
      room.offlineQuitTimers.clear();
    }
    rooms.clear();
  }
});
