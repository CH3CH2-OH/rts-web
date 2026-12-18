import test from 'node:test';
import assert from 'node:assert/strict';
import { connectedMarkerIndexes, coverMask, crispSpriteRect, garrisonIconDivisors, markerDiscPixels, paintDefaultMarkerPixels, recolorOpaquePixels, sealSpriteHoles, solidifySpritePixels, splitDefaultMarkerMask, troopFacesRight, troopIconLayout, unitIconFile } from './troopMarkers.js';

test('行军标记贴图按整数像素原样贴上，移动时不缩放', () => {
  const parked = crispSpriteRect(100, 80, 48, 48);
  const moving = crispSpriteRect(100.4, 80.7, 48, 48);
  const later = crispSpriteRect(103.9, 84.2, 48, 48);

  for (const rect of [parked, moving, later]) {
    assert.equal(rect.w, 48);
    assert.equal(rect.h, 48);
    assert.equal(Number.isInteger(rect.x), true);
    assert.equal(Number.isInteger(rect.y), true);
  }

  assert.equal(moving.x + moving.w / 2, Math.round(100.4));
  assert.equal(moving.y + moving.h / 2, Math.round(80.7));
  assert.equal(later.x + later.w / 2, Math.round(103.9));
  assert.equal(later.y + later.h / 2, Math.round(84.2));
  assert.notDeepEqual(
    [moving.x, moving.y],
    [later.x, later.y],
  );
});

test('行军中的标记保留亚像素位置，同一像素内的两帧不会贴到同一处', () => {
  const earlier = crispSpriteRect(100.2, 80.15, 48, 48, false);
  const later = crispSpriteRect(100.4, 80.45, 48, 48, false);
  assert.equal(earlier.w, 48);
  assert.equal(earlier.h, 48);
  assert.equal(earlier.x, 100.2 - 24);
  assert.equal(earlier.y, 80.15 - 24);
  assert.ok(Math.abs(later.x - earlier.x - 0.2) < 1e-9);
  assert.ok(Math.abs(later.y - earlier.y - 0.3) < 1e-9);
  assert.equal(Math.round(100.2), Math.round(100.4));
  assert.notEqual(earlier.x, later.x);
});

test('同一格子上的多支驻军一起缩小', () => {
  const divisors = garrisonIconDivisors([
    { id: 'a1', stand: '3,4', troops: 10 },
    { id: 'a2', stand: '3,4', troops: 8 },
    { id: 'vassal', stand: '3,4', troops: 6 },
    { id: 'enemy', stand: '3,4', troops: 9 },
    { id: 'alone', stand: '1,1', troops: 4 },
    { id: 'city', stand: '8,2', troops: 12 },
    { id: 'city2', stand: '8,2', troops: 7 },
    { id: 'unstaged', stand: '', troops: 12 },
    { id: 'empty', stand: '3,4', troops: 0 },
  ]);
  assert.equal(divisors.get('a1'), 4);
  assert.equal(divisors.get('a2'), 4);
  assert.equal(divisors.get('vassal'), 4);
  assert.equal(divisors.get('enemy'), 4);
  assert.equal(divisors.get('alone'), 1);
  assert.equal(divisors.get('city'), 2);
  assert.equal(divisors.get('city2'), 2);
  assert.equal(divisors.get('unstaged'), 1);
  assert.equal(divisors.get('empty'), 1);
});

test('单支图标是格子宽度的一半，多支同格时收进格子', () => {
  const single = troopIconLayout(100, 1);
  assert.equal(single.size, 50);
  assert.equal(single.shift, 0);
  const crowded = troopIconLayout(100, 4);
  assert.ok(crowded.size < 50);
  assert.ok(crowded.size > 30);
  assert.ok(crowded.shift + crowded.size / 2 <= 46.01);
});

