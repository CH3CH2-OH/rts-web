import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hallBasePath,
  isMobileClient,
  loginBasePath,
  mobileRedirectPath,
  readClientOverride,
  resolveClientKind,
} from './clientKind.js';

test('地址里的 client 参数优先', () => {
  assert.equal(readClientOverride('?client=pc'), 'pc');
  assert.equal(readClientOverride('client=mobile&uid=1'), 'mobile');
  assert.equal(resolveClientKind({
    search: '?client=pc',
    stored: 'mobile',
    coarsePointer: true,
    shortSide: 390,
  }), 'pc');
});

test('没有强制参数时沿用本标签页记录', () => {
  assert.equal(resolveClientKind({
    search: '',
    stored: 'mobile',
    coarsePointer: false,
    shortSide: 1200,
  }), 'mobile');
});

test('手指操作且较短边不超过 900 才判手机', () => {
  assert.equal(isMobileClient({
    search: '',
    stored: '',
    coarsePointer: true,
    shortSide: 390,
  }), true);
  assert.equal(isMobileClient({
    search: '',
    stored: '',
    coarsePointer: true,
    shortSide: 901,
  }), false);
  assert.equal(isMobileClient({
    search: '',
    stored: '',
    coarsePointer: false,
    shortSide: 390,
  }), false);
});

test('手机跳到 /m 页并保留查询', () => {
  assert.equal(mobileRedirectPath('/login', '?uid=2&token=abc'), '/m/login?uid=2&token=abc');
  assert.equal(mobileRedirectPath('/hall', '?token=abc'), '/m/hall?token=abc');
  assert.equal(mobileRedirectPath('/m/hall', '?token=abc'), null);
});

test('大厅和登录路径跟着当前页走', () => {
  assert.equal(hallBasePath('/hall'), '/hall');
  assert.equal(hallBasePath('/m/hall'), '/m/hall');
  assert.equal(loginBasePath('/m/login'), '/m/login');
  assert.equal(loginBasePath('/login'), '/login');
});
