import test from 'node:test';
import assert from 'node:assert/strict';
import { api, createRoomState, gate } from './runtime.js';

api.tileCodeAt = (row, x) => String(row || '').slice(x * 2, x * 2 + 2);
api.tileIndexOfCode = (code) => {
  if (!code || code === '..' || code === '.') return -1;
  const n = parseInt(code, 16);
  return Number.isInteger(n) && n >= 0 && n < 256 ? n : -1;
};

const { marchPace, marchTiming, refreshMarchesThroughOwner } = await import('./features/marches.js').then(() => api);

function row(codes) {
  return codes.join('');
}

test('城内速度覆盖自己的主城副城和内阁成员的主城副城', () => {
  const previous = gate.fallbackState;
  const room = createRoomState();
  gate.fallbackState = room;
  const lord = { uid: 1, id: 'P-001', name: '领主' };
  const cabinet = { uid: 2, id: 'P-002', name: '内阁' };
  const vassal = { uid: 3, id: 'P-003', name: '附庸' };
  const map = {
    width: 8,
    height: 1,
    grid: [row(['00', '00', '01', '01', '02', '02', '03', '03'])],
    cities: [
      { id: 'main', x: 0, y: 0 },
      { id: 'sub', x: 2, y: 0 },
      { id: 'cabinet-main', x: 4, y: 0 },
      { id: 'vassal-main', x: 6, y: 0 },
    ],
  };
  room.cityOwners.set('main', lord.uid);
  room.cityOwners.set('sub', lord.uid);
  room.cityOwners.set('cabinet-main', cabinet.uid);
  room.cityOwners.set('vassal-main', vassal.uid);
  room.vassalInfo.set(cabinet.uid, { lordUid: lord.uid, cabinet: true });
  room.vassalInfo.set(vassal.uid, { lordUid: lord.uid, cabinet: false });
  const saved = {
    cfg: api.cfg,
    roundPlayerList: api.roundPlayerList,
    roomMap: api.roomMap,
    relationProfile: api.relationProfile,
  };
  api.cfg = () => ({ marchMsPerTile: 1000, marchInsideMsPerTile: 100 });
  api.roundPlayerList = () => [lord, cabinet, vassal];
  api.roomMap = () => map;
  api.relationProfile = () => null;
  try {
    const pace = marchPace(map, lord.uid, 'main', 'attack');
    const fastAt = (x) => pace.fast[x] === 1;
    assert.equal(fastAt(0), true);
    assert.equal(fastAt(1), true);
    assert.equal(fastAt(2), true);
    assert.equal(fastAt(3), true);
    assert.equal(fastAt(4), true);
    assert.equal(fastAt(5), true);
    assert.equal(fastAt(6), false);
    assert.equal(fastAt(7), false);

    const path = [0, 1, 2, 3, 4, 5, 6, 7].map((x) => ({ x, y: 0 }));
    const timing = marchTiming(path, lord.uid, 1000, 'main');
    assert.deepEqual(timing.stepMs, [100, 100, 100, 100, 100, 100, 1000]);

    const memberPace = marchPace(map, cabinet.uid, 'cabinet-main', 'attack');
    assert.equal(memberPace.fast[0], 1);
    assert.equal(memberPace.fast[2], 1);
    assert.equal(memberPace.fast[4], 1);
    assert.equal(memberPace.fast[6], 0);
    const memberTiming = marchTiming(path, cabinet.uid, 1000, 'cabinet-main');
    assert.deepEqual(memberTiming.stepMs, [100, 100, 100, 100, 100, 100, 1000]);
    const vassalPace = marchPace(map, vassal.uid, 'vassal-main', 'attack');
    assert.equal(vassalPace.fast[0], 0);
    assert.equal(vassalPace.fast[6], 1);
  } finally {
    gate.fallbackState = previous;
    api.cfg = saved.cfg;
    api.roundPlayerList = saved.roundPlayerList;
    api.roomMap = saved.roomMap;
    api.relationProfile = saved.relationProfile;
  }
});

function player(uid) {
  return {
    uid,
    id: `P-${uid}`,
    name: `玩家${uid}`,
    ws: { readyState: 1, send() {} },
  };
}

function installPaceRoom(map, owners) {
  const previous = gate.fallbackState;
  const room = createRoomState();
  gate.fallbackState = room;
  for (const [cityId, uid] of owners) room.cityOwners.set(cityId, uid);
  const saved = {
    cfg: api.cfg,
    roundPlayerList: api.roundPlayerList,
    roomMap: api.roomMap,
    relationProfile: api.relationProfile,
  };
  api.cfg = () => ({ marchMsPerTile: 1000, marchInsideMsPerTile: 100 });
  api.roundPlayerList = () => [player(1), player(2), player(9)];
  api.roomMap = () => map;
  api.relationProfile = () => null;
  return {
    room,
    restore() {
      gate.fallbackState = previous;
      api.cfg = saved.cfg;
      api.roundPlayerList = saved.roundPlayerList;
      api.roomMap = saved.roomMap;
      api.relationProfile = saved.relationProfile;
    },
  };
}

