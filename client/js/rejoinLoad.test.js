import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('对局重连确认后先进入预加载，不先露出主公选择', () => {
  const picker = fs.readFileSync(new URL('./modules/roomPicker.js', import.meta.url), 'utf8');
  const lobbyJs = fs.readFileSync(new URL('./modules/lobby.js', import.meta.url), 'utf8');
  const loadJs = fs.readFileSync(new URL('./modules/matchLoad.js', import.meta.url), 'utf8');
  const session = fs.readFileSync(new URL('./modules/session.js', import.meta.url), 'utf8');

  assert.match(loadJs, /export function holdMatchLoad/);
  assert.match(picker, /import \{[^}]*holdMatchLoad[^}]*\} from '\.\/matchLoad\.js'/);
  assert.match(
    picker,
    /if \(info\.phase === 'playing' \|\| info\.phase === 'result'\) \{\s*rejoinLoad\.pending = true;\s*holdMatchLoad\(info\.players, info\.mapName\);\s*\}/,
  );
  assert.match(picker, /setLobbyBodyVisible\(!rejoinLoad\.pending\)/);
  assert.match(lobbyJs, /rejoinLoad\.pending \|\| isMatchLoading\(\)/);
  assert.match(session, /if \(ok\) reveal\(\)/);
});

test('断线重连进对局后回到房间要重新露出房间内容', () => {
  const picker = fs.readFileSync(new URL('./modules/roomPicker.js', import.meta.url), 'utf8');
  const lobbyJs = fs.readFileSync(new URL('./modules/lobby.js', import.meta.url), 'utf8');
  const session = fs.readFileSync(new URL('./modules/session.js', import.meta.url), 'utf8');
  assert.match(picker, /export function restoreRoomLobby/);
  assert.match(picker, /if \(!net\.roomId \|\| rejoinLoad\.pending\) return;/);
  assert.match(lobbyJs, /restoreRoomLobby\(\)/);
  assert.match(session, /restoreRoomLobby\(\)/);
});

test('断线重连确认后直接显示预加载界面，不显示正在回到对局', () => {
  const loadJs = fs.readFileSync(new URL('./modules/matchLoad.js', import.meta.url), 'utf8');
  const rooms = fs.readFileSync(new URL('../../server/features/rooms.js', import.meta.url), 'utf8');
  assert.doesNotMatch(loadJs, /正在回到对局/);
  assert.match(loadJs, /export function holdMatchLoad\(players/);
  assert.match(loadJs, /正在初始化地图/);
  assert.match(loadJs, /render\(players\)/);
  assert.match(rooms, /mapName: map && map\.name \? map\.name : ''/);
  assert.match(rooms, /players: api\.roundParticipantList\(\)\.map\(api\.playerInfoRow\)/);
});

test('断线重连预加载保持正在初始化地图，不先切到即将进入战场', () => {
  const loadJs = fs.readFileSync(new URL('./modules/matchLoad.js', import.meta.url), 'utf8');
  const session = fs.readFileSync(new URL('./modules/session.js', import.meta.url), 'utf8');
  assert.match(loadJs, /if \(active\.hold \|\| active\.rejoin\)/);
  assert.match(loadJs, /正在初始化地图/);
  assert.match(loadJs, /rejoin: !!options\.rejoin/);
  assert.match(loadJs, /if \(!token\.rejoin\)/);
  assert.match(session, /rejoin: continueLoad/);
  assert.match(session, /waitForOthers: continueLoad \? false : msg\.loading !== false/);
});

test('刷新重进对局不等待全部装饰图，装饰图地址也不每次打散缓存', () => {
  const loadJs = fs.readFileSync(new URL('./modules/matchLoad.js', import.meta.url), 'utf8');
  const decorJs = fs.readFileSync(new URL('./decor.js', import.meta.url), 'utf8');
  assert.doesNotMatch(loadJs, /await loadMatchDecorImages\(/);
  assert.match(loadJs, /loadMatchDecorImages\(/);
  assert.doesNotMatch(decorJs, /decor\/\$\{file\}\?v=\$\{Date\.now\(\)\}/);
  assert.match(decorJs, /reloadDecorImage/);
  assert.match(decorJs, /assetStamp/);
});

test('开局预加载只等地形图，装饰图放到后台，大厅也不先拉全部装饰图', () => {
  const loadJs = fs.readFileSync(new URL('./modules/matchLoad.js', import.meta.url), 'utf8');
  const viewJs = fs.readFileSync(new URL('./modules/view.js', import.meta.url), 'utf8');
  assert.match(loadJs, /await loadTerrainImages\(\);/);
  assert.doesNotMatch(loadJs, /await loadMatchDecorImages\(/);
  assert.match(loadJs, /loadMatchDecorImages\(/);
  assert.doesNotMatch(viewJs, /loadDecorImages\(\)\.then/);
  assert.match(viewJs, /loadTerrainImages\(\)\.then/);
});
