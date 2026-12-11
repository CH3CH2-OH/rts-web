import test from 'node:test';
import assert from 'node:assert/strict';
import { createReplaySession } from './replaySession.js';

const world = {
  day: 1,
  cities: [{ id: 'a', ownerUid: 1, level: 1 }],
  marches: [],
  battles: [],
  resources: [{ uid: 1, money: 1, food: 1, troops: 1, honor: 1 }, { uid: 2, money: 3, food: 3, troops: 3, honor: 3 }],
};

test('没有接收人就不记', () => {
  const session = createReplaySession({
    roomId: 'room-1', roomName: '试炼', startedAt: 50,
    players: [{ uid: 1, name: '甲' }], recipientUids: [], map: { cities: [] },
  });
  assert.equal(session.recording, false);
  session.sample(world, 50);
  session.finish();
  assert.equal(session.claim(1), null);
});

test('只有接收人能领取全体玩家的局面', () => {
  const session = createReplaySession({
    roomId: 'room-1', roomName: '试炼', startedAt: 50,
    players: [{ uid: 1, name: '甲' }, { uid: 2, name: '乙' }],
    recipientUids: [1],
    map: { cities: [{ id: 'a', name: '城', x: 1, y: 2 }] },
  });
  session.sample(world, 50);
  session.action({ uid: 1, text: '出兵 10', x: 1, y: 2, at: 80 });
  session.finish();
  assert.equal(session.claim(2), null);
  const file = session.claim(1);
  assert.equal(file.v, 1);
  assert.equal(file.matchId, 'room-1-50');
  assert.equal(file.frames[0].full, true);
  assert.equal(file.actions[0].text, '出兵 10');
  assert.equal(file.resourcesHidden, undefined);
  session.drop();
  assert.equal(session.claim(1), null);
});

test('主动退出的接收人不再领取这场回放，留下的人记到结束', () => {
  const session = createReplaySession({
    roomId: 'room-1', roomName: '试炼', startedAt: 50,
    players: [{ uid: 1, name: '甲' }, { uid: 2, name: '乙' }],
    recipientUids: [1, 2],
    map: { cities: [] },
  });
  session.sample(world, 50);
  session.action({ uid: 1, text: '退出前出兵', at: 80 });
  assert.equal(session.cut(1), true);
  assert.equal(session.recording, true);
  session.sample({ ...world, day: 2 }, 200);
  session.action({ uid: 2, text: '退出后出兵', at: 220 });
  const stayed = session.finish();
  assert.equal(session.claim(1), null);
  assert.equal(stayed.actions.length, 2);
  assert.equal(session.claim(2).actions.length, 2);
});
