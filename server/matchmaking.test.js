import assert from 'node:assert/strict';
import test from 'node:test';
import { createMatchmaker } from './features/matchmaking.js';

function harness(options = {}) {
  let now = 10_000;
  const accounts = new Map([
    [1, { uid: 1, name: '队长', lordId: 7 }],
    [2, { uid: 2, name: '张三', lordId: 0 }],
    [3, { uid: 3, name: '李四', lordId: 8 }],
  ]);
  const rooms = new Set();
  const opened = [];
  const block = new Map();
  const maker = createMatchmaker({
    now: () => now,
    account: (uid) => accounts.get(uid) || null,
    inRoom: (uid) => rooms.has(uid),
    inviteBlock: (uid) => block.get(uid) || '',
    preset: () => ({ mode: 'hegemony', capacity: 12, levelOneCities: 12 }),
    queueNeed: () => options.need || 12,
    openRoom: (request) => {
      opened.push(request);
      return { roomId: 'room-9', roomName: '匹配10001', roomCode: '10001' };
    },
  });
  return { maker, accounts, rooms, opened, block, advance: (ms) => { now += ms; } };
}

test('队长可以踢出队员，队员不能踢人', () => {
  const { maker } = harness();
  maker.state(1, 'match');
  maker.state(2, 'match');
  maker.state(3, 'match');
  assert.equal(maker.invite(1, 2).ok, true);
  assert.equal(maker.answer(2, true).ok, true);
  assert.equal(maker.invite(1, 3).ok, true);
  assert.equal(maker.answer(3, true).ok, true);
  assert.deepEqual(maker.kick(2, 3), { ok: false, error: '只有队长可以踢出队员' });
  assert.equal(maker.kick(1, 2).ok, true);
  assert.deepEqual(maker.state(1, 'match').members.map((item) => item.uid), [1, 3]);
  const gone = maker.state(2, 'match');
  assert.equal(gone.error, '你已被移出队伍');
  assert.equal(gone.members.length, 0);
});

test('拒绝邀请会提示队长，并带上匹配或排位模式', () => {
  const { maker } = harness();
  maker.state(1, 'ranked', true);
  maker.state(2, 'match');
  assert.equal(maker.invite(1, 2).ok, true);
  assert.equal(maker.state(2, 'match').invite.mode, 'ranked');
  assert.equal(maker.answer(2, false).ok, true);
  const leader = maker.state(1, 'ranked');
  assert.equal(leader.toast, '张三拒绝了邀请');
  assert.deepEqual(leader.members.map((item) => item.uid), [1]);
  assert.equal(maker.state(2, 'match').invite, null);
  assert.equal(maker.state(1, 'ranked').toast, '');
});

test('本队没有选择主公不能准备', () => {
  const { maker, accounts } = harness();
  accounts.get(1).lordId = 0;
  maker.state(1, 'match', true);
  assert.deepEqual(maker.setReady(1, true), { ok: false, error: '选择主公后才能准备' });
  accounts.get(1).lordId = 7;
  assert.equal(maker.setReady(1, true).ok, true);
  const member = maker.state(1, 'match').members[0];
  assert.equal(member.lordPicked, true);
  assert.equal(member.ready, true);
  assert.equal(maker.lordLocked(1), true);
  assert.equal(maker.notePartyLord(1), false);
});

test('排位和匹配座位空着也可以准备', () => {
  const { maker, accounts } = harness();
  maker.state(1, 'ranked', true);
  assert.equal(maker.setReady(1, true).ok, true);
  assert.equal(maker.state(1, 'ranked').members[0].ready, true);
  assert.equal(maker.start(1).ok, true);
  assert.equal(maker.state(1, 'ranked').queued, true);
  assert.equal(maker.setReady(1, false).ok, true);
  accounts.get(2).lordId = 9;
  maker.state(2, 'match', true);
  maker.state(3, 'match');
  assert.equal(maker.invite(2, 3).ok, true);
  assert.equal(maker.answer(3, true).ok, true);
  assert.equal(maker.setReady(2, true).ok, true);
  assert.equal(maker.setReady(3, true).ok, true);
  const party = maker.state(2, 'match');
  assert.equal(party.members.length, 2);
  assert.equal(party.members.every((member) => member.ready), true);
});