test('行军往右时皮肤镜像，往左保持原画朝向', () => {
  const points = [
    { x: 0, y: 0 },
    { x: 40, y: 8 },
    { x: 40, y: 48 },
    { x: 0, y: 56 },
  ];
  assert.equal(troopFacesRight(points, 0), true);
  assert.equal(troopFacesRight(points, 1), true);
  assert.equal(troopFacesRight(points, 2), false);
  assert.equal(troopFacesRight([{ x: 10, y: 0 }, { x: 0, y: 4 }], 0), false);
  assert.equal(troopFacesRight([{ x: 0, y: 0 }], 0), false);
});

test('穿过城池时上下相邻的半格横移不来回翻面', () => {
  const intoCity = [
    { x: 0, y: 0 },
    { x: 40, y: 0 },
    { x: 57, y: 30 },
    { x: 40, y: 60 },
    { x: 57, y: 90 },
    { x: 40, y: 120 },
  ];
  assert.equal(troopFacesRight(intoCity, 0), true);
  assert.equal(troopFacesRight(intoCity, 1), true);
  assert.equal(troopFacesRight(intoCity, 2), true);
  assert.equal(troopFacesRight(intoCity, 3), true);
  assert.equal(troopFacesRight(intoCity, 4), true);

  const onlyZigzag = [
    { x: 0, y: 0 },
    { x: 17, y: 30 },
    { x: 0, y: 60 },
    { x: 17, y: 90 },
  ];
  assert.equal(troopFacesRight(onlyZigzag, 0), false);
  assert.equal(troopFacesRight(onlyZigzag, 1), false);
  assert.equal(troopFacesRight(onlyZigzag, 2), false);
});

test('缩小后的淡边不会收成发虚的标记', () => {
  const size = 3;
  const px = new Uint8ClampedArray(size * size * 4);
  const body = (1 * size + 1) * 4;
  px[body] = 240;
  px[body + 1] = 230;
  px[body + 2] = 210;
  px[body + 3] = 255;
  const fringe = (1 * size + 2) * 4;
  px[fringe] = 250;
  px[fringe + 1] = 250;
  px[fringe + 2] = 250;
  px[fringe + 3] = 80;
  const solid = solidifySpritePixels(px);
  assert.equal(px[fringe + 3], 0);
  assert.equal(px[body + 3], 255);
  assert.equal(solid[1 * size + 1], 1);
  assert.equal(solid[1 * size + 2], 0);
});

test('部队图标内部的空隙会填上，外轮廓以外保持透明', () => {
  const size = 7;
  const px = new Uint8ClampedArray(size * size * 4);
  const solid = new Uint8Array(size * size);
  const at = (x, y) => (y * size + x) * 4;
  for (let y = 1; y <= 5; y += 1) {
    for (let x = 1; x <= 5; x += 1) {
      if (x !== 1 && y !== 1 && x !== 5 && y !== 5) continue;
      const i = at(x, y);
      px[i] = 10;
      px[i + 1] = 20;
      px[i + 2] = 30;
      px[i + 3] = 255;
      solid[y * size + x] = 1;
    }
  }
  sealSpriteHoles(px, solid);
  assert.equal(px[at(3, 3) + 3], 255);
  assert.equal(px[at(3, 3)], 10);
  assert.equal(px[at(0, 0) + 3], 0);
  assert.equal(solid[3 * size + 3], 1);
  assert.equal(solid[0], 0);
});

test('方阵缩小后细缝留着，成块的形状留下', () => {
  const sw = 8;
  const sh = 2;
  const src = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y += 1) {
    src[y * sw] = 1;
    src[y * sw + 1] = 1;
    src[y * sw + 2] = 1;
    src[y * sw + 6] = 1;
  }
  const out = coverMask(src, sw, sh, 2, 1);
  assert.equal(out[0], 1);
  assert.equal(out[1], 0);
  const same = coverMask(src, sw, sh, sw, sh);
  assert.equal(same[6], 1);
  assert.equal(same[5], 0);
  assert.equal(same[2], 1);
});

