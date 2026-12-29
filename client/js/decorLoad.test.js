import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DECOR_LIST, decorCodesNeededByMap, loadMatchDecorImages } from './decor.js';

test('对局只收集这张地图用到的装饰、等级标志和局内农庄市集', () => {
  const codes = decorCodesNeededByMap({
    width: 3,
    height: 1,
    decor: ['00..12'],
    levelMarkers: { 1: '4p', 2: '' },
  }, ['3t', 'zz']);
  assert.deepEqual(codes.slice().sort(), ['00', '0c', '12', '3t', '4p']);
  assert.equal(codes.includes('01'), false);
  assert.ok(DECOR_LIST.length > codes.length);
});

test('开局和重进按当前地图加载装饰，地图编辑器仍加载全部装饰图', () => {
  const loadJs = fs.readFileSync(new URL('./modules/matchLoad.js', import.meta.url), 'utf8');
  const session = fs.readFileSync(new URL('./modules/session.js', import.meta.url), 'utf8');
  const editor = fs.readFileSync(new URL('./mapEditorCore.js', import.meta.url), 'utf8');
  const admin = fs.readFileSync(new URL('../admin/admin.js', import.meta.url), 'utf8');
  assert.match(loadJs, /loadMatchDecorImages\(/);
  assert.doesNotMatch(loadJs, /loadDecorImages\(\)/);
  assert.match(session, /loadMatchDecorImages\(/);
  assert.doesNotMatch(session, /loadDecorImages\(\)/);
  assert.match(editor, /loadDecorImages\(\)/);
  assert.match(admin, /loadDecorImages/);
  assert.equal(typeof loadMatchDecorImages, 'function');
});
