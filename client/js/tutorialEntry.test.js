import test from 'node:test';
import assert from 'node:assert/strict';
import { hallPath } from './accountUrl.js';
import { hallPathWithTutorial, tutorialHallQuery } from './tutorialEntry.js';

test('有教学房时大厅地址带上房间编号', () => {
  const query = tutorialHallQuery({ roomId: 'room-9', roomName: '教学12345', roomCode: '12345' });
  assert.equal(query.get('tutorialRoom'), 'room-9');
  assert.equal(query.get('tutorialName'), '教学12345');
  assert.equal(query.get('tutorialCode'), '12345');
});

test('没有教学房时不带参数', () => {
  assert.equal(tutorialHallQuery(null), null);
});

test('还没开始时大厅地址只标记需要询问', () => {
  const path = hallPathWithTutorial('12', 'token-token-token', null, hallPath, true);
  const query = new URL(path, 'http://local').searchParams;
  assert.equal(query.get('tutorialOffer'), '1');
  assert.equal(query.get('tutorialRoom'), null);
});
