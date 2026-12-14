import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rts-idle-room-'));
process.env.RTS_DATA_DIR = dataDir;

test('对局超过15分钟没有任何玩家操作就结束房间', async () => {
  const db = await import('./db/index.js');
  assert.equal(path.resolve(db.DATA_DIR), path.resolve(dataDir));
  await import('./features/people.js');
  await import('./features/rooms.js');
  const { api, rooms, inRoom, createRoomState } = await import('./runtime.js');
  api.stopGameClock = () => {};
  api.stopMarchTimer = () => {};
  api.clearCityAssignments = () => {};

  const room = {
    id: 'room-10',
    name: '1234的房间',
    playerCreated: true,
    origin: '',
    offlineSince: new Map(),
    offlineQuitTimers: new Map(),
    state: createRoomState(),
  };
  room.state.phase = 'playing';
  rooms.set(room.id, room);
  inRoom(room, () => {
    room.lastPlayerActionAt = Date.now() - 16 * 60 * 1000;
    api.armIdleRoomEnd(room);
    assert.equal(rooms.has('room-10'), false);
  });
});

test('管理后台配置的无操作时间会改变解散时机', async () => {
  const db = await import('./db/index.js');
  const { api, rooms, inRoom, createRoomState } = await import('./runtime.js');
  assert.equal(db.getRoomIdleMinutes(), 15);
  db.saveRoomIdleMinutes(30);

  const room = {
    id: 'room-idle',
    name: '空闲房',
    playerCreated: true,
    origin: '',
    offlineSince: new Map(),
    offlineQuitTimers: new Map(),
    state: createRoomState(),
  };
  room.state.phase = 'playing';
  rooms.set(room.id, room);
  inRoom(room, () => {
    room.lastPlayerActionAt = Date.now() - 16 * 60 * 1000;
    api.armIdleRoomEnd(room);
    assert.equal(rooms.has('room-idle'), true);
    assert.equal(room.idleRoomTimer != null, true);
    clearTimeout(room.idleRoomTimer);
    room.idleRoomTimer = null;
    db.saveRoomIdleMinutes(10);
    api.rearmIdleRooms();
    assert.equal(rooms.has('room-idle'), false);
  });
});
