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

test('混战召回打光的第三方不会把进程打崩，其余各方继续', () => {
  const roomState = createRoomState();
  roomState.phase = 'playing';
  const room = { id: 'room-recall-party', state: roomState };
  const now = Date.now();
  const player = {
    uid: 3,
    id: 'p3',
    name: '第三方',
    ws: { readyState: 1, send() {} },
  };
  const march = {
    id: 'M-party',
    uid: 3,
    playerId: 'p3',
    playerName: '第三方',
    role: 'attack',
    status: 'fighting',
    troops: 4,
    initialTroops: 4,
    home: { x: 0, y: 0 },
    from: { x: 1, y: 0 },
    path: [{ x: 1, y: 0 }, { x: 0, y: 0 }],
    trail: [],
    target: { x: 2, y: 0 },
    speedMs: 1000,
    stepMs: [1000],
    startAt: now,
    arriveAt: now,
    recallUsed: false,
    battleId: 'B-1',
  };
  const other = {
    id: 'M-other',
    uid: 4,
    playerId: 'p4',
    playerName: '另一方',
    status: 'fighting',
    troops: 5,
    initialTroops: 5,
    battleId: 'B-1',
  };
  const battle = {
    id: 'B-1',
    field: true,
    target: { x: 2, y: 0 },
    attacker: { uid: 1, id: 'p1', name: '攻' },
    defender: { uid: 2, id: 'p2', name: '守' },
    attackerMarchId: 'M-atk',
    defenderMarchId: 'M-def',
    attackerTroops: 6,
    defenderTroops: 6,
    initialAttacker: 6,
    initialDefender: 6,
    attackerArmies: [{ marchId: 'M-atk', initial: 6, unitType: 'infantry', joinedAt: 0 }],
    defenderArmies: [{ marchId: 'M-def', initial: 6, unitType: 'infantry', joinedAt: 0 }],
    attackerCursor: 0,
    defenderCursor: 0,
    startedAt: now,
    lossIntervalMs: 4000,
    supportMarchIds: [],
    attackerSupportMarchIds: [],
    parties: [
      { id: 'S-party', uid: 3, playerId: 'p3', name: '第三方', initial: 4, troops: 4, marchIds: ['M-party'] },
      { id: 'S-other', uid: 4, playerId: 'p4', name: '另一方', initial: 5, troops: 5, marchIds: ['M-other'] },
    ],
  };
  const stubs = {
    roomMap: api.roomMap,
    cfg: api.cfg,
    roundPlayerList: api.roundPlayerList,
    broadcastResources: api.broadcastResources,
    sendTo: api.sendTo,
  };
  api.roomMap = () => null;
  api.cfg = () => ({ marchMsPerTile: 1000, battleLossMs: 4000 });
  api.roundPlayerList = () => [player];
  api.broadcastResources = () => {};
  api.sendTo = () => {};
  try {
    inRoom(room, () => {
      roomState.players.set(player.uid, player);
      roomState.marches.set(march.id, march);
      roomState.marches.set(other.id, other);
      roomState.marches.set('M-atk', { id: 'M-atk', uid: 1, status: 'fighting', troops: 6, battleId: 'B-1' });
      roomState.marches.set('M-def', { id: 'M-def', uid: 2, status: 'fighting', troops: 6, battleId: 'B-1' });
      roomState.battles.set(battle.id, battle);
      api.recallMarch(player, march.id);
      assert.equal(march.status, 'returning');
      assert.equal(march.battleId, '');
      assert.equal(battle.parties.length, 1);
      assert.deepEqual(battle.parties[0].marchIds, ['M-other']);
      assert.equal(battle.parties[0].initial, 5);
      assert.equal(roomState.battles.has(battle.id), true);
    });
  } finally {
    for (const [name, value] of Object.entries(stubs)) {
      if (value === undefined) delete api[name];
      else api[name] = value;
    }
  }
});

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
