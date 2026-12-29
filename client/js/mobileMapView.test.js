import test from 'node:test';
import assert from 'node:assert/strict';
import {
  adaptedHexRadius,
  mapCityInfoBadgeFontPx,
  mapCityNameFontPx,
  mapCoreCaptionFontPx,
  mobileMapMinScale,
  MOBILE_HEX_ONSCREEN_RADIUS,
  MOBILE_MAP_CITY_NAME_FONT,
  MOBILE_MAP_CORE_CAPTION_FONT,
  MOBILE_MAP_DEFAULT_SCALE,
  PC_MAP_CITY_NAME_FONT,
  PC_MAP_CORE_CAPTION_FONT,
} from './mobileMapView.js';

test('电脑地图格子仍按窗口适配半径', () => {
  assert.equal(adaptedHexRadius(15, { mobile: false, stageScale: 0.36 }), 15);
  assert.equal(adaptedHexRadius(38, { mobile: false, stageScale: 1 }), 38);
});

test('手机大地图格子按屏幕放大，不再跟着整图缩小', () => {
  const stageScale = 390 / 1080;
  const radius = adaptedHexRadius(15, { mobile: true, stageScale });
  assert.equal(radius, Math.ceil(MOBILE_HEX_ONSCREEN_RADIUS / stageScale));
  assert.ok(radius > 15);
  assert.ok(radius * stageScale >= MOBILE_HEX_ONSCREEN_RADIUS);
});

test('手机小地图格子已经够大时保持原半径', () => {
  assert.equal(adaptedHexRadius(80, { mobile: true, stageScale: 0.5 }), 80);
});

test('手机对局默认最大缩放，缩小后能看到整张地图', () => {
  assert.equal(MOBILE_MAP_DEFAULT_SCALE, 4);
  assert.equal(mobileMapMinScale(1), 1);
  assert.equal(mobileMapMinScale(0.42), 0.42);
  assert.ok(mobileMapMinScale(0.42) < 1);
});

test('电脑和手机地图城名字号分开保存', () => {
  assert.equal(PC_MAP_CITY_NAME_FONT, 12);
  assert.equal(MOBILE_MAP_CITY_NAME_FONT, 56);
  assert.equal(mapCityNameFontPx(false), 12);
  assert.equal(mapCityNameFontPx(true), 56);
  assert.notEqual(mapCityNameFontPx(false), mapCityNameFontPx(true));
});

test('电脑和手机头像名牌字号分开保存', () => {
  assert.equal(PC_MAP_CORE_CAPTION_FONT, 11);
  assert.equal(MOBILE_MAP_CORE_CAPTION_FONT, 22);
  assert.equal(mapCoreCaptionFontPx(false), 11);
  assert.equal(mapCoreCaptionFontPx(true), 22);
});

test('电脑和手机城池信息徽章字号分开保存', () => {
  assert.equal(mapCityInfoBadgeFontPx(false, 1), 22);
  assert.equal(mapCityInfoBadgeFontPx(false, 2), 16);
  assert.equal(mapCityInfoBadgeFontPx(true, 1), 44);
  assert.equal(mapCityInfoBadgeFontPx(true, 2), 32);
});
