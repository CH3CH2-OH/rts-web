import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('开房配置改为规则加地图两个参数', () => {
  const source = fs.readFileSync(new URL('./features/rooms.js', import.meta.url), 'utf8');
  assert.match(source, /function roomCreationConfig\(ruleId, map\)/);
  assert.doesNotMatch(source, /地图不再是创建房间时的独立选择，而是规则的一部分/);
});

test('保存规则不再要求选择地图', () => {
  const source = fs.readFileSync(new URL('./features/admin.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /请选择这套规则使用的游戏地图/);
});

test('匹配排位教学开房读取后台指定地图', () => {
  const rooms = fs.readFileSync(new URL('./features/rooms.js', import.meta.url), 'utf8');
  assert.match(rooms, /matchMapId/);
  assert.match(rooms, /rankedMapId/);
  assert.match(rooms, /tutorialMapId/);
});

test('后台保存匹配排位规则时同时保存地图', () => {
  const admin = fs.readFileSync(new URL('./features/admin.js', import.meta.url), 'utf8');
  assert.match(admin, /matchMapId/);
  assert.match(admin, /rankedMapId/);
  assert.match(admin, /tutorialMapId/);
});

test('自建房选项不再把地图绑在规则上', () => {
  const source = fs.readFileSync(new URL('./features/rooms.js', import.meta.url), 'utf8');
  assert.match(source, /mapKind/);
  assert.match(source, /resolvePlayerRoomMap/);
  assert.match(source, /favorites/);
});

test('自建房选项带上后台指定的默认地图', () => {
  const source = fs.readFileSync(new URL('./features/rooms.js', import.meta.url), 'utf8');
  assert.match(source, /defaultMapId/);
  assert.match(source, /playerRoomMapId/);
});

test('自建房选项带上后台指定的默认人数', () => {
  const source = fs.readFileSync(new URL('./features/rooms.js', import.meta.url), 'utf8');
  assert.match(source, /defaultPlayerCount/);
  assert.match(source, /playerRoomPlayerCount/);
});
