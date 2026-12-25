import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { missingCoreError } from './mapEditorCore.js';

test('缺核心点时给出与后台相同的保存错误', () => {
  const error = missingCoreError({
    cities: [{ name: '许昌', x: null, y: null }],
  });
  assert.equal(error, '「许昌」 还没有设置核心点。选中该城后点「核心点」，在本城领地内点一格把它设为核心。');
});

test('核心点齐全时没有错误', () => {
  assert.equal(missingCoreError({ cities: [{ name: '许昌', x: 1, y: 2 }] }), '');
});

test('关闭背景时不请求共用背景图', () => {
  const src = fs.readFileSync(new URL('./mapEditorCore.js', import.meta.url), 'utf8');
  const start = src.indexOf('function renderWildBackground()');
  const end = src.indexOf('async function postMapBackground', start);
  assert.ok(start >= 0 && end > start);
  const body = src.slice(start, end);
  assert.match(body, /if \(!host\.allowBackground\) return;/);
});

test('画布按下时读取共用编辑锁状态', () => {
  const src = fs.readFileSync(new URL('./mapEditorCore.js', import.meta.url), 'utf8');
  assert.match(src, /if \(host\.mapEditBlocked\) return;/);
  assert.doesNotMatch(src, /if \(mapEditBlocked\) return;/);
});
