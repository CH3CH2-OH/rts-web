import test from 'node:test';
import assert from 'node:assert/strict';
import { decideFunloomEntry } from './funloomEntry.js';

test('普通登录页：有凭证进大厅，没有就留在登录页', () => {
  assert.equal(decideFunloomEntry({ forceFunloom: false, account: { funloomLinked: false } }), 'hall');
  assert.equal(decideFunloomEntry({ forceFunloom: false, account: null }), 'login');
});

test('funloom=1：已绑定且未封禁的账号直接进大厅', () => {
  assert.equal(decideFunloomEntry({
    forceFunloom: true,
    account: { funloomLinked: true, loginBanned: false },
  }), 'hall');
});

test('funloom=1：已绑定但被禁止登录时停住，不再去授权', () => {
  assert.equal(decideFunloomEntry({
    forceFunloom: true,
    account: { funloomLinked: true, loginBanned: true },
  }), 'blocked');
});

test('funloom=1：不是 Funloom 账号或没有凭证时重新走 Funloom 登录', () => {
  assert.equal(decideFunloomEntry({
    forceFunloom: true,
    account: { funloomLinked: false, loginBanned: false },
  }), 'funloom');
  assert.equal(decideFunloomEntry({
    forceFunloom: true,
    account: { funloomLinked: false, loginBanned: true },
  }), 'funloom');
  assert.equal(decideFunloomEntry({ forceFunloom: true, account: null }), 'funloom');
});
