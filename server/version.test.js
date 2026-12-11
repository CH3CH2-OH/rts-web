import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CLIENT_VERSION, normalizeClientVersion } from './features/version.js';

test('版本号去掉空白，空值和非法字符不能保存', () => {
  assert.equal(normalizeClientVersion(' 1.001t.1211 ').version, '1.001t.1211');
  assert.equal(normalizeClientVersion('').error, '请填写版本号');
  assert.equal(normalizeClientVersion('   ').error, '请填写版本号');
  assert.equal(normalizeClientVersion('版本 1').error, '版本号只能包含字母、数字、点、下划线、加号和短横线');
  assert.equal(normalizeClientVersion('a'.repeat(33)).error, '版本号最多 32 个字符');
  assert.equal(DEFAULT_CLIENT_VERSION, '1.001t.1211');
});