test('默认方阵白块上色，黑边保持黑色，镂空保持透明', () => {
  const width = 3;
  const height = 1;
  const data = new Uint8ClampedArray(width * height * 4);
  data.set([
    255, 255, 255, 255,
    0, 0, 0, 255,
    0, 0, 0, 0,
  ]);
  const mask = splitDefaultMarkerMask(data, width, height);
  assert.deepEqual(Array.from(mask.fill), [1, 0, 0]);
  assert.deepEqual(Array.from(mask.outline), [0, 1, 0]);
  const size = 3;
  const px = new Uint8ClampedArray(size * size * 4);
  paintDefaultMarkerPixels(px, size, mask.fill, mask.outline, 0, 0, width, height, 200, 40, 180);
  assert.equal(px[0], 200);
  assert.equal(px[1], 40);
  assert.equal(px[2], 180);
  assert.equal(px[3], 255);
  assert.equal(px[4], 0);
  assert.equal(px[5], 0);
  assert.equal(px[6], 0);
  assert.equal(px[7], 255);
  assert.equal(px[8], 0);
  assert.equal(px[11], 0);
});

test('默认方阵把白色换成玩家颜色，镂空和虚边保持透明', () => {
  const size = 5;
  const px = new Uint8ClampedArray(size * size * 4);
  const at = (x, y) => (y * size + x) * 4;
  for (let y = 1; y <= 3; y += 1) {
    for (let x = 1; x <= 3; x += 1) {
      const i = at(x, y);
      px[i] = 255;
      px[i + 1] = 255;
      px[i + 2] = 255;
      px[i + 3] = 255;
    }
  }
  const hole = at(2, 2);
  px[hole + 3] = 0;
  const fringe = at(4, 2);
  px[fringe] = 255;
  px[fringe + 1] = 255;
  px[fringe + 2] = 255;
  px[fringe + 3] = 40;
  recolorOpaquePixels(px, 20, 80, 200);
  assert.equal(px[at(1, 1)], 20);
  assert.equal(px[at(1, 1) + 1], 80);
  assert.equal(px[at(1, 1) + 2], 200);
  assert.equal(px[at(1, 1) + 3], 255);
  assert.equal(px[hole + 3], 0);
  assert.equal(px[fringe + 3], 0);
  assert.equal(px[at(0, 0) + 3], 0);
});

test('默认部队圆点边缘是实心的', () => {
  const size = 16;
  const px = markerDiscPixels(size, 91, 124, 224);
  const center = ((size / 2) | 0) * size + ((size / 2) | 0);
  assert.equal(px[center * 4], 91);
  assert.equal(px[center * 4 + 3], 255);
  assert.equal(px[3], 0);
  let white = 0;
  let partial = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] === 0) continue;
    if (px[i + 3] !== 255) partial += 1;
    if (px[i] === 246 && px[i + 1] === 251 && px[i + 2] === 249) white += 1;
  }
  assert.equal(partial, 0);
  assert.ok(white > 0);
});

test('挨在一起的部队标记连成一簇，隔开的不并进来', () => {
  const hits = [
    { x: 0, y: 0, r: 10 },
    { x: 18, y: 0, r: 10 },
    { x: 36, y: 0, r: 10 },
    { x: 80, y: 0, r: 10 },
  ];
  assert.deepEqual(connectedMarkerIndexes(hits, 0).sort((a, b) => a - b), [0, 1, 2]);
  assert.deepEqual(connectedMarkerIndexes(hits, 2).sort((a, b) => a - b), [0, 1, 2]);
  assert.deepEqual(connectedMarkerIndexes(hits, 3), [3]);
  assert.deepEqual(connectedMarkerIndexes(hits, 4), []);
});

test('部队皮肤全兵种共用玩家选择的那一张', () => {
  assert.equal(unitIconFile('infantry', 'bow'), 'bow.png');
  assert.equal(unitIconFile('archer', 'bow'), 'bow.png');
  assert.equal(unitIconFile('cavalry', 'bow'), 'bow.png');
  assert.equal(unitIconFile('infantry', ''), 'spear.png');
  assert.equal(unitIconFile('archer', ''), 'bow.png');
  assert.equal(unitIconFile('cavalry', ''), 'light.png');
  assert.equal(unitIconFile('cavalry', 'missing'), 'light.png');
});
