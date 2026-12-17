import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  listMapBackgrounds,
  normalizeBackgroundMode,
  normalizeMapBackground,
  saveSharedBackground,
  sharedBackgroundUrl,
} from './mapBackground.js';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

function dataUrl(buf, mime) {
  return `data:${mime};base64,${buf.toString('base64')}`;
}

test('背景用法只认非城池区去地形和整张图', () => {
  assert.equal(normalizeBackgroundMode('wild'), 'wild');
  assert.equal(normalizeBackgroundMode('full'), 'full');
  assert.equal(normalizeBackgroundMode('tile'), '');
});

test('背景地址可以给任意地图共用', () => {
  assert.equal(
    normalizeMapBackground('/assets/map/backgrounds/bg-abc.png'),
    '/assets/map/backgrounds/bg-abc.png',
  );
  assert.equal(
    normalizeMapBackground('/assets/map/backgrounds/map-2.png'),
    '/assets/map/backgrounds/map-2.png',
  );
  assert.equal(normalizeMapBackground('/assets/lords/zao-zhi.png'), '');
});

test('上传进共用图库，各地图引用同一张文件', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rts-map-bg-'));
  const saved = saveSharedBackground(dataUrl(png, 'image/png'), root);
  assert.match(saved.background, /^\/assets\/map\/backgrounds\/bg-[a-z0-9]+\.png$/);
  const file = path.join(root, path.basename(saved.background));
  assert.equal(fs.existsSync(file), true);

  assert.equal(sharedBackgroundUrl(saved.background, root), saved.background);
  assert.equal(sharedBackgroundUrl(saved.background, root), saved.background);
  assert.equal(fs.readdirSync(root).length, 1);

  const listed = listMapBackgrounds(root);
  assert.deepEqual(listed.map((row) => row.url), [saved.background]);
  assert.equal(sharedBackgroundUrl('/assets/map/backgrounds/missing.png', root), '');
});