test('匹配成功后组队里的准备不再挡住房间选主公', () => {
  const { maker } = harness({ need: 1 });
  maker.state(1, 'ranked', true);
  assert.equal(maker.setReady(1, true).ok, true);
  assert.equal(maker.lordLocked(1), true);
  assert.equal(maker.start(1).ok, true);
  assert.equal(maker.lordLocked(1), false);
});

test('邀请只占所点的座位，其他空座还能邀请', () => {
  const box = harness();
  box.accounts.set(4, { uid: 4, name: '王五', lordId: 1 });
  box.maker.state(1, 'ranked', true);
  box.maker.state(2, 'match');
  box.maker.state(3, 'match');
  box.maker.state(4, 'match');
  assert.equal(box.maker.invite(1, 2, 2).ok, true);
  assert.equal(box.maker.invite(1, 3, 3).ok, true);
  assert.equal(box.maker.invite(1, 4, 2).ok, true);
  const pending = box.maker.state(1, 'ranked').pending.map((row) => row.seat).sort((a, b) => a - b);
  assert.deepEqual(pending, [2, 2, 3]);
  assert.equal(box.maker.answer(2, true).ok, true);
  const seated = box.maker.state(1, 'ranked');
  assert.equal(seated.members.find((row) => row.uid === 2).seat, 2);
  assert.equal(box.maker.answer(4, true).ok, true);
  const moved = box.maker.state(1, 'ranked');
  assert.equal(moved.members.find((row) => row.uid === 4).seat, 1);
  assert.deepEqual(moved.pending.map((row) => row.seat), [3]);
});

test('排位组队还没选主公也能开始，主公进房后再选', () => {
  const { maker, accounts } = harness();
  accounts.get(1).name = '234';
  accounts.get(1).lordId = 0;
  maker.state(1, 'ranked', true);
  assert.equal(maker.start(1).ok, true);
  assert.equal(maker.state(1, 'ranked').queued, true);
});

test('排位和匹配组队都是 4 个座位，开房人数不改变队伍人数', () => {
  const box = harness({ need: 12 });
  for (let uid = 4; uid <= 8; uid += 1) {
    box.accounts.set(uid, { uid, name: `玩家${uid}`, lordId: 1 });
  }
  box.maker.state(1, 'ranked', true);
  for (let uid = 2; uid <= 5; uid += 1) box.maker.state(uid, 'ranked');
  for (let uid = 2; uid <= 4; uid += 1) {
    assert.equal(box.maker.invite(1, uid).ok, true);
    assert.equal(box.maker.answer(uid, true).ok, true);
  }
  assert.equal(box.maker.state(1, 'ranked').partyCap, 4);
  assert.equal(box.maker.state(1, 'ranked').queueNeed, 12);
  assert.equal(box.maker.state(1, 'ranked').members.length, 4);
  assert.deepEqual(box.maker.invite(1, 5), { ok: false, error: '队伍已满' });
  box.maker.state(7, 'match', true);
  for (let uid = 4; uid <= 6; uid += 1) {
    box.maker.leave(uid);
    box.maker.state(uid, 'match');
  }
  assert.equal(box.maker.invite(7, 4).ok, true);
  assert.equal(box.maker.answer(4, true).ok, true);
  assert.equal(box.maker.invite(7, 5).ok, true);
  assert.equal(box.maker.answer(5, true).ok, true);
  assert.equal(box.maker.invite(7, 6).ok, true);
  assert.equal(box.maker.answer(6, true).ok, true);
  assert.equal(box.maker.state(7, 'match').partyCap, 4);
  assert.deepEqual(box.maker.invite(7, 8), { ok: false, error: '队伍已满' });
});

