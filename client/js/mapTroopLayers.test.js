import test from 'node:test';
import assert from 'node:assert/strict';
import { mapLayerNeedsRedraw, troopLayerNeedsRedraw } from './mapTroopLayers.js';
import fs from 'node:fs';

test('部队在走、地图没变时只重画部队层', () => {
  assert.equal(mapLayerNeedsRedraw({
    inGame: true,
    mapDirty: false,
    cameraMoving: false,
    mapAnimating: false,
  }), false);
  assert.equal(troopLayerNeedsRedraw({
    inGame: true,
    troopDirty: false,
    cameraMoving: false,
    troopsMoving: true,
    mapRedrawn: false,
  }), true);
});

test('镜头在动时地图层和部队层一起重画', () => {
  assert.equal(mapLayerNeedsRedraw({
    inGame: true,
    mapDirty: false,
    cameraMoving: true,
    mapAnimating: false,
  }), true);
  assert.equal(troopLayerNeedsRedraw({
    inGame: true,
    troopDirty: false,
    cameraMoving: true,
    troopsMoving: false,
    mapRedrawn: true,
  }), true);
});

test('地图脏了要重画地图，部队层跟着对齐', () => {
  assert.equal(mapLayerNeedsRedraw({
    inGame: true,
    mapDirty: true,
    cameraMoving: false,
    mapAnimating: false,
  }), true);
  assert.equal(troopLayerNeedsRedraw({
    inGame: true,
    troopDirty: false,
    cameraMoving: false,
    troopsMoving: false,
    mapRedrawn: true,
  }), true);
});

test('地图和部队都停住时两层都不重画', () => {
  assert.equal(mapLayerNeedsRedraw({
    inGame: true,
    mapDirty: false,
    cameraMoving: false,
    mapAnimating: false,
  }), false);
  assert.equal(troopLayerNeedsRedraw({
    inGame: true,
    troopDirty: false,
    cameraMoving: false,
    troopsMoving: false,
    mapRedrawn: false,
  }), false);
});

test('大厅里只画地图层占位，不画部队层', () => {
  assert.equal(mapLayerNeedsRedraw({ inGame: false, mapDirty: true }), true);
  assert.equal(troopLayerNeedsRedraw({ inGame: false, troopsMoving: true }), false);
});

test('回到大厅后地图层只清一次，不再每帧重画', () => {
  assert.equal(mapLayerNeedsRedraw({ inGame: false, mapDirty: true }), true);
  assert.equal(mapLayerNeedsRedraw({ inGame: false, mapDirty: false }), false);
  assert.equal(troopLayerNeedsRedraw({ inGame: false, troopDirty: true }), false);
});

test('电脑和手机大厅都在地图画布上叠部队画布', () => {
  const pcHall = fs.readFileSync(new URL('../hall.html', import.meta.url), 'utf8');
  const mobileHall = fs.readFileSync(new URL('../m/hall.html', import.meta.url), 'utf8');
  const pcCss = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  const mobileHallCss = fs.readFileSync(new URL('../m/css/hall.css', import.meta.url), 'utf8');
  const mobileCss = fs.readFileSync(new URL('../m/css/mobile.css', import.meta.url), 'utf8');
  for (const html of [pcHall, mobileHall]) {
    assert.match(html, /<canvas id="game"><\/canvas>\s*<canvas id="gameTroops"><\/canvas>/);
  }
  for (const css of [pcCss, mobileHallCss]) {
    assert.match(css, /#gameTroops\s*\{[^}]*pointer-events:\s*none/);
    assert.match(css, /#gameTroops\s*\{[^}]*background:\s*transparent/);
  }
  assert.match(mobileCss, /#mobileStage:has\(#lobby:not\(\.hidden\)\) #gameTroops\s*\{[^}]*visibility:\s*hidden/);
});

test('退出对局后释放地图缓存，大厅不再每帧重画隐藏画布', () => {
  const viewJs = fs.readFileSync(new URL('./modules/view.js', import.meta.url), 'utf8');
  assert.match(viewJs, /releaseMatchGroundCaches/);
  assert.match(viewJs, /releaseBackgroundSheets/);
  assert.match(viewJs, /onExitGame/);
  assert.match(viewJs, /forceGameView \|\| inGameView\(\)/);
  const session = fs.readFileSync(new URL('./modules/session.js', import.meta.url), 'utf8');
  const leaveFn = session.slice(session.indexOf('function leaveMatch'), session.indexOf('function applyDeprivedLock'));
  assert.match(leaveFn, /inGameView\(\)/);
  assert.doesNotMatch(leaveFn, /forgetToken/);
  assert.doesNotMatch(leaveFn, /loginBasePath/);
});

test('对局绘制按地图层和部队层分开重画', () => {
  const viewJs = fs.readFileSync(new URL('./modules/view.js', import.meta.url), 'utf8');
  assert.match(viewJs, /mapLayerNeedsRedraw/);
  assert.match(viewJs, /troopLayerNeedsRedraw/);
  assert.match(viewJs, /gameTroops/);
  assert.match(viewJs, /function drawTroopLayer/);
  assert.match(viewJs, /drawMarchRouteLayer\(layout, gameMap, now\)/);
  assert.doesNotMatch(
    viewJs,
    /drawCityFaces\(layout, gameMap, citySpots, radius, hex, ox, oy\);\s*drawMarchRouteLayer/,
  );
});

test('行军和攻打闪烁只重画部队层，不把地图标脏', () => {
  const viewJs = fs.readFileSync(new URL('./modules/view.js', import.meta.url), 'utf8');
  const marchJs = fs.readFileSync(new URL('./modules/march.js', import.meta.url), 'utf8');
  const mapAnimating = viewJs.slice(viewJs.indexOf('function mapSceneAnimating'), viewJs.indexOf('function troopSceneAnimating'));
  const troopAnimating = viewJs.slice(viewJs.indexOf('function troopSceneAnimating'), viewJs.indexOf('let last = 0;'));
  const troopMarks = viewJs.slice(viewJs.indexOf('function drawTroopMarks'), viewJs.indexOf('const ATTACK_HOVER_COLOR'));
  const gameMap = viewJs.slice(viewJs.indexOf('function drawGameMap'), viewJs.indexOf('function drawTroopMarks'));
  assert.match(troopMarks, /drawAttackHover\(/);
  assert.match(troopMarks, /drawAttackCellFlash\(/);
  assert.doesNotMatch(gameMap, /drawAttackHover\(/);
  assert.doesNotMatch(gameMap, /drawAttackCellFlash\(/);
  assert.doesNotMatch(mapAnimating, /attackFlashCells\(\)/);
  assert.match(troopAnimating, /attackFlashCells\(\)/);
  assert.match(viewJs, /event\.detail && event\.detail\.troopsOnly/);
  assert.match(marchJs, /march-place[\s\S]*troopsOnly:\s*true/);
  assert.match(marchJs, /march-troops[\s\S]*troopsOnly:\s*true/);
});
