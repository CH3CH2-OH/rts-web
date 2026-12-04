import test from 'node:test';
import assert from 'node:assert/strict';
import { api, createRoomState, inRoom } from './runtime.js';

api.tileCodeAt = (row, x) => String(row || '').slice(x * 2, x * 2 + 2);
api.tileIndexOfCode = (code) => {
  if (!code || code === '..' || code === '.') return -1;
  const n = parseInt(code, 16);
  return Number.isInteger(n) && n >= 0 && n < 256 ? n : -1;
};

await import('./features/marches.js');

function row(codes) {
  return codes.join('');
}

test('行军中召回从当前格直接回到触发城，不先折回驻扎点', () => {
  const roomState = createRoomState();
  roomState.phase = 'playing';
  const room = { id: 'room-recall', state: roomState };
  const map = {
    width: 4,
    height: 2,
    grid: [
      row(['00', '00', '00', '00']),
      row(['..', '..', '..', '..']),
    ],
    cities: [{ id: 'main', name: '主城', x: 0, y: 0 }],
  };
  const player = {
    uid: 1,
    id: 'p1',
    name: '主',
    ws: { readyState: 1, send() {} },
  };
  const now = Date.now();
  const march = {
    id: 'M-1',
    uid: 1,
    playerId: 'p1',
    playerName: '主',
    role: 'attack',
    status: 'marching',
    troops: 4,
    initialTroops: 4,
    home: { x: 0, y: 0 },
    homeCityName: '主城',
    originCityId: 'main',
    from: { x: 1, y: 1 },
    path: [{ x: 1, y: 1 }, { x: 2, y: 0 }, { x: 3, y: 0 }],
    trail: [],
    target: { x: 3, y: 0 },
    speedMs: 1000,
    stepMs: [1000, 1000],
    startAt: now - 2000,
    arriveAt: now,
    recallUsed: false,
  };
  const stubs = {
    roomMap: api.roomMap,
    cfg: api.cfg,
    roundPlayerList: api.roundPlayerList,
    broadcastResources: api.broadcastResources,
    relationProfile: api.relationProfile,
  };
  api.roomMap = () => map;
  api.cfg = () => ({ marchMsPerTile: 1000, marchInsideMsPerTile: 100 });
  api.roundPlayerList = () => [player];
  api.broadcastResources = () => {};
  api.relationProfile = () => null;
  try {
    inRoom(room, () => {
      roomState.players.set(player.uid, player);
      roomState.cityOwners.set('main', player.uid);
      roomState.marches.set(march.id, march);
      api.recallMarch(player, march.id);
      assert.equal(march.status, 'returning');
      assert.ok(march.returnPath.length >= 2);
      assert.deepEqual(march.returnPath[0], { x: 3, y: 0 });
      assert.deepEqual(march.returnPath[march.returnPath.length - 1], { x: 0, y: 0 });
      assert.equal(march.returnPath.some((cell) => cell.x === 1 && cell.y === 1), false);
      assert.ok(march.arriveAt > now);
    });
  } finally {
    for (const [name, value] of Object.entries(stubs)) {
      if (value === undefined) delete api[name];
      else api[name] = value;
    }
  }
});