function liveMarch(id, uid, path, stepMs) {
  const now = Date.now();
  return {
    id,
    uid,
    name: '军',
    status: 'marching',
    role: 'attack',
    path,
    from: path[0],
    target: path[path.length - 1],
    trail: [],
    troops: 10,
    stepMs,
    speedMs: 1000,
    baseSpeedMs: 1000,
    startAt: now,
    arriveAt: now + stepMs.reduce((sum, ms) => sum + ms, 0),
  };
}

test('经过的城池拥有者成为内阁或叛乱后，立刻改写领主部队的速度和路线', () => {
  const map = {
    width: 4,
    height: 1,
    grid: [row(['..', '00', '00', '00'])],
    cities: [{ id: 'cab', x: 3, y: 0 }],
  };
  const env = installPaceRoom(map, [['cab', 2]]);
  const path = [0, 1, 2, 3].map((x) => ({ x, y: 0 }));
  const lordMarch = liveMarch('lord', 1, path, [1000, 1000, 1000]);
  const otherMarch = liveMarch('other', 9, path.map((cell) => ({ ...cell })), [1000, 1000, 1000]);
  env.room.marches.set(lordMarch.id, lordMarch);
  env.room.marches.set(otherMarch.id, otherMarch);
  try {
    env.room.vassalInfo.set(2, { lordUid: 1, cabinet: true });
    assert.equal(refreshMarchesThroughOwner(2, 1), true);
    assert.deepEqual(lordMarch.stepMs, [1000, 100, 100]);
    assert.deepEqual(lordMarch.path.map((cell) => cell.x), [0, 1, 2, 3]);
    assert.deepEqual(otherMarch.stepMs, [1000, 1000, 1000]);

    env.room.vassalInfo.delete(2);
    assert.equal(refreshMarchesThroughOwner(2, 1), true);
    assert.deepEqual(lordMarch.stepMs, [1000, 1000, 1000]);
  } finally {
    env.restore();
  }
});

test('内阁叛乱后，原本绕进城内的路线改走更快的城外路', () => {
  const map = {
    width: 4,
    height: 2,
    grid: [
      row(['00', '00', '00', '01']),
      row(['01', '01', '01', '01']),
    ],
    cities: [
      { id: 'cab', x: 0, y: 0 },
      { id: 'out', x: 3, y: 1 },
    ],
  };
  const env = installPaceRoom(map, [['cab', 2]]);
  const detour = [
    { x: 0, y: 1 },
    { x: 1, y: 0 },
    { x: 2, y: 0 },
    { x: 3, y: 0 },
    { x: 3, y: 1 },
  ];
  const march = liveMarch('lord', 1, detour, [1000, 100, 100, 1000]);
  env.room.marches.set(march.id, march);
  env.room.vassalInfo.set(2, { lordUid: 1, cabinet: false });
  try {
    assert.equal(refreshMarchesThroughOwner(2, 1), true);
    assert.deepEqual(march.path, [
      { x: 0, y: 1 },
      { x: 1, y: 1 },
      { x: 2, y: 1 },
      { x: 3, y: 1 },
    ]);
    assert.deepEqual(march.stepMs, [1000, 1000, 1000]);
  } finally {
    env.restore();
  }
});

test('内阁成员经过领主主城副城时用城内速度，失去内阁后立即改回', () => {
  const map = {
    width: 4,
    height: 1,
    grid: [row(['..', '00', '00', '00'])],
    cities: [{ id: 'lord', x: 3, y: 0 }],
  };
  const env = installPaceRoom(map, [['lord', 1]]);
  const path = [0, 1, 2, 3].map((x) => ({ x, y: 0 }));
  const march = liveMarch('member', 2, path, [1000, 1000, 1000]);
  env.room.marches.set(march.id, march);
  try {
    env.room.vassalInfo.set(2, { lordUid: 1, cabinet: false });
    assert.equal(refreshMarchesThroughOwner(2, 1), false);
    assert.deepEqual(march.stepMs, [1000, 1000, 1000]);

    env.room.vassalInfo.set(2, { lordUid: 1, cabinet: true });
    assert.equal(refreshMarchesThroughOwner(2, 1), true);
    assert.deepEqual(march.stepMs, [1000, 100, 100]);

    env.room.vassalInfo.delete(2);
    assert.equal(refreshMarchesThroughOwner(2, 1), true);
    assert.deepEqual(march.stepMs, [1000, 1000, 1000]);
  } finally {
    env.restore();
  }
});