test('15 秒没有大厅查询就取消整队匹配', () => {
  const { maker, accounts, advance } = harness();
  accounts.get(2).lordId = 9;
  maker.state(1, 'match');
  maker.state(2, 'match');
  maker.invite(1, 2);
  maker.answer(2, true);
  assert.equal(maker.start(1).ok, true);
  advance(16_000);
  const view = maker.state(1, 'match');
  assert.equal(view.queued, false);
  assert.equal(view.error, '有人离开，已取消匹配');
});

test('没凑满设定人数不创建房间，凑满后才开房', () => {
  const box = harness({ need: 2 });
  box.accounts.get(2).lordId = 1;
  box.maker.state(1, 'match');
  assert.equal(box.maker.start(1).ok, true);
  assert.equal(box.opened.length, 0);
  box.maker.state(2, 'match');
  assert.equal(box.maker.start(2).ok, true);
  assert.equal(box.opened.length, 1);
  assert.equal(box.opened[0].members.length, 2);
});

test('凑满 12 个单人后按入队顺序开房', () => {
  const box = harness();
  box.accounts.get(2).lordId = 1;
  for (let uid = 4; uid <= 12; uid += 1) {
    box.accounts.set(uid, { uid, name: `玩家${uid}`, lordId: 1 });
  }
  for (let uid = 1; uid <= 12; uid += 1) {
    box.maker.state(uid, 'match');
    assert.equal(box.maker.start(uid).ok, true);
  }
  assert.equal(box.opened.length, 1);
  assert.equal(box.opened[0].origin, 'match');
  assert.deepEqual(box.opened[0].members.map((item) => item.uid), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.equal(box.maker.state(1, 'match').found.roomId, 'room-9');
});

test('对局结束后原队伍还在，单人仍是单人队', () => {
  const box = harness();
  box.accounts.get(2).lordId = 1;
  for (let uid = 4; uid <= 12; uid += 1) {
    box.accounts.set(uid, { uid, name: `玩家${uid}`, lordId: 1 });
  }
  box.maker.state(1, 'match');
  box.maker.state(2, 'match');
  assert.equal(box.maker.invite(1, 2).ok, true);
  assert.equal(box.maker.answer(2, true).ok, true);
  assert.equal(box.maker.start(1).ok, true);
  for (let uid = 3; uid <= 12; uid += 1) {
    box.maker.state(uid, 'match');
    assert.equal(box.maker.start(uid).ok, true);
  }
  assert.equal(box.opened.length, 1);
  assert.deepEqual(box.opened[0].parties.map((party) => party.members.map((member) => member.uid)), [
    [1, 2], [3], [4], [5], [6], [7], [8], [9], [10], [11], [12],
  ]);
  box.maker.restore(box.opened[0].parties);
  const pair = box.maker.state(1, 'match');
  assert.equal(pair.queued, false);
  assert.equal(pair.parked, false);
  assert.equal(pair.found, null);
  assert.deepEqual(pair.members.map((item) => item.uid), [1, 2]);
  assert.deepEqual(box.maker.state(2, 'match').members.map((item) => item.uid), [1, 2]);
  const solo = box.maker.state(3, 'match');
  assert.equal(solo.queued, false);
  assert.deepEqual(solo.members.map((item) => item.uid), [3]);
});

test('中途退出的人离开原队伍，其余人仍回到原组队', () => {
  const box = harness({ need: 2 });
  box.accounts.get(2).lordId = 1;
  box.maker.state(1, 'match', true);
  box.maker.state(2, 'match');
  assert.equal(box.maker.invite(1, 2).ok, true);
  assert.equal(box.maker.answer(2, true).ok, true);
  assert.equal(box.maker.setReady(1, true).ok, true);
  assert.equal(box.maker.setReady(2, true).ok, true);
  assert.equal(box.maker.start(1).ok, true);
  assert.equal(box.maker.dropMember(2), true);
  box.maker.restore(box.opened[0].parties);
  const home = box.maker.state(1, 'match');
  assert.equal(home.parked, false);
  assert.equal(home.members[0].ready, false);
  assert.deepEqual(home.members.map((item) => item.uid), [1]);
  assert.equal(box.maker.state(2, 'match').members.length, 0);
});

test('排位大厅里的玩家可以被邀请', () => {
  const { maker } = harness();
  maker.state(1, 'ranked', true);
  maker.state(2, 'ranked', false);
  assert.equal(maker.candidates(1).some((item) => item.uid === 2), true);
  assert.equal(maker.invite(1, 2).ok, true);
  assert.equal(maker.answer(2, true).ok, true);
  assert.equal(maker.state(1, 'ranked').members.some((item) => item.uid === 2), true);
});

test('匹配中、已准备和对局中的人不能被邀请', () => {
  const box = harness();
  box.accounts.set(4, { uid: 4, name: '赵六', lordId: 3 });
  box.accounts.get(2).lordId = 8;
  box.maker.state(1, 'match', true);
  box.maker.state(2, 'match');
  box.maker.state(4, 'match', true);
  assert.equal(box.maker.invite(1, 2).ok, true);
  assert.equal(box.maker.answer(2, true).ok, true);
  assert.equal(box.maker.notePartyLord(2), true);
  assert.equal(box.maker.setReady(2, true).ok, true);
  assert.deepEqual(box.maker.invite(4, 2), { ok: false, error: '对方已经准备' });
  assert.equal(box.maker.setReady(2, false).ok, true);
  assert.deepEqual(box.maker.invite(4, 2), { ok: false, error: '对方已经在队伍里' });
  assert.equal(box.maker.start(1).ok, true);
  assert.deepEqual(box.maker.invite(4, 2), { ok: false, error: '对方正在匹配' });
  box.maker.cancel(1);
  box.block.set(3, '对方正在游戏中');
  box.maker.state(3, 'match');
  assert.deepEqual(box.maker.invite(4, 3), { ok: false, error: '对方正在游戏中' });
  assert.equal(box.maker.candidates(4).some((item) => item.uid === 3), false);
  box.accounts.set(5, { uid: 5, name: '钱七', lordId: 2 });
  box.maker.state(5, 'match');
  assert.equal(box.maker.invite(4, 5).ok, true);
  assert.equal(box.maker.answer(5, false, '对方正在加载').ok, true);
  assert.equal(box.maker.state(4, 'match').toast, '对方正在加载');
});

test('多名玩家可以同时邀请同一个人，超时未选择会结束邀请', () => {
  const box = harness();
  box.accounts.set(4, { uid: 4, name: '王五', lordId: 1 });
  box.maker.state(1, 'match', true);
  box.maker.state(4, 'match', true);
  box.maker.state(2, 'match');
  assert.equal(box.maker.invite(1, 2).ok, true);
  box.advance(1000);
  assert.equal(box.maker.invite(4, 2).ok, true);
  const pending = box.maker.state(2, 'match');
  assert.deepEqual(pending.invites.map((item) => item.fromUid), [1, 4]);
  assert.equal(pending.invite.fromUid, 4);
  assert.equal(box.maker.answer(2, false, '', pending.invites[1].id).ok, true);
  assert.equal(box.maker.state(4, 'match').toast, '张三拒绝了邀请');
  assert.deepEqual(box.maker.state(2, 'match').invites.map((item) => item.fromUid), [1]);
  box.advance(30000);
  assert.equal(box.maker.state(2, 'match').invites.length, 0);
  assert.equal(box.maker.state(1, 'match').toast, '张三没有回应邀请');
});
