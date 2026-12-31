import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  mapPanPad,
  mapPanCacheCanBlit,
  mapPanCacheBlitOrigin,
} from './mapPanCache.js';

test('拖动留边按画面短边计算，避免刚拖一点就重画整张地图', () => {
  assert.equal(mapPanPad(2337, 1080), 432);
  assert.equal(mapPanPad(800, 600), 240);
});

test('倍率不变且拖动仍在留边内时，地图层只挪上一帧缓存', () => {
  const cache = {
    panX: -100,
    panY: -40,
    scale: 2,
    dpr: 0.72,
    width: 2337,
    height: 1080,
    pad: 432,
  };
  assert.equal(mapPanCacheCanBlit(cache, {
    panX: -180,
    panY: -10,
    scale: 2,
    dpr: 0.72,
    width: 2337,
    height: 1080,
    mapDirty: false,
    contentAnimating: false,
  }), true);
});

test('缩放、地图内容变化或拖出留边后，要重新画出地图缓存', () => {
  const cache = {
    panX: 0,
    panY: 0,
    scale: 2,
    dpr: 1,
    width: 800,
    height: 600,
    pad: 240,
  };
  const view = {
    panX: 20,
    panY: 10,
    scale: 2,
    dpr: 1,
    width: 800,
    height: 600,
    mapDirty: false,
    contentAnimating: false,
  };
  assert.equal(mapPanCacheCanBlit(cache, { ...view, scale: 2.4 }), false);
  assert.equal(mapPanCacheCanBlit(cache, { ...view, mapDirty: true }), false);
  assert.equal(mapPanCacheCanBlit(cache, { ...view, contentAnimating: true }), false);
  assert.equal(mapPanCacheCanBlit(cache, { ...view, panX: 260 }), false);
  assert.equal(mapPanCacheCanBlit(null, view), false);
});

test('缓存挪动距离等于镜头平移差', () => {
  const origin = mapPanCacheBlitOrigin({
    panX: -100,
    panY: -40,
    pad: 432,
  }, -180, -10);
  assert.deepEqual(origin, { x: 512, y: 402 });
});

test('对局拖动地图时优先挪缓存，不每帧重画整层', () => {
  const viewJs = fs.readFileSync(new URL('./modules/view.js', import.meta.url), 'utf8');
  assert.match(viewJs, /mapPanCacheCanBlit/);
  assert.match(viewJs, /blitMapPanCache/);
});
